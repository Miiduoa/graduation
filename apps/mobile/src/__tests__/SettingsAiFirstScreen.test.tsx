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
import { Alert, ScrollView, StyleSheet } from 'react-native';
import SettingsAiFirstScreen from '../screens/SettingsAiFirstScreen';
import { DataRightsScreen, ServicesAuthorizationScreen } from '../screens/PrivacyDataScreen';

let mockBottomPadding = 32;
let mockAuth: {
  user: { uid: string; email: string } | null;
  profile: { uid: string; displayName: string } | null;
  signOutWithWarning: jest.Mock;
};
let mockMode: 'light' | 'dark' = 'light';
let mockPlatform: {
  session: { platformAccountId: string; context?: string } | null;
  logout?: jest.Mock;
  isSessionCurrent?: jest.Mock;
  loading?: boolean;
  error?: string;
  pendingLogout?: boolean;
} | null = null;
let mockLegalBase: string | null = 'https://nuni.tw';
const mockSetMode = jest.fn();
const mockSelectSchool = jest.fn();
let mockSchoolId = 'pu';
const navigation = { navigate: jest.fn(), goBack: jest.fn() };
const mockNavigationRef: { current: unknown } = { current: null };
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useNavigation: () => mockNavigationRef.current,
}));
jest.mock('../state/auth', () => ({ useAuth: () => mockAuth }));
jest.mock('../state/nuniSession', () => ({ useOptionalNuniSession: () => mockPlatform }));
jest.mock('../state/school', () => ({
  useSchool: () => ({
    school: { id: mockSchoolId, name: mockSchoolId === 'pu' ? '靜宜大學' : '國立清華大學' },
    setSelection: mockSelectSchool,
  }),
}));
jest.mock('../services/schoolDirectory', () => ({
  fetchSchoolDirectory: jest.fn().mockResolvedValue([
    { id: 'pu', code: 'PU', name: '靜宜大學' },
    { id: 'nthu', code: 'NTHU', name: '國立清華大學', shortName: '清大', themeColor: '#7a0019' },
  ]),
}));
jest.mock('../state/theme', () => ({
  useThemeMode: () => ({ mode: mockMode, appearanceMode: mockMode, setMode: mockSetMode, accent: 'campus', setAccent: jest.fn() }),
}));
jest.mock('../services/release', () => ({
  getLegalUrl: (kind: string) => (mockLegalBase ? `${mockLegalBase}/${kind}` : null),
}));
jest.mock('expo-constants', () => ({ expoConfig: { version: '2.3.4' } }));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => mockBottomPadding }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
const mockHaptics = {
  enabled: true,
  selection: jest.fn(),
  commit: jest.fn(),
  success: jest.fn(),
  warning: jest.fn(),
  destructive: jest.fn(),
};
jest.mock('../ui/haptics', () => ({
  ...jest.requireActual('../ui/haptics'),
  useHaptics: () => mockHaptics,
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  jest.clearAllMocks();
  mockUnifiedSchool = false;
  mockBottomPadding = 32;
  mockAuth = {
    user: { uid: 'student-a', email: 'student-a@example.edu' },
    profile: { uid: 'student-a', displayName: '陳同學' },
    signOutWithWarning: jest.fn().mockResolvedValue(true),
  };
  mockMode = 'light';
  mockPlatform = null;
  mockSchoolId = 'pu';
  mockLegalBase = 'https://nuni.tw';
});
afterEach(() => jest.restoreAllMocks());

test.each([32, 66])('settings preserves the full %i dp scroll-end padding without adding a second gap', (padding) => {
  mockBottomPadding = padding;
  const view = render(<SettingsAiFirstScreen navigation={navigation} />);
  expect(StyleSheet.flatten(view.UNSAFE_getByType(ScrollView).props.contentContainerStyle).paddingBottom).toBe(
    padding,
  );
});

test('settings follows M37: one list, then 登出 and the assistant buttons, then account and device rows', () => {
  const view = render(<SettingsAiFirstScreen navigation={navigation} />);
  expect(view.getByTestId('settings-screen')).toBeTruthy();
  expect(view.getByRole('header', { name: '設定' })).toBeTruthy();
  const main = view.getByTestId('settings-main');
  for (const id of ['settings-notifications', 'settings-appearance', 'settings-language', 'settings-privacy', 'settings-support']) {
    expect(within(main).getByTestId(id)).toBeTruthy();
  }
  const flat = JSON.stringify(view.toJSON());
  const positions = [
    'settings-notifications',
    'settings-appearance',
    'settings-language',
    'settings-privacy',
    'settings-support',
    'settings-sign-out',
    'settings-assistant-permissions',
    'settings-perception',
    'settings-memory',
    'settings-login-methods',
    'settings-reduce-motion',
  ].map((id) => flat.indexOf(`"testID":"${id}"`));
  expect(positions.every((value) => value >= 0)).toBe(true);
  expect([...positions].sort((a, b) => a - b)).toEqual(positions);

  fireEvent.press(view.getByText('通知偏好'));
  expect(navigation.navigate).toHaveBeenLastCalledWith('NotificationSettings');
  fireEvent.press(view.getByLabelText('外觀，淺色'));
  expect(navigation.navigate).toHaveBeenLastCalledWith('AppearanceSettings');
  fireEvent.press(view.getByLabelText('語言，繁體中文'));
  expect(navigation.navigate).toHaveBeenLastCalledWith('LanguageSettings');
  fireEvent.press(view.getByText('資料與隱私'));
  expect(navigation.navigate).toHaveBeenLastCalledWith('PrivacyData');
  fireEvent.press(view.getByText('說明與支援'));
  expect(navigation.navigate).toHaveBeenLastCalledWith('Support');
  fireEvent.press(view.getByText('助理權限'));
  expect(navigation.navigate).toHaveBeenLastCalledWith('AssistantPermissions');
  fireEvent.press(view.getByText('持續留意'));
  expect(navigation.navigate).toHaveBeenLastCalledWith('AgentPerceptionSettings');
  // Without a nuni account, 記得的事 is kept with 持續留意 on this phone.
  fireEvent.press(view.getByText('記憶'));
  expect(navigation.navigate).toHaveBeenLastCalledWith('AgentPerceptionSettings');
  fireEvent.press(view.getByLabelText('減少動態，關閉'));
  expect(navigation.navigate).toHaveBeenLastCalledWith('AccessibilitySettings');
  fireEvent.press(view.getByLabelText('觸覺回饋，開啟'));
  expect(navigation.navigate).toHaveBeenLastCalledWith('AccessibilitySettings');
  fireEvent.press(view.getByText('連線與同步'));
  expect(navigation.navigate).toHaveBeenLastCalledWith('SyncStatus');
  fireEvent.press(view.getByText('學校資訊'));
  expect(navigation.navigate).toHaveBeenLastCalledWith('SchoolInfo');
  fireEvent.press(view.getByText('登入方式'));
  expect(navigation.navigate).toHaveBeenLastCalledWith('LoginMethods');
  fireEvent.press(view.getByText('個人資料'));
  expect(navigation.navigate).toHaveBeenLastCalledWith('ProfileEdit');
  expect(view.getByTestId('settings-sign-out').props.accessibilityLabel).toBe('登出 TronClass 帳號');
  expect(view.getByText('登出')).toBeTruthy();
  for (const old of ['查看通知', '隱私與資料', '支援', '偏好', '登出學校帳號']) {
    expect(view.queryByText(old)).toBeNull();
  }
  mockMode = 'dark';
  view.rerender(<SettingsAiFirstScreen navigation={navigation} />);
  expect(view.getByLabelText('外觀，深色')).toBeTruthy();
});

test('記憶 opens cross-device memory once a nuni account is verified', () => {
  mockPlatform = { session: { platformAccountId: 'pa_11111111-1111-4111-8111-111111111111' } };
  const view = render(<SettingsAiFirstScreen navigation={navigation} />);
  fireEvent.press(view.getByText('記憶'));
  expect(navigation.navigate).toHaveBeenLastCalledWith(
    '助理',
    expect.objectContaining({ screen: 'AssistantMemory' }),
  );
});

test('settings drops the account card, captions, AI heading and moved rows', () => {
  const view = render(<SettingsAiFirstScreen navigation={navigation} />);
  for (const removed of [
    '目前登入帳號',
    'student-a@example.edu',
    'AI 助理',
    '學校帳號與密碼',
    '關於 nuni',
    '查看裝置輔助功能與閱讀設定',
    '查看你封鎖的人，或移除封鎖',
    '逐項開關助理可執行的代辦動作（預設開啟，每次執行仍需確認）',
    '意見回饋',
    '服務條款',
    '隱私政策',
    '匯出我的資料',
    '刪除帳號',
    '2.3.4',
  ]) {
    expect(view.queryByText(removed)).toBeNull();
  }
  expect(view.queryByText(/學校帳號的密碼由校方管理/)).toBeNull();
  expect(view.queryByText(/只在這支手機/)).toBeNull();
  expect(view.queryByText(/AI 控制|GDPR|32 MB|09:43|2 台|Google · 已連結|清空 AI/)).toBeNull();
});

test('a missing navigator is not swallowed', () => {
  const view = render(<SettingsAiFirstScreen />);
  expect(() => fireEvent.press(view.getByText('資料與隱私'))).toThrow('PrivacyData');
});

test('Google-only accounts reach 隱私與資料 while school account actions stay separate', () => {
  mockAuth.user = null;
  mockPlatform = { session: { platformAccountId: 'pa_11111111-1111-4111-8111-111111111111' } };
  const view = render(<SettingsAiFirstScreen navigation={navigation} />);
  expect(view.queryByText('陳同學')).toBeNull();
  fireEvent.press(view.getByText('登入'));
  expect(navigation.navigate).toHaveBeenCalledWith('SSOLogin');
  fireEvent.press(view.getByText('資料與隱私'));
  expect(navigation.navigate).toHaveBeenCalledWith('PrivacyData');
  expect(view.queryByText('通知偏好')).toBeNull();
  expect(view.queryByText('個人資料')).toBeNull();
  expect(view.queryByTestId('settings-sign-out')).toBeNull();
  mockPlatform = { session: null };
  view.rerender(<SettingsAiFirstScreen navigation={navigation} />);
  expect(view.queryByText('資料與隱私')).toBeNull();
});

test.each([
  [{ loading: true }],
  [{ error: 'offline' }],
  [{ pendingLogout: true, loading: true }],
] as const)('unverified platform session %j does not advertise signed-in access', (status) => {
  mockAuth.user = null;
  const session = { platformAccountId: 'pa_11111111-1111-4111-8111-111111111111' };
  mockPlatform = { session, ...status };
  const view = render(<SettingsAiFirstScreen navigation={navigation} />);
  expect(view.queryByText('資料與隱私')).toBeNull();
  expect(view.queryByText('助理權限')).toBeNull();
  expect(view.queryByText('陳同學')).toBeNull();
  fireEvent.press(view.getByText('登入'));
  expect(navigation.navigate).toHaveBeenCalledWith('SSOLogin');

  mockPlatform = { session, loading: false, error: '', pendingLogout: false };
  view.rerender(<SettingsAiFirstScreen navigation={navigation} />);
  fireEvent.press(view.getByText('資料與隱私'));
  expect(navigation.navigate).toHaveBeenCalledWith('PrivacyData');
});

test.each([
  [{ session: null }, undefined],
  [{ session: null, loading: true }, '正在確認登入狀態'],
  [{ session: null, error: 'offline' }, '無法確認 nuni 帳號登入狀態'],
  [{ session: null, pendingLogout: true }, 'nuni 帳號登出尚未完成'],
  [{ session: { platformAccountId: 'pa_11111111-1111-4111-8111-111111111111' } }, '已登入 nuni 帳號'],
] as const)('platform account recovery is directly reachable from 登入方式 in state %j', (platform, hint) => {
  mockAuth.user = null;
  mockAuth.profile = null;
  mockPlatform = platform;
  const view = render(<SettingsAiFirstScreen navigation={navigation} />);
  const entry = view.getByTestId('settings-login-methods');
  expect(entry.props.accessibilityHint).toBe(hint);
  // The hint is for screen readers only: no grey caption under the row.
  if (hint) expect(view.queryByText(hint)).toBeNull();
  fireEvent.press(entry);
  expect(navigation.navigate).toHaveBeenCalledTimes(1);
  expect(navigation.navigate).toHaveBeenCalledWith('LoginMethods');
  expect(mockAuth.signOutWithWarning).not.toHaveBeenCalled();
});

test('signed-out settings without a platform provider offer 登入 but no 登入方式', () => {
  mockAuth.user = null;
  mockAuth.profile = null;
  mockPlatform = null;
  const view = render(<SettingsAiFirstScreen navigation={navigation} />);
  expect(view.queryByTestId('settings-login-methods')).toBeNull();
  expect(view.getByTestId('settings-sign-in')).toBeTruthy();
});

test('dual account settings retain one 資料與隱私 entry and 通知偏好', () => {
  mockPlatform = { session: { platformAccountId: 'pa_11111111-1111-4111-8111-111111111111' } };
  const view = render(<SettingsAiFirstScreen navigation={navigation} />);
  expect(view.getAllByText('資料與隱私')).toHaveLength(1);
  expect(view.getByText('通知偏好')).toBeTruthy();
  expect(view.queryByTestId('settings-sign-in')).toBeNull();
});

test('school logout clearly scopes the action and leaves the platform account independently visible', async () => {
  mockPlatform = { session: { platformAccountId: 'pa_11111111-1111-4111-8111-111111111111' } };
  const alert = jest.spyOn(Alert, 'alert');
  const view = render(<SettingsAiFirstScreen navigation={navigation} />);
  fireEvent.press(view.getByLabelText('登出 TronClass 帳號'));
  expect(alert.mock.calls[0][0]).toBe('登出 TronClass 帳號');
  expect(alert.mock.calls[0][1]).toBe('確定要登出 TronClass 帳號嗎？不會登出 Google 帳號。');
  expect(mockAuth.signOutWithWarning).not.toHaveBeenCalled();
  await act(async () => alert.mock.calls[0][2]?.find((item) => item.text === '確定登出')?.onPress?.());
  expect(mockAuth.signOutWithWarning).toHaveBeenCalledTimes(1);
  // Felt only once the sign-out has actually completed.
  expect(mockHaptics.success).toHaveBeenCalledTimes(1);
  mockAuth.user = null;
  mockAuth.profile = null;
  view.rerender(<SettingsAiFirstScreen navigation={navigation} />);
  expect(view.queryByLabelText('登出 TronClass 帳號')).toBeNull();
  expect(view.getByTestId('settings-login-methods').props.accessibilityHint).toBe('已登入 nuni 帳號');
  expect(view.getByText('資料與隱私')).toBeTruthy();
});

test('logout invokes real auth once, and cancellation never changes navigation', async () => {
  const pending = deferred<boolean>();
  mockAuth.signOutWithWarning.mockReturnValue(pending.promise);
  const alert = jest.spyOn(Alert, 'alert');
  const view = render(<SettingsAiFirstScreen navigation={navigation} />);
  fireEvent.press(view.getByText('登出'));
  const confirm = alert.mock.calls[0][2]?.find((item) => item.text === '確定登出')?.onPress;
  act(() => {
    void confirm?.();
    void confirm?.();
  });
  expect(mockAuth.signOutWithWarning).toHaveBeenCalledTimes(1);
  expect(view.getByText('正在登出…')).toBeTruthy();
  expect(mockHaptics.success).not.toHaveBeenCalled();
  await act(async () => pending.resolve(false));
  expect(view.getByText('登出')).toBeTruthy();
  expect(navigation.navigate).not.toHaveBeenCalled();
  expect(mockHaptics.success).not.toHaveBeenCalled();
});

test('a stale logout confirmation cannot sign out a newly selected account', async () => {
  const alert = jest.spyOn(Alert, 'alert');
  const view = render(<SettingsAiFirstScreen navigation={navigation} />);
  fireEvent.press(view.getByText('登出'));
  mockAuth.user = { uid: 'student-b', email: 'student-b@example.edu' };
  view.rerender(<SettingsAiFirstScreen navigation={navigation} />);
  expect(view.queryByText('陳同學')).toBeNull();
  await act(async () => alert.mock.calls[0][2]?.find((item) => item.text === '確定登出')?.onPress?.());
  expect(mockAuth.signOutWithWarning).not.toHaveBeenCalled();
});

test('logout rejection remains on settings with retry and does not pretend to sign out', async () => {
  mockAuth.signOutWithWarning.mockRejectedValue(new Error('offline'));
  const alert = jest.spyOn(Alert, 'alert');
  const view = render(<SettingsAiFirstScreen navigation={navigation} />);
  fireEvent.press(view.getByText('登出'));
  await act(async () => alert.mock.calls[0][2]?.find((item) => item.text === '確定登出')?.onPress?.());
  expect(view.getByTestId('settings-logout-error').props.accessibilityRole).toBe('alert');
  expect(view.getByText('無法登出，請稍後重試。')).toBeTruthy();
  expect(view.getByText('登出')).toBeTruthy();
  expect(navigation.navigate).not.toHaveBeenCalled();
});

test('returning to the same school UID invalidates an earlier logout confirmation', async () => {
  const alert = jest.spyOn(Alert, 'alert');
  const view = render(<SettingsAiFirstScreen navigation={navigation} />);
  fireEvent.press(view.getByText('登出'));
  const previous = mockAuth.user;
  mockAuth.user = { uid: 'student-b', email: 'student-b@example.edu' };
  view.rerender(<SettingsAiFirstScreen navigation={navigation} />);
  mockAuth.user = previous;
  view.rerender(<SettingsAiFirstScreen navigation={navigation} />);
  await act(async () => alert.mock.calls[0][2]?.find((item) => item.text === '確定登出')?.onPress?.());
  expect(mockAuth.signOutWithWarning).not.toHaveBeenCalled();
});

test('signed-out users see 登入 and no account actions', () => {
  mockAuth.user = null;
  const view = render(<SettingsAiFirstScreen navigation={navigation} />);
  expect(view.queryByText('陳同學')).toBeNull();
  expect(view.queryByTestId('settings-sign-out')).toBeNull();
  expect(view.queryByText('通知偏好')).toBeNull();
  for (const assistant of ['助理權限', '持續留意', '記憶']) expect(view.queryByText(assistant)).toBeNull();
  fireEvent.press(view.getByText('登入'));
  expect(navigation.navigate).toHaveBeenCalledWith('SSOLogin');
});

test('selecting another campus changes browsing identity without changing the signed-in account', async () => {
  const view = render(<SettingsAiFirstScreen navigation={navigation} />);
  expect(view.getByText('靜宜大學')).toBeTruthy();
  fireEvent.press(view.getByText('選擇其他學校'));
  await view.findByText('國立清華大學');
  fireEvent.changeText(view.getByLabelText('搜尋學校'), '清華');
  fireEvent.press(view.getByLabelText('選擇國立清華大學'));
  expect(mockSelectSchool).toHaveBeenCalledWith({
    schoolId: 'nthu',
    code: 'NTHU',
    schoolName: '國立清華大學',
    shortName: '清大',
    themeColor: '#7a0019',
    domains: null,
  });
  expect(view.getByText('登出')).toBeTruthy();
});

test('school search can be cleared and dismissed without changing the selected campus', async () => {
  const view = render(<SettingsAiFirstScreen navigation={navigation} />);
  fireEvent.press(view.getByText('選擇其他學校'));
  await view.findByText('國立清華大學');
  fireEvent.changeText(view.getByLabelText('搜尋學校'), '不存在的校名');
  expect(view.getByText('找不到符合的學校')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '清除學校搜尋' }));
  expect(view.getByLabelText('搜尋學校').props.value).toBe('');
  expect(view.getByText('國立清華大學')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '完成校園選擇' }));
  expect(view.queryByText('選擇瀏覽校園')).toBeNull();
  expect(view.getByText('靜宜大學')).toBeTruthy();
  expect(mockSelectSchool).not.toHaveBeenCalled();
});

test.each([false, true])('unified logout uses the platform fence only for the current account context (stale=%s)', async stale => {
  mockUnifiedSchool = true;
  mockPlatform = { session: { platformAccountId: 'pa-a', context: 'ctx-a' }, logout: jest.fn().mockResolvedValue(undefined), isSessionCurrent: jest.fn().mockReturnValue(true) };
  const alert = jest.spyOn(Alert, 'alert');
  const view = render(<SchoolSessionOwnerContext.Provider value="scope-a"><SettingsAiFirstScreen navigation={navigation} /></SchoolSessionOwnerContext.Provider>);
  fireEvent.press(view.getByLabelText('登出帳號'));
  const confirm = alert.mock.calls.at(-1)?.[2]?.find(item => item.text === '確定登出')?.onPress;
  if (stale) view.rerender(<SchoolSessionOwnerContext.Provider value="scope-b"><SettingsAiFirstScreen navigation={navigation} /></SchoolSessionOwnerContext.Provider>);
  await act(async () => confirm?.());
  expect(mockPlatform!.logout).toHaveBeenCalledTimes(stale ? 0 : 1);
  expect(mockAuth.signOutWithWarning).not.toHaveBeenCalled();
  if (!stale) expect(mockUnifiedFoodCleanup).toHaveBeenCalledWith('pa-a');
});

test('隱私與資料單獨顯示資料權利與權限，操作前不會直接刪除帳號', () => {
  const view = render(<SettingsAiFirstScreen navigation={navigation} />);
  // Data rights and assistant permissions live on their own page (PrivacyDataScreen).
  expect(view.queryByText('匯出我的資料')).toBeNull();
  expect(view.queryByText('刪除帳號')).toBeNull();
  fireEvent.press(view.getByLabelText('資料與隱私'));
  expect(navigation.navigate).toHaveBeenCalledWith('PrivacyData');
  expect(navigation.navigate).not.toHaveBeenCalledWith('AccountDeletion');
  expect(mockAuth.signOutWithWarning).not.toHaveBeenCalled();
});

test('the signed-in account stays named on settings, with its status for screen readers only', () => {
  const view = render(<SettingsAiFirstScreen navigation={navigation} />);
  const account = view.getByTestId('settings-current-account');
  expect(account.props.accessible).toBe(true);
  expect(account.props.collapsable).toBe(false);
  expect(account.props.accessibilityRole).toBe('header');
  expect(account.props.accessibilityLabel).toBe('陳同學，帳號狀態：TronClass 帳號 已登入');
  expect(view.getByText('陳同學')).toBeTruthy();
  expect(view.queryByText('TronClass 帳號 已登入')).toBeNull();
  expect(view.queryByText('目前登入帳號')).toBeNull();
  expect(view.queryByText('student-a@example.edu')).toBeNull();

  mockAuth.user = null;
  mockAuth.profile = null;
  mockPlatform = { session: { platformAccountId: 'pa_11111111-1111-4111-8111-111111111111' } };
  view.rerender(<SettingsAiFirstScreen navigation={navigation} />);
  expect(view.getByTestId('settings-current-account').props.accessibilityLabel).toBe(
    'nuni 帳號，帳號狀態：nuni 帳號 已登入',
  );

  mockPlatform = { session: null };
  view.rerender(<SettingsAiFirstScreen navigation={navigation} />);
  expect(view.queryByTestId('settings-current-account')).toBeNull();
  expect(view.getByTestId('settings-sign-in')).toBeTruthy();
});

// 助理權限 moved from settings to 隱私與資料 › 服務與授權; the account rules stay the same.
describe('助理權限 (服務與授權)', () => {
  beforeEach(() => {
    mockNavigationRef.current = navigation;
  });

  test('Google-only accounts can open assistant permissions', () => {
    mockAuth.user = null;
    mockAuth.profile = null;
    mockPlatform = { session: { platformAccountId: 'pa_11111111-1111-4111-8111-111111111111' } };
    const view = render(<ServicesAuthorizationScreen />);
    fireEvent.press(view.getByText('助理權限'));
    expect(navigation.navigate).toHaveBeenCalledWith(
      '我的',
      expect.objectContaining({ screen: 'AssistantPermissions' }),
    );
  });

  test.each([
    [{ loading: true }],
    [{ error: 'offline' }],
    [{ pendingLogout: true, loading: true }],
  ] as const)('unverified platform session %j does not offer assistant permissions', (status) => {
    mockAuth.user = null;
    mockAuth.profile = null;
    mockPlatform = { session: { platformAccountId: 'pa_11111111-1111-4111-8111-111111111111' }, ...status };
    const view = render(<ServicesAuthorizationScreen />);
    expect(view.queryByText('助理權限')).toBeNull();
    expect(view.getByText('登入後才能管理授權')).toBeTruthy();
  });

  test('dual accounts retain one assistant permissions entry', () => {
    mockPlatform = { session: { platformAccountId: 'pa_11111111-1111-4111-8111-111111111111' } };
    const view = render(<ServicesAuthorizationScreen />);
    expect(view.getAllByText('助理權限')).toHaveLength(1);
  });

  test('Google-only accounts are not offered school-account data export or deletion', () => {
    mockAuth.user = null;
    mockAuth.profile = null;
    mockPlatform = { session: { platformAccountId: 'pa_11111111-1111-4111-8111-111111111111' } };
    const view = render(<DataRightsScreen />);
    expect(view.queryByText('匯出我的資料')).toBeNull();
    expect(view.queryByText('刪除帳號')).toBeNull();
    expect(navigation.navigate).not.toHaveBeenCalled();
  });

  test('signed-out visitors are not offered assistant permissions', () => {
    mockAuth.user = null;
    mockAuth.profile = null;
    const view = render(<ServicesAuthorizationScreen />);
    expect(view.queryByText('助理權限')).toBeNull();
  });
});
