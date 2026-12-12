import { clearTronClassDraftHandoffs } from './tronClassDraftHandoff';
import type { TronClassConnection, TronClassSnapshot } from './tronClassIntegrationTypes';

/** A session context is part of the identity; a later login cannot reuse earlier data. */
export type TronClassSnapshotScope =
  | { kind: 'platform'; accountId: string; context: string; schoolId: 'pu' }
  | { kind: 'firebase'; uid: string; schoolId: 'pu' };

export const TRONCLASS_SNAPSHOT_MAX_AGE_MS = 5 * 60_000;
export const TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS = 60_000;
const MAX_SCOPES = 8;

type Entry = { snapshot: TronClassSnapshot; fetchedAt: number; storedAt: number; includesCourseContents: boolean };
const snapshots = new Map<string, Entry>();
const guards = new Map<string, object>();
type InvalidationSource = 'local' | 'remote';
type Subscriber = {
  scope: TronClassSnapshotScope;
  notify: (source: InvalidationSource) => void;
};
const subscribers = new Map<string, Set<Subscriber>>();
const channels = new Map<string, { channel: BroadcastChannel; users: number }>();
const connectionListeners = new Set<{ name: string; notify: () => void }>();

export function subscribeTronClassConnectionSettled(scope: TronClassSnapshotScope, notify: () => void): () => void {
  const listener = { name: channelName(scope), notify };
  connectionListeners.add(listener);
  // Retain the existing cross-tab channel even when no coursework view is mounted.
  const unsubscribe = subscribeTronClassSnapshotInvalidation(scope, () => {});
  return () => { connectionListeners.delete(listener); unsubscribe(); };
}

function notifyConnectionListeners(name: string) {
  for (const listener of [...connectionListeners]) {
    if (listener.name === name) listener.notify();
  }
}

function scopeKey(scope: TronClassSnapshotScope): string | null {
  if (scope.schoolId !== 'pu') return null;
  if (scope.kind === 'platform') {
    if (!scope.accountId.trim() || !scope.context.trim()) return null;
    return JSON.stringify(['platform', scope.accountId, scope.context, scope.schoolId]);
  }
  if (scope.kind === 'firebase' && scope.uid.trim()) {
    return JSON.stringify(['firebase', scope.uid, scope.schoolId]);
  }
  return null;
}

function channelName(scope: TronClassSnapshotScope): string {
  // The session context is a credential. Only the non-secret owner identifies
  // tabs sharing a binding; the message contains no identity or coursework.
  return JSON.stringify(['nuni-tronclass-connection', scope.kind,
    scope.kind === 'platform' ? scope.accountId : scope.uid, scope.schoolId]);
}

/** Only keys created by scopeKey enter these maps. Never send the context. */
function channelNameForKey(key: string): string {
  const parts = JSON.parse(key) as string[];
  return JSON.stringify(['nuni-tronclass-connection', parts[0], parts[1], parts[parts.length - 1]]);
}

function retire(key: string) {
  snapshots.delete(key);
  guards.delete(key);
}

/** Retire all matching scopes before notifying any view. */
function invalidateOwnerScopes(name: string, exceptKey?: string) {
  const keys = new Set([...snapshots.keys(), ...guards.keys(), ...subscribers.keys()]);
  const matching = [...keys].filter(key => key !== exceptKey && channelNameForKey(key) === name);
  for (const key of matching) retire(key);
  dispatchInvalidation(matching, 'remote');
}

function notifySubscriber(subscriber: Subscriber, source: InvalidationSource) {
  try {
    subscriber.notify(source);
  } catch {
    // A broken view must not prevent other views from dropping private data.
  }
}

/** Snapshot recipients before any callback can mount or unmount another view. */
function dispatchInvalidation(keys: Iterable<string>, source: InvalidationSource, origin?: TronClassSnapshotScope) {
  const recipients = [...keys].map(key => ({ key, listeners: [...(subscribers.get(key) ?? [])] }));
  for (const { key, listeners } of recipients) {
    for (const subscriber of listeners) {
      if (subscriber.scope !== origin && subscribers.get(key)?.has(subscriber)) {
        notifySubscriber(subscriber, source);
      }
    }
  }
}

function invalidate(key: string, source: InvalidationSource, origin?: TronClassSnapshotScope) {
  retire(key);
  dispatchInvalidation([key], source, origin);
}

/** Capture before status or coursework I/O. Invalidation retires even empty-cache reads. */
export function captureTronClassSnapshotGuard(scope: TronClassSnapshotScope): () => boolean {
  const key = scopeKey(scope);
  if (typeof window === 'undefined' || !key) return () => false;
  let guard = guards.get(key);
  if (!guard) {
    guard = {};
    guards.set(key, guard);
    while (guards.size > MAX_SCOPES) guards.delete(guards.keys().next().value!);
  }
  return () => guards.get(key) === guard;
}

export function subscribeTronClassSnapshotInvalidation(
  scope: TronClassSnapshotScope,
  notify: Subscriber['notify'],
): () => void {
  const key = scopeKey(scope);
  if (typeof window === 'undefined' || !key) return () => {};
  const subscription = { scope, notify };
  const listeners = subscribers.get(key) ?? new Set<Subscriber>();
  listeners.add(subscription);
  subscribers.set(key, listeners);
  const name = channelName(scope);
  let shared = channels.get(name);
  if (!shared && typeof window.BroadcastChannel === 'function') {
    try {
      const channel = new window.BroadcastChannel(name);
      channel.onmessage = (event: MessageEvent<unknown>) => {
        if (event.data !== 'connection-settled') return;
        // A retained snapshot or in-flight request can outlive its view.
        // Retire those scopes too while another view keeps this owner channel open.
        invalidateOwnerScopes(name);
        notifyConnectionListeners(name);
      };
      shared = { channel, users: 0 };
      channels.set(name, shared);
    } catch {
      // Focus/status verification remains available when browser messaging is blocked.
    }
  }
  if (shared) shared.users++;
  return () => {
    if (!listeners.delete(subscription)) return;
    if (!listeners.size) subscribers.delete(key);
    if (shared && --shared.users === 0) {
      shared.channel.close();
      channels.delete(name);
    }
  };
}

/** A completed or uncertain mutation asks other tabs to verify their own server state. */
export function notifyTronClassConnectionSettled(scope: TronClassSnapshotScope): void {
  const key = scopeKey(scope);
  if (typeof window === 'undefined' || !key) return;
  const name = channelName(scope);
  // BroadcastChannel does not deliver to its own sender. Retire other local
  // login contexts even when browser messaging is unavailable, but preserve
  // the initiating context's freshly verified status and request guard.
  invalidateOwnerScopes(name, key);
  notifyConnectionListeners(name);
  if (typeof window.BroadcastChannel !== 'function') return;
  let temporary: BroadcastChannel | undefined;
  try {
    const channel = channels.get(name)?.channel ?? (temporary = new window.BroadcastChannel(name));
    channel.postMessage('connection-settled');
  } catch {
    // Losing a notification never changes the outcome of the connection request.
  } finally {
    temporary?.close();
  }
}

function validRevision(value: string | null): value is string {
  return typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
}

function fresh(entry: Entry, now: number): boolean {
  return Number.isFinite(entry.fetchedAt) &&
    entry.fetchedAt <= now + TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS &&
    now - entry.fetchedAt < TRONCLASS_SNAPSHOT_MAX_AGE_MS &&
    // A local clock rollback must not extend the lifetime of private data.
    now >= entry.storedAt &&
    now - entry.storedAt < TRONCLASS_SNAPSHOT_MAX_AGE_MS;
}

function prune(now: number) {
  for (const [key, entry] of snapshots) {
    if (!fresh(entry, now)) snapshots.delete(key);
  }
}

function copySnapshot(snapshot: TronClassSnapshot): TronClassSnapshot {
  return {
    ...snapshot,
    courses: snapshot.courses.map(course => ({ ...course, teachers: [...course.teachers] })),
    homework: snapshot.homework.map(item => ({ ...item })),
    announcements: snapshot.announcements.map(item => ({ ...item })),
    ...(snapshot.otherActivities && { otherActivities: snapshot.otherActivities.map(item => ({ ...item })) }),
    materials: snapshot.materials.map(item => ({ ...item, files: item.files.map(file => ({ ...file })) })),
    errors: snapshot.errors.map(error => ({ ...error })),
  };
}

/**
 * Reuse a dated display snapshot only after the caller has freshly checked status
 * and accepted this binding. A cache hit never proves upstream authentication,
 * authorizes an action, or replaces assignment preparation/receipt verification.
 */
export function readTronClassSnapshot(
  scope: TronClassSnapshotScope,
  connection: TronClassConnection | null,
  requireCourseContents = false,
): TronClassSnapshot | null {
  // Never retain private data in an SSR worker shared by multiple visitors.
  if (typeof window === 'undefined') return null;
  const key = scopeKey(scope);
  if (!key) return null;
  const now = Date.now();
  prune(now);
  const expiresAt = connection?.expiresAt === null ? null : Date.parse(connection?.expiresAt ?? '');
  if (!connection?.connected || connection.schoolId !== scope.schoolId ||
    !validRevision(connection.revision) ||
    (expiresAt !== null && (!Number.isFinite(expiresAt) || expiresAt <= now))) {
    return null;
  }
  const entry = snapshots.get(key);
  if (!entry || (requireCourseContents && !entry.includesCourseContents)) return null;
  if (entry.snapshot.revision !== connection.revision) {
    return null;
  }
  // Return detached data so a workspace's local submission update cannot mutate
  // another page's display before that page rechecks its own status.
  return copySnapshot(entry.snapshot);
}

/** A matching course read may retain an existing overview, never create or refresh one. */
export function canRetainTronClassSnapshotAfterCourseRead(
  scope: TronClassSnapshotScope,
  connection: TronClassConnection,
  courseId: number,
  incoming: TronClassSnapshot,
): boolean {
  if (!Number.isSafeInteger(courseId) || courseId <= 0 || incoming.revision !== connection.revision) return false;
  const cached = readTronClassSnapshot(scope, connection);
  if (!cached) return false;
  const now = Date.now();
  const age = now - Date.parse(incoming.fetchedAt);
  if (!Number.isFinite(age) || age >= TRONCLASS_SNAPSHOT_MAX_AGE_MS || age < -TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS ||
    Date.parse(incoming.fetchedAt) < Date.parse(cached.fetchedAt)) return false;
  const complete = (value: TronClassSnapshot) => value.partial === false && Array.isArray(value.errors) &&
    value.errors.length === 0 && Array.isArray(value.courses) && Array.isArray(value.homework) &&
    new Set(value.courses.map(course => course.id)).size === value.courses.length &&
    value.courses.every(course => Number.isSafeInteger(course.id) && course.id > 0 &&
      (course.courseRole === 'student' || course.courseRole === 'teacher'));
  if (!complete(cached) || !complete(incoming) ||
    incoming.courses.filter(course => course.id === courseId).length !== 1 ||
    incoming.homework.some(item => item.courseId !== courseId)) return false;
  const courses = (value: TronClassSnapshot) => JSON.stringify([...value.courses].sort((a, b) => a.id - b.id));
  if (courses(cached) !== courses(incoming)) return false;
  const previous = cached.homework.filter(item => item.courseId === courseId);
  const current = incoming.homework;
  const confirmed = (items: typeof current) => new Set(items.map(item => item.id)).size === items.length &&
    items.every(item => Number.isSafeInteger(item.id) && item.id > 0 && typeof item.submitted === 'boolean');
  if (!confirmed(previous) || !confirmed(current)) return false;
  return JSON.stringify([...previous].sort((a, b) => a.id - b.id)) ===
    JSON.stringify([...current].sort((a, b) => a.id - b.id));
}

/**
 * Call only for a validated, still-active response. Single-course requests cannot
 * stand in for an all-course read. An 'overview' also requested announcements,
 * materials and activities. Partial reads of either scope keep their warnings.
 * The caller must invalidate on logout, rejected access, rebinding and mutation.
 */
export function publishTronClassSnapshot(
  scope: TronClassSnapshotScope,
  expectedRevision: string,
  snapshot: TronClassSnapshot,
  coverage: 'all' | 'overview' | 'course',
): boolean {
  if (typeof window === 'undefined' || coverage === 'course') return false;
  const key = scopeKey(scope);
  if (!key || !validRevision(expectedRevision) || snapshot.revision !== expectedRevision) return false;
  const now = Date.now();
  const entry: Entry = { snapshot, fetchedAt: Date.parse(snapshot.fetchedAt), storedAt: now, includesCourseContents: coverage === 'overview' };
  prune(now);
  if (!fresh(entry, now)) return false;
  const previous = snapshots.get(key);
  if (previous && (entry.fetchedAt < previous.fetchedAt ||
    (entry.fetchedAt === previous.fetchedAt && (previous.includesCourseContents || !entry.includesCourseContents)))) return false;
  snapshots.delete(key);
  snapshots.set(key, { ...entry, snapshot: copySnapshot(snapshot) });
  while (snapshots.size > MAX_SCOPES) {
    const oldest = snapshots.keys().next().value;
    if (oldest === undefined) break;
    snapshots.delete(oldest);
  }
  return true;
}

/** Remaining display lifetime of this exact snapshot, bounded by source AND memory age.
 * Passive display checks must never evict a newer binding's fresh snapshot.
 */
export function getTronClassSnapshotRemainingMs(
  scope: TronClassSnapshotScope,
  snapshot: Pick<TronClassSnapshot, 'revision' | 'fetchedAt'>,
): number | null {
  if (typeof window === 'undefined') return null;
  const key = scopeKey(scope);
  const entry = key ? snapshots.get(key) : undefined;
  if (!key || !entry) return null;
  const now = Date.now();
  if (!fresh(entry, now)) {
    // Once observed stale, an entry must not become readable again after a
    // clock adjustment. Do not retire an active request or a fresh replacement.
    snapshots.delete(key);
    return null;
  }
  if (entry.snapshot.revision !== snapshot.revision ||
    entry.snapshot.fetchedAt !== snapshot.fetchedAt) return null;
  return Math.min(entry.fetchedAt, entry.storedAt) + TRONCLASS_SNAPSHOT_MAX_AGE_MS - now;
}

export function isCurrentTronClassSnapshot(
  scope: TronClassSnapshotScope,
  snapshot: Pick<TronClassSnapshot, 'revision' | 'fetchedAt'>,
): boolean {
  return getTronClassSnapshotRemainingMs(scope, snapshot) !== null;
}

export function invalidateTronClassSnapshot(scope: TronClassSnapshotScope): void {
  const key = scopeKey(scope);
  if (key) invalidate(key, 'local', scope);
}

/** Clear browser memory when the overall authentication boundary is discarded. */
export function clearTronClassSnapshotContinuity(): void {
  clearTronClassDraftHandoffs();
  snapshots.clear();
  guards.clear();
  dispatchInvalidation(subscribers.keys(), 'local');
}
