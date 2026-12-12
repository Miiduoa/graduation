import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { RefreshControl, Text } from 'react-native';
import TeacherTodayScreen from '../screens/TeacherTodayScreen';
import { loadTeacherHome } from '../data/teacherHome';
import { startAttendanceSession } from '../data/courseSpaceSource';
import { safeNavigate } from '../utils/safeNavigate';

let mockAuth = {
  user: { uid: 'teacher-a' },
  profile: { schoolId: 'school-a', role: 'teacher', roleGroup: 'teacher' },
};
jest.mock('../state/auth', () => ({ useAuth: () => mockAuth }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: 'school-a' } }) }));
jest.mock('../data/teacherHome', () => ({ loadTeacherHome: jest.fn() }));
jest.mock('../data/courseSpaceSource', () => ({ startAttendanceSession: jest.fn() }));
jest.mock('../utils/safeNavigate', () => ({ safeNavigate: jest.fn() }));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 80 }));
jest.mock('expo-crypto', () => ({ randomUUID: () => 'attendance-request-1' }));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => ({}),
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
}));

function result(name = '教師 A 的課程') {
  return {
    courses: [{ id: name, groupId: name, name, role: 'instructor' }],
    tasks: [],
  };
}
const liveQr = {
  success: true,
  active: true,
  sessionId: 'live-1',
  qrToken: 'A'.repeat(43),
  qrExpiresAt: '2099-01-01T00:00:00.000Z',
} as const;
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth = {
    user: { uid: 'teacher-a' },
    profile: { schoolId: 'school-a', role: 'teacher', roleGroup: 'teacher' },
  };
  jest.mocked(loadTeacherHome).mockResolvedValue(result());
});

test('replacing the account immediately hides the previous teacher course and ignores late responses', async () => {
  const lateA = deferred<ReturnType<typeof result>>();
  const loadB = deferred<ReturnType<typeof result>>();
  const view = render(<TeacherTodayScreen />);
  await view.findByText('教師 A 的課程');
  jest
    .mocked(loadTeacherHome)
    .mockReturnValueOnce(lateA.promise)
    .mockReturnValueOnce(loadB.promise);
  fireEvent(view.UNSAFE_getByType(RefreshControl), 'refresh');
  mockAuth = { ...mockAuth, user: { uid: 'teacher-b' } };
  view.rerender(<TeacherTodayScreen />);
  expect(view.queryByText('教師 A 的課程')).toBeNull();
  await act(async () => {
    lateA.resolve(result('過期回應'));
  });
  expect(view.queryByText('過期回應')).toBeNull();
  await act(async () => {
    loadB.resolve(result('教師 B 的課程'));
  });
  expect(view.getByText('教師 B 的課程')).toBeTruthy();
});

test('changing school under the same account cannot keep previous school results', async () => {
  const pending = deferred<ReturnType<typeof result>>();
  const view = render(<TeacherTodayScreen />);
  await view.findByText('教師 A 的課程');
  jest.mocked(loadTeacherHome).mockReturnValueOnce(pending.promise);
  mockAuth = { ...mockAuth, profile: { ...mockAuth.profile, schoolId: 'school-b' } };
  view.rerender(<TeacherTodayScreen />);
  expect(view.queryByText('教師 A 的課程')).toBeNull();
  await act(async () => {
    pending.resolve(result('新學校課程'));
  });
  expect(loadTeacherHome).toHaveBeenLastCalledWith('teacher-a', 'school-b');
  expect(view.getByText('新學校課程')).toBeTruthy();
});

test('the first load shows the course skeleton, and the pull indicator only follows a pull', async () => {
  const first = deferred<ReturnType<typeof result>>();
  jest.mocked(loadTeacherHome).mockReturnValueOnce(first.promise);
  const view = render(<TeacherTodayScreen />);
  expect(view.getByLabelText('正在讀取教學資料')).toHaveAccessibilityState({ busy: true });
  expect(view.UNSAFE_getByType(RefreshControl).props.refreshing).toBe(false);
  await act(async () => {
    first.resolve(result());
  });
  expect(view.getByText('教師 A 的課程')).toBeTruthy();
  const pulled = deferred<ReturnType<typeof result>>();
  jest.mocked(loadTeacherHome).mockReturnValueOnce(pulled.promise);
  fireEvent(view.UNSAFE_getByType(RefreshControl), 'refresh');
  expect(view.UNSAFE_getByType(RefreshControl).props.refreshing).toBe(true);
  await act(async () => {
    pulled.resolve(result());
  });
  expect(view.UNSAFE_getByType(RefreshControl).props.refreshing).toBe(false);
});

test('a refresh permission failure removes old actions and offers a retry', async () => {
  const view = render(<TeacherTodayScreen />);
  await view.findByText('教師 A 的課程');
  jest.mocked(loadTeacherHome).mockRejectedValueOnce(new Error('permission-denied'));
  fireEvent(view.UNSAFE_getByType(RefreshControl), 'refresh');
  await view.findByText('教學資料尚未取得');
  expect(view.getByText('請確認登入狀態與連線後重新讀取。')).toBeTruthy();
  expect(view.queryByText('教師 A 的課程')).toBeNull();
  expect(view.queryByText('尚未加入授課課程')).toBeNull();
  fireEvent.press(view.getByText('重新讀取'));
  await view.findByText('教師 A 的課程');
});

test('starting attendance prevents duplicate taps, retries the same request and opens only the confirmed session', async () => {
  const attempt = deferred<Awaited<ReturnType<typeof startAttendanceSession>>>();
  jest.mocked(startAttendanceSession).mockReturnValueOnce(attempt.promise);
  const view = render(<TeacherTodayScreen />);
  const button = await view.findByRole('button', { name: '教師 A 的課程，開始點名' });
  fireEvent.press(button);
  fireEvent.press(button);
  expect(startAttendanceSession).toHaveBeenCalledTimes(1);
  expect(view.getByText('正在開始課堂點名')).toBeTruthy();
  expect(safeNavigate).not.toHaveBeenCalled();
  await act(async () => {
    attempt.reject(new Error('timeout'));
  });
  await view.findByText('「教師 A 的課程」的點名尚未確認開始，請確認連線後再試。');
  expect(view.getByText('點名尚未確認開始')).toBeTruthy();
  jest.mocked(startAttendanceSession).mockResolvedValueOnce(liveQr);
  fireEvent.press(view.getByRole('button', { name: '教師 A 的課程，開始點名' }));
  await waitFor(() =>
    expect(safeNavigate).toHaveBeenCalledWith({}, 'Classroom', {
      groupId: '教師 A 的課程',
      groupName: '教師 A 的課程',
      sessionId: 'live-1',
    }),
  );
  expect(jest.mocked(startAttendanceSession).mock.calls[0][0]).toEqual({
    courseSpaceId: '教師 A 的課程',
    requestId: 'attendance-request-1',
    qrExpiryMinutes: 10,
  });
  expect(jest.mocked(startAttendanceSession).mock.calls[0][0]).toEqual(
    jest.mocked(startAttendanceSession).mock.calls[1][0],
  );
});

test('a late attendance response after account switch never opens the old teacher session', async () => {
  const pending = deferred<Awaited<ReturnType<typeof startAttendanceSession>>>();
  jest.mocked(startAttendanceSession).mockReturnValueOnce(pending.promise);
  const view = render(<TeacherTodayScreen />);
  fireEvent.press(await view.findByRole('button', { name: '教師 A 的課程，開始點名' }));
  mockAuth = { ...mockAuth, user: { uid: 'teacher-b' } };
  jest.mocked(loadTeacherHome).mockResolvedValueOnce(result('教師 B 的課程'));
  view.rerender(<TeacherTodayScreen />);
  await view.findByText('教師 B 的課程');
  await act(async () => {
    pending.resolve({ ...liveQr, sessionId: 'old-live' });
  });
  expect(safeNavigate).not.toHaveBeenCalled();
});

test('a workspace gradebook link retains its data source when other LMS providers are configured', async () => {
  const view = render(<TeacherTodayScreen />);
  fireEvent.press(await view.findByRole('button', { name: '教師 A 的課程，成績簿' }));
  expect(safeNavigate).toHaveBeenCalledWith({}, 'CourseGradebook', {
    groupId: '教師 A 的課程',
    groupName: '教師 A 的課程',
    sourceSystem: 'workspace',
  });
});

test('separates teaching todos from grading under matching section titles', async () => {
  jest.mocked(loadTeacherHome).mockResolvedValueOnce({
    courses: [{ id: 'course-a', groupId: 'course-a', name: '教師 A 的課程', role: 'instructor' }],
    tasks: [
      {
        id: 'live-1',
        kind: 'live',
        title: '進行中點名',
        subtitle: '',
        groupId: 'course-a',
        groupName: '教師 A 的課程',
        sessionId: 'live-1',
        priority: 1,
      },
      {
        id: 'group-1',
        kind: 'group',
        title: '課程動態提醒',
        subtitle: '',
        groupId: 'course-a',
        groupName: '教師 A 的課程',
        priority: 2,
      },
      {
        id: 'grade-1',
        kind: 'assignment',
        title: '作業二待批改',
        subtitle: '',
        groupId: 'course-a',
        groupName: '教師 A 的課程',
        priority: 3,
      },
    ],
  });

  const view = render(<TeacherTodayScreen />);
  await view.findByRole('header', { name: '教學待辦' });
  expect(view.getByRole('header', { name: '待批改' })).toBeTruthy();

  const labels = view.UNSAFE_root.findAllByType(require('react-native').Text).map(
    (node: { props: { children?: unknown } }) =>
      typeof node.props.children === 'string' ? node.props.children : null,
  );
  const teachingIdx = labels.indexOf('教學待辦');
  const gradingIdx = labels.indexOf('待批改');
  const liveIdx = labels.indexOf('進行中點名');
  const groupIdx = labels.indexOf('課程動態提醒');
  const assignmentIdx = labels.indexOf('作業二待批改');
  expect(teachingIdx).toBeGreaterThanOrEqual(0);
  expect(gradingIdx).toBeGreaterThan(teachingIdx);
  expect(liveIdx).toBeGreaterThan(teachingIdx);
  expect(liveIdx).toBeLessThan(gradingIdx);
  expect(groupIdx).toBeGreaterThan(teachingIdx);
  expect(groupIdx).toBeLessThan(gradingIdx);
  expect(assignmentIdx).toBeGreaterThan(gradingIdx);
});

test('each teaching course opens its own workspace without starting attendance', async () => {
  jest.mocked(loadTeacherHome).mockResolvedValue({
    courses: [
      { id: 'a', groupId: 'group-a', name: '資料結構', role: 'instructor' },
      { id: 'b', groupId: 'group-b', name: '資料庫', role: 'instructor' },
    ],
    tasks: [],
  });
  const view = render(<TeacherTodayScreen />);
  fireEvent.press(await view.findByRole('button', { name: '資料結構，授課教師，開啟課程工作台' }));
  expect(safeNavigate).toHaveBeenLastCalledWith({}, 'CourseHub', {
    groupId: 'group-a',
    groupName: '資料結構',
  });
  fireEvent.press(view.getByRole('button', { name: '資料庫，授課教師，開啟課程工作台' }));
  expect(safeNavigate).toHaveBeenLastCalledWith({}, 'CourseHub', {
    groupId: 'group-b',
    groupName: '資料庫',
  });
  expect(startAttendanceSession).not.toHaveBeenCalled();
  expect(view.getByRole('button', { name: '資料結構，開始點名' })).toBeTruthy();
  expect(view.getByRole('button', { name: '資料結構，成績簿' })).toBeTruthy();
});

test('a teaching assistant is told attendance is started by the instructor instead of failing', async () => {
  jest.mocked(loadTeacherHome).mockResolvedValue({
    courses: [{ id: 'ta', groupId: 'group-ta', name: '演算法', role: 'moderator' }],
    tasks: [],
  });
  const view = render(<TeacherTodayScreen />);
  expect(await view.findByText('助教')).toBeTruthy();
  expect(view.queryByText('點名由授課教師開始')).toBeNull();
  expect(view.queryByRole('button', { name: '演算法，開始點名' })).toBeNull();
  expect(view.getByRole('button', { name: '演算法，助教，開啟課程工作台' })).toBeTruthy();
  expect(startAttendanceSession).not.toHaveBeenCalled();
});

test('學習分頁傳入的授課／修課切換顯示在今日授課頂端，其他入口不顯示', async () => {
  const view = render(<TeacherTodayScreen modeSwitch={<Text>授課修課切換</Text>} />);
  expect(view.getByText('授課修課切換')).toBeTruthy();
  await view.findByText('教師 A 的課程');
  view.unmount();
  const plain = render(<TeacherTodayScreen />);
  await plain.findByText('教師 A 的課程');
  expect(plain.queryByText('授課修課切換')).toBeNull();
});

test('the desk has no count caption and shows the not-assigned state without courses', async () => {
  jest.mocked(loadTeacherHome).mockResolvedValueOnce({ courses: [], tasks: [] });
  const view = render(<TeacherTodayScreen />);
  expect(view.getByRole('header', { name: '授課工作台' })).toBeTruthy();
  expect(await view.findByText('尚未加入授課課程')).toBeTruthy();
  expect(view.getByText('學校尚未提供授課對應資料。')).toBeTruthy();
  expect(view.queryByText(/門課程 ·/)).toBeNull();
  expect(view.queryByText('課程管理員加入你的授課帳號後，課程會顯示在這裡。')).toBeNull();
  expect(view.queryByRole('button', { name: '開啟點名' })).toBeNull();
});

test('names a revoked teaching permission instead of a generic read failure (R003)', async () => {
  jest
    .mocked(loadTeacherHome)
    .mockRejectedValueOnce(Object.assign(new Error('denied'), { code: 'permission-denied' }));
  const view = render(<TeacherTodayScreen />);
  expect(await view.findByText('授課權限已變更')).toBeTruthy();
  expect(view.getByText('此帳號目前無法管理這門課。')).toBeTruthy();
  expect(view.queryByText(/無法讀取教學資料/)).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '重新確認權限' }));
  expect(await view.findByText('教師 A 的課程')).toBeTruthy();
});

test('開啟點名 starts the only course directly and offers a chooser for several', async () => {
  jest.mocked(startAttendanceSession).mockResolvedValueOnce(liveQr);
  const single = render(<TeacherTodayScreen />);
  fireEvent.press(await single.findByRole('button', { name: '開啟點名' }));
  await waitFor(() =>
    expect(safeNavigate).toHaveBeenCalledWith({}, 'Classroom', {
      groupId: '教師 A 的課程',
      groupName: '教師 A 的課程',
      sessionId: 'live-1',
    }),
  );
  single.unmount();

  jest.mocked(loadTeacherHome).mockResolvedValue({
    courses: [
      { id: 'a', groupId: 'group-a', name: '資料結構', role: 'instructor' },
      { id: 'b', groupId: 'group-b', name: '資料庫', role: 'instructor' },
    ],
    tasks: [],
  });
  const many = render(<TeacherTodayScreen />);
  fireEvent.press(await many.findByRole('button', { name: '開啟點名' }));
  expect(many.getByTestId('teacher-attendance-chooser')).toBeTruthy();
  expect(startAttendanceSession).toHaveBeenCalledTimes(1);
});
