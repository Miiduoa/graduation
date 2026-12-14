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

it('keeps confirmed TronClass meetings when the first E campus result is partial and empty', async () => {
  state.pu.read.mockResolvedValue({ ...puSnapshot(), partial: true, courses: [] });
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.records.some(row => row.date === '2026-12-16')).toBe(true));
  expect(hook.result.current.source).toBe('tronclass');
  expect(hook.result.current.emptySchedule).toBe(false);
  expect(hook.result.current.records.some(row => row.id.startsWith('auto-tronclass-'))).toBe(true);
  expect(hook.result.current.error).toContain('部分');
});

it('merges a partial E campus result with dated TronClass meetings and drops the same course twice', async () => {
  state.pu.read.mockResolvedValue({
    ...puSnapshot(),
    partial: true,
    courses: [puSnapshot().courses[0]],
  });
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.records.some(row => row.id.startsWith('auto-pu-ecampus-'))).toBe(true));
  expect(hook.result.current.source).toBe('tronclass');
  expect(hook.result.current.records.filter(row => row.courseCode === 'DB101')).toHaveLength(1);
  expect(hook.result.current.records.some(row => row.date === '2026-12-16' && row.courseCode === 'MG102')).toBe(true);
  expect(hook.result.current.error).toContain('部分');
});

it('does not let an unknown-semester E campus snapshot replace dated TronClass meetings', async () => {
  state.pu.read.mockResolvedValue({ ...puSnapshot(), semester: null });
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.records.some(row => row.date === '2026-12-16')).toBe(true));
  expect(hook.result.current.source).toBe('tronclass');
  expect(hook.result.current.records.some(row => row.id.startsWith('auto-pu-ecampus-'))).toBe(true);
  expect(hook.result.current.emptySchedule).toBe(false);
});

it('replaces TronClass rows after a later complete current-semester E campus result', async () => {
  state.pu.read.mockResolvedValueOnce({ ...puSnapshot(), partial: true, courses: [] });
  const hook = renderHook(() => useSchoolTimetable('pu'));
  await waitFor(() => expect(hook.result.current.source).toBe('tronclass'));
  expect(hook.result.current.records.some(row => row.date === '2026-12-16')).toBe(true);
  state.pu.read.mockResolvedValueOnce(puSnapshot());
  await act(async () => { await hook.result.current.reload(); });
  await waitFor(() => expect(hook.result.current.source).toBe('pu-ecampus'));
  expect(hook.result.current.records).toHaveLength(2);
  expect(hook.result.current.records.every(row => row.id.startsWith('auto-pu-ecampus-'))).toBe(true);
  expect(hook.result.current.records.every(row => row.date === undefined)).toBe(true);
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
