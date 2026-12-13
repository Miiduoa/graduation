// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { parseCourseworkWorkloadRequest, parseCourseworkWorkloadResult,
  type CourseworkWorkloadRequest } from '@campus/shared/src/courseworkWorkload';
import { confirm } from './actions';
import { V2Error, type Task } from './contracts';
import { fixtureAdapter, fixtureBinding, FIXTURE_NOW, FIXTURE_SECRET } from './fixtures';
import { prepareCourseworkWorkload } from './courseworkWorkload';

let sequence = 0;
const selected = { workspaceId: 'course-a', taskId: 'task-urgent', kind: 'assignment' as const, estimatedMinutes: 90 };
const request = (patch: Partial<CourseworkWorkloadRequest> = {}): CourseworkWorkloadRequest => ({
  tasks: [{ ...selected }], dailyBudgetMinutes: 30, sessionMinutes: 30, fromTime: '12:00', toTime: '18:00', ...patch,
});
function fixture() {
  const f = fixtureAdapter();
  let current: Task[] = [{ id: 'task-urgent', courseId: 'course-a', kind: 'assignment', title: '報告',
    dueAt: '2026-11-07T23:59:00+08:00', state: 'open', submitted: false }];
  f.adapter.workloadCourse = vi.fn(async id => current.some(task => task.courseId === id) ? { id, title: `課程 ${id}` } : null);
  f.adapter.course = async id => f.adapter.workloadCourse!(id);
  f.adapter.work = vi.fn(async id => structuredClone(current.filter(task => task.courseId === id)));
  const binding = { ...fixtureBinding, conversationId: `workload-${++sequence}` };
  const prepare = (workload = request(), writes = true, signal = new AbortController().signal) =>
    prepareCourseworkWorkload({ workload, writes, signal, adapter: f.adapter, binding, secret: FIXTURE_SECRET, now: FIXTURE_NOW });
  return { ...f, binding, prepare, setTasks: (tasks: Task[]) => { current = tasks; }, tasks: () => structuredClone(current) };
}
beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(FIXTURE_NOW); });
afterEach(() => { vi.restoreAllMocks(); });

it('splits 90 minutes across three actual days and confirms its signed cards in order with readback', async () => {
  const f = fixture(), result = await f.prepare();
  expect(result.stopReason).toBe('');
  expect(result.workload).toMatchObject({ plannedMinutes: 90, unplannedMinutes: 0, sourceCoverage: 'complete' });
  expect(result.workload.sessions).toHaveLength(3);
  expect(new Set(result.workload.sessions.map(slot => slot.startAt.slice(0, 10))).size).toBe(3);
  expect(f.writes).toHaveLength(0);
  expect(f.adapter.work).toHaveBeenCalledTimes(1);
  expect(f.adapter.workloadCourse).toHaveBeenCalledTimes(2);
  for (const card of result.cards) {
    const receipt = await confirm(f.binding, { token: card.token, args: card.args }, FIXTURE_SECRET, FIXTURE_NOW, f.adapter, true);
    expect(receipt).toMatchObject({ status: 'verified', storage: 'synced' });
  }
  expect(f.writes).toHaveLength(3);
  await confirm(f.binding, { token: result.cards[0].token, args: result.cards[0].args }, FIXTURE_SECRET, FIXTURE_NOW, f.adapter, true);
  expect(f.writes).toHaveLength(3);
});

it('shows the exact shortage before the deadline instead of moving work after it', async () => {
  const f = fixture();
  f.setTasks(f.tasks().map(task => ({ ...task, dueAt: '2026-11-04T11:00:00+08:00' })));
  const result = await f.prepare(request({ fromTime: '10:30', toTime: '18:00', dailyBudgetMinutes: 120 }));
  expect(result.workload.plannedMinutes).toBeGreaterThan(0);
  expect(result.workload.plannedMinutes).toBeLessThan(30);
  expect(result.workload.unplannedMinutes).toBe(90 - result.workload.plannedMinutes);
  expect(result.workload.sessions.every(slot => Date.parse(slot.endAt) <= Date.parse('2026-11-04T11:00:00+08:00'))).toBe(true);
  expect(result.stopReason).toBe('WORKLOAD_PARTIAL');
});

it('keeps exact whole-minute totals when the request starts between minute boundaries', async () => {
  const now = Date.parse('2026-12-11T17:57:59.993+08:00');
  vi.mocked(Date.now).mockReturnValue(now);
  const f = fixture();
  f.setTasks(f.tasks().map(task => ({ ...task, dueAt: '2026-12-13T23:59:00+08:00' })));
  const result = await prepareCourseworkWorkload({ workload: request({
    tasks: [{ ...selected, estimatedMinutes: 30 }], fromTime: '18:00', toTime: '18:30',
  }), writes: true, signal: new AbortController().signal, adapter: f.adapter, binding: f.binding,
  secret: FIXTURE_SECRET, now });
  expect(result.workload).toMatchObject({ plannedMinutes: 30, unplannedMinutes: 0 });
  expect(result.workload.sessions).toHaveLength(1);
  expect(result.workload.sessions[0]).toMatchObject({
    startAt: '2026-12-11T10:00:00.000Z', endAt: '2026-12-11T10:30:00.000Z', minutes: 30,
  });
  expect(result.cards).toHaveLength(1);
});

it('reads work once per course and keeps same IDs in different courses separate', async () => {
  const f = fixture(), first = f.tasks()[0];
  f.setTasks([first, { ...first, courseId: 'course-b', title: '另一門課的報告' },
    { ...first, id: 'task-second', title: '另一項作業' }]);
  const input = request({ tasks: [{ ...selected, estimatedMinutes: 20 },
    { ...selected, workspaceId: 'course-b', estimatedMinutes: 15 },
    { ...selected, taskId: 'task-second', estimatedMinutes: 10 }], dailyBudgetMinutes: 120 });
  const result = await f.prepare(input);
  expect(result.workload.tasks.map(task => task.plannedMinutes)).toEqual([20, 15, 10]);
  expect(f.adapter.work).toHaveBeenCalledTimes(2);
  expect(f.adapter.workloadCourse).toHaveBeenCalledTimes(4);
  expect(new Set(result.workload.sessions.map(slot => {
    if (slot.source === 'tronclass') throw new Error('Expected a native session');
    return JSON.stringify([slot.workspaceId, slot.taskId]);
  })).size).toBe(3);
});

it.each(['submitted', 'closed', 'deadline_missing', 'deadline_invalid', 'deadline'])('keeps a selected %s task visible without a write proposal', async reason => {
  const f = fixture();
  f.setTasks(f.tasks().map(task => ({ ...task,
    ...(reason === 'submitted' ? { submitted: true } : {}),
    ...(reason === 'closed' ? { state: 'closed' } : {}),
    ...(reason === 'deadline_missing' ? { dueAt: null } : {}),
    ...(reason === 'deadline_invalid' ? { dueAt: '2026-02-30T12:00:00+08:00' } : {}),
    ...(reason === 'deadline' ? { dueAt: '2026-11-04T10:00:00+08:00' } : {}),
  })));
  const result = await f.prepare();
  expect(result.workload.tasks[0]).toMatchObject({ plannedMinutes: 0, unplannedMinutes: 90, reasons: [reason] });
  expect(result.workload.sessions).toEqual([]);
  expect(result.cards).toEqual([]);
  expect(f.writes).toEqual([]);
});

it.each(['submitted', 'deadline', 'title'])('rechecks a changed %s source at confirmation', async change => {
  const f = fixture(), result = await f.prepare();
  f.setTasks(f.tasks().map(task => ({ ...task,
    ...(change === 'submitted' ? { submitted: true } : {}),
    ...(change === 'deadline' ? { dueAt: '2026-11-04T11:00:00+08:00' } : {}),
    ...(change === 'title' ? { title: '老師更新了作業' } : {}),
  })));
  await expect(confirm(f.binding, { token: result.cards[0].token, args: result.cards[0].args }, FIXTURE_SECRET, FIXTURE_NOW, f.adapter, true))
    .rejects.toMatchObject({ code: 'COURSEWORK_CHANGED' });
  expect(f.writes).toHaveLength(0);
});

it('revocation during a course read clears all source facts and produces no card', async () => {
  const f = fixture();
  f.adapter.workloadCourse = vi.fn().mockResolvedValueOnce({ id: 'course-a', title: 'Private course' }).mockResolvedValue(null);
  const result = await f.prepare();
  expect(result.workload.sourceCoverage).toBe('partial');
  expect(result.workload.tasks[0]).toMatchObject({ title: null, courseTitle: null, dueAt: null, reasons: ['selection_unavailable'] });
  expect(result.cards).toHaveLength(0);
});

it.each(['missing', 'unplaced'])('does not infer free days from a %s timetable', async kind => {
  const f = fixture(), original = await f.adapter.ledger();
  f.adapter.ledger = async () => ({ ...original, records: kind === 'missing'
    ? original.records.filter(row => row.kind !== 'timetable')
    : original.records.map(row => row.kind === 'timetable' ? { ...row, startTime: undefined, endTime: undefined } : row) });
  const result = await f.prepare();
  expect(result.stopReason).toBe('SCHEDULE_INCOMPLETE');
  expect(result.workload.tasks[0].reasons).toEqual(['schedule_unavailable']);
  expect(result.cards).toHaveLength(0);
  expect(f.adapter.work).not.toHaveBeenCalled();
});

it('does not let a future term hide the current term when the active term is unknown', async () => {
  const f = fixture(), original = await f.adapter.ledger();
  const source = original.records.find(row => row.kind === 'timetable')!;
  f.adapter.ledger = async () => ({ ...original, records: [
    { ...source, id: 'current-term', academicYear: '115', semester: '1',
      dayOfWeek: 5, startTime: '18:00', endTime: '20:00' },
    { ...source, id: 'future-term', academicYear: '115', semester: '2',
      dayOfWeek: 1, startTime: '10:00', endTime: '12:00' },
  ] });
  const result = await f.prepare(request({ fromTime: '18:00', toTime: '20:00' }));
  expect(result.stopReason).toBe('SCHEDULE_INCOMPLETE');
  expect(result.workload.tasks[0].reasons).toEqual(['schedule_unavailable']);
  expect(result.cards).toEqual([]);
  expect(f.adapter.work).not.toHaveBeenCalled();
});

it('keeps a long source title canonical when its event-title limit ends in whitespace', async () => {
  const f = fixture();
  f.setTasks(f.tasks().map(task => ({ ...task, title: 'A'.repeat(114) + ' B'.repeat(20) })));
  const result = await f.prepare(request({ tasks: [{ ...selected, estimatedMinutes: 10 }] }));
  expect(result.cards).toHaveLength(1);
  expect(result.cards[0].args.title).toBe('準備作業：' + 'A'.repeat(114));
  expect(result.workload.plannedMinutes).toBe(10);
});

it('offers a read-only preview when writes are disabled', async () => {
  const f = fixture(), result = await f.prepare(request(), false);
  expect(result.stopReason).toBe('WRITES_DISABLED');
  expect(result.workload.plannedMinutes).toBe(90);
  expect(result.workload.sessions.every(slot => slot.cardIndex === null)).toBe(true);
  expect(result.cards).toEqual([]);
  expect(f.writes).toEqual([]);
});

it('caps at 12 cards and counts every remaining minute as unplanned', async () => {
  const f = fixture();
  const result = await f.prepare(request({ tasks: [{ ...selected, estimatedMinutes: 480 }],
    sessionMinutes: 5, dailyBudgetMinutes: 480, fromTime: '08:00', toTime: '22:00' }));
  expect(result.cards).toHaveLength(12);
  expect(result.workload.plannedMinutes).toBe(60);
  expect(result.workload.unplannedMinutes).toBe(420);
  expect(result.workload.tasks[0].reasons).toContain('session_limit');
});

it('reserves complete authorization reads and reports every course beyond the API budget', async () => {
  const f = fixture(), first = f.tasks()[0];
  f.setTasks(['course-a', 'course-b', 'course-c'].map(courseId => ({ ...first, courseId })));
  let remaining = 8;
  f.adapter.remainingApiCalls = () => remaining;
  f.adapter.workloadCourse = vi.fn(async id => { remaining--; return { id, title: id }; });
  f.adapter.work = vi.fn(async id => { remaining -= 2; return f.tasks().filter(task => task.courseId === id); });
  const result = await f.prepare(request({ tasks: ['course-a', 'course-b', 'course-c'].map(workspaceId =>
    ({ ...selected, workspaceId, estimatedMinutes: 10 })), dailyBudgetMinutes: 120 }));
  expect(result.workload.plannedMinutes).toBe(20);
  expect(result.workload.unplannedMinutes).toBe(10);
  expect(result.workload.sourceCoverage).toBe('partial');
  expect(result.workload.tasks[2]).toMatchObject({ title: null, reasons: ['api_budget'] });
  expect(f.adapter.work).toHaveBeenCalledTimes(2);
  expect(remaining).toBe(0);
});

it('rejects an unpermitted preview and never reads the private source', async () => {
  const f = fixture();
  f.adapter.permissions = async () => ({ createPersonalEvent: false, prepareFoodOrder: false, submitAssignment: false, submitTronClassHomework: false });
  await expect(f.prepare()).rejects.toMatchObject({ code: 'ASSISTANT_PERMISSION_DENIED' });
  expect(f.adapter.work).not.toHaveBeenCalled();
});

it('a source outage remains partial, while session invalidation fails the request', async () => {
  const f = fixture();
  f.adapter.work = async () => { throw new V2Error(503, 'UPSTREAM_UNAVAILABLE'); };
  expect((await f.prepare()).workload.tasks[0].reasons).toEqual(['source_unavailable']);
  f.adapter.work = async () => { throw new V2Error(401, 'SESSION_CHANGED'); };
  await expect(f.prepare()).rejects.toMatchObject({ status: 401 });
});

it('does not issue cards after cancellation or final permission revocation', async () => {
  const f = fixture(), controller = new AbortController();
  f.adapter.work = async () => { controller.abort(); return f.tasks(); };
  await expect(f.prepare(request(), true, controller.signal)).rejects.toThrow();
  const g = fixture();
  g.adapter.permissions = vi.fn().mockResolvedValueOnce({ createPersonalEvent: true, prepareFoodOrder: false, submitAssignment: false, submitTronClassHomework: false })
    .mockResolvedValue({ createPersonalEvent: false, prepareFoodOrder: false, submitAssignment: false, submitTronClassHomework: false });
  await expect(g.prepare()).rejects.toMatchObject({ code: 'ASSISTANT_PERMISSION_DENIED' });
  expect(g.writes).toHaveLength(0);
});

it.each([
  { tasks: [] }, { tasks: [selected, selected] }, { tasks: [{ ...selected, estimatedMinutes: NaN }] },
  { tasks: [{ ...selected, workspaceId: '../another' }] }, { tasks: [{ ...selected, title: 'caller-owned title' }] },
  { dailyBudgetMinutes: 0 }, { dailyBudgetMinutes: 481 }, { sessionMinutes: 4 }, { sessionMinutes: 121 },
  { fromTime: '20:00', toTime: '08:00' }, { fromTime: '8:00' }, { accountId: 'another-owner' },
  { tasks: Array.from({ length: 7 }, (_, index) => ({ ...selected, taskId: `task-${index}` })) },
  { tasks: Array.from({ length: 5 }, (_, index) => ({ ...selected, workspaceId: `course-${index}` })) },
])('rejects malformed selection/settings %j', patch => {
  expect(() => parseCourseworkWorkloadRequest({ ...request(), ...patch })).toThrow();
});

it('validates response scope, source identities, minute totals, dates and the exact signed-card mapping', async () => {
  const f = fixture(), input = request(), result = await f.prepare(input);
  const expected = { schoolId: f.binding.schoolId, request: input, cards: result.cards };
  expect(parseCourseworkWorkloadResult(result.workload, expected)).toEqual(result.workload);
  const mutations: Array<(value: typeof result.workload) => void> = [
    value => { value.schoolId = 'another-school'; },
    value => {
      if (value.tasks[0].source === 'tronclass') throw new Error('Expected a native task');
      value.tasks[0].taskId = 'another-task';
    },
    value => { value.tasks.push({ ...value.tasks[0] }); },
    value => { value.tasks[0].plannedMinutes++; },
    value => { value.plannedMinutes++; },
    value => { value.sessions[0].minutes++; },
    value => { value.sessions[0].cardIndex = 1; },
    value => {
      if (value.sessions[0].source === 'tronclass') throw new Error('Expected a native session');
      value.sessions[0].workspaceId = 'another-course';
    },
    value => { value.sessions[0].endAt = '2026-12-01T23:00:00+08:00'; },
    value => { value.sessions[0].startAt = value.sessions[1].startAt; },
    value => { value.fromTime = '00:00'; },
    value => { value.toDate = '2026-12-30'; },
  ];
  for (const mutate of mutations) {
    const changed = structuredClone(result.workload); mutate(changed);
    expect(() => parseCourseworkWorkloadResult(changed, expected)).toThrow();
  }
  expect(() => parseCourseworkWorkloadResult(result.workload, { ...expected, cards: [...result.cards, result.cards[0]] })).toThrow();
  const cards = structuredClone(result.cards);
  cards[0].args.title = '不同的行程';
  expect(() => parseCourseworkWorkloadResult(result.workload, { ...expected, cards })).toThrow();
});
