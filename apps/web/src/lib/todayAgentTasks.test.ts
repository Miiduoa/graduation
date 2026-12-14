import { describe, expect, it } from 'vitest';
import type { TronClassCourseworkView } from './useTronClassCoursework';
import { todayAgentFollowupTaskKey, todayAgentTaskHref, todayAgentTaskKey,
  tronClassTodayAgentTasks, validTronClassStudyTask } from './todayAgentTasks';

const now = Date.parse('2026-12-11T08:00:00+08:00');
const revision = 'a'.repeat(32);
function view(): TronClassCourseworkView {
  return { phase: 'ready', reconnect: false, message: '',
    connection: { schoolId: 'pu', connected: true, revision, account: 'student', userName: '同學', expiresAt: null },
    snapshot: { revision, fetchedAt: new Date(now).toISOString(), partial: false, errors: [],
      courses: [{ id: 12, courseRole: 'student', studentAuthorized: true, name: '資料庫', code: '', teachers: [], semester: null, status: 'ongoing', href: '' }],
      homework: [{ id: 51, courseId: 12, courseName: '資料庫', title: '期末報告',
        submitted: false, deadline: '2026-12-12T23:59:00+08:00', deadlineLabel: '', description: '', href: 'https://untrusted.example' }],
      announcements: [], materials: [] } };
}

describe('home coursework sources', () => {
  it('carries the exact TronClass source and revision to planning and internal navigation', () => {
    const [task] = tronClassTodayAgentTasks(view(), now);
    expect(task.studyTarget).toEqual({ source: 'tronclass', kind: 'assignment', courseId: 12, homeworkId: 51, revision });
    expect(validTronClassStudyTask(task)).toBe(true);
    expect(todayAgentTaskHref(task)).toBe(`/tronclass?campus=pu&courseId=12&homeworkId=51&revision=${revision}`);
    expect(todayAgentTaskKey(task)).not.toBe(todayAgentTaskKey({ ...task, studyTarget: undefined }));
    expect(todayAgentFollowupTaskKey(task.studyTarget!)).toBe(todayAgentTaskKey(task));
  });
  it('never promotes submitted or unknown work to an actionable pending task', () => {
    const source = view();
    source.snapshot!.homework.push(
      { ...source.snapshot!.homework[0], id: 52, submitted: true },
      { ...source.snapshot!.homework[0], id: 53, submitted: null },
    );
    expect(tronClassTodayAgentTasks(source, now).map(task => task.id)).toEqual(['51']);
  });
  it.each(['checking', 'reading', 'disconnected', 'error', 'disabled'] as const)(
    'withdraws work while the current account is %s', phase => {
      expect(tronClassTodayAgentTasks({ ...view(), phase }, now)).toEqual([]);
    },
  );
  it('rejects changed, expired, future-dated and stale source observations', () => {
    const changed = view(); changed.snapshot!.revision = 'b'.repeat(32);
    expect(tronClassTodayAgentTasks(changed, now)).toEqual([]);
    const expired = view(); expired.connection!.expiresAt = new Date(now).toISOString();
    expect(tronClassTodayAgentTasks(expired, now)).toEqual([]);
    const stale = view(); stale.snapshot!.fetchedAt = new Date(now - 300_000).toISOString();
    expect(tronClassTodayAgentTasks(stale, now)).toEqual([]);
    const future = view(); future.snapshot!.fetchedAt = new Date(now + 60_001).toISOString();
    expect(tronClassTodayAgentTasks(future, now)).toEqual([]);
  });
  it('keeps verified work when a different course read is partial', () => {
    const partial = view(); partial.snapshot!.partial = true;
    partial.snapshot!.errors = [{ courseId: 99, area: 'homework', message: '讀取失敗' }];
    expect(tronClassTodayAgentTasks(partial, now)).toHaveLength(1);
  });
  it('rejects a mismatched course or contradictory duplicate instead of inventing a target', () => {
    const missing = view(); missing.snapshot!.courses = [];
    expect(tronClassTodayAgentTasks(missing, now)).toEqual([]);
    const duplicate = view(); duplicate.snapshot!.homework.push({ ...duplicate.snapshot!.homework[0], submitted: true });
    expect(tronClassTodayAgentTasks(duplicate, now)).toEqual([]);
    const [task] = tronClassTodayAgentTasks(view(), now);
    expect(validTronClassStudyTask({ ...task, schoolId: 'other' })).toBe(false);
    expect(todayAgentTaskHref({ ...task, id: '99' })).toBeNull();
  });
  it('does not match an old binding to a new binding or a nuni task with identical numeric IDs', () => {
    const [task] = tronClassTodayAgentTasks(view(), now);
    expect(todayAgentFollowupTaskKey({ ...task.studyTarget!, revision: 'b'.repeat(32) })).not.toBe(todayAgentTaskKey(task));
    expect(todayAgentFollowupTaskKey({ workspaceId: '12', taskId: '51', kind: 'assignment' })).not.toBe(todayAgentTaskKey(task));
  });
});
