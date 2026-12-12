import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { RequestProgressClient } from './RequestProgressClient';

const mocks = vi.hoisted(() => ({
  listMyLeaveRequests: vi.fn(),
  listCourseAppeals: vi.fn(),
  invokeDormWorkflow: vi.fn(),
}));
vi.mock('@/lib/leaveRequests', () => ({ listMyLeaveRequests: mocks.listMyLeaveRequests }));
vi.mock('@/lib/timetable/store', () => ({ listCourseAppeals: mocks.listCourseAppeals }));
vi.mock('@/lib/dormWorkflowClient', () => {
  class DormWorkflowRequestError extends Error {
    constructor(public readonly status: number, message: string) { super(message); }
  }
  return { DormWorkflowRequestError, invokeDormWorkflow: mocks.invokeDormWorkflow };
});
const auth = vi.hoisted(() => ({ user: { uid: 'stu' } as { uid: string } | null, loading: false }));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => auth }));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useSelectedSchool: () => ({ selectedSchoolId: 'pu', loading: false }),
  useOptionalSelectedSchool: () => null,
}));
vi.mock('@/components/AppHeader', () => ({ AppHeader: () => <header>nuni</header> }));
vi.mock('@/components/PWAInstallBanner', () => ({ PWAInstallBanner: () => null }));

const leave = {
  id: 'leave-2026-current',
  kind: 'sick',
  period: 'all',
  startDate: '2026-12-14',
  endDate: '2026-12-14',
  detail: '',
  status: 'pending',
  courses: [{ courseId: 'c1', courseName: '資料庫', reviewStatus: 'pending' }],
  createdAt: '2026-12-12T01:00:00Z',
};
const appeal = {
  id: 'a1', schoolId: 'pu', studentUid: 'stu', courseId: 'c1', courseName: '作業系統',
  title: '成績核對', body: '第三題', status: 'approved', teacherNote: '', createdAt: '2026-12-01T01:00:00Z', updatedAt: '2026-12-02T01:00:00Z',
};

beforeEach(() => {
  vi.clearAllMocks();
  auth.user = { uid: 'stu' };
  mocks.listMyLeaveRequests.mockResolvedValue([leave]);
  mocks.listCourseAppeals.mockResolvedValue([appeal]);
  mocks.invokeDormWorkflow.mockRejectedValue(new Error('down'));
});

it('shows each source on its own and keeps a failing source to its own card', async () => {
  await act(async () => { render(<RequestProgressClient leaveApiEnabled />); });
  expect(await screen.findByRole('heading', { name: '12/14 課程請假' })).toBeTruthy();
  expect(screen.getByText('等待課程老師處理')).toBeTruthy();
  expect(screen.getByRole('link', { name: '查看請假紀錄' }).getAttribute('href')).toBe(
    '/leave?schoolId=pu&requestId=leave-2026-current',
  );
  expect(screen.getByRole('heading', { name: '無法讀取外宿申請' })).toBeTruthy();
  expect(screen.queryByText('成績核對')).toBeNull();

  mocks.invokeDormWorkflow.mockResolvedValueOnce({ enabled: false });
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '重新讀取' })); });
  await waitFor(() => expect(screen.queryByRole('heading', { name: '無法讀取外宿申請' })).toBeNull());

  fireEvent.click(screen.getByRole('tab', { name: '已結束' }));
  expect(screen.getByText('成績核對')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '12/14 課程請假' })).toBeNull();
});

it('does not read leave records when leave is not enabled and shows an honest empty state', async () => {
  mocks.listCourseAppeals.mockResolvedValue([]);
  mocks.invokeDormWorkflow.mockResolvedValue({ enabled: false });
  await act(async () => { render(<RequestProgressClient leaveApiEnabled={false} />); });
  expect(await screen.findByRole('heading', { name: '目前沒有進行中的申請' })).toBeTruthy();
  expect(mocks.listMyLeaveRequests).not.toHaveBeenCalled();
  expect(screen.getByRole('link', { name: '新增請假' }).getAttribute('href')).toBe('/leave');
  expect(screen.queryByText(/共 \d+ 項/)).toBeNull();
});

it('asks for a school account before reading anything', () => {
  auth.user = null;
  render(<RequestProgressClient leaveApiEnabled />);
  expect(mocks.listMyLeaveRequests).not.toHaveBeenCalled();
  expect(mocks.listCourseAppeals).not.toHaveBeenCalled();
});
