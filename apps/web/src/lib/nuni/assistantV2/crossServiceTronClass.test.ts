// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseAssistantTaskPlan } from '@campus/shared/src/assistantTaskPlan';
import { NuniError } from '@campus/shared/src/nuni';
import type { TronClassAgentReply } from '../../tronClassAgentTypes';
import { fixtureAdapter, fixtureBinding, FIXTURE_NOW as now, FIXTURE_SECRET as secret } from './fixtures';
import { V2Error, type Task, type TronClassCourseworkSource } from './contracts';
import { operationSignal } from './operation';
import { run, type RunInput } from './runner';
import { summarizeTronClassDueWork, TRONCLASS_ASSISTANT_READ_TIMEOUT_MS } from './tronClassDueWork';
import { readTronClassOverview } from './tronClassOverviewAdapter';
import type { TronClassOverview, TronClassOverviewArgs } from './tronClassOverview';

vi.mock('server-only', () => ({}));
const revision = 'a'.repeat(32), grantVersion = 'b'.repeat(32);
const course = { id: 12, name: '合成資訊課程', code: 'IM101', teachers: [], semester: '115-1', status: 'ongoing',
  courseRole: 'student' as const, studentAuthorized: true, href: 'https://tronclass.pu.edu.tw/course/12/content' };
function schoolReply(): TronClassAgentReply {
  return { source: 'tronclass', requestId: '11111111-1111-4111-8111-111111111111', intent: 'homework',
    revision, grantVersion, fetchedAt: new Date(now).toISOString(), answer: '', selection: null,
    snapshot: { revision, fetchedAt: new Date(now).toISOString(), partial: false, errors: [], courses: [course],
      homework: [{ id: 51, courseId: 12, courseName: course.name, title: '校方作業',
        deadline: '2026-11-05T23:59:00+08:00', deadlineLabel: '11/5 23:59', submitted: false,
        description: '', href: 'https://tronclass.pu.edu.tw/course/12' }], announcements: [], materials: [] },
    preparation: null, actions: [], steps: [], capabilities: { readCourseData: true, downloadMaterials: false,
      prepareHomework: false, submitHomework: false, limitations: [] } };
}
async function fixture(native = false) {
  const f = fixtureAdapter();
  const ledger = await f.adapter.ledger();
  f.adapter.ledger = vi.fn(async () => ({ ...ledger, schoolId: 'pu',
    records: ledger.records.map(record => ({ ...record, schoolId: 'pu' })) }));
  if (!native) f.adapter.courses = vi.fn(async () => ({ courses: [], partial: false }));
  const school = summarizeTronClassDueWork(schoolReply());
  f.adapter.tronClassDueWork = vi.fn(async () => structuredClone(school));
  const exact: Task = { id: '51', courseId: '12', kind: 'assignment', title: '校方作業', dueAt: school.tasks[0].dueAt,
    state: 'open', submitted: false, courseworkSource: school.tasks[0].courseworkSource,
    courseworkGrantVersion: grantVersion, courseworkContentHash: 'c'.repeat(64) };
  f.adapter.tronClassCourseworkBatch = vi.fn(async (targets: readonly TronClassCourseworkSource[]) => ({
    course: { id: '12', title: course.name }, tasks: targets.map(target => ({ ...exact, id: String(target.homeworkId), courseworkSource: target })),
  }));
  f.adapter.assertTronClassCourseworkCurrent = vi.fn(async () => {});
  const materials = schoolReply();
  materials.intent = 'materials';
  // Same-named courses cannot be resolved by a display title. Deliberately
  // include an unrelated feed so the exact-ID projection must exclude it.
  materials.snapshot!.courses.push({ ...course, id: 13 });
  materials.snapshot!.homework = [];
  materials.snapshot!.materials = [12, 13].map(courseId => ({ id: `material-${courseId}`, courseId, courseName: course.name,
    title: courseId === 12 ? '校方資料結構講義' : 'OTHER_COURSE_PRIVATE_MATERIAL', type: 'document',
    href: `https://tronclass.pu.edu.tw/course/${courseId}`, files: [] }));
  const schoolAsk = vi.fn(async () => structuredClone(materials));
  f.adapter.tronClassOverview = vi.fn(async (args: TronClassOverviewArgs) => readTronClassOverview({
    args, accountId: 'pa_synthetic_student', signal: operationSignal() || new AbortController().signal,
    revalidateAccount: async () => {},
  }, { ask: schoolAsk }));
  const nativeMaterials = vi.spyOn(f.adapter, 'materials');
  const dining = vi.spyOn(f.adapter, 'dining');
  const binding = { ...fixtureBinding, schoolId: 'pu', conversationId: crypto.randomUUID() };
  const model = vi.fn<RunInput['model']>().mockRejectedValue(new Error('Compound reads must not call a model'));
  const ask = async (question: string, signal = new AbortController().signal) => {
    const result = await run({ question, history: [], binding, adapter: f.adapter, model,
      secret, now, writes: true, signal, log: () => {} });
    const plan = parseAssistantTaskPlan('taskPlan' in result ? result.taskPlan : null);
    expect(plan).not.toBeNull();
    return { result, plan: plan! };
  };
  return { ...f, school, materials, schoolAsk, nativeMaterials, dining, model, ask };
}
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

describe('compound coursework preserves its school material source', () => {
  it.each([false, true])('uses authorized numeric school identity without sending display IDs to native materials (native=%s)', async native => {
    const f = await fixture(native);
    const { result, plan } = await f.ask('查未交作業，找相關教材，查餐廳');
    expect(f.adapter.tronClassOverview).toHaveBeenCalledExactlyOnceWith({ area: 'materials', courseId: 12, revision });
    expect(f.schoolAsk).toHaveBeenCalledExactlyOnceWith('platform:pa_synthetic_student', {
      question: '查詢 TronClass 教材', courseId: 12, revision,
    });
    expect(f.nativeMaterials.mock.calls.every(([workspaceId]) => workspaceId === 'course-a')).toBe(true);
    if (native) expect(f.nativeMaterials).toHaveBeenCalledExactlyOnceWith('course-a', undefined);
    else expect(f.nativeMaterials).not.toHaveBeenCalled();
    expect(result.answer).toContain('校方資料結構講義（TronClass）');
    expect(result.answer).not.toContain('OTHER_COURSE_PRIVATE_MATERIAL');
    expect(plan.steps.find(step => step.label === '找課程教材')?.status).toBe('completed');
    expect(plan.steps.find(step => step.serviceId === 'cafeteria')?.status).toBe('completed');
    expect(result.cards).toEqual([]);
    expect(f.model).not.toHaveBeenCalled();
    expect(f.writes).toEqual([]);
  });

  it('keeps both binding revisions of one overlapping task so materials grouping sees the conflict', async () => {
    const f = await fixture();
    f.school.tasks.push({ ...f.school.tasks[0],
      courseworkSource: { ...f.school.tasks[0].courseworkSource, revision: 'd'.repeat(32) } });
    const { result, plan } = await f.ask('查未交作業，找相關教材，查餐廳');
    expect(plan.steps.find(step => step.label === '找課程教材')?.status).toBe('blocked');
    expect(f.adapter.tronClassOverview).not.toHaveBeenCalled();
    expect(f.nativeMaterials).not.toHaveBeenCalled();
    expect(f.dining).toHaveBeenCalledOnce();
    expect(result.answer).not.toContain('校方資料結構講義');
  });

  it('deduplicates same-course school work and keeps truncated material coverage partial', async () => {
    const f = await fixture();
    f.school.tasks.push({ ...f.school.tasks[0], id: 'tronclass_12_52',
      courseworkSource: { ...f.school.tasks[0].courseworkSource, homeworkId: 52 } });
    f.materials.snapshot!.materials = Array.from({ length: 10 }, (_, index) => ({
      ...f.materials.snapshot!.materials[0], id: 'material-' + index, title: '校方教材 ' + index,
    }));
    const { result, plan } = await f.ask('查未交作業，找相關教材，查餐廳');
    expect(f.adapter.tronClassOverview).toHaveBeenCalledOnce();
    expect(plan.steps.find(step => step.label === '找課程教材')?.status).toBe('partial');
    expect(result.answer).toContain('尚未查完');
    expect(f.nativeMaterials).not.toHaveBeenCalled();
  });

  it.each(['permission_required', 'not_connected', 'selection_required'] as const)(
    'does not report an unread %s school material source as empty', async unavailable => {
      const f = await fixture();
      f.adapter.tronClassOverview = vi.fn(async (): Promise<TronClassOverview> => ({ source: 'tronclass', area: 'materials',
        href: '/tronclass', partial: true, unavailable }));
      const { result, plan } = await f.ask('查未交作業，找相關教材，查餐廳');
      expect(plan.steps.find(step => step.label === '找課程教材')?.status).toBe('blocked');
      expect(result.answer).not.toContain('已讀取的課程未列出教材');
      expect(f.nativeMaterials).not.toHaveBeenCalled();
      expect(f.dining).toHaveBeenCalledOnce();
      expect(result.cards).toEqual([]);
    });

  it.each(['course', 'revision'] as const)('rejects a returned school %s mismatch', async changed => {
    const f = await fixture();
    f.adapter.tronClassOverview = vi.fn(async (): Promise<TronClassOverview> => ({ source: 'tronclass', area: 'materials',
      href: '/tronclass', partial: false, courseId: changed === 'course' ? 13 : 12,
      revision: changed === 'revision' ? 'd'.repeat(32) : revision,
      materials: [{ id: 'wrong', title: 'WRONG_SOURCE_MATERIAL', course: course.name, href: '/tronclass' }] }));
    const { result, plan } = await f.ask('查未交作業，找相關教材，查餐廳');
    expect(plan.steps.find(step => step.label === '找課程教材')?.status).toBe('blocked');
    expect(result.answer).not.toContain('WRONG_SOURCE_MATERIAL');
    expect(f.nativeMaterials).not.toHaveBeenCalled();
    expect(f.dining).toHaveBeenCalledOnce();
  });

  it.each(['missing-pointer', 'wrong-pointer'] as const)('never turns a %s school display ID into a native workspace', async invalid => {
    const f = await fixture();
    if (invalid === 'missing-pointer') delete (f.school.tasks[0] as Partial<typeof f.school.tasks[number]>).courseworkSource;
    else f.school.tasks[0].courseworkSource.courseId = 13;
    const { plan } = await f.ask('查未交作業，找相關教材，查餐廳');
    expect(plan.steps.find(step => step.label === '找課程教材')?.status).toBe('blocked');
    expect(f.adapter.tronClassOverview).not.toHaveBeenCalled();
    expect(f.nativeMaterials).not.toHaveBeenCalled();
    expect(f.dining).toHaveBeenCalledOnce();
  });

  it('does not fall back to native materials after the school binding changed', async () => {
    const f = await fixture();
    f.schoolAsk.mockRejectedValue(new NuniError(409, 'TRONCLASS_BINDING_CHANGED'));
    const { result, plan } = await f.ask('查未交作業，找相關教材，查餐廳');
    expect(plan.steps.find(step => step.label === '找課程教材')?.status).toBe('blocked');
    expect(result.answer).not.toContain('校方資料結構講義');
    expect(f.nativeMaterials).not.toHaveBeenCalled();
    expect(f.dining).toHaveBeenCalledOnce();
  });

  it('discards private results and stops the independent source on platform session invalidation', async () => {
    const f = await fixture();
    f.schoolAsk.mockRejectedValue(new V2Error(409, 'SESSION_CHANGED'));
    await expect(f.ask('查未交作業，找相關教材，查餐廳')).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
    expect(f.nativeMaterials).not.toHaveBeenCalled();
    expect(f.dining).not.toHaveBeenCalled();
    expect(f.writes).toEqual([]);
  });
});

describe('compound school reads use the same bounded allowance as ordinary reads', () => {
  it.each(['homework', 'materials', 'planning'] as const)('completes a five-second %s source and continues the compound task', async slow => {
    vi.useFakeTimers(); vi.setSystemTime(now);
    const f = await fixture();
    const wait = () => new Promise<void>(resolve => setTimeout(resolve, 5000));
    if (slow === 'homework') {
      const read = f.adapter.tronClassDueWork!;
      f.adapter.tronClassDueWork = vi.fn(async () => { await wait(); return read(); });
    } else if (slow === 'materials') {
      const read = f.adapter.tronClassOverview!;
      f.adapter.tronClassOverview = vi.fn(async (args: TronClassOverviewArgs) => { await wait(); return read(args); });
    } else {
      const read = f.adapter.tronClassCourseworkBatch!;
      f.adapter.tronClassCourseworkBatch = vi.fn(async (targets: readonly TronClassCourseworkSource[]) => { await wait(); return read(targets); });
    }
    const result = f.ask('查未交作業，找相關教材，安排今天18:00到19:00讀書30分鐘，查餐廳');
    await vi.advanceTimersByTimeAsync(5001);
    const { result: reply, plan } = await result;
    expect(reply.steps.some(step => step.status === 'error')).toBe(false);
    expect(plan.steps.find(step => step.label === '找課程教材')?.status).toBe('completed');
    expect(plan.steps.find(step => step.label === '安排作業準備時間')?.status).toBe('ready');
    expect(f.dining).toHaveBeenCalledOnce();
    expect(reply.cards).toHaveLength(1);
    expect(reply.cards[0].coursework).toBe(true);
    expect(f.writes).toEqual([]);
  });

  it('cancels a source at the bounded deadline without authorizing late work, and retains independent reads', async () => {
    vi.useFakeTimers(); vi.setSystemTime(now);
    const f = await fixture();
    let sourceSignal: AbortSignal | undefined;
    let release!: () => void;
    f.adapter.tronClassDueWork = vi.fn(async () => {
      sourceSignal = operationSignal();
      await new Promise<void>(resolve => { release = resolve; });
      return structuredClone(f.school);
    });
    const result = f.ask('查未交作業，找相關教材，安排今天18:00到19:00讀書30分鐘，查餐廳');
    await vi.advanceTimersByTimeAsync(TRONCLASS_ASSISTANT_READ_TIMEOUT_MS + 1);
    const { result: reply, plan } = await result;
    expect(sourceSignal?.aborted).toBe(true);
    expect(reply.steps).toContainEqual(expect.objectContaining({ name: 'get_due_work', status: 'error', summary: 'DEADLINE_EXCEEDED' }));
    expect(plan.steps.find(step => step.label === '找課程教材')?.status).toBe('blocked');
    expect(plan.steps.find(step => step.label === '安排作業準備時間')?.status).toBe('blocked');
    expect(f.dining).toHaveBeenCalledOnce();
    expect(reply.cards).toEqual([]);
    release(); await vi.advanceTimersByTimeAsync(1);
    expect(f.adapter.courses).not.toHaveBeenCalled();
    expect(f.adapter.tronClassOverview).not.toHaveBeenCalled();
    expect(f.adapter.tronClassCourseworkBatch).not.toHaveBeenCalled();
    expect(f.writes).toEqual([]);
  });
});
