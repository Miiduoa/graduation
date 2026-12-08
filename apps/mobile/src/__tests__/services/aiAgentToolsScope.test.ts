import type { PostLoginContext } from '../../data/postLoginTypes';
import { getDataSource, hasDataSource } from '../../data/source';
import { executeTool } from '../../services/aiAgentTools';
import { executeToolStandard } from '../../services/aiToolRegistry';
import { getInMemoryPostLoginContext } from '../../services/postLoginContextHolder';
import { bindVerifiedSchoolAiScope } from '../../services/verifiedSchoolAiScope';

jest.mock('../../services/postLoginContextHolder', () => ({ getInMemoryPostLoginContext: jest.fn() }));
jest.mock('../../data/source', () => ({ hasDataSource: jest.fn(), getDataSource: jest.fn() }));
jest.mock('../../firebase', () => ({
  getFirebaseApp: jest.fn(), getFunctionsInstance: jest.fn(), getCloudFunctionRegion: jest.fn(),
}));
jest.mock('firebase/functions', () => ({ httpsCallable: jest.fn() }));
jest.mock('../../data/puAIAgentData', () => ({ distillLearnedSkillFromToolSuccess: jest.fn() }));
jest.mock('../../data/puDiningCatalog', () => ({}));
jest.mock('../../services/recommendLunch', () => ({}));
jest.mock('../../services/aiSemanticReasoner', () => ({}));
jest.mock('../../services/aiActiveLearning', () => ({}));
jest.mock('../../services/demoOrdering', () => ({}));
jest.mock('../../data/demoCoursesMock', () => ({}));
jest.mock('../../data/demoUserStories', () => ({}));
jest.mock('../../services/roleEventTargets', () => ({}));
jest.mock('../../services/demoStore', () => ({}));
jest.mock('../../services/roleEventBus', () => ({}));
jest.mock('../../services/demoLeaveReview', () => ({}));
jest.mock('../../services/demoMessageAgent', () => ({}));
jest.mock('../../services/supabaseLmsCache', () => ({
  getAnyCachedCourses: jest.fn(), getAnyCachedGrades: jest.fn(),
  getAnyCachedAnnouncements: jest.fn(), getAnyCachedStudentInfo: jest.fn(),
  getAnyCachedTCCourses: jest.fn(), getAnyCachedTCActivities: jest.fn(),
  getAnyCachedTCAttendance: jest.fn(), getAnyCachedTCTodos: jest.fn(),
  getAnyCachedTCExams: jest.fn(), getAnyCachedTCScoreItems: jest.fn(),
  getAnyCachedTCHomeworkActivities: jest.fn(), getAnyCachedTCDiscussions: jest.fn(),
  getAnyCachedTCMaterials: jest.fn(), getAnyCachedTCCourseMembers: jest.fn(),
  getAnyCachedTCCourseAnnouncements: jest.fn(),
}));

const cache = jest.requireMock('../../services/supabaseLmsCache') as Record<string, jest.Mock>;
const dataSource = {
  listCourses: jest.fn(), listGrades: jest.fn(), getGPA: jest.fn(), listInboxTasks: jest.fn(),
  listAnnouncements: jest.fn(), listEvents: jest.fn(), listNotifications: jest.fn(),
  listCalendarEvents: jest.fn(), createLeaveRequest: jest.fn(), createCalendarEvent: jest.fn(),
};
const identity = { userId: 'owner-a', schoolId: 'pu' };
const schoolTools = [
  'query_courses', 'query_grades', 'query_assignments', 'query_attendance',
  'query_student_info', 'analyze_credits', 'predict_gpa', 'comprehensive_analysis',
  'query_exams', 'query_score_items', 'query_discussions', 'query_materials',
  'query_course_members', 'query_homework_detail', 'query_course_announcements',
];
const courseCacheQueries = [
  {
    tool: 'query_exams', reader: 'getAnyCachedTCExams',
    first: { title: '期中考', start_time: null, end_time: null },
    second: { title: '期末考', start_time: '09:00', end_time: '10:00', is_closed: true },
    summary: '考試列表:\n1. 期中考（未定 ~ 未定）\n2. 期末考（09:00 ~ 10:00）[已結束]',
    selectedSummary: '考試列表:\n1. 期中考（未定 ~ 未定）',
    uncachedSummary: '暫無考試資料。', emptySummary: '目前沒有考試。',
  },
  {
    tool: 'query_score_items', reader: 'getAnyCachedTCScoreItems',
    first: { name: '平時成績', percentage: null }, second: { name: '期末成績', percentage: 60 },
    summary: '評分項目:\n• 平時成績（0%）\n• 期末成績（60%）',
    selectedSummary: '評分項目:\n• 平時成績（0%）',
    uncachedSummary: '暫無評分項目資料。', emptySummary: '目前沒有評分項目。',
  },
  {
    tool: 'query_discussions', reader: 'getAnyCachedTCDiscussions',
    first: { title: '課程問答', post_count: null },
    second: { title: '小組討論', post_count: 3, is_locked: true },
    summary: '討論區:\n• 課程問答（0 篇貼文）\n• 小組討論（3 篇貼文）[已鎖定]',
    selectedSummary: '討論區:\n• 課程問答（0 篇貼文）',
    uncachedSummary: '暫無討論區資料。', emptySummary: '目前沒有討論區。',
  },
  {
    tool: 'query_materials', reader: 'getAnyCachedTCMaterials',
    first: { title: null, file_name: '講義.pdf', type: null },
    second: { title: null, file_name: null, type: 'video' },
    summary: '教材列表:\n• 講義.pdf（file）\n• 未命名（video）',
    selectedSummary: '教材列表:\n• 講義.pdf（file）',
    uncachedSummary: '暫無教材資料。', emptySummary: '目前沒有教材。',
  },
  {
    tool: 'query_homework_detail', reader: 'getAnyCachedTCHomeworkActivities',
    first: { title: '期中作業', homework_submissions: [{}], is_closed: true, end_time: '2026-12-08T12:30:00Z' },
    second: { title: '期末作業', homework_submissions: [], is_closed: true, end_time: null },
    summary: '作業詳情:\n✓已繳 期中作業（截止: 2026-12-08 12:30）\n✗已截止 期末作業',
    selectedSummary: '作業詳情:\n✓已繳 期中作業（截止: 2026-12-08 12:30）',
    uncachedSummary: '暫無作業活動資料。', emptySummary: '目前沒有作業。',
  },
  {
    tool: 'query_course_announcements', reader: 'getAnyCachedTCCourseAnnouncements',
    first: { title: '上課通知', created_at: '2026-12-07T09:00:00Z' },
    second: { title: '補課通知', created_at: null },
    summary: '課程公告:\n• 上課通知（2026-12-07）\n• 補課通知',
    selectedSummary: '課程公告:\n• 上課通知（2026-12-07）',
    uncachedSummary: '暫無課程公告。', emptySummary: '目前沒有課程公告。',
  },
];
let currentSession: object;

function bindLogin(userId = identity.userId) {
  const context: PostLoginContext = {
    uid: userId, schoolId: 'pu', origin: 'verified-school-login',
    roles: {
      primaryRole: 'student', subRoles: [], source: 'firestore',
      flags: { isStudent: true, isTeacher: false, isDeptAdmin: false, isAdmin: false },
    },
    latestAnnouncements: [], partialErrors: [], builtAt: '2026-11-06T00:00:00.000Z',
  };
  currentSession = {};
  const session = currentSession;
  jest.mocked(getInMemoryPostLoginContext).mockReturnValue(context);
  bindVerifiedSchoolAiScope(context, () => {
    if (currentSession !== session) throw new Error('school session changed');
  });
}

beforeEach(() => {
  jest.resetAllMocks();
  for (const reader of Object.values(cache)) reader.mockResolvedValue(null);
  for (const method of Object.values(dataSource)) method.mockResolvedValue([]);
  dataSource.getGPA.mockResolvedValue(null);
  jest.mocked(hasDataSource).mockReturnValue(false);
  jest.mocked(getDataSource).mockReturnValue(dataSource as unknown as ReturnType<typeof getDataSource>);
  bindLogin();
});
afterEach(() => jest.restoreAllMocks());

test.each(schoolTools)('%s never reads raw school caches for an unverified owner or campus', async (tool) => {
  for (const context of [
    { ...identity, schoolId: 'nthu' }, { ...identity, userId: 'owner-b' }, { schoolId: 'pu' },
  ]) {
    const result = await executeTool(tool, { courseId: '7', schoolId: 'pu', userId: 'owner-a' }, context);
    expect(result).toMatchObject({ success: false, error: 'school_scope_unverified' });
    expect(result.data).toBeUndefined();
  }
  jest.mocked(getInMemoryPostLoginContext).mockReturnValue(null);
  expect(await executeTool(tool, { courseId: '7' }, identity)).toMatchObject({
    success: false, error: 'school_scope_unverified',
  });
  for (const reader of Object.values(cache)) expect(reader).not.toHaveBeenCalled();
});

test.each(schoolTools)('%s remains available to the matching verified school login', async (tool) => {
  expect(await executeTool(tool, { courseId: '7' }, identity)).toMatchObject({ success: true });
  expect(Object.values(cache).some(reader => reader.mock.calls.length > 0)).toBe(true);
});

test('returns the verified owner course data', async () => {
  cache.getAnyCachedTCCourses.mockResolvedValue([{ id: 7, name: '本人的正式課程' }]);
  const result = await executeTool('query_courses', {}, identity);
  expect(result.success).toBe(true);
  expect(result.summary).toContain('本人的正式課程');
});

test.each(courseCacheQueries)('$tool preserves cached rows, course filtering and its response summary', async (query) => {
  const first = Object.freeze({ ...query.first, id: 1, courseId: 999, details: { source: 'cache' } });
  const second = Object.freeze({ ...query.second, id: 2 });
  const rows = Object.freeze({ 9: [second], 7: [first] });
  cache[query.reader].mockResolvedValue(rows);

  const all = { success: true, data: [{ ...first, courseId: 7 }, { ...second, courseId: 9 }], summary: query.summary };
  expect(await executeTool(query.tool, {}, identity)).toEqual(all);
  expect(await executeTool(query.tool, { courseId: '' }, identity)).toEqual(all);
  expect(await executeTool(query.tool, { courseId: '7' }, identity)).toEqual({
    success: true, data: [{ ...first, courseId: 7 }], summary: query.selectedSummary,
  });
  // Cache lookup uses the original key; only the returned courseId becomes a number.
  expect(await executeTool(query.tool, { courseId: '07' }, identity)).toEqual({
    success: true, data: [], summary: query.emptySummary,
  });
  expect(rows[7][0].courseId).toBe(999);
});

test.each(courseCacheQueries)('$tool distinguishes an unavailable cache from an empty course list', async (query) => {
  cache[query.reader].mockResolvedValue(null);
  expect(await executeTool(query.tool, {}, identity)).toEqual({
    success: true, data: null, summary: query.uncachedSummary,
  });
  for (const rows of [{}, { 7: [] }]) {
    cache[query.reader].mockResolvedValue(rows);
    expect(await executeTool(query.tool, {}, identity)).toEqual({
      success: true, data: [], summary: query.emptySummary,
    });
  }
});

test('course announcements keep every row but summarize at most ten', async () => {
  const announcements = Array.from({ length: 12 }, (_, id) => ({ id, title: `公告 ${id + 1}` }));
  cache.getAnyCachedTCCourseAnnouncements.mockResolvedValue({ 7: announcements });
  expect(await executeTool('query_course_announcements', { courseId: '7' }, identity)).toEqual({
    success: true,
    data: announcements.map((row) => ({ ...row, courseId: 7 })),
    summary: '課程公告:\n• 公告 1\n• 公告 2\n• 公告 3\n• 公告 4\n• 公告 5\n• 公告 6\n• 公告 7\n• 公告 8\n• 公告 9\n• 公告 10',
  });
});

test('keeps non-PU scoped DataSource courses, grades and assignments available', async () => {
  jest.mocked(hasDataSource).mockReturnValue(true);
  dataSource.listCourses.mockResolvedValue([{ id: 'nthu-course', name: '清大課程' }]);
  dataSource.listGrades.mockResolvedValue([{ id: 'nthu-grade', courseName: '清大課程', score: 85 }]);
  dataSource.listInboxTasks.mockResolvedValue([
    { id: 'nthu-task', title: '清大作業', kind: 'assignment', preferredIntent: 'submit', groupName: '清大課程' },
  ]);
  const context = { userId: 'platform-student', schoolId: 'nthu' };
  for (const tool of ['query_courses', 'query_grades', 'query_assignments']) {
    expect(await executeToolStandard(tool, {}, context)).toMatchObject({ success: true });
  }
  expect(dataSource.listCourses).toHaveBeenCalledWith('nthu');
  expect(dataSource.listGrades).toHaveBeenCalledWith('platform-student', undefined, 'nthu');
  expect(dataSource.listInboxTasks).toHaveBeenCalledWith('platform-student', 'nthu');
  for (const reader of Object.values(cache)) expect(reader).not.toHaveBeenCalled();
});

test('allows a guest to query the selected campus through its scoped DataSource', async () => {
  jest.mocked(hasDataSource).mockReturnValue(true);
  dataSource.listCourses.mockResolvedValue([{ id: 'guest-course', name: '訪客個人課程' }]);
  const result = await executeToolStandard('query_courses', {}, { schoolId: 'nthu' });
  expect(result.success).toBe(true);
  expect(result.summary).toContain('訪客個人課程');
  expect(dataSource.listCourses).toHaveBeenCalledWith('nthu');
  for (const reader of Object.values(cache)) expect(reader).not.toHaveBeenCalled();
});

test('keeps an empty day valid when the scoped course source has other courses', async () => {
  jest.mocked(hasDataSource).mockReturnValue(true);
  dataSource.listCourses.mockResolvedValue([
    { id: 'other-day', name: '其他天的課', dayOfWeek: (new Date().getDay() + 1) % 7 },
  ]);
  const result = await executeTool('query_courses', { filter: 'today' }, { schoolId: 'nthu' });
  expect(result).toMatchObject({ success: true, data: [], summary: '今天沒有課程' });
});

test('keeps completed scoped tasks valid when no pending task remains', async () => {
  jest.mocked(hasDataSource).mockReturnValue(true);
  dataSource.listInboxTasks.mockResolvedValue([
    { id: 'done-task', title: '已完成作業', kind: 'assignment', preferredIntent: 'read' },
  ]);
  const result = await executeTool('query_assignments', { status: 'pending' }, { userId: 'student', schoolId: 'nthu' });
  expect(result).toMatchObject({ success: true, data: [], summary: '目前沒有待處理的作業或任務。' });
});

test('reports missing school verification as a recoverable registry precondition', async () => {
  const result = await executeToolStandard('query_grades', {}, { userId: 'owner-b', schoolId: 'nthu' });
  expect(result).toMatchObject({ success: false, error: 'school_scope_unverified', errorCode: 'precondition_failed' });
  expect(result.summary).toContain('請確認校園與登入帳號');
  expect(result.data).toBeUndefined();
});

test.each(['session', 'logout', 'another-account', 'new-login'])('discards late courses after %s and stops further raw reads', async (change) => {
  let finish!: (value: unknown) => void;
  cache.getAnyCachedTCCourses.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const pending = executeTool('query_courses', {}, identity);
  if (change === 'session') currentSession = {};
  if (change === 'logout') jest.mocked(getInMemoryPostLoginContext).mockReturnValue(null);
  if (change === 'another-account') bindLogin('owner-b');
  if (change === 'new-login') bindLogin();
  finish([{ id: 7, name: '舊帳號的私人課程' }]);
  const result = await pending;
  expect(result).toMatchObject({ success: false, error: 'school_scope_unverified' });
  expect(JSON.stringify(result)).not.toContain('舊帳號的私人課程');
  expect(cache.getAnyCachedCourses).not.toHaveBeenCalled();
  expect(dataSource.listCourses).not.toHaveBeenCalled();
});

test('discards an old owner exception before returning or logging its contents', async () => {
  const warning = jest.spyOn(console, 'warn').mockImplementation(() => {});
  let reject!: (reason: Error) => void;
  cache.getAnyCachedGrades.mockImplementationOnce(() => new Promise((_resolve, fail) => { reject = fail; }));
  const pending = executeTool('query_grades', {}, identity);
  bindLogin('owner-b');
  reject(new Error('舊帳號的私人學號及成績'));
  const result = await pending;
  expect(result).toMatchObject({ success: false, error: 'school_scope_unverified' });
  expect(JSON.stringify(result)).not.toContain('舊帳號的私人學號及成績');
  expect(warning).not.toHaveBeenCalled();
});

test('keeps other-campus announcements and events available without the PU cache', async () => {
  jest.mocked(hasDataSource).mockReturnValue(true);
  dataSource.listAnnouncements.mockResolvedValue([{ id: 'notice', title: '清大公告' }]);
  dataSource.listEvents.mockResolvedValue([{ id: 'event', title: '清大活動' }]);
  const context = { schoolId: 'nthu' };
  expect((await executeTool('query_announcements', {}, context)).summary).toContain('清大公告');
  expect((await executeTool('query_events', {}, context)).summary).toContain('清大活動');
  expect(dataSource.listAnnouncements).toHaveBeenCalledWith('nthu');
  expect(dataSource.listEvents).toHaveBeenCalledWith('nthu');
  for (const reader of Object.values(cache)) expect(reader).not.toHaveBeenCalled();
});

test('daily briefing uses the protected entrypoints when a campus has no verified school login', async () => {
  const result = await executeTool('daily_briefing', {}, { userId: 'platform-student', schoolId: 'nthu' });
  expect(result.summary).toContain('學校資料尚未驗證');
  for (const reader of Object.values(cache)) expect(reader).not.toHaveBeenCalled();
});

test('discards a complete briefing after the account changes during its last pending source', async () => {
  jest.mocked(hasDataSource).mockReturnValue(true);
  let finish!: (value: unknown) => void;
  dataSource.listCalendarEvents.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const pending = executeTool('daily_briefing', {}, identity);
  bindLogin('owner-b');
  finish([{ id: 'private-event', title: '舊帳號的私人行程' }]);
  const result = await pending;
  expect(result).toMatchObject({ success: false, error: 'school_scope_unverified' });
  expect(JSON.stringify(result)).not.toContain('舊帳號的私人行程');
});

test.each(['resolve', 'reject'])('does not submit a leave request after its old course lookup %s', async (outcome) => {
  jest.mocked(hasDataSource).mockReturnValue(true);
  let finish!: (value: unknown) => void;
  let reject!: (reason: Error) => void;
  cache.getAnyCachedCourses.mockImplementationOnce(() => new Promise((resolve, fail) => { finish = resolve; reject = fail; }));
  const pending = executeTool('request_leave', { date: '2026-11-06' }, identity);
  bindLogin('owner-b');
  if (outcome === 'resolve') finish([{ id: 7, name: '舊帳號的私人課程', dayOfWeek: 5 }]);
  else reject(new Error('舊帳號的私人錯誤'));
  expect(await pending).toMatchObject({ success: false, error: 'school_scope_unverified' });
  expect(dataSource.listCourses).not.toHaveBeenCalled();
  expect(dataSource.createLeaveRequest).not.toHaveBeenCalled();
  expect(dataSource.createCalendarEvent).not.toHaveBeenCalled();
});

test('a missing school session cannot turn an unavailable leave timetable into a free day', async () => {
  expect(await executeTool('request_leave', { date: '2026-11-06' }, { userId: 'platform-student', schoolId: 'nthu' }))
    .toMatchObject({ success: false, error: 'school_scope_unverified' });
  expect(cache.getAnyCachedCourses).not.toHaveBeenCalled();
});
