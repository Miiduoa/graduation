/** A single school-provided occurrence. A date never implies weekly recurrence. */
export type TronClassDatedMeeting = {
  date: string;
  startTime: string;
  endTime: string;
  location?: string;
};

export const MAX_TRONCLASS_DATED_MEETINGS = 500;

/** Inclusive dates actually queried from the school; no coverage is implied outside them. */
export type TronClassScheduleWindow = { startDate: string; endDate: string };

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const clock = (value: unknown): value is string =>
  typeof value === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value);

export function isTronClassMeetingDate(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(`${value}T00:00:00.000Z`);
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}

export function decodeTronClassScheduleWindow(value: unknown): TronClassScheduleWindow | null {
  if (!record(value) || Object.keys(value).some(key => !['startDate', 'endDate'].includes(key)) ||
    !isTronClassMeetingDate(value.startDate) || !isTronClassMeetingDate(value.endDate) ||
    value.endDate < value.startDate || Date.parse(value.endDate) - Date.parse(value.startDate) > 30 * 86_400_000) return null;
  return { startDate: value.startDate, endDate: value.endDate };
}

/** Empty is a successful date-range read; malformed data must not fall back to a recurring class. */
export function decodeTronClassDatedMeetings(value: unknown): TronClassDatedMeeting[] | null {
  if (!Array.isArray(value) || value.length > MAX_TRONCLASS_DATED_MEETINGS) return null;
  const meetings: TronClassDatedMeeting[] = [];
  const seen = new Set<string>();
  for (const input of value) {
    if (!record(input) ||
      Object.keys(input).some((key) => !['date', 'startTime', 'endTime', 'location'].includes(key)) ||
      !isTronClassMeetingDate(input.date) || !clock(input.startTime) || !clock(input.endTime) ||
      input.endTime <= input.startTime ||
      (input.location !== undefined && (typeof input.location !== 'string' || input.location.length > 300))) return null;
    const location = typeof input.location === 'string' ? input.location.trim() : '';
    const meeting = { date: input.date, startTime: input.startTime, endTime: input.endTime,
      ...(location ? { location } : {}) };
    const key = JSON.stringify(meeting);
    if (seen.has(key)) continue;
    seen.add(key);
    meetings.push(meeting);
  }
  return meetings.sort((a, b) => a.date.localeCompare(b.date) || a.startTime.localeCompare(b.startTime) ||
    a.endTime.localeCompare(b.endTime) || (a.location ?? '').localeCompare(b.location ?? ''));
}
