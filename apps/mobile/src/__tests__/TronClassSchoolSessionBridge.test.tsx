import React from 'react';
import { sha256 } from 'js-sha256';
import Constants from 'expo-constants';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import { TronClassSchoolSessionBridge } from '../components/TronClassSchoolSessionBridge';
import { TronClassWorkspaceCapabilityProvider } from '../components/TronClassWorkspaceCapabilityProvider';
import { setTronClassWorkspaceServerEnabled } from '../services/tronClassDataEnabled';
import { resetSchoolLoginProviderCache } from '../services/schoolLoginAvailability';
import { readVerifiedTronClassSchoolAccount, TronClassSchoolSessionError } from '@campus/shared/src/tronClassSchoolSession';

let mockAccount: string | null = 'a';
let mockCurrentUser: null | { uid: string; getIdTokenResult: () => Promise<{ claims: Record<string, unknown> }> } = null;
const mockAuth = { get currentUser() { return mockCurrentUser; } };
const mockRequest = jest.fn();
const mockRefresh = jest.fn();
const mockSignIn = jest.fn();
const mockSignOut = jest.fn();
let mockNotify: (() => void) | null = null;
let mockConnection: Record<string, unknown> | null = null;
jest.mock('../state/nuniSession', () => ({ useNuniSession: () => ({
  session: mockAccount ? { platformAccountId: mockAccount, context: `context-${mockAccount}` } : null,
  loading: false, pendingLogout: false, error: '', bffRequest: mockRequest,
  isSessionCurrent: (account: string) => mockAccount === account,
}) }));
jest.mock('../state/auth', () => ({ useAuth: () => ({ loading: false, authReady: true, refreshProfile: mockRefresh }) }));
jest.mock('../firebase', () => ({ getAuthInstance: () => mockAuth, getDb: () => ({}), hasUsableFirebaseConfig: () => true }));
jest.mock('firebase/firestore', () => ({ doc: () => ({}), getDocFromServer: async () => ({ data: () => undefined }) }));
jest.mock('firebase/auth', () => ({
  signInWithCustomToken: (...args: unknown[]) => mockSignIn(...args),
  signOut: (...args: unknown[]) => mockSignOut(...args),
}));
jest.mock('../services/tronClassIntegration', () => ({ parseNativeTronClassConnection: (value: unknown) => value }));
jest.mock('../services/tronClassCourseworkStore', () => ({
  readTronClassCoursework: () => ({ connection: mockConnection }),
  subscribeTronClassCoursework: (callback: () => void) => {
    mockNotify = callback;
    return () => { mockNotify = null; };
  },
}));
jest.mock('../ui/useThemeStyleSheet', () => ({ useThemeVersion: () => 0 }));

const revision = 'a'.repeat(32);
const expiresAt = Date.now() + 86_400_000;
function receipt(account = 'a') {
  return { schoolId: 'pu', uid: `school-${account}`, role: 'student', customToken: `token-${account}-${'x'.repeat(30)}`,
    bindingRevision: revision, verifiedAt: Date.now(), expiresAt };
}
const connection = { schoolId: 'pu', connected: true, revision, account: 'account-a', userName: 'Student', studentKey: null, expiresAt: new Date(expiresAt).toISOString() };
beforeEach(() => {
  mockAccount = 'a'; mockCurrentUser = null; mockConnection = null;
  resetSchoolLoginProviderCache();
  setTronClassWorkspaceServerEnabled(null);
  Object.assign(Constants.expoConfig!.extra!, { tronClassDataEnabled: true, tronClassWorkspaceEnabled: false });
  mockRefresh.mockReset().mockResolvedValue(undefined);
  mockSignOut.mockReset().mockImplementation(async () => { mockCurrentUser = null; });
  mockSignIn.mockReset().mockImplementation(async (_auth: unknown, token: string) => {
    const account = token.startsWith('token-b') ? 'b' : 'a';
    const user = { uid: `school-${account}`, getIdTokenResult: async () => ({ claims: {
      schoolId: 'pu', role: 'student', schoolIdentitySource: 'tronclass', schoolIdentityAuthorityVersion: '2', tronClassOwnerKey: `platform:${account}`,
      tronClassGrantId: sha256(`platform:${account}`),
      bindingRevision: revision, schoolIdentityExpiresAt: String(expiresAt),
    } }) };
    mockCurrentUser = user;
    return { user };
  });
  mockRequest.mockReset().mockImplementation(async (path: string) => path === 'tronclass' ? connection : receipt(mockAccount ?? 'a'));
});
afterEach(cleanup);

test('restores school readers on App startup using the platform transport', async () => {
  render(<TronClassSchoolSessionBridge />);
  await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
  expect(mockRequest).toHaveBeenCalledWith('tronclass/school-session', 'context-a', { expectedRevision: revision }, undefined, undefined, expect.any(AbortSignal));
  expect(mockCurrentUser?.uid).toBe('school-a');
});

test('discards a pending response when the App changes owners', async () => {
  let release!: (value: unknown) => void;
  mockRequest.mockImplementation((path: string, context: string) => {
    if (path === 'tronclass') return Promise.resolve(connection);
    if (context === 'context-a') return new Promise(resolve => { release = resolve; });
    return Promise.resolve(receipt('b'));
  });
  const view = render(<TronClassSchoolSessionBridge />);
  await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(2));
  mockAccount = 'b';
  view.rerender(<TronClassSchoolSessionBridge />);
  await waitFor(() => expect(mockCurrentUser?.uid).toBe('school-b'));
  await act(async () => { release(receipt('a')); });
  expect(mockSignIn).toHaveBeenCalledTimes(1);
  expect(mockCurrentUser?.uid).toBe('school-b');
});

test('a confirmed disconnect removes only the derived school session', async () => {
  render(<TronClassSchoolSessionBridge />);
  await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
  mockConnection = { ...connection, connected: false, account: null };
  mockRequest.mockResolvedValue(mockConnection);
  await act(async () => { mockNotify?.(); });
  await waitFor(() => expect(mockCurrentUser).toBeNull());
  expect(mockSignOut).toHaveBeenCalledTimes(1);
});

test('a role verification failure offers a manual retry without re-binding', async () => {
  let failed = false;
  mockRequest.mockImplementation(async (path: string) => {
    if (path === 'tronclass') return connection;
    if (!failed) { failed = true; throw new TronClassSchoolSessionError(403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', true); }
    return receipt();
  });
  const view = render(<TronClassSchoolSessionBridge />);
  await view.findByText('TronClass 帳號已連結，目前尚未取得學生或教師身分。');
  expect(mockSignIn).not.toHaveBeenCalled();
  expect(readVerifiedTronClassSchoolAccount()).toMatchObject({
    scopeKey: JSON.stringify(['a', 'context-a']), ownerKey: 'platform:a', bindingRevision: revision,
  });
  fireEvent.press(view.getByRole('button', { name: '重新確認校園身分' }));
  await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
  expect(readVerifiedTronClassSchoolAccount()).toBeNull();
});

test.each([
  [403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', undefined, '校方尚未提供學生或教師身分，請重新確認。'],
  [403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', false, '校方尚未提供學生或教師身分，請重新確認。'],
  [502, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', true, '校方尚未提供學生或教師身分，請重新確認。'],
  [403, 'TRONCLASS_RECONNECT_REQUIRED', true, '學校連線已到期，請重新連線 TronClass。'],
])('does not claim a linked school from incomplete proof (%s, %s, %s)', async (status, code, proof, message) => {
  mockRequest.mockImplementation(async (path: string) => {
    if (path === 'tronclass') return connection;
    throw new TronClassSchoolSessionError(status, code, proof);
  });
  const view = render(<TronClassSchoolSessionBridge />);
  await view.findByText(message);
  expect(view.queryByText(/學校帳號已連結/)).toBeNull();
  expect(readVerifiedTronClassSchoolAccount()).toBeNull();
  expect(mockSignIn).not.toHaveBeenCalled();
});

test.each([false, undefined])('does not call TronClass or show an alert when both App feature flags are %s', async enabled => {
  Object.assign(Constants.expoConfig!.extra!, { tronClassDataEnabled: enabled, tronClassWorkspaceEnabled: enabled });
  const view = render(<TronClassSchoolSessionBridge />);
  await act(async () => {});
  expect(mockRequest).not.toHaveBeenCalled();
  expect(mockSignIn).not.toHaveBeenCalled();
  expect(view.queryByRole('alert')).toBeNull();
});

test('permits the release student workspace when the legacy data adapter is disabled', async () => {
  Object.assign(Constants.expoConfig!.extra!, { tronClassDataEnabled: false, tronClassWorkspaceEnabled: true });
  render(<TronClassSchoolSessionBridge />);
  await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
  expect(mockRequest).toHaveBeenCalledWith('tronclass/school-session', 'context-a', { expectedRevision: revision }, undefined, undefined, expect.any(AbortSignal));
});

test('permits the release student workspace when the build flag and sign-in-options both enable it', async () => {
  Object.assign(Constants.expoConfig!.extra!, { tronClassDataEnabled: false, tronClassWorkspaceEnabled: true });
  setTronClassWorkspaceServerEnabled(null);
  const priorFetch = globalThis.fetch;
  globalThis.fetch = jest.fn().mockResolvedValue({
    ok: true,
    redirected: false,
    text: async () => JSON.stringify({ studentId: false, tronClassWorkspace: true }),
  }) as typeof fetch;
  try {
    render(
      <TronClassWorkspaceCapabilityProvider>
        <TronClassSchoolSessionBridge />
      </TronClassWorkspaceCapabilityProvider>,
    );
    await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
    expect(mockRequest).toHaveBeenCalledWith(
      'tronclass/school-session', 'context-a', { expectedRevision: revision }, undefined, undefined, expect.any(AbortSignal),
    );
  } finally {
    globalThis.fetch = priorFetch;
  }
});

test('clears a derived App session and keeps the platform transport idle when the feature is disabled', async () => {
  const view = render(<TronClassSchoolSessionBridge />);
  await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
  mockRequest.mockClear();
  Object.assign(Constants.expoConfig!.extra!, { tronClassDataEnabled: false, tronClassWorkspaceEnabled: false });
  view.rerender(<TronClassSchoolSessionBridge />);
  await waitFor(() => expect(mockCurrentUser).toBeNull());
  expect(mockSignOut).toHaveBeenCalledTimes(1);
  expect(mockRequest).not.toHaveBeenCalled();
});

test('keeps an independent App school session when the feature is disabled', async () => {
  Object.assign(Constants.expoConfig!.extra!, { tronClassDataEnabled: false, tronClassWorkspaceEnabled: false });
  const user = { uid: 'independent', getIdTokenResult: jest.fn(async () => ({ claims: { schoolId: 'pu', role: 'student' } })) };
  mockCurrentUser = user;
  render(<TronClassSchoolSessionBridge />);
  await waitFor(() => expect(user.getIdTokenResult).toHaveBeenCalled());
  expect(mockCurrentUser).toBe(user);
  expect(mockSignOut).not.toHaveBeenCalled();
  expect(mockRequest).not.toHaveBeenCalled();
});
