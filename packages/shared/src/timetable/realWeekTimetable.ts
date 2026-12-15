import { tronClassCourseScheduleText, type TronClassCourseSummary } from '../tronClassCourseIndex';
import {
  currentAcademicTerm,
  parseTronClassSchedule,
  parseTronClassSemester,
} from '../imports/tronClassTimetable';
import type { PersonalImportRecord } from '../imports/types';
import { decodeTronClassDatedMeetings } from '../tronClassSchedule';
import { classDate } from './classExceptions';
import { isCourseCredit } from '../courseCredits';
import { mapClockToPeriodSlots, type PeriodProfileId } from './schoolPeriods';

/**
 * The student's real school courses as a Monday–Sunday week table and as
 * calendar-export records. TronClass stores meeting times as free text, so
 * rows are read with the same parser as the timetable import; a course whose
 * text cannot be read stays visible as unscheduled instead of being dropped
 * or given an invented time.
 */

export type RealWeekRow = {
  courseId: number;
  courseName: string;
  /** 1 = Monday … 7 = Sunday; null when the school text could not be read. */
  dayOfWeek: number | null;
  /** An explicit date is one occurrence, never a repeating weekday. */
  date?: string;
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  teachers: string[];
  scheduleText: string;
};

export const REAL_WEEK_DAY_LABELS = ['週一', '週二', '週三', '週四', '週五', '週六', '週日'] as const;

function weekRange(now: Date): { start: string; end: string } {
  const today = new Date(`${classDate(now)}T00:00:00.000Z`);
  const start = today.getTime() - ((today.getUTCDay() || 7) - 1) * 86_400_000;
  return { start: new Date(start).toISOString().slice(0, 10), end: new Date(start + 7 * 86_400_000).toISOString().slice(0, 10) };
}

const datedWeekday = (date: string) => new Date(`${date}T00:00:00.000Z`).getUTCDay() || 7;

function exactPeriods(start: string, end: string, profile: PeriodProfileId) {
  const periods = mapClockToPeriodSlots(start, end, profile);
  return periods.start && periods.end && periods.end >= periods.start
    ? { startPeriod: periods.start, endPeriod: periods.end } : {};
}

/** One row per weekly meeting, sorted by weekday then start time. */
export function buildRealWeekTimetable(
  courses: readonly TronClassCourseSummary[],
  profile: PeriodProfileId = 'pu',
  options: { now?: Date } = {},
): { rows: RealWeekRow[]; unscheduled: RealWeekRow[] } {
  const rows: RealWeekRow[] = [];
  const unscheduled: RealWeekRow[] = [];
  const range = weekRange(options.now ?? new Date());
  for (const course of courses) {
    const scheduleText = tronClassCourseScheduleText(course);
    if (course.datedMeetings !== undefined) {
      const dated = decodeTronClassDatedMeetings(course.datedMeetings);
      if (dated) {
        for (const meeting of dated.filter((item) => item.date >= range.start && item.date < range.end)) {
          rows.push({
            courseId: course.id, courseName: course.name, dayOfWeek: datedWeekday(meeting.date), date: meeting.date,
            startTime: meeting.startTime, endTime: meeting.endTime, location: meeting.location ?? null,
            teachers: course.teachers, scheduleText,
          });
        }
        // A successful empty date-range read cannot resurrect weekly free text.
        continue;
      }
      unscheduled.push({ courseId: course.id, courseName: course.name, dayOfWeek: null,
        startTime: null, endTime: null, location: null, teachers: course.teachers, scheduleText });
      continue;
    }
    const meetings = parseTronClassSchedule(scheduleText, profile);
    if (!meetings.length) {
      unscheduled.push({
        courseId: course.id,
        courseName: course.name,
        dayOfWeek: null,
        startTime: null,
        endTime: null,
        location: null,
        teachers: course.teachers,
        scheduleText,
      });
      continue;
    }
    for (const meeting of meetings) {
      rows.push({
        courseId: course.id,
        courseName: course.name,
        dayOfWeek: meeting.dayOfWeek,
        startTime: meeting.startTime,
        endTime: meeting.endTime,
        location: meeting.location ?? null,
        teachers: course.teachers,
        scheduleText,
      });
    }
  }
  rows.sort(
    (a, b) =>
      (a.dayOfWeek ?? 9) - (b.dayOfWeek ?? 9) ||
      (a.startTime ?? '').localeCompare(b.startTime ?? '') ||
      a.courseName.localeCompare(b.courseName, 'zh-TW'),
  );
  return { rows, unscheduled };
}

/**
 * Real courses as personal-calendar records, so the ICS export covers the
 * school timetable itself — not only manually imported rows. The term comes
 * from each course's own semester text; when the school did not provide one,
 * the current academic term is used so the export range still resolves.
 * Unreadable meetings keep a record without a weekday, which the export
 * preview lists as skipped instead of silently omitting the course.
 */
export function realCoursesToCalendarRecords(
  courses: readonly TronClassCourseSummary[],
  options: { schoolId: string; fetchedAt?: string; profile?: PeriodProfileId; now?: Date },
): { records: PersonalImportRecord[]; termKey: string } {
  const profile = options.profile ?? 'pu';
  const fallback = currentAcademicTerm(options.now ?? new Date());
  const records: PersonalImportRecord[] = [];
  const termCounts = new Map<string, number>();
  for (const course of courses) {
    const term = parseTronClassSemester(course.semester) ?? fallback;
    const termKey = `${term.academicYear}|${term.semester}`;
    termCounts.set(termKey, (termCounts.get(termKey) ?? 0) + 1);
    const scheduleText = tronClassCourseScheduleText(course);
    const dated = course.datedMeetings === undefined ? undefined : decodeTronClassDatedMeetings(course.datedMeetings);
    const meetings: Array<{
      date?: string; dayOfWeek: number; startTime: string; endTime: string;
      startPeriod?: number; endPeriod?: number; location?: string;
    }> = dated === undefined ? parseTronClassSchedule(scheduleText, profile) :
      (dated ?? []).map((meeting) => ({ ...meeting, dayOfWeek: datedWeekday(meeting.date),
        ...exactPeriods(meeting.startTime, meeting.endTime, profile) }));
    const base = {
      kind: 'timetable' as const,
      title: course.name.trim(),
      schoolId: options.schoolId,
      academicYear: term.academicYear,
      semester: term.semester,
      ...(course.code ? { courseCode: course.code } : {}),
      ...(isCourseCredit(course.credit) ? { credits: course.credit } : {}),
      ...(course.teachers.length ? { teacher: course.teachers.join('、') } : {}),
      source: { type: 'file' as const, name: 'TronClass', line: 1, rawText: scheduleText },
      batchId: 'tronclass',
      importedAt: options.fetchedAt ?? '',
    };
    if (dated?.length === 0) continue;
    if (!meetings.length) {
      records.push({ ...base, id: `tronclass-${course.id}-unscheduled` });
      continue;
    }
    for (const meeting of meetings) {
      // A stable clock key survives reordered upstream meetings and does not
      // collide when two distinct clock ranges overlap the same school period.
      let locationKey = 2166136261;
      for (const character of meeting.location ?? '') {
        locationKey = Math.imul(locationKey ^ character.charCodeAt(0), 16777619);
      }
      records.push({
        ...base,
        id: `tronclass-${course.id}-${meeting.date ?? meeting.dayOfWeek}-${meeting.startTime.replace(':', '')}-${meeting.endTime.replace(':', '')}-${(locationKey >>> 0).toString(36)}`,
        ...(meeting.date ? { date: meeting.date } : {}),
        dayOfWeek: meeting.dayOfWeek,
        ...(meeting.startPeriod !== undefined ? { startPeriod: meeting.startPeriod, endPeriod: meeting.endPeriod } : {}),
        startTime: meeting.startTime,
        endTime: meeting.endTime,
        ...(meeting.location ? { location: meeting.location } : {}),
      });
    }
  }
  const termKey =
    [...termCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ??
    `${fallback.academicYear}|${fallback.semester}`;
  return { records, termKey };
}
