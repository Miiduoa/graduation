import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  EXPECTED_TIMEOUTS,
  LOCK_TIMEOUT_SQL,
  TIMEOUT_SETTINGS_SQL,
  applyAndVerifyMigrationSessionTimeouts,
} from '../composed/verify-migration-session.mjs';
import { readDatabaseRuntimeConfig } from './database-runtime-config.fixture.mjs';

const VERIFIER = new URL('../composed/verify-migration-session.mjs', import.meta.url);
const SQL_288 = new URL('./288_platform_tronclass_entry_and_google_link.sql', import.meta.url);
const TSUP = new URL('./testdata/apps-api-tsup.config.ts', import.meta.url);
const FIXTURE = new URL('./database-runtime-config.fixture.mjs', import.meta.url);

function okRows() {
  return [
    { name: 'idle_in_transaction_session_timeout', setting: '90000', unit: 'ms' },
    { name: 'lock_timeout', setting: '5000', unit: 'ms' },
    { name: 'statement_timeout', setting: '60000', unit: 'ms' },
  ];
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
      return {
        rows: [
          { name: 'idle_in_transaction_session_timeout', setting: '90000', unit: 'ms' },
          { name: 'lock_timeout', setting: '0', unit: 'ms' },
          { name: 'statement_timeout', setting: '60000', unit: 'ms' },
        ],
      };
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

test('BEGIN hook uses SET LOCAL via originalQuery; no ALTER ROLE and no lock-timeout env', () => {
  const source = readFileSync(VERIFIER, 'utf8');
  assert.match(source, /SET LOCAL lock_timeout = '5s'/);
  assert.match(source, /originalQuery\.call\(this, text\)/);
  assert.match(source, /trim\(\)\.toUpperCase\(\) !== 'BEGIN'/);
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
