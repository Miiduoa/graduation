import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { NuniError } from '@campus/shared/src/nuni';
import type { MerchantMenu, MerchantMenuItem } from '@campus/shared/src/nuniMerchantMenu';
import { MerchantMenuWorkspace } from './MerchantMenuWorkspace';
import { loadFoodPending } from '@/features/food/foodPersistence';

const mocks = vi.hoisted(() => ({ request: vi.fn(), account: 'account-a' }));
vi.mock('@/features/nuni/Session', () => ({
  browserRequest: mocks.request,
  useNuniSession: () => ({ session: { platformAccountId: mocks.account } }),
}));
const base = 'merchant-workspaces/campus-one/store-a/menu';
const identity = { tenantId: 'campus-one', locationId: 'store-a' };
const original = (): MerchantMenuItem => ({
  id: 'food-item-chicken', name: '雞腿飯', description: '', priceMinor: 85,
  remainingStock: 12, reservedStock: 3, allergens: ['蛋'], available: true, revision: 'a'.repeat(64),
});
let menu: MerchantMenu;
let cache: Map<string, unknown>;
function view(props: Partial<React.ComponentProps<typeof MerchantMenuWorkspace>> = {}) {
  return <MerchantMenuWorkspace context="context-a" {...identity} cache={cache} {...props} />;
}
function change(label: string, value: string) { fireEvent.change(screen.getByLabelText(label), { target: { value } }); }
async function open() {
  const result = render(view());
  await screen.findByDisplayValue('雞腿飯');
  return result;
}
beforeEach(() => {
  sessionStorage.clear();
  cache = new Map();
  mocks.account = 'account-a';
  menu = { ...identity, menuVersionId: 'food-menu-main-v1', currency: 'TWD', items: [original()] };
  mocks.request.mockReset().mockImplementation(async (path: string, _context: string, input?: Record<string, unknown>) => {
    if (!input) return structuredClone(menu);
    const item: MerchantMenuItem = {
      ...original(), name: input.name as string, description: input.description as string,
      priceMinor: input.priceMinor as number, remainingStock: input.remainingStock as number,
      allergens: input.allergens as string[], available: input.available as boolean, revision: 'b'.repeat(64),
      id: path.endsWith('/items') ? 'food-item-new' : original().id,
    };
    if (path.endsWith('/items')) menu.items.push(item); else menu.items = [item];
    return { ...identity, menuVersionId: menu.menuVersionId, idempotencyKey: input.idempotencyKey, item };
  });
});
it('edits the real amount, stock and supply state, while retaining reserved order units', async () => {
  await open();
  expect(screen.getByText('訂單已保留 3 份')).toBeTruthy();
  change('售價（NT$）', '95');
  change('剩餘份數', '7');
  change('供應狀態', 'paused');
  fireEvent.click(screen.getByRole('button', { name: '儲存變更' }));
  await screen.findByText('菜單已儲存。');
  const write = mocks.request.mock.calls.find(call => call[2]);
  expect(write?.[0]).toBe(`${base}/items/food-item-chicken`);
  expect(write?.[2]).toMatchObject({ priceMinor: 95, remainingStock: 7, available: false, expectedRevision: 'a'.repeat(64) });
  expect(write?.[2]).not.toHaveProperty('reservedStock');
  expect(write?.[3]).toBe('PUT');
  expect(loadFoodPending('account-a', 'merchant-menu:campus-one:store-a')).toBeNull();
});
it('adds a new item to the verified menu and can preserve an existing draft while switching rows', async () => {
  await open();
  change('餐點名稱', '雞腿飯加菜');
  fireEvent.click(screen.getByRole('button', { name: '新增餐點' }));
  change('餐點名稱', '蔬食飯'); change('售價（NT$）', '70'); change('剩餘份數', '0');
  fireEvent.click(screen.getByRole('button', { name: '儲存變更' }));
  await screen.findByText('菜單已儲存。');
  const write = mocks.request.mock.calls.find(call => call[2]);
  expect(write?.[0]).toBe(`${base}/items`);
  expect(write?.[2]).toMatchObject({ name: '蔬食飯', remainingStock: 0, expectedMenuVersionId: 'food-menu-main-v1' });
  fireEvent.click(await screen.findByRole('button', { name: '編輯雞腿飯' }));
  expect((screen.getByLabelText('餐點名稱') as HTMLInputElement).value).toBe('雞腿飯加菜');
});
it('replays the identical command after a lost response and a remount, without submitting twice on double click', async () => {
  const normal = mocks.request.getMockImplementation()!;
  let fail = true;
  mocks.request.mockImplementation(async (...args) => {
    if (args[2] && fail) throw new TypeError('connection lost');
    return normal(...args);
  });
  const mounted = await open();
  change('剩餘份數', '9');
  fireEvent.click(screen.getByRole('button', { name: '儲存變更' }));
  fireEvent.click(screen.getByRole('button', { name: '儲存中…' }));
  await screen.findByText(/尚未確認菜單是否儲存/);
  const first = mocks.request.mock.calls.filter(call => call[2]);
  expect(first).toHaveLength(1);
  mounted.unmount();
  // Persisted operation survives a page refresh even when in-memory drafts are gone.
  cache = new Map();
  fail = false;
  await open();
  fireEvent.click(screen.getByRole('button', { name: '重試同一份操作' }));
  await screen.findByText('菜單已儲存。');
  const writes = mocks.request.mock.calls.filter(call => call[2]);
  expect(writes).toHaveLength(2);
  expect(writes[1]).toEqual(writes[0]);
});
it('requires an explicit reload of a stale draft after a conflicting stock revision', async () => {
  const normal = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation(async (...args) => {
    if (args[2]) {
      menu.items[0] = { ...original(), remainingStock: 11, revision: 'c'.repeat(64) };
      throw new NuniError(409, 'FOOD_MENU_REVISION_CONFLICT');
    }
    return normal(...args);
  });
  await open(); change('剩餘份數', '20');
  fireEvent.click(screen.getByRole('button', { name: '儲存變更' }));
  await screen.findByText('這份餐點或庫存已更新。');
  expect((screen.getByRole('button', { name: '儲存變更' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '載入最新餐點' }));
  expect((screen.getByLabelText('剩餘份數') as HTMLInputElement).value).toBe('11');
});
it('shows no sample menu and disables new items when the actual endpoint is unavailable', async () => {
  mocks.request.mockRejectedValue(new NuniError(404, 'NOT_FOUND'));
  render(view());
  await screen.findByRole('alert');
  expect(screen.queryByText('雞腿飯')).toBeNull();
  expect((screen.getByRole('button', { name: '新增餐點' }) as HTMLButtonElement).disabled).toBe(true);
  expect(screen.getByRole('button', { name: '重新讀取菜單' })).toBeTruthy();
});
it('hides private menu data while session or workspace access is being reconfirmed', async () => {
  const mounted = await open();
  mounted.rerender(view({ suspended: true }));
  expect(screen.queryByText('雞腿飯')).toBeNull();
  expect(screen.queryByDisplayValue('雞腿飯')).toBeNull();
  mounted.rerender(view({ accessConfirmed: false }));
  expect(screen.queryByRole('button', { name: '儲存變更' })).toBeNull();
});
it('does not apply an old session failure to a replacement account', async () => {
  let current = true;
  let rejectWrite: (value: unknown) => void = () => {};
  const normal = mocks.request.getMockImplementation()!;
  mocks.request.mockImplementation((...args) => args[2] ? new Promise((_resolve, reject) => { rejectWrite = reject; }) : normal(...args));
  const onExpired = vi.fn();
  render(view({ captureSession: () => () => current, onExpired }));
  await screen.findByDisplayValue('雞腿飯');
  change('售價（NT$）', '90');
  fireEvent.click(screen.getByRole('button', { name: '儲存變更' }));
  await waitFor(() => expect(mocks.request.mock.calls.some(call => call[2])).toBe(true));
  current = false;
  await act(async () => rejectWrite(new NuniError(401, 'SESSION_EXPIRED')));
  expect(onExpired).not.toHaveBeenCalled();
  expect(screen.queryByText('菜單已儲存。')).toBeNull();
});
