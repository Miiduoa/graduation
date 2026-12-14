import { isCourseCredit } from '@campus/shared/src/courseCredits';
import { parseTronClassSemester } from '@campus/shared/src/imports/tronClassTimetable';
import type { PersonalImportRecord } from '@campus/shared/src/imports/types';
import type { SavedTronClassTimetable } from './tronClassTimetableSnapshot';
import { puTimetableTerm } from './puTimetable';

export type EnrolledCourseCredit = {
  key: string;
  code: string;
  name: string;
  credit: number | null;
};
export type SchoolEnrollmentCredits = {
  semester: string;
  courses: EnrolledCourseCredit[];
  knownCredits: number | null;
  complete: boolean;
};

const normalized = (value: string) => value.normalize('NFKC').trim().replace(/\s+/g, ' ');
const courseCredit = (value: unknown) => isCourseCredit(value) ? value : null;

function distinctCourses(courses: EnrolledCourseCredit[]): EnrolledCourseCredit[] {
  const result = new Map<string, EnrolledCourseCredit>();
  const conflicts = new Set<string>();
  for (const course of courses) {
    const previous = result.get(course.key);
    if (!previous) result.set(course.key, { ...course });
    // The same course can have many meetings. Conflicting saved weights stay unknown.
    else if (course.credit !== null && !conflicts.has(course.key)) {
      if (previous.credit === null) previous.credit = course.credit;
      else if (previous.credit !== course.credit) {
        previous.credit = null;
        conflicts.add(course.key);
      }
    }
  }
  return [...result.values()];
}

/** The caller supplies only current, owner-checked display snapshots. */
export function schoolEnrollmentCredits(input: {
  semester: string;
  ecampus?: { semester: string | null; partial: boolean; records: readonly PersonalImportRecord[] } | null;
  tronclass?: Pick<SavedTronClassTimetable, 'courses' | 'partial'> | null;
}): SchoolEnrollmentCredits {
  const { semester, ecampus, tronclass } = input;
  const puTerm = ecampus ? puTimetableTerm(ecampus.semester) : null;
  const usePu = !!ecampus && !!puTerm && `${puTerm.academicYear}${puTerm.semester}` === semester;
  const tronCourses = distinctCourses((tronclass?.courses ?? []).filter(course => {
    const term = parseTronClassSemester(course.semester);
    return !!term && `${term.academicYear}${term.semester}` === semester;
  }).map(course => ({
    key: `tronclass:${course.id}`, code: normalized(course.code), name: course.name,
    credit: courseCredit(course.credit),
  })));
  const courses = usePu ? distinctCourses(ecampus.records.filter(row =>
    row.kind === 'timetable' && row.schoolId === 'pu' &&
    `${row.academicYear}${row.semester}` === semester,
  ).map(row => ({
    key: `ecampus:${normalized(row.courseCode ?? '')}`, code: normalized(row.courseCode ?? ''),
    name: row.title, credit: courseCredit(row.credits),
  }))) : tronCourses;
  if (usePu && ecampus.partial) {
    // A partial E-campus response cannot erase already confirmed current-term courses.
    // Different explicit course codes are distinct even when their names match.
    for (const course of tronCourses) {
      if (!courses.some(existing => existing.code && course.code
        ? existing.code === course.code : normalized(existing.name) === normalized(course.name))) {
        courses.push(course);
      }
    }
  }
  const known = courses.filter(course => course.credit !== null);
  // Only the verified E-campus selection table establishes full semester enrollment.
  // TronClass ongoing/upcoming can also omit courses that already ended this semester.
  const complete = usePu && !ecampus.partial && known.length === courses.length;
  const knownCredits = known.length || complete
    ? known.reduce((sum, course) => sum + Math.round(course.credit! * 100), 0) / 100 : null;
  return { semester, courses, knownCredits, complete };
}
