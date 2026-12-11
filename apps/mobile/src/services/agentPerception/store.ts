import AsyncStorage from '@react-native-async-storage/async-storage';
import { recentAgentInsights } from '@campus/shared/src/agentInsights';
import {
  AGENT_MIND_MAX_BYTES,
  parseAgentMind,
  serializeAgentMind,
  type AgentMindState,
} from '@campus/shared/src/agentMind';
import { getScopedStorageKey } from '../scopedStorage';
import type { AgentMindIdentity } from './identity';

/**
 * Where "nuni 注意到" keeps its state on this phone: one copy per owner and
 * campus in AsyncStorage. Nothing here is sent anywhere.
 *
 * The scoped key sanitizes every character outside [A-Za-z0-9_-], so two
 * owners can share a key ('nuni:a' and 'nuni-a'). The key is therefore never
 * trusted alone: the value is an envelope that names its owner and campus,
 * and a copy that names someone else, or cannot be read, is neither returned
 * nor overwritten.
 *
 * Port of apps/web/src/lib/agentPerception/store.ts. The phone differs in that
 * storage is asynchronous, so writes go through one module-level queue (there
 * is one JS runtime, so no other writer exists).
 */
export const AGENT_MIND_FEATURE = 'agent-mind.v1';
export const AGENT_NOTIFIED_FEATURE = 'agent-mind-notified.v1';
export const AGENT_STORE_VERSION = 1;
/** The ledger of planned system notifications keeps at most this many entries. */
export const AGENT_NOTIFIED_MAX = 64;
/**
 * A ledger entry is dropped this long after its notification was due. It must outlive the longest
 * the app may stay closed: the engine calls a one-off reminder missed however long ago it lapsed,
 * and only a delivered entry tells it the system did show it. Nothing is scheduled while the app is
 * closed, so the entries due meanwhile are few (at most the budget) and the newest; the count cap
 * bounds the rest.
 */
export const AGENT_NOTIFIED_KEEP_MS = 90 * 24 * 3_600_000;

/** Sources re-read on every pass, stamped with the pass's own clock: their age is no change worth a write. */
const DEVICE_DOMAINS: ReadonlySet<string> = new Set(['class', 'calendar', 'dormitory']);

export function agentMindStorageKey(id: Pick<AgentMindIdentity, 'owner' | 'schoolId'>): string {
  return getScopedStorageKey(AGENT_MIND_FEATURE, { uid: id.owner, schoolId: id.schoolId });
}

export function agentNotifiedStorageKey(id: Pick<AgentMindIdentity, 'owner' | 'schoolId'>): string {
  return getScopedStorageKey(AGENT_NOTIFIED_FEATURE, { uid: id.owner, schoolId: id.schoolId });
}

/**
 * - empty: nothing stored for this identity.
 * - ok: the stored copy, read back through parseAgentMind.
 * - foreign: the key holds another owner's or campus's copy (key collision).
 * - corrupt: the value cannot be read, or storage itself refused the read.
 * For foreign and corrupt the host runs from a fresh mind in memory and must not write:
 * writeAgentMind refuses on its own as well.
 */
export type AgentMindReadResult =
  | { status: 'empty' }
  | { status: 'ok'; state: AgentMindState; savedAt: number }
  | { status: 'foreign' }
  | { status: 'corrupt' };

type Envelope = { version: number; owner: string; schoolId: string; savedAt: number };

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
}

/** What the raw stored text says about whose it is. */
type Ownership =
  | { kind: 'empty' }
  | { kind: 'mine'; value: Record<string, unknown> }
  | { kind: 'foreign' }
  | { kind: 'corrupt' };

function ownership(raw: string | null, id: Pick<AgentMindIdentity, 'owner' | 'schoolId'>): Ownership {
  if (raw === null || raw === undefined) return { kind: 'empty' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { kind: 'corrupt' };
  }
  const value = record(parsed);
  if (!value || value.version !== AGENT_STORE_VERSION || typeof value.owner !== 'string' || typeof value.schoolId !== 'string') {
    return { kind: 'corrupt' };
  }
  if (value.owner !== id.owner || value.schoolId !== id.schoolId) return { kind: 'foreign' };
  return { kind: 'mine', value };
}

let chain: Promise<unknown> = Promise.resolve();

/** Every storage change runs here, one after another. */
function queued<T>(job: () => Promise<T>): Promise<T> {
  const next = chain.catch(() => undefined).then(job);
  chain = next;
  return next;
}

/** Resolves once every write queued so far has finished (going to the background, tests). */
export function flushAgentMindWrites(): Promise<void> {
  return queued(async () => undefined);
}

async function readRaw(key: string): Promise<{ ok: true; raw: string | null } | { ok: false }> {
  try {
    return { ok: true, raw: await AsyncStorage.getItem(key) };
  } catch {
    return { ok: false };
  }
}

export async function readAgentMind(id: AgentMindIdentity): Promise<AgentMindReadResult> {
  // Read behind any write still queued, so a read never sees an older copy than the last write.
  return queued(async () => {
    const read = await readRaw(agentMindStorageKey(id));
    if (!read.ok) return { status: 'corrupt' } as const;
    const owned = ownership(read.raw, id);
    if (owned.kind === 'empty') return { status: 'empty' } as const;
    if (owned.kind === 'foreign') return { status: 'foreign' } as const;
    if (owned.kind === 'corrupt') return { status: 'corrupt' } as const;
    const mind = record(owned.value.mind);
    // A mind filed for another campus inside our envelope is not ours either.
    if (mind && typeof mind.schoolId === 'string' && mind.schoolId !== id.schoolId) return { status: 'foreign' } as const;
    const state = mind ? parseAgentMind(mind, id.schoolId) : null;
    if (!state) return { status: 'corrupt' } as const;
    const savedAt = typeof owned.value.savedAt === 'number' && Number.isFinite(owned.value.savedAt) ? owned.value.savedAt : state.updatedAt;
    return { status: 'ok', state, savedAt } as const;
  });
}

/**
 * History and habits are the first things to let go of when the phone is short of room:
 * closed insights go, and the activity log keeps its newest 60 visits. Same rule as the web store.
 */
export function lighterAgentMind(state: AgentMindState, now: number): AgentMindState {
  const closed = new Set(recentAgentInsights(state.insights, now, state.insights.length).map((item) => item.id));
  return {
    ...state,
    insights: state.insights.filter((item) => !closed.has(item.id)),
    activity: state.activity.slice(-60),
  };
}

function envelopeText(id: AgentMindIdentity, state: AgentMindState, savedAt: number): string {
  const envelope: Envelope & { mind: AgentMindState } = {
    version: AGENT_STORE_VERSION,
    owner: id.owner,
    schoolId: id.schoolId,
    savedAt,
    // serializeAgentMind is JSON.stringify(state); the state is nested as an object, not as text in text.
    mind: JSON.parse(serializeAgentMind(state)) as AgentMindState,
  };
  return JSON.stringify(envelope);
}

/**
 * Store the state for this identity.
 * - 'saved': stored as given.
 * - 'lighter': too large, stored without closed insights and older activity (lighterAgentMind
 *   with state.updatedAt as the clock); the caller may apply the same function to its own copy.
 * - 'failed': not stored. Storage refused it, it is too large even when lighter, a state of another
 *   campus was given, or the key holds a copy that is another owner's or cannot be read (never
 *   overwritten). The caller keeps working in memory.
 */
export async function writeAgentMind(id: AgentMindIdentity, state: AgentMindState): Promise<'saved' | 'lighter' | 'failed'> {
  if (!state || state.schoolId !== id.schoolId) return 'failed';
  return queued(async () => {
    const key = agentMindStorageKey(id);
    const read = await readRaw(key);
    if (!read.ok) return 'failed' as const;
    const owned = ownership(read.raw, id);
    if (owned.kind === 'foreign' || owned.kind === 'corrupt') return 'failed' as const;
    if (owned.kind === 'mine') {
      const mind = record(owned.value.mind);
      if (mind && typeof mind.schoolId === 'string' && mind.schoolId !== id.schoolId) return 'failed' as const;
      // Our own envelope with a mind that no longer parses is not overwritten either: it is reported
      // as corrupt on read, and only the user's erase removes it.
      if (!mind || !parseAgentMind(mind, id.schoolId)) return 'failed' as const;
    }
    const savedAt = state.updatedAt;
    const attempt = async (value: AgentMindState): Promise<boolean> => {
      const text = envelopeText(id, value, savedAt);
      if (text.length > AGENT_MIND_MAX_BYTES) return false;
      try {
        await AsyncStorage.setItem(key, text);
        return true;
      } catch {
        return false;
      }
    };
    if (await attempt(state)) return 'saved' as const;
    if (await attempt(lighterAgentMind(state, state.updatedAt))) return 'lighter' as const;
    return 'failed' as const;
  });
}

/**
 * The user's erase: removes this identity's mind and notification ledger. A key that holds another
 * owner's copy is left alone; an unreadable copy at our key is removed, since erasing is what the
 * user asked for and nothing in it can be shown.
 */
export async function removeAgentMind(id: AgentMindIdentity): Promise<void> {
  await queued(async () => {
    for (const key of [agentMindStorageKey(id), agentNotifiedStorageKey(id)]) {
      const read = await readRaw(key);
      if (!read.ok) continue;
      if (ownership(read.raw, id).kind === 'foreign') continue;
      try {
        await AsyncStorage.removeItem(key);
      } catch {
        // Nothing more can be done; the copy stays unreadable to anyone else anyway.
      }
    }
  });
}

/**
 * What must survive a restart. Clock stamps and wording that change on every pass are left out, so
 * an uneventful minute does not rewrite storage. Port of agentMindFingerprint in
 * apps/web/src/lib/agentPerception/store.ts; keep the two in step.
 */
export function agentMindFingerprint(state: AgentMindState): string {
  const world = state.world;
  return JSON.stringify([
    state.settings,
    state.memories,
    state.watches,
    state.reminders,
    // A follow-up can be the only change. Keep its original clock and every clarification field,
    // and save its removal so an interrupted conversation cannot reopen it after a restart.
    state.asked,
    state.stats,
    state.lastSeenAt,
    state.pausedUntil,
    state.reader,
    state.insights.map((item) => [item.id, item.state, item.stage, item.level, item.snoozedUntil, item.closedAt]),
    world
      ? [
          Object.entries(world.coverage).map(([domain, coverage]) => [
            domain,
            coverage?.status,
            coverage?.note,
            // Device-local sources are re-read on every pass; only a network read's age matters.
            DEVICE_DOMAINS.has(domain) ? 0 : coverage?.checkedAt,
          ]),
          world.signals.map((signal) => [signal.id, signal.version]),
        ]
      : null,
    // The whole log: a late visit in a full log, or a visit that only gained its label, keeps the
    // size and newest stamp the same and would otherwise never be saved by a background pass.
    state.activity.map((event) => [event.at, event.area, event.href, event.label]),
  ]);
}

/**
 * One system notification the planner handed to the OS (design C.6). `cancelledAt` is set by the
 * scheduler when it took the notification back itself, so it is never counted as delivered.
 */
export type AgentNotifiedEntry = {
  identifier: string;
  insightId: string;
  level: string;
  fireAt: number;
  cancelledAt?: number | null;
};

function notifiedEntry(value: unknown): AgentNotifiedEntry | null {
  const row = record(value);
  if (!row) return null;
  const { identifier, insightId, level, fireAt, cancelledAt } = row;
  if (typeof identifier !== 'string' || !identifier || identifier.length > 200) return null;
  if (typeof insightId !== 'string' || !insightId || insightId.length > 400) return null;
  if (typeof level !== 'string' || !level || level.length > 40) return null;
  if (typeof fireAt !== 'number' || !Number.isFinite(fireAt) || fireAt <= 0) return null;
  const entry: AgentNotifiedEntry = { identifier, insightId, level, fireAt: Math.trunc(fireAt) };
  if (typeof cancelledAt === 'number' && Number.isFinite(cancelledAt) && cancelledAt > 0) entry.cancelledAt = Math.trunc(cancelledAt);
  return entry;
}

/**
 * Valid entries only, one per identifier (the last one given wins), none older than
 * AGENT_NOTIFIED_KEEP_MS past its fireAt, at most AGENT_NOTIFIED_MAX keeping the latest fireAt,
 * sorted by fireAt.
 */
export function pruneAgentNotified(entries: readonly unknown[], now: number): AgentNotifiedEntry[] {
  const byId = new Map<string, AgentNotifiedEntry>();
  for (const item of Array.isArray(entries) ? entries : []) {
    const entry = notifiedEntry(item);
    if (!entry || entry.fireAt + AGENT_NOTIFIED_KEEP_MS < now) continue;
    byId.delete(entry.identifier);
    byId.set(entry.identifier, entry);
  }
  return [...byId.values()]
    .sort((a, b) => a.fireAt - b.fireAt || (a.identifier < b.identifier ? -1 : a.identifier > b.identifier ? 1 : 0))
    .slice(-AGENT_NOTIFIED_MAX);
}

/** The ledger for this identity, pruned at `now`; [] when there is none, it is unreadable or another owner's. */
export async function readAgentNotified(id: AgentMindIdentity, now: number = Date.now()): Promise<AgentNotifiedEntry[]> {
  return queued(async () => {
    const read = await readRaw(agentNotifiedStorageKey(id));
    if (!read.ok) return [];
    const owned = ownership(read.raw, id);
    if (owned.kind !== 'mine' || !Array.isArray(owned.value.entries)) return [];
    return pruneAgentNotified(owned.value.entries, now);
  });
}

/**
 * Replace the ledger (pruned at `now`). Refused when the key holds another owner's ledger or one
 * that cannot be read. Returns whether it was stored.
 */
export async function writeAgentNotified(
  id: AgentMindIdentity,
  entries: readonly AgentNotifiedEntry[],
  now: number = Date.now(),
): Promise<boolean> {
  return queued(async () => {
    const key = agentNotifiedStorageKey(id);
    const read = await readRaw(key);
    if (!read.ok) return false;
    const owned = ownership(read.raw, id);
    if (owned.kind === 'foreign' || owned.kind === 'corrupt') return false;
    const text = JSON.stringify({
      version: AGENT_STORE_VERSION,
      owner: id.owner,
      schoolId: id.schoolId,
      entries: pruneAgentNotified(entries, now),
    });
    try {
      await AsyncStorage.setItem(key, text);
      return true;
    } catch {
      return false;
    }
  });
}
