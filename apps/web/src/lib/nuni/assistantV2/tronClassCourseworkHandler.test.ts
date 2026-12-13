// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { NuniError } from '@campus/shared/src/nuni';
import type { CourseworkWorkloadRequest } from '@campus/shared/src/courseworkWorkload';
import { handleNuni } from '../api';
import { readPlatformAssistantPermissions } from '../platformAssistantPermissionStore';
import { sealCookie, SESSION_COOKIE, sessionContext } from '../server';
import { issueRoute } from './actions';
import { createAdapter } from './adapter';
import { prepareCourseworkWorkload } from './courseworkWorkload';
import { FIXTURE_NOW as now, FIXTURE_SECRET as secret } from './fixtures';
import type { Ledger } from './contracts';

const school = vi.hoisted(() => ({ requireBinding: vi.fn(), assertBinding: vi.fn(), requireGrant: vi.fn(),
  assertGrant: vi.fn(), refreshCookies: vi.fn(), identity: vi.fn(), courses: vi.fn(), homework: vi.fn(), model: vi.fn() }));
vi.mock('server-only', () => ({}));
vi.mock('../../server/tronClassBinding', async original => ({
  ...(await original<typeof import('../../server/tronClassBinding')>()),
  createTronClassBindingService: () => ({ requireBinding: school.requireBinding,
    assertCurrent: school.assertBinding, refreshCookies: school.refreshCookies }),
}));
vi.mock('../../server/tronClassAgentGrants', async original => ({
  ...(await original<typeof import('../../server/tronClassAgentGrants')>()),
  createTronClassAgentGrantService: () => ({ require: school.requireGrant, assertCurrent: school.assertGrant }),
}));
vi.mock('../../server/tronClassSchoolIdentity', async original => ({
  ...(await original<typeof import('../../server/tronClassSchoolIdentity')>()), verifyTronClassSchoolIdentity: school.identity,
}));
vi.mock('../../server/tronClassLmsSource', async original => ({
  ...(await original<typeof import('../../server/tronClassLmsSource')>()),
  tronClassLmsReadonlySource: { fetchCourses: school.courses, fetchHomeworkPage: school.homework },
}));
vi.mock('../platformAssistantPermissionStore', async original => ({
  ...(await original<typeof import('../platformAssistantPermissionStore')>()), readPlatformAssistantPermissions: vi.fn(),
}));
vi.mock('./groq', async original => ({
  ...(await original<typeof import('./groq')>()), createProviderModel: () => school.model,
}));

const revision = 'a'.repeat(32), grantVersion = 'b'.repeat(32);
const session = { sessionHandle: 'ps_' + 't'.repeat(43), expiresAt: now + 3600000 };
const target = { source: 'tronclass' as const, courseId: 12, homeworkId: 51, revision, kind: 'assignment' as const };
let accountSequence = 7000;
let account: string, currentAccount: string, currentRevision: string;
let readAllowed: boolean, writes: number, revokeOnLedger: boolean, switchOnSource: boolean;
let submitted: unknown, deadline: string;
let boundCookies: Record<string, string>;
let ledger: Ledger;
let fetcher: ReturnType<typeof vi.fn>;
const binding = () => ({ account, session: sessionContext(session), conversationId: 'tc-coursework-flow', schoolId: 'pu' });

function request(action: string, input: object) {
  return new NextRequest(`http://localhost:3000/api/nuni/assistant/${action}`, { method: 'POST',
    headers: { cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, session)}`,
      'X-Campus-Session': sessionContext(session), Origin: 'http://localhost:3000', 'Content-Type': 'application/json' },
    body: JSON.stringify(input) });
}
const send = (action: string, input: object) => handleNuni(request(action, input), ['assistant', action]);
const plan = (task: object = target, schoolId = 'pu') => send('plan', { schoolId, conversationId: binding().conversationId,
  routeToken: issueRoute({ ...binding(), schoolId }, secret), task });
const workloadRequest = (patch: Partial<CourseworkWorkloadRequest> = {}): CourseworkWorkloadRequest => ({
  tasks: [{ ...target, estimatedMinutes: 90 }], dailyBudgetMinutes: 180, sessionMinutes: 30,
  fromTime: '18:00', toTime: '21:00', ...patch,
});
const workload = (selected = workloadRequest(), schoolId = 'pu') => send('workload', { schoolId,
  conversationId: binding().conversationId, routeToken: issueRoute({ ...binding(), schoolId }, secret), workload: selected });

beforeEach(async () => {
  vi.clearAllMocks();
  vi.spyOn(Date, 'now').mockReturnValue(now);
  vi.spyOn(console, 'info').mockImplementation(() => {});
  for (const [key, value] of Object.entries({ CAMPUS_BACKEND: 'nuni', CAMPUS_ASSISTANT_ENABLED: 'true',
    CAMPUS_ASSISTANT_V2_ENABLED: 'true', CAMPUS_ASSISTANT_V2_WRITES_ENABLED: 'true', BFF_SESSION_SECRET: secret,
    WEB_PUBLIC_ORIGIN: 'http://localhost:3000', NUNI_API_BASE_URL: 'https://synthetic.invalid', FLY_MACHINE_ID: '', GROQ_API_KEY: '' }))
    vi.stubEnv(key, value);
  account = 'pa_00000000-0000-4000-8000-' + String(++accountSequence).padStart(12, '0');
  currentAccount = account; currentRevision = revision;
  readAllowed = true; writes = 0; revokeOnLedger = false; switchOnSource = false;
  submitted = false; deadline = '2026-11-05T23:59:00+08:00';
  boundCookies = { session: 'synthetic-school-cookie' };
  const check = (owner: string, expected = revision) => {
    expect(owner).toBe(`platform:${account}`);
    if (expected !== currentRevision) throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
  };
  const grant = () => ({ revision: currentRevision, version: grantVersion,
    permissions: { readCourseData: readAllowed, downloadMaterials: false, prepareHomework: false }, updatedAt: new Date(now).toISOString() });
  school.requireBinding.mockImplementation(async (owner, expected) => {
    check(owner, expected);
    return { schoolId: 'pu', revision: currentRevision, account: 's1234567', userId: 7, userName: '合成學生',
      cookies: { ...boundCookies }, expiresAt: new Date(now + 3600000).toISOString() };
  });
  school.refreshCookies.mockImplementation(async (owner, previous, next) => {
    check(owner, previous.revision);
    expect(previous.cookies).toEqual(boundCookies);
    boundCookies = { ...next };
  });
  school.assertBinding.mockImplementation(async (owner, expected) => { check(owner, expected); });
  school.requireGrant.mockImplementation(async (owner, scope, expected) => {
    check(owner, expected); expect(scope).toBe('readCourseData');
    if (!readAllowed) throw new NuniError(403, 'TRONCLASS_AGENT_PERMISSION_REQUIRED');
    return grant();
  });
  school.assertGrant.mockImplementation(async (owner, expected, scope) => {
    check(owner, expected.revision); expect(scope).toBe('readCourseData');
    if (!readAllowed) throw new NuniError(403, 'TRONCLASS_AGENT_PERMISSION_REQUIRED');
    if (expected.version !== grantVersion) throw new NuniError(409, 'TRONCLASS_AGENT_PERMISSION_CHANGED');
  });
  school.identity.mockImplementation(async bound => {
    expect(bound.account).toBe('s1234567'); expect(bound.userId).toBe(7);
    return { schoolId: 'pu', issuer: 'https://tronclass.pu.edu.tw', subject: '7', account: 's1234567',
      role: 'student', studentId: '1234567', displayName: '合成學生' };
  });
  school.courses.mockImplementation(async (cookies, options) => {
    expect(cookies).toEqual(boundCookies);
    expect(options.userId).toBe(7);
    return options.status === 'ongoing' ? [{ id: 12, name: '真來源格式課程', status: 'ongoing', role: 'student' }] : [];
  });
  school.homework.mockImplementation(async (_cookies, courseId, page, pageSize) => {
    expect(courseId).toBe(12); expect(page).toBe(1); expect(pageSize).toBeGreaterThan(0);
    if (switchOnSource) currentAccount = 'pa_00000000-0000-4000-8000-000000099999';
    return { ok: true, value: { homework_activities: [{ id: 51, course_id: 12, title: '樹與圖作業', deadline,
      submitted, data: { description: '合成來源題目' } }], total: 1 } };
  });
  school.model.mockRejectedValue(new Error('Selected-source requests must not reach the model'));
  vi.mocked(readPlatformAssistantPermissions).mockImplementation(async accountId => ({ scope: 'platform-account', accountId, revision: 1,
    permissions: { createPersonalEvent: true, prepareFoodOrder: false, submitAssignment: false, submitTronClassHomework: false } }));
  const base = { schoolId: 'pu', academicYear: '115', semester: '1', batchId: 'synthetic-batch',
    importedAt: '2026-11-01T00:00:00Z', source: { type: 'paste' as const, line: 1, rawText: '' } };
  ledger = { schoolId: 'pu', revision: 1, updatedAt: '2026-11-04T02:00:00Z', records: [
    { ...base, id: 'class-before', kind: 'timetable', title: '合成早課', dayOfWeek: 3, startTime: '09:10', endTime: '10:00' },
    { ...base, id: 'class-after', kind: 'timetable', title: '合成午課', dayOfWeek: 3, startTime: '13:10', endTime: '15:00' },
  ] };
  fetcher = vi.fn(async (url: string, init: RequestInit) => {
    expect(new URL(url).origin).toBe('https://synthetic.invalid');
    expect(init.headers).toMatchObject({ Authorization: 'Platform ' + session.sessionHandle });
    expect(init.cache).toBe('no-store'); expect(init.redirect).toBe('error');
    const path = new URL(url).pathname.replace('/v1/auth/platform/', '');
    if (path === 'sessions/current') return Response.json({ authenticated: true, platformAccountId: currentAccount, isPlatformOperator: false });
    if (path === 'class-workspaces') return Response.json({ workspaces: [] });
    if (path === 'personal-imports/read') {
      if (revokeOnLedger) readAllowed = false;
      return Response.json(ledger);
    }
    if (path === 'personal-imports/write') {
      const input = JSON.parse(String(init.body));
      expect(input.schoolId).toBe('pu'); expect(input.expectedRevision).toBe(ledger.revision);
      writes++;
      ledger = { ...ledger, records: structuredClone(input.records), revision: ledger.revision + 1 };
      return Response.json(ledger);
    }
    throw new Error('Unexpected transport path: ' + path);
  });
  vi.stubGlobal('fetch', fetcher);
  await import('./handler');
  await import('./tronClassCourseworkAdapter');
});
afterEach(() => {
  expect(school.model).not.toHaveBeenCalled();
  vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals();
});

it('uses the real adapter and school parser from planning through verified write and scoped followup within the existing API budget', async () => {
  const response = await plan();
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result).toMatchObject({ stopReason: '', modelCalls: 0, simulation: false });
  expect(result.cards).toHaveLength(1); expect(writes).toBe(0);
  expect(fetcher.mock.calls.length).toBeLessThanOrEqual(12);
  expect(school.homework).toHaveBeenCalledOnce(); expect(school.courses).toHaveBeenCalledTimes(4);
  expect(school.identity).toHaveBeenCalledOnce();
  expect(fetcher.mock.calls.every(([url]) => !String(url).includes('class-workspaces'))).toBe(true);
  fetcher.mockClear();
  const card = result.cards[0];
  const saved = await send('confirm', { schoolId: 'pu', conversationId: binding().conversationId, token: card.token, args: card.args });
  expect(saved.status).toBe(200);
  expect(await saved.json()).toMatchObject({ status: 'verified', storage: 'synced', mutationId: card.mutationId, replay: false });
  expect(writes).toBe(1); expect(school.homework).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls.length).toBeLessThanOrEqual(12);
  const followup = await send('followup', { schoolId: 'pu', conversationId: binding().conversationId,
    issuedContext: binding().session, token: card.token, args: card.args });
  expect(followup.status).toBe(200);
  expect(await followup.json()).toMatchObject({ task: target, status: 'scheduled', calendar: 'matching' });
  expect(writes).toBe(1);
});

it.each(['teacher', 'unknown', undefined])('rejects per-course role %s before reading private homework or planning', async role => {
  school.courses.mockImplementation(async (_cookies, options) => options.status === 'ongoing'
    ? [{ id: 12, name: '角色待核對課程', status: 'ongoing', ...(role === undefined ? {} : { role }) }] : []);
  const response = await plan();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ cards: [], stopReason: 'COURSEWORK_UNAVAILABLE' });
  expect(school.homework).not.toHaveBeenCalled();
  const remaining = await workload();
  expect(remaining.status).toBe(200);
  expect(await remaining.json()).toMatchObject({ cards: [], workload: { plannedMinutes: 0, sourceCoverage: 'partial' } });
  expect(school.homework).not.toHaveBeenCalled();
  expect(writes).toBe(0);
});

it('plans homework for a complete non-instructor list without an explicit role', async () => {
  const other = { id: 501, name: '林老師' };
  school.courses.mockImplementation(async (_cookies, options) => options.status === 'ongoing'
    ? [{ id: 12, name: '顯示修課課程', status: 'ongoing', instructors: [other], teachers: [other] }] : []);
  const response = await plan();
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result.cards).toHaveLength(1);
  expect(result.stopReason).toBe('');
  expect(school.homework).toHaveBeenCalledOnce();
  const remaining = await workload();
  expect(remaining.status).toBe(200);
  expect(await remaining.json()).toMatchObject({
    workload: { plannedMinutes: 90, sourceCoverage: 'complete' },
  });
  expect(writes).toBe(0);
});

it('rejects a missing instructor list without an explicit role before reading private homework or planning', async () => {
  school.courses.mockImplementation(async (_cookies, options) => options.status === 'ongoing'
    ? [{ id: 12, name: '顯示修課課程', status: 'ongoing' }] : []);
  const response = await plan();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ cards: [], stopReason: 'COURSEWORK_UNAVAILABLE' });
  expect(school.homework).not.toHaveBeenCalled();
  const remaining = await workload();
  expect(remaining.status).toBe(200);
  expect(await remaining.json()).toMatchObject({ cards: [], workload: { plannedMinutes: 0, sourceCoverage: 'partial' } });
  expect(school.homework).not.toHaveBeenCalled();
  expect(writes).toBe(0);
});

it('rejects a complete instructor list that includes the bound user before reading private homework or planning', async () => {
  const self = { id: 7, name: '合成學生' };
  school.courses.mockImplementation(async (_cookies, options) => options.status === 'ongoing'
    ? [{ id: 12, name: '授課課程', status: 'ongoing', instructors: [self], teachers: [self] }] : []);
  const response = await plan();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ cards: [], stopReason: 'COURSEWORK_UNAVAILABLE' });
  expect(school.homework).not.toHaveBeenCalled();
  const remaining = await workload();
  expect(remaining.status).toBe(200);
  expect(await remaining.json()).toMatchObject({ cards: [], workload: { plannedMinutes: 0, sourceCoverage: 'partial' } });
  expect(school.homework).not.toHaveBeenCalled();
  expect(writes).toBe(0);
});

it('rejects confirmation when authenticated course membership becomes unknown', async () => {
  const result = await (await plan()).json();
  expect(result.cards).toHaveLength(1);
  const card = result.cards[0];
  school.courses.mockImplementation(async (_cookies, options) => options.status === 'ongoing'
    ? [{ id: 12, name: '真來源格式課程', status: 'ongoing', role: 'student', enroll_role: 'teacher' }] : []);
  school.homework.mockClear();
  const response = await send('confirm', { schoolId: 'pu', conversationId: binding().conversationId, token: card.token, args: card.args });
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ error: 'COURSEWORK_UNAVAILABLE' });
  expect(school.homework).not.toHaveBeenCalled();
  expect(writes).toBe(0);
});

it('rejects confirmation when upcoming courses fail while an ongoing grant remains', async () => {
  const result = await (await plan()).json();
  expect(result.cards).toHaveLength(1);
  const card = result.cards[0];
  school.courses.mockImplementation(async (_cookies, options) => {
    if (options.status === 'upcoming') throw new Error('upcoming unavailable');
    return [{ id: 12, name: '真來源格式課程', status: 'ongoing', role: 'student' }];
  });
  school.homework.mockClear();
  const response = await send('confirm', { schoolId: 'pu', conversationId: binding().conversationId, token: card.token, args: card.args });
  expect(response.status).toBe(502);
  expect(await response.json()).toMatchObject({ error: 'COURSEWORK_UNAVAILABLE' });
  expect(school.homework).not.toHaveBeenCalled();
  expect(writes).toBe(0);
});

it('keeps confirmation when enrollment is a complete non-instructor list without an explicit role', async () => {
  const result = await (await plan()).json();
  expect(result.cards).toHaveLength(1);
  const card = result.cards[0];
  const other = { id: 501, name: '林老師' };
  school.courses.mockImplementation(async (_cookies, options) => options.status === 'ongoing'
    ? [{ id: 12, name: '真來源格式課程', status: 'ongoing', instructors: [other], teachers: [other] }] : []);
  school.homework.mockClear();
  const response = await send('confirm', { schoolId: 'pu', conversationId: binding().conversationId, token: card.token, args: card.args });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ status: 'verified', storage: 'synced' });
  expect(school.homework).toHaveBeenCalled();
  expect(writes).toBe(1);
});

it('rejects confirmation when the instructor list is missing', async () => {
  const result = await (await plan()).json();
  expect(result.cards).toHaveLength(1);
  const card = result.cards[0];
  school.courses.mockImplementation(async (_cookies, options) => options.status === 'ongoing'
    ? [{ id: 12, name: '真來源格式課程', status: 'ongoing' }] : []);
  school.homework.mockClear();
  const response = await send('confirm', { schoolId: 'pu', conversationId: binding().conversationId, token: card.token, args: card.args });
  expect(response.status).toBe(403);
  expect(await response.json()).toMatchObject({ error: 'COURSEWORK_UNAVAILABLE' });
  expect(school.homework).not.toHaveBeenCalled();
  expect(writes).toBe(0);
});

it.each(['submitted', 'deadline', 'rebind'] as const)('rereads and withdraws an old card after a %s change', async change => {
  const result = await (await plan()).json();
  expect(result.cards).toHaveLength(1);
  if (change === 'submitted') submitted = true;
  if (change === 'deadline') deadline = '2026-11-05T19:00:00+08:00';
  if (change === 'rebind') currentRevision = 'c'.repeat(32);
  const card = result.cards[0];
  const response = await send('confirm', { schoolId: 'pu', conversationId: binding().conversationId, token: card.token, args: card.args });
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ error: change === 'rebind' ? 'TRONCLASS_BINDING_CHANGED' : 'COURSEWORK_CHANGED' });
  expect(writes).toBe(0);
});

it.each([null, 'false', 0])('does not promote an unknown submitted value %j to unfinished work', async value => {
  submitted = value;
  const response = await plan();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ cards: [], stopReason: 'COURSEWORK_UNAVAILABLE' });
  expect(writes).toBe(0);
});

it('withdraws a source read when the platform session switches accounts while awaiting the school', async () => {
  switchOnSource = true;
  const response = await plan();
  expect(response.status).toBe(401);
  expect(await response.json()).toMatchObject({ error: 'SESSION_CHANGED' });
  expect(writes).toBe(0);
});

it('rechecks the school read grant after the calendar read before publishing a confirmation card', async () => {
  revokeOnLedger = true;
  const response = await plan();
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ cards: [], stopReason: 'TRONCLASS_AGENT_PERMISSION_REQUIRED' });
  expect(writes).toBe(0);
});

it('does not let numeric legacy nuni task IDs enter the school integration or bypass workspace access', async () => {
  const response = await plan({ workspaceId: '12', taskId: '51', kind: 'assignment' });
  expect(await response.json()).toMatchObject({ cards: [], stopReason: 'COURSEWORK_UNAVAILABLE' });
  expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/class-workspaces'))).toBe(true);
  expect(school.requireBinding).not.toHaveBeenCalled(); expect(school.homework).not.toHaveBeenCalled();
  expect(writes).toBe(0);
});

it('rejects non-PU and missing verified platform principals before any school read', async () => {
  const response = await plan(target, 'ntu');
  expect(response.status).toBe(403);
  const source = createAdapter(session, 'pu', new AbortController().signal);
  await expect(source.adapter.tronClassCoursework!(target)).rejects.toMatchObject({ status: 401 });
  expect(school.requireBinding).not.toHaveBeenCalled(); expect(school.homework).not.toHaveBeenCalled();
  expect(writes).toBe(0);
});

it('runs a real batch workload route and saves all sessions with fresh school checks and receipts', async () => {
  school.homework.mockImplementation(async (_cookies, courseId, page) => {
    expect(courseId).toBe(12); expect(page).toBe(1);
    return { ok: true, value: { homework_activities: [51, 52].map(id => ({ id, course_id: 12,
      title: `作業${id}`, deadline, submitted: false, data: { description: `題目${id}` } })), total: 2 } };
  });
  const response = await workload(workloadRequest({ tasks: [{ ...target, estimatedMinutes: 60 },
    { ...target, homeworkId: 52, estimatedMinutes: 30 }] }));
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result).toMatchObject({ modelCalls: 0, simulation: false,
    workload: { plannedMinutes: 90, unplannedMinutes: 0, sourceCoverage: 'complete' } });
  expect(result.cards).toHaveLength(3);
  expect(school.homework).toHaveBeenCalledOnce();
  expect(school.courses).toHaveBeenCalledTimes(4);
  expect(school.identity).toHaveBeenCalledOnce();
  expect(writes).toBe(0);
  expect(fetcher.mock.calls.every(([url]) => !String(url).includes('class-workspaces'))).toBe(true);
  for (const card of result.cards) {
    const saved = await send('confirm', { schoolId: 'pu', conversationId: binding().conversationId,
      token: card.token, args: card.args });
    expect(saved.status).toBe(200);
    expect(await saved.json()).toMatchObject({ status: 'verified', mutationId: card.mutationId });
  }
  expect(writes).toBe(3);
  expect(school.homework).toHaveBeenCalledTimes(4);
});

it.each([false, true])('keeps the 12-unit adapter budget with two course reads, rotations=%s, and reports the third unplanned', async rotate => {
  school.courses.mockImplementation(async (cookies, options) => {
    expect(cookies).toEqual(boundCookies);
    return options.status === 'ongoing' ? [12, 13, 14].map(id => ({ id, name: `課程${id}`, status: 'ongoing', role: 'student' })) : [];
  });
  school.homework.mockImplementation(async (cookies, courseId, page) => {
    expect(cookies).toEqual(boundCookies); expect(page).toBe(1);
    return { ok: true, value: { homework_activities: [{ id: 51, course_id: courseId, title: `作業${courseId}`,
      deadline, submitted: false, data: { description: '合成題目' } }], total: 1 } };
  });
  if (rotate) school.identity.mockImplementation(async bound => ({ schoolId: 'pu', issuer: 'https://tronclass.pu.edu.tw',
    subject: String(bound.userId), account: bound.account, role: 'student', studentId: '1234567', displayName: '合成學生',
    updatedCookies: { session: bound.cookies.session + '-rotated' } }));
  const runtime = createAdapter(session, 'pu', new AbortController().signal);
  await runtime.principal();
  const result = await prepareCourseworkWorkload({ workload: workloadRequest({ tasks: [12, 13, 14]
    .map(courseId => ({ ...target, courseId, estimatedMinutes: 30 })) }), adapter: runtime.adapter,
    binding: binding(), secret, now, writes: true, signal: new AbortController().signal });
  expect(result.workload).toMatchObject({ plannedMinutes: 60, unplannedMinutes: 30, sourceCoverage: 'partial' });
  expect(result.workload.tasks[2]).toMatchObject({ courseId: 14, plannedMinutes: 0, reasons: ['api_budget'] });
  expect(runtime.apiCalls()).toBe(rotate ? 11 : 9);
  expect(school.homework).toHaveBeenCalledTimes(2);
  expect(school.identity).toHaveBeenCalledTimes(2);
  expect(school.refreshCookies).toHaveBeenCalledTimes(rotate ? 2 : 0);
  expect(writes).toBe(0);
});

it.each(['unknown-submitted', 'partial-feed', 'missing-task'] as const)('does not infer a complete batch from %s', async failure => {
  school.homework.mockResolvedValue({ ok: true, value: { homework_activities: [{ id: 51, course_id: 12,
    title: '作業51', deadline, submitted: failure === 'unknown-submitted' ? null : false,
    data: { description: '合成題目' } }], total: failure === 'partial-feed' ? 3 : 1 } });
  const response = await workload(workloadRequest({ tasks: [{ ...target, estimatedMinutes: 30 },
    { ...target, homeworkId: 52, estimatedMinutes: 30 }] }));
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ cards: [], workload: { plannedMinutes: 0, sourceCoverage: 'partial' } });
  expect(writes).toBe(0);
});

it('rejects a TronClass workload outside PU before reading its sources', async () => {
  const response = await workload(workloadRequest(), 'ntu');
  expect(response.status).toBe(403);
  expect(school.requireBinding).not.toHaveBeenCalled();
  expect(school.homework).not.toHaveBeenCalled();
  expect(writes).toBe(0);
});
