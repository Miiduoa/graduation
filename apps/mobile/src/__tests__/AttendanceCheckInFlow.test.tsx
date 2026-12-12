import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { Alert } from 'react-native';
import type { AttendanceReceipt } from '@campus/shared/src/attendanceReliability';
import ClassCheckInScreen from '../screens/attendance/ClassCheckInScreen';
import AttendanceResultScreen from '../screens/attendance/AttendanceResultScreen';
import { joinClassroomAttendance } from '../services/liveAttendance';
import { safeNavigate } from '../utils/safeNavigate';

jest.mock('@react-navigation/native', () => ({ useIsFocused: () => true }));
const mockRequestCamera = jest.fn();
const mockSession = {
  session: {
    active: true,
    teacherId: 'teacher',
    attendeeCount: 0,
    reactions: { understood: 0, partial: 0, confused: 0 },
  } as Record<string, unknown> | null,
  loading: false,
  isTeacher: false,
  canAttend: true,
  qrToken: null,
  qrExpiresAt: null,
  joined: false,
  receipt: null as AttendanceReceipt | null,
  error: null as string | null,
  refresh: jest.fn(),
};
jest.mock('../firebase', () => ({
  getDb: () => ({}),
  getFunctionsInstance: () => ({}),
  isFirebaseMockMode: () => false,
}));
jest.mock('../state/auth', () => ({
  useAuth: () => ({ user: { uid: 'student' }, profile: { schoolId: 'school' }, loading: false }),
}));
jest.mock('../hooks/useClassroomSession', () => ({ useClassroomSession: () => mockSession }));
jest.mock('../services/liveAttendance', () => ({
  ...jest.requireActual('../services/liveAttendance'),
  joinClassroomAttendance: jest.fn(),
}));
jest.mock('../utils/safeNavigate', () => ({ safeNavigate: jest.fn() }));
jest.mock('expo-camera', () => ({
  CameraView: 'CameraView',
  useCameraPermissions: () => [{ granted: false, canAskAgain: false }, mockRequestCamera],
}));

const route = { params: { groupId: 'course', sessionId: 'session', groupName: '資料庫系統' } };
const receipt: AttendanceReceipt = {
  status: 'present',
  checkedInAt: '2026-12-11T02:05:00.000Z',
  correctedAt: null,
  source: 'qr',
};

beforeEach(() => {
  jest.clearAllMocks();
  mockSession.session = {
    active: true,
    teacherId: 'teacher',
    attendeeCount: 0,
    reactions: { understood: 0, partial: 0, confused: 0 },
  };
  mockSession.loading = false;
  mockSession.receipt = null;
  mockSession.error = null;
  mockSession.canAttend = true;
  mockSession.isTeacher = false;
  mockRequestCamera.mockResolvedValue({ granted: false });
});

test('the open session shows the check-in form and keeps 確認簽到 disabled until a code exists', () => {
  const view = render(<ClassCheckInScreen route={route} navigation={{ replace: jest.fn() }} />);
  expect(view.getByText('課堂點名')).toBeTruthy();
  expect(view.getByText('資料庫系統')).toBeTruthy();
  expect(view.getByText('點名進行中')).toBeTruthy();
  expect(view.getByText('輸入點名碼')).toBeTruthy();
  fireEvent.press(view.getByTestId('class-check-in-submit'));
  expect(joinClassroomAttendance).not.toHaveBeenCalled();
  for (const removed of ['— 或 —', '手動輸入密碼', '開啟掃描器', '簽到成功']) {
    expect(view.queryByText(removed)).toBeNull();
  }
});

test('an expired code shows 簽到碼已到期 and never claims success', async () => {
  jest
    .mocked(joinClassroomAttendance)
    .mockRejectedValueOnce(Object.assign(new Error('x'), { code: 'functions/deadline-exceeded' }));
  const view = render(<ClassCheckInScreen route={route} navigation={{ replace: jest.fn() }} />);
  fireEvent.changeText(view.getByPlaceholderText('請輸入教師提供的簽到碼'), 'token-1234567890abc');
  await act(async () => {
    fireEvent.press(view.getByTestId('class-check-in-submit'));
  });
  expect(joinClassroomAttendance).toHaveBeenCalledWith(
    {},
    { groupId: 'course', sessionId: 'session', qrToken: 'token-1234567890abc' },
  );
  expect(view.getByText('簽到碼已到期')).toBeTruthy();
  expect(view.queryByText('簽到完成')).toBeNull();
});

test('a lost response stays 待確認 until the server receipt arrives, then opens the result', async () => {
  jest.mocked(joinClassroomAttendance).mockRejectedValueOnce(new Error('network'));
  const replace = jest.fn();
  const view = render(<ClassCheckInScreen route={route} navigation={{ replace }} />);
  fireEvent.changeText(view.getByPlaceholderText('請輸入教師提供的簽到碼'), 'token-1234567890abc');
  await act(async () => {
    fireEvent.press(view.getByTestId('class-check-in-submit'));
  });
  expect(view.getByText('課堂簽到待確認')).toBeTruthy();
  expect(replace).not.toHaveBeenCalled();
  mockSession.receipt = receipt;
  view.rerender(<ClassCheckInScreen route={route} navigation={{ replace }} />);
  expect(replace).toHaveBeenCalledWith('AttendanceResult', {
    groupId: 'course',
    sessionId: 'session',
    groupName: '資料庫系統',
  });
});

test('a closed session offers an attendance appeal instead of the form', () => {
  mockSession.session = { ...mockSession.session, active: false };
  const view = render(<ClassCheckInScreen route={route} navigation={{}} />);
  expect(view.getByText('課堂已停止簽到')).toBeTruthy();
  expect(view.queryByTestId('class-check-in-code')).toBeNull();
  fireEvent.press(view.getByText('提出出席申訴'));
  expect(safeNavigate).toHaveBeenCalledWith({}, 'CourseAppeals', {
    courseName: '資料庫系統',
    category: 'attendance',
    sessionId: 'session',
  });
});

test('read failure, missing session and no-access states are distinct', () => {
  mockSession.session = null;
  mockSession.error = 'denied';
  const view = render(<ClassCheckInScreen route={route} navigation={{}} />);
  expect(view.getByText('目前無法讀取課堂簽到')).toBeTruthy();
  mockSession.error = null;
  view.rerender(<ClassCheckInScreen route={route} navigation={{}} />);
  expect(view.getByText('目前沒有進行中的課堂')).toBeTruthy();
  mockSession.session = { active: true, teacherId: 'teacher' };
  mockSession.canAttend = false;
  view.rerender(<ClassCheckInScreen route={route} navigation={{}} />);
  expect(view.getByText('這個入口尚未開放簽到')).toBeTruthy();
});

test('camera denial is an inline state, not an alert', async () => {
  const alert = jest.spyOn(Alert, 'alert');
  const view = render(<ClassCheckInScreen route={route} navigation={{}} />);
  await act(async () => {
    fireEvent.press(view.getByText('掃描 QR Code'));
  });
  expect(view.getByText('相機尚未開放')).toBeTruthy();
  expect(alert).not.toHaveBeenCalled();
});

test('the result screen renders only from a server receipt', () => {
  const view = render(<AttendanceResultScreen route={route} navigation={{}} />);
  expect(view.getByText('點名結果')).toBeTruthy();
  expect(view.getByText('課堂簽到待確認')).toBeTruthy();
  expect(view.getByText('尚未收到簽到收據')).toBeTruthy();
  expect(view.queryByText('簽到完成')).toBeNull();
  mockSession.receipt = receipt;
  view.rerender(<AttendanceResultScreen route={route} navigation={{}} />);
  expect(view.getByText('簽到完成')).toBeTruthy();
  expect(view.getByText('12/11')).toBeTruthy();
  expect(view.getByText('10:05')).toBeTruthy();
  expect(view.getByText('已出席')).toBeTruthy();
  fireEvent.press(view.getByText('出席紀錄'));
  expect(safeNavigate).toHaveBeenCalledWith({}, 'MyAttendanceHistory');
});

test('an excused receipt reads 教師已核定請假 and links to the leave progress', () => {
  mockSession.receipt = {
    status: 'excused',
    checkedInAt: null,
    correctedAt: '2026-12-11T03:00:00.000Z',
    source: 'manual',
  };
  const view = render(<AttendanceResultScreen route={route} navigation={{}} />);
  expect(view.getByText('教師已核定請假')).toBeTruthy();
  expect(view.getByText('已登記請假')).toBeTruthy();
  fireEvent.press(view.getByText('查看請假進度'));
  expect(safeNavigate).toHaveBeenCalledWith({}, 'RequestProgress');
});
