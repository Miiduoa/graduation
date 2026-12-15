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

function labelledText(value: unknown): string | null | undefined {
  if (value === undefined) return undefined;
  if (value === null) return null;
  if (typeof value === 'string') return value;
  return undefined;
}

/** Map a school object or flattened snapshot row onto `TronClassCourseScopeInput`. */
export function tronClassCourseScopeInputFromUnknown(row: unknown): TronClassCourseScopeInput {
  if (!row || typeof row !== 'object' || Array.isArray(row)) return { name: '' };
  const record = row as Record<string, unknown>;
  const semester = record.semester;
  let semesterText: string | null | undefined;
  let semesterCode = typeof record.semesterCode === 'string' ? record.semesterCode : null;
  if (semester === null || typeof semester === 'string') {
    semesterText = semester;
  } else if (semester && typeof semester === 'object' && !Array.isArray(semester)) {
    const nested = semester as Record<string, unknown>;
    semesterText = typeof nested.name === 'string' ? nested.name : typeof nested.code === 'string' ? nested.code : null;
    if (!semesterCode && typeof nested.code === 'string') semesterCode = nested.code;
  }
  const academicYearRaw = record.academicYear ?? record.academic_year;
  const academicYear =
    typeof academicYearRaw === 'string' || typeof academicYearRaw === 'number' || academicYearRaw === null
      ? academicYearRaw
      : nestedCode(academicYearRaw);
  const startDate = labelledText(record.startDate) ?? labelledText(record.start_date);
  const endDate = labelledText(record.endDate) ?? labelledText(record.end_date);
  const courseType = record.courseType ?? record.course_type;
  const credit = record.credit ?? record.credits;
  const scopedCourseType =
    typeof courseType === 'number' || typeof courseType === 'string' || courseType === null ? courseType : undefined;
  const scopedCredit =
    typeof credit === 'number' || typeof credit === 'string' || credit === null ? credit : undefined;
  return {
    name: typeof record.name === 'string' ? record.name : '',
    ...(typeof record.code === 'string' ? { code: record.code } : {}),
    ...(semesterText !== undefined ? { semester: semesterText } : {}),
    ...(semesterCode ? { semesterCode } : {}),
    ...(academicYear !== undefined ? { academicYear } : {}),
    ...(startDate ? { startDate } : {}),
    ...(endDate ? { endDate } : {}),
    ...(scopedCourseType !== undefined ? { courseType: scopedCourseType } : {}),
    ...(typeof record.status === 'string' ? { status: record.status } : {}),
    ...(scopedCredit !== undefined ? { credit: scopedCredit } : {}),
  };
}
