// @vitest-environment node
import { expect, it, vi } from 'vitest';
import { createMerchantMenuClient, parseMerchantMenu, parseMerchantMenuReceipt, validateMerchantMenuCreate, validateMerchantMenuUpdate } from '@campus/shared/src/nuniMerchantMenu';

const identity = { tenantId: 'school-one', locationId: 'store-a' };
const fields = { name: '雞腿飯', description: '', priceMinor: 85, remainingStock: 12, allergens: ['蛋'], available: true };
const item = { ...fields, id: 'food-item-chicken', reservedStock: 3, revision: 'a'.repeat(64) };
const menu = { ...identity, menuVersionId: 'food-menu-main-v1', currency: 'TWD', items: [item] };
const input = { ...fields, idempotencyKey: '11111111-1111-4111-8111-111111111111', expectedRevision: item.revision };
const receipt = { ...identity, menuVersionId: menu.menuVersionId, idempotencyKey: input.idempotencyKey, item: { ...item, revision: 'b'.repeat(64) } };

it('accepts the existing seeded IDs and whole TWD pricing without changing reserved quantities', () => {
  expect(parseMerchantMenu(menu, identity)).toEqual(menu);
  expect(validateMerchantMenuUpdate(input).priceMinor).toBe(85);
  expect(parseMerchantMenuReceipt(receipt, identity, input, item.id).item.reservedStock).toBe(3);
});
it.each([
  { name: '' }, { priceMinor: 0 }, { priceMinor: 1.5 }, { priceMinor: '85' },
  { remainingStock: -1 }, { remainingStock: 100001 }, { remainingStock: NaN },
  { available: 'true' }, { allergens: ['蛋', '蛋'] }, { allergens: [''] },
  { expectedRevision: 'old' }, { idempotencyKey: 'one' }, { overwriteReserved: true },
])('rejects malformed or unauthorized update fields %#', change => {
  expect(() => validateMerchantMenuUpdate({ ...input, ...change })).toThrow();
});
it('binds receipts to the command, location, selected item and every requested field', () => {
  for (const change of [
    { tenantId: 'other-school' }, { locationId: 'other-store' }, { idempotencyKey: 'different' },
    { item: { ...receipt.item, id: 'food-item-other' } }, { item: { ...receipt.item, priceMinor: 8500 } },
    { item: { ...receipt.item, remainingStock: 2 } }, { item: { ...receipt.item, available: false } },
    { item: { ...receipt.item, allergens: [] } },
    { item },
  ]) expect(() => parseMerchantMenuReceipt({ ...receipt, ...change }, identity, input, item.id)).toThrow();
});
it('rejects a different menu on create and duplicated or oversized menu responses', () => {
  const create = validateMerchantMenuCreate({ ...fields, idempotencyKey: input.idempotencyKey, expectedMenuVersionId: menu.menuVersionId });
  expect(() => parseMerchantMenuReceipt({ ...receipt, menuVersionId: 'different' }, identity, create)).toThrow();
  expect(() => parseMerchantMenu({ ...menu, items: [item, item] }, identity)).toThrow();
  expect(() => parseMerchantMenu({ ...menu, items: Array(501).fill(item) }, identity)).toThrow();
  expect(() => parseMerchantMenu({ ...menu, currency: 'USD' }, identity)).toThrow();
});
it('uses the scoped merchant endpoints and preserves the exact retry command', async () => {
  const transport = vi.fn().mockResolvedValue(receipt);
  const client = createMerchantMenuClient(transport);
  await client.update(identity.tenantId, identity.locationId, item.id, input);
  await client.update(identity.tenantId, identity.locationId, item.id, input);
  expect(transport).toHaveBeenNthCalledWith(1, 'merchant-workspaces/school-one/store-a/menu/items/food-item-chicken', input, 'PUT');
  expect(transport.mock.calls[0]).toEqual(transport.mock.calls[1]);
});
it.each(['../admin', 'one/two', 'one%2ftwo', 'one?admin=true', 'a#fragment'])('rejects path injection before any request: %s', async itemId => {
  const transport = vi.fn();
  const client = createMerchantMenuClient(transport);
  await expect(client.update(identity.tenantId, identity.locationId, itemId, input)).rejects.toThrow();
  expect(transport).not.toHaveBeenCalled();
});
