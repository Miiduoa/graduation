import {
  doc,
  getDocFromServer,
  getDocsFromServer,
  limit,
  orderBy,
  query,
  where,
  type QueryConstraint,
} from 'firebase/firestore';
import { buildUserCollectionPath, buildUserSchoolCollectionPath } from '@campus/shared/src/tenant';
import { getDb, isFirebaseConfigured } from './firebase';
import { collectionFromSegments } from './firestorePath';

export type AchievementRecord = {
  id: string;
  name: string;
  description?: string;
  /** Only a completed flag or an unlock time in the past counts; progress alone never does. */
  completed: boolean;
};

/**
 * - `ready`: every source that decides the list answered, so `rows` is complete (it may be empty).
 * - `partial`: some rows could be read, but a source or the catalog failed; offer a retry.
 * - `error`: no source could confirm the list; never shown as an empty list.
 */
export type AchievementLoad =
  | { status: 'no-school' }
  | { status: 'ready'; schoolId: string; rows: AchievementRecord[] }
  | {
      status: 'partial';
      schoolId: string;
      rows: AchievementRecord[];
      reason: 'source' | 'catalog';
      /** Own records whose name only the catalog can supply and the catalog did not answer. */
      unresolved: number;
    }
  | { status: 'error'; schoolId: string };

type Raw = Record<string, unknown> & { id: string };

const MAX_ROWS = 200;
/** A read that has not answered by then counts as failed, never as empty. */
export const ACHIEVEMENT_READ_TIMEOUT_MS = 15_000;

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function time(value: unknown): number {
  if (!value) return Number.NaN;
  const stamp = value as { toDate?: () => Date };
  if (typeof stamp.toDate === 'function') return stamp.toDate().getTime();
  return Date.parse(String(value));
}

function within<T>(read: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('deadline-exceeded')), ACHIEVEMENT_READ_TIMEOUT_MS);
  });
  return Promise.race([read, timeout]).finally(() => clearTimeout(timer));
}

/**
 * Every read here decides whether the list is complete, so it goes to the server. getDocs would
 * answer from the local cache when offline (an empty set when nothing is cached), which would
 * look like a confirmed empty or complete list. A cached answer is a failure, never evidence.
 */
async function rows(segments: string[], ...constraints: QueryConstraint[]): Promise<Raw[]> {
  const snapshot = await within(
    getDocsFromServer(
      query(collectionFromSegments(getDb(), segments), ...constraints, limit(MAX_ROWS)),
    ),
  );
  if (snapshot.metadata?.fromCache) throw new Error('unavailable');
  return snapshot.docs.map((entry) => ({ ...entry.data(), id: entry.id }));
}

/** Only records of this account and this school count; anything else is not evidence. */
export function isOwnAchievementRecord(record: Raw, uid: string, schoolId: string): boolean {
  return !(record.userId && record.userId !== uid) && record.schoolId === schoolId;
}

function ownName(record: Raw): string | undefined {
  const nested = (record.achievement ?? {}) as Record<string, unknown>;
  return text(nested.name) ?? text(record.name);
}

/**
 * Same sources and filters as the app's 成就紀錄: the school-scoped record first, then the
 * legacy per-user and root collections. Records of another account or school are dropped,
 * and a catalog entry alone never becomes a personal achievement.
 */
export function normalizeAchievements(
  records: Raw[],
  catalog: Raw[],
  uid: string,
  schoolId: string,
  now = Date.now(),
): AchievementRecord[] {
  const out: AchievementRecord[] = [];
  for (const record of records) {
    if (!isOwnAchievementRecord(record, uid, schoolId)) continue;
    const key = text(record.achievementId) ?? record.id;
    const definition = catalog.find((item) => item.id === key);
    const nested = (record.achievement ?? {}) as Record<string, unknown>;
    const definitionNested = (definition?.achievement ?? {}) as Record<string, unknown>;
    const name = ownName(record) ?? text(definition?.name) ?? text(definitionNested.name);
    if (!name) continue;
    const unlocked = time(record.unlockedAt);
    out.push({
      id: record.id,
      name,
      description:
        text(nested.description) ?? text(record.description) ?? text(definition?.description),
      completed: record.completed === true || (Number.isFinite(unlocked) && unlocked <= now),
    });
  }
  return out;
}

/**
 * Source order follows the app's getUserAchievements (school-scoped record, then the legacy
 * per-user collection, then root userAchievements queried by userId); every one of them is
 * readable only by its owner under firestore.rules. A later source is consulted only when the
 * earlier one answered with no record of this account and school (filtered first), or failed.
 * A failure is never read as "empty": rows found after a failure are `partial`, and no rows
 * after a failure is `error`.
 */
export async function loadMyAchievements(uid: string): Promise<AchievementLoad> {
  if (!uid || !isFirebaseConfigured()) throw new Error('missing-account');
  const db = getDb();
  const profile = await within(getDocFromServer(doc(db, 'users', uid)));
  const schoolId = text(profile.data()?.schoolId);
  if (!schoolId) return { status: 'no-school' };
  const sources: Array<() => Promise<Raw[]>> = [
    () =>
      rows(
        buildUserSchoolCollectionPath(uid, schoolId, 'achievements'),
        orderBy('updatedAt', 'desc'),
      ),
    () => rows(buildUserCollectionPath(uid, 'achievements'), orderBy('updatedAt', 'desc')),
    () => rows(['userAchievements'], where('userId', '==', uid)),
  ];
  let sourceFailed = false;
  let records: Raw[] = [];
  for (const read of sources) {
    try {
      records = (await read()).filter((record) => isOwnAchievementRecord(record, uid, schoolId));
    } catch {
      sourceFailed = true;
      continue;
    }
    if (records.length) break;
  }
  let catalog: Raw[] = [];
  let catalogFailed = false;
  if (records.length) {
    try {
      catalog = await rows(['achievements']);
    } catch {
      catalogFailed = true;
    }
  }
  const list = normalizeAchievements(records, catalog, uid, schoolId);
  const unresolved = catalogFailed ? records.filter((record) => !ownName(record)).length : 0;
  if (sourceFailed && !list.length && !unresolved) return { status: 'error', schoolId };
  if (sourceFailed || unresolved)
    return {
      status: 'partial',
      schoolId,
      rows: list,
      reason: sourceFailed ? 'source' : 'catalog',
      unresolved,
    };
  return { status: 'ready', schoolId, rows: list };
}
