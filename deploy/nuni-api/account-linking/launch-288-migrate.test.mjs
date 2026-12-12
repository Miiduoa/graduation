import assert from 'node:assert/strict';
import { chmodSync, constants, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  DEFAULT_CHILD,
  NODE_GID,
  NODE_UID,
  PROTECTED_DIR,
  PROTECTED_OWNER,
  PROTECTED_VERIFIER,
  SECRET_PATHS,
  SOURCE_OWNER,
  SOURCE_VERIFIER,
  assertDroppedPrivileges,
  assertUnreadable,
  dropAndExec,
  main,
  protectPreloads,
  reasonCode,
  resolveBinary,
  sealSecretFiles,
} from './launch-288-migrate.mjs';
import { assertVerifiersNotWritable } from './fly-migrate-288.mjs';

const OWNER_URI = 'postgresql://neondb_owner:placeholder@ep-direct.neon.tech/nuni_database';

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
    which: () => null,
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
  assert.equal(SOURCE_OWNER, '/opt/release/verify-288-owner.mjs');
  assert.equal(SOURCE_VERIFIER, '/opt/release/verify-migration-session.mjs');
  assert.notEqual(PROTECTED_OWNER, SOURCE_OWNER);
  assert.notEqual(PROTECTED_VERIFIER, SOURCE_VERIFIER);
  assert.deepEqual(DEFAULT_CHILD, ['/opt/release/fly-migrate-288.mjs']);
  assert.deepEqual(SECRET_PATHS, [
    '/opt/release/owner-database-url',
    '/opt/release/neon-api-token',
  ]);
  assert.equal(NODE_UID, 1000);
  assert.equal(NODE_GID, 1000);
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

test('as root, launcher protects preloads then drops via setpriv before migrate only', async () => {
  const spawned = [];
  const protectedOps = [];
  const { code, err, out } = await captureMain(DEFAULT_CHILD, {
    getuid: () => 0,
    which: (name) => (name === 'setpriv' ? '/usr/bin/setpriv' : null),
    resolveOwnerUrl: async () => OWNER_URI,
    exists: () => false,
    spawn: (bin, argv, options) => {
      spawned.push([bin, argv, options.env]);
      return { status: 0 };
    },
    mkdir: (dir) => protectedOps.push(['mkdir', dir]),
    copyFile: (from, to) => protectedOps.push(['copy', from, to]),
    chown: (path, uid, gid) => protectedOps.push(['chown', path, uid, gid]),
    chmod: (path, mode) => protectedOps.push(['chmod', path, mode]),
    execPath: '/usr/local/bin/node',
  });
  assert.equal(code, 0);
  assert.equal(err, '');
  assert.ok(protectedOps.some((row) => row[0] === 'chown' && row[2] === 0 && row[3] === 0));
  assert.ok(protectedOps.some((row) => row[0] === 'chmod' && row[2] === 0o444));
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0][0], '/usr/bin/setpriv');
  assert.deepEqual(spawned[0][1], [
    '--reuid=1000',
    '--regid=1000',
    '--clear-groups',
    '--no-new-privs',
    '/usr/local/bin/node',
    '/opt/release/fly-migrate-288.mjs',
  ]);
  assert.equal(spawned[0][2].MIGRATION_DATABASE_URL, OWNER_URI);
  assert.equal('DATABASE_URL' in spawned[0][2], false);
  assert.equal(JSON.stringify(spawned[0][1]).includes('postgresql'), false);
  assert.equal(err.includes('placeholder'), false);
  assert.equal(out.includes('placeholder'), false);
});

test('Alpine-without-setpriv path uses setuid with uid/gid/groups checks', () => {
  const io = alpineIo();
  let spawnedUid;
  const result = dropAndExec(DEFAULT_CHILD, {
    ...io,
    spawn: (_bin, argv) => {
      spawnedUid = io.state.uid;
      assert.equal(io.state.gid, NODE_GID);
      assert.deepEqual(io.state.groups, []);
      return { status: 0, argv };
    },
  });
  assert.equal(result.status, 0);
  assert.equal(io.state.gid, NODE_GID);
  assert.equal(io.state.uid, NODE_UID);
  assert.equal(spawnedUid, NODE_UID);
  assert.deepEqual(io.state.groups, []);
});

test('setgroups failure stops without spawning migrate', () => {
  let spawned = false;
  assert.throws(
    () => dropAndExec(DEFAULT_CHILD, {
      which: () => null,
      setgroups: () => { throw new Error('EPERM'); },
      setgid: () => {},
      setuid: () => {},
      spawn: () => {
        spawned = true;
        return { status: 0 };
      },
    }),
    /privilege-drop-failed/,
  );
  assert.equal(spawned, false);
});

test('setgid failure stops without spawning migrate', () => {
  let spawned = false;
  assert.throws(
    () => dropAndExec(DEFAULT_CHILD, {
      which: () => null,
      setgroups: () => {},
      setgid: () => { throw new Error('EPERM'); },
      setuid: () => {},
      spawn: () => {
        spawned = true;
        return { status: 0 };
      },
    }),
    /privilege-drop-failed/,
  );
  assert.equal(spawned, false);
});

test('missing setgroups is fail-closed and does not use su-exec', () => {
  let spawned = false;
  assert.throws(
    () => dropAndExec(DEFAULT_CHILD, {
      which: (name) => (name === 'su-exec' ? '/sbin/su-exec' : null),
      setgroups: undefined,
      setgid: () => {},
      setuid: () => {},
      spawn: (bin) => {
        spawned = bin;
        return { status: 0 };
      },
    }),
    /privilege-drop-failed/,
  );
  assert.equal(spawned, false);
});

test('su-exec is ignored; alpine path uses setuid with checks', () => {
  const state = { uid: 0, gid: 0, groups: [0] };
  const spawned = [];
  dropAndExec(DEFAULT_CHILD, {
    which: (name) => (name === 'su-exec' ? '/sbin/su-exec' : null),
    getuid: () => state.uid,
    getgid: () => state.gid,
    getgroups: () => state.groups,
    setgroups: (gids) => { state.groups = gids; },
    setgid: (gid) => { state.gid = gid; },
    setuid: (uid) => { state.uid = uid; },
    spawn: (bin, argv) => {
      spawned.push([bin, argv, state.uid, state.gid, state.groups]);
      return { status: 0 };
    },
    execPath: '/usr/local/bin/node',
  });
  assert.equal(spawned.length, 1);
  assert.equal(spawned[0][0], '/usr/local/bin/node');
  assert.deepEqual(spawned[0][1], DEFAULT_CHILD);
  assert.equal(spawned[0][2], NODE_UID);
  assert.equal(spawned[0][3], NODE_GID);
  assert.deepEqual(spawned[0][4], []);
});

test('setuid drop that stays root fails closed', () => {
  assert.throws(
    () => dropAndExec(DEFAULT_CHILD, {
      which: () => null,
      getuid: () => 0,
      getgid: () => 1000,
      getgroups: () => [],
      setgroups: () => {},
      setgid: () => {},
      setuid: () => {},
      spawn: () => ({ status: 0 }),
    }),
    /privilege-drop-failed/,
  );
});

test('drop that leaves supplementary groups fails closed', () => {
  assert.throws(
    () => dropAndExec(DEFAULT_CHILD, {
      which: () => null,
      getuid: () => 1000,
      getgid: () => 1000,
      getgroups: () => [0, 1000],
      setgroups: () => {},
      setgid: () => {},
      setuid: () => {},
      spawn: () => ({ status: 0 }),
    }),
    /privilege-drop-failed/,
  );
  assertDroppedPrivileges({
    getuid: () => 1000,
    getgid: () => 1000,
    getgroups: () => [1000],
  });
});

test('secret file is sealed and not readable before migrate spawn', async () => {
  const order = [];
  const sealed = new Set();
  const io = alpineIo({
    secretPaths: ['/opt/release/owner-database-url'],
    exists: (path) => path === '/opt/release/owner-database-url',
    chmod: (path, mode) => {
      order.push(['chmod', path, mode]);
      if (mode === 0o000) sealed.add(path);
    },
    access: (path, mode) => {
      order.push(['access', path, mode, io.state.uid]);
      if (mode === constants.R_OK && sealed.has(path)) {
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      }
    },
    spawn: (_bin, argv, options) => {
      order.push(['spawn', argv, io.state.uid]);
      assert.equal(options.env.MIGRATION_DATABASE_URL, OWNER_URI);
      assert.equal(JSON.stringify(argv).includes('postgresql'), false);
      return { status: 0 };
    },
  });
  const { code, err, out } = await captureMain(DEFAULT_CHILD, io);
  assert.equal(code, 0, err);
  assert.ok(order.some((row) => row[0] === 'chmod' && row[1] === '/opt/release/owner-database-url' && row[2] === 0o000));
  const chmodAt = order.findIndex((row) => row[0] === 'chmod' && row[2] === 0o000);
  const accessAt = order.findIndex((row) => row[0] === 'access' && row[2] === constants.R_OK);
  const spawnAt = order.findIndex((row) => row[0] === 'spawn');
  assert.ok(chmodAt >= 0 && accessAt > chmodAt && spawnAt > accessAt);
  assert.equal(order[accessAt][3], NODE_UID);
  assert.equal(order[spawnAt][2], NODE_UID);
  assert.deepEqual(order[spawnAt][1], DEFAULT_CHILD);
  assert.equal(err.includes('placeholder'), false);
  assert.equal(out.includes('placeholder'), false);
  assert.equal(out.includes(OWNER_URI), false);
});

test('readable secret file after seal stops before migrate spawn', async () => {
  let spawned = false;
  const io = alpineIo({
    secretPaths: ['/opt/release/owner-database-url'],
    exists: () => true,
    chmod: () => {},
    access: () => {},
    spawn: () => {
      spawned = true;
      return { status: 0 };
    },
  });
  const { code, err } = await captureMain(DEFAULT_CHILD, io);
  assert.equal(code, 1);
  assert.equal(spawned, false);
  assert.match(err, /secret-still-readable/);
  assert.equal(err.includes('placeholder'), false);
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

test('reason codes never echo paths or URIs', () => {
  assert.equal(reasonCode(new Error('launcher-not-root')), 'launcher-not-root');
  assert.equal(
    reasonCode(Object.assign(new Error('EACCES: /opt/release/owner-database-url'), { code: 'EACCES' })),
    'preload-protect-failed',
  );
  assert.equal(reasonCode(new Error('postgresql://neondb_owner:placeholder@host/db')), 'precondition-failed');
  assert.equal(resolveBinary('../setpriv'), null);
});
