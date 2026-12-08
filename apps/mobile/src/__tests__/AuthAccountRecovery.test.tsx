import React from 'react';
import { View } from 'react-native';
import { act, render } from '@testing-library/react-native';
import type { User } from 'firebase/auth';
import { signOut } from 'firebase/auth';
import { getDoc, getDocs, type CollectionReference } from 'firebase/firestore';
import { AuthProvider, useAuth } from '../state/auth';
import { PROFILE_LOAD_RETRY_TIMEOUT_MS } from '../state/profileLoadRetry';
import { SchoolProvider } from '../state/school';
import { isSchoolProfileUnavailable } from '../app/SchoolSessionBoundary';
import {
  ACCOUNT_SWITCH_PENDING_OFFLINE_DATA,
  cleanUpBeforeAccountSwitch,
} from '../services/accountSwitch';
import { requestProfileRefresh } from '../services/profileRefreshRequests';
import { clearAllOfflineData, getOfflineQueue } from '../services/offline';
import { getCachedPushToken, removePushTokenFromFirestore } from '../services/notifications';
import { clearMockAuthSession, loadMockAuthSession } from '../services/mockAuth';
import { clearTCSession } from '../services/tronClassClient';
import { clearAllCache } from '../data/cachedSource';

let mockAuthCallback: ((user: User | null) => Promise<void>) | null = null;
const mockFirebaseAuth: { currentUser: User | null } = { currentUser: null };
jest.mock('../firebase', () => ({
  getAuthInstance: () => mockFirebaseAuth,
  getDb: () => ({}),
  hasUsableFirebaseConfig: () => true,
  subscribeToTokenRefresh: () => () => undefined,
}));
jest.mock('firebase/auth', () => ({
  onAuthStateChanged: (_auth: unknown, callback: typeof mockAuthCallback) => {
    mockAuthCallback = callback;
    return () => undefined;
  },
  signOut: jest.fn(),
}));
jest.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
  collection: (_db: unknown, ...segments: string[]) => ({ path: segments.join('/') }),
  collectionGroup: jest.fn(),
  documentId: jest.fn(),
  query: jest.fn(),
  where: jest.fn(),
  getDoc: jest.fn(),
  getDocs: jest.fn(),
}));
jest.mock('../data/postLoginDataRouter', () => ({
  getPostLoginContext: jest.fn(async () => null),
  buildPostLoginContext: jest.fn(async () => null),
}));
jest.mock('../data/cachedSource', () => ({
  clearAllCache: jest.fn(async () => undefined),
  clearCacheExceptSchool: jest.fn(async () => undefined),
}));
jest.mock('../data/hybridSource', () => ({ setHybridSourceSchoolContext: jest.fn() }));
jest.mock('../ui/theme', () => ({
  registerSchoolTheme: jest.fn(),
  applySchoolTheme: jest.fn(),
  clearSchoolTheme: jest.fn(),
}));
jest.mock('../services/campusAssignmentReminders', () => ({
  beginCampusAssignmentReminderSignOutCleanup: jest.fn(async () => 0),
  endCampusAssignmentReminderSignOutCleanup: jest.fn(),
}));
jest.mock('../services/savedCampusPlans', () => ({
  beginSavedCampusPlansSignOutCleanup: jest.fn(async () => undefined),
  endSavedCampusPlansSignOutCleanup: jest.fn(),
}));
jest.mock('../services/offline', () => ({
  clearAllOfflineData: jest.fn(async () => undefined),
  getOfflineQueue: jest.fn(async () => []),
}));
jest.mock('../services/notifications', () => ({
  getCachedPushToken: jest.fn(async () => null),
  removePushTokenFromFirestore: jest.fn(async () => undefined),
}));
jest.mock('../services/mockAuth', () => ({
  clearMockAuthSession: jest.fn(async () => undefined),
  loadMockAuthSession: jest.fn(async () => null),
}));
jest.mock('../services/scopedStorage', () => ({ clearUserScopedStorage: jest.fn(async () => undefined) }));
jest.mock('../data/puDataCache', () => ({ puCacheClearAll: jest.fn(async () => undefined) }));
jest.mock('../services/puDataCache', () => ({
  clearPUCache: jest.fn(async () => undefined),
  getAnyCachedAnnouncements: jest.fn(async () => null),
  getAnyCachedCourses: jest.fn(async () => null),
  getAnyCachedTCCourses: jest.fn(async () => null),
}));
jest.mock('../services/postLoginContextHolder', () => ({
  getInMemoryPostLoginContext: jest.fn(() => null),
  setInMemoryPostLoginContext: jest.fn(),
}));
jest.mock('../services/supabaseLmsCache', () => ({
  getAnyCachedTCActivities: jest.fn(async () => null),
  getAnyCachedTCTodos: jest.fn(async () => null),
  getAnyCachedTCCourses: jest.fn(async () => null),
}));
jest.mock('../services/studentIdAuth', () => ({
  clearPUSession: jest.fn(),
  captureSchoolSessionAssertion: () => () => undefined,
}));
jest.mock('../services/clearOwnedPuCampusSessions', () => ({
  clearOwnedPuCampusSessions: jest.fn(async () => undefined),
}));
jest.mock('../services/tronClassClient', () => ({
  clearTCSession: jest.fn(async () => undefined),
  purgeLegacyTCSensitiveStorage: async () => undefined,
}));

let auth: ReturnType<typeof useAuth>;
let records: Map<string, Record<string, unknown>>;
const firebaseUser = (uid = 'u1') => ({ uid, email: `${uid}@example.test`, isAnonymous: false }) as User;

function Probe() {
  auth = useAuth();
  return null;
}

function snapshot(data: Record<string, unknown> | undefined) {
  return { exists: () => data !== undefined, data: () => data };
}

function mountProvider() {
  return render(
    <View>
      <SchoolProvider initial={{ schoolId: 'pu' }}>
        <AuthProvider>
          <Probe />
        </AuthProvider>
      </SchoolProvider>
    </View>,
  );
}

async function signIn(uid = 'u1') {
  const user = firebaseUser(uid);
  mockFirebaseAuth.currentUser = user;
  await act(async () => {
    await mockAuthCallback!(user);
  });
}

function readFromRecords() {
  jest.mocked(getDoc).mockImplementation(async (ref) => snapshot(records.get(ref.path)) as never);
}

let quietError: jest.SpyInstance;
beforeEach(() => {
  jest.clearAllMocks();
  mockAuthCallback = null;
  mockFirebaseAuth.currentUser = null;
  records = new Map([['users/u1', { role: 'student', primarySchoolId: 'pu', displayName: '同學' }]]);
  readFromRecords();
  jest.mocked(getDocs).mockImplementation(async (ref) => {
    const path = (ref as CollectionReference).path;
    const docs = [...records.entries()]
      .filter(([key]) => key.startsWith(`${path}/`) && key.split('/').length === path.split('/').length + 1)
      .map(([key, data]) => ({ id: key.split('/').pop(), data: () => data }));
    return { empty: docs.length === 0, docs } as never;
  });
  jest.mocked(loadMockAuthSession).mockResolvedValue(null);
  jest.mocked(getOfflineQueue).mockResolvedValue([]);
  jest.mocked(getCachedPushToken).mockResolvedValue(null);
  jest.mocked(signOut).mockImplementation(async () => {
    mockFirebaseAuth.currentUser = null;
  });
  quietError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => {
  quietError.mockRestore();
});

describe('a signed-in school account whose profile cannot be read', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  async function finishProfileRead(read: () => Promise<void>, milliseconds: number) {
    await act(async () => {
      const pending = read();
      await jest.advanceTimersByTimeAsync(milliseconds);
      await pending;
    });
  }

  async function signInWhileOffline() {
    jest.mocked(getDoc).mockRejectedValue(
      Object.assign(new Error('the client is offline'), { code: 'unavailable' }),
    );
    const user = firebaseUser();
    mockFirebaseAuth.currentUser = user;
    await finishProfileRead(() => mockAuthCallback!(user), PROFILE_LOAD_RETRY_TIMEOUT_MS);
    expect(getDoc).toHaveBeenCalledTimes(
      jest.mocked(getDoc).mock.calls.filter(([ref]) => ref.path === `users/${user.uid}`).length,
    );
    expect(jest.mocked(getDoc).mock.calls.length).toBeGreaterThan(1);
  }

  test('stays an explicit unavailable state instead of a guest, and recovers on retry', async () => {
    mountProvider();
    await signInWhileOffline();

    expect(auth.user?.uid).toBe('u1');
    expect(auth.profile).toBeNull();
    expect(auth.loading).toBe(false);
    expect(auth.profileError).toBeTruthy();
    expect(isSchoolProfileUnavailable(auth)).toBe(true);

    readFromRecords();
    await finishProfileRead(auth.refreshProfile, 100);
    expect(auth.profile).toMatchObject({ uid: 'u1', role: 'student' });
    expect(auth.profileError).toBeNull();
    expect(isSchoolProfileUnavailable(auth)).toBe(false);
  });

  test('a failed retry keeps the unavailable state', async () => {
    mountProvider();
    await signInWhileOffline();
    await finishProfileRead(auth.refreshProfile, 100 + PROFILE_LOAD_RETRY_TIMEOUT_MS);
    expect(auth.profile).toBeNull();
    expect(isSchoolProfileUnavailable(auth)).toBe(true);
  });

  test('signing out clears the unavailable state', async () => {
    mountProvider();
    await signInWhileOffline();
    await act(async () => {
      await auth.signOut();
    });
    expect(auth.user).toBeNull();
    expect(auth.profileError).toBeNull();
    expect(isSchoolProfileUnavailable(auth)).toBe(false);
  });
});

describe('profile refresh requested by the sign-in service', () => {
  test('updates the role without depending on the sign-in screen', async () => {
    mountProvider();
    await signIn();
    expect(auth.profile?.role).toBe('student');

    // finalizePostLogin 在伺服器更新了角色；登入畫面此時可能已卸載。
    records.set('users/u1', { role: 'teacher', primarySchoolId: 'pu', displayName: '老師' });
    await act(async () => requestProfileRefresh());
    expect(auth.profile?.role).toBe('teacher');
  });

  test('a refresh that supersedes the initial load still finishes loading', async () => {
    mountProvider();
    let release!: (value: unknown) => void;
    const firstRead = new Promise((resolve) => {
      release = resolve;
    });
    let calls = 0;
    jest.mocked(getDoc).mockImplementation(async (ref) => {
      if (ref.path === 'users/u1' && calls++ === 0) return (await firstRead) as never;
      return snapshot(records.get(ref.path)) as never;
    });
    const user = firebaseUser('u1');
    mockFirebaseAuth.currentUser = user;
    let pendingSignIn!: Promise<void>;
    await act(async () => {
      pendingSignIn = mockAuthCallback!(user);
      await Promise.resolve();
    });
    expect(auth.loading).toBe(true);

    await act(async () => requestProfileRefresh());
    expect(auth.profile?.uid).toBe('u1');
    expect(auth.loading).toBe(false);
    expect(auth.profileLoading).toBe(false);

    await act(async () => {
      release(snapshot({ role: 'student', primarySchoolId: 'pu' }));
      await pendingSignIn;
    });
    expect(auth.loading).toBe(false);
  });
});

describe('school sign-in as another account', () => {
  test('runs the sign-out cleanup for the previous account, including its push token', async () => {
    mountProvider();
    await signIn('u1');
    jest.mocked(getCachedPushToken).mockResolvedValue('device-token');

    let switched: boolean | undefined;
    await act(async () => {
      switched = await cleanUpBeforeAccountSwitch({ uid: 'u2' });
    });
    expect(switched).toBe(true);
    expect(removePushTokenFromFirestore).toHaveBeenCalledWith('u1', 'device-token');
    expect(clearAllCache).toHaveBeenCalled();
    expect(clearAllOfflineData).toHaveBeenCalled();
    expect(clearMockAuthSession).toHaveBeenCalled();
    expect(clearTCSession).toHaveBeenCalled();
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(auth.user).toBeNull();
  });

  test('signing in again as the same account keeps it signed in', async () => {
    mountProvider();
    await signIn('u1');
    jest.mocked(getCachedPushToken).mockResolvedValue('device-token');
    let switched: boolean | undefined;
    await act(async () => {
      switched = await cleanUpBeforeAccountSwitch({ uid: 'u1' });
    });
    expect(switched).toBe(false);
    expect(removePushTokenFromFirestore).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
    expect(auth.user?.uid).toBe('u1');
  });

  test('unsynced offline data of the previous account blocks the switch without discarding it', async () => {
    mountProvider();
    await signIn('u1');
    jest.mocked(getOfflineQueue).mockResolvedValue([{ id: 'pending' }] as never);
    await act(async () => {
      await expect(cleanUpBeforeAccountSwitch({ uid: 'u2' })).rejects.toMatchObject({
        code: ACCOUNT_SWITCH_PENDING_OFFLINE_DATA,
      });
    });
    expect(clearAllOfflineData).not.toHaveBeenCalled();
    expect(signOut).not.toHaveBeenCalled();
    expect(auth.user?.uid).toBe('u1');
  });

  test('a local school account is only cleaned up when the login account changes', async () => {
    jest.mocked(loadMockAuthSession).mockResolvedValue({
      uid: 'pu-411111111',
      email: '411111111@pu.edu.tw',
      schoolId: 'pu',
      displayName: '同學',
      loginAccount: 'B11234567',
    } as never);
    mountProvider();
    await act(async () => undefined);

    let switched: boolean | undefined;
    await act(async () => {
      switched = await cleanUpBeforeAccountSwitch({ loginAccount: ' b11234567 ' });
    });
    expect(switched).toBe(false);
    expect(clearMockAuthSession).not.toHaveBeenCalled();

    await act(async () => {
      switched = await cleanUpBeforeAccountSwitch({ loginAccount: 'B19999999' });
    });
    expect(switched).toBe(true);
    expect(clearMockAuthSession).toHaveBeenCalled();
  });

  test('a signed-in Firebase account is always cleaned up before a local hybrid login', async () => {
    mountProvider();
    await signIn('u1');
    let switched: boolean | undefined;
    await act(async () => {
      switched = await cleanUpBeforeAccountSwitch({ loginAccount: 'B11234567' });
    });
    expect(switched).toBe(true);
    expect(signOut).toHaveBeenCalledTimes(1);
  });

  test('without a signed-in account there is nothing to clean up', async () => {
    mountProvider();
    await act(async () => {
      await mockAuthCallback!(null);
    });
    let switched: boolean | undefined;
    await act(async () => {
      switched = await cleanUpBeforeAccountSwitch({ uid: 'u2' });
    });
    expect(switched).toBe(false);
    expect(signOut).not.toHaveBeenCalled();
  });
});
