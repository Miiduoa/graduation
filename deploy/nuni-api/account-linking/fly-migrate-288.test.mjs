import assert from 'node:assert/strict';
import { chmodSync, constants, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  MIGRATE_JS,
  OWNER_PRELOAD,
  SESSION_VERIFIER,
  assertVerifiersNotWritable,
  reasonCode,
  run,
} from './fly-migrate-288.mjs';

const OWNER_URI = 'postgresql://neondb_owner:placeholder@ep-direct.neon.tech/nuni_database';

function captureRun(options) {
  const lines = { out: [], err: [] };
  const originalLog = console.log;
  const originalErr = console.error;
  console.log = (...args) => { lines.out.push(args.map(String).join(' ')); };
  console.error = (...args) => { lines.err.push(args.map(String).join(' ')); };
  try {
    const code = run(options);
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
  assert.equal(MIGRATE_JS, '/app/apps/api/dist/migrate.js');
  assert.equal(OWNER_PRELOAD.startsWith('/opt/release/verify-'), false);
  assert.equal(SESSION_VERIFIER.startsWith('/opt/release/verify-'), false);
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
