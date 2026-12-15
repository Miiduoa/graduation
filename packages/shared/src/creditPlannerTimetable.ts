import { currentAcademicTerm, parseTronClassSemester } from './imports/tronClassTimetable';
import { isCourseCredit } from './courseCredits';
import {
  MAX_PLANNED_COURSES,
  formatCredits,
  type CreditPlan,
  type PlannedCourse,
  type PlannerCategory,
} from './creditPlanner';

export const MISSING_CREDITS_LABEL = '學分未填';
export const TIMETABLE_PLANNER_ID_PREFIX = 'timetable:';

export type TimetablePlannerSource = {
  name: string;
  academicYear?: string;
  semester?: string;
  credits?: unknown;
  courseType?: string;
};

export type TimetablePlannerCourse = {
  name: string;
  credits: number | null;
  semester: string;
  academicYear: string;
  semesterCode: string;
  category: PlannerCategory;
  source: 'timetable';
};

export type ApplyTimetableCoursesResult = {
  next: CreditPlan;
  added: PlannedCourse[];
  skippedDuplicate: number;
  skippedManual: number;
  skippedMissingCredits: number;
  skippedLimit: number;
};

const CATEGORY_KEYS: readonly PlannerCategory[] = ['required', 'elective', 'general', 'other'];

function normalize(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function creditValue(value: unknown): number | null {
  if (value === undefined || value === null || value === '') return null;
  if (!isCourseCredit(value) || value <= 0 || value > 30) return null;
  if (Math.abs(Math.round(value * 100) - value * 100) > 1e-6) return null;
  return value;
}

export function plannerCategoryFromCourseType(value: string | undefined): PlannerCategory {
  const label = normalize(value ?? '');
  if (['required', '必修', '系必修', '系定必修', '專業必修', '校共同必修'].includes(label)) return 'required';
  if (['elective', '選修', '系選修', '系定選修', '專業選修'].includes(label)) return 'elective';
  if (['general', '通識', '通識課程', '通識選修'].includes(label)) return 'general';
  return 'other';
}

export function plannerCreditsLabel(credits: number | null): string {
  return credits === null ? MISSING_CREDITS_LABEL : `${formatCredits(credits)} 學分`;
}

export function formatPlannerSemester(academicYear: string, semester: string): string {
  const year = academicYear.trim();
  const term = semester.trim();
  if (!year && !term) return '學期未填';
  if (year && /^[12]$/.test(term)) return `${year} 學年度第 ${term} 學期`;
  return [year, term].filter(Boolean).join(' ');
}

export function timetableCourseKey(name: string, semester: string): string {
  return `${normalize(name)}\0${normalize(semester)}`;
}

function resolveTerm(academicYear?: string, semester?: string): { academicYear: string; semester: string } {
  const year = (academicYear ?? '').trim();
  const term = (semester ?? '').trim();
  const combined = `${year}${year && term ? '-' : ''}${term}`;
  const parsed = parseTronClassSemester(combined) ?? parseTronClassSemester(`${year}${term}`) ??
    parseTronClassSemester(year);
  if (parsed) return parsed;
  return { academicYear: year, semester: term };
}

export function samePlannerSemester(
  left: { academicYear?: string; semester?: string },
  right: { academicYear?: string; semester?: string },
): boolean {
  const a = resolveTerm(left.academicYear, left.semester);
  const b = resolveTerm(right.academicYear, right.semester);
  return a.academicYear === b.academicYear && a.semester === b.semester;
}

export function isCurrentPlannerSemester(
  academicYear: string | undefined,
  semester: string | undefined,
  now: Date,
): boolean {
  const term = resolveTerm(academicYear, semester);
  if (!term.academicYear && !term.semester) return true;
  const current = currentAcademicTerm(now);
  if (term.academicYear && term.academicYear !== current.academicYear) return false;
  if (term.semester && term.semester !== current.semester) return false;
  return true;
}

function hashIdentity(value: string): string {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function broughtInCourseId(name: string, semester: string): string {
  return `${TIMETABLE_PLANNER_ID_PREFIX}${hashIdentity(timetableCourseKey(name, semester))}`;
}

function clipName(name: string): string {
  return name.normalize('NFKC').trim().slice(0, 80);
}

/** 本學期課表課程：同名同學期合併，缺學分保持未填，不把空值當成 0。 */
export function creditPlannerTimetableCourses(
  sources: readonly TimetablePlannerSource[],
  now: Date,
): TimetablePlannerCourse[] {
  const grouped = new Map<string, TimetablePlannerCourse>();
  for (const source of sources) {
    const name = clipName(source.name ?? '');
    if (!name) continue;
    if (!isCurrentPlannerSemester(source.academicYear, source.semester, now)) continue;
    const term = resolveTerm(source.academicYear, source.semester);
    const semester = formatPlannerSemester(term.academicYear, term.semester);
    const key = timetableCourseKey(name, semester);
    const credits = creditValue(source.credits);
    const category = plannerCategoryFromCourseType(source.courseType);
    const existing = grouped.get(key);
    if (!existing) {
      grouped.set(key, {
        name,
        credits,
        semester,
        academicYear: term.academicYear,
        semesterCode: term.semester,
        category,
        source: 'timetable',
      });
      continue;
    }
    if (existing.credits === null) existing.credits = credits;
    else if (credits !== null && existing.credits !== credits) existing.credits = null;
    if (existing.category === 'other' && category !== 'other') existing.category = category;
  }
  return [...grouped.values()];
}

function existingIdentity(course: PlannedCourse): { name: string; broughtIn: boolean } {
  return {
    name: normalize(course.name),
    broughtIn: course.id.startsWith(TIMETABLE_PLANNER_ID_PREFIX),
  };
}

/**
 * 把本學期課表帶入規劃：已選課、不覆寫手動課程、同名同學期去重。
 * 學分未填的課程不帶入，也不會寫成 0 學分。
 */
export function applyTimetableCoursesToPlan(
  plan: CreditPlan,
  courses: readonly TimetablePlannerCourse[],
  options?: { term?: number },
): ApplyTimetableCoursesResult {
  const term = options?.term ?? 1;
  const nextCourses = [...plan.courses];
  const added: PlannedCourse[] = [];
  let skippedDuplicate = 0;
  let skippedManual = 0;
  let skippedMissingCredits = 0;
  let skippedLimit = 0;
  const seenIncoming = new Set<string>();

  for (const course of courses) {
    const name = clipName(course.name);
    if (!name) continue;
    const key = timetableCourseKey(name, course.semester);
    if (seenIncoming.has(key)) {
      skippedDuplicate += 1;
      continue;
    }
    seenIncoming.add(key);
    if (course.credits === null) {
      skippedMissingCredits += 1;
      continue;
    }
    const id = broughtInCourseId(name, course.semester);
    const sameName = nextCourses.filter((entry) => existingIdentity(entry).name === normalize(name));
    const overlapping = sameName.filter((entry) => entry.id === id || entry.term === term);
    if (overlapping.some((entry) => !existingIdentity(entry).broughtIn)) {
      skippedManual += 1;
      continue;
    }
    if (overlapping.length) {
      skippedDuplicate += 1;
      continue;
    }
    if (nextCourses.length >= MAX_PLANNED_COURSES) {
      skippedLimit += 1;
      continue;
    }
    const category = CATEGORY_KEYS.includes(course.category) ? course.category : 'other';
    const planned: PlannedCourse = {
      id,
      name,
      credits: course.credits,
      term,
      category,
      status: 'registered',
    };
    nextCourses.push(planned);
    added.push(planned);
  }

  return {
    next: { ...plan, courses: nextCourses },
    added,
    skippedDuplicate,
    skippedManual,
    skippedMissingCredits,
    skippedLimit,
  };
}
