/**
 * Delivery-time class expansion for the nuni-api host. Mirrors
 * currentTermClassCalendarMeetings / classDate / buildPersonalToday so
 * observation IDs match the Web collector. No provider setup.
 */
const DAY_MS = 86_400_000;
type PeriodId = 'pu' | 'ncku' | 'ntpu';
type Slot = { start: string; end: string };
type Exception = {
  id: string;
  courseKey: string;
  originalDate: string;
  kind: 'cancel' | 'move' | 'room';
  date?: string;
  startTime?: string;
  endTime?: string;
  endDate?: string;
  location?: string;
  original?: TimetableRow;
};
export type TimetableRow = {
  id: string;
  kind: string;
  title: string;
  schoolId: string;
  academicYear: string;
  semester: string;
  courseCode?: string;
  teacher?: string;
  className?: string;
  location?: string;
  dayOfWeek?: number;
  startPeriod?: number;
  endPeriod?: number;
  startTime?: string;
  endTime?: string;
  classExceptions?: Exception[];
};
export type ClassMeeting = { id: string; title: string; startAt: number; endAt: number };

const PERIODS: Record<PeriodId, readonly Slot[]> = {
  pu: [
    { start: '08:10', end: '09:00' }, { start: '09:10', end: '10:00' }, { start: '10:10', end: '11:00' },
    { start: '11:10', end: '12:00' }, { start: '13:10', end: '14:00' }, { start: '14:10', end: '15:00' },
    { start: '15:10', end: '16:00' }, { start: '16:10', end: '17:00' }, { start: '17:10', end: '18:00' },
    { start: '18:05', end: '18:55' }, { start: '19:00', end: '19:50' }, { start: '19:55', end: '20:45' },
    { start: '20:50', end: '21:40' },
  ],
  ncku: [
    { start: '07:00', end: '07:50' }, { start: '08:00', end: '08:50' }, { start: '09:00', end: '09:50' },
    { start: '10:10', end: '11:00' }, { start: '11:10', end: '12:00' }, { start: '12:10', end: '13:00' },
    { start: '13:10', end: '14:00' }, { start: '14:10', end: '15:00' }, { start: '15:20', end: '16:10' },
    { start: '16:20', end: '17:10' }, { start: '17:20', end: '18:10' }, { start: '18:20', end: '19:10' },
    { start: '19:15', end: '20:05' }, { start: '20:10', end: '21:00' }, { start: '21:05', end: '21:55' },
  ],
  ntpu: [
    { start: '08:10', end: '09:00' }, { start: '09:10', end: '10:00' }, { start: '10:10', end: '11:00' },
    { start: '11:10', end: '12:00' }, { start: '13:10', end: '14:00' }, { start: '14:10', end: '15:00' },
    { start: '15:10', end: '16:00' }, { start: '16:10', end: '17:00' }, { start: '17:10', end: '18:00' },
    { start: '18:30', end: '19:20' }, { start: '19:25', end: '20:15' }, { start: '20:25', end: '21:15' },
    { start: '21:20', end: '22:10' },
  ],
};
const SCHOOL_PROFILE: Record<string, PeriodId> = { pu: 'pu', 'tw-pu': 'pu', ncku: 'ncku', ntpu: 'ntpu' };

export function classDate(now: Date): string {
  return new Date(now.getTime() + 28800000).toISOString().slice(0, 10);
}

function taipeiYmd(now: Date) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Taipei', year: 'numeric', month: 'numeric', day: 'numeric',
  }).formatToParts(now);
  const read = (type: Intl.DateTimeFormatPartTypes) => Number(parts.find(part => part.type === type)?.value);
  return { year: read('year'), month: read('month') };
}

function rocSchoolYear(now: Date): number {
  const { year, month } = taipeiYmd(now);
  return (month >= 8 ? year : year - 1) - 1911;
}

function currentSemesterStartUtc(now: Date): Date {
  const { year, month } = taipeiYmd(now);
  if (month >= 8) return new Date(Date.UTC(year, 7, 1));
  if (month >= 2) return new Date(Date.UTC(year, 1, 1));
  return new Date(Date.UTC(year - 1, 7, 1));
}

function courseTerm(row: TimetableRow): { academicYear: string; semester: string } {
  const year = String(row.academicYear ?? '').replace(/學年度$/u, '').trim();
  if (!/^(?:[1-9]\d{1,2}|20\d{2})$/u.test(year)) throw new Error('COURSE_SCOPE_REQUIRED');
  const academicYear = String(Number(year) >= 2000 ? Number(year) - 1911 : Number(year));
  const terms: Record<string, string> = {
    '1': '1', '一': '1', '上': '1', '上學期': '1', '第一學期': '1',
    '2': '2', '二': '2', '下': '2', '下學期': '2', '第二學期': '2',
    summer: 'summer', 暑期: 'summer',
  };
  const semester = terms[String(row.semester ?? '').trim().toLowerCase()];
  if (!semester) throw new Error('COURSE_SCOPE_REQUIRED');
  return { academicYear, semester };
}

function classMeetingTimes(row: TimetableRow): readonly [string | undefined, string | undefined] {
  if (row.startTime || row.endTime) return [row.startTime, row.endTime];
  const profile = SCHOOL_PROFILE[String(row.schoolId ?? '').trim()];
  const slots = profile ? PERIODS[profile] : [];
  return [slots[(row.startPeriod ?? 0) - 1]?.start, slots[(row.endPeriod ?? 0) - 1]?.end];
}

function validClassDate(value: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
    && Number.isFinite(Date.parse(`${value}T00:00:00+08:00`))
    && classDate(new Date(`${value}T00:00:00+08:00`)) === value;
}

function meetingKey(row: TimetableRow, times = classMeetingTimes(row)): string {
  return JSON.stringify([
    row.schoolId, row.academicYear, row.semester, row.courseCode || row.title, row.teacher || '',
    row.className || '', row.dayOfWeek, times[0] ?? row.startPeriod ?? row.startTime,
    times[1] ?? row.endPeriod ?? row.endTime,
  ]);
}

function legacyMeetingKey(row: TimetableRow): string {
  return JSON.stringify([
    row.schoolId, row.academicYear, row.semester, row.courseCode || row.title, row.teacher || '',
    row.className || '', row.dayOfWeek, row.startPeriod ?? row.startTime, row.endPeriod ?? row.endTime,
  ]);
}

function displayedMeetingKey(row: TimetableRow): string | null {
  const [start, end] = classMeetingTimes(row);
  if (!start || !end) return null;
  const text = (value?: string) => (value ?? '').trim().normalize('NFKC');
  return JSON.stringify([
    row.schoolId, row.academicYear, row.semester, row.dayOfWeek, start, end,
    text(row.title), text(row.teacher), text(row.location),
  ]);
}

function usableException(item: Exception): boolean {
  const clock = (text?: string) => !!text && /^([01]\d|2[0-3]):[0-5]\d$/.test(text);
  if (!item.id || !validClassDate(item.originalDate) || !item.original
    || (item.courseKey !== meetingKey(item.original) && item.courseKey !== legacyMeetingKey(item.original))
    || !['cancel', 'move', 'room'].includes(item.kind)) return false;
  const weekday = new Date(`${item.originalDate}T12:00:00+08:00`).getUTCDay() || 7;
  if (weekday !== item.original.dayOfWeek) return false;
  if (item.kind === 'room' && !item.location?.trim()) return false;
  if (item.kind === 'move') {
    if (!item.date || !validClassDate(item.date) || !clock(item.startTime) || !clock(item.endTime)) return false;
    const endDate = item.endDate || item.date;
    const start = Date.parse(`${item.date}T${item.startTime}:00+08:00`);
    const end = Date.parse(`${endDate}T${item.endTime}:00+08:00`);
    if (!validClassDate(endDate) || end <= start || end - start > 86400000) return false;
  }
  return true;
}

type TodayEntry = {
  row: TimetableRow; originalDate: string; startAt: number; endAt: number;
};

function occurrenceKey(entry: TodayEntry): string {
  return JSON.stringify([entry.originalDate, entry.startAt, entry.endAt, displayedMeetingKey(entry.row)]);
}

function preferImportedMeetings(entries: TodayEntry[]): TodayEntry[] {
  const isManual = (entry: TodayEntry) => entry.row.id.startsWith('manual:');
  if (!entries.some(isManual)) return entries;
  const imported = new Set(entries.filter(entry => !isManual(entry)).map(occurrenceKey));
  return entries.filter(entry => !isManual(entry) || !imported.has(occurrenceKey(entry)));
}

function isClock(clock: string | undefined): clock is string {
  return clock !== undefined && /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(clock);
}

function asTimetableRow(value: unknown): TimetableRow | null {
  if (!value || typeof value !== 'object') return null;
  const row = value as Record<string, unknown>;
  if (row.kind !== 'timetable' || typeof row.id !== 'string' || typeof row.schoolId !== 'string') return null;
  return {
    id: row.id,
    kind: 'timetable',
    title: typeof row.title === 'string' ? row.title : '',
    schoolId: row.schoolId,
    academicYear: typeof row.academicYear === 'string' ? row.academicYear : '',
    semester: typeof row.semester === 'string' ? row.semester : '',
    courseCode: typeof row.courseCode === 'string' ? row.courseCode : undefined,
    teacher: typeof row.teacher === 'string' ? row.teacher : undefined,
    className: typeof row.className === 'string' ? row.className : undefined,
    location: typeof row.location === 'string' ? row.location : undefined,
    dayOfWeek: typeof row.dayOfWeek === 'number' ? row.dayOfWeek : undefined,
    startPeriod: typeof row.startPeriod === 'number' ? row.startPeriod : undefined,
    endPeriod: typeof row.endPeriod === 'number' ? row.endPeriod : undefined,
    startTime: typeof row.startTime === 'string' ? row.startTime : undefined,
    endTime: typeof row.endTime === 'string' ? row.endTime : undefined,
    classExceptions: Array.isArray(row.classExceptions) ? row.classExceptions as Exception[] : undefined,
  };
}

function buildPersonalToday(records: TimetableRow[], schoolId: string, now: Date) {
  const taipei = new Date(now.getTime() + 8 * 60 * 60 * 1000);
  const rows = records.filter(row => row.kind === 'timetable' && row.schoolId === schoolId);
  const termKey = (row: TimetableRow) => `${row.academicYear}|${row.semester}`;
  const terms = [...new Map(rows.map(row => [termKey(row), termKey(row)])).values()];
  const activeTerm = terms[0] ?? '';
  const occurrences: TodayEntry[] = [];
  let unplacedCount = 0;
  const date = classDate(now);
  const midnight = Date.parse(`${date}T00:00:00+08:00`);
  const nearbyDays = [-1, 0, 1].map(offset => {
    const day = new Date(taipei.getTime() + offset * DAY_MS);
    return { date: day.toISOString().slice(0, 10), weekday: day.getUTCDay() || 7 };
  });
  for (const original of rows.filter(row => termKey(row) === activeTerm)) {
    const [baseStart, baseEnd] = classMeetingTimes(original);
    const courseWeekday = original.dayOfWeek ?? 0;
    if (!Number.isInteger(courseWeekday) || courseWeekday < 1 || courseWeekday > 7
      || !isClock(baseStart) || !isClock(baseEnd) || baseStart >= baseEnd) {
      unplacedCount += 1;
      continue;
    }
    const exceptions = (original.classExceptions || []).filter(item => {
      try { return usableException(item); } catch { return false; }
    });
    const append = (row: TimetableRow, startTime: string, endTime: string,
      startDate: string, endDate = startDate, originalDate = startDate) => {
      const startAt = Date.parse(`${startDate}T${startTime}:00+08:00`);
      const endAt = Date.parse(`${endDate}T${endTime}:00+08:00`);
      if (startAt >= midnight + 2 * DAY_MS || endAt <= midnight - DAY_MS) return;
      occurrences.push({ row, originalDate, startAt, endAt });
    };
    for (const day of nearbyDays) {
      if (courseWeekday !== day.weekday) continue;
      const change = exceptions.find(item => item.originalDate === day.date);
      if (!change || change.kind === 'room') {
        append(change ? { ...original, location: change.location } : original, baseStart, baseEnd, day.date);
      }
    }
    for (const item of exceptions.filter(value => value.kind === 'move')) {
      append({ ...original, location: item.location ?? original.location },
        item.startTime!, item.endTime!, item.date!, item.endDate || item.date!, item.originalDate);
    }
  }
  const meetings = preferImportedMeetings(occurrences).sort(
    (a, b) => a.startAt - b.startAt || a.endAt - b.endAt || a.row.id.localeCompare(b.row.id),
  );
  const todayMeetings = meetings.filter(entry => entry.startAt < midnight + DAY_MS && entry.endAt > midnight);
  return { today: todayMeetings, unplacedCount };
}

/** Same current-term class expansion used by the Web calendar collector. */
export function currentTermClassCalendarMeetings(
  records: readonly unknown[], schoolId: string, now: Date,
): { classes: ClassMeeting[]; hasCurrentTerm: boolean; unplacedCount: number } {
  if (!Number.isFinite(now.getTime())) return { classes: [], hasCurrentTerm: false, unplacedCount: 0 };
  const year = String(rocSchoolYear(now));
  const semester = currentSemesterStartUtc(now).getUTCMonth() === 7 ? '1' : '2';
  const current = records.flatMap(value => {
    const row = asTimetableRow(value);
    if (!row || row.schoolId !== schoolId) return [];
    try {
      const term = courseTerm(row);
      if (term.academicYear === year && term.semester === semester) {
        return [{ ...row, academicYear: year, semester }];
      }
    } catch { /* unrecognized term cannot establish a class today */ }
    return [];
  });
  const day = buildPersonalToday(current, schoolId, now);
  return {
    classes: day.today.map(({ row, startAt, endAt }) => ({ id: row.id, title: row.title, startAt, endAt })),
    hasCurrentTerm: current.length > 0,
    unplacedCount: day.unplacedCount,
  };
}
