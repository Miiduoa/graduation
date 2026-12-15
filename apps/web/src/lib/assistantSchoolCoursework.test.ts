import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { readAssistantSchoolCoursework as read } from './assistantSchoolCoursework';
import { assistantCourseworkSourcePath } from './assistantCoursework';
import { TronClassRequestError } from './tronClassIntegrationClient';
import {
  clearTronClassSnapshotContinuity, invalidateTronClassSnapshot, publishTronClassSnapshot,
  readTronClassSnapshot, TRONCLASS_SNAPSHOT_MAX_AGE_MS,
} from './tronClassSnapshotContinuity';
import type { TronClassConnection, TronClassSnapshot } from './tronClassIntegrationTypes';
import type { TronClassAgentReply } from './tronClassAgentTypes';

const state = vi.hoisted(() => ({ status: vi.fn(), grant: vi.fn(), ask: vi.fn() }));
vi.mock('./tronClassIntegrationClient', async original => ({
  ...(await original<typeof import('./tronClassIntegrationClient')>()),
  createTronClassClient: () => ({ status: state.status }),
}));
vi.mock('./tronClassAgentClient', () => ({ createTronClassAgentClient: () => ({ grant: state.grant, ask: state.ask }) }));
const now = Date.parse('2026-12-11T01:00:00Z');
const revision = 'a'.repeat(32);
const grantVersion = 'b'.repeat(32);
const scope = { owner: 'platform:alice', schoolId: 'pu' };
const cacheScope = { kind: 'platform' as const, accountId: 'alice', context: 'c'.repeat(43), schoolId: 'pu' as const };
const options = () => ({ context: cacheScope.context, signal: new AbortController().signal });
const connection = (): TronClassConnection => ({ schoolId: 'pu', connected: true, revision,
  account: 'student', userName: '學生', expiresAt: null });
function snapshot(overrides: Partial<TronClassSnapshot> = {}): TronClassSnapshot {
  return { revision, fetchedAt: new Date(now).toISOString(),
    courses: [{ id: 12, name: '校方資料庫', code: 'DB', teachers: [], semester: null,
      courseRole: 'student', studentAuthorized: true, status: 'ongoing', href: 'https://tronclass.pu.edu.tw/course/12' }],
    homework: [{ id: 51, courseId: 12, courseName: '原始課名', title: '校方期末報告', submitted: false,
      deadline: '2026-12-11T02:00:00Z', deadlineLabel: '', description: '私密全文', href: 'https://untrusted.example/' }],
    announcements: [], materials: [], errors: [], partial: false, ...overrides };
}
const grant = () => ({ revision, version: grantVersion,
  permissions: { readCourseData: true, downloadMaterials: false, prepareHomework: false },
  updatedAt: new Date(now).toISOString() });
function reply(data = snapshot()): TronClassAgentReply {
  return { source: 'tronclass', requestId: 'agent-request-12345678', intent: 'homework', revision, grantVersion,
    fetchedAt: data.fetchedAt, answer: '已讀取作業', selection: null, snapshot: data, preparation: null, actions: [], steps: [],
    capabilities: { ...grant().permissions, submitHomework: false, limitations: [] } };
}
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(now); clearTronClassSnapshotContinuity();
  state.status.mockReset().mockResolvedValue(connection());
  state.grant.mockReset().mockResolvedValue(grant());
  state.ask.mockReset().mockRejectedValue(new TronClassRequestError('TRONCLASS_SOURCE_UNAVAILABLE', '讀取失敗', 503));
  publishTronClassSnapshot(cacheScope, revision, snapshot(), 'all');
});
afterEach(() => { clearTronClassSnapshotContinuity(); vi.useRealTimers(); });

it('reads the same verified snapshot with a fresh matching Agent read grant and explicit school source IDs', async () => {
  const result = await read(scope, options());
  expect(state.status).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal));
  expect(state.grant).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal), revision);
  expect(state.ask).not.toHaveBeenCalled();
  expect(result).toMatchObject({ courseCount: 1, error: null, binding: { revision, grantVersion }, tasks: [{
    source: { source: 'tronclass', courseId: 12, homeworkId: 51, revision, courseTitle: '校方資料庫' },
    submitted: false,
  }] });
  expect(assistantCourseworkSourcePath(result!.tasks[0].source)).toBe(`/tronclass?campus=pu&courseId=12&homeworkId=51&revision=${revision}`);
  expect(JSON.stringify(result)).not.toMatch(/私密全文|untrusted\.example|原始課名/);
});

it.each(['missing', 'expired'] as const)('loads authorized school homework when the shared snapshot is %s', async kind => {
  if (kind === 'missing') clearTronClassSnapshotContinuity();
  else vi.setSystemTime(now + TRONCLASS_SNAPSHOT_MAX_AGE_MS);
  const fresh = snapshot({ fetchedAt: new Date(Date.now()).toISOString() });
  state.ask.mockResolvedValue(reply(fresh));
  const result = await read(scope, options());
  expect(state.ask).toHaveBeenCalledExactlyOnceWith({ question: '查詢 TronClass 作業', revision }, expect.any(AbortSignal));
  expect(result).toMatchObject({ courseCount: 1, error: null, binding: { revision, grantVersion, fetchedAt: fresh.fetchedAt },
    tasks: [{ source: { source: 'tronclass', homeworkId: 51 }, submitted: false }] });
  expect(readTronClassSnapshot(cacheScope, connection())).toEqual(fresh);
  expect(JSON.stringify(result)).not.toMatch(/私密全文|untrusted\.example/);
});

it('checks the existing read grant before any uncached school read', async () => {
  clearTronClassSnapshotContinuity();
  state.grant.mockResolvedValue({ ...grant(), permissions: { ...grant().permissions, readCourseData: false } });
  expect(await read(scope, options())).toMatchObject({ tasks: [], error: expect.stringContaining('尚未開啟') });
  expect(state.ask).not.toHaveBeenCalled();
});

it('does not treat a school course picker as a completed empty homework read', async () => {
  clearTronClassSnapshotContinuity();
  state.ask.mockResolvedValue({ ...reply(snapshot({ homework: [] })), selection: 'course' });
  expect(await read(scope, options())).toMatchObject({ tasks: [], error: expect.any(String) });
  expect(readTronClassSnapshot(cacheScope, connection())).toBeNull();
});

it('keeps partial school coverage visible after an uncached read', async () => {
  clearTronClassSnapshotContinuity();
  state.ask.mockResolvedValue(reply(snapshot({ partial: true,
    errors: [{ courseId: 13, area: 'homework', message: '另一課程尚未讀完' }] })));
  const result = await read(scope, options());
  expect(result?.tasks).toHaveLength(1);
  expect(result?.error).toContain('部分學校課程');
});

it.each(['denied', 'unversioned'] as const)('withholds school data when the Agent read grant is %s', async kind => {
  state.grant.mockResolvedValue({ ...grant(), version: kind === 'unversioned' ? null : grantVersion,
    permissions: { ...grant().permissions, readCourseData: kind !== 'denied' } });
  expect(await read(scope, options())).toMatchObject({ tasks: [], error: expect.stringContaining('尚未開啟') });
});

it('keeps unknown submission and role states unresolved without treating a teaching course as personal homework', async () => {
  const original = snapshot();
  clearTronClassSnapshotContinuity();
  publishTronClassSnapshot(cacheScope, revision, snapshot({
    courses: [...original.courses, { ...original.courses[0], id: 13, courseRole: 'teacher', studentAuthorized: undefined },
      { ...original.courses[0], id: 14, courseRole: undefined, studentAuthorized: undefined }],
    homework: [...original.homework, { ...original.homework[0], id: 52, submitted: true },
      { ...original.homework[0], id: 53, submitted: null }, { ...original.homework[0], id: 54, courseId: 13 },
      { ...original.homework[0], id: 55, courseId: 14 }], partial: true,
  }), 'all');
  const result = await read(scope, options());
  expect(result?.tasks.map(task => [task.source.homeworkId, task.submitted])).toEqual([[51, false], [52, true]]);
  expect(result?.error).toContain('修課身分尚未確認');
  expect(result?.error).toContain('繳交狀態尚未確認');
});

it.each(['account', 'context', 'campus', 'revision', 'expired-connection', 'expired-snapshot'] as const)(
  'does not borrow a snapshot across the %s boundary', async boundary => {
    if (boundary === 'revision') state.status.mockResolvedValue({ ...connection(), revision: 'd'.repeat(32) });
    if (boundary === 'expired-connection') state.status.mockResolvedValue({ ...connection(), expiresAt: new Date(now).toISOString() });
    if (boundary === 'expired-snapshot') vi.setSystemTime(now + TRONCLASS_SNAPSHOT_MAX_AGE_MS);
    const result = await read({ ...scope, owner: boundary === 'account' ? 'platform:bob' : scope.owner,
      schoolId: boundary === 'campus' ? 'nthu' : scope.schoolId },
    { ...options(), context: boundary === 'context' ? 'd'.repeat(43) : cacheScope.context });
    expect(result?.tasks ?? []).toEqual([]);
    if (boundary === 'campus' || boundary === 'expired-connection') expect(state.grant).not.toHaveBeenCalled();
    else expect(state.grant).toHaveBeenCalledOnce();
    if (boundary === 'campus') expect(state.status).not.toHaveBeenCalled();
  },
);

it.each(['rebound', 'invalidated', 'expired', 'aborted'] as const)('retires a delayed grant result that is %s', async change => {
  let finish!: (value: ReturnType<typeof grant>) => void;
  state.grant.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const controller = new AbortController();
  const pending = read(scope, { ...options(), signal: controller.signal });
  await vi.waitFor(() => expect(state.grant).toHaveBeenCalledTimes(1));
  if (change === 'invalidated') invalidateTronClassSnapshot(cacheScope);
  if (change === 'expired') vi.setSystemTime(now + TRONCLASS_SNAPSHOT_MAX_AGE_MS);
  if (change === 'aborted') controller.abort();
  finish({ ...grant(), revision: change === 'rebound' ? 'd'.repeat(32) : revision });
  if (change === 'aborted') await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  else expect(await pending).toMatchObject({ tasks: [], error: expect.any(String) });
});

it.each(['invalidated', 'grant-changed', 'revision-changed', 'expired', 'aborted'] as const)(
  'discards an uncached school reply that is %s while reading', async change => {
    clearTronClassSnapshotContinuity();
    let finish!: (value: TronClassAgentReply) => void;
    state.ask.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const controller = new AbortController();
    const pending = read(scope, { ...options(), signal: controller.signal });
    await vi.waitFor(() => expect(state.ask).toHaveBeenCalledTimes(1));
    if (change === 'invalidated') invalidateTronClassSnapshot(cacheScope);
    if (change === 'expired') vi.setSystemTime(now + TRONCLASS_SNAPSHOT_MAX_AGE_MS);
    if (change === 'aborted') controller.abort();
    finish({ ...reply(), ...(change === 'grant-changed' ? { grantVersion: 'd'.repeat(32) } : {}),
      ...(change === 'revision-changed' ? { revision: 'd'.repeat(32) } : {}) });
    if (change === 'aborted') await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    else expect(await pending).toMatchObject({ tasks: [], error: expect.any(String) });
    expect(readTronClassSnapshot(cacheScope, connection())).toBeNull();
  },
);

it('propagates a lost platform session instead of returning another partial private answer', async () => {
  state.grant.mockRejectedValue(new TronClassRequestError('SESSION_CHANGED', '登入帳號已變更', 409));
  await expect(read(scope, options())).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
});
