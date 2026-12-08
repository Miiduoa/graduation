vi.mock('@/components/SchoolSelector', () => ({ SchoolSelector: () => null }));
vi.mock('@/components/PWAInstallBanner', () => ({ PWAInstallBanner: () => null }));
vi.mock('@/components/AppHeader', () => ({ AppHeader: () => <header>nuni</header> }));
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot, type Root } from 'react-dom/client';
import { beforeEach, expect, it, vi } from 'vitest';
import { NuniError } from '@campus/shared/src/nuni';
import { SelectedSchoolProvider, schoolPreferenceKey } from '@/components/SelectedSchoolProvider';
import { NuniApp } from './NuniApp';
import { TronClassRequestError } from '@/lib/tronClassIntegrationClient';
import { SchoolLmsReadonlyProvider } from '@/components/SchoolLmsReadonlyProvider';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  tronClassStatus: vi.fn(),
  platformFetch: vi.fn(),
  refresh: vi.fn(),
  signedIn: true,
  firebaseUser: null as { uid: string; getIdToken: () => Promise<string> } | null,
  loading: false,
  pathname: '/classroom/course/cw_11111111-1111-4111-8111-111111111111',
  search: '',
  context: 'a'.repeat(43),
}));
const workspaceId = 'cw_11111111-1111-4111-8111-111111111111';
const principalId = 'pa_11111111-1111-4111-8111-111111111111';

it('opens the independent device bookmark route inside the signed-in course shell', async () => {
  mocks.pathname = '/classroom/material-bookmarks';
  render(<NuniApp />);
  expect(await screen.findByRole('heading', { name: '此裝置收藏', level: 1 })).toBeTruthy();
  expect(await screen.findByRole('heading', { name: '還沒有收藏的教材' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '回我的課程' }).getAttribute('href')).toBe('/classroom');
  expect(screen.queryByText('找不到這個課程空間')).toBeNull();
});

vi.mock('@/lib/tronClassIntegrationClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/tronClassIntegrationClient')>()),
  createTronClassClient: () => ({ status: mocks.tronClassStatus }),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: mocks.firebaseUser, loading: false, signOutUser: vi.fn() }),
  GuestAuthProvider: ({ children }: { children: unknown }) => children,
}));
vi.mock('./Session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./Session')>()),
  NuniSessionProvider: ({ children }: { children: unknown }) => children,
  useNuniSession: () => ({
    session: mocks.signedIn
      ? { platformAccountId: principalId, context: mocks.context, isPlatformOperator: false }
      : null,
    loading: mocks.loading,
    error: '',
    pendingLogout: false,
    refresh: mocks.refresh,
    logout: vi.fn(),
  }),
  browserRequest: (...args: unknown[]) => mocks.request(...args),
}));
vi.mock('@/features/platform/platformFetch', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/features/platform/platformFetch')>()),
  platformFetch: (...args: unknown[]) => mocks.platformFetch(...args),
}));
vi.mock('./CourseMaterials', async () => {
  const { useClasses } = await import('./CourseUI');
  const { useRef } = await import('react');
  return {
    CourseMaterials: () => {
      const currentClasses = useClasses();
      const classes = useRef(currentClasses).current;
      return (
        <>
          <input aria-label="教材草稿" />
          <button onClick={() => void classes.materials(workspaceId).catch(() => {})}>
            重新讀取教材
          </button>
        </>
      );
    },
  };
});
vi.mock('./CourseQuizzes', () => ({ CourseQuizzes: () => <input aria-label="測驗草稿" /> }));
vi.mock('./AssignmentCard', () => ({ AssignmentCard: () => <p>已保存作業</p> }));

let failure: NuniError | null;
let memberRole = 'owner-teacher';
beforeEach(() => {
  failure = null;
  memberRole = 'owner-teacher';
  mocks.signedIn = true;
  mocks.firebaseUser = null;
  mocks.loading = false;
  mocks.pathname = `/classroom/course/${workspaceId}`;
  mocks.search = '';
  mocks.context = 'a'.repeat(43);
  window.history.replaceState({}, '', mocks.pathname);
  mocks.refresh.mockReset();
  mocks.tronClassStatus.mockReset().mockResolvedValue({ connected: false });
  mocks.platformFetch.mockReset().mockImplementation(async (path: string) => ({
    ok: true,
    status: 200,
    body: path.endsWith('/members')
      ? {
          members: [
            { platformAccountId: 'student-1', displayName: '陳同學', memberRole: 'student' },
          ],
        }
      : path.endsWith('/classroom-sessions')
        ? {
            sessions: [{ id: 'session-1', title: '設計討論', state: 'open', checkedInByMe: false }],
          }
        : { affiliation: null, applications: [], present: [], absent: [], late: [] },
  }));
  mocks.request.mockReset().mockImplementation(async (path: string) => {
    if (failure) throw failure;
    if (path === 'sign-in-options') return { google: true };
    if (path === `class-workspaces/${workspaceId}`)
      return { id: workspaceId, title: '設計專題', state: 'active', memberRole };
    if (path.endsWith('/assignments')) return { assignments: [] };
    if (path.endsWith('/units')) return { units: [] };
    if (path.endsWith('/materials')) return { materials: [] };
    if (path.endsWith('/quizzes')) return { quizzes: [] };
    throw new Error(`Unexpected request: ${path}`);
  });
});

it('offers the all-course gradebook from the classroom list', async () => {
  mocks.pathname = '/classroom';
  window.history.replaceState({}, '', '/classroom');
  mocks.request.mockImplementation(async (path: string) => {
    if (path === 'sign-in-options') return { google: true };
    if (path === 'class-workspaces') return { workspaces: [] };
    throw new Error(`Unexpected request: ${path}`);
  });
  render(<NuniApp />);
  expect((await screen.findByRole('link', { name: '課業成績與回饋' })).getAttribute('href')).toBe(
    '/grades?tab=feedback',
  );
});

it.each([
  { connected: true, label: '開啟玩課雲課務' },
  { connected: false, label: '連接靜宜帳號' },
])('shows the next school action for connected=$connected', async ({ connected, label }) => {
  mocks.pathname = '/classroom';
  mocks.request.mockResolvedValue({ workspaces: [] });
  mocks.tronClassStatus.mockResolvedValue({ connected });
  render(<NuniApp />);
  expect((await screen.findByRole('link', { name: label })).getAttribute('href')).toBe(
    '/tronclass?campus=pu',
  );
});

it.each([
  { code: 'TRONCLASS_DISABLED', visible: false },
  { code: 'TRONCLASS_STORE_UNAVAILABLE', visible: true },
])('shows the TronClass entry according to status error $code', async ({ code, visible }) => {
  mocks.pathname = '/classroom';
  mocks.request.mockImplementation(async (path: string) => {
    if (path === 'sign-in-options') return { google: true, studentId: true, tronClassWorkspace: true };
    if (path === 'class-workspaces') return { workspaces: [] };
    throw new Error(`Unexpected request: ${path}`);
  });
  mocks.tronClassStatus.mockRejectedValue(new TronClassRequestError(code, '', 503));
  await act(async () => {
    render(<NuniApp />);
  });
  expect(mocks.tronClassStatus).toHaveBeenCalled();
  expect(Boolean(screen.queryByRole('link', { name: '開啟玩課雲課務' }))).toBe(visible);
});

it('keeps the invitation draft and focus when a deferred school status hides the school entry', async () => {
  mocks.pathname = '/classroom';
  mocks.request.mockResolvedValue({ workspaces: [] });
  let rejectStatus!: (failure: TronClassRequestError) => void;
  mocks.tronClassStatus.mockReturnValue(
    new Promise((_, reject) => {
      rejectStatus = reject;
    }),
  );
  render(<NuniApp />);
  const disclosure = await screen.findByText('加入或建立 nuni 課程');
  // The summary renders hidden (with the entry already open) until the course list
  // settles; clicking it then would close the entry instead of opening it.
  await waitFor(() => expect(disclosure.hidden).toBe(false));
  expect(disclosure.closest('details')?.open).toBe(false);
  fireEvent.click(disclosure);
  fireEvent.click(screen.getByRole('button', { name: '加入課程' }));
  const input = screen.getByLabelText('邀請碼') as HTMLInputElement;
  const form = input.closest('form');
  fireEvent.change(input, { target: { value: 'ABCDEF' } });
  input.focus();

  await act(async () => rejectStatus(new TronClassRequestError('TRONCLASS_DISABLED', '', 503)));

  expect(screen.queryByRole('heading', { name: '靜宜玩課雲' })).toBeNull();
  expect(screen.getByRole('heading', { name: '先加入你的第一門課' })).toBeTruthy();
  expect(screen.getByLabelText('邀請碼')).toBe(input);
  expect(input.closest('form')).toBe(form);
  expect(input.value).toBe('ABCDEF');
  expect(document.activeElement).toBe(input);
  expect(input.closest('details')?.open).toBe(true);
});

it.each([
  { connection: { connected: true, account: '410000001', expiresAt: '2999-01-01T00:00:00.000Z' }, label: '開啟玩課雲課務' },
  { connection: { connected: true, account: '410000001', expiresAt: '2000-01-01T00:00:00.000Z' }, label: '重新連接靜宜帳號' },
  { connection: { connected: false, account: '410000001', expiresAt: '2000-01-01T00:00:00.000Z' }, label: '重新連接靜宜帳號' },
  { connection: { connected: false, account: null, expiresAt: null }, label: '連接靜宜帳號' },
])('labels the TronClass entry by the current connection: $label', async ({ connection, label }) => {
  mocks.pathname = '/classroom';
  mocks.request.mockResolvedValue({ workspaces: [] });
  mocks.tronClassStatus.mockResolvedValue({ schoolId: 'pu', revision: null, userName: null, studentKey: null, ...connection });
  render(<NuniApp />);
  expect((await screen.findByRole('link', { name: label })).getAttribute('href')).toBe('/tronclass?campus=pu');
});

it.each(
  [
    { pathname: '/classroom', label: '課業成績與回饋', destination: '/grades', tab: 'feedback' },
    { pathname: '/classroom/account', label: '前往我的課程', destination: '/classroom', tab: null },
    {
      pathname: '/classroom/course/invalid',
      label: '回到我的課程',
      destination: '/classroom',
      tab: null,
    },
  ].flatMap((entry) => [
    {
      ...entry,
      scope: 'campus=pu&schoolId=pu&school=PU',
      expectedCampus: { schoolId: 'pu', campus: 'pu', school: 'PU' },
    },
    { ...entry, scope: 'campus=all&schoolId=pu&school=PU', expectedCampus: { campus: 'all' } },
    { ...entry, scope: '', expectedCampus: { schoolId: 'nthu', campus: 'nthu', school: 'NTHU' } },
  ]),
)(
  'preserves the resolved campus at $pathname with scope "$scope"',
  async ({ pathname, label, destination, tab, scope, expectedCampus }) => {
    const saved = JSON.stringify({ schoolId: 'nthu' });
    localStorage.setItem(schoolPreferenceKey(principalId), saved);
    mocks.pathname = pathname;
    mocks.search = `${scope}${scope ? '&' : ''}q=private-course&token=private&returnUrl=%2Fadmin&courses=teaching&task=feedback&section=assistant`;
    window.history.replaceState({}, '', `${pathname}?${mocks.search}#private-draft`);
    mocks.request.mockImplementation(async (path: string) => {
      if (path === 'class-workspaces') return { workspaces: [] };
      if (path === 'memberships') return { memberships: [] };
      throw new Error(`Unexpected request: ${path}`);
    });
    render(
      <SelectedSchoolProvider
        ownerKey={principalId}
        loading={false}
        catalogStatus="ready"
        schools={[
          { id: 'pu', name: '靜宜大學', code: 'PU' },
          { id: 'nthu', name: '國立清華大學', code: 'NTHU' },
        ]}
      >
        <NuniApp />
      </SelectedSchoolProvider>,
    );
    await waitFor(() => {
      const target = new URL(
        screen.getByRole('link', { name: label }).getAttribute('href')!,
        window.location.origin,
      );
      expect(target.pathname).toBe(destination);
      expect(Object.fromEntries(target.searchParams)).toEqual({
        ...(tab ? { tab } : {}),
        ...expectedCampus,
      });
      expect(target.hash).toBe('');
    });
    expect(localStorage.getItem(schoolPreferenceKey(principalId))).toBe(saved);
  },
);

it('keeps the guest course query and linked assignment through Google sign-in', async () => {
  mocks.signedIn = false;
  mocks.search = 'campus=tw-pu';
  const destination = `${mocks.pathname}?${mocks.search}#assignment-cwa_22222222-2222-4222-8222-222222222222`;
  window.history.replaceState({}, '', destination);
  render(<NuniApp />);
  const button = await screen.findByRole('button', { name: '使用 Google 帳號繼續' });
  const form = button.closest('form')!;
  expect(form.method).toBe('post');
  const action = new URL(form.action);
  expect(action.pathname).toBe('/auth/platform/start');
  expect(action.searchParams.get('returnUrl')).toBe(destination);

  const nextDestination = `${mocks.pathname}?${mocks.search}#assignment-cwa_33333333-3333-4333-8333-333333333333`;
  act(() => {
    window.history.replaceState({}, '', nextDestination);
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  expect(new URL(form.action).searchParams.get('returnUrl')).toBe(nextDestination);
});

it.each([
  '/admin',
  '/merchant?application=current#status',
  '/tronclass',
  '/tronclass?campus=pu&courseId=12&homeworkId=51',
])('preserves the explicit task destination %s at the shared sign-in page', async (destination) => {
  mocks.signedIn = false;
  mocks.pathname = '/classroom/login';
  mocks.search = new URLSearchParams({ returnUrl: destination, issue: 'cancelled' }).toString();
  window.history.replaceState({}, '', `${mocks.pathname}?${mocks.search}`);
  render(<NuniApp />);
  const button = await screen.findByRole('button', { name: '使用 Google 帳號繼續' });
  expect(screen.getByText('這次 Google 登入已取消。')).toBeTruthy();
  expect(new URL(button.closest('form')!.action).searchParams.get('returnUrl')).toBe(destination);
});

it.each(['guest', 'school-session'] as const)(
  'keeps school coursework and the timetable accessible without a platform account (%s)',
  async (identity) => {
    mocks.signedIn = false;
    const token = vi.fn(async () => 'unused-school-token');
    mocks.firebaseUser =
      identity === 'school-session' ? { uid: 'school-student', getIdToken: token } : null;
    mocks.pathname = '/classroom';
    mocks.search = 'campus=pu&q=design&courses=studying&task=pending';
    window.history.replaceState({}, '', `${mocks.pathname}?${mocks.search}#course-entry`);
    render(
      <SchoolLmsReadonlyProvider enabled integrationEnabled>
        <NuniApp />
      </SchoolLmsReadonlyProvider>,
    );

    expect(await screen.findByRole('heading', { name: '課程與作業', level: 1 })).toBeTruthy();
    const school = screen.getByRole('link', { name: '開啟玩課雲課程與作業' });
    expect(school.getAttribute('href')).toBe('/tronclass?campus=pu');
    expect(screen.getByRole('link', { name: '開啟課表' }).getAttribute('href')).toBe(
      '/timetable?campus=pu',
    );
    expect(screen.queryByRole('button', { name: '使用 Google 帳號繼續' })).toBeNull();
    expect(screen.queryByText('先加入你的第一門課')).toBeNull();
    expect(screen.queryByLabelText('邀請碼')).toBeNull();
    const login = screen.getByRole('link', { name: '登入 nuni 課程' });
    const destination = new URL(login.getAttribute('href')!, window.location.origin);
    expect(destination.pathname).toBe('/classroom/login');
    expect(destination.searchParams.get('returnUrl')).toBe(
      `${mocks.pathname}?${mocks.search}#course-entry`,
    );
    expect(school.compareDocumentPosition(login) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(mocks.tronClassStatus).not.toHaveBeenCalled();
    expect(mocks.request).not.toHaveBeenCalled();
    expect(token).not.toHaveBeenCalled();
  },
);

it.each([false, true])(
  'uses the selected non-Providence school without reading a Providence binding (platform=%s)',
  async (signedIn) => {
    mocks.signedIn = signedIn;
    mocks.pathname = '/classroom';
    mocks.search = 'campus=nthu';
    mocks.request.mockResolvedValue({ workspaces: [] });
    render(
      <SchoolLmsReadonlyProvider enabled integrationEnabled>
        <NuniApp />
      </SchoolLmsReadonlyProvider>,
    );
    const school = await screen.findByRole('link', { name: '查看學校課程與作業' });
    expect(school.getAttribute('href')).toBe('/school-courses?campus=nthu');
    expect(screen.getByRole('link', { name: '開啟課表' }).getAttribute('href')).toBe(
      '/timetable?campus=nthu',
    );
    expect(screen.queryByRole('link', { name: '連接靜宜帳號' })).toBeNull();
    expect(screen.queryByText('先加入你的第一門課')).toBeNull();
    expect(mocks.tronClassStatus).not.toHaveBeenCalled();
  },
);

it('asks for a campus instead of inventing a school connection at the public course overview', async () => {
  mocks.signedIn = false;
  mocks.pathname = '/classroom';
  mocks.search = 'campus=all';
  render(
    <SchoolLmsReadonlyProvider enabled integrationEnabled>
      <NuniApp />
    </SchoolLmsReadonlyProvider>,
  );
  expect(await screen.findByText('選擇學校，開啟課程與作業。')).toBeTruthy();
  expect(screen.queryByRole('link', { name: /開啟玩課雲|查看學校課程/ })).toBeNull();
  expect(screen.getByRole('link', { name: '開啟課表' }).getAttribute('href')).toBe(
    '/timetable?campus=all',
  );
  expect(mocks.tronClassStatus).not.toHaveBeenCalled();
  expect(mocks.request).not.toHaveBeenCalled();
});

it('retires a pending Providence status when the course overview switches to another campus', async () => {
  mocks.pathname = '/classroom';
  mocks.search = 'campus=pu';
  mocks.request.mockResolvedValue({ workspaces: [] });
  let finish!: (value: { connected: boolean }) => void;
  mocks.tronClassStatus.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const view = render(<NuniApp />);
  await screen.findByText('正在確認校方課程連線…');
  const signal = mocks.tronClassStatus.mock.calls[0][0] as AbortSignal;
  mocks.search = 'campus=nthu';
  view.rerender(<NuniApp />);
  expect(await screen.findByRole('link', { name: '查看學校課程與作業' })).toBeTruthy();
  expect(signal.aborted).toBe(true);
  await act(async () => finish({ connected: true }));
  expect(screen.queryByRole('link', { name: '開啟玩課雲課務' })).toBeNull();
  expect(mocks.tronClassStatus).toHaveBeenCalledTimes(1);
});
it.each(['issue=unknown', 'issue=cancelled&issue=expired', 'issue=__proto__'])(
  'ignores an untrusted login issue while preserving the task: %s',
  async (query) => {
    mocks.signedIn = false;
    mocks.pathname = '/classroom/login';
    mocks.search = `returnUrl=${encodeURIComponent('/classroom/material-bookmarks?campus=pu')}&${query}`;
    window.history.replaceState({}, '', `${mocks.pathname}?${mocks.search}`);
    render(<NuniApp />);
    const form = (await screen.findByRole('button', { name: '使用 Google 帳號繼續' })).closest('form')!;
    expect(screen.queryByRole('alert')).toBeNull();
    expect(new URL(form.action).searchParams.get('returnUrl')).toBe('/classroom/material-bookmarks?campus=pu');
    expect((screen.getByRole('checkbox', { name: /我已閱讀/ }) as HTMLInputElement).checked).toBe(false);
  },
);

it('keeps a draft while moving between course panels with mouse and keyboard', async () => {
  render(<NuniApp />);
  await screen.findByRole('heading', { name: '設計專題' });
  fireEvent.click(screen.getByRole('tab', { name: '教材' }));
  fireEvent.change(screen.getByLabelText('教材草稿'), { target: { value: '尚未發布的內容' } });
  fireEvent.keyDown(screen.getByRole('tab', { name: '教材' }), { key: 'End' });
  expect(screen.getByRole('tab', { name: '名冊' }).getAttribute('aria-selected')).toBe('true');
  expect(document.activeElement).toBe(screen.getByRole('tab', { name: '名冊' }));
  fireEvent.keyDown(screen.getByRole('tab', { name: '名冊' }), { key: 'Home' });
  expect((screen.getByLabelText('教材草稿') as HTMLInputElement).value).toBe('尚未發布的內容');
});

it('preserves an unsaved draft after a temporary refresh failure and recovers on retry', async () => {
  render(<NuniApp />);
  await screen.findByRole('heading', { name: '設計專題' });
  fireEvent.click(screen.getByRole('tab', { name: '教材' }));
  fireEvent.change(screen.getByLabelText('教材草稿'), { target: { value: '保留草稿' } });
  failure = new NuniError(503, 'UPSTREAM_UNAVAILABLE');
  fireEvent.click(screen.getByRole('button', { name: '更新內容' }));
  await screen.findByRole('alert');
  expect((screen.getByLabelText('教材草稿') as HTMLInputElement).value).toBe('保留草稿');
  failure = null;
  fireEvent.click(screen.getByRole('button', { name: '更新內容' }));
  await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
  expect((screen.getByLabelText('教材草稿') as HTMLInputElement).value).toBe('保留草稿');
});

it.each([401, 403, 404])(
  'removes course data and drafts when refresh denies access with %i',
  async (status) => {
    render(<NuniApp />);
    await screen.findByRole('heading', { name: '設計專題' });
    fireEvent.click(screen.getByRole('tab', { name: '教材' }));
    fireEvent.change(screen.getByLabelText('教材草稿'), { target: { value: '私人草稿' } });
    failure = new NuniError(status, 'ACCESS_DENIED');
    fireEvent.click(screen.getByRole('button', { name: '更新內容' }));
    await screen.findByRole('alert');
    expect(screen.queryByRole('heading', { name: '設計專題' })).toBeNull();
    expect(screen.queryByLabelText('教材草稿')).toBeNull();
    expect(within(screen.getByRole('alert')).getByRole('button', { name: '重試' })).toBeTruthy();
  },
);

it('does not restore course data from an earlier refresh after a nested read denies access', async () => {
  render(<NuniApp />);
  await screen.findByRole('heading', { name: '設計專題' });
  fireEvent.click(screen.getByRole('tab', { name: '教材' }));
  let finish!: (value: unknown) => void;
  mocks.request.mockImplementation(async (path: string) => {
    if (path.endsWith('/materials')) throw new NuniError(403, 'ACCESS_DENIED');
    if (path.endsWith('/assignments')) return { assignments: [] };
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  fireEvent.click(screen.getByRole('button', { name: '更新內容' }));
  fireEvent.click(screen.getByRole('button', { name: '重新讀取教材' }));
  await screen.findByRole('alert');
  expect(screen.queryByRole('heading', { name: '設計專題' })).toBeNull();
  await act(async () =>
    finish({ id: workspaceId, title: '設計專題', state: 'active', memberRole: 'owner-teacher' }),
  );
  expect(screen.queryByRole('heading', { name: '設計專題' })).toBeNull();
  expect(screen.queryByLabelText('教材草稿')).toBeNull();
});

it('clears course data when a retained child client loses access after a completed parent refresh', async () => {
  render(<NuniApp />);
  await screen.findByRole('heading', { name: '設計專題' });
  fireEvent.click(screen.getByRole('button', { name: '更新內容' }));
  await waitFor(() => expect(screen.getByRole('button', { name: '更新內容' })).toBeTruthy());
  fireEvent.click(screen.getByRole('tab', { name: '教材' }));
  failure = new NuniError(403, 'ACCESS_DENIED');
  fireEvent.click(screen.getByRole('button', { name: '重新讀取教材' }));
  await screen.findByRole('alert');
  expect(screen.queryByRole('heading', { name: '設計專題' })).toBeNull();
});

it('clears course data when the parent invite mutation loses access', async () => {
  render(<NuniApp />);
  await screen.findByRole('heading', { name: '設計專題' });
  fireEvent.click(screen.getByRole('tab', { name: '作業' }));
  failure = new NuniError(403, 'ACCESS_DENIED');
  fireEvent.click(screen.getByRole('button', { name: '產生邀請碼' }));
  await screen.findByRole('alert');
  expect(screen.queryByRole('heading', { name: '設計專題' })).toBeNull();
  expect(screen.queryByRole('button', { name: '產生邀請碼' })).toBeNull();
});

it('allows a co-teacher to publish work without offering the owner-only invite action', async () => {
  memberRole = 'co-teacher';
  render(<NuniApp />);
  await screen.findByRole('heading', { name: '設計專題' });
  expect(screen.getAllByText('發布作業').length).toBeGreaterThan(0);
  expect(screen.queryByRole('button', { name: '產生邀請碼' })).toBeNull();
  expect(screen.queryByRole('heading', { name: '邀請學生' })).toBeNull();
});

it('opens linked quizzes on initial load and follows same-course task history without losing drafts', async () => {
  window.history.replaceState(
    {},
    '',
    `${mocks.pathname}#quiz-cwq_11111111-1111-4111-8111-111111111111`,
  );
  render(<NuniApp />);
  await waitFor(() =>
    expect(screen.getByRole('tab', { name: '測驗' }).getAttribute('aria-selected')).toBe('true'),
  );
  fireEvent.change(screen.getByLabelText('測驗草稿'), { target: { value: '我的作答' } });
  act(() => {
    window.location.hash = '#assignment-cwa_11111111-1111-4111-8111-111111111111';
    window.dispatchEvent(new HashChangeEvent('hashchange'));
  });
  await waitFor(() =>
    expect(screen.getByRole('tab', { name: '作業' }).getAttribute('aria-selected')).toBe('true'),
  );
  fireEvent.click(screen.getByRole('tab', { name: '測驗' }));
  expect((screen.getByLabelText('測驗草稿') as HTMLInputElement).value).toBe('我的作答');
});

it('hydrates a logged-in course hash against the server loading markup', async () => {
  mocks.signedIn = false;
  mocks.loading = true;
  window.history.replaceState(
    {},
    '',
    `${mocks.pathname}#material-cwm_11111111-1111-4111-8111-111111111111`,
  );
  const app = <NuniApp />;
  const container = document.createElement('div');
  container.innerHTML = renderToString(app);
  document.body.append(container);
  expect(container.textContent).toContain('正在確認登入狀態…');
  mocks.signedIn = true;
  mocks.loading = false;
  const onRecoverableError = vi.fn();
  let root: Root | undefined;
  try {
    await act(async () => {
      root = hydrateRoot(container, app, { onRecoverableError });
    });
    expect(onRecoverableError).not.toHaveBeenCalled();
    await screen.findByRole('heading', { name: '設計專題' });
    await waitFor(() =>
      expect(screen.getByRole('tab', { name: '教材' }).getAttribute('aria-selected')).toBe('true'),
    );
  } finally {
    await act(async () => root?.unmount());
    container.remove();
  }
});

it('restores a named panel from the address and retains the course-list search when returning', async () => {
  window.history.replaceState(
    {},
    '',
    `${mocks.pathname}?campus=tw-pu&q=design&courses=studying&task=pending&view=materials`,
  );
  render(<NuniApp />);
  await screen.findByRole('heading', { name: '設計專題' });
  expect(screen.getByRole('tab', { name: '教材' }).getAttribute('aria-selected')).toBe('true');
  const returnUrl = new URL(
    screen.getByRole('link', { name: '我的課程' }).getAttribute('href')!,
    'https://campus.local',
  );
  expect(returnUrl.pathname).toBe('/classroom');
  expect(Object.fromEntries(returnUrl.searchParams)).toEqual({
    q: 'design',
    courses: 'studying',
    task: 'pending',
    campus: 'tw-pu',
  });
  fireEvent.click(screen.getByRole('tab', { name: '作業' }));
  expect(new URLSearchParams(window.location.search).get('view')).toBe('assignments');
  expect(new URLSearchParams(window.location.search).get('q')).toBe('design');
  expect(new URLSearchParams(window.location.search).get('campus')).toBe('tw-pu');
});

it('allows an explicit panel change after a task link and restores panels through browser history', async () => {
  const linked = `${mocks.pathname}?campus=tw-pu&view=materials#assignment-cwa_11111111-1111-4111-8111-111111111111`;
  window.history.replaceState({}, '', linked);
  render(<NuniApp />);
  await screen.findByRole('heading', { name: '設計專題' });
  expect(screen.getByRole('tab', { name: '作業' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(screen.getByRole('tab', { name: '教材' }));
  expect(screen.getByRole('tab', { name: '教材' }).getAttribute('aria-selected')).toBe('true');
  expect(window.location.hash).toBe('');
  fireEvent.change(screen.getByLabelText('教材草稿'), { target: { value: '還在閱讀與整理' } });
  act(() => {
    window.history.replaceState({}, '', linked);
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(screen.getByRole('tab', { name: '作業' }).getAttribute('aria-selected')).toBe('true');
  act(() => {
    window.history.replaceState({}, '', `${mocks.pathname}?campus=tw-pu&view=materials`);
    window.dispatchEvent(new PopStateEvent('popstate'));
  });
  expect(screen.getByRole('tab', { name: '教材' }).getAttribute('aria-selected')).toBe('true');
  expect((screen.getByLabelText('教材草稿') as HTMLInputElement).value).toBe('還在閱讀與整理');
});

it('preserves an unrelated fragment while changing a panel and ignores invalid panel values', async () => {
  window.history.replaceState({}, '', `${mocks.pathname}?campus=tw-pu&view=invalid#week`);
  render(<NuniApp />);
  await screen.findByRole('heading', { name: '設計專題' });
  expect(screen.getByRole('tab', { name: '學習路徑' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(screen.getByRole('tab', { name: '教材' }));
  expect(window.location.hash).toBe('#week');
  expect(new URLSearchParams(window.location.search).get('view')).toBe('materials');
});

it('retains the selected agenda course when returning from an assignment link', async () => {
  window.history.replaceState(
    {},
    '',
    `${mocks.pathname}?campus=tw-pu&task=pending&taskCourse=${workspaceId}&view=assignments#assignment-cwa_11111111-1111-4111-8111-111111111111`,
  );
  render(<NuniApp />);
  await screen.findByRole('heading', { name: '設計專題' });
  const href = screen.getByRole('link', { name: '我的課程' }).getAttribute('href')!;
  const back = new URL(href, 'https://campus.local');
  expect(back.pathname).toBe('/classroom');
  expect(back.searchParams.get('taskCourse')).toBe(workspaceId);
  expect(back.searchParams.get('task')).toBe('pending');
  expect(back.searchParams.get('campus')).toBe('tw-pu');
  expect(back.searchParams.has('view')).toBe(false);
  expect(back.hash).toBe('');
  fireEvent.click(screen.getByRole('tab', { name: '教材' }));
  expect(new URLSearchParams(window.location.search).get('taskCourse')).toBe(workspaceId);
});

it('opens the correct course panel when following an activity from the chapter outline', async () => {
  const taskId = 'cwa_55555555-5555-4555-8555-555555555555';
  mocks.request.mockImplementation(async (path: string) => {
    if (path === `class-workspaces/${workspaceId}`)
      return { id: workspaceId, title: '設計專題', state: 'active', memberRole: 'student' };
    if (path.endsWith('/assignments'))
      return {
        assignments: [
          {
            id: taskId,
            workspaceId,
            title: '介面設計練習',
            instructions: '完成畫面練習',
            state: 'open',
            createdAt: '2026-10-20T00:00:00Z',
            dueAt: '2026-10-30T12:00:00+08:00',
            closedAt: null,
            unitId: null,
            unitTitle: null,
            submissionCount: 0,
            mySubmission: null,
          },
        ],
      };
    if (path.endsWith('/units')) return { units: [] };
    if (path.endsWith('/materials/page')) return { materials: [], nextCursor: null };
    if (path.endsWith('/quizzes')) return { quizzes: [] };
    if (path.endsWith('/materials')) return { materials: [] };
    throw new Error(`Unexpected request: ${path}`);
  });
  render(<NuniApp />);
  const outlineLink = await within(
    await screen.findByRole('tabpanel', { name: '學習路徑' }),
  ).findByRole('link', { name: /介面設計練習/ });
  expect(screen.getByRole('tab', { name: '學習路徑' }).getAttribute('aria-selected')).toBe('true');
  fireEvent.click(outlineLink);
  expect(screen.getByRole('tab', { name: '作業' }).getAttribute('aria-selected')).toBe('true');
});

it('never displays or reads a roster for a student, including a teacher-only panel URL', async () => {
  memberRole = 'student';
  window.history.replaceState({}, '', `${mocks.pathname}?view=members`);
  render(<NuniApp />);
  await screen.findByRole('heading', { name: '設計專題' });
  expect(screen.queryByRole('tab', { name: '名冊' })).toBeNull();
  expect(screen.getByRole('tab', { name: '作業' }).getAttribute('aria-selected')).toBe('true');
  expect(mocks.platformFetch).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('tab', { name: '點名' }));
  await screen.findByRole('button', { name: '簽到' });
  expect(mocks.platformFetch.mock.calls.some(([path]) => /\/(members|roster)$/.test(path))).toBe(
    false,
  );
});

it.each(['owner-teacher', 'co-teacher'])('shows the course roster for %s', async (role) => {
  memberRole = role;
  render(<NuniApp />);
  fireEvent.click(await screen.findByRole('tab', { name: '名冊' }));
  await screen.findByText('陳同學');
  expect(mocks.platformFetch).toHaveBeenCalledWith(
    `class-workspaces/${workspaceId}/members`,
    'GET',
    undefined,
    mocks.context,
  );
  fireEvent.click(screen.getByRole('tab', { name: '點名' }));
  await waitFor(() =>
    expect(mocks.platformFetch).toHaveBeenCalledWith(
      `class-workspaces/${workspaceId}/classroom-sessions/session-1/roster`,
      'GET',
      undefined,
      mocks.context,
    ),
  );
});

it('removes the roster when refreshed membership becomes student', async () => {
  render(<NuniApp />);
  fireEvent.click(await screen.findByRole('tab', { name: '名冊' }));
  await screen.findByText('陳同學');
  memberRole = 'student';
  fireEvent.click(screen.getByRole('button', { name: '更新內容' }));
  await waitFor(() => expect(screen.queryByRole('tab', { name: '名冊' })).toBeNull());
  expect(screen.queryByText('陳同學')).toBeNull();
  expect(screen.getByRole('tab', { name: '作業' }).getAttribute('aria-selected')).toBe('true');
});

it('clears the course immediately after the roster endpoint denies access', async () => {
  mocks.platformFetch.mockResolvedValue({
    ok: false,
    status: 403,
    body: { error: 'ACCESS_DENIED' },
  });
  render(<NuniApp />);
  fireEvent.click(await screen.findByRole('tab', { name: '名冊' }));
  await screen.findByRole('alert');
  expect(screen.queryByRole('heading', { name: '設計專題' })).toBeNull();
  expect(screen.queryByRole('tab', { name: '名冊' })).toBeNull();
});

it('ignores a previous account roster response after the account context changes', async () => {
  let finish!: (value: unknown) => void;
  mocks.platformFetch.mockImplementation((path: string) =>
    path.endsWith('/members')
      ? new Promise((resolve) => {
          finish = resolve;
        })
      : Promise.resolve({ ok: true, status: 200, body: { affiliation: null, applications: [] } }),
  );
  const view = render(<NuniApp />);
  fireEvent.click(await screen.findByRole('tab', { name: '名冊' }));
  await screen.findByText('正在讀取課程名冊…');
  mocks.context = 'b'.repeat(43);
  memberRole = 'student';
  view.rerender(<NuniApp />);
  await waitFor(() => expect(screen.queryByRole('tab', { name: '名冊' })).toBeNull());
  await act(async () =>
    finish({
      ok: true,
      status: 200,
      body: {
        members: [{ platformAccountId: 'old-person', displayName: '上一個帳號的學生' }],
      },
    }),
  );
  expect(screen.queryByText('上一個帳號的學生')).toBeNull();
});

it('retains a newly-created course invite code in the unified course page', async () => {
  mocks.search = 'invite=JOIN123';
  window.history.replaceState({}, '', `${mocks.pathname}?${mocks.search}`);
  render(<NuniApp />);
  fireEvent.click(await screen.findByRole('tab', { name: '作業' }));
  expect(screen.getByText('JOIN123')).toBeTruthy();
});

it.each(['affiliation', 'affiliation-applications'])(
  'clears the course as soon as %s reports a changed session while other reads remain pending',
  async (resource) => {
    mocks.platformFetch.mockImplementation((path: string) =>
      path.endsWith(`/${resource}`)
        ? Promise.resolve({ ok: false, status: 409, body: { error: 'SESSION_CHANGED' } })
        : new Promise(() => {}),
    );
    render(<NuniApp />);
    fireEvent.click(await screen.findByRole('tab', { name: '名冊' }));
    await screen.findByRole('alert');
    expect(screen.queryByRole('heading', { name: '設計專題' })).toBeNull();
    expect(screen.queryByRole('tab', { name: '名冊' })).toBeNull();
  },
);

it.each(['success', 'failure'] as const)(
  'ignores an old account invite %s after switching accounts',
  async (outcome) => {
    const original = mocks.request.getMockImplementation()!;
    let resolveInvite!: (value: unknown) => void;
    let rejectInvite!: (failure: unknown) => void;
    mocks.request.mockImplementation((path: string, ...args: unknown[]) =>
      path.endsWith('/invites')
        ? new Promise((resolve, reject) => {
            resolveInvite = resolve;
            rejectInvite = reject;
          })
        : original(path, ...args),
    );
    const view = render(<NuniApp />);
    fireEvent.click(await screen.findByRole('tab', { name: '作業' }));
    fireEvent.click(screen.getByRole('button', { name: '產生邀請碼' }));
    mocks.context = 'b'.repeat(43);
    view.rerender(<NuniApp />);
    await screen.findByRole('heading', { name: '設計專題' });
    await act(async () => {
      if (outcome === 'success') resolveInvite({ code: 'PRIVATE1' });
      else rejectInvite(new NuniError(503, 'UPSTREAM_UNAVAILABLE'));
    });
    expect(screen.queryByText('PRIVATE1')).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
  },
);

it('hides the previous invite code when the owner role is removed', async () => {
  mocks.search = 'invite=PRIVATE1';
  window.history.replaceState({}, '', `${mocks.pathname}?${mocks.search}&view=assignments`);
  render(<NuniApp />);
  await screen.findByText('PRIVATE1');
  memberRole = 'co-teacher';
  fireEvent.click(screen.getByRole('button', { name: '更新內容' }));
  await waitFor(() => expect(screen.queryByText('PRIVATE1')).toBeNull());
  expect(screen.queryByRole('button', { name: '產生邀請碼' })).toBeNull();
});

it('withholds learning metrics and receipt time when only the parent assignment refresh fails', async () => {
  memberRole = 'student';
  let assignmentsFailed = false;
  mocks.request.mockImplementation(async (path: string) => {
    if (path === `class-workspaces/${workspaceId}`)
      return { id: workspaceId, title: '設計專題', state: 'active', memberRole };
    if (path.endsWith('/assignments')) {
      if (assignmentsFailed) throw new NuniError(500, 'TEMPORARY');
      return { assignments: [] };
    }
    if (path.endsWith('/units')) return { units: [] };
    if (path.endsWith('/materials/page')) return { materials: [], nextCursor: null };
    if (path.endsWith('/quizzes')) return { quizzes: [] };
    return {};
  });
  render(<NuniApp />);
  await screen.findByRole('heading', { name: '設計專題' });
  fireEvent.click(screen.getByRole('tab', { name: '學習路徑' }));
  await screen.findByText('已繳交或作答');
  assignmentsFailed = true;
  fireEvent.click(screen.getByRole('button', { name: '更新內容' }));
  await screen.findByText(/已保留目前內容/);
  await screen.findByText(/進度未知：清單未齊/);
  expect(screen.queryByText('已繳交或作答')).toBeNull();
  expect(screen.getByText(/來源：nuni 課程 · 本次讀取：尚未確認/)).toBeTruthy();
  assignmentsFailed = false;
  fireEvent.click(screen.getByRole('button', { name: '更新內容' }));
  await screen.findByText('已繳交或作答');
});

it('離開作業分頁停止自動作業讀取，回作業才補讀', async () => {
  const view = render(<NuniApp />);
  await screen.findByRole('heading', { name: '設計專題' });
  fireEvent.click(screen.getByRole('tab', { name: '作業' }));
  await act(async () => {});
  vi.useFakeTimers();
  try {
    fireEvent.click(screen.getByRole('tab', { name: '教材' }));
    await act(async () => {});
    const before = mocks.request.mock.calls.filter(([path]) =>
      path.endsWith('/assignments'),
    ).length;
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30000);
    });
    expect(mocks.request.mock.calls.filter(([path]) => path.endsWith('/assignments'))).toHaveLength(
      before,
    );
    await act(async () => {
      fireEvent.click(screen.getByRole('tab', { name: '作業' }));
    });
    expect(mocks.request.mock.calls.filter(([path]) => path.endsWith('/assignments'))).toHaveLength(
      before + 1,
    );
    view.unmount();
  } finally {
    vi.useRealTimers();
  }
});

it('合成發布經共用寫入與輪詢後約一分鐘內出現在學生畫面', async () => {
  memberRole = 'student';
  const original = mocks.request.getMockImplementation()!;
  let assignments: unknown[] = [];
  mocks.request.mockImplementation(
    async (path: string, context: string, input?: Record<string, unknown>) => {
      if (!path.endsWith('/assignments')) return original(path, context, input);
      await new Promise((resolve) => setTimeout(resolve, input ? 200 : 300));
      if (!input) return { assignments };
      const item = {
        ...input,
        id: 'cwa_22222222-2222-4222-8222-222222222222',
        workspaceId,
        state: 'open',
        createdAt: '2026-01-01T00:00:00.000Z',
        closedAt: null,
        unitId: null,
        unitTitle: null,
        submissionCount: 0,
        mySubmission: null,
      };
      assignments = [item];
      return item;
    },
  );
  const view = render(<NuniApp />);
  await screen.findByRole('heading', { name: '設計專題' });
  vi.useFakeTimers();
  try {
    fireEvent.click(screen.getByRole('tab', { name: '作業' }));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300);
    });
    const { createNuniClasses } = await import('@campus/shared/src/nuni');
    const teacher = createNuniClasses(
      (path, input) => mocks.request(path, 'teacher', input),
      principalId,
    );
    const started = Date.now();
    const write = teacher.createAssignment(workspaceId, {
      title: '跨端新發布作業',
      instructions: '合成內容',
      dueAt: null,
      idempotencyKey: 'synthetic-publication',
    });
    const assignmentReads = () =>
      mocks.request.mock.calls.filter(([path, , input]) => path.endsWith('/assignments') && !input)
        .length;
    const beforePoll = assignmentReads();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(200);
      await write;
    });
    expect(screen.queryAllByRole('link', { name: /跨端新發布作業/ })).toHaveLength(0);
    // 成功讀取後等候 60 秒才輪詢；直接驗證邊界，避免逐小步推進的執行成本。
    await act(async () => {
      await vi.advanceTimersByTimeAsync(59799);
    });
    expect(assignmentReads()).toBe(beforePoll);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(assignmentReads()).toBe(beforePoll + 1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(299);
    });
    expect(screen.queryAllByRole('link', { name: /跨端新發布作業/ })).toHaveLength(0);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(
      within(screen.getByRole('navigation', { name: '跳到作業' })).getByRole('link', {
        name: /跨端新發布作業/,
      }),
    ).toBeTruthy();
    expect(Date.now() - started).toBeLessThanOrEqual(61000);
    expect(Date.now() - started).toBe(60300);
  } finally {
    view.unmount();
    vi.useRealTimers();
  }
});

it('keeps school coursework primary when the native course list is empty', async () => {
  mocks.pathname = '/classroom';
  mocks.request.mockResolvedValue({ workspaces: [] });
  mocks.tronClassStatus.mockResolvedValue({ connected: true });
  render(<NuniApp />);
  const school = await screen.findByRole('link', { name: '開啟玩課雲課務' });
  expect(screen.getAllByRole('heading', { level: 1 }).map((item) => item.textContent)).toEqual([
    '我的課程',
  ]);
  expect(screen.queryByText('先加入你的第一門課')).toBeNull();
  expect(screen.queryByText('請向授課老師索取邀請碼。')).toBeNull();
  const native = screen.getByText('加入或建立 nuni 課程').closest('details')!;
  expect(native.open).toBe(false);
  expect(school.compareDocumentPosition(native) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(screen.getByRole('link', { name: '查看收藏的教材' }).getAttribute('href')).toBe(
    '/classroom/material-bookmarks',
  );
});

it('does not treat an unresolved school connection as having no courses', async () => {
  mocks.pathname = '/classroom';
  mocks.request.mockResolvedValue({ workspaces: [] });
  let finish!: (value: { connected: boolean }) => void;
  mocks.tronClassStatus.mockReturnValue(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  render(<NuniApp />);
  await screen.findByText('正在確認校方課程連線…');
  await waitFor(() => expect(screen.getByText('加入或建立 nuni 課程')).toBeTruthy());
  expect(screen.queryByText('先加入你的第一門課')).toBeNull();
  expect(screen.queryByRole('link', { name: '連接靜宜帳號' })).toBeNull();
  await act(async () => finish({ connected: true }));
  expect(screen.getByRole('link', { name: '開啟玩課雲課務' })).toBeTruthy();
});

it('keeps native course onboarding when the school integration is unavailable', async () => {
  mocks.pathname = '/classroom';
  mocks.request.mockResolvedValue({ workspaces: [] });
  mocks.tronClassStatus.mockRejectedValue(new TronClassRequestError('TRONCLASS_DISABLED', '', 503));
  render(<NuniApp />);
  expect(await screen.findByRole('heading', { name: '先加入你的第一門課' })).toBeTruthy();
  expect(screen.getByText('加入或建立 nuni 課程').hasAttribute('hidden')).toBe(true);
  expect(screen.getByRole('button', { name: '加入課程' })).toBeTruthy();
});

it('keeps the way back to the course list usable while a course loads', async () => {
  mocks.request.mockImplementation((path: string) =>
    path === `class-workspaces/${workspaceId}` ? new Promise(() => {}) : Promise.resolve({}),
  );
  render(<NuniApp />);
  await waitFor(() =>
    expect(
      screen.getAllByRole('status').some((node) => node.textContent?.includes('正在讀取課程內容…')),
    ).toBe(true),
  );
  const back = screen.getByRole('link', { name: /我的課程/ });
  expect(back.getAttribute('href')).toBe('/classroom');
  // The skeleton already has the header's shape; there is no interim title.
  expect(screen.queryByRole('heading', { level: 1 })).toBeNull();
});
