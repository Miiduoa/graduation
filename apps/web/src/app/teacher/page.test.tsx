import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import TeacherDeskPage from './page';
import { attendanceStartHref, courseToolHref } from '@/lib/teacherDesk';

const store = vi.hoisted(() => ({
  decideCourseAppeal: vi.fn(),
  listTeacherAppeals: vi.fn(),
}));
vi.mock('@/lib/timetable/store', () => store);
const desk = vi.hoisted(() => ({
  loadTeachingCourses: vi.fn(),
  loadGradingQueue: vi.fn(),
}));
vi.mock('@/lib/teacherDesk', async (original) => ({
  ...(await original<typeof import('@/lib/teacherDesk')>()),
  ...desk,
}));
const auth = vi.hoisted(() => ({
  user: { uid: 'teacher' } as { uid: string } | null,
  loading: false,
}));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => auth }));
const school = vi.hoisted(() => ({ selectedSchoolId: 'pu' as string | null, loading: false }));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useSelectedSchool: () => school,
  useOptionalSelectedSchool: () => null,
}));
vi.mock('@/components/SchoolScopePlaceholder', () => ({
  SchoolScopePlaceholder: () => <p role="status">選擇校園</p>,
}));
vi.mock('@/components/AppHeader', () => ({ AppHeader: () => <header>nuni</header> }));
vi.mock('@/components/PWAInstallBanner', () => ({ PWAInstallBanner: () => null }));
vi.mock('@/lib/usePersonalImports', () => ({
  usePersonalImportScope: () => ({
    loading: false,
    scope: { owner: 'school:teacher', schoolId: 'pu' },
  }),
}));
vi.mock('@/lib/usePersonalTodayRecords', () => ({
  usePersonalTodayRecords: () => ({
    schoolId: 'pu',
    loaded: true,
    error: null,
    imported: { records: [] },
    manual: [],
    retry: vi.fn(),
  }),
}));

const course = { id: 'db', name: '資料庫系統', role: 'owner' };
const appeal = {
  id: 'a1',
  courseName: '資料庫系統',
  title: '成績複查',
  body: '請重新核對',
  status: 'pending',
  teacherNote: '',
  createdAt: '2026-12-11T02:00:00.000Z',
  updatedAt: '2026-12-11T02:00:00.000Z',
  studentName: '林同學',
  studentNumber: 'S1',
};

beforeEach(() => {
  vi.clearAllMocks();
  auth.user = { uid: 'teacher' };
  auth.loading = false;
  school.selectedSchoolId = 'pu';
  desk.loadTeachingCourses.mockResolvedValue([course]);
  desk.loadGradingQueue.mockResolvedValue([
    {
      courseId: 'db',
      courseName: '資料庫系統',
      assignmentId: 'final',
      title: '期末專題報告',
      pending: 3,
      submitted: 5,
      dueAt: null,
    },
  ]);
  store.listTeacherAppeals.mockResolvedValue({ courses: ['資料庫系統'], rows: [appeal] });
});

it('renders the teaching desk with real rows and no appeal-only title', async () => {
  render(<TeacherDeskPage />);
  expect(screen.getByRole('heading', { level: 1, name: '授課工作台' })).toBeTruthy();
  expect(await screen.findByText('期末專題報告')).toBeTruthy();
  expect(screen.getByText('3 份待批改')).toBeTruthy();
  expect(screen.getByRole('link', { name: '開始批改：期末專題報告' }).getAttribute('href')).toBe(
    '/teacher/grading?course=db&assignment=final',
  );
  expect(await screen.findByText('成績複查')).toBeTruthy();
  expect(screen.getByText('今天沒有授課')).toBeTruthy();
  expect(screen.getByRole('link', { name: '開啟點名' }).getAttribute('href')).toBe(
    '/teacher/course/db/attendance',
  );
  expect(screen.getByRole('link', { name: '教材與單元' }).getAttribute('href')).toBe(
    '/teacher/course/db/modules',
  );
  expect(screen.queryByText('課務申訴審核')).toBeNull();
  expect(screen.queryByText(/前往授課課程/)).toBeNull();
  expect(screen.queryByText(/你教的課/)).toBeNull();
});

it('shows the not-assigned state when no teaching course exists', async () => {
  desk.loadTeachingCourses.mockResolvedValue([]);
  render(<TeacherDeskPage />);
  expect(await screen.findByText('尚未取得授課課程')).toBeTruthy();
  expect(screen.getByText('學校尚未提供授課對應資料。')).toBeTruthy();
  expect(desk.loadGradingQueue).not.toHaveBeenCalled();
});

it('shows the access-changed state on permission denial and rechecks', async () => {
  desk.loadTeachingCourses.mockRejectedValueOnce(
    Object.assign(new Error('denied'), { code: 'permission-denied' }),
  );
  render(<TeacherDeskPage />);
  expect(await screen.findByText('授課權限已變更')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重新確認權限' }));
  expect(await screen.findByText('期末專題報告')).toBeTruthy();
  expect(desk.loadTeachingCourses).toHaveBeenCalledTimes(2);
});

it('keeps a grading failure inside its card with a retry', async () => {
  desk.loadGradingQueue.mockRejectedValueOnce(new Error('offline'));
  render(<TeacherDeskPage />);
  const alert = await screen.findByRole('alert');
  expect(within(alert).getByText('無法讀取待批改作業')).toBeTruthy();
  expect(await screen.findByText('成績複查')).toBeTruthy();
  fireEvent.click(within(alert).getByRole('button'));
  await waitFor(() => expect(desk.loadGradingQueue).toHaveBeenCalledTimes(2));
});

it('does not read with a missing school', async () => {
  school.selectedSchoolId = null;
  render(<TeacherDeskPage />);
  expect(screen.getByText('選擇校園')).toBeTruthy();
  expect(desk.loadTeachingCourses).not.toHaveBeenCalled();
  expect(store.listTeacherAppeals).not.toHaveBeenCalled();
});

it('chooses attendance and course-tool destinations from real courses only', () => {
  const two = [course, { id: 'sql', name: '查詢語法', role: 'instructor' }];
  expect(courseToolHref(two, 'quizzes')).toBe('/teacher/content?tool=quizzes');
  expect(attendanceStartHref(two, [], 0)).toBe('/teacher/attendance');
  expect(
    attendanceStartHref(
      two,
      [{ id: 'm', title: '查詢語法', location: '', startAt: 10, endAt: 20, courseId: 'sql' }],
      5,
    ),
  ).toBe('/teacher/course/sql/attendance');
  expect(
    attendanceStartHref(
      two,
      [{ id: 'm', title: '查詢語法', location: '', startAt: 10, endAt: 20, courseId: 'sql' }],
      30,
    ),
  ).toBe('/teacher/attendance');
});
