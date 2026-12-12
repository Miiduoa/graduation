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
  runDuplicatePrecheck,
} from './apply-288-grants.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const SQL = readFileSync(join(HERE, '288_runtime_grants.review-only.sql'), 'utf8');

test('parseArgs requires confirm and either precheck or section B', () => {
  assert.deepEqual(
    parseArgs([`--section=B`, `--confirm=${REQUIRED_CONFIRM}`]),
    { section: 'B', confirm: REQUIRED_CONFIRM, sqlPath: null, precheck: false },
  );
  assert.equal(parseArgs([`--precheck`, `--confirm=${REQUIRED_CONFIRM}`]).precheck, true);
  assert.throws(() => parseArgs([`--section=B`]), /confirm-required/);
  assert.throws(() => parseArgs([`--confirm=${REQUIRED_CONFIRM}`]), /section-required/);
  assert.throws(() => parseArgs([`--section=A`, `--confirm=${REQUIRED_CONFIRM}`]), /section-required/);
  assert.throws(
    () => parseArgs([`--precheck`, `--section=B`, `--confirm=${REQUIRED_CONFIRM}`]),
    /precheck-section-conflict/,
  );
  assert.throws(() => parseArgs([`--section=B`, `--confirm=${REQUIRED_CONFIRM}`, '--extra']), /unexpected-argument/);
});

test('review-only SQL has no section A grants and grants SIUD on both 288 tables', () => {
  const sections = parseGrantSections(SQL);
  assert.equal(sections.A.length, 0);
  assert.equal(sections.B.length, 2);
  assert.ok(sections.B.every(row => row.sql.startsWith('GRANT ')));
  assert.deepEqual(
    sections.B.map(row => row.object.replace(/^public\./, '')).sort(),
    [...SECTION_B_OBJECTS.tables].sort(),
  );
  assert.ok(sections.B.every(row => row.role === SECTION_B_OWNER_ROLE));
  for (const row of sections.B) {
    assert.deepEqual(
      privilegeChecks(row).map(check => check.privilege).sort(),
      ['DELETE', 'INSERT', 'SELECT', 'UPDATE'],
    );
  }
  assert.doesNotMatch(SQL, /^CREATE ROLE\b/im);
  assert.match(SQL, /nuni_migrator is not that owner/);
});

function fakeClient(options = {}) {
  const role = options.role ?? SECTION_B_OWNER_ROLE;
  const migration = Object.hasOwn(options, 'migration')
    ? options.migration
    : { id: MIGRATION_ID, checksum: MIGRATION_CHECKSUM };
  const owners = options.owners ?? {
    platform_campus_login_transactions: SECTION_B_OWNER_ROLE,
    platform_google_link_transactions: SECTION_B_OWNER_ROLE,
  };
  const duplicates = options.duplicates ?? [];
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
      if (text === 'BEGIN' || text === 'BEGIN READ ONLY') { transaction = 'open'; return { rows: [] }; }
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
      if (text.includes('FROM public.platform_account_credentials') && text.includes('HAVING')) {
        return { rows: duplicates };
      }
      if (text.startsWith('SELECT has_table_privilege')) {
        return { rows: [{ allowed: held.has(key('table', params[0], params[1], params[2])) }] };
      }
      if (text.startsWith('GRANT ')) {
        statements.push(text);
        const grant = parseGrantSections(SQL).B.find(row => row.sql === text);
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

test('section B applies in one transaction and is idempotent', async () => {
  const client = fakeClient();
  const first = await applySection({ query: client.query.bind(client), section: 'B', sqlText: SQL });
  assert.equal(client.transactionState(), 'committed');
  assert.ok(first.after.every(check => check.allowed === true));
  assert.ok(first.before.every(check => check.allowed === false));
  const grants = client.statements.length;
  const second = await applySection({ query: client.query.bind(client), section: 'B', sqlText: SQL });
  assert.equal(client.statements.length, grants * 2);
  assert.ok(second.before.every(check => check.allowed === true));
  assert.ok(second.after.every(check => check.allowed === true));
});

test('section B refuses unless migration 288 is recorded with the reviewed checksum', async () => {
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

test('section B refuses unless the current role owns the 288 objects', async () => {
  const client = fakeClient({
    role: 'nuni_migrator',
    owners: {
      platform_campus_login_transactions: SECTION_B_OWNER_ROLE,
      platform_google_link_transactions: SECTION_B_OWNER_ROLE,
    },
  });
  await assert.rejects(
    applySection({ query: client.query.bind(client), section: 'B', sqlText: SQL }),
    /section-b-owner-required/,
  );
  assert.equal(client.statements.length, 0);
  assert.equal(client.transactionState(), 'rolled-back');
});

test('section B succeeds as neondb_owner after 288 is recorded', async () => {
  const client = fakeClient();
  const result = await applySection({ query: client.query.bind(client), section: 'B', sqlText: SQL });
  assert.equal(result.role, SECTION_B_OWNER_ROLE);
  assert.ok(result.after.every(check => check.allowed === true));
  assert.ok(client.statements.some(sql => sql.includes('platform_campus_login_transactions')));
  assert.ok(client.statements.some(sql => sql.includes('platform_google_link_transactions')));
});

test('duplicate precheck is read-only and fails closed when rows exist', async () => {
  const clean = fakeClient();
  const result = await runDuplicatePrecheck({ query: clean.query.bind(clean) });
  assert.equal(result.duplicates.length, 0);
  assert.equal(clean.transactionState(), 'committed');
  assert.equal(clean.statements.length, 0);

  const dirty = fakeClient({
    duplicates: [{ platform_account_id: 'pa_fixture', tronclass_credentials: 2 }],
  });
  await assert.rejects(
    runDuplicatePrecheck({ query: dirty.query.bind(dirty) }),
    /tronclass-credential-duplicates/,
  );
  assert.equal(dirty.transactionState(), 'rolled-back');
});

test('main never prints the connection string and does not fall back to DATABASE_URL', async () => {
  const lines = [];
  const originalLog = console.log;
  console.log = (...args) => { lines.push(args.map(String).join(' ')); };
  try {
    const url = 'postgresql://neondb_owner:placeholder@db.example.internal/nuni_database';
    const code = await main(
      [`--section=B`, `--confirm=${REQUIRED_CONFIRM}`],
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

test('main fails closed when TLS would be disabled and never connects', async () => {
  const lines = [];
  const originalLog = console.log;
  console.log = (...args) => { lines.push(args.map(String).join(' ')); };
  let connected = false;
  try {
    const url = 'postgresql://neondb_owner:placeholder@db.example.internal/nuni_database?sslmode=require';
    const code = await main(
      [`--precheck`, `--confirm=${REQUIRED_CONFIRM}`],
      { MIGRATION_DATABASE_URL: url, DATABASE_TLS_MODE: 'disable' },
      {
        loadPg() { connected = true; return { Client: class {} }; },
        connect: async () => { connected = true; throw new Error('should-not-connect'); },
      },
    );
    assert.equal(code, 1);
    assert.equal(connected, false);
    const joined = lines.join('\n');
    assert.match(joined, /tls-not-enforced/);
    assert.equal(joined.includes('placeholder'), false);
    assert.equal(joined.includes('sslmode'), false);
  } finally {
    console.log = originalLog;
  }
});

test('main passes sanitized URL and verified TLS options to pg', async () => {
  const url = 'postgresql://neondb_owner:placeholder@db.example.internal/nuni_database?sslmode=require&channel_binding=require';
  let seen;
  const client = {
    async query(sql) {
      const text = String(sql).trim();
      if (text === 'BEGIN READ ONLY') return { rows: [] };
      if (text === 'COMMIT') return { rows: [] };
      if (text.startsWith('SELECT current_user')) return { rows: [{ role: 'neondb_owner' }] };
      if (text.includes('platform_account_credentials')) return { rows: [] };
      throw new Error(`unexpected-sql:${text.slice(0, 80)}`);
    },
    async end() {},
  };
  const code = await main(
    [`--precheck`, `--confirm=${REQUIRED_CONFIRM}`],
    { MIGRATION_DATABASE_URL: url },
    {
      loadPg() { return { Client: class {} }; },
      connect: async (_Client, connectionString, options) => {
        seen = { connectionString, options };
        return client;
      },
    },
  );
  assert.equal(code, 0);
  assert.equal(seen.connectionString.includes('sslmode'), false);
  assert.equal(seen.options.ssl.rejectUnauthorized, true);
  assert.equal(seen.connectionString.includes('placeholder'), true);
});

test('main refuses to run without MIGRATION_DATABASE_URL', async () => {
  const lines = [];
  const originalLog = console.log;
  console.log = (...args) => { lines.push(args.map(String).join(' ')); };
  try {
    const code = await main(
      [`--precheck`, `--confirm=${REQUIRED_CONFIRM}`],
      { DATABASE_URL: 'postgresql://should-not-be-used@localhost/db' },
    );
    assert.equal(code, 1);
    assert.match(lines.join('\n'), /migrator-not-configured/);
    assert.equal(lines.join('\n').includes('should-not-be-used'), false);
  } finally {
    console.log = originalLog;
  }
});
