import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useSchoolTimetable } from './useSchoolTimetable';
import { clearPuTimetableSnapshots } from './puTimetableSnapshot';
import { clearTronClassTimetableSnapshots } from './tronClassTimetableSnapshot';
import { clearTronClassSnapshotContinuity } from './tronClassSnapshotContinuity';
import type { PuTimetableConnection, PuTimetableSnapshot } from './puTimetable';
import type { TronClassConnection, TronClassCourseIndex } from './tronClassIntegrationTypes';

const state = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>,
  nuni: {} as Record<string, unknown>,
  pu: { status: vi.fn(), read: vi.fn(), connect: vi.fn() },
  tronclass: { status: vi.fn(), courses: vi.fn() },
}));
vi.mock('@/components/AuthGuard', () => ({ useOptionalAuth: () => state.auth }));
vi.mock('@/features/nuni/Session', () => ({ useOptionalNuniSession: () => state.nuni }));
vi.mock('@/components/TronClassConnectProvider', () => ({ useTronClassConnectEnabled: () => true }));
vi.mock('./puTimetableClient', async original => ({
  ...(await original<typeof import('./puTimetableClient')>()), createPuTimetableClient: vi.fn(() => state.pu),
}));
vi.mock('./tronClassIntegrationClient', async original => ({
  ...(await original<typeof import('./tronClassIntegrationClient')>()), createTronClassClient: vi.fn(() => state.tronclass),
}));

const NOW = Date.parse('2026-12-14T03:00:00.000Z');
const TRONCLASS_REVISION = 'a'.repeat(32);
const ECAMPUS_REVISION = 'b'.repeat(32);
const EXPIRES_AT = new Date(NOW + 86_400_000).toISOString();
const user = {
  uid: 'pu-410000001', metadata: { lastSignInTime: new Date(NOW).toUTCString() },
  getIdToken: async () => 'synthetic-token',
};
const platformSession = { platformAccountId: 'pa_student', context: 'a'.repeat(43), courseworkRevision: TRONCLASS_REVISION };
const puConnection: PuTimetableConnection = {
  kind: 'pu-timetable-connection', ownerUid: user.uid, schoolId: 'pu', connected: true,
  revision: ECAMPUS_REVISION, expiresAt: EXPIRES_AT,
};
const tronclassConnection: TronClassConnection = {
  schoolId: 'pu', connected: true, revision: TRONCLASS_REVISION,
  account: 'synthetic-student', userName: '測試學生', expiresAt: EXPIRES_AT,
};
function puSnapshot(): PuTimetableSnapshot {
  return {
    kind: 'pu-timetable', ownerUid: user.uid, schoolId: 'pu', revision: ECAMPUS_REVISION,
    fetchedAt: new Date(NOW).toISOString(), expiresAt: EXPIRES_AT, semester: '1151', partial: false,
    courses: [
      { code: 'DB101', name: '資料庫', meetings: [
        { dayOfWeek: 2, startPeriod: 3, endPeriod: 4, startTime: '10:10', endTime: '12:00', location: 'PH303' },
      ] },
      { code: 'MG102', name: '管理學', meetings: [
        { dayOfWeek: 3, startPeriod: 3, endPeriod: 4, startTime: '10:10', endTime: '12:00', location: 'PH305' },
      ] },
    ],
  };
}
function tronclassIndex(): TronClassCourseIndex {
  return {
    kind: 'course-index', revision: TRONCLASS_REVISION, fetchedAt: new Date(NOW).toISOString(), errors: [], partial: false,
    courses: [
      {
        id: 12, name: '資料庫', code: 'DB101', semester: '1151', teachers: [], status: 'ongoing',
        courseRole: 'student', studentAuthorized: true, href: 'https://tronclass.pu.edu.tw/course/12/content',
        schedule: '星期二 10:10–12:00（PH303）',
      },
      {
        id: 14, name: '管理學', code: 'MG102', semester: '1151', teachers: [], status: 'ongoing',
        courseRole: 'student', studentAuthorized: true, href: 'https://tronclass.pu.edu.tw/course/14/content',
        datedMeetings: [{ date: '2026-12-16', startTime: '10:10', endTime: '12:00', location: 'PH305' }],
        scheduleWindow: { startDate: '2026-12-14', endDate: '2026-12-27' },
      },
    ],
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] });
  clearPuTimetableSnapshots();
  clearTronClassTimetableSnapshots();
  clearTronClassSnapshotContinuity();
  state.auth = { user, loading: false, error: null };
  state.nuni = { session: platformSession, loading: false, error: '', pendingLogout: false };
  state.pu.status.mockReset().mockResolvedValue(puConnection);
  state.pu.read.mockReset().mockResolvedValue(puSnapshot());
  state.pu.connect.mockReset();
  state.tronclass.status.mockReset().mockResolvedValue(tronclassConnection);
  state.tronclass.courses.mockReset().mockResolvedValue(tronclassIndex());
});
afterEach(() => {
  cleanup();
  clearPuTimetableSnapshots();
  clearTronClassTimetableSnapshots();
  clearTronClassSnapshotContinuity();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it('replaces TronClass weekly and dated rows with the completed E campus schedule without doubling lessons', async () => {
  const pending = deferred<PuTimetableSnapshot>();
  state.pu.read.mockReturnValueOnce(pending.promise);
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.records).toHaveLength(2));
  expect(hook.result.current.source).toBe('tronclass');
  expect(hook.result.current.records.some(row => row.date === '2026-12-16')).toBe(true);
  expect(hook.result.current.records.some(row => !row.date)).toBe(true);

  await act(async () => { pending.resolve(puSnapshot()); });
  await waitFor(() => expect(hook.result.current.source).toBe('pu-ecampus'));
  expect(hook.result.current.records).toHaveLength(2);
  expect(hook.result.current.records.map(row => row.title)).toEqual(['資料庫', '管理學']);
  expect(hook.result.current.records.every(row => row.id.startsWith('auto-pu-ecampus-'))).toBe(true);
  expect(hook.result.current.records.every(row => row.date === undefined)).toBe(true);
  expect(hook.result.current.revision).toBe(ECAMPUS_REVISION);
  expect(hook.result.current.window).toBeUndefined();
  expect(state.pu.read).toHaveBeenCalledTimes(1);
  expect(state.tronclass.courses).toHaveBeenCalledTimes(1);
});

it('refreshes only E campus when its completed timetable is the displayed source', async () => {
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.source).toBe('pu-ecampus'));
  await waitFor(() => expect(state.tronclass.courses).toHaveBeenCalledTimes(1));
  const tronclassStatusCalls = state.tronclass.status.mock.calls.length;
  await act(async () => { await hook.result.current.reload(); });
  expect(state.pu.read).toHaveBeenCalledTimes(2);
  expect(state.tronclass.courses).toHaveBeenCalledTimes(1);
  expect(state.tronclass.status).toHaveBeenCalledTimes(tronclassStatusCalls);
  expect(state.pu.connect).not.toHaveBeenCalled();
  expect(hook.result.current.records).toHaveLength(2);
});

it('keeps a complete E campus enrollment update to its authoritative source', async () => {
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.source).toBe('pu-ecampus'));
  await waitFor(() => expect(state.tronclass.courses).toHaveBeenCalledTimes(1));
  await act(async () => { await hook.result.current.reload({ includeTronClass: true }); });
  expect(state.pu.read).toHaveBeenCalledTimes(2);
  expect(state.tronclass.courses).toHaveBeenCalledTimes(1);
});

it.each([false, true])('refreshes credits from both sources for a partial enrollment even with an empty TronClass meeting list (empty courses: %s)', async emptyCourses => {
  state.pu.read.mockResolvedValue({ ...puSnapshot(), partial: true });
  const index = tronclassIndex();
  index.courses = emptyCourses ? [] : [{ ...index.courses[0], id: 23, code: 'AS101', name: '非同步課程', credit: 2,
    href: 'https://tronclass.pu.edu.tw/course/23/content', schedule: '', datedMeetings: [] }];
  state.tronclass.courses.mockResolvedValue(index);
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.ecampus.view.phase).toBe('ready'));
  await waitFor(() => expect(hook.result.current.view.phase).toBe('ready'));
  expect(hook.result.current.records.every(row => row.id.startsWith('auto-pu-ecampus-'))).toBe(true);
  await act(async () => { await hook.result.current.reload({ includeTronClass: true }); });
  expect(state.pu.read).toHaveBeenCalledTimes(2);
  expect(state.tronclass.courses).toHaveBeenCalledTimes(2);
  expect(state.pu.connect).not.toHaveBeenCalled();
});

it('keeps the verified TronClass timetable when E campus has no connection', async () => {
  state.pu.status.mockResolvedValue({ ...puConnection, connected: false, revision: null, expiresAt: null });
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.records).toHaveLength(2));
  expect(hook.result.current.source).toBe('tronclass');
  expect(hook.result.current.records.every(row => row.id.startsWith('auto-tronclass-'))).toBe(true);
  expect(hook.result.current.ecampus.connected).toBe(false);
  expect(state.pu.read).not.toHaveBeenCalled();
  expect(state.pu.connect).not.toHaveBeenCalled();
});

it('honors a verified empty E campus schedule instead of reviving older TronClass lessons', async () => {
  state.pu.read.mockResolvedValue({ ...puSnapshot(), courses: [] });
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.source).toBe('pu-ecampus'));
  await waitFor(() => expect(state.tronclass.courses).toHaveBeenCalledTimes(1));
  expect(hook.result.current.records).toEqual([]);
  expect(hook.result.current.emptySchedule).toBe(true);
  expect(hook.result.current.connected).toBe(true);
});

it('does not let a complete empty earlier E campus semester remove current TronClass meetings', async () => {
  state.pu.read.mockResolvedValue({ ...puSnapshot(), semester: '1142', courses: [] });
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.ecampus.view.phase).toBe('ready'));
  await waitFor(() => expect(hook.result.current.view.phase).toBe('ready'));
  expect(hook.result.current.records).toHaveLength(2);
  expect(hook.result.current.records.every(row => row.id.startsWith('auto-tronclass-'))).toBe(true);
  expect(hook.result.current.records.some(row => row.date === '2026-12-16')).toBe(true);
  expect(hook.result.current.emptySchedule).toBe(false);
  expect(hook.result.current.ecampus.view.snapshot?.semester).toBe('1142');
  await act(async () => { await hook.result.current.reload(); });
  expect(state.pu.read).toHaveBeenCalledTimes(2);
  expect(state.tronclass.courses).toHaveBeenCalledTimes(2);
});

it.each(['1142', '1152'])('keeps E campus semester %s saved without projecting its recurring classes into today', async semester => {
  state.pu.read.mockResolvedValue({ ...puSnapshot(), semester });
  const index = tronclassIndex();
  index.courses[0].schedule = '';
  state.tronclass.courses.mockResolvedValue(index);
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.ecampus.view.phase).toBe('ready'));
  await waitFor(() => expect(hook.result.current.view.phase).toBe('ready'));
  expect(hook.result.current.records).toHaveLength(2);
  expect(hook.result.current.records.every(row => row.id.startsWith('auto-tronclass-'))).toBe(true);
  expect(hook.result.current.records.every(row => row.academicYear === '115' && row.semester === '1')).toBe(true);
  expect(hook.result.current.records.find(row => row.title === '資料庫')?.startTime).toBeUndefined();
  expect(hook.result.current.ecampus.records).toHaveLength(2);
  expect(hook.result.current.ecampus.view.snapshot?.semester).toBe(semester);
});

it.each(['1142', null])('does not treat a saved or guessed TronClass semester %s as a current timetable', async semester => {
  state.pu.read.mockResolvedValue({ ...puSnapshot(), semester: '1142' });
  const index = tronclassIndex();
  index.courses = index.courses.map(course => ({ ...course, semester }));
  state.tronclass.courses.mockResolvedValue(index);
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.ecampus.view.phase).toBe('ready'));
  await waitFor(() => expect(hook.result.current.view.phase).toBe('ready'));
  expect(hook.result.current.records).toEqual([]);
  expect(hook.result.current.emptySchedule).toBe(false);
  expect(hook.result.current.error).toContain('本學期');
  expect(hook.result.current.ecampus.records).toHaveLength(2);
});

it('does not confirm an empty timetable when E campus is partial even if the TronClass date window is empty', async () => {
  state.pu.read.mockResolvedValue({ ...puSnapshot(), partial: true, courses: [] });
  const index = tronclassIndex();
  index.courses = index.courses.map(course => ({ ...course, datedMeetings: [],
    scheduleWindow: { startDate: '2026-12-14', endDate: '2026-12-27' } }));
  state.tronclass.courses.mockResolvedValue(index);
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.ecampus.view.phase).toBe('ready'));
  await waitFor(() => expect(hook.result.current.view.phase).toBe('ready'));
  expect(hook.result.current.records).toEqual([]);
  expect(hook.result.current.emptySchedule).toBe(false);
  expect(hook.result.current.error).toContain('部分');
});

it('keeps an available partial E campus timetable ready and updatable while TronClass is disconnected', async () => {
  state.pu.read.mockResolvedValue({ ...puSnapshot(), partial: true });
  state.tronclass.status.mockResolvedValue({ ...tronclassConnection, connected: false, revision: null, expiresAt: null });
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.ecampus.view.phase).toBe('ready'));
  await waitFor(() => expect(hook.result.current.view.phase).toBe('disconnected'));
  expect(hook.result.current.records).toHaveLength(2);
  expect(hook.result.current.source).toBe('pu-ecampus');
  expect(hook.result.current.phase).toBe('ready');
  expect(hook.result.current.connected).toBe(true);
  expect(hook.result.current.emptySchedule).toBe(false);
  expect(hook.result.current.error).toContain('部分');
  const statusCalls = state.tronclass.status.mock.calls.length;
  await act(async () => { await hook.result.current.reload(); });
  expect(state.pu.read).toHaveBeenCalledTimes(2);
  expect(state.tronclass.courses).not.toHaveBeenCalled();
  expect(state.tronclass.status).toHaveBeenCalledTimes(statusCalls);
});


it('keeps confirmed TronClass meetings when the first E campus result is partial and empty', async () => {
  state.pu.read.mockResolvedValue({ ...puSnapshot(), partial: true, courses: [] });
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.records.some(row => row.date === '2026-12-16')).toBe(true));
  expect(hook.result.current.source).toBe('pu-ecampus');
  expect(hook.result.current.emptySchedule).toBe(false);
  expect(hook.result.current.records).toHaveLength(2);
  expect(hook.result.current.records.every(row => row.id.startsWith('auto-tronclass-'))).toBe(true);
  expect(hook.result.current.error).toContain('部分');
  expect(state.pu.read).toHaveBeenCalledTimes(1);
  expect(state.tronclass.courses).toHaveBeenCalledTimes(1);
});

it('merges a partial E campus result with dated TronClass meetings and drops the same course twice', async () => {
  state.pu.read.mockResolvedValue({
    ...puSnapshot(),
    partial: true,
    courses: [puSnapshot().courses[0]],
  });
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.records.some(row => row.id.startsWith('auto-pu-ecampus-'))).toBe(true));
  expect(hook.result.current.source).toBe('pu-ecampus');
  expect(hook.result.current.records.filter(row => row.courseCode === 'DB101')).toHaveLength(1);
  expect(hook.result.current.records.some(row => row.date === '2026-12-16' && row.courseCode === 'MG102')).toBe(true);
  expect(hook.result.current.error).toContain('部分');
});

it('does not let an unknown-semester E campus snapshot replace dated TronClass meetings', async () => {
  state.pu.read.mockResolvedValue({ ...puSnapshot(), semester: null });
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.records.some(row => row.date === '2026-12-16')).toBe(true));
  expect(hook.result.current.source).toBe('pu-ecampus');
  expect(hook.result.current.records.some(row => row.id.startsWith('auto-pu-ecampus-'))).toBe(true);
  expect(hook.result.current.emptySchedule).toBe(false);
});

it('replaces TronClass rows after a later complete current-semester E campus result', async () => {
  state.pu.read.mockResolvedValueOnce({ ...puSnapshot(), partial: true, courses: [] });
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.source).toBe('pu-ecampus'));
  expect(hook.result.current.records.some(row => row.date === '2026-12-16')).toBe(true);
  state.pu.read.mockResolvedValueOnce(puSnapshot());
  await act(async () => { await hook.result.current.reload(); });
  await waitFor(() => expect(hook.result.current.source).toBe('pu-ecampus'));
  expect(hook.result.current.records).toHaveLength(2);
  expect(hook.result.current.records.every(row => row.id.startsWith('auto-pu-ecampus-'))).toBe(true);
  expect(hook.result.current.records.every(row => row.date === undefined)).toBe(true);
});

it('supplements an unresolved E campus course without hiding its confirmed TronClass date', async () => {
  const partial = puSnapshot();
  partial.partial = true;
  partial.courses[1].meetings = [];
  state.pu.read.mockResolvedValue(partial);
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.source).toBe('pu-ecampus'));
  await waitFor(() => expect(hook.result.current.records).toHaveLength(3));
  expect(hook.result.current.records.filter(row => row.title === '資料庫')).toHaveLength(1);
  expect(hook.result.current.records.find(row => row.title === '資料庫')?.id).toMatch(/^auto-pu-ecampus-/);
  expect(hook.result.current.records.find(row => row.title === '管理學' && row.startTime)).toMatchObject({
    date: '2026-12-16', dayOfWeek: 3, startTime: '10:10', endTime: '12:00',
  });
  expect(hook.result.current.records.some(row => row.title === '管理學' && !row.startTime)).toBe(true);
  expect(hook.result.current.emptySchedule).toBe(false);
  expect(hook.result.current.error).toContain('部分課程');
});

it('deduplicates the same course and time across weekly E campus and dated TronClass rows', async () => {
  state.pu.read.mockResolvedValue({ ...puSnapshot(), partial: true });
  const index = tronclassIndex();
  index.courses[0].teachers = ['測試教師'];
  index.courses[1].datedMeetings!.push(
    { date: '2026-12-23', startTime: '10:10', endTime: '12:00', location: '舊教室' },
    { date: '2026-12-17', startTime: '10:10', endTime: '12:00', location: 'PH305' },
  );
  state.tronclass.courses.mockResolvedValue(index);
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.source).toBe('pu-ecampus'));
  await waitFor(() => expect(hook.result.current.records).toHaveLength(3));
  expect(hook.result.current.records.filter(row => row.id.startsWith('auto-pu-ecampus-'))).toHaveLength(2);
  expect(hook.result.current.records.filter(row => row.id.startsWith('auto-tronclass-'))).toEqual([
    expect.objectContaining({ title: '管理學', date: '2026-12-17', dayOfWeek: 4 }),
  ]);
});

it('does not combine another or guessed semester into a known E campus semester', async () => {
  state.pu.read.mockResolvedValue({ ...puSnapshot(), partial: true, courses: [] });
  const index = tronclassIndex();
  index.courses.push(
    { ...index.courses[0], id: 15, name: '下學期課程', code: 'NEXT', semester: '1152',
      href: 'https://tronclass.pu.edu.tw/course/15/content' },
    { ...index.courses[0], id: 16, name: '未提供學期', code: 'UNKNOWN', semester: null,
      href: 'https://tronclass.pu.edu.tw/course/16/content' },
    { ...index.courses[0], id: 17, name: '未提供時間', code: 'NO-TIME', schedule: '',
      href: 'https://tronclass.pu.edu.tw/course/17/content' },
  );
  state.tronclass.courses.mockResolvedValue(index);
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.source).toBe('pu-ecampus'));
  await waitFor(() => expect(hook.result.current.records).toHaveLength(2));
  expect(hook.result.current.records.map(row => row.title)).toEqual(['資料庫', '管理學']);
  expect(hook.result.current.records.every(row => row.academicYear === '115' && row.semester === '1')).toBe(true);
});

it('preserves unknown E campus terms and keeps confirmed TronClass terms separate', async () => {
  state.pu.read.mockResolvedValue({ ...puSnapshot(), semester: null, partial: true });
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.source).toBe('pu-ecampus'));
  await waitFor(() => expect(hook.result.current.records).toHaveLength(4));
  const ecampus = hook.result.current.records.filter(row => row.id.startsWith('auto-pu-ecampus-'));
  const tronclass = hook.result.current.records.filter(row => row.id.startsWith('auto-tronclass-'));
  expect(ecampus).toHaveLength(2);
  expect(ecampus.every(row => row.academicYear === '' && row.semester === '')).toBe(true);
  expect(tronclass).toHaveLength(2);
  expect(tronclass.every(row => row.academicYear === '115' && row.semester === '1')).toBe(true);
  expect(hook.result.current.emptySchedule).toBe(false);
  expect(hook.result.current.error).toContain('學年度與學期');
});

it('keeps distinct course codes and uses the title only when a course code is absent', async () => {
  state.pu.read.mockResolvedValue({ ...puSnapshot(), partial: true });
  const index = tronclassIndex();
  index.courses[0].code = 'OTHER-DB';
  index.courses[1].code = '';
  state.tronclass.courses.mockResolvedValue(index);
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.source).toBe('pu-ecampus'));
  await waitFor(() => expect(hook.result.current.records).toHaveLength(3));
  expect(hook.result.current.records.filter(row => row.title === '資料庫')).toHaveLength(2);
  expect(hook.result.current.records.filter(row => row.title === '管理學')).toHaveLength(1);
});

it('uses the older contributing source time until a complete E campus update replaces the fallback', async () => {
  const earlier = new Date(NOW - 60_000).toISOString();
  state.tronclass.courses.mockResolvedValue({ ...tronclassIndex(), fetchedAt: earlier });
  state.pu.read.mockResolvedValueOnce({ ...puSnapshot(), partial: true, courses: [] })
    .mockResolvedValueOnce(puSnapshot())
    .mockResolvedValueOnce({ ...puSnapshot(), courses: [] });
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.source).toBe('pu-ecampus'));
  await waitFor(() => expect(hook.result.current.records).toHaveLength(2));
  expect(hook.result.current.fetchedAt).toBe(earlier);
  const statusCalls = state.tronclass.status.mock.calls.length;
  await act(async () => { await hook.result.current.reload(); });
  expect(hook.result.current.records).toHaveLength(2);
  expect(hook.result.current.records.every(row => row.id.startsWith('auto-pu-ecampus-'))).toBe(true);
  expect(hook.result.current.fetchedAt).toBe(new Date(NOW).toISOString());
  expect(hook.result.current.error).toBe('');
  await act(async () => { await hook.result.current.reload(); });
  expect(hook.result.current.records).toEqual([]);
  expect(hook.result.current.emptySchedule).toBe(true);
  expect(state.pu.read).toHaveBeenCalledTimes(3);
  expect(state.tronclass.courses).toHaveBeenCalledTimes(2);
  expect(state.tronclass.status).toHaveBeenCalledTimes(statusCalls + 1);
});

it('refreshes each contributing source once on manual update and waits for the later date window', async () => {
  const laterTime = NOW + 14 * 86_400_000;
  const expiresAt = new Date(NOW + 30 * 86_400_000).toISOString();
  state.pu.status.mockResolvedValue({ ...puConnection, expiresAt });
  state.tronclass.status.mockResolvedValue({ ...tronclassConnection, expiresAt });
  state.pu.read.mockResolvedValueOnce({ ...puSnapshot(), expiresAt, partial: true, courses: [] })
    .mockResolvedValueOnce({ ...puSnapshot(), expiresAt, fetchedAt: new Date(laterTime).toISOString(), partial: true, courses: [] });
  const pending = deferred<TronClassCourseIndex>();
  state.tronclass.courses.mockResolvedValueOnce(tronclassIndex()).mockReturnValueOnce(pending.promise);
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.source).toBe('pu-ecampus'));
  await waitFor(() => expect(hook.result.current.records).toHaveLength(2));
  expect(state.pu.read).toHaveBeenCalledTimes(1);
  expect(state.tronclass.courses).toHaveBeenCalledTimes(1);

  vi.setSystemTime(laterTime);
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(state.pu.read).toHaveBeenCalledTimes(1);
  expect(state.tronclass.courses).toHaveBeenCalledTimes(1);
  let refreshed!: Promise<void>;
  await act(async () => { refreshed = hook.result.current.reload(); });
  await waitFor(() => expect(state.pu.read).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(state.tronclass.courses).toHaveBeenCalledTimes(2));
  expect(hook.result.current.ecampus.updating).toBe(false);
  expect(hook.result.current.updating).toBe(true);
  const later = tronclassIndex();
  later.fetchedAt = new Date(laterTime).toISOString();
  later.courses[1].datedMeetings = [{ date: '2026-12-30', startTime: '10:10', endTime: '12:00', location: 'PH305' }];
  later.courses[1].scheduleWindow = { startDate: '2026-12-28', endDate: '2027-01-10' };
  await act(async () => { pending.resolve(later); await refreshed; });
  expect(hook.result.current.records.find(row => row.title === '管理學')?.date).toBe('2026-12-30');
  expect(hook.result.current.records.some(row => row.date === '2026-12-16')).toBe(false);
  expect(hook.result.current.updating).toBe(false);
  expect(hook.result.current.emptySchedule).toBe(false);
  expect(state.pu.read).toHaveBeenCalledTimes(2);
  expect(state.tronclass.courses).toHaveBeenCalledTimes(2);
});

it('refreshes only E campus when its partial result already supplies every displayed meeting', async () => {
  state.pu.read.mockResolvedValue({ ...puSnapshot(), partial: true });
  state.tronclass.courses.mockResolvedValue({ ...tronclassIndex(), fetchedAt: new Date(NOW - 60_000).toISOString() });
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.source).toBe('pu-ecampus'));
  await waitFor(() => expect(state.tronclass.courses).toHaveBeenCalledTimes(1));
  expect(hook.result.current.records.every(row => row.id.startsWith('auto-pu-ecampus-'))).toBe(true);
  expect(hook.result.current.fetchedAt).toBe(new Date(NOW).toISOString());
  const statusCalls = state.tronclass.status.mock.calls.length;
  await act(async () => { await hook.result.current.reload(); });
  expect(state.pu.read).toHaveBeenCalledTimes(2);
  expect(state.tronclass.courses).toHaveBeenCalledTimes(1);
  expect(state.tronclass.status).toHaveBeenCalledTimes(statusCalls);
});

it('shares the partial projection across consumers and remounts without another school read', async () => {
  state.pu.read.mockResolvedValue({ ...puSnapshot(), partial: true, courses: [] });
  const first = renderHook(() => useSchoolTimetable('pu'));
  const second = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(first.result.current.source).toBe('pu-ecampus'));
  await waitFor(() => expect(second.result.current.records).toHaveLength(2));
  first.unmount();
  second.unmount();
  const remount = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(remount.result.current.records).toHaveLength(2));
  expect(remount.result.current.error).toContain('部分課程');
  expect(state.pu.read).toHaveBeenCalledTimes(1);
  expect(state.tronclass.courses).toHaveBeenCalledTimes(1);
});

it('does not carry either source into another account while its new school connection loads', async () => {
  state.pu.read.mockResolvedValue({ ...puSnapshot(), partial: true, courses: [] });
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.source).toBe('pu-ecampus'));
  await waitFor(() => expect(hook.result.current.records).toHaveLength(2));
  const nextUser = { ...user, uid: 'pu-410000002' };
  const nextRevision = 'd'.repeat(32);
  const pending = deferred<PuTimetableSnapshot>();
  state.auth = { user: nextUser, loading: false, error: null };
  state.nuni = { session: { ...platformSession, platformAccountId: 'pa_other', context: 'c'.repeat(43) },
    loading: false, error: '', pendingLogout: false };
  state.pu.status.mockResolvedValue({ ...puConnection, ownerUid: nextUser.uid, revision: nextRevision });
  state.pu.read.mockReturnValueOnce(pending.promise);
  state.tronclass.status.mockResolvedValue({ ...tronclassConnection, connected: false, revision: null, expiresAt: null });
  hook.rerender();
  expect(hook.result.current.records).toEqual([]);
  await waitFor(() => expect(state.pu.read).toHaveBeenCalledTimes(2));
  expect(hook.result.current.records).toEqual([]);
  await act(async () => { pending.resolve({ ...puSnapshot(), ownerUid: nextUser.uid, revision: nextRevision,
    courses: [{ code: 'NEW', name: '新帳號課程', meetings: puSnapshot().courses[0].meetings }] }); });
  await waitFor(() => expect(hook.result.current.records.map(row => row.title)).toEqual(['新帳號課程']));
  expect(state.tronclass.courses).toHaveBeenCalledTimes(1);
});

it.each(['guest', 'unsupported-school', 'paused'])('leaves both sources disabled for %s', async reason => {
  if (reason === 'guest') {
    state.auth = { user: null, loading: false, error: null };
    state.nuni = { session: null, loading: false, error: '', pendingLogout: false };
  }
  const hook = renderHook(() => useSchoolTimetable(reason === 'unsupported-school' ? 'nthu' : 'pu', reason === 'paused'));
  await act(async () => {});
  expect(hook.result.current.phase).toBe('disabled');
  expect(hook.result.current.ecampus.view.phase).toBe('disabled');
  expect(hook.result.current.records).toEqual([]);
  await act(async () => { await hook.result.current.reload(); });
  expect(state.pu.status).not.toHaveBeenCalled();
  expect(state.pu.read).not.toHaveBeenCalled();
  expect(state.pu.connect).not.toHaveBeenCalled();
  expect(state.tronclass.status).not.toHaveBeenCalled();
  expect(state.tronclass.courses).not.toHaveBeenCalled();
});
