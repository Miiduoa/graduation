import type { AgentInsightKind, AgentInsightRecord } from './agentInsights';
import { agentWhen, readAgentNow, type AgentWorld } from './agentPerception';
import type { NotificationPreferences } from './notifications';

/**
 * The notification page lists four sources side by side: the account inbox the server writes,
 * what this device itself noticed (classes, coursework, orders…), the coursework this device read
 * that is still open, and nuni's finished replies. This file holds the pure parts shared by Web and
 * the app: which noticed things count as notifications, how open coursework and a finished reply
 * become one, and when a pop-up may show.
 */

export type NotificationCenterSource = 'device' | 'coursework' | 'assistant';

export type NotificationCenterRow = {
  /** Unique across sources: `device:<insight id>`, `work:<notice id>` or `assistant:<conversation id>`. */
  id: string;
  source: NotificationCenterSource;
  /** The insight id, the coursework notice id or the conversation id, for marking it read. */
  sourceId: string;
  /** One of the inbox notification types, so filters, labels and segments apply unchanged. */
  type: string;
  title: string;
  body: string;
  read: boolean;
  createdAt: string | null;
  href: string | null;
};

/**
 * Noticed kinds that belong on the notification page, and the inbox type each is filed under.
 * Left out on purpose: `notification` and `announcement` (already in the account inbox),
 * daily summaries, focus windows, habit check-ins, missing-data hints, and `work_done`.
 */
export const DEVICE_NOTIFICATION_TYPES: Readonly<Partial<Record<AgentInsightKind, string>>> = {
  class_soon: 'class_reminder',
  class_changed: 'class_reminder',
  schedule_changed: 'class_reminder',
  conflict: 'class_reminder',
  new_work: 'assignment',
  work_changed: 'assignment',
  deadline: 'assignment_due',
  deadline_overdue: 'assignment_due',
  deadline_cluster: 'assignment_due',
  feedback: 'feedback',
  order: 'order',
  timer: 'reminder',
  library: 'library_due',
  event_soon: 'event',
  watch_hit: 'reminder',
  reminder: 'reminder',
  errand: 'reminder',
};

/** Kinds whose pop-up follows the 上課提醒 switch. */
export const CLASS_REMINDER_KINDS: ReadonlySet<AgentInsightKind> = new Set([
  'class_soon',
  'class_changed',
  'schedule_changed',
  'conflict',
]);

function isoAt(value: number | null | undefined): string | null {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? new Date(value).toISOString() : null;
}

/** Active noticed things as notification rows; an insight the user has looked at counts as read. */
export function deviceNotificationRows(
  insights: readonly AgentInsightRecord[],
): NotificationCenterRow[] {
  const rows: NotificationCenterRow[] = [];
  for (const insight of insights) {
    const type = DEVICE_NOTIFICATION_TYPES[insight.kind];
    if (!type) continue;
    rows.push({
      id: `device:${insight.id}`,
      source: 'device',
      sourceId: insight.id,
      type,
      title: insight.title,
      body: insight.body,
      read: insight.state !== 'new',
      createdAt: isoAt(insight.raisedAt || insight.firstAt),
      href: insight.href,
    });
  }
  return rows;
}

/** Unseen noticed things worth a number on the bell; background notes ("fyi") wait until looked at. */
export function deviceNotificationBadgeCount(insights: readonly AgentInsightRecord[]): number {
  return insights.filter(
    (record) => record.state === 'new' && record.level !== 'fyi' && !!DEVICE_NOTIFICATION_TYPES[record.kind],
  ).length;
}

const DAY_MS = 24 * 60 * 60_000;
/** Open coursework due within this window is listed, even before it is close enough to be noticed. */
export const COURSEWORK_NOTICE_AHEAD_MS = 7 * DAY_MS;
/**
 * Overdue work the source still lists as open is listed for about a semester. Anything older is
 * left over from a past term, not something the user can still act on.
 */
export const COURSEWORK_NOTICE_OVERDUE_MAX_MS = 120 * DAY_MS;
/** Noticed kinds that already speak for one piece of coursework's deadline. */
const DEADLINE_KINDS: ReadonlySet<AgentInsightKind> = new Set(['deadline', 'deadline_overdue', 'deadline_cluster']);

/**
 * Open coursework read on this device as notification rows: everything overdue that the source still
 * lists, and everything due within a week. The attention layer only raises a deadline three days
 * ahead and an overdue item for a week, so without these rows a 38-day-old open assignment that the
 * homepage shows would be missing from the notification page. Work already raised by a deadline
 * insight is left to that insight's row. A notice moves from "due" to "overdue" once, so it comes
 * back unread when its deadline passes.
 */
export function courseworkNotificationRows(
  world: AgentWorld | null | undefined,
  now: number,
  options: {
    /** Notice ids (`sourceId`) the user has read on this device. */
    read?: ReadonlySet<string>;
    /** Active noticed things; work they already raise a deadline for is skipped. */
    insights?: readonly AgentInsightRecord[];
  } = {},
): NotificationCenterRow[] {
  if (!world || !Number.isFinite(now) || now <= 0) return [];
  const covered = new Set<string>();
  for (const insight of options.insights ?? []) {
    if (DEADLINE_KINDS.has(insight.kind)) for (const id of insight.signalIds) covered.add(id);
  }
  const rows: NotificationCenterRow[] = [];
  for (const signal of readAgentNow(world, now).openWork) {
    const due = signal.dueAt;
    if (due === null || covered.has(signal.id)) continue;
    const overdue = due <= now;
    if (overdue ? now - due > COURSEWORK_NOTICE_OVERDUE_MAX_MS : due - now > COURSEWORK_NOTICE_AHEAD_MS) continue;
    // "不可補交" (late work not accepted) must not read as "可補交".
    const late = /(?:^|[^不])可補交/u.test(signal.detail);
    const when = agentWhen(due, now);
    const sourceId = `${signal.id}:${overdue ? 'overdue' : 'due'}`;
    rows.push({
      id: `work:${sourceId}`,
      source: 'coursework',
      sourceId,
      type: 'assignment_due',
      title: overdue ? `已過截止：${signal.title}` : `${when} 截止：${signal.title}`,
      body: [
        signal.context,
        overdue ? `${when} 截止` : '',
        overdue ? (late ? '仍可補交' : '還列在待繳，請確認能否補交') : late ? '可補交' : '',
      ]
        .filter(Boolean)
        .join(' · '),
      read: options.read?.has(sourceId) ?? false,
      // An overdue notice dates from the deadline; an upcoming one from when it came within a week.
      createdAt: isoAt(overdue ? due : due - COURSEWORK_NOTICE_AHEAD_MS),
      href: signal.href,
    });
  }
  return rows;
}

export type AssistantReplyNotice = {
  /** One notice per conversation: a newer reply in the same conversation replaces it. */
  conversationId: string;
  /** The question the reply answers, shortened. */
  title: string;
  /** The start of the reply. */
  body: string;
  href: string;
  at: number;
  read: boolean;
};

export const ASSISTANT_REPLY_NOTICE_MAX = 30;
const PREVIEW_MAX = 80;

/** One plain line from a reply or a question: markdown marks dropped, whitespace folded, shortened. */
export function assistantNoticePreview(text: string, max = PREVIEW_MAX): string {
  const plain = text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_>#|~]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const chars = Array.from(plain);
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : plain;
}

function isNotice(value: unknown): value is AssistantReplyNotice {
  if (!value || typeof value !== 'object') return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.conversationId === 'string' &&
    row.conversationId.length > 0 &&
    typeof row.title === 'string' &&
    typeof row.body === 'string' &&
    typeof row.href === 'string' &&
    typeof row.at === 'number' &&
    Number.isFinite(row.at) &&
    typeof row.read === 'boolean'
  );
}

/** Stored notices, keeping only well-formed ones, newest first. */
export function parseAssistantReplyNotices(value: unknown): AssistantReplyNotice[] {
  if (!Array.isArray(value)) return [];
  return value
    .filter(isNotice)
    .sort((a, b) => b.at - a.at)
    .slice(0, ASSISTANT_REPLY_NOTICE_MAX);
}

/** Add a finished reply, replacing an older notice from the same conversation. */
export function recordAssistantReplyNotice(
  list: readonly AssistantReplyNotice[],
  notice: Omit<AssistantReplyNotice, 'read'> & { read?: boolean },
): AssistantReplyNotice[] {
  const next: AssistantReplyNotice = {
    conversationId: notice.conversationId,
    title: assistantNoticePreview(notice.title, 40) || '問 nuni',
    body: assistantNoticePreview(notice.body),
    href: notice.href,
    at: notice.at,
    read: notice.read === true,
  };
  return [next, ...list.filter((row) => row.conversationId !== notice.conversationId)]
    .sort((a, b) => b.at - a.at)
    .slice(0, ASSISTANT_REPLY_NOTICE_MAX);
}

/** Mark some (or, with no ids, all) notices read. Returns the same array when nothing changed. */
export function markAssistantReplyNoticesRead(
  list: readonly AssistantReplyNotice[],
  conversationIds?: readonly string[],
): readonly AssistantReplyNotice[] {
  const ids = conversationIds ? new Set(conversationIds) : null;
  if (!list.some((row) => !row.read && (!ids || ids.has(row.conversationId)))) return list;
  return list.map((row) => (!row.read && (!ids || ids.has(row.conversationId)) ? { ...row, read: true } : row));
}

export function assistantReplyRows(list: readonly AssistantReplyNotice[]): NotificationCenterRow[] {
  return list.map((row) => ({
    id: `assistant:${row.conversationId}`,
    source: 'assistant',
    sourceId: row.conversationId,
    type: 'assistant_reply',
    title: row.title,
    body: row.body,
    read: row.read,
    createdAt: isoAt(row.at),
    href: row.href,
  }));
}

type Dated = { createdAt: string | null };

function datedMs(row: Dated): number {
  const ms = row.createdAt ? Date.parse(row.createdAt) : NaN;
  return Number.isFinite(ms) ? ms : 0;
}

/** Newest first; undated rows last. Stable for equal times. */
export function sortNotificationRows<T extends Dated>(rows: readonly T[]): T[] {
  return rows
    .map((row, index) => ({ row, index, at: datedMs(row) }))
    .sort((a, b) => b.at - a.at || a.index - b.index)
    .map((entry) => entry.row);
}

/** The bell's number: everything unread from every source, shown as 99+ past 99. */
export function notificationBadgeLabel(count: number): string | null {
  if (!Number.isFinite(count) || count <= 0) return null;
  return count > 99 ? '99+' : String(Math.floor(count));
}

function minutesOf(value: string): number | null {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** Whether `now` falls inside the quiet hours, read on the Taipei clock like the server does. */
export function inNotificationQuietHours(
  preferences: Pick<NotificationPreferences, 'quietHoursEnabled' | 'quietHoursStart' | 'quietHoursEnd'>,
  now: number,
): boolean {
  if (!preferences.quietHoursEnabled) return false;
  const start = minutesOf(preferences.quietHoursStart);
  const end = minutesOf(preferences.quietHoursEnd);
  if (start === null || end === null || start === end) return false;
  const taipei = new Date(now + 8 * 60 * 60_000);
  const minute = taipei.getUTCHours() * 60 + taipei.getUTCMinutes();
  return start < end ? minute >= start && minute < end : minute >= start || minute < end;
}

export type NotificationPopupKind = 'classReminders' | 'assistantReplies';

/**
 * Whether this device may pop up a notice of that kind now. The notification page lists it either
 * way; the switches and quiet hours only decide the interruption.
 */
export function notificationPopupAllowed(
  preferences: Pick<
    NotificationPreferences,
    'enabled' | 'classReminders' | 'assistantReplies' | 'quietHoursEnabled' | 'quietHoursStart' | 'quietHoursEnd'
  >,
  kind: NotificationPopupKind,
  now: number,
): boolean {
  return preferences.enabled && preferences[kind] !== false && !inNotificationQuietHours(preferences, now);
}
