import React from 'react';
import { act, render, waitFor } from '@testing-library/react-native';
import type { User } from 'firebase/auth';
import { getDoc, getDocs, type CollectionReference } from 'firebase/firestore';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { getPostLoginContext } from '../data/postLoginDataRouter';
import { getInMemoryPostLoginContext, setInMemoryPostLoginContext } from '../services/postLoginContextHolder';
import { getAnyCachedAnnouncements, getAnyCachedCourses, getAnyCachedTCCourses } from '../services/puDataCache';
import type { PUSession } from '../services/puDirectScraper';
import type { PostLoginContext } from '../data/postLoginTypes';
import { AuthProvider, useAuth } from '../state/auth';
import { SchoolProvider, useSchool } from '../state/school';
import { executeSmartAction } from '../services/aiSmartActions';
import { getRoleGroup, hasPermission } from '../services/permissions';
import { canManageSchoolContent } from '../ui/SchoolManagementGuard';
import { loadMockAuthSession } from '../services/mockAuth';
import { getVerifiedSchoolAiScope, isVerifiedSchoolAiScopeCurrent, revokeVerifiedSchoolAiScope } from '../services/verifiedSchoolAiScope';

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

test('merchant assignments use exact self reads for legacy documents across schools and stores', async () => {
  records.set('users/u1', { role: 'vendor' });
  records.set('schools/pu', { name: '靜宜大學' });
  records.set('schools/nthu', { name: '清華大學' });
  records.set('schools/pu/cafeterias/cafe-a', { name: 'A 餐廳', merchantId: 'brand-a', orderingEnabled: true, pilotStatus: 'live' });
  records.set('schools/pu/cafeterias/cafe-b', { name: 'B 餐廳' });
  records.set('schools/nthu/cafeterias/cafe-c', { name: 'C 餐廳' });
  records.set('schools/pu/cafeterias/cafe-a/operators/u1', { status: 'active', role: 'manager' });
  records.set('schools/pu/cafeterias/cafe-b/operators/u1', { status: 'inactive', role: 'staff' });
  records.set('schools/nthu/cafeterias/cafe-c/operators/u1', { status: 'active', role: 'owner' });
  records.set('schools/pu/cafeterias/cafe-a/operators/another-user', { status: 'active', role: 'owner' });
  mountProvider();
  await signIn();

  expect(auth.profile?.merchantAssignmentsError).toBeNull();
  expect(auth.profile?.merchantAssignments).toMatchObject([
    { schoolId: 'pu', cafeteriaId: 'cafe-a', merchantId: 'brand-a', operatorRole: 'manager', status: 'active', orderingEnabled: true, pilotStatus: 'live' },
    { schoolId: 'nthu', cafeteriaId: 'cafe-c', operatorRole: 'owner', status: 'active' },
    { schoolId: 'pu', cafeteriaId: 'cafe-b', operatorRole: 'staff', status: 'inactive' },
  ]);
  expect(auth.profile?.schoolId).toBe('pu');
  expect(jest.mocked(getDocs).mock.calls.map(([ref]) => (ref as CollectionReference).path).sort()).toEqual([
    'schools', 'schools/nthu/cafeterias', 'schools/pu/cafeterias',
  ]);
  expect(jest.mocked(getDoc).mock.calls.map(([ref]) => ref.path).filter((path) => path.includes('/operators/')).sort()).toEqual([
    'schools/nthu/cafeterias/cafe-c/operators/u1',
    'schools/pu/cafeterias/cafe-a/operators/u1',
    'schools/pu/cafeterias/cafe-b/operators/u1',
  ]);
});

test('a successfully read missing self assignment remains distinct from a loading failure', async () => {
  records.set('schools/pu', {});
  records.set('schools/pu/cafeterias/cafe', { name: '餐廳' });
  records.set('schools/pu/cafeterias/cafe/operators/another-user', { status: 'active' });
  mountProvider();
  await signIn();
  expect(auth.profile).toMatchObject({ merchantAssignments: [], merchantAssignmentsError: null });
});

test.each(['schools', 'schools/pu/cafeterias', 'schools/pu/cafeterias/cafe/operators/u1'])(
  'a failed merchant read at %s exposes a retryable error and recovers on refresh',
  async (failedPath) => {
    records.set('schools/pu', {});
    records.set('schools/pu/cafeterias/cafe', { name: '餐廳' });
    records.set('schools/pu/cafeterias/cafe/operators/u1', { status: 'active', role: 'staff' });
    jest.mocked(getDocs).mockImplementation(async (ref) => {
      const path = (ref as CollectionReference).path;
      if (path === failedPath) throw new Error('unavailable');
      return collectionSnapshot(path) as never;
    });
    jest.mocked(getDoc).mockImplementation(async (ref) => {
      if (ref.path === failedPath) throw new Error('unavailable');
      return snapshot(records.get(ref.path)) as never;
    });
    mountProvider();
    await signIn();
    expect(auth.profile).toMatchObject({
      uid: 'u1',
      merchantAssignments: [],
      merchantAssignmentsError: '目前無法確認門市指派，請重新載入。',
    });
    jest.mocked(getDocs).mockImplementation(async (ref) => collectionSnapshot((ref as CollectionReference).path) as never);
    jest.mocked(getDoc).mockImplementation(async (ref) => snapshot(records.get(ref.path)) as never);
    await act(async () => auth.refreshProfile());
    expect(auth.profile?.merchantAssignmentsError).toBeNull();
    expect(auth.profile?.merchantAssignments).toMatchObject([{ cafeteriaId: 'cafe', status: 'active' }]);
  },
);

test('school profile is ready before merchant assignment fan-out finishes', async () => {
  records.set('schools/pu', {});
  records.set('schools/pu/cafeterias/cafe', { name: '餐廳' });
  let release!: (value: unknown) => void;
  const pending = new Promise((resolve) => { release = resolve; });
  jest.mocked(getDoc).mockImplementation(async (ref) => {
    if (ref.path === 'schools/pu/cafeterias/cafe/operators/u1') return (await pending) as never;
    return snapshot(records.get(ref.path)) as never;
  });
  mountProvider();
  const user = firebaseUser();
  mockFirebaseAuth.currentUser = user;
  let finished!: Promise<void>;
  await act(async () => {
    finished = mockAuthCallback!(user);
  });
  await waitFor(() => {
    expect(auth.loading).toBe(false);
    expect(auth.profileLoading).toBe(false);
    expect(auth.profile).toMatchObject({ uid: 'u1', schoolId: 'pu', merchantAssignments: [] });
  });
  await act(async () => {
    release(snapshot({ status: 'active', role: 'staff' }));
    await finished;
  });
  expect(auth.profile).toMatchObject({
    uid: 'u1',
    merchantAssignments: [{ cafeteriaId: 'cafe', status: 'active' }],
    merchantAssignmentsError: null,
  });
});

test('late merchant reads cannot restore assignments after an account switch', async () => {
  records.set('schools/pu', {});
  records.set('schools/pu/cafeterias/cafe', { name: '餐廳' });
  records.set('users/u2', { role: 'vendor', primarySchoolId: 'pu' });
  let release!: (value: unknown) => void;
  const pending = new Promise((resolve) => { release = resolve; });
  jest.mocked(getDoc).mockImplementation(async (ref) => {
    if (ref.path === 'schools/pu/cafeterias/cafe/operators/u1') return (await pending) as never;
    return snapshot(records.get(ref.path)) as never;
  });
  mountProvider();
  const firstUser = firebaseUser();
  mockFirebaseAuth.currentUser = firstUser;
  let firstSignIn!: Promise<void>;
  await act(async () => {
    firstSignIn = mockAuthCallback!(firstUser);
  });
  await waitFor(() => expect(getDoc).toHaveBeenCalledWith({ path: 'schools/pu/cafeterias/cafe/operators/u1' }));
  await signIn('u2');
  await act(async () => {
    release(snapshot({ status: 'active', role: 'owner' }));
    await firstSignIn;
  });
  expect(auth.profile).toMatchObject({ uid: 'u2', merchantAssignments: [], merchantAssignmentsError: null });
});

test.each([
  ['admin', 'admin'],
  ['teacher', 'teacher'],
  ['professor', 'teacher'],
  ['principal', 'department_head'],
] as const)(
  'profile identity %s cannot grant school management without an assignment',
  async (role, roleGroup) => {
    records.set('users/u1', { role, primarySchoolId: 'pu' });
    mountProvider();
    await signIn();
    expect(auth).toMatchObject({ isAdmin: false, isEditor: false, loading: false });
    expect(auth.profile).toMatchObject({ role, roleGroup, schoolMembershipRole: null });
  },
);

test.each(['admin', 'teacher', 'professor', 'principal'])(
  'a member assignment cannot be upgraded by a stale %s profile',
  async (role) => {
    records.set('users/u1', { role, primarySchoolId: 'pu' });
    records.set(membershipPath, { role: 'member', status: 'active' });
    mountProvider();
    await signIn();
    expect(auth.isAdmin).toBe(false);
    expect(auth.isEditor).toBe(false);
    expect(auth.profile?.schoolMembershipRole).toBe('member');
  },
);

test.each([
  ['admin', true, true],
  ['editor', false, true],
] as const)(
  'an active school %s assignment enables only its management scope',
  async (role, isAdmin, isEditor) => {
    records.set(membershipPath, { role, status: 'active' });
    mountProvider();
    await signIn();
    expect(auth).toMatchObject({ isAdmin, isEditor });
    expect(auth.profile).toMatchObject({
      role: 'student',
      roleGroup: 'student',
      schoolMembershipRole: role,
    });
  },
);

test('a student announcement editor keeps student tools and gains campus management', async () => {
  records.set(membershipPath, { role: 'editor', status: 'active' });
  mountProvider();
  await signIn();
  const role = auth.profile!.role as Parameters<typeof hasPermission>[0];
  // 學生工具依全域 users.role；校園管理只依本校 membership。
  expect(hasPermission(role, 'courses.view')).toBe(true);
  expect(getRoleGroup(role)).toBe('student');
  expect(canManageSchoolContent(auth)).toBe(true);
  expect(auth.isAdmin).toBe(false);
});

test.each(['inactive', 'pending', undefined])(
  'a membership with status %s cannot grant management',
  async (status) => {
    records.set('users/u1', { role: 'admin', primarySchoolId: 'pu' });
    records.set(membershipPath, { role: 'admin', status });
    records.set(servicePath, { status: 'active', health: true });
    mountProvider();
    await signIn();
    expect(auth).toMatchObject({ isAdmin: false, isEditor: false });
    expect(auth.profile).toMatchObject({ schoolMembershipRole: null, serviceRoles: [] });
  },
);

test('an active assignment in another school does not grant management of the selected school', async () => {
  records.set('users/u1', { role: 'admin', primarySchoolId: 'pu', schoolId: 'other' });
  records.set('schools/other/members/u1', { role: 'admin', status: 'active' });
  mountProvider();
  await signIn();
  expect(auth.profile).toMatchObject({ schoolId: 'pu', schoolMembershipRole: null });
  expect(auth).toMatchObject({ isAdmin: false, isEditor: false });
});

test('a membership with conflicting school provenance cannot grant management', async () => {
  records.set(membershipPath, { role: 'admin', status: 'active', schoolId: 'other' });
  mountProvider();
  await signIn();
  expect(auth).toMatchObject({ isAdmin: false, isEditor: false });
});

test('unreadable membership data cannot fall back to a profile admin role', async () => {
  records.set('users/u1', { role: 'admin', primarySchoolId: 'pu' });
  jest.mocked(getDoc).mockImplementation(async (ref) => {
    if (ref.path === membershipPath) throw new Error('permission-denied');
    return snapshot(records.get(ref.path)) as never;
  });
  mountProvider();
  await signIn();
  expect(auth).toMatchObject({ isAdmin: false, isEditor: false });
  expect(auth.profile?.schoolMembershipRole).toBeNull();
});

test('service assignments use the active boolean-domain schema without granting school management', async () => {
  records.set(membershipPath, { role: 'member', status: 'active' });
  records.set(servicePath, {
    status: 'active',
    packages: true,
    health: true,
    repairs: false,
    orders: 'true',
    roles: ['admin', 'merchant'],
  });
  mountProvider();
  await signIn();
  expect(auth.profile?.serviceRoles).toEqual(['packages', 'health']);
  expect(auth).toMatchObject({ isAdmin: false, isEditor: false });
});

test.each([
  { status: 'inactive', health: true },
  { health: true },
  { status: 'active', schoolId: 'other', health: true },
  { status: 'active', roles: ['health', 'admin'] },
])(
  'inactive, unscoped, or legacy-array service records do not grant domain access: %j',
  async (assignment) => {
    records.set(membershipPath, { role: 'member', status: 'active' });
    records.set(servicePath, assignment);
    mountProvider();
    await signIn();
    expect(auth.profile?.serviceRoles).toEqual([]);
    expect(auth).toMatchObject({ isAdmin: false, isEditor: false });
  },
);

test('refreshing a revoked assignment removes management while preserving teacher identity', async () => {
  records.set('users/u1', { role: 'teacher', primarySchoolId: 'pu' });
  records.set(membershipPath, { role: 'editor', status: 'active' });
  mountProvider();
  await signIn();
  expect(auth.isEditor).toBe(true);
  records.set(membershipPath, { role: 'editor', status: 'inactive' });
  await act(async () => auth.refreshProfile());
  expect(auth).toMatchObject({ isAdmin: false, isEditor: false });
  expect(auth.profile).toMatchObject({
    role: 'teacher',
    roleGroup: 'teacher',
    schoolMembershipRole: null,
  });
});

test('refreshing the same account keeps the school session mounted while it reloads', async () => {
  records.set(membershipPath, { role: 'editor', status: 'active' });
  mountProvider();
  await signIn();
  expect(auth.profileLoading).toBe(false);
  let pending: Promise<void> | undefined;
  act(() => {
    pending = auth.refreshProfile();
  });
  // profileLoading 會讓學校 session 不就緒並卸載整個學校分頁；同一帳號重新讀取時不能觸發。
  expect(auth.profileLoading).toBe(false);
  expect(auth.profile?.uid).toBe('u1');
  expect(auth.isEditor).toBe(true);
  await act(async () => pending);
  expect(auth.isEditor).toBe(true);
});

test('a failed profile refresh clears previously verified management authority', async () => {
  records.set(membershipPath, { role: 'admin', status: 'active' });
  mountProvider();
  await signIn();
  expect(auth.isAdmin).toBe(true);
  jest.mocked(getDoc).mockRejectedValue(new Error('network unavailable'));
  const quiet = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  try {
    await act(async () => auth.refreshProfile());
    expect(auth).toMatchObject({ isAdmin: false, isEditor: false });
    expect(auth.profile).toMatchObject({
      uid: 'u1',
      role: 'student',
      schoolMembershipRole: null,
      serviceRoles: [],
      merchantAssignments: [],
      merchantAssignmentsError: '目前無法確認門市指派，請重新載入。',
    });
  } finally {
    quiet.mockRestore();
  }
});

test('an account switch cannot inherit the previous account management flags while its profile loads', async () => {
  records.set(membershipPath, { role: 'admin', status: 'active' });
  mountProvider();
  await signIn();
  expect(auth.isAdmin).toBe(true);
  let release!: (value: unknown) => void;
  const pendingProfile = new Promise((resolve) => {
    release = resolve;
  });
  jest.mocked(getDoc).mockImplementation(async (ref) => {
    if (ref.path === 'users/u2') return (await pendingProfile) as never;
    return snapshot(records.get(ref.path)) as never;
  });
  const nextUser = firebaseUser('u2');
  mockFirebaseAuth.currentUser = nextUser;
  let pendingSignIn!: Promise<void>;
  await act(async () => {
    pendingSignIn = mockAuthCallback!(nextUser);
    await Promise.resolve();
  });
  expect(auth.user?.uid).toBe('u2');
  expect(auth).toMatchObject({ isAdmin: false, isEditor: false, profileLoading: true });
  await act(async () => {
    release(snapshot({ role: 'admin', primarySchoolId: 'pu' }));
    await pendingSignIn;
  });
  expect(auth.profile?.uid).toBe('u2');
  expect(auth).toMatchObject({ isAdmin: false, isEditor: false });
});

test('the explicit development demo admin receives a mock school assignment without a production fallback', async () => {
  mockHasFirebaseConfig = false;
  jest.mocked(loadMockAuthSession).mockResolvedValue({
    uid: 'demo_admin',
    email: 'demo@example.test',
    schoolId: 'pu',
    displayName: '示範管理員',
    role: 'admin',
  });
  mountProvider();
  await act(async () => undefined);
  expect(auth).toMatchObject({ isAdmin: true, isEditor: true });
  expect(auth.profile?.schoolMembershipRole).toBe('admin');
  expect(getDoc).not.toHaveBeenCalled();
});

test.each(['admin', 'editor'])(
  'a verified school %s assignment follows the browsing scope without changing primary identity',
  async (role) => {
    records.set('users/u1', { role: 'teacher', primarySchoolId: 'pu' });
    records.set(membershipPath, { role, status: 'active' });
    records.set('schools/nthu/members/u1', { role: 'admin', status: 'active' });
    mountProvider();
    await signIn();
    expect(auth.isEditor).toBe(true);
    expect(auth.isAdmin).toBe(role === 'admin');
    expect(auth.profile?.schoolMembershipSchoolId).toBe('pu');

    await act(async () => school.setSelection({ code: 'NTHU', schoolId: 'nthu' }));
    expect(school.selection.schoolId).toBe('nthu');
    expect(auth).toMatchObject({ isAdmin: false, isEditor: false });
    expect(auth.profile).toMatchObject({
      primarySchoolId: 'pu',
      schoolId: 'pu',
      role: 'teacher',
      roleGroup: 'teacher',
      schoolMembershipSchoolId: 'pu',
    });

    await act(async () => school.setSelection({ code: 'ALL', schoolId: null }));
    expect(school.selection.schoolId).toBeNull();
    expect(auth).toMatchObject({ isAdmin: false, isEditor: false });

    await act(async () => school.setSelection({ code: 'PU', schoolId: 'pu' }));
    expect(auth.isEditor).toBe(true);
    expect(auth.isAdmin).toBe(role === 'admin');
    expect(auth.profile?.primarySchoolId).toBe('pu');
  },
);

test('an assignment revoked while browsing another school is not restored when returning', async () => {
  records.set(membershipPath, { role: 'admin', status: 'active' });
  mountProvider();
  await signIn();
  expect(auth.isAdmin).toBe(true);
  await act(async () => school.setSelection({ code: 'NTHU', schoolId: 'nthu' }));
  records.set(membershipPath, { role: 'admin', status: 'inactive' });
  await act(async () => auth.refreshProfile());
  await act(async () => school.setSelection({ code: 'PU', schoolId: 'pu' }));
  expect(auth).toMatchObject({ isAdmin: false, isEditor: false });
  expect(auth.profile?.schoolMembershipSchoolId).toBeNull();
});

test('a standalone AuthProvider has no implicit selected-school management scope', async () => {
  records.set(membershipPath, { role: 'admin', status: 'active' });
  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
  await signIn();
  expect(auth.profile).toMatchObject({
    schoolMembershipRole: 'admin',
    schoolMembershipSchoolId: 'pu',
  });
  expect(auth).toMatchObject({ isAdmin: false, isEditor: false });
});

const taggedContext = (uid: string, schoolId = 'pu') =>
  ({ uid, schoolId, origin: 'verified-school-login' } as PostLoginContext);

test.each([[null, 'pu'], ['nthu', 'pu'], ['nthu', 'nthu'], ['pu', 'nthu']])(
  'selection %s and account school %s cannot read or relabel the PU cache', async (selected, accountSchool) => {
    records.set('users/u1', { role: 'student', primarySchoolId: accountSchool });
    mountProvider(selected);
    await signIn();
    expect(getPostLoginContext).not.toHaveBeenCalled();
    expect(getAnyCachedCourses).not.toHaveBeenCalled();
    expect(getAnyCachedTCCourses).not.toHaveBeenCalled();
    expect(getAnyCachedAnnouncements).not.toHaveBeenCalled();
  },
);

test('only verified PU login contexts for the active Firebase owner are restored; leaving the scope clears memory', async () => {
  const ctx = taggedContext('u1');
  jest.mocked(getPostLoginContext).mockResolvedValue(ctx);
  const view = mountProvider();
  await signIn();
  expect(getInMemoryPostLoginContext()).toBe(ctx);
  const identity = { userId: 'u1', schoolId: 'pu' };
  const scope = getVerifiedSchoolAiScope(identity)!;
  expect(scope?.context).toBe(ctx);
  expect(await executeSmartAction('query_assignments', identity)).toMatchObject({ success: true });
  expect(getAnyCachedCourses).not.toHaveBeenCalled();
  await act(async () => school.setSelection({ schoolId: 'nthu' }));
  expect(getInMemoryPostLoginContext()).toBeNull();
  expect(getVerifiedSchoolAiScope(identity)).toBeNull();
  expect(isVerifiedSchoolAiScopeCurrent(scope)).toBe(false);
  expect(await executeSmartAction('query_assignments', identity)).toMatchObject({ success: false, title: '學校資料尚未就緒' });
  view.unmount();
});

test.each([taggedContext('old-account'), taggedContext('u1', 'nthu'), taggedContext('u1', 'tw-pu'), { uid: 'u1', schoolId: 'pu' }])(
  'unauthorized or pre-migration cached payloads do not become active context', async (ctx) => {
    jest.mocked(getPostLoginContext).mockResolvedValue(ctx as PostLoginContext);
    mountProvider();
    await signIn();
    expect(getPostLoginContext).toHaveBeenCalled();
    expect(getInMemoryPostLoginContext()).toBeNull();
    expect(getVerifiedSchoolAiScope({ userId: 'u1', schoolId: 'pu' })).toBeNull();
  },
);

test.each(['campus', 'account', 'unmount'])('a read completing after a change to %s never publishes', async (change) => {
  let resolve!: (ctx: PostLoginContext) => void;
  jest.mocked(getPostLoginContext).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
  const view = mountProvider();
  await signIn();
  if (change === 'campus') {
    await act(async () => school.setSelection({ schoolId: 'nthu' }));
    await act(async () => school.setSelection({ schoolId: 'pu' }));
  } else if (change === 'account') {
    await signIn('u2');
  } else {
    view.unmount();
  }
  await act(async () => resolve(taggedContext('u1')));
  expect(getInMemoryPostLoginContext()).toBeNull();
});

test('an expired restored login cannot bind AI scope', async () => {
  let resolve!: (ctx: PostLoginContext) => void;
  jest.mocked(getPostLoginContext).mockImplementation(() => new Promise((done) => { resolve = done; }));
  mountProvider();
  await signIn();
  await act(async () => mockTokenCallback(mockFirebaseAuth.currentUser, new Error('TOKEN_REFRESH_EXHAUSTED')));
  await act(async () => resolve(taggedContext('u1')));
  expect(auth.tokenExpired).toBe(true);
  expect(getInMemoryPostLoginContext()).toBeNull();
  expect(getVerifiedSchoolAiScope({ userId: 'u1', schoolId: 'pu' })).toBeNull();
});

test.each(['signout', 'account', 'expired'])(
  'a restored AI scope becomes unusable after %s', async (change) => {
    jest.mocked(getPostLoginContext).mockResolvedValue(taggedContext('u1'));
    mountProvider();
    await signIn();
    const identity = { userId: 'u1', schoolId: 'pu' };
    const scope = getVerifiedSchoolAiScope(identity)!;
    expect(scope).not.toBeNull();
    if (change === 'account') {
      await signIn('u2');
    } else if (change === 'expired') {
      await act(async () => mockTokenCallback(mockFirebaseAuth.currentUser, new Error('TOKEN_REFRESH_EXHAUSTED')));
    } else {
      mockFirebaseAuth.currentUser = null;
      await act(async () => mockAuthCallback!(null));
    }
    expect(getVerifiedSchoolAiScope(identity)).toBeNull();
    expect(isVerifiedSchoolAiScopeCurrent(scope)).toBe(false);
  },
);


test.each([
  ['no session', null],
  ['localMock', { localMock: true }],
  ['expired', { expiresAt: 0 }],
  ['expires now', { expiresAt: Date.now() }],
  ['unknown expiry', { expiresAt: undefined }],
  ['different uid', { backendOwnerUid: 'u2' }],
  ['missing verified owner', { backendOwnerUid: undefined }],
  ['different school', { schoolId: 'nthu' }],
  ['school alias mismatch', { schoolId: 'tw-pu' }],
] as const)('restoration with %s cannot bind AI scope or expose campus caches', async (_label, patch) => {
  mockPUSession = patch === null ? null : { ...mockPUSession!, ...patch };
  jest.mocked(getPostLoginContext).mockResolvedValue(taggedContext('u1'));
  mountProvider();
  await signIn();
  expect(getInMemoryPostLoginContext()).toBeNull();
  const identity = { userId: 'u1', schoolId: 'pu' };
  expect(getVerifiedSchoolAiScope(identity)).toBeNull();
  expect(await executeSmartAction('query_assignments', identity)).toMatchObject({ success: false });
  expect(getAnyCachedCourses).not.toHaveBeenCalled();
});

test('a valid restored session expires during use and loses AI access', async () => {
  jest.mocked(getPostLoginContext).mockResolvedValue(taggedContext('u1'));
  mountProvider();
  await signIn();
  const identity = { userId: 'u1', schoolId: 'pu' };
  expect(getVerifiedSchoolAiScope(identity)).not.toBeNull();
  mockPUSession!.expiresAt = Date.now() - 1;
  expect(getVerifiedSchoolAiScope(identity)).toBeNull();
  expect(await executeSmartAction('query_assignments', identity)).toMatchObject({ success: false });
});
