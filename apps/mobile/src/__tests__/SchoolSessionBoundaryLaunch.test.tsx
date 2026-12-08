import React from 'react';
import { AccessibilityInfo, Platform, Text } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import {
  LAUNCH_FALLBACK_DELAY_MS,
  LAUNCH_HINT_STORAGE_KEY,
  LAUNCH_STATUS_DELAY_MS,
  SchoolSessionBoundary,
  hasReadySchoolSession,
  resetColdLaunchForTests,
} from '../app/SchoolSessionBoundary';
import { setSchoolLoginProviderKinds } from '../services/schoolLoginAvailability';

type MockAuth = {
  user: { uid: string } | null;
  profile: { uid: string; schoolId: string } | null;
  loading: boolean;
  profileLoading: boolean;
  tokenExpired?: boolean;
};
let mockAuth: MockAuth;
let mockSelectionReady = true;
jest.mock('../state/auth', () => ({ useAuth: () => mockAuth }));
jest.mock('../state/school', () => ({
  useSchool: () => ({ schoolId: 'pu', selectionReady: mockSelectionReady }),
}));
// Most tests let the launch view leave at once; the cross-fade test turns motion on.
let mockReducedMotion = true;
jest.mock('../hooks/useReducedMotion', () => ({ useReducedMotion: () => mockReducedMotion }));

const restoring: MockAuth = { user: null, profile: null, loading: true, profileLoading: true };
const ready: MockAuth = {
  user: { uid: 'u1' },
  profile: { uid: 'u1', schoolId: 'pu' },
  loading: false,
  profileLoading: false,
};
const signedOut: MockAuth = { user: null, profile: null, loading: false, profileLoading: false };

test('an already verified school session does not depend on its old login entry remaining open', () => {
  expect(hasReadySchoolSession({ ...ready, tokenExpired: false } as Parameters<typeof hasReadySchoolSession>[0], 'pu')).toBe(true);
  expect(hasReadySchoolSession({ ...ready, tokenExpired: true } as Parameters<typeof hasReadySchoolSession>[0], 'pu')).toBe(false);
  expect(hasReadySchoolSession({ ...ready, tokenExpired: false } as Parameters<typeof hasReadySchoolSession>[0], 'thu')).toBe(false);
});

const mountPrivate = jest.fn();
function Private() {
  React.useEffect(() => {
    mountPrivate();
  }, []);
  return <Text testID="private-school">私人課務</Text>;
}
const app = () => (
  <SchoolSessionBoundary publicContent={<Text testID="login-landing">公開入口</Text>}>
    <Private />
  </SchoolSessionBoundary>
);

beforeEach(async () => {
  mountPrivate.mockClear();
  mockReducedMotion = true;
  mockSelectionReady = true;
  mockAuth = restoring;
  setSchoolLoginProviderKinds(['school-issued']);
  await AsyncStorage.clear();
});
afterEach(() => {
  // Fallback for a failed assertion; tests restore the clock themselves before cleanup.
  jest.useRealTimers();
});

test('a guest with no stored session goes straight to the landing while authentication resolves', () => {
  resetColdLaunchForTests('none');
  const view = render(app());
  expect(view.getByTestId('login-landing')).toBeTruthy();
  expect(view.queryByTestId('app-launch')).toBeNull();
  expect(mountPrivate).not.toHaveBeenCalled();
});

test('the Maestro harness never holds on the launch view, even with a returning-session hint', () => {
  const previous = process.env.EXPO_PUBLIC_MAESTRO;
  process.env.EXPO_PUBLIC_MAESTRO = '1';
  try {
    resetColdLaunchForTests('returning');
    const view = render(app());
    expect(view.getByTestId('login-landing')).toBeTruthy();
    expect(view.queryByTestId('app-launch')).toBeNull();
    expect(mountPrivate).not.toHaveBeenCalled();
  } finally {
    if (previous === undefined) delete process.env.EXPO_PUBLIC_MAESTRO;
    else process.env.EXPO_PUBLIC_MAESTRO = previous;
  }
});

test('a returning device waits on the launch view instead of flashing the landing, then shows the tabs', async () => {
  jest.useFakeTimers();
  resetColdLaunchForTests('returning');
  mockSelectionReady = false;
  const view = render(app());
  expect(view.getByTestId('app-launch')).toBeTruthy();
  expect(view.queryByTestId('login-landing')).toBeNull();
  // Only the mark at first; the honest status appears when the restore takes a moment.
  expect(view.queryByText('正在確認登入狀態…')).toBeNull();
  act(() => jest.advanceTimersByTime(LAUNCH_STATUS_DELAY_MS));
  expect(view.getByText('正在確認登入狀態…')).toBeTruthy();
  expect(mountPrivate).not.toHaveBeenCalled();
  mockSelectionReady = true;
  mockAuth = { ...ready };
  view.rerender(app());
  expect(view.getByTestId('private-school')).toBeTruthy();
  expect(view.queryByTestId('login-landing')).toBeNull();
  expect(view.queryByTestId('app-launch')).toBeNull();
  view.unmount();
  jest.useRealTimers();
  await act(async () => undefined);
  expect(await AsyncStorage.getItem(LAUNCH_HINT_STORAGE_KEY)).toBe('1');
});

test.each(['ios', 'android'] as const)(
  'the launch status is announced once on %s (Android uses its live region)',
  (os) => {
    jest.useFakeTimers();
    const originalOS = Platform.OS;
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
    // The preset already mocks AccessibilityInfo (and defaults to iOS), so earlier tests
    // may have recorded calls: start from a clean record.
    const announce = jest.mocked(AccessibilityInfo.announceForAccessibility);
    announce.mockClear();
    try {
      resetColdLaunchForTests('returning');
      mockSelectionReady = false;
      const view = render(app());
      expect(announce).not.toHaveBeenCalled();
      act(() => jest.advanceTimersByTime(LAUNCH_STATUS_DELAY_MS));
      expect(view.getByText('正在確認登入狀態…')).toBeTruthy();
      act(() => jest.advanceTimersByTime(LAUNCH_FALLBACK_DELAY_MS));
      if (os === 'ios') {
        expect(announce).toHaveBeenCalledTimes(1);
        expect(announce).toHaveBeenCalledWith('正在確認登入狀態…');
      } else {
        expect(announce).not.toHaveBeenCalled();
      }
      view.unmount();
    } finally {
      Object.defineProperty(Platform, 'OS', { configurable: true, get: () => originalOS });
      jest.useRealTimers();
    }
  },
);

test('a returning device that resolves signed out shows the landing and forgets the hint', async () => {
  await AsyncStorage.setItem(LAUNCH_HINT_STORAGE_KEY, '1');
  resetColdLaunchForTests('returning');
  const view = render(app());
  expect(view.getByTestId('app-launch')).toBeTruthy();
  mockAuth = signedOut;
  view.rerender(app());
  expect(view.getByTestId('login-landing')).toBeTruthy();
  expect(view.queryByTestId('app-launch')).toBeNull();
  expect(mountPrivate).not.toHaveBeenCalled();
  await act(async () => undefined);
  expect(await AsyncStorage.getItem(LAUNCH_HINT_STORAGE_KEY)).toBeNull();
});

test('waits on the mark, not the landing, until the stored hint has been read', () => {
  resetColdLaunchForTests('unknown');
  const view = render(app());
  expect(view.getByTestId('app-launch')).toBeTruthy();
  expect(view.queryByTestId('login-landing')).toBeNull();
  act(() => resetColdLaunchForTests('none'));
  expect(view.getByTestId('login-landing')).toBeTruthy();
  expect(view.queryByTestId('app-launch')).toBeNull();
});

test('a slow restore offers the public services without mounting private navigation', () => {
  jest.useFakeTimers();
  resetColdLaunchForTests('returning');
  const view = render(app());
  expect(view.queryByRole('button', { name: '先瀏覽公開服務' })).toBeNull();
  act(() => jest.advanceTimersByTime(LAUNCH_FALLBACK_DELAY_MS));
  fireEvent.press(view.getByRole('button', { name: '先瀏覽公開服務' }));
  expect(view.getByTestId('login-landing')).toBeTruthy();
  expect(view.queryByTestId('app-launch')).toBeNull();
  expect(mountPrivate).not.toHaveBeenCalled();
  // The session can still finish restoring afterwards.
  mockAuth = { ...ready };
  view.rerender(app());
  expect(view.getByTestId('private-school')).toBeTruthy();
  // Unmount and restore the clock here: auto-cleanup runs before this file's afterEach.
  view.unmount();
  jest.useRealTimers();
});

test('the launch view belongs to cold start only: a later sign-in keeps the public screens', () => {
  resetColdLaunchForTests('returning');
  mockAuth = signedOut;
  const view = render(app());
  expect(view.getByTestId('login-landing')).toBeTruthy();
  // Signing in from the landing restores a profile; the landing stays until it is ready.
  mockAuth = { ...restoring, user: { uid: 'u1' }, loading: false };
  view.rerender(app());
  expect(view.getByTestId('login-landing')).toBeTruthy();
  expect(view.queryByTestId('app-launch')).toBeNull();
  mockAuth = { ...ready };
  view.rerender(app());
  expect(view.getByTestId('private-school')).toBeTruthy();
});

test('an unresolved profile for a returning device never mounts private navigation', () => {
  resetColdLaunchForTests('returning');
  mockAuth = {
    ...restoring,
    user: { uid: 'u1' },
    profile: { uid: 'u2', schoolId: 'pu' },
    loading: false,
  };
  const view = render(app());
  expect(view.getByTestId('app-launch')).toBeTruthy();
  mockAuth = { ...mockAuth, profileLoading: false };
  view.rerender(app());
  expect(view.queryByTestId('private-school')).toBeNull();
  expect(view.getByTestId('login-landing')).toBeTruthy();
  expect(mountPrivate).not.toHaveBeenCalled();
});

test('the launch view cross-fades out above the tabs and is unreachable while it leaves', async () => {
  mockReducedMotion = false;
  jest.useFakeTimers();
  resetColdLaunchForTests('returning');
  const view = render(app());
  expect(view.getByTestId('app-launch')).toBeTruthy();
  mockAuth = { ...ready };
  view.rerender(app());
  // The tabs are mounted underneath at once; the fading mark no longer takes taps or focus.
  expect(view.getByTestId('private-school')).toBeTruthy();
  expect(view.queryByTestId('app-launch')).toBeNull();
  let leaving: ReturnType<typeof view.getByTestId> | null = view.getByTestId('app-launch', {
    includeHiddenElements: true,
  });
  while (leaving && leaving.props.pointerEvents === undefined) leaving = leaving.parent;
  expect(leaving?.props.pointerEvents).toBe('none');
  act(() => jest.advanceTimersByTime(400));
  expect(view.queryByTestId('app-launch', { includeHiddenElements: true })).toBeNull();
  expect(view.getByTestId('private-school')).toBeTruthy();
  view.unmount();
  jest.useRealTimers();
});
