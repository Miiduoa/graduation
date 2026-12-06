import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import TronClassPage from '@/app/tronclass/page';
import { platformDestination } from '@/lib/accountDestination';
import type { TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import { clearTronClassSnapshotContinuity, publishTronClassSnapshot, readTronClassSnapshot } from '@/lib/tronClassSnapshotContinuity';
import { parseTronClassWorkspaceDestination, tronClassWorkspaceHref } from '@/lib/tronClassWorkspaceLink';
import { SelectedSchoolProvider, schoolPreferenceKey, useOptionalSelectedSchool } from '@/components/SelectedSchoolProvider';

const account = vi.hoisted(() => ({ signedIn: true, owner: 'synthetic' }));
const browseNavigation = vi.hoisted(() => ({ params: null as URLSearchParams | null, replace: vi.fn() }));
vi.mock('next/navigation', () => ({
  useSearchParams: () => browseNavigation.params,
  usePathname: () => '/tronclass',
  useRouter: () => ({ replace: browseNavigation.replace }),
}));
vi.mock('@/features/nuni/Session', () => ({ useOptionalNuniSession: () => ({
  session: account.signedIn ? { platformAccountId: account.owner, context: 'synthetic-context' } : null,
}) }));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => ({ user: null, loading: false }) }));
vi.mock('@/components/SiteShell', () => ({ SiteShell: ({ children }: { children: React.ReactNode }) => <main>{children}</main> }));

const revision = 'd'.repeat(32);
const course = { id: 12, name: '資訊管理', code: 'IM101', teachers: [], semester: '115-1',
  status: 'ongoing', courseRole: 'student' as const, href: 'https://tronclass.pu.edu.tw/course/12/content' };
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

function school() {
  const index = { kind: 'course-index', revision, fetchedAt: snapshot.fetchedAt, courses: [course], errors: [], partial: false };
  const directory = vi.fn(async () => index);
  const prepare = vi.fn(async () => Response.json(preparation));
  const read = vi.fn(async () => snapshot);
  const exam = { id: 71, title: '期末測驗', startsAt: '2026-12-10T01:00:00.000Z', endsAt: '2026-12-10T03:00:00.000Z' };
  const exams = vi.fn(async () => Response.json({ courseId: course.id, revision, exams: [exam] }));
  const score = vi.fn(async () => Response.json({ courseId: course.id, examId: exam.id, revision, state: 'published', score: 0 }));
  const calls: Record<string, unknown>[] = [];
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/agent-permissions')) return Response.json({ revision, version: null, updatedAt: null,
      permissions: { readCourseData: false, downloadMaterials: false, prepareHomework: false } });
    const input = JSON.parse(String(init?.body));
    calls.push(input);
    switch (input.action) {
      case 'status': return Response.json({ schoolId: 'pu', connected: true, revision, account: 'fixture',
        userName: '測試學生', studentKey: 'c'.repeat(64), expiresAt: '2099-12-05T02:00:00.000Z' });
      case 'courses': return Response.json(await directory());
      case 'exams': return exams();
      case 'exam-score': return score();
      case 'course-grades': return Response.json({ source: 'tronclass', schoolId: 'pu',
        courseId: input.courseId, revision: input.revision, fetchedAt: snapshot.fetchedAt,
        totalScore: { state: 'published', score: 0 }, rawScore: { state: 'unpublished', score: null } });
      case 'sync': return Response.json(await read());
      case 'prepare': return prepare();
      default: throw Error('Unexpected action ' + input.action);
    }
  }));
  return { calls, read, directory, index, exams, score, prepare };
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
  const source = screen.getByRole('link', { name: '在 TronClass 查看原作業' });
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

it('checks the exam submission on return even before grades are published and ignores ordinary focus events', async () => {
  const { score, exams, calls } = school();
  exams.mockResolvedValueOnce(Response.json({ revision, courseId: 12, exams: [
    { id: 71, title: '期末測驗', kind: 'practice', availability: 'closed', startsAt: null, endsAt: null },
  ] }));
  score.mockResolvedValueOnce(Response.json({ revision, courseId: 12, examId: 71, state: 'unpublished', score: null,
    submission: { state: 'submitted', submittedAt: null } }));
  render(await page({ courseId: '12', view: 'exams' }));
  const link = await screen.findByRole('link', { name: /查看校方測驗資訊/ });
  expect(screen.getByText('練習 · 已結束')).toBeTruthy();
  fireEvent.blur(window);
  fireEvent.focus(window);
  expect(score).not.toHaveBeenCalled();
  fireEvent.click(link);
  fireEvent.blur(window);
  fireEvent.focus(window);
  fireEvent.focus(window);
  await screen.findByText('校方已記錄本人交卷');
  expect(screen.getByText('校方尚未公布成績。')).toBeTruthy();
  expect(calls.filter(call => call.action === 'exam-score')).toEqual([{ courseId: 12, examId: 71, revision, action: 'exam-score' }]);
});

it('retires a school visit when the student leaves the exam list before returning', async () => {
  const { score } = school();
  render(await page({ courseId: '12', view: 'exams' }));
  fireEvent.click(await screen.findByRole('link', { name: /到玩課雲開啟測驗/ }));
  fireEvent.blur(window);
  fireEvent.click(screen.getByRole('button', { name: '作業' }));
  await screen.findByRole('heading', { name: homework.title });
  fireEvent.focus(window);
  expect(score).not.toHaveBeenCalled();
});

it('opens a linked exam list with one scoped read, then fetches the other course contents on demand', async () => {
  const { calls } = school();
  render(await page({ courseId: '12', view: 'exams' }));
  await screen.findByRole('heading', { name: '期末測驗' });
  expect(calls.map(row => row.action)).toEqual(['status', 'courses', 'exams']);
  expect(calls[2]).toEqual({ courseId: 12, revision, action: 'exams' });
  expect(screen.getByText(/開始 12\/10.*09:00 · 截止 12\/10.*11:00/)).toBeTruthy();
  expect(screen.getByRole('link', { name: /到玩課雲開啟測驗/ }).getAttribute('href'))
    .toBe('https://tronclass.pu.edu.tw/course/12/content#/exam/71');
  expect(screen.queryByText('目前沒有符合條件的資料。')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '作業' }));
  await screen.findByRole('heading', { name: homework.title });
  expect(calls.map(row => row.action)).toEqual(['status', 'courses', 'exams', 'sync']);
});

it.each([
  ['published', 0, '成績 0 分'], ['unpublished', null, '校方尚未公布成績。'],
  ['unavailable', null, '目前無法確認這份測驗的成績。'],
])('reveals only the requested exam score and preserves school state %s', async (state, points, label) => {
  const { calls, score } = school();
  score.mockResolvedValueOnce(Response.json({ courseId: 12, examId: 71, revision, state, score: points }));
  render(await page({ courseId: '12', view: 'exams' }));
  const show = await screen.findByRole('button', { name: '查交卷紀錄與成績：期末測驗' });
  expect(score).not.toHaveBeenCalled();
  fireEvent.click(show);
  await screen.findByText(String(label));
  expect(calls.at(-1)).toEqual({ action: 'exam-score', courseId: 12, examId: 71, revision });
  fireEvent.click(screen.getByRole('button', { name: '收起紀錄：期末測驗' }));
  expect(screen.queryByText(String(label))).toBeNull();
});

it('retries an incorrect exam scope and drops a result that arrives after the student hides it', async () => {
  const { score } = school();
  score.mockResolvedValueOnce(Response.json({ courseId: 12, examId: 72, revision, state: 'published', score: 95 }));
  let finish!: (value: Response) => void;
  score.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  render(await page({ courseId: '12', view: 'exams' }));
  fireEvent.click(await screen.findByRole('button', { name: '查交卷紀錄與成績：期末測驗' }));
  await screen.findByRole('alert');
  expect(screen.queryByText('成績 95 分')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新讀取成績' }));
  fireEvent.click(screen.getByRole('button', { name: '收起紀錄：期末測驗' }));
  await act(async () => finish(Response.json({ courseId: 12, examId: 71, revision, state: 'published', score: 84 })));
  expect(screen.queryByText('成績 84 分')).toBeNull();
});

it('retries an unavailable exam list in place and hides its contents when access to the course is removed', async () => {
  const { exams, directory, index } = school();
  exams.mockResolvedValueOnce(Response.json({ error: 'TRONCLASS_SOURCE_UNAVAILABLE' }, { status: 503 }));
  render(await page({ courseId: '12', view: 'exams' }));
  await screen.findByRole('alert');
  expect(screen.queryByText('目前沒有可查看的測驗。')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新讀取測驗' }));
  await screen.findByRole('heading', { name: '期末測驗' });
  directory.mockResolvedValueOnce({ ...index, courses: [] });
  fireEvent.click(screen.getByRole('button', { name: '重新讀取課程清單' }));
  await screen.findByText('玩課雲目前沒有提供課程。');
  expect(screen.queryByRole('link', { name: /到玩課雲開啟測驗/ })).toBeNull();
});

it('retires a delayed exam list on a different tab and lets the student request a fresh one', async () => {
  const { exams } = school();
  let finish!: (value: Response) => void;
  exams.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  render(await page({ courseId: '12', view: 'exams' }));
  await screen.findByText('正在讀取測驗…');
  await waitFor(() => expect(exams).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole('button', { name: '作業' }));
  await screen.findByRole('heading', { name: homework.title });
  await act(async () => finish(Response.json({ revision, courseId: 12,
    exams: [{ id: 1, title: '較早讀取的測驗', startsAt: null, endsAt: null }] })));
  expect(screen.queryByText('較早讀取的測驗')).toBeNull();
  exams.mockResolvedValueOnce(Response.json({ courseId: 12, revision, exams: [] }));
  fireEvent.click(screen.getByRole('button', { name: '測驗' }));
  await screen.findByText('目前沒有可查看的測驗。');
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
  expect.soft(screen.getByRole('link', { name: '返回課程空間' }).getAttribute('href')).toBe('/classroom?campus=pu');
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
    { action: 'sync', courseId: 12, revision, courseContextVersion: 1 },
    { action: 'sync', courseId: 12, revision, courseContextVersion: 1 },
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
    { action: 'sync', courseId: 12, revision, courseContextVersion: 1 },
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
  read.mockResolvedValue({ ...snapshot, courses: [{ ...course, courseRole: 'teacher' }] });
  render(await page());
  await screen.findByRole('link', { name: '前往校方查看授課作業' });
  expect(screen.queryByLabelText('作業內容')).toBeNull();
  expect(calls.filter(row => row.action === 'prepare')).toHaveLength(0);
  expect(calls.filter(row => row.action === 'submit')).toHaveLength(0);
});
