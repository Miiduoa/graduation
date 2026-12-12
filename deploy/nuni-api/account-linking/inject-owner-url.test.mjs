import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALLOWED_HOST,
  FETCH_TIMEOUT_MS,
  REQUIRED_ROLE,
  REQUIRED_TLS_MODE,
  TLS_MODE_ENV,
  assertTlsEnforced,
  defaultFetch,
  fetchOwnerUri,
  ownerChildEnv,
  parseOwnerRequest,
  postgresTlsClientOptions,
  readOwnerUrlFile,
  resolveOwnerUrl,
  sanitizeOwnerUrl,
  main,
} from './inject-owner-url.mjs';
import { readDatabaseRuntimeConfig } from './database-runtime-config.fixture.mjs';

const OWNER_URI = 'postgresql://neondb_owner:placeholder@ep-direct.neon.tech/nuni_database';
const OWNER_URI_SSLMODE = `${OWNER_URI}?sslmode=require&channel_binding=require`;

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
    assert.equal(spawnedEnv[TLS_MODE_ENV], REQUIRED_TLS_MODE);
    assert.equal('DATABASE_URL' in spawnedEnv, false);
    assert.equal(lines.join('\n').includes('placeholder'), false);
    assert.equal(lines.join('\n').includes(OWNER_URI), false);
  } finally {
    console.log = originalLog;
  }
});

test('sanitizeOwnerUrl strips sslmode, channel_binding and leftover query', () => {
  assert.equal(sanitizeOwnerUrl(OWNER_URI_SSLMODE), OWNER_URI);
  assert.equal(sanitizeOwnerUrl(`${OWNER_URI}?sslmode=require`), OWNER_URI);
  assert.equal(sanitizeOwnerUrl(`${OWNER_URI}?sslrootcert=/secret.pem&sslmode=verify-full`), OWNER_URI);
  assert.equal(sanitizeOwnerUrl(OWNER_URI), OWNER_URI);
  assert.throws(() => sanitizeOwnerUrl('postgresql://neondb_owner:x@ep-xxx-pooler.neon.tech/nuni_database?sslmode=require'), /owner-url-must-be-direct/);
  assert.equal(sanitizeOwnerUrl(OWNER_URI_SSLMODE).includes('sslmode'), false);
  assert.equal(sanitizeOwnerUrl(OWNER_URI_SSLMODE).includes('channel_binding'), false);
});

test('API config parser rejects sslmode in DATABASE_URL; sanitized URL plus verify-full is accepted', () => {
  const options = { isProduction: true, component: 'migrate', allowEmbedded: false };
  const poolEnv = {
    DATABASE_APPLICATION_NAME: 'nuni-288-migrate',
    DATABASE_POOL_MAX: '1',
    DATABASE_CONNECTION_TIMEOUT_MS: '5000',
    DATABASE_STATEMENT_TIMEOUT_MS: '60000',
    DATABASE_QUERY_TIMEOUT_MS: '70000',
    DATABASE_IDLE_IN_TRANSACTION_TIMEOUT_MS: '90000',
  };
  assert.throws(
    () => readDatabaseRuntimeConfig({
      DATABASE_URL: OWNER_URI_SSLMODE,
      DATABASE_TLS_MODE: 'verify-full',
      ...poolEnv,
    }, options),
    /DATABASE_URL must not set sslmode; use the dedicated DATABASE_TLS_\* settings/,
  );
  const accepted = readDatabaseRuntimeConfig({
    DATABASE_URL: sanitizeOwnerUrl(OWNER_URI_SSLMODE),
    DATABASE_TLS_MODE: REQUIRED_TLS_MODE,
    ...poolEnv,
  }, options);
  assert.equal(accepted.tlsMode, 'verify-full');
  assert.equal(accepted.pool.ssl.rejectUnauthorized, true);
  assert.equal(String(accepted.url).includes('sslmode'), false);
  assert.throws(
    () => readDatabaseRuntimeConfig({
      DATABASE_URL: sanitizeOwnerUrl(OWNER_URI_SSLMODE),
      DATABASE_TLS_MODE: 'disable',
      ...poolEnv,
    }, options),
    /Production TLS may be disabled only/,
  );
});

test('ownerChildEnv fails closed unless TLS is verify-full', () => {
  const child = ownerChildEnv({ DATABASE_TLS_MODE: 'verify-full', PGSSLMODE: 'require' }, OWNER_URI_SSLMODE);
  assert.equal(child.MIGRATION_DATABASE_URL, OWNER_URI);
  assert.equal(child.DATABASE_TLS_MODE, REQUIRED_TLS_MODE);
  assert.equal('DATABASE_URL' in child, false);
  assert.equal('PGSSLMODE' in child, false);
  assert.throws(() => ownerChildEnv({ DATABASE_TLS_MODE: 'disable' }, OWNER_URI), /tls-not-enforced/);
  assert.throws(() => ownerChildEnv({ DATABASE_TRUSTED_SIDECAR: 'true' }, OWNER_URI), /tls-not-enforced/);
  assert.throws(() => assertTlsEnforced({ DATABASE_TLS_MODE: 'disable' }), /tls-not-enforced/);
  const options = postgresTlsClientOptions(OWNER_URI_SSLMODE, {});
  assert.equal(options.connectionString, OWNER_URI);
  assert.equal(options.ssl.rejectUnauthorized, true);
  assert.equal(JSON.stringify(options).includes('placeholder'), true);
});

test('main strips sslmode from the injected URI before spawn', async () => {
  const lines = [];
  const originalLog = console.log;
  console.log = (...args) => { lines.push(args.map(String).join(' ')); };
  let spawnedEnv;
  try {
    const code = await main(['/opt/release/apply-288-grants.mjs'], {
      exists: (path) => path === '/opt/release/owner-database-url',
      readFile: () => `${OWNER_URI_SSLMODE}\n`,
    }, (_bin, argv, options) => {
      spawnedEnv = options.env;
      return { status: 0 };
    });
    assert.equal(code, 0);
    assert.equal(spawnedEnv.MIGRATION_DATABASE_URL, OWNER_URI);
    assert.equal(spawnedEnv.DATABASE_TLS_MODE, REQUIRED_TLS_MODE);
    assert.equal(String(spawnedEnv.MIGRATION_DATABASE_URL).includes('sslmode'), false);
    assert.equal(lines.join('\n').includes('sslmode'), false);
    assert.equal(lines.join('\n').includes('placeholder'), false);
  } finally {
    console.log = originalLog;
  }
});
