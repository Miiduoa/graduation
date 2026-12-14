/**
 * Read-only report before and after migration 290 (TronClass login schools).
 *
 * Runs on a Fly one-off machine started from the CANDIDATE image, because it
 * compares the migration files that image would apply
 * (/app/apps/api/dist/migrations/*.sql) with every row of
 * public.schema_migrations. BEGIN READ ONLY; never writes.
 *
 * Reports facts only. run_oneoff_288.py --mode=migrate290 decides from them:
 *   - 288 registered with checksum ee03d488…
 *   - 290 not registered, and the image's 290 file hashes to 0f920ad8…
 *   - the only pending migration in the image is 290 (no 289 or any other)
 *   - no registered migration is missing from the image except the API's
 *     known schema.sql baseline id 001_initial (initialSchemaMigrationId),
 *     and no registered checksum differs from the image file (the API
 *     refuses to boot otherwise)
 *
 * Never prints secrets or connection strings, and prints no row besides
 * migration ids and checksums.
 *
 *   MIGRATION_DATABASE_URL=... node readonly-290.mjs
 */
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  MIGRATION_CHECKSUM,
  MIGRATION_ID,
  loadPg,
} from './apply-288-grants.mjs';
import { postgresTlsClientOptions } from './inject-owner-url.mjs';

export { MIGRATION_CHECKSUM, MIGRATION_ID };
export const SCHOOLS_MIGRATION_ID = '290_platform_tronclass_login_schools';
export const SCHOOLS_MIGRATION_CHECKSUM =
  '0f920ad87d234a0f41f7b553a4306168a06c21d806e9013519a849de1ff8eadd';
export const IMAGE_MIGRATIONS_DIR = '/app/apps/api/dist/migrations';
// Only forward migration files count. Rollback and review-only SQL carry a
// second dot (`290_….rollback.sql`) and never match.
export const MIGRATION_FILE_RE = /^(\d{3,}_[A-Za-z0-9_]+)\.sql$/;
// apps/api database.ts initialSchemaMigrationId. Boot verify expects this
// record from schema.sql; listRuntimeMigrationIds forbids 001_*.sql under
// migrations/, so it is never a file in dist/migrations.
export const INITIAL_SCHEMA_MIGRATION_ID = '001_initial';

function redact(value) {
  return String(value)
    .replace(/[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s'"]+/g, '[redacted]')
    .replace(/postgres(?:ql)?:\/\/[^\s'"]+/gi, '[redacted]');
}

function logEvent(event, fields = {}) {
  console.log(JSON.stringify({ event, ...fields }));
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function imageMigrations({
  dir = IMAGE_MIGRATIONS_DIR,
  readdir = readdirSync,
  readFile = readFileSync,
} = {}) {
  const files = new Map();
  for (const name of readdir(dir)) {
    const match = MIGRATION_FILE_RE.exec(String(name));
    if (!match) continue;
    files.set(match[1], sha256(readFile(join(dir, String(name)))));
  }
  if (files.size === 0) throw new Error('image-migrations-empty');
  return files;
}

async function currentRole(query) {
  const result = await query('SELECT current_user AS role');
  const role = result.rows[0]?.role;
  if (typeof role !== 'string' || role.length === 0) throw new Error('current-role-unavailable');
  return role;
}

function byId(left, right) {
  return left < right ? -1 : left > right ? 1 : 0;
}

export function compareMigrations(image, rows) {
  const registered = new Map();
  for (const row of rows) {
    if (typeof row?.id !== 'string') throw new Error('migration-row-invalid');
    registered.set(row.id, typeof row.checksum === 'string' ? row.checksum : null);
  }
  const pending = [...image.keys()].filter(id => !registered.has(id)).sort(byId);
  const unexpected = [...registered.keys()]
    .filter(id => !image.has(id) && id !== INITIAL_SCHEMA_MIGRATION_ID)
    .sort(byId);
  const checksumDrift = [...registered.entries()]
    .filter(([id, checksum]) => image.has(id) && image.get(id) !== checksum)
    .map(([id]) => id)
    .sort(byId);
  const entry = (id, expected) => {
    const isRegistered = registered.has(id);
    const checksum = isRegistered ? registered.get(id) : null;
    const imageChecksum = image.has(id) ? image.get(id) : null;
    return {
      registered: isRegistered,
      checksum,
      matchesExpected: checksum === expected,
      imageChecksum,
      imageMatchesExpected: imageChecksum === expected,
    };
  };
  return {
    migration288: entry(MIGRATION_ID, MIGRATION_CHECKSUM),
    migration290: entry(SCHOOLS_MIGRATION_ID, SCHOOLS_MIGRATION_CHECKSUM),
    pending,
    unexpected,
    checksumDrift,
    imageCount: image.size,
    registeredCount: registered.size,
  };
}

export async function reportMigrations({ query, image }) {
  let begun = false;
  try {
    await query('BEGIN READ ONLY');
    begun = true;
    const role = await currentRole(query);
    const recorded = await query('SELECT id, checksum FROM public.schema_migrations ORDER BY id');
    const report = { role, ...compareMigrations(image, recorded.rows) };
    logEvent('migration.290.readonly', {
      ...report,
      expectedChecksum288: MIGRATION_CHECKSUM,
      expectedChecksum290: SCHOOLS_MIGRATION_CHECKSUM,
    });
    await query('COMMIT');
    begun = false;
    logEvent('migration.290.readonly_completed', report);
    return report;
  } catch (error) {
    if (begun) {
      try { await query('ROLLBACK'); } catch { /* keep original error */ }
    }
    throw error;
  }
}

function fail(code) {
  logEvent('migration.290.readonly_failed', { code: redact(String(code)) });
  return 1;
}

export async function main(argv = process.argv.slice(2), env = process.env, io = {
  loadPg,
  listImage: () => imageMigrations(),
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
  let image;
  try {
    image = io.listImage();
  } catch (error) {
    const code = error && typeof error === 'object' && typeof error.code === 'string'
      ? error.code : (error instanceof Error ? error.message : '');
    return fail(code === 'ENOENT' ? 'image-migrations-missing' : code || 'image-migrations-unreadable');
  }
  let client;
  try {
    const { Client } = io.loadPg();
    client = await io.connect(Client, clientOptions.connectionString, clientOptions);
    await reportMigrations({ query: (sql, params) => client.query(sql, params), image });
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
