import { courseScheduleLine, courseMatchKey, type TimetableCourse, type TimetableSlot } from './courseScheduleMatch';
import { personalTimetableTerms } from './imports/today';
import type { PersonalImportRecord } from './imports/types';
import { classMeetingTimes } from './timetable/classExceptions';
import { isCurrentPriorityTerm } from './todayPriority';
import { courseNameWithoutTerm } from './tronClassCourseTerm';

const UNDATED_TERM = '未填|未填';
const termKey = (row: PersonalImportRecord) => `${row.academicYear}|${row.semester}`;

/**
 * This term's weekly timetable that the user imported or typed in, grouped by course.
 * Only the current term counts, so last term's times never land on this term's courses.
 * A hand-entered timetable without a term counts too, as nextTimetableDay treats it.
 */
export function importedTimetableCourses(
  records: readonly PersonalImportRecord[],
  { schoolId, now = new Date() }: { schoolId: string; now?: Date },
): TimetableCourse[] {
  const rows = records.filter((row) => row.kind === 'timetable' && row.schoolId === schoolId && row.date === undefined);
  const current = personalTimetableTerms(rows, schoolId).find((term) => isCurrentPriorityTerm(term.key, now))?.key;
  const undated = rows.filter((row) => termKey(row) === UNDATED_TERM);
  const term = current ?? (undated.length && undated.every((row) => row.id.startsWith('manual:')) ? UNDATED_TERM : '');
  if (!term) return [];
  const courses = new Map<string, { name: string; code?: string; slots: TimetableSlot[] }>();
  for (const row of rows) {
    if (termKey(row) !== term) continue;
    const name = row.title.trim();
    if (!courseMatchKey(name)) continue;
    const key = `${courseMatchKey(name)}\0${courseMatchKey(row.courseCode)}`;
    const course = courses.get(key) ?? { name, ...(row.courseCode ? { code: row.courseCode } : {}), slots: [] };
    courses.set(key, course);
    const [startTime, endTime] = classMeetingTimes(row);
    const day = row.dayOfWeek;
    if (!startTime || !endTime || !Number.isInteger(day) || day! < 1 || day! > 7) continue;
    course.slots.push({ dayOfWeek: day! % 7, startTime, endTime, ...(row.location?.trim() ? { location: row.location.trim() } : {}) });
  }
  return [...courses.values()].filter((course) => course.slots.length > 0);
}

/**
 * The imported time and place for a school course, matched by code, else by exact name,
 * else by the name without its leading term (「115-1 旅遊英語」). '' when nothing matches once.
 */
export function importedCourseSchedule(
  course: { name: string; code?: string | null },
  timetable: readonly TimetableCourse[],
): string {
  if (!timetable.length) return '';
  const code = courseMatchKey(course.code);
  const eligible = code ? timetable.filter(entry => !courseMatchKey(entry.code) || courseMatchKey(entry.code) === code) : timetable;
  const line = courseScheduleLine(course, eligible);
  if (line) return line;
  const bare = courseNameWithoutTerm(course.name);
  return bare !== course.name.normalize('NFKC').trim() ? courseScheduleLine({ ...course, name: bare }, eligible) : '';
}
