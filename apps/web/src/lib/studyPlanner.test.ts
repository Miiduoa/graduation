// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  planStudy,
  plannerTaskKey,
  type FreeSlot,
  type PlannerOptions,
  type PlannerTask,
} from '@campus/shared/src/lms/studyPlanner';

const NOW = '2026-12-11T08:00:00+08:00';
const task = (overrides: Partial<PlannerTask> = {}): PlannerTask => ({
  id: 'assignment',
  courseId: 'database',
  kind: 'homework',
  courseName: '資料庫',
  title: '期末報告',
  dueAt: '2026-12-13T20:00:00+08:00',
  estimatedMinutes: 60,
  importance: 50,
  ...overrides,
});
const window = (day: string, from: string, to: string): FreeSlot => ({
  start: `${day}T${from}:00+08:00`,
  end: `${day}T${to}:00+08:00`,
});
const options = (overrides: Partial<PlannerOptions> = {}): PlannerOptions => ({
  now: NOW,
  freeSlots: [window('2026-12-11', '09:00', '12:00')],
  ...overrides,
});
const minutes = (start: string, end: string) => (Date.parse(end) - Date.parse(start)) / 60_000;

describe('study workload in explicit availability', () => {
  it('distinguishes no known free time from a relative legacy sequence', () => {
    const absent = planStudy([task()], { now: NOW });
    expect(absent.mode).toBe('relative');
    expect(absent.pomodoros.length).toBeGreaterThan(0);
    expect(
      absent.pomodoros.every((slot) => slot.startAt === undefined && slot.endAt === undefined),
    ).toBe(true);
    const empty = planStudy([task()], options({ freeSlots: [] }));
    expect(empty.mode).toBe('availability');
    expect(empty.pomodoros).toEqual([]);
    expect(empty.allocations[0]).toMatchObject({
      remainingMinutes: 60,
      allocatedMinutes: 0,
      unscheduledMinutes: 60,
      reasons: ['capacity'],
    });
  });

  it('splits a large task over actual windows and reports every unallocated minute', () => {
    const result = planStudy(
      [task({ estimatedMinutes: 90 })],
      options({
        pomodoroMinutes: 60,
        freeSlots: [window('2026-12-11', '09:00', '09:20'), window('2026-12-12', '14:00', '14:20')],
      }),
    );
    expect(result.pomodoros.map((slot) => [slot.startAt, slot.endAt, slot.breakMinutes])).toEqual([
      ['2026-12-11T01:00:00.000Z', '2026-12-11T01:20:00.000Z', 0],
      ['2026-12-12T06:00:00.000Z', '2026-12-12T06:20:00.000Z', 0],
    ]);
    expect(result.allocations[0]).toMatchObject({
      remainingMinutes: 90,
      allocatedMinutes: 40,
      unscheduledMinutes: 50,
      reasons: ['capacity'],
    });
    expect(result.totalEstimatedMinutes).toBe(90);
    expect(result.totalAllocatedMinutes).toBe(40);
    expect(result.totalUnscheduledMinutes).toBe(50);
  });

  it('uses exact final pieces instead of rounding a seven-minute remainder to a pomodoro', () => {
    const result = planStudy([task({ estimatedMinutes: 32 })], options());
    expect(result.pomodoros.map((slot) => slot.endMinute - slot.startMinute)).toEqual([25, 7]);
    expect(result.totalAllocatedMinutes).toBe(32);
    expect(result.totalUnscheduledMinutes).toBe(0);
    expect(result.allocations[0].reasons).toEqual([]);
  });

  it('clips both work and breaks to the exact deadline rather than using a later gap', () => {
    const result = planStudy(
      [task({ dueAt: '2026-12-11T09:18:30+08:00', estimatedMinutes: 25 })],
      options(),
    );
    expect(result.pomodoros).toHaveLength(1);
    expect(result.pomodoros[0]).toMatchObject({
      startAt: '2026-12-11T01:00:00.000Z',
      endAt: '2026-12-11T01:18:00.000Z',
      breakMinutes: 0,
    });
    expect(result.allocations[0]).toMatchObject({
      allocatedMinutes: 18,
      unscheduledMinutes: 7,
      reasons: ['capacity', 'deadline'],
    });
  });

  it('prioritizes the earlier deadline over an important later task', () => {
    const result = planStudy(
      [
        task({ id: 'later', dueAt: '2026-12-11T18:00:00+08:00', importance: 100 }),
        task({ id: 'first', dueAt: '2026-12-11T10:00:00+08:00', importance: 0 }),
      ],
      options({ pomodoroMinutes: 60, freeSlots: [window('2026-12-11', '09:00', '10:00')] }),
    );
    expect(result.pomodoros.map((slot) => slot.taskId)).toEqual(['first']);
    expect(result.allocations.find((item) => item.taskId === 'later')?.unscheduledMinutes).toBe(60);
  });

  it("does not consume the later task's window when an earlier task has reached its deadline", () => {
    const result = planStudy(
      [
        task({ id: 'first', dueAt: '2026-12-11T09:20:00+08:00', estimatedMinutes: 40 }),
        task({ id: 'later', estimatedMinutes: 30 }),
      ],
      options({ pomodoroMinutes: 60, freeSlots: [window('2026-12-11', '09:00', '10:00')] }),
    );
    expect(result.pomodoros.map((slot) => [slot.taskId, slot.startAt, slot.endAt])).toEqual([
      ['first', '2026-12-11T01:00:00.000Z', '2026-12-11T01:20:00.000Z'],
      ['later', '2026-12-11T01:20:00.000Z', '2026-12-11T01:50:00.000Z'],
    ]);
  });

  it('merges duplicate, nested, overlapping and touching windows without double-booking', () => {
    const slots = [
      window('2026-12-11', '09:20', '10:00'),
      window('2026-12-11', '09:00', '09:30'),
      window('2026-12-11', '09:00', '09:30'),
      window('2026-12-11', '09:10', '09:15'),
      window('2026-12-11', '10:00', '10:10'),
    ];
    const result = planStudy(
      [task({ estimatedMinutes: 120 })],
      options({ freeSlots: slots, pomodoroMinutes: 60 }),
    );
    expect(result.totalAllocatedMinutes).toBe(65);
    expect(result.pomodoros.map((slot) => [slot.startAt, slot.endAt])).toEqual([
      ['2026-12-11T01:00:00.000Z', '2026-12-11T02:00:00.000Z'],
      ['2026-12-11T02:05:00.000Z', '2026-12-11T02:10:00.000Z'],
    ]);
  });

  it('does not bridge a real busy interval between separate free windows', () => {
    const result = planStudy(
      [task({ estimatedMinutes: 60 })],
      options({
        pomodoroMinutes: 60,
        freeSlots: [window('2026-12-11', '09:00', '09:20'), window('2026-12-11', '10:00', '10:40')],
      }),
    );
    expect(result.pomodoros.map((slot) => [slot.startAt, slot.endAt])).toEqual([
      ['2026-12-11T01:00:00.000Z', '2026-12-11T01:20:00.000Z'],
      ['2026-12-11T02:00:00.000Z', '2026-12-11T02:40:00.000Z'],
    ]);
    expect(result.totalUnscheduledMinutes).toBe(0);
  });

  it('resets the budget at midnight in Taiwan, not at midnight in UTC', () => {
    const result = planStudy(
      [task({ estimatedMinutes: 90 })],
      options({
        now: '2026-12-11T23:20:00+08:00',
        dailyBudgetMinutes: 30,
        pomodoroMinutes: 60,
        freeSlots: [{ start: '2026-12-11T23:30:00+08:00', end: '2026-12-12T01:30:00+08:00' }],
      }),
    );
    expect(result.pomodoros.map((slot) => [slot.startAt, slot.endAt])).toEqual([
      ['2026-12-11T15:30:00.000Z', '2026-12-11T16:00:00.000Z'],
      ['2026-12-11T16:00:00.000Z', '2026-12-11T16:30:00.000Z'],
    ]);
    expect(result.allocations[0].unscheduledMinutes).toBe(30);
  });

  it('budgets work and scheduled breaks together across all tasks in a day', () => {
    const result = planStudy(
      [task({ estimatedMinutes: 25 }), task({ id: 'second', estimatedMinutes: 25 })],
      options({ dailyBudgetMinutes: 35 }),
    );
    expect(
      result.pomodoros.map((slot) => [slot.endMinute - slot.startMinute, slot.breakMinutes]),
    ).toEqual([
      [25, 5],
      [5, 0],
    ]);
    expect(result.totalAllocatedMinutes).toBe(30);
    expect(result.totalUnscheduledMinutes).toBe(20);
  });

  it('subtracts existing reservations before allocating work and breaks on each Taipei day', () => {
    const result = planStudy([task({ estimatedMinutes: 90 })], options({
      dailyBudgetMinutes: 60, pomodoroMinutes: 30,
      dailyUsedMinutes: { '2026-12-11': 40, '2026-12-12': 20 },
      freeSlots: [window('2026-12-11', '09:00', '12:00'), window('2026-12-12', '09:00', '12:00')],
    }));
    expect(result.pomodoros.map(slot => [slot.startAt, slot.endMinute - slot.startMinute, slot.breakMinutes])).toEqual([
      ['2026-12-11T01:00:00.000Z', 20, 0],
      ['2026-12-12T01:00:00.000Z', 30, 5],
      ['2026-12-12T01:35:00.000Z', 5, 0],
    ]);
    expect(result.totalAllocatedMinutes).toBe(55);
    expect(result.totalUnscheduledMinutes).toBe(35);
  });

  it('does not increase a reduced daily budget when existing work already exceeds it', () => {
    const result = planStudy([task()], options({ dailyBudgetMinutes: 30,
      dailyUsedMinutes: { '2026-12-11': 90 },
      freeSlots: [window('2026-12-11', '09:00', '12:00'), window('2026-12-12', '09:00', '12:00')],
    }));
    expect(result.pomodoros.every(slot => slot.startAt!.startsWith('2026-12-12'))).toBe(true);
    expect(result.totalAllocatedMinutes).toBe(25);
    expect(result.totalUnscheduledMinutes).toBe(35);
  });

  it('rounds a partially elapsed slot inward and never schedules in the past', () => {
    const result = planStudy(
      [task({ estimatedMinutes: 60 })],
      options({
        now: '2026-12-11T09:03:20+08:00',
        pomodoroMinutes: 60,
        freeSlots: [{ start: '2026-12-11T09:00:15+08:00', end: '2026-12-11T09:20:45+08:00' }],
      }),
    );
    expect(result.pomodoros[0]).toMatchObject({
      startAt: '2026-12-11T01:04:00.000Z',
      endAt: '2026-12-11T01:20:00.000Z',
    });
    expect(result.totalAllocatedMinutes).toBe(16);
  });

  it('keeps source identities distinct across courses and task kinds', () => {
    const tasks = [
      task({ estimatedMinutes: 10 }),
      task({ courseId: 'programming', estimatedMinutes: 20 }),
      task({ kind: 'quiz', estimatedMinutes: 15 }),
    ];
    const result = planStudy(tasks, options());
    expect(new Set(result.allocations.map((item) => item.taskKey)).size).toBe(3);
    expect(new Set(result.pomodoros.map((item) => item.taskKey)).size).toBe(3);
    for (const input of tasks)
      expect(
        result.allocations.find((item) => item.taskKey === plannerTaskKey(input))?.allocatedMinutes,
      ).toBe(input.estimatedMinutes);
  });

  it("refuses duplicate exact source identities instead of inheriting another row's estimate", () => {
    const result = planStudy([task(), task({ estimatedMinutes: 100 })], options());
    expect(result.pomodoros).toEqual([]);
    expect(result.allocations).toHaveLength(1);
    expect(result.allocations[0]).toMatchObject({
      remainingMinutes: null,
      allocatedMinutes: 0,
      unscheduledMinutes: null,
      reasons: ['duplicate_task'],
    });
    expect(result.unknownTaskCount).toBe(1);
  });

  it('excludes completed work and uses the remaining work of an in-progress task', () => {
    const result = planStudy(
      [
        task({ id: 'done', done: true }),
        task({ id: 'full', progress: 1 }),
        task({ id: 'half', estimatedMinutes: 100, progress: 0.5 }),
      ],
      options(),
    );
    expect(result.prioritized.map((item) => item.id)).toEqual(['half']);
    expect(result.allocations[0]).toMatchObject({
      remainingMinutes: 50,
      allocatedMinutes: 50,
      unscheduledMinutes: 0,
    });
  });

  it('does not invent an extra minute from decimal progress', () => {
    const result = planStudy([task({ estimatedMinutes: 100, progress: 0.7 })], options());
    expect(result.allocations[0]).toMatchObject({
      remainingMinutes: 30,
      allocatedMinutes: 30,
      unscheduledMinutes: 0,
    });
  });

  it('reports work withheld by the confirmation-card limit without pretending it was scheduled', () => {
    const result = planStudy(
      [task({ estimatedMinutes: 100 }), task({ id: 'second' })],
      options({ maxSessions: 2 }),
    );
    expect(result.pomodoros).toHaveLength(2);
    expect(result.totalAllocatedMinutes).toBe(50);
    expect(result.totalUnscheduledMinutes).toBe(110);
    expect(result.issues).toEqual([]);
    expect(result.allocations.every((item) => item.reasons.includes('session_limit'))).toBe(true);
    expect(result.allocations.every((item) => !item.reasons.includes('capacity'))).toBe(true);
  });

  it('can provisionally schedule undated work without claiming a verified deadline', () => {
    const result = planStudy([task({ dueAt: null })], options());
    expect(result.totalAllocatedMinutes).toBe(60);
    expect(result.allocations[0]).toMatchObject({
      deadline: 'missing',
      reasons: ['deadline_missing'],
    });
    expect(result.summary).toContain('截止時間尚未確認');
  });

  it.each(['2026-12-11T07:59:59+08:00', NOW])(
    'does not schedule past or exactly elapsed deadlines: %s',
    (dueAt) => {
      const result = planStudy([task({ dueAt })], options());
      expect(result.pomodoros).toEqual([]);
      expect(result.allocations[0]).toMatchObject({
        deadline: 'passed',
        allocatedMinutes: 0,
        unscheduledMinutes: 60,
        reasons: ['deadline'],
      });
      expect(result.summary).toContain('補交');
    },
  );
});

describe('untrusted planner values remain bounded and explicit', () => {
  it.each([
    '2026-12-12',
    '2026-12-12T09:00:00',
    '2026-02-30T09:00:00+08:00',
    '2026-12-12T24:00:00+08:00',
    '2026-12-12T09:00:00+14:01',
    '2026-12-12T09:00:00+15:00',
    '2026-12-12T09:00:60Z',
    'not-a-date',
  ])('does not accept or normalize an invalid deadline: %s', (dueAt) => {
    const result = planStudy([task({ dueAt })], options());
    expect(result.pomodoros).toEqual([]);
    expect(result.allocations[0]).toMatchObject({
      deadline: 'invalid',
      unscheduledMinutes: 60,
      reasons: ['deadline_invalid'],
    });
  });

  it.each([NaN, Infinity, -Infinity, -1, 0, 527041])(
    'reports an unquantifiable estimate rather than zero missing work: %s',
    (estimatedMinutes) => {
      const result = planStudy([task({ estimatedMinutes })], options());
      expect(result.pomodoros).toEqual([]);
      expect(result.allocations[0]).toMatchObject({
        remainingMinutes: null,
        unscheduledMinutes: null,
        reasons: ['estimate_invalid'],
      });
      expect(result.unknownTaskCount).toBe(1);
      expect(result.totalUnscheduledMinutes).toBe(0);
      expect(result.summary).toContain('工作量尚未確認');
    },
  );

  it.each([NaN, Infinity, -0.1, 1.1])(
    'does not turn invalid progress into completion: %s',
    (progress) => {
      const result = planStudy([task({ progress })], options());
      expect(result.pomodoros).toEqual([]);
      expect(result.allocations[0]).toMatchObject({
        remainingMinutes: null,
        reasons: ['progress_invalid'],
      });
    },
  );

  it.each<Partial<PlannerOptions>>([
    { pomodoroMinutes: 0 },
    { pomodoroMinutes: -1 },
    { pomodoroMinutes: NaN },
    { pomodoroMinutes: Infinity },
    { pomodoroMinutes: 1.5 },
    { pomodoroMinutes: 241 },
    { longBreakAfter: 0 },
    { longBreakAfter: -1 },
    { longBreakAfter: 25 },
    { longBreakAfter: NaN },
    { dailyBudgetMinutes: -1 },
    { dailyBudgetMinutes: Infinity },
    { dailyBudgetMinutes: 1441 },
    { maxSessions: 0 },
    { maxSessions: NaN },
    { maxSessions: Infinity },
    { maxSessions: 4097 },
    { dailyUsedMinutes: { '2026-12-11': -1 } },
    { dailyUsedMinutes: { '2026-12-11': 1.5 } },
    { dailyUsedMinutes: { '2026-12-11': 1441 } },
    { dailyUsedMinutes: { '2026-12-11': NaN } },
    { dailyUsedMinutes: { '2026-02-30': 30 } },
    { dailyUsedMinutes: { '2026-12-11T00:00:00Z': 30 } },
  ])('refuses unsafe options without entering a scheduling loop: %j', (unsafe) => {
    const result = planStudy([task()], options(unsafe));
    expect(result.pomodoros).toEqual([]);
    expect(result.issues).toEqual(['options_invalid']);
    expect(result.allocations[0].unscheduledMinutes).toBe(60);
    expect(result.allocations[0].reasons).toEqual(['options_invalid']);
  });

  it('allows an explicit zero budget without inventing available capacity', () => {
    const result = planStudy([task()], options({ dailyBudgetMinutes: 0 }));
    expect(result.issues).toEqual([]);
    expect(result.pomodoros).toEqual([]);
    expect(result.totalUnscheduledMinutes).toBe(60);
  });

  it('does not substitute wall-clock time for an invalid supplied now', () => {
    const result = planStudy([task()], options({ now: '2026-12-11T08:00:00' }));
    expect(result.issues).toEqual(['now_invalid']);
    expect(result.pomodoros).toEqual([]);
    expect(result.totalUnscheduledMinutes).toBe(60);
  });

  it.each([
    { start: '2026-12-11T09:00:00', end: '2026-12-11T10:00:00+08:00' },
    { start: '2026-02-30T09:00:00+08:00', end: '2026-12-11T10:00:00+08:00' },
    window('2026-12-11', '10:00', '09:00'),
    window('2026-12-11', '09:00', '09:00'),
  ])('invalid free time does not silently produce a complete plan: %j', (invalid) => {
    const result = planStudy(
      [task()],
      options({ freeSlots: [window('2026-12-11', '10:00', '12:00'), invalid] }),
    );
    expect(result.issues).toEqual(['slots_invalid']);
    expect(result.pomodoros).toEqual([]);
    expect(result.totalUnscheduledMinutes).toBe(60);
  });

  it('leaves inputs unchanged and produces deterministic results', () => {
    const tasks = [
      task({ id: 'later' }),
      task({ id: 'first', dueAt: '2026-12-11T10:00:00+08:00' }),
    ];
    const config = options({
      freeSlots: [window('2026-12-11', '11:00', '12:00'), window('2026-12-11', '09:00', '10:00')],
    });
    const before = JSON.stringify({ tasks, config });
    expect(planStudy(tasks, config)).toEqual(planStudy(tasks, config));
    expect(JSON.stringify({ tasks, config })).toBe(before);
  });

  it('rejects excessive input instead of silently dropping tasks or slots', () => {
    const tooManyTasks = planStudy(
      Array.from({ length: 501 }, (_, i) => task({ id: String(i) })),
      options(),
    );
    expect(tooManyTasks.issues).toContain('input_limit');
    expect(tooManyTasks.allocations).toHaveLength(501);
    expect(tooManyTasks.totalUnscheduledMinutes).toBe(501 * 60);
    expect(tooManyTasks.pomodoros).toEqual([]);
    expect(
      planStudy(
        [task()],
        options({
          freeSlots: Array.from({ length: 513 }, () => window('2026-12-11', '09:00', '10:00')),
        }),
      ).issues,
    ).toContain('input_limit');
  });

  it('fixes the legacy budget overrun without implying a calendar booking', () => {
    const result = planStudy([task()], { now: NOW, dailyBudgetMinutes: 10 });
    expect(result.pomodoros).toHaveLength(1);
    expect(result.pomodoros[0]).toMatchObject({ startMinute: 0, endMinute: 10, breakMinutes: 0 });
    expect(result.pomodoros[0].startAt).toBeUndefined();
    expect(result.totalAllocatedMinutes).toBe(10);
    expect(result.totalUnscheduledMinutes).toBe(50);
  });

  it('maintains timing and accounting invariants across changing multi-day constraints', () => {
    for (const budget of [10, 35, 60, 120]) {
      const slots = [
        window('2026-12-11', '09:00', '09:40'),
        window('2026-12-11', '09:20', '10:00'),
        window('2026-12-12', '13:00', '14:00'),
      ];
      const tasks = [
        task({ id: 'first', estimatedMinutes: 70, dueAt: '2026-12-11T09:35:00+08:00' }),
        task({ id: 'second', estimatedMinutes: 95, dueAt: '2026-12-12T13:50:00+08:00' }),
      ];
      const result = planStudy(tasks, options({ freeSlots: slots, dailyBudgetMinutes: budget }));
      expect(result.totalAllocatedMinutes + result.totalUnscheduledMinutes).toBe(
        result.totalEstimatedMinutes,
      );
      const byDay = new Map<string, number>();
      const ordered = [...result.pomodoros].sort(
        (a, b) => Date.parse(a.startAt!) - Date.parse(b.startAt!),
      );
      for (const [index, slot] of ordered.entries()) {
        const start = Date.parse(slot.startAt!),
          end = Date.parse(slot.endAt!);
        const due = Date.parse(tasks.find((item) => plannerTaskKey(item) === slot.taskKey)!.dueAt!);
        expect(start).toBeGreaterThanOrEqual(Date.parse(NOW));
        expect(end).toBeGreaterThan(start);
        expect(end + slot.breakMinutes * 60_000).toBeLessThanOrEqual(due);
        expect(
          slots.some(
            (free) =>
              start >= Date.parse(free.start) &&
              end + slot.breakMinutes * 60_000 <= Date.parse(free.end),
          ) ||
            (start >= Date.parse('2026-12-11T09:00:00+08:00') &&
              end + slot.breakMinutes * 60_000 <= Date.parse('2026-12-11T10:00:00+08:00')),
        ).toBe(true);
        if (index)
          expect(start).toBeGreaterThanOrEqual(
            Date.parse(ordered[index - 1].endAt!) + ordered[index - 1].breakMinutes * 60_000,
          );
        const date = new Date(start + 8 * 3_600_000).toISOString().slice(0, 10);
        byDay.set(
          date,
          (byDay.get(date) ?? 0) + minutes(slot.startAt!, slot.endAt!) + slot.breakMinutes,
        );
      }
      expect([...byDay.values()].every((used) => used <= budget)).toBe(true);
    }
  });
});
