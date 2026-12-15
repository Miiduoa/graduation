import { NuniError } from '@campus/shared/src/nuni';
import type {
  FoodCounterAdminStore,
  FoodCounterMenuItem,
  FoodCounterOrder,
  FoodCounterOrderLine,
  FoodCounterOrderState,
  FoodCounterStaffAction,
  FoodCounterStore,
} from './types';

/**
 * 到店付款點餐的資料都在 Supabase（supabase/migrations/20261212152358_food_counter_ordering.sql），
 * 只用伺服器端的 service role 存取。帳號 ID 一律由呼叫端從已驗證的 nuni session 取得。
 */
export type FoodCounterConfig = { url: string; serviceRoleKey: string };
type Fetch = typeof fetch;

export function readFoodCounterConfig(
  env: Record<string, string | undefined> = process.env,
): FoodCounterConfig | null {
  const url = env.SUPABASE_URL?.trim().replace(/\/+$/, '') || '';
  const serviceRoleKey = env.SUPABASE_SERVICE_ROLE_KEY?.trim() || '';
  if (!url || !serviceRoleKey) return null;
  try {
    const parsed = new URL(url);
    if (
      parsed.protocol !== 'https:' &&
      !(parsed.protocol === 'http:' && ['127.0.0.1', 'localhost'].includes(parsed.hostname))
    )
      return null;
    if (parsed.username || parsed.password || parsed.search || parsed.hash) return null;
  } catch {
    return null;
  }
  return { url, serviceRoleKey };
}

const DOMAIN_STATUS: Record<string, number> = {
  STORE_NOT_FOUND: 404,
  ORDER_NOT_FOUND: 404,
  STAFF_NOT_FOUND: 404,
  MENU_ITEM_NOT_FOUND: 404,
  STORE_NOT_ACCEPTING: 409,
  ITEM_UNAVAILABLE: 409,
  TOO_MANY_OPEN_ORDERS: 409,
  TOO_MANY_ACCOUNT_ORDERS: 409,
  STORE_AT_CAPACITY: 409,
  ORDERING_PAUSED: 409,
  ORDER_STATE_CHANGED: 409,
  STAFF_ALREADY_INVITED: 409,
  MENU_TOO_LARGE: 409,
  IDEMPOTENCY_CONFLICT: 409,
  INVALID_INPUT: 422,
};

type Row = Record<string, unknown>;

export class FoodCounterRepository {
  constructor(
    private readonly config: FoodCounterConfig,
    private readonly fetcher: Fetch = fetch,
  ) {}

  private async request(path: string, init: { method?: string; body?: unknown } = {}): Promise<unknown> {
    let response: Response;
    try {
      response = await this.fetcher(`${this.config.url}/rest/v1/${path}`, {
        method: init.method ?? 'GET',
        headers: {
          apikey: this.config.serviceRoleKey,
          Authorization: `Bearer ${this.config.serviceRoleKey}`,
          Accept: 'application/json',
          ...(init.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
        cache: 'no-store',
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new NuniError(503, 'FOOD_COUNTER_UNAVAILABLE');
    }
    const value: unknown = await response.json().catch(() => null);
    if (response.ok) return value;
    const error = value && typeof value === 'object' ? (value as Row) : {};
    if (error.code === 'P0001' && typeof error.message === 'string' && DOMAIN_STATUS[error.message])
      throw new NuniError(DOMAIN_STATUS[error.message], error.message);
    if (error.code === '23505') throw new NuniError(409, 'ORDER_STATE_CHANGED');
    if (error.code === '22P02' || error.code === '23514') throw new NuniError(422, 'INVALID_INPUT');
    throw new NuniError(503, 'FOOD_COUNTER_UNAVAILABLE');
  }

  private rows(value: unknown): Row[] {
    if (!Array.isArray(value)) throw new NuniError(503, 'FOOD_COUNTER_UNAVAILABLE');
    return value.filter((row): row is Row => !!row && typeof row === 'object');
  }

  private rpc(name: string, args: Record<string, unknown>): Promise<unknown> {
    return this.request(`rpc/${name}`, { method: 'POST', body: args });
  }

  async listStores(tenantId: string): Promise<FoodCounterStore[]> {
    const rows = this.rows(
      await this.request(
        `food_counter_stores?tenant_id=eq.${encodeURIComponent(tenantId)}` +
          '&select=tenant_id,location_id,name,accepting,estimated_pickup_minutes,max_active_orders&order=name.asc&limit=200',
      ),
    );
    return rows.map(toStore);
  }

  async readStore(tenantId: string, locationId: string): Promise<FoodCounterStore | null> {
    const rows = this.rows(
      await this.request(
        `food_counter_stores?tenant_id=eq.${encodeURIComponent(tenantId)}` +
          `&location_id=eq.${encodeURIComponent(locationId)}&select=tenant_id,location_id,name,accepting,estimated_pickup_minutes,max_active_orders`,
      ),
    );
    return rows[0] ? toStore(rows[0]) : null;
  }

  async readMenu(tenantId: string, locationId: string): Promise<FoodCounterMenuItem[]> {
    const rows = this.rows(
      await this.request(
        `food_counter_menu_items?tenant_id=eq.${encodeURIComponent(tenantId)}` +
          `&location_id=eq.${encodeURIComponent(locationId)}` +
          '&select=id,category,name,description,price,available&order=position.asc,name.asc&limit=300',
      ),
    );
    return rows.map((row) => ({
      id: String(row.id),
      category: String(row.category ?? ''),
      name: String(row.name),
      description: String(row.description ?? ''),
      price: Number(row.price),
      available: row.available === true,
    }));
  }

  async placeOrder(input: {
    tenantId: string;
    locationId: string;
    accountId: string;
    idempotencyKey: string;
    items: Array<{ id: string; quantity: number }>;
    note: string;
  }): Promise<FoodCounterOrder> {
    const row = await this.rpc('food_counter_place_order', {
      p_tenant: input.tenantId,
      p_location: input.locationId,
      p_account: input.accountId,
      p_key: input.idempotencyKey,
      p_items: input.items,
      p_note: input.note,
    });
    return this.withStoreName(row as Row);
  }

  async listAccountOrders(accountId: string): Promise<FoodCounterOrder[]> {
    const rows = this.rows(
      await this.request(
        `food_counter_orders?platform_account_id=eq.${encodeURIComponent(accountId)}` +
          `&select=${ORDER_COLUMNS},food_counter_stores(name)&order=created_at.desc&limit=30`,
      ),
    );
    return rows.map((row) => toOrder(row, storeNameOf(row)));
  }

  async cancelOrder(orderId: string, accountId: string): Promise<FoodCounterOrder> {
    const row = await this.rpc('food_counter_customer_cancel', { p_order: orderId, p_account: accountId });
    return this.withStoreName(row as Row);
  }

  /** 此帳號目前是店員的店家。 */
  async listStaffStores(accountId: string): Promise<FoodCounterStore[]> {
    const rows = this.rows(
      await this.request(
        `food_counter_staff?platform_account_id=eq.${encodeURIComponent(accountId)}&removed_at=is.null` +
          '&select=food_counter_stores(tenant_id,location_id,name,accepting,estimated_pickup_minutes,max_active_orders)&limit=100',
      ),
    );
    return rows
      .map((row) => row.food_counter_stores)
      .filter((row): row is Row => !!row && typeof row === 'object' && !Array.isArray(row))
      .map(toStore)
      .sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
  }

  async isStaff(tenantId: string, locationId: string, accountId: string): Promise<boolean> {
    const value = await this.rpc('food_counter_is_staff', {
      p_tenant: tenantId,
      p_location: locationId,
      p_account: accountId,
    });
    return value === true;
  }

  async listStoreOrders(tenantId: string, locationId: string, now = Date.now()): Promise<FoodCounterOrder[]> {
    const since = new Date(now - 18 * 3600_000).toISOString();
    const rows = this.rows(
      await this.request(
        `food_counter_orders?tenant_id=eq.${encodeURIComponent(tenantId)}` +
          `&location_id=eq.${encodeURIComponent(locationId)}` +
          `&or=(state.in.(placed,accepted,ready),created_at.gte.${encodeURIComponent(since)})` +
          `&select=${ORDER_COLUMNS},food_counter_stores(name)&order=created_at.desc&limit=200`,
      ),
    );
    return rows.map((row) => toOrder(row, storeNameOf(row)));
  }

  async setAccepting(
    tenantId: string,
    locationId: string,
    accountId: string,
    accepting: boolean,
  ): Promise<FoodCounterStore> {
    return toStore(
      (await this.rpc('food_counter_set_accepting', {
        p_tenant: tenantId,
        p_location: locationId,
        p_account: accountId,
        p_accepting: accepting,
      })) as Row,
    );
  }

  async setStoreSettings(
    tenantId: string,
    locationId: string,
    accountId: string,
    maxActiveOrders: number,
    estimatedPickupMinutes: number | null,
  ): Promise<FoodCounterStore> {
    return toStore(
      (await this.rpc('food_counter_set_store_settings', {
        p_tenant: tenantId,
        p_location: locationId,
        p_account: accountId,
        p_max_active: maxActiveOrders,
        p_pickup_minutes: estimatedPickupMinutes,
      })) as Row,
    );
  }

  async restoreOrdering(accountId: string, actorId: string, tenantId: string | null, locationId: string | null): Promise<boolean> {
    const value = await this.rpc('food_counter_restore_ordering', {
      p_account: accountId,
      p_by: actorId,
      p_tenant: tenantId,
      p_location: locationId,
    });
    return value === true;
  }

  async restoreOrderAccount(orderId: string, actorId: string): Promise<boolean> {
    const value = await this.rpc('food_counter_restore_order_account', {
      p_order: orderId,
      p_by: actorId,
    });
    return value === true;
  }

  async isAccountPaused(accountId: string): Promise<boolean> {
    const value = await this.rpc('food_counter_account_is_paused', { p_account: accountId });
    return value === true;
  }

  async transition(orderId: string, accountId: string, action: FoodCounterStaffAction): Promise<FoodCounterOrder> {
    const row = await this.rpc('food_counter_staff_transition', {
      p_order: orderId,
      p_account: accountId,
      p_action: action,
    });
    return this.withStoreName(row as Row);
  }

  async saveMenuItem(input: {
    tenantId: string;
    locationId: string;
    accountId: string;
    id: string | null;
    category: string;
    name: string;
    description: string;
    price: number;
    available: boolean;
  }): Promise<FoodCounterMenuItem> {
    const row = (await this.rpc('food_counter_save_menu_item', {
      p_tenant: input.tenantId,
      p_location: input.locationId,
      p_account: input.accountId,
      p_id: input.id,
      p_category: input.category,
      p_name: input.name,
      p_description: input.description,
      p_price: input.price,
      p_available: input.available,
    })) as Row;
    return {
      id: String(row.id),
      category: String(row.category ?? ''),
      name: String(row.name),
      description: String(row.description ?? ''),
      price: Number(row.price),
      available: row.available === true,
    };
  }

  async deleteMenuItem(tenantId: string, locationId: string, accountId: string, id: string): Promise<void> {
    await this.rpc('food_counter_delete_menu_item', {
      p_tenant: tenantId,
      p_location: locationId,
      p_account: accountId,
      p_id: id,
    });
  }

  async bindEmail(accountId: string, email: string): Promise<number> {
    const value = await this.rpc('food_counter_bind_email', { p_account: accountId, p_email: email });
    return typeof value === 'number' ? value : 0;
  }

  /** 後台：目錄裡的店家，加上已開通的店家與其店員。 */
  async listAdminStores(
    tenantId: string,
    catalog: Array<{ locationId: string; name: string }>,
  ): Promise<FoodCounterAdminStore[]> {
    const stores = await this.listStores(tenantId);
    const staffRows = this.rows(
      await this.request(
        `food_counter_staff?tenant_id=eq.${encodeURIComponent(tenantId)}&removed_at=is.null` +
          '&select=id,location_id,email,platform_account_id,created_at&order=created_at.asc&limit=1000',
      ),
    );
    const byLocation = new Map<string, FoodCounterAdminStore>();
    for (const item of catalog)
      byLocation.set(item.locationId, {
        tenantId,
        locationId: item.locationId,
        name: item.name,
        accepting: false,
        estimatedPickupMinutes: null,
        registered: false,
        staff: [],
      });
    for (const store of stores)
      byLocation.set(store.locationId, {
        ...store,
        name: byLocation.get(store.locationId)?.name ?? store.name,
        registered: true,
        staff: [],
      });
    for (const row of staffRows) {
      const store = byLocation.get(String(row.location_id));
      if (!store) continue;
      store.staff.push({
        id: String(row.id),
        email: String(row.email),
        bound: typeof row.platform_account_id === 'string',
        createdAt: String(row.created_at),
      });
    }
    return [...byLocation.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
  }

  async inviteStaff(input: {
    tenantId: string;
    locationId: string;
    storeName: string;
    email: string;
    invitedBy: string;
  }): Promise<void> {
    await this.rpc('food_counter_invite_staff', {
      p_tenant: input.tenantId,
      p_location: input.locationId,
      p_store_name: input.storeName,
      p_email: input.email,
      p_by: input.invitedBy,
    });
  }

  async removeStaff(staffId: string, removedBy: string): Promise<void> {
    await this.rpc('food_counter_remove_staff', { p_staff: staffId, p_by: removedBy });
  }

  private async withStoreName(row: Row): Promise<FoodCounterOrder> {
    const store = await this.readStore(String(row.tenant_id), String(row.location_id));
    return toOrder(row, store?.name ?? '');
  }
}

const ORDER_COLUMNS =
  'id,tenant_id,location_id,items,total,note,state,pickup_number,created_at,updated_at';

function toStore(row: Row): FoodCounterStore {
  const minutes = row.estimated_pickup_minutes;
  const cap = row.max_active_orders;
  return {
    tenantId: String(row.tenant_id),
    locationId: String(row.location_id),
    name: String(row.name),
    accepting: row.accepting === true,
    estimatedPickupMinutes: typeof minutes === 'number' ? minutes : null,
    ...(typeof cap === 'number' ? { maxActiveOrders: cap } : {}),
  };
}

function storeNameOf(row: Row): string {
  const store = row.food_counter_stores;
  return store && typeof store === 'object' && !Array.isArray(store)
    ? String((store as Row).name ?? '')
    : '';
}

function toOrder(row: Row, storeName: string): FoodCounterOrder {
  const items = Array.isArray(row.items) ? (row.items as Row[]) : [];
  return {
    id: String(row.id),
    tenantId: String(row.tenant_id),
    locationId: String(row.location_id),
    storeName,
    items: items.map(
      (item): FoodCounterOrderLine => ({
        id: String(item.id),
        name: String(item.name),
        price: Number(item.price),
        quantity: Number(item.quantity),
      }),
    ),
    total: Number(row.total),
    note: String(row.note ?? ''),
    state: String(row.state) as FoodCounterOrderState,
    pickupNumber: Number(row.pickup_number),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

let cached: { key: string; store: FoodCounterRepository } | null = null;

export function foodCounterStore(env: Record<string, string | undefined> = process.env): FoodCounterRepository {
  const config = readFoodCounterConfig(env);
  if (!config) throw new NuniError(503, 'FOOD_COUNTER_UNAVAILABLE');
  const key = `${config.url}\0${config.serviceRoleKey}`;
  if (cached?.key !== key) cached = { key, store: new FoodCounterRepository(config) };
  return cached.store;
}
