import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { FoodCounterEnabledProvider } from '@/components/FoodCounterEnabledProvider';
import { AdminWorkspace } from './AdminWorkspace';
import { AdminLogin } from './AdminLogin';

const mocks = vi.hoisted(() => ({
  auth: {
    session: null as null | {
      platformAccountId: string;
      context: string;
      isPlatformOperator: boolean;
      schoolRoles?: Array<{
        tenantId: string;
        schoolName: string;
        role: 'school_admin' | 'school_staff';
      }>;
    },
    loading: false,
    error: '',
    pendingLogout: false,
    refresh: vi.fn(),
    logout: vi.fn(),
  },
  replace: vi.fn(),
}));
vi.mock('@/features/nuni/Session', () => ({ useNuniSession: () => mocks.auth }));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({
    children,
    header,
  }: {
    children: React.ReactNode;
    header?: React.ReactNode;
  }) => (
    <>
      {header}
      <a href="#page-content">跳到主要內容</a>
      <main id="page-content" tabIndex={-1}>
        {children}
      </main>
    </>
  ),
}));
vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: mocks.replace }),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
const tenant = {
  kind: 'tenant',
  applicationId: null,
  tenantId: 'school-one',
  displayName: '第一學校',
  emailDomain: 'one.edu.tw',
  lifecycle: 'open',
  description: '原有說明',
  modules: { leave: true, identity: true, food: false },
  peopleCount: 2,
  merchantCount: 0,
};
const context = 'a'.repeat(43);
const principal = {
  platformAccountId: 'pa_00000000-0000-0000-0000-000000000001',
  context,
  isPlatformOperator: true,
};
const inactiveProxy = {
  tenantId: tenant.tenantId,
  expiresAt: new Date(0).toISOString(),
  extended: false,
  ended: true,
};
const staff = {
  tenantId: tenant.tenantId,
  displayName: tenant.displayName,
  tenantState: 'open',
  hasRoleAdmin: true,
  roleAdmins: [{ personId: 'admin-1', displayName: '校方負責人' }],
  people: [
    {
      personId: 'admin-1',
      displayName: '校方負責人',
      email: 'admin@one.edu.tw',
      role: 'school_admin',
      roleLabel: '學校管理員',
      state: 'active',
      stateLabel: '使用中',
    },
  ],
  honesty: '依本次載入的名單',
};
const noStaff = {
  ...staff,
  tenantState: 'provisioned',
  hasRoleAdmin: false,
  roleAdmins: [],
  people: [],
};
function ok(value: unknown) {
  return new Response(JSON.stringify(value), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });
}
/** What the workbench reads for one school unless a test says otherwise. */
function standard(url: string, schools: unknown[] = [tenant], people: unknown = staff) {
  if (url.endsWith('/proxy')) return ok(inactiveProxy);
  if (url.includes('/people?tenantId=')) return ok(people);
  return ok({ schools });
}
const provisioned = { ...tenant, lifecycle: 'provisioned' };
function posts() {
  return fetcher.mock.calls.filter(([, options]) => options?.method === 'POST');
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
const fetcher = vi.fn();
beforeEach(() => {
  vi.clearAllMocks();
  window.history.replaceState(null, '', '/admin');
  mocks.auth = {
    session: { ...principal },
    loading: false,
    error: '',
    pendingLogout: false,
    refresh: vi.fn().mockResolvedValue(undefined),
    logout: vi.fn().mockResolvedValue(undefined),
  };
  fetcher.mockReset().mockImplementation(async (url: string) => standard(url));
  vi.stubGlobal('fetch', fetcher);
});
afterEach(() => {
  window.history.replaceState(null, '', '/admin');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The sidebar destination (the overview's 營運管理 list also has a 學校與成員 row). */
function schoolsNavButton() {
  const nav = screen.queryByRole('navigation', { name: '平台管理項目' });
  return nav ? within(nav).queryByRole('button', { name: /^學校$/ }) : null;
}

function renderSchools() {
  const view = render(<AdminWorkspace />);
  const button = schoolsNavButton();
  if (button) fireEvent.click(button);
  return view;
}

it('does not request management data for guests or non-operators', () => {
  mocks.auth.session = null;
  const view = renderSchools();
  expect(screen.getByText('請先登入管理員帳號')).toBeTruthy();
  mocks.auth.session = { ...principal, isPlatformOperator: false };
  view.rerender(<AdminWorkspace />);
  expect(screen.getByRole('heading', { name: '目前帳號沒有管理權限' })).toBeTruthy();
  expect(screen.queryByText(/這個帳號不是平台管理員/)).toBeNull();
  // A student has no school page to go to, so none is offered.
  expect(screen.queryByRole('link', { name: '前往學校管理頁' })).toBeNull();
  // A school's own administrator lands here by mistake: point to their page.
  mocks.auth.session = {
    ...principal,
    isPlatformOperator: false,
    schoolRoles: [{ tenantId: 'school-one', schoolName: '第一學校', role: 'school_admin' }],
  };
  view.rerender(<AdminWorkspace />);
  expect(screen.getByRole('link', { name: '前往學校管理頁' }).getAttribute('href')).toBe(
    '/school/admin',
  );
  expect(fetcher).not.toHaveBeenCalled();
});

it('uses the current operator session and keeps an open school read-only until proxy starts', async () => {
  let proxy = inactiveProxy;
  fetcher.mockImplementation(async (url: string) => {
    if (url.endsWith('/proxy/start')) {
      proxy = {
        ...inactiveProxy,
        ended: false,
        expiresAt: new Date(Date.now() + 900000).toISOString(),
      };
      return ok(proxy);
    }
    if (url.endsWith('/proxy')) return ok(proxy);
    return standard(url);
  });
  renderSchools();
  fireEvent.click(await screen.findByRole('button', { name: '管理第一學校' }));
  expect(
    (screen.getByLabelText('學校名稱') as HTMLInputElement).closest('fieldset')!.disabled,
  ).toBe(true);
  const account = await screen.findByLabelText('對方的 Google 登入信箱');
  expect(account).toHaveProperty('disabled', true);
  expect(
    screen.getByText('已開通的學校要先在上方開始代操作，才能新增或調整校方人員。'),
  ).toBeTruthy();
  fireEvent.click(await screen.findByRole('button', { name: '開始代操作' }));
  // Nothing is sent until the scope is reviewed.
  expect(await screen.findByRole('heading', { name: '確認開始學校代操作' })).toBeTruthy();
  expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/proxy/start'))).toBe(false);
  const confirmStart = screen.getByRole('button', { name: '確認開始代操作' });
  expect(confirmStart).toHaveProperty('disabled', true);
  fireEvent.click(screen.getByLabelText('已核對學校與代操作範圍'));
  fireEvent.click(confirmStart);
  expect(await screen.findByRole('heading', { name: '學校代操作已開始' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '完成' }));
  await waitFor(() =>
    expect(
      (screen.getByLabelText('學校名稱') as HTMLInputElement).closest('fieldset')!.disabled,
    ).toBe(false),
  );
  expect(account).toHaveProperty('disabled', false);
  expect(fetcher.mock.calls[0][1]).toMatchObject({
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { 'X-Campus-Session': context },
  });
  expect(screen.queryByText('已使用平台管理員帳號登入')).toBeNull();
});

it('keeps the proxy unconfirmed when starting it fails, and says nothing started', async () => {
  fetcher.mockImplementation(async (url: string) =>
    url.endsWith('/proxy/start') ? new Response('{}', { status: 503 }) : standard(url),
  );
  renderSchools();
  fireEvent.click(await screen.findByRole('button', { name: '管理第一學校' }));
  fireEvent.click(await screen.findByRole('button', { name: '開始代操作' }));
  fireEvent.click(screen.getByLabelText('已核對學校與代操作範圍'));
  fireEvent.click(screen.getByRole('button', { name: '確認開始代操作' }));
  expect(await screen.findByRole('heading', { name: '開始學校代操作未完成' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '學校代操作已開始' })).toBeNull();
  expect(
    (screen.getByLabelText('學校名稱') as HTMLInputElement).closest('fieldset')!.disabled,
  ).toBe(true);
});

it('reviews ending the proxy and shows the receipt only after the server answers', async () => {
  let proxy = { ...inactiveProxy, ended: false, expiresAt: new Date(Date.now() + 900000).toISOString() };
  fetcher.mockImplementation(async (url: string) => {
    if (url.endsWith('/proxy/end')) {
      proxy = { ...proxy, ended: true };
      return ok(proxy);
    }
    if (url.endsWith('/proxy')) return ok(proxy);
    return standard(url);
  });
  renderSchools();
  fireEvent.click(await screen.findByRole('button', { name: '管理第一學校' }));
  fireEvent.click(await screen.findByRole('button', { name: '結束代操作' }));
  expect(screen.getByText('學校資料恢復唯讀')).toBeTruthy();
  expect(posts()).toHaveLength(0);
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '確認結束代操作' }));
  expect(await screen.findByRole('heading', { name: '代操作已結束' })).toBeTruthy();
  expect(posts().map(([url]) => url)).toEqual(['/api/platform-admin/schools/school-one/proxy/end']);
});

it('shows an expired proxy as read-only and keeps the draft', async () => {
  fetcher.mockImplementation(async (url: string) =>
    url.endsWith('/proxy')
      ? ok({ ...inactiveProxy, ended: false, expiresAt: new Date(Date.now() - 1000).toISOString() })
      : standard(url),
  );
  renderSchools();
  fireEvent.click(await screen.findByRole('button', { name: '管理第一學校' }));
  expect(await screen.findByRole('heading', { name: '代操作已到期' })).toBeTruthy();
  expect(screen.getByText('唯讀')).toBeTruthy();
  expect(screen.getByRole('button', { name: '重新開始代操作' })).toBeTruthy();
});

it('requires a reason and confirmation before closing a school', async () => {
  fetcher.mockImplementation(async (url: string) =>
    url.endsWith('/suspend')
      ? ok({ tenantId: tenant.tenantId, tenantState: 'suspended' })
      : standard(url),
  );
  renderSchools();
  fireEvent.click(await screen.findByRole('button', { name: '管理第一學校' }));
  fireEvent.click(screen.getByRole('button', { name: '關閉學校' }));
  expect(fetcher.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(0);
  const form = screen.getByLabelText('操作原因').closest('form')!;
  fireEvent.submit(form);
  expect(fetcher.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(0);
  fireEvent.change(screen.getByLabelText('操作原因'), { target: { value: '校方要求暫時關閉' } });
  // R215: nothing is sent until the operator confirms 「我已核對內容」.
  fireEvent.submit(form);
  expect(fetcher.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(0);
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.submit(form);
  expect(await screen.findByRole('heading', { name: '學校已關閉' })).toBeTruthy();
  const post = fetcher.mock.calls.find(([, options]) => options.method === 'POST')!;
  expect(post[0]).toBe('/api/platform-admin/schools/school-one/suspend');
  expect(JSON.parse(post[1].body)).toMatchObject({
    reason: '校方要求暫時關閉',
    idempotencyKey: expect.any(String),
  });
});

it('names an unexpected lifecycle answer as unconfirmed, not as not done', async () => {
  fetcher.mockImplementation(async (url: string) =>
    url.endsWith('/suspend') ? ok({ tenantId: tenant.tenantId }) : standard(url),
  );
  renderSchools();
  fireEvent.click(await screen.findByRole('button', { name: '管理第一學校' }));
  fireEvent.click(screen.getByRole('button', { name: '關閉學校' }));
  fireEvent.change(screen.getByLabelText('操作原因'), { target: { value: '校方要求暫時關閉' } });
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.submit(screen.getByLabelText('操作原因').closest('form')!);
  expect(await screen.findByRole('heading', { name: '確認學校狀態' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '關閉學校未完成' })).toBeNull();
  expect(screen.queryByRole('heading', { name: '學校已關閉' })).toBeNull();
  expect(screen.getByRole('button', { name: '確定關閉學校' })).toHaveProperty('disabled', true);
  expect(screen.getByRole('button', { name: '重新讀取學校狀態' })).toBeTruthy();
});

it('blocks same-tick duplicate mutations and keeps a retry key after an uncertain failure', async () => {
  const pending = deferred<Response>();
  fetcher.mockImplementation(async (url: string, options: RequestInit) =>
    options.method === 'POST' ? pending.promise : standard(url, [provisioned]),
  );
  renderSchools();
  fireEvent.click(await screen.findByRole('button', { name: '繼續開通第一學校' }));
  fireEvent.change(screen.getByLabelText('學校名稱'), { target: { value: '更新學校' } });
  const form = screen.getByLabelText('學校名稱').closest('form')!;
  act(() => {
    fireEvent.submit(form);
    fireEvent.submit(form);
  });
  expect(fetcher.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(1);
  await act(async () => {
    pending.resolve(new Response('{}', { status: 503 }));
  });
  await screen.findByRole('alert');
  fireEvent.submit(form);
  const posts = fetcher.mock.calls.filter(([, options]) => options.method === 'POST');
  expect(posts).toHaveLength(2);
  expect(JSON.parse(posts[1][1].body).idempotencyKey).toBe(
    JSON.parse(posts[0][1].body).idempotencyKey,
  );
});

it('masks previous account data and rejects a late response after account change', async () => {
  const first = deferred<Response>();
  fetcher.mockImplementation((_url: string, options: RequestInit) =>
    (options.headers as Record<string, string>)['X-Campus-Session'] === context
      ? first.promise
      : Promise.resolve(ok({ schools: [{ ...tenant, displayName: '第二帳號學校' }] })),
  );
  const view = renderSchools();
  const oldSignal = fetcher.mock.calls[0][1].signal as AbortSignal;
  mocks.auth.session = {
    ...principal,
    platformAccountId: 'pa_00000000-0000-0000-0000-000000000002',
    context: 'b'.repeat(43),
  };
  view.rerender(<AdminWorkspace />);
  fireEvent.click(schoolsNavButton()!);
  await screen.findByRole('button', { name: '管理第二帳號學校' });
  await act(async () => first.resolve(ok({ schools: [tenant] })));
  expect(screen.queryByText('第一學校')).toBeNull();
  expect(oldSignal.aborted).toBe(true);
  mocks.auth.session = { ...principal, isPlatformOperator: false };
  view.rerender(<AdminWorkspace />);
  expect(screen.queryByText('第二帳號學校')).toBeNull();
});

it('preserves an unfinished school form while session verification refreshes', async () => {
  const view = renderSchools();
  fireEvent.click(await screen.findByRole('button', { name: '管理第一學校' }));
  fireEvent.change(screen.getByLabelText('學校名稱'), { target: { value: '尚未儲存的名稱' } });
  mocks.auth.loading = true;
  view.rerender(<AdminWorkspace />);
  expect(screen.getByText('正在重新確認管理權限…')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '← 所有學校' })).toBeNull();
  mocks.auth.loading = false;
  view.rerender(<AdminWorkspace />);
  await screen.findByRole('button', { name: '← 所有學校' });
  expect((screen.getByLabelText('學校名稱') as HTMLInputElement).value).toBe('尚未儲存的名稱');
});

it('preserves a draft and pauses edits when a background reload fails', async () => {
  const view = renderSchools();
  fireEvent.click(await screen.findByRole('button', { name: '管理第一學校' }));
  fireEvent.change(screen.getByLabelText('學校名稱'), { target: { value: '連線中斷前的草稿' } });
  mocks.auth.loading = true;
  view.rerender(<AdminWorkspace />);
  fetcher.mockResolvedValue(new Response('{}', { status: 503 }));
  mocks.auth.loading = false;
  view.rerender(<AdminWorkspace />);
  await screen.findByRole('button', { name: '重新讀取學校' });
  expect((screen.getByLabelText('學校名稱') as HTMLInputElement).value).toBe('連線中斷前的草稿');
  expect(screen.getByLabelText('學校名稱').closest('fieldset')!.disabled).toBe(true);
  // Leaving is always possible, even while the page cannot be trusted for edits.
  expect(screen.getByRole('button', { name: '← 所有學校' })).toHaveProperty('disabled', false);
  fetcher.mockImplementation(async (url: string) => standard(url));
  fireEvent.click(screen.getByRole('button', { name: '重新讀取學校' }));
  await waitFor(() => expect(screen.queryByRole('button', { name: '重新讀取學校' })).toBeNull());
  expect((screen.getByLabelText('學校名稱') as HTMLInputElement).value).toBe('連線中斷前的草稿');
});

it('recovers from load errors and reads the actual audit response shape', async () => {
  let schoolReads = 0;
  fetcher.mockImplementation(async (url: string) => {
    if (url.endsWith('/schools') && ++schoolReads <= 2) return new Response('{}', { status: 503 });
    return standard(url);
  });
  renderSchools();
  fireEvent.click(await screen.findByRole('button', { name: '重新讀取學校' }));
  await screen.findByRole('button', { name: '管理第一學校' });
  fetcher.mockResolvedValueOnce(
    ok({
      records: [
        {
          id: 'audit-1',
          actionLabel: '改學校資料',
          actorName: '營運人員',
          targetSchoolName: '第一學校',
          detail: '更新說明',
          createdAt: new Date().toISOString(),
          via: 'proxy',
          before: { description: '前' },
          after: { description: '後' },
        },
      ],
    }),
  );
  fireEvent.click(screen.getByRole('button', { name: '稽核紀錄' }));
  await screen.findByText('改學校資料');
  expect(screen.getByText('營運人員 · 第一學校 · 代為操作')).toBeTruthy();
  expect(screen.getByText('查看變更內容')).toBeTruthy();
  expect(screen.getByText(/搜尋僅套用本次已載入紀錄（目前 1 筆）/)).toBeTruthy();
  expect(screen.getByText(/未包含完整歷史/)).toBeTruthy();
});

it('keeps existing non-operator sessions intact until explicit logout', () => {
  mocks.auth.session = { ...principal, isPlatformOperator: false };
  render(<AdminLogin />);
  expect(screen.queryByLabelText('電子郵件')).toBeNull();
  expect(mocks.auth.logout).not.toHaveBeenCalled();
  expect(screen.getByRole('heading', { name: '目前帳號沒有管理權限' })).toBeTruthy();
  expect(screen.getByText('已登入帳號未被授予平台管理能力。')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重新確認權限' }));
  expect(mocks.auth.refresh).toHaveBeenCalledOnce();
  fireEvent.click(screen.getByRole('button', { name: '登出目前帳號' }));
  expect(mocks.auth.logout).toHaveBeenCalledOnce();
  expect(fetcher).not.toHaveBeenCalled();
});

it('shows a confirmed operator and an unreadable capability as distinct states', () => {
  const view = render(<AdminLogin />);
  expect(screen.getByRole('heading', { name: '管理員權限已確認' })).toBeTruthy();
  view.unmount();
  mocks.auth.session = null;
  mocks.auth.error = '暫時無法連線';
  render(<AdminLogin />);
  expect(screen.getByRole('heading', { name: '重新確認管理能力' })).toBeTruthy();
  expect(screen.getByText('無法讀取管理能力')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '管理員權限已確認' })).toBeNull();
  expect(screen.queryByLabelText('電子郵件')).toBeNull();
});

it('reports a failed operator login without claiming access', async () => {
  mocks.auth.session = null;
  fetcher.mockResolvedValue(ok({ authenticated: true, ...principal, isPlatformOperator: false }));
  render(<AdminLogin />);
  expect(screen.queryByText(/僅限平台營運帳號/)?.className ?? '').toMatch(/srOnly/);
  fireEvent.change(screen.getByLabelText('電子郵件'), {
    target: { value: 'operator@example.test' },
  });
  fireEvent.change(screen.getByLabelText('密碼'), { target: { value: 'test-only-password' } });
  fireEvent.click(screen.getByRole('button', { name: '登入並確認權限' }));
  const alert = await screen.findByRole('alert');
  expect(alert.textContent).toContain('管理員登入未完成');
  expect(mocks.auth.refresh).not.toHaveBeenCalled();
  expect(mocks.replace).not.toHaveBeenCalled();
});

it('routes administrator Google sign-in through the shared flow and preserves the admin task', () => {
  mocks.auth.session = null;
  render(<AdminLogin />);
  const login = new URL(
    (screen.getByRole('link', { name: '使用 Google 登入' }) as HTMLAnchorElement).href,
  );
  expect(login.pathname).toBe('/classroom/login');
  expect(login.searchParams.get('returnUrl')).toBe('/admin');
  expect(fetcher).not.toHaveBeenCalled();
});

async function submitOperatorLogin() {
  fireEvent.change(screen.getByLabelText('電子郵件'), {
    target: { value: 'operator@example.test' },
  });
  fireEvent.change(screen.getByLabelText('密碼'), { target: { value: 'test-only-password' } });
  fireEvent.submit(screen.getByLabelText('密碼').closest('form')!);
  await waitFor(() => expect(mocks.auth.refresh).toHaveBeenCalled());
}

it('returns to a sanitized admin task after login', async () => {
  mocks.auth.session = null;
  fetcher.mockResolvedValue(ok({ authenticated: true, ...principal }));
  window.history.replaceState(
    null,
    '',
    `/admin/login?returnUrl=${encodeURIComponent('/admin/ops?tab=people')}`,
  );
  render(<AdminLogin />);
  const google = new URL(
    (screen.getByRole('link', { name: '使用 Google 登入' }) as HTMLAnchorElement).href,
  );
  expect(google.searchParams.get('returnUrl')).toBe('/admin/ops?tab=people');
  await submitOperatorLogin();
  expect(mocks.replace).toHaveBeenCalledWith('/admin/ops?tab=people');
});

it('does not stack a leftover login fragment onto the ops return hash', async () => {
  mocks.auth.session = null;
  fetcher.mockResolvedValue(ok({ authenticated: true, ...principal }));
  window.history.replaceState(
    null,
    '',
    `/admin/login?returnUrl=${encodeURIComponent('/admin/ops#affiliation')}#affiliation`,
  );
  render(<AdminLogin />);
  expect(screen.getByRole('link', { name: '使用 Google 登入' }).getAttribute('href')).toBe(
    '/classroom/login?returnUrl=%2Fadmin%2Fops%23affiliation#',
  );
  await submitOperatorLogin();
  expect(mocks.replace).toHaveBeenCalledWith('/admin/ops#affiliation');
  expect(window.location.hash).toBe('');
});

it('falls back to /admin when returnUrl is off-site', async () => {
  mocks.auth.session = null;
  fetcher.mockResolvedValue(ok({ authenticated: true, ...principal }));
  window.history.replaceState(
    null,
    '',
    `/admin/login?returnUrl=${encodeURIComponent('https://evil.test')}`,
  );
  render(<AdminLogin />);
  await submitOperatorLogin();
  expect(mocks.replace).toHaveBeenCalledWith('/admin');
});

it('keeps a legal ops hash on the already-signed-in operator shortcut', () => {
  window.history.replaceState(
    null,
    '',
    `/admin/login?returnUrl=${encodeURIComponent('/admin/ops#people')}`,
  );
  render(<AdminLogin />);
  expect(screen.getByRole('link', { name: '進入管理台' }).getAttribute('href')).toBe(
    '/admin/ops#people',
  );
});

it('submits blank-default login once and refreshes before navigating', async () => {
  mocks.auth.session = null;
  const login = deferred<Response>(),
    refresh = deferred<void>();
  mocks.auth.refresh.mockReturnValue(refresh.promise);
  fetcher.mockReturnValue(login.promise);
  render(<AdminLogin />);
  expect((screen.getByLabelText('電子郵件') as HTMLInputElement).value).toBe('');
  expect((screen.getByLabelText('密碼') as HTMLInputElement).value).toBe('');
  fireEvent.change(screen.getByLabelText('電子郵件'), {
    target: { value: 'operator@example.test' },
  });
  fireEvent.change(screen.getByLabelText('密碼'), { target: { value: 'test-only-password' } });
  const form = screen.getByLabelText('密碼').closest('form')!;
  act(() => {
    fireEvent.submit(form);
    fireEvent.submit(form);
  });
  expect(fetcher).toHaveBeenCalledOnce();
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
    email: 'operator@example.test',
    password: 'test-only-password',
  });
  await act(async () => login.resolve(ok({ authenticated: true, ...principal })));
  expect(mocks.auth.refresh).toHaveBeenCalledOnce();
  expect(mocks.replace).not.toHaveBeenCalled();
  await act(async () => refresh.resolve());
  expect(mocks.replace).toHaveBeenCalledWith('/admin');
});

it('ignores login completion after leaving the page', async () => {
  mocks.auth.session = null;
  const login = deferred<Response>();
  fetcher.mockReturnValue(login.promise);
  const view = render(<AdminLogin />);
  fireEvent.change(screen.getByLabelText('電子郵件'), {
    target: { value: 'operator@example.test' },
  });
  fireEvent.change(screen.getByLabelText('密碼'), { target: { value: 'test-only-password' } });
  fireEvent.submit(screen.getByLabelText('密碼').closest('form')!);
  view.unmount();
  await act(async () => login.resolve(ok({ authenticated: true, ...principal })));
  expect(mocks.auth.refresh).not.toHaveBeenCalled();
  expect(mocks.replace).not.toHaveBeenCalled();
});

const report = {
  id: 'report-1',
  tenantId: 'school-one',
  postId: 'post-1',
  state: 'open',
  version: 3,
  reason: 'privacy',
  createdAt: new Date().toISOString(),
  detail: '包含他人個資',
  snapshot: {
    id: 'post-1',
    tenantId: 'school-one',
    tenantName: '第一學校',
    communityId: 'board-1',
    communityName: '校園交流',
    text: '檢舉時的公開內容',
    author: { displayName: '同學甲', isSelf: false },
    publishedAt: new Date().toISOString(),
    version: 2,
  },
  decisionReason: null,
  canDecide: true,
};

it('loads real report snapshots and sends one version-bound decision after confirmation', async () => {
  const decision = deferred<Response>();
  let closed = false;
  fetcher.mockImplementation(async (url: string, options: RequestInit) => {
    if (options.method === 'POST') return decision.promise;
    if (url.includes('/reports?')) return ok({ items: closed ? [] : [report] });
    return ok({ schools: [tenant] });
  });
  renderSchools();
  fireEvent.click(screen.getByRole('button', { name: '社群檢舉' }));
  await screen.findByText('檢舉時的公開內容');
  fireEvent.click(screen.getByRole('button', { name: '檢舉：校園交流' }));
  fireEvent.click(await screen.findByRole('button', { name: '隱藏貼文' }));
  expect(fetcher.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(0);
  fireEvent.change(screen.getByLabelText('處理原因'), {
    target: { value: '包含未經同意公開的個資' },
  });
  fireEvent.submit(screen.getByLabelText('處理原因').closest('form')!);
  expect(fetcher.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(0);
  expect(screen.getByRole('heading', { name: '確認隱藏被檢舉貼文' })).toBeTruthy();
  const confirmButton = screen.getByRole('button', { name: '確認隱藏被檢舉貼文' });
  expect(confirmButton).toHaveProperty('disabled', true);
  fireEvent.click(screen.getByRole('checkbox', { name: '我已核對內容' }));
  const form = confirmButton.closest('form')!;
  act(() => {
    fireEvent.submit(form);
    fireEvent.submit(form);
  });
  const posts = fetcher.mock.calls.filter(([, options]) => options.method === 'POST');
  expect(posts).toHaveLength(1);
  expect(posts[0][0]).toBe('/api/platform-admin/reports/report-1/decision');
  expect(JSON.parse(posts[0][1].body)).toEqual({
    decision: 'hide',
    reason: '包含未經同意公開的個資',
    expectedVersion: 3,
    idempotencyKey: expect.any(String),
  });
  closed = true;
  await act(async () => decision.resolve(ok({ ...report, state: 'hidden', version: 4 })));
  expect(await screen.findByRole('heading', { name: '貼文已隱藏' })).toBeTruthy();
  expect(screen.getByText('包含未經同意公開的個資')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '返回工作台' }));
  await screen.findByText('目前沒有待處理的檢舉。');
});

it('keeps the decision draft and shows a distinct write-failed state when the server refuses', async () => {
  fetcher.mockImplementation(async (url: string, options: RequestInit) => {
    if (options.method === 'POST') return new Response('{}', { status: 503 });
    if (url.includes('/reports?')) return ok({ items: [report] });
    return ok({ schools: [tenant] });
  });
  renderSchools();
  fireEvent.click(screen.getByRole('button', { name: '社群檢舉' }));
  fireEvent.click(await screen.findByRole('button', { name: '檢舉：校園交流' }));
  fireEvent.click(await screen.findByRole('button', { name: '駁回檢舉' }));
  fireEvent.change(screen.getByLabelText('處理原因'), { target: { value: '內容未違反社群規範' } });
  fireEvent.submit(screen.getByLabelText('處理原因').closest('form')!);
  fireEvent.click(screen.getByRole('checkbox', { name: '我已核對內容' }));
  fireEvent.click(screen.getByRole('button', { name: '確認駁回檢舉' }));
  expect(await screen.findByRole('heading', { name: '社群檢舉變更未完成' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '檢舉已駁回' })).toBeNull();
  expect((screen.getByLabelText('處理原因') as HTMLTextAreaElement).value).toBe('內容未違反社群規範');
  expect(screen.getByRole('button', { name: '重新核對目前紀錄' })).toBeTruthy();
});

it('does not offer a report decision when the server denies that operator action', async () => {
  fetcher.mockImplementation(async (url: string) =>
    url.includes('/reports?')
      ? ok({ items: [{ ...report, canDecide: false }] })
      : ok({ schools: [tenant] }),
  );
  renderSchools();
  fireEvent.click(screen.getByRole('button', { name: '社群檢舉' }));
  fireEvent.click(await screen.findByRole('button', { name: '檢舉：校園交流' }));
  await screen.findByText('這筆檢舉目前無法由你的帳號處理。');
  expect(screen.queryByRole('button', { name: '隱藏貼文' })).toBeNull();
  expect(screen.queryByRole('button', { name: '駁回檢舉' })).toBeNull();
});

it('requires a valid operator login response before refreshing or navigating', async () => {
  mocks.auth.session = null;
  fetcher.mockResolvedValue(ok({ authenticated: true, ...principal, isPlatformOperator: false }));
  render(<AdminLogin />);
  fireEvent.change(screen.getByLabelText('電子郵件'), {
    target: { value: 'operator@example.test' },
  });
  fireEvent.change(screen.getByLabelText('密碼'), { target: { value: 'test-only-password' } });
  fireEvent.submit(screen.getByLabelText('密碼').closest('form')!);
  await screen.findByText('收到的資料不完整，請重新讀取。');
  expect(mocks.auth.refresh).not.toHaveBeenCalled();
  expect(mocks.replace).not.toHaveBeenCalled();
});

it('refuses a profile write once the proxy expires, even before the timer redraws', async () => {
  const started = Date.now();
  fetcher.mockImplementation(async (url: string) =>
    url.endsWith('/proxy')
      ? ok({ ...inactiveProxy, ended: false, expiresAt: new Date(started + 900000).toISOString() })
      : standard(url),
  );
  renderSchools();
  fireEvent.click(await screen.findByRole('button', { name: '管理第一學校' }));
  await screen.findByRole('button', { name: '結束代操作' });
  vi.spyOn(Date, 'now').mockReturnValue(started + 900001);
  fireEvent.submit(screen.getByLabelText('學校名稱').closest('form')!);
  expect(fetcher.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(0);
});

it('rejects mismatched tenant data in a report snapshot', async () => {
  fetcher.mockImplementation(async (url: string) =>
    url.includes('/reports?')
      ? ok({
          items: [{ ...report, snapshot: { ...report.snapshot, tenantId: 'different-school' } }],
        })
      : ok({ schools: [tenant] }),
  );
  renderSchools();
  fireEvent.click(screen.getByRole('button', { name: '社群檢舉' }));
  await screen.findByText('收到的資料不完整，請重新讀取。');
  expect(screen.queryByText('檢舉時的公開內容')).toBeNull();
  expect(screen.queryByRole('button', { name: '隱藏貼文' })).toBeNull();
});

it('creates one real public board for a provisioned school and refreshes the list', async () => {
  const pending = deferred<Response>();
  const board = {
    tenantId: tenant.tenantId,
    tenantName: tenant.displayName,
    id: 'board-2',
    name: '跨校讀書會',
    description: '交流讀書方法',
    joinPolicy: 'open',
    postingPolicy: 'members',
    canPost: true,
  };
  let created = false;
  fetcher.mockImplementation(async (url: string, options: RequestInit) => {
    if (options.method === 'POST') return pending.promise;
    if (url.endsWith('/boards')) return ok({ items: created ? [board] : [] });
    return ok({
      schools: [
        { ...tenant, lifecycle: 'provisioned' },
        { ...tenant, tenantId: 'closed-school', displayName: '已關閉學校', lifecycle: 'suspended' },
      ],
    });
  });
  renderSchools();
  fireEvent.click(screen.getByRole('button', { name: '社群檢舉' }));
  fireEvent.click(screen.getByRole('button', { name: '公開看板' }));
  await screen.findByRole('heading', { name: '目前沒有公開看板' });
  expect(screen.queryByText(/不會開放校務資料/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '建立公開看板' }));
  await screen.findByLabelText('看板所屬學校');
  expect(screen.queryByRole('option', { name: '已關閉學校' })).toBeNull();
  fireEvent.change(screen.getByLabelText('看板所屬學校'), { target: { value: tenant.tenantId } });
  fireEvent.change(screen.getByLabelText('看板名稱'), { target: { value: '跨校讀書會' } });
  fireEvent.change(screen.getByLabelText('看板說明'), { target: { value: '交流讀書方法' } });
  const form = screen.getByLabelText('看板名稱').closest('form')!;
  act(() => {
    fireEvent.submit(form);
    fireEvent.submit(form);
  });
  const posts = fetcher.mock.calls.filter(([, options]) => options.method === 'POST');
  expect(posts).toHaveLength(1);
  expect(posts[0][0]).toBe('/api/platform-admin/boards');
  expect(JSON.parse(posts[0][1].body)).toEqual({
    tenantId: tenant.tenantId,
    name: '跨校讀書會',
    description: '交流讀書方法',
    idempotencyKey: expect.any(String),
  });
  created = true;
  await act(async () => pending.resolve(ok(board)));
  // R305: the receipt names what the server created.
  await screen.findByRole('heading', { name: '公開看板已建立' });
  expect(screen.getByText('交流讀書方法', { selector: 'dd' })).toBeTruthy();
  await screen.findByText((_, node) => node?.tagName === 'P' && node.textContent === '所屬校園：第一學校');
  expect((screen.getByLabelText('看板名稱') as HTMLInputElement).value).toBe('');
});

it('does not create a public board without an eligible school or a valid name', async () => {
  fetcher.mockImplementation(async (url: string) =>
    url.endsWith('/boards')
      ? ok({ items: [] })
      : ok({ schools: [{ ...tenant, lifecycle: 'suspended' }] }),
  );
  renderSchools();
  fireEvent.click(screen.getByRole('button', { name: '社群檢舉' }));
  fireEvent.click(screen.getByRole('button', { name: '公開看板' }));
  fireEvent.click(screen.getByRole('button', { name: '建立公開看板' }));
  await screen.findByText(/目前沒有可選擇的學校，請搜尋學校名稱/);
  fireEvent.submit(screen.getByLabelText('看板名稱').closest('form')!);
  expect(fetcher.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(0);
  // No standing policy blurb on the page; it is linked to the description field instead.
  expect(screen.queryByText(/政策摘要/)).toBeNull();
});

it('keeps the board draft and says the write is not done when creation fails', async () => {
  fetcher.mockImplementation(async (url: string, options: RequestInit) => {
    if (options?.method === 'POST')
      return new Response(JSON.stringify({ error: 'INTERNAL' }), {
        status: 500,
        headers: { 'content-type': 'application/json' },
      });
    if (url.endsWith('/boards')) return ok({ items: [] });
    return ok({ schools: [{ ...tenant, lifecycle: 'open' }] });
  });
  renderSchools();
  fireEvent.click(screen.getByRole('button', { name: '社群檢舉' }));
  fireEvent.click(screen.getByRole('button', { name: '公開看板' }));
  fireEvent.click(await screen.findByRole('button', { name: '建立公開看板' }));
  await screen.findByRole('option', { name: tenant.displayName });
  fireEvent.change(screen.getByLabelText('看板所屬學校'), { target: { value: tenant.tenantId } });
  fireEvent.change(screen.getByLabelText('看板名稱'), { target: { value: '跨校讀書會' } });
  fireEvent.submit(screen.getByLabelText('看板名稱').closest('form')!);
  expect(await screen.findByRole('heading', { name: '建立公開看板未完成' })).toBeTruthy();
  expect(screen.getByText('資料未確認儲存，已保留本次填寫內容。')).toBeTruthy();
  expect((screen.getByLabelText('看板名稱') as HTMLInputElement).value).toBe('跨校讀書會');
  expect(screen.queryByRole('heading', { name: '公開看板已建立' })).toBeNull();
});

it('opens on one server-backed work table without counts or responsibility essays', async () => {
  fetcher.mockImplementation(async (url: string) => {
    if (url.includes('/reports?')) return ok({ items: [report] });
    if (url.includes('/school-applications?'))
      return ok({
        applications: [
          {
            id: 'pending-a',
            displayName: '待審學校',
            state: 'pending',
            proposedTenantId: 'school-two',
            proposedEmailDomain: 'example.test',
            contactName: '校方窗口',
            contactEmail: 'school@example.test',
            justification: '申請校園服務接入',
            tenantId: null,
            tenantState: null,
            createdAt: '2026-11-06T08:00:00.000Z',
            decidedAt: null,
          },
        ],
      });
    if (url.endsWith('/class-workspace-affiliation-applications')) return ok({ applications: [] });
    if (url.endsWith('/merchants'))
      return ok({ interest: [], applications: [], catalog: [], honesty: '本次載入' });
    return ok({ schools: [tenant] });
  });
  render(<AdminWorkspace />);
  expect(screen.getByRole('heading', { level: 1, name: '平台管理' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '管理範圍與權責' })).toBeNull();
  await screen.findByText('待審學校');
  const cases = within(screen.getByRole('table', { name: '需要處理' }));
  expect(cases.getByText('待審學校')).toBeTruthy();
  // The open report is a row in the same table, opened by its own action.
  expect(cases.getByRole('button', { name: /^處理社群檢舉：/ })).toBeTruthy();
  expect(screen.queryByLabelText(/件待處理/)).toBeNull();
  expect(screen.queryByRole('link', { name: '課程系統管理' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '內容檢舉' }));
  expect(screen.getByLabelText('檢舉狀態')).toBeTruthy();
});

it('does not turn failed overview reads into zero pending tasks and retries safely', async () => {
  fetcher.mockResolvedValue(new Response('{}', { status: 503 }));
  render(<AdminWorkspace />);
  await waitFor(() => expect(screen.getAllByRole('alert')).toHaveLength(5));
  // Failed reads are never shown as an empty queue.
  expect(screen.queryByText('目前沒有需要處理的案件')).toBeNull();
  fetcher.mockImplementation(async (url: string) => {
    if (url.includes('/reports?')) return ok({ items: [] });
    if (
      url.includes('/school-applications?') ||
      url.endsWith('/class-workspace-affiliation-applications')
    )
      return ok({ applications: [] });
    if (url.endsWith('/merchants'))
      return ok({ interest: [], applications: [], catalog: [], honesty: '本次載入' });
    return ok({ schools: [tenant] });
  });
  // One refresh rereads every overview source, including the school list.
  fireEvent.click(screen.getByRole('button', { name: '重新讀取需要處理' }));
  await screen.findByText('目前沒有需要處理的案件');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('opens a school receipt from the completed queue and restores that queue after returning', async () => {
  const approved = {
    ...tenant,
    applicationId: 'application-done',
    createdAt: '2026-11-01T00:00:00Z',
    decidedAt: '2026-11-05T00:00:00Z',
  };
  fetcher.mockImplementation(async (url: string) => {
    if (url.endsWith('/schools')) return ok({ schools: [approved] });
    if (url.includes('/reports?')) return ok({ items: [] });
    if (url.includes('/school-applications?') || url.endsWith('affiliation-applications'))
      return ok({ applications: [] });
    if (url.endsWith('/merchants'))
      return ok({ interest: [], applications: [], catalog: [], honesty: '本次載入' });
    return standard(url);
  });
  const view = render(<AdminWorkspace />);
  fireEvent.click(await screen.findByRole('button', { name: '已完成' }));
  expect(window.location.hash).toBe('#overview?queue=completed');
  fireEvent.click(await screen.findByRole('button', { name: '查看學校審核結果：第一學校' }));
  expect(window.location.hash).toBe('#school-review/result%3Aapplication-done');
  await screen.findByRole('article', { name: '第一學校的審核結果' });
  view.unmount();
  render(<AdminWorkspace />);
  await screen.findByRole('article', { name: '第一學校的審核結果' });
  expect(screen.queryByRole('button', { name: '核准並建立學校' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '返回已完成的審核' }));
  expect(window.location.hash).toBe('#overview?queue=completed');
  await screen.findByRole('button', { name: '查看學校審核結果：第一學校' });
  expect(posts()).toHaveLength(0);
});

it('restores the section and selected school from the URL hash after remount', async () => {
  window.history.replaceState(null, '', '/admin#schools/school-one');
  render(<AdminWorkspace />);
  await screen.findByRole('button', { name: '← 所有學校' });
  expect(screen.getByLabelText('學校名稱')).toBeTruthy();
  expect(window.location.hash).toBe('#schools/school-one');
});

it('keeps section navigation recoverable through history back', async () => {
  render(<AdminWorkspace />);
  fireEvent.click(schoolsNavButton()!);
  await waitFor(() => expect(window.location.hash).toBe('#schools'));
  fireEvent.click(screen.getByRole('button', { name: '社群檢舉' }));
  await waitFor(() => expect(window.location.hash).toBe('#reports'));
  await act(async () => {
    window.history.back();
  });
  await waitFor(() => expect(window.location.hash).toBe('#schools'));
  expect(screen.getByRole('heading', { level: 1, name: '學校' })).toBeTruthy();
});

it('filters loaded schools by lifecycle without inventing totals', async () => {
  fetcher.mockImplementation(async (url: string) =>
    standard(url, [
      tenant,
      { ...provisioned, tenantId: 'school-two', displayName: '第二學校', peopleCount: 0 },
    ]),
  );
  renderSchools();
  await screen.findByRole('button', { name: '管理第一學校' });
  // A school that is not open yet is offered as the next thing to finish.
  expect(screen.getByRole('button', { name: '繼續開通第二學校' })).toBeTruthy();
  expect(screen.getByText('one.edu.tw · 2 位校方人員 · 0 家店家')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('狀態'), { target: { value: 'provisioned' } });
  expect(window.location.hash).toBe('#schools?lifecycle=provisioned');
  expect(screen.queryByRole('button', { name: '管理第一學校' })).toBeNull();
  expect(screen.getByRole('button', { name: '繼續開通第二學校' })).toBeTruthy();
  fireEvent.change(screen.getByLabelText('狀態'), { target: { value: 'suspended' } });
  expect(screen.getByText('沒有「已關閉」的學校。')).toBeTruthy();
});

it('keeps board create input after a failed create response', async () => {
  fetcher.mockImplementation(async (url: string, options: RequestInit) => {
    if (options.method === 'POST') return new Response('{}', { status: 503 });
    if (url.endsWith('/boards')) return ok({ items: [] });
    return ok({ schools: [{ ...tenant, lifecycle: 'provisioned' }] });
  });
  renderSchools();
  fireEvent.click(screen.getByRole('button', { name: '社群檢舉' }));
  fireEvent.click(screen.getByRole('button', { name: '公開看板' }));
  fireEvent.click(await screen.findByRole('button', { name: '建立公開看板' }));
  await screen.findByLabelText('看板所屬學校');
  fireEvent.change(screen.getByLabelText('看板所屬學校'), { target: { value: tenant.tenantId } });
  fireEvent.change(screen.getByLabelText('看板名稱'), { target: { value: '保留中的看板' } });
  fireEvent.submit(screen.getByLabelText('看板名稱').closest('form')!);
  await screen.findByRole('alert');
  expect((screen.getByLabelText('看板名稱') as HTMLInputElement).value).toBe('保留中的看板');
});

it('requires an explicit reason before suspending from a restored school detail', async () => {
  window.history.replaceState(null, '', '/admin#schools/school-one');
  fetcher.mockImplementation(async (url: string) =>
    url.endsWith('/suspend')
      ? ok({ tenantId: tenant.tenantId, tenantState: 'suspended' })
      : standard(url),
  );
  render(<AdminWorkspace />);
  await screen.findByRole('button', { name: '關閉學校' });
  fireEvent.click(screen.getByRole('button', { name: '關閉學校' }));
  fireEvent.submit(screen.getByLabelText('操作原因').closest('form')!);
  expect(fetcher.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(0);
  fireEvent.change(screen.getByLabelText('操作原因'), { target: { value: '需暫停服務維護' } });
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.submit(screen.getByLabelText('操作原因').closest('form')!);
  expect(await screen.findByRole('heading', { name: '學校已關閉' })).toBeTruthy();
});

it('warns that closing a school cannot be undone before it asks for the reason', async () => {
  window.history.replaceState(null, '', '/admin#schools/school-one');
  fetcher.mockImplementation(async (url: string) => standard(url));
  render(<AdminWorkspace />);
  const closing = within(
    (await screen.findByRole('heading', { name: '關閉學校' })).closest('section')!,
  );
  expect(closing.getByText('關閉之後目前無法重新開通')).toBeTruthy();
  fireEvent.click(closing.getByRole('button', { name: '關閉學校' }));
  expect(closing.getByText(/這個動作目前無法復原：關閉之後不能重新開通。/)).toBeTruthy();
  expect(posts()).toHaveLength(0);
});

it('does not offer to reopen a closed school, because the service cannot do it', async () => {
  window.history.replaceState(null, '', '/admin#schools/school-one');
  fetcher.mockImplementation(async (url: string) =>
    standard(url, [{ ...tenant, lifecycle: 'suspended' }], { ...staff, tenantState: 'suspended' }),
  );
  render(<AdminWorkspace />);
  expect(await screen.findByRole('heading', { name: '已關閉的學校' })).toBeTruthy();
  // R223: the missing capability is a named state, not a hidden button.
  expect(screen.getByRole('heading', { name: '目前無法重新開通學校' })).toBeTruthy();
  expect(screen.getByText('此環境目前未提供重新開通能力，請由維護人員處理。')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '開通學校' })).toBeNull();
  expect(screen.queryByRole('button', { name: /重新開通/ })).toBeNull();
  expect(screen.queryByRole('button', { name: '關閉學校' })).toBeNull();
  // The people and the school's details are still there to look up.
  expect(await screen.findByText('校方負責人')).toBeTruthy();
  expect(screen.getByLabelText('學校名稱')).toBeTruthy();
});

/** A deployed API that says it has the newer operations. */
function capable(...capabilities: string[]) {
  return (url: string) =>
    url === '/api/platform-admin/capabilities' ? ok({ capabilities }) : null;
}

it('reopens a closed school when the service says it can', async () => {
  window.history.replaceState(null, '', '/admin#schools/school-one');
  let lifecycle = 'suspended';
  const extra = capable('school-reopen');
  fetcher.mockImplementation(async (url: string, options?: RequestInit) => {
    if (url.endsWith('/reopen') && options?.method === 'POST') {
      lifecycle = 'open';
      return ok({ tenantId: tenant.tenantId, tenantState: 'open' });
    }
    return (
      extra(url) ??
      standard(url, [{ ...tenant, lifecycle }], {
        ...staff,
        tenantState: lifecycle === 'open' ? 'open' : 'suspended',
      })
    );
  });
  render(<AdminWorkspace />);
  expect(await screen.findByRole('heading', { name: '已關閉的學校' })).toBeTruthy();
  fireEvent.click(await screen.findByRole('button', { name: '重新開通學校' }));
  expect(screen.queryByRole('heading', { name: '目前無法重新開通學校' })).toBeNull();
  expect(screen.getByRole('heading', { name: '確認重新開通學校' })).toBeTruthy();
  // A reason is required, exactly as for opening and closing.
  const confirm = screen.getByRole('button', { name: '確定重新開通學校' }) as HTMLButtonElement;
  expect(confirm.disabled).toBe(true);
  fireEvent.change(screen.getByLabelText('操作原因'), { target: { value: '校方已補齊資料' } });
  expect(confirm.disabled).toBe(true);
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(confirm);
  expect(await screen.findByRole('heading', { name: '學校已重新開通' })).toBeTruthy();
  const [url, options] = posts()[0];
  expect(url).toBe('/api/platform-admin/schools/school-one/reopen');
  expect(JSON.parse(options.body)).toMatchObject({ reason: '校方已補齊資料' });
  // The page follows the school into its opened state.
  expect(await screen.findByRole('heading', { name: '關閉學校' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '已關閉的學校' })).toBeNull();
});

it('says closing can be undone only when the service can reopen', async () => {
  window.history.replaceState(null, '', '/admin#schools/school-one');
  const extra = capable('school-reopen');
  fetcher.mockImplementation(async (url: string) => extra(url) ?? standard(url));
  render(<AdminWorkspace />);
  const closing = within(
    (await screen.findByRole('heading', { name: '關閉學校' })).closest('section')!,
  );
  expect(await closing.findByText(/之後需要恢復時，可以在這一頁重新開通。/)).toBeTruthy();
  expect(closing.queryByText('關閉之後目前無法重新開通')).toBeNull();
  fireEvent.click(closing.getByRole('button', { name: '關閉學校' }));
  expect(closing.queryByText(/這個動作目前無法復原/)).toBeNull();
});

it('does not trust a reopen answer that names another school or state', async () => {
  window.history.replaceState(null, '', '/admin#schools/school-one');
  const extra = capable('school-reopen');
  fetcher.mockImplementation(async (url: string, options?: RequestInit) =>
    url.endsWith('/reopen') && options?.method === 'POST'
      ? ok({ tenantId: tenant.tenantId, tenantState: 'suspended' })
      : (extra(url) ??
        standard(url, [{ ...tenant, lifecycle: 'suspended' }], {
          ...staff,
          tenantState: 'suspended',
        })),
  );
  render(<AdminWorkspace />);
  fireEvent.click(await screen.findByRole('button', { name: '重新開通學校' }));
  fireEvent.change(screen.getByLabelText('操作原因'), { target: { value: '校方已補齊資料' } });
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '確定重新開通學校' }));
  expect(await screen.findByText('無法確認操作結果，請重新讀取學校狀態。')).toBeTruthy();
  // R221: the write is reported as not done and the reason stays.
  expect(screen.getByRole('heading', { name: '重新開通學校未完成' })).toBeTruthy();
  expect((screen.getByLabelText('操作原因') as HTMLTextAreaElement).value).toBe('校方已補齊資料');
  expect(screen.queryByRole('heading', { name: '學校已重新開通' })).toBeNull();
});

it('offers store applications per school only when the service can open them', async () => {
  window.history.replaceState(null, '', '/admin#schools/school-one');
  fetcher.mockImplementation(async (url: string) => standard(url, [provisioned]));
  const older = render(<AdminWorkspace />);
  await screen.findByLabelText('學校名稱');
  expect(screen.queryByRole('heading', { name: '店家進駐' })).toBeNull();
  expect(fetcher.mock.calls.some(([url]) => String(url).endsWith('/merchant-onboarding'))).toBe(
    false,
  );
  older.unmount();

  const extra = capable('merchant-onboarding');
  fetcher.mockImplementation(async (url: string, options?: RequestInit) =>
    url.endsWith('/merchant-onboarding')
      ? ok({
          tenantId: tenant.tenantId,
          open: options?.method === 'POST',
          note: '',
          campuses: [{ id: 'main', name: '主校區' }],
        })
      : (extra(url) ?? standard(url, [provisioned])),
  );
  render(<AdminWorkspace />);
  expect(await screen.findByRole('heading', { name: '店家進駐' })).toBeTruthy();
  fireEvent.click(await screen.findByRole('button', { name: '開放店家申請' }));
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '儲存進駐設定' }));
  expect(
    await screen.findByText('已開放店家申請。店家現在可以在進駐頁選擇第一學校。'),
  ).toBeTruthy();
  expect(posts()[0][0]).toBe('/api/platform-admin/schools/school-one/merchant-onboarding');
});

it('holds a school role for someone who has not signed in only when the service says it can', async () => {
  window.history.replaceState(null, '', '/admin#schools/school-one');
  fetcher.mockImplementation(async (url: string) => standard(url, [provisioned]));
  const older = render(<AdminWorkspace />);
  await screen.findByText('對方必須先用這個 Google 帳號登入過一次，系統才找得到。');
  expect(fetcher.mock.calls.some(([url]) => String(url).includes('school-invites'))).toBe(false);
  older.unmount();

  const extra = capable('school-invites');
  const roster = deferred<void>();
  const pending = {
    inviteId: 'inv_1',
    email: 'dean@school.example',
    role: 'school_staff',
    invitedAt: '2026-12-07T02:00:00.000Z',
    expiresAt: '2026-12-21T02:00:00.000Z',
  };
  let held: unknown[] = [];
  fetcher.mockImplementation(async (url: string, options?: RequestInit) => {
    if (url === `/api/platform-admin/people?tenantId=${tenant.tenantId}`) {
      await roster.promise;
      return ok(staff);
    }
    if (url === '/api/platform-admin/people/bind')
      return new Response(JSON.stringify({ error: 'SCHOOL_FIRST_TEACHER_ACCOUNT_NOT_FOUND' }), {
        status: 404,
        headers: { 'content-type': 'application/json' },
      });
    if (url === '/api/platform-admin/school-invites' && options?.method === 'POST')
      held = [pending];
    if (url.startsWith('/api/platform-admin/school-invites'))
      return ok({ tenantId: tenant.tenantId, invites: held });
    return extra(url) ?? standard(url, [provisioned]);
  });
  render(<AdminWorkspace />);
  await screen.findByText(
    '對方還沒登入過也可以：系統會問你要不要先保留身分，等對方第一次登入後生效。',
  );
  // The capability hint can arrive before the independently loaded people list.
  const account = screen.getByLabelText('對方的 Google 登入信箱');
  const add = screen.getByRole('button', { name: '新增人員' });
  expect(account).toHaveProperty('disabled', true);
  expect(add).toHaveProperty('disabled', true);
  fireEvent.click(add);
  expect(posts()).toHaveLength(0);
  expect(screen.queryByRole('button', { name: '保留身分，等對方登入' })).toBeNull();

  await act(async () => {
    roster.resolve(undefined);
  });
  await waitFor(() => expect(account).toHaveProperty('disabled', false));
  fireEvent.change(account, {
    target: { value: 'dean@school.example' },
  });
  await waitFor(() => expect(add).toHaveProperty('disabled', false));
  fireEvent.click(add);
  const hold = await screen.findByRole('button', { name: '保留身分，等對方登入' });
  await waitFor(() => expect(hold).toHaveProperty('disabled', false));
  fireEvent.click(hold);
  await screen.findByText(/已保留 dean@school\.example 的學校職員身分。/);
  expect(posts().map(([url]) => url)).toEqual([
    '/api/platform-admin/people/bind',
    '/api/platform-admin/school-invites',
  ]);
  expect(
    within(screen.getByRole('group', { name: '等待對方第一次登入' })).getByText(
      'dean@school.example',
    ),
  ).toBeTruthy();
});

it('locks store applications of an opened school behind proxy editing', async () => {
  window.history.replaceState(null, '', '/admin#schools/school-one');
  const extra = capable('merchant-onboarding');
  fetcher.mockImplementation(async (url: string) =>
    url.endsWith('/merchant-onboarding')
      ? ok({ tenantId: tenant.tenantId, open: false, note: '', campuses: [] })
      : (extra(url) ?? standard(url)),
  );
  render(<AdminWorkspace />);
  const stores = within(
    (await screen.findByRole('heading', { name: '店家進駐' })).closest('section')!,
  );
  expect(await stores.findByText('開始代操作後才能修改。')).toBeTruthy();
  fireEvent.click(stores.getByRole('button', { name: '開放店家申請' }));
  expect(posts()).toHaveLength(0);
});

it('lets the operator file a store application only when the service supports it', async () => {
  window.history.replaceState(null, '', '/admin#merchants');
  const merchants = (url: string) =>
    url === '/api/nuni/merchant-onboarding-programs'
      ? ok({ programs: [] })
      : url.endsWith('/merchants')
        ? ok({ interest: [], applications: [], catalog: [], honesty: '' })
        : null;
  fetcher.mockImplementation(async (url: string) => merchants(url) ?? standard(url));
  const older = render(<AdminWorkspace />);
  const oldGuide = within(await screen.findByRole('complementary', { name: '店家怎麼加入與登入' }));
  expect(await oldGuide.findByText(/要由系統維護人員設定/)).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '代店家送出申請' })).toBeNull();
  older.unmount();

  const extra = capable('merchant-onboarding', 'merchant-application-on-behalf');
  fetcher.mockImplementation(async (url: string) => extra(url) ?? merchants(url) ?? standard(url));
  render(<AdminWorkspace />);
  expect(await screen.findByRole('heading', { name: '代店家送出申請' })).toBeTruthy();
  const guide = within(screen.getByRole('complementary', { name: '店家怎麼加入與登入' }));
  expect(
    await guide.findByText(/請到要開放的學校頁面，在「店家進駐」按「開放店家申請」。/),
  ).toBeTruthy();
  fireEvent.click(guide.getByRole('button', { name: '前往學校設定店家進駐' }));
  expect(window.location.hash).toBe('#schools');
});

it('tells the operator which schools a store can apply to right now', async () => {
  window.history.replaceState(null, '', '/admin#merchants');
  fetcher.mockImplementation(async (url: string) =>
    url === '/api/nuni/merchant-onboarding-programs'
      ? ok({ programs: [{ tenantId: 'school-one', name: '第一學校', note: '', campuses: [] }] })
      : url.endsWith('/merchants')
        ? ok({ interest: [], applications: [], catalog: [], honesty: '' })
        : standard(url),
  );
  render(<AdminWorkspace />);
  const guide = within(await screen.findByRole('complementary', { name: '店家怎麼加入與登入' }));
  expect(await guide.findByText(/目前開放店家申請的學校：第一學校/)).toBeTruthy();
  const programs = fetcher.mock.calls.find(
    ([url]) => url === '/api/nuni/merchant-onboarding-programs',
  )!;
  expect(programs[1].headers['X-Campus-Session']).toBe(context);
});

it('keeps the selected school and draft when a content anchor changes the hash', async () => {
  window.history.replaceState(null, '', '/admin#schools/school-one');
  fetcher.mockImplementation(async (url: string) => standard(url, [provisioned]));
  render(<AdminWorkspace />);
  const name = await screen.findByLabelText('學校名稱');
  fireEvent.change(name, { target: { value: '尚未儲存的名稱' } });
  act(() => {
    window.location.hash = '#page-content';
  });
  await waitFor(() => expect(window.location.hash).toBe('#schools/school-one'));
  expect((screen.getByLabelText('學校名稱') as HTMLInputElement).value).toBe('尚未儲存的名稱');
  expect(fetcher.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(0);
});

it('focuses content without adding a history entry when the skip link is activated', async () => {
  window.history.replaceState(null, '', '/admin#schools/school-one');
  render(<AdminWorkspace />);
  await screen.findByLabelText('學校名稱');
  const entries = window.history.length;
  fireEvent.click(screen.getByRole('link', { name: '跳到主要內容' }));
  expect(document.activeElement?.id).toBe('page-content');
  expect(window.history.length).toBe(entries);
  expect(window.location.hash).toBe('#schools/school-one');
});

it('synchronizes the audit search field when history changes the applied query', async () => {
  window.history.replaceState(null, '', '/admin#audit?q=第一');
  fetcher.mockResolvedValue(ok({ records: [] }));
  render(<AdminWorkspace />);
  await screen.findByLabelText('在已載入紀錄中搜尋');
  expect((screen.getByLabelText('在已載入紀錄中搜尋') as HTMLInputElement).value).toBe('第一');
  act(() => {
    window.history.pushState(null, '', '/admin#audit?q=第二');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await waitFor(() =>
    expect((screen.getByLabelText('在已載入紀錄中搜尋') as HTMLInputElement).value).toBe('第二'),
  );
});

it('keeps a school and the people who run it on one page', async () => {
  fetcher.mockImplementation(async (url: string) => standard(url, [provisioned]));
  renderSchools();
  fireEvent.click(await screen.findByRole('button', { name: '繼續開通第一學校' }));
  expect(window.location.hash).toBe('#schools/school-one');
  const row = (await screen.findByText('admin@one.edu.tw')).closest('tr')!;
  expect(within(row).getByText('校方負責人')).toBeTruthy();
  expect(within(row).getByText('學校管理員')).toBeTruthy();
  expect(screen.getByRole('form', { name: '新增校方人員' })).toBeTruthy();
  // The operator can tell the other person exactly how to sign in.
  expect(screen.getByRole('heading', { name: '校方人員怎麼登入' })).toBeTruthy();
  expect(screen.getByText('/school/admin')).toBeTruthy();
  expect(screen.getByLabelText('學校名稱')).toBeTruthy();
  expect(window.location.hash).toBe('#schools/school-one');
  expect(screen.queryByRole('button', { name: '查看校方授權' })).toBeNull();
});

it('warns before discarding changes and supports a clean reset', async () => {
  fetcher.mockImplementation(async (url: string) => standard(url, [provisioned]));
  renderSchools();
  fireEvent.click(await screen.findByRole('button', { name: '繼續開通第一學校' }));
  fireEvent.change(screen.getByLabelText('學校名稱'), {
    target: { value: '尚未儲存的測試名稱' },
  });
  expect(screen.getByText(/有尚未儲存的變更/)).toBeTruthy();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click(screen.getByRole('button', { name: '社群檢舉' }));
  expect(confirm).toHaveBeenCalledOnce();
  expect(window.location.hash).toBe('#schools/school-one');
  fireEvent.click(screen.getByRole('button', { name: '捨棄學校資料變更' }));
  expect((screen.getByLabelText('學校名稱') as HTMLInputElement).value).toBe('第一學校');
  fireEvent.click(screen.getByRole('button', { name: '社群檢舉' }));
  await waitFor(() => expect(window.location.hash).toBe('#reports'));
  expect(posts()).toHaveLength(0);
});

it('masks an operator workbench while a logout is pending', () => {
  mocks.auth.pendingLogout = true;
  render(<AdminWorkspace />);
  expect(screen.queryAllByRole('button', { name: '學校與成員' })).toHaveLength(0);
  expect(fetcher).not.toHaveBeenCalled();
});

it('does not offer to open a school that has no administrator yet', async () => {
  fetcher.mockImplementation(async (url: string, options: RequestInit) => {
    if (options?.method === 'POST') throw new Error('Must not open without an administrator');
    return standard(url, [{ ...provisioned, peopleCount: 0 }], noStaff);
  });
  renderSchools();
  fireEvent.click(await screen.findByRole('button', { name: '繼續開通第一學校' }));
  await screen.findByText('尚未指派。請在下方「校方人員」新增第一位學校管理員。');
  expect(screen.getByText('指派學校管理員之後才能開通。')).toBeTruthy();
  expect(screen.getByRole('button', { name: '開通學校' })).toHaveProperty('disabled', true);
  expect(
    screen.getByText('這所學校還沒有學校管理員。請在下方新增第一位管理員，之後才能開通。'),
  ).toBeTruthy();
  // The first person can only be an administrator.
  expect((screen.getByLabelText('角色') as HTMLSelectElement).value).toBe('school_admin');
  expect(screen.queryByRole('option', { name: '學校職員' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '開通學校' }));
  expect(screen.queryByLabelText('操作原因')).toBeNull();
  expect(posts()).toHaveLength(0);
});

it('walks a new school from its first administrator to being open', async () => {
  let people: typeof staff | typeof noStaff = noStaff;
  let school = { ...provisioned, peopleCount: 0 };
  fetcher.mockImplementation(async (url: string) => {
    if (url.endsWith('/people/bind')) {
      people = { ...staff, tenantState: 'provisioned' };
      school = { ...school, peopleCount: 1 };
      return ok(people);
    }
    if (url.endsWith('/schools/school-one/open')) {
      school = { ...school, lifecycle: 'open' };
      return ok({ tenantId: tenant.tenantId, tenantState: 'open' });
    }
    return standard(url, [school], people);
  });
  renderSchools();
  fireEvent.click(await screen.findByRole('button', { name: '繼續開通第一學校' }));
  const account = await screen.findByLabelText('對方的 Google 登入信箱');
  await waitFor(() => expect(account).toHaveProperty('disabled', false));
  fireEvent.change(account, { target: { value: 'admin@one.edu.tw' } });
  fireEvent.click(screen.getByRole('button', { name: '新增人員' }));
  await screen.findByText('已將這個帳號設為第一學校的學校管理員。');
  await screen.findByText('已指派：校方負責人');
  expect(JSON.parse(posts()[0][1].body)).toEqual({
    tenantId: 'school-one',
    role: 'school_admin',
    email: 'admin@one.edu.tw',
    idempotencyKey: expect.any(String),
  });
  const open = screen.getByRole('button', { name: '開通學校' });
  await waitFor(() => expect(open).toHaveProperty('disabled', false));
  fireEvent.click(open);
  // Opening is the common case, so the reason is ready to send and stays editable.
  expect((screen.getByLabelText('操作原因') as HTMLTextAreaElement).value).toBe(
    '已確認學校管理員與服務設定，開通學校。',
  );
  // One confirmation form with its risk cues; 「我已核對內容」 gates its single submit button.
  expect(screen.getByRole('heading', { name: '確認開通學校' })).toBeTruthy();
  expect(screen.getByText('待開通 → 已開通', { selector: 'dd' })).toBeTruthy();
  expect(screen.getByText(/開通後，學生可以在選校目錄找到這所學校/)).toBeTruthy();
  const confirmOpen = screen.getByRole('button', { name: '確定開通學校' });
  expect(screen.getAllByRole('button', { name: '確定開通學校' })).toHaveLength(1);
  expect(confirmOpen).toHaveProperty('disabled', true);
  fireEvent.submit(screen.getByLabelText('操作原因').closest('form')!);
  expect(posts()).toHaveLength(1);
  fireEvent.click(screen.getByRole('checkbox', { name: '我已核對內容' }));
  expect(confirmOpen).toHaveProperty('disabled', false);
  fireEvent.click(confirmOpen);
  expect(await screen.findByRole('heading', { name: '學校已開通' })).toBeTruthy();
  expect(screen.getByText('待開通 → 已開通', { selector: 'dd' })).toBeTruthy();
  expect(posts().map(([url]) => url)).toEqual([
    '/api/platform-admin/people/bind',
    '/api/platform-admin/schools/school-one/open',
  ]);
  expect(JSON.parse(posts()[1][1].body)).toMatchObject({
    reason: '已確認學校管理員與服務設定，開通學校。',
    idempotencyKey: expect.any(String),
  });
  // An open school is read-only until the operator starts a proxy session.
  await screen.findByRole('button', { name: '開始代操作' });
  expect(screen.queryByRole('button', { name: '開通學校' })).toBeNull();
});

it('rechecks the administrator on the server right before opening', async () => {
  let reads = 0;
  fetcher.mockImplementation(async (url: string, options: RequestInit) => {
    if (options?.method === 'POST') throw new Error('Must not open without an administrator');
    if (url.includes('/people?tenantId=')) return ok(++reads === 1 ? staff : noStaff);
    return standard(url, [provisioned]);
  });
  renderSchools();
  fireEvent.click(await screen.findByRole('button', { name: '繼續開通第一學校' }));
  const open = screen.getByRole('button', { name: '開通學校' });
  await waitFor(() => expect(open).toHaveProperty('disabled', false));
  fireEvent.click(open);
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '確定開通學校' }));
  await screen.findByText('這所學校目前沒有有效的學校管理員，請先新增再開通。');
  expect(screen.getByRole('heading', { name: '尚未指定有效管理員' })).toBeTruthy();
  expect(posts()).toHaveLength(0);
});

it('adds a school by hand and continues on that school page', async () => {
  const created = {
    ...provisioned,
    tenantId: 'new-school',
    displayName: '新學校',
    emailDomain: 'new.edu.tw',
    description: '',
    modules: { leave: false, identity: false, food: false },
    peopleCount: 0,
  };
  const application = {
    id: 'application-new',
    displayName: '新學校',
    state: 'pending',
    proposedTenantId: 'new-school',
    proposedEmailDomain: 'new.edu.tw',
    contactName: '校方窗口',
    contactEmail: 'contact@new.edu.tw',
    justification: '平台營運人員手動新增學校：新學校。',
    tenantId: null,
    tenantState: null,
    createdAt: '2026-12-01T00:00:00.000Z',
    decidedAt: null,
  };
  let exists = false;
  fetcher.mockImplementation(async (url: string, options: RequestInit) => {
    if (url.endsWith('/school-applications') && options?.method === 'POST') return ok(application);
    if (url.endsWith('/school-applications/application-new/decision')) {
      exists = true;
      return ok({
        ...application,
        state: 'approved',
        tenantId: 'new-school',
        tenantState: 'provisioned',
        decidedAt: '2026-12-01T00:00:01.000Z',
      });
    }
    if (url.includes('/school-applications?')) return ok({ applications: [] });
    if (url.endsWith('/class-workspace-affiliation-applications')) return ok({ applications: [] });
    if (url.endsWith('/merchants'))
      return ok({ interest: [], applications: [], catalog: [], honesty: '' });
    if (url.includes('/reports?')) return ok({ items: [] });
    if (url.includes('/people?tenantId=new-school'))
      return ok({ ...noStaff, tenantId: 'new-school', displayName: '新學校' });
    return standard(url, exists ? [tenant, created] : [tenant]);
  });
  render(<AdminWorkspace />);
  // The overview is where an operator starts, so adding a school is offered there.
  fireEvent.click(await screen.findByRole('button', { name: '新增學校' }));
  expect(window.location.hash).toBe('#schools?create=1');
  fireEvent.change(screen.getByLabelText('學校名稱'), { target: { value: '新學校' } });
  fireEvent.change(screen.getByLabelText('學校代號'), { target: { value: 'New-School' } });
  fireEvent.change(screen.getByLabelText('學校信箱網域'), {
    target: { value: 'someone@NEW.edu.tw' },
  });
  fireEvent.change(screen.getByLabelText('校方聯絡人'), { target: { value: '校方窗口' } });
  fireEvent.change(screen.getByLabelText('聯絡信箱'), {
    target: { value: 'contact@new.edu.tw' },
  });
  fireEvent.click(screen.getByRole('button', { name: '核對內容' }));
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '建立學校' }));
  await screen.findByRole('heading', { level: 2, name: '新學校' });
  expect(window.location.hash).toBe('#schools/new-school');
  expect(posts().map(([url]) => url)).toEqual([
    '/api/platform-admin/school-applications',
    '/api/platform-admin/school-applications/application-new/decision',
  ]);
  expect(JSON.parse(posts()[0][1].body)).toEqual({
    displayName: '新學校',
    proposedTenantId: 'new-school',
    proposedEmailDomain: 'new.edu.tw',
    contactName: '校方窗口',
    contactEmail: 'contact@new.edu.tw',
    justification: '平台營運人員手動新增學校：新學校。',
    idempotencyKey: expect.any(String),
  });
  expect(JSON.parse(posts()[1][1].body)).toMatchObject({ decision: 'approve' });
  // The new school is not open yet, and the next step is spelled out.
  expect(screen.getByText('待開通')).toBeTruthy();
  await screen.findByText('尚未指派。請在下方「校方人員」新增第一位學校管理員。');
});

it('asks before leaving a half-filled new school form', async () => {
  window.history.replaceState(null, '', '/admin#schools?create=1');
  render(<AdminWorkspace />);
  fireEvent.change(await screen.findByLabelText('學校代號'), { target: { value: 'pu' } });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(confirm).toHaveBeenCalledOnce();
  expect((screen.getByLabelText('學校代號') as HTMLInputElement).value).toBe('pu');
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(screen.queryByLabelText('學校代號')).toBeNull();
  expect(window.location.hash).toBe('#schools');
  expect(posts()).toHaveLength(0);
});

it.each(['people', 'announcements'])(
  'opens the school page for a saved link to the retired %s section',
  async (retired) => {
    window.history.replaceState(null, '', `/admin#${retired}/school-one`);
    render(<AdminWorkspace />);
    await screen.findByRole('button', { name: '← 所有學校' });
    expect(window.location.hash).toBe('#schools/school-one');
    expect(await screen.findByRole('heading', { name: '校方人員' })).toBeTruthy();
    expect(screen.getByRole('link', { name: '管理校園公告' }).getAttribute('href')).toBe(
      '/admin/announcements?schoolId=school-one&campus=school-one',
    );
  },
);

it('preserves an unfinished report decision when leaving or refreshing is cancelled', async () => {
  window.history.replaceState(null, '', '/admin#reports/report-1');
  fetcher.mockImplementation(async (url: string) =>
    url.includes('/reports?') ? ok({ items: [report] }) : ok({ schools: [tenant] }),
  );
  render(<AdminWorkspace />);
  fireEvent.click(await screen.findByRole('button', { name: '隱藏貼文' }));
  fireEvent.change(screen.getByLabelText('處理原因'), {
    target: { value: '尚未完成核對的處理理由' },
  });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click(schoolsNavButton()!);
  expect(confirm).toHaveBeenCalledOnce();
  expect(window.location.hash).toBe('#reports/report-1');
  expect((screen.getByLabelText('處理原因') as HTMLTextAreaElement).value).toBe(
    '尚未完成核對的處理理由',
  );
  const reads = fetcher.mock.calls.length;
  fireEvent.click(screen.getByRole('button', { name: '重新讀取檢舉' }));
  expect(fetcher.mock.calls).toHaveLength(reads);
  expect(confirm).toHaveBeenCalledTimes(2);
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: '返回檢舉列表' }));
  expect(window.location.hash).toBe('#reports');
  expect(screen.queryByLabelText('處理原因')).toBeNull();
  expect(fetcher.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(0);
});

it('allows cancelling or leaving a report draft after a failed reload while blocking writes', async () => {
  window.history.replaceState(null, '', '/admin#reports/report-1');
  let failed = false;
  fetcher.mockImplementation(async () =>
    failed ? new Response('{}', { status: 503 }) : ok({ items: [report] }),
  );
  render(<AdminWorkspace />);
  fireEvent.click(await screen.findByRole('button', { name: '隱藏貼文' }));
  fireEvent.change(screen.getByLabelText('處理原因'), { target: { value: '需要保留的處理理由' } });
  vi.spyOn(window, 'confirm').mockReturnValue(true);
  failed = true;
  fireEvent.click(screen.getByRole('button', { name: '重新讀取檢舉' }));
  await screen.findByRole('alert');
  expect(screen.getByRole('button', { name: '確認隱藏貼文' })).toHaveProperty('disabled', true);
  expect((screen.getByLabelText('處理原因') as HTMLTextAreaElement).value).toBe(
    '需要保留的處理理由',
  );
  expect(screen.getByRole('button', { name: '返回檢舉列表' })).toHaveProperty('disabled', false);
  expect(screen.getByRole('button', { name: '取消' })).toHaveProperty('disabled', false);
  fireEvent.click(screen.getByRole('button', { name: '取消' }));
  expect(screen.queryByLabelText('處理原因')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '返回檢舉列表' }));
  expect(window.location.hash).toBe('#reports');
  expect(fetcher.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(0);
});

it('keeps a new board draft when cancellation is rejected and clears it after confirmed discard', async () => {
  window.history.replaceState(null, '', '/admin#boards');
  fetcher.mockImplementation(async (url: string) =>
    url.endsWith('/boards')
      ? ok({ items: [] })
      : ok({ schools: [{ ...tenant, lifecycle: 'provisioned' }] }),
  );
  render(<AdminWorkspace />);
  fireEvent.click(screen.getByRole('button', { name: '建立公開看板' }));
  await screen.findByRole('option', { name: '第一學校' });
  fireEvent.change(screen.getByLabelText('看板名稱'), { target: { value: '尚未完成的看板' } });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click(screen.getByRole('button', { name: '取消建立' }));
  expect(confirm).toHaveBeenCalledOnce();
  expect((screen.getByLabelText('看板名稱') as HTMLInputElement).value).toBe('尚未完成的看板');
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: '取消建立' }));
  expect(screen.queryByLabelText('看板名稱')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '建立公開看板' }));
  expect((screen.getByLabelText('看板名稱') as HTMLInputElement).value).toBe('');
  expect(fetcher.mock.calls.filter(([, options]) => options.method === 'POST')).toHaveLength(0);
});

it('protects a school draft when a client-side header link would leave the workspace', async () => {
  window.history.replaceState(null, '', '/admin#schools/school-one');
  fetcher.mockImplementation(async (url: string) => standard(url, [provisioned]));
  render(<AdminWorkspace />);
  fireEvent.change(await screen.findByLabelText('學校名稱'), { target: { value: '未儲存的校名' } });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const link = document.createElement('a');
  link.href = '/';
  document.body.append(link);
  const navigation = new MouseEvent('click', { bubbles: true, cancelable: true });
  act(() => link.dispatchEvent(navigation));
  expect(confirm).toHaveBeenCalledOnce();
  expect(navigation.defaultPrevented).toBe(true);
  expect((screen.getByLabelText('學校名稱') as HTMLInputElement).value).toBe('未儲存的校名');
  link.remove();
});

it('does not read management data while logout confirmation is pending', () => {
  mocks.auth.pendingLogout = true;
  render(<AdminWorkspace />);
  expect(screen.getByText('正在重新確認管理權限…')).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
});

it('lists each section in the sidebar, keeps old hashes, and hides store-staff while the food counter is off', async () => {
  const { unmount } = render(<AdminWorkspace />);
  expect(screen.getByRole('button', { name: '管理選單' }).getAttribute('aria-controls')).toBe(
    'admin-navigation',
  );
  const navOff = within(screen.getByRole('navigation', { name: '平台管理項目' }));
  expect(navOff.getAllByRole('button').map((button) => button.textContent)).toEqual([
    '營運總覽',
    '學校申請',
    '店家申請',
    '課班掛靠',
    '學校',
    '店家目錄',
    '學校資料來源',
    '校園公告',
    '課程認證',
    '社群檢舉',
    '公開看板',
    '失物',
    '社團',
    '活動',
    '稽核紀錄',
  ]);
  expect(navOff.getByText('資格審核')).toBeTruthy();
  expect(navOff.getByText('學校與成員')).toBeTruthy();
  expect(navOff.getByText('內容與檢舉')).toBeTruthy();
  expect(navOff.queryByRole('button', { name: '店員' })).toBeNull();
  expect(navOff.queryByRole('button', { name: '學校與成員' })).toBeNull();
  expect(navOff.queryByRole('button', { name: '內容與檢舉' })).toBeNull();
  expect(screen.queryByText(/平台管理 \//)).toBeNull();
  expect(screen.queryByRole('button', { name: '回工作總覽' })).toBeNull();
  expect(navOff.queryByRole('button', { name: '人員' })).toBeNull();
  expect(navOff.queryByRole('button', { name: '公告' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看學校申請' }));
  expect(window.location.pathname + window.location.hash).toBe('/admin#school-review');
  fireEvent.click(navOff.getByRole('button', { name: '店家申請' }));
  expect(window.location.pathname + window.location.hash).toBe('/admin#merchants');
  fireEvent.click(navOff.getByRole('button', { name: '課班掛靠' }));
  expect(window.location.pathname + window.location.hash).toBe('/admin#affiliation');
  expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }));
  expect(screen.queryByText('核准只建立課班與學校的關係，不會更改正式選課或學籍。')).toBeNull();
  expect(screen.queryByText(/不會自動開通/)).toBeNull();
  fireEvent.click(navOff.getByRole('button', { name: /^學校$/ }));
  expect(window.location.pathname + window.location.hash).toBe('/admin#schools');
  expect(screen.getByRole('heading', { level: 1, name: '學校' })).toBeTruthy();
  fireEvent.click(navOff.getByRole('button', { name: '店家目錄' }));
  expect(window.location.pathname + window.location.hash).toBe('/admin#merchant-directory');
  unmount();
  render(
    <FoodCounterEnabledProvider enabled>
      <AdminWorkspace />
    </FoodCounterEnabledProvider>,
  );
  const navOn = within(screen.getByRole('navigation', { name: '平台管理項目' }));
  expect(navOn.getByRole('button', { name: '店員' })).toBeTruthy();
});

it('opens a saved store-staff hash with a path to the merchant directory when the food counter is off', () => {
  window.history.replaceState(null, '', '/admin#store-staff');
  render(<AdminWorkspace />);
  expect(screen.getByRole('heading', { name: '店員管理尚未開通' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '前往店家目錄' }));
  expect(window.location.hash).toBe('#merchant-directory');
});

it.each(['school', 'tenantId'])(
  'migrates an old people URL without losing its %s selection',
  async (key) => {
    window.history.replaceState(null, '', `/admin/ops?tab=people&${key}=school-one`);
    render(<AdminWorkspace />);
    expect(window.location.pathname + window.location.hash).toBe('/admin#schools/school-one');
    await screen.findByRole('heading', { level: 2, name: '第一學校' });
    expect(await screen.findByText('admin@one.edu.tw')).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '完整管理台' })).toBeNull();
  },
);

it('scopes audit by stable tenant id across overlapping names, mentions and rename, and restores history', async () => {
  fetcher.mockImplementation(async (url: string) => {
    if (url.endsWith('/audit'))
      return ok({
        records: [
          {
            id: 'related',
            targetTenantId: tenant.tenantId,
            actionLabel: '更新學校說明',
            actorName: '營運人員',
            targetSchoolName: '更名前校名',
            detail: '調整聯絡資訊',
            createdAt: '2026-11-13T01:00:00Z',
            via: 'operator',
            before: null,
            after: null,
          },
          {
            id: 'cross-school-mention',
            targetTenantId: 'school-two',
            actionLabel: '跨校合作紀錄',
            actorName: '營運人員',
            targetSchoolName: '第二學校',
            detail: '第一學校協助辦理',
            createdAt: '2026-11-13T01:00:00Z',
            via: 'operator',
            before: null,
            after: null,
          },
          {
            id: 'platform-mention',
            targetTenantId: null,
            actionLabel: '平台紀錄',
            actorName: '第一學校管理員',
            targetSchoolName: null,
            detail: '第一學校',
            createdAt: '2026-11-13T01:00:00Z',
            via: 'operator',
            before: null,
            after: null,
          },
          {
            id: 'unrelated',
            targetTenantId: 'school-one-affiliated',
            actionLabel: '另一校的修改',
            actorName: '營運人員',
            targetSchoolName: '第一學校附屬學校',
            detail: '',
            createdAt: '2026-11-13T01:00:00Z',
            via: 'operator',
            before: null,
            after: null,
          },
        ],
      });
    return standard(url);
  });
  renderSchools();
  fireEvent.click(await screen.findByRole('button', { name: '管理第一學校' }));
  const shortcut = await screen.findByRole('button', { name: '查看這所學校的操作紀錄' });
  await waitFor(() => expect(shortcut.closest('fieldset')!.disabled).toBe(false));
  const schoolUrl = window.location.href;
  fireEvent.click(shortcut);
  await screen.findByText('更新學校說明');
  expect(screen.queryByText('另一校的修改')).toBeNull();
  expect(screen.queryByText('跨校合作紀錄')).toBeNull();
  expect(screen.queryByText('平台紀錄')).toBeNull();
  expect((screen.getByLabelText('在已載入紀錄中搜尋') as HTMLInputElement).value).toBe('');
  expect(new URLSearchParams(window.location.hash.split('?')[1]).get('tenantId')).toBe(
    tenant.tenantId,
  );
  expect(screen.getByText('學校篩選：第一學校（school-one）')).toBeTruthy();
  const auditUrl = window.location.href;
  act(() => {
    window.history.replaceState(null, '', '/admin#audit');
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await screen.findByText('另一校的修改');
  act(() => {
    window.history.replaceState(null, '', auditUrl);
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await waitFor(() => expect(screen.queryByText('另一校的修改')).toBeNull());
  fireEvent.click(screen.getByRole('button', { name: '清除學校篩選' }));
  await screen.findByText('另一校的修改');
  expect(new URLSearchParams(window.location.hash.split('?')[1]).has('tenantId')).toBe(false);
  fireEvent.change(screen.getByLabelText('在已載入紀錄中搜尋'), { target: { value: '第一學校' } });
  fireEvent.click(screen.getByRole('button', { name: '篩選' }));
  expect(screen.getByText('另一校的修改')).toBeTruthy();
  expect(screen.getByText('跨校合作紀錄')).toBeTruthy();
  expect(screen.getByText('平台紀錄')).toBeTruthy();
  expect(screen.queryByText('更新學校說明')).toBeNull();
  expect(screen.getByText(/未包含完整歷史/)).toBeTruthy();
  act(() => {
    window.history.replaceState(null, '', schoolUrl);
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  await screen.findByRole('heading', { name: tenant.displayName });
});

it('keeps unsaved school changes when leaving for audit search is cancelled', async () => {
  fetcher.mockImplementation(async (url: string) => standard(url, [provisioned]));
  renderSchools();
  fireEvent.click(await screen.findByRole('button', { name: '繼續開通第一學校' }));
  const name = await screen.findByLabelText('學校名稱');
  await waitFor(() => expect(name.closest('fieldset')!.disabled).toBe(false));
  fireEvent.change(name, { target: { value: '尚未儲存的校名' } });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.click(screen.getByRole('button', { name: '查看這所學校的操作紀錄' }));
  expect(confirm).toHaveBeenCalledOnce();
  expect((screen.getByLabelText('學校名稱') as HTMLInputElement).value).toBe('尚未儲存的校名');
  expect(window.location.hash).toContain('#schools/');
  confirm.mockReturnValue(true);
  fireEvent.click(screen.getByRole('button', { name: '查看這所學校的操作紀錄' }));
  expect(new URLSearchParams(window.location.hash.split('?')[1]).get('tenantId')).toBe(
    tenant.tenantId,
  );
});

it('focuses the review queue and opens the requested management section from the overview', async () => {
  render(<AdminWorkspace />);
  expect(screen.queryByRole('link', { name: '切換管理員帳號' })).toBeNull();
  expect(screen.queryByRole('link', { name: '管理者權限' })).toBeNull();
  expect(document.querySelector('a[href^="/admin/login"]')).toBeNull();
  // 營運管理 (the overview's side list) opens its section directly.
  fireEvent.click(
    within(screen.getByRole('list', { name: '營運管理' })).getByRole('button', {
      name: '店家管理',
    }),
  );
  expect(window.location.hash).toBe('#merchant-directory');
  expect(await screen.findByRole('heading', { name: '店家目錄', level: 1 })).toBeTruthy();
  // 查看學校申請 opens the review section and moves focus to its heading.
  fireEvent.click(within(screen.getByRole('navigation', { name: '平台管理項目' })).getByRole('button', { name: '營運總覽' }));
  fireEvent.click(await screen.findByRole('button', { name: '查看學校申請' }));
  expect(window.location.hash).toBe('#school-review');
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 })));
});

it('adds accounts and platform admins to the sidebar only when the API can do them', async () => {
  const extra = capable('account-lookup', 'account-suspension', 'platform-operators');
  fetcher.mockImplementation(async (url: string) => {
    if (url === '/api/platform-admin/operators')
      return ok({
        operators: [
          {
            platformAccountId: 'pa_11111111-1111-4111-8111-111111111111',
            displayName: '林自己',
            email: 'me@campus.example',
            grantedAt: '2026-10-01T02:00:00.000Z',
            isSelf: true,
          },
        ],
      });
    return extra(url) ?? standard(url);
  });
  render(<AdminWorkspace />);
  const nav = within(screen.getByRole('navigation', { name: '平台管理項目' }));
  fireEvent.click(await nav.findByRole('button', { name: '帳號' }));
  expect(window.location.hash).toBe('#accounts');
  expect(screen.getByRole('heading', { level: 1, name: '帳號' })).toBeTruthy();
  expect(screen.getByLabelText('信箱或帳號代號')).toBeTruthy();
  expect(nav.getByText('帳號與權限')).toBeTruthy();
  fireEvent.click(nav.getByRole('button', { name: '平台管理員' }));
  expect(window.location.hash).toBe('#operators');
  expect(await screen.findByText('林自己（你）')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /移除林自己/ })).toBeNull();
});

it('keeps accounts and platform admins out of sight while the API cannot do them', async () => {
  window.history.replaceState(null, '', '/admin#accounts');
  fetcher.mockImplementation(async (url: string) =>
    url === '/api/platform-admin/capabilities'
      ? new Response(JSON.stringify({ error: 'NOT_FOUND' }), {
          status: 404,
          headers: { 'content-type': 'application/json' },
        })
      : standard(url),
  );
  render(<AdminWorkspace />);
  // A saved link settles once the capability read fails, instead of loading forever.
  expect(await screen.findByRole('heading', { name: '帳號查詢尚未開通' })).toBeTruthy();
  const nav = within(screen.getByRole('navigation', { name: '平台管理項目' }));
  expect(nav.queryByRole('button', { name: '帳號' })).toBeNull();
  expect(nav.queryByRole('button', { name: '平台管理員' })).toBeNull();
  expect(nav.queryByText('帳號與權限')).toBeNull();
  expect(screen.queryByLabelText('信箱或帳號代號')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '回營運總覽' }));
  expect(window.location.hash).toBe('#overview');
  expect(fetcher.mock.calls.some(([url]) => /\/(accounts|operators)/.test(url))).toBe(false);
});
