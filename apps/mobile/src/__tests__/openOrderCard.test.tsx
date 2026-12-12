import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';

const mockNavigate = jest.fn();
let mockEmit: (orders: unknown[], fromCache?: boolean) => void = () => undefined;
const mockWatch = jest.fn((_scope: unknown, onChange: (orders: unknown[], fromCache?: boolean) => void) => {
  mockEmit = onChange;
  return () => undefined;
});
jest.mock('../state/auth', () => ({ useAuth: () => ({ user: { uid: 'alice' } }) }));
jest.mock('../state/school', () => ({ useSchool: () => ({ school: { id: 'pu', name: '靜宜大學' } }) }));
jest.mock('../state/theme', () => ({
  useTheme: () => ({ colors: { border: '#ccc', surface: '#fff', text: '#000', muted: '#666' }, radius: { md: 12 } }),
}));
jest.mock('../utils/safeNavigate', () => ({ safeNavigate: (_nav: unknown, route: string) => mockNavigate(route) }));
jest.mock('../features/dining', () => ({ watchMyOrders: (...args: [unknown, (orders: unknown[], fromCache?: boolean) => void]) => mockWatch(...args) }));

import { OpenOrderCard, latestOpenOrder } from '../components/OpenOrderCard';

const base = { shop: '校園餐廳', total: 100, createdAt: '2026-10-13T04:05:00.000Z', items: [{ name: '雞腿飯', quantity: 1 }], cancelledBy: null, cancelReason: null };

beforeEach(() => mockNavigate.mockReset());

test('有還沒取餐的單：首頁顯示取餐號碼，點了開我的訂單', () => {
  const view = render(<OpenOrderCard navigation={{}} />);
  expect(mockWatch.mock.calls.at(-1)?.[0]).toEqual({ userId: 'alice', schoolId: 'pu' });
  act(() => mockEmit([{ ...base, id: 'co_aaaaaa111111', status: 'confirmed', queueNumber: 7 }]));
  expect(view.getByText('有一筆餐點等你領取')).toBeTruthy();
  expect(view.getByText('取餐號碼 7')).toBeTruthy();
  expect(view.getByText('校園餐廳')).toBeTruthy();
  expect(view.queryByText(/看我的訂單|訂單末 6 碼/)).toBeNull();
  fireEvent.press(view.getByText('查看訂單'));
  expect(mockNavigate).toHaveBeenCalledWith('StudentOrders');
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
  expect(view.queryByText(/取餐號碼|號碼還沒拿到|等你領取|尚待店家給號/)).toBeNull();
  expect(latestOpenOrder([])).toBeNull();
});

test('未核實的快取不會顯示為目前的取餐號碼', () => {
  const view = render(<OpenOrderCard />);
  const orders = [{ ...base, id: 'co_ready123456', status: 'ready', queueNumber: 7 }];
  act(() => mockEmit(orders, true));
  expect(view.queryByText('取餐號碼 7')).toBeNull();
  act(() => mockEmit(orders, false));
  expect(view.getByText('取餐號碼 7')).toBeTruthy();
});
