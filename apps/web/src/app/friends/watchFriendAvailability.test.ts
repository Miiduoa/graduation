import { beforeEach, expect, it, vi } from 'vitest';
import { cleanMeta, cleanCourse } from '@campus/shared';
import { loadPersonalTimetable } from '@/lib/timetable/store';
import { watchFriendAvailability, type Availability } from './watchFriendAvailability';

type Listener = {
  path: string;
  next: (snapshot: unknown) => void;
  fail: (error: unknown) => void;
  stop: ReturnType<typeof vi.fn>;
};
const listeners = vi.hoisted(() => [] as Listener[]);
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...parts: string[]) => parts.join('/'),
  onSnapshot: (path: string, _options: unknown, next: Listener['next'], fail: Listener['fail']) => {
    const stop = vi.fn();
    listeners.push({ path, next, fail, stop });
    return stop;
  },
}));
vi.mock('@/lib/firebase', () => ({
  getDb: () => ({}),
  getAuth: () => ({ currentUser: { uid: 'alice' } }),
}));
vi.mock('@/lib/timetable/store', () => ({ loadPersonalTimetable: vi.fn() }));
vi.mock('@/lib/academicClient', () => ({
  loadAcademicRecords: async () => ({
    schoolId: 'pu',
    ownerUid: 'alice',
    records: { courses: [] },
  }),
}));
vi.mock('@/lib/personalImports', () => ({ readPersonalImports: () => [] }));

const mine = {
  schoolId: 'pu',
  shareWithFriends: false,
  updatedAt: '',
  meta: cleanMeta({ year: '115', semester: '1' }),
  courses: [cleanCourse({ day: 1, start: 1, end: 2 })],
};
const shared = {
  ...mine,
  shareWithFriends: true,
  courses: [cleanCourse({ name: '不得顯示的課程', day: 1, start: 3, end: 5 })],
};
function snapshot(data: unknown, fromCache = false) {
  return {
    exists: () => !!data,
    metadata: { fromCache, hasPendingWrites: false },
    data: () => data,
  };
}

beforeEach(() => {
  vi.resetAllMocks();
  listeners.length = 0;
  vi.mocked(loadPersonalTimetable).mockResolvedValue(mine);
});

it('uses only the selected school and projects windows without course names', async () => {
  const emit = vi.fn<(state: Availability) => void>();
  const stop = watchFriendAvailability('alice', 'pu', 'bob', emit);
  expect(listeners[0].path).toBe('users/bob/schools/pu/personalTimetable/current');
  listeners[0].next(snapshot(shared));
  await vi.waitFor(() =>
    expect(emit).toHaveBeenLastCalledWith({ status: 'ready', windows: expect.any(Array) }),
  );
  expect(loadPersonalTimetable).toHaveBeenCalledWith('alice', 'pu', 'school:alice');
  expect(JSON.stringify(emit.mock.calls)).not.toContain('不得顯示的課程');
  const result = emit.mock.calls.at(-1)?.[0];
  if (result?.status !== 'ready') throw new Error();
  expect(result.windows.some((slot) => slot.day === 1 && slot.start < 720)).toBe(false);
  listeners[0].fail({ code: 'permission-denied' });
  expect(emit).toHaveBeenLastCalledWith({ status: 'private' });
  stop();
  expect(listeners[0].stop).toHaveBeenCalled();
});

it('rejects cached, nonconsenting, unplaced, empty and mismatched snapshots without legacy fallback', () => {
  const emit = vi.fn();
  watchFriendAvailability('alice', 'pu', 'bob', emit);
  for (const snap of [
    snapshot(shared, true),
    snapshot({ ...shared, shareWithFriends: false }),
    snapshot({ ...shared, shareWithFriends: undefined }),
    snapshot({ ...shared, schoolId: 'other' }),
    snapshot({ ...shared, courses: [] }),
    snapshot({ ...shared, courses: [{ day: 1, start: 0, end: 2 }] }),
  ])
    listeners[0].next(snap);
  expect(emit.mock.calls.map(([state]) => state.status)).toEqual([
    'loading',
    'loading',
    'private',
    'private',
    'private',
    'incomplete',
    'incomplete',
  ]);
  expect(listeners).toHaveLength(1);
  expect(loadPersonalTimetable).not.toHaveBeenCalled();
});

it('does not restore a late legacy result after sharing is disabled', async () => {
  const emit = vi.fn();
  watchFriendAvailability('alice', 'pu', 'bob', emit);
  listeners[0].next(snapshot(undefined));
  expect(listeners[1].path).toBe('users/bob/personalTimetable/current');
  listeners[1].next(snapshot(shared));
  listeners[0].next(snapshot({ ...shared, shareWithFriends: false }));
  expect(listeners[1].stop).toHaveBeenCalled();
  listeners[1].next(snapshot(shared));
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(emit).toHaveBeenLastCalledWith({ status: 'private' });
  expect(emit).not.toHaveBeenCalledWith(expect.objectContaining({ status: 'ready' }));
});

it('does not compare timetables from different semesters', async () => {
  const emit = vi.fn();
  watchFriendAvailability('alice', 'pu', 'bob', emit);
  listeners[0].next(snapshot({ ...shared, meta: { year: '115', semester: '2' } }));
  await vi.waitFor(() => expect(emit).toHaveBeenLastCalledWith({ status: 'differentTerm' }));
});

it('never uses a cached timetable after a server timeout and cancels work on exit', () => {
  vi.useFakeTimers();
  try {
    const emit = vi.fn();
    const stop = watchFriendAvailability('alice', 'pu', 'bob', emit);
    listeners[0].next(snapshot(shared, true));
    vi.advanceTimersByTime(10000);
    expect(emit).toHaveBeenLastCalledWith({ status: 'failed' });
    stop();
    listeners[0].next(snapshot(shared));
    expect(loadPersonalTimetable).not.toHaveBeenCalled();
  } finally {
    vi.useRealTimers();
  }
});
