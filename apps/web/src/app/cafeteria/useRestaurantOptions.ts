'use client';

import { useCallback, useState, useSyncExternalStore } from 'react';
import { canStartFoodOrder, createNuniFoodClient } from '@campus/shared/src/nuniFood';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { useAuth } from '@/components/AuthGuard';
import { browserRequest, useOptionalNuniSession } from '@/features/nuni/Session';
import { useFoodRead } from '@/features/food/foodState';
import { isWebOnlineOrderingEnabled } from '@/lib/onlineOrdering';

const empty = () => '[]';
function listen(refresh: () => void) {
  window.addEventListener('storage', refresh);
  return () => window.removeEventListener('storage', refresh);
}

function read(key: string | null) {
  try {
    return key ? (localStorage.getItem(key) ?? '[]') : '[]';
  } catch {
    return null;
  }
}

function ids(raw: string | null) {
  try {
    const value: unknown = JSON.parse(raw ?? '[]');
    if (Array.isArray(value))
      return new Set(value.filter((id): id is string => typeof id === 'string'));
  } catch {
    // A damaged list should not stop browsing.
  }
  return new Set<string>();
}

export function useRestaurantOptions(schoolId: string, pickup: boolean) {
  const auth = useAuth();
  const platform = useOptionalNuniSession();
  const pending = auth.loading || platform?.loading || platform?.pendingLogout;
  const failed = auth.error || platform?.error;
  const session = !pending && !failed ? platform?.session : null;
  const key =
    pending || failed
      ? null
      : 'campus:restaurant-favorites:' +
        JSON.stringify([schoolId, auth.user?.uid, session?.platformAccountId]);
  const raw = useSyncExternalStore(listen, () => read(key), empty);
  const [writeError, setWriteError] = useState<string | null>(null);
  function toggle(id: string) {
    if (!key) return;
    const previous = read(key);
    const next = ids(previous);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    try {
      if (previous === null) throw new Error('Unavailable');
      localStorage.setItem(key, JSON.stringify([...next]));
      window.dispatchEvent(new StorageEvent('storage', { key }));
      setWriteError(null);
    } catch {
      setWriteError(key);
    }
  }

  const context = session?.context;
  const enabled = isWebOnlineOrderingEnabled();
  const load = useCallback(async () => {
    if (!pickup || !enabled || !context) return null;
    const client = createNuniFoodClient((path, input, query) =>
      browserRequest(path, context, input, undefined, query),
    );
    const realms = (await client.listRealms()).filter(
      (realm) =>
        realm.services.includes('food') &&
        toPublicSchoolId(realm.tenantId) === toPublicSchoolId(schoolId),
    );
    const tenant =
      realms.find((realm) => realm.tenantId === schoolId) ??
      (realms.length === 1 ? realms[0] : undefined);
    if (!tenant) return null;
    const stores = new Map<string, string>();
    const cursors = new Set<string>();
    let cursor: string | undefined;
    do {
      const page = await client.listLocations(tenant.tenantId, { limit: 30, cursor });
      for (const shop of page.locations) {
        if (
          canStartFoodOrder(shop) &&
          (!shop.latestPickupAt || Date.parse(shop.latestPickupAt) > Date.now())
        ) {
          stores.set(shop.id, shop.name);
        }
      }
      cursor = page.nextCursor;
      if (cursor && cursors.has(cursor)) throw new Error('Duplicate location cursor');
      if (cursor) cursors.add(cursor);
    } while (cursor);
    return { stores, tenant: tenant.tenantId, key };
  }, [context, enabled, key, pickup, schoolId]);
  const current = useFoodRead(load, { pollMs: pickup && enabled && context ? 60000 : undefined });
  const pickupInfo = key && current.data?.key === key && !current.error ? current.data : null;
  return {
    favorites: ids(raw),
    toggle,
    disabled: !key || raw === null,
    favoriteNotice: failed
      ? '無法確認帳號，暫時無法使用收藏。'
      : pending
        ? '正在確認帳號…'
        : raw === null || (key && writeError === key)
          ? '無法存取收藏，請確認瀏覽器的儲存空間與權限。'
          : '',
    pickupInfo,
    pickupNotice: !enabled
      ? '目前尚未開放線上點餐與預約取餐。'
      : pending
        ? '正在確認帳號…'
        : failed
          ? '無法確認帳號，請重新登入。'
          : !context
            ? '登入後才能查詢可預約取餐的店家。'
            : current.loading
              ? '正在確認店家取餐狀態…'
              : current.error,
    retry: current.error ? current.reload : undefined,
  };
}
