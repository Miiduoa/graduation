import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { OpsCapability } from '@/lib/opsCapabilities';
import { AdminOperators } from './AdminOperators';
import { OpsCapabilitiesContext } from './capabilities';
import { NO_CAPABILITIES, type PlatformOperator } from './operationsApi';

const context = 'a'.repeat(43);
const fetcher = vi.fn();
const onOverview = vi.fn();
const me = 'pa_11111111-1111-4111-8111-111111111111';
const colleague = 'pa_33333333-3333-4333-8333-333333333333';
const newcomer = 'pa_55555555-5555-4555-8555-555555555555';
const LIST = 'GET /api/platform-admin/operators';
const REVOKE = `POST /api/platform-admin/operators/${colleague}/revoke`;
const newcomerAddress = 'newcomer@school.example';
const LOOKUP = `GET /api/platform-admin/accounts?email=${encodeURIComponent(newcomerAddress)}`;

function ok(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function operator(overrides: Partial<PlatformOperator> = {}): PlatformOperator {
  return {
    platformAccountId: colleague,
    displayName: '陳同事',
    email: 'colleague@campus.example',
    grantedAt: '2026-10-01T02:00:00.000Z',
    isSelf: false,
    ...overrides,
  };
}

const self = operator({
  platformAccountId: me,
  displayName: '林自己',
  email: 'me@campus.example',
  isSelf: true,
});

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

function Page({
  capabilities = ['account-lookup', 'account-suspension', 'platform-operators'],
}: {
  capabilities?: OpsCapability[] | null;
}) {
  return (
    <OpsCapabilitiesContext.Provider
      value={capabilities === null ? NO_CAPABILITIES : new Set(capabilities)}
    >
      <AdminOperators context={context} suspended={false} onOverview={onOverview} />
    </OpsCapabilitiesContext.Provider>
  );
}

async function roster() {
  return within(await screen.findByRole('list', { name: '目前的平台管理員' }));
}

beforeEach(() => {
  vi.clearAllMocks();
  fetcher.mockReset();
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => vi.unstubAllGlobals());

it('reads nothing and says the list is not open when the API cannot do it', () => {
  const { rerender } = render(<Page capabilities={null} />);
  expect(screen.getByRole('status').textContent).toContain('正在讀取…');
  rerender(<Page capabilities={['account-lookup', 'account-suspension']} />);
  expect(screen.getByRole('heading', { name: '平台管理員名單尚未開通' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '目前的平台管理員' })).toBeNull();
  expect(screen.queryByLabelText('信箱或帳號代號')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '回營運總覽' }));
  expect(onOverview).toHaveBeenCalledTimes(1);
  expect(fetcher).not.toHaveBeenCalled();
});

it('lists platform admins by name and address, with no remove button on yourself', async () => {
  serve({ [LIST]: () => ok({ operators: [self, operator()] }) });
  render(<Page />);
  const list = await roster();
  const mine = within(list.getByRole('listitem', { name: '林自己（你）' }));
  expect(mine.getByText('me@campus.example')).toBeTruthy();
  expect(mine.queryAllByRole('button')).toHaveLength(0);
  const theirs = within(list.getByRole('listitem', { name: '陳同事' }));
  expect(theirs.getByText('colleague@campus.example')).toBeTruthy();
  expect(theirs.getByRole('button', { name: '移除陳同事的平台管理員身分' }).textContent).toBe(
    '移除',
  );
  expect(fetcher.mock.calls[0][1]).toMatchObject({
    method: 'GET',
    headers: { 'X-Campus-Session': context },
  });
});

it('removes a platform admin only after a reason and a confirmation, then reads the list again', async () => {
  let listed = [self, operator()];
  serve({
    [LIST]: () => ok({ operators: listed }),
    [REVOKE]: () => {
      listed = [self];
      return ok({ platformAccountId: colleague, state: 'revoked' });
    },
  });
  render(<Page />);
  fireEvent.click((await roster()).getByRole('button', { name: '移除陳同事的平台管理員身分' }));
  const confirm = within(screen.getByRole('form', { name: '移除陳同事的平台管理員身分？' }));
  expect(confirm.getByText('對方不能再進入平台管理頁，帳號本身照常可以使用。')).toBeTruthy();
  const reason = confirm.getByLabelText('理由');
  expect(document.activeElement).toBe(reason);
  fireEvent.click(confirm.getByRole('button', { name: '確定移除' }));
  expect(confirm.getByText('請寫下理由，至少 5 個字。')).toBeTruthy();
  expect(posts()).toHaveLength(0);

  fireEvent.change(reason, { target: { value: '調離平台營運工作。' } });
  fireEvent.click(confirm.getByRole('button', { name: '確定移除' }));
  const done = await screen.findByText('已移除陳同事的平台管理員身分。');
  await waitFor(() => expect(document.activeElement).toBe(done));
  await waitFor(async () =>
    expect((await roster()).queryByRole('listitem', { name: '陳同事' })).toBeNull(),
  );
  const [sent] = posts();
  expect(sent.url).toBe(`/api/platform-admin/operators/${colleague}/revoke`);
  expect(Object.keys(sent.body).sort()).toEqual(['idempotencyKey', 'reason']);
  expect(sent.body.reason).toBe('調離平台營運工作。');
  expect(fetcher.mock.calls.filter(([, options]) => options?.method === 'GET')).toHaveLength(2);
});

it.each([
  ['PLATFORM_OPERATOR_LAST_ACTIVE', 409, '這是最後一位平台管理員，至少要留一位。'],
  ['PLATFORM_OPERATOR_SELF_REVOKE', 409, '不能移除自己的平台管理員身分，請另一位管理員處理。'],
  ['PLATFORM_OPERATOR_NOT_FOUND', 404, '這個帳號不是平台管理員。'],
  [
    'PLATFORM_OPERATOR_REASON_REQUIRED',
    422,
    '新增或移除平台管理員都要寫下理由（至少 5 個字），這次操作沒有執行。',
  ],
])('shows the refusal %s inside the confirmation', async (code, status, copy) => {
  serve({
    [LIST]: () => ok({ operators: [self, operator()] }),
    [REVOKE]: () => ok({ error: code }, status),
  });
  render(<Page />);
  fireEvent.click((await roster()).getByRole('button', { name: '移除陳同事的平台管理員身分' }));
  const confirm = within(screen.getByRole('form', { name: '移除陳同事的平台管理員身分？' }));
  fireEvent.change(confirm.getByLabelText('理由'), { target: { value: '調離平台營運工作。' } });
  fireEvent.click(confirm.getByRole('button', { name: '確定移除' }));
  expect((await confirm.findByRole('alert')).textContent).toContain(copy);
  expect((await roster()).getByRole('listitem', { name: '陳同事' })).toBeTruthy();
});

it('cancelling a removal sends nothing and returns focus to its button', async () => {
  serve({ [LIST]: () => ok({ operators: [self, operator()] }) });
  render(<Page />);
  fireEvent.click((await roster()).getByRole('button', { name: '移除陳同事的平台管理員身分' }));
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(screen.queryByRole('form')).toBeNull();
  await waitFor(() =>
    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: '移除陳同事的平台管理員身分' }),
    ),
  );
  expect(posts()).toHaveLength(0);
});

it('adds a platform admin by looking the person up first', async () => {
  let listed = [self];
  const person = {
    platformAccountId: newcomer,
    displayName: '張新人',
    state: 'active',
    email: newcomerAddress,
    createdAt: '2026-09-01T02:00:00.000Z',
    signInMethods: ['google'],
    schoolRoles: [],
    isPlatformOperator: false,
    isSelf: false,
  };
  serve({
    [LIST]: () => ok({ operators: listed }),
    [LOOKUP]: () => ok({ accounts: [person] }),
    'POST /api/platform-admin/operators': () => {
      listed = [
        self,
        operator({ platformAccountId: newcomer, displayName: '張新人', email: newcomerAddress }),
      ];
      return ok({ platformAccountId: newcomer, state: 'active' });
    },
  });
  render(<Page />);
  await roster();
  expect(screen.getByRole('heading', { name: '新增平台管理員' })).toBeTruthy();
  fireEvent.change(screen.getByLabelText('信箱或帳號代號'), { target: { value: newcomerAddress } });
  fireEvent.click(screen.getByRole('button', { name: '查詢' }));
  const results = within(await screen.findByRole('list', { name: '查詢結果' }));
  const found = within(results.getByRole('listitem', { name: '張新人' }));
  // This page only adds; suspending stays on the account page.
  expect(found.queryByRole('button', { name: '停用帳號' })).toBeNull();
  fireEvent.click(found.getByRole('button', { name: '設為平台管理員' }));
  fireEvent.change(screen.getByLabelText('理由'), { target: { value: '接手平台客服與審核。' } });
  fireEvent.click(screen.getByRole('button', { name: '確定設為平台管理員' }));
  expect(await screen.findByText('張新人現在是平台管理員。')).toBeTruthy();
  await waitFor(async () =>
    expect((await roster()).getByRole('listitem', { name: '張新人' })).toBeTruthy(),
  );
  expect(posts()[0]).toMatchObject({
    url: '/api/platform-admin/operators',
    body: { platformAccountId: newcomer, reason: '接手平台客服與審核。' },
  });
});

it('keeps adding out of the page when the lookup is not open', async () => {
  serve({ [LIST]: () => ok({ operators: [self] }) });
  render(<Page capabilities={['platform-operators']} />);
  await roster();
  expect(screen.queryByRole('heading', { name: '新增平台管理員' })).toBeNull();
  expect(screen.queryByLabelText('信箱或帳號代號')).toBeNull();
});

it('says so when the list cannot be read, instead of showing an empty list', async () => {
  serve({});
  render(<Page capabilities={['platform-operators']} />);
  expect((await screen.findByRole('alert')).textContent).not.toBe('');
  expect(screen.queryByText('目前沒有平台管理員。')).toBeNull();
});

it('keeps the list read-only while it is read again and after that read fails', async () => {
  let answer: () => Promise<Response> = async () => ok({ operators: [self, operator()] });
  fetcher.mockImplementation(async (url: string, options?: RequestInit) =>
    `${options?.method ?? 'GET'} ${url}` === LIST ? answer() : ok({}, 200),
  );
  render(<Page />);
  let list = await roster();
  fireEvent.click(list.getByRole('button', { name: '移除陳同事的平台管理員身分' }));
  expect(screen.getByRole('form', { name: '移除陳同事的平台管理員身分？' })).toBeTruthy();

  // Reading the list again: the open confirmation closes and nobody can be removed.
  let release!: (response: Response) => void;
  answer = () => new Promise<Response>((resolve) => (release = resolve));
  fireEvent.click(screen.getByRole('button', { name: '重新讀取名單' }));
  await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(2));
  expect(screen.queryByRole('form')).toBeNull();
  list = await roster();
  let remove = list.getByRole('button', {
    name: '移除陳同事的平台管理員身分',
  }) as HTMLButtonElement;
  expect(remove.disabled).toBe(true);
  fireEvent.click(remove);
  expect(screen.queryByRole('form')).toBeNull();

  // That read fails: the names stay, the button stays off.
  release(ok({ error: 'SERVICE_UNAVAILABLE' }, 503));
  expect((await screen.findByRole('alert')).textContent).not.toBe('');
  list = await roster();
  remove = list.getByRole('button', { name: '移除陳同事的平台管理員身分' }) as HTMLButtonElement;
  expect(remove.disabled).toBe(true);
  fireEvent.click(remove);
  expect(screen.queryByRole('form')).toBeNull();
  expect(posts()).toHaveLength(0);

  // A fresh read brings removing back.
  answer = async () => ok({ operators: [self, operator()] });
  fireEvent.click(screen.getByRole('button', { name: '重新讀取名單' }));
  await waitFor(async () =>
    expect(
      (
        (await roster()).getByRole('button', {
          name: '移除陳同事的平台管理員身分',
        }) as HTMLButtonElement
      ).disabled,
    ).toBe(false),
  );
  expect(screen.queryByRole('alert')).toBeNull();
  expect(posts()).toHaveLength(0);
});
