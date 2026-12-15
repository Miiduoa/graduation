import { describe, expect, it } from 'vitest';
import type { PersonalImportRecord } from '@campus/shared';
import { importedCourseSchedule, importedTimetableCourses } from '@campus/shared/src/importedCourseSchedule';
import { courseNameWithoutTerm } from '@campus/shared/src/tronClassCourseTerm';

// 2026-12-14 in Taipei is semester 1 of academic year 115.
const now = new Date('2026-12-14T04:00:00Z');
const row = (patch: Partial<PersonalImportRecord> & { title: string }): PersonalImportRecord => ({
  id: `import:${patch.title}:${patch.dayOfWeek ?? 0}`, kind: 'timetable', schoolId: 'pu', academicYear: '115', semester: '1',
  source: { type: 'paste', line: 1, rawText: patch.title }, batchId: 'b1', importedAt: '2026-09-01T00:00:00.000Z',
  ...patch,
});

describe('courseNameWithoutTerm', () => {
  it.each([
    ['115-1 旅遊英語', '旅遊英語'],
    ['115(1) 學生學習社群', '學生學習社群'],
    ['115（1）學生學習社群', '學生學習社群'],
    ['112學年度 程式設計', '程式設計'],
    ['114學年度第二學期 微積分（二）', '微積分(二)'],
    ['1151 資料庫系統', '資料庫系統'],
    ['資料庫系統', '資料庫系統'],
    ['ICDL 國際電腦證照', 'ICDL 國際電腦證照'],
    ['115-1', '115-1'],
  ])('%s → %s', (name, expected) => {
    expect(courseNameWithoutTerm(name)).toBe(expected);
  });
});

describe('importedTimetableCourses', () => {
  it('groups this term\'s meetings by course and ignores other terms', () => {
    const courses = importedTimetableCourses([
      row({ title: '資料庫系統', dayOfWeek: 2, startTime: '08:10', endTime: '10:00', location: '主顧 306' }),
      row({ title: '資料庫系統', dayOfWeek: 4, startTime: '13:10', endTime: '14:00' }),
      row({ title: '體育', dayOfWeek: 7, startTime: '09:10', endTime: '11:00' }),
      row({ title: '舊課', academicYear: '114', semester: '2', dayOfWeek: 1, startTime: '08:10', endTime: '10:00' }),
      row({ title: '別校的課', schoolId: 'tw-ntu', dayOfWeek: 1, startTime: '08:10', endTime: '10:00' }),
      row({ title: '沒時間', dayOfWeek: 1 }),
      row({ title: '成績', kind: 'grades' }),
    ], { schoolId: 'pu', now });
    expect(courses).toEqual([
      { name: '資料庫系統', slots: [
        { dayOfWeek: 2, startTime: '08:10', endTime: '10:00', location: '主顧 306' },
        { dayOfWeek: 4, startTime: '13:10', endTime: '14:00' },
      ] },
      { name: '體育', slots: [{ dayOfWeek: 0, startTime: '09:10', endTime: '11:00' }] },
    ]);
  });

  it('uses no times when only an earlier term was imported', () => {
    expect(importedTimetableCourses([
      row({ title: '資料庫系統', academicYear: '114', semester: '2', dayOfWeek: 2, startTime: '08:10', endTime: '10:00' }),
    ], { schoolId: 'pu', now })).toEqual([]);
  });

  it('uses a hand-typed timetable without a term', () => {
    const courses = importedTimetableCourses([
      row({ id: 'manual:1', title: '資料庫系統', academicYear: '未填', semester: '未填', dayOfWeek: 2, startTime: '08:10', endTime: '10:00' }),
    ], { schoolId: 'pu', now });
    expect(courses.map((course) => course.name)).toEqual(['資料庫系統']);
  });

  it.each(['2026-12-14T04:00:00Z', '2026-12-21T04:00:00Z'])(
    'never turns an explicit one-off date into a weekly slot at %s', (at) => {
      expect(importedTimetableCourses([
        row({ title: '單次補課', date: '2026-12-14', dayOfWeek: 1, startTime: '09:10', endTime: '10:00' }),
      ], { schoolId: 'pu', now: new Date(at) })).toEqual([]);
    },
  );

  it('does not reinterpret an invalid explicit date as a recurring course', () => {
    expect(importedTimetableCourses([
      row({ title: '日期待確認', date: '', dayOfWeek: 1, startTime: '09:10', endTime: '10:00' }),
    ], { schoolId: 'pu', now })).toEqual([]);
  });

  it('keeps source-confirmed weekend meetings but does not infer an unknown school term', () => {
    const courses = importedTimetableCourses([
      row({ title: '週末課程', dayOfWeek: 6, startTime: '09:10', endTime: '10:00' }),
      row({ title: '週末課程', dayOfWeek: 7, startTime: '13:10', endTime: '14:00' }),
      row({ id: 'auto-pu-ecampus-unknown', title: '學期待確認', academicYear: '', semester: '', dayOfWeek: 2, startTime: '08:10', endTime: '10:00' }),
    ], { schoolId: 'pu', now });
    expect(courses.map(course => course.name)).toEqual(['週末課程']);
    expect(importedCourseSchedule({ name: '週末課程' }, courses)).toBe('六 09:10–10:00、日 13:10–14:00');
  });
});

describe('importedCourseSchedule', () => {
  const timetable = importedTimetableCourses([
    row({ title: '資料庫系統', dayOfWeek: 2, startTime: '08:10', endTime: '10:00', location: '主顧 306' }),
    row({ title: '旅遊英語', dayOfWeek: 5, startTime: '10:10', endTime: '12:00' }),
    row({ title: '體育', courseCode: 'PE1', dayOfWeek: 3, startTime: '13:10', endTime: '15:00' }),
    row({ title: '體育', courseCode: 'PE2', dayOfWeek: 4, startTime: '13:10', endTime: '15:00' }),
  ], { schoolId: 'pu', now });

  it('matches by name, then by the name without its term', () => {
    expect(importedCourseSchedule({ name: '資料庫系統', code: '1151X' }, timetable)).toBe('二 08:10–10:00・主顧 306');
    expect(importedCourseSchedule({ name: '115-1 旅遊英語', code: '_uuid' }, timetable)).toBe('五 10:10–12:00');
  });

  it('matches by code when two classes share a name, and gives nothing when it cannot tell', () => {
    expect(importedCourseSchedule({ name: '體育', code: 'PE2' }, timetable)).toBe('四 13:10–15:00');
    expect(importedCourseSchedule({ name: '體育', code: '' }, timetable)).toBe('');
    expect(importedCourseSchedule({ name: '沒有匯入的課', code: '' }, timetable)).toBe('');
    expect(importedCourseSchedule({ name: '資料庫系統' }, [])).toBe('');
  });

  it.each(['體育', '115-1 體育'])(
    'does not match a known different course code through the name %s', (name) => {
      const otherSection = importedTimetableCourses([
        row({ title: '體育', courseCode: 'PE2', dayOfWeek: 7, startTime: '13:10', endTime: '15:00' }),
      ], { schoolId: 'pu', now });
      expect(importedCourseSchedule({ name, code: 'PE1' }, otherSection)).toBe('');
      expect(importedCourseSchedule({ name, code: '' }, otherSection)).toBe('日 13:10–15:00');
    },
  );
});
