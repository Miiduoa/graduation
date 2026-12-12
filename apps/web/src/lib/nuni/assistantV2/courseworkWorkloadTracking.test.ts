// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { parseCourseworkWorkloadRequest, parseCourseworkWorkloadResult,
  type CourseworkWorkloadExistingPlan, type CourseworkWorkloadRequest } from '@campus/shared/src/courseworkWorkload';
import { beginProposal, confirm, eventRecord, signCard } from './actions';
import { studyGuardForTask } from './courseworkStudy';
import { prepareCourseworkWorkload } from './courseworkWorkload';
import { fixtureAdapter, fixtureBinding, FIXTURE_NOW, FIXTURE_SECRET } from './fixtures';
import type { Binding, Card, CourseworkStudyGuard, EventArgs, Task } from './contracts';

let sequence = 0;
const selected = { workspaceId: 'course-a', taskId: 'task-a', kind: 'assignment' as const, estimatedMinutes: 90 };
const request = (patch: Partial<CourseworkWorkloadRequest> = {}): CourseworkWorkloadRequest => ({
  tasks: [{ ...selected }], dailyBudgetMinutes: 120, sessionMinutes: 30, fromTime: '12:00', toTime: '18:00', ...patch,
});
const source = (patch: Partial<Task> = {}): Task => ({ id: 'task-a', courseId: 'course-a', kind: 'assignment',
  title: '期末報告', dueAt: '2026-11-07T23:59:00+08:00', state: 'open', submitted: false, ...patch });
const event = (startTime: string, endTime: string, date = '2026-11-04'): EventArgs =>
  ({ title: '準備作業：期末報告', date, allDay: false, startTime, endTime });
const proof = (binding: Binding, card: Card): CourseworkWorkloadExistingPlan => ({
  issuedContext: binding.session, conversationId: binding.conversationId, token: card.token,
  args: { ...card.args } as EventArgs,
});

function fixture() {
  const f = fixtureAdapter();
  let current = [source()];
  const binding = { ...fixtureBinding, session: 's'.repeat(43), conversationId: `tracked-workload-${++sequence}` };
  f.adapter.workloadCourse = vi.fn(async id => current.some(task => task.courseId === id) ? { id, title: id } : null);
  f.adapter.course = id => f.adapter.workloadCourse!(id);
  f.adapter.work = vi.fn(async id => structuredClone(current.filter(task => task.courseId === id)));
  const prepare = (workload = request(), now = FIXTURE_NOW, writes = true) => prepareCourseworkWorkload({
    workload, now, writes, adapter: f.adapter, binding, secret: FIXTURE_SECRET, signal: new AbortController().signal,
  });
  // Seed an already persisted event with its actual signed provenance. This is
  // setup for fresh read validation, not a shortcut through the confirmation UI.
  const saved = async (task: Task, args: EventArgs, issuedAt = FIXTURE_NOW - 600_000, owner = binding,
    policy: CourseworkStudyGuard['policy'] = 'study') => {
    const ledger = await f.adapter.ledger();
    const card = signCard(owner, 'propose_personal_event', args, ledger.revision, FIXTURE_SECRET,
      issuedAt, beginProposal(owner, issuedAt), undefined, studyGuardForTask(task, policy));
    await f.adapter.write({ schoolId: binding.schoolId, expectedRevision: ledger.revision,
      records: [...ledger.records, eventRecord(args, binding.schoolId, card.mutationId, issuedAt)], mutationId: card.mutationId });
    return { card, proof: proof(owner, card) };
  };
  return { ...f, binding, prepare, saved, setTasks: (tasks: Task[]) => { current = tasks; } };
}
beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(FIXTURE_NOW); });
afterEach(() => { vi.restoreAllMocks(); });

it('after saving 30 minutes, a new request for 90 minutes only proposes the uncovered 60', async () => {
  const f = fixture();
  const first = await f.prepare(request({ tasks: [{ ...selected, estimatedMinutes: 30 }] }));
  const card = first.cards[0];
  expect(await confirm(f.binding, { token: card.token, args: card.args }, FIXTURE_SECRET, FIXTURE_NOW, f.adapter, true))
    .toMatchObject({ status: 'verified' });
  vi.mocked(f.adapter.work).mockClear();
  const second = await f.prepare(request({ existingPlans: [proof(f.binding, card)] }));
  expect(second.workload).toMatchObject({ reservedMinutes: 30, plannedMinutes: 60, unplannedMinutes: 0 });
  expect(second.workload.tasks[0]).toMatchObject({ reservedMinutes: 30, plannedMinutes: 60, unplannedMinutes: 0 });
  expect(second.cards).toHaveLength(2);
  expect(f.adapter.work).toHaveBeenCalledTimes(1);
  expect(f.writes).toHaveLength(1);
  expect(second.workload).not.toHaveProperty('existingPlans');
  for (const added of second.cards)
    expect(await confirm(f.binding, { token: added.token, args: added.args }, FIXTURE_SECRET, FIXTURE_NOW, f.adapter, true))
      .toMatchObject({ status: 'verified' });
  expect(f.writes).toHaveLength(3);
});

it('counts an expired signed proof for reads without restoring its permission to write', async () => {
  const f = fixture(), previous = await f.saved(source(), event('12:00', '12:30'));
  await expect(confirm(f.binding, { token: previous.card.token, args: previous.card.args }, FIXTURE_SECRET,
    FIXTURE_NOW, f.adapter, true)).rejects.toMatchObject({ code: 'CONFIRMATION_INVALID' });
  const result = await f.prepare(request({ existingPlans: [previous.proof] }));
  expect(result.workload.reservedMinutes).toBe(30);
});

it('deduplicates repeated proof and overlapping periods for the same assignment', async () => {
  const f = fixture();
  const a = await f.saved(source(), event('12:00', '12:30'));
  const b = await f.saved(source(), event('12:15', '12:45'));
  const result = await f.prepare(request({ existingPlans: [a.proof, a.proof, b.proof] }));
  expect(result.workload).toMatchObject({ reservedMinutes: 45, plannedMinutes: 45, unplannedMinutes: 0 });
});

it('caps coverage when the user lowers the estimate without deleting the longer existing event', async () => {
  const f = fixture(), previous = await f.saved(source(), event('12:00', '12:30'));
  const result = await f.prepare(request({ tasks: [{ ...selected, estimatedMinutes: 10 }], existingPlans: [previous.proof] }));
  expect(result.workload).toMatchObject({ reservedMinutes: 10, plannedMinutes: 0, unplannedMinutes: 0 });
  expect(result.cards).toEqual([]);
  expect(f.snapshot().records.some(row => row.id === previous.card.mutationId && row.endTime === '12:30')).toBe(true);
});

it('only credits full future minutes of an ongoing session', async () => {
  const f = fixture(), previous = await f.saved(source(), event('12:00', '13:00'));
  const now = Date.parse('2026-11-04T12:10:30+08:00');
  vi.mocked(Date.now).mockReturnValue(now);
  const result = await f.prepare(request({ existingPlans: [previous.proof] }), now);
  expect(result.workload).toMatchObject({ reservedMinutes: 49, plannedMinutes: 41, unplannedMinutes: 0 });
});

it('does not treat an elapsed session as completed coursework', async () => {
  const f = fixture(), previous = await f.saved(source(), event('11:00', '11:30'));
  const now = Date.parse('2026-11-04T12:00:00+08:00');
  vi.mocked(Date.now).mockReturnValue(now);
  const result = await f.prepare(request({ existingPlans: [previous.proof] }), now);
  expect(result.workload).toMatchObject({ reservedMinutes: 0, plannedMinutes: 90, unplannedMinutes: 0 });
});

it('subtracts other-course saved study time from the same daily budget without reading that course', async () => {
  const f = fixture();
  f.setTasks([source({ dueAt: '2026-11-04T18:00:00+08:00' })]);
  const other = await f.saved(source({ courseId: 'course-other', id: 'other' }), event('12:00', '13:00'));
  const result = await f.prepare(request({ tasks: [{ ...selected, estimatedMinutes: 120 }],
    sessionMinutes: 120, existingPlans: [other.proof, other.proof] }));
  expect(result.workload).toMatchObject({ reservedMinutes: 0, plannedMinutes: 60, unplannedMinutes: 60 });
  expect(f.adapter.work).toHaveBeenCalledExactlyOnceWith('course-a');
  expect(vi.mocked(f.adapter.workloadCourse!).mock.calls.every(([id]) => id === 'course-a')).toBe(true);
});

it('unions overlapping unselected reservations instead of charging their time twice', async () => {
  const f = fixture();
  f.setTasks([source({ dueAt: '2026-11-04T18:00:00+08:00' })]);
  const a = await f.saved(source({ courseId: 'course-other', id: 'a' }), event('12:00', '13:00'));
  const b = await f.saved(source({ courseId: 'course-third', id: 'b' }), event('12:15', '12:45'));
  const result = await f.prepare(request({ tasks: [{ ...selected, estimatedMinutes: 120 }],
    sessionMinutes: 120, existingPlans: [a.proof, b.proof] }));
  expect(result.workload).toMatchObject({ reservedMinutes: 0, plannedMinutes: 60, unplannedMinutes: 60 });
});

it('does not credit the same minute to two selected assignments', async () => {
  const f = fixture(), second = source({ id: 'task-b' });
  f.setTasks([source(), second]);
  const a = await f.saved(source(), event('12:00', '12:30'));
  const b = await f.saved(second, event('12:15', '12:45'));
  const result = await f.prepare(request({ tasks: [selected, { ...selected, taskId: 'task-b' }],
    existingPlans: [a.proof, b.proof] }));
  expect(result.workload).toMatchObject({ reservedMinutes: 0, plannedMinutes: 0, unplannedMinutes: 180 });
  expect(result.workload.tasks.every(task => task.reasons.includes('existing_plan_unavailable'))).toBe(true);
  expect(result.cards).toEqual([]);
});

it.each(['missing', 'edited'])('blocks new allocation when an existing saved event is %s', async state => {
  const f = fixture(), previous = await f.saved(source(), event('12:00', '12:30'));
  const ledger = f.snapshot();
  f.adapter.ledger = async () => ({ ...ledger, records: state === 'missing'
    ? ledger.records.filter(row => row.id !== previous.card.mutationId)
    : ledger.records.map(row => row.id === previous.card.mutationId ? { ...row, title: '使用者改過' } : row) });
  const result = await f.prepare(request({ existingPlans: [previous.proof] }));
  expect(result.workload).toMatchObject({ reservedMinutes: 0, plannedMinutes: 0, unplannedMinutes: 90 });
  expect(result.workload.tasks[0].reasons).toContain('existing_plan_changed');
  expect(result.cards).toEqual([]);
});

it('does not ignore an edited unselected reservation when computing the shared daily budget', async () => {
  const f = fixture(), previous = await f.saved(source({ courseId: 'other' }), event('12:00', '13:00'));
  const ledger = f.snapshot();
  f.adapter.ledger = async () => ({ ...ledger, records: ledger.records.map(row => row.id === previous.card.mutationId
    ? { ...row, startTime: '15:00', endTime: '15:30' } : row) });
  const result = await f.prepare(request({ existingPlans: [previous.proof] }));
  expect(result.workload.tasks[0].reasons).toContain('existing_plan_changed');
  expect(result.cards).toEqual([]);
});

it.each([
  { name: 'past to future', original: event('11:00', '11:30'), current: event('15:00', '15:30'),
    now: Date.parse('2026-11-04T12:00:00+08:00') },
  { name: 'outside to inside the seven-day horizon', original: event('12:00', '12:30', '2026-11-12'),
    current: event('12:00', '12:30', '2026-11-05'), now: FIXTURE_NOW },
])('detects an original event moved from $name before discarding its old interval', async ({ original, current, now }) => {
  const f = fixture(), task = source({ dueAt: '2026-11-20T23:59:00+08:00' });
  f.setTasks([task]);
  const previous = await f.saved(task, original), ledger = f.snapshot();
  f.adapter.ledger = async () => ({ ...ledger, records: ledger.records.map(row => row.id === previous.card.mutationId
    ? { ...row, ...current } : row) });
  vi.mocked(Date.now).mockReturnValue(now);
  const result = await f.prepare(request({ existingPlans: [previous.proof] }), now);
  expect(result.workload).toMatchObject({ reservedMinutes: 0, plannedMinutes: 0, unplannedMinutes: 90 });
  expect(result.workload.tasks[0].reasons).toContain('existing_plan_changed');
  expect(result.cards).toEqual([]);
});

it.each(['deadline', 'title'])('blocks stale source coverage after the %s changes', async change => {
  const f = fixture(), previous = await f.saved(source(), event('12:00', '12:30'));
  f.setTasks([source(change === 'deadline' ? { dueAt: '2026-11-06T12:00:00+08:00' } : { title: '新的報告題目' })]);
  const result = await f.prepare(request({ existingPlans: [previous.proof] }));
  expect(result.workload).toMatchObject({ reservedMinutes: 0, plannedMinutes: 0 });
  expect(result.workload.tasks[0].reasons).toContain('existing_source_changed');
  expect(result.cards).toEqual([]);
});

it.each(['11:50', '12:15'])('does not credit an authentic imported event ending after the %s deadline', async deadline => {
  const f = fixture(), task = source({ dueAt: `2026-11-04T${deadline}:00+08:00` });
  f.setTasks([task]);
  const previous = await f.saved(task, event('12:00', '12:30'));
  const result = await f.prepare(request({ existingPlans: [previous.proof] }));
  expect(result.workload).toMatchObject({ reservedMinutes: 0, plannedMinutes: 0, unplannedMinutes: 90 });
  expect(result.workload.tasks[0].reasons).toContain('existing_plan_unavailable');
  expect(result.cards).toEqual([]);
});

it.each([
  { name: 'duration', args: event('12:00', '12:45') },
  { name: 'five-minute grid', args: event('12:01', '12:31') },
])('rechecks the original coursework-gap $name before crediting an imported event', async ({ args }) => {
  const f = fixture(), previous = await f.saved(source(), args, FIXTURE_NOW - 600_000, f.binding, 'coursework-gap');
  const result = await f.prepare(request({ existingPlans: [previous.proof] }));
  expect(result.workload).toMatchObject({ reservedMinutes: 0, plannedMinutes: 0, unplannedMinutes: 90 });
  expect(result.workload.tasks[0].reasons).toContain('existing_plan_unavailable');
  expect(result.cards).toEqual([]);
});

it('retains valid coursework-gap coverage after it has started, using only full remaining minutes', async () => {
  const f = fixture(), previous = await f.saved(source(), event('12:00', '12:30'),
    FIXTURE_NOW - 600_000, f.binding, 'coursework-gap');
  const now = Date.parse('2026-11-04T12:10:30+08:00');
  vi.mocked(Date.now).mockReturnValue(now);
  const result = await f.prepare(request({ existingPlans: [previous.proof] }), now);
  expect(result.workload).toMatchObject({ reservedMinutes: 19, plannedMinutes: 71, unplannedMinutes: 0 });
});

it('keeps submitted work explicit without crediting a study session as a submission', async () => {
  const f = fixture(), previous = await f.saved(source(), event('12:00', '12:30'));
  f.setTasks([source({ submitted: true })]);
  const result = await f.prepare(request({ existingPlans: [previous.proof] }));
  expect(result.workload.tasks[0]).toMatchObject({ reservedMinutes: 0, plannedMinutes: 0, reasons: ['submitted'] });
});

it('cannot credit or replan a selected source after membership is revoked', async () => {
  const f = fixture(), previous = await f.saved(source(), event('12:00', '12:30'));
  f.adapter.workloadCourse = vi.fn(async () => null);
  const result = await f.prepare(request({ existingPlans: [previous.proof] }));
  expect(result.workload.tasks[0]).toMatchObject({ title: null, reservedMinutes: 0, plannedMinutes: 0 });
  expect(result.workload.tasks[0].reasons).toContain('existing_plan_unavailable');
  expect(f.adapter.work).not.toHaveBeenCalled();
});

it.each(['account', 'school', 'session', 'conversation', 'signature', 'event'])('rejects mismatched %s evidence', async change => {
  const f = fixture();
  const owner = { ...f.binding,
    ...(change === 'account' ? { account: 'another-account' } : {}),
    ...(change === 'school' ? { schoolId: 'another-school' } : {}),
  };
  const previous = await f.saved(source(), event('12:00', '12:30'), FIXTURE_NOW - 600_000, owner);
  const existing = { ...previous.proof,
    ...(change === 'session' ? { issuedContext: 'x'.repeat(43) } : {}),
    ...(change === 'conversation' ? { conversationId: 'another-conversation' } : {}),
    ...(change === 'signature' ? { token: previous.proof.token + 'x' } : {}),
    ...(change === 'event' ? { args: event('12:00', '12:45') } : {}),
  };
  await expect(f.prepare(request({ existingPlans: [existing] }))).rejects.toMatchObject({ code: 'CONFIRMATION_INVALID' });
});

it('keeps proof material out of the result and accepts older zero-reservation responses', async () => {
  const f = fixture(), result = await f.prepare();
  const legacy = structuredClone(result.workload);
  delete legacy.reservedMinutes;
  for (const task of legacy.tasks) delete task.reservedMinutes;
  const parsed = parseCourseworkWorkloadResult(legacy, { schoolId: f.binding.schoolId, request: request(), cards: result.cards });
  expect(parsed.reservedMinutes).toBe(0);
  expect(parsed.tasks[0].reservedMinutes).toBe(0);
  expect(parsed).not.toHaveProperty('existingPlans');
  expect(parseCourseworkWorkloadRequest(request()).existingPlans).toEqual([]);
  for (const changed of [
    { ...legacy, reservedMinutes: 1 }, { ...legacy, reservedMinutes: null },
    { ...legacy, existingPlans: [] },
    { ...legacy, tasks: legacy.tasks.map(task => ({ ...task, reservedMinutes: 1 })) },
  ]) expect(() => parseCourseworkWorkloadResult(changed, { schoolId: f.binding.schoolId, request: request(), cards: result.cards })).toThrow();
});

it('validates every supplied proof without truncating an oversized list', async () => {
  const f = fixture(), previous = await f.saved(source(), event('12:00', '12:30'));
  for (const existingPlans of [
    Array.from({ length: 25 }, () => previous.proof),
    [{ ...previous.proof, accountId: 'another' }],
    [{ ...previous.proof, issuedContext: 'short' }],
    [{ ...previous.proof, token: 'not-signed' }],
    [{ ...previous.proof, args: { ...previous.proof.args, taskId: 'caller-authority' } }],
  ]) expect(() => parseCourseworkWorkloadRequest({ ...request(), existingPlans })).toThrow();
});
