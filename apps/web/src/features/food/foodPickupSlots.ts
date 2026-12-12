import { currentTermClassCalendarMeetings } from '@campus/shared/src/classCalendarOverlap';
import { courseScope } from '@campus/shared/src/courseAccess';
import type { PersonalImportRecord } from '@campus/shared/src/imports/types';
import { validatePersonalImportRow } from '@campus/shared/src/imports/validation';
import {
  classDate,
  validClassDate,
  validateClassException,
} from '@campus/shared/src/timetable/classExceptions';

const MINUTE = 60_000;
const DAY = 86_400_000;
const GRID = 5 * MINUTE;
const BUFFER = 10 * MINUTE;
const LEAD = 30 * MINUTE;

export type FoodPickupSlot = { startAt: number; endAt: number; value: string };
export type FoodPickupScheduleResult =
  | { status: 'ready'; slots: FoodPickupSlot[]; overlaps: boolean }
  | { status: 'missing-timetable' | 'incomplete' | 'invalid-date'; slots: []; overlaps: false };

export function pickupInputValue(time: number): string {
  return new Date(time + 8 * 3_600_000).toISOString().slice(0, 16);
}

/** Personal schedule candidates only. The existing food quote still checks the requested time. */
export function findFoodPickupSlots({
  records,
  schoolId,
  now,
  date,
  durationMinutes,
  pickup,
}: {
  records: readonly PersonalImportRecord[];
  schoolId: string;
  now: number;
  date: string;
  durationMinutes: number;
  pickup?: string;
}): FoodPickupScheduleResult {
  const unavailable = (
    status: 'missing-timetable' | 'incomplete' | 'invalid-date',
  ): FoodPickupScheduleResult => ({ status, slots: [], overlaps: false });
  if (
    !Number.isFinite(now) ||
    Math.abs(now) > 8e15 ||
    !validClassDate(date) ||
    ![15, 30, 45].includes(durationMinutes)
  )
    return unavailable('invalid-date');
  const today = classDate(new Date(now));
  const midnight = Date.parse(`${date}T00:00:00+08:00`);
  const todayStart = Date.parse(`${today}T00:00:00+08:00`);
  if (midnight < todayStart || midnight >= todayStart + 7 * DAY) return unavailable('invalid-date');

  const scoped = records.filter((row) => row.schoolId === schoolId);
  const busy: { start: number; end: number }[] = [];
  try {
    for (const row of scoped) {
      if (row.kind === 'timetable') {
        courseScope(row);
        for (const change of row.classExceptions ?? []) validateClassException(change);
      } else if (row.kind === 'events') {
        if (validatePersonalImportRow(row).some((issue) => issue.severity === 'error'))
          return unavailable('incomplete');
        const start = Date.parse(`${row.date}T${row.allDay ? '00:00' : row.startTime}:00+08:00`);
        let end = Date.parse(
          `${row.endDate || row.date}T${row.allDay ? '00:00' : row.endTime}:00+08:00`,
        );
        if (row.allDay && !row.endDate) end += DAY;
        if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start)
          return unavailable('incomplete');
        busy.push({ start: start - BUFFER, end: end + BUFFER });
      }
    }
    const current = currentTermClassCalendarMeetings(scoped, schoolId, new Date(midnight));
    if (!current.hasCurrentTerm) return unavailable('missing-timetable');
    if (current.unplacedCount) return unavailable('incomplete');
    busy.push(
      ...current.classes.map((item) => ({
        start: item.startAt - BUFFER,
        end: item.endAt + BUFFER,
      })),
    );
  } catch {
    return unavailable('incomplete');
  }

  const duration = durationMinutes * MINUTE;
  const endOfWindow = midnight + 22 * 60 * MINUTE;
  let cursor = Math.ceil(Math.max(midnight + 8 * 60 * MINUTE, now + LEAD) / GRID) * GRID;
  const occupied = busy
    .filter((row) => row.start < endOfWindow && row.end > cursor)
    .sort((left, right) => left.start - right.start || left.end - right.end);
  const slots: FoodPickupSlot[] = [];
  // Offer one earliest start from each gap, then spaced choices in the last gap.
  // A single-class or no-class day can still use a confirmed current-term timetable.
  for (const interval of [...occupied, { start: endOfWindow, end: endOfWindow }]) {
    const end = Math.min(interval.start, endOfWindow);
    if (cursor + duration <= end) {
      slots.push({ startAt: cursor, endAt: cursor + duration, value: pickupInputValue(cursor) });
      if (slots.length === 3) break;
      if (interval.start === endOfWindow) {
        for (
          let next = cursor + Math.max(duration, 30 * MINUTE);
          next + duration <= end && slots.length < 3;
          next += Math.max(duration, 30 * MINUTE)
        ) {
          slots.push({ startAt: next, endAt: next + duration, value: pickupInputValue(next) });
        }
      }
    }
    cursor = Math.ceil(Math.max(cursor, interval.end) / GRID) * GRID;
    if (cursor >= endOfWindow) break;
  }
  const selectedAt =
    pickup && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(pickup)
      ? Date.parse(`${pickup}:00+08:00`)
      : NaN;
  const overlaps =
    Number.isFinite(selectedAt) &&
    busy.some((row) => row.start < selectedAt + duration && row.end > selectedAt);
  return { status: 'ready', slots, overlaps };
}
