import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AdminMerchantOnBehalf } from './AdminMerchantOnBehalf';

const context = 'a'.repeat(43);
const school = (tenantId: string, displayName: string, lifecycle: string) => ({
  kind: 'tenant',
  applicationId: null,
  tenantId,
  displayName,
  emailDomain: `${tenantId}.edu.tw`,
  lifecycle,
  description: '',
  modules: { leave: false, identity: false, food: true },
  peopleCount: 1,
  merchantCount: 0,
});
const schools = [
  school('school-one', '第一學校', 'open'),
  school('school-two', '第二學校', 'provisioned'),
  school('school-three', '第三學校', 'suspended'),
];
const filed = {
  tenantId: 'school-one',
  tenantName: '第一學校',
  applicationId: 'app-9',
  brandName: '青禾便當',
  locationName: '青禾便當一店',
  contactName: '王小明',
  contactEmail: 'owner@shop.example',
  state: 'submitted',
  version: 1,
  submittedAt: '2026-12-07T01:02:03.000Z',
};
const fetcher = vi.fn();
function ok(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}
function posts() {
  return fetcher.mock.calls.filter(([, options]) => options?.method === 'POST');
}
/** What the form reads unless a test says otherwise. */
function reads(url: string, campuses = [{ id: 'main', name: '主校區' }]) {
  if (url.endsWith('/merchant-onboarding'))
    return ok({ tenantId: url.split('/').at(-2), open: true, note: '', campuses });
  return ok({ schools });
}
function fill(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
}
async function fillAll() {
  fireEvent.click(screen.getByRole('button', { name: '替店家填寫申請' }));
  fill('店家的 Google 登入信箱', ' owner@shop.example ');
  await waitFor(() => expect(screen.getByRole('option', { name: '第一學校' })).toBeTruthy());
  fill('申請的學校', 'school-one');
  await screen.findByLabelText('校區／營運區域');
  fill('校區／營運區域', 'main');
  fill('登記名稱／負責單位', '青禾餐飲有限公司');
  fill('對外品牌名稱', ' 青禾便當 ');
  fill('門市／櫃位名稱', '青禾便當一店');
  fill('實際營業地址或校內位置', '學生餐廳 1 樓');
  fill('聯絡人', '王小明');
  fill('聯絡信箱', 'owner@shop.example');
  fill('聯絡電話', '0912345678');
}

beforeEach(() => {
  fetcher.mockReset().mockImplementation(async (url: string) => reads(url));
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** 確認內容 → 我已核對內容 → 代送正式申請（R284D–R286D）。 */
function sendReviewed() {
  fireEvent.click(screen.getByRole('button', { name: '確認內容' }));
  expect(screen.getByRole('heading', { name: '確認代店家申請：聯絡與服務' })).toBeTruthy();
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '代送正式申請' }));
}

it('asks for nothing until the operator starts an application', () => {
  render(<AdminMerchantOnBehalf context={context} onFiled={vi.fn()} />);
  expect(screen.getByRole('heading', { name: '代店家送出申請' })).toBeTruthy();
  expect(screen.getByText(/店家要先用那個帳號登入 nuni 一次/)).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
});

it('files the application under the store’s own account and sends it to review', async () => {
  fetcher.mockImplementation(async (url: string, options: RequestInit) =>
    options?.method === 'POST' ? ok(filed) : reads(url),
  );
  const onFiled = vi.fn();
  render(<AdminMerchantOnBehalf context={context} onFiled={onFiled} />);
  await fillAll();
  // A closed school cannot take a new store.
  expect(screen.queryByRole('option', { name: '第三學校' })).toBeNull();
  expect(screen.getByRole('option', { name: '第二學校' })).toBeTruthy();
  sendReviewed();
  expect(await screen.findByRole('heading', { name: '正式申請已代送' })).toBeTruthy();
  expect((await screen.findByRole('status')).textContent).toContain(
    '已替「青禾便當／青禾便當一店」送出申請。請在上方「待審店家」核准；核准後店家用 owner@shop.example 登入「店家」頁就能開始設定。',
  );
  expect(onFiled).toHaveBeenCalledTimes(1);
  const [url, options] = posts()[0];
  expect(url).toBe('/api/platform-admin/merchants/applications/on-behalf');
  const body = JSON.parse(options.body);
  expect(body).toMatchObject({
    applicantEmail: 'owner@shop.example',
    tenantId: 'school-one',
    campusId: 'main',
    businessKind: 'company',
    legalName: '青禾餐飲有限公司',
    brandName: '青禾便當',
    locationName: '青禾便當一店',
    operatingAddress: '學生餐廳 1 樓',
    contactName: '王小明',
    contactEmail: 'owner@shop.example',
    contactPhone: '0912345678',
    serviceModes: ['pickup'],
  });
  // Blank optional numbers are left out instead of being sent empty.
  expect(body).not.toHaveProperty('businessRegistrationNumber');
  expect(body).not.toHaveProperty('foodBusinessRegistrationNumber');
  expect(body.idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
  // The form closes so the same store is not filed twice by accident.
  expect(screen.queryByLabelText('對外品牌名稱')).toBeNull();
});

it('tells the operator to have the store sign in first when the account does not exist', async () => {
  fetcher.mockImplementation(async (url: string, options: RequestInit) =>
    options?.method === 'POST'
      ? ok({ error: 'MERCHANT_APPLICANT_ACCOUNT_NOT_FOUND' }, 404)
      : reads(url),
  );
  const onFiled = vi.fn();
  render(<AdminMerchantOnBehalf context={context} onFiled={onFiled} />);
  await fillAll();
  sendReviewed();
  expect((await screen.findByRole('alert')).textContent).toBe(
    '找不到這個信箱的帳號。請店家先到登入頁用這個 Google 帳號登入一次，再回來送出。',
  );
  expect(onFiled).not.toHaveBeenCalled();
  // What was typed is still there, and a retry is the same request.
  expect((screen.getByLabelText('對外品牌名稱') as HTMLInputElement).value).toBe(' 青禾便當 ');
  expect(screen.getByRole('heading', { name: '代店家申請：聯絡與服務未完成' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '正式申請已代送' })).toBeNull();
  sendReviewed();
  await waitFor(() => expect(posts()).toHaveLength(2));
  expect(JSON.parse(posts()[1][1].body).idempotencyKey).toBe(
    JSON.parse(posts()[0][1].body).idempotencyKey,
  );
});

it('cannot be sent without a store account, a campus and a way to serve', async () => {
  render(<AdminMerchantOnBehalf context={context} onFiled={vi.fn()} />);
  await fillAll();
  const submit = screen.getByRole('button', { name: '確認內容' }) as HTMLButtonElement;
  expect(submit.disabled).toBe(false);
  fill('店家的 Google 登入信箱', 'owner');
  expect(submit.disabled).toBe(true);
  fill('店家的 Google 登入信箱', 'owner@shop.example');
  fireEvent.click(screen.getByLabelText('外帶自取'));
  expect(submit.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('內用'));
  expect(submit.disabled).toBe(false);
  fill('校區／營運區域', '');
  expect(submit.disabled).toBe(true);
  expect(posts()).toHaveLength(0);
});

it('says so when the school has no campus a store could choose', async () => {
  fetcher.mockImplementation(async (url: string) => reads(url, []));
  render(<AdminMerchantOnBehalf context={context} onFiled={vi.fn()} />);
  fireEvent.click(screen.getByRole('button', { name: '替店家填寫申請' }));
  await waitFor(() => expect(screen.getByRole('option', { name: '第二學校' })).toBeTruthy());
  fill('申請的學校', 'school-two');
  expect((await screen.findByRole('alert')).textContent).toContain(
    '這所學校還沒有可供店家選擇的校區，無法送出申請。',
  );
  expect(
    (screen.getByRole('button', { name: '確認內容' }) as HTMLButtonElement).disabled,
  ).toBe(true);
});

it('reports an unsent application and confirms before discarding it', async () => {
  const onDraftChange = vi.fn();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  render(
    <AdminMerchantOnBehalf context={context} onFiled={vi.fn()} onDraftChange={onDraftChange} />,
  );
  fireEvent.click(screen.getByRole('button', { name: '替店家填寫申請' }));
  fill('對外品牌名稱', '青禾便當');
  await waitFor(() => expect(onDraftChange).toHaveBeenLastCalledWith(true));
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(confirm).toHaveBeenCalledTimes(1);
  expect((screen.getByLabelText('對外品牌名稱') as HTMLInputElement).value).toBe('青禾便當');
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  await waitFor(() => expect(onDraftChange).toHaveBeenLastCalledWith(false));
  expect(screen.queryByLabelText('對外品牌名稱')).toBeNull();
});
