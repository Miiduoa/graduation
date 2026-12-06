/**
 * One-off GRANT runner for 285_runtime_grants.review-only.sql.
 *
 * Not packaged into the API image. Production path is a Fly one-off machine
 * with this file injected via --file-local (same pattern as fly-migrate.mjs).
 * Do not use psql as the production apply path.
 *
 * Required login role:
 *   Section A — a role that can GRANT on the pre-existing objects named in
 *     the review-only file (typically the table/function owner).
 *   Section B — must be the owner of the 285 objects. Those objects are
 *     created by nuni_migrator, so section B must run as nuni_migrator
 *     (SET ROLE nuni_migrator if the session login is a different superuser).
 *
 * Usage (secrets stay in the environment; never printed):
 *   MIGRATION_DATABASE_URL=... node apply-285-grants.mjs \
 *     --section=A --confirm=apply-285-grants
 *   MIGRATION_DATABASE_URL=... node apply-285-grants.mjs \
 *     --section=B --confirm=apply-285-grants
 */
import { accessSync, constants, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const MIGRATION_ID = '285_platform_agent_awareness';
export const MIGRATION_CHECKSUM =
  '988fcbf63528f8c8f9edf00ab00fbf0c35d2055e74b8e80d7af070efe3e64566';
export const REQUIRED_CONFIRM = 'apply-285-grants';
export const SECTION_B_OWNER_ROLE = 'nuni_migrator';
export const SECTION_B_OBJECTS = Object.freeze({
  tables: Object.freeze([
    'platform_agent_awareness_scopes',
    'platform_agent_memories',
    'platform_agent_attention_outbox',
  ]),
  function: 'public.dispose_unavailable_account_agent_awareness()',
});

const HERE = dirname(fileURLToPath(import.meta.url));
const GRANT_LINE =
  /^GRANT\s+(.+?)\s+ON\s+(TABLE|FUNCTION)\s+(.+?)\s+TO\s+([A-Za-z_][A-Za-z0-9_]*)\s*;\s*$/;

export function parseArgs(argv) {
  const flags = { section: null, confirm: null, sqlPath: null };
  for (const argument of argv) {
    if (argument.startsWith('--section=')) flags.section = argument.slice('--section='.length);
    else if (argument.startsWith('--confirm=')) flags.confirm = argument.slice('--confirm='.length);
    else if (argument.startsWith('--sql-path=')) flags.sqlPath = argument.slice('--sql-path='.length);
    else throw new Error('unexpected-argument');
  }
  if (flags.section !== 'A' && flags.section !== 'B') throw new Error('section-required');
  if (flags.confirm !== REQUIRED_CONFIRM) throw new Error('confirm-required');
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
  if (sections.A.length === 0 || sections.B.length === 0) throw new Error('grant-sections-empty');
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
  const fn = await query(
    `SELECT p.proname AS name, pg_get_userbyid(p.proowner) AS owner
       FROM pg_proc p
       JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public' AND p.proname = 'dispose_unavailable_account_agent_awareness'`,
  );
  if (fn.rows.length !== 1) throw new Error('section-b-function-missing');
  const role = await currentRole(query);
  const owners = [...tables.rows, ...fn.rows].map(row => row.owner);
  if (owners.some(owner => owner !== role)) {
    throw new Error('section-b-owner-required');
  }
  return role;
}

export async function applySection({ query, section, sqlText }) {
  const statements = parseGrantSections(sqlText)[section];
  const checks = statements.flatMap(privilegeChecks);
  let begun = false;
  try {
    await query('BEGIN');
    begun = true;
    const role = section === 'B' ? await assertSectionBPreconditions(query) : await currentRole(query);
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
      requiredRole: section === 'B' ? SECTION_B_OWNER_ROLE : 'object-owner-or-grantor',
    });
    return { section, role, before, after };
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
    join(HERE, '285_runtime_grants.review-only.sql'),
    '/opt/release/285_runtime_grants.review-only.sql',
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
  connect: async (Client, url) => {
    const client = new Client({
      connectionString: url,
      connectionTimeoutMillis: 5000,
    });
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
  let sqlText;
  try {
    sqlText = io.readFile(resolveSqlPath(flags.sqlPath), 'utf8');
  } catch (error) {
    return fail(error instanceof Error ? error.message : 'grants-sql-missing');
  }
  let client;
  try {
    const { Client } = io.loadPg();
    client = await io.connect(Client, url);
    const query = (sql, params) => client.query(sql, params);
    await applySection({ query, section: flags.section, sqlText });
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
