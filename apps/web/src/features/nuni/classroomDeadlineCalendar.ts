import {
  serializeStudyCalendar,
  studyCalendarCandidates,
  studyCalendarKey,
  studyCalendarTaskUrl,
  studyDeadline,
  type StudyCalendarEvent,
} from '@campus/shared/src/studyAgendaCalendar';
import { schoolCourseHref } from '@/lib/schoolCourseRoutes';
import type { ClassroomTask } from './unifiedCoursework';

export type ClassroomCalendarCandidate = StudyCalendarEvent & {
  selectionKey: string;
  source: ClassroomTask['source'];
  sourceLabel: string;
};

function selectionKey(item: ClassroomTask): string {
  return item.source === 'nuni'
    ? `nuni:${studyCalendarKey(item.task)}`
    : `school:pu:${item.revision}:${item.task.courseId}:homework:${item.task.id}`;
}

/** Shipped ICS identity. Rebind changes selectionKey, not this UID. */
function schoolCalendarKey(item: Extract<ClassroomTask, { source: 'school' }>): string {
  return `school:pu:${item.task.courseId}:homework:${item.task.id}`;
}

/** ClassroomTask already limits school coursework to confirmed student courses. */
export function classroomCalendarCandidates(
  tasks: readonly ClassroomTask[],
): ClassroomCalendarCandidate[] {
  const unique = new Map(tasks.map((item) => [selectionKey(item), item]));
  return [...unique.values()].flatMap((item): ClassroomCalendarCandidate[] => {
    if (item.source === 'nuni') {
      const [task] = studyCalendarCandidates([item.task]);
      if (!task) return [];
      return [{
        selectionKey: selectionKey(item),
        source: 'nuni',
        sourceLabel: 'nuni',
        // Keep previously exported nuni UIDs stable across the unified export change.
        key: studyCalendarKey(task),
        kind: task.kind,
        title: task.title,
        courseTitle: task.courseTitle,
        dueAt: task.dueAt!,
        taskUrl: studyCalendarTaskUrl(task),
      }];
    }
    const task = item.task;
    if (
      task.submitted !== false || !/^[a-f0-9]{32}$/.test(item.revision) ||
      studyDeadline({ dueAt: task.deadline }) === null ||
      !Number.isSafeInteger(task.id) || task.id <= 0 ||
      !Number.isSafeInteger(task.courseId) || task.courseId <= 0
    ) return [];
    return [{
      selectionKey: selectionKey(item),
      source: 'school',
      sourceLabel: '靜宜大學 TronClass',
      key: schoolCalendarKey(item),
      kind: 'assignment',
      title: task.title,
      courseTitle: task.courseName,
      dueAt: task.deadline!,
      taskUrl: new URL(schoolCourseHref(task.courseId, { homeworkId: task.id, revision: item.revision }), 'https://nuni.tw').href,
    }];
  });
}

export function buildClassroomCalendar(
  tasks: readonly ClassroomTask[],
  selected: readonly string[],
  now = new Date(),
): string {
  const keys = new Set(selected);
  // Revalidate live submission/deadline data when the user starts the download.
  return serializeStudyCalendar(
    classroomCalendarCandidates(tasks).filter((item) => keys.has(item.selectionKey)),
    now,
  );
}
