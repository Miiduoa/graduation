import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALTER_TABLES,
  EXPECTED_OBJECT_OWNER,
  MANIFEST_TABLE,
  OBJECT_OWNER_SQL,
  ROLE_SETTABLE_SQL,
  SET_LOCAL_ROLE_SQL,
  TARGET_RELNAMES,
  applySetLocalObjectOwner,
  inspectObjectOwners,
  interceptClientQuery,
  objectOwnerGate,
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

function fakeQuery({
  owner = EXPECTED_OBJECT_OWNER,
  settable = true,
  member = true,
  authMember = true,
  manifestInsertHeld = true,
  objects,
  failSetRole = false,
  currentUserAfter,
} = {}) {
  const calls = [];
  const current = { user: 'neondb_owner' };
  const query = async (sql, params) => {
    const text = String(sql);
    calls.push({ text, params });
    if (text.trim().replace(/;+\s*$/u, '').trim().toUpperCase() === 'BEGIN') {
      return { rows: [] };
    }
    if (text.includes('nuni-287289-pg-class-owner')) {
      return { rows: objects ?? defaultObjects(owner) };
    }
    if (text.includes('nuni-287289-role-settable')) {
      return {
        rows: [{
          session_user: 'neondb_owner',
          current_user: current.user,
          can_set_role: settable,
          is_member: member,
          auth_member: authMember,
        }],
      };
    }
    if (text.includes('nuni-287289-manifest-privilege')) {
      return { rows: [{ can_insert: manifestInsertHeld }] };
    }
    if (text === SET_LOCAL_ROLE_SQL) {
      if (failSetRole) throw new Error('permission denied to set role');
      current.user = EXPECTED_OBJECT_OWNER;
      return { rows: [] };
    }
    if (text.startsWith('SELECT current_user')) {
      return { rows: [{ role: currentUserAfter ?? current.user }] };
    }
    throw new Error(`unexpected-sql:${text.slice(0, 80)}`);
  };
  return { calls, query };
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
  assert.equal(SET_LOCAL_ROLE_SQL, 'SET LOCAL ROLE nuni_migrator');
  assert.match(OBJECT_OWNER_SQL, /pg_class/);
  assert.match(OBJECT_OWNER_SQL, /pg_namespace/);
  assert.match(ROLE_SETTABLE_SQL, /pg_has_role/);
  assert.match(ROLE_SETTABLE_SQL, /pg_auth_members/);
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

test('BEGIN intercept sets the object owner role then lets the caller continue', async () => {
  const inner = fakeQuery();
  const client = { query: interceptClientQuery(inner.query) };
  const { lines } = await captureLogs(() => client.query('BEGIN'));
  assert.equal(inner.calls[0].text, 'BEGIN');
  assert.equal(inner.calls.some((call) => call.text === SET_LOCAL_ROLE_SQL), true);
  assert.match(lines.join('\n'), /object_owner_role/);
});

test('BEGIN intercept refuses a non-settable owner without SET LOCAL ROLE', async () => {
  const inner = fakeQuery({ settable: false, member: false, authMember: false });
  const client = { query: interceptClientQuery(inner.query) };
  await captureLogs(() => assert.rejects(() => client.query('BEGIN'), /owner-role-not-settable/));
  assert.equal(inner.calls.some((call) => call.text === SET_LOCAL_ROLE_SQL), false);
});

test('BEGIN intercept refuses an unexpected owner without SET LOCAL ROLE', async () => {
  const inner = fakeQuery({ owner: 'cloud_admin' });
  const client = { query: interceptClientQuery(inner.query) };
  await captureLogs(() => assert.rejects(() => client.query('BEGIN'), /object-owner-mismatch/));
  assert.equal(inner.calls.some((call) => call.text === SET_LOCAL_ROLE_SQL), false);
});
