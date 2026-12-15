import { describe, expect, it } from 'vitest';
import { cleanCourse, type PersonalImportRecord } from '@campus/shared';
import {
  applyTimetableCoursesToPlan,
  creditPlannerTimetableCourses,
  emptyCreditPlan,
  MISSING_CREDITS_LABEL,
  plannerCreditsLabel,
  type CreditPlan,
} from './creditPlanner';
import { personalTimetablePlannerSources } from './creditPlannerTimetable';
import type { StoredTimetable } from './timetable/store';

const now = new Date('2026-12-14T04:00:00Z');

function plan(patch: Partial<CreditPlan> = {}): CreditPlan {
  return { ...emptyCreditPlan(), ...patch };
}

function importRow(patch: Partial<PersonalImportRecord> = {}): PersonalImportRecord {
  return {
    id: 'imp-1',
    kind: 'timetable',
    title: '資料庫系統',
    schoolId: 'pu',
    academicYear: '115',
    semester: '1',
    credits: 3,
    batchId: 'b1',
    importedAt: '2026-12-14T04:00:00Z',
    source: { type: 'paste', line: 1, rawText: '' },
    ...patch,
  };
}

function timetable(courses: StoredTimetable['courses'], meta: Partial<StoredTimetable['meta']> = {}): StoredTimetable {
  return {
    courses,
    meta: { school: '', year: '115', semester: '1', className: '', credits: 0, title: '', ...meta },
    shareWithFriends: true,
    updatedAt: '2026-12-14T00:00:00.000Z',
    schoolId: 'pu',
  };
}

describe('credit planner timetable courses', () => {
  it('keeps missing credits as 學分未填 instead of zero', () => {
    const courses = creditPlannerTimetableCourses([
      { name: '程式設計', academicYear: '115', semester: '1' },
      { name: '資料庫', academicYear: '115', semester: '1', credits: 3 },
    ], now);
    expect(plannerCreditsLabel(courses.find((row) => row.name === '程式設計')!.credits)).toBe(MISSING_CREDITS_LABEL);
    expect(courses.find((row) => row.name === '程式設計')!.credits).toBeNull();
    expect(courses.find((row) => row.name === '資料庫')!.credits).toBe(3);
  });

  it('merges personal timetable meetings with imported credits for the current term', () => {
    const sources = personalTimetablePlannerSources(
      timetable([
        cleanCourse({ id: 'import:imp-1', name: '資料庫系統', day: 1, start: 1, end: 2 }),
        cleanCourse({ id: 'import:imp-1b', name: '資料庫系統', day: 3, start: 1, end: 2 }),
      ]),
      [importRow()],
      'pu',
    );
    const courses = creditPlannerTimetableCourses(sources, now);
    expect(courses).toEqual([expect.objectContaining({ name: '資料庫系統', credits: 3, semester: '115 學年度第 1 學期' })]);
  });

  it('ignores previous-term rows when listing this semester', () => {
    const courses = creditPlannerTimetableCourses([
      { name: '舊課', academicYear: '114', semester: '2', credits: 2 },
      { name: '本學期課', academicYear: '115', semester: '1', credits: 3 },
    ], now);
    expect(courses.map((row) => row.name)).toEqual(['本學期課']);
  });
});

describe('bring timetable courses into a credit plan', () => {
  it('adds registered courses, skips name+term duplicates, and does not overwrite a manual course', () => {
    const current = plan({
      courses: [
        { id: 'manual-1', name: '經濟學', credits: 2, category: 'elective', term: 1, status: 'considering' },
        { id: 'keep', name: '英文', credits: 2, category: 'general', term: 2, status: 'considering' },
      ],
    });
    const result = applyTimetableCoursesToPlan(current, [
      { name: '資料庫系統', credits: 3, semester: '115 學年度第 1 學期', academicYear: '115', semesterCode: '1', category: 'other', source: 'timetable' },
      { name: '資料庫系統', credits: 3, semester: '115 學年度第 1 學期', academicYear: '115', semesterCode: '1', category: 'other', source: 'timetable' },
      { name: '經濟學', credits: 3, semester: '115 學年度第 1 學期', academicYear: '115', semesterCode: '1', category: 'required', source: 'timetable' },
    ]);
    expect(result.added.map((course) => course.name)).toEqual(['資料庫系統']);
    expect(result.added[0]).toMatchObject({ status: 'registered', credits: 3, term: 1 });
    expect(result.skippedDuplicate).toBe(1);
    expect(result.skippedManual).toBe(1);
    expect(result.next.courses.find((course) => course.id === 'manual-1')).toEqual(current.courses[0]);
    expect(result.next.courses.find((course) => course.name === '英文')).toEqual(current.courses[1]);
  });

  it('does not bring in missing credits as 0 and can restore the previous course list', () => {
    const current = plan();
    const listed = creditPlannerTimetableCourses([
      { name: '專題', academicYear: '115', semester: '1' },
      { name: '微積分', academicYear: '115', semester: '1', credits: 4 },
    ], now);
    expect(plannerCreditsLabel(listed.find((row) => row.name === '專題')!.credits)).toBe(MISSING_CREDITS_LABEL);
    const result = applyTimetableCoursesToPlan(current, listed);
    expect(result.added.map((course) => course.name)).toEqual(['微積分']);
    expect(result.skippedMissingCredits).toBe(1);
    expect(result.next.courses.some((course) => course.name === '專題' || course.credits === 0)).toBe(false);
    const restored = { ...result.next, courses: current.courses };
    expect(restored.courses).toEqual([]);
  });
});
