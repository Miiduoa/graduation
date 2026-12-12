import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  EXPECTED_TIMEOUTS,
  LOCK_TIMEOUT_SQL,
  TIMEOUT_SETTINGS_SQL,
  UNVERIFIED_START,
  applyAndVerifyMigrationSessionTimeouts,
  classifyTransactionStart,
  interceptClientQuery,
  sqlTextFromQueryArgs,
} from '../composed/verify-migration-session.mjs';
import { readDatabaseRuntimeConfig } from './database-runtime-config.fixture.mjs';

const VERIFIER = new URL('../composed/verify-migration-session.mjs', import.meta.url);
const SQL_288 = new URL('./288_platform_tronclass_entry_and_google_link.sql', import.meta.url);
const TSUP = new URL('./testdata/apps-api-tsup.config.ts', import.meta.url);
const FIXTURE = new URL('./database-runtime-config.fixture.mjs', import.meta.url);

function okRows(lock = '5000') {
  return [
    { name: 'idle_in_transaction_session_timeout', setting: '90000', unit: 'ms' },
    { name: 'lock_timeout', setting: lock, unit: 'ms' },
    { name: 'statement_timeout', setting: '60000', unit: 'ms' },
  ];
}

function fakeMigrateClient() {
  const calls = [];
  let lock = '0';
  const originalQuery = async function query(sql) {
    const text = typeof sql === 'string' ? sql : sql.text;
    calls.push(text);
    if (text === LOCK_TIMEOUT_SQL) {
      lock = '5000';
      return { rows: [] };
    }
    if (text === TIMEOUT_SETTINGS_SQL) return { rows: okRows(lock) };
    if (/^COMMIT\b/iu.test(text)) {
      lock = '0';
      return { rows: [] };
    }
    return { rows: [] };
  };
  return {
    calls,
    lock: () => lock,
    query: interceptClientQuery(originalQuery),
  };
}

test('verifier SET LOCAL lock_timeout=5s then requires 5000/60000/90000 ms', async () => {
  const calls = [];
  const rows = await applyAndVerifyMigrationSessionTimeouts(async (sql) => {
    calls.push(sql);
    if (sql === LOCK_TIMEOUT_SQL) return { rows: [] };
    assert.equal(sql, TIMEOUT_SETTINGS_SQL);
    return { rows: okRows() };
  });
  assert.deepEqual(calls, [LOCK_TIMEOUT_SQL, TIMEOUT_SETTINGS_SQL]);
  assert.equal(LOCK_TIMEOUT_SQL, "SET LOCAL lock_timeout = '5s'");
  assert.deepEqual(EXPECTED_TIMEOUTS, {
    lock_timeout: '5000',
    statement_timeout: '60000',
    idle_in_transaction_session_timeout: '90000',
  });
  assert.equal(rows[1].setting, '5000');
});

test('verifier fails closed when lock_timeout is not 5000ms after SET LOCAL', async () => {
  await assert.rejects(
    () => applyAndVerifyMigrationSessionTimeouts(async (sql) => {
      if (sql === LOCK_TIMEOUT_SQL) return { rows: [] };
      return { rows: okRows('0') };
    }),
    { message: 'Migration session timeout verification failed' },
  );
});

test('SET LOCAL failure is not swallowed', async () => {
  await assert.rejects(
    () => applyAndVerifyMigrationSessionTimeouts(async (sql) => {
      if (sql === LOCK_TIMEOUT_SQL) throw new Error('cannot set');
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

test('after first COMMIT, the 288 BEGIN still SET LOCAL and sees lock_timeout=5000', async () => {
  const client = fakeMigrateClient();
  await client.query('BEGIN');
  assert.equal(client.lock(), '5000');
  await client.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
  await client.query('SELECT checksum FROM schema_migrations WHERE id = $1');
  await client.query('COMMIT');
  assert.equal(client.lock(), '0');
  assert.equal(client.calls.filter((sql) => sql === LOCK_TIMEOUT_SQL).length, 1);

  await client.query('BEGIN');
  assert.equal(client.lock(), '5000');
  assert.equal(client.calls.filter((sql) => sql === LOCK_TIMEOUT_SQL).length, 2);
  assert.equal(client.calls.filter((sql) => sql === TIMEOUT_SETTINGS_SQL).length, 2);
  await client.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
  await client.query('ALTER TABLE platform_account_credentials DROP CONSTRAINT x');
  assert.equal(client.lock(), '5000');

  await client.query({ text: 'BEGIN' });
  assert.equal(client.calls.filter((sql) => sql === LOCK_TIMEOUT_SQL).length, 3);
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

test('hook source has no per-client skip; no ALTER ROLE and no lock-timeout env', () => {
  const source = readFileSync(VERIFIER, 'utf8');
  assert.match(source, /SET LOCAL lock_timeout = '5s'/);
  assert.match(source, /interceptClientQuery/);
  assert.match(source, /classifyTransactionStart/);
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

  const tsup = readFileSync(TSUP, 'utf8');
  assert.equal(tsup.includes('DATABASE_LOCK_TIMEOUT_MS'), false);

  const sql = readFileSync(SQL_288, 'utf8');
  assert.equal(sql.toLowerCase().includes('lock_timeout'), false);
  assert.equal(sql.toLowerCase().includes('set local'), false);
});
