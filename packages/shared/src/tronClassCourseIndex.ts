import { tronClassListedOriginOf } from './tronClassLoginSchools';
import { isCourseCredit } from './courseCredits';
import { consistentTronClassStudentGrant, isTronClassCourseRole, type TronClassCourseRole } from './tronClassCourseRole';
import { decodeTronClassDatedMeetings, decodeTronClassScheduleWindow,
  type TronClassDatedMeeting, type TronClassScheduleWindow } from './tronClassSchedule';
import { isTronClassCourseScope, type TronClassCourseScope } from './tronClassCourseScope';

/** A course picker can load before any homework, announcement or material feed. */
export type TronClassCourseSummary = {
  id: number;
  name: string;
  code: string;
  teachers: string[];
  semester: string | null;
  /** School semester.code such as "115-1"; omitted when the listing did not send one. */
  semesterCode?: string;
  academicYear?: string;
  startDate?: string;
  endDate?: string;
  /** School course_type; 1 is an ordinary enrolled course. */
  courseType?: number;
  /** Homework overviews only read `current`. Omitted by older servers. */
  courseScope?: TronClassCourseScope;
  /** School-provided course weight; omitted when unknown, never earned credits. */
  credit?: number;
  scheduleText?: string;
  schedule?: string;
  /** Explicit school occurrences; these dates never imply weekly recurrence. */
  datedMeetings?: TronClassDatedMeeting[];
  scheduleWindow?: TronClassScheduleWindow;
  status: string;
  href: string;
  /** Context only, not authorization. Omitted by older servers; treat as unknown. */
  courseRole?: TronClassCourseRole;
  /** Homework/today/timetable/planning grant from `authorizedTronClassStudentRole`. */
  studentAuthorized?: boolean;
};

/** The normalized schedule also preserves school responses supplied as arrays. */
export function tronClassCourseScheduleText(
  course: Pick<TronClassCourseSummary, 'schedule' | 'scheduleText'>,
): string {
  return course.schedule?.trim() || course.scheduleText?.trim() || '';
}

export type TronClassCourseIndexError = {
  courseId: null;
  area: 'courses';
  message: string;
};

/** This contract describes course-list coverage only, never homework completeness. */
export type TronClassCourseIndex = {
  kind: 'course-index';
  revision: string;
  fetchedAt: string;
  courses: TronClassCourseSummary[];
  errors: TronClassCourseIndexError[];
  partial: boolean;
};

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max;
const only = (value: Record<string, unknown>, keys: string[]): boolean =>
  Object.keys(value).every((key) => keys.includes(key));

/** Shared Web/native decoder; a normal sync snapshot cannot impersonate this index. */
export function decodeTronClassCourseIndex(value: unknown): TronClassCourseIndex | null {
  if (!record(value) || !only(value, ['kind', 'revision', 'fetchedAt', 'courses', 'errors', 'partial']) ||
    value.kind !== 'course-index' || typeof value.revision !== 'string' || !/^[a-f0-9]{32}$/.test(value.revision) ||
    typeof value.fetchedAt !== 'string' || value.fetchedAt.length !== 24 ||
    !Number.isFinite(Date.parse(value.fetchedAt)) || new Date(value.fetchedAt).toISOString() !== value.fetchedAt ||
    !Array.isArray(value.courses) || value.courses.length > 1000 ||
    !Array.isArray(value.errors) || value.errors.length > 10 ||
    typeof value.partial !== 'boolean' || value.partial !== (value.errors.length > 0)) return null;
  const courses: TronClassCourseSummary[] = [];
  const seen = new Set<number>();
  // One index comes from one school's TronClass: every course link uses the same listed school origin.
  let origin: string | null = null;
  const sameOrigin = (found: string | null): boolean => {
    if (!found || (origin !== null && found !== origin)) return false;
    origin = found;
    return true;
  };
  for (const row of value.courses) {
    if (!record(row) || !only(row, ['id', 'name', 'code', 'teachers', 'semester', 'semesterCode', 'academicYear', 'startDate', 'endDate', 'courseType', 'courseScope', 'credit', 'scheduleText', 'schedule', 'datedMeetings', 'scheduleWindow', 'status', 'href', 'courseRole', 'studentAuthorized']) ||
      typeof row.id !== 'number' || !Number.isSafeInteger(row.id) || row.id <= 0 || seen.has(row.id) ||
      !text(row.name, 300) || !row.name.trim() || !text(row.code, 100) ||
      !Array.isArray(row.teachers) || row.teachers.length > 30 ||
      (row.scheduleText !== undefined && !text(row.scheduleText, 300)) ||
      !(row.semester === null || text(row.semester, 100)) ||
      (row.semesterCode !== undefined && !text(row.semesterCode, 40)) ||
      (row.academicYear !== undefined && !text(row.academicYear, 20)) ||
      (row.startDate !== undefined && !text(row.startDate, 40)) ||
      (row.endDate !== undefined && !text(row.endDate, 40)) ||
      (row.courseType !== undefined && (typeof row.courseType !== 'number' || !Number.isSafeInteger(row.courseType))) ||
      (row.courseScope !== undefined && !isTronClassCourseScope(row.courseScope)) ||
      (row.credit !== undefined && !isCourseCredit(row.credit)) ||
      (row.schedule !== undefined && !text(row.schedule, 500)) || !text(row.status, 40) ||
      (Object.hasOwn(row, 'courseRole') && !isTronClassCourseRole(row.courseRole)) ||
      (Object.hasOwn(row, 'studentAuthorized') && typeof row.studentAuthorized !== 'boolean') ||
      !consistentTronClassStudentGrant(row) ||
      typeof row.href !== 'string' || !sameOrigin(tronClassListedOriginOf(row.href, `/course/${row.id}/content`))) return null;
    const datedMeetings = row.datedMeetings === undefined ? undefined : decodeTronClassDatedMeetings(row.datedMeetings);
    const scheduleWindow = row.scheduleWindow === undefined ? undefined : decodeTronClassScheduleWindow(row.scheduleWindow);
    if (datedMeetings === null || scheduleWindow === null ||
      (scheduleWindow && datedMeetings?.some(meeting => meeting.date < scheduleWindow.startDate || meeting.date > scheduleWindow.endDate))) return null;
    const teachers: string[] = [];
    for (const name of row.teachers) {
      if (!text(name, 100) || !name.trim()) return null;
      teachers.push(name);
    }
    seen.add(row.id);
    courses.push({
      id: row.id, name: row.name, code: row.code, teachers,
      semester: typeof row.semester === 'string' ? row.semester : null,
      ...(typeof row.semesterCode === 'string' ? { semesterCode: row.semesterCode } : {}),
      ...(typeof row.academicYear === 'string' ? { academicYear: row.academicYear } : {}),
      ...(typeof row.startDate === 'string' ? { startDate: row.startDate } : {}),
      ...(typeof row.endDate === 'string' ? { endDate: row.endDate } : {}),
      ...(typeof row.courseType === 'number' ? { courseType: row.courseType } : {}),
      ...(isTronClassCourseScope(row.courseScope) ? { courseScope: row.courseScope } : {}),
      ...(isCourseCredit(row.credit) ? { credit: row.credit } : {}),
      ...(typeof row.scheduleText === 'string' ? { scheduleText: row.scheduleText } : {}),
      ...(typeof row.schedule === 'string' ? { schedule: row.schedule } : {}),
      ...(datedMeetings === undefined ? {} : { datedMeetings }),
      ...(scheduleWindow === undefined ? {} : { scheduleWindow }),
      status: row.status, href: row.href,
      ...(isTronClassCourseRole(row.courseRole) ? { courseRole: row.courseRole } : {}),
      ...(row.studentAuthorized === true ? { studentAuthorized: true as const } : {}),
    });
  }
  const errors: TronClassCourseIndexError[] = [];
  for (const error of value.errors) {
    if (!record(error) || !only(error, ['courseId', 'area', 'message']) ||
      error.courseId !== null || error.area !== 'courses' || !text(error.message, 500) || !error.message.trim()) return null;
    errors.push({ courseId: null, area: 'courses', message: error.message });
  }
  return { kind: 'course-index', revision: value.revision, fetchedAt: value.fetchedAt,
    courses, errors, partial: value.partial };
}
