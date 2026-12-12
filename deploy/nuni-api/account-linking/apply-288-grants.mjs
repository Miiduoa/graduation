/**
 * One-off GRANT runner for 288_runtime_grants.review-only.sql, plus a
 * read-only duplicate precheck for the TronClass-per-account unique index.
 *
 * Not packaged into the API image. Production path is a Fly one-off machine
 * with this file injected via --file-local (same pattern as apply-285-grants.mjs).
 * Do not use psql as the production apply path.
 *
 * Required login role:
 *   --precheck — any role that can SELECT platform_account_credentials.
 *   --section=B — must be the owner of the 288 objects. Those objects are
 *     created by whoever runs migration 288; that must be the owner of
 *     platform_account_credentials (recommended: neondb_owner), not
 *     nuni_migrator.
 *
 * Usage (secrets stay in the environment; never printed):
 *   MIGRATION_DATABASE_URL=... node apply-288-grants.mjs \
 *     --precheck --confirm=apply-288-grants
 *   MIGRATION_DATABASE_URL=... node apply-288-grants.mjs \
 *     --section=B --confirm=apply-288-grants
 */
import { accessSync, constants, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { postgresTlsClientOptions } from './inject-owner-url.mjs';

export const MIGRATION_ID = '288_platform_tronclass_entry_and_google_link';
export const MIGRATION_CHECKSUM =
  'ee03d488ae292674c9c610410b038aa04042b0586232185f9d43d9354351418a';
export const REQUIRED_CONFIRM = 'apply-288-grants';
export const SECTION_B_OWNER_ROLE = 'neondb_owner';
export const SECTION_B_OBJECTS = Object.freeze({
  tables: Object.freeze([
    'platform_campus_login_transactions',
    'platform_google_link_transactions',
  ]),
});
export const DUPLICATE_PRECHECK_SQL = `
SELECT platform_account_id, count(*) AS tronclass_credentials
  FROM public.platform_account_credentials
 WHERE method = 'tronclass'
 GROUP BY platform_account_id
HAVING count(*) > 1
 ORDER BY platform_account_id
`;

const HERE = dirname(fileURLToPath(import.meta.url));
const GRANT_LINE =
  /^GRANT\s+(.+?)\s+ON\s+(TABLE|FUNCTION)\s+(.+?)\s+TO\s+([A-Za-z_][A-Za-z0-9_]*)\s*;\s*$/;

export function parseArgs(argv) {
  const flags = { section: null, confirm: null, sqlPath: null, precheck: false };
  for (const argument of argv) {
    if (argument === '--precheck') flags.precheck = true;
    else if (argument.startsWith('--section=')) flags.section = argument.slice('--section='.length);
    else if (argument.startsWith('--confirm=')) flags.confirm = argument.slice('--confirm='.length);
    else if (argument.startsWith('--sql-path=')) flags.sqlPath = argument.slice('--sql-path='.length);
    else throw new Error('unexpected-argument');
  }
  if (flags.confirm !== REQUIRED_CONFIRM) throw new Error('confirm-required');
  if (flags.precheck) {
    if (flags.section) throw new Error('precheck-section-conflict');
    return flags;
  }
  if (flags.section !== 'B') throw new Error('section-required');
  return flags;
}

export function parseGrantSections(sql) {
  const sections = { A: [], B: [] };
  let current = null;
  for (const raw of sql.split(/\r?\n/)) {
    const line = raw.trim();
    if (/^--\s*A\.\s/.test(line)) { current = 'A'; continue; }
    if (/^--\s*B\.\s/.test(line)) { current = 'B'; continue; }
    if (!line.startsWith('GRANT ') || !current) continue;
    const match = GRANT_LINE.exec(line);
    if (!match) throw new Error('unrecognized-grant');
    sections[current].push({
      sql: line,
      privileges: parsePrivilegeList(match[1]),
      kind: match[2] === 'FUNCTION' ? 'function' : 'table',
      object: match[3],
      role: match[4],
    });
  }
  if (sections.B.length === 0) throw new Error('grant-sections-empty');
  return sections;
}

function parsePrivilegeList(text) {
  const privileges = [];
  const token = /\b(SELECT|INSERT|UPDATE|DELETE|EXECUTE)\b(?:\s*\(([^)]+)\))?/g;
  let match;
  while ((match = token.exec(text))) {
    const columns = match[2] ? match[2].split(',').map(part => part.trim()).filter(Boolean) : null;
    privileges.push({ privilege: match[1], columns });
  }
  if (privileges.length === 0) throw new Error('grant-privileges-empty');
  return privileges;
}

export function privilegeChecks(statement) {
  const checks = [];
  for (const item of statement.privileges) {
    if (statement.kind === 'function') {
      checks.push({
        kind: 'function',
        role: statement.role,
        object: statement.object,
        privilege: 'EXECUTE',
      });
      continue;
    }
    if (item.columns) {
      for (const column of item.columns) {
        checks.push({
          kind: 'column',
          role: statement.role,
          object: statement.object,
          column,
          privilege: item.privilege,
        });
      }
      continue;
    }
    checks.push({
      kind: 'table',
      role: statement.role,
      object: statement.object,
      privilege: item.privilege,
    });
  }
  return checks;
}

function redact(value) {
  return String(value)
    .replace(/[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s'"]+/g, '[redacted]')
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[redacted]');
}

function logEvent(event, fields = {}) {
  console.log(JSON.stringify({ event, ...fields }));
}

async function queryPrivilege(query, check) {
  if (check.kind === 'table') {
    const result = await query('SELECT has_table_privilege($1, $2, $3) AS allowed', [
      check.role, check.object, check.privilege,
    ]);
    return Boolean(result.rows[0]?.allowed);
  }
  if (check.kind === 'column') {
    const result = await query('SELECT has_column_privilege($1, $2, $3, $4) AS allowed', [
      check.role, check.object, check.column, check.privilege,
    ]);
    return Boolean(result.rows[0]?.allowed);
  }
  const result = await query('SELECT has_function_privilege($1, $2::regprocedure, $3) AS allowed', [
    check.role, check.object, 'EXECUTE',
  ]);
  return Boolean(result.rows[0]?.allowed);
}

async function snapshot(query, checks) {
  const rows = [];
  for (const check of checks) {
    rows.push({ ...check, allowed: await queryPrivilege(query, check) });
  }
  return rows;
}

async function currentRole(query) {
  const result = await query('SELECT current_user AS role');
  const role = result.rows[0]?.role;
  if (typeof role !== 'string' || role.length === 0) throw new Error('current-role-unavailable');
  return role;
}

async function assertSectionBPreconditions(query) {
  const recorded = await query(
    'SELECT id, checksum FROM public.schema_migrations WHERE id = $1',
    [MIGRATION_ID],
  );
  if (recorded.rows.length !== 1) throw new Error('section-b-migration-missing');
  if (recorded.rows[0].checksum !== MIGRATION_CHECKSUM) throw new Error('section-b-checksum-mismatch');
  const tables = await query(
    `SELECT c.relname AS name, pg_get_userbyid(c.relowner) AS owner
       FROM pg_class c
       JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r' AND c.relname = ANY($1::text[])
      ORDER BY c.relname`,
    [SECTION_B_OBJECTS.tables],
  );
  if (tables.rows.length !== SECTION_B_OBJECTS.tables.length) throw new Error('section-b-objects-missing');
  const role = await currentRole(query);
  if (tables.rows.some(row => row.owner !== role)) {
    throw new Error('section-b-owner-required');
  }
  return role;
}

export async function applySection({ query, section, sqlText }) {
  if (section !== 'B') throw new Error('section-required');
  const statements = parseGrantSections(sqlText)[section];
  const checks = statements.flatMap(privilegeChecks);
  let begun = false;
  try {
    await query('BEGIN');
    begun = true;
    const role = await assertSectionBPreconditions(query);
    const before = await snapshot(query, checks);
    logEvent('grants.privilege_snapshot', { phase: 'before', section, role, checks: before });
    for (const statement of statements) {
      await query(statement.sql);
    }
    const after = await snapshot(query, checks);
    logEvent('grants.privilege_snapshot', { phase: 'after', section, role, checks: after });
    if (after.some(check => check.allowed !== true)) throw new Error('privilege-verify-failed');
    await query('COMMIT');
    begun = false;
    logEvent('grants.completed', {
      section,
      role,
      statements: statements.length,
      alreadyHeld: before.filter(check => check.allowed).length,
      requiredRole: SECTION_B_OWNER_ROLE,
    });
    return { section, role, before, after };
  } catch (error) {
    if (begun) {
      try { await query('ROLLBACK'); } catch { /* keep original error */ }
    }
    throw error;
  }
}

export async function runDuplicatePrecheck({ query }) {
  let begun = false;
  try {
    await query('BEGIN READ ONLY');
    begun = true;
    const role = await currentRole(query);
    const result = await query(DUPLICATE_PRECHECK_SQL);
    const duplicates = result.rows.map(row => ({
      platform_account_id: row.platform_account_id,
      tronclass_credentials: Number(row.tronclass_credentials),
    }));
    logEvent('grants.duplicate_precheck', {
      role,
      duplicateAccounts: duplicates.length,
    });
    if (duplicates.length > 0) throw new Error('tronclass-credential-duplicates');
    await query('COMMIT');
    begun = false;
    logEvent('grants.precheck_completed', { role, duplicateAccounts: 0 });
    return { role, duplicates };
  } catch (error) {
    if (begun) {
      try { await query('ROLLBACK'); } catch { /* keep original error */ }
    }
    throw error;
  }
}

export function resolveSqlPath(explicit) {
  const candidates = [
    explicit,
    join(HERE, '288_runtime_grants.review-only.sql'),
    '/opt/release/288_runtime_grants.review-only.sql',
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      accessSync(candidate, constants.R_OK);
      return candidate;
    } catch { /* try next */ }
  }
  throw new Error('grants-sql-missing');
}

export function loadPg(createRequireImpl = createRequire) {
  const entries = [
    '/app/apps/api/dist/migrate.js',
    '/app/apps/api/package.json',
  ];
  for (const entry of entries) {
    try {
      accessSync(entry, constants.R_OK);
      return createRequireImpl(entry)('pg');
    } catch { /* try next */ }
  }
  throw new Error('pg-module-unavailable');
}

function fail(code) {
  logEvent('grants.failed', { code: redact(String(code)) });
  return 1;
}

export async function main(argv = process.argv.slice(2), env = process.env, io = {
  loadPg,
  readFile: readFileSync,
  connect: async (Client, url, options) => {
    const client = new Client(options ?? postgresTlsClientOptions(url));
    await client.connect();
    return client;
  },
}) {
  let flags;
  try {
    flags = parseArgs(argv);
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'invalid-args');
  }
  const url = env.MIGRATION_DATABASE_URL;
  if (!url) return fail('migrator-not-configured');
  let clientOptions;
  try {
    clientOptions = postgresTlsClientOptions(url, env);
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'tls-not-enforced');
  }
  let sqlText;
  if (!flags.precheck) {
    try {
      sqlText = io.readFile(resolveSqlPath(flags.sqlPath), 'utf8');
    } catch (error) {
      return fail(error instanceof Error ? error.message : 'grants-sql-missing');
    }
  }
  let client;
  try {
    const { Client } = io.loadPg();
    client = await io.connect(Client, clientOptions.connectionString, clientOptions);
    const query = (sql, params) => client.query(sql, params);
    if (flags.precheck) await runDuplicatePrecheck({ query });
    else await applySection({ query, section: flags.section, sqlText });
    return 0;
  } catch (error) {
    const message = error && typeof error === 'object' && typeof error.message === 'string'
      ? error.message : '';
    const leaked = /:\/\//.test(message) || /postgres(?:ql)?:\/\//i.test(message);
    const safe = leaked
      ? (error && typeof error === 'object' && error.code) || 'grants-failed'
      : message || (error && typeof error === 'object' && error.code) || 'grants-failed';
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
