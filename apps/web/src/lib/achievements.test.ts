import { beforeEach, describe, expect, test, vi } from 'vitest';
import { getDocFromServer, getDocs, getDocsFromServer } from 'firebase/firestore';
import { loadMyAchievements } from './achievements';

// The real loader runs; only the Firestore boundary is replaced.
vi.mock('./firebase', () => ({ getDb: () => ({}), isFirebaseConfigured: () => true }));
vi.mock('firebase/firestore', () => ({
  collection: vi.fn((_db: unknown, ...parts: string[]) => ({ path: parts.join('/') })),
  doc: vi.fn((_db: unknown, ...parts: string[]) => ({ path: parts.join('/') })),
  where: vi.fn((field: string, op: string, value: string) => ({ where: [field, op, value] })),
  orderBy: vi.fn((field: string, dir: string) => ({ orderBy: [field, dir] })),
  limit: vi.fn((value: number) => ({ limit: value })),
  query: vi.fn((ref: { path: string }, ...constraints: unknown[]) => ({
    path: ref.path,
    constraints,
  })),
  getDocFromServer: vi.fn(),
  getDocs: vi.fn(),
  getDocsFromServer: vi.fn(),
}));

const SCHOOL = 'users/user-a/schools/school-a/achievements';
const LEGACY = 'users/user-a/achievements';
const ROOT = 'userAchievements';
const CATALOG = 'achievements';

type Source = Array<Record<string, unknown>> | Error;
let sources: Record<string, Source>;
/** What the local Firestore cache would hand back for a path while offline. */
let cache: Record<string, Array<Record<string, unknown>>>;
/** Paths whose server read fails because the network dropped after the profile read. */
let offline: Set<string> | 'all';
let profileSchool: string | undefined;

function snapshot(list: Array<Record<string, unknown>>, fromCache: boolean) {
  return {
    docs: list.map(({ id, ...data }) => ({ id, data: () => data })),
    metadata: { fromCache, hasPendingWrites: false },
  };
}

function isOffline(path: string) {
  return offline === 'all' || offline.has(path);
}

function firestoreError(code: string) {
  return Object.assign(new Error(code), { code });
}

beforeEach(() => {
  vi.clearAllMocks();
  profileSchool = 'school-a';
  sources = { [SCHOOL]: [], [LEGACY]: [], [ROOT]: [], [CATALOG]: [] };
  cache = {};
  offline = new Set();
  vi.mocked(getDocFromServer).mockImplementation(
    async () => ({ data: () => (profileSchool ? { schoolId: profileSchool } : {}) }) as never,
  );
  // Server reads fail while offline, as getDocsFromServer does.
  vi.mocked(getDocsFromServer).mockImplementation((async (q: { path: string }) => {
    if (isOffline(q.path)) throw firestoreError('unavailable');
    const source = sources[q.path];
    if (source === undefined) throw new Error(`unexpected read ${q.path}`);
    if (source instanceof Error) throw source;
    return snapshot(source, false);
  }) as never);
  // getDocs answers from the cache while offline, an empty set when nothing is cached.
  vi.mocked(getDocs).mockImplementation((async (q: { path: string }) => {
    if (isOffline(q.path)) return snapshot(cache[q.path] ?? [], true);
    const source = sources[q.path];
    if (source instanceof Error) throw source;
    return snapshot(source ?? [], false);
  }) as never);
});

function readPaths() {
  return vi
    .mocked(getDocsFromServer)
    .mock.calls.map(([q]) => (q as unknown as { path: string }).path);
}

describe('loadMyAchievements against a mocked Firestore boundary', () => {
  test('1. confirmed-empty sources are a complete empty list', async () => {
    await expect(loadMyAchievements('user-a')).resolves.toEqual({
      status: 'ready',
      schoolId: 'school-a',
      rows: [],
    });
    expect(readPaths()).toEqual([SCHOOL, LEGACY, ROOT]);
  });

  test('2. school-scoped permission-denied is never reported as empty', async () => {
    sources[SCHOOL] = firestoreError('permission-denied');
    await expect(loadMyAchievements('user-a')).resolves.toEqual({
      status: 'error',
      schoolId: 'school-a',
    });
  });

  test('3. school-scoped unavailable is never reported as empty', async () => {
    sources[SCHOOL] = firestoreError('unavailable');
    await expect(loadMyAchievements('user-a')).resolves.toEqual({
      status: 'error',
      schoolId: 'school-a',
    });
  });

  test('3b. a read that never answers times out as a failure', async () => {
    vi.useFakeTimers();
    try {
      vi.mocked(getDocsFromServer).mockImplementationOnce((() => new Promise(() => {})) as never);
      const pending = loadMyAchievements('user-a');
      await vi.advanceTimersByTimeAsync(15_000);
      await expect(pending).resolves.toEqual({ status: 'error', schoolId: 'school-a' });
    } finally {
      vi.useRealTimers();
    }
  });

  test('4. a catalog failure with unresolved IDs is retryable, not empty', async () => {
    sources[SCHOOL] = [{ id: 'r1', schoolId: 'school-a', achievementId: 'first-week' }];
    sources[CATALOG] = firestoreError('unavailable');
    await expect(loadMyAchievements('user-a')).resolves.toEqual({
      status: 'partial',
      schoolId: 'school-a',
      rows: [],
      reason: 'catalog',
      unresolved: 1,
    });
  });

  test('4b. a catalog failure does not matter when every record carries its name', async () => {
    sources[SCHOOL] = [{ id: 'r1', schoolId: 'school-a', name: '第一週出席', completed: true }];
    sources[CATALOG] = firestoreError('unavailable');
    const result = await loadMyAchievements('user-a');
    expect(result.status).toBe('ready');
  });

  test('5. other-school legacy rows do not stop the root collection from being read', async () => {
    sources[LEGACY] = [{ id: 'old', schoolId: 'school-b', name: '其他學校成就' }];
    sources[ROOT] = [
      { id: 'root-1', userId: 'user-a', schoolId: 'school-a', achievementId: 'first-week' },
      { id: 'root-2', userId: 'user-a', schoolId: 'school-b', name: '其他學校的根紀錄' },
    ];
    sources[CATALOG] = [{ id: 'first-week', name: '第一週出席' }];
    await expect(loadMyAchievements('user-a')).resolves.toEqual({
      status: 'ready',
      schoolId: 'school-a',
      rows: [{ id: 'root-1', name: '第一週出席', description: undefined, completed: false }],
    });
    expect(readPaths()).toEqual([SCHOOL, LEGACY, ROOT, CATALOG]);
    const rootQuery = vi.mocked(getDocsFromServer).mock.calls[2][0] as unknown as {
      constraints: unknown[];
    };
    // firestore.rules only lets the owner read userAchievements, so the query names the owner.
    expect(rootQuery.constraints).toContainEqual({ where: ['userId', '==', 'user-a'] });
  });

  test('6. a school-scoped record with its own name is read without falling back', async () => {
    sources[SCHOOL] = [{ id: 'r1', schoolId: 'school-a', name: '第一週出席', completed: true }];
    await expect(loadMyAchievements('user-a')).resolves.toEqual({
      status: 'ready',
      schoolId: 'school-a',
      rows: [{ id: 'r1', name: '第一週出席', description: undefined, completed: true }],
    });
    expect(readPaths()).toEqual([SCHOOL, CATALOG]);
  });

  test('rows of another account or school never count, in any source', async () => {
    sources[SCHOOL] = [
      { id: 's1', userId: 'user-b', schoolId: 'school-a', name: '別人的成就' },
      { id: 's2', schoolId: 'school-b', name: '其他學校成就' },
    ];
    sources[LEGACY] = [{ id: 'l1', schoolId: 'school-a', name: '舊版紀錄' }];
    const result = await loadMyAchievements('user-a');
    expect(result).toMatchObject({ status: 'ready', rows: [{ id: 'l1', name: '舊版紀錄' }] });
    expect(readPaths()).toEqual([SCHOOL, LEGACY, CATALOG]);
  });

  test('legacy rows found after a school-scoped failure are partial and retryable', async () => {
    sources[SCHOOL] = firestoreError('permission-denied');
    sources[LEGACY] = [{ id: 'l1', schoolId: 'school-a', name: '舊版紀錄' }];
    await expect(loadMyAchievements('user-a')).resolves.toMatchObject({
      status: 'partial',
      reason: 'source',
      rows: [{ id: 'l1', name: '舊版紀錄' }],
    });
  });

  test('a failed legacy source between two empty ones is an error, not empty', async () => {
    sources[LEGACY] = firestoreError('unavailable');
    await expect(loadMyAchievements('user-a')).resolves.toEqual({
      status: 'error',
      schoolId: 'school-a',
    });
  });

  test('the school comes from the profile on every load, so a switch changes the scope', async () => {
    sources['users/user-a/schools/school-b/achievements'] = [
      { id: 'b1', schoolId: 'school-b', name: '新學校成就' },
    ];
    sources[SCHOOL] = [{ id: 'a1', schoolId: 'school-a', name: '舊學校成就' }];
    await expect(loadMyAchievements('user-a')).resolves.toMatchObject({
      schoolId: 'school-a',
      rows: [{ id: 'a1' }],
    });
    profileSchool = 'school-b';
    await expect(loadMyAchievements('user-a')).resolves.toMatchObject({
      schoolId: 'school-b',
      rows: [{ id: 'b1', name: '新學校成就' }],
    });
  });

  test('no school on the profile reads nothing else', async () => {
    profileSchool = undefined;
    await expect(loadMyAchievements('user-a')).resolves.toEqual({ status: 'no-school' });
    expect(getDocsFromServer).not.toHaveBeenCalled();
  });
});

describe('a network drop after the profile read is never a complete list', () => {
  test('offline with nothing cached is an error, not a ready empty list', async () => {
    offline = 'all';
    await expect(loadMyAchievements('user-a')).resolves.toEqual({
      status: 'error',
      schoolId: 'school-a',
    });
    expect(getDocs).not.toHaveBeenCalled();
  });

  test('offline with cached records still asks for a retry instead of showing the cache', async () => {
    offline = 'all';
    cache[SCHOOL] = [{ id: 'c1', schoolId: 'school-a', name: '快取中的成就', completed: true }];
    cache[CATALOG] = [{ id: 'first-week', name: '第一週出席' }];
    await expect(loadMyAchievements('user-a')).resolves.toEqual({
      status: 'error',
      schoolId: 'school-a',
    });
    expect(getDocs).not.toHaveBeenCalled();
  });

  test('records read, then the catalog only available from cache: retryable, not ready', async () => {
    sources[SCHOOL] = [{ id: 'r1', schoolId: 'school-a', achievementId: 'first-week' }];
    offline = new Set([CATALOG]);
    cache[CATALOG] = [{ id: 'first-week', name: '第一週出席' }];
    await expect(loadMyAchievements('user-a')).resolves.toEqual({
      status: 'partial',
      schoolId: 'school-a',
      rows: [],
      reason: 'catalog',
      unresolved: 1,
    });
    expect(getDocs).not.toHaveBeenCalled();
  });

  test('a fallback source that drops offline after an empty one is an error, not empty', async () => {
    offline = new Set([LEGACY, ROOT]);
    await expect(loadMyAchievements('user-a')).resolves.toEqual({
      status: 'error',
      schoolId: 'school-a',
    });
  });

  test('a snapshot marked fromCache is treated as a failed read', async () => {
    sources[LEGACY] = [{ id: 'l1', schoolId: 'school-a', name: '舊版紀錄' }];
    vi.mocked(getDocsFromServer).mockImplementationOnce((async () => snapshot([], true)) as never);
    await expect(loadMyAchievements('user-a')).resolves.toMatchObject({
      status: 'partial',
      reason: 'source',
      rows: [{ id: 'l1', name: '舊版紀錄' }],
    });
  });
});
