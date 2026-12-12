import {
  createNuniClasses,
  NuniError,
  type NuniAssignment,
  type NuniQuiz,
  type NuniTransport,
  type NuniWorkspace,
} from '@campus/shared/src/nuni';
import type { HomeTask } from './homeOverview';
import { schoolCourseHref } from './schoolCourseRoutes';
import type { TronClassSnapshot } from './tronClassIntegrationTypes';
import {
  calendarDeadlineDate,
  calendarDueItemsFromTasks,
  type CalendarDueItem,
} from './todayCourseWork';

export const CALENDAR_DEADLINE_SOURCE_NUNI = 'nuni 課程';
export const CALENDAR_DEADLINE_SOURCE_LMS = '校園 LMS／匯入';
export const CALENDAR_DEADLINE_SOURCE_TRONCLASS = '靜宜玩課雲';

export type CalendarDeadlineSource = 'nuni' | 'lms' | 'tronclass';

export type CalendarCourseDeadline = CalendarDueItem & {
  source: CalendarDeadlineSource;
  sourceLabel: string;
  submissionStatus?: 'submitted' | 'pending' | 'unknown';
};

const COURSE_CONCURRENCY = 3;
const TEACHING_ROLES = new Set(['owner-teacher', 'co-teacher']);

/** Deep link into /classroom course work; hash carries the assignment/quiz id. */
export function classroomAssignmentHref(
  courseId: string,
  kind: 'assignment' | 'quiz',
  workId: string,
): string {
  const view = kind === 'quiz' ? 'quizzes' : 'assignments';
  return `/classroom/course/${encodeURIComponent(courseId)}?view=${view}#${kind}-${encodeURIComponent(workId)}`;
}

function deadlineFromNuni(input: {
  courseId: string;
  courseName: string;
  workId: string;
  title: string;
  dueAt: string | null;
  kind: 'assignment' | 'quiz';
}): CalendarCourseDeadline | null {
  const deadline = calendarDeadlineDate(input.dueAt);
  if (!deadline) return null;
  return {
    id: `${input.courseId}:${input.workId}`,
    title: input.title,
    courseName: input.courseName,
    courseId: input.courseId,
    ...deadline,
    kind: input.kind,
    href: classroomAssignmentHref(input.courseId, input.kind, input.workId),
    source: 'nuni',
    sourceLabel: CALENDAR_DEADLINE_SOURCE_NUNI,
  };
}

export function calendarDeadlinesFromLmsTasks(
  tasks: readonly HomeTask[],
): CalendarCourseDeadline[] {
  return sortDeadlines(
    calendarDueItemsFromTasks(tasks).map((item) => ({
      ...item,
      source: 'lms' as const,
      sourceLabel: CALENDAR_DEADLINE_SOURCE_LMS,
    })),
  );
}

/** Calendar display only: callers must first verify the snapshot's current owner and binding. */
export function calendarDeadlinesFromTronClassSnapshot(
  snapshot: TronClassSnapshot | null,
): CalendarCourseDeadline[] {
  if (!snapshot) return [];
  const courses = new Map(snapshot.courses.map((course) => [course.id, course]));
  const rows = new Map<string, CalendarCourseDeadline>();
  for (const item of snapshot.homework) {
    const deadline = calendarDeadlineDate(item.deadline);
    const role = courses.get(item.courseId)?.courseRole;
    if (!deadline || (role !== 'student' && role !== 'teacher') ||
      !Number.isSafeInteger(item.courseId) || item.courseId <= 0 ||
      !Number.isSafeInteger(item.id) || item.id <= 0) continue;
    const id = `tronclass:${snapshot.revision}:${item.courseId}:${item.id}`;
    rows.set(id, {
      id,
      title: item.title,
      courseName: item.courseName,
      courseId: String(item.courseId),
      ...deadline,
      kind: 'assignment',
      href: schoolCourseHref(item.courseId, role === 'student'
        ? { homeworkId: item.id, revision: snapshot.revision } : { revision: snapshot.revision }),
      source: 'tronclass',
      sourceLabel: CALENDAR_DEADLINE_SOURCE_TRONCLASS,
      ...(role === 'student' ? {
        submissionStatus: item.submitted === true ? 'submitted' as const : item.submitted === false ? 'pending' as const : 'unknown' as const,
      } : {}),
    });
  }
  return sortDeadlines([...rows.values()]);
}

/** Missing membership or dates cannot establish an empty personal calendar. */
export function calendarTronClassCoverage(snapshot: TronClassSnapshot | null) {
  const courses = new Map(snapshot?.courses.map(course => [course.id, course]) ?? []);
  const unconfirmedCourses = [...courses.values()]
    .filter(course => course.courseRole !== 'student' && course.courseRole !== 'teacher').length;
  const undated = new Set<string>();
  let unmatchedWork = false;
  for (const item of snapshot?.homework ?? []) {
    const course = courses.get(item.courseId);
    if (!course || !Number.isSafeInteger(item.courseId) || item.courseId <= 0 ||
      !Number.isSafeInteger(item.id) || item.id <= 0) {
      unmatchedWork = true;
      continue;
    }
    if (course.courseRole !== 'student' && course.courseRole !== 'teacher') continue;
    if (!calendarDeadlineDate(item.deadline)) undated.add(`${item.courseId}:${item.id}`);
  }
  return {
    undated: undated.size,
    unconfirmedCourses,
    incomplete: !!snapshot && (snapshot.partial || snapshot.errors.length > 0 || unmatchedWork),
    complete: !!snapshot && !snapshot.partial && snapshot.errors.length === 0 &&
      !unmatchedWork && unconfirmedCourses === 0 && undated.size === 0,
  };
}

function fromNuniAssignment(
  course: NuniWorkspace,
  item: NuniAssignment,
): CalendarCourseDeadline | null {
  return deadlineFromNuni({
    courseId: course.id,
    courseName: course.title,
    workId: item.id,
    title: item.title,
    dueAt: item.dueAt,
    kind: 'assignment',
  });
}

function fromNuniQuiz(course: NuniWorkspace, item: NuniQuiz): CalendarCourseDeadline | null {
  return deadlineFromNuni({
    courseId: course.id,
    courseName: course.title,
    workId: item.id,
    title: item.title,
    dueAt: item.dueAt,
    kind: 'quiz',
  });
}

function isRelevantMembership(course: NuniWorkspace): boolean {
  return (
    course.state === 'active' &&
    (course.memberRole === 'student' || TEACHING_ROLES.has(course.memberRole))
  );
}

function sortDeadlines(items: CalendarCourseDeadline[]): CalendarCourseDeadline[] {
  return [...items].sort(
    (a, b) =>
      a.dueDate.localeCompare(b.dueDate) ||
      (a.dueTime ?? '24:00').localeCompare(b.dueTime ?? '24:00') ||
      a.courseName.localeCompare(b.courseName, 'zh-TW') ||
      a.title.localeCompare(b.title, 'zh-TW') ||
      a.id.localeCompare(b.id),
  );
}

function softKey(item: CalendarCourseDeadline): string {
  return JSON.stringify([
    item.kind, item.dueDate, item.dueTime,
    item.title.trim().toLocaleLowerCase('zh-TW'),
    item.courseName.trim().toLocaleLowerCase('zh-TW'),
  ]);
}

/**
 * Prefer nuni classroom rows when the same work also appears from LMS／匯入.
 * Match by course:work id first, then by kind, deadline, title and course name.
 */
export function mergeCalendarCourseDeadlines(
  nuni: readonly CalendarCourseDeadline[],
  lms: readonly CalendarCourseDeadline[],
  tronClass: readonly CalendarCourseDeadline[] = [],
): CalendarCourseDeadline[] {
  const byId = new Map<string, CalendarCourseDeadline>();
  const soft = new Set<string>();

  for (const item of nuni) {
    byId.set(item.id, item);
    soft.add(softKey(item));
  }
  for (const item of lms) {
    if (byId.has(item.id) || soft.has(softKey(item))) continue;
    byId.set(item.id, item);
  }
  // Independent school work must not disappear merely because a nuni/imported
  // assignment has the same title and deadline. TronClass IDs include their source.
  const schoolRows = new Map(tronClass.map((item) => [item.id, item]));
  return sortDeadlines([...byId.values(), ...schoolRows.values()]);
}

export function calendarCourseDeadlinesOnDate(
  items: readonly CalendarCourseDeadline[],
  date: string,
): CalendarCourseDeadline[] {
  return items.filter((item) => item.dueDate === date);
}

export function calendarCourseDeadlinesInMonth(
  items: readonly CalendarCourseDeadline[],
  month: string,
): CalendarCourseDeadline[] {
  if (!/^\d{4}-\d{2}$/.test(month)) return [];
  return items.filter((item) => item.dueDate.startsWith(`${month}-`));
}

export type CalendarDeadlineRead = {
  items: CalendarCourseDeadline[];
  status: 'ready' | 'partial' | 'error';
};

export function calendarDeadlineStatus(
  statuses: CalendarDeadlineRead['status'][],
): CalendarDeadlineRead['status'] {
  if (statuses.every((status) => status === 'ready')) return 'ready';
  if (statuses.every((status) => status === 'error')) return 'error';
  return 'partial';
}

async function readCourseWork<T>(
  request: Promise<T[]>,
  deadline: (item: T) => CalendarCourseDeadline | null,
): Promise<CalendarDeadlineRead> {
  let records: T[];
  try {
    records = await request;
  } catch (error) {
    if (error instanceof NuniError) {
      if (
        error.status === 401 ||
        error.code === 'SESSION_CHANGED' ||
        error.code === 'INVALID_RESPONSE'
      ) {
        throw error;
      }
      // A removed or inaccessible course contributes no visible work.
      if (error.status === 403 || error.status === 404) return { items: [], status: 'ready' };
    }
    return { items: [], status: 'error' };
  }
  const items = records.flatMap((record) => {
    const row = deadline(record);
    return row ? [row] : [];
  });
  return { items, status: 'ready' };
}

/** Loads dated nuni /classroom assignments for studying or teaching memberships. */
export async function loadNuniCalendarDeadlines(
  transport: NuniTransport,
  platformAccountId: string,
  fence?: { cancelled(): boolean },
): Promise<CalendarDeadlineRead | 'cancelled'> {
  if (fence?.cancelled()) return 'cancelled';
  const classes = createNuniClasses(transport, platformAccountId);
  const memberships = await classes.list();
  if (fence?.cancelled()) return 'cancelled';
  const courses = memberships.filter(isRelevantMembership);
  const results: CalendarDeadlineRead[] = [];
  let next = 0;

  async function worker() {
    while (!fence?.cancelled() && next < courses.length) {
      const index = next++;
      const course = courses[index];
      const [assignments, quizzes] = await Promise.all([
        readCourseWork(classes.assignments(course.id), (item) => fromNuniAssignment(course, item)),
        readCourseWork(classes.quizzes(course.id), (item) => fromNuniQuiz(course, item)),
      ]);
      results.push(assignments, quizzes);
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(COURSE_CONCURRENCY, Math.max(courses.length, 1)) }, () =>
      worker(),
    ),
  );
  if (fence?.cancelled()) return 'cancelled';
  return {
    items: sortDeadlines(results.flatMap((result) => result.items)),
    status: calendarDeadlineStatus(results.map((result) => result.status)),
  };
}
