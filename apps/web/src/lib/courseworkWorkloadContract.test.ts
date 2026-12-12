import { describe, expect, it } from 'vitest';
import {
  courseworkWorkloadCourseKey, courseworkWorkloadIdentity, courseworkWorkloadKey,
  parseCourseworkWorkloadRequest, parseCourseworkWorkloadResult,
  type CourseworkWorkloadRequest,
} from '@campus/shared/src/courseworkWorkload';

const revision = 'a'.repeat(32);
const native = { workspaceId: '12', taskId: '51', kind: 'assignment' as const, estimatedMinutes: 30 };
const school = { source: 'tronclass' as const, courseId: 12, homeworkId: 51, revision,
  kind: 'assignment' as const, estimatedMinutes: 30 };
const request = (tasks: CourseworkWorkloadRequest['tasks'] = [native, school]): CourseworkWorkloadRequest => ({
  tasks, dailyBudgetMinutes: 60, sessionMinutes: 30, fromTime: '18:00', toTime: '22:00',
});
function fixture() {
  const input = request();
  const titles = ['站內報告', '校方報告'];
  const times = ['18:00', '19:00'];
  const ends = ['18:30', '19:30'];
  const cards = input.tasks.map((_, index) => ({ tool: 'propose_personal_event', schoolId: 'pu', coursework: true,
    args: { title: `準備作業：${titles[index]}`, date: '2026-12-11', allDay: false,
      startTime: times[index], endTime: ends[index] } }));
  const result = {
    version: 1, schoolId: 'pu', fromDate: '2026-12-11', toDate: '2026-12-17', sourceCoverage: 'complete',
    dailyBudgetMinutes: 60, sessionMinutes: 30, fromTime: '18:00', toTime: '22:00',
    tasks: input.tasks.map((task, index) => ({ ...task, title: titles[index], courseTitle: '資訊管理',
      dueAt: '2026-12-18T00:00:00+08:00', reservedMinutes: 0, plannedMinutes: 30, unplannedMinutes: 0, reasons: [] })),
    sessions: input.tasks.map((task, index) => ({ ...courseworkWorkloadIdentity(task),
      startAt: `2026-12-11T${times[index]}:00+08:00`, endAt: `2026-12-11T${ends[index]}:00+08:00`,
      minutes: 30, cardIndex: index })),
    reservedMinutes: 0, plannedMinutes: 60, unplannedMinutes: 0,
  };
  return { input, cards, result, expected: { schoolId: 'pu', request: input, cards } };
}

describe('source-qualified workload selection', () => {
  it('keeps legacy nuni shape and key while separating equal school IDs and binding revisions', () => {
    const parsed = parseCourseworkWorkloadRequest(request());
    expect(parsed.tasks).toEqual([native, school]);
    expect(parsed.tasks[0]).not.toHaveProperty('source');
    expect(courseworkWorkloadKey(native)).toBe('["12","assignment","51"]');
    expect(courseworkWorkloadKey(school)).not.toBe(courseworkWorkloadKey(native));
    expect(courseworkWorkloadCourseKey(school)).not.toBe(courseworkWorkloadCourseKey(native));
    expect(courseworkWorkloadKey({ ...school, revision: 'b'.repeat(32) })).not.toBe(courseworkWorkloadKey(school));
  });

  it('projects only identity without effort, source content or provenance', () => {
    const decorated = { ...school, title: '私有作業', token: 'private-proof', estimatedMinutes: 90 };
    expect(courseworkWorkloadIdentity(decorated)).toEqual({ source: 'tronclass', courseId: 12,
      homeworkId: 51, revision, kind: 'assignment' });
  });

  it('counts source-qualified courses and rejects mixing two binding revisions', () => {
    const accepted = request([native, school, { ...school, courseId: 13 }, { ...school, courseId: 14 }]);
    expect(parseCourseworkWorkloadRequest(accepted).tasks).toHaveLength(4);
    expect(() => parseCourseworkWorkloadRequest(request([...accepted.tasks, { ...native, workspaceId: '13' }]))).toThrow();
    expect(() => parseCourseworkWorkloadRequest(request([school, { ...school, revision: 'b'.repeat(32) }]))).toThrow();
    expect(() => parseCourseworkWorkloadRequest(request([school, { ...school }]))).toThrow();
  });

  it.each([
    { source: 'nuni' }, { source: undefined }, { courseId: 12 }, { homeworkId: 51 },
    { revision }, { workspaceId: 'school:pu:12' },
  ])('rejects added or fake native source fields %j', patch => {
    expect(() => parseCourseworkWorkloadRequest(request([{ ...native, ...patch } as never]))).toThrow();
  });

  it.each([
    { source: 'school' }, { courseId: '12' }, { courseId: 0 }, { courseId: Number.MAX_SAFE_INTEGER + 1 },
    { homeworkId: -1 }, { homeworkId: '51' }, { kind: 'quiz' },
    { revision: 'b'.repeat(31) }, { revision: 'A'.repeat(32) }, { revision: null },
    { workspaceId: '12' }, { taskId: '51' }, { token: 'not-authority' },
  ])('rejects malformed or hybrid school selectors %j', patch => {
    expect(() => parseCourseworkWorkloadRequest(request([{ ...school, ...patch } as never]))).toThrow();
  });

  it('never evaluates source getters or accepts inherited selector fields', () => {
    let called = false;
    const getter = { ...school, get source() { called = true; return 'tronclass'; } };
    expect(() => parseCourseworkWorkloadRequest({ ...request(), tasks: [getter] })).toThrow();
    expect(called).toBe(false);
    expect(() => parseCourseworkWorkloadRequest({ ...request(), tasks: [Object.create(school)] })).toThrow();
    expect(() => parseCourseworkWorkloadRequest({ ...request(), tasks: [{ ...school, [Symbol('hidden')]: true }] })).toThrow();
  });
});

describe('mixed-source workload result binding', () => {
  it('preserves the exact selected identities through tasks and signed-card mapping', () => {
    const f = fixture();
    const value = parseCourseworkWorkloadResult(f.result, f.expected);
    expect(value).toEqual(f.result);
    expect(value.tasks.map(courseworkWorkloadKey)).toEqual(f.input.tasks.map(courseworkWorkloadKey));
    expect(value.sessions.map(courseworkWorkloadKey)).toEqual(f.input.tasks.map(courseworkWorkloadKey));
    expect(value.sessions[1]).not.toHaveProperty('workspaceId');
  });

  it('does not accept school selectors in another school, even without planned sessions', () => {
    const f = fixture();
    expect(() => parseCourseworkWorkloadResult({ ...f.result, schoolId: 'ntu' },
      { ...f.expected, schoolId: 'ntu' })).toThrow();
    const result = { ...f.result, schoolId: 'ntu', sessions: [], sourceCoverage: 'partial',
      tasks: f.input.tasks.map(task => ({ ...task, title: null, courseTitle: null, dueAt: null,
        plannedMinutes: 0, unplannedMinutes: 30, reasons: ['source_unavailable'] })),
      plannedMinutes: 0, unplannedMinutes: 60 };
    expect(() => parseCourseworkWorkloadResult(result, { ...f.expected, schoolId: 'ntu', cards: [] })).toThrow();
  });

  it.each(['task-revision', 'session-revision', 'fake-workspace', 'extra-native-id', 'duplicate-source', 'wrong-card'])(
    'rejects %s instead of matching only equal course/task IDs', change => {
      const f = fixture();
      const result = structuredClone(f.result);
      if (change === 'task-revision') Object.assign(result.tasks[1], { revision: 'b'.repeat(32) });
      if (change === 'session-revision') Object.assign(result.sessions[1], { revision: 'b'.repeat(32) });
      if (change === 'fake-workspace') Object.assign(result.tasks[1], { workspaceId: 'school:pu:12' });
      if (change === 'extra-native-id') Object.assign(result.sessions[1], { taskId: '51' });
      if (change === 'duplicate-source') result.tasks[1] = { ...result.tasks[0] };
      if (change === 'wrong-card') result.sessions[1] = { ...result.sessions[1], cardIndex: 0 };
      expect(() => parseCourseworkWorkloadResult(result, f.expected)).toThrow();
    },
  );

  it('uses one daily budget and rejects cross-source overlapping sessions', () => {
    const f = fixture();
    expect(() => parseCourseworkWorkloadResult({ ...f.result, dailyBudgetMinutes: 45 },
      { ...f.expected, request: { ...f.input, dailyBudgetMinutes: 45 } })).toThrow();
    const sessions = f.result.sessions.map(row => ({ ...row, cardIndex: null }));
    sessions[1] = { ...sessions[1], startAt: sessions[0].startAt, endAt: sessions[0].endAt };
    expect(() => parseCourseworkWorkloadResult({ ...f.result, sessions }, { ...f.expected, cards: [] })).toThrow();
  });

  it('permits explicit partial school failure while preserving the usable native task', () => {
    const f = fixture();
    const tasks = [f.result.tasks[0], { ...school, title: null, courseTitle: null, dueAt: null,
      reservedMinutes: 0, plannedMinutes: 0, unplannedMinutes: 30, reasons: ['source_unavailable'] }];
    const value = { ...f.result, tasks, sessions: [f.result.sessions[0]], sourceCoverage: 'partial',
      plannedMinutes: 30, unplannedMinutes: 30 };
    expect(parseCourseworkWorkloadResult(value, { ...f.expected, cards: [f.cards[0]] }).tasks[1]).toEqual(tasks[1]);
    expect(() => parseCourseworkWorkloadResult({ ...value, sourceCoverage: 'complete' },
      { ...f.expected, cards: [f.cards[0]] })).toThrow();
  });
});
