import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CounterMerchantDesk } from './CounterMerchantDesk';

const state = vi.hoisted(() => ({
  session: { context: 'c'.repeat(43) } as null | { context: string },
  request: vi.fn(),
}));
vi.mock('@/features/nuni/Session', () => ({
  useNuniSession: () => ({ session: state.session, loading: false, error: '', pendingLogout: false }),
  browserRequest: (...args: unknown[]) => state.request(...args),
}));
vi.mock('@/features/admin/api', () => ({ managementRequest: vi.fn() }));

const store = { tenantId: 'pu', locationId: 'pu-yami', name: 'YAMI快餐', accepting: false };
const order = (state: string) => ({
  id: '00000000-0000-4000-8000-0000000000aa', tenantId: 'pu', locationId: 'pu-yami', storeName: 'YAMI快餐',
  items: [{ id: 'item-1', name: '雞腿飯', price: 90, quantity: 1 }], total: 90, note: '少飯', state,
  pickupNumber: 3, createdAt: '2026-12-12T03:00:00Z', updatedAt: '2026-12-12T03:00:00Z',
});

beforeEach(() => {
  state.session = { context: 'c'.repeat(43) };
  let accepting = false;
  let current = 'placed';
  state.request.mockReset();
  state.request.mockImplementation(async (path: string, _context: string, input?: Record<string, unknown>) => {
    if (path === 'food-counter/merchant') return { stores: [store] };
    if (path === 'food-counter/merchant/pu/pu-yami') return { store: { ...store, accepting }, items: [], orders: [order(current)] };
    if (path === 'food-counter/merchant/pu/pu-yami/accepting') {
      accepting = input?.accepting === true;
      return { store: { ...store, accepting } };
    }
    const action = /^food-counter\/merchant\/orders\/[^/]+\/(.+)$/.exec(path)?.[1];
    if (action) {
      current = { accept: 'accepted', ready: 'ready', 'picked-up': 'picked_up' }[action] ?? current;
      return { order: order(current) };
    }
    throw new Error(`unexpected ${path}`);
  });
});
afterEach(cleanup);

it('lets staff start accepting and move an order through to pickup', async () => {
  render(<CounterMerchantDesk />);
  fireEvent.click(await screen.findByRole('button', { name: '開始接單' }));
  expect(await screen.findByRole('button', { name: '暫停接單' })).toBeTruthy();
  expect(state.request).toHaveBeenCalledWith('food-counter/merchant/pu/pu-yami/accepting', 'c'.repeat(43), { accepting: true });
  expect(screen.getByText('備註：少飯')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '接單' }));
  fireEvent.click(await screen.findByRole('button', { name: '做好了，通知取餐' }));
  fireEvent.click(await screen.findByRole('button', { name: '已收款取餐' }));
  await waitFor(() => expect(screen.getByText('今天已完成 1 張')).toBeTruthy());
});

it('tells accounts that are not staff anywhere instead of showing a desk', async () => {
  state.request.mockImplementation(async () => ({ stores: [] }));
  render(<CounterMerchantDesk />);
  expect(await screen.findByText('這個帳號還不是任何店家的店員。')).toBeTruthy();
});
