'use client';

import {
  agentSignalsFromPersonalEvents,
  agentSignalsFromTimetable,
  type AgentSignalDomain,
  type AgentWorld,
  type AgentWorldPart,
} from '@campus/shared/src/agentPerception';
import {
  agentPartsFromTodaySnapshot,
  agentSignalsFromAnnouncements,
  agentSignalsFromDormitory,
} from '@campus/shared/src/agentSources';
import type { AgentWatch } from '@campus/shared/src/agentWatch';
import { dormStorageKey, normalizeDormWorkspace } from '@campus/shared/src/dormitory';
import type { PersonalImportRecord } from '@campus/shared/src/imports/types';
import { manualClassRecords, withClassExceptions } from '@campus/shared/src/timetable/classExceptions';
import { mergeTodaySnapshots, taskDueMs, type SourceSnapshotInput } from '@campus/shared/src/todaySnapshot';
import { readPersonalImports } from '@/lib/personalImports';
import { readPersonalTimetableOnDevice } from '@/lib/timetable/store';
import {
  AGENT_ANNOUNCEMENT_ROWS,
  agentAnnouncementRows,
  agentTodayOwnerKey,
  type AgentAnnouncementReading,
  type AgentTodayReading,
} from './readings';
import type { AgentMindScope } from './store';

/**
 * Turns what this browser can already see into the assistant's picture of the
 * world. Two kinds of source:
 *
 * - device sources (timetable, personal calendar, dormitory notebook) are read
 *   synchronously on every pass and never touch the network;
 * - network sources (coursework, feedback, unread count, announcements) come
 *   from readings a page already loaded, or from a sparse read of our own.
 *
 * Nothing here writes anywhere, and nothing is read that the signed-in user
 * could not open themselves.
 */
export type AgentPerceptionIdentity = {
  /** Where the assistant's own state and the personal imports live. */
  scope: AgentMindScope;
  /** School account, when signed in to one. */
  uid: string | null;
  /** Platform account and its session context, when signed in to one. */
  accountId: string | null;
  context: string | null;
};

/** How many announcements become signals: enough for a watch to catch up, small enough to store. */
const ANNOUNCEMENT_SIGNALS = 100;

/** Sources another tab may have read more recently than this one. */
const NETWORK_DOMAINS: ReadonlySet<AgentSignalDomain> = new Set(['coursework', 'feedback', 'notification', 'announcement']);

function deviceRecords(scope: AgentMindScope): PersonalImportRecord[] | null {
  try {
    return readPersonalImports(scope);
  } catch {
    return null;
  }
}

function dormitoryPart(identity: AgentPerceptionIdentity, now: number, previous: AgentWorld | null): AgentWorldPart | null {
  const { schoolId } = identity.scope;
  if (schoolId === 'personal') return null;
  // Same owner the dormitory page files its notebook under.
  const owner = identity.uid ? `firebase:${identity.uid}` : identity.accountId ? `platform:${identity.accountId}` : 'guest';
  let raw: string | null;
  try {
    raw = window.localStorage.getItem(dormStorageKey(owner, schoolId));
  } catch {
    return { domain: 'dormitory', status: 'unavailable', signals: [] };
  }
  if (!raw) {
    // Never opened: say nothing. Gone after being seen: clear what was carried.
    return previous?.coverage.dormitory ? { domain: 'dormitory', status: 'missing', note: 'no_notebook', signals: [] } : null;
  }
  try {
    const workspace = normalizeDormWorkspace(JSON.parse(raw));
    return { domain: 'dormitory', status: 'ready', checkedAt: now, signals: agentSignalsFromDormitory(workspace, { now }) };
  } catch {
    return { domain: 'dormitory', status: 'unavailable', signals: [] };
  }
}

/**
 * Timetable, personal calendar and dormitory notebook as stored on this device.
 * An unreadable store is reported as unavailable, never as empty, so a damaged
 * copy cannot turn into "you have no classes".
 */
export function collectDeviceParts(
  identity: AgentPerceptionIdentity,
  now: number,
  previous: AgentWorld | null = null,
): AgentWorldPart[] {
  const { scope } = identity;
  const parts: AgentWorldPart[] = [];
  const records = deviceRecords(scope);
  if (!records) {
    parts.push(
      { domain: 'class', status: 'unavailable', signals: [] },
      { domain: 'calendar', status: 'unavailable', signals: [] },
    );
  } else {
    let classRows = records;
    let manualReadable = true;
    try {
      // The hand-entered timetable keeps a guest's copy under "local".
      const { timetable } = readPersonalTimetableOnDevice(scope.schoolId, scope.owner === 'guest' ? 'local' : scope.owner);
      classRows = withClassExceptions([...records, ...manualClassRecords(timetable)], timetable.classExceptions);
    } catch {
      manualReadable = false;
    }
    const classes = agentSignalsFromTimetable(classRows, { schoolId: scope.schoolId, now });
    if (manualReadable) {
      parts.push({ domain: 'class', status: classes.status, note: classes.note, checkedAt: now, signals: classes.signals });
    } else if (classes.status === 'ready' || classes.status === 'partial') {
      parts.push({ domain: 'class', status: 'partial', note: 'manual_unreadable', checkedAt: now, signals: classes.signals });
    } else {
      parts.push({ domain: 'class', status: 'unavailable', signals: [] });
    }
    const events = agentSignalsFromPersonalEvents(records, { schoolId: scope.schoolId, now });
    parts.push({ domain: 'calendar', status: events.status, note: events.note, checkedAt: now, signals: events.signals });
  }
  const dormitory = dormitoryPart(identity, now, previous);
  if (dormitory) parts.push(dormitory);
  return parts;
}

/** The identity key a home-snapshot reading must carry to be used for this identity. */
export function agentIdentityTodayKey(identity: AgentPerceptionIdentity): string | null {
  return agentTodayOwnerKey({ context: identity.context, accountId: identity.accountId, uid: identity.uid });
}

/** Sources that are the signed-in accounts' own, unlike the device's (timetable) or the campus's (announcements). */
export const AGENT_ACCOUNT_DOMAINS: readonly AgentSignalDomain[] = ['coursework', 'feedback', 'notification'];

/**
 * Who is reading those sources, whatever session does it. Signing in again with the same accounts is
 * the same reader; a school login added, removed or swapped under the same platform account is
 * another one, and what the previous one read is then no longer this user's to be shown.
 */
export function agentIdentityReader(identity: AgentPerceptionIdentity): string {
  return JSON.stringify([identity.accountId ?? null, identity.uid ?? null]);
}

/**
 * A reading may come from a producer that worked the deadline instant out differently (an older page
 * bundle, a test double). The instant is derived again from the deadline as written, by the same
 * rule the merged snapshot uses: a bare date is the whole Taipei day, a zone-less time is Taipei time.
 */
function withTaipeiDeadlines(snapshot: AgentTodayReading['snapshot']): AgentTodayReading['snapshot'] {
  if (!snapshot || typeof snapshot !== 'object' || !Array.isArray(snapshot.tasks)) return snapshot;
  return {
    ...snapshot,
    tasks: snapshot.tasks.map((task) =>
      task && typeof task === 'object' && typeof task.dueAt === 'string'
        ? { ...task, dueMs: taskDueMs(task.dueAt) ?? task.dueMs }
        : task,
    ),
  };
}

/**
 * Coursework, teacher feedback and unread count. Signed out: reported as not connected.
 * Without a school account there is no inbox to count: an unread count carried from a
 * school login that has since signed out (same platform scope) is cleared, not kept.
 */
export function partsFromTodayReading(identity: AgentPerceptionIdentity, reading: AgentTodayReading | null): AgentWorldPart[] {
  const ownerKey = agentIdentityTodayKey(identity);
  if (!ownerKey) return agentPartsFromTodaySnapshot({ tasks: [], recentFeedback: [], unreadCount: 0, sources: [] });
  const noInbox: AgentWorldPart[] = identity.uid
    ? []
    : [{ domain: 'notification', status: 'missing', note: 'not_connected', signals: [] }];
  if (!reading || reading.ownerKey !== ownerKey) return noInbox;
  return [...agentPartsFromTodaySnapshot(withTaipeiDeadlines(reading.snapshot)), ...noInbox];
}

export function partFromAnnouncements(
  identity: AgentPerceptionIdentity,
  reading: AgentAnnouncementReading | null,
  now: number,
): AgentWorldPart[] {
  if (!reading || reading.schoolId !== identity.scope.schoolId) return [];
  return [
    {
      domain: 'announcement',
      status: 'ready',
      checkedAt: reading.at,
      signals: agentSignalsFromAnnouncements(reading.rows, { now, limit: ANNOUNCEMENT_SIGNALS }),
    },
  ];
}

/** Two tabs read the same clock a moment apart; a date further ahead than this was not stamped by it. */
export const AGENT_CLOCK_SLACK_MS = 60_000;

/**
 * When something was read, as far as it can be trusted at `now`. A date later than now was stamped
 * by a clock that has since been put back (a wrong time corrected, another system's idea of the
 * hardware clock). How old such a reading really is cannot be told, so it counts as never read:
 * it is neither the freshest thing here nor a reason to wait before reading again.
 */
export function agentReadAt(at: number | null | undefined, now: number): number {
  return typeof at === 'number' && Number.isFinite(at) && at > 0 && at <= now + AGENT_CLOCK_SLACK_MS ? at : 0;
}

/**
 * Every open tab runs its own passes. A tab holding an older network reading
 * must not overwrite what another tab read more recently, so those parts are
 * left out and the stored copy is carried instead.
 *
 * With the time of the pass, dates are judged by `agentReadAt`: a network reading dated in the
 * future is left out, and a stored one gives way to the next properly dated reading.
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

/**
 * When a network source was last read successfully, per the stored picture; 0 when never.
 * With `now`, a stored date in the future counts as never (see `agentReadAt`).
 */
export function agentSourceCheckedAt(world: AgentWorld | null, domain: AgentSignalDomain, now?: number): number {
  const coverage = world?.coverage[domain];
  const at = coverage && (coverage.status === 'ready' || coverage.status === 'partial') ? (coverage.checkedAt ?? 0) : 0;
  return now === undefined ? at : agentReadAt(at, now);
}

/** Announcements are read on our own only while a standing watch could match one. */
export function watchesNeedAnnouncements(watches: readonly AgentWatch[]): boolean {
  return watches.some((watch) => !watch.domains.length || watch.domains.includes('announcement'));
}

/**
 * Our own read of coursework, feedback and unread count, for when no page has
 * loaded them lately. Each account is read independently: one failing does not
 * hide the other, and a failure is recorded as such rather than as "nothing due".
 */
export async function loadAgentTodayReading(identity: AgentPerceptionIdentity): Promise<AgentTodayReading | null> {
  const ownerKey = agentIdentityTodayKey(identity);
  if (!ownerKey) return null;
  const { context, accountId, uid } = identity;
  const inputs: SourceSnapshotInput[] = [];
  const read = async (source: 'nuni' | 'school', load: () => Promise<{
    tasksError?: string | null;
    unreadCount: number;
    courses: NonNullable<SourceSnapshotInput['courses']>;
    tasks: NonNullable<SourceSnapshotInput['tasks']>;
    recentFeedback?: SourceSnapshotInput['recentFeedback'];
  }>) => {
    try {
      const data = await load();
      inputs.push({
        source,
        loading: false,
        error: null,
        partialError: data.tasksError ?? null,
        updatedAt: new Date(),
        unreadCount: data.unreadCount,
        courses: data.courses,
        tasks: data.tasks,
        recentFeedback: data.recentFeedback ?? [],
      });
    } catch {
      inputs.push({ source, loading: false, error: 'unavailable', updatedAt: null });
    }
  };
  const jobs: Promise<void>[] = [];
  if (context && accountId) {
    jobs.push(
      read('nuni', async () => {
        const [{ browserRequest }, { loadNuniHomeData }] = await Promise.all([
          import('@/features/nuni/Session'),
          import('@/lib/nuniHomeOverview'),
        ]);
        return loadNuniHomeData((path, input) => browserRequest(path, context, input), accountId);
      }),
    );
  }
  if (uid) {
    jobs.push(
      read('school', async () => {
        const { loadHomeData } = await import('@/lib/homeOverview');
        return loadHomeData(uid);
      }),
    );
  }
  await Promise.all(jobs);
  // Keep the page's order (platform first) so both produce the same merged snapshot.
  inputs.sort((a, b) => Number(a.source === 'school') - Number(b.source === 'school'));
  const snapshot = mergeTodaySnapshots(inputs, Date.now());
  return {
    ownerKey,
    snapshot: {
      tasks: snapshot.tasks,
      recentFeedback: snapshot.recentFeedback,
      unreadCount: snapshot.unreadCount,
      sources: snapshot.sources,
    },
  };
}

/**
 * The newest public announcements of the selected campus; one small bounded read.
 * `catchUp` widens it after a long gap, so a watch does not miss what was posted meanwhile.
 */
export async function loadAgentAnnouncementReading(
  schoolId: string,
  catchUp = false,
): Promise<AgentAnnouncementReading | null> {
  if (!schoolId || schoolId === 'personal') return null;
  const { loadRecentAnnouncements } = await import('@/app/announcements/publicAnnouncements');
  const rows = await loadRecentAnnouncements(schoolId, catchUp ? AGENT_ANNOUNCEMENT_ROWS : 30);
  return { schoolId, at: Date.now(), rows: agentAnnouncementRows(rows) };
}
