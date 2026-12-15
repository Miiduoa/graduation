/**
 * Read-only check before nuni-api serves 0001-admin-operations.patch: can the
 * serving role do the new table actions listed in section A of
 * 286_runtime_grants.review-only.sql?
 *
 * BEGIN READ ONLY, then to_regclass / has_table_privilege per action, then
 * ROLLBACK. Never writes, never GRANTs, never prints the connection string.
 * Prints one JSON line: the role it connected as, and per action whether the
 * table exists and the privilege is held.
 *
 * Runs on the operator's own machine inside the LIVE nuni-api image, which
 * already carries `pg`. Nothing on Fly is started or changed. The owner URL
 * file is mounted read-only and is the only place the URL exists:
 *
 *   docker run --rm --user "$(id -u):$(id -g)" \
 *     -v "$PWD/deploy/nuni-api:/review:ro" \
 *     -v "$HOME/nuni-owner-url:/run/owner-url:ro" \
 *     --entrypoint node "$LIVE" \
 *     /review/admin-operations/readonly-0001-privileges.mjs --owner-url-file /run/owner-url
 *
 * Exit 0: connected as the serving role and every action is held.
 * Exit 2: something is missing (a table, a privilege, or the wrong role).
 *         Granting is a separate owner decision; this script never grants.
 * Exit 1: the check could not run.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { loadPg } from '../account-linking/apply-288-grants.mjs';
import { postgresTlsClientOptions, readOwnerUrlFile } from '../account-linking/inject-owner-url.mjs';

export const SERVING_ROLE = 'neondb_owner';
/** Section A of 286_runtime_grants.review-only.sql: what 0001 newly does on existing tables. */
export const SECTION_A_CHECKS = Object.freeze([
  Object.freeze(['public.merchant_partner_interest', 'SELECT']),
  Object.freeze(['public.food_merchant_application_history', 'SELECT']),
  Object.freeze(['public.campuses', 'INSERT']),
  Object.freeze(['public.food_merchant_onboarding_policies', 'INSERT']),
  Object.freeze(['public.food_merchant_onboarding_policies', 'UPDATE']),
]);
export const EVENT = 'admin-ops.0001.privileges';

function redact(value) {
  return String(value)
    .replace(/[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s'"]+/g, '[redacted]')
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[redacted]');
}

function safeCode(error, fallback) {
  const message = error && typeof error === 'object' && typeof error.message === 'string' ? error.message : '';
  if (message && /^[a-z0-9-]+$/.test(message)) return message;
  const code = error && typeof error === 'object' && typeof error.code === 'string' ? error.code : '';
  return code ? redact(code) : fallback;
}

export function parseArgs(argv) {
  let path;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--owner-url-file') path = argv[++index];
    else if (arg.startsWith('--owner-url-file=')) path = arg.slice('--owner-url-file='.length);
    else throw new Error('unknown-argument');
  }
  if (!path) throw new Error('owner-url-file-required');
  return path;
}

async function connect(Client, options) {
  const client = new Client(options);
  await client.connect();
  return client;
}

export async function main(argv = process.argv.slice(2), io = {
  loadPg,
  readFile: readFileSync,
  connect,
  log: (line) => console.log(line),
}) {
  const fail = (code) => {
    io.log(JSON.stringify({ event: `${EVENT}_failed`, code }));
    return 1;
  };
  let options;
  try {
    const url = readOwnerUrlFile(parseArgs(argv), io.readFile);
    options = postgresTlsClientOptions(url, {});
  } catch (error) {
    return fail(safeCode(error, 'owner-url-unreadable'));
  }
  let client;
  let open = false;
  try {
    const { Client } = io.loadPg();
    client = await io.connect(Client, options);
    await client.query('BEGIN READ ONLY');
    open = true;
    await client.query("SET LOCAL statement_timeout = '15s'");
    const session = (await client.query(
      "SELECT current_user AS role, current_setting('transaction_read_only') AS read_only",
    )).rows[0];
    if (session.read_only !== 'on') throw new Error('transaction-not-read-only');
    const roleExists = (await client.query(
      'SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = $1::name) AS present',
      [SERVING_ROLE],
    )).rows[0].present === true;
    const checks = [];
    for (const [table, privilege] of SECTION_A_CHECKS) {
      const exists = roleExists && (await client.query(
        'SELECT to_regclass($1::text) IS NOT NULL AS present',
        [table],
      )).rows[0].present === true;
      const granted = exists && (await client.query(
        'SELECT has_table_privilege($1::name, $2::text, $3::text) AS granted',
        [SERVING_ROLE, table, privilege],
      )).rows[0].granted === true;
      checks.push({ table, privilege, exists, granted });
    }
    await client.query('ROLLBACK');
    open = false;
    const connectedAsServingRole = session.role === SERVING_ROLE;
    const allGranted = checks.every((check) => check.granted);
    io.log(JSON.stringify({
      event: EVENT,
      servingRole: SERVING_ROLE,
      connectedAs: redact(session.role),
      connectedAsServingRole,
      roleExists,
      readOnly: true,
      checks,
      allGranted,
    }));
    return connectedAsServingRole && allGranted ? 0 : 2;
  } catch (error) {
    return fail(safeCode(error, 'privilege-check-failed'));
  } finally {
    if (client) {
      if (open) {
        try { await client.query('ROLLBACK'); } catch { /* ignore */ }
      }
      try { await client.end(); } catch { /* ignore */ }
    }
  }
}

const invoked = Boolean(process.argv[1])
  && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (invoked) {
  main().then((code) => {
    process.exitCode = code;
  });
}
