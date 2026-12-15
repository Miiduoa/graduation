import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const here = dirname(fileURLToPath(import.meta.url));
const api = dirname(here);
const repo = dirname(dirname(api));
const manifest = JSON.parse(readFileSync(join(here, 'source.json'), 'utf8'));
const json = (path) => JSON.parse(readFileSync(join(api, path), 'utf8'));
const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const patchText = (file) => readFileSync(join(here, 'patches', file), 'utf8');
/** Paths a patch adds or changes, as the diff headers name them. */
const touched = (file) =>
  [...patchText(file).matchAll(/^\+\+\+ b\/(.+)$/gm)].map((match) => match[1]);

test('the candidate is built on the reconstructable October tree and says so', () => {
  const security = json('security/source.json');
  assert.equal(manifest.schema, 'campus.nuni-api-admin-operations/v1');
  assert.equal(manifest.baseCommit, json('source.json').baseCommit);
  assert.equal(manifest.baseCommit, security.baseCommit);
  assert.equal(manifest.verifiedBase.tree, security.productionTree);
  assert.equal(manifest.verifiedBase.patch, 'security/patches/0000-production-tree-b0a10ac.patch');
  assert.equal(
    manifest.verifiedBase.patchSha256,
    security.patches.find((patch) => patch.file === '0000-production-tree-b0a10ac.patch').sha256,
  );
  assert.equal(sha256(join(api, manifest.verifiedBase.patch)), manifest.verifiedBase.patchSha256);
});

test('it never claims to be bound to what production runs today', () => {
  const linking = json('account-linking/source.json');
  const first = json('assignment-first-submission/source.json');
  const current = manifest.currentProduction;
  // Live nuni-api: the authorized ce60150a checkout plus the campus-login overlay (288, 290).
  assert.equal(current.inputTree, linking.expectedProductionInputTree);
  assert.equal(current.image, `registry.fly.io/nuni-api@sha256:${first.campusLoginStack.liveProductionDigest}`);
  assert.equal(current.overlay, 'campus-login');
  assert.equal(current.buildFlag, '--campus-login-candidate');
  const migrationPath = (id) => `apps/api/src/migrations/${id}.sql`;
  assert.deepEqual(current.migrations, {
    [migrationPath(linking.migration)]: linking.migrationSha256,
    [migrationPath(linking.schoolsMigration)]: linking.schoolsMigrationSha256,
  });
  for (const [path, checksum] of Object.entries(current.migrations))
    assert.equal(linking.sourceFiles[path].sha256, checksum, path);
  assert.equal(current.migrations[first.campusLoginStack.migration288], first.campusLoginStack.migration288Sha256);
  assert.equal(current.migrations[first.campusLoginStack.migration290], first.campusLoginStack.migration290Sha256);
  assert.equal(current.latestMigration, linking.schoolsMigration);
  // If 287/289 and submit-first went live first, that stack is the input instead.
  assert.equal(manifest.assignmentStack.buildFlag, '--campus-login-assignment-candidate');
  assert.deepEqual(Object.keys(manifest.assignmentStack.migrations).sort(), [...first.campusLoginStack.addedMigrations].sort());
  for (const [path, checksum] of Object.entries(manifest.assignmentStack.migrations))
    assert.equal(first.sourceFiles[path].sha256, checksum, path);
  assert.notEqual(current.inputTree, manifest.verifiedBase.tree);
  assert.equal(current.boundToThisTree, false);
  assert.equal(manifest.liveStackRelease.candidateTreePinned, false);
  for (const flag of ['deploys', 'runsMigrations', 'pushesRegistry', 'buildsImage'])
    assert.equal(manifest[flag], false, flag);
  const readme = readFileSync(join(here, 'README.md'), 'utf8');
  assert.match(readme, new RegExp(current.inputTree.slice(0, 8)));
  assert.match(readme, new RegExp(first.campusLoginStack.liveProductionDigest.slice(0, 8)));
  assert.match(readme, /在現行正式 API 上只上 0001/);
  assert.match(readme, /--admin-operations/);
  assert.match(readme, /沒有部署/);
  assert.match(readme, /明確同意/);
});

test('every patch on disk is listed once with its checksum, and the last one gives the candidate tree', () => {
  const listed = manifest.patches.map((patch) => patch.file);
  assert.deepEqual(
    readdirSync(join(here, 'patches'))
      .filter((name) => name.endsWith('.patch'))
      .sort(),
    [...listed].sort(),
  );
  for (const patch of manifest.patches) {
    assert.equal(sha256(join(here, 'patches', patch.file)), patch.sha256, patch.file);
    assert.match(patch.resultTree, /^[0-9a-f]{40}$/, patch.file);
  }
  assert.equal(manifest.patches.at(-1).resultTree, manifest.candidateTree);
});

test('the API advertises exactly the operations the management pages know', () => {
  const page = readFileSync(join(repo, 'apps/web/src/lib/opsCapabilities.ts'), 'utf8');
  const known = [
    ...page
      .split('OPS_CAPABILITIES = [')[1]
      .split(']')[0]
      .matchAll(/'([a-z-]+)'/g),
  ]
    .map((match) => match[1])
    .sort();
  assert.deepEqual([...manifest.capabilities].sort(), known);
  assert.deepEqual(
    manifest.patches.flatMap((patch) => patch.capabilities).sort(),
    [...manifest.capabilities].sort(),
  );
  for (const patch of manifest.patches)
    for (const capability of patch.capabilities)
      assert.match(patchText(patch.file), new RegExp(`^\\+.*"${capability}"`, 'm'), capability);
  assert.match(
    patchText(manifest.patches[0].file),
    /^\+.*\/v1\/auth\/platform\/ops\/capabilities/m,
  );
});

test('286 and 291 belong to 0002 and 0003, are not live, carry no privileges, and the live-stack release refuses them', () => {
  const added = manifest.patches.flatMap((patch) =>
    touched(patch.file).filter((path) => /\/migrations\/[^/]+\.sql$/.test(path)),
  );
  assert.deepEqual(added.sort(), manifest.migrations.map((migration) => migration.path).sort());
  assert.deepEqual(
    manifest.patches.flatMap((patch) => patch.migrations).sort(),
    manifest.migrations.map((migration) => migration.id).sort(),
  );
  const release = manifest.liveStackRelease;
  const live = [
    ...Object.keys(manifest.currentProduction.migrations),
    ...Object.keys(manifest.assignmentStack.migrations),
  ];
  // Only 0001 goes on the live stack, and 0001 adds no migration.
  assert.deepEqual(release.patches, ['0001']);
  assert.equal(release.patch, manifest.patches[0].file);
  assert.deepEqual(manifest.patches[0].migrations, []);
  assert.deepEqual(touched(release.patch).filter((path) => path.includes('/migrations/')), []);
  for (const migration of manifest.migrations) {
    assert.ok(release.refusesMigrationPrefixes.some((prefix) => migration.id.startsWith(prefix)), migration.id);
    assert.ok(!live.includes(migration.path), migration.id);
    assert.ok(!manifest.patches[0].migrations.includes(migration.id), migration.id);
    assert.equal(migration.path, `apps/api/src/migrations/${migration.id}.sql`);
    const sql = readFileSync(join(here, migration.copy), 'utf8');
    assert.equal(sha256(join(here, migration.copy)), migration.sha256, migration.id);
    // The reviewed copy is byte for byte what the patch adds to the source.
    const owner = manifest.patches.find((patch) => patch.migrations.includes(migration.id));
    assert.equal(
      owner.file,
      { '286_platform_school_invites': '0002-school-invites.patch', '291_platform_ops_audit_account_actions': '0003-platform-accounts.patch' }[
        migration.id
      ],
      migration.id,
    );
    const section = patchText(owner.file)
      .split(/^diff --git /m)
      .find((part) => part.startsWith(`a/${migration.path} b/${migration.path}\n`));
    const lines = section
      .split('\n')
      .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
      .map((line) => line.slice(1));
    assert.equal(`${lines.join('\n')}\n`, sql, migration.id);
    // Check the statements, not string literals or comments: 291's action names include 'operator-grant'.
    const statements = sql.replace(/--.*$/gm, '').replace(/'(?:[^']|'')*'/g, "''");
    assert.doesNotMatch(statements, /^\s*(BEGIN|COMMIT)\s*;/im, migration.id);
    assert.doesNotMatch(statements, /\bGRANT\b|\bCREATE\s+ROLE\b|\bDROP\s+TABLE\b/i, migration.id);
    assert.ok(readFileSync(join(here, migration.reviewOnlyGrants), 'utf8').includes('GRANT'));
  }
});

test('the patches stay inside the API source and bring no secrets or deployment switches', () => {
  for (const patch of manifest.patches) {
    for (const path of touched(patch.file))
      assert.match(path, /^(apps\/api\/src|packages\/contracts\/src)\//, `${patch.file}: ${path}`);
    const added = patchText(patch.file)
      .split('\n')
      .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
      .join('\n');
    assert.doesNotMatch(
      added,
      /-----BEGIN [A-Z ]*PRIVATE KEY-----|postgres(ql)?:\/\/[^\s"']+:[^\s"']+@/,
    );
    assert.doesNotMatch(
      added,
      /fly deploy|release_command|process\.env\.[A-Z_]*(SECRET|PASSWORD|TOKEN)/,
    );
  }
});

test('prepare.py accepts the manifest and refuses a tampered patch or migration', () => {
  const run = (script, ...args) => spawnSync('python3', [script, ...args], { encoding: 'utf8' });
  const verified = run(join(here, 'prepare.py'), '--verify-only');
  assert.equal(verified.status, 0, verified.stderr);
  assert.deepEqual(JSON.parse(verified.stdout), {
    verified: true,
    candidateTree: manifest.candidateTree,
  });
  assert.notEqual(run(join(here, 'prepare.py'), '--source', repo).status, 0);
  const legacy = run(join(here, 'prepare.py'), '--production-source', repo, '--out', join(tmpdir(), 'unused'));
  assert.notEqual(legacy.status, 0);
  assert.match(legacy.stderr, /--admin-operations/);

  // A copy of this directory (plus the base patch it points at) with one byte changed.
  const sandbox = mkdtempSync(join(tmpdir(), 'nuni-api-admin-operations-'));
  try {
    const copy = join(sandbox, 'admin-operations');
    const basePatch = join(sandbox, manifest.verifiedBase.patch);
    cpSync(here, copy, { recursive: true });
    mkdirSync(dirname(basePatch), { recursive: true });
    cpSync(join(api, manifest.verifiedBase.patch), basePatch);
    assert.equal(run(join(copy, 'prepare.py'), '--verify-only').status, 0);

    const patch = join(copy, 'patches', manifest.patches[0].file);
    const original = readFileSync(patch);
    appendFileSync(patch, '\n');
    const tamperedPatch = run(join(copy, 'prepare.py'), '--verify-only');
    assert.notEqual(tamperedPatch.status, 0);
    assert.match(tamperedPatch.stderr, /Patch checksum mismatch/);
    writeFileSync(patch, original);

    appendFileSync(join(copy, manifest.migrations[0].copy), '\n');
    const tamperedMigration = run(join(copy, 'prepare.py'), '--verify-only');
    assert.notEqual(tamperedMigration.status, 0);
    assert.match(tamperedMigration.stderr, /Migration copy missing or checksum mismatch/);
  } finally {
    rmSync(sandbox, { recursive: true, force: true });
  }
});

// CI runs this file from the existing nuni-api step; the reviewed ci.yml pin
// stays as it is, so the live-stack checks run from here.
test('the live-stack apply checks and the read-only privilege check pass', () => {
  const python = spawnSync('python3', [join(here, 'prepare_test.py')], { cwd: repo, encoding: 'utf8' });
  assert.equal(python.status, 0, python.stdout + python.stderr);
  const node = spawnSync(process.execPath, ['--test', join(here, 'readonly-0001-privileges.test.mjs')], {
    cwd: repo,
    encoding: 'utf8',
  });
  assert.equal(node.status, 0, node.stdout + node.stderr);
});
