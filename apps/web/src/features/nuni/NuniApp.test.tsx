vi.mock('@/components/SchoolSelector', () => ({ SchoolSelector: () => null }));
vi.mock('@/components/PWAInstallBanner', () => ({ PWAInstallBanner: () => null }));
vi.mock('@/components/AppHeader', () => ({ AppHeader: () => <header>nuni</header> }));
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NuniError } from '@campus/shared/src/nuni';
import {
  SelectedSchoolProvider,
  schoolPreferenceKey,
} from '@/components/SelectedSchoolProvider';
import { TronClassConnectProvider } from '@/components/TronClassConnectProvider';
import { NuniApp } from './NuniApp';
import { TronClassRequestError } from '@/lib/tronClassIntegrationClient';
import type { TronClassConnection, TronClassCourseIndex } from '@/lib/tronClassIntegrationTypes';
import { clearTronClassSnapshotContinuity, publishTronClassSnapshot } from '@/lib/tronClassSnapshotContinuity';
import { clearTronClassTimetableSnapshots } from '@/lib/tronClassTimetableSnapshot';

const mocks = vi.hoisted(() => ({
  request: vi.fn(),
  tronClassStatus: vi.fn(),
  tronClassCourses: vi.fn(),
  tronClassSync: vi.fn(),
  courseworkRevision: undefined as string | undefined,
  platformFetch: vi.fn(),
  refresh: vi.fn(),
  signedIn: true,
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
  expect(await screen.findByRole('heading', { name: '收藏的教材', level: 1 })).toBeTruthy();
  expect(await screen.findByRole('heading', { name: '還沒有收藏的教材' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '回我的課程' }).getAttribute('href')).toBe('/classroom');
  expect(screen.queryByText('找不到這個課程空間')).toBeNull();
});

vi.mock('@/lib/tronClassIntegrationClient', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/tronClassIntegrationClient')>()),
  createTronClassClient: () => ({ status: mocks.tronClassStatus, courses: mocks.tronClassCourses, sync: mocks.tronClassSync }),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => mocks.pathname,
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(mocks.search),
}));
vi.mock('@/components/AuthGuard', () => ({
  useOptionalAuth: () => null,
  useAuth: () => ({ user: null, loading: false, signOutUser: vi.fn() }),
  GuestAuthProvider: ({ children }: { children: unknown }) => children,
}));
vi.mock('./Session', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./Session')>()),
  NuniSessionProvider: ({ children }: { children: unknown }) => children,
  useOptionalNuniSession: () => ({
    session: mocks.signedIn ? {
      platformAccountId: principalId,
      context: mocks.context,
      isPlatformOperator: false,
      ...(mocks.courseworkRevision ? { courseworkRevision: mocks.courseworkRevision } : {}),
    } : null,
    loading: mocks.loading, pendingLogout: false, error: '', refresh: mocks.refresh, logout: vi.fn(),
  }),
  useNuniSession: () => ({
    session: mocks.signedIn
      ? { platformAccountId: principalId, context: mocks.context, courseworkRevision: mocks.courseworkRevision, isPlatformOperator: false }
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
  clearTronClassTimetableSnapshots();
  failure = null;
  memberRole = 'owner-teacher';
  mocks.signedIn = true;
  mocks.loading = false;
  mocks.pathname = `/classroom/course/${workspaceId}`;
  mocks.search = '';
  mocks.context = 'a'.repeat(43);
  window.history.replaceState({}, '', mocks.pathname);
  mocks.refresh.mockReset();
  mocks.tronClassStatus.mockReset().mockResolvedValue({ connected: false });
  mocks.tronClassCourses.mockReset().mockResolvedValue({ courses: [], partial: false, errors: [] });
  mocks.tronClassSync.mockReset();
  mocks.courseworkRevision = undefined;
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

afterEach(() => {
  cleanup();
  clearTronClassTimetableSnapshots();
});

/** Academic nav TronClass link is gated; eligible 靜宜 + workspace tests wrap the provider. */
function renderEligiblePuStudentApp() {
  mocks.signedIn = true;
  mocks.search = mocks.search.includes('campus=') ? mocks.search : 'campus=pu';
  window.history.replaceState(
    {},
    '',
    `${mocks.pathname}${mocks.search ? `?${mocks.search}` : ''}`,
  );
  return render(
    <SelectedSchoolProvider
      ownerKey={principalId}
      loading={false}
      catalogStatus="ready"
      schools={[{ id: 'pu', name: '靜宜大學', code: 'PU' }]}
    >
      <TronClassConnectProvider enabled={true}>
        <NuniApp />
      </TronClassConnectProvider>
    </SelectedSchoolProvider>,
  );
}

it('offers grades and credits from the classroom list (Figma M05)', async () => {
  mocks.pathname = '/classroom';
  window.history.replaceState({}, '', '/classroom');
  mocks.request.mockImplementation(async (path: string) => {
    if (path === 'sign-in-options') return { google: true };
    if (path === 'class-workspaces') return { workspaces: [] };
    throw new Error(`Unexpected request: ${path}`);
  });
  render(<NuniApp />);
  expect((await screen.findByRole('link', { name: '成績與學分' })).getAttribute('href')).toBe('/grades');
  expect(screen.getByRole('link', { name: '課業成績與回饋' }).getAttribute('href')).toBe('/grades?tab=feedback');
  // The 課程／待辦／課表 switch replaces the academic strip on this page.
  expect(screen.getByRole('navigation', { name: '課務工作區' })).toBeTruthy();
  expect(screen.queryByRole('navigation', { name: '課務導覽' })).toBeNull();
});

it('offers one compact way in on the signed-out course list and keeps the list address', async () => {
  mocks.signedIn = false;
  mocks.pathname = '/classroom';
  mocks.search = 'q=design&courses=studying';
  window.history.replaceState({}, '', '/classroom?q=design&courses=studying');
  render(<NuniApp />);
  const prompt = await screen.findByRole('region', { name: '登入後查看你的課程' });
  expect(within(prompt).getByRole('heading', { level: 1 })).toBeTruthy();
  const links = within(prompt).getAllByRole('link');
  expect(links).toHaveLength(1);
  const login = new URL(links[0].getAttribute('href')!, 'https://campus.local');
  expect(links[0].textContent).toBe('登入');
  expect(login.pathname).toBe('/login');
  expect(login.searchParams.get('returnUrl')).toBe('/classroom?q=design&courses=studying');
  // The course list never asks for data while signed out.
  expect(mocks.request).not.toHaveBeenCalledWith('class-workspaces', expect.anything());
  expect(screen.queryByRole('link', { name: '玩課雲課程' })).toBeNull();
  expect(screen.queryByRole('link', { name: '連接 TronClass' })).toBeNull();
  expect(screen.queryByRole('link', { name: '連接靜宜玩課雲' })).toBeNull();
  expect(screen.queryByRole('link', { name: 'TronClass 點名' })).toBeNull();
});

it('shows verified school courses in the shared directory before coursework finishes', async () => {
  mocks.pathname = '/classroom';
  mocks.courseworkRevision = 'a'.repeat(32);
  mocks.request.mockResolvedValue({ workspaces: [] });
  mocks.tronClassStatus.mockResolvedValue({ schoolId: 'pu', connected: true, revision: mocks.courseworkRevision,
    userName: '測試學生', account: 'student', expiresAt: new Date(Date.now() + 60_000).toISOString() });
  mocks.tronClassCourses.mockResolvedValue({ kind: 'course-index', revision: mocks.courseworkRevision,
    fetchedAt: new Date().toISOString(), courses: [{ id: 101, name: '資料庫設計', schedule: '週二 10:00',
      teachers: [], code: '', status: 'ongoing', semester: null, href: 'https://tronclass.pu.edu.tw/course/101/content' }],
    partial: false, errors: [] });
  mocks.tronClassSync.mockReturnValue(new Promise(() => {}));

  renderEligiblePuStudentApp();

  const course = await screen.findByRole('link', { name: '資料庫設計 週二 10:00' });
  expect(course.getAttribute('href')).toBe('/classroom/school/101?campus=pu');
  expect(screen.getAllByRole('heading', { name: '課程列表' })).toHaveLength(1);
  expect(screen.queryByRole('region', { name: 'TronClass 課表' })).toBeNull();
  expect(mocks.tronClassCourses).toHaveBeenCalledWith(expect.any(AbortSignal), mocks.courseworkRevision);
  expect(mocks.tronClassSync).toHaveBeenCalledExactlyOnceWith(undefined, expect.any(AbortSignal), mocks.courseworkRevision, true);
  expect(screen.getAllByRole('main')).toHaveLength(1);
});

it('upgrades a homework-only home snapshot for material search and refreshes the same overview', async () => {
  mocks.pathname = '/classroom';
  const revision = 'b'.repeat(32);
  mocks.courseworkRevision = revision;
  mocks.request.mockResolvedValue({ workspaces: [] });
  mocks.tronClassStatus.mockResolvedValue({ schoolId: 'pu', connected: true, revision, expiresAt: null });
  const scope = { kind: 'platform', accountId: principalId, context: mocks.context, schoolId: 'pu' } as const;
  const cached = {
    revision, fetchedAt: new Date(Date.now() - 1_000).toISOString(), partial: false, errors: [],
    courses: [{ id: 101, name: '資料庫設計', teachers: [], code: '', status: 'ongoing', semester: null,
      href: '', courseRole: 'student' as const, studentAuthorized: true }],
    homework: [], materials: [], announcements: [],
  };
  expect(publishTronClassSnapshot(scope, revision, cached, 'all')).toBe(true);
  mocks.tronClassSync.mockImplementation(async (_id, _signal, _revision, overview) => ({
    ...cached, fetchedAt: new Date().toISOString(),
    materials: overview ? [{ id: 8, courseId: 101, courseName: '資料庫設計', title: '主鍵講義',
      type: 'file', href: '', files: [] }] : [],
  }));
  const page = renderEligiblePuStudentApp();
  try {
    await waitFor(() => expect(screen.getByRole('button', { name: '找教材' }).hasAttribute('disabled')).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: '找教材' }));
    fireEvent.change(await screen.findByLabelText('找所有課的教材'), { target: { value: '主鍵' } });
    const hit = await screen.findByRole('link', { name: /主鍵講義/ });
    expect(hit.getAttribute('href')).toBe('/classroom/school/101?campus=pu&tab=materials');
    expect(mocks.tronClassSync).toHaveBeenCalledExactlyOnceWith(undefined, expect.any(AbortSignal), revision, true);
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '更新課程' })));
    await waitFor(() => expect(mocks.tronClassSync).toHaveBeenCalledTimes(2));
    expect(mocks.tronClassSync).toHaveBeenLastCalledWith(undefined, expect.any(AbortSignal), revision, true);
  } finally {
    page.unmount();
    clearTronClassSnapshotContinuity();
  }
});

it('adds the TronClass entry at the end of the side column so it never moves the courses', async () => {
  mocks.pathname = '/classroom';
  window.history.replaceState({}, '', '/classroom');
  mocks.request.mockImplementation(async (path: string) => {
    if (path === 'sign-in-options') return { google: true, studentId: true, tronClassWorkspace: true };
    if (path === 'class-workspaces') return { workspaces: [] };
    throw new Error(`Unexpected request: ${path}`);
  });
  renderEligiblePuStudentApp();
  const aside = screen.getByRole('complementary', { name: '課務工具' });
  const entry = await within(aside).findByRole('link', { name: '連接靜宜玩課雲' });
  expect(aside.contains(entry)).toBe(true);
  expect(aside.lastElementChild?.contains(entry)).toBe(true);
  const attendanceEntry = within(aside).getByRole('link', { name: 'TronClass 點名' });
  expect(attendanceEntry.getAttribute('href')).toBe('/tronclass?tab=attendance');
  expect(attendanceEntry.textContent).toBe('TronClass 點名');
  expect(aside.lastElementChild?.contains(attendanceEntry)).toBe(true);
  expect(
    new URL(
      within(screen.getByRole('list', { name: '其他課務' })).getByRole('link', {
        name: '玩課雲課程',
      }).getAttribute('href')!,
      'https://campus.local',
    ).pathname,
  ).toBe('/tronclass');
});

it('shows the current TronClass courses on the signed-in classroom landing page', async () => {
  mocks.pathname = '/classroom';
  mocks.request.mockImplementation(async (path: string) =>
    path === 'class-workspaces' ? { workspaces: [] } : { google: true, tronClassWorkspace: true });
  const revision = 'a'.repeat(32);
  mocks.courseworkRevision = revision;
  mocks.tronClassStatus.mockResolvedValue({
    schoolId: 'pu', connected: true, revision, expiresAt: null,
    account: 'synthetic-student', userName: '測試學生',
  } satisfies TronClassConnection);
  mocks.tronClassCourses.mockResolvedValue({
    kind: 'course-index', revision, fetchedAt: new Date().toISOString(),
    courses: [
      { id: 8, name: '微積分', code: 'MATH101', semester: '1151', status: 'ongoing',
        href: 'https://tronclass.pu.edu.tw/course/8/content',
        teachers: [], scheduleText: '週二 10:00', courseRole: 'student', studentAuthorized: true },
    ], partial: false, errors: [],
  } satisfies TronClassCourseIndex);
  const page = renderEligiblePuStudentApp();
  const timetable = await screen.findByRole('region', { name: '玩課雲課表' });
  expect(await within(timetable).findByText('週二 10:00')).toBeTruthy();
  const courseLink = within(timetable).getByRole('link', { name: '微積分 週二 10:00' });
  expect(within(courseLink).getByText('週二 10:00')).toBeTruthy();
  expect(courseLink.getAttribute('href'))
    .toBe('/classroom/school/8?campus=pu');
  expect(mocks.tronClassCourses).toHaveBeenCalledWith(expect.any(AbortSignal), revision, true);
  expect(screen.queryByRole('link', { name: '連接靜宜玩課雲' })).toBeNull();
  const attendanceEntry = within(screen.getByRole('complementary', { name: '課務工具' }))
    .getByRole('link', { name: 'TronClass 點名' });
  expect(attendanceEntry.getAttribute('href')).toBe('/tronclass?tab=attendance');

  page.unmount();
  await act(async () => { renderEligiblePuStudentApp(); });
  const restored = screen.getByRole('region', { name: '玩課雲課表' });
  expect(within(restored).getByText('週二 10:00')).toBeTruthy();
  const restoredLink = within(restored).getByRole('link', { name: '微積分 週二 10:00' });
  expect(within(restoredLink).getByText('週二 10:00')).toBeTruthy();
  expect(restoredLink.getAttribute('href'))
    .toBe('/classroom/school/8?campus=pu');
  expect(mocks.tronClassCourses.mock.calls.filter(([, , includeSchedule]) => includeSchedule === true))
    .toHaveLength(1);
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
  await act(async () => { renderEligiblePuStudentApp(); });
  expect(mocks.tronClassStatus).toHaveBeenCalled();
  const aside = screen.getByRole('complementary', { name: '課務工具' });
  expect(Boolean(within(aside).queryByRole('link', { name: '連接靜宜玩課雲' }))).toBe(visible);
  expect(Boolean(within(aside).queryByRole('link', { name: 'TronClass 點名' }))).toBe(visible);
  expect(Boolean(within(aside).queryByRole('button', { name: '重試載入課表' }))).toBe(visible);
  expect(
    within(screen.getByRole('list', { name: '其他課務' })).getByRole('link', {
      name: '玩課雲課程',
    }),
  ).toBeTruthy();
});

it.each(
  [
    { pathname: '/classroom', label: '成績與學分', destination: '/grades', tab: null },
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

it.each([
  ['/classroom/login', '/timetable?campus=pu#today'],
  [`/classroom/course/${workspaceId}`, `/classroom/course/${workspaceId}?campus=tw-pu#assignments`],
])('opens TronClass first at %s and retains the requested page', async (path, destination) => {
  mocks.signedIn = false;
  mocks.pathname = path;
  const url = new URL(destination, window.location.origin);
  mocks.search = path === '/classroom/login' ? new URLSearchParams({ returnUrl: destination }).toString() : url.search.slice(1);
  window.history.replaceState({}, '', `${path}?${mocks.search}${path === url.pathname ? url.hash : ''}`);
  mocks.request.mockImplementation(async (service: string, ...args: unknown[]) => {
    if (service !== 'sign-in-options') throw new Error(`Unexpected request: ${service}`);
    return (args[3] as { scope?: string } | undefined)?.scope === 'school'
      ? { studentId: false, campusAccountLogin: true } : { google: true };
  });
  render(<NuniApp />);
  const link = await screen.findByRole('link', { name: '使用 TronClass 登入' });
  const target = new URL(link.getAttribute('href')!, window.location.origin);
  expect(target.pathname).toBe('/auth/platform/campus');
  expect(target.searchParams.get('returnUrl')).toBe(destination);
  expect(screen.getByText('使用既有 nuni 帳號').closest('details')?.open).toBe(false);
});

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

it.each(['/admin', '/merchant?application=current#status', '/tronclass', '/tronclass?tab=attendance'])(
  'preserves the explicit task destination %s at the shared sign-in page',
  async (destination) => {
    mocks.signedIn = false;
    mocks.pathname = '/classroom/login';
    mocks.search = new URLSearchParams({ returnUrl: destination, issue: 'cancelled' }).toString();
    window.history.replaceState({}, '', `${mocks.pathname}?${mocks.search}`);
    render(<NuniApp />);
    const button = await screen.findByRole('button', { name: '使用 Google 帳號繼續' });
    expect(screen.getByText('這次 Google 登入已取消。')).toBeTruthy();
    expect(new URL(button.closest('form')!.action).searchParams.get('returnUrl')).toBe(destination);
  },
);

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
  expect(screen.getByRole('tab', { name: '總覽' }).getAttribute('aria-selected')).toBe('true');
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
    await screen.findByRole('tabpanel', { name: '總覽' }),
  ).findByRole('link', { name: /介面設計練習/ });
  expect(screen.getByRole('tab', { name: '總覽' }).getAttribute('aria-selected')).toBe('true');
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
  fireEvent.click(screen.getByRole('tab', { name: '出席' }));
  const attendanceEntry = await within(screen.getByRole('tabpanel', { name: '出席' }))
    .findByRole('link', { name: 'TronClass 點名' });
  expect(attendanceEntry.getAttribute('href')).toBe('/tronclass?tab=attendance');
  expect(attendanceEntry.textContent).toBe('TronClass 點名');
  expect(attendanceEntry.getAttribute('href')).not.toContain(workspaceId);
  expect(attendanceEntry.getAttribute('href')).not.toContain(mocks.context);
  await screen.findByRole('button', { name: '簽到' });
  expect(mocks.platformFetch.mock.calls.some(([path]) => /\/(members|roster)$/.test(path))).toBe(
    false,
  );
});

it.each([
  { state: 'available', code: null, visible: true },
  { state: 'disabled', code: 'TRONCLASS_DISABLED', visible: false },
  { state: 'temporarily unavailable', code: 'TRONCLASS_STORE_UNAVAILABLE', visible: true },
])('gates the course attendance entry consistently when TronClass is $state', async ({ code, visible }) => {
  memberRole = 'student';
  if (code) mocks.tronClassStatus.mockRejectedValue(new TronClassRequestError(code, '', 503));
  render(<NuniApp />);
  const attendanceTab = await screen.findByRole('tab', { name: '出席' });
  expect(mocks.tronClassStatus).not.toHaveBeenCalled();
  await act(async () => fireEvent.click(attendanceTab));
  await screen.findByRole('button', { name: '簽到' });
  const entry = within(screen.getByRole('tabpanel', { name: '出席' }))
    .queryByRole('link', { name: 'TronClass 點名' });
  expect(Boolean(entry)).toBe(visible);
  expect(mocks.tronClassStatus).toHaveBeenCalledTimes(1);
  if (entry) {
    expect(entry.textContent).toBe('TronClass 點名');
    expect(entry.getAttribute('href')).toBe('/tronclass?tab=attendance');
  }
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
  fireEvent.click(screen.getByRole('tab', { name: '出席' }));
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
    if (path === `class-workspaces/${workspaceId}`) return { id: workspaceId, title: '設計專題', state: 'active', memberRole };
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
  fireEvent.click(screen.getByRole('tab', { name: '總覽' }));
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
    const before = mocks.request.mock.calls.filter(([path]) => path.endsWith('/assignments')).length;
    await act(async () => { await vi.advanceTimersByTimeAsync(30000); });
    expect(mocks.request.mock.calls.filter(([path]) => path.endsWith('/assignments'))).toHaveLength(before);
    await act(async () => { fireEvent.click(screen.getByRole('tab', { name: '作業' })); });
    expect(mocks.request.mock.calls.filter(([path]) => path.endsWith('/assignments'))).toHaveLength(before + 1);
    view.unmount();
  } finally { vi.useRealTimers(); }
});

it('合成發布經共用寫入與輪詢後約一分鐘內出現在學生畫面', async () => {
  memberRole = 'student';
  const original = mocks.request.getMockImplementation()!;
  let assignments: unknown[] = [];
  mocks.request.mockImplementation(async (path: string, context: string, input?: Record<string, unknown>) => {
    if (!path.endsWith('/assignments')) return original(path, context, input);
    await new Promise((resolve) => setTimeout(resolve, input ? 200 : 300));
    if (!input) return { assignments };
    const item = { ...input, id: 'cwa_22222222-2222-4222-8222-222222222222', workspaceId,
      state: 'open', createdAt: '2026-01-01T00:00:00.000Z', closedAt: null,
      unitId: null, unitTitle: null, submissionCount: 0, mySubmission: null };
    assignments = [item];
    return item;
  });
  const view = render(<NuniApp />);
  await screen.findByRole('heading', { name: '設計專題' });
  vi.useFakeTimers();
  try {
    fireEvent.click(screen.getByRole('tab', { name: '作業' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    const { createNuniClasses } = await import('@campus/shared/src/nuni');
    const teacher = createNuniClasses((path, input) => mocks.request(path, 'teacher', input), principalId);
    const started = Date.now();
    const write = teacher.createAssignment(workspaceId, { title: '跨端新發布作業', instructions: '合成內容',
      dueAt: null, idempotencyKey: 'synthetic-publication' });
    const assignmentReads = () => mocks.request.mock.calls.filter(
      ([path, , input]) => path.endsWith('/assignments') && !input,
    ).length;
    const beforePoll = assignmentReads();
    await act(async () => { await vi.advanceTimersByTimeAsync(200); await write; });
    expect(screen.queryAllByRole('link', { name: /跨端新發布作業/ })).toHaveLength(0);
    // 成功讀取後等候 60 秒才輪詢；直接驗證邊界，避免逐小步推進的執行成本。
    await act(async () => { await vi.advanceTimersByTimeAsync(59799); });
    expect(assignmentReads()).toBe(beforePoll);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(assignmentReads()).toBe(beforePoll + 1);
    await act(async () => { await vi.advanceTimersByTimeAsync(299); });
    expect(screen.queryAllByRole('link', { name: /跨端新發布作業/ })).toHaveLength(0);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(within(screen.getByRole('navigation', { name: '跳到作業' })).getByRole('link', { name: /跨端新發布作業/ })).toBeTruthy();
    expect(Date.now() - started).toBeLessThanOrEqual(61000);
    expect(Date.now() - started).toBe(60300);
  } finally { view.unmount(); vi.useRealTimers(); }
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

it('keeps the student overview out of other panels and preserves the work list destination', async () => {
  memberRole = 'student';
  window.history.replaceState({}, '', `${mocks.pathname}?campus=tw-pu&workspace=tasks&task=submitted`);
  render(<NuniApp />);
  const overview = await screen.findByRole('tab', { name: '總覽' });
  expect(screen.getByRole('heading', { name: '待處理' })).toBeTruthy();
  fireEvent.keyDown(overview, { key: 'ArrowRight' });
  expect(document.activeElement).toBe(screen.getByRole('tab', { name: '教材' }));
  expect(screen.queryByRole('heading', { name: '待處理' })).toBeNull();
  const href = screen.getByRole('link', { name: '我的課程' }).getAttribute('href')!;
  const back = new URL(href, window.location.origin);
  expect(Object.fromEntries(back.searchParams)).toEqual({
    campus: 'tw-pu',
    workspace: 'tasks',
    task: 'submitted',
  });
});

it('opens the course discussion connection state from the real platform course and returns to its overview', async () => {
  memberRole = 'student';
  render(<NuniApp />);
  fireEvent.click(await screen.findByRole('tab', { name: '課程討論' }));
  expect(screen.getByRole('heading', { name: '課程討論尚未連接' })).toBeTruthy();
  expect(new URLSearchParams(window.location.search).get('view')).toBe('discussion');
  fireEvent.click(screen.getByRole('button', { name: '查看課程來源' }));
  expect(screen.getByRole('tab', { name: '總覽' })).toHaveProperty('ariaSelected', 'true');
});

it('opens scoped local course notes from the permitted platform workspace and returns to the overview', async () => {
  memberRole = 'student';
  renderEligiblePuStudentApp();
  fireEvent.click(await screen.findByRole('tab', {name:'課程筆記'}));
  expect(await screen.findByRole('button', {name:'新增第一則筆記'})).toBeTruthy();
  expect(new URLSearchParams(window.location.search).get('view')).toBe('notes');
  fireEvent.click(screen.getByRole('button',{name:'返回課程'}));
  expect(screen.getByRole('tab',{name:'總覽'}).getAttribute('aria-selected')).toBe('true');
});

it('closes the current notebook when the workspace membership is revoked on return', async () => {
  memberRole = 'student';
  renderEligiblePuStudentApp();
  fireEvent.click(await screen.findByRole('tab', { name: '課程筆記' }));
  fireEvent.click(await screen.findByRole('button', { name: '新增第一則筆記' }));
  fireEvent.change(screen.getByLabelText('筆記內容'), { target: { value: '原課程的草稿' } });
  failure = new NuniError(403, 'FORBIDDEN');
  act(() => { window.dispatchEvent(new Event('focus')); });
  await screen.findByRole('heading', {name: '無法開啟這門課程'});
  expect(screen.queryByDisplayValue('原課程的草稿')).toBeNull();
});
