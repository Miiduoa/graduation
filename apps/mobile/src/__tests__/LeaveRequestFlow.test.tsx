import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import LeaveRequestScreen from '../screens/attendance/LeaveRequestScreen';
import RequestProgressScreen from '../screens/attendance/RequestProgressScreen';
import {
  loadAppealTeacherStatus,
  loadPersonalTimetable,
  listCourseAppeals,
  withdrawCourseAppeal,
} from '../services/personalTimetable';
import { postNuniWebFn } from '../services/nuniWebFn';
import { listMyLeaveRequests } from '../services/leaveRequests';
import { safeNavigate } from '../utils/safeNavigate';

jest.mock('../state/auth', () => ({
  useAuth: () => ({ user: { uid: 'stu' }, profile: { schoolId: 'pu' }, loading: false }),
}));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: 'pu' } }) }));
jest.mock('../firebase', () => ({ getDb: () => ({}) }));
jest.mock('../utils/safeNavigate', () => ({ safeNavigate: jest.fn() }));
jest.mock('../services/nuniWebFn', () => ({ postNuniWebFn: jest.fn() }));
jest.mock('../services/personalTimetable', () => ({
  ensureTimetableIndex: jest.fn(async () => undefined),
  loadPersonalTimetable: jest.fn(),
  listCourseAppeals: jest.fn(async () => []),
  withdrawCourseAppeal: jest.fn(async () => undefined),
  loadAppealTeacherStatus: jest.fn(async () => ({})),
}));
jest.mock('../services/leaveRequests', () => ({
  ...jest.requireActual('../services/leaveRequests'),
  listMyLeaveRequests: jest.fn(),
}));
jest.mock('@campus/shared/src/leave/leaveModel', () => ({
  ...jest.requireActual('@campus/shared/src/leave/leaveModel'),
  taipeiToday: () => '2026-12-14',
}));

const course = {
  id: 'c1',
  name: '資料庫系統',
  teacher: '王老師',
  day: 1,
  start: 3,
  end: 4,
  room: '主顧樓 306',
  color: 'blue',
};
const leave = {
  id: 'leave-2026-good-id-1',
  kind: 'sick',
  period: 'all',
  startDate: '2026-12-14',
  endDate: '2026-12-14',
  detail: '',
  status: 'pending',
  courses: [
    { courseId: 'c1', courseName: '資料庫系統', offeringId: 'x', reviewStatus: 'pending', reviewerNote: '' },
  ],
  createdAt: '2026-12-13T00:00:00Z',
};

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(loadPersonalTimetable).mockResolvedValue({ courses: [course] } as never);
  jest.mocked(listMyLeaveRequests).mockResolvedValue([leave] as never);
  jest.mocked(listCourseAppeals).mockResolvedValue([]);
  jest.mocked(postNuniWebFn).mockImplementation(async (name: string, data: any) => {
    if (name === 'dormWorkflow') return data.action === 'config' ? { enabled: false } : { leaves: [] };
    if (name === 'submitLeaveRequest') return { id: data.requestId, alreadySubmitted: false };
    return { status: 'withdrawn' };
  });
});

test('leave form suggests the timetable course, confirms, then shows the server receipt', async () => {
  const view = render(<LeaveRequestScreen navigation={{ goBack: jest.fn() }} />);
  expect(view.getByText('請假')).toBeTruthy();
  await view.findByText('資料庫系統');
  expect(view.getByText('1 堂')).toBeTruthy();
  for (const removed of ['站內課程請假紀錄', '01 — 03', '1. 請哪一天？', '先匯入或新增這所學校的課表，回來就能直接選課。']) {
    expect(view.queryByText(removed)).toBeNull();
  }
  fireEvent.press(view.getByTestId('leave-kind'));
  fireEvent.press(view.getByTestId('leave-kind-sheet-sick'));
  fireEvent.press(view.getByTestId('leave-submit'));
  expect(view.getByText('確認建立請假紀錄')).toBeTruthy();
  expect(view.getByText('nuni 站內請假紀錄')).toBeTruthy();
  expect(postNuniWebFn).not.toHaveBeenCalledWith('submitLeaveRequest', expect.anything(), 'stu');
  await act(async () => {
    fireEvent.press(view.getByTestId('leave-create'));
  });
  expect(postNuniWebFn).toHaveBeenCalledWith(
    'submitLeaveRequest',
    expect.objectContaining({
      schoolId: 'pu',
      startDate: '2026-12-14',
      endDate: '2026-12-14',
      kind: 'sick',
      period: 'all',
      courseIds: ['c1'],
    }),
    'stu',
  );
  expect(view.getByText('已建立請假紀錄')).toBeTruthy();
});

test('a switched-off leave API shows the not-enabled state, not success', async () => {
  jest.mocked(postNuniWebFn).mockRejectedValueOnce(
    Object.assign(new Error('請假服務尚未啟用'), { code: 'functions/unavailable' }),
  );
  const view = render(<LeaveRequestScreen />);
  await view.findByText('資料庫系統');
  fireEvent.press(view.getByTestId('leave-kind'));
  fireEvent.press(view.getByTestId('leave-kind-sheet-personal'));
  fireEvent.press(view.getByTestId('leave-submit'));
  await act(async () => {
    fireEvent.press(view.getByTestId('leave-create'));
  });
  expect(view.getByText('此請假方式尚未開放')).toBeTruthy();
  expect(view.queryByText('已建立請假紀錄')).toBeNull();
  expect(view.getByText('開啟校方請假')).toBeTruthy();
});

test('an unknown write result is shown as unconfirmed', async () => {
  jest.mocked(postNuniWebFn).mockRejectedValueOnce(new Error('network'));
  const view = render(<LeaveRequestScreen />);
  await view.findByText('資料庫系統');
  fireEvent.press(view.getByTestId('leave-kind'));
  fireEvent.press(view.getByTestId('leave-kind-sheet-sick'));
  fireEvent.press(view.getByTestId('leave-submit'));
  await act(async () => {
    fireEvent.press(view.getByTestId('leave-create'));
  });
  expect(view.getByText('請假紀錄尚未確認')).toBeTruthy();
});

test('request progress loads each source independently', async () => {
  jest.mocked(listMyLeaveRequests).mockRejectedValueOnce(new Error('denied'));
  jest.mocked(listCourseAppeals).mockResolvedValueOnce([
    {
      id: 'a1',
      courseId: 'c1',
      courseName: '資料庫系統',
      title: '12/11 出席紀錄核對',
      body: 'x',
      status: 'pending',
      teacherNote: '',
      createdAt: '2026-12-11T02:00:00Z',
    },
  ] as never);
  const view = render(<RequestProgressScreen navigation={{}} />);
  expect(view.getByText('申請進度')).toBeTruthy();
  await view.findByText('無法讀取請假紀錄');
  expect(view.getByText('12/11 課務申訴')).toBeTruthy();
  expect(view.queryByText('無法讀取外宿申請')).toBeNull();
});

test('leave detail can be withdrawn only after confirmation', async () => {
  const view = render(<RequestProgressScreen navigation={{}} />);
  await view.findByText('12/14 課程請假');
  expect(view.getByText('等待課程老師處理')).toBeTruthy();
  fireEvent.press(view.getByText('查看請假紀錄'));
  fireEvent.press(view.getByText('撤回請假紀錄'));
  expect(view.getByText('撤回請假紀錄')).toBeTruthy();
  expect(postNuniWebFn).not.toHaveBeenCalledWith('withdrawLeaveRequest', expect.anything(), 'stu');
  await act(async () => {
    fireEvent.press(view.getByTestId('leave-withdraw-confirm'));
  });
  expect(postNuniWebFn).toHaveBeenCalledWith(
    'withdrawLeaveRequest',
    { requestId: 'leave-2026-good-id-1' },
    'stu',
  );
  await waitFor(() => expect(view.getByText('請假紀錄已撤回')).toBeTruthy());
});

test('empty tabs offer a new leave request', async () => {
  jest.mocked(listMyLeaveRequests).mockResolvedValueOnce([]);
  const view = render(<RequestProgressScreen navigation={{}} />);
  await view.findByText('目前沒有進行中的申請');
  fireEvent.press(view.getByText('新增請假'));
  expect(safeNavigate).toHaveBeenCalledWith({}, 'LeaveRequest');
});

test('a pending appeal can be withdrawn from request progress', async () => {
  jest.mocked(listMyLeaveRequests).mockResolvedValueOnce([]);
  jest.mocked(listCourseAppeals).mockResolvedValue([
    {
      id: 'a1',
      courseId: 'c1',
      courseName: '資料庫系統',
      title: '成績核對',
      body: 'x',
      status: 'pending',
      teacherNote: '',
      createdAt: '2026-12-11T02:00:00Z',
    },
  ] as never);
  const view = render(<RequestProgressScreen navigation={{}} />);
  fireEvent.press(await view.findByTestId('appeal-withdraw-a1'));
  await act(async () => {
    fireEvent.press(view.getByTestId('appeal-withdraw-confirm'));
  });
  expect(withdrawCourseAppeal).toHaveBeenCalledWith('a1');
  expect(view.getByText('申訴處理結果')).toBeTruthy();
});

test.each([
  [{ 'off-1': true }, '此課程老師'],
  [{}, '學校'],
])('a pending appeal names who handles it (%j → %s)', async (assigned, handler) => {
  jest.mocked(listMyLeaveRequests).mockResolvedValueOnce([]);
  jest.mocked(loadAppealTeacherStatus).mockResolvedValueOnce(assigned);
  jest.mocked(listCourseAppeals).mockResolvedValue([
    {
      id: 'a1',
      courseId: 'c1',
      courseName: '資料庫系統',
      offeringId: 'off-1',
      title: '成績核對',
      body: 'x',
      status: 'pending',
      teacherNote: '',
      createdAt: '2026-12-11T02:00:00Z',
    },
  ] as never);
  const view = render(<RequestProgressScreen navigation={{}} />);
  await view.findByText('處理對象');
  expect(loadAppealTeacherStatus).toHaveBeenCalledWith('pu', ['off-1']);
  expect(view.getByText(handler)).toBeTruthy();
});
