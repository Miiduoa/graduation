import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useTeacherOverview } from './useTeacherOverview';
import { loadTeacherOverview, type TeacherOverview } from './teacherOverview';
import { watchTeacherAccess } from './teacherCourse';
const auth = vi.hoisted(() => ({ user: { uid: 'alice' } as { uid: string } | null, loading: false }));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => auth }));
vi.mock('./teacherOverview', async importOriginal => ({ ...(await importOriginal<typeof import('./teacherOverview')>()), loadTeacherOverview: vi.fn() }));
vi.mock('./teacherCourse', () => ({ watchTeacherAccess: vi.fn(), TeacherCourseError: class extends Error {} }));
const data: TeacherOverview = { partial: false, courses: [{ id: 'course-a', name: '資料庫管理', description: '', role: 'instructor',
  canStartAttendance: true, partial: false, assignments: [{ id: 'work-a', title: '期末作業', dueAt: null, pending: 3, partial: false }], sessions: [] }] };
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
beforeEach(() => {
  vi.clearAllMocks(); auth.user = { uid: 'alice' }; auth.loading = false;
  vi.mocked(loadTeacherOverview).mockReset(); vi.mocked(watchTeacherAccess).mockReset();
  vi.mocked(loadTeacherOverview).mockResolvedValue(data); vi.mocked(watchTeacherAccess).mockReturnValue(vi.fn());
});
it('subscribes to the exact fresh role and clears private totals immediately on role changes', async () => {
  const { result } = renderHook(() => useTeacherOverview('pu'));
  await waitFor(() => expect(result.current.state?.status).toBe('ready'));
  expect(watchTeacherAccess).toHaveBeenCalledWith({ uid: 'alice', schoolId: 'pu', courseId: 'course-a' }, expect.any(Function), 'instructor');
  const guard = vi.mocked(loadTeacherOverview).mock.calls[0][1]!;
  act(() => vi.mocked(watchTeacherAccess).mock.calls[0][1]());
  expect(result.current.state?.status).toBe('error'); expect(result.current.state?.data).toBeUndefined(); expect(guard()).toBe(false);
});
it.each(['account', 'school', 'loading', 'disabled'] as const)('masks old data in the render that changes %s', async change => {
  const { result, rerender } = renderHook(({ school, enabled }) => useTeacherOverview(school, enabled),
    { initialProps: { school: 'pu', enabled: true } });
  await waitFor(() => expect(result.current.state?.status).toBe('ready'));
  vi.mocked(loadTeacherOverview).mockReturnValueOnce(new Promise(() => {}));
  if (change === 'account') auth.user = { uid: 'bob' };
  if (change === 'loading') auth.loading = true;
  rerender({ school: change === 'school' ? 'nthu' : 'pu', enabled: change !== 'disabled' });
  expect(result.current.state?.data).toBeUndefined();
  expect(vi.mocked(watchTeacherAccess).mock.results[0].value).toHaveBeenCalledTimes(1);
});
it('rejects A → B → A late responses and old permission callbacks using a monotonic epoch', async () => {
  const old = deferred<TeacherOverview>(); vi.mocked(loadTeacherOverview).mockReturnValueOnce(old.promise);
  const { result, rerender } = renderHook(({ school }) => useTeacherOverview(school), { initialProps: { school: 'pu' } });
  const oldGuard = vi.mocked(loadTeacherOverview).mock.calls[0][1]!;
  rerender({ school: 'nthu' });
  await waitFor(() => expect(result.current.state?.status).toBe('ready'));
  const oldCallback = vi.mocked(watchTeacherAccess).mock.calls[0][1];
  const next = deferred<TeacherOverview>(); vi.mocked(loadTeacherOverview).mockReturnValueOnce(next.promise);
  rerender({ school: 'pu' });
  expect(result.current.state?.data).toBeUndefined(); expect(oldGuard()).toBe(false);
  await act(async () => old.resolve({ courses: [], partial: false }));
  expect(result.current.state?.data).toBeUndefined();
  await act(async () => next.resolve(data));
  act(() => oldCallback()); expect(result.current.state?.data).toEqual(data);
});
it('does not publish a snapshot when permission invalidates synchronously during watcher setup', async () => {
  vi.mocked(watchTeacherAccess).mockImplementationOnce((_scope, invalidate) => { invalidate(); return vi.fn(); });
  const { result } = renderHook(() => useTeacherOverview('pu'));
  await waitFor(() => expect(result.current.state?.status).toBe('error'));
  expect(result.current.state?.data).toBeUndefined();
});
it('refresh clears existing data and retries with new authorization', async () => {
  const { result } = renderHook(() => useTeacherOverview('pu'));
  await waitFor(() => expect(result.current.state?.status).toBe('ready'));
  const next = deferred<TeacherOverview>(); vi.mocked(loadTeacherOverview).mockReturnValueOnce(next.promise);
  act(() => result.current.refresh());
  expect(result.current.state?.data).toBeUndefined();
  await act(async () => next.resolve(data));
  expect(result.current.state?.status).toBe('ready'); expect(loadTeacherOverview).toHaveBeenCalledTimes(2);
});
it.each(['', 'cw_platform', 'bad/user'])('blocks invalid platform identity %s before any reader or watcher', uid => {
  auth.user = { uid };
  const { result } = renderHook(() => useTeacherOverview('pu'));
  expect(result.current.state).toBeNull(); expect(loadTeacherOverview).not.toHaveBeenCalled(); expect(watchTeacherAccess).not.toHaveBeenCalled();
});
