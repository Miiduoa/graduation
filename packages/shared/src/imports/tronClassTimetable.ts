import { tronClassCourseScheduleText, type TronClassCourseSummary } from '../tronClassCourseIndex';
import { authorizedTronClassStudentCourse } from '../tronClassCourseRole';
import { periodSlots, type PeriodProfileId } from '../timetable/schoolPeriods';
import type { PersonalImportRow } from './types';

/**
 * Turns a TronClass course list into timetable import drafts. TronClass stores
 * the meeting time as free text (`classroom_schedule`), so every row records
 * whether it was read exactly or still needs the student's confirmation.
 */

export type TronClassMeeting = {
  dayOfWeek: number;
  startPeriod: number;
  endPeriod: number;
  location?: string;
  /** Clock times did not line up with the school's periods exactly. */
  approximate: boolean;
};

export type TronClassTimetableDraft = {
  row: PersonalImportRow;
  courseId: number;
  /** Original TronClass schedule text for this course, empty when none. */
  scheduleText: string;
  /** Day or periods are missing, or the clock time was rounded to periods. */
  needsReview: boolean;
};

const DAY: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7,
  1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7,
  mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7,
};
const DAY_TOKEN = /(?:星期|週|周|禮拜|礼拜)\s*([一二三四五六日天1-7])|\b(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?/gi;
const CLOCK = /(\d{1,2})[:：](\d{2})\s*[-–—~～至到]\s*(\d{1,2})[:：](\d{2})/;
const PERIODS = /第?\s*(\d{1,2})\s*(?:節)?\s*(?:[-–—~～至到]\s*第?\s*(\d{1,2}))?\s*節/;
const BARE_PERIODS = /^\s*(\d{1,2})(?:\s*[-–—~～至到]\s*(\d{1,2}))?(?=\s|$|[,，、(（])/;

const minutes = (value: string) => {
  const [h, m] = value.split(':').map(Number);
  return h * 60 + m;
};
const pad = (h: string, m: string) => `${h.padStart(2, '0')}:${m}`;

function periodsForClock(start: string, end: string, profile: PeriodProfileId) {
  const slots = periodSlots(profile);
  const from = minutes(start);
  const to = minutes(end);
  if (!(to > from)) return null;
  const exactStart = slots.findIndex((slot) => slot.start === start);
  const exactEnd = slots.findIndex((slot) => slot.end === end);
  // Round outward to the periods the meeting overlaps.
  const first = slots.findIndex((slot) => minutes(slot.end) > from);
  let last = -1;
  slots.forEach((slot, index) => {
    if (minutes(slot.start) < to) last = index;
  });
  if (first < 0 || last < first) return null;
  return {
    startPeriod: first + 1,
    endPeriod: last + 1,
    approximate: exactStart !== first || exactEnd !== last,
  };
}

function cleanLocation(value: string): string | undefined {
  const location = value
    .replace(/[()（）[\]【】]/g, ' ')
    .replace(/^[\s,，、;；:：·・/|-]+|[\s,，、;；:：·・/|-]+$/g, '')
    .replace(/^(?:教室|地點|上課地點)\s*[:：]?\s*/, '')
    .replace(/\s+/g, ' ')
    .trim();
  return location && location.length <= 60 ? location : undefined;
}

/** Reads every meeting in a TronClass schedule string; unreadable parts are skipped. */
export function parseTronClassSchedule(
  text: string | undefined | null,
  profile: PeriodProfileId = 'pu',
): TronClassMeeting[] {
  const source = String(text ?? '').normalize('NFKC').trim();
  if (!source) return [];
  const marks = [...source.matchAll(DAY_TOKEN)];
  const meetings: TronClassMeeting[] = [];
  const count = periodSlots(profile).length;
  marks.forEach((mark, index) => {
    const day = DAY[(mark[1] ?? mark[2] ?? '').toLowerCase()];
    const end = index + 1 < marks.length ? marks[index + 1].index : source.length;
    let rest = source.slice((mark.index ?? 0) + mark[0].length, end);
    let found: Omit<TronClassMeeting, 'dayOfWeek' | 'location'> | null = null;
    const clock = CLOCK.exec(rest);
    if (clock) {
      const mapped = periodsForClock(pad(clock[1], clock[2]), pad(clock[3], clock[4]), profile);
      if (mapped) found = mapped;
      rest = rest.replace(clock[0], ' ');
    } else {
      const periods = PERIODS.exec(rest) ?? BARE_PERIODS.exec(rest);
      if (periods) {
        const start = Number(periods[1]);
        const finish = Number(periods[2] ?? periods[1]);
        if (start >= 1 && finish >= start && finish <= count)
          found = { startPeriod: start, endPeriod: finish, approximate: false };
        rest = rest.replace(periods[0], ' ');
      }
    }
    if (!day || !found) return;
    const location = cleanLocation(rest);
    meetings.push({ dayOfWeek: day, ...found, ...(location ? { location } : {}) });
  });
  return meetings;
}

/** "115-1", "1151", "115學年度第1學期", "115 上" → { academicYear, semester }. */
export function parseTronClassSemester(
  value: string | null | undefined,
): { academicYear: string; semester: string } | null {
  const text = String(value ?? '').normalize('NFKC');
  const match = /(\d{3})\s*(?:學年度?)?\s*[-_/第\s]?\s*([12一二上下])/.exec(text);
  if (!match) return null;
  const semester = { 1: '1', 2: '2', 一: '1', 二: '2', 上: '1', 下: '2' }[match[2]] ?? '';
  return semester ? { academicYear: match[1], semester } : null;
}

/** Taiwan academic term for a date: August starts semester 1, February starts semester 2. */
export function currentAcademicTerm(date = new Date()): { academicYear: string; semester: string } {
  const year = date.getFullYear() - 1911;
  const month = date.getMonth() + 1;
  if (month >= 8) return { academicYear: String(year), semester: '1' };
  if (month === 1) return { academicYear: String(year - 1), semester: '1' };
  return { academicYear: String(year - 1), semester: '2' };
}

let draftSequence = 0;

/**
 * One draft row per meeting. A course with no readable meeting still gets one
 * row (without a day) so the student can fill it in or leave it out.
 */
export function tronClassTimetableDrafts(
  courses: readonly TronClassCourseSummary[],
  options: { schoolId: string; academicYear: string; semester: string; profile?: PeriodProfileId },
): TronClassTimetableDraft[] {
  const profile = options.profile ?? 'pu';
  const drafts: TronClassTimetableDraft[] = [];
  for (const course of courses) {
    if (!authorizedTronClassStudentCourse(course)) continue;
    const scheduleText = tronClassCourseScheduleText(course);
    const meetings = parseTronClassSchedule(scheduleText, profile).filter(
      (meeting) => meeting.dayOfWeek <= 5,
    );
    const base = {
      kind: 'timetable' as const,
      title: course.name.trim(),
      schoolId: options.schoolId,
      academicYear: options.academicYear,
      semester: options.semester,
      ...(course.code ? { courseCode: course.code } : {}),
      ...(course.teachers.length ? { teacher: course.teachers.join('、') } : {}),
      source: { type: 'file' as const, name: 'TronClass', line: 1, rawText: scheduleText },
    };
    const slots = periodSlots(profile);
    const make = (meeting?: TronClassMeeting): TronClassTimetableDraft => ({
      courseId: course.id,
      scheduleText,
      needsReview: !meeting || meeting.approximate,
      row: {
        ...base,
        id: `tronclass-${course.id}-${++draftSequence}`,
        ...(meeting
          ? {
              dayOfWeek: meeting.dayOfWeek,
              startPeriod: meeting.startPeriod,
              endPeriod: meeting.endPeriod,
              startTime: slots[meeting.startPeriod - 1]?.start,
              endTime: slots[meeting.endPeriod - 1]?.end,
              ...(meeting.location ? { location: meeting.location } : {}),
            }
          : {}),
      },
    });
    if (meetings.length) drafts.push(...meetings.map(make));
    else drafts.push(make());
  }
  return drafts;
}
