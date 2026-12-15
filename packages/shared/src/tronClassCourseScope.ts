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

function nestedCode(value: unknown): string | number | null {
  if (typeof value === 'string' || typeof value === 'number') return value;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const code = (value as Record<string, unknown>).code;
  return typeof code === 'string' || typeof code === 'number' ? code : null;
}

function stringField(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function academicYearField(value: unknown): string | number | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return value;
  return nestedCode(value);
}

function courseTypeField(value: unknown): number | string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return value;
  return undefined;
}

function creditField(value: unknown): number | string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === 'string') return value;
  if (typeof value === 'number') return value;
  return undefined;
}

/** Map a school object or flattened snapshot row onto `TronClassCourseScopeInput`. */
export function tronClassCourseScopeInputFromUnknown(row: unknown): TronClassCourseScopeInput {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return { name: '' };
  const record = row as Record<string, unknown>;
  const input: TronClassCourseScopeInput = {
    name: typeof record.name === 'string' ? record.name : '',
  };
  const code = stringField(record.code);
  if (code !== undefined) input.code = code;
  const semester = record.semester;
  if (semester === null) {
    input.semester = null;
  } else if (typeof semester === 'string') {
    input.semester = semester;
  } else if (semester && typeof semester === 'object' && !Array.isArray(semester)) {
    const nested = semester as Record<string, unknown>;
    if (typeof nested.name === 'string') input.semester = nested.name;
    else if (typeof nested.code === 'string') input.semester = nested.code;
    else input.semester = null;
    if (typeof nested.code === 'string') input.semesterCode = nested.code;
  }
  const semesterCode = stringField(record.semesterCode);
  if (semesterCode !== undefined) input.semesterCode = semesterCode;
  const academicYear = academicYearField(record.academicYear ?? record.academic_year);
  if (academicYear !== undefined) input.academicYear = academicYear;
  const startDate = stringField(record.startDate) ?? stringField(record.start_date);
  if (startDate !== undefined) input.startDate = startDate;
  const endDate = stringField(record.endDate) ?? stringField(record.end_date);
  if (endDate !== undefined) input.endDate = endDate;
  const courseType = courseTypeField(record.courseType ?? record.course_type);
  if (courseType !== undefined) input.courseType = courseType;
  if (typeof record.status === 'string') input.status = record.status;
  const credit = creditField(record.credit ?? record.credits);
  if (credit !== undefined) input.credit = credit;
  return input;
}
