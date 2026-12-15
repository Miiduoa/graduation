// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { NuniError } from '@campus/shared/src/nuni';
import { handleNuni } from '@/lib/nuni/api';
import { handlePlatformAdmin } from '@/lib/platform-gateway';
import { createFoodCounterAdminHandler, createFoodCounterHandler } from './routes';
import type { FoodCounterRepository } from './store';


const account = 'pa_11111111-1111-4111-8111-111111111111';
const key = '00000000-0000-4000-8000-000000000001';
const order = {
  id: '00000000-0000-4000-8000-0000000000aa', tenantId: 'pu', locationId: 'pu-yami', storeName: 'YAMI快餐',
  items: [{ id: 'item-1', name: '雞腿飯', price: 90, quantity: 2 }], total: 180, note: '', state: 'placed',
  pickupNumber: 1, createdAt: '2026-12-12T03:00:00Z', updatedAt: '2026-12-12T03:00:00Z',
};
const storeRow = { tenantId: 'pu', locationId: 'pu-yami', name: 'YAMI快餐', accepting: true, estimatedPickupMinutes: 10, maxActiveOrders: 30 };

function fakeStore() {
  return {
    listStores: vi.fn(async () => [storeRow]),
    readStore: vi.fn(async () => storeRow),
    readMenu: vi.fn(async () => []),
    placeOrder: vi.fn(async () => order),
    listAccountOrders: vi.fn(async () => [order]),
    cancelOrder: vi.fn(async () => ({ ...order, state: 'cancelled' })),
    listStaffStores: vi.fn(async () => []),
    isStaff: vi.fn(async () => false),
    listStoreOrders: vi.fn(async () => []),
    setAccepting: vi.fn(),
    setStoreSettings: vi.fn(async () => storeRow),
    restoreOrdering: vi.fn(async () => true),
    restoreOrderAccount: vi.fn(async () => true),
    isAccountPaused: vi.fn(async () => false),
    transition: vi.fn(async () => ({ ...order, state: 'accepted' })),
    saveMenuItem: vi.fn(),
    deleteMenuItem: vi.fn(),
    listAdminStores: vi.fn(async () => []),
    inviteStaff: vi.fn(async () => {}),
    removeStaff: vi.fn(async () => {}),
  };
}

let store: ReturnType<typeof fakeStore>;
let signedIn: ReturnType<typeof vi.fn>;
let handler: ReturnType<typeof createFoodCounterHandler>;

beforeEach(() => {
  vi.stubEnv('FOOD_COUNTER_ENABLED', 'true');
  vi.stubEnv('CAMPUS_BACKEND', 'nuni');
  store = fakeStore();
  signedIn = vi.fn(async () => account);
  handler = createFoodCounterHandler({
    store: () => store as unknown as FoodCounterRepository,
    account: signedIn as never,
    schoolVerified: async () => true,
    clientIp: () => '203.0.113.8',
    now: () => Date.parse('2026-12-12T03:00:00Z'),
  });
});
afterEach(() => {
  vi.unstubAllEnvs();
});

function call(path: string, init: { method?: string; body?: unknown } = {}) {
  const url = new URL(`https://nuni.tw/api/nuni/${path}`);
  const request = new NextRequest(url, {
    method: init.method ?? (init.body !== undefined ? 'POST' : 'GET'),
    headers: init.body !== undefined ? { 'content-type': 'application/json', origin: 'https://nuni.tw' } : {},
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  return handler(request, url.pathname.replace('/api/nuni/', '').split('/'));
}

it('serves store status and menus without signing in', async () => {
  const list = await call('food-counter/stores?schoolId=pu');
  expect(list.status).toBe(200);
  expect(await list.json()).toEqual({ stores: [expect.objectContaining({ locationId: 'pu-yami', accepting: true })] });
  const detail = await call('food-counter/stores/pu/pu-yami');
  expect(await detail.json()).toMatchObject({ store: { name: 'YAMI快餐' }, items: [] });
  expect(signedIn).not.toHaveBeenCalled();
  expect((await call('food-counter/stores?schoolId=PU!')).status).toBe(422);
  expect((await call('food-counter/stores?schoolId=pu&x=1')).status).toBe(400);
});

it('places an order for the signed-in account only, with server-side validation', async () => {
  const response = await call('food-counter/orders', {
    body: { tenantId: 'pu', locationId: 'pu-yami', items: [{ id: 'item-1', quantity: 2 }], note: ' 少飯 ', idempotencyKey: key },
  });
  expect(response.status).toBe(201);
  expect(store.placeOrder).toHaveBeenCalledWith({
    tenantId: 'pu', locationId: 'pu-yami', items: [{ id: 'item-1', quantity: 2 }], note: '少飯', idempotencyKey: key, accountId: account,
  });
});

it('tells signed-in callers whether the campus identity is verified', async () => {
  const ok = await call('food-counter/eligibility?schoolId=pu');
  expect(ok.status).toBe(200);
  expect(await ok.json()).toEqual({ verified: true });
  expect(signedIn).toHaveBeenCalled();
  expect((await call('food-counter/eligibility?schoolId=pu&x=1')).status).toBe(400);
  handler = createFoodCounterHandler({
    store: () => store as unknown as FoodCounterRepository,
    account: signedIn as never,
    schoolVerified: async () => false,
    now: () => Date.parse('2026-12-12T03:00:00Z'),
  });
  const denied = await call('food-counter/eligibility?schoolId=pu');
  expect(denied.status).toBe(200);
  expect(await denied.json()).toEqual({ verified: false });
});

it('rejects orders from accounts without a verified campus identity for that school', async () => {
  handler = createFoodCounterHandler({
    store: () => store as unknown as FoodCounterRepository,
    account: signedIn as never,
    schoolVerified: async () => false,
    now: () => Date.parse('2026-12-12T03:00:00Z'),
  });
  const response = await call('food-counter/orders', {
    body: { tenantId: 'pu', locationId: 'pu-yami', items: [{ id: 'item-1', quantity: 1 }], idempotencyKey: key },
  });
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ error: 'SCHOOL_NOT_VERIFIED' });
  expect(store.placeOrder).not.toHaveBeenCalled();
});

it('does not accept a payment-provider field on cash pickup orders', async () => {
  const response = await call('food-counter/orders', {
    body: {
      tenantId: 'pu', locationId: 'pu-yami', items: [{ id: 'item-1', quantity: 1 }],
      idempotencyKey: key, paymentMethod: 'credit_card',
    },
  });
  expect(response.status).toBe(422);
  expect(store.placeOrder).not.toHaveBeenCalled();
});

it.each([
  ['price from the client', { items: [{ id: 'item-1', quantity: 1, price: 1 }] }],
  ['duplicate items', { items: [{ id: 'item-1', quantity: 1 }, { id: 'item-1', quantity: 1 }] }],
  ['zero quantity', { items: [{ id: 'item-1', quantity: 0 }] }],
  ['fractional quantity', { items: [{ id: 'item-1', quantity: 1.5 }] }],
  ['too many', { items: [{ id: 'item-1', quantity: 21 }] }],
  ['empty cart', { items: [] }],
  ['other account', { accountId: 'pa_22222222-2222-4222-8222-222222222222' }],
  ['bad key', { idempotencyKey: 'food-1' }],
])('rejects %s', async (_label, change) => {
  const response = await call('food-counter/orders', {
    body: { tenantId: 'pu', locationId: 'pu-yami', items: [{ id: 'item-1', quantity: 1 }], idempotencyKey: key, ...change },
  });
  expect(response.status).toBe(422);
  expect(store.placeOrder).not.toHaveBeenCalled();
});

it('requires sign-in for orders and the merchant desk', async () => {
  signedIn.mockRejectedValue(new NuniError(401, 'SIGN_IN_REQUIRED'));
  expect((await call('food-counter/orders')).status).toBe(401);
  expect((await call('food-counter/merchant')).status).toBe(401);
});

it('hides a store desk from accounts that are not its staff', async () => {
  const response = await call('food-counter/merchant/pu/pu-yami');
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: 'STORE_NOT_FOUND' });
  expect(store.listStoreOrders).not.toHaveBeenCalled();
});

it('passes staff actions through with the session account', async () => {
  const response = await call(`food-counter/merchant/orders/${order.id}/accept`, { body: {} });
  expect(response.status).toBe(200);
  expect(store.transition).toHaveBeenCalledWith(order.id, account, 'accept');
  expect((await call(`food-counter/merchant/orders/${order.id}/no-show`, { body: {} })).status).toBe(200);
  expect(store.transition).toHaveBeenCalledWith(order.id, account, 'no-show');
  expect((await call(`food-counter/merchant/orders/${order.id}/refund`, { body: {} })).status).toBe(404);
});

it('lets the platform admin invite by email and rejects stores outside the catalog', async () => {
  const admin = createFoodCounterAdminHandler({
    store: () => ({ ...store, readStore: vi.fn(async () => null) }) as unknown as FoodCounterRepository,
    catalog: async () => [{ locationId: 'pu-louisa', name: '路易莎咖啡' }],
  });
  const post = (path: string, body: unknown) =>
    admin(new NextRequest(`https://nuni.tw/api/platform-admin/${path}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
    }), path, account);
  const ok = await post('store-staff/invite', { tenantId: 'pu', locationId: 'pu-louisa', email: ' Staff@Example.com ' });
  expect(ok.status).toBe(201);
  expect(store.inviteStaff).toHaveBeenCalledWith({
    tenantId: 'pu', locationId: 'pu-louisa', storeName: '路易莎咖啡', email: 'staff@example.com', invitedBy: account,
  });
  await expect(post('store-staff/invite', { tenantId: 'pu', locationId: 'pu-unknown', email: 'a@b.co' })).rejects.toMatchObject({ code: 'STORE_NOT_FOUND' });
  await expect(post('store-staff/invite', { tenantId: 'pu', locationId: 'pu-louisa', email: 'nope' })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
  const restored = await post('store-staff/restore', { accountId: 'pa_33333333-3333-4333-8333-333333333333' });
  expect(restored.status).toBe(200);
  expect(store.restoreOrdering).toHaveBeenCalledWith(
    'pa_33333333-3333-4333-8333-333333333333', account, null, null,
  );
});

it('lets staff set the pending-order cap and estimated pickup time', async () => {
  store.isStaff.mockResolvedValue(true);
  const response = await call('food-counter/merchant/pu/pu-yami/settings', {
    body: { maxActiveOrders: 8, estimatedPickupMinutes: 15 },
  });
  expect(response.status).toBe(200);
  expect(store.setStoreSettings).toHaveBeenCalledWith('pu', 'pu-yami', account, 8, 15);
});

it('lets staff restore ordering from a no-show order', async () => {
  const response = await call(`food-counter/merchant/orders/${order.id}/restore`, { body: {} });
  expect(response.status).toBe(200);
  expect(store.restoreOrderAccount).toHaveBeenCalledWith(order.id, account);
});

it.each(['', 'false', 'TRUE', '1', 'yes', 'unset'])(
  'returns 404 for food-counter and store-staff routes when the flag is %s',
  async (value) => {
    if (value === 'unset') delete process.env.FOOD_COUNTER_ENABLED;
    else vi.stubEnv('FOOD_COUNTER_ENABLED', value);
    const list = await call('food-counter/stores?schoolId=pu');
    expect(list.status).toBe(404);
    expect(await list.json()).toEqual({ error: 'NOT_FOUND' });
    expect(store.listStores).not.toHaveBeenCalled();
    const dispatched = await handleNuni(
      new NextRequest('https://nuni.tw/api/nuni/food-counter/stores?schoolId=pu'),
      ['food-counter', 'stores'],
    );
    expect(dispatched.status).toBe(404);
    const admin = await handlePlatformAdmin(
      new NextRequest('https://nuni.tw/api/platform-admin/store-staff?tenantId=pu'),
      ['store-staff'],
    );
    expect(admin.status).toBe(404);
  },
);

it('returns 429 without placing a seventh order in the same rolling minute', async () => {
  signedIn.mockResolvedValue('pa_33333333-3333-4333-8333-333333333333');
  const input = { tenantId: 'pu', locationId: 'pu-yami', items: [{ id: 'item-1', quantity: 1 }], idempotencyKey: key };
  for (let i = 0; i < 6; i++) {
    expect((await call('food-counter/orders', { body: input })).status).toBe(201);
  }
  expect((await call('food-counter/orders', { body: input })).status).toBe(429);
  expect(store.placeOrder).toHaveBeenCalledTimes(6);
});

it('returns 429 when the same IP places too many orders across accounts', async () => {
  handler = createFoodCounterHandler({
    store: () => store as unknown as FoodCounterRepository,
    account: signedIn as never,
    schoolVerified: async () => true,
    clientIp: () => '198.51.100.77',
    now: () => Date.parse('2026-12-12T03:00:00Z'),
  });
  const input = { tenantId: 'pu', locationId: 'pu-yami', items: [{ id: 'item-1', quantity: 1 }], idempotencyKey: key };
  for (let i = 0; i < 20; i++) {
    signedIn.mockResolvedValue(`pa_${i.toString(16).padStart(8, '0')}-0000-4000-8000-000000000000`);
    expect((await call('food-counter/orders', { body: input })).status).toBe(201);
  }
  signedIn.mockResolvedValue('pa_aaaaaaaa-0000-4000-8000-000000000000');
  expect((await call('food-counter/orders', { body: input })).status).toBe(429);
  expect(store.placeOrder).toHaveBeenCalledTimes(20);
});
