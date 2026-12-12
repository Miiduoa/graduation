import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import { NuniError } from '@campus/shared/src/nuni';
import type { MerchantMenu, MerchantMenuItem } from '@campus/shared/src/nuniMerchantMenu';
import { NuniMerchantMenu } from '../screens/nuni/NuniMerchantMenu';

const mockRequest = jest.fn();
const mockCurrent = jest.fn();
const mockRefresh = jest.fn();
const mockDurable = new Map<string, unknown>();
const key = '11111111-1111-4111-8111-111111111111';
jest.mock('expo-crypto', () => ({ randomUUID: () => '11111111-1111-4111-8111-111111111111' }));
jest.mock('../state/theme', () => ({ useTheme: () => require('../ui/theme').theme }));
jest.mock('../state/nuniSession', () => ({
  useNuniSession: () => ({
    session: { platformAccountId: 'owner', context: 'ctx' },
    request: mockRequest,
    isSessionCurrent: mockCurrent,
    refresh: mockRefresh,
  }),
}));
jest.mock('../state/foodPersistence', () => ({
  FoodStorageError: class extends Error {},
  loadFoodPending: async (account: string, scope: string) =>
    mockDurable.get(account + scope) ?? null,
  saveFoodPending: async (account: string, scope: string, value: unknown) => {
    mockDurable.set(account + scope, value);
  },
  clearFoodPending: async (account: string, scope: string) => {
    mockDurable.delete(account + scope);
  },
}));
const scope = { tenantId: 'school-one', locationId: 'shop-a' };
const base = 'merchant-workspaces/school-one/shop-a/menu';
const chicken = (): MerchantMenuItem => ({
  id: 'meal.v2',
  name: '雞腿飯',
  priceMinor: 85,
  description: '',
  available: true,
  remainingStock: 11,
  reservedStock: 3,
  revision: 'a'.repeat(64),
  allergens: ['蛋'],
});
let menu: MerchantMenu;
const sheet = () => (
  <NuniMerchantMenu {...scope} context="ctx" store="餐廳" campus="校園" onBack={() => {}} />
);
beforeEach(() => {
  mockDurable.clear();
  mockRequest.mockReset();
  mockCurrent.mockReturnValue(true);
  menu = { ...scope, currency: 'TWD', menuVersionId: 'v1', items: [chicken()] };
  mockRequest.mockImplementation(async () => menu);
});
async function edit() {
  const view = render(sheet());
  const item = await view.findByText(/雞腿飯 ·/);
  await waitFor(() =>
    expect(view.getByRole('button', { name: /雞腿飯 ·/ }).props.accessibilityState.disabled).toBe(
      false,
    ),
  );
  fireEvent.press(item);
  fireEvent.changeText(view.getByLabelText('售價（元）'), '90');
  fireEvent.changeText(view.getByLabelText('剩餘份數'), '9');
  fireEvent.press(view.getByRole('checkbox', { name: '供應中' }));
  fireEvent.press(view.getByRole('button', { name: '檢查菜單變更' }));
  return view;
}
const updates = () => mockRequest.mock.calls.filter(([path]) => path.endsWith('/items/meal.v2'));
test('requires review, sends current revision and sellable units, and accepts only a matching receipt', async () => {
  const view = await edit();
  expect(updates()).toHaveLength(0);
  mockRequest.mockImplementation(async (path, _context, input) => {
    if (path === base) return menu;
    const item = {
      ...chicken(),
      priceMinor: 90,
      remainingStock: 9,
      available: false,
      revision: 'b'.repeat(64),
    };
    menu = { ...menu, items: [item] };
    return { ...scope, menuVersionId: 'v1', idempotencyKey: input.idempotencyKey, item };
  });
  fireEvent.press(view.getByRole('button', { name: '確認儲存菜單' }));
  await view.findByText('菜單已儲存。');
  expect(updates()).toEqual([
    [
      `${base}/items/meal.v2`,
      'ctx',
      {
        expectedRevision: 'a'.repeat(64),
        priceMinor: 90,
        name: '雞腿飯',
        description: '',
        allergens: ['蛋'],
        available: false,
        remainingStock: 9,
        idempotencyKey: key,
      },
      'PUT',
    ],
  ]);
});

test('restores a pending update after remount and retries the exact original key and input', async () => {
  const view = await edit();
  mockRequest.mockImplementation(async (path) => {
    if (path === base) return menu;
    throw new NuniError(409, 'IDEMPOTENCY_IN_PROGRESS');
  });
  fireEvent.press(view.getByRole('button', { name: '確認儲存菜單' }));
  await waitFor(() => expect(updates()).toHaveLength(1));
  await view.findByText(/尚未確認是否成功/);
  view.unmount();
  const next = render(sheet());
  await next.findByText('確認上次菜單變更');
  expect(next.queryByLabelText('剩餘份數')).toBeNull();
  expect(updates()).toHaveLength(1);
  fireEvent.press(next.getByRole('button', { name: '用原紀錄重試' }));
  await waitFor(() => expect(updates()).toHaveLength(2));
  expect(updates()[1]).toEqual(updates()[0]);
});

test('needs verified management data; missing upstream capability exposes only the fallback', async () => {
  mockRequest.mockRejectedValue(new NuniError(404, 'NOT_FOUND'));
  const view = render(sheet());
  await view.findByText('目前未提供修改既有菜單、調整庫存與下架品項的操作。');
  expect(view.queryByRole('button', { name: '新增餐點' })).toBeNull();
  expect(updates()).toHaveLength(0);
});

test('a refreshed item revision blocks a staged update and a changed account cannot send', async () => {
  const view = await edit();
  menu = { ...menu, items: [{ ...chicken(), revision: 'b'.repeat(64), remainingStock: 3 }] };
  fireEvent.press(view.getByRole('button', { name: '重新讀取菜單' }));
  await view.findByText('菜單或庫存已更新，請重新選取餐點。');
  expect(view.getByRole('button', { name: '確認儲存菜單' }).props.accessibilityState.disabled).toBe(
    true,
  );
  expect(updates()).toHaveLength(0);
  fireEvent.press(view.getByRole('button', { name: '返回編輯' }));
  fireEvent.press(view.getByText(/雞腿飯 · NT\$ 85/));
  fireEvent.press(view.getByRole('button', { name: '檢查菜單變更' }));
  mockCurrent.mockReturnValue(false);
  fireEvent.press(view.getByRole('button', { name: '確認儲存菜單' }));
  await waitFor(() => expect(mockCurrent).toHaveBeenCalledWith('owner', 'ctx'));
  expect(updates()).toHaveLength(0);
});

test('creates only against the read menu version', async () => {
  const view = render(sheet());
  const add = await view.findByRole('button', { name: '新增餐點' });
  await waitFor(() => expect(add.props.accessibilityState.disabled).toBe(false));
  fireEvent.press(add);
  fireEvent.changeText(view.getByLabelText('餐點名稱'), '蔬菜飯');
  fireEvent.changeText(view.getByLabelText('售價（元）'), '80');
  fireEvent.press(view.getByRole('button', { name: '檢查菜單變更' }));
  fireEvent.press(view.getByRole('button', { name: '確認儲存菜單' }));
  await waitFor(() =>
    expect(mockRequest).toHaveBeenCalledWith(
      base + '/items',
      'ctx',
      expect.objectContaining({
        name: '蔬菜飯',
        priceMinor: 80,
        expectedMenuVersionId: 'v1',
        idempotencyKey: key,
      }),
      undefined,
    ),
  );
  expect(view.queryByText('菜單已儲存。')).toBeNull();
});
