import type { AssistantCourseworkFollowup } from '@campus/shared/src/assistantCourseworkFollowup';
import type { HomeTask } from './homeOverview';
import type { TronClassCourseworkView } from './useTronClassCoursework';
import { buildTronClassWorkHref } from './tronClassWorkLanding';
import { tronClassTodaySource } from './tronClassTodaySnapshot';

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
  if (view.phase !== 'ready') return [];
  const source = tronClassTodaySource(view, now);
  if (!source?.data || !source.revision) return [];
  return source.data.tasks.flatMap(task => {
    const studyTarget: TronClassStudyTarget = { source: 'tronclass', courseId: Number(task.courseId),
      homeworkId: Number(task.id), revision: source.revision!, kind: 'assignment' };
    // Home work opens the exact revision-bound work landing, the same target planning uses.
    const href = buildTronClassWorkHref(studyTarget);
    return href ? [{ ...task, href, studyTarget }] : [];
  });
}
