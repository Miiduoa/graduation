import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NuniSignIn } from '@/components/NuniSignIn';
import AccountPage from './page';

const fetchMock = vi.fn<typeof fetch>();
const search = { current: new URLSearchParams() };
const platform = vi.hoisted(() => ({
  session: null as null | { platformAccountId: string },
  loading: false,
  pendingLogout: false,
  error: '',
  refresh: vi.fn(),
  logout: vi.fn(),
  request: vi.fn(),
}));

vi.mock('@/features/nuni/Session', () => ({
  useNuniSession: () => platform,
  browserRequest: platform.request,
}));

vi.mock('next/navigation', () => ({
  useSearchParams: () => search.current,
}));

afterEach(() => {
  vi.unstubAllGlobals();
});

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock);
  fetchMock.mockReset();
  search.current = new URLSearchParams();
  platform.session = null;
  platform.request.mockReset().mockResolvedValue({ google: true });
  sessionStorage.clear();
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url === '/api/nuni/session' || url === '/auth/session') {
      return new Response(JSON.stringify({ authenticated: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url === '/auth/platform/providers') {
      return new Response(JSON.stringify({ kinds: ['google-consumer'] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('{}', { status: 404 });
  });
});

it('shows the unsigned entry without the old preview card or long copy', async () => {
  render(<AccountPage />);
  expect(await screen.findByRole('button', { name: '登入校園帳號' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '選擇登入方式' })).toBeTruthy();
  // LA001: no paragraph under the title.
  expect(screen.queryByText(/有校園帳號可以向學校驗證身分/)).toBeNull();
  expect(screen.getByRole('link', { name: '校方人員登入' }).getAttribute('href')).toBe('/auth/account?method=school');
  expect(screen.getByRole('link', { name: '先逛逛' }).getAttribute('href')).toBe('/');
  const leave = screen.getByRole('navigation', { name: '離開登入' });
  expect(within(leave).getByRole('link', { name: /返回首頁/ }).getAttribute('href')).toBe('/');
  const roles = screen.getByLabelText('其他身分與工作入口') as HTMLDetailsElement;
  expect(roles.open).toBe(false);
  expect(screen.getByRole('link', { name: '第一次申請店家進駐' }).closest('details')).toBe(roles);
  fireEvent.click(roles.querySelector('summary')!);
  expect(screen.getByRole('link', { name: '第一次申請店家進駐' }).getAttribute('href')).toBe('/merchant/apply');
  expect(screen.getByRole('link', { name: '在 nuni 開店' }).getAttribute('href')).toBe('/merchant/start');
  expect(screen.getByRole('link', { name: '查看申請或進入門市' }).getAttribute('href')).toBe('/merchant/workspace?view=locations');
  expect(screen.getByRole('link', { name: '平台管理員登入' }).getAttribute('href')).toBe('/admin/login');
  expect(await screen.findByRole('button', { name: '用 Google 繼續' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '尋找學校' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '尋找學校' })).toBeNull();
  expect(screen.getByRole('link', { name: '課班／教學' }).getAttribute('href')).toBe(
    '/auth/platform/class-workspace/join',
  );
  expect(screen.getByRole('link', { name: '隱私資訊' }).getAttribute('href')).toBe('/privacy');
  expect(screen.getByRole('link', { name: '服務條款' }).getAttribute('href')).toBe('/terms');
  expect(screen.getByRole('link', { name: '使用支援' }).getAttribute('href')).toBe('/support');
  expect(screen.getByRole('link', { name: '帳號刪除／停用' }).getAttribute('href')).toBe('/account-deletion');
  expect(screen.queryByText('示意')).toBeNull();
  expect(screen.queryByText('資料庫系統')).toBeNull();
  expect(screen.queryByText('商院 305 · 第 3 節')).toBeNull();
  expect(screen.queryByText('課表、請假、點餐，先看今天。')).toBeNull();
  expect(
    screen.queryByText(/學生、教職員與合作店家都要核發後的身分才能登入/),
  ).toBeNull();
  expect(screen.queryByText(/學校還沒開通時，仍可用課班上課/)).toBeNull();
  expect(screen.queryByLabelText('示意')).toBeNull();
});

it.each(['school', 'google'])('keeps a way out of the %s-only sign-in entry', async (method) => {
  search.current = new URLSearchParams({ method });
  render(<AccountPage />);
  await screen.findByRole('heading', { name: method === 'school' ? '校方人員登入' : '使用 Google 登入' });
  const leave = await screen.findByRole('navigation', { name: '離開登入' });
  expect(within(leave).getByRole('link', { name: /返回首頁/ }).getAttribute('href')).toBe('/');
});

it('keeps Google continue on the existing platform token start', async () => {
  const assign = vi.fn();
  vi.stubGlobal('location', { ...window.location, assign, origin: 'https://nuni.tw' });
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url === '/api/nuni/session' || url === '/auth/session') {
      return new Response(JSON.stringify({ authenticated: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url === '/auth/platform/providers') {
      return new Response(JSON.stringify({ kinds: ['google-consumer'] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url === '/auth/platform/token') {
      return new Response(
        JSON.stringify({
          kind: 'google-consumer',
          authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
          clientId: 'web.apps.googleusercontent.com',
          redirectUri: 'https://nuni.tw/auth/platform/callback',
          scopes: ['openid', 'email'],
          nonce: 'nonce-value',
          expiresInSeconds: 300,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('{}', { status: 404 });
  });
  render(<AccountPage />);
  fireEvent.click(await screen.findByRole('button', { name: '用 Google 繼續' }));
  await waitFor(() => expect(assign).toHaveBeenCalledOnce());
  expect(fetchMock.mock.calls.some(([url, init]) => url === '/auth/platform/token' && init?.method === 'POST')).toBe(
    true,
  );
  expect(JSON.parse(String(fetchMock.mock.calls.find(([url]) => url === '/auth/platform/token')?.[1]?.body))).toEqual({
    grantType: 'start',
    kind: 'google-consumer',
  });
  expect(fetchMock.mock.calls.some(([url]) => String(url).includes('/auth/platform/start'))).toBe(false);
});

it('opens the school-email form from 登入校園帳號 and looks up the school on the existing API', async () => {
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url === '/api/nuni/session' || url === '/auth/session') {
      return new Response(JSON.stringify({ authenticated: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url === '/auth/platform/providers') {
      return new Response(JSON.stringify({ kinds: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.endsWith('/v1/auth/account/registration-start')) {
      return new Response(
        JSON.stringify({
          available: true,
          tenantId: 'tenant-1',
          displayName: '靜宜大學',
          providerKinds: ['google-workspace'],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('{}', { status: 404 });
  });
  render(<AccountPage />);
  expect(await screen.findByRole('button', { name: '登入校園帳號' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '用 Google 繼續' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '登入校園帳號' }));
  fireEvent.change(screen.getByLabelText('學校配發的信箱'), { target: { value: 'student@pu.edu.tw' } });
  fireEvent.click(screen.getByRole('button', { name: '找到我的學校' }));
  expect(await screen.findByRole('heading', { name: '靜宜大學' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '使用學校 Google 帳號' })).toBeTruthy();
  expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/v1/auth/account/registration-start'))).toBe(true);
});

it.each([['靜宜大學', '靜宜大學'], [' Ｐ Ｕ ', 'ＰＵ'], [' 靜 宜 大 學 ', '靜宜大學']])('opens in-page school lookup for %s', async (query, expectedQuery) => {
  fetchMock.mockImplementation(async (input, init) => {
    const url = String(input);
    if (url === '/api/nuni/session' || url === '/auth/session') {
      return new Response(JSON.stringify({ authenticated: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url === '/auth/platform/providers') {
      return new Response(JSON.stringify({ kinds: [] }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    if (url.startsWith('/auth/find-school/search?')) {
      const parsed = new URL(url, 'https://nuni.invalid');
      expect(parsed.pathname).toBe('/auth/find-school/search');
      expect(parsed.searchParams.get('q')).toBe(expectedQuery);
      if (init?.method === 'POST') {
        return new Response('', { status: 405, statusText: 'Method Not Allowed' });
      }
      return new Response(
        JSON.stringify({
          schools: [{ tenantId: 'pu', displayName: '靜宜大學', status: 'open' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    return new Response('{}', { status: 404 });
  });
  render(<AccountPage />);
  fireEvent.click(await screen.findByRole('button', { name: '尋找學校' }));
  fireEvent.change(screen.getByLabelText('學校配發的信箱或校名'), { target: { value: query } });
  fireEvent.click(screen.getByRole('button', { name: '找到我的學校' }));
  expect(await screen.findByRole('heading', { name: '靜宜大學' })).toBeTruthy();
  expect(
    fetchMock.mock.calls.some(
      ([url, init]) =>
        url === '/auth/find-school/search?q=' + encodeURIComponent(expectedQuery) && init?.method !== 'POST',
    ),
  ).toBe(true);
  expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'POST')).toBe(false);
});

it.each([
  '/life',
  '/grades?tab=feedback&campus=pu',
  '/course/cs101?schoolId=pu#assignment-hw-3',
  '/events/open-day?schoolId=nchu&source=campus',
  '/grades?tab=feedback&schoolId=nthu&campus=nthu#feedback',
  '/settings?section=appearance&campus=nthu',
  '/events/evt-1?schoolId=pu&campus=pu&source=school-club-events#registration',
  '/school-info?campus=ncku#contact',
  '/merchant/apply',
  '/merchant/workspace',
  '/merchant/workspace?view=locations',
  '/merchant/workspace?view=applications#merchant-applications-title',
  '/admin/ops#people',
  '/admin/school-review#pending',
])('sends a signed-in visitor back to %s without losing task context', async (returnPath) => {
  const replace = vi.fn();
  vi.stubGlobal('location', { ...window.location, replace, origin: 'https://nuni.tw' });
  search.current = new URLSearchParams({ returnUrl: returnPath });
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url === '/api/nuni/session') {
      return new Response(JSON.stringify({ authenticated: true, platformAccountId: 'pa_1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ authenticated: false }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  const entry = render(<AccountPage />);
  await waitFor(() => expect(replace).toHaveBeenCalledOnce());
  expect(screen.queryByRole('button', { name: '登入校園帳號' })).toBeNull();
  if (returnPath === '/life') {
    expect(replace).toHaveBeenCalledWith(returnPath);
  } else {
    const handoff = new URL(replace.mock.calls[0][0], 'https://nuni.tw');
    expect(handoff.pathname).toBe('/login');
    expect(handoff.searchParams.get('returnUrl')).toBe(returnPath);
    entry.unmount();
    platform.session = { platformAccountId: 'pa_1' };
    render(<NuniSignIn returnUrl={handoff.searchParams.get('returnUrl')!} />);
    expect(screen.getByRole('link', { name: '繼續使用' }).getAttribute('href')).toBe(
      returnPath.startsWith('/course/') ? '/classroom' : returnPath,
    );
  }
});

it.each([
  [false, false],
  [true, false],
  [false, true],
  [true, true],
])('preserves feedback context through the nuni login handoff (signed in: %s, auth payload: %s)', async (signedIn, withAuthPayload) => {
  const destination = '/grades?tab=feedback&campus=nthu&q=a%26b%3Dc#recent';
  const replace = vi.fn();
  vi.stubGlobal('location', { ...window.location, replace, origin: 'https://nuni.tw' });
  search.current = new URLSearchParams({
    returnUrl: withAuthPayload
      ? destination.replace('#recent', '&token=private&returnUrl=%2Flogin#recent')
      : destination,
    next: '/timetable',
  });
  platform.session = signedIn ? { platformAccountId: 'pa_1' } : null;
  fetchMock.mockResolvedValue(new Response(JSON.stringify({
    authenticated: signedIn,
    platformAccountId: signedIn ? 'pa_1' : undefined,
  }), { status: 200, headers: { 'Content-Type': 'application/json' } }));

  const entry = render(<AccountPage />);
  await waitFor(() => expect(replace).toHaveBeenCalledOnce());
  const handoff = new URL(replace.mock.calls[0][0], 'https://nuni.tw');
  expect(handoff.pathname).toBe('/login');
  expect(handoff.searchParams.get('returnUrl')).toBe(destination);
  expect(screen.queryByRole('button', { name: '登入校園帳號' })).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
  entry.unmount();

  render(<NuniSignIn returnUrl={handoff.searchParams.get('returnUrl')!} />);
  if (signedIn) {
    expect(screen.getByRole('link', { name: '繼續使用' }).getAttribute('href')).toBe(destination);
    expect(platform.request).not.toHaveBeenCalled();
  } else {
    const button = await screen.findByRole('button', { name: '使用 Google 帳號繼續' });
    const action = new URL(button.closest('form')!.action);
    expect(action.pathname).toBe('/auth/platform/start');
    expect(action.searchParams.get('returnUrl')).toBe(destination);
    expect(sessionStorage.getItem('campus.platform-login.transaction')).toBeNull();
  }
});

it.each([
  ['/auth/platform/ops?tab=review', '/auth/platform/ops'],
  ['/auth/platform/ops?create=school#form', '/'],
])('keeps the legacy operator destination on its existing session flow: %s', async (destination, expected) => {
  const replace = vi.fn();
  vi.stubGlobal('location', { ...window.location, replace, origin: 'https://nuni.tw' });
  search.current = new URLSearchParams({ returnUrl: destination });
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ authenticated: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  }));
  render(<AccountPage />);
  await waitFor(() => expect(replace).toHaveBeenCalledWith(expected));
  expect(fetchMock).toHaveBeenCalledWith('/api/nuni/session', expect.anything());
});

it('drops a missing old return path when taking a signed-in visitor home', async () => {
  const replace = vi.fn();
  vi.stubGlobal('location', { ...window.location, replace, origin: 'https://nuni.tw' });
  search.current = new URLSearchParams('returnUrl=/staff');
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url === '/api/nuni/session') {
      return new Response(JSON.stringify({ authenticated: true, platformAccountId: 'pa_1' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response(JSON.stringify({ authenticated: false }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });
  render(<AccountPage />);
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/'));
});



it.each(['available', 'status', 'supplemental-status'])('keeps unavailable and tenant-less school results out of login choices: %s', async (denial) => {
  fetchMock.mockImplementation(async (input) => {
    const url = String(input);
    if (url.startsWith('/auth/find-school/search?')) {
      if (denial === 'supplemental-status' && new URL(url, 'https://nuni.invalid').searchParams.get('q') !== '靜宜大學') {
        return new Response('{"schools":[]}', { status: 200 });
      }
      return new Response(JSON.stringify({ schools: [
        { tenantId: 'pu', displayName: '靜宜大學', providerKinds: ['google-workspace'], ...(denial === 'available' ? { available: false } : { status: 'not-open', available: true }), reason: 'school-not-open' },
        { displayName: '靜宜大學', available: true },
      ] }), { status: 200 });
    }
    if (url === '/auth/platform/providers') return new Response('{"kinds":[]}', { status: 200 });
    return new Response('{"authenticated":false}', { status: 200 });
  });
  render(<AccountPage />);
  fireEvent.click(await screen.findByRole('button', { name: '尋找學校' }));
  fireEvent.change(screen.getByLabelText('學校配發的信箱或校名'), { target: { value: ' Ｐ Ｕ ' } });
  fireEvent.click(screen.getByRole('button', { name: '找到我的學校' }));
  expect(await screen.findByText('這所學校還沒有開放建立帳號。開放的時間要看學校那邊的安排。')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '靜宜大學' })).toBeNull();
  expect(screen.queryByRole('button', { name: '使用學校 Google 帳號' })).toBeNull();
});

it('keeps a platform session from skipping the explicitly chosen school account sign-in', async () => {
  const replace = vi.fn();
  vi.stubGlobal('location', { ...window.location, replace, origin: 'https://nuni.tw' });
  search.current = new URLSearchParams({ method: 'school' });
  fetchMock.mockImplementation(async (url) => new Response(JSON.stringify({
    authenticated: url === '/api/nuni/session',
  }), { status: 200 }));

  render(<AccountPage />);
  fireEvent.click(await screen.findByRole('button', { name: '登入校園帳號' }));
  expect(screen.getByLabelText('學校配發的信箱')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '用 Google 繼續' })).toBeNull();
  expect(fetchMock).not.toHaveBeenCalledWith('/api/nuni/session', expect.anything());
  expect(replace).not.toHaveBeenCalled();
});

it.each([null, '/school/account', 'https://outside.example/login'])('returns a verified school session to its own account page (%j)', async (returnUrl) => {
  const replace = vi.fn();
  vi.stubGlobal('location', { ...window.location, replace, origin: 'https://nuni.tw' });
  search.current = new URLSearchParams({ method: 'school' });
  if (returnUrl) search.current.set('returnUrl', returnUrl);
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ authenticated: true, family: 'campus-account' })));
  render(<AccountPage />);
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/school/account'));
  expect(fetchMock.mock.calls.map(([path]) => path)).toEqual(['/auth/session']);
});

it('sends a pending school logout to the account recovery action', async () => {
  const replace = vi.fn();
  vi.stubGlobal('location', { ...window.location, replace });
  search.current = new URLSearchParams({ method: 'school' });
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
    authenticated: false, family: 'campus-account', logoutPending: true,
  }), { status: 401 }));
  render(<AccountPage />);
  await waitFor(() => expect(replace).toHaveBeenCalledWith('/school/account'));
});

it('renders the M73 Google handoff card for method=google with only the account picker', async () => {
  search.current = new URLSearchParams('method=google');
  render(<AccountPage />);
  expect(await screen.findByRole('heading', { name: '使用 Google 登入' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '選擇 Google 帳號' })).toBeTruthy();
  expect(screen.queryByText('使用目前的帳號')).toBeNull();
  expect(screen.getByRole('link', { name: '改用 TronClass' }).getAttribute('href')).toBe('/login');
  expect(screen.queryByRole('button', { name: '登入校園帳號' })).toBeNull();
});

it('offers direct TronClass first on the legacy default account entry', async () => {
  platform.request.mockResolvedValue({ studentId: false, campusAccountLogin: true });
  render(<AccountPage />);
  const link = await screen.findByRole('link', { name: '使用 TronClass 登入 nuni' });
  expect(link.getAttribute('href')).toBe('/auth/platform/campus?returnUrl=%2F');
  const google = await screen.findByRole('button', { name: '用 Google 繼續' });
  expect(link.compareDocumentPosition(google) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
