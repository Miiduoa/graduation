import { currentSemesterStartUtc, rocSchoolYear } from './campusAnnouncementQuality';
import { courseScope } from './courseAccess';
import { buildPersonalToday } from './imports/today';
import type { ClassCalendarWindow } from './classCalendarOverlapQuestion';
import { PERSONAL_IMPORT_MAX_ID_LENGTH, type PersonalImportRecord } from './imports/types';
import { validatePersonalImportRow } from './imports/validation';
import { formatClock } from './pickNextAction';
import { classDate } from './timetable/classExceptions';

type ClassMeeting = { id: string; title: string; startAt: number; endAt: number };

export type ClassCalendarOverlap = {
  classId: string;
  classTitle: string;
  eventId: string;
  eventTitle: string;
  startAt: number;
  endAt: number;
};

/** The general timetable can display an older saved term. Only today's term can produce a nudge. */
export function currentTermClassCalendarMeetings(
  records: readonly PersonalImportRecord[], schoolId: string, now: Date,
) {
  if (!Number.isFinite(now.getTime())) return { classes: [], hasCurrentTerm: false, unplacedCount: 0 };
  const year = String(rocSchoolYear(now));
  const semester = currentSemesterStartUtc(now).getUTCMonth() === 7 ? '1' : '2';
  const current = records.flatMap((row) => {
    if (row.kind !== 'timetable' || row.schoolId !== schoolId) return [];
    try {
      const term = courseScope(row);
      if (term.academicYear === year && term.semester === semester) {
        return [{ ...row, academicYear: year, semester }];
      }
    } catch {
      // A timetable without a recognized term cannot establish a class today.
    }
    return [];
  });
  const day = buildPersonalToday(current, { schoolId, now });
  return {
    classes: day.today.map(({ row, startAt, endAt }) => ({ id: row.id, title: row.title, startAt, endAt })),
    hasCurrentTerm: current.length > 0,
    unplacedCount: day.unplacedCount,
  };
}

type TimedEvent = { row: PersonalImportRecord; start: number; end: number };
const DAY_MS = 86_400_000;

function timedEvents(records: readonly PersonalImportRecord[], schoolId: string): TimedEvent[] {
  const result: TimedEvent[] = [];
  for (const row of records) {
    if (row.kind !== 'events' || row.schoolId !== schoolId || row.allDay) continue;
    if (validatePersonalImportRow(row).some(issue => issue.severity === 'error')) continue;
    const start = Date.parse(`${row.date}T${row.startTime}:00+08:00`);
    const end = Date.parse(`${row.endDate || row.date}T${row.endTime}:00+08:00`);
    if (start < end) result.push({ row, start, end });
  }
  return result;
}

function dayOverlaps(classes: readonly ClassMeeting[], events: readonly TimedEvent[], nowMs: number) {
  const dayStart = Date.parse(classDate(new Date(nowMs)) + 'T00:00:00+08:00');
  const dayEnd = dayStart + DAY_MS;
  const overlaps: ClassCalendarOverlap[] = [];
  for (const { row: event, start: eventStart, end: eventEnd } of events) {
    if (eventStart >= dayEnd || eventEnd <= nowMs) continue;
    for (const meeting of classes) {
      const startAt = Math.max(dayStart, meeting.startAt, eventStart);
      const endAt = Math.min(dayEnd, meeting.endAt, eventEnd);
      if (startAt < endAt && endAt > nowMs) {
        overlaps.push({
          classId: meeting.id, classTitle: meeting.title, eventId: event.id, eventTitle: event.title,
          startAt, endAt,
        });
      }
    }
  }
  return overlaps.sort((a, b) => a.startAt - b.startAt || a.endAt - b.endAt ||
    a.eventId.localeCompare(b.eventId) || a.classId.localeCompare(b.classId));
}

/** Intersect confirmed meeting times with timed events in the same owner's calendar. */
export function findClassCalendarOverlaps(
  classes: readonly ClassMeeting[], records: readonly PersonalImportRecord[], schoolId: string, nowMs: number,
): ClassCalendarOverlap[] {
  if (!classes.length || !Number.isFinite(nowMs)) return [];
  return dayOverlaps(classes, timedEvents(records, schoolId), nowMs);
}

function* classCalendarDays(
  timetable: readonly PersonalImportRecord[], events: readonly TimedEvent[],
  schoolId: string, now: Date, window: ClassCalendarWindow, overlapsOnly = false,
) {
  if (!Number.isFinite(now.getTime())) return;
  const midnight = Date.parse(classDate(now) + 'T00:00:00+08:00');
  const first = window === 'tomorrow' ? 1 : window === 'dayAfterTomorrow' ? 2 : 0;
  const last = window === 'nextSevenDays' ? 6 : first;
  for (let offset = first; offset <= last; offset++) {
    const since = offset === 0 ? now.getTime() : midnight + offset * DAY_MS;
    const end = midnight + (offset + 1) * DAY_MS;
    const candidates = events.filter(event => event.start < end && event.end > since);
    if (overlapsOnly && !candidates.length) continue;
    const day = currentTermClassCalendarMeetings(timetable, schoolId, new Date(since));
    yield { ...day, overlaps: dayOverlaps(day.classes, candidates, since) };
  }
}

/** First actionable overlap from now through the end of the seventh Taipei calendar day. */
export function nextClassCalendarOverlap(
  timetable: readonly PersonalImportRecord[], records: readonly PersonalImportRecord[], schoolId: string, now: Date,
): ClassCalendarOverlap | undefined {
  const events = timedEvents(records, schoolId).filter(({ row }) =>
    row.id.length > 0 && row.id.length <= PERSONAL_IMPORT_MAX_ID_LENGTH);
  if (!events.length) return;
  for (const day of classCalendarDays(timetable, events, schoolId, now, 'nextSevenDays', true)) {
    if (day.overlaps.length) return day.overlaps[0];
  }
}

/** Home and chat use the same occurrence dates, single-class exceptions and intersection boundaries. */
export function formatClassCalendarOverlapAnswer(
  records: readonly PersonalImportRecord[], schoolId: string, now: Date, deviceLabel: '這台手機' | '這個瀏覽器',
  window: ClassCalendarWindow,
) {
  const events = records.filter(row => row.kind === 'events' && row.schoolId === schoolId);
  const days = Array.from(classCalendarDays(records, timedEvents(events, schoolId), schoolId, now, window));
  const overlaps = days.flatMap(day => day.overlaps);
  const missingTerm = days.some(day => !day.hasCurrentTerm);
  const unplacedCount = Math.max(0, ...days.map(day => day.unplacedCount));
  const period = { today: '今天進行中或接下來', tomorrow: '明天', dayAfterTomorrow: '後天', nextSevenDays: '從今天起七天內' }[window];
  const lines: string[] = [];
  if (missingTerm) lines.push(window === 'today'
    ? '還沒有可核對的本學期課表。請先匯入課表，或確認已保存課程的學年與學期。'
    : '部分或全部查詢日期缺少對應學期的課表，無法完整核對。');
  if (!events.length) lines.push('還沒有可核對的個人行程。你可以在個人行事曆新增或匯入行程。');
  if (overlaps.length) {
    lines.push(period + '的重疊時段（台灣時間）：');
    for (const row of overlaps.slice(0, 3)) {
      const date = window === 'today' ? '' : classDate(new Date(row.startAt)) + ' ';
      lines.push(`• ${date}${formatClock(row.startAt)}–${formatClock(row.endAt)}  「${row.classTitle}」和「${row.eventTitle}」`);
    }
    if (overlaps.length > 3) lines.push(`另有 ${overlaps.length - 3} 個重疊時段，可在課表與個人行事曆核對。`);
  } else if (days.length && !missingTerm && events.length) {
    lines.push(period + '的已知課程，和有起訖時間的個人行程沒有重疊。');
  }
  if (unplacedCount) lines.push(window === 'today' ? `有 ${unplacedCount} 筆本學期課程缺少可判定的上課時間，未列入比對。`
    : '部分課程缺少可判定的上課時間，未列入比對。');
  lines.push(`根據${deviceLabel}裡目前帳號與校園的課表及個人行事曆。全天事項沒有指定時段，已略過。`);
  return { content: lines.join('\n'), overlaps };
}
