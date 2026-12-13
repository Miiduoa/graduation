import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AdminSchoolStoreOnboarding } from './AdminSchoolStoreOnboarding';

const context = 'a'.repeat(43);
const closed = { tenantId: 'school-one', open: false, note: '', campuses: [] };
const opened = {
  tenantId: 'school-one',
  open: true,
  note: '歡迎校內攤商',
  campuses: [{ id: 'main', name: '主校區' }],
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
function show(props: Partial<Parameters<typeof AdminSchoolStoreOnboarding>[0]> = {}) {
  return render(
    <AdminSchoolStoreOnboarding
      tenantId="school-one"
      schoolName="第一學校"
      context={context}
      canEdit
      disabled={false}
      {...props}
    />,
  );
}

beforeEach(() => {
  fetcher.mockReset();
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => {
  vi.unstubAllGlobals();
});


/** 核對後儲存（R317D）。 */
function confirmSave() {
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '儲存進駐設定' }));
}

it('opens a school for store applications and says what stores can now do', async () => {
  fetcher.mockImplementation(async (_url: string, options: RequestInit) =>
    options.method === 'POST' ? ok({ ...opened, note: '限校內攤商' }) : ok(closed),
  );
  show();
  expect(await screen.findByText('尚未開放申請')).toBeTruthy();
  expect(
    screen.getByText('這所學校還沒有校區。開放申請時會先建立「主校區」，讓店家有校區可以選。'),
  ).toBeTruthy();
  fireEvent.change(screen.getByLabelText('給店家的說明'), { target: { value: ' 限校內攤商 ' } });
  fireEvent.click(screen.getByRole('button', { name: '開放店家申請' }));
  expect(screen.getByRole('heading', { name: '確認學校店家進駐設定' })).toBeTruthy();
  confirmSave();
  expect(
    await screen.findByText('已開放店家申請。店家現在可以在進駐頁選擇第一學校。'),
  ).toBeTruthy();
  expect(screen.getByRole('heading', { name: '店家進駐設定已儲存' })).toBeTruthy();
  // The section keeps one landmark name while its heading reports the outcome.
  expect(screen.getByRole('region', { name: '店家進駐' })).toBeTruthy();
  expect(screen.getByText('開放申請中')).toBeTruthy();
  // The answer to the save is what the page now shows, campuses included.
  expect(screen.getByText('店家申請時可以選的校區：主校區。')).toBeTruthy();
  const [url, options] = posts()[0];
  expect(url).toBe('/api/platform-admin/schools/school-one/merchant-onboarding');
  expect(JSON.parse(options.body)).toMatchObject({ open: true, note: '限校內攤商' });
  expect(JSON.parse(options.body).idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
  expect(options.headers['X-Campus-Session']).toBe(context);
});

it('stops taking applications without touching the ones already sent', async () => {
  fetcher.mockImplementation(async (_url: string, options: RequestInit) =>
    options.method === 'POST' ? ok({ ...opened, open: false }) : ok(opened),
  );
  show();
  expect(await screen.findByText('開放申請中')).toBeTruthy();
  expect(screen.getByText('店家申請時可以選的校區：主校區。')).toBeTruthy();
  expect(
    (screen.getByRole('button', { name: '儲存給店家的說明' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '停止接受店家申請' }));
  confirmSave();
  expect(await screen.findByText('已停止接受店家申請。已經送出的申請不受影響。')).toBeTruthy();
  expect(screen.getByText('尚未開放申請')).toBeTruthy();
  expect(JSON.parse(posts()[0][1].body)).toMatchObject({ open: false, note: '歡迎校內攤商' });
});

it('reports unsent wording and lets it be discarded', async () => {
  fetcher.mockImplementation(async () => ok(opened));
  const onDraftChange = vi.fn();
  show({ onDraftChange });
  fireEvent.change(await screen.findByLabelText('給店家的說明'), { target: { value: '新的說明' } });
  await waitFor(() => expect(onDraftChange).toHaveBeenLastCalledWith(true));
  fireEvent.click(screen.getByRole('button', { name: '捨棄說明變更' }));
  await waitFor(() => expect(onDraftChange).toHaveBeenLastCalledWith(false));
  expect((screen.getByLabelText('給店家的說明') as HTMLTextAreaElement).value).toBe('歡迎校內攤商');
  expect(posts()).toHaveLength(0);
});

it('stays read-only until editing is allowed, and says why', async () => {
  fetcher.mockImplementation(async () => ok(closed));
  show({ canEdit: false, lockedHint: '開始代操作後才能修改。' });
  expect(await screen.findByText('開始代操作後才能修改。')).toBeTruthy();
  const button = screen.getByRole('button', { name: '開放店家申請' }) as HTMLButtonElement;
  expect(button.closest('fieldset')?.disabled).toBe(true);
  fireEvent.click(button);
  expect(posts()).toHaveLength(0);
});

it('explains a refusal and does not claim the school was opened', async () => {
  fetcher.mockImplementation(async (_url: string, options: RequestInit) =>
    options.method === 'POST' ? ok({ error: 'SCHOOL_OPS_PROXY_REQUIRED' }, 403) : ok(closed),
  );
  show();
  fireEvent.click(await screen.findByRole('button', { name: '開放店家申請' }));
  confirmSave();
  expect((await screen.findByRole('alert')).textContent).toContain('請先開始代操作再試一次');
  expect(screen.getByRole('heading', { name: '學校店家進駐設定未完成' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '店家進駐設定已儲存' })).toBeNull();
  expect(screen.getByText('尚未開放申請')).toBeTruthy();
  expect(screen.queryByText(/已開放店家申請/)).toBeNull();
});

it('does not trust an answer about another school or the wrong state', async () => {
  fetcher.mockImplementation(async (_url: string, options: RequestInit) =>
    options.method === 'POST' ? ok(closed) : ok(closed),
  );
  show();
  fireEvent.click(await screen.findByRole('button', { name: '開放店家申請' }));
  confirmSave();
  expect((await screen.findByRole('alert')).textContent).toBeTruthy();
  expect(screen.queryByText(/已開放店家申請/)).toBeNull();
});

it('offers a retry when the setting cannot be read', async () => {
  fetcher.mockResolvedValueOnce(ok({ error: 'REQUEST_FAILED' }, 503)).mockResolvedValue(ok(opened));
  show();
  expect((await screen.findByRole('alert')).textContent).toContain('目前讀不到店家進駐設定');
  expect(screen.queryByRole('button', { name: '開放店家申請' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新讀取店家進駐設定' }));
  expect(await screen.findByText('開放申請中')).toBeTruthy();
});
