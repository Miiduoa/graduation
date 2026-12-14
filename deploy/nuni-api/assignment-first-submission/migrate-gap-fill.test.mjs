/**
 * Production migrate.js (nuni-prod apps/api/src/database.ts, packaged as
 * dist/migrate.js) applies missing files by id:
 *   checksum match → skip SQL; missing → run SQL and insert schema_migrations;
 *   checksum drift → throw. loadRuntimeMigrations sorts localeCompare and
 *   rejects duplicate numbers, but does not require a contiguous series, so
 *   287/289 may apply after 288/290. Boot verify (schemaMode=verify) requires
 *   an exact match of image files vs registered rows.
 *
 * This suite encodes that algorithm against the campus-login production state
 * (288 and 290 already registered) plus 287/289 from this overlay. 286 is
 * neither in the image nor required.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '../../..');
const ID_287 = '287_platform_assistant_assignment_permission';
const ID_288 = '288_platform_tronclass_entry_and_google_link';
const ID_289 = '289_platform_assistant_tronclass_permission';
const ID_290 = '290_platform_tronclass_login_schools';
const CHECKSUM_287 = 'b3b2b66d013df5a5a988032fafd45b1823bc41c75e03a6b05abc83c2cec85aaf';
const CHECKSUM_288 = 'ee03d488ae292674c9c610410b038aa04042b0586232185f9d43d9354351418a';
const CHECKSUM_289 = 'dfdbf4c62063e5ab77f3f7c112b83593f3a5a120b13278df54c2ededd7e96a75';
const CHECKSUM_290 = '0f920ad87d234a0f41f7b553a4306168a06c21d806e9013519a849de1ff8eadd';
const runtimeMigrationFileName = /^\d{3}_.+\.sql$/u;
const knownDuplicateMigrationNumbers = new Set(['098']);

export function schemaMigrationChecksum(sql) {
  return createHash('sha256').update(sql).digest('hex');
}

export function listRuntimeMigrationIds(names) {
  const files = names.filter((name) => runtimeMigrationFileName.test(name))
    .sort((left, right) => left.localeCompare(right));
  const ids = files.map((name) => name.slice(0, -'.sql'.length));
  if (ids[0] !== '002_learning') {
    throw new Error(`runtime migrations must start at 002_learning, got ${ids[0] ?? 'none'}`);
  }
  const numbers = ids.map((id) => id.slice(0, 3));
  const duplicated = [...new Set(numbers.filter((number, index) => numbers.indexOf(number) !== index))]
    .filter((number) => !knownDuplicateMigrationNumbers.has(number));
  if (duplicated.length > 0) {
    throw new Error(`duplicate migration numbers (${duplicated.join(', ')})`);
  }
  return ids;
}

/** applyMigration: skip matching checksum, apply missing, fail on drift. No gap check. */
export function applyMigration(registered, id, sql) {
  const checksum = schemaMigrationChecksum(sql);
  const existing = registered.get(id);
  if (existing !== undefined) {
    if (existing !== checksum) {
      throw new Error(`Database migration ${id} changed after it was applied; create a new versioned migration`);
    }
    return { applied: false, skipped: true };
  }
  registered.set(id, checksum);
  return { applied: true, skipped: false, sql };
}

export function applyRuntimeMigrations(registered, files) {
  const applied = [];
  const ids = listRuntimeMigrationIds([...files.keys()].map((id) => `${id}.sql`));
  for (const id of ids) {
    const result = applyMigration(registered, id, files.get(id));
    if (result.applied) applied.push(id);
  }
  return applied;
}

export function verifySchemaMigrations(registered, files) {
  const expectedIds = listRuntimeMigrationIds([...files.keys()].map((id) => `${id}.sql`));
  for (const id of expectedIds) {
    const actual = registered.get(id);
    if (actual === undefined) {
      throw new Error(`Database schema verification failed: missing migration ${id}`);
    }
    if (actual !== schemaMigrationChecksum(files.get(id))) {
      throw new Error(`Database schema verification failed: checksum drift for ${id}`);
    }
  }
  for (const id of registered.keys()) {
    if (!files.has(id)) {
      throw new Error('Database schema verification failed: unexpected migration records');
    }
  }
}

function sql(relative) {
  return readFileSync(join(ROOT, relative), 'utf8');
}

function stackedImage() {
  return new Map([
    ['002_learning', '-- preserved bootstrap sentinel\n'],
    [ID_287, sql('deploy/nuni-api/assistant-permissions/287_platform_assistant_assignment_permission.sql')],
    [ID_288, sql('deploy/nuni-api/account-linking/288_platform_tronclass_entry_and_google_link.sql')],
    [ID_289, sql('deploy/nuni-api/assistant-permissions/289_platform_assistant_tronclass_permission.sql')],
    [ID_290, sql('deploy/nuni-api/account-linking/290_platform_tronclass_login_schools.sql')],
  ]);
}

function campusLoginImage() {
  return new Map([
    ['002_learning', '-- preserved bootstrap sentinel\n'],
    [ID_288, sql('deploy/nuni-api/account-linking/288_platform_tronclass_entry_and_google_link.sql')],
    [ID_290, sql('deploy/nuni-api/account-linking/290_platform_tronclass_login_schools.sql')],
  ]);
}

test('packaged 287 and 289 checksums match the reviewed SQL bytes', () => {
  const files = stackedImage();
  assert.equal(schemaMigrationChecksum(files.get(ID_287)), CHECKSUM_287);
  assert.equal(schemaMigrationChecksum(files.get(ID_288)), CHECKSUM_288);
  assert.equal(schemaMigrationChecksum(files.get(ID_289)), CHECKSUM_289);
  assert.equal(schemaMigrationChecksum(files.get(ID_290)), CHECKSUM_290);
});

test('loadRuntimeMigrations accepts a numeric gap and does not require 286', () => {
  const ids = listRuntimeMigrationIds([...stackedImage().keys()].map((id) => `${id}.sql`));
  assert.deepEqual(ids, ['002_learning', ID_287, ID_288, ID_289, ID_290]);
  assert.equal(ids.includes('286_anything'), false);
});

test('prod state with 288 and 290 registered applies 287 then 289 afterwards', () => {
  const files = stackedImage();
  const registered = new Map([
    ['002_learning', schemaMigrationChecksum(files.get('002_learning'))],
    [ID_288, CHECKSUM_288],
    [ID_290, CHECKSUM_290],
  ]);
  const applied = applyRuntimeMigrations(registered, files);
  assert.deepEqual(applied, [ID_287, ID_289]);
  assert.equal(registered.get(ID_287), CHECKSUM_287);
  assert.equal(registered.get(ID_288), CHECKSUM_288);
  assert.equal(registered.get(ID_289), CHECKSUM_289);
  assert.equal(registered.get(ID_290), CHECKSUM_290);
  assert.equal(registered.has('286_anything'), false);
  verifySchemaMigrations(registered, files);
});

test('matching 288 and 290 checksums are not re-run', () => {
  const files = stackedImage();
  const registered = new Map([
    ['002_learning', schemaMigrationChecksum(files.get('002_learning'))],
    [ID_287, CHECKSUM_287],
    [ID_288, CHECKSUM_288],
    [ID_289, CHECKSUM_289],
    [ID_290, CHECKSUM_290],
  ]);
  assert.deepEqual(applyRuntimeMigrations(registered, files), []);
});

test('checksum drift on an already-registered 288 fails closed', () => {
  const files = stackedImage();
  const registered = new Map([
    ['002_learning', schemaMigrationChecksum(files.get('002_learning'))],
    [ID_288, '0'.repeat(64)],
    [ID_290, CHECKSUM_290],
  ]);
  assert.throws(
    () => applyRuntimeMigrations(registered, files),
    /changed after it was applied/,
  );
});

test('boot verify of the campus-login-only image fails once 287 and 289 are registered', () => {
  const files = stackedImage();
  const registered = new Map([
    ['002_learning', schemaMigrationChecksum(files.get('002_learning'))],
    [ID_288, CHECKSUM_288],
    [ID_290, CHECKSUM_290],
  ]);
  applyRuntimeMigrations(registered, files);
  assert.throws(
    () => verifySchemaMigrations(registered, campusLoginImage()),
    /unexpected migration records/,
  );
});

test('overlay directory does not ship a 286 file', () => {
  const names = readdirSync(join(ROOT, 'deploy/nuni-api/assistant-permissions'))
    .concat(readdirSync(HERE));
  assert.equal(names.some((name) => name.startsWith('286_')), false);
});
