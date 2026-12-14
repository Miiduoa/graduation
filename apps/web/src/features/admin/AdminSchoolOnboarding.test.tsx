import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { AdminSchoolCreate } from './AdminSchoolCreate';
import { AdminSchoolReview } from './AdminSchoolReview';

const context = 'a'.repeat(43);
const fetcher = vi.fn();

function ok(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function deferred() {
  let resolve!: (response: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

const pending = {
  id: 'application-a',
  state: 'pending',
  displayName: '山川大學',
  proposedTenantId: 'mountain',
  proposedEmailDomain: 'mountain.edu.tw',
  contactName: '校方窗口',
  contactEmail: 'contact@mountain.edu.tw',
  justification: '希望讓學生使用校園服務。',
  tenantId: null,
  tenantState: null,
  createdAt: '2026-12-01T00:00:00.000Z',
  decidedAt: null,
};
const approved = {
  ...pending,
  state: 'approved',
  tenantId: 'mountain',
  tenantState: 'provisioned',
  decidedAt: '2026-12-01T00:10:00.000Z',
};
const second = {
  ...pending,
  id: 'application-b',
  displayName: '海風大學',
  proposedTenantId: 'sea',
};

function posts() {
  return fetcher.mock.calls.filter(([, options]) => options?.method === 'POST');
}

function fill(values: Partial<Record<string, string>> = {}) {
  const fields: Record<string, string> = {
    學校名稱: '山川大學',
    學校代號: 'mountain',
    學校信箱網域: 'mountain.edu.tw',
    校方聯絡人: '校方窗口',
    聯絡信箱: 'contact@mountain.edu.tw',
    ...values,
  };
  for (const [label, value] of Object.entries(fields))
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
}

/** R188 → R189: check the summary, confirm 「我已核對內容」, then create. */
function confirmCreate() {
  fireEvent.click(screen.getByRole('button', { name: '核對內容' }));
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '建立學校' }));
}

beforeEach(() => {
  fetcher.mockReset();
  vi.stubGlobal('fetch', fetcher);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ── Adding a school by hand ────────────────────────────────────────────────

it('creates a school in one step and hands over its identity', async () => {
  fetcher.mockImplementation(async (url: string) =>
    ok(url.endsWith('/decision') ? approved : pending),
  );
  const onCreated = vi.fn();
  const onDraftChange = vi.fn();
  render(
    <AdminSchoolCreate
      context={context}
      disabled={false}
      onCreated={onCreated}
      onCancel={vi.fn()}
      onDraftChange={onDraftChange}
    />,
  );
  // No page intro (DEVELOPMENT.md); the limits are shown on the review step instead.
  expect(screen.queryByText(/建立後學校會先是「待開通」/)).toBeNull();
  // People paste whatever they have: a whole address, mixed case, stray spaces.
  fill({ 學校代號: ' Mountain ', 學校信箱網域: 'https://www.Mountain.edu.tw/about' });
  expect(onDraftChange).toHaveBeenLastCalledWith(true);
  fireEvent.click(screen.getByRole('button', { name: '核對內容' }));
  expect(screen.getByRole('heading', { name: '確認新增學校' })).toBeTruthy();
  expect(screen.getByText('mountain.edu.tw')).toBeTruthy();
  // Nothing is sent before 「我已核對內容」.
  expect(screen.getByRole('button', { name: '建立學校' })).toHaveProperty('disabled', true);
  expect(fetcher).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '建立學校' }));
  await waitFor(() => expect(onCreated).toHaveBeenCalledWith('mountain', '山川大學'));
  expect(posts().map(([url]) => url)).toEqual([
    '/api/platform-admin/school-applications',
    '/api/platform-admin/school-applications/application-a/decision',
  ]);
  expect(JSON.parse(posts()[0][1].body)).toEqual({
    displayName: '山川大學',
    proposedTenantId: 'mountain',
    proposedEmailDomain: 'mountain.edu.tw',
    contactName: '校方窗口',
    contactEmail: 'contact@mountain.edu.tw',
    justification: '平台營運人員手動新增學校：山川大學。',
    idempotencyKey: expect.any(String),
  });
  expect(JSON.parse(posts()[1][1].body)).toEqual({
    decision: 'approve',
    reason: '平台營運人員手動新增學校。',
    idempotencyKey: expect.any(String),
  });
  expect(posts().every(([, options]) => options.headers['X-Campus-Session'] === context)).toBe(
    true,
  );
  expect(onDraftChange).toHaveBeenLastCalledWith(false);
});

it('points at each field that still needs fixing and sends nothing', () => {
  render(
    <AdminSchoolCreate context={context} disabled={false} onCreated={vi.fn()} onCancel={vi.fn()} />,
  );
  // No complaints before the first attempt.
  expect(screen.queryByText('學校名稱至少 2 個字。')).toBeNull();
  fill({ 學校名稱: '山', 學校代號: 'Has Space', 學校信箱網域: 'not-a-domain', 聯絡信箱: 'nope' });
  fireEvent.change(screen.getByLabelText('校方聯絡人'), { target: { value: '  ' } });
  fireEvent.click(screen.getByRole('button', { name: '核對內容' }));
  expect(screen.getByRole('heading', { name: '請修正學校資料' })).toBeTruthy();
  for (const message of [
    '學校名稱至少 2 個字。',
    '用 2 到 64 個小寫英文、數字或連字號，例如 pu。',
    '請填學校信箱 @ 後面的部分，例如 pu.edu.tw。',
    '請填寫校方聯絡人。',
    '請填寫正確的聯絡信箱。',
  ])
    expect(screen.getByText(message)).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
});

it.each([
  ['SCHOOL_ONBOARDING_DOMAIN_TAKEN', '這個信箱網域已經屬於其他學校，請確認後再試。'],
  [
    'SCHOOL_ONBOARDING_ALREADY_PENDING',
    '已有相同代號或網域的學校申請在等待審核，請到「學校申請」處理那一筆。',
  ],
  [
    'SCHOOL_ONBOARDING_TENANT_SUSPENDED',
    '同代號的學校已關閉，不能用同一個代號再建立。請改用其他代號，或聯絡系統維護人員恢復原本的學校。',
  ],
])('explains a %s refusal and keeps what was typed', async (code, message) => {
  fetcher.mockResolvedValue(ok({ error: code }, 409));
  const onCreated = vi.fn();
  render(
    <AdminSchoolCreate
      context={context}
      disabled={false}
      onCreated={onCreated}
      onCancel={vi.fn()}
      onReview={vi.fn()}
    />,
  );
  fill();
  confirmCreate();
  expect((await screen.findByRole('alert')).textContent).toBe(message);
  expect(screen.getByRole('heading', { name: '新增學校未完成' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回修改' }));
  expect((screen.getByLabelText('學校代號') as HTMLInputElement).value).toBe('mountain');
  // Nothing was filed, so there is no half-finished application to chase.
  expect(screen.queryByRole('button', { name: '到學校申請處理' })).toBeNull();
  expect(onCreated).not.toHaveBeenCalled();
});

it('never files a second copy when only the approval needs another try', async () => {
  let approvals = 0;
  fetcher.mockImplementation(async (url: string) => {
    if (!url.endsWith('/decision')) return ok(pending);
    return ++approvals === 1 ? ok({}, 503) : ok(approved);
  });
  const onCreated = vi.fn();
  const onReview = vi.fn();
  render(
    <AdminSchoolCreate
      context={context}
      disabled={false}
      onCreated={onCreated}
      onCancel={vi.fn()}
      onReview={onReview}
    />,
  );
  fill();
  confirmCreate();
  await screen.findByRole('alert');
  // R636: filed but not approved is its own state, never a success.
  expect(screen.getByRole('heading', { name: '申請已送出，尚未核准' })).toBeTruthy();
  expect(screen.getByText('核准申請並建立待開通學校')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '到學校申請處理' }));
  expect(onReview).toHaveBeenCalledWith('application-a');
  fireEvent.click(screen.getByRole('button', { name: '建立學校' }));
  await waitFor(() => expect(onCreated).toHaveBeenCalledWith('mountain', '山川大學'));
  const urls = posts().map(([url]) => url);
  expect(urls.filter((url) => url.endsWith('/school-applications'))).toHaveLength(1);
  expect(urls.filter((url) => url.endsWith('/decision'))).toHaveLength(2);
  const [first, retry] = posts()
    .filter(([url]) => url.endsWith('/decision'))
    .map(([, options]) => JSON.parse(options.body));
  expect(retry).toEqual(first);
});

it('sends once however many times the button is pressed', async () => {
  const filing = deferred();
  fetcher.mockReturnValueOnce(filing.promise).mockResolvedValue(ok(approved));
  const onCreated = vi.fn();
  render(
    <AdminSchoolCreate
      context={context}
      disabled={false}
      onCreated={onCreated}
      onCancel={vi.fn()}
    />,
  );
  fill();
  fireEvent.click(screen.getByRole('button', { name: '核對內容' }));
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  const form = screen.getByLabelText('我已核對內容').closest('form')!;
  act(() => {
    fireEvent.submit(form);
    fireEvent.submit(form);
  });
  expect(posts()).toHaveLength(1);
  expect(screen.getByRole('button', { name: '建立中…' })).toHaveProperty('disabled', true);
  await act(async () => filing.resolve(ok(pending)));
  await waitFor(() => expect(onCreated).toHaveBeenCalledOnce());
  expect(posts()).toHaveLength(2);
});

it('does not claim a school exists when the answer cannot be confirmed', async () => {
  fetcher.mockImplementation(async (url: string) =>
    // A well-formed answer that is not the approval that was asked for.
    ok(
      url.endsWith('/decision')
        ? { ...pending, state: 'rejected', decidedAt: '2026-12-01T00:10:00.000Z' }
        : pending,
    ),
  );
  const onCreated = vi.fn();
  render(
    <AdminSchoolCreate
      context={context}
      disabled={false}
      onCreated={onCreated}
      onCancel={vi.fn()}
    />,
  );
  fill();
  confirmCreate();
  expect((await screen.findByRole('alert')).textContent).toBe(
    '無法確認學校是否建立完成，請到「學校」列表重新讀取。',
  );
  // R193: the result is unconfirmed, so no retry button pretends to know.
  expect(screen.getByRole('heading', { name: '確認學校建立結果' })).toBeTruthy();
  expect(screen.getByText('結果尚未確認')).toBeTruthy();
  expect(onCreated).not.toHaveBeenCalled();
});

it('treats cancel as cancel even when the form is complete and stays on screen', () => {
  // The workbench may keep the form open (the operator declined to discard it).
  const onCancel = vi.fn();
  render(
    <AdminSchoolCreate
      context={context}
      disabled={false}
      onCreated={vi.fn()}
      onCancel={onCancel}
    />,
  );
  fill();
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(onCancel).toHaveBeenCalledOnce();
  expect(fetcher).not.toHaveBeenCalled();
});

it('stays quiet while the session is being revalidated and can be cancelled', () => {
  const onCancel = vi.fn();
  render(<AdminSchoolCreate context={context} disabled onCreated={vi.fn()} onCancel={onCancel} />);
  expect(screen.getByLabelText('學校名稱')).toHaveProperty('disabled', true);
  expect(screen.getByRole('button', { name: '核對內容' })).toHaveProperty('disabled', true);
  fireEvent.submit(screen.getByLabelText('學校名稱').closest('form')!);
  expect(fetcher).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(onCancel).toHaveBeenCalledOnce();
});

// ── Applications from schools that asked to join ───────────────────────────

function installQueue(rows: unknown[] = [pending, second]) {
  let queue = rows;
  fetcher.mockImplementation(async (url: string, options?: RequestInit) => {
    if (options?.method === 'POST') {
      const body = JSON.parse(String(options.body));
      queue = queue.filter((row) => (row as typeof pending).id !== 'application-a');
      return ok(
        body.decision === 'approve'
          ? approved
          : { ...pending, state: 'rejected', decidedAt: '2026-12-01T00:10:00.000Z' },
      );
    }
    return ok({ applications: queue });
  });
}

it('approves an application and leads straight to setting that school up', async () => {
  installQueue();
  const onManageSchool = vi.fn();
  render(
    <AdminSchoolReview
      context={context}
      suspended={false}
      onManageSchool={onManageSchool}
      onAddSchool={vi.fn()}
    />,
  );
  const article = within(await screen.findByRole('article', { name: '山川大學的學校申請' }));
  expect(article.getByText('mountain.edu.tw')).toBeTruthy();
  expect(article.getByText('校方窗口（contact@mountain.edu.tw）')).toBeTruthy();
  expect(article.getByText('希望讓學生使用校園服務。')).toBeTruthy();
  fireEvent.click(article.getByRole('button', { name: '核准並建立學校' }));
  expect(article.getByRole('textbox', { name: '審核理由' })).toHaveProperty(
    'value',
    '申請資料核對無誤，同意建立學校。',
  );
  fireEvent.click(article.getByRole('button', { name: '確認核准' }));
  const outcome = within(await screen.findByRole('region', { name: '學校審核結果' }));
  expect(
    outcome.getByText(
      '已核准，山川大學的學校資料已建立，目前是「待開通」。下一步：指派學校管理員，再開通。',
    ),
  ).toBeTruthy();
  expect(posts()).toHaveLength(1);
  expect(posts()[0][0]).toBe('/api/platform-admin/school-applications/application-a/decision');
  expect(JSON.parse(posts()[0][1].body)).toEqual({
    decision: 'approve',
    reason: '申請資料核對無誤，同意建立學校。',
    idempotencyKey: expect.any(String),
  });
  // The decided case leaves the queue; the other one is still waiting.
  await waitFor(() =>
    expect(screen.queryByRole('article', { name: '山川大學的學校申請' })).toBeNull(),
  );
  expect(screen.getByRole('article', { name: '海風大學的學校申請' })).toBeTruthy();
  fireEvent.click(outcome.getByRole('button', { name: '繼續設定山川大學' }));
  expect(onManageSchool).toHaveBeenCalledWith('mountain');
});

it('needs a written reason to reject and offers no school to set up afterwards', async () => {
  installQueue([pending]);
  render(<AdminSchoolReview context={context} suspended={false} onManageSchool={vi.fn()} />);
  const article = within(await screen.findByRole('article', { name: '山川大學的學校申請' }));
  fireEvent.click(article.getByRole('button', { name: '拒絕' }));
  const reason = article.getByRole('textbox', { name: '審核理由' });
  expect(reason).toHaveProperty('value', '');
  expect(article.getByRole('button', { name: '確認拒絕' })).toHaveProperty('disabled', true);
  fireEvent.change(reason, { target: { value: '網域無法證明屬於該校。' } });
  fireEvent.click(article.getByRole('button', { name: '確認拒絕' }));
  await screen.findByText('已拒絕山川大學的申請。');
  expect(JSON.parse(posts()[0][1].body)).toMatchObject({
    decision: 'reject',
    reason: '網域無法證明屬於該校。',
  });
  expect(screen.queryByRole('button', { name: /繼續設定/ })).toBeNull();
});

it('does not report success when the answer is about another application', async () => {
  fetcher.mockImplementation(async (url: string, options?: RequestInit) =>
    options?.method === 'POST'
      ? ok({ ...approved, id: 'application-b' })
      : ok({ applications: [pending] }),
  );
  render(<AdminSchoolReview context={context} suspended={false} onManageSchool={vi.fn()} />);
  fireEvent.click(await screen.findByRole('button', { name: '核准並建立學校' }));
  fireEvent.click(screen.getByRole('button', { name: '確認核准' }));
  expect((await screen.findByRole('alert')).textContent).toBe(
    '無法確認審核結果，請更新申請清單確認實際狀態。',
  );
  expect(screen.queryByRole('region', { name: '學校審核結果' })).toBeNull();
});

it('offers to add a school directly when nobody is waiting', async () => {
  fetcher.mockResolvedValue(ok({ applications: [] }));
  const onAddSchool = vi.fn();
  render(
    <AdminSchoolReview
      context={context}
      suspended={false}
      onManageSchool={vi.fn()}
      onAddSchool={onAddSchool}
    />,
  );
  await screen.findByText('目前沒有待審的學校申請。');
  expect(screen.getByText('不用等學校來申請，也可以直接建立。')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '新增學校' }));
  expect(onAddSchool).toHaveBeenCalledOnce();
});

it('opens one application from a link and says so when it is already handled', async () => {
  fetcher.mockResolvedValue(ok({ applications: [pending, second] }));
  const onSelect = vi.fn();
  const view = render(
    <AdminSchoolReview
      context={context}
      suspended={false}
      selectedId="application-b"
      onSelect={onSelect}
      onManageSchool={vi.fn()}
    />,
  );
  await screen.findByRole('article', { name: '海風大學的學校申請' });
  expect(screen.getAllByRole('article')).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: '查看全部申請' }));
  expect(onSelect).toHaveBeenCalledWith(null);
  view.rerender(
    <AdminSchoolReview
      context={context}
      suspended={false}
      selectedId="application-gone"
      onSelect={onSelect}
      onManageSchool={vi.fn()}
    />,
  );
  expect(screen.getByText('這筆申請已經處理完，或不在目前的清單裡。')).toBeTruthy();
  expect(screen.queryByRole('article')).toBeNull();
  expect(screen.queryByRole('button', { name: '新增學校' })).toBeNull();
});

it('tells the workbench about an unfinished decision and reads nothing while suspended', async () => {
  fetcher.mockResolvedValue(ok({ applications: [pending] }));
  const onDraftChange = vi.fn();
  const view = render(
    <AdminSchoolReview
      context={context}
      suspended={false}
      onManageSchool={vi.fn()}
      onDraftChange={onDraftChange}
    />,
  );
  fireEvent.click(await screen.findByRole('button', { name: '拒絕' }));
  expect(onDraftChange).toHaveBeenLastCalledWith(true);
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(onDraftChange).toHaveBeenLastCalledWith(false);
  view.unmount();
  fetcher.mockClear();
  render(<AdminSchoolReview context={context} suspended onManageSchool={vi.fn()} />);
  expect(fetcher).not.toHaveBeenCalled();
});
