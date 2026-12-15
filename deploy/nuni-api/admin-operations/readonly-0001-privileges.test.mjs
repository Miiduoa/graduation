import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  EVENT,
  SECTION_A_CHECKS,
  SERVING_ROLE,
  main,
  parseArgs,
} from './readonly-0001-privileges.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const OWNER_URL = 'postgresql://neondb_owner:not-a-real-password@ep-example-123.ap-southeast-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require';

function fakeDatabase({ role = SERVING_ROLE, readOnly = 'on', roleExists = true, missing = [], denied = [] } = {}) {
  const queries = [];
  let ended = false;
  let options;
  class Client {
    constructor(given) {
      options = given;
    }

    async connect() {}

    async query(sql, params = []) {
      queries.push({ sql, params });
      if (/current_user/.test(sql)) return { rows: [{ role, read_only: readOnly }] };
      if (/pg_roles/.test(sql)) return { rows: [{ present: roleExists }] };
      if (/to_regclass/.test(sql)) return { rows: [{ present: !missing.includes(params[0]) }] };
      if (/has_table_privilege/.test(sql))
        return { rows: [{ granted: !denied.includes(`${params[1]}:${params[2]}`) }] };
      return { rows: [] };
    }

    async end() {
      ended = true;
    }
  }
  return {
    queries,
    get ended() {
      return ended;
    },
    get options() {
      return options;
    },
    io(lines) {
      return {
        loadPg: () => ({ Client }),
        readFile: () => `${OWNER_URL}\n`,
        connect: async (Impl, given) => {
          const client = new Impl(given);
          await client.connect();
          return client;
        },
        log: (line) => lines.push(line),
      };
    },
  };
}

test('the checks are exactly the GRANT lines of section A in the review-only SQL', () => {
  const sql = readFileSync(join(here, '286_runtime_grants.review-only.sql'), 'utf8');
  const sectionA = sql.split(/^-- A\. /m)[1].split(/^-- B\. /m)[0];
  const granted = [...sectionA.matchAll(/^GRANT\s+(.+?)\s+ON\s+TABLE\s+(\S+)\s+TO\s+(\w+);$/gm)].flatMap(
    ([, privileges, table, role]) => {
      assert.equal(role, SERVING_ROLE);
      return privileges.split(',').map((privilege) => [table, privilege.trim()]);
    },
  );
  assert.deepEqual(
    SECTION_A_CHECKS.map((check) => [...check]),
    granted,
  );
  // The header's hand-written query asks the same five questions.
  const header = [...sql.matchAll(/has_table_privilege\('neondb_owner', '([^']+)', '([A-Z]+)'\)/g)]
    .map(([, table, privilege]) => [table, privilege])
    .filter(([table]) => table !== 'public.platform_school_invites');
  assert.deepEqual(header, granted);
});

test('reads in one read-only transaction, rolls back, and reports every action as held', async () => {
  const db = fakeDatabase();
  const lines = [];
  assert.equal(await main(['--owner-url-file', '/run/owner-url'], db.io(lines)), 0);
  const statements = db.queries.map((query) => query.sql);
  assert.equal(statements[0], 'BEGIN READ ONLY');
  assert.equal(statements.at(-1), 'ROLLBACK');
  assert.equal(statements.filter((sql) => sql === 'ROLLBACK').length, 1);
  for (const sql of statements) assert.doesNotMatch(sql, /\b(GRANT|REVOKE|INSERT|UPDATE|DELETE|COMMIT|ALTER|CREATE)\b/);
  assert.ok(db.ended);
  // TLS is verified and libpq query parameters are stripped before connecting.
  assert.deepEqual(db.options.ssl, { rejectUnauthorized: true });
  assert.doesNotMatch(db.options.connectionString, /sslmode|channel_binding/);
  assert.equal(lines.length, 1);
  const report = JSON.parse(lines[0]);
  assert.equal(report.event, EVENT);
  assert.equal(report.connectedAs, SERVING_ROLE);
  assert.equal(report.allGranted, true);
  assert.equal(report.readOnly, true);
  assert.equal(report.checks.length, SECTION_A_CHECKS.length);
  assert.doesNotMatch(lines[0], /not-a-real-password|neon\.tech|postgres(ql)?:\/\//);
});

test('a missing privilege or table is reported and exits 2, never granted', async () => {
  const denied = fakeDatabase({ denied: ['public.campuses:INSERT'] });
  const lines = [];
  assert.equal(await main(['--owner-url-file=/run/owner-url'], denied.io(lines)), 2);
  const report = JSON.parse(lines[0]);
  assert.equal(report.allGranted, false);
  assert.deepEqual(
    report.checks.filter((check) => !check.granted).map((check) => `${check.table}:${check.privilege}`),
    ['public.campuses:INSERT'],
  );

  const missing = fakeDatabase({ missing: ['public.merchant_partner_interest'] });
  const more = [];
  assert.equal(await main(['--owner-url-file', '/run/owner-url'], missing.io(more)), 2);
  const absent = JSON.parse(more[0]).checks.find((check) => check.table === 'public.merchant_partner_interest');
  assert.deepEqual(absent, { table: 'public.merchant_partner_interest', privilege: 'SELECT', exists: false, granted: false });
  assert.ok(!missing.queries.some((query) => /has_table_privilege/.test(query.sql) && query.params[1] === 'public.merchant_partner_interest'));
});

test('connecting as another role is reported and exits 2', async () => {
  const db = fakeDatabase({ role: 'nuni_migrator' });
  const lines = [];
  assert.equal(await main(['--owner-url-file', '/run/owner-url'], db.io(lines)), 2);
  const report = JSON.parse(lines[0]);
  assert.equal(report.connectedAsServingRole, false);
  assert.equal(report.allGranted, true);
});

test('stops without printing the URL when the transaction is not read-only or the file is unusable', async () => {
  const writable = fakeDatabase({ readOnly: 'off' });
  const lines = [];
  assert.equal(await main(['--owner-url-file', '/run/owner-url'], writable.io(lines)), 1);
  assert.deepEqual(JSON.parse(lines[0]), { event: `${EVENT}_failed`, code: 'transaction-not-read-only' });
  assert.equal(writable.queries.at(-1).sql, 'ROLLBACK');
  assert.ok(writable.ended);

  const pooled = fakeDatabase();
  const io = pooled.io([]);
  const out = [];
  const result = await main(['--owner-url-file', '/run/owner-url'], {
    ...io,
    readFile: () => 'postgresql://neondb_owner:secret@ep-example-123-pooler.neon.tech/neondb\n',
    log: (line) => out.push(line),
  });
  assert.equal(result, 1);
  assert.deepEqual(JSON.parse(out[0]), { event: `${EVENT}_failed`, code: 'owner-url-must-be-direct' });
  assert.equal(pooled.queries.length, 0);

  const failing = fakeDatabase();
  const failed = [];
  const code = await main(['--owner-url-file', '/run/owner-url'], {
    ...failing.io([]),
    connect: async () => {
      throw Object.assign(new Error(`connect failed for ${OWNER_URL}`), { code: 'ECONNREFUSED' });
    },
    log: (line) => failed.push(line),
  });
  assert.equal(code, 1);
  assert.deepEqual(JSON.parse(failed[0]), { event: `${EVENT}_failed`, code: 'ECONNREFUSED' });
  assert.doesNotMatch(failed[0], /not-a-real-password|neon\.tech/);
});

test('arguments: the owner URL file is required and nothing else is accepted', () => {
  assert.equal(parseArgs(['--owner-url-file', '/x']), '/x');
  assert.equal(parseArgs(['--owner-url-file=/y']), '/y');
  assert.throws(() => parseArgs([]), /owner-url-file-required/);
  assert.throws(() => parseArgs(['--apply']), /unknown-argument/);
});
