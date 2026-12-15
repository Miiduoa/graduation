import { readCourseCredit } from './courseCredits';
import { currentAcademicTerm, parseTronClassSemester } from './imports/tronClassTimetable';

export const TRONCLASS_SEMESTER_CODE = /^\d{3}-[12]$/;

export type TronClassCourseKind = 'current-course' | 'other-semester' | 'listed' | 'space';

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

function currentSemesterCode(now: Date): string {
  const current = currentAcademicTerm(now);
  return `${current.academicYear}-${current.semester}`;
}

function parsedSemesterCode(value: string | null | undefined): string | null {
  const parsed = parseTronClassSemester(value);
  return parsed ? `${parsed.academicYear}-${parsed.semester}` : null;
}

function objectSemesterCode(semester: Record<string, unknown>): string | null {
  return typeof semester.code === 'string' && TRONCLASS_SEMESTER_CODE.test(semester.code)
    ? semester.code
    : parsedSemesterCode(
        typeof semester.code === 'string' ? semester.code : String(semester.name ?? ''),
      );
}

/**
 * Real current-term courses keep a semester object whose code matches
 * `115-1`, a credit, and a non-null academic year. Spaces use `semester: null`
 * and have no credit. Snapshot rows store the semester as text after the BFF
 * flattens the school object.
 */
export function classifyTronClassCourse(row: unknown, now = new Date()): TronClassCourseKind {
  if (!record(row)) return 'space';
  const credit = readCourseCredit(row.credit ?? row.credits);
  const current = currentSemesterCode(now);
  const semester = row.semester;
  const academicYear = row.academic_year ?? row.academicYear;

  if (semester === null || semester === undefined) return 'space';

  if (record(semester)) {
    const officialCode =
      typeof semester.code === 'string' && TRONCLASS_SEMESTER_CODE.test(semester.code)
        ? semester.code
        : null;
    const parsed = objectSemesterCode(semester);
    if (!parsed) return 'space';
    if (parsed !== current) return 'other-semester';
    if (officialCode && academicYear !== null && academicYear !== undefined && credit !== null) {
      return 'current-course';
    }
    return 'listed';
  }

  if (typeof semester === 'string') {
    const parsed = parsedSemesterCode(semester);
    if (!parsed) return 'space';
    if (parsed !== current) return 'other-semester';
    return credit !== null ? 'current-course' : 'listed';
  }

  return 'space';
}

export function isTronClassCurrentCourse(row: unknown, now = new Date()): boolean {
  return classifyTronClassCourse(row, now) === 'current-course';
}

export function isTronClassNonCourseSpace(row: unknown, now = new Date()): boolean {
  return classifyTronClassCourse(row, now) === 'space';
}
