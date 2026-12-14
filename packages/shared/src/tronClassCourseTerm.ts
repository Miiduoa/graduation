import { currentSemesterStartUtc, rocSchoolYear } from './campusAnnouncementQuality';

/**
 * TronClass keeps a course "ongoing" until someone closes it, so the ongoing
 * list keeps placement tests, self-study and teacher-made courses from earlier
 * years. Official courses carry a semester ("1151", "115-1"); teacher-made ones
 * have none and usually start their name with the term ("115(1) …", "112-2 …",
 * "112學年度 …").
 */
export type AcademicTerm = { academicYear: number; semester: 1 | 2 | null };

const SEMESTER_DIGIT: Record<string, 1 | 2> = { 1: 1, 2: 2, 一: 1, 二: 2, 上: 1, 下: 2 };
// 「1151」「115-1」「115(1)」「115 學年度第 1 學期」「114學年度第二學期」
const TERM = /^\s*[【[(]?\s*(\d{3})\s*(?:學年度?)?\s*(?:第\s*)?[-_/.(]?\s*([12一二上下])(?![0-9])/;
// 「112學年度 …」 names a whole academic year.
const YEAR = /^\s*[【[(]?\s*(\d{3})\s*學年/;

function readTerm(value: string | null | undefined, allowYearOnly: boolean): AcademicTerm | null {
  const text = String(value ?? '').normalize('NFKC');
  const term = TERM.exec(text);
  const year = term ? Number(term[1]) : allowYearOnly ? Number(YEAR.exec(text)?.[1]) : NaN;
  if (!Number.isInteger(year) || year < 80 || year > 200) return null;
  return { academicYear: year, semester: term ? SEMESTER_DIGIT[term[2]] ?? null : null };
}

/** The Taiwan academic term in Taipei time: August starts semester 1, February semester 2. */
export function currentAcademicTermTaipei(now = new Date()): { academicYear: number; semester: 1 | 2 } {
  return {
    academicYear: rocSchoolYear(now),
    semester: currentSemesterStartUtc(now).getUTCMonth() === 7 ? 1 : 2,
  };
}

/** A semester value such as "1151" or "115-1"; null when it names no single term. */
export function parseCourseSemester(value: string | null | undefined): AcademicTerm | null {
  const term = readTerm(value, false);
  return term?.semester ? term : null;
}

/** The term a course name starts with, or the academic year it names ("112學年度"). */
export function courseNameTerm(name: string): AcademicTerm | null {
  return readTerm(name, true);
}

/**
 * The course name without the term it starts with: 「115-1 旅遊英語」→「旅遊英語」,
 * 「115(1) 學生學習社群」→「學生學習社群」. A name without a term comes back unchanged.
 */
export function courseNameWithoutTerm(name: string): string {
  const text = String(name ?? '').normalize('NFKC').trim();
  if (!readTerm(text, true)) return text;
  const term = TERM.exec(text);
  const prefix = term ?? YEAR.exec(text);
  if (!prefix) return text;
  const rest = text
    .slice(prefix[0].length)
    .replace(term ? /^\s*學期/ : /^度/, '')
    .replace(/^\s*[)\]】]/, '')
    .replace(/^\s*學期/, '')
    .replace(/^[\s\-_:：・.、]+/, '')
    .trim();
  return rest || text;
}

type TermCourse = { name: string; semester: string | null };

/**
 * Splits TronClass courses into this term's courses and the rest.
 * A semester we cannot read keeps the course current, so no unknown format hides
 * a course. A course with neither a semester nor a term in its name counts as
 * current only when the school gives no readable semester for any course.
 */
export function splitCurrentTermCourses<T extends TermCourse>(
  courses: readonly T[],
  now = new Date(),
): { current: T[]; other: T[] } {
  const today = currentAcademicTermTaipei(now);
  const schoolGivesTerms = courses.some((course) => parseCourseSemester(course.semester) !== null);
  const result = { current: [] as T[], other: [] as T[] };
  for (const course of courses) {
    const semesterText = course.semester?.trim() ?? '';
    const term = semesterText ? parseCourseSemester(semesterText) : courseNameTerm(course.name);
    const inCurrent = term
      ? term.academicYear === today.academicYear &&
        (term.semester === null || term.semester === today.semester)
      : Boolean(semesterText) || !schoolGivesTerms;
    result[inCurrent ? 'current' : 'other'].push(course);
  }
  return result;
}
