import { beforeEach, describe, expect, it, vi } from 'vitest';
import { answerAssistantPersonalQuestion as answer, personalAssistantReadIntent as intent } from './assistantPersonalReads';
import { readAssistantSchoolCoursework } from './assistantSchoolCoursework';
import { personalImportsStorageKey } from './personalImports';
import { browserRequest } from '@/features/nuni/Session';
import { readPersonalTimetableOnDevice } from './timetable/store';
import { classMeetingKey } from '@campus/shared/src/timetable/classExceptions';
import { NuniError } from '@campus/shared/src/nuni';
import type { PersonalImportRecord } from '@campus/shared/src/imports/types';
import { assistantCourseworkSourcePath } from './assistantCoursework';

vi.mock('@/features/nuni/Session', () => ({ browserRequest: vi.fn() }));
vi.mock('./assistantSchoolCoursework', () => ({ readAssistantSchoolCoursework: vi.fn() }));
vi.mock('./timetable/store', () => ({ readPersonalTimetableOnDevice: vi.fn() }));
const accountId = 'pa_22222222-2222-4222-8222-222222222222';
const workspaceId = 'cw_11111111-1111-4111-8111-111111111111';
const scope = { owner: 'platform:' + accountId, schoolId: 'pu' };
const now = new Date('2026-11-12T09:30:00+08:00');
const options = () => ({ context: 'a'.repeat(43), signal: new AbortController().signal, now });
const lesson = (extra: Partial<PersonalImportRecord> = {}): PersonalImportRecord => ({
  id: 'lesson-one', kind: 'timetable', title: '資料庫管理', schoolId: 'pu',
  academicYear: '115', semester: '1', dayOfWeek: 4, startTime: '09:10', endTime: '10:00', location: '主顧 203',
  batchId: 'saved', importedAt: '2026-11-10T01:00:00Z', source: { type: 'paste', line: 1, rawText: '不應回傳的原文' },
  ...extra,
});
const save = (records: PersonalImportRecord[], owner = scope) =>
  localStorage.setItem(personalImportsStorageKey(owner), JSON.stringify({ version: 1, records }));

beforeEach(() => {
  localStorage.clear();
  vi.mocked(readAssistantSchoolCoursework).mockReset().mockResolvedValue(null);
  vi.mocked(browserRequest).mockReset();
  vi.mocked(readAssistantSchoolCoursework).mockReset().mockResolvedValue(null);
  vi.mocked(readPersonalTimetableOnDevice).mockReset().mockReturnValue({ found: false, timetable: {
    schoolId: 'pu', courses: [], meta: { school: 'pu', year: '115', semester: '1', className: '', credits: 0, title: '' },
    updatedAt: '2026-11-10T01:00:00Z', shareWithFriends: false,
  } });
});

describe('direct personal reads', () => {
  it.each(['今天先做什麼？', '我現在該做什麼', '請問今天我應該優先處理哪件事？', '我今天有什麼要注意的？', '現在有急事嗎？'])('recognizes a bounded daily priority request: %s', question => {
    expect(intent(question, now)).toMatchObject({ kind: 'today-priority', from: '2026-11-12', to: '2026-11-12' });
  });

  it('answers the actual saved classes, rooms and times without a provider or a page handoff', async () => {
    save([lesson(), lesson({ id: 'tomorrow', title: '資訊安全', dayOfWeek: 5 })]);
    const result = await answer('今天有哪些課？', scope, options());
    expect(result?.content).toContain('資料庫管理');
    expect(result?.content).toContain('09:10–10:00');
    expect(result?.content).toContain('主顧 203');
    expect(result?.content).not.toMatch(/資訊安全|不應回傳的原文/);
    expect(result?.kind).toBe('personal');
    expect(browserRequest).not.toHaveBeenCalled();
  });

  it('finds the next future class across midnight and excludes the ongoing class', async () => {
    save([lesson(), lesson({ id: 'tomorrow', title: '資訊安全', dayOfWeek: 5 })]);
    const result = await answer('下一堂課在哪，幾點？', scope, options());
    expect(result?.content).toContain('資訊安全');
    expect(result?.content).toContain('2026-11-13');
    expect(result?.content).not.toContain('資料庫管理');
  });

  it('keeps an explicitly requested next-class day or seven-day window intact', async () => {
    save([lesson(), lesson({ id: 'tomorrow', title: '資訊安全', dayOfWeek: 5 })]);
    const result = await answer('今天下一堂課在哪？', scope, options());
    expect(result?.content).not.toContain('資訊安全');
    expect(result?.content).toContain('沒有尚未開始的課程');
    expect(intent('未來七天下一堂課在哪？', now)).toMatchObject({ from: '2026-11-12', to: '2026-11-18', next: true });
  });

  it('answers the currently active class without including later classes', async () => {
    save([lesson(), lesson({ id: 'later', title: '下午的課', startTime: '14:10', endTime: '16:00' })]);
    const result = await answer('現在上什麼課？', scope, options());
    expect(result?.content).toContain('資料庫管理');
    expect(result?.content).not.toContain('下午的課');
  });

  it.each(['現在上什麼課？', '現在有哪些課？', '目前上什麼課？', '目前有哪些課？', '目前正在上什麼課？'])(
    'filters the current time consistently: %s', async (question) => {
      save([lesson(), lesson({ id: 'past', title: '已下課', startTime: '08:10', endTime: '09:00' }),
        lesson({ id: 'later', title: '未開始', startTime: '10:10', endTime: '11:00' })]);
      expect(intent(question, now)).toMatchObject({ current: true });
      const result = await answer(question, scope, options());
      expect(result?.content).toContain('資料庫管理');
      expect(result?.content).not.toMatch(/已下課|未開始/);
      expect((await answer(question, scope, { ...options(), now: new Date('2026-11-12T10:00:00+08:00') }))?.content)
        .toContain('這個時間沒有排課');
    });

  const event = (id: string, extra: Partial<PersonalImportRecord> = {}) => lesson({
    id, kind: 'events', title: id, date: '2026-11-12', dayOfWeek: undefined, ...extra,
  });
  const remote = (records: PersonalImportRecord[], schoolId = scope.schoolId) => ({
    schoolId, revision: 2, updatedAt: '2026-11-12T01:00:00Z', records,
  });

  it('reads cloud events even with a partial local receipt and merges IDs without writes', async () => {
    const receipt = event('receipt');
    save([receipt, event('local-only')]);
    const before = localStorage.getItem(personalImportsStorageKey(scope));
    vi.mocked(browserRequest).mockResolvedValueOnce(remote([receipt, event('cloud-only')]));
    const result = await answer('今天有哪些行程？', scope, { ...options(), fallbackOnMissing: true });
    expect(result?.content).toContain('local-only');
    expect(result?.content).toContain('cloud-only');
    expect(result?.content?.match(/｜receipt/g)).toHaveLength(1);
    expect(browserRequest).toHaveBeenCalledExactlyOnceWith('personal-imports/read', options().context, { schoolId: 'pu' });
    expect(localStorage.getItem(personalImportsStorageKey(scope))).toBe(before);
  });

  it('finds a cloud event when the local receipt is outside the requested day', async () => {
    save([event('yesterday', { date: '2026-11-11' })]);
    vi.mocked(browserRequest).mockResolvedValueOnce(remote([event('today-cloud')]));
    expect((await answer('今天有哪些行程？', scope, { ...options(), fallbackOnMissing: true }))?.content)
      .toContain('today-cloud');
  });

  it('labels conflicting IDs and uses cloud content without replacing local storage', async () => {
    save([event('same', { title: '本機版本' })]);
    vi.mocked(browserRequest).mockResolvedValueOnce(remote([event('same', { title: '雲端版本' })]));
    const result = await answer('今天有哪些行程？', scope, { ...options(), fallbackOnMissing: true });
    expect(result?.content).toContain('｜雲端版本');
    expect(result?.content).toContain('本機內容不同');
    expect(result?.content).not.toContain('｜本機版本');
  });

  it.each(['network', 'campus', 'local'])('reports incomplete sources: %s', async (failure) => {
    if (failure === 'network') vi.mocked(browserRequest).mockRejectedValueOnce(new Error('offline'));
    if (failure === 'campus') vi.mocked(browserRequest).mockResolvedValueOnce(remote([event('foreign')], 'nthu'));
    if (failure === 'local') {
      localStorage.setItem(personalImportsStorageKey(scope), '{broken');
      vi.mocked(browserRequest).mockResolvedValueOnce(remote([event('cloud-only')]));
    }
    const result = await answer('今天有哪些行程？', scope, { ...options(), fallbackOnMissing: true });
    expect(result?.content).toContain('尚未查完整');
    expect(result?.content).not.toContain('foreign');
    if (failure === 'local') expect(result?.content).toContain('cloud-only');
    else expect(result?.content).toContain('尚無法確認');
  });

  it.each([undefined, false])('reads the account calendar independently of model fallback: %s', async (fallbackOnMissing) => {
    save([event('local-only')]);
    vi.mocked(browserRequest).mockResolvedValueOnce(remote([event('account-only')]));
    const result = await answer('今天有哪些行程？', scope, { ...options(), fallbackOnMissing });
    expect(result?.content).toContain('local-only');
    expect(result?.content).toContain('account-only');
    expect(browserRequest).toHaveBeenCalledExactlyOnceWith('personal-imports/read', options().context, { schoolId: 'pu' });
  });

  it.each(['只查本機今天有哪些行程？', '只看這台裝置保存的今天行程', '僅查看此瀏覽器的今天行事曆'])('honors an explicit device-only calendar request: %s', async (question) => {
    save([event('local-only')]);
    const before = localStorage.getItem(personalImportsStorageKey(scope));
    const result = await answer(question, scope, { ...options(), fallbackOnMissing: true });
    expect(result?.content).toContain('local-only');
    expect(result?.content).toContain('未取得完整雲端資料');
    expect(browserRequest).not.toHaveBeenCalled();
    expect(localStorage.getItem(personalImportsStorageKey(scope))).toBe(before);
  });

  it('never expands device-only calendar permission into coursework or a mixed request', async () => {
    for (const question of ['只查本機作業', '只查本機今天行程然後安排明天', '只查本機行程和雲端行程']) {
      expect(intent(question, now)).toBeNull();
      expect(await answer(question, scope, options())).toBeNull();
    }
    expect(browserRequest).not.toHaveBeenCalled();
  });

  it.each(['network', 'campus'])('reports account calendar uncertainty without model fallback: %s', async (failure) => {
    if (failure === 'network') vi.mocked(browserRequest).mockRejectedValueOnce(new Error('offline'));
    else vi.mocked(browserRequest).mockResolvedValueOnce(remote([event('foreign')], 'nthu'));
    const result = await answer('今天有哪些行程？', scope, options());
    expect(result?.content).toContain('尚無法確認');
    expect(result?.content).not.toContain('foreign');
    expect(result?.content).not.toContain('雲端與本機個人行程中，沒有這段日期的紀錄');
  });

  it('discards calendar results on session expiry and cancellation', async () => {
    vi.mocked(browserRequest).mockRejectedValueOnce(new NuniError(401, 'UNAUTHENTICATED'));
    await expect(answer('今天有哪些行程？', scope, options())).rejects.toThrow('登入狀態已變更');
    const controller = new AbortController();
    vi.mocked(browserRequest).mockImplementationOnce(async () => {
      controller.abort();
      return remote([event('late')]);
    });
    await expect(answer('今天有哪些行程？', scope, { ...options(), signal: controller.signal }))
      .rejects.toMatchObject({ name: 'AbortError' });
  });

  it('applies saved class cancellations and afternoon filtering', async () => {
    const original = lesson();
    vi.mocked(readPersonalTimetableOnDevice).mockReturnValueOnce({ found: true, timetable: {
      schoolId: 'pu', courses: [], meta: { school: 'pu', year: '115', semester: '1', className: '', credits: 0, title: '' },
      updatedAt: '2026-11-10T01:00:00Z', shareWithFriends: false,
      classExceptions: [{ id: 'cancel', kind: 'cancel', originalDate: '2026-11-12', original,
        courseKey: classMeetingKey(original), createdAt: '2026-11-11T00:00:00Z' }],
    } });
    save([original, lesson({ id: 'afternoon', title: '程式設計', startTime: '14:10', endTime: '16:00' })]);
    const result = await answer('今天下午有哪些課？', scope, options());
    expect(result?.content).toContain('程式設計');
    expect(result?.content).not.toContain('資料庫管理');
  });

  it('never substitutes an old or future semester for the requested current date', async () => {
    save([lesson({ academicYear: '114' }), lesson({ id: 'future', title: '未來學期', academicYear: '116' })]);
    const result = await answer('今天有哪些課？', scope, options());
    expect(result?.content).toContain('無法確認');
    expect(result?.content).not.toMatch(/資料庫管理|未來學期|沒有排課/);
  });

  it('keeps accounts and campuses isolated and does not treat corruption as an empty result', async () => {
    save([lesson()], { ...scope, owner: 'platform:other' });
    expect((await answer('今天有哪些課？', scope, options()))?.content).not.toContain('資料庫管理');
    localStorage.setItem(personalImportsStorageKey(scope), '{broken');
    const failed = await answer('今天有哪些課？', scope, options());
    expect(failed?.content).toContain('無法確認');
    expect(failed?.content).not.toContain('沒有排課');
  });

  it('reports an unreadable manual timetable instead of claiming no classes', async () => {
    vi.mocked(readPersonalTimetableOnDevice).mockImplementationOnce(() => { throw new Error('damaged timetable'); });
    const result = await answer('今天有哪些課？', scope, options());
    expect(result?.content).toContain('無法確認');
    expect(result?.content).not.toContain('沒有排課');
  });

  it('keeps all-day end dates exclusive and includes overnight personal events', async () => {
    save([
      lesson({ id: 'all-day', kind: 'events', title: '已結束的全天活動', date: '2026-11-11', endDate: '2026-11-12', allDay: true, startTime: undefined, endTime: undefined, dayOfWeek: undefined }),
      lesson({ id: 'overnight', kind: 'events', title: '跨日討論', date: '2026-11-11', endDate: '2026-11-12', startTime: '23:00', endTime: '01:00', dayOfWeek: undefined }),
    ]);
    const result = await answer('今天有哪些個人行程？', scope, options());
    expect(result?.content).toContain('跨日討論');
    expect(result?.content).not.toContain('已結束的全天活動');
  });

  it.each([
    '幫我安排明天的課表', '今天有哪些課然後幫我訂餐', '下週五有哪些課',
    '今天和明天有哪些課', '我今天交了哪些作業', '資料庫的作業有哪些',
    '資料模型作業交了嗎', '開啟課表', '不要查我的作業', '2026-02-30有哪些課',
    '今天有什麼要注意的，然後幫我交作業', '考試時有什麼要注意的？', '明天先做什麼？', '今天先做什麼，然後幫我安排時間', '不要查我現在該先做什麼', '今天先做什麼作業？',
    '今天上午、下午有哪些課', '明天現在有什麼課', '現在有什麼課，下一堂課在哪',
  ])('does not swallow a mutation, precise filter or unsupported date: %s', (question) => {
    expect(intent(question, now)).toBeNull();
  });
});

describe('authenticated coursework reads', () => {
  const schoolWork = () => ({ courseCount: 1, error: null,
    binding: { revision: 'a'.repeat(32), grantVersion: 'b'.repeat(32), fetchedAt: now.toISOString() },
    tasks: [{ source: { source: 'tronclass' as const, courseId: 12, homeworkId: 51, revision: 'a'.repeat(32),
      kind: 'assignment' as const, title: '校方期末報告', courseTitle: '校方資料庫' },
    dueAt: '2026-11-12T09:50:00+08:00', submitted: false }],
  });
  const schoolHref = `/tronclass?campus=pu&courseId=12&homeworkId=51&revision=${'a'.repeat(32)}`;
  const assignment = (id: number, submitted = false) => ({
    id: `cwa_00000000-0000-4000-8000-${String(id).padStart(12, '0')}`, workspaceId,
    title: submitted ? '已完成題目' : '資料庫期末實作', instructions: '不應回傳的作業全文',
    state: 'open', createdAt: '2026-11-10T00:00:00Z', closedAt: null,
    dueAt: '2026-11-13T15:59:00Z', unitId: null, unitTitle: null, submissionCount: submitted ? 1 : 0,
    mySubmission: submitted ? { assignmentId: `cwa_00000000-0000-4000-8000-${String(id).padStart(12, '0')}`,
      platformAccountId: accountId, displayName: '同學', body: '不應回傳的提交全文', state: 'submitted',
      submittedAt: '2026-11-11T10:00:00Z', teacherFeedback: null, reviewedAt: null } : null,
  });
  const receipt = { status: 'reviewed', workspaceId, memberRole: 'student', membershipActive: true,
    course: { id: 'ccd_11111111-1111-4111-8111-111111111111', workspaceId, version: 1,
      verification: 'administrator-reviewed', schoolId: 'pu', academicYear: '115', semester: '1',
      title: '資料庫', courseCode: 'CS301', teacher: '王老師', className: '三甲' } };
  const transport = async (path: string) => {
    if (path === 'class-workspaces') return { workspaces: [{ id: workspaceId, title: '課班', state: 'active', memberRole: 'student' }] };
    if (path === 'course-access/workspace-course') return receipt;
    if (path.endsWith('/assignments')) return { assignments: [assignment(1), assignment(2, true)] };
    if (path.endsWith('/quizzes')) return { quizzes: [] };
    throw new Error('Unexpected read: ' + path);
  };

  it('answers both coursework sources together without promoting school IDs into a writable nuni target', async () => {
    vi.mocked(browserRequest).mockImplementation(transport);
    vi.mocked(readAssistantSchoolCoursework).mockResolvedValue(schoolWork());
    const result = await answer('這週有哪些未交作業？', scope, options());
    expect(result?.content).toContain('資料庫期末實作');
    expect(result?.content).toContain('校方期末報告');
    expect(result?.content).toContain('共 2 項');
    expect(result?.sourceCoursework).toBeUndefined();
    expect(result?.courseworkTargets?.[0]).toMatchObject({ source: 'tronclass', courseId: 12, homeworkId: 51 });
    expect(result?.courseworkTargets?.some(task => task.source !== 'tronclass' && task.workspaceId === workspaceId)).toBe(true);
    expect(result?.courseworkSources?.map(assistantCourseworkSourcePath)).toEqual([
      schoolHref,
      `/classroom/course/${workspaceId}#assignment-${assignment(1).id}`,
    ]);
    expect(readAssistantSchoolCoursework).toHaveBeenCalledWith(scope, expect.objectContaining({ context: options().context }));
  });

  it('prioritizes a verified school deadline against the same saved timetable without creating a nuni plan target', async () => {
    save([lesson()]);
    vi.mocked(browserRequest).mockImplementation(transport);
    vi.mocked(readAssistantSchoolCoursework).mockResolvedValue(schoolWork());
    const result = await answer('今天先做什麼？', scope, options());
    expect(result?.content).toContain('校方期末報告');
    expect(result?.content).toContain('09:50');
    expect(result?.sourceCoursework).toMatchObject({ source: 'tronclass', courseId: 12, homeworkId: 51 });
    expect(assistantCourseworkSourcePath(result?.sourceCoursework)).toBe(schoolHref);
    expect(result?.courseworkTargets).toEqual([{
      source: 'tronclass', courseId: 12, homeworkId: 51, revision: 'a'.repeat(32),
      kind: 'assignment', title: '校方期末報告', courseTitle: '校方資料庫', dueAt: '2026-11-12T09:50:00+08:00',
    }]);
    expect(result?.courseworkTargets?.[0]).not.toHaveProperty('workspaceId');
  });

  it.each(['我有哪些未交作業？', '今天先做什麼？'])('keeps an unavailable school source unresolved for %s', async question => {
    vi.mocked(browserRequest).mockResolvedValue({ workspaces: [] });
    vi.mocked(readAssistantSchoolCoursework).mockResolvedValue({ tasks: [], courseCount: 0,
      error: '學校課程資料暫時無法核對，這次未能確認校方作業。' });
    const result = await answer(question, scope, options());
    expect(result?.content).toContain('未能確認校方作業');
    expect(result?.schoolCourseworkUnavailable).toBe(true);
    expect(result?.content).not.toMatch(/這次查詢沒有符合|今天剩餘的課表沒有課|請先加入或連結課程/);
    expect(result?.courseworkTargets).toEqual([]);
  });

  it('retains verified school work if the independent nuni read fails', async () => {
    vi.mocked(browserRequest).mockRejectedValue(new Error('offline'));
    vi.mocked(readAssistantSchoolCoursework).mockResolvedValue(schoolWork());
    const result = await answer('我有哪些未交作業？', scope, { ...options(), fallbackOnMissing: true });
    expect(result?.content).toContain('校方期末報告');
    expect(result?.content).toContain('部分課程的來源尚未查完整');
    expect(result?.courseworkTargets).toEqual([{
      source: 'tronclass', courseId: 12, homeworkId: 51, revision: 'a'.repeat(32),
      kind: 'assignment', title: '校方期末報告', courseTitle: '校方資料庫', dueAt: '2026-11-12T09:50:00+08:00',
    }]);
    expect(result?.courseworkTargets?.[0]).not.toHaveProperty('workspaceId');
  });

  it('does not treat a confirmed submitted school assignment as pending', async () => {
    vi.mocked(browserRequest).mockResolvedValue({ workspaces: [] });
    const school = schoolWork();
    vi.mocked(readAssistantSchoolCoursework).mockResolvedValue({ ...school,
      tasks: [{ ...school.tasks[0], submitted: true }] });
    expect((await answer('我有哪些未交作業？', scope, options()))?.content).not.toContain('校方期末報告');
    expect((await answer('我交了哪些作業？', scope, options()))?.content).toContain('校方期末報告');
  });

  it('reads verified courses and own receipts and returns due dates instead of opening classroom', async () => {
    vi.mocked(browserRequest).mockImplementation(transport);
    const result = await answer('這禮拜有哪些未交作業？', scope, options());
    expect(result?.content).toContain('資料庫期末實作');
    expect(result?.content).toContain('2026/11/13');
    expect(result?.content).toContain('未交');
    expect(result?.content).not.toMatch(/已完成題目|不應回傳/);
    expect(result?.courseworkTargets).toEqual([{
      workspaceId, taskId: assignment(1).id, kind: 'assignment',
      title: '資料庫期末實作', courseTitle: '資料庫', dueAt: assignment(1).dueAt,
    }]);
    expect(browserRequest).toHaveBeenCalledWith('course-access/workspace-course', options().context, { workspaceId, schoolId: 'pu' });
    expect(vi.mocked(browserRequest).mock.calls.every(([, context]) => context === options().context)).toBe(true);
  });

  it('does not bind a source follow-up to the only plannable item in a longer list', async () => {
    vi.mocked(browserRequest).mockImplementation(async path => path.endsWith('/assignments')
      ? { assignments: [assignment(1), { ...assignment(4), dueAt: '2026-11-12T01:00:00Z' }] }
      : transport(path));
    const result = await answer('我有哪些未交作業？', scope, options());
    expect(result?.content).toContain('共 2 項');
    expect(result?.courseworkTargets).toHaveLength(1);
    expect(result?.sourceCoursework).toBeUndefined();
  });

  it('matches a real deadline to an ongoing class and returns just the exact open task', async () => {
    save([lesson()]);
    const dueAt = '2026-11-12T09:50:00+08:00';
    vi.mocked(browserRequest).mockImplementation(async (path) => path.endsWith('/assignments')
      ? { assignments: [
          { ...assignment(1), dueAt }, { ...assignment(2, true), dueAt },
          { ...assignment(3), dueAt, state: 'closed', closedAt: '2026-11-12T00:00:00Z', title: '已關閉' },
          { ...assignment(4), title: '明天才交' },
        ] } : transport(path));
    const result = await answer('我現在該先做什麼？', scope, options());
    expect(result?.content).toContain('資料庫管理');
    expect(result?.content).toContain('資料庫期末實作');
    expect(result?.content).toContain('09:50');
    expect(result?.sourceCoursework).toMatchObject({ workspaceId, taskId: assignment(1).id });
    expect(result?.content).not.toMatch(/已完成題目|已關閉|明天才交|不應回傳/);
    expect(result?.serviceIds).toEqual(['timetable', 'classroom']);
    expect(result?.courseworkTargets).toEqual([{
      workspaceId, taskId: assignment(1).id, kind: 'assignment', title: '資料庫期末實作', courseTitle: '資料庫', dueAt,
    }]);
  });

  it('keeps verified classes when the campus coursework source is unavailable, never showing another campus or owner', async () => {
    save([lesson()]);
    save([lesson({ title: '不同帳號' })], { ...scope, owner: 'platform:other' });
    vi.mocked(browserRequest).mockImplementation(async (path) => path === 'course-access/workspace-course'
      ? { ...receipt, course: { ...receipt.course, schoolId: 'nthu' } } : transport(path));
    const result = await answer('今天先做什麼？', scope, { ...options(), fallbackOnMissing: true });
    expect(result?.content).toMatch(/資料庫管理/);
    expect(result?.content).toContain('待辦尚未完整核對');
    expect(result?.content).not.toMatch(/不同帳號|資料庫期末實作/);
    expect(result?.courseworkTargets).toEqual([]);
    expect(vi.mocked(browserRequest).mock.calls.some(([path]) => path.endsWith('/assignments'))).toBe(false);
  });

  it('returns an overdue task from today without offering an expired preparation slot', async () => {
    const dueAt = '2026-11-12T09:00:00+08:00';
    vi.mocked(browserRequest).mockImplementation(async (path) => path.endsWith('/assignments')
      ? { assignments: [{ ...assignment(1), dueAt }] } : transport(path));
    const result = await answer('今天先做什麼？', scope, options());
    expect(result?.content).toContain('資料庫期末實作');
    expect(result?.content).toContain('已截止');
    expect(result?.sourceCoursework).toMatchObject({ workspaceId, taskId: assignment(1).id });
    expect(result?.content).toContain('匯入課表');
    expect(result?.courseworkTargets).toEqual([]);
  });

  it('gives a new account a concrete starting point when both reads are empty', async () => {
    vi.mocked(browserRequest).mockResolvedValue({ workspaces: [] });
    const result = await answer('今天先做什麼？', scope, options());
    expect(result?.serviceIds).toEqual(['import', 'classroom']);
    expect(result?.content).toContain('匯入課表');
    expect(result?.content).toContain('加入班級');
    expect(result?.courseworkTargets).toEqual([]);
  });

  it.each([
    ['assignments', 401, 'SIGN_IN_REQUIRED'], ['quizzes', 401, 'SIGN_IN_REQUIRED'],
    ['assignments', 409, 'SESSION_CHANGED'], ['quizzes', 409, 'SESSION_CHANGED'],
  ] as const)('discards the whole priority when the %s reader reports %i %s', async (resource, status, code) => {
    save([lesson()]);
    vi.mocked(browserRequest).mockImplementation(async path => {
      if (path.endsWith('/' + resource)) throw new NuniError(status, code);
      return transport(path);
    });
    await expect(answer('今天先做什麼？', scope, options())).rejects.toThrow('登入狀態已變更');
  });

  it('withholds both course sources when the sibling quiz read loses workspace access', async () => {
    save([lesson()]);
    vi.mocked(browserRequest).mockImplementation(async path => {
      if (path.endsWith('/assignments')) return { assignments: [
        { ...assignment(1), dueAt: '2026-11-12T01:50:00Z' },
      ] };
      if (path.endsWith('/quizzes')) throw new NuniError(403, 'CLASS_WORKSPACE_FORBIDDEN');
      return transport(path);
    });
    const result = await answer('今天先做什麼？', scope, options());
    expect(result?.content).toContain('資料庫管理');
    expect(result?.content).toContain('待辦尚未完整核對');
    expect(result?.content).not.toContain('資料庫期末實作');
    expect(result?.courseworkTargets).toEqual([]);
  });

  it('does not read tasks for unapproved workspaces and stops the whole reply on account-level denial', async () => {
    save([lesson()]);
    vi.mocked(browserRequest).mockImplementation(async path => {
      if (path === 'course-access/workspace-course') throw new NuniError(403, 'CLASS_WORKSPACE_FORBIDDEN');
      return transport(path);
    });
    const scoped = await answer('今天先做什麼？', scope, options());
    expect(scoped?.content).toContain('待辦尚未完整核對');
    expect(vi.mocked(browserRequest).mock.calls.map(([path]) => path)).toEqual(['class-workspaces', 'course-access/workspace-course']);
    vi.mocked(browserRequest).mockRejectedValueOnce(new NuniError(403, 'FORBIDDEN'));
    await expect(answer('今天先做什麼？', scope, options())).rejects.toThrow('請重新確認帳號');
  });

  it('does not claim no work when a campus binding cannot be verified', async () => {
    vi.mocked(browserRequest).mockImplementation(async (path) => path === 'course-access/workspace-course'
      ? { ...receipt, course: { ...receipt.course, schoolId: 'nthu' } } : transport(path));
    const result = await answer('我有哪些未交作業？', scope, options());
    expect(result?.content).toContain('未查完整');
    expect(result?.content).not.toContain('資料庫期末實作');
    expect(result?.courseworkTargets).toEqual([]);
    expect(vi.mocked(browserRequest).mock.calls.some(([path]) => path.endsWith('/assignments'))).toBe(false);
  });

  it.each(['我有哪些未交作業？', '今天先做什麼？'])('discards results on session expiry and stops late responses after cancellation for %s', async question => {
    vi.mocked(browserRequest).mockRejectedValueOnce(new NuniError(401, 'UNAUTHENTICATED'));
    await expect(answer(question, scope, options())).rejects.toThrow('登入狀態已變更');
    const controller = new AbortController();
    let resolve!: (value: unknown) => void;
    vi.mocked(browserRequest).mockImplementationOnce(() => new Promise((done) => { resolve = done; }));
    const pending = answer(question, scope, { ...options(), signal: controller.signal });
    controller.abort();
    resolve(await transport('class-workspaces'));
    await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
  });
  it('orders the same pending school work ahead of a later native deadline and keeps both source identities', async () => {
    vi.mocked(browserRequest).mockImplementation(transport);
    const source = { source: 'tronclass' as const, courseId: 12, homeworkId: 51, revision: 'a'.repeat(32),
      kind: 'assignment' as const, title: '校方實作', courseTitle: '校方資料庫' };
    vi.mocked(readAssistantSchoolCoursework).mockResolvedValue({ courseCount: 1, error: null,
      binding: { revision: source.revision, grantVersion: 'b'.repeat(32), fetchedAt: now.toISOString() },
      tasks: [{ source, dueAt: '2026-11-12T10:00:00+08:00', submitted: false }] });
    const result = await answer('我有哪些未交作業？', scope, options());
    expect(result?.courseworkTargets?.[0]).toMatchObject(source);
    expect(result?.courseworkTargets?.[1]).toMatchObject({ workspaceId, taskId: assignment(1).id });
    expect(result?.sourceCoursework).toBeUndefined();
    expect(result?.content.indexOf('校方實作')).toBeLessThan(result!.content.indexOf('資料庫期末實作'));
    const priority = await answer('今天先做什麼？', scope, options());
    expect(priority?.sourceCoursework).toEqual(source);
    expect(priority?.courseworkTargets).toEqual([{ ...source, dueAt: '2026-11-12T10:00:00+08:00' }]);
  });

  it('keeps unavailable school data unresolved and requires explicit selection instead of choosing the remaining native task', async () => {
    vi.mocked(browserRequest).mockImplementation(transport);
    vi.mocked(readAssistantSchoolCoursework).mockResolvedValue({ tasks: [], courseCount: 0,
      error: '學校課程資料尚未取得或已過期。' });
    const result = await answer('我有哪些未交作業？', scope, options());
    expect(result?.courseworkTargets).toHaveLength(1);
    expect(result?.courseworkSelectionRequired).toBe(true);
    expect(result?.sourceCoursework).toBeUndefined();
    expect(result?.schoolCourseworkUnavailable).toBe(true);
    expect(result?.content).toContain('未查完整');
    vi.mocked(browserRequest).mockResolvedValue({ workspaces: [] });
    const empty = await answer('我有哪些未交作業？', scope, { ...options(), fallbackOnMissing: true });
    expect(empty).not.toBeNull();
    expect(empty?.courseworkTargets).toEqual([]);
    expect(empty?.content).toContain('不能判定全部完成');
  });

  it('reports a complete source failure when nuni throws and school has no verified binding', async () => {
    vi.mocked(browserRequest).mockRejectedValue(new Error('nuni coursework unavailable'));
    vi.mocked(readAssistantSchoolCoursework).mockResolvedValue({
      tasks: [], courseCount: 0, error: '學校課程尚未連接，這次未能核對校方作業。',
    });
    const result = await answer('我有哪些未交作業？', scope, options());
    expect(result?.content).toContain('這次無法讀取課程與作業資料');
    expect(result?.content).toContain('學校課程尚未連接');
    expect(result?.content).not.toMatch(/沒有可核對的學生課程|不能判定全部完成/);
    expect(result?.schoolCourseworkUnavailable).toBe(true);
    expect(result?.courseworkTargets).toBeUndefined();
    expect(await answer('我有哪些未交作業？', scope, { ...options(), fallbackOnMissing: true })).toBeNull();
  });

  it('keeps verified school homework when the nuni reader fails', async () => {
    vi.mocked(browserRequest).mockRejectedValue(new Error('nuni coursework unavailable'));
    const source = { source: 'tronclass' as const, courseId: 12, homeworkId: 51, revision: 'a'.repeat(32),
      kind: 'assignment' as const, title: '校方實作', courseTitle: '校方資料庫' };
    vi.mocked(readAssistantSchoolCoursework).mockResolvedValue({
      courseCount: 1, error: null,
      binding: { revision: source.revision, grantVersion: 'b'.repeat(32), fetchedAt: now.toISOString() },
      tasks: [{ source, dueAt: '2026-11-13T15:59:00Z', submitted: false }],
    });
    const result = await answer('我有哪些未交作業？', scope, options());
    expect(result?.content).toContain('校方實作');
    expect(result?.content).toContain('已核對此帳號已讀取的學校課程資料');
    expect(result?.content).not.toContain('這次無法讀取課程與作業資料');
    expect(result?.courseworkTargets).toEqual([{ ...source, dueAt: '2026-11-13T15:59:00Z' }]);
    expect(result?.schoolCoursework).toMatchObject({ revision: source.revision });
  });

});
