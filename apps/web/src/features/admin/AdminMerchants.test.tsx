import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AdminMerchants } from './AdminMerchants';

const context = 'a'.repeat(43);
const store = {
  tenantId: 'school-one',
  tenantName: '第一學校',
  locationId: 'loc-1',
  locationName: '資訊展示店',
  merchantMode: 'info_only',
  merchantModeLabel: '僅資訊',
  sourceLabel: '平台建檔',
  sourceUpdatedAt: null,
  published: true,
  locationStatus: 'open',
  publicAccess: true,
};

function merchantsPayload() {
  return {
    interest: [
      {
        id: 'interest-1',
        brandName: '意向咖啡',
        schoolName: '第一學校',
        contactName: '意向聯絡人',
        contactEmail: 'interest-secret@example.test',
        note: null,
        state: 'submitted',
        createdAt: '2026-01-02T03:04:05.000Z',
        decidedAt: null,
      },
      {
        id: 'interest-2',
        brandName: '舊意向茶舖',
        schoolName: '第一學校',
        contactName: '茶舖聯絡人',
        contactEmail: 'tea-secret@example.test',
        note: null,
        state: 'rejected',
        createdAt: '2025-12-02T03:04:05.000Z',
        decidedAt: '2025-12-03T03:04:05.000Z',
      },
    ],
    applications: [
      {
        tenantId: 'school-one',
        tenantName: '第一學校',
        applicationId: 'app-1',
        brandName: '進件食堂',
        locationName: '一樓窗口',
        contactName: '進件聯絡人',
        contactEmail: 'app-secret@example.test',
        state: 'submitted',
        version: 1,
        submittedAt: '2026-01-03T03:04:05.000Z',
      },
      {
        tenantId: 'school-one',
        tenantName: '第一學校',
        applicationId: 'app-2',
        brandName: '已核准麵店',
        locationName: '二樓窗口',
        contactName: '麵店聯絡人',
        contactEmail: 'noodle-secret@example.test',
        state: 'approved',
        version: 3,
        submittedAt: '2025-12-03T03:04:05.000Z',
      },
    ],
    catalog: [store],
    honesty: '',
  };
}

function ok(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const fetcher = vi.fn();
function posts() {
  return fetcher.mock.calls.filter(([, options]) => options?.method === 'POST');
}

beforeEach(() => {
  fetcher.mockReset().mockImplementation(async () => ok(merchantsPayload()));
  vi.stubGlobal('fetch', fetcher);
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('lists the stores students can see and keeps undecided applications in the review queue', async () => {
  const onReview = vi.fn();
  render(<AdminMerchants context={context} suspended={false} onReview={onReview} />);
  await screen.findByText('資訊展示店 · 第一學校');
  expect(screen.getByText('僅資訊展示，不可點餐')).toBeTruthy();
  // Two cases still wait for a decision; they are counted here but decided elsewhere.
  expect(screen.getByText(/有 2 筆店家申請等待審核。/)).toBeTruthy();
  expect(screen.queryByText(/意向咖啡/)).toBeNull();
  expect(screen.queryByText(/進件食堂/)).toBeNull();
  expect(screen.queryByRole('button', { name: /核准|拒絕/ })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '前往店家申請' }));
  expect(onReview).toHaveBeenCalledOnce();
  // History keeps what was decided, with contact details one click away.
  const decided = within(screen.getByRole('region', { name: '已處理的正式申請' }));
  expect(decided.getByText('已核准麵店／二樓窗口')).toBeTruthy();
  expect(screen.queryByText(/noodle-secret@example.test/)).toBeNull();
  fireEvent.click(decided.getByRole('button', { name: '查看聯絡' }));
  expect(decided.getByText('聯絡人：麵店聯絡人 · noodle-secret@example.test')).toBeTruthy();
  expect(
    within(screen.getByRole('region', { name: '已處理的合作意向' })).getByText(
      '舊意向茶舖 · 第一學校',
    ),
  ).toBeTruthy();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0][0]).toBe('/api/platform-admin/merchants');
});

it('filters by the words shown on screen', async () => {
  render(<AdminMerchants context={context} suspended={false} />);
  await screen.findByText('資訊展示店 · 第一學校');
  const input = screen.getByLabelText('篩選店家');
  fireEvent.change(input, { target: { value: '未通過' } });
  fireEvent.submit(input.closest('form')!);
  expect(screen.getByText('舊意向茶舖 · 第一學校')).toBeTruthy();
  expect(screen.queryByText('資訊展示店 · 第一學校')).toBeNull();
  expect(screen.getByText('沒有符合篩選條件的店家。')).toBeTruthy();
  expect(screen.getByText('沒有符合篩選條件的申請。')).toBeTruthy();
  fireEvent.change(input, { target: { value: '營業中' } });
  fireEvent.submit(input.closest('form')!);
  expect(screen.getByText('資訊展示店 · 第一學校')).toBeTruthy();
  expect(screen.queryByText('舊意向茶舖 · 第一學校')).toBeNull();
});

/** 調整 → 核對 → 確認（Figma R310D–R311D）。 */
async function adjustStore(
  name: string,
  change: { publish?: boolean; mode?: string },
  scope: Pick<typeof screen, 'findByRole' | 'getByRole' | 'getByLabelText'> = screen,
) {
  fireEvent.click(await scope.findByRole('button', { name: `調整${name}的服務方式` }));
  if (change.mode) fireEvent.change(scope.getByLabelText(`${name}的服務方式`), { target: { value: change.mode } });
  if (change.publish !== undefined) fireEvent.click(scope.getByRole('switch', { name: `${name}公開於店家目錄` }));
  fireEvent.click(scope.getByRole('button', { name: '確認內容' }));
  fireEvent.click(scope.getByLabelText('我已核對內容'));
  fireEvent.click(scope.getByRole('button', { name: '確認調整' }));
}

it('takes a store off the student pages and puts it back', async () => {
  fetcher.mockImplementation(async (url: string, options?: RequestInit) =>
    options?.method === 'POST'
      ? ok({ ...store, published: JSON.parse(String(options.body)).published })
      : ok(merchantsPayload()),
  );
  render(<AdminMerchants context={context} suspended={false} />);
  fireEvent.click(await screen.findByRole('button', { name: '調整資訊展示店的服務方式' }));
  fireEvent.click(screen.getByRole('switch', { name: '資訊展示店公開於店家目錄' }));
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  // 核對前不送出
  expect(screen.getByRole('button', { name: '確認調整' })).toHaveProperty('disabled', true);
  expect(posts()).toHaveLength(0);
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '確認調整' }));
  await screen.findByText('「資訊展示店」已下架，學生暫時看不到。');
  expect(await screen.findByTestId('merchant-catalog-done')).toBeTruthy();
  expect(posts()[0][0]).toBe('/api/platform-admin/merchants/locations/school-one/loc-1/publish');
  expect(JSON.parse(posts()[0][1].body)).toEqual({ published: false });
  expect(screen.getByText('未公開')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回店家目錄' }));
  await adjustStore('資訊展示店', { publish: true });
  await screen.findByText('「資訊展示店」已公開，學生現在看得到。');
  expect(JSON.parse(posts()[1][1].body)).toEqual({ published: true });
});

it('changes how a store serves students', async () => {
  fetcher.mockImplementation(async (url: string, options?: RequestInit) =>
    options?.method === 'POST'
      ? ok({ ...store, merchantMode: 'full', merchantModeLabel: '完整服務' })
      : ok(merchantsPayload()),
  );
  render(<AdminMerchants context={context} suspended={false} />);
  fireEvent.click(await screen.findByRole('button', { name: '調整資訊展示店的服務方式' }));
  const mode = screen.getByLabelText('資訊展示店的服務方式') as HTMLSelectElement;
  expect(mode.value).toBe('info_only');
  expect(
    within(mode)
      .getAllByRole('option')
      .map((option) => option.textContent),
  ).toEqual([
    '完整服務（學生目前只能看菜單）',
    '外連點餐（連到店家自己的頁面）',
    '僅顯示資訊（不可點餐）',
  ]);
  fireEvent.change(mode, { target: { value: 'full' } });
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '確認調整' }));
  await screen.findByText('已更新「資訊展示店」的服務方式。');
  expect(posts()[0][0]).toBe('/api/platform-admin/merchants/locations/school-one/loc-1/mode');
  expect(JSON.parse(posts()[0][1].body)).toEqual({ merchantMode: 'full' });
  expect(await screen.findByTestId('merchant-catalog-done')).toBeTruthy();
  expect(screen.getByText('完整服務；學生目前只能看菜單')).toBeTruthy();
  expect(screen.getByText('只能看菜單，不能線上點餐')).toBeTruthy();
});

it('names full service as orderable only while platform ordering is on', async () => {
  vi.stubEnv('NEXT_PUBLIC_ONLINE_ORDERING', 'true');
  fetcher.mockImplementation(async (url: string, options?: RequestInit) =>
    options?.method === 'POST'
      ? ok({ ...store, merchantMode: 'full', merchantModeLabel: '完整服務' })
      : ok(merchantsPayload()),
  );
  render(<AdminMerchants context={context} suspended={false} />);
  fireEvent.click(await screen.findByRole('button', { name: '調整資訊展示店的服務方式' }));
  const mode = screen.getByLabelText('資訊展示店的服務方式') as HTMLSelectElement;
  expect(
    within(mode)
      .getAllByRole('option')
      .map((option) => option.textContent),
  ).toEqual(['完整服務（可線上點餐）', '外連點餐（連到店家自己的頁面）', '僅顯示資訊（不可點餐）']);
  fireEvent.change(mode, { target: { value: 'full' } });
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  expect(screen.getByText('可線上點餐，依營業狀態')).toBeTruthy();
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '確認調整' }));
  await screen.findByText('完整服務，接單依開通與營業狀態');
});

it('leads to the school page when an open school needs a proxy session first', async () => {
  fetcher.mockImplementation(async (url: string, options?: RequestInit) =>
    options?.method === 'POST'
      ? ok({ error: 'SCHOOL_OPS_PROXY_REQUIRED' }, 403)
      : ok(merchantsPayload()),
  );
  const onSchool = vi.fn();
  render(<AdminMerchants context={context} suspended={false} onSchool={onSchool} />);
  await adjustStore('資訊展示店', { publish: false });
  expect((await screen.findAllByRole('alert'))[0].textContent).toBe(
    '代操作已到期或尚未開始，請先開始代操作再試一次。',
  );
  // Nothing changed: the form keeps what was entered and says it did not finish.
  expect(screen.getByText('調整店家服務方式未完成')).toBeTruthy();
  expect(screen.queryByText('店家目錄已更新')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '到第一學校開始代操作' }));
  expect(onSchool).toHaveBeenCalledWith('school-one');
});

it('does not offer the proxy shortcut for an unrelated failure', async () => {
  fetcher.mockImplementation(async (url: string, options?: RequestInit) =>
    options?.method === 'POST' ? ok({}, 503) : ok(merchantsPayload()),
  );
  render(<AdminMerchants context={context} suspended={false} onSchool={vi.fn()} />);
  await adjustStore('資訊展示店', { publish: false });
  await screen.findAllByRole('alert');
  expect(screen.queryByRole('button', { name: /開始代操作/ })).toBeNull();
});

it('reads the list again instead of trusting an answer about another store', async () => {
  fetcher.mockImplementation(async (url: string, options?: RequestInit) =>
    options?.method === 'POST'
      ? ok({ ...store, locationId: 'loc-2', published: false })
      : ok(merchantsPayload()),
  );
  render(<AdminMerchants context={context} suspended={false} />);
  await adjustStore('資訊展示店', { publish: false });
  await waitFor(() =>
    expect(fetcher.mock.calls.filter(([, options]) => options?.method === 'GET')).toHaveLength(2),
  );
  expect(screen.queryByText(/已下架/)).toBeNull();
  expect(screen.queryByText('店家目錄已更新')).toBeNull();
});

it('cannot publish a store that has been suspended, and leaves odd records read-only', async () => {
  fetcher.mockImplementation(async () =>
    ok({
      ...merchantsPayload(),
      interest: [],
      applications: [],
      catalog: [
        { ...store, published: false, locationStatus: 'suspended' },
        { ...store, locationId: 'not a safe id', locationName: '舊資料店' },
      ],
    }),
  );
  render(<AdminMerchants context={context} suspended={false} onReview={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '調整資訊展示店的服務方式' }));
  const publish = screen.getByRole('switch', { name: '資訊展示店公開於店家目錄' });
  expect(publish).toHaveProperty('disabled', true);
  expect(publish.getAttribute('title')).toBe('已停用的店家不能公開');
  expect(screen.getByText('已停用')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '調整舊資料店的服務方式' })).toBeNull();
  expect(screen.queryByText(/等待審核/)).toBeNull();
  expect(screen.getByText('還沒有處理過的正式申請。')).toBeTruthy();
  expect(screen.getByText('還沒有處理過的合作意向。')).toBeTruthy();
});

it('does not turn a load failure into an empty directory', async () => {
  fetcher.mockImplementation(async () => ok({}, 503));
  render(<AdminMerchants context={context} suspended={false} />);
  await screen.findByRole('alert');
  expect(screen.queryByText(/目前還沒有任何店家/)).toBeNull();
  expect(screen.queryByLabelText('篩選店家')).toBeNull();
  fetcher.mockImplementation(async () => ok({ ...merchantsPayload(), catalog: [] }));
  fireEvent.click(screen.getByRole('button', { name: '重新讀取店家' }));
  await screen.findByText('目前還沒有任何店家。店家申請核准並完成門市設定後，會出現在這裡。');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('reads nothing while the session is being revalidated', () => {
  render(<AdminMerchants context={context} suspended />);
  expect(fetcher).not.toHaveBeenCalled();
});

it('says which part was saved when the mode write lands but the publish write does not', async () => {
  fetcher.mockImplementation(async (url: string, options?: RequestInit) => {
    if (options?.method !== 'POST') return ok(merchantsPayload());
    return url.endsWith('/mode')
      ? ok({ ...store, merchantMode: 'full', merchantModeLabel: '完整服務' })
      : ok({}, 503);
  });
  render(<AdminMerchants context={context} suspended={false} />);
  fireEvent.click(await screen.findByRole('button', { name: '調整資訊展示店的服務方式' }));
  fireEvent.change(screen.getByLabelText('資訊展示店的服務方式'), { target: { value: 'full' } });
  fireEvent.click(screen.getByRole('switch', { name: '資訊展示店公開於店家目錄' }));
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '確認調整' }));
  expect(await screen.findByText('服務方式已更新；公開於店家目錄的變更未完成。')).toBeTruthy();
  expect(screen.getByText('調整店家服務方式未完成')).toBeTruthy();
  expect(screen.queryByTestId('merchant-catalog-done')).toBeNull();
});
