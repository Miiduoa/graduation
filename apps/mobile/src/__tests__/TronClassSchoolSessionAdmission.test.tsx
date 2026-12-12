import React, { useEffect } from 'react';
import { Text } from 'react-native';
import { act, cleanup, render, waitFor } from '@testing-library/react-native';
import { sha256 } from 'js-sha256';
import Constants from 'expo-constants';
import type { User } from 'firebase/auth';
import { AuthProvider, useAuth } from '../state/auth';
import { SchoolSessionOwnerContext } from '../state/schoolSessionOwner';
import { TronClassSchoolSessionBridge } from '../components/TronClassSchoolSessionBridge';
import { setTronClassWorkspaceServerEnabled } from '../services/tronClassDataEnabled';
import { resetSchoolLoginProviderCache } from '../services/schoolLoginAvailability';

let mockAccount: string | null = 'pa_a';
let mockCurrentUser: User | null = null;
let mockAuthChanged: ((user: User | null) => Promise<void>) | null = null;
const mockFirebase = { get currentUser() { return mockCurrentUser; } };
const mockRequest = jest.fn();
const mockSignIn = jest.fn();
const mockSignOut = jest.fn();
const mockProfile = jest.fn();
const mockServerProfile = jest.fn();
jest.mock('../firebase', () => ({
  getAuthInstance: () => mockFirebase, getDb: () => ({}), hasUsableFirebaseConfig: () => true,
  subscribeToTokenRefresh: () => () => {},
}));
jest.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth: unknown, callback: typeof mockAuthChanged) => {
    mockAuthChanged = callback;
    void callback?.(mockCurrentUser);
    return () => { mockAuthChanged = null; };
  },
  signInWithCustomToken: (...args: unknown[]) => mockSignIn(...args),
  signOut: (...args: unknown[]) => mockSignOut(...args),
}));
jest.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...path: string[]) => ({ path: path.join('/') }),
  collection: (_db: unknown, ...path: string[]) => ({ path: path.join('/') }),
  getDoc: (...args: unknown[]) => mockProfile(...args),
  getDocFromServer: () => mockServerProfile(), getDocs: async () => ({ docs: [], empty: true }),
  collectionGroup: jest.fn(), documentId: jest.fn(), query: jest.fn(), where: jest.fn(),
}));
jest.mock('../state/nuniSession', () => ({ useNuniSession: () => ({
  session: mockAccount ? { platformAccountId: mockAccount, context: `context-${mockAccount}` } : null,
  loading: false, pendingLogout: false, error: '', bffRequest: mockRequest,
  isSessionCurrent: (account: string) => account === mockAccount,
}) }));
jest.mock('../state/school', () => ({ useOptionalSchool: () => null }));
jest.mock('../services/tronClassIntegration', () => ({ parseNativeTronClassConnection: (value: unknown) => value }));
jest.mock('../services/tronClassCourseworkStore', () => ({
  readTronClassCoursework: () => ({ connection: null }), subscribeTronClassCoursework: () => () => {}, clearTronClassCoursework: () => {},
}));
jest.mock('../ui/useThemeStyleSheet', () => ({ useThemeVersion: () => 0 }));
jest.mock('../data/postLoginDataRouter', () => ({ getPostLoginContext: async () => null, buildPostLoginContext: async () => null }));
jest.mock('../data/cachedSource', () => ({ clearAllCache: async () => {}, clearCacheExceptSchool: async () => {} }));
jest.mock('../services/campusAssignmentReminders', () => ({
  beginCampusAssignmentReminderSignOutCleanup: async () => 0, endCampusAssignmentReminderSignOutCleanup: () => {},
}));
jest.mock('../services/savedCampusPlans', () => ({ beginSavedCampusPlansSignOutCleanup: async () => {}, endSavedCampusPlansSignOutCleanup: () => {} }));
jest.mock('../services/offline', () => ({ clearAllOfflineData: async () => {}, getOfflineQueue: async () => [] }));
jest.mock('../services/notifications', () => ({ getCachedPushToken: async () => null, removePushTokenFromFirestore: async () => {} }));
jest.mock('../services/mockAuth', () => ({ clearMockAuthSession: async () => {}, loadMockAuthSession: async () => null }));
jest.mock('../services/scopedStorage', () => ({ clearUserScopedStorage: async () => {} }));
jest.mock('../data/puDataCache', () => ({ puCacheClearAll: async () => {} }));
jest.mock('../services/puDataCache', () => ({ clearPUCache: async () => {}, getAnyCachedAnnouncements: async () => null, getAnyCachedCourses: async () => null, getAnyCachedTCCourses: async () => null }));
jest.mock('../services/postLoginContextHolder', () => ({ getInMemoryPostLoginContext: () => null, setInMemoryPostLoginContext: () => {} }));
jest.mock('../services/supabaseLmsCache', () => ({ getAnyCachedTCActivities: async () => null, getAnyCachedTCTodos: async () => null, getAnyCachedTCCourses: async () => null }));
jest.mock('../services/studentIdAuth', () => ({ clearPUSession: () => {}, captureSchoolSessionAssertion: () => () => {} }));
jest.mock('../services/clearOwnedPuCampusSessions', () => ({ clearOwnedPuCampusSessions: async () => {} }));
jest.mock('../services/tronClassClient', () => ({ clearTCSession: async () => {}, purgeLegacyTCSensitiveStorage: async () => {} }));
jest.mock('../services/campusStoryBinding', () => ({ ensureCampusStoryBinding: async () => {} }));

const revision = 'a'.repeat(32);
const expiresAt = Date.now() + 86_400_000;
const connection = { connected: true, revision, account: 'school-a', expiresAt: new Date(expiresAt).toISOString() };
const renders: { owner: string | null; uid: string | null; profileUid: string | null; loading: boolean }[] = [];
const reads: { owner: string | null; uid: string }[] = [];
function makeUser(account = 'pa_a') {
  return { uid: `school-${account}`, isAnonymous: false, email: 'student@gm.pu.edu.tw', getIdTokenResult: async () => ({ claims: {
    schoolId: 'pu', role: 'student', schoolIdentitySource: 'tronclass', schoolIdentityAuthorityVersion: '2', tronClassOwnerKey: `platform:${account}`,
    tronClassGrantId: sha256(`platform:${account}`), bindingRevision: revision, schoolIdentityExpiresAt: String(expiresAt),
  } }) } as User;
}
function receipt(account = 'pa_a') {
  return { schoolId: 'pu', uid: `school-${account}`, role: 'student', customToken: `token-${account}-${'x'.repeat(30)}`,
    bindingRevision: revision, verifiedAt: Date.now(), expiresAt };
}
function Reader() {
  const auth = useAuth();
  const loading = auth.loading || auth.profileLoading;
  renders.push({ owner: mockAccount, uid: auth.user?.uid ?? null, profileUid: auth.profile?.uid ?? null, loading });
  useEffect(() => {
    if (auth.user && !loading) reads.push({ owner: mockAccount, uid: auth.user.uid });
  }, [auth.user, loading]);
  return <Text>{loading ? '確認校園身分中' : auth.user && auth.profile?.uid === auth.user.uid ? auth.user.uid : '需要登入學校帳號'}</Text>;
}
function View() {
  return <SchoolSessionOwnerContext.Provider value={mockAccount ? JSON.stringify([mockAccount, `context-${mockAccount}`]) : null}>
    <AuthProvider><TronClassSchoolSessionBridge /><Reader /></AuthProvider>
  </SchoolSessionOwnerContext.Provider>;
}
beforeEach(() => {
  mockAccount = 'pa_a'; mockCurrentUser = null; renders.length = 0; reads.length = 0;
  resetSchoolLoginProviderCache();
  setTronClassWorkspaceServerEnabled(null);
  Object.assign(Constants.expoConfig!.extra!, { tronClassDataEnabled: true, tronClassWorkspaceEnabled: false });
  mockProfile.mockReset().mockImplementation(async (ref: { path: string }) => ({
    exists: () => true,
    data: () => ref.path.startsWith('users/')
      ? { role: 'student', primarySchoolId: 'pu', studentId: '410123456', displayName: '同學' }
      : { status: 'active', schoolId: 'pu', role: 'student' },
  }));
  mockServerProfile.mockReset().mockResolvedValue({ data: () => undefined });
  mockSignOut.mockReset().mockImplementation(async () => { mockCurrentUser = null; await mockAuthChanged?.(null); });
  mockSignIn.mockReset().mockImplementation(async (_auth: unknown, token: string) => {
    const user = makeUser(token.startsWith('token-pa_b') ? 'pa_b' : 'pa_a');
    mockCurrentUser = user;
    void mockAuthChanged?.(user);
    return { user };
  });
  mockRequest.mockReset().mockImplementation(async (path: string) => path === 'tronclass' ? connection : receipt(mockAccount ?? 'pa_a'));
});
afterEach(cleanup);

test('restores a persisted derived App user through the real AuthProvider and refreshes the school profile', async () => {
  mockCurrentUser = makeUser();
  let finish!: (value: unknown) => void;
  mockRequest.mockImplementation((path: string) => path === 'tronclass' ? Promise.resolve(connection) : new Promise(resolve => { finish = resolve; }));
  const view = render(<View />);
  await waitFor(() => expect(mockRequest).toHaveBeenCalledTimes(2));
  expect(view.getByText('確認校園身分中')).toBeTruthy();
  expect(reads).toEqual([]);
  await act(async () => { finish(receipt()); });
  await view.findByText('school-pa_a');
  expect(mockProfile).toHaveBeenCalledWith(expect.objectContaining({ path: 'users/school-pa_a' }));
  expect(renders.every(row => row.loading || row.profileUid === row.uid)).toBe(true);
});

test('a hidden derived App user can recover an offline profile before being admitted', async () => {
  let online = false;
  const readProfile = mockProfile.getMockImplementation()!;
  mockProfile.mockImplementation(async (ref: { path: string }) => {
    if (ref.path.startsWith('users/') && !online) {
      throw Object.assign(new Error('the client is offline'), { code: 'unavailable' });
    }
    return readProfile(ref);
  });
  const quietError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    const view = render(<View />);
    // The auth listener and the bridge refresh both start while this user is hidden.
    await waitFor(() => expect(mockProfile.mock.calls.filter(([ref]) => ref.path.startsWith('users/')).length).toBeGreaterThanOrEqual(2));
    expect(view.getByText('確認校園身分中')).toBeTruthy();
    expect(reads).toEqual([]);
    online = true;
    await view.findByText('school-pa_a');
    expect(reads).toContainEqual({ owner: 'pa_a', uid: 'school-pa_a' });
    expect(renders.every(row => row.loading || row.profileUid === row.uid)).toBe(true);
  } finally {
    quietError.mockRestore();
  }
});

test.each([
  ['auth listener', 'success'],
  ['auth listener', 'failure'],
  ['profile refresh', 'success'],
  ['profile refresh', 'failure'],
] as const)('%s discards a late profile %s when the Firebase User object was replaced', async (source, outcome) => {
  const user = { ...makeUser(), getIdTokenResult: async () => ({ claims: {} }) } as User;
  mockCurrentUser = user;
  let latest!: ReturnType<typeof useAuth>;
  function Probe() {
    latest = useAuth();
    return null;
  }
  render(<AuthProvider><Probe /></AuthProvider>);
  await waitFor(() => expect(latest.profile?.merchantAssignmentsLoading).toBe(false));

  const readProfile = mockProfile.getMockImplementation()!;
  let resolveRead!: (value: unknown) => void;
  let rejectRead!: (reason: unknown) => void;
  let markStarted!: () => void;
  const started = new Promise<void>(resolve => { markStarted = resolve; });
  const deferred = new Promise((resolve, reject) => { resolveRead = resolve; rejectRead = reject; });
  mockProfile.mockImplementation((ref: { path: string }) => {
    if (ref.path === `users/${user.uid}`) {
      markStarted();
      return deferred;
    }
    return readProfile(ref);
  });
  let pending!: Promise<void>;
  await act(async () => {
    pending = source === 'auth listener' ? mockAuthChanged!(user) : latest.refreshProfile();
    await started;
  });
  const before = latest;
  // Same uid, different token/user instance. Deliberately delay the next auth callback:
  // requestId has not changed yet, so only the exact User check can discard this result.
  mockCurrentUser = { ...user };
  const quietError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    await act(async () => {
      if (outcome === 'success') {
        resolveRead({ exists: () => true, data: () => ({ role: 'teacher', primarySchoolId: 'pu' }) });
      } else {
        rejectRead(Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' }));
      }
      await pending;
    });
    expect(latest.profile).toBe(before.profile);
    expect(latest.error).toBe(before.error);
    expect(latest.profileError).toBe(before.profileError);
    expect(latest.loading).toBe(before.loading);
    expect(latest.profileLoading).toBe(before.profileLoading);
  } finally {
    quietError.mockRestore();
  }
});

test('the first render after A changes to B cannot read A school identity or profile', async () => {
  const view = render(<View />);
  await view.findByText('school-pa_a');
  let finish!: (value: unknown) => void;
  mockRequest.mockImplementation((path: string) => path === 'tronclass' ? Promise.resolve(connection) : new Promise(resolve => { finish = resolve; }));
  mockAccount = 'pa_b';
  view.rerender(<View />);
  expect(view.queryByText('school-pa_a')).toBeNull();
  expect(renders.filter(row => row.owner === 'pa_b').every(row => row.uid !== 'school-pa_a' && row.profileUid !== 'school-pa_a')).toBe(true);
  expect(reads).not.toContainEqual({ owner: 'pa_b', uid: 'school-pa_a' });
  await waitFor(() => expect(typeof finish).toBe('function'));
  await act(async () => { finish(receipt('pa_b')); });
  await view.findByText('school-pa_b');
});

test('retains a server-verified App identity after expired binding retention without a password login', async () => {
  mockCurrentUser = makeUser();
  mockRequest.mockResolvedValue({ connected: false, revision: null, account: null, expiresAt: null });
  mockServerProfile.mockResolvedValue({ data: () => ({ tronClassSchoolGrants: {
    [sha256('platform:pa_a')]: { authorityVersion: '2', ownerKey: 'platform:pa_a', bindingRevision: revision, role: 'student', expiresAt: new Date(expiresAt) },
  } }) });
  const view = render(<View />);
  await view.findByText('school-pa_a');
  expect(mockServerProfile).toHaveBeenCalledTimes(1);
  expect(mockSignIn).not.toHaveBeenCalled();
});

test('hides and removes an App identity whose live server grant was revoked', async () => {
  mockCurrentUser = makeUser();
  mockRequest.mockResolvedValue({ connected: false, revision: null, account: null, expiresAt: null });
  const view = render(<View />);
  await view.findByText('需要登入學校帳號');
  expect(mockSignOut).toHaveBeenCalledTimes(1);
  expect(reads).toEqual([]);
});

test.each([false, undefined])('removes a restored derived App identity without starting TronClass when the flags are %s', async enabled => {
  Object.assign(Constants.expoConfig!.extra!, { tronClassDataEnabled: enabled, tronClassWorkspaceEnabled: enabled });
  mockCurrentUser = makeUser('pa_b');
  const view = render(<View />);
  await view.findByText('需要登入學校帳號');
  expect(mockSignOut).toHaveBeenCalledTimes(1);
  expect(mockRequest).not.toHaveBeenCalled();
  expect(mockServerProfile).not.toHaveBeenCalled();
  expect(reads).toEqual([]);
  expect(view.queryByRole('alert')).toBeNull();
});
