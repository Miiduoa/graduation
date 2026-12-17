import { classMeetingKey, type PersonalImportRecord } from '@campus/shared';
import type { NuniAssignment, NuniQuiz } from '@campus/shared/src/nuni';
import { askCampusAssistant } from '../../features/campusAssistant';
import { readAssistantTimetable } from '../../services/assistantTimetableSource';
import { nuniAssistantDataIntent } from '../../services/nuniAssistantDataRead';

const mockCallable = jest.fn();
let mockUid: string | null = null;
jest.mock('firebase/functions', () => ({ httpsCallable: jest.fn(() => mockCallable) }));
jest.mock('../../firebase', () => ({
  getAuthInstance: jest.fn(() => ({ currentUser: mockUid ? { uid: mockUid } : null })),
  getFunctionsInstance: jest.fn(() => ({})), isFirebaseMockMode: () => false,
}));
jest.mock('../../services/assistantTimetableSource', () => ({ readAssistantTimetable: jest.fn() }));
jest.mock('../../services/localLLMInference', () => ({
  localLLM: { getRuntimeAvailability: jest.fn(), generate: jest.fn() },
}));

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const accountId = 'pa_' + uuid(1);
const workspaceId = 'cw_' + uuid(1);
const checkedAt = '2026-11-12T03:00:00Z';
const record: PersonalImportRecord = {
  id: 'db', kind: 'timetable', schoolId: 'pu', title: '資料庫管理',
  academicYear: '115', semester: '1', dayOfWeek: 4, startTime: '13:10', endTime: '15:00',
  location: '任垣305', courseCode: 'MIS302', teacher: '張老師', className: '資管三甲',
  linkedCourseId: workspaceId, importedAt: checkedAt, batchId: 'fixture',
  source: { type: 'paste', line: 1, rawText: '不應出現在回答中的匯入原文' },
};
const source = (records = [record]) => ({ timetable: null, schoolId: 'pu', records, updatedAt: checkedAt });
const assignment = (n: number, fields: Partial<NuniAssignment> = {}): NuniAssignment => ({
  id: 'cwa_' + uuid(n), workspaceId, title: `資料模型作業 ${n}`, dueAt: '2026-11-13T23:59:00+08:00',
  createdAt: '2026-11-01T03:00:00Z', state: 'open', closedAt: null, mySubmission: null,
  instructions: '不應送給模型的作業全文', submissionCount: 0, unitId: null, unitTitle: null, ...fields,
});
const quiz = (n: number, fields: Partial<NuniQuiz> = {}): NuniQuiz => ({
  id: 'cwq_' + uuid(n), workspaceId, title: `資料庫測驗 ${n}`, dueAt: '2026-11-13T23:59:00+08:00',
  createdAt: '2026-11-01T03:00:00Z', state: 'open', closedAt: null, myResponse: null,
  prompt: '測驗題目不得放入清單', responseCount: 0, unitId: null, unitTitle: null, ...fields,
});
let quizzes: NuniQuiz[] = [];
const request = jest.fn();
const bffRequest = jest.fn();
const read = jest.mocked(readAssistantTimetable);
let current = true;
let platformCurrent = true;
const input = (content: string) => ({
  scope: { uid: '', schoolId: 'pu' },
  platformTimetable: { accountId, isCurrent: () => platformCurrent },
  courseworkRequests: { request, bffRequest },
  messages: [{ role: 'user' as const, content }], isCurrent: () => current, mode: 'device' as const,
});

beforeEach(() => {
  jest.clearAllMocks();
  jest.useFakeTimers({ now: Date.parse(checkedAt) });
  mockUid = null;
  quizzes = [];
  current = true; platformCurrent = true;
  read.mockResolvedValue(source());
  request.mockImplementation(async (path) => {
    if (path === 'class-workspaces') return { workspaces: [{ id: workspaceId, title: '資料庫管理', state: 'active', memberRole: 'student' }] };
    if (path === `class-workspaces/${workspaceId}`) return { id: workspaceId, title: '資料庫管理', state: 'active', memberRole: 'student' };
    if (path.endsWith('/quizzes')) return { quizzes };
    return { workspaceId, status: 'reviewed', membershipActive: true, memberRole: 'student', course: {
      id: 'ccd_' + uuid(1), version: 1, workspaceId, verification: 'administrator-reviewed',
      schoolId: 'pu', academicYear: '115', semester: '1', title: record.title,
      courseCode: record.courseCode, teacher: record.teacher, className: record.className,
    } };
  });
  bffRequest.mockResolvedValue({ assignments: [assignment(1)] });
});
afterEach(() => { jest.useRealTimers(); });

test.each(['今天有哪些課？', '幫我查今天的課表', '我今天要上什麼課？'])(
  '%s answers saved course names, clock times and rooms without opening a page', async (question) => {
    const result = await askCampusAssistant(input(question));
    expect(result.content).toContain('資料庫管理');
    expect(result.content).toContain('13:10–15:00');
    expect(result.content).toContain('任垣305');
    expect(result.serviceSelection).toBeUndefined();
    expect(result.route).toBeUndefined();
    expect(result.tool).toBe('platform-data');
    expect(read).toHaveBeenCalledWith('', 'pu', expect.objectContaining({ accountId }));
    expect(request).not.toHaveBeenCalled();
    expect(bffRequest).not.toHaveBeenCalled();
    expect(mockCallable).not.toHaveBeenCalled();
    expect(jest.requireMock('../../services/localLLMInference').localLLM.generate).not.toHaveBeenCalled();
  },
);

test('direct date summaries preserve saved cancellations and single-day room changes', async () => {
  const second = { ...record, id: 'networks', title: '網路管理', startTime: '15:10', endTime: '17:00' };
  read.mockResolvedValue(source([
    { ...record, classExceptions: [{ id: 'cancel-db', courseKey: classMeetingKey(record), original: record,
      originalDate: '2026-11-12', kind: 'cancel', createdAt: checkedAt }] },
    { ...second, classExceptions: [{ id: 'room-networks', courseKey: classMeetingKey(second), original: second,
      originalDate: '2026-11-12', kind: 'room', location: '新教室402', createdAt: checkedAt }] },
  ]));
  const result = await askCampusAssistant(input('今天有哪些課？'));
  expect(result.content).not.toContain('資料庫管理');
  expect(result.content).toContain('網路管理');
  expect(result.content).toContain('新教室402');
});

test('pending assignments use real scoped transports and receipts, including work beyond seven days', async () => {
  const submitted = assignment(2, { title: '已繳交項目' });
  submitted.mySubmission = { assignmentId: submitted.id, platformAccountId: accountId, displayName: '學生',
    body: '繳交內容不得輸出', state: 'submitted', submittedAt: checkedAt, teacherFeedback: null, reviewedAt: null };
  bffRequest.mockResolvedValue({ assignments: [submitted,
    assignment(3, { title: '已關閉項目', state: 'closed', closedAt: checkedAt }),
    assignment(4, { title: '期末專題', dueAt: '2026-12-20T23:59:00+08:00' }), assignment(1)] });
  const result = await askCampusAssistant(input('我還有哪些作業待交？'));
  expect(result.content).toContain('待交作業有 2 筆');
  expect(result.content).toContain('資料模型作業 1');
  expect(result.content).toContain('11/13');
  expect(result.content).toContain('期末專題');
  expect(result.content).toContain('另有 1 筆符合條件的作業未交且已關閉');
  expect(result.content).not.toMatch(/已繳交項目|已關閉項目|繳交內容|作業全文|匯入原文/);
  expect(result.serviceSelection).toBeUndefined();
  expect(bffRequest).toHaveBeenCalledWith(`class-workspaces/${workspaceId}/assignments`);
  expect(request).toHaveBeenCalledWith('course-access/workspace-course', { workspaceId, schoolId: 'pu' });
  expect(read).not.toHaveBeenCalled();
  expect(mockCallable).not.toHaveBeenCalled();
});

test.each(['我的作業交了嗎？', '資料模型作業 2 交了沒？', '我已經交了哪些作業？'])(
  '%s reads this account\'s own submission records in the one assistant, read only', async (question) => {
    const submitted = assignment(2);
    submitted.mySubmission = { assignmentId: submitted.id, platformAccountId: accountId, displayName: '學生',
      body: '繳交內容不得輸出', state: 'submitted', submittedAt: checkedAt, teacherFeedback: null, reviewedAt: null };
    bffRequest.mockResolvedValue({ assignments: [submitted, assignment(1)] });
    expect(nuniAssistantDataIntent(question)).toBe('receipts');
    const result = await askCampusAssistant(input(question));
    expect(result.tool).toBe('platform-data');
    expect(result.content).toContain('資料模型作業 2（資料庫管理）｜已交');
    expect(result.content).not.toMatch(/繳交內容|作業全文|匯入原文/);
    expect(bffRequest).toHaveBeenCalledWith(`class-workspaces/${workspaceId}/assignments`);
    expect(bffRequest.mock.calls.every(([path]) => !/submit/.test(String(path)))).toBe(true);
    expect(mockCallable).not.toHaveBeenCalled();
  },
);

test('a dated receipt question lists only that Taiwan day and status, as the old coursework helper did', async () => {
  const submitted = assignment(2, { title: '明天已交報告' });
  submitted.mySubmission = { assignmentId: submitted.id, platformAccountId: accountId, displayName: '學生',
    body: '繳交內容不得輸出', state: 'submitted', submittedAt: checkedAt, teacherFeedback: null, reviewedAt: null };
  bffRequest.mockResolvedValue({ assignments: [
    assignment(1, { title: '明天未交報告' }),
    submitted,
    assignment(3, { title: '下週未交報告', dueAt: '2026-11-18T23:59:00+08:00' }),
  ] });
  const question = '我明天還沒交的作業有哪些？';
  expect(nuniAssistantDataIntent(question)).toBe('receipts');
  const result = await askCampusAssistant(input(question));
  expect(result.content).toContain('明天未交報告（資料庫管理）｜這次沒看到繳交紀錄');
  expect(result.content).not.toContain('明天已交報告');
  expect(result.content).not.toContain('下週未交報告');
});

test('a submission question without a course or assignment name asks which one, instead of guessing', async () => {
  const result = await askCampusAssistant(input('這份交了嗎？'));
  expect(result.content).toContain('請提供課程或作業名稱');
});

test.each(['幫我交作業', '我要交作業'])('%s is not a receipt lookup', (question) => {
  expect(nuniAssistantDataIntent(question)).not.toBe('receipts');
});

test('a deadline lookup filters the authorized data by the requested Taiwan date', async () => {
  bffRequest.mockResolvedValue({ assignments: [
    assignment(1, { title: '明天截止' }),
    assignment(2, { title: '今天截止', dueAt: '2026-11-12T23:59:00+08:00' }),
    assignment(3, { title: '未填期限', dueAt: null }),
  ] });
  const result = await askCampusAssistant(input('明天有哪些作業要交？'));
  expect(result.content).toContain('待交作業有 1 筆');
  expect(result.content).toContain('明天截止');
  expect(result.content).not.toContain('今天截止');
  expect(result.content).toContain('另有 1 筆未提供截止時間');
  expect(result.courseworkList).toEqual({ owner: `nuni:${accountId}`, schoolId: 'pu', checkedAt: new Date(checkedAt).toISOString(),
    assignments: [{ id: assignment(1).id, title: '明天截止', courseName: '資料庫管理', dueAt: assignment(1).dueAt,
      source: { accountId, schoolId: 'pu', academicYear: '115', semester: '1', workspaceId, assignmentId: assignment(1).id } }],
  });
  expect(JSON.stringify(result.courseworkList)).not.toMatch(/作業全文|匯入原文|繳交內容/);
});

test('a direct assignment result can continue into the exact freshly checked source without looking up a class first', async () => {
  const first = await askCampusAssistant(input('明天有哪些作業要交？'));
  const next = await askCampusAssistant({ ...input('幫這份作業，找今天的半小時空堂。'), messages: [
    { role: 'assistant', ...first }, { role: 'user', content: '幫這份作業，找今天的半小時空堂。' },
  ] });
  expect(next.courseworkRead?.result).toMatchObject({ kind: 'assignments', workspace: { id: workspaceId } });
  expect(next.courseworkStudy).toEqual({ assignmentIds: [assignment(1).id], suggestTime: true, suggestDate: '2026-11-12' });
  expect(next.courseworkList).toBeUndefined();
  expect(bffRequest).toHaveBeenCalledTimes(3);
  expect(mockCallable).not.toHaveBeenCalled();
});

test('same-name direct results require selection before a fresh read, retaining the displayed order and requested day', async () => {
  bffRequest.mockResolvedValue({ assignments: [assignment(2, { title: '同名報告' }), assignment(1, { title: '同名報告' })] });
  const first = await askCampusAssistant(input('明天有哪些作業要交？'));
  const choose = await askCampusAssistant({ ...input('幫這份作業今天找半小時空堂'), messages: [
    { role: 'assistant', ...first }, { role: 'user', content: '幫這份作業今天找半小時空堂' },
  ] });
  expect(choose.courseworkRead).toBeUndefined();
  expect(choose.courseworkStudy?.assignmentIds).toHaveLength(2);
  expect(choose.content).toContain('要替哪一份');
  expect(bffRequest).toHaveBeenCalledTimes(1);
  const selectedId = choose.courseworkStudy!.assignmentIds[1];
  const second = await askCampusAssistant({ ...input('第二份'), messages: [
    { role: 'assistant', ...choose }, { role: 'user', content: '第二份' },
  ] });
  expect(second.courseworkStudy).toEqual({ assignmentIds: [selectedId], suggestTime: true, suggestDate: '2026-11-12' });
  expect(second.courseworkRead?.openedAssignmentId).toBe(selectedId);
  expect(bffRequest).toHaveBeenCalledTimes(3);
});

test('a direct result that becomes submitted is reread and cannot become a preparation preview', async () => {
  const first = await askCampusAssistant(input('明天有哪些作業要交？'));
  const submitted = assignment(1);
  submitted.mySubmission = { assignmentId: submitted.id, platformAccountId: accountId, displayName: '學生',
    body: '私人繳交內容', state: 'submitted', submittedAt: checkedAt, teacherFeedback: null, reviewedAt: null };
  bffRequest.mockResolvedValue({ assignments: [submitted] });
  const next = await askCampusAssistant({ ...input('幫這份作業找半小時空堂'), messages: [
    { role: 'assistant', ...first }, { role: 'user', content: '幫這份作業找半小時空堂' },
  ] });
  expect(next.courseworkRead).toBeUndefined();
  expect(next.courseworkStudy).toBeUndefined();
  expect(next.content).toMatch(/繳交|來源/);
});

test('a foreign account result cannot be selected or read through the current account', async () => {
  const first = await askCampusAssistant(input('明天有哪些作業要交？'));
  expect(first.courseworkList).toBeDefined();
  const next = await askCampusAssistant({ ...input('幫這份作業找半小時空堂'), messages: [
    { role: 'assistant', ...first, courseworkList: { ...first.courseworkList!, owner: 'nuni:another-account' } },
    { role: 'user', content: '幫這份作業找半小時空堂' },
  ] });
  expect(next.courseworkStudy).toBeUndefined();
  expect(next.courseworkList).toBeUndefined();
  expect(bffRequest).toHaveBeenCalledTimes(1);
});

test('structured coursework sources remain private even if a later model message omits the original tool label', async () => {
  const first = await askCampusAssistant(input('明天有哪些作業要交？'));
  mockUid = 'campus-a';
  mockCallable.mockResolvedValue({ data: { content: '一般回答', run: { status: 'completed' }, actions: [] } });
  await askCampusAssistant({ scope: { uid: mockUid, schoolId: 'pu' }, isCurrent: () => true, mode: 'campus',
    messages: [
      { role: 'user', content: '明天有哪些作業要交？' },
      { role: 'assistant', content: first.content, courseworkList: first.courseworkList },
      { role: 'user', content: '請解釋二分搜尋' },
    ],
  });
  expect(mockCallable).toHaveBeenCalledWith(expect.objectContaining({
    messages: [{ role: 'user', content: '請解釋二分搜尋' }],
  }));
});

test('denied student membership does not read assignment data or claim there are zero tasks', async () => {
  request.mockResolvedValue({ workspaces: [{ id: workspaceId, title: '資料庫管理', state: 'active', memberRole: 'owner-teacher' }] });
  const result = await askCampusAssistant(input('我有哪些待交作業？'));
  expect(bffRequest).not.toHaveBeenCalled();
  expect(result.content).toMatch(/無法|不能|尚未|沒有可讀取/);
  expect(result.content).not.toContain('待交作業有 0 筆');
});

test('an assignment source failure remains unavailable even when quizzes return successfully', async () => {
  bffRequest.mockRejectedValue(new Error('offline'));
  const result = await askCampusAssistant(input('我有哪些待交作業？'));
  expect(result.content).toMatch(/無法|不能|尚未/);
  expect(result.content).not.toContain('待交作業有 0 筆');
});

test.each(['scope', 'platform'] as const)('late personal reads after a %s change are discarded', async (kind) => {
  let finish!: (value: ReturnType<typeof source>) => void;
  read.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const pending = askCampusAssistant(input('今天有哪些課？'));
  await Promise.resolve();
  if (kind === 'scope') current = false;
  else platformCurrent = false;
  finish(source());
  await expect(pending).rejects.toMatchObject({ code: 'session-changed' });
});

test('cancelling a direct lookup settles without waiting for its storage read', async () => {
  const controller = new AbortController();
  let finish!: (value: ReturnType<typeof source>) => void;
  read.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
  const pending = askCampusAssistant({ ...input('今天有哪些課？'), signal: controller.signal });
  await Promise.resolve();
  controller.abort();
  await expect(pending).rejects.toMatchObject({ code: 'cancelled' });
  finish(source());
});

test.each(['幫我修改課表', '幫我交作業', '把我的課表分享給同學', '關閉課表提醒', '請幫我安排明天讀書', '解釋作業系統是什麼'])(
  '%s is not swallowed by the read-only lookup', (question) => {
    expect(nuniAssistantDataIntent(question)).toBeNull();
  },
);

test('unsupported calendar ranges stay with the existing workflow without reading another date', async () => {
  expect(nuniAssistantDataIntent('下下週的課表有哪些？')).toBeNull();
  const result = await askCampusAssistant(input('下下週的課表有哪些？'));
  expect(result.tool).not.toBe('platform-data');
  expect(read).not.toHaveBeenCalled();
});

test.each([null, { ...source(), schoolId: 'nthu' }])('missing or wrong-school saved data does not become a free day', async (saved) => {
  read.mockResolvedValue(saved);
  const result = await askCampusAssistant(input('今天有哪些課？'));
  expect(result.content).toContain('沒有可核對');
  expect(result.content).not.toContain('沒有排課');
  expect(result.content).not.toContain('資料庫管理');
});

test('platform data and its preceding request are not forwarded to a later cloud model', async () => {
  mockUid = 'campus-a';
  mockCallable.mockResolvedValue({ data: { content: '一般回答', run: { status: 'completed' }, actions: [] } });
  await askCampusAssistant({
    scope: { uid: mockUid, schoolId: 'pu' }, isCurrent: () => true, mode: 'campus',
    messages: [
      { role: 'user', content: '我有哪些待交作業？' },
      { role: 'assistant', tool: 'platform-data', content: '私人資料庫作業：11/13 截止' },
      { role: 'user', content: '請解釋二分搜尋' },
    ],
  });
  expect(mockCallable).toHaveBeenCalledWith(expect.objectContaining({
    messages: [{ role: 'user', content: '請解釋二分搜尋' }],
  }));
});

test('students can read joined-course assignments before importing or linking a timetable', async () => {
  read.mockResolvedValue(null);
  const result = await askCampusAssistant(input('我有哪些待交作業？'));
  expect(result.content).toContain('資料模型作業 1');
  expect(read).not.toHaveBeenCalled();
});

test.each(['測驗何時截止？', '我有哪些待答測驗？'])(
  '%s reads quiz tasks and never substitutes assignment results', async (question) => {
    quizzes = [quiz(1)];
    const result = await askCampusAssistant(input(question));
    expect(result.tool).toBe('platform-data');
    expect(result.content).toContain('待作答測驗有 1 筆');
    expect(result.content).toContain('資料庫測驗 1');
    expect(result.content).toContain('參考期限');
    expect(result.content).not.toContain('資料模型作業 1');
    expect(result.content).not.toContain('待交作業');
    expect(request).toHaveBeenCalledWith(`class-workspaces/${workspaceId}/quizzes`, undefined);
  },
);

test('a dated quiz lookup filters quiz deadlines without including answered or out-of-range quizzes', async () => {
  const answered = quiz(3);
  answered.myResponse = { quizId: answered.id, platformAccountId: accountId, displayName: '學生',
    answer: '不應出現在清單的作答', state: 'submitted', submittedAt: checkedAt, teacherFeedback: null, reviewedAt: null };
  quizzes = [quiz(1), quiz(2, { dueAt: '2026-11-12T23:59:00+08:00' }), answered];
  const result = await askCampusAssistant(input('明天有哪些測驗？'));
  expect(result.content).toContain('待作答測驗有 1 筆');
  expect(result.content).toContain('資料庫測驗 1');
  expect(result.content).not.toContain('資料庫測驗 2');
  expect(result.content).not.toContain('資料庫測驗 3');
});

test.each([
  '資料庫今天課表', '上午有哪些課？', '今天下午有哪些課？', '今天10點以後的課表',
  '今天和明天有哪些課？', '週五和週六有哪些課？', '星期幾有課？',
  '資料庫的測驗何時截止？', '今天和明天有哪些測驗？', '作業和測驗何時截止？',
])('%s preserves unsupported subject/date/time conditions for the existing flow', async (question) => {
  expect(nuniAssistantDataIntent(question)).toBeNull();
  const result = await askCampusAssistant(input(question));
  expect(result.tool).not.toBe('platform-data');
  expect(read).not.toHaveBeenCalled();
  expect(bffRequest).not.toHaveBeenCalled();
  expect(request).not.toHaveBeenCalled();
});

test.each(['星期五有哪些課？', '本週五的課表'])('%s uses the requested weekday, not the entire week', async (question) => {
  read.mockResolvedValue(source([record, { ...record, id: 'friday', dayOfWeek: 5, title: '資訊管理', startTime: '09:10', endTime: '11:00' }]));
  const result = await askCampusAssistant(input(question));
  expect(result.content).toContain('資訊管理');
  expect(result.content).toContain('2026-11-13');
  expect(result.content).not.toContain('資料庫管理');
  expect(result.content).not.toContain('2026-11-12');
});


const exhibitGapPrompt = '請看我的課表，找出下一節課開始前的空檔，告訴我有多久、可以拿來做什麼。';
test('uses the next saved class for the exact conversational gap question', async () => {
  const result = await askCampusAssistant(input(exhibitGapPrompt));
  expect(result.content).toContain('資料庫管理');
  expect(result.content).toContain('13:10');
  expect(result.content).toContain('130 分鐘');
  expect(result.content).toContain('可以安排一段作業或複習');
  expect(request).not.toHaveBeenCalled();
  expect(bffRequest).not.toHaveBeenCalled();
  expect(mockCallable).not.toHaveBeenCalled();
});
test('does not report no classes when the saved timetable is unavailable', async () => {
  read.mockResolvedValue(null);
  const result = await askCampusAssistant(input(exhibitGapPrompt));
  expect(result.content).toContain('尚無可核對的課表');
  expect(result.route).toBe('/timetable/import');
  expect(mockCallable).not.toHaveBeenCalled();
});
test('does not call a record-less snapshot a verified timetable', async () => {
  read.mockResolvedValue(source([]));
  const result = await askCampusAssistant(input(exhibitGapPrompt));
  expect(result.content).toContain('目前無法從手機課表核對下一節課與空檔');
  expect(result.content).not.toContain('從這份手機課表未查到');
  expect(mockCallable).not.toHaveBeenCalled();
});
test('distinguishes a verified saved timetable with no next class from missing data', async () => {
  read.mockResolvedValue(source([{
    ...record, date: '2026-11-12', startTime: '09:10', endTime: '10:00',
  }]));
  const result = await askCampusAssistant(input(exhibitGapPrompt));
  expect(result.content).toContain('從這份手機課表未查到');
  expect(result.content).not.toContain('尚無可核對的課表');
  expect(mockCallable).not.toHaveBeenCalled();
});
