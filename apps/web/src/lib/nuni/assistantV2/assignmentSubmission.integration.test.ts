// @vitest-environment node
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createNuniClasses, NuniError, type NuniAssignment } from '@campus/shared/src/nuni';
import { createFakeAssignmentFileSql, createSqlIndexStore, createTtlMemoryBlobStore } from '../assignmentFileStore';
import { confirm as confirmAction, reconcile as reconcileAction, revoke as revokeAction } from './actions';
import { prepareAssignmentSubmission } from './assignmentSubmissionRequest';
import { createAssignmentSubmissionAdapter } from './assignmentSubmissionAdapter';
import { assignmentBodyHash } from './assignmentSubmission';
import { withOperationSignal } from './operation';
import type { Adapter, Binding } from './contracts';

const account = 'pa_33333333-3333-4333-8333-333333333333';
const workspaceId = 'cw_11111111-1111-4111-8111-111111111111';
const assignmentId = 'cwa_22222222-2222-4222-8222-222222222222';
const courseId = 'ccd_44444444-4444-4444-8444-444444444444';
const secret = 'synthetic-assignment-confirmation-secret-over-thirty-two';
const now = Date.parse('2026-12-11T01:00:00.000Z');
const task = { workspaceId, assignmentId, body: '  使用者提供的解答\n  保留段落縮排。  ' };
const normalized = task.body.trim();
const route = `class-workspaces/${workspaceId}/assignments/${assignmentId}/submit-first`;
type WireCard = { token: string; args: unknown };
function confirm(binding: Binding, card: WireCard, signingSecret: string, at: number, adapter: Adapter, writes: boolean) {
  return confirmAction(binding, { token: card.token, args: card.args }, signingSecret, at, adapter, writes);
}
function reconcile(binding: Binding, card: WireCard, signingSecret: string, at: number, adapter: Adapter) {
  return reconcileAction(binding, { token: card.token, args: card.args }, signingSecret, at, adapter);
}
function revoke(binding: Binding, card: WireCard, signingSecret: string, at: number, adapter: Adapter) {
  return revokeAction(binding, { token: card.token, args: card.args }, signingSecret, at, adapter);
}

function fixture() {
  let permission = true, current = true, capability = true;
  let bodyAfterCommit: string | undefined, loseResponse = false, rejectWithoutCommit = false, raceBeforeWrite = false;
  let observedNow = now;
  const binding: Binding = { account, schoolId: 'pu', session: 'synthetic-session', conversationId: randomUUID() };
  const workspace = { id: workspaceId, title: '合成資料庫課程', state: 'active', memberRole: 'student' };
  const course = { id: courseId, workspaceId, version: 1, schoolId: 'pu', academicYear: '115', semester: '1',
    title: '合成資料庫課程', courseCode: 'TEST101', teacher: '測試老師', className: '合成班', verification: 'administrator-reviewed' };
  let assignment: NuniAssignment = { id: assignmentId, workspaceId, title: '合成文字作業', instructions: '使用者自行撰寫。',
    state: 'open', createdAt: '2026-12-10T00:00:00.000Z', closedAt: null, dueAt: '2026-12-12T12:00:00.000Z',
    unitId: null, unitTitle: null, submissionCount: 0, mySubmission: null };
  const submit = (body: string) => {
    assignment = { ...assignment, submissionCount: 1, mySubmission: { assignmentId, platformAccountId: account,
      displayName: '合成同學', body, state: 'submitted', submittedAt: new Date(observedNow).toISOString(), teacherFeedback: null, reviewedAt: null } };
  };
  const request = vi.fn(async (path: string, input?: Record<string, unknown>) => {
    if (path === route && !input) {
      if (!capability) throw new NuniError(404, 'NOT_FOUND');
      return { version: 1, atomicIfUnsubmitted: true, workspaceId, assignmentId };
    }
    if (path === `class-workspaces/${workspaceId}`) return { ...workspace };
    if (path === 'course-access/workspace-course') return { workspaceId, membershipActive: true,
      memberRole: workspace.memberRole, status: 'reviewed', course: { ...course } };
    if (path === `class-workspaces/${workspaceId}/assignments`) {
      if (bodyAfterCommit && assignment.mySubmission) submit(bodyAfterCommit);
      return { assignments: [structuredClone(assignment)] };
    }
    if (path === route && input) {
      if (raceBeforeWrite) submit('另一個裝置已交的內容');
      if (assignment.mySubmission) throw new NuniError(409, 'ASSIGNMENT_ALREADY_SUBMITTED');
      if (rejectWithoutCommit) throw new Error('synthetic lost transport before commit');
      submit(String(input.body));
      if (loseResponse) throw new Error('synthetic response lost after commit');
      return structuredClone(assignment);
    }
    throw new Error(`Unexpected resource ${path}`);
  });
  const sql = createFakeAssignmentFileSql();
  const stores = { index: createSqlIndexStore(sql), blobs: createTtlMemoryBlobStore() };
  const make = () => createAssignmentSubmissionAdapter({
    session: { sessionHandle: `ps_${'a'.repeat(43)}`, expiresAt: now + 3600_000 }, schoolId: 'pu',
    account: () => account,
    check: () => { if (!current) throw new NuniError(401, 'SESSION_CHANGED'); }, request,
    classes: createNuniClasses(request, async () => account), stores,
    env: { NODE_ENV: 'test', ASSIGNMENT_FILE_SUBMIT_ENABLED: 'true', BFF_SESSION_SECRET: secret }, now: () => observedNow,
  });
  const adapter = { assignmentSubmission: make(), permissions: async () => ({
    createPersonalEvent: true, prepareFoodOrder: true, submitAssignment: permission,
  }) } as Adapter;
  const preview = () => prepareAssignmentSubmission({ binding, adapter, secret, writes: true, now: observedNow, request: task });
  const writes = () => request.mock.calls.filter(([path, input]) => path === route && input);
  return { binding, adapter, preview, request, stores, workspace, course, make, writes, submit,
    change: (settings: { permission?: boolean; current?: boolean; capability?: boolean; loseResponse?: boolean;
      rejectWithoutCommit?: boolean; raceBeforeWrite?: boolean; bodyAfterCommit?: string; now?: number }) => {
      permission = settings.permission ?? permission; current = settings.current ?? current;
      capability = settings.capability ?? capability; loseResponse = settings.loseResponse ?? loseResponse;
      rejectWithoutCommit = settings.rejectWithoutCommit ?? rejectWithoutCommit;
      raceBeforeWrite = settings.raceBeforeWrite ?? raceBeforeWrite;
      bodyAfterCommit = settings.bodyAfterCommit ?? bodyAfterCommit; observedNow = settings.now ?? observedNow;
    },
    assignment: () => assignment,
  };
}

beforeEach(() => vi.restoreAllMocks());
describe('first assignment submission through the real attachment service', () => {
  it('previews without writes, submits original text once, then reads the real own-account receipt', async () => {
    const f = fixture(), preview = await f.preview(), card = preview.cards[0];
    expect(f.writes()).toHaveLength(0);
    expect(card).toMatchObject({ tool: 'propose_assignment_submission', args: { body: normalized, bodyHash: assignmentBodyHash(normalized) } });
    expect(await f.stores.index.getIdempotency(account, card.mutationId)).toBeNull();
    const result = await confirm(f.binding, card, secret, now, f.adapter, true);
    expect(result).toMatchObject({ status: 'verified', operation: 'assignment.submit', body: normalized,
      platformAccountId: account, assignmentId, workspaceId, replay: false });
    expect(f.writes()).toHaveLength(1);
    expect(f.writes()[0][1]).toEqual({ body: normalized, idempotencyKey: `${card.mutationId}:text` });
    expect(f.request.mock.calls.at(-1)?.[0]).toBe(`class-workspaces/${workspaceId}/assignments`);
    expect(await f.stores.index.getIdempotency(account, card.mutationId)).not.toBeNull();
    expect(await confirm(f.binding, card, secret, now + 1, f.adapter, true)).toMatchObject({ status: 'verified', replay: true });
    expect(f.writes()).toHaveLength(1);
  });
  it('fails closed when the deployed host has no atomic capability; never tries the updating submit route', async () => {
    const f = fixture(); f.change({ capability: false });
    await expect(f.preview()).rejects.toMatchObject({ code: 'ASSIGNMENT_SUBMISSION_NOT_CONNECTED' });
    expect(f.writes()).toHaveLength(0);
    expect(f.request.mock.calls.some(([path]) => path.endsWith('/submit'))).toBe(false);
  });
  it('requires the separate permission both before preview and at confirmation', async () => {
    const f = fixture(); f.change({ permission: false });
    await expect(f.preview()).rejects.toMatchObject({ code: 'ASSISTANT_PERMISSION_DENIED' });
    expect(f.request).not.toHaveBeenCalled();
    f.change({ permission: true }); const card = (await f.preview()).cards[0]; f.change({ permission: false });
    await expect(confirm(f.binding, card, secret, now, f.adapter, true)).rejects.toMatchObject({ code: 'ASSISTANT_PERMISSION_DENIED' });
    expect(f.writes()).toHaveLength(0);
  });
  it('checks permission again at the actual writer after the file service has prepared its durable operation', async () => {
    const f = fixture(), card = (await f.preview()).cards[0];
    let reads = 0;
    f.adapter.permissions = async () => ({ createPersonalEvent: true, prepareFoodOrder: true, submitAssignment: ++reads < 3, submitTronClassHomework: false });
    await expect(confirm(f.binding, card, secret, now, f.adapter, true)).rejects.toMatchObject({ code: 'ASSISTANT_PERMISSION_DENIED' });
    expect(reads).toBe(3);
    expect(f.writes()).toHaveLength(0);
    expect(await reconcile(f.binding, card, secret, now, f.adapter)).toMatchObject({ status: 'absent', retryable: false });
  });
  it.each(['role', 'school', 'revision', 'content'] as const)('rejects fresh source changes before dispatch: %s', async change => {
    const f = fixture(), card = (await f.preview()).cards[0];
    if (change === 'role') f.workspace.memberRole = 'owner-teacher';
    if (change === 'school') f.course.schoolId = 'nthu';
    if (change === 'revision') f.course.version++;
    if (change === 'content') f.assignment().instructions = '老師剛修改的題目';
    await expect(confirm(f.binding, card, secret, now, f.adapter, true)).rejects.toBeDefined();
    expect(f.writes()).toHaveLength(0);
  });
  it('does not replace an already submitted body or attachment', async () => {
    const f = fixture(), card = (await f.preview()).cards[0]; f.submit('已繳交內容');
    const file = { id: 'cwf_55555555-5555-4555-8555-555555555555', workspaceId, assignmentId,
      platformAccountId: account, originalName: 'saved.pdf', contentType: 'application/pdf', byteSize: 10,
      sha256: 'a'.repeat(64), kind: 'file' as const, storageKey: 'synthetic/file',
      createdAt: new Date(now).toISOString(), uploadedAt: new Date(now).toISOString(),
      submittedAt: new Date(now).toISOString(), supersededAt: null, late: false };
    await f.stores.index.putFile(file);
    await expect(confirm(f.binding, card, secret, now, f.adapter, true)).rejects.toMatchObject({ code: 'ASSIGNMENT_ALREADY_SUBMITTED' });
    expect(f.writes()).toHaveLength(0);
    expect(await f.stores.index.getFile(file.id)).toEqual(file);
    expect(f.assignment().mySubmission?.body).toBe('已繳交內容');
  });
  it('preserves a submission that wins the final atomic race after all preview reads', async () => {
    const f = fixture(), card = (await f.preview()).cards[0]; f.change({ raceBeforeWrite: true });
    await expect(confirm(f.binding, card, secret, now, f.adapter, true)).rejects.toMatchObject({ code: 'ASSIGNMENT_ALREADY_SUBMITTED' });
    expect(f.assignment().mySubmission?.body).toBe('另一個裝置已交的內容');
    expect(await reconcile(f.binding, card, secret, now, f.adapter)).toMatchObject({ status: 'conflict', retryable: false });
  });
  it('recovers a committed but lost response with a new adapter and no write', async () => {
    const f = fixture(), card = (await f.preview()).cards[0]; f.change({ loseResponse: true });
    await expect(confirm(f.binding, card, secret, now, f.adapter, true)).rejects.toThrow('response lost');
    f.adapter.assignmentSubmission = f.make(); f.change({ permission: false });
    expect(await reconcile(f.binding, card, secret, now + 600_000, f.adapter)).toMatchObject({ status: 'verified', body: normalized, replay: true });
    expect(f.writes()).toHaveLength(1);
  });
  it('keeps an unknown outcome non-retryable and does not turn absence into a new write or revocation', async () => {
    const f = fixture(), card = (await f.preview()).cards[0]; f.change({ rejectWithoutCommit: true });
    await expect(confirm(f.binding, card, secret, now, f.adapter, true)).rejects.toThrow('lost transport');
    expect(await reconcile(f.binding, card, secret, now + 1, f.adapter)).toMatchObject({ status: 'absent', retryable: false });
    await expect(confirm(f.binding, card, secret, now + 2, f.adapter, true)).rejects.toMatchObject({ code: 'EXECUTION_UNKNOWN' });
    await expect(revoke(f.binding, card, secret, now + 3, f.adapter)).rejects.toMatchObject({ code: 'EXECUTION_UNKNOWN' });
    expect(f.writes()).toHaveLength(1);
  });
  it('authenticates exact body and account/session/school binding before any service read', async () => {
    const f = fixture(), card = (await f.preview()).cards[0]; f.request.mockClear();
    for (const changed of [{ ...f.binding, account: 'pa_55555555-5555-4555-8555-555555555555' },
      { ...f.binding, session: 'another-session' }, { ...f.binding, schoolId: 'nthu' }])
      await expect(confirm(changed, card, secret, now, f.adapter, true)).rejects.toMatchObject({ code: 'CONFIRMATION_INVALID' });
    await expect(confirm(f.binding, { ...card, args: { ...card.args, body: '模型改寫' } }, secret, now, f.adapter, true))
      .rejects.toMatchObject({ code: 'CONFIRMATION_INVALID' });
    expect(f.request).not.toHaveBeenCalled();
  });
  it('stops before dispatch if the request is cancelled or the account has changed', async () => {
    const f = fixture(), card = (await f.preview()).cards[0];
    const controller = new AbortController(); controller.abort();
    await expect(withOperationSignal(controller.signal, () => confirm(f.binding, card, secret, now, f.adapter, true))).rejects.toBeDefined();
    f.change({ current: false });
    await expect(confirm(f.binding, card, secret, now, f.adapter, true)).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
    expect(f.writes()).toHaveLength(0);
  });
  it('does not accept a response when the authoritative read contains a different body', async () => {
    const f = fixture(), card = (await f.preview()).cards[0]; f.change({ bodyAfterCommit: '其他版本' });
    await expect(confirm(f.binding, card, secret, now, f.adapter, true)).rejects.toMatchObject({ code: 'EXECUTION_UNKNOWN' });
    expect(await reconcile(f.binding, card, secret, now, f.adapter)).toMatchObject({ status: 'conflict', retryable: false });
  });
  it('can revoke an unsubmitted preview and refuses its later confirmation', async () => {
    const f = fixture(), card = (await f.preview()).cards[0];
    expect(await revoke(f.binding, card, secret, now, f.adapter)).toMatchObject({ status: 'revoked', retryable: false });
    await expect(confirm(f.binding, card, secret, now, f.adapter, true)).rejects.toMatchObject({ code: 'CONFIRMATION_REVOKED' });
    expect(f.writes()).toHaveLength(0);
  });
});
