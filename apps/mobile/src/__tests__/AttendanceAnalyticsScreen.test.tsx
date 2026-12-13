import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import AttendanceAnalyticsScreen from '../screens/AttendanceAnalyticsScreen';
import { getStudentAnalytics, getTeacherAnalytics } from '../services/smartAttendanceEngine';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../hooks/useReducedMotion', () => ({ useReducedMotion: () => true }));
jest.mock('react-native-safe-area-context', () => ({ useSafeAreaInsets: () => ({ top: 0, bottom: 0 }) }));
jest.mock('../hooks/usePermissions', () => ({ usePermissions: () => ({ isTeacher: true }) }));
jest.mock('../services/smartAttendanceEngine', () => ({
  getStudentAnalytics: jest.fn(),
  getTeacherAnalytics: jest.fn(),
}));

test('a failed analytics read shows its own state with retry instead of a blank page', async () => {
  (getTeacherAnalytics as jest.Mock).mockRejectedValueOnce(new Error('permission-denied'));
  const goBack = jest.fn();
  const view = render(<AttendanceAnalyticsScreen navigation={{ goBack }} route={{ params: { courseId: 'c1' } }} />);
  expect(await view.findByText('尚未取得出席分析')).toBeTruthy();
  expect(view.getByText('permission-denied')).toBeTruthy();
  expect(view.getByText('班級出席分析')).toBeTruthy();
  fireEvent.press(view.getByText('返回點名管理'));
  expect(goBack).toHaveBeenCalled();
  (getTeacherAnalytics as jest.Mock).mockResolvedValueOnce({
    averageAttendanceRate: 90,
    totalSessions: 3,
    riskStudents: [],
    attendanceTrend: [],
  });
  await act(async () => fireEvent.press(view.getByText('重新讀取')));
  expect(view.queryByText('尚未取得出席分析')).toBeNull();
});

test('students see their own analysis title', async () => {
  (getStudentAnalytics as jest.Mock).mockResolvedValueOnce(null);
  const view = render(<AttendanceAnalyticsScreen navigation={{}} route={{ params: { isTeacher: false } }} />);
  expect(await view.findByText('我的出席分析')).toBeTruthy();
  expect(view.getByText('尚未取得出席分析')).toBeTruthy();
});
