import React from 'react';
import { AccessibilityInfo, Appearance, Linking, Text } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ThemeProvider, useThemeMode } from '../state/theme';
import { ThemePreviewScreen } from '../screens/ThemePreviewScreen';
import { AccessibilitySettingsScreen } from '../screens/AccessibilitySettingsScreen';
import { AccessibilityProvider } from '../state/accessibility';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { useHaptics } from '../ui/haptics';
import { HelpScreen } from '../screens/HelpScreen';
import { LanguageSettingsScreen } from '../screens/LanguageSettingsScreen';
import { I18nProvider } from '../i18n';
import { PreferencesProvider, usePreferences } from '../state/preferences';
import { applyTheme, getCurrentTheme } from '../ui/theme';

jest.unmock('react-native/Libraries/Utilities/useColorScheme');
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 80 }));
jest.mock('../services/release', () => ({ getLegalUrl: () => null }));
jest.mock('../services/tronClassDataEnabled', () => ({ isTronClassPuHostedUrl: () => false }));
jest.mock('../services/tronClassWebUiGate', () => ({ linkingOpenWithPuTronClassGate: jest.fn() }));
jest.mock('expo-constants', () => ({ expoConfig: { version: '2.4.6' } }));

const navigation = { navigate: jest.fn(), goBack: jest.fn() };
function wrap(screen: React.ReactNode) {
  return <ThemeProvider>{screen}</ThemeProvider>;
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
beforeEach(async () => {
  jest.clearAllMocks();
  await AsyncStorage.clear();
  applyTheme('light');
});
afterEach(() => jest.restoreAllMocks());

function deviceMode(initial: 'light' | 'dark') {
  let current = initial;
  const listeners = new Set<(event: { colorScheme: 'light' | 'dark' }) => void>();
  jest.spyOn(Appearance, 'getColorScheme').mockImplementation(() => current);
  jest.spyOn(Appearance, 'addChangeListener').mockImplementation((listener) => {
    listeners.add(listener);
    return {
      remove: () => {
        listeners.delete(listener);
      },
    };
  });
  return (next: 'light' | 'dark') =>
    act(() => {
      current = next;
      listeners.forEach((notify) => notify({ colorScheme: next }));
    });
}

test('fresh appearance follows the system without saving the resolved color; manual choices persist', async () => {
  const changeDevice = deviceMode('dark');
  const view = render(wrap(<ThemePreviewScreen navigation={navigation} />));
  await act(async () => {});
  const radio = (name: string) => view.getByRole('radio', { name });
  expect(radio('跟隨系統')).toHaveAccessibilityState({ checked: true });
  expect(getCurrentTheme().mode).toBe('dark');
  changeDevice('light');
  expect(getCurrentTheme().mode).toBe('light');
  expect(await AsyncStorage.getItem('campus.themeMode.v2')).toBeNull();
  fireEvent.press(radio('深色'));
  changeDevice('dark');
  changeDevice('light');
  expect(getCurrentTheme().mode).toBe('dark');
  expect(radio('深色')).toHaveAccessibilityState({ checked: true });
  view.unmount();

  const restored = render(wrap(<ThemePreviewScreen navigation={navigation} />));
  await waitFor(() =>
    expect(restored.getByRole('radio', { name: '深色' })).toHaveAccessibilityState({
      checked: true,
    }),
  );
  fireEvent.press(restored.getByRole('radio', { name: '跟隨系統' }));
  expect(getCurrentTheme().mode).toBe('light');
  changeDevice('dark');
  expect(getCurrentTheme().mode).toBe('dark');
  await waitFor(() =>
    expect(AsyncStorage.setItem).toHaveBeenCalledWith('campus.themeMode.v2', 'system'),
  );
});

test('legacy light takes priority over general preferences; import, export and reset share the active mode', async () => {
  deviceMode('dark');
  await AsyncStorage.setItem('@user_preferences', JSON.stringify({ appearanceMode: 'dark' }));
  await AsyncStorage.setItem('campus.themeMode.v2', 'light');
  let prefs!: ReturnType<typeof usePreferences>;
  function Probe() {
    prefs = usePreferences();
    const { mode, appearanceMode } = useThemeMode();
    return <Text>{[mode, appearanceMode, prefs.preferences.appearanceMode].join('/')}</Text>;
  }
  const view = render(
    wrap(
      <PreferencesProvider>
        <Probe />
      </PreferencesProvider>,
    ),
  );
  await waitFor(() => expect(view.getByText('light/light/light')).toBeTruthy());
  expect(JSON.parse(await prefs.exportPreferences()).appearanceMode).toBe('light');
  await act(() => prefs.importPreferences(JSON.stringify({ appearanceMode: 'dark' })));
  expect(view.getByText('dark/dark/dark')).toBeTruthy();
  await act(() => prefs.resetToDefaults());
  expect(view.getByText('dark/system/system')).toBeTruthy();
  expect(JSON.parse(await prefs.exportPreferences()).appearanceMode).toBe('system');
});

test('a general preference from an older settings export is honored if the standalone key is absent', async () => {
  deviceMode('dark');
  await AsyncStorage.setItem('@user_preferences', JSON.stringify({ appearanceMode: 'light' }));
  const view = render(wrap(<ThemePreviewScreen navigation={navigation} />));
  await waitFor(() =>
    expect(view.getByRole('radio', { name: '淺色' })).toHaveAccessibilityState({ checked: true }),
  );
  expect(getCurrentTheme().mode).toBe('light');
  expect(await AsyncStorage.getItem('campus.themeMode.v2')).toBeNull();
});

test('a late storage read cannot revert a selection made in the open settings screen', async () => {
  deviceMode('light');
  const pending = deferred<string | null>();
  jest.spyOn(AsyncStorage, 'getItem').mockImplementationOnce(() => pending.promise);
  const view = render(wrap(<ThemePreviewScreen navigation={navigation} />));
  await act(async () => {});
  fireEvent.press(view.getByRole('radio', { name: '深色' }));
  await act(async () => {
    pending.resolve('light');
  });
  expect(view.getByRole('radio', { name: '深色' })).toHaveAccessibilityState({ checked: true });
  expect(getCurrentTheme().mode).toBe('dark');
});

test('serializes rapid selections so remounting cannot restore the slower write', async () => {
  deviceMode('light');
  const view = render(wrap(<ThemePreviewScreen navigation={navigation} />));
  await act(async () => {});
  const first = deferred<void>();
  jest.mocked(AsyncStorage.setItem).mockImplementationOnce(() => first.promise);
  fireEvent.press(view.getByRole('radio', { name: '深色' }));
  fireEvent.press(view.getByRole('radio', { name: '跟隨系統' }));
  view.unmount();

  const restored = render(wrap(<ThemePreviewScreen navigation={navigation} />));
  await act(async () => {});
  expect(AsyncStorage.setItem).toHaveBeenCalledWith('campus.themeMode.v2', 'dark');
  expect(AsyncStorage.setItem).not.toHaveBeenCalledWith('campus.themeMode.v2', 'system');
  await act(async () => {
    first.resolve();
  });
  expect(await AsyncStorage.getItem('campus.themeMode.v2')).toBe('system');
  expect(restored.getByRole('radio', { name: '跟隨系統' })).toHaveAccessibilityState({
    checked: true,
  });
});

test('help uses actual version and feedback route, with searchable answers and no invented support details', async () => {
  const view = render(wrap(<HelpScreen navigation={navigation} />));
  await act(async () => {});
  expect(view.getByText('2.4.6')).toBeTruthy();
  expect(view.queryByText(/support@|MVP|2024 年|影片和圖文/)).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '如何設定通知？' }));
  fireEvent.press(view.getByRole('button', { name: '前往通知設定' }));
  expect(navigation.navigate).toHaveBeenCalledWith('NotificationSettings');
  fireEvent.changeText(view.getByLabelText('搜尋常見問題'), '深色');
  fireEvent.press(view.getByRole('button', { name: '如何切換深色模式？' }));
  expect(view.getByText(/選擇後立即套用/)).toBeTruthy();
  expect(view.queryByText('忘記學校帳號密碼怎麼辦？')).toBeNull();
  fireEvent.changeText(view.getByLabelText('搜尋常見問題'), '找不到的問題');
  expect(view.getByText('找不到相關說明')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '清除搜尋' }));
  expect(view.getByText('忘記學校帳號密碼怎麼辦？')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '前往意見回饋' }));
  expect(navigation.navigate).toHaveBeenCalledWith('Feedback');
});

test('accessibility shares a single native motion observer and cleans up every subscription', async () => {
  const initialReader = deferred<boolean>();
  const initialMotion = deferred<boolean>();
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockReturnValue(initialReader.promise);
  const readMotion = jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockReturnValue(initialMotion.promise);
  const listeners: Record<string, Set<(enabled: boolean) => void>> = {};
  const subscriptions: { event: string; remove: jest.Mock }[] = [];
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockImplementation((event, listener) => {
    const callback = listener as (enabled: boolean) => void;
    const observers = (listeners[event] ??= new Set());
    observers.add(callback);
    const remove = jest.fn(() => observers.delete(callback));
    subscriptions.push({ event, remove });
    return { remove };
  });
  const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue();
  const view = render(wrap(<AccessibilitySettingsScreen navigation={navigation} />));
  await waitFor(() => expect(readMotion).toHaveBeenCalledTimes(1));
  expect(view.getAllByText('正在讀取…')).toHaveLength(2);
  act(() => listeners.screenReaderChanged.forEach((notify) => notify(true)));
  await act(async () => initialReader.resolve(false));
  expect(view.getByText('已開啟')).toBeTruthy();
  act(() => listeners.reduceMotionChanged.forEach((notify) => notify(true)));
  await act(async () => initialMotion.resolve(false));
  expect(view.getAllByText('已開啟')).toHaveLength(2);
  act(() => listeners.reduceMotionChanged.forEach((notify) => notify(false)));
  expect(view.getByText('未開啟')).toBeTruthy();
  expect(view.getByText('已開啟')).toBeTruthy();
  expect(view.queryAllByRole('switch')).toHaveLength(0);
  expect(view.queryByText(/文字大小、螢幕閱讀器與其他輔助功能|下方按鈕會開啟/)).toBeNull();
  await act(async () => {
    fireEvent.press(view.getByRole('button', { name: '開啟 App 系統設定' }));
  });
  expect(openSettings).toHaveBeenCalledTimes(1);
  // The settings row and animated controls must share the same native observer.
  expect(readMotion).toHaveBeenCalledTimes(1);
  expect(subscriptions.map(({ event }) => event).sort()).toEqual([
    'reduceMotionChanged',
    'screenReaderChanged',
  ]);
  expect(view.getByText('已開啟 App 系統設定')).toBeTruthy();
  expect(view.getByLabelText('開啟位置：設定 › nuni')).toBeTruthy();
  view.unmount();
  for (const { remove } of subscriptions) expect(remove).toHaveBeenCalledTimes(1);
  for (const observers of Object.values(listeners)) expect(observers.size).toBe(0);
});

test('in-app motion and haptic switches change what the motion primitives and haptics read, and persist', async () => {
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  const probe: { reduced?: boolean; haptics?: boolean } = {};
  function Probe() {
    probe.reduced = useReducedMotion();
    probe.haptics = useHaptics().enabled;
    return null;
  }
  const view = render(
    wrap(
      <AccessibilityProvider>
        <AccessibilitySettingsScreen navigation={navigation} />
        <Probe />
      </AccessibilityProvider>,
    ),
  );
  await waitFor(() => expect(probe.reduced).toBe(false));
  // System state stays a read-only status; only the two in-app preferences are switches.
  const switches = view.getAllByRole('switch');
  expect(switches).toHaveLength(2);
  expect(view.queryByRole('switch', { name: /螢幕閱讀器/ })).toBeNull();
  const motion = view.getByRole('switch', { name: '減少 App 內動態效果' });
  const haptics = view.getByRole('switch', { name: '觸覺回饋' });
  expect(motion.props.value).toBe(false);
  expect(haptics.props.value).toBe(true);
  expect(probe.haptics).toBe(true);
  await act(async () => fireEvent(motion, 'valueChange', true));
  expect(probe.reduced).toBe(true);
  await act(async () =>
    fireEvent(view.getByRole('switch', { name: '觸覺回饋' }), 'valueChange', false),
  );
  expect(probe.haptics).toBe(false);
  await waitFor(async () =>
    expect(
      JSON.parse((await AsyncStorage.getItem('@accessibility_settings')) ?? '{}'),
    ).toMatchObject({
      reduceMotion: true,
      hapticFeedback: false,
    }),
  );
  expect(view.getByRole('switch', { name: '減少 App 內動態效果' }).props.value).toBe(true);
  expect(view.getByRole('switch', { name: '觸覺回饋' }).props.value).toBe(false);
});

test('an older stored reduce-motion preference shows as on and turning the switch off clears it', async () => {
  jest.spyOn(AccessibilityInfo, 'isScreenReaderEnabled').mockResolvedValue(false);
  jest.spyOn(AccessibilityInfo, 'isReduceMotionEnabled').mockResolvedValue(false);
  await AsyncStorage.setItem('@user_preferences', JSON.stringify({ reduceMotion: true }));
  const probe: { reduced?: boolean } = {};
  function Probe() {
    probe.reduced = useReducedMotion();
    return null;
  }
  const view = render(
    wrap(
      <AccessibilityProvider>
        <PreferencesProvider>
          <AccessibilitySettingsScreen navigation={navigation} />
          <Probe />
        </PreferencesProvider>
      </AccessibilityProvider>,
    ),
  );
  // Motion is reduced by the older preference, so the switch must not read 「off」.
  await waitFor(() =>
    expect(view.getByRole('switch', { name: '減少 App 內動態效果' }).props.value).toBe(true),
  );
  expect(probe.reduced).toBe(true);
  await act(async () =>
    fireEvent(view.getByRole('switch', { name: '減少 App 內動態效果' }), 'valueChange', false),
  );
  await waitFor(() => expect(probe.reduced).toBe(false));
  expect(view.getByRole('switch', { name: '減少 App 內動態效果' }).props.value).toBe(false);
});

test('unavailable system state and settings failures are visible instead of reported as success', async () => {
  jest
    .spyOn(AccessibilityInfo, 'isScreenReaderEnabled')
    .mockRejectedValue(new Error('unavailable'));
  jest
    .spyOn(AccessibilityInfo, 'isReduceMotionEnabled')
    .mockRejectedValue(new Error('unavailable'));
  jest.spyOn(AccessibilityInfo, 'addEventListener').mockReturnValue({ remove: jest.fn() });
  jest.spyOn(Linking, 'openSettings').mockRejectedValue(new Error('unsupported'));
  const view = render(wrap(<AccessibilitySettingsScreen navigation={navigation} />));
  await waitFor(() => expect(view.getAllByText('目前無法讀取')).toHaveLength(2));
  expect(view.getByTestId('accessibility-device-status-unavailable')).toHaveTextContent(
    '目前無法讀取裝置狀態',
  );
  fireEvent.press(view.getByRole('button', { name: '開啟 App 系統設定' }));
  await waitFor(() => expect(view.getByText('無法開啟裝置設定')).toBeTruthy());
  expect(view.getByText('請從裝置的設定開啟輔助使用。')).toBeTruthy();
  expect(view.queryByText('已開啟 App 系統設定')).toBeNull();
  await act(async () => {
    fireEvent.press(view.getByRole('button', { name: '重新開啟' }));
  });
  expect(Linking.openSettings).toHaveBeenCalledTimes(2);
});

test('language choices use the actual saved language without standing translation captions', async () => {
  const view = render(
    wrap(
      <I18nProvider>
        <LanguageSettingsScreen navigation={navigation} />
      </I18nProvider>,
    ),
  );
  await act(async () => {});
  fireEvent.press(view.getByRole('radio', { name: 'English' }));
  await waitFor(() =>
    expect(view.getByRole('radio', { name: 'English' })).toHaveAccessibilityState({
      checked: true,
    }),
  );
  expect(AsyncStorage.setItem).toHaveBeenCalledWith('@app_language', 'en');
  expect(view.getByText('Language')).toBeTruthy();
  expect(view.queryByText(/尚未翻譯的頁面仍會顯示繁體中文|翻譯範圍/)).toBeNull();
  expect(view.queryByText(/language chosen by their authors/)).toBeNull();
  expect(view.getByTestId('language-saved')).toHaveTextContent('語言已更新');
  expect(view.queryByText(/志工翻譯|翻譯貢獻者/)).toBeNull();
});

test('a language that could not be saved is reported as not updated', async () => {
  const view = render(
    wrap(
      <I18nProvider>
        <LanguageSettingsScreen navigation={navigation} />
      </I18nProvider>,
    ),
  );
  await act(async () => {});
  jest.spyOn(console, 'error').mockImplementation(() => {});
  (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(new Error('disk full'));
  await act(async () => {
    fireEvent.press(view.getByRole('radio', { name: '日本語' }));
  });
  await waitFor(() => expect(view.getByText('語言未更新，請再試一次。')).toBeTruthy());
  expect(view.queryByText('語言已更新')).toBeNull();
  expect(view.getByRole('radio', { name: '日本語' })).toHaveAccessibilityState({ checked: false });
});
