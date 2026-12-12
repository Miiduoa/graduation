// Preload from the candidate's /app working directory; use its pinned pg module.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

export const LOCK_TIMEOUT_SQL = "SET LOCAL lock_timeout = '5s'";
export const STATEMENT_TIMEOUT_SQL = "SET LOCAL statement_timeout = '60s'";
export const IDLE_TIMEOUT_SQL = "SET LOCAL idle_in_transaction_session_timeout = '90s'";
export const SESSION_TIMEOUT_SQL = Object.freeze([
  LOCK_TIMEOUT_SQL,
  STATEMENT_TIMEOUT_SQL,
  IDLE_TIMEOUT_SQL,
]);
export const TIMEOUT_SETTINGS_SQL =
  "SELECT name, setting, unit FROM pg_settings WHERE name IN ('lock_timeout', 'statement_timeout', 'idle_in_transaction_session_timeout') ORDER BY name";
export const EXPECTED_TIMEOUTS = Object.freeze({
  lock_timeout: '5000',
  statement_timeout: '60000',
  idle_in_transaction_session_timeout: '90000',
});
export const UNVERIFIED_START = 'migration-transaction-start-unverified';
const TIMEOUT_NAMES = Object.freeze(Object.keys(EXPECTED_TIMEOUTS));

const MODE = String.raw`ISOLATION LEVEL (?:SERIALIZABLE|REPEATABLE READ|READ COMMITTED|READ UNCOMMITTED)|READ (?:ONLY|WRITE)|(?:NOT )?DEFERRABLE`;
const START = /^(?:BEGIN(?: (?:WORK|TRANSACTION))?|START TRANSACTION)(?: (.*))?$/iu;
const LOOKS_LIKE_START = /^(?:BEGIN|START)\b/iu;
const MODE_AT = new RegExp(`^(?:${MODE})`, 'iu');

export function sqlTextFromQueryArgs(args) {
  const first = args[0];
  if (typeof first === 'string') return first;
  if (first && typeof first === 'object' && typeof first.text === 'string') return first.text;
  return null;
}

function consumeTransactionModes(rest) {
  let left = String(rest ?? '').trim();
  while (left) {
    left = left.replace(/^,\s*/u, '');
    if (!left) return true;
    const match = left.match(MODE_AT);
    if (!match) return false;
    left = left.slice(match[0].length).trim();
  }
  return true;
}

export function classifyTransactionStart(sql) {
  const text = String(sql ?? '').trim().replace(/;+\s*$/u, '').trim().replace(/\s+/gu, ' ');
  if (!text || !LOOKS_LIKE_START.test(text)) return null;
  const match = text.match(START);
  if (!match || !consumeTransactionModes(match[1] ?? '')) return 'unverified';
  return 'apply';
}

export function observedTimeoutRows(rows) {
  if (!Array.isArray(rows)) return [];
  const observed = [];
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const name = String(row.name ?? '');
    if (!TIMEOUT_NAMES.includes(name)) continue;
    observed.push({
      name,
      setting: String(row.setting ?? ''),
      unit: String(row.unit ?? ''),
    });
  }
  return observed;
}

export function timeoutsMatch(rows) {
  if (!Array.isArray(rows) || rows.length !== TIMEOUT_NAMES.length) return false;
  return rows.every((row) => (
    row
    && row.unit === 'ms'
    && Object.hasOwn(EXPECTED_TIMEOUTS, row.name)
    && row.setting === EXPECTED_TIMEOUTS[row.name]
  ));
}

function logMismatch(rows) {
  console.log(JSON.stringify({
    event: 'migration.session_timeouts_mismatch',
    settings: observedTimeoutRows(rows),
  }));
}

export async function applyAndVerifyMigrationSessionTimeouts(query) {
  // Transaction-scoped only. Dist readDatabaseRuntimeConfig maps statement
  // and idle-in-transaction env onto pool numbers (query timeout is
  // client-side). The production parser has no lock-timeout env and forbids
  // libpq options / URL query. Serving shares this login, so do not change
  // role defaults. node-pg session SET of those pool keys is not visible at
  // BEGIN on this login (Neon/role defaults or the migrate Pool omitting
  // them), so SET LOCAL all three after every BEGIN. SET LOCAL does not
  // survive COMMIT.
  for (const sql of SESSION_TIMEOUT_SQL) {
    await query(sql);
  }
  const result = await query(TIMEOUT_SETTINGS_SQL);
  const rows = result?.rows;
  if (!timeoutsMatch(rows)) {
    logMismatch(rows);
    throw new Error('Migration session timeout verification failed');
  }
  return rows;
}

export function interceptClientQuery(originalQuery) {
  return function (...args) {
    const sql = sqlTextFromQueryArgs(args);
    const kind = sql === null ? null : classifyTransactionStart(sql);
    if (kind === 'unverified') {
      return Promise.reject(new Error(UNVERIFIED_START));
    }
    const result = originalQuery.apply(this, args);
    if (kind !== 'apply') return result;
    if (!result || typeof result.then !== 'function') {
      return Promise.reject(new Error(UNVERIFIED_START));
    }
    return result.then(async (value) => {
      const rows = await applyAndVerifyMigrationSessionTimeouts(
        (text) => originalQuery.call(this, text),
      );
      console.log(JSON.stringify({ event: 'migration.session_timeouts_verified', settings: rows }));
      return value;
    });
  };
}

function installOnPgClient() {
  const require = createRequire(resolve('apps/api/dist/migrate.js'));
  const { Client } = require('pg');
  Client.prototype.query = interceptClientQuery(Client.prototype.query);
}

function importedAsPreload() {
  return process.execArgv.some((arg, index, argv) => (
    (arg === '--import' && String(argv[index + 1] ?? '').includes('verify-migration-session'))
    || (arg.startsWith('--import=') && arg.includes('verify-migration-session'))
  ));
}

try {
  installOnPgClient();
} catch (error) {
  if (importedAsPreload()) throw error;
}
