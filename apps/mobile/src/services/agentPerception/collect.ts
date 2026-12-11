import {
  agentDayStart,
  agentSignal,
  agentSignalKey,
  agentSignalsFromPersonalEvents,
  agentSignalsFromTimetable,
  AGENT_WORLD_CARRY_MS,
  type AgentSignal,
  type AgentSignalDomain,
  type AgentWorld,
  type AgentWorldPart,
} from '@campus/shared/src/agentPerception';
import {
  agentSignalFromUnread,
  agentSignalsFromAnnouncements,
  agentSignalsFromDormitory,
} from '@campus/shared/src/agentSources';
import type { AgentWatch } from '@campus/shared/src/agentWatch';
import { dormStorageKey, normalizeDormWorkspace } from '@campus/shared/src/dormitory';
import type { PersonalImportRecord } from '@campus/shared/src/imports/types';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import type { InboxTask } from '../../data/types';
import { loadStudentHome } from '../../data/studentHome';
import { readDormitoryWorkspaceStorage } from '../dormitoryStorage';
import { loadPersonalImports } from '../personalImports';
import { loadOfflinePersonalTimetable, scopedPersonalTimetableRecords } from '../personalTimetable';
import { loadCampusAnnouncementFeed } from '../publicCampusContent';
import { agentDormOwnerFor, type AgentMindIdentity } from './identity';
import {
  AGENT_PUBLIC_OWNER,
  announcementRowsFromFeed,
  readAgentReadings,
  type AgentAnnouncementReading,
  type AgentCourseworkReading,
  type AgentUnreadReading,
} from './readings';

/**
 * Turns what this phone can already read into parts of the assistant's picture of the world.
 * Port of apps/web/src/lib/agentPerception/collect.ts; the phone has its own sources:
 *
 * - device sources (timetable, personal calendar, dormitory notebook) come from AsyncStorage and are
 *   re-read on every pass, never from the network;
 * - network sources (coursework, unread count, announcements) come from readings a screen already
 *   loaded (readings.ts) or from the engine's own sparse read.
 *
 * Rules: a source that cannot be read is reported as unavailable, never as empty; a domain the phone
 * has no source for is reported as missing; a reading made under another identity or campus is dropped.
 */
export type AgentWorldParts = AgentWorldPart[];

/** Why a domain is missing on the phone; shown through agentCoverageLines. */
export const AGENT_NOTE_NO_SOURCE = 'no_source_on_phone';
export const AGENT_NOTE_NEEDS_SCHOOL_LOGIN = 'needs_school_login';
export const AGENT_NOTE_NOT_CONNECTED = 'not_connected';

/** Domains the web reads that the phone has no source for at all. */
export const AGENT_PHONE_UNCONNECTED_DOMAINS: readonly AgentSignalDomain[] = [
  'feedback',
  'order',
  'library',
  'event',
  'followup',
  'transit',
  'lostfound',
  'social',
];

/** Sources read over the network; their age is judged by `agentReadAt`. */
const NETWORK_DOMAINS: ReadonlySet<AgentSignalDomain> = new Set(['coursework', 'feedback', 'notification', 'announcement']);

/** How many announcements become signals (same as the web host). */
const ANNOUNCEMENT_SIGNALS = 100;
const DAY = 86_400_000;
/** The coursework source lists only what is due within seven days of the read, before or after. */
export const AGENT_COURSEWORK_WINDOW_MS = 7 * DAY;
/**
 * A reading is stamped when its read ends, a little after the source took its own clock. The window
 * is taken to end this much earlier than the stamp plus seven days, so it never claims more than was read.
 */
export const AGENT_COURSEWORK_WINDOW_SLACK_MS = 10 * 60_000;
export const AGENT_UNREAD_HREF = '/messages?view=unread';

/**
 * The last instant of the last whole Taipei day that a coursework reading stamped `checkedAt` lists.
 * What is due later was not read: the engine neither calls it new when a later read reaches it, nor
 * says "nothing is due" past this point. Whole days, so an answer can say 「到週日為止」.
 */
export function agentCourseworkUntil(checkedAt: number): number {
  const edge = checkedAt + AGENT_COURSEWORK_WINDOW_MS - AGENT_COURSEWORK_WINDOW_SLACK_MS;
  const day = agentDayStart(edge);
  return (edge >= day + DAY - 1 ? day + DAY : day) - 1;
}

export type AgentCollectDeps = {
  identity: AgentMindIdentity;
  now: number;
  /** The Firebase uid signed in right now, or null. */
  firebaseUid: string | null;
  /** The world as last known: decides whether a vanished dormitory notebook is news. */
  previous?: AgentWorld | null;
  loadImports?: typeof loadPersonalImports;
  loadOfflineTimetable?: typeof loadOfflinePersonalTimetable;
  readDorm?: (key: string) => Promise<unknown>;
};

/** Two school ids name the same campus (the Providence aliases). */
export function sameAgentSchool(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  return (toPublicSchoolId(a) ?? a) === (toPublicSchoolId(b) ?? b);
}

/**
 * The engine compares row.schoolId exactly, while the phone files rows under any alias of the campus.
 * Rows of the same campus are rewritten to the scope's id; rows of another campus are dropped.
 */
export function normalizeAgentRecordSchools(
  records: readonly PersonalImportRecord[],
  schoolId: string,
): PersonalImportRecord[] {
  return records.flatMap((row) => {
    if (!row || typeof row !== 'object') return [];
    if (row.schoolId === schoolId) return [row];
    return sameAgentSchool(row.schoolId, schoolId) ? [{ ...row, schoolId }] : [];
  });
}

/** The owner key the offline timetable is filed under: the uid, 'nuni:<id>', or 'local' for a guest. */
export function agentTimetableOwnerKey(identity: AgentMindIdentity): string {
  if (identity.kind === 'firebase') return identity.firebaseUid ?? identity.owner.replace(/^firebase:/, '');
  if (identity.kind === 'nuni') return identity.owner;
  return 'local';
}

/** Only the identity's own Firebase sign-in may read its coursework and unread count. */
export function agentReadsAccountSources(identity: AgentMindIdentity, firebaseUid: string | null): boolean {
  return identity.kind === 'firebase' && !!firebaseUid && identity.firebaseUid === firebaseUid;
}

/** The reading owner key of the identity's account sources, or null when it has none. */
export function agentAccountOwnerKey(identity: AgentMindIdentity, firebaseUid: string | null): string | null {
  return agentReadsAccountSources(identity, firebaseUid) ? `firebase:${firebaseUid}` : null;
}

async function dormitoryPart(deps: AgentCollectDeps): Promise<AgentWorldPart | null> {
  const { identity, now, previous } = deps;
  const { schoolId } = identity;
  if (!schoolId || schoolId === 'personal') return null;
  const read = deps.readDorm ?? readDormitoryWorkspaceStorage;
  let raw: unknown;
  try {
    raw = await read(dormStorageKey(agentDormOwnerFor(identity, deps.firebaseUid), schoolId));
  } catch {
    return { domain: 'dormitory', status: 'unavailable', signals: [] };
  }
  if (raw === null || raw === undefined || raw === '') {
    // Never opened: say nothing. Gone after being seen: clear what was carried.
    return previous?.coverage.dormitory ? { domain: 'dormitory', status: 'missing', note: 'no_notebook', signals: [] } : null;
  }
  try {
    const workspace = normalizeDormWorkspace(typeof raw === 'string' ? JSON.parse(raw) : raw);
    return { domain: 'dormitory', status: 'ready', checkedAt: now, signals: agentSignalsFromDormitory(workspace, { now }) };
  } catch {
    return { domain: 'dormitory', status: 'unavailable', signals: [] };
  }
}

/**
 * Timetable, personal calendar and dormitory notebook as stored on this phone. An unreadable store is
 * reported as unavailable, never as empty, so a damaged copy cannot turn into "you have no classes".
 */
export async function collectDeviceParts(deps: AgentCollectDeps): Promise<AgentWorldParts> {
  const { identity, now } = deps;
  const { schoolId } = identity;
  const loadImports = deps.loadImports ?? loadPersonalImports;
  const loadTimetable = deps.loadOfflineTimetable ?? loadOfflinePersonalTimetable;
  const [imports, timetable, dormitory] = await Promise.all([
    loadImports({ owner: identity.owner, schoolId }).then(
      (ledger) => (ledger && Array.isArray(ledger.records) ? ledger.records : null),
      () => null,
    ),
    loadTimetable(agentTimetableOwnerKey(identity), schoolId).then(
      (stored) => ({ ok: true as const, stored }),
      () => ({ ok: false as const, stored: null }),
    ),
    dormitoryPart(deps),
  ]);
  const parts: AgentWorldPart[] = [];
  if (!imports) {
    parts.push(
      { domain: 'class', status: 'unavailable', signals: [] },
      { domain: 'calendar', status: 'unavailable', signals: [] },
    );
  } else {
    // A saved timetable of another campus is not this campus's timetable.
    const saved = timetable.ok && timetable.stored && sameAgentSchool(timetable.stored.schoolId, schoolId) ? timetable.stored : null;
    let classRows: PersonalImportRecord[] | null;
    try {
      classRows = scopedPersonalTimetableRecords(saved, imports, schoolId);
    } catch {
      classRows = null;
    }
    const classes = classRows
      ? // The engine's default, seven days: "這週有什麼" counts a week of classes, and reminders set
        // for a class later this week are planned from the same list.
        agentSignalsFromTimetable(normalizeAgentRecordSchools(classRows, schoolId), { schoolId, now })
      : null;
    if (classes && timetable.ok) {
      parts.push({ domain: 'class', status: classes.status, note: classes.note, checkedAt: now, signals: classes.signals });
    } else if (classes && (classes.status === 'ready' || classes.status === 'partial')) {
      parts.push({ domain: 'class', status: 'partial', note: 'manual_unreadable', checkedAt: now, signals: classes.signals });
    } else {
      parts.push({ domain: 'class', status: 'unavailable', signals: [] });
    }
    const events = agentSignalsFromPersonalEvents(normalizeAgentRecordSchools(imports, schoolId), { schoolId, now });
    parts.push({ domain: 'calendar', status: events.status, note: events.note, checkedAt: now, signals: events.signals });
  }
  if (dormitory) parts.push(dormitory);
  return parts;
}

/** Two clocks a moment apart; a date further ahead than this was not stamped by this one. */
export const AGENT_CLOCK_SLACK_MS = 60_000;

/**
 * When something was read, as far as it can be trusted at `now`. A date more than a minute later than
 * now was stamped by a clock that has since been put back; how old it is cannot be told, so it counts
 * as never read (0): it is not the freshest copy, and it is no reason to wait before reading again.
 */
export function agentReadAt(at: number | null | undefined, now: number): number {
  return typeof at === 'number' && Number.isFinite(at) && at > 0 && at <= now + AGENT_CLOCK_SLACK_MS ? at : 0;
}

/**
 * A network part older than what is already stored is left out, so the stored copy is carried instead;
 * a network part dated in the future (clock put back) is left out as well.
 */
export function freshestParts(
  parts: readonly AgentWorldPart[],
  stored: AgentWorld | null,
  now = Number.POSITIVE_INFINITY,
): AgentWorldPart[] {
  const readAt = (at: number | null | undefined) => (now === Number.POSITIVE_INFINITY ? (at ?? 0) : agentReadAt(at, now));
  return parts.filter((part) => {
    if (!NETWORK_DOMAINS.has(part.domain)) return true;
    const read = part.status === 'ready' || part.status === 'partial';
    if (read && typeof part.checkedAt === 'number' && part.checkedAt > 0 && readAt(part.checkedAt) === 0) return false;
    const known = stored?.coverage[part.domain];
    if (!known || (known.status !== 'ready' && known.status !== 'partial')) return true;
    if (!read) return part.status !== 'unavailable';
    return readAt(part.checkedAt) >= readAt(known.checkedAt);
  });
}

/** When a network source was last read successfully, per the stored picture; 0 when never or not datable. */
export function agentSourceCheckedAt(world: AgentWorld | null, domain: AgentSignalDomain, now?: number): number {
  const coverage = world?.coverage[domain];
  const at = coverage && (coverage.status === 'ready' || coverage.status === 'partial') ? (coverage.checkedAt ?? 0) : 0;
  return now === undefined ? at : agentReadAt(at, now);
}

/** Of two readings, the one read later by a trustworthy clock; ties keep the first. */
export function newerAgentReading<T extends { checkedAt: number }>(a: T | null | undefined, b: T | null | undefined, now: number): T | null {
  const at = (reading: T | null | undefined) => (reading ? agentReadAt(reading.checkedAt, now) : -1);
  if (!a) return b ?? null;
  if (!b) return a;
  return at(b) > at(a) ? b : a;
}

/** Announcements are read on our own only while a standing watch could match one. */
export function watchesNeedAnnouncements(source: readonly AgentWatch[] | { watches: readonly AgentWatch[] }): boolean {
  const watches = Array.isArray(source) ? source : (source as { watches: readonly AgentWatch[] }).watches;
  return (watches ?? []).some((watch) => !watch.domains.length || watch.domains.includes('announcement'));
}

function dueMs(value: unknown): number | null {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value) {
    const parsed = Date.parse(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

/** One coursework signal per open assignment or quiz; other inbox items are not coursework. */
export function courseworkSignal(task: InboxTask): AgentSignal | null {
  if (!task || typeof task !== 'object' || (task.kind !== 'assignment' && task.kind !== 'quiz')) return null;
  const key = task.assignmentId || task.id;
  if (typeof key !== 'string' || !key) return null;
  return agentSignal({
    domain: 'coursework',
    key: agentSignalKey([key]),
    kind: task.kind === 'quiz' ? 'quiz' : 'assignment',
    title: task.title,
    context: task.groupName,
    detail: task.lateSubmissionAllowed ? '可補交' : '',
    href: '/classroom',
    state: 'open',
    dueAt: dueMs(task.dueAt),
  });
}

/**
 * What the coursework window has shown this session. An item that left the ±7-day window because it
 * fell more than 7 days behind is not "done": its last signal is kept until AGENT_WORLD_CARRY_MS after
 * the last reading that held it.
 */
export type AgentCourseworkMemory = Map<string, { signal: AgentSignal; seenAt: number }>;

export function createAgentCourseworkMemory(): AgentCourseworkMemory {
  return new Map();
}

/** Coursework from a list of inbox tasks; see AgentCourseworkMemory for the window's edges. */
export function courseworkSignals(
  tasks: readonly InboxTask[],
  complete: boolean,
  options: { now: number; checkedAt: number; memory?: AgentCourseworkMemory },
): AgentWorldPart {
  const { now, checkedAt, memory } = options;
  const until = agentCourseworkUntil(checkedAt);
  const signals = new Map<string, AgentSignal>();
  for (const task of Array.isArray(tasks) ? tasks : []) {
    const signal = courseworkSignal(task);
    if (!signal) continue;
    // Due on the day the window ends part-way through: that day was not read in full, so the item
    // waits for a read that covers it.
    if (signal.dueAt !== null && signal.dueAt > until) continue;
    if (!signals.has(signal.id)) signals.set(signal.id, signal);
  }
  if (memory) {
    const read = [...signals.values()];
    for (const [id, seen] of [...memory]) {
      if (signals.has(id)) continue;
      const aged = seen.signal.dueAt !== null && seen.signal.dueAt < now - AGENT_COURSEWORK_WINDOW_MS;
      if (aged && now - seen.seenAt <= AGENT_WORLD_CARRY_MS) signals.set(id, { ...seen.signal, state: 'open' });
      else memory.delete(id);
    }
    for (const signal of read) {
      const before = memory.get(signal.id);
      if (!before || before.seenAt <= checkedAt) memory.set(signal.id, { signal, seenAt: checkedAt });
    }
  }
  return {
    domain: 'coursework',
    status: complete ? 'ready' : 'partial',
    checkedAt,
    until,
    signals: [...signals.values()],
  };
}

function usableReading<T extends { ownerKey: string; schoolId: string; checkedAt: number }>(
  reading: T | null | undefined,
  ownerKey: string,
  schoolId: string,
): T | null {
  if (!reading || typeof reading !== 'object') return null;
  if (reading.ownerKey !== ownerKey || !sameAgentSchool(reading.schoolId, schoolId)) return null;
  return typeof reading.checkedAt === 'number' && Number.isFinite(reading.checkedAt) ? reading : null;
}

export type AgentOwnReadings = {
  coursework?: AgentCourseworkReading | null;
  announcements?: AgentAnnouncementReading | null;
};

/**
 * Coursework, unread count and announcements from the readings bus and the engine's own reads, the
 * newer of the two per source. A reading of another owner or campus is never used. Domains the phone
 * cannot read for this identity are reported as missing.
 */
export function partsFromReadings(
  identity: AgentMindIdentity,
  firebaseUid: string | null,
  now: number,
  own: AgentOwnReadings = {},
  memory?: AgentCourseworkMemory,
): AgentWorldParts {
  const { schoolId } = identity;
  const parts: AgentWorldPart[] = AGENT_PHONE_UNCONNECTED_DOMAINS.map((domain) => ({
    domain,
    status: 'missing' as const,
    note: AGENT_NOTE_NO_SOURCE,
    signals: [],
  }));
  const ownerKey = agentAccountOwnerKey(identity, firebaseUid);
  const bus = readAgentReadings(ownerKey, schoolId);
  if (!ownerKey) {
    const note = identity.kind === 'guest' ? AGENT_NOTE_NOT_CONNECTED : AGENT_NOTE_NEEDS_SCHOOL_LOGIN;
    parts.push(
      { domain: 'coursework', status: 'missing', note, signals: [] },
      { domain: 'notification', status: 'missing', note, signals: [] },
    );
  } else {
    const coursework = newerAgentReading(
      usableReading(bus.coursework, ownerKey, schoolId),
      usableReading(own.coursework, ownerKey, schoolId),
      now,
    );
    if (coursework) {
      const tasks = coursework.value && Array.isArray(coursework.value.tasks) ? coursework.value.tasks : null;
      parts.push(
        tasks
          ? courseworkSignals(tasks, coursework.complete !== false, { now, checkedAt: coursework.checkedAt, memory })
          : { domain: 'coursework', status: 'unavailable', signals: [] },
      );
    }
    const unread = usableReading<AgentUnreadReading>(bus.unread, ownerKey, schoolId);
    if (unread) {
      const count = unread.value?.count;
      if (typeof count !== 'number' || !Number.isFinite(count) || count < 0) {
        // An unreadable count is not "nothing unread".
        parts.push({ domain: 'notification', status: 'unavailable', signals: [] });
      } else {
        const signal = agentSignalFromUnread(count, AGENT_UNREAD_HREF);
        parts.push({
          domain: 'notification',
          status: unread.complete === false ? 'partial' : 'ready',
          checkedAt: unread.checkedAt,
          signals: signal ? [signal] : [],
        });
      }
    }
  }
  const announcements = newerAgentReading(
    usableReading(bus.announcements, AGENT_PUBLIC_OWNER, schoolId),
    usableReading(own.announcements, AGENT_PUBLIC_OWNER, schoolId),
    now,
  );
  if (announcements) {
    const rows = announcements.value && Array.isArray(announcements.value.rows) ? announcements.value.rows : null;
    parts.push(
      rows
        ? {
            domain: 'announcement',
            status: announcements.complete === false ? 'partial' : 'ready',
            checkedAt: announcements.checkedAt,
            signals: agentSignalsFromAnnouncements(rows, { now, limit: ANNOUNCEMENT_SIGNALS }),
          }
        : { domain: 'announcement', status: 'unavailable', signals: [] },
    );
  }
  return parts;
}

/** The engine's own read of coursework (Firebase owners only): today's inbox, no extra screens. */
export async function loadAgentCourseworkReading(
  uid: string,
  schoolId: string,
  clock: () => number = Date.now,
  load: typeof loadStudentHome = loadStudentHome,
): Promise<AgentCourseworkReading> {
  const home = (await load(uid, schoolId, 'today')) as { tasks?: InboxTask[]; tasksComplete?: boolean };
  if (!home || !Array.isArray(home.tasks)) throw new Error('coursework unreadable');
  return {
    ownerKey: `firebase:${uid}`,
    schoolId,
    checkedAt: clock(),
    complete: home.tasksComplete === true,
    value: { tasks: home.tasks },
  };
}

/**
 * The engine's own read of the campus's public announcements. A feed whose every source is down is
 * an error, not "no announcements"; a campus without public announcements gives null.
 */
export async function loadAgentAnnouncementReading(
  schoolId: string,
  clock: () => number = Date.now,
  load: typeof loadCampusAnnouncementFeed = loadCampusAnnouncementFeed,
): Promise<AgentAnnouncementReading | null> {
  if (!schoolId || schoolId === 'personal') return null;
  const feed = await load(schoolId);
  if (!feed || !Array.isArray(feed.announcements)) throw new Error('announcements unreadable');
  if (feed.allUnavailable && !feed.announcements.length) throw new Error('announcements unavailable');
  if (!feed.announcements.length && !(feed.sources ?? []).length) return null;
  return {
    ownerKey: AGENT_PUBLIC_OWNER,
    schoolId,
    checkedAt: clock(),
    complete: !feed.allUnavailable && !(feed.sources ?? []).some((source) => source.status === 'unavailable'),
    value: { rows: announcementRowsFromFeed(feed.announcements) },
  };
}
