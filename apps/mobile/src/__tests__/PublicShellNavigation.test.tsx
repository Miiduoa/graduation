import React from 'react';
import { Linking, Text, View } from 'react-native';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import {
  createNavigationContainerRef,
  NavigationContainer,
  type NavigationState,
  type PartialState,
} from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import Constants from 'expo-constants';
import { PublicTabNavigator } from '../screens/PublicTabNavigator';
import { preAuthLinking } from '../app/preAuthLinking';
import { schoolLinking } from '../app/schoolLinking';
import {
  PUBLIC_TABS,
  PUBLIC_STACKS,
  publicTabForShellTab,
  shellTabForPublicTab,
  type PublicTabParamList,
} from '../app/publicShell';
import { ShellTabMemoryProvider, useShellTabMemory } from '../app/shellTabMemory';
import { SchoolSessionBoundary } from '../app/SchoolSessionBoundary';
import {
  markPublicNavigationReady,
  markPublicNavigationUnready,
  publicNavigateNuniWorkspace,
  publicNavigatePersonalCalendar,
  publicNavigateSchoolLogin,
  publicNavigationRef,
} from '../app/publicNavigation';
import type { RootTabParamList } from '../app/rootNavigation';
import { SchoolSessionExpiredNotice } from '../components/SchoolSessionExpiredNotice';
import { useUnreadMessagingCount } from '../hooks/useUnreadMessagingCount';
import { mobileAssistantServiceDestination, navigateMobileAssistantService } from '../services/assistantServiceNavigation';
import {
  resetSchoolLoginProviderCache,
  setSchoolLoginProviderKinds,
} from '../services/schoolLoginAvailability';
import { setTronClassWorkspaceServerEnabled } from '../services/tronClassDataEnabled';

const originalExtra = Constants.expoConfig?.extra;
let mockBrowsingSchoolId = 'pu';
const mockSetSelection = jest.fn();
const mockSignOutWithWarning = jest.fn(async () => true);
let mockSchoolAuth: {
  user: { uid: string; isAnonymous?: boolean } | null;
  profile: { uid: string; schoolId: string } | null;
  loading: boolean;
  profileLoading: boolean;
  tokenExpired: boolean;
  signOutWithWarning: () => Promise<boolean>;
};
let mockPlatformSession: { platformAccountId: string; expiresAt: number; context: string } | null = null;
let mockInitialUrl: string | null = null;

jest.mock('../state/auth', () => ({ useAuth: () => mockSchoolAuth }));
jest.mock('../state/notifications', () => ({
  useNotifications: () => ({ unreadCount: 0 }),
  useOptionalNotifications: () => ({ unreadCount: 0 }),
}));
jest.mock('../components/HeaderDrawer', () => ({
  headerDrawer: { open: jest.fn() },
  // 公開殼層沒有掛抽屜。
  useHeaderDrawerAvailable: () => false,
}));
jest.mock('../state/school', () => ({
  useSchool: () => ({
    school: {
      id: mockBrowsingSchoolId,
      name: mockBrowsingSchoolId === 'pu' ? '靜宜大學' : '國立清華大學',
    },
    schoolId: mockBrowsingSchoolId || null,
    selection: { schoolId: mockBrowsingSchoolId || null },
    selectionReady: true,
    setSelection: mockSetSelection,
  }),
}));
let mockLinkListener: ((event: { url: string }) => void) | undefined;
jest.mock('expo-linking', () => ({
  createURL: () => 'campus://',
  getInitialURL: async () => mockInitialUrl,
  addEventListener: (_type: string, listener: (event: { url: string }) => void) => {
    mockLinkListener = listener;
    return { remove: jest.fn() };
  },
}));
jest.unmock('@react-navigation/native');
jest.mock('../state/theme', () => ({
  useThemeMode: () => ({
    themeMode: 'light',
    mode: 'light',
    appearanceMode: 'system',
    setMode: jest.fn(),
    accent: 'campus',
    setAccent: jest.fn(),
    theme: require('../ui/theme').getCurrentTheme(),
  }),
  useTheme: () => require('../ui/theme').getCurrentTheme(),
}));
jest.mock('../state/nuniSession', () => {
  const value = () => ({
    session: mockPlatformSession,
    loading: false,
    error: '',
    pendingLogout: false,
    isSessionCurrent: () => true,
  });
  return { useNuniSession: value, useOptionalNuniSession: value };
});
jest.mock('../state/schedule', () => ({
  useSchedule: () => ({ courses: [], addCourse: jest.fn(), removeCourse: jest.fn(), updateCourse: jest.fn() }),
}));
jest.mock('../ui/navigationTheme', () => ({
  ...jest.requireActual('../ui/navigationTheme'),
  useTabBarContentBottomPadding: () => 80,
  TAB_BAR_CONTENT_BOTTOM_PADDING: 80,
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
// 公開殼層不得訂閱學校訊息；若被呼叫，測試會失敗。
jest.mock('../hooks/useUnreadMessagingCount', () => ({ useUnreadMessagingCount: jest.fn(() => 0) }));
jest.mock('../components/TodayTimetablePanel', () => ({
  TodayTimetablePanel: () => {
    const { Text } = require('react-native');
    return <Text testID="today-timetable-panel">今天的課表</Text>;
  },
}));
jest.mock('../screens/NuniWorkspaceScreen', () => ({
  NuniWorkspaceScreen: () => {
    const { Text } = require('react-native');
    return <Text testID="platform-workspace">nuni 帳號</Text>;
  },
}));
jest.mock('../screens/CampusAssistantScreen', () => ({
  CampusAssistantScreen: ({ route }: { route?: { name?: string } }) => {
    const { Text } = require('react-native');
    return <Text testID="assistant-conversation-home">{route?.name}</Text>;
  },
}));
jest.mock('../screens/SSOLoginScreen', () => ({
  SSOLoginScreen: () => {
    const { Text } = require('react-native');
    return <Text testID="school-login-form">登入學校帳號</Text>;
  },
}));
jest.mock('../screens/PersonalImportScreen', () => {
  const { Text } = require('react-native');
  return { __esModule: true, default: () => <Text testID="personal-import-screen">匯入課表紀錄</Text> };
});
jest.mock('../screens/PersonalTimetableScreen', () => {
  const { Text } = require('react-native');
  return { __esModule: true, PublicPersonalTimetable: () => <Text testID="personal-timetable-screen">整週個人課表</Text> };
});
jest.mock('../screens/PersonalCalendarScreen', () => {
  const { Text } = require('react-native');
  return { __esModule: true, PublicPersonalCalendar: () => <Text testID="personal-calendar-screen">個人行事曆</Text> };
});
jest.mock('../screens/CampusContentScreens', () => {
  const { Text } = require('react-native');
  return {
    CampusAnnouncementsScreen: () => <Text testID="public-announcements-screen">公開公告</Text>,
    CampusAnnouncementDetailScreen: () => <Text testID="public-announcement-screen">公告詳情</Text>,
    CampusEventsScreen: () => <Text testID="public-events-screen">校園活動</Text>,
    CampusEventDetailScreen: () => <Text testID="public-event-screen">活動詳情</Text>,
  };
});

beforeEach(() => {
  Object.assign(Constants.expoConfig!, { extra: { ...originalExtra, appEnv: 'development' } });
  setTronClassWorkspaceServerEnabled(null);
  mockBrowsingSchoolId = 'pu';
  mockPlatformSession = null;
  mockInitialUrl = null;
  mockLinkListener = undefined;
  mockSetSelection.mockClear();
  mockSignOutWithWarning.mockClear();
  jest.mocked(useUnreadMessagingCount).mockClear();
  mockSchoolAuth = {
    user: null,
    profile: null,
    loading: false,
    profileLoading: false,
    tokenExpired: false,
    signOutWithWarning: mockSignOutWithWarning,
  };
  setSchoolLoginProviderKinds(['school-issued']);
});
afterEach(() => {
  Object.assign(Constants.expoConfig!, { extra: originalExtra });
  setTronClassWorkspaceServerEnabled(null);
  resetSchoolLoginProviderCache();
});

type Ref = ReturnType<typeof createNavigationContainerRef<PublicTabParamList>>;
function focusedTab(navigation: Ref) {
  const root = navigation.getRootState();
  return root.routes[root.index];
}

function deepLeafName(state: { routes?: Array<{ name: string; state?: { routes?: Array<{ name: string; state?: unknown }> } }> } | undefined): string | undefined {
  const routes = state?.routes;
  if (!routes?.length) return undefined;
  const last = routes[routes.length - 1];
  return last.state ? deepLeafName(last.state as typeof state) : last.name;
}

function renderShell(options: { linking?: boolean } = {}) {
  const navigation = createNavigationContainerRef<PublicTabParamList>();
  const onUnhandledAction = jest.fn();
  const view = render(
    <NavigationContainer
      ref={navigation}
      linking={options.linking ? preAuthLinking : undefined}
      onUnhandledAction={onUnhandledAction}
    >
      <PublicTabNavigator />
    </NavigationContainer>,
  );
  return { view, navigation, onUnhandledAction };
}

test('訪客開啟 App 是與學校殼層同名同序的五分頁，從「今天」開始', async () => {
  const { view, navigation } = renderShell();
  await view.findByTestId('public-today');
  const labels = view.getAllByRole('tab').map((tab) => tab.props.accessibilityLabel);
  expect(labels).toEqual(['今天', '課務', '校園', '交流', '我的']);
  for (const tab of ['Today', '學習', '校園', '訊息', '我的']) {
    expect(view.getByTestId(`public-tab-${tab}`)).toBeTruthy();
    // 學校殼層專用的分頁 testID 只在學校連線就緒後出現。
    expect(view.queryByTestId(`tab-${tab}`)).toBeNull();
  }
  expect(focusedTab(navigation).name).toBe('PublicToday');
  expect(view.getByTestId('today-timetable-panel')).toBeTruthy();
  expect(view.queryByTestId('login-landing')).toBeNull();
});

test('問 nuni 不佔分頁，關閉後回到校園及保留搜尋，公開通知只顯示登入提示', async () => {
  const { view, navigation, onUnhandledAction } = renderShell();
  await view.findByTestId('public-today');
  fireEvent.press(view.getByTestId('public-tab-校園'));
  const search = await view.findByTestId('campus-search');
  expect(view.getByLabelText('搜尋地點、餐廳與服務')).toBe(search);
  fireEvent.changeText(search, '借書');
  expect(view.getByRole('button', { name: '開啟圖書館' })).toBeTruthy();
  expect(view.queryByRole('button', { name: '開啟公車' })).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '問 nuni' }));
  await view.findByTestId('assistant-conversation-home');
  fireEvent.press(view.getByRole('button', { name: '關閉問 nuni' }));
  expect(await view.findByDisplayValue('借書')).toBeTruthy();
  expect(navigation.getCurrentRoute()?.name).toBe('CampusDirectory');
  fireEvent.press(view.getByTestId('public-tab-訊息'));
  await view.findByTestId('public-connect');
  fireEvent.press(view.getByRole('button', { name: '開啟通知' }));
  await view.findByTestId('school-connection-required');
  expect(navigation.getCurrentRoute()).toMatchObject({ name: 'SchoolConnection', params: { feature: '通知' } });
  expect(onUnhandledAction).not.toHaveBeenCalled();
});

test('每個分頁顯示能用的公開內容，需要學校的分頁改顯示連接學校帳號說明', async () => {
  const { view, navigation, onUnhandledAction } = renderShell();
  await view.findByTestId('public-today');

  fireEvent.press(view.getByTestId('public-tab-學習'));
  const learn = await view.findByTestId('public-learn');
  expect(within(learn).getByTestId('public-learn-workspace')).toBeTruthy();
  expect(within(learn).getByTestId('public-learn-timetable')).toBeTruthy();
  expect(within(learn).getByTestId('public-learn-import')).toBeTruthy();
  expect(within(learn).getByTestId('public-learn-calendar')).toBeTruthy();
  // 課表助理需要 nuni 帳號；訪客不顯示。
  expect(within(learn).queryByTestId('public-learn-assistant')).toBeNull();
  expect(within(learn).getByTestId('school-connection-card')).toBeTruthy();
  expect(within(learn).getByText('學校課表、成績、學業總覽與校內課程群組需要連接學校帳號後才能使用。nuni 帳號與公開服務不受影響。')).toBeTruthy();

  fireEvent.press(view.getByTestId('public-tab-我的'));
  const me = await view.findByTestId('login-landing');
  expect(within(me).getByTestId('login-start')).toBeTruthy();
  expect(within(me).getByTestId('school-login-start')).toBeTruthy();

  fireEvent.press(view.getByTestId('public-nuni-ask'));
  await view.findByTestId('assistant-conversation-home');
  expect(navigation.getCurrentRoute()?.name).toBe('AIChat');
  expect(view.getByTestId('assistant-conversation-home')).toHaveTextContent('AIChat');
  expect(onUnhandledAction).not.toHaveBeenCalled();
});

test('nuni 帳號的全域助理沿用已驗證的個人課表對話，探索路由仍可返回', async () => {
  mockPlatformSession = { platformAccountId: 'acct-1', expiresAt: Date.now() + 60_000, context: 'ctx' };
  const { view, navigation, onUnhandledAction } = renderShell();
  await view.findByTestId('public-today');
  fireEvent.press(view.getByTestId('public-nuni-ask'));
  expect(await view.findByTestId('assistant-conversation-home')).toHaveTextContent('NuniTimetableAssistant');
  act(() => navigation.navigate('PublicExplore', { screen: 'Explore' }));
  await view.findByTestId('explore-screen');
  expect(navigation.getCurrentRoute()?.name).toBe('Explore');
  act(() => navigation.goBack());
  expect(navigation.getCurrentRoute()?.name).toBe('AIChat');
  expect(onUnhandledAction).not.toHaveBeenCalled();
});

test('只登入 nuni 帳號時，課務分頁提供課程工作區與課表助理', async () => {
  mockPlatformSession = { platformAccountId: 'acct-1', expiresAt: Date.now() + 60_000, context: 'ctx' };
  const { view, navigation } = renderShell();
  await view.findByTestId('public-today');
  expect(view.queryByTestId('public-today-account')).toBeNull();
  fireEvent.press(view.getByTestId('public-tab-學習'));
  fireEvent.press(await view.findByTestId('public-learn-workspace'));
  await view.findByTestId('platform-workspace');
  expect(navigation.getCurrentRoute()).toMatchObject({ name: 'NuniWorkspace', params: { tab: 'courses' } });
  expect(focusedTab(navigation).name).toBe('PublicLearn');
  act(() => navigation.goBack());
  expect(await view.findByTestId('public-learn-assistant')).toBeTruthy();
});

test('公開課務用正式工作區旗標開啟點名並保留登入續接與返回', async () => {
  Object.assign(Constants.expoConfig!, { extra: { ...originalExtra, appEnv: 'development',
    tronClassDataEnabled: false, tronClassWorkspaceEnabled: true } });
  const { view, navigation, onUnhandledAction } = renderShell();
  await view.findByTestId('public-today');
  fireEvent.press(view.getByTestId('public-tab-學習'));
  expect(await view.findByTestId('public-learn-tronclass')).toBeTruthy();
  const entry = await view.findByTestId('public-learn-tronclass-attendance');
  expect(within(entry).getAllByText(/./).map((node) => node.props.children)).toEqual(['TronClass 點名']);
  fireEvent.press(entry);
  expect(navigation.getCurrentRoute()).toMatchObject({ name: 'TronClassWorkspace', params: { tab: 'attendance' } });
  expect(navigation.getCurrentRoute()?.params).toEqual({ tab: 'attendance' });
  fireEvent.press(await view.findByRole('button', { name: '前往 nuni 登入' }));
  await view.findByTestId('platform-workspace');
  expect(navigation.getCurrentRoute()).toMatchObject({ name: 'NuniWorkspace',
    params: { returnTo: 'TronClassWorkspace', tronClassTab: 'attendance' } });
  expect(focusedTab(navigation).name).toBe('PublicLearn');
  act(() => navigation.goBack());
  expect(await view.findByRole('button', { name: '前往 nuni 登入' })).toBeTruthy();
  act(() => navigation.goBack());
  expect(await view.findByTestId('public-learn-tronclass-attendance')).toBeTruthy();
  expect(view.getAllByRole('tab').map((tab) => tab.props.accessibilityLabel)).toEqual(['今天', '課務', '校園', '交流', '我的']);
  expect(onUnhandledAction).not.toHaveBeenCalled();
});

test.each(['disabled', 'other-school', 'no-school'] as const)(
  '公開課務不顯示不可用的校方點名入口（%s）', async (condition) => {
    Object.assign(Constants.expoConfig!, { extra: { ...originalExtra, appEnv: 'development',
      tronClassDataEnabled: false, tronClassWorkspaceEnabled: condition !== 'disabled' } });
    if (condition === 'disabled') setTronClassWorkspaceServerEnabled(null);
    if (condition === 'other-school') mockBrowsingSchoolId = 'nthu';
    if (condition === 'no-school') mockBrowsingSchoolId = '';
    const { view } = renderShell();
    await view.findByTestId('public-today');
    fireEvent.press(view.getByTestId('public-tab-學習'));
    await view.findByTestId('public-learn');
    expect(view.queryByTestId('public-learn-tronclass')).toBeNull();
    expect(view.queryByTestId('public-learn-tronclass-attendance')).toBeNull();
  },
);

test('公開我的用正式工作區旗標連接 TronClass，返回後仍在原分頁', async () => {
  Object.assign(Constants.expoConfig!, { extra: { ...originalExtra, appEnv: 'development',
    tronClassDataEnabled: false, tronClassWorkspaceEnabled: true } });
  const { view, navigation, onUnhandledAction } = renderShell();
  await view.findByTestId('public-today');
  fireEvent.press(view.getByTestId('public-tab-我的'));
  fireEvent.press(await view.findByTestId('school-tronclass-connect'));
  expect(navigation.getCurrentRoute()?.name).toBe('TronClassWorkspace');
  expect(navigation.getCurrentRoute()?.params).toBeUndefined();
  expect(await view.findByRole('button', { name: '前往 nuni 登入' })).toBeTruthy();
  expect(focusedTab(navigation).name).toBe('PublicMe');
  act(() => navigation.goBack());
  expect(await view.findByTestId('school-tronclass-connect')).toBeTruthy();
  expect(onUnhandledAction).not.toHaveBeenCalled();
});

test('公開助理的實際堆疊保留點名意圖，不派送學校殼層的分頁', async () => {
  Object.assign(Constants.expoConfig!, { extra: { ...originalExtra, appEnv: 'development',
    tronClassDataEnabled: false, tronClassWorkspaceEnabled: true } });
  const { view, navigation } = renderShell();
  await view.findByTestId('public-today');
  fireEvent.press(view.getByTestId('public-nuni-ask'));
  await view.findByTestId('assistant-conversation-home');
  const stack = focusedTab(navigation).state!;
  expect(stack.routeNames).toContain('TronClassWorkspace');
  const source = { navigate: jest.fn(), getState: () => stack, getParent: () => navigation };
  for (const audience of ['guest', 'platform'] as const) {
    expect(mobileAssistantServiceDestination('tronclass-attendance', audience, source)).toEqual({
      kind: 'native', route: 'TronClassWorkspace', params: { tab: 'attendance' },
    });
    expect(navigateMobileAssistantService('tronclass-attendance', audience, source)).toBe(true);
  }
  expect(source.navigate.mock.calls).toEqual([
    ['TronClassWorkspace', { tab: 'attendance' }], ['TronClassWorkspace', { tab: 'attendance' }],
  ]);
});

test('「連接學校帳號」在目前分頁開啟學校登入，不會回到登入長頁', async () => {
  const { view, navigation, onUnhandledAction } = renderShell();
  await view.findByTestId('public-today');
  fireEvent.press(view.getByTestId('public-tab-學習'));
  fireEvent.press(await view.findByTestId('school-connect-start'));
  await view.findByTestId('school-login-form');
  expect(focusedTab(navigation).name).toBe('PublicLearn');
  expect(navigation.getCurrentRoute()?.name).toBe('SSOLogin');
  expect(view.queryByTestId('login-landing')).toBeNull();
  act(() => navigation.goBack());
  expect(await view.findByTestId('public-learn')).toBeTruthy();
  expect(onUnhandledAction).not.toHaveBeenCalled();
});

test('「今天」的帳號提示切到「我的」分頁', async () => {
  const { view, navigation } = renderShell();
  fireEvent.press(await view.findByTestId('public-today-open-me'));
  await view.findByTestId('login-landing');
  expect(focusedTab(navigation).name).toBe('PublicMe');
});

test('尚未開放學校登入的學校只說明現況並提供匯入，不顯示登入入口', async () => {
  mockBrowsingSchoolId = 'nthu';
  const { view, navigation } = renderShell();
  await view.findByTestId('public-today');
  fireEvent.press(view.getByTestId('public-tab-學習'));
  const card = await view.findByTestId('school-connection-card');
  expect(within(card).getByText(/國立清華大學目前尚未開放學校帳號登入/)).toBeTruthy();
  expect(within(card).queryByTestId('school-connect-start')).toBeNull();
  fireEvent.press(within(card).getByTestId('school-connection-import'));
  await view.findByTestId('personal-import-screen');
  expect(navigation.getCurrentRoute()).toMatchObject({ name: 'PersonalImport', params: { kind: 'timetable' } });
});

test('帳號屬於另一所學校時，說明原因並提供切回，不提供重新登入', async () => {
  mockBrowsingSchoolId = 'nthu';
  mockSchoolAuth = { ...mockSchoolAuth, user: { uid: 'u1' }, profile: { uid: 'u1', schoolId: 'pu' } };
  const { view } = renderShell();
  await view.findByTestId('public-today');
  fireEvent.press(view.getByTestId('public-tab-學習'));
  const card = await view.findByTestId('school-connection-card');
  expect(within(card).getByText(/你連接的是靜宜大學的學校帳號/)).toBeTruthy();
  expect(within(card).queryByTestId('school-connect-start')).toBeNull();
  fireEvent.press(within(card).getByTestId('school-connection-switch-school'));
  expect(mockSetSelection).toHaveBeenCalledWith({ schoolId: 'pu', code: '', schoolName: '靜宜大學' });
});

test('帳號還原中只顯示確認中，不先要求登入', async () => {
  mockSchoolAuth = { ...mockSchoolAuth, loading: true, profileLoading: true };
  const { view } = renderShell();
  await view.findByTestId('public-today');
  fireEvent.press(view.getByTestId('public-tab-學習'));
  const card = await view.findByTestId('school-connection-card');
  expect(within(card).getByText('正在確認學校連線…')).toBeTruthy();
  expect(within(card).queryByTestId('school-connect-start')).toBeNull();
});

test('公開分頁列不訂閱學校訊息未讀數，即使 Firebase 仍有過期的學校帳號', async () => {
  mockSchoolAuth = {
    ...mockSchoolAuth,
    user: { uid: 'u1' },
    profile: { uid: 'u1', schoolId: 'pu' },
    tokenExpired: true,
  };
  const { view } = renderShell();
  await view.findByTestId('public-today');
  fireEvent.press(view.getByTestId('public-tab-我的'));
  await view.findByTestId('login-landing');
  expect(useUnreadMessagingCount).not.toHaveBeenCalled();
  expect(view.queryByLabelText(/未讀訊息/)).toBeNull();
});

const PUBLIC_PATHS = [
  'announcements',
  'announcement/a1',
  'events',
  'event/e1',
  'explore',
  'map',
  'library',
  'library/catalog',
  'dormitory',
  'career',
  'health',
  'platform-lost-found/plf_1',
  'school-info',
  'bus',
  'assistant',
  'course-catalog',
  'tronclass',
  'demo/oral-exam',
  'personal-timetable',
  'personal-calendar/evt-1',
  'student-card',
  'campus-one',
  'sso-login',
];

test.each(PUBLIC_PATHS)('公開連結 %s 開在與學校殼層相同的分頁與頁面', (path) => {
  const guest = preAuthLinking.getStateFromPath?.(path, preAuthLinking.config);
  const tab = guest?.routes[0];
  const stack = tab?.state;
  const leaf = stack?.routes[stack.routes.length - 1];
  expect(leaf?.name).toBeDefined();
  expect(leaf?.name).not.toBe('SchoolConnection');
  const home = PUBLIC_STACKS.find((entry) => entry.name === tab?.name)?.home;
  expect(stack?.routes[0].name).toBe(home);
  const school = schoolLinking.getStateFromPath?.(path, schoolLinking.config);
  if (school) {
    const schoolTab = school.routes[0];
    expect(tab?.name).toBe(publicTabForShellTab(schoolTab.name as keyof RootTabParamList));
    const schoolLeaf = deepLeafName(school);
    // 訪客地圖仍用公開 Map 路由，學校殼層改開 MapV2。
    if (schoolLeaf === 'MapV2') expect(leaf?.name).toBe('Map');
    else expect(leaf?.name).toBe(schoolLeaf);
  }
});

test.each([
  ['home', 'PublicToday', ['PublicTodayHome']],
  ['learn', 'PublicLearn', ['PublicLearnHome']],
  ['profile', 'PublicMe', ['LoginLanding']],
] as const)('學校分頁首頁連結 %s 開啟同一分頁的公開首頁', (path, tab, routes) => {
  const state = preAuthLinking.getStateFromPath?.(path, preAuthLinking.config);
  expect(state?.routes[0].name).toBe(tab);
  expect(state?.routes[0].state?.routes.map((route) => route.name)).toEqual(routes);
});

test.each([
  ['grades', 'PublicLearn', '成績'],
  ['course-hub?groupId=g-secret', 'PublicLearn', '課程工作區'],
  ['group/g-secret/assignment/a-secret', 'PublicConnect', '作業'],
  ['chat/peer-secret', 'PublicConnect', '對話'],
  // Maestro 02 登出後以舊群組連結驗證私有路由邊界。
  ['groups', 'PublicConnect', '群組'],
  ['inbox', 'PublicConnect', '訊息'],
  ['cafeteria', 'PublicExplore', '校園餐廳'],
  ['calendar', 'PublicToday', '校園行事曆'],
] as const)('學校專屬連結 %s 只開啟連接學校帳號說明，不帶連結參數', (path, tab, feature) => {
  const state = preAuthLinking.getStateFromPath?.(path, preAuthLinking.config);
  expect(state?.routes[0].name).toBe(tab);
  const stack = state?.routes[0].state;
  expect(stack?.routes[stack.routes.length - 1]).toEqual({ name: 'SchoolConnection', params: { feature } });
  expect(JSON.stringify(state)).not.toContain('secret');
});

test.each(['nope/unknown', 'maestro/sign-in', 'shops/vendor-one'])('未知連結 %s 不產生任何導覽', (path) => {
  expect(preAuthLinking.getStateFromPath?.(path, preAuthLinking.config)).toBeUndefined();
});

test('冷啟動學校成績連結：公開殼層在課務分頁說明需要學校連線，可返回課務首頁', async () => {
  mockInitialUrl = 'campus://grades';
  const { view, navigation, onUnhandledAction } = renderShell({ linking: true });
  const screen = await view.findByTestId('school-connection-required');
  expect(within(screen).getByText('成績需要連接學校帳號後才能使用。nuni 帳號與公開服務不受影響。')).toBeTruthy();
  expect(focusedTab(navigation).name).toBe('PublicLearn');
  expect(navigation.canGoBack()).toBe(true);
  act(() => navigation.goBack());
  expect(await view.findByTestId('public-learn')).toBeTruthy();
  expect(onUnhandledAction).not.toHaveBeenCalled();
});

test('登出後在「我的」收到舊群組連結：切到交流分頁說明需要學校連線，不帶群組內容', async () => {
  const { view, navigation, onUnhandledAction } = renderShell({ linking: true });
  await view.findByTestId('public-today');
  fireEvent.press(view.getByTestId('public-tab-我的'));
  await view.findByTestId('login-landing');
  await waitFor(() => expect(mockLinkListener).toBeDefined());
  act(() => mockLinkListener?.({ url: 'campus://group/g-secret/assignments' }));
  const screen = await view.findByTestId('school-connection-required');
  expect(within(screen).getByText('群組作業需要連接學校帳號後才能使用。nuni 帳號與公開服務不受影響。')).toBeTruthy();
  expect(focusedTab(navigation).name).toBe('PublicConnect');
  expect(navigation.getCurrentRoute()).toMatchObject({ name: 'SchoolConnection', params: { feature: '群組作業' } });
  expect(JSON.stringify(navigation.getRootState())).not.toContain('g-secret');
  expect(view.queryByText(/群組加入碼/)).toBeNull();
  expect(onUnhandledAction).not.toHaveBeenCalled();
});

test('通知與提醒以公開殼層開啟課務或我的分頁，學校登入留在目前分頁', async () => {
  markPublicNavigationUnready();
  const view = render(
    <NavigationContainer ref={publicNavigationRef} onReady={markPublicNavigationReady}>
      <PublicTabNavigator />
    </NavigationContainer>,
  );
  try {
    await view.findByTestId('public-today');
    act(() => {
      expect(publicNavigatePersonalCalendar({ eventId: 'evt-1' })).toBe(true);
    });
    await view.findByTestId('personal-calendar-screen');
    expect(focusedTab(publicNavigationRef).name).toBe('PublicLearn');
    expect(publicNavigationRef.getCurrentRoute()).toMatchObject({ name: 'PersonalCalendar', params: { eventId: 'evt-1' } });
    expect(focusedTab(publicNavigationRef).state?.routes.map((route) => route.name)).toEqual([
      'PublicLearnHome',
      'PersonalCalendar',
    ]);

    act(() => {
      expect(publicNavigateNuniWorkspace({ tab: 'courses', workspaceId: 'c1' })).toBe(true);
    });
    await view.findByTestId('platform-workspace');
    expect(focusedTab(publicNavigationRef).name).toBe('PublicMe');
    expect(publicNavigationRef.getCurrentRoute()).toMatchObject({
      name: 'NuniWorkspace',
      params: { tab: 'courses', workspaceId: 'c1' },
    });

    act(() => {
      expect(publicNavigateSchoolLogin()).toBe(true);
    });
    await view.findByTestId('school-login-form');
    expect(focusedTab(publicNavigationRef).name).toBe('PublicMe');
    expect(publicNavigationRef.getCurrentRoute()?.name).toBe('SSOLogin');
  } finally {
    view.unmount();
    markPublicNavigationUnready();
  }
});

/* 兩個殼層之間保留分頁：與 App.tsx 相同，兩個容器都回報目前分頁，學校分頁從記住的分頁開始。 */
const SchoolTabs = createBottomTabNavigator<RootTabParamList, undefined>();
function SchoolTabScreen({ route }: { route: { name: string } }) {
  return (
    <View>
      <Text testID={`school-${route.name}`}>{route.name}</Text>
    </View>
  );
}
type ContainerState = NavigationState | PartialState<NavigationState> | undefined;
const schoolTabOf = (name: string | undefined) =>
  (['Today', '學習', '校園', '訊息', '我的'] as const).find((tab) => tab === name) ?? null;
const schoolNavigation = createNavigationContainerRef<RootTabParamList>();
function SchoolShell() {
  const memory = useShellTabMemory();
  const [initialTab] = React.useState(() => memory.initial());
  return (
    <NavigationContainer
      ref={schoolNavigation}
      onReady={() => memory.remember(schoolNavigation.getRootState(), schoolTabOf)}
      onStateChange={(state: ContainerState) => memory.remember(state, schoolTabOf)}
    >
      <SchoolTabs.Navigator id={undefined} initialRouteName={initialTab} screenOptions={{ headerShown: false }}>
        <SchoolTabs.Screen name="Today" component={SchoolTabScreen} />
        <SchoolTabs.Screen name="助理" component={SchoolTabScreen} />
        <SchoolTabs.Screen name="學習" component={SchoolTabScreen} />
        <SchoolTabs.Screen name="校園" component={SchoolTabScreen} />
        <SchoolTabs.Screen name="訊息" component={SchoolTabScreen} />
        <SchoolTabs.Screen name="我的" component={SchoolTabScreen} />
      </SchoolTabs.Navigator>
    </NavigationContainer>
  );
}
const publicNavigation = createNavigationContainerRef<PublicTabParamList>();
function PublicShell() {
  const memory = useShellTabMemory();
  return (
    <NavigationContainer
      ref={publicNavigation}
      onReady={() => memory.remember(publicNavigation.getRootState(), shellTabForPublicTab)}
      onStateChange={(state: ContainerState) => memory.remember(state, shellTabForPublicTab)}
    >
      <PublicTabNavigator />
    </NavigationContainer>
  );
}

test('學校連線就緒或過期時，兩個殼層之間保留目前分頁，過期提示與連接說明維持原本語意', async () => {
  const app = () => (
    <ShellTabMemoryProvider>
      <View style={{ flex: 1 }}>
        <SchoolSessionExpiredNotice auth={mockSchoolAuth} />
        <SchoolSessionBoundary publicContent={<PublicShell />}>
          <SchoolShell />
        </SchoolSessionBoundary>
      </View>
    </ShellTabMemoryProvider>
  );
  const view = render(app());
  await view.findByTestId('public-today');
  fireEvent.press(view.getByTestId('public-tab-學習'));
  await view.findByTestId('public-learn');

  // 學校登入完成：學校殼層從「課務」開始，而不是回到「今天」。
  mockSchoolAuth = { ...mockSchoolAuth, user: { uid: 'u1' }, profile: { uid: 'u1', schoolId: 'pu' } };
  view.rerender(app());
  await view.findByTestId('school-學習');
  expect(view.queryByTestId('public-learn')).toBeNull();
  await waitFor(() => expect(schoolNavigation.isReady()).toBe(true));
  act(() => schoolNavigation.navigate('我的'));
  await view.findByTestId('school-我的');

  // 學校連線過期：學校內容卸下，公開殼層停在同一個「我的」分頁，並說明過期。
  mockSchoolAuth = { ...mockSchoolAuth, tokenExpired: true };
  view.rerender(app());
  await view.findByTestId('login-landing');
  expect(view.queryByTestId('school-我的')).toBeNull();
  expect(view.getByTestId('school-session-expired')).toBeTruthy();
  fireEvent.press(view.getByText('稍後再說'));
  expect(view.queryByTestId('school-session-expired')).toBeNull();

  // 課務分頁的說明提供同樣的重新登入（先處理未同步資料），不顯示任何學校內容。
  fireEvent.press(view.getByTestId('public-tab-學習'));
  const card = await view.findByTestId('school-connection-card');
  expect(within(card).getByText(/學校連線已過期/)).toBeTruthy();
  expect(within(card).queryByTestId('school-connect-start')).toBeNull();
  fireEvent.press(within(card).getByTestId('school-connection-sign-in-again'));
  await waitFor(() => expect(mockSignOutWithWarning).toHaveBeenCalledTimes(1));
});

test('公開分頁與學校分頁一一對應', () => {
  expect(PUBLIC_TABS.map((tab) => tab.shellTab)).toEqual(['Today', '學習', '校園', '訊息', '我的']);
  for (const tab of PUBLIC_TABS) {
    expect(publicTabForShellTab(tab.shellTab)).toBe(tab.name);
    expect(shellTabForPublicTab(tab.name)).toBe(tab.shellTab);
  }
  expect(shellTabForPublicTab('Today')).toBeNull();
});

test('未選校仍可開啟裝置與語言設定並返回首頁', async () => {
  mockBrowsingSchoolId = '';
  const { view, navigation, onUnhandledAction } = renderShell();
  fireEvent.press(await view.findByTestId('public-today-settings'));
  expect(await view.findByTestId('device-settings')).toBeTruthy();
  expect(await view.findByRole('radio', { name: '深色' })).toBeTruthy();
  expect(navigation.getCurrentRoute()?.name).toBe('DeviceSettings');
  expect(view.queryByTestId('school-picker-search')).toBeNull();

  fireEvent.press(view.getByText('其他語言'));
  expect(await view.findByRole('radio', { name: 'English' })).toBeTruthy();
  expect(navigation.getCurrentRoute()?.name).toBe('LanguageSettings');
  expect(view.queryByTestId('school-picker-search')).toBeNull();

  act(() => navigation.goBack());
  expect(await view.findByRole('radio', { name: '深色' })).toBeTruthy();
  act(() => navigation.goBack());
  expect(await view.findByTestId('public-today-settings')).toBeTruthy();
  expect(mockSetSelection).not.toHaveBeenCalled();
  expect(onUnhandledAction).not.toHaveBeenCalled();
});

test('未選校可從我的開啟外觀與語言並返回原分頁', async () => {
  mockBrowsingSchoolId = '';
  const { view, navigation, onUnhandledAction } = renderShell();
  await view.findByTestId('public-today');
  fireEvent.press(view.getByTestId('public-tab-我的'));
  fireEvent.press(await view.findByTestId('public-appearance-settings'));
  expect(await view.findByRole('radio', { name: '深色' })).toBeTruthy();
  expect(navigation.getCurrentRoute()?.name).toBe('DeviceSettings');
  expect(focusedTab(navigation).name).toBe('PublicMe');
  expect(view.queryByTestId('school-picker-search')).toBeNull();
  fireEvent.press(view.getByText('其他語言'));
  expect(await view.findByRole('radio', { name: '日本語' })).toBeTruthy();
  expect(navigation.getCurrentRoute()?.name).toBe('LanguageSettings');
  act(() => navigation.goBack());
  expect(await view.findByRole('radio', { name: '深色' })).toBeTruthy();
  act(() => navigation.goBack());
  expect(await view.findByTestId('login-landing')).toBeTruthy();
  expect(mockSetSelection).not.toHaveBeenCalled();
  expect(onUnhandledAction).not.toHaveBeenCalled();
});

test('五分頁訪客從今天開啟平台交流並返回，不需要先選校', async () => {
  mockBrowsingSchoolId = '';
  const { view, navigation, onUnhandledAction } = renderShell();
  const openUrl = jest.spyOn(Linking, 'openURL').mockResolvedValue(undefined);
  try {
    fireEvent.press(await view.findByTestId('public-today-community'));
    const connect = await view.findByTestId('public-connect');
    expect(navigation.getCurrentRoute()?.name).toBe('PublicConnectHome');
    expect(view.queryByTestId('school-picker-search')).toBeNull();
    fireEvent.press(within(connect).getByTestId('public-connect-board'));
    fireEvent.press(within(connect).getByTestId('public-connect-dms'));
    fireEvent.press(within(connect).getByTestId('public-connect-notifications'));
    expect(openUrl.mock.calls).toEqual([
      ['https://nuni.tw/connect'],
      ['https://nuni.tw/dms?inbox=platform'],
      ['https://nuni.tw/messages?inbox=platform'],
    ]);
    act(() => navigation.goBack());
    expect(await view.findByTestId('public-today-community')).toBeTruthy();
    expect(mockSetSelection).not.toHaveBeenCalled();
    expect(useUnreadMessagingCount).not.toHaveBeenCalled();
    expect(onUnhandledAction).not.toHaveBeenCalled();
  } finally {
    openUrl.mockRestore();
  }
});

test('今天的外觀設定入口不要求選校且保留五分頁', async () => {
  mockBrowsingSchoolId = '';
  const { view, navigation, onUnhandledAction } = renderShell();
  fireEvent.press(await view.findByTestId('public-today-appearance'));
  expect(await view.findByTestId('device-settings')).toBeTruthy();
  expect(navigation.getCurrentRoute()?.name).toBe('DeviceSettings');
  expect(view.getAllByRole('tab').map((tab) => tab.props.accessibilityLabel)).toEqual(['今天', '課務', '校園', '交流', '我的']);
  expect(view.queryByTestId('school-picker-search')).toBeNull();
  act(() => navigation.goBack());
  expect(await view.findByTestId('public-today')).toBeTruthy();
  expect(mockSetSelection).not.toHaveBeenCalled();
  expect(onUnhandledAction).not.toHaveBeenCalled();
});

test.each([['settings', 'DeviceSettings'], ['settings/language', 'LanguageSettings']])(
  '訪客設定深連結 %s 直接開啟設定並保留我的返回入口',
  (path, screen) => {
    const state = preAuthLinking.getStateFromPath?.(path, preAuthLinking.config);
    expect(state?.routes[0].name).toBe('PublicMe');
    expect(state?.routes[0].state?.routes.map((route) => route.name)).toEqual(['LoginLanding', screen]);
  },
);
