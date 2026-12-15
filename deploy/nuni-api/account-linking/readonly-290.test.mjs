import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  ASSIGNMENT_MIGRATION_CHECKSUM,
  ASSIGNMENT_MIGRATION_ID,
  IMAGE_SCHEMA_SQL,
  INITIAL_SCHEMA_MIGRATION_ID,
  MIGRATION_CHECKSUM,
  MIGRATION_ID,
  SCHOOLS_MIGRATION_CHECKSUM,
  SCHOOLS_MIGRATION_ID,
  TRONCLASS_PERMISSION_CHECKSUM,
  TRONCLASS_PERMISSION_ID,
  compareMigrations,
  imageBaselineChecksum,
  imageMigrations,
  main,
  reportMigrations,
  schemaMigrationChecksum,
} from './readonly-290.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const OLD_ID = '287_platform_assistant_assignment_permission';
const OLD_CHECKSUM = 'a'.repeat(64);
const PERMISSION_ID = '289_platform_assistant_tronclass_permission';

function sha256(text) {
  return createHash('sha256').update(text).digest('hex');
}

const BASELINE_SQL = 'CREATE TABLE public.schema_migrations (id text PRIMARY KEY);\n';
const BASELINE_CHECKSUM = schemaMigrationChecksum(BASELINE_SQL);

function compare(image, rows, baselineChecksum = BASELINE_CHECKSUM) {
  return compareMigrations(image, rows, { baselineChecksum });
}

function baselineRow(checksum = BASELINE_CHECKSUM) {
  return { id: INITIAL_SCHEMA_MIGRATION_ID, checksum };
}

test('290 id and checksum are pinned to the packaged file', () => {
  assert.equal(SCHOOLS_MIGRATION_ID, '290_platform_tronclass_login_schools');
  assert.equal(
    SCHOOLS_MIGRATION_CHECKSUM,
    '0f920ad87d234a0f41f7b553a4306168a06c21d806e9013519a849de1ff8eadd',
  );
  assert.equal(
    sha256(readFileSync(join(HERE, `${SCHOOLS_MIGRATION_ID}.sql`))),
    SCHOOLS_MIGRATION_CHECKSUM,
  );
  assert.equal(sha256(readFileSync(join(HERE, `${MIGRATION_ID}.sql`))), MIGRATION_CHECKSUM);
});

test('287 and 289 checksums are pinned to the packaged files', () => {
  const sqlDir = join(HERE, '..', 'assistant-permissions');
  assert.equal(ASSIGNMENT_MIGRATION_ID, '287_platform_assistant_assignment_permission');
  assert.equal(TRONCLASS_PERMISSION_ID, '289_platform_assistant_tronclass_permission');
  assert.equal(
    sha256(readFileSync(join(sqlDir, `${ASSIGNMENT_MIGRATION_ID}.sql`))),
    ASSIGNMENT_MIGRATION_CHECKSUM,
  );
  assert.equal(
    sha256(readFileSync(join(sqlDir, `${TRONCLASS_PERMISSION_ID}.sql`))),
    TRONCLASS_PERMISSION_CHECKSUM,
  );
});

test('287 and 289 report image and registered checksums against the pinned hashes', () => {
  const image = new Map([
    [ASSIGNMENT_MIGRATION_ID, ASSIGNMENT_MIGRATION_CHECKSUM],
    [TRONCLASS_PERMISSION_ID, TRONCLASS_PERMISSION_CHECKSUM],
    [MIGRATION_ID, MIGRATION_CHECKSUM],
    [SCHOOLS_MIGRATION_ID, SCHOOLS_MIGRATION_CHECKSUM],
  ]);
  const pending = compare(image, [
    baselineRow(),
    { id: MIGRATION_ID, checksum: MIGRATION_CHECKSUM },
    { id: SCHOOLS_MIGRATION_ID, checksum: SCHOOLS_MIGRATION_CHECKSUM },
  ]);
  assert.equal(pending.migration287.registered, false);
  assert.equal(pending.migration287.checksum, null);
  assert.equal(pending.migration287.imageChecksum, ASSIGNMENT_MIGRATION_CHECKSUM);
  assert.equal(pending.migration287.imageMatchesExpected, true);
  assert.equal(pending.migration289.imageChecksum, TRONCLASS_PERMISSION_CHECKSUM);
  assert.equal(pending.migration289.imageMatchesExpected, true);
  assert.deepEqual(pending.pending, [ASSIGNMENT_MIGRATION_ID, TRONCLASS_PERMISSION_ID]);

  const wrongPending = compare(new Map([
    [ASSIGNMENT_MIGRATION_ID, 'a'.repeat(64)],
    [TRONCLASS_PERMISSION_ID, TRONCLASS_PERMISSION_CHECKSUM],
    [MIGRATION_ID, MIGRATION_CHECKSUM],
    [SCHOOLS_MIGRATION_ID, SCHOOLS_MIGRATION_CHECKSUM],
  ]), [
    baselineRow(),
    { id: MIGRATION_ID, checksum: MIGRATION_CHECKSUM },
    { id: SCHOOLS_MIGRATION_ID, checksum: SCHOOLS_MIGRATION_CHECKSUM },
  ]);
  assert.equal(wrongPending.migration287.imageMatchesExpected, false);
  assert.equal(wrongPending.migration289.imageMatchesExpected, true);

  const bothWrong = compare(new Map([
    [ASSIGNMENT_MIGRATION_ID, 'a'.repeat(64)],
    [TRONCLASS_PERMISSION_ID, 'b'.repeat(64)],
    [MIGRATION_ID, MIGRATION_CHECKSUM],
    [SCHOOLS_MIGRATION_ID, SCHOOLS_MIGRATION_CHECKSUM],
  ]), [
    baselineRow(),
    { id: ASSIGNMENT_MIGRATION_ID, checksum: 'a'.repeat(64) },
    { id: TRONCLASS_PERMISSION_ID, checksum: 'b'.repeat(64) },
    { id: MIGRATION_ID, checksum: MIGRATION_CHECKSUM },
    { id: SCHOOLS_MIGRATION_ID, checksum: SCHOOLS_MIGRATION_CHECKSUM },
  ]);
  assert.deepEqual(bothWrong.checksumDrift, []);
  assert.equal(bothWrong.migration287.registered, true);
  assert.equal(bothWrong.migration287.matchesExpected, false);
  assert.equal(bothWrong.migration287.imageMatchesExpected, false);
  assert.equal(bothWrong.migration289.matchesExpected, false);
});

test('imageMigrations hashes forward migrations and skips rollback and review-only SQL', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nuni-290-image-'));
  try {
    writeFileSync(join(dir, `${OLD_ID}.sql`), 'select 1;\n');
    writeFileSync(join(dir, `${SCHOOLS_MIGRATION_ID}.sql`), 'select 2;\n');
    writeFileSync(join(dir, `${SCHOOLS_MIGRATION_ID}.rollback.sql`), 'select 3;\n');
    writeFileSync(join(dir, '288_runtime_grants.review-only.sql'), 'select 4;\n');
    writeFileSync(join(dir, 'README.md'), 'not a migration\n');
    const files = imageMigrations({ dir });
    assert.deepEqual([...files.keys()].sort(), [OLD_ID, SCHOOLS_MIGRATION_ID]);
    assert.equal(files.get(OLD_ID), sha256('select 1;\n'));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('imageMigrations refuses an empty directory', () => {
  assert.throws(
    () => imageMigrations({ dir: '/nowhere', readdir: () => ['notes.txt'] }),
    /image-migrations-empty/,
  );
});

function candidateImage(extra = {}) {
  return new Map(Object.entries({
    [OLD_ID]: OLD_CHECKSUM,
    [MIGRATION_ID]: MIGRATION_CHECKSUM,
    [SCHOOLS_MIGRATION_ID]: SCHOOLS_MIGRATION_CHECKSUM,
    ...extra,
  }));
}

test('ready shape: 288 registered, only 290 pending, matching 001_initial baseline', () => {
  const report = compare(candidateImage(), [
    baselineRow(),
    { id: OLD_ID, checksum: OLD_CHECKSUM },
    { id: MIGRATION_ID, checksum: MIGRATION_CHECKSUM },
  ]);
  assert.equal(report.migration288.registered, true);
  assert.equal(report.migration288.matchesExpected, true);
  assert.equal(report.migration288.imageMatchesExpected, true);
  assert.equal(report.migration290.registered, false);
  assert.equal(report.migration290.checksum, null);
  assert.equal(report.migration290.imageMatchesExpected, true);
  assert.equal(report.baseline.registered, true);
  assert.equal(report.baseline.checksum, BASELINE_CHECKSUM);
  assert.equal(report.baseline.expectedChecksum, BASELINE_CHECKSUM);
  assert.equal(report.baseline.matchesExpected, true);
  assert.deepEqual(report.pending, [SCHOOLS_MIGRATION_ID]);
  assert.deepEqual(report.unexpected, []);
  assert.deepEqual(report.checksumDrift, []);
  assert.equal(report.includes286, false);
  assert.equal(report.imageCount, 3);
  assert.equal(report.registeredCount, 3);
});

test('includes286 when 286 is registered or present in the image, not only pending', () => {
  const pending = compare(
    candidateImage({ '286_forbidden': 'd'.repeat(64) }),
    [baselineRow(), { id: OLD_ID, checksum: OLD_CHECKSUM }, { id: MIGRATION_ID, checksum: MIGRATION_CHECKSUM }],
  );
  assert.equal(pending.includes286, true);
  assert.equal(pending.pending.includes('286_forbidden'), true);
  const registered = compare(candidateImage(), [
    baselineRow(),
    { id: OLD_ID, checksum: OLD_CHECKSUM },
    { id: MIGRATION_ID, checksum: MIGRATION_CHECKSUM },
    { id: '286_applied', checksum: 'e'.repeat(64) },
  ]);
  assert.equal(registered.includes286, true);
  assert.equal(registered.pending.includes('286_applied'), false);
  const both = compare(
    candidateImage({ '286_shipped': 'f'.repeat(64) }),
    [
      baselineRow(),
      { id: OLD_ID, checksum: OLD_CHECKSUM },
      { id: MIGRATION_ID, checksum: MIGRATION_CHECKSUM },
      { id: '286_shipped', checksum: 'f'.repeat(64) },
    ],
  );
  assert.equal(both.includes286, true);
  assert.equal(both.pending.includes('286_shipped'), false);
  assert.equal(both.unexpected.includes('286_shipped'), false);
});

test('reports 289 as another pending migration and 288 as unregistered', () => {
  const report = compare(candidateImage({ [PERMISSION_ID]: 'b'.repeat(64) }), [
    baselineRow(),
    { id: OLD_ID, checksum: OLD_CHECKSUM },
  ]);
  assert.equal(report.migration288.registered, false);
  assert.deepEqual(report.pending, [MIGRATION_ID, PERMISSION_ID, SCHOOLS_MIGRATION_ID]);
});

test('reports records missing from the image and checksum drift', () => {
  const report = compare(candidateImage(), [
    baselineRow(),
    { id: OLD_ID, checksum: 'c'.repeat(64) },
    { id: MIGRATION_ID, checksum: MIGRATION_CHECKSUM },
    { id: PERMISSION_ID, checksum: 'b'.repeat(64) },
  ]);
  assert.deepEqual(report.unexpected, [PERMISSION_ID]);
  assert.deepEqual(report.checksumDrift, [OLD_ID]);
});

test('001_initial matching the image schema.sql checksum is not unexpected or pending', () => {
  assert.equal(INITIAL_SCHEMA_MIGRATION_ID, '001_initial');
  assert.equal(IMAGE_SCHEMA_SQL, '/app/apps/api/dist/schema.sql');
  const report = compare(candidateImage(), [
    baselineRow(),
    { id: OLD_ID, checksum: OLD_CHECKSUM },
    { id: MIGRATION_ID, checksum: MIGRATION_CHECKSUM },
  ]);
  assert.deepEqual(report.unexpected, []);
  assert.deepEqual(report.pending, [SCHOOLS_MIGRATION_ID]);
  assert.deepEqual(report.checksumDrift, []);
  assert.equal(report.baseline.matchesExpected, true);
  assert.equal(report.registeredCount, 3);
});

test('another unknown record is still unexpected next to 001_initial', () => {
  const report = compare(candidateImage(), [
    baselineRow(),
    { id: OLD_ID, checksum: OLD_CHECKSUM },
    { id: MIGRATION_ID, checksum: MIGRATION_CHECKSUM },
    { id: PERMISSION_ID, checksum: 'b'.repeat(64) },
    { id: '001_not_the_baseline', checksum: 'e'.repeat(64) },
  ]);
  assert.deepEqual(report.unexpected, ['001_not_the_baseline', PERMISSION_ID]);
  assert.deepEqual(report.checksumDrift, []);
  assert.equal(report.baseline.matchesExpected, true);
});

test('wrong 001_initial checksum is drift, not pending and not unexpected', () => {
  const report = compare(candidateImage(), [
    baselineRow('d'.repeat(64)),
    { id: OLD_ID, checksum: OLD_CHECKSUM },
    { id: MIGRATION_ID, checksum: MIGRATION_CHECKSUM },
  ]);
  assert.deepEqual(report.unexpected, []);
  assert.deepEqual(report.pending, [SCHOOLS_MIGRATION_ID]);
  assert.deepEqual(report.checksumDrift, [INITIAL_SCHEMA_MIGRATION_ID]);
  assert.equal(report.baseline.registered, true);
  assert.equal(report.baseline.checksum, 'd'.repeat(64));
  assert.equal(report.baseline.expectedChecksum, BASELINE_CHECKSUM);
  assert.equal(report.baseline.matchesExpected, false);
});

test('null 001_initial checksum is drift', () => {
  const report = compare(candidateImage(), [
    { id: INITIAL_SCHEMA_MIGRATION_ID, checksum: null },
    { id: OLD_ID, checksum: OLD_CHECKSUM },
    { id: MIGRATION_ID, checksum: MIGRATION_CHECKSUM },
  ]);
  assert.deepEqual(report.checksumDrift, [INITIAL_SCHEMA_MIGRATION_ID]);
  assert.deepEqual(report.unexpected, []);
  assert.deepEqual(report.pending, [SCHOOLS_MIGRATION_ID]);
  assert.equal(report.baseline.matchesExpected, false);
});

test('missing 001_initial is reported and is not treated as a pending runtime migration', () => {
  const report = compare(candidateImage(), [
    { id: OLD_ID, checksum: OLD_CHECKSUM },
    { id: MIGRATION_ID, checksum: MIGRATION_CHECKSUM },
  ]);
  assert.equal(report.baseline.registered, false);
  assert.equal(report.baseline.checksum, null);
  assert.equal(report.baseline.expectedChecksum, BASELINE_CHECKSUM);
  assert.equal(report.baseline.matchesExpected, false);
  assert.deepEqual(report.unexpected, []);
  assert.deepEqual(report.pending, [SCHOOLS_MIGRATION_ID]);
  assert.deepEqual(report.checksumDrift, []);
});

test('compareMigrations refuses to run without a 64-hex baseline checksum', () => {
  assert.throws(
    () => compareMigrations(candidateImage(), [baselineRow()]),
    /image-schema-sql-checksum-invalid/,
  );
  assert.throws(
    () => compareMigrations(candidateImage(), [baselineRow()], { baselineChecksum: 'not-a-hash' }),
    /image-schema-sql-checksum-invalid/,
  );
});

test('imageBaselineChecksum hashes schema.sql as utf8 like API schemaMigrationChecksum', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nuni-290-schema-'));
  try {
    const path = join(dir, 'schema.sql');
    writeFileSync(path, BASELINE_SQL, 'utf8');
    assert.equal(imageBaselineChecksum({ path }), BASELINE_CHECKSUM);
    assert.equal(schemaMigrationChecksum(BASELINE_SQL), sha256(BASELINE_SQL));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('imageBaselineChecksum fails closed when schema.sql is missing or empty', () => {
  assert.throws(
    () => imageBaselineChecksum({ path: join(tmpdir(), 'no-such-schema.sql') }),
    /image-schema-sql-missing/,
  );
  const dir = mkdtempSync(join(tmpdir(), 'nuni-290-empty-schema-'));
  try {
    const path = join(dir, 'schema.sql');
    writeFileSync(path, '');
    assert.throws(() => imageBaselineChecksum({ path }), /image-schema-sql-empty/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('reports a registered 290 and whether its checksum matches', () => {
  const report = compare(candidateImage(), [
    baselineRow(),
    { id: MIGRATION_ID, checksum: MIGRATION_CHECKSUM },
    { id: SCHOOLS_MIGRATION_ID, checksum: SCHOOLS_MIGRATION_CHECKSUM },
  ]);
  assert.equal(report.migration290.registered, true);
  assert.equal(report.migration290.matchesExpected, true);
  assert.deepEqual(report.pending, [OLD_ID]);
});

function fakeClient(rows, options = {}) {
  let transaction = null;
  const statements = [];
  return {
    statements,
    get transactionState() { return transaction; },
    async query(sql) {
      const text = String(sql).trim();
      statements.push(text);
      if (text === 'BEGIN READ ONLY') { transaction = 'open'; return { rows: [] }; }
      if (text === 'COMMIT') { transaction = 'committed'; return { rows: [] }; }
      if (text === 'ROLLBACK') { transaction = 'rolled-back'; return { rows: [] }; }
      if (text.startsWith('SELECT current_user')) return { rows: [{ role: options.role ?? 'neondb_owner' }] };
      if (text.includes('nuni-287289-pg-class-owner')) {
        return {
          rows: options.objectOwners ?? [
            {
              schema: 'public',
              name: 'platform_assistant_permissions',
              kind: 'table',
              owner: options.tableOwner ?? 'nuni_migrator',
            },
            {
              schema: 'public',
              name: 'schema_migrations',
              kind: 'table',
              owner: options.manifestOwner ?? 'nuni_migrator',
            },
          ],
        };
      }
      if (text.includes('nuni-287289-role-settable')) {
        const settable = options.settable ?? true;
        return {
          rows: [{
            session_user: options.role ?? 'neondb_owner',
            current_user: options.role ?? 'neondb_owner',
            can_set_role: settable,
            is_member: settable,
            auth_member: settable,
          }],
        };
      }
      if (text.includes('nuni-287289-manifest-privilege')) {
        return { rows: [{ can_insert: options.manifestInsertHeld ?? true }] };
      }
      if (text.includes('FROM public.schema_migrations')) {
        if (options.failRead) throw new Error('relation missing');
        return { rows };
      }
      throw new Error(`unexpected-sql:${text.slice(0, 80)}`);
    },
  };
}

async function captureLogs(fn) {
  const lines = [];
  const originalLog = console.log;
  console.log = (...args) => { lines.push(args.map(String).join(' ')); };
  try {
    const value = await fn();
    return { value, lines };
  } finally {
    console.log = originalLog;
  }
}

test('reportMigrations runs inside BEGIN READ ONLY and only reads', async () => {
  const client = fakeClient([{ id: MIGRATION_ID, checksum: MIGRATION_CHECKSUM }]);
  const { value, lines } = await captureLogs(() => reportMigrations({
    query: client.query.bind(client),
    image: candidateImage(),
    baselineChecksum: BASELINE_CHECKSUM,
  }));
  assert.equal(value.role, 'neondb_owner');
  assert.equal(client.transactionState, 'committed');
  assert.equal(client.statements[0], 'BEGIN READ ONLY');
  assert.equal(value.objectOwnerSettable, true);
  assert.equal(value.objectOwnerMember, true);
  assert.equal(value.objectOwnerRole, 'nuni_migrator');
  assert.deepEqual(value.objectOwners.map(row => row.name).sort(), [
    'platform_assistant_permissions',
    'schema_migrations',
  ]);
  for (const statement of client.statements) {
    assert.doesNotMatch(statement, /\b(INSERT|UPDATE|DELETE|ALTER|CREATE|DROP|GRANT)\b/i);
    assert.doesNotMatch(statement, /\bSET\s+LOCAL\s+ROLE\b/i);
  }
  const events = lines.map(line => JSON.parse(line).event);
  assert.deepEqual(events, ['migration.290.readonly', 'migration.290.readonly_completed']);
  const completed = lines.map(line => JSON.parse(line))
    .find(event => event.event === 'migration.290.readonly_completed');
  assert.equal(completed.objectOwnerSettable, true);
  assert.equal(completed.objectOwnerMember, true);
  assert.equal(completed.objectOwnerGate, null);
});

test('reportMigrations records when the object owner is not settable or is the wrong role', async () => {
  const closed = fakeClient([{ id: MIGRATION_ID, checksum: MIGRATION_CHECKSUM }], {
    settable: false,
  });
  const closedReport = await captureLogs(() => reportMigrations({
    query: closed.query.bind(closed),
    image: candidateImage(),
    baselineChecksum: BASELINE_CHECKSUM,
  }));
  assert.equal(closedReport.value.objectOwnerSettable, false);
  assert.equal(closedReport.value.objectOwnerMember, false);
  assert.equal(closedReport.value.objectOwnerGate, 'owner-role-not-settable');

  const other = fakeClient([{ id: MIGRATION_ID, checksum: MIGRATION_CHECKSUM }], {
    tableOwner: 'cloud_admin',
  });
  const otherReport = await captureLogs(() => reportMigrations({
    query: other.query.bind(other),
    image: candidateImage(),
    baselineChecksum: BASELINE_CHECKSUM,
  }));
  assert.equal(otherReport.value.objectOwnerRole, 'cloud_admin');
  assert.equal(otherReport.value.objectOwnerGate, 'object-owner-mismatch');
});

test('reportMigrations rolls back when the read fails', async () => {
  const client = fakeClient([], { failRead: true });
  await assert.rejects(
    () => captureLogs(() => reportMigrations({
      query: client.query.bind(client),
      image: candidateImage(),
      baselineChecksum: BASELINE_CHECKSUM,
    })),
    /relation missing/,
  );
  assert.equal(client.transactionState, 'rolled-back');
});

test('main never prints the connection string and does not fall back to DATABASE_URL', async () => {
  const url = 'postgresql://neondb_owner:placeholder@db.example.internal/nuni_database';
  const { value: code, lines } = await captureLogs(() => main(
    [],
    { MIGRATION_DATABASE_URL: url, DATABASE_URL: url },
    {
      loadPg() { throw new Error(`connect failed ${url}`); },
      listImage: () => candidateImage(),
      listBaseline: () => BASELINE_CHECKSUM,
      connect: async () => { throw new Error(`connect failed ${url}`); },
    },
  ));
  assert.equal(code, 1);
  const joined = lines.join('\n');
  assert.equal(joined.includes('placeholder'), false);
  assert.equal(joined.includes('postgresql://'), false);
  assert.equal(joined.includes('db.example.internal'), false);
  assert.match(joined, /"event":"migration.290.readonly_failed"/);

  const missing = await captureLogs(() => main([], { DATABASE_URL: url }));
  assert.equal(missing.value, 1);
  assert.match(missing.lines.join('\n'), /migrator-not-configured/);
});

test('main fails closed when the image has no migrations directory', async () => {
  const url = 'postgresql://neondb_owner:placeholder@db.example.internal/nuni_database';
  let connected = false;
  const { value: code, lines } = await captureLogs(() => main(
    [],
    { MIGRATION_DATABASE_URL: url },
    {
      loadPg() { return { Client: class {} }; },
      listImage: () => {
        const error = new Error('ENOENT: no such file or directory');
        error.code = 'ENOENT';
        throw error;
      },
      listBaseline: () => BASELINE_CHECKSUM,
      connect: async () => { connected = true; throw new Error('should not connect'); },
    },
  ));
  assert.equal(code, 1);
  assert.equal(connected, false);
  assert.match(lines.join('\n'), /image-migrations-missing/);
});

test('main reports through a read-only client and closes it', async () => {
  const url = 'postgresql://neondb_owner:placeholder@db.example.internal/nuni_database';
  const client = fakeClient([{ id: MIGRATION_ID, checksum: MIGRATION_CHECKSUM }]);
  let ended = false;
  client.end = async () => { ended = true; };
  const { value: code, lines } = await captureLogs(() => main(
    [],
    { MIGRATION_DATABASE_URL: url },
    {
      loadPg() { return { Client: class {} }; },
      listImage: () => candidateImage(),
      listBaseline: () => BASELINE_CHECKSUM,
      connect: async () => client,
    },
  ));
  assert.equal(code, 0);
  assert.equal(ended, true);
  const completed = lines.map(line => JSON.parse(line))
    .find(event => event.event === 'migration.290.readonly_completed');
  assert.deepEqual(completed.pending, [OLD_ID, SCHOOLS_MIGRATION_ID]);
  assert.equal(lines.join('\n').includes('placeholder'), false);
});

test('main refuses extra arguments', async () => {
  const { value: code, lines } = await captureLogs(() => main(['--write'], {}));
  assert.equal(code, 1);
  assert.match(lines.join('\n'), /unexpected-argument/);
});

test('main fails closed when schema.sql is missing and does not connect', async () => {
  const url = 'postgresql://neondb_owner:placeholder@db.example.internal/nuni_database';
  let connected = false;
  const { value: code, lines } = await captureLogs(() => main(
    [],
    { MIGRATION_DATABASE_URL: url },
    {
      loadPg() { return { Client: class {} }; },
      listImage: () => candidateImage(),
      listBaseline: () => {
        const error = new Error('ENOENT: no such file or directory');
        error.code = 'ENOENT';
        throw error;
      },
      connect: async () => { connected = true; throw new Error('should not connect'); },
    },
  ));
  assert.equal(code, 1);
  assert.equal(connected, false);
  assert.match(lines.join('\n'), /image-schema-sql-missing/);
});
