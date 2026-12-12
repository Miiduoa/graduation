import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALLOWED_HOST,
  FETCH_TIMEOUT_MS,
  REQUIRED_ROLE,
  defaultFetch,
  fetchOwnerUri,
  parseOwnerRequest,
  readOwnerUrlFile,
  resolveOwnerUrl,
  main,
} from './inject-owner-url.mjs';

const OWNER_URI = 'postgresql://neondb_owner:placeholder@ep-direct.neon.tech/nuni_database';

test('readOwnerUrlFile accepts a direct URI and refuses pooler', () => {
  assert.equal(readOwnerUrlFile('x', () => `${OWNER_URI}\n`), OWNER_URI);
  assert.throws(
    () => readOwnerUrlFile('x', () => 'postgresql://neondb_owner:placeholder@ep-xxx-pooler.neon.tech/nuni_database'),
    /owner-url-must-be-direct/,
  );
  assert.throws(() => readOwnerUrlFile('x', () => 'not-a-url'), /owner-url-invalid/);
});

test('parseOwnerRequest pins neondb_owner, console.neon.tech, and no secrets', () => {
  const spec = parseOwnerRequest(JSON.stringify({
    projectId: 'proj',
    branchId: 'br-main',
    databaseName: 'nuni_database',
    roleName: REQUIRED_ROLE,
  }));
  assert.equal(spec.host, ALLOWED_HOST);
  assert.equal(spec.roleName, REQUIRED_ROLE);
  assert.equal(spec.pooled, false);
  assert.throws(
    () => parseOwnerRequest(JSON.stringify({
      projectId: 'proj', branchId: 'br', databaseName: 'nuni_database', roleName: 'nuni_migrator',
    })),
    /owner-request-role/,
  );
  assert.throws(
    () => parseOwnerRequest(JSON.stringify({
      projectId: 'proj', branchId: 'br', databaseName: 'nuni_database',
      roleName: REQUIRED_ROLE, uri: OWNER_URI,
    })),
    /owner-request-must-not-contain-secrets/,
  );
  assert.throws(
    () => parseOwnerRequest(JSON.stringify({
      projectId: 'proj', branchId: 'br', databaseName: 'nuni_database',
      roleName: REQUIRED_ROLE, host: 'evil.example',
    })),
    /owner-request-host/,
  );
});

test('fetchOwnerUri requests pooled=false and never returns pooler URIs', async () => {
  const seen = [];
  const uri = await fetchOwnerUri(
    {
      host: ALLOWED_HOST,
      projectId: 'proj',
      branchId: 'br-main',
      databaseName: 'nuni_database',
      roleName: REQUIRED_ROLE,
    },
    'neon-token-placeholder',
    async (request) => {
      seen.push(request);
      return { uri: OWNER_URI };
    },
  );
  assert.equal(uri, OWNER_URI);
  assert.equal(seen.length, 1);
  assert.equal(seen[0].host, ALLOWED_HOST);
  assert.match(seen[0].path, /role_name=neondb_owner/);
  assert.match(seen[0].path, /pooled=false/);
  assert.match(seen[0].path, /branch_id=br-main/);
  await assert.rejects(
    () => fetchOwnerUri(
      {
        host: ALLOWED_HOST, projectId: 'p', branchId: 'b',
        databaseName: 'nuni_database', roleName: REQUIRED_ROLE,
      },
      't',
      async () => ({ uri: 'postgresql://neondb_owner:x@ep-xxx-pooler.neon.tech/nuni_database' }),
    ),
    /owner-url-must-be-direct/,
  );
});

test('resolveOwnerUrl prefers the injected URI file and otherwise fetches Neon', async () => {
  const fromFile = await resolveOwnerUrl({
    exists: (path) => path === '/opt/release/owner-database-url',
    readFile: () => OWNER_URI,
    fetchImpl: async () => { throw new Error('should-not-fetch'); },
  });
  assert.equal(fromFile, OWNER_URI);

  const fromNeon = await resolveOwnerUrl({
    exists: (path) => path !== '/opt/release/owner-database-url',
    readFile: (path) => {
      if (path === '/opt/release/neon-api-token') return 'neon-token-placeholder\n';
      return JSON.stringify({
        projectId: 'proj', branchId: 'br', databaseName: 'nuni_database', roleName: REQUIRED_ROLE,
      });
    },
    fetchImpl: async () => ({ uri: OWNER_URI }),
  });
  assert.equal(fromNeon, OWNER_URI);

  await assert.rejects(
    () => resolveOwnerUrl({ exists: () => false, readFile: () => '', fetchImpl: async () => ({}) }),
    /owner-url-missing/,
  );
});

test('defaultFetch times out the Neon GET and does not hang', async () => {
  assert.equal(FETCH_TIMEOUT_MS, 15_000);
  const seen = [];
  await assert.rejects(
    () => defaultFetch({
      host: ALLOWED_HOST,
      path: '/api/v2/projects/proj/connection_uri',
      token: 'neon-token-placeholder',
      timeoutMs: 5,
      requestImpl: (options) => {
        seen.push(options);
        const fake = {
          destroyed: false,
          on(event, handler) {
            if (event === 'timeout') queueMicrotask(handler);
            return fake;
          },
          destroy() { fake.destroyed = true; },
          end() {},
        };
        return fake;
      },
    }),
    /neon-connection-uri-timeout/,
  );
  assert.equal(seen.length, 1);
  assert.equal(seen[0].timeout, 5);
  assert.equal(seen[0].hostname, ALLOWED_HOST);
  assert.equal(String(seen[0].headers.Authorization).includes('placeholder'), true);
});

test('main never prints the URI or token and does not use inherited DATABASE_URL', async () => {
  const lines = [];
  const originalLog = console.log;
  console.log = (...args) => { lines.push(args.map(String).join(' ')); };
  let spawnedEnv;
  try {
    const code = await main(['/opt/release/fly-migrate-288.mjs'], {
      exists: () => false,
      readFile: () => '',
    }, (_bin, argv, options) => {
      spawnedEnv = options.env;
      return { status: 0 };
    });
    assert.equal(code, 1);
    const joined = lines.join('\n');
    assert.match(joined, /owner-url-missing/);
    assert.equal(joined.includes('placeholder'), false);
    assert.equal(joined.includes('postgresql://'), false);
    assert.equal(spawnedEnv, undefined);

    const ok = await main(['/opt/release/fly-migrate-288.mjs'], {
      exists: (path) => path === '/opt/release/owner-database-url',
      readFile: () => OWNER_URI,
    }, (_bin, argv, options) => {
      spawnedEnv = options.env;
      assert.deepEqual(argv, ['/opt/release/fly-migrate-288.mjs']);
      return { status: 0 };
    });
    assert.equal(ok, 0);
    assert.equal(spawnedEnv.MIGRATION_DATABASE_URL, OWNER_URI);
    assert.equal('DATABASE_URL' in spawnedEnv, false);
    assert.equal(lines.join('\n').includes('placeholder'), false);
    assert.equal(lines.join('\n').includes(OWNER_URI), false);
  } finally {
    console.log = originalLog;
  }
});
