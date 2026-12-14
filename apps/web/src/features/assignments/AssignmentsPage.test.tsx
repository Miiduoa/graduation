import type { ReactNode } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { NuniStudyAgenda, NuniStudyTask } from '@campus/shared/src/nuniStudyAgenda';
import type { TronClassConnection, TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import { clearTronClassSnapshotContinuity, TRONCLASS_SNAPSHOT_MAX_AGE_MS } from '@/lib/tronClassSnapshotContinuity';
import { buildTronClassWorkHref } from '@/lib/tronClassWorkLanding';
import { AssignmentsPage } from './AssignmentsPage';

const NOW = Date.parse('2026-12-14T10:00:00+08:00');
const state = vi.hoisted(() => ({
  session: { context: 'ctx', platformAccountId: 'pa_1' } as null | { context: string; platformAccountId: string; courseworkRevision?: string },
  loading: false,
  error: '',
  pendingLogout: false,
  load: vi.fn(),
  tronClass: false,
  schoolId: 'pu',
  schoolLoading: false,
  catalogStatus: 'ready' as 'loading' | 'ready' | 'error',
  status: vi.fn(),
  sync: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('@campus/shared/src/nuniStudyAgenda', async (original) => ({
  ...(await original<typeof import('@campus/shared/src/nuniStudyAgenda')>()),
  loadNuniStudyAgenda: (...args: unknown[]) => state.load(...args),
}));
vi.mock('@/features/nuni/Session', () => ({
  useNuniSession: () => ({ ...state }),
}));
vi.mock('@/features/nuni/CourseUI', () => ({ useClasses: () => ({}) }));
vi.mock('@/lib/useMaterialClientState', () => ({ useClientNow: () => NOW }));
vi.mock('@/components/TronClassConnectProvider', () => ({ useTronClassConnectEnabled: () => state.tronClass }));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => ({ selectedSchoolId: state.schoolId, loading: state.schoolLoading,
    catalogStatus: state.catalogStatus, requestedUnavailable: false }),
}));
vi.mock('@/lib/tronClassIntegrationClient', async (original) => ({
  ...(await original<typeof import('@/lib/tronClassIntegrationClient')>()),
  createTronClassClient: () => ({ status: state.status, sync: state.sync }),
}));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ title, children }: { title: string; children: ReactNode }) => (
    <main>
      <h1>{title}</h1>
      {children}
    </main>
  ),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, prefetch, ...props }: { href: string; children: ReactNode; prefetch?: boolean }) => {
    void prefetch;
    return <a href={href} {...props}>{children}</a>;
  },
}));

function task(patch: Partial<NuniStudyTask>): NuniStudyTask {
  return {
    id: 'a1',
    kind: 'assignment',
    courseId: 'c1',
    courseTitle: '資料庫系統',
    title: '正規化練習',
    dueAt: '2026-12-14T23:59:00+08:00',
    state: 'open',
    submittedAt: null,
    feedback: null,
    reviewedAt: null,
    ...patch,
  };
}

function agenda(tasks: NuniStudyTask[], patch: Partial<NuniStudyAgenda> = {}): NuniStudyAgenda {
  return { tasks, workspaces: [], studiedCourseCount: 1, failedCourseIds: [], limitedCourseIds: [], ...patch };
}

const revision = 'b'.repeat(32);
function connection(patch: Partial<TronClassConnection> = {}): TronClassConnection {
  return { schoolId: 'pu', connected: true, revision, account: 'school-student', userName: '合成學生',
    expiresAt: new Date(NOW + 60_000).toISOString(), ...patch };
}
function schoolSnapshot(patch: Partial<TronClassSnapshot> = {}): TronClassSnapshot {
  return {
    revision, fetchedAt: new Date(NOW).toISOString(), partial: false, errors: [], announcements: [], materials: [],
    courses: [{ id: 12, name: '學校資料庫', code: 'DB', teachers: [], semester: '115-1', status: 'ongoing',
      courseRole: 'student', studentAuthorized: true, href: 'https://tronclass.pu.edu.tw/course/12/content' }],
    homework: [{ id: 51, courseId: 12, courseName: '學校資料庫', title: '校方報告',
      deadline: '2026-12-14T23:59:00+08:00', deadlineLabel: '', submitted: false,
      description: '', href: 'https://wrong.invalid/' }],
    ...patch,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  clearTronClassSnapshotContinuity();
  localStorage.clear();
  state.session = { context: 'ctx', platformAccountId: 'pa_1' };
  state.loading = false;
  state.error = '';
  state.pendingLogout = false;
  state.tronClass = false;
  state.schoolId = 'pu';
  state.schoolLoading = false;
  state.catalogStatus = 'ready';
  state.status.mockReset().mockResolvedValue(connection());
  state.sync.mockReset().mockResolvedValue(schoolSnapshot());
  state.refresh.mockReset();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});
afterEach(() => {
  cleanup();
  clearTronClassSnapshotContinuity();
  vi.useRealTimers();
  state.load.mockReset();
});

it('lists 待完成 by deadline and opens a desktop detail with the real course link', async () => {
  state.load.mockResolvedValue(
    agenda([
      task({}),
      task({ id: 'a2', title: '介面原型', dueAt: '2026-12-22T09:00:00+08:00' }),
      task({ id: 'a3', title: '已交報告', submittedAt: '2026-12-13T10:00:00+08:00' }),
      task({ id: 'q1', kind: 'quiz', title: '小考' }),
    ]),
  );
  render(<AssignmentsPage />);
  expect(await screen.findByRole('heading', { name: '今天' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: '下週' })).toBeTruthy();
  expect(screen.getByText('資料庫系統・23:59 截止')).toBeTruthy();
  expect(screen.queryByText('已交報告')).toBeNull();
  expect(screen.queryByText('小考')).toBeNull();
  expect(screen.queryByText(/參考期限|為準|不代表/)).toBeNull();
  expect(screen.getByRole('link', { name: '安排讀書時間' }).getAttribute('href')).toContain('/ai-assistant?q=');

  fireEvent.click(screen.getByRole('button', { name: /正規化練習/ }));
  expect(screen.getByRole('heading', { name: '正規化練習', level: 2 })).toBeTruthy();
  expect(screen.getByRole('link', { name: '開啟作業' }).getAttribute('href')).toContain('/classroom/course/c1');

  fireEvent.click(screen.getByRole('tab', { name: '已繳交' }));
  expect(screen.getByText('已交報告')).toBeTruthy();
  expect(screen.queryByRole('heading', { name: '正規化練習' })).toBeNull();
});

it('searches with a count and filters by status', async () => {
  state.load.mockResolvedValue(
    agenda([task({}), task({ id: 'a2', title: '介面原型', courseTitle: '人機互動' })]),
  );
  render(<AssignmentsPage />);
  await screen.findByText('正規化練習');
  fireEvent.change(screen.getByLabelText('搜尋作業'), { target: { value: '人機' } });
  expect(screen.getByRole('status').textContent).toBe('找到 1 項');
  expect(screen.queryByText('正規化練習')).toBeNull();
  fireEvent.change(screen.getByLabelText('搜尋作業'), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: '篩選' }));
  fireEvent.click(screen.getByRole('button', { name: '已繳交' }));
  fireEvent.click(screen.getByRole('button', { name: '套用' }));
  expect(screen.getByText('沒有符合條件的作業')).toBeTruthy();
});

it('keeps signed-out, failed, partial and empty states distinct', async () => {
  state.session = null;
  const { unmount } = render(<AssignmentsPage />);
  expect(screen.getByText('登入後查看作業')).toBeTruthy();
  expect(screen.getByRole('link', { name: '登入' }).getAttribute('href')).toBe('/login?returnUrl=%2Fassignments');
  expect(state.load).not.toHaveBeenCalled();
  unmount();

  state.session = { context: 'ctx', platformAccountId: 'pa_1' };
  state.load.mockRejectedValueOnce(new Error('offline'));
  const failed = render(<AssignmentsPage />);
  expect(await screen.findByText('無法讀取作業')).toBeTruthy();
  expect(screen.queryByText('目前沒有待完成的作業')).toBeNull();
  state.load.mockResolvedValueOnce(agenda([task({})], { failedCourseIds: ['c2'], studiedCourseCount: 2 }));
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' }));
  expect(await screen.findByText('部分課程未讀取')).toBeTruthy();
  expect(screen.getByText('正規化練習')).toBeTruthy();
  failed.unmount();

  state.load.mockResolvedValue(agenda([]));
  render(<AssignmentsPage />);
  await waitFor(() => expect(screen.getByText('目前沒有待完成的作業')).toBeTruthy());
  expect(screen.queryByRole('link', { name: '安排讀書時間' })).toBeNull();
  expect(screen.queryByRole('link', { name: /靜宜玩課雲作業/ })).toBeNull();
});

it('shows school assignments without a platform classroom and opens the exact verified assignment', async () => {
  state.tronClass = true;
  state.load.mockResolvedValue(agenda([], { studiedCourseCount: 0 }));
  const homework = schoolSnapshot().homework[0];
  state.sync.mockResolvedValue(schoolSnapshot({ homework: [homework,
    { ...homework, id: 52, title: '已繳校方作業', submitted: true },
    { ...homework, id: 53, title: '待確認校方作業', submitted: null, deadline: null },
  ] }));
  render(<AssignmentsPage />);
  fireEvent.click(await screen.findByRole('button', { name: /校方報告/ }));
  expect(screen.queryByText('還沒有加入課程')).toBeNull();
  expect(screen.getByRole('link', { name: '開啟作業' }).getAttribute('href')).toBe(
    buildTronClassWorkHref({ courseId: 12, homeworkId: 51, revision }),
  );
  expect(state.sync).toHaveBeenCalledWith(undefined, expect.any(AbortSignal), revision);
  expect(screen.getByRole('button', { name: /待確認校方作業.*截止時間待確認.*待確認/ })).toBeTruthy();
  expect(screen.queryByText('已繳校方作業')).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '已繳交' }));
  fireEvent.click(screen.getByRole('button', { name: /已繳校方作業/ }));
  expect(screen.getByRole('link', { name: '查看已繳內容' }).getAttribute('href')).toBe(
    buildTronClassWorkHref({ courseId: 12, homeworkId: 52, revision }),
  );
});

it('keeps readable school work visible when the platform course read fails', async () => {
  state.tronClass = true;
  state.load.mockRejectedValue(new Error('classroom offline'));
  render(<AssignmentsPage />);
  expect(await screen.findByRole('button', { name: /校方報告/ })).toBeTruthy();
  expect(screen.getByText('無法讀取作業')).toBeTruthy();
  expect(screen.queryByText('目前沒有待完成的作業')).toBeNull();
});

it('keeps platform work visible and retries only the failed school source', async () => {
  state.tronClass = true;
  state.load.mockResolvedValue(agenda([task({})]));
  state.status.mockRejectedValueOnce(new Error('school offline'));
  render(<AssignmentsPage />);
  expect(await screen.findByRole('button', { name: /正規化練習/ })).toBeTruthy();
  fireEvent.click(await screen.findByRole('button', { name: '重新讀取校方作業' }));
  expect(await screen.findByRole('button', { name: /校方報告/ })).toBeTruthy();
  expect(state.load).toHaveBeenCalledTimes(1);
});

it('does not report no work while checking school data or before a Google account connects school', async () => {
  state.tronClass = true;
  state.load.mockResolvedValue(agenda([], { studiedCourseCount: 0 }));
  const pending = deferred<TronClassConnection>();
  state.status.mockReturnValue(pending.promise);
  render(<AssignmentsPage />);
  await screen.findByText('正在讀取校方作業');
  expect(screen.queryByText('目前沒有待完成的作業')).toBeNull();
  await act(async () => pending.resolve(connection({ connected: false, revision: null })));
  expect(await screen.findByRole('link', { name: '連接靜宜玩課雲' })).toBeTruthy();
  expect(screen.queryByText('還沒有加入課程')).toBeNull();
  expect(screen.queryByText('目前沒有待完成的作業')).toBeNull();
  expect(state.sync).not.toHaveBeenCalled();
});

it.each(['teacher', 'unknown', 'unconfirmed-student'] as const)(
  'does not turn %s course work into this student\'s assignments',
  async (role) => {
    state.tronClass = true;
    state.load.mockResolvedValue(agenda([], { studiedCourseCount: 0 }));
    const data = schoolSnapshot();
    data.courses[0].courseRole = role === 'unconfirmed-student' ? 'student' : role;
    delete data.courses[0].studentAuthorized;
    state.sync.mockResolvedValue(data);
    render(<AssignmentsPage />);
    await waitFor(() => expect(state.sync).toHaveBeenCalled());
    if (role === 'teacher') await screen.findByText('目前沒有待完成的作業');
    else await screen.findByText('部分校方資料尚未確認');
    expect(screen.queryByRole('button', { name: /校方報告/ })).toBeNull();
    if (role !== 'teacher') expect(screen.queryByText('目前沒有待完成的作業')).toBeNull();
  },
);

it('keeps partial, expired and fully empty school reads distinct', async () => {
  state.tronClass = true;
  state.load.mockResolvedValue(agenda([], { studiedCourseCount: 0 }));
  state.sync.mockResolvedValueOnce(schoolSnapshot({ homework: [], partial: true,
    errors: [{ area: 'homework', courseId: 12, message: '課程讀取失敗' }] }));
  render(<AssignmentsPage />);
  await screen.findByText('部分校方資料尚未確認');
  expect(screen.queryByText('目前沒有待完成的作業')).toBeNull();
  state.sync.mockResolvedValueOnce(schoolSnapshot({ fetchedAt: new Date(NOW - TRONCLASS_SNAPSHOT_MAX_AGE_MS).toISOString() }));
  fireEvent.click(screen.getByRole('button', { name: '重新讀取校方作業' }));
  await waitFor(() => expect(state.sync).toHaveBeenCalledTimes(2));
  await screen.findByText('部分校方資料尚未確認');
  expect(screen.queryByRole('button', { name: /校方報告/ })).toBeNull();
  vi.setSystemTime(NOW + 1000);
  state.sync.mockResolvedValueOnce(schoolSnapshot({ homework: [], fetchedAt: new Date(NOW + 1000).toISOString() }));
  fireEvent.click(screen.getByRole('button', { name: '重新讀取校方作業' }));
  await screen.findByText('目前沒有待完成的作業');
});

it('drops an old account\'s late platform and school reads after an account change', async () => {
  state.tronClass = true;
  const oldPlatform = deferred<NuniStudyAgenda>();
  const oldSchool = deferred<TronClassSnapshot>();
  state.load.mockReturnValueOnce(oldPlatform.promise);
  state.sync.mockReturnValueOnce(oldSchool.promise);
  const page = render(<AssignmentsPage />);
  await waitFor(() => expect(state.sync).toHaveBeenCalledTimes(1));
  state.session = { platformAccountId: 'pa_2', context: 'second-context' };
  state.load.mockResolvedValue(agenda([task({ title: '另一帳號的平台作業' })]));
  state.sync.mockResolvedValue(schoolSnapshot({ homework: [{ ...schoolSnapshot().homework[0], title: '另一帳號的校方作業' }] }));
  page.rerender(<AssignmentsPage />);
  await screen.findByRole('button', { name: /另一帳號的校方作業/ });
  await act(async () => {
    oldPlatform.resolve(agenda([task({ title: '舊帳號的作業' })]));
    oldSchool.resolve(schoolSnapshot());
  });
  expect(screen.queryByText('舊帳號的作業')).toBeNull();
  expect(screen.queryByRole('button', { name: /校方報告/ })).toBeNull();
  expect(screen.getByRole('button', { name: /另一帳號的平台作業/ })).toBeTruthy();
});

it('retires school rows and the selected detail on a campus switch or logout', async () => {
  state.tronClass = true;
  state.load.mockResolvedValue(agenda([task({})]));
  const page = render(<AssignmentsPage />);
  fireEvent.click(await screen.findByRole('button', { name: /校方報告/ }));
  state.schoolId = 'thu';
  page.rerender(<AssignmentsPage />);
  expect(screen.queryByText('校方報告')).toBeNull();
  expect(screen.queryByRole('link', { name: '開啟作業' })).toBeNull();
  await screen.findByRole('button', { name: /正規化練習/ });
  expect(state.sync).toHaveBeenCalledTimes(1);
  state.pendingLogout = true;
  page.rerender(<AssignmentsPage />);
  expect(screen.queryByText('正規化練習')).toBeNull();
  expect(screen.getByText('正在確認登入')).toBeTruthy();
});

it('does not mistake an unavailable campus directory for an empty school workload', async () => {
  state.tronClass = true;
  state.schoolId = '';
  state.catalogStatus = 'error';
  state.load.mockResolvedValue(agenda([], { studiedCourseCount: 0 }));
  render(<AssignmentsPage />);
  await screen.findByText('校園資料尚未確認');
  expect(screen.queryByText('目前沒有待完成的作業')).toBeNull();
  expect(state.status).not.toHaveBeenCalled();
});

it('does not label a closed, unsubmitted assignment as submitted content', async () => {
  state.load.mockResolvedValue(agenda([task({ title: '錯過繳交的作業', state: 'closed', dueAt: '2026-12-01T23:59:00+08:00' })]));
  render(<AssignmentsPage />);
  await screen.findByText('目前沒有待完成的作業');
  fireEvent.click(screen.getByRole('button', { name: '篩選' }));
  fireEvent.click(screen.getByRole('button', { name: '已過期' }));
  fireEvent.click(screen.getByRole('button', { name: '套用' }));
  fireEvent.click(screen.getByRole('button', { name: /錯過繳交的作業/ }));
  expect(screen.getByRole('link', { name: '開啟作業' })).toBeTruthy();
  expect(screen.queryByRole('link', { name: '查看已繳內容' })).toBeNull();
});
