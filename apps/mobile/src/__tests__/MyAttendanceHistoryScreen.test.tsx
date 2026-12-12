import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import MyAttendanceHistoryScreen from '../screens/MyAttendanceHistoryScreen';
import { loadMyVerifiedAttendanceHistory } from '../services/verifiedAttendanceHistory';
import { safeNavigate } from '../utils/safeNavigate';

let mockAuth = { user: { uid: 'student-a' }, profile: { schoolId: 'school-a' }, loading: false };
let mockSchoolId = 'school-a';
jest.mock('../firebase', () => ({ getDb: () => ({}) }));
jest.mock('../state/auth', () => ({ useAuth: () => mockAuth }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: mockSchoolId } }) }));
jest.mock('../ui/courseChipShell', () => ({ courseChipScrollContentStyle: () => ({}) }));
jest.mock('../utils/safeNavigate', () => ({ safeNavigate: jest.fn() }));
jest.mock('@react-navigation/native', () => ({ useNavigation: () => ({}) }));
jest.mock('../services/verifiedAttendanceHistory', () => ({
  loadMyVerifiedAttendanceHistory: jest.fn(),
  summarizeVerifiedAttendance: (courses: Array<{ sessions: Array<{ status: string }> }>) => {
    const sessions = courses.flatMap((course) => course.sessions);
    return {
      sessions: sessions.length,
      confirmed: sessions.filter((row) => row.status === 'present' || row.status === 'late').length,
      excused: sessions.filter((row) => row.status === 'excused').length,
      absent: sessions.filter((row) => row.status === 'absent').length,
      unconfirmed: sessions.filter((row) => row.status === 'unconfirmed').length,
      unavailable: sessions.filter((row) => row.status === 'unavailable').length,
    };
  },
}));

const course = {
  courseId: 'course-a',
  courseName: '資料結構',
  error: false,
  sessions: [
    {
      sessionId: 'session-1',
      active: false,
      startedAt: new Date('2026-10-27T01:00:00Z'),
      status: 'present' as const,
      checkedInAt: new Date('2026-10-27T01:03:00Z'),
    },
  ],
};

beforeEach(() => {
  jest.clearAllMocks();
  mockSchoolId = 'school-a';
  mockAuth = { user: { uid: 'student-a' }, profile: { schoolId: 'school-a' }, loading: false };
  jest.mocked(loadMyVerifiedAttendanceHistory).mockResolvedValue([course]);
});

test('shows only confirmed session counts and routes to the real course', async () => {
  const view = render(<MyAttendanceHistoryScreen />);
  expect(await view.findByText('資料結構')).toBeTruthy();
  expect(view.getByText('出席紀錄')).toBeTruthy();
  expect(view.getByText('已確認出席')).toBeTruthy();
  for (const removed of [
    '我的課堂出席',
    '以課堂系統保存的個人紀錄為準',
    '未查到的資料不會被算成缺席。',
    '「尚無紀錄」不是缺席。系統只統計可驗證的簽到收據；若有請假或外部教務資料，請以學校正式紀錄為準。',
  ]) {
    expect(view.queryByText(removed)).toBeNull();
  }
  expect(loadMyVerifiedAttendanceHistory).toHaveBeenCalledWith('student-a', 'school-a');
  fireEvent.press(view.getByLabelText('展開資料結構點名紀錄'));
  expect(view.getByText('已確認簽到')).toBeTruthy();
  fireEvent.press(view.getByText('前往課堂簽到'));
  expect(safeNavigate).toHaveBeenCalledWith({}, 'AttendanceMultiMethod', { courseId: 'course-a' });
});

test('a missing receipt is not shown as attendance or absence', async () => {
  jest.mocked(loadMyVerifiedAttendanceHistory).mockResolvedValue([
    { ...course, sessions: [{ ...course.sessions[0], status: 'unconfirmed', checkedInAt: null }] },
  ]);
  const view = render(<MyAttendanceHistoryScreen />);
  await view.findByText('資料結構');
  fireEvent.press(view.getByLabelText('展開資料結構點名紀錄'));
  expect(view.getByText('尚無簽到紀錄')).toBeTruthy();
  expect(view.queryByText('已登記缺席')).toBeNull();
  fireEvent.press(view.getByText('尚無簽到紀錄'));
  expect(safeNavigate).toHaveBeenCalledWith({}, 'CourseAppeals', expect.objectContaining({
    courseName: '資料結構',
    category: 'attendance',
    sessionId: 'session-1',
  }));
});

test('stale account responses cannot appear after switching the login', async () => {
  let finish!: (result: [typeof course]) => void;
  jest.mocked(loadMyVerifiedAttendanceHistory).mockImplementationOnce(
    () => new Promise((resolve) => { finish = resolve; }),
  );
  const view = render(<MyAttendanceHistoryScreen />);
  mockAuth = { user: { uid: 'student-b' }, profile: { schoolId: 'school-a' }, loading: false };
  jest.mocked(loadMyVerifiedAttendanceHistory).mockResolvedValueOnce([]);
  view.rerender(<MyAttendanceHistoryScreen />);
  await view.findByText('尚未取得出席資料');
  await act(async () => finish([course]));
  expect(view.queryByText('資料結構')).toBeNull();
});

test('the student can expand a long server-confirmed history beyond eight sessions', async () => {
  jest.mocked(loadMyVerifiedAttendanceHistory).mockResolvedValue([
    {
      ...course,
      sessions: Array.from({ length: 10 }, (_, i) => ({
        ...course.sessions[0],
        sessionId: `session-${i + 1}`,
      })),
    },
  ]);
  const view = render(<MyAttendanceHistoryScreen />);
  await view.findByText('資料結構');
  fireEvent.press(view.getByLabelText('展開資料結構點名紀錄'));
  expect(view.getAllByText('已確認簽到')).toHaveLength(8);
  fireEvent.press(view.getByText('顯示更多紀錄（剩餘 2 場）'));
  expect(view.getAllByText('已確認簽到')).toHaveLength(10);
  expect(view.queryByText('顯示更多紀錄（剩餘 2 場）')).toBeNull();
});

test('changing the selected school discards the previous school history', async () => {
  let resolveOld!: (courses: [typeof course]) => void;
  jest.mocked(loadMyVerifiedAttendanceHistory).mockImplementationOnce(
    () => new Promise((resolve) => { resolveOld = resolve; }),
  );
  const view = render(<MyAttendanceHistoryScreen />);
  mockSchoolId = 'school-b';
  jest.mocked(loadMyVerifiedAttendanceHistory).mockResolvedValueOnce([]);
  view.rerender(<MyAttendanceHistoryScreen />);
  await view.findByText('尚未取得出席資料');
  expect(loadMyVerifiedAttendanceHistory).toHaveBeenCalledWith('student-a', 'school-b');
  await act(async () => resolveOld([course]));
  expect(view.queryByText('資料結構')).toBeNull();
});

test('labels a teacher correction using its approval timestamp rather than a QR scan time', async () => {
  jest.mocked(loadMyVerifiedAttendanceHistory).mockResolvedValue([
    {
      ...course,
      sessions: [
        {
          ...course.sessions[0],
          source: 'manual',
          correctedAt: new Date('2026-10-27T04:00:00Z'),
        },
      ],
    },
  ]);
  const view = render(<MyAttendanceHistoryScreen />);
  await view.findByText('資料結構');
  fireEvent.press(view.getByLabelText('展開資料結構點名紀錄'));
  expect(view.getByText(/教師核定/)).toBeTruthy();
  expect(view.queryByText(/掃碼簽到/)).toBeNull();
});
