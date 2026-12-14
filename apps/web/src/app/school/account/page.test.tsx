import { fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ACCOUNT_TERMS, SCHOOL_STAFF_SIGN_IN_PATH } from '@campus/shared/src/accountWork';
import SchoolAccountPage from './page';

const state = vi.hoisted(() => ({
  uid: null as string | null,
  authLoading: false,
  selectedSchoolId: null as string | null,
  schoolRole: null as string | null,
  appealsAssigned: false,
  schoolRoleCalls: [] as Array<[string | null | undefined, string | null | undefined]>,
  nuni: {
    session: null as null | { platformAccountId: string; context: string; isPlatformOperator: boolean },
    loading: false,
    error: '',
    pendingLogout: false,
  },
  refresh: vi.fn(async () => undefined),
  logout: vi.fn(async () => undefined),
}));

vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({
    user: state.uid ? { uid: state.uid } : null,
    loading: state.authLoading,
    signOutUser: vi.fn(),
  }),
}));
vi.mock('@/features/nuni/Session', () => ({
  useNuniSession: () => ({ ...state.nuni, refresh: state.refresh, logout: state.logout }),
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => ({ selectedSchoolId: state.selectedSchoolId }),
}));
vi.mock('@/lib/useSchoolRole', () => ({
  useSchoolRole: (uid: string | null | undefined, schoolId: string | null | undefined) => {
    state.schoolRoleCalls.push([uid, schoolId]);
    return state.schoolRole;
  },
  useAppealReviewAssignment: () => state.appealsAssigned,
}));
// The page lives in the shared shell (header, navigation, breadcrumbs); its own tests cover them.
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ title, children }: { title?: string; children: React.ReactNode }) => (
    <main data-testid="site-shell">
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));
// nuni 帳號的授課與店家資格由 AccountIdentity 自己讀取；這裡只核對它收到的帳號與校方角色。
vi.mock('@/components/AccountIdentity', () => ({
  AccountIdentity: (props: Record<string, unknown>) => (
    <p data-testid="nuni-work">{JSON.stringify(props)}</p>
  ),
}));

const request = vi.fn<typeof fetch>();
const current = { authenticated: true, family: 'campus-account', sessionContext: 'school-session-a' };
const answer = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  request.mockReset();
  vi.stubGlobal('fetch', request);
  Object.assign(state, {
    uid: null,
    authLoading: false,
    selectedSchoolId: null,
    schoolRole: null,
    appealsAssigned: false,
    schoolRoleCalls: [],
  });
  state.nuni = { session: null, loading: false, error: '', pendingLogout: false };
  state.refresh.mockClear();
  state.logout.mockClear();
});
afterEach(() => vi.unstubAllGlobals());

it('opens inside the shared app shell so the header and a way back are always there', async () => {
  request.mockResolvedValueOnce(answer({ authenticated: false }, 401));
  render(<SchoolAccountPage />);
  const shell = screen.getByTestId('site-shell');
  expect(within(shell).getByRole('heading', { name: '校方帳號', level: 1 })).toBeTruthy();
  expect(within(shell).getByRole('status').textContent).toBe('正在確認校方帳號…');
  expect(await within(shell).findByRole('link', { name: '使用校方帳號登入' })).toBeTruthy();
  expect(screen.getAllByRole('main')).toHaveLength(1);
});

it.each([
  [401, { authenticated: false }],
  [200, { authenticated: true }],
  [200, { authenticated: true, family: 'platform-account' }],
] as const)('requires a verified school session (%s %j)', async (status, body) => {
  request.mockResolvedValueOnce(answer(body, status));
  render(<SchoolAccountPage />);
  expect((await screen.findByRole('link', { name: '使用校方帳號登入' })).getAttribute('href')).toBe('/auth/account?method=school');
  expect(screen.queryByText('已登入校方帳號')).toBeNull();
  expect(screen.queryByRole('button', { name: /登出/ })).toBeNull();
  expect(request.mock.calls.map(([url]) => url)).toEqual(['/auth/session']);
});

it('retries an unavailable session and shows only school actions', async () => {
  request.mockResolvedValueOnce(answer({}, 503)).mockResolvedValueOnce(answer(current));
  render(<SchoolAccountPage />);
  expect((await screen.findByRole('alert')).textContent).toContain('無法確認校方帳號');
  fireEvent.click(screen.getByRole('button', { name: '重新查詢' }));
  expect((await screen.findByRole('link', { name: '查看學校資訊與官網' })).getAttribute('href')).toBe('/school-info');
  expect(screen.queryByRole('link', { name: /管理台/ })).toBeNull();
});

it('confirms revocation with a fresh school-session read before offering another login', async () => {
  request.mockResolvedValueOnce(answer(current)).mockResolvedValueOnce(answer(current))
    .mockResolvedValueOnce(answer({ revoked: true })).mockResolvedValueOnce(answer({ authenticated: false }, 401));
  render(<SchoolAccountPage />);
  fireEvent.click(await screen.findByRole('button', { name: /登出或切換/ }));
  await screen.findByRole('link', { name: '使用校方帳號登入' });
  expect(request.mock.calls.map(([url]) => url)).toEqual(['/auth/session', '/auth/session', '/auth/account/token', '/auth/session']);
  expect(request.mock.calls[2][1]).toMatchObject({ method: 'POST', body: JSON.stringify({ grantType: 'logout' }) });
});

it.each([
  [{ revoked: false }, { authenticated: false }],
  [{ revoked: true }, current],
])('keeps an unconfirmed logout out of the signed-out state', async (receipt, afterLogout) => {
  request.mockResolvedValueOnce(answer(current)).mockResolvedValueOnce(answer(current))
    .mockResolvedValueOnce(answer(receipt)).mockResolvedValueOnce(answer(afterLogout));
  render(<SchoolAccountPage />);
  fireEvent.click(await screen.findByRole('button', { name: /登出或切換/ }));
  expect((await screen.findByRole('alert')).textContent).toContain('尚未確認登出結果');
  expect(screen.queryByRole('link', { name: '使用校方帳號登入' })).toBeNull();
});

it.each([
  ['school-session-a', 'school-session-b'],
  [null, null],
])('never posts a logout without a matching active session context (%j to %j)', async (before, after) => {
  request.mockResolvedValueOnce(answer({ ...current, sessionContext: before }))
    .mockResolvedValueOnce(answer({ ...current, sessionContext: after }));
  render(<SchoolAccountPage />);
  fireEvent.click(await screen.findByRole('button', { name: /登出或切換/ }));
  await screen.findByRole('alert');
  expect(request.mock.calls.map(([url]) => url)).toEqual(['/auth/session', '/auth/session']);
});

it('resumes a pending school logout after reloading the page', async () => {
  const pending = { authenticated: false, logoutPending: true, family: 'campus-account' };
  request.mockResolvedValueOnce(answer(pending, 401)).mockResolvedValueOnce(answer(pending, 401))
    .mockResolvedValueOnce(answer({ revoked: true })).mockResolvedValueOnce(answer({ authenticated: false }, 401));
  render(<SchoolAccountPage />);
  fireEvent.click(await screen.findByRole('button', { name: '重試登出校方帳號' }));
  await screen.findByRole('link', { name: '使用校方帳號登入' });
  expect(request.mock.calls[2][1]).toMatchObject({ method: 'POST', body: JSON.stringify({ grantType: 'logout' }) });
});

const nuniSection = () => screen.getByRole('region', { name: ACCOUNT_TERMS.platformAccount });

it('offers a nuni account and the school connection to a school account without other work evidence', async () => {
  request.mockResolvedValueOnce(answer(current));
  render(<SchoolAccountPage />);
  await screen.findByText('已登入校方帳號');
  const signIn = within(nuniSection()).getByRole('link', { name: ACCOUNT_TERMS.platformAccountSignIn });
  // 一般登入頁才會提供 Google；/school/account 會被當成學校任務而隱藏 Google。
  expect(signIn.getAttribute('href')).toBe('/login?returnUrl=%2F');
  const connection = screen.getByRole('region', { name: '校方工作' });
  expect(within(connection).queryByText(/只登入校方帳號不會開啟這些工作/)).toBeNull();
  expect(within(connection).getByRole('link', { name: '校方人員登入' }).getAttribute('href')).toBe(
    SCHOOL_STAFF_SIGN_IN_PATH,
  );
  // 老師／店家／平台管理入口只留在登入頁，校方帳號頁不列。
  expect(screen.queryByText(ACCOUNT_TERMS.workAccessGuide)).toBeNull();
  expect(screen.queryByRole('link', { name: '平台管理員登入' })).toBeNull();
  expect(screen.queryByRole('link', { name: '第一次申請店家進駐' })).toBeNull();
  // 沒有任何伺服器證據時不顯示空的或猜測的「我的工作」。
  expect(screen.queryByRole('heading', { name: ACCOUNT_TERMS.workSection })).toBeNull();
  expect(screen.queryByTestId('nuni-work')).toBeNull();
  expect(request.mock.calls.map(([url]) => url)).toEqual(['/auth/session']);
});

it.each([
  ['admin', false, ['課程認證', '課務申訴審核', '校園公告管理']],
  ['editor', false, ['校園公告管理']],
  ['teacher', true, ['課務申訴審核']],
] as const)('shows confirmed %s school work from the school connection (appeals assigned: %s)', async (role, assigned, labels) => {
  Object.assign(state, { uid: 'staff-1', selectedSchoolId: 'pu', schoolRole: role, appealsAssigned: assigned });
  request.mockResolvedValueOnce(answer(current));
  render(<SchoolAccountPage />);
  const heading = await screen.findByRole('heading', { name: ACCOUNT_TERMS.workSection });
  const work = heading.closest('section')!;
  expect(within(work).getAllByRole('link').map((link) => link.textContent)).toEqual(
    labels.map((label) => expect.stringContaining(label)),
  );
  expect(state.schoolRoleCalls).toContainEqual(['staff-1', 'pu']);
  // 已有學校連線：不再要求校方人員登入。
  expect(screen.queryByRole('link', { name: '校方人員登入' })).toBeNull();
  expect(within(nuniSection()).getByRole('link', { name: ACCOUNT_TERMS.platformAccountSignIn })).toBeTruthy();
});

it.each([
  ['a school member without an assignment', 'staff-1', 'teacher', false],
  ['a role without a school connection', null, 'admin', false],
] as const)('does not invent school work for %s', async (_label, uid, role, assigned) => {
  Object.assign(state, { uid, selectedSchoolId: 'pu', schoolRole: role, appealsAssigned: assigned });
  request.mockResolvedValueOnce(answer(current));
  render(<SchoolAccountPage />);
  await screen.findByText('已登入校方帳號');
  expect(screen.queryByRole('heading', { name: ACCOUNT_TERMS.workSection })).toBeNull();
  expect(screen.queryByRole('link', { name: /課務申訴|校園公告/ })).toBeNull();
});

it('reads work for the signed-in nuni account together with the school connection role', async () => {
  Object.assign(state, { uid: 'staff-1', selectedSchoolId: 'pu', schoolRole: 'teacher', appealsAssigned: true });
  state.nuni = {
    session: { platformAccountId: 'account-1', context: 'context-1', isPlatformOperator: true },
    loading: false,
    error: '',
    pendingLogout: false,
  };
  request.mockResolvedValueOnce(answer(current));
  render(<SchoolAccountPage />);
  expect(JSON.parse((await screen.findByTestId('nuni-work')).textContent!)).toEqual({
    context: 'context-1',
    accountId: 'account-1',
    variant: 'home',
    isPlatformOperator: true,
    schoolRole: 'teacher',
    appealsAssigned: true,
  });
  expect(within(nuniSection()).getByText(/已登入 nuni 帳號/)).toBeTruthy();
  expect(screen.queryByRole('link', { name: ACCOUNT_TERMS.platformAccountSignIn })).toBeNull();
});

it.each([
  ['loading', { loading: true }, 'status', null],
  ['pending logout', { pendingLogout: true }, 'alert', '重試登出 nuni 帳號'],
  ['unconfirmed', { error: '暫時無法確認' }, 'alert', '重新確認 nuni 帳號'],
] as const)('never offers nuni sign-in or work while the nuni account is %s', async (_label, nuni, role, action) => {
  state.nuni = {
    session: { platformAccountId: 'account-1', context: 'context-1', isPlatformOperator: true },
    loading: false,
    error: '',
    pendingLogout: false,
    ...nuni,
  };
  request.mockResolvedValueOnce(answer(current));
  render(<SchoolAccountPage />);
  await screen.findByText('已登入校方帳號');
  expect(within(nuniSection()).getByRole(role)).toBeTruthy();
  expect(screen.queryByRole('link', { name: ACCOUNT_TERMS.platformAccountSignIn })).toBeNull();
  expect(screen.queryByTestId('nuni-work')).toBeNull();
  if (action) {
    fireEvent.click(within(nuniSection()).getByRole('button', { name: action }));
    expect(action.startsWith('重試登出') ? state.logout : state.refresh).toHaveBeenCalledTimes(1);
  }
});

it('keeps account work off the page until the school session is confirmed', async () => {
  state.nuni = {
    session: { platformAccountId: 'account-1', context: 'context-1', isPlatformOperator: false },
    loading: false,
    error: '',
    pendingLogout: false,
  };
  request.mockResolvedValueOnce(answer({ authenticated: false }, 401));
  render(<SchoolAccountPage />);
  await screen.findByRole('link', { name: '使用校方帳號登入' });
  expect(screen.queryByTestId('nuni-work')).toBeNull();
  expect(screen.queryByRole('region', { name: ACCOUNT_TERMS.platformAccount })).toBeNull();
});
