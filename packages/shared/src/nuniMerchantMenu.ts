import { NuniError } from './nuni';
import { validateMerchantWorkspaceIdentity, type NuniMerchantOperationsTransport, type NuniMerchantWorkspaceIdentity } from './nuniMerchantOperations';

export type MerchantMenuFields = {
  name: string;
  description: string;
  /** Existing food contracts use whole TWD units, despite the historical field name. */
  priceMinor: number;
  allergens: string[];
  available: boolean;
  /** Sellable units. Reserved units are retained by the server transaction. */
  remainingStock: number;
};
export type MerchantMenuItem = MerchantMenuFields & {
  id: string;
  reservedStock: number;
  revision: string;
};
export type MerchantMenu = NuniMerchantWorkspaceIdentity & {
  menuVersionId: string;
  currency: 'TWD';
  items: MerchantMenuItem[];
};
export type MerchantMenuCreate = MerchantMenuFields & {
  idempotencyKey: string;
  expectedMenuVersionId: string;
};
export type MerchantMenuUpdate = MerchantMenuFields & {
  idempotencyKey: string;
  expectedRevision: string;
};
export type MerchantMenuReceipt = NuniMerchantWorkspaceIdentity & {
  menuVersionId: string;
  idempotencyKey: string;
  item: MerchantMenuItem;
};

const fields = ['name', 'description', 'priceMinor', 'allergens', 'available', 'remainingStock'];
const uuid = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/;
const revisionPattern = /^[a-f0-9]{64}$/;
type Fail = () => never;
const inputError: Fail = () => { throw new NuniError(422, 'INVALID_INPUT'); };
const responseError: Fail = () => { throw new NuniError(502, 'INVALID_RESPONSE'); };
function record(value: unknown, keys: string[], fail: Fail): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return fail();
  const row = value as Record<string, unknown>;
  if (Object.keys(row).some(key => !keys.includes(key))) return fail();
  return row;
}
function text(value: unknown, min: number, max: number, fail: Fail): string {
  if (typeof value !== 'string') return fail();
  const result = value.trim();
  if (result.length < min || result.length > max) return fail();
  return result;
}
function integer(value: unknown, min: number, max: number, fail: Fail): number {
  if (!Number.isSafeInteger(value) || Number(value) < min || Number(value) > max) return fail();
  return Number(value);
}
function id(value: unknown, prefix: string, fail: Fail): string {
  if (typeof value !== 'string' || !value.startsWith(prefix) || !uuid.test(value.slice(prefix.length))) return fail();
  return value;
}
function resourceId(value: unknown, fail: Fail): string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(value)) return fail();
  return value;
}
function revision(value: unknown, fail: Fail): string {
  if (typeof value !== 'string' || !revisionPattern.test(value)) return fail();
  return value;
}
function parseFields(row: Record<string, unknown>, fail: Fail): MerchantMenuFields {
  if (typeof row.available !== 'boolean' || !Array.isArray(row.allergens) || row.allergens.length > 30) return fail();
  const allergens = row.allergens.map(value => text(value, 1, 80, fail));
  if (new Set(allergens).size !== allergens.length) return fail();
  return {
    name: text(row.name, 1, 200, fail),
    description: text(row.description, 0, 1000, fail),
    priceMinor: integer(row.priceMinor, 1, 10_000_000, fail),
    allergens,
    available: row.available,
    remainingStock: integer(row.remainingStock, 0, 100_000, fail),
  };
}
export function validateMerchantMenuCreate(value: unknown): MerchantMenuCreate {
  const row = record(value, [...fields, 'idempotencyKey', 'expectedMenuVersionId'], inputError);
  return {
    ...parseFields(row, inputError),
    idempotencyKey: id(row.idempotencyKey, '', inputError),
    expectedMenuVersionId: resourceId(row.expectedMenuVersionId, inputError),
  };
}
export function validateMerchantMenuUpdate(value: unknown): MerchantMenuUpdate {
  const row = record(value, [...fields, 'idempotencyKey', 'expectedRevision'], inputError);
  return {
    ...parseFields(row, inputError),
    idempotencyKey: id(row.idempotencyKey, '', inputError),
    expectedRevision: revision(row.expectedRevision, inputError),
  };
}
export function parseMerchantMenuItem(value: unknown): MerchantMenuItem {
  const row = record(value, [...fields, 'id', 'reservedStock', 'revision'], responseError);
  return {
    ...parseFields(row, responseError),
    id: resourceId(row.id, responseError),
    reservedStock: integer(row.reservedStock, 0, Number.MAX_SAFE_INTEGER, responseError),
    revision: revision(row.revision, responseError),
  };
}
function scoped(row: Record<string, unknown>, identity: NuniMerchantWorkspaceIdentity) {
  if (row.tenantId !== identity.tenantId || row.locationId !== identity.locationId) return responseError();
  return { ...identity, menuVersionId: resourceId(row.menuVersionId, responseError) };
}
export function parseMerchantMenu(value: unknown, identity: NuniMerchantWorkspaceIdentity): MerchantMenu {
  const row = record(value, ['tenantId', 'locationId', 'menuVersionId', 'currency', 'items'], responseError);
  if (row.currency !== 'TWD' || !Array.isArray(row.items) || row.items.length > 500) return responseError();
  const items = row.items.map(parseMerchantMenuItem);
  if (new Set(items.map(item => item.id)).size !== items.length) return responseError();
  return { ...scoped(row, identity), currency: 'TWD', items };
}
export function parseMerchantMenuReceipt(
  value: unknown,
  identity: NuniMerchantWorkspaceIdentity,
  input: MerchantMenuCreate | MerchantMenuUpdate,
  itemId?: string,
): MerchantMenuReceipt {
  const row = record(value, ['tenantId', 'locationId', 'menuVersionId', 'idempotencyKey', 'item'], responseError);
  if (row.idempotencyKey !== input.idempotencyKey) return responseError();
  const scope = scoped(row, identity);
  const item = parseMerchantMenuItem(row.item);
  if (itemId && item.id !== itemId) return responseError();
  if ('expectedRevision' in input && item.revision === input.expectedRevision) return responseError();
  if ('expectedMenuVersionId' in input && input.expectedMenuVersionId !== scope.menuVersionId) return responseError();
  for (const key of fields as (keyof MerchantMenuFields)[]) {
    if (JSON.stringify(item[key]) !== JSON.stringify(input[key])) return responseError();
  }
  return { ...scope, idempotencyKey: input.idempotencyKey, item };
}
export function createMerchantMenuClient(transport: NuniMerchantOperationsTransport) {
  function scope(tenantId: string, locationId: string) {
    const identity = validateMerchantWorkspaceIdentity({ tenantId, locationId });
    return { identity, path: `merchant-workspaces/${tenantId}/${locationId}/menu` };
  }
  return {
    async get(tenantId: string, locationId: string): Promise<MerchantMenu> {
      const { identity, path } = scope(tenantId, locationId);
      return parseMerchantMenu(await transport(path), identity);
    },
    async create(tenantId: string, locationId: string, value: unknown): Promise<MerchantMenuReceipt> {
      const { identity, path } = scope(tenantId, locationId);
      const input = validateMerchantMenuCreate(value);
      return parseMerchantMenuReceipt(await transport(`${path}/items`, input), identity, input);
    },
    async update(tenantId: string, locationId: string, itemId: string, value: unknown): Promise<MerchantMenuReceipt> {
      const { identity, path } = scope(tenantId, locationId);
      resourceId(itemId, inputError);
      const input = validateMerchantMenuUpdate(value);
      return parseMerchantMenuReceipt(await transport(`${path}/items/${itemId}`, input, 'PUT'), identity, input, itemId);
    },
  };
}
