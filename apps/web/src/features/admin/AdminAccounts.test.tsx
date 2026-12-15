import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OpsCapability } from '@/lib/opsCapabilities';
import { AdminAccounts } from './AdminAccounts';
import { OpsCapabilitiesContext } from './capabilities';
import { NO_CAPABILITIES, type PlatformAccount } from './operationsApi';

const context = 'a'.repeat(43);
const fetcher = vi.fn();
const onOverview = vi.fn();
const target = 'pa_22222222-2222-4222-8222-222222222222';
const address = 'someone@school.example';
const LOOKUP = `/api/platform-admin/accounts?email=${encodeURIComponent(address)}`;
const everything: OpsCapability[] = ['account-lookup', 'account-suspension', 'platform-operators'];

function ok(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function account(overrides: Partial<PlatformAccount> = {}): PlatformAccount {
  return {
    platformAccountId: target,
    displayName: '王小明',
    state: 'active',
    email: address,
    createdAt: '2026-09-01T02:00:00.000Z',
    signInMethods: ['google'],
    schoolRoles: [
      { tenantId: 'school-a', schoolName: '第一大學', role: 'school_staff', state: 'active' },
    ],
    isPlatformOperator: false,
    isSelf: false,
    ...overrides,
  };
}

/** Answers by method and address, so each test only states what differs. */
function serve(routes: Record<string, () => Response>) {
  fetcher.mockImplementation(async (url: string, options?: RequestInit) => {
    const route = routes[`${options?.method ?? 'GET'} ${url}`];
    return route ? route() : ok({ error: 'NOT_FOUND' }, 404);
  });
}

function posts() {
  return fetcher.mock.calls
    .filter(([, options]) => options?.method === 'POST')
    .map(([url, options]) => ({ url, body: JSON.parse(options.body as string) }));
}

function Page({ capabilities = everything }: { capabilities?: OpsCapability[] | null }) {
  return (
    <OpsCapabilitiesContext.Provider
      value={capabilities === null ? NO_CAPABILITIES : new Set(capabilities)}
    >
      <AdminAccounts context={context} suspended={false} onOverview={onOverview} />
    </OpsCapabilitiesContext.Provider>
  );
}

async function lookUp(text = address) {
  fireEvent.change(screen.getByLabelText('信箱或帳號代號'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: '查詢' }));
}

async function card(name = '王小明') {
  const results = await screen.findByRole('list', { name: '查詢結果' });
  return within(within(results).getByRole('listitem', { name: new RegExp(name) }));
}

beforeEach(() => {
  vi.clearAllMocks();
  fetcher.mockReset();
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => vi.unstubAllGlobals());

it('waits for the capabilities, then says the lookup is not open when the API cannot do it', async () => {
  const { rerender } = render(<Page capabilities={null} />);
  expect(screen.getByRole('status').textContent).toContain('正在讀取…');
  expect(screen.queryByLabelText('信箱或帳號代號')).toBeNull();

  rerender(<Page capabilities={['platform-operators']} />);
  expect(screen.getByRole('heading', { name: '帳號查詢尚未開通' })).toBeTruthy();
  expect(screen.queryByLabelText('信箱或帳號代號')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '回營運總覽' }));
  expect(onOverview).toHaveBeenCalledTimes(1);
  expect(fetcher).not.toHaveBeenCalled();
});

it('looks one person up by full address and shows what handling them needs', async () => {
  serve({
    [`GET ${LOOKUP}`]: () =>
      ok({
        accounts: [
          account({
            signInMethods: ['google', 'password'],
            schoolRoles: [
              {
                tenantId: 'school-a',
                schoolName: '第一大學',
                role: 'school_admin',
                state: 'active',
              },
              {
                tenantId: 'school-b',
                schoolName: '第二大學',
                role: 'school_staff',
                state: 'revoked',
              },
            ],
          }),
        ],
      }),
  });
  render(<Page />);
  await lookUp(`  ${address}  `);
  expect(await screen.findByText('找到 1 個帳號')).toBeTruthy();
  const found = await card();
  expect(found.getByText('王小明')).toBeTruthy();
  expect(found.getByText('使用中')).toBeTruthy();
  expect(found.getByText(address)).toBeTruthy();
  expect(found.getByText(target)).toBeTruthy();
  expect(found.getByText('Google、帳號密碼')).toBeTruthy();
  expect(found.getByText('第一大學 · 學校管理員 · 使用中')).toBeTruthy();
  expect(found.getByText('第二大學 · 學校職員 · 已移除')).toBeTruthy();
  expect(found.queryByText('平台管理員')).toBeNull();
  expect((found.getByRole('button', { name: '停用帳號' }) as HTMLButtonElement).disabled).toBe(
    false,
  );
  expect(
    (found.getByRole('button', { name: '設為平台管理員' }) as HTMLButtonElement).disabled,
  ).toBe(false);
  expect(found.queryByRole('button', { name: '恢復帳號' })).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0][1]).toMatchObject({
    method: 'GET',
    headers: { 'X-Campus-Session': context },
  });
});

it('looks up by account id and sends nothing for a partial address or id', async () => {
  const byId = `/api/platform-admin/accounts?accountId=${target}`;
  serve({ [`GET ${byId}`]: () => ok({ accounts: [account()] }) });
  render(<Page />);
  for (const text of ['', 'someone', 'someone@', 'pa_1234', '王小明']) {
    await lookUp(text);
    expect(await screen.findByText('請填完整的信箱或帳號代號。')).toBeTruthy();
  }
  expect(fetcher).not.toHaveBeenCalled();
  await lookUp(target.toUpperCase().replace('PA_', 'pa_'));
  await card();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0][0]).toBe(byId);
  expect(screen.queryByText('請填完整的信箱或帳號代號。')).toBeNull();
});

it('says plainly when nobody has that address', async () => {
  serve({ [`GET ${LOOKUP}`]: () => ok({ accounts: [] }) });
  render(<Page />);
  await lookUp();
  expect(await screen.findByText('找不到這個帳號。')).toBeTruthy();
  expect(screen.queryByRole('list', { name: '查詢結果' })).toBeNull();
});

it('suspends only after a reason and a confirmation, then shows the new state', async () => {
  serve({
    [`GET ${LOOKUP}`]: () => ok({ accounts: [account()] }),
    [`POST /api/platform-admin/accounts/${target}/suspend`]: () =>
      ok({ platformAccountId: target, state: 'suspended' }),
  });
  render(<Page />);
  await lookUp();
  let found = await card();
  fireEvent.click(found.getByRole('button', { name: '停用帳號' }));
  const confirm = within(screen.getByRole('form', { name: '停用王小明的帳號？' }));
  expect(confirm.getByText('對方會立刻被登出，恢復之前都不能登入。')).toBeTruthy();
  const reason = confirm.getByLabelText('理由');
  expect(document.activeElement).toBe(reason);

  fireEvent.click(confirm.getByRole('button', { name: '確定停用' }));
  expect(await confirm.findByText('請寫下理由，至少 5 個字。')).toBeTruthy();
  fireEvent.change(reason, { target: { value: '太短' } });
  fireEvent.click(confirm.getByRole('button', { name: '確定停用' }));
  expect(confirm.getByText('請寫下理由，至少 5 個字。')).toBeTruthy();
  expect(posts()).toHaveLength(0);

  fireEvent.change(reason, { target: { value: '  冒用他人身分，先停用等候查證。  ' } });
  fireEvent.click(confirm.getByRole('button', { name: '確定停用' }));
  const done = await screen.findByText('已停用王小明的帳號。');
  await waitFor(() => expect(document.activeElement).toBe(done));
  found = await card();
  expect(found.getByText('已停用')).toBeTruthy();
  expect((found.getByRole('button', { name: '恢復帳號' }) as HTMLButtonElement).disabled).toBe(
    false,
  );
  expect(found.queryByRole('button', { name: '停用帳號' })).toBeNull();
  // Nothing an operator could still act on from a stale card.
  expect(found.queryByRole('button', { name: '設為平台管理員' })).toBeNull();
  expect(screen.queryByRole('form')).toBeNull();

  const [sent] = posts();
  expect(sent.url).toBe(`/api/platform-admin/accounts/${target}/suspend`);
  expect(Object.keys(sent.body).sort()).toEqual(['idempotencyKey', 'reason']);
  expect(sent.body.reason).toBe('冒用他人身分，先停用等候查證。');
  expect(sent.body.idempotencyKey).toEqual(expect.any(String));
  // The card was updated from the answer; the person was not looked up again.
  expect(fetcher.mock.calls.filter(([, options]) => options?.method === 'GET')).toHaveLength(1);
});

it('uses a fresh retry key for each confirmed change', async () => {
  serve({
    [`GET ${LOOKUP}`]: () => ok({ accounts: [account()] }),
    [`POST /api/platform-admin/accounts/${target}/suspend`]: () =>
      ok({ platformAccountId: target, state: 'suspended' }),
    [`POST /api/platform-admin/accounts/${target}/reinstate`]: () =>
      ok({ platformAccountId: target, state: 'active' }),
  });
  render(<Page />);
  await lookUp();
  const reasons = ['冒用他人身分，先停用。', '查證完畢，恢復使用。', '冒用他人身分，先停用。'];
  const steps = [
    ['停用帳號', '確定停用', '已停用王小明的帳號。'],
    ['恢復帳號', '確定恢復', '已恢復王小明的帳號。'],
    ['停用帳號', '確定停用', '已停用王小明的帳號。'],
  ];
  for (const [index, [open, confirmLabel, done]] of steps.entries()) {
    fireEvent.click((await card()).getByRole('button', { name: open }));
    fireEvent.change(screen.getByLabelText('理由'), { target: { value: reasons[index] } });
    fireEvent.click(screen.getByRole('button', { name: confirmLabel }));
    await screen.findByText(done);
  }
  const keys = posts().map((sent) => sent.body.idempotencyKey);
  expect(keys).toHaveLength(3);
  expect(new Set(keys).size).toBe(3);
});

it('reinstates a suspended account and offers nothing else on it', async () => {
  serve({
    [`GET ${LOOKUP}`]: () => ok({ accounts: [account({ state: 'suspended' })] }),
    [`POST /api/platform-admin/accounts/${target}/reinstate`]: () =>
      ok({ platformAccountId: target, state: 'active' }),
  });
  render(<Page />);
  await lookUp();
  const found = await card();
  expect(found.getByText('已停用')).toBeTruthy();
  expect(found.queryByRole('button', { name: '停用帳號' })).toBeNull();
  expect(found.queryByRole('button', { name: '設為平台管理員' })).toBeNull();
  fireEvent.click(found.getByRole('button', { name: '恢復帳號' }));
  const confirm = within(screen.getByRole('form', { name: '恢復王小明的帳號？' }));
  fireEvent.change(confirm.getByLabelText('理由'), { target: { value: '查證完畢，恢復使用。' } });
  fireEvent.click(confirm.getByRole('button', { name: '確定恢復' }));
  expect(await screen.findByText('已恢復王小明的帳號。')).toBeTruthy();
  expect((await card()).getByText('使用中')).toBeTruthy();
  expect(posts()[0].url).toBe(`/api/platform-admin/accounts/${target}/reinstate`);
});

it('cancelling sends nothing and returns focus to the button that opened it', async () => {
  serve({ [`GET ${LOOKUP}`]: () => ok({ accounts: [account()] }) });
  render(<Page />);
  await lookUp();
  fireEvent.click((await card()).getByRole('button', { name: '停用帳號' }));
  fireEvent.change(screen.getByLabelText('理由'), { target: { value: '冒用他人身分，先停用。' } });
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(screen.queryByRole('form')).toBeNull();
  await waitFor(() =>
    expect(document.activeElement).toBe(screen.getByRole('button', { name: '停用帳號' })),
  );
  expect(posts()).toHaveLength(0);
});

it('never offers to suspend yourself', async () => {
  serve({
    [`GET ${LOOKUP}`]: () =>
      ok({ accounts: [account({ isSelf: true, isPlatformOperator: true })] }),
  });
  render(<Page />);
  await lookUp();
  const found = await card('王小明（你）');
  expect(found.getByText('平台管理員')).toBeTruthy();
  expect(found.queryByRole('button', { name: '停用帳號' })).toBeNull();
  expect(found.queryByRole('button', { name: '設為平台管理員' })).toBeNull();
});

it('keeps suspend off for a platform admin and says why to assistive tech', async () => {
  serve({ [`GET ${LOOKUP}`]: () => ok({ accounts: [account({ isPlatformOperator: true })] }) });
  render(<Page />);
  await lookUp();
  const found = await card();
  expect(found.getByText('平台管理員')).toBeTruthy();
  const suspend = found.getByRole('button', { name: '停用帳號' });
  expect((suspend as HTMLButtonElement).disabled).toBe(true);
  const description = document.getElementById(suspend.getAttribute('aria-describedby') ?? '');
  expect(description?.textContent).toBe('這個帳號是平台管理員，要先移除管理員身分，才能停用。');
  expect(found.queryByRole('button', { name: '設為平台管理員' })).toBeNull();
});

it('offers nothing on an account its owner closed', async () => {
  serve({
    [`GET ${LOOKUP}`]: () => ok({ accounts: [account({ state: 'deleted', email: null })] }),
  });
  render(<Page />);
  await lookUp();
  const found = await card();
  expect(found.getByText('本人已關閉')).toBeTruthy();
  expect(found.queryAllByRole('button')).toHaveLength(0);
});

it('shows only the actions the API can do', async () => {
  serve({ [`GET ${LOOKUP}`]: () => ok({ accounts: [account()] }) });
  render(<Page capabilities={['account-lookup']} />);
  await lookUp();
  const found = await card();
  expect(found.queryAllByRole('button')).toHaveLength(0);
});

it('makes an active account a platform admin after a reason', async () => {
  serve({
    [`GET ${LOOKUP}`]: () => ok({ accounts: [account()] }),
    'POST /api/platform-admin/operators': () => ok({ platformAccountId: target, state: 'active' }),
  });
  render(<Page />);
  await lookUp();
  fireEvent.click((await card()).getByRole('button', { name: '設為平台管理員' }));
  const confirm = within(screen.getByRole('form', { name: '把王小明設為平台管理員？' }));
  fireEvent.change(confirm.getByLabelText('理由'), { target: { value: '接手平台客服與審核。' } });
  fireEvent.click(confirm.getByRole('button', { name: '確定設為平台管理員' }));
  expect(await screen.findByText('王小明現在是平台管理員。')).toBeTruthy();
  const found = await card();
  expect(found.getByText('平台管理員')).toBeTruthy();
  expect(found.queryByRole('button', { name: '設為平台管理員' })).toBeNull();
  expect((found.getByRole('button', { name: '停用帳號' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  const [sent] = posts();
  expect(sent.url).toBe('/api/platform-admin/operators');
  expect(Object.keys(sent.body).sort()).toEqual(['idempotencyKey', 'platformAccountId', 'reason']);
  expect(sent.body.platformAccountId).toBe(target);
});

it.each([
  [
    'PLATFORM_ACCOUNT_OPERATOR_SUSPEND',
    409,
    '這個帳號是平台管理員。要先移除管理員身分，才能停用。',
  ],
  ['PLATFORM_ACCOUNT_SELF_SUSPEND', 409, '不能停用自己的帳號。'],
  ['PLATFORM_ACCOUNT_ALREADY_CLOSED', 409, '這個帳號已由本人關閉，不能再停用或恢復。'],
  ['PLATFORM_ACCOUNT_NOT_FOUND', 404, '找不到這個帳號，或這個帳號目前不是使用中。請重新查詢。'],
  [
    'PLATFORM_ACCOUNT_SUSPENSION_REASON_REQUIRED',
    422,
    '停用或恢復帳號都要寫下理由（至少 5 個字），這次操作沒有執行。',
  ],
])(
  'shows the refusal %s inside the confirmation and keeps the card as it was',
  async (code, status, copy) => {
    serve({
      [`GET ${LOOKUP}`]: () => ok({ accounts: [account()] }),
      [`POST /api/platform-admin/accounts/${target}/suspend`]: () => ok({ error: code }, status),
    });
    render(<Page />);
    await lookUp();
    fireEvent.click((await card()).getByRole('button', { name: '停用帳號' }));
    const confirm = within(screen.getByRole('form', { name: '停用王小明的帳號？' }));
    fireEvent.change(confirm.getByLabelText('理由'), {
      target: { value: '冒用他人身分，先停用。' },
    });
    fireEvent.click(confirm.getByRole('button', { name: '確定停用' }));
    expect((await confirm.findByRole('alert')).textContent).toContain(copy);
    expect((await card()).getByText('使用中')).toBeTruthy();
    expect(screen.queryByText('已停用王小明的帳號。')).toBeNull();
  },
);

it('shows a refused grant inside its confirmation', async () => {
  serve({
    [`GET ${LOOKUP}`]: () => ok({ accounts: [account()] }),
    'POST /api/platform-admin/operators': () =>
      ok({ error: 'PLATFORM_OPERATOR_REASON_REQUIRED' }, 422),
  });
  render(<Page />);
  await lookUp();
  fireEvent.click((await card()).getByRole('button', { name: '設為平台管理員' }));
  fireEvent.change(screen.getByLabelText('理由'), { target: { value: '接手平台客服與審核。' } });
  fireEvent.click(screen.getByRole('button', { name: '確定設為平台管理員' }));
  expect((await screen.findByRole('alert')).textContent).toContain(
    '新增或移除平台管理員都要寫下理由（至少 5 個字），這次操作沒有執行。',
  );
});

it('shows a refused lookup in plain words', async () => {
  serve({ [`GET ${LOOKUP}`]: () => ok({ error: 'PLATFORM_ACCOUNT_LOOKUP_INVALID' }, 422) });
  render(<Page />);
  await lookUp();
  expect((await screen.findByRole('alert')).textContent).toContain(
    '請填完整的信箱或帳號代號，兩個擇一。',
  );
});

it('does not claim success when the answer is about someone else', async () => {
  serve({
    [`GET ${LOOKUP}`]: () => ok({ accounts: [account()] }),
    [`POST /api/platform-admin/accounts/${target}/suspend`]: () =>
      ok({ platformAccountId: 'pa_99999999-9999-4999-8999-999999999999', state: 'suspended' }),
  });
  render(<Page />);
  await lookUp();
  fireEvent.click((await card()).getByRole('button', { name: '停用帳號' }));
  fireEvent.change(screen.getByLabelText('理由'), { target: { value: '冒用他人身分，先停用。' } });
  await act(async () => {
    fireEvent.click(screen.getByRole('button', { name: '確定停用' }));
  });
  expect((await screen.findByRole('alert')).textContent).toContain(
    '無法確認結果，請重新查詢這個帳號。',
  );
  expect((await card()).getByText('使用中')).toBeTruthy();
});

it('looks the same person up again with fresh data', async () => {
  let state: PlatformAccount['state'] = 'active';
  serve({ [`GET ${LOOKUP}`]: () => ok({ accounts: [account({ state })] }) });
  render(<Page />);
  await lookUp();
  expect((await card()).getByText('使用中')).toBeTruthy();
  state = 'suspended';
  await lookUp();
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  await waitFor(async () => expect((await card()).getByText('已停用')).toBeTruthy());
});

it('keeps the last answer read-only while the same person is looked up again and after that read fails', async () => {
  let answer: () => Promise<Response> = async () => ok({ accounts: [account()] });
  fetcher.mockImplementation(async (url: string, options?: RequestInit) =>
    (options?.method ?? 'GET') === 'GET' && url === LOOKUP ? answer() : ok({}, 200),
  );
  render(<Page />);
  await lookUp();
  let found = await card();
  fireEvent.click(found.getByRole('button', { name: '停用帳號' }));
  expect(screen.getByRole('form', { name: '停用王小明的帳號？' })).toBeTruthy();

  // The same lookup again, still waiting: the open confirmation closes and nothing can be pressed.
  let release!: (response: Response) => void;
  answer = () => new Promise<Response>((resolve) => (release = resolve));
  await lookUp();
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('form')).toBeNull();
  found = await card();
  for (const name of ['停用帳號', '設為平台管理員']) {
    const button = found.getByRole('button', { name }) as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fireEvent.click(button);
  }
  expect(screen.queryByRole('form')).toBeNull();

  // That read fails: the old card stays for reference, still with nothing to press.
  await act(async () => release(ok({ error: 'SERVICE_UNAVAILABLE' }, 503)));
  expect((await screen.findByRole('alert')).textContent).not.toBe('');
  found = await card();
  expect(found.getByText('王小明')).toBeTruthy();
  expect((found.getByRole('button', { name: '停用帳號' }) as HTMLButtonElement).disabled).toBe(
    true,
  );
  fireEvent.click(found.getByRole('button', { name: '停用帳號' }));
  expect(screen.queryByRole('form')).toBeNull();
  expect(posts()).toHaveLength(0);

  // A fresh answer brings the actions back.
  answer = async () => ok({ accounts: [account()] });
  await lookUp();
  await waitFor(async () =>
    expect(
      ((await card()).getByRole('button', { name: '停用帳號' }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  expect(screen.queryByRole('alert')).toBeNull();
  expect(posts()).toHaveLength(0);
});
