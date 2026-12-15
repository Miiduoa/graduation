import { clearTronClassTimetableSnapshots } from '@/lib/tronClassTimetableSnapshot';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LinkedSchoolTimetable, TronClassCourseList, TronClassTimetable, TimetablePersonalActions } from './TronClassTimetable';
import { TronClassConnectProvider } from '@/components/TronClassConnectProvider';
import { currentAcademicTermTaipei } from '@campus/shared/src/tronClassCourseTerm';
import { TronClassRequestError } from '@/lib/tronClassIntegrationClient';
import type { TronClassConnection, TronClassCourseIndex } from '@/lib/tronClassIntegrationTypes';
import {
  clearTronClassSnapshotContinuity,
  TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS,
  TRONCLASS_SNAPSHOT_MAX_AGE_MS,
} from '@/lib/tronClassSnapshotContinuity';

const state = vi.hoisted(() => ({
  auth: {
    session: null as null | {
      platformAccountId: string;
      context: string;
      courseworkRevision?: string;
    },
    loading: false,
    error: '',
    pendingLogout: false,
    refresh: vi.fn(),
  },
  school: { selectedSchoolId: 'pu' as string | null, requestedUnavailable: false, loading: false, catalogStatus: 'ready' },
  provider: true,
  api: { status: vi.fn(), courses: vi.fn(), sync: vi.fn() },
}));
vi.mock('@/features/nuni/Session', () => ({ useOptionalNuniSession: () => state.auth }));
vi.mock('@/components/SelectedSchoolProvider', () => ({
  useOptionalSelectedSchool: () => (state.provider ? state.school : null),
}));
vi.mock('@/lib/tronClassIntegrationClient', async (original) => ({
  ...(await original<typeof import('@/lib/tronClassIntegrationClient')>()),
  createTronClassClient: vi.fn(() => state.api),
}));

const now = Date.parse('2026-12-12T02:00:00.000Z');
const revision = 'a'.repeat(32);
const session = {
  platformAccountId: 'pa_first',
  context: 'a'.repeat(43),
  courseworkRevision: revision,
};
function connection(patch: Partial<TronClassConnection> = {}): TronClassConnection {
  return {
    schoolId: 'pu',
    connected: true,
    revision,
    account: 'first',
    userName: '測試學生',
    expiresAt: new Date(now + 3600000).toISOString(),
    ...patch,
  };
}
function index(patch: Partial<TronClassCourseIndex> = {}): TronClassCourseIndex {
  return {
    kind: 'course-index',
    revision,
    fetchedAt: new Date(now).toISOString(),
    partial: false,
    errors: [],
    courses: [
      {
        id: 12,
        name: '資料庫管理',
        semester: '115-1',
        schedule: '星期五 09:10–12:00（主顧 312）',
        code: 'DB',
        teachers: [],
        status: 'ongoing', courseRole: 'student', studentAuthorized: true,
        href: 'https://tronclass.pu.edu.tw/course/12/content',
      },
      {
        id: 14,
        name: '程式設計',
        semester: '114-2',
        schedule: '星期二 13:10–16:00',
        code: 'CS',
        teachers: [],
        status: 'finished', courseRole: 'student', studentAuthorized: true,
        href: 'https://tronclass.pu.edu.tw/course/14/content',
      },
    ],
    ...patch,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

beforeEach(() => {
  clearTronClassTimetableSnapshots();
  clearTronClassSnapshotContinuity();
  vi.clearAllMocks();
  vi.spyOn(Date, 'now').mockReturnValue(now);
  state.auth = {
    session: { ...session },
    loading: false,
    error: '',
    pendingLogout: false,
    refresh: vi.fn(),
  };
  state.school = { selectedSchoolId: 'pu', requestedUnavailable: false, loading: false, catalogStatus: 'ready' };
  state.provider = true;
  state.api.status.mockReset().mockResolvedValue(connection());
  state.api.courses.mockReset().mockResolvedValue(index());
  state.api.sync.mockReset();
});
afterEach(() => {
  cleanup();
  clearTronClassTimetableSnapshots();
  vi.useRealTimers();
  clearTronClassSnapshotContinuity();
  vi.restoreAllMocks();
});

it('uses one saved timetable for the home list and a later timetable page', async () => {
  const first = render(<TronClassConnectProvider enabled><LinkedSchoolTimetable /></TronClassConnectProvider>);
  const list = within(await screen.findByRole('region', { name: '玩課雲課表' }));
  await waitFor(() => expect(list.getAllByRole('link', { name: /資料庫管理/ })).toHaveLength(1));
  expect(list.getByText('星期五 09:10–12:00（主顧 312）')).toBeTruthy();
  first.unmount();
  render(<TronClassTimetable />);
  await screen.findByRole('article', { name: '資料庫管理' });
  expect(state.api.courses).toHaveBeenCalledTimes(1);
  expect(state.api.sync).not.toHaveBeenCalled();
});

it('shows source dates in the saved school directory when dated lessons are available', async () => {
  const source = index();
  source.courses = [{ ...source.courses[0], schedule: '',
    datedMeetings: [{ date: '2026-12-12', startTime: '09:00', endTime: '11:30', location: '主顧 301' }],
    scheduleWindow: { startDate: '2026-12-07', endDate: '2026-12-20' } }];
  state.api.courses.mockResolvedValue(source);
  render(<TronClassConnectProvider enabled><LinkedSchoolTimetable /></TronClassConnectProvider>);
  expect(await screen.findByText('2026-12-12 09:00–11:30（主顧 301）')).toBeTruthy();
  expect(screen.getByLabelText('校方課表查詢期間').textContent).toBe('2026-12-07 ～ 2026-12-20');
  expect(screen.queryByText('校方未提供上課時間')).toBeNull();
  expect(state.api.courses).toHaveBeenCalledTimes(1);
});

it.each([
  [{ schedule: '星期二 10:10–12:00（主顧203）、星期四 13:10–15:00（靜安201）' },
    '星期二 10:10–12:00（主顧203）、星期四 13:10–15:00（靜安201）'],
  [{ schedule: '  星期二 10:10–12:00（主顧203）  ', scheduleText: '星期二' },
    '星期二 10:10–12:00（主顧203）'],
  [{ scheduleText: '星期五 09:10–12:00（主顧312）' }, '星期五 09:10–12:00（主顧312）'],
  [{ schedule: ' ', scheduleText: '星期五 09:10–12:00（主顧312）' }, '星期五 09:10–12:00（主顧312）'],
])('shows the validated school time in the saved course list: %j', async (schedule, expected) => {
  const value = index();
  value.courses = [{ ...value.courses[0], schedule: undefined, scheduleText: undefined, ...schedule }];
  state.api.courses.mockResolvedValue(value);
  render(<TronClassCourseList accountId={session.platformAccountId} context={session.context} revision={revision} />);
  const row = await screen.findByRole('link', { name: `資料庫管理 ${expected}` });
  expect(row.textContent).toContain(expected);
  expect(row.getAttribute('href')).toBe('/classroom/school/12?campus=pu');
  expect(screen.queryByText('玩課雲未提供上課時間')).toBeNull();
  expect(state.api.courses).toHaveBeenCalledTimes(1);
});

it.each([{}, { schedule: ' ', scheduleText: ' ' }])(
  'keeps a course without school time in the saved list without a repeated placeholder: %j', async schedule => {
    const value = index();
    value.courses = [{ ...value.courses[0], schedule: undefined, scheduleText: undefined, ...schedule }];
    state.api.courses.mockResolvedValue(value);
    render(<TronClassCourseList accountId={session.platformAccountId} context={session.context} revision={revision} />);
    expect((await screen.findByRole('link', { name: '資料庫管理' })).getAttribute('href')).toBe('/classroom/school/12?campus=pu');
    expect(screen.queryByText('玩課雲未提供上課時間')).toBeNull();
    expect(screen.queryByText('校方未提供上課時間')).toBeNull();
    expect(state.api.courses).toHaveBeenCalledTimes(1);
  },
);

it('reads only the course index for the exact campus login revision and keeps raw school time and links', async () => {
  render(<TronClassTimetable />);
  const course = await screen.findByRole('article', { name: '資料庫管理' });
  expect(within(course).getByText('星期五 09:10–12:00（主顧 312）')).toBeTruthy();
  expect(within(course).getByText('校方課表')).toBeTruthy();
  expect(
    within(course).getByRole('link', { name: '開啟校方課程：資料庫管理' }).getAttribute('href'),
  ).toBe('/classroom/school/12?campus=pu');
  expect(state.api.courses).toHaveBeenCalledWith(expect.any(AbortSignal), revision, true);
  expect(state.api.sync).not.toHaveBeenCalled();
  const week = screen.getByRole('table');
  expect(within(week).getByText('週五')).toBeTruthy();
  expect(within(week).getByText('09:10–12:00')).toBeTruthy();
  expect(within(week).getByText('主顧 312')).toBeTruthy();
  expect(screen.getByText(/下載 ICS 快照/)).toBeTruthy();
  expect(screen.queryByText(/12 月 11 日/)).toBeNull();
  expect(screen.getByRole('button', { name: '重新讀取課表' })).toBeTruthy();
});

it('filters exact semester values, including a genuinely absent school semester', async () => {
  const value = index();
  value.courses.push({ ...value.courses[0], id: 15, name: '未分學期課程', semester: null, href: 'https://tronclass.pu.edu.tw/course/15/content' });
  state.api.courses.mockResolvedValue(value);
  render(<TronClassTimetable />);
  const select = await screen.findByRole('combobox', { name: '校方課表學期' });
  fireEvent.change(select, { target: { value: JSON.stringify('114-2') } });
  expect(screen.getByRole('article', { name: '程式設計' })).toBeTruthy();
  expect(screen.queryByRole('article', { name: '資料庫管理' })).toBeNull();
  fireEvent.change(select, { target: { value: 'null' } });
  expect(screen.getByRole('article', { name: '未分學期課程' })).toBeTruthy();
  expect(screen.queryByRole('article', { name: '程式設計' })).toBeNull();
  expect(state.api.courses).toHaveBeenCalledTimes(1);
});

it('shows a missing schedule as unknown while preserving the available school course', async () => {
  const value = index();
  delete value.courses[0].schedule;
  state.api.courses.mockResolvedValue(value);
  render(<TronClassTimetable />);
  expect((await screen.findAllByText('校方未提供上課時間')).length).toBeGreaterThan(0);
  expect(screen.getByText('部分排課時間尚未確認')).toBeTruthy();
  expect(screen.getByRole('link', { name: '開啟校方課程：資料庫管理' })).toBeTruthy();
});

it('keeps a partial school response distinct from an empty timetable', async () => {
  state.api.courses.mockResolvedValue(
    index({
      courses: [],
      partial: true,
      errors: [{ courseId: null, area: 'courses', message: '校方課程未完整回傳' }],
    }),
  );
  render(<TronClassTimetable />);
  await screen.findByText('部分排課時間尚未確認');
  expect(screen.queryByText('本次校方課表沒有課程。')).toBeNull();
  expect(screen.getByRole('button', { name: '重新讀取課表' })).toBeTruthy();
});

it('shows a real empty course index without inventing a schedule', async () => {
  state.api.courses.mockResolvedValue(index({ courses: [] }));
  render(<TronClassTimetable />);
  await screen.findByText('本次校方課表沒有課程。');
  expect(screen.queryByRole('article')).toBeNull();
});

it.each(['no-session', 'no-revision', 'malformed-revision'] as const)(
  'does not read school data without a verified campus login: %s',
  async (kind) => {
    if (kind === 'no-session') state.auth.session = null;
    else
      state.auth.session = {
        ...session,
        courseworkRevision: kind === 'no-revision' ? undefined : 'old',
      };
    render(<TronClassTimetable />);
    expect(screen.getByRole('link', { name: '使用 TronClass 登入' }).getAttribute('href')).toBe(
      '/auth/platform/campus?returnUrl=%2Ftimetable%3Fcampus%3Dpu',
    );
    await act(async () => {});
    expect(state.api.status).not.toHaveBeenCalled();
    expect(state.api.courses).not.toHaveBeenCalled();
  },
);

it.each(['nthu', null])(
  'never falls back to PU for an explicitly selected campus %s',
  async (schoolId) => {
    state.school.selectedSchoolId = schoolId;
    const { container } = render(<TronClassTimetable />);
    await act(async () => {});
    expect(container.textContent).toBe('');
    expect(state.api.status).not.toHaveBeenCalled();
  },
);

it('does not show school data when the requested campus is unavailable', async () => {
  state.school.requestedUnavailable = true;
  render(<TronClassTimetable />);
  await act(async () => {});
  expect(state.api.status).not.toHaveBeenCalled();
});

it.each(['loading', 'pendingLogout'] as const)(
  'hides school data while account state is %s',
  async (field) => {
    state.auth[field] = true;
    render(<TronClassTimetable />);
    expect(screen.getByRole('status').textContent).toContain('正在確認');
    await act(async () => {});
    expect(state.api.status).not.toHaveBeenCalled();
  },
);

it('keeps a session error actionable without attempting the school read', async () => {
  state.auth.error = '無法確認登入狀態';
  render(<TronClassTimetable />);
  expect(screen.getByRole('alert').textContent).toBe('無法確認登入狀態');
  fireEvent.click(screen.getByRole('button', { name: '重新確認登入' }));
  expect(state.auth.refresh).toHaveBeenCalledTimes(1);
  expect(state.api.status).not.toHaveBeenCalled();
});

it('allows the campus-login scope when no school provider exists', async () => {
  state.provider = false;
  render(<TronClassTimetable />);
  await screen.findByRole('article', { name: '資料庫管理' });
});

it.each(['TRONCLASS_SOURCE_UNAVAILABLE', 'TRONCLASS_READ_FORBIDDEN'])(
  'keeps a school read failure visible with retry: %s',
  async (code) => {
    state.api.courses.mockRejectedValueOnce(
      new TronClassRequestError(code, '校方尚未允許讀取這份課表。', 403),
    );
    render(<TronClassTimetable />);
    await screen.findByText('校方尚未允許讀取這份課表。');
    expect(screen.queryByRole('article')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '重新讀取課表' }));
    await screen.findByRole('article', { name: '資料庫管理' });
    expect(state.api.courses).toHaveBeenCalledTimes(2);
  },
);

it('rechecks status after a failed status read before retrying the school index', async () => {
  state.api.status.mockRejectedValueOnce(new Error('network'));
  render(<TronClassTimetable />);
  await screen.findByRole('alert');
  expect(state.api.courses).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '重新讀取課表' }));
  await screen.findByRole('article', { name: '資料庫管理' });
  expect(state.api.status).toHaveBeenCalledTimes(2);
});

it.each([
  { connected: false, revision: null },
  { expiresAt: new Date(now - 1).toISOString() },
])('requires campus re-login for an invalid binding %j', async (patch) => {
  state.api.status.mockResolvedValue(connection(patch));
  render(<TronClassTimetable />);
  await screen.findByRole('link', { name: '重新用 TronClass 登入' });
  expect(state.api.courses).not.toHaveBeenCalled();
  expect(screen.queryByRole('article')).toBeNull();
});

it('uses the verified current binding when the login revision hint is stale', async () => {
  const nextRevision = 'b'.repeat(32);
  state.api.status.mockResolvedValue(connection({ revision: nextRevision }));
  state.api.courses.mockResolvedValue(index({ revision: nextRevision }));
  render(<TronClassTimetable />);
  await screen.findByRole('article', { name: '資料庫管理' });
  expect(state.api.courses).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal), nextRevision, true);
  expect(screen.queryByRole('alert')).toBeNull();
});

it('rejects a course index from a different binding', async () => {
  state.api.courses.mockResolvedValue(index({ revision: 'b'.repeat(32) }));
  render(<TronClassTimetable />);
  await screen.findByText('連接已變更，請重新確認後再讀取。');
  expect(screen.queryByRole('article')).toBeNull();
});

it('rejects an expired course index', async () => {
  state.api.courses.mockResolvedValue(
    index({ fetchedAt: new Date(now - TRONCLASS_SNAPSHOT_MAX_AGE_MS).toISOString() }),
  );
  render(<TronClassTimetable />);
  await screen.findByText('校方課表時間已失效，請重新讀取。');
  expect(screen.queryByRole('article')).toBeNull();
});

it.each([
  // 240s stays under the snapshot max age, isolating binding expiry, and
  // exceeds the hook's real 60s expiry-timer cap: only setInterval is faked,
  // so a 5s binding let slow CI fire the real timer and flip to disconnected.
  ['binding expiry', 240_000],
  ['backwards clock correction', -TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS - 1],
] as const)('retires visible private rows after a wall-clock jump: %s', async (reason, jump) => {
  // Browser timeouts keep their original delay after a system-clock correction.
  // Exercise the published clock without firing the original expiry timeouts.
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  if (reason === 'binding expiry') {
    state.api.status.mockResolvedValue(connection({ expiresAt: new Date(now + jump).toISOString() }));
  }
  const { rerender } = render(<TronClassTimetable />);
  await screen.findByRole('article', { name: '資料庫管理' });
  // On a slow runner React's scheduler can yield between showing the rows and
  // running their effects, so findByRole may resolve first. A rerender inside
  // act makes React run those pending effects, which arm the hook's refresh
  // and binding timers, before the wall clock moves.
  rerender(<TronClassTimetable />);
  const readsBeforeJump = state.api.courses.mock.calls.length;
  vi.mocked(Date.now).mockReturnValue(now + jump);
  await act(async () => vi.advanceTimersByTimeAsync(1000));
  expect(screen.queryByRole('article')).toBeNull();
  expect(screen.queryByRole('combobox')).toBeNull();
  expect(screen.getByRole('alert').textContent).toBe('校方課表已過期或來源變更，請重新讀取。');
  expect(screen.queryByText('本次校方課表沒有課程。')).toBeNull();
  expect(state.api.courses).toHaveBeenCalledTimes(readsBeforeJump);
  cleanup();
  expect(vi.getTimerCount()).toBe(0);
});

it('keeps an accepted saved timetable after five minutes and remounting without another school read', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const first = render(<TronClassTimetable />);
  await screen.findByRole('article', { name: '資料庫管理' });
  vi.mocked(Date.now).mockReturnValue(now + TRONCLASS_SNAPSHOT_MAX_AGE_MS + 1);
  await act(async () => vi.advanceTimersByTimeAsync(1_000));
  expect(screen.getByRole('article', { name: '資料庫管理' })).toBeTruthy();
  expect(screen.queryByRole('alert')).toBeNull();
  first.unmount();
  render(<TronClassTimetable />);
  await screen.findByRole('article', { name: '資料庫管理' });
  expect(state.api.courses).toHaveBeenCalledTimes(1);
});

it('rechecks a changed login revision hint and hides old rows only after the new binding is verified', async () => {
  const nextRevision = 'b'.repeat(32);
  const { rerender } = render(<TronClassTimetable />);
  await screen.findByRole('article', { name: '資料庫管理' });
  const pendingStatus = deferred<TronClassConnection>();
  const pendingCourses = deferred<TronClassCourseIndex>();
  state.api.status.mockReturnValueOnce(pendingStatus.promise);
  state.api.courses.mockReturnValueOnce(pendingCourses.promise);
  state.auth.session = { ...session, courseworkRevision: nextRevision };
  rerender(<TronClassTimetable />);
  expect(screen.getByRole('article', { name: '資料庫管理' })).toBeTruthy();
  await act(async () => pendingStatus.resolve(connection({ revision: nextRevision })));
  expect(screen.queryByRole('article')).toBeNull();
  await act(async () => pendingCourses.resolve(index({ revision: nextRevision })));
  await screen.findByRole('article', { name: '資料庫管理' });
  expect(state.api.courses).toHaveBeenLastCalledWith(expect.any(AbortSignal), nextRevision, true);
  expect(state.api.courses).toHaveBeenCalledTimes(2);
});

it.each(['account', 'context', 'campus', 'logout'] as const)(
  'hides the old source immediately across a %s change',
  async (boundary) => {
    const { rerender } = render(<TronClassTimetable />);
    await screen.findByRole('article', { name: '資料庫管理' });
    fireEvent.change(screen.getByRole('combobox'), { target: { value: JSON.stringify('114-2') } });
    const pending = deferred<TronClassConnection>();
    state.api.status.mockReturnValue(pending.promise);
    if (boundary === 'account') state.auth.session = { ...session, platformAccountId: 'pa_second' };
    if (boundary === 'context') state.auth.session = { ...session, context: 'b'.repeat(43) };
    if (boundary === 'campus') state.school.selectedSchoolId = 'nthu';
    if (boundary === 'logout') state.auth.session = null;
    rerender(<TronClassTimetable />);
    expect(screen.queryByRole('article')).toBeNull();
    expect(screen.queryByRole('combobox')).toBeNull();
  },
);

it('never revives a delayed school response after switching A to B and back to A', async () => {
  const delayed = deferred<TronClassCourseIndex>();
  state.api.courses.mockReturnValueOnce(delayed.promise).mockResolvedValue(index({ courses: [] }));
  const { rerender } = render(<TronClassTimetable />);
  await waitFor(() => expect(state.api.courses).toHaveBeenCalledTimes(1));
  const oldSignal = state.api.courses.mock.calls[0][0] as AbortSignal;
  clearTronClassTimetableSnapshots();
  state.auth.session = { ...session, platformAccountId: 'pa_second', context: 'b'.repeat(43) };
  rerender(<TronClassTimetable />);
  expect(oldSignal.aborted).toBe(true);
  clearTronClassTimetableSnapshots();
  state.auth.session = { ...session };
  rerender(<TronClassTimetable />);
  await screen.findByText('本次校方課表沒有課程。');
  await act(async () => delayed.resolve(index()));
  expect(screen.queryByRole('article')).toBeNull();
});

it('keeps the three Figma destinations in the real personal timetable flow', () => {
  render(
    <TimetablePersonalActions
      calendarHref="/calendar?campus=pu"
      importHref="/import?kind=timetable&campus=pu"
    />,
  );
  expect(screen.getByRole('link', { name: '新增個人行程' }).getAttribute('href')).toBe(
    '/calendar?campus=pu',
  );
  expect(screen.getByRole('link', { name: '手動匯入課表' }).getAttribute('href')).toBe(
    '/import?kind=timetable&campus=pu',
  );
  expect(screen.getByRole('link', { name: '分享課表' }).getAttribute('href')).toBe(
    '#timetable-share',
  );
});

it('lists this term\'s TronClass courses first and folds older ones still marked ongoing', async () => {
  const term = currentAcademicTermTaipei(new Date(now));
  const value = index({ courses: [
    { ...index().courses[0], semester: `${term.academicYear}${term.semester}`, schedule: undefined },
    { ...index().courses[1], semester: null, name: '109(1)營養代謝', status: 'ongoing' },
  ] });
  state.api.courses.mockResolvedValue(value);
  render(<TronClassCourseList accountId="pa_first" context={session.context} revision={revision} />);
  const current = await screen.findByRole('link', { name: '資料庫管理' });
  expect(current.closest('details')).toBeNull();
  const folded = screen.getByText('其他學期的課程').closest('details')!;
  expect(folded.open).toBe(false);
  expect(within(folded).getByRole('link', { name: '109(1)營養代謝 星期二 13:10–16:00' }).textContent).toContain('星期二 13:10–16:00');
  expect(screen.queryByText('玩課雲未提供上課時間')).toBeNull();
  expect(screen.queryByText('校方未提供上課時間')).toBeNull();
  expect(state.api.courses).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button', { name: '更新課表' }));
  await waitFor(() => expect(state.api.courses).toHaveBeenCalledTimes(2));
});
