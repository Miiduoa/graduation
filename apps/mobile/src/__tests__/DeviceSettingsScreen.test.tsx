import React from 'react';
import * as ReactNative from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { DeviceSettingsScreen } from '../screens/DeviceSettingsScreen';
import { ThemeProvider } from '../state/theme';
import { I18nProvider } from '../i18n';
import { accentOptions } from '../state/appearancePreference';
import { applyTheme, getCurrentTheme, setUserAccent } from '../ui/theme';

jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 80 }));

const navigation = { navigate: jest.fn(), goBack: jest.fn() };
const readStoredValue = jest.mocked(AsyncStorage.getItem).getMockImplementation()!;
const writeStoredValue = jest.mocked(AsyncStorage.setItem).getMockImplementation()!;
function screen() {
  return (
    <ThemeProvider>
      <I18nProvider>
        <DeviceSettingsScreen navigation={navigation as never} route={{ name: 'DeviceSettings', key: 'settings' }} />
      </I18nProvider>
    </ThemeProvider>
  );
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

beforeEach(async () => {
  jest.clearAllMocks();
  jest.mocked(AsyncStorage.getItem).mockImplementation(readStoredValue);
  jest.mocked(AsyncStorage.setItem).mockImplementation(writeStoredValue);
  await AsyncStorage.clear();
  setUserAccent(null);
  applyTheme('light');
});
afterEach(() => jest.restoreAllMocks());

test('appearance and accent changes apply together and survive reopening without a school or account', async () => {
  const view = render(screen());
  await act(async () => {});
  expect(view.getByText('外觀與語言')).toBeTruthy();
  fireEvent.press(view.getByRole('radio', { name: '深色' }));
  fireEvent.press(view.getByRole('radio', { name: '湖水藍' }));
  expect(getCurrentTheme().mode).toBe('dark');
  expect(getCurrentTheme().colors.accent).toBe(accentOptions.lake.dark);
  expect(view.getByRole('radio', { name: '湖水藍' })).toHaveAccessibilityState({ checked: true });
  expect(view.getByRole('radio', { name: '湖水藍' })).toHaveStyle({ minHeight: 48 });
  expect(view.getByText('湖水藍')).toHaveStyle({ color: getCurrentTheme().colors.onAccent });
  await waitFor(() => expect(AsyncStorage.setItem).toHaveBeenCalledWith('campus.accent.v1', 'lake'));
  view.unmount();

  const restored = render(screen());
  await waitFor(() => expect(restored.getByRole('radio', { name: '湖水藍' })).toHaveAccessibilityState({ checked: true }));
  expect(restored.getByRole('radio', { name: '深色' })).toHaveAccessibilityState({ checked: true });
  expect(getCurrentTheme().colors.accent).toBe(accentOptions.lake.dark);
  fireEvent.press(restored.getByRole('radio', { name: '淺色' }));
  expect(getCurrentTheme().colors.accent).toBe(accentOptions.lake.light);
  fireEvent.press(restored.getByRole('radio', { name: '校園色' }));
  expect(getCurrentTheme().colors.accent).not.toBe(accentOptions.lake.light);
  await act(async () => {});
});

test('language changes in place while the full existing language picker remains reachable', async () => {
  const view = render(screen());
  await act(async () => {});
  fireEvent.press(view.getByRole('radio', { name: 'English' }));
  await view.findByText('Appearance and language');
  expect(view.getByRole('radio', { name: 'English' })).toHaveAccessibilityState({ checked: true });
  expect(await AsyncStorage.getItem('@app_language')).toBe('en');
  fireEvent.press(view.getByText('More languages'));
  expect(navigation.navigate).toHaveBeenCalledWith('LanguageSettings');
  view.unmount();
  const restored = render(screen());
  expect(await restored.findByText('Appearance and language')).toBeTruthy();
  expect(restored.queryByText('翻譯範圍')).toBeNull();
});

test('a late stored language cannot replace the choice made in the open screen', async () => {
  const pending = deferred<string | null>();
  jest.mocked(AsyncStorage.getItem).mockImplementation((key) => key === '@app_language' ? pending.promise : readStoredValue(key));
  const view = render(screen());
  await act(async () => {});
  fireEvent.press(view.getByRole('radio', { name: 'English' }));
  await view.findByText('Appearance and language');
  await act(async () => pending.resolve('zh-TW'));
  expect(view.getByRole('radio', { name: 'English' })).toHaveAccessibilityState({ checked: true });
});

test('rapid language choices keep the last choice on disk and after remounting', async () => {
  const view = render(screen());
  await act(async () => {});
  const firstWrite = deferred<void>();
  jest.mocked(AsyncStorage.setItem).mockImplementationOnce(() => firstWrite.promise);
  fireEvent.press(view.getByRole('radio', { name: 'English' }));
  fireEvent.press(view.getByRole('radio', { name: '繁體中文' }));
  view.unmount();
  const restored = render(screen());
  await act(async () => {});
  expect(AsyncStorage.setItem).not.toHaveBeenCalledWith('@app_language', 'zh-TW');
  await act(async () => firstWrite.resolve());
  expect(await AsyncStorage.getItem('@app_language')).toBe('zh-TW');
  expect(restored.getByRole('radio', { name: '繁體中文' })).toHaveAccessibilityState({ checked: true });
});

test('a failed final language save restores the last successful choice in the screen and on reopening', async () => {
  const error = new Error('storage unavailable');
  jest.spyOn(console, 'error').mockImplementation(() => {});
  const view = render(screen());
  await act(async () => {});
  jest.mocked(AsyncStorage.setItem).mockImplementation((key, value) =>
    key === '@app_language' && value === 'zh-TW'
      ? Promise.reject(error)
      : writeStoredValue(key, value),
  );
  fireEvent.press(view.getByRole('radio', { name: 'English' }));
  fireEvent.press(view.getByRole('radio', { name: '繁體中文' }));
  await view.findByText('Appearance and language');
  expect(console.error).toHaveBeenCalledWith('Failed to save language:', error);
  expect(await AsyncStorage.getItem('@app_language')).toBe('en');
  expect(view.getByRole('radio', { name: 'English' })).toHaveAccessibilityState({ checked: true });
  view.unmount();
  const restored = render(screen());
  expect(await restored.findByText('Appearance and language')).toBeTruthy();
});

test('preference choices stack at 200 percent system text size', async () => {
  jest.spyOn(ReactNative, 'useWindowDimensions').mockReturnValue({ width: 320, height: 844, scale: 2, fontScale: 2 });
  const view = render(screen());
  await act(async () => {});
  const system = view.getByRole('radio', { name: '系統' });
  const layoutParent = (element: typeof system) => {
    let parent = element.parent;
    while (parent && typeof parent.type !== 'string') parent = parent.parent;
    return parent;
  };
  expect(layoutParent(system)).toHaveStyle({ flexDirection: 'column' });
  expect(system).toHaveStyle({ minHeight: 48, flexGrow: 0 });
  expect(layoutParent(view.getByRole('radio', { name: '繁體中文' }))).toHaveStyle({ flexDirection: 'column' });
});
