import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { doc, onSnapshot } from 'firebase/firestore';
import type { MerchantAssignment } from '../data/types';

// 店家工作台的門市指派：讀取空窗不顯示「沒有門市」，停用或移除即時停止操作。
type Snapshot = { exists: () => boolean; data: () => Record<string, unknown> };
type Listener = { next: (snapshot: Snapshot) => void; error: (error: Error) => void };
const listeners = new Map<string, Listener>();
const mockRefreshProfile = jest.fn(async () => undefined);
let mockAuth: {
  user: { uid: string };
  profile: {
    uid: string;
    role: string;
    merchantAssignments: Array<Partial<MerchantAssignment>>;
    merchantAssignmentsError?: string | null;
    merchantAssignmentsLoading?: boolean;
  };
  loading?: boolean;
  profileLoading?: boolean;
  error?: string | null;
  refreshProfile: typeof mockRefreshProfile;
};
jest.mock('../state/auth', () => ({ useAuth: () => mockAuth }));
jest.mock('../firebase', () => ({ getDb: () => ({}), isFirebaseMockMode: () => false }));
jest.mock('../hooks/useMerchantOrders', () => ({
  useMerchantOrders: jest.fn(() => ({ loading: false, error: null, orders: [] })),
}));
let mockHubProps: {
  assignments?: MerchantAssignment[];
  initialCafeteriaId?: string | null;
  onAssignmentChange?: (id: string | null) => void;
} | null = null;
jest.mock('../screens/MerchantHubScreen', () => ({
  MerchantHubScreen: (props: NonNullable<typeof mockHubProps>) => {
    mockHubProps = props;
    return null;
  },
}));
jest.mock('../services/demoSession', () => ({
  shouldBlockForNoLogin: () => false,
  isDemoUid: (uid: string | null | undefined) => typeof uid === 'string' && uid.startsWith('demo_'),
}));
jest.mock('../services/shopCatalog', () => ({
  createShopPost: jest.fn(),
  deleteShopMenuItem: jest.fn(),
  loadShopMenu: jest.fn(async () => []),
  loadShopStorefront: jest.fn(async () => ({})),
  saveShopMenuItem: jest.fn(),
  saveShopStorefront: jest.fn(),
}));
jest.mock('../ui/navigationTheme', () => ({ useTabBarContentBottomPadding: () => 80 }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

import ShopDockScreen from '../screens/ShopDockScreen';

const cafe = (cafeteriaId: string, cafeteriaName: string) => ({
  status: 'active' as const,
  schoolId: 'pu',
  cafeteriaId,
  cafeteriaName,
});
const operatorPath = (cafeteriaId: string, uid = 'shop-a') =>
  `schools/pu/cafeterias/${cafeteriaId}/operators/${uid}`;
const snapshot = (data: Record<string, unknown> | null): Snapshot => ({
  exists: () => data !== null,
  data: () => data ?? {},
});

beforeEach(() => {
  jest.clearAllMocks();
  listeners.clear();
  mockHubProps = null;
  jest.mocked(doc).mockImplementation(((_db: unknown, ...path: string[]) => path.join('/')) as never);
  jest.mocked(onSnapshot).mockImplementation(((
    ref: string,
    next: Listener['next'],
    error: Listener['error'],
  ) => {
    listeners.set(ref, { next, error });
    return () => listeners.delete(ref);
  }) as never);
  mockAuth = {
    user: { uid: 'shop-a' },
    profile: {
      uid: 'shop-a',
      role: 'student',
      merchantAssignments: [cafe('cafe-a', '第一餐廳')],
      merchantAssignmentsLoading: false,
    },
    refreshProfile: mockRefreshProfile,
  };
});

test('the gap before assignments arrive is shown as checking, never as an unassigned account', () => {
  mockAuth.profile = { ...mockAuth.profile, merchantAssignments: [], merchantAssignmentsLoading: true };
  const view = render(<ShopDockScreen />);
  expect(view.getByText('正在確認門市指派…')).toBeTruthy();
  expect(view.queryByText('這個帳號尚未獲指派門市')).toBeNull();
  expect(view.queryByText('菜單')).toBeNull();
  expect(mockHubProps).toBeNull();
  mockAuth.profile = { ...mockAuth.profile, merchantAssignments: [cafe('cafe-a', '第一餐廳')], merchantAssignmentsLoading: false };
  view.rerender(<ShopDockScreen />);
  expect(view.queryByText('正在確認門市指派…')).toBeNull();
  expect(mockHubProps?.assignments?.map((item) => item.cafeteriaId)).toEqual(['cafe-a']);
});

test('a reload of the same account keeps showing the verified store instead of an empty state', () => {
  mockAuth.profile = { ...mockAuth.profile, merchantAssignmentsLoading: true };
  const view = render(<ShopDockScreen />);
  expect(view.queryByText('這個帳號尚未獲指派門市')).toBeNull();
  expect(mockHubProps?.assignments?.map((item) => item.cafeteriaId)).toEqual(['cafe-a']);
});

test.each([
  ['removed', null],
  ['made inactive', { status: 'inactive', role: 'staff' }],
])('an assignment %s while the screen is open stops its actions and rereads the profile', (_case, data) => {
  const view = render(<ShopDockScreen />);
  expect(view.getByText('菜單')).toBeTruthy();
  act(() => listeners.get(operatorPath('cafe-a'))!.next(snapshot(data)));
  expect(view.getByText('「第一餐廳」的門市指派已停用或移除，這間門市的操作已停止。')).toBeTruthy();
  expect(view.queryByText('菜單')).toBeNull();
  expect(mockRefreshProfile).toHaveBeenCalledTimes(1);
});

test('revoking the current store moves work to the remaining store', () => {
  mockAuth.profile = {
    ...mockAuth.profile,
    merchantAssignments: [cafe('cafe-a', '第一餐廳'), cafe('cafe-b', '第二餐廳')],
  };
  const view = render(<ShopDockScreen />);
  act(() => mockHubProps!.onAssignmentChange?.('cafe-b'));
  act(() => listeners.get(operatorPath('cafe-b'))!.next(snapshot(null)));
  expect(mockHubProps?.assignments?.map((item) => item.cafeteriaId)).toEqual(['cafe-a']);
  expect(mockHubProps?.initialCafeteriaId).toBe('cafe-a');
  expect(view.getByText('「第二餐廳」的門市指派已停用或移除，這間門市的操作已停止。')).toBeTruthy();
});

test('an active operator document keeps the store available', () => {
  const view = render(<ShopDockScreen />);
  act(() => listeners.get(operatorPath('cafe-a'))!.next(snapshot({ status: 'active', role: 'staff' })));
  expect(view.getByText('菜單')).toBeTruthy();
  expect(mockRefreshProfile).not.toHaveBeenCalled();
});

test('a listener that cannot confirm the assignment stops actions and offers a reload', () => {
  const view = render(<ShopDockScreen />);
  act(() => listeners.get(operatorPath('cafe-a'))!.error(new Error('permission-denied')));
  expect(view.getByText('目前無法確認門市指派是否仍有效，請重新載入。')).toBeTruthy();
  expect(view.queryByText('菜單')).toBeNull();
  fireEvent.press(view.getByText('重新載入門市指派'));
  expect(mockRefreshProfile).toHaveBeenCalledTimes(1);
});

test('local demo assignments are not checked against Firestore operator documents', () => {
  mockAuth.profile = { ...mockAuth.profile, merchantAssignmentsLoading: undefined };
  const view = render(<ShopDockScreen />);
  expect(view.getByText('菜單')).toBeTruthy();
  expect(onSnapshot).not.toHaveBeenCalled();
});
