import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { CourseList } from './CourseList';
import { readCourseList } from './courseListData';
import TeacherCoursePage from './page';

const scope = { uid: 'teacher', schoolId: 'pu', courseId: 'db' };
const course = { id: 'db', role: 'instructor', name: '資料庫' };
const state = vi.hoisted(() => ({
  uid: 'teacher', schoolId: 'pu', ready: true, authorize: vi.fn(), read: vi.fn(),
  directory: vi.fn(), stop: vi.fn(), invalidate: () => {}, path: '/teacher/course/db',
  submissions: vi.fn(), search: '', course: vi.fn(),
}));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => ({ user: { uid: state.uid } }) }));
vi.mock('@/components/SiteShell', () => ({ SiteShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));
vi.mock('@/components/SchoolAccountRequired', () => ({ SchoolAccountRequired: () => <p>請登入</p> }));
vi.mock('@/components/SchoolScopePlaceholder', () => ({ SchoolScopePlaceholder: () => <p>請選校</p> }));
vi.mock('@/components/PrivateAttachment', () => ({ PrivateAttachment: () => null }));
vi.mock('@/lib/firebase', () => ({ getDb: () => ({}) }));
vi.mock('@/lib/community/firestore', () => ({ fetchSchoolDirectoryProfiles: state.directory }));
vi.mock('@/lib/useBrowsingSchoolPageContext', () => ({
  useBrowsingSchoolPageContext: () => ({ ready: state.ready, schoolId: state.schoolId, schoolSearch: '?campus=' + state.schoolId }),
}));
vi.mock('@/lib/teacherCourse', () => ({
  TeacherCourseError: class extends Error {},
  authorizeTeacherCourse: state.authorize,
  watchTeacherAccess: (_scope: unknown, invalidate: () => void) => { state.invalidate = invalidate; return state.stop; },
}));
vi.mock('@/lib/teacherAssignments', () => ({ loadTeacherSubmissions: state.submissions }));
vi.mock('@/lib/useTeacherCourse', () => ({ useTeacherCourse: state.course }));
vi.mock('next/navigation', () => ({ useSearchParams: () => new URLSearchParams(state.search), usePathname: () => state.path }));
vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, ...parts: string[]) => parts.join('/'),
  query: (source: string, ...constraints: unknown[]) => ({ source, constraints }),
  limit: (value: number) => ({ limit: value }),
  where: (...values: unknown[]) => ({ where: values }),
  getDocsFromServer: state.read,
}));
const entry = (id: string, data: Record<string, unknown>) => ({ id, data: () => data });
const params = Promise.resolve({ courseId: 'db' });
beforeEach(() => {
  vi.clearAllMocks();
  state.uid = 'teacher'; state.schoolId = 'pu'; state.ready = true;
  state.authorize.mockResolvedValue(course);
  state.directory.mockResolvedValue([{ uid: 'ta', displayName: '林老師' }]);
  state.read.mockResolvedValue({ docs: [] });
  state.path = '/teacher/course/db'; state.search = '';
});

it('reads active course staff only, limiting directory requests to matching membership documents', async () => {
  state.read.mockResolvedValue({ docs: [
    entry('ta', { uid: 'ta', status: 'active', role: 'instructor' }),
    entry('inactive', { status: 'removed', role: 'owner' }),
    entry('student', { status: 'active', role: 'student' }),
    entry('mismatch', { status: 'active', uid: 'other', role: 'instructor' }),
  ] });
  await act(async () => { render(<CourseList kind="members" params={params} />); });
  expect(await screen.findByText('林老師')).toBeTruthy();
  expect(state.authorize).toHaveBeenCalledTimes(2);
  expect(state.directory).toHaveBeenCalledWith('pu', ['ta']);
  expect(state.read).toHaveBeenCalledWith({ source: 'groups/db/members', constraints: [
    { where: ['role', 'in', ['owner', 'instructor', 'admin', 'moderator']] }, { limit: 101 },
  ] });
  act(() => state.invalidate());
  expect(screen.queryByText('林老師')).toBeNull();
  expect(screen.getByRole('alert').textContent).toContain('權限');
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' }));
  expect(await screen.findByText('林老師')).toBeTruthy();
  expect(state.stop).toHaveBeenCalledOnce();
});

it('uses only explicit quiz assignment references for review and hides stale results on a school change', async () => {
  state.read.mockResolvedValueOnce({ docs: [
    entry('quiz-one', { title: '測驗甲', assignmentId: 'work-b', dueAt: '2026-12-12T10:00:00Z' }),
    entry('quiz-two', { title: '未連結', assignmentId: '../bad' }),
    entry('quiz-other', { title: '別班', groupId: 'other' }),
  ] });
  const view = render(<CourseList kind="quizzes" params={params} />);
  expect((await screen.findByRole('link', { name: '測驗甲：查看繳交' })).getAttribute('href'))
    .toBe('/teacher/course/db?campus=pu&assignmentId=work-b');
  expect(screen.getByRole('link', { name: '題庫' }).getAttribute('href')).toBe('/teacher/course/db/question-banks?campus=pu');
  expect(screen.queryByRole('link', { name: /未連結/ })).toBeNull();
  expect(screen.queryByText('別班')).toBeNull();
  state.schoolId = 'other';
  view.rerender(<CourseList kind="quizzes" params={params} />);
  expect(screen.queryByText('測驗甲')).toBeNull();
  await screen.findByText('目前沒有測驗。');
});

it('rejects changed roles, disabled membership and stale reads without returning course data', async () => {
  state.authorize.mockRejectedValueOnce(new Error('no access'));
  await expect(readCourseList(scope, 'members', () => true)).rejects.toThrow('no access');
  expect(state.read).not.toHaveBeenCalled();
  state.authorize.mockResolvedValueOnce(course).mockResolvedValueOnce({ ...course, role: 'moderator' });
  await expect(readCourseList(scope, 'quizzes', () => true)).rejects.toThrow('權限');
  await expect(readCourseList(scope, 'members', () => false)).rejects.toThrow('權限');
  expect(state.directory).not.toHaveBeenCalled();
});

it('opens the correct submissions and focuses the corresponding assignment after authorisation', async () => {
  state.search = 'campus=pu&assignmentId=work-b';
  state.course.mockReturnValue({
    signedIn: true, authLoading: false, state: { status: 'ready', data: {
      course, modules: [], assignments: [{ id: 'work-a', title: '甲', points: null }, { id: 'work-b', title: '乙', points: null }],
    } },
  });
  state.submissions.mockResolvedValue({ submissions: [] });
  await act(async () => { render(<TeacherCoursePage params={params} searchParams={Promise.resolve({ campus: 'pu', assignmentId: 'work-b' })} />); });
  await waitFor(() => expect(state.submissions).toHaveBeenCalledWith(scope, 'work-b'));
  expect(state.submissions).toHaveBeenCalledOnce();
  expect(document.activeElement?.id).toBe('teacher-assignment-work-b');
  expect(screen.getByText('尚無學生繳交。')).toBeTruthy();
});
