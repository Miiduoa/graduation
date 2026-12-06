import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  REQUIRED_CONFIRM,
  MIGRATION_CHECKSUM,
  MIGRATION_ID,
  SECTION_B_OBJECTS,
  SECTION_B_OWNER_ROLE,
  applySection,
  main,
  parseArgs,
  parseGrantSections,
  privilegeChecks,
} from './apply-285-grants.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SQL = readFileSync(join(HERE, '285_runtime_grants.review-only.sql'), 'utf8');

test('parseArgs requires an explicit section and confirm token', () => {
  assert.deepEqual(
    parseArgs([`--section=A`, `--confirm=${REQUIRED_CONFIRM}`]),
    { section: 'A', confirm: REQUIRED_CONFIRM, sqlPath: null },
  );
  assert.equal(parseArgs([`--section=B`, `--confirm=${REQUIRED_CONFIRM}`]).section, 'B');
  assert.throws(() => parseArgs([`--section=A`]), /confirm-required/);
  assert.throws(() => parseArgs([`--confirm=${REQUIRED_CONFIRM}`]), /section-required/);
  assert.throws(() => parseArgs([`--section=C`, `--confirm=${REQUIRED_CONFIRM}`]), /section-required/);
  assert.throws(() => parseArgs([`--section=A`, `--confirm=${REQUIRED_CONFIRM}`, '--extra']), /unexpected-argument/);
});

test('review-only SQL splits into section A and B grants', () => {
  const sections = parseGrantSections(SQL);
  assert.ok(sections.A.length >= 10);
  assert.ok(sections.B.length >= 5);
  assert.ok(sections.A.every(row => row.sql.startsWith('GRANT ')));
  assert.ok(sections.B.some(row => row.object === 'public.platform_agent_awareness_scopes'));
  assert.ok(sections.B.some(row => row.object === SECTION_B_OBJECTS.function));
  assert.ok(sections.A.every(row => !SECTION_B_OBJECTS.tables.includes(row.object.replace(/^public\./, ''))));
  const columnGrant = sections.A.find(row => row.object === 'public.platform_accounts' && row.role === 'nuni_web_files');
  assert.deepEqual(
    privilegeChecks(columnGrant).map(check => `${check.privilege}:${check.column || '*'}`).sort(),
    ['SELECT:id', 'SELECT:state', 'UPDATE:id'].sort(),
  );
});

function fakeClient(options = {}) {
  const role = options.role ?? SECTION_B_OWNER_ROLE;
  const migration = Object.hasOwn(options, 'migration')
    ? options.migration
    : { id: MIGRATION_ID, checksum: MIGRATION_CHECKSUM };
  const owners = options.owners ?? {
    platform_agent_awareness_scopes: SECTION_B_OWNER_ROLE,
    platform_agent_memories: SECTION_B_OWNER_ROLE,
    platform_agent_attention_outbox: SECTION_B_OWNER_ROLE,
    dispose_unavailable_account_agent_awareness: SECTION_B_OWNER_ROLE,
  };
  const held = new Set(options.held ?? []);
  const key = (kind, roleName, object, privilege, column) =>
    [kind, roleName, object, privilege, column || ''].join('|');
  const statements = [];
  let transaction = null;
  return {
    statements,
    get held() { return held; },
    async query(sql, params = []) {
      const text = String(sql).trim();
      if (text === 'BEGIN') { transaction = 'open'; return { rows: [] }; }
      if (text === 'COMMIT') { transaction = 'committed'; return { rows: [] }; }
      if (text === 'ROLLBACK') { transaction = 'rolled-back'; return { rows: [] }; }
      if (text.startsWith('SELECT current_user')) return { rows: [{ role }] };
      if (text.includes('FROM public.schema_migrations')) {
        return { rows: migration ? [migration] : [] };
      }
      if (text.includes('FROM pg_class')) {
        const names = params[0];
        return {
          rows: names.map(name => ({ name, owner: owners[name] })).filter(row => row.owner),
        };
      }
      if (text.includes('FROM pg_proc')) {
        const owner = owners.dispose_unavailable_account_agent_awareness;
        return { rows: owner ? [{ name: 'dispose_unavailable_account_agent_awareness', owner }] : [] };
      }
      if (text.startsWith('SELECT has_table_privilege')) {
        return { rows: [{ allowed: held.has(key('table', params[0], params[1], params[2])) }] };
      }
      if (text.startsWith('SELECT has_column_privilege')) {
        return { rows: [{ allowed: held.has(key('column', params[0], params[1], params[3], params[2])) }] };
      }
      if (text.startsWith('SELECT has_function_privilege')) {
        return { rows: [{ allowed: held.has(key('function', params[0], params[1], params[2])) }] };
      }
      if (text.startsWith('GRANT ')) {
        statements.push(text);
        const grant = parseGrantSections(SQL).A.concat(parseGrantSections(SQL).B).find(row => row.sql === text);
        if (!grant) throw new Error(`unknown-grant:${text}`);
        for (const check of privilegeChecks(grant)) {
          held.add(key(check.kind, check.role, check.object, check.privilege, check.column));
        }
        return { rows: [] };
      }
      throw new Error(`unexpected-sql:${text.slice(0, 80)}`);
    },
    transactionState() { return transaction; },
  };
}

test('section A applies in one transaction and is idempotent', async () => {
  const client = fakeClient();
  const first = await applySection({ query: client.query.bind(client), section: 'A', sqlText: SQL });
  assert.equal(client.transactionState(), 'committed');
  assert.ok(first.after.every(check => check.allowed === true));
  assert.ok(first.before.every(check => check.allowed === false));
  const grants = client.statements.length;
  const second = await applySection({ query: client.query.bind(client), section: 'A', sqlText: SQL });
  assert.equal(client.statements.length, grants * 2);
  assert.ok(second.before.every(check => check.allowed === true));
  assert.ok(second.after.every(check => check.allowed === true));
});

test('section B refuses unless migration 285 is recorded with the reviewed checksum', async () => {
  const missing = fakeClient({ migration: null });
  await assert.rejects(
    applySection({ query: missing.query.bind(missing), section: 'B', sqlText: SQL }),
    /section-b-migration-missing/,
  );
  assert.equal(missing.transactionState(), 'rolled-back');
  assert.equal(missing.statements.length, 0);

  const wrong = fakeClient({ migration: { id: MIGRATION_ID, checksum: '0'.repeat(64) } });
  await assert.rejects(
    applySection({ query: wrong.query.bind(wrong), section: 'B', sqlText: SQL }),
    /section-b-checksum-mismatch/,
  );
  assert.equal(wrong.statements.length, 0);
});

test('section B refuses unless the current role owns the 285 objects', async () => {
  const client = fakeClient({
    role: 'neondb_owner',
    owners: {
      platform_agent_awareness_scopes: SECTION_B_OWNER_ROLE,
      platform_agent_memories: SECTION_B_OWNER_ROLE,
      platform_agent_attention_outbox: SECTION_B_OWNER_ROLE,
      dispose_unavailable_account_agent_awareness: SECTION_B_OWNER_ROLE,
    },
  });
  await assert.rejects(
    applySection({ query: client.query.bind(client), section: 'B', sqlText: SQL }),
    /section-b-owner-required/,
  );
  assert.equal(client.statements.length, 0);
  assert.equal(client.transactionState(), 'rolled-back');
});

test('section B succeeds as nuni_migrator after 285 is recorded', async () => {
  const client = fakeClient();
  const result = await applySection({ query: client.query.bind(client), section: 'B', sqlText: SQL });
  assert.equal(result.role, SECTION_B_OWNER_ROLE);
  assert.ok(result.after.every(check => check.allowed === true));
  assert.ok(client.statements.some(sql => sql.includes('platform_agent_awareness_scopes')));
  assert.ok(client.statements.some(sql => sql.includes('dispose_unavailable_account_agent_awareness()')));
});

test('main never prints the connection string and does not fall back to DATABASE_URL', async () => {
  const lines = [];
  const originalLog = console.log;
  console.log = (...args) => { lines.push(args.map(String).join(' ')); };
  try {
    const url = 'postgresql://nuni_migrator:placeholder@db.example.internal/nuni_database';
    const code = await main(
      [`--section=A`, `--confirm=${REQUIRED_CONFIRM}`],
      { MIGRATION_DATABASE_URL: url, DATABASE_URL: url },
      {
        loadPg() { throw new Error(`connect failed ${url}`); },
        readFile: readFileSync,
        connect: async () => { throw new Error(`connect failed ${url}`); },
      },
    );
    assert.equal(code, 1);
    const joined = lines.join('\n');
    assert.equal(joined.includes('placeholder'), false);
    assert.equal(joined.includes('postgresql://'), false);
    assert.equal(joined.includes('db.example.internal'), false);
    assert.match(joined, /"event":"grants.failed"/);
  } finally {
    console.log = originalLog;
  }
});

test('main refuses to run without MIGRATION_DATABASE_URL', async () => {
  const lines = [];
  const originalLog = console.log;
  console.log = (...args) => { lines.push(args.map(String).join(' ')); };
  try {
    const code = await main(
      [`--section=A`, `--confirm=${REQUIRED_CONFIRM}`],
      { DATABASE_URL: 'postgresql://should-not-be-used@localhost/db' },
    );
    assert.equal(code, 1);
    assert.match(lines.join('\n'), /migrator-not-configured/);
    assert.equal(lines.join('\n').includes('should-not-be-used'), false);
  } finally {
    console.log = originalLog;
  }
});
