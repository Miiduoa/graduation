import React from 'react';
import { act, render, waitFor } from '@testing-library/react-native';
import type { User } from 'firebase/auth';
import { getDoc, getDocs, type CollectionReference } from 'firebase/firestore';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getPostLoginContext } from '../data/postLoginDataRouter';
import { getInMemoryPostLoginContext, setInMemoryPostLoginContext } from '../services/postLoginContextHolder';
import type { PUSession } from '../services/puDirectScraper';
import type { PostLoginContext } from '../data/postLoginTypes';
import { AuthProvider, useAuth } from '../state/auth';
import { SchoolProvider, useSchool } from '../state/school';
import { loadMockAuthSession } from '../services/mockAuth';
import { revokeVerifiedSchoolAiScope } from '../services/verifiedSchoolAiScope';

// 門市指派晚於核心資料回來：這段期間要標成「確認中」，同一帳號重新讀取時沿用上次確認的門市。
// 測試環境與 AuthManagementPermissions.test.tsx 相同。

let mockPUSession: PUSession | null;
let mockSchoolGeneration = 0;
let mockAuthCallback: ((user: User | null) => Promise<void>) | null = null;
let mockHasFirebaseConfig = true;
let mockTokenCallback: (user: User | null, error: Error | null) => void;
const mockFirebaseAuth: { currentUser: User | null } = { currentUser: null };
jest.mock('../firebase', () => ({
  getAuthInstance: () => mockFirebaseAuth,
  getDb: () => ({}),
  hasUsableFirebaseConfig: () => mockHasFirebaseConfig,
  subscribeToTokenRefresh: (callback: typeof mockTokenCallback) => {
    mockTokenCallback = callback;
    return () => undefined;
  },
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
  getPostLoginContext: jest.fn(async () => null), buildPostLoginContext: jest.fn(async () => null),
}));
jest.mock('../data/cachedSource', () => ({
  clearAllCache: jest.fn(),
  clearCacheExceptSchool: jest.fn(async () => undefined),
}));
jest.mock('../data/hybridSource', () => ({ setHybridSourceSchoolContext: jest.fn() }));
jest.mock('../ui/theme', () => ({ registerSchoolTheme: jest.fn(), applySchoolTheme: jest.fn(), clearSchoolTheme: jest.fn() }));
jest.mock('../services/offline', () => ({
  clearAllOfflineData: jest.fn(),
  getOfflineQueue: async () => [],
}));
jest.mock('../services/notifications', () => ({
  getCachedPushToken: async () => null,
  removePushTokenFromFirestore: jest.fn(),
}));
jest.mock('../services/mockAuth', () => ({
  clearMockAuthSession: jest.fn(),
  loadMockAuthSession: jest.fn(),
}));
jest.mock('../services/scopedStorage', () => ({ clearUserScopedStorage: jest.fn() }));
jest.mock('../data/puDataCache', () => ({ puCacheClearAll: jest.fn() }));
jest.mock('../services/puDataCache', () => ({
  clearPUCache: jest.fn(),
  getAnyCachedAnnouncements: jest.fn(async () => null),
  getAnyCachedCourses: jest.fn(async () => null),
  getAnyCachedTCCourses: jest.fn(async () => null),
}));
jest.mock('../services/postLoginContextHolder', () => ({ getInMemoryPostLoginContext: jest.fn(() => null), setInMemoryPostLoginContext: jest.fn() }));
jest.mock('../services/supabaseLmsCache', () => ({
  getAnyCachedTCActivities: jest.fn(async () => null),
  getAnyCachedTCTodos: jest.fn(async () => null),
  getAnyCachedTCCourses: jest.fn(async () => null),
}));
jest.mock('../services/studentIdAuth', () => ({
  clearPUSession: jest.fn(() => { mockPUSession = null; mockSchoolGeneration += 1; }),
  captureSchoolSessionAssertion: (identity: { uid: string; schoolId: string }) =>
    jest.requireActual('../services/schoolSessionAssertion').createSchoolSessionAssertion(
      identity, () => mockPUSession, () => mockSchoolGeneration,
    ),
}));
jest.mock('../services/clearOwnedPuCampusSessions', () => ({
  clearOwnedPuCampusSessions: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../services/tronClassClient', () => ({
  clearTCSession: jest.fn(),
  purgeLegacyTCSensitiveStorage: async () => undefined,
}));

let auth: ReturnType<typeof useAuth>;
let school: ReturnType<typeof useSchool>;
let records: Map<string, Record<string, unknown>>;
const membershipPath = 'schools/pu/members/u1';
const servicePath = 'schools/pu/serviceRoles/u1';
const firebaseUser = (uid = 'u1') => ({ uid, email: `${uid}@example.test` }) as User;

function Probe() {
  auth = useAuth();
  return null;
}

function SchoolProbe() {
  school = useSchool();
  return null;
}

function snapshot(data: Record<string, unknown> | undefined) {
  return { exists: () => data !== undefined, data: () => data };
}

function collectionSnapshot(path: string) {
  const docs = [...records.entries()]
    .filter(([key]) => key.startsWith(`${path}/`) && key.split('/').length === path.split('/').length + 1)
    .map(([key, data]) => ({ id: key.split('/').pop(), data: () => data }));
  return { empty: docs.length === 0, docs };
}

function mountProvider(initialSchoolId: string | null = 'pu') {
  return render(
    <SchoolProvider initial={{ schoolId: initialSchoolId }}>
      <SchoolProbe />
      <AuthProvider>
        <Probe />
      </AuthProvider>
    </SchoolProvider>,
  );
}

async function signIn(uid = 'u1') {
  const user = firebaseUser(uid);
  mockFirebaseAuth.currentUser = user;
  await act(async () => {
    await mockAuthCallback!(user);
  });
}

beforeEach(async () => {
  jest.clearAllMocks();
  revokeVerifiedSchoolAiScope();
  mockPUSession = {
    loggedIn: true, studentName: '同學', backendOwnerUid: 'u1', schoolId: 'pu',
    localMock: false, expiresAt: Date.now() + 60_000,
  };
  let held: PostLoginContext | null = null;
  jest.mocked(getPostLoginContext).mockReset().mockResolvedValue(null);
  jest.mocked(getInMemoryPostLoginContext).mockImplementation(() => held);
  jest.mocked(setInMemoryPostLoginContext).mockImplementation((ctx) => { held = ctx; });
  await AsyncStorage.clear();
  mockAuthCallback = null;
  mockHasFirebaseConfig = true;
  mockFirebaseAuth.currentUser = null;
  records = new Map([
    ['users/u1', { role: 'student', primarySchoolId: 'pu', displayName: '同學' }],
  ]);
  jest.mocked(loadMockAuthSession).mockResolvedValue(null);
  jest.mocked(getDoc).mockImplementation(async (ref) => snapshot(records.get(ref.path)) as never);
  jest.mocked(getDocs).mockImplementation(async (ref) => collectionSnapshot((ref as CollectionReference).path) as never);
});

function deferOperatorRead() {
  let release!: (value: unknown) => void;
  const pending = new Promise((resolve) => {
    release = resolve;
  });
  jest.mocked(getDoc).mockImplementation(async (ref) => {
    if (ref.path === 'schools/pu/cafeterias/cafe/operators/u1') return (await pending) as never;
    return snapshot(records.get(ref.path)) as never;
  });
  return (data: Record<string, unknown> | undefined) => release(snapshot(data));
}

beforeEach(() => {
  records.set('schools/pu', {});
  records.set('schools/pu/cafeterias/cafe', { name: '餐廳' });
});

test('assignments still being read after sign-in are marked as loading, not as none', async () => {
  const release = deferOperatorRead();
  mountProvider();
  const user = firebaseUser();
  mockFirebaseAuth.currentUser = user;
  let finished!: Promise<void>;
  await act(async () => {
    finished = mockAuthCallback!(user);
  });
  await waitFor(() => expect(auth.profileLoading).toBe(false));
  expect(auth.profile).toMatchObject({
    uid: 'u1',
    merchantAssignments: [],
    merchantAssignmentsLoading: true,
  });
  await act(async () => {
    release({ status: 'active', role: 'staff' });
    await finished;
  });
  expect(auth.profile).toMatchObject({
    merchantAssignments: [{ cafeteriaId: 'cafe', status: 'active' }],
    merchantAssignmentsLoading: false,
  });
});

test('refreshing the same account keeps the verified stores while they are checked again', async () => {
  records.set('schools/pu/cafeterias/cafe/operators/u1', { status: 'active', role: 'staff' });
  mountProvider();
  await signIn();
  expect(auth.profile).toMatchObject({
    merchantAssignments: [{ cafeteriaId: 'cafe', status: 'active' }],
    merchantAssignmentsLoading: false,
  });
  const release = deferOperatorRead();
  let refreshed!: Promise<void>;
  await act(async () => {
    refreshed = auth.refreshProfile();
    await new Promise((resolve) => setTimeout(resolve, 150));
  });
  expect(auth.profile).toMatchObject({
    merchantAssignments: [{ cafeteriaId: 'cafe', status: 'active' }],
    merchantAssignmentsLoading: true,
  });
  await act(async () => {
    release({ status: 'inactive', role: 'staff' });
    await refreshed;
  });
  expect(auth.profile).toMatchObject({
    merchantAssignments: [{ cafeteriaId: 'cafe', status: 'inactive' }],
    merchantAssignmentsLoading: false,
  });
});

test('a failed assignment read stops loading and reports the error', async () => {
  jest.mocked(getDocs).mockImplementation(async (ref) => {
    if ((ref as CollectionReference).path === 'schools') throw new Error('unavailable');
    return collectionSnapshot((ref as CollectionReference).path) as never;
  });
  mountProvider();
  await signIn();
  expect(auth.profile).toMatchObject({
    merchantAssignments: [],
    merchantAssignmentsError: '目前無法確認門市指派，請重新載入。',
    merchantAssignmentsLoading: false,
  });
});
