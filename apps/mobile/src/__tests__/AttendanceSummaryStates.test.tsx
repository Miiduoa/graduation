import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AttendanceScreen } from '../screens/AttendanceScreen';
import * as engine from '../services/smartAttendanceEngine';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../ui/navigationTheme', () => ({
  TAB_BAR_CONTENT_BOTTOM_PADDING: 0,
  useTabBarContentBottomPadding: () => 0,
}));
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: { uid: 'student' } }) }));
// Students are routed to MyAttendanceHistoryScreen; the local summary workspace
// (and its non-teacher branch) is only reached by staff such as a non-teaching admin.
jest.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({ isTeacher: false, isAdmin: true, isDepartmentHead: false }),
}));
jest.mock('../services/gamificationEngine', () => ({ earnXP: jest.fn() }));
jest.mock('../services/smartAttendanceEngine', () => ({
  getAttendanceCourses: jest.fn(),
  getActiveSessions: jest.fn(async () => []),
  getActiveSessionsForStudent: jest.fn(async () => []),
  getAllSessions: jest.fn(async () => []),
  createSession: jest.fn(),
  getStudentAnalytics: jest.fn(async () => ({ overallRate: 0 })),
  getLeaveRequests: jest.fn(async () => []),
  submitLeaveRequest: jest.fn(),
  reviewLeaveRequest: jest.fn(),
  getModeName: jest.fn(() => ''),
  getModeIcon: jest.fn(() => 'qr-code-outline'),
  getHighRiskStudents: jest.fn(async () => []),
  getAdminAnalytics: jest.fn(async () => null),
}));

const navigation = { navigate: jest.fn(), goBack: jest.fn() };

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(console, 'error').mockImplementation(() => {});
});

test('a failed read shows 出席摘要尚未更新 and retries without showing an empty summary', async () => {
  jest.mocked(engine.getAttendanceCourses).mockRejectedValueOnce(new Error('offline'));
  render(<AttendanceScreen navigation={navigation} />);
  expect(await screen.findByText('出席摘要尚未更新')).toBeTruthy();
  expect(screen.queryByText('尚未取得出席資料')).toBeNull();
  jest.mocked(engine.getAttendanceCourses).mockResolvedValueOnce([]);
  fireEvent.press(screen.getByText('重新讀取'));
  expect(await screen.findByText('尚未取得出席資料')).toBeTruthy();
  expect(screen.queryByText('出席摘要尚未更新')).toBeNull();
});

test('no attendance courses shows 尚未取得出席資料 with a way back to 課務', async () => {
  jest.mocked(engine.getAttendanceCourses).mockResolvedValueOnce([]);
  render(<AttendanceScreen navigation={navigation} />);
  expect(await screen.findByText('尚未取得出席資料')).toBeTruthy();
  expect(screen.queryByText(/請先登入 E 校園帳號/)).toBeNull();
  expect(screen.getByRole('button', { name: '返回課務' }).props.accessibilityHint).toBe(
    '完成學校帳號連結並取得修課資料後，再查看出席摘要',
  );
  fireEvent.press(screen.getByText('返回課務'));
  expect(navigation.navigate).toHaveBeenCalledWith('LearnHome');
});
