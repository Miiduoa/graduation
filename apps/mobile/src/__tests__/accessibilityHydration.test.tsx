import React from 'react';
import { Text } from 'react-native';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  AccessibilityProvider,
  useAccessibility,
  type AccessibilitySettings,
} from '../state/accessibility';
import { AppearanceSettingsScreen } from '../screens/AppearanceSettingsScreen';
import { getUserTextScale, setUserTextScale } from '../ui/theme';

jest.mock('../state/theme', () => ({
  useThemeMode: () => ({ mode: 'light', appearanceMode: 'system', setMode: jest.fn() }),
}));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 32 }));

const STORAGE_KEY = '@accessibility_settings';

const storedSnapshot: AccessibilitySettings = {
  textSize: 'small',
  contrastMode: 'normal',
  reduceMotion: true,
  boldText: true,
  hapticFeedback: true,
  screenReaderHints: true,
  autoReadAnnouncements: false,
  colorBlindMode: 'none',
};

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function holdAccessibilityLoad(snapshot: string) {
  const load = deferred<string | null>();
  let blocked = true;
  let disk = snapshot;
  jest.spyOn(AsyncStorage, 'getItem').mockImplementation(async (key) => {
    if (key !== STORAGE_KEY) return null;
    if (blocked) return load.promise;
    return disk;
  });
  jest.spyOn(AsyncStorage, 'setItem').mockImplementation(async (key, value) => {
    if (key === STORAGE_KEY) disk = String(value);
  });
  return {
    readStore: () => JSON.parse(disk) as Partial<AccessibilitySettings>,
    release: async () => {
      blocked = false;
      await act(async () => load.resolve(snapshot));
    },
  };
}

function SettingsProbe() {
  const accessibility = useAccessibility();
  return (
    <Text testID="settings">
      {JSON.stringify({
        textSize: accessibility.settings.textSize,
        reduceMotion: accessibility.settings.reduceMotion,
        boldText: accessibility.settings.boldText,
      })}
    </Text>
  );
}

beforeEach(async () => {
  await AsyncStorage.clear();
  setUserTextScale(1);
});

afterEach(() => {
  jest.restoreAllMocks();
  setUserTextScale(1);
});

test('choosing 特大 before hydration keeps the choice and the stored reduceMotion/boldText', async () => {
  const snapshot = JSON.stringify(storedSnapshot);
  await AsyncStorage.setItem(STORAGE_KEY, snapshot);
  const held = holdAccessibilityLoad(snapshot);
  let latest: ReturnType<typeof useAccessibility> | null = null;
  function Capture() {
    latest = useAccessibility();
    return <SettingsProbe />;
  }
  const view = render(
    <AccessibilityProvider>
      <AppearanceSettingsScreen />
      <Capture />
    </AccessibilityProvider>,
  );

  fireEvent.press(view.getByRole('tab', { name: '特大' }));
  expect(view.getByRole('tab', { name: '特大' })).toHaveAccessibilityState({ selected: true });
  expect(JSON.parse(String(view.getByTestId('settings').props.children))).toMatchObject({
    textSize: 'xlarge',
  });
  expect(held.readStore()).toMatchObject({
    textSize: 'small',
    reduceMotion: true,
    boldText: true,
  });

  await held.release();

  expect(view.getByRole('tab', { name: '特大' })).toHaveAccessibilityState({ selected: true });
  expect(JSON.parse(String(view.getByTestId('settings').props.children))).toEqual({
    textSize: 'xlarge',
    reduceMotion: true,
    boldText: true,
  });
  await waitFor(() => {
    expect(held.readStore()).toMatchObject({
      textSize: 'xlarge',
      reduceMotion: true,
      boldText: true,
    });
  });
  expect(latest?.settings).toMatchObject({
    textSize: 'xlarge',
    reduceMotion: true,
    boldText: true,
  });
});

test('rapid taps before hydration keep the last size and do not persist defaults', async () => {
  const snapshot = JSON.stringify(storedSnapshot);
  await AsyncStorage.setItem(STORAGE_KEY, snapshot);
  const held = holdAccessibilityLoad(snapshot);
  const view = render(
    <AccessibilityProvider>
      <AppearanceSettingsScreen />
      <SettingsProbe />
    </AccessibilityProvider>,
  );

  fireEvent.press(view.getByRole('tab', { name: '大' }));
  fireEvent.press(view.getByRole('tab', { name: '小' }));
  fireEvent.press(view.getByRole('tab', { name: '特大' }));
  expect(view.getByRole('tab', { name: '特大' })).toHaveAccessibilityState({ selected: true });

  await held.release();

  expect(JSON.parse(String(view.getByTestId('settings').props.children))).toEqual({
    textSize: 'xlarge',
    reduceMotion: true,
    boldText: true,
  });
  await waitFor(() => {
    expect(held.readStore()).toMatchObject({
      textSize: 'xlarge',
      reduceMotion: true,
      boldText: true,
    });
  });
});

test('loading without a change keeps the stored snapshot on screen and disk', async () => {
  const snapshot = JSON.stringify(storedSnapshot);
  await AsyncStorage.setItem(STORAGE_KEY, snapshot);
  const held = holdAccessibilityLoad(snapshot);
  const view = render(
    <AccessibilityProvider>
      <SettingsProbe />
    </AccessibilityProvider>,
  );
  await held.release();
  expect(JSON.parse(String(view.getByTestId('settings').props.children))).toEqual({
    textSize: 'small',
    reduceMotion: true,
    boldText: true,
  });
  expect(held.readStore()).toMatchObject(storedSnapshot);
});

test('after hydration a later size change persists onto the loaded settings', async () => {
  const snapshot = JSON.stringify(storedSnapshot);
  await AsyncStorage.setItem(STORAGE_KEY, snapshot);
  const held = holdAccessibilityLoad(snapshot);
  let latest: ReturnType<typeof useAccessibility> | null = null;
  function Capture() {
    latest = useAccessibility();
    return <SettingsProbe />;
  }
  const view = render(
    <AccessibilityProvider>
      <Capture />
    </AccessibilityProvider>,
  );
  await held.release();
  await act(async () => latest?.updateSetting('textSize', 'xlarge'));
  expect(JSON.parse(String(view.getByTestId('settings').props.children))).toEqual({
    textSize: 'xlarge',
    reduceMotion: true,
    boldText: true,
  });
  await waitFor(() => {
    expect(held.readStore()).toMatchObject({
      textSize: 'xlarge',
      reduceMotion: true,
      boldText: true,
    });
  });
});

test('unmount restores the process-wide text scale after choosing 特大', async () => {
  const view = render(
    <AccessibilityProvider>
      <AppearanceSettingsScreen />
    </AccessibilityProvider>,
  );
  fireEvent.press(view.getByRole('tab', { name: '特大' }));
  await waitFor(() => expect(getUserTextScale()).toBe(1.5));
  view.unmount();
  expect(getUserTextScale()).toBe(1);
});
