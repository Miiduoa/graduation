import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import TronClassPage from '@/app/tronclass/page';
import { platformDestination } from '@/lib/accountDestination';
import type { TronClassCourseIndex, TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import { clearTronClassSnapshotContinuity, publishTronClassSnapshot, readTronClassSnapshot } from '@/lib/tronClassSnapshotContinuity';
import { parseTronClassWorkspaceDestination, tronClassWorkspaceHref } from '@/lib/tronClassWorkspaceLink';
import { SelectedSchoolProvider, schoolPreferenceKey, useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';
import type { TronClassCourseRole } from '@campus/shared/src/tronClassCourseRole';
import { tronClassCourseDirectoryAccessName } from '@campus/shared/src/tronClassWorkspacePresentation';

const account = vi.hoisted(() => ({ signedIn: true, owner: 'synthetic' }));
const browseNavigation = vi.hoisted(() => ({ params: null as URLSearchParams | null, replace: vi.fn() }));
vi.mock('@/lib/server/tronClassCampusSignIn', () => ({
  getTronClassCampusLoginCapability: vi.fn(async () => ({
    available: false, schoolId: 'pu', provider: 'tronclass',
  })),
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => browseNavigation.params,
  usePathname: () => '/tronclass',
  useRouter: () => ({ replace: browseNavigation.replace }),
}));
vi.mock('@/features/nuni/Session', () => ({ useOptionalNuniSession: () => ({
  session: account.signedIn ? { platformAccountId: account.owner, context: 'synthetic-context' } : null,
}) }));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children, showAcademicNavigation }: { children: React.ReactNode; showAcademicNavigation?: boolean }) =>
    <main data-academic-navigation={showAcademicNavigation === false ? 'hidden' : 'shown'}>{children}</main>,
}));

const revision = 'd'.repeat(32);
const course = { id: 12, name: '資訊管理', code: 'IM101', teachers: [], semester: '115-1',
  status: 'ongoing', courseRole: 'student' as TronClassCourseRole, studentAuthorized: true, href: 'https://tronclass.pu.edu.tw/course/12/content' };
const homework = { id: 51, courseId: 12, courseName: course.name, title: '期末作業', deadline: null,
  deadlineLabel: '', submitted: false, description: '作業說明', href: 'https://tronclass.pu.edu.tw/course/12/content#/activity/51' };
const snapshot: TronClassSnapshot = { revision, fetchedAt: '2026-12-04T01:00:00.000Z', courses: [course], homework: [homework],
  announcements: [], materials: [], errors: [], partial: false };
const preparation = { revision, source: 'tronclass', schoolId: 'pu', courseId: 12, homeworkId: 51,
  title: homework.title, description: homework.description, deadline: null, canSubmit: true, blockedReason: null,
  maxFiles: 1, maxFileBytes: 1024, allowedContentTypes: ['text/plain'], receipt: null,
  rules: { status: 'confirmed', allowsText: true, allowsAttachments: true, maxTotalBytes: 1024 } };
const path = { campus: 'pu', courseId: '12', homeworkId: '51' };
const page = (query: Record<string, string | string[] | undefined> = path) =>
  TronClassPage({ searchParams: Promise.resolve(query) });

function school(studentKey: string | null = 'c'.repeat(64)) {
  const index: TronClassCourseIndex = { kind: 'course-index', revision, fetchedAt: snapshot.fetchedAt, courses: [course], errors: [], partial: false };
  const directory = vi.fn(async () => index);
  const prepare = vi.fn(async () => Response.json(preparation));
  const read = vi.fn(async () => snapshot);
  const exams = vi.fn(async () => Response.json(examList()));
  const calls: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/agent-permissions')) return Response.json({ revision, version: null, updatedAt: null,
      permissions: { readCourseData: false, downloadMaterials: false, prepareHomework: false } });
    const input = JSON.parse(String(init?.body));
    calls.push(input);
    switch (input.action) {
      case 'status': return Response.json({ schoolId: 'pu', connected: true, revision, account: 'fixture',
        userName: '測試學生', studentKey, expiresAt: '2099-12-05T02:00:00.000Z' });
      case 'courses': return Response.json(await directory());
      case 'exams': return exams();
      case 'attendance': return Response.json({ source: 'tronclass', schoolId: 'pu', courseId: input.courseId, revision, fetchedAt: snapshot.fetchedAt, sessions: [] });
      case 'course-grades': return Response.json({ source: 'tronclass', schoolId: 'pu',
        courseId: input.courseId, revision: input.revision, fetchedAt: snapshot.fetchedAt,
        totalScore: { state: 'published', score: 0 }, rawScore: { state: 'unpublished', score: null } });
      case 'sync': return Response.json(await read());
      case 'prepare': return prepare();
      default: throw Error('Unexpected action ' + input.action);
    }
  }));
  return { calls, read, directory, index, exams, prepare };
}

const exam = { id: 71, courseId: 12, courseName: course.name, title: '期末測驗', kind: 'exam',
  opensAt: '2026-12-10T01:00:00.000Z', closesAt: '2026-12-10T03:00:00.000Z', window: 'upcoming',
  attempted: false, attempts: 0, score: null, scoreStatus: 'none', href: 'https://tronclass.pu.edu.tw/course/12/content' };
function examList(rows: Record<string, unknown>[] = [exam], extra: Record<string, unknown> = {}) {
  return { kind: 'course-exams', revision, fetchedAt: snapshot.fetchedAt, courseId: 12, exams: rows, partial: false, ...extra };
}

beforeEach(() => {
  account.signedIn = true;
  account.owner = 'synthetic';
  browseNavigation.params = null;
  browseNavigation.replace.mockClear();
  clearTronClassSnapshotContinuity();
});
afterEach(() => {
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

it('opens only the requested assignment using current school membership and scoped reads', async () => {
  const { calls } = school();
  render(await page());
  await screen.findByLabelText('作業內容');
  await waitFor(() => expect(calls.map(row => row.action)).toEqual(['status', 'courses', 'sync', 'prepare']));
  expect(document.activeElement).toBe(screen.getByRole('heading', { name: homework.title, level: 2 }));
  expect(screen.queryByRole('list', { name: '作業清單' })).toBeNull();
  expect(calls[2]).toMatchObject({ courseId: 12, revision });
  expect(calls[3]).toEqual({ action: 'prepare', courseId: 12, homeworkId: 51, revision });
  const prepare = vi.mocked(fetch).mock.calls.find(([, init]) => init?.body && JSON.parse(String(init.body)).action === 'prepare');
  expect(new Headers(prepare?.[1]?.headers).get('X-TronClass-Group-History')).toBe('1');
});

it('rechecks the same assignment when the student returns from school, keeping the draft and never submitting it', async () => {
  const { calls, prepare } = school();
  render(await page({ courseId: '12' }));
  fireEvent.click(await screen.findByRole('button', { name: '待繳交，1 份' }));
  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋' }), { target: { value: '期末' } });
  fireEvent.click(screen.getByRole('button', { name: '準備作業' }));
  const answer = await screen.findByLabelText('作業內容');
  fireEvent.change(answer, { target: { value: '本頁草稿' } });
  const source = screen.getByRole('link', { name: '在 TronClass 查看原作業（另開分頁）' });
  expect(source.getAttribute('target')).toBe('_blank');
  fireEvent.click(source);
  fireEvent.focus(window);
  expect(prepare).toHaveBeenCalledTimes(1);
  prepare.mockResolvedValueOnce(Response.json({ ...preparation, history: {
    source: 'tronclass', courseId: 12, homeworkId: 51, fetchedAt: snapshot.fetchedAt, state: 'available',
    latestId: '91', entries: [{ id: '91', isLatest: true, state: 'submitted', createdAt: snapshot.fetchedAt,
      content: '', contentTruncated: false, attachments: [], hasOtherResources: false }],
  } }));
  fireEvent.blur(window);
  fireEvent.focus(window);
  fireEvent.focus(window);
  await screen.findByText('校方目前版本已繳交 · 紀錄 91');
  expect(screen.getByLabelText<HTMLTextAreaElement>('作業內容').value).toBe('本頁草稿');
  expect(calls.map(row => row.action)).toEqual(['status', 'courses', 'sync', 'prepare', 'prepare']);
  expect(calls.at(-1)).toEqual({ courseId: 12, homeworkId: 51, revision, action: 'prepare' });
  fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
  expect(screen.getByRole('button', { name: '待繳交，0 份' }).getAttribute('aria-pressed')).toBe('true');
  expect(screen.getByRole<HTMLInputElement>('searchbox', { name: '搜尋' }).value).toBe('期末');
  expect(screen.queryByRole('button', { name: '查看作業' })).toBeNull();
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: course.name })));
  fireEvent.click(screen.getByRole('button', { name: '已繳交，1 份' }));
  expect(screen.getByText('TronClass 已繳交')).toBeTruthy();
  expect(screen.getByRole('button', { name: '繼續編輯保留的草稿' })).toBeTruthy();
});

it('opens a linked exam list with one scoped read, then fetches the other course contents on demand', async () => {
  const { calls } = school();
  render(await page({ courseId: '12', view: 'exams' }));
  await screen.findByRole('heading', { name: '期末測驗' });
  expect(calls.map(row => row.action)).toEqual(['status', 'courses', 'exams']);
  expect(calls[2]).toEqual({ courseId: 12, revision, action: 'exams' });
  expect(screen.getByText(/12\/10.*09:00 至 12\/10.*11:00/)).toBeTruthy();
  expect(screen.getByRole('link', { name: /在 TronClass 查看/ }).getAttribute('href'))
    .toBe('https://tronclass.pu.edu.tw/course/12/content');
  expect(screen.queryByText('目前沒有符合條件的資料。')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '作業' }));
  await screen.findByRole('heading', { name: homework.title });
  expect(calls.map(row => row.action)).toEqual(['status', 'courses', 'exams', 'sync']);
});

it.each([
  [{ attempted: true, attempts: 1, score: '0', scoreStatus: 'available', window: 'closed' }, '已作答 · TronClass 成績 0'],
  [{ attempted: true, attempts: 2, scoreStatus: 'unpublished', window: 'closed' }, '已作答 2 次 · 成績尚未公布'],
  [{ attempted: null, attempts: null, scoreStatus: 'unread' }, '作答紀錄待確認'],
])('shows the student\'s own result exactly as the school reported it: %o', async (change, label) => {
  const { exams, calls } = school();
  exams.mockResolvedValueOnce(Response.json(examList([{ ...exam, ...change }])));
  render(await page({ courseId: '12', view: 'exams' }));
  await screen.findByText(label);
  // The list already carries the result; nothing is fetched per exam.
  expect(calls.map(row => row.action)).toEqual(['status', 'courses', 'exams']);
});

it('explains withheld results when the school does not confirm a student role in the course', async () => {
  const { directory, index, exams } = school();
  directory.mockResolvedValueOnce({ ...index, courses: [{ ...course, courseRole: 'teacher', studentAuthorized: undefined }] });
  exams.mockResolvedValueOnce(Response.json(examList([{ ...exam, attempted: null, attempts: null, scoreStatus: 'unread' }])));
  render(await page({ courseId: '12', view: 'exams' }));
  await screen.findByRole('heading', { name: '期末測驗' });
  expect(screen.getByText(/不顯示作答紀錄與成績/)).toBeTruthy();
});

it('rejects an exam list for another course and recovers on a retry', async () => {
  const { exams } = school();
  exams.mockResolvedValueOnce(Response.json(examList([exam], { courseId: 13 })));
  render(await page({ courseId: '12', view: 'exams' }));
  await screen.findByRole('alert');
  expect(screen.queryByRole('heading', { name: '期末測驗' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新讀取測驗' }));
  await screen.findByRole('heading', { name: '期末測驗' });
  expect(exams).toHaveBeenCalledTimes(2);
});

it('retries an unavailable exam list in place and hides its contents when access to the course is removed', async () => {
  const { exams, directory, index } = school();
  exams.mockResolvedValueOnce(Response.json({ error: 'TRONCLASS_SOURCE_UNAVAILABLE' }, { status: 503 }));
  render(await page({ courseId: '12', view: 'exams' }));
  await screen.findByRole('alert');
  expect(screen.queryByText('這門課目前沒有測驗。')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新讀取測驗' }));
  await screen.findByRole('heading', { name: '期末測驗' });
  directory.mockResolvedValueOnce({ ...index, courses: [] });
  fireEvent.click(screen.getByRole('button', { name: '重新讀取課程清單' }));
  await screen.findByText('玩課雲目前沒有提供課程。');
  expect(screen.queryByRole('heading', { name: '期末測驗' })).toBeNull();
});

it('retires a delayed exam list on a different tab and lets the student request a fresh one', async () => {
  const { exams } = school();
  let finish!: (value: Response) => void;
  exams.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  render(await page({ courseId: '12', view: 'exams' }));
  await screen.findByText('正在讀取這門課的測驗…');
  await waitFor(() => expect(exams).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole('button', { name: '作業' }));
  await screen.findByRole('heading', { name: homework.title });
  await act(async () => finish(Response.json(examList([{ ...exam, id: 1, title: '較早讀取的測驗' }]))));
  expect(screen.queryByText('較早讀取的測驗')).toBeNull();
  exams.mockResolvedValueOnce(Response.json(examList([])));
  fireEvent.click(screen.getByRole('button', { name: '測驗' }));
  await screen.findByText('這門課目前沒有測驗。');
  expect(exams).toHaveBeenCalledTimes(2);
});

it('keeps the exact destination through the existing sign-in return validator', async () => {
  account.signedIn = false;
  const { calls } = school();
  render(await page());
  const url = new URL(screen.getByRole<HTMLAnchorElement>('link', { name: '登入 nuni' }).href);
  expect(platformDestination(url.searchParams.get('returnUrl'))).toBe(tronClassWorkspaceHref(12, 51));
  expect(calls).toEqual([]);
});

function BrowseScopeProbe() {
  const scope = useOptionalSelectedSchool();
  return <output aria-label="測試瀏覽校園">{scope?.loading ? 'loading' : scope?.selectedSchoolId}</output>;
}

const fixedSchoolTargets: { query: Record<string, string>; target: string }[] = [
  { query: {}, target: tronClassWorkspaceHref() },
  { query: { campus: 'pu', q: 'private-search', returnUrl: '/classroom?campus=nthu' }, target: tronClassWorkspaceHref() },
  { query: { campus: 'pu', schoolId: 'pu', school: 'PU', courseId: '12' }, target: tronClassWorkspaceHref(12) },
  { query: { campus: 'pu', courseId: '12', homeworkId: '51' }, target: tronClassWorkspaceHref(12, 51) },
  ...(['materials', 'exams', 'school'] as const).map((view) => ({
    query: { campus: 'pu', courseId: '12', view }, target: tronClassWorkspaceHref(12, undefined, view),
  })),
  { query: { campus: 'pu', courseId: 'invalid' }, target: tronClassWorkspaceHref() },
];

it.each(fixedSchoolTargets)('keeps fixed Providence login and return context despite a saved NTHU preference: $target / $query', async ({ query, target }) => {
  account.signedIn = false;
  const { calls } = school();
  localStorage.setItem(schoolPreferenceKey(null), JSON.stringify({ schoolId: 'nthu' }));
  browseNavigation.params = new URLSearchParams(query);
  window.history.replaceState(null, '', `/tronclass${browseNavigation.params.size ? `?${browseNavigation.params}` : ''}`);
  render(
    <SelectedSchoolProvider ownerKey={null} loading={false} catalogStatus="ready" schools={[
      { id: 'pu', name: '靜宜大學', code: 'PU' },
      { id: 'nthu', name: '國立清華大學', code: 'NTHU' },
    ]}>
      <BrowseScopeProbe />
      {await page(query)}
    </SelectedSchoolProvider>,
  );
  await waitFor(() => expect(screen.getByRole('status', { name: '測試瀏覽校園' }).textContent).toBe(query.campus ? 'pu' : 'nthu'));
  const login = new URL(screen.getByRole<HTMLAnchorElement>('link', { name: '登入 nuni' }).href);
  expect.soft(login.pathname).toBe('/classroom/login');
  expect.soft(Object.fromEntries(login.searchParams)).toEqual({ returnUrl: target });
  expect.soft(platformDestination(login.searchParams.get('returnUrl'))).toBe(target);
  // The course list keeps the shell's academic strip (covered in AcademicNavigation.test.tsx);
  // a course link focuses on that course. Neither adds a second back link.
  expect.soft(screen.getByRole('main').dataset.academicNavigation)
    .toBe(new URL(target, 'https://nuni.test').searchParams.has('courseId') ? 'hidden' : 'shown');
  expect.soft(screen.queryByRole('link', { name: '返回課程空間' })).toBeNull();
  expect(calls).toEqual([]);
});

const foreignSchoolScopes: Record<string, string>[] = [
  { campus: 'nthu' },
  { campus: 'pu', schoolId: 'nthu', school: 'PU' },
];
it.each(foreignSchoolScopes)('keeps explicit foreign or contradictory school aliases outside the Providence workspace: %o', async (query) => {
  account.signedIn = false;
  const { calls } = school();
  browseNavigation.params = new URLSearchParams(query);
  render(await page(query));
  expect(screen.getByRole('heading', { name: '請確認連結的校園' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '登入 nuni' })).toBeNull();
  expect(screen.queryByRole('link', { name: '返回課程空間' })).toBeNull();
  expect(calls).toEqual([]);
});

it('waits for the requested course to appear on a retried directory read', async () => {
  const { calls, directory, index } = school();
  directory.mockResolvedValueOnce({ ...index, courses: [] });
  render(await page());
  await screen.findByText(/這次未取得連結指定的課程/);
  expect(calls.map(row => row.action)).toEqual(['status', 'courses']);
  fireEvent.click(screen.getByRole('button', { name: '重新讀取課程清單' }));
  await screen.findByLabelText('作業內容');
});

it('retires a remembered overview when the current directory no longer includes the linked course', async () => {
  const { calls, directory, index } = school();
  const scope = { kind: 'platform' as const, accountId: 'synthetic', context: 'synthetic-context', schoolId: 'pu' as const };
  const now = new Date().toISOString();
  expect(publishTronClassSnapshot(scope, revision, { ...snapshot, fetchedAt: now }, 'all')).toBe(true);
  directory.mockResolvedValueOnce({ ...index, fetchedAt: now, courses: [] });
  render(await page());
  await screen.findByText(/這次未取得連結指定的課程/);
  expect(calls.map(row => row.action)).toEqual(['status', 'courses']);
  expect(readTronClassSnapshot(scope, { schoolId: 'pu', connected: true, revision,
    account: 'fixture', userName: '測試學生', expiresAt: null })).toBeNull();
});

it('ignores an older scoped response after a newer directory drops the target course', async () => {
  const { calls, directory, index, read } = school();
  let finish!: (value: typeof snapshot) => void;
  read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  render(await page());
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  directory.mockResolvedValueOnce({ ...index, courses: [] });
  fireEvent.click(screen.getByRole('button', { name: '重新讀取課程清單' }));
  await screen.findByText(/這次未取得連結指定的課程/);
  await act(async () => finish(snapshot));
  expect(calls.map(row => row.action)).not.toContain('prepare');
  expect(screen.queryByText(homework.title)).toBeNull();
});

it.each([
  { campus: 'nthu' }, { ...path, schoolId: 'nthu' }, { campus: ['pu', 'nthu'] },
])('keeps the PU binding and its private course directory closed for another campus %o', async scope => {
  const { calls } = school();
  render(await page(scope));
  expect(screen.getByRole('link', { name: '查看校方課程' }).getAttribute('href')).toBe('/school-courses');
  expect(screen.queryByRole('heading', { name: '我的課程' })).toBeNull();
  expect(calls).toHaveLength(0);
});

it('does not read a course or prepare an assignment when the link is malformed', async () => {
  const { calls, directory } = school();
  render(await page({ ...path, courseId: ['12', '12'] }));
  await screen.findByText(/無法辨識這個課務連結/);
  await waitFor(() => expect(directory).toHaveBeenCalledTimes(1));
  expect(calls.map(row => row.action)).toEqual(['status', 'courses']);
});

it('does not substitute another homework and can retry the same target after a partial read', async () => {
  const { calls, read } = school();
  read.mockResolvedValueOnce({ ...snapshot, partial: true, errors: [{ area: 'homework', courseId: 12, message: '部分作業未取得' }], homework: [{ ...homework, id: 77 }] });
  render(await page());
  await screen.findByText(/這次未取得連結指定的作業/);
  expect(calls.map(row => row.action)).not.toContain('prepare');
  fireEvent.click(screen.getByRole('button', { name: '重新讀取這門課' }));
  await screen.findByLabelText('作業內容');
});

it('retires the pending assignment when Next navigates to a different destination', async () => {
  const { calls, read } = school();
  let finish!: (value: typeof snapshot) => void;
  read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const view = render(await page());
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  view.rerender(await page({ courseId: '12', view: 'materials' }));
  await waitFor(() => expect(screen.getByRole('button', { name: '教材' }).getAttribute('aria-pressed')).toBe('true'));
  await act(async () => finish(snapshot));
  expect(calls.map(row => row.action)).not.toContain('prepare');
});

it('can leave a pending direct link using the in-page course directory', async () => {
  const { calls, read } = school();
  let finish!: (value: typeof snapshot) => void;
  read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  render(await page());
  fireEvent.click(await screen.findByRole('button', { name: '返回課程清單' }));
  await act(async () => finish(snapshot));
  await screen.findByRole('heading', { name: '我的課程' });
  expect(calls.map(row => row.action)).not.toContain('prepare');
});

it('clears the consumed target after switching accounts even when course and homework IDs match', async () => {
  window.history.replaceState(null, '', tronClassWorkspaceHref(12, 51));
  const { calls, read } = school();
  let finish!: (value: typeof snapshot) => void;
  read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const view = render(await page());
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  account.owner = 'another-student';
  view.rerender(await page());
  await screen.findByRole('heading', { name: '我的課程' });
  await act(async () => finish(snapshot));
  expect(window.location.search).toBe('?campus=pu');
  expect(calls.filter(row => row.action === 'sync')).toHaveLength(1);
  expect(calls.map(row => row.action)).not.toContain('prepare');
});

it('returns focus to the remounted assignment row with the original search and filter intact', async () => {
  const { read } = school();
  render(await page({ courseId: '12' }));
  fireEvent.click(await screen.findByRole('button', { name: '待繳交，1 份' }));
  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋' }), { target: { value: '期末' } });
  const original = screen.getByRole('button', { name: '準備作業' });
  original.focus();
  fireEvent.click(original);
  const heading = await screen.findByRole('heading', { name: homework.title, level: 2 });
  expect(document.activeElement).toBe(heading);
  expect(original.isConnected).toBe(false);
  expect(screen.queryByRole('list', { name: '作業清單' })).toBeNull();
  expect(screen.queryByRole('button', { name: '教材' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
  const returned = await screen.findByRole('button', { name: '準備作業' });
  await waitFor(() => expect(document.activeElement).toBe(returned));
  expect(screen.getByRole<HTMLInputElement>('searchbox', { name: '搜尋' }).value).toBe('期末');
  expect(screen.getByRole('button', { name: '待繳交，1 份' }).getAttribute('aria-pressed')).toBe('true');
  expect(read).toHaveBeenCalledTimes(1);
});

it('replaces the address as the student closes, reopens a draft, changes tabs and returns to the directory', async () => {
  const { calls } = school();
  window.history.replaceState(null, '', tronClassWorkspaceHref(12, 51));
  const entries = window.history.length;
  render(await page());
  fireEvent.change(await screen.findByLabelText('作業內容'), { target: { value: '保留的文字' } });
  fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
  expect(window.location.pathname + window.location.search).toBe(tronClassWorkspaceHref(12));
  fireEvent.click(screen.getByRole('button', { name: '繼續編輯保留的草稿' }));
  await waitFor(() => expect(screen.getByLabelText<HTMLTextAreaElement>('作業內容').value).toBe('保留的文字'));
  expect(window.location.search).toBe('?campus=pu&courseId=12&homeworkId=51');
  expect(screen.queryByRole('button', { name: '教材' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '返回作業清單' }));
  fireEvent.click(screen.getByRole('button', { name: '教材' }));
  expect(window.location.search).toBe('?campus=pu&courseId=12&view=materials');
  expect(screen.queryByLabelText('作業內容')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '公告' }));
  expect(window.location.search).toBe('?campus=pu&courseId=12&view=announcements');
  fireEvent.click(screen.getByRole('button', { name: '返回課程清單' }));
  expect(window.location.search).toBe('?campus=pu');
  expect(window.history.length).toBe(entries);
  expect(calls.filter(row => row.action === 'courses')).toHaveLength(1);
  expect(calls.filter(row => row.action === 'sync')).toHaveLength(1);
});

it.each([
  { courseId: ['12', '13'] }, { courseId: '12', homeworkId: ['51', '52'] }, { courseId: '1.2' },
  { courseId: '0' }, { courseId: '9007199254740992' }, { homeworkId: '51' }, { view: 'materials' },
  { courseId: '12', view: 'other' }, { ...path, view: 'materials' },
])('rejects ambiguous or malformed targets %o', input => {
  expect(parseTronClassWorkspaceDestination(input)).toBe('invalid');
});

it('uses the directory for an unscoped link and round-trips the supported course views', () => {
  expect(parseTronClassWorkspaceDestination({ campus: 'pu' })).toBeNull();
  expect(tronClassWorkspaceHref(-1, 51)).toBe('/tronclass?campus=pu');
  for (const view of ['materials', 'announcements', 'exams'] as const) {
    const url = new URL(tronClassWorkspaceHref(12, undefined, view), 'https://nuni.tw');
    expect(parseTronClassWorkspaceDestination(Object.fromEntries(url.searchParams))).toEqual({ courseId: 12, view });
  }
});

it('opens other school activities within the verified course and rechecks once on return without claiming completion', async () => {
  const { calls, read } = school();
  read.mockResolvedValue({ ...snapshot, otherActivities: [] });
  render(await page({ courseId: '12', view: 'school' }));
  const activity = await screen.findByRole('link', { name: /開啟 資訊管理 的課程活動/ });
  expect(activity.getAttribute('href')).toBe('https://tronclass.pu.edu.tw/course/12/content');
  expect(await screen.findByText('0 分')).toBeTruthy();
  expect(screen.getByText('尚未公布')).toBeTruthy();
  expect(await screen.findByText('這次同步沒有列出其他活動。完整內容請到校方課程查看。')).toBeTruthy();
  expect(calls.slice(0, 2).map(row => row.action)).toEqual(['status', 'courses']);
  expect(calls.slice(2).map(row => row.action).sort()).toEqual(['course-grades', 'sync']);
  expect(calls.find(row => row.action === 'course-grades')).toEqual({ action: 'course-grades', courseId: 12, revision });
  expect(screen.queryByRole('list', { name: '作業清單' })).toBeNull();
  expect(screen.queryByRole('searchbox', { name: '搜尋' })).toBeNull();
  fireEvent.click(activity);
  fireEvent.blur(window);
  fireEvent.focus(window);
  fireEvent.focus(window);
  await waitFor(() => expect(calls.filter(row => row.action === 'sync')).toEqual([
    { action: 'sync', courseId: 12, revision, courseContextVersion: 1, creditContextVersion: 1 },
    { action: 'sync', courseId: 12, revision, courseContextVersion: 1, creditContextVersion: 1 },
  ]));
  expect(screen.getByText('已返回課程。')).toBeTruthy();
  await waitFor(() => expect(calls.filter(row => row.action === 'course-grades')).toEqual([
    { action: 'course-grades', courseId: 12, revision },
    { action: 'course-grades', courseId: 12, revision },
  ]));
  expect(screen.queryByText(/已繳交|已交卷|已完成/)).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '作業' }));
  await screen.findByRole('button', { name: '準備作業' });
  expect(calls.filter(row => row.action === 'sync')).toHaveLength(2);
});

it.each(['legacy', 'partial activity source'] as const)('does not treat %s without the optional activity field as an empty course', async state => {
  const { calls, read } = school();
  read.mockResolvedValue({ ...snapshot,
    ...(state === 'legacy' ? {} : { partial: true, errors: [
      { area: 'materials', courseId: 12, message: '其他課程活動尚未完整讀取' },
    ] }),
  });
  render(await page({ courseId: '12', view: 'school' }));
  if (state === 'legacy') {
    expect(await screen.findByText(/目前無法確認這門課的其他活動/)).toBeTruthy();
  } else {
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('部分課程來源未完整讀取，活動清單仍無法確認。');
    expect(within(alert).getByText('其他課程活動尚未完整讀取')).toBeTruthy();
  }
  expect(await screen.findByText('0 分')).toBeTruthy();
  const region = screen.getByRole('region', { name: '活動清單' });
  expect(within(region).queryByText('這次同步沒有列出其他活動。完整內容請到校方課程查看。')).toBeNull();
  expect(within(region).queryByRole('list', { name: '其他活動清單' })).toBeNull();
  expect((within(region).getByRole('button', { name: '重新讀取活動清單' }) as HTMLButtonElement).disabled).toBe(false);
  expect(calls.filter(row => row.action === 'sync')).toEqual([
    { action: 'sync', courseId: 12, revision, courseContextVersion: 1, creditContextVersion: 1 },
  ]);
});

it('uses the current course snapshot for activities, withdraws failed refresh rows and retries without discarding grades', async () => {
  const { calls, read } = school();
  const value: TronClassSnapshot = { ...snapshot, otherActivities: [
    { id: 91, courseId: 12, title: '課程回饋問卷', type: 'survey', href: 'https://tronclass.pu.edu.tw/course/12/content' },
  ] };
  read.mockResolvedValue(value);
  render(await page({ courseId: '12' }));
  await screen.findByRole('button', { name: '準備作業' });
  fireEvent.click(screen.getByRole('button', { name: '成績與其他活動' }));
  const region = screen.getByRole('region', { name: '活動清單' });
  expect(await within(region).findByRole('link', { name: '到校方課程查看：課程回饋問卷（另開分頁）' })).toBeTruthy();
  expect(await screen.findByText('0 分')).toBeTruthy();
  expect(calls.filter(row => row.action === 'sync')).toHaveLength(1);
  read.mockRejectedValueOnce(new Error('synthetic offline response'));
  fireEvent.click(within(region).getByRole('button', { name: '重新讀取活動清單' }));
  expect((await within(region).findByRole('alert')).textContent).toContain('活動清單讀取失敗');
  expect(within(region).queryByRole('list', { name: '其他活動清單' })).toBeNull();
  expect(within(region).queryByText('這次同步沒有列出其他活動。完整內容請到校方課程查看。')).toBeNull();
  expect(screen.getByText('0 分')).toBeTruthy();
  fireEvent.click(within(region).getByRole('button', { name: '重新讀取活動清單' }));
  expect(await within(region).findByRole('link', { name: '到校方課程查看：課程回饋問卷（另開分頁）' })).toBeTruthy();
  expect(calls.filter(row => row.action === 'sync')).toHaveLength(3);
  expect(calls.filter(row => row.action === 'course-grades')).toHaveLength(1);
});

it('rejects a foreign-course activity payload instead of displaying it or turning it into known empty', async () => {
  const { read } = school();
  read.mockResolvedValue({ ...snapshot, otherActivities: [
    { id: 91, courseId: 99, title: '不屬於本課的活動', type: 'survey', href: 'https://tronclass.pu.edu.tw/course/99/content' },
  ] });
  render(await page({ courseId: '12', view: 'school' }));
  const region = await screen.findByRole('region', { name: '活動清單' });
  expect((await within(region).findByRole('alert')).textContent).toContain('活動清單讀取失敗');
  expect(within(region).queryByText('不屬於本課的活動')).toBeNull();
  expect(within(region).queryByText('這次同步沒有列出其他活動。完整內容請到校方課程查看。')).toBeNull();
  expect(await screen.findByText('0 分')).toBeTruthy();
});

it('keeps an old empty activity response out of an A to B to A navigation sequence', async () => {
  const { calls, read, directory, index } = school();
  const otherCourse = { ...course, id: 13, name: '資料庫', href: 'https://tronclass.pu.edu.tw/course/13/content' };
  directory.mockResolvedValue({ ...index, courses: [course, otherCourse] });
  let finishOldA!: (value: TronClassSnapshot) => void;
  let finishB!: (value: TronClassSnapshot) => void;
  let finishNewA!: (value: TronClassSnapshot) => void;
  read.mockReturnValueOnce(new Promise(resolve => { finishOldA = resolve; }))
    .mockReturnValueOnce(new Promise(resolve => { finishB = resolve; }))
    .mockReturnValueOnce(new Promise(resolve => { finishNewA = resolve; }));
  const view = render(await page({ courseId: '12', view: 'school' }));
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  view.rerender(await page({ courseId: '13', view: 'school' }));
  await waitFor(() => expect(read).toHaveBeenCalledTimes(2));
  const oldEmpty = { ...snapshot, courses: [course, otherCourse], otherActivities: [] };
  await act(async () => finishOldA(oldEmpty));
  expect(screen.getByText('正在讀取活動清單…')).toBeTruthy();
  expect(screen.queryByText('這次同步沒有列出其他活動。完整內容請到校方課程查看。')).toBeNull();
  view.rerender(await page({ courseId: '12', view: 'school' }));
  await waitFor(() => expect(read).toHaveBeenCalledTimes(3));
  await act(async () => finishB(oldEmpty));
  expect(screen.getByText('正在讀取活動清單…')).toBeTruthy();
  expect(screen.queryByText('這次同步沒有列出其他活動。完整內容請到校方課程查看。')).toBeNull();
  await act(async () => finishNewA({ ...snapshot, courses: [course, otherCourse], otherActivities: [
    { id: 92, courseId: 12, title: '目前課程討論', type: 'discussion', href: 'https://tronclass.pu.edu.tw/course/12/content' },
  ] }));
  expect(await screen.findByRole('link', { name: '到校方課程查看：目前課程討論（另開分頁）' })).toBeTruthy();
  expect(calls.filter(row => row.action === 'sync').map(row => row.courseId)).toEqual([12, 13, 12]);
});

it('retires a late activity response when the account changes even if course and binding IDs match', async () => {
  const { read, calls } = school();
  let finish!: (value: TronClassSnapshot) => void;
  read.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const view = render(await page({ courseId: '12', view: 'school' }));
  await waitFor(() => expect(read).toHaveBeenCalledTimes(1));
  account.owner = 'another-account';
  view.rerender(await page({ courseId: '12', view: 'school' }));
  await act(async () => finish({ ...snapshot, otherActivities: [
    { id: 93, courseId: 12, title: '先前帳號的問卷', type: 'survey', href: 'https://tronclass.pu.edu.tw/course/12/content' },
  ] }));
  expect(screen.queryByText('先前帳號的問卷')).toBeNull();
  expect(screen.queryByRole('region', { name: '活動清單' })).toBeNull();
  expect(calls.filter(row => row.action === 'sync')).toHaveLength(1);
});

it('does not open a student editor from a deep link when the fresh coursework response confirms a teacher role', async () => {
  const { read, calls } = school();
  read.mockResolvedValue({ ...snapshot, courses: [{ ...course, courseRole: 'teacher', studentAuthorized: undefined }] });
  render(await page());
  await screen.findByRole('link', { name: '前往校方查看授課作業（另開分頁）' });
  expect(screen.queryByLabelText('作業內容')).toBeNull();
  expect(calls.filter(row => row.action === 'prepare')).toHaveLength(0);
  expect(calls.filter(row => row.action === 'submit')).toHaveLength(0);
});


it('opens the requested attendance without dispatching homework or submission reads', async () => {
  const { calls } = school();
  render(await page({ campus: 'pu', courseId: '12', view: 'attendance' }));
  await screen.findByText('今天沒有點名紀錄。');
  expect(calls.map(row => row.action)).toEqual(['status', 'courses', 'attendance']);
  expect(screen.getByRole('button', { name: '點名' }).getAttribute('aria-pressed')).toBe('true');
});

it('lets the attendance entry select a verified course without a homework sync', async () => {
  const { calls } = school();
  browseNavigation.params = new URLSearchParams('campus=pu&tab=attendance');
  render(await page({ campus: 'pu', tab: 'attendance' }));
  fireEvent.click(await screen.findByRole('button', { name: tronClassCourseDirectoryAccessName(course) }));
  await screen.findByText('今天沒有點名紀錄。');
  expect(calls.map(row => row.action)).toEqual(['status', 'courses', 'attendance']);
});

it('keeps a selected attendance course when a partial directory cannot confirm removal', async () => {
  const { directory, index } = school();
  render(await page({ campus: 'pu', courseId: '12', view: 'attendance' }));
  await screen.findByText('今天沒有點名紀錄。');
  directory.mockResolvedValueOnce({ ...index, courses: [], partial: true,
    errors: [{ courseId: null, area: 'courses', message: '部分課程尚未讀取' }] });
  fireEvent.click(screen.getByRole('button', { name: '重新讀取課程清單', hidden: true }));
  await waitFor(() => expect(directory).toHaveBeenCalledTimes(2));
  expect(screen.getByRole('heading', { name: 'TronClass 點名' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: course.name })).toBeTruthy();
});


it('preserves the attendance directory through sign-in without requesting school data', async () => {
  account.signedIn = false;
  const { calls } = school();
  browseNavigation.params = new URLSearchParams('campus=pu&tab=attendance');
  render(await page({ campus: 'pu', tab: 'attendance' }));
  const login = new URL(screen.getByRole<HTMLAnchorElement>('link', { name: '登入 nuni' }).href);
  expect(platformDestination(login.searchParams.get('returnUrl'))).toBe('/tronclass?campus=pu&tab=attendance');
  expect(calls).toEqual([]);
});


it('sends a confirmed teacher to school attendance management without student check-in requests', async () => {
  const { calls, directory, index } = school();
  directory.mockResolvedValueOnce({ ...index, courses: [{ ...course, courseRole: 'teacher', studentAuthorized: undefined }] });
  render(await page({ campus: 'pu', courseId: '12', view: 'attendance' }));
  await screen.findByRole('heading', { name: '教師點名' });
  const schoolLink = screen.getByRole('link', { name: '到校方課程管理點名（另開分頁）' });
  expect(schoolLink.getAttribute('href')).toBe('https://tronclass.pu.edu.tw/course/12/content');
  expect(calls.map(row => row.action)).toEqual(['status', 'courses']);
  expect(screen.queryByRole('button', { name: '重新整理點名' })).toBeNull();
});

it('opens a verified bound school course notebook on this device without sending a school write', async () => {
  const { calls } = school();
  browseNavigation.params = new URLSearchParams('campus=pu&tab=attendance');
  render(await page({ campus:'pu', tab:'attendance' }));
  fireEvent.click(await screen.findByRole('button', { name: tronClassCourseDirectoryAccessName(course) }));
  fireEvent.click(await screen.findByRole('button', { name: '課程筆記' }));
  fireEvent.click(await screen.findByRole('button', { name: '新增第一則筆記' }));
  fireEvent.change(screen.getByLabelText('筆記內容'), { target: {value:'只在此裝置的文字'} });
  fireEvent.click(screen.getByRole('button',{name:'取消'}));
  expect(screen.getByRole('heading',{name:'保留筆記草稿'})).toBeTruthy();
  fireEvent.click(screen.getByRole('button',{name:'放棄修改'})); fireEvent.click(screen.getByRole('button',{name:'返回課程'}));
  expect(screen.getByRole('button',{name:'課程筆記'})).toBeTruthy();
  expect(JSON.stringify(calls)).not.toContain('只在此裝置的文字');
});

it('keeps course notes closed when a school connection has no verified student identity', async () => {
  school(null);
  browseNavigation.params = new URLSearchParams('campus=pu&tab=attendance');
  render(await page({ campus: 'pu', tab: 'attendance' }));
  fireEvent.click(await screen.findByRole('button', { name: tronClassCourseDirectoryAccessName(course) }));
  await screen.findByRole('heading', { name: course.name });
  expect(screen.queryByRole('button', { name: '課程筆記' })).toBeNull();
});
