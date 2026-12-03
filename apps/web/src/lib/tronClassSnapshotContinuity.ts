import type { TronClassConnection, TronClassSnapshot } from './tronClassIntegrationTypes';

/** A session context is part of the identity; a later login cannot reuse earlier data. */
export type TronClassSnapshotScope =
  | { kind: 'platform'; accountId: string; context: string; schoolId: 'pu' }
  | { kind: 'firebase'; uid: string; schoolId: 'pu' };

export const TRONCLASS_SNAPSHOT_MAX_AGE_MS = 5 * 60_000;
export const TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS = 60_000;
const MAX_SCOPES = 8;

type Entry = { snapshot: TronClassSnapshot; fetchedAt: number; storedAt: number };
const snapshots = new Map<string, Entry>();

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
    snapshots.delete(key);
    return null;
  }
  const entry = snapshots.get(key);
  if (!entry) return null;
  if (entry.snapshot.revision !== connection.revision) {
    snapshots.delete(key);
    return null;
  }
  // Return detached data so a workspace's local submission update cannot mutate
  // another page's display before that page rechecks its own status.
  return copySnapshot(entry.snapshot);
}

/**
 * Call only for a validated, still-active response. Single-course requests cannot
 * stand in for an all-course read. Partial all-course reads keep their warnings.
 * The caller must invalidate on logout, rejected access, rebinding and mutation.
 */
export function publishTronClassSnapshot(
  scope: TronClassSnapshotScope,
  expectedRevision: string,
  snapshot: TronClassSnapshot,
  coverage: 'all' | 'course',
): boolean {
  if (typeof window === 'undefined' || coverage !== 'all') return false;
  const key = scopeKey(scope);
  if (!key || !validRevision(expectedRevision) || snapshot.revision !== expectedRevision) return false;
  const now = Date.now();
  const entry: Entry = { snapshot, fetchedAt: Date.parse(snapshot.fetchedAt), storedAt: now };
  prune(now);
  if (!fresh(entry, now)) return false;
  const previous = snapshots.get(key);
  if (previous && entry.fetchedAt <= previous.fetchedAt) return false;
  snapshots.delete(key);
  snapshots.set(key, { ...entry, snapshot: copySnapshot(snapshot) });
  while (snapshots.size > MAX_SCOPES) {
    const oldest = snapshots.keys().next().value;
    if (oldest === undefined) break;
    snapshots.delete(oldest);
  }
  return true;
}

/** Passive display checks must never evict a newer binding's snapshot. */
export function isCurrentTronClassSnapshot(
  scope: TronClassSnapshotScope,
  snapshot: Pick<TronClassSnapshot, 'revision' | 'fetchedAt'>,
): boolean {
  if (typeof window === 'undefined') return false;
  const key = scopeKey(scope);
  const entry = key ? snapshots.get(key) : undefined;
  return !!entry && fresh(entry, Date.now()) &&
    entry.snapshot.revision === snapshot.revision &&
    entry.snapshot.fetchedAt === snapshot.fetchedAt;
}

export function invalidateTronClassSnapshot(scope: TronClassSnapshotScope): void {
  const key = scopeKey(scope);
  if (key) snapshots.delete(key);
}

/** Clear browser memory when the overall authentication boundary is discarded. */
export function clearTronClassSnapshotContinuity(): void {
  snapshots.clear();
}
