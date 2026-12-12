import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import AppealsPage from './page';

const store = vi.hoisted(() => ({
  appealOfferingId: (course: { name: string; teacher?: string }) =>
    `${course.name}｜${course.teacher}`,
  createCourseAppeal: vi.fn(async () => 'r1'),
  listCourseAppeals: vi.fn(async () => [] as unknown[]),
  loadAppealTeacherStatus: vi.fn(async () => ({}) as Record<string, boolean>),
  loadPersonalTimetable: vi.fn(),
  withdrawCourseAppeal: vi.fn(async () => undefined),
}));
vi.mock('@/lib/timetable/store', () => store);
const auth = vi.hoisted(() => ({
  user: { uid: 'stu' } as { uid: string } | null,
  loading: false,
}));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => auth }));
const school = vi.hoisted(() => ({
  selectedSchoolId: 'pu' as string | null,
  loading: false,
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useSelectedSchool: () => school,
  useOptionalSelectedSchool: () => null,
}));
vi.mock('@/components/SchoolScopePlaceholder', () => ({
  SchoolScopePlaceholder: () => <p role="status">選擇校園</p>,
}));
vi.mock('@/components/AppHeader', () => ({ AppHeader: () => <header>nuni</header> }));
vi.mock('@/components/PWAInstallBanner', () => ({ PWAInstallBanner: () => null }));

const course = {
  id: 'c1',
  name: '資料庫',
  teacher: '王老師',
  day: 1,
  start: 3,
  end: 4,
  room: '主顧303',
  color: 'blue',
};
const pending = {
  id: 'a1',
  schoolId: 'pu',
  studentUid: 'stu',
  courseId: 'c1',
  courseName: '資料庫',
  offeringId: '資料庫｜王老師',
  title: '期中考成績',
  body: '第三題的分數',
  status: 'pending',
  teacherNote: '',
  createdAt: '2026-10-01',
  updatedAt: '2026-10-01',
};
const NO_TEACHER = '這門課還沒對應老師，申訴暫時只有學校看得到。';

function pickCourse(value: string) {
  fireEvent.change(screen.getByLabelText('課程'), { target: { value } });
  fireEvent.change(screen.getByLabelText('申訴項目'), { target: { value: 'other' } });
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.user = { uid: 'stu' };
  auth.loading = false;
  school.selectedSchoolId = 'pu';
  school.loading = false;
  store.loadPersonalTimetable.mockResolvedValue({
    courses: [course],
    meta: {},
    shareWithFriends: false,
    schoolId: 'pu',
  });
  store.listCourseAppeals.mockResolvedValue([]);
  store.loadAppealTeacherStatus.mockResolvedValue({});
  store.createCourseAppeal.mockResolvedValue('r1');
  store.withdrawCourseAppeal.mockResolvedValue(undefined);
});

it('沒有對應老師時，頂卡、清單和送出後都說只有學校看得到，不說等老師看', async () => {
  store.listCourseAppeals.mockResolvedValue([pending]);
  store.loadAppealTeacherStatus.mockResolvedValue({});
  await act(async () => {
    render(<AppealsPage />);
  });
  await waitFor(() => expect(screen.getAllByText(NO_TEACHER)).toHaveLength(1));
  expect(screen.queryByText('已送出，等老師看。')).toBeNull();

  pickCourse('c1');
  fireEvent.change(screen.getByLabelText('主旨'), { target: { value: '出缺席紀錄' } });
  fireEvent.change(screen.getByLabelText('申訴說明'), { target: { value: '當天有請假單可以補' } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '確認送出申訴' }));
  });
  await waitFor(() => expect(within(screen.getByRole('main')).getByRole('status').textContent).toBe(NO_TEACHER));
  expect(document.body.textContent).not.toMatch(/會通知/);
});

it('有對應老師時，頂卡、清單和送出後都是「已送出，等老師看。」', async () => {
  store.listCourseAppeals.mockResolvedValue([pending]);
  store.loadAppealTeacherStatus.mockResolvedValue({ '資料庫｜王老師': true });
  await act(async () => {
    render(<AppealsPage />);
  });
  await waitFor(() => expect(screen.getAllByText('已送出，等老師看。')).toHaveLength(1));
  expect(screen.queryByText(NO_TEACHER)).toBeNull();
  expect(store.loadAppealTeacherStatus).toHaveBeenCalledWith('pu', ['資料庫｜王老師']);

  pickCourse('c1');
  fireEvent.change(screen.getByLabelText('主旨'), { target: { value: '出缺席紀錄' } });
  fireEvent.change(screen.getByLabelText('申訴說明'), { target: { value: '當天有請假單可以補' } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '確認送出申訴' }));
  });
  await waitFor(() => expect(within(screen.getByRole('main')).getByRole('status').textContent).toBe('已送出，等老師看。'));
});

it('舊申訴沒有開課代號：就算課有對應老師，也照實說只有學校看得到；核准後是「老師已核准。」', async () => {
  const legacy = {
    ...pending,
    id: 'old',
    offeringId: undefined,
    createdAt: '2026-09-01',
    updatedAt: '2026-09-01',
  };
  const approved = {
    ...pending,
    id: 'a2',
    title: '作業分數',
    status: 'approved',
    updatedAt: '2026-10-05',
  };
  store.listCourseAppeals.mockResolvedValue([legacy, approved]);
  store.loadAppealTeacherStatus.mockResolvedValue({ '資料庫｜王老師': true });
  await act(async () => {
    render(<AppealsPage />);
  });
  await waitFor(() => expect(screen.getAllByText('老師已核准。')).toHaveLength(1));
  expect(screen.getByText(NO_TEACHER)).toBeTruthy();
});

it('課務申訴頁不再顯示舊標題與說明文字，送出前會先選申訴項目', async () => {
  await act(async () => {
    render(<AppealsPage />);
  });
  await screen.findByRole('option', { name: /資料庫/ });
  expect(screen.queryByText('課程申訴')).toBeNull();
  expect(screen.queryByText('申訴請先向授課老師或系辦反映。')).toBeNull();
  expect(screen.queryByText('從我的課表選一門課')).toBeNull();
  expect(screen.queryByLabelText('主旨')).toBeNull();
  fireEvent.change(screen.getByLabelText('課程'), { target: { value: 'c1' } });
  expect((screen.getByRole('button', { name: '確認送出申訴' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('申訴項目'), { target: { value: 'grade' } });
  fireEvent.change(screen.getByLabelText('申訴說明'), { target: { value: '期中考第三題配分需要核對' } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '確認送出申訴' }));
  });
  expect(store.createCourseAppeal).toHaveBeenCalledWith(
    expect.objectContaining({ courseId: 'c1', title: '成績核對' }),
    expect.anything(),
    expect.anything(),
  );
});

it('checks the current school offering and recipient, and filters records without wiping the draft', async () => {
  store.loadAppealTeacherStatus.mockResolvedValue({ '資料庫｜王老師': true });
  store.listCourseAppeals.mockResolvedValue([
    pending,
    { ...pending, id: 'a2', title: '上課點名', status: 'reviewing' },
    { ...pending, id: 'a3', title: '作業評分', status: 'withdrawn' },
  ]);
  render(<AppealsPage />);
  await screen.findByText('上課點名');
  fireEvent.change(screen.getByLabelText('課程'), { target: { value: 'c1' } });
  expect(screen.getByText('週一 10:10–12:00')).toBeTruthy();
  expect(screen.getByText('此課程老師')).toBeTruthy();
  expect(screen.getByText('尚未送出')).toBeTruthy();
  expect(screen.getByRole('link', { name: '核對課表' }).getAttribute('href')).toBe('/timetable?schoolId=pu');
  fireEvent.change(screen.getByLabelText('申訴說明'), { target: { value: '尚未完成的草稿' } });
  fireEvent.click(screen.getByRole('button', { name: '進行中' }));
  expect(screen.queryByText('作業評分')).toBeNull();
  expect(screen.getByText('上課點名')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '已結束' }));
  expect(screen.getByText('作業評分')).toBeTruthy();
  expect(screen.queryByText('上課點名')).toBeNull();
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'Ａ２' } });
  fireEvent.click(screen.getByRole('button', { name: '沒有符合的申訴，顯示全部' }));
  expect(screen.getByText('上課點名')).toBeTruthy();
  expect(screen.getByLabelText('申訴說明')).toHaveProperty('value', '尚未完成的草稿');
  expect(store.createCourseAppeal).not.toHaveBeenCalled();
});

it('retries a failed source read without claiming an empty history or an assigned teacher', async () => {
  store.listCourseAppeals.mockRejectedValueOnce(new Error('offline')).mockResolvedValue([pending]);
  render(<AppealsPage />);
  fireEvent.click(await screen.findByRole('button', { name: '重新讀取' }));
  await screen.findByText('期中考成績');
  fireEvent.change(screen.getByLabelText('課程'), { target: { value: 'c1' } });
  expect(screen.getByText('學校（尚未對應老師）')).toBeTruthy();
  expect(screen.queryByText('此課程老師')).toBeNull();
});
