import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { schoolCourseHref } from '@/lib/schoolCourseRoutes';
import { tronClassActivityHref } from '@campus/shared/src/puLmsReadonly';
import { TronClassConnectProvider } from '@/components/TronClassConnectProvider';
import { PersonalCalendar } from './PersonalCalendar';
import { TodaySchoolCoursework } from '@/components/today/TodaySchoolCoursework';
import { createTronClassClient, TronClassRequestError } from '@/lib/tronClassIntegrationClient';
import type { TronClassConnection, TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import { clearTronClassSnapshotContinuity, publishTronClassSnapshot, readTronClassSnapshot } from '@/lib/tronClassSnapshotContinuity';
import { buildTronClassWorkHref } from '@/lib/tronClassWorkLanding';
import { loadNuniCalendarDeadlines, type CalendarCourseDeadline } from '@/lib/calendarCourseDeadlines';
import { personalImportsStorageKey } from '@/lib/personalImports';

const state = vi.hoisted(() => ({
  accountId: 'pa_calendar_one', context: 'a'.repeat(43), schoolId: 'pu',
  owner: 'platform:pa_calendar_one', loading: false, platform: true,
  firebase: false, loginRevision: undefined as string | undefined, refresh: vi.fn(), status: vi.fn(), sync: vi.fn(),
}));
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams({ campus: state.schoolId }),
}));
vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>{children}</a>
  ),
}));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: state.firebase ? { uid: 'firebase-one' } : null, loading: false, error: null }),
}));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => ({ loading: false, catalogStatus: 'ready', selectedSchoolId: state.schoolId }),
}));
vi.mock('@/features/nuni/Session', () => ({
  useOptionalNuniSession: () => ({
    session: state.platform ? { context: state.context, platformAccountId: state.accountId, courseworkRevision: state.loginRevision } : null,
    loading: state.loading, error: '', pendingLogout: false, refresh: state.refresh,
  }),
  browserRequest: vi.fn(),
}));
vi.mock('@/lib/usePersonalImports', async (original) => ({
  ...(await original<typeof import('@/lib/usePersonalImports')>()),
  usePersonalImportScope: () => {
    const scope = { owner: state.owner, schoolId: state.schoolId };
    return { scope, scopeKey: personalImportsStorageKey(scope), loading: state.loading, schoolName: '靜宜大學' };
  },
}));
vi.mock('@/lib/homeOverview', () => ({
  loadHomeData: vi.fn(async () => ({ tasks: [], courses: [], unreadCount: 0 })),
}));
vi.mock('@/lib/calendarCourseDeadlines', async (original) => ({
  ...(await original<typeof import('@/lib/calendarCourseDeadlines')>()),
  loadNuniCalendarDeadlines: vi.fn(async () => ({ items: [] as CalendarCourseDeadline[], status: 'ready' as const })),
}));
vi.mock('@/lib/tronClassIntegrationClient', async (original) => ({
  ...(await original<typeof import('@/lib/tronClassIntegrationClient')>()),
  createTronClassClient: vi.fn(() => ({ status: state.status, sync: state.sync })),
}));

const revision = 'b'.repeat(32);
const now = '2026-12-03T03:00:00.000Z';
const schoolScope = () => ({ kind: 'platform' as const, accountId: state.accountId, context: state.context, schoolId: 'pu' as const });
function connection(overrides: Partial<TronClassConnection> = {}): TronClassConnection {
  return { schoolId: 'pu', connected: true, revision, account: 'student-one', userName: '合成學生',
    expiresAt: new Date(Date.now() + 60_000).toISOString(), ...overrides };
}
function snapshot(overrides: Partial<TronClassSnapshot> = {}): TronClassSnapshot {
  return {
    revision, fetchedAt: now, partial: false, errors: [], announcements: [], materials: [],
    courses: [{ id: 12, name: '資料庫', code: 'DB', teachers: [], semester: '115-1', status: 'ongoing', courseRole: 'student', studentAuthorized: true, href: 'https://tronclass.pu.edu.tw/course/12/content' }],
    homework: [{ id: 51, courseId: 12, courseName: '資料庫', title: '校方報告',
      deadline: '2026-12-03T16:30:00.000Z', deadlineLabel: '', submitted: false,
      description: '', href: 'https://wrong.invalid/' }],
    ...overrides,
  };
}
async function readSchool() {
  fireEvent.click(await screen.findByRole('button', { name: '更新課務' }));
  return screen.findByRole('link', { name: '查看作業：校方報告' });
}
beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(now));
  clearTronClassSnapshotContinuity();
  localStorage.clear();
  Object.assign(state, { accountId: 'pa_calendar_one', context: 'a'.repeat(43), schoolId: 'pu',
    owner: 'platform:pa_calendar_one', loading: false, platform: true, firebase: false, loginRevision: undefined });
  state.status.mockReset().mockImplementation(async () => connection());
  state.sync.mockReset().mockImplementation(async () => snapshot());
  state.refresh.mockReset();
  vi.mocked(createTronClassClient).mockClear();
  vi.mocked(loadNuniCalendarDeadlines).mockReset().mockResolvedValue({ items: [], status: 'ready' });
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
  clearTronClassSnapshotContinuity();
});

it('displays homework dates automatically for an enabled, connected TronClass workspace', async () => {
  render(<TronClassConnectProvider enabled={true}><PersonalCalendar /></TronClassConnectProvider>);
  expect(await screen.findByRole('link', { name: '查看作業：校方報告' })).toBeTruthy();
  expect(state.sync).toHaveBeenCalledTimes(1);
});

it('shows the connect copy when an enabled workspace is not connected', async () => {
  state.status.mockResolvedValue(connection({
    connected: false, revision: null, account: null, userName: null, expiresAt: null,
  }));
  render(<TronClassConnectProvider enabled={true}><PersonalCalendar /></TronClassConnectProvider>);
  expect(await screen.findByRole('link', { name: '連接靜宜玩課雲' })).toBeTruthy();
  expect(screen.getByText('連接 TronClass 後，可在這裡查看校方作業。')).toBeTruthy();
  expect(screen.queryByText('尚未讀取玩課雲期限')).toBeNull();
  expect(screen.queryByText(/沒有作業或測驗截止/)).toBeNull();
  expect(state.sync).not.toHaveBeenCalled();
});

it('requires an explicit school read and never treats an unread school source as an empty calendar', async () => {
  const item = snapshot().homework[0];
  state.sync.mockResolvedValue(snapshot({ homework: [item,
    { ...item, id: 52, title: '已繳報告', submitted: true },
    { ...item, id: 53, title: '待確認報告', submitted: null },
    { ...item, id: 54, title: '沒有截止日的作業', deadline: null },
  ] }));
  render(<PersonalCalendar />);
  await screen.findByRole('button', { name: '更新課務' });
  expect(state.status).toHaveBeenCalledTimes(1);
  expect(state.sync).not.toHaveBeenCalled();
  expect(screen.queryByText(/沒有作業或測驗截止/)).toBeNull();
  const link = await readSchool();
  expect(link.getAttribute('href')).toBe(schoolCourseHref(12, { homeworkId: 51, revision }));
  expect(link.getAttribute('target')).toBeNull();
  expect(link.getAttribute('href')).not.toContain('tronclass.pu.edu.tw');
  expect(state.sync).toHaveBeenCalledWith(undefined, expect.any(AbortSignal), revision);
  expect(screen.getByText('尚未繳交')).toBeTruthy();
  expect(screen.getByText('已繳交')).toBeTruthy();
  expect(screen.getByText('繳交狀態待確認')).toBeTruthy();
  expect(screen.getByText(/另有 1 份作業的截止日期尚未確認/)).toBeTruthy();
  expect(screen.queryByText('沒有截止日的作業')).toBeNull();
  expect(screen.queryByRole('region', { name: '靜宜玩課雲期限' })).toBeNull();
  const classroom = new URL(screen.getByRole('link', { name: '查看課堂' }).getAttribute('href')!, 'https://nuni.test');
  expect(classroom.pathname).toBe('/classroom');
  expect(classroom.searchParams.get('campus')).toBe('pu');
  expect(within(screen.getByTestId('calendar-due-list')).getAllByText('2026-12-04 00:30（台灣時間）')).toHaveLength(3);
});

it('automatically shows coursework from school login and refreshes both sources through one calendar action', async () => {
  state.loginRevision = revision;
  render(<PersonalCalendar />);
  await screen.findByRole('link', { name: '查看作業：校方報告' });
  expect(state.sync).toHaveBeenCalledTimes(1);
  expect(loadNuniCalendarDeadlines).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('region', { name: '學校課務狀態' })).toBeNull();
  expect(screen.queryByRole('heading', { name: '靜宜玩課雲' })).toBeNull();
  expect(screen.queryByRole('link', { name: '前往玩課雲課程' })).toBeNull();
  expect(screen.getAllByRole('button', { name: '更新課務' })).toHaveLength(1);
  fireEvent.click(screen.getByRole('button', { name: '更新課務' }));
  await waitFor(() => expect(state.sync).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(loadNuniCalendarDeadlines).toHaveBeenCalledTimes(2));
  await screen.findByRole('link', { name: '查看作業：校方報告' });
});

it('keeps course-role uncertainty visible without inventing personal deadlines or an empty calendar', async () => {
  const data = snapshot();
  data.courses[0].courseRole = 'unknown';
  data.courses[0].studentAuthorized = undefined;
  state.sync.mockResolvedValue(data);
  render(<PersonalCalendar />);
  fireEvent.click(await screen.findByRole('button', { name: '更新課務' }));
  await screen.findByText('1 門課的修課或授課身分尚未確認。');
  expect(screen.queryByTestId('calendar-due-list')).toBeNull();
  expect(screen.queryByText(/沒有作業或測驗截止/)).toBeNull();
  expect(screen.queryByText(/截止日期尚未確認/)).toBeNull();
});

it('returns to the same calendar after renewing an expired school login', async () => {
  state.status.mockResolvedValue(connection({ connected: false }));
  render(<PersonalCalendar />);
  const login = await screen.findByRole('link', { name: '登入 TronClass' });
  expect(login.getAttribute('href')).toBe('/auth/platform/campus?returnUrl=%2Fcalendar%3Fcampus%3Dpu');
  expect(screen.queryByText(/沒有作業或測驗截止/)).toBeNull();
});

it('restores the same homework read on home after checking the calendar binding without another sync', async () => {
  const home = render(<TodaySchoolCoursework session={{ accountId: state.accountId, context: state.context }} schoolId="pu" />);
  fireEvent.click(await screen.findByRole('button', { name: '讀取校方待辦' }));
  const homeLink = await screen.findByRole('link', { name: '處理作業：校方報告' });
  expect(homeLink.getAttribute('href')).toBe(buildTronClassWorkHref({ courseId: 12, homeworkId: 51, revision }));
  expect(screen.queryByRole('link', { name: '查看原作業：校方報告（另開分頁）' })).toBeNull();
  await screen.findByRole('link', { name: '在 TronClass 查看原作業：校方報告（另開分頁）' });
  home.unmount();
  render(<PersonalCalendar />);
  await screen.findByRole('link', { name: '查看作業：校方報告' });
  const calendarLink = await screen.findByRole('link', { name: '查看原作業：校方報告（另開分頁）' });
  expect(calendarLink.getAttribute('href')).toBe(tronClassActivityHref(12, 51));
  expect(state.status).toHaveBeenCalledTimes(3);
  expect(state.sync).toHaveBeenCalledTimes(1);
  expect(screen.queryByText('顯示上次讀取的課務，可重新讀取以更新。')).toBeNull();
  expect(screen.queryByRole('region', { name: '學校課務狀態' })).toBeNull();
});

it('filters school deadlines with the selected month and day while keeping matching nuni work separate', async () => {
  const nuniItem: CalendarCourseDeadline = { id: 'cw_1:a', title: '校方報告', courseName: '資料庫',
    courseId: 'cw_1', kind: 'assignment', source: 'nuni', sourceLabel: 'nuni 課程',
    dueDate: '2026-12-04', dueTime: '00:30', href: '/classroom/course/cw_1?view=assignments#assignment-a' };
  vi.mocked(loadNuniCalendarDeadlines).mockResolvedValue({ items: [nuniItem], status: 'ready' });
  render(<PersonalCalendar />);
  await readSchool();
  expect(within(screen.getByTestId('calendar-due-list')).getAllByRole('listitem')).toHaveLength(2);
  fireEvent.click(screen.getByRole('button', { name: '2026-12-03' }));
  expect(screen.queryByRole('link', { name: '查看作業：校方報告' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '2026-12-04' }));
  expect(screen.getByRole('link', { name: '查看作業：校方報告' })).toBeTruthy();
  expect(screen.getByRole('link', { name: '查看作業' }).getAttribute('href')).toBe(nuniItem.href);
  fireEvent.click(screen.getByRole('button', { name: '下一月' }));
  expect(screen.queryByTestId('calendar-due-list')).toBeNull();
});

it('does not claim all deadlines are absent when the school snapshot is partial', async () => {
  state.sync.mockResolvedValue(snapshot({ homework: [], partial: true,
    errors: [{ courseId: 12, area: 'homework', message: '部分作業暫時無法讀取。' }] }));
  render(<PersonalCalendar />);
  fireEvent.click(await screen.findByRole('button', { name: '更新課務' }));
  await screen.findByText(/部分作業暫時無法讀取/);
  expect(screen.queryByText(/部分學校課務尚未取得/)).toBeNull();
  expect(screen.queryByText(/沒有作業或測驗截止/)).toBeNull();
  expect(screen.getByRole('button', { name: '更新課務' })).toBeTruthy();
});

it('lists current-term homework misses in a collapsible course-name list', async () => {
  state.sync.mockResolvedValue(snapshot({
    homework: [],
    partial: true,
    errors: [
      { courseId: 12, area: 'homework', message: '資料庫的作業暫時讀不到。', kind: 'transient', courseName: '資料庫', courseScope: 'current' },
      { courseId: 13, area: 'homework', message: '統計學(一)的作業暫時讀不到。', kind: 'transient', courseName: '統計學(一)', courseScope: 'current' },
    ],
  }));
  render(<PersonalCalendar />);
  fireEvent.click(await screen.findByRole('button', { name: '更新課務' }));
  await screen.findByText(/有 2 門課的作業暫時讀不到/);
  fireEvent.click(screen.getByText('查看哪幾門'));
  expect(screen.getByText('資料庫')).toBeTruthy();
  expect(screen.getByText('統計學(一)')).toBeTruthy();
});

it.each([null, 'invalid'])('does not claim an empty month or day when every school deadline is unconfirmed (%s)', async (deadline) => {
  state.sync.mockResolvedValue(snapshot({ homework: [{ ...snapshot().homework[0], deadline }] }));
  render(<PersonalCalendar />);
  fireEvent.click(await screen.findByRole('button', { name: '更新課務' }));
  await screen.findByRole('button', { name: '更新課務' });
  expect(screen.getByText(/另有 1 份作業的截止日期尚未確認/)).toBeTruthy();
  expect(screen.queryByText(/這段期間沒有作業或測驗截止/)).toBeNull();
  expect(screen.queryByTestId('calendar-due-list')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '2026-12-04' }));
  expect(screen.getByText(/另有 1 份作業的截止日期尚未確認/)).toBeTruthy();
  expect(screen.queryByText(/這天沒有作業或測驗截止/)).toBeNull();
});

it('retires an expired shared snapshot before showing calendar deadlines', async () => {
  expect(publishTronClassSnapshot(schoolScope(), revision, snapshot(), 'all')).toBe(true);
  vi.setSystemTime(new Date(Date.parse(now) + 5 * 60_000));
  render(<PersonalCalendar />);
  await screen.findByRole('button', { name: '更新課務' });
  expect(screen.queryByText('校方報告')).toBeNull();
  expect(screen.queryByText(/沒有作業或測驗截止/)).toBeNull();
  expect(state.sync).not.toHaveBeenCalled();
});

it.each(['account', 'context', 'school', 'pause'])(
  'aborts a pending school read and hides a late response after %s changes', async (boundary) => {
    let finish!: (value: TronClassSnapshot) => void;
    state.sync.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
    const view = render(<PersonalCalendar />);
    fireEvent.click(await screen.findByRole('button', { name: '更新課務' }));
    await waitFor(() => expect(state.sync).toHaveBeenCalledTimes(1));
    const signal = state.sync.mock.calls[0][1] as AbortSignal;
    if (boundary === 'account') { state.accountId = 'pa_calendar_two'; state.owner = 'platform:pa_calendar_two'; }
    else if (boundary === 'context') state.context = 'c'.repeat(43);
    else if (boundary === 'school') state.schoolId = 'ntu';
    else state.loading = true;
    view.rerender(<PersonalCalendar />);
    expect(signal.aborted).toBe(true);
    await act(async () => finish(snapshot()));
    expect(screen.queryByText('校方報告')).toBeNull();
    expect(screen.queryByRole('link', { name: '查看作業：校方報告' })).toBeNull();
  },
);

it('keeps the focused personal draft while a school read completes and the source is rechecked', async () => {
  let finish!: (value: TronClassSnapshot) => void;
  state.sync.mockImplementation(() => new Promise((resolve) => { finish = resolve; }));
  render(<PersonalCalendar />);
  fireEvent.click(await screen.findByRole('button', { name: '更新課務' }));
  await waitFor(() => expect(state.sync).toHaveBeenCalledTimes(1));
  fireEvent.click(screen.getByRole('button', { name: '新增行程' }));
  const title = screen.getByLabelText('標題');
  fireEvent.change(title, { target: { value: '尚未儲存的約定' } });
  title.focus();
  await act(async () => finish(snapshot()));
  expect(screen.getByLabelText('標題')).toBe(title);
  expect(document.activeElement).toBe(title);
  expect((title as HTMLInputElement).value).toBe('尚未儲存的約定');
  fireEvent.focus(window);
  await screen.findByRole('link', { name: '查看作業：校方報告' });
  expect(document.activeElement).toBe(title);
  expect((title as HTMLInputElement).value).toBe('尚未儲存的約定');
});

it('keeps school rows on a single feed 403 without removing independently loaded nuni rows', async () => {
  vi.mocked(loadNuniCalendarDeadlines).mockResolvedValue({ items: [{ id: 'cw_1:a', title: '平台報告',
    courseName: '專題', courseId: 'cw_1', kind: 'assignment', source: 'nuni', sourceLabel: 'nuni 課程',
    dueDate: '2026-12-05', href: '/classroom/course/cw_1?view=assignments#assignment-a' }], status: 'ready' });
  render(<PersonalCalendar />);
  await readSchool();
  state.sync.mockRejectedValueOnce(new TronClassRequestError('FORBIDDEN', '無法讀取校方資料。', 403));
  fireEvent.click(screen.getByRole('button', { name: '更新課務' }));
  await screen.findByText(/無法讀取校方資料/);
  expect(screen.getByText('校方報告')).toBeTruthy();
  expect(screen.getByText('平台報告')).toBeTruthy();
  expect(readTronClassSnapshot(schoolScope(), connection())).not.toBeNull();
});

it('does not mix a remembered binding with a newly connected school account', async () => {
  publishTronClassSnapshot(schoolScope(), revision, snapshot(), 'all');
  state.status.mockResolvedValue(connection({ revision: 'c'.repeat(32), account: 'student-two' }));
  render(<PersonalCalendar />);
  await screen.findByRole('button', { name: '更新課務' });
  expect(screen.queryByText('校方報告')).toBeNull();
  expect(state.sync).not.toHaveBeenCalled();
});

it('does not use a Firebase identity as a substitute for the platform school source', async () => {
  state.platform = false;
  state.firebase = true;
  state.owner = 'school:firebase-one';
  render(<PersonalCalendar />);
  await screen.findByRole('link', { name: '登入 TronClass' });
  expect(state.status).not.toHaveBeenCalled();
  expect(state.sync).not.toHaveBeenCalled();
});

it('waits for the personal owner scope to match the current platform account', async () => {
  state.owner = 'platform:previous-account';
  render(<PersonalCalendar />);
  await screen.findByRole('button', { name: '新增行程' });
  expect(state.status).not.toHaveBeenCalled();
  expect(screen.queryByRole('region', { name: '學校課務狀態' })).toBeNull();
});
