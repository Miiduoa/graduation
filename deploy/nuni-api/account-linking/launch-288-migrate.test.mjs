import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, writeFileSync } from 'node:fs';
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
  SOURCE_OWNER,
  SOURCE_VERIFIER,
  dropAndExec,
  main,
  protectPreloads,
  reasonCode,
  resolveBinary,
} from './launch-288-migrate.mjs';
import { assertVerifiersNotWritable } from './fly-migrate-288.mjs';

function captureMain(argv, io) {
  const lines = { out: [], err: [] };
  const originalLog = console.log;
  const originalErr = console.error;
  console.log = (...args) => { lines.out.push(args.map(String).join(' ')); };
  console.error = (...args) => { lines.err.push(args.map(String).join(' ')); };
  try {
    const code = main(argv, io);
    return { code, out: lines.out.join('\n'), err: lines.err.join('\n') };
  } finally {
    console.log = originalLog;
    console.error = originalErr;
  }
}

test('protected dest is a root-owned dir, not the Fly 1000:1000 file-local paths', () => {
  assert.equal(PROTECTED_DIR, '/opt/release/root-readonly');
  assert.equal(PROTECTED_OWNER, '/opt/release/root-readonly/verify-288-owner.mjs');
  assert.equal(PROTECTED_VERIFIER, '/opt/release/root-readonly/verify-migration-session.mjs');
  assert.equal(SOURCE_OWNER, '/opt/release/verify-288-owner.mjs');
  assert.equal(SOURCE_VERIFIER, '/opt/release/verify-migration-session.mjs');
  assert.notEqual(PROTECTED_OWNER, SOURCE_OWNER);
  assert.notEqual(PROTECTED_VERIFIER, SOURCE_VERIFIER);
  assert.deepEqual(DEFAULT_CHILD, [
    '/opt/release/inject-owner-url.mjs',
    '/opt/release/fly-migrate-288.mjs',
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

test('launcher-not-root fails closed with a non-secret reason and does not exec migrate', () => {
  let spawned = false;
  const { code, err, out } = captureMain(DEFAULT_CHILD, {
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

test('as root, launcher protects preloads then drops via setpriv before inject', () => {
  const spawned = [];
  const protectedOps = [];
  const { code, err } = captureMain(DEFAULT_CHILD, {
    getuid: () => 0,
    which: (name) => (name === 'setpriv' ? '/usr/bin/setpriv' : null),
    spawn: (bin, argv) => {
      spawned.push([bin, argv]);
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
    '/opt/release/inject-owner-url.mjs',
    '/opt/release/fly-migrate-288.mjs',
  ]);
});

test('privilege drop uses process.setuid when setpriv and su-exec are absent', () => {
  const state = { uid: 0, gid: 0, groups: [0] };
  let spawnedUid;
  const result = dropAndExec(DEFAULT_CHILD, {
    which: () => null,
    getuid: () => state.uid,
    setgroups: (gids) => { state.groups = gids; },
    setgid: (gid) => { state.gid = gid; },
    setuid: (uid) => { state.uid = uid; },
    spawn: (_bin, argv) => {
      spawnedUid = state.uid;
      return { status: 0, argv };
    },
    execPath: '/usr/local/bin/node',
  });
  assert.equal(result.status, 0);
  assert.equal(state.gid, NODE_GID);
  assert.equal(state.uid, NODE_UID);
  assert.equal(spawnedUid, NODE_UID);
  assert.deepEqual(state.groups, []);
});

test('su-exec drop passes node uid:gid then the inject command', () => {
  const spawned = [];
  dropAndExec(['/opt/release/fly-migrate-288.mjs'], {
    which: (name) => (name === 'su-exec' ? '/sbin/su-exec' : null),
    spawn: (bin, argv) => {
      spawned.push([bin, argv]);
      return { status: 0 };
    },
    execPath: '/usr/local/bin/node',
  });
  assert.deepEqual(spawned, [[
    '/sbin/su-exec',
    ['1000:1000', '/usr/local/bin/node', '/opt/release/fly-migrate-288.mjs'],
  ]]);
});

test('setuid drop that stays root fails closed', () => {
  assert.throws(
    () => dropAndExec(DEFAULT_CHILD, {
      which: () => null,
      getuid: () => 0,
      setgid: () => {},
      setuid: () => {},
      spawn: () => ({ status: 0 }),
    }),
    /privilege-drop-failed/,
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
