// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NuniError } from '@campus/shared/src/nuni';
import type { TronClassAgentReply } from '../../tronClassAgentTypes';
import type { TronClassCourseSummary, TronClassHomeworkItem } from '../../tronClassIntegrationTypes';
import { V2Error, type Obj, type Task, type TronClassCourseworkSource } from './contracts';
import { verifyCard } from './actions';
import { fixtureAdapter, fixtureBinding, FIXTURE_NOW as now, FIXTURE_SECRET as secret } from './fixtures';
import { directReadAnswer, directReadCourseworkTargets, type DirectRead } from './directRead';
import { informationAnswer } from './information';
import { compactTronClassReply } from './tronClassOverview';
import { readTronClassDueWork } from './tronClassOverviewAdapter';
import { summarizeTronClassDueWork } from './tronClassDueWork';
import { loadTronClassStudyTasks } from './tronClassStudySelection';
import { createTools, selectTools, toolSelectionNotice } from './tools';

vi.mock('server-only', () => ({}));
const revision = 'a'.repeat(32), grantVersion = 'b'.repeat(32);
const course: TronClassCourseSummary = { id: 12, name: '合成資料結構', code: 'CS301', teachers: [],
  semester: '115-1', status: 'ongoing', courseRole: 'student', studentAuthorized: true,
  href: 'https://tronclass.pu.edu.tw/course/12/content' };
const homework = (id = 51, changes: Partial<TronClassHomeworkItem> = {}): TronClassHomeworkItem => ({
  id, courseId: 12, courseName: course.name, title: `校方作業 ${id}`,
  deadline: '2026-11-05T23:59:00+08:00', deadlineLabel: '11/5 23:59', submitted: false,
  description: 'PRIVATE_BODY_DO_NOT_FORWARD', href: `https://tronclass.pu.edu.tw/course/12`, ...changes,
});
function reply(changes: Partial<NonNullable<TronClassAgentReply['snapshot']>> = {}): TronClassAgentReply {
  return { source: 'tronclass', requestId: '11111111-1111-4111-8111-111111111111', intent: 'homework',
    revision, grantVersion, fetchedAt: new Date(now).toISOString(), answer: '', selection: null,
    snapshot: { revision, fetchedAt: new Date(now).toISOString(), partial: false, errors: [],
      courses: [course], homework: [homework()], announcements: [], materials: [], ...changes },
    preparation: null, actions: [], steps: [],
    capabilities: { readCourseData: true, downloadMaterials: false, prepareHomework: false,
      submitHomework: false, limitations: [] } };
}
const read: DirectRead = { kind: 'due-work', tool: 'get_due_work', taskKind: 'assignment',
  args: { from: '2026-11-04', to: '2026-11-10' } };
beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(now); });
afterEach(() => { vi.restoreAllMocks(); });

async function fixture(native = true, question = '幫我依待繳作業安排今天讀書') {
  const state = fixtureAdapter();
  const original = await state.adapter.ledger();
  state.adapter.ledger = async () => ({ ...original, schoolId: 'pu',
    records: original.records.map(record => ({ ...record, schoolId: 'pu' })) });
  if (!native) state.adapter.courses = async () => ({ courses: [], partial: false });
  const school = summarizeTronClassDueWork(reply());
  const exact: Task = { id: '51', courseId: '12', kind: 'assignment', title: '重新核對的校方作業',
    dueAt: '2026-11-05T23:59:00+08:00', state: 'open', submitted: false,
    courseworkSource: school.tasks[0].courseworkSource, courseworkGrantVersion: grantVersion,
    courseworkContentHash: 'c'.repeat(64) };
  state.adapter.tronClassDueWork = vi.fn(async () => structuredClone(school));
  state.adapter.tronClassCourseworkBatch = vi.fn(async (targets: readonly TronClassCourseworkSource[]) => ({
    course: { id: '12', title: course.name },
    tasks: targets.map(target => ({ ...structuredClone(exact), id: String(target.homeworkId), courseworkSource: target })),
  }));
  state.adapter.assertTronClassCourseworkCurrent = vi.fn(async () => {});
  const binding = { ...fixtureBinding, schoolId: 'pu', conversationId: crypto.randomUUID() };
  const tools = createTools(state.adapter, binding, secret, now, true, false, question);
  return { ...state, school, exact, binding, tools };
}

describe('ordinary homework reads include authorized school sources', () => {
  it('preserves exact deadlines, three-way submission state and revision-bound selectors without private bodies', () => {
    const value = summarizeTronClassDueWork(reply({ homework: [homework(),
      homework(52, { submitted: true }), homework(53, { submitted: null, deadline: null })] }));
    expect(value.partial).toBe(false);
    expect(value.tasks.map(task => task.submitted)).toEqual([false, true, null]);
    expect(value.tasks[0]).toMatchObject({ id: 'tronclass_12_51', courseId: 'tronclass_12',
      courseTitle: course.name, dueAt: '2026-11-05T23:59:00+08:00',
      href: '/classroom/school/12?campus=pu&tab=homework&homework=51',
      courseworkSource: { source: 'tronclass', courseId: 12, homeworkId: 51, revision, kind: 'assignment' } });
    expect(JSON.stringify(value)).not.toMatch(/PRIVATE_BODY|grantVersion|https:|description/);
  });

  it.each(['2026-11-05', '2026-11-05T23:59:00', '2026-02-30T23:59:00+08:00',
    '2026-11-05T24:00:00+08:00', 'not-a-date'])('does not invent a deadline from %s', deadline => {
    const value = summarizeTronClassDueWork(reply({ homework: [homework(51, { deadline })] }));
    expect(value.tasks[0].dueAt).toBeNull();
    expect(value.partial).toBe(true);
    expect(value.unqueried[0].reason).toBe('TRONCLASS_DEADLINE_UNVERIFIED');
  });

  it('sorts by the instant across timezone offsets', () => {
    const value = summarizeTronClassDueWork(reply({ homework: [
      homework(51, { deadline: '2026-11-05T00:30:00+08:00' }),
      homework(52, { deadline: '2026-11-04T17:00:00Z' }),
    ] }));
    expect(value.tasks.map(task => task.id)).toEqual(['tronclass_12_51', 'tronclass_12_52']);
  });

  it.each(['teacher', 'unknown', undefined] as const)('does not turn %s course context into personal work', role => {
    const value = summarizeTronClassDueWork(reply({ courses: [{ ...course, courseRole: role, studentAuthorized: false }] }));
    expect(value.tasks).toEqual([]);
    expect(value.partial).toBe(role !== 'teacher');
  });

  it('does not accept a student display role without a verified personal grant', () => {
    const value = summarizeTronClassDueWork(reply({ courses: [{ ...course, studentAuthorized: undefined }] }));
    expect(value).toMatchObject({ partial: true, tasks: [] });
    expect(value.unqueried[0].reason).toBe('TRONCLASS_STUDENT_ROLE_UNVERIFIED');
  });

  it('keeps failed course coverage partial while retaining successful assignments', () => {
    const value = summarizeTronClassDueWork(reply({ partial: true,
      errors: [{ courseId: 13, area: 'homework', message: 'PRIVATE_BACKEND_MESSAGE' }] }));
    expect(value.tasks).toHaveLength(1);
    expect(value).toMatchObject({ partial: true, unqueried: [{ id: 'tronclass_13', reason: 'TRONCLASS_SOURCE_INCOMPLETE' }] });
    expect(JSON.stringify(value)).not.toContain('PRIVATE_BACKEND_MESSAGE');
  });

  it('does not present a course-selection response as zero homework', () => {
    const source = { ...reply({ homework: [] }), selection: 'course' as const };
    expect(summarizeTronClassDueWork(source)).toMatchObject({ tasks: [], partial: true, unavailable: 'selection_required' });
    expect(compactTronClassReply(source, { area: 'homework' })).toMatchObject({ partial: true, unavailable: 'selection_required' });
  });

  it('rejects a mixed binding revision and duplicate source identity', () => {
    expect(() => summarizeTronClassDueWork(reply({ revision: 'd'.repeat(32) })))
      .toThrow(expect.objectContaining({ code: 'TRONCLASS_BINDING_CHANGED' }));
    expect(() => summarizeTronClassDueWork(reply({ homework: [homework(), homework()] })))
      .toThrow(expect.objectContaining({ code: 'TRONCLASS_INVALID_SOURCE' }));
  });

  it('merges school and native assignments, preserves unknown state, and produces school-specific follow-up targets', async () => {
    const f = await fixture();
    f.school.tasks.push(...summarizeTronClassDueWork(reply({ homework: [
      homework(52, { submitted: true }), homework(53, { submitted: null }),
    ] })).tasks);
    const value = (await f.tools.call('get_due_work', read.args)).value as Obj;
    expect((value.pending as Obj[]).map(task => task.id)).toEqual(expect.arrayContaining(['task-urgent', 'task-next', 'tronclass_12_51']));
    expect((value.submitted as Obj[]).map(task => task.id)).toContain('tronclass_12_52');
    expect((value.unconfirmed as Obj[]).map(task => task.id)).toEqual(['tronclass_12_53']);
    const evidence = [{ tool: 'get_due_work', result: value }];
    const targets = directReadCourseworkTargets([read], evidence, now);
    expect(targets).toContainEqual({ source: 'tronclass', courseId: 12, homeworkId: 51, revision,
      kind: 'assignment', title: '校方作業 51', courseTitle: course.name, dueAt: '2026-11-05T23:59:00+08:00' });
    expect(targets).not.toEqual(expect.arrayContaining([expect.objectContaining({ workspaceId: 'tronclass_12' })]));
    const answers = [directReadAnswer([read], evidence, now), informationAnswer([{ read: {
      kind: 'work', name: 'get_due_work', args: read.args, taskKind: 'assignment' }, result: value }], now)];
    for (const answer of answers) {
      expect(answer).toContain('校方作業 51');
      expect(answer).toContain('TronClass');
      expect(answer).toContain('繳交狀態未確認');
      expect(answer).toContain('校方作業 53');
      expect(answer).not.toContain('校方作業 52');
    }
    expect(f.adapter.tronClassCourseworkBatch).not.toHaveBeenCalled();
    expect(f.writes).toEqual([]);
  });

  it.each(['not_connected', 'permission_required'] as const)('explains %s without claiming a complete zero', async unavailable => {
    const f = await fixture(false);
    f.school.tasks = []; f.school.partial = true; f.school.unavailable = unavailable;
    const value = (await f.tools.call('get_due_work', read.args)).value as Obj;
    expect(value.partial).toBe(true);
    const answer = directReadAnswer([read], [{ tool: 'get_due_work', result: value }], now);
    expect(answer).toContain('TronClass');
    expect(answer).toContain(unavailable === 'not_connected' ? '登入' : '授權');
    expect(answer).not.toContain('這個期間沒有未交作業');
  });

  it('retains available school work when native coursework is unavailable', async () => {
    const f = await fixture();
    f.adapter.courses = async () => { throw new V2Error(503, 'NATIVE_UNAVAILABLE'); };
    const value = (await f.tools.call('get_due_work', read.args)).value as Obj;
    expect(value).toMatchObject({ partial: true, pending: [expect.objectContaining({ id: 'tronclass_12_51' })] });
  });

  it('stops on invalidated sessions instead of releasing the other private source', async () => {
    const f = await fixture();
    f.adapter.courses = async () => { throw new V2Error(401, 'UNAUTHENTICATED'); };
    await expect(f.tools.call('get_due_work', read.args)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('never reads Providence school data in a different campus or an opted-out request', async () => {
    const f = await fixture();
    const other = createTools(f.adapter, { ...f.binding, schoolId: 'nthu' }, secret, now, true);
    await other.call('get_due_work', read.args);
    expect(f.adapter.tronClassDueWork).not.toHaveBeenCalled();
    const restricted = createTools(f.adapter, f.binding, secret, now, true, false, '不要讀取作業，查公車');
    await expect(restricted.call('get_due_work', read.args)).rejects.toMatchObject({ code: 'READ_SCOPE_RESTRICTED' });
    expect(f.adapter.tronClassDueWork).not.toHaveBeenCalled();
  });
});

describe('school read adapter account and permission boundary', () => {
  const input = () => ({ accountId: 'pa_synthetic_student', signal: new AbortController().signal,
    revalidateAccount: vi.fn(async () => {}) });
  it('uses the authenticated platform owner and a fixed read question', async () => {
    const ask = vi.fn(async () => reply());
    expect((await readTronClassDueWork(input(), { ask })).tasks).toHaveLength(1);
    expect(ask).toHaveBeenCalledExactlyOnceWith('platform:pa_synthetic_student', { question: '查詢 TronClass 作業' });
    await expect(readTronClassDueWork({ ...input(), accountId: 'other-owner' }, { ask }))
      .rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(ask).toHaveBeenCalledOnce();
  });
  it.each([['TRONCLASS_NOT_CONNECTED', 'not_connected'],
    ['TRONCLASS_AGENT_PERMISSION_REQUIRED', 'permission_required']] as const)('keeps %s visible', async (code, unavailable) => {
    const ask = vi.fn(async (): Promise<TronClassAgentReply> => { throw new NuniError(403, code); });
    expect(await readTronClassDueWork(input(), { ask })).toMatchObject({ tasks: [], partial: true, unavailable });
  });
  it('drops a result when the request was canceled during a school read', async () => {
    const controller = new AbortController();
    const ask = vi.fn(async () => { controller.abort(); return reply(); });
    await expect(readTronClassDueWork({ ...input(), signal: controller.signal }, { ask })).rejects.toThrow();
  });
});

describe('ordinary homework can be planned only through fresh school authority', () => {
  const args = { date: '2026-11-04', from: '18:00', to: '21:00', minMinutes: 60 };
  it('re-reads exact school facts and signs a school guard before proposing, without writing', async () => {
    const f = await fixture(false);
    const result = (await f.tools.call('propose_study_plan', args)).value as Obj;
    expect(result.planned).toHaveLength(1);
    expect(f.tools.cards).toHaveLength(1);
    expect(f.tools.cards[0]).toMatchObject({ coursework: true,
      args: { title: '寫作業：重新核對的校方作業' } });
    const signed = verifyCard(f.binding, { token: f.tools.cards[0].token, args: f.tools.cards[0].args }, secret, now);
    expect(signed.studyGuard).toMatchObject({ source: 'tronclass', courseId: 12, homeworkId: 51,
      revision, grantVersion, policy: 'study' });
    expect(f.adapter.tronClassCourseworkBatch).toHaveBeenCalledExactlyOnceWith([f.school.tasks[0].courseworkSource]);
    expect(f.adapter.assertTronClassCourseworkCurrent).toHaveBeenCalledExactlyOnceWith(f.school.tasks[0].courseworkSource, grantVersion);
    expect(f.writes).toEqual([]);
  });
  it('cannot create a proposal from a display row when its exact read fails', async () => {
    const f = await fixture(false);
    f.adapter.tronClassCourseworkBatch = vi.fn(async () => { throw new V2Error(403, 'TRONCLASS_AGENT_PERMISSION_REQUIRED'); });
    const result = (await f.tools.call('propose_study_plan', args)).value as Obj;
    expect(result).toMatchObject({ planned: [], unplanned: 1 });
    expect(f.tools.cards).toEqual([]);
    expect(f.adapter.assertTronClassCourseworkCurrent).not.toHaveBeenCalled();
    expect(f.writes).toEqual([]);
  });
  it('cannot sign if the school grant changes after the exact read', async () => {
    const f = await fixture(false);
    f.adapter.assertTronClassCourseworkCurrent = vi.fn(async () => { throw new V2Error(403, 'TRONCLASS_AGENT_PERMISSION_CHANGED'); });
    await expect(f.tools.call('propose_study_plan', args)).rejects.toMatchObject({ code: 'TRONCLASS_AGENT_PERMISSION_CHANGED' });
    expect(f.tools.cards).toEqual([]);
    expect(f.writes).toEqual([]);
  });
  it('drops earlier cards if a repeated planning call sees changed school content', async () => {
    const f = await fixture(false);
    await f.tools.call('propose_study_plan', args);
    f.exact.courseworkContentHash = 'd'.repeat(64);
    await expect(f.tools.call('propose_study_plan', args)).rejects.toMatchObject({ code: 'COURSEWORK_CHANGED' });
    expect(f.tools.cards).toEqual([]);
    expect(f.writes).toEqual([]);
  });
  it('drops earlier cards if a repeated planning call loses permission', async () => {
    const f = await fixture(false);
    await f.tools.call('propose_study_plan', args);
    f.adapter.tronClassCourseworkBatch = vi.fn(async () => { throw new V2Error(403, 'TRONCLASS_AGENT_PERMISSION_REQUIRED'); });
    await expect(f.tools.call('propose_study_plan', args)).rejects.toMatchObject({ code: 'COURSEWORK_CHANGED' });
    expect(f.tools.cards).toEqual([]);
  });
  it('keeps source IDs separate even if a native task copies the namespaced display ID', async () => {
    const f = await fixture();
    f.adapter.work = async () => [{ ...f.exact, id: 'tronclass_12_51', courseId: 'course-a', courseworkSource: undefined,
      courseworkGrantVersion: undefined, courseworkContentHash: undefined }];
    await expect(f.tools.call('propose_study_plan', { ...args, taskIds: ['tronclass_12_51'] }))
      .rejects.toMatchObject({ code: 'UNKNOWN_PENDING_TASK' });
    expect(f.tools.cards).toEqual([]);
  });
  it('preserves the ledger and final source-check budget before starting a school batch', async () => {
    const f = await fixture(false);
    f.adapter.remainingApiCalls = () => 4;
    const value = await loadTronClassStudyTasks(f.adapter, f.school.tasks);
    expect(value.tasks.size).toBe(0);
    expect(value.unavailable).toEqual([{ id: 'tronclass_12_51', reason: 'API_BUDGET_EXCEEDED' }]);
    expect(f.adapter.tronClassCourseworkBatch).not.toHaveBeenCalled();
  });
  it('plans the verified subset when only one final school check fits the budget', async () => {
    const f = await fixture(false);
    f.school.tasks = summarizeTronClassDueWork(reply({ homework: [homework(), homework(52), homework(53)] })).tasks;
    f.adapter.remainingApiCalls = () => 5;
    const value = await loadTronClassStudyTasks(f.adapter, f.school.tasks);
    expect([...value.tasks.keys()]).toEqual(['tronclass_12_51']);
    expect(value.unavailable.map(task => task.id)).toEqual(['tronclass_12_52', 'tronclass_12_53']);
    expect(f.adapter.tronClassCourseworkBatch).toHaveBeenCalledExactlyOnceWith([f.school.tasks[0].courseworkSource]);
  });
  it.each([false, true])('reserves enough calls for four school assignments within the allowance (context first=%s)', async contextFirst => {
    const f = await fixture(false);
    f.school.tasks = summarizeTronClassDueWork(reply({ homework: [homework(), homework(52), homework(53), homework(54)] })).tasks;
    // A fresh real request has already spent its principal read. School read
    // plus account check cost two; the native index costs one even when empty.
    let remaining = 11;
    f.adapter.remainingApiCalls = () => remaining;
    f.adapter.tronClassDueWork = vi.fn(async () => { remaining -= 2; return structuredClone(f.school); });
    f.adapter.courses = vi.fn(async () => { remaining--; return { courses: [], partial: false }; });
    const batch = f.adapter.tronClassCourseworkBatch!;
    f.adapter.tronClassCourseworkBatch = vi.fn(async (targets: readonly TronClassCourseworkSource[]) => { remaining -= 3; return batch(targets); });
    const ledger = f.adapter.ledger;
    f.adapter.ledger = async () => { remaining--; return ledger(); };
    f.adapter.assertTronClassCourseworkCurrent = vi.fn(async () => { remaining--; });
    if (contextFirst) {
      const context = await f.tools.context();
      expect((context.due as Obj[]).map(task => task.id)).toEqual(['tronclass_12_51', 'tronclass_12_52', 'tronclass_12_53']);
      expect(context).toMatchObject({ source: 'personal-imports / class-workspaces / tronclass' });
    }
    const result = (await f.tools.call('propose_study_plan', { ...args, to: '22:00' })).value as Obj;
    expect(result.planned).toHaveLength(4);
    expect(result.unplanned).toBe(0);
    expect(f.adapter.courses).toHaveBeenCalledExactlyOnceWith({ purpose: 'coursework', reserveApiCalls: contextFirst ? 7 : 8 });
    expect(f.adapter.assertTronClassCourseworkCurrent).toHaveBeenCalledTimes(4);
    expect(remaining).toBe(0);
    expect(f.writes).toEqual([]);
  });
});

it('retains explicitly requested domains beside study planning and distinguishes unfinished reads', () => {
  const question = '幫我依待繳作業安排讀書，查公車到站，還有我的科系';
  const names = selectTools(question, false, 'pu');
  expect(names).toEqual(expect.arrayContaining(['get_due_work', 'propose_study_plan', 'find_free_time', 'get_transit', 'get_my_profile']));
  expect(new Set(names).size).toBe(names.length);
  expect(names.length).toBeLessThanOrEqual(8);
  expect(toolSelectionNotice(question, false, ['propose_study_plan'], 'pu')).toContain('尚未完成查詢');
});
