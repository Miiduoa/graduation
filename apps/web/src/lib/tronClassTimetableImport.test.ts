import { describe, expect, it } from 'vitest';
import { planPersonalImport } from '@campus/shared';
import {
  currentAcademicTerm,
  normalizeTronClassScheduleText,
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
      { dayOfWeek: 5, startPeriod: 2, endPeriod: 4, startTime: '09:10', endTime: '12:00', location: '資訊館302', approximate: false },
    ]);
  });

  it('reads period notation and bracketed rooms', () => {
    expect(parseTronClassSchedule('週三 第3-4節 任垣210')).toEqual([
      { dayOfWeek: 3, startPeriod: 3, endPeriod: 4, startTime: '10:10', endTime: '12:00', location: '任垣210', approximate: false },
    ]);
    expect(parseTronClassSchedule('星期五 09:10–12:00（主顧 312）')[0]).toMatchObject({
      location: '主顧 312',
    });
  });

  it('reads several meetings in one string', () => {
    expect(parseTronClassSchedule('星期二 3-4、星期四 5 主顧205')).toEqual([
      { dayOfWeek: 2, startPeriod: 3, endPeriod: 4, startTime: '10:10', endTime: '12:00', approximate: false },
      { dayOfWeek: 4, startPeriod: 5, endPeriod: 5, startTime: '13:10', endTime: '14:00', location: '主顧205', approximate: false },
    ]);
  });

  it('keeps exact clock times that miss the period grid without inventing periods', () => {
    expect(parseTronClassSchedule('週一 09:00–10:00')).toEqual([
      { dayOfWeek: 1, startTime: '09:00', endTime: '10:00', approximate: true },
    ]);
  });

  it('keeps early, evening and weekend meetings with their original clock times', () => {
    expect(parseTronClassSchedule('週六 07:00–08:00 田徑場；週日 22:00–23:00 線上')).toEqual([
      { dayOfWeek: 6, startTime: '07:00', endTime: '08:00', location: '田徑場', approximate: true },
      { dayOfWeek: 7, startTime: '22:00', endTime: '23:00', location: '線上', approximate: true },
    ]);
  });

  it('reads every meeting on the same weekday and does not duplicate repeated source rows', () => {
    expect(parseTronClassSchedule('週三 09:10–10:00 A101、13:10–14:00 A102；週三 09:10–10:00 A101')).toEqual([
      { dayOfWeek: 3, startPeriod: 2, endPeriod: 2, startTime: '09:10', endTime: '10:00', location: 'A101', approximate: false },
      { dayOfWeek: 3, startPeriod: 5, endPeriod: 5, startTime: '13:10', endTime: '14:00', location: 'A102', approximate: false },
    ]);
  });

  it('reads contiguous or separate period lists and uses the selected school period labels', () => {
    expect(parseTronClassSchedule('星期二 第2、3、5節 任垣210').map(({ startPeriod, endPeriod, startTime, endTime }) => ({ startPeriod, endPeriod, startTime, endTime }))).toEqual([
      { startPeriod: 2, endPeriod: 3, startTime: '09:10', endTime: '11:00' },
      { startPeriod: 5, endPeriod: 5, startTime: '13:10', endTime: '14:00' },
    ]);
    expect(parseTronClassSchedule('週一 第A-B節', 'ncku')).toEqual([
      { dayOfWeek: 1, startPeriod: 12, endPeriod: 13, startTime: '18:20', endTime: '20:05', approximate: false },
    ]);
    expect(parseTronClassSchedule('週三 3-4 A101；第7節 A102').map(({ startPeriod, endPeriod, location }) => [startPeriod, endPeriod, location])).toEqual([
      [3, 4, 'A101'], [7, 7, 'A102'],
    ]);
  });

  it('does not turn invalid or incomplete clock times into a class', () => {
    for (const text of ['週一 25:10–26:00', '週一 09:80–10:90', '週一 12:00–09:00', '週一 09:10', '週一 第14節']) {
      expect(parseTronClassSchedule(text), text).toEqual([]);
    }
  });

  it('supports full weekday names and Taiwan parenthesized weekdays', () => {
    expect(parseTronClassSchedule('Saturday 09:10–10:00；（日） 第3-4節').map(({ dayOfWeek, startTime }) => [dayOfWeek, startTime])).toEqual([[6, '09:10'], [7, '10:10']]);
  });

  it('skips text without a day and time', () => {
    expect(parseTronClassSchedule('每週三下午')).toEqual([]);
    expect(parseTronClassSchedule('')).toEqual([]);
    expect(parseTronClassSchedule(undefined)).toEqual([]);
  });
});

describe('normalizeTronClassScheduleText', () => {
  it('preserves existing strings and joins string arrays without dropping any row', () => {
    expect(normalizeTronClassScheduleText(['每週三下午', '教室另行公告'])).toBe('每週三下午、教室另行公告');
  });

  it('normalizes explicit structured meetings before parsing', () => {
    const value = [
      { day_of_week: 3, start_time: '09:10', end_time: '12:00', classroom: { name: '資訊館302' } },
      { weekday: 'Saturday', startPeriod: 3, endPeriod: 4, room: '任垣210' },
    ];
    expect(normalizeTronClassScheduleText(value)).toBe('週三 09:10–12:00 資訊館302、週六 第3–4節 任垣210');
    expect(parseTronClassSchedule(value).map(({ dayOfWeek, startTime, endTime, location }) => [dayOfWeek, startTime, endTime, location])).toEqual([
      [3, '09:10', '12:00', '資訊館302'], [6, '10:10', '12:00', '任垣210'],
    ]);
    expect(parseTronClassSchedule({ day: 3, start_time: '09:10:00', end_time: '12:00:00' })[0]).toMatchObject({
      startTime: '09:10', endTime: '12:00', startPeriod: 2, endPeriod: 4,
    });
  });

  it('keeps schedule text inside a container and never guesses a day from dates or missing fields', () => {
    expect(normalizeTronClassScheduleText({ meetings: [{ schedule_text: '週三 第3-4節' }] })).toBe('週三 第3-4節');
    expect(normalizeTronClassScheduleText({ date: '2026-12-14', start_time: '09:10', end_time: '10:00' })).toBe('');
    expect(parseTronClassSchedule({ day: 3, start_time: '09:10' })).toEqual([]);
    expect(normalizeTronClassScheduleText({ unknown: '週三 第3-4節' })).toBe('');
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

  it('carries explicit zero and fractional credits into drafts without turning unknown weights into zero', () => {
    const drafts = tronClassTimetableDrafts([
      course({ credit: 2.5, schedule: '週二 第3-4節；週四 第7-8節' }),
      course({ id: 2, credit: 0 }), course({ id: 3 }),
    ], options);
    expect(drafts.map(draft => draft.row.credits)).toEqual([2.5, 2.5, 0, undefined]);
    expect(drafts[3].row).not.toHaveProperty('credits');
  });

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

  it('includes weekends and keeps a known clock time even when it cannot be drawn on a period grid', () => {
    const drafts = tronClassTimetableDrafts([course({ schedule: '週六 07:00–08:00 操場；週日 第3-4節' })], options);
    expect(drafts.map((draft) => draft.row.dayOfWeek)).toEqual([6, 7]);
    expect(drafts[0].row).toMatchObject({ startTime: '07:00', endTime: '08:00' });
    expect(drafts[0].row.startPeriod).toBeUndefined();
    expect(drafts[1].row).toMatchObject({ startPeriod: 3, endPeriod: 4 });
    expect(tronClassTimetableDrafts([course({ schedule: '週六 07:00–08:00 操場；週日 第3-4節' })], options).map((draft) => draft.row.id)).toEqual(drafts.map((draft) => draft.row.id));
    const plan = planPersonalImport([], [drafts[1].row], { batchId: 'weekend', importedAt: new Date().toISOString(), periodProfile: 'pu' });
    expect(plan.issues.filter((issue) => issue.severity === 'error')).toEqual([]);
    expect(plan.added[0].dayOfWeek).toBe(7);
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
