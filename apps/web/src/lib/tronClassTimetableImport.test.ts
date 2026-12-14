import { describe, expect, it } from 'vitest';
import { planPersonalImport } from '@campus/shared';
import {
  currentAcademicTerm,
  parseTronClassSchedule,
  parseTronClassSemester,
  tronClassTimetableDrafts,
} from '@campus/shared/src/imports/tronClassTimetable';
import type { TronClassCourseSummary } from '@campus/shared/src/tronClassCourseIndex';

const course = (patch: Partial<TronClassCourseSummary>): TronClassCourseSummary => ({
  id: 1,
  name: '資料庫管理',
  code: 'CS301',
  teachers: ['王老師'],
  semester: '115-1',
  status: 'ongoing',
  href: 'https://tronclass.pu.edu.tw/course/1/content',
  courseRole: 'student',
  studentAuthorized: true,
  ...patch,
});

describe('parseTronClassSchedule', () => {
  it('maps exact clock times to school periods and keeps the room', () => {
    expect(parseTronClassSchedule('星期五 09:10-12:00 資訊館302')).toEqual([
      { dayOfWeek: 5, startPeriod: 2, endPeriod: 4, location: '資訊館302', approximate: false },
    ]);
  });

  it('reads period notation and bracketed rooms', () => {
    expect(parseTronClassSchedule('週三 第3-4節 任垣210')).toEqual([
      { dayOfWeek: 3, startPeriod: 3, endPeriod: 4, location: '任垣210', approximate: false },
    ]);
    expect(parseTronClassSchedule('星期五 09:10–12:00（主顧 312）')[0]).toMatchObject({
      location: '主顧 312',
    });
  });

  it('reads several meetings in one string', () => {
    expect(parseTronClassSchedule('星期二 3-4、星期四 5 主顧205')).toEqual([
      { dayOfWeek: 2, startPeriod: 3, endPeriod: 4, approximate: false },
      { dayOfWeek: 4, startPeriod: 5, endPeriod: 5, location: '主顧205', approximate: false },
    ]);
  });

  it('rounds clock times that miss the period grid and flags them', () => {
    expect(parseTronClassSchedule('週一 09:00–10:00')).toEqual([
      { dayOfWeek: 1, startPeriod: 2, endPeriod: 2, approximate: true },
    ]);
  });

  it('skips text without a day and time', () => {
    expect(parseTronClassSchedule('每週三下午')).toEqual([]);
    expect(parseTronClassSchedule('')).toEqual([]);
    expect(parseTronClassSchedule(undefined)).toEqual([]);
  });
});

describe('parseTronClassSemester', () => {
  it.each([
    ['115-1', { academicYear: '115', semester: '1' }],
    ['1152', { academicYear: '115', semester: '2' }],
    ['115學年度第1學期', { academicYear: '115', semester: '1' }],
    ['115 下', { academicYear: '115', semester: '2' }],
  ])('%s', (value, expected) => expect(parseTronClassSemester(value)).toEqual(expected));

  it('returns null for unknown text', () => expect(parseTronClassSemester('暑修')).toBeNull());
});

describe('currentAcademicTerm', () => {
  it('follows the Taiwan school year', () => {
    expect(currentAcademicTerm(new Date(2026, 11, 12))).toEqual({ academicYear: '115', semester: '1' });
    expect(currentAcademicTerm(new Date(2027, 0, 10))).toEqual({ academicYear: '115', semester: '1' });
    expect(currentAcademicTerm(new Date(2027, 2, 1))).toEqual({ academicYear: '115', semester: '2' });
  });
});

describe('tronClassTimetableDrafts', () => {
  const options = { schoolId: 'pu', academicYear: '115', semester: '1' };

  it('creates valid personal import rows that save without issues', () => {
    const drafts = tronClassTimetableDrafts(
      [
        course({ scheduleText: '星期五 09:10-12:00 資訊館302' }),
        course({ id: 2, name: '統計學', code: 'ST210', schedule: '週三 第3-4節 任垣210' }),
      ],
      options,
    );
    expect(drafts.map((draft) => draft.needsReview)).toEqual([false, false]);
    expect(drafts[0].row).toMatchObject({
      kind: 'timetable',
      title: '資料庫管理',
      courseCode: 'CS301',
      teacher: '王老師',
      dayOfWeek: 5,
      startPeriod: 2,
      endPeriod: 4,
      startTime: '09:10',
      endTime: '12:00',
      location: '資訊館302',
    });
    const plan = planPersonalImport([], drafts.map((draft) => draft.row), {
      batchId: 'b1',
      importedAt: new Date().toISOString(),
      periodProfile: 'pu',
    });
    expect(plan.issues.filter((issue) => issue.severity === 'error')).toEqual([]);
    expect(plan.added).toHaveLength(2);
  });

  it('keeps a course without a readable time for the student to fill in', () => {
    const [draft] = tronClassTimetableDrafts([course({ schedule: '另行公告' })], options);
    expect(draft.needsReview).toBe(true);
    expect(draft.row.dayOfWeek).toBeUndefined();
    expect(draft.scheduleText).toBe('另行公告');
  });

  it('leaves out courses the student teaches or assists', () => {
    expect(tronClassTimetableDrafts([course({ courseRole: 'teacher', studentAuthorized: false })], options)).toEqual([]);
  });

  it('does not import a course with a missing or unknown role as a student course', () => {
    const missing = { ...course({ scheduleText: '星期五 09:10-12:00 資訊館302' }) };
    delete missing.courseRole;
    delete missing.studentAuthorized;
    expect(tronClassTimetableDrafts([missing], options)).toEqual([]);
    expect(tronClassTimetableDrafts([course({ courseRole: 'unknown', studentAuthorized: false })], options)).toEqual([]);
  });

  it('still imports a course that is explicitly a student course', () => {
    const drafts = tronClassTimetableDrafts(
      [course({ courseRole: 'student', studentAuthorized: true, scheduleText: '星期五 09:10-12:00 資訊館302' })],
      options,
    );
    expect(drafts).toHaveLength(1);
    expect(drafts[0].row.title).toBe('資料庫管理');
  });

  it('imports a listed student with a complete instructor list and no explicit role', () => {
    const drafts = tronClassTimetableDrafts(
      [course({ courseRole: 'student', studentAuthorized: true, scheduleText: '星期五 09:10-12:00 資訊館302' })],
      options,
    );
    expect(drafts).toHaveLength(1);
  });

  it('does not import when the instructor list is missing', () => {
    const missingList = course({ courseRole: 'student', scheduleText: '星期五 09:10-12:00 資訊館302' });
    delete missingList.studentAuthorized;
    expect(tronClassTimetableDrafts([missingList], options)).toEqual([]);
  });

  it('does not import when the bound user is on the instructor list', () => {
    expect(tronClassTimetableDrafts(
      [course({ courseRole: 'teacher', studentAuthorized: false, scheduleText: '星期五 09:10-12:00 資訊館302' })],
      options,
    )).toEqual([]);
  });

  it.each(['teacher', 'unknown'] as const)(
    'does not import leftover homework grant on a %s display role', courseRole => {
      expect(tronClassTimetableDrafts(
        [course({ courseRole, studentAuthorized: true, scheduleText: '星期五 09:10-12:00 資訊館302' })],
        options,
      )).toEqual([]);
    },
  );
});
