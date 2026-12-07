import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SchoolAdminConsole } from './SchoolAdminConsole';
import { parseSchoolAdminWorkspace } from './api';

const mocks = vi.hoisted(() => ({
  auth: {
    session: null as null | {
      platformAccountId: string;
      context: string;
      isPlatformOperator: boolean;
    },
    loading: false,
    error: '',
    pendingLogout: false,
    refresh: vi.fn(),
    logout: vi.fn(),
  },
}));
vi.mock('@/features/nuni/Session', () => ({ useNuniSession: () => mocks.auth }));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));

const context = 'a'.repeat(43);
const fetcher = vi.fn();

function ok(value: unknown, status = 200) {
  return new Response(JSON.stringify(value), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

const admin = {
  personId: 'admin-a',
  displayName: '王主任',
  email: 'wang@one.edu.tw',
  role: 'school_admin',
  roleLabel: '學校管理員',
  state: 'active',
  stateLabel: '使用中',
};
const teacher = {
  personId: 'staff-b',
  displayName: '林老師',
  email: 'lin@one.edu.tw',
  role: 'school_staff',
  roleLabel: '學校職員',
  state: 'active',
  stateLabel: '使用中',
};
function roster(people: unknown[] = [admin], tenantId = 'school-one', tenantState = 'open') {
  return {
    tenantId,
    displayName: tenantId === 'school-one' ? '第一學校' : '第二學校',
    tenantState,
    hasRoleAdmin: true,
    roleAdmins: [{ personId: 'admin-a', displayName: '王主任' }],
    people,
    honesty: '',
  };
}
const one = { tenantId: 'school-one', schoolName: '第一學校', role: 'school_admin' };
const two = { tenantId: 'school-two', schoolName: '第二學校', role: 'school_admin' };
function workspace(people: unknown[] = [admin], tenantState = 'open') {
  return { schools: [one], school: one, people: roster(people, 'school-one', tenantState) };
}

function posts() {
  return fetcher.mock.calls.filter(([, options]) => options?.method === 'POST');
}
function reads() {
  return fetcher.mock.calls.filter(([, options]) => options?.method === 'GET').map(([url]) => url);
}

beforeEach(() => {
  mocks.auth = {
    session: { platformAccountId: 'pa_1', context, isPlatformOperator: false },
    loading: false,
    error: '',
    pendingLogout: false,
    refresh: vi.fn().mockResolvedValue(undefined),
    logout: vi.fn().mockResolvedValue(undefined),
  };
  fetcher.mockReset().mockImplementation(async () => ok(workspace()));
  vi.stubGlobal('fetch', fetcher);
  window.history.replaceState(null, '', '/school/admin');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('asks a visitor to sign in with the Google account that was added to the school', () => {
  mocks.auth.session = null;
  render(<SchoolAdminConsole />);
  expect(screen.getByRole('heading', { name: '請先登入' })).toBeTruthy();
  expect(screen.getByText(/不需要另外註冊或設定密碼/)).toBeTruthy();
  const link = new URL(
    (screen.getByRole('link', { name: '用 Google 帳號登入' }) as HTMLAnchorElement).href,
  );
  expect(link.pathname).toBe('/login');
  // After signing in they come straight back to their school.
  expect(link.searchParams.get('returnUrl')).toBe('/school/admin');
  expect(fetcher).not.toHaveBeenCalled();
});

it('reads nothing while the sign-in state is still being confirmed', () => {
  mocks.auth.session = null;
  mocks.auth.loading = true;
  render(<SchoolAdminConsole />);
  expect(screen.getByText('正在確認登入狀態…')).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
});

it("opens the administrator's own school with its staff, using only the browser session", async () => {
  render(<SchoolAdminConsole />);
  expect(await screen.findByRole('heading', { level: 1, name: '第一學校' })).toBeTruthy();
  expect(screen.getByText('你的身分：學校管理員。這所學校目前已開通，學生可以使用。')).toBeTruthy();
  const row = within(screen.getByText('wang@one.edu.tw').closest('tr')!);
  expect(row.getByText('王主任')).toBeTruthy();
  expect(screen.getByRole('form', { name: '新增校方人員' })).toBeTruthy();
  // They are already signed in, so the "how to sign in" guide for operators is not repeated.
  expect(screen.queryByRole('complementary', { name: '校方人員怎麼登入' })).toBeNull();
  expect(screen.getByText(/要新增的同事必須先用自己的 Google 帳號登入 nuni 一次/)).toBeTruthy();
  expect(screen.queryByText(/學校還沒開通/)).toBeNull();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0][0]).toBe('/api/school-admin/workspace');
  expect(fetcher.mock.calls[0][1]).toMatchObject({
    method: 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
    headers: { 'X-Campus-Session': context },
  });
});

it('lets the administrator add a colleague and refreshes the list', async () => {
  let people: unknown[] = [admin];
  fetcher.mockImplementation(async (url: string, options?: RequestInit) => {
    if (options?.method === 'POST') {
      people = [admin, teacher];
      return ok(roster(people));
    }
    return ok(workspace(people));
  });
  render(<SchoolAdminConsole />);
  const account = await screen.findByLabelText('對方的 Google 登入信箱');
  fireEvent.change(account, { target: { value: 'lin@one.edu.tw' } });
  fireEvent.click(screen.getByRole('button', { name: '新增人員' }));
  await screen.findByText('已將這個帳號加入第一學校的學校職員。');
  expect(posts()).toHaveLength(1);
  expect(posts()[0][0]).toBe('/api/school-admin/people/bind');
  expect(JSON.parse(posts()[0][1].body)).toEqual({
    tenantId: 'school-one',
    role: 'school_staff',
    email: 'lin@one.edu.tw',
    idempotencyKey: expect.any(String),
  });
  expect(posts()[0][1].headers['X-Campus-Session']).toBe(context);
  await waitFor(() => expect(reads()).toHaveLength(2));
  // The page stays put while it refreshes: no blank screen, no lost message.
  expect(screen.getByText('林老師')).toBeTruthy();
  expect(screen.getByText('已將這個帳號加入第一學校的學校職員。')).toBeTruthy();
});

it('changes a colleague through the school door, never the platform one', async () => {
  let people: unknown[] = [admin, teacher];
  fetcher.mockImplementation(async (url: string, options?: RequestInit) => {
    if (options?.method === 'POST') {
      people = [admin, { ...teacher, state: 'suspended', stateLabel: '已停用' }];
      return ok(roster(people));
    }
    return ok(workspace(people));
  });
  render(<SchoolAdminConsole />);
  fireEvent.click(await screen.findByRole('button', { name: '停用林老師' }));
  fireEvent.click(screen.getByRole('button', { name: '確定停用' }));
  await screen.findByText('已停用林老師，對方暫時不能使用校方功能。');
  expect(posts()[0][0]).toBe('/api/school-admin/people/staff-b/suspend');
  expect(JSON.parse(posts()[0][1].body)).toEqual({
    tenantId: 'school-one',
    idempotencyKey: expect.any(String),
  });
  expect(fetcher.mock.calls.every(([url]) => String(url).startsWith('/api/school-admin/'))).toBe(
    true,
  );
});

it('explains what to do when the address being added has never signed in', async () => {
  fetcher.mockImplementation(async (url: string, options?: RequestInit) =>
    options?.method === 'POST'
      ? ok({ error: 'SCHOOL_FIRST_TEACHER_ACCOUNT_NOT_FOUND' }, 404)
      : ok(workspace()),
  );
  render(<SchoolAdminConsole />);
  fireEvent.change(await screen.findByLabelText('對方的 Google 登入信箱'), {
    target: { value: 'new@one.edu.tw' },
  });
  fireEvent.click(screen.getByRole('button', { name: '新增人員' }));
  expect((await screen.findByRole('alert')).textContent).toBe(
    '找不到這個信箱的帳號。請對方先到登入頁用這個 Google 帳號登入一次，再回來新增。',
  );
});

it('tells staff who can change the list instead of showing controls that would fail', async () => {
  const staffRole = { ...one, role: 'school_staff' };
  fetcher.mockResolvedValue(ok({ schools: [staffRole], school: staffRole, people: null }));
  render(<SchoolAdminConsole />);
  await screen.findByRole('heading', { level: 1, name: '第一學校' });
  expect(screen.getByText('你的身分：學校職員。')).toBeTruthy();
  expect(screen.getByRole('heading', { name: '你是這所學校的職員' })).toBeTruthy();
  expect(screen.queryByRole('form', { name: '新增校方人員' })).toBeNull();
  expect(screen.queryByRole('table')).toBeNull();
});

it('says how to get access when the account belongs to no school, and checks again on request', async () => {
  fetcher.mockResolvedValueOnce(ok({ error: 'SCHOOL_ROLE_REQUIRED' }, 403));
  render(<SchoolAdminConsole />);
  await screen.findByRole('heading', { name: '這個帳號還沒有加入任何學校' });
  expect(screen.getByText(/用你的 Google\s*信箱把你加入/)).toBeTruthy();
  expect(screen.queryByRole('link', { name: '前往平台管理' })).toBeNull();
  // Once someone has added them, one click is enough.
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }));
  await screen.findByRole('heading', { level: 1, name: '第一學校' });
  expect(reads()).toHaveLength(2);
});

it('points a platform operator who has no school role back to the platform workbench', async () => {
  mocks.auth.session = { platformAccountId: 'pa_1', context, isPlatformOperator: true };
  fetcher.mockResolvedValue(ok({ error: 'SCHOOL_ROLE_REQUIRED' }, 403));
  render(<SchoolAdminConsole />);
  expect((await screen.findByRole('link', { name: '前往平台管理' })).getAttribute('href')).toBe(
    '/admin',
  );
});

it('reports a failed read honestly and recovers on retry', async () => {
  fetcher.mockResolvedValueOnce(ok({}, 503));
  render(<SchoolAdminConsole />);
  await screen.findByRole('heading', { name: '目前讀不到學校資料' });
  expect(screen.getByRole('alert').textContent).toBe('目前無法完成操作，請確認連線後重試。');
  expect(screen.queryByRole('form', { name: '新增校方人員' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' }));
  await screen.findByRole('heading', { level: 1, name: '第一學校' });
});

it.each([
  ['a staff list from another school', { ...workspace(), people: roster([admin], 'school-two') }],
  ['a school that is not among the account’s roles', { ...workspace(), school: two }],
  [
    'a staff list handed to someone who is not an administrator',
    {
      schools: [{ ...one, role: 'school_staff' }],
      school: { ...one, role: 'school_staff' },
      people: roster(),
    },
  ],
  ['no schools at all', { schools: [], school: one, people: roster() }],
])('does not show %s', async (_label, value) => {
  fetcher.mockResolvedValue(ok(value));
  render(<SchoolAdminConsole />);
  await screen.findByRole('heading', { name: '目前讀不到學校資料' });
  expect(screen.getByRole('alert').textContent).toBe('收到的資料不完整，請重新讀取。');
  expect(screen.queryByText('王主任')).toBeNull();
  expect(() => parseSchoolAdminWorkspace(value)).toThrow();
});

it('sends an ended session back through sign-in', async () => {
  fetcher.mockResolvedValue(ok({}, 401));
  const replace = vi.fn();
  vi.stubGlobal('location', { ...window.location, replace });
  render(<SchoolAdminConsole />);
  await waitFor(() => expect(replace).toHaveBeenCalledOnce());
  const target = new URL(replace.mock.calls[0][0], 'https://nuni.test');
  expect(target.pathname).toBe('/login');
  expect(target.searchParams.get('returnUrl')).toBe('/school/admin');
});

it('switches between schools without showing one school under the other’s name', async () => {
  let release!: (response: Response) => void;
  fetcher.mockImplementation(async (url: string) => {
    if (url.endsWith('tenantId=school-two'))
      return new Promise<Response>((resolve) => {
        release = resolve;
      });
    return ok({ schools: [one, two], school: one, people: roster() });
  });
  render(<SchoolAdminConsole />);
  const switcher = (await screen.findByLabelText('切換學校')) as HTMLSelectElement;
  expect(
    within(switcher)
      .getAllByRole('option')
      .map((option) => option.textContent),
  ).toEqual(['第一學校（管理員）', '第二學校（管理員）']);
  fireEvent.change(switcher, { target: { value: 'school-two' } });
  await waitFor(() => expect(reads()).toContain('/api/school-admin/workspace?tenantId=school-two'));
  expect(screen.queryByText('王主任')).toBeNull();
  expect(screen.getByText('正在讀取你的學校…')).toBeTruthy();
  await act(async () =>
    release(
      ok({
        schools: [one, two],
        school: two,
        people: roster(
          [{ ...admin, displayName: '陳組長', email: 'chen@two.edu.tw' }],
          'school-two',
        ),
      }),
    ),
  );
  expect(await screen.findByRole('heading', { level: 1, name: '第二學校' })).toBeTruthy();
  expect(screen.getByText('陳組長')).toBeTruthy();
});

it('asks before switching away from a half-typed address', async () => {
  fetcher.mockResolvedValue(ok({ schools: [one, two], school: one, people: roster() }));
  render(<SchoolAdminConsole />);
  fireEvent.change(await screen.findByLabelText('對方的 Google 登入信箱'), {
    target: { value: 'half@one' },
  });
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  fireEvent.change(screen.getByLabelText('切換學校'), { target: { value: 'school-two' } });
  expect(confirm).toHaveBeenCalledOnce();
  expect(reads()).toEqual(['/api/school-admin/workspace']);
  expect((screen.getByLabelText('對方的 Google 登入信箱') as HTMLInputElement).value).toBe(
    'half@one',
  );
});

it('says who opens the school when it is not open yet', async () => {
  fetcher.mockResolvedValue(ok(workspace([admin], 'provisioned')));
  render(<SchoolAdminConsole />);
  await screen.findByText('你的身分：學校管理員。這所學校目前尚未開通，學生還看不到。');
  expect(
    screen.getByText(
      '學校還沒開通。開通由平台營運人員處理；確認校方人員都加好之後，請通知平台營運人員。',
    ),
  ).toBeTruthy();
});

it('hides the page and reads nothing while a sign-out is pending', () => {
  mocks.auth.pendingLogout = true;
  render(<SchoolAdminConsole />);
  expect(screen.getByText('正在讀取你的學校…')).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
});

it('never shows one account’s school to the next account on the same browser', async () => {
  const view = render(<SchoolAdminConsole />);
  await screen.findByText('王主任');
  fetcher.mockResolvedValue(ok({ error: 'SCHOOL_ROLE_REQUIRED' }, 403));
  mocks.auth.session = {
    platformAccountId: 'pa_2',
    context: 'b'.repeat(43),
    isPlatformOperator: false,
  };
  view.rerender(<SchoolAdminConsole />);
  expect(screen.queryByText('王主任')).toBeNull();
  await screen.findByRole('heading', { name: '這個帳號還沒有加入任何學校' });
  expect(fetcher.mock.calls.at(-1)?.[1].headers['X-Campus-Session']).toBe('b'.repeat(43));
});

it('opens the school named in a link from the home page', async () => {
  window.history.replaceState(null, '', '/school/admin?tenantId=school-two');
  fetcher.mockImplementation(async () =>
    ok({
      schools: [one, two],
      school: two,
      people: roster([{ ...admin, displayName: '陳組長' }], 'school-two'),
    }),
  );
  render(<SchoolAdminConsole />);
  expect(await screen.findByRole('heading', { level: 1, name: '第二學校' })).toBeTruthy();
  expect(reads()).toEqual(['/api/school-admin/workspace?tenantId=school-two']);
});

it('falls back to the account’s own school when a link names one it does not work for', async () => {
  window.history.replaceState(null, '', '/school/admin?tenantId=school-nine');
  fetcher.mockImplementation(async (url: string) =>
    url.includes('tenantId=') ? ok({ error: 'SCHOOL_ADMIN_TENANT_LOCKED' }, 403) : ok(workspace()),
  );
  render(<SchoolAdminConsole />);
  expect(await screen.findByRole('heading', { level: 1, name: '第一學校' })).toBeTruthy();
  expect(reads()).toEqual([
    '/api/school-admin/workspace?tenantId=school-nine',
    '/api/school-admin/workspace',
  ]);
  expect(screen.queryByText('目前讀不到學校資料')).toBeNull();
});

it('ignores a school code in the link that could not be a real one', async () => {
  window.history.replaceState(null, '', '/school/admin?tenantId=..%2Fadmin');
  render(<SchoolAdminConsole />);
  await screen.findByText('王主任');
  expect(reads()).toEqual(['/api/school-admin/workspace']);
});

it('says what this page covers and what the platform operator still handles', async () => {
  const view = render(<SchoolAdminConsole />);
  const scope = within(await screen.findByRole('region', { name: '這一頁可以做什麼' }));
  expect(scope.getByText(/你可以在這裡新增、停用或移除校方人員/)).toBeTruthy();
  expect(scope.getByText(/開通或關閉學校，目前由平台營運人員處理/)).toBeTruthy();
  view.unmount();
  const staffRole = { ...one, role: 'school_staff' };
  fetcher.mockImplementation(async () =>
    ok({ schools: [staffRole], school: staffRole, people: null }),
  );
  render(<SchoolAdminConsole />);
  const staffScope = within(await screen.findByRole('region', { name: '這一頁可以做什麼' }));
  expect(staffScope.getByText(/你目前是學校職員，沒有管理權限。/)).toBeTruthy();
});
