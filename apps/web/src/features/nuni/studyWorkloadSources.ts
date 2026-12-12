import type { AssistantCourseworkIdentity } from '@campus/shared/src/assistantCourseworkFollowup';
import { courseworkWorkloadKey } from '@campus/shared/src/courseworkWorkload';
import { studyTaskStatus, type NuniStudyTask } from '@campus/shared/src/nuniStudyAgenda';
import { parseTaipeiInstant } from '@campus/shared/src/taipeiTime';
import type { TronClassCourseworkView } from '@/lib/useTronClassCoursework';
import { TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS, TRONCLASS_SNAPSHOT_MAX_AGE_MS } from '@/lib/tronClassSnapshotContinuity';
import { buildTronClassWorkHref } from '@/lib/tronClassWorkLanding';
import { classroomCourseHref } from './studyNavigation';

export type StudyWorkloadSource = {
  identity: AssistantCourseworkIdentity;
  key: string;
  title: string;
  courseTitle: string;
  dueAt: string | null;
  pending: boolean;
  fingerprint: string;
};

export function nuniWorkloadSources(tasks: readonly NuniStudyTask[]): StudyWorkloadSource[] {
  return tasks.map(task => {
    const identity = { workspaceId: task.courseId, taskId: task.id, kind: task.kind };
    return { identity, key: courseworkWorkloadKey(identity), title: task.title, courseTitle: task.courseTitle,
      dueAt: task.dueAt, pending: studyTaskStatus(task) === 'pending',
      fingerprint: JSON.stringify([identity, task.title, task.courseTitle, task.dueAt, task.state, task.submittedAt]) };
  });
}

/** Display and selection only. The server rechecks the original binding and source before scheduling. */
export function tronClassWorkloadSources(view: TronClassCourseworkView | undefined, schoolId: string, now: number) {
  const items: StudyWorkloadSource[] = [];
  const unavailable = (message = '') => ({ items, partial: !!message, message });
  if (!view || schoolId !== 'pu' || view.phase !== 'ready' || !view.snapshot || !Number.isFinite(now)) return unavailable();
  const { connection, snapshot } = view;
  const fetched = Date.parse(snapshot.fetchedAt);
  const expires = connection?.expiresAt === null ? Infinity : Date.parse(connection?.expiresAt ?? '');
  if (!connection?.connected || connection.schoolId !== 'pu' ||
    !connection.revision || !/^[a-f0-9]{32}$/.test(connection.revision) ||
    snapshot.revision !== connection.revision || !Number.isFinite(now) ||
    !Number.isFinite(fetched) || now - fetched >= TRONCLASS_SNAPSHOT_MAX_AGE_MS ||
    fetched > now + TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS || !(expires > now))
    return unavailable('校方作業來源已變更或過期，請重新讀取。');
  const positive = (value: number) => Number.isSafeInteger(value) && value > 0;
  const courses = new Map(snapshot.courses.map(course => [course.id, course]));
  const seen = new Set<string>();
  let unknown = false;
  for (const task of snapshot.homework) {
    const key = `${task.courseId}:${task.id}`;
    if (!positive(task.courseId) || !positive(task.id) || !courses.has(task.courseId) || seen.has(key))
      return { items: [] as StudyWorkloadSource[], partial: true, message: '校方作業來源無法核對，請重新讀取。' };
    seen.add(key);
    if (courses.get(task.courseId)?.courseRole !== 'student') {
      unknown ||= courses.get(task.courseId)?.courseRole !== 'teacher';
      continue;
    }
    if (task.submitted !== false) { unknown ||= task.submitted !== true; continue; }
    if (task.deadline && parseTaipeiInstant(task.deadline) === null) { unknown = true; continue; }
    const identity: AssistantCourseworkIdentity = { source: 'tronclass', courseId: task.courseId,
      homeworkId: task.id, revision: connection.revision, kind: 'assignment' };
    items.push({ identity, key: courseworkWorkloadKey(identity), title: task.title, courseTitle: task.courseName,
      dueAt: task.deadline, pending: true,
      fingerprint: JSON.stringify([identity, task.title, task.courseName, task.deadline,
        task.submitted, task.description, snapshot.fetchedAt]) });
  }
  return { items, partial: snapshot.partial || snapshot.errors.length > 0 || unknown,
    message: unknown ? '部分校方作業的狀態或期限尚未確認。' : '' };
}

export function workloadSourceLabel(item: StudyWorkloadSource): string {
  return `${item.identity.source === 'tronclass' ? '玩課雲・' : ''}${item.courseTitle}・${item.title}`;
}

export function workloadSourceHref(identity: AssistantCourseworkIdentity, context: string): string {
  return identity.source === 'tronclass'
    ? buildTronClassWorkHref(identity) ?? '/tronclass?campus=pu'
    : classroomCourseHref(identity.workspaceId, context, { id: identity.taskId, kind: identity.kind });
}

export function workloadSourceSnapshot(items: readonly StudyWorkloadSource[], keys: readonly string[]): string {
  return JSON.stringify(keys.map(key => {
    const matches = items.filter(item => item.key === key);
    return matches.length === 1 ? matches[0].fingerprint : null;
  }));
}
