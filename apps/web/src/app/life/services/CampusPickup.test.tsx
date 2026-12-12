import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CampusPickup } from './CampusPickup';
import type { MyOrder } from '@/lib/myOrders';

const source = vi.hoisted(() => ({
  school: 'pu',
  uid: 'student',
  stop: vi.fn(),
  watch: vi.fn(),
  single: vi.fn(),
}));
vi.mock('@/lib/myOrders', () => ({
  watchMyOrders: (...args: unknown[]) => {
    source.watch(...args);
    return source.stop;
  },
  watchMyOrder: (...args: unknown[]) => {
    source.single(...args);
    return source.stop;
  },
}));
vi.mock('@/components/AuthGuard', () => ({
  useOptionalAuth: () => ({ user: { uid: source.uid } }),
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => ({
    catalogStatus: 'ready',
    selectedSchool: { id: source.school },
  }),
}));
vi.mock('@/features/nuni/Session', () => ({ useOptionalNuniSession: () => null }));

function order(status: string, queueNumber: number | null = null): MyOrder {
  return {
    id: 'meal-1',
    shop: '測試餐廳',
    status,
    queueNumber,
    createdAt: null,
    total: null,
    items: [],
    cancelledBy: null,
    cancelReason: null,
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  source.school = 'pu';
  source.uid = 'student';
});
afterEach(cleanup);

it('links only server-confirmed open orders and withdraws cached or pending snapshots', () => {
  render(<CampusPickup scope="campus=pu" />);
  const [, , receive, fail] = source.watch.mock.calls[0];
  act(() => receive([order('ready', 28)], false, true));
  expect(screen.queryByRole('link')).toBeNull();
  act(() => receive([order('completed'), order('ready', 28)], false, false));
  expect(screen.getByRole('link').getAttribute('href')).toBe(
    '/life/services?pickup=meal-1&campus=pu',
  );
  act(() => receive([order('ready', 28)], true, false));
  expect(screen.queryByRole('link')).toBeNull();
  act(() => receive([order('pending')], false, false));
  expect(screen.getByRole('link').textContent).toContain('訂單尚待店家給號');
  act(() => fail(new Error('offline')));
  expect(screen.queryByRole('link')).toBeNull();
});

it('offers a ready meal before a newer pending one and follows its confirmed completion', () => {
  render(<CampusPickup scope="campus=pu" />);
  const receive = source.watch.mock.calls[0][2];
  const newest = { ...order('pending'), id: 'today' };
  const ready = { ...order('ready', 7), id: 'lunch' };
  const older = { ...order('ready', 8), id: 'breakfast' };
  const malformed = { ...ready, id: '../broken' };
  act(() => receive([malformed, newest, ready, older], false));
  expect(screen.getByRole('link', { name: /等你領取/ }).getAttribute('href')).toContain('pickup=lunch');
  act(() => receive([newest, { ...ready, status: 'completed' }, older], false));
  expect(screen.getByRole('link').getAttribute('href')).toContain('pickup=breakfast');
  act(() => receive([newest, { ...older, status: 'cancelled' }], false));
  expect(screen.getByRole('link', { name: /尚待店家給號/ }).getAttribute('href')).toContain('pickup=today');
});

it('renders the focused order, never projecting a pickup number or readiness from status alone', () => {
  render(<CampusPickup detailId="meal-1" scope="campus=pu" />);
  const [uid, school, id, receive] = source.single.mock.calls[0];
  expect([uid, school, id]).toEqual(['student', 'pu', 'meal-1']);
  act(() => receive(order('pending'), false, false));
  expect(screen.getByText('尚未編號')).toBeTruthy();
  expect(screen.getByText('已送出，等待店家確認')).toBeTruthy();
  act(() => receive(order('preparing', 28), false, false));
  expect(screen.getByRole('heading').textContent).toBe('餐廳訂單進度');
  expect(screen.getByText('28')).toBeTruthy();
  expect(screen.getByRole('link', { name: '查看訂單' }).getAttribute('href')).toBe(
    '/orders?orderId=meal-1&campus=pu',
  );
  act(() => receive(order('cancelled', 28), false, false));
  expect(screen.queryByRole('link')).toBeNull();
});

it('drops the preceding account or school’s listeners and hides their results immediately', () => {
  const view = render(<CampusPickup scope="campus=pu" />);
  const receive = source.watch.mock.calls[0][2];
  act(() => receive([order('ready', 28)], false));
  source.uid = 'another';
  source.school = 'ntu';
  view.rerender(<CampusPickup scope="campus=ntu" />);
  expect(source.stop).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('測試餐廳')).toBeNull();
  act(() => receive([order('ready', 28)], false));
  expect(screen.queryByRole('link')).toBeNull();
  expect(source.watch.mock.lastCall!.slice(0, 2)).toEqual(['another', 'ntu']);
});

it('never reads for a guest or invalid order link', () => {
  source.uid = '';
  const view = render(<CampusPickup scope="campus=pu" />);
  expect(source.watch).not.toHaveBeenCalled();
  source.uid = 'student';
  view.rerender(<CampusPickup detailId="../bad" scope="campus=pu" />);
  expect(source.single).not.toHaveBeenCalled();
});
