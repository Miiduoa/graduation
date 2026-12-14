import type { PersonalImportRecord } from '@campus/shared';
import { displayedClassMeetingKey } from '@campus/shared/src/timetable/classExceptions';
import { realCoursesToCalendarRecords } from '@campus/shared/src/timetable/realWeekTimetable';
import { authorizedTronClassStudentCourse } from '@campus/shared/src/tronClassCourseRole';
import { classDate } from '@campus/shared/src/timetable/classExceptions';
import { decodeTronClassScheduleWindow, type TronClassScheduleWindow } from '@campus/shared/src/tronClassSchedule';
import type { TronClassCourseSummary } from '@campus/shared/src/tronClassCourseIndex';
import type { TronClassCourseworkView } from './useTronClassCoursework';
import type { TronClassTimetableView } from './tronClassTimetableSnapshot';
import {
  TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS,
  TRONCLASS_SNAPSHOT_MAX_AGE_MS,
} from './tronClassSnapshotContinuity';

export type SchoolTimetableRecords = {
  records: PersonalImportRecord[];
  loading: boolean;
  error: string;
  connected: boolean;
  emptySchedule: boolean;
  window?: TronClassScheduleWindow;
  revision?: string;
  fetchedAt?: string;
  updating?: boolean;
};

function sharedScheduleWindow(courses: readonly TronClassCourseSummary[]): TronClassScheduleWindow | undefined {
  if (!courses.length) return undefined;
  const first = decodeTronClassScheduleWindow(courses[0].scheduleWindow);
  if (!first || courses.some(course => {
    const value = decodeTronClassScheduleWindow(course.scheduleWindow);
    return !value || value.startDate !== first.startDate || value.endDate !== first.endDate;
  })) return undefined;
  return first;
}

/** A shared range is only known when every authorized school course supplies it. */
export function commonSchoolScheduleWindow(courses: readonly TronClassCourseSummary[]): TronClassScheduleWindow | undefined {
  return sharedScheduleWindow(courses.filter(authorizedTronClassStudentCourse));
}

/** Saved display data has its own lifetime; it never becomes current coursework authorization. */
export function savedSchoolTimetableRecords(
  view: TronClassTimetableView | undefined,
  schoolId: string,
  now = Date.now(),
): SchoolTimetableRecords {
  const empty: SchoolTimetableRecords = { records: [], loading: false, error: '', connected: false, emptySchedule: false };
  if (!view || schoolId !== 'pu' || view.phase === 'disabled' || view.phase === 'disconnected') return empty;
  const { connection, snapshot } = view;
  const verified = connection?.connected && connection.schoolId === schoolId &&
    typeof connection.revision === 'string' && /^[a-f0-9]{32}$/.test(connection.revision) &&
    (connection.expiresAt === null || Date.parse(connection.expiresAt) > now) && Number.isFinite(now);
  const updating = view.phase === 'checking' || view.phase === 'reading';
  if (!verified || !snapshot || snapshot.revision !== connection.revision) {
    return { ...empty, loading: updating, error: view.message, connected: !!verified };
  }
  const fetchedAt = Date.parse(snapshot.fetchedAt);
  if (!Number.isFinite(fetchedAt) || fetchedAt > now + TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS) {
    return { ...empty, error: '保存的課表時間無法確認，請手動更新。' };
  }
  const converted = realCoursesToCalendarRecords(snapshot.courses, {
    schoolId, fetchedAt: snapshot.fetchedAt, now: new Date(fetchedAt),
  });
  const records = [...new Map(converted.records.map(record => {
    const row = { ...record, id: `auto-${record.id}` };
    return [row.id, row];
  })).values()];
  const window = sharedScheduleWindow(snapshot.courses);
  const today = classDate(new Date(now));
  const outsideWindow = snapshot.courses.some(course => {
    const range = decodeTronClassScheduleWindow(course.scheduleWindow);
    return !!range && (today < range.startDate || today > range.endDate);
  });
  const incomplete = snapshot.partial || !!view.message;
  return {
    records, loading: false, updating, connected: true,
    emptySchedule: !incomplete && !outsideWindow && snapshot.courses.length > 0 && records.length === 0,
    ...(window ? { window } : {}), revision: snapshot.revision, fetchedAt: snapshot.fetchedAt,
    error: view.message || (snapshot.partial ? snapshot.errors[0]?.message || '部分課表尚未取得，請手動更新。'
      : outsideWindow ? '校方課表尚未涵蓋今天，請手動更新。' : ''),
  };
}

/** A projection of the current verified school read, never a second persisted copy. */
export function schoolTimetableRecords(
  view: TronClassCourseworkView | undefined,
  schoolId: string,
  now = Date.now(),
): SchoolTimetableRecords {
  const empty: SchoolTimetableRecords = {
    records: [], loading: false, error: '', connected: false, emptySchedule: false,
  };
  if (!view || view.phase === 'disabled' || schoolId !== 'pu') return empty;
  if (view.phase === 'checking' || view.phase === 'reading') {
    return { ...empty, loading: true };
  }
  if (view.phase === 'disconnected') return empty;
  if (view.phase === 'error') return { ...empty, error: view.message || '校方課表暫時讀不到，請重試。' };
  const { connection } = view;
  const source = view.courseIndex ?? view.snapshot;
  const age = source ? now - Date.parse(source.fetchedAt) : NaN;
  const verified = connection?.connected && connection.schoolId === schoolId &&
    typeof connection.revision === 'string' && /^[a-f0-9]{32}$/.test(connection.revision) &&
    source?.revision === connection.revision &&
    (connection.expiresAt === null || Date.parse(connection.expiresAt) > now) &&
    Number.isFinite(age) && age >= -TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS &&
    age < TRONCLASS_SNAPSHOT_MAX_AGE_MS;
  if (!verified || !source) {
    return { ...empty, error: view.message || '校方課表尚未確認，請重新讀取。' };
  }
  const studentCourses = source.courses.filter(authorizedTronClassStudentCourse);
  const unresolvedRole = source.courses.some(course =>
    course.courseRole !== 'teacher' && !authorizedTronClassStudentCourse(course));
  const converted = realCoursesToCalendarRecords(studentCourses, {
    schoolId,
    fetchedAt: source.fetchedAt,
    now: new Date(now),
  });
  const records = [...new Map(converted.records.map(record => {
    const row = { ...record, id: `auto-${record.id}` };
    return [row.id, row];
  })).values()];
  const courseIssue = source.errors.find(issue => issue.area === 'courses');
  const incomplete = !!courseIssue ||
    (source.partial && source.errors.length === 0);
  const window = commonSchoolScheduleWindow(studentCourses);
  const today = classDate(new Date(now));
  const outsideWindow = !!window && (today < window.startDate || today > window.endDate);
  return {
    records,
    loading: false,
    connected: true,
    emptySchedule: !incomplete && !unresolvedRole && !outsideWindow && studentCourses.length > 0 && records.length === 0,
    ...(window ? { window } : {}),
    revision: source.revision,
    error: incomplete ? courseIssue?.message || '部分校方課程尚未取得，請重新讀取課表。'
      : unresolvedRole ? '部分課程的修課身分尚未確認，請重新讀取課表。'
      : outsideWindow ? '校方課表尚未涵蓋今天，請重新讀取。' : '',
  };
}

function meetingWeekday(row: PersonalImportRecord): number | undefined {
  if (typeof row.dayOfWeek === 'number') return row.dayOfWeek;
  if (!row.date || !/^\d{4}-\d{2}-\d{2}$/.test(row.date)) return undefined;
  const [year, month, day] = row.date.split('-').map(Number);
  const weekday = new Date(Date.UTC(year, month - 1, day, 4)).getUTCDay();
  return weekday === 0 ? 7 : weekday;
}

function schoolCourseSlot(row: PersonalImportRecord): string | null {
  const weekday = meetingWeekday(row);
  const course = row.courseCode || row.title;
  if (!course || !row.startTime || !row.endTime || weekday === undefined) return null;
  return JSON.stringify([row.schoolId, row.academicYear, row.semester, course, row.startTime, row.endTime, weekday]);
}

function appendUniqueSchoolRows(
  result: PersonalImportRecord[],
  extra: readonly PersonalImportRecord[],
  matchSlot = false,
): PersonalImportRecord[] {
  const meetings = new Set(result.map(displayedClassMeetingKey).filter(Boolean));
  const slots = new Set(
    matchSlot ? result.map(schoolCourseSlot).filter((value): value is string => !!value) : [],
  );
  const ids = new Set(result.map(row => row.id));
  for (const row of extra) {
    const meeting = displayedClassMeetingKey(row);
    const slot = matchSlot ? schoolCourseSlot(row) : null;
    if (ids.has(row.id) || (meeting && meetings.has(meeting)) || (slot && slots.has(slot))) continue;
    ids.add(row.id);
    if (meeting) meetings.add(meeting);
    if (slot) slots.add(slot);
    result.push(row);
  }
  return result;
}

/** Merge the live projection without changing the user's saved entries. */
export function mergeSchoolTimetableRecords(
  personal: readonly PersonalImportRecord[],
  school: readonly PersonalImportRecord[],
): PersonalImportRecord[] {
  return appendUniqueSchoolRows([...personal], school);
}

/** Keep confirmed rows from both school sources, dropping the same course meeting. */
export function mergeConfirmedSchoolSources(
  primary: readonly PersonalImportRecord[],
  secondary: readonly PersonalImportRecord[],
): PersonalImportRecord[] {
  return appendUniqueSchoolRows([...primary], secondary, true);
}

export function automaticSchoolCourseId(id: string): number | null {
  const match = /^auto-tronclass-([1-9]\d*)-/.exec(id);
  const value = match ? Number(match[1]) : NaN;
  return Number.isSafeInteger(value) && value > 0 ? value : null;
}

/** The source owns these rows; they are not editable personal-import drafts. */
export function isAutomaticSchoolTimetableRecord(id: string): boolean {
  return automaticSchoolCourseId(id) !== null || /^auto-pu-ecampus-[a-f0-9]{64}$/.test(id);
}
