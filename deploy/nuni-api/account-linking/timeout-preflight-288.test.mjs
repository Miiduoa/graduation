import assert from 'node:assert/strict';
import test from 'node:test';
import { postgresTlsClientOptions } from './inject-owner-url.mjs';
import { runPreflight } from './timeout-preflight-288.mjs';

const OWNER_URI = 'postgresql://neondb_owner:placeholder@ep-direct.neon.tech/nuni_database';

function captureLogs(fn) {
  const lines = { out: [], err: [] };
  const originalLog = console.log;
  const originalErr = console.error;
  console.log = (...args) => { lines.out.push(args.map(String).join(' ')); };
  console.error = (...args) => { lines.err.push(args.map(String).join(' ')); };
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      console.log = originalLog;
      console.error = originalErr;
    })
    .then((value) => ({ value, out: lines.out.join('\n'), err: lines.err.join('\n') }));
}

function fakeClient({ begin = async () => ({ rows: [] }), failConnect = false } = {}) {
  const calls = [];
  class Client {
    constructor(options) {
      this.options = options;
      this.ended = false;
    }

    async connect() {
      if (failConnect) throw new Error('connect-failed');
    }

    async query(sql) {
      calls.push(sql);
      if (sql === 'COMMIT') throw new Error('preflight-must-not-commit');
      if (sql === 'BEGIN') return begin();
      if (sql === 'ROLLBACK') return { rows: [] };
      return { rows: [] };
    }

    async end() {
      this.ended = true;
    }
  }
  return { Client, calls };
}

test('preflight BEGIN then ROLLBACK, never COMMIT, logs preflight_ok', async () => {
  const { Client, calls } = fakeClient();
  const captured = await captureLogs(() => runPreflight({
    env: { MIGRATION_DATABASE_URL: OWNER_URI, DATABASE_TLS_MODE: 'verify-full' },
    Client,
  }));
  assert.equal(captured.value.rolledBack, true);
  assert.deepEqual(calls, ['BEGIN', 'ROLLBACK']);
  const event = JSON.parse(captured.out.split('\n').find((line) => line.includes('preflight_ok')));
  assert.equal(event.event, 'migration.session_timeouts_preflight_ok');
  assert.equal(event.rolledBack, true);
  assert.equal(captured.out.includes('placeholder'), false);
  assert.equal(captured.out.includes('postgresql://'), false);
});

test('preflight uses injected TLS client options without pool timeout keys', async () => {
  let constructed;
  const { Client } = fakeClient();
  class Capturing extends Client {
    constructor(options) {
      super(options);
      constructed = options;
    }
  }
  await runPreflight({
    env: { MIGRATION_DATABASE_URL: OWNER_URI, DATABASE_TLS_MODE: 'verify-full' },
    Client: Capturing,
  });
  const expected = postgresTlsClientOptions(OWNER_URI, { DATABASE_TLS_MODE: 'verify-full' });
  assert.deepEqual(constructed, expected);
  assert.equal('statement_timeout' in constructed, false);
  assert.equal('idle_in_transaction_session_timeout' in constructed, false);
  assert.equal(constructed.ssl.rejectUnauthorized, true);
});

test('BEGIN verifier failure still ROLLBACK and does not log preflight_ok', async () => {
  const { Client, calls } = fakeClient({
    begin: async () => {
      throw new Error('Migration session timeout verification failed');
    },
  });
  const captured = await captureLogs(() => assert.rejects(
    () => runPreflight({
      env: { MIGRATION_DATABASE_URL: OWNER_URI, DATABASE_TLS_MODE: 'verify-full' },
      Client,
    }),
    { message: 'Migration session timeout verification failed' },
  ));
  assert.deepEqual(calls, ['BEGIN', 'ROLLBACK']);
  assert.equal(captured.out.includes('session_timeouts_preflight_ok'), false);
});

test('unverified TLS is refused before connect', async () => {
  let constructed = false;
  class Client {
    constructor() {
      constructed = true;
    }
  }
  await assert.rejects(
    () => runPreflight({
      env: { MIGRATION_DATABASE_URL: OWNER_URI, DATABASE_TLS_MODE: 'disable' },
      Client,
    }),
    { message: 'tls-not-enforced' },
  );
  assert.equal(constructed, false);
});
