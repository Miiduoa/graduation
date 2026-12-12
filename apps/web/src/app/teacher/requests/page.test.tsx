import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { writeDemoRole } from '@/lib/demoRole';
import TeacherDeskPage from './page';

const store = vi.hoisted(() => ({
  decideCourseAppeal:
    vi.fn<(id: string, status: 'approved' | 'rejected', teacherNote: string) => Promise<void>>(),
  listTeacherAppeals: vi.fn(),
}));
vi.mock('@/lib/timetable/store', () => store);
const auth = vi.hoisted(() => ({
  user: { uid: 'teacher' } as { uid: string } | null,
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

const rowA = {
  id: 'a1',
  courseName: '資料庫A',
  title: '期中成績A',
  body: 'A校申訴內容',
  status: 'pending',
  teacherNote: '',
  createdAt: '2026-10-12T02:00:00.000Z',
  updatedAt: '2026-10-12T02:00:00.000Z',
  studentName: '學生甲',
  studentNumber: 'S0001',
};
const rowB = {
  ...rowA,
  id: 'b1',
  courseName: '資料庫B',
  title: '期中成績B',
  body: 'B校申訴內容',
  studentName: '學生乙',
  studentNumber: 'S0002',
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  vi.clearAllMocks();
  auth.user = { uid: 'teacher' };
  auth.loading = false;
  school.selectedSchoolId = 'pu';
  school.loading = false;
  store.listTeacherAppeals.mockImplementation(async (schoolId: string) =>
    schoolId === 'nthu'
      ? { courses: ['資料庫B'], rows: [rowB] }
      : { courses: ['資料庫A'], rows: [rowA] },
  );
  store.decideCourseAppeal.mockResolvedValue(undefined);
});

it('school or account change clears private records and teacher notes immediately', async () => {
  const view = render(<TeacherDeskPage />);
  await screen.findByText(/學生甲.*期中成績A/);
  fireEvent.change(screen.getByLabelText('給學生的話（可不填）'), {
    target: { value: 'A校老師備註' },
  });

  school.selectedSchoolId = 'nthu';
  view.rerender(<TeacherDeskPage />);
  expect(screen.queryByText(/學生甲.*期中成績A/)).toBeNull();
  expect(screen.queryByDisplayValue('A校老師備註')).toBeNull();
  await screen.findByText(/學生乙.*期中成績B/);
  expect((screen.getByLabelText('給學生的話（可不填）') as HTMLInputElement).value).toBe('');

  fireEvent.change(screen.getByLabelText('給學生的話（可不填）'), {
    target: { value: 'B校備註' },
  });
  auth.user = { uid: 'other-teacher' };
  view.rerender(<TeacherDeskPage />);
  expect(screen.queryByDisplayValue('B校備註')).toBeNull();
  expect(screen.queryByText(/學生乙.*期中成績B/)).toBeNull();
});

it('pending A-B-A reads cannot overwrite the newer A state', async () => {
  const firstA = deferred<{ courses: string[]; rows: (typeof rowA)[] }>();
  const secondA = deferred<{ courses: string[]; rows: (typeof rowA)[] }>();
  let puReads = 0;
  store.listTeacherAppeals.mockImplementation(async (schoolId: string) => {
    if (schoolId !== 'pu') return { courses: ['資料庫B'], rows: [rowB] };
    puReads += 1;
    return puReads === 1 ? firstA.promise : secondA.promise;
  });

  const view = render(<TeacherDeskPage />);
  await waitFor(() => expect(store.listTeacherAppeals).toHaveBeenCalledTimes(1));
  school.selectedSchoolId = 'nthu';
  view.rerender(<TeacherDeskPage />);
  await screen.findByText(/學生乙.*期中成績B/);

  school.selectedSchoolId = 'pu';
  view.rerender(<TeacherDeskPage />);
  await act(async () =>
    secondA.resolve({
      courses: ['資料庫A'],
      rows: [{ ...rowA, title: '較新的A申訴' }],
    }),
  );
  expect(await screen.findByText(/較新的A申訴/)).toBeTruthy();

  await act(async () =>
    firstA.resolve({
      courses: ['資料庫A'],
      rows: [{ ...rowA, title: '過期的A申訴' }],
    }),
  );
  expect(screen.queryByText(/過期的A申訴/)).toBeNull();
  expect(screen.getByText(/較新的A申訴/)).toBeTruthy();
});

it('pending decision keeps the original document ID and cannot update the next school', async () => {
  const pendingDecide = deferred<void>();
  store.decideCourseAppeal.mockReturnValue(pendingDecide.promise);
  const view = render(<TeacherDeskPage />);
  await screen.findByText(/學生甲.*期中成績A/);
  const approve = screen.getByRole('button', { name: '核准' });
  fireEvent.click(approve);

  school.selectedSchoolId = 'nthu';
  view.rerender(<TeacherDeskPage />);
  await screen.findByText(/學生乙.*期中成績B/);
  const nthuReads = store.listTeacherAppeals.mock.calls.filter((call) => call[0] === 'nthu').length;

  await act(async () => pendingDecide.resolve());
  expect(screen.queryByText(/已核准/)).toBeNull();
  expect(store.listTeacherAppeals.mock.calls.filter((call) => call[0] === 'nthu').length).toBe(
    nthuReads,
  );
  expect(store.decideCourseAppeal).toHaveBeenCalledWith('a1', 'approved', '');
});

it('retained decision callbacks are invalid before the next scope layout effects', async () => {
  const retained: { approve?: () => void } = {};
  function SwitchCommit({ invoke }: { invoke: boolean }) {
    useLayoutEffect(() => {
      if (invoke) retained.approve?.();
    }, [invoke]);
    return <TeacherDeskPage />;
  }
  const view = render(<SwitchCommit invoke={false} />);
  await screen.findByText(/學生甲.*期中成績A/);
  const button = screen.getByRole('button', { name: '核准' });
  const key = Object.keys(button).find((value) => value.startsWith('__reactProps$'))!;
  retained.approve = (button as unknown as Record<string, { onClick: () => void }>)[key].onClick;
  school.selectedSchoolId = 'nthu';
  view.rerender(<SwitchCommit invoke />);
  await screen.findByText(/學生乙.*期中成績B/);
  expect(store.decideCourseAppeal).not.toHaveBeenCalled();
  school.selectedSchoolId = 'pu';
  view.rerender(<SwitchCommit invoke={false} />);
  await screen.findByText(/學生甲.*期中成績A/);
  act(() => retained.approve?.());
  expect(store.decideCourseAppeal).not.toHaveBeenCalled();
});

it('pending decision cannot set new scope state or trigger new scope reads', async () => {
  const pendingDecide = deferred<void>();
  store.decideCourseAppeal.mockReturnValue(pendingDecide.promise);
  const view = render(<TeacherDeskPage />);
  await screen.findByText(/學生甲.*期中成績A/);
  fireEvent.change(screen.getByLabelText('給學生的話（可不填）'), {
    target: { value: '跨校備註' },
  });
  fireEvent.click(screen.getByRole('button', { name: '核准' }));

  school.selectedSchoolId = 'nthu';
  view.rerender(<TeacherDeskPage />);
  await screen.findByText(/學生乙.*期中成績B/);
  const nthuReadsBefore = store.listTeacherAppeals.mock.calls.filter(
    (call) => call[0] === 'nthu',
  ).length;

  await act(async () => pendingDecide.resolve());
  expect(screen.queryByText(/已核准/)).toBeNull();
  expect(screen.queryByText('尚未確認這次處理結果，請先重新讀取申訴。')).toBeNull();
  expect(store.listTeacherAppeals.mock.calls.filter((call) => call[0] === 'nthu').length).toBe(
    nthuReadsBefore,
  );
});

it('same-scope rerender retains teacher notes', async () => {
  const view = render(<TeacherDeskPage />);
  await screen.findByText(/學生甲.*期中成績A/);
  fireEvent.change(screen.getByLabelText('給學生的話（可不填）'), {
    target: { value: '同範圍備註' },
  });
  view.rerender(<TeacherDeskPage />);
  expect((screen.getByLabelText('給學生的話（可不填）') as HTMLInputElement).value).toBe(
    '同範圍備註',
  );
});

it('presentation role changes clear prior teacher notes and recheck server authorization', async () => {
  render(<TeacherDeskPage />);
  await screen.findByText(/學生甲.*期中成績A/);
  fireEvent.change(screen.getByLabelText('給學生的話（可不填）'), {
    target: { value: '原角色私有備註' },
  });
  store.listTeacherAppeals.mockRejectedValueOnce(
    Object.assign(new Error('denied'), { code: 'functions/permission-denied' }),
  );
  act(() => writeDemoRole('student'));
  expect(screen.queryByDisplayValue('原角色私有備註')).toBeNull();
  expect(screen.queryByText(/學生甲.*期中成績A/)).toBeNull();
  await screen.findByText('授課權限已變更');
  expect(store.listTeacherAppeals).toHaveBeenLastCalledWith('pu');
});

it('null selected school does not call stores with pu', async () => {
  school.selectedSchoolId = null;
  render(<TeacherDeskPage />);
  expect((await within(screen.getByRole('main')).findByRole('status')).textContent).toBe(
    '選擇校園',
  );
  expect(store.listTeacherAppeals).not.toHaveBeenCalled();
});

it('uses the request-review title, links class leave and drops the classroom caption', async () => {
  render(<TeacherDeskPage />);
  await screen.findByText(/學生甲.*期中成績A/);
  expect(screen.getByRole('heading', { name: '申請審核' })).toBeTruthy();
  expect(screen.getByRole('link', { name: /課堂請假/ }).getAttribute('href')).toBe('/leave/review');
  expect(screen.queryByRole('link', { name: /前往授課課程/ })).toBeNull();
  expect(screen.queryByText(/你教的課/)).toBeNull();
  expect(screen.queryByText(/若校方剛完成授課指派/)).toBeNull();
});

it('rejected decision isolates notice/busy from a later school', async () => {
  const pendingDecide = deferred<void>();
  store.decideCourseAppeal.mockReturnValue(pendingDecide.promise);
  const view = render(<TeacherDeskPage />);
  await screen.findByText(/學生甲.*期中成績A/);
  fireEvent.click(screen.getByRole('button', { name: '核准' }));
  expect((screen.getByRole('button', { name: '核准' }) as HTMLButtonElement).disabled).toBe(true);

  await act(async () => pendingDecide.reject(new Error('unavailable')));
  expect(screen.getByRole('heading', { name: '重新確認申訴審核結果' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '確認原操作結果' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '申訴審核已完成' })).toBeNull();
  expect(within(screen.getByRole('main')).getByRole('status').textContent).toContain(
    '尚未確認這次處理結果，請先重新讀取申訴。',
  );
  expect(screen.queryByRole('button', { name: '核准' })).toBeNull();

  school.selectedSchoolId = 'nthu';
  view.rerender(<TeacherDeskPage />);
  await screen.findByText(/學生乙.*期中成績B/);
  expect(screen.queryByText('尚未確認這次處理結果，請先重新讀取申訴。')).toBeNull();
  expect((screen.getByRole('button', { name: '核准' }) as HTMLButtonElement).disabled).toBe(false);
});

it('same-frame duplicate decide only writes once', async () => {
  const pendingDecide = deferred<void>();
  store.decideCourseAppeal.mockReturnValue(pendingDecide.promise);
  render(<TeacherDeskPage />);
  await screen.findByText(/學生甲.*期中成績A/);
  const approve = screen.getByRole('button', { name: '核准' });
  fireEvent.click(approve);
  fireEvent.click(approve);
  fireEvent.click(screen.getByRole('button', { name: '不核准' }));
  expect(store.decideCourseAppeal).toHaveBeenCalledTimes(1);
  await act(async () => pendingDecide.resolve());
  await waitFor(() =>
    expect(within(screen.getByRole('main')).getByRole('status').textContent).toMatch(/已核准/),
  );
  expect(screen.getByRole('heading', { name: '申訴審核已完成' })).toBeTruthy();
});

it('permission-denied read shows teacher-only copy without leaking other school rows', async () => {
  store.listTeacherAppeals.mockRejectedValueOnce(
    Object.assign(new Error('denied'), { code: 'functions/permission-denied' }),
  );
  const view = render(<TeacherDeskPage />);
  await screen.findByText('授課權限已變更');
  expect(screen.queryByText(/學生甲/)).toBeNull();

  school.selectedSchoolId = 'nthu';
  view.rerender(<TeacherDeskPage />);
  await screen.findByText(/學生乙.*期中成績B/);
  expect(screen.queryByText('授課權限已變更')).toBeNull();
});

it('rechecks denied access in the same school and recovers from a transient authorization read failure', async () => {
  store.listTeacherAppeals.mockRejectedValueOnce(
    Object.assign(new Error('denied'), { code: 'functions/permission-denied' }),
  );
  render(<TeacherDeskPage />);
  await screen.findByRole('button', { name: '重新確認權限' });
  store.listTeacherAppeals.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(screen.getByRole('button', { name: '重新確認權限' }));
  await screen.findByRole('alert');
  expect(screen.queryByRole('button', { name: '核准' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新確認權限' }));
  await screen.findByText(/學生甲.*期中成績A/);
  expect(store.listTeacherAppeals.mock.calls.map(([schoolId]) => schoolId)).toEqual([
    'pu',
    'pu',
    'pu',
  ]);
  expect(store.decideCourseAppeal).not.toHaveBeenCalled();
});

it('recovers a failed initial read without showing a zero-count queue', async () => {
  store.listTeacherAppeals.mockRejectedValueOnce(new Error('offline'));
  render(<TeacherDeskPage />);
  await screen.findByRole('alert');
  expect(screen.queryByText(/待處理\s*0/)).toBeNull();
  expect(screen.queryByText('沒有待處理申訴')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新讀取申訴' }));
  await screen.findByText(/學生甲.*期中成績A/);
  expect(screen.getByRole('button', { name: '待處理' }).getAttribute('aria-pressed')).toBe('true');
  expect(store.listTeacherAppeals).toHaveBeenCalledTimes(2);
});

it('keeps a draft through status filters and a failed same-school refresh', async () => {
  render(<TeacherDeskPage />);
  const note = await screen.findByLabelText('給學生的話（可不填）');
  fireEvent.change(note, { target: { value: '請補上計算過程' } });
  fireEvent.click(screen.getByRole('button', { name: '已處理' }));
  expect(screen.queryByRole('button', { name: '核准' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '待處理' }));
  expect(screen.getByDisplayValue('請補上計算過程')).toBeTruthy();

  store.listTeacherAppeals.mockRejectedValueOnce(new Error('offline'));
  fireEvent.click(screen.getByRole('button', { name: '更新申訴' }));
  await screen.findByRole('alert');
  expect(screen.queryByRole('button', { name: '核准' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新讀取申訴' }));
  expect(await screen.findByDisplayValue('請補上計算過程')).toBeTruthy();
  expect(store.decideCourseAppeal).not.toHaveBeenCalled();
});

it('moves the refreshed decision to completed work and restores keyboard focus', async () => {
  render(<TeacherDeskPage />);
  fireEvent.change(await screen.findByLabelText('給學生的話（可不填）'), {
    target: { value: '已核對原始答案' },
  });
  store.listTeacherAppeals.mockResolvedValueOnce({
    courses: ['資料庫A'],
    rows: [{ ...rowA, status: 'approved', teacherNote: '已核對原始答案' }],
  });
  fireEvent.click(screen.getByRole('button', { name: '核准' }));
  await screen.findByText('沒有待處理申訴');
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: '待處理申訴' }));
  fireEvent.click(screen.getByRole('button', { name: '已處理' }));
  expect(screen.getByText('給學生的回覆：已核對原始答案')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '核准' })).toBeNull();
  expect(store.decideCourseAppeal).toHaveBeenCalledWith('a1', 'approved', '已核對原始答案');
});

it('reads back an unknown decision before allowing further work', async () => {
  render(<TeacherDeskPage />);
  await screen.findByText(/學生甲.*期中成績A/);
  store.decideCourseAppeal.mockRejectedValueOnce(new Error('connection lost'));
  fireEvent.click(screen.getByRole('button', { name: '核准' }));
  await screen.findByText('尚未確認這次處理結果，請先重新讀取申訴。');
  expect(screen.queryByRole('button', { name: '核准' })).toBeNull();
  expect(store.decideCourseAppeal).toHaveBeenCalledTimes(1);

  store.listTeacherAppeals.mockResolvedValueOnce({
    courses: ['資料庫A'],
    rows: [{ ...rowA, status: 'approved' }],
  });
  fireEvent.click(screen.getByRole('button', { name: '重新讀取申訴' }));
  await screen.findByText('沒有待處理申訴');
  expect(screen.queryByText('尚未確認這次處理結果，請先重新讀取申訴。')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '已處理' }));
  expect(await screen.findByText(/學生甲.*期中成績A/)).toBeTruthy();
  expect(store.decideCourseAppeal).toHaveBeenCalledTimes(1);
});
