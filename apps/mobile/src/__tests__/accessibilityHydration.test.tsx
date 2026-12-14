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

const preservedSnapshot: AccessibilitySettings = {
  ...storedSnapshot,
  contrastMode: 'high',
};

const preservedFields = {
  textSize: 'xlarge',
  reduceMotion: true,
  boldText: true,
  contrastMode: 'high',
} as const;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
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

function recoverAfterGetItemFailure(snapshot: string) {
  const first = deferred<string | null>();
  const recovered = deferred<string | null>();
  let calls = 0;
  let disk = snapshot;
  jest.spyOn(AsyncStorage, 'getItem').mockImplementation(async (key) => {
    if (key !== STORAGE_KEY) return null;
    calls += 1;
    if (calls === 1) return first.promise;
    return recovered.promise;
  });
  jest.spyOn(AsyncStorage, 'setItem').mockImplementation(async (key, value) => {
    if (key === STORAGE_KEY) disk = String(value);
  });
  return {
    readStore: () => JSON.parse(disk) as Partial<AccessibilitySettings>,
    rejectFirst: async () => {
      await act(async () => first.reject(new Error('unavailable')));
    },
    recover: async () => {
      await act(async () => recovered.resolve(snapshot));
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
        contrastMode: accessibility.settings.contrastMode,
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
    contrastMode: 'normal',
  });
  await waitFor(() => {
    expect(held.readStore()).toMatchObject({
      textSize: 'xlarge',
      reduceMotion: true,
      boldText: true,
      contrastMode: 'normal',
    });
  });
  expect(latest?.settings).toMatchObject({
    textSize: 'xlarge',
    reduceMotion: true,
    boldText: true,
    contrastMode: 'normal',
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
    contrastMode: 'normal',
  });
  await waitFor(() => {
    expect(held.readStore()).toMatchObject({
      textSize: 'xlarge',
      reduceMotion: true,
      boldText: true,
      contrastMode: 'normal',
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
    contrastMode: 'normal',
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
    contrastMode: 'normal',
  });
  await waitFor(() => {
    expect(held.readStore()).toMatchObject({
      textSize: 'xlarge',
      reduceMotion: true,
      boldText: true,
      contrastMode: 'normal',
    });
  });
});

test('choosing 特大 before a rejected read keeps stored contrast and motion after recovery', async () => {
  const snapshot = JSON.stringify(preservedSnapshot);
  await AsyncStorage.setItem(STORAGE_KEY, snapshot);
  const held = recoverAfterGetItemFailure(snapshot);
  const view = render(
    <AccessibilityProvider>
      <AppearanceSettingsScreen />
      <SettingsProbe />
    </AccessibilityProvider>,
  );

  fireEvent.press(view.getByRole('tab', { name: '特大' }));
  await held.rejectFirst();
  expect(view.getByRole('tab', { name: '特大' })).toHaveAccessibilityState({ selected: true });
  expect(held.readStore()).toMatchObject({
    textSize: 'small',
    reduceMotion: true,
    boldText: true,
    contrastMode: 'high',
  });

  await held.recover();
  await waitFor(() => {
    expect(JSON.parse(String(view.getByTestId('settings').props.children))).toEqual(preservedFields);
    expect(held.readStore()).toMatchObject(preservedFields);
  });
});

test('choosing 特大 after a rejected read still merges onto the recovered snapshot', async () => {
  const snapshot = JSON.stringify(preservedSnapshot);
  await AsyncStorage.setItem(STORAGE_KEY, snapshot);
  const held = recoverAfterGetItemFailure(snapshot);
  const view = render(
    <AccessibilityProvider>
      <AppearanceSettingsScreen />
      <SettingsProbe />
    </AccessibilityProvider>,
  );

  await held.rejectFirst();
  fireEvent.press(view.getByRole('tab', { name: '特大' }));
  expect(held.readStore()).toMatchObject({
    textSize: 'small',
    reduceMotion: true,
    boldText: true,
    contrastMode: 'high',
  });

  await held.recover();
  await waitFor(() => {
    expect(JSON.parse(String(view.getByTestId('settings').props.children))).toEqual(preservedFields);
    expect(held.readStore()).toMatchObject(preservedFields);
  });
});

test('a later successful reread after load failures persists the latest size onto stored values', async () => {
  const snapshot = JSON.stringify(preservedSnapshot);
  await AsyncStorage.setItem(STORAGE_KEY, snapshot);
  const held = recoverAfterGetItemFailure(snapshot);
  const view = render(
    <AccessibilityProvider>
      <AppearanceSettingsScreen />
      <SettingsProbe />
    </AccessibilityProvider>,
  );

  await held.rejectFirst();
  fireEvent.press(view.getByRole('tab', { name: '大' }));
  fireEvent.press(view.getByRole('tab', { name: '特大' }));
  expect(held.readStore()).toMatchObject(preservedSnapshot);

  await held.recover();
  await waitFor(() => {
    expect(JSON.parse(String(view.getByTestId('settings').props.children))).toEqual(preservedFields);
    expect(held.readStore()).toMatchObject(preservedFields);
  });
});

test('reset before a recovered read writes defaults instead of the failed snapshot', async () => {
  const snapshot = JSON.stringify(preservedSnapshot);
  await AsyncStorage.setItem(STORAGE_KEY, snapshot);
  const held = recoverAfterGetItemFailure(snapshot);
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

  await held.rejectFirst();
  await act(async () => latest?.resetToDefaults());
  expect(JSON.parse(String(view.getByTestId('settings').props.children))).toEqual({
    textSize: 'medium',
    reduceMotion: false,
    boldText: false,
    contrastMode: 'normal',
  });
  expect(held.readStore()).toMatchObject(preservedSnapshot);

  await held.recover();
  await waitFor(() => {
    expect(held.readStore()).toMatchObject({
      textSize: 'medium',
      reduceMotion: false,
      boldText: false,
      contrastMode: 'normal',
    });
  });
});

test('unmount after a rejected read cancels retry and leaves stored settings untouched', async () => {
  const snapshot = JSON.stringify(preservedSnapshot);
  await AsyncStorage.setItem(STORAGE_KEY, snapshot);
  const held = recoverAfterGetItemFailure(snapshot);
  const view = render(
    <AccessibilityProvider>
      <AppearanceSettingsScreen />
    </AccessibilityProvider>,
  );
  fireEvent.press(view.getByRole('tab', { name: '特大' }));
  await held.rejectFirst();
  view.unmount();
  await held.recover();
  await act(async () => {});
  expect(held.readStore()).toMatchObject(preservedSnapshot);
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

test('a damaged saved value does not block saving: 特大 chosen while loading is saved over it', async () => {
  const held = holdAccessibilityLoad('{"textSize":');
  const view = render(
    <AccessibilityProvider>
      <AppearanceSettingsScreen />
      <SettingsProbe />
    </AccessibilityProvider>,
  );
  fireEvent.press(view.getByRole('tab', { name: '特大' }));

  await held.release();

  expect(JSON.parse(String(view.getByTestId('settings').props.children))).toEqual({
    textSize: 'xlarge',
    reduceMotion: false,
    boldText: false,
    contrastMode: 'normal',
  });
  await waitFor(() => {
    expect(held.readStore()).toMatchObject({ textSize: 'xlarge', reduceMotion: false });
  });
});

test('a saved value that is not a settings object loads as the defaults and later changes are saved', async () => {
  const held = holdAccessibilityLoad('[1,2]');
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
  expect(JSON.parse(String(view.getByTestId('settings').props.children))).toEqual({
    textSize: 'medium',
    reduceMotion: false,
    boldText: false,
    contrastMode: 'normal',
  });

  await act(async () => latest?.updateSetting('boldText', true));
  await waitFor(() => {
    expect(held.readStore()).toMatchObject({ textSize: 'medium', boldText: true });
  });
});
