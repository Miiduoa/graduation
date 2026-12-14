import React from 'react';
let mockUnifiedSchool = false;
jest.mock('@campus/shared/src/tronClassSchoolSession', () => ({
  ...jest.requireActual('@campus/shared/src/tronClassSchoolSession'),
  hasAdmittedTronClassSchoolSession: (_user: unknown, scope: string | null) => mockUnifiedSchool && !!scope,
}));
const mockUnifiedFoodCleanup = jest.fn().mockResolvedValue(undefined);
jest.mock('../state/foodPersistence', () => ({ clearAllFoodPendingForAccount: (...args: unknown[]) => mockUnifiedFoodCleanup(...args) }));

import { act, fireEvent, render } from '@testing-library/react-native';
import { Alert, ScrollView, Share, StyleSheet } from 'react-native';
import * as Haptics from 'expo-haptics';
import LearnAiFirstScreen from '../screens/LearnAiFirstScreen';
import MeAiFirstScreen from '../screens/MeAiFirstScreen';
import OnBusModeScreen from '../screens/OnBusModeScreen';
import { loadStudentHome } from '../data/studentHome';
import { firebaseSource } from '../data/firebaseSource';
import { isFirebaseMockMode } from '../firebase';
import { safeNavigate } from '../utils/safeNavigate';
import type { BusRoute, CourseSpace, InboxTask } from '../data/types';

let mockBottomPadding = 32;
const mockNavigation = { goBack: jest.fn(), navigate: jest.fn() };
const mockRootNested = jest.fn((..._args: unknown[]) => true);
const mockRootNested2 = jest.fn((..._args: unknown[]) => true);
jest.mock('../app/rootNavigation', () => ({
  rootNavigateNested: (...args: unknown[]) => mockRootNested(...args),
  rootNavigateNested2: (...args: unknown[]) => mockRootNested2(...args),
}));
let mockRoute = {
  params: { routeId: 'route-1', vehicleId: 'unverified-vehicle', alightStopId: 'stop-2' },
};
let mockAuth: {
  user: { uid: string; email: string; displayName?: string } | null;
  profile: {
    uid: string;
    schoolId: string;
    role: string;
    displayName: string;
    department?: string;
    studentId?: string;
  } | null;
  profileLoading: boolean;
  tokenExpired?: boolean;
  error: string | null;
  signOutWithWarning: jest.Mock;
};

jest.mock('../state/auth', () => ({ useAuth: () => mockAuth }));
let mockUnifiedPlatform: { session: { platformAccountId: string; context: string } | null; loading: boolean; pendingLogout: boolean; error: null; logout: jest.Mock; isSessionCurrent: jest.Mock };
jest.mock('../state/nuniSession', () => ({ useNuniSession: () => mockUnifiedPlatform }));
jest.mock('../hooks/usePermissions', () => ({ usePermissions: () => ({ isStudent: true }) }));
jest.mock('../data/studentHome', () => ({ loadStudentHome: jest.fn() }));
jest.mock('../components/StudyTimetable', () => ({ StudyTimetable: () => null }));
jest.mock('../data/firebaseSource', () => ({ firebaseSource: { listBusRoutes: jest.fn() } }));
jest.mock('../firebase', () => ({ isFirebaseMockMode: jest.fn(() => false) }));
jest.mock('../utils/safeNavigate', () => ({ safeNavigate: jest.fn() }));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => mockBottomPadding }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('expo-haptics', () => ({ notificationAsync: jest.fn(), impactAsync: jest.fn() }));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useRoute: () => mockRoute,
  useFocusEffect: (callback: () => void) => require('react').useEffect(callback, [callback]),
  createNavigationContainerRef: () => ({
    isReady: () => false,
    navigate: jest.fn(),
    reset: jest.fn(),
    getCurrentRoute: jest.fn(),
    getRootState: jest.fn(),
  }),
}));

function home(name = '實際課程') {
  const course: CourseSpace = {
    id: 'course-1',
    groupId: 'group-1',
    name,
    unreadCount: 0,
    assignmentCount: 0,
    dueSoonCount: 0,
    quizCount: 0,
    moduleCount: 0,
    activeSessionId: null,
    latestDueAt: null,
  };
  return { courses: [course], tasks: [] as InboxTask[] };
}
function bus(name = '學校發布的路線'): BusRoute {
  return {
    id: 'route-1',
    name,
    schedule: [],
    stops: [
      { id: 'stop-1', name: '起點站', lat: 24, lng: 120, order: 0 },
      { id: 'stop-2', name: '目的地站', lat: 24.01, lng: 120.01, order: 1 },
    ],
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUnifiedSchool = false;
  mockUnifiedPlatform = { session: null, loading: false, pendingLogout: false, error: null, logout: jest.fn().mockResolvedValue(undefined), isSessionCurrent: jest.fn().mockReturnValue(true) };
  mockBottomPadding = 32;
  mockAuth = {
    user: { uid: 'student-a', email: 'student-a@example.edu' },
    profile: {
      uid: 'student-a',
      schoolId: 'school-a',
      role: 'student',
      displayName: '陳同學',
      department: '資訊系',
      studentId: 'A123',
    },
    profileLoading: false,
    error: null,
    signOutWithWarning: jest.fn().mockResolvedValue(true),
  };
  mockRoute = {
    params: { routeId: 'route-1', vehicleId: 'unverified-vehicle', alightStopId: 'stop-2' },
  };
  jest.mocked(loadStudentHome).mockResolvedValue(home());
  jest.mocked(firebaseSource.listBusRoutes).mockResolvedValue([bus()]);
  jest.mocked(isFirebaseMockMode).mockReturnValue(false);
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

test('learning lists real memberships and navigates using their group IDs, never a sample course', async () => {
  const view = render(<LearnAiFirstScreen initialSegment="courses" />);
  await view.findByText('實際課程');
  expect(loadStudentHome).toHaveBeenCalledWith('student-a', 'school-a', 'learning');
  expect(view.queryByText(/今天 3 堂課|Lab 3|即時運算|週一 · 共 3 堂/)).toBeNull();
  // Grades are reached from inside the course (成績與回饋), not from a hub shortcut.
  expect(view.queryByText('課程成績')).toBeNull();
  // The course row opens the real course; its posts live inside that course page.
  expect(view.queryByText('課程動態')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '實際課程，開啟課程' }));
  expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'CourseHub', {
    groupId: 'group-1',
    groupName: '實際課程',
  });
});

test('learning failures expose retry and do not become a zero-work success', async () => {
  jest.mocked(loadStudentHome).mockRejectedValueOnce(new Error('permission-denied'));
  const view = render(<LearnAiFirstScreen initialSegment="courses" />);
  await view.findByText('無法讀取課程');
  expect(view.queryByText(/尚未加入課程|目前沒有可列出/)).toBeNull();
  fireEvent.press(view.getByText('重新讀取'));
  await view.findByText('實際課程');
});

test('learning masks old account data synchronously and ignores its pending response', async () => {
  const old = deferred<ReturnType<typeof home>>();
  const next = deferred<ReturnType<typeof home>>();
  jest.mocked(loadStudentHome).mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
  const view = render(<LearnAiFirstScreen initialSegment="courses" />);
  mockAuth.user = { uid: 'student-b', email: 'student-b@example.edu' };
  mockAuth.profile = {
    uid: 'student-b',
    schoolId: 'school-b',
    role: 'student',
    displayName: '新同學',
  };
  view.rerender(<LearnAiFirstScreen initialSegment="courses" />);
  await act(async () => old.resolve(home('舊帳號課程')));
  expect(view.queryByText('舊帳號課程')).toBeNull();
  await act(async () => next.resolve(home('新帳號課程')));
  expect(view.getByText('新帳號課程')).toBeTruthy();
});

test('learning excludes tasks outside current memberships and opens a verified session ID', async () => {
  const result = home();
  result.tasks = [
    {
      id: 'live-1',
      groupId: 'group-1',
      groupName: '實際課程',
      kind: 'live',
      title: '進行中的點名',
      subtitle: '',
      priority: 0,
      sessionId: 'session-1',
    },
    {
      id: 'foreign',
      groupId: 'other-group',
      groupName: '其他課程',
      kind: 'assignment',
      title: '不可列出的任務',
      subtitle: '',
      priority: 0,
    },
  ];
  jest.mocked(loadStudentHome).mockResolvedValue(result);
  const view = render(<LearnAiFirstScreen initialSegment="work" />);
  await view.findByText('進行中的點名');
  expect(view.queryByText('不可列出的任務')).toBeNull();
  fireEvent.press(view.getByText('進行中的點名'));
  expect(mockNavigation.navigate).toHaveBeenCalledWith('學習', {
    initial: false,
    screen: 'AttendanceMultiMethod',
    params: { courseId: 'group-1', sessionId: 'session-1' },
  });
});

test('bus uses published school routes without pretending to know a vehicle position or arrival', async () => {
  const share = jest.spyOn(Share, 'share');
  const view = render(<OnBusModeScreen />);
  await view.findByText('學校發布的路線');
  expect(firebaseSource.listBusRoutes).toHaveBeenCalledWith('school-a');
  expect(view.getByText('預計下車：目的地站')).toBeTruthy();
  expect(view.getByText('目前未提供車輛即時追蹤')).toBeTruthy();
  expect(view.queryByText(/目前往|分鐘抵達|已到站|分享位置|司機 ·/)).toBeNull();
  jest.useFakeTimers();
  act(() => jest.advanceTimersByTime(120000));
  expect(Haptics.notificationAsync).not.toHaveBeenCalled();
  expect(share).not.toHaveBeenCalled();
  jest.useRealTimers();
  fireEvent.press(view.getByText('起點站'));
  expect(view.getByText('預計下車：起點站')).toBeTruthy();
});

test('a bus route absent from the backend never falls back to a bundled campus simulation', async () => {
  mockRoute.params.routeId = 'campus-a';
  jest.mocked(firebaseSource.listBusRoutes).mockResolvedValue([]);
  const view = render(<OnBusModeScreen />);
  await view.findByText('找不到可用的路線資料');
  expect(view.queryByText(/校園 A|下一站|車牌/)).toBeNull();
});

test('bus errors remain errors and a school change removes previously loaded route information', async () => {
  const view = render(<OnBusModeScreen />);
  await view.findByText('學校發布的路線');
  jest.mocked(firebaseSource.listBusRoutes).mockRejectedValueOnce(new Error('offline'));
  mockAuth.profile = { ...mockAuth.profile!, schoolId: 'school-b' };
  view.rerender(<OnBusModeScreen />);
  expect(view.queryByText('學校發布的路線')).toBeNull();
  await view.findByText('目前無法讀取這條路線，請確認登入狀態與網路後重試。');
  expect(view.queryByText('預計下車：目的地站')).toBeNull();
});

test('mock Firebase mode cannot turn on bus tracking or read live routes', async () => {
  jest.mocked(isFirebaseMockMode).mockReturnValue(true);
  const view = render(<OnBusModeScreen />);
  await view.findByText('目前無法讀取這條路線，請確認登入狀態與網路後重試。');
  expect(firebaseSource.listBusRoutes).not.toHaveBeenCalled();
  expect(Haptics.notificationAsync).not.toHaveBeenCalled();
});

test('my account shows the shared load-failure copy when the signed-in profile cannot be read', () => {
  mockAuth.profile = null;
  mockAuth.error = '暫時讀不到資料，請稍後再試';
  const view = render(<MeAiFirstScreen />);
  expect(view.getByText('暫時讀不到資料，請稍後再試')).toBeTruthy();
  expect(view.queryByText('目前無法讀取個人檔案，請確認登入狀態。')).toBeNull();
  mockAuth.error = '請確認網路後再試';
  view.rerender(<MeAiFirstScreen />);
  expect(view.getByText('請確認網路後再試')).toBeTruthy();
});

test('my account uses the signed-in profile without invented grades, identity or demo tools', () => {
  const view = render(<MeAiFirstScreen />);
  // me-home is the screen ScrollView so Maestro can see it on iOS; a plain
  // View wrapper is not an accessibility element there.
  expect(view.getByTestId('me-home')).toBeTruthy();
  expect(view.getByRole('header', { name: '陳同學' })).toBeTruthy();
  expect(view.getByText('資訊系')).toBeTruthy();
  // Email moved to 設定 › 登入方式; the profile card shows identity only.
  expect(view.queryByText('student-a@example.edu')).toBeNull();
  expect(view.queryByText('問 nuni')).toBeNull();
  expect(view.queryByText(/王小明|3\.63|61%|78|明年 6 月|seed|示範工具|12 場/)).toBeNull();
  expect(view.queryByText('課程與成績')).toBeNull();
  fireEvent.press(view.getByText('我的收藏'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'Saved');
  fireEvent.press(view.getByText('設定'));
  expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'Settings');
  fireEvent.press(view.getByText('學生證'));
  expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'StudentCard');
  fireEvent.press(view.getByText('任務與申請紀錄'));
  expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'RecordsHome');
  // Own campus posts stay reachable from 我的 (the old 個人社群首頁 row).
  fireEvent.press(view.getByText('我的社群'));
  expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'MySocialProfile');
  // 成就紀錄 left the removed header drawer and now lives on 我的.
  fireEvent.press(view.getByTestId('me-achievements'));
  expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'Achievements');
});

test('a role without achievements.view gets no 成就紀錄 entry', () => {
  mockAuth.profile = { ...mockAuth.profile!, role: 'guest' };
  const view = render(<MeAiFirstScreen />);
  expect(view.queryByTestId('me-achievements')).toBeNull();
});

// The entry needs the verified profile of the signed-in uid; no role is assumed.
test.each([
  ['the profile is still loading', () => {
    mockAuth.profile = null;
    mockAuth.profileLoading = true;
  }],
  ['the profile belongs to another account', () => {
    mockAuth.profile = { ...mockAuth.profile!, uid: 'student-b' };
  }],
  ['the school token expired', () => {
    mockAuth.tokenExpired = true;
  }],
  ['the profile has no role', () => {
    mockAuth.profile = { ...mockAuth.profile!, role: '' };
  }],
  ['only the platform session is signed in', () => {
    mockAuth.user = null;
    mockAuth.profile = null;
    mockUnifiedPlatform.session = { platformAccountId: 'pa-a', context: 'ctx-a' };
  }],
])('no 成就紀錄 entry when %s', (_case, arrange) => {
  arrange();
  const view = render(<MeAiFirstScreen />);
  expect(view.queryByTestId('me-achievements')).toBeNull();
});

test.each([32, 66])('my account preserves the full %i dp scroll-end padding', (padding) => {
  mockBottomPadding = padding;
  const view = render(<MeAiFirstScreen />);
  expect(StyleSheet.flatten(view.UNSAFE_getByType(ScrollView).props.contentContainerStyle).paddingBottom).toBe(
    padding,
  );
});

test('sign-out moved to 設定: 我的 offers no logout control', () => {
  const alert = jest.spyOn(Alert, 'alert');
  const view = render(<MeAiFirstScreen />);
  expect(view.queryByTestId('me-school-sign-out')).toBeNull();
  expect(view.queryByText('登出學校帳號')).toBeNull();
  expect(view.queryByText('登出帳號')).toBeNull();
  expect(alert).not.toHaveBeenCalled();
  expect(mockAuth.signOutWithWarning).not.toHaveBeenCalled();
});

test('a profile from an old account is never shown for the new account', () => {
  const view = render(<MeAiFirstScreen />);
  mockAuth.user = { uid: 'student-b', email: 'student-b@example.edu' };
  view.rerender(<MeAiFirstScreen />);
  expect(view.queryByText('陳同學')).toBeNull();
  expect(view.queryByText('資訊系')).toBeNull();
  expect(view.queryByText('校園身分已確認')).toBeNull();
});

test('my account shows one verified identity status and no row groups, chips or captions', () => {
  const view = render(<MeAiFirstScreen />);
  expect(view.getByText('校園身分已確認')).toBeTruthy();
  for (const removed of ['目前登入帳號', '學校帳號 已登入', 'nuni 帳號 已登入', '內容與設定', '使用設定', '收藏的活動', '個人社群首頁', '查看公開社群頁', 'Google 帳號與連線', '數位學生證']) {
    expect(view.queryByText(removed)).toBeNull();
  }
  expect(view.queryByTestId('me-group-account')).toBeNull();
  expect(view.queryByTestId('me-account-status')).toBeNull();
  // No verified work role in this suite: 切換工作 stays hidden.
  expect(view.queryByText('切換工作')).toBeNull();
  mockAuth.profile = null;
  mockAuth.error = '暫時讀不到資料，請稍後再試';
  view.rerender(<MeAiFirstScreen />);
  expect(view.queryByText('校園身分已確認')).toBeNull();
  expect(view.getByText('重新讀取')).toBeTruthy();
});

test('loading never claims a verified identity', () => {
  mockAuth.profile = null;
  mockAuth.profileLoading = true;
  const view = render(<MeAiFirstScreen />);
  expect(view.getByText('正在確認帳號')).toBeTruthy();
  expect(view.queryByText('校園身分已確認')).toBeNull();
});

test('a signed-out visitor sees 尚未登入 and 登入, keeps 設定 and no account-only entries', () => {
  mockAuth.user = null;
  mockAuth.profile = null;
  const view = render(<MeAiFirstScreen />);
  expect(view.getByText('尚未登入')).toBeTruthy();
  fireEvent.press(view.getByText('登入'));
  expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'SSOLogin');
  for (const hidden of ['學生證', '任務與申請紀錄', '切換工作', '我的收藏', '朋友', '我的社群']) {
    expect(view.queryByText(hidden)).toBeNull();
  }
  expect(view.getByTestId('me-open-settings')).toBeTruthy();
});

test('a Google-only account is not shown as a verified campus identity', () => {
  mockAuth.user = null;
  mockAuth.profile = null;
  mockUnifiedPlatform.session = { platformAccountId: 'pa-a', context: 'ctx-a' };
  const view = render(<MeAiFirstScreen />);
  expect(view.getByText('尚未確認校園身分')).toBeTruthy();
  expect(view.queryByText('校園身分已確認')).toBeNull();
  fireEvent.press(view.getByText('確認校園身分'));
  expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'SSOLogin');
});
