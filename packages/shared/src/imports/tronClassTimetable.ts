import { tronClassCourseScheduleText, type TronClassCourseSummary } from '../tronClassCourseIndex';
import { authorizedTronClassStudentCourse } from '../tronClassCourseRole';
import { isCourseCredit } from '../courseCredits';
import { parsePeriodRange, periodSlots, type PeriodProfileId } from '../timetable/schoolPeriods';
import type { PersonalImportRow } from './types';

/**
 * Turns a TronClass course list into timetable import drafts. TronClass stores
 * the meeting time as free text (`classroom_schedule`), so every row records
 * whether it was read exactly or still needs the student's confirmation.
 */

export type TronClassMeeting = {
  dayOfWeek: number;
  /** Present only when the school's period grid matches both clock boundaries. */
  startPeriod?: number;
  endPeriod?: number;
  startTime: string;
  endTime: string;
  location?: string;
  /** Clock times do not line up with the school's periods; the times stay exact. */
  approximate: boolean;
};

export type TronClassTimetableDraft = {
  row: PersonalImportRow;
  courseId: number;
  /** Original TronClass schedule text for this course, empty when none. */
  scheduleText: string;
  /** Day or periods are missing; an off-grid clock time is never rounded. */
  needsReview: boolean;
};

const DAY: Record<string, number> = {
  一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 7, 天: 7,
  1: 1, 2: 2, 3: 3, 4: 4, 5: 5, 6: 6, 7: 7,
  mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6, sun: 7,
};
const DAY_TOKEN = /(?:星期|週|周|禮拜|礼拜)\s*([一二三四五六日天1-7])(?!\d)|\b(mon(?:day)?|tue(?:sday)?|wed(?:nesday)?|thu(?:rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b\.?|\(([一二三四五六日天])\)/gi;
const CLOCK = /(?<![\d:])(\d{1,2})[:：](\d{2})(?::00)?\s*(?:[-–—~～至到]|to)\s*(\d{1,2})[:：](\d{2})(?::00)?(?![\d:])/gi;
const PERIOD_ITEM = '(?:第\\s*)?(?:\\d{1,2}|[NABCD])';
const PERIOD_EXPRESSION = `${PERIOD_ITEM}(?:\\s*節)?(?:\\s*(?:[-–—~～至到]|[,，、])\\s*${PERIOD_ITEM}(?:\\s*節)?)*`;

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const plainText = (value: unknown): string => typeof value === 'string' ? value.trim() : '';

function dayOf(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isInteger(value) && value >= 1 && value <= 7 ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const normalized = value.normalize('NFKC').trim().toLowerCase();
  if (Object.hasOwn(DAY, normalized)) return DAY[normalized];
  const match = /^(?:(?:星期|週|周|禮拜|礼拜)\s*([一二三四五六日天1-7])|(monday|tuesday|wednesday|thursday|friday|saturday|sunday))$/.exec(normalized);
  return match ? DAY[match[1] || match[2].slice(0, 3)] : undefined;
}

function firstValue(row: Record<string, unknown>, fields: string[]): unknown {
  return fields.map((field) => row[field]).find((value) => value !== null && value !== undefined && value !== '');
}

function namedLocation(value: unknown): string {
  return plainText(value) || (record(value) ? plainText(value.name) : '');
}

/** Keep the existing wire contract as text without turning objects into "[object Object]". */
export function normalizeTronClassScheduleText(value: unknown): string {
  let remaining = 200;
  function read(input: unknown, depth: number): string {
    if (depth > 4 || remaining-- <= 0) return '';
    if (typeof input === 'string') return input.trim().slice(0, 5_000);
    if (Array.isArray(input)) return input.slice(0, 40).map((part) => read(part, depth + 1)).filter(Boolean).join('、').slice(0, 5_000);
    if (!record(input)) return '';
    const day = dayOf(firstValue(input, ['day_of_week', 'dayOfWeek', 'week_day', 'weekday', 'day']));
    const start = plainText(firstValue(input, ['start_time', 'startTime']));
    const end = plainText(firstValue(input, ['end_time', 'endTime']));
    const startPeriod = firstValue(input, ['start_period', 'startPeriod']);
    const endPeriod = firstValue(input, ['end_period', 'endPeriod']) ?? startPeriod;
    const periodToken = (part: unknown): string =>
      typeof part === 'number' && Number.isInteger(part) ? String(part) : plainText(part);
    let time = '';
    if (start && end) time = `${start}–${end}`;
    else if (periodToken(startPeriod) && periodToken(endPeriod)) {
      time = `第${periodToken(startPeriod)}–${periodToken(endPeriod)}節`;
    }
    if (day && time) {
      const location = namedLocation(firstValue(input, ['location', 'classroom', 'room']));
      return `週${['一', '二', '三', '四', '五', '六', '日'][day - 1]} ${time}${location ? ` ${location}` : ''}`;
    }
    // Do not infer a recurring weekday from a date or a start time alone.
    for (const field of ['classroom_schedule', 'schedules', 'meetings', 'schedule_text', 'scheduleText', 'schedule', 'text']) {
      const text = read(input[field], depth + 1);
      if (text) return text;
    }
    return '';
  }
  return read(value, 0).slice(0, 5_000);
}

const minutes = (value: string) => {
  const [h, m] = value.split(':').map(Number);
  return h * 60 + m;
};
const pad = (h: string, m: string) => `${h.padStart(2, '0')}:${m}`;

function periodsForClock(start: string, end: string, profile: PeriodProfileId) {
  const slots = periodSlots(profile);
  if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(start) ||
    !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(end) || !(minutes(end) > minutes(start))) return null;
  const exactStart = slots.findIndex((slot) => slot.start === start);
  const exactEnd = slots.findIndex((slot) => slot.end === end);
  const exact = exactStart >= 0 && exactEnd >= exactStart;
  return {
    ...(exact ? { startPeriod: exactStart + 1, endPeriod: exactEnd + 1 } : {}),
    startTime: start,
    endTime: end,
    approximate: !exact,
  };
}

function periodsIn(text: string, profile: PeriodProfileId): Array<{ startPeriod: number; endPeriod: number }> {
  const ranges = text.replace(/第|節/g, '').split(/[,，、]/).map((part) => parsePeriodRange(part, profile));
  if (ranges.some((range) => range === null)) return [];
  const result: Array<{ startPeriod: number; endPeriod: number }> = [];
  for (const range of ranges) {
    if (!range) continue;
    const previous = result[result.length - 1];
    if (previous && range.start === previous.endPeriod + 1) previous.endPeriod = range.end;
    else result.push({ startPeriod: range.start, endPeriod: range.end });
  }
  return result;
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
  text: unknown,
  profile: PeriodProfileId = 'pu',
): TronClassMeeting[] {
  const source = normalizeTronClassScheduleText(text).normalize('NFKC').replace(/<br\s*\/?\s*>/gi, '；').trim();
  if (!source) return [];
  const marks = [...source.matchAll(DAY_TOKEN)];
  const meetings: TronClassMeeting[] = [];
  const slots = periodSlots(profile);
  marks.forEach((mark, index) => {
    const day = dayOf(mark[1] ?? mark[2] ?? mark[3]);
    const end = index + 1 < marks.length ? marks[index + 1].index : source.length;
    const rest = source.slice((mark.index ?? 0) + mark[0].length, end);
    if (!day) return;
    const clocks = [...rest.matchAll(CLOCK)];
    if (clocks.length) {
      clocks.forEach((clock, clockIndex) => {
        const mapped = periodsForClock(pad(clock[1], clock[2]), pad(clock[3], clock[4]), profile);
        if (!mapped) return;
        const location = cleanLocation(
          `${clockIndex === 0 ? rest.slice(0, clock.index) : ''} ${rest.slice((clock.index ?? 0) + clock[0].length, clocks[clockIndex + 1]?.index ?? rest.length)}`,
        );
        meetings.push({ dayOfWeek: day, ...mapped, ...(location ? { location } : {}) });
      });
    } else {
      const explicit = [...rest.matchAll(new RegExp(`(?<![\\dA-Za-z])(${PERIOD_EXPRESSION})\\s*節`, 'gi'))];
      const bare = new RegExp(`^[\\s:：(（]*(${PERIOD_EXPRESSION})(?![\\dA-Za-z])(?=\\s|$|[,，、;；()（）])`, 'i').exec(rest);
      const periodMatches = bare && !explicit.some((match) =>
        (match.index ?? 0) < bare.index + bare[0].length && (match.index ?? 0) + match[0].length > bare.index,
      ) ? [bare, ...explicit] : explicit;
      periodMatches.forEach((periods, periodIndex) => {
        const location = cleanLocation(
          `${periodIndex === 0 ? rest.slice(0, periods.index) : ''} ${rest.slice((periods.index ?? 0) + periods[0].length, periodMatches[periodIndex + 1]?.index ?? rest.length)}`,
        );
        for (const mapped of periodsIn(periods[1], profile)) {
          meetings.push({ dayOfWeek: day, ...mapped,
            startTime: slots[mapped.startPeriod - 1].start,
            endTime: slots[mapped.endPeriod - 1].end,
            approximate: false, ...(location ? { location } : {}) });
        }
      });
    }
  });
  const seen = new Set<string>();
  return meetings.filter((meeting) => {
    const key = JSON.stringify([meeting.dayOfWeek, meeting.startTime, meeting.endTime, meeting.location ?? '']);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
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
    const meetings = parseTronClassSchedule(scheduleText, profile);
    const base = {
      kind: 'timetable' as const,
      title: course.name.trim(),
      schoolId: options.schoolId,
      academicYear: options.academicYear,
      semester: options.semester,
      ...(course.code ? { courseCode: course.code } : {}),
      ...(isCourseCredit(course.credit) ? { credits: course.credit } : {}),
      ...(course.teachers.length ? { teacher: course.teachers.join('、') } : {}),
      source: { type: 'file' as const, name: 'TronClass', line: 1, rawText: scheduleText },
    };
    const make = (meeting?: TronClassMeeting, index = 0): TronClassTimetableDraft => ({
      courseId: course.id,
      scheduleText,
      needsReview: !meeting || meeting.approximate,
      row: {
        ...base,
        id: `tronclass-${course.id}-${index}`,
        ...(meeting
          ? {
              dayOfWeek: meeting.dayOfWeek,
              ...(meeting.startPeriod !== undefined ? { startPeriod: meeting.startPeriod, endPeriod: meeting.endPeriod } : {}),
              startTime: meeting.startTime,
              endTime: meeting.endTime,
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
