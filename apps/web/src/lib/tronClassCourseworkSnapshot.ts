import type { TronClassCourseworkView } from './useTronClassCoursework';
import { TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS, TRONCLASS_SNAPSHOT_MAX_AGE_MS } from './tronClassSnapshotContinuity';

/** A view is supplied by the scoped reader; display consumers never revive a retired snapshot. */
export function currentTronClassCourseworkSnapshot(view: TronClassCourseworkView | undefined, now = Date.now()) {
  if (!view || view.phase !== 'ready' || !view.snapshot || !Number.isFinite(now)) return null;
  const { connection, snapshot } = view;
  const fetched = Date.parse(snapshot.fetchedAt);
  const expires = connection?.expiresAt === null ? Infinity : Date.parse(connection?.expiresAt ?? '');
  if (!connection?.connected || connection.schoolId !== 'pu' ||
    !connection.revision || !/^[a-f0-9]{32}$/.test(connection.revision) ||
    snapshot.revision !== connection.revision || !Number.isFinite(fetched) ||
    now - fetched >= TRONCLASS_SNAPSHOT_MAX_AGE_MS || fetched > now + TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS ||
    !(expires > now)) return null;
  return snapshot;
}
