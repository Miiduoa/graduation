import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTronClassClient, TronClassRequestError } from '@/lib/tronClassIntegrationClient';
import type { TronClassConnection, TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import type {
  TronClassAnnouncementDigest, TronClassAnnouncementDigestItem,
} from '@campus/shared/src/tronClassAnnouncementDigest';
import { TodaySchoolCoursework } from './TodaySchoolCoursework';
import {
  clearTronClassSnapshotContinuity, publishTronClassSnapshot, readTronClassAnnouncements, readTronClassSnapshot,
  TRONCLASS_ANNOUNCEMENT_INTERVAL_MS, TRONCLASS_SNAPSHOT_MAX_AGE_MS, TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS,
} from '@/lib/tronClassSnapshotContinuity';

const api = vi.hoisted(() => ({ status: vi.fn(), sync: vi.fn(), announcements: vi.fn() }));
vi.mock('@/lib/tronClassIntegrationClient', async (original) => ({
  ...(await original<typeof import('@/lib/tronClassIntegrationClient')>()),
  createTronClassClient: vi.fn(() => api),
}));
const revision = 'a'.repeat(32);
const session = { accountId: 'pa_alice', context: 'a'.repeat(43) };
const now = Date.parse('2026-12-01T11:00:00.000Z');
function connection(overrides: Partial<TronClassConnection> = {}): TronClassConnection {
  return { schoolId: 'pu', connected: true, revision, account: 'student-one', userName: '目前學生',
    studentKey: 'b'.repeat(64), expiresAt: new Date(Date.now() + 60_000).toISOString(), ...overrides };
}
function snapshot(overrides: Partial<TronClassSnapshot> = {}): TronClassSnapshot {
  return {
    revision, fetchedAt: '2026-12-01T11:00:00Z', partial: false, errors: [],
    courses: [{ id: 12, name: '資料庫', code: 'DB', teachers: [], courseRole: 'student', semester: null, status: 'ongoing', href: 'https://tronclass.pu.edu.tw/course/12' }],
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
function digest(overrides: Partial<TronClassAnnouncementDigest> = {}): TronClassAnnouncementDigest {
  return { kind: 'announcements', revision, fetchedAt: new Date(now).toISOString(), announcements: [], errors: [], partial: false, ...overrides };
}
function notice(id: number, publishedAt: string | null, overrides: Partial<TronClassAnnouncementDigestItem> = {}): TronClassAnnouncementDigestItem {
  return { id: `course:12:${id}`, courseId: 12, courseName: '資料庫', title: `公告 ${id}`, content: '內容',
    publishedAt, href: 'https://tronclass.pu.edu.tw/course/12/content', source: 'course', ...overrides };
}
function element(overrides: Partial<Parameters<typeof TodaySchoolCoursework>[0]> = {}) {
  // Most cases exercise the explicit read path; automatic reads have their own cases below.
  return <TodaySchoolCoursework session={session} schoolId="pu" autoRead={false} {...overrides} />;
}
async function read() {
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  return screen.findByRole('link', { name: '查看作業：待交報告' });
}
beforeEach(() => {
  clearTronClassSnapshotContinuity();
  vi.spyOn(Date, 'now').mockReturnValue(now);
  api.status.mockReset().mockImplementation(() => Promise.resolve(connection()));
  api.sync.mockReset().mockImplementation(() => Promise.resolve(snapshot()));
  api.announcements.mockReset().mockImplementation(() => Promise.resolve(digest()));
  vi.mocked(createTronClassClient).mockClear();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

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
  expect(original.getAttribute('href')).toBe('/tronclass?campus=pu&courseId=12&homeworkId=51');
  expect(original.getAttribute('target')).toBeNull();
  expect(screen.getByRole('heading', { name: '已確認待交 1' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '繳交狀態待確認 1' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '查看作業：已交報告' })).toBeNull();
  expect(screen.getByText('另有 1 份已繳交，未列入待辦。')).toBeTruthy();
  expect(screen.getByText(/來源：靜宜大學玩課雲/)).toBeTruthy();
  expect(screen.getByText(/19:00/)).toBeTruthy();
  expect(persist).not.toHaveBeenCalled();
});

it('keeps teaching coursework out of personal submission counts while retaining the course entry', async () => {
  const data = snapshot();
  api.sync.mockResolvedValue(snapshot({
    courses: [{ ...data.courses[0], courseRole: 'teacher' }],
    homework: [data.homework[0], { ...data.homework[0], id: 54, title: '授課已截止報告', deadline: '2026-11-30T11:00:00Z' }, data.homework[1]],
  }));
  render(element());
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  await screen.findByRole('heading', { name: '已確認待交 0' });
  expect(screen.queryByText('已過截止', { selector: 'summary' })).toBeNull();
  expect(screen.queryByText(/份已繳交，未列入待辦/)).toBeNull();
  expect(screen.queryByRole('link', { name: '查看作業：待交報告' })).toBeNull();
  fireEvent.click(screen.getByText('授課課程', { selector: 'summary' }));
  const course = screen.getByRole('link', { name: '查看授課課程：資料庫' });
  expect(course.getAttribute('href')).toBe('/tronclass?campus=pu&courseId=12');
  expect(screen.getByText(/授課課程請從下方入口查看/)).toBeTruthy();
});

it.each(['unknown', undefined] as const)('keeps legacy and unknown course roles reviewable without claiming personal work (%s)', async courseRole => {
  const data = snapshot();
  api.sync.mockResolvedValue(snapshot({ courses: [{ ...data.courses[0], courseRole }] }));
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
      { ...data.courses[0], id: 13, name: '授課課程甲', courseRole: 'teacher' },
      { ...data.courses[0], id: 14, name: '待確認課程乙', courseRole: 'unknown' }],
    homework: [data.homework[0],
      { ...data.homework[0], courseId: 13, courseName: '授課課程甲', title: '教師發布作業' },
      { ...data.homework[0], courseId: 14, courseName: '待確認課程乙', title: '未知角色作業' }],
  }));
  render(element());
  await read();
  const personal = screen.getByRole('heading', { name: '已確認待交 1' }).parentElement!;
  expect(within(personal).getAllByRole('link')).toHaveLength(1);
  expect(within(personal).getByRole('link', { name: '查看作業：待交報告' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '查看作業：教師發布作業' })).toBeNull();
  expect(screen.getByRole('heading', { name: '課程角色待確認的作業 1' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '查看作業：未知角色作業' })).toBeTruthy();
});

it('restores the same dated overview after focus verification without another school sync', async () => {
  render(element());
  await read();
  fireEvent.focus(window);
  expect(screen.queryByText('待交報告')).toBeNull();
  await screen.findByRole('link', { name: '查看作業：待交報告' });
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
  expect(screen.getByRole('link', { name: '查看作業：待交報告' })).toBeTruthy();
  expect(api.sync).toHaveBeenCalledTimes(2);
  api.sync.mockRejectedValueOnce(new TronClassRequestError('FORBIDDEN', '目前無權限讀取課務。', 403));
  fireEvent.click(screen.getByRole('button', { name: '重新讀取校方待辦' }));
  await screen.findByText('目前無權限讀取課務。 目前顯示上次讀取的課務，請依下方時間核對。');
  expect(screen.getByRole('link', { name: '查看作業：待交報告' })).toBeTruthy();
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
  expect(screen.queryByRole('link', { name: '查看作業：待交報告' })).toBeNull();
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
  expect(screen.getByRole('link', { name: '查看作業：尚待核對報告' })).toBeTruthy();
  expect(screen.getByText('另有 1 份已繳交，未列入待辦。')).toBeTruthy();
  const summary = screen.getByText('已過截止', { selector: 'summary' });
  const earlier = summary.closest('details')!;
  expect(summary.textContent).toBe('已過截止 5');
  expect(earlier.hasAttribute('open')).toBe(false);
  const pendingGroup = screen.getByRole('heading', { name: '已確認待交 1' }).parentElement!;
  expect(within(pendingGroup).queryByRole('link', { name: '查看作業：先前未交作業 1' })).toBeNull();
  expect(within(pendingGroup).getAllByRole('link')).toHaveLength(1);
  fireEvent.click(summary);
  expect(earlier.hasAttribute('open')).toBe(true);
  expect(within(earlier).getByRole('link', { name: '查看作業：先前未交作業 1' })).toBeTruthy();
  expect(within(earlier).getByText(/開啟作業可查看補交條件/)).toBeTruthy();
  expect(within(earlier).queryByText('尚待核對報告')).toBeNull();
  fireEvent.click(within(earlier).getByRole('button', { name: '顯示其餘 1 份作業' }));
  expect(within(earlier).getByRole('link', { name: '查看作業：先前未交作業 5' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '查看作業：已交報告' })).toBeNull();
});

it.each([
  ['expired', -TRONCLASS_SNAPSHOT_MAX_AGE_MS],
  ['future-dated', TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS + 1],
] as const)('does not display a %s first read and permits an explicit fresh retry', async (_reason, offset) => {
  api.sync.mockResolvedValueOnce(snapshot({ fetchedAt: new Date(now + offset).toISOString() }));
  render(element());
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  await screen.findByText('本次課務時間無法核對或已過期，請重新讀取。');
  expect(screen.queryByRole('link', { name: '查看作業：待交報告' })).toBeNull();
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
  expect(screen.getByRole('link', { name: '查看作業：尚待核對報告' })).toBeTruthy();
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
  await screen.findByText(/連接的學校帳號已變更/);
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
  await screen.findByText(/這次僅讀到部分課程資料/);
  expect(screen.getByText(/不能據此判定校方作業都已完成/)).toBeTruthy();
  expect(screen.queryByText(/沒有作業|全部完成/)).toBeNull();
});

it('clears private rows and cancels a read when the known school binding expires', async () => {
  vi.useFakeTimers();
  // The server did not renew this binding: every status check reports the same deadline.
  const notRenewed = connection();
  api.status.mockImplementation(() => Promise.resolve(notRenewed));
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
  // The status check at the deadline confirms this binding was not renewed.
  await act(async () => { vi.advanceTimersByTime(60_000); });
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
  expect(screen.getByRole('link', { name: '查看作業：待交報告' })).toBeTruthy();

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
  expect(screen.queryByRole('link', { name: '查看作業：待交報告' })).toBeNull();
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
  expect(screen.getByRole('link', { name: '查看作業：待交報告' })).toBeTruthy();

  const scope = { kind: 'platform' as const, ...session, schoolId: 'pu' as const };
  const next = connection({ revision: 'c'.repeat(32), expiresAt: null });
  vi.mocked(Date.now).mockReturnValue(now + 1);
  expect(publishTronClassSnapshot(scope, next.revision!, snapshot({
    revision: next.revision!, fetchedAt: new Date(now + 1).toISOString(),
  }), 'all')).toBe(true);
  vi.mocked(Date.now).mockReturnValue(now + 60_000);
  act(() => vi.advanceTimersByTime(60_000));
  expect(screen.queryByRole('link', { name: '查看作業：待交報告' })).toBeNull();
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
  expect(screen.getAllByRole('link', { name: '查看作業：待交報告' })).toHaveLength(1);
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
  expect(screen.getByRole('link', { name: '查看作業：待交報告' })).toBeTruthy();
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

it('keeps showing coursework when the server renewed the binding at the local deadline', async () => {
  vi.useFakeTimers();
  render(element());
  await act(async () => {});
  fireEvent.click(screen.getByRole('button', { name: '讀取校方待辦' }));
  await act(async () => {});
  expect(screen.getByText('待交報告')).toBeTruthy();
  // connection() computes a new deadline on each status check, as a renewal does.
  await act(async () => { vi.advanceTimersByTime(60_000); });
  expect(api.status).toHaveBeenCalledTimes(3);
  expect(screen.getByText('待交報告')).toBeTruthy();
  expect(screen.queryByRole('link', { name: '重新連接玩課雲' })).toBeNull();
  expect(api.sync).toHaveBeenCalledTimes(1);
});

it('reads the school automatically on the home page once the binding is verified', async () => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  render(<TodaySchoolCoursework session={session} schoolId="pu" />);
  expect(await screen.findByRole('link', { name: '查看作業：待交報告' })).toBeTruthy();
  expect(api.status).toHaveBeenCalledTimes(1);
  expect(api.sync).toHaveBeenCalledTimes(1);
  expect(screen.getByRole('button', { name: '重新讀取校方待辦' })).toBeTruthy();
  expect(screen.queryByText(/按下後讀取/)).toBeNull();
});

it('keeps a manual retry after an automatic read fails, without reading again on focus', async () => {
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  api.sync.mockRejectedValueOnce(new TronClassRequestError('TRONCLASS_READ_TIMEOUT', 'TronClass 回應較慢'));
  render(<TodaySchoolCoursework session={session} schoolId="pu" />);
  await screen.findByText(/TronClass 回應較慢/);
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(api.sync).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: '讀取校方待辦' }));
  expect(await screen.findByRole('link', { name: '查看作業：待交報告' })).toBeTruthy();
  expect(api.sync).toHaveBeenCalledTimes(2);
});

describe('all-course announcements', () => {
  const day = 86_400_000;
  beforeEach(() => { vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible'); });

  it('shows the latest three notices from the last 14 days after coursework, linking to the course in the workspace', async () => {
    api.announcements.mockResolvedValue(digest({ announcements: [
      notice(1, new Date(now - 2 * day).toISOString()),
      notice(2, new Date(now - 20 * day).toISOString(), { title: '太舊的公告' }),
      notice(3, null, { title: '沒有日期的公告' }),
      notice(4, new Date(now - 1 * day).toISOString(), { courseId: 13, courseName: '網路概論', id: 'activity:13:4',
        href: 'https://tronclass.pu.edu.tw/course/13/content#/activity/4', source: 'activity' }),
      notice(5, new Date(now - 3 * day).toISOString()),
      notice(6, new Date(now - 4 * day).toISOString(), { title: '第四則近期公告' }),
      notice(7, new Date(now - 60_000).toISOString(), { title: '今天的公告' }),
    ] }));
    render(<TodaySchoolCoursework session={session} schoolId="pu" />);
    await screen.findByText('今天的公告');
    const region = screen.getByRole('region', { name: '玩課雲公告' });
    // Notices are read only after the coursework read finished, with the verified binding.
    expect(api.sync).toHaveBeenCalledTimes(1);
    expect(api.announcements).toHaveBeenCalledExactlyOnceWith(revision, expect.any(AbortSignal));
    expect(api.sync.mock.invocationCallOrder[0]).toBeLessThan(api.announcements.mock.invocationCallOrder[0]);
    const titles = within(region).getAllByRole('listitem').map(item => item.querySelector('span')?.textContent);
    expect(titles).toEqual(['今天的公告', '公告 4', '公告 1']);
    expect(within(region).queryByText('太舊的公告')).toBeNull();
    expect(within(region).queryByText('沒有日期的公告')).toBeNull();
    expect(within(region).queryByText('第四則近期公告')).toBeNull();
    const rows = within(region).getAllByRole('listitem').map(item => within(item).getByRole('link'));
    expect(rows.map(link => link.getAttribute('href'))).toEqual([
      '/tronclass?campus=pu&courseId=12&view=announcements', '/tronclass?campus=pu&courseId=13&view=announcements',
      '/tronclass?campus=pu&courseId=12&view=announcements',
    ]);
    expect(rows[1].textContent).toContain('網路概論');
    expect(rows[1].textContent).toContain('昨天');
    expect(within(region).getByRole('link', { name: '查看各課公告' }).getAttribute('href')).toBe('/tronclass?campus=pu');
    // Homework keeps its own section and deep links.
    expect(screen.getByRole('link', { name: '查看作業：待交報告' }).getAttribute('href'))
      .toBe('/tronclass?campus=pu&courseId=12&homeworkId=51');
  });

  it('reads at most once per binding and interval across views and remounts, in tab memory only', async () => {
    const persist = vi.spyOn(Storage.prototype, 'setItem');
    api.announcements.mockResolvedValue(digest({ announcements: [notice(1, new Date(now - day).toISOString())] }));
    const first = render(<><TodaySchoolCoursework session={session} schoolId="pu" />
      <TodaySchoolCoursework session={session} schoolId="pu" /></>);
    await waitFor(() => expect(screen.getAllByText('公告 1')).toHaveLength(2));
    expect(api.announcements).toHaveBeenCalledTimes(1);
    first.unmount();
    render(<TodaySchoolCoursework session={session} schoolId="pu" />);
    expect(await screen.findByText('公告 1')).toBeTruthy();
    expect(api.announcements).toHaveBeenCalledTimes(1);
    expect(readTronClassAnnouncements({ kind: 'platform', ...session, schoolId: 'pu' }, connection())?.announcements)
      .toHaveLength(1);
    expect(persist).not.toHaveBeenCalled();
    // After the interval a new mount reads again.
    vi.mocked(Date.now).mockReturnValue(now + TRONCLASS_ANNOUNCEMENT_INTERVAL_MS);
    cleanup();
    render(<TodaySchoolCoursework session={session} schoolId="pu" />);
    await waitFor(() => expect(api.announcements).toHaveBeenCalledTimes(2));
  });

  it('says so when nothing is recent and notes a partial read', async () => {
    api.announcements.mockResolvedValueOnce(digest());
    const view = render(<TodaySchoolCoursework session={session} schoolId="pu" />);
    expect(await screen.findByText('最近 14 天沒有新的課程公告。')).toBeTruthy();
    view.unmount();
    clearTronClassSnapshotContinuity();
    api.announcements.mockResolvedValueOnce(digest({ partial: true,
      errors: [{ courseId: null, area: 'announcements', message: '這次整理前 20 門進行中課程的公告；選擇個別課程可讀取該課完整公告。' }] }));
    render(<TodaySchoolCoursework session={session} schoolId="pu" />);
    expect(await screen.findByText('部分課程的公告尚未讀取完整，請到玩課雲各課程查看。')).toBeTruthy();
    expect(screen.queryByText('最近 14 天沒有新的課程公告。')).toBeNull();
  });

  it('keeps homework when the notice read fails and allows an explicit retry', async () => {
    api.announcements.mockRejectedValueOnce(new TronClassRequestError('TRONCLASS_SOURCE_UNAVAILABLE', '暫時無法讀取', 503));
    render(<TodaySchoolCoursework session={session} schoolId="pu" />);
    expect(await screen.findByText('玩課雲公告暫時無法讀取，作業清單不受影響。')).toBeTruthy();
    expect(screen.getByRole('link', { name: '查看作業：待交報告' })).toBeTruthy();
    expect(screen.getByRole('heading', { name: '已確認待交 1' })).toBeTruthy();
    // Focus rechecks the binding but does not reread notices within the interval.
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await screen.findByText('玩課雲公告暫時無法讀取，作業清單不受影響。');
    expect(api.announcements).toHaveBeenCalledTimes(1);
    api.announcements.mockResolvedValueOnce(digest({ announcements: [notice(1, new Date(now - day).toISOString())] }));
    fireEvent.click(screen.getByRole('button', { name: '重新讀取公告' }));
    expect(await screen.findByText('公告 1')).toBeTruthy();
    expect(api.announcements).toHaveBeenCalledTimes(2);
    expect(screen.getByRole('link', { name: '查看作業：待交報告' })).toBeTruthy();
  });

  it('rechecks the binding when the school rejects the session during the notice read', async () => {
    api.announcements.mockRejectedValueOnce(new TronClassRequestError('TRONCLASS_RECONNECT_REQUIRED', '校方登入已失效', 401));
    api.status.mockResolvedValueOnce(connection())
      .mockResolvedValue(connection({ connected: false, revision: null, account: null, studentKey: null }));
    render(<TodaySchoolCoursework session={session} schoolId="pu" />);
    expect(await screen.findByRole('link', { name: '重新連接玩課雲' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: '玩課雲公告' })).toBeNull();
    expect(screen.queryByText('待交報告')).toBeNull();
    expect(api.status).toHaveBeenCalledTimes(2);
  });

  it('shows nothing extra and never reads notices when not connected or on explicit-read pages', async () => {
    api.status.mockResolvedValue(connection({ connected: false, revision: null, account: null, studentKey: null }));
    const view = render(<TodaySchoolCoursework session={session} schoolId="pu" />);
    expect(await screen.findByRole('link', { name: '連接靜宜玩課雲' })).toBeTruthy();
    expect(screen.queryByRole('region', { name: '玩課雲公告' })).toBeNull();
    view.unmount();
    api.status.mockResolvedValue(connection());
    render(element());
    await read();
    expect(screen.queryByRole('region', { name: '玩課雲公告' })).toBeNull();
    expect(api.announcements).not.toHaveBeenCalled();
  });

  it('drops notices with the rest of the scope on logout', async () => {
    api.announcements.mockResolvedValue(digest({ announcements: [notice(1, new Date(now - day).toISOString())] }));
    render(<TodaySchoolCoursework session={session} schoolId="pu" />);
    expect(await screen.findByText('公告 1')).toBeTruthy();
    act(() => clearTronClassSnapshotContinuity());
    expect(screen.queryByText('公告 1')).toBeNull();
    expect(readTronClassAnnouncements({ kind: 'platform', ...session, schoolId: 'pu' }, connection())).toBeNull();
  });
});
