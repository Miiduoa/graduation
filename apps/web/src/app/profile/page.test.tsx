import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { useLayoutEffect } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { SelectedSchoolProvider, schoolPreferenceKey } from '@/components/SelectedSchoolProvider';
import {
  SchoolSessionNoticeProvider,
  useSchoolSessionNoticePublisher,
  type SchoolSessionBridgeStatus,
} from '@/components/SchoolSessionNotice';
import ProfilePage from './page';

const state = vi.hoisted(() => ({
  user: { uid: 'a', displayName: 'Account A', email: 'a@example.test' } as {
    uid: string;
    displayName: string;
    email: string;
  } | null,
  loading: false,
  authError: null as Error | null,
  read: vi.fn(),
  params: new URLSearchParams(),
  replace: vi.fn(),
  studentId: false,
  optionsError: false,
  retryOptions: vi.fn(),
  signInOptions: vi.fn(),
  nuni: {
    session: null as {
      platformAccountId: string;
      context: string;
      isPlatformOperator: boolean;
      courseworkRevision?: string;
    } | null,
    loading: false,
    pendingLogout: false,
    error: '',
    refresh: vi.fn(),
    logout: vi.fn(),
  },
}));
vi.mock('next/navigation', () => ({
  usePathname: () => '/profile',
  useSearchParams: () => state.params,
  useRouter: () => ({ replace: state.replace }),
}));
// The account screen owns auth/state; the social timeline has independent Firebase tests.
vi.mock('./MySocialProfile', () => ({
  MySocialProfile: ({ name }: { name: string }) => <section data-testid="my-social-profile">{name}</section>,
}));
vi.mock('@/features/nuni/Session', () => ({
  useNuniSession: () => state.nuni,
  browserRequest: vi.fn(async (path: string) => {
    if (path === 'memberships') return { memberships: [] };
    if (path === 'class-workspaces') return { workspaces: [] };
    if (path === 'merchant-applications') return { applications: [] };
    if (path === 'merchant-workspaces') return { workspaces: [] };
    throw new Error(path);
  }),
}));
vi.mock('@/lib/signInOptions', () => ({
  useSignInOptions: (schoolId?: string | null, ready = true) => {
    state.signInOptions(schoolId, ready);
    return {
      google: true,
      studentId: ready && state.studentId && schoolId === 'pu',
      loading: !ready,
      error: state.optionsError,
      retry: state.retryOptions,
    };
  },
  STUDENT_ID_PREPARING_COPY: '學號登入還在準備，目前請用 Google 帳號登入',
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: state.user, loading: state.loading, error: state.authError }),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main>,
}));
vi.mock('@/lib/firebase', () => ({
  getAuth: () => ({ currentUser: state.user }),
  getDb: () => ({}),
}));
vi.mock('firebase/firestore', () => ({
  doc: (_: unknown, ...path: string[]) => path.join('/'),
  getDocFromServer: state.read,
}));
const snapshot = (displayName: string) => ({
  exists: () => true,
  data: () => ({ displayName, schoolId: 'pu', primarySchoolId: 'pu', department: '資訊管理', grade: '四年級' }),
});
beforeEach(() => {
  vi.clearAllMocks();
  state.user = { uid: 'a', displayName: 'Account A', email: 'a@example.test' };
  state.loading = false;
  state.authError = null;
  state.params = new URLSearchParams();
  state.studentId = false;
  state.optionsError = false;
  localStorage.clear();
  state.nuni.session = null;
  state.nuni.loading = false;
  state.nuni.pendingLogout = false;
  state.nuni.error = '';
  state.read.mockResolvedValue(snapshot('私人資料 A'));
});

function renderScopedProfile() {
  return render(
    <SelectedSchoolProvider
      ownerKey={null}
      loading={false}
      schools={[
        { id: 'pu', name: '靜宜大學', code: 'PU' },
        { id: 'ntu', name: '國立臺灣大學', code: 'NTU' },
      ]}
      catalogStatus="ready"
    >
      <ProfilePage />
    </SelectedSchoolProvider>,
  );
}

function linkUrl(name: string | RegExp) {
  return new URL(screen.getByRole('link', { name }).getAttribute('href')!, 'https://campus.local');
}

type ProfileBridgeNotice = {
  scopeKey: string;
  status: SchoolSessionBridgeStatus;
  message: string;
  retry: () => void;
  busy?: boolean;
};

function PublishSchoolNotice({ notice }: { notice: ProfileBridgeNotice | null }) {
  const publish = useSchoolSessionNoticePublisher();
  useLayoutEffect(() => publish(notice), [publish, notice]);
  return null;
}

function profileWithBridge(notice: ProfileBridgeNotice | null) {
  return (
    <SchoolSessionNoticeProvider>
      <PublishSchoolNotice notice={notice} />
      <ProfilePage />
    </SchoolSessionNoticeProvider>
  );
}

it.each<SchoolSessionBridgeStatus>(['error', 'unverified'])(
  'shows the current school-session %s and retry instead of claiming it is still syncing',
  status => {
    state.user = null;
    state.optionsError = true;
    state.nuni.session = {
      platformAccountId: 'pa_a', context: 'a', isPlatformOperator: false, courseworkRevision: 'revision-a',
    };
    const retry = vi.fn();
    const message = '暫時無法確認校園身分，請重新確認。';
    render(profileWithBridge({ scopeKey: JSON.stringify(['pa_a', 'a']), status, message, retry }));
    expect(screen.getByRole('status').textContent).toBe(message);
    expect(screen.queryByText('TronClass 已登入，校園身分同步中')).toBeNull();
    expect(screen.queryByText('正在確認校園身分…')).toBeNull();
    expect(screen.queryByText('校園身分已確認')).toBeNull();
    expect(screen.queryByText('無法確認登入方式')).toBeNull();
    expect(screen.queryByRole('link', { name: /登入帳號|確認校園身分/ })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重新確認校園身分' }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect(state.read).not.toHaveBeenCalled();
  },
);

it('keeps a linked Google account in the school-check flow through retry and terminal failure', () => {
  state.user = null;
  state.nuni.session = { platformAccountId: 'pa_a', context: 'a', isPlatformOperator: false };
  const notice: ProfileBridgeNotice = {
    scopeKey: JSON.stringify(['pa_a', 'a']), status: 'error', message: '確認校園身分逾時。', retry: vi.fn(),
  };
  const view = render(profileWithBridge(notice));
  fireEvent.click(screen.getByRole('button', { name: '重新確認校園身分' }));
  expect(notice.retry).toHaveBeenCalledTimes(1);
  view.rerender(profileWithBridge({ ...notice, status: 'syncing', busy: true }));
  expect(screen.getByRole('status').textContent).toBe('正在確認校園身分…');
  expect(screen.queryByText(notice.message)).toBeNull();
  expect(screen.queryByRole('button', { name: '重新確認校園身分' })).toBeNull();
  expect(screen.queryByRole('link', { name: /登入帳號|確認校園身分/ })).toBeNull();
  view.rerender(profileWithBridge({ ...notice, status: 'unverified', message: '校方尚未提供學生或教師身分。' }));
  expect(screen.getByRole('status').textContent).toBe('校方尚未提供學生或教師身分。');
  expect(screen.getByRole('button', { name: '重新確認校園身分' })).toBeTruthy();
  expect(screen.queryByText('正在確認校園身分…')).toBeNull();
});

it.each([
  { status: 'syncing' as const },
  { status: 'ready' as const },
  { status: 'error' as const, busy: true },
])('waits for the admitted school user while the current bridge is $status with busy=$busy', bridge => {
  state.user = null;
  state.nuni.session = {
    platformAccountId: 'pa_a', context: 'a', isPlatformOperator: false, courseworkRevision: 'revision-a',
  };
  render(profileWithBridge({
    scopeKey: JSON.stringify(['pa_a', 'a']), message: 'earlier-failure', retry: vi.fn(), ...bridge,
  }));
  expect(screen.getByRole('status').textContent).toBe('正在確認校園身分…');
  expect(screen.queryByText('earlier-failure')).toBeNull();
  expect(screen.queryByText('校園身分已確認')).toBeNull();
  expect(screen.queryByRole('button', { name: '重新確認校園身分' })).toBeNull();
  expect(screen.queryByRole('link', { name: /登入帳號|確認校園身分/ })).toBeNull();
});

it.each([
  { label: 'account', platformAccountId: 'pa_b', context: 'a' },
  { label: 'context', platformAccountId: 'pa_a', context: 'b' },
])('drops another $label school-session message and retry immediately', ({ platformAccountId, context }) => {
  state.user = null;
  state.nuni.session = {
    platformAccountId: 'pa_a', context: 'a', isPlatformOperator: false, courseworkRevision: 'revision-a',
  };
  const notice: ProfileBridgeNotice = {
    scopeKey: JSON.stringify(['pa_a', 'a']), status: 'error', message: 'previous-account-failure', retry: vi.fn(),
  };
  const view = render(profileWithBridge(notice));
  expect(screen.getByText(notice.message)).toBeTruthy();
  state.nuni.session = { platformAccountId, context, isPlatformOperator: false, courseworkRevision: 'revision-b' };
  view.rerender(profileWithBridge(notice));
  expect(screen.queryByText(notice.message)).toBeNull();
  expect(screen.queryByRole('button', { name: '重新確認校園身分' })).toBeNull();
  expect(screen.getByRole('status').textContent).toBe('正在確認校園身分…');
  expect(notice.retry).not.toHaveBeenCalled();
  state.nuni.session = { platformAccountId, context, isPlatformOperator: false };
  view.rerender(profileWithBridge(notice));
  expect(screen.getByText('尚未確認校園身分')).toBeTruthy();
  expect(screen.queryByText(notice.message)).toBeNull();
  expect(screen.queryByRole('button', { name: '重新確認校園身分' })).toBeNull();
});

it('keeps a signed-in TronClass account checking until its current bridge publishes a result', () => {
  state.user = null;
  state.nuni.session = {
    platformAccountId: 'pa_a', context: 'a', isPlatformOperator: false, courseworkRevision: 'revision-a',
  };
  render(profileWithBridge(null));
  expect(screen.getByRole('status').textContent).toBe('正在確認校園身分…');
  expect(screen.queryByRole('link', { name: /登入帳號|確認校園身分/ })).toBeNull();
});

it('keeps the explicit URL school in the sign-in return instead of the saved campus', async () => {
  state.user = null;
  state.params = new URLSearchParams('schoolId=pu&campus=pu&school=STALE&token=secret&q=private');
  localStorage.setItem(schoolPreferenceKey(null), JSON.stringify({ schoolId: 'ntu' }));
  renderScopedProfile();
  await waitFor(() => expect(state.signInOptions).toHaveBeenLastCalledWith('pu', true));
  expect(Object.fromEntries(linkUrl('登入帳號').searchParams)).toEqual({
    returnUrl: '/profile?schoolId=pu&campus=pu&school=PU',
    schoolId: 'pu',
    campus: 'pu',
    school: 'PU',
  });
  expect(JSON.parse(localStorage.getItem(schoolPreferenceKey(null))!)).toEqual({ schoolId: 'ntu' });
});

it('sends a Google-only account to the school sign-in with the explicit campus and profile return', async () => {
  state.user = null;
  state.studentId = true;
  state.nuni.session = { platformAccountId: 'pa_a', context: 'a', isPlatformOperator: false };
  state.params = new URLSearchParams('schoolId=pu&campus=pu&school=STALE&token=secret');
  localStorage.setItem(schoolPreferenceKey(null), JSON.stringify({ schoolId: 'ntu' }));
  renderScopedProfile();
  await waitFor(() => expect(state.signInOptions).toHaveBeenLastCalledWith('pu', true));
  const schoolLogin = linkUrl('確認校園身分');
  expect(schoolLogin.pathname).toBe('/login');
  expect(Object.fromEntries(schoolLogin.searchParams)).toEqual({
    reconnect: 'school',
    returnUrl: '/profile?schoolId=pu&campus=pu&school=PU',
    schoolId: 'pu',
    campus: 'pu',
    school: 'PU',
  });
  expect(JSON.parse(localStorage.getItem(schoolPreferenceKey(null))!)).toEqual({ schoolId: 'ntu' });
});

it('preserves the browsing campus on every entry without copying unrelated parameters', async () => {
  state.params = new URLSearchParams('schoolId=pu&campus=pu&token=secret&group=people');
  renderScopedProfile();
  await screen.findByText('私人資料 A');
  expect(screen.getByText('靜宜大學・資訊管理・四年級')).toBeTruthy();
  const destinations: Array<[string | RegExp, string, Record<string, string>]> = [
    ['學生證', '/student-card', {}],
    ['我的收藏', '/saved', {}],
    ['朋友', '/friends', {}],
    ['任務與申請紀錄', '/records', {}],
    ['設定', '/settings', {}],
  ];
  for (const [name, pathname, extra] of destinations) {
    const target = linkUrl(name);
    expect(target.pathname).toBe(pathname);
    expect(Object.fromEntries(target.searchParams)).toEqual({ ...extra, schoolId: 'pu', campus: 'pu', school: 'PU' });
  }
});

it('shows the account school while browsing another campus without changing that browsing choice', async () => {
  state.params = new URLSearchParams('campus=ntu');
  renderScopedProfile();
  await screen.findByText('靜宜大學・資訊管理・四年級');
  expect(screen.getByText('校園身分已確認')).toBeTruthy();
  expect(screen.queryByText('國立臺灣大學・資訊管理・四年級')).toBeNull();
  expect(linkUrl('設定').searchParams.get('campus')).toBe('ntu');
  expect(state.read).toHaveBeenCalledTimes(1);
});

it('resolves a non-TronClass account school from its server profile and the live directory', async () => {
  state.params = new URLSearchParams('campus=pu');
  state.read.mockResolvedValue({ exists: () => true, data: () => ({ displayName: '校園帳號', schoolId: 'ntu' }) });
  renderScopedProfile();
  await screen.findByText('國立臺灣大學');
  expect(screen.getByText('校園身分已確認')).toBeTruthy();
  expect(screen.queryByText('靜宜大學')).toBeNull();
});

it.each([
  { label: 'missing', fields: {} },
  { label: 'conflicting', fields: { schoolId: 'pu', primarySchoolId: 'ntu' } },
  { label: 'unknown', fields: { schoolId: 'unknown-campus' } },
  { label: 'malformed', fields: { schoolId: { id: 'pu' }, primarySchoolId: 'pu' } },
])('does not turn a browsing campus into a verified identity when profile school data is $label', async ({ fields }) => {
  state.params = new URLSearchParams('campus=pu');
  state.read.mockResolvedValue({
    exists: () => true,
    data: () => ({ displayName: '校園帳號', department: '資訊管理', ...fields }),
  });
  renderScopedProfile();
  await screen.findByText('校園帳號');
  expect(screen.getByText('尚未確認校園身分')).toBeTruthy();
  expect(screen.queryByText('校園身分已確認')).toBeNull();
  expect(screen.queryByText('靜宜大學・資訊管理')).toBeNull();
  expect(screen.getByText('資訊管理')).toBeTruthy();
});

it('keeps canonical and legacy Providence school identifiers as the same account school', async () => {
  state.params = new URLSearchParams('campus=ntu');
  state.read.mockResolvedValue({ exists: () => true, data: () => ({
    displayName: '校園帳號', schoolId: 'tw-pu', primarySchoolId: 'pu',
  }) });
  renderScopedProfile();
  await screen.findByText('靜宜大學');
  expect(screen.getByText('校園身分已確認')).toBeTruthy();
});

it.each(['all', 'personal'])('cleans the %s campus scope before navigation and sign-in returns', async (campus) => {
  state.user = null;
  state.params = new URLSearchParams(`campus=${campus}&schoolId=pu&school=PU&token=secret`);
  localStorage.setItem(schoolPreferenceKey(null), JSON.stringify({ schoolId: 'ntu' }));
  renderScopedProfile();
  await waitFor(() => expect(state.signInOptions).toHaveBeenLastCalledWith(null, true));
  expect(Object.fromEntries(linkUrl('登入帳號').searchParams)).toEqual({
    returnUrl: '/profile?campus=all',
    campus: 'all',
  });
  expect(Object.fromEntries(linkUrl('設定').searchParams)).toEqual({ campus: 'all' });
});

it('reads only the current profile from the server and shows one verified identity status', async () => {
  render(<ProfilePage />);
  await screen.findByText('私人資料 A');
  expect(state.read).toHaveBeenCalledWith('users/a');
  expect(screen.getByText('校園身分已確認')).toBeTruthy();
  expect(screen.queryByText(/GPA|已同步課程|借閱中/)).toBeNull();
});

it('drops the old link lists, connection rows, captions and card action text', async () => {
  render(<ProfilePage />);
  await screen.findByText('私人資料 A');
  for (const removed of [
    '偏好與權限',
    '常用入口',
    '帳號與連線',
    'TronClass 帳號個人資料',
    '開啟卡片',
    '數位學生證',
    '所有設定',
    'a@example.test',
  ]) {
    expect(screen.queryByText(removed)).toBeNull();
  }
  expect(screen.queryByText(/課程與成績請以學校紀錄為準/)).toBeNull();
  expect(screen.queryByRole('link', { name: /外觀與閱讀|通知偏好|我的課表|圖書館/ })).toBeNull();
  expect(screen.getByRole('link', { name: '學生證' }).textContent).not.toContain('開啟卡片');
});

it('shows a retryable failure without presenting empty records as success', async () => {
  state.read.mockRejectedValueOnce(new Error('offline'));
  render(<ProfilePage />);
  await screen.findByRole('alert');
  expect(screen.getByText(/暫時讀不到資料，請稍後再試/)).toBeTruthy();
  expect(screen.queryByText(/請確認網路後再試/)).toBeNull();
  expect(screen.queryByText('校園身分已確認')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' }));
  await screen.findByText('私人資料 A');
});

it('asks to check the network only when a profile read fails at the network layer', async () => {
  Object.defineProperty(window.navigator, 'onLine', { configurable: true, value: true });
  state.read.mockRejectedValueOnce(new TypeError('Failed to fetch'));
  render(<ProfilePage />);
  await screen.findByRole('alert');
  expect(screen.getByText(/請確認網路後再試/)).toBeTruthy();
  expect(screen.queryByText(/暫時讀不到資料，請稍後再試/)).toBeNull();
});

it('distinguishes a missing profile from a failed read', async () => {
  state.read.mockResolvedValue({ exists: () => false });
  render(<ProfilePage />);
  await screen.findByRole('link', { name: '填寫個人資料' });
  expect(screen.getByRole('link', { name: '填寫個人資料' }).getAttribute('href')).toBe(
    '/settings?section=account',
  );
  expect(screen.queryByText('尚未填寫個人資料，可以到帳號設定補上。')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByText('校園身分已確認')).toBeNull();
  expect(screen.getByText('尚未確認校園身分')).toBeTruthy();
});

it('clears the prior account immediately and ignores a response after logout', async () => {
  const { rerender } = render(<ProfilePage />);
  await screen.findByText('私人資料 A');
  let finish!: (value: unknown) => void;
  state.read.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  state.user = { uid: 'b', displayName: 'Account B', email: 'b@example.test' };
  rerender(<ProfilePage />);
  expect(screen.queryByText('私人資料 A')).toBeNull();
  await waitFor(() => expect(state.read).toHaveBeenCalledWith('users/b'));
  state.user = null;
  rerender(<ProfilePage />);
  await act(async () => finish(snapshot('私人資料 B')));
  expect(screen.queryByText('私人資料 B')).toBeNull();
  expect(screen.getByRole('link', { name: '登入帳號' }).getAttribute('href')).toBe(
    '/login?returnUrl=%2Fprofile',
  );
});

it('reports a failed school-account check as an error with a way forward, not as signed out', () => {
  state.user = null;
  state.authError = new Error('auth/internal-error');
  render(<ProfilePage />);
  const alert = screen.getByRole('alert');
  expect(alert.getAttribute('data-kind')).toBe('error');
  expect(alert.textContent).toContain('暫時無法確認 TronClass 帳號');
  expect(screen.getByRole('button', { name: '重新整理' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '登入帳號' })).toBeNull();
  expect(state.read).not.toHaveBeenCalled();
});

it('does not expose retained user data or a creator timeline while the account check has failed', () => {
  state.authError = new Error('auth/network-request-failed');
  render(<ProfilePage />);
  expect(screen.getByRole('alert').textContent).toContain('暫時無法確認 TronClass 帳號');
  expect(screen.queryByTestId('my-social-profile')).toBeNull();
  expect(screen.queryByText('Account A')).toBeNull();
  expect(screen.queryByText('校園身分已確認')).toBeNull();
  expect(screen.queryByRole('link', { name: '填寫個人資料' })).toBeNull();
  expect(screen.queryByRole('link', { name: '學生證' })).toBeNull();
  expect(state.read).not.toHaveBeenCalled();
});

it('does not read personal data before authentication resolves', () => {
  state.loading = true;
  render(<ProfilePage />);
  expect(state.read).not.toHaveBeenCalled();
  expect(screen.getByRole('status').textContent).toBe('正在確認帳號…');
});

it('a Google-only account is not shown as a verified campus identity', () => {
  state.user = null;
  state.nuni.session = { platformAccountId: 'pa_a', context: 'a', isPlatformOperator: false };
  render(<ProfilePage />);
  expect(screen.getByText('尚未確認校園身分')).toBeTruthy();
  expect(screen.queryByText('校園身分已確認')).toBeNull();
  expect(screen.getByRole('link', { name: '確認校園身分' }).getAttribute('href')).toBe(
    '/settings?section=account',
  );
  expect(screen.queryByRole('link', { name: '學生證' })).toBeNull();
  expect(screen.getByRole('link', { name: '我的收藏' }).getAttribute('href')).toBe('/saved');
  expect(state.read).not.toHaveBeenCalled();
});

it('lets every signed-in account check its workspaces and hides the entry until its session is confirmed', () => {
  state.user = null;
  state.nuni.session = { platformAccountId: 'pa_a', context: 'a', isPlatformOperator: false };
  const { rerender } = render(<ProfilePage />);
  expect(screen.getByRole('link', { name: '切換工作' }).getAttribute('href')).toBe('/me/workspaces');
  state.nuni.loading = true;
  rerender(<ProfilePage />);
  expect(screen.queryByRole('link', { name: '切換工作' })).toBeNull();
  state.nuni.loading = false;
  state.nuni.session = { platformAccountId: 'pa_b', context: 'b', isPlatformOperator: false };
  rerender(<ProfilePage />);
  expect(screen.getByRole('link', { name: '切換工作' }).getAttribute('href')).toBe('/me/workspaces');
  state.nuni.error = '無法確認登入狀態';
  rerender(<ProfilePage />);
  expect(screen.queryByRole('link', { name: '切換工作' })).toBeNull();
});

it('reports the Google account from the live session state and clears shortcuts until it is confirmed', () => {
  state.user = null;
  state.nuni.loading = true;
  const view = render(<ProfilePage />);
  const shortcuts = ['我的收藏', '朋友', '任務與申請紀錄'];
  const noShortcuts = () => {
    for (const name of shortcuts) expect(screen.queryByRole('link', { name })).toBeNull();
  };
  expect(screen.getByRole('status').textContent).toBe('正在確認帳號…');
  expect(screen.queryByRole('heading', { name: 'nuni 帳號' })).toBeNull();
  expect(screen.queryByRole('link', { name: '確認校園身分' })).toBeNull();
  noShortcuts();
  state.nuni.loading = false;
  state.nuni.error = '無法確認登入狀態';
  view.rerender(<ProfilePage />);
  expect(screen.getByRole('alert').textContent).toContain('無法確認登入狀態');
  expect(screen.queryByRole('heading', { name: 'nuni 帳號' })).toBeNull();
  noShortcuts();
  state.nuni.error = '';
  state.nuni.session = { platformAccountId: 'pa_a', context: 'a', isPlatformOperator: false };
  view.rerender(<ProfilePage />);
  expect(screen.getByRole('heading', { name: 'nuni 帳號' })).toBeTruthy();
  for (const name of shortcuts) expect(screen.getByRole('link', { name })).toBeTruthy();
  state.nuni.pendingLogout = true;
  view.rerender(<ProfilePage />);
  expect(screen.queryByRole('heading', { name: 'nuni 帳號' })).toBeNull();
  noShortcuts();
});

it('offers recovery for an unfinished logout and an unconfirmed session', () => {
  state.user = null;
  state.nuni.session = { platformAccountId: 'pa_a', context: 'a', isPlatformOperator: false };
  state.nuni.pendingLogout = true;
  state.nuni.error = '登出尚未完成';
  const { rerender } = render(<ProfilePage />);
  fireEvent.click(screen.getByRole('button', { name: '重試登出 nuni 帳號' }));
  expect(state.nuni.logout).toHaveBeenCalledTimes(1);
  state.nuni.pendingLogout = false;
  state.nuni.session = null;
  state.nuni.error = '無法確認登入狀態';
  rerender(<ProfilePage />);
  expect(screen.getByRole('alert').textContent).toContain('無法確認登入狀態');
  fireEvent.click(screen.getByRole('button', { name: '重新確認 nuni 帳號' }));
  expect(state.nuni.refresh).toHaveBeenCalledTimes(1);
});

it('visitors see 尚未登入, a sign-in link and 設定, but no account-only entries', () => {
  state.user = null;
  render(<ProfilePage />);
  expect(screen.getByText('尚未登入')).toBeTruthy();
  expect(screen.getByRole('link', { name: '登入帳號' }).getAttribute('href')).toBe('/login?returnUrl=%2Fprofile');
  for (const name of ['學生證', '我的收藏', '朋友', '任務與申請紀錄', '切換工作']) {
    expect(screen.queryByRole('link', { name })).toBeNull();
  }
  expect(screen.getByRole('link', { name: '設定' }).getAttribute('href')).toBe('/settings');
  expect(state.read).not.toHaveBeenCalled();
});

it('reports a failed sign-in options check with a retry instead of a sign-in path that may be wrong', () => {
  state.user = null;
  state.optionsError = true;
  state.nuni.session = { platformAccountId: 'pa_a', context: 'a', isPlatformOperator: false };
  const { rerender } = render(<ProfilePage />);
  expect(screen.getByRole('alert').textContent).toBe('無法確認登入方式');
  expect(screen.queryByRole('link', { name: '確認校園身分' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新確認' }));
  expect(state.retryOptions).toHaveBeenCalledTimes(1);
  state.nuni.session = null;
  rerender(<ProfilePage />);
  expect(screen.getByRole('alert').textContent).toBe('無法確認登入方式');
  expect(screen.getByRole('button', { name: '重新確認' })).toBeTruthy();
  state.optionsError = false;
  rerender(<ProfilePage />);
  expect(screen.queryByText('無法確認登入方式')).toBeNull();
  expect(screen.queryByRole('button', { name: '重新確認' })).toBeNull();
});
