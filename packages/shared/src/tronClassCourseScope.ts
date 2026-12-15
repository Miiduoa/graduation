import { readCourseCredit } from './courseCredits';
import {
  currentAcademicTermTaipei,
  parseCourseSemester,
  type AcademicTerm,
} from './tronClassCourseTerm';

export const TRONCLASS_COURSE_SCOPES = ['current', 'past', 'non_course'] as const;
export type TronClassCourseScope = (typeof TRONCLASS_COURSE_SCOPES)[number];

export type TronClassCourseScopeInput = {
  name: string;
  code?: string | null;
  semester?: string | null;
  semesterCode?: string | null;
  academicYear?: string | number | null;
  startDate?: string | null;
  endDate?: string | null;
  courseType?: number | string | null;
  status?: string | null;
  credit?: number | string | null;
};

export type TronClassCourseScopeSignals = {
  scope: TronClassCourseScope;
  missingTerm: boolean;
};

export function isTronClassCourseScope(value: unknown): value is TronClassCourseScope {
  return value === 'current' || value === 'past' || value === 'non_course';
}

function labelled(value: string | number | null | undefined): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  return String(value ?? '').trim() !== '';
}

function parseableSemesterTerm(
  course: TronClassCourseScopeInput,
): { academicYear: number; semester: 1 | 2 } | null {
  for (const value of [course.semesterCode, course.semester]) {
    const parsed = parseCourseSemester(String(value ?? '').trim());
    if (parsed?.semester) return { academicYear: parsed.academicYear, semester: parsed.semester };
  }
  if (labelled(course.academicYear) && labelled(course.semesterCode)) {
    const combined = `${String(course.academicYear).trim()}-${String(course.semesterCode).trim()}`;
    const parsed = parseCourseSemester(combined);
    if (parsed?.semester) return { academicYear: parsed.academicYear, semester: parsed.semester };
  }
  return null;
}

function compareTerm(left: AcademicTerm, right: { academicYear: number; semester: 1 | 2 }): number {
  if (left.academicYear !== right.academicYear) return left.academicYear - right.academicYear;
  if (left.semester === null) return 0;
  return left.semester - right.semester;
}

/** Shared spaces send semester null, no credit and no academic_year. */
function clearNonCourseSpace(course: TronClassCourseScopeInput): boolean {
  return !labelled(course.semester) && !labelled(course.semesterCode)
    && readCourseCredit(course.credit) === null && !labelled(course.academicYear);
}

/**
 * Skip only a parseable semester strictly older than today, or a space with
 * no semester, no credit and no academic_year. Summer (115-3), year-long,
 * other-school formats, and semester-null rows that still carry credit or
 * academic_year stay current so homework is read.
 */
export function tronClassCourseScopeSignals(
  course: TronClassCourseScopeInput,
  now = new Date(),
): TronClassCourseScopeSignals {
  if (clearNonCourseSpace(course)) return { scope: 'non_course', missingTerm: true };

  const term = parseableSemesterTerm(course);
  if (!term) return { scope: 'current', missingTerm: true };

  const today = currentAcademicTermTaipei(now);
  if (compareTerm(term, today) < 0) return { scope: 'past', missingTerm: false };
  return { scope: 'current', missingTerm: false };
}

export function classifyTronClassCourse(
  course: TronClassCourseScopeInput,
  now = new Date(),
): TronClassCourseScope {
  return tronClassCourseScopeSignals(course, now).scope;
}
