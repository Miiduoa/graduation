import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NuniError } from '@campus/shared/src/nuni';
import type { NuniMerchantWorkspaceDetail } from '@campus/shared/src/nuniMerchantOperations';
import { MerchantOperations, type MerchantOperationDrafts } from './MerchantOperations';

const request = vi.hoisted(() => vi.fn());
vi.mock('@/features/nuni/Session', () => ({
  browserRequest: request,
  useNuniSession: () => ({ session: { platformAccountId: 'opening-owner' } }),
}));
const base = 'merchant-workspaces/opening-campus/opening-location';
const initial = (): NuniMerchantWorkspaceDetail => ({
  tenantId: 'opening-campus', tenantName: '進駐學校', applicationId: 'opening-application',
  merchantId: 'opening-merchant', merchantName: '校園食堂', locationId: 'opening-location',
  locationName: '一樓櫃位', campusId: 'main', campusName: '主校區',
  merchantStatus: 'suspended', locationStatus: 'suspended', publicAccess: false,
  activated: false, serviceModes: ['pickup'], paymentMode: 'counter-only',
  onlinePaymentAvailable: false, paymentCapabilityState: 'not-requested',
  managerConfirmed: false, termsVersion: null, readinessVersion: 1,
  publishedMenuItems: 0, missingRequirements: ['settings', 'menu'],
  merchantMode: 'info_only', merchantModeLabel: '資訊展示', sourceLabel: '',
  sourceUpdatedAt: null, sourceLine: null,
});
let current: NuniMerchantWorkspaceDetail;
let drafts: MerchantOperationDrafts;
const changed = vi.fn();
const expired = vi.fn();

async function respond(path: string, _context: string, input?: Record<string, unknown>) {
  if (path === `${base}/settings`) {
    current = { ...current, serviceModes: input!.serviceModes as typeof current.serviceModes,
      paymentMode: input!.paymentMode as typeof current.paymentMode,
      managerConfirmed: true, termsVersion: 'merchant-terms-v1',
      readinessVersion: current.readinessVersion + 1,
      missingRequirements: current.publishedMenuItems ? [] : ['menu'],
    };
  } else if (path === `${base}/initial-menu`) {
    current = { ...current, publishedMenuItems: (input!.items as unknown[]).length,
      missingRequirements: current.managerConfirmed ? [] : ['settings'],
    };
    return { menuVersionId: 'food-menu_12345678-1234-1234-1234-123456789abc', createdItems: current.publishedMenuItems };
  } else if (path === `${base}/activate`) {
    current = { ...current, activated: true, merchantStatus: 'active', locationStatus: 'open',
      publicAccess: true, readinessVersion: current.readinessVersion + 1, merchantMode: 'full' };
  } else if (path !== base) {
    throw new Error(`Unexpected opening request: ${path}`);
  }
  return structuredClone(current);
}

beforeEach(() => {
  vi.clearAllMocks();
  vi.stubEnv('NEXT_PUBLIC_ONLINE_ORDERING', 'false');
  current = initial();
  drafts = new Map();
  request.mockReset().mockImplementation(respond);
});
afterEach(() => vi.unstubAllEnvs());

async function open() {
  render(<MerchantOperations context="opening-context" tenantId="opening-campus" locationId="opening-location"
    drafts={drafts} suspended={false} onBack={vi.fn()} onChanged={changed} onExpired={expired} />);
  await screen.findByRole('heading', { name: '校園食堂／一樓櫃位' });
}
function select(label: string) {
  fireEvent.click(screen.getByRole('button', { name: `前往${label}` }));
}
function fillMenu() {
  fireEvent.change(screen.getByLabelText('品項 1 名稱'), { target: { value: '蔬食飯' } });
  fireEvent.change(screen.getByLabelText('品項 1 售價（元）'), { target: { value: '85' } });
  fireEvent.change(screen.getByLabelText('品項 1 初始庫存'), { target: { value: '20' } });
  fireEvent.change(screen.getByLabelText('品項 1 過敏原'), { target: { value: '大豆，芝麻' } });
}
function writes() { return request.mock.calls.filter((call) => call[2]); }

it('shows one opening form and retains both drafts when the merchant moves between steps', async () => {
  await open();
  expect(screen.getByRole('button', { name: '儲存營運設定' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '確認建立菜單' })).toBeNull();
  expect(screen.queryByRole('button', { name: '確認公開門市' })).toBeNull();
  fireEvent.click(screen.getByLabelText('內用'));
  select('建立菜單');
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: '2. 建立首次菜單' }));
  expect(screen.queryByRole('button', { name: '儲存營運設定' })).toBeNull();
  fillMenu();
  const preview = screen.getByRole('region', { name: '核對菜單草稿' });
  expect(within(preview).getByText('尚未送出')).toBeTruthy();
  expect(within(preview).getByText('NT$85')).toBeTruthy();
  expect(within(preview).getByText('20 份')).toBeTruthy();
  select('營運設定');
  expect(screen.getByRole<HTMLInputElement>('checkbox', { name: '內用' }).checked).toBe(true);
  select('建立菜單');
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: '品項 1 名稱' }).value).toBe('蔬食飯');
  expect(writes()).toEqual([]);
});

it('advances only after the settings receipt and then the saved menu are confirmed', async () => {
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => { finish = resolve; });
  request.mockImplementation(async (...args: [string, string, Record<string, unknown>?]) => {
    if (args[0].endsWith('/settings')) await gate;
    return respond(...args);
  });
  await open();
  fireEvent.click(screen.getByLabelText(/我確認營運資訊正確/));
  fireEvent.click(screen.getByRole('button', { name: '儲存營運設定' }));
  expect(screen.getByRole('button', { name: '前往營運設定' }).closest('li')?.getAttribute('data-complete')).toBeNull();
  expect(screen.queryByRole('button', { name: '確認建立菜單' })).toBeNull();
  await act(async () => finish());
  const menuSubmit = await screen.findByRole<HTMLButtonElement>('button', { name: '確認建立菜單' });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: '2. 建立首次菜單' })));
  expect(screen.getByRole('button', { name: '前往營運設定' }).closest('li')?.getAttribute('data-complete')).toBe('true');
  fillMenu();
  fireEvent.click(screen.getByLabelText(/我已確認品項、元售價/));
  expect(menuSubmit.disabled).toBe(false);
  fireEvent.change(screen.getByLabelText('品項 1 售價（元）'), { target: { value: '95' } });
  expect(menuSubmit.disabled).toBe(true);
  expect(within(screen.getByRole('region', { name: '核對菜單草稿' })).getByText('NT$95')).toBeTruthy();
  fireEvent.click(screen.getByLabelText(/我已確認品項、元售價/));
  fireEvent.click(menuSubmit);
  await screen.findByRole('button', { name: '確認公開門市' });
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: '3. 確認後啟用門市' })));
  const saved = screen.getByLabelText('已儲存的門市資料');
  expect(within(saved).getByText('1 項')).toBeTruthy();
  expect(screen.getByRole('button', { name: '前往建立菜單' }).closest('li')?.getAttribute('data-complete')).toBe('true');
  expect(screen.queryByRole('button', { name: '確認建立菜單' })).toBeNull();
  expect(writes().map((call) => call[0])).toEqual([`${base}/settings`, `${base}/initial-menu`]);
  expect(writes()[1][2].items).toEqual([{ name: '蔬食飯', description: '', priceMinor: 95, initialStock: 20, allergens: ['大豆', '芝麻'] }]);
});

it('allows a review of blockers and shows only saved values in the final opening summary', async () => {
  current = { ...current, managerConfirmed: true, termsVersion: 'merchant-terms-v1', publishedMenuItems: 2, missingRequirements: [] };
  await open();
  select('營運設定');
  fireEvent.click(screen.getByLabelText('內用'));
  select('確認開店');
  const saved = screen.getByLabelText('已儲存的門市資料');
  expect(within(saved).getByText('自取')).toBeTruthy();
  expect(within(saved).queryByText('自取、內用')).toBeNull();
  expect(within(saved).getByText('2 項')).toBeTruthy();
  expect(screen.getByRole('heading', { name: '尚有啟用條件未完成' })).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '確認公開門市' }).disabled).toBe(true);
  expect(writes()).toEqual([]);
});

it.each([false, true])('confirms the actual opening outcome with platform ordering enabled=%s', async (enabled) => {
  vi.stubEnv('NEXT_PUBLIC_ONLINE_ORDERING', String(enabled));
  current = { ...current, managerConfirmed: true, termsVersion: 'merchant-terms-v1', publishedMenuItems: 1, missingRequirements: [] };
  await open();
  const label = enabled ? '確認啟用門市' : '確認公開門市';
  const opening = screen.getByRole<HTMLButtonElement>('button', { name: label });
  expect(opening.disabled).toBe(true);
  const confirmation = screen.getByRole('checkbox', { name: enabled
    ? '我已確認門市、營運方式及菜單，現在開店接單'
    : '我已確認門市、營運方式及菜單，現在公開門市' });
  expect(writes()).toEqual([]);
  fireEvent.click(confirmation);
  fireEvent.click(opening);
  await screen.findByText(enabled ? '門市已開放接單' : '門市已公開');
  if (!enabled) expect(screen.queryByText('門市已開放接單')).toBeNull();
  expect(writes()).toEqual([[`${base}/activate`, 'opening-context', {}, undefined]]);
});

it('retains the menu draft after a failed refresh and cannot submit from the selected step', async () => {
  await open();
  select('建立菜單');
  fillMenu();
  fireEvent.click(screen.getByLabelText(/我已確認品項、元售價/));
  request.mockRejectedValueOnce(new NuniError(503, 'UNAVAILABLE'));
  fireEvent.click(screen.getByRole('button', { name: '重新讀取門市狀態' }));
  await screen.findByRole('alert');
  const submit = screen.getByRole<HTMLButtonElement>('button', { name: '確認建立菜單' });
  expect(submit.disabled).toBe(true);
  expect(screen.getByRole<HTMLInputElement>('textbox', { name: '品項 1 名稱' }).value).toBe('蔬食飯');
  fireEvent.click(submit);
  expect(writes()).toEqual([]);
});

it('keeps an inconsistent unactivated workspace read-only even when a form is submitted directly', async () => {
  current = { ...current, merchantStatus: 'active', locationStatus: 'open', publicAccess: true };
  await open();
  expect(screen.getByRole('alert').textContent).toContain('門市狀態需要確認');
  select('營運設定');
  const settings = screen.getByRole<HTMLButtonElement>('button', { name: '儲存營運設定' });
  expect(settings.disabled).toBe(true);
  fireEvent.submit(settings.closest('form')!);
  select('建立菜單');
  const menu = screen.getByRole<HTMLButtonElement>('button', { name: '確認建立菜單' });
  expect(menu.disabled).toBe(true);
  fireEvent.submit(menu.closest('form')!);
  select('確認開店');
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '確認公開門市' }).disabled).toBe(true);
  expect(writes()).toEqual([]);
});

it('explains incomplete saved settings even when a legacy detail omits its requirement list', async () => {
  current = { ...current, managerConfirmed: true, termsVersion: 'outdated-terms', publishedMenuItems: 1 };
  delete current.missingRequirements;
  await open();
  select('確認開店');
  expect(screen.getByRole('heading', { name: '尚有啟用條件未完成' })).toBeTruthy();
  expect(screen.getByRole<HTMLButtonElement>('button', { name: '確認公開門市' }).disabled).toBe(true);
  expect(screen.getByRole('button', { name: '繼續營運設定' })).toBeTruthy();
  expect(writes()).toEqual([]);
});
