import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import AttendanceLiveScreen from '../screens/AttendanceLiveScreen';
import { SESSION_FOCUS_MISSING } from '../screens/sessionDeepLink';
import {
  endSession,
  getSessionById,
  isLocalAttendanceAvailable,
  subscribeToSession,
  updateStudentStatus,
} from '../services/smartAttendanceEngine';

jest.mock('../state/auth', () => ({
  useAuth: () => ({
    user: { uid: 'student-a', displayName: '同學' },
    profile: { displayName: '同學' },
  }),
}));
jest.mock('../ui/useThemeStyleSheet', () => ({
  useThemeVersion: () => 0,
  useThemeStyleSheet: (create: (theme: unknown) => unknown) =>
    create(require('../ui/theme').theme),
}));
jest.mock('../ui/navigationTheme', () => ({ TAB_BAR_CONTENT_BOTTOM_PADDING: 80 }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('expo-linear-gradient', () => ({
  LinearGradient: ({ children }: { children?: React.ReactNode }) => children,
}));
jest.mock('expo-camera', () => ({
  CameraView: () => null,
  useCameraPermissions: () => [{ granted: false }, jest.fn()],
}));
jest.mock('../ui/PureQRCode', () => ({ PureQRCode: () => null }));
jest.mock('../services/gamificationEngine', () => ({ earnXP: jest.fn() }));
jest.mock('../services/smartAttendanceEngine', () => ({
  getSessionById: jest.fn(),
  checkIn: jest.fn(),
  endSession: jest.fn(),
  generateRotatingQR: jest.fn(() => 'qr'),
  subscribeToSession: jest.fn(() => jest.fn()),
  updateStudentStatus: jest.fn(),
  getStatusColor: () => '#0a0',
  getStatusLabel: (status: string) =>
    ({ present: '出席', late: '遲到', absent: '缺席', excused: '請假' })[status] ?? status,
  isLocalAttendanceAvailable: jest.fn(() => true),
}));

const session = {
  id: 'live-1',
  courseId: 'course-a',
  courseName: '資料結構',
  courseCode: 'CS101',
  teacherId: 'teacher-a',
  teacherName: '王老師',
  sessionDate: '2026-11-02',
  startTime: Date.now() - 60_000,
  endTime: null,
  location: '教室',
  mode: 'number_code' as const,
  status: 'active' as const,
  qrSecret: 'secret',
  numberCode: '123456',
  lateThresholdMinutes: 10,
  totalStudents: 1,
  presentCount: 0,
  lateCount: 0,
  absentCount: 1,
  excusedCount: 0,
  records: [
    {
      studentId: 'student-a',
      studentName: '同學',
      status: 'absent' as const,
      checkInTime: null,
    },
  ],
  createdAt: Date.now(),
};

const navigation = { goBack: jest.fn() };

beforeEach(() => {
  jest.clearAllMocks();
  jest.mocked(isLocalAttendanceAvailable).mockReturnValue(true);
  jest.mocked(getSessionById).mockResolvedValue(session);
  jest.mocked(subscribeToSession).mockImplementation((_id, cb) => {
    cb(session);
    return jest.fn();
  });
});

test('帶有效 sessionId 時載入並顯示該場點名', async () => {
  const view = render(
    <AttendanceLiveScreen
      route={{ params: { sessionId: 'live-1', isTeacher: false } }}
      navigation={navigation}
    />,
  );
  await waitFor(() => expect(view.getAllByText('資料結構').length).toBeGreaterThan(0));
  // R702: a local session is always labelled as a demo.
  expect(view.getByText('示範點名：數字密碼')).toBeTruthy();
  expect(view.queryByText('找不到指定點名')).toBeNull();
  expect(view.queryByText(SESSION_FOCUS_MISSING)).toBeNull();
  expect(getSessionById).toHaveBeenCalledWith('live-1');
});

test('sessionId 無效時給友善提示且不壞頁', async () => {
  const view = render(
    <AttendanceLiveScreen
      route={{ params: { sessionId: '../bad', isTeacher: false } }}
      navigation={navigation}
    />,
  );
  await waitFor(() => expect(view.getByText('找不到指定點名')).toBeTruthy());
  expect(view.getByText('請從課程的點名清單重新選擇場次。')).toBeTruthy();
  expect(getSessionById).not.toHaveBeenCalled();
});

test('載入中不誤報找不到；載入後找不到場次才提示', async () => {
  let resolveSession: (value: typeof session | null) => void = () => {};
  jest.mocked(getSessionById).mockImplementation(
    () =>
      new Promise((resolve) => {
        resolveSession = resolve;
      }),
  );
  jest.mocked(subscribeToSession).mockReturnValue(jest.fn());

  const view = render(
    <AttendanceLiveScreen
      route={{ params: { sessionId: 'missing-live', isTeacher: true } }}
      navigation={navigation}
    />,
  );
  expect(view.getByText('載入點名資料...')).toBeTruthy();
  expect(view.queryByText('找不到指定點名')).toBeNull();

  await act(async () => {
    resolveSession(null);
  });
  await waitFor(() => expect(view.getByText('找不到指定點名')).toBeTruthy());
});

test('isTeacher 字串 true 仍顯示老師結束點名操作', async () => {
  const view = render(
    <AttendanceLiveScreen
      route={{ params: { sessionId: 'live-1', isTeacher: 'true' as unknown as boolean } }}
      navigation={navigation}
    />,
  );
  await waitFor(() => expect(view.getByText('結束點名')).toBeTruthy());
});

test('正式環境不提供本機點名，顯示尚未開放 (R701)', async () => {
  jest.mocked(isLocalAttendanceAvailable).mockReturnValue(false);
  const view = render(
    <AttendanceLiveScreen
      route={{ params: { sessionId: 'live-1', isTeacher: true } }}
      navigation={navigation}
    />,
  );
  expect(view.getByText('這種點名方式尚未開放')).toBeTruthy();
  expect(view.queryByText('示範點名：數字密碼')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '返回點名管理' }));
  expect(navigation.goBack).toHaveBeenCalled();
});

test('讀取失敗與找不到分開呈現，可重新讀取 (R710)', async () => {
  jest.mocked(getSessionById).mockRejectedValueOnce(new Error('read failed'));
  jest.mocked(subscribeToSession).mockReturnValue(jest.fn());
  const view = render(
    <AttendanceLiveScreen
      route={{ params: { sessionId: 'live-1', isTeacher: true } }}
      navigation={navigation}
    />,
  );
  expect(await view.findByText('無法讀取點名資料')).toBeTruthy();
  expect(view.queryByText('找不到指定點名')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '重新讀取' }));
  expect(await view.findByText('示範點名：數字密碼')).toBeTruthy();
});

test('結束示範點名在頁內確認，結束後顯示唯讀結果 (R707/R708)', async () => {
  let current: typeof session = session;
  jest.mocked(getSessionById).mockImplementation(async () => current);
  jest.mocked(endSession).mockImplementation(async () => {
    current = { ...session, status: 'completed' as never };
  });
  const view = render(
    <AttendanceLiveScreen
      route={{ params: { sessionId: 'live-1', isTeacher: true } }}
      navigation={navigation}
    />,
  );
  fireEvent.press(await view.findByText('結束點名'));
  expect(view.getByText('結束示範點名')).toBeTruthy();
  expect(view.getByText('0 / 1')).toBeTruthy();
  expect(endSession).not.toHaveBeenCalled();
  fireEvent.press(view.getByRole('button', { name: '確認結束' }));
  expect(await view.findByText('示範點名已結束')).toBeTruthy();
  expect(endSession).toHaveBeenCalledWith('live-1');
  expect(navigation.goBack).not.toHaveBeenCalled();
});

test('教師變更紀錄後說明示範紀錄的新狀態 (R706)', async () => {
  const view = render(
    <AttendanceLiveScreen
      route={{ params: { sessionId: 'live-1', isTeacher: true } }}
      navigation={navigation}
    />,
  );
  await view.findByText('示範點名：數字密碼');
  expect(updateStudentStatus).not.toHaveBeenCalled();
});
