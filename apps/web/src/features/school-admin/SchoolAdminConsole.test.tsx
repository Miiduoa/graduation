import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { SchoolAdminConsole } from './SchoolAdminConsole';
import { parseSchoolAdminSchool, parseSchoolAdminStores, parseSchoolAdminWorkspace } from './api';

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
vi.mock('next/navigation', async (original) => ({
  ...(await original<typeof import('next/navigation')>()),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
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

function schoolName() {
  return screen.getByTestId('school-admin-school').textContent;
}
async function findSchool(name: string) {
  await waitFor(() => expect(screen.getByTestId('school-admin-school').textContent).toBe(name));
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
  expect(screen.queryByText(/不需要另外註冊或設定密碼/)).toBeNull();
  const link = new URL(
    (screen.getByRole('link', { name: '用 Google 帳號登入' }) as HTMLAnchorElement).href,
  );
  expect(link.pathname).toBe('/login');
  // After signing in they come straight back to their school.
  expect(link.searchParams.get('returnUrl')).toBe('/school/admin');
  expect(fetcher).not.toHaveBeenCalled();
});

it.each(['members', 'review', 'records', 'settings'] as const)(
  'keeps the selected school and %s page through the Google sign-in link', (page) => {
    mocks.auth.session = null;
    window.history.replaceState(null, '', `/school/admin/${page}?tenantId=school-two&role=admin&token=ignored`);
    render(<SchoolAdminConsole page={page} />);
    const link = new URL((screen.getByRole('link', { name: '用 Google 帳號登入' }) as HTMLAnchorElement).href);
    expect(link.searchParams.get('returnUrl')).toBe(`/school/admin/${page}?tenantId=school-two`);
    expect(fetcher).not.toHaveBeenCalled();
  },
);

it.each([
  'tenantId=..%2Fadmin',
  'tenantId=',
  'tenantId=school-one&tenantId=school-two',
  'tenantId=school-one&tenantId=school-one',
])('does not preserve an invalid or ambiguous school selection through login: %s', (search) => {
  mocks.auth.session = null;
  window.history.replaceState(null, '', `/school/admin/members?${search}`);
  render(<SchoolAdminConsole page="members" />);
  const link = new URL((screen.getByRole('link', { name: '用 Google 帳號登入' }) as HTMLAnchorElement).href);
  expect(link.searchParams.get('returnUrl')).toBe('/school/admin/members');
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
  render(<SchoolAdminConsole page="members" />);
  expect(await screen.findByRole('heading', { level: 1, name: '成員與權限' })).toBeTruthy();
  expect(schoolName()).toBe('第一學校');
  expect(screen.queryByText(/你的身分/)).toBeNull();
  const row = within(screen.getByText('wang@one.edu.tw').closest('tr')!);
  expect(row.getByText('王主任')).toBeTruthy();
  expect(screen.getByRole('form', { name: '新增校方人員' })).toBeTruthy();
  // They are already signed in, so the "how to sign in" guide for operators is not repeated.
  expect(screen.queryByRole('complementary', { name: '校方人員怎麼登入' })).toBeNull();
  expect(screen.queryByText(/要新增的同事必須先用自己的 Google 帳號登入 nuni 一次/)).toBeNull();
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
  render(<SchoolAdminConsole page="members" />);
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
  render(<SchoolAdminConsole page="members" />);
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
  render(<SchoolAdminConsole page="members" />);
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
  render(<SchoolAdminConsole page="members" />);
  await screen.findByRole('heading', { level: 1, name: '成員與權限' });
  expect(screen.queryByText(/你的身分/)).toBeNull();
  expect(screen.getByRole('heading', { name: '目前帳號沒有成員管理權限' })).toBeTruthy();
  // Staff do not get the admin-only entries either.
  expect(screen.queryByRole('link', { name: '設定' })).toBeNull();
  expect(screen.queryByRole('form', { name: '新增校方人員' })).toBeNull();
  expect(screen.queryByRole('table')).toBeNull();
});

it('says how to get access when the account belongs to no school, and checks again on request', async () => {
  fetcher.mockResolvedValueOnce(ok({ error: 'SCHOOL_ROLE_REQUIRED' }, 403));
  render(<SchoolAdminConsole />);
  await screen.findByRole('heading', { name: '目前無法使用校方管理' });
  expect(screen.queryByText(/用你的 Google\s*信箱把你加入/)).toBeNull();
  // Which account to use is still announced with the retry button.
  const recheck = screen.getByRole('button', { name: '重新確認帳號' });
  expect(
    document.getElementById(recheck.getAttribute('aria-describedby')!)?.textContent,
  ).toContain('請使用具有本校管理員或職員身分的帳號');
  expect(screen.queryByRole('link', { name: '前往平台管理' })).toBeNull();
  // Once someone has added them, one click is enough.
  fireEvent.click(screen.getByRole('button', { name: '重新確認帳號' }));
  await screen.findByRole('heading', { level: 1, name: '校方工作台' });
  await findSchool('第一學校');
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
  await findSchool('第一學校');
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

it.each([
  ['home', '/school/admin'],
  ['members', '/school/admin/members?tenantId=school-two'],
] as const)('sends an ended %s session back to its page and school through sign-in', async (page, path) => {
  window.history.replaceState(null, '', path);
  fetcher.mockResolvedValue(ok({}, 401));
  const replace = vi.fn();
  vi.stubGlobal('location', { ...window.location, replace });
  render(<SchoolAdminConsole page={page} />);
  await waitFor(() => expect(replace).toHaveBeenCalledOnce());
  const target = new URL(replace.mock.calls[0][0], 'https://nuni.test');
  expect(target.pathname).toBe('/login');
  expect(target.searchParams.get('returnUrl')).toBe(path);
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
  render(<SchoolAdminConsole page="members" />);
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
  await findSchool('第二學校');
  expect(screen.getByText('陳組長')).toBeTruthy();
});

it('asks before switching away from a half-typed address', async () => {
  fetcher.mockResolvedValue(ok({ schools: [one, two], school: one, people: roster() }));
  render(<SchoolAdminConsole page="members" />);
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

it('shows a school that is not open yet as a service-state row, not a notice', async () => {
  fetcher.mockResolvedValue(ok(workspace([admin], 'provisioned')));
  render(<SchoolAdminConsole />);
  const services = within(
    (await screen.findByRole('heading', { name: '服務狀態' })).closest('section')!,
  );
  expect(services.getByText('學校狀態')).toBeTruthy();
  expect(services.getByText('尚未開通')).toBeTruthy();
  expect(screen.queryByText(/你的身分/)).toBeNull();
  expect(screen.queryByText(/學校還沒開通。開通由平台營運人員處理/)).toBeNull();
});

it('hides the page and reads nothing while a sign-out is pending', () => {
  mocks.auth.pendingLogout = true;
  render(<SchoolAdminConsole />);
  expect(screen.getByText('正在讀取你的學校…')).toBeTruthy();
  expect(fetcher).not.toHaveBeenCalled();
});

it('never shows one account’s school to the next account on the same browser', async () => {
  const view = render(<SchoolAdminConsole page="members" />);
  await screen.findByText('王主任');
  fetcher.mockResolvedValue(ok({ error: 'SCHOOL_ROLE_REQUIRED' }, 403));
  mocks.auth.session = {
    platformAccountId: 'pa_2',
    context: 'b'.repeat(43),
    isPlatformOperator: false,
  };
  view.rerender(<SchoolAdminConsole />);
  expect(screen.queryByText('王主任')).toBeNull();
  await screen.findByRole('heading', { name: '目前無法使用校方管理' });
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
  await findSchool('第二學校');
  expect(reads()).toEqual(['/api/school-admin/workspace?tenantId=school-two']);
});

it('falls back to the account’s own school when a link names one it does not work for', async () => {
  window.history.replaceState(null, '', '/school/admin?tenantId=school-nine');
  fetcher.mockImplementation(async (url: string) =>
    url.includes('tenantId=') ? ok({ error: 'SCHOOL_ADMIN_TENANT_LOCKED' }, 403) : ok(workspace()),
  );
  render(<SchoolAdminConsole />);
  await findSchool('第一學校');
  expect(reads()).toEqual([
    '/api/school-admin/workspace?tenantId=school-nine',
    '/api/school-admin/workspace',
  ]);
  expect(screen.queryByText('目前讀不到學校資料')).toBeNull();
  expect(screen.getByRole('heading', { name: '無法管理其他學校' })).toBeTruthy();
  expect(screen.getByText('此帳號僅獲授權管理第一學校')).toBeTruthy();
});

it('ignores a school code in the link that could not be a real one', async () => {
  window.history.replaceState(null, '', '/school/admin?tenantId=..%2Fadmin');
  render(<SchoolAdminConsole page="members" />);
  await screen.findByText('王主任');
  expect(reads()).toEqual(['/api/school-admin/workspace']);
});

it('opens on the school workbench without page intros or scope paragraphs', async () => {
  const view = render(<SchoolAdminConsole />);
  expect(await screen.findByRole('heading', { level: 1, name: '校方工作台' })).toBeTruthy();
  expect(screen.queryByRole('region', { name: '這一頁可以做什麼' })).toBeNull();
  expect(screen.queryByText(/學校管理員/)).toBeNull();
  expect(screen.getByRole('link', { name: '開啟審核' }).getAttribute('href')).toBe(
    '/school/admin/review',
  );
  const nav = within(screen.getByRole('navigation', { name: '校方管理項目' }));
  expect(nav.getAllByRole('link').map((link) => link.textContent)).toEqual([
    '校方工作台',
    '服務審核',
    '成員與權限',
    '住宿服務',
    '紀錄與匯出',
  ]);
  // The teaching admin pages only show an access screen, so nothing links there.
  expect(document.querySelector('a[href^="/lms-admin"]')).toBeNull();
  const manage = within(screen.getByRole('list', { name: '校務管理' }));
  expect(manage.getByRole('link', { name: '學校成員' }).getAttribute('href')).toBe(
    '/school/admin/members',
  );
  // There is no school-side review source yet: say so instead of an empty queue.
  expect(screen.getByRole('heading', { name: '校方審核工作尚未開通' })).toBeTruthy();
  expect(screen.queryByText('目前沒有待處理工作')).toBeNull();
  view.unmount();
  const staffRole = { ...one, role: 'school_staff' };
  fetcher.mockImplementation(async () =>
    ok({ schools: [staffRole], school: staffRole, people: null }),
  );
  render(<SchoolAdminConsole />);
  await screen.findByRole('heading', { level: 1, name: '校方工作台' });
  expect(screen.queryByRole('region', { name: '這一頁可以做什麼' })).toBeNull();
  expect(screen.queryByRole('link', { name: '學校成員' })).toBeNull();
});

it('says the school review and audit desks are not enabled rather than inventing records', async () => {
  const view = render(<SchoolAdminConsole page="review" />);
  expect(await screen.findByRole('heading', { level: 1, name: '審核工作台' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '校方審核工作尚未開通' })).toBeTruthy();
  expect(screen.getAllByRole('link', { name: '返回工作台' }).length).toBeGreaterThan(0);
  view.unmount();
  render(<SchoolAdminConsole page="records" />);
  expect(await screen.findByRole('heading', { level: 1, name: '紀錄與匯出' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '校方操作紀錄尚未開通' })).toBeTruthy();
  expect(screen.queryByRole('tab')).toBeNull();
  expect(document.querySelector('a[href^="/lms-admin"]')).toBeNull();
  // Each page reads only the workspace, nothing that would stand in for records.
  expect(new Set(reads())).toEqual(new Set(['/api/school-admin/workspace']));
});

const schoolRow = {
  kind: 'tenant',
  applicationId: null,
  tenantId: 'school-one',
  displayName: '第一學校',
  emailDomain: 'one.edu.tw',
  lifecycle: 'open',
  description: '原有說明',
  modules: { leave: true, identity: false, food: true },
  peopleCount: 1,
  merchantCount: 1,
};
const storeRow = {
  tenantId: 'school-one',
  tenantName: '第一學校',
  locationId: 'loc-1',
  locationName: '青禾便當',
  merchantMode: 'full',
  merchantModeLabel: '完整服務',
  sourceLabel: '店家申請',
  sourceUpdatedAt: null,
  published: true,
  locationStatus: 'open',
  publicAccess: true,
};
/** A deployed API that lets the school's administrator see and change more. */
function capableSchool(capabilities: string[], answer?: (url: string, body: unknown) => Response) {
  fetcher.mockImplementation(async (url: string, options?: RequestInit) => {
    if (options?.method === 'POST' && answer) return answer(url, JSON.parse(String(options.body)));
    if (url.startsWith('/api/school-admin/school?')) return ok({ school: schoolRow });
    if (url.startsWith('/api/school-admin/merchants?')) return ok({ catalog: [storeRow] });
    return ok({ ...workspace(), capabilities });
  });
}

it('does not read or offer school settings and stores on an older service', async () => {
  render(<SchoolAdminConsole page="settings" />);
  await screen.findByRole('heading', { name: '學校設定尚未開通' });
  expect(screen.queryByRole('heading', { name: '學校資料與服務' })).toBeNull();
  expect(screen.queryByRole('heading', { name: '校內店家' })).toBeNull();
  expect(reads()).toEqual(['/api/school-admin/workspace']);
});

it('lets the school’s own administrator change what students see about the school', async () => {
  capableSchool(['school-detail'], (url, body) =>
    ok({
      ...schoolRow,
      ...(url.endsWith('/profile')
        ? { displayName: '第一學校（新）', description: '新的說明' }
        : { modules: { leave: true, identity: true, food: true } }),
      echoed: body,
    }),
  );
  render(<SchoolAdminConsole page="settings" />);
  const name = (await screen.findByLabelText('學校名稱')) as HTMLInputElement;
  expect(name.value).toBe('第一學校');
  expect((screen.getByLabelText('學校說明') as HTMLTextAreaElement).value).toBe('原有說明');
  expect((screen.getByLabelText('證件') as HTMLInputElement).checked).toBe(false);
  expect(reads()).toContain('/api/school-admin/school?tenantId=school-one');
  // Stores were not advertised, so they are neither read nor shown.
  expect(screen.queryByRole('heading', { name: '校內店家' })).toBeNull();

  fireEvent.change(name, { target: { value: ' 第一學校（新） ' } });
  fireEvent.change(screen.getByLabelText('學校說明'), { target: { value: '新的說明' } });
  fireEvent.click(screen.getByRole('button', { name: '儲存學校資料' }));
  expect(await screen.findByRole('heading', { name: '本校資料已儲存' })).toBeTruthy();
  const [profileUrl, profile] = posts()[0];
  expect(profileUrl).toBe('/api/school-admin/school/profile');
  expect(JSON.parse(profile.body)).toMatchObject({
    tenantId: 'school-one',
    displayName: '第一學校（新）',
    description: '新的說明',
  });
  expect(JSON.parse(profile.body).idempotencyKey).toMatch(/^[0-9a-f-]{36}$/);
  expect(profile.headers['X-Campus-Session']).toBe(context);
  expect((screen.getByLabelText('學校名稱') as HTMLInputElement).value).toBe('第一學校（新）');

  fireEvent.click(screen.getByLabelText('證件'));
  fireEvent.click(screen.getByRole('button', { name: '儲存服務設定' }));
  // The change is reviewed before anything is sent.
  expect(await screen.findByRole('heading', { name: '確認本校服務設定' })).toBeTruthy();
  expect(posts()).toHaveLength(1);
  const confirm = screen.getByRole('button', { name: '確認儲存' });
  expect(confirm).toHaveProperty('disabled', true);
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(confirm);
  expect(await screen.findByRole('heading', { name: '本校服務設定已儲存' })).toBeTruthy();
  const [modulesUrl, modules] = posts()[1];
  expect(modulesUrl).toBe('/api/school-admin/school/modules');
  expect(JSON.parse(modules.body)).toMatchObject({
    tenantId: 'school-one',
    leave: true,
    identity: true,
    food: true,
  });
  expect(screen.queryByRole('heading', { name: '這一頁可以做什麼' })).toBeNull();
});

it('keeps unsaved school settings from being lost by accident, and can discard them', async () => {
  capableSchool(['school-detail']);
  render(<SchoolAdminConsole page="settings" />);
  const name = (await screen.findByLabelText('學校名稱')) as HTMLInputElement;
  fireEvent.change(name, { target: { value: '打錯的名稱' } });
  expect(screen.getByRole('heading', { name: '保留尚未儲存的變更' })).toBeTruthy();
  const leaving = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(leaving);
  expect(leaving.defaultPrevented).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: '捨棄學校資料變更' }));
  expect(name.value).toBe('第一學校');
  expect(screen.queryByRole('heading', { name: '保留尚未儲存的變更' })).toBeNull();
  expect(posts()).toHaveLength(0);
});

it('discards every unsaved school change from the unsaved-changes card', async () => {
  capableSchool(['school-detail']);
  render(<SchoolAdminConsole page="settings" />);
  const name = (await screen.findByLabelText('學校名稱')) as HTMLInputElement;
  fireEvent.change(name, { target: { value: '打錯的名稱' } });
  fireEvent.click(screen.getByRole('button', { name: '捨棄變更' }));
  expect(name.value).toBe('第一學校');
  expect(screen.queryByRole('heading', { name: '保留尚未儲存的變更' })).toBeNull();
  expect(posts()).toHaveLength(0);
});

it('explains a refused school change and keeps what was typed', async () => {
  capableSchool(['school-detail'], () => ok({ error: 'SCHOOL_ADMIN_REQUIRED' }, 403));
  render(<SchoolAdminConsole page="settings" />);
  fireEvent.change(await screen.findByLabelText('學校名稱'), { target: { value: '新名稱' } });
  fireEvent.click(screen.getByRole('button', { name: '儲存學校資料' }));
  expect(await screen.findByText('只有學校管理員可以管理校方人員。')).toBeTruthy();
  expect(screen.getByRole('heading', { name: '本校基本資料未完成' })).toBeTruthy();
  expect(screen.getByText('資料未確認儲存，已保留本次填寫內容。')).toBeTruthy();
  expect((screen.getByLabelText('學校名稱') as HTMLInputElement).value).toBe('新名稱');
  expect(screen.queryByRole('heading', { name: '本校資料已儲存' })).toBeNull();
});

it('lets the school’s own administrator list and unlist its stores', async () => {
  capableSchool(['school-merchants'], (url, body) =>
    ok({
      ...storeRow,
      ...(url.endsWith('/publish')
        ? { published: (body as { published: boolean }).published }
        : {
            merchantMode: (body as { merchantMode: string }).merchantMode,
            merchantModeLabel: '僅資訊',
          }),
    }),
  );
  render(<SchoolAdminConsole page="settings" />);
  const stores = within(
    (await screen.findByRole('heading', { name: '校內店家' })).closest('section')!,
  );
  // On the school's own page a store is not labelled with the school again.
  expect(await stores.findByText('青禾便當')).toBeTruthy();
  expect(stores.queryByText(/青禾便當 · 第一學校/)).toBeNull();
  expect(reads()).toContain('/api/school-admin/merchants?tenantId=school-one');
  expect(screen.queryByRole('heading', { name: '學校資料與服務' })).toBeNull();

  const confirmAdjust = () => {
    fireEvent.click(stores.getByRole('button', { name: '確認內容' }));
    fireEvent.click(stores.getByLabelText('我已核對內容'));
    fireEvent.click(stores.getByRole('button', { name: '確認調整' }));
  };
  fireEvent.click(stores.getByRole('button', { name: '調整青禾便當的服務方式' }));
  fireEvent.click(stores.getByRole('switch', { name: '青禾便當公開於店家目錄' }));
  confirmAdjust();
  expect(await stores.findByText('「青禾便當」已下架，學生暫時看不到。')).toBeTruthy();
  const [publishUrl, publish] = posts()[0];
  expect(publishUrl).toBe('/api/school-admin/merchants/loc-1/publish');
  expect(JSON.parse(publish.body)).toEqual({ tenantId: 'school-one', published: false });
  fireEvent.click(await stores.findByRole('button', { name: '返回店家目錄' }));

  fireEvent.click(stores.getByRole('button', { name: '調整青禾便當的服務方式' }));
  fireEvent.change(stores.getByLabelText('青禾便當的服務方式'), {
    target: { value: 'info_only' },
  });
  confirmAdjust();
  expect(await stores.findByText('已更新「青禾便當」的服務方式。')).toBeTruthy();
  fireEvent.click(await stores.findByRole('button', { name: '返回店家目錄' }));
  fireEvent.click(stores.getByRole('button', { name: '調整青禾便當的服務方式' }));
  expect((stores.getByLabelText('青禾便當的服務方式') as HTMLSelectElement).value).toBe('info_only');
  expect(posts()[1][0]).toBe('/api/school-admin/merchants/loc-1/mode');
  expect(JSON.parse(posts()[1][1].body)).toEqual({
    tenantId: 'school-one',
    merchantMode: 'info_only',
  });
});

it('shows staff neither school settings nor stores, whatever the service can do', async () => {
  const staffRole = { ...one, role: 'school_staff' };
  fetcher.mockImplementation(async () =>
    ok({
      schools: [staffRole],
      school: staffRole,
      people: null,
      capabilities: ['school-detail', 'school-merchants', 'school-invites'],
    }),
  );
  render(<SchoolAdminConsole page="settings" />);
  await screen.findByRole('heading', { name: '目前帳號沒有學校設定權限' });
  expect(screen.queryByRole('region', { name: '待處理工作' })).toBeNull();
  expect(screen.queryByRole('list', { name: '校務管理' })).toBeNull();
  expect(screen.queryByRole('heading', { name: '學校資料與服務' })).toBeNull();
  expect(screen.queryByRole('heading', { name: '校內店家' })).toBeNull();
  expect(reads()).toEqual(['/api/school-admin/workspace']);
});

it('reports unreadable school settings without hiding the rest of the workbench', async () => {
  fetcher.mockImplementation(async (url: string) =>
    url.startsWith('/api/school-admin/school?')
      ? ok({ error: 'REQUEST_FAILED' }, 503)
      : ok({ ...workspace(), capabilities: ['school-detail'] }),
  );
  render(<SchoolAdminConsole page="settings" />);
  expect(await screen.findByRole('button', { name: '重新讀取學校資料' })).toBeTruthy();
  expect(screen.queryByLabelText('學校名稱')).toBeNull();
  expect(screen.getByRole('navigation', { name: '校方管理項目' })).toBeTruthy();
});

it('holds a role for a colleague who has not signed in yet, through the school’s own door', async () => {
  const pending = {
    inviteId: 'inv_1',
    email: 'clerk@school.example',
    role: 'school_staff',
    invitedAt: '2026-12-07T02:00:00.000Z',
    expiresAt: '2026-12-21T02:00:00.000Z',
  };
  let held: unknown[] = [];
  fetcher.mockImplementation(async (url: string, options?: RequestInit) => {
    if (url === '/api/school-admin/people/bind')
      return ok({ error: 'SCHOOL_FIRST_TEACHER_ACCOUNT_NOT_FOUND' }, 404);
    if (url === '/api/school-admin/invites' && options?.method === 'POST') held = [pending];
    if (url.endsWith('/revoke')) held = [];
    if (url.startsWith('/api/school-admin/invites'))
      return ok({ tenantId: 'school-one', invites: held });
    return ok({ ...workspace(), capabilities: ['school-invites'] });
  });
  render(<SchoolAdminConsole page="members" />);
  await screen.findByText('王主任');
  expect(screen.queryByText(/同事還沒登入過 nuni 也可以先保留身分/)).toBeNull();
  fireEvent.change(screen.getByLabelText('對方的 Google 登入信箱'), {
    target: { value: 'clerk@school.example' },
  });
  fireEvent.click(screen.getByRole('button', { name: '新增人員' }));
  fireEvent.click(await screen.findByRole('button', { name: '保留身分，等對方登入' }));
  await screen.findByText(/已保留 clerk@school\.example 的學校職員身分。/);
  const writes = fetcher.mock.calls.filter(([, options]) => options?.method === 'POST');
  expect(writes.map(([url]) => url)).toEqual([
    '/api/school-admin/people/bind',
    '/api/school-admin/invites',
  ]);
  expect(JSON.parse(writes[1][1].body)).toEqual({
    tenantId: 'school-one',
    email: 'clerk@school.example',
    role: 'school_staff',
    idempotencyKey: expect.any(String),
  });
  fireEvent.click(screen.getByRole('button', { name: '取消保留clerk@school.example' }));
  fireEvent.click(screen.getByRole('button', { name: '確定取消保留' }));
  await screen.findByText('已取消保留 clerk@school.example 的身分。');
  expect(screen.queryByRole('link', { name: '學校職員：clerk@school.example' })).toBeNull();
  const cancel = fetcher.mock.calls.filter(([, options]) => options?.method === 'POST')[2];
  expect(cancel[0]).toBe('/api/school-admin/invites/inv_1/revoke');
  expect(JSON.parse(cancel[1].body)).toEqual({
    tenantId: 'school-one',
    idempotencyKey: expect.any(String),
  });
});

it('does not read held roles on an older service', async () => {
  render(<SchoolAdminConsole page="members" />);
  await screen.findByText('王主任');
  // The sign-in prerequisite moved from a paragraph to the address field's hint.
  expect(screen.getByText('對方必須先用這個 Google 帳號登入過一次，系統才找得到。')).toBeTruthy();
  expect(fetcher.mock.calls.some(([url]) => String(url).includes('/invites'))).toBe(false);
});

it('keeps only the extra operations this page knows, and none when the list is missing', () => {
  expect(
    parseSchoolAdminWorkspace({ ...workspace(), capabilities: ['school-detail', 'made-up'] })
      .capabilities,
  ).toEqual(['school-detail']);
  expect(parseSchoolAdminWorkspace(workspace()).capabilities).toEqual([]);
});

it('does not accept another school’s data or stores from the school door', () => {
  expect(parseSchoolAdminSchool({ school: schoolRow }, 'school-one').displayName).toBe('第一學校');
  expect(() => parseSchoolAdminSchool({ school: schoolRow }, 'school-two')).toThrow();
  expect(() =>
    parseSchoolAdminSchool({ school: { ...schoolRow, kind: 'application' } }, 'school-one'),
  ).toThrow();
  expect(parseSchoolAdminStores({ catalog: [storeRow] }, 'school-one')).toHaveLength(1);
  expect(() => parseSchoolAdminStores({ catalog: [storeRow] }, 'school-two')).toThrow();
  expect(() => parseSchoolAdminStores({ stores: [storeRow] }, 'school-one')).toThrow();
});

it('reads each school source once and keeps shortcuts tied to the nearest expiring invitations', async () => {
  const invitations = [25, 22, 20, 24, 23].map((day) => ({
    inviteId: 'pending_' + day,
    email: 'teacher' + day + '@one.edu.tw',
    role: 'school_staff',
    invitedAt: '2026-12-01T12:00:00.000Z',
    expiresAt: '2026-12-' + day + 'T02:00:00.000Z',
  }));
  fetcher.mockImplementation(async (url: string) => {
    if (url.includes('/invites?')) return ok({ tenantId: one.tenantId, invites: invitations });
    if (url.includes('/merchants?')) return ok({ catalog: [storeRow] });
    if (url.includes('/school?')) return ok({ school: schoolRow });
    return ok({
      ...workspace(),
      capabilities: ['school-detail', 'school-merchants', 'school-invites'],
    });
  });
  render(<SchoolAdminConsole />);
  const table = within(await screen.findByRole('table', { name: '待處理工作' }));
  const first = within(table.getAllByRole('row')[1]);
  expect(first.getByText('teacher20@one.edu.tw')).toBeTruthy();
  expect(first.getByText('12/20 10:00')).toBeTruthy();
  expect(table.queryByText('teacher25@one.edu.tw')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看全部工作（5）' }));
  expect(table.getByText('teacher25@one.edu.tw')).toBeTruthy();
  // Each work row opens the workbench page that holds it.
  expect(
    table
      .getByRole('link', { name: '學校職員：teacher20@one.edu.tw' })
      .getAttribute('href'),
  ).toBe('/school/admin/members#school-invite-pending_20');
  const shortcuts = within(screen.getByRole('list', { name: '校務管理' }));
  expect(shortcuts.getByRole('link', { name: '學校成員' }).getAttribute('href')).toBe(
    '/school/admin/members',
  );
  expect(screen.getByRole('region', { name: '待處理工作' })).toBeTruthy();
  expect(reads().sort()).toEqual([
    '/api/school-admin/invites?tenantId=school-one',
    '/api/school-admin/merchants?tenantId=school-one',
    '/api/school-admin/school?tenantId=school-one',
    '/api/school-admin/workspace',
  ]);
  expect(posts()).toHaveLength(0);
  // Every work row still lands on an element that exists on the page it links to.
  const targets = table.getAllByRole('link').map((link) => link.getAttribute('href')!);
  expect(targets).toHaveLength(5);
  cleanup();
  render(<SchoolAdminConsole page="members" />);
  await screen.findByText('teacher20@one.edu.tw');
  for (const target of targets) {
    const [path, fragment] = target.split('#');
    expect(path).toBe('/school/admin/members');
    expect(document.getElementById(fragment)).toBeTruthy();
  }
});

it('keeps draft changes separate from server-confirmed school service settings', async () => {
  capableSchool(['school-detail'], () =>
    ok({ ...schoolRow, modules: { ...schoolRow.modules, identity: true } }),
  );
  render(<SchoolAdminConsole page="settings" />);
  const identity = await screen.findByLabelText('證件');
  const services = within(screen.getByRole('region', { name: '服務狀態' }));
  expect(services.getByText('未啟用')).toBeTruthy();
  fireEvent.click(identity);
  expect(services.getByText('未啟用')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '儲存服務設定' }));
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '確認儲存' }));
  await screen.findByRole('heading', { name: '本校服務設定已儲存' });
  expect(services.queryByText('未啟用')).toBeNull();
  expect(services.getAllByText('已啟用')).toHaveLength(3);
});

it('rejects an otherwise valid workspace belonging to a different school than requested', async () => {
  window.history.replaceState(null, '', '/school/admin?tenantId=school-two');
  render(<SchoolAdminConsole />);
  await screen.findByRole('alert');
  expect(screen.queryByText('王主任')).toBeNull();
  expect(screen.queryByRole('navigation', { name: '校務管理' })).toBeNull();
  expect(reads()).toEqual(['/api/school-admin/workspace?tenantId=school-two']);
});

it('keeps unavailable school services unknown and exposes an actionable retry', async () => {
  fetcher.mockImplementation(async (url: string) =>
    url.includes('/school?')
      ? ok({ school: { ...schoolRow, tenantId: 'school-two' } })
      : ok({ ...workspace(), capabilities: ['school-detail'] }),
  );
  const view = render(<SchoolAdminConsole />);
  const retry = await screen.findByRole('link', { name: '學校設定：資料讀取失敗' });
  expect(retry.getAttribute('href')).toBe('/school/admin/settings#school-settings');
  const services = within(screen.getByRole('region', { name: '服務狀態' }));
  expect(services.queryByText('未啟用')).toBeNull();
  expect(services.queryByText('已啟用')).toBeNull();
  view.unmount();
  render(<SchoolAdminConsole page="settings" />);
  const retryRead = await screen.findByRole('button', { name: '重新讀取學校資料' });
  const settingsServices = within(screen.getByRole('region', { name: '服務狀態' }));
  expect(settingsServices.queryByText('未啟用')).toBeNull();
  expect(settingsServices.queryByText('已啟用')).toBeNull();
  // One workspace read per mounted page; the retry itself only re-reads the school settings.
  const workspaceReads = () => reads().filter((url) => url.endsWith('/workspace')).length;
  expect(workspaceReads()).toBe(2);
  const schoolReads = reads().filter((url) => url.includes('/school?')).length;
  capableSchool(['school-detail']);
  fireEvent.click(retryRead);
  await settingsServices.findByText('未啟用');
  expect(screen.queryByRole('button', { name: '重新讀取學校資料' })).toBeNull();
  expect(reads().filter((url) => url.includes('/school?')).length).toBe(schoolReads + 1);
  expect(workspaceReads()).toBe(2);
});

it('filters only this school’s roster without changing permissions or issuing writes', async () => {
  fetcher.mockImplementation(async () => ok(workspace([admin, teacher])));
  render(<SchoolAdminConsole page="members" />);
  fireEvent.click(await screen.findByRole('button', { name: '邀請成員' }));
  expect(document.activeElement).toBe(screen.getByLabelText('對方的 Google 登入信箱'));
  fireEvent.change(await screen.findByLabelText('搜尋成員'), {
    target: { value: ' LIN@one.edu.tw ' },
  });
  expect(screen.queryByText(admin.email)).toBeNull();
  expect(screen.getByText(teacher.email)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '停用林老師' }));
  fireEvent.change(screen.getByLabelText('成員身分'), { target: { value: 'school_admin' } });
  expect(screen.getByText('找不到符合條件的成員。')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '清除成員篩選' }));
  expect(screen.queryByRole('button', { name: '確定停用' })).toBeNull();
  expect(screen.getByRole('button', { name: '停用王主任' })).toHaveProperty('disabled', true);
  fireEvent.change(screen.getByLabelText('成員狀態'), { target: { value: 'suspended' } });
  expect(screen.queryByText(teacher.email)).toBeNull();
  expect(posts()).toHaveLength(0);
});
