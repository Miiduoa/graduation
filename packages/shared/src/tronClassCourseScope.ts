import { readCourseCredit } from './courseCredits';
import {
  currentAcademicTermTaipei,
  parseCourseSemester,
  type AcademicTerm,
} from './tronClassCourseTerm';

export const TRONCLASS_COURSE_SCOPES = ['current', 'past', 'non_course'] as const;
export type TronClassCourseScope = (typeof TRONCLASS_COURSE_SCOPES)[number];

const SEMESTER_CODE = /^\d{3}-[12]$/;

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

function officialSemesterCode(course: TronClassCourseScopeInput): string | null {
  for (const value of [course.semesterCode, course.semester]) {
    const text = String(value ?? '').trim();
    if (!text) continue;
    if (SEMESTER_CODE.test(text)) return text;
    const parsed = parseCourseSemester(text);
    if (parsed?.semester) return `${parsed.academicYear}-${parsed.semester}`;
  }
  if (course.academicYear && course.semesterCode) {
    const combined = `${String(course.academicYear).trim()}-${String(course.semesterCode).trim()}`;
    if (SEMESTER_CODE.test(combined)) return combined;
  }
  return null;
}

function compareTerm(left: AcademicTerm, right: { academicYear: number; semester: 1 | 2 }): number {
  if (left.academicYear !== right.academicYear) return left.academicYear - right.academicYear;
  if (left.semester === null) return 0;
  return left.semester - right.semester;
}

function enrolledCourse(course: TronClassCourseScopeInput): boolean {
  const year = course.academicYear;
  const yearText = typeof year === 'number' ? String(year) : String(year ?? '').trim();
  return readCourseCredit(course.credit) !== null && yearText !== '';
}

/**
 * School `ongoing` means the space is not closed. Official courses carry
 * `semester.code` like "115-1", a credit, and academic_year. Shared spaces
 * send `semester: null` and no credit — including current-term placement tests.
 * `course_type` is 1 for both, so it cannot classify.
 */
export function tronClassCourseScopeSignals(
  course: TronClassCourseScopeInput,
  now = new Date(),
): TronClassCourseScopeSignals {
  const code = officialSemesterCode(course);
  if (!code) return { scope: 'non_course', missingTerm: true };

  const term = parseCourseSemester(code);
  if (!term?.semester) return { scope: 'non_course', missingTerm: true };

  const today = currentAcademicTermTaipei(now);
  const delta = compareTerm(term, today);
  if (delta < 0) return { scope: 'past', missingTerm: false };
  if (!enrolledCourse(course)) return { scope: 'non_course', missingTerm: false };
  return { scope: 'current', missingTerm: false };
}

export function classifyTronClassCourse(
  course: TronClassCourseScopeInput,
  now = new Date(),
): TronClassCourseScope {
  return tronClassCourseScopeSignals(course, now).scope;
}
