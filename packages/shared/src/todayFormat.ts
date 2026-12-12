/**
 * 今天 (2026.12 redesign) formatting helpers shared by mobile and web.
 * All dates are read in Taipei wall time.
 */
import type { PersonalImportRecord } from './imports/types';
import { taipeiCalendarDayDiff, TODAY_COPY } from './pickNextAction';
import { parseTaipeiInstant, taipeiParts } from './taipeiTime';

const WEEKDAY_NAMES = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];
const pad = (value: number) => String(value).padStart(2, '0');

/** 「12 月 11 日・星期五」. */
export function formatTodayTitleDate(now: Date): string {
  const parts = taipeiParts(now);
  if (!parts) return '';
  const weekday = new Date(now.getTime() + 8 * 3_600_000).getUTCDay();
  return `${parts.month} 月 ${parts.day} 日・${WEEKDAY_NAMES[weekday]}`;
}

/** 「HH:mm」 in Taipei time. */
export function formatTaipeiClock(value: number): string {
  const parts = taipeiParts(value);
  return parts ? `${pad(parts.hour24)}:${pad(parts.minute)}` : '';
}

/**
 * Deadline line for the next-action card:
 * 今晚 HH:mm 截止 (today, from 18:00), 今天 HH:mm 截止, 明天 HH:mm 截止, M/D HH:mm 截止;
 * overdue reads 已逾期 N 天 (or 已逾期 the same day); a missing deadline reads 未設截止時間.
 */
export function formatNextActionDueLine(dueAt: number | null, now: Date): string {
  if (dueAt === null) return '未設截止時間';
  if (!Number.isFinite(dueAt)) return '';
  const nowMs = now.getTime();
  const days = taipeiCalendarDayDiff(nowMs, dueAt);
  const parts = taipeiParts(dueAt);
  if (days === null || !parts) return '';
  if (dueAt < nowMs) {
    const late = -days;
    return late >= 1 ? TODAY_COPY.overdueDays(late) : TODAY_COPY.overdue;
  }
  const clock = `${pad(parts.hour24)}:${pad(parts.minute)}`;
  if (days === 0) return `${parts.hour24 >= 18 ? '今晚' : '今天'} ${clock} 截止`;
  if (days === 1) return `明天 ${clock} 截止`;
  return `${parts.month}/${parts.day} ${clock} 截止`;
}

/** Status for a coursework row in the 待處理 table. Plain text when no pill applies. */
export type TodoStatusCell =
  | { kind: 'pill'; label: '待繳交'; tone: 'warning' }
  | { kind: 'pill'; label: '準備中'; tone: 'brand' }
  | { kind: 'pill'; label: '已逾期'; tone: 'danger' }
  | { kind: 'text'; label: '未開始' };

export function todoStatusCell(
  todo: { dueAt: number | null; started?: boolean },
  now: Date,
): TodoStatusCell {
  const nowMs = now.getTime();
  if (todo.dueAt !== null && Number.isFinite(todo.dueAt)) {
    if (todo.dueAt < nowMs) return { kind: 'pill', label: '已逾期', tone: 'danger' };
    if (todo.dueAt - nowMs <= 24 * 3_600_000) return { kind: 'pill', label: '待繳交', tone: 'warning' };
  }
  if (todo.started) return { kind: 'pill', label: '準備中', tone: 'brand' };
  return { kind: 'text', label: '未開始' };
}

export type TodayPersonalEvent = {
  id: string;
  title: string;
  startAt: number;
  endAt: number;
  location: string;
  ongoing: boolean;
};

const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

/**
 * Personal calendar events (kind `events`) of this school that are ongoing or still
 * to start today, in start order. All-day and malformed rows are left out.
 */
export function todayPersonalEvents(
  records: readonly PersonalImportRecord[],
  schoolId: string,
  now: Date,
): TodayPersonalEvent[] {
  const parts = taipeiParts(now);
  if (!parts) return [];
  const today = `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
  const nowMs = now.getTime();
  const rows: TodayPersonalEvent[] = [];
  for (const row of records) {
    if (row.kind !== 'events' || row.allDay || row.schoolId !== schoolId || row.date !== today) continue;
    if (!row.title?.trim() || !CLOCK.test(row.startTime ?? '') || !CLOCK.test(row.endTime ?? '')) continue;
    const startAt = parseTaipeiInstant(`${today}T${row.startTime}:00`);
    const endDay = row.endDate && /^\d{4}-\d{2}-\d{2}$/.test(row.endDate) ? row.endDate : today;
    const endAt = parseTaipeiInstant(`${endDay}T${row.endTime}:00`);
    if (startAt === null || endAt === null || endAt <= startAt || endAt <= nowMs) continue;
    rows.push({
      id: row.id,
      title: row.title.trim(),
      startAt,
      endAt,
      location: row.location?.trim() ?? '',
      ongoing: startAt <= nowMs,
    });
  }
  return rows.sort((a, b) => a.startAt - b.startAt || a.id.localeCompare(b.id));
}

/** 「15:00–16:00・圖書館」. */
export function formatEventMeta(event: { startAt: number; endAt: number; location: string }): string {
  const time = `${formatTaipeiClock(event.startAt)}–${formatTaipeiClock(event.endAt)}`;
  return event.location ? `${time}・${event.location}` : time;
}

/** 「主顧樓 306・至 12:00」, or 「至 12:00」 without a room. */
export function formatClassPlaceMeta(location: string, endAt: number): string {
  const end = `至 ${formatTaipeiClock(endAt)}`;
  const place = location.trim();
  return place ? `${place}・${end}` : end;
}
