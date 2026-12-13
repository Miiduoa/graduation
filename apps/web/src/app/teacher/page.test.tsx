import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import type { TeacherOverview } from '@/lib/teacherOverview';
import TeacherOverviewPage from './page';
import type { PersonalImportRecord } from '@campus/shared';
import { attendanceStartHref, courseToolHref } from '@/lib/teacherDesk';

const grading = vi.hoisted(() => ({ load: vi.fn(), publish: vi.fn() }));
vi.mock('@/lib/teacherAssignments', async original => ({
  ...await original<typeof import('@/lib/teacherAssignments')>(),
  loadTeacherSubmissions: grading.load, publishSubmissionGrade: grading.publish,
}));

const requests = vi.hoisted(() => ({ appeals: vi.fn(), leaves: vi.fn(), enabled: false }));
const schedule = vi.hoisted(() => ({ schoolId: 'pu', imported: { records: [] as PersonalImportRecord[] },
  loaded: true, context: { loading: false, scope: { owner: 'school:teacher' } }, error: '', retry: vi.fn() }));
vi.mock('@/lib/usePersonalTodayRecords', () => ({ usePersonalTodayRecords: () => schedule }));
vi.mock('@/lib/firebase', () => ({ getAuth: () => ({ currentUser: auth.user }) }));
vi.mock('@/lib/timetable/store', () => ({ listTeacherAppeals: requests.appeals }));
vi.mock('@/lib/leaveRequests', () => ({ listLeaveReviewQueue: requests.leaves }));
vi.mock('@/lib/server/leaveWebApiEnabled', () => ({ isLeaveWebApiServerEnabled: () => requests.enabled }));

const auth = vi.hoisted(() => ({ user: { uid: 'teacher' } as { uid: string } | null, loading: false }));
const school = vi.hoisted(() => ({ selectedSchoolId: 'pu', selectedSchool: { name: '靜宜大學' }, loading: false, catalogStatus: 'ready' }));
const reader = vi.hoisted(() => ({ state: null as null | { status: string; data?: TeacherOverview; error?: string }, refresh: vi.fn() }));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => auth }));
vi.mock('@/components/SelectedSchoolProvider', () => ({ useSelectedSchool: () => school }));
vi.mock('@/lib/useTeacherOverview', () => ({ useTeacherOverview: () => reader }));
vi.mock('@/components/SiteShell', () => ({ SiteShell: ({ title, children }: { title?: string; children: React.ReactNode }) => <main>{title && <h1>{title}</h1>}{children}</main> }));
vi.mock('@/components/SchoolScopePlaceholder', () => ({ SchoolScopePlaceholder: () => <p>選擇校園</p> }));
vi.mock('@/components/SchoolAccountRequired', () => ({ SchoolAccountRequired: ({ returnUrl }: { returnUrl: string }) => <a href={returnUrl}>TronClass 登入</a> }));
const data: TeacherOverview = { partial: false, courses: [{ id: 'course-a', name: '資料庫管理', description: '', role: 'instructor', canStartAttendance: true,
  assignments: [{ id: 'work-a', title: '正規化練習', dueAt: '2026-12-14T10:00:00Z', pending: 3, partial: false }], sessions: [], partial: false }] };
beforeEach(() => {
  vi.clearAllMocks(); auth.user = { uid: 'teacher' }; auth.loading = false;
  school.selectedSchoolId = 'pu'; school.loading = false; school.catalogStatus = 'ready';
  reader.state = { status: 'ready', data: structuredClone(data) };
  requests.enabled = false;
  requests.appeals.mockImplementation(() => new Promise(() => {}));
  schedule.schoolId = 'pu'; schedule.imported.records = []; schedule.context.scope.owner = 'school:teacher';
});
it('shows confirmed totals and opens the exact assignment review with current campus', () => {
  render(<TeacherOverviewPage />);
  expect(screen.getByRole('heading', { name: '授課工作台' })).toBeTruthy();
  const table = screen.getByRole('table', { name: '授課課程' });
  expect(within(table).getByText('正規化練習')).toBeTruthy();
  expect(within(table).getByRole('link', { name: '資料庫管理・正規化練習：開始批改' }).getAttribute('href'))
    .toBe('/teacher/course/course-a?campus=pu&assignmentId=work-a');
  expect(screen.getByRole('link', { name: '資料庫管理：開始點名' }).getAttribute('href')).toBe('/teacher/course/course-a/attendance?campus=pu');
  expect(screen.getByRole('link', { name: '課務申訴審核' }).getAttribute('href')).toBe('/teacher/appeals?campus=pu');
  expect(screen.queryByText('接下來的課')).toBeNull(); expect(screen.queryByText('首次待批')).toBeNull();
});
it.each(['admin', 'moderator'])('only allows %s to view an exact active session, without start controls', role => {
  reader.state!.data!.courses[0] = { ...data.courses[0], role, canStartAttendance: false,
    sessions: [{ id: 'live-exact', startedAt: '2026-12-12T01:00:00Z', attendeeCount: 0 }] };
  render(<TeacherOverviewPage />);
  expect(screen.queryByRole('link', { name: '開始點名' })).toBeNull();
  expect(screen.queryByRole('link', { name: '資料庫管理：開始點名' })).toBeNull();
  expect(screen.getByRole('link', { name: '資料庫管理：查看這次點名' }).getAttribute('href'))
    .toBe('/teacher/course/course-a/attendance?campus=pu&sessionId=live-exact');
  expect(screen.getByText('已簽到 0 人')).toBeTruthy();
});
it('reports truncated coverage and lower-bound totals instead of pretending they are complete', () => {
  reader.state!.data!.partial = true;
  render(<TeacherOverviewPage />);
  expect(screen.getByRole('status').textContent).toContain('尚未完整取得');
  expect(screen.getByText('至少 3')).toBeTruthy(); expect(screen.getByText('待確認')).toBeTruthy();
});
it('keeps loading, read error and successful empty states distinct with a real retry', () => {
  reader.state = null;
  const view = render(<TeacherOverviewPage />);
  expect(screen.queryByRole('table')).toBeNull(); expect(screen.getByRole('status').textContent).toContain('正在確認');
  reader.state = { status: 'error', error: '目前無法讀取授課總覽。' }; view.rerender(<TeacherOverviewPage />);
  expect(screen.queryByText('0')).toBeNull(); expect(screen.getByRole('alert').textContent).toContain('無法讀取');
  fireEvent.click(screen.getByRole('button', { name: '重新讀取' })); expect(reader.refresh).toHaveBeenCalledTimes(1);
  reader.state = { status: 'ready', data: { courses: [], partial: false } }; view.rerender(<TeacherOverviewPage />);
  expect(screen.getByText('目前沒有可確認的授課課程。')).toBeTruthy();
  const nav = within(screen.getByRole('navigation', { name: '教學工作' }));
  expect(nav.getByRole('link', { name: '批閱工作台' }).getAttribute('href')).toBe('/classroom/review?campus=pu&courses=teaching');
  expect(nav.getByRole('link', { name: '課務申訴審核' }).getAttribute('href')).toBe('/teacher/appeals?campus=pu');
});
it('masks every protected action during school loading, logout or a platform-only identity', () => {
  const view = render(<TeacherOverviewPage />);
  school.loading = true; view.rerender(<TeacherOverviewPage />);
  expect(screen.queryByText('正規化練習')).toBeNull(); expect(screen.getByText('選擇校園')).toBeTruthy();
  school.loading = false; auth.user = null; view.rerender(<TeacherOverviewPage />);
  expect(screen.queryByText('正規化練習')).toBeNull(); expect(screen.getByText('TronClass 登入')).toBeTruthy();
  auth.user = { uid: 'cw_platform' }; view.rerender(<TeacherOverviewPage />);
  expect(screen.queryByRole('table')).toBeNull(); expect(screen.getByText('TronClass 登入')).toBeTruthy();
});

it.each(['pu', 'nthu'])('keeps teaching filters and the active campus when opening the review desk for %s', campus => {
  school.selectedSchoolId = campus;
  render(<TeacherOverviewPage />);
  const nav = within(screen.getByRole('navigation', { name: '教學工作' }));
  expect(nav.getByRole('link', { name: '授課課程' }).getAttribute('href'))
    .toBe(`/classroom?campus=${campus}&courses=teaching`);
  expect(nav.getByRole('link', { name: '批閱工作台' }).getAttribute('href'))
    .toBe(`/classroom/review?campus=${campus}&courses=teaching`);
  expect(screen.getByRole('link', { name: '課務申訴審核' }).getAttribute('href'))
    .toBe(`/teacher/appeals?campus=${campus}`);
});
it('keeps every assignment and prioritises pending reviews across courses, including duplicate assignment ids', () => {
  const courses = reader.state!.data!.courses;
  courses[0].assignments.push({ id: 'work-b', title: '索引練習', dueAt: null, pending: 0, partial: false });
  courses.push({ ...courses[0], id: 'course-b', name: '資料庫實習', assignments: [
    { id: 'work-a', title: '正規化練習', dueAt: null, pending: 8, partial: true },
    { id: 'work-c', title: '查詢實作', dueAt: null, pending: 0, partial: true },
    { id: 'work-d', title: '測試實作', dueAt: null, pending: 1, partial: false },
  ] });
  reader.state!.data!.partial = true;
  render(<TeacherOverviewPage />);
  const queue = within(screen.getByRole('table'));
  expect(queue.getAllByRole('row')).toHaveLength(6);
  expect(queue.getAllByRole('link', { name: /開始批改/ }).map(link => link.getAttribute('href'))).toEqual([
    '/teacher/course/course-b?campus=pu&assignmentId=work-a',
    '/teacher/course/course-a?campus=pu&assignmentId=work-a',
    '/teacher/course/course-b?campus=pu&assignmentId=work-d',
  ]);
  expect(queue.getByRole('link', { name: '資料庫管理・索引練習：查看繳交' }).getAttribute('href'))
    .toBe('/teacher/course/course-a?campus=pu&assignmentId=work-b');
  expect(queue.getByText('至少 8 份待批改')).toBeTruthy();
  expect(queue.getByText('收件待確認')).toBeTruthy();
  expect(queue.getByText('暫無待批改')).toBeTruthy();
  expect(screen.getByText('至少 12')).toBeTruthy();
  expect(screen.queryByText('已批改')).toBeNull();
});
it('switches all management tools without losing courses with no homework, and resets the choice on identity change', () => {
  const courses = reader.state!.data!.courses;
  courses.push({ ...courses[0], id: 'course-b', name: '網路', assignments: [] });
  const view = render(<TeacherOverviewPage />);
  expect(screen.getByRole('link', { name: '開啟點名' }).getAttribute('href')).toBe('#teacher-attendance');
  fireEvent.change(screen.getByRole('combobox', { name: '選擇授課課程' }), { target: { value: 'course-b' } });
  const tools = within(screen.getByRole('navigation', { name: '網路課程工具' }));
  for (const [name, suffix] of [['網路', ''], ['教材與單元', '/modules'], ['共同授課成員', '/members'],
    ['成績冊', '/gradebook'], ['測驗與題庫', '/quizzes']]) {
    expect(tools.getByRole('link', { name }).getAttribute('href')).toBe('/teacher/course/course-b' + suffix + '?campus=pu');
  }
  expect(screen.getByRole('link', { name: '網路：開始點名' }).getAttribute('href')).toBe('/teacher/course/course-b/attendance?campus=pu');
  auth.user = { uid: 'another-instructor' };
  view.rerender(<TeacherOverviewPage />);
  expect(screen.getByRole('navigation', { name: '資料庫管理課程工具' })).toBeTruthy();
});
it('never makes unsupported focus ids look like direct actions', () => {
  const course = reader.state!.data!.courses[0];
  course.assignments[0].id = 'bad#id';
  course.sessions = [{ id: 'bad?id', startedAt: null, attendeeCount: null }];
  render(<TeacherOverviewPage />);
  expect(screen.queryByRole('link', { name: /開始批改|查看這次點名|開始點名/ })).toBeNull();
  expect(screen.getByRole('link', { name: '資料庫管理・正規化練習：開啟課程' }).getAttribute('href'))
    .toBe('/teacher/course/course-a?campus=pu');
});
it('links today only by verified course id and campus, never by title or another identity', () => {
  const now = new Date(Date.now() + 8 * 3600_000);
  const record: PersonalImportRecord = {
    id: 'one', kind: 'timetable', title: '資料庫管理', schoolId: 'pu', linkedCourseId: 'course-a',
    academicYear: '115', semester: '1', dayOfWeek: now.getUTCDay() || 7, startTime: '10:10', endTime: '11:00',
    location: '主顧樓 306', className: '資管三 B', importedAt: '', batchId: '', source: { type: 'paste', line: 1, rawText: '' },
  };
  schedule.imported.records = [record, { ...record, id: 'two', linkedCourseId: 'course-c', location: '同名課程' },
    { ...record, id: 'three', schoolId: 'other', location: '其他校園' }];
  const view = render(<TeacherOverviewPage />);
  expect(screen.getByRole('link', { name: /10:10.*主顧樓 306/ }).getAttribute('href')).toBe('/teacher/course/course-a?campus=pu');
  expect(screen.queryByText(/同名課程|其他校園/)).toBeNull();
  schedule.context.scope.owner = 'platform:student';
  view.rerender(<TeacherOverviewPage />);
  expect(screen.queryByText(/主顧樓/)).toBeNull();
});
it('does not read disabled leave queues and never displays a late appeal from a previous campus', async () => {
  let resolve!: (data: unknown) => void;
  requests.appeals.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const view = render(<TeacherOverviewPage />);
  expect(screen.getByText('尚未開放')).toBeTruthy();
  expect(requests.leaves).not.toHaveBeenCalled();
  school.selectedSchoolId = 'nthu';
  view.rerender(<TeacherOverviewPage />);
  await act(async () => resolve({ courses: null, rows: [{ studentName: '甲生', status: 'pending' }] }));
  expect(screen.queryByText('甲生')).toBeNull();
  expect(screen.getByRole('link', { name: '請假核閱' }).getAttribute('href')).toBe('/leave/review?campus=nthu');
});
it('shows pending requests from independent queues and excludes closed items and private details', async () => {
  requests.enabled = true;
  requests.appeals.mockResolvedValue({ courses: null, rows: [
    { studentName: '已處理', status: 'approved' },
    { studentName: '申訴學生', status: 'reviewing', body: '私人內容' },
  ] });
  requests.leaves.mockResolvedValue([
    { studentName: '已撤回', status: 'withdrawn', courses: [{ reviewStatus: 'pending' }] },
    { studentName: '請假學生', status: 'partial', startDate: '2026-12-12', detail: '私人原因', courses: [{ reviewStatus: 'pending' }] },
  ]);
  render(<TeacherOverviewPage />);
  expect(await screen.findByText('申訴學生')).toBeTruthy();
  expect(await screen.findByText('請假學生・12/12')).toBeTruthy();
  expect(requests.leaves).toHaveBeenCalledWith('teacher', 'pu');
  expect(screen.queryByText(/已撤回|已處理|私人/)).toBeNull();
});

it('continues numerical grading across authorised courses even when assignment IDs repeat', async () => {
  const row = (uid: string, content: string, score: number | null = null) => ({
    uid, content, score, submittedAt: '2026-12-01T00:00:00.000Z', feedback: '', gradedAt: null,
    revisionCount: 0,
  });
  const records = new Map([
    ['course-a', [row('student-one', '甲班第一份'), row('student-two', '甲班第二份')]],
    ['course-b', [row('student-one', '乙班第一份')]],
  ]);
  reader.state!.data!.courses.push({ ...data.courses[0], id: 'course-b', name: '系統設計',
    assignments: [{ ...data.courses[0].assignments[0], pending: 1 }] });
  grading.load.mockImplementation(async ({ courseId }) => ({
    title: '練習', points: 100, submissions: structuredClone(records.get(courseId)),
  }));
  grading.publish.mockImplementation(async ({ courseId }, _assignment, uid, score) => {
    records.get(courseId)!.find(student => student.uid === uid)!.score = score;
  });
  const view = render(<TeacherOverviewPage />);
  fireEvent.click(screen.getByRole('button', { name: '逐份批改' }));
  await screen.findByText('甲班第一份');
  expect(screen.queryByText('甲班第二份')).toBeNull();
  const enterScore = (value: string) => fireEvent.change(screen.getByRole('spinbutton', { name: /分數/ }), { target: { value } });
  enterScore('0');
  fireEvent.click(screen.getByRole('button', { name: '暫存本次批改草稿' }));
  expect(grading.publish).not.toHaveBeenCalled();
  const select = screen.getByRole('combobox', { name: '選擇課程與作業' });
  fireEvent.change(select, { target: { value: JSON.stringify(['course-b', 'work-a']) } });
  await screen.findByText('乙班第一份');
  expect((screen.getByRole('spinbutton', { name: /分數/ }) as HTMLInputElement).value).toBe('');
  fireEvent.change(select, { target: { value: JSON.stringify(['course-a', 'work-a']) } });
  await screen.findByText('甲班第一份');
  expect((screen.getByRole('spinbutton', { name: /分數/ }) as HTMLInputElement).value).toBe('0');
  fireEvent.click(screen.getByRole('button', { name: '發布此筆評分' }));
  await screen.findByText('甲班第二份');
  enterScore('91');
  fireEvent.click(screen.getByRole('button', { name: '發布此筆評分' }));
  fireEvent.click(await screen.findByRole('button', { name: '下一份待批作業' }));
  await screen.findByText('乙班第一份');
  expect(within(screen.getByRole('region', { name: '逐份批改' })).getByRole('link', { name: '成績冊' }).getAttribute('href')).toBe('/teacher/course/course-b/gradebook?campus=pu');
  expect((screen.getByRole('spinbutton', { name: /分數/ }) as HTMLInputElement).value).toBe('');
  expect(grading.publish.mock.calls.map(([scope, assignment, uid, score]) => [scope.courseId, assignment, uid, score])).toEqual([
    ['course-a', 'work-a', 'student-one', 0], ['course-a', 'work-a', 'student-two', 91],
  ]);
  reader.state = { status: 'error', error: '授課權限已變更' };
  view.rerender(<TeacherOverviewPage />);
  expect(screen.queryByText('乙班第一份')).toBeNull();
  expect(screen.queryByRole('button', { name: '發布此筆評分' })).toBeNull();
});

it('chooses attendance and course-tool destinations from real courses only', () => {
  const course = { id: 'db', name: '資料庫系統', role: 'owner' };
  const two = [course, { id: 'sql', name: '查詢語法', role: 'instructor' }];
  expect(courseToolHref(two, 'quizzes')).toBe('/teacher/content?tool=quizzes');
  expect(attendanceStartHref(two, [], 0)).toBe('/teacher/attendance');
  expect(
    attendanceStartHref(
      two,
      [{ id: 'm', title: '查詢語法', location: '', startAt: 10, endAt: 20, courseId: 'sql' }],
      5,
    ),
  ).toBe('/teacher/course/sql/attendance');
  expect(
    attendanceStartHref(
      two,
      [{ id: 'm', title: '查詢語法', location: '', startAt: 10, endAt: 20, courseId: 'sql' }],
      30,
    ),
  ).toBe('/teacher/attendance');
});
