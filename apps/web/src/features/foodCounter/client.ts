import { NuniError } from '@campus/shared/src/nuni';
import { browserRequest } from '@/features/nuni/Session';
import { managementRequest } from '@/features/admin/api';
import {
  foodCounterErrorText,
  parseFoodCounterAdminStore,
  parseFoodCounterList,
  parseFoodCounterMenuItem,
  parseFoodCounterOrder,
  parseFoodCounterStore,
  type FoodCounterAdminStore,
  type FoodCounterMenuItem,
  type FoodCounterOrder,
  type FoodCounterStaffAction,
  type FoodCounterStore,
} from '@/lib/foodCounter/types';

const path = (...parts: string[]) => ['food-counter', ...parts.map(encodeURIComponent)].join('/');

export function foodCounterMessage(error: unknown): string {
  return foodCounterErrorText(error instanceof NuniError ? error.code : '');
}

export async function listCounterStores(schoolId: string): Promise<FoodCounterStore[]> {
  const value = await browserRequest(path('stores'), undefined, undefined, 'GET', { schoolId });
  return parseFoodCounterList(value, 'stores', 200, parseFoodCounterStore);
}

export async function readCounterStore(
  tenantId: string,
  locationId: string,
): Promise<{ store: FoodCounterStore | null; items: FoodCounterMenuItem[] }> {
  const value = (await browserRequest(path('stores', tenantId, locationId))) as Record<string, unknown>;
  return {
    store: value?.store ? parseFoodCounterStore(value.store) : null,
    items: parseFoodCounterList(value, 'items', 300, parseFoodCounterMenuItem),
  };
}

export async function listMyCounterOrders(context: string): Promise<FoodCounterOrder[]> {
  return parseFoodCounterList(await browserRequest(path('orders'), context), 'orders', 30, parseFoodCounterOrder);
}

export async function placeCounterOrder(
  context: string,
  input: {
    tenantId: string;
    locationId: string;
    items: Array<{ id: string; quantity: number }>;
    note: string;
    idempotencyKey: string;
  },
): Promise<FoodCounterOrder> {
  const value = (await browserRequest(path('orders'), context, input)) as Record<string, unknown>;
  return parseFoodCounterOrder(value?.order);
}

export async function cancelCounterOrder(context: string, orderId: string): Promise<FoodCounterOrder> {
  const value = (await browserRequest(path('orders', orderId, 'cancel'), context, {})) as Record<string, unknown>;
  return parseFoodCounterOrder(value?.order);
}

export async function listStaffStores(context: string): Promise<FoodCounterStore[]> {
  return parseFoodCounterList(await browserRequest(path('merchant'), context), 'stores', 100, parseFoodCounterStore);
}

export async function readStaffStore(
  context: string,
  tenantId: string,
  locationId: string,
): Promise<{ store: FoodCounterStore; items: FoodCounterMenuItem[]; orders: FoodCounterOrder[] }> {
  const value = (await browserRequest(path('merchant', tenantId, locationId), context)) as Record<string, unknown>;
  return {
    store: parseFoodCounterStore(value?.store),
    items: parseFoodCounterList(value, 'items', 300, parseFoodCounterMenuItem),
    orders: parseFoodCounterList(value, 'orders', 200, parseFoodCounterOrder),
  };
}

export async function setStoreAccepting(
  context: string,
  tenantId: string,
  locationId: string,
  accepting: boolean,
): Promise<FoodCounterStore> {
  const value = (await browserRequest(path('merchant', tenantId, locationId, 'accepting'), context, {
    accepting,
  })) as Record<string, unknown>;
  return parseFoodCounterStore(value?.store);
}

export async function transitionCounterOrder(
  context: string,
  orderId: string,
  action: FoodCounterStaffAction,
): Promise<FoodCounterOrder> {
  const value = (await browserRequest(path('merchant', 'orders', orderId, action), context, {})) as Record<
    string,
    unknown
  >;
  return parseFoodCounterOrder(value?.order);
}

export async function saveCounterMenuItem(
  context: string,
  tenantId: string,
  locationId: string,
  item: Omit<FoodCounterMenuItem, 'id'> & { id: string | null },
): Promise<FoodCounterMenuItem> {
  const value = (await browserRequest(path('merchant', tenantId, locationId, 'menu'), context, item)) as Record<
    string,
    unknown
  >;
  return parseFoodCounterMenuItem(value?.item);
}

export async function deleteCounterMenuItem(
  context: string,
  tenantId: string,
  locationId: string,
  itemId: string,
): Promise<void> {
  await browserRequest(path('merchant', tenantId, locationId, 'menu', itemId, 'delete'), context, {});
}

/** 後台走 /api/platform-admin，沿用平台營運的登入與同源檢查。 */
const adminRequest = (sub: string, context: string, body?: Record<string, unknown>) =>
  managementRequest('/api/platform-admin', sub, context, body);

export async function listAdminCounterStores(context: string, tenantId: string): Promise<FoodCounterAdminStore[]> {
  return parseFoodCounterList(
    await adminRequest(`store-staff?${new URLSearchParams({ tenantId })}`, context),
    'stores',
    300,
    parseFoodCounterAdminStore,
  );
}

export async function inviteCounterStaff(
  context: string,
  input: { tenantId: string; locationId: string; email: string },
): Promise<void> {
  await adminRequest('store-staff/invite', context, input);
}

export async function removeCounterStaff(context: string, staffId: string): Promise<void> {
  await adminRequest('store-staff/remove', context, { staffId });
}
