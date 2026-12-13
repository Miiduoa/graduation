import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';

const mockNavigate = jest.fn();
type Snapshot = (orders: unknown[], fromCache?: boolean, pending?: boolean) => void;
let mockEmit: Snapshot = () => undefined;
let mockSchoolId = 'pu';
const mockWatch = jest.fn((_scope: unknown, onChange: Snapshot) => {
  mockEmit = onChange;
  return () => undefined;
});
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: { uid: 'alice' }, profile: { uid: 'alice' } }) }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: mockSchoolId } }) }));
jest.mock('../state/theme', () => ({
  useTheme: () => ({ colors: { border: '#ccc', surface: '#fff', text: '#000', muted: '#666' }, radius: { md: 12 } }),
}));
jest.mock('../utils/safeNavigate', () => ({ safeNavigate: (_nav: unknown, route: string, params: unknown) => mockNavigate(route, params) }));
jest.mock('../features/dining', () => ({ watchMyOrders: (...args: [unknown, Snapshot]) => mockWatch(...args) }));

import { OpenOrderCard, latestOpenOrder } from '../components/OpenOrderCard';

const base = { shop: '校園餐廳', total: 100, createdAt: '2026-10-13T04:05:00.000Z', items: [{ name: '雞腿飯', quantity: 1 }], cancelledBy: null, cancelReason: null };

beforeEach(() => {
  mockNavigate.mockReset();
  mockSchoolId = 'pu';
});

test('有還沒取餐的單：首頁顯示取餐號碼，點了開我的訂單', () => {
  const view = render(<OpenOrderCard navigation={{}} />);
  expect(mockWatch.mock.calls.at(-1)?.[0]).toEqual({ userId: 'alice', schoolId: 'pu' });
  act(() => mockEmit([{ ...base, id: 'co_aaaaaa111111', status: 'confirmed', queueNumber: 7 }]));
  // A queued (not yet ready) order must not be announced as ready for pickup.
  expect(view.getByText('餐廳訂單進度')).toBeTruthy();
  expect(view.queryByText('有一筆餐點等你領取')).toBeNull();
  expect(view.getByText('取餐號碼 7')).toBeTruthy();
  expect(view.getByText('校園餐廳')).toBeTruthy();
  expect(view.getByLabelText('查看訂單，校園餐廳，還沒取餐，取餐號碼 7')).toBeTruthy();
  expect(view.queryByText(/看我的訂單|訂單末 6 碼/)).toBeNull();
  fireEvent.press(view.getByText('查看訂單'));
  expect(mockNavigate).toHaveBeenCalledWith('StudentOrders', { orderId: 'co_aaaaaa111111', schoolId: 'pu' });
});

test('首頁優先顯示已備妥訂單，換校後不接受先前訂閱的回應', () => {
  const view = render(<OpenOrderCard />);
  const previous = mockEmit;
  const orders = [
    { ...base, id: 'newest', status: 'pending', queueNumber: null },
    { ...base, id: 'ready-7', status: 'ready', queueNumber: 7 },
    { ...base, id: 'ready-8', status: 'ready', queueNumber: 8 },
  ];
  act(() => previous(orders, false));
  expect(view.getByText('有一筆餐點等你領取')).toBeTruthy();
  expect(view.getByText('取餐號碼 7')).toBeTruthy();
  expect(view.getByLabelText('查看訂單，校園餐廳，餐點可取餐，取餐號碼 7')).toBeTruthy();
  fireEvent.press(view.getByText('查看訂單'));
  expect(mockNavigate).toHaveBeenCalledWith('StudentOrders', { orderId: 'ready-7', schoolId: 'pu' });
  mockSchoolId = 'ntu';
  view.rerender(<OpenOrderCard />);
  act(() => previous(orders, false));
  expect(view.queryByText('取餐號碼 7')).toBeNull();
});

test('還沒號碼：標題寫訂單尚待店家給號', () => {
  const view = render(<OpenOrderCard />);
  act(() => mockEmit([{ ...base, id: 'co_bbbbbb222222', status: 'pending', queueNumber: null }]));
  expect(view.getByText('訂單尚待店家給號')).toBeTruthy();
  expect(view.queryByText(/取餐號碼 \d/)).toBeNull();
  expect(view.queryByText('狀態：待給號碼')).toBeNull();
});

test('沒有還沒取餐的單（已取餐、已取消）：整張不出現', () => {
  const view = render(<OpenOrderCard />);
  act(() => mockEmit([
    { ...base, id: 'co_c1', status: 'completed', queueNumber: 3 },
    { ...base, id: 'co_c2', status: 'cancelled', queueNumber: null },
  ]));
  expect(view.queryByText(/取餐號碼|號碼還沒拿到|等你領取|尚待店家給號|訂單進度/)).toBeNull();
  expect(latestOpenOrder([])).toBeNull();
});

test('未核實的快取不會顯示為目前的取餐號碼', () => {
  const view = render(<OpenOrderCard />);
  const orders = [{ ...base, id: 'co_ready123456', status: 'ready', queueNumber: 7 }];
  act(() => mockEmit(orders, true));
  expect(view.queryByText('取餐號碼 7')).toBeNull();
  act(() => mockEmit(orders, false));
  expect(view.getByText('取餐號碼 7')).toBeTruthy();
  act(() => mockEmit(orders, false, true));
  expect(view.queryByText('取餐號碼 7')).toBeNull();
});
