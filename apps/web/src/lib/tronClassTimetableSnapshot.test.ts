import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  decodeTronClassCourseIndex,
  type TronClassCourseIndex,
} from '@campus/shared/src/tronClassCourseIndex';
import { createTronClassClient, TronClassRequestError } from './tronClassIntegrationClient';
import type { TronClassConnection } from './tronClassIntegrationTypes';
import {
  clearTronClassTimetableSnapshots,
  decodeSavedTronClassTimetable,
  TronClassTimetableStore,
  type TronClassTimetableScope,
} from './tronClassTimetableSnapshot';
import {
  rejectTronClassTimetableAuthority,
  rejectedTronClassTimetableAuthority,
} from './tronClassTimetableAuthority';
import { savedSchoolTimetableRecords } from './schoolTimetableRecords';

const NOW = Date.parse('2026-12-14T00:00:00.000Z');
const A = 'a'.repeat(32),
  B = 'b'.repeat(32);
const scope: TronClassTimetableScope = {
  accountId: 'alice',
  context: 'a'.repeat(43),
  schoolId: 'pu',
  loginRevision: A,
};
const live: TronClassConnection = {
  schoolId: 'pu',
  connected: true,
  revision: A,
  account: 'synthetic',
  userName: '合成學生',
  expiresAt: new Date(NOW + 86_400_000).toISOString(),
};
const instances: TronClassTimetableStore[] = [];
function index(id = 12, revision = A, partial = false): TronClassCourseIndex {
  return {
    kind: 'course-index',
    revision,
    fetchedAt: new Date(Date.now()).toISOString(),
    partial,
    errors: partial ? [{ courseId: null, area: 'courses', message: '部分課表未完成' }] : [],
    courses: [
      {
        id,
        name: `合成課程 ${id}`,
        code: `C${id}`,
        teachers: ['合成老師'],
        semester: '115-1',
        status: 'ongoing',
        href: `https://tronclass.pu.edu.tw/course/${id}/content`,
        courseRole: 'student',
        studentAuthorized: true,
        schedule: '星期日 09:10–12:00（主顧 301）',
      },
    ],
  };
}
function create(selected = scope) {
  const api = {
    status: vi.fn().mockResolvedValue(live),
    courses: vi.fn().mockResolvedValue(index()),
  };
  const store = new TronClassTimetableStore(selected, api);
  instances.push(store);
  return { store, api };
}
beforeEach(() => {
  clearTronClassTimetableSnapshots();
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
});
afterEach(() => {
  for (const store of instances.splice(0)) store.retire();
  clearTronClassTimetableSnapshots();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('persists only display fields under an opaque login/binding scope and round trips without grants', async () => {
  const { store } = create();
  await store.load();
  const saved = store.getSnapshot().snapshot!;
  const raw = localStorage.getItem(localStorage.key(0)!)!;
  expect(raw).not.toMatch(/courseRole|studentAuthorized|cookie|password/);
  expect(raw).not.toContain(scope.context);
  expect(raw).not.toContain(scope.accountId);
  expect(decodeSavedTronClassTimetable(JSON.parse(JSON.stringify(saved)), A)).toEqual(saved);
  expect(saved.courses[0]).not.toHaveProperty('courseRole');
  expect(saved.courses[0]).not.toHaveProperty('studentAuthorized');
  expect(
    decodeSavedTronClassTimetable(
      { ...saved, courses: [{ ...saved.courses[0], studentAuthorized: true }] },
      A,
    ),
  ).toBeNull();
  expect(decodeSavedTronClassTimetable({ ...saved, ownerKey: 'other' }, A)).toBeNull();
  expect(decodeSavedTronClassTimetable(saved, B)).toBeNull();
});

it('restores the same saved timetable after reload and five minutes without refreshing its timestamp', async () => {
  const first = create();
  await first.store.load();
  first.store.retire();
  vi.setSystemTime(NOW + 30 * 60_000);
  const second = create();
  await second.store.load();
  expect(second.api.status).toHaveBeenCalledOnce();
  expect(second.api.courses).not.toHaveBeenCalled();
  expect(second.store.getSnapshot().snapshot?.fetchedAt).toBe(new Date(NOW).toISOString());
  expect(savedSchoolTimetableRecords(second.store.getSnapshot(), 'pu').records[0]).toMatchObject({
    dayOfWeek: 7,
  });
});

it('restores explicit course credits without school refetch or action grants', async () => {
  const first = create();
  const source = index(); source.courses[0].credit = 0;
  first.api.courses.mockResolvedValue(source);
  await first.store.load(); first.store.retire();
  const second = create(); await second.store.load();
  expect(second.api.courses).not.toHaveBeenCalled();
  expect(second.store.getSnapshot().snapshot?.courses[0]).toMatchObject({ credit: 0 });
  const [row] = savedSchoolTimetableRecords(second.store.getSnapshot(), 'pu').records;
  expect(row.credits).toBe(0);
  expect(row).not.toHaveProperty('studentAuthorized');
});

it('rejects a listed foreign-school live index in the PU store and retries only on manual refresh', async () => {
  const { store, api } = create();
  const foreign = index();
  foreign.courses[0].href = 'https://ilearn.thu.edu.tw/course/12/content';
  expect(decodeTronClassCourseIndex(foreign)).toEqual(foreign);
  api.courses.mockResolvedValueOnce(foreign);

  await store.load();
  expect(store.getSnapshot()).toMatchObject({ phase: 'error', snapshot: null });
  expect(localStorage.getItem(localStorage.key(0)!)).not.toContain('ilearn.thu.edu.tw');
  await store.load();
  expect(api.courses).toHaveBeenCalledOnce();

  await store.load(true);
  expect(api.courses).toHaveBeenCalledTimes(2);
  expect(store.getSnapshot()).toMatchObject({
    phase: 'ready',
    snapshot: { courses: [{ href: 'https://tronclass.pu.edu.tw/course/12/content' }] },
  });
});

it('preserves the last PU timetable and success time when a refresh returns another school', async () => {
  const { store, api } = create();
  await store.load();
  const before = store.getSnapshot().snapshot;
  vi.setSystemTime(NOW + 60_000);
  const foreign = index(14);
  foreign.courses[0].href = 'https://ilearn.thu.edu.tw/course/14/content';
  api.courses.mockResolvedValue(foreign);

  await store.load(true);
  expect(store.getSnapshot()).toMatchObject({ phase: 'error', snapshot: before });
  expect(store.getSnapshot().snapshot?.fetchedAt).toBe(new Date(NOW).toISOString());
  const reloaded = create();
  await reloaded.store.load();
  expect(reloaded.store.getSnapshot().snapshot).toEqual(before);
  expect(reloaded.api.courses).not.toHaveBeenCalled();
});

it.each(['account', 'context', 'binding'] as const)(
  'does not restore another %s scope',
  async (boundary) => {
    const first = create();
    await first.store.load();
    const selected = { ...scope };
    if (boundary === 'account') selected.accountId = 'bob';
    if (boundary === 'context') selected.context = 'b'.repeat(43);
    const second = create(selected);
    if (boundary === 'binding') second.api.status.mockResolvedValue({ ...live, revision: B });
    second.api.courses.mockResolvedValue(index(14, boundary === 'binding' ? B : A));
    await second.store.load();
    expect(second.api.courses).toHaveBeenCalledOnce();
    expect(second.store.getSnapshot().snapshot?.courses.map((course) => course.id)).toEqual([14]);
  },
);

it('keeps the last successful rows and time when manual refresh times out, including after reload', async () => {
  const { store, api } = create();
  await store.load();
  const before = store.getSnapshot().snapshot;
  vi.setSystemTime(NOW + 600_000);
  api.courses.mockRejectedValue(
    new TronClassRequestError('TRONCLASS_READ_TIMEOUT', '更新逾時', 503),
  );
  await store.load(true);
  expect(store.getSnapshot()).toMatchObject({
    phase: 'error',
    snapshot: before,
    message: '更新逾時',
  });
  const reloaded = create();
  await reloaded.store.load();
  expect(reloaded.store.getSnapshot().snapshot).toEqual(before);
  expect(reloaded.store.getSnapshot().message).toBe('更新逾時');
  expect(reloaded.api.courses).not.toHaveBeenCalled();
});

it('never retries a failed automatic school read on a later mount or status check', async () => {
  const first = create();
  first.api.courses.mockRejectedValue(new Error('network'));
  await first.store.load();
  await first.store.load();
  const second = create();
  await second.store.load();
  expect(first.api.courses).toHaveBeenCalledOnce();
  expect(second.api.courses).not.toHaveBeenCalled();
  expect(second.store.getSnapshot()).toMatchObject({ phase: 'error', snapshot: null });
  await second.store.load(true);
  expect(second.api.courses).toHaveBeenCalledOnce();
});

it('preserves a complete snapshot when a manual update is partial', async () => {
  const { store, api } = create();
  await store.load();
  const before = store.getSnapshot().snapshot;
  api.courses.mockResolvedValue(index(14, A, true));
  await store.load(true);
  expect(store.getSnapshot().snapshot).toEqual(before);
  expect(store.getSnapshot().message).toBe('部分課表未完成');
});

it.each(['115-1', '114-2', null])('only fills newly read credits into a retained complete timetable for the same explicit term %s', async semester => {
  const { store, api } = create(); await store.load();
  const before = store.getSnapshot().snapshot!;
  const incoming = index(12, A, true);
  incoming.courses[0] = { ...incoming.courses[0], semester, credit: 3, schedule: '' };
  vi.setSystemTime(NOW + 60_000); api.courses.mockResolvedValue(incoming);
  await store.load(true);
  const saved = store.getSnapshot().snapshot!;
  expect(saved.courses[0].credit).toBe(semester === '115-1' ? 3 : undefined);
  expect(saved.courses[0].schedule).toBe(before.courses[0].schedule);
  expect(saved.fetchedAt).toBe(before.fetchedAt);
});

it('enriches an existing partial snapshot without losing confirmed courses or dated meetings', async () => {
  const { store, api } = create();
  const first = index(12, A, true);
  first.courses[0].datedMeetings = [{ date: '2026-12-14', startTime: '09:00', endTime: '10:00' }];
  first.courses[0].scheduleWindow = { startDate: '2026-12-14', endDate: '2026-12-27' };
  api.courses.mockResolvedValue(first);
  await store.load();
  vi.setSystemTime(NOW + 1000);
  const next = index(12, A, true);
  next.courses[0].datedMeetings = [{ date: '2026-12-21', startTime: '11:00', endTime: '12:00' }];
  next.courses[0].scheduleWindow = first.courses[0].scheduleWindow;
  next.courses.push(index(14).courses[0]);
  api.courses.mockResolvedValue(next);
  await store.load(true);
  const saved = store.getSnapshot().snapshot!;
  expect(saved.courses.map((course) => course.id)).toEqual([12, 14]);
  expect(saved.courses[0].datedMeetings?.map((meeting) => meeting.date)).toEqual([
    '2026-12-14',
    '2026-12-21',
  ]);
  expect(saved.fetchedAt).toBe(first.fetchedAt);
  expect(saved.partial).toBe(true);
  expect(decodeSavedTronClassTimetable(saved, A)).toEqual(saved);
});

it('rejects inconsistent partial coverage instead of accepting an empty success', async () => {
  const { store, api } = create();
  await store.load();
  const before = store.getSnapshot().snapshot;
  api.courses.mockResolvedValue({ ...index(), courses: [], partial: true, errors: [] });
  await store.load(true);
  expect(store.getSnapshot()).toMatchObject({ phase: 'error', snapshot: before });
  expect(savedSchoolTimetableRecords(store.getSnapshot(), 'pu').emptySchedule).toBe(false);
});

it('keeps explicit dates and reports a saved date window outside today without inventing next week', async () => {
  const { store, api } = create();
  const source = index();
  source.courses[0].datedMeetings = [{ date: '2026-12-14', startTime: '09:00', endTime: '10:00' }];
  source.courses[0].scheduleWindow = { startDate: '2026-12-14', endDate: '2026-12-27' };
  api.status.mockResolvedValue({ ...live, expiresAt: null });
  api.courses.mockResolvedValue(source);
  await store.load();
  const later = savedSchoolTimetableRecords(
    store.getSnapshot(),
    'pu',
    Date.parse('2027-01-04T00:00:00Z'),
  );
  expect(later.records.map((row) => row.date)).toEqual(['2026-12-14']);
  expect(later).toMatchObject({
    emptySchedule: false,
    error: '校方課表尚未涵蓋今天，請手動更新。',
  });
});

it('hides a revoked binding even if ordinary local status still calls the same revision connected', async () => {
  const { store, api } = create();
  await store.load();
  rejectTronClassTimetableAuthority(scope.context, 'TRONCLASS_RECONNECT_REQUIRED', A);
  expect(store.getSnapshot()).toMatchObject({ phase: 'disconnected', snapshot: null });
  await store.load();
  expect(store.getSnapshot().snapshot).toBeNull();
  expect(api.courses).toHaveBeenCalledOnce();
  const reloaded = create();
  await reloaded.store.load();
  expect(reloaded.store.getSnapshot().phase).toBe('disconnected');
  expect(reloaded.api.courses).not.toHaveBeenCalled();
});

it('honors a revocation discovered before any timetable store is mounted', async () => {
  rejectTronClassTimetableAuthority(scope.context, 'TRONCLASS_RECONNECT_REQUIRED', A);
  const { store, api } = create();
  await store.load();
  expect(store.getSnapshot()).toMatchObject({ phase: 'disconnected', snapshot: null });
  expect(api.courses).not.toHaveBeenCalled();
});

it('does not let a late rejection for A hide or revoke a newly verified B binding', async () => {
  const { store, api } = create();
  api.status.mockResolvedValue({ ...live, revision: B });
  api.courses.mockResolvedValue(index(14, B));
  await store.load();
  rejectTronClassTimetableAuthority(scope.context, 'TRONCLASS_BINDING_CHANGED', A);
  expect(store.getSnapshot()).toMatchObject({ phase: 'ready', snapshot: { revision: B } });
  expect(rejectedTronClassTimetableAuthority(scope.context, B)).toBeNull();
});

it('marks an expired local binding rejected instead of restoring its old snapshot on a later status response', async () => {
  const { store, api } = create();
  await store.load();
  api.status.mockResolvedValue({ ...live, connected: false });
  await store.load();
  api.status.mockResolvedValue(live);
  await store.load();
  expect(store.getSnapshot()).toMatchObject({ phase: 'disconnected', snapshot: null });
  expect(api.courses).toHaveBeenCalledOnce();
});

it('pins a connect compare-and-set rejection to expectedRevision rather than blocking a later binding', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn()
      .mockResolvedValue(
        new Response(JSON.stringify({ error: 'TRONCLASS_BINDING_CHANGED' }), {
          status: 409,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
  );
  const client = createTronClassClient({ kind: 'platform', context: scope.context });
  await expect(client.connect('synthetic', 'synthetic', A, 'pu')).rejects.toMatchObject({
    code: 'TRONCLASS_BINDING_CHANGED',
  });
  expect(rejectedTronClassTimetableAuthority(scope.context, A)).not.toBeNull();
  expect(rejectedTronClassTimetableAuthority(scope.context, B)).toBeNull();
});

it('keeps an unmounted binding rejection across a cold module reload', async () => {
  const first = create();
  await first.store.load();
  first.store.retire();
  rejectTronClassTimetableAuthority(scope.context, 'TRONCLASS_RECONNECT_REQUIRED', A);
  vi.resetModules();
  const fresh = await import('./tronClassTimetableSnapshot');
  const api = {
    status: vi.fn().mockResolvedValue(live),
    courses: vi.fn().mockResolvedValue(index()),
  };
  const reloaded = new fresh.TronClassTimetableStore(scope, api);
  instances.push(reloaded);
  await reloaded.load();
  expect(reloaded.getSnapshot()).toMatchObject({ phase: 'disconnected', snapshot: null });
  expect(api.courses).not.toHaveBeenCalled();
});

it('hides an active snapshot immediately when another tab persists its exact binding rejection', async () => {
  const { sha256 } = await import('js-sha256');
  const { store, api } = create();
  const unsubscribe = store.subscribe(() => {});
  await store.load();
  const contextKey = sha256(scope.context);
  const key = 'nuni-tronclass-timetable-denied:v1:' + sha256(JSON.stringify([contextKey, A]));
  localStorage.setItem(
    key,
    JSON.stringify({ version: 1, contextKey, revision: A, message: '請重新登入' }),
  );
  window.dispatchEvent(new StorageEvent('storage', { key }));
  expect(store.getSnapshot()).toMatchObject({ phase: 'disconnected', snapshot: null });
  expect(api.status).toHaveBeenCalledOnce();
  expect(api.courses).toHaveBeenCalledOnce();
  unsubscribe();
});

it('does not restore a foreign-school timetable under the PU scope after a cold module reload', async () => {
  const first = create();
  await first.store.load();
  first.store.retire();
  const key = localStorage.key(0)!;
  const stored = JSON.parse(localStorage.getItem(key)!);
  stored.snapshot.courses[0].href = 'https://ilearn.thu.edu.tw/course/12/content';
  localStorage.setItem(key, JSON.stringify(stored));
  vi.resetModules();
  const fresh = await import('./tronClassTimetableSnapshot');
  const api = {
    status: vi.fn().mockResolvedValue(live),
    courses: vi.fn().mockRejectedValue(new Error('network')),
  };
  const reloaded = new fresh.TronClassTimetableStore(scope, api);
  instances.push(reloaded);
  const seen: unknown[] = [];
  const unsubscribe = reloaded.subscribe(() => seen.push(reloaded.getSnapshot().snapshot));

  await reloaded.load();
  expect(reloaded.getSnapshot()).toMatchObject({ phase: 'error', snapshot: null });
  expect(seen.every((snapshot) => snapshot === null)).toBe(true);
  expect(fresh.decodeSavedTronClassTimetable(stored.snapshot, A)).toBeNull();
  expect(localStorage.getItem(key)).not.toContain('ilearn.thu.edu.tw');
  expect(api.courses).toHaveBeenCalledOnce();
  await reloaded.load();
  expect(api.courses).toHaveBeenCalledOnce();
  unsubscribe();
});
