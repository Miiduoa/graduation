import { notificationCampusLabel } from './notificationListFilter';
import type { StatusPillTone } from './statusPill';
import { parseTaipeiInstant, taipeiDayKey, taipeiParts } from './taipeiTime';

const DAY_MS = 24 * 60 * 60 * 1000;

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

/** Firestore Timestamp, Date, ISO string or epoch ms → epoch ms (null when unusable). */
export function notificationCreatedMs(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const stamp = value as { toDate?: () => Date; toMillis?: () => number };
  if (typeof stamp.toMillis === 'function') {
    const ms = stamp.toMillis();
    return Number.isFinite(ms) ? ms : null;
  }
  if (typeof stamp.toDate === 'function') {
    const ms = stamp.toDate().getTime();
    return Number.isFinite(ms) ? ms : null;
  }
  if (value instanceof Date || typeof value === 'number' || typeof value === 'string') {
    return parseTaipeiInstant(value);
  }
  return null;
}

/** Day group heading in Taipei time: 今天 / 昨天 / M/D. */
export function notificationDayLabel(ms: number | null, now: number): string {
  if (ms === null) return '較早';
  const key = taipeiDayKey(ms);
  if (key === taipeiDayKey(now)) return '今天';
  if (key === taipeiDayKey(now - DAY_MS)) return '昨天';
  const parts = taipeiParts(ms);
  return parts ? `${parts.month}/${parts.day}` : '較早';
}

/** Card time: same Taipei day HH:mm, otherwise M/D HH:mm. */
export function notificationTimeLabel(ms: number | null, now: number): string {
  if (ms === null) return '';
  const parts = taipeiParts(ms);
  if (!parts) return '';
  const clock = `${pad(parts.hour24)}:${pad(parts.minute)}`;
  return taipeiDayKey(ms) === taipeiDayKey(now) ? clock : `${parts.month}/${parts.day} ${clock}`;
}

/** Groups rows by Taipei day, keeping the incoming (newest-first) order. */
export function groupNotificationsByDay<T extends { createdAt?: unknown }>(
  rows: readonly T[],
  now: number,
): Array<{ key: string; label: string; rows: T[] }> {
  const groups = new Map<string, { key: string; label: string; rows: T[] }>();
  for (const row of rows) {
    const ms = notificationCreatedMs(row.createdAt);
    const label = notificationDayLabel(ms, now);
    const key = (ms !== null && taipeiDayKey(ms)) || 'unknown';
    const group = groups.get(key) ?? { key, label, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  return [...groups.values()];
}

function text(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

/** Source shown before the time: course name, shop or school — never an invented label. */
export function notificationSource(row: {
  schoolId?: unknown;
  data?: Record<string, unknown> | null;
}): string {
  const data = row.data ?? {};
  const named =
    text(data.courseName) ||
    text(data.groupName) ||
    text(data.shopName) ||
    text(data.storeName) ||
    text(data.merchantName);
  if (named) return named;
  const schoolId = text(data.schoolId) || text(row.schoolId);
  return schoolId ? notificationCampusLabel({ schoolId }) : '';
}

export type NotificationPill = { label: string; tone: StatusPillTone };

const ASSIGNMENT_TYPES = new Set(['assignment', 'assignment_due', 'homework']);

/**
 * Status pill for a notification card. Domain states only when the payload says so
 * explicitly (未繳交 → 待繳交, order ready → 待取餐); otherwise unread → 未讀, read → none.
 */
export function notificationStatusPill(
  row: { type: string; data?: Record<string, unknown> | null },
  unread: boolean,
): NotificationPill | null {
  if (!unread) return null;
  const data = row.data ?? {};
  if (
    ASSIGNMENT_TYPES.has(row.type) &&
    (data.submitted === false || text(data.submissionStatus) === 'unsubmitted')
  ) {
    return { label: '待繳交', tone: 'warning' };
  }
  if (
    row.type === 'order' &&
    (text(data.status) === 'ready' || text(data.orderStatus) === 'ready')
  ) {
    return { label: '待取餐', tone: 'warning' };
  }
  return { label: '未讀', tone: 'brand' };
}
