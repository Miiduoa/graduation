import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  ALTER_TABLES,
  ASSIGNMENT_MIGRATION_CHECKSUM,
  ASSIGNMENT_MIGRATION_ID,
  EXPECTED_LOGIN_ROLE,
  EXPECTED_OBJECT_OWNER,
  GRANT_MIGRATOR_SQL,
  MANIFEST_TABLE,
  MIGRATOR_MEMBERSHIP_SQL,
  OBJECT_OWNER_SQL,
  PINNED_MIGRATIONS_SQL,
  RESET_ROLE_SQL,
  ROLE_SETTABLE_SQL,
  SET_LOCAL_ROLE_SQL,
  TARGET_RELNAMES,
  TRONCLASS_PERMISSION_CHECKSUM,
  TRONCLASS_PERMISSION_ID,
  applySetLocalObjectOwner,
  ensureNuniMigratorGrant,
  inspectObjectOwners,
  interceptClientQuery,
  objectOwnerGate,
  probeNuniMigratorMembership,
  verifyPinned287289,
} from './object-owner-287289.mjs';

function ownerRow(name, owner, kind = 'table') {
  return { schema: 'public', name, kind, owner };
}

function defaultObjects(owner = EXPECTED_OBJECT_OWNER) {
  return [
    ownerRow('platform_assistant_permissions', owner),
    ownerRow(MANIFEST_TABLE, owner),
  ];
}

const HERE = dirname(fileURLToPath(import.meta.url));
const SQL_287 = join(
  HERE, '..', 'assistant-permissions', `${ASSIGNMENT_MIGRATION_ID}.sql`,
);
const SQL_289 = join(
  HERE, '..', 'assistant-permissions', `${TRONCLASS_PERMISSION_ID}.sql`,
);

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex');
}

function pinnedFiles(overrides = {}) {
  const files = {
    [`${ASSIGNMENT_MIGRATION_ID}.sql`]: Buffer.from('alter-287'),
    [`${TRONCLASS_PERMISSION_ID}.sql`]: Buffer.from('alter-289'),
    ...overrides,
  };
  return {
    files,
    readFile(path) {
      const name = String(path).split('/').pop();
      if (!Object.hasOwn(files, name)) {
        const error = new Error('ENOENT');
        error.code = 'ENOENT';
        throw error;
      }
      return files[name];
    },
    readdir() {
      return Object.keys(files);
    },
  };
}

function matchingFiles() {
  return pinnedFiles({
    [`${ASSIGNMENT_MIGRATION_ID}.sql`]: readFileSync(SQL_287),
    [`${TRONCLASS_PERMISSION_ID}.sql`]: readFileSync(SQL_289),
  });
}

const RUNNER_SETUP_SQL = Object.freeze([
  'SET TRANSACTION ISOLATION LEVEL READ COMMITTED',
  "SELECT set_config('search_path', 'public', true)",
  'SELECT pg_advisory_xact_lock($1)',
  'CREATE TABLE IF NOT EXISTS schema_migrations (id text PRIMARY KEY, checksum text NOT NULL)',
  'SELECT checksum FROM schema_migrations WHERE id = $1',
]);

const FIRST_BEGIN_VERIFIER_SQL = Object.freeze([
  "SET LOCAL lock_timeout = '5s'",
  "SET LOCAL statement_timeout = '60s'",
  "SET LOCAL idle_in_transaction_session_timeout = '90s'",
  "SELECT name, setting, unit FROM pg_settings WHERE name IN ('lock_timeout', 'statement_timeout', 'idle_in_transaction_session_timeout') ORDER BY name",
]);

const ALTER_287 = 'ALTER TABLE public.platform_assistant_permissions ADD COLUMN assignment boolean';
const ALTER_289 = 'ALTER TABLE public.platform_assistant_permissions ADD COLUMN tronclass boolean';
const INSERT_287 = 'INSERT INTO schema_migrations (id, checksum) VALUES ($1, $2)';
const SET_TX_SQL = 'SET TRANSACTION ISOLATION LEVEL READ COMMITTED';

async function replayRunnerBeforeDdl(client) {
  await client.query('BEGIN');
  for (const sql of FIRST_BEGIN_VERIFIER_SQL) await client.query(sql);
  for (const sql of RUNNER_SETUP_SQL) await client.query(sql);
}

function withPgSetTransactionGuard(innerQuery) {
  let open = false;
  let sawDataQuery = false;
  return async function guarded(sql, params) {
    const text = String(sql);
    const ended = text.trim().replace(/;+\s*$/u, '').trim().toUpperCase();
    if (ended === 'BEGIN') {
      open = true;
      sawDataQuery = false;
      return innerQuery.call(this, sql, params);
    }
    if (open && /^(SELECT|INSERT|ALTER|CREATE|GRANT|RESET)\b/i.test(text.trim())) {
      sawDataQuery = true;
    }
    if (open && /SET TRANSACTION ISOLATION LEVEL/i.test(text) && sawDataQuery) {
      throw new Error('SET TRANSACTION ISOLATION LEVEL must be called before any query');
    }
    if (ended === 'COMMIT' || ended === 'ROLLBACK' || ended === 'ABORT') {
      open = false;
    }
    return innerQuery.call(this, sql, params);
  };
}

function fakeQuery({
  owner = EXPECTED_OBJECT_OWNER,
  settable = true,
  member = true,
  authMember = true,
  grantMember,
  manifestInsertHeld = true,
  objects,
  failSetRole = false,
  currentUserAfter,
  registered = [],
} = {}) {
  const calls = [];
  const current = { user: 'neondb_owner' };
  const membership = { member: grantMember ?? member };
  const tx = { memberAtBegin: membership.member };
  const query = async (sql, params) => {
    const text = String(sql);
    calls.push({ text, params });
    const ended = text.trim().replace(/;+\s*$/u, '').trim().toUpperCase();
    if (ended === 'BEGIN') {
      tx.memberAtBegin = membership.member;
      return { rows: [] };
    }
    if (ended === 'ROLLBACK' || ended === 'ABORT') {
      membership.member = tx.memberAtBegin;
      current.user = 'neondb_owner';
      return { rows: [] };
    }
    if (text.includes('nuni-287289-pg-class-owner')) {
      return { rows: objects ?? defaultObjects(owner) };
    }
    if (text.includes('nuni-287289-role-settable')) {
      const nowMember = membership.member;
      return {
        rows: [{
          session_user: 'neondb_owner',
          current_user: current.user,
          can_set_role: nowMember && settable,
          is_member: nowMember,
          auth_member: nowMember && authMember,
        }],
      };
    }
    if (text.includes('nuni-287289-migrator-membership')) {
      return { rows: [{ is_member: membership.member }] };
    }
    if (text.includes('nuni-287289-manifest-privilege')) {
      return { rows: [{ can_insert: manifestInsertHeld }] };
    }
    if (text.includes('nuni-287289-pinned-migrations')) {
      return { rows: registered };
    }
    if (text === GRANT_MIGRATOR_SQL) {
      membership.member = true;
      return { rows: [] };
    }
    if (text === RESET_ROLE_SQL) {
      current.user = 'neondb_owner';
      return { rows: [] };
    }
    if (text === SET_LOCAL_ROLE_SQL) {
      if (failSetRole) throw new Error('permission denied to set role');
      current.user = EXPECTED_OBJECT_OWNER;
      return { rows: [] };
    }
    if (text.startsWith('SELECT current_user')) {
      return { rows: [{ role: currentUserAfter ?? current.user }] };
    }
    if (/\bALTER\s+TABLE\b/i.test(text) || /\bINSERT\s+INTO\b/i.test(text)) {
      return { rows: [] };
    }
    if (
      ended === 'COMMIT'
      || ended === 'ROLLBACK'
      || /SET TRANSACTION ISOLATION LEVEL/i.test(text)
      || /^SET LOCAL /i.test(text.trim())
      || /set_config/i.test(text)
      || /search_path/i.test(text)
      || /pg_advisory_xact_lock/i.test(text)
      || /CREATE TABLE IF NOT EXISTS/i.test(text)
      || /pg_settings/i.test(text)
      || /SELECT checksum/i.test(text)
    ) {
      return { rows: [] };
    }
    throw new Error(`unexpected-sql:${text.slice(0, 80)}`);
  };
  return { calls, query, membership };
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

test('287 and 289 only alter platform_assistant_permissions and insert schema_migrations', () => {
  assert.deepEqual([...ALTER_TABLES], ['platform_assistant_permissions']);
  assert.deepEqual([...TARGET_RELNAMES], [
    'platform_assistant_permissions',
    'schema_migrations',
  ]);
  assert.equal(EXPECTED_OBJECT_OWNER, 'nuni_migrator');
  assert.equal(EXPECTED_LOGIN_ROLE, 'neondb_owner');
  assert.equal(SET_LOCAL_ROLE_SQL, 'SET LOCAL ROLE nuni_migrator');
  assert.equal(RESET_ROLE_SQL, 'RESET ROLE');
  assert.equal(GRANT_MIGRATOR_SQL, 'GRANT nuni_migrator TO neondb_owner');
  assert.equal(GRANT_MIGRATOR_SQL.includes('PASSWORD'), false);
  assert.equal(GRANT_MIGRATOR_SQL.includes('ALTER ROLE'), false);
  assert.match(OBJECT_OWNER_SQL, /pg_class/);
  assert.match(OBJECT_OWNER_SQL, /pg_namespace/);
  assert.match(ROLE_SETTABLE_SQL, /pg_has_role/);
  assert.match(ROLE_SETTABLE_SQL, /pg_auth_members/);
  assert.match(MIGRATOR_MEMBERSHIP_SQL, /pg_has_role\('neondb_owner'::name, 'nuni_migrator'::name, 'MEMBER'\)/);
  assert.equal(OBJECT_OWNER_SQL.includes('GRANT'), false);
  assert.equal(OBJECT_OWNER_SQL.includes('ALTER'), false);
});

test('nuni_migrator owner that is settable opens the gate', async () => {
  const { query } = fakeQuery();
  const inspection = await inspectObjectOwners(query);
  assert.equal(inspection.gate, null);
  assert.equal(inspection.settable, true);
  assert.equal(inspection.objectOwnerRole, 'nuni_migrator');
  assert.equal(objectOwnerGate(inspection), null);
});

test('schema_migrations owned by neondb_owner still opens the gate after RESET ROLE', async () => {
  const { query } = fakeQuery({
    objects: [
      ownerRow('platform_assistant_permissions', EXPECTED_OBJECT_OWNER),
      ownerRow(MANIFEST_TABLE, EXPECTED_LOGIN_ROLE),
    ],
    manifestInsertHeld: false,
  });
  const inspection = await inspectObjectOwners(query);
  assert.equal(inspection.gate, null);
  assert.equal(inspection.manifestOwner, 'neondb_owner');
});

test('nuni_migrator owner that is not settable is owner-role-not-settable', async () => {
  const { query, calls } = fakeQuery({ settable: false, member: false, authMember: false });
  const inspection = await inspectObjectOwners(query);
  assert.equal(inspection.gate, 'owner-role-not-settable');
  assert.equal(inspection.settable, false);
  const { lines } = await captureLogs(() => assert.rejects(
    () => applySetLocalObjectOwner(query),
    /owner-role-not-settable/,
  ));
  assert.equal(calls.some((call) => call.text === SET_LOCAL_ROLE_SQL), false);
  assert.match(lines.join('\n'), /object_owner_refused/);
});

test('a different table owner is object-owner-mismatch and never SET ROLE', async () => {
  const { query, calls } = fakeQuery({ owner: 'some_other_role' });
  const inspection = await inspectObjectOwners(query);
  assert.equal(inspection.gate, 'object-owner-mismatch');
  assert.equal(inspection.objectOwnerRole, 'some_other_role');
  await captureLogs(() => assert.rejects(
    () => applySetLocalObjectOwner(query),
    /object-owner-mismatch/,
  ));
  assert.equal(calls.some((call) => call.text === SET_LOCAL_ROLE_SQL), false);
});

test('applySetLocalObjectOwner issues SET LOCAL ROLE when the gate is open', async () => {
  const { query, calls } = fakeQuery();
  const { value, lines } = await captureLogs(() => applySetLocalObjectOwner(query));
  assert.equal(value.gate, null);
  assert.equal(calls.some((call) => call.text === SET_LOCAL_ROLE_SQL), true);
  const events = lines.map((line) => JSON.parse(line).event);
  assert.deepEqual(events, ['migration.287289.object_owner_role']);
  assert.equal(lines.join('\n').includes('postgresql://'), false);
});

test('probe and readonly membership checks never GRANT', async () => {
  const { query, calls } = fakeQuery({ grantMember: false, member: false });
  const { value, lines } = await captureLogs(() => probeNuniMigratorMembership(query));
  assert.deepEqual(value, { member: false, granted: false });
  assert.equal(calls.some((call) => call.text === GRANT_MIGRATOR_SQL), false);
  assert.equal(calls.some((call) => call.text.includes('nuni-287289-migrator-membership')), true);
  assert.match(lines.join('\n'), /migrator_grant_probe/);
  assert.equal(lines.join('\n').includes('GRANT nuni_migrator'), false);
  assert.equal(lines.join('\n').includes('postgresql://'), false);

  const inspect = fakeQuery({ member: false, settable: false, authMember: false });
  await inspectObjectOwners(inspect.query);
  assert.equal(inspect.calls.some((call) => call.text === GRANT_MIGRATOR_SQL), false);
});

test('GRANT is skipped when neondb_owner is already a member', async () => {
  const { query, calls } = fakeQuery({ grantMember: true });
  const { value, lines } = await captureLogs(
    () => ensureNuniMigratorGrant(query, { apply: true }),
  );
  assert.deepEqual(value, { member: true, granted: false });
  assert.equal(calls.some((call) => call.text === GRANT_MIGRATOR_SQL), false);
  assert.match(lines.join('\n'), /migrator_grant/);
});

test('GRANT nuni_migrator TO neondb_owner runs only when membership is missing', async () => {
  const { query, calls } = fakeQuery({ grantMember: false });
  const { value, lines } = await captureLogs(
    () => ensureNuniMigratorGrant(query, { apply: true }),
  );
  assert.deepEqual(value, { member: true, granted: true });
  assert.equal(calls.some((call) => call.text === GRANT_MIGRATOR_SQL), true);
  assert.equal(calls.some((call) => /PASSWORD|ALTER ROLE|NOREPLICATION/i.test(call.text)), false);
  assert.equal(lines.join('\n').includes('postgresql://'), false);
});

test('BEGIN intercept sets the object owner role then lets the caller continue', async () => {
  const inner = fakeQuery();
  const client = {
    query: interceptClientQuery(inner.query, { applyGrant: false, verifyPins: false }),
  };
  const { lines } = await captureLogs(async () => {
    await client.query('BEGIN');
    await client.query('ALTER TABLE public.platform_assistant_permissions ADD COLUMN x boolean');
  });
  assert.equal(inner.calls[0].text, 'BEGIN');
  assert.equal(inner.calls.some((call) => call.text === SET_LOCAL_ROLE_SQL), true);
  const setAt = inner.calls.findIndex((call) => call.text === SET_LOCAL_ROLE_SQL);
  const alterAt = inner.calls.findIndex((call) => /\bALTER\s+TABLE\b/i.test(call.text));
  assert.equal(setAt < alterAt, true);
  assert.match(lines.join('\n'), /object_owner_role/);
});

test('RESET ROLE precedes the schema_migrations insert', async () => {
  const inner = fakeQuery();
  const client = {
    query: interceptClientQuery(inner.query, { applyGrant: false, verifyPins: false }),
  };
  await captureLogs(async () => {
    await client.query('BEGIN');
    await client.query('ALTER TABLE public.platform_assistant_permissions ADD COLUMN x boolean');
    await client.query('INSERT INTO schema_migrations (id, checksum) VALUES ($1, $2)', [
      ASSIGNMENT_MIGRATION_ID,
      ASSIGNMENT_MIGRATION_CHECKSUM,
    ]);
  });
  const texts = inner.calls.map((call) => call.text);
  const resetAt = texts.indexOf(RESET_ROLE_SQL);
  const insertAt = texts.findIndex((text) => /\bINSERT\s+INTO\b/i.test(text));
  assert.equal(resetAt >= 0, true);
  assert.equal(insertAt >= 0, true);
  assert.equal(resetAt < insertAt, true);
  assert.equal(texts.includes(GRANT_MIGRATOR_SQL), false);
});

test('BEGIN intercept refuses a non-settable owner without SET LOCAL ROLE', async () => {
  const inner = fakeQuery({ settable: false, member: false, authMember: false });
  const client = {
    query: interceptClientQuery(inner.query, { applyGrant: false, verifyPins: false }),
  };
  await captureLogs(() => assert.rejects(
    () => client.query('BEGIN').then(() => client.query(
      'ALTER TABLE public.platform_assistant_permissions ADD COLUMN x boolean',
    )),
    /owner-role-not-settable/,
  ));
  assert.equal(inner.calls.some((call) => call.text === SET_LOCAL_ROLE_SQL), false);
});

test('BEGIN intercept refuses an unexpected owner without SET LOCAL ROLE', async () => {
  const inner = fakeQuery({ owner: 'cloud_admin' });
  const client = {
    query: interceptClientQuery(inner.query, { applyGrant: false, verifyPins: false }),
  };
  await captureLogs(() => assert.rejects(
    () => client.query('BEGIN').then(() => client.query(
      'ALTER TABLE public.platform_assistant_permissions ADD COLUMN x boolean',
    )),
    /object-owner-mismatch/,
  ));
  assert.equal(inner.calls.some((call) => call.text === SET_LOCAL_ROLE_SQL), false);
});

test('checksum mismatch aborts before SET LOCAL ROLE or INSERT', async () => {
  const inner = fakeQuery();
  const files = pinnedFiles();
  const client = {
    query: interceptClientQuery(inner.query, {
      applyGrant: false,
      verifyPins: true,
      readFile: files.readFile,
      readdir: files.readdir,
      migrationsDir: '/tmp/nuni-287289-pins',
    }),
  };
  await captureLogs(async () => {
    await replayRunnerBeforeDdl(client);
    await assert.rejects(() => client.query(ALTER_287), /image-287-checksum-mismatch/);
  });
  assert.equal(inner.calls.some((call) => call.text === SET_LOCAL_ROLE_SQL), false);
  assert.equal(inner.calls.some((call) => /\bINSERT\s+INTO\b/i.test(call.text)), false);
  assert.equal(inner.calls.some((call) => call.text === GRANT_MIGRATOR_SQL), false);
});

test('a registered 286 row aborts the migrate transaction', async () => {
  const inner = fakeQuery({
    registered: [{ id: '286_forbidden', checksum: '0'.repeat(64) }],
  });
  const files = matchingFiles();
  const client = {
    query: interceptClientQuery(inner.query, {
      applyGrant: false,
      verifyPins: true,
      readFile: files.readFile,
      readdir: files.readdir,
      migrationsDir: '/tmp/nuni-287289-pins',
    }),
  };
  await captureLogs(async () => {
    await replayRunnerBeforeDdl(client);
    await assert.rejects(() => client.query(ALTER_287), /includes-286/);
  });
  assert.equal(inner.calls.some((call) => call.text === SET_LOCAL_ROLE_SQL), false);
});

test('applyGrant true: checksum mismatch issues no GRANT', async () => {
  const inner = fakeQuery({ grantMember: false, member: false, settable: true, authMember: true });
  const files = pinnedFiles();
  const client = {
    query: interceptClientQuery(inner.query, {
      applyGrant: true,
      verifyPins: true,
      readFile: files.readFile,
      readdir: files.readdir,
      migrationsDir: '/tmp/nuni-287289-pins',
    }),
  };
  await captureLogs(async () => {
    await replayRunnerBeforeDdl(client);
    await assert.rejects(() => client.query(ALTER_287), /image-287-checksum-mismatch/);
  });
  assert.equal(inner.calls.some((call) => call.text === GRANT_MIGRATOR_SQL), false);
  assert.equal(inner.calls.some((call) => call.text === SET_LOCAL_ROLE_SQL), false);
  assert.equal(inner.calls.some((call) => call.text === 'COMMIT'), false);
});

test('applyGrant true: registered 286 issues no GRANT', async () => {
  const inner = fakeQuery({
    grantMember: false,
    member: false,
    settable: true,
    authMember: true,
    registered: [{ id: '286_forbidden', checksum: '0'.repeat(64) }],
  });
  const files = matchingFiles();
  const client = {
    query: interceptClientQuery(inner.query, {
      applyGrant: true,
      verifyPins: true,
      readFile: files.readFile,
      readdir: files.readdir,
      migrationsDir: '/tmp/nuni-287289-pins',
    }),
  };
  await captureLogs(async () => {
    await replayRunnerBeforeDdl(client);
    await assert.rejects(() => client.query(ALTER_287), /includes-286/);
  });
  assert.equal(inner.calls.some((call) => call.text === GRANT_MIGRATOR_SQL), false);
  assert.equal(inner.calls.some((call) => call.text === 'COMMIT'), false);
});

test('applyGrant true: 286 file in the image issues no GRANT', async () => {
  const inner = fakeQuery({ grantMember: false, member: false, settable: true, authMember: true });
  const files = matchingFiles();
  const with286 = pinnedFiles({
    ...files.files,
    '286_forbidden.sql': Buffer.from('-- 286 must not ship'),
  });
  const client = {
    query: interceptClientQuery(inner.query, {
      applyGrant: true,
      verifyPins: true,
      readFile: with286.readFile,
      readdir: with286.readdir,
      migrationsDir: '/tmp/nuni-287289-pins',
    }),
  };
  await captureLogs(async () => {
    await replayRunnerBeforeDdl(client);
    await assert.rejects(() => client.query(ALTER_287), /includes-286/);
  });
  assert.equal(inner.calls.some((call) => call.text === GRANT_MIGRATOR_SQL), false);
  assert.equal(inner.calls.some((call) => call.text === 'COMMIT'), false);
});

test('verifyPinned287289 accepts the pinned 287 and 289 files', async () => {
  const inner = fakeQuery();
  const files = matchingFiles();
  assert.equal(sha256(files.files[`${ASSIGNMENT_MIGRATION_ID}.sql`]), ASSIGNMENT_MIGRATION_CHECKSUM);
  assert.equal(sha256(files.files[`${TRONCLASS_PERMISSION_ID}.sql`]), TRONCLASS_PERMISSION_CHECKSUM);
  await verifyPinned287289(inner.query, {
    readFile: files.readFile,
    migrationsDir: '/tmp/nuni-287289-pins',
  });
  assert.equal(inner.calls.some((call) => call.text.includes('nuni-287289-pinned-migrations')), true);
});

test('migrate intercept GRANTs once then SET ROLE / RESET ROLE around DDL and insert', async () => {
  const inner = fakeQuery({ grantMember: false, member: false, settable: true, authMember: true });
  const files = matchingFiles();
  const client = {
    query: interceptClientQuery(inner.query, {
      applyGrant: true,
      verifyPins: true,
      readFile: files.readFile,
      readdir: files.readdir,
      migrationsDir: '/tmp/nuni-287289-pins',
    }),
  };
  const { lines } = await captureLogs(async () => {
    await client.query('BEGIN');
    for (const sql of FIRST_BEGIN_VERIFIER_SQL) await client.query(sql);
    for (const sql of RUNNER_SETUP_SQL) await client.query(sql);
    await client.query(ALTER_287);
    await client.query(INSERT_287, [ASSIGNMENT_MIGRATION_ID, ASSIGNMENT_MIGRATION_CHECKSUM]);
    await client.query('COMMIT');
  });
  const texts = inner.calls.map((call) => call.text);
  const beginAt = texts.indexOf('BEGIN');
  const pinAt = texts.findIndex((text) => text.includes('nuni-287289-pinned-migrations'));
  const grantAt = texts.indexOf(GRANT_MIGRATOR_SQL);
  const setAt = texts.indexOf(SET_LOCAL_ROLE_SQL);
  const alterAt = texts.indexOf(ALTER_287);
  const resetAt = texts.indexOf(RESET_ROLE_SQL);
  const insertAt = texts.indexOf(INSERT_287);
  const lockAt = texts.findIndex((text) => /pg_advisory_xact_lock/i.test(text));
  const controlAt = texts.findIndex((text) => /CREATE TABLE IF NOT EXISTS/i.test(text));
  const checksumAt = texts.findIndex((text) => /SELECT checksum/i.test(text));
  const setTxAt = texts.indexOf(SET_TX_SQL);
  assert.equal(texts.includes(GRANT_MIGRATOR_SQL), true);
  assert.equal(beginAt >= 0 && pinAt >= 0 && grantAt >= 0 && setTxAt >= 0, true);
  assert.equal(beginAt < setTxAt, true);
  assert.equal(setTxAt < pinAt, true);
  assert.equal(beginAt < pinAt, true);
  assert.equal(pinAt < grantAt, true);
  assert.equal(lockAt < pinAt && controlAt < pinAt && checksumAt < pinAt, true);
  assert.equal(lockAt < grantAt && controlAt < grantAt && checksumAt < grantAt, true);
  assert.equal(grantAt < setAt, true);
  assert.equal(setAt < alterAt, true);
  assert.equal(resetAt < insertAt, true);
  assert.equal(texts.filter((text) => text === GRANT_MIGRATOR_SQL).length, 1);
  assert.equal(lines.join('\n').includes('postgresql://'), false);
  assert.match(PINNED_MIGRATIONS_SQL, /schema_migrations/);
});

test('owner switch stays armed through documented runner setup then SET ROLE before ALTER TABLE', async () => {
  const inner = fakeQuery();
  const client = {
    query: interceptClientQuery(inner.query, { applyGrant: false, verifyPins: false }),
  };
  await captureLogs(async () => {
    await client.query('BEGIN');
    for (const sql of FIRST_BEGIN_VERIFIER_SQL) await client.query(sql);
    for (const sql of RUNNER_SETUP_SQL) await client.query(sql);
    await client.query(ALTER_287);
    await client.query(INSERT_287, [ASSIGNMENT_MIGRATION_ID, ASSIGNMENT_MIGRATION_CHECKSUM]);
    await client.query('COMMIT');
  });
  const texts = inner.calls.map((call) => call.text);
  assert.equal(texts.includes(GRANT_MIGRATOR_SQL), false);
  const setAt = texts.indexOf(SET_LOCAL_ROLE_SQL);
  const alterAt = texts.indexOf(ALTER_287);
  const lockAt = texts.findIndex((text) => /pg_advisory_xact_lock/i.test(text));
  const controlAt = texts.findIndex((text) => /CREATE TABLE IF NOT EXISTS/i.test(text));
  const checksumAt = texts.findIndex((text) => /SELECT checksum/i.test(text));
  const resetAt = texts.indexOf(RESET_ROLE_SQL);
  const insertAt = texts.indexOf(INSERT_287);
  assert.equal(lockAt >= 0 && controlAt >= 0 && checksumAt >= 0, true);
  assert.equal(setAt >= 0 && alterAt >= 0 && resetAt >= 0 && insertAt >= 0, true);
  assert.equal(lockAt < setAt, true);
  assert.equal(controlAt < setAt, true);
  assert.equal(checksumAt < setAt, true);
  assert.equal(setAt < alterAt, true);
  assert.equal(alterAt < resetAt, true);
  assert.equal(resetAt < insertAt, true);
  assert.equal(texts.filter((text) => text === SET_LOCAL_ROLE_SQL).length, 1);
});

test('already-applied runner transaction never SET ROLE', async () => {
  const inner = fakeQuery();
  const client = {
    query: interceptClientQuery(inner.query, { applyGrant: false, verifyPins: false }),
  };
  await captureLogs(async () => {
    await client.query('BEGIN');
    for (const sql of RUNNER_SETUP_SQL) await client.query(sql);
    await client.query('COMMIT');
  });
  const texts = inner.calls.map((call) => call.text);
  assert.equal(texts.includes(SET_LOCAL_ROLE_SQL), false);
  assert.equal(texts.includes(RESET_ROLE_SQL), false);
  assert.equal(texts.includes(GRANT_MIGRATOR_SQL), false);
});

test('RESET ROLE then later ALTER TABLE in the same transaction SET ROLE again', async () => {
  const inner = fakeQuery();
  const client = {
    query: interceptClientQuery(inner.query, { applyGrant: false, verifyPins: false }),
  };
  await captureLogs(async () => {
    await client.query('BEGIN');
    for (const sql of RUNNER_SETUP_SQL) await client.query(sql);
    await client.query(ALTER_287);
    await client.query(INSERT_287, [ASSIGNMENT_MIGRATION_ID, ASSIGNMENT_MIGRATION_CHECKSUM]);
    await client.query(ALTER_289);
    await client.query(INSERT_287, [TRONCLASS_PERMISSION_ID, TRONCLASS_PERMISSION_CHECKSUM]);
  });
  const texts = inner.calls.map((call) => call.text);
  const firstAlter = texts.indexOf(ALTER_287);
  const secondAlter = texts.indexOf(ALTER_289);
  const setIndexes = texts
    .map((text, index) => (text === SET_LOCAL_ROLE_SQL ? index : -1))
    .filter((index) => index >= 0);
  const resetIndexes = texts
    .map((text, index) => (text === RESET_ROLE_SQL ? index : -1))
    .filter((index) => index >= 0);
  assert.equal(setIndexes.length, 2);
  assert.equal(resetIndexes.length, 2);
  assert.equal(setIndexes[0] < firstAlter, true);
  assert.equal(firstAlter < resetIndexes[0], true);
  assert.equal(resetIndexes[0] < setIndexes[1], true);
  assert.equal(setIndexes[1] < secondAlter, true);
  assert.equal(secondAlter < resetIndexes[1], true);
});

test('BEGIN issues no SELECT before SET TRANSACTION ISOLATION LEVEL', async () => {
  const inner = fakeQuery({ grantMember: false, member: false, settable: true, authMember: true });
  const files = matchingFiles();
  const client = {
    query: interceptClientQuery(withPgSetTransactionGuard(inner.query), {
      applyGrant: true,
      verifyPins: true,
      readFile: files.readFile,
      readdir: files.readdir,
      migrationsDir: '/tmp/nuni-287289-pins',
    }),
  };
  await captureLogs(async () => {
    await client.query('BEGIN');
    await client.query(SET_TX_SQL);
    await client.query(ALTER_287);
    await client.query(INSERT_287);
    await client.query('COMMIT');
  });
  const texts = inner.calls.map((call) => call.text);
  assert.equal(texts[0], 'BEGIN');
  assert.equal(texts[1], SET_TX_SQL);
  const pinAt = texts.findIndex((text) => text.includes('nuni-287289-pinned-migrations'));
  const grantAt = texts.indexOf(GRANT_MIGRATOR_SQL);
  assert.equal(pinAt > texts.indexOf(SET_TX_SQL), true);
  assert.equal(grantAt > pinAt, true);
  assert.equal(texts.indexOf(RESET_ROLE_SQL) < texts.indexOf(INSERT_287), true);
});

test('ROLLBACK undoes a GRANT issued in the same transaction', async () => {
  const inner = fakeQuery({ grantMember: false, member: false, settable: true, authMember: true });
  const files = matchingFiles();
  const client = {
    query: interceptClientQuery(inner.query, {
      applyGrant: true,
      verifyPins: true,
      readFile: files.readFile,
      readdir: files.readdir,
      migrationsDir: '/tmp/nuni-287289-pins',
    }),
  };
  await captureLogs(async () => {
    await replayRunnerBeforeDdl(client);
    await client.query(ALTER_287);
    assert.equal(inner.membership.member, true);
    await client.query('ROLLBACK');
  });
  assert.equal(inner.membership.member, false);
  assert.equal(inner.calls.some((call) => call.text === GRANT_MIGRATOR_SQL), true);
  assert.equal(inner.calls.some((call) => call.text === 'COMMIT'), false);
});

test('interleaved dual clients RESET ROLE only on the client that SET ROLE', async () => {
  const files = matchingFiles();
  const dispatch = function dispatch(sql, params) {
    return this.inner.query(sql, params);
  };
  const intercept = interceptClientQuery(dispatch, {
    applyGrant: false,
    verifyPins: true,
    readFile: files.readFile,
    readdir: files.readdir,
    migrationsDir: '/tmp/nuni-287289-pins',
  });
  const innerA = fakeQuery();
  const innerB = fakeQuery();
  const clientA = { inner: innerA, query: intercept };
  const clientB = { inner: innerB, query: intercept };
  await captureLogs(async () => {
    await clientA.query('BEGIN');
    await clientA.query(ALTER_287);
    await clientB.query('BEGIN');
    await clientB.query(ALTER_289);
    await clientA.query('COMMIT');
    await clientB.query(INSERT_287, [TRONCLASS_PERMISSION_ID, TRONCLASS_PERMISSION_CHECKSUM]);
  });
  const textsB = innerB.calls.map((call) => call.text);
  const resetB = textsB.indexOf(RESET_ROLE_SQL);
  const insertB = textsB.indexOf(INSERT_287);
  assert.equal(resetB >= 0 && insertB >= 0, true);
  assert.equal(resetB < insertB, true);
  assert.equal(innerA.calls.some((call) => call.text === INSERT_287), false);
  assert.equal(innerA.calls.some((call) => call.text === 'COMMIT'), true);
});
