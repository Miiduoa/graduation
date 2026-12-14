import { describe, expect, it } from 'vitest';
import {
  buildRealWeekTimetable,
  realCoursesToCalendarRecords,
} from '@campus/shared/src/timetable/realWeekTimetable';
import {
  previewPersonalCalendar,
  serializePersonalCalendar,
} from '@campus/shared/src/timetable/personalCalendarExport';
import type { TronClassCourseSummary } from '@campus/shared/src/tronClassCourseIndex';

const course = (patch: Partial<TronClassCourseSummary>): TronClassCourseSummary => ({
  id: 1,
  name: '資料庫管理',
  code: 'IM301',
  teachers: ['林老師'],
  semester: '115-1',
  status: 'ongoing',
  href: 'https://tronclass.pu.edu.tw/course/1/content',
  ...patch,
});

const courses = [
  course({ schedule: '星期五 09:10–12:00（主顧 312）' }),
  course({
    id: 2,
    name: '統計學',
    code: 'ST210',
    semester: '115-1',
    schedule: '週三 第3-4節 任垣210',
    href: 'https://tronclass.pu.edu.tw/course/2/content',
  }),
  course({
    id: 3,
    name: '服務學習',
    code: 'SL100',
    teachers: [],
    href: 'https://tronclass.pu.edu.tw/course/3/content',
  }),
];

describe('real week timetable', () => {
  it.each([0, 2.5])('retains %s credits for every meeting and unknown-time rows without altering class identities', credit => {
    const input = [course({ credit, schedule: '週二 第3-4節；週四 第7-8節' }), course({ id: 2, credit: 0 })];
    const records = realCoursesToCalendarRecords(input, { schoolId: 'pu' }).records;
    expect(records.map(row => row.credits)).toEqual([credit, credit, 0]);
    expect(records.map(row => row.id)).toEqual(realCoursesToCalendarRecords(input.map(row => ({ ...row, credit: undefined })), { schoolId: 'pu' }).records.map(row => row.id));
    expect(records.every(row => row.kind === 'timetable' && !Object.hasOwn(row, 'grade'))).toBe(true);
  });

  it('builds Monday–Friday rows with time and location, sorted by day', () => {
    const { rows, unscheduled } = buildRealWeekTimetable(courses);
    expect(rows.map((row) => [row.dayOfWeek, row.courseName, row.startTime, row.endTime, row.location])).toEqual([
      [3, '統計學', '10:10', '12:00', '任垣210'],
      [5, '資料庫管理', '09:10', '12:00', '主顧 312'],
    ]);
    expect(unscheduled.map((row) => row.courseName)).toEqual(['服務學習']);
  });

  it('exports the real courses to ICS and lists unreadable ones as skipped', () => {
    const { records, termKey } = realCoursesToCalendarRecords(courses, { schoolId: 'pu' });
    expect(termKey).toBe('115|1');
    // 2026-12-14 is a Monday; one week covers Wed + Fri meetings.
    const preview = previewPersonalCalendar(records, {
      schoolId: 'pu',
      termKey,
      start: '2026-12-14',
      end: '2026-12-20',
    });
    expect(preview.events.map((event) => event.row.title).sort()).toEqual(['統計學', '資料庫管理']);
    expect(preview.skipped.map((row) => row.title)).toEqual(['服務學習']);
    const ics = serializePersonalCalendar(preview, new Date('2026-12-13T00:00:00Z'));
    expect(ics).toContain('SUMMARY:資料庫管理');
    expect(ics).toContain('LOCATION:主顧 312');
    expect(ics).toContain('SUMMARY:統計學');
    expect(ics).toContain('LOCATION:任垣210');
  });

  it('shows all weekend meetings and never changes a clock time to fit the period grid', () => {
    const result = buildRealWeekTimetable([
      course({ schedule: '週六 09:00–10:00 主顧101、13:10–14:00 主顧102；週日 07:00–08:00 操場' }),
    ]);
    expect(result.unscheduled).toEqual([]);
    expect(result.rows.map((row) => [row.dayOfWeek, row.startTime, row.endTime, row.location])).toEqual([
      [6, '09:00', '10:00', '主顧101'], [6, '13:10', '14:00', '主顧102'], [7, '07:00', '08:00', '操場'],
    ]);
  });

  it('exports original off-grid and weekend times to the calendar', () => {
    const { records, termKey } = realCoursesToCalendarRecords([
      course({ schedule: '週六 09:00–10:00 任垣201；週日 07:00–08:00 操場' }),
    ], { schoolId: 'pu' });
    expect(records[0].startPeriod).toBeUndefined();
    const preview = previewPersonalCalendar(records, { schoolId: 'pu', termKey, start: '2026-12-14', end: '2026-12-20' });
    expect(preview.events).toHaveLength(2);
    expect(preview.skipped).toEqual([]);
    const ics = serializePersonalCalendar(preview, new Date('2026-12-13T00:00:00Z'));
    expect(ics).toContain('DTSTART:20261219T010000Z'); // Saturday 09:00 in Taipei.
    expect(ics).toContain('DTSTART:20261219T230000Z'); // Sunday 07:00 in Taipei.
  });

  it('deduplicates identical meetings and keeps different same-period times under stable ids', () => {
    const first = '週一 09:15–09:30 任垣201';
    const second = '週一 09:35–09:50 任垣201';
    const a = realCoursesToCalendarRecords([course({ schedule: `${first}；${second}；${first}` })], { schoolId: 'pu' }).records;
    const b = realCoursesToCalendarRecords([course({ schedule: `${second}；${first}` })], { schoolId: 'pu' }).records;
    expect(a).toHaveLength(2);
    expect(new Set(a.map((row) => row.id)).size).toBe(2);
    expect(a.map((row) => row.id).sort()).toEqual(b.map((row) => row.id).sort());
  });

  it('prefers explicit dates over weekly text and shows only the Taipei current week', () => {
    const source = [course({ schedule: '週五 09:10–12:00 原教室', datedMeetings: [
      { date: '2026-12-16', startTime: '18:00', endTime: '20:50', location: '補課室' },
      { date: '2026-12-23', startTime: '09:10', endTime: '12:00', location: '下週教室' },
    ] })];
    const { rows, unscheduled } = buildRealWeekTimetable(source, 'pu', { now: new Date('2026-12-13T16:00:00Z') });
    expect(unscheduled).toEqual([]);
    expect(rows).toEqual([expect.objectContaining({ date: '2026-12-16', dayOfWeek: 3, startTime: '18:00', endTime: '20:50', location: '補課室' })]);
    const nextWeek = buildRealWeekTimetable(source, 'pu', { now: new Date('2026-12-21T00:00:00+08:00') });
    expect(nextWeek.rows.map((row) => row.date)).toEqual(['2026-12-23']);
  });

  it('exports each dated occurrence once across weeks and never also exports the weekly text', () => {
    const { records, termKey } = realCoursesToCalendarRecords([course({
      schedule: '週五 09:10–12:00 原教室', datedMeetings: [
        { date: '2026-12-16', startTime: '18:00', endTime: '20:50', location: '補課室' },
        { date: '2026-12-23', startTime: '09:10', endTime: '12:00', location: '下週教室' },
      ],
    })], { schoolId: 'pu' });
    expect(records.map((row) => row.date)).toEqual(['2026-12-16', '2026-12-23']);
    expect(new Set(records.map((row) => row.id)).size).toBe(2);
    const preview = previewPersonalCalendar(records, { schoolId: 'pu', termKey, start: '2026-12-14', end: '2026-12-27' });
    expect(preview.events.map((event) => event.originalDate)).toEqual(['2026-12-16', '2026-12-23']);
    expect(preview.events.map((event) => event.startTime)).toEqual(['18:00', '09:10']);
    expect(preview.skipped).toEqual([]);
  });

  it('treats empty dated results as empty and malformed dated results as unscheduled', () => {
    const empty = course({ schedule: '週一 第3-4節', datedMeetings: [] });
    expect(buildRealWeekTimetable([empty])).toEqual({ rows: [], unscheduled: [] });
    expect(realCoursesToCalendarRecords([empty], { schoolId: 'pu' }).records).toEqual([]);
    const invalid = course({ ...empty, datedMeetings: [{ date: '2026-02-30', startTime: '09:10', endTime: '12:00' }] });
    expect(buildRealWeekTimetable([invalid]).rows).toEqual([]);
    expect(buildRealWeekTimetable([invalid]).unscheduled).toHaveLength(1);
    expect(realCoursesToCalendarRecords([invalid], { schoolId: 'pu' }).records[0].dayOfWeek).toBeUndefined();
  });
});
