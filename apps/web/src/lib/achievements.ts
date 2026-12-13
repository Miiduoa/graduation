import {
  collection,
  doc,
  getDocFromServer,
  getDocs,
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

export type AchievementLoad =
  | { status: 'no-school' }
  | { status: 'ready'; schoolId: string; rows: AchievementRecord[] };

type Raw = Record<string, unknown> & { id: string };

const MAX_ROWS = 200;

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined;
}

function time(value: unknown): number {
  if (!value) return Number.NaN;
  const stamp = value as { toDate?: () => Date };
  if (typeof stamp.toDate === 'function') return stamp.toDate().getTime();
  return Date.parse(String(value));
}

async function rows(segments: string[], ...constraints: QueryConstraint[]): Promise<Raw[]> {
  const snapshot = await getDocs(
    query(collectionFromSegments(getDb(), segments), ...constraints, limit(MAX_ROWS)),
  );
  return snapshot.docs.map((entry) => ({ ...entry.data(), id: entry.id }));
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
    if ((record.userId && record.userId !== uid) || record.schoolId !== schoolId) continue;
    const key = text(record.achievementId) ?? record.id;
    const definition = catalog.find((item) => item.id === key);
    const nested = (record.achievement ?? {}) as Record<string, unknown>;
    const definitionNested = (definition?.achievement ?? {}) as Record<string, unknown>;
    const name =
      text(nested.name) ??
      text(record.name) ??
      text(definition?.name) ??
      text(definitionNested.name);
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

export async function loadMyAchievements(uid: string): Promise<AchievementLoad> {
  if (!uid || !isFirebaseConfigured()) throw new Error('missing-account');
  const db = getDb();
  const profile = await getDocFromServer(doc(db, 'users', uid));
  const schoolId = text(profile.data()?.schoolId);
  if (!schoolId) return { status: 'no-school' };
  let records = await rows(
    buildUserSchoolCollectionPath(uid, schoolId, 'achievements'),
    orderBy('updatedAt', 'desc'),
  ).catch(() => [] as Raw[]);
  if (!records.length)
    records = await rows(
      buildUserCollectionPath(uid, 'achievements'),
      orderBy('updatedAt', 'desc'),
    ).catch(() => [] as Raw[]);
  if (!records.length) {
    const snapshot = await getDocs(
      query(collection(db, 'userAchievements'), where('userId', '==', uid), limit(MAX_ROWS)),
    );
    records = snapshot.docs.map((entry) => ({ ...entry.data(), id: entry.id }));
  }
  const catalog = await rows(['achievements']).catch(() => [] as Raw[]);
  return {
    status: 'ready',
    schoolId,
    rows: normalizeAchievements(records, catalog, uid, schoolId),
  };
}
