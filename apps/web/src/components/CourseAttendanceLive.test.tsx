import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { beforeEach, expect, it, vi } from 'vitest';
import { CourseAttendance } from './CourseAttendance';
import { joinCourseAttendance, listActiveAttendanceSessions, loadCourseAttendance, startCourseAttendance, watchCourseMembership, type CourseAttendance as Data, type AttendanceSession } from '@/lib/courseAttendance';
import { watchAttendanceLive, type AttendanceLiveOptions } from '@/lib/watchAttendanceLive';
import { startAttendanceCamera } from '@/lib/attendanceCamera';

const user = vi.hoisted(() => ({ uid: 'student', search: '' }));
vi.mock('next/navigation', () => ({
  usePathname: () => '/course/course/attendance',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  useSearchParams: () => new URLSearchParams(user.search),
  useParams: () => ({ courseId: 'course' }),
}));
vi.mock('./AuthGuard', () => ({ useAuth: () => ({ user: { uid: user.uid }, loading: false }) }));
vi.mock('./SiteShell', () => ({ SiteShell: ({ children }: { children: ReactNode }) => <main>{children}</main> }));
vi.mock('./SchoolAccountRequired', () => ({ SchoolAccountRequired: () => null }));
vi.mock('./AttendanceCorrectionPanel', () => ({ AttendanceCorrectionPanel: () => <div>教師更正表單</div> }));
vi.mock('@/lib/pageContext', () => ({ resolveSchoolPageContext: () => ({ schoolSearch: '' }) }));
vi.mock('@/lib/useCourseTodayMeeting', () => ({
  useCourseTodayMeeting: () => ({ status: 'unlinked' }),
}));
vi.mock('@/lib/watchAttendanceLive', () => ({ watchAttendanceLive: vi.fn() }));
vi.mock('@/lib/attendanceCamera', () => ({ startAttendanceCamera: vi.fn() }));
vi.mock('@/lib/courseAttendance', async (original) => ({
  ...(await original<typeof import('@/lib/courseAttendance')>()),
  loadCourseAttendance: vi.fn(), watchCourseMembership: vi.fn(), joinCourseAttendance: vi.fn(),
  startCourseAttendance: vi.fn(), listActiveAttendanceSessions: vi.fn(),
}));
let membership: (role: string | null) => void;
const stop = vi.fn(); const stopCamera = vi.fn();
const session = (patch: Partial<AttendanceSession> = {}): AttendanceSession => ({
  id: 'session', teacherId: 'teacher', active: true, startedAt: '2026-10-27T01:00:00Z',
  endedAt: null, qrExpiresAt: '2099-01-01T00:00:00Z', attendeeCount: 0, ownRecord: null, ...patch,
});
const data = (rows: AttendanceSession[] = []): Data => ({
  courseId: 'course', courseName: '資料結構', canStart: false, canReadRoster: false, sessions: rows,
});
function liveSubscription(): AttendanceLiveOptions {
  const calls = vi.mocked(watchAttendanceLive).mock.calls;
  const options = calls[calls.length - 1]?.[0];
  if (!options) throw new Error('The current test has not established a live attendance subscription');
  return options;
}
async function waitForSubscription(count = 1) {
  // The connecting notice can render before the subscription effect runs.
  await waitFor(() => expect(watchAttendanceLive).toHaveBeenCalledTimes(count));
  expect(screen.getByText('正在核對課堂最新狀態')).toBeTruthy();
}
async function publish(rows: AttendanceSession[]) {
  const listener = liveSubscription();
  await act(async () => { listener.onSessions(rows); listener.onState('live'); });
}
beforeEach(() => {
  vi.clearAllMocks(); user.uid = 'student'; user.search = '';
  vi.mocked(loadCourseAttendance).mockResolvedValue(data());
  vi.mocked(startAttendanceCamera).mockReturnValue(stopCamera);
  vi.mocked(watchCourseMembership).mockImplementation((_course, _uid, next) => {
    membership = next; next('member'); return () => {};
  });
  vi.mocked(watchAttendanceLive).mockImplementation((options) => {
    options.onState('connecting'); return stop;
  });
});
it('automatically shows a newly started session without reloading history', async () => {
  render(<CourseAttendance courseId="course" />);
  await waitForSubscription();
  expect(screen.queryByLabelText('教師提供的簽到碼')).toBeNull();
  await publish([]); expect(screen.getByText('還沒有點名紀錄')).toBeTruthy();
  await publish([session()]);
  expect(screen.getByLabelText('教師提供的簽到碼')).toBeTruthy();
  expect(loadCourseAttendance).toHaveBeenCalledTimes(1);
});
it('closes the active camera when the teacher ends the session remotely', async () => {
  render(<CourseAttendance courseId="course" />); await waitForSubscription();
  await publish([session()]); fireEvent.click(screen.getByRole('button', { name: '開啟相機掃碼' }));
  await publish([session({ active: false, endedAt: '2026-10-27T01:10:00Z' })]);
  expect(stopCamera).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: '確認簽到' })).toBeNull();
});
it('removes signatures and camera while offline, without fabricating a saved receipt', async () => {
  render(<CourseAttendance courseId="course" />); await waitForSubscription();
  await publish([session()]); fireEvent.click(screen.getByRole('button', { name: '開啟相機掃碼' }));
  await act(async () => liveSubscription().onState('offline'));
  expect(stopCamera).toHaveBeenCalledTimes(1);
  expect(screen.getByText('目前離線，尚未確認出席狀態')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '確認簽到' })).toBeNull();
  expect(screen.queryByText(/已簽到 ·/)).toBeNull();
});
it('updates the student after an instructor correction with no manual refresh', async () => {
  render(<CourseAttendance courseId="course" />); await waitForSubscription();
  await publish([session()]); await publish([session({ active: false, ownStatus: 'excused' })]);
  expect(screen.getByText('本次課堂已登記請假。')).toBeTruthy();
  expect(loadCourseAttendance).toHaveBeenCalledTimes(1);
});
it('ignores an earlier manual load once a newer live session has arrived', async () => {
  render(<CourseAttendance courseId="course" />); await waitForSubscription(); await publish([]);
  let finish!: (result: Data) => void;
  vi.mocked(loadCourseAttendance).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  fireEvent.click(screen.getByRole('button', { name: '更新紀錄' }));
  await waitForSubscription(2);
  await publish([session()]); await act(async () => finish(data()));
  expect(screen.getByLabelText('教師提供的簽到碼')).toBeTruthy();
});
it('does not revive a revoked course via a late subscription callback', async () => {
  render(<CourseAttendance courseId="course" />); await waitForSubscription();
  await publish([session()]); const old = liveSubscription();
  await act(async () => membership(null));
  await act(async () => { old.onSessions([session()]); old.onState('live'); });
  expect(screen.queryByLabelText('教師提供的簽到碼')).toBeNull();
  expect(stop).toHaveBeenCalled();
});
it('keeps errors recoverable through the existing refresh action', async () => {
  render(<CourseAttendance courseId="course" />); await waitForSubscription();
  await act(async () => liveSubscription().onState('error'));
  expect(screen.getByText('課堂同步暫時中斷')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '更新紀錄' }));
  await waitForSubscription(2);
  await publish([session()]); expect(screen.getByLabelText('教師提供的簽到碼')).toBeTruthy();
});
it('updates teacher counts without reading the complete class register', async () => {
  user.uid = 'teacher'; vi.mocked(loadCourseAttendance).mockResolvedValue({ ...data(), canStart: true, canReadRoster: true });
  render(<CourseAttendance courseId="course" audience="teacher" />); await waitForSubscription();
  expect(liveSubscription().canReadRoster).toBe(true);
  await publish([session({ attendeeCount: 40 })]);
  expect(screen.getAllByText('40')).toHaveLength(1);
  expect(screen.queryByText('已保存的點名')).toBeNull();
  expect(screen.queryByText(/詳細名冊仍以各次查核時間為準/)).toBeNull();
  expect(loadCourseAttendance).toHaveBeenCalledTimes(1);
});

it('does not let a late successful submit hide a newer teacher-confirmed absence', async () => {
  let finish!: (result: { success: boolean; checkedInAt: string; alreadyJoined: boolean }) => void;
  vi.mocked(joinCourseAttendance).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  render(<CourseAttendance courseId="course" />); await waitForSubscription();
  await publish([session()]);
  fireEvent.change(screen.getByLabelText('教師提供的簽到碼'), { target: { value: 'teacher-code' } });
  fireEvent.click(screen.getByRole('button', { name: '確認簽到' }));
  await publish([session({ active: false, ownStatus: 'absent' })]);
  vi.mocked(loadCourseAttendance).mockResolvedValueOnce(data([session({ active: false, ownStatus: 'absent' })]));
  await act(async () => finish({ success: true, checkedInAt: '2026-10-27T01:02:00Z', alreadyJoined: false }));
  expect(screen.getByText('教師已登記本次缺席。如需更正，請聯絡授課教師。')).toBeTruthy();
  expect(screen.queryByText(/已簽到 ·/)).toBeNull();
});
it('restarts monitoring for a changed teacher role even when roster capabilities are unchanged', async () => {
  user.uid = 'teacher';
  vi.mocked(loadCourseAttendance).mockResolvedValue({ ...data(), canStart: true, canReadRoster: true });
  render(<CourseAttendance courseId="course" />); await waitForSubscription();
  await publish([]); const old = liveSubscription();
  await act(async () => membership('instructor'));
  await waitForSubscription(2);
  await act(async () => { old.onSessions([session({ attendeeCount: 99 })]); old.onState('live'); });
  expect(screen.queryByText('99')).toBeNull();
  await publish([session({ attendeeCount: 2 })]);
  expect(screen.getByText('課堂狀態已連線')).toBeTruthy();
});

it('never reuses a previous mount listener while the next initial read is pending', async () => {
  const first = render(<CourseAttendance courseId="course" />);
  await waitForSubscription();
  const old = liveSubscription();
  first.unmount();
  expect(stop).toHaveBeenCalledTimes(1);

  let finish!: (result: Data) => void;
  vi.mocked(loadCourseAttendance).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  render(<CourseAttendance courseId="course" />);
  expect(watchAttendanceLive).toHaveBeenCalledTimes(1);
  expect(screen.getByText('讀取點名紀錄…')).toBeTruthy();
  await act(async () => {
    old.onSessions([session({ active: false, ownStatus: 'excused' })]);
    old.onState('live');
  });
  expect(screen.queryByText('本次課堂已登記請假。')).toBeNull();
  expect(screen.queryByLabelText('教師提供的簽到碼')).toBeNull();

  await act(async () => finish(data()));
  await waitForSubscription(2);
  expect(liveSubscription()).not.toBe(old);
  await publish([session({ active: false, ownStatus: 'excused' })]);
  expect(screen.getByText('本次課堂已登記請假。')).toBeTruthy();
  expect(loadCourseAttendance).toHaveBeenCalledTimes(2);
});

it('cannot publish through a callback retained by a previous test', () => {
  expect(watchAttendanceLive).not.toHaveBeenCalled();
  expect(liveSubscription).toThrow('The current test has not established a live attendance subscription');
});

describe('replacing active sessions is bound to the complete server summary', () => {
  const teacherData = (rows: AttendanceSession[]): Data => ({ ...data(rows), canStart: true, canReadRoster: true });
  const a = session({ id: 'session-a', teacherId: 'teacher-a' });
  const b = session({ id: 'session-b', teacherId: 'teacher-b', startedAt: '2026-10-27T02:00:00Z' });
  const started = { success: true, sessionId: 'new', active: true, qrToken: 't', qrExpiresAt: '2099-01-01T00:00:00Z' };
  type Summary = Awaited<ReturnType<typeof listActiveAttendanceSessions>>;
  const summaryOf = (ids: string[]): Summary => ({
    success: true, total: ids.length, complete: true, limit: 50, blocked: null,
    sessions: ids.map((id) => ({
      id, schemaVersion: id === 'legacy' ? 1 : 2, startedAt: id === 'legacy' ? null : '2026-10-27T01:00:00Z',
      teacherId: 'teacher-a', teacherName: null, title: null, own: false, status: 'ok' as const,
    })),
  });
  async function openAs(rows: AttendanceSession[], serverIds = rows.filter((row) => row.active).map((row) => row.id)) {
    user.uid = 'replacement';
    vi.mocked(loadCourseAttendance).mockResolvedValue(teacherData(rows));
    vi.mocked(listActiveAttendanceSessions).mockResolvedValue(summaryOf(serverIds));
    render(<CourseAttendance courseId="course" />);
    await waitForSubscription();
    await publish(rows);
  }

  it.each([
    ['A ended and B opened', [{ ...a, active: false, endedAt: '2026-10-27T02:00:00Z' }, b], ['session-b']],
    ['B opened next to A', [a, b], ['session-a', 'session-b']],
  ])('invalidates a confirmation of A when %s, then binds the re-check', async (_label, next, expected) => {
    await openAs([a]);
    fireEvent.click(screen.getByRole('button', { name: '開啟點名' }));
    await screen.findByRole('heading', { name: '確認結束舊場並開始點名' });
    await publish(next as AttendanceSession[]);
    expect(screen.queryByRole('heading', { name: '確認結束舊場並開始點名' })).toBeNull();
    expect(screen.getByRole('heading', { name: '進行中的場次已變更，請重新確認' })).toBeTruthy();
    expect(startCourseAttendance).not.toHaveBeenCalled();
    vi.mocked(listActiveAttendanceSessions).mockResolvedValue(summaryOf(expected));
    vi.mocked(startCourseAttendance).mockResolvedValue(started);
    fireEvent.click(screen.getByRole('button', { name: '重新確認' }));
    fireEvent.click(await screen.findByRole('button', { name: `結束 ${expected.length} 場並開始` }));
    await screen.findByRole('heading', { name: '點名已開始' });
    expect(startCourseAttendance).toHaveBeenCalledTimes(1);
    expect(vi.mocked(startCourseAttendance).mock.calls[0][2]).toEqual(expected);
  });

  it('sends the empty set the server reported, and a server mismatch requires a new summary and key', async () => {
    await openAs([]);
    vi.mocked(startCourseAttendance).mockRejectedValueOnce({ code: 'functions/aborted' });
    fireEvent.click(screen.getByRole('button', { name: '開啟點名' }));
    await screen.findByRole('heading', { name: '進行中的場次已變更，請重新確認' });
    expect(vi.mocked(startCourseAttendance).mock.calls[0][2]).toEqual([]);
    expect(screen.queryByRole('heading', { name: '點名已開始' })).toBeNull();
    await publish([b]);
    vi.mocked(listActiveAttendanceSessions).mockResolvedValue(summaryOf(['session-b']));
    vi.mocked(startCourseAttendance).mockResolvedValue(started);
    fireEvent.click(screen.getByRole('button', { name: '重新確認' }));
    fireEvent.click(await screen.findByRole('button', { name: '結束 1 場並開始' }));
    await screen.findByRole('heading', { name: '點名已開始' });
    const [first, second] = vi.mocked(startCourseAttendance).mock.calls;
    expect(second[2]).toEqual(['session-b']);
    expect(second[1]).not.toBe(first[1]);
    expect(listActiveAttendanceSessions).toHaveBeenCalledTimes(2);
  });

  it('asks to confirm a hidden legacy session the history list does not show, instead of starting blind', async () => {
    await openAs([], ['legacy']);
    vi.mocked(startCourseAttendance).mockResolvedValue(started);
    fireEvent.click(screen.getByRole('button', { name: '開啟點名' }));
    await screen.findByRole('heading', { name: '確認結束舊場並開始點名' });
    expect(startCourseAttendance).not.toHaveBeenCalled();
    expect(screen.getByRole('list', { name: '進行中的點名' }).textContent).toContain('開始時間不明');
    fireEvent.click(screen.getByRole('button', { name: '結束 1 場並開始' }));
    await screen.findByRole('heading', { name: '點名已開始' });
    expect(vi.mocked(startCourseAttendance).mock.calls[0][2]).toEqual(['legacy']);
  });

  it('retries an unconfirmed start with the same key and the same confirmed sessions', async () => {
    await openAs([a]);
    vi.mocked(startCourseAttendance).mockRejectedValueOnce(new Error('connection lost'));
    fireEvent.click(screen.getByRole('button', { name: '開啟點名' }));
    fireEvent.click(await screen.findByRole('button', { name: '結束 1 場並開始' }));
    await screen.findByRole('heading', { name: '開始課堂點名未完成' });
    vi.mocked(startCourseAttendance).mockResolvedValue(started);
    fireEvent.click(screen.getByRole('button', { name: '開啟點名' }));
    fireEvent.click(await screen.findByRole('button', { name: '結束 1 場並開始' }));
    await screen.findByRole('heading', { name: '點名已開始' });
    const [first, second] = vi.mocked(startCourseAttendance).mock.calls;
    expect(second[1]).toBe(first[1]);
    expect(second[2]).toEqual(['session-a']);
  });
});
