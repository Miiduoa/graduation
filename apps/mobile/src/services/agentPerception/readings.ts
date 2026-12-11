import type { AgentAnnouncementRow } from '@campus/shared/src/agentSources';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import type { Announcement, InboxTask } from '../../data/types';

/**
 * Readings a screen already loaded for itself, handed to "nuni 注意到" so it
 * notices the same facts without asking the network again.
 *
 * Module-level and in memory only. Every reading names the identity that
 * loaded it (ownerKey, schoolId) and is returned only to that identity, so a
 * reading made under another sign-in is never used. Nothing is persisted from
 * here. Port of apps/web/src/lib/agentPerception/readings.ts; the phone keeps
 * coursework and the unread count as separate readings (they come from
 * different screens) and stamps each reading with when it was read.
 */
export type AgentReading<T> = {
  /** 'firebase:<uid>' for account sources; '*' for public announcements. */
  ownerKey: string;
  schoolId: string;
  /** When the source was read (ms). */
  checkedAt: number;
  /** False when the source said it returned only part of the list. */
  complete: boolean;
  value: T;
};
export type AgentCourseworkReading = AgentReading<{ tasks: InboxTask[] }>;
export type AgentAnnouncementReading = AgentReading<{ rows: AgentAnnouncementRow[] }>;
export type AgentUnreadReading = AgentReading<{ count: number }>;

export type AgentReadings = {
  coursework?: AgentCourseworkReading;
  announcements?: AgentAnnouncementReading;
  unread?: AgentUnreadReading;
};

/** Public announcements are no one's in particular. */
export const AGENT_PUBLIC_OWNER = '*';
/** How many announcements a reading keeps: enough for a watch to catch up after days away. */
export const AGENT_ANNOUNCEMENT_ROWS = 120;
/** A date further ahead than this was not stamped by the clock reading it now (see the clock rule in collect). */
const CLOCK_SLACK_MS = 60_000;
/** Campuses whose announcement reading is kept; a campus switch usually goes back and forth between two. */
const ANNOUNCEMENT_CAMPUSES = 4;

/** Only the public fields a watch can match on; bodies and links stay on the screen. */
export function agentAnnouncementRows(
  rows: ReadonlyArray<{
    id: string;
    title: string;
    publishedAt?: string | null;
    summary?: string | null;
    office?: string | null;
    source?: string | null;
    category?: string | null;
  }>,
): AgentAnnouncementRow[] {
  if (!Array.isArray(rows)) return [];
  return rows
    .filter((row) => row && typeof row.id === 'string' && row.id && typeof row.title === 'string')
    .slice(0, AGENT_ANNOUNCEMENT_ROWS)
    .map((row) => ({
      id: row.id,
      title: row.title,
      publishedAt: row.publishedAt ?? null,
      summary: row.summary ?? null,
      office: row.office ?? null,
      source: row.source ?? null,
      category: row.category ?? null,
    }));
}

/** The campus feed as the announcement screens hold it, reduced to watchable rows. */
export function announcementRowsFromFeed(items: readonly Announcement[]): AgentAnnouncementRow[] {
  return agentAnnouncementRows(Array.isArray(items) ? items : []);
}

/**
 * One campus can go by two ids (the Providence aliases), and a screen may publish under either.
 * Readings are matched by the campus, so one filed under the other alias is still found.
 */
const campusOf = (schoolId: string) => toPublicSchoolId(schoolId) ?? schoolId;

let coursework: AgentCourseworkReading | null = null;
let unread: AgentUnreadReading | null = null;
/** One reading per campus, newest campus last. */
const announcements = new Map<string, AgentAnnouncementReading>();
const listeners = new Set<() => void>();

function notify() {
  for (const listener of [...listeners]) {
    try {
      listener();
    } catch {
      // One listener must not stop the others.
    }
  }
}

function wellFormed(reading: AgentReading<unknown> | null | undefined): boolean {
  return (
    !!reading &&
    typeof reading.ownerKey === 'string' &&
    !!reading.ownerKey &&
    typeof reading.schoolId === 'string' &&
    !!reading.schoolId &&
    typeof reading.checkedAt === 'number' &&
    Number.isFinite(reading.checkedAt) &&
    reading.checkedAt > 0 &&
    typeof reading.complete === 'boolean' &&
    !!reading.value &&
    typeof reading.value === 'object'
  );
}

/**
 * Whether `incoming` may replace `held`. Another identity's or campus's reading is always replaced
 * (the newest sign-in wins). For the same identity and campus a late answer of an older request
 * does not replace a newer reading, unless the held one is dated in the future: that stamp came
 * from a clock since put back, and how old it is cannot be told.
 */
function replaces(held: AgentReading<unknown> | null | undefined, incoming: AgentReading<unknown>, now: number): boolean {
  if (!held || held.ownerKey !== incoming.ownerKey || campusOf(held.schoolId) !== campusOf(incoming.schoolId)) return true;
  if (held.checkedAt > now + CLOCK_SLACK_MS) return true;
  return incoming.checkedAt >= held.checkedAt;
}

/** A screen read coursework (StudentTodayScreen). ownerKey is 'firebase:<uid>'. */
export function publishAgentCourseworkReading(reading: AgentCourseworkReading, now: number = Date.now()): void {
  if (!wellFormed(reading) || !Array.isArray(reading.value.tasks) || reading.ownerKey === AGENT_PUBLIC_OWNER) return;
  if (!replaces(coursework, reading, now)) return;
  coursework = { ...reading, value: { tasks: [...reading.value.tasks] } };
  notify();
}

/** A screen read the campus announcements. ownerKey is AGENT_PUBLIC_OWNER. */
export function publishAgentAnnouncementReading(reading: AgentAnnouncementReading, now: number = Date.now()): void {
  if (!wellFormed(reading) || !Array.isArray(reading.value.rows) || reading.ownerKey !== AGENT_PUBLIC_OWNER) return;
  const campus = campusOf(reading.schoolId);
  if (!replaces(announcements.get(campus), reading, now)) return;
  announcements.delete(campus);
  announcements.set(campus, { ...reading, value: { rows: agentAnnouncementRows(reading.value.rows) } });
  while (announcements.size > ANNOUNCEMENT_CAMPUSES) {
    const oldest = announcements.keys().next().value;
    if (oldest === undefined) break;
    announcements.delete(oldest);
  }
  notify();
}

/** The unread count of the signed-in Firebase account. ownerKey is 'firebase:<uid>'. */
export function publishAgentUnreadReading(reading: AgentUnreadReading, now: number = Date.now()): void {
  if (!wellFormed(reading) || reading.ownerKey === AGENT_PUBLIC_OWNER) return;
  const count = reading.value.count;
  if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) return;
  if (!replaces(unread, reading, now)) return;
  if (
    unread &&
    unread.ownerKey === reading.ownerKey &&
    campusOf(unread.schoolId) === campusOf(reading.schoolId) &&
    unread.checkedAt === reading.checkedAt &&
    unread.complete === reading.complete &&
    unread.value.count === count
  ) {
    return;
  }
  unread = { ...reading, value: { count: Math.trunc(count) } };
  notify();
}

/**
 * The readings that belong to this identity and campus. Account readings must carry the same
 * ownerKey; announcements are public and only need the campus. A reading keeps the id it was
 * published under, which may be the campus's other alias.
 */
export function readAgentReadings(ownerKey: string | null, schoolId: string): AgentReadings {
  const result: AgentReadings = {};
  if (!schoolId) return result;
  const here = campusOf(schoolId);
  const mine = (reading: AgentReading<unknown> | null) =>
    !!reading && !!ownerKey && ownerKey !== AGENT_PUBLIC_OWNER && reading.ownerKey === ownerKey && campusOf(reading.schoolId) === here;
  if (coursework && mine(coursework)) result.coursework = coursework;
  if (unread && mine(unread)) result.unread = unread;
  const campus = announcements.get(here);
  if (campus) result.announcements = campus;
  return result;
}

export function subscribeAgentReadings(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Forget the readings (sign-out, tests). Listeners stay subscribed unless `listeners` is set,
 * which only tests should do.
 */
export function resetAgentReadings(options: { listeners?: boolean } = {}): void {
  coursework = null;
  unread = null;
  announcements.clear();
  if (options.listeners) listeners.clear();
}
