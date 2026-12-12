// Preload from the candidate's /app working directory; use its pinned pg module.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

export const LOCK_TIMEOUT_SQL = "SET LOCAL lock_timeout = '5s'";
export const TIMEOUT_SETTINGS_SQL =
  "SELECT name, setting, unit FROM pg_settings WHERE name IN ('lock_timeout', 'statement_timeout', 'idle_in_transaction_session_timeout') ORDER BY name";
export const EXPECTED_TIMEOUTS = Object.freeze({
  lock_timeout: '5000',
  statement_timeout: '60000',
  idle_in_transaction_session_timeout: '90000',
});

export async function applyAndVerifyMigrationSessionTimeouts(query) {
  // Transaction-scoped only. The production parser has no lock-timeout env
  // and forbids libpq options / URL query; serving shares this login, so do not
  // change role defaults.
  await query(LOCK_TIMEOUT_SQL);
  const result = await query(TIMEOUT_SETTINGS_SQL);
  const rows = result?.rows;
  if (
    !Array.isArray(rows)
    || rows.length !== 3
    || rows.some((row) => row.unit !== 'ms' || row.setting !== EXPECTED_TIMEOUTS[row.name])
  ) {
    throw new Error('Migration session timeout verification failed');
  }
  return rows;
}

function installOnPgClient() {
  const require = createRequire(resolve('apps/api/dist/migrate.js'));
  const { Client } = require('pg');
  const originalQuery = Client.prototype.query;
  const checked = new WeakSet();
  Client.prototype.query = function (...args) {
    const result = originalQuery.apply(this, args);
    if (typeof args[0] !== 'string' || args[0].trim().toUpperCase() !== 'BEGIN' || checked.has(this)) {
      return result;
    }
    return result.then(async (value) => {
      const rows = await applyAndVerifyMigrationSessionTimeouts(
        (text) => originalQuery.call(this, text),
      );
      checked.add(this);
      console.log(JSON.stringify({ event: 'migration.session_timeouts_verified', settings: rows }));
      return value;
    });
  };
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
