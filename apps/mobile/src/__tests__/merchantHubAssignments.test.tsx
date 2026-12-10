import React from 'react';
import { act, render } from '@testing-library/react-native';
import { doc, onSnapshot } from 'firebase/firestore';
import type { MerchantAssignment } from '../data/types';

// 商家接單畫面：門市指派確認前不是「沒有商家權限」；停用或移除的門市立即不能操作。
type Snapshot = { exists: () => boolean; data: () => Record<string, unknown> };
const listeners = new Map<string, (snapshot: Snapshot) => void>();
const mockWatch = jest.fn();
const mockRefreshProfile = jest.fn(async () => undefined);
let mockAuth: {
  user: { uid: string };
  profile: {
    uid: string;
    role: string;
    merchantAssignments: MerchantAssignment[];
    merchantAssignmentsLoading?: boolean;
  };
  refreshProfile: typeof mockRefreshProfile;
};
jest.mock('../state/auth', () => ({ useAuth: () => mockAuth }));
jest.mock('../firebase', () => ({ getDb: () => ({}), isFirebaseMockMode: () => false }));
jest.mock('../services/merchant', () => ({
  watchMerchantOrders: (input: { cafeteriaId: string }, onOrders: (orders: unknown[]) => void) => {
    mockWatch(input.cafeteriaId);
    onOrders([]);
    return () => undefined;
  },
  giveMerchantQueueNumber: jest.fn(),
  updateMerchantOrderStatus: jest.fn(),
}));
jest.mock('../services/demoSession', () => ({
  shouldBlockForNoLogin: () => false,
  isDemoUid: () => false,
}));
jest.mock('../services/demoMerchantOrders', () => ({
  listDemoMerchantOrders: () => [],
  updateDemoOrderStatus: jest.fn(),
  subscribeDemoOrders: () => () => undefined,
}));
jest.mock('../services/demoStore', () => ({ updateOrderStatus: jest.fn() }));
jest.mock('../services/companionEngine', () => ({ recordCompanionFeatureSignal: jest.fn() }));
jest.mock('@expo/vector-icons', () => ({ Ionicons: () => null }));

import { MerchantHubScreen } from '../screens/MerchantHubScreen';

const cafe = (cafeteriaId: string, cafeteriaName: string): MerchantAssignment =>
  ({
    status: 'active',
    schoolId: 'pu',
    schoolName: '靜宜大學',
    cafeteriaId,
    cafeteriaName,
    orderingEnabled: true,
  }) as MerchantAssignment;
const both = [cafe('cafe-a', '第一餐廳'), cafe('cafe-b', '第二餐廳')];

beforeEach(() => {
  jest.clearAllMocks();
  listeners.clear();
  jest.mocked(doc).mockImplementation(((_db: unknown, ...path: string[]) => path.join('/')) as never);
  jest.mocked(onSnapshot).mockImplementation(((ref: string, next: (snapshot: Snapshot) => void) => {
    listeners.set(ref, next);
    return () => listeners.delete(ref);
  }) as never);
  mockAuth = {
    user: { uid: 'shop-a' },
    profile: { uid: 'shop-a', role: 'student', merchantAssignments: both, merchantAssignmentsLoading: false },
    refreshProfile: mockRefreshProfile,
  };
});

test('assignments that are still loading are not reported as missing merchant access', () => {
  mockAuth.profile = { ...mockAuth.profile, merchantAssignments: [], merchantAssignmentsLoading: true };
  const view = render(<MerchantHubScreen view="pending" />);
  expect(view.getByText('正在確認門市指派…')).toBeTruthy();
  expect(view.queryByText('您目前沒有商家權限')).toBeNull();
  expect(mockWatch).not.toHaveBeenCalled();
});

test('the current store chosen outside survives assignments that arrive after checking', () => {
  mockAuth.profile = { ...mockAuth.profile, merchantAssignments: [], merchantAssignmentsLoading: true };
  const onAssignmentChange = jest.fn();
  const view = render(
    <MerchantHubScreen view="pending" initialCafeteriaId="cafe-b" onAssignmentChange={onAssignmentChange} />,
  );
  mockAuth.profile = { ...mockAuth.profile, merchantAssignments: both, merchantAssignmentsLoading: false };
  view.rerender(
    <MerchantHubScreen view="pending" initialCafeteriaId="cafe-b" onAssignmentChange={onAssignmentChange} />,
  );
  expect(view.getAllByText('第二餐廳').length).toBeGreaterThan(0);
  expect(onAssignmentChange).toHaveBeenLastCalledWith('cafe-b');
  expect(mockWatch).toHaveBeenLastCalledWith('cafe-b');
  expect(mockWatch).not.toHaveBeenCalledWith('cafe-a');
});

test('a store whose assignment is removed stops showing orders and switches to a remaining store', () => {
  const onAssignmentChange = jest.fn();
  const view = render(
    <MerchantHubScreen view="pending" initialCafeteriaId="cafe-b" onAssignmentChange={onAssignmentChange} />,
  );
  expect(onAssignmentChange).toHaveBeenLastCalledWith('cafe-b');
  act(() =>
    listeners.get('schools/pu/cafeterias/cafe-b/operators/shop-a')!({
      exists: () => false,
      data: () => ({}),
    }),
  );
  expect(onAssignmentChange).toHaveBeenLastCalledWith('cafe-a');
  expect(view.queryByText('第二餐廳')).toBeNull();
  expect(mockWatch).toHaveBeenLastCalledWith('cafe-a');
  expect(mockRefreshProfile).toHaveBeenCalledTimes(1);
});

test('inside the store workspace it follows the verified list instead of watching again', () => {
  const view = render(
    <MerchantHubScreen view="pending" assignments={[cafe('cafe-a', '第一餐廳')]} initialCafeteriaId="cafe-a" />,
  );
  expect(view.getAllByText('第一餐廳').length).toBeGreaterThan(0);
  expect(onSnapshot).not.toHaveBeenCalled();
  view.rerender(<MerchantHubScreen view="pending" assignments={[]} initialCafeteriaId={null} />);
  expect(view.getByText('您目前沒有商家權限')).toBeTruthy();
  expect(view.queryByText('第一餐廳')).toBeNull();
});
