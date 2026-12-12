import React from 'react';
import { AppState } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import { NuniSessionProvider } from '../state/nuniSession';
import { NuniWorkspaceScreen } from '../screens/NuniWorkspaceScreen';

jest.mock('../state/auth', () => ({
  useAuth: () => ({ user: null, loading: false }),
}));

const account = 'pa_11111111-1111-4111-8111-111111111111';
const handle = 'ps_' + 'a'.repeat(43);
let mockStored: string | null = null;
let mockAvailable = true;
const mockAlarmIds = new Set<string>();
jest.mock('expo-notifications', () => ({
  getAllScheduledNotificationsAsync: async () => [...mockAlarmIds].map((identifier) => ({ identifier })),
  cancelScheduledNotificationAsync: async (identifier: string) => { mockAlarmIds.delete(identifier); },
}));
// Session verification and the workspace subscribe to foreground events independently.
const stateListeners = new Set<(state: string) => void>();
function emitState(state: string) {
  for (const listener of [...stateListeners]) listener(state);
}
const mockRequest = jest.fn();
const mockCapability = jest.fn();
const mockCredential = jest.fn();
jest.mock('expo-secure-store', () => ({
  isAvailableAsync: async () => mockAvailable,
  getItemAsync: async () => mockStored,
  setItemAsync: async (_key: string, value: string) => {
    mockStored = value;
  },
  deleteItemAsync: async () => {
    mockStored = null;
  },
  AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY: 'device-only',
}));
jest.mock('../services/nuniClient', () => ({
  ...jest.requireActual('../services/nuniClient'),
  nuniPlatformRequest: (...args: unknown[]) => mockRequest(...args),
}));
jest.mock('../services/nuniGoogle', () => ({
  getGoogleCredentialCapability: () => mockCapability(),
  requestGoogleCredential: (...args: unknown[]) => mockCredential(...args),
  clearGoogleCredentialState: jest.fn(),
}));
jest.mock('../screens/nuni/NuniCourses', () => ({
  NuniCourses: () => {
    const { TextInput } = require('react-native');
    const { useNuniDraftState } = jest.requireActual('../state/nuniDrafts');
    const [draft, setDraft] = useNuniDraftState('test:lifecycle-draft', '');
    return <TextInput testID="review-course-draft" value={draft} onChangeText={setDraft} />;
  },
}));
jest.mock('../screens/nuni/NuniMerchant', () => ({
  NuniMerchant: () => null,
}));
beforeEach(() => {
  mockRequest.mockClear();
  mockCredential.mockReset();
  mockStored = JSON.stringify({
    sessionHandle: handle,
    platformAccountId: account,
    expiresAt: Date.now() + 3600000,
    pendingLogout: false,
  });
  mockAvailable = true;
  mockCapability.mockReturnValue({ available: true });
  mockRequest.mockImplementation(async (path: string) => {
    if (path === 'sessions/current')
      return { authenticated: true, platformAccountId: account, isPlatformOperator: false };
    if (path === 'memberships') return { memberships: [] };
    return {};
  });
  stateListeners.clear();
  jest.spyOn(AppState, 'addEventListener').mockImplementation((name, listener) => {
    const handler = listener as (state: string) => void;
    if (name === 'change') stateListeners.add(handler);
    return { remove: () => { stateListeners.delete(handler); } };
  });
});
afterEach(() => jest.restoreAllMocks());
const ui = () => (
  <NuniSessionProvider>
    <NuniWorkspaceScreen />
  </NuniSessionProvider>
);

it('same verified account retains its draft after going to another app and back', async () => {
  const view = render(ui());
  fireEvent.changeText(await view.findByTestId('review-course-draft'), '訪談作業尚未送出');
  await act(async () => {
    emitState('background');
  });
  let accept!: (value: unknown) => void;
  const request = mockRequest.getMockImplementation()!;
  mockRequest.mockImplementation((path, ...args) => {
    if (path !== 'sessions/current') return request(path, ...args);
    mockRequest.mockImplementation(request);
    return new Promise((resolve) => { accept = resolve; });
  });
  await act(async () => {
    emitState('active');
  });
  await waitFor(() => expect(accept).toEqual(expect.any(Function)));
  expect(view.getByTestId('review-course-draft').props.value).toBe('訪談作業尚未送出');
  expect(view.queryByLabelText('正在確認 Google 帳號')).toBeNull();
  await act(async () =>
    accept({ authenticated: true, platformAccountId: account, isPlatformOperator: false }),
  );
  await waitFor(() => expect(view.getByTestId('review-course-draft')).toBeTruthy());
  expect(mockRequest.mock.calls.filter(([path]) => path === 'sessions/current')).toHaveLength(2);
  expect(view.getByTestId('review-course-draft').props.value).toBe('訪談作業尚未送出');
});
it('unavailable secure storage still permits the promised Web fallback', async () => {
  mockAvailable = false;
  mockStored = null;
  mockCapability.mockReturnValue({ available: false, reason: 'unsupported-platform' });
  const view = render(ui());
  await view.findByText('目前無法確認登入狀態');
  await act(async () => fireEvent.press(view.getByRole('button', { name: '重新確認登入狀態' })));
  await act(async () => fireEvent.press(view.getByRole('button', { name: '重新確認登入狀態' })));
  expect(view.getByRole('button', { name: '開啟網頁版登入' })).toBeTruthy();
});

it('a cancelled Google chooser returns to a usable native sign-in action', async () => {
  mockStored = null;
  mockCredential.mockRejectedValueOnce({ code: 'CANCELLED' });
  mockRequest.mockImplementation(async (path) =>
    path === 'login-transactions'
      ? {
          kind: 'google-consumer',
          transactionId: `pt_${'b'.repeat(43)}`,
          nonce: 'c'.repeat(43),
          clientId: '123-test.apps.googleusercontent.com',
          issuer: 'https://accounts.google.com',
          authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
          tokenEndpoint: 'https://oauth2.googleapis.com/token',
          expiresInSeconds: 600,
        }
      : {},
  );
  const view = render(ui());
  fireEvent.press(await view.findByRole('button', { name: '使用 Google 繼續' }));
  await waitFor(() => expect(mockCredential).toHaveBeenCalledTimes(1));
  await view.findByRole('button', { name: '使用 Google 繼續' });
  expect(view.queryByText('目前無法確認登入狀態')).toBeNull();
  expect(mockRequest.mock.calls.some(([path]) => path === 'sessions')).toBe(false);
});

it('keeps a reminder through foreground/offline verification and removes its alarm and receipt on logout', async () => {
  const token = '22222222-2222-4222-8222-222222222222';
  const identifier = 'nuni.assignment.due.' + token;
  const registry = '@nuni-assignment-reminders:v1';
  mockAlarmIds.add(identifier);
  await AsyncStorage.setItem(registry, JSON.stringify([{
    token, accountId: account, schoolId: 'pu', workspaceId: 'cw_' + token, assignmentId: 'cwa_' + token,
    triggerAt: Date.now() + 3_600_000, dueAtMs: Date.now() + 7_200_000,
  }]));
  const view = render(ui());
  await view.findByTestId('review-course-draft');
  const request = mockRequest.getMockImplementation()!;
  mockRequest.mockImplementation((path, ...args) => {
    if (path !== 'sessions/current') return request(path, ...args);
    mockRequest.mockImplementation(request);
    return Promise.reject(new Error('offline'));
  });
  await act(async () => { emitState('active'); });
  await waitFor(() => expect(mockRequest.mock.calls.filter(([path]) => path === 'sessions/current')).toHaveLength(2));
  await view.findByTestId('review-course-draft');
  expect(view.queryByText('目前無法確認登入狀態')).toBeNull();
  expect(mockAlarmIds.has(identifier)).toBe(true);
  expect(await AsyncStorage.getItem(registry)).not.toBeNull();
  await act(async () => { emitState('active'); });
  fireEvent.press(await view.findByRole('tab', { name: '帳號' }));
  fireEvent.press(await view.findByRole('button', { name: '登出 Google 帳號' }));
  await waitFor(() => expect(mockAlarmIds.has(identifier)).toBe(false));
  expect(await AsyncStorage.getItem(registry)).toBeNull();
});
