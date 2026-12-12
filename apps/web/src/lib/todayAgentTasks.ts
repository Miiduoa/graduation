import type { AssistantCourseworkFollowup } from '@campus/shared/src/assistantCourseworkFollowup';
import { parseTaipeiInstant } from '@campus/shared/src/taipeiTime';
import type { HomeTask } from './homeOverview';
import type { TronClassCourseworkView } from './useTronClassCoursework';
import { buildTronClassWorkHref } from './tronClassWorkLanding';
import { TRONCLASS_SNAPSHOT_MAX_AGE_MS, TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS } from './tronClassSnapshotContinuity';

/** A navigation/selection hint. Only the server can authorize the source or an action. */
export type TronClassStudyTarget = {
  source: 'tronclass';
  courseId: number;
  homeworkId: number;
  revision: string;
  kind: 'assignment';
};
export type TodayAgentTask = HomeTask & { studyTarget?: TronClassStudyTarget };

const positiveId = (value: number) => Number.isSafeInteger(value) && value > 0;
const revisionPattern = /^[a-f0-9]{32}$/;

export function validTronClassStudyTask(task: TodayAgentTask): boolean {
  const target = task.studyTarget;
  return !!target && target.source === 'tronclass' && task.schoolId === 'pu' &&
    target.kind === 'assignment' && task.kind === 'assignment' &&
    positiveId(target.courseId) && positiveId(target.homeworkId) && revisionPattern.test(target.revision) &&
    task.courseId === String(target.courseId) && task.id === String(target.homeworkId);
}

export function todayAgentTaskKey(task: TodayAgentTask): string {
  const target = task.studyTarget;
  return target
    ? `tronclass:${target.revision}:${target.courseId}:assignment:${target.homeworkId}`
    : `${task.courseId}:${task.kind ?? 'assignment'}:${task.id}`;
}

export function todayAgentFollowupTaskKey(task: AssistantCourseworkFollowup['task']): string | null {
  if (!task) return null;
  return 'source' in task && task.source === 'tronclass'
    ? `tronclass:${task.revision}:${task.courseId}:assignment:${task.homeworkId}`
    : `${task.workspaceId}:${task.kind}:${task.taskId}`;
}

/** A previous binding may block duplication; it never authorizes or verifies the new source. */
export function unresolvedTronClassArrangement(task: TodayAgentTask, rows: AssistantCourseworkFollowup[]): AssistantCourseworkFollowup | undefined {
  const target = task.studyTarget;
  if (!target) return;
  return rows.find(row => row.schoolId === task.schoolId && row.task?.source === 'tronclass' &&
    row.task.courseId === target.courseId && row.task.homeworkId === target.homeworkId &&
    row.task.revision !== target.revision && row.calendar !== 'missing' &&
    !['submitted', 'closed', 'not_coursework'].includes(row.status));
}

export function todayAgentTaskHref(task: TodayAgentTask): string | null {
  if (task.studyTarget) return validTronClassStudyTask(task) ? buildTronClassWorkHref(task.studyTarget) : null;
  if (!task.schoolId) return null;
  const search = new URLSearchParams({ schoolId: task.schoolId });
  return `/classroom/course/${encodeURIComponent(task.courseId)}?${search}#${task.kind ?? 'assignment'}-${encodeURIComponent(task.id)}`;
}

/** Reuse the home read; never fetch a second snapshot or interpret unknown submissions as pending. */
export function tronClassTodayAgentTasks(view: TronClassCourseworkView, now: number): TodayAgentTask[] {
  const { connection, snapshot } = view;
  if (view.phase !== 'ready' || !connection?.connected || connection.schoolId !== 'pu' ||
    !connection.revision || !revisionPattern.test(connection.revision) || !snapshot ||
    snapshot.revision !== connection.revision || !Number.isFinite(now) ||
    (connection.expiresAt !== null && (!Number.isFinite(Date.parse(connection.expiresAt)) || Date.parse(connection.expiresAt) <= now))) return [];
  const fetchedAt = Date.parse(snapshot.fetchedAt);
  if (!Number.isFinite(fetchedAt) || fetchedAt > now + TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS ||
    now - fetchedAt >= TRONCLASS_SNAPSHOT_MAX_AGE_MS) return [];
  const courses = new Set(snapshot.courses.map(course => course.id));
  const seen = new Set<string>();
  const tasks: TodayAgentTask[] = [];
  for (const item of snapshot.homework) {
    if (!positiveId(item.id) || !positiveId(item.courseId) || !courses.has(item.courseId)) return [];
    const key = `${item.courseId}:${item.id}`;
    // A malformed or duplicate source cannot create a second actionable task.
    if (seen.has(key)) return [];
    seen.add(key);
    if (item.submitted !== false) continue;
    if (item.deadline && parseTaipeiInstant(item.deadline) === null) continue;
    const studyTarget: TronClassStudyTarget = { source: 'tronclass', courseId: item.courseId,
      homeworkId: item.id, revision: connection.revision, kind: 'assignment' };
    const href = buildTronClassWorkHref(studyTarget);
    if (!href) continue;
    tasks.push({ id: String(item.id), courseId: String(item.courseId), courseName: item.courseName,
      title: item.title, kind: 'assignment', schoolId: 'pu', dueAt: item.deadline, href, studyTarget });
  }
  return tasks;
}
