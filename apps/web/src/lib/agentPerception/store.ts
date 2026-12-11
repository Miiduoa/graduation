'use client';

import {
  AGENT_MIND_MAX_BYTES,
  parseAgentMind,
  serializeAgentMind,
  type AgentMindState,
} from '@campus/shared/src/agentMind';
import { recentAgentInsights } from '@campus/shared/src/agentInsights';

/**
 * Where the assistant's attention state lives on this device.
 *
 * One record per account and campus in localStorage. Nothing here is sent
 * anywhere: the state is what the device itself read, plus what the user told
 * the assistant to remember, watch and remind.
 */
export type AgentMindScope = { owner: string; schoolId: string };

const PREFIX = 'campus.agent-mind.v1:';
/**
 * Sources read from this device on every pass, stamped with the pass's own clock. Their age says
 * nothing another tab needs (each tab re-reads them itself), so it must not count as a change:
 * otherwise every pass of a user with a dormitory notebook rewrites storage and wakes every tab.
 */
const DEVICE_DOMAINS: ReadonlySet<string> = new Set(['class', 'calendar', 'dormitory']);

export function agentMindStorageKey(scope: AgentMindScope): string {
  return `${PREFIX}${encodeURIComponent(scope.owner)}:${encodeURIComponent(scope.schoolId)}`;
}

/** The saved state, or null when there is none, it cannot be read, or storage is blocked. */
export function readAgentMind(scope: AgentMindScope): AgentMindState | null {
  try {
    const raw = window.localStorage.getItem(agentMindStorageKey(scope));
    return raw ? parseAgentMind(raw, scope.schoolId) : null;
  } catch {
    return null;
  }
}

/** History and habits are the first things to let go of when the device is short of room. */
function lighter(state: AgentMindState, now: number): AgentMindState {
  const closed = new Set(recentAgentInsights(state.insights, now, state.insights.length).map((record) => record.id));
  return {
    ...state,
    insights: state.insights.filter((record) => !closed.has(record.id)),
    activity: state.activity.slice(-60),
  };
}

/**
 * Returns the state as it was actually stored (history may have been trimmed to
 * fit), or null when the browser refused the write (private mode, quota). The
 * caller then keeps working in memory.
 */
export function writeAgentMind(scope: AgentMindScope, state: AgentMindState, now: number): AgentMindState | null {
  const key = agentMindStorageKey(scope);
  const attempt = (value: AgentMindState) => {
    const text = serializeAgentMind(value);
    if (text.length > AGENT_MIND_MAX_BYTES) return null;
    try {
      window.localStorage.setItem(key, text);
      return value;
    } catch {
      return null;
    }
  };
  return attempt(state) ?? attempt(lighter(state, now));
}

export function removeAgentMind(scope: AgentMindScope): void {
  try {
    window.localStorage.removeItem(agentMindStorageKey(scope));
  } catch {
    // Nothing was stored if storage is blocked.
  }
}

function isLocalStorage(area: Storage): boolean {
  try {
    return area === window.localStorage;
  } catch {
    return false;
  }
}

/**
 * Another tab saved or erased this scope's state. Unrelated storage traffic is
 * ignored. `erased` is true when the record is gone (the user cleared it there).
 */
export function subscribeAgentMind(scope: AgentMindScope, onChange: (erased: boolean) => void): () => void {
  const key = agentMindStorageKey(scope);
  const onStorage = (event: StorageEvent) => {
    // sessionStorage changes (and a sessionStorage.clear(), whose key is also null) fire the same event.
    if (event.storageArea && !isLocalStorage(event.storageArea)) return;
    if (event.key === null) onChange(true);
    else if (event.key === key) onChange(event.newValue === null);
  };
  window.addEventListener('storage', onStorage);
  return () => window.removeEventListener('storage', onStorage);
}

/**
 * What must survive a reload. Clock stamps and wording that change on every
 * pass are left out, so an uneventful minute does not rewrite storage (every
 * write wakes each other open tab).
 */
export function agentMindFingerprint(state: AgentMindState): string {
  const world = state.world;
  return JSON.stringify([
    state.settings,
    state.memories,
    state.watches,
    state.reminders,
    // A follow-up and its removal are durable decisions, even when their timestamp is unchanged.
    state.asked,
    state.stats,
    state.lastSeenAt,
    state.pausedUntil,
    state.reader,
    state.insights.map((record) => [record.id, record.state, record.stage, record.level, record.snoozedUntil, record.closedAt]),
    world
      ? [
          Object.entries(world.coverage).map(([domain, coverage]) => [
            domain,
            coverage?.status,
            coverage?.note,
            // Device-local sources are re-read on every pass; only a network read's age matters to other tabs.
            DEVICE_DOMAINS.has(domain) ? 0 : coverage?.checkedAt,
          ]),
          world.signals.map((signal) => [signal.id, signal.version]),
        ]
      : null,
    // The whole log, not just its size and newest stamp: a late visit in a full log, or a visit that only
    // gained its page title, keeps both the same and would otherwise never be saved by a background pass.
    state.activity.map((event) => [event.at, event.area, event.href, event.label]),
  ]);
}
