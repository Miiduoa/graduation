import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { CounterOrderPanel } from './CounterOrderPanel';

const state = vi.hoisted(() => ({
  auth: null as null | { session: { context: string } | null; pendingLogout: boolean },
  verified: true,
  request: vi.fn(),
}));
vi.mock('@/features/nuni/Session', () => ({
  useOptionalNuniSession: () => state.auth,
  browserRequest: (...args: unknown[]) => state.request(...args),
}));
vi.mock('@/features/admin/api', () => ({ managementRequest: vi.fn() }));

const menu = [
  { id: 'item-1', category: '飯類', name: '雞腿飯', description: '', price: 90, available: true },
  { id: 'item-2', category: '飯類', name: '排骨飯', description: '', price: 85, available: false },
];
const order = {
  id: '00000000-0000-4000-8000-0000000000aa', tenantId: 'pu', locationId: 'pu-yami', storeName: 'YAMI快餐',
  items: [{ id: 'item-1', name: '雞腿飯', price: 90, quantity: 2 }], total: 180, note: '', state: 'placed',
  pickupNumber: 7, createdAt: '2026-12-12T03:00:00Z', updatedAt: '2026-12-12T03:00:00Z',
};

function serve(accepting: boolean) {
  state.request.mockImplementation(async (path: string, _context?: string, input?: unknown) => {
    if (path === 'food-counter/stores/pu/pu-yami')
      return {
        store: {
          tenantId: 'pu', locationId: 'pu-yami', name: 'YAMI快餐', accepting,
          estimatedPickupMinutes: accepting ? 10 : null,
        },
        items: menu,
      };
    if (path === 'food-counter/eligibility') return { verified: state.verified };
    if (path === 'food-counter/orders' && input) return { order };
    if (path === 'food-counter/orders') return { orders: [] };
    throw new Error(`unexpected ${path}`);
  });
}

beforeEach(() => {
  state.auth = { session: { context: 'c'.repeat(43) }, pendingLogout: false };
  state.verified = true;
  state.request.mockReset();
});
afterEach(cleanup);

it('shows the menu without ordering controls when the store is not accepting orders', async () => {
  serve(false);
  render(<CounterOrderPanel tenantId="pu" locationId="pu-yami" returnPath="/cafeteria/pu-yami" />);
  expect(await screen.findByText('目前未接單')).toBeTruthy();
  expect(screen.getByText('雞腿飯')).toBeTruthy();
  expect(screen.getByText('售完')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '增加 雞腿飯' })).toBeNull();
});

it('asks guests to sign in while the store is accepting', async () => {
  serve(true);
  state.auth = { session: null, pendingLogout: false };
  render(<CounterOrderPanel tenantId="pu" locationId="pu-yami" returnPath="/cafeteria/pu-yami" />);
  const link = await screen.findByRole('link', { name: '登入後點餐' });
  expect(link.getAttribute('href')).toContain('/login');
  expect(screen.queryByRole('button', { name: '增加 雞腿飯' })).toBeNull();
});

it('tells signed-in users without a verified campus identity instead of offering submit', async () => {
  serve(true);
  state.verified = false;
  render(<CounterOrderPanel tenantId="pu" locationId="pu-yami" returnPath="/cafeteria/pu-yami" />);
  expect(await screen.findByText('請先確認這所學校的校園身分再點餐。')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '增加 雞腿飯' })).toBeNull();
  expect(screen.queryByRole('button', { name: '送出訂單・取餐時現金付款' })).toBeNull();
  expect(screen.queryByRole('link', { name: '登入後點餐' })).toBeNull();
});

it('places a pay-at-counter order with only item IDs and quantities, then shows the pickup number', async () => {
  serve(true);
  render(<CounterOrderPanel tenantId="pu" locationId="pu-yami" returnPath="/cafeteria/pu-yami" />);
  const add = await screen.findByRole('button', { name: '增加 雞腿飯' });
  fireEvent.click(add);
  fireEvent.click(add);
  expect(screen.queryByRole('button', { name: '增加 排骨飯' })).toBeNull();
  expect(screen.getByText('NT$180')).toBeTruthy();
  expect(screen.getByText('約 10 分鐘')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '送出訂單・取餐時現金付款' }));
  await waitFor(() => expect(screen.getByText('#7')).toBeTruthy());
  const call = state.request.mock.calls.find(([path, , input]) => path === 'food-counter/orders' && input);
  expect(call?.[2]).toMatchObject({ tenantId: 'pu', locationId: 'pu-yami', items: [{ id: 'item-1', quantity: 2 }], note: '' });
  expect(call?.[2]).not.toHaveProperty('total');
  expect(call?.[2]).not.toHaveProperty('paymentMethod');
  expect(screen.getByText('等店家接單')).toBeTruthy();
  expect(screen.getAllByText('取餐時現金付款').length).toBeGreaterThan(0);
});

it('renders nothing for stores without counter ordering', async () => {
  state.request.mockResolvedValue({ store: null, items: [] });
  const onLoaded = vi.fn();
  const { container } = render(
    <CounterOrderPanel tenantId="pu" locationId="pu-x" returnPath="/cafeteria/pu-x" onLoaded={onLoaded} />,
  );
  await waitFor(() => expect(onLoaded).toHaveBeenCalledWith(null));
  expect(container.textContent).toBe('');
});
