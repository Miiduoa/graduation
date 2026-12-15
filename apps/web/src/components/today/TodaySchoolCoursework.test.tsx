import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { buildTronClassWorkHref } from '@/lib/tronClassWorkLanding';
import { createTronClassClient, TronClassRequestError } from '@/lib/tronClassIntegrationClient';
import type { TronClassConnection, TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import { clearTronClassTimetableSnapshots } from '@/lib/tronClassTimetableSnapshot';
import { TronClassConnectProvider } from '@/components/TronClassConnectProvider';
import { TodaySchoolCoursework } from './TodaySchoolCoursework';
import {
  clearTronClassSnapshotContinuity, publishTronClassSnapshot, readTronClassSnapshot,
  TRONCLASS_SNAPSHOT_MAX_AGE_MS, TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS,
} from '@/lib/tronClassSnapshotContinuity';

const api = vi.hoisted(() => ({ status: vi.fn(), sync: vi.fn(), courses: vi.fn() }));
vi.mock('@/lib/tronClassIntegrationClient', async (original) => ({
  ...(await original<typeof import('@/lib/tronClassIntegrationClient')>()),
  createTronClassClient: vi.fn(() => api),
}));
const revision = 'a'.repeat(32);
// 登入後的課表讀取只在這次登入的修訂版本存在時才進行。
vi.mock('@/features/nuni/Session', () => ({
  useOptionalNuniSession: () => ({ session: { courseworkRevision: revision }, refresh: vi.fn() }),
}));
const session = { accountId: 'pa_alice', context: 'a'.repeat(43) };
const now = Date.parse('2026-12-01T11:00:00.000Z');
function connection(overrides: Partial<TronClassConnection> = {}): TronClassConnection {
  return { schoolId: 'pu', connected: true, revision, account: 'student-one', userName: '目前學生',
    studentKey: 'b'.repeat(64), expiresAt: new Date(Date.now() + 60_000).toISOString(), ...overrides };
}
function snapshot(overrides: Partial<TronClassSnapshot> = {}): TronClassSnapshot {
  return {
    revision, fetchedAt: '2026-12-01T11:00:00Z', partial: false, errors: [],
    courses: [{ id: 12, name: '資料庫', code: 'DB', teachers: [], courseRole: 'student', studentAuthorized: true, semester: null, status: 'ongoing', href: 'https://tronclass.pu.edu.tw/course/12' }],
    homework: [
      { id: 51, courseId: 12, courseName: '資料庫', title: '待交報告', deadline: '2026-12-02T15:59:00Z',
        deadlineLabel: '12/2 23:59', submitted: false, description: '', href: 'https://wrong.example/homework' },
      { id: 52, courseId: 12, courseName: '資料庫', title: '已交報告', deadline: null,
        deadlineLabel: '', submitted: true, description: '', href: 'https://tronclass.pu.edu.tw/' },
      { id: 53, courseId: 12, courseName: '資料庫', title: '尚待核對報告', deadline: null,
        deadlineLabel: '', submitted: null, description: '', href: 'https://tronclass.pu.edu.tw/' },
    ],
    announcements: [], materials: [], ...overrides,
  };
}
function element(overrides: Partial<Parameters<typeof TodaySchoolCoursework>[0]> = {}) {
  return <TodaySchoolCoursework session={session} schoolId="pu" {...overrides} />;
}
async function read() {
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  return screen.findByRole('link', { name: '處理作業：待交報告' });
}
beforeEach(() => {
  clearTronClassSnapshotContinuity();
  clearTronClassTimetableSnapshots();
  vi.spyOn(Date, 'now').mockReturnValue(now);
  api.courses.mockReset();
  api.status.mockReset().mockImplementation(() => Promise.resolve(connection()));
  api.sync.mockReset().mockImplementation(() => Promise.resolve(snapshot()));
  vi.mocked(createTronClassClient).mockClear();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

it('loads course meeting times and homework together after sign-in when the workspace is enabled', async () => {
  api.courses.mockResolvedValue({
    kind: 'course-index', revision, fetchedAt: '2026-12-01T11:00:00.000Z',
    courses: [{ ...snapshot().courses[0], href: 'https://tronclass.pu.edu.tw/course/12/content', scheduleText: '週五 第 2 節' }], errors: [], partial: false,
  });
  render(<TronClassConnectProvider enabled={true}>{element()}</TronClassConnectProvider>);
  expect(await screen.findByText('週五 第 2 節')).toBeTruthy();
  expect(await screen.findByRole('link', { name: '在 TronClass 查看原作業：待交報告（另開分頁）' })).toBeTruthy();
  // 待辦與共用課表各自確認一次綁定。
  expect(api.status).toHaveBeenCalledTimes(2);
  expect(api.courses).toHaveBeenCalledWith(expect.any(AbortSignal), revision, true);
  expect(api.sync).toHaveBeenCalledTimes(1);
  fireEvent.focus(window);
  await screen.findByRole('link', { name: '在 TronClass 查看原作業：待交報告（另開分頁）' });
  expect(api.sync).toHaveBeenCalledTimes(1);
});

it('starts coursework if the workspace becomes available during initial binding verification', async () => {
  let confirm!: (value: TronClassConnection) => void;
  api.status.mockImplementationOnce(() => new Promise(resolve => { confirm = resolve; }));
  api.courses.mockResolvedValue({ courses: [], errors: [], partial: false });
  const result = render(<TronClassConnectProvider enabled={false}>{element()}</TronClassConnectProvider>);
  result.rerender(<TronClassConnectProvider enabled={true}>{element()}</TronClassConnectProvider>);
  await act(async () => confirm(connection()));
  expect(await screen.findByRole('link', { name: '在 TronClass 查看原作業：待交報告（另開分頁）' })).toBeTruthy();
  expect(api.sync).toHaveBeenCalledTimes(1);
});

it('refreshes an expired automatic overview while the verified workspace is visible', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  api.status.mockImplementation(async () => connection({ expiresAt: null }));
  api.courses.mockResolvedValue({ courses: [], errors: [], partial: false });
  api.sync.mockImplementation(async () => snapshot({ fetchedAt: new Date(Date.now()).toISOString() }));
  render(<TronClassConnectProvider enabled={true}>{element()}</TronClassConnectProvider>);
  await act(async () => {});
  expect(api.sync).toHaveBeenCalledTimes(1);
  vi.mocked(Date.now).mockReturnValue(now + TRONCLASS_SNAPSHOT_MAX_AGE_MS);
  await act(async () => { vi.advanceTimersByTime(60_000); });
  expect(api.sync).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('link', { name: '在 TronClass 查看原作業：待交報告（另開分頁）' })).toBeTruthy();
});

it('cancels automatic directory and homework reads when the active account changes', async () => {
  let finish!: (result: unknown) => void;
  api.courses.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  api.sync.mockImplementation(() => new Promise(() => {}));
  const result = render(<TronClassConnectProvider enabled={true}>{element()}</TronClassConnectProvider>);
  await waitFor(() => expect(api.courses).toHaveBeenCalledTimes(1));
  const courseSignal = api.courses.mock.calls[0][0] as AbortSignal;
  const workSignal = api.sync.mock.calls[0][1] as AbortSignal;
  result.rerender(<TronClassConnectProvider enabled={true}>{element({ session: null })}</TronClassConnectProvider>);
  // 卸載只是換頁；登出或換帳號時由工作階段清掉校方課表讀取。
  act(() => clearTronClassTimetableSnapshots());
  expect(courseSignal.aborted).toBe(true);
  expect(workSignal.aborted).toBe(true);
  await act(async () => finish({ kind: 'course-index', revision, fetchedAt: '2026-12-01T11:00:00.000Z', courses: snapshot().courses, errors: [], partial: false }));
  expect(screen.queryByText('資料庫')).toBeNull();
});

it('checks only the platform binding before an explicit read, then opens pending schoolwork inside nuni', async () => {
  const persist = vi.spyOn(Storage.prototype, 'setItem');
  render(element());
  await screen.findByRole('button', { name: '讀取校方待辦' });
  expect(api.status).toHaveBeenCalledTimes(1);
  expect(api.sync).not.toHaveBeenCalled();
  expect(createTronClassClient).toHaveBeenCalledWith({ kind: 'platform', context: session.context });
  const original = await read();
  expect(api.status).toHaveBeenCalledTimes(2);
  expect(api.sync).toHaveBeenCalledWith(undefined, expect.any(AbortSignal), revision);
  expect(original.getAttribute('href')).toBe(buildTronClassWorkHref({ courseId: 12, homeworkId: 51, revision }));
  expect(screen.getByRole('link', { name: '在 TronClass 查看原作業：待交報告（另開分頁）' })).toBeTruthy();
  expect(original.getAttribute('target')).toBeNull();
  expect(screen.getByRole('heading', { name: '已確認待交 1' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '繳交狀態待確認 1' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '處理作業：已交報告' })).toBeNull();
  expect(screen.getByText('另有 1 份已繳交，未列入待辦。')).toBeTruthy();
  expect(screen.getByText(/來源：靜宜大學玩課雲/)).toBeTruthy();
  expect(screen.getByText(/19:00/)).toBeTruthy();
  expect(persist).not.toHaveBeenCalled();
});

it('does not render 玩課雲課表 when Today already shows the shared timetable', () => {
  api.courses.mockResolvedValue({ courses: snapshot().courses, errors: [], partial: false });
  render(<TronClassConnectProvider enabled={true}>{element({
    integrated: true,
    coursework: { load: vi.fn(), view: { phase: 'ready', connection: connection(), snapshot: snapshot(), message: '', reconnect: false } },
  })}</TronClassConnectProvider>);
  expect(screen.queryByRole('heading', { name: '玩課雲課表' })).toBeNull();
  expect(screen.queryByRole('region', { name: '玩課雲課表' })).toBeNull();
  expect(api.courses).not.toHaveBeenCalled();
});

it('uses the supplied homepage read and keeps pending work in the unified timeline', () => {
  const load = vi.fn();
  render(element({ integrated: true, coursework: { load,
    view: { phase: 'ready', connection: connection(), snapshot: snapshot(), message: '', reconnect: false } } }));
  expect(api.status).not.toHaveBeenCalled();
  expect(api.sync).not.toHaveBeenCalled();
  expect(screen.queryByRole('heading', { name: /已確認待交/ })).toBeNull();
  expect(screen.getByRole('link', { name: '處理作業：尚待核對報告' }).getAttribute('href')).toContain('homeworkId=53');
  fireEvent.click(screen.getByRole('button', { name: '重新讀取校方待辦' }));
  expect(load).toHaveBeenCalledExactlyOnceWith(true);
});

it('keeps teaching coursework out of personal submission counts while retaining the course entry', async () => {
  const data = snapshot();
  api.sync.mockResolvedValue(snapshot({
    courses: [{ ...data.courses[0], courseRole: 'teacher', studentAuthorized: undefined }],
    homework: [data.homework[0], { ...data.homework[0], id: 54, title: '授課已截止報告', deadline: '2026-11-30T11:00:00Z' }, data.homework[1]],
  }));
  render(element());
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  await screen.findByRole('heading', { name: '已確認待交 0' });
  expect(screen.queryByText('已過截止', { selector: 'summary' })).toBeNull();
  expect(screen.queryByText(/份已繳交，未列入待辦/)).toBeNull();
  expect(screen.queryByRole('link', { name: '處理作業：待交報告' })).toBeNull();
  fireEvent.click(screen.getByText('授課課程', { selector: 'summary' }));
  const course = screen.getByRole('link', { name: '查看授課課程：資料庫' });
  expect(course.getAttribute('href')).toBe('/tronclass?campus=pu&courseId=12');
  expect(screen.getByText(/授課課程請從下方入口查看/)).toBeTruthy();
});

it.each(['unknown', undefined] as const)('keeps legacy and unknown course roles reviewable without claiming personal work (%s)', async courseRole => {
  const data = snapshot();
  api.sync.mockResolvedValue(snapshot({ courses: [{ ...data.courses[0], courseRole, studentAuthorized: undefined }] }));
  render(element());
  await read();
  expect(screen.getByRole('heading', { name: '已確認待交 0' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '課程角色待確認的作業 3' })).toBeTruthy();
  expect(screen.getByText(/有 1 門課程的角色尚未確認/)).toBeTruthy();
  expect(screen.queryByText(/未發現已確認待交|全部完成/)).toBeNull();
  expect(screen.queryByText(/份已繳交，未列入待辦/)).toBeNull();
  fireEvent.click(screen.getByText('查看角色待確認的課程', { selector: 'summary' }));
  expect(screen.getByRole('link', { name: '查看角色待確認課程：資料庫' })).toBeTruthy();
});

it('uses each course role for a person who studies, teaches and has unconfirmed coursework', async () => {
  const data = snapshot();
  api.sync.mockResolvedValue(snapshot({
    courses: [data.courses[0],
      { ...data.courses[0], id: 13, name: '授課課程甲', courseRole: 'teacher', studentAuthorized: undefined },
      { ...data.courses[0], id: 14, name: '待確認課程乙', courseRole: 'unknown', studentAuthorized: undefined }],
    homework: [data.homework[0],
      { ...data.homework[0], courseId: 13, courseName: '授課課程甲', title: '教師發布作業' },
      { ...data.homework[0], courseId: 14, courseName: '待確認課程乙', title: '未知角色作業' }],
  }));
  render(element());
  await read();
  const personal = screen.getByRole('heading', { name: '已確認待交 1' }).parentElement!;
  expect(within(personal).getAllByRole('link', { name: /^處理作業：/ })).toHaveLength(1);
  expect(within(personal).getByRole('link', { name: '處理作業：待交報告' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '處理作業：教師發布作業' })).toBeNull();
  expect(screen.getByRole('heading', { name: '課程角色待確認的作業 1' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '處理作業：未知角色作業' })).toBeTruthy();
});

it('restores the same dated overview after focus verification without another school sync', async () => {
  render(element());
  await read();
  fireEvent.focus(window);
  expect(screen.queryByText('待交報告')).toBeNull();
  await screen.findByRole('link', { name: '處理作業：待交報告' });
  expect(api.status).toHaveBeenCalledTimes(3);
  expect(api.sync).toHaveBeenCalledTimes(1);
  expect(screen.getByText('顯示上次讀取的課務，可重新讀取以更新。')).toBeTruthy();
});

it('keeps a dated overview on transient sync failure and on a single feed 403', async () => {
  render(element());
  await read();
  api.sync.mockRejectedValueOnce(new TronClassRequestError('TRONCLASS_SOURCE_UNAVAILABLE', '校方暫時忙碌。', 503));
  fireEvent.click(screen.getByRole('button', { name: '重新讀取校方待辦' }));
  await screen.findByText('校方暫時忙碌。 目前顯示上次讀取的課務，請依下方時間核對。');
  expect(screen.getByRole('link', { name: '處理作業：待交報告' })).toBeTruthy();
  expect(api.sync).toHaveBeenCalledTimes(2);
  api.sync.mockRejectedValueOnce(new TronClassRequestError('FORBIDDEN', '目前無權限讀取課務。', 403));
  fireEvent.click(screen.getByRole('button', { name: '重新讀取校方待辦' }));
  await screen.findByText('目前無權限讀取課務。 目前顯示上次讀取的課務，請依下方時間核對。');
  expect(screen.getByRole('link', { name: '處理作業：待交報告' })).toBeTruthy();
  expect(readTronClassSnapshot({ kind: 'platform', ...session, schoolId: 'pu' }, connection())).not.toBeNull();
});

it('does not roll a confirmed submitted state back when a later read carries an older snapshot', async () => {
  const data = snapshot();
  api.sync.mockResolvedValueOnce(snapshot({ homework: [{ ...data.homework[0], submitted: true }] }));
  render(element());
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  await screen.findByText('另有 1 份已繳交，未列入待辦。');
  api.sync.mockResolvedValueOnce(snapshot({ fetchedAt: '2026-12-01T10:59:00Z' }));
  fireEvent.click(screen.getByRole('button', { name: '重新讀取校方待辦' }));
  await waitFor(() => expect(api.sync).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(screen.queryByText('正在讀取校方作業，其他內容可以先看。')).toBeNull());
  expect(screen.queryByRole('link', { name: '處理作業：待交報告' })).toBeNull();
  expect(screen.getByText('另有 1 份已繳交，未列入待辦。')).toBeTruthy();
});

it('keeps upcoming work visible before five past deadlines and preserves unknown and submitted states', async () => {
  const data = snapshot();
  const pastDeadline = '2026-11-15T15:59:00.000Z';
  api.sync.mockResolvedValue(snapshot({
    // The assignments can be old; the read itself must satisfy the freshness contract.
    fetchedAt: new Date(now).toISOString(),
    homework: [
      ...Array.from({ length: 5 }, (_, index) => ({ ...data.homework[0], id: 60 + index,
        title: `先前未交作業 ${index + 1}`, deadline: pastDeadline })),
      data.homework[0],
      { ...data.homework[1], deadline: pastDeadline },
      { ...data.homework[2], deadline: pastDeadline },
    ],
  }));
  render(element());
  await read();
  expect(screen.getByRole('heading', { name: '已確認待交 1' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '繳交狀態待確認 1' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '處理作業：尚待核對報告' })).toBeTruthy();
  expect(screen.getByText('另有 1 份已繳交，未列入待辦。')).toBeTruthy();
  const summary = screen.getByText('已過截止', { selector: 'summary' });
  const earlier = summary.closest('details')!;
  expect(summary.textContent).toBe('已過截止 5');
  expect(earlier.hasAttribute('open')).toBe(false);
  const pendingGroup = screen.getByRole('heading', { name: '已確認待交 1' }).parentElement!;
  expect(within(pendingGroup).queryByRole('link', { name: '處理作業：先前未交作業 1' })).toBeNull();
  expect(within(pendingGroup).getAllByRole('link', { name: /^處理作業：/ })).toHaveLength(1);
  fireEvent.click(summary);
  expect(earlier.hasAttribute('open')).toBe(true);
  expect(within(earlier).getByRole('link', { name: '處理作業：先前未交作業 1' })).toBeTruthy();
  expect(within(earlier).getByText(/是否仍可補交，請開啟校方原作業確認/)).toBeTruthy();
  expect(within(earlier).queryByText(/開啟作業可查看補交條件/)).toBeNull();
  expect(within(earlier).queryByText('尚待核對報告')).toBeNull();
  fireEvent.click(within(earlier).getByRole('button', { name: '顯示其餘 1 份作業' }));
  expect(within(earlier).getByRole('link', { name: '處理作業：先前未交作業 5' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '處理作業：已交報告' })).toBeNull();
});

it.each([
  ['expired', -TRONCLASS_SNAPSHOT_MAX_AGE_MS],
  ['future-dated', TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS + 1],
] as const)('does not display a %s first read and permits an explicit fresh retry', async (_reason, offset) => {
  api.sync.mockResolvedValueOnce(snapshot({ fetchedAt: new Date(now + offset).toISOString() }));
  render(element());
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  await screen.findByText('本次課務時間無法核對或已過期，請重新讀取。');
  expect(screen.queryByRole('link', { name: '處理作業：待交報告' })).toBeNull();
  expect(screen.queryByText(/未發現已確認待交|全部完成/)).toBeNull();
  expect(readTronClassSnapshot({ kind: 'platform', ...session, schoolId: 'pu' }, connection())).toBeNull();
  expect(api.sync).toHaveBeenCalledTimes(1);

  expect(await read()).toBeTruthy();
  expect(api.sync).toHaveBeenCalledTimes(2);
  expect(screen.getByRole('heading', { name: '已確認待交 1' })).toBeTruthy();
  expect(screen.queryByText('本次課務時間無法核對或已過期，請重新讀取。')).toBeNull();
});

it('does not claim no pending work when every confirmed unsubmitted item has passed its deadline', async () => {
  api.sync.mockResolvedValue(snapshot({ homework: [{ ...snapshot().homework[0],
    deadline: '2026-11-30T15:59:00.000Z' }] }));
  render(element());
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  await screen.findByText('另有 1 份未交作業已過截止，請展開下方清單核對。');
  expect(screen.queryByText(/未發現已確認待交|全部完成/)).toBeNull();
  expect(screen.getByText('已過截止', { selector: 'summary' }).textContent).toBe('已過截止 1');
});

it('moves a deadline that passes while the page is open without rereading or changing the school submission state', async () => {
  vi.useFakeTimers();
  vi.spyOn(Date, 'now').mockReturnValue(now);
  api.status.mockImplementation(() => Promise.resolve(connection({ expiresAt: null })));
  const data = snapshot();
  api.sync.mockResolvedValue(snapshot({ homework: [
    { ...data.homework[0], deadline: new Date(now + 1_000).toISOString() },
    { ...data.homework[2], deadline: new Date(now + 1_000).toISOString() },
  ] }));
  render(element());
  await act(async () => {});
  fireEvent.click(screen.getByRole('button', { name: '讀取校方待辦' }));
  await act(async () => {});
  expect(screen.getByRole('heading', { name: '已確認待交 1' })).toBeTruthy();
  expect(screen.queryByText('已過截止', { selector: 'summary' })).toBeNull();
  vi.mocked(Date.now).mockReturnValue(now + 1_000);
  act(() => vi.advanceTimersByTime(1_000));
  expect(screen.getByRole('heading', { name: '已確認待交 0' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '繳交狀態待確認 1' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '處理作業：尚待核對報告' })).toBeTruthy();
  expect(screen.getByText('已過截止', { selector: 'summary' }).textContent).toBe('已過截止 1');
  expect(api.sync).toHaveBeenCalledTimes(1);
});

it('does not call coursework sync for a disconnected binding or an unavailable campus', async () => {
  api.status.mockResolvedValue(connection({ connected: false, revision: null, account: null, studentKey: null }));
  const view = render(element());
  expect(await screen.findByRole('link', { name: '連接靜宜玩課雲' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: '讀取校方待辦' })).toBeNull();
  view.rerender(element({ schoolId: 'nchu' }));
  expect(screen.queryByRole('region', { name: '靜宜玩課雲待辦' })).toBeNull();
  expect(api.status).toHaveBeenCalledTimes(1);
  expect(api.sync).not.toHaveBeenCalled();
});

it('requires another explicit read when status discovers a different school account', async () => {
  const next = connection({ revision: 'c'.repeat(32), account: 'student-two', userName: '另一位學生' });
  api.status.mockResolvedValueOnce(connection()).mockResolvedValue(next);
  api.sync.mockResolvedValue(snapshot({ revision: next.revision! }));
  render(element());
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  await screen.findByText(/連接的 TronClass 帳號已變更/);
  expect(api.sync).not.toHaveBeenCalled();
  await read();
  expect(api.sync).toHaveBeenCalledWith(undefined, expect.any(AbortSignal), next.revision);
});

it('rejects a snapshot from a different binding revision without showing its private rows', async () => {
  api.sync.mockResolvedValue(snapshot({ revision: 'c'.repeat(32) }));
  render(element());
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  await screen.findByText(/連接已變更，請重新確認/);
  expect(screen.queryByText('待交報告')).toBeNull();
  expect(screen.getByRole('button', { name: '重新確認連接' })).toBeTruthy();
});

it.each(['account', 'context', 'campus', 'pause', 'logout'])(
  'aborts the read and rejects its late result after a %s boundary', async (boundary) => {
    let finish!: (value: TronClassSnapshot) => void;
    api.sync.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const view = render(element());
    fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
    await waitFor(() => expect(api.sync).toHaveBeenCalledTimes(1));
    const signal = api.sync.mock.calls[0][1] as AbortSignal;
    view.rerender(element(boundary === 'account' ? { session: { ...session, accountId: 'pa_other' } }
      : boundary === 'context' ? { session: { ...session, context: 'c'.repeat(43) } }
        : boundary === 'campus' ? { schoolId: 'nchu' }
          : boundary === 'pause' ? { paused: true } : { session: null }));
    expect(signal.aborted).toBe(true);
    await act(async () => finish(snapshot()));
    expect(screen.queryByText('待交報告')).toBeNull();
  },
);

it.each(['account', 'campus'])('cannot revive the first read after switching %s away and back', async boundary => {
  let finish!: (value: TronClassSnapshot) => void;
  api.sync.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const view = render(element());
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  await waitFor(() => expect(api.sync).toHaveBeenCalledTimes(1));
  view.rerender(element(boundary === 'account'
    ? { session: { ...session, accountId: 'pa_other' } } : { schoolId: 'nchu' }));
  view.rerender(element());
  await screen.findByRole('button', { name: '讀取校方待辦' });
  await act(async () => finish(snapshot()));
  expect(screen.queryByText('待交報告')).toBeNull();
  expect(api.sync).toHaveBeenCalledTimes(1);
});

it('deduplicates an explicit read and clears data before rechecking the binding on focus', async () => {
  let finish!: (value: TronClassConnection) => void;
  api.status.mockResolvedValueOnce(connection()).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const view = render(element());
  const button = await screen.findByRole('button', { name: '讀取校方待辦' });
  fireEvent.click(button);
  fireEvent.click(button);
  expect(api.status).toHaveBeenCalledTimes(2);
  expect(api.sync).not.toHaveBeenCalled();
  await act(async () => finish(connection()));
  await screen.findByText('待交報告');
  api.status.mockResolvedValue(connection({ connected: false, studentKey: null }));
  fireEvent.focus(window);
  expect(screen.queryByText('待交報告')).toBeNull();
  await screen.findByRole('link', { name: '重新連接玩課雲' });
  expect(api.sync).toHaveBeenCalledTimes(1);
  view.unmount();
});

it('keeps rejected school cookies disconnected even when local binding status has not expired', async () => {
  api.sync.mockRejectedValue(new TronClassRequestError('TRONCLASS_RECONNECT_REQUIRED', '校方登入已失效', 401));
  render(element());
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  await screen.findByRole('link', { name: '重新連接玩課雲' });
  fireEvent.focus(window);
  await screen.findByRole('link', { name: '重新連接玩課雲' });
  expect(screen.queryByRole('button', { name: '讀取校方待辦' })).toBeNull();
  expect(api.sync).toHaveBeenCalledTimes(1);
});

it.each([true, false])('labels errors with partial:%s as incomplete instead of claiming there is no homework', async partial => {
  api.sync.mockResolvedValue(snapshot({ homework: [], partial,
    errors: [{ courseId: 12, area: 'homework', message: '資料庫的作業尚未完整讀取。' }] }));
  render(element());
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  await screen.findByText('資料庫的作業尚未完整讀取。');
  expect(screen.queryByText(/不能據此判定校方作業都已完成/)).toBeNull();
  expect(screen.queryByText(/這次僅讀到部分課程資料/)).toBeNull();
  expect(screen.queryByText(/沒有作業|全部完成/)).toBeNull();
});

it('does not use the generic incomplete hint for skipped homework rows', async () => {
  api.sync.mockResolvedValue(snapshot({
    homework: [],
    partial: true,
    errors: [{
      courseId: 12, area: 'homework', kind: 'partial', courseName: '資料庫',
      message: '資料庫有 1 筆作業資料無法解析。',
    }],
  }));
  render(element());
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  await screen.findByText('待辦仍需核對，請重新讀取課程資料。');
  expect(screen.queryByText(/不能據此判定校方作業都已完成/)).toBeNull();
  expect(screen.queryByText(/這次僅讀到部分課程資料/)).toBeNull();
  expect(screen.queryByText(/作業暫時讀不到/)).toBeNull();
});

it('clears private rows and cancels a read when the known school binding expires', async () => {
  vi.useFakeTimers();
  render(element());
  await act(async () => {});
  fireEvent.click(screen.getByRole('button', { name: '讀取校方待辦' }));
  await act(async () => {});
  expect(screen.getByText('待交報告')).toBeTruthy();
  let finish!: (value: TronClassSnapshot) => void;
  api.sync.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  fireEvent.click(screen.getByRole('button', { name: '重新讀取校方待辦' }));
  await act(async () => {});
  const signal = api.sync.mock.calls[1][1] as AbortSignal;
  act(() => vi.advanceTimersByTime(60_000));
  expect(signal.aborted).toBe(true);
  expect(screen.queryByText('待交報告')).toBeNull();
  expect(screen.getByRole('link', { name: '重新連接玩課雲' })).toBeTruthy();
  await act(async () => finish(snapshot()));
  expect(screen.queryByText('待交報告')).toBeNull();
});

it.each(['expiry', 'invalidation'] as const)('retires visible coursework on shared cache %s without rebinding or another school read', async reason => {
  vi.useFakeTimers();
  vi.spyOn(Date, 'now').mockReturnValue(now);
  api.status.mockImplementation(() => Promise.resolve(connection({ expiresAt: null })));
  render(element());
  await act(async () => {});
  fireEvent.click(screen.getByRole('button', { name: '讀取校方待辦' }));
  await act(async () => {});
  expect(screen.getByRole('link', { name: '處理作業：待交報告' })).toBeTruthy();

  if (reason === 'invalidation') {
    act(() => clearTronClassSnapshotContinuity());
    expect(screen.getByText('課務連接已更新，請重新確認後再讀取。')).toBeTruthy();
    expect(screen.getByRole('button', { name: '重新確認連接' })).toBeTruthy();
  } else {
    vi.mocked(Date.now).mockReturnValue(now + TRONCLASS_SNAPSHOT_MAX_AGE_MS);
    act(() => vi.advanceTimersByTime(TRONCLASS_SNAPSHOT_MAX_AGE_MS));
    expect(screen.getByText('上次課務已過期或更新，請重新讀取。')).toBeTruthy();
    expect(screen.getByRole('button', { name: '讀取校方待辦' })).toBeTruthy();
  }
  expect(screen.queryByRole('link', { name: '處理作業：待交報告' })).toBeNull();
  expect(screen.queryByRole('link', { name: '重新連接玩課雲' })).toBeNull();
  expect(api.sync).toHaveBeenCalledTimes(1);
  expect(api.status).toHaveBeenCalledTimes(2);
});

it('retires an old displayed binding without evicting a newer binding in the shared cache', async () => {
  vi.useFakeTimers();
  vi.spyOn(Date, 'now').mockReturnValue(now);
  api.status.mockImplementation(() => Promise.resolve(connection({ expiresAt: null })));
  render(element());
  await act(async () => {});
  fireEvent.click(screen.getByRole('button', { name: '讀取校方待辦' }));
  await act(async () => {});
  expect(screen.getByRole('link', { name: '處理作業：待交報告' })).toBeTruthy();

  const scope = { kind: 'platform' as const, ...session, schoolId: 'pu' as const };
  const next = connection({ revision: 'c'.repeat(32), expiresAt: null });
  vi.mocked(Date.now).mockReturnValue(now + 1);
  expect(publishTronClassSnapshot(scope, next.revision!, snapshot({
    revision: next.revision!, fetchedAt: new Date(now + 1).toISOString(),
  }), 'all')).toBe(true);
  vi.mocked(Date.now).mockReturnValue(now + 60_000);
  act(() => vi.advanceTimersByTime(60_000));
  expect(screen.queryByRole('link', { name: '處理作業：待交報告' })).toBeNull();
  expect(readTronClassSnapshot(scope, next)?.revision).toBe(next.revision);
  expect(api.sync).toHaveBeenCalledTimes(1);
});

it('supports the existing connected status contract when the local expiry is unavailable', async () => {
  api.status.mockResolvedValue(connection({ expiresAt: null }));
  render(element());
  expect(await read()).toBeTruthy();
});

it.each([
  { code: 'SESSION_EXPIRED', status: 401, recoverSession: true },
  { code: 'SESSION_CHANGED', status: 409, recoverSession: true },
  { code: 'SIGN_IN_REQUIRED', status: 401, recoverSession: true },
  { code: 'TRONCLASS_RECONNECT_REQUIRED', status: 401, recoverSession: false },
] as const)('keeps the reconnect link after $code', async ({ code, status, recoverSession }) => {
  const onSessionInvalidated = vi.fn();
  api.sync.mockRejectedValue(new TronClassRequestError(code, '登入狀態已變更', status));
  render(element({ onSessionInvalidated }));
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  await screen.findByRole('link', { name: '重新連接玩課雲' });
  expect(screen.queryByRole('button', { name: '重新確認連接' })).toBeNull();
  expect(screen.queryByText('待交報告')).toBeNull();
  expect(onSessionInvalidated).toHaveBeenCalledTimes(recoverSession ? 1 : 0);
  expect(createTronClassClient).toHaveBeenCalledTimes(1);
  expect(createTronClassClient).toHaveBeenCalledWith({ kind: 'platform', context: session.context });
});

it('keeps a reconfirm action after a true binding revocation', async () => {
  api.sync.mockRejectedValue(new TronClassRequestError('TRONCLASS_BINDING_CHANGED', '連接已變更', 409));
  render(element());
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  await screen.findByRole('button', { name: '重新確認連接' });
  expect(screen.queryByRole('link', { name: '重新連接玩課雲' })).toBeNull();
  expect(screen.queryByRole('link', { name: '連接靜宜玩課雲' })).toBeNull();
  expect(screen.queryByText('待交報告')).toBeNull();
});

it('shows one row for duplicated homework and rejects conflicting or foreign course rows', async () => {
  const data = snapshot();
  api.sync.mockResolvedValue({ ...data, homework: [...data.homework, data.homework[0]] });
  render(element());
  await read();
  expect(screen.getAllByRole('link', { name: '處理作業：待交報告' })).toHaveLength(1);
  api.sync.mockResolvedValue(snapshot({ homework: [{ ...data.homework[0], courseId: 999 }] }));
  fireEvent.click(screen.getByRole('button', { name: '重新讀取校方待辦' }));
  await screen.findByText(/這次作業來源無法核對/);
  expect(screen.queryByText('待交報告')).toBeNull();
});

it('hides an existing snapshot during binding verification and restores it with a warning after a transient refresh failure', async () => {
  render(element());
  await read();
  api.sync.mockRejectedValue(new TronClassRequestError('TRONCLASS_SOURCE_UNAVAILABLE', '校方暫時無法回應', 503));
  fireEvent.click(screen.getByRole('button', { name: '重新讀取校方待辦' }));
  expect(screen.queryByText('待交報告')).toBeNull();
  await screen.findByText('校方暫時無法回應 目前顯示上次讀取的課務，請依下方時間核對。');
  expect(screen.getByRole('link', { name: '處理作業：待交報告' })).toBeTruthy();
  expect(screen.getByText(/擷取於.*19:00/)).toBeTruthy();
  expect(within(screen.getByRole('region', { name: '靜宜玩課雲待辦' })).getByRole('button', { name: '重新讀取校方待辦' })).toBeTruthy();
});

it('rejects duplicated homework with contradictory submission states', async () => {
  const data = snapshot();
  api.sync.mockResolvedValue({ ...data, homework: [data.homework[0], { ...data.homework[0], submitted: true }] });
  render(element());
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  await screen.findByText(/這次作業來源無法核對/);
  expect(screen.queryByText('待交報告')).toBeNull();
});


it('keeps the official assignment link as a separate action beside the internal detail', async () => {
  render(element());
  const detail = await read();
  expect(detail.getAttribute('href')).toBe(buildTronClassWorkHref({ courseId: 12, homeworkId: 51, revision }));
  const original = screen.getByRole('link', { name: '在 TronClass 查看原作業：待交報告（另開分頁）' });
  expect(original.getAttribute('href')).toBe('https://tronclass.pu.edu.tw/course/12/content#/activity/51');
  expect(original.getAttribute('target')).toBe('_blank');
});
