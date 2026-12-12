/**
 * Read-only session-timeout preflight for 288. Same dropped-uid path as
 * migrate: fly-migrate-288.mjs --timeout-preflight --import owner --import
 * verifier. Connects as neondb_owner with postgresTlsClientOptions (URL +
 * verify-full TLS only; no statement_timeout / idle keys), BEGIN, lets the
 * verifier SET LOCAL all three timeouts and check pg_settings, then ROLLBACK.
 * Never COMMIT, never apply SQL, never spawn dist/migrate.js.
 */
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { postgresTlsClientOptions } from './inject-owner-url.mjs';

export const MIGRATE_JS = '/app/apps/api/dist/migrate.js';

function redact(value) {
  return String(value)
    .replace(/[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s'"]+/g, '[redacted]')
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[redacted]');
}

function logEvent(event, fields = {}) {
  console.log(JSON.stringify({ event, ...fields }));
}

export function loadPg(migrateJs = MIGRATE_JS) {
  const require = createRequire(resolve(migrateJs));
  return require('pg');
}

function safeReason(error) {
  const message = error instanceof Error ? error.message : '';
  if (!message) return 'preflight-failed';
  if (/:\/\//.test(message) || /postgres(?:ql)?:\/\//i.test(message)) {
    return redact(message);
  }
  return message;
}

export async function runPreflight({
  env = process.env,
  Client,
  clientOptions,
  migrateJs = MIGRATE_JS,
} = {}) {
  const url = env.MIGRATION_DATABASE_URL || env.DATABASE_URL;
  if (!url) throw new Error('migrator-not-configured');
  const options = clientOptions ?? postgresTlsClientOptions(url, env);
  if (Object.hasOwn(options, 'statement_timeout')
    || Object.hasOwn(options, 'idle_in_transaction_session_timeout')
    || Object.hasOwn(options, 'query_timeout')) {
    throw new Error('preflight-must-use-injected-tls-client');
  }
  const PgClient = Client ?? loadPg(migrateJs).Client;
  const client = new PgClient(options);
  try {
    await client.connect();
    await client.query('BEGIN');
    await client.query('ROLLBACK');
    logEvent('migration.session_timeouts_preflight_ok', { rolledBack: true });
    return { rolledBack: true };
  } catch (error) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* already aborted */
    }
    throw error;
  } finally {
    try {
      await client.end();
    } catch {
      /* ignore */
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  runPreflight().catch((error) => {
    logEvent('migration.session_timeouts_preflight_failed', {
      reason: safeReason(error),
    });
    process.exitCode = 1;
  });
}
