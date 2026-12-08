import { currentTermClassCalendarMeetings } from './classCalendarOverlap';
import { courseScope } from './courseAccess';
import type { PersonalImportRecord } from './imports/types';
import { validatePersonalImportRow } from './imports/validation';
import { classDate, validClassDate, validateClassException } from './timetable/classExceptions';
import {
  lectureWatchSchoolId,
  validLectureWindow,
  type LectureWatchWindow,
} from './lectureWatchWindow';

export * from './lectureWatchWindow';
export { lectureInterval, lectureOccurrence } from './lectureOccurrence';

export type LectureAvailability = {
  fromDate: string;
  throughDate: string;
  days: Record<string, number[]>;
};
const DAY = 86_400_000;
const MINUTE = 60_000;

function freeMinutes(
  busy: [number, number][],
  midnight: number,
  window: LectureWatchWindow,
): number[] {
  const free: number[] = [];
  let start = window.startMinute;
  for (const [from, to] of busy.sort((a, b) => a[0] - b[0])) {
    const end = Math.min(window.endMinute, Math.floor((from - midnight) / MINUTE));
    if (start < end) free.push(start, end);
    start = Math.max(start, Math.ceil((to - midnight) / MINUTE));
    if (start >= window.endMinute) break;
  }
  if (start < window.endMinute) free.push(start, window.endMinute);
  return free;
}

/** Project only covered dates and free minutes. No event title, class ID or location leaves the device. */
export function buildLectureAvailability(
  records: readonly PersonalImportRecord[],
  schoolId: string,
  window: LectureWatchWindow,
  now: Date,
): LectureAvailability {
  const fromDate = classDate(now);
  const out: LectureAvailability = { fromDate, throughDate: fromDate, days: {} };
  if (!validLectureWindow(window)) return out;
  const scoped = records.filter((r) => r.schoolId === schoolId);
  const timetable = scoped.filter((r) => r.kind === 'timetable');
  if (!timetable.length) return out;
  const events: [number, number][] = [];
  for (const row of scoped) {
    if (row.kind === 'timetable') {
      try {
        courseScope(row);
        for (const exception of row.classExceptions ?? []) validateClassException(exception);
      } catch {
        return out;
      }
    } else if (row.kind === 'events') {
      if (validatePersonalImportRow(row).some((issue) => issue.severity === 'error')) return out;
      const start = Date.parse(
        row.date + 'T' + (row.allDay ? '00:00' : row.startTime) + ':00+08:00',
      );
      let end = Date.parse(
        (row.endDate || row.date) + 'T' + (row.allDay ? '00:00' : row.endTime) + ':00+08:00',
      );
      if (row.allDay && !row.endDate) end += DAY;
      if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return out;
      events.push([start, end]);
    }
  }
  const firstDay = Date.parse(fromDate + 'T00:00:00+08:00');
  const weekday = new Date(fromDate + 'T12:00:00+08:00').getUTCDay() || 7;
  const firstOffset = (window.weekday - weekday + 7) % 7;
  for (let offset = firstOffset; offset < 26 * 7; offset += 7) {
    const midnight = firstDay + offset * DAY;
    const day = new Date(midnight);
    const current = currentTermClassCalendarMeetings(timetable, schoolId, day);
    if (!current.hasCurrentTerm || current.unplacedCount > 0) continue;
    const date = classDate(day);
    out.throughDate = date;
    const busy: [number, number][] = current.classes.map((meeting) => [
      meeting.startAt,
      meeting.endAt,
    ]);
    busy.push(...events.filter(([start, end]) => start < midnight + DAY && end > midnight));
    const free = freeMinutes(busy, midnight, window);
    if (free.length) out.days[date] = free;
  }
  return out;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export type StoredLectureWatch = LectureWatchWindow & {
  version: 1;
  enabled: true;
  schoolId: string;
  sourceId: string;
  availability: LectureAvailability;
};

function validSlots(slots: unknown, window: LectureWatchWindow): slots is number[] {
  if (
    !Array.isArray(slots) ||
    slots.length % 2 ||
    slots.length > 2 * (window.endMinute - window.startMinute)
  )
    return false;
  let lastEnd = window.startMinute;
  for (let i = 0; i < slots.length; i += 2) {
    const start = slots[i],
      end = slots[i + 1];
    if (
      !Number.isInteger(start) ||
      !Number.isInteger(end) ||
      start < lastEnd ||
      end > window.endMinute ||
      end <= start
    )
      return false;
    lastEnd = end;
  }
  return true;
}

export function readLectureWatch(value: unknown, schoolId: string): StoredLectureWatch | null {
  if (
    !isRecord(value) ||
    value.enabled !== true ||
    value.version !== 1 ||
    value.schoolId !== lectureWatchSchoolId(schoolId) ||
    typeof value.schoolId !== 'string' ||
    typeof value.sourceId !== 'string' ||
    !/^[A-Za-z0-9_-]{1,128}$/u.test(value.sourceId) ||
    !isRecord(value.availability)
  )
    return null;
  const window = {
    weekday: value.weekday,
    startMinute: value.startMinute,
    endMinute: value.endMinute,
  } as LectureWatchWindow;
  const { fromDate, throughDate, days } = value.availability;
  if (
    !validLectureWindow(window) ||
    typeof fromDate !== 'string' ||
    !validClassDate(fromDate) ||
    typeof throughDate !== 'string' ||
    !validClassDate(throughDate) ||
    fromDate > throughDate ||
    Date.parse(throughDate) - Date.parse(fromDate) >= 182 * DAY ||
    !isRecord(days) ||
    Object.keys(days).length > 26
  )
    return null;
  const verified: LectureAvailability['days'] = {};
  for (const [date, slots] of Object.entries(days)) {
    if (
      !validClassDate(date) ||
      date < fromDate ||
      date > throughDate ||
      (new Date(date + 'T12:00:00+08:00').getUTCDay() || 7) !== window.weekday ||
      !validSlots(slots, window)
    )
      return null;
    verified[date] = slots;
  }
  return {
    ...window,
    version: 1,
    enabled: true,
    sourceId: value.sourceId,
    schoolId: value.schoolId,
    availability: { fromDate, throughDate, days: verified },
  };
}

/** Validate the stored projection again before issuing a private receipt. Missing dates never mean free. */
export function lectureFitsAvailability(value: unknown, startAt: number, endAt: number): boolean {
  if (
    !isRecord(value) ||
    value.version !== 1 ||
    value.enabled !== true ||
    !Number.isFinite(startAt) ||
    !Number.isFinite(endAt) ||
    endAt <= startAt ||
    Math.abs(startAt) > 8e15 ||
    Math.abs(endAt) > 8e15
  )
    return false;
  const window = {
    weekday: value.weekday,
    startMinute: value.startMinute,
    endMinute: value.endMinute,
  } as LectureWatchWindow;
  if (!validLectureWindow(window) || !isRecord(value.availability)) return false;
  const { fromDate, throughDate, days } = value.availability;
  const date = classDate(new Date(startAt));
  const weekday = new Date(date + 'T12:00:00+08:00').getUTCDay() || 7;
  if (
    typeof fromDate !== 'string' ||
    typeof throughDate !== 'string' ||
    !validClassDate(fromDate) ||
    !validClassDate(throughDate) ||
    date < fromDate ||
    date > throughDate ||
    classDate(new Date(endAt)) !== date ||
    weekday !== window.weekday ||
    !isRecord(days)
  )
    return false;
  const slots = days[date];
  if (!validSlots(slots, window)) return false;
  const midnight = Date.parse(date + 'T00:00:00+08:00');
  for (let i = 0; i < slots.length; i += 2) {
    if (midnight + slots[i] * MINUTE <= startAt && endAt <= midnight + slots[i + 1] * MINUTE)
      return true;
  }
  return false;
}
