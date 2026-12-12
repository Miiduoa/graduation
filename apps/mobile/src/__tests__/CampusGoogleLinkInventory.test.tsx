import React from 'react';
import { AppState } from 'react-native';
import { NavigationContext } from '@react-navigation/native';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import { NuniError } from '@campus/shared/src/nuni';
import { CampusGoogleLink } from '../screens/tronclass/CampusGoogleLink';
import { NuniGoogleError } from '../services/nuniGoogle';
import { ActionPressable } from '../ui/interactive/ActionPressable';

const NOW = Date.parse('2026-12-12T03:00:00+08:00');
const ACCOUNT = 'pa_11111111-1111-4111-8111-111111111111';
const OTHER = 'pa_22222222-2222-4222-8222-222222222222';
const credential = 'header'.repeat(4) + '.payload.signature';
const transaction = {
  transactionId: 'gl_' + 'a'.repeat(43), nonce: 'b'.repeat(43), clientId: '123456-test.apps.googleusercontent.com',
  issuer: 'https://accounts.google.com', authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenEndpoint: 'https://oauth2.googleapis.com/token', expiresInSeconds: 300, scopes: ['openid', 'email', 'profile'],
};
const available = () => ({ platformAccountId: ACCOUNT, currentMethod: 'tronclass', methods: ['tronclass'], googleLink: 'available' });
const linked = () => ({ ...available(), methods: ['tronclass', 'google'], googleLink: 'linked' });
const mockRequest = jest.fn();
const mockCredential = jest.fn();
const mockCapability = jest.fn();
let mockAuth: any;
let mockCurrent = true;
let mockInventory: any;
let mockFocused = true;
let mockAppListener: ((value: string) => void) | undefined;
const mockListeners = { focus: new Set<() => void>(), blur: new Set<() => void>() };
const mockNavigation = {
  isFocused: () => mockFocused,
  addListener: (kind: 'focus' | 'blur', listener: () => void) => {
    mockListeners[kind].add(listener); return () => mockListeners[kind].delete(listener);
  },
};
jest.mock('../state/nuniSession', () => ({ useNuniSession: () => mockAuth }));
jest.mock('../services/nuniGoogle', () => ({
  getGoogleCredentialCapability: () => mockCapability(),
  requestGoogleCredential: (...args: unknown[]) => mockCredential(...args),
  NuniGoogleError: class extends Error {
    code: string;
    constructor(code: string, message: string) { super(message); this.code = code; }
  },
}));

const screen = (onReturnToAccount?: () => void) => <NavigationContext.Provider value={mockNavigation as any}>
  <CampusGoogleLink onReturnToAccount={onReturnToAccount} />
</NavigationContext.Provider>;
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((accept, decline) => { resolve = accept; reject = decline; });
  return { promise, resolve, reject };
};
const flush = () => act(async () => { await Promise.resolve(); await Promise.resolve(); });
const actions = () => mockRequest.mock.calls.map(call => call[0].split('/').at(-1));
const capturedPress = (view: ReturnType<typeof render>, label: string) =>
  view.UNSAFE_getAllByType(ActionPressable).find(node => node.props.accessibilityLabel === label)!.props.onPress;
const app = (state: string) => act(() => {
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: state, writable: true });
  mockAppListener!(state);
});
const route = (focused: boolean) => act(() => {
  mockFocused = focused;
  mockListeners[focused ? 'focus' : 'blur'].forEach(listener => listener());
});
const select = (view: ReturnType<typeof render>) => fireEvent.press(view.getByRole('button', { name: '選擇 Google 帳號並綁定' }));

beforeEach(() => {
  jest.clearAllMocks();
  jest.spyOn(Date, 'now').mockReturnValue(NOW);
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active', writable: true });
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_name, listener) => {
    mockAppListener = listener as (state: string) => void;
    return { remove: jest.fn() };
  });
  mockCurrent = true; mockFocused = true; mockListeners.focus.clear(); mockListeners.blur.clear();
  mockCapability.mockReturnValue({ available: true });
  mockCredential.mockReset().mockResolvedValue(credential);
  mockInventory = available();
  mockAuth = { loading: false, pendingLogout: false, error: '', session: {
    platformAccountId: ACCOUNT, context: 'context-a', expiresAt: NOW + 86_400_000,
  }, request: mockRequest, isSessionCurrent: (account: string, context: string) => mockCurrent &&
    mockAuth.session?.platformAccountId === account && mockAuth.session?.context === context };
  mockRequest.mockReset().mockImplementation(async (path: string) => {
    if (path.endsWith('/status')) return mockInventory;
    if (path.endsWith('/start')) return transaction;
    if (path.endsWith('/cancel')) return { status: 'cancelled' };
    if (path.endsWith('/complete')) { mockInventory = linked(); return { status: 'linked', platformAccountId: ACCOUNT }; }
    throw new Error('Unexpected route');
  });
});
afterEach(() => { cleanup(); jest.restoreAllMocks(); jest.useRealTimers(); });

test('N19 reads real inventory and N20 successful linking stays visible after authoritative read-back', async () => {
  const view = render(screen());
  await view.findByText('尚未綁定');
  expect(view.getByText('TronClass')).toBeTruthy();
  expect(actions()).toEqual(['status']);
  select(view);
  await view.findByText('Google 帳號已綁定。');
  expect(view.getByTestId('campus-google-link')).toBeTruthy();
  expect(view.getAllByText('已綁定')).toHaveLength(2);
  expect(view.queryByRole('button', { name: '選擇 Google 帳號並綁定' })).toBeNull();
  expect(mockCredential).toHaveBeenCalledWith(transaction.clientId, transaction.nonce);
  expect(actions()).toEqual(['status', 'start', 'status', 'complete', 'status']);
  expect(mockRequest).toHaveBeenCalledWith('account-links/google/complete', 'context-a', {
    transactionId: transaction.transactionId, nonce: transaction.nonce, idToken: credential,
  });
});

test('an already linked account displays its actual Google login method without initiating a writer', async () => {
  mockInventory = { ...linked(), currentMethod: 'google' };
  const view = render(screen());
  await view.findByRole('button', { name: '重新確認綁定' });
  expect(view.queryByText('TronClass')).toBeNull();
  expect(view.getAllByText('已綁定')).toHaveLength(2);
  expect(actions()).toEqual(['status']);
});

test.each(['reauth-required', 'restricted', 'unavailable'])('%s inventory never offers Google credential selection', async googleLink => {
  mockInventory = { ...available(), googleLink };
  const view = render(screen());
  await view.findByRole('button', { name: '重新確認綁定' });
  expect(view.queryByRole('button', { name: '選擇 Google 帳號並綁定' })).toBeNull();
  expect(mockCredential).not.toHaveBeenCalled();
  expect(actions()).toEqual(['status']);
});

test('an unsupported native build keeps the action disabled', async () => {
  mockCapability.mockReturnValue({ available: false, reason: 'native-module-unavailable' });
  const view = render(screen());
  await view.findByText('尚未綁定');
  expect(view.getByRole('button', { name: '選擇 Google 帳號並綁定' })).toBeDisabled();
  select(view);
  expect(mockCredential).not.toHaveBeenCalled();
  expect(actions()).toEqual(['status']);
});

test.each(['missing', 'wrong-account', 'inconsistent', 'network'])('%s inventory shows N20 and requires only a new status read', async reason => {
  if (reason === 'missing') mockInventory = {};
  if (reason === 'wrong-account') mockInventory = { ...available(), platformAccountId: OTHER };
  if (reason === 'inconsistent') mockInventory = { ...available(), googleLink: 'linked' };
  if (reason === 'network') mockRequest.mockRejectedValueOnce(new Error('private network detail'));
  const view = render(screen());
  await view.findByText('尚未確認結果');
  expect(view.getByText('請重新讀取綁定狀態，再決定是否重試。')).toBeTruthy();
  expect(view.queryByText(/private|TronClass|尚未綁定/)).toBeNull();
  mockInventory = available();
  fireEvent.press(view.getByRole('button', { name: '重新確認綁定' }));
  await view.findByText('尚未綁定');
  expect(actions()).toEqual(['status', 'status']);
});

test('an unknown completion cannot re-send; only status can make a manual new attempt available', async () => {
  mockRequest.mockImplementation(async (path: string) => {
    if (path.endsWith('/status')) return mockInventory;
    if (path.endsWith('/start')) return transaction;
    throw new Error('lost result');
  });
  const view = render(screen());
  await view.findByText('尚未綁定');
  const staleSelect = capturedPress(view, '選擇 Google 帳號並綁定');
  select(view);
  await view.findByText('尚未確認結果');
  act(() => staleSelect());
  expect(actions()).toEqual(['status', 'start', 'status', 'complete']);
  const pending = deferred<unknown>();
  mockRequest.mockReturnValueOnce(pending.promise);
  const retry = capturedPress(view, '重新確認綁定');
  act(() => { retry(); retry(); staleSelect(); });
  expect(actions()).toEqual(['status', 'start', 'status', 'complete', 'status']);
  await act(async () => pending.resolve(available()));
  await view.findByText('尚未綁定');
  act(() => staleSelect());
  expect(mockCredential).toHaveBeenCalledTimes(1);
  select(view);
  await view.findByText('尚未確認結果');
  expect(actions().filter(action => action === 'start')).toHaveLength(2);
  expect(actions().filter(action => action === 'complete')).toHaveLength(2);
});

test('uncertain completion can reconcile to linked without selecting or completing again', async () => {
  mockRequest.mockImplementation(async (path: string) => {
    if (path.endsWith('/status')) return mockInventory;
    if (path.endsWith('/start')) return transaction;
    if (path.endsWith('/complete')) { mockInventory = linked(); throw new Error('lost reply'); }
    throw new Error('unexpected');
  });
  const view = render(screen());
  await view.findByText('尚未綁定');
  select(view);
  await view.findByText('尚未確認結果');
  fireEvent.press(view.getByRole('button', { name: '重新確認綁定' }));
  await waitFor(() => expect(view.getAllByText('已綁定')).toHaveLength(2));
  expect(actions()).toEqual(['status', 'start', 'status', 'complete', 'status']);
  expect(mockCredential).toHaveBeenCalledTimes(1);
});

test('a nominal complete reply without linked inventory cannot display success', async () => {
  mockRequest.mockImplementation(async (path: string) => path.endsWith('/status') ? available()
    : path.endsWith('/start') ? transaction : { status: 'linked', platformAccountId: ACCOUNT });
  const view = render(screen());
  await view.findByText('尚未綁定');
  select(view);
  await view.findByText('尚未確認結果');
  expect(view.queryByText('Google 帳號已綁定。')).toBeNull();
});

test('provider cancellation cancels only that transaction and reads inventory before another choice', async () => {
  mockCredential.mockRejectedValueOnce(new NuniGoogleError('CANCELLED', 'private@example.test'));
  const view = render(screen());
  await view.findByText('尚未綁定');
  select(view);
  await view.findByText('已取消選擇 Google 帳號。');
  expect(actions()).toEqual(['status', 'start', 'status', 'cancel', 'status']);
  expect(view.queryByText('private@example.test')).toBeNull();
});

test('a conflicting Google identity is explained only after fresh inventory', async () => {
  mockRequest.mockImplementation(async (path: string) => {
    if (path.endsWith('/status')) return available();
    if (path.endsWith('/start')) return transaction;
    throw new NuniError(409, 'GOOGLE_LINK_CONFLICT');
  });
  const view = render(screen());
  await view.findByText('尚未綁定');
  select(view);
  await view.findByText('這個 Google 帳號無法綁定，請選擇另一個。');
  expect(actions()).toEqual(['status', 'start', 'status', 'complete', 'status']);
});

test.each(['guest', 'loading', 'error', 'logout', 'expired', 'obsolete'])('%s session neither reads account inventory nor offers a link', async reason => {
  if (reason === 'guest') mockAuth.session = null;
  if (reason === 'loading') mockAuth.loading = true;
  if (reason === 'error') mockAuth.error = 'offline';
  if (reason === 'logout') mockAuth.pendingLogout = true;
  if (reason === 'expired') mockAuth.session.expiresAt = NOW;
  if (reason === 'obsolete') mockCurrent = false;
  const view = render(screen());
  await flush();
  expect(view.queryByTestId('campus-google-link')).toBeNull();
  expect(mockRequest).not.toHaveBeenCalled();
});

test.each(['owner', 'context', 'loading', 'logout', 'error', 'expired'])('%s replacement synchronously hides the prior receipt and invalidates captured taps', async reason => {
  mockInventory = linked();
  const view = render(screen());
  await view.findByText('TronClass');
  const staleRetry = capturedPress(view, '重新確認綁定');
  const pending = deferred<unknown>();
  mockRequest.mockReturnValue(pending.promise);
  if (reason === 'owner') mockAuth.session = { ...mockAuth.session, platformAccountId: OTHER, context: 'context-b' };
  if (reason === 'context') mockAuth.session = { ...mockAuth.session, context: 'context-b' };
  if (reason === 'loading') mockAuth.loading = true;
  if (reason === 'logout') mockAuth.pendingLogout = true;
  if (reason === 'error') mockAuth.error = 'offline';
  if (reason === 'expired') mockAuth.session = { ...mockAuth.session, expiresAt: NOW };
  view.rerender(screen());
  expect(view.queryByText('TronClass')).toBeNull();
  expect(view.queryAllByText('已綁定')).toHaveLength(0);
  const before = mockRequest.mock.calls.length;
  act(() => staleRetry());
  expect(mockRequest).toHaveBeenCalledTimes(before);
  await act(async () => pending.resolve(linked()));
  // The same account's fresh context may return the same verified inventory.
  // It must remain hidden until that new read completes, as asserted above.
  expect(view.queryAllByText('已綁定')).toHaveLength(reason === 'context' ? 2 : 0);
  if (reason === 'context') expect(mockRequest).toHaveBeenLastCalledWith('account-links/google/status', 'context-b', undefined);
});

test.each(['background', 'blur'])('%s immediately hides inventory and resumes with only a fresh status read', async reason => {
  mockInventory = linked();
  const view = render(screen());
  await view.findByText('TronClass');
  const staleRetry = capturedPress(view, '重新確認綁定');
  if (reason === 'background') app('background'); else route(false);
  expect(view.queryByTestId('campus-google-link')).toBeNull();
  act(() => staleRetry());
  expect(actions()).toEqual(['status']);
  if (reason === 'background') app('active'); else route(true);
  await view.findByText('TronClass');
  expect(actions()).toEqual(['status', 'status']);
});

test('the system chooser can return after inactivity, but completion waits for foreground inventory', async () => {
  const chosen = deferred<string>();
  mockCredential.mockReturnValueOnce(chosen.promise);
  const view = render(screen());
  await view.findByText('尚未綁定');
  select(view);
  await waitFor(() => expect(mockCredential).toHaveBeenCalledTimes(1));
  app('inactive');
  expect(view.queryByTestId('campus-google-link')).toBeNull();
  await act(async () => chosen.resolve(credential));
  expect(actions()).toEqual(['status', 'start']);
  app('active');
  await view.findByText('Google 帳號已綁定。');
  expect(actions()).toEqual(['status', 'start', 'status', 'complete', 'status']);
});

test('a chooser still pending after resume cannot complete until its own credential arrives', async () => {
  const chosen = deferred<string>();
  mockCredential.mockReturnValueOnce(chosen.promise);
  const view = render(screen());
  await view.findByText('尚未綁定');
  select(view);
  await waitFor(() => expect(mockCredential).toHaveBeenCalledTimes(1));
  app('inactive'); app('active');
  await waitFor(() => expect(actions()).toEqual(['status', 'start', 'status']));
  expect(view.queryByRole('button', { name: '選擇 Google 帳號並綁定' })).toBeNull();
  await act(async () => chosen.resolve(credential));
  await view.findByText('Google 帳號已綁定。');
  expect(actions()).toEqual(['status', 'start', 'status', 'status', 'complete', 'status']);
});

test('a route blur abandons the chooser even if the same account and route return before its callback', async () => {
  const chosen = deferred<string>();
  mockCredential.mockReturnValueOnce(chosen.promise);
  const view = render(screen());
  await view.findByText('尚未綁定');
  select(view);
  await waitFor(() => expect(mockCredential).toHaveBeenCalledTimes(1));
  act(() => { mockFocused = false; mockListeners.blur.forEach(listener => listener()); mockFocused = true; mockListeners.focus.forEach(listener => listener()); });
  await view.findByText('尚未綁定');
  await act(async () => chosen.resolve(credential));
  expect(actions()).toEqual(['status', 'start', 'status']);
  expect(view.queryByText('Google 帳號已綁定。')).toBeNull();
});

test('fresh restrictions after a system chooser return prevent completion', async () => {
  const chosen = deferred<string>();
  mockCredential.mockReturnValueOnce(chosen.promise);
  const view = render(screen());
  await view.findByText('尚未綁定');
  select(view);
  await waitFor(() => expect(mockCredential).toHaveBeenCalledTimes(1));
  app('inactive');
  await act(async () => chosen.resolve(credential));
  mockInventory = { ...available(), googleLink: 'reauth-required' };
  app('active');
  await view.findByText('請重新登入目前的 nuni 帳號後再綁定。');
  expect(actions()).toEqual(['status', 'start', 'status']);
});

test('a chooser failure during foreground reconciliation cannot leave a permanent loading screen', async () => {
  const chosen = deferred<string>();
  const checked = deferred<unknown>();
  mockCredential.mockReturnValueOnce(chosen.promise);
  const view = render(screen());
  await view.findByText('尚未綁定');
  select(view);
  await waitFor(() => expect(mockCredential).toHaveBeenCalledTimes(1));
  app('inactive');
  mockRequest.mockReturnValueOnce(checked.promise);
  app('active');
  await act(async () => chosen.reject(new NuniGoogleError('FAILED', 'private-provider-detail')));
  await act(async () => checked.resolve(available()));
  await view.findByText('尚未確認結果');
  expect(view.queryByText('private-provider-detail')).toBeNull();
  expect(actions()).toEqual(['status', 'start', 'status']);
});

test('a late failed start cannot replace a newer foreground status result', async () => {
  const started = deferred<unknown>();
  const view = render(screen());
  await view.findByText('尚未綁定');
  mockRequest.mockReturnValueOnce(started.promise);
  select(view);
  await waitFor(() => expect(actions()).toEqual(['status', 'start']));
  app('background'); app('active');
  await view.findByText('尚未綁定');
  await act(async () => started.reject(new Error('late old start')));
  expect(view.getByText('尚未綁定')).toBeTruthy();
  expect(view.queryByText('尚未確認結果')).toBeNull();
  expect(actions()).toEqual(['status', 'start', 'status']);
});

test('an old context read cannot overwrite a newer context even when the account is the same', async () => {
  const old = deferred<unknown>();
  mockRequest.mockReturnValueOnce(old.promise);
  const view = render(screen());
  mockAuth.session = { ...mockAuth.session, context: 'context-b' };
  mockInventory = { ...available(), currentMethod: 'apple', methods: ['apple'] };
  view.rerender(screen());
  await view.findByText('Apple');
  await act(async () => old.resolve(linked()));
  expect(view.getByText('Apple')).toBeTruthy();
  expect(view.queryAllByText('已綁定')).toHaveLength(0);
  expect(view.queryByText('TronClass')).toBeNull();
});

test('a screen first mounted in the background does not read private inventory', async () => {
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'background', writable: true });
  const view = render(screen());
  await flush();
  expect(view.queryByTestId('campus-google-link')).toBeNull();
  expect(mockRequest).not.toHaveBeenCalled();
  app('active');
  await view.findByText('尚未綁定');
  expect(actions()).toEqual(['status']);
});

test('an account change abandons a provider result and never submits its credential to the new context', async () => {
  const chosen = deferred<string>();
  mockCredential.mockReturnValueOnce(chosen.promise);
  const view = render(screen());
  await view.findByText('尚未綁定');
  select(view);
  await waitFor(() => expect(mockCredential).toHaveBeenCalledTimes(1));
  mockAuth.session = { ...mockAuth.session, platformAccountId: OTHER, context: 'context-b' };
  mockInventory = { ...available(), platformAccountId: OTHER, currentMethod: 'apple', methods: ['apple'] };
  view.rerender(screen());
  await view.findByText('Apple');
  await act(async () => chosen.resolve(credential));
  expect(actions()).toEqual(['status', 'start', 'status']);
  expect(mockRequest.mock.calls.some(call => call[0].endsWith('/complete'))).toBe(false);
});

test('a late completion cannot unlock or overwrite a newer foreground read', async () => {
  const completed = deferred<unknown>();
  const checked = deferred<unknown>();
  mockRequest.mockImplementation(async (path: string) => {
    if (path.endsWith('/status')) return available();
    if (path.endsWith('/start')) return transaction;
    return completed.promise;
  });
  const view = render(screen());
  await view.findByText('尚未綁定');
  select(view);
  await waitFor(() => expect(actions()).toContain('complete'));
  app('background');
  mockRequest.mockReturnValueOnce(checked.promise);
  app('active');
  expect(view.queryByText('尚未綁定')).toBeNull();
  await act(async () => completed.resolve({ status: 'linked', platformAccountId: ACCOUNT }));
  expect(view.queryByText('Google 帳號已綁定。')).toBeNull();
  expect(view.queryByText('尚未綁定')).toBeNull();
  await act(async () => checked.resolve(linked()));
  await waitFor(() => expect(view.getAllByText('已綁定')).toHaveLength(2));
  expect(actions().filter(action => action === 'complete')).toHaveLength(1);
});

test('returning from N20 keeps unresolved state and never initiates another write', async () => {
  mockRequest.mockRejectedValue(new Error('offline'));
  const returned = jest.fn();
  const view = render(screen(returned));
  await view.findByText('尚未確認結果');
  fireEvent.press(view.getByRole('button', { name: '返回帳號設定' }));
  expect(returned).toHaveBeenCalledTimes(1);
  expect(view.getByText('尚未確認結果')).toBeTruthy();
  expect(view.queryByRole('button', { name: '選擇 Google 帳號並綁定' })).toBeNull();
  expect(actions()).toEqual(['status']);
});

test('expiry hides inventory and invalidates captured account actions without another render from auth', async () => {
  jest.restoreAllMocks();
  jest.useFakeTimers({ now: NOW, doNotFake: ['setImmediate', 'nextTick', 'queueMicrotask'] });
  mockAuth.session.expiresAt = NOW + 1_000;
  mockInventory = linked();
  const view = render(screen());
  await flush();
  expect(view.getByText('TronClass')).toBeTruthy();
  const staleRetry = capturedPress(view, '重新確認綁定');
  act(() => jest.advanceTimersByTime(1_001));
  expect(view.queryByTestId('campus-google-link')).toBeNull();
  act(() => staleRetry());
  expect(actions()).toEqual(['status']);
  view.unmount();
  jest.useRealTimers();
});

test('unmounting the page drops a late credential without cancelling or completing another attempt', async () => {
  const chosen = deferred<string>();
  mockCredential.mockReturnValueOnce(chosen.promise);
  const view = render(screen());
  await view.findByText('尚未綁定');
  select(view);
  await waitFor(() => expect(mockCredential).toHaveBeenCalledTimes(1));
  view.unmount();
  await act(async () => chosen.resolve(credential));
  expect(actions()).toEqual(['status', 'start']);
});
