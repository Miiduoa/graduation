import type { ReactNode } from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  createAccountDemoPermissions,
  createAccountDemoState,
  type AccountDemoSnapshot,
} from '@campus/shared/src/accountDemo';
import { StudentCardPage } from './StudentCardPage';

const state = vi.hoisted(() => ({
  user: { uid: 'alice', email: 'student@example.edu.tw', isAnonymous: false, getIdToken: vi.fn() },
  signedIn: true,
  schoolId: 'pu',
  profile: {
    displayName: '陳同學 S1234567',
    studentId: 'S1234567',
    department: '資訊管理學系',
    schoolId: 'pu',
    role: 'student',
    status: 'active',
    accountDeletionInProgress: false,
  },
  read: vi.fn(),
  qr: vi.fn(),
  platform: {
    session: null as { platformAccountId: string; context: string } | null,
    loading: false,
    pendingLogout: false,
    error: '',
  },
  demoRequest: vi.fn(),
  signIn: { studentId: true, loading: false, error: false, retry: vi.fn() },
  studentLoginEnabled: true,
  verified: null as { schoolId: string; scopeKey: string } | null,
}));
vi.mock('@campus/shared/src/tronClassSchoolSession', async importOriginal => ({
  ...await importOriginal<typeof import('@campus/shared/src/tronClassSchoolSession')>(),
  readVerifiedTronClassSchoolAccount: () => state.verified,
}));
vi.mock('@/lib/signInOptions', () => ({ useSignInOptions: () => state.signIn }));
vi.mock('@campus/shared/src/puEcampusDataPolicy', () => ({
  isPuEcampusDataFetchEnabled: () => state.studentLoginEnabled,
}));
vi.mock('@/features/nuni/Session', () => ({
  useOptionalNuniSession: () => state.platform,
  browserRequest: state.demoRequest,
}));
vi.mock('next/link', () => ({
  default: ({ children, href, ...props }: { children: ReactNode; href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: state.signedIn ? state.user : null, loading: false }),
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useSelectedSchool: () => ({
    selectedSchoolId: state.schoolId,
    selectedSchool: { id: state.schoolId, name: state.schoolId === 'pu' ? '靜宜大學' : '東海大學' },
    loading: false,
    catalogStatus: 'ready',
    requestedUnavailable: false,
  }),
}));
vi.mock('@/lib/firebase', () => ({
  getAuth: () => ({ currentUser: state.signedIn ? state.user : null }),
  getDb: () => ({}),
}));
vi.mock('firebase/firestore', () => ({
  doc: (...parts: unknown[]) => parts,
  getDocFromServer: state.read,
}));
vi.mock('qrcode', () => ({ default: { toDataURL: state.qr } }));

beforeEach(() => {
  vi.clearAllMocks();
  state.verified = null;
  state.signedIn = true;
  state.schoolId = 'pu';
  state.user.uid = 'alice';
  state.profile.schoolId = 'pu';
  state.profile.role = 'student';
  state.profile.status = 'active';
  state.profile.accountDeletionInProgress = false;
  state.signIn.studentId = true;
  state.signIn.loading = false;
  state.signIn.error = false;
  state.studentLoginEnabled = true;
  state.platform.session = null;
  state.platform.loading = false;
  state.platform.pendingLogout = false;
  state.platform.error = '';
  state.demoRequest.mockReset();
  state.user.getIdToken.mockResolvedValue('authenticated-token');
  state.read.mockResolvedValue({ exists: () => true, data: () => state.profile });
  state.qr.mockResolvedValue('data:image/png;base64,cXI=');
  vi.stubGlobal(
    'fetch',
    vi.fn().mockResolvedValue(
      Response.json({
        token: 'a'.repeat(32),
        studentId: 'S7654321',
        expiresAt: Date.now() + 60000,
      }),
    ),
  );
  vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  Object.defineProperty(HTMLDialogElement.prototype, 'showModal', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    },
  });
  Object.defineProperty(HTMLDialogElement.prototype, 'close', {
    configurable: true,
    value: function (this: HTMLDialogElement) {
      this.removeAttribute('open');
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function ready() {
  await screen.findByRole('button', { name: '取得驗證碼' });
}

it('keeps the profile number out of the card and only reveals it on request', async () => {
  render(<StudentCardPage />);
  await ready();
  const card = screen.getByRole('article', { name: '學生證個人資料' });
  expect(card.textContent).not.toContain('S1234567');
  expect(card.textContent).toContain('•••• 4567');
  expect(card.textContent).toContain('個人檔案');
  expect(fetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '出示學號' }));
  expect(within(screen.getByRole('dialog')).getByText('S1234567')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '收起學生證' }));
  expect(screen.queryByText('S1234567')).toBeNull();
});

it('uses a server number and an opaque fragment in the QR presentation', async () => {
  render(<StudentCardPage />);
  await ready();
  fireEvent.click(screen.getByRole('button', { name: '取得驗證碼' }));
  await screen.findByAltText('供現場核對學號的限時 QR Code');
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByText('S7654321')).toBeTruthy();
  expect(within(dialog).queryByText('S1234567')).toBeNull();
  expect(fetch).toHaveBeenCalledWith(
    '/api/student-card/present',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ schoolId: 'pu' }),
      headers: { Authorization: 'Bearer authenticated-token', 'Content-Type': 'application/json' },
      cache: 'no-store',
    }),
  );
  expect(state.qr).toHaveBeenCalledWith(
    window.location.origin + '/student-card/verify#' + 'a'.repeat(32),
    expect.objectContaining({ margin: 4, width: 512 }),
  );
});

it.each(['blur', 'pagehide'])('closes exposed data on %s', async (event) => {
  render(<StudentCardPage />);
  await ready();
  fireEvent.click(screen.getByRole('button', { name: '出示學號' }));
  act(() => window.dispatchEvent(new Event(event)));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('S1234567')).toBeNull();
});

it('ignores a delayed result after switching school', async () => {
  let finish!: (value: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const { rerender } = render(<StudentCardPage />);
  await ready();
  fireEvent.click(screen.getByRole('button', { name: '取得驗證碼' }));
  await waitFor(() => expect(fetch).toHaveBeenCalled());
  state.schoolId = 'thu';
  rerender(<StudentCardPage />);
  await act(async () =>
    finish(
      Response.json({
        token: 'b'.repeat(32),
        studentId: 'S7654321',
        expiresAt: Date.now() + 60000,
      }),
    ),
  );
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(state.qr).not.toHaveBeenCalled();
  expect(await screen.findByText('請切回帳號所屬學校')).toBeTruthy();
});

it('keeps unsupported identity out of a QR and provides the official destination', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(
    Response.json({ error: 'SCHOOL_SIGN_IN_REQUIRED' }, { status: 403 }),
  );
  render(<StudentCardPage />);
  await ready();
  fireEvent.click(screen.getByRole('button', { name: '取得驗證碼' }));
  expect(await screen.findByRole('alert')).toHaveProperty(
    'textContent',
    '目前未通過學校登入資料或成員資格核對。重新驗證時會再次確認使用資格。',
  );
  expect(state.qr).not.toHaveBeenCalled();
  expect(screen.getByRole('link', { name: '開啟校方服務（另開分頁）' }).getAttribute('href')).toContain(
    'dorac.pu.edu.tw',
  );
});

it.each([401, 403])('offers scoped school revalidation after HTTP %s without issuing a QR', async (status) => {
  state.schoolId = 'thu';
  state.profile.schoolId = 'thu';
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: status === 401 ? 'SIGN_IN_REQUIRED' : 'SCHOOL_SIGN_IN_REQUIRED' }, { status }));
  render(<StudentCardPage />);
  await ready();
  fireEvent.click(screen.getByRole('button', { name: '取得驗證碼' }));
  const dialog = screen.getByRole('dialog');
  const link = await within(dialog).findByRole('link', {
    name: status === 401 ? '重新登入 TronClass' : '重新驗證 TronClass 帳號',
  });
  const destination = new URL(link.getAttribute('href')!, 'https://campus.local');
  expect(destination.pathname).toBe('/login');
  expect(Object.fromEntries(destination.searchParams)).toEqual({
    reconnect: 'school', returnUrl: '/student-card?campus=thu', campus: 'thu',
  });
  expect(within(dialog).getByRole('link', { name: '查看帳號設定' }).getAttribute('href')).toContain('campus=thu');
  expect(within(dialog).getByRole('link', { name: '開啟校方學生證服務（另開分頁）' }).getAttribute('href')).toContain('page.line.me');
  expect(state.qr).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(1);
});

it.each(['auth/user-token-expired', 'auth/invalid-user-token', 'auth/requires-recent-login'])(
  'recovers an expired school session before requesting a card: %s', async (code) => {
    state.user.getIdToken.mockRejectedValueOnce(Object.assign(new Error('expired'), { code }));
    render(<StudentCardPage />);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: '取得驗證碼' }));
    expect(await screen.findByRole('link', { name: '重新登入 TronClass' })).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
    expect(state.qr).not.toHaveBeenCalled();
  },
);

it('does not offer sign-in as a way to reactivate a disabled Firebase account', async () => {
  state.user.getIdToken.mockRejectedValueOnce(Object.assign(new Error('disabled'), { code: 'auth/user-disabled' }));
  render(<StudentCardPage />);
  await ready();
  fireEvent.click(screen.getByRole('button', { name: '取得驗證碼' }));
  expect(await screen.findByRole('alert')).toHaveProperty('textContent', '這個帳號已停用，請到帳號設定確認使用狀態。');
  const dialog = screen.getByRole('dialog');
  expect(within(dialog).getByRole('link', { name: '查看帳號設定' })).toBeTruthy();
  expect(within(dialog).queryByRole('link', { name: /登入 TronClass|驗證 TronClass 帳號/ })).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  expect(state.qr).not.toHaveBeenCalled();
});

it.each(['disabled', 'suspended', 'inactive', 'deleted', 'deleting'])(
  'keeps the card unavailable for the known account state %s', async (status) => {
    state.profile.status = status;
    state.profile.accountDeletionInProgress = status === 'deleting';
    render(<StudentCardPage />);
    await screen.findByRole('heading', { name: '此帳號暫停學號核對' });
    expect(screen.queryByRole('article')).toBeNull();
    expect(screen.queryByRole('button', { name: '取得驗證碼' })).toBeNull();
    expect(screen.queryByRole('link', { name: /登入 TronClass|驗證 TronClass 帳號/ })).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  },
);

it.each(['closed', 'student-paused'])(
  'keeps the official destination inside the recovery dialog when school verification is %s', async (availability) => {
    state.signIn.studentId = availability !== 'closed';
    state.studentLoginEnabled = availability !== 'student-paused';
    vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: 'SCHOOL_SIGN_IN_REQUIRED' }, { status: 403 }));
    render(<StudentCardPage />);
    await ready();
    fireEvent.click(screen.getByRole('button', { name: '取得驗證碼' }));
    await screen.findByRole('alert');
    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText('目前未開放這間學校的學生帳號驗證，請使用校方學生證服務。')).toBeTruthy();
    expect(within(dialog).getByRole('link', { name: '開啟校方學生證服務（另開分頁）' })).toBeTruthy();
    expect(within(dialog).queryByRole('link', { name: /登入 TronClass|驗證 TronClass 帳號/ })).toBeNull();
  },
);

it('lets a failed availability lookup retry without treating the school service as closed', async () => {
  state.signIn.error = true;
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: 'SIGN_IN_REQUIRED' }, { status: 401 }));
  render(<StudentCardPage />);
  await ready();
  fireEvent.click(screen.getByRole('button', { name: '取得驗證碼' }));
  fireEvent.click(await screen.findByRole('button', { name: '重新確認驗證方式' }));
  expect(state.signIn.retry).toHaveBeenCalledOnce();
  expect(screen.queryByRole('link', { name: '重新登入 TronClass' })).toBeNull();
  expect(screen.queryByText('目前未開放這間學校的學生帳號驗證，請使用校方學生證服務。')).toBeNull();
});

it('waits for school availability before showing a recovery sign-in action', async () => {
  state.signIn.loading = true;
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: 'SIGN_IN_REQUIRED' }, { status: 401 }));
  render(<StudentCardPage />);
  await ready();
  fireEvent.click(screen.getByRole('button', { name: '取得驗證碼' }));
  expect(await screen.findByText('正在確認學校驗證方式…')).toBeTruthy();
  expect(screen.queryByRole('link', { name: '重新登入 TronClass' })).toBeNull();
});

it.each([429, 503])('keeps HTTP %s failures distinct from identity recovery', async (status) => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: 'TRY_LATER' }, { status }));
  render(<StudentCardPage />);
  await ready();
  fireEvent.click(screen.getByRole('button', { name: '取得驗證碼' }));
  await screen.findByRole('alert');
  expect(screen.queryByRole('link', { name: /重新登入 TronClass|重新驗證 TronClass 帳號/ })).toBeNull();
  expect(state.qr).not.toHaveBeenCalled();
});

it('keeps recovery available after the code display window passes', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({ error: 'SCHOOL_SIGN_IN_REQUIRED' }, { status: 403 }));
  render(<StudentCardPage />);
  await ready();
  vi.useFakeTimers();
  fireEvent.click(screen.getByRole('button', { name: '取得驗證碼' }));
  await act(async () => vi.advanceTimersByTime(1));
  expect(screen.getByRole('alert')).toBeTruthy();
  await act(async () => vi.advanceTimersByTime(60_000));
  expect(screen.getByRole('dialog')).toBeTruthy();
  expect(screen.getByRole('link', { name: '重新驗證 TronClass 帳號' })).toBeTruthy();
  expect(state.qr).not.toHaveBeenCalled();
});

it.each(['school', 'account'])('ignores a rejected card request after changing %s instead of restoring its recovery actions', async (change) => {
  let finish!: (value: Response) => void;
  vi.mocked(fetch).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const { rerender } = render(<StudentCardPage />);
  await ready();
  fireEvent.click(screen.getByRole('button', { name: '取得驗證碼' }));
  await waitFor(() => expect(fetch).toHaveBeenCalledOnce());
  if (change === 'school') state.schoolId = 'thu';
  else state.user.uid = 'bob';
  rerender(<StudentCardPage />);
  await act(async () => finish(Response.json({ error: 'SCHOOL_SIGN_IN_REQUIRED' }, { status: 403 })));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByRole('link', { name: '重新驗證 TronClass 帳號' })).toBeNull();
  expect(state.qr).not.toHaveBeenCalled();
});

it.each(['closed', 'student-paused'])('does not send visitors into an unavailable student login: %s', (availability) => {
  state.signedIn = false;
  state.signIn.studentId = availability !== 'closed';
  state.studentLoginEnabled = availability !== 'student-paused';
  render(<StudentCardPage />);
  expect(screen.queryByRole('link', { name: '登入 TronClass' })).toBeNull();
  expect(screen.getByRole('link', { name: '開啟校方學生證服務（另開分頁）' })).toBeTruthy();
  expect(state.read).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('does not restore the card after a hidden-tab transition', async () => {
  let finish!: (value: string) => void;
  state.qr.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(<StudentCardPage />);
  await ready();
  fireEvent.click(screen.getByRole('button', { name: '取得驗證碼' }));
  await waitFor(() => expect(state.qr).toHaveBeenCalled());
  vi.mocked(Object.getOwnPropertyDescriptor(document, 'hidden')!.get!).mockReturnValue(true);
  act(() => document.dispatchEvent(new Event('visibilitychange')));
  await act(async () => finish('data:image/png;base64,bGF0ZQ=='));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByAltText('供現場核對學號的限時 QR Code')).toBeNull();
});

it('closes the presentation at its deadline', async () => {
  render(<StudentCardPage />);
  await ready();
  vi.useFakeTimers();
  fireEvent.click(screen.getByRole('button', { name: '出示學號' }));
  await act(async () => vi.advanceTimersByTime(60000));
  expect(screen.queryByRole('dialog')).toBeNull();
});

it('leaves school services available to visitors and other roles', async () => {
  state.signedIn = false;
  state.schoolId = 'thu';
  const { rerender } = render(<StudentCardPage />);
  expect(screen.getByRole('link', { name: '登入 TronClass' }).getAttribute('href')).toContain(
    'student-card',
  );
  expect(screen.getByRole('link', { name: '開啟校方服務（另開分頁）' }).getAttribute('href')).toContain(
    'page.line.me',
  );
  expect(state.read).not.toHaveBeenCalled();
  state.signedIn = true;
  state.schoolId = 'pu';
  state.profile.role = 'teacher';
  rerender(<StudentCardPage />);
  expect(await screen.findByText('學生帳號專用')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '取得驗證碼' })).toBeNull();
});

it.each(['pu', 'thu'])('opens school sign-in for the displayed %s student card', (schoolId) => {
  state.signedIn = false;
  state.schoolId = schoolId;
  render(<StudentCardPage />);

  const link = screen.getByRole('link', { name: '登入 TronClass' });
  const destination = new URL(link.getAttribute('href')!, 'https://campus.local');
  expect(destination.pathname).toBe('/login');
  expect(Object.fromEntries(destination.searchParams)).toEqual({
    reconnect: 'school',
    returnUrl: `/student-card?campus=${schoolId}`,
    campus: schoolId,
  });
  expect(state.read).not.toHaveBeenCalled();
});

it.each([true, false])(
  'opens the displayed card’s account settings when the profile exists: %s',
  async (exists) => {
    state.read.mockResolvedValue({ exists: () => exists, data: () => state.profile });
    render(<StudentCardPage />);

    const link = await screen.findByRole('link', {
      name: exists ? '更新個人資料' : '開啟帳號設定',
    });
    const destination = new URL(link.getAttribute('href')!, 'https://campus.local');
    expect(destination.pathname).toBe('/settings');
    expect(Object.fromEntries(destination.searchParams)).toMatchObject({
      section: 'account',
      campus: 'pu',
      schoolId: 'pu',
    });
  },
);

const demoAccountId = 'pa_12345678-1234-1234-1234-123456789abc';
function accountDemo(overrides: Partial<AccountDemoSnapshot> = {}): AccountDemoSnapshot {
  return {
    accountId: demoAccountId,
    revision: 1,
    profile: {
      displayName: '展示同學',
      schoolId: 'pu',
      schoolName: '靜宜大學',
      studentId: 'DEMO20261112',
      department: '資訊管理學系',
    },
    permissions: createAccountDemoPermissions(true),
    state: createAccountDemoState(),
    expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
    ...overrides,
  };
}

function signInPlatform() {
  state.signedIn = false;
  state.platform.session = { platformAccountId: demoAccountId, context: 'platform-session-a' };
}

it('shows pending student eligibility only for the verified platform session', async () => {
  signInPlatform();
  state.verified = { schoolId: 'pu', scopeKey: JSON.stringify([demoAccountId, 'platform-session-a']) };
  state.demoRequest.mockResolvedValue({ demo: null });
  const view = render(<StudentCardPage />);
  await screen.findByText('TronClass 帳號已驗證，校方尚未確認學生身分。');
  expect(screen.queryByRole('link', { name: '登入 TronClass' })).toBeNull();
  state.platform.session = { platformAccountId: demoAccountId, context: 'other-session' };
  view.rerender(<StudentCardPage />);
  await screen.findByRole('link', { name: '登入 TronClass' });
  expect(state.read).not.toHaveBeenCalled();
});

it.each(['503', 'network', 'schema', 'revalidation'])(
  'keeps the official card usable after a demo %s failure without restoring demo data',
  async (failure) => {
    state.platform.session = { platformAccountId: demoAccountId, context: 'platform-session-a' };
    if (failure === 'schema') state.demoRequest.mockResolvedValue({ demo: {} });
    else if (failure === 'network')
      state.demoRequest.mockImplementation(() => {
        throw new TypeError('Network unavailable');
      });
    else
      state.demoRequest.mockRejectedValue(Object.assign(new Error('Unavailable'), { status: 503 }));
    if (failure === 'revalidation')
      state.demoRequest.mockResolvedValueOnce({ demo: accountDemo() });
    render(<StudentCardPage />);
    if (failure === 'revalidation')
      fireEvent.click(await screen.findByRole('button', { name: '出示展示 QR Code' }));
    await screen.findByRole('heading', { name: '暫時無法讀取展示學生證' });
    const card = await screen.findByRole('article', { name: '學生證個人資料' });
    expect(card.textContent).toContain('•••• 4567');
    expect(screen.queryByRole('article', { name: '展示學生證' })).toBeNull();
    expect(screen.queryByText('展示同學')).toBeNull();
    expect(screen.queryByText('DEMO20261112')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '取得驗證碼' }));
    await screen.findByAltText('供現場核對學號的限時 QR Code');
    expect(within(screen.getByRole('dialog')).getByText('S7654321')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: '收起學生證' }));
    state.demoRequest.mockImplementationOnce(() => new Promise(() => {}));
    fireEvent.click(screen.getByRole('button', { name: '重新讀取' }));
    expect(screen.getByRole('article', { name: '學生證個人資料' })).toBeTruthy();
    expect(screen.queryByRole('article', { name: '展示學生證' })).toBeNull();
  },
);

it('keeps school login required when the demo API fails without an official account', async () => {
  signInPlatform();
  state.demoRequest.mockRejectedValue(new Error('Unavailable'));
  render(<StudentCardPage />);
  expect(await screen.findByRole('link', { name: '登入 TronClass' })).toBeTruthy();
  expect(screen.queryByRole('article')).toBeNull();
  expect(screen.queryByRole('button', { name: '取得驗證碼' })).toBeNull();
});

it('shows an account-owned demonstration card for Google platform sign-in without Firebase', async () => {
  signInPlatform();
  state.demoRequest.mockResolvedValue({ demo: accountDemo() });
  render(<StudentCardPage />);
  const card = await screen.findByRole('article', { name: '展示學生證' });
  expect(card.textContent).toContain('展示同學');
  expect(card.textContent).toContain('DEMO');
  expect(card.textContent).not.toContain('DEMO20261112');
  expect(screen.queryByRole('link', { name: '登入 TronClass' })).toBeNull();
  expect(state.read).not.toHaveBeenCalled();
  expect(state.demoRequest).toHaveBeenCalledWith('account-demo', 'platform-session-a');
  expect(screen.getByRole('link', { name: '學生證設定' }).getAttribute('href')).toBe(
    '/settings?campus=pu&section=platform#account-demo-permissions',
  );
});

it('uses a separate DEMO QR payload and never asks the real card service to issue a credential', async () => {
  signInPlatform();
  state.demoRequest.mockResolvedValue({ demo: accountDemo() });
  render(<StudentCardPage />);
  fireEvent.click(await screen.findByRole('button', { name: '出示展示 QR Code' }));
  await screen.findByAltText('DEMO 展示學生證 QR Code');
  expect(state.demoRequest).toHaveBeenCalledTimes(2);
  expect(state.qr).toHaveBeenCalledWith(
    expect.stringMatching(/^nuni-demo-card:v1:pu:DEMO20261112:\d+$/),
    expect.objectContaining({ margin: 4, width: 512 }),
  );
  expect(fetch).not.toHaveBeenCalled();
  expect(within(screen.getByRole('dialog')).getByText('DEMO20261112')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '收起學生證' }));
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('DEMO20261112')).toBeNull();
});

it.each(['出示學號', '出示展示 QR Code'])(
  'rechecks the current permission before %s and clears a card disabled in another settings page',
  async (buttonName) => {
    signInPlatform();
    const demo = accountDemo();
    state.demoRequest.mockResolvedValue({ demo });
    render(<StudentCardPage />);
    const button = await screen.findByRole('button', { name: buttonName });
    state.demoRequest.mockResolvedValueOnce({
      demo: {
        ...demo,
        revision: demo.revision + 1,
        permissions: { ...demo.permissions, studentCard: false },
      },
    });
    fireEvent.click(button);
    await screen.findByRole('heading', { name: '學生證展示尚未開啟' });
    expect(state.demoRequest).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('article', { name: '展示學生證' })).toBeNull();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('DEMO20261112')).toBeNull();
    expect(state.qr).not.toHaveBeenCalled();
  },
);

it('clears the cached card when the server rejects the session before presentation', async () => {
  signInPlatform();
  state.demoRequest.mockResolvedValue({ demo: accountDemo() });
  render(<StudentCardPage />);
  const button = await screen.findByRole('button', { name: '出示展示 QR Code' });
  state.demoRequest.mockRejectedValueOnce(new Error('Session expired'));
  fireEvent.click(button);
  await screen.findByRole('heading', { name: '暫時無法讀取展示學生證' });
  expect(screen.queryByRole('article', { name: '展示學生證' })).toBeNull();
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('展示同學')).toBeNull();
  expect(state.qr).not.toHaveBeenCalled();
});

it.each(['account', 'school', 'blur'] as const)(
  'rejects a pending presentation after %s changes and ignores repeated presentation clicks',
  async (change) => {
    signInPlatform();
    const demo = accountDemo();
    state.demoRequest.mockResolvedValue({ demo });
    const { rerender } = render(<StudentCardPage />);
    const button = await screen.findByRole('button', { name: '出示展示 QR Code' });
    let finish!: (value: unknown) => void;
    state.demoRequest.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    fireEvent.click(button);
    fireEvent.click(screen.getByRole('button', { name: '出示學號' }));
    expect(state.demoRequest).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('dialog')).toBeNull();
    if (change === 'blur') {
      act(() => window.dispatchEvent(new Event('blur')));
    } else {
      if (change === 'account')
        state.platform.session = {
          platformAccountId: 'pa_22345678-1234-1234-1234-123456789abc',
          context: 'platform-session-b',
        };
      if (change === 'school') state.schoolId = 'thu';
      state.demoRequest.mockResolvedValueOnce({ demo: null });
      rerender(<StudentCardPage />);
    }
    await act(async () => finish({ demo }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('DEMO20261112')).toBeNull();
    expect(state.qr).not.toHaveBeenCalled();
  },
);

it.each(['disabled', 'expired', 'other-school', 'other-account'] as const)(
  'does not show a demonstration card when its authorization is %s',
  async (condition) => {
    signInPlatform();
    const demo = accountDemo();
    if (condition === 'disabled') demo.permissions.studentCard = false;
    if (condition === 'expired') demo.expiresAt = new Date(Date.now() - 1).toISOString();
    if (condition === 'other-school') demo.profile.schoolId = 'thu';
    if (condition === 'other-account') demo.accountId = 'pa_22345678-1234-1234-1234-123456789abc';
    state.demoRequest.mockResolvedValue({ demo });
    render(<StudentCardPage />);
    await screen.findByRole('heading', {
      name:
        condition === 'disabled'
          ? '學生證展示尚未開啟'
          : condition === 'expired'
            ? '展示資料已到期'
            : condition === 'other-school'
              ? '請切回展示帳號的學校'
              : '暫時無法讀取展示學生證',
    });
    expect(screen.queryByRole('article', { name: '展示學生證' })).toBeNull();
    expect(screen.queryByText('展示同學')).toBeNull();
    expect(state.qr).not.toHaveBeenCalled();
  },
);

it.each(['disabled', 'expired', 'other-school'] as const)(
  'keeps the official card usable when showcase authorization is %s',
  async (condition) => {
    state.platform.session = { platformAccountId: demoAccountId, context: 'platform-session-a' };
    const demo = accountDemo();
    if (condition === 'disabled') demo.permissions.studentCard = false;
    if (condition === 'expired') demo.expiresAt = new Date(Date.now() - 1).toISOString();
    if (condition === 'other-school') demo.profile.schoolId = 'thu';
    state.demoRequest.mockResolvedValue({ demo });
    render(<StudentCardPage />);
    await screen.findByRole('heading', {
      name:
        condition === 'disabled'
          ? '學生證展示尚未開啟'
          : condition === 'expired'
            ? '展示資料已到期'
            : '請切回展示帳號的學校',
    });
    const card = await screen.findByRole('article', { name: '學生證個人資料' });
    expect(card.textContent).toContain('•••• 4567');
    expect(screen.queryByRole('article', { name: '展示學生證' })).toBeNull();
    expect(screen.queryByText('展示同學')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '取得驗證碼' }));
    await screen.findByAltText('供現場核對學號的限時 QR Code');
    expect(within(screen.getByRole('dialog')).getByText('S7654321')).toBeTruthy();
  },
);

it('accepts a canonical school alias while keeping the same account boundary', async () => {
  signInPlatform();
  const demo = accountDemo();
  demo.profile.schoolId = 'tw-pu';
  state.demoRequest.mockResolvedValue({ demo });
  render(<StudentCardPage />);
  expect(await screen.findByRole('article', { name: '展示學生證' })).toBeTruthy();
});

it('cannot restore an old account response after the platform account changes', async () => {
  signInPlatform();
  let finish!: (value: unknown) => void;
  state.demoRequest.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const { rerender } = render(<StudentCardPage />);
  await waitFor(() => expect(state.demoRequest).toHaveBeenCalled());
  state.platform.session = {
    platformAccountId: 'pa_22345678-1234-1234-1234-123456789abc',
    context: 'platform-session-b',
  };
  state.demoRequest.mockResolvedValueOnce({ demo: null });
  rerender(<StudentCardPage />);
  await screen.findByRole('link', { name: '登入 TronClass' });
  await act(async () => finish({ demo: accountDemo() }));
  expect(screen.queryByRole('article', { name: '展示學生證' })).toBeNull();
  expect(screen.queryByText('展示同學')).toBeNull();
});

it.each(['logout', 'context', 'school'] as const)(
  'clears a visible demo QR immediately on %s changes',
  async (change) => {
    signInPlatform();
    state.demoRequest.mockResolvedValue({ demo: accountDemo() });
    const { rerender } = render(<StudentCardPage />);
    fireEvent.click(await screen.findByRole('button', { name: '出示展示 QR Code' }));
    await screen.findByAltText('DEMO 展示學生證 QR Code');
    if (change === 'logout') state.platform.pendingLogout = true;
    if (change === 'context') {
      state.platform.session = { ...state.platform.session!, context: 'platform-session-new' };
      state.demoRequest.mockImplementationOnce(() => new Promise(() => {}));
    }
    if (change === 'school') state.schoolId = 'thu';
    rerender(<StudentCardPage />);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.queryByText('DEMO20261112')).toBeNull();
    await act(async () => {});
  },
);

it('removes the demonstration card when the server authorization expires', async () => {
  vi.useFakeTimers();
  signInPlatform();
  state.demoRequest.mockResolvedValue({
    demo: accountDemo({ expiresAt: new Date(Date.now() + 2000).toISOString() }),
  });
  await act(async () => {
    render(<StudentCardPage />);
  });
  expect(screen.getByRole('article', { name: '展示學生證' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '出示學號' }));
  await act(async () => {});
  await act(async () => {
    vi.advanceTimersByTime(3000);
  });
  expect(screen.queryByRole('dialog')).toBeNull();
  expect(screen.queryByText('DEMO20261112')).toBeNull();
  expect(screen.queryByRole('article', { name: '展示學生證' })).toBeNull();
  expect(screen.getByRole('heading', { name: '展示資料已到期' })).toBeTruthy();
});

it('falls back to the existing Firebase card when the platform account has no demo grant', async () => {
  state.platform.session = { platformAccountId: demoAccountId, context: 'platform-session-a' };
  state.demoRequest.mockResolvedValue({ demo: null });
  render(<StudentCardPage />);
  await ready();
  expect(screen.getByRole('article', { name: '學生證個人資料' })).toBeTruthy();
  expect(screen.queryByRole('article', { name: '展示學生證' })).toBeNull();
});

it('shows the expiry and disclosure rules, and explains unavailable NFC without requesting a credential', async () => {
  state.read.mockResolvedValueOnce({ exists: () => true, data: () => ({
    ...state.profile, department: '資管系 s1234567',
  }) });
  render(<StudentCardPage />);
  await ready();
  expect(screen.getByText('身分碼效期').nextElementSibling?.textContent).toBe('60 秒');
  expect(screen.getByText('完整學號').nextElementSibling?.textContent).toBe('出示時才顯示');
  expect(screen.queryByText(/s1234567/i)).toBeNull();
  fireEvent.click(screen.getByText('尚未確認裝置支援'));
  expect(screen.getByText(/感應尚未開啟/).closest('details')?.open).toBe(true);
  expect(fetch).not.toHaveBeenCalled();
});
it.each([{ status: 'suspended' }, { accountDeletionInProgress: true }, { status: 'inactive' }])(
  'does not show an inactive account or a number for %o', async conditions => {
    state.read.mockResolvedValueOnce({ exists: () => true, data: () => ({ ...state.profile, ...conditions }) });
    render(<StudentCardPage />);
    await screen.findByRole('heading', { name: '此帳號暫停學號核對' });
    expect(screen.queryByRole('article')).toBeNull();
    expect(screen.queryByRole('button', { name: '出示學號' })).toBeNull();
    expect(screen.getByRole('link', { name: '開啟校方服務（另開分頁）' })).toBeTruthy();
    expect(fetch).not.toHaveBeenCalled();
  },
);
it('rechecks the profile on return instead of reopening a card that became inactive while hidden', async () => {
  render(<StudentCardPage />);
  await ready();
  fireEvent.click(screen.getByRole('button', { name: '出示學號' }));
  const hidden = vi.mocked(Object.getOwnPropertyDescriptor(document, 'hidden')!.get!);
  hidden.mockReturnValue(true);
  act(() => document.dispatchEvent(new Event('visibilitychange')));
  expect(screen.queryByText('S1234567')).toBeNull();
  state.read.mockResolvedValueOnce({ exists: () => true, data: () => ({ ...state.profile, status: 'disabled' }) });
  hidden.mockReturnValue(false);
  act(() => document.dispatchEvent(new Event('visibilitychange')));
  await screen.findByRole('heading', { name: '此帳號暫停學號核對' });
  expect(screen.queryByRole('article')).toBeNull();
});
it('never exposes an expired QR after slow image generation and permits an explicit retry', async () => {
  render(<StudentCardPage />);
  await ready();
  vi.useFakeTimers();
  let finish!: (value: string) => void;
  state.qr.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({
    token: 'x'.repeat(32), studentId: 'F1234567', expiresAt: Date.now() + 1000,
  }));
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '取得驗證碼' })); });
  await act(async () => {
    vi.advanceTimersByTime(1500);
    finish('data:image/png;base64,cXI=');
  });
  expect(screen.getByRole('alert').textContent).toContain('已失效');
  expect(screen.queryByText('F1234567')).toBeNull();
  expect(screen.queryByRole('img')).toBeNull();
  expect(fetch).toHaveBeenCalledTimes(1);
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: '重新取得驗證碼' })); });
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('progressbar', { name: '出示剩餘時間' })).toBeTruthy();
  expect(screen.getByText('S7654321')).toBeTruthy();
});
it('does not reveal raw errors or issue a QR for malformed school identifiers', async () => {
  vi.mocked(fetch).mockResolvedValueOnce(Response.json({
    token: 'a'.repeat(32), studentId: 'bad id', expiresAt: Date.now() + 60000,
  })).mockRejectedValueOnce(new Error('private response S1234567'));
  render(<StudentCardPage />);
  await ready();
  fireEvent.click(screen.getByRole('button', { name: '取得驗證碼' }));
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: '重新取得驗證碼' }));
  await screen.findByRole('alert');
  expect(state.qr).not.toHaveBeenCalled();
  expect(screen.queryByText(/private response|S1234567|bad id/)).toBeNull();
});
