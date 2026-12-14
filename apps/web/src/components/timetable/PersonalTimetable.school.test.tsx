import { clearTronClassTimetableSnapshots } from '@/lib/tronClassTimetableSnapshot';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanCourse, cleanMeta } from '@campus/shared';
import type { TronClassCourseIndex } from '@/lib/tronClassIntegrationTypes';
import { clearTronClassSnapshotContinuity } from '@/lib/tronClassSnapshotContinuity';
import { PersonalTimetable } from './PersonalTimetable';

const state = vi.hoisted(() => ({
  session: { platformAccountId: 'pa_alice', context: 'a'.repeat(43), courseworkRevision: 'a'.repeat(32) } as
    { platformAccountId: string; context: string; courseworkRevision?: string } | null,
  uid: 'school_alice', schoolId: 'pu', loading: false,
  load: vi.fn(), save: vi.fn(), status: vi.fn(), courses: vi.fn(), sync: vi.fn(),
}));
vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }), useSearchParams: () => new URLSearchParams() }));
vi.mock('@/components/AuthGuard', () => ({
  useAuth: () => ({ user: { uid: state.uid }, loading: false }),
  useOptionalAuth: () => null,
}));
vi.mock('@/components/TronClassConnectProvider', () => ({ useTronClassConnectEnabled: () => true }));
vi.mock('@/features/nuni/Session', async original => ({
  ...(await original<typeof import('@/features/nuni/Session')>()),
  useOptionalNuniSession: () => ({ session: state.session, loading: state.loading, pendingLogout: false, error: '', refresh: vi.fn() }),
}));
vi.mock('@/lib/usePersonalImports', () => ({
  usePersonalImportScope: () => ({ scope: { owner: `platform:${state.session?.platformAccountId}`, schoolId: state.schoolId },
    scopeKey: `${state.session?.platformAccountId}:${state.schoolId}`, loading: false, schoolName: '靜宜大學' }),
  usePersonalImports: () => ({ records: [], error: '', loading: false }),
}));
vi.mock('@/lib/useAcademicRecords', () => ({ useAcademicRecords: () => ({ state: null }) }));
vi.mock('@/lib/timetable/friends', () => ({ listAcceptedFriends: async () => [] }));
vi.mock('@/lib/timetable/store', () => ({
  loadPersonalTimetable: state.load, savePersonalTimetable: state.save,
  listMyMeetups: async () => [], loadFriendTimetable: vi.fn(), createMeetup: vi.fn(), respondMeetup: vi.fn(), createServerShare: vi.fn(),
  TimetableCloudSaveError: class extends Error {},
  TIMETABLE_DEVICE_ONLY_STORED_COPY: '已儲存', TIMETABLE_DEVICE_ONLY_SUBMIT_COPY: '儲存',
}));
vi.mock('@/lib/tronClassIntegrationClient', async original => ({
  ...(await original<typeof import('@/lib/tronClassIntegrationClient')>()),
  createTronClassClient: () => ({ status: state.status, courses: state.courses, sync: state.sync }),
}));

const now = Date.parse('2026-12-14T00:00:00Z');
const revision = 'a'.repeat(32);
function index(title = '校方資料庫', schedule = '週一 第3-4節（主顧 301）', binding = revision): TronClassCourseIndex {
  return { kind: 'course-index', revision: binding, fetchedAt: new Date(now).toISOString(), errors: [], partial: false,
    courses: [{ id: 12, name: title, code: 'DB', teachers: ['測試老師'], semester: '115-1', status: 'ongoing',
      courseRole: 'student', studentAuthorized: true, schedule,
      href: 'https://tronclass.pu.edu.tw/course/12/content' }] };
}
function manual() {
  return { schoolId: state.schoolId, courses: [cleanCourse({ id: 'own', name: '自己新增的課', day: 2, start: 1, end: 2 })],
    meta: cleanMeta(), shareWithFriends: false, updatedAt: new Date(now).toISOString() };
}

beforeEach(() => {
  clearTronClassTimetableSnapshots();
  clearTronClassSnapshotContinuity();
  vi.useFakeTimers({ now, toFake: ['Date'] });
  vi.clearAllMocks();
  state.session = { platformAccountId: 'pa_alice', context: 'a'.repeat(43), courseworkRevision: revision };
  state.uid = 'school_alice'; state.schoolId = 'pu'; state.loading = false;
  state.load.mockReset().mockImplementation(async () => manual());
  state.save.mockReset().mockResolvedValue({ stored: 'cloud' });
  state.status.mockReset().mockImplementation(async () => ({ schoolId: 'pu', connected: true,
    revision: state.session?.courseworkRevision ?? revision, account: 'synthetic', userName: '測試學生', expiresAt: null }));
  state.courses.mockReset().mockResolvedValue(index());
  state.sync.mockReset();
  HTMLDialogElement.prototype.showModal = function () { this.setAttribute('open', ''); };
  HTMLDialogElement.prototype.close = function () { this.removeAttribute('open'); };
});
afterEach(() => {
  cleanup(); clearTronClassTimetableSnapshots(); vi.useRealTimers(); vi.restoreAllMocks(); clearTronClassSnapshotContinuity(); });

it('adds verified school courses to the existing timetable immediately without saving over manual courses', async () => {
  render(<PersonalTimetable />);
  await screen.findByRole('button', { name: '檢視校方課程 校方資料庫，星期一第 3 節' });
  fireEvent.click(screen.getByRole('button', { name: '一週' }));
  const agenda = within(screen.getByRole('region', { name: '一週課程' }));
  expect(agenda.getAllByRole('button', { name: /校方資料庫/ })).toHaveLength(1);
  expect(agenda.getByRole('button', { name: /自己新增的課/ })).toBeTruthy();
  expect(agenda.getByText('10:10')).toBeTruthy();
  expect(state.courses).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal), revision, true);
  expect(state.save).not.toHaveBeenCalled();
  expect(state.sync).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '重新讀取校方課表' }));
  await waitFor(() => expect(state.courses).toHaveBeenCalledTimes(2));
  expect(within(screen.getByRole('region', { name: '一週課程' })).getAllByRole('button', { name: /校方資料庫/ })).toHaveLength(1);
  expect(state.save).not.toHaveBeenCalled();
});

it('opens automatic rows in the guarded school course instead of an unavailable import editor', async () => {
  render(<PersonalTimetable />);
  fireEvent.click(await screen.findByRole('button', { name: '檢視校方課程 校方資料庫，星期一第 3 節' }));
  const dialog = within(screen.getByRole('dialog', { name: '校方資料庫' }));
  expect(dialog.queryByRole('button', { name: '回到匯入編輯' })).toBeNull();
  expect(dialog.getByRole('link', { name: '作業與教材' }).getAttribute('href')).toBe(`/classroom/school/12?campus=pu&revision=${revision}`);
  expect(state.save).not.toHaveBeenCalled();
});

it('shows weekend classes and retains actual clock times outside the period grid', async () => {
  state.courses.mockResolvedValue(index('週末實作', '星期日 07:00–08:00（主顧 101）'));
  render(<PersonalTimetable />);
  const other = within(await screen.findByRole('region', { name: '其他上課時間' }));
  expect(other.getByRole('link', { name: '週末實作' })).toBeTruthy();
  expect(other.getByText('星期日 · 07:00–08:00 · 主顧 101')).toBeTruthy();
  expect(screen.getByRole('button', { name: '今天空堂' }).getAttribute('disabled')).not.toBeNull();
  expect(state.save).not.toHaveBeenCalled();
});

it('keeps courses with unknown times visible and never presents the day as free', async () => {
  state.courses.mockResolvedValue(index('時間待公告', '另行公告'));
  render(<PersonalTimetable />);
  const other = within(await screen.findByRole('region', { name: '其他上課時間' }));
  expect(other.getByRole('link', { name: '時間待公告' })).toBeTruthy();
  expect(other.getByText('星期未確認 · 另行公告')).toBeTruthy();
  expect(screen.getByRole('button', { name: '今天空堂' }).getAttribute('disabled')).not.toBeNull();
  expect(screen.queryByRole('heading', { name: '新增個人課表' })).toBeNull();
});

it('keeps dated school lessons visible with their dates without making them recurring grid slots', async () => {
  state.load.mockResolvedValue({ ...manual(), courses: [] });
  const source = index('單次校方實作');
  source.courses[0].datedMeetings = [
    { date: '2026-12-14', startTime: '10:10', endTime: '12:00', location: '主顧 301' },
    { date: '2026-12-21', startTime: '10:10', endTime: '12:00', location: '主顧 301' },
  ];
  source.courses[0].scheduleWindow = { startDate: '2026-12-14', endDate: '2026-12-27' };
  state.courses.mockResolvedValue(source);
  render(<PersonalTimetable />);
  const other = within(await screen.findByRole('region', { name: '其他上課時間' }));
  expect(other.getAllByRole('link', { name: '單次校方實作' })).toHaveLength(2);
  expect(other.getByText('2026-12-14')).toBeTruthy();
  expect(other.getByText('2026-12-21')).toBeTruthy();
  expect(screen.getByLabelText('校方課表查詢期間').textContent).toBe('2026-12-14 ～ 2026-12-27');
  expect(screen.queryByRole('button', { name: /檢視校方課程 單次校方實作/ })).toBeNull();
  expect(screen.queryByRole('region', { name: '課表捲動區' })).toBeNull();
  expect(screen.queryByRole('region', { name: '一週課程' })).toBeNull();
  expect(screen.queryByText(/尚無已排課程|這天尚無已排定的課程/)).toBeNull();
  expect(screen.queryByRole('heading', { name: '新增個人課表' })).toBeNull();
  expect(screen.queryByRole('link', { name: '匯入我的課表' })).toBeNull();
  expect(screen.getByRole('button', { name: '今天空堂' }).getAttribute('disabled')).not.toBeNull();
  expect(state.save).not.toHaveBeenCalled();
});

it('does not request an import or invent free time after a confirmed empty dated schedule', async () => {
  state.load.mockResolvedValue({ ...manual(), courses: [] });
  const source = index();
  source.courses[0].datedMeetings = [];
  source.courses[0].scheduleWindow = { startDate: '2026-12-14', endDate: '2026-12-27' };
  state.courses.mockResolvedValue(source);
  render(<PersonalTimetable />);
  await screen.findByText('查詢期間沒有排課。');
  expect(screen.getByLabelText('校方課表查詢期間').textContent).toBe('2026-12-14 ～ 2026-12-27');
  expect(screen.queryByRole('region', { name: '課表捲動區' })).toBeNull();
  expect(screen.queryByRole('link', { name: '匯入我的課表' })).toBeNull();
  expect(screen.queryByRole('heading', { name: '新增個人課表' })).toBeNull();
  expect(screen.getByRole('button', { name: '今天空堂' }).getAttribute('disabled')).not.toBeNull();
  expect(screen.getByRole('button', { name: '新增課程' })).toBeTruthy();
  expect(state.save).not.toHaveBeenCalled();
});

it('removes the old school rows immediately when the account changes and ignores a late response', async () => {
  const rendered = render(<PersonalTimetable />);
  await screen.findByRole('button', { name: '檢視校方課程 校方資料庫，星期一第 3 節' });
  let finish!: (value: TronClassCourseIndex) => void;
  state.courses.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  fireEvent.click(screen.getByRole('button', { name: '重新讀取校方課表' }));
  await waitFor(() => expect(state.courses).toHaveBeenCalledTimes(2));
  const signal = state.courses.mock.calls[1][0] as AbortSignal;
  // The mocked session provider mirrors its production logout/owner-change cleanup.
  act(() => clearTronClassTimetableSnapshots());
  state.session = { platformAccountId: 'pa_bob', context: 'b'.repeat(43), courseworkRevision: 'b'.repeat(32) };
  state.uid = 'school_bob';
  state.courses.mockResolvedValue(index('新帳號課程', '週三 第3-4節', 'b'.repeat(32)));
  rendered.rerender(<PersonalTimetable />);
  expect(signal.aborted).toBe(true);
  expect(screen.queryByText('校方資料庫')).toBeNull();
  await act(async () => finish(index('舊帳號晚到的資料')));
  await screen.findByRole('button', { name: '檢視校方課程 新帳號課程，星期三第 3 節' });
  expect(screen.queryByText('舊帳號晚到的資料')).toBeNull();
  expect(state.save).not.toHaveBeenCalled();
});

it('supports an already linked Google/platform account without a separate campus sign-in', async () => {
  delete state.session!.courseworkRevision;
  render(<PersonalTimetable />);
  await screen.findByRole('button', { name: '檢視校方課程 校方資料庫，星期一第 3 節' });
  expect(state.courses).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal), revision, true);
  expect(screen.queryByRole('link', { name: '使用 TronClass 登入' })).toBeNull();
});
