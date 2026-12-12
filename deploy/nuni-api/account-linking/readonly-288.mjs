/**
 * Read-only report: whether migration 288 is recorded and its checksum.
 *
 * Expected checksum: ee03d488ae292674c9c610410b038aa04042b0586232185f9d43d9354351418a
 * Production path is a Fly one-off machine with this file injected via
 * --file-local (same pattern as apply-288-grants.mjs). BEGIN READ ONLY.
 * Never prints secrets or connection strings.
 *
 *   MIGRATION_DATABASE_URL=... node readonly-288.mjs
 */
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  MIGRATION_CHECKSUM,
  MIGRATION_ID,
  loadPg,
} from './apply-288-grants.mjs';
import { postgresTlsClientOptions } from './inject-owner-url.mjs';

export { MIGRATION_CHECKSUM, MIGRATION_ID, loadPg };

function redact(value) {
  return String(value)
    .replace(/[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s'"]+/g, '[redacted]')
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[redacted]');
}

function logEvent(event, fields = {}) {
  console.log(JSON.stringify({ event, ...fields }));
}

async function currentRole(query) {
  const result = await query('SELECT current_user AS role');
  const role = result.rows[0]?.role;
  if (typeof role !== 'string' || role.length === 0) throw new Error('current-role-unavailable');
  return role;
}

export async function reportRegistration({ query }) {
  let begun = false;
  try {
    await query('BEGIN READ ONLY');
    begun = true;
    const role = await currentRole(query);
    const recorded = await query(
      'SELECT id, checksum FROM public.schema_migrations WHERE id = $1',
      [MIGRATION_ID],
    );
    const row = recorded.rows[0];
    const registered = recorded.rows.length === 1;
    const checksum = registered && typeof row.checksum === 'string' ? row.checksum : null;
    const matchesExpected = checksum === MIGRATION_CHECKSUM;
    logEvent('migration.288.readonly', {
      role,
      registered,
      checksum,
      expectedChecksum: MIGRATION_CHECKSUM,
      matchesExpected,
      unregistered: !registered,
    });
    await query('COMMIT');
    begun = false;
    logEvent('migration.288.readonly_completed', {
      role,
      registered,
      checksum,
      matchesExpected,
    });
    return { role, registered, checksum, matchesExpected };
  } catch (error) {
    if (begun) {
      try { await query('ROLLBACK'); } catch { /* keep original error */ }
    }
    throw error;
  }
}

function fail(code) {
  logEvent('migration.288.readonly_failed', { code: redact(String(code)) });
  return 1;
}

export async function main(argv = process.argv.slice(2), env = process.env, io = {
  loadPg,
  connect: async (Client, url, options) => {
    const client = new Client(options ?? postgresTlsClientOptions(url));
    await client.connect();
    return client;
  },
}) {
  if (argv.length !== 0) return fail('unexpected-argument');
  const url = env.MIGRATION_DATABASE_URL;
  if (!url) return fail('migrator-not-configured');
  let clientOptions;
  try {
    clientOptions = postgresTlsClientOptions(url, env);
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'tls-not-enforced');
  }
  let client;
  try {
    const { Client } = io.loadPg();
    client = await io.connect(Client, clientOptions.connectionString, clientOptions);
    await reportRegistration({ query: (sql, params) => client.query(sql, params) });
    return 0;
  } catch (error) {
    const message = error && typeof error === 'object' && typeof error.message === 'string'
      ? error.message : '';
    const leaked = /:\/\//.test(message) || /postgres(?:ql)?:\/\//i.test(message);
    const safe = leaked
      ? (error && typeof error === 'object' && error.code) || 'readonly-failed'
      : message || (error && typeof error === 'object' && error.code) || 'readonly-failed';
    return fail(String(safe));
  } finally {
    if (client) {
      try { await client.end(); } catch { /* ignore */ }
    }
  }
}

const invoked = Boolean(process.argv[1])
  && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (invoked) {
  main().then(code => {
    process.exitCode = code;
  });
}
