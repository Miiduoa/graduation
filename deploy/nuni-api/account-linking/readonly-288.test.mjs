import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MIGRATION_CHECKSUM,
  MIGRATION_ID,
  main,
  reportRegistration,
} from './readonly-288.mjs';

test('expected 288 id and checksum stay pinned', () => {
  assert.equal(MIGRATION_ID, '288_platform_tronclass_entry_and_google_link');
  assert.equal(
    MIGRATION_CHECKSUM,
    'ee03d488ae292674c9c610410b038aa04042b0586232185f9d43d9354351418a',
  );
  assert.match(MIGRATION_CHECKSUM, /^ee03d488/);
});

function fakeClient(options = {}) {
  const role = options.role ?? 'neondb_owner';
  const migration = Object.hasOwn(options, 'migration') ? options.migration : null;
  let transaction = null;
  return {
    get transactionState() { return transaction; },
    async query(sql) {
      const text = String(sql).trim();
      if (text === 'BEGIN READ ONLY') { transaction = 'open'; return { rows: [] }; }
      if (text === 'COMMIT') { transaction = 'committed'; return { rows: [] }; }
      if (text === 'ROLLBACK') { transaction = 'rolled-back'; return { rows: [] }; }
      if (text.startsWith('SELECT current_user')) return { rows: [{ role }] };
      if (text.includes('FROM public.schema_migrations')) {
        return { rows: migration ? [migration] : [] };
      }
      throw new Error(`unexpected-sql:${text.slice(0, 80)}`);
    },
  };
}

test('readonly reports unregistered 288 without writing', async () => {
  const client = fakeClient();
  const result = await reportRegistration({ query: client.query.bind(client) });
  assert.equal(result.registered, false);
  assert.equal(result.checksum, null);
  assert.equal(result.matchesExpected, false);
  assert.equal(client.transactionState, 'committed');
});

test('readonly reports registered 288 and whether checksum matches ee03d488', async () => {
  const ok = fakeClient({
    migration: { id: MIGRATION_ID, checksum: MIGRATION_CHECKSUM },
  });
  const result = await reportRegistration({ query: ok.query.bind(ok) });
  assert.equal(result.registered, true);
  assert.equal(result.checksum, MIGRATION_CHECKSUM);
  assert.equal(result.matchesExpected, true);

  const wrong = fakeClient({
    migration: { id: MIGRATION_ID, checksum: '0'.repeat(64) },
  });
  const mismatch = await reportRegistration({ query: wrong.query.bind(wrong) });
  assert.equal(mismatch.registered, true);
  assert.equal(mismatch.matchesExpected, false);
});

test('main never prints the connection string and does not fall back to DATABASE_URL', async () => {
  const lines = [];
  const originalLog = console.log;
  console.log = (...args) => { lines.push(args.map(String).join(' ')); };
  try {
    const url = 'postgresql://neondb_owner:placeholder@db.example.internal/nuni_database';
    const code = await main([], { MIGRATION_DATABASE_URL: url, DATABASE_URL: url }, {
      loadPg() { throw new Error(`connect failed ${url}`); },
      connect: async () => { throw new Error(`connect failed ${url}`); },
    });
    assert.equal(code, 1);
    const joined = lines.join('\n');
    assert.equal(joined.includes('placeholder'), false);
    assert.equal(joined.includes('postgresql://'), false);
    assert.equal(joined.includes('db.example.internal'), false);
    assert.match(joined, /"event":"migration.288.readonly_failed"/);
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
    const code = await main([], {
      MIGRATION_DATABASE_URL: url,
      DATABASE_TLS_MODE: 'disable',
    }, {
      loadPg() { connected = true; return { Client: class {} }; },
      connect: async () => { connected = true; throw new Error('should-not-connect'); },
    });
    assert.equal(code, 1);
    assert.equal(connected, false);
    const joined = lines.join('\n');
    assert.match(joined, /tls-not-enforced/);
    assert.equal(joined.includes('placeholder'), false);
  } finally {
    console.log = originalLog;
  }
});

test('main refuses to run without MIGRATION_DATABASE_URL', async () => {
  const lines = [];
  const originalLog = console.log;
  console.log = (...args) => { lines.push(args.map(String).join(' ')); };
  try {
    const code = await main([], { DATABASE_URL: 'postgresql://should-not-be-used@localhost/db' });
    assert.equal(code, 1);
    assert.match(lines.join('\n'), /migrator-not-configured/);
    assert.equal(lines.join('\n').includes('should-not-be-used'), false);
  } finally {
    console.log = originalLog;
  }
});
