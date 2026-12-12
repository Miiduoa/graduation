// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { NuniAssignment } from '@campus/shared/src/nuni';
import { resetAssignmentFileStores } from '../assignmentFileStore';
import { createAdapter } from './adapter';
import { prepareAssignmentSubmission } from './assignmentSubmissionRequest';
import { confirm } from './actions';
const permissions = vi.hoisted(() => ({ read: vi.fn() }));
vi.mock('../platformAssistantPermissionStore', () => ({ readPlatformAssistantPermissions: permissions.read }));
const now = Date.parse('2026-12-11T01:00:00.000Z');
const secret = 'synthetic-assignment-http-secret-over-thirty-two';
const account = 'pa_33333333-3333-4333-8333-333333333333';
const workspaceId = 'cw_11111111-1111-4111-8111-111111111111';
const assignmentId = 'cwa_22222222-2222-4222-8222-222222222222';
const binding = { account, schoolId: 'pu', session: 'synthetic-session', conversationId: 'assignment-http' };
beforeEach(() => {
  resetAssignmentFileStores();
  vi.spyOn(Date, 'now').mockReturnValue(now);
  vi.stubEnv('NUNI_API_BASE_URL', 'https://assignment-fixture.invalid');
  vi.stubEnv('ASSIGNMENT_FILE_SUBMIT_ENABLED', 'true');
  vi.stubEnv('BFF_SESSION_SECRET', secret);
  permissions.read.mockResolvedValue({ scope: 'platform-account', accountId: account, revision: 1,
    permissions: { createPersonalEvent: false, prepareFoodOrder: false, submitAssignment: true } });
});
afterEach(() => { resetAssignmentFileStores(); vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

it('uses the production adapter, original file-service writer and separate readback within its bounded HTTP budget', async () => {
  const calls: { path: string; body?: Record<string, unknown> }[] = [];
  let assignment: NuniAssignment = { id: assignmentId, workspaceId, title: '合成作業', instructions: '自己撰寫內容',
    state: 'open', dueAt: '2026-12-12T00:00:00.000Z', createdAt: '2026-12-10T00:00:00.000Z', closedAt: null,
    unitId: null, unitTitle: null, submissionCount: 0, mySubmission: null };
  vi.stubGlobal('fetch', vi.fn(async (input: string, init: RequestInit) => {
    expect(init.headers).toMatchObject({ Authorization: 'Platform synthetic-session' });
    expect(init.cache).toBe('no-store'); expect(init.signal).toBeInstanceOf(AbortSignal);
    const path = new URL(input).pathname.replace('/v1/auth/platform/', '');
    const body = init.body ? JSON.parse(String(init.body)) as Record<string, unknown> : undefined;
    calls.push({ path, body });
    if (path === 'sessions/current') return Response.json({ authenticated: true, platformAccountId: account, isPlatformOperator: false });
    if (path === `class-workspaces/${workspaceId}`) return Response.json({ id: workspaceId, title: '合成課程', state: 'active', memberRole: 'student' });
    if (path === 'course-access/workspace-course') return Response.json({ workspaceId, membershipActive: true, memberRole: 'student', status: 'reviewed',
      course: { id: 'ccd_44444444-4444-4444-8444-444444444444', workspaceId, version: 1, schoolId: 'pu', academicYear: '115', semester: '1',
        title: '合成課程', courseCode: 'TEST101', teacher: '合成老師', className: '合成班', verification: 'administrator-reviewed' } });
    if (path === `class-workspaces/${workspaceId}/assignments`) return Response.json({ assignments: [assignment] });
    if (path.endsWith('/submit-first') && !body) return Response.json({ version: 1, atomicIfUnsubmitted: true, workspaceId, assignmentId });
    if (path.endsWith('/submit-first') && body) {
      assignment = { ...assignment, submissionCount: 1, mySubmission: { assignmentId, platformAccountId: account, displayName: '合成同學',
        body: String(body.body), state: 'submitted', submittedAt: new Date(now).toISOString(), teacherFeedback: null, reviewedAt: null } };
      return Response.json(assignment);
    }
    throw new Error(`Unexpected HTTP resource ${path}`);
  }));
  async function fresh() {
    const source = createAdapter({ sessionHandle: binding.session, expiresAt: now + 3600_000 }, 'pu', new AbortController().signal);
    await source.principal(); return source;
  }
  const preview = await fresh();
  const card = (await prepareAssignmentSubmission({ binding, adapter: preview.adapter, secret, writes: true, now,
    request: { workspaceId, assignmentId, body: '完全由使用者提供的文字\n第二行' } })).cards[0];
  expect(calls.filter(call => call.path.endsWith('/submit-first') && call.body)).toHaveLength(0);
  const execution = await fresh();
  const result = await confirm(binding, { token: card.token, args: card.args }, secret, now, execution.adapter, true);
  expect(result).toMatchObject({ status: 'verified', platformAccountId: account, body: card.args.body });
  expect(execution.apiCalls()).toBeLessThanOrEqual(12);
  expect(calls.filter(call => call.path.endsWith('/submit-first') && call.body)).toHaveLength(1);
  expect(calls.some(call => call.path.endsWith('/submit'))).toBe(false);
  expect(calls.at(-1)?.path).toBe(`class-workspaces/${workspaceId}/assignments`);
});
