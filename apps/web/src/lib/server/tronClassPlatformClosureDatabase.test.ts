// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('server-only', () => ({}));
import {
  createTronClassPlatformClosureDatabase, isTronClassPlatformClosureDatabaseUrl,
  isTronClassPlatformClosurePoolerDatabaseUrl, TRONCLASS_CLOSURE_BATCH_LOCK_KEYS,
  TRONCLASS_CLOSURE_CONNECTION_TIMEOUT_MS, TRONCLASS_PLATFORM_CLOSURE_LOCK_SQL,
} from './tronClassPlatformClosureDatabase';

const url = 'postgresql://synthetic:synthetic@127.0.0.1:5432/synthetic';
afterEach(() => vi.restoreAllMocks());

function poolStub(overrides: Record<string, unknown> = {}) {
  return {
    query: vi.fn().mockResolvedValue({ rows: [{ id: '1' }] }),
    connect: vi.fn(),
    on: vi.fn(),
    end: vi.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe('bounded dedicated closure database pool', () => {
  it('sets connection and server/client query bounds without changing general SQL stores', async () => {
    const pool = poolStub();
    const factory = vi.fn(() => pool);
    const database = createTronClassPlatformClosureDatabase(url, factory);
    expect(factory).toHaveBeenCalledExactlyOnceWith({ connectionString: url, max: 2,
      connectionTimeoutMillis: TRONCLASS_CLOSURE_CONNECTION_TIMEOUT_MS, query_timeout: 10_000, statement_timeout: 10_000,
      options: '-c search_path=pg_catalog,public,pg_temp' });
    expect(TRONCLASS_CLOSURE_CONNECTION_TIMEOUT_MS).toBe(10_000);
    expect(await database.query('SELECT $1 AS id', ['1'])).toEqual([{ id: '1' }]);
    expect(pool.query).toHaveBeenCalledExactlyOnceWith('SELECT $1 AS id', ['1']);
    await database.close();
    expect(pool.end).toHaveBeenCalledTimes(1);
  });

  it.each(['options=-c%20statement_timeout%3D0', 'statement_timeout=0', 'query_timeout=0',
    'connectionTimeoutMillis=0', 'connect_timeout=0'])('rejects URL options that can bypass timeouts or the trusted schema: %s', query => {
    const factory = vi.fn();
    expect(isTronClassPlatformClosureDatabaseUrl(`${url}?${query}`)).toBe(false);
    expect(() => createTronClassPlatformClosureDatabase(`${url}?${query}`, factory)).toThrow('TRONCLASS_PLATFORM_CLOSURE_UNAVAILABLE');
    expect(factory).not.toHaveBeenCalled();
  });

  it.each(['postgresql://127.0.0.1/synthetic', 'postgresql://synthetic@127.0.0.1/', 'https://synthetic@private/db', 'invalid'])
    ('rejects incomplete or unrelated database configuration: %s', value => {
      expect(isTronClassPlatformClosureDatabaseUrl(value)).toBe(false);
    });

  it('keeps TLS configuration usable while fixing operational bounds', () => {
    expect(isTronClassPlatformClosureDatabaseUrl(`${url}?sslmode=verify-full`)).toBe(true);
  });

  it.each([
    'postgresql://synthetic:synthetic@ep-cool-123-pooler.ap-southeast-1.aws.neon.tech/neondb',
    'postgresql://synthetic:synthetic@ep-cool-pooler.neon.tech/neondb',
    'postgresql://synthetic:synthetic@pooler.ap-southeast-1.aws.neon.tech/neondb',
    'postgresql://synthetic:synthetic@db.pooler.neon.tech/neondb',
  ])('rejects a Neon transaction pooler host so session locks stay on a direct connection: %s', value => {
    expect(isTronClassPlatformClosurePoolerDatabaseUrl(value)).toBe(true);
    expect(isTronClassPlatformClosureDatabaseUrl(value)).toBe(false);
    expect(() => createTronClassPlatformClosureDatabase(value, vi.fn())).toThrow('TRONCLASS_PLATFORM_CLOSURE_UNAVAILABLE');
  });

  it('accepts a direct Neon compute host', () => {
    const direct = 'postgresql://synthetic:synthetic@ep-cool-123.ap-southeast-1.aws.neon.tech/neondb';
    expect(isTronClassPlatformClosurePoolerDatabaseUrl(direct)).toBe(false);
    expect(isTronClassPlatformClosureDatabaseUrl(direct)).toBe(true);
  });

  it('sanitizes construction, query, idle connection and closing errors', async () => {
    expect(() => createTronClassPlatformClosureDatabase(url, () => { throw new Error('private-url'); }))
      .toThrow('TRONCLASS_PLATFORM_CLOSURE_UNAVAILABLE');
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let onError: ((error: unknown) => void) | undefined;
    const database = createTronClassPlatformClosureDatabase(url, () => ({
      query: async () => { throw new Error('private-url'); },
      connect: async () => { throw new Error('private-url'); },
      on: (_event, listener) => { onError = listener; },
      end: async () => { throw new Error('private-url'); },
    }));
    await expect(database.query('SELECT 1')).rejects.toThrow('TRONCLASS_PLATFORM_CLOSURE_UNAVAILABLE');
    onError!(new Error('private-url'));
    expect(warning).toHaveBeenCalledExactlyOnceWith('TronClass platform account cleanup database connection failed');
    await expect(database.close()).rejects.toThrow('TRONCLASS_PLATFORM_CLOSURE_UNAVAILABLE');
  });
});

describe('exclusive closure batch lock', () => {
  function exclusivePool(locked: boolean | boolean[]) {
    const remaining = Array.isArray(locked) ? [...locked] : [locked];
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql === TRONCLASS_PLATFORM_CLOSURE_LOCK_SQL.try) {
          const next = remaining.length > 1 ? remaining.shift()! : remaining[0];
          return { rows: [{ locked: next }] };
        }
        if (sql === TRONCLASS_PLATFORM_CLOSURE_LOCK_SQL.unlock) return { rows: [{ unlocked: true }] };
        return { rows: [{ ran: true }] };
      }),
      release: vi.fn(),
    };
    const pool = poolStub({ connect: vi.fn(async () => client) });
    return { pool, client, database: createTronClassPlatformClosureDatabase(url, () => pool) };
  }

  it('runs work on the locked client and releases the session lock afterwards', async () => {
    const { pool, client, database } = exclusivePool(true);
    const seen: string[] = [];
    expect(await database.runExclusive(async query => {
      seen.push('work');
      return query('SELECT 1', []);
    })).toEqual({ status: 'ran', value: [{ ran: true }] });
    expect(pool.connect).toHaveBeenCalledTimes(1);
    expect(client.query).toHaveBeenNthCalledWith(1, TRONCLASS_PLATFORM_CLOSURE_LOCK_SQL.try,
      [...TRONCLASS_CLOSURE_BATCH_LOCK_KEYS]);
    expect(client.query).toHaveBeenNthCalledWith(3, TRONCLASS_PLATFORM_CLOSURE_LOCK_SQL.unlock,
      [...TRONCLASS_CLOSURE_BATCH_LOCK_KEYS]);
    expect(client.release).toHaveBeenCalledTimes(1);
    expect(seen).toEqual(['work']);
  });

  it('skips a second exclusive batch while the advisory lock is held', async () => {
    const { database } = exclusivePool(false);
    expect(await database.runExclusive(async () => 'must-not-run')).toEqual({ status: 'busy' });
  });

  it('waits for the lock when a catch-up wait is requested, then runs once', async () => {
    const { client, database } = exclusivePool([false, true]);
    expect(await database.runExclusive(async () => 'caught-up', { waitMs: 1_000 }))
      .toEqual({ status: 'ran', value: 'caught-up' });
    expect(client.query.mock.calls.filter(([sql]) => sql === TRONCLASS_PLATFORM_CLOSURE_LOCK_SQL.try)).toHaveLength(2);
  });

  it('releases the lock when work fails and does not leak private errors', async () => {
    const { client, database } = exclusivePool(true);
    await expect(database.runExclusive(async () => { throw new Error('private-url'); }))
      .rejects.toThrow('private-url');
    expect(client.query).toHaveBeenCalledWith(TRONCLASS_PLATFORM_CLOSURE_LOCK_SQL.unlock,
      [...TRONCLASS_CLOSURE_BATCH_LOCK_KEYS]);
    expect(client.release).toHaveBeenCalledTimes(1);
  });

  it('destroys the client when lock acquisition evidence is not a strict boolean', async () => {
    const client = {
      query: vi.fn(async () => ({ rows: [{ locked: 'yes' }] })),
      release: vi.fn(),
    };
    const database = createTronClassPlatformClosureDatabase(url, () => poolStub({ connect: async () => client }));
    await expect(database.runExclusive(async () => 'nope')).rejects.toThrow('TRONCLASS_PLATFORM_CLOSURE_UNAVAILABLE');
    expect(client.query).toHaveBeenCalledWith(TRONCLASS_PLATFORM_CLOSURE_LOCK_SQL.unlock,
      [...TRONCLASS_CLOSURE_BATCH_LOCK_KEYS]);
    expect(client.release).toHaveBeenCalledWith(true);
  });

  it('destroys the client if lock acquisition itself fails', async () => {
    const client = {
      query: vi.fn(async () => { throw new Error('private-url'); }),
      release: vi.fn(),
    };
    const database = createTronClassPlatformClosureDatabase(url, () => poolStub({ connect: async () => client }));
    await expect(database.runExclusive(async () => 'nope')).rejects.toThrow('TRONCLASS_PLATFORM_CLOSURE_UNAVAILABLE');
    expect(client.release).toHaveBeenCalledWith(true);
  });

  it('destroys the client if unlocking fails so the session lock cannot leak into the pool', async () => {
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const client = {
      query: vi.fn(async (sql: string) => {
        if (sql === TRONCLASS_PLATFORM_CLOSURE_LOCK_SQL.try) return { rows: [{ locked: true }] };
        if (sql === TRONCLASS_PLATFORM_CLOSURE_LOCK_SQL.unlock) throw new Error('private-url');
        return { rows: [] };
      }),
      release: vi.fn(),
    };
    const database = createTronClassPlatformClosureDatabase(url, () => poolStub({ connect: async () => client }));
    expect(await database.runExclusive(async () => 'ok')).toEqual({ status: 'ran', value: 'ok' });
    expect(warning).toHaveBeenCalledExactlyOnceWith('TronClass platform account cleanup lock release failed');
    expect(client.release).toHaveBeenCalledExactlyOnceWith(true);
  });
});
