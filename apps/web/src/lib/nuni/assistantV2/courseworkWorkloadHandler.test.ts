// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { parseCourseworkWorkloadResult } from '@campus/shared/src/courseworkWorkload';
import { handleNuni } from '../api';
import { sealCookie, SESSION_COOKIE, sessionContext } from '../server';
import { createAdapter } from './adapter';
import { signCard } from './actions';
import { studyGuardForTask } from './courseworkStudy';
import { fixtureAdapter, FIXTURE_NOW, FIXTURE_SECRET } from './fixtures';

const providerCall = vi.hoisted(() => vi.fn());
vi.mock('./adapter', async original => ({
  ...(await original<typeof import('./adapter')>()), createAdapter: vi.fn(),
}));
vi.mock('./groq', async original => ({
  ...(await original<typeof import('./groq')>()), createProviderModel: () => providerCall,
}));

const session = { sessionHandle: 'ps_' + 'w'.repeat(43), expiresAt: FIXTURE_NOW + 3600000 };
const workload = { tasks: [{ workspaceId: 'course-a', taskId: 'task-urgent', kind: 'assignment' as const, estimatedMinutes: 90 }],
  dailyBudgetMinutes: 30, sessionMinutes: 30, fromTime: '12:00', toTime: '18:00' };
let sequence = 0;
function setup() {
  const f = fixtureAdapter();
  f.adapter.workloadCourse = vi.fn(async id => id === 'course-a' ? { id, title: '資訊課程' } : null);
  f.adapter.course = async id => f.adapter.workloadCourse!(id);
  f.adapter.work = vi.fn(async () => [{ id: 'task-urgent', courseId: 'course-a', kind: 'assignment' as const,
    title: '期末報告', dueAt: '2026-11-07T23:59:00+08:00', state: 'open', submitted: false }]);
  // Every route in one journey must retain the same authenticated account.
  const account = `pa_00000000-0000-4000-8000-${String(++sequence).padStart(12, '0')}`;
  vi.mocked(createAdapter).mockReturnValue({ adapter: f.adapter, apiCalls: () => 0,
    principal: async () => ({ platformAccountId: account, isPlatformOperator: false }) });
  return { ...f, account };
}
function post(action: string, body: object, headers: Record<string, string> = {}) {
  const request = new NextRequest(`http://localhost:3000/api/nuni/assistant/${action}`, {
    method: 'POST', body: JSON.stringify(body), headers: {
      cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, session)}`,
      'X-Campus-Session': sessionContext(session), Origin: 'http://localhost:3000',
      'Content-Type': 'application/json', ...headers,
    },
  });
  return handleNuni(request, ['assistant', action]);
}
async function routed() {
  const input = { schoolId: 'fixture-school', conversationId: 'first-workload', workload };
  const response = await post('workload', input);
  expect(response.status).toBe(200);
  const route = await response.json();
  expect(route.bootstrap).toBe(true);
  return { ...input, conversationId: route.conversationId, routeToken: route.routeToken };
}
beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(FIXTURE_NOW);
  vi.stubEnv('CAMPUS_BACKEND', 'nuni');
  vi.stubEnv('CAMPUS_ASSISTANT_ENABLED', 'true');
  vi.stubEnv('CAMPUS_ASSISTANT_V2_ENABLED', 'true');
  vi.stubEnv('CAMPUS_ASSISTANT_V2_WRITES_ENABLED', 'true');
  vi.stubEnv('BFF_SESSION_SECRET', FIXTURE_SECRET);
  vi.stubEnv('WEB_PUBLIC_ORIGIN', 'http://localhost:3000');
  vi.stubEnv('GROQ_API_KEY', '');
  providerCall.mockReset().mockRejectedValue(new Error('Provider must not be called'));
  vi.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

it('bootstraps a model-free workload preview and confirms every signed segment through the existing route', async () => {
  const f = setup(), input = await routed();
  expect(f.adapter.work).not.toHaveBeenCalled();
  const response = await post('workload', input);
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result).toMatchObject({ version: 2, dataRead: true, modelCalls: 0, stopReason: '' });
  expect(result.cards).toHaveLength(3);
  expect(parseCourseworkWorkloadResult(result.workload, { schoolId: input.schoolId, request: workload, cards: result.cards }))
    .toMatchObject({ plannedMinutes: 90, unplannedMinutes: 0, sourceCoverage: 'complete' });
  expect(f.writes).toHaveLength(0);
  for (const card of result.cards) {
    const saved = await post('confirm', { schoolId: input.schoolId, conversationId: input.conversationId,
      token: card.token, args: card.args });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ status: 'verified', storage: 'synced' });
  }
  expect(f.writes).toHaveLength(3);
  expect(providerCall).not.toHaveBeenCalled();
});

it('keeps a complete read-only preview when the deployment disables writes', async () => {
  const f = setup(), input = await routed();
  vi.stubEnv('CAMPUS_ASSISTANT_V2_WRITES_ENABLED', 'false');
  const response = await post('workload', input);
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result).toMatchObject({ modelCalls: 0, stopReason: 'WRITES_DISABLED', cards: [],
    workload: { plannedMinutes: 90, unplannedMinutes: 0 } });
  expect(result.workload.sessions.every((row: { cardIndex: unknown }) => row.cardIndex === null)).toBe(true);
  expect(f.writes).toHaveLength(0);
  expect(providerCall).not.toHaveBeenCalled();
});

it('rejects forged source fields, missing route credentials and cross-session access before preparing', async () => {
  const f = setup(), input = await routed();
  for (const patch of [
    { workload: { ...workload, tasks: [{ ...workload.tasks[0], title: 'Forged title' }] } },
    { workload: { ...workload, tasks: [{ ...workload.tasks[0], workspaceId: '../another' }] } },
    { workload: { ...workload, dailyBudgetMinutes: 0 } },
    { consent: true },
  ]) expect((await post('workload', { ...input, ...patch })).status).toBe(422);
  for (const [headers, status] of [
    [{ cookie: '' }, 401], [{ Origin: 'https://example.invalid' }, 403],
    [{ 'X-Campus-Session': 'different-session' }, 409],
  ] as [Record<string, string>, number][]) {
    expect((await post('workload', input, headers)).status).toBe(status);
  }
  expect((await post('workload', { ...input, routeToken: 'invalid' })).status).toBe(409);
  expect(f.adapter.work).not.toHaveBeenCalled();
  expect(f.writes).toHaveLength(0);
  expect(providerCall).not.toHaveBeenCalled();
});

it('uses the existing structured-preview allowance without spending model quota', async () => {
  const f = setup(), input = await routed();
  for (let index = 0; index < 3; index++) expect((await post('workload', input)).status).toBe(200);
  const response = await post('workload', input);
  expect(response.status).toBe(429);
  expect(await response.json()).toMatchObject({ error: 'LOCAL_ACCOUNT_LIMIT' });
  expect(f.adapter.work).toHaveBeenCalledTimes(3);
  expect(f.writes).toHaveLength(0);
  expect(providerCall).not.toHaveBeenCalled();
});

it('accepts all 24 proofs up to 64 KiB for workload while retaining the smaller limit for other actions', async () => {
  const f = setup();
  const binding = { account: f.account, session: sessionContext(session), schoolId: 'fixture-school', conversationId: 'older-workload' };
  const card = signCard(binding, 'propose_personal_event', { title: '準備作業：期末報告',
    date: '2026-11-04', allDay: false, startTime: '12:00', endTime: '12:30' }, 1, FIXTURE_SECRET,
  FIXTURE_NOW - 600_000, undefined, undefined, studyGuardForTask({ id: 'task-urgent', courseId: 'course-a',
    title: '期末報告', dueAt: '2026-11-07T23:59:00+08:00', state: 'open', submitted: false }, 'study'));
  const existing = { issuedContext: binding.session, conversationId: binding.conversationId, token: card.token, args: card.args };
  const input = { schoolId: binding.schoolId, conversationId: 'large-workload',
    workload: { ...workload, existingPlans: Array.from({ length: 24 }, () => existing) } };
  expect(Buffer.byteLength(JSON.stringify(input))).toBeGreaterThan(16384);
  expect(Buffer.byteLength(JSON.stringify(input))).toBeLessThan(65536);
  const bootstrap = await post('workload', input);
  expect(bootstrap.status).toBe(200);
  const route = await bootstrap.json();
  const response = await post('workload', { ...input, conversationId: route.conversationId, routeToken: route.routeToken });
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result.workload.tasks[0].reasons).toContain('existing_plan_changed');
  expect(result.cards).toEqual([]);
  expect(result.workload).not.toHaveProperty('existingPlans');
  expect((await post('workload', { ...input, workload: { ...workload,
    existingPlans: Array.from({ length: 24 }, () => ({ ...existing, token: 'a'.repeat(4000) + '.b' })) } })).status).toBe(413);
  expect((await post('plan', { schoolId: input.schoolId, conversationId: 'old-limit',
    task: { workspaceId: 'course-a', taskId: 'task-urgent', kind: 'assignment' }, padding: 'a'.repeat(17000) })).status).toBe(413);
  expect((await post('workload', { ...input, workload: { ...workload,
    existingPlans: [...input.workload.existingPlans, existing] } })).status).toBe(422);
  expect(f.adapter.work).toHaveBeenCalledTimes(1);
  expect(f.writes).toHaveLength(0);
  expect(providerCall).not.toHaveBeenCalled();
});
