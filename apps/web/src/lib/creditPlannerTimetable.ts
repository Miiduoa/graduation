import type { PersonalImportRecord } from '@campus/shared';
import {
  samePlannerSemester,
  type TimetablePlannerSource,
} from '@campus/shared/src/creditPlannerTimetable';
import { readCourseCredit } from '@campus/shared/src/courseCredits';
import { parseTronClassSemester } from '@campus/shared/src/imports/tronClassTimetable';
import {
  classifyTronClassCourse,
  tronClassCourseScopeInputFromUnknown,
} from '@campus/shared/src/tronClassCourseScope';
import { creditPlanStorageKey, emptyCreditPlan, restoreCreditPlan, type CreditPlan } from './creditPlanner';
import type { StoredTimetable } from './timetable/store';
import type { SavedTronClassTimetable } from './tronClassTimetableSnapshot';

export * from '@campus/shared/src/creditPlannerTimetable';

export const CREDIT_PLAN_UNREADABLE =
  '原規劃無法驗證，請先回到學分規劃備份或修復，沒有清空資料。';
export const CREDIT_PLAN_CHANGED =
  '其他分頁已更新規劃，或本機資料無法讀取。請重新讀取後再帶入，不會覆蓋較新的內容。';

function importIdOf(courseId: string): string {
  return courseId.startsWith('import:') ? courseId.slice('import:'.length) : '';
}

function namesMatch(left: string, right: string): boolean {
  return left.normalize('NFKC').trim() === right.normalize('NFKC').trim();
}

function normalizedCode(value: string | undefined): string {
  return (value ?? '').normalize('NFKC').trim().replace(/\s+/g, ' ');
}

function samePlannerCourse(
  left: { name: string; courseCode?: string },
  right: { name: string; courseCode?: string },
): boolean {
  const leftCode = normalizedCode(left.courseCode);
  const rightCode = normalizedCode(right.courseCode);
  if (leftCode && rightCode) return leftCode === rightCode;
  return namesMatch(left.name, right.name);
}

function timetableTerm(timetable: StoredTimetable) {
  return { academicYear: timetable.meta.year, semester: timetable.meta.semester };
}

function matchingImport(
  course: StoredTimetable['courses'][number],
  rows: readonly PersonalImportRecord[],
  byId: Map<string, PersonalImportRecord>,
  term: { academicYear: string; semester: string },
): PersonalImportRecord | undefined {
  const linked = byId.get(importIdOf(course.id));
  if (linked && samePlannerSemester(term, linked)) return linked;
  return rows.find((row) => namesMatch(row.title, course.name) && samePlannerSemester(term, row));
}

/** 個人課表、kind=timetable 匯入列與已儲存的 TronClass 本學期修課。 */
export function personalTimetablePlannerSources(
  timetable: StoredTimetable | null,
  imports: readonly PersonalImportRecord[],
  schoolId: string,
  tronclass?: Pick<SavedTronClassTimetable, 'courses'> | SavedTronClassTimetable['courses'] | null,
  now = new Date(),
): TimetablePlannerSource[] {
  const sources: TimetablePlannerSource[] = [];
  const rows = imports.filter((row) => row.kind === 'timetable' && row.schoolId === schoolId);
  const byId = new Map(rows.map((row) => [row.id, row]));
  if (timetable) {
    const term = timetableTerm(timetable);
    for (const course of timetable.courses) {
      const imported = matchingImport(course, rows, byId, term);
      const sameTerm = Boolean(imported && samePlannerSemester(term, imported));
      sources.push({
        name: course.name,
        academicYear: sameTerm && imported ? imported.academicYear || timetable.meta.year : timetable.meta.year,
        semester: sameTerm && imported ? imported.semester || timetable.meta.semester : timetable.meta.semester,
        credits: sameTerm && imported ? imported.credits : undefined,
        ...(sameTerm && imported?.courseCode ? { courseCode: imported.courseCode } : {}),
      });
    }
  }
  for (const row of rows) {
    sources.push({
      name: row.title,
      academicYear: row.academicYear,
      semester: row.semester,
      credits: row.credits,
      ...(row.courseCode ? { courseCode: row.courseCode } : {}),
    });
  }
  const snapshotCourses = Array.isArray(tronclass) ? tronclass : tronclass?.courses ?? [];
  for (const course of snapshotCourses) {
    const input = tronClassCourseScopeInputFromUnknown(course);
    if (classifyTronClassCourse(input, now) !== 'current' || readCourseCredit(input.credit) === null) continue;
    const term = parseTronClassSemester(course.semester);
    const source: TimetablePlannerSource = {
      name: course.name,
      academicYear: term?.academicYear,
      semester: term?.semester,
      credits: course.credit,
      ...(course.code ? { courseCode: course.code } : {}),
    };
    if (sources.some((existing) => samePlannerCourse(existing, source))) continue;
    sources.push(source);
  }
  return sources;
}

type PlanStorage = Pick<Storage, 'getItem' | 'setItem'>;

/** 無法還原的本機草稿不是空白規劃，不得用空規劃覆寫。 */
export function readCreditPlanForWrite(storage: PlanStorage, userId: string | null, schoolId: string): CreditPlan {
  const raw = storage.getItem(creditPlanStorageKey(userId, schoolId));
  if (raw === null) return emptyCreditPlan();
  const plan = restoreCreditPlan(raw);
  if (!plan) throw new Error(CREDIT_PLAN_UNREADABLE);
  return plan;
}

/** 寫入前再確認現有草稿仍可還原，行為對齊 replaceLocalScenarioPlan。 */
export function replaceCreditPlanFromTimetable(
  storage: PlanStorage,
  userId: string | null,
  schoolId: string,
  expected: CreditPlan,
  next: CreditPlan,
): CreditPlan {
  const validNext = restoreCreditPlan(JSON.stringify(next));
  if (!restoreCreditPlan(JSON.stringify(expected)) || !validNext) {
    throw new Error('規劃格式無效，原規劃不變。');
  }
  const current = readCreditPlanForWrite(storage, userId, schoolId);
  if (JSON.stringify(current) !== JSON.stringify(expected)) {
    throw new Error(CREDIT_PLAN_CHANGED);
  }
  storage.setItem(creditPlanStorageKey(userId, schoolId), JSON.stringify(validNext));
  return validNext;
}
