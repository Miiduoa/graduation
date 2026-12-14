import { schoolTimetableRecords } from '@/lib/schoolTimetableRecords';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanCourse, cleanMeta } from '@campus/shared';
import { TODAY_COPY } from '@campus/shared/src/pickNextAction';
import { CampusProviders } from '@/components/CampusProviders';
import { schoolPreferenceKey, useSelectedSchool } from '@/components/SelectedSchoolProvider';
import { StudentTodayPage } from '@/components/today/StudentToday';
import { useNuniSession } from '@/features/nuni/Session';
import { usePersonalImportScope } from '@/lib/usePersonalImports';
import { savePersonalImportBatch } from '@/lib/personalImports';
import { loadPersonalTimetable, savePersonalTimetable } from '@/lib/timetable/store';
import type { TronClassCourseworkView } from '@/lib/useTronClassCoursework';
import { classExceptionOriginal, classMeetingKey, manualClassRecords, type ClassException } from '@campus/shared/src/timetable/classExceptions';

const state = vi.hoisted(() => ({
  search: 'campus=ntu',
  pathname: '/',
  session: { authenticated: false } as Record<string, unknown>,
  unexpected: [] as string[],
  auth: { user: null, loading: false, error: null },
  catalogResponse: null as Promise<Response> | null,
  schoolView: undefined as TronClassCourseworkView | undefined,
}));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => state.auth, useOptionalAuth: () => null }));
vi.mock('@/components/imports/PersonalImportSync', () => ({
  PersonalImportSyncBridge: () => null,
}));
vi.mock('@/components/TronClassConnectProvider', () => ({
  TronClassConnectProvider: ({ children }: { children: React.ReactNode }) => children,
  useTronClassConnectEnabled: () => false,
}));
vi.mock('@/components/today/TodayUnreadNotifications', () => ({
  TodayUnreadNotifications: () => null,
}));
vi.mock('@/lib/firebase', () => ({
  isFirebaseConfigured: () => false,
  getAuth: () => null,
  getDb: () => {
    throw new Error('No real Firestore allowed');
  },
  getFunctionsInstance: () => {
    throw new Error('No real callable allowed');
  },
  getCloudFunctionUrl: () => {
    throw new Error('No real callable allowed');
  },
}));
vi.mock('next/navigation', () => ({
  usePathname: () => state.pathname,
  useSearchParams: () => new URLSearchParams(state.search),
  useRouter: () => ({
    replace: (href: string) => {
      const next = new URL(href, 'https://fixture.invalid');
      state.pathname = next.pathname;
      state.search = next.search.slice(1);
    },
  }),
}));
vi.mock('next/link', () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
    transitionTypes?: string[];
  }) => {
    // View-transition types are a Link option, not an anchor attribute.
    const anchor: Record<string, unknown> = { ...props };
    delete anchor.transitionTypes;
    return (
      <a href={href} {...anchor}>
        {children}
      </a>
    );
  },
}));

const ACCOUNT = 'pa_11111111-1111-4111-8111-111111111111';
const now = new Date('2026-11-02T00:00:00Z');
const TITLE = '合成個人課程';
const catalog = [
  { id: 'pu', name: '合成校園 PU' },
  { id: 'ntu', name: '合成校園 NTU' },
  { id: 'ncku', name: '合成校園 NCKU' },
];

function Bound({ at = now }: { at?: Date }) {
  const session = useNuniSession();
  const school = useSelectedSchool();
  const scope = usePersonalImportScope();
  return (
    <>
      <output data-testid="scope">
        {scope.loading ? 'loading' : `${scope.scope.owner}|${school.selectedSchoolId}`}
      </output>
      <output data-testid="catalog">{school.catalogStatus}</output>
      <StudentTodayPage
        platformSession={state.schoolView && session.session ? {
          accountId: session.session.platformAccountId, context: session.session.context,
        } : undefined}
        schoolTimetableData={schoolTimetableRecords(state.schoolView, scope.scope.schoolId, at.getTime())}
        now={at}
        updatedAt={null}
        signedIn={!!session.session}
        unsigned={!session.session}
        skeleton={false}
        todos={[]}
        todosError=""
        lmsUnconnected={!!session.session}
        onRetryTodos={() => {}}
      />
    </>
  );
}
function App({ at }: { at?: Date }) {
  return (
    <CampusProviders>
      <Bound at={at} />
    </CampusProviders>
  );
}

beforeEach(() => {
  Object.assign(state, {
    search: 'campus=ntu',
    pathname: '/',
    session: { authenticated: false },
    unexpected: [],
    auth: { user: null, loading: false, error: null },
    catalogResponse: null,
    schoolView: undefined,
  });
  window.scrollTo = vi.fn();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  Object.defineProperty(navigator, 'locks', {
    configurable: true,
    value: { request: (_key: string, action: () => unknown) => Promise.resolve().then(action) },
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method || 'GET';
      if (method === 'GET' && init?.body === undefined && url === '/api/schools')
        return (
          state.catalogResponse ??
          new Response(JSON.stringify({ schools: catalog }), { status: 200 })
        );
      if (method === 'GET' && init?.body === undefined && url === '/api/nuni/session') {
        return new Response(JSON.stringify(state.session), { status: 200 });
      }
      state.unexpected.push(`${method} ${url}`);
      throw new Error('Only synthetic catalog/session GET is allowed');
    }),
  );
});
afterEach(() => {
  expect(state.unexpected).toEqual([]);
  vi.unstubAllGlobals();
});

function prepare(identity: 'guest' | 'platform') {
  if (identity === 'platform')
    state.session = {
      authenticated: true,
      platformAccountId: ACCOUNT,
      isPlatformOperator: false,
      context: 'a'.repeat(43),
    };
  const owner = identity === 'platform' ? `platform:${ACCOUNT}` : 'guest';
  localStorage.setItem(
    schoolPreferenceKey(identity === 'platform' ? `|${ACCOUNT}` : null),
    JSON.stringify({ schoolId: 'pu' }),
  );
  return owner;
}

function schoolView(): TronClassCourseworkView {
  const revision = 'a'.repeat(32);
  return {
    phase: 'ready', message: '', reconnect: false,
    connection: { schoolId: 'pu', connected: true, revision, account: 'synthetic', userName: '測試學生', expiresAt: null },
    snapshot: { revision, fetchedAt: now.toISOString(), partial: false, errors: [], homework: [], announcements: [], materials: [],
      courses: [{ id: 12, name: '自動加入的校方課', code: 'DB', teachers: ['合成教師'], semester: '115-1', status: 'ongoing',
        courseRole: 'student', studentAuthorized: true, schedule: '週一 09:00–10:00（合成教室 301）',
        href: 'https://tronclass.pu.edu.tw/course/12/content' }] },
  };
}

it('uses the already verified school read in Today immediately and removes it when the campus changes', async () => {
  const owner = prepare('platform');
  state.search = 'campus=pu';
  state.schoolView = schoolView();
  const rendered = render(<App />);
  expect(await classHref(owner, 'pu', '自動加入的校方課')).toBe('/timetable?campus=pu');
  expect(screen.queryByRole('link', { name: TODAY_COPY.importTimetable })).toBeNull();
  state.search = 'campus=ncku';
  rendered.rerender(<App />);
  await waitFor(() => expect(screen.getByTestId('scope').textContent).toBe(`${owner}|ncku`));
  expect(screen.queryByText('自動加入的校方課')).toBeNull();
});

it('does not describe a school course with an unknown time as an empty personal timetable', async () => {
  const owner = prepare('platform');
  state.search = 'campus=pu';
  state.schoolView = schoolView();
  delete state.schoolView.snapshot!.courses[0].schedule;
  render(<App />);
  await waitFor(() => expect(screen.getByTestId('scope').textContent).toBe(`${owner}|pu`));
  await waitFor(() => expect(screen.getByTestId('today-classes').textContent).toContain('上課時間'));
  expect(screen.queryByRole('link', { name: TODAY_COPY.importTimetable })).toBeNull();
  expect(screen.queryByText(/今天沒有課/)).toBeNull();
});

it('shows a dated school lesson on its actual day and never repeats it the following week', async () => {
  const owner = prepare('platform');
  state.search = 'campus=pu';
  state.schoolView = schoolView();
  state.schoolView.snapshot!.courses[0].datedMeetings = [
    { date: '2026-11-02', startTime: '09:00', endTime: '10:00', location: '合成教室 301' },
  ];
  const rendered = render(<App />);
  await classHref(owner, 'pu', '自動加入的校方課');
  const nextWeek = new Date('2026-11-09T00:00:00Z');
  state.schoolView = { ...state.schoolView, snapshot: {
    ...state.schoolView.snapshot!, fetchedAt: nextWeek.toISOString(),
  } };
  rendered.rerender(<App at={nextWeek} />);
  expect(screen.queryByText('自動加入的校方課')).toBeNull();
  expect(screen.queryByRole('link', { name: TODAY_COPY.importTimetable })).toBeNull();
});

it('keeps an empty dated school read distinct from a missing personal timetable on Today', async () => {
  prepare('platform');
  state.search = 'campus=pu';
  state.schoolView = schoolView();
  state.schoolView.snapshot!.courses[0].datedMeetings = [];
  state.schoolView.snapshot!.courses[0].scheduleWindow = { startDate: '2026-11-02', endDate: '2026-11-15' };
  render(<App />);
  expect((await screen.findAllByText('查詢期間沒有排課。')).length).toBeGreaterThan(0);
  expect(screen.getByLabelText('校方課表查詢期間').textContent).toBe('2026-11-02 ～ 2026-11-15');
  expect(screen.queryByRole('link', { name: TODAY_COPY.importTimetable })).toBeNull();
  expect(screen.queryByText('今天沒有排課。')).toBeNull();
});

it('keeps untagged manual classes beside automatic school lessons with their saved cancellations and moves', async () => {
  const owner = prepare('platform');
  state.search = 'campus=pu';
  state.schoolView = schoolView();
  const saved = {
    schoolId: 'pu', updatedAt: now.toISOString(), shareWithFriends: false, meta: cleanMeta(),
    courses: [
      cleanCourse({ id: 'untagged', name: '未填學期的手動課', day: 1, start: 1, end: 1 }),
      cleanCourse({ id: 'cancelled', name: '已停課的手動課', day: 1, start: 3, end: 4 }),
      cleanCourse({ id: 'moved', name: '已調課的手動課', day: 1, start: 5, end: 5 }),
    ],
  };
  const originals = manualClassRecords(saved);
  const classExceptions: ClassException[] = [
    { id: 'cancel', kind: 'cancel', courseKey: classMeetingKey(originals[1]), originalDate: '2026-11-02',
      createdAt: now.toISOString(), original: classExceptionOriginal(originals[1]) },
    { id: 'move', kind: 'move', courseKey: classMeetingKey(originals[2]), originalDate: '2026-11-02',
      date: '2026-11-03', startTime: '08:10', endTime: '09:00',
      createdAt: now.toISOString(), original: classExceptionOriginal(originals[2]) },
  ];
  await savePersonalTimetable(null, { ...saved, classExceptions }, owner);
  const rendered = render(<App />);
  await screen.findByText('未填學期的手動課');
  expect(screen.getByText('自動加入的校方課')).toBeTruthy();
  expect(screen.queryByText('已停課的手動課')).toBeNull();
  expect(screen.queryByText('已調課的手動課')).toBeNull();

  const tomorrow = new Date('2026-11-03T00:00:00Z');
  state.schoolView = { ...state.schoolView, snapshot: { ...state.schoolView.snapshot!, fetchedAt: tomorrow.toISOString() } };
  rendered.rerender(<App at={tomorrow} />);
  await screen.findByText('已調課的手動課');
  expect(within(screen.getByTestId('next-action')).getByText('08:10')).toBeTruthy();
  expect(screen.queryByText('已停課的手動課')).toBeNull();
  const unchanged = await loadPersonalTimetable(null, 'pu', owner);
  expect(unchanged.meta).toEqual(saved.meta);
  expect(unchanged.courses).toEqual(saved.courses);
  expect(unchanged.classExceptions).toEqual(classExceptions);
});

it('selects a school on Today and hands focus to the scoped campus overview', async () => {
  state.search = 'campus=all';
  render(<App />);
  const welcome = within(await screen.findByRole('region', { name: '選擇你的學校' }));
  const search = await welcome.findByRole('searchbox', { name: '搜尋校園' });
  fireEvent.change(search, { target: { value: 'NCKU' } });
  fireEvent.keyDown(search, { key: 'ArrowDown' });
  const school = welcome.getByRole('button', { name: /合成校園 NCKU/ });
  expect(document.activeElement).toBe(school);
  fireEvent.click(school);

  const overview = within(await screen.findByRole('region', { name: '合成校園 NCKU' }));
  const importLink = overview.getByRole('link', { name: '匯入我的課表' });
  expect(state.pathname).toBe('/');
  expect(new URLSearchParams(state.search).get('campus')).toBe('ncku');
  expect(importLink.getAttribute('href')).toBe('/import?kind=timetable&campus=ncku');
  // Focus lands on the chosen school's overview so its name is announced.
  await waitFor(() =>
    expect(document.activeElement).toBe(overview.getByRole('heading', { name: '合成校園 NCKU' })),
  );
  const services = new URL(
    overview.getByRole('link', { name: '查看所有校園服務' }).getAttribute('href')!,
    'https://fixture.invalid',
  );
  expect(services.pathname).toBe('/explore');
  expect(services.searchParams.get('campus')).toBe('ncku');
});
async function seedManual(owner: string, title = TITLE, day = 1) {
  return savePersonalTimetable(
    null,
    {
      schoolId: 'ncku',
      updatedAt: now.toISOString(),
      shareWithFriends: false,
      meta: cleanMeta({ year: '115', semester: '1' }),
      courses: [
        cleanCourse({
          id: 'synthetic-ncku',
          name: title,
          day,
          start: 3,
          end: 4,
          room: '合成教室 301',
        }),
      ],
    },
    owner,
  );
}
async function seedImport(owner: string, linkedCourseId?: string, title = TITLE) {
  return savePersonalImportBatch({ owner, schoolId: 'ntu' }, [
    {
      id: 'synthetic-import-row',
      kind: 'timetable',
      title,
      schoolId: 'ntu',
      academicYear: '115',
      semester: '1',
      dayOfWeek: 1,
      startTime: '09:00',
      endTime: '10:00',
      location: '合成教室 301',
      ...(linkedCourseId ? { linkedCourseId } : {}),
      source: { type: 'paste', line: 1, rawText: 'synthetic fixture' },
    },
  ]);
}
async function classHref(owner: string, schoolId = 'ntu', title = TITLE) {
  await waitFor(() => expect(screen.getByTestId('scope').textContent).toBe(`${owner}|${schoolId}`));
  await waitFor(() => {
    const row = screen.getByTestId('next-action');
    expect(row.textContent).toContain(title);
    expect(within(row).getByRole('link', { name: /^找教室：/ })).toBeTruthy();
  });
  const row = screen.getByTestId('next-action');
  const focusedLink = within(row).getByRole('link', { name: new RegExp(title) });
  const mapLink = await within(row).findByRole('link', { name: /^找教室：/ });
  const map = new URL(mapLink.getAttribute('href')!, 'https://fixture.invalid');
  expect(map.pathname).toBe('/map');
  expect(map.searchParams.get('schoolId')).toBe(schoolId);
  expect(map.searchParams.get('query')).toBe('合成教室 301');
  expect(mapLink.parentElement?.closest('a, button')).toBeNull();
  // The focused class is shown once: in the 「下一件事」 card, not again in the timetable.
  expect(
    within(screen.getByTestId('today-classes')).queryByRole('link', { name: new RegExp(title) }),
  ).toBeNull();
  expect(screen.getAllByText(title)).toHaveLength(1);
  return focusedLink.getAttribute('href');
}

function expectActionLabel(fallback: boolean) {
  const row = within(screen.getByTestId('next-action'));
  expect(
    row.getByRole('link', {
      name: new RegExp(`${fallback ? TODAY_COPY.viewWeek : TODAY_COPY.viewCourse}$`),
    }),
  ).toBeTruthy();
  expect(
    row.queryByRole('link', {
      name: new RegExp(`${fallback ? TODAY_COPY.viewCourse : TODAY_COPY.viewWeek}$`),
    }),
  ).toBeNull();
}

it.each([
  ['guest', 'imported', 'ntu'],
  ['platform', 'imported', 'ntu'],
  ['guest', 'manual', 'ncku'],
  ['platform', 'manual', 'ncku'],
] as const)(
  'keeps explicit scope on the unlinked schedule row: %s %s %s with saved PU',
  async (identity, source, schoolId) => {
    const owner = prepare(identity);
    state.search = `campus=${schoolId}`;
    if (source === 'manual') await seedManual(owner);
    else await seedImport(owner);
    const view = render(<App />);
    const href = await classHref(owner, schoolId);
    expectActionLabel(true);
    const destination = new URL(href!, 'https://fixture.invalid');
    state.pathname = destination.pathname;
    state.search = destination.search.slice(1);
    view.rerender(<App />);
    await waitFor(() => expect(screen.getByTestId('scope').textContent).not.toBe('loading'));
    const afterScope = screen.getByTestId('scope').textContent;
    const expected = `/timetable?campus=${schoolId}`;
    expect(href).toBe(expected);
    expect(afterScope).toBe(`${owner}|${schoolId}`);
  },
);

it.each([
  ['school', 'cs-db', '/course/cs-db#week'],
  [
    'nuni',
    'cw_12345678-1234-1234-1234-123456789abc',
    '/classroom/course/cw_12345678-1234-1234-1234-123456789abc#week',
  ],
])(
  'preserves the explicit %s course destination on the focused schedule row',
  async (_kind, linkedCourseId, expectedHref) => {
    const owner = prepare('platform');
    await seedImport(owner, linkedCourseId);
    render(<App />);
    const href = await classHref(owner);
    expectActionLabel(false);
    expect(href).toBe(expectedHref);
  },
);

it('uses the current campus when an imported course reference is invalid', async () => {
  const owner = prepare('platform');
  await seedImport(owner, '../../another-campus');
  render(<App />);
  const href = await classHref(owner);
  expectActionLabel(true);
  expect(href).toBe('/timetable?campus=ntu');
});

it('keeps each campus course and fallback isolated through NTU–NCKU–NTU navigation', async () => {
  const owner = prepare('guest');
  await seedImport(owner, undefined, '台大合成課程');
  await seedManual(owner, '成大合成課程');
  const view = render(<App />);
  expect(await classHref(owner, 'ntu', '台大合成課程')).toBe('/timetable?campus=ntu');

  state.search = 'campus=ncku';
  view.rerender(<App />);
  expect(await classHref(owner, 'ncku', '成大合成課程')).toBe('/timetable?campus=ncku');
  expect(screen.queryByText('台大合成課程')).toBeNull();

  state.search = 'campus=ntu';
  view.rerender(<App />);
  expect(await classHref(owner, 'ntu', '台大合成課程')).toBe('/timetable?campus=ntu');
  expect(screen.queryByText('成大合成課程')).toBeNull();
});

it.each([
  ['ntu', '加入 nuni 課程', '/classroom'],
  ['ntu', '查看行事曆', '/calendar'],
  ['all', '加入 nuni 課程', '/classroom'],
  ['all', '查看行事曆', '/calendar'],
])(
  'continues the %s home journey through %s despite a saved PU preference',
  async (campus, label, path) => {
    const owner = prepare('platform');
    state.search = `campus=${campus}&token=private&q=old-search`;
    const view = render(<App />);
    const expectedScope = `${owner}|${campus === 'all' ? 'null' : campus}`;
    await waitFor(() => expect(screen.getByTestId('scope').textContent).toBe(expectedScope));
    const link = await screen.findByRole('link', { name: label });
    const href = link.getAttribute('href')!;
    const destination = new URL(href, 'https://fixture.invalid');
    expect(destination.pathname).toBe(path);
    expect(Object.fromEntries(destination.searchParams)).toEqual(
      campus === 'all' ? { campus: 'all' } : { schoolId: 'ntu', campus: 'ntu', school: 'NTU' },
    );

    state.pathname = destination.pathname;
    state.search = destination.search.slice(1);
    view.rerender(<App />);
    await waitFor(() => expect(screen.getByTestId('scope').textContent).toBe(expectedScope));
    expect(JSON.parse(localStorage.getItem(schoolPreferenceKey(`|${ACCOUNT}`))!)).toEqual({
      schoolId: 'pu',
    });
  },
);

it.each([
  ['campus=ntu', 'ntu'],
  ['', 'pu'],
] as const)(
  'does not turn a pending campus into all when opening the calendar from %s',
  async (search, expectedCampus) => {
    const owner = prepare('platform');
    state.search = search;
    let resolveCatalog!: (response: Response) => void;
    state.catalogResponse = new Promise<Response>((resolve) => {
      resolveCatalog = resolve;
    });
    const view = render(<App />);
    const link = await screen.findByRole('link', { name: '查看行事曆' });
    expect(screen.getByTestId('catalog').textContent).toBe('loading');
    const destination = new URL(link.getAttribute('href')!, 'https://fixture.invalid');
    expect(destination.pathname).toBe('/calendar');
    expect(Object.fromEntries(destination.searchParams)).toEqual(search ? { campus: 'ntu' } : {});
    state.pathname = destination.pathname;
    state.search = destination.search.slice(1);
    view.rerender(<App />);
    resolveCatalog(new Response(JSON.stringify({ schools: catalog }), { status: 200 }));
    await waitFor(() =>
      expect(screen.getByTestId('scope').textContent).toBe(`${owner}|${expectedCampus}`),
    );
    expect(JSON.parse(localStorage.getItem(schoolPreferenceKey(`|${ACCOUNT}`))!)).toEqual({
      schoolId: 'pu',
    });
  },
);

it.each(['guest', 'platform'] as const)(
  'scopes today\'s personal events and their link on the %s homepage',
  async (identity) => {
    const owner = prepare(identity);
    await seedImport(owner);
    const eventId = 'event +/& 甲';
    await savePersonalImportBatch({ owner, schoolId: 'ntu' }, [
      {
        id: eventId,
        kind: 'events',
        title: '小組討論',
        schoolId: 'ntu',
        academicYear: '',
        semester: '',
        date: '2026-11-02',
        startTime: '09:30',
        endTime: '11:00',
        source: { type: 'paste', line: 1, rawText: '' },
      },
    ]);
    const view = render(<App />);
    await classHref(owner);
    if (identity === 'guest') {
      expect(screen.queryByTestId('today-conflict')).toBeNull();
      expect(screen.queryByTestId('today-in-progress')).toBeNull();
      expect(screen.queryByRole('link', { name: /小組討論/ })).toBeNull();
      return;
    }
    // The verified class / event overlap is still warned about, ahead of the day.
    const conflict = await screen.findByTestId('today-conflict');
    expect(conflict.textContent).toContain(TITLE);
    expect(conflict.textContent).toContain('小組討論');
    expect(conflict.textContent).toContain('09:30–10:00');
    expect(
      conflict.compareDocumentPosition(screen.getByTestId('today-unified-flow')) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    const conflictUrl = new URL(
      within(conflict).getByRole('link').getAttribute('href')!,
      'https://fixture.invalid',
    );
    expect(conflictUrl.pathname).toBe('/calendar');
    expect(conflictUrl.searchParams.get('eventId')).toBe(eventId);
    expect(conflictUrl.searchParams.get('campus')).toBe('ntu');
    const card = await screen.findByTestId('today-in-progress');
    expect(card.textContent).toContain('小組討論已加入');
    expect(card.textContent).toContain('09:30–11:00');
    const url = new URL(
      within(card).getAllByRole('link')[0].getAttribute('href')!,
      'https://fixture.invalid',
    );
    expect(url.pathname).toBe('/calendar');
    expect(url.searchParams.get('eventId')).toBe(eventId);
    expect(url.searchParams.get('campus')).toBe('ntu');
    const timeline = within(screen.getByTestId('today-classes'));
    const event = timeline.getByRole('link', { name: /小組討論.*已加入/ });
    const eventUrl = new URL(event.getAttribute('href')!, 'https://fixture.invalid');
    expect(eventUrl.pathname).toBe('/calendar');
    expect(eventUrl.searchParams.get('eventId')).toBe(eventId);
    expect(eventUrl.searchParams.get('campus')).toBe('ntu');
    state.search = 'campus=ncku';
    view.rerender(<App />);
    await waitFor(() => expect(screen.getByTestId('scope').textContent).toBe(owner + '|ncku'));
    expect(screen.queryByTestId('today-in-progress')).toBeNull();
    expect(screen.queryByTestId('today-conflict')).toBeNull();
    expect(screen.queryByRole('link', { name: /小組討論/ })).toBeNull();
  },
);

it('shows a real personal event before timetable setup and removes it at its end', async () => {
  const owner = prepare('platform');
  await savePersonalImportBatch({ owner, schoolId: 'ntu' }, [
    {
      id: 'study',
      kind: 'events',
      title: '圖書館討論',
      schoolId: 'ntu',
      academicYear: '',
      semester: '',
      date: '2026-11-02',
      startTime: '08:00',
      endTime: '09:00',
      source: { type: 'paste', line: 1, rawText: '' },
    },
  ]);
  const view = render(<App />);
  const event = await screen.findByRole('link', { name: /圖書館討論.*進行中/ });
  expect(event.getAttribute('href')).toBe('/calendar?campus=ntu&eventId=study');
  expect(await screen.findByRole('link', { name: TODAY_COPY.importTimetable })).toBeTruthy();
  view.rerender(<App at={new Date('2026-11-02T09:00:00+08:00')} />);
  expect(screen.queryByRole('link', { name: /圖書館討論/ })).toBeNull();
});

it('warns of a Monday overlap on Sunday, lists the event under 進行中 only on its own day and drops both when they end', async () => {
  const owner = prepare('platform');
  await seedImport(owner);
  await savePersonalImportBatch({ owner, schoolId: 'ntu' }, [
    {
      id: 'monday-event',
      kind: 'events',
      title: '系學會會議',
      schoolId: 'ntu',
      academicYear: '',
      semester: '',
      date: '2026-11-02',
      startTime: '09:30',
      endTime: '11:00',
      source: { type: 'paste', line: 1, rawText: '' },
    },
  ]);
  const view = render(<App at={new Date('2026-11-01T23:59:00+08:00')} />);
  // Sunday night already warns about Monday's verified overlap.
  const conflict = within(await screen.findByTestId('today-conflict'));
  expect(conflict.getByRole('heading').textContent).toContain('11月2日 週一');
  expect(conflict.getByRole('link').getAttribute('href')).toBe(
    '/calendar?campus=ntu&eventId=monday-event',
  );
  expect(screen.getByTestId('scope').textContent).toBe(owner + '|ntu');
  expect(screen.queryByTestId('today-in-progress')).toBeNull();
  view.rerender(<App at={new Date('2026-11-02T10:00:00+08:00')} />);
  // The warning drops at the end of the overlap.
  expect(screen.queryByTestId('today-conflict')).toBeNull();
  const card = within(await screen.findByTestId('today-in-progress'));
  expect(card.getAllByRole('link')[0].getAttribute('href')).toMatch(
    /^\/calendar\?campus=ntu&eventId=monday-event(&|$)/,
  );
  view.rerender(<App at={new Date('2026-11-02T11:00:00+08:00')} />);
  expect(screen.queryByTestId('today-in-progress')).toBeNull();
});

it.each(['guest', 'platform'] as const)(
  'opens the first class after an off day and drops its room on campus switch for %s',
  async (identity) => {
    const owner = prepare(identity);
    await seedImport(owner, 'cs-db');
    const sunday = new Date('2026-11-01T23:59:00+08:00');
    const view = render(<App at={sunday} />);
    const preview = within(await screen.findByRole('region', { name: '明天（週一）的第一堂課' }));
    expect(preview.getByText('09:00')).toBeTruthy();
    expect(preview.getByText('至 10:00')).toBeTruthy();
    expect(preview.getByRole('link', { name: new RegExp(TITLE) }).getAttribute('href')).toBe(
      '/course/cs-db#week',
    );
    const week = preview.getByRole('link', { name: '看完整課表' });
    expect(week.getAttribute('href')).toBe('/timetable?campus=ntu&term=115%7C1');
    const classroom = preview.getByRole('link', { name: '找教室：合成教室 301' });
    const destination = new URL(classroom.getAttribute('href')!, 'https://fixture.invalid');
    expect(destination.pathname).toBe('/map');
    expect(destination.searchParams.get('schoolId')).toBe('ntu');
    expect(destination.searchParams.get('query')).toBe('合成教室 301');
    expect(screen.queryByRole('heading', { name: '本週課表' })).toBeNull();

    view.rerender(<App at={now} />);
    expect(screen.queryByRole('region', { name: /第一堂課/ })).toBeNull();
    await classHref(owner);

    view.rerender(<App at={new Date('2026-11-02T10:00:00+08:00')} />);
    expect(await screen.findByRole('region', { name: '11/9（週一）的第一堂課' })).toBeTruthy();

    state.search = 'campus=ncku';
    view.rerender(<App at={sunday} />);
    await waitFor(() => expect(screen.getByTestId('scope').textContent).toBe(owner + '|ncku'));
    expect(screen.queryByRole('region', { name: /第一堂課/ })).toBeNull();
    expect(screen.queryByRole('link', { name: /合成教室 301/ })).toBeNull();
  },
);

it('opens the manual timetable term for a guest preparing the next teaching day', async () => {
  const owner = prepare('guest');
  state.search = 'campus=ncku';
  await seedManual(owner);
  render(<App at={new Date('2026-11-01T21:00:00+08:00')} />);
  const preview = within(await screen.findByRole('region', { name: '明天（週一）的第一堂課' }));
  expect(preview.getByRole('link', { name: new RegExp(TITLE) }).getAttribute('href')).toBe(
    '/timetable?campus=ncku&term=manual',
  );
});

it('shows both rooms for simultaneous first classes without listing later periods', async () => {
  const owner = prepare('guest');
  await seedImport(owner);
  await savePersonalImportBatch(
    { owner, schoolId: 'ntu' },
    [
      {
        id: 'second',
        title: '同時上課',
        location: '教室 201',
        startTime: '09:00',
        endTime: '10:30',
      },
      {
        id: 'later',
        title: '下午課程',
        location: '教室 102',
        startTime: '13:00',
        endTime: '14:30',
      },
    ].map((meeting, i) => ({
      ...meeting,
      kind: 'timetable',
      schoolId: 'ntu',
      academicYear: '115',
      semester: '1',
      dayOfWeek: 1,
      source: { type: 'paste', line: i + 1, rawText: 'synthetic meeting' },
    })),
  );
  render(<App at={new Date('2026-11-01T21:00:00+08:00')} />);
  const preview = within(await screen.findByRole('region', { name: '明天（週一）的第一堂課' }));
  expect(preview.getByRole('link', { name: '找教室：合成教室 301' })).toBeTruthy();
  expect(preview.getByRole('link', { name: '找教室：教室 201' })).toBeTruthy();
  expect(preview.getAllByText('時段重疊')).toHaveLength(2);
  expect(preview.queryByText('下午課程')).toBeNull();
});

it('opens the scoped manual timetable to confirm a course without a weekday', async () => {
  const owner = prepare('platform');
  state.search = 'campus=ncku';
  await seedManual(owner, '待排課程', 0);
  render(<App />);
  expect(await screen.findByText('有 1 門課的上課時間待確認，可在完整課表核對。')).toBeTruthy();
  expect(screen.queryByText('今天沒有排課。')).toBeNull();
  expect(screen.queryByRole('region', { name: /第一堂課/ })).toBeNull();
  expect(
    screen.getByRole('link', { name: TODAY_COPY.viewFullTimetable }).getAttribute('href'),
  ).toBe('/timetable?campus=ncku&term=manual');
});
