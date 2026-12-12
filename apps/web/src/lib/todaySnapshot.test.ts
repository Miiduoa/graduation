import { describe, expect, it } from 'vitest';
import {
  classifyTaskUrgency,
  computeSyncHealth,
  mergeTodaySnapshots,
  selectFocusTasks,
  taskDueMs,
} from '@campus/shared/src/todaySnapshot';

describe('todaySnapshot canonical model', () => {
  const nowMs = Date.parse('2026-12-03T12:00:00.000Z');

  it('keeps unresolved school roles outside the student and teacher projections', () => {
    const snapshot = mergeTodaySnapshots([{ source: 'tronclass', loading: false,
      updatedAt: new Date(nowMs), partialError: '修課身分尚未確認',
      courses: [{ id: '12', name: '尚未核對的課程', role: 'unknown' }] }], nowMs);
    expect(snapshot.courses).toHaveLength(1);
    expect(snapshot.studyingCourses).toEqual([]);
    expect(snapshot.teachingCourses).toEqual([]);
    expect(snapshot.hasConfirmedAllSources).toBe(false);
  });

  it('classifies task urgency deterministically', () => {
    expect(classifyTaskUrgency('2026-12-03T10:00:00.000Z', nowMs).urgency).toBe('overdue');
    expect(classifyTaskUrgency('2026-12-04T06:00:00.000Z', nowMs).urgency).toBe('due_soon');
    expect(classifyTaskUrgency('2026-12-10T06:00:00.000Z', nowMs).urgency).toBe('upcoming');
    expect(classifyTaskUrgency(null, nowMs).urgency).toBe('undated');
  });

  it('treats a date-only deadline as the whole Taipei day, not as 08:00 that morning', () => {
    const endOfDay = Date.parse('2026-12-07T23:59:59+08:00');
    expect(taskDueMs('2026-12-07')).toBe(endOfDay);
    expect(taskDueMs(' 2026-12-07 ')).toBe(endOfDay);
    // Monday 09:00, 15:00 and 23:59 in Taipei are all still within the due day.
    for (const clock of ['09:00:00', '15:00:00', '23:59:00']) {
      const now = Date.parse(`2026-12-07T${clock}+08:00`);
      expect(classifyTaskUrgency('2026-12-07', now)).toEqual({ dueMs: endOfDay, urgency: 'due_soon' });
    }
    expect(classifyTaskUrgency('2026-12-07', Date.parse('2026-12-08T00:00:00+08:00')).urgency).toBe('overdue');
    expect(classifyTaskUrgency('2026-12-07', Date.parse('2026-12-01T09:00:00+08:00')).urgency).toBe('upcoming');
  });

  it('reads a deadline without a zone as Taipei wall time and keeps explicit zones', () => {
    expect(taskDueMs('2026-12-07T10:00:00')).toBe(Date.parse('2026-12-07T10:00:00+08:00'));
    expect(taskDueMs('2026-12-07 10:00')).toBe(Date.parse('2026-12-07T10:00:00+08:00'));
    expect(taskDueMs('2026-12-07T10:00:00.000Z')).toBe(Date.parse('2026-12-07T10:00:00.000Z'));
    expect(taskDueMs('2026-12-07T10:00:00-05:00')).toBe(Date.parse('2026-12-07T10:00:00-05:00'));
  });

  it('never invents a deadline from an impossible or unreadable date', () => {
    for (const bad of ['2026-02-30', '2026-13-01', '2026-00-10', 'tomorrow', '', '   ', null, undefined]) {
      expect(taskDueMs(bad as string | null)).toBeNull();
      expect(classifyTaskUrgency(bad as string | null, nowMs)).toEqual({ dueMs: null, urgency: 'undated' });
    }
    expect(taskDueMs(42 as unknown as string)).toBeNull();
  });

  it('gives a date-only task its end-of-day instant in the merged snapshot', () => {
    const now = Date.parse('2026-12-07T09:00:00+08:00');
    const snapshot = mergeTodaySnapshots(
      [
        {
          source: 'school',
          loading: false,
          updatedAt: new Date(now),
          courses: [{ id: 'c1', name: '資料結構', role: 'student', unreadCount: 0 }],
          tasks: [
            { id: 'a', courseId: 'c1', courseName: '資料結構', title: '今天截止', dueAt: '2026-12-07' },
            { id: 'b', courseId: 'c1', courseName: '資料結構', title: '今天中午截止', dueAt: '2026-12-07T12:00:00' },
          ],
        },
      ],
      now,
    );
    expect(snapshot.tasks.map((task) => [task.title, task.urgency, task.dueMs])).toEqual([
      ['今天中午截止', 'due_soon', Date.parse('2026-12-07T12:00:00+08:00')],
      ['今天截止', 'due_soon', Date.parse('2026-12-07T23:59:59+08:00')],
    ]);
  });

  it('merges nuni and school sources, separates roles, and sorts tasks by urgency', () => {
    const snapshot = mergeTodaySnapshots(
      [
        {
          source: 'nuni',
          loading: false,
          updatedAt: new Date(nowMs - 5_000),
          courses: [
            { id: 'c1', name: '資訊管理專題', role: 'student', unreadCount: 1 },
            { id: 'c2', name: '程式設計實習', role: 'co-teacher', unreadCount: 0 },
          ],
          tasks: [
            {
              id: 't-upcoming',
              courseId: 'c1',
              courseName: '資訊管理專題',
              title: '期末報告初稿',
              dueAt: '2026-12-12T12:00:00.000Z',
            },
            {
              id: 't-overdue',
              courseId: 'c1',
              courseName: '資訊管理專題',
              title: '週報補交',
              dueAt: '2026-12-02T12:00:00.000Z',
            },
          ],
        },
        {
          source: 'school',
          loading: false,
          updatedAt: new Date(nowMs),
          unreadCount: 2,
          courses: [{ id: 's1', name: '資料庫系統', role: 'member', unreadCount: 2 }],
          tasks: [
            {
              id: 't-soon',
              courseId: 's1',
              courseName: '資料庫系統',
              title: 'SQL 正規化作業',
              dueAt: '2026-12-03T20:00:00.000Z',
            },
            {
              id: 't-undated',
              courseId: 's1',
              courseName: '資料庫系統',
              title: '閱讀指定章節',
              dueAt: null,
            },
          ],
        },
      ],
      nowMs,
    );

    expect(snapshot.syncStatus).toBe('healthy');
    expect(snapshot.hasConfirmedAllSources).toBe(true);
    expect(snapshot.courses).toHaveLength(3);
    expect(snapshot.teachingCourses.map((c) => c.sourceId)).toEqual(['c2']);
    expect(snapshot.studyingCourses.map((c) => c.sourceId)).toEqual(['c1', 's1']);
    expect(snapshot.tasks.map((t) => t.sourceId)).toEqual([
      't-overdue',
      't-soon',
      't-upcoming',
      't-undated',
    ]);
    expect(selectFocusTasks(snapshot.tasks, 3)).toHaveLength(3);
  });

  it('does not confirm cached coursework while refreshing or partially unavailable', () => {
    const source = { source: 'nuni' as const, loading: false, updatedAt: new Date(nowMs) };
    expect(mergeTodaySnapshots([source], nowMs).hasConfirmedAllSources).toBe(true);
    const refreshing = mergeTodaySnapshots([{ ...source, loading: true }], nowMs);
    expect(refreshing.syncStatus).toBe('loading');
    expect(refreshing.hasConfirmedAllSources).toBe(false);
    const partial = mergeTodaySnapshots([{ ...source, partialError: 'tasks unavailable' }], nowMs);
    expect(partial.syncStatus).toBe('partial');
    expect(partial.hasConfirmedAllSources).toBe(false);
    expect(mergeTodaySnapshots([source, { source: 'school', loading: true }], nowMs).hasConfirmedAllSources).toBe(false);
  });

  it('orders undated tasks by title regardless of source input order', () => {
    const task = { courseId: 'c1', courseName: 'Course', dueAt: null };
    const first = { source: 'nuni' as const, loading: false, tasks: [{ ...task, id: 'b', title: 'B' }] };
    const second = { source: 'school' as const, loading: false, tasks: [{ ...task, id: 'a', title: 'A' }] };
    for (const inputs of [[first, second], [second, first]]) {
      const snapshot = mergeTodaySnapshots(inputs, nowMs);
      expect(snapshot.tasks.map((t) => t.sourceId)).toEqual(['a', 'b']);
      expect(selectFocusTasks(snapshot.tasks, 1)[0]?.sourceId).toBe('a');
    }
  });

  it('keeps assignments and quizzes with the same source ID distinct while deduplicating repeated records', () => {
    const task = { id: 'shared-id', courseId: 'c1', courseName: 'Course', title: 'Work', dueAt: null };
    const quiz = { ...task, kind: 'quiz' as const, href: '/course/c1#quiz-shared-id' };
    const assignment = { ...task, kind: 'assignment' as const, href: '/course/c1#assignment-shared-id' };
    const legacyAssignment = { ...task, href: assignment.href };
    const snapshot = mergeTodaySnapshots([
      { source: 'nuni', loading: false, tasks: [legacyAssignment, assignment, quiz, quiz] },
      { source: 'school', loading: false, tasks: [assignment] },
    ], nowMs);

    expect(snapshot.tasks).toHaveLength(3);
    expect(new Set(snapshot.tasks.map((item) => item.canonicalId)).size).toBe(3);
    expect(snapshot.tasks.find((item) => item.source === 'nuni' && item.kind === 'quiz')?.href).toBe(quiz.href);
    expect(snapshot.tasks.find((item) => item.source === 'nuni' && item.kind === 'assignment')?.href).toBe(assignment.href);
  });

  it('preserves feedback for distinct assignment and quiz records with the same source ID', () => {
    const common = { id: 'shared-id', courseId: 'c1', courseName: 'Course', title: 'Work', reviewedAt: null, score: 90 };
    const assignment = { ...common, kind: 'assignment' as const, feedback: 'Assignment feedback', href: '/course/c1#assignment-shared-id' };
    const quiz = { ...common, kind: 'quiz' as const, feedback: 'Quiz feedback', href: '/course/c1#quiz-shared-id' };
    const snapshot = mergeTodaySnapshots([
      { source: 'nuni', loading: false, recentFeedback: [assignment, quiz, quiz] },
      { source: 'school', loading: false, recentFeedback: [assignment] },
    ], nowMs);

    expect(snapshot.recentFeedback).toHaveLength(3);
    expect(new Set(snapshot.recentFeedback.map((item) => item.canonicalId)).size).toBe(3);
    expect(snapshot.recentFeedback.find((item) => item.source === 'nuni' && item.kind === 'quiz')?.feedback).toBe(quiz.feedback);
    expect(snapshot.recentFeedback.find((item) => item.source === 'nuni' && item.kind === 'assignment')?.href).toBe(assignment.href);
  });

  it('reports partial and degraded sync health cleanly', () => {
    expect(
      computeSyncHealth([
        { source: 'nuni', loading: false, error: null, partialError: null, updatedAt: '2026-12-03T12:00:00.000Z' },
        { source: 'school', loading: false, error: 'timeout', partialError: null, updatedAt: null },
      ]),
    ).toBe('partial');

    expect(
      computeSyncHealth([
        { source: 'nuni', loading: false, error: '500', partialError: null, updatedAt: null },
        { source: 'school', loading: false, error: 'timeout', partialError: null, updatedAt: null },
      ]),
    ).toBe('degraded');
  });
});
