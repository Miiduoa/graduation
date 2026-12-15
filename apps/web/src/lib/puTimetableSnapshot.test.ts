import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { PuTimetableRequestError, type PuTimetableClient } from './puTimetableClient';
import { clearPuTimetableSnapshots, decodeSavedPuTimetable, PuTimetableStore, type PuTimetableScope } from './puTimetableSnapshot';
import type { PuTimetableConnection, PuTimetableSnapshot, PuTimetableLoginClaimResult } from './puTimetable';
import { pendingPuTimetableLogin, stashPuTimetableLogin } from './ecampusCourseTimes';
import { schoolEnrollmentCredits } from './schoolEnrollmentCredits';

const NOW = Date.parse('2026-12-14T00:00:00Z'), A = 'a'.repeat(32), B = 'b'.repeat(32);
const scope: PuTimetableScope = { uid: 'student-a', schoolId: 'pu', loginScope: 'fixture-owner-context' };
function connection(revision = A): PuTimetableConnection { return { kind: 'pu-timetable-connection', ownerUid: scope.uid,
  schoolId: 'pu', connected: true, revision, expiresAt: new Date(NOW + 86_400_000).toISOString() }; }
function snapshot(revision = A, partial = false, code = 'DB101', semester: string | null = '1151'): PuTimetableSnapshot { return {
  kind: 'pu-timetable', ownerUid: scope.uid, schoolId: 'pu', revision, expiresAt: connection().expiresAt!,
  fetchedAt: new Date(Date.now()).toISOString(), semester, partial,
  courses: [{ code, name: code, meetings: [{ dayOfWeek: 1, startPeriod: 2, endPeriod: 2, startTime: '09:10', endTime: '10:00', location: 'A101' }] }],
}; }
const stores: PuTimetableStore[] = [];
function create(selected = scope) {
  const client = { status: vi.fn<PuTimetableClient['status']>(async () => connection()), read: vi.fn<PuTimetableClient['read']>(async () => snapshot()), connect: vi.fn<PuTimetableClient['connect']>(async () => snapshot(B)),
    claimLogin: vi.fn<NonNullable<PuTimetableClient['claimLogin']>>(async () => ({ kind: 'pu-timetable-login-result', ownerUid: scope.uid, schoolId: 'pu', connection: connection(), snapshot: snapshot() })) };
  const store = new PuTimetableStore(selected, client); stores.push(store); return { store, client };
}
beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ['Date'] }); clearPuTimetableSnapshots(); sessionStorage.clear(); });
afterEach(() => { for (const store of stores.splice(0)) store.retire(); clearPuTimetableSnapshots(); vi.useRealTimers(); vi.restoreAllMocks(); });

it('persists pure display rows without identity, credentials or action grants', async () => {
  const { store } = create(); await store.load();
  const raw = localStorage.getItem(localStorage.key(0)!)!;
  expect(raw).not.toContain(scope.uid); expect(raw).not.toContain(scope.loginScope);
  expect(raw).not.toMatch(/password|cookie|token|studentInfo|linkedCourseId|courseRole|studentAuthorized/);
  expect(decodeSavedPuTimetable(store.getSnapshot().snapshot, A)).toEqual(store.getSnapshot().snapshot);
});
it('restores a saved login after reload without another school read or a new success timestamp', async () => {
  const first = create(); await first.store.load(); first.store.retire();
  vi.setSystemTime(NOW + 600_000);
  const second = create(); await second.store.load();
  expect(second.client.status).toHaveBeenCalledTimes(1); expect(second.client.read).not.toHaveBeenCalled();
  expect(second.store.getSnapshot().snapshot?.fetchedAt).toBe(new Date(NOW).toISOString());
});

it('restores enrolled course credits with the saved timetable without another source read', async () => {
  const first = create();
  const value = snapshot(); value.courses[0].credit = 2.5;
  first.client.read.mockResolvedValue(value);
  await first.store.load(); first.store.retire();
  const second = create(); await second.store.load();
  expect(second.client.read).not.toHaveBeenCalled();
  expect(second.store.getSnapshot().snapshot?.records[0]).toMatchObject({ kind: 'timetable', credits: 2.5 });
  expect(second.store.getSnapshot().snapshot?.records[0]).not.toHaveProperty('grade');
});
it('coalesces automatic and simultaneous manual calls across a pending request', async () => {
  const { store, client } = create(); let finish!: (value: PuTimetableSnapshot) => void;
  client.read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const first = store.load(); const second = store.load(true); await Promise.resolve(); await Promise.resolve();
  expect(first).toBe(second); expect(client.read).toHaveBeenCalledTimes(1);
  finish(snapshot()); await first;
  await Promise.all([store.load(true), store.load(true)]); expect(client.read).toHaveBeenCalledTimes(2);
});
it('keeps a failed first attempt across reload until explicit manual retry', async () => {
  const first = create(); first.client.read.mockRejectedValueOnce(new PuTimetableRequestError('PU_TIMETABLE_UNAVAILABLE'));
  await first.store.load(); first.store.retire();
  const second = create(); await second.store.load(); expect(second.client.read).not.toHaveBeenCalled();
  expect(second.store.getSnapshot().phase).toBe('error'); await second.store.load(true); expect(second.client.read).toHaveBeenCalledTimes(1);
});
it('preserves rows and the last success time on timeout or partial manual update', async () => {
  const { store, client } = create(); await store.load(); const original = store.getSnapshot().snapshot;
  vi.setSystemTime(NOW + 60_000); client.read.mockRejectedValueOnce(new PuTimetableRequestError('PU_TIMETABLE_UNAVAILABLE'));
  await store.load(true); expect(store.getSnapshot().snapshot).toEqual(original);
  client.read.mockResolvedValueOnce(snapshot(A, true)); await store.load(true);
  expect(store.getSnapshot().snapshot).toEqual(original); expect(store.getSnapshot().message).toContain('部分');
});

it('fills newly confirmed same-term course credits without replacing the retained complete meetings or timestamp', async () => {
  const { store, client } = create(); await store.load();
  const before = store.getSnapshot().snapshot!;
  const incoming = snapshot(A, true); incoming.courses[0].credit = 3; incoming.courses[0].meetings = [];
  vi.setSystemTime(NOW + 60_000); client.read.mockResolvedValue(incoming);
  await store.load(true);
  const saved = store.getSnapshot().snapshot!;
  expect(saved.records[0]).toEqual({ ...before.records[0], credits: 3 });
  expect(saved.fetchedAt).toBe(before.fetchedAt);
});
it('keeps a newly confirmed course without meetings after a complete timetable, including reload and later partial failures', async () => {
  const first = create();
  const complete = snapshot(); complete.courses[0].credit = 3;
  first.client.read.mockResolvedValueOnce(complete); await first.store.load();
  const original = first.store.getSnapshot().snapshot!;
  vi.setSystemTime(NOW + 60_000);
  const partial = snapshot(A, true);
  partial.courses = [{ ...partial.courses[0], credit: 3, meetings: [] },
    { code: 'B102', name: '非同步課程', credit: 2, meetings: [] }];
  first.client.read.mockResolvedValueOnce(partial); await first.store.load(true);
  const saved = first.store.getSnapshot().snapshot!;
  expect(saved.records).toEqual([original.records[0], expect.objectContaining({ courseCode: 'B102', credits: 2 })]);
  expect(saved.records[1].startTime).toBeUndefined();
  expect(saved).toMatchObject({ partial: true, fetchedAt: original.fetchedAt });
  expect(schoolEnrollmentCredits({ semester: '1151', ecampus: saved })).toMatchObject({ knownCredits: 5, complete: false });

  first.store.retire();
  const next = create(); await next.store.load();
  expect(next.client.read).not.toHaveBeenCalled();
  expect(next.store.getSnapshot().snapshot).toEqual(saved);
  // Missing rows and missing credit fields in another partial response cannot undo either source observation.
  vi.setSystemTime(NOW + 120_000);
  next.client.read.mockResolvedValueOnce(snapshot(A, true)); await next.store.load(true);
  const retained = next.store.getSnapshot().snapshot!;
  expect(retained.records.map(row => [row.courseCode, row.credits, row.startTime])).toEqual([
    ['DB101', 3, '09:10'], ['B102', 2, undefined],
  ]);
  expect(retained.fetchedAt).toBe(original.fetchedAt);
  expect(schoolEnrollmentCredits({ semester: '1151', ecampus: retained })).toMatchObject({ knownCredits: 5, complete: false });
  next.client.read.mockRejectedValueOnce(new PuTimetableRequestError('PU_TIMETABLE_UNAVAILABLE'));
  await next.store.load(true);
  expect(next.store.getSnapshot().snapshot).toEqual(retained);
  const fresh = snapshot(); fresh.courses[0].credit = 3;
  next.client.read.mockResolvedValueOnce(fresh); await next.store.load(true);
  expect(next.store.getSnapshot().snapshot?.records.map(row => row.courseCode)).toEqual(['DB101']);
  expect(schoolEnrollmentCredits({ semester: '1151', ecampus: next.store.getSnapshot().snapshot })).toMatchObject({ knownCredits: 3, complete: true });
});
it.each(['1142', null, '1152'])('never merges a partial enrollment from semester %s into the retained complete semester', async semester => {
  const { store, client } = create();
  const complete = snapshot(); complete.courses[0].credit = 3;
  client.read.mockResolvedValueOnce(complete); await store.load();
  const original = store.getSnapshot().snapshot!;
  vi.setSystemTime(NOW + 60_000);
  const other = snapshot(A, true, 'B102', semester); other.courses[0].credit = 2; other.courses[0].meetings = [];
  client.read.mockResolvedValueOnce(other); await store.load(true);
  const saved = store.getSnapshot().snapshot!;
  if (semester === '1152') {
    expect(saved.semester).toBe('1152');
    expect(saved.records.map(row => row.courseCode)).toEqual(['B102']);
  } else expect(saved).toEqual(original);
});
it.each(['revision', 'owner'] as const)('rejects a partial enrollment with a changed %s before merging course weights', async boundary => {
  const { store, client } = create();
  const complete = snapshot(); complete.courses[0].credit = 3;
  client.read.mockResolvedValueOnce(complete); await store.load();
  const incoming = snapshot(A, true, 'B102'); incoming.courses[0].credit = 2; incoming.courses[0].meetings = [];
  if (boundary === 'revision') incoming.revision = B;
  else incoming.ownerUid = 'other-owner';
  client.read.mockResolvedValueOnce(incoming);
  expect(await store.load(true)).toBe(false);
  expect(store.getSnapshot()).toMatchObject({ phase: 'disconnected', snapshot: null });
});
it('adds verified rows to an earlier partial response without dropping earlier meetings', async () => {
  const { store, client } = create(); client.read.mockResolvedValueOnce(snapshot(A, true)); await store.load();
  vi.setSystemTime(NOW + 60_000); client.read.mockResolvedValueOnce(snapshot(A, true, 'NEXT')); await store.load(true);
  expect(store.getSnapshot().snapshot?.records.map(row => row.courseCode)).toEqual(['DB101', 'NEXT']);
  expect(store.getSnapshot().snapshot?.fetchedAt).toBe(new Date(NOW).toISOString());
});
it('adopts a partial new-semester result instead of keeping a complete old semester', async () => {
  const { store, client } = create(); await store.load();
  expect(store.getSnapshot().snapshot?.semester).toBe('1151');
  vi.setSystemTime(NOW + 60_000);
  client.read.mockResolvedValueOnce(snapshot(A, true, 'NEW', '1152'));
  await store.load(true);
  expect(store.getSnapshot().snapshot?.semester).toBe('1152');
  expect(store.getSnapshot().snapshot?.partial).toBe(true);
  expect(store.getSnapshot().snapshot?.records.map(row => row.courseCode)).toEqual(['NEW']);
  expect(store.getSnapshot().snapshot?.fetchedAt).toBe(new Date(NOW + 60_000).toISOString());
});
it('replaces a partial old semester with a partial newer semester on the same revision', async () => {
  const { store, client } = create();
  client.read.mockResolvedValueOnce(snapshot(A, true, 'OLD', '1151'));
  await store.load();
  vi.setSystemTime(NOW + 60_000);
  client.read.mockResolvedValueOnce(snapshot(A, true, 'NEW', '1152'));
  await store.load(true);
  expect(store.getSnapshot().snapshot?.semester).toBe('1152');
  expect(store.getSnapshot().snapshot?.records.map(row => row.courseCode)).toEqual(['NEW']);
});
it('adopts a known newer semester after an unknown-term snapshot', async () => {
  const { store, client } = create();
  client.read.mockResolvedValueOnce(snapshot(A, true, 'WAIT', null));
  await store.load();
  vi.setSystemTime(NOW + 60_000);
  client.read.mockResolvedValueOnce(snapshot(A, true, 'NEW', '1152'));
  await store.load(true);
  expect(store.getSnapshot().snapshot?.semester).toBe('1152');
  expect(store.getSnapshot().snapshot?.records.map(row => row.courseCode)).toEqual(['NEW']);
});
it('keeps the known semester when a later unknown-term or older-semester reply arrives late', async () => {
  const { store, client } = create();
  client.read.mockResolvedValueOnce(snapshot(A, true, 'NOW', '1152'));
  await store.load();
  vi.setSystemTime(NOW + 60_000);
  client.read.mockResolvedValueOnce(snapshot(A, true, 'WAIT', null));
  await store.load(true);
  expect(store.getSnapshot().snapshot?.semester).toBe('1152');
  expect(store.getSnapshot().snapshot?.records.map(row => row.courseCode)).toEqual(['NOW']);
  client.read.mockResolvedValueOnce(snapshot(A, false, 'OLD', '1151'));
  await store.load(true);
  expect(store.getSnapshot().snapshot?.semester).toBe('1152');
  expect(store.getSnapshot().snapshot?.records.map(row => row.courseCode)).toEqual(['NOW']);
});
it.each([
  { label: 'complete previous semester', semester: '1151', partial: false },
  { label: 'partial previous semester', semester: '1151', partial: true },
  { label: 'unconfirmed semester', semester: null, partial: true },
])('accepts a confirmed new semester even when partial after a $label', async ({ semester, partial }) => {
  const { store, client } = create();
  client.read.mockResolvedValueOnce({ ...snapshot(A, partial, 'PREVIOUS'), semester });
  await store.load();
  vi.setSystemTime(NOW + 60_000);
  client.read.mockResolvedValueOnce({ ...snapshot(A, true, 'CURRENT'), semester: '1152' });
  await store.load(true);
  const current = store.getSnapshot().snapshot;
  expect(current).toMatchObject({ revision: A, semester: '1152', partial: true,
    fetchedAt: new Date(NOW + 60_000).toISOString() });
  expect(current?.records.map(row => [row.courseCode, row.academicYear, row.semester])).toEqual([
    ['CURRENT', '115', '2'],
  ]);
  expect(store.getSnapshot().message).toContain('部分');
  await store.load();
  expect(store.getSnapshot().snapshot).toEqual(current);
  expect(client.read).toHaveBeenCalledTimes(2);
});
it.each([false, true])('keeps a confirmed semester when the response has no semester (previous partial=%s)', async partial => {
  const { store, client } = create();
  client.read.mockResolvedValueOnce({ ...snapshot(A, partial), semester: '1152' });
  await store.load();
  const original = store.getSnapshot().snapshot;
  vi.setSystemTime(NOW + 60_000);
  client.read.mockResolvedValueOnce({ ...snapshot(A, true, 'UNCONFIRMED'), semester: null });
  await store.load(true);
  expect(store.getSnapshot().snapshot).toEqual(original);
  expect(store.getSnapshot().message).toMatch(/學期.*保留/);
  expect(client.read).toHaveBeenCalledTimes(2);
});
it.each([false, true])('does not replace a newer semester with an older response carrying a newer timestamp (incoming partial=%s)', async partial => {
  const { store, client } = create();
  client.read.mockResolvedValueOnce({ ...snapshot(A, true, 'CURRENT'), semester: '1152' });
  await store.load();
  const original = store.getSnapshot().snapshot;
  vi.setSystemTime(NOW + 60_000);
  client.read.mockResolvedValueOnce({ ...snapshot(A, partial, 'PREVIOUS'), semester: '1151' });
  await store.load(true);
  expect(store.getSnapshot().snapshot).toEqual(original);
  expect(store.getSnapshot().message).toContain('較早學期');
  expect(client.read).toHaveBeenCalledTimes(2);
});
it('does not let a late older-semester response overwrite a newer partial semester saved by another tab', async () => {
  const first = create(); await first.store.load();
  let finish!: (value: PuTimetableSnapshot) => void;
  first.client.read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const pending = first.store.load(true); await Promise.resolve(); await Promise.resolve();
  vi.setSystemTime(NOW + 60_000);
  const second = create();
  second.client.read.mockResolvedValueOnce({ ...snapshot(A, true, 'CURRENT'), semester: '1152' });
  await second.store.load(true);
  const current = second.store.getSnapshot().snapshot;
  expect(current?.semester).toBe('1152');
  vi.setSystemTime(NOW + 120_000);
  finish(snapshot(A, false, 'PREVIOUS'));
  await pending;
  expect(first.store.getSnapshot().snapshot).toEqual(current);
  expect(first.store.getSnapshot().message).toContain('較早學期');
  await second.store.load();
  expect(second.store.getSnapshot().snapshot).toEqual(current);
  expect(first.client.read).toHaveBeenCalledTimes(2);
  expect(second.client.read).toHaveBeenCalledTimes(1);
});
it('accepts a confirmed later semester over a newer-timestamp old semester saved by another tab', async () => {
  const first = create(); first.client.read.mockResolvedValueOnce(snapshot(A, true)); await first.store.load();
  let finish!: (value: PuTimetableSnapshot) => void;
  first.client.read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const pending = first.store.load(true); await Promise.resolve(); await Promise.resolve();
  vi.setSystemTime(NOW + 60_000);
  const current = { ...snapshot(A, true, 'CURRENT'), semester: '1152' };
  vi.setSystemTime(NOW + 120_000);
  const second = create(); await second.store.load(true);
  expect(second.store.getSnapshot().snapshot?.semester).toBe('1151');
  finish(current); await pending;
  const saved = first.store.getSnapshot().snapshot;
  expect(saved).toMatchObject({ semester: '1152', partial: true, fetchedAt: current.fetchedAt });
  expect(saved?.records.map(row => row.courseCode)).toEqual(['CURRENT']);
  await second.store.load();
  expect(second.store.getSnapshot().snapshot).toEqual(saved);
  expect(first.client.read).toHaveBeenCalledTimes(2);
  expect(second.client.read).toHaveBeenCalledTimes(1);
});
it.each(['PU_TIMETABLE_SESSION_EXPIRED', 'PU_TIMETABLE_IDENTITY_MISMATCH'])('persists %s denial and cannot resurrect the same revision', async code => {
  const first = create(); await first.store.load(); first.client.read.mockRejectedValueOnce(new PuTimetableRequestError(code, true));
  await first.store.load(true); expect(first.store.getSnapshot().snapshot).toBeNull(); first.store.retire();
  const second = create(); await second.store.load(); await second.store.load(true);
  expect(second.client.read).not.toHaveBeenCalled(); expect(second.store.getSnapshot().phase).toBe('disconnected');
  second.client.status.mockResolvedValue(connection(B)); second.client.read.mockResolvedValue(snapshot(B)); await second.store.load();
  expect(second.store.getSnapshot().snapshot?.revision).toBe(B);
});
it('connect returns the new snapshot without issuing status or read again', async () => {
  const { store, client } = create(); expect(await store.connect('fixture-password')).toBe(true);
  expect(client.connect).toHaveBeenCalledTimes(1); expect(client.status).not.toHaveBeenCalled(); expect(client.read).not.toHaveBeenCalled();
  client.status.mockResolvedValue(connection(B)); await store.load(); expect(client.read).not.toHaveBeenCalled();
  expect(JSON.stringify([...Array(localStorage.length)].map((_, i) => localStorage.getItem(localStorage.key(i)!)))).not.toContain('fixture-password');
});
it('does not restore another login scope, and drops a response after retirement', async () => {
  const first = create(); await first.store.load();
  const next = create({ ...scope, loginScope: 'different-login' }); await next.store.load(); expect(next.client.read).toHaveBeenCalledTimes(1);
  let finish!: (value: PuTimetableSnapshot) => void; next.client.read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const pending = next.store.load(true); await Promise.resolve(); await Promise.resolve();
  const signal = next.client.read.mock.calls.at(-1)![0] as AbortSignal;
  next.store.retire(true); expect(signal.aborted).toBe(true); finish(snapshot()); await pending;
  expect(next.store.getSnapshot().phase).toBe('disabled'); expect(next.store.getSnapshot().snapshot).toBeNull();
});
it('rejects a changed owner response and does not treat malformed data as an empty success', async () => {
  const { store, client } = create(); client.read.mockResolvedValueOnce({ ...snapshot(), ownerUid: 'other' });
  expect(await store.load()).toBe(false); expect(store.getSnapshot().snapshot).toBeNull();
  expect(store.getSnapshot().reconnect).toBe(true);
});

it('immediately hides a cross-tab rejection and ignores the already pending school response', async () => {
  const first = create(); await first.store.load(); const unsubscribe = first.store.subscribe(() => {});
  let finish!: (value: PuTimetableSnapshot) => void;
  first.client.read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const pending = first.store.load(true); await Promise.resolve(); await Promise.resolve();
  const second = create(); second.client.read.mockRejectedValueOnce(new PuTimetableRequestError('PU_TIMETABLE_SESSION_EXPIRED', true));
  await second.store.load(true);
  window.dispatchEvent(new StorageEvent('storage', { key: localStorage.key(0) }));
  expect(first.store.getSnapshot().snapshot).toBeNull();
  finish(snapshot()); expect(await pending).toBe(false);
  expect(first.store.getSnapshot().phase).toBe('disconnected'); unsubscribe();
});

it('does not let an old tab response or rejection erase a newer successfully connected session', async () => {
  const first = create(); await first.store.load();
  let finish!: (value: PuTimetableSnapshot) => void;
  first.client.read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const pending = first.store.load(true); await Promise.resolve(); await Promise.resolve();
  const second = create(); expect(await second.store.connect('fixture-password')).toBe(true);
  finish(snapshot(A)); expect(await pending).toBe(false);
  const saved = JSON.parse(localStorage.getItem(localStorage.key(0)!)!);
  expect(saved.revision).toBe(B); expect(saved.denied).toBe(false); expect(saved.snapshot.revision).toBe(B);
  expect(second.store.getSnapshot().snapshot?.revision).toBe(B);
});

const platformId = 'pa_11111111-1111-4111-8111-111111111111';
const receipt = { kind: 'pu-timetable-login' as const, token: 't'.repeat(43), accountId: platformId,
  bindingRevision: B, expiresAt: new Date(NOW + 600_000).toISOString() };
const claimScope = { ...scope, loginScope: JSON.stringify(['platform', platformId, 'context-a']) };
it('claims the login snapshot once and accepts its original six-minute-old timestamp without reading again', async () => {
  stashPuTimetableLogin(receipt); const { store, client } = create(claimScope);
  const result: PuTimetableLoginClaimResult = { kind: 'pu-timetable-login-result', ownerUid: scope.uid,
    schoolId: 'pu', connection: connection(), snapshot: snapshot() };
  vi.setSystemTime(NOW + 360_000); client.claimLogin.mockResolvedValue(result);
  const first = store.load(), second = store.load(); expect(second).toBe(first);
  await first;
  expect(store.getSnapshot().snapshot?.fetchedAt).toBe(new Date(NOW).toISOString());
  expect(client.claimLogin).toHaveBeenCalledTimes(1); expect(client.read).not.toHaveBeenCalled();
  expect(pendingPuTimetableLogin()).toBeNull(); store.retire();
  const reloaded = create(claimScope); await reloaded.store.load();
  expect(reloaded.store.getSnapshot().snapshot?.records).toHaveLength(1);
  expect(reloaded.client.claimLogin).not.toHaveBeenCalled(); expect(reloaded.client.read).not.toHaveBeenCalled();
});
it('keeps the last same-revision timetable after an attempted login produced no snapshot, until manual refresh', async () => {
  const first = create(claimScope); await first.store.load(); const saved = first.store.getSnapshot().snapshot;
  stashPuTimetableLogin(receipt);
  first.client.claimLogin.mockResolvedValue({ kind: 'pu-timetable-login-result', ownerUid: scope.uid, schoolId: 'pu', connection: connection(), snapshot: null });
  await first.store.load();
  expect(first.store.getSnapshot()).toMatchObject({ phase: 'error', snapshot: saved });
  expect(first.store.getSnapshot().message).toContain('手動更新'); first.store.retire();
  const next = create(claimScope); await next.store.load();
  expect(next.store.getSnapshot().snapshot).toEqual(saved); expect(next.client.read).not.toHaveBeenCalled();
  await next.store.load(true); expect(next.client.read).toHaveBeenCalledTimes(1);
});
it('persists a failed receipt attempt across cold reload without falling back to the school reader', async () => {
  stashPuTimetableLogin(receipt); const first = create(claimScope);
  first.client.claimLogin.mockRejectedValue(new PuTimetableRequestError('PU_TIMETABLE_UNAVAILABLE'));
  await first.store.load(); await first.store.load();
  expect(first.client.claimLogin).toHaveBeenCalledTimes(1); expect(first.client.read).not.toHaveBeenCalled();
  first.store.retire(); const next = create(claimScope); await next.store.load();
  expect(next.client.claimLogin).not.toHaveBeenCalled(); expect(next.client.read).not.toHaveBeenCalled();
  await next.store.load(true); expect(next.client.read).toHaveBeenCalledTimes(1);
});
it('does not silently read after the pending login receipt has expired', async () => {
  stashPuTimetableLogin(receipt); vi.setSystemTime(NOW + 600_001);
  const { store, client } = create(claimScope); await store.load(); await store.load();
  expect(client.claimLogin).not.toHaveBeenCalled(); expect(client.read).not.toHaveBeenCalled();
  expect(store.getSnapshot().message).toContain('手動更新');
});
it('lets the correct UID claim after a stale UID request fails without consuming its receipt', async () => {
  stashPuTimetableLogin(receipt); const old = create(claimScope);
  let fail!: (reason: unknown) => void;
  old.client.claimLogin.mockImplementationOnce(() => new Promise((_, reject) => { fail = reject; }));
  const pending = old.store.load(); await Promise.resolve(); old.store.retire(true);
  const next = create({ ...claimScope, uid: 'student-b' });
  next.client.claimLogin.mockResolvedValue({ kind: 'pu-timetable-login-result', ownerUid: 'student-b', schoolId: 'pu',
    connection: { ...connection(), ownerUid: 'student-b' }, snapshot: { ...snapshot(), ownerUid: 'student-b' } });
  fail(new PuTimetableRequestError('PU_TIMETABLE_IDENTITY_MISMATCH', true)); await pending;
  expect(pendingPuTimetableLogin()?.receipt.token).toBe(receipt.token);
  await next.store.load(); expect(next.store.getSnapshot().snapshot?.records).toHaveLength(1);
  expect(next.client.read).not.toHaveBeenCalled(); expect(pendingPuTimetableLogin()).toBeNull();
});
it('retries an interrupted same-owner claim idempotently after reload, never a second school scrape', async () => {
  stashPuTimetableLogin(receipt); const first = create(claimScope);
  let finish!: (value: PuTimetableLoginClaimResult) => void;
  first.client.claimLogin.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const pending = first.store.load(); await Promise.resolve(); first.store.retire();
  const second = create(claimScope); await second.store.load();
  finish({ kind: 'pu-timetable-login-result', ownerUid: scope.uid, schoolId: 'pu', connection: connection(), snapshot: snapshot() });
  await pending;
  expect(first.store.getSnapshot().phase).toBe('disabled');
  expect(second.store.getSnapshot().snapshot?.records).toHaveLength(1);
  expect(first.client.read).not.toHaveBeenCalled(); expect(second.client.read).not.toHaveBeenCalled();
});
it.each(['empty-result', 'claim-rejected', 'status-rejected'] as const)(
  'does not overwrite another tab\'s newer connection when login %s arrives late', async mode => {
    const first = create(claimScope); await first.store.load(); stashPuTimetableLogin(receipt);
    let finish!: () => void;
    if (mode === 'empty-result') {
      first.client.claimLogin.mockImplementationOnce(() => new Promise(resolve => {
        finish = () => resolve({ kind: 'pu-timetable-login-result', ownerUid: scope.uid,
          schoolId: 'pu', connection: connection(A), snapshot: null });
      }));
    } else {
      first.client.claimLogin.mockRejectedValueOnce(new PuTimetableRequestError('PU_TIMETABLE_UNAVAILABLE'));
      first.client.status.mockImplementationOnce(() => new Promise((resolve, reject) => {
        finish = () => mode === 'status-rejected' ? reject(new PuTimetableRequestError('PU_TIMETABLE_UNAVAILABLE')) : resolve(connection(A));
      }));
    }
    const pending = first.store.load();
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    const second = create(claimScope); expect(await second.store.connect('fixture-password')).toBe(true);
    finish(); expect(await pending).toBe(false);
    const key = Array.from({ length: localStorage.length }, (_, index) => localStorage.key(index)!)
      .find(candidate => candidate.startsWith('nuni-pu-timetable:v1:'))!;
    const persisted = JSON.parse(localStorage.getItem(key)!);
    expect(persisted).toMatchObject({ revision: B, denied: false, snapshot: { revision: B } });
    expect(first.store.getSnapshot().snapshot).toBeNull();
    first.client.status.mockResolvedValue(connection(B)); await first.store.load();
    expect(first.store.getSnapshot().snapshot?.revision).toBe(B);
    expect(first.client.read).toHaveBeenCalledTimes(1);
  });

it('keeps the login import summary across reload and marks the timetable saved after a manual update', async () => {
  stashPuTimetableLogin(receipt);
  const first = create(claimScope);
  const imported = { timetable: 'missing', courseCount: 0, creditAudit: 'saved', gradeHistory: 'saved', gradeCount: 12 } as const;
  first.client.claimLogin.mockResolvedValue({ kind: 'pu-timetable-login-result', ownerUid: scope.uid, schoolId: 'pu',
    connection: connection(), snapshot: null, imported });
  await first.store.load();
  expect(first.store.getSnapshot()).toMatchObject({
    phase: 'error', loginImport: { summary: imported, receivedAt: new Date(NOW).toISOString() },
  });
  first.store.retire();
  const next = create(claimScope); await next.store.load();
  expect(next.client.claimLogin).not.toHaveBeenCalled(); expect(next.client.read).not.toHaveBeenCalled();
  expect(next.store.getSnapshot().loginImport?.summary).toEqual(imported);
  await next.store.load(true);
  expect(next.store.getSnapshot().loginImport?.summary).toEqual({ ...imported, timetable: 'saved', courseCount: 1 });
});

it('has no login import summary for a claim from an older server or a plain read', async () => {
  const plain = create(); await plain.store.load();
  expect(plain.store.getSnapshot().loginImport).toBeNull();
  plain.store.retire();
  stashPuTimetableLogin(receipt);
  const claimed = create(claimScope); await claimed.store.load();
  expect(claimed.store.getSnapshot().snapshot?.records).toHaveLength(1);
  expect(claimed.store.getSnapshot().loginImport).toBeNull();
});
