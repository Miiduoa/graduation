import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import TeacherGradingPage from './page';

const nav = vi.hoisted(() => ({
  params: new URLSearchParams(),
  replace: vi.fn(),
  push: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => nav.params,
  useRouter: () => ({ replace: nav.replace, push: nav.push }),
  usePathname: () => '/teacher/grading',
}));
const auth = vi.hoisted(() => ({
  user: { uid: 'teacher' } as { uid: string } | null,
  loading: false,
}));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => auth }));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useSelectedSchool: () => ({ selectedSchoolId: 'pu', loading: false }),
  useOptionalSelectedSchool: () => null,
}));
vi.mock('@/components/AppHeader', () => ({ AppHeader: () => <header>nuni</header> }));
vi.mock('@/components/PWAInstallBanner', () => ({ PWAInstallBanner: () => null }));
vi.mock('@/components/PrivateAttachment', () => ({ PrivateAttachment: () => null }));
const assignments = vi.hoisted(() => ({
  loadTeacherSubmissions: vi.fn(),
  publishSubmissionGrade: vi.fn(),
  reviseSubmissionGrade: vi.fn(),
  loadGradeRevisions: vi.fn(),
  newGradeRevisionId: vi.fn(() => 'revision-1'),
}));
vi.mock('@/lib/teacherAssignments', () => assignments);
const desk = vi.hoisted(() => ({
  loadTeachingCourses: vi.fn(),
  loadGradingQueue: vi.fn(),
  loadCourseStudentNames: vi.fn(),
}));
vi.mock('@/lib/teacherDesk', async (original) => ({
  ...(await original<typeof import('@/lib/teacherDesk')>()),
  ...desk,
}));

const pending = {
  uid: 'stu-0001',
  content: '期末報告內容',
  submittedAt: '2026-12-11T01:25:00.000Z',
  score: null,
  feedback: '',
  gradedAt: null,
  revisionCount: 0,
  attachments: [],
};
const graded = {
  ...pending,
  uid: 'stu-0002',
  content: '已批改內容',
  score: 80,
  feedback: '很好',
  gradedAt: '2026-12-11T05:00:00.000Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  window.localStorage.clear();
  nav.params = new URLSearchParams('course=db&assignment=final');
  desk.loadCourseStudentNames.mockResolvedValue({ 'stu-0001': '顧同學', 'stu-0002': '林同學' });
  desk.loadTeachingCourses.mockResolvedValue([{ id: 'db', name: '資料庫系統', role: 'owner' }]);
  desk.loadGradingQueue.mockResolvedValue([]);
  assignments.loadTeacherSubmissions.mockResolvedValue({
    title: '期末專題報告',
    points: 100,
    submissions: [pending, graded],
  });
  assignments.publishSubmissionGrade.mockResolvedValue(undefined);
});

it('renders the three tabs and opens the first pending submission', async () => {
  render(<TeacherGradingPage />);
  expect(await screen.findByText('期末報告內容')).toBeTruthy();
  expect(screen.getByRole('tab', { name: '逐份批改' }).getAttribute('aria-selected')).toBe('true');
  expect(screen.getByRole('tab', { name: '成績冊' })).toBeTruthy();
  expect(screen.getByRole('tab', { name: '公布紀錄' })).toBeTruthy();
  expect(screen.getByRole('heading', { level: 1, name: '批改與成績' })).toBeTruthy();
  expect(screen.queryByText(/學生編號/)).toBeNull();
});

it('rejects an out-of-range score without clamping or publishing', async () => {
  render(<TeacherGradingPage />);
  const score = await screen.findByLabelText(/分數 \*/);
  fireEvent.change(score, { target: { value: '120' } });
  expect(screen.getByText('分數需介於 0 到 100。')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '公布此筆成績' }));
  expect(assignments.publishSubmissionGrade).not.toHaveBeenCalled();
  expect((score as HTMLInputElement).value).toBe('120');
});

it('saves a device draft, restores it, and publishes only through the server write', async () => {
  const view = render(<TeacherGradingPage />);
  const score = await screen.findByLabelText(/分數 \*/);
  fireEvent.change(score, { target: { value: '87' } });
  fireEvent.click(screen.getByRole('button', { name: '保存草稿' }));
  expect(await screen.findByText('草稿已保存')).toBeTruthy();
  expect(assignments.publishSubmissionGrade).not.toHaveBeenCalled();

  view.unmount();
  render(<TeacherGradingPage />);
  expect(((await screen.findByLabelText(/分數 \*/)) as HTMLInputElement).value).toBe('87');

  assignments.loadTeacherSubmissions.mockResolvedValueOnce({
    title: '期末專題報告',
    points: 100,
    submissions: [{ ...pending, score: 87, gradedAt: '2026-12-12T01:00:00.000Z' }, graded],
  });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '公布此筆成績' }));
  });
  expect(assignments.publishSubmissionGrade).toHaveBeenCalledWith(
    { uid: 'teacher', schoolId: 'pu', courseId: 'db' },
    'final',
    'stu-0001',
    87,
    '',
  );
  expect(await screen.findByText('評分已發布')).toBeTruthy();
  expect(window.localStorage.length).toBe(0);
});

it('keeps the input and offers a status recheck when publishing fails', async () => {
  assignments.publishSubmissionGrade.mockRejectedValueOnce(new Error('connection lost'));
  render(<TeacherGradingPage />);
  fireEvent.change(await screen.findByLabelText(/分數 \*/), { target: { value: '70' } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '公布此筆成績' }));
  });
  expect(await screen.findByText('評分與回覆未完成')).toBeTruthy();
  expect(screen.getByText('資料未確認儲存，已保留本次填寫內容。')).toBeTruthy();
  expect((screen.getByLabelText(/分數 \*/) as HTMLInputElement).value).toBe('70');
  expect(screen.queryByText('評分已發布')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查詢目前狀態' }));
  await waitFor(() => expect(assignments.loadTeacherSubmissions).toHaveBeenCalledTimes(2));
});

it('corrects a published grade only after the confirm checkbox', async () => {
  assignments.reviseSubmissionGrade.mockResolvedValue(undefined);
  render(<TeacherGradingPage />);
  fireEvent.click(await screen.findByRole('button', { name: /林同學/ }));
  fireEvent.click(screen.getByRole('button', { name: '更正成績' }));
  fireEvent.change(screen.getByLabelText(/更正後分數/), { target: { value: '85' } });
  fireEvent.change(screen.getByLabelText(/更正原因/), { target: { value: '核對配分後修正' } });
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  const confirm = screen.getByRole('button', { name: '確認更正並保留紀錄' }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  fireEvent.click(screen.getByRole('checkbox', { name: '我已核對內容' }));
  await act(async () => {
    fireEvent.click(confirm);
  });
  expect(assignments.reviseSubmissionGrade).toHaveBeenCalledWith(
    { uid: 'teacher', schoolId: 'pu', courseId: 'db' },
    'final',
    'stu-0002',
    'revision-1',
    { score: 80, feedback: '很好', gradedAt: '2026-12-11T05:00:00.000Z' },
    85,
    '很好',
    '核對配分後修正',
  );
  expect(await screen.findByText('成績已更正')).toBeTruthy();
});

it('lists published grades on the 公布紀錄 tab', async () => {
  nav.params = new URLSearchParams('course=db&assignment=final&tab=published');
  render(<TeacherGradingPage />);
  expect(await screen.findByText('林同學')).toBeTruthy();
  expect(screen.getByText('80 / 100')).toBeTruthy();
  expect(screen.queryByText('顧同學')).toBeNull();
});

it('shows the assignment picker without a selected assignment', async () => {
  nav.params = new URLSearchParams();
  desk.loadGradingQueue.mockResolvedValue([
    {
      courseId: 'db',
      courseName: '資料庫系統',
      assignmentId: 'final',
      title: '期末專題報告',
      pending: 2,
      submitted: 2,
      dueAt: null,
    },
  ]);
  render(<TeacherGradingPage />);
  expect(await screen.findByText('2 份待批改')).toBeTruthy();
  expect(screen.getByRole('link', { name: '開始批改：期末專題報告' }).getAttribute('href')).toBe(
    '/teacher/grading?course=db&assignment=final',
  );
});
