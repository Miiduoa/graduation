import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { NuniSignIn } from './NuniSignIn';

const mocks = vi.hoisted(() => ({
  session: null as null | { platformAccountId: string },
  loading: false,
  pendingLogout: false,
  error: '',
  refresh: vi.fn(),
  logout: vi.fn(),
  request: vi.fn(),
}));
vi.mock('@/features/nuni/Session', () => ({
  useNuniSession: () => mocks,
  browserRequest: mocks.request,
}));
beforeEach(() => {
  vi.clearAllMocks();
  mocks.session = null;
  mocks.loading = false;
  mocks.pendingLogout = false;
  mocks.error = '';
  mocks.request.mockResolvedValue({ google: true });
});
it('keeps the requested task through the native OAuth form', async () => {
  render(<NuniSignIn returnUrl="/social?campus=pu" />);
  expect(screen.getByRole('heading', { name: '登入 nuni 帳號' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '用 Google 帳號登入' })).toBeNull();
  const button = await screen.findByRole('button', { name: '使用 Google 帳號繼續' });
  expect(button.closest('form')?.getAttribute('action')).toBe(
    '/auth/platform/start?returnUrl=%2Fsocial%3Fcampus%3Dpu',
  );
});
it.each([
  ['consent', '登入前確認尚未完成。', '請閱讀政策'],
  ['cancelled', '這次 Google 登入已取消。', '如果仍要登入'],
  ['expired', '這次登入已逾期或無法驗證。', '請重新完成下方確認'],
  ['unavailable', '登入服務目前無法完成要求。', '請稍後再試'],
  ['session_changed', '登入期間的帳號狀態已變更。', '請先確認目前的登入帳號'],
] as const)('explains %s without granting consent or discarding the original task', async (issue, title, recovery) => {
  render(<NuniSignIn returnUrl="/merchant/apply?campus=pu#details" issue={issue} />);
  const alert = screen.getByRole('alert');
  expect(alert.textContent).toContain(title);
  expect(alert.textContent).toContain(recovery);
  expect(within(alert).getByRole('link', { name: '先瀏覽公開資訊' }).getAttribute('href')).toBe('/search');
  const button = await screen.findByRole('button', { name: '使用 Google 帳號繼續' });
  expect(new URL(button.closest('form')!.action).searchParams.get('returnUrl')).toBe(
    '/merchant/apply?campus=pu#details',
  );
  expect((screen.getByRole('checkbox', { name: /我已閱讀/ }) as HTMLInputElement).checked).toBe(false);
  expect((screen.getByRole('checkbox', { name: '我已滿 18 歲。' }) as HTMLInputElement).checked).toBe(false);
  expect(fireEvent.submit(button.closest('form')!)).toBe(false);
});
it('guides a changed session to continue with the account that remains signed in', () => {
  mocks.session = { platformAccountId: 'current-account' };
  render(<NuniSignIn returnUrl="/merchant/workspace" issue="session_changed" />);
  expect(screen.getByRole('alert').textContent).toContain('你可以直接選擇「繼續使用」');
  expect(screen.getByRole('link', { name: '繼續使用' }).getAttribute('href')).toBe('/merchant/workspace');
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(mocks.request).not.toHaveBeenCalled();
  expect(mocks.logout).not.toHaveBeenCalled();
});
it('recognizes an authenticated nuni account without guessing its provider or creating school-login loops', () => {
  mocks.session = { platformAccountId: 'a' };
  render(<NuniSignIn returnUrl="/grades?tab=semester" />);
  expect(screen.getByRole('heading', { name: '你的 nuni 帳號' })).toBeTruthy();
  expect(screen.getByText('你已登入 nuni 帳號。')).toBeTruthy();
  expect(screen.queryByText('你已登入 Google 帳號。')).toBeNull();
  expect(screen.queryByText(/第一次使用？透過 Google 繼續即可建立帳號/)).toBeNull();
  expect(screen.getByRole('link', { name: '繼續使用' }).getAttribute('href')).toBe('/classroom');
  expect(mocks.request).not.toHaveBeenCalled();
});
it.each([
  '/profile/work?schoolId=pu&campus=pu',
  '/profile/saved?campus=pu#materials',
  '/me/workspaces?campus=pu',
  '/school/admin/members?tenantId=school-one',
  '/school/admin/review?tenantId=school-one',
  '/school/admin/records?tenantId=school-two',
  '/school/admin/settings?tenantId=school-two',
  '/timetable?schoolId=pu#today',
  '/calendar?campus=ntu#week',
  '/import?campus=nthu',
  '/dormitory?schoolId=ntu',
  '/food?tenant=pu&order=order-1',
  '/shops?campus=nthu',
  '/map?schoolId=pu&focus=library#directions',
  '/lost-found?schoolId=pu',
  '/lost-found/platform?schoolId=nthu&mine=1',
  '/lost-found/platform/post?schoolId=pu',
  '/lost-found/platform/plf_11111111-1111-4111-8111-111111111111?schoolId=pu#contact',
  '/grades',
  '/classroom/material-bookmarks',
])('keeps the Google task %s for both a new and an existing account', async (destination) => {
  const view = render(<NuniSignIn returnUrl={destination} />);
  const button = await screen.findByRole('button', { name: '使用 Google 帳號繼續' });
  const action = new URL(button.closest('form')!.action);
  expect(action.searchParams.get('returnUrl')).toBe(destination);
  mocks.session = { platformAccountId: 'a' };
  view.rerender(<NuniSignIn returnUrl={destination} />);
  expect(screen.getByRole('link', { name: '繼續使用' }).getAttribute('href')).toBe(destination);
});
it.each(['members', 'review', 'records', 'settings'])(
  'keeps school-admin %s on its assigned Google account even when TronClass is available', async (page) => {
    const destination = `/school/admin/${page}?tenantId=school-one`;
    render(<NuniSignIn returnUrl={destination} campusLoginAvailable />);
    const button = await screen.findByRole('button', { name: '使用 Google 帳號繼續' });
    expect(new URL(button.closest('form')!.action).searchParams.get('returnUrl')).toBe(destination);
    expect(screen.queryByRole('link', { name: '使用 TronClass 登入 nuni' })).toBeNull();
  },
);
it('keeps the campus when Next normalizes the existing-account shops link', () => {
  mocks.session = { platformAccountId: 'a' };
  render(<NuniSignIn returnUrl="/shops/?campus=all" />);
  expect(screen.getByRole('link', { name: '繼續使用' }).getAttribute('href')).toBe('/shops?campus=all');
});
it('explains that Google map favorites stay on this device', async () => {
  render(<NuniSignIn returnUrl="/map?schoolId=pu&focus=library#directions" />);
  expect(screen.getByText('登入後回到地圖，在此裝置收藏常用地點。')).toBeTruthy();
  const button = await screen.findByRole('button', { name: '使用 Google 帳號繼續' });
  expect(new URL(button.closest('form')!.action).searchParams.get('returnUrl')).toBe(
    '/map?schoolId=pu&focus=library#directions',
  );
});
it('explains Google lost-found access and preserves the intended publication', async () => {
  const destination = '/lost-found/platform/post?schoolId=pu';
  render(<NuniSignIn returnUrl={destination} />);
  expect(screen.getByText('登入後查看、刊登與管理失物招領，不需要先綁定 TronClass。')).toBeTruthy();
  const button = await screen.findByRole('button', { name: '使用 Google 帳號繼續' });
  expect(new URL(button.closest('form')!.action).searchParams.get('returnUrl')).toBe(destination);
});
it.each(['/lost-found?source=school&schoolId=pu', '/lost-found/post', '/lost-found/legacy-item?schoolId=pu'])(
  'does not promise Google access to the retained school data at %s', async (destination) => {
    render(<NuniSignIn returnUrl={destination} />);
    expect(screen.queryByText('登入後查看、刊登與管理失物招領，不需要先綁定 TronClass。')).toBeNull();
    const button = await screen.findByRole('button', { name: '使用 Google 帳號繼續' });
    expect(new URL(button.closest('form')!.action).searchParams.get('returnUrl')).toBe('/classroom');
  },
);
it('returns a new Google session to course feedback with its campus and section intact', async () => {
  const destination = '/grades?schoolId=tw-pu&tab=feedback#recent';
  render(<NuniSignIn returnUrl={destination} />);
  expect(screen.getByText('登入後查看各門課目前的成績、等待公布與老師回饋。')).toBeTruthy();
  const button = await screen.findByRole('button', { name: '使用 Google 帳號繼續' });
  const action = new URL(button.closest('form')!.action);
  expect(action.pathname).toBe('/auth/platform/start');
  expect(action.searchParams.get('returnUrl')).toBe(destination);
});
it('lets an existing Google session continue directly to course feedback', () => {
  mocks.session = { platformAccountId: 'a' };
  render(<NuniSignIn returnUrl="/grades?tab=feedback" />);
  expect(screen.getByRole('link', { name: '繼續使用' }).getAttribute('href')).toBe(
    '/grades?tab=feedback',
  );
  expect(mocks.request).not.toHaveBeenCalled();
});
it('blocks a new login until pending logout is completed', () => {
  mocks.pendingLogout = true;
  render(<NuniSignIn />);
  fireEvent.click(screen.getByRole('button', { name: '重試登出' }));
  expect(mocks.logout).toHaveBeenCalledOnce();
  expect(mocks.request).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: '使用 Google 帳號繼續' })).toBeNull();
});
it('hides the prior account while its authority is being checked', () => {
  mocks.session = { platformAccountId: 'a' };
  const view = render(<NuniSignIn />);
  expect(screen.getByRole('link', { name: '繼續使用' })).toBeTruthy();
  mocks.loading = true;
  view.rerender(<NuniSignIn />);
  expect(screen.queryByRole('link', { name: '繼續使用' })).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('正在確認帳號…');
});
it('recovers from a failed availability check and ignores an old request', async () => {
  let finish!: (v: unknown) => void;
  mocks.request.mockRejectedValueOnce(new Error('offline'));
  const view = render(<NuniSignIn />);
  // A failed check is an error, never reported as Google being unavailable.
  expect((await screen.findByRole('alert')).getAttribute('data-kind')).toBe('error');
  expect(screen.getByRole('heading', { name: '暫時無法確認登入服務' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '目前無法使用 Google 登入' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }));
  await screen.findByRole('button', { name: '使用 Google 帳號繼續' });
  view.unmount();
  mocks.request.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const other = render(<NuniSignIn />);
  mocks.pendingLogout = true;
  other.rerender(<NuniSignIn />);
  await act(async () => finish({ google: true }));
  expect(screen.queryByRole('button', { name: '使用 Google 帳號繼續' })).toBeNull();
});

it('shows the Google button only when the backend says Google is available', async () => {
  mocks.request.mockResolvedValue({ google: false, studentId: true });
  render(<NuniSignIn />);
  const title = await screen.findByRole('heading', { name: '目前無法使用 Google 登入' });
  expect(title.closest('[data-kind]')?.getAttribute('data-kind')).toBe('unavailable');
  expect(screen.getByText('請稍後再試，或先瀏覽不需登入的校園資訊。')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '使用 Google 帳號繼續' })).toBeNull();
});
it('keeps the scope note beside the button and the rest in one disclosure', async () => {
  const view = render(<NuniSignIn />);
  await screen.findByRole('button', { name: '使用 Google 帳號繼續' });
  expect(screen.getByText('Google 登入不會取得校籍或管理權限。')).toBeTruthy();
  const disclosure = screen.getByText('登入會分享什麼？').closest('details')!;
  expect(disclosure.open).toBe(false);
  expect(disclosure.textContent).toContain('Google 會提供你的名稱、電子郵件與大頭貼');
  expect(disclosure.querySelector('a[href="/privacy"]')).toBeTruthy();
  view.rerender(<NuniSignIn showFacts={false} />);
  expect(screen.queryByText('登入會分享什麼？')).toBeNull();
  expect(screen.getByText('Google 登入不會取得校籍或管理權限。')).toBeTruthy();
});
it('shows checking, unavailable and error as distinct states', async () => {
  let finish!: (v: unknown) => void;
  mocks.request.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(<NuniSignIn />);
  expect(screen.getByRole('status').textContent).toBe('正在確認登入服務…');
  await act(async () => finish({ google: false }));
  expect(screen.getByRole('heading', { name: '目前無法使用 Google 登入' })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  mocks.error = '無法確認登入狀態，請重新連線後再試。';
  view.rerender(<NuniSignIn />);
  expect(screen.getByRole('alert').getAttribute('data-kind')).toBe('error');
  expect(screen.getByRole('heading', { name: '暫時無法確認帳號' })).toBeTruthy();
});
it('does not recheck availability while another credential flow is running', async () => {
  mocks.request.mockResolvedValue({ google: false });
  const view = render(<NuniSignIn disabled />);
  const recheck = await screen.findByRole('button', { name: '重新確認' });
  // Disabled for assistive technology too, not just ignored.
  expect(recheck.matches(':disabled')).toBe(true);
  fireEvent.click(recheck);
  expect(mocks.request).toHaveBeenCalledOnce();
  view.rerender(<NuniSignIn />);
  expect(recheck.matches(':disabled')).toBe(false);
  fireEvent.click(recheck);
  expect(mocks.request.mock.calls.filter((args) => args.length === 1)).toHaveLength(2);
});
it('uses one Google flow for a first account and a returning account', async () => {
  render(<NuniSignIn />);
  expect(screen.getByText(/透過 Google 繼續即可建立帳號/)).toBeTruthy();
  expect(await screen.findByRole('button', { name: '使用 Google 帳號繼續' })).toBeTruthy();
  expect(screen.queryByLabelText('密碼')).toBeNull();
  expect(screen.queryByRole('button', { name: '註冊' })).toBeNull();
});
it('rechecks an unknown session before starting a different login', async () => {
  mocks.error = '無法確認登入狀態，請重新連線後再試。';
  const view = render(<NuniSignIn />);
  expect(screen.getByRole('alert').textContent).toContain(mocks.error);
  expect(mocks.request).not.toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: '使用 Google 帳號繼續' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新確認帳號' }));
  expect(mocks.refresh).toHaveBeenCalledOnce();
  mocks.error = '';
  mocks.loading = true;
  view.rerender(<NuniSignIn />);
  expect(screen.getByRole('status').textContent).toBe('正在確認帳號…');
  mocks.loading = false;
  view.rerender(<NuniSignIn />);
  expect(await screen.findByRole('button', { name: '使用 Google 帳號繼續' })).toBeTruthy();
});
it('switches accounts only after the prior logout has completed', async () => {
  mocks.session = { platformAccountId: 'a' };
  const view = render(<NuniSignIn returnUrl="/social?campus=pu" />);
  fireEvent.click(screen.getByRole('button', { name: '登出並切換帳號' }));
  expect(mocks.logout).toHaveBeenCalledOnce();
  mocks.session = null;
  mocks.pendingLogout = true;
  view.rerender(<NuniSignIn returnUrl="/social?campus=pu" />);
  expect(screen.queryByRole('button', { name: '使用 Google 帳號繼續' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重試登出' }));
  expect(mocks.logout).toHaveBeenCalledTimes(2);
  mocks.pendingLogout = false;
  view.rerender(<NuniSignIn returnUrl="/social?campus=pu" />);
  const button = await screen.findByRole('button', { name: '使用 Google 帳號繼續' });
  expect(button.closest('form')?.getAttribute('action')).toBe(
    '/auth/platform/start?returnUrl=%2Fsocial%3Fcampus%3Dpu',
  );
});

it('starts one OAuth transaction and enables retry after browser back', async () => {
  const onStart = vi.fn(() => true);
  render(<NuniSignIn returnUrl="/merchant" onStart={onStart} />);
  const button = await screen.findByRole('button', { name: '使用 Google 帳號繼續' });
  const form = button.closest('form')!;
  fireEvent.click(screen.getByRole('checkbox', { name: /我已閱讀/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: '我已滿 18 歲。' }));
  expect(fireEvent.submit(form)).toBe(true);
  expect(fireEvent.submit(form)).toBe(false);
  expect(onStart).toHaveBeenCalledOnce();
  expect(
    (screen.getByRole('button', { name: '正在前往 Google…' }) as HTMLButtonElement).disabled,
  ).toBe(true);
  fireEvent(window, new Event('pageshow'));
  expect(fireEvent.submit(form)).toBe(true);
  expect(onStart).toHaveBeenCalledTimes(2);
});
it('does not start OAuth while another credential flow owns the login form', async () => {
  const onStart = vi.fn(() => false);
  render(<NuniSignIn onStart={onStart} />);
  const button = await screen.findByRole('button', { name: '使用 Google 帳號繼續' });
  fireEvent.click(screen.getByRole('checkbox', { name: /我已閱讀/ }));
  fireEvent.click(screen.getByRole('checkbox', { name: '我已滿 18 歲。' }));
  expect(fireEvent.submit(button.closest('form')!)).toBe(false);
  expect(onStart).toHaveBeenCalledOnce();
  expect((button as HTMLButtonElement).disabled).toBe(false);
});

it('offers TronClass first on the ordinary classroom login and preserves the requested page', async () => {
  mocks.request.mockImplementation(async (...args) => args[4]?.scope === 'school'
    ? { studentId: false, campusAccountLogin: true } : { google: true });
  render(<NuniSignIn returnUrl="/classroom" />);
  const campus = await screen.findByRole('link', { name: '使用 TronClass 登入 nuni' });
  expect(campus.getAttribute('href')).toBe('/auth/platform/campus?returnUrl=%2Fclassroom');
  const google = await screen.findByRole('button', { name: '使用 Google 帳號繼續' });
  expect(campus.compareDocumentPosition(google) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('can open the student card through TronClass when Google is unavailable', async () => {
  mocks.request.mockRejectedValue(new Error('google unavailable'));
  render(<NuniSignIn returnUrl="/student-card?campus=pu" campusLoginAvailable />);
  const link = await screen.findByRole('link', { name: '使用 TronClass 登入 nuni' });
  expect(link.getAttribute('href')).toBe('/auth/platform/campus?returnUrl=%2Fstudent-card%3Fcampus%3Dpu&school=pu');
  expect(screen.queryByRole('alert')).toBeNull();
});

it('does not offer the PU login for an explicit other campus', async () => {
  mocks.request.mockResolvedValue({ google: true, studentId: true, campusAccountLogin: true });
  render(<NuniSignIn returnUrl="/timetable?schoolId=ntu" />);
  await screen.findByRole('button', { name: '使用 Google 帳號繼續' });
  expect(screen.queryByRole('link', { name: '使用 TronClass 登入 nuni' })).toBeNull();
  expect(mocks.request).toHaveBeenCalledOnce();
});

it('offers TronClass login for another campus once the server opens it there', async () => {
  mocks.request.mockImplementation(async (...args) => args[4]?.scope === 'school'
    ? { studentId: false, ...(args[4]?.schoolId === 'thu' ? { campusAccountLogin: true } : {}) }
    : { google: true });
  render(<NuniSignIn returnUrl="/timetable?schoolId=thu" />);
  const link = await screen.findByRole('link', { name: '使用 TronClass 登入 nuni' });
  expect(new URL(link.getAttribute('href')!, 'https://campus.local').searchParams.get('school')).toBe('thu');
});

it('does not start OAuth until both confirmations are chosen and preserves the native form payload', async () => {
  const onStart = vi.fn(() => true);
  render(<NuniSignIn onStart={onStart} />);
  const button = await screen.findByRole('button', { name: '使用 Google 帳號繼續' });
  const form = button.closest('form')!;
  const terms = screen.getByRole('checkbox', { name: /我已閱讀/ }) as HTMLInputElement;
  const adult = screen.getByRole('checkbox', { name: '我已滿 18 歲。' }) as HTMLInputElement;
  expect(terms.checked).toBe(false);
  expect(adult.checked).toBe(false);
  expect((button as HTMLButtonElement).disabled).toBe(true);
  expect(fireEvent.submit(form)).toBe(false);
  fireEvent.click(terms);
  expect((button as HTMLButtonElement).disabled).toBe(true);
  expect(fireEvent.submit(form)).toBe(false);
  expect(onStart).not.toHaveBeenCalled();
  fireEvent.click(adult);
  expect((button as HTMLButtonElement).disabled).toBe(false);
  fireEvent.click(terms);
  expect((button as HTMLButtonElement).disabled).toBe(true);
  expect(fireEvent.submit(form)).toBe(false);
  expect(onStart).not.toHaveBeenCalled();
  fireEvent.click(terms);
  expect((button as HTMLButtonElement).disabled).toBe(false);
  expect(fireEvent.submit(form)).toBe(true);
  expect(onStart).toHaveBeenCalledOnce();
  // Inputs must not become disabled during onSubmit: the browser serializes after this event.
  const payload = new FormData(form);
  expect(payload.get('termsAccepted')).toBe('yes');
  expect(payload.get('adultConfirmed')).toBe('yes');
  expect([...payload.keys()].sort()).toEqual(['adultConfirmed', 'policyVersion', 'termsAccepted']);
});

it('opens clearly labelled policies separately without changing the current confirmation choices', async () => {
  render(<NuniSignIn />);
  const form = (await screen.findByRole('button', { name: '使用 Google 帳號繼續' })).closest('form')!;
  const terms = within(form).getByRole('checkbox', { name: /我已閱讀/ }) as HTMLInputElement;
  const adult = within(form).getByRole('checkbox', { name: '我已滿 18 歲。' }) as HTMLInputElement;
  fireEvent.click(terms);
  for (const name of ['隱私權政策（另開分頁）', '服務條款（另開分頁）']) {
    const link = within(form).getByRole('link', { name });
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noopener noreferrer');
    fireEvent.click(link);
    expect(terms.checked).toBe(true);
    expect(adult.checked).toBe(false);
  }
  const payload = new FormData(form);
  expect(payload.get('termsAccepted')).toBe('yes');
  expect(payload.has('adultConfirmed')).toBe(false);
});
