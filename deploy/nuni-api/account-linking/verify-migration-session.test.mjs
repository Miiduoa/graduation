import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  EXPECTED_TIMEOUTS,
  IDLE_TIMEOUT_SQL,
  LOCK_TIMEOUT_SQL,
  SESSION_TIMEOUT_SQL,
  STATEMENT_TIMEOUT_SQL,
  TIMEOUT_SETTINGS_SQL,
  UNVERIFIED_START,
  applyAndVerifyMigrationSessionTimeouts,
  classifyTransactionStart,
  interceptClientQuery,
  observedTimeoutRows,
  sqlTextFromQueryArgs,
} from '../composed/verify-migration-session.mjs';
import { readDatabaseRuntimeConfig } from './database-runtime-config.fixture.mjs';
import { postgresTlsClientOptions } from './inject-owner-url.mjs';

const VERIFIER = new URL('../composed/verify-migration-session.mjs', import.meta.url);
const SQL_288 = new URL('./288_platform_tronclass_entry_and_google_link.sql', import.meta.url);
const TSUP = new URL('./testdata/apps-api-tsup.config.ts', import.meta.url);
const FIXTURE = new URL('./database-runtime-config.fixture.mjs', import.meta.url);
const DIST_CHUNK = new URL('./testdata/api-dist-split/chunk-4S45VAVE.js', import.meta.url);
const DURATION = new URL('../composed/DURATION-MEASUREMENT.md', import.meta.url);

function okRows({
  lock = '5000',
  statement = '60000',
  idle = '90000',
} = {}) {
  return [
    { name: 'idle_in_transaction_session_timeout', setting: idle, unit: 'ms' },
    { name: 'lock_timeout', setting: lock, unit: 'ms' },
    { name: 'statement_timeout', setting: statement, unit: 'ms' },
  ];
}

function fakeMigrateClient() {
  const calls = [];
  const state = { lock: '0', statement: '0', idle: '0' };
  const originalQuery = async function query(sql) {
    const text = typeof sql === 'string' ? sql : sql.text;
    calls.push(text);
    if (text === LOCK_TIMEOUT_SQL) {
      state.lock = '5000';
      return { rows: [] };
    }
    if (text === STATEMENT_TIMEOUT_SQL) {
      state.statement = '60000';
      return { rows: [] };
    }
    if (text === IDLE_TIMEOUT_SQL) {
      state.idle = '90000';
      return { rows: [] };
    }
    if (text === TIMEOUT_SETTINGS_SQL) {
      return {
        rows: okRows({
          lock: state.lock,
          statement: state.statement,
          idle: state.idle,
        }),
      };
    }
    if (/^COMMIT\b/iu.test(text)) {
      state.lock = '0';
      state.statement = '0';
      state.idle = '0';
      return { rows: [] };
    }
    return { rows: [] };
  };
  return {
    calls,
    state,
    query: interceptClientQuery(originalQuery),
  };
}

test('verifier SET LOCAL lock/statement/idle then requires 5000/60000/90000 ms', async () => {
  const calls = [];
  const rows = await applyAndVerifyMigrationSessionTimeouts(async (sql) => {
    calls.push(sql);
    if (SESSION_TIMEOUT_SQL.includes(sql)) return { rows: [] };
    assert.equal(sql, TIMEOUT_SETTINGS_SQL);
    return { rows: okRows() };
  });
  assert.deepEqual(calls, [...SESSION_TIMEOUT_SQL, TIMEOUT_SETTINGS_SQL]);
  assert.equal(LOCK_TIMEOUT_SQL, "SET LOCAL lock_timeout = '5s'");
  assert.equal(STATEMENT_TIMEOUT_SQL, "SET LOCAL statement_timeout = '60s'");
  assert.equal(IDLE_TIMEOUT_SQL, "SET LOCAL idle_in_transaction_session_timeout = '90s'");
  assert.deepEqual(EXPECTED_TIMEOUTS, {
    lock_timeout: '5000',
    statement_timeout: '60000',
    idle_in_transaction_session_timeout: '90000',
  });
  assert.equal(rows[1].setting, '5000');
  assert.equal(rows[2].setting, '60000');
  assert.equal(rows[0].setting, '90000');
});

test('mismatch logs observed {name,setting,unit} then fails closed', async () => {
  const lines = [];
  const original = console.log;
  console.log = (...args) => { lines.push(args.map(String).join(' ')); };
  const observed = [
    { name: 'idle_in_transaction_session_timeout', setting: '0', unit: 'ms' },
    { name: 'lock_timeout', setting: '5000', unit: 'ms' },
    { name: 'statement_timeout', setting: '0', unit: 'ms' },
    { name: 'secret', password: 'should-not-log' },
  ];
  try {
    await assert.rejects(
      () => applyAndVerifyMigrationSessionTimeouts(async (sql) => {
        if (SESSION_TIMEOUT_SQL.includes(sql)) return { rows: [] };
        return { rows: observed };
      }),
      { message: 'Migration session timeout verification failed' },
    );
  } finally {
    console.log = original;
  }
  const event = JSON.parse(lines.find((line) => line.includes('session_timeouts_mismatch')));
  assert.equal(event.event, 'migration.session_timeouts_mismatch');
  assert.deepEqual(event.settings, observedTimeoutRows(observed));
  assert.equal(event.settings.length, 3);
  assert.equal(event.settings[2].name, 'statement_timeout');
  assert.equal(event.settings[2].setting, '0');
  assert.equal(event.settings[2].unit, 'ms');
  assert.equal(JSON.stringify(event).includes('should-not-log'), false);
  assert.equal(JSON.stringify(event).includes('password'), false);
});

test('verifier fails closed when statement_timeout stays 0 after SET LOCAL', async () => {
  await assert.rejects(
    () => applyAndVerifyMigrationSessionTimeouts(async (sql) => {
      if (SESSION_TIMEOUT_SQL.includes(sql)) return { rows: [] };
      return { rows: okRows({ statement: '0' }) };
    }),
    { message: 'Migration session timeout verification failed' },
  );
});

test('SET LOCAL failure is not swallowed', async () => {
  await assert.rejects(
    () => applyAndVerifyMigrationSessionTimeouts(async (sql) => {
      if (sql === STATEMENT_TIMEOUT_SQL) throw new Error('cannot set');
      if (SESSION_TIMEOUT_SQL.includes(sql)) return { rows: [] };
      return { rows: okRows() };
    }),
    { message: 'cannot set' },
  );
});

test('candidate BEGIN forms apply; SET TRANSACTION isolation is not a start; unknown starts fail closed', () => {
  assert.equal(classifyTransactionStart('BEGIN'), 'apply');
  assert.equal(classifyTransactionStart('begin;'), 'apply');
  assert.equal(classifyTransactionStart('BEGIN WORK'), 'apply');
  assert.equal(classifyTransactionStart('BEGIN TRANSACTION'), 'apply');
  assert.equal(classifyTransactionStart('BEGIN ISOLATION LEVEL READ COMMITTED'), 'apply');
  assert.equal(classifyTransactionStart('BEGIN ISOLATION LEVEL READ COMMITTED, READ WRITE'), 'apply');
  assert.equal(classifyTransactionStart('START TRANSACTION'), 'apply');
  assert.equal(classifyTransactionStart('START TRANSACTION ISOLATION LEVEL READ COMMITTED'), 'apply');
  assert.equal(classifyTransactionStart('SET TRANSACTION ISOLATION LEVEL READ COMMITTED'), null);
  assert.equal(classifyTransactionStart('COMMIT'), null);
  assert.equal(classifyTransactionStart('BEGIN FOO'), 'unverified');
  assert.equal(classifyTransactionStart('BEGIN ISOLATION LEVEL FOO'), 'unverified');
  assert.equal(classifyTransactionStart('START WORK'), 'unverified');
  assert.equal(sqlTextFromQueryArgs([{ text: 'BEGIN' }]), 'BEGIN');
});

test('after first COMMIT, the 288 BEGIN still SET LOCAL all three and sees 5000/60000/90000', async () => {
  const client = fakeMigrateClient();
  await client.query('BEGIN');
  assert.equal(client.state.lock, '5000');
  assert.equal(client.state.statement, '60000');
  assert.equal(client.state.idle, '90000');
  await client.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
  await client.query('SELECT checksum FROM schema_migrations WHERE id = $1');
  await client.query('COMMIT');
  assert.equal(client.state.lock, '0');
  assert.equal(client.state.statement, '0');
  assert.equal(client.state.idle, '0');
  assert.equal(client.calls.filter((sql) => sql === LOCK_TIMEOUT_SQL).length, 1);
  assert.equal(client.calls.filter((sql) => sql === STATEMENT_TIMEOUT_SQL).length, 1);
  assert.equal(client.calls.filter((sql) => sql === IDLE_TIMEOUT_SQL).length, 1);

  await client.query('BEGIN');
  assert.equal(client.state.lock, '5000');
  assert.equal(client.state.statement, '60000');
  assert.equal(client.state.idle, '90000');
  assert.equal(client.calls.filter((sql) => sql === LOCK_TIMEOUT_SQL).length, 2);
  assert.equal(client.calls.filter((sql) => sql === STATEMENT_TIMEOUT_SQL).length, 2);
  assert.equal(client.calls.filter((sql) => sql === IDLE_TIMEOUT_SQL).length, 2);
  assert.equal(client.calls.filter((sql) => sql === TIMEOUT_SETTINGS_SQL).length, 2);
  await client.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
  await client.query('ALTER TABLE platform_account_credentials DROP CONSTRAINT x');
  assert.equal(client.state.lock, '5000');

  await client.query({ text: 'BEGIN' });
  assert.equal(client.calls.filter((sql) => sql === LOCK_TIMEOUT_SQL).length, 3);
  assert.equal(client.calls.filter((sql) => sql === STATEMENT_TIMEOUT_SQL).length, 3);
});

test('unmatched transaction-start form fails closed and does not run the statement', async () => {
  const client = fakeMigrateClient();
  await assert.rejects(
    () => client.query('BEGIN ISOLATION LEVEL FOO'),
    { message: UNVERIFIED_START },
  );
  assert.deepEqual(client.calls, []);
  await assert.rejects(
    () => client.query('START WORK'),
    { message: UNVERIFIED_START },
  );
  assert.deepEqual(client.calls, []);
});

test('dist maps statement/idle to pool numbers; migrate SQL and injected Client omit them', () => {
  const source = readFileSync(VERIFIER, 'utf8');
  assert.match(source, /SET LOCAL lock_timeout = '5s'/);
  assert.match(source, /SET LOCAL statement_timeout = '60s'/);
  assert.match(source, /SET LOCAL idle_in_transaction_session_timeout = '90s'/);
  assert.match(source, /interceptClientQuery/);
  assert.match(source, /classifyTransactionStart/);
  assert.match(source, /migration\.session_timeouts_mismatch/);
  assert.equal(source.includes('WeakSet'), false);
  assert.equal(source.includes('checked.has'), false);
  assert.equal(source.includes("!== 'BEGIN'"), false);
  assert.equal(source.includes('ALTER ROLE'), false);
  assert.equal(source.includes('DATABASE_LOCK_TIMEOUT_MS'), false);
  assert.equal(source.includes('PGOPTIONS'), false);

  const fixture = readFileSync(FIXTURE, 'utf8');
  assert.equal(fixture.includes('DATABASE_LOCK_TIMEOUT_MS'), false);
  assert.equal(fixture.includes('lock_timeout'), false);
  const parsed = readDatabaseRuntimeConfig({
    DATABASE_URL: 'postgresql://neondb_owner:x@ep-direct.neon.tech/nuni_database',
    DATABASE_TLS_MODE: 'verify-full',
    DATABASE_STATEMENT_TIMEOUT_MS: '60000',
    DATABASE_QUERY_TIMEOUT_MS: '70000',
    DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_MS: '90000',
    DATABASE_LOCK_TIMEOUT_MS: '5000',
  }, { isProduction: true, component: 'migrate' });
  assert.equal('lock_timeout' in parsed.pool, false);
  assert.equal(parsed.pool.statement_timeout, 60000);
  assert.equal(parsed.pool.idle_in_transaction_session_timeout, 90000);
  assert.equal(parsed.pool.query_timeout, 70000);

  const chunk = readFileSync(DIST_CHUNK, 'utf8');
  assert.equal(chunk.includes('statement_timeout'), false);
  assert.equal(chunk.includes('idle_in_transaction_session_timeout'), false);
  assert.equal(chunk.includes('DATABASE_STATEMENT_TIMEOUT_MS'), false);

  const duration = readFileSync(DURATION, 'utf8');
  assert.match(duration, /BEGIN、SET TRANSACTION ISOLATION LEVEL READ COMMITTED/);
  assert.match(duration, /專用 role\/database timeout entries=0/);

  const injected = postgresTlsClientOptions(
    'postgresql://neondb_owner:x@ep-direct.neon.tech/nuni_database',
    { DATABASE_TLS_MODE: 'verify-full' },
  );
  assert.equal('statement_timeout' in injected, false);
  assert.equal('idle_in_transaction_session_timeout' in injected, false);
  assert.equal('query_timeout' in injected, false);
  assert.equal(injected.ssl.rejectUnauthorized, true);

  const tsup = readFileSync(TSUP, 'utf8');
  assert.equal(tsup.includes('DATABASE_LOCK_TIMEOUT_MS'), false);

  const sql = readFileSync(SQL_288, 'utf8');
  assert.equal(sql.toLowerCase().includes('lock_timeout'), false);
  assert.equal(sql.toLowerCase().includes('statement_timeout'), false);
  assert.equal(sql.toLowerCase().includes('set local'), false);
});
