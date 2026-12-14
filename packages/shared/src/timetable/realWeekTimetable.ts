import type { TronClassCourseSummary } from '../tronClassCourseIndex';
import {
  currentAcademicTerm,
  parseTronClassSchedule,
  parseTronClassSemester,
} from '../imports/tronClassTimetable';
import type { PersonalImportRecord } from '../imports/types';
import { periodSlots, type PeriodProfileId } from './schoolPeriods';

/**
 * The student's real school courses as a Monday–Friday week table and as
 * calendar-export records. TronClass stores meeting times as free text, so
 * rows are read with the same parser as the timetable import; a course whose
 * text cannot be read stays visible as unscheduled instead of being dropped
 * or given an invented time.
 */

export type RealWeekRow = {
  courseId: number;
  courseName: string;
  /** 1 = Monday … 5 = Friday; null when the school text could not be read. */
  dayOfWeek: number | null;
  startTime: string | null;
  endTime: string | null;
  location: string | null;
  teachers: string[];
  scheduleText: string;
};

export const REAL_WEEK_DAY_LABELS = ['週一', '週二', '週三', '週四', '週五'] as const;

function scheduleTextOf(course: TronClassCourseSummary): string {
  return (course.scheduleText || course.schedule || '').trim();
}

/** One row per weekly meeting, sorted by weekday then start time. */
export function buildRealWeekTimetable(
  courses: readonly TronClassCourseSummary[],
  profile: PeriodProfileId = 'pu',
): { rows: RealWeekRow[]; unscheduled: RealWeekRow[] } {
  const slots = periodSlots(profile);
  const rows: RealWeekRow[] = [];
  const unscheduled: RealWeekRow[] = [];
  for (const course of courses) {
    const scheduleText = scheduleTextOf(course);
    const meetings = parseTronClassSchedule(scheduleText, profile).filter(
      (meeting) => meeting.dayOfWeek >= 1 && meeting.dayOfWeek <= 5,
    );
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
        startTime: slots[meeting.startPeriod - 1]?.start ?? null,
        endTime: slots[meeting.endPeriod - 1]?.end ?? null,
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
  const slots = periodSlots(profile);
  const fallback = currentAcademicTerm(options.now ?? new Date());
  const records: PersonalImportRecord[] = [];
  const termCounts = new Map<string, number>();
  for (const course of courses) {
    const term = parseTronClassSemester(course.semester) ?? fallback;
    const termKey = `${term.academicYear}|${term.semester}`;
    termCounts.set(termKey, (termCounts.get(termKey) ?? 0) + 1);
    const scheduleText = scheduleTextOf(course);
    const meetings = parseTronClassSchedule(scheduleText, profile).filter(
      (meeting) => meeting.dayOfWeek >= 1 && meeting.dayOfWeek <= 7,
    );
    const base = {
      kind: 'timetable' as const,
      title: course.name.trim(),
      schoolId: options.schoolId,
      academicYear: term.academicYear,
      semester: term.semester,
      ...(course.code ? { courseCode: course.code } : {}),
      ...(course.teachers.length ? { teacher: course.teachers.join('、') } : {}),
      source: { type: 'file' as const, name: 'TronClass', line: 1, rawText: scheduleText },
      batchId: 'tronclass',
      importedAt: options.fetchedAt ?? '',
    };
    if (!meetings.length) {
      records.push({ ...base, id: `tronclass-${course.id}-unscheduled` });
      continue;
    }
    for (const meeting of meetings) {
      records.push({
        ...base,
        id: `tronclass-${course.id}-${meeting.dayOfWeek}-${meeting.startPeriod}`,
        dayOfWeek: meeting.dayOfWeek,
        startPeriod: meeting.startPeriod,
        endPeriod: meeting.endPeriod,
        startTime: slots[meeting.startPeriod - 1]?.start,
        endTime: slots[meeting.endPeriod - 1]?.end,
        ...(meeting.location ? { location: meeting.location } : {}),
      });
    }
  }
  const termKey =
    [...termCounts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ??
    `${fallback.academicYear}|${fallback.semester}`;
  return { records, termKey };
}
