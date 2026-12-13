import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { CourseAttendance } from './CourseAttendance';
import { resolveSchoolPageContext } from '@/lib/pageContext';
import {
  joinCourseAttendance,
  loadAttendanceCode,
  loadAttendanceRecords,
  endCourseAttendance,
  loadCourseAttendance,
  listActiveAttendanceSessions,
  startCourseAttendance,
  watchCourseMembership,
  type CourseAttendance as Data,
} from '@/lib/courseAttendance';

const auth = vi.hoisted(() => ({ uid: 'student' as string | null, search: '' }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/course/course/attendance',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(auth.search),
  useParams: () => ({ courseId: 'course' }),
}));
vi.mock('@/components/SchoolSelector', () => ({ SchoolSelector: () => null }));
vi.mock('@/features/nuni/Session', () => ({
  useNuniSession: () => ({ session: null, loading: false, pendingLogout: false, logout: vi.fn() }),
  useOptionalNuniSession: () => null,
}));
vi.mock('@/lib/signInOptions', () => ({
  useSignInOptions: () => ({ google: false, studentId: false, loading: false, retry: vi.fn() }),
}));
vi.mock('./AuthGuard', () => ({
  useAuth: () => ({ user: auth.uid ? { uid: auth.uid } : null, loading: false }),
}));
vi.mock('@/lib/useCourseTodayMeeting', () => ({
  useCourseTodayMeeting: () => ({ status: 'unlinked' }),
}));
vi.mock('./PWAInstallBanner', () => ({ PWAInstallBanner: () => null }));
vi.mock('qrcode', () => ({
  default: { toDataURL: vi.fn().mockResolvedValue('data:image/png;base64,a') },
}));
vi.mock('@/lib/courseAttendance', async (original) => ({
  ...(await original<typeof import('@/lib/courseAttendance')>()),
  loadCourseAttendance: vi.fn(),
  startCourseAttendance: vi.fn(),
  listActiveAttendanceSessions: vi.fn(),
  joinCourseAttendance: vi.fn(),
  endCourseAttendance: vi.fn(),
  loadAttendanceRecords: vi.fn(),
  loadAttendanceCode: vi.fn(),
  watchCourseMembership: vi.fn(),
}));
type Summary = Awaited<ReturnType<typeof listActiveAttendanceSessions>>;
type SummaryRow = Summary['sessions'][number];
const activeRow = (patch: Partial<SummaryRow> = {}): SummaryRow => ({
  id: 'session', schemaVersion: 2, startedAt: '2026-10-07T01:00:00Z', teacherId: 'teacher',
  teacherName: '原授課教師', title: null, own: false, status: 'ok', ...patch,
});
const summaryOf = (sessions: SummaryRow[], patch: Partial<Summary> = {}): Summary => ({
  success: true, sessions, total: sessions.length, complete: true, limit: 50, blocked: null, ...patch,
});
function data(teacher = false): Data {
  return {
    courseId: 'course',
    courseName: '資料結構',
    canStart: teacher,
    canReadRoster: teacher,
    sessions: [
      {
        id: 'session',
        teacherId: 'teacher',
        active: true,
        startedAt: '2026-10-07T01:00:00Z',
        endedAt: null,
        qrExpiresAt: '2026-10-07T01:10:00Z',
        attendeeCount: 0,
        ownRecord: null,
      },
    ],
  };
}
beforeEach(() => {
  vi.clearAllMocks();
  auth.uid = 'student';
  auth.search = '';
  vi.mocked(loadCourseAttendance).mockResolvedValue(data());
  vi.mocked(listActiveAttendanceSessions).mockResolvedValue(summaryOf([]));
  vi.mocked(watchCourseMembership).mockImplementation((_course, _uid, changed) => {
    changed('member');
    return () => {};
  });
});

it('requires a code and confirms a saved receipt only after the server acknowledges it', async () => {
  let finish!: (result: { success: boolean; checkedInAt: string; alreadyJoined: boolean }) => void;
  vi.mocked(joinCourseAttendance).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  render(<CourseAttendance courseId="course" />);
  const input = await screen.findByLabelText('教師提供的簽到碼');
  expect(screen.getByRole('button', { name: '確認簽到' }).hasAttribute('disabled')).toBe(true);
  fireEvent.change(input, { target: { value: 'teacher-code' } });
  fireEvent.click(screen.getByRole('button', { name: '確認簽到' }));
  expect(screen.queryByText(/已簽到 ·/)).toBeNull();
  expect(joinCourseAttendance).toHaveBeenCalledWith('course', 'session', 'teacher-code');
  await act(async () =>
    finish({ success: true, checkedInAt: '2026-10-07T01:02:00Z', alreadyJoined: false }),
  );
  expect(await screen.findByText(/已簽到 ·/)).toBeTruthy();
});

it('clears a rejected code for rescanning and never shows a successful check-in', async () => {
  vi.mocked(joinCourseAttendance).mockRejectedValue({ code: 'functions/permission-denied' });
  render(<CourseAttendance courseId="course" />);
  const input = await screen.findByLabelText('教師提供的簽到碼');
  fireEvent.change(input, { target: { value: 'wrong' } });
  fireEvent.click(screen.getByRole('button', { name: '確認簽到' }));
  expect(await screen.findByRole('alert')).toBeTruthy();
  expect((input as HTMLInputElement).value).toBe('');
  expect(screen.queryByText(/已簽到 ·/)).toBeNull();
});

it('reuses the same request identity after an ambiguous start failure', async () => {
  auth.uid = 'teacher';
  vi.mocked(loadCourseAttendance).mockResolvedValue({ ...data(true), sessions: [] });
  vi.mocked(startCourseAttendance).mockRejectedValue(new Error('connection lost'));
  render(<CourseAttendance courseId="course" />);
  fireEvent.click(await screen.findByRole('button', { name: '開啟點名' }));
  await screen.findByRole('alert');
  fireEvent.click(screen.getByRole('button', { name: '開啟點名' }));
  await waitFor(() => expect(startCourseAttendance).toHaveBeenCalledTimes(2));
  expect(vi.mocked(startCourseAttendance).mock.calls[0][1]).toBe(
    vi.mocked(startCourseAttendance).mock.calls[1][1],
  );
});

it('clears teacher records when permission is revoked during refresh', async () => {
  auth.uid = 'teacher';
  vi.mocked(loadCourseAttendance).mockResolvedValue(data(true));
  vi.mocked(loadAttendanceRecords).mockResolvedValue([
    { uid: 'alice', displayName: '學生甲', studentId: 'S001', checkedInAt: '2026-10-07T01:02:00Z' },
  ]);
  render(<CourseAttendance courseId="course" />);
  fireEvent.click(await screen.findByRole('button', { name: '查看簽到名單' }));
  expect(await screen.findByText('學生甲')).toBeTruthy();
  vi.mocked(loadCourseAttendance).mockRejectedValue({ code: 'permission-denied' });
  fireEvent.click(screen.getByRole('button', { name: '更新紀錄' }));
  await screen.findByRole('alert');
  expect(screen.queryByText('學生甲')).toBeNull();
  expect(screen.queryByText('還沒有點名紀錄')).toBeNull();
});

it('ignores a late secret response after account or course switching', async () => {
  auth.uid = 'teacher';
  vi.mocked(loadCourseAttendance).mockResolvedValue(data(true));
  let finish!: (code: string) => void;
  vi.mocked(loadAttendanceCode).mockImplementation(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const view = render(<CourseAttendance courseId="course" />);
  fireEvent.click(await screen.findByRole('button', { name: '顯示簽到碼' }));
  auth.uid = 'student';
  vi.mocked(loadCourseAttendance).mockResolvedValue(data());
  view.rerender(<CourseAttendance courseId="other-course" />);
  await act(async () => finish('private-code'));
  expect(screen.queryByText('private-code')).toBeNull();
  expect(screen.queryByAltText('本次課堂簽到 QR Code')).toBeNull();
});
it('removes private records immediately when the live membership is revoked', async () => {
  auth.uid = 'teacher';
  vi.mocked(loadCourseAttendance).mockResolvedValue(data(true));
  let changed!: (role: string | null) => void;
  vi.mocked(watchCourseMembership).mockImplementation((_course, _uid, callback) => {
    changed = callback;
    callback('instructor');
    return () => {};
  });
  vi.mocked(loadAttendanceRecords).mockResolvedValue([
    { uid: 'alice', displayName: '學生甲', studentId: 'S001', checkedInAt: '2026-10-07T01:02:00Z' },
  ]);
  render(<CourseAttendance courseId="course" />);
  fireEvent.click(await screen.findByRole('button', { name: '查看簽到名單' }));
  await screen.findByText('學生甲');
  await act(async () => changed(null));
  expect(screen.queryByText('學生甲')).toBeNull();
  expect(screen.queryByRole('button', { name: '顯示簽到碼' })).toBeNull();
});
it('lets an instructor open a session when another instructor left one active', async () => {
  auth.uid = 'replacement';
  vi.mocked(loadCourseAttendance).mockResolvedValue(data(true));
  render(<CourseAttendance courseId="course" />);
  const open = await screen.findByRole('button', { name: '開啟點名' });
  expect(open.hasAttribute('disabled')).toBe(false);
  expect(screen.queryByText('這堂課已有進行中的點名，開啟新場次會先結束舊場。')?.hidden).toBe(true);
  vi.mocked(startCourseAttendance).mockResolvedValue({
    success: true, sessionId: 'new', active: true, qrToken: 't', qrExpiresAt: '2099-01-01T00:00:00Z',
  });
  vi.mocked(listActiveAttendanceSessions).mockResolvedValue(summaryOf([activeRow()]));
  fireEvent.click(open);
  // R615: replacing another instructor's session is confirmed before anything is sent.
  expect(await screen.findByRole('heading', { name: '確認結束舊場並開始點名' })).toBeTruthy();
  expect(startCourseAttendance).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: '結束 1 場並開始' }));
  await screen.findByRole('heading', { name: '點名已開始' });
  expect(startCourseAttendance).toHaveBeenCalledTimes(1);
  expect(vi.mocked(startCourseAttendance).mock.calls[0][2]).toEqual(['session']);
});

it('lists hidden legacy and older active sessions from the server and binds the start to all of them', async () => {
  auth.uid = 'replacement';
  vi.mocked(loadCourseAttendance).mockResolvedValue({ ...data(true), sessions: [] });
  vi.mocked(listActiveAttendanceSessions).mockResolvedValue(summaryOf([
    activeRow({ id: 'stale', startedAt: '2026-09-01T01:00:00Z', teacherName: '王老師' }),
    activeRow({ id: 'legacy', schemaVersion: 1, startedAt: null, teacherName: null, title: '第三週' }),
  ]));
  vi.mocked(startCourseAttendance).mockResolvedValue({
    success: true, sessionId: 'new', active: true, qrToken: 't', qrExpiresAt: '2099-01-01T00:00:00Z',
  });
  render(<CourseAttendance courseId="course" />);
  fireEvent.click(await screen.findByRole('button', { name: '開啟點名' }));
  await screen.findByRole('heading', { name: '確認結束舊場並開始點名' });
  expect(startCourseAttendance).not.toHaveBeenCalled();
  expect(screen.getByText('2 場')).toBeTruthy();
  const list = screen.getByRole('list', { name: '進行中的點名' });
  expect(list.querySelectorAll('li')).toHaveLength(2);
  expect(list.textContent).toContain('王老師');
  expect(list.textContent).toContain('其他教師開啟的點名');
  expect(list.textContent).toContain('第三週 · 開始時間不明');
  fireEvent.click(screen.getByRole('button', { name: '結束 2 場並開始' }));
  await screen.findByRole('heading', { name: '點名已開始' });
  expect(vi.mocked(startCourseAttendance).mock.calls[0][2]).toEqual(['legacy', 'stale']);
});

it('blocks a start the server cannot finish and lets the owner end their own sessions one by one', async () => {
  auth.uid = 'teacher';
  vi.mocked(loadCourseAttendance).mockResolvedValue({ ...data(true), sessions: [] });
  vi.mocked(listActiveAttendanceSessions).mockResolvedValueOnce(summaryOf(
    [activeRow({ id: 'mine', own: true }), activeRow({ id: 'broken', status: 'needs-repair', teacherId: null, teacherName: null })],
    { blocked: 'needs-repair' },
  )).mockResolvedValueOnce(summaryOf([]));
  vi.mocked(endCourseAttendance).mockResolvedValue({ success: true, alreadyEnded: false });
  render(<CourseAttendance courseId="course" />);
  fireEvent.click(await screen.findByRole('button', { name: '開啟點名' }));
  await screen.findByRole('heading', { name: '有進行中的點名紀錄需要修復' });
  expect(startCourseAttendance).not.toHaveBeenCalled();
  expect(screen.getByText('紀錄需要修復')).toBeTruthy();
  expect(screen.getByText('開啟的教師不明')).toBeTruthy();
  expect(screen.queryByText('其他教師開啟的點名')).toBeNull();
  const endButtons = screen.getAllByRole('button', { name: /的點名$/ });
  expect(endButtons).toHaveLength(1);
  fireEvent.click(endButtons[0]);
  await screen.findByText('已結束這場點名，可以重新開啟點名');
  expect(endCourseAttendance).toHaveBeenCalledWith('course', 'mine');
  expect(startCourseAttendance).not.toHaveBeenCalled();
});

it('shows the start failure as unfinished and never as started', async () => {
  auth.uid = 'teacher';
  vi.mocked(loadCourseAttendance).mockResolvedValue({ ...data(true), sessions: [] });
  vi.mocked(startCourseAttendance).mockRejectedValue({ code: 'functions/permission-denied' });
  render(<CourseAttendance courseId="course" />);
  fireEvent.click(await screen.findByRole('button', { name: '開啟點名' }));
  await screen.findByRole('heading', { name: '開始課堂點名未完成' });
  expect(screen.queryByRole('heading', { name: '點名已開始' })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查詢目前狀態' }));
  await waitFor(() => expect(screen.queryByRole('heading', { name: '開始課堂點名未完成' })).toBeNull());
});

it('points the teacher back to their own active session instead of opening another', async () => {
  auth.uid = 'teacher';
  vi.mocked(loadCourseAttendance).mockResolvedValue(data(true));
  render(<CourseAttendance courseId="course" />);
  expect((await screen.findByRole('button', { name: '開啟點名' })).hasAttribute('disabled')).toBe(true);
  expect(screen.getByRole('heading', { name: '已有你開啟的點名' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '回到進行中的點名' })).toBeTruthy();
});

it('ends a session only after the teacher checks the details, then shows the receipt', async () => {
  auth.uid = 'teacher';
  vi.mocked(loadCourseAttendance).mockResolvedValue({
    ...data(true),
    sessions: [{ ...data(true).sessions[0], qrExpiresAt: '2099-01-01T00:00:00Z' }],
  });
  vi.mocked(endCourseAttendance).mockResolvedValue(undefined as never);
  render(<CourseAttendance courseId="course" />);
  fireEvent.click(await screen.findByRole('button', { name: '結束點名' }));
  expect(screen.getByRole('heading', { name: '確認結束本次點名' })).toBeTruthy();
  const confirm = screen.getByRole('button', { name: '結束點名' });
  expect(confirm.hasAttribute('disabled')).toBe(true);
  expect(endCourseAttendance).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(confirm);
  await screen.findByRole('heading', { name: '本次點名已結束' });
  expect(endCourseAttendance).toHaveBeenCalledWith('course', 'session');
});

it('keeps the session open and offers a status check when ending fails', async () => {
  auth.uid = 'teacher';
  vi.mocked(loadCourseAttendance).mockResolvedValue({
    ...data(true),
    sessions: [{ ...data(true).sessions[0], qrExpiresAt: '2099-01-01T00:00:00Z' }],
  });
  vi.mocked(endCourseAttendance).mockRejectedValue(new Error('connection lost'));
  render(<CourseAttendance courseId="course" />);
  fireEvent.click(await screen.findByRole('button', { name: '結束點名' }));
  fireEvent.click(screen.getByLabelText('我已核對內容'));
  fireEvent.click(screen.getByRole('button', { name: '結束點名' }));
  await screen.findByRole('heading', { name: '結束本次點名未完成' });
  expect(screen.queryByRole('heading', { name: '本次點名已結束' })).toBeNull();
  expect(screen.getByRole('button', { name: '查詢目前狀態' })).toBeTruthy();
});

it('tells the teacher when the current code has expired', async () => {
  auth.uid = 'teacher';
  vi.mocked(loadCourseAttendance).mockResolvedValue(data(true));
  render(<CourseAttendance courseId="course" />);
  expect(await screen.findByRole('heading', { name: '本次簽到碼已到期' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '結束本場點名' }));
  expect(screen.getByRole('heading', { name: '確認結束本次點名' })).toBeTruthy();
});

it('shows a student only one check-in box when two sessions of the same course are still open', async () => {
  vi.mocked(loadCourseAttendance).mockResolvedValue({
    ...data(),
    sessions: [
      {
        id: 'session-a',
        teacherId: 'teacher-a',
        active: false,
        startedAt: '2026-10-16T01:00:00Z',
        endedAt: '2026-10-16T01:20:00Z',
        qrExpiresAt: '2026-10-16T01:10:00Z',
        attendeeCount: 0,
        ownRecord: null,
      },
      {
        id: 'session-b',
        teacherId: 'teacher-b',
        active: true,
        startedAt: '2026-10-16T02:00:00Z',
        endedAt: null,
        qrExpiresAt: '2026-10-16T02:10:00Z',
        attendeeCount: 0,
        ownRecord: null,
      },
      {
        id: 'session-c',
        teacherId: 'teacher-c',
        active: true,
        startedAt: '2026-10-16T01:30:00Z',
        endedAt: null,
        qrExpiresAt: '2026-10-16T01:40:00Z',
        attendeeCount: 0,
        ownRecord: null,
      },
    ],
  });
  render(<CourseAttendance courseId="course" />);
  expect(await screen.findByLabelText('教師提供的簽到碼')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: '確認簽到' })).toHaveLength(1);
  expect(screen.getByLabelText('教師提供的簽到碼').id).toBe('code-session-b');
  expect(document.getElementById('code-session-c')).toBeNull();
  expect(screen.getByText('資料結構 · 點名進行中')).toBeTruthy();
  expect(screen.getByText('資料結構 · 點名已結束')).toBeTruthy();
});

it('keeps the teacher route and school context when returning to the course or signing in', () => {
  auth.uid = null;
  const school = { school: 'PU', schoolId: 'providence-university' };
  const { schoolSearch } = resolveSchoolPageContext(school);
  render(<CourseAttendance courseId="course/id" audience="teacher" searchParams={school} />);
  expect(screen.getByRole('link', { name: '回課程工作台' }).getAttribute('href')).toBe(
    `/teacher/course/course%2Fid${schoolSearch}`,
  );
  expect(screen.getByRole('heading', { name: '這個功能還沒接通' })).toBeTruthy();
  expect(screen.getByRole('heading', { level: 1, name: '點名管理' })).toBeTruthy();
  expect(screen.queryByText('靜宜大學')).toBeNull();
  expect(screen.queryByText('出缺席請先在課堂上向老師確認。')).toBeNull();
  expect(screen.queryByRole('link', { name: '登入帳號' })).toBeNull();
  expect(screen.getByRole('main').id).toBe('page-content');
});

it('filters the verified teacher roster by student name or ID without including unmatched rows', async () => {
  auth.uid = 'teacher';
  vi.mocked(loadCourseAttendance).mockResolvedValue(data(true));
  vi.mocked(loadAttendanceRecords).mockResolvedValue([
    { uid: 'alice', displayName: '學生甲', studentId: 'S001', checkedInAt: '2026-10-07T01:02:00Z' },
    { uid: 'bob', displayName: '學生乙', studentId: 'S002', checkedInAt: '2026-10-07T01:03:00Z' },
  ]);
  render(<CourseAttendance courseId="course" />);
  fireEvent.click(await screen.findByRole('button', { name: '查看簽到名單' }));
  expect(await screen.findByText('學生甲')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('搜尋簽到學生'), { target: { value: 'S002' } });
  expect(screen.queryByText('學生甲')).toBeNull();
  expect(screen.getByText('學生乙')).toBeTruthy();
  expect(screen.getByText('1 / 2 筆')).toBeTruthy();
  fireEvent.change(screen.getByLabelText('搜尋簽到學生'), { target: { value: '找不到' } });
  expect(screen.getByText('沒有符合搜尋條件的學生。')).toBeTruthy();
  expect(screen.getByRole('button', { name: '匯出目前名單' }).hasAttribute('disabled')).toBe(true);
});

it('filters sessions without exposing an extra student check-in box', async () => {
  vi.mocked(loadCourseAttendance).mockResolvedValue({
    ...data(),
    sessions: [
      data().sessions[0],
      {
        ...data().sessions[0],
        id: 'ended',
        active: false,
        teacherId: 'teacher',
        endedAt: '2026-10-07T01:30:00Z',
      },
    ],
  });
  render(<CourseAttendance courseId="course" />);
  expect(await screen.findByRole('group', { name: '篩選點名紀錄' })).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '已結束' }));
  expect(screen.queryByLabelText('教師提供的簽到碼')).toBeNull();
  expect(screen.getByRole('button', { name: '已結束' }).getAttribute('aria-pressed')).toBe('true');
  fireEvent.click(screen.getByRole('button', { name: '進行中' }));
  expect(screen.getByLabelText('教師提供的簽到碼')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: '確認簽到' })).toHaveLength(1);
});

it('does not reveal a teacher QR after the server-side expiry window', async () => {
  auth.uid = 'teacher';
  vi.mocked(loadCourseAttendance).mockResolvedValue(data(true));
  vi.mocked(loadAttendanceCode).mockResolvedValue('secret-must-not-show');
  render(<CourseAttendance courseId="course" />);
  fireEvent.click(await screen.findByRole('button', { name: '顯示簽到碼' }));
  await screen.findByRole('alert');
  expect(loadAttendanceCode).toHaveBeenCalledWith('course', 'session');
  expect(screen.queryByText('secret-must-not-show')).toBeNull();
  expect(screen.queryByAltText('本次課堂簽到 QR Code')).toBeNull();
});

it('labels manually corrected attendance as an instructor decision, not an instant QR check-in', async () => {
  const saved = data();
  saved.sessions[0].ownStatus = 'present';
  saved.sessions[0].ownRecord = {
    uid: 'student',
    displayName: '學生乙',
    studentId: 'S027',
    checkedInAt: '2026-10-27T01:00:00.000Z',
    status: 'present',
    source: 'manual',
    correctedAt: '2026-10-27T04:00:00.000Z',
  };
  vi.mocked(loadCourseAttendance).mockResolvedValue(saved);
  render(<CourseAttendance courseId="course" />);
  expect(await screen.findByText(/教師已補登出席 · 核定/)).toBeTruthy();
  expect(screen.queryByLabelText('教師提供的簽到碼')).toBeNull();
});

vi.mock('@/lib/watchAttendanceLive', () => ({
  watchAttendanceLive: (options: { onState: (state: 'live') => void }) => {
    options.onState('live'); return () => {};
  },
}));

it('保留弱網待確認碼，重送後只採用伺服器原收據', async () => {
  vi.mocked(joinCourseAttendance)
    .mockRejectedValueOnce({ code: 'functions/unavailable' })
    .mockResolvedValueOnce({ success: true, checkedInAt: '2026-10-07T01:01:00Z', alreadyJoined: true });
  render(<CourseAttendance courseId="course" />);
  const input = await screen.findByLabelText('教師提供的簽到碼');
  fireEvent.change(input, { target: { value: 'same-proof' } });
  fireEvent.click(screen.getByRole('button', { name: '確認簽到' }));
  const retry = await screen.findByRole('button', { name: '再確認簽到' });
  expect((input as HTMLInputElement).value).toBe('same-proof');
  expect(screen.queryByText(/已簽到 ·/)).toBeNull();
  fireEvent.click(retry);
  expect(await screen.findByText(/已簽到 ·/)).toBeTruthy();
  expect(vi.mocked(joinCourseAttendance).mock.calls).toEqual([
    ['course', 'session', 'same-proof'], ['course', 'session', 'same-proof'],
  ]);
});

it('過期碼不顯示成功，清除舊碼後可立刻重掃', async () => {
  vi.mocked(joinCourseAttendance).mockRejectedValueOnce({ code: 'functions/deadline-exceeded' });
  render(<CourseAttendance courseId="course" />);
  const input = await screen.findByLabelText('教師提供的簽到碼');
  fireEvent.change(input, { target: { value: 'expired-proof' } });
  fireEvent.click(screen.getByRole('button', { name: '確認簽到' }));
  expect((await screen.findByRole('alert')).textContent).toContain('已過期');
  expect((input as HTMLInputElement).value).toBe('');
  expect(screen.queryByText(/已簽到 ·/)).toBeNull();
});

it('帶 sessionId 時打開並標示該場點名', async () => {
  auth.search = 'sessionId=session';
  render(<CourseAttendance courseId="course" />);
  const focused = await screen.findByRole('article', { current: true });
  expect(focused.getAttribute('id')).toBe('attendance-session-session');
  expect(focused.getAttribute('data-session-focused')).toBe('true');
});

it('sessionId 無效時給友善提示且不壞頁', async () => {
  auth.search = 'sessionId=missing-session';
  render(<CourseAttendance courseId="course" />);
  expect(await screen.findByText(/找不到這一場點名/)).toBeTruthy();
  expect(screen.getByRole('heading', { name: '資料結構' })).toBeTruthy();
});
