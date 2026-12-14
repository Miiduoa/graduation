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
});
