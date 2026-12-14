import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POLICY_VERSION } from '@/lib/legal';
import { loginHref } from '@/lib/navigation';
import { CampusAccountEntry, type CampusLoginCapability } from './CampusAccountEntry';

const accountA = 'pa_11111111-1111-4111-8111-111111111111';
const accountB = 'pa_22222222-2222-4222-8222-222222222222';
const contextA = 'a'.repeat(43);
const contextB = 'b'.repeat(43);
const state = 's'.repeat(43);
const destination = '/tronclass?campus=pu#assignments';
const capability: CampusLoginCapability = {
  available: true,
  schools: [{ schoolId: 'pu', name: '靜宜大學' }],
  provider: 'tronclass',
};
const syntheticPassword = 'synthetic-password-not-a-real-account';
const signInConsent = '我確認這是自己的 TronClass 帳號，並同意用它登入或建立 nuni 帳號，連接我的 TronClass 課務資料。';
const linkConsent = '我確認這是自己的 TronClass 帳號，並同意將 TronClass 登入方式與課務資料連結到目前的 nuni 帳號。';
const unknownMessage = '目前無法確認這次操作結果。請先重新確認帳號狀態，再決定是否繼續。';
const unknownWith = (reference: string) => `${unknownMessage}參考代碼：${reference}`;
const browserRequired = '目前瀏覽器無法安全處理 TronClass 登入，請改用支援的瀏覽器，或使用其他登入方式。';
const anotherWindow = '另一個視窗正在處理 TronClass 登入，請等候該操作完成後再試。';
const browserFlowKey = 'campus-one.nuni.campus-login.browser-flow';
const loginLock = 'nuni-campus-account-login';
const originalLocks = Object.getOwnPropertyDescriptor(navigator, 'locks');
let lockState = { held: false };
const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  replace: vi.fn(),
  refresh: vi.fn(),
  logout: vi.fn(),
  requestLock: vi.fn(),
  auth: {
    session: null as null | {
      platformAccountId: string;
      context: string;
      isPlatformOperator: boolean;
    },
    loading: false,
    pendingLogout: false,
    error: '',
  },
}));
vi.mock('@/features/nuni/Session', () => ({
  useNuniSession: () => ({ ...mocks.auth, refresh: mocks.refresh, logout: mocks.logout }),
}));

function response(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}
function pending<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}
async function resolve(request: ReturnType<typeof pending<Response>>, body: unknown) {
  await act(async () => {
    request.resolve(response(body));
  });
}
function started(overrides: Record<string, unknown> = {}) {
  return { next: '/auth/platform/campus/complete', state, mode: 'sign-in', ...overrides };
}
function completed(overrides: Record<string, unknown> = {}) {
  return { returnUrl: destination, lms: { status: 'needs-connection' }, ...overrides };
}
function entry(props: Partial<Parameters<typeof CampusAccountEntry>[0]> = {}) {
  return <CampusAccountEntry capability={capability} returnUrl={destination} {...props} />;
}
function fill(confirm = true) {
  fireEvent.change(screen.getByLabelText('TronClass 帳號'), { target: { value: 'synthetic.user' } });
  fireEvent.change(screen.getByLabelText('密碼'), { target: { value: syntheticPassword } });
  fireEvent.click(screen.getByRole('checkbox', { name: /我已閱讀/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: '我已滿 18 歲。' }));
  if (confirm) fireEvent.click(screen.getByRole('checkbox', { name: /我確認這是自己的 TronClass 帳號/ }));
}
function submit() {
  fireEvent.submit(screen.getByRole('form'));
}
function signedIn(account = accountA, context = contextA) {
  mocks.auth.session = { platformAccountId: account, context, isPlatformOperator: false };
}

function fillForm(form: HTMLElement) {
  const fields = within(form);
  fireEvent.change(fields.getByLabelText('TronClass 帳號'), { target: { value: 'synthetic.user' } });
  fireEvent.change(fields.getByLabelText('密碼'), { target: { value: syntheticPassword } });
  fireEvent.click(fields.getByRole('checkbox', { name: /我已閱讀/ }));
  fireEvent.click(fields.getByRole('checkbox', { name: '我已滿 18 歲。' }));
  fireEvent.click(fields.getByRole('checkbox', { name: /我確認這是自己的 TronClass 帳號/ }));
}

beforeEach(() => {
  mocks.auth = { session: null, loading: false, pendingLogout: false, error: '' };
  mocks.fetch.mockReset();
  mocks.replace.mockReset();
  mocks.refresh.mockReset().mockResolvedValue(undefined);
  mocks.logout.mockReset().mockResolvedValue(undefined);
  const currentLocks = { held: false };
  lockState = currentLocks;
  mocks.requestLock
    .mockReset()
    .mockImplementation(
      async (
        name: string,
        options: LockOptions,
        callback: (lock: Lock | null) => Promise<unknown>,
      ) => {
        expect(name).toBe(loginLock);
        expect(options).toEqual({ mode: 'exclusive', ifAvailable: true });
        if (currentLocks.held) return callback(null);
        currentLocks.held = true;
        try {
          return await callback({ name, mode: 'exclusive' });
        } finally {
          currentLocks.held = false;
        }
      },
    );
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: mocks.requestLock },
  });
  vi.stubGlobal('fetch', mocks.fetch);
  vi.stubGlobal('location', { ...window.location, replace: mocks.replace });
  sessionStorage.clear();
});
afterEach(() => {
  if (originalLocks) Object.defineProperty(navigator, 'locks', originalLocks);
  else Reflect.deleteProperty(navigator, 'locks');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('campus account entry boundaries', () => {
  it.each([false, true])(
    'does not collect credentials when capability is closed (signed in: %s)',
    (authenticated) => {
      if (authenticated) signedIn();
      render(entry({ capability: { ...capability, available: false } }));
      expect(
        screen.getByText('TronClass 登入尚未開放，請使用其他已開放的登入方式。'),
      ).toBeTruthy();
      expect(screen.queryByLabelText('TronClass 帳號')).toBeNull();
      expect(screen.queryByLabelText('密碼')).toBeNull();
      expect(screen.queryByRole('checkbox', { name: /我確認這是自己的 TronClass 帳號/ })).toBeNull();
      expect(mocks.fetch).not.toHaveBeenCalled();
    },
  );

  it.each(['loading', 'pendingLogout', 'error'] as const)(
    'does not collect credentials while session is %s',
    (status) => {
      if (status === 'error') mocks.auth.error = 'private-session-details';
      else mocks.auth[status] = true;
      render(entry());
      expect(screen.queryByLabelText('密碼')).toBeNull();
      expect(screen.queryByText('private-session-details')).toBeNull();
      expect(mocks.fetch).not.toHaveBeenCalled();
    },
  );

  it('requires distinct sign-in consent and clears it if the campus account changes', () => {
    render(entry());
    expect(screen.getByRole('heading', { name: '使用 TronClass 帳號登入' })).toBeTruthy();
    expect(screen.getByRole('checkbox', { name: signInConsent })).toBeTruthy();
    fill(false);
    expect(screen.getByRole('button', { name: '使用 TronClass 帳號登入' }).hasAttribute('disabled')).toBe(
      true,
    );
    submit();
    expect(mocks.fetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('checkbox', { name: /我確認這是自己的 TronClass 帳號/ }));
    expect(screen.getByRole('button', { name: '使用 TronClass 帳號登入' }).hasAttribute('disabled')).toBe(
      false,
    );
    fireEvent.change(screen.getByLabelText('TronClass 帳號'), { target: { value: 'synthetic.second' } });
    expect((screen.getByRole('checkbox', { name: /我確認這是自己的 TronClass 帳號/ }) as HTMLInputElement).checked).toBe(false);
    expect((screen.getByLabelText('TronClass 帳號') as HTMLInputElement).maxLength).toBe(100);
    expect((screen.getByLabelText('密碼') as HTMLInputElement).maxLength).toBe(1024);
  });

  it('lets the person pick an open school and sends that school with its own return page', async () => {
    const start = pending<Response>();
    mocks.fetch.mockReturnValueOnce(start.promise);
    render(entry({
      capability: {
        available: true,
        provider: 'tronclass',
        schools: [
          { schoolId: 'pu', name: '靜宜大學', returnUrl: '/tronclass?campus=pu' },
          { schoolId: 'thu', name: '東海大學', returnUrl: '/tronclass?campus=thu' },
        ],
      },
      initialSchoolId: 'thu',
    }));
    const school = screen.getByLabelText('學校') as HTMLSelectElement;
    expect(school.value).toBe('thu');
    expect([...school.options].map(option => option.textContent)).toEqual(['靜宜大學', '東海大學']);
    expect(screen.getByText(/nuni 會將這次帳密送至東海大學的 TronClass 驗證/)).toBeTruthy();
    fill();
    fireEvent.change(school, { target: { value: 'pu' } });
    // 換學校要重新確認，避免把帳密送到沒看過說明的學校。
    expect((screen.getByRole('checkbox', { name: /我確認這是自己的 TronClass 帳號/ }) as HTMLInputElement).checked).toBe(false);
    fireEvent.change(school, { target: { value: 'thu' } });
    fill(false);
    fireEvent.click(screen.getByRole('checkbox', { name: /我確認這是自己的 TronClass 帳號/ }));
    submit();
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(mocks.fetch.mock.calls[0][1].body)).toMatchObject({
      schoolId: 'thu', account: 'synthetic.user', returnUrl: '/tronclass?campus=thu',
    });
  });

  it('signs in through one start and one one-time completion, immediately clearing the password', async () => {
    const start = pending<Response>();
    const complete = pending<Response>();
    mocks.fetch.mockReturnValueOnce(start.promise).mockReturnValueOnce(complete.promise);
    render(entry());
    fill();
    const input = screen.getByLabelText('密碼') as HTMLInputElement;
    const form = screen.getByRole('form');
    act(() => {
      fireEvent.submit(form);
      fireEvent.submit(form);
    });
    expect(input.value).toBe('');
    expect((screen.getByRole('checkbox', { name: /我確認這是自己的 TronClass 帳號/ }) as HTMLInputElement).checked).toBe(false);
    expect(mocks.fetch).toHaveBeenCalledTimes(1);
    const [url, options] = mocks.fetch.mock.calls[0];
    expect(url).toBe('/auth/platform/campus/start');
    expect(options).toMatchObject({
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      redirect: 'error',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      signal: expect.any(AbortSignal),
    });
    expect(options.headers['X-Campus-Session']).toBeUndefined();
    expect(JSON.parse(options.body)).toEqual({
      schoolId: 'pu',
      account: 'synthetic.user',
      password: syntheticPassword,
      consent: true,
      accountConsent: { policyVersion: POLICY_VERSION, termsAccepted: 'yes', adultConfirmed: 'yes' },
      mode: 'sign-in',
      returnUrl: destination,
      browserFlow: localStorage.getItem(browserFlowKey),
    });
    expect(localStorage.length).toBe(1);
    expect(localStorage.getItem(browserFlowKey)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(localStorage.getItem(browserFlowKey)).not.toContain(syntheticPassword);
    expect(sessionStorage.length).toBe(0);
    expect(mocks.requestLock).toHaveBeenCalledOnce();
    await resolve(start, started());
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(mocks.fetch.mock.calls[1][0]).toBe('/auth/platform/campus/complete');
    expect(JSON.parse(mocks.fetch.mock.calls[1][1].body)).toEqual({ state });
    expect(mocks.fetch.mock.calls[1][1].signal).toBe(options.signal);
    await resolve(complete, completed());
    expect(screen.getByRole('status').textContent).toContain(
      '已使用 TronClass 帳號登入 nuni。課務資料仍需另外連線 TronClass。',
    );
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(destination);
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });

  it('keeps e-campus class times in this tab only with the account the server confirmed', async () => {
    const account = 'pa_11111111-1111-4111-8111-111111111111';
    const courseTimes = { academicYear: 115, semester: 1, courses: [
      { name: '資料庫系統', slots: [{ dayOfWeek: 5, startTime: '10:10', endTime: '12:00' }] },
    ] };
    mocks.fetch.mockResolvedValueOnce(response(started({ courseTimes, courseTimesAccount: account })))
      .mockResolvedValueOnce(response(completed()));
    render(entry());
    fill();
    await act(async () => { fireEvent.submit(screen.getByRole('form')); });
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledOnce());
    const stored = JSON.parse(sessionStorage.getItem('campus.ecampus-course-times.pending.v1') ?? 'null');
    expect(stored).toMatchObject({ owner: `platform:${account}`, courseTimes });
    // The typed account is never used to decide whose times these are.
    expect(JSON.stringify(stored)).not.toContain('synthetic.user');
  });

  it('keeps no class times when the server names no account for them', async () => {
    const courseTimes = { academicYear: 115, semester: 1, courses: [
      { name: '資料庫系統', slots: [{ dayOfWeek: 5, startTime: '10:10', endTime: '12:00' }] },
    ] };
    mocks.fetch.mockResolvedValueOnce(response(started({ courseTimes })))
      .mockResolvedValueOnce(response(completed()));
    render(entry());
    fill();
    await act(async () => { fireEvent.submit(screen.getByRole('form')); });
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledOnce());
    expect(sessionStorage.length).toBe(0);
  });

  it('links only to the current session after separate explicit consent, without completing a new sign-in', async () => {
    signedIn();
    mocks.fetch.mockResolvedValue(response({ ...completed(), linked: true }));
    render(entry());
    expect(screen.getByRole('heading', { name: '將 TronClass 帳號連到目前 nuni 帳號' })).toBeTruthy();
    expect(screen.queryByRole('checkbox', { name: signInConsent })).toBeNull();
    expect(screen.getByRole('checkbox', { name: linkConsent })).toBeTruthy();
    fill();
    submit();
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(destination));
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(mocks.fetch.mock.calls[0][1].headers['X-Campus-Session']).toBe(contextA);
    expect(JSON.parse(mocks.fetch.mock.calls[0][1].body).mode).toBe('link-existing');
    expect(JSON.parse(mocks.fetch.mock.calls[0][1].body).browserFlow).toBe(
      localStorage.getItem(browserFlowKey),
    );
    expect(screen.getByRole('status').textContent).toContain(
      '已連結到目前的 nuni 帳號。課務資料仍需另外連線 TronClass。',
    );
  });

  it('preserves a school course and homework through sign-in start and completion', async () => {
    const returnUrl = '/classroom/school/41?campus=pu&homework=7';
    mocks.fetch
      .mockResolvedValueOnce(response(started()))
      .mockResolvedValueOnce(response(completed({ returnUrl, lms: { status: 'connected' } })));
    render(entry({ returnUrl }));
    fill();
    submit();
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(returnUrl));
    expect(JSON.parse(mocks.fetch.mock.calls[0][1].body).returnUrl).toBe(returnUrl);
    expect(mocks.fetch.mock.calls[1][0]).toBe('/auth/platform/campus/complete');
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    '/grades?tab=semester&campus=pu',
    '/lost-found?source=school&schoolId=pu',
  ])('returns to the school task %s after campus sign-in', async (returnUrl) => {
    mocks.fetch
      .mockResolvedValueOnce(response(started()))
      .mockResolvedValueOnce(response(completed({ returnUrl, lms: { status: 'connected' } })));
    render(entry({ returnUrl }));
    fill();
    submit();
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(returnUrl));
    expect(JSON.parse(mocks.fetch.mock.calls[0][1].body).returnUrl).toBe(returnUrl);
    expect(mocks.fetch.mock.calls[1][0]).toBe('/auth/platform/campus/complete');
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it.each([
    '/grades?tab=semester&campus=pu',
    '/lost-found?source=school&schoolId=pu',
  ])('keeps other login methods on the login page for school task %s', (returnUrl) => {
    render(entry({ returnUrl }));
    expect(screen.getByRole('link', { name: '其他登入方式' }).getAttribute('href')).toBe(
      loginHref(returnUrl),
    );
  });

  it('only announces connected coursework when the server explicitly reports it', async () => {
    signedIn();
    mocks.fetch.mockResolvedValue(
      response({ linked: true, ...completed({ lms: { status: 'connected' } }) }),
    );
    render(entry());
    fill();
    submit();
    await waitFor(() =>
      expect(screen.getByRole('status').textContent).toContain('課務資料已連線。'),
    );
    expect(screen.queryByText('學生認證成功')).toBeNull();
    expect(screen.queryByText('已核發學生證')).toBeNull();
  });

  it.each([
    'https://other.example.test',
    '//other.example.test',
    '/auth/platform/campus/start',
    '/login',
    '/classroom/school/41?campus=nthu&homework=7',
    '/classroom/school/41?campus=pu&homework=7&homework=8',
  ])('sanitizes initial destination %s before submitting', (returnUrl) => {
    mocks.fetch.mockReturnValue(pending<Response>().promise);
    render(entry({ returnUrl }));
    fill();
    submit();
    expect(JSON.parse(mocks.fetch.mock.calls[0][1].body).returnUrl).toBe('/classroom');
  });

  it.each([
    { next: 'https://other.example.test' },
    { next: '/auth/platform/campus/complete?state=leaked' },
    { state: 'short' },
    { state: 's'.repeat(42) + '/' },
    { mode: 'link-existing' },
  ])('rejects malformed sign-in continuation without a second write (%o)', async (invalid) => {
    mocks.fetch.mockResolvedValue(response(started(invalid)));
    render(entry());
    fill();
    submit();
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', unknownWith('S-REPLY'));
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(screen.queryByRole('form')).toBeNull();
  });

  it('never interprets a new sign-in challenge as a successful link', async () => {
    signedIn();
    mocks.fetch.mockResolvedValue(response(started()));
    render(entry());
    fill();
    submit();
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', unknownWith('S-REPLY'));
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it.each([
    'https://other.example.test',
    '//other.example.test',
    '/\\other.example.test',
    '/auth/platform/campus',
    '/login',
    '/classroom/school/41?campus=nthu&homework=7',
    '/classroom/school/41?campus=pu&homework=7&homework=8',
  ])('does not navigate to an unsafe completion destination %s', async (returnUrl) => {
    mocks.fetch
      .mockResolvedValueOnce(response(started()))
      .mockResolvedValueOnce(response(completed({ returnUrl })));
    render(entry());
    fill();
    submit();
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', unknownWith('C-REPLY'));
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
  });

  it('shows fixed credential failure text and requires a fresh password and consent for another attempt', async () => {
    mocks.fetch.mockResolvedValue(
      response(
        { error: 'CAMPUS_LOGIN_INVALID_CREDENTIALS', message: 'private-provider-details' },
        401,
      ),
    );
    render(entry());
    fill();
    submit();
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      '無法確認 TronClass 帳號，請檢查帳號和密碼後再試。',
    );
    expect(screen.queryByText('private-provider-details')).toBeNull();
    expect((screen.getByLabelText('密碼') as HTMLInputElement).value).toBe('');
    expect((screen.getByRole('checkbox', { name: /我確認這是自己的 TronClass 帳號/ }) as HTMLInputElement).checked).toBe(false);
    expect(screen.getByRole('button', { name: '使用 TronClass 帳號登入' }).hasAttribute('disabled')).toBe(
      true,
    );
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });

  it('explains an existing-account conflict without merging, completing or switching accounts', async () => {
    signedIn();
    mocks.fetch.mockResolvedValue(response({ error: 'CAMPUS_LOGIN_CONFLICT' }, 409));
    render(entry());
    fill();
    submit();
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      '這個 TronClass 帳號已連結到另一個 nuni 帳號。請使用原本的登入方式。',
    );
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(mocks.auth.session?.platformAccountId).toBe(accountA);
    expect(screen.getByRole('heading', { name: '確認帳號歸屬' })).toBeTruthy();
    expect(screen.queryByRole('form')).toBeNull();
    expect(screen.getByRole('link', { name: '返回登入' }).getAttribute('href')).toBe(loginHref(destination));
    expect(screen.getByRole('link', { name: '聯絡支援' }).getAttribute('href')).toBe('/support');
  });

  it.each([
    '/grades?tab=semester&campus=pu',
    '/lost-found?source=school&schoolId=pu',
  ])('sends 返回登入 to the login page for school task %s', async (returnUrl) => {
    signedIn();
    mocks.fetch.mockResolvedValue(response({ error: 'CAMPUS_LOGIN_CONFLICT' }, 409));
    render(entry({ returnUrl }));
    fill();
    submit();
    const back = await screen.findByRole('link', { name: '返回登入' });
    expect(back.getAttribute('href')).toBe(loginHref(returnUrl));
    expect(back.getAttribute('href')?.startsWith('/login?')).toBe(true);
    expect(back.getAttribute('href')).not.toContain('/auth/account');
  });

  it.each([
    '/grades?tab=semester&campus=pu',
    '/lost-found?source=school&schoolId=pu',
  ])('keeps the school task on the check-required back link %s', async (returnUrl) => {
    mocks.fetch.mockResolvedValue(response({ error: 'CAMPUS_LOGIN_UNAVAILABLE' }, 503));
    render(entry({ returnUrl }));
    fill();
    submit();
    expect((await screen.findByRole('link', { name: '返回原任務' })).getAttribute('href')).toBe(
      returnUrl,
    );
  });

  it.each([/我已閱讀/, /我已滿 18 歲/])('does not submit campus credentials without the required account confirmation %s', (label) => {
    render(entry());
    fill();
    fireEvent.click(screen.getByRole('checkbox', { name: label }));
    expect(screen.getByRole('button', { name: '使用 TronClass 帳號登入' }).hasAttribute('disabled')).toBe(true);
    submit();
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each([
    ['CAMPUS_LOGIN_DISABLED', 503, '這間學校的 TronClass 登入尚未開放，請使用其他已開放的登入方式。', true],
    [
      'CAMPUS_LOGIN_UNAVAILABLE',
      503,
      '目前無法使用 TronClass 帳號登入，請稍後再試或使用其他登入方式。',
      true,
    ],
    [
      'CAMPUS_SCHOOL_UNAVAILABLE',
      503,
      '目前無法使用 TronClass 帳號登入，請稍後再試或使用其他登入方式。',
      false,
    ],
    [
      'SERVICE_UNAVAILABLE',
      503,
      '目前無法使用 TronClass 帳號登入，請稍後再試或使用其他登入方式。',
      true,
    ],
    ['CAMPUS_LOGIN_INPUT_INVALID', 422, '請確認 TronClass 帳號與密碼已正確填寫，並重新勾選同意。', false],
    ['CAMPUS_LOGIN_CONSENT_REQUIRED', 403, '請確認這是自己的 TronClass 帳號，並勾選同意後再繼續。', false],
    ['CAMPUS_LOGIN_REAUTH_REQUIRED', 401, 'TronClass 帳號需要重新驗證，請重新確認帳號後再試。', true],
    ['CAMPUS_IDENTITY_UNVERIFIED', 502, '目前無法確認 TronClass 的回應，請稍後再試。', true],
    ['CAMPUS_SCHOOL_IDENTITY_UNVERIFIED', 502, '目前無法確認 TronClass 的回應，請稍後再試。', false],
    ['CAMPUS_LOGIN_INVALID_RESPONSE', 502, '目前無法確認 TronClass 的回應，請稍後再試。', true],
    ['INVALID_RESPONSE', 502, '目前無法確認 TronClass 的回應，請稍後再試。', true],
    ['REQUEST_FAILED', 502, '目前無法使用 TronClass 帳號登入，請稍後再試或使用其他登入方式。', true],
    ['CAMPUS_LOGIN_CANCELLED', 499, '已停止等待這次操作，請先重新確認帳號狀態。', true],
    [
      'CAMPUS_LOGIN_ACCOUNT_UNAVAILABLE',
      403,
      '目前帳號無法使用 TronClass 登入，請使用原本的登入方式。',
      true,
    ],
    [
      'ACCOUNT_UNAVAILABLE',
      403,
      '目前帳號無法使用 TronClass 登入，請使用原本的登入方式。',
      true,
    ],
    ['CAMPUS_LOGIN_EXPIRED', 400, '這次登入流程已過期，請重新確認帳號後再開始。', true],
    ['SESSION_CHANGED', 409, '目前帳號已改變，請重新確認後再繼續。', true],
    ['INVALID_REQUEST', 400, '無法送出這次操作，請確認欄位並重新勾選同意。', false],
    ['METHOD_NOT_ALLOWED', 405, '無法送出這次操作，請確認欄位並重新勾選同意。', false],
    ['RATE_LIMITED', 429, '嘗試次數過多，請稍後再試。', false],
    ['CONFIGURATION_REQUIRED', 503, '目前無法使用 TronClass 帳號登入，請稍後再試或使用其他登入方式。', true],
    ['READ_TIMEOUT', 503, '目前無法使用 TronClass 帳號登入，請稍後再試或使用其他登入方式。', true],
    ['BODY_TOO_LARGE', 413, '無法送出這次操作，請確認欄位並重新勾選同意。', false],
    ['COOKIE_TOO_LARGE', 503, '目前無法使用 TronClass 帳號登入，請稍後再試或使用其他登入方式。', true],
    ['UNRECOGNIZED_PROVIDER_ERROR', 400, unknownWith('S-UNRECOGNIZED_PROVIDER_ERROR'), true],
  ] as const)(
    'maps %s to fixed public guidance without retrying',
    async (error, status, message, requiresCheck) => {
      mocks.fetch.mockResolvedValue(
        response({ error, privateReason: 'private-account-data' }, status),
      );
      render(entry());
      fill();
      submit();
      expect(await screen.findByRole('alert')).toHaveProperty('textContent', message);
      expect(screen.queryByText('private-account-data')).toBeNull();
      expect(!!screen.queryByRole('form')).toBe(!requiresCheck);
      expect(mocks.fetch).toHaveBeenCalledOnce();
      expect(mocks.replace).not.toHaveBeenCalled();
    },
  );

  it('keeps the form after a named school login failure instead of an unconfirmed outcome', async () => {
    mocks.fetch.mockResolvedValue(response({ error: 'CAMPUS_SCHOOL_UNAVAILABLE' }, 503));
    render(entry());
    fill();
    submit();
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      '目前無法使用 TronClass 帳號登入，請稍後再試或使用其他登入方式。',
    );
    expect(screen.getByRole('heading', { name: '使用 TronClass 帳號登入' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '暫時無法確認帳號' })).toBeNull();
    expect(screen.getByRole('form')).toBeTruthy();
    expect(screen.queryByRole('button', { name: '重新確認帳號' })).toBeNull();
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });

  it('maps a nested error.code JSON body to the same school failure', async () => {
    mocks.fetch.mockResolvedValue(response({ error: { code: 'CAMPUS_SCHOOL_IDENTITY_UNVERIFIED' } }, 502));
    render(entry());
    fill();
    submit();
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      '目前無法確認 TronClass 的回應，請稍後再試。',
    );
    expect(screen.getByRole('form')).toBeTruthy();
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });

  it('treats a non-JSON start failure as an unconfirmed outcome', async () => {
    mocks.fetch.mockResolvedValue(new Response('<html>unavailable</html>', {
      status: 500,
      headers: { 'Content-Type': 'text/html' },
    }));
    render(entry());
    fill();
    submit();
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', unknownWith('S-HTTP500'));
    expect(screen.queryByRole('form')).toBeNull();
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });

  it.each(['SERVICE_UNAVAILABLE', 'CAMPUS_LOGIN_UNAVAILABLE'] as const)(
    'requires an account check when complete returns 503 %s after start succeeded',
    async (error) => {
      mocks.fetch
        .mockResolvedValueOnce(response(started()))
        .mockResolvedValueOnce(response({ error }, 503));
      render(entry());
      fill();
      submit();
      expect(await screen.findByRole('alert')).toHaveProperty(
        'textContent',
        '目前無法使用 TronClass 帳號登入，請稍後再試或使用其他登入方式。',
      );
      expect(screen.getByRole('heading', { name: '暫時無法確認帳號' })).toBeTruthy();
      expect(screen.queryByRole('form')).toBeNull();
      expect(screen.queryByLabelText('密碼')).toBeNull();
      expect(screen.queryByRole('checkbox', { name: /我確認這是自己的 TronClass 帳號/ })).toBeNull();
      fireEvent.click(screen.getByRole('button', { name: '重新確認帳號' }));
      expect(mocks.refresh).toHaveBeenCalledOnce();
      expect(mocks.fetch).toHaveBeenCalledTimes(2);
      expect(mocks.fetch.mock.calls[1][0]).toBe('/auth/platform/campus/complete');
      expect(mocks.replace).not.toHaveBeenCalled();
    },
  );

  it('requires an account check when linking returns a generic 503 after the upstream write', async () => {
    signedIn();
    mocks.fetch.mockResolvedValue(response({ error: 'SERVICE_UNAVAILABLE' }, 503));
    render(entry());
    fill();
    submit();
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      '目前無法使用 TronClass 帳號登入，請稍後再試或使用其他登入方式。',
    );
    expect(screen.getByRole('heading', { name: '暫時無法確認帳號' })).toBeTruthy();
    expect(screen.queryByRole('form')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重新確認帳號' }));
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(JSON.parse(mocks.fetch.mock.calls[0][1].body).mode).toBe('link-existing');
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('does not retry an unknown network outcome and offers a read of account state', async () => {
    mocks.fetch.mockRejectedValue(new Error('private-credential-material'));
    render(entry());
    fill();
    submit();
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', unknownWith('S-NETWORK'));
    expect(screen.queryByText('private-credential-material')).toBeNull();
    expect(screen.queryByRole('form')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重新確認帳號' }));
    expect(mocks.refresh).toHaveBeenCalledOnce();
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('names an unknown platform code from completion without showing response text', async () => {
    mocks.fetch
      .mockResolvedValueOnce(response(started()))
      .mockResolvedValueOnce(
        response({ error: 'UNAUTHENTICATED', message: 'private-upstream-detail' }, 401),
      );
    render(entry());
    fill();
    submit();
    expect(await screen.findByRole('alert')).toHaveProperty(
      'textContent',
      unknownWith('C-UNAUTHENTICATED'),
    );
    expect(screen.queryByText(/private-upstream-detail/)).toBeNull();
    expect(screen.queryByText(new RegExp(state))).toBeNull();
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it.each([
    ['20261213004217', 'S-HTTP502'],
    ['SYNTHETICUPPERCASETOKENVALUE0042', 'S-HTTP502'],
  ])('replaces an unlisted code-shaped value %s with the HTTP status', async (code, reference) => {
    mocks.fetch.mockResolvedValue(response({ error: { code } }, 502));
    render(entry());
    fill();
    submit();
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', unknownWith(reference));
    expect(document.body.textContent).not.toContain(code);
  });

  it('keeps known guidance free of a reference code', async () => {
    mocks.fetch.mockResolvedValue(response({ error: 'CAMPUS_LOGIN_UNAVAILABLE' }, 503));
    render(entry());
    fill();
    submit();
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('目前無法使用 TronClass 帳號登入，請稍後再試或使用其他登入方式。');
    expect(screen.queryByText(/參考代碼/)).toBeNull();
  });

  it('returns to a fresh form once the account check finishes signed out', async () => {
    mocks.fetch.mockRejectedValue(new Error('offline'));
    mocks.refresh.mockImplementation(async () => {
      mocks.auth = { ...mocks.auth, loading: true };
    });
    const view = render(entry());
    fill();
    submit();
    expect(await screen.findByRole('heading', { name: '暫時無法確認帳號' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '重新確認帳號' }));
    await act(async () => {});
    view.rerender(entry());
    expect(screen.getByText('正在確認目前帳號…')).toBeTruthy();
    mocks.auth = { ...mocks.auth, loading: false };
    view.rerender(entry());
    expect(screen.getByRole('form')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByLabelText<HTMLInputElement>('密碼').value).toBe('');
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });
});

describe('campus credential and request lifetime', () => {
  it.each(['start', 'complete'] as const)(
    'cancels during %s and ignores even a late successful response',
    async (phase) => {
      const request = pending<Response>();
      if (phase === 'complete') mocks.fetch.mockResolvedValueOnce(response(started()));
      mocks.fetch.mockReturnValueOnce(request.promise);
      render(entry());
      fill();
      submit();
      await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(phase === 'start' ? 1 : 2));
      const signal = mocks.fetch.mock.calls[0][1].signal as AbortSignal;
      fireEvent.click(screen.getByRole('button', { name: '取消等待' }));
      expect(signal.aborted).toBe(true);
      expect(screen.queryByRole('form')).toBeNull();
      expect(screen.getByRole('alert').textContent).toContain('伺服器可能已收到請求');
      await resolve(request, phase === 'start' ? started() : completed());
      expect(mocks.fetch).toHaveBeenCalledTimes(phase === 'start' ? 1 : 2);
      expect(mocks.replace).not.toHaveBeenCalled();
    },
  );

  it.each(['account', 'context', 'signedOut', 'loading', 'pendingLogout', 'error'])(
    'clears consent and aborts stale linking when %s changes',
    async (change) => {
      signedIn();
      const request = pending<Response>();
      mocks.fetch.mockReturnValueOnce(request.promise);
      const view = render(entry());
      fill();
      submit();
      const signal = mocks.fetch.mock.calls[0][1].signal as AbortSignal;
      if (change === 'account') signedIn(accountB, contextB);
      if (change === 'context') signedIn(accountA, contextB);
      if (change === 'signedOut') mocks.auth.session = null;
      if (change === 'loading') mocks.auth.loading = true;
      if (change === 'pendingLogout') mocks.auth.pendingLogout = true;
      if (change === 'error') mocks.auth.error = 'private-error';
      view.rerender(entry());
      expect(signal.aborted).toBe(true);
      if (screen.queryByRole('checkbox', { name: /我確認這是自己的 TronClass 帳號/ })) {
        expect((screen.getByRole('checkbox', { name: /我確認這是自己的 TronClass 帳號/ }) as HTMLInputElement).checked).toBe(false);
        expect((screen.getByLabelText('TronClass 帳號') as HTMLInputElement).value).toBe('');
        expect((screen.getByLabelText('密碼') as HTMLInputElement).value).toBe('');
      }
      await resolve(request, { ...completed(), linked: true });
      expect(mocks.replace).not.toHaveBeenCalled();
      expect(mocks.fetch).toHaveBeenCalledOnce();
    },
  );

  it('discards an unfinished sign-in if another nuni account appears before completion', async () => {
    const request = pending<Response>();
    mocks.fetch.mockReturnValueOnce(request.promise);
    const view = render(entry());
    fill();
    submit();
    signedIn();
    view.rerender(entry());
    await resolve(request, started());
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(screen.getByRole('checkbox', { name: linkConsent })).toBeTruthy();
    expect((screen.getByRole('checkbox', { name: /我確認這是自己的 TronClass 帳號/ }) as HTMLInputElement).checked).toBe(false);
  });

  it('does not revive the old request after leaving and returning to the same account', async () => {
    signedIn();
    const request = pending<Response>();
    mocks.fetch.mockReturnValueOnce(request.promise);
    const view = render(entry());
    fill();
    submit();
    signedIn(accountB, contextB);
    view.rerender(entry());
    signedIn();
    view.rerender(entry());
    await resolve(request, { ...completed(), linked: true });
    expect(mocks.replace).not.toHaveBeenCalled();
    expect((screen.getByRole('checkbox', { name: /我確認這是自己的 TronClass 帳號/ }) as HTMLInputElement).checked).toBe(false);
    expect(mocks.fetch).toHaveBeenCalledOnce();
  });

  it('clears a not-yet-submitted password and consent on identity change', () => {
    const view = render(entry());
    fill();
    const previousPassword = screen.getByLabelText('密碼') as HTMLInputElement;
    signedIn();
    view.rerender(entry());
    expect(previousPassword.value).toBe('');
    expect((screen.getByLabelText('密碼') as HTMLInputElement).value).toBe('');
    expect((screen.getByRole('checkbox', { name: /我確認這是自己的 TronClass 帳號/ }) as HTMLInputElement).checked).toBe(false);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it.each(['hidden', 'pagehide'])('clears inputs and consent when the page is %s', (event) => {
    render(entry());
    fill();
    if (event === 'hidden') {
      vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
      fireEvent(document, new Event('visibilitychange'));
    } else fireEvent(window, new PageTransitionEvent('pagehide', { persisted: true }));
    expect((screen.getByLabelText('密碼') as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText('TronClass 帳號') as HTMLInputElement).value).toBe('');
    expect((screen.getByRole('checkbox', { name: /我確認這是自己的 TronClass 帳號/ }) as HTMLInputElement).checked).toBe(false);
    expect(mocks.fetch).not.toHaveBeenCalled();
  });

  it('aborts a hidden-page request and does not retry it on return', async () => {
    const request = pending<Response>();
    mocks.fetch.mockReturnValueOnce(request.promise);
    render(entry());
    fill();
    submit();
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    fireEvent(document, new Event('visibilitychange'));
    expect((mocks.fetch.mock.calls[0][1].signal as AbortSignal).aborted).toBe(true);
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    fireEvent(document, new Event('visibilitychange'));
    await resolve(request, started());
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(mocks.replace).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveProperty('textContent', unknownMessage);
  });

  it('aborts on unmount and does not use a response from the disposed form', async () => {
    const request = pending<Response>();
    mocks.fetch.mockReturnValueOnce(request.promise);
    const view = render(entry());
    fill();
    submit();
    const signal = mocks.fetch.mock.calls[0][1].signal as AbortSignal;
    view.unmount();
    expect(signal.aborted).toBe(true);
    await resolve(request, started());
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it.each(['capability', 'destination'])(
    'cancels the old request when %s changes',
    async (change) => {
      const request = pending<Response>();
      mocks.fetch.mockReturnValueOnce(request.promise);
      const view = render(entry());
      fill();
      submit();
      const signal = mocks.fetch.mock.calls[0][1].signal as AbortSignal;
      view.rerender(
        change === 'capability'
          ? entry({ capability: { ...capability, available: false } })
          : entry({ returnUrl: '/classroom/account' }),
      );
      expect(signal.aborted).toBe(true);
      await resolve(request, started());
      expect(mocks.fetch).toHaveBeenCalledOnce();
      expect(mocks.replace).not.toHaveBeenCalled();
    },
  );

  it('times out without retrying or trusting late responses even if transport ignores abort', async () => {
    vi.useFakeTimers();
    const request = pending<Response>();
    mocks.fetch.mockReturnValueOnce(request.promise);
    render(entry());
    fill();
    submit();
    await act(async () => {
      vi.advanceTimersByTime(74_999);
    });
    // The server allows start 55 s after admission; the browser must not give up first.
    expect((mocks.fetch.mock.calls[0][1].signal as AbortSignal).aborted).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect((mocks.fetch.mock.calls[0][1].signal as AbortSignal).aborted).toBe(true);
    expect(screen.getByRole('alert')).toHaveProperty('textContent', unknownWith('S-TIMEOUT'));
    expect(screen.queryByRole('form')).toBeNull();
    await resolve(request, started());
    expect(mocks.fetch).toHaveBeenCalledOnce();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it('gives completion its own wait after a slow start', async () => {
    vi.useFakeTimers();
    const start = pending<Response>();
    const complete = pending<Response>();
    mocks.fetch.mockReturnValueOnce(start.promise).mockReturnValueOnce(complete.promise);
    render(entry());
    fill();
    submit();
    await act(async () => {
      vi.advanceTimersByTime(70_000);
    });
    await resolve(start, started());
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    await act(async () => {
      vi.advanceTimersByTime(24_999);
    });
    expect((mocks.fetch.mock.calls[1][1].signal as AbortSignal).aborted).toBe(false);
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => {
      vi.advanceTimersByTime(1);
    });
    expect((mocks.fetch.mock.calls[1][1].signal as AbortSignal).aborted).toBe(true);
    expect(screen.getByRole('alert')).toHaveProperty('textContent', unknownWith('C-TIMEOUT'));
    await resolve(complete, completed());
    expect(mocks.replace).not.toHaveBeenCalled();
  });
});

describe('origin-wide campus login coordination', () => {
  it.each(['sign-in', 'link-existing'])(
    'allows only one of two mounted entries to submit %s',
    async (mode) => {
      if (mode === 'link-existing') signedIn();
      const start = pending<Response>();
      mocks.fetch.mockReturnValueOnce(start.promise).mockResolvedValueOnce(response(completed()));
      render(
        <>
          {entry()}
          {entry()}
        </>,
      );
      const [first, second] = screen.getAllByRole('form');
      fillForm(first);
      fillForm(second);
      act(() => {
        fireEvent.submit(first);
        fireEvent.submit(second);
      });
      expect(await screen.findByText(anotherWindow)).toBeTruthy();
      expect(mocks.fetch).toHaveBeenCalledOnce();
      expect(mocks.requestLock).toHaveBeenCalledTimes(2);
      expect(lockState.held).toBe(true);
      expect((within(second).getByLabelText('密碼') as HTMLInputElement).value).toBe('');
      expect((within(second).getByRole('checkbox', { name: /我確認這是自己的 TronClass 帳號/ }) as HTMLInputElement).checked).toBe(false);
      mocks.replace.mockImplementation(() => {
        expect(lockState.held).toBe(true);
      });
      await resolve(start, mode === 'sign-in' ? started() : { linked: true, ...completed() });
      await waitFor(() => expect(lockState.held).toBe(false));
      expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(destination);
      expect(mocks.fetch).toHaveBeenCalledTimes(mode === 'sign-in' ? 2 : 1);
      // The losing entry never queues a later write after the first one finishes.
      expect(screen.getByText(anotherWindow)).toBeTruthy();
    },
  );

  it('holds the lock until the complete response body is consumed and navigation has been called', async () => {
    const completeBody = pending<Record<string, unknown>>();
    mocks.fetch.mockResolvedValueOnce(response(started())).mockResolvedValueOnce({
      ok: true,
      headers: new Headers({ 'Content-Type': 'application/json' }),
      json: () => completeBody.promise,
    });
    const first = render(entry());
    fillForm(within(first.container).getByRole('form'));
    fireEvent.submit(within(first.container).getByRole('form'));
    await waitFor(() => expect(mocks.fetch).toHaveBeenCalledTimes(2));
    expect(lockState.held).toBe(true);
    const second = render(entry());
    fillForm(within(second.container).getByRole('form'));
    fireEvent.submit(within(second.container).getByRole('form'));
    expect(await within(second.container).findByRole('alert')).toHaveProperty(
      'textContent',
      anotherWindow,
    );
    expect(mocks.fetch).toHaveBeenCalledTimes(2);
    expect(mocks.replace).not.toHaveBeenCalled();
    mocks.replace.mockImplementation(() => {
      expect(lockState.held).toBe(true);
    });
    await act(async () => {
      completeBody.resolve(completed());
    });
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(destination);
    expect(lockState.held).toBe(false);
  });

  it.each(['cancel', 'unmount'])(
    'keeps the lock after %s until an abort-ignoring transport settles',
    async (ending) => {
      const start = pending<Response>();
      mocks.fetch.mockReturnValueOnce(start.promise);
      const first = render(entry());
      fillForm(within(first.container).getByRole('form'));
      fireEvent.submit(within(first.container).getByRole('form'));
      const signal = mocks.fetch.mock.calls[0][1].signal as AbortSignal;
      if (ending === 'unmount') first.unmount();
      else fireEvent.click(within(first.container).getByRole('button', { name: '取消等待' }));
      expect(signal.aborted).toBe(true);
      expect(lockState.held).toBe(true);
      const second = render(entry());
      fillForm(within(second.container).getByRole('form'));
      fireEvent.submit(within(second.container).getByRole('form'));
      expect(await within(second.container).findByRole('alert')).toHaveProperty(
        'textContent',
        anotherWindow,
      );
      expect(mocks.fetch).toHaveBeenCalledOnce();
      await resolve(start, started());
      expect(lockState.held).toBe(false);
      expect(mocks.fetch).toHaveBeenCalledOnce();
      expect(mocks.replace).not.toHaveBeenCalled();
    },
  );

  it('does not send credentials or read storage after a cancelled delayed lock grant', async () => {
    const grant = pending<Lock>();
    mocks.requestLock.mockImplementation(async (_name, _options, callback) =>
      callback(await grant.promise),
    );
    const readStorage = vi.spyOn(Storage.prototype, 'getItem');
    render(entry());
    fill();
    submit();
    expect(mocks.fetch).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '取消等待' }));
    await act(async () => {
      grant.resolve({ name: loginLock, mode: 'exclusive' });
    });
    expect(readStorage).not.toHaveBeenCalled();
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it.each(['missing', 'rejected'])('fails closed when Web Locks is %s', async (failure) => {
    if (failure === 'missing')
      Object.defineProperty(navigator, 'locks', { configurable: true, value: undefined });
    else
      mocks.requestLock.mockRejectedValue(
        new DOMException('private-policy-details', 'SecurityError'),
      );
    const readStorage = vi.spyOn(Storage.prototype, 'getItem');
    render(entry());
    fill();
    const password = screen.getByLabelText('密碼') as HTMLInputElement;
    submit();
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', browserRequired);
    expect(password.value).toBe('');
    expect(screen.queryByRole('form')).toBeNull();
    expect(screen.queryByText('private-policy-details')).toBeNull();
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(readStorage).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: '其他登入方式' })).toBeTruthy();
  });

  it.each(['read', 'write', 'ignored-write'])(
    'fails closed when browser storage cannot %s',
    async (failure) => {
      if (failure === 'read')
        vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
          throw new Error('private-storage-policy');
        });
      if (failure === 'write')
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
          throw new Error('private-quota');
        });
      if (failure === 'ignored-write')
        vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {});
      render(entry());
      fill();
      submit();
      expect(await screen.findByRole('alert')).toHaveProperty('textContent', browserRequired);
      expect(mocks.fetch).not.toHaveBeenCalled();
      expect(mocks.replace).not.toHaveBeenCalled();
      expect(lockState.held).toBe(false);
      expect(screen.queryByRole('form')).toBeNull();
    },
  );

  it('creates only a random coordination value inside the lock, without storing credentials', () => {
    const getItem = Storage.prototype.getItem;
    const setItem = Storage.prototype.setItem;
    const random = vi.spyOn(crypto, 'getRandomValues');
    const reads = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (
      this: Storage,
      key,
    ) {
      expect(key).toBe(browserFlowKey);
      expect(lockState.held).toBe(true);
      return getItem.call(this, key);
    });
    const writes = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (
      this: Storage,
      key,
      value,
    ) {
      expect(lockState.held).toBe(true);
      expect(key).toBe(browserFlowKey);
      expect(value).toMatch(/^[A-Za-z0-9_-]{43}$/);
      setItem.call(this, key, value);
    });
    mocks.fetch.mockReturnValueOnce(pending<Response>().promise);
    render(entry());
    fill();
    submit();
    const sent = JSON.parse(mocks.fetch.mock.calls[0][1].body);
    expect(sent.browserFlow).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(random).toHaveBeenCalledExactlyOnceWith(expect.any(Uint8Array));
    expect(random.mock.calls[0][0]).toHaveLength(32);
    expect(reads).toHaveBeenCalledTimes(2);
    expect(writes).toHaveBeenCalledExactlyOnceWith(browserFlowKey, sent.browserFlow);
    expect(writes.mock.calls[0][1]).not.toContain(syntheticPassword);
    expect(writes.mock.calls[0][1]).not.toContain('synthetic.user');
  });

  it('reuses a valid coordination value for explicit linking without generating another identity', () => {
    signedIn();
    const flow = 'f'.repeat(43);
    localStorage.setItem(browserFlowKey, flow);
    const random = vi.spyOn(crypto, 'getRandomValues');
    const getItem = Storage.prototype.getItem;
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(function (this: Storage, key) {
      expect(lockState.held).toBe(true);
      return getItem.call(this, key);
    });
    mocks.fetch.mockReturnValueOnce(pending<Response>().promise);
    render(entry());
    fill();
    submit();
    expect(JSON.parse(mocks.fetch.mock.calls[0][1].body)).toMatchObject({
      mode: 'link-existing',
      browserFlow: flow,
    });
    expect(mocks.fetch.mock.calls[0][1].headers['X-Campus-Session']).toBe(contextA);
    expect(random).not.toHaveBeenCalled();
  });

  it('replaces a malformed stored coordination value with cryptographic randomness before sending', () => {
    localStorage.setItem(browserFlowKey, 'not-a-flow-token');
    const random = vi.spyOn(crypto, 'getRandomValues');
    mocks.fetch.mockReturnValueOnce(pending<Response>().promise);
    render(entry());
    fill();
    submit();
    const sent = JSON.parse(mocks.fetch.mock.calls[0][1].body);
    expect(sent.browserFlow).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(sent.browserFlow).toBe(localStorage.getItem(browserFlowKey));
    expect(random).toHaveBeenCalledOnce();
  });

  it('does not fall back to a predictable token when cryptographic randomness is unavailable', async () => {
    vi.spyOn(crypto, 'getRandomValues').mockImplementation(() => {
      throw new Error('private-rng-error');
    });
    render(entry());
    fill();
    submit();
    expect(await screen.findByRole('alert')).toHaveProperty('textContent', browserRequired);
    expect(mocks.fetch).not.toHaveBeenCalled();
    expect(localStorage.length).toBe(0);
  });
});

it('asks the user to recover their existing account if it expired on the way to adding TronClass', () => {
  render(entry({ linkExistingOnly: true }));
  expect(screen.getByRole('status').textContent).toContain('請先登入原本的 nuni 帳號');
  expect(screen.queryByRole('form')).toBeNull();
  expect(mocks.fetch).not.toHaveBeenCalled();
});

describe('fresh original-account login before linking TronClass', () => {
  async function requireOriginalLogin(props: Partial<Parameters<typeof CampusAccountEntry>[0]> = {}) {
    signedIn();
    mocks.fetch.mockResolvedValueOnce(response({ error: 'CAMPUS_LOGIN_REAUTH_REQUIRED' }, 401));
    const view = render(entry({ linkExistingOnly: true, ...props }));
    fill();
    submit();
    await screen.findByRole('button', { name: '重新登入原帳號' });
    return view;
  }

  it('requires an explicit action to log out the original nuni account instead of refreshing the old session', async () => {
    await requireOriginalLogin();
    expect(screen.getByRole('alert').textContent).toContain('重新登入原本的 nuni 帳號');
    expect(screen.queryByRole('form')).toBeNull();
    expect(screen.queryByRole('button', { name: '重新確認帳號' })).toBeNull();
    expect(mocks.logout).not.toHaveBeenCalled();
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it.each(['link-existing', 'sign-in'] as const)(
    'shows the permanent operator restriction without a logout or refresh loop (%s)',
    async (mode) => {
      if (mode === 'link-existing') signedIn();
      else mocks.fetch.mockResolvedValueOnce(response(started()));
      mocks.fetch.mockResolvedValueOnce(response({ error: 'CAMPUS_LOGIN_REAUTH_REQUIRED' }, 403));
      render(entry());
      fill();
      submit();
      expect((await screen.findByRole('alert')).textContent).toContain('平台管理帳號無法使用 TronClass 登入或連結');
      expect(screen.queryByRole('form')).toBeNull();
      expect(screen.queryByRole('button', { name: '重新登入原帳號' })).toBeNull();
      expect(screen.queryByRole('button', { name: '重新確認帳號' })).toBeNull();
      expect(mocks.logout).not.toHaveBeenCalled();
      expect(mocks.refresh).not.toHaveBeenCalled();
      expect(mocks.replace).not.toHaveBeenCalled();
      expect(mocks.fetch).toHaveBeenCalledTimes(mode === 'link-existing' ? 1 : 2);
    },
  );

  it.each([
    ['CAMPUS_LOGIN_REAUTH_REQUIRED', 500],
    ['SESSION_CHANGED', 401],
  ])('requires both the freshness code and HTTP 401 before offering logout (%s / %s)', async (code, status) => {
    signedIn();
    mocks.fetch.mockResolvedValueOnce(response({ error: code }, Number(status)));
    render(entry());
    fill();
    submit();
    await screen.findByRole('alert');
    expect(screen.queryByRole('button', { name: '重新登入原帳號' })).toBeNull();
    expect(screen.getByRole('button', { name: '重新確認帳號' })).toBeTruthy();
    expect(mocks.logout).not.toHaveBeenCalled();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it.each(['promise-first', 'session-first'] as const)(
    'opens original-account login only after both logout and a cleared session settle (%s)',
    async (order) => {
      const logout = pending<void>();
      mocks.logout.mockReturnValueOnce(logout.promise);
      const view = await requireOriginalLogin();
      fireEvent.click(screen.getByRole('button', { name: '重新登入原帳號' }));
      expect(mocks.logout).toHaveBeenCalledTimes(1);
      expect(mocks.replace).not.toHaveBeenCalled();
      expect(screen.queryByRole('link', { name: '其他登入方式' })).toBeNull();

      mocks.auth.session = null;
      mocks.auth.loading = true;
      mocks.auth.pendingLogout = true;
      view.rerender(entry({ linkExistingOnly: true }));
      if (order === 'promise-first') await act(async () => logout.resolve());
      expect(mocks.replace).not.toHaveBeenCalled();

      mocks.auth.loading = false;
      mocks.auth.pendingLogout = false;
      view.rerender(entry({ linkExistingOnly: true }));
      if (order === 'session-first') {
        expect(mocks.replace).not.toHaveBeenCalled();
        await act(async () => logout.resolve());
      }
      await waitFor(() => expect(mocks.replace).toHaveBeenCalledTimes(1));
      expect(mocks.replace).toHaveBeenCalledWith(
        `/classroom/login?${new URLSearchParams({ issue: 'expired', returnUrl: destination })}`,
      );
      expect(mocks.fetch).toHaveBeenCalledTimes(1);
    },
  );

  it.each([
    ['/tronclass?campus=pu&tab=homework&homeworkId=42#from-student-card', '/tronclass?campus=pu&tab=homework&homeworkId=42#from-student-card'],
    ['/classroom/school/18?campus=pu&tab=homework&homework=42#submission', '/classroom/school/18?campus=pu&tab=homework&homework=42#submission'],
    ['https://untrusted.example/next', '/classroom'],
    ['/grades?tab=semester', '/classroom'],
  ])('preserves only a safe original task through the Google login entry (%s)', async (returnUrl, expected) => {
    const props = { linkExistingOnly: true, returnUrl };
    const view = await requireOriginalLogin(props);
    mocks.logout.mockImplementationOnce(async () => {
      mocks.auth.session = null;
    });
    fireEvent.click(screen.getByRole('button', { name: '重新登入原帳號' }));
    view.rerender(entry(props));
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledTimes(1));
    const target = new URL(mocks.replace.mock.calls[0][0], 'https://nuni.tw');
    expect(target.pathname).toBe('/classroom/login');
    expect(target.searchParams.get('returnUrl')).toBe(expected);
    expect(target.searchParams.get('issue')).toBe('expired');
  });

  it('keeps the selected school task instead of the fallback task during reauthentication', async () => {
    const selectedReturn = '/classroom/school/18?campus=pu&tab=homework&homework=42#submission';
    const props = {
      linkExistingOnly: true,
      capability: { ...capability, schools: [{ schoolId: 'pu', name: '靜宜大學', returnUrl: selectedReturn }] },
    };
    const view = await requireOriginalLogin(props);
    mocks.logout.mockImplementationOnce(async () => { mocks.auth.session = null; });
    fireEvent.click(screen.getByRole('button', { name: '重新登入原帳號' }));
    view.rerender(entry(props));
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledTimes(1));
    expect(new URL(mocks.replace.mock.calls[0][0], 'https://nuni.tw').searchParams.get('returnUrl')).toBe(selectedReturn);
  });

  it.each(['pendingLogout', 'error'] as const)(
    'retains a failed logout recovery and never redirects merely because %s later clears',
    async (failure) => {
      const logout = pending<void>();
      mocks.logout.mockReturnValueOnce(logout.promise);
      const view = await requireOriginalLogin();
      fireEvent.click(screen.getByRole('button', { name: '重新登入原帳號' }));
      mocks.auth.session = null;
      if (failure === 'pendingLogout') mocks.auth.pendingLogout = true;
      mocks.auth.error = 'private-session-failure';
      view.rerender(entry({ linkExistingOnly: true }));
      await act(async () => logout.resolve());
      expect(screen.getByRole('alert').textContent).not.toContain('private-session-failure');
      expect(mocks.replace).not.toHaveBeenCalled();
      expect(screen.queryByRole('link', { name: '其他登入方式' })).toBeNull();

      mocks.auth.pendingLogout = false;
      mocks.auth.error = '';
      view.rerender(entry({ linkExistingOnly: true }));
      expect(screen.getByRole('alert')).toBeTruthy();
      expect(mocks.replace).not.toHaveBeenCalled();
    },
  );

  it('allows an explicit retry after the controller reports an incomplete logout', async () => {
    const view = await requireOriginalLogin();
    mocks.logout.mockImplementationOnce(async () => {
      mocks.auth.session = null;
      mocks.auth.pendingLogout = true;
      mocks.auth.error = '登出尚未完成';
    });
    fireEvent.click(screen.getByRole('button', { name: '重新登入原帳號' }));
    view.rerender(entry({ linkExistingOnly: true }));
    const retry = await screen.findByRole('button', { name: '重試登出' });
    await waitFor(() => expect(retry).not.toHaveProperty('disabled', true));
    expect(mocks.replace).not.toHaveBeenCalled();

    mocks.logout.mockImplementationOnce(async () => {
      mocks.auth.pendingLogout = false;
      mocks.auth.error = '';
    });
    fireEvent.click(retry);
    view.rerender(entry({ linkExistingOnly: true }));
    await waitFor(() => expect(mocks.replace).toHaveBeenCalledTimes(1));
    expect(mocks.logout).toHaveBeenCalledTimes(2);
  });

  it('does not treat a rejected logout promise as permission to start another login', async () => {
    const view = await requireOriginalLogin();
    mocks.logout.mockImplementationOnce(async () => {
      mocks.auth.session = null;
      throw new Error('private-logout-failure');
    });
    fireEvent.click(screen.getByRole('button', { name: '重新登入原帳號' }));
    view.rerender(entry({ linkExistingOnly: true }));
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(document.body.textContent).not.toContain('private-logout-failure');
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it.each(['account', 'context', 'destination', 'capability', 'unmount'] as const)(
    'ignores an old logout completion after %s changes',
    async (change) => {
      const logout = pending<void>();
      mocks.logout.mockReturnValueOnce(logout.promise);
      const view = await requireOriginalLogin();
      fireEvent.click(screen.getByRole('button', { name: '重新登入原帳號' }));
      let props: Partial<Parameters<typeof CampusAccountEntry>[0]> = { linkExistingOnly: true };
      if (change === 'account') signedIn(accountB, contextB);
      if (change === 'context') signedIn(accountA, contextB);
      if (change === 'destination') props = { ...props, returnUrl: '/classroom' };
      if (change === 'capability') props = { ...props, capability: { ...capability, available: false } };
      if (change === 'unmount') view.unmount();
      else view.rerender(entry(props));

      mocks.auth.session = null;
      if (change !== 'unmount') view.rerender(entry(props));
      await act(async () => logout.resolve());
      expect(mocks.replace).not.toHaveBeenCalled();
    },
  );
});
