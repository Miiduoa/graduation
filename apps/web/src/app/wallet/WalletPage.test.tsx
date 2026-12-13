import type { ReactNode } from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterAll, beforeAll, afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WalletPage } from './WalletPage';
import { loadWallet, paymentCsv, walletEnabled } from './wallet';

const mocks = vi.hoisted(() => ({
  user: { uid: 'alice', isAnonymous: false } as null | { uid: string; isAnonymous: boolean },
  school: 'pu',
  wallet: vi.fn(),
  history: vi.fn(),
  pendingLogout: false,
  emulator: false,
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: mocks.user, loading: false, error: null }),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useSelectedSchool: () => ({
    selectedSchool: { id: mocks.school, name: '我的學校' },
    selectedSchoolId: mocks.school,
    catalogStatus: 'ready',
  }),
}));
vi.mock('@/features/nuni/Session', () => ({
  useOptionalNuniSession: () => ({ pendingLogout: mocks.pendingLogout }),
}));
vi.mock('@/lib/firebase', () => ({
  getDb: () => ({}),
  getAuth: () => ({ currentUser: mocks.user }),
  isFirebaseConfigured: () => true,
  isEmulatorTestEnv: () => mocks.emulator,
}));
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...parts: string[]) => parts.join('/'),
  collection: (_db: unknown, ...parts: string[]) => parts.join('/'),
  query: (...parts: unknown[]) => parts,
  orderBy: (...parts: string[]) => parts.join(' '),
  limit: (limit: number) => limit,
  getDocFromServer: mocks.wallet,
  getDocsFromServer: mocks.history,
}));

const originalShow = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'showModal');
const originalClose = Object.getOwnPropertyDescriptor(HTMLDialogElement.prototype, 'close');
beforeAll(() => {
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.open = true;
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value(this: HTMLDialogElement) {
      this.open = false;
    },
  });
});
afterAll(() => {
  if (originalShow) Object.defineProperty(HTMLDialogElement.prototype, 'showModal', originalShow);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal');
  if (originalClose) Object.defineProperty(HTMLDialogElement.prototype, 'close', originalClose);
  else Reflect.deleteProperty(HTMLDialogElement.prototype, 'close');
});

const scope = { userId: 'alice', schoolId: 'pu' };
const metadata = { fromCache: false, hasPendingWrites: false };
const wallet = (data: Record<string, unknown> | null) => ({
  exists: () => !!data,
  data: () => data,
  metadata,
});
const first = {
  ...scope,
  amount: 75,
  currency: 'TWD',
  description: '午餐',
  merchantName: '校園餐廳',
  createdAt: '2026-12-01T01:00:00Z',
  type: 'payment',
  status: 'completed',
};
const history = (rows: Record<string, unknown>[]) => ({
  metadata,
  docs: rows.map((row, index) => ({ id: 'TX-' + index, data: () => row })),
});
function click(label: string | RegExp) {
  fireEvent.click(screen.getByRole('button', { name: label }));
}
function change(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

beforeEach(() => {
  vi.stubEnv('NEXT_PUBLIC_FEATURE_PAYMENTS', 'true');
  vi.stubEnv('NEXT_PUBLIC_RELEASED_SCHOOL_IDS', 'pu,school-b');
  mocks.user = { uid: 'alice', isAnonymous: false };
  mocks.school = 'pu';
  mocks.pendingLogout = false;
  mocks.emulator = false;
  mocks.wallet
    .mockReset()
    .mockResolvedValue(wallet({ available: 500, pending: 5, currency: 'TWD' }));
  mocks.history
    .mockReset()
    .mockResolvedValue(
      history([
        first,
        { ...first, description: '退款款項', amount: 20, type: 'refund', createdAt: 'unknown' },
        { ...first, description: '待扣款', amount: 35, status: 'pending' },
      ]),
    );
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, 'canShare');
  Reflect.deleteProperty(navigator, 'share');
});

it('stays closed without an explicit switch and released campus, without sending any financial read', async () => {
  vi.stubEnv('NEXT_PUBLIC_FEATURE_PAYMENTS', undefined);
  const view = render(<WalletPage />);
  expect(screen.getByText('校園支付尚未開通')).toBeTruthy();
  expect(walletEnabled('pu')).toBe(false);
  vi.stubEnv('NEXT_PUBLIC_FEATURE_PAYMENTS', 'true');
  vi.stubEnv('NEXT_PUBLIC_RELEASED_SCHOOL_IDS', undefined);
  view.rerender(<WalletPage />);
  expect(screen.getByText('校園支付尚未開通')).toBeTruthy();
  await expect(loadWallet(scope)).rejects.toThrow();
  expect(mocks.wallet).not.toHaveBeenCalled();
  expect(mocks.history).not.toHaveBeenCalled();
});

it('requires a signed-in school user and rejects anonymous users, demo storage and another person’s path', async () => {
  mocks.user = null;
  render(<WalletPage />);
  expect(screen.getByText('登入後查看錢包')).toBeTruthy();
  expect(screen.getByRole('link', { name: '登入 TronClass' }).getAttribute('href')).toContain(
    'wallet',
  );
  mocks.user = { uid: 'alice', isAnonymous: true };
  await expect(loadWallet(scope)).rejects.toThrow();
  mocks.user = { uid: 'bob', isAnonymous: false };
  await expect(loadWallet(scope)).rejects.toThrow();
  mocks.emulator = true;
  await expect(loadWallet({ ...scope, userId: 'bob' })).rejects.toThrow();
  expect(mocks.wallet).not.toHaveBeenCalled();
});

it('reads the current school from the server, normalizes debits, and leaves missing wallet balances and times unknown', async () => {
  mocks.wallet.mockResolvedValueOnce(wallet(null));
  const data = await loadWallet(scope);
  expect(mocks.wallet).toHaveBeenCalledWith('users/alice/schools/pu/wallet/balance');
  expect(mocks.history).toHaveBeenCalledWith([
    'users/alice/schools/pu/transactions',
    'createdAt desc',
    100,
  ]);
  expect(data.balance).toBeNull();
  expect(data.transactions.map((row) => row.amount)).toEqual([-75, 20, -35]);
  expect(data.transactions[1].createdAt).toBeNull();
});

it.each([
  { schoolId: 'other' },
  { userId: 'bob' },
  { uid: 'bob' },
  { currency: 'USD' },
  { amount: NaN },
  { amount: '3' },
  { type: 'mystery' },
  { status: 'unknown' },
])('rejects an inconsistent ledger row %j', async (patch) => {
  mocks.history.mockResolvedValueOnce(history([{ ...first, ...patch }]));
  await expect(loadWallet(scope)).rejects.toThrow();
});

it('rejects invalid wallet amounts, cached results, and responses for a previous session', async () => {
  mocks.wallet.mockResolvedValueOnce(wallet({ available: -1, currency: 'TWD' }));
  await expect(loadWallet(scope)).rejects.toThrow();
  mocks.history.mockResolvedValueOnce({
    ...history([]),
    metadata: { ...metadata, fromCache: true },
  });
  await expect(loadWallet(scope)).rejects.toThrow();
  const pending = loadWallet(scope);
  mocks.user = { uid: 'alice', isAnonymous: false };
  await expect(pending).rejects.toThrow();
});

it('can search by merchant and id, filter by type and status, view details, and only sums completed expenses', async () => {
  render(<WalletPage />);
  expect(await screen.findByText('NT$500')).toBeTruthy();
  expect(screen.getByText('NT$75')).toBeTruthy();
  change('搜尋交易紀錄', '餐廳');
  change('交易類型', 'refund');
  expect(screen.getByText('退款款項')).toBeTruthy();
  expect(screen.queryByText('午餐')).toBeNull();
  change('交易狀態', 'pending');
  expect(screen.getByText('找不到符合的交易。')).toBeTruthy();
  click('清除篩選');
  change('搜尋交易紀錄', 'tx-0');
  click(/午餐/);
  const detail = within(screen.getByRole('dialog', { name: '交易詳情' }));
  expect(detail.getByText('TX-0')).toBeTruthy();
  expect(detail.getByText('−NT$75')).toBeTruthy();
  expect(detail.getByText('校園餐廳')).toBeTruthy();
  expect(detail.getByText('2026/12/1 上午9:00:00')).toBeTruthy();
});

it('removes modal and records immediately on school or identity changes and ignores a late response', async () => {
  const view = render(<WalletPage />);
  await screen.findByText('午餐');
  click(/午餐/);
  let resolve: (result: ReturnType<typeof history>) => void = () => {};
  mocks.history.mockImplementationOnce(
    () =>
      new Promise((done) => {
        resolve = done;
      }),
  );
  mocks.school = 'school-b';
  view.rerender(<WalletPage />);
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('午餐')).toBeNull();
  mocks.history.mockResolvedValueOnce(history([]));
  mocks.wallet.mockResolvedValueOnce(wallet(null));
  mocks.user = { uid: 'bob', isAnonymous: false };
  view.rerender(<WalletPage />);
  expect(await screen.findByText('尚無本校錢包資料')).toBeTruthy();
  await act(async () =>
    resolve(history([{ ...first, schoolId: 'school-b', description: '舊帳號資料' }])),
  );
  expect(screen.queryByText('舊帳號資料')).toBeNull();
  expect(screen.queryByText('NT$0')).toBeNull();
  mocks.pendingLogout = true;
  view.rerender(<WalletPage />);
  expect(screen.queryByText('尚無本校錢包資料')).toBeNull();
});

it('shows failure separately from an empty account and can retry', async () => {
  mocks.history.mockRejectedValueOnce(new Error('private'));
  render(<WalletPage />);
  expect(await screen.findByText('暫時無法讀取錢包')).toBeTruthy();
  expect(screen.queryByText('private')).toBeNull();
  click('重新讀取錢包');
  expect(await screen.findByText('午餐')).toBeTruthy();
});

it('quotes fields, blocks spreadsheet expressions, and never changes numeric debit signs', async () => {
  const data = await loadWallet(scope);
  const csv = paymentCsv([{ ...data.transactions[0], title: '  =item,"x"', merchant: '＠data' }]);
  expect(csv.startsWith('\uFEFF')).toBe(true);
  expect(csv).toContain(`"TX-0","'  =item,""x""","-75"`);
  expect(csv).toContain(`"'＠data"`);
  expect(csv).not.toContain('alice');
});

it('shares a file only on an explicit second action and handles unsupported devices, cancellations and export failures', async () => {
  const share = vi
    .fn()
    .mockRejectedValueOnce(new DOMException('Cancelled', 'AbortError'))
    .mockRejectedValueOnce(new Error('fault'))
    .mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'share', { configurable: true, value: share });
  Object.defineProperty(navigator, 'canShare', {
    configurable: true,
    value: vi.fn().mockReturnValueOnce(false).mockReturnValue(true),
  });
  render(<WalletPage />);
  await screen.findByText('午餐');
  change('搜尋交易紀錄', '午餐');
  click('匯出已載入紀錄');
  expect((screen.getByLabelText('匯出範圍') as HTMLSelectElement).value).toBe('filtered');
  expect(share).not.toHaveBeenCalled();
  click('分享 CSV 檔案');
  expect(await screen.findByText(/這台裝置無法分享/)).toBeTruthy();
  click('分享 CSV 檔案');
  expect(await screen.findByText('已取消分享。')).toBeTruthy();
  click('分享 CSV 檔案');
  expect(await screen.findByText(/交易紀錄匯出失敗/)).toBeTruthy();
  click('分享 CSV 檔案');
  expect(await screen.findByText('已結束分享。')).toBeTruthy();
  const file = share.mock.calls[2][0].files[0];
  expect(file.type).toBe('text/csv');
  expect(file.name).toBe('campus-payments.csv');
  expect(file.size).toBe(
    new Blob([paymentCsv((await loadWallet(scope)).transactions.slice(0, 1))]).size,
  );
  mocks.user = { uid: 'bob', isAnonymous: false };
  click('分享 CSV 檔案');
  expect(await screen.findByText(/交易紀錄匯出失敗/)).toBeTruthy();
  expect(share).toHaveBeenCalledTimes(3);
});
