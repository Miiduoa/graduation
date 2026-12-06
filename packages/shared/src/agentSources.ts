import {
  agentCompareCodeUnits,
  agentPlainText,
  agentSignal,
  agentSignalsFromFeedback,
  agentSignalsFromTasks,
  type AgentCoverageStatus,
  type AgentSignal,
  type AgentWorldPart,
} from './agentPerception';
import type { DormWorkspace } from './dormitory';
import type { TodaySnapshot } from './todaySnapshot';

/**
 * Adapters from data the apps already hold to the assistant's signals.
 *
 * Like the rest of the perception layer these are pure: the app reads its own
 * stores and feeds, and passes the rows in. A part that cannot be judged yet
 * (still loading) is simply not returned, so what was known before is kept.
 */

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

type SnapshotInput = Pick<TodaySnapshot, 'tasks' | 'recentFeedback' | 'unreadCount' | 'sources'>;
type SourceRow = TodaySnapshot['sources'][number];

const DEFAULT_INBOX_HREF = '/messages?view=unread';

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function finiteNumber(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

/** Rows come from caches and storage that may be stale or hand-edited; keep only objects. */
function objects<T>(value: unknown): T[] {
  return Array.isArray(value) ? (value.filter(isObject) as T[]) : [];
}

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const LOCAL_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?$/;

function realDate(year: string, month: string, date: string): boolean {
  // Date.parse rolls "02-30" over to March; a typo must not become another day.
  const check = new Date(Date.UTC(Number(year), Number(month) - 1, Number(date)));
  return (
    check.getUTCFullYear() === Number(year) &&
    check.getUTCMonth() === Number(month) - 1 &&
    check.getUTCDate() === Number(date)
  );
}

/**
 * A timestamp as written by a campus feed. Strings without a zone are Taipei
 * time: `Date.parse` would read them in the device's own zone (or UTC for a
 * bare date), so two devices would disagree about the same announcement.
 */
function parseTaipeiInstant(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const text = value.trim();
  if (!text || text.length > 64) return null;
  const dateOnly = ISO_DATE.exec(text);
  if (dateOnly) {
    if (!realDate(dateOnly[1], dateOnly[2], dateOnly[3])) return null;
    return finiteNumber(Date.parse(`${text}T00:00:00+08:00`));
  }
  const local = LOCAL_DATE_TIME.exec(text);
  if (local) {
    if (!realDate(local[1], local[2], local[3])) return null;
    return finiteNumber(Date.parse(`${text.replace(' ', 'T')}+08:00`));
  }
  // Only full ISO stamps with an explicit zone otherwise; free-form text parses differently per engine.
  const zoned = /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/i.exec(text);
  if (!zoned || !realDate(zoned[1], zoned[2], zoned[3])) return null;
  return finiteNumber(Date.parse(text));
}

/** The end of a resident-entered YYYY-MM-DD day, or null for anything else. */
function taipeiDayEnd(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const match = ISO_DATE.exec(value);
  if (!match || !realDate(match[1], match[2], match[3])) return null;
  return finiteNumber(Date.parse(`${value}T23:59:00+08:00`));
}

/**
 * Coursework, teacher feedback and the unread count from the merged home
 * snapshot. `checkedAt` is the oldest successful read among its sources, so a
 * stale half is never presented as fresh.
 */
export function agentPartsFromTodaySnapshot(
  snapshot: SnapshotInput,
  options: { inboxHref?: string | null } = {},
): AgentWorldPart[] {
  const input: Partial<SnapshotInput> = isObject(snapshot) ? snapshot : {};
  // A corrupt stored snapshot is not evidence that no account is connected; keep what was known.
  if (!Array.isArray(input.sources)) return [];
  const rawSources: unknown[] = input.sources;
  const sources = objects<SourceRow>(rawSources);
  if (!rawSources.length) {
    return [
      { domain: 'coursework', status: 'missing', note: 'not_connected', signals: [] },
      { domain: 'feedback', status: 'missing', note: 'not_connected', signals: [] },
    ];
  }
  // Garbage-only health rows say nothing about what was read; keep what was known.
  if (!sources.length) return [];
  const readAt = (source: SourceRow) => parseTaipeiInstant(source.updatedAt);
  const failed = (source: SourceRow) => !source.loading && Boolean(source.error);
  const read = sources.filter((source) => readAt(source) !== null);
  // Only the school account has an inbox to count; a platform-only session reports none, not zero.
  const school = sources.find((source) => source.source === 'school');
  if (!read.length) {
    // Nothing has come back yet: say nothing while anything is loading, "unavailable" once every source failed.
    if (!sources.every(failed)) return [];
    const parts: AgentWorldPart[] = [
      { domain: 'coursework', status: 'unavailable', signals: [] },
      { domain: 'feedback', status: 'unavailable', signals: [] },
    ];
    if (school) parts.push({ domain: 'notification', status: 'unavailable', signals: [] });
    return parts;
  }
  const complete = read.length === sources.length && sources.every((source) => !source.error && !source.partialError);
  const status: AgentCoverageStatus = complete ? 'ready' : 'partial';
  // A loop, not Math.min(...spread): a huge corrupt list would overflow the call stack.
  let checkedAt = Infinity;
  for (const source of read) checkedAt = Math.min(checkedAt, readAt(source)!);
  const parts: AgentWorldPart[] = [
    { domain: 'coursework', status, checkedAt, signals: agentSignalsFromTasks(objects(input.tasks)) },
    { domain: 'feedback', status, checkedAt, signals: agentSignalsFromFeedback(objects(input.recentFeedback)) },
  ];
  if (!school) return parts;
  const inboxReadAt = readAt(school);
  if (inboxReadAt === null) {
    // Still loading: keep the last count. Failed: say so, so the old count is carried, not zeroed.
    if (failed(school)) parts.push({ domain: 'notification', status: 'unavailable', signals: [] });
    return parts;
  }
  const count = input.unreadCount;
  if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) {
    // An unreadable count is not "nothing unread".
    parts.push({ domain: 'notification', status: 'unavailable', signals: [] });
    return parts;
  }
  const requested = isObject(options) ? options.inboxHref : undefined;
  const unread = agentSignalFromUnread(count, requested === undefined ? DEFAULT_INBOX_HREF : requested);
  parts.push({
    domain: 'notification',
    status: school.error || school.partialError ? 'partial' : 'ready',
    checkedAt: inboxReadAt,
    signals: unread ? [unread] : [],
  });
  return parts;
}

/** One standing item for "you have unread notifications"; the count is in the title only. */
export function agentSignalFromUnread(count: number, href: string | null = DEFAULT_INBOX_HREF): AgentSignal | null {
  if (typeof count !== 'number' || !Number.isFinite(count) || count < 1) return null;
  const whole = Math.trunc(count);
  return agentSignal({
    domain: 'notification',
    key: 'unread',
    kind: 'unread',
    title: whole > 999 ? '999+ 則未讀通知' : `${whole} 則未讀通知`,
    detail: '在通知匣裡還沒讀',
    href,
    state: 'open',
  });
}

export type AgentAnnouncementRow = {
  id: string;
  title: string;
  publishedAt?: string | null;
  summary?: string | null;
  office?: string | null;
  source?: string | null;
  category?: string | null;
};

const ANNOUNCEMENT_DAYS = 30;
const ANNOUNCEMENT_LIMIT = 60;

function clampOption(value: unknown, fallback: number, min: number, max: number): number {
  const number = finiteNumber(value);
  return number === null ? fallback : Math.max(min, Math.min(max, Math.floor(number)));
}

/** The announcement page path, or null when the id cannot be one path segment. */
function announcementHref(id: string): string | null {
  // An id with "/" would be split into another route by the router, and "." or ".." are
  // dot segments that URL resolution removes (encodeURIComponent leaves dots alone).
  if (id.includes('/') || id === '.' || id === '..') return null;
  try {
    return `/announcements/${encodeURIComponent(id)}`;
  } catch {
    // Unpaired surrogate: not a real announcement id.
    return null;
  }
}

function copyText(row: AgentAnnouncementRow): string {
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  return JSON.stringify([text(row.title), text(row.summary), text(row.office), text(row.source), text(row.category)]);
}

/**
 * Public campus announcements, already filtered for the student feed.
 * The newest come first; items older than `days` are left out so an old feed
 * is never reported as news.
 */
export function agentSignalsFromAnnouncements(
  rows: readonly AgentAnnouncementRow[],
  options: { now: number; days?: number; limit?: number },
): AgentSignal[] {
  const opts: Partial<typeof options> = isObject(options) ? options : {};
  const now = finiteNumber(opts.now);
  if (now === null) return [];
  const since = now - clampOption(opts.days, ANNOUNCEMENT_DAYS, 1, 120) * DAY;
  const limit = clampOption(opts.limit, ANNOUNCEMENT_LIMIT, 1, 100);
  const dated = objects<AgentAnnouncementRow>(rows)
    .flatMap((row) => {
      if (typeof row.id !== 'string' || !row.id) return [];
      const href = announcementHref(row.id);
      const publishedAt = parseTaipeiInstant(row.publishedAt);
      if (!href || publishedAt === null || publishedAt < since || publishedAt > now + DAY) return [];
      return [{ row, href, publishedAt }];
    })
    // Code-unit tie-break: localeCompare depends on the runtime's ICU data. Two copies of one id
    // at the same instant are ordered by their text, so the copy kept never depends on input order.
    .sort(
      (a, b) =>
        b.publishedAt - a.publishedAt ||
        agentCompareCodeUnits(a.row.id, b.row.id) ||
        agentCompareCodeUnits(copyText(a.row), copyText(b.row)),
    );
  const seen = new Set<string>();
  const signals: AgentSignal[] = [];
  for (const { row, href, publishedAt } of dated) {
    if (signals.length >= limit) break;
    if (seen.has(row.id)) continue;
    const signal = agentSignal({
      domain: 'announcement',
      key: `a.${row.id}`,
      kind: 'announcement',
      title: row.title,
      detail: agentPlainText(row.summary, 160),
      context: agentPlainText(row.office || row.source || row.category || '', 40),
      href,
      state: 'info',
      publishedAt,
    });
    // Only a readable copy claims the id: a broken newest copy must not hide an older readable one.
    if (!signal) continue;
    seen.add(row.id);
    signals.push(signal);
  }
  return signals;
}

type DormInput = Pick<DormWorkspace, 'parcels' | 'laundryEndAt' | 'milestones'>;

/**
 * What the resident wrote in their own dormitory notebook on this device:
 * the laundry timer, parcels not collected yet, and dates they set.
 * These are the user's notes, not school records.
 */
export function agentSignalsFromDormitory(workspace: DormInput, options: { now: number }): AgentSignal[] {
  const input: Partial<DormInput> = isObject(workspace) ? workspace : {};
  // Without a clock, the timer and the "long past" cut cannot be judged; parcels need no clock.
  const now = isObject(options) ? finiteNumber(options.now) : null;
  const signals: AgentSignal[] = [];
  // A copied or hand-edited notebook can repeat an id; the first copy wins, as the notebook lists it.
  const ids = new Set<string>();
  const push = (signal: AgentSignal | null) => {
    if (!signal || ids.has(signal.id)) return;
    ids.add(signal.id);
    signals.push(signal);
  };
  const end = finiteNumber(input.laundryEndAt);
  if (now !== null && end !== null && end > now - 2 * HOUR && end < now + DAY) {
    push(
      agentSignal({
        domain: 'dormitory',
        // The minute, so a timer re-saved a few seconds off is still the same load of laundry.
        key: `laundry.${Math.trunc(end / MINUTE)}`,
        kind: 'timer',
        title: '洗衣',
        detail: '你設定的洗衣計時',
        href: '/dormitory',
        state: 'active',
        endsAt: end,
      }),
    );
  }
  for (const parcel of objects<DormInput['parcels'][number]>(input.parcels)) {
    // Without an id there is nothing stable to call the parcel across reads.
    if (parcel.collected || typeof parcel.id !== 'string' || !parcel.id) continue;
    push(
      agentSignal({
        domain: 'dormitory',
        key: `parcel.${parcel.id}`,
        kind: 'parcel',
        title: parcel.title,
        place: parcel.pickupPoint,
        detail: '你記下的待領包裹',
        href: '/dormitory',
        state: 'open',
        dueAt: taipeiDayEnd(parcel.dueDate),
      }),
    );
  }
  if (now === null) return signals;
  for (const milestone of objects<DormInput['milestones'][number]>(input.milestones)) {
    if (milestone.completed || typeof milestone.id !== 'string' || !milestone.id) continue;
    const dueAt = taipeiDayEnd(milestone.dueDate);
    if (dueAt === null || dueAt < now - 7 * DAY) continue;
    push(
      agentSignal({
        domain: 'dormitory',
        key: `date.${milestone.id}`,
        kind: 'milestone',
        title: milestone.title,
        detail: '你記下的宿舍日期',
        href: '/dormitory',
        state: 'open',
        dueAt,
      }),
    );
  }
  return signals;
}
