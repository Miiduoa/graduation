import React from 'react';
import { act, render } from '@testing-library/react-native';
import { AuthProvider, useAuth } from '../state/auth';
import { signOut } from 'firebase/auth';
import { getInMemoryPostLoginContext } from '../services/postLoginContextHolder';
import { revokeVerifiedSchoolAiScope } from '../services/verifiedSchoolAiScope';

/** Same harness as AuthSignOut.test.tsx; only the "nuni 注意到" cleanup is checked here. */
const mockFirebaseAuth: { currentUser: { uid: string } | null } = { currentUser: { uid: 'u1' } };
const mockBeginReminderCleanup = jest.fn(async () => 0);
const mockEndReminderCleanup = jest.fn();
const mockBeginPlanCleanup = jest.fn(async () => undefined);
const mockEndPlanCleanup = jest.fn();
jest.mock('../firebase', () => ({
  getAuthInstance: () => mockFirebaseAuth,
  hasUsableFirebaseConfig: () => true,
  subscribeToTokenRefresh: () => () => undefined,
}));
jest.mock('firebase/auth', () => ({
  onAuthStateChanged: () => () => undefined,
  signOut: jest.fn(),
}));
jest.mock('../data/postLoginDataRouter', () => ({ getPostLoginContext: jest.fn(async () => null), buildPostLoginContext: jest.fn() }));
jest.mock('../services/campusAssignmentReminders', () => ({
  beginCampusAssignmentReminderSignOutCleanup: () => mockBeginReminderCleanup(),
  endCampusAssignmentReminderSignOutCleanup: () => mockEndReminderCleanup(),
}));
const mockCancelAgentNotifications = jest.fn(async (..._args: unknown[]) => 0);
jest.mock('../services/agentPerception/notificationScheduler', () => ({
  cancelAgentNotifications: (...args: unknown[]) => mockCancelAgentNotifications(...args),
}));
jest.mock('../services/savedCampusPlans', () => ({
  beginSavedCampusPlansSignOutCleanup: () => mockBeginPlanCleanup(),
  endSavedCampusPlansSignOutCleanup: () => mockEndPlanCleanup(),
}));
jest.mock('../data/cachedSource', () => ({ clearAllCache: jest.fn() }));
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
  loadMockAuthSession: async () => null,
}));
jest.mock('../services/scopedStorage', () => ({ clearUserScopedStorage: jest.fn() }));
jest.mock('../data/puDataCache', () => ({ puCacheClearAll: jest.fn() }));
jest.mock('../services/puDataCache', () => ({
  clearPUCache: jest.fn(),
  getAnyCachedAnnouncements: jest.fn(),
  getAnyCachedCourses: jest.fn(),
  getAnyCachedTCCourses: jest.fn(),
}));
jest.mock('../services/postLoginContextHolder', () => ({ getInMemoryPostLoginContext: jest.fn(() => null), setInMemoryPostLoginContext: jest.fn() }));
jest.mock('../services/studentIdAuth', () => ({ clearPUSession: jest.fn() }));
jest.mock('../services/supabaseLmsCache', () => ({
  getAnyCachedTCActivities: jest.fn(async () => null),
  getAnyCachedTCCourses: jest.fn(async () => null),
  getAnyCachedTCTodos: jest.fn(async () => null),
}));
jest.mock('../services/clearOwnedPuCampusSessions', () => ({
  clearOwnedPuCampusSessions: jest.fn().mockResolvedValue(undefined),
}));
jest.mock('../services/tronClassClient', () => ({
  clearTCSession: jest.fn(),
  purgeLegacyTCSensitiveStorage: async () => undefined,
}));
let auth: ReturnType<typeof useAuth>;
function Probe() {
  auth = useAuth();
  return null;
}
beforeEach(() => {
  jest.clearAllMocks();
  revokeVerifiedSchoolAiScope();
  jest.mocked(getInMemoryPostLoginContext).mockReturnValue(null);
  mockBeginReminderCleanup.mockResolvedValue(0);
  mockBeginPlanCleanup.mockResolvedValue(undefined);
  mockFirebaseAuth.currentUser = { uid: 'u1' };
  for (const [module, names] of [
    ['../data/cachedSource', ['clearAllCache']],
    ['../services/offline', ['clearAllOfflineData']],
    ['../services/mockAuth', ['clearMockAuthSession']],
    ['../services/scopedStorage', ['clearUserScopedStorage']],
    ['../data/puDataCache', ['puCacheClearAll']],
    ['../services/puDataCache', ['clearPUCache']],
    ['../services/tronClassClient', ['clearTCSession']],
  ] as const) {
    const exports = require(module);
    names.forEach((name) => exports[name].mockResolvedValue(undefined));
  }
  jest.mocked(signOut).mockImplementation(async () => {
    mockFirebaseAuth.currentUser = null;
  });
});

test('sign-out takes back every "nuni 注意到" alarm on the phone before Firebase changes identity', async () => {
  const order: string[] = [];
  mockCancelAgentNotifications.mockImplementation(async () => {
    order.push('agent');
    return 2;
  });
  jest.mocked(signOut).mockImplementation(async () => {
    order.push('signOut');
    mockFirebaseAuth.currentUser = null;
  });
  render(
    <AuthProvider>
      <Probe />
    </AuthProvider>,
  );
  await act(async () => undefined);
  await act(async () => auth.signOut('u1'));
  // Every owner's alarms (no scope key), and the ones already shown; the ledgers go with scoped
  // storage, cleared at the same time.
  expect(mockCancelAgentNotifications).toHaveBeenCalledWith(null, { ledger: false, presented: true });
  expect(order).toEqual(['agent', 'signOut']);
});
