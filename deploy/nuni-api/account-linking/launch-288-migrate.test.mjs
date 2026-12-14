import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  DEFAULT_CHILD,
  LAUNCHER_PATH,
  MIGRATE_JS,
  NODE_GID,
  NODE_UID,
  PRINT_DROPPED_IDENTITY_FLAG,
  PREFLIGHT_TLS_FLAG,
  PROBE_ROOT_FLAG,
  PROTECTED_DIR,
  PROTECTED_OBJECT_OWNER,
  PROTECTED_OWNER,
  PROTECTED_VERIFIER,
  SECRET_PATHS,
  SOURCE_OBJECT_OWNER,
  SOURCE_OWNER,
  SOURCE_VERIFIER,
  assertDroppedPrivileges,
  assertUnreadable,
  dropAndExec,
  formatIdentity,
  loadReadDatabaseRuntimeConfig,
  main,
  protectPreloads,
  reasonCode,
  relativeImportPaths,
  resolveBinary,
  runTlsPreflight,
  sealSecretFiles,
  sourceExportsParser,
} from './launch-288-migrate.mjs';
import { readDatabaseRuntimeConfig } from './database-runtime-config.fixture.mjs';
import { assertVerifiersNotWritable } from './fly-migrate-288.mjs';

const OWNER_URI = 'postgresql://neondb_owner:placeholder@ep-direct.neon.tech/nuni_database';
const OWNER_URI_SSLMODE = `${OWNER_URI}?sslmode=require&channel_binding=require`;
const BUSYBOX_SETPRIV = '/bin/setpriv';

async function captureMain(argv, io) {
  const lines = { out: [], err: [] };
  const originalLog = console.log;
  const originalErr = console.error;
  console.log = (...args) => { lines.out.push(args.map(String).join(' ')); };
  console.error = (...args) => { lines.err.push(args.map(String).join(' ')); };
  try {
    const code = await main(argv, io);
    return { code, out: lines.out.join('\n'), err: lines.err.join('\n') };
  } finally {
    console.log = originalLog;
    console.error = originalErr;
  }
}

function alpineIo(extra = {}) {
  const state = { uid: 0, gid: 0, groups: [0] };
  return {
    getuid: () => state.uid,
    getgid: () => state.gid,
    getgroups: () => state.groups,
    setgroups: (gids) => { state.groups = gids; },
    setgid: (gid) => { state.gid = gid; },
    setuid: (uid) => { state.uid = uid; },
    which: (name) => (name === 'setpriv' ? BUSYBOX_SETPRIV : null),
    resolveOwnerUrl: async () => OWNER_URI,
    exists: () => false,
    mkdir: () => {},
    copyFile: () => {},
    chown: () => {},
    chmod: () => {},
    execPath: '/usr/local/bin/node',
    state,
    ...extra,
  };
}

test('protected dest is a root-owned dir, not the Fly 1000:1000 file-local paths', () => {
  assert.equal(PROTECTED_DIR, '/opt/release/root-readonly');
  assert.equal(PROTECTED_OWNER, '/opt/release/root-readonly/verify-288-owner.mjs');
  assert.equal(PROTECTED_VERIFIER, '/opt/release/root-readonly/verify-migration-session.mjs');
  assert.equal(PROTECTED_OBJECT_OWNER, '/opt/release/root-readonly/object-owner-287289.mjs');
  assert.equal(SOURCE_OWNER, '/opt/release/verify-288-owner.mjs');
  assert.equal(SOURCE_VERIFIER, '/opt/release/verify-migration-session.mjs');
  assert.equal(SOURCE_OBJECT_OWNER, '/opt/release/object-owner-287289.mjs');
  assert.equal(LAUNCHER_PATH, '/opt/release/launch-288-migrate.mjs');
  assert.notEqual(PROTECTED_OWNER, SOURCE_OWNER);
  assert.notEqual(PROTECTED_VERIFIER, SOURCE_VERIFIER);
  assert.deepEqual(DEFAULT_CHILD, ['/opt/release/fly-migrate-288.mjs']);
  assert.deepEqual(SECRET_PATHS, [
    '/opt/release/owner-database-url',
    '/opt/release/neon-api-token',
  ]);
  assert.equal(NODE_UID, 1000);
  assert.equal(NODE_GID, 1000);
  const source = readFileSync(new URL('./launch-288-migrate.mjs', import.meta.url), 'utf8');
  assert.equal(source.includes("from './inject-owner-url.mjs'"), false);
  assert.equal(source.includes("import('./inject-owner-url.mjs')"), true);
  assert.equal(MIGRATE_JS, '/app/apps/api/dist/migrate.js');
  assert.equal(source.includes('/app/apps/api/dist/database-runtime-config.js'), false);
  assert.equal(source.includes('API_RUNTIME_CONFIG_MODULE'), false);
});

test('protectPreloads copies uid-1000 file-local files then chown root:root chmod 0444', () => {
  const ops = [];
  const dests = protectPreloads({
    mkdir: (dir, opts) => ops.push(['mkdir', dir, opts]),
    copyFile: (from, to) => ops.push(['copy', from, to]),
    chown: (path, uid, gid) => ops.push(['chown', path, uid, gid]),
    chmod: (path, mode) => ops.push(['chmod', path, mode]),
  });
  assert.deepEqual(dests, [PROTECTED_OWNER, PROTECTED_VERIFIER]);
  assert.deepEqual(ops[0], ['mkdir', PROTECTED_DIR, { recursive: true, mode: 0o755 }]);
  assert.ok(ops.some((row) => row[0] === 'copy' && row[1] === SOURCE_OWNER && row[2] === PROTECTED_OWNER));
  assert.ok(ops.some((row) => row[0] === 'copy' && row[1] === SOURCE_VERIFIER && row[2] === PROTECTED_VERIFIER));
  assert.ok(ops.some((row) => row[0] === 'chown' && row[1] === PROTECTED_DIR && row[2] === 0 && row[3] === 0));
  assert.ok(ops.some((row) => row[0] === 'chown' && row[1] === PROTECTED_OWNER && row[2] === 0 && row[3] === 0));
  assert.ok(ops.some((row) => row[0] === 'chown' && row[1] === PROTECTED_VERIFIER && row[2] === 0 && row[3] === 0));
  assert.ok(ops.some((row) => row[0] === 'chmod' && row[1] === PROTECTED_OWNER && row[2] === 0o444));
  assert.ok(ops.some((row) => row[0] === 'chmod' && row[1] === PROTECTED_VERIFIER && row[2] === 0o444));
  assert.equal(ops.some((row) => row[0] === 'copy' && row[1] === SOURCE_OBJECT_OWNER), false);
});

test('protectPreloads copies the 287289 object-owner preload when that file-local is present', () => {
  const ops = [];
  const dests = protectPreloads({
    mkdir: (dir, opts) => ops.push(['mkdir', dir, opts]),
    copyFile: (from, to) => ops.push(['copy', from, to]),
    chown: (path, uid, gid) => ops.push(['chown', path, uid, gid]),
    chmod: (path, mode) => ops.push(['chmod', path, mode]),
    exists: (path) => path === SOURCE_OBJECT_OWNER,
  });
  assert.deepEqual(dests, [PROTECTED_OWNER, PROTECTED_VERIFIER, PROTECTED_OBJECT_OWNER]);
  assert.ok(ops.some((row) => row[0] === 'copy' && row[1] === SOURCE_OBJECT_OWNER && row[2] === PROTECTED_OBJECT_OWNER));
  assert.ok(ops.some((row) => row[0] === 'chown' && row[1] === PROTECTED_OBJECT_OWNER && row[2] === 0 && row[3] === 0));
  assert.ok(ops.some((row) => row[0] === 'chmod' && row[1] === PROTECTED_OBJECT_OWNER && row[2] === 0o444));
  assert.equal(ops.every((row) => !String(row).includes('postgresql://')), true);
});

test('uid-1000-owned 0644 copies fail the writable check until chmod 0444', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nuni-288-launcher-'));
  const fromOwner = join(dir, 'verify-288-owner.mjs');
  const fromVerifier = join(dir, 'verify-migration-session.mjs');
  writeFileSync(fromOwner, 'export {}\n');
  writeFileSync(fromVerifier, 'export {}\n');
  chmodSync(fromOwner, 0o644);
  chmodSync(fromVerifier, 0o644);
  assert.throws(
    () => assertVerifiersNotWritable([fromOwner, fromVerifier]),
    /verifier-is-writable/,
  );
  const destDir = join(dir, 'root-readonly');
  const toOwner = join(destDir, 'verify-288-owner.mjs');
  const toVerifier = join(destDir, 'verify-migration-session.mjs');
  protectPreloads({
    destDir,
    sources: [
      { from: fromOwner, to: toOwner },
      { from: fromVerifier, to: toVerifier },
    ],
    chown: () => {
      /* test process is not root; chmod 0444 still makes W_OK fail for this uid */
    },
  });
  if (process.getuid() !== 0) {
    assertVerifiersNotWritable([toOwner, toVerifier]);
  }
});

test('launcher-not-root fails closed with a non-secret reason and does not exec migrate', async () => {
  let spawned = false;
  const { code, err, out } = await captureMain(DEFAULT_CHILD, {
    getuid: () => 1000,
    spawn: () => {
      spawned = true;
      return { status: 0 };
    },
    mkdir: () => {},
    copyFile: () => {},
    chown: () => {},
    chmod: () => {},
  });
  assert.equal(code, 1);
  assert.equal(spawned, false);
  assert.equal(err, JSON.stringify({
    event: 'migration.job.precondition_failed',
    reason: 'launcher-not-root',
  }));
  assert.match(out, /"event":"migration.job.exit"/);
  assert.equal(out.includes('placeholder'), false);
});

test('BusyBox setpriv present is not used; Node spawn uses uid/gid after setgroups', () => {
  const io = alpineIo();
  assert.equal(io.which('setpriv'), BUSYBOX_SETPRIV);
  const spawned = [];
  const result = dropAndExec(DEFAULT_CHILD, {
    ...io,
    spawn: (bin, argv, options) => {
      spawned.push({ bin, argv, options, groups: [...io.state.groups] });
      return { status: 0 };
    },
  });
  assert.equal(result.status, 0);
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].bin, '/usr/local/bin/node');
  assert.deepEqual(spawned[0].argv, DEFAULT_CHILD);
  assert.equal(spawned[0].options.uid, NODE_UID);
  assert.equal(spawned[0].options.gid, NODE_GID);
  assert.deepEqual(spawned[0].groups, []);
  assert.equal(io.state.uid, 0);
  assert.equal(JSON.stringify(spawned[0]).includes('setpriv'), false);
  assert.equal(JSON.stringify(spawned[0]).includes('reuid'), false);
  assert.notEqual(spawned[0].bin, BUSYBOX_SETPRIV);
});

test('as root, launcher protects preloads then Node-drops before migrate only', async () => {
  const spawned = [];
  const protectedOps = [];
  const io = alpineIo({
    spawn: (bin, argv, options) => {
      spawned.push([bin, argv, options]);
      return { status: 0 };
    },
    mkdir: (dir) => protectedOps.push(['mkdir', dir]),
    copyFile: (from, to) => protectedOps.push(['copy', from, to]),
    chown: (path, uid, gid) => protectedOps.push(['chown', path, uid, gid]),
    chmod: (path, mode) => protectedOps.push(['chmod', path, mode]),
  });
  const { code, err, out } = await captureMain(DEFAULT_CHILD, io);
  assert.equal(code, 0);
  assert.equal(err, '');
  assert.ok(protectedOps.some((row) => row[0] === 'chown' && row[2] === 0 && row[3] === 0));
  assert.ok(protectedOps.some((row) => row[0] === 'chmod' && row[2] === 0o444));
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0][0], '/usr/local/bin/node');
  assert.deepEqual(spawned[0][1], DEFAULT_CHILD);
  assert.equal(spawned[0][2].uid, NODE_UID);
  assert.equal(spawned[0][2].gid, NODE_GID);
  assert.equal(spawned[0][2].env.MIGRATION_DATABASE_URL, OWNER_URI);
  assert.equal(spawned[0][2].env.DATABASE_TLS_MODE, 'verify-full');
  assert.equal('DATABASE_URL' in spawned[0][2].env, false);
  assert.equal(JSON.stringify(spawned[0][1]).includes('postgresql'), false);
  assert.equal(JSON.stringify(spawned[0]).includes('setpriv'), false);
  assert.equal(err.includes('placeholder'), false);
  assert.equal(out.includes('placeholder'), false);
});

test('Node drop path success: setgroups then spawn execPath with uid/gid', () => {
  const io = alpineIo();
  let spawnedGroups;
  const result = dropAndExec(DEFAULT_CHILD, {
    ...io,
    spawn: (bin, argv, options) => {
      spawnedGroups = [...io.state.groups];
      assert.equal(bin, '/usr/local/bin/node');
      assert.equal(options.uid, NODE_UID);
      assert.equal(options.gid, NODE_GID);
      return { status: 0, argv };
    },
  });
  assert.equal(result.status, 0);
  assert.deepEqual(io.state.groups, []);
  assert.deepEqual(spawnedGroups, []);
});

test('setgroups failure stops without spawning migrate', () => {
  let spawned = false;
  assert.throws(
    () => dropAndExec(DEFAULT_CHILD, {
      setgroups: () => { throw new Error('EPERM'); },
      spawn: () => {
        spawned = true;
        return { status: 0 };
      },
    }),
    /privilege-drop-failed/,
  );
  assert.equal(spawned, false);
});

test('spawn error is privilege-drop-failed and does not look like migrate success', async () => {
  let spawned = 0;
  const { code, err, out } = await captureMain(DEFAULT_CHILD, alpineIo({
    spawn: () => {
      spawned += 1;
      return { error: Object.assign(new Error('EPERM'), { code: 'EPERM' }), status: null };
    },
  }));
  assert.equal(spawned, 1);
  assert.equal(code, 1);
  assert.equal(err, JSON.stringify({
    event: 'migration.job.precondition_failed',
    reason: 'privilege-drop-failed',
  }));
  assert.match(out, /"event":"migration.job.exit"/);
  assert.equal(err.includes('EPERM'), false);
  assert.equal(out.includes('placeholder'), false);
});

test('missing setgroups is fail-closed and does not use su-exec', () => {
  let spawned = false;
  assert.throws(
    () => dropAndExec(DEFAULT_CHILD, {
      which: (name) => (name === 'su-exec' ? '/sbin/su-exec' : name === 'setpriv' ? BUSYBOX_SETPRIV : null),
      setgroups: undefined,
      spawn: (bin) => {
        spawned = bin;
        return { status: 0 };
      },
    }),
    /privilege-drop-failed/,
  );
  assert.equal(spawned, false);
});

test('su-exec is ignored; Node spawn uses uid/gid after setgroups', () => {
  const state = { groups: [0] };
  const spawned = [];
  dropAndExec(DEFAULT_CHILD, {
    which: (name) => (name === 'su-exec' ? '/sbin/su-exec' : name === 'setpriv' ? BUSYBOX_SETPRIV : null),
    setgroups: (gids) => { state.groups = gids; },
    spawn: (bin, argv, options) => {
      spawned.push([bin, argv, options, [...state.groups]]);
      return { status: 0 };
    },
    execPath: '/usr/local/bin/node',
  });
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0][0], '/usr/local/bin/node');
  assert.deepEqual(spawned[0][1], DEFAULT_CHILD);
  assert.equal(spawned[0][2].uid, NODE_UID);
  assert.equal(spawned[0][2].gid, NODE_GID);
  assert.deepEqual(spawned[0][3], []);
  assert.notEqual(spawned[0][0], '/sbin/su-exec');
});

test('child post-check failure: dropped identity must be uid 1000 gid 1000 groups empty or [1000]', async () => {
  const { code, err, out } = await captureMain([PRINT_DROPPED_IDENTITY_FLAG], {
    getuid: () => 0,
    getgid: () => 0,
    getgroups: () => [0],
  });
  assert.equal(code, 1);
  assert.equal(err, JSON.stringify({
    event: 'migration.job.precondition_failed',
    reason: 'privilege-drop-failed',
  }));
  assert.equal(out.includes('probe.dropped'), false);
  assertDroppedPrivileges({
    getuid: () => 1000,
    getgid: () => 1000,
    getgroups: () => [],
  });
  assertDroppedPrivileges({
    getuid: () => 1000,
    getgid: () => 1000,
    getgroups: () => [1000],
  });
  assert.throws(
    () => assertDroppedPrivileges({
      getuid: () => 1000,
      getgid: () => 1000,
      getgroups: () => [0, 1000],
    }),
    /privilege-drop-failed/,
  );
});

test('dropped child prints labeled uid/gid/groups after self-check', async () => {
  const { code, err, out } = await captureMain([PRINT_DROPPED_IDENTITY_FLAG], {
    getuid: () => NODE_UID,
    getgid: () => NODE_GID,
    getgroups: () => [],
  });
  assert.equal(code, 0);
  assert.equal(err, '');
  assert.equal(out, 'probe.dropped uid=1000 gid=1000 groups= getgroups=');
  assert.equal(out.includes('migration.job.exit'), false);
});

test('probe-root prints root identity then uses the same Node drop path', async () => {
  const spawned = [];
  const { code, err, out } = await captureMain([PROBE_ROOT_FLAG], alpineIo({
    spawn: (bin, argv, options) => {
      spawned.push({ bin, argv, options });
      return { status: 0 };
    },
  }));
  assert.equal(code, 0, err);
  assert.equal(err, '');
  assert.match(out, /^probe\.root uid=0 gid=0 groups=0 getgroups=0$/m);
  assert.equal(out.includes('migration.job.exit'), false);
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0].bin, '/usr/local/bin/node');
  assert.deepEqual(spawned[0].argv, [LAUNCHER_PATH, PRINT_DROPPED_IDENTITY_FLAG, PREFLIGHT_TLS_FLAG]);
  assert.equal(spawned[0].options.uid, NODE_UID);
  assert.equal(spawned[0].options.gid, NODE_GID);
  assert.equal(JSON.stringify(spawned[0]).includes('setpriv'), false);
  assert.equal(formatIdentity('dropped', {
    getuid: () => 1000,
    getgid: () => 1000,
    getgroups: () => [1000],
  }), 'probe.dropped uid=1000 gid=1000 groups=1000 getgroups=1000');
});

test('probe-root drop failure emits privilege-drop-failed without secrets', async () => {
  const { code, err, out } = await captureMain([PROBE_ROOT_FLAG], alpineIo({
    spawn: () => ({ error: new Error('spawn failed'), status: null }),
  }));
  assert.equal(code, 1);
  assert.equal(err, JSON.stringify({
    event: 'migration.job.precondition_failed',
    reason: 'privilege-drop-failed',
  }));
  assert.match(out, /probe\.root uid=0 gid=0/);
  assert.equal(out.includes('placeholder'), false);
  assert.equal(err.includes('spawn failed'), false);
});

test('secret file is sealed before Node spawn with uid/gid', async () => {
  const order = [];
  const io = alpineIo({
    secretPaths: ['/opt/release/owner-database-url'],
    exists: (path) => path === '/opt/release/owner-database-url',
    chmod: (path, mode) => {
      order.push(['chmod', path, mode]);
    },
    spawn: (_bin, argv, options) => {
      order.push(['spawn', argv, options.uid, options.gid]);
      assert.equal(options.env.MIGRATION_DATABASE_URL, OWNER_URI);
      assert.equal(options.env.DATABASE_TLS_MODE, 'verify-full');
      assert.equal(JSON.stringify(argv).includes('postgresql'), false);
      return { status: 0 };
    },
  });
  const { code, err, out } = await captureMain(DEFAULT_CHILD, io);
  assert.equal(code, 0, err);
  assert.ok(order.some((row) => row[0] === 'chmod' && row[1] === '/opt/release/owner-database-url' && row[2] === 0o000));
  const chmodAt = order.findIndex((row) => row[0] === 'chmod' && row[2] === 0o000);
  const spawnAt = order.findIndex((row) => row[0] === 'spawn');
  assert.ok(chmodAt >= 0 && spawnAt > chmodAt);
  assert.equal(order[spawnAt][2], NODE_UID);
  assert.equal(order[spawnAt][3], NODE_GID);
  assert.deepEqual(order[spawnAt][1], DEFAULT_CHILD);
  assert.equal(err.includes('placeholder'), false);
  assert.equal(out.includes('placeholder'), false);
  assert.equal(out.includes(OWNER_URI), false);
});

test('sealSecretFiles chmods 0o000 and assertUnreadable fails closed when still readable', () => {
  const ops = [];
  const sealed = sealSecretFiles(['/opt/release/owner-database-url', '/opt/release/neon-api-token'], {
    exists: () => true,
    chmod: (path, mode) => ops.push([path, mode]),
  });
  assert.deepEqual(sealed, ['/opt/release/owner-database-url', '/opt/release/neon-api-token']);
  assert.deepEqual(ops, [
    ['/opt/release/owner-database-url', 0o000],
    ['/opt/release/neon-api-token', 0o000],
  ]);
  assert.throws(
    () => assertUnreadable(['/tmp/readable'], { access: () => {} }),
    /secret-still-readable/,
  );
});

test('launcher strips sslmode before Node-drop and refuses unverified TLS', async () => {
  const spawned = [];
  const io = alpineIo({
    resolveOwnerUrl: async () => OWNER_URI_SSLMODE,
    spawn: (_bin, argv, options) => {
      spawned.push(options.env);
      return { status: 0 };
    },
  });
  const { code, err, out } = await captureMain(DEFAULT_CHILD, io);
  assert.equal(code, 0, err);
  assert.equal(spawned[0].MIGRATION_DATABASE_URL, OWNER_URI);
  assert.equal(spawned[0].DATABASE_TLS_MODE, 'verify-full');
  assert.equal(String(spawned[0].MIGRATION_DATABASE_URL).includes('sslmode'), false);
  assert.equal(err.includes('placeholder'), false);
  assert.equal(out.includes('sslmode'), false);

  const refused = await captureMain(DEFAULT_CHILD, alpineIo({
    env: { DATABASE_TLS_MODE: 'disable' },
    spawn: () => ({ status: 0 }),
  }));
  assert.equal(refused.code, 1);
  assert.match(refused.err, /tls-not-enforced/);
  assert.equal(refused.err.includes('placeholder'), false);
});

test('API Dockerfile and tsup emit migrate.js plus ESM chunks, not database-runtime-config.js', async () => {
  const dockerfile = readFileSync(new URL('./testdata/apps-api-Dockerfile', import.meta.url), 'utf8');
  assert.match(dockerfile, /COPY --from=build \/app\/apps\/api\/dist \.\/apps\/api\/dist/);
  assert.match(dockerfile, /CMD \["node", "apps\/api\/dist\/index\.js"\]/);
  assert.equal(dockerfile.includes('database-runtime-config'), false);
  assert.match(dockerfile, /WORKDIR \/app/);

  const tsup = readFileSync(new URL('./testdata/apps-api-tsup.config.ts', import.meta.url), 'utf8');
  assert.match(tsup, /src\/migrate\.ts/);
  assert.match(tsup, /format:\s*\["esm"\]/);
  assert.match(tsup, /outDir:\s*"dist"/);
  assert.equal(tsup.includes('database-runtime-config'), false);

  const migrateSource = readFileSync(new URL('./testdata/api-dist-split/migrate.js', import.meta.url), 'utf8');
  const chunkUrl = new URL('./testdata/api-dist-split/chunk-4S45VAVE.js', import.meta.url);
  const chunkSource = readFileSync(chunkUrl, 'utf8');
  const migrateJs = fileURLToPath(new URL('./testdata/api-dist-split/migrate.js', import.meta.url));
  const chunkJs = fileURLToPath(chunkUrl);
  assert.equal(sourceExportsParser(migrateSource), false);
  assert.equal(sourceExportsParser(chunkSource), true);
  assert.deepEqual(relativeImportPaths(migrateSource, migrateJs), [chunkJs]);

  const imported = [];
  const read = await loadReadDatabaseRuntimeConfig({
    migrateJs,
    importModule: async (href) => {
      imported.push(href);
      return import(href);
    },
  });
  assert.equal(typeof read, 'function');
  assert.equal(imported.some((href) => href.includes('migrate.js')), false);
  assert.equal(imported.some((href) => href.includes('chunk-4S45VAVE.js')), true);
  const accepted = read({
    DATABASE_URL: 'postgresql://neondb_owner:x@ep-direct.neon.tech/nuni_database',
    DATABASE_TLS_MODE: 'verify-full',
  }, { isProduction: true, component: 'migrate' });
  assert.equal(accepted.tlsMode, 'verify-full');
  assert.equal(accepted.pool.ssl.rejectUnauthorized, true);

  await runTlsPreflight({ migrateJs });

  await assert.rejects(
    () => loadReadDatabaseRuntimeConfig({
      migrateJs: join(dirname(migrateJs), 'missing-migrate.js'),
    }),
    { message: 'tls-config-parser-unavailable' },
  );
  await assert.rejects(
    () => loadReadDatabaseRuntimeConfig({
      migrateJs,
      importModule: async () => ({}),
    }),
    { message: 'tls-config-parser-unavailable' },
  );
});

test('probe-root preflight runs the API parser dry and fails closed on sslmode acceptance', async () => {
  const { code, err, out } = await captureMain(
    [PRINT_DROPPED_IDENTITY_FLAG, PREFLIGHT_TLS_FLAG],
    {
      getuid: () => NODE_UID,
      getgid: () => NODE_GID,
      getgroups: () => [],
      loadConfig: async () => ({ readDatabaseRuntimeConfig }),
    },
  );
  assert.equal(code, 0, err);
  assert.match(out, /probe\.dropped uid=1000 gid=1000/);
  assert.match(out, /probe\.tls-config ok/);
  assert.equal(out.includes('postgresql://'), false);
  assert.equal(err, '');

  const missing = await captureMain(
    [PRINT_DROPPED_IDENTITY_FLAG, PREFLIGHT_TLS_FLAG],
    {
      getuid: () => NODE_UID,
      getgid: () => NODE_GID,
      getgroups: () => [],
      loadConfig: async () => { throw new Error('ENOENT'); },
    },
  );
  assert.equal(missing.code, 1);
  assert.match(missing.err, /tls-config-parser-unavailable/);
  assert.equal(missing.err.includes('ENOENT'), false);

  await assert.rejects(
    () => runTlsPreflight({
      loadConfig: async () => ({
        readDatabaseRuntimeConfig() {
          return { tlsMode: 'verify-full', pool: { ssl: { rejectUnauthorized: true } } };
        },
      }),
    }),
    /tls-config-accepted-sslmode/,
  );
});

test('probe-root keeps child tls-config-parser-unavailable and does not re-wrap as privilege-drop-failed', async () => {
  const { code, err, out } = await captureMain([PROBE_ROOT_FLAG], alpineIo({
    spawn: () => ({ status: 1 }),
  }));
  assert.equal(code, 1);
  assert.equal(err.includes('privilege-drop-failed'), false);
  assert.equal(err.includes('precondition_failed'), false);
  assert.match(out, /probe\.root uid=0 gid=0/);
  assert.equal(out.includes('placeholder'), false);

  const child = await captureMain(
    [PRINT_DROPPED_IDENTITY_FLAG, PREFLIGHT_TLS_FLAG],
    {
      getuid: () => NODE_UID,
      getgid: () => NODE_GID,
      getgroups: () => [],
      loadConfig: async () => { throw new Error('Cannot find module'); },
    },
  );
  assert.equal(child.code, 1);
  assert.equal(child.err, JSON.stringify({
    event: 'migration.job.precondition_failed',
    reason: 'tls-config-parser-unavailable',
  }));
  assert.equal(child.err.includes('Cannot find module'), false);
  assert.equal(child.err.includes('privilege-drop-failed'), false);
  assert.match(child.out, /probe\.dropped uid=1000 gid=1000/);
});

test('reason codes never echo paths or URIs', () => {
  assert.equal(reasonCode(new Error('launcher-not-root')), 'launcher-not-root');
  assert.equal(reasonCode(new Error('tls-not-enforced')), 'tls-not-enforced');
  assert.equal(
    reasonCode(Object.assign(new Error('EACCES: /opt/release/owner-database-url'), { code: 'EACCES' })),
    'preload-protect-failed',
  );
  assert.equal(reasonCode(new Error('postgresql://neondb_owner:placeholder@host/db')), 'precondition-failed');
  assert.equal(resolveBinary('../setpriv'), null);
});
