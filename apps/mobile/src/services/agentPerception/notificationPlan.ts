import type { AgentInsightKind, AgentInsightRecord } from '@campus/shared/src/agentInsights';
import { attendAgentMind, pickAgentNudge, type AgentMindState } from '@campus/shared/src/agentMind';
import { agentDayStart, buildAgentWorld, type AgentWorld } from '@campus/shared/src/agentPerception';
import {
  AGENT_REMINDER_LAPSE_MS,
  agentReminderIdOfInsight,
  agentReminderInsightId,
  nextAgentReminderAt,
  type AgentReminder,
} from '@campus/shared/src/agentReminders';

/**
 * Which system notifications "nuni 注意到" asks the phone to show while the app is closed (design C.4).
 *
 * Pure: no storage, no OS calls. The phone does not watch anything while the app is closed, so the
 * plan can only be honest about what it already knows: it runs the engine forward on the world as
 * it is now, at the instants where something can change, and keeps what each simulated pass would
 * announce as a system notification. Each pass announces only among the insights that pass itself
 * raised (as the web engine's announce() does), and pickAgentNudge applies quiet hours, the pause
 * and muted kinds at the simulated time; a reminder the person set still goes through, as in the
 * engine. Nothing simulated is returned or saved: only the list of notifications.
 */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** == AGENT_WORLD_CARRY_MS: how long the world as read now stays the engine's world. */
export const AGENT_PLAN_HORIZON_MS = 36 * HOUR;
/** Reminders the person set are planned this far ahead; they need no world. */
export const AGENT_PLAN_REMINDER_HORIZON_MS = 7 * DAY;
export const AGENT_PLAN_MAX_PASSES = 400;
/** Instants nothing in particular points at are still looked at this often. */
export const AGENT_PLAN_SAFETY_GRID_MS = 30 * MINUTE;
/** The notification title; the body is the engine's own text. */
export const AGENT_NOTIFICATION_TITLE = 'nuni 注意到';

/** What a planned notification carries, so a tap can be traced back to its owner and insight. */
export const AGENT_NOTIFICATION_CATEGORY = 'agent_perception_v1';
export const AGENT_NOTIFICATION_PREFIX = 'nuni-agent.';

export type AgentNotificationData = {
  category: typeof AGENT_NOTIFICATION_CATEGORY;
  /** agentMindScopeKey of the identity it was planned for. */
  scope: string;
  insightId: string;
  href: string | null;
  fireAt: number;
  level: string;
};

/** True for the payload of a notification "nuni 注意到" planned (and for nothing else). */
export function isAgentNotificationData(data: unknown): data is AgentNotificationData {
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return false;
  const row = data as Record<string, unknown>;
  return row.category === AGENT_NOTIFICATION_CATEGORY && typeof row.scope === 'string' && typeof row.insightId === 'string';
}

export function isAgentNotificationIdentifier(identifier: unknown): boolean {
  return typeof identifier === 'string' && identifier.startsWith(AGENT_NOTIFICATION_PREFIX);
}

export type AgentPlanItem = {
  identifier: string;
  fireAt: number;
  insightId: string;
  kind: AgentInsightKind;
  level: string;
  title: string;
  body: string;
  href: string | null;
};

export type AgentPlanInput = {
  state: AgentMindState;
  /** The world as read now; defaults to state.world. */
  world?: AgentWorld | null;
  now: number;
  scopeKey: string;
  /** Kinds another feature of the phone already alarms for (laundry timers, class reminders). */
  excludeKinds?: ReadonlySet<string>;
  /** How many notifications the phone may hold for us. */
  budget: number;
};

/** 32-bit FNV-1a over UTF-16 code units, from a given basis. */
function fnv1a(text: string, basis: number): string {
  let hash = basis >>> 0;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * The OS identifier of a planned notification. Its content is part of it, so a changed text gets a
 * new identifier and reconcile never leaves stale wording behind.
 */
export function agentNotificationIdentifier(scopeKey: string, item: Omit<AgentPlanItem, 'identifier'>): string {
  const text = [scopeKey, item.insightId, item.level, item.fireAt, item.title, item.body, item.href ?? ''].join('\u0001');
  return `${AGENT_NOTIFICATION_PREFIX}${fnv1a(text, 0x811c9dc5)}${fnv1a(text, 0x050c5d1f)}`;
}

export function agentNotificationData(scopeKey: string, item: AgentPlanItem): AgentNotificationData {
  return {
    category: AGENT_NOTIFICATION_CATEGORY,
    scope: scopeKey,
    insightId: item.insightId,
    href: item.href,
    fireAt: item.fireAt,
    level: item.level,
  };
}

function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function minutesOf(clock: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(clock);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
}

/** Open reminders' occurrences after `now` and up to `until`, in order, at most `max` each. */
function reminderOccurrences(reminder: AgentReminder, now: number, until: number, max = 16): number[] {
  if (!reminder || reminder.doneAt !== null || !finite(reminder.at)) return [];
  const result: number[] = [];
  let at = reminder.repeat && reminder.at <= now ? nextAgentReminderAt(reminder, now) : reminder.at;
  while (finite(at) && at <= until && result.length < max) {
    if (at > now) result.push(at);
    if (!reminder.repeat) break;
    const next = nextAgentReminderAt({ at, repeat: reminder.repeat }, at);
    if (!(next > at)) break;
    at = next;
  }
  return result;
}

/**
 * The instants in (now, now + 36 h] where a pass could raise something worth a system notification,
 * sorted, unique and at most AGENT_PLAN_MAX_PASSES: class and event starts minus the lead, deadline
 * steps, reminder occurrences and their lapse, snooze wake-ups, the end of a pause, the edges of the
 * quiet window, and a 30-minute safety grid (dropped first when there are too many).
 */
export function agentPlanCandidateInstants(state: AgentMindState, world: AgentWorld | null, now: number): number[] {
  const until = now + AGENT_PLAN_HORIZON_MS;
  const specific = new Set<number>();
  const add = (at: unknown) => {
    if (finite(at) && at > now && at <= until) specific.add(Math.trunc(at));
  };
  const lead = Math.max(5, Math.min(120, finite(state.settings.leadMinutes) ? state.settings.leadMinutes : 30)) * MINUTE;
  for (const signal of world?.signals ?? []) {
    if (finite(signal.startsAt)) {
      add(signal.startsAt - lead);
      add(signal.startsAt);
    }
    if (finite(signal.endsAt)) {
      add(signal.endsAt - 5 * MINUTE);
      add(signal.endsAt);
    }
    if (finite(signal.dueAt)) {
      for (const before of [3 * DAY, DAY, 3 * HOUR, HOUR, 0]) add(signal.dueAt - before);
    }
  }
  for (const reminder of state.reminders) {
    for (const at of reminderOccurrences(reminder, now, until)) {
      add(at);
      add(at + AGENT_REMINDER_LAPSE_MS + 1);
    }
    // A reminder due now lapses inside the horizon; a repeating one then moves to its next time.
    if (reminder && reminder.doneAt === null && finite(reminder.at) && reminder.at <= now) add(reminder.at + AGENT_REMINDER_LAPSE_MS + 1);
  }
  for (const record of state.insights) {
    add(record.validUntil);
    if (record.state === 'snoozed') add(record.snoozedUntil);
  }
  add(state.pausedUntil);
  const dayStart = agentDayStart(now);
  const quiet = state.settings.quiet;
  const edges = quiet.enabled ? [minutesOf(quiet.start), minutesOf(quiet.end)] : [];
  for (let day = 0; day <= 2; day += 1) {
    for (const minutes of edges) if (minutes !== null) add(dayStart + day * DAY + minutes * MINUTE);
  }
  const grid: number[] = [];
  for (let at = dayStart + Math.floor((now - dayStart) / AGENT_PLAN_SAFETY_GRID_MS + 1) * AGENT_PLAN_SAFETY_GRID_MS; at <= until; at += AGENT_PLAN_SAFETY_GRID_MS) {
    if (at > now && !specific.has(at)) grid.push(at);
  }
  const chosen = [...specific];
  const room = AGENT_PLAN_MAX_PASSES - chosen.length;
  if (room > 0) chosen.push(...grid.slice(0, room));
  return chosen.sort((a, b) => a - b).slice(0, AGENT_PLAN_MAX_PASSES);
}

/** The engine's own text for the notification body. */
function bodyOf(record: AgentInsightRecord): string {
  return record.body ? `${record.title}\n${record.body}` : record.title;
}

/** What a pass at `now` would announce as a system notification among what it raised. */
function announced(
  next: AgentMindState,
  raised: readonly AgentInsightRecord[],
  now: number,
  exclude: ReadonlySet<string>,
): AgentInsightRecord | null {
  const ids = new Set(raised.filter((record) => !exclude.has(record.kind)).map((record) => record.id));
  if (!ids.size) return null;
  return pickAgentNudge({ ...next, insights: next.insights.filter((record) => ids.has(record.id)) }, now, 'system');
}

function itemOf(scopeKey: string, record: AgentInsightRecord, fireAt: number): AgentPlanItem {
  const base = {
    fireAt,
    insightId: record.id,
    kind: record.kind,
    level: record.level,
    title: AGENT_NOTIFICATION_TITLE,
    body: bodyOf(record),
    href: record.href ?? null,
  };
  return { identifier: agentNotificationIdentifier(scopeKey, base), ...base };
}

/**
 * The system notifications to have scheduled now, earliest first, at most `budget`. Empty when
 * noticing or system notifications are off, or there is no room.
 */
export function planAgentNotifications(input: AgentPlanInput): AgentPlanItem[] {
  const { state, scopeKey } = input;
  const now = Math.trunc(input.now);
  const budget = Math.floor(input.budget);
  if (!state || !state.settings.enabled || !state.settings.systemNotify) return [];
  if (!finite(now) || !(budget > 0)) return [];
  const exclude = input.excludeKinds ?? new Set<string>();
  const stored = input.world === undefined ? state.world : input.world;
  const world = stored && stored.schoolId === state.schoolId ? stored : buildAgentWorld({ schoolId: state.schoolId, now, parts: [] });
  const items: AgentPlanItem[] = [];

  // Within the horizon: the engine, pass after pass, on the world as it is now.
  let sim = state;
  for (const at of agentPlanCandidateInstants(state, world, now)) {
    if (items.length >= budget) break;
    const pass = attendAgentMind(sim, { world, now: at, foreground: false });
    sim = pass.state;
    if (!pass.raised.length) continue;
    const pick = announced(sim, pass.raised, at, exclude);
    if (pick) items.push(itemOf(scopeKey, pick, at));
    // pickAgentNudge names one record, but every reminder the person set is an alarm of its own:
    // two set for the same minute each get a notification, as they do beyond the horizon.
    const raised = new Set(pass.raised.map((record) => record.id));
    for (const record of sim.insights) {
      if (items.length >= budget) break;
      if (!raised.has(record.id) || record.kind !== 'reminder' || exclude.has(record.kind)) continue;
      if (agentReminderIdOfInsight(record.id) === null || (pick && record.id === pick.id)) continue;
      items.push(itemOf(scopeKey, record, at));
    }
  }

  // Beyond it, up to a week: each reminder occurrence on its own, with no world.
  const horizon = now + AGENT_PLAN_HORIZON_MS;
  const later = state.reminders
    .flatMap((reminder) =>
      reminderOccurrences(reminder, now, now + AGENT_PLAN_REMINDER_HORIZON_MS)
        .filter((at) => at > horizon)
        .map((at) => ({ reminder, at })),
    )
    .sort((a, b) => a.at - b.at || (a.reminder.id < b.reminder.id ? -1 : a.reminder.id > b.reminder.id ? 1 : 0));
  for (const { reminder, at } of later) {
    if (items.length >= budget) break;
    const alone: AgentMindState = { ...state, world: null, reminders: [{ ...reminder, at, doneAt: null }] };
    const pass = attendAgentMind(alone, { world: buildAgentWorld({ schoolId: state.schoolId, now: at, parts: [] }), now: at, foreground: false });
    const id = agentReminderInsightId({ id: reminder.id, at });
    const pick = announced(
      pass.state,
      pass.raised.filter((record) => record.id === id),
      at,
      exclude,
    );
    if (pick) items.push(itemOf(scopeKey, pick, at));
  }

  return items.sort((a, b) => a.fireAt - b.fireAt || (a.identifier < b.identifier ? -1 : 1)).slice(0, budget);
}
