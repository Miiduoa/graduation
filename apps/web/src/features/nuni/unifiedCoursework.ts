import type { NuniWorkspace } from '@campus/shared/src/nuni';
import {
  groupStudyTasks, studyTaskStatus, studyTaskTiming,
  type NuniStudyTask, type StudyAgendaFilter,
} from '@campus/shared/src/nuniStudyAgenda';
import { parseTaipeiInstant, taipeiParts } from '@campus/shared/src/taipeiTime';
import { splitCurrentTermCourses } from '@campus/shared/src/tronClassCourseTerm';
import type { TronClassCourseSummary, TronClassHomeworkItem, TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import { courseSearchKey, type CourseDirectoryFilter } from './studyNavigation';

export type ClassroomCourse =
  | { source: 'nuni'; key: string; title: string; course: NuniWorkspace }
  | { source: 'school'; key: string; title: string; code: string; course: TronClassCourseSummary };

/** These keys belong only to the display layer; school IDs never enter the nuni API. */
export const schoolCourseKey = (id: number, revision?: string) => `school:pu:${revision ? `${revision}:` : ''}${id}`;
export function classroomCourses(workspaces: readonly NuniWorkspace[], school: readonly TronClassCourseSummary[], revision?: string): ClassroomCourse[] {
  const unique = new Map<string, ClassroomCourse>();
  for (const course of workspaces) unique.set(`nuni:${course.id}`, { source: 'nuni', key: `nuni:${course.id}`, title: course.title, course });
  for (const course of school) unique.set(schoolCourseKey(course.id, revision), { source: 'school', key: schoolCourseKey(course.id, revision), title: course.name, code: course.code, course });
  return [...unique.values()];
}
export function classroomCourseInDirectory(item: ClassroomCourse, filter: CourseDirectoryFilter) {
  if (item.source === 'nuni') {
    if (filter === 'archived') return item.course.state === 'archived';
    return item.course.state === 'active' && (filter === 'all' ||
      (filter === 'studying' ? item.course.memberRole === 'student' : item.course.memberRole !== 'student'));
  }
  const archived = ['ended', 'completed', 'archived'].includes(item.course.status);
  if (filter === 'archived') return archived;
  if (archived) return false;
  return filter === 'all' || (filter === 'studying'
    ? item.course.courseRole === 'student' : item.course.courseRole === 'teacher');
}
/** Keys of school courses from an earlier or later term; TronClass still calls many of them ongoing. */
export function otherTermClassroomKeys(items: readonly ClassroomCourse[], now = new Date()): Set<string> {
  const school = items.flatMap(item => item.source === 'school'
    ? [{ key: item.key, name: item.title, semester: item.course.semester }] : []);
  return new Set(splitCurrentTermCourses(school, now).other.map(item => item.key));
}
export function manualClassroomSearch(items: readonly ClassroomCourse[], query: string) {
  const key = courseSearchKey(query);
  return items.filter(item => courseSearchKey(item.title).includes(key) ||
    (item.source === 'school' && courseSearchKey(item.code).includes(key)));
}

export type ClassroomTask =
  | { source: 'nuni'; key: string; courseKey: string; task: NuniStudyTask }
  | { source: 'school'; key: string; courseKey: string; revision: string; task: TronClassHomeworkItem };

export function classroomTasks(tasks: readonly NuniStudyTask[], snapshot: TronClassSnapshot | null): ClassroomTask[] {
  const unique = new Map<string, ClassroomTask>();
  for (const task of tasks) {
    const key = `nuni:${task.courseId}:${task.kind}:${task.id}`;
    unique.set(key, { source: 'nuni', key, courseKey: task.courseId, task });
  }
  if (!snapshot || !/^[a-f0-9]{32}$/.test(snapshot.revision)) return [...unique.values()];
  const studentCourses = new Set(snapshot.courses.filter(course => course.courseRole === 'student').map(course => course.id));
  for (const task of snapshot?.homework ?? []) {
    if (!studentCourses.has(task.courseId) || !Number.isSafeInteger(task.courseId) || task.courseId <= 0 ||
      !Number.isSafeInteger(task.id) || task.id <= 0) continue;
    const courseKey = schoolCourseKey(task.courseId, snapshot.revision);
    const key = `${courseKey}:homework:${task.id}`;
    unique.set(key, { source: 'school', key, courseKey, revision: snapshot.revision, task });
  }
  return [...unique.values()];
}
export function classroomTaskStatus(item: ClassroomTask) {
  return item.source === 'nuni' ? studyTaskStatus(item.task)
    : item.task.submitted === true ? 'submitted' : item.task.submitted === false ? 'pending' : 'unknown';
}
export function classroomTaskDue(item: ClassroomTask) {
  return item.source === 'nuni' ? item.task.dueAt : item.task.deadline;
}
export function classroomTaskTiming(item: ClassroomTask, now: number) {
  if (item.source === 'nuni') return studyTaskTiming(item.task, now);
  const due = item.task.deadline ? parseTaipeiInstant(item.task.deadline) : null;
  if (due === null) return 'undated';
  if (due <= now) return 'overdue';
  const dueDate = taipeiParts(due);
  const today = taipeiParts(now);
  if (!dueDate || !today) return 'undated';
  const days = (Date.UTC(dueDate.year, dueDate.month - 1, dueDate.day) - Date.UTC(today.year, today.month - 1, today.day)) / 86400000;
  return days === 0 ? 'today' : days <= 7 ? 'week' : 'later';
}
export function groupClassroomTasks(tasks: ClassroomTask[], now: number): Record<StudyAgendaFilter, ClassroomTask[]> {
  const groups: Record<StudyAgendaFilter, ClassroomTask[]> = { all: tasks, pending: [], soon: [], overdue: [], feedback: [], submitted: [], closed: [] };
  for (const item of tasks) {
    if (item.source === 'nuni') {
      const selected = groupStudyTasks([item.task], now);
      for (const filter of Object.keys(groups) as StudyAgendaFilter[]) {
        if (filter !== 'all' && selected[filter].length) groups[filter].push(item);
      }
      continue;
    }
    const status = classroomTaskStatus(item);
    if (status === 'submitted') groups.submitted.push(item);
    if (status !== 'pending') continue;
    groups.pending.push(item);
    const timing = classroomTaskTiming(item, now);
    if (timing === 'overdue') groups.overdue.push(item);
    else if (timing === 'today' || timing === 'week') groups.soon.push(item);
  }
  return groups;
}
export function sortClassroomTasks(tasks: readonly ClassroomTask[], now: number) {
  const rank = { pending: 0, unknown: 1, closed: 2, submitted: 3, feedback: 3 };
  const due = (item: ClassroomTask) => {
    const value = classroomTaskDue(item);
    return value ? parseTaipeiInstant(value) ?? Infinity : Infinity;
  };
  return [...tasks].sort((a, b) => {
    if (a.key === b.key) return 0;
    const status = rank[classroomTaskStatus(a)] - rank[classroomTaskStatus(b)];
    if (status) return status;
    if (rank[classroomTaskStatus(a)] === 3) {
      const receipt = (item: ClassroomTask) => item.source === 'nuni'
        ? (classroomTaskStatus(item) === 'feedback' && item.task.reviewedAt ? parseTaipeiInstant(item.task.reviewedAt) : null)
          ?? (item.task.submittedAt ? parseTaipeiInstant(item.task.submittedAt) : null) ?? 0
        : 0;
      if (receipt(a) !== receipt(b)) return receipt(b) - receipt(a);
    }
    const timingRank = { overdue: 0, today: 1, week: 2, later: 3, undated: 4 };
    const timing = timingRank[classroomTaskTiming(a, now)] - timingRank[classroomTaskTiming(b, now)];
    if (timing) return timing;
    if (due(a) !== due(b)) return due(a) < due(b) ? -1 : 1;
    const aCourse = a.source === 'nuni' ? a.task.courseTitle : a.task.courseName;
    const bCourse = b.source === 'nuni' ? b.task.courseTitle : b.task.courseName;
    return aCourse.localeCompare(bCourse, 'zh-Hant') || a.task.title.localeCompare(b.task.title, 'zh-Hant') || a.key.localeCompare(b.key);
  });
}
export function classroomTaskFocus(tasks: readonly ClassroomTask[], now: number) {
  const pending = sortClassroomTasks(tasks.filter(item => classroomTaskStatus(item) === 'pending'), now);
  const result: ClassroomTask[] = [];
  for (const timing of ['overdue', 'today', 'week', 'later', 'undated']) {
    const bucket = pending.filter(item => classroomTaskTiming(item, now) === timing);
    const seen = new Set<string>();
    const first: ClassroomTask[] = [];
    const remaining: ClassroomTask[] = [];
    for (const item of bucket) {
      if (seen.has(item.courseKey)) remaining.push(item);
      else { seen.add(item.courseKey); first.push(item); }
    }
    result.push(...[...first, ...remaining].slice(0, Math.max(0, 3 - result.length)));
    if (result.length === 3) break;
  }
  return result;
}
