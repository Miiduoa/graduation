import React from 'react';
import { AppState, Text, View, type AppStateStatus } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { SchoolProfileUnavailable } from '../components/SchoolProfileUnavailable';
import { SchoolSessionBoundary, isSchoolProfileUnavailable } from '../app/SchoolSessionBoundary';
import type { NetworkStatus } from '../services/offline';

let mockAuth: {
  user: { uid: string; isAnonymous: boolean } | null;
  profile: { uid: string; schoolId: string } | null;
  loading: boolean;
  profileLoading: boolean;
  tokenExpired: boolean;
  profileError: string | null;
  refreshProfile: jest.Mock;
  signOutWithWarning: jest.Mock;
};
jest.mock('../state/auth', () => ({ useAuth: () => mockAuth }));
jest.mock('../state/school', () => ({
  useSchool: () => ({ schoolId: 'pu', selectionReady: true }),
}));
let mockNetworkListener: ((status: NetworkStatus) => void) | undefined;
const mockUnsubscribeNetwork = jest.fn();
jest.mock('../services/offline', () => ({
  subscribeToNetworkStatus: (listener: (status: NetworkStatus) => void) => {
    mockNetworkListener = listener;
    return mockUnsubscribeNetwork;
  },
}));

const online: NetworkStatus = { isConnected: true, isInternetReachable: true, type: 'wifi' };
const offline: NetworkStatus = { isConnected: false, isInternetReachable: false, type: 'none' };
let appStateListener: ((state: AppStateStatus) => void) | undefined;
const removeAppStateListener = jest.fn();

beforeEach(() => {
  mockNetworkListener = undefined;
  mockAuth = {
    user: { uid: 'u1', isAnonymous: false },
    profile: null,
    loading: false,
    profileLoading: false,
    tokenExpired: false,
    profileError: '目前無法連線，請確認網路後重試。',
    refreshProfile: jest.fn(async () => undefined),
    signOutWithWarning: jest.fn(async () => true),
  };
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    appStateListener = listener as (state: AppStateStatus) => void;
    return { remove: removeAppStateListener } as ReturnType<typeof AppState.addEventListener>;
  });
});
afterEach(() => {
  jest.restoreAllMocks();
});

function renderScreen() {
  return render(
    <View>
      <SchoolProfileUnavailable />
    </View>,
  );
}

test('explains the state and offers retry and sign out', async () => {
  const view = renderScreen();
  expect(view.getByText('讀不到你的學校資料')).toBeTruthy();
  expect(view.queryByText(/課表、成績等學校內容先不開啟/)).toBeNull();
  expect(view.getByText('目前無法連線，請確認網路後重試。')).toBeTruthy();

  await act(async () => fireEvent.press(view.getByRole('button', { name: '重新讀取學校資料' })));
  expect(mockAuth.refreshProfile).toHaveBeenCalledTimes(1);

  await act(async () => fireEvent.press(view.getByRole('button', { name: '登出學校帳號' })));
  expect(mockAuth.signOutWithWarning).toHaveBeenCalledTimes(1);
});

test('retries automatically when the network comes back, but not while it stays online', async () => {
  renderScreen();
  await act(async () => mockNetworkListener!(online));
  expect(mockAuth.refreshProfile).not.toHaveBeenCalled();
  await act(async () => mockNetworkListener!(offline));
  expect(mockAuth.refreshProfile).not.toHaveBeenCalled();
  await act(async () => mockNetworkListener!(online));
  expect(mockAuth.refreshProfile).toHaveBeenCalledTimes(1);
  await act(async () => mockNetworkListener!(online));
  expect(mockAuth.refreshProfile).toHaveBeenCalledTimes(1);
});

test('retries when the app returns to the foreground and stops listening after unmount', async () => {
  const view = renderScreen();
  await act(async () => appStateListener!('background'));
  expect(mockAuth.refreshProfile).not.toHaveBeenCalled();
  await act(async () => appStateListener!('active'));
  expect(mockAuth.refreshProfile).toHaveBeenCalledTimes(1);
  view.unmount();
  expect(mockUnsubscribeNetwork).toHaveBeenCalled();
  expect(removeAppStateListener).toHaveBeenCalled();
});

test('a retry in progress cannot be started twice', async () => {
  let finish!: () => void;
  mockAuth.refreshProfile.mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  const view = renderScreen();
  await act(async () => fireEvent.press(view.getByRole('button', { name: '重新讀取學校資料' })));
  await act(async () => appStateListener!('background'));
  await act(async () => appStateListener!('active'));
  expect(mockAuth.refreshProfile).toHaveBeenCalledTimes(1);
  await act(async () => finish());
});

describe('SchoolSessionBoundary', () => {
  const boundary = () =>
    render(
      <View>
        <SchoolSessionBoundary publicContent={<Text>公開入口</Text>}>
          <Text>學校分頁</Text>
        </SchoolSessionBoundary>
      </View>,
    );

  test('a signed-in account whose profile cannot be read sees the unavailable state, not the guest shell', () => {
    const view = boundary();
    expect(view.getByText('讀不到你的學校資料')).toBeTruthy();
    expect(view.queryByText('公開入口')).toBeNull();
    expect(view.queryByText('學校分頁')).toBeNull();
  });

  test('a retry in progress keeps the unavailable state instead of flashing the guest shell', () => {
    mockAuth.profileLoading = true;
    const view = boundary();
    expect(view.getByText('讀不到你的學校資料')).toBeTruthy();
    expect(view.queryByText('公開入口')).toBeNull();
  });

  test.each([
    ['a guest', { user: null }],
    ['a restoring account', { loading: true }],
    ['an expired session', { tokenExpired: true }],
    ['an account with a profile', { profile: { uid: 'u1', schoolId: 'nthu' } }],
    ['an account without a read failure', { profileError: null }],
  ] as const)('%s keeps the existing public content', (_label, patch) => {
    Object.assign(mockAuth, patch);
    expect(isSchoolProfileUnavailable(mockAuth)).toBe(false);
    const view = boundary();
    expect(view.getByText('公開入口')).toBeTruthy();
    expect(view.queryByText('讀不到你的學校資料')).toBeNull();
  });
});
