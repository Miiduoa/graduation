import type { TronClassCourseSummary } from './tronClassCourseIndex';
import type { TronClassCourseRole } from './tronClassCourseRole';

export type TronClassHomeworkState = 'pending' | 'overdue' | 'unknown' | 'submitted';
export type TronClassCourseworkState = TronClassHomeworkState | 'teaching';

type HomeworkStatus = { submitted: boolean | null; deadline: string | null };
type OrderedHomework = HomeworkStatus & { courseId: number; id: number };

function deadlineTime(deadline: string | null): number {
  const value = deadline ? Date.parse(deadline) : NaN;
  return Number.isFinite(value) ? value : Infinity;
}

/** A passed deadline describes timing only; it does not determine late-submission permission. */
export function tronClassHomeworkState(item: HomeworkStatus, now: number): TronClassHomeworkState {
  if (item.submitted === true) return 'submitted';
  if (item.submitted !== false) return 'unknown';
  const deadline = deadlineTime(item.deadline);
  return Number.isFinite(deadline) && deadline <= now ? 'overdue' : 'pending';
}

/** Course context personalises display only; the server checks each write independently. */
export function tronClassCourseworkState(
  item: HomeworkStatus, now: number, courseRole: TronClassCourseRole | undefined,
): TronClassCourseworkState {
  if (courseRole === 'teacher') return 'teaching';
  if (courseRole !== 'student') return 'unknown';
  return tronClassHomeworkState(item, now);
}

export function tronClassCourseRoleLabel(courseRole: TronClassCourseRole | undefined): string {
  if (courseRole === 'teacher') return '授課教師';
  if (courseRole === 'student') return '修課學生';
  return '課程身分待確認';
}

const homeworkPriority: Record<TronClassHomeworkState, number> = {
  pending: 0,
  unknown: 1,
  overdue: 2,
  submitted: 3,
};

/** Prioritise confirmed current work, then unconfirmed work, past deadlines and completed work. */
export function compareTronClassHomework(left: OrderedHomework, right: OrderedHomework, now: number): number {
  const priority = homeworkPriority[tronClassHomeworkState(left, now)] -
    homeworkPriority[tronClassHomeworkState(right, now)];
  if (priority) return priority;
  const leftDeadline = deadlineTime(left.deadline);
  const rightDeadline = deadlineTime(right.deadline);
  if (leftDeadline !== rightDeadline) return leftDeadline < rightDeadline ? -1 : 1;
  return left.courseId - right.courseId || left.id - right.id;
}

/** Keep teaching work out of personal urgency, including on mixed-role accounts. */
export function compareTronClassCoursework(
  left: OrderedHomework, right: OrderedHomework, now: number,
  roles: ReadonlyMap<number, TronClassCourseRole | undefined>,
): number {
  const priority = (item: OrderedHomework) => {
    const state = tronClassCourseworkState(item, now, roles.get(item.courseId));
    return state === 'teaching' ? 4 : homeworkPriority[state];
  };
  const order = priority(left) - priority(right);
  if (order) return order;
  const leftDeadline = deadlineTime(left.deadline);
  const rightDeadline = deadlineTime(right.deadline);
  if (leftDeadline !== rightDeadline) return leftDeadline < rightDeadline ? -1 : 1;
  return left.courseId - right.courseId || left.id - right.id;
}

/** Preserve the source semester and code instead of inferring a current term from the course name. */
export function tronClassCourseLabel(course: TronClassCourseSummary): string {
  const details = [course.semester?.trim(), course.code.trim()].filter(Boolean);
  return [course.name.trim(), ...(details.length ? details : [`課程 ${course.id}`])].join(' · ');
}

export function tronClassCourseMeta(course: TronClassCourseSummary): string {
  const teachers = [...new Set(course.teachers.map((name) => name.trim()).filter(Boolean))];
  return [course.semester?.trim(), course.code.trim(), teachers.join('、')].filter(Boolean).join(' · ');
}

/** An unrecognised source value must not acquire a made-up lifecycle state. */
export function tronClassCourseStatusLabel(status: string): string | null {
  switch (status) {
    case 'ongoing': return '進行中';
    case 'notStarted':
    case 'upcoming': return '即將開始';
    case 'ended':
    case 'completed': return '已結束';
    case 'archived': return '已封存';
    default: return null;
  }
}

/** Directory cards show the course name only; extra identity stays in the accessible name. */
export function tronClassCourseDirectoryAccessName(course: TronClassCourseSummary): string {
  const teachers = [...new Set(course.teachers.map((name) => name.trim()).filter(Boolean))].join('、');
  return [
    `開啟 ${tronClassCourseLabel(course)}`,
    teachers,
    tronClassCourseRoleLabel(course.courseRole),
    tronClassCourseStatusLabel(course.status),
  ].filter(Boolean).join(' · ');
}

export const tronClassTabLabels = {
  homework: '作業', announcements: '公告', materials: '教材',
  activities: '其他活動', exams: '測驗', attendance: '點名', grades: '成績',
} as const;

export type TronClassCourseTab = keyof typeof tronClassTabLabels;

export function tronClassCourseTabs(selectedCourse: boolean, campusOverview: boolean, student: boolean): TronClassCourseTab[] {
  if (!selectedCourse) return campusOverview ? ['homework', 'announcements', 'materials', 'activities'] : ['homework'];
  const tabs: TronClassCourseTab[] = ['homework', 'announcements', 'materials', 'activities', 'exams', 'attendance'];
  if (student) tabs.push('grades');
  return tabs;
}
