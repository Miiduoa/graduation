import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import Constants from 'expo-constants';
import { AccessibilityInfo, Alert } from 'react-native';
import { webBrowserOpenWithPuTronClassGate } from '../services/tronClassWebUiGate';
import { signInWithCredential } from 'firebase/auth';
import LoginLandingScreen from '../screens/LoginLandingScreen';
import MeAiFirstScreen from '../screens/MeAiFirstScreen';
import {
  SCHOOL_LOGIN_CONTINUE_DELAY_INCOMPLETE_MS,
  SCHOOL_LOGIN_CONTINUE_DELAY_MS,
  SSOLoginScreen,
} from '../screens/SSOLoginScreen';
import { signInWithStudentId } from '../services/studentIdAuth';
import {
  resetSchoolLoginProviderCache,
  setSchoolLoginProviderKinds,
} from '../services/schoolLoginAvailability';
import { PU_ECAMPUS_DATA_PAUSED_MESSAGE } from '@campus/shared/src/puEcampusDataPolicy';
import { SCHOOL_LOGIN_BIND_HINT } from '@campus/shared/src/schoolLogin';
import {
  ACCOUNT_SWITCH_PENDING_OFFLINE_DATA,
  ACCOUNT_SWITCH_PENDING_OFFLINE_DATA_MESSAGE,
} from '../services/accountSwitch';
import { safeNavigate } from '../utils/safeNavigate';
import { applyTheme, createLightTheme, createDarkTheme, clearSchoolTheme } from '../ui/theme';
import { ActionButton } from '../ui/kit';

const mockNavigation = { navigate: jest.fn() };
const originalFetch = globalThis.fetch;
const mockRefreshProfile = jest.fn();
let mockAuthUser: { uid: string; displayName?: string; email?: string } | null = null;
let mockAuthProfile: {
  uid: string; displayName?: string; department?: string; studentId?: string; email?: string; role?: string;
} | null = null;
let mockPlatformAuth = {
  session: null as { platformAccountId: string } | null,
  loading: false,
  error: '',
  pendingLogout: false,
};
let mockSchool = { id: 'pu', name: '靜宜大學', shortName: '靜宜' };
let mockSchoolReady = true;
let mockFocus: (() => void) | undefined;
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  useFocusEffect: (callback: () => void) => {
    mockFocus = callback;
    jest.requireActual('react').useEffect(callback, [callback]);
  },
}));
jest.mock('../utils/safeNavigate', () => ({ safeNavigate: jest.fn() }));
jest.mock('../app/rootNavigation', () => ({ rootNavigateNested: jest.fn() }));
jest.mock('../components/TodayTimetablePanel', () => ({ TodayTimetablePanel: () => null }));
jest.mock('../state/auth', () => ({
  useAuth: () => ({
    refreshProfile: mockRefreshProfile,
    user: mockAuthUser,
    profile: mockAuthProfile,
    profileLoading: false,
    error: '',
    signOutWithWarning: jest.fn(),
  }),
}));
jest.mock('../state/nuniSession', () => ({ useNuniSession: () => mockPlatformAuth }));
jest.mock('../state/school', () => ({
  useSchool: () => ({ school: mockSchool, selectionReady: mockSchoolReady }),
}));
jest.mock('../services/tronClassWebUiGate', () => ({
  ...jest.requireActual('../services/tronClassWebUiGate'),
  webBrowserOpenWithPuTronClassGate: jest.fn(),
}));
jest.mock('../services/studentIdAuth', () => ({ signInWithStudentId: jest.fn() }));
jest.mock('../firebase', () => ({ getAuthInstance: jest.fn() }));
jest.mock('firebase/auth', () => ({ signInWithCredential: jest.fn() }));
jest.mock('../services/companionEngine', () => ({ recordCompanionFeatureSignal: jest.fn() }));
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
jest.mock('../ui/navigationTheme', () => ({
  useTabBarContentBottomPadding: () => 80,
  TAB_BAR_CONTENT_BOTTOM_PADDING: 80,
}));

beforeEach(() => {
  jest.clearAllMocks();
  Object.assign(Constants.expoConfig!, { extra: { appEnv: 'development' } });
  setSchoolLoginProviderKinds(['school-issued']);
  mockSchool = { id: 'pu', name: '靜宜大學', shortName: '靜宜' };
  mockSchoolReady = true;
  mockAuthUser = null;
  mockAuthProfile = null;
  mockPlatformAuth = { session: null, loading: false, error: '', pendingLogout: false };
  jest.mocked(signInWithStudentId).mockReset();
  jest.mocked(webBrowserOpenWithPuTronClassGate).mockReset();
  jest.mocked(webBrowserOpenWithPuTronClassGate).mockResolvedValue(true);
  mockRefreshProfile.mockReset();
  mockRefreshProfile.mockResolvedValue(undefined);
  jest.spyOn(Alert, 'alert').mockImplementation(() => undefined);
  clearSchoolTheme();
  applyTheme('light');
  jest.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  jest.useRealTimers();
  globalThis.fetch = originalFetch;
  jest.restoreAllMocks();
  resetSchoolLoginProviderCache();
  act(() => applyTheme('light'));
});

// Zone 3 of the landing (import, school portals, staff and demo entries) sits behind one disclosure.
function openMoreEntries(view: ReturnType<typeof render>) {
  const more = view.getByRole('button', { name: '更多入口' });
  if (!more.props.accessibilityState?.expanded) fireEvent.press(more);
}

function enterSchoolCredentials(view: ReturnType<typeof render>) {
  fireEvent.changeText(view.getByTestId('student-id-input'), 'S123456');
  fireEvent.changeText(view.getByTestId('student-password-input'), 'test-password');
}
const schoolResult = {
  displayName: '同學',
  department: '資訊系',
} as Awaited<ReturnType<typeof signInWithStudentId>>;

test('the Google entry opens the Google sign-in screen without signing into Firebase', () => {
  const view = render(<SSOLoginScreen />);
  expect(view.getByRole('header', { name: '登入 nuni' })).toBeTruthy();
  expect(view.getByRole('header', { name: '學校帳號' })).toBeTruthy();
  // Captions, intros and footnotes are gone (AGENTS.md).
  for (const removed of [
    '和網頁版使用同一個帳號',
    '從你的課程開始。',
    '只有讀取個人校務資料，才需要連線學校帳號。',
    '使用靜宜 E 校園帳號與密碼',
    '本次可讀取的資料',
    '已同步的資料可離線查看，更新內容時仍需網路連線。',
    '不用學校帳號，也能匯入',
  ]) {
    expect(view.queryByText(removed)).toBeNull();
  }
  expect(view.queryByText(/用於加入課程/)).toBeNull();
  expect(view.queryByText(/Firebase|Firestore|Client ID|Demo|TronClass|OAuth/)).toBeNull();
  fireEvent.press(view.getByText('使用 Google 登入'));
  expect(mockNavigation.navigate).toHaveBeenCalledWith('GoogleSignIn');
  expect(signInWithCredential).not.toHaveBeenCalled();
  expect(signInWithStudentId).not.toHaveBeenCalled();
  expect(mockRefreshProfile).not.toHaveBeenCalled();
});

test('the login form shows the school picker and no source guide paragraphs', () => {
  const view = render(<SSOLoginScreen />);
  expect(view.getByLabelText('學校：靜宜大學')).toBeTruthy();
  expect(view.queryByText('E 校園目前暫停讀取課表、歷年成績與學分紀錄。')).toBeNull();
  expect(view.queryByText('此版本尚未開啟玩課雲課程連線。')).toBeNull();
  Object.assign(Constants.expoConfig!, { extra: { appEnv: 'development', tronClassDataEnabled: true } });
  view.rerender(<SSOLoginScreen />);
  expect(view.queryByText(/玩課雲連線成功後會顯示課程清單的讀取結果/)).toBeNull();
  expect(view.getByTestId('student-id-input').props.placeholder).toBe('輸入學號或教職員帳號');
  expect(view.getByTestId('student-password-input').props.placeholder).toBe('輸入密碼');
});

test('school availability failures can be retried without signing in or claiming closure', async () => {
  resetSchoolLoginProviderCache();
  const request = jest.fn()
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce({
      ok: true,
      text: async () => JSON.stringify({ studentId: true }),
    } as Response);
  globalThis.fetch = request as typeof fetch;
  const view = render(<SSOLoginScreen />);
  expect(view.getByText('確認學校登入方式')).toBeTruthy();
  expect(view.queryByTestId('student-password-input')).toBeNull();
  await view.findByText('無法確認學校登入方式');
  expect(view.queryByText('學校連線尚未開放')).toBeNull();
  expect(view.getByRole('button', { name: '使用 Google 登入' })).toBeEnabled();
  await act(async () => fireEvent.press(view.getByRole('button', { name: '重新確認學校登入' })));
  expect(await view.findByTestId('student-id-input')).toBeTruthy();
  expect(view.queryByText('無法確認學校登入方式')).toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
  expect(request.mock.calls.every(([url]) => url === 'https://nuni.tw/api/nuni/sign-in-options?scope=school&schoolId=pu')).toBe(true);
  expect(signInWithStudentId).not.toHaveBeenCalled();
  expect(signInWithCredential).not.toHaveBeenCalled();
});

test('a late Providence capability cannot open credentials after changing schools', async () => {
  resetSchoolLoginProviderCache();
  let finish!: (value: Response) => void;
  const request = jest.fn().mockImplementationOnce(
    () => new Promise((resolve) => { finish = resolve; }),
  );
  globalThis.fetch = request as typeof fetch;
  const view = render(<SSOLoginScreen />);
  expect(view.getByText('確認學校登入方式')).toBeTruthy();
  mockSchool = { id: 'nthu', name: '國立清華大學', shortName: '清大' };
  view.rerender(<SSOLoginScreen />);
  expect(view.getByText('學校連線尚未開放')).toBeTruthy();
  await act(async () => finish({
    ok: true,
    text: async () => JSON.stringify({ studentId: true }),
  } as Response));
  expect(view.queryByTestId('student-id-input')).toBeNull();
  expect(view.queryByTestId('student-password-input')).toBeNull();
  expect(view.queryByText('重新確認學校登入')).toBeNull();
  expect(request).toHaveBeenCalledTimes(1);
  expect(signInWithStudentId).not.toHaveBeenCalled();
});

test('a pending school request keeps both the form and platform navigation locked', () => {
  jest.mocked(signInWithStudentId).mockImplementation(() => new Promise(() => undefined));
  const view = render(<SSOLoginScreen />);
  enterSchoolCredentials(view);
  fireEvent.press(view.getByRole('button', { name: '登入' }));
  expect(view.getByRole('progressbar', { name: '登入處理中，確認學校帳號' })).toBeTruthy();
  expect(view.queryByRole('button', { name: '重新嘗試' })).toBeNull();
  const platform = view.getByRole('button', { name: '使用 Google 登入' });
  expect(platform).toBeDisabled();
  fireEvent.press(platform);
  fireEvent.press(view.getByRole('button', { name: '登入中…' }));
  expect(mockNavigation.navigate).not.toHaveBeenCalled();
  expect(signInWithStudentId).toHaveBeenCalledTimes(1);
});

test.each(['school', 'platform'] as const)(
  '%s owns the same-tick lock before captured handlers can start the other flow',
  (first) => {
    jest.mocked(signInWithStudentId).mockImplementation(() => new Promise(() => undefined));
    const view = render(<SSOLoginScreen />);
    enterSchoolCredentials(view);
    const buttons = view.UNSAFE_getAllByType(ActionButton);
    const school = buttons.find((button) => button.props.label === '登入')!.props.onPress;
    const platform = buttons.find((button) => button.props.label === '使用 Google 登入')!.props
      .onPress;
    act(() => {
      if (first === 'school') {
        void school();
        void school();
        platform();
      } else {
        platform();
        platform();
        void school();
      }
    });
    expect(signInWithStudentId).toHaveBeenCalledTimes(first === 'school' ? 1 : 0);
    expect(mockNavigation.navigate).toHaveBeenCalledTimes(first === 'platform' ? 1 : 0);
    expect(signInWithCredential).not.toHaveBeenCalled();
  },
);

test('returning from the platform account page restores the school form', () => {
  const view = render(<SSOLoginScreen />);
  enterSchoolCredentials(view);
  fireEvent.press(view.getByText('使用 Google 登入'));
  expect(view.getByTestId('student-id-input').props.editable).toBe(false);
  act(() => mockFocus?.());
  expect(view.getByTestId('student-id-input').props.editable).toBe(true);
  expect(view.getByRole('button', { name: '登入' })).not.toBeDisabled();
});

test('a failed school request unlocks the platform choice and supports a school retry', async () => {
  jest.mocked(signInWithStudentId).mockRejectedValueOnce(new Error('invalid credentials'));
  const view = render(<SSOLoginScreen />);
  enterSchoolCredentials(view);
  fireEvent.press(view.getByRole('button', { name: '登入' }));
  await view.findByText('學校帳號登入未完成，請確認帳號密碼與網路連線後重試。');
  // LA007: the error sits under the password field; 其他登入方式 stays available.
  expect(view.getByRole('button', { name: '其他登入方式' })).not.toBeDisabled();
  expect(view.queryByText('重新嘗試')).toBeNull();
  expect(view.getByTestId('student-id-input').props.editable).toBe(true);
  expect(view.getByTestId('student-id-input').props.value).toBe('S123456');
  fireEvent.changeText(view.getByTestId('student-password-input'), 'second-password');
  await act(async () => fireEvent.press(view.getByRole('button', { name: '重新登入' })));
  expect(signInWithStudentId).toHaveBeenCalledTimes(2);
});

test('school success keeps both flows locked and cancels the automatic continuation after unmount', async () => {
  jest.useFakeTimers();
  try {
    jest.mocked(signInWithStudentId).mockResolvedValueOnce(schoolResult);
    const goBack = jest.fn();
    const view = render(<SSOLoginScreen navigation={{ goBack }} />);
    enterSchoolCredentials(view);
    await act(async () => fireEvent.press(view.getByRole('button', { name: '登入' })));
    // The confirmation is inline (no blocking dialog) and is felt once.
    // M03: the confirmed state replaces the form, so neither flow can start again.
    expect(view.getByRole('header', { name: '校園身分已確認' })).toBeTruthy();
    expect(view.getByText('同學・資訊系')).toBeTruthy();
    expect(view.getByLabelText('學校帳號：已登入')).toBeTruthy();
    expect(mockHaptics.success).toHaveBeenCalledTimes(1);
    expect(Alert.alert).not.toHaveBeenCalled();
    expect(view.queryByRole('button', { name: '登入' })).toBeNull();
    expect(view.queryByRole('button', { name: '使用 Google 登入' })).toBeNull();
    expect(view.queryByTestId('student-id-input')).toBeNull();
    view.unmount();
    act(() => jest.advanceTimersByTime(SCHOOL_LOGIN_CONTINUE_DELAY_INCOMPLETE_MS));
    expect(goBack).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

test('school success leaves the profile refresh to the sign-in service instead of this screen', async () => {
  jest.useFakeTimers();
  try {
    jest.mocked(signInWithStudentId).mockResolvedValueOnce(schoolResult);
    const view = render(<SSOLoginScreen />);
    enterSchoolCredentials(view);
    await act(async () => fireEvent.press(view.getByRole('button', { name: '登入' })));
    expect(view.getByRole('header', { name: '校園身分已確認' })).toBeTruthy();
    // 學校 session 就緒時公開導覽會卸載這個畫面；更新角色由登入服務要求帳號層完成。
    expect(mockRefreshProfile).not.toHaveBeenCalled();
    view.unmount();
    act(() => jest.advanceTimersByTime(250));
  } finally {
    jest.useRealTimers();
  }
});

test('with a screen reader running, the confirmed state waits for 開始使用 instead of leaving on a timer', async () => {
  jest.useFakeTimers();
  const reader = jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(true);
  try {
    jest.mocked(signInWithStudentId).mockResolvedValueOnce(schoolResult);
    const goBack = jest.fn();
    const view = render(<SSOLoginScreen navigation={{ goBack }} />);
    await act(async () => undefined);
    enterSchoolCredentials(view);
    await act(async () => fireEvent.press(view.getByRole('button', { name: '登入' })));
    expect(view.getByRole('header', { name: '校園身分已確認' })).toBeTruthy();
    expect(AccessibilityInfo.announceForAccessibility).toHaveBeenCalledWith(
      '登入完成，歡迎，同學（資訊系）',
    );
    act(() => jest.advanceTimersByTime(SCHOOL_LOGIN_CONTINUE_DELAY_INCOMPLETE_MS * 2));
    expect(goBack).not.toHaveBeenCalled();
    expect(view.getByRole('header', { name: '校園身分已確認' })).toBeTruthy();
    fireEvent.press(view.getByRole('button', { name: '開始使用' }));
    expect(goBack).toHaveBeenCalledTimes(1);
    view.unmount();
  } finally {
    reader.mockRestore();
    jest.useRealTimers();
  }
});

test('a failed school login never plays the success haptic', async () => {
  jest.mocked(signInWithStudentId).mockRejectedValueOnce(new Error('denied'));
  const view = render(<SSOLoginScreen />);
  enterSchoolCredentials(view);
  await act(async () => fireEvent.press(view.getByRole('button', { name: '登入' })));
  expect(view.getByRole('alert')).toHaveTextContent(/學校帳號登入未完成/);
  expect(mockHaptics.success).not.toHaveBeenCalled();
  expect(view.queryByRole('header', { name: '校園身分已確認' })).toBeNull();
});

test('unsynced data of the previous account explains how to sign in as another account', async () => {
  jest.mocked(signInWithStudentId).mockRejectedValueOnce(
    Object.assign(new Error(ACCOUNT_SWITCH_PENDING_OFFLINE_DATA_MESSAGE), {
      code: ACCOUNT_SWITCH_PENDING_OFFLINE_DATA,
    }),
  );
  const view = render(<SSOLoginScreen />);
  enterSchoolCredentials(view);
  fireEvent.press(view.getByRole('button', { name: '登入' }));
  await view.findByText(ACCOUNT_SWITCH_PENDING_OFFLINE_DATA_MESSAGE);
  expect(view.queryByText(/請確認帳號密碼/)).toBeNull();
});

test('school success separates E-campus data from the TronClass course list', async () => {
  jest.useFakeTimers();
  try {
    jest.mocked(signInWithStudentId).mockResolvedValueOnce({
      ...schoolResult,
      syncSummary: {
        incomplete: true,
        items: [
          {
            key: 'timetable',
            title: '課表',
            source: 'E 校園',
            state: 'received',
            detail: '已讀取 6 筆上課紀錄',
          },
          {
            key: 'grades',
            title: '歷年成績',
            source: 'E 校園',
            state: 'received',
            detail: '已讀取 28 筆成績',
          },
          {
            key: 'credits',
            title: '學分',
            source: '歷年修課紀錄',
            state: 'received',
            detail: '可依修課紀錄試算，尚未取得校方完整畢業審核',
          },
          {
            key: 'learning',
            title: '課程清單',
            source: '玩課雲',
            state: 'unavailable',
            detail: '尚未取得課程清單，請重新連線後再試',
          },
        ],
      },
    });
    const goBack = jest.fn();
    const view = render(<SSOLoginScreen navigation={{ goBack }} />);
    enterSchoolCredentials(view);
    await act(async () => fireEvent.press(view.getByRole('button', { name: '登入' })));
    // Each source shows its name and its real state; the per-item captions are gone.
    expect(view.getByLabelText('課表：已更新')).toBeTruthy();
    expect(view.getByLabelText('歷年成績：已更新')).toBeTruthy();
    expect(view.getByLabelText('課程清單：未更新')).toBeTruthy();
    expect(view.queryByText('已讀取 6 筆上課紀錄')).toBeNull();
    expect(view.queryByText('課程清單 · 玩課雲')).toBeNull();
    expect(view.queryByText('部分資料尚未取得，可先查看已完成的項目。')).toBeNull();
    expect(view.queryByText(/尚未取得校方完整畢業審核/)).toBeNull();
    expect(Alert.alert).not.toHaveBeenCalled();
    // Missing data keeps the confirmed result on screen longer before continuing.
    act(() => jest.advanceTimersByTime(SCHOOL_LOGIN_CONTINUE_DELAY_MS));
    expect(goBack).not.toHaveBeenCalled();
    expect(view.getByLabelText('課程清單：未更新')).toBeTruthy();
    act(() => jest.advanceTimersByTime(SCHOOL_LOGIN_CONTINUE_DELAY_INCOMPLETE_MS - SCHOOL_LOGIN_CONTINUE_DELAY_MS));
    expect(goBack).toHaveBeenCalledTimes(1);
    view.unmount();
  } finally {
    jest.useRealTimers();
  }
});

test('guest landing exposes stable native smoke targets and follows shared light/dark colors', () => {
  const view = render(<LoginLandingScreen />);
  expect(view.getByTestId('login-landing')).toHaveStyle({
    backgroundColor: createLightTheme().colors.bg,
  });
  expect(view.getByTestId('login-start')).toHaveStyle({
    backgroundColor: createLightTheme().colors.accent,
  });
  fireEvent.press(view.getByTestId('login-start'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'NuniWorkspace');
  fireEvent.press(view.getByTestId('school-login-start'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'SSOLogin');
  act(() => applyTheme('dark'));
  expect(view.getByTestId('login-landing')).toHaveStyle({
    backgroundColor: createDarkTheme().colors.bg,
  });
  expect(view.getByTestId('login-start')).toHaveStyle({
    backgroundColor: createDarkTheme().colors.accent,
  });
  expect(view.getByText('登入或建立帳號')).toHaveStyle({
    color: createDarkTheme().colors.onAccent,
  });
});

test('school credentials retain explicit accessible names and password autofill semantics', () => {
  const view = render(<SSOLoginScreen />);
  expect(view.getByLabelText('帳號')).toBe(view.getByTestId('student-id-input'));
  expect(view.getByLabelText('密碼')).toBe(view.getByTestId('student-password-input'));
  expect(view.getByLabelText('帳號').props.autoComplete).toBe('username');
  expect(view.getByLabelText('密碼').props.autoComplete).toBe('current-password');
  expect(view.getByLabelText('密碼').props.secureTextEntry).toBe(true);
});

test('school sign-in progress keeps the same stage and form locking without displaying service internals', async () => {
  jest.mocked(signInWithStudentId).mockImplementation(({ onProgress }) => {
    onProgress?.('syncingTronClass', 'TronClass Demo Firebase backend unavailable');
    return new Promise(() => undefined);
  });
  const view = render(<SSOLoginScreen />);
  enterSchoolCredentials(view);
  fireEvent.press(view.getByRole('button', { name: '登入' }));
  expect(signInWithStudentId).toHaveBeenCalledWith(
    expect.objectContaining({ studentId: 'S123456', password: 'test-password' }),
  );
  expect(view.getAllByText('同步課程資料').length).toBeGreaterThan(0);
  expect(view.queryByText(/TronClass|Demo|Firebase|內部登入/)).toBeNull();
  expect(view.getByTestId('student-id-input').props.editable).toBe(false);
  expect(view.getByTestId('student-password-input').props.secureTextEntry).toBe(true);
});

test('school login errors remain failures with a human-readable retry state', async () => {
  jest
    .mocked(signInWithStudentId)
    .mockRejectedValueOnce(new Error('Firebase Firestore Client ID internal error'));
  const view = render(<SSOLoginScreen />);
  enterSchoolCredentials(view);
  fireEvent.press(view.getByRole('button', { name: '登入' }));
  await view.findByText('學校帳號登入未完成，請確認帳號密碼與網路連線後重試。');
  expect(view.getByRole('alert')).toHaveTextContent(/學校帳號登入未完成/);
  expect(view.queryByText(/Firebase|Firestore|Client ID|登入成功/)).toBeNull();
  expect(view.getByRole('button', { name: '重新登入' })).toBeTruthy();
});

test('a school service completion after unmount cannot refresh the screen or show a dialog', async () => {
  let finish!: (result: typeof schoolResult) => void;
  jest.mocked(signInWithStudentId).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const goBack = jest.fn();
  const view = render(<SSOLoginScreen navigation={{ goBack }} />);
  enterSchoolCredentials(view);
  fireEvent.press(view.getByRole('button', { name: '登入' }));
  const progress = jest.mocked(signInWithStudentId).mock.calls[0][0].onProgress;
  view.unmount();
  await act(async () => {
    progress?.('linking');
    finish(schoolResult);
  });
  expect(mockRefreshProfile).not.toHaveBeenCalled();
  expect(Alert.alert).not.toHaveBeenCalled();
  expect(goBack).not.toHaveBeenCalled();
});

test('after login from a storefront, returns to the same shop', async () => {
  jest.useFakeTimers();
  try {
    jest.mocked(signInWithStudentId).mockResolvedValueOnce(schoolResult);
    const goBack = jest.fn();
    const view = render(
      <SSOLoginScreen
        navigation={{ goBack, navigate: mockNavigation.navigate }}
        route={{ params: { returnTo: '/cafeteria/stall' } }}
      />,
    );
    enterSchoolCredentials(view);
    await act(async () => fireEvent.press(view.getByRole('button', { name: '登入並回到原頁面' })));
    expect(view.getByRole('button', { name: '回到原任務' })).toBeTruthy();
    expect(safeNavigate).not.toHaveBeenCalled();
    act(() => jest.advanceTimersByTime(SCHOOL_LOGIN_CONTINUE_DELAY_MS));
    expect(safeNavigate).toHaveBeenCalledTimes(1);
    expect(safeNavigate).toHaveBeenCalledWith(expect.anything(), 'Storefront', {
      cafeteriaId: 'stall',
    });
    expect(goBack).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

test('blocks an off-site returnTo after login', async () => {
  jest.useFakeTimers();
  try {
    jest.mocked(signInWithStudentId).mockResolvedValueOnce(schoolResult);
    const goBack = jest.fn();
    const view = render(
      <SSOLoginScreen
        navigation={{ goBack, navigate: mockNavigation.navigate }}
        route={{ params: { returnTo: 'https://evil.test' } }}
      />,
    );
    enterSchoolCredentials(view);
    await act(async () => fireEvent.press(view.getByRole('button', { name: '登入' })));
    // Continuing right away from the confirmed state takes the same guarded route, once.
    fireEvent.press(view.getByRole('button', { name: '開始使用' }));
    act(() => jest.advanceTimersByTime(SCHOOL_LOGIN_CONTINUE_DELAY_INCOMPLETE_MS));
    expect(safeNavigate).not.toHaveBeenCalled();
    expect(goBack).toHaveBeenCalledTimes(1);
  } finally {
    jest.useRealTimers();
  }
});

test('an already displayed success state cannot navigate after its screen unmounts', async () => {
  jest.useFakeTimers();
  try {
    jest.mocked(signInWithStudentId).mockResolvedValueOnce(schoolResult);
    const goBack = jest.fn();
    const view = render(<SSOLoginScreen navigation={{ goBack }} />);
    enterSchoolCredentials(view);
    await act(async () => fireEvent.press(view.getByRole('button', { name: '登入' })));
    const confirm = view.getByRole('button', { name: '開始使用' }).props.onClick;
    expect(typeof confirm).toBe('function');
    view.unmount();
    act(() => confirm?.());
    act(() => jest.advanceTimersByTime(SCHOOL_LOGIN_CONTINUE_DELAY_INCOMPLETE_MS));
    expect(goBack).not.toHaveBeenCalled();
    expect(Alert.alert).not.toHaveBeenCalled();
  } finally {
    jest.useRealTimers();
  }
});

test('a restored platform account has a return entry rather than another registration prompt', () => {
  mockPlatformAuth.session = { platformAccountId: 'pa-restored' };
  const view = render(<LoginLandingScreen />);
  expect(view.getByRole('button', { name: '回到我的課程' })).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '開啟課表助理' }));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'NuniTimetableAssistant');
  expect(view.queryByText('登入或建立帳號')).toBeNull();
  fireEvent.press(view.getByTestId('login-start'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'NuniWorkspace', { tab: 'courses' });
});

test('an unknown platform account state remains an explicit recovery entry', () => {
  mockPlatformAuth.error = '無法確認登入狀態，請重新連線後再試。';
  const view = render(<LoginLandingScreen />);
  expect(view.getByRole('alert')).toHaveTextContent(mockPlatformAuth.error);
  fireEvent.press(view.getByRole('button', { name: '查看登入問題' }));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'NuniWorkspace');
  expect(view.queryByText('回到我的課程')).toBeNull();
  expect(view.queryByRole('button', { name: '開啟課表助理' })).toBeNull();
});

test('pending logout explains the next step without presenting a restored account', () => {
  mockPlatformAuth.session = { platformAccountId: 'pa-restored' };
  mockPlatformAuth.pendingLogout = true;
  const view = render(<LoginLandingScreen />);
  expect(view.getByRole('alert')).toHaveTextContent(/上次登出還沒完成/);
  fireEvent.press(view.getByRole('button', { name: '處理未完成的登出' }));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'NuniWorkspace');
  expect(view.queryByText('回到我的課程')).toBeNull();
  expect(view.queryByRole('button', { name: '開啟課表助理' })).toBeNull();
});

test('hides the school login button when no usable school provider is listed', () => {
  setSchoolLoginProviderKinds([]);
  const landing = render(<LoginLandingScreen />);
  expect(
    landing.getByText('尚未開放學號登入，可在「更多入口」手動匯入。'),
  ).toBeTruthy();
  expect(landing.queryByTestId('school-login-start')).toBeNull();
  expect(landing.queryByText('前往學校登入')).toBeNull();
  landing.unmount();
  const direct = render(<SSOLoginScreen />);
  // The explanation moved to the import action's screen-reader hint.
  expect(direct.queryByText(SCHOOL_LOGIN_BIND_HINT)).toBeNull();
  expect(direct.getByRole('button', { name: '匯入課表或成績' }).props.accessibilityHint).toBe(
    SCHOOL_LOGIN_BIND_HINT,
  );
  expect(direct.queryByTestId('student-password-input')).toBeNull();
  expect(direct.queryByText('使用學號登入')).toBeNull();
});

test('a release without school SSO keeps public and platform entries, but does not collect school credentials', () => {
  Object.assign(Constants.expoConfig!, {
    extra: {
      appEnv: 'production',
      release: {
        releasedSchoolIds: [],
        features: { sso: false },
      },
    },
  });
  setSchoolLoginProviderKinds([]);
  const landing = render(<LoginLandingScreen />);
  expect(
    landing.getByText('尚未開放學號登入，可在「更多入口」手動匯入。'),
  ).toBeTruthy();
  expect(landing.queryByTestId('school-login-start')).toBeNull();
  fireEvent.press(landing.getByTestId('public-Map'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'Map');
  fireEvent.press(landing.getByTestId('login-start'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'NuniWorkspace');
  landing.unmount();
  const direct = render(<SSOLoginScreen />);
  expect(direct.getByText('學校連線尚未開放')).toBeTruthy();
  expect(direct.queryByTestId('student-password-input')).toBeNull();
  expect(direct.queryByText('使用學號登入')).toBeNull();
  fireEvent.press(direct.getByText('使用 Google 登入'));
  expect(mockNavigation.navigate).toHaveBeenCalledWith('GoogleSignIn');
  expect(signInWithStudentId).not.toHaveBeenCalled();
});

test.each(['production', 'preview'])('paused PU login never displays credential fields in %s', async (appEnv) => {
  Object.assign(Constants.expoConfig!, {
    extra: {
      appEnv,
      tronClassDataEnabled: true,
      release: { releasedSchoolIds: ['pu'], features: { enabled: true, sso: true } },
    },
  });
  setSchoolLoginProviderKinds(['school-issued']);
  const landing = render(<LoginLandingScreen />);
  expect(landing.queryByTestId('school-login-start')).toBeNull();
  expect(landing.getByTestId('school-tronclass-connect').props.accessibilityHint).toBe(
    '需登入 nuni 並連接靜宜帳號。',
  );
  openMoreEntries(landing);
  expect(landing.getByTestId('school-tronclass-open')).toBeTruthy();
  expect(landing.getByTestId('login-start')).toBeTruthy();
  landing.unmount();

  const direct = render(<SSOLoginScreen />);
  expect(direct.queryByTestId('student-password-input')).toBeNull();
  await act(async () => {});
  expect(direct.queryByTestId('student-id-input')).toBeNull();
  expect(direct.queryByTestId('student-password-input')).toBeNull();
  expect(direct.getByRole('button', { name: '使用 Google 登入' })).toBeTruthy();
  expect(signInWithStudentId).not.toHaveBeenCalled();
});

test('the guest school-login entry always follows the selected university', () => {
  const view = render(<LoginLandingScreen />);
  expect(view.getByTestId('school-login-start')).toBeTruthy();
  expect(view.getByText('使用學校帳號登入')).toBeTruthy();
  // The school and Google accounts are verified separately; the entry says so to assistive tech.
  expect(view.getByTestId('school-login-start').props.accessibilityHint).toBe(
    '學校帳號與 Google 帳號分開驗證。',
  );
  expect(view.queryByTestId('school-login-hint')).toBeNull();
  expect(view.queryByText(/尚未開放學號登入/)).toBeNull();
  expect(view.queryByText('學校帳號（尚未開放）')).toBeNull();
  expect(view.queryByText('學號登入（尚未開放）')).toBeNull();
  expect(view.queryByText(/可直接使用 e 校園帳號/)).toBeNull();
  expect(view.queryByText(/提供學號直接連線/)).toBeNull();
  expect(view.queryByText('可連線')).toBeNull();
  expect(view.queryByText('使用學號連線')).toBeNull();
  expect(view.queryByText(/可以連線支援的校務系統/)).toBeNull();
  mockSchool = { id: 'nthu', name: '國立清華大學', shortName: '清大' };
  view.rerender(<LoginLandingScreen />);
  expect(view.queryByTestId('school-login-start')).toBeNull();
  expect(view.getByTestId('school-login-hint')).toBeTruthy();
  expect(
    view.getByText('尚未開放學號登入，可在「更多入口」手動匯入。'),
  ).toBeTruthy();
  expect(view.getByTestId('login-start')).toBeTruthy();
  mockSchool = { id: 'pu', name: '靜宜大學', shortName: '靜宜' };
  view.rerender(<LoginLandingScreen />);
  expect(view.getByTestId('school-login-start')).toBeTruthy();
  expect(view.queryByText('可連線')).toBeNull();
  expect(view.queryByText('使用學號連線')).toBeNull();
  expect(view.queryByText(/提供學號直接連線/)).toBeNull();
});

test('the official TronClass directory opens without a nuni campus or account', async () => {
  mockSchool = { id: '', name: '', shortName: '' };
  const view = render(<LoginLandingScreen />);
  // Without a campus there is nothing to import, so the disclosure does not promise it.
  expect(view.getByLabelText('更多入口').props.accessibilityHint).toBe('學校官網、失物招領');
  expect(view.queryByText('學校官網、失物招領')).toBeNull();
  expect(view.queryByText(/匯入學校資料/)).toBeNull();
  openMoreEntries(view);
  expect(view.queryByTestId('school-import-start')).toBeNull();
  expect(view.queryByTestId('school-tronclass-open')).toBeNull();
  expect(view.queryByTestId('school-login-start')).toBeNull();
  expect(view.queryByText(/官網登入不會同步課程到 nuni/)).toBeNull();
  expect(view.getByRole('link', { name: '在 TronClass 官網選校' }).props.accessibilityHint).toMatch(
    /不會將課程同步到 nuni/,
  );
  const directory = view.getByRole('link', { name: '在 TronClass 官網選校' });
  await act(async () => fireEvent.press(directory));
  expect(webBrowserOpenWithPuTronClassGate).toHaveBeenCalledTimes(1);
  expect(webBrowserOpenWithPuTronClassGate).toHaveBeenCalledWith('https://az.tronclass.com/login#/');
  expect(signInWithStudentId).not.toHaveBeenCalled();
  expect(signInWithCredential).not.toHaveBeenCalled();
  expect(safeNavigate).not.toHaveBeenCalled();
});

describe('official school TronClass action on the guest landing', () => {
  function enablePuTronClass() {
    Object.assign(Constants.expoConfig!, { extra: { appEnv: 'development', tronClassDataEnabled: true } });
  }

  test.each([
    ['fju', '輔仁大學', 'https://elearn2.fju.edu.tw/'],
    ['ttu', '大同大學', 'https://ilearn.ttu.edu.tw/'],
  ])('%s opens the catalog address as an external site without signing in or syncing', async (id, name, url) => {
    enablePuTronClass();
    mockSchool = { id, name, shortName: name };
    const view = render(<LoginLandingScreen />);
    expect(view.queryByRole('button', { name: '在 nuni 連接靜宜玩課雲' })).toBeNull();
    expect(view.queryByText(/在校方網站登入，不會同步到 nuni/)).toBeNull();
    expect(view.getByTestId('school-tronclass-open').props.accessibilityHint).toMatch(
      /在校方網站登入，不會同步到 nuni/,
    );
    await act(async () => fireEvent.press(view.getByTestId('school-tronclass-open')));
    expect(webBrowserOpenWithPuTronClassGate).toHaveBeenCalledTimes(1);
    expect(webBrowserOpenWithPuTronClassGate).toHaveBeenCalledWith(url);
    expect(signInWithStudentId).not.toHaveBeenCalled();
    expect(signInWithCredential).not.toHaveBeenCalled();
    expect(mockRefreshProfile).not.toHaveBeenCalled();
    expect(safeNavigate).not.toHaveBeenCalled();
    expect(view.queryByTestId('school-tronclass-open-failed')).toBeNull();
  });

  test('PU is hidden when the build gate blocks TronClass and opens through the gate when enabled', async () => {
    const view = render(<LoginLandingScreen />);
    openMoreEntries(view);
    expect(view.getByTestId('school-login-start')).toBeTruthy();
    expect(view.queryByTestId('school-tronclass-open')).toBeNull();
    expect(view.queryByRole('button', { name: '在 nuni 連接靜宜玩課雲' })).toBeNull();
    expect(view.getByRole('link', { name: '在 TronClass 官網選校' })).toBeTruthy();
    enablePuTronClass();
    view.rerender(<LoginLandingScreen />);
    await act(async () => fireEvent.press(view.getByRole('button', { name: '在 nuni 連接靜宜玩課雲' })));
    expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'TronClassWorkspace');
    expect(webBrowserOpenWithPuTronClassGate).not.toHaveBeenCalled();
    await act(async () => fireEvent.press(view.getByTestId('school-tronclass-open')));
    expect(webBrowserOpenWithPuTronClassGate).toHaveBeenCalledWith('https://tronclass.pu.edu.tw/');
    expect(signInWithStudentId).not.toHaveBeenCalled();
  });

  test('settled guests see their school course destination before the assistant and public services', () => {
    enablePuTronClass();
    const view = render(<LoginLandingScreen />);
    const entries = () => view
      .getAllByTestId(/^(school-tronclass-connect|school-tronclass-open|workspace-start|public-Map)$/)
      .map((entry) => entry.props.testID);
    // The course destination sits with the account actions; the second portal waits under 更多入口.
    expect(entries()).toEqual(['school-tronclass-connect', 'workspace-start', 'public-Map']);
    openMoreEntries(view);
    expect(entries()).toEqual([
      'school-tronclass-connect', 'workspace-start', 'public-Map', 'school-tronclass-open',
    ]);
    expect(view.getAllByTestId('login-start')).toHaveLength(1);
    mockSchool = { id: 'fju', name: '輔仁大學', shortName: '輔大' };
    view.rerender(<LoginLandingScreen />);
    expect(entries()).toEqual(['school-tronclass-open', 'workspace-start', 'public-Map']);
    expect(view.getByTestId('public-Map')).toBeTruthy();
    expect(view.getByTestId('login-start')).toBeTruthy();
    mockSchoolReady = false;
    view.rerender(<LoginLandingScreen />);
    expect(view.queryByTestId('school-tronclass-open')).toBeNull();
  });

  test.each([
    { session: { platformAccountId: 'pa-restored' } },
    { pendingLogout: true },
    { error: '無法確認登入狀態' },
    { loading: true },
  ])('keeps the platform account ahead of school setup when its state is %j', (state) => {
    enablePuTronClass();
    Object.assign(mockPlatformAuth, state);
    const view = render(<LoginLandingScreen />);
    const actions = view.getAllByRole('button');
    const platform = actions.indexOf(view.getByTestId('login-start'));
    const workspace = actions.indexOf(view.getByRole('button', { name: '在 nuni 連接靜宜玩課雲' }));
    expect(platform).toBeGreaterThanOrEqual(0);
    expect(workspace).toBeGreaterThan(platform);
  });

  test('switching schools replaces or removes the action', () => {
    mockSchool = { id: 'fju', name: '輔仁大學', shortName: '輔大' };
    const view = render(<LoginLandingScreen />);
    // An external site carries the external-link mark.
    expect(view.getByText('開啟學校官方 輔大 TronClass ↗')).toBeTruthy();
    mockSchool = { id: 'nthu', name: '國立清華大學', shortName: '清大' };
    view.rerender(<LoginLandingScreen />);
    expect(view.queryByTestId('school-tronclass-open')).toBeNull();
    mockSchool = { id: 'fju', name: '輔仁大學', shortName: '輔大' };
    view.rerender(<LoginLandingScreen />);
    expect(view.getByTestId('school-tronclass-open')).toBeTruthy();
  });

  test('the native connector follows the confirmed Providence school identity', () => {
    enablePuTronClass();
    mockSchool = { id: 'tw-pu', name: '靜宜大學', shortName: '靜宜' };
    const view = render(<LoginLandingScreen />);
    expect(view.getByText('在 nuni 連接靜宜玩課雲')).toBeTruthy();
    mockSchool = { id: 'pu', name: '輔仁大學', shortName: '輔大' };
    view.rerender(<LoginLandingScreen />);
    expect(view.queryByText('在 nuni 連接靜宜玩課雲')).toBeNull();
  });

  test('a failed opening is reported, and a late failure cannot affect the next school', async () => {
    let finish!: (opened: boolean) => void;
    jest.mocked(webBrowserOpenWithPuTronClassGate).mockImplementationOnce(
      () => new Promise<boolean>((resolve) => {
        finish = resolve;
      }),
    );
    mockSchool = { id: 'fju', name: '輔仁大學', shortName: '輔大' };
    const view = render(<LoginLandingScreen />);
    fireEvent.press(view.getByTestId('school-tronclass-open'));
    mockSchool = { id: 'nthu', name: '國立清華大學', shortName: '清大' };
    view.rerender(<LoginLandingScreen />);
    await act(async () => finish(false));
    mockSchool = { id: 'fju', name: '輔仁大學', shortName: '輔大' };
    view.rerender(<LoginLandingScreen />);
    expect(view.queryByTestId('school-tronclass-open-failed')).toBeNull();

    jest.mocked(webBrowserOpenWithPuTronClassGate).mockResolvedValueOnce(false);
    await act(async () => fireEvent.press(view.getByTestId('school-tronclass-open')));
    expect(view.getByTestId('school-tronclass-open-failed')).toHaveTextContent('無法開啟學校網站，請稍後再試。');
    expect(signInWithStudentId).not.toHaveBeenCalled();
  });
});

test('a direct school login route cannot show Providence credentials while browsing NTHU', () => {
  mockSchool = { id: 'nthu', name: '國立清華大學', shortName: '清大' };
  const view = render(<SSOLoginScreen />);
  expect(view.getByText('國立清華大學')).toBeTruthy();
  expect(view.getByText('學校連線尚未開放')).toBeTruthy();
  expect(view.queryByText(SCHOOL_LOGIN_BIND_HINT)).toBeNull();
  expect(view.queryByTestId('student-id-input')).toBeNull();
  expect(view.queryByTestId('student-password-input')).toBeNull();
  expect(view.getByRole('button', { name: '使用 Google 登入' })).not.toBeDisabled();
  expect(signInWithStudentId).not.toHaveBeenCalled();
});

test('changing university cancels the old credential form and drops its late response', async () => {
  let resolveSchoolLogin!: (value: typeof schoolResult) => void;
  jest.mocked(signInWithStudentId).mockImplementation(
    () =>
      new Promise((resolve) => {
        resolveSchoolLogin = resolve;
      }),
  );
  const view = render(<SSOLoginScreen />);
  enterSchoolCredentials(view);
  fireEvent.press(view.getByRole('button', { name: '登入' }));
  expect(signInWithStudentId).toHaveBeenCalledWith(expect.objectContaining({ schoolId: 'pu' }));
  mockSchool = { id: 'nthu', name: '國立清華大學', shortName: '清大' };
  view.rerender(<SSOLoginScreen />);
  expect(view.queryByTestId('student-password-input')).toBeNull();
  expect(view.getByRole('button', { name: '使用 Google 登入' })).not.toBeDisabled();
  await act(async () => {
    resolveSchoolLogin(schoolResult);
  });
  expect(mockRefreshProfile).not.toHaveBeenCalled();
  expect(Alert.alert).not.toHaveBeenCalled();
});

test('public landing shows the current browsing campus and opens its library without school login', () => {
  const view = render(<LoginLandingScreen />);
  // The browsing campus is the masthead pill, visible before any scrolling.
  expect(view.getByTestId('school-picker-open').props.accessibilityLabel).toBe(
    '目前瀏覽靜宜大學，選擇其他學校',
  );
  expect(view.getByText('靜宜大學')).toBeTruthy();
  expect(view.getByTestId('public-Library')).toBeTruthy();
  fireEvent.press(view.getByTestId('public-Library'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'Library');
  expect(signInWithStudentId).not.toHaveBeenCalled();
});

test('public landing exposes school-scoped CourseCatalog Health Dormitory Career entries', () => {
  const view = render(<LoginLandingScreen />);
  expect(view.getByRole('button', { name: '課綱查詢' })).toBeTruthy();
  fireEvent.press(view.getByTestId('public-CourseCatalog'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'CourseCatalog');
  fireEvent.press(view.getByTestId('public-Health'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'Health');
  fireEvent.press(view.getByTestId('public-Dormitory'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'Dormitory');
  fireEvent.press(view.getByTestId('public-Career'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'Career');
  mockSchool = { id: 'ncku', name: '國立成功大學', shortName: '成大' };
  view.rerender(<LoginLandingScreen />);
  expect(view.getByRole('button', { name: '宿舍服務' })).toBeTruthy();
  expect(view.getByRole('button', { name: '宿舍服務' })).toHaveProp(
    'accessibilityHint',
    expect.stringMatching(/設備問題僅存為個人備忘/),
  );
  expect(view.queryByText(/設備問題僅存為個人備忘/)).toBeNull();
  expect(view.queryByText(/單號|已送出給學校|查詢進度/)).toBeNull();
  expect(signInWithStudentId).not.toHaveBeenCalled();
});

test('guest campus connection keeps the self-import path one tap away under 更多入口', () => {
  mockSchool = { id: 'ntu', name: '國立臺灣大學', shortName: '臺大' };
  const view = render(<LoginLandingScreen />);
  expect(view.queryByTestId('school-login-start')).toBeNull();
  expect(
    view.getByText('尚未開放學號登入，可在「更多入口」手動匯入。'),
  ).toBeTruthy();
  openMoreEntries(view);
  fireEvent.press(view.getByTestId('school-import-start'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'PersonalImport', {
    kind: 'timetable',
  });
  expect(view.queryByTestId('school-login-start')).toBeNull();
});

test('a campus without school login offers an import action in the native account screen', () => {
  mockSchool = { id: 'ntu', name: '國立臺灣大學', shortName: '臺大' };
  const view = render(<SSOLoginScreen />);
  expect(view.queryByTestId('student-id-input')).toBeNull();
  expect(view.queryByText('匯入課表、成績或活動')).toBeNull();
  fireEvent.press(view.getByText('匯入課表或成績'));
  expect(mockNavigation.navigate).toHaveBeenCalledWith('PersonalImport');
  expect(signInWithStudentId).not.toHaveBeenCalled();
});

test('teacher LMS outage tells the user teacher login is temporarily unavailable', async () => {
  jest.mocked(signInWithStudentId).mockRejectedValueOnce(new Error('老師登入暫時無法使用'));
  const view = render(<SSOLoginScreen />);
  enterSchoolCredentials(view);
  fireEvent.press(view.getByRole('button', { name: '登入' }));
  await view.findByText('老師登入暫時無法使用');
  expect(view.getByRole('alert')).toHaveTextContent('老師登入暫時無法使用');
  expect(view.queryByText(/學校帳號登入未完成|請確認帳號密碼/)).toBeNull();
});

test('E-campus pause shows the pause notice instead of a credential failure', async () => {
  jest.mocked(signInWithStudentId).mockRejectedValueOnce(new Error(PU_ECAMPUS_DATA_PAUSED_MESSAGE));
  const view = render(<SSOLoginScreen />);
  enterSchoolCredentials(view);
  fireEvent.press(view.getByRole('button', { name: '登入' }));
  await view.findByText(PU_ECAMPUS_DATA_PAUSED_MESSAGE);
  expect(view.getByRole('alert')).toHaveTextContent(PU_ECAMPUS_DATA_PAUSED_MESSAGE);
  expect(view.queryByText(/請確認帳號密碼/)).toBeNull();
});

test('legacy teacher LMS copy still shows the current teacher-unavailable notice', async () => {
  jest
    .mocked(signInWithStudentId)
    .mockRejectedValueOnce(new Error('老師登入暫未開放；學生請輸入純數字學號'));
  const view = render(<SSOLoginScreen />);
  enterSchoolCredentials(view);
  fireEvent.press(view.getByRole('button', { name: '登入' }));
  await view.findByText('老師登入暫時無法使用');
  expect(view.queryByText(/暫未開放|純數字學號/)).toBeNull();
});

test('the school-account settings shortcut precedes personal content and opens the actual settings route', () => {
  mockAuthUser = { uid: 'firebase-a', displayName: '同學' };
  mockAuthProfile = { uid: 'firebase-a', displayName: '同學' };
  const view = render(<MeAiFirstScreen />);
  expect(view.getByTestId('me-home')).toBeTruthy();
  expect(view.getByRole('header', { name: '同學' })).toBeTruthy();
  const settings = view.getByRole('button', { name: '使用設定' });
  expect(settings.props.testID).toBe('me-open-settings');
  expect(view.getAllByRole('button', { name: '使用設定' })).toHaveLength(1);
  const buttons = view.getAllByRole('button');
  expect(buttons.indexOf(settings)).toBeLessThan(
    buttons.indexOf(view.getByRole('button', { name: '收藏的活動' })),
  );
  fireEvent.press(settings);
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'Settings');
});

test('school-account me page opens the timetable assistant only with a verified nuni session', () => {
  mockAuthUser = { uid: 'firebase-a', displayName: '同學', email: 'a@pu.edu.tw' };
  mockAuthProfile = { uid: 'firebase-a', displayName: '同學', department: '資訊系' };
  mockPlatformAuth.session = { platformAccountId: 'pa-restored' };
  const view = render(<MeAiFirstScreen />);
  fireEvent.press(view.getByText('開啟課表助理'));
  expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'NuniTimetableAssistant');
});

test('school-account me page shows the nuni chip only for a verified nuni session', () => {
  mockAuthUser = { uid: 'firebase-a', displayName: '同學' };
  mockAuthProfile = { uid: 'firebase-a', displayName: '同學' };
  const view = render(<MeAiFirstScreen />);
  expect(view.getByText('學校帳號 已登入')).toBeTruthy();
  expect(view.queryByText('nuni 帳號 已登入')).toBeNull();
  expect(view.queryByText('Google 帳號 已連線')).toBeNull();
  mockPlatformAuth.session = { platformAccountId: 'pa-restored' };
  view.rerender(<MeAiFirstScreen />);
  expect(view.getByText('nuni 帳號 已登入')).toBeTruthy();
  expect(view.queryByText('Google 帳號 已連線')).toBeNull();
  for (const state of [{ loading: true }, { pendingLogout: true }, { error: '無法確認登入狀態' }]) {
    mockPlatformAuth = { session: { platformAccountId: 'pa-restored' }, loading: false, error: '', pendingLogout: false, ...state };
    view.rerender(<MeAiFirstScreen />);
    expect(view.queryByText('nuni 帳號 已登入')).toBeNull();
  }
});

test('school-account me page hides the timetable assistant without a verified nuni session', () => {
  mockAuthUser = { uid: 'firebase-a', displayName: '同學' };
  mockAuthProfile = { uid: 'firebase-a', displayName: '同學' };
  const view = render(<MeAiFirstScreen />);
  expect(view.queryByText('開啟課表助理')).toBeNull();
  mockPlatformAuth.session = { platformAccountId: 'pa-restored' };
  mockPlatformAuth.pendingLogout = true;
  view.rerender(<MeAiFirstScreen />);
  expect(view.queryByText('開啟課表助理')).toBeNull();
});

test('native school login failure clears the password and allows a fresh attempt', async () => {
  jest.mocked(signInWithStudentId).mockRejectedValueOnce(new Error('invalid credentials'));
  const view = render(<SSOLoginScreen />);
  enterSchoolCredentials(view);
  fireEvent.press(view.getByRole('button', { name: '登入' }));
  await view.findByText('學校帳號登入未完成，請確認帳號密碼與網路連線後重試。');
  expect(view.getByTestId('student-password-input').props.value).toBe('');
  expect(view.getByTestId('student-id-input').props.value).toBe('S123456');
});
