import { taipeiDayKey, taipeiParts } from '@campus/shared/src/taipeiTime';
import { courseHrefFromData, courseWorkHrefFromData, parseCourseWorkHash } from './courseWorkLanding';
import type { HomeTask } from './homeOverview';
import { sanitizeInternalPath } from './navigation';
import { parseSchoolCourseDestination } from './schoolCourseRoutes';
import { parseTronClassWorkLanding } from './tronClassWorkLanding';

export const TODAY_WORK_TITLE = '今天要交';
export const TODAY_WORK_UNSIGNED =
  '登入後，這裡會列出所有課今天要交的作業與測驗。';
export const TODAY_WORK_EMPTY = '今天沒有要交的';
export const TODAY_WORK_NO_CLASS = '尚未加入課班，可以先匯入課表';
export const TODAY_WORK_NOTE =
  '來源是各課作業與測驗；截止時間和已繳狀態依課程資料鎖定，不會被整理改寫。';
export const LATER_WORK_TITLE = '稍後要交';
export const CALENDAR_DUE_TITLE = '作業與測驗截止';
export const CALENDAR_DUE_UNSIGNED =
  '登入後可查看已加入課程的作業與測驗期限。';
export const CALENDAR_DUE_EMPTY = '這段期間沒有作業或測驗截止。';
export const CALENDAR_DUE_EMPTY_DAY = '這天沒有作業或測驗截止。';
export const CALENDAR_DUE_LOAD_ERROR = '目前無法確認已加入課程的作業與測驗期限。';
export const TODAY_NOTIFY_TITLE = '未讀通知';
export const TODAY_NOTIFY_UNSIGNED = '登入後，這裡會摘要尚未讀取的通知。';
export const TODAY_NOTIFY_EMPTY = '目前沒有未讀通知。';
export const TODAY_NOTIFY_ERROR = '通知暫時讀不到，請稍後再試或前往通知匣。';
export const TODAY_FLOW_CLASS_TITLE = '今日課表';
export const TODAY_FLOW_WORK_TITLE = '課程待辦';
export const TEACHER_TODAY_GRADING_TITLE = '待批改與授課';
export const TEACHER_TODAY_DUE_TITLE = '即將到期作業';
export const TEACHER_TODAY_EMPTY_GRADING =
  '目前沒有待批改項目。開啟授課課程後可查看繳交與教材。';
export const TEACHER_TODAY_UNSIGNED = '登入教師帳號後，這裡會顯示今天的課、待批改與即將到期作業。';

export type CalendarDueItem = {
  id: string;
  title: string;
  courseName: string;
  courseId: string;
  dueDate: string;
  dueTime?: string;
  kind: 'assignment' | 'quiz';
  href: string;
};

function courseTaskFallback(task: HomeTask): string {
  const hash = task.kind === 'quiz' ? 'quiz' : 'assignment';
  const fromLanding =
    courseWorkHrefFromData(
      {
        courseId: task.courseId,
        ...(task.kind === 'quiz' ? { quizId: task.id } : { assignmentId: task.id }),
      },
      task.kind === 'quiz' ? 'quiz' : 'assignment',
    ) || courseHrefFromData({ courseId: task.courseId });
  if (fromLanding && fromLanding.includes('#')) return fromLanding;
  if (fromLanding) return `${fromLanding}#${hash}-${encodeURIComponent(task.id)}`;
  return `/course/${encodeURIComponent(task.courseId)}#${hash}-${encodeURIComponent(task.id)}`;
}

/** Only same-origin course paths with an assignment or quiz hash. Off-site values fall back. */
export function courseTaskHref(task: HomeTask): string {
  const fallback = courseTaskFallback(task);
  if (!task.href) return fallback;
  const safe = sanitizeInternalPath(task.href, '');
  if (!safe) return fallback;
  try {
    const url = new URL(safe, 'https://campus.local');
    if (url.pathname === '/tronclass') {
      const target = parseTronClassWorkLanding(url.searchParams);
      return target && task.schoolId === 'pu' && (task.kind ?? 'assignment') === 'assignment' &&
        String(target.courseId) === task.courseId && String(target.homeworkId) === task.id
        ? safe : '/tronclass?campus=pu';
    }
    const schoolCourse = /^\/classroom\/school\/([^/]+)$/.exec(url.pathname);
    if (schoolCourse && task.schoolId === 'pu' && (task.kind ?? 'assignment') === 'assignment') {
      if (url.hash) return fallback;
      const params: Record<string, string | string[]> = {};
      for (const key of new Set(url.searchParams.keys())) {
        const values = url.searchParams.getAll(key);
        params[key] = values.length === 1 ? values[0] : values;
      }
      const destination = parseSchoolCourseDestination(schoolCourse[1], params);
      return destination && destination.homeworkId !== undefined && task.schoolId === 'pu' &&
        (task.kind ?? 'assignment') === 'assignment' &&
        String(destination.courseId) === task.courseId && String(destination.homeworkId) === task.id
        ? safe : fallback;
    }
    const coursePath = /^(?:\/classroom)?\/course\/([^/]+)$/.exec(url.pathname);
    const sameCourse = coursePath && decodeURIComponent(coursePath[1]) === task.courseId;
    const work = parseCourseWorkHash(url.hash);
    // Work IDs are scoped to a course; a matching hash alone is not sufficient.
    return sameCourse && work?.kind === (task.kind ?? 'assignment') && work.id === task.id
      ? safe
      : fallback;
  } catch {
    return fallback;
  }
}

function dueDayKey(task: HomeTask): string | null {
  return task.dueAt ? taipeiDayKey(task.dueAt) : null;
}

/** Pending work due today (Taipei) or already overdue. Undated open work stays visible. */
export function selectTodayCourseWork(tasks: readonly HomeTask[], now: Date): HomeTask[] {
  const today = taipeiDayKey(now);
  if (!today) return [];
  return tasks.filter((task) => {
    if (!task.dueAt) return true;
    const due = dueDayKey(task);
    if (!due) return false;
    return due <= today;
  });
}

export function selectLaterCourseWork(tasks: readonly HomeTask[], now: Date): HomeTask[] {
  const today = taipeiDayKey(now);
  if (!today) return [];
  return tasks.filter((task) => {
    if (!task.dueAt) return false;
    const due = dueDayKey(task);
    if (!due) return false;
    return due > today;
  });
}

/** Preserve date-only deadlines and display known clock times in the campus time zone. */
export function calendarDeadlineDate(dueAt: string | null) {
  if (!dueAt) return null;
  const parts = taipeiParts(dueAt);
  if (!parts) return null;
  const pad = (part: number) => String(part).padStart(2, '0');
  const dueDate = `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
  const raw = dueAt.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return dueDate === raw ? { dueDate } : null;
  const clock = `${pad(parts.hour24)}:${pad(parts.minute)}`;
  return { dueDate, dueTime: parts.second ? `${clock}:${pad(parts.second)}` : clock };
}

export function calendarDueItemsFromTasks(tasks: readonly HomeTask[]): CalendarDueItem[] {
  return tasks.flatMap((task) => {
    const deadline = calendarDeadlineDate(task.dueAt);
    if (!deadline) return [];
    return [
      {
        id: `${task.courseId}:${task.id}`,
        title: task.title,
        courseName: task.courseName,
        courseId: task.courseId,
        ...deadline,
        kind: task.kind ?? 'assignment',
        href: courseTaskHref(task),
      },
    ];
  });
}

export function calendarDueItemsOnDate(
  items: readonly CalendarDueItem[],
  date: string,
): CalendarDueItem[] {
  return items.filter((item) => item.dueDate === date);
}

export function calendarDueItemsInMonth(
  items: readonly CalendarDueItem[],
  month: string,
): CalendarDueItem[] {
  if (!/^\d{4}-\d{2}$/.test(month)) return [];
  return items.filter((item) => item.dueDate.startsWith(`${month}-`));
}
