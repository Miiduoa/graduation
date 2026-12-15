import { beforeEach, describe, expect, it } from 'vitest';
import { cleanCourse, type PersonalImportRecord } from '@campus/shared';
import { readCourseCredit } from '@campus/shared/src/courseCredits';
import {
  PU_TRONCLASS_CURRENT_COURSES,
  PU_TRONCLASS_ONGOING_MY_COURSES,
} from '@campus/shared/src/tronClassCourseClassification.fixture';
import {
  applyTimetableCoursesToPlan,
  creditPlanStorageKey,
  creditPlannerTimetableCourses,
  emptyCreditPlan,
  MISSING_CREDITS_LABEL,
  plannerCreditsLabel,
  type CreditPlan,
} from './creditPlanner';
import {
  CREDIT_PLAN_CHANGED,
  CREDIT_PLAN_UNREADABLE,
  personalTimetablePlannerSources,
  readCreditPlanForWrite,
  replaceCreditPlanFromTimetable,
} from './creditPlannerTimetable';
import type { StoredTimetable } from './timetable/store';
import type { SavedTronClassTimetable } from './tronClassTimetableSnapshot';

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

function snapshotCourse(
  row: (typeof PU_TRONCLASS_ONGOING_MY_COURSES)[number],
  id: number,
): SavedTronClassTimetable['courses'][number] {
  const semester = row.semester;
  const credit = 'credit' in row ? readCourseCredit(row.credit) : null;
  return {
    id,
    name: row.name,
    code: '',
    teachers: [],
    semester: semester ? semester.name : null,
    ...(credit === null ? {} : { credit }),
    status: 'ongoing',
    href: `https://tronclass.pu.edu.tw/course/${id}/content`,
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

  it('does not relabel this semester 國文 using an older same-name import', () => {
    const sources = personalTimetablePlannerSources(
      timetable([cleanCourse({ id: 'manual-chinese', name: '國文', day: 1, start: 1, end: 2 })]),
      [importRow({ id: 'old-chinese', title: '國文', academicYear: '114', semester: '2', credits: 2 })],
      'pu',
    );
    const fromTimetable = sources.find((row) => row.name === '國文' && row.academicYear === '115');
    expect(fromTimetable).toMatchObject({ academicYear: '115', semester: '1', credits: undefined });
    const listed = creditPlannerTimetableCourses(sources, now);
    expect(listed).toEqual([expect.objectContaining({ name: '國文', semester: '115 學年度第 1 學期', credits: null })]);
  });

  it('keeps 體育 on this semester when an older same-name import would otherwise drop it', () => {
    const sources = personalTimetablePlannerSources(
      timetable(
        [cleanCourse({ id: 'pe-now', name: '體育', day: 2, start: 3, end: 4 })],
        { year: '', semester: '' },
      ),
      [importRow({ id: 'old-pe', title: '體育', academicYear: '114', semester: '2', credits: 1 })],
      'pu',
    );
    expect(sources.find((row) => row.name === '體育' && !row.academicYear && !row.semester)).toMatchObject({
      name: '體育', academicYear: '', semester: '', credits: undefined,
    });
    expect(creditPlannerTimetableCourses(sources, now).map((row) => row.name)).toEqual(['體育']);
  });

  it('still copies credits from a same-term import matched by name', () => {
    const sources = personalTimetablePlannerSources(
      timetable([cleanCourse({ id: 'manual-db', name: '資料庫系統', day: 1, start: 1, end: 2 })]),
      [importRow({ id: 'same-term', title: '資料庫系統', academicYear: '115', semester: '1', credits: 3 })],
      'pu',
    );
    expect(creditPlannerTimetableCourses(sources, now)).toEqual([
      expect.objectContaining({ name: '資料庫系統', credits: 3, semester: '115 學年度第 1 學期' }),
    ]);
  });

  it('reads TronClass snapshot current courses totalling 21 credits and skips spaces', () => {
    const sources = personalTimetablePlannerSources(
      null,
      [],
      'pu',
      PU_TRONCLASS_ONGOING_MY_COURSES.map((row, index) => snapshotCourse(row, index + 1)),
      now,
    );
    const courses = creditPlannerTimetableCourses(sources, now);
    expect(courses.map((row) => row.name)).toEqual(PU_TRONCLASS_CURRENT_COURSES.map((row) => row.name));
    expect(courses.map((row) => row.credits)).toEqual([2, 3, 3, 3, 3, 1, 2, 2, 2]);
    expect(courses.reduce((sum, row) => sum + (row.credits ?? 0), 0)).toBe(21);
    const brought = applyTimetableCoursesToPlan(plan(), courses);
    expect(brought.added).toHaveLength(9);
    expect(brought.added.reduce((sum, row) => sum + row.credits, 0)).toBe(21);
  });

  it('parses credit strings such as 3.0 without inventing a weekday', () => {
    const courses = creditPlannerTimetableCourses([
      { name: '統計學(一)', academicYear: '115', semester: '1', credits: '3.0' },
    ], now);
    expect(courses).toEqual([expect.objectContaining({ name: '統計學(一)', credits: 3 })]);
  });

  it('dedupes a TronClass snapshot course against the personal timetable and import by name or code', () => {
    const snapshot = [
      snapshotCourse(PU_TRONCLASS_CURRENT_COURSES[4], 5),
      snapshotCourse(PU_TRONCLASS_CURRENT_COURSES[5], 6),
    ];
    snapshot[0] = { ...snapshot[0], code: 'DB101', name: '資料庫系統實作', credit: 3 };
    snapshot[1] = { ...snapshot[1], code: 'LIFE1', name: '資管生涯講座', credit: 1 };
    const sources = personalTimetablePlannerSources(
      timetable([cleanCourse({ id: 'manual-db', name: '資料庫系統實作', day: 1, start: 1, end: 2 })]),
      [
        importRow({ id: 'db', title: '資料庫系統實作', courseCode: 'DB101', credits: 3 }),
        importRow({ id: 'life', title: '資管生涯講座', courseCode: 'LIFE1', credits: 1 }),
      ],
      'pu',
      snapshot,
      now,
    );
    const courses = creditPlannerTimetableCourses(sources, now);
    expect(courses.filter((row) => row.name === '資料庫系統實作')).toHaveLength(1);
    expect(courses.filter((row) => row.name === '資管生涯講座')).toHaveLength(1);
    expect(courses.reduce((sum, row) => sum + (row.credits ?? 0), 0)).toBe(4);
  });

  it('ignores an import: id that points at a different semester', () => {
    const sources = personalTimetablePlannerSources(
      timetable([cleanCourse({ id: 'import:old-chinese', name: '國文', day: 1, start: 1, end: 2 })]),
      [importRow({ id: 'old-chinese', title: '國文', academicYear: '114', semester: '2', credits: 2 })],
      'pu',
    );
    expect(sources[0]).toMatchObject({ name: '國文', academicYear: '115', semester: '1', credits: undefined });
    expect(creditPlannerTimetableCourses(sources, now)[0]).toMatchObject({
      name: '國文', semester: '115 學年度第 1 學期',
    });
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

describe('credit plan writes from timetable', () => {
  const key = creditPlanStorageKey('u1', 'pu');

  beforeEach(() => {
    window.localStorage.clear();
  });

  it('refuses to treat an unreadable draft as empty and does not overwrite it', () => {
    const damaged = JSON.stringify({
      version: 1,
      recognized: '60',
      target: '128',
      extra: '',
      terms: 4,
      courses: [
        { id: 'ok', name: '英文', credits: 2, category: 'general', term: 1, status: 'registered' },
        { id: 'bad', name: '壞課', credits: 0, category: 'other', term: 1, status: 'registered' },
      ],
      categoryGoals: {
        required: { recognized: '20', target: '64' },
        elective: { recognized: '', target: '' },
        general: { recognized: '', target: '' },
        other: { recognized: '', target: '' },
      },
      milestones: [{ id: 'm1', label: '通過英文門檻', done: false }],
    });
    localStorage.setItem(key, damaged);
    expect(() => readCreditPlanForWrite(localStorage, 'u1', 'pu')).toThrow(CREDIT_PLAN_UNREADABLE);
    expect(localStorage.getItem(key)).toBe(damaged);
    const next = plan({
      courses: [{ id: 't1', name: '資料庫', credits: 3, category: 'other', term: 1, status: 'registered' }],
    });
    expect(() => replaceCreditPlanFromTimetable(localStorage, 'u1', 'pu', emptyCreditPlan(), next))
      .toThrow(CREDIT_PLAN_UNREADABLE);
    expect(localStorage.getItem(key)).toBe(damaged);
  });

  it('writes only when the stored plan still restores to the expected draft', () => {
    const current = plan({
      recognized: '60',
      target: '128',
      categoryGoals: {
        required: { recognized: '20', target: '64' },
        elective: { recognized: '', target: '' },
        general: { recognized: '', target: '' },
        other: { recognized: '', target: '' },
      },
      milestones: [{ id: 'm1', label: '通過英文門檻', done: false }],
    });
    localStorage.setItem(key, JSON.stringify(current));
    const next = { ...current, courses: [
      { id: 't1', name: '資料庫', credits: 3, category: 'other' as const, term: 1, status: 'registered' as const },
    ] };
    expect(replaceCreditPlanFromTimetable(localStorage, 'u1', 'pu', current, next)).toEqual(next);
    expect(JSON.parse(localStorage.getItem(key)!)).toMatchObject({
      recognized: '60',
      target: '128',
      milestones: [{ id: 'm1', label: '通過英文門檻', done: false }],
      courses: [expect.objectContaining({ name: '資料庫' })],
    });
  });

  it('does not overwrite when another tab already changed the stored plan', () => {
    const expected = plan({ recognized: '60' });
    localStorage.setItem(key, JSON.stringify(plan({ recognized: '90' })));
    const next = { ...expected, courses: [
      { id: 't1', name: '資料庫', credits: 3, category: 'other' as const, term: 1, status: 'registered' as const },
    ] };
    expect(() => replaceCreditPlanFromTimetable(localStorage, 'u1', 'pu', expected, next))
      .toThrow(CREDIT_PLAN_CHANGED);
    expect(JSON.parse(localStorage.getItem(key)!)).toEqual(plan({ recognized: '90' }));
  });
});
