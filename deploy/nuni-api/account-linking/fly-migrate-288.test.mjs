import assert from 'node:assert/strict';
import { chmodSync, constants, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  MIGRATE_JS,
  NODE_GID,
  NODE_UID,
  OBJECT_OWNER_PRELOAD,
  OWNER_PRELOAD,
  SESSION_VERIFIER,
  SET_OBJECT_OWNER_ENV,
  TIMEOUT_PREFLIGHT_FLAG,
  TIMEOUT_PREFLIGHT_JS,
  assertDroppedPrivileges,
  assertSecretsUnreadable,
  assertVerifiersNotWritable,
  reasonCode,
  run,
  setObjectOwnerEnabled,
} from './fly-migrate-288.mjs';

const OWNER_URI = 'postgresql://neondb_owner:placeholder@ep-direct.neon.tech/nuni_database';
const OWNER_URI_SSLMODE = `${OWNER_URI}?sslmode=require&channel_binding=require`;

function captureRun(options) {
  const lines = { out: [], err: [] };
  const originalLog = console.log;
  const originalErr = console.error;
  console.log = (...args) => { lines.out.push(args.map(String).join(' ')); };
  console.error = (...args) => { lines.err.push(args.map(String).join(' ')); };
  try {
    const code = run({
      getuid: () => NODE_UID,
      getgid: () => NODE_GID,
      getgroups: () => [],
      exists: () => false,
      ...options,
    });
    return { code, out: lines.out.join('\n'), err: lines.err.join('\n') };
  } finally {
    console.log = originalLog;
    console.error = originalErr;
  }
}

function uid1000Preloads(mode) {
  const dir = mkdtempSync(join(tmpdir(), 'nuni-288-file-local-'));
  const owner = join(dir, 'verify-288-owner.mjs');
  const verifier = join(dir, 'verify-migration-session.mjs');
  writeFileSync(owner, 'export {}\n');
  writeFileSync(verifier, 'export {}\n');
  chmodSync(owner, mode);
  chmodSync(verifier, mode);
  return { owner, verifier };
}

test('protected preload paths stay under root-readonly, not the Fly 1000:1000 copies', () => {
  assert.equal(OWNER_PRELOAD, '/opt/release/root-readonly/verify-288-owner.mjs');
  assert.equal(SESSION_VERIFIER, '/opt/release/root-readonly/verify-migration-session.mjs');
  assert.equal(OBJECT_OWNER_PRELOAD, '/opt/release/root-readonly/object-owner-287289.mjs');
  assert.equal(MIGRATE_JS, '/app/apps/api/dist/migrate.js');
  assert.equal(OWNER_PRELOAD.startsWith('/opt/release/verify-'), false);
  assert.equal(SESSION_VERIFIER.startsWith('/opt/release/verify-'), false);
  assert.equal(setObjectOwnerEnabled({}), false);
  assert.equal(setObjectOwnerEnabled({ [SET_OBJECT_OWNER_ENV]: '1' }), true);
});

test('uid-1000-owned 0644 file-local preloads fail verifier-is-writable and never spawn migrate', () => {
  const { owner, verifier } = uid1000Preloads(0o644);
  let spawned = false;
  const { code, err, out } = captureRun({
    owner,
    verifier,
    env: { MIGRATION_DATABASE_URL: OWNER_URI },
    spawn: () => {
      spawned = true;
      return { status: 0 };
    },
  });
  assert.equal(code, 1);
  assert.equal(spawned, false);
  assert.equal(err, JSON.stringify({
    event: 'migration.job.precondition_failed',
    reason: 'verifier-is-writable',
  }));
  assert.match(out, /"event":"migration.job.exit"/);
  assert.equal(err.includes('placeholder'), false);
  assert.equal(out.includes('postgresql://'), false);
  assert.throws(
    () => assertVerifiersNotWritable([owner, verifier]),
    /verifier-is-writable/,
  );
});

test('chmod 0444 preloads pass the writable check and spawn dist/migrate.js', () => {
  const { owner, verifier } = uid1000Preloads(0o444);
  const seen = [];
  const access = process.getuid() === 0
    ? (_path, mode) => {
      if (mode === constants.W_OK) {
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      }
    }
    : undefined;
  const { code, err } = captureRun({
    owner,
    verifier,
    access,
    env: { MIGRATION_DATABASE_URL: OWNER_URI, DATABASE_URL: OWNER_URI },
    spawn: (_bin, argv, options) => {
      seen.push({ argv, env: options.env });
      return { status: 0 };
    },
  });
  assert.equal(code, 0);
  assert.equal(err, '');
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0].argv, ['--import', owner, '--import', verifier, MIGRATE_JS]);
  assert.equal(seen[0].env.DATABASE_URL, OWNER_URI);
  assert.equal(seen[0].env.MIGRATION_DATABASE_URL, OWNER_URI);
  assert.equal(seen[0].env.DATABASE_TLS_MODE, 'verify-full');
});

test('NUNI_287289_SET_OBJECT_OWNER imports the object-owner preload after the session verifier', () => {
  const dir = mkdtempSync(join(tmpdir(), 'nuni-288-file-local-'));
  const owner = join(dir, 'verify-288-owner.mjs');
  const verifier = join(dir, 'verify-migration-session.mjs');
  const objectOwner = join(dir, 'object-owner-287289.mjs');
  writeFileSync(owner, 'export {}\n');
  writeFileSync(verifier, 'export {}\n');
  writeFileSync(objectOwner, 'export {}\n');
  chmodSync(owner, 0o444);
  chmodSync(verifier, 0o444);
  chmodSync(objectOwner, 0o444);
  const access = process.getuid() === 0
    ? (_path, mode) => {
      if (mode === constants.W_OK) {
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      }
    }
    : undefined;
  const seen = [];
  const { code, err } = captureRun({
    owner,
    verifier,
    objectOwner,
    access,
    env: {
      MIGRATION_DATABASE_URL: OWNER_URI,
      DATABASE_URL: OWNER_URI,
      [SET_OBJECT_OWNER_ENV]: '1',
    },
    spawn: (_bin, argv) => {
      seen.push({ argv });
      return { status: 0 };
    },
  });
  assert.equal(code, 0, err);
  assert.deepEqual(seen[0].argv, [
    '--import', owner,
    '--import', verifier,
    '--import', objectOwner,
    MIGRATE_JS,
  ]);
});

test('--timeout-preflight spawns the preflight script with the same owner and verifier imports', () => {
  const { owner, verifier } = uid1000Preloads(0o444);
  const access = process.getuid() === 0
    ? (_path, mode) => {
      if (mode === constants.W_OK) {
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      }
    }
    : undefined;
  const seen = [];
  const { code, err } = captureRun({
    owner,
    verifier,
    access,
    argv: [TIMEOUT_PREFLIGHT_FLAG],
    env: { MIGRATION_DATABASE_URL: OWNER_URI, DATABASE_URL: OWNER_URI },
    spawn: (_bin, argv, options) => {
      seen.push({ argv, env: options.env });
      return { status: 0 };
    },
  });
  assert.equal(code, 0, err);
  assert.equal(seen.length, 1);
  assert.deepEqual(seen[0].argv, ['--import', owner, '--import', verifier, TIMEOUT_PREFLIGHT_JS]);
  assert.equal(seen[0].argv.includes(MIGRATE_JS), false);
  assert.equal(TIMEOUT_PREFLIGHT_JS, '/opt/release/timeout-preflight-288.mjs');
  assert.equal(seen[0].env.DATABASE_TLS_MODE, 'verify-full');
});

test('sslmode in the owner URL is stripped before dist/migrate.js and unverified TLS is refused', () => {
  const { owner, verifier } = uid1000Preloads(0o444);
  const access = process.getuid() === 0
    ? (_path, mode) => {
      if (mode === constants.W_OK) {
        throw Object.assign(new Error('EACCES'), { code: 'EACCES' });
      }
    }
    : undefined;
  const seen = [];
  const { code, err, out } = captureRun({
    owner,
    verifier,
    access,
    env: { MIGRATION_DATABASE_URL: OWNER_URI_SSLMODE },
    spawn: (_bin, argv, options) => {
      seen.push(options.env);
      return { status: 0 };
    },
  });
  assert.equal(code, 0, err);
  assert.equal(seen[0].DATABASE_URL, OWNER_URI);
  assert.equal(seen[0].MIGRATION_DATABASE_URL, OWNER_URI);
  assert.equal(seen[0].DATABASE_TLS_MODE, 'verify-full');
  assert.equal(String(seen[0].DATABASE_URL).includes('sslmode'), false);
  assert.equal(err.includes('placeholder'), false);
  assert.equal(out.includes('sslmode'), false);

  const refused = captureRun({
    owner,
    verifier,
    access,
    env: { MIGRATION_DATABASE_URL: OWNER_URI, DATABASE_TLS_MODE: 'disable' },
    spawn: () => ({ status: 0 }),
  });
  assert.equal(refused.code, 1);
  assert.match(refused.err, /tls-not-enforced/);
  assert.equal(refused.err.includes('placeholder'), false);
});

test('child self-check refuses to connect unless uid 1000 gid 1000 and groups empty or [1000]', () => {
  let spawned = false;
  const { code, err } = captureRun({
    owner: '/opt/release/root-readonly/verify-288-owner.mjs',
    verifier: '/opt/release/root-readonly/verify-migration-session.mjs',
    env: { MIGRATION_DATABASE_URL: OWNER_URI },
    getuid: () => 0,
    getgid: () => 0,
    getgroups: () => [0],
    spawn: () => {
      spawned = true;
      return { status: 0 };
    },
  });
  assert.equal(code, 1);
  assert.equal(spawned, false);
  assert.equal(err, JSON.stringify({
    event: 'migration.job.precondition_failed',
    reason: 'privilege-drop-failed',
  }));
  const leftover = captureRun({
    owner: '/opt/release/root-readonly/verify-288-owner.mjs',
    verifier: '/opt/release/root-readonly/verify-migration-session.mjs',
    env: { MIGRATION_DATABASE_URL: OWNER_URI },
    getuid: () => NODE_UID,
    getgid: () => NODE_GID,
    getgroups: () => [0, 1000],
    spawn: () => {
      spawned = true;
      return { status: 0 };
    },
  });
  assert.equal(leftover.code, 1);
  assert.equal(spawned, false);
  assert.match(leftover.err, /privilege-drop-failed/);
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
});

test('readable owner URL file before migrate spawn fails closed', () => {
  let spawned = false;
  const { code, err } = captureRun({
    owner: '/opt/release/root-readonly/verify-288-owner.mjs',
    verifier: '/opt/release/root-readonly/verify-migration-session.mjs',
    env: { MIGRATION_DATABASE_URL: OWNER_URI },
    exists: (path) => path === '/opt/release/owner-database-url',
    access: () => {},
    spawn: () => {
      spawned = true;
      return { status: 0 };
    },
  });
  assert.equal(code, 1);
  assert.equal(spawned, false);
  assert.match(err, /secret-still-readable/);
  assert.equal(err.includes('placeholder'), false);
  assert.throws(
    () => assertSecretsUnreadable(['/opt/release/owner-database-url'], {
      exists: () => true,
      access: () => {},
    }),
    /secret-still-readable/,
  );
});

test('catch logs only a non-secret reason code', () => {
  const { code, err, out } = captureRun({
    owner: '/opt/release/root-readonly/verify-288-owner.mjs',
    verifier: '/opt/release/root-readonly/verify-migration-session.mjs',
    env: {},
    spawn: () => ({ status: 0 }),
  });
  assert.equal(code, 1);
  assert.equal(err, JSON.stringify({
    event: 'migration.job.precondition_failed',
    reason: 'migrator-not-configured',
  }));
  assert.equal(out.includes('postgresql://'), false);
  assert.equal(reasonCode(Object.assign(new Error('ENOENT: /secret'), { code: 'ENOENT' })), 'verifier-unreadable');
  assert.equal(reasonCode(new Error('/opt/release/owner-database-url leaked')), 'precondition-failed');
});
