import React from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react-native';
import { HeaderDrawerHost, headerDrawer } from '../components/HeaderDrawer';
import { rootNavigateMeScreen } from '../app/rootNavigation';

// 抽屜的店家列：學校 merchantAssignments 與 nuni 平台門市／申請各自有入口，導到各自的畫面。
let mockAuth: {
  user: { uid: string; email: string };
  profile: Record<string, unknown>;
  signOut: jest.Mock;
};
const mockRequest = jest.fn();
let mockNuni: Record<string, unknown> | null;
jest.mock('../state/auth', () => ({ useAuth: () => mockAuth }));
jest.mock('../state/nuniSession', () => ({ useOptionalNuniSession: () => mockNuni }));
jest.mock('../state/notifications', () => ({ useNotifications: () => ({ unreadCount: 0 }) }));
jest.mock('../hooks/useReducedMotion', () => ({ useReducedMotion: () => true }));
jest.mock('../hooks/usePermissions', () => ({
  usePermissions: () => ({
    displayName: '學生',
    badgeColor: '#333333',
    can: () => true,
    isStudent: true,
    isTeacher: false,
    isStaff: false,
    isDepartmentHead: false,
    isAdmin: false,
  }),
}));
jest.mock('../app/rootNavigation', () => ({
  rootNavigate: jest.fn(),
  rootNavigateNested: jest.fn(),
  rootNavigateMeScreen: jest.fn(),
  rootNavigateCampusCommunity: jest.fn(),
}));
jest.mock('../ui/AppActionIcon', () => ({ AppActionIcon: () => null }));
jest.mock('../ui/BrandFluxImageHeader', () => ({
  BrandFluxImageHeader: ({ children }: { children: React.ReactNode }) => children,
}));

const store = {
  tenantId: 'school-one',
  tenantName: '第一學校',
  merchantName: '餐坊',
  locationId: 'loc-1',
  locationName: '第一門市',
  campusName: '主校區',
  merchantStatus: 'active',
  locationStatus: 'open',
  publicAccess: true,
  activated: true,
  missingRequirements: [],
  readinessVersion: 3,
};
const application = {
  tenantId: 'school-one',
  applicationId: 'fma-one',
  brandName: '餐坊',
  locationName: '第一門市',
  state: 'submitted',
  reviewerNote: '',
  submittedAt: '2026-10-09T00:00:00Z',
};
function platform({
  workspaces = [] as object[],
  applications = [] as object[],
  fail = false,
} = {}) {
  mockRequest.mockImplementation(async (path: string) => {
    if (fail) throw new Error('offline');
    if (path === 'merchant-workspaces') return { workspaces };
    if (path === 'merchant-applications') return { applications };
    throw new Error(`Unexpected path ${path}`);
  });
}

beforeEach(() => {
  jest.clearAllMocks();
  headerDrawer.close();
  mockAuth = {
    user: { uid: 'student-one', email: 'student@example.test' },
    profile: { role: 'student', schoolId: 'pu', displayName: '測試同學', postLoginRoles: ['student'] },
    signOut: jest.fn(),
  };
  mockNuni = {
    session: { platformAccountId: 'pa-a', context: 'context-a', isPlatformOperator: false },
    loading: false,
    error: '',
    pendingLogout: false,
    request: mockRequest,
    isSessionCurrent: () => true,
  };
  platform();
});

afterEach(() => {
  cleanup();
  headerDrawer.close();
});

function openDrawer() {
  const view = render(<HeaderDrawerHost />);
  act(() => headerDrawer.open());
  return view;
}

test('a platform store without a school assignment opens the platform merchant workspace', async () => {
  platform({ workspaces: [store] });
  const view = openDrawer();
  fireEvent.press(await view.findByRole('button', { name: '平台門市與申請' }));
  expect(rootNavigateMeScreen).toHaveBeenCalledWith('NuniWorkspace', { tab: 'merchant' });
  expect(rootNavigateMeScreen).not.toHaveBeenCalledWith('MerchantHub', undefined);
});

test('a pending platform application is reachable from the drawer', async () => {
  platform({ applications: [application] });
  const view = openDrawer();
  expect(await view.findByText('平台門市與申請')).toBeTruthy();
  expect(view.getByText('我的工作')).toBeTruthy();
  expect(view.queryByText('店家工作台')).toBeNull();
});

test('a school assignment and a platform store each keep their own destination', async () => {
  mockAuth.profile = { ...mockAuth.profile, merchantAssignments: [{ status: 'active' }] };
  platform({ workspaces: [store] });
  const view = openDrawer();
  await view.findByText('平台門市與申請');
  fireEvent.press(view.getByRole('button', { name: '店家工作台' }));
  expect(rootNavigateMeScreen).toHaveBeenCalledWith('MerchantHub', undefined);
});

test('platform records are only read while the drawer is open', () => {
  render(<HeaderDrawerHost />);
  expect(mockRequest).not.toHaveBeenCalled();
});

test('no platform merchant row without a nuni session', () => {
  mockNuni = null;
  const view = openDrawer();
  expect(view.queryByText('平台門市與申請')).toBeNull();
  expect(view.queryByText('我的工作')).toBeNull();
  expect(mockRequest).not.toHaveBeenCalled();
});

test.each([
  ['has no platform stores or applications', {}],
  ['cannot confirm platform records', { fail: true }],
])('no platform merchant row when the account %s', async (_case, setup) => {
  platform(setup);
  const view = openDrawer();
  await waitFor(() => expect(mockRequest).toHaveBeenCalledWith('merchant-workspaces', 'context-a', undefined));
  await act(async () => undefined);
  expect(view.queryByText('平台門市與申請')).toBeNull();
  expect(view.queryByText('我的工作')).toBeNull();
});
