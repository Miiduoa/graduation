/**
 * Timetable ↔ course join (g03). A course space, nuni workspace or TronClass course carries
 * no time or place; the personal timetable does. This joins them by course code or name,
 * and only when the match is unique. No match → no schedule line (never a placeholder).
 */

export type TimetableSlot = {
  /** 0 = Sunday … 6 = Saturday (Date#getDay). */
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  location?: string;
};

export type TimetableCourse = {
  name: string;
  code?: string;
  slots: readonly TimetableSlot[];
};

const WEEKDAY_LABELS = ['日', '一', '二', '三', '四', '五', '六'] as const;

export function weekdayLabel(dayOfWeek: number): string {
  return WEEKDAY_LABELS[((dayOfWeek % 7) + 7) % 7];
}

/** Lower-case, no spaces or brackets, full-width letters folded; 「（一）」 suffixes kept. */
export function courseMatchKey(value: string | undefined | null): string {
  return String(value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s·・\-_/]+/g, '')
    .replace(/[()（）[\]【】]/g, '');
}

/**
 * The one timetable course that matches the course by code, else by exact normalized name.
 * Two or more candidates are ambiguous and return null.
 */
export function matchTimetableCourse<T extends TimetableCourse>(
  course: { name: string; code?: string | null },
  timetable: readonly T[],
): T | null {
  const code = courseMatchKey(course.code);
  if (code) {
    const byCode = timetable.filter((entry) => courseMatchKey(entry.code) === code);
    if (byCode.length === 1) return byCode[0];
    if (byCode.length > 1) return null;
  }
  const name = courseMatchKey(course.name);
  if (!name) return null;
  const byName = timetable.filter((entry) => courseMatchKey(entry.name) === name);
  return byName.length === 1 ? byName[0] : null;
}

function validSlot(slot: TimetableSlot): boolean {
  return (
    Number.isInteger(slot.dayOfWeek) &&
    slot.dayOfWeek >= 0 &&
    slot.dayOfWeek <= 6 &&
    /^\d{1,2}:\d{2}$/.test(slot.startTime) &&
    /^\d{1,2}:\d{2}$/.test(slot.endTime)
  );
}

function pad(time: string): string {
  return time.length === 4 ? '0' + time : time;
}

/** 「五 10:10–12:00・主顧樓 306」; several meetings join with 「、」. Empty when nothing is known. */
export function formatCourseScheduleLine(slots: readonly TimetableSlot[]): string {
  const valid = slots.filter(validSlot);
  if (!valid.length) return '';
  const sorted = [...valid].sort(
    (a, b) =>
      ((a.dayOfWeek + 6) % 7) - ((b.dayOfWeek + 6) % 7) || pad(a.startTime).localeCompare(pad(b.startTime)),
  );
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const slot of sorted) {
    const place = slot.location?.trim();
    const text =
      weekdayLabel(slot.dayOfWeek) +
      ' ' +
      pad(slot.startTime) +
      '–' +
      pad(slot.endTime) +
      (place ? '・' + place : '');
    if (seen.has(text)) continue;
    seen.add(text);
    parts.push(text);
  }
  return parts.slice(0, 2).join('、');
}

/** Schedule line for a course, or '' when the timetable has no unique match. */
export function courseScheduleLine(
  course: { name: string; code?: string | null },
  timetable: readonly TimetableCourse[],
): string {
  const match = matchTimetableCourse(course, timetable);
  return match ? formatCourseScheduleLine(match.slots) : '';
}
