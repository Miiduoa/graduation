// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import {
  createTronClassRetentionWorker, runDefaultTronClassRetentionBatch,
  TRONCLASS_RETENTION_BATCH_SIZE, type TronClassRetentionStore,
} from './tronClassRetention';
import { CAMPUS_LOGIN_HANDOFF_COLLECTION } from './campusLoginHandoff';
import { puTimetableLoginHandoffPath } from './puTimetableLoginScope';
import { getFirebaseAdmin } from './firebaseAdmin';

vi.mock('server-only', () => ({}));
vi.mock('./firebaseAdmin', () => ({ getFirebaseAdmin: vi.fn() }));
afterEach(() => { vi.clearAllMocks(); });

it.each([
  {}, { NEXT_RUNTIME: 'nodejs' }, { NEXT_RUNTIME: 'nodejs', TRONCLASS_RETENTION_ENABLED: 'false' },
  { NEXT_RUNTIME: 'nodejs', TRONCLASS_RETENTION_ENABLED: 'TRUE' },
  { NEXT_RUNTIME: 'edge', TRONCLASS_RETENTION_ENABLED: 'false' },
])('never initializes Firebase without explicit server-side opt-in: %j', async env => {
  expect(await runDefaultTronClassRetentionBatch({ NODE_ENV: process.env.NODE_ENV, ...env }))
    .toEqual({ scanned: 0, deleted: 0, skipped: true });
  expect(getFirebaseAdmin).not.toHaveBeenCalled();
});

it('runs the default batch when retention is enabled even if NEXT_RUNTIME is unset', async () => {
  vi.mocked(getFirebaseAdmin).mockRejectedValueOnce(new Error('synthetic-private-key owner=firebase:private'));
  await expect(runDefaultTronClassRetentionBatch({ NODE_ENV: process.env.NODE_ENV, TRONCLASS_RETENTION_ENABLED: 'true' }))
    .rejects.toThrow(/^TronClass retention unavailable$/);
  expect(getFirebaseAdmin).toHaveBeenCalledTimes(1);
});

it('generalizes configuration/provider errors without exposing credentials', async () => {
  vi.mocked(getFirebaseAdmin).mockRejectedValueOnce(new Error('synthetic-private-key owner=firebase:private'));
  await expect(runDefaultTronClassRetentionBatch({ NODE_ENV: process.env.NODE_ENV, TRONCLASS_RETENTION_ENABLED: 'true' }))
    .rejects.toThrow(/^TronClass retention unavailable$/);
});

it.each([Number.NaN, Number.POSITIVE_INFINITY, -1])('refuses an invalid cleanup clock (%s) before any DB access', async at => {
  const collection = vi.fn();
  const run = createTronClassRetentionWorker({ db: { collection } as unknown as TronClassRetentionStore, now: () => at });
  await expect(run()).rejects.toThrow(/^TronClass retention unavailable$/);
  expect(collection).not.toHaveBeenCalled();
});

it('does not overlap a slow batch and releases the guard after failure', async () => {
  let reject!: (error: Error) => void;
  const pending = new Promise<never>((_resolve, fail) => { reject = fail; });
  const get = vi.fn().mockReturnValueOnce(pending).mockResolvedValue({ docs: [] });
  const query = { where: () => query, orderBy: () => query, limit: () => query, get };
  const collection = vi.fn(() => query);
  const run = createTronClassRetentionWorker({ db: { collection } as unknown as TronClassRetentionStore });
  const first = run();
  expect(await run()).toEqual({ scanned: 0, deleted: 0, skipped: true });
  expect(collection).toHaveBeenCalledTimes(1);
  const failure = expect(first).rejects.toThrow(/^TronClass retention unavailable$/);
  reject(new Error('private provider details'));
  await failure;
  expect(await run()).toEqual({ scanned: 0, deleted: 0, skipped: false });
  expect(collection).toHaveBeenCalledTimes(5);
});

type Row = Record<string, unknown>;
const NOW = Date.parse('2030-06-01T00:00:00.000Z');
const receipt = (expiresAt: unknown = new Date(NOW - 1)): Row => ({
  sessionHash: 'a'.repeat(64), browserHash: 'b'.repeat(64), consumed: false, expiresAt,
});
const browser = (expiresAt: unknown = new Date(NOW - 1)): Row => ({
  stateHash: 'c'.repeat(64), issuedAt: NOW - 180_001, delivered: false, expiresAt,
});
const handoffPath = (id: string) => `${CAMPUS_LOGIN_HANDOFF_COLLECTION}/${id}`;

/** Query snapshots stay stale while transaction reads always see the current row. */
function retentionStore(seed: Array<[string, Row]>) {
  const rows = new Map(seed);
  const deletes: string[] = [];
  const queries: Array<{ collection: string; field: string; cutoff: number; limit: number }> = [];
  const beforeRead = vi.fn<(path: string) => void>();
  const snapshot = (path: string, row: Row | undefined) => ({
    exists: row !== undefined, ref: { path }, data: () => row,
  });
  const db: TronClassRetentionStore = {
    collection(collection) {
      let field = '';
      let cutoff = 0;
      let limit = 0;
      let cursor: ReturnType<typeof snapshot> | undefined;
      const time = (row: Row | undefined) => (row?.[field] as Date)?.getTime?.() ?? Number.POSITIVE_INFINITY;
      const query = {
        where(nextField: string, operator: '<=', value: Date) {
          expect(operator).toBe('<='); field = nextField; cutoff = value.getTime(); return query;
        },
        orderBy(orderedField: string) { expect(orderedField).toBe(field); return query; },
        startAfter(nextCursor: ReturnType<typeof snapshot>) { cursor = nextCursor; return query; },
        limit(value: number) { limit = value; return query; },
        async get() {
          queries.push({ collection, field, cutoff, limit });
          const docs = [...rows].filter(([path, row]) => path.startsWith(`${collection}/`) && time(row) <= cutoff)
            .map(([path, row]) => snapshot(path, row))
            .sort((a, b) => time(a.data()) - time(b.data()) || a.ref.path.localeCompare(b.ref.path))
            .filter(doc => !cursor || time(doc.data()) > time(cursor.data()) ||
              (time(doc.data()) === time(cursor.data()) && doc.ref.path > cursor.ref.path))
            .slice(0, limit);
          return { docs };
        },
      };
      return query;
    },
    async runTransaction(run) {
      return run({
        async get(ref) { beforeRead(ref.path); return snapshot(ref.path, rows.get(ref.path)); },
        delete(ref) { deletes.push(ref.path); rows.delete(ref.path); },
      });
    },
  };
  return { db, rows, queries, deletes, beforeRead };
}

it('cleans expired handoff receipts and browser intents using expiresAt, including consumed/delivered records', async () => {
  const expired = [
    [handoffPath('receipt'), receipt()],
    [handoffPath('consumed'), { ...receipt(new Date(NOW)), consumed: true }],
    [handoffPath('browser_intent'), browser()],
    [handoffPath('browser_delivered'), { ...browser(), delivered: true }],
  ] as Array<[string, Row]>;
  const retained = [
    [handoffPath('future'), receipt(new Date(NOW + 1))],
    [handoffPath('browser_renewed'), browser(new Date(NOW + 180_000))],
    // A legacy purgeAt never substitutes for this collection's own expiry.
    [handoffPath('no-expiry'), { ...receipt(undefined), expiresAt: undefined, purgeAt: new Date(NOW - 1) }],
    ['_tronClassSubmissionLocks/held', { expiresAt: new Date(NOW - 1), purgeAt: new Date(NOW - 1) }],
    ['platform_account_sessions/current', { expiresAt: new Date(NOW - 1) }],
  ] as Array<[string, Row]>;
  const fixture = retentionStore([...expired, ...retained]);
  const run = createTronClassRetentionWorker({ db: fixture.db, now: () => NOW });
  expect(await run()).toEqual({ scanned: 4, deleted: 4, skipped: false });
  expect([...fixture.rows]).toEqual(retained);
  expect(fixture.queries).toEqual([
    { collection: '_tronClassBindings', field: 'purgeAt', cutoff: NOW, limit: 200 },
    { collection: '_tronClassLoginAttempts', field: 'purgeAt', cutoff: NOW, limit: 200 },
    { collection: '_tronClassSubmissionOperations', field: 'purgeAt', cutoff: NOW, limit: 200 },
    { collection: CAMPUS_LOGIN_HANDOFF_COLLECTION, field: 'expiresAt', cutoff: NOW, limit: 200 },
  ]);
});

it('cleans expired timetable login captures without touching active handoffs or established sessions', async () => {
  const expired = puTimetableLoginHandoffPath('a'.repeat(43))!;
  const active = puTimetableLoginHandoffPath('b'.repeat(43))!;
  const capture = { purpose: 'timetable-login', result: { cookies: { portal: 'synthetic' } } };
  const fixture = retentionStore([
    [expired, { ...capture, expiresAt: new Date(NOW - 1) }],
    [active, { ...capture, expiresAt: new Date(NOW + 1) }],
    ['_puSessions/timetable-current', { ownerUid: 'synthetic-owner', expiresAt: new Date(NOW - 1) }],
  ]);
  expect(await createTronClassRetentionWorker({ db: fixture.db, now: () => NOW })())
    .toEqual({ scanned: 1, deleted: 1, skipped: false });
  expect(fixture.deletes).toEqual([expired]);
  expect(fixture.rows.has(active)).toBe(true);
  expect(fixture.rows.has('_puSessions/timetable-current')).toBe(true);
});

it.each([
  ['renewed', new Date(NOW + 180_000)],
  ['removed', undefined],
  ['string', '2030-01-01T00:00:00.000Z'],
  ['number', NOW - 1],
  ['invalid date', new Date(Number.NaN)],
  ['invalid timestamp', { toMillis: () => Number.NaN }],
  ['throwing timestamp', { toMillis: () => { throw new Error('synthetic private row'); } }],
])('preserves a handoff whose current expiry is %s after the candidate query', async (_label, expiry) => {
  const path = handoffPath('browser_shared');
  const fixture = retentionStore([[path, browser()]]);
  const fresh = { ...browser(expiry), expiresAt: expiry, stateHash: 'd'.repeat(64), issuedAt: NOW };
  fixture.beforeRead.mockImplementation(() => fixture.rows.set(path, fresh));
  expect(await createTronClassRetentionWorker({ db: fixture.db, now: () => NOW })())
    .toEqual({ scanned: 1, deleted: 0, skipped: false });
  expect(fixture.rows.get(path)).toEqual(fresh);
  expect(fixture.deletes).toEqual([]);
});

it('accepts a valid Firestore timestamp only after re-reading the handoff in a transaction', async () => {
  const path = handoffPath('timestamp');
  const fixture = retentionStore([[path, receipt()]]);
  fixture.beforeRead.mockImplementation(() => fixture.rows.set(path, receipt({ toMillis: () => NOW - 1 })));
  expect(await createTronClassRetentionWorker({ db: fixture.db, now: () => NOW })())
    .toEqual({ scanned: 1, deleted: 1, skipped: false });
  expect(fixture.rows.has(path)).toBe(false);
});

it('keeps a fixed cutoff for the batch even if time advances while checking a renewed intent', async () => {
  let clock = NOW;
  const path = handoffPath('browser_clock');
  const fixture = retentionStore([[path, browser()]]);
  fixture.beforeRead.mockImplementation(() => {
    fixture.rows.set(path, browser(new Date(NOW + 1)));
    clock += 180_000;
  });
  expect(await createTronClassRetentionWorker({ db: fixture.db, now: () => clock })())
    .toEqual({ scanned: 1, deleted: 0, skipped: false });
  expect(fixture.queries.every(query => query.cutoff === NOW)).toBe(true);
  expect(fixture.rows.has(path)).toBe(true);
});

it('bounds each handoff page and resumes after protected rows without starving later expired records', async () => {
  const retained = Array.from({ length: TRONCLASS_RETENTION_BATCH_SIZE }, (_, index) =>
    [handoffPath(`protected_${String(index).padStart(3, '0')}`), receipt(new Date(-1))] as [string, Row]);
  const safe = handoffPath('later');
  const fixture = retentionStore([...retained, [safe, receipt()]]);
  // Invalid pre-epoch timestamps keep matching the query. A cursor must advance
  // past them even though the transaction correctly leaves those rows untouched.
  const run = createTronClassRetentionWorker({ db: fixture.db, now: () => NOW });
  expect(await run()).toEqual({ scanned: 200, deleted: 0, skipped: false });
  expect(await run()).toEqual({ scanned: 1, deleted: 1, skipped: false });
  expect(fixture.rows.size).toBe(200);
  expect(fixture.rows.has(safe)).toBe(false);
});

it('fails the entire batch when the handoff query fails, without leaking provider details or touching sessions', async () => {
  const fixture = retentionStore([]);
  const collection = fixture.db.collection.bind(fixture.db);
  fixture.db.collection = path => {
    if (path === CAMPUS_LOGIN_HANDOFF_COLLECTION) throw new Error('synthetic owner/session/credential details');
    return collection(path);
  };
  await expect(createTronClassRetentionWorker({ db: fixture.db, now: () => NOW })())
    .rejects.toThrow(/^TronClass retention unavailable$/);
  expect(fixture.deletes).toEqual([]);
});
