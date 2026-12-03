import 'server-only';
import { createRequire } from 'node:module';
import { NuniError } from '@campus/shared/src/nuni';
import type { SqlQuery } from '../nuni/assignmentFileStore';

type ClosureClient = {
  query(sql: string, parameters?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  release(discard?: boolean | Error): void;
};
type ClosurePool = {
  query(sql: string, parameters?: unknown[]): Promise<{ rows: Record<string, unknown>[] }>;
  connect(): Promise<ClosureClient>;
  on(event: 'error', listener: (error: unknown) => void): unknown;
  end(): Promise<void>;
};
type ClosurePoolOptions = {
  connectionString: string;
  max: number;
  connectionTimeoutMillis: number;
  query_timeout: number;
  statement_timeout: number;
  options: string;
};
export type TronClassPlatformClosureExclusive<T> =
  | { status: 'ran'; value: T }
  | { status: 'busy' };
type ClosureDatabase = {
  query: SqlQuery;
  close(): Promise<void>;
  runExclusive<T>(
    work: (query: SqlQuery) => Promise<T>,
    options?: { waitMs?: number },
  ): Promise<TronClassPlatformClosureExclusive<T>>;
};
const databases = new Map<string, ClosureDatabase>();
const LOCK_RETRY_MS = 50;
const MAX_LOCK_WAIT_MS = 60_000;
/** Neon cold start can exceed 5s; keep this inside the 15s catch-up budget. */
export const TRONCLASS_CLOSURE_CONNECTION_TIMEOUT_MS = 10_000;

/** Session lock for the 284 closure outbox worker; class 284 / object 1. */
export const TRONCLASS_CLOSURE_BATCH_LOCK_KEYS = [284, 1] as const;
export const TRONCLASS_PLATFORM_CLOSURE_LOCK_SQL = {
  try: 'SELECT pg_try_advisory_lock($1::integer, $2::integer) AS locked',
  unlock: 'SELECT pg_advisory_unlock($1::integer, $2::integer) AS unlocked',
  // A peer may have finished while this machine waited on the session lock.
  // Idle means the lock is free and the outbox is empty (every event is deleted
  // only after cleanup completes; any remaining row is unfinished work).
  peerIdle: `SELECT (
      NOT EXISTS (
        SELECT 1 FROM pg_locks
        WHERE locktype = 'advisory' AND classid = $1::integer AND objid = $2::integer AND granted
      )
      AND NOT EXISTS (SELECT 1 FROM tronclass_account_closure_outbox)
    ) AS idle`,
} as const;

function unavailable(): never { throw new NuniError(503, 'TRONCLASS_PLATFORM_CLOSURE_UNAVAILABLE'); }

function delay(ms: number): Promise<void> {
  return new Promise(resolve => {
    const timer = setTimeout(resolve, ms);
    timer.unref();
  });
}

function lockWaitMs(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
    ? Math.min(value, MAX_LOCK_WAIT_MS) : 0;
}

/** Session advisory locks are not reliable through Neon's transaction pooler. */
export function isTronClassPlatformClosurePoolerDatabaseUrl(value: string): boolean {
  try {
    const host = new URL(value).hostname.toLowerCase();
    return host.includes('-pooler') || host.startsWith('pooler.') || host.includes('.pooler.');
  } catch { return false; }
}

/** pg URL parameters override client settings, so these must not weaken bounds. */
export function isTronClassPlatformClosureDatabaseUrl(value: string): boolean {
  try {
    const url = new URL(value);
    if (!['postgres:', 'postgresql:'].includes(url.protocol) || !url.hostname || !url.username ||
      !url.pathname || url.pathname === '/' || isTronClassPlatformClosurePoolerDatabaseUrl(value)) return false;
    return !['options', 'statement_timeout', 'query_timeout', 'connectionTimeoutMillis', 'connect_timeout']
      .some(key => url.searchParams.has(key));
  } catch { return false; }
}

function defaultPool(options: ClosurePoolOptions): ClosurePool {
  const pg = createRequire(import.meta.url)('pg') as { Pool: new (options: ClosurePoolOptions) => ClosurePool };
  return new pg.Pool(options);
}

/** Dedicated pool: neither the general file store nor its unbounded I/O settings. */
export function createTronClassPlatformClosureDatabase(
  connectionString: string,
  createPool: (options: ClosurePoolOptions) => ClosurePool = defaultPool,
): ClosureDatabase {
  if (!isTronClassPlatformClosureDatabaseUrl(connectionString)) return unavailable();
  let pool: ClosurePool;
  try {
    pool = createPool({ connectionString, max: 2,
      connectionTimeoutMillis: TRONCLASS_CLOSURE_CONNECTION_TIMEOUT_MS,
      query_timeout: 10_000, statement_timeout: 10_000,
      options: '-c search_path=pg_catalog,public,pg_temp' });
    // An idle connection failure must not become an uncaught EventEmitter error.
    pool.on('error', () => { console.warn('TronClass platform account cleanup database connection failed'); });
  } catch { return unavailable(); }
  const bindQuery = (
    send: (sql: string, parameters?: unknown[]) => Promise<{ rows: Record<string, unknown>[] }>,
  ): SqlQuery => async (sql, parameters) => {
    // Server statement_timeout cancels SQL; pg-pool destroys failed clients.
    // No Promise.race leaves an unbounded database command running elsewhere.
    try { return (await send(sql, parameters)).rows; }
    catch { return unavailable(); }
  };
  return {
    query: bindQuery((sql, parameters) => pool.query(sql, parameters)),
    async close() {
      try { await pool.end(); } catch { return unavailable(); }
    },
    async runExclusive(work, options) {
      let client: ClosureClient;
      try { client = await pool.connect(); } catch { return unavailable(); }
      let released = false;
      const release = (discard?: boolean) => {
        if (released) return;
        released = true;
        try { client.release(discard); } catch { /* the next exclusive run takes another client */ }
      };
      const query = bindQuery((sql, parameters) => client.query(sql, parameters));
      const deadline = Date.now() + lockWaitMs(options?.waitMs);
      const discardMaybeHeldLock = async () => {
        try { await client.query(TRONCLASS_PLATFORM_CLOSURE_LOCK_SQL.unlock, [...TRONCLASS_CLOSURE_BATCH_LOCK_KEYS]); }
        catch { /* destroying the client still drops a session lock */ }
        release(true);
      };
      try {
        for (;;) {
          let rows: Record<string, unknown>[];
          try {
            rows = await query(TRONCLASS_PLATFORM_CLOSURE_LOCK_SQL.try, [...TRONCLASS_CLOSURE_BATCH_LOCK_KEYS]);
          } catch {
            release(true);
            return unavailable();
          }
          if (rows.length === 1 && rows[0].locked === true) {
            try { return { status: 'ran' as const, value: await work(query) }; }
            finally {
              try { await client.query(TRONCLASS_PLATFORM_CLOSURE_LOCK_SQL.unlock, [...TRONCLASS_CLOSURE_BATCH_LOCK_KEYS]); }
              catch {
                console.warn('TronClass platform account cleanup lock release failed');
                release(true);
              }
            }
          }
          if (rows.length === 1 && rows[0].locked === false) {
            if (Date.now() >= deadline) return { status: 'busy' };
            await delay(LOCK_RETRY_MS);
            continue;
          }
          // Non-boolean lock evidence: Postgres may still have granted the session lock.
          await discardMaybeHeldLock();
          return unavailable();
        }
        return unavailable();
      } finally {
        release();
      }
    },
  };
}

function database(connectionString: string): ClosureDatabase {
  let current = databases.get(connectionString);
  if (!current) {
    current = createTronClassPlatformClosureDatabase(connectionString);
    databases.set(connectionString, current);
  }
  return current;
}

export function tronClassPlatformClosureQuery(connectionString: string): SqlQuery {
  return database(connectionString).query;
}

export function tronClassPlatformClosureRunExclusive<T>(
  connectionString: string,
  work: (query: SqlQuery) => Promise<T>,
  options?: { waitMs?: number },
): Promise<TronClassPlatformClosureExclusive<T>> {
  return database(connectionString).runExclusive(work, options);
}
