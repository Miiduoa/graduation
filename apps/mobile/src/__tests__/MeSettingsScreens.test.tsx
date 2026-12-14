import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { Linking } from 'react-native';

let mockAuth: {
  user: { uid: string; email?: string } | null;
  profile: { uid: string; role?: string; displayName?: string } | null;
  profileLoading?: boolean;
  isAdmin?: boolean;
};
let mockPlatform: {
  session: { platformAccountId: string; context?: string } | null;
  loading?: boolean;
  error?: string;
  pendingLogout?: boolean;
} | null = null;
let mockIsStudent = true;
let mockIsTeacher = false;
let mockLegalBase: string | null = 'https://nuni.tw';
let mockPerception: {
  ready: boolean;
  state: { memories: { text: string; updatedAt: number }[] } | null;
} | null = null;
let mockWork = { roles: [] as { id: string }[], pending: false, failed: false, retry: jest.fn() };
const mockNavigation = { navigate: jest.fn(), dispatch: jest.fn() };
const mockSetMode = jest.fn();
const mockUpdateSetting = jest.fn();

jest.mock('../state/auth', () => ({ useAuth: () => mockAuth }));
jest.mock('../state/nuniSession', () => ({
  useNuniSession: () => mockPlatform,
  useOptionalNuniSession: () => mockPlatform,
}));
jest.mock('../state/school', () => ({
  useSchool: () => ({ school: { id: 'pu', name: '靜宜大學' } }),
  useOptionalSchool: () => ({ school: { id: 'pu', name: '靜宜大學' } }),
}));
jest.mock('../state/theme', () => ({
  useThemeMode: () => ({ mode: 'light', appearanceMode: 'system', setMode: mockSetMode }),
}));
jest.mock('../state/accessibility', () => ({
  useOptionalAccessibility: () => ({
    settings: { textSize: 'medium' },
    updateSetting: mockUpdateSetting,
  }),
}));
jest.mock('../state/agentPerceptionContext', () => ({
  useOptionalAgentPerception: () => mockPerception,
}));
jest.mock('../components/AgentAwarenessSettings', () => ({ AgentAwarenessSettings: () => null }));
jest.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({ isStudent: mockIsStudent, isTeacher: mockIsTeacher }),
}));
jest.mock('../hooks/useAccountWork', () => ({ useAccountWork: () => mockWork }));
jest.mock('../services/release', () => ({
  getLegalUrl: (kind: string) => (mockLegalBase ? `${mockLegalBase}/${kind}` : null),
  isFeatureEnabled: () => true,
}));
const mockSubmit = jest.fn();
jest.mock('../services/generalFeedback', () => ({
  submitGeneralFeedback: (...args: unknown[]) => mockSubmit(...args),
}));
jest.mock('expo-crypto', () => ({ randomUUID: jest.fn(() => 'req-1234567890abcdef') }));
jest.mock('expo-constants', () => ({ expoConfig: { version: '2.3.4' } }));
jest.mock('../app/rootNavigation', () => ({ rootNavigate: jest.fn(), rootNavigateNested: jest.fn() }));
jest.mock('../utils/safeNavigate', () => ({ safeNavigate: jest.fn() }));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 32 }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigation,
  usePreventRemove: jest.fn(),
}));

import { safeNavigate } from '../utils/safeNavigate';
import { rootNavigate, rootNavigateNested } from '../app/rootNavigation';
import { SupportScreen } from '../screens/SupportScreen';
import { PrivacyDataScreen, DataRightsScreen } from '../screens/PrivacyDataScreen';
import WorkspaceSwitchScreen from '../screens/WorkspaceSwitchScreen';
import { RecordsHomeScreen } from '../screens/RecordsHomeScreen';
import { AppearanceSettingsScreen } from '../screens/AppearanceSettingsScreen';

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
  mockAuth = {
    user: { uid: 'student-a', email: 'a@pu.edu.tw' },
    profile: { uid: 'student-a', role: 'student', displayName: '陳同學' },
  };
  mockPlatform = null;
  mockIsStudent = true;
  mockIsTeacher = false;
  mockLegalBase = 'https://nuni.tw';
  mockPerception = null;
  mockWork = { roles: [], pending: false, failed: false, retry: jest.fn() };
});
afterEach(() => jest.restoreAllMocks());

describe('M56 支援', () => {
  test('requires a description and shows success only with the server receipt id', async () => {
    const pending = deferred<{ ok: true; feedbackId: string; reused: boolean }>();
    mockSubmit.mockReturnValue(pending.promise);
    const view = render(<SupportScreen />);
    fireEvent.press(view.getByText('建立支援請求'));
    expect(view.getByText('請描述發生的狀況')).toBeTruthy();
    expect(mockSubmit).not.toHaveBeenCalled();
    fireEvent.changeText(view.getByTestId('support-description'), '課表無法載入');
    fireEvent.press(view.getByTestId('support-submit'));
    expect(mockSubmit).toHaveBeenCalledTimes(1);
    expect(mockSubmit.mock.calls[0][0]).toMatchObject({
      schoolId: 'pu',
      kind: 'general',
      feedbackType: 'bug',
      title: '支援請求：功能操作',
      description: '課表無法載入',
      rating: 0,
      contactEmail: 'a@pu.edu.tw',
    });
    expect(view.queryByText('支援請求已送出')).toBeNull();
    await act(async () => pending.resolve({ ok: true, feedbackId: 'feedback-abc', reused: false }));
    expect(view.getByText('支援請求已送出')).toBeTruthy();
    expect(view.getByText('feedback-abc')).toBeTruthy();
  });

  test('an unconfirmed send keeps the draft and retries with the same request id', async () => {
    mockSubmit.mockRejectedValueOnce(new Error('offline'));
    const view = render(<SupportScreen />);
    fireEvent.changeText(view.getByTestId('support-description'), '無法登入');
    await act(async () => fireEvent.press(view.getByTestId('support-submit')));
    expect(view.getByText('尚未確認支援請求已送出')).toBeTruthy();
    expect(view.queryByText('支援請求已送出')).toBeNull();
    mockSubmit.mockResolvedValueOnce({ ok: true, feedbackId: 'feedback-2', reused: true });
    await act(async () => fireEvent.press(view.getByText('重試提交')));
    expect(mockSubmit.mock.calls[1][0].requestId).toBe(mockSubmit.mock.calls[0][0].requestId);
    expect(view.getByText('支援請求已送出')).toBeTruthy();
  });

  test('the issue type picker maps 功能建議 to a feature request', async () => {
    mockSubmit.mockResolvedValue({ ok: true, feedbackId: 'feedback-3', reused: false });
    const view = render(<SupportScreen />);
    fireEvent.press(view.getByTestId('support-issue-type'));
    fireEvent.press(view.getByText('功能建議'));
    fireEvent.changeText(view.getByTestId('support-description'), '想要深色模式');
    await act(async () => fireEvent.press(view.getByTestId('support-submit')));
    expect(mockSubmit.mock.calls[0][0]).toMatchObject({ feedbackType: 'feature', title: '支援請求：功能建議' });
  });

  test('signed-out visitors see the login-required state and no form', () => {
    mockAuth = { user: null, profile: null };
    const view = render(<SupportScreen />);
    expect(view.getByText('登入後送出支援請求')).toBeTruthy();
    expect(view.queryByTestId('support-description')).toBeNull();
    expect(view.queryByText('核對作業是否繳交')).toBeNull();
  });

  test('the privacy warning is a hint, not a standing line, and shortcuts open real flows', () => {
    const view = render(<SupportScreen />);
    expect(view.queryByText('請勿填入密碼、付款卡號或驗證碼。')).toBeNull();
    fireEvent.press(view.getByText('查看訂單處理狀態'));
    expect(rootNavigateNested).toHaveBeenCalledWith('校園', 'StudentOrders');
    fireEvent.press(view.getByText('無法登入學校帳號'));
    expect(safeNavigate).toHaveBeenCalledWith(mockNavigation, 'SSOLogin');
    expect(view.getByText('nuni 2.3.4')).toBeTruthy();
    expect(view.queryByText(/這是電子郵件管道|沒有即時客服/)).toBeNull();
  });

  test('legal entries open configured documents and report opening failures', async () => {
    const open = jest.spyOn(Linking, 'openURL').mockRejectedValue(new Error('offline'));
    const view = render(<SupportScreen />);
    await act(async () => fireEvent.press(view.getByText('隱私權政策')));
    expect(open).toHaveBeenCalledWith('https://nuni.tw/privacy');
    expect(view.getByTestId('settings-legal-error').props.accessibilityRole).toBe('alert');
    expect(view.getByText('無法開啟網頁，請確認網路連線後重試。')).toBeTruthy();
  });

  test('a late legal failure cannot replace the outcome of a newer link request', async () => {
    const first = deferred<void>();
    const open = jest
      .spyOn(Linking, 'openURL')
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(undefined);
    const view = render(<SupportScreen />);
    fireEvent.press(view.getByText('隱私權政策'));
    await act(async () => fireEvent.press(view.getByText('服務條款')));
    expect(open).toHaveBeenNthCalledWith(2, 'https://nuni.tw/terms');
    await act(async () => first.reject(new Error('offline')));
    expect(view.queryByTestId('settings-legal-error')).toBeNull();
  });

  test('late legal rejection cannot reappear after switching away and back to the same UID', async () => {
    const pending = deferred<void>();
    jest.spyOn(Linking, 'openURL').mockReturnValue(pending.promise);
    const view = render(<SupportScreen />);
    fireEvent.press(view.getByText('隱私權政策'));
    const previous = mockAuth.user;
    mockAuth = { ...mockAuth, user: { uid: 'student-b' } };
    view.rerender(<SupportScreen />);
    mockAuth = { ...mockAuth, user: previous };
    view.rerender(<SupportScreen />);
    await act(async () => pending.reject(new Error('offline')));
    expect(view.queryByTestId('settings-legal-error')).toBeNull();
  });

  test('missing legal configuration is unavailable (使用文件連結尚未提供)', () => {
    mockLegalBase = null;
    const open = jest.spyOn(Linking, 'openURL');
    const view = render(<SupportScreen />);
    expect(view.getByText('使用文件連結尚未提供')).toBeTruthy();
    fireEvent.press(view.getByText('隱私權政策'));
    expect(open).not.toHaveBeenCalled();
  });
});

describe('M48 隱私與資料', () => {
  test('shows real data use, the latest saved preference and rights entries', () => {
    mockPerception = {
      ready: true,
      state: {
        memories: [
          { text: '舊的偏好', updatedAt: 1 },
          { text: '下午比較適合讀書', updatedAt: 2 },
        ],
      },
    };
    const view = render(<PrivacyDataScreen />);
    expect(view.getByText('課程與作業')).toBeTruthy();
    expect(view.getByText('未連線')).toBeTruthy();
    expect(view.getByText('下午比較適合讀書')).toBeTruthy();
    expect(view.queryByText('讀書安排以平日下午為優先。')).toBeNull();
    expect(view.queryByText('送出操作前，逐次核對內容')).toBeNull();
    fireEvent.press(view.getByText('申請匯出與刪除資料'));
    expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'DataRights');
    fireEvent.press(view.getByText('管理保存內容'));
    expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'AgentPerceptionSettings');
  });

  test('empty and loading saved preferences are distinct', () => {
    mockPerception = { ready: true, state: { memories: [] } };
    const view = render(<PrivacyDataScreen />);
    expect(view.getByText('尚未保存偏好')).toBeTruthy();
    mockPerception = { ready: false, state: null };
    view.rerender(<PrivacyDataScreen />);
    expect(view.getByText('正在讀取保存內容')).toBeTruthy();
    expect(view.queryByText('尚未保存偏好')).toBeNull();
  });

  test('管理學校連線 opens the account workspace', () => {
    mockPlatform = { session: { platformAccountId: 'pa-a' } };
    const view = render(<PrivacyDataScreen />);
    fireEvent.press(view.getByText('管理學校連線'));
    expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'NuniWorkspace', { tab: 'account' });
  });

  test('data rights list export, blocked people and account deletion without captions', () => {
    const view = render(<DataRightsScreen />);
    const blocked = view.getByLabelText('已封鎖的對象');
    expect(blocked.props.testID).toBe('settings-blocked-users');
    expect(view.queryByText('查看你封鎖的人，或移除封鎖')).toBeNull();
    fireEvent.press(blocked);
    expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'BlockedUsers');
    fireEvent.press(view.getByLabelText('匯出我的資料'));
    expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'DataExport');
    fireEvent.press(view.getByText('刪除帳號'));
    expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'AccountDeletion');
    mockAuth = { user: null, profile: null };
    view.rerender(<DataRightsScreen />);
    expect(view.queryByText('已封鎖的對象')).toBeNull();
  });
});

describe('M49 切換工作', () => {
  test('lists only verified workspaces and returns to 今天', () => {
    mockIsTeacher = true;
    mockAuth = { ...mockAuth, isAdmin: true };
    const view = render(<WorkspaceSwitchScreen />);
    expect(view.getByText('目前使用')).toBeTruthy();
    expect(view.getByText('學生')).toBeTruthy();
    expect(view.getByText('靜宜大學')).toBeTruthy();
    expect(view.getByText('教師工作台')).toBeTruthy();
    expect(view.getByText('校方工作台')).toBeTruthy();
    expect(view.queryByText('門市接單')).toBeNull();
    expect(view.queryByText('平台管理')).toBeNull();
    fireEvent.press(view.getByText('校方工作台'));
    expect(safeNavigate).toHaveBeenLastCalledWith(mockNavigation, 'AdminDashboard');
    fireEvent.press(view.getByText('回到今天'));
    expect(rootNavigate).toHaveBeenLastCalledWith('Today');
  });

  test('platform evidence loading and failure are distinct from having no workspace', () => {
    mockPlatform = { session: { platformAccountId: 'pa-a', context: 'c' } };
    mockWork = { roles: [], pending: true, failed: false, retry: jest.fn() };
    const view = render(<WorkspaceSwitchScreen />);
    expect(view.getByText('正在確認工作身分')).toBeTruthy();
    mockWork = { roles: [], pending: false, failed: true, retry: jest.fn() };
    view.rerender(<WorkspaceSwitchScreen />);
    expect(view.getByText('目前無法核對工作身分')).toBeTruthy();
    fireEvent.press(view.getByText('重新核對'));
    expect(mockWork.retry).toHaveBeenCalled();
    mockWork = { roles: [{ id: 'platform' }, { id: 'merchant' }], pending: false, failed: false, retry: jest.fn() };
    view.rerender(<WorkspaceSwitchScreen />);
    expect(view.getByText('平台管理')).toBeTruthy();
    expect(view.getByText('門市接單')).toBeTruthy();
  });
});

describe('任務與申請紀錄', () => {
  test('lists real record sources for a school account', () => {
    const view = render(<RecordsHomeScreen />);
    fireEvent.press(view.getByText('訂單'));
    expect(rootNavigateNested).toHaveBeenLastCalledWith('校園', 'StudentOrders');
    fireEvent.press(view.getByText('請假與申請進度'));
    expect(rootNavigateNested).toHaveBeenLastCalledWith('學習', 'RequestProgress');
    expect(view.queryByText('設施與工單')).toBeNull();
  });

  test('a visitor sees the honest empty state', () => {
    mockAuth = { user: null, profile: null };
    const view = render(<RecordsHomeScreen />);
    expect(view.getByText('目前沒有紀錄')).toBeTruthy();
  });
});

describe('外觀', () => {
  test('the display mode is the real theme setting', () => {
    const view = render(<AppearanceSettingsScreen />);
    expect(view.getByRole('tab', { name: '跟隨系統' })).toHaveAccessibilityState({ selected: true });
    fireEvent.press(view.getByRole('tab', { name: '深色' }));
    expect(mockSetMode).toHaveBeenCalledWith('dark');
  });

  test('字體大小可調整並寫入設定', () => {
    const view = render(<AppearanceSettingsScreen />);
    expect(view.getByRole('tab', { name: '中' })).toHaveAccessibilityState({ selected: true });
    fireEvent.press(view.getByRole('tab', { name: '特大' }));
    expect(mockUpdateSetting).toHaveBeenCalledWith('textSize', 'xlarge');
  });
});
