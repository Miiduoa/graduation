import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TronClassConnection, TronClassSnapshot } from './tronClassIntegrationTypes';
import { clearTronClassSnapshotContinuity } from './tronClassSnapshotContinuity';
import { useTodaySnapshot } from './useTodaySnapshot';

const state = vi.hoisted(() => ({
  accountId: 'account-a', context: 'context-a', revision: 'a'.repeat(32), schoolId: 'pu',
  loading: false, sessionError: '', pendingLogout: false,
  status: vi.fn(), sync: vi.fn(), refresh: vi.fn(), logout: vi.fn(), home: vi.fn(),
}));
vi.mock('./useClientHydrated', () => ({ useClientHydrated: () => true }));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock('@/components/SelectedSchoolProvider', () => ({ useOptionalSelectedSchool: () => ({
  selectedSchoolId: state.schoolId, loading: false, catalogStatus: 'ready',
}) }));
vi.mock('@/features/nuni/Session', () => ({ useNuniSession: () => ({
  session: { platformAccountId: state.accountId, context: state.context, courseworkRevision: state.revision },
  loading: state.loading, error: state.sessionError, pendingLogout: state.pendingLogout,
  refresh: state.refresh, logout: state.logout,
}), browserRequest: vi.fn() }));
vi.mock('./useSchoolTimetable', () => ({ useSchoolTimetable: () => ({ records: [], loading: false, error: '', connected: false, emptySchedule: false, phase: 'disabled', reload: vi.fn() }) }));
vi.mock('./useSchoolRole', () => ({ useSchoolRole: () => null, useAppealReviewAssignment: () => false }));
vi.mock('./nuniHomeOverview', () => ({ loadNuniHomeSections: (...args: unknown[]) => state.home(...args) }));
vi.mock('./tronClassIntegrationClient', async original => ({
  ...(await original<typeof import('./tronClassIntegrationClient')>()),
  createTronClassClient: () => ({ status: state.status, sync: state.sync }),
}));

function connection(): TronClassConnection {
  return { schoolId: 'pu', connected: true, revision: state.revision, account: 'school-a',
    userName: '學生', expiresAt: new Date(Date.now() + 60_000).toISOString() };
}
function snapshot(overrides: Partial<TronClassSnapshot> = {}): TronClassSnapshot {
  return { revision: state.revision, fetchedAt: new Date().toISOString(),
    courses: [{ id: 12, name: '資料庫', code: '', teachers: [], semester: null, courseRole: 'student',
      studentAuthorized: true, status: 'ongoing', href: 'https://tronclass.pu.edu.tw/course/12/content' }],
    homework: [{ id: 51, courseId: 12, courseName: '資料庫', title: '期末報告',
      deadline: '2099-12-12T12:00:00Z', deadlineLabel: '', submitted: false, description: '',
      href: 'https://tronclass.pu.edu.tw/course/12/learning-activity#/51' }],
    announcements: [], materials: [], errors: [], partial: false, ...overrides };
}
beforeEach(() => {
  clearTronClassSnapshotContinuity();
  state.accountId = 'account-a'; state.context = 'context-a'; state.revision = 'a'.repeat(32);
  state.schoolId = 'pu'; state.loading = false; state.sessionError = ''; state.pendingLogout = false;
  state.status.mockReset().mockImplementation(async () => connection());
  state.sync.mockReset().mockImplementation(async () => snapshot());
  state.home.mockReset().mockResolvedValue({ courses: [], tasks: [], unreadCount: 0 });
  state.refresh.mockReset();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); clearTronClassSnapshotContinuity(); });

it('automatically merges the login-bound school coursework into the same Today snapshot', async () => {
  const { result } = renderHook(useTodaySnapshot);
  await waitFor(() => expect(result.current.snapshot.tasks).toHaveLength(1));
  expect(state.status).toHaveBeenCalledTimes(1);
  expect(state.sync).toHaveBeenCalledWith(undefined, expect.any(AbortSignal), state.revision);
  expect(result.current.snapshot.tasks[0]).toMatchObject({ source: 'tronclass',
    canonicalId: 'tronclass:task:assignment:12:51', href: `/classroom/school/12?campus=pu&homework=51&revision=${'a'.repeat(32)}` });
  expect(result.current.courseDataResolved).toBe(true);
  expect(result.current.lmsUnconnected).toBe(false);
});

it('keeps unknown and partial school work unresolved alongside known nuni work', async () => {
  const data = snapshot();
  state.sync.mockResolvedValue(snapshot({ partial: true, homework: [{ ...data.homework[0], submitted: null }] }));
  state.home.mockResolvedValue({ courses: [], tasks: [{ id: '51', courseId: '12', courseName: '自建課程',
    title: '平台報告', dueAt: null, href: '/course/12#assignment-51' }], unreadCount: 0 });
  const { result } = renderHook(useTodaySnapshot);
  await waitFor(() => expect(result.current.sourceRows.tronclass?.data).toBeDefined());
  expect(result.current.snapshot.tasks.map(task => task.title)).toEqual(['平台報告']);
  expect(result.current.snapshot.syncStatus).toBe('partial');
  expect(result.current.mergedHomeData?.tasksError).toContain('繳交狀態尚未確認');
  expect(result.current.courseDataResolved).toBe(false);
});

it.each([undefined, 'unknown'] as const)('does not turn a %s school course role into personal pending work or an all-done result', async courseRole => {
  const data = snapshot();
  state.sync.mockResolvedValue(snapshot({ courses: [{ ...data.courses[0], courseRole, studentAuthorized: undefined }] }));
  const { result } = renderHook(useTodaySnapshot);
  await waitFor(() => expect(result.current.sourceRows.tronclass?.data).toBeDefined());
  expect(result.current.snapshot.tasks).toEqual([]);
  expect(result.current.snapshot.syncStatus).toBe('partial');
  expect(result.current.mergedHomeData?.tasksError).toContain('修課身分尚未確認');
  expect(result.current.mergedHomeData?.courses[0].role).toBe('unknown');
  expect(result.current.courseDataResolved).toBe(false);
  expect(result.current.lmsUnconnected).toBe(false);
});

it.each(['account', 'campus', 'loading', 'error', 'logout'] as const)(
  'removes school work synchronously at the %s boundary and rejects late results', async boundary => {
    let finish!: (value: TronClassSnapshot) => void;
    state.sync.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
    const old = snapshot();
    const { result, rerender } = renderHook(useTodaySnapshot);
    await waitFor(() => expect(state.sync).toHaveBeenCalledTimes(1));
    if (boundary === 'account') { state.accountId = 'account-b'; state.context = 'context-b';
      state.sync.mockImplementation(() => new Promise(() => {})); }
    if (boundary === 'campus') state.schoolId = 'nchu';
    if (boundary === 'loading') state.loading = true;
    if (boundary === 'error') state.sessionError = '無法確認帳號';
    if (boundary === 'logout') state.pendingLogout = true;
    rerender();
    expect(result.current.snapshot.tasks).toEqual([]);
    await act(async () => finish(old));
    expect(result.current.snapshot.tasks).toEqual([]);
    expect(result.current.sourceRows.tronclass?.data).toBeUndefined();
  },
);

it('treats an unconnected school source as empty setup instead of a failed read', async () => {
  state.status.mockResolvedValue({
    schoolId: 'pu', connected: false, revision: null, account: null, userName: null, expiresAt: null,
  });
  const { result } = renderHook(useTodaySnapshot);
  await waitFor(() => expect(result.current.sourceRows.tronclass?.requiresConnection).toBe(true));
  await waitFor(() => expect(result.current.courseDataResolved).toBe(true));
  expect(result.current.failed).toBe(false);
  expect(result.current.error).toBe('');
  expect(result.current.lmsUnconnected).toBe(true);
  expect(result.current.mergedHomeData?.courses).toEqual([]);
  expect(result.current.snapshot.tasks).toEqual([]);
});

it('retries only the school source and keeps unrelated pending work available', async () => {
  state.sync.mockRejectedValueOnce(new Error('offline'));
  const { result } = renderHook(useTodaySnapshot);
  await waitFor(() => expect(result.current.sourceRows.tronclass?.error).toBeTruthy());
  expect(result.current.courseDataResolved).toBe(false);
  act(() => result.current.retrySource('tronclass'));
  await waitFor(() => expect(result.current.snapshot.tasks).toHaveLength(1));
  expect(state.home).toHaveBeenCalledTimes(1);
  expect(state.sync).toHaveBeenCalledTimes(2);
});
