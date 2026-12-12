import React from 'react';
import { SchoolSessionOwnerContext } from '../state/schoolSessionOwner';
let mockUnifiedSchool = false;
jest.mock('@campus/shared/src/tronClassSchoolSession', () => ({
  ...jest.requireActual('@campus/shared/src/tronClassSchoolSession'),
  hasAdmittedTronClassSchoolSession: (_user: unknown, scope: string | null) => mockUnifiedSchool && !!scope,
}));
const mockUnifiedFoodCleanup = jest.fn().mockResolvedValue(undefined);
jest.mock('../state/foodPersistence', () => ({ clearAllFoodPendingForAccount: (...args: unknown[]) => mockUnifiedFoodCleanup(...args) }));

import { act, fireEvent, render, within } from '@testing-library/react-native';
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
  const view = render(<LearnAiFirstScreen />);
  fireEvent.press(view.getByRole('tab', { name: '課程' }));
  await view.findByText('實際課程');
  expect(loadStudentHome).toHaveBeenCalledWith('student-a', 'school-a', 'learning');
  expect(view.queryByText(/今天 3 堂課|Lab 3|即時運算|週一 · 共 3 堂/)).toBeNull();
  fireEvent.press(view.getByText('課程成績'));
  expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'CourseGradebook', {
    groupId: 'group-1',
    groupName: '實際課程',
    sourceSystem: 'workspace',
  });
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
  const view = render(<LearnAiFirstScreen />);
  fireEvent.press(view.getByRole('tab', { name: '課程' }));
  await view.findByText('無法讀取課程與待辦，請確認登入狀態與網路後重試。');
  expect(view.queryByText(/尚未加入課程|目前沒有可列出/)).toBeNull();
  fireEvent.press(view.getByText('重新讀取'));
  await view.findByText('實際課程');
});

test('learning masks old account data synchronously and ignores its pending response', async () => {
  const old = deferred<ReturnType<typeof home>>();
  const next = deferred<ReturnType<typeof home>>();
  jest.mocked(loadStudentHome).mockReturnValueOnce(old.promise).mockReturnValueOnce(next.promise);
  const view = render(<LearnAiFirstScreen />);
  fireEvent.press(view.getByRole('tab', { name: '課程' }));
  mockAuth.user = { uid: 'student-b', email: 'student-b@example.edu' };
  mockAuth.profile = {
    uid: 'student-b',
    schoolId: 'school-b',
    role: 'student',
    displayName: '新同學',
  };
  view.rerender(<LearnAiFirstScreen />);
  expect(view.getByRole('tab', { name: '課表' })).toHaveAccessibilityState({ selected: true });
  fireEvent.press(view.getByRole('tab', { name: '課程' }));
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
  const view = render(<LearnAiFirstScreen />);
  fireEvent.press(view.getByRole('tab', { name: '作業' }));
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
  expect(view.getByText('陳同學')).toBeTruthy();
  expect(view.getByText('資訊系 · 學號 A123')).toBeTruthy();
  expect(view.getByText('student-a@example.edu')).toBeTruthy();
  expect(view.queryByText('開啟課表助理')).toBeNull();
  expect(view.queryByText(/王小明|3\.63|61%|78|明年 6 月|seed|示範工具|12 場/)).toBeNull();
  expect(view.queryByText('課程與成績')).toBeNull();
  fireEvent.press(view.getByText('隱私與資料'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'PrivacySettings');
  fireEvent.press(view.getByText('收藏的活動'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, '活動總覽', { saved: '1' });
  fireEvent.press(view.getByText('使用設定'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'Settings');
  fireEvent.press(view.getByText('個人資料'));
  expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'ProfileEdit');
});

test.each([32, 66])('my account preserves the full %i dp scroll-end padding below school sign-out', (padding) => {
  mockBottomPadding = padding;
  const view = render(<MeAiFirstScreen />);
  expect(StyleSheet.flatten(view.UNSAFE_getByType(ScrollView).props.contentContainerStyle).paddingBottom).toBe(
    padding,
  );
});

test('the Figma account links open the actual nested destinations without losing existing local routes', () => {
  const view = render(<MeAiFirstScreen />);
  for (const [label, destination] of [['社群與訊息', 'CampusSocialScreen'], ['好友與邀約', 'FriendsManage']]) {
    fireEvent.press(view.getByRole('button', { name: label }));
    expect(mockRootNested2).toHaveBeenLastCalledWith('我的', '訊息', destination);
  }
  fireEvent.press(view.getByRole('button', { name: '宿舍服務' }));
  expect(mockRootNested2).toHaveBeenLastCalledWith('助理', '校園', 'Dormitory');
  for (const [label, destination] of [['持續留意', 'AssistantAwareness'], ['記憶', 'AssistantMemory']]) {
    fireEvent.press(view.getByRole('button', { name: label }));
    expect(mockRootNested).toHaveBeenLastCalledWith('助理', destination);
  }
  for (const [label, destination] of [['助理權限', 'AssistantPermissions'], ['留意與通知設定', 'AgentPerceptionSettings'], ['外觀與語言', 'LanguageSettings']]) {
    fireEvent.press(view.getByRole('button', { name: label }));
    expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, destination);
  }
  fireEvent.press(view.getByRole('button', { name: '學校帳號' }));
  expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'NuniWorkspace', { tab: 'account' });
});

test('NFC and scanning keep their actual actions and do not expose a student card without a profile', () => {
  const alert = jest.spyOn(Alert, 'alert');
  const view = render(<MeAiFirstScreen />);
  fireEvent.press(view.getByRole('button', { name: 'NFC 與掃描' }));
  const choices = alert.mock.calls.at(-1)?.[2];
  expect(choices?.map(choice => choice.text)).toEqual(['NFC 學生證', '掃描 QR 碼', '取消']);
  choices?.find(choice => choice.text === 'NFC 學生證')?.onPress?.();
  expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'StudentCard', { section: 'nfc' });
  choices?.find(choice => choice.text === '掃描 QR 碼')?.onPress?.();
  expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'QRCode', { openScanMode: true });
  mockAuth.profile = null;
  view.rerender(<MeAiFirstScreen />);
  fireEvent.press(view.getByRole('button', { name: 'NFC 與掃描' }));
  expect(alert.mock.calls.at(-1)?.[2]?.map(choice => choice.text)).toEqual(['掃描 QR 碼', '取消']);
});

test('the school sign-out control has a stable accessible target and requires confirmation', () => {
  const alert = jest.spyOn(Alert, 'alert');
  const view = render(<MeAiFirstScreen />);
  const control = view.getByTestId('me-school-sign-out');
  expect(control).toBe(view.getByRole('button', { name: '登出學校帳號' }));
  fireEvent.press(control);
  expect(alert).toHaveBeenCalledWith(
    '登出學校帳號',
    '確定要登出學校帳號嗎？Google 帳號會保留登入。',
    expect.arrayContaining([expect.objectContaining({ text: '取消', style: 'cancel' })]),
  );
  expect(mockAuth.signOutWithWarning).not.toHaveBeenCalled();
});

test('confirming logout calls the real sign-out flow without navigating to a fake login state', async () => {
  const alert = jest.spyOn(Alert, 'alert');
  const view = render(<MeAiFirstScreen />);
  fireEvent.press(view.getByText('登出學校帳號'));
  await act(async () =>
    alert.mock.calls[0][2]?.find((item) => item.text === '確定登出')?.onPress?.(),
  );
  expect(mockAuth.signOutWithWarning).toHaveBeenCalledTimes(1);
  expect(mockNavigation.navigate).not.toHaveBeenCalled();
  expect(safeNavigate).not.toHaveBeenCalled();
});

test('a logout confirmation belonging to an old account cannot sign out the new account', async () => {
  const alert = jest.spyOn(Alert, 'alert');
  const view = render(<MeAiFirstScreen />);
  fireEvent.press(view.getByText('登出學校帳號'));
  const confirm = alert.mock.calls[0][2]?.find((item) => item.text === '確定登出')?.onPress;
  mockAuth.user = { uid: 'student-b', email: 'student-b@example.edu' };
  view.rerender(<MeAiFirstScreen />);
  expect(view.queryByText('陳同學')).toBeNull();
  expect(view.queryByText('資訊系 · 學號 A123')).toBeNull();
  await act(async () => confirm?.());
  expect(mockAuth.signOutWithWarning).not.toHaveBeenCalled();
});

test('a completed sign-out is confirmed with a success haptic; a declined or failed one is not', async () => {
  const alert = jest.spyOn(Alert, 'alert');
  const confirmSignOut = async (view: ReturnType<typeof render>) => {
    fireEvent.press(view.getByText('登出學校帳號'));
    await act(async () =>
      alert.mock.calls.at(-1)?.[2]?.find((item) => item.text === '確定登出')?.onPress?.(),
    );
  };
  mockAuth.signOutWithWarning.mockResolvedValueOnce(false);
  const view = render(<MeAiFirstScreen />);
  await confirmSignOut(view);
  expect(mockAuth.signOutWithWarning).toHaveBeenCalledTimes(1);
  expect(Haptics.notificationAsync).not.toHaveBeenCalled();
  mockAuth.signOutWithWarning.mockRejectedValueOnce(new Error('offline'));
  await confirmSignOut(view);
  expect(Haptics.notificationAsync).not.toHaveBeenCalled();
  await confirmSignOut(view);
  expect(mockAuth.signOutWithWarning).toHaveBeenCalledTimes(3);
  expect(Haptics.notificationAsync).toHaveBeenCalledTimes(1);
  // The confirmation copy itself is unchanged.
  expect(alert).toHaveBeenCalledWith(
    '登出學校帳號',
    '確定要登出學校帳號嗎？Google 帳號會保留登入。',
    expect.any(Array),
  );
});

test('my account preserves all destinations across Figma groups and only shows verified status chips', () => {
  const view = render(<MeAiFirstScreen />);
  const account = within(view.getByTestId('me-group-account'));
  expect(account.getByRole('header', { name: '帳號' })).toBeTruthy();
  expect(account.getByRole('button', { name: '個人資料' })).toBeTruthy();
  expect(account.getByRole('button', { name: 'Google 帳號與連線' })).toBeTruthy();
  const content = within(view.getByTestId('me-group-content'));
  expect(content.getByRole('header', { name: '我的內容' })).toBeTruthy();
  const preferences = within(view.getByTestId('me-group-preferences'));
  expect(preferences.getByRole('header', { name: '設定' })).toBeTruthy();
  for (const name of ['助理權限', '持續留意', '記憶', '留意與通知設定', '外觀與語言', '通知設定', '語言與無障礙', '使用設定']) {
    expect(preferences.getByRole('button', { name })).toBeTruthy();
  }
  const connections = within(view.getByTestId('me-group-connections'));
  for (const name of ['社群與訊息', '好友與邀約', '宿舍服務']) expect(connections.getByRole('button', { name })).toBeTruthy();
  for (const name of ['收藏的活動', '個人社群首頁', '查看公開社群頁', '幫助與回饋']) {
    expect(content.getByRole('button', { name })).toBeTruthy();
  }
  // The school profile is loaded; the platform session is not verified in this suite.
  expect(view.getByText('學校帳號 已登入')).toBeTruthy();
  expect(view.queryByText('Google 帳號 已連線')).toBeNull();
  expect(view.getByTestId('me-account-status').props.accessibilityLabel).toBe('帳號狀態：學校帳號 已登入');
  mockAuth.profile = null;
  mockAuth.error = '暫時讀不到資料，請稍後再試';
  view.rerender(<MeAiFirstScreen />);
  expect(view.queryByText('學校帳號 已登入')).toBeNull();
  expect(view.queryByTestId('me-account-status')).toBeNull();
});

test('a rejected sign-out stays on the account page and reports the failure', async () => {
  const alert = jest.spyOn(Alert, 'alert');
  mockAuth.signOutWithWarning.mockRejectedValueOnce(new Error('offline'));
  const view = render(<MeAiFirstScreen />);
  fireEvent.press(view.getByText('登出學校帳號'));
  await act(async () =>
    alert.mock.calls[0][2]?.find((item) => item.text === '確定登出')?.onPress?.(),
  );
  expect(alert).toHaveBeenLastCalledWith('無法登出', '請稍後重試。');
  expect(view.getByText('陳同學')).toBeTruthy();
  expect(safeNavigate).not.toHaveBeenCalled();
});


test('我的將帳號連線與設定分開，保留內容管理而不重複整份服務目錄', () => {
  const view = render(<MeAiFirstScreen />);
  fireEvent.press(view.getByText('Google 帳號與連線'));
  expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'NuniWorkspace', {
    tab: 'account',
  });
  fireEvent.press(view.getByText('個人社群首頁'));
  expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'MySocialProfile');
  expect(view.queryByText('社群經營')).toBeNull();
  expect(view.queryByText('通知與私訊')).toBeNull();
  expect(view.queryByText('課務與生活')).toBeNull();
  expect(view.queryByText('刪除帳號')).toBeNull();
  fireEvent.press(view.getByText('使用設定'));
  expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'Settings');
});

test.each([false, true])('unified logout uses the platform fence only for the current account context (stale=%s)', async stale => {
  mockUnifiedSchool = true;
  mockUnifiedPlatform.session = { platformAccountId: 'pa-a', context: 'ctx-a' };
  const alert = jest.spyOn(Alert, 'alert');
  const view = render(<SchoolSessionOwnerContext.Provider value="scope-a"><MeAiFirstScreen /></SchoolSessionOwnerContext.Provider>);
  fireEvent.press(view.getByText('登出帳號'));
  const confirm = alert.mock.calls.at(-1)?.[2]?.find(item => item.text === '確定登出')?.onPress;
  if (stale) view.rerender(<SchoolSessionOwnerContext.Provider value="scope-b"><MeAiFirstScreen /></SchoolSessionOwnerContext.Provider>);
  await act(async () => confirm?.());
  expect(mockUnifiedPlatform!.logout).toHaveBeenCalledTimes(stale ? 0 : 1);
  expect(mockAuth.signOutWithWarning).not.toHaveBeenCalled();
  if (!stale) expect(mockUnifiedFoodCleanup).toHaveBeenCalledWith('pa-a');
});
