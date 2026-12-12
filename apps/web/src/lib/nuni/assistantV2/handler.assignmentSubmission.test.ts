// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import type { NuniAssignment } from '@campus/shared/src/nuni';
import { parseAssistantAssignmentSubmissionArgs, parseAssistantAssignmentSubmissionResult } from '@campus/shared/src/assistantAssignmentSubmission';
import { parseAssistantAssignmentTargetRead } from '@campus/shared/src/assistantAssignmentTargets';
import { handleNuni } from '../api';
import { defaultAssignmentFileStores, resetAssignmentFileStores } from '../assignmentFileStore';
import { sealCookie, SESSION_COOKIE, sessionContext, type PlatformSession } from '../server';
import { assignmentBodyHash, ASSIGNMENT_SUBMISSION_MESSAGES } from './assignmentSubmission';
import type { Card } from './contracts';

const mocks = vi.hoisted(() => ({ permission: vi.fn(), model: vi.fn() }));
vi.mock('../platformAssistantPermissionStore', () => ({ readPlatformAssistantPermissions: mocks.permission }));
vi.mock('./groq', async original => ({
  ...(await original<typeof import('./groq')>()),
  createProviderModel: () => mocks.model,
}));
const now = Date.parse('2026-12-11T01:00:00.000Z');
const secret = 'synthetic-assignment-handler-secret-over-thirty-two';
const session: PlatformSession = { sessionHandle: `ps_${'h'.repeat(43)}`, expiresAt: now + 3600_000 };
const workspaceId = 'cw_11111111-1111-4111-8111-111111111111';
const assignmentId = 'cwa_22222222-2222-4222-8222-222222222222';
const originalBody = '  這是學生自行撰寫的文字。\n  第二段保留縮排與標點。  ';
const submissionPath = `class-workspaces/${workspaceId}/assignments/${assignmentId}/submit-first`;
const task = { workspaceId, assignmentId, body: originalBody };

/** Only the remote Platform HTTP boundary and permission database are synthetic.
 * handleNuni, createAdapter, shared clients and the durable file service are real. */
function fixture() {
  const account = `pa_${randomUUID()}`;
  const state = { permission: true, capability: true, currentAccount: account, sessionValid: true,
    loseResponse: false, schoolId: 'pu', role: 'student', courseVersion: 1 };
  const calls: { path: string; body?: Record<string, unknown> }[] = [];
  let assignment: NuniAssignment = { id: assignmentId, workspaceId, title: '合成原文作業',
    instructions: '請由學生自行撰寫。', state: 'open', dueAt: '2026-12-12T00:00:00.000Z',
    createdAt: '2026-12-10T00:00:00.000Z', closedAt: null, unitId: null, unitTitle: null,
    submissionCount: 0, mySubmission: null };
  const workspace = () => ({ id: workspaceId, title: '合成課程', state: 'active', memberRole: state.role });
  const submit = (body: string) => {
    assignment = { ...assignment, submissionCount: 1, mySubmission: { assignmentId, platformAccountId: account,
      displayName: '合成同學', body, state: 'submitted', submittedAt: new Date(now).toISOString(),
      teacherFeedback: null, reviewedAt: null } };
  };
  mocks.permission.mockImplementation(async (accountId: string) => ({
    scope: 'platform-account', accountId, revision: 1,
    permissions: { createPersonalEvent: false, prepareFoodOrder: false, submitAssignment: state.permission },
  }));
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit) => {
    const path = new URL(input).pathname.replace('/v1/auth/platform/', '');
    const body = init.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
    expect(new Headers(init.headers).get('Authorization')).toMatch(/^Platform ps_/);
    expect(init.cache).toBe('no-store');
    calls.push({ path, body });
    if (path === 'sessions/current') return state.sessionValid
      ? Response.json({ authenticated: true, platformAccountId: state.currentAccount, isPlatformOperator: false })
      : Response.json({ error: 'SESSION_EXPIRED' }, { status: 401 });
    if (path === 'class-workspaces') return Response.json({ workspaces: [workspace()] });
    if (path === `class-workspaces/${workspaceId}`) return Response.json(workspace());
    if (path === 'course-access/workspace-course') return Response.json({ workspaceId,
      membershipActive: true, memberRole: state.role, status: 'reviewed', course: {
        id: 'ccd_44444444-4444-4444-8444-444444444444', workspaceId, version: state.courseVersion,
        schoolId: state.schoolId, academicYear: '115', semester: '1', title: '合成課程',
        courseCode: 'TEST101', teacher: '合成老師', className: '合成班', verification: 'administrator-reviewed',
      } });
    if (path === `class-workspaces/${workspaceId}/assignments`)
      return Response.json({ assignments: [assignment] });
    if (path === `class-workspaces/${workspaceId}/quizzes`) return Response.json({ quizzes: [] });
    if (path === submissionPath && !body) return state.capability
      ? Response.json({ version: 1, atomicIfUnsubmitted: true, workspaceId, assignmentId })
      : Response.json({ error: 'NOT_FOUND' }, { status: 404 });
    if (path === submissionPath && body) {
      if (assignment.mySubmission) return Response.json({ error: 'ASSIGNMENT_ALREADY_SUBMITTED' }, { status: 409 });
      submit(String(body.body));
      if (state.loseResponse) throw new Error('synthetic response lost after commit');
      return Response.json(assignment);
    }
    throw new Error(`Unexpected synthetic HTTP resource ${path}`);
  }));
  function send(action: string, input: object, options: { headers?: Record<string, string>; session?: PlatformSession } = {}) {
    const active = options.session ?? session;
    const request = new NextRequest(`http://localhost:3000/api/nuni/assistant/${action}`, {
      method: 'POST', headers: {
        cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, active)}`,
        'X-Campus-Session': sessionContext(active), Origin: 'http://localhost:3000',
        'Content-Type': 'application/json', ...options.headers,
      }, body: JSON.stringify(input),
    });
    return handleNuni(request, ['assistant', action]);
  }
  async function previewResponse(schoolId = 'pu') {
    const first = await send('assignment-preview', { schoolId, conversationId: randomUUID(), task });
    expect(first.status).toBe(200);
    const route = await first.json() as { bootstrap: boolean; conversationId: string; routeToken: string };
    expect(route.bootstrap).toBe(true);
    const response = await send('assignment-preview', { schoolId, conversationId: route.conversationId,
      routeToken: route.routeToken, task });
    return { response, route };
  }
  async function preview() {
    const { response, route } = await previewResponse();
    expect(response.status).toBe(200);
    const result = await response.json() as { cards: Card[]; modelCalls: number; dataRead: boolean };
    expect(result.modelCalls).toBe(0);
    expect(result.cards).toHaveLength(1);
    const card = { ...result.cards[0], args: parseAssistantAssignmentSubmissionArgs(result.cards[0].args) };
    return { card, route, payload: { schoolId: 'pu', conversationId: route.conversationId,
      token: card.token, args: card.args } };
  }
  return { account, state, calls, send, previewResponse, preview, submit,
    writes: () => calls.filter(call => call.path === submissionPath && call.body) };
}

beforeEach(() => {
  resetAssignmentFileStores();
  vi.spyOn(Date, 'now').mockReturnValue(now);
  vi.spyOn(console, 'info').mockImplementation(() => {});
  vi.stubEnv('CAMPUS_BACKEND', 'nuni');
  vi.stubEnv('CAMPUS_ASSISTANT_ENABLED', 'true');
  vi.stubEnv('CAMPUS_ASSISTANT_V2_ENABLED', 'true');
  vi.stubEnv('CAMPUS_ASSISTANT_V2_WRITES_ENABLED', 'true');
  vi.stubEnv('ASSIGNMENT_FILE_SUBMIT_ENABLED', 'true');
  vi.stubEnv('BFF_SESSION_SECRET', secret);
  vi.stubEnv('NUNI_API_BASE_URL', 'https://assignment-handler-fixture.invalid');
  vi.stubEnv('WEB_PUBLIC_ORIGIN', 'http://localhost:3000');
  vi.stubEnv('GROQ_API_KEY', '');
  mocks.permission.mockReset();
  mocks.model.mockReset().mockRejectedValue(new Error('A model must never see submission text'));
});
afterEach(() => {
  resetAssignmentFileStores();
  vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals();
});

describe('assignment submission through the real BFF routing and writer', () => {
  it('selects authenticated targets, bootstraps, previews, confirms once and independently reads the original receipt', async () => {
    const f = fixture();
    const read = await f.send('assignment-targets', { schoolId: 'pu', conversationId: 'choose-assignment' });
    expect(read.status).toBe(200);
    const targets = parseAssistantAssignmentTargetRead(await read.json(), { schoolId: 'pu', accountId: f.account });
    expect(targets.targets).toEqual([{ workspaceId, assignmentId, courseTitle: '合成課程',
      assignmentTitle: '合成原文作業', dueAt: '2026-12-12T00:00:00.000Z' }]);
    const { card, payload } = await f.preview();
    expect(f.writes()).toHaveLength(0);
    expect(card.tool).toBe('propose_assignment_submission');
    expect(card.args).toMatchObject({ workspaceId, assignmentId, body: originalBody.trim(),
      bodyHash: assignmentBodyHash(originalBody.trim()) });
    expect(await defaultAssignmentFileStores().index.getIdempotency(f.account, card.mutationId)).toBeNull();
    const confirmed = await f.send('confirm', payload);
    expect(confirmed.status).toBe(200);
    expect(parseAssistantAssignmentSubmissionResult(await confirmed.json(), { schoolId: 'pu',
      platformAccountId: f.account, mutationId: card.mutationId, args: card.args })).toMatchObject({
      status: 'verified', replay: false, body: originalBody.trim(),
    });
    expect(f.calls.at(-1)?.path).toBe(`class-workspaces/${workspaceId}/assignments`);
    expect(await defaultAssignmentFileStores().index.getIdempotency(f.account, card.mutationId)).not.toBeNull();
    for (const action of ['confirm', 'reconcile']) {
      const response = await f.send(action, payload);
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ status: 'verified', body: originalBody.trim(), replay: true });
    }
    expect(f.writes()).toEqual([{ path: submissionPath,
      body: { body: originalBody.trim(), idempotencyKey: `${card.mutationId}:text` } }]);
    expect(mocks.model).not.toHaveBeenCalled();
  }, 15000); // The first real route also loads the BFF's dynamic handler graph.

  it.each([originalBody.trim(), '學生提供的原文段落。'.repeat(150)])(
    'intercepts a literal ordinary ask without model consent, generation, a signed action or any write', async body => {
      const f = fixture();
      const response = await f.send('ask', { schoolId: 'pu', conversationId: 'literal-assignment',
        question: `幫我繳交作業，內容：${body}`, consent: false, history: [] });
      expect(response.status).toBe(200);
      expect(await response.json()).toMatchObject({ modelCalls: 0, cards: [],
        assignmentDraft: { body, selector: '', targets: [{ workspaceId, assignmentId }] } });
      expect(f.writes()).toHaveLength(0);
      expect(mocks.model).not.toHaveBeenCalled();
    },
  );

  it('uses the new independent permission and rechecks it when the selected card is confirmed', async () => {
    const f = fixture(); f.state.permission = false;
    const blocked = await f.previewResponse();
    expect(blocked.response.status).toBe(403);
    expect(await blocked.response.json()).toMatchObject({ error: 'ASSISTANT_PERMISSION_DENIED' });
    expect(f.calls.every(call => call.path === 'sessions/current')).toBe(true);
    f.state.permission = true;
    const { payload } = await f.preview();
    f.state.permission = false;
    const result = await f.send('confirm', payload);
    expect(result.status).toBe(403);
    expect(await result.json()).toMatchObject({ error: 'ASSISTANT_PERMISSION_DENIED' });
    expect(f.writes()).toHaveLength(0);
    expect(mocks.model).not.toHaveBeenCalled();
  });

  it.each(['school', 'teacher'] as const)('rejects a %s scope mismatch before reading private assignments or dispatching', async mismatch => {
    const f = fixture();
    if (mismatch === 'school') f.state.schoolId = 'nthu';
    else f.state.role = 'owner-teacher';
    const read = await f.send('assignment-targets', { schoolId: 'pu', conversationId: 'scope-targets' });
    if (mismatch === 'teacher') {
      expect(read.status).toBe(200);
      expect(await read.json()).toMatchObject({ targets: [] });
    } else {
      expect(read.status).toBe(503);
      expect(await read.json()).toMatchObject({ error: 'COURSE_INVALID_RESPONSE' });
    }
    const { response } = await f.previewResponse();
    expect(response.status).toBe(mismatch === 'school' ? 503 : 403);
    expect(f.calls.some(call => call.path.endsWith('/assignments'))).toBe(false);
    expect(f.calls.some(call => call.path === submissionPath)).toBe(false);
    expect(f.writes()).toHaveLength(0);
    expect(mocks.model).not.toHaveBeenCalled();
  });

  it('reports the undeployed atomic API explicitly and never falls back to the updating submit route', async () => {
    const f = fixture(); f.state.capability = false;
    const { response } = await f.previewResponse();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'ASSIGNMENT_SUBMISSION_NOT_CONNECTED',
      message: ASSIGNMENT_SUBMISSION_MESSAGES.ASSIGNMENT_SUBMISSION_NOT_CONNECTED });
    expect(f.writes()).toHaveLength(0);
    expect(f.calls.some(call => call.path.endsWith('/submit'))).toBe(false);
    expect(mocks.model).not.toHaveBeenCalled();
  });

  it('preserves an existing submission discovered after preview and reports that it was not replaced', async () => {
    const f = fixture(), { payload } = await f.preview();
    f.submit('另一端已繳交的內容');
    const response = await f.send('confirm', payload);
    expect(response.status).toBe(409);
    expect(await response.json()).toEqual({ error: 'ASSIGNMENT_ALREADY_SUBMITTED',
      message: ASSIGNMENT_SUBMISSION_MESSAGES.ASSIGNMENT_ALREADY_SUBMITTED });
    const read = await f.send('reconcile', payload);
    expect(await read.json()).toMatchObject({ status: 'conflict', retryable: false });
    expect(f.writes()).toHaveLength(0);
  });

  it('authenticates the current account, session, school and exact original text before touching the writer', async () => {
    const f = fixture(), { payload, card } = await f.preview();
    f.calls.length = 0;
    for (const input of [{ ...payload, schoolId: 'nthu' },
      { ...payload, args: { ...card.args, body: '改寫內容' } }]) {
      const response = await f.send('confirm', input);
      expect(response.status).toBe(409);
    }
    f.state.currentAccount = `pa_${randomUUID()}`;
    expect((await f.send('confirm', payload)).status).toBe(409);
    f.state.currentAccount = f.account;
    expect((await f.send('confirm', payload, { session: { ...session, sessionHandle: `ps_${'z'.repeat(43)}` } })).status).toBe(409);
    f.state.sessionValid = false;
    expect((await f.send('confirm', payload)).status).toBe(401);
    expect(f.calls.every(call => call.path === 'sessions/current')).toBe(true);
    expect(f.writes()).toHaveLength(0);
  });

  it('reads back a committed but lost response after card expiry and permission revocation without resending', async () => {
    const f = fixture(), { payload, card } = await f.preview();
    f.state.loseResponse = true;
    expect((await f.send('confirm', payload)).status).toBe(503);
    f.state.permission = false; f.state.capability = false;
    vi.stubEnv('ASSIGNMENT_FILE_SUBMIT_ENABLED', 'false');
    vi.stubEnv('CAMPUS_ASSISTANT_V2_WRITES_ENABLED', 'false');
    vi.spyOn(Date, 'now').mockReturnValue(now + 600_000);
    const read = await f.send('reconcile', payload);
    expect(read.status).toBe(200);
    expect(parseAssistantAssignmentSubmissionResult(await read.json(), { schoolId: 'pu',
      platformAccountId: f.account, mutationId: card.mutationId, args: card.args })).toMatchObject({
      status: 'verified', replay: true, body: originalBody.trim(),
    });
    expect(f.writes()).toHaveLength(1);
    expect(mocks.model).not.toHaveBeenCalled();
  });
});
