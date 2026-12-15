// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { FoodCounterRepository, readFoodCounterConfig } from './store';


const config = { url: 'https://example.supabase.co', serviceRoleKey: 'service-key' };
const reply = (status: number, body: unknown) =>
  vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

it('reads configuration only from a safe HTTPS Supabase URL', () => {
  expect(readFoodCounterConfig({ SUPABASE_URL: 'https://x.supabase.co/', SUPABASE_SERVICE_ROLE_KEY: 'k' })).toEqual({
    url: 'https://x.supabase.co', serviceRoleKey: 'k',
  });
  expect(
    readFoodCounterConfig({
      SUPABASE_URL: 'https://x.supabase.co/',
      SUPABASE_SERVICE_ROLE_KEY: 'k',
      FOOD_COUNTER_ENABLED: 'true',
    }),
  ).toEqual({ url: 'https://x.supabase.co', serviceRoleKey: 'k' });
  expect(readFoodCounterConfig({ SUPABASE_URL: 'http://x.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k' })).toBeNull();
  expect(readFoodCounterConfig({ SUPABASE_URL: 'https://x.supabase.co' })).toBeNull();
});

it('calls RPCs with the service role and maps domain errors', async () => {
  const fetcher = reply(400, { code: 'P0001', message: 'STORE_NOT_ACCEPTING' });
  const repo = new FoodCounterRepository(config, fetcher as unknown as typeof fetch);
  await expect(
    repo.placeOrder({ tenantId: 'pu', locationId: 'pu-yami', accountId: 'pa_x', idempotencyKey: 'k', items: [], note: '' }),
  ).rejects.toMatchObject({ status: 409, code: 'STORE_NOT_ACCEPTING' });
  const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('https://example.supabase.co/rest/v1/rpc/food_counter_place_order');
  expect((init.headers as Record<string, string>).Authorization).toBe('Bearer service-key');
  expect(JSON.parse(String(init.body))).toMatchObject({ p_tenant: 'pu', p_account: 'pa_x' });
});

it('turns unknown database failures into an unavailable error without leaking details', async () => {
  const repo = new FoodCounterRepository(config, reply(500, { code: 'XX000', message: 'secret detail' }) as unknown as typeof fetch);
  await expect(repo.listStores('pu')).rejects.toMatchObject({ status: 503, code: 'FOOD_COUNTER_UNAVAILABLE' });
  const offline = new FoodCounterRepository(config, vi.fn(async () => { throw new TypeError('fetch failed'); }) as unknown as typeof fetch);
  await expect(offline.listStores('pu')).rejects.toMatchObject({ code: 'FOOD_COUNTER_UNAVAILABLE' });
});

it('merges catalog stores with registered stores and active staff for the admin list', async () => {
  const fetcher = vi.fn(async (url: string) => {
    const body = url.includes('food_counter_stores')
      ? [{ tenant_id: 'pu', location_id: 'pu-yami', name: 'YAMI快餐', accepting: true }]
      : [{ id: 's1', location_id: 'pu-yami', email: 'a@b.co', platform_account_id: null, created_at: 't' }];
    return new Response(JSON.stringify(body), { status: 200 });
  });
  const repo = new FoodCounterRepository(config, fetcher as unknown as typeof fetch);
  const stores = await repo.listAdminStores('pu', [
    { locationId: 'pu-yami', name: 'YAMI快餐' },
    { locationId: 'pu-louisa', name: '路易莎咖啡' },
  ]);
  expect(stores).toEqual([
    { tenantId: 'pu', locationId: 'pu-yami', name: 'YAMI快餐', accepting: true, estimatedPickupMinutes: null, registered: true,
      staff: [{ id: 's1', email: 'a@b.co', bound: false, createdAt: 't' }] },
    { tenantId: 'pu', locationId: 'pu-louisa', name: '路易莎咖啡', accepting: false, estimatedPickupMinutes: null, registered: false, staff: [] },
  ].sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant')));
});
