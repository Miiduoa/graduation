// 後台的店員管理不經過學生／店員的 session，只依賴平台營運 API。
import { managementRequest } from '@/features/admin/api';
import {
  parseFoodCounterAdminStore,
  parseFoodCounterList,
  type FoodCounterAdminStore,
} from '@/lib/foodCounter/types';

export { foodCounterMessage } from './message';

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

export async function restoreCounterAccount(context: string, accountId: string): Promise<boolean> {
  const value = (await adminRequest('store-staff/restore', context, { accountId })) as Record<string, unknown>;
  return value?.restored === true;
}
