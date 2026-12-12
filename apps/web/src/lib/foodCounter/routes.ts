import { NextRequest, NextResponse } from 'next/server';
import { NuniError, parseNuniPrincipal } from '@campus/shared/src/nuni';
import {
  boundedJson,
  errorResponse,
  jsonResponse,
  platformRequest,
  readPlatformAuthorization,
  requireSameOrigin,
  requireSession,
  SESSION_COOKIE,
} from '@/lib/nuni/server';
import { loadPublicCatalog } from '@/lib/nuni/cafeteriaCatalog';
import { isFoodCounterEnabled } from './enabled';
import { foodCounterStore, type FoodCounterRepository } from './store';
import {
  FOOD_COUNTER_EMAIL,
  FOOD_COUNTER_ITEM,
  FOOD_COUNTER_LOCATION,
  FOOD_COUNTER_TENANT,
  FOOD_COUNTER_UUID,
  type FoodCounterStaffAction,
} from './types';

type Deps = {
  store: () => FoodCounterRepository;
  account: (request: NextRequest) => Promise<string>;
  catalog: (tenantId: string) => Promise<Array<{ locationId: string; name: string }>>;
  now: () => number;
};

const defaults: Deps = {
  store: () => foodCounterStore(),
  account: async (request) => {
    const native = readPlatformAuthorization(request);
    if (request.headers.has('authorization') && !native) throw new NuniError(401, 'SIGN_IN_REQUIRED');
    if (native && request.cookies.has(SESSION_COOKIE)) throw new NuniError(400, 'AMBIGUOUS_AUTHENTICATION');
    if (
      (!native && request.method === 'POST') ||
      request.headers.has('origin') ||
      request.headers.get('sec-fetch-site') === 'cross-site'
    )
      requireSameOrigin(request);
    const session = native ?? requireSession(request);
    return parseNuniPrincipal(await platformRequest('sessions/current', session)).platformAccountId;
  },
  catalog: async (tenantId) =>
    (await loadPublicCatalog(tenantId)).cafeterias.map((shop) => ({ locationId: shop.id, name: shop.name })),
  now: () => Date.now(),
};

function tenant(value: unknown): string {
  if (typeof value !== 'string' || !FOOD_COUNTER_TENANT.test(value)) throw new NuniError(422, 'INVALID_INPUT');
  return value;
}
function location(value: unknown): string {
  if (typeof value !== 'string' || !FOOD_COUNTER_LOCATION.test(value)) throw new NuniError(422, 'INVALID_INPUT');
  return value;
}
function uuid(value: unknown): string {
  if (typeof value !== 'string' || !FOOD_COUNTER_UUID.test(value)) throw new NuniError(422, 'INVALID_INPUT');
  return value;
}
function shortText(value: unknown, max: number, required = false): string {
  if (typeof value !== 'string') throw new NuniError(422, 'INVALID_INPUT');
  const trimmed = value.trim();
  if (trimmed.length > max || (required && !trimmed)) throw new NuniError(422, 'INVALID_INPUT');
  return trimmed;
}
function exactKeys(input: Record<string, unknown>, keys: string[], optional: string[] = []) {
  const allowed = new Set([...keys, ...optional]);
  if (keys.some((key) => !(key in input)) || Object.keys(input).some((key) => !allowed.has(key)))
    throw new NuniError(422, 'INVALID_INPUT');
}
async function body(request: NextRequest): Promise<Record<string, unknown>> {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    throw new NuniError(415, 'INVALID_INPUT');
  const value: unknown = await boundedJson(request, 8192);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new NuniError(422, 'INVALID_INPUT');
  return value as Record<string, unknown>;
}
function noQuery(request: NextRequest) {
  if (request.nextUrl.search) throw new NuniError(400, 'INVALID_INPUT');
}
function noStore(response: NextResponse): NextResponse {
  response.headers.set('Cache-Control', 'no-store');
  return response;
}

const orderHits = new Map<string, number[]>();
function allowOrder(accountId: string, now: number): boolean {
  const recent = (orderHits.get(accountId) ?? []).filter((stamp) => now - stamp < 60_000);
  if (recent.length >= 6) {
    orderHits.set(accountId, recent);
    return false;
  }
  recent.push(now);
  orderHits.set(accountId, recent);
  return true;
}

function parseOrderItems(value: unknown): Array<{ id: string; quantity: number }> {
  if (!Array.isArray(value) || value.length < 1 || value.length > 30) throw new NuniError(422, 'INVALID_INPUT');
  const seen = new Set<string>();
  return value.map((item) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) throw new NuniError(422, 'INVALID_INPUT');
    const row = item as Record<string, unknown>;
    exactKeys(row, ['id', 'quantity']);
    if (typeof row.id !== 'string' || !FOOD_COUNTER_ITEM.test(row.id) || seen.has(row.id))
      throw new NuniError(422, 'INVALID_INPUT');
    if (typeof row.quantity !== 'number' || !Number.isInteger(row.quantity) || row.quantity < 1 || row.quantity > 20)
      throw new NuniError(422, 'INVALID_INPUT');
    seen.add(row.id);
    return { id: row.id, quantity: row.quantity };
  });
}

const STAFF_ACTIONS: readonly FoodCounterStaffAction[] = ['accept', 'reject', 'ready', 'picked-up'];

/** `/api/nuni/food-counter/*`：學生點餐與店員接單。 */
export function createFoodCounterHandler(overrides: Partial<Deps> = {}) {
  const deps = { ...defaults, ...overrides };
  return async (request: NextRequest, segments: string[]): Promise<NextResponse> => {
    try {
      if (!isFoodCounterEnabled()) throw new NuniError(404, 'NOT_FOUND');
      const [, area, ...rest] = segments;
      const method = request.method;
      if (method !== 'GET' && method !== 'POST') throw new NuniError(405, 'METHOD_NOT_ALLOWED');

      // 公開：店家接單狀態與菜單。
      if (area === 'stores' && method === 'GET') {
        if (rest.length === 0) {
          const keys = [...request.nextUrl.searchParams.keys()];
          if (keys.length !== 1 || keys[0] !== 'schoolId') throw new NuniError(400, 'INVALID_INPUT');
          const stores = await deps.store().listStores(tenant(request.nextUrl.searchParams.get('schoolId')));
          return noStore(jsonResponse({ stores }));
        }
        if (rest.length === 2) {
          noQuery(request);
          const tenantId = tenant(rest[0]);
          const locationId = location(rest[1]);
          const store = await deps.store().readStore(tenantId, locationId);
          const items = store ? await deps.store().readMenu(tenantId, locationId) : [];
          return noStore(jsonResponse({ store, items }));
        }
        throw new NuniError(404, 'NOT_FOUND');
      }

      noQuery(request);
      const accountId = await deps.account(request);
      const store = deps.store();

      if (area === 'orders') {
        if (method === 'GET' && rest.length === 0)
          return noStore(jsonResponse({ orders: await store.listAccountOrders(accountId) }));
        if (method === 'POST' && rest.length === 0) {
          const input = await body(request);
          exactKeys(input, ['tenantId', 'locationId', 'items', 'idempotencyKey'], ['note']);
          const order = {
            tenantId: tenant(input.tenantId),
            locationId: location(input.locationId),
            items: parseOrderItems(input.items),
            idempotencyKey: uuid(input.idempotencyKey),
            note: input.note === undefined ? '' : shortText(input.note, 200),
          };
          if (!allowOrder(accountId, deps.now())) throw new NuniError(429, 'RATE_LIMITED');
          return noStore(jsonResponse({ order: await store.placeOrder({ ...order, accountId }) }, 201));
        }
        if (method === 'POST' && rest.length === 2 && rest[1] === 'cancel') {
          const input = await body(request);
          exactKeys(input, []);
          return noStore(jsonResponse({ order: await store.cancelOrder(uuid(rest[0]), accountId) }));
        }
        throw new NuniError(404, 'NOT_FOUND');
      }

      if (area === 'merchant') {
        if (method === 'GET' && rest.length === 0)
          return noStore(jsonResponse({ stores: await store.listStaffStores(accountId) }));
        if (method === 'POST' && rest.length === 3 && rest[0] === 'orders') {
          const action = rest[2] as FoodCounterStaffAction;
          if (!STAFF_ACTIONS.includes(action)) throw new NuniError(404, 'NOT_FOUND');
          const input = await body(request);
          exactKeys(input, []);
          return noStore(jsonResponse({ order: await store.transition(uuid(rest[1]), accountId, action) }));
        }
        if (rest.length < 2) throw new NuniError(404, 'NOT_FOUND');
        const tenantId = tenant(rest[0]);
        const locationId = location(rest[1]);
        const tail = rest.slice(2);
        if (method === 'GET' && tail.length === 0) {
          if (!(await store.isStaff(tenantId, locationId, accountId))) throw new NuniError(404, 'STORE_NOT_FOUND');
          const [current, items, orders] = await Promise.all([
            store.readStore(tenantId, locationId),
            store.readMenu(tenantId, locationId),
            store.listStoreOrders(tenantId, locationId, deps.now()),
          ]);
          if (!current) throw new NuniError(404, 'STORE_NOT_FOUND');
          return noStore(jsonResponse({ store: current, items, orders }));
        }
        if (method !== 'POST') throw new NuniError(404, 'NOT_FOUND');
        const input = await body(request);
        if (tail.length === 1 && tail[0] === 'accepting') {
          exactKeys(input, ['accepting']);
          if (typeof input.accepting !== 'boolean') throw new NuniError(422, 'INVALID_INPUT');
          return noStore(
            jsonResponse({ store: await store.setAccepting(tenantId, locationId, accountId, input.accepting) }),
          );
        }
        if (tail.length === 1 && tail[0] === 'menu') {
          exactKeys(input, ['id', 'category', 'name', 'description', 'price', 'available']);
          if (input.id !== null && (typeof input.id !== 'string' || !FOOD_COUNTER_ITEM.test(input.id)))
            throw new NuniError(422, 'INVALID_INPUT');
          if (typeof input.price !== 'number' || !Number.isInteger(input.price) || input.price < 0 || input.price > 100_000)
            throw new NuniError(422, 'INVALID_INPUT');
          if (typeof input.available !== 'boolean') throw new NuniError(422, 'INVALID_INPUT');
          const item = await store.saveMenuItem({
            tenantId,
            locationId,
            accountId,
            id: input.id as string | null,
            category: shortText(input.category, 60),
            name: shortText(input.name, 120, true),
            description: shortText(input.description, 300),
            price: input.price,
            available: input.available,
          });
          return noStore(jsonResponse({ item }));
        }
        if (tail.length === 3 && tail[0] === 'menu' && tail[2] === 'delete') {
          exactKeys(input, []);
          if (!FOOD_COUNTER_ITEM.test(tail[1])) throw new NuniError(422, 'INVALID_INPUT');
          await store.deleteMenuItem(tenantId, locationId, accountId, tail[1]);
          return noStore(jsonResponse({ deleted: true }));
        }
      }
      throw new NuniError(404, 'NOT_FOUND');
    } catch (error) {
      return errorResponse(error);
    }
  };
}

export const handleFoodCounter = createFoodCounterHandler();

/**
 * `/api/platform-admin/store-staff*`。呼叫端已確認是平台營運帳號並完成同源檢查。
 */
export function createFoodCounterAdminHandler(overrides: Partial<Deps> = {}) {
  const deps = { ...defaults, ...overrides };
  return async (request: NextRequest, path: string, operatorId: string): Promise<NextResponse> => {
    if (!isFoodCounterEnabled()) throw new NuniError(404, 'NOT_FOUND');
    const store = deps.store();
    if (request.method === 'GET' && path === 'store-staff') {
      const keys = [...request.nextUrl.searchParams.keys()];
      if (keys.length !== 1 || keys[0] !== 'tenantId') throw new NuniError(400, 'INVALID_INPUT');
      const tenantId = tenant(request.nextUrl.searchParams.get('tenantId'));
      const catalog = await deps.catalog(tenantId).catch(() => []);
      return noStore(jsonResponse({ stores: await store.listAdminStores(tenantId, catalog) }));
    }
    if (request.method !== 'POST') throw new NuniError(404, 'NOT_FOUND');
    noQuery(request);
    const input = await body(request);
    if (path === 'store-staff/invite') {
      exactKeys(input, ['tenantId', 'locationId', 'email']);
      const tenantId = tenant(input.tenantId);
      const locationId = location(input.locationId);
      const email = shortText(input.email, 254, true).toLowerCase();
      if (!FOOD_COUNTER_EMAIL.test(email)) throw new NuniError(422, 'INVALID_INPUT');
      const registered = await store.readStore(tenantId, locationId);
      const name =
        registered?.name ??
        (await deps.catalog(tenantId)).find((item) => item.locationId === locationId)?.name;
      if (!name) throw new NuniError(404, 'STORE_NOT_FOUND');
      await store.inviteStaff({ tenantId, locationId, storeName: name, email, invitedBy: operatorId });
      return noStore(jsonResponse({ invited: true }, 201));
    }
    if (path === 'store-staff/remove') {
      exactKeys(input, ['staffId']);
      await store.removeStaff(uuid(input.staffId), operatorId);
      return noStore(jsonResponse({ removed: true }));
    }
    throw new NuniError(404, 'NOT_FOUND');
  };
}

export const handleFoodCounterAdmin = createFoodCounterAdminHandler();
