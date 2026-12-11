import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import type { AgentMindState } from '@campus/shared/src/agentMind';
import type { AgentWorld } from '@campus/shared/src/agentPerception';
import { classRemindersEnabled } from '../classReminders';
import { agentMindIdentityFromScope, agentMindScopeKey, type AgentMindIdentity } from './identity';
import {
  agentNotificationData,
  isAgentNotificationData,
  isAgentNotificationIdentifier,
  planAgentNotifications,
  type AgentPlanItem,
} from './notificationPlan';
import { readAgentNotified, writeAgentNotified, type AgentNotifiedEntry } from './store';
import type { AgentNotificationPermission } from './types';

export {
  AGENT_NOTIFICATION_CATEGORY,
  AGENT_NOTIFICATION_PREFIX,
  isAgentNotificationData,
  isAgentNotificationIdentifier,
  type AgentNotificationData,
} from './notificationPlan';

/**
 * Hands the plan of "nuni 注意到" to the OS (design C.6): schedules what is missing, cancels what is
 * no longer planned or belongs to another owner, and keeps a ledger of what was handed over, so the
 * host can tell later what the system already showed while the app was closed.
 *
 * Rules:
 * - permission is never requested here; without it the plan counts as empty and ours are cancelled;
 * - every change runs through one module-level queue, and a second reconcile with the same plan
 *   makes no OS calls;
 * - a reconcile asked for before cancelAgentNotifications (sign-out, the identity changed, erase)
 *   schedules nothing and writes no ledger once that cancel was asked for;
 * - a notification we cancel ourselves leaves the ledger, so it is never reported as delivered.
 */
export const AGENT_ANDROID_CHANNEL = 'nuni-agent';
/** Of the 64 an iPhone holds, leave a few for features that schedule after us. */
export const AGENT_DEVICE_NOTIFICATION_LIMIT = 60;
export const AGENT_NOTIFICATION_BUDGET_MAX = 8;

type Request = { identifier: string; content?: { data?: unknown } | null };

let queue: Promise<unknown> = Promise.resolve();

function queued<T>(job: () => Promise<T>): Promise<T> {
  const next = queue.catch(() => undefined).then(job);
  queue = next;
  return next;
}

/** Bumped whenever ours are cancelled, so a plan asked for before that is dropped. */
let revokedAll = 0;
const revokedScopes = new Map<string, number>();
type Ticket = { scope: string; all: number; mine: number };

function ticketFor(scope: string): Ticket {
  return { scope, all: revokedAll, mine: revokedScopes.get(scope) ?? 0 };
}

function revoked(ticket: Ticket): boolean {
  return ticket.all !== revokedAll || ticket.mine !== (revokedScopes.get(ticket.scope) ?? 0);
}

let channel: Promise<void> | null = null;

/** Android: our own channel; the push path's channels are not guaranteed to exist on a device. */
export function ensureAgentNotificationChannel(): Promise<void> {
  if (Platform.OS !== 'android') return Promise.resolve();
  if (!channel) {
    channel = (async () => {
      if (typeof Notifications.setNotificationChannelAsync !== 'function') return;
      await Notifications.setNotificationChannelAsync(AGENT_ANDROID_CHANNEL, {
        name: 'nuni 注意到',
        importance: Notifications.AndroidImportance?.DEFAULT ?? 3,
      });
    })().catch(() => {
      channel = null;
    });
  }
  return channel;
}

function permissionOf(result: unknown): AgentNotificationPermission {
  const value = (result ?? {}) as { granted?: unknown; status?: unknown; ios?: { status?: unknown } };
  if (value.granted === true || value.status === 'granted') return 'granted';
  // iOS provisional and ephemeral authorization still deliver scheduled notifications.
  const ios = value.ios?.status;
  const statuses = Notifications.IosAuthorizationStatus;
  if (ios !== undefined && statuses && (ios === statuses.PROVISIONAL || ios === statuses.EPHEMERAL)) return 'granted';
  return value.status === 'denied' ? 'denied' : 'undetermined';
}

/** The OS permission, read only. */
export async function agentNotificationPermission(): Promise<AgentNotificationPermission> {
  try {
    return permissionOf(await Notifications.getPermissionsAsync());
  } catch {
    return 'undetermined';
  }
}

/**
 * Ask the OS. Only for the settings switch the person turns on (the provider's
 * requestSystemNotifications); nothing in this module calls it.
 */
export async function requestAgentNotificationPermission(): Promise<AgentNotificationPermission> {
  const current = await agentNotificationPermission();
  if (current === 'granted') return current;
  try {
    return permissionOf(await Notifications.requestPermissionsAsync());
  } catch {
    return agentNotificationPermission();
  }
}

function ours(request: Request): boolean {
  return isAgentNotificationIdentifier(request?.identifier) || isAgentNotificationData(request?.content?.data);
}

async function inventory(): Promise<Request[] | null> {
  try {
    const all = await Notifications.getAllScheduledNotificationsAsync();
    return Array.isArray(all) ? (all as Request[]) : [];
  } catch {
    return null;
  }
}

/** Pending notifications of other features (classes, personal events, laundry, ...). */
export async function countOtherPendingNotifications(): Promise<number> {
  const all = await inventory();
  return all ? all.filter((request) => !ours(request)).length : AGENT_DEVICE_NOTIFICATION_LIMIT;
}

/** How many we may hold: at most 8, and never past 60 pending on the device. */
export function agentNotificationBudget(othersPending: number): number {
  const others = Number.isFinite(othersPending) ? Math.max(0, Math.trunc(othersPending)) : AGENT_DEVICE_NOTIFICATION_LIMIT;
  return Math.min(AGENT_NOTIFICATION_BUDGET_MAX, Math.max(0, AGENT_DEVICE_NOTIFICATION_LIMIT - others));
}

/**
 * Kinds another feature already alarms for (design C.5): the laundry timer always, and a class
 * starting soon when class reminders are on for the same owner and campus.
 */
export async function agentNotificationExclusions(identity: AgentMindIdentity): Promise<Set<string>> {
  const exclude = new Set<string>(['timer']);
  if (identity.kind === 'guest') return exclude;
  try {
    if (await classRemindersEnabled(agentMindScopeKey(identity))) exclude.add('class_soon');
  } catch {
    // Unknown: our own class alarm is better than none.
  }
  return exclude;
}

/** The identity a scope key names, for the ledger of a notification of another owner. */
function identityOfScope(scope: string): AgentMindIdentity | null {
  try {
    const parsed = JSON.parse(scope) as { owner?: unknown; schoolId?: unknown };
    if (typeof parsed?.owner !== 'string' || typeof parsed?.schoolId !== 'string') return null;
    return agentMindIdentityFromScope({ owner: parsed.owner, schoolId: parsed.schoolId });
  } catch {
    return null;
  }
}

/** Take cancelled identifiers out of their owners' ledgers. */
async function forgetInLedgers(cancelled: ReadonlyMap<string, Set<string>>, now: number): Promise<void> {
  for (const [scope, identifiers] of cancelled) {
    const owner = identityOfScope(scope);
    if (!owner || !identifiers.size) continue;
    const entries = await readAgentNotified(owner, now);
    const kept = entries.filter((entry) => !identifiers.has(entry.identifier));
    if (kept.length !== entries.length) await writeAgentNotified(owner, kept, now);
  }
}

/** Ours still shown in the notification centre (delivered, not yet opened or swiped away). */
async function presentedOurs(): Promise<Request[]> {
  if (typeof Notifications.getPresentedNotificationsAsync !== 'function') return [];
  try {
    const shown = await Notifications.getPresentedNotificationsAsync();
    if (!Array.isArray(shown)) return [];
    return shown.map((item) => (item as { request?: Request } | null)?.request).filter((request): request is Request => !!request && ours(request));
  } catch {
    return [];
  }
}

/** Take ours out of the notification centre, except those whose scope `keep` accepts. */
async function dismissPresented(keep: (scope: string) => boolean): Promise<number> {
  if (typeof Notifications.dismissNotificationAsync !== 'function') return 0;
  let count = 0;
  for (const request of await presentedOurs()) {
    const data = request.content?.data;
    if (keep(isAgentNotificationData(data) ? data.scope : '')) continue;
    try {
      await Notifications.dismissNotificationAsync(request.identifier);
      count += 1;
    } catch {
      // Best effort: the person can still swipe it away.
    }
  }
  return count;
}

async function cancelOne(identifier: string): Promise<boolean> {
  try {
    await Notifications.cancelScheduledNotificationAsync(identifier);
    return true;
  } catch {
    return false;
  }
}

export type AgentReconcileResult = { status: 'done' | 'stale' | 'failed'; scheduled: number; cancelled: number; kept: number };

type ReconcileOptions = { now?: number; isCurrent?: () => boolean };

async function reconcileWith(
  ticket: Ticket,
  identity: AgentMindIdentity,
  plan: readonly AgentPlanItem[],
  options: ReconcileOptions,
): Promise<AgentReconcileResult> {
  const scope = ticket.scope;
  const result: AgentReconcileResult = { status: 'done', scheduled: 0, cancelled: 0, kept: 0 };
  const stale = () => revoked(ticket) || (options.isCurrent ? !options.isCurrent() : false);
  if (stale()) return { ...result, status: 'stale' };
  const now = options.now ?? Date.now();
  const granted = (await agentNotificationPermission()) === 'granted';
  const wanted = new Map<string, AgentPlanItem>();
  if (granted && !stale()) {
    for (const item of plan) {
      if (item && isAgentNotificationIdentifier(item.identifier) && Number.isFinite(item.fireAt) && item.fireAt > now) {
        wanted.set(item.identifier, item);
      }
    }
  }
  const pending = await inventory();
  if (!pending) return { ...result, status: 'failed' };
  const cancelledByScope = new Map<string, Set<string>>();
  const kept = new Set<string>();
  for (const request of pending.filter(ours)) {
    const data = request.content?.data;
    const owner = isAgentNotificationData(data) ? data.scope : '';
    if (owner === scope && wanted.has(request.identifier) && !kept.has(request.identifier)) {
      kept.add(request.identifier);
      continue;
    }
    // Its time has come: the system is showing it. Cancelling would race with that and lose its trace.
    if (owner === scope && isAgentNotificationData(data) && Number.isFinite(data.fireAt) && data.fireAt <= now) continue;
    if (await cancelOne(request.identifier)) {
      result.cancelled += 1;
      const set = cancelledByScope.get(owner) ?? new Set<string>();
      set.add(request.identifier);
      cancelledByScope.set(owner, set);
    }
  }
  result.kept = kept.size;
  // What the system showed for someone else (signed out meanwhile) leaves this person's screen.
  // The same person's notifications for another campus stay.
  if (!stale()) await dismissPresented((other) => identityOfScope(other)?.owner === identity.owner);
  const scheduled: AgentPlanItem[] = [];
  for (const item of wanted.values()) {
    if (kept.has(item.identifier)) continue;
    if (stale()) break;
    await ensureAgentNotificationChannel();
    try {
      const identifier = await Notifications.scheduleNotificationAsync({
        identifier: item.identifier,
        content: { title: item.title, body: item.body, data: agentNotificationData(scope, item), sound: 'default' },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: new Date(item.fireAt),
          channelId: AGENT_ANDROID_CHANNEL,
        },
      });
      if (stale()) {
        await cancelOne(identifier || item.identifier);
        break;
      }
      scheduled.push(item);
    } catch {
      // The OS refused this one; it is not in the ledger, and the next reconcile tries again.
    }
  }
  result.scheduled = scheduled.length;
  const foreign = new Map([...cancelledByScope].filter(([owner]) => owner !== scope));
  await forgetInLedgers(foreign, now);
  if (stale()) return { ...result, status: 'stale' };

  // The ledger: what is handed over now, plus what already came due and was not taken back.
  const handed = new Set([...kept, ...scheduled.map((item) => item.identifier)]);
  const mineCancelled = cancelledByScope.get(scope) ?? new Set<string>();
  const before = await readAgentNotified(identity, now);
  const next: AgentNotifiedEntry[] = before.filter(
    (entry) => !mineCancelled.has(entry.identifier) && !entry.cancelledAt && (entry.fireAt <= now || handed.has(entry.identifier)),
  );
  const known = new Set(next.map((entry) => entry.identifier));
  for (const identifier of handed) {
    const item = wanted.get(identifier);
    if (item && !known.has(identifier)) next.push({ identifier, insightId: item.insightId, level: item.level, fireAt: item.fireAt });
  }
  const print = (entries: readonly AgentNotifiedEntry[]) =>
    JSON.stringify([...entries].map((entry) => [entry.identifier, entry.fireAt]).sort());
  if (print(next) !== print(before) && !stale()) await writeAgentNotified(identity, next, now);
  return result;
}

/**
 * Make the OS hold exactly `plan` for this identity: identical ones are kept, missing ones scheduled,
 * the rest of ours cancelled (another owner's always). Permission is not requested; without it
 * everything of ours is cancelled.
 */
export function reconcileAgentNotifications(
  identity: AgentMindIdentity,
  plan: readonly AgentPlanItem[],
  options: ReconcileOptions = {},
): Promise<AgentReconcileResult> {
  const ticket = ticketFor(agentMindScopeKey(identity));
  return queued(() => reconcileWith(ticket, identity, plan, options));
}

/**
 * Plan from the state and reconcile: what the provider calls after a pass changed something
 * (onPlanNeeded, debounced). Off, without permission or for a state of another campus, the plan is
 * empty. Nothing simulated is kept.
 */
export function syncAgentNotifications(
  identity: AgentMindIdentity,
  state: AgentMindState | null,
  options: ReconcileOptions & { world?: AgentWorld | null } = {},
): Promise<AgentReconcileResult> {
  const scope = agentMindScopeKey(identity);
  const ticket = ticketFor(scope);
  return queued(async () => {
    const now = options.now ?? Date.now();
    let plan: AgentPlanItem[] = [];
    if (
      state &&
      state.schoolId === identity.schoolId &&
      state.settings.enabled &&
      state.settings.systemNotify &&
      !revoked(ticket) &&
      (await agentNotificationPermission()) === 'granted'
    ) {
      const [others, excludeKinds] = await Promise.all([countOtherPendingNotifications(), agentNotificationExclusions(identity)]);
      plan = planAgentNotifications({
        state,
        world: options.world,
        now,
        scopeKey: scope,
        excludeKinds,
        budget: agentNotificationBudget(others),
      });
    }
    return reconcileWith(ticket, identity, plan, { ...options, now });
  });
}

/**
 * Cancel ours: every one with no scope key (sign-out, no identity), else only that owner's. A plan
 * asked for before this is dropped. With `ledger` (default) the cancelled ones also leave their
 * owners' ledgers; sign-out passes false, since it clears scoped storage itself at the same time.
 * With `presented` (sign-out) the ones already shown also leave the notification centre; without
 * it (a cold start before anyone is known) the person's own shown notifications stay there.
 */
export function cancelAgentNotifications(
  scopeKey?: string | null,
  options: { ledger?: boolean; now?: number; presented?: boolean } = {},
): Promise<number> {
  if (scopeKey) revokedScopes.set(scopeKey, (revokedScopes.get(scopeKey) ?? 0) + 1);
  else revokedAll += 1;
  return queued(async () => {
    const pending = await inventory();
    if (!pending) return 0;
    const cancelled = new Map<string, Set<string>>();
    let count = 0;
    for (const request of pending.filter(ours)) {
      const data = request.content?.data;
      const owner = isAgentNotificationData(data) ? data.scope : '';
      if (scopeKey && owner !== scopeKey) continue;
      if (!(await cancelOne(request.identifier))) continue;
      count += 1;
      const set = cancelled.get(owner) ?? new Set<string>();
      set.add(request.identifier);
      cancelled.set(owner, set);
    }
    if (options.ledger !== false) await forgetInLedgers(cancelled, options.now ?? Date.now());
    if (options.presented) await dismissPresented((owner) => !!scopeKey && owner !== scopeKey);
    return count;
  });
}

/**
 * What the system already showed for this identity (amendment 5): ledger entries whose time has come,
 * that the OS no longer holds and that we did not take back. Empty without permission, since then
 * nothing was shown.
 */
export function deliveredAgentNotifications(identity: AgentMindIdentity, now: number): Promise<AgentNotifiedEntry[]> {
  return queued(async () => {
    if ((await agentNotificationPermission()) !== 'granted') return [];
    const pending = await inventory();
    if (!pending) return [];
    const held = new Set(pending.map((request) => request.identifier));
    const entries = await readAgentNotified(identity, now);
    return entries.filter((entry) => entry.fireAt <= now && !entry.cancelledAt && !held.has(entry.identifier));
  });
}
