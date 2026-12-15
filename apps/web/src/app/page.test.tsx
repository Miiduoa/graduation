import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { hydrateRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import HomePage from './page';
import { TronClassConnectProvider } from '@/components/TronClassConnectProvider';
import { TodayAgent } from '@/features/nuni/TodayAgent';
import type { TronClassCourseworkOptions, TronClassCourseworkView } from '@/lib/useTronClassCoursework';
import { useTodayCoursework } from '@/lib/useTodayCoursework';
import { TodaySchoolCoursework } from '@/components/today/TodaySchoolCoursework';
import { LinkedSchoolTimetable } from '@/components/timetable/TronClassTimetable';
import { loadHomeData, type HomeData } from '@/lib/homeOverview';
import { loadNuniHomeSections } from '@/lib/nuniHomeOverview';
import { FirebaseError } from 'firebase/app';
import { NuniError } from '@campus/shared/src/nuni';
import * as nuniMessages from '@campus/shared/src/nuni';
import { TODAY_COPY } from '@campus/shared/src/pickNextAction';
import { SENSE_EMPTY_TEXT, SENSE_SECTION_TITLE } from '@campus/shared/src/todaySense';
import { IDENTITY_LOOKUP_FAILED_COPY, IDENTITY_LOOKUP_FAILED_HINT } from '@/lib/accountIdentity';

const state = vi.hoisted(() => ({
  coursework: { view: { phase: 'disabled', connection: null, snapshot: null, message: '', reconnect: false } as TronClassCourseworkView, load: vi.fn() },
  uid: 'alice' as string | null,
  selectedSchoolId: 'pu' as string | null,
  campusLoading: false,
  campusCatalogStatus: undefined as 'ready' | 'loading' | undefined,
  schoolRole: null as string | null,
  appealsAssigned: false,
  schoolRoleCalls: [] as Array<[string | null | undefined, string | null | undefined]>,
  session: null as null | {
    context: string;
    platformAccountId: string;
    isPlatformOperator?: boolean;
    schoolRoles?: Array<{ tenantId: string; schoolName: string; role: 'school_admin' | 'school_staff' }>;
    courseworkRevision?: string;
  },
  sessionLoading: false,
  sessionError: '',
  pendingLogout: false,
  refresh: vi.fn(),
  request: vi.fn(async (path: string) => {
    if (path === 'class-workspaces') return { workspaces: [] };
    if (path === 'merchant-applications') return { applications: [] };
    if (path === 'merchant-workspaces') return { workspaces: [] };
    return {};
  }),
  timetable: {
    schoolId: 'pu',
    loaded: true,
    error: '',
    imported: { records: [] as unknown[] },
    manual: [] as unknown[],
    retry: vi.fn(),
  },
  importScope: {
    loading: false,
    scope: { owner: 'school:alice', schoolId: 'pu' },
    scopeKey: 'school:alice:pu',
  },
}));

vi.mock('@/components/AppHeader', () => ({
  AppHeader: ({
    onOpenAssistant,
    assistantExpanded,
  }: {
    onOpenAssistant: () => void;
    assistantExpanded?: boolean;
  }) => (
    <header>
      <button type="button" onClick={onOpenAssistant} aria-expanded={assistantExpanded}>
        頁首助理
      </button>
    </header>
  ),
}));
vi.mock('@/components/SiteFooter', () => ({ SiteFooter: () => null }));
vi.mock('@/features/nuni/TodayAgent', () => ({ TodayAgent: vi.fn(() => null) }));
vi.mock('@/lib/useTodayCoursework', () => ({
  useTodayCoursework: vi.fn((options: TronClassCourseworkOptions) =>
    options.session && options.schoolId === 'pu' && !options.paused ? state.coursework
      : { view: { phase: 'disabled', connection: null, snapshot: null, message: '', reconnect: false }, load: state.coursework.load }),
}));
vi.mock('@/components/today/TodaySchoolCoursework', () => ({
  TodaySchoolCoursework: vi.fn(() => <section aria-label="測試校方作業來源" />),
}));
vi.mock('@/components/timetable/TronClassTimetable', () => ({
  LinkedSchoolTimetable: vi.fn(() => (
    <section aria-label="玩課雲課表">
      <h2>玩課雲課表</h2>
    </section>
  )),
  TronClassCourseList: () => null,
}));
vi.mock('@/lib/usePersonalTodayRecords', () => ({
  usePersonalTodayRecords: () => state.timetable,
}));
vi.mock('@/lib/usePersonalImports', async (original) => {
  const actual = await original<typeof import('@/lib/usePersonalImports')>();
  return {
    ...actual,
    usePersonalImportScope: () => state.importScope,
  };
});
vi.mock('@/features/nuni/Session', () => {
  const useSession = () => ({
    session: state.session,
    loading: state.sessionLoading,
    error: state.sessionError,
    pendingLogout: state.pendingLogout,
    logout: vi.fn(),
    refresh: state.refresh,
  });
  return {
    useNuniSession: useSession,
    useOptionalNuniSession: useSession,
    browserRequest: (path: string) => state.request(path),
  };
});
vi.mock('@/components/AuthGuard', () => ({
  // These coursework fixtures have no authenticated E campus connection.
  useOptionalAuth: () => null,
  useAuth: () => ({
    user: state.uid ? { uid: state.uid } : null,
    loading: false,
    signOutUser: vi.fn(),
  }),
}));
vi.mock('@/components/SelectedSchoolProvider', () => {
  const useSelection = () => ({
    selectedSchoolId: state.selectedSchoolId,
    schools: [{ id: 'pu', name: '靜宜大學' }],
    loading: state.campusLoading,
    catalogStatus: state.campusCatalogStatus,
  });
  return { useSelectedSchool: useSelection, useOptionalSelectedSchool: useSelection };
});
vi.mock('@/lib/useSchoolRole', async (original) => {
  const actual = await original<typeof import('@/lib/useSchoolRole')>();
  return {
    ...actual,
    useSchoolRole: (uid: string | null | undefined, schoolId: string | null | undefined) => {
      state.schoolRoleCalls.push([uid, schoolId]);
      return state.schoolRole;
    },
    useAppealReviewAssignment: () => state.appealsAssigned,
  };
});
vi.mock('@/lib/homeOverview', async (original) => {
  const actual = await original<typeof import('@/lib/homeOverview')>();
  return { ...actual, loadHomeData: vi.fn() };
});
vi.mock('@/lib/nuniHomeOverview', async (original) => {
  const actual = await original<typeof import('@/lib/nuniHomeOverview')>();
  return { ...actual, loadNuniHomeSections: vi.fn(), loadNuniHomeMaterials: vi.fn() };
});

const data = (name: string, extra: Partial<HomeData> = {}): HomeData => ({
  courses: [{ id: name, name, role: 'member', unreadCount: 0 }],
  tasks: extra.tasks ?? [
    {
      id: 'hw-1',
      courseId: name,
      courseName: name,
      title: `${name} 作業`,
      dueAt: '2099-01-02T12:30:00Z',
    },
  ],
  unreadCount: 0,
  ...extra,
});

const readyCourseworkView = (): TronClassCourseworkView => ({ phase: 'ready', connection: { schoolId: 'pu', connected: true,
  revision: 'a'.repeat(32), account: 'school-alice', userName: '學生', expiresAt: null },
  snapshot: { revision: 'a'.repeat(32), fetchedAt: new Date().toISOString(),
    courses: [{ id: 12, name: '資料庫', code: '', teachers: [], semester: null, status: 'ongoing',
      href: 'https://tronclass.pu.edu.tw/course/12/content', courseRole: 'student', studentAuthorized: true }],
    homework: [{ id: 51, courseId: 12, courseName: '資料庫', title: '校方期末報告',
      deadline: '2099-01-02T12:00:00Z', deadlineLabel: '', submitted: false, description: '', href: '' }],
    announcements: [], materials: [], errors: [], partial: false }, message: '', reconnect: false });

beforeEach(() => {
  vi.clearAllMocks();
  state.coursework.view = { phase: 'disabled', connection: null, snapshot: null, message: '', reconnect: false };
  vi.mocked(loadHomeData).mockReset().mockResolvedValue({ courses: [], tasks: [], unreadCount: 0 });
  vi.mocked(loadNuniHomeSections).mockReset();
  window.scrollTo = vi.fn();
  state.uid = 'alice';
  state.selectedSchoolId = 'pu';
  state.campusLoading = false;
  state.campusCatalogStatus = undefined;
  state.schoolRole = null;
  state.appealsAssigned = false;
  state.schoolRoleCalls = [];
  state.session = null;
  state.sessionLoading = false;
  state.sessionError = '';
  state.pendingLogout = false;
  state.timetable = {
    schoolId: 'pu',
    loaded: true,
    error: '',
    imported: { records: [] },
    manual: [],
    retry: vi.fn(),
  };
  state.importScope = {
    loading: false,
    scope: { owner: 'school:alice', schoolId: 'pu' },
    scopeKey: 'school:alice:pu',
  };
  state.request.mockImplementation(async (path: string) => {
    if (path === 'class-workspaces') return { workspaces: [] };
    if (path === 'merchant-applications') return { applications: [] };
    if (path === 'merchant-workspaces') return { workspaces: [] };
    return {};
  });
});
const mockTodayCoursework = (options: TronClassCourseworkOptions) =>
  options.session && options.schoolId === 'pu' && !options.paused ? state.coursework
    : { view: { phase: 'disabled' as const, connection: null, snapshot: null, message: '', reconnect: false }, load: state.coursework.load };

afterEach(() => {
  vi.unstubAllGlobals();
  // One status test swaps in the real reader; every other test uses the shared mock.
  vi.mocked(useTodayCoursework).mockImplementation(mockTodayCoursework as unknown as typeof useTodayCoursework);
});

it.each(['TRONCLASS_DISABLED', 'READ_UNAVAILABLE'] as const)(
  'settles the real Home status read for %s without confusing disabled service with a retryable failure',
  async (code) => {
    const actual = await vi.importActual<typeof import('@/lib/useTodayCoursework')>('@/lib/useTodayCoursework');
    vi.mocked(useTodayCoursework).mockImplementation(actual.useTodayCoursework);
    state.uid = null;
    state.session = { context: 's'.repeat(43), platformAccountId: 'home-status-alice' };
    state.campusCatalogStatus = 'ready';
    vi.mocked(loadNuniHomeSections).mockResolvedValue({ courses: [], tasks: [], unreadCount: 0 });
    let finish!: (response: Response) => void;
    const response = new Promise<Response>(resolve => { finish = resolve; });
    const fetchStatus = vi.fn((_url: string, init?: RequestInit) => {
      expect(JSON.parse(String(init?.body))).toEqual({ action: 'status' });
      return response;
    });
    vi.stubGlobal('fetch', fetchStatus);
    render(<HomePage />);
    await waitFor(() => expect(fetchStatus).toHaveBeenCalledTimes(1));
    expect(screen.getByText('正在更新課程待辦…')).toBeTruthy();
    await act(async () => finish(new Response(JSON.stringify({ error: code, message: '校方服務暫時無法讀取。' }),
      { status: 503, headers: { 'Content-Type': 'application/json' } })));
    await waitFor(() => expect(screen.queryByText('正在更新課程待辦…')).toBeNull());
    expect(screen.queryByText('正在確認下一件事…')).toBeNull();
    // Successful or disabled sources add no standing status rows; only a failure is shown.
    expect(screen.queryAllByRole('region', { name: /課程讀取狀態/ })).toHaveLength(0);
    if (code === 'TRONCLASS_DISABLED') {
      expect(screen.queryByRole('region', { name: '暫時讀不到課程資料' })).toBeNull();
      expect(screen.queryByRole('button', { name: '重試學校課程' })).toBeNull();
    } else {
      const source = within(screen.getByRole('region', { name: '暫時讀不到課程資料' }));
      expect(source.getByText('校方服務暫時無法讀取。')).toBeTruthy();
      fireEvent.click(source.getByRole('button', { name: '重試學校課程' }));
      await waitFor(() => expect(fetchStatus).toHaveBeenCalledTimes(2));
    }
    expect(state.coursework.load).not.toHaveBeenCalled();
  },
);

it('connects home coursework only to the confirmed platform account and selected campus', async () => {
  state.session = { context: 'platform-context', platformAccountId: 'platform-alice' };
  state.campusCatalogStatus = 'ready';
  state.coursework.view = readyCourseworkView();
  vi.mocked(loadNuniHomeSections).mockResolvedValue({ courses: [], tasks: [], unreadCount: 0 });
  const view = render(<HomePage />);
  const work = await screen.findByRole('link', { name: /校方期末報告/ });
  expect(work.getAttribute('href')).toContain('/tronclass?');
  expect(screen.getAllByText('校方期末報告')).toHaveLength(1);
  expect(screen.queryByRole('region', { name: '靜宜玩課雲待辦' })).toBeNull();
  expect(await screen.findByRole('region', { name: '測試校方作業來源' })).toBeTruthy();
  const courseworkProps = vi.mocked(useTodayCoursework).mock.calls.at(-1)![0];
  expect(courseworkProps.session).toEqual({ accountId: 'platform-alice', context: 'platform-context' });
  expect(courseworkProps.schoolId).toBe('pu');
  expect(courseworkProps.onSessionInvalidated).toBeTypeOf('function');
  expect(vi.mocked(TodayAgent).mock.calls.at(-1)![0].tasks).toMatchObject([{ id: '51', courseId: '12', schoolId: 'pu' }]);
  const schoolCourseworkProps = vi.mocked(TodaySchoolCoursework).mock.calls.at(-1)![0];
  expect(schoolCourseworkProps.session).toEqual({ accountId: 'platform-alice', context: 'platform-context' });
  expect(schoolCourseworkProps.schoolId).toBe('pu');
  expect(schoolCourseworkProps.onSessionInvalidated).toBeTypeOf('function');
  act(() => {
    courseworkProps.onSessionInvalidated?.();
    schoolCourseworkProps.onSessionInvalidated?.();
  });
  expect(state.refresh).toHaveBeenCalled();
  state.session = null;
  await act(async () => view.rerender(<HomePage />));
  expect(screen.queryByText('校方期末報告')).toBeNull();
  expect(screen.queryByRole('region', { name: '測試校方作業來源' })).toBeNull();
  expect(state.uid).toBe('alice');
});

it.each([
  'campus',
  'selection-loading',
  'catalog-loading',
  'catalog-unconfirmed',
  'session-loading',
  'session-error',
  'logout',
])(
  'removes platform coursework immediately at the %s boundary without falling back to Firebase',
  async (boundary) => {
    state.session = { context: 'platform-context', platformAccountId: 'platform-alice' };
    state.campusCatalogStatus = 'ready';
    state.coursework.view = readyCourseworkView();
    vi.mocked(loadNuniHomeSections).mockResolvedValue({ courses: [], tasks: [], unreadCount: 0 });
    const view = render(<HomePage />);
    await screen.findByText('校方期末報告');
    await screen.findByRole('region', { name: '測試校方作業來源' });
    if (boundary === 'campus') state.selectedSchoolId = 'nchu';
    if (boundary === 'selection-loading') state.campusLoading = true;
    if (boundary === 'catalog-loading') state.campusCatalogStatus = 'loading';
    if (boundary === 'catalog-unconfirmed') state.campusCatalogStatus = undefined;
    if (boundary === 'session-loading') state.sessionLoading = true;
    if (boundary === 'session-error') state.sessionError = '暫時無法確認帳號';
    if (boundary === 'logout') state.pendingLogout = true;
    await act(async () => view.rerender(<HomePage />));
    expect(screen.queryByText('校方期末報告')).toBeNull();
    expect(screen.queryByRole('region', { name: '測試校方作業來源' })).toBeNull();
    expect(state.uid).toBe('alice');
  },
);

it.each(['session-error', 'catalog-loading'])(
  'qualifies Firebase coursework emptiness when the school source is unavailable because of %s',
  async (boundary) => {
    state.session = { context: 'platform-context', platformAccountId: 'platform-alice' };
    state.sessionError = boundary === 'session-error' ? '暫時無法確認帳號' : '';
    state.campusCatalogStatus = boundary === 'catalog-loading' ? 'loading' : 'ready';
    vi.mocked(loadNuniHomeSections).mockResolvedValue({ courses: [], tasks: [], unreadCount: 0 });
    vi.mocked(loadHomeData).mockResolvedValue(data('已讀取校園課程', { tasks: [] }));
    render(<HomePage />);
    expect(await screen.findByText('目前已讀取的課程中，沒有今日或即將到期的作業。')).toBeTruthy();
    expect(loadHomeData).toHaveBeenCalledWith('alice');
    expect(screen.queryByText('校方期末報告')).toBeNull();
    expect(screen.queryByText(TODAY_COPY.emptyDay)).toBeNull();
    expect(screen.queryByText('目前沒有今日或即將到期的作業。')).toBeNull();
  },
);

it('keeps Firebase tasks and published feedback on Today without the TronClass caption', async () => {
  vi.mocked(loadHomeData).mockResolvedValue(
    data('Firebase 課程', {
      recentFeedback: [
        {
          kind: 'assignment',
          id: 'reviewed',
          courseId: 'firebase',
          courseName: 'Firebase 課程',
          title: '已批改作業',
          feedback: '分析完整',
          score: 92,
          reviewedAt: '2026-10-01T00:00:00Z',
          href: '/course/firebase#assignment-reviewed',
        },
      ],
    }),
  );
  render(<HomePage />);
  expect((await screen.findAllByText('Firebase 課程 作業')).length).toBeGreaterThan(0);
  expect(screen.getByRole('link', { name: /分析完整/ }).getAttribute('href')).toBe(
    '/course/firebase#assignment-reviewed',
  );
  // The standing TronClass blurb is gone (AGENTS.md: no section blurbs).
  expect(screen.queryByText(/E 校園資料擷取暫停/)).toBeNull();
  // The nuni course entry stays on Today as the work section's 「全部」 link
  // (TronClass is reached from 課務 › 靜宜玩課雲課程).
  const courseEntry = within(screen.getByTestId('today-work')).getByRole('link', { name: '待處理，全部' });
  expect(courseEntry.getAttribute('href')).toBe('/classroom');
  expect(loadHomeData).toHaveBeenCalledWith('alice');
});

it('hides the home TronClass connect entry from guests and when the workspace is off', async () => {
  state.uid = null;
  state.session = null;
  vi.mocked(loadNuniHomeSections).mockResolvedValue({ courses: [], tasks: [], unreadCount: 0 });
  const guest = render(<HomePage />);
  expect(await screen.findByRole('link', { name: '查看所有校園服務' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '登入 TronClass' })).toBeNull();
  guest.unmount();
  state.uid = 'alice';
  state.session = { context: 'platform-context', platformAccountId: 'platform-alice' };
  render(
    <TronClassConnectProvider enabled={false}>
      <HomePage />
    </TronClassConnectProvider>,
  );
  expect(await screen.findByRole('link', { name: '加入 nuni 課程' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '登入 TronClass' })).toBeNull();
  expect(screen.queryByRole('link', { name: '查看玩課雲課程' })).toBeNull();
  expect(screen.getAllByRole('link').some((link) => (link.getAttribute('href') ?? '').startsWith('/tronclass'))).toBe(false);
});

it('shows a TronClass connect entry on the main home shell for a signed-in platform student', async () => {
  state.session = { context: 'platform-context', platformAccountId: 'platform-alice' };
  vi.mocked(loadNuniHomeSections).mockResolvedValue({ courses: [], tasks: [], unreadCount: 0 });
  render(
    <TronClassConnectProvider enabled={true}>
      <HomePage />
    </TronClassConnectProvider>,
  );
  expect(await screen.findByRole('link', { name: '加入 nuni 課程' })).toBeTruthy();
  // The TronClass entry lives in the Today setup row, not a standing notice.
  const entry = screen.getByRole('link', { name: '查看玩課雲課程' });
  expect(new URL(entry.getAttribute('href')!, 'https://campus.local').pathname).toBe('/tronclass');
  expect(screen.queryByText(/E 校園資料擷取暫停/)).toBeNull();
});

it('shows a lost connection on Today while keeping the already loaded assignment available', async () => {
  vi.mocked(loadHomeData).mockResolvedValue(data('資料庫管理'));
  render(<HomePage />);
  await screen.findAllByText('資料庫管理 作業');
  const main = screen.getByRole('main');
  fireEvent(window, new Event('offline'));
  const connectivityNotice = screen.getByText('目前沒有網路連線，恢復連線後再試。');
  expect(screen.getAllByRole('status')).toContain(connectivityNotice);
  expect(main.contains(connectivityNotice)).toBe(false);
  expect(screen.getByRole('main')).toBe(main);
  expect(within(main).getAllByText('資料庫管理 作業').length).toBeGreaterThan(0);
  fireEvent(window, new Event('online'));
  expect(screen.queryByText('目前沒有網路連線，恢復連線後再試。')).toBeNull();
  expect(screen.getByText('裝置已恢復網路連線，可以再試一次。')).toBe(connectivityNotice);
  expect(main.contains(connectivityNotice)).toBe(false);
  expect(screen.getByRole('main').id).toBe('today-content');
});

it('does not report an empty course list as success after a failed load', async () => {
  state.session = { context: 'test', platformAccountId: 'student' };
  vi.mocked(loadNuniHomeSections).mockRejectedValue(new Error('permission-denied'));
  render(<HomePage />);
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByText(TODAY_COPY.emptyDay)).toBeNull();
  expect(screen.queryByText(SENSE_EMPTY_TEXT)).toBeNull();
  expect(screen.queryByRole('heading', { name: SENSE_SECTION_TITLE })).toBeNull();
});

it('uses the Nuni account for home and links directly to pending work', async () => {
  state.uid = null;
  state.session = { context: 'session-a', platformAccountId: 'student-a' };
  vi.mocked(loadNuniHomeSections).mockResolvedValue({
    ...data('視覺設計'),
    tasks: [
      {
        id: 'draft',
        courseId: 'design',
        courseName: '視覺設計',
        title: '週五提案',
        dueAt: '2020-01-02T12:30:00Z',
        acceptsLate: true,
        href: '/classroom/course/design#assignment-draft',
      },
    ],
  });
  render(<HomePage />);
  expect(screen.queryByRole('heading', { name: '我的身分' })).toBeNull();
  const taskLinks = await screen.findAllByRole('link', { name: /週五提案/ });
  expect(screen.queryByRole('heading', { name: '我的工作' })).toBeNull();
  expect(screen.queryByRole('link', { name: '申請店家進駐' })).toBeNull();
  expect(
    taskLinks.some(
      (link) => link.getAttribute('href') === '/classroom/course/design#assignment-draft',
    ),
  ).toBe(true);
  expect(loadHomeData).not.toHaveBeenCalled();
  expect(screen.getAllByText(/已逾期 \d+ 天/).length).toBeGreaterThan(0);
});

it('uses the same identity lookup copy as the account page when the lookup fails', async () => {
  state.uid = null;
  state.session = { context: 'session-a', platformAccountId: 'student-a' };
  vi.mocked(loadNuniHomeSections).mockResolvedValue({
    courses: [],
    tasks: [],
    unreadCount: 0,
  });
  state.request.mockImplementation(async () => {
    throw new Error('offline');
  });
  render(<HomePage />);
  expect(await screen.findByText(IDENTITY_LOOKUP_FAILED_COPY)).toBeTruthy();
  expect(screen.getByText(IDENTITY_LOOKUP_FAILED_HINT)).toBeTruthy();
  expect(screen.getByRole('button', { name: '再試一次' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '我的身分' })).toBeNull();
  expect(state.request.mock.calls.some(([path]) => path === 'class-workspaces')).toBe(false);
});

it('keeps teaching courses on today and no longer lists studying courses as a grid', async () => {
  state.session = { context: 'session-a', platformAccountId: 'teacher-a' };
  vi.mocked(loadNuniHomeSections).mockResolvedValue({
    courses: [
      { id: 'teach', name: '教學實習', role: 'co-teacher', unreadCount: 0 },
      { id: 'learn', name: '教育心理學', role: 'student', unreadCount: 0 },
    ],
    tasks: [],
    unreadCount: 0,
  });
  render(<HomePage />);
  expect(await screen.findByRole('heading', { name: /授課與協作/ })).toBeTruthy();
  expect(screen.getByText('協同教師')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: /修習課程/ })).toBeNull();
});

it('does not tell a teacher they have no homework and opens the teacher course workspace', async () => {
  state.session = { context: 'session-a', platformAccountId: 'teacher-a' };
  vi.mocked(loadNuniHomeSections).mockResolvedValue({
    courses: [{ id: 'teach', name: '教學實習', role: 'owner-teacher', unreadCount: 0 }],
    tasks: [],
    unreadCount: 0,
  });
  render(<HomePage />);
  const teacherToday = await screen.findByTestId('teacher-today');
  expect(within(teacherToday).getByRole('heading', { name: '授課課程' })).toBeTruthy();
  expect(screen.queryByText('目前沒有即將到期的學生作業。')).toBeNull();
  expect(screen.queryByText(/目前沒有待批改項目/)).toBeNull();
  // The teacher workspace manages assignments; /course/teach remains the content page.
  expect(
    within(teacherToday)
      .getByRole('link', { name: /教學實習/ })
      .getAttribute('href'),
  ).toBe('/teacher/course/teach');
  expect(screen.queryByRole('heading', { name: /待繳作業/ })).toBeNull();
  expect(screen.queryByTestId('student-today')).toBeNull();
  expect(screen.getByRole('button', { name: '查我的授課概況' })).toBeTruthy();
});

it('uses a confirmed platform operator context and drops its prepared task when that context ends', async () => {
  state.uid = null;
  state.session = {
    context: 'session-operator',
    platformAccountId: 'operator-a',
    isPlatformOperator: true,
  };
  vi.mocked(loadNuniHomeSections).mockResolvedValue({ courses: [], tasks: [], unreadCount: 0 });
  const view = render(<HomePage />);
  expect(await screen.findByRole('button', { name: '查學校資訊，查公開交流' })).toBeTruthy();
  fireEvent.change(screen.getByRole('textbox', { name: '今天想完成的事' }), {
    target: { value: '管理情境的草稿' },
  });
  state.session = { ...state.session, isPlatformOperator: false };
  view.rerender(<HomePage />);
  expect(screen.queryByRole('button', { name: '查學校資訊，查公開交流' })).toBeNull();
  expect(screen.getByRole('button', { name: '這禮拜有什麼要交的' })).toBeTruthy();
  expect(screen.getByRole<HTMLTextAreaElement>('textbox', { name: '今天想完成的事' }).value).toBe(
    '',
  );
});

it.each([
  { label: 'an operator', operator: true, roles: undefined, landing: '/admin' },
  {
    label: 'a school administrator',
    operator: false,
    roles: [{ tenantId: 'pu', schoolName: '靜宜大學', role: 'school_admin' }],
    landing: '/school/admin?tenantId=pu',
  },
  { label: 'a student', operator: false, roles: [], landing: null },
])('opens the workbench once after $label signs in with no task to return to', async ({ operator, roles, landing }) => {
  const replace = vi.fn();
  vi.stubGlobal('location', { ...window.location, replace });
  state.uid = null;
  state.session = {
    context: 'session-landing',
    platformAccountId: 'landing-a',
    isPlatformOperator: operator,
    ...(roles ? { schoolRoles: roles as Array<{ tenantId: string; schoolName: string; role: 'school_admin' }> } : {}),
  };
  vi.mocked(loadNuniHomeSections).mockResolvedValue({ courses: [], tasks: [], unreadCount: 0 });
  window.sessionStorage.setItem('campus:signed-in-landing', String(Date.now()));
  const view = render(<HomePage />);
  await waitFor(() => expect(window.sessionStorage.getItem('campus:signed-in-landing')).toBeNull());
  if (landing) expect(replace).toHaveBeenCalledWith(landing);
  else expect(replace).not.toHaveBeenCalled();
  replace.mockClear();
  view.unmount();
  // Opening the home page again later stays on the home page.
  render(<HomePage />);
  await act(async () => {});
  expect(replace).not.toHaveBeenCalled();
});

it.each(['staff', 'department', 'school'])(
  'uses confirmed %s school membership for work examples and clears them when membership is unavailable',
  async (role) => {
    state.schoolRole = role;
    const view = render(<HomePage />);
    expect(await screen.findByRole('button', { name: '查校園公告，查學校電話' })).toBeTruthy();
    state.schoolRole = null;
    view.rerender(<HomePage />);
    expect(screen.queryByRole('button', { name: '查校園公告，查學校電話' })).toBeNull();
    expect(screen.getByRole('button', { name: '這禮拜有什麼要交的' })).toBeTruthy();
  },
);

it('hides all previous Nuni data immediately during session revalidation and ignores a previous context response', async () => {
  state.uid = null;
  state.session = { context: 'session-a', platformAccountId: 'student-a' };
  let finishNew!: (value: HomeData) => void;
  vi.mocked(loadNuniHomeSections)
    .mockResolvedValueOnce(data('Alice private course'))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishNew = resolve;
        }),
    );
  const view = render(<HomePage />);
  expect((await screen.findAllByText('Alice private course 作業')).length).toBeGreaterThan(0);
  state.sessionLoading = true;
  view.rerender(<HomePage />);
  expect(screen.queryByText('Alice private course 作業')).toBeNull();
  state.session = { context: 'session-b', platformAccountId: 'student-b' };
  state.sessionLoading = false;
  view.rerender(<HomePage />);
  await waitFor(() => expect(loadNuniHomeSections).toHaveBeenCalledTimes(2));
  await act(async () => finishNew(data('Bob course')));
  expect(screen.getAllByText('Bob course 作業').length).toBeGreaterThan(0);
  state.pendingLogout = true;
  view.rerender(<HomePage />);
  expect(screen.queryByText('Bob course 作業')).toBeNull();
});

it('removes a loaded overview when refreshing discovers revoked access', async () => {
  state.uid = null;
  state.session = { context: 'session-a', platformAccountId: 'student-a' };
  vi.mocked(loadNuniHomeSections)
    .mockResolvedValueOnce(data('Private course'))
    .mockRejectedValueOnce(new NuniError(403, 'ACCESS_DENIED'));
  render(<HomePage />);
  expect((await screen.findAllByText('Private course 作業')).length).toBeGreaterThan(0);
  await act(async () => {
    window.dispatchEvent(new Event('pageshow'));
  });
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect(screen.queryByText('Private course 作業')).toBeNull();
  expect(screen.queryByText(SENSE_EMPTY_TEXT)).toBeNull();
  expect(screen.queryByText(TODAY_COPY.emptyDay)).toBeNull();
});

it('keeps confirmed work visible while the same account refreshes in the background', async () => {
  let finishRefresh!: (value: HomeData) => void;
  state.session = { context: 'test', platformAccountId: 'student' };
  vi.mocked(loadNuniHomeSections)
    .mockResolvedValueOnce(data('資料結構'))
    .mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishRefresh = resolve;
        }),
    );
  render(<HomePage />);
  expect((await screen.findAllByText('資料結構 作業')).length).toBeGreaterThan(0);
  await act(async () => window.dispatchEvent(new Event('pageshow')));
  expect(loadNuniHomeSections).toHaveBeenCalledTimes(2);
  expect(screen.getAllByText('資料結構 作業').length).toBeGreaterThan(0);
  expect(screen.queryByTestId('today-skeleton')).toBeNull();
  expect(within(screen.getByRole('main')).getByRole('status').textContent).toBe(
    '正在更新課程待辦…',
  );
  await act(async () => finishRefresh(data('新作業')));
  expect(screen.getAllByText('新作業 作業').length).toBeGreaterThan(0);
  await waitFor(() => expect(screen.queryByText('資料結構 作業')).toBeNull());
  expect(screen.queryByText('正在更新課程待辦…')).toBeNull();
});

it('keeps the session error visible when the course session is unavailable', () => {
  state.uid = null;
  state.sessionError = '無法確認登入狀態';
  render(<HomePage />);
  expect(screen.getByRole('alert')).toBeTruthy();
  expect(screen.getByText('無法確認登入狀態')).toBeTruthy();
});

it('lets a guest browse before signing in and never loads personal courses', () => {
  state.uid = null;
  render(<HomePage />);
  expect(screen.getAllByRole('link', { name: '登入查看作業與通知' })).toHaveLength(1);
  expect(screen.queryByTestId('today-work')).toBeNull();
  expect(loadHomeData).not.toHaveBeenCalled();
  expect(loadNuniHomeSections).not.toHaveBeenCalled();
  expect(screen.queryByText(SENSE_EMPTY_TEXT)).toBeNull();
  expect(screen.queryByRole('heading', { name: SENSE_SECTION_TITLE })).toBeNull();
});

it('keeps all-campuses navigation out of the private personal-storage namespace', () => {
  state.uid = null;
  state.selectedSchoolId = null;
  state.campusCatalogStatus = 'ready';
  state.timetable.schoolId = 'personal';
  state.importScope = {
    loading: false,
    scope: { owner: 'guest', schoolId: 'personal' },
    scopeKey: 'guest:personal',
  };
  render(<HomePage />);
  const destinations = screen
    .getAllByRole('link')
    .map((link) => new URL(link.getAttribute('href')!, 'https://campus.example'));
  for (const destination of destinations) {
    expect(destination.searchParams.get('campus')).not.toBe('personal');
  }
  // A guest without a school gets one step; its way out to public services stays on all campuses.
  const life = destinations.find((destination) => destination.pathname === '/life');
  expect(life?.searchParams.get('campus')).toBe('all');
  const setup = within(screen.getByRole('region', { name: '選擇你的學校' }));
  expect(setup.getByRole('searchbox', { name: '搜尋校園' })).toBeTruthy();
  expect(setup.queryByRole('link', { name: '選校園、整理課表' })).toBeNull();
  expect(screen.queryByText(TODAY_COPY.emptyDay)).toBeNull();
});

it.each([
  ['grades', 'pu'],
  ['events', 'pu'],
  ['timetable', 'nthu'],
])(
  'does not treat imported %s records from %s as the current campus timetable',
  (kind, schoolId) => {
    state.uid = null;
    state.timetable.imported.records = [
      {
        id: 'record-1',
        kind,
        schoolId,
        title: '另一份資料',
        academicYear: '115',
        semester: '1',
      },
    ];
    render(<HomePage />);
    // A guest without a timetable for this campus sees the campus overview, not this week.
    expect(screen.getByRole('link', { name: '查看所有校園服務' })).toBeTruthy();
    expect(screen.queryByRole('heading', { name: '本週課表' })).toBeNull();
    expect(screen.getAllByRole('link', { name: '匯入我的課表' })).toHaveLength(1);
  },
);

it('revalidates an expired course session before retrying with the new account context', async () => {
  state.uid = null;
  state.session = { context: 'expired', platformAccountId: 'student-a' };
  vi.mocked(loadNuniHomeSections).mockRejectedValueOnce(new NuniError(409, 'SESSION_CHANGED'));
  const view = render(<HomePage />);
  await waitFor(() => expect(state.refresh).toHaveBeenCalledOnce());
  vi.mocked(loadNuniHomeSections).mockResolvedValueOnce(data('New account course'));
  state.session = { context: 'renewed', platformAccountId: 'student-b' };
  view.rerender(<HomePage />);
  await screen.findAllByText('New account course 作業');
  expect(loadNuniHomeSections).toHaveBeenLastCalledWith(
    expect.any(Function),
    'student-b',
    expect.any(Function),
  );
  expect(screen.queryByRole('alert')).toBeNull();
});

it('looks up the school role from the selected school instead of always using pu', async () => {
  state.selectedSchoolId = 'nthu';
  state.schoolRole = 'member';
  state.appealsAssigned = true;
  vi.mocked(loadHomeData).mockResolvedValue(data('資料結構', { tasks: [] }));
  const view = render(<HomePage />);
  expect(state.schoolRoleCalls.some((call) => call[0] === 'alice' && call[1] === 'nthu')).toBe(
    true,
  );
  expect(await screen.findByRole('link', { name: /課務申訴審核/ })).toBeTruthy();
  state.selectedSchoolId = 'ncku';
  state.schoolRole = null;
  view.rerender(<HomePage />);
  expect(state.schoolRoleCalls.some((call) => call[0] === 'alice' && call[1] === 'ncku')).toBe(
    true,
  );
  expect(screen.queryByRole('link', { name: /課務申訴審核/ })).toBeNull();
  state.selectedSchoolId = null;
  view.rerender(<HomePage />);
  expect(state.schoolRoleCalls.at(-1)).toEqual(['alice', null]);
  expect(state.schoolRoleCalls.some((call) => call[1] === 'pu')).toBe(false);
});

it('offers a starting point for confirmed empty course data without claiming there is no homework', async () => {
  vi.mocked(loadHomeData).mockResolvedValue({
    courses: [],
    tasks: [],
    unreadCount: 0,
  });
  render(<HomePage />);
  expect(await screen.findByRole('link', { name: '加入 nuni 課程' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '匯入我的課表' })).toBeTruthy();
  expect(screen.queryByText('目前沒有待繳作業。')).toBeNull();
  expect(screen.queryByRole('link', { name: '登入查看作業與通知' })).toBeNull();
});

it('keeps weather, grade summaries and unrelated recommendations off today', async () => {
  vi.mocked(loadHomeData).mockResolvedValue(data('資料結構', { tasks: [] }));
  render(<HomePage />);
  expect(await screen.findByTestId('student-today')).toBeTruthy();
  expect(screen.queryByText(/為你推薦|智慧|AI 幫你/)).toBeNull();
  expect(screen.queryByRole('heading', { name: /課業成績/ })).toBeNull();
  expect(screen.queryByTestId('home-bus-entry')).toBeNull();
  expect(screen.queryByRole('heading', { name: SENSE_SECTION_TITLE })).toBeNull();
});

it('hydrates the signed-in home page against the server loading markup', async () => {
  state.uid = null;
  state.session = null;
  state.sessionLoading = true;
  const courseId = 'cw_11111111-1111-4111-8111-111111111111';
  vi.mocked(loadNuniHomeSections).mockResolvedValue({
    ...data('資料庫系統'),
    courses: [
      {
        id: courseId,
        name: '資料庫系統',
        role: 'student',
        unreadCount: 0,
        href: `/classroom/course/${courseId}`,
      },
    ],
    tasks: [
      {
        id: 'hw-1',
        courseId,
        courseName: '資料庫系統',
        title: '資料庫系統 作業',
        dueAt: '2099-01-02T12:30:00Z',
      },
    ],
  });
  const app = <HomePage />;
  const container = document.createElement('div');
  container.innerHTML = renderToString(app);
  document.body.append(container);
  expect(container.querySelector('[data-testid="today-skeleton"]')).toBeTruthy();
  state.session = { context: 'session-a', platformAccountId: 'student-a' };
  state.sessionLoading = false;
  const onRecoverableError = vi.fn();
  let root: Root | undefined;
  try {
    await act(async () => {
      root = hydrateRoot(container, app, { onRecoverableError });
    });
    expect(onRecoverableError).not.toHaveBeenCalled();
    expect((await screen.findAllByText('資料庫系統 作業')).length).toBeGreaterThan(0);
  } finally {
    await act(async () => root?.unmount());
    container.remove();
  }
});

it('shows confirmed work and retry together when another source failed', async () => {
  state.session = { context: 'test', platformAccountId: 'student' };
  vi.mocked(loadNuniHomeSections).mockResolvedValue(
    data('已載入課程', { tasksError: '部分測驗還沒讀到' }),
  );
  render(<HomePage />);
  expect(await screen.findByText('部分測驗還沒讀到')).toBeTruthy();
  expect(screen.getAllByText('已載入課程 作業').length).toBeGreaterThan(0);
  expect(screen.getByRole('button', { name: TODAY_COPY.retry })).toBeTruthy();
});

it('offers course joining for a verified empty nuni account', async () => {
  state.session = { context: 'test', platformAccountId: 'student' };
  vi.mocked(loadNuniHomeSections).mockResolvedValue({ courses: [], tasks: [], unreadCount: 0 });
  render(<HomePage />);
  expect((await screen.findByRole('link', { name: '加入 nuni 課程' })).getAttribute('href')).toBe(
    '/classroom',
  );
  expect(screen.queryByRole('alert')).toBeNull();
});

it('still offers course joining when the school LMS is not connected', async () => {
  state.session = { context: 'test', platformAccountId: 'student' };
  state.campusCatalogStatus = 'ready';
  state.coursework.view = {
    phase: 'disconnected',
    connection: null,
    snapshot: null,
    message: '連接 TronClass 後，可在這裡查看校方作業。',
    reconnect: false,
  };
  vi.mocked(loadNuniHomeSections).mockResolvedValue({ courses: [], tasks: [], unreadCount: 0 });
  render(
    <TronClassConnectProvider enabled={true}>
      <HomePage />
    </TronClassConnectProvider>,
  );
  const join = await screen.findByRole('link', { name: '加入 nuni 課程' });
  expect(join.getAttribute('href')).toMatch(/^\/classroom(?:\?|$)/);
  const entry = screen.getByRole('link', { name: '查看玩課雲課程' });
  expect(new URL(entry.getAttribute('href')!, 'https://campus.local').pathname).toBe('/tronclass');
  expect(screen.queryByRole('link', { name: '登入 TronClass' })).toBeNull();
  expect(screen.queryByRole('region', { name: '尚未連接校方課程' })).toBeNull();
  expect(screen.queryByRole('region', { name: '暫時讀不到課程資料' })).toBeNull();
  expect(screen.queryByText('部分課程資料尚未讀到，請重試。')).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
});

it('keeps an unconnected school separate from an actual nuni read failure', async () => {
  state.session = { context: 'test', platformAccountId: 'student' };
  state.campusCatalogStatus = 'ready';
  state.coursework.view = {
    phase: 'disconnected',
    connection: null,
    snapshot: null,
    message: '連接 TronClass 後，可在這裡查看校方作業。',
    reconnect: false,
  };
  vi.mocked(loadNuniHomeSections).mockRejectedValue(new Error('offline'));
  render(
    <TronClassConnectProvider enabled={true}>
      <HomePage />
    </TronClassConnectProvider>,
  );
  const failure = await screen.findByRole('region', { name: '暫時讀不到課程資料' });
  expect(within(failure).getByRole('button', { name: '重試 nuni 課程' })).toBeTruthy();
  expect(within(failure).queryByRole('button', { name: '重試學校課程' })).toBeNull();
  expect(within(failure).queryByRole('link', { name: '登入 TronClass' })).toBeNull();
  expect(screen.queryByRole('region', { name: '尚未連接校方課程' })).toBeNull();
  expect(screen.queryByRole('link', { name: '登入 TronClass' })).toBeNull();
});

it('waits for the assignment response after courses arrive before choosing an empty-state action', async () => {
  state.uid = null;
  state.session = { context: 'test', platformAccountId: 'student' };
  let finish!: (value: HomeData) => void;
  vi.mocked(loadNuniHomeSections).mockImplementationOnce((_request, _account, onCourses) => {
    onCourses?.(data('剛讀到的課程', { tasks: [] }));
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  render(<HomePage />);
  expect(await screen.findByText('正在確認作業與期限…')).toBeTruthy();
  expect(screen.queryByRole('region', { name: '建立第一份課表' })).toBeNull();
  expect(screen.queryByText('目前已讀取的課程中，沒有今日或即將到期的作業。')).toBeNull();
  await act(async () => finish(data('剛讀到的課程')));
  expect(screen.getByTestId('next-action').textContent).toContain('剛讀到的課程 作業');
  expect(screen.queryByText('正在確認作業與期限…')).toBeNull();
  expect(screen.queryByRole('region', { name: '建立第一份課表' })).toBeNull();
});

it('keeps confirmed setup and service links focused while a complete account snapshot refreshes', async () => {
  state.uid = null;
  state.session = { context: 'test', platformAccountId: 'student' };
  let finish!: (value: HomeData) => void;
  const empty: HomeData = { courses: [], tasks: [], unreadCount: 0 };
  vi.mocked(loadNuniHomeSections)
    .mockResolvedValueOnce(empty)
    .mockImplementationOnce((_request, _account, onCourses) => {
      onCourses?.(empty);
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
  render(<HomePage />);
  const join = await screen.findByRole('link', { name: '加入 nuni 課程' });
  const calendar = screen.getByRole('link', { name: '查看行事曆' });
  const bus = screen.getByRole('link', { name: /查公車/ });
  calendar.focus();
  await act(async () => window.dispatchEvent(new Event('pageshow')));
  expect(screen.getByRole('link', { name: '加入 nuni 課程' })).toBe(join);
  expect(screen.getByRole('link', { name: '查看行事曆' })).toBe(calendar);
  expect(screen.getByRole('link', { name: /查公車/ })).toBe(bus);
  expect(document.activeElement).toBe(calendar);
  expect(screen.queryByText('目前已讀取的課程中，沒有今日或即將到期的作業。')).toBeNull();
  await act(async () => finish(empty));
  expect(document.activeElement).toBe(calendar);
  expect(screen.getByRole('link', { name: /查公車/ })).toBe(bus);
});

it('keeps Firebase work when nuni is also signed in and hides it on Firebase account change', async () => {
  state.session = { context: 'session-a', platformAccountId: 'student-a' };
  vi.mocked(loadNuniHomeSections).mockResolvedValue(data('nuni 課程'));
  vi.mocked(loadHomeData)
    .mockResolvedValueOnce(data('Firebase 私人課程'))
    .mockImplementationOnce(() => new Promise(() => {}));
  const view = render(<HomePage />);
  expect((await screen.findAllByText('Firebase 私人課程 作業')).length).toBeGreaterThan(0);
  expect(screen.getAllByText('nuni 課程 作業').length).toBeGreaterThan(0);
  state.uid = 'bob';
  view.rerender(<HomePage />);
  expect(screen.queryByText('Firebase 私人課程 作業')).toBeNull();
  await waitFor(() => expect(loadHomeData).toHaveBeenLastCalledWith('bob'));
});

it('retains Firebase tasks and revalidates an expired nuni session', async () => {
  state.session = { context: 'session-a', platformAccountId: 'student-a' };
  vi.mocked(loadNuniHomeSections).mockRejectedValue(new NuniError(401, 'SESSION_CHANGED'));
  vi.mocked(loadHomeData).mockResolvedValue(data('Firebase 課程'));
  render(<HomePage />);
  expect((await screen.findAllByText('Firebase 課程 作業')).length).toBeGreaterThan(0);
  expect(state.refresh).toHaveBeenCalledTimes(1);
  expect(screen.getByText('部分課程資料尚未讀到，請重試。')).toBeTruthy();
});

it('budgets first available work at 100ms with a 2000ms second source and two overview loads', async () => {
  state.session = { context: 'test', platformAccountId: 'student' };
  vi.useFakeTimers();
  vi.mocked(loadNuniHomeSections).mockImplementation(
    () =>
      new Promise((resolve) => {
        setTimeout(() => resolve(data('快速來源')), 100);
      }),
  );
  vi.mocked(loadHomeData).mockImplementation(
    () =>
      new Promise((resolve) => {
        setTimeout(() => resolve(data('慢速來源')), 2000);
      }),
  );
  try {
    render(<HomePage />);
    expect(screen.getAllByRole('link').length).toBeGreaterThan(0);
    await act(async () => vi.advanceTimersByTimeAsync(100));
    expect(screen.getAllByText('快速來源 作業').length).toBeGreaterThan(0);
    expect(screen.queryByText('慢速來源 作業')).toBeNull();
    expect(screen.queryByRole('button', { name: TODAY_COPY.retry })).toBeNull();
    expect(screen.queryByRole('alert')).toBeNull();
    expect(loadNuniHomeSections).toHaveBeenCalledTimes(1);
    expect(loadHomeData).toHaveBeenCalledTimes(1);
    expect(screen.queryByText(TODAY_COPY.emptyDay)).toBeNull();
    await act(async () => vi.advanceTimersByTimeAsync(1900));
    expect(screen.getAllByText('慢速來源 作業').length).toBeGreaterThan(0);
  } finally {
    vi.useRealTimers();
  }
});

it('retries only the failed source while keeping successful work visible', async () => {
  state.session = { context: 'test', platformAccountId: 'student' };
  vi.mocked(loadNuniHomeSections).mockResolvedValue(data('保留的課程'));
  vi.mocked(loadHomeData)
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(data('重試課程'));
  render(<HomePage />);
  const retry = await screen.findByRole('button', { name: '重試校園課程' });
  await act(async () => retry.click());
  expect((await screen.findAllByText('重試課程 作業')).length).toBeGreaterThan(0);
  expect(screen.getAllByText('保留的課程 作業').length).toBeGreaterThan(0);
  expect(loadNuniHomeSections).toHaveBeenCalledTimes(1);
  expect(loadHomeData).toHaveBeenCalledTimes(2);
});

it('offers separate retries when both sources fail', async () => {
  state.session = { context: 'test', platformAccountId: 'student' };
  vi.mocked(loadNuniHomeSections).mockRejectedValue(new Error('offline'));
  vi.mocked(loadHomeData).mockRejectedValue(new Error('offline'));
  render(<HomePage />);
  expect(await screen.findByRole('button', { name: '重試 nuni 課程' })).toBeTruthy();
  expect(await screen.findByRole('button', { name: '重試校園課程' })).toBeTruthy();
  expect(screen.queryByText(TODAY_COPY.emptyDay)).toBeNull();
});

it('publishes teaching navigation before work finishes and keeps the previous work during refresh', async () => {
  state.uid = null;
  state.session = { context: 'test', platformAccountId: 'teacher' };
  let finish!: (value: HomeData) => void;
  vi.mocked(loadNuniHomeSections).mockImplementation((_transport, _account, onCourses) => {
    onCourses({
      courses: [{ id: 'teach', name: '先到的授課', role: 'co-teacher', unreadCount: 0 }],
      tasks: [],
      unreadCount: 0,
    });
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  render(<HomePage />);
  expect(await screen.findByRole('link', { name: /先到的授課/ })).toBeTruthy();
  // Loading is not a standing caption; the work area holds its place instead.
  expect(screen.queryByText(/課程讀取中/)).toBeNull();
  await act(async () => finish(data('完成來源')));
  expect(screen.getAllByText('完成來源 作業').length).toBeGreaterThan(0);
  await act(async () => window.dispatchEvent(new Event('pageshow')));
  expect(screen.getAllByText('完成來源 作業').length).toBeGreaterThan(0);
});

it('ignores late data and course callbacks after switching accounts', async () => {
  state.uid = null;
  state.session = { context: 'old', platformAccountId: 'old' };
  let finish!: (value: HomeData) => void;
  let publish!: (value: HomeData) => void;
  vi.mocked(loadNuniHomeSections)
    .mockImplementationOnce((_transport, _account, onCourses) => {
      publish = onCourses;
      return new Promise((resolve) => {
        finish = resolve;
      });
    })
    .mockResolvedValueOnce(data('新帳號'));
  const view = render(<HomePage />);
  state.session = { context: 'new', platformAccountId: 'new' };
  view.rerender(<HomePage />);
  await screen.findAllByText('新帳號 作業');
  await act(async () => {
    publish(data('舊帳號'));
    finish(data('舊帳號'));
  });
  expect(screen.queryByText('舊帳號 作業')).toBeNull();
  expect(screen.getAllByText('新帳號 作業').length).toBeGreaterThan(0);
});

it('keeps source containers and main order through delayed loads and background refresh', async () => {
  state.session = { context: 'test', platformAccountId: 'student' };
  let finishNuni!: (value: HomeData) => void;
  let finishSchool!: (value: HomeData) => void;
  vi.mocked(loadNuniHomeSections).mockImplementation(
    () =>
      new Promise((resolve) => {
        finishNuni = resolve;
      }),
  );
  vi.mocked(loadHomeData).mockImplementation(
    () =>
      new Promise((resolve) => {
        finishSchool = resolve;
      }),
  );
  const view = render(<HomePage />);
  const main = view.container.querySelector('main')!;
  const children = Array.from(main.children);
  expect(screen.queryAllByRole('region', { name: /課程讀取狀態/ })).toHaveLength(0);
  const verify = () => {
    expect(main.children).toHaveLength(children.length);
    children.forEach((child, index) => expect(main.children[index]).toBe(child));
  };
  await act(async () => finishNuni(data('快速來源')));
  verify();
  await act(async () => finishSchool(data('慢速來源')));
  verify();
  await act(async () => window.dispatchEvent(new Event('pageshow')));
  verify();
  await act(async () => window.dispatchEvent(new Event('pageshow')));
  expect(loadNuniHomeSections).toHaveBeenCalledTimes(2);
  expect(loadHomeData).toHaveBeenCalledTimes(2);
  await act(async () => {
    finishNuni(data('快速來源'));
    finishSchool(data('慢速來源'));
  });
  verify();
});

it.each(['failed', 'incomplete'])(
  'deduplicates repeated todo retries for a %s source',
  async (kind) => {
    state.session = { context: 'test', platformAccountId: 'student' };
    vi.mocked(loadHomeData).mockResolvedValue(data('成功來源'));
    let finish!: (value: HomeData) => void;
    if (kind === 'failed')
      vi.mocked(loadNuniHomeSections).mockRejectedValueOnce(new Error('offline'));
    else
      vi.mocked(loadNuniHomeSections).mockResolvedValueOnce(
        data('部分來源', { tasksError: '測驗讀取失敗' }),
      );
    vi.mocked(loadNuniHomeSections).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    render(<HomePage />);
    const retry = await screen.findByRole('button', { name: TODAY_COPY.retry });
    await act(async () => {
      retry.click();
      retry.click();
      retry.click();
    });
    expect(loadNuniHomeSections).toHaveBeenCalledTimes(2);
    expect(loadHomeData).toHaveBeenCalledTimes(1);
    await act(async () => finish(data('恢復來源')));
    expect(screen.queryByRole('button', { name: TODAY_COPY.retry })).toBeNull();
  },
);

it('does not offer error retry while course callbacks have arrived but work is pending', async () => {
  state.session = { context: 'test', platformAccountId: 'student' };
  let finish!: (value: HomeData) => void;
  vi.mocked(loadNuniHomeSections).mockImplementation((_transport, _account, onCourses) => {
    onCourses(data('先到課程', { tasks: [] }));
    return new Promise((resolve) => {
      finish = resolve;
    });
  });
  vi.mocked(loadHomeData).mockImplementation(() => new Promise(() => {}));
  render(<HomePage />);
  await waitFor(() => expect(loadNuniHomeSections).toHaveBeenCalled());
  expect(screen.queryByText(/nuni 課程讀取中/)).toBeNull();
  expect(screen.queryByRole('alert')).toBeNull();
  expect(screen.queryByRole('button', { name: /再試一次|重試.*課程/ })).toBeNull();
  await act(async () => finish(data('先到課程')));
  expect(screen.queryByRole('button', { name: /再試一次|重試.*課程/ })).toBeNull();
});

it.each(['nuni', 'school'])(
  'waits for both sources when %s arrives first and recalculates after refresh',
  async (first) => {
    state.session = { context: 'test', platformAccountId: 'teacher' };
    let finishSchool!: (value: HomeData) => void;
    const teachingData = data('授課來源', {
      courses: [{ id: 'teach', name: '授課來源', role: 'owner-teacher', unreadCount: 0 }],
      tasks: [],
    });
    const fast = first === 'nuni' ? loadNuniHomeSections : loadHomeData;
    const slow = first === 'nuni' ? loadHomeData : loadNuniHomeSections;
    vi.mocked(fast).mockResolvedValue(teachingData);
    vi.mocked(slow).mockImplementation(
      () =>
        new Promise((resolve) => {
          finishSchool = resolve;
        }),
    );
    render(<HomePage />);
    await screen.findByRole('heading', { name: /授課與協作/ });
    expect(screen.queryByTestId('teacher-today')).toBeNull();
    await act(async () => finishSchool(data('學生來源')));
    const today = screen.getByTestId('student-today');
    expect(screen.queryByTestId('teacher-today')).toBeNull();
    await act(async () => window.dispatchEvent(new Event('pageshow')));
    expect(screen.getByTestId('student-today')).toBe(today);
    await act(async () => finishSchool({ courses: [], tasks: [], unreadCount: 0 }));
    expect(screen.queryByTestId('student-today')).toBeNull();
    expect(screen.getByTestId('teacher-today')).toBeTruthy();
  },
);

it('places long source messages and reachable retry controls after the primary content', async () => {
  state.session = { context: 'test', platformAccountId: 'student' };
  const message = 'LongUnbrokenError'.repeat(200);
  const formatMessage = vi.spyOn(nuniMessages, 'nuniErrorMessage').mockReturnValueOnce(message);
  vi.mocked(loadNuniHomeSections).mockRejectedValue(new NuniError(503, 'NETWORK_ERROR'));
  render(<HomePage />);
  const retry = await screen.findByRole('button', { name: /重試 nuni 課程/ });
  const statuses = screen.getByRole('region', { name: '暫時讀不到課程資料' });
  expect(
    screen.getByTestId('student-today').compareDocumentPosition(statuses) &
      Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  expect(retry.closest('section')?.textContent).toContain(message);
  formatMessage.mockRestore();
  expect(statuses.querySelector('[aria-hidden]')).toBeNull();
});

it.each(['dual', 'student', 'empty'])(
  'recalculates a teacher home after a completed %s background refresh',
  async (mode) => {
    const teaching = { id: 'teach', name: '原授課', role: 'owner-teacher', unreadCount: 0 };
    let finish!: (value: HomeData) => void;
    vi.mocked(loadHomeData)
      .mockResolvedValueOnce(data('原授課', { courses: [teaching], tasks: [] }))
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finish = resolve;
          }),
      );
    render(<HomePage />);
    await screen.findByTestId('teacher-today');
    await act(async () => window.dispatchEvent(new Event('pageshow')));
    expect(screen.getByTestId('teacher-today')).toBeTruthy();
    const next =
      mode === 'empty'
        ? { courses: [], tasks: [], unreadCount: 0 }
        : data('新增修課', {
            courses: [
              ...(mode === 'dual' ? [teaching] : []),
              { id: 'study', name: '新增修課', role: 'student', unreadCount: 0 },
            ],
          });
    await act(async () => finish(next));
    expect(loadHomeData).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('student-today')).toBeTruthy();
    expect(screen.queryByTestId('teacher-today')).toBeNull();
    if (mode !== 'empty') expect(screen.getAllByText('新增修課 作業').length).toBeGreaterThan(0);
  },
);

it('shows refreshed assignment links when an open conversation keeps the teacher home visible', async () => {
  const teaching = { id: 'teach', name: '教學實習', role: 'owner-teacher', unreadCount: 0 };
  vi.mocked(loadHomeData)
    .mockResolvedValueOnce(data('教學實習', { courses: [teaching], tasks: [] }))
    .mockResolvedValueOnce(
      data('教學實習', {
        courses: [teaching],
        tasks: [
          {
            id: 'hw-1',
            courseId: 'teach',
            courseName: '教學實習',
            title: '教學實習作業',
            dueAt: '2099-01-02T12:30:00Z',
            href: '/course/teach#assignment-hw-1',
          },
        ],
      }),
    );
  render(<HomePage />);
  await screen.findByTestId('teacher-today');
  fireEvent.click(screen.getByRole('button', { name: '頁首助理' }));
  const question = await screen.findByRole('searchbox', { name: '想做什麼？' });

  await act(async () => window.dispatchEvent(new Event('pageshow')));

  const teacherToday = within(screen.getByTestId('teacher-today'));
  const due = within(teacherToday.getByRole('region', { name: '即將到期作業' }));
  expect(due.getByRole('link', { name: /教學實習作業/ }).getAttribute('href')).toBe(
    '/course/teach#assignment-hw-1',
  );
  expect(screen.getByRole('searchbox', { name: '想做什麼？' })).toBe(question);
});

it.each(['teacher', 'student'])(
  'retains previous %s data and mode when a background source fails',
  async (mode) => {
    const previous =
      mode === 'teacher'
        ? data('保留授課', {
            courses: [{ id: 'teach', name: '保留授課', role: 'owner-teacher', unreadCount: 0 }],
            tasks: [],
          })
        : data('保留修課');
    vi.mocked(loadHomeData)
      .mockResolvedValueOnce(previous)
      .mockRejectedValueOnce(new FirebaseError('unavailable', 'offline'));
    render(<HomePage />);
    if (mode === 'teacher') await screen.findByTestId('teacher-today');
    else await screen.findAllByText('保留修課 作業');
    await act(async () => window.dispatchEvent(new Event('pageshow')));
    expect(await screen.findByRole('button', { name: '重試校園課程' })).toBeTruthy();
    if (mode === 'teacher') {
      expect(screen.getByTestId('teacher-today')).toBeTruthy();
      expect(
        within(screen.getByTestId('teacher-today')).getByRole('link', { name: /保留授課/ }),
      ).toBeTruthy();
      expect(screen.getAllByRole('link', { name: /保留授課/ })).toHaveLength(1);
      expect(document.getElementById('teaching-courses')).toBeNull();
    } else expect(screen.getAllByText('保留修課 作業').length).toBeGreaterThan(0);
  },
);

it('keeps the teacher mode until both background sources finish, including course callbacks', async () => {
  state.session = { context: 'test', platformAccountId: 'teacher' };
  const teaching = data('授課', {
    courses: [{ id: 'teach', name: '授課', role: 'owner-teacher', unreadCount: 0 }],
    tasks: [],
  });
  let finish!: (value: HomeData) => void;
  vi.mocked(loadHomeData).mockResolvedValueOnce(teaching).mockResolvedValueOnce(data('新增修課'));
  vi.mocked(loadNuniHomeSections)
    .mockResolvedValueOnce({ courses: [], tasks: [], unreadCount: 0 })
    .mockImplementationOnce((_transport, _account, onCourses) => {
      onCourses(data('分批課程', { tasks: [] }));
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
  render(<HomePage />);
  await screen.findByTestId('teacher-today');
  await act(async () => window.dispatchEvent(new Event('pageshow')));
  expect(screen.getByTestId('teacher-today')).toBeTruthy();
  await act(async () => finish({ courses: [], tasks: [], unreadCount: 0 }));
  expect(screen.getByTestId('student-today')).toBeTruthy();
  expect(screen.getAllByText('新增修課 作業').length).toBeGreaterThan(0);
});

it.each([
  ['permission-denied', false],
  ['permission-denied', true],
  ['unauthenticated', true],
  ['invalid-argument', true],
])(
  'clears school data after %s (FirebaseError: %s) without hiding the other source',
  async (code, firebase) => {
    state.session = { context: 'test', platformAccountId: 'student' };
    vi.mocked(loadNuniHomeSections).mockResolvedValue(data('可用來源'));
    vi.mocked(loadHomeData)
      .mockResolvedValueOnce(
        data('已撤權課程', {
          recentFeedback: [
            {
              kind: 'assignment',
              id: 'reviewed',
              courseId: 'revoked',
              courseName: '已撤權課程',
              title: '撤權成績',
              feedback: '撤權評語',
              score: 92,
              reviewedAt: '2026-10-01T00:00:00Z',
              href: '/course/revoked',
            },
          ],
        }),
      )
      .mockRejectedValueOnce(
        firebase
          ? new FirebaseError(code, 'school read failed')
          : Object.assign(new Error('permission-denied'), { code }),
      );
    render(<HomePage />);
    expect((await screen.findAllByText('已撤權課程 作業')).length).toBeGreaterThan(0);
    expect(screen.getByText('成績：92')).toBeTruthy();
    expect(screen.getByText('老師評語：撤權評語')).toBeTruthy();
    await act(async () => window.dispatchEvent(new Event('pageshow')));
    await screen.findByRole('button', { name: '重試校園課程' });
    expect(screen.queryByText('已撤權課程 作業')).toBeNull();
    expect(screen.queryByText('已撤權課程')).toBeNull();
    expect(screen.queryByText('成績：92')).toBeNull();
    expect(screen.queryByText('老師評語：撤權評語')).toBeNull();
    expect(screen.getAllByText('可用來源 作業').length).toBeGreaterThan(0);
    if (code === 'permission-denied')
      expect(screen.getByText(/校園課程存取權限已失效/)).toBeTruthy();
    if (code === 'unauthenticated') expect(screen.getByText(/校園登入驗證已失效/)).toBeTruthy();
    expect(state.refresh).not.toHaveBeenCalled();
  },
);

it('opens the Today text input from the header and starts recording only from its explicit voice control', async () => {
  state.uid = null;
  const start = vi.fn();
  vi.stubGlobal(
    'SpeechRecognition',
    class {
      start = start;
      abort = vi.fn();
    },
  );
  try {
    render(<HomePage />);
    const panel = screen.getByText('打字或語音詢問').closest('details')!;
    expect(panel.open).toBe(false);
    const shortcut = screen.getByRole('button', { name: '頁首助理' });
    fireEvent.click(shortcut);
    expect(panel.open).toBe(true);
    const input = await screen.findByRole('textbox', { name: '問 nuni' });
    expect(document.activeElement).toBe(input);
    expect(start).not.toHaveBeenCalled();
    const mic = await screen.findByRole('button', { name: '使用語音輸入' });
    fireEvent.click(mic);
    expect(start).toHaveBeenCalledOnce();
    fireEvent.click(shortcut);
    expect(start).toHaveBeenCalledOnce();
    expect(mic.getAttribute('aria-pressed')).toBe('true');
  } finally {
    vi.unstubAllGlobals();
  }
});

it('focuses the Today input from the header when the browser lacks speech recognition', async () => {
  state.uid = null;
  render(<HomePage />);
  fireEvent.click(screen.getByRole('button', { name: '頁首助理' }));
  const input = await screen.findByRole('textbox', { name: '問 nuni' });
  expect(document.activeElement).toBe(input);
});

it('keeps the requested Today disclosure open through the first campus resolution', async () => {
  state.selectedSchoolId = null;
  state.campusLoading = true;
  const start = vi.fn();
  vi.stubGlobal(
    'SpeechRecognition',
    class {
      start = start;
      abort = vi.fn();
    },
  );
  try {
    const view = render(<HomePage />);
    fireEvent.click(screen.getByRole('button', { name: '頁首助理' }));
    const panel = screen.getByText('打字或語音詢問').closest('details')!;
    expect(panel.open).toBe(true);
    await screen.findByText('正在確認瀏覽校園…');
    expect(screen.queryByRole('searchbox', { name: '想做什麼？' })).toBeNull();
    state.campusLoading = false;
    state.selectedSchoolId = 'pu';
    view.rerender(<HomePage />);
    const field = await screen.findByRole('searchbox', { name: '想做什麼？' });
    expect(screen.getByText('打字或語音詢問').closest('details')).toBe(panel);
    expect(panel.open).toBe(true);
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect(start).not.toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('respects closing the Today disclosure before its first campus is ready', async () => {
  state.selectedSchoolId = null;
  state.campusLoading = true;
  const view = render(<HomePage />);
  const trigger = screen.getByRole('button', { name: '頁首助理' });
  trigger.focus();
  fireEvent.click(trigger);
  const panel = screen.getByText('打字或語音詢問').closest('details')!;
  await screen.findByText('正在確認瀏覽校園…');
  fireEvent.keyDown(panel, { key: 'Escape' });
  state.campusLoading = false;
  state.selectedSchoolId = 'pu';
  view.rerender(<HomePage />);
  await act(async () => {});
  expect(screen.getByText('打字或語音詢問').closest('details')).toBe(panel);
  expect(panel.open).toBe(false);
  expect(trigger.getAttribute('aria-expanded')).toBe('false');
  expect(document.activeElement).toBe(trigger);
});

it('does not revive the confirmed Today draft after PU reloads as the same campus', async () => {
  const view = render(<HomePage />);
  const trigger = screen.getByRole('button', { name: '頁首助理' });
  fireEvent.click(trigger);
  const field = await screen.findByRole('searchbox', { name: '想做什麼？' });
  fireEvent.change(field, { target: { value: '已確認 PU 的舊問題' } });
  state.campusLoading = true;
  state.selectedSchoolId = null;
  view.rerender(<HomePage />);
  expect(screen.getByText('打字或語音詢問').closest('details')!.open).toBe(false);
  state.campusLoading = false;
  state.selectedSchoolId = 'pu';
  view.rerender(<HomePage />);
  expect(screen.getByText('打字或語音詢問').closest('details')!.open).toBe(false);
  fireEvent.click(trigger);
  expect(
    (await screen.findByRole<HTMLInputElement>('searchbox', { name: '想做什麼？' })).value,
  ).toBe('');
});

it.each(['account', 'campus'] as const)(
  'clears the Today disclosure after the confirmed %s changes',
  async (changed) => {
    state.selectedSchoolId = null;
    const view = render(<HomePage />);
    fireEvent.click(screen.getByRole('button', { name: '頁首助理' }));
    const field = await screen.findByRole('searchbox', { name: '想做什麼？' });
    fireEvent.change(field, { target: { value: '不限校園的問題' } });
    if (changed === 'account') state.uid = 'bob';
    else state.selectedSchoolId = 'pu';
    view.rerender(<HomePage />);
    expect(screen.getByText('打字或語音詢問').closest('details')!.open).toBe(false);
    expect(screen.queryByDisplayValue('不限校園的問題')).toBeNull();
  },
);

it('keeps the active question on screen while a late course load resolves the teacher view', async () => {
  let finish!: (result: HomeData) => void;
  vi.mocked(loadHomeData).mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  render(<HomePage />);
  fireEvent.click(screen.getByRole('button', { name: '頁首助理' }));
  const question = await screen.findByRole('searchbox', { name: '想做什麼？' });
  fireEvent.change(question, { target: { value: '我今天要去哪間教室？' } });
  await act(async () =>
    finish(
      data('資料庫', {
        courses: [{ id: 'teach', name: '資料庫', role: 'owner-teacher', unreadCount: 0 }],
        tasks: [],
      }),
    ),
  );
  expect(screen.getByRole('searchbox', { name: '想做什麼？' })).toBe(question);
  expect((question as HTMLInputElement).value).toBe('我今天要去哪間教室？');
  const summary = screen.getByText('打字或語音詢問').closest('summary')!;
  fireEvent.click(summary);
  await screen.findByTestId('teacher-today');
  expect(screen.getByText('打字或語音詢問').closest('details')!.open).toBe(false);
});

it('does not treat independent Firebase coursework as platform task identities when a read is partial', async () => {
  state.session = { context: 'a'.repeat(43), platformAccountId: 'alice-platform' };
  const platform = data('平台課程', {
    courses: [{ id: 'platform-course', name: '平台課程', role: 'student', unreadCount: 0 }],
    tasksError: '部分作業還沒讀到',
    tasks: [
      {
        kind: 'quiz',
        id: 'source-task-id',
        courseId: 'platform-course',
        courseName: '平台課程',
        title: '平台未完成測驗',
        dueAt: '2099-01-02T12:00:00+08:00',
      },
    ],
  });
  vi.mocked(loadHomeData).mockResolvedValue(data('學校課程'));
  vi.mocked(loadNuniHomeSections).mockResolvedValue(platform);
  render(<HomePage />);
  await waitFor(() =>
    expect(
      vi
        .mocked(TodayAgent)
        .mock.calls.some(([input]) => input.tasks.some((task) => task.id === 'source-task-id')),
    ).toBe(true),
  );
  const input = vi.mocked(TodayAgent).mock.calls.at(-1)![0];
  expect(input).toMatchObject({
    context: state.session.context,
    accountId: 'alice-platform',
    loading: false,
    compact: true,
    partialError: '部分作業還沒讀到',
  });
  expect(input.error).toBeUndefined();
  expect(input.tasks).toEqual(platform.tasks);
  expect(input.tasks.some((task) => task.courseName === '學校課程')).toBe(false);
});

it.each([false, true])('keeps school student work in the unified home when platform teaching is %s', async platformTeaching => {
  state.uid = null;
  state.campusCatalogStatus = 'ready';
  state.session = { context: 'a'.repeat(43), platformAccountId: 'alice-platform' };
  const revision = 'c'.repeat(32);
  state.coursework.view = { phase: 'ready', reconnect: false, message: '',
    connection: { schoolId: 'pu', connected: true, revision, account: 'student', userName: '同學', expiresAt: null },
    snapshot: { revision, fetchedAt: new Date().toISOString(), partial: false, errors: [],
      courses: [{ id: 12, courseRole: 'student', studentAuthorized: true, name: '校方資料庫', code: '', teachers: [], semester: null, status: 'ongoing', href: '' }],
      homework: [{ id: 51, courseId: 12, courseName: '校方資料庫', title: '校方期末報告',
        deadline: '2099-01-02T12:00:00+08:00', deadlineLabel: '', submitted: false, description: '', href: '' }],
      announcements: [], materials: [] } };
  vi.mocked(loadNuniHomeSections).mockResolvedValue({ courses: platformTeaching
    ? [{ id: 'teach', name: '教學實習', role: 'co-teacher', unreadCount: 0 }] : [], tasks: [], unreadCount: 0 });
  render(<TronClassConnectProvider enabled={true}><HomePage /></TronClassConnectProvider>);
  await waitFor(() => expect(vi.mocked(TodayAgent).mock.calls.at(-1)?.[0].tasks).toHaveLength(1));
  const task = vi.mocked(TodayAgent).mock.calls.at(-1)![0].tasks[0];
  expect(task).toMatchObject({ schoolId: 'pu', id: '51', courseId: '12', title: '校方期末報告',
    studyTarget: { source: 'tronclass', courseId: 12, homeworkId: 51, revision, kind: 'assignment' } });
  expect(task.href).toBe(`/tronclass?campus=pu&courseId=12&homeworkId=51&revision=${revision}`);
  expect(vi.mocked(TodaySchoolCoursework).mock.calls.at(-1)![0].coursework).toBe(state.coursework);
  expect(vi.mocked(TodaySchoolCoursework).mock.calls.at(-1)![0].integrated).toBe(true);
  expect(screen.getByRole('link', { name: /校方期末報告/ }).getAttribute('href')).toContain('/tronclass?');
  expect(state.coursework.load).not.toHaveBeenCalled();
  expect(screen.queryByTestId('teacher-today')).toBeNull();
  expect(screen.queryByRole('link', { name: '登入 TronClass' })).toBeNull();
});

it('renders 玩課雲課表 once independently of the live school coursework read', async () => {
  const revision = 'c'.repeat(32);
  state.uid = null;
  state.campusCatalogStatus = 'ready';
  state.session = {
    context: 'a'.repeat(43),
    platformAccountId: 'alice-platform',
    courseworkRevision: revision,
  };
  state.coursework.view = readyCourseworkView();
  vi.mocked(loadNuniHomeSections).mockResolvedValue({ courses: [], tasks: [], unreadCount: 0 });
  render(<TronClassConnectProvider enabled={true}><HomePage /></TronClassConnectProvider>);
  await waitFor(() => expect(vi.mocked(TodaySchoolCoursework).mock.calls.length).toBeGreaterThan(0));
  expect(screen.getAllByRole('heading', { name: '玩課雲課表' })).toHaveLength(1);
  const timetableProps = vi.mocked(LinkedSchoolTimetable).mock.calls.at(-1)![0];
  expect(timetableProps).toMatchObject({
    connectWhenDisconnected: false,
  });
  expect(timetableProps).not.toHaveProperty('coursework');
  expect(vi.mocked(TodaySchoolCoursework).mock.calls.at(-1)![0]).toMatchObject({
    integrated: true,
    coursework: state.coursework,
  });
});

it('keeps the student card entry off Today; it lives in 我的', async () => {
  vi.mocked(loadHomeData).mockResolvedValue(data('今天的課程'));
  render(<HomePage />);
  await screen.findByText('今天的課程 作業');
  expect(screen.getByRole('heading', { level: 1, name: '今天' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: /數位學生證.*開啟卡片/ })).toBeNull();
});

it('removes the platform agent while its session is uncertain even when school auth remains', async () => {
  state.session = { context: 'a'.repeat(43), platformAccountId: 'alice-platform' };
  state.sessionError = '登入狀態尚未核對';
  vi.mocked(loadHomeData).mockResolvedValue(data('學校課程'));
  vi.mocked(loadNuniHomeSections).mockResolvedValue(data('平台課程'));
  render(<HomePage />);
  await screen.findAllByText('學校課程 作業');
  expect(TodayAgent).not.toHaveBeenCalled();
});


it('uses the shared school read once for Today and exact planning targets, then retires its rows on revision loss', async () => {
  state.session = { context: 'a'.repeat(43), platformAccountId: 'platform-alice' };
  state.campusCatalogStatus = 'ready';
  const revision = 'a'.repeat(32);
  const connection = { schoolId: 'pu' as const, connected: true as const, revision, account: 'student', userName: '同學', expiresAt: null };
  state.coursework.view = { phase: 'ready', reconnect: false, message: '', connection, snapshot: {
    revision, fetchedAt: new Date().toISOString(), partial: false, errors: [],
    courses: [{ id: 12, courseRole: 'student', studentAuthorized: true, name: '校方資料庫', code: '', teachers: [], semester: null, status: 'ongoing', href: '' }],
    homework: [{ id: 51, courseId: 12, courseName: '校方資料庫', title: '校方期末實作',
      deadline: new Date(Date.now() + 86_400_000).toISOString(), submitted: false,
      deadlineLabel: '', description: '', href: 'https://untrusted.example' }], announcements: [], materials: [] } };
  vi.mocked(loadNuniHomeSections).mockResolvedValue({ courses: [], tasks: [], unreadCount: 0 });
  const view = render(<HomePage />);
  await screen.findByText('校方期末實作');
  expect(screen.getAllByText('校方期末實作')).toHaveLength(1);
  const planned = vi.mocked(TodayAgent).mock.calls.at(-1)![0].tasks;
  expect(planned).toHaveLength(1);
  expect(planned[0].studyTarget).toEqual({ source: 'tronclass', courseId: 12, homeworkId: 51, revision, kind: 'assignment' });
  expect(screen.getAllByRole('link').some(link => {
    const href = link.getAttribute('href') ?? '';
    return href.startsWith('/tronclass?') && href.includes('homeworkId=51') && href.includes(`revision=${revision}`);
  })).toBe(true);
  state.coursework.view = { ...state.coursework.view, phase: 'checking', snapshot: null };
  await act(async () => view.rerender(<HomePage />));
  expect(screen.queryByText('校方期末實作')).toBeNull();
  expect(vi.mocked(TodayAgent).mock.calls.at(-1)![0].tasks).toEqual([]);
});


it.each(['ready', 'reading'] as const)('keeps the school connection entry off a connected %s source even without Firebase auth', async phase => {
  state.uid = null;
  state.session = { context: 'a'.repeat(43), platformAccountId: 'platform-alice' };
  state.campusCatalogStatus = 'ready';
  state.coursework.view = { phase, reconnect: false, message: '', snapshot: null,
    connection: { schoolId: 'pu', connected: true, revision: 'a'.repeat(32),
      account: 'student', userName: '同學', expiresAt: null } };
  vi.mocked(loadNuniHomeSections).mockResolvedValue({ courses: [], tasks: [], unreadCount: 0 });
  const element = <TronClassConnectProvider enabled={true}><HomePage /></TronClassConnectProvider>;
  const view = render(element);
  await waitFor(() => expect(loadNuniHomeSections).toHaveBeenCalled());
  expect(screen.queryByRole('link', { name: '開啟玩課雲' })).toBeNull();
  expect(screen.queryByRole('link', { name: '查看玩課雲課程' })).toBeNull();
  state.coursework.view = { ...state.coursework.view, phase: 'disconnected', connection: null };
  await act(async () => view.rerender(<TronClassConnectProvider enabled={true}><HomePage /></TronClassConnectProvider>));
  // A disconnected school source is handled by the 課務 not-connected state, not a Today notice.
  expect(screen.queryByText(/E 校園資料擷取暫停/)).toBeNull();
  // The TronClass entry returns as a Today setup row once the school source disconnects.
  expect(new URL(screen.getByRole('link', { name: '查看玩課雲課程' }).getAttribute('href')!, 'https://campus.local').pathname).toBe('/tronclass');
});
