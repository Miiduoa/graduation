/** 到店付款點餐：前後端共用的型別、驗證與文案。 */

export const FOOD_COUNTER_TENANT = /^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$/;
export const FOOD_COUNTER_LOCATION = /^[A-Za-z0-9_-]{1,120}$/;
export const FOOD_COUNTER_ITEM = /^[A-Za-z0-9_-]{1,120}$/;
export const FOOD_COUNTER_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const FOOD_COUNTER_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type FoodCounterOrderState =
  | 'placed'
  | 'accepted'
  | 'ready'
  | 'picked_up'
  | 'rejected'
  | 'cancelled'
  | 'no_show';

export const FOOD_COUNTER_ACTIVE_STATES: readonly FoodCounterOrderState[] = [
  'placed',
  'accepted',
  'ready',
];

export const FOOD_COUNTER_CASH_PAYMENT_LABEL = '取餐時現金付款';

export type FoodCounterStore = {
  tenantId: string;
  locationId: string;
  name: string;
  accepting: boolean;
  estimatedPickupMinutes: number | null;
  maxActiveOrders?: number;
};

export type FoodCounterMenuItem = {
  id: string;
  category: string;
  name: string;
  description: string;
  price: number;
  available: boolean;
};

export type FoodCounterOrderLine = { id: string; name: string; price: number; quantity: number };

export type FoodCounterOrder = {
  id: string;
  tenantId: string;
  locationId: string;
  storeName: string;
  items: FoodCounterOrderLine[];
  total: number;
  note: string;
  state: FoodCounterOrderState;
  pickupNumber: number;
  createdAt: string;
  updatedAt: string;
};

export type FoodCounterStaff = {
  id: string;
  email: string;
  bound: boolean;
  createdAt: string;
};

export type FoodCounterAdminStore = FoodCounterStore & {
  registered: boolean;
  staff: FoodCounterStaff[];
};

export type FoodCounterStaffAction = 'accept' | 'reject' | 'ready' | 'picked-up' | 'no-show';

export const FOOD_COUNTER_STATE_LABEL: Record<FoodCounterOrderState, string> = {
  placed: '等店家接單',
  accepted: '製作中',
  ready: '可以取餐',
  picked_up: '已取餐',
  rejected: '店家未接單',
  cancelled: '已取消',
  no_show: '未取餐',
};

export const FOOD_COUNTER_ERROR_TEXT: Record<string, string> = {
  SIGN_IN_REQUIRED: '請先登入。',
  SESSION_CHANGED: '登入狀態已變更，請重新整理頁面。',
  STORE_NOT_FOUND: '找不到這間店。',
  STORE_NOT_ACCEPTING: '店家目前沒有接單。',
  ITEM_UNAVAILABLE: '有餐點剛售完，請重新選擇。',
  TOO_MANY_OPEN_ORDERS: '這間店已有進行中的訂單，取餐後再點。',
  TOO_MANY_ACCOUNT_ORDERS: '已有 2 張進行中的訂單，取餐後再點。',
  STORE_AT_CAPACITY: '店家目前訂單已滿，請稍後再點。',
  ORDERING_PAUSED: '點餐已暫停，請改到店排隊或聯絡店家。',
  SCHOOL_NOT_VERIFIED: '請先確認這所學校的校園身分再點餐。',
  ORDER_NOT_FOUND: '找不到這張訂單。',
  ORDER_STATE_CHANGED: '訂單狀態已更新，請重新整理。',
  STAFF_ALREADY_INVITED: '這個信箱已經是這間店的店員。',
  STAFF_NOT_FOUND: '這位店員已經移除。',
  MENU_ITEM_NOT_FOUND: '找不到這個餐點。',
  MENU_TOO_LARGE: '菜單最多 300 項。',
  IDEMPOTENCY_CONFLICT: '請重新送出訂單。',
  INVALID_INPUT: '資料格式不正確。',
  OPERATOR_REQUIRED: '需要平台管理員帳號。',
  FOOD_COUNTER_UNAVAILABLE: '點餐服務暫時無法使用，請稍後再試。',
  RATE_LIMITED: '送出太頻繁，請稍後再試。',
};

export function foodCounterErrorText(code: string): string {
  return FOOD_COUNTER_ERROR_TEXT[code] ?? '操作沒有完成，請再試一次。';
}

export function formatTwd(amount: number): string {
  return `NT$${amount.toLocaleString('zh-TW')}`;
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('INVALID_RESPONSE');
  return value as Record<string, unknown>;
}

function text(value: unknown, max: number, allowEmpty = true): string {
  if (typeof value !== 'string' || value.length > max || (!allowEmpty && !value.trim()))
    throw new Error('INVALID_RESPONSE');
  return value;
}

function integer(value: unknown, min: number, max: number): number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max)
    throw new Error('INVALID_RESPONSE');
  return value;
}

function bool(value: unknown): boolean {
  if (typeof value !== 'boolean') throw new Error('INVALID_RESPONSE');
  return value;
}

function id(value: unknown, pattern: RegExp): string {
  if (typeof value !== 'string' || !pattern.test(value)) throw new Error('INVALID_RESPONSE');
  return value;
}

function list(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new Error('INVALID_RESPONSE');
  return value;
}

const STATES: readonly FoodCounterOrderState[] = [
  'placed',
  'accepted',
  'ready',
  'picked_up',
  'rejected',
  'cancelled',
  'no_show',
];

export function parseFoodCounterStore(value: unknown): FoodCounterStore {
  const row = record(value);
  const minutes = row.estimatedPickupMinutes;
  const cap = row.maxActiveOrders;
  return {
    tenantId: id(row.tenantId, FOOD_COUNTER_TENANT),
    locationId: id(row.locationId, FOOD_COUNTER_LOCATION),
    name: text(row.name, 200, false),
    accepting: bool(row.accepting),
    estimatedPickupMinutes:
      minutes === null || minutes === undefined ? null : integer(minutes, 1, 180),
    ...(cap === undefined ? {} : { maxActiveOrders: integer(cap, 1, 200) }),
  };
}

export function parseFoodCounterMenuItem(value: unknown): FoodCounterMenuItem {
  const row = record(value);
  return {
    id: id(row.id, FOOD_COUNTER_ITEM),
    category: text(row.category, 60),
    name: text(row.name, 120, false),
    description: text(row.description, 300),
    price: integer(row.price, 0, 100_000),
    available: bool(row.available),
  };
}

export function parseFoodCounterOrder(value: unknown): FoodCounterOrder {
  const row = record(value);
  const state = row.state;
  if (!STATES.includes(state as FoodCounterOrderState)) throw new Error('INVALID_RESPONSE');
  return {
    id: id(row.id, FOOD_COUNTER_UUID),
    tenantId: id(row.tenantId, FOOD_COUNTER_TENANT),
    locationId: id(row.locationId, FOOD_COUNTER_LOCATION),
    storeName: text(row.storeName, 200),
    items: list(row.items, 30).map((item) => {
      const line = record(item);
      return {
        id: id(line.id, FOOD_COUNTER_ITEM),
        name: text(line.name, 120, false),
        price: integer(line.price, 0, 100_000),
        quantity: integer(line.quantity, 1, 20),
      };
    }),
    total: integer(row.total, 0, 100_000_000),
    note: text(row.note, 200),
    state: state as FoodCounterOrderState,
    pickupNumber: integer(row.pickupNumber, 1, 1_000_000),
    createdAt: text(row.createdAt, 40, false),
    updatedAt: text(row.updatedAt, 40, false),
  };
}

export function parseFoodCounterStaff(value: unknown): FoodCounterStaff {
  const row = record(value);
  return {
    id: id(row.id, FOOD_COUNTER_UUID),
    email: text(row.email, 254, false),
    bound: bool(row.bound),
    createdAt: text(row.createdAt, 40, false),
  };
}

export function parseFoodCounterAdminStore(value: unknown): FoodCounterAdminStore {
  const row = record(value);
  return {
    ...parseFoodCounterStore(row),
    registered: bool(row.registered),
    staff: list(row.staff, 100).map(parseFoodCounterStaff),
  };
}

export function parseFoodCounterList<T>(
  value: unknown,
  key: string,
  max: number,
  parse: (item: unknown) => T,
): T[] {
  return list(record(value)[key], max).map(parse);
}
