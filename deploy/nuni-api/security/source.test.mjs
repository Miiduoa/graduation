import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import './current-base/runtime-user-contract.test.mjs';

const root = dirname(fileURLToPath(import.meta.url));
const manifest = JSON.parse(readFileSync(join(root, 'source.json'), 'utf8'));

function sha256(path) {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

test('source.json binds production tree b0a10ac, rollback digest, and patch checksums', () => {
  assert.equal(manifest.productionTree, 'b0a10ac814cd03fbfb45132566035acce8339f17');
  assert.equal(manifest.baseCommit, '9de47b4b3492325e430562c37bcad552867162db');
  assert.equal(manifest.candidateTree, 'e21d11bf6e740fca2760fd295858b92cc9eaaa1e');
  assert.equal(manifest.previousCandidateTree, 'add9614a93c65b4587ca5649a83803614c786f28');
  assert.equal(manifest.depsOnlyCandidateTree, 'd006ec857bd1b5be5b0281c94077d61f9af51d05');
  assert.equal(
    manifest.rollbackImage,
    'registry.fly.io/nuni-api@sha256:be815455fbb2ccce844b69f004e416e44465e3421f9da654d0cd5db8379c3dc2',
  );
  assert.equal(manifest.imageTag, 'nuni-api-security:20261206');
  assert.equal(manifest.previousImageTag, 'nuni-api-security:20261024-json');
  assert.equal(manifest.platform, 'linux/amd64');
  assert.equal(
    manifest.runtimeNodeImage,
    'node:24.22.1-alpine@sha256:06d7adf3e0ef61a13f1d28682726366f97a15aa1888c934d3ecec86c33918b53',
  );
  assert.equal(manifest.patchedVersions.fastify, '5.12.7');
  assert.equal(manifest.patchedVersions.zod, '4.6.7');
  assert.equal(manifest.patchedVersions['@grpc/grpc-js'], '1.14.5');
  assert.equal(manifest.patchedVersions['brace-expansion'], '5.0.12');
  assert.equal(manifest.runtimeGrantInventory.sourceHash, manifest.productionTree);
  assert.equal(manifest.runtimeGrantInventory.matrixUnchangedFrom, manifest.productionTree);
  assert.match(manifest.runtimeGrantInventory.policy, /no longer dependency-only/i);
  assert.equal(manifest.patches.length, 4);
  for (const patch of manifest.patches) {
    assert.equal(sha256(join(root, 'patches', patch.file)), patch.sha256, patch.file);
  }
  assert.match(manifest.sourceBinding.certainty, /proven/);
});

test('security patches mention patched pins and forbid vulnerable runtime versions', () => {
  const depPatch = readFileSync(join(root, 'patches/0001-runtime-deps-security.patch'), 'utf8');
  assert.match(depPatch, /fastify@5\.12\.7|"fastify": "5\.12\.7"/);
  assert.match(depPatch, /zod@4\.6\.7|"zod": "4\.6\.7"/);
  assert.match(depPatch, /brace-expansion": "5\.0\.12"|brace-expansion: 5\.0\.12/);
  assert.match(depPatch, /@grpc\/grpc-js": "1\.14\.5"|'@grpc\/grpc-js': 1\.14\.5/);
  assert.match(depPatch, /fast-uri": "3\.1\.9"|fast-uri: 3\.1\.9/);
  assert.match(depPatch, /fast-uri": "4\.2\.3"|fast-uri: 4\.2\.3/);
  assert.match(depPatch, /24\.22\.1-alpine@sha256:06d7adf3e0ef61a13f1d28682726366f97a15aa1888c934d3ecec86c33918b53/);
  assert.match(depPatch, /ca-certificates>=20261020-r0/);
  assert.doesNotMatch(depPatch, /npm install --force|pnpm add --force|forced runtime install/i);
  for (const bad of manifest.forbiddenVulnerableVersions) {
    // Removals (-) of vulnerable pins are expected; additions (+) must not reintroduce them.
    const added = depPatch
      .split('\n')
      .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
      .join('\n');
    assert.doesNotMatch(added, new RegExp(bad.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
  }
});

test('0002 JSON body parser patch maps known Fastify codes to 400 without trusting arbitrary statusCode', () => {
  const patch = readFileSync(join(root, 'patches/0002-json-body-parser-400.patch'), 'utf8');
  assert.match(patch, /FST_ERR_CTP_INVALID_JSON_BODY/);
  assert.match(patch, /FST_ERR_CTP_EMPTY_JSON_BODY/);
  assert.match(patch, /INVALID_JSON_BODY/);
  assert.match(patch, /error\.statusCode === 400/);
  assert.match(patch, /json-body-parser-errors\.test\.ts/);
  assert.doesNotMatch(patch, /runtime-grant-matrix\.json/);
  assert.doesNotMatch(patch, /\.sql/);
  // Must not widen to “any statusCode from thrown object”.
  assert.doesNotMatch(
    patch,
    /\+.*statusCode >= 400[\s\S]*INVALID_JSON_BODY|\+.*typeof error\.statusCode === "number"[\s\S]*INVALID_JSON_BODY/,
  );
});

test('0003 patch raises the remaining issue #370 pins without touching application code', () => {
  const patch = readFileSync(join(root, 'patches/0003-api-dependency-security-370.patch'), 'utf8');
  const files = [...patch.matchAll(/^diff --git a\/(\S+) b\//gmu)].map((m) => m[1]).sort();
  assert.deepEqual(files, [
    'apps/api/package.json',
    'apps/mobile/package.json',
    'apps/web/package.json',
    'package.json',
    'packages/contracts/package.json',
    'packages/source-test-utils/package.json',
    'pnpm-lock.yaml',
  ]);
  const added = patch
    .split('\n')
    .filter((line) => line.startsWith('+') && !line.startsWith('+++'))
    .join('\n');
  assert.match(added, /"@opentelemetry\/instrumentation-http": "0\.222\.0"/);
  assert.match(added, /"minimatch": "11\.0\.10"/);
  assert.match(added, /"vitest": "4\.1\.12"/);
  assert.match(added, /"vite": "8\.1\.7"/);
  assert.match(added, /"terser": "5\.51\.4"/);
  assert.match(added, /"source-map-js": "1\.3\.0"/);
  assert.match(added, /minimatch@11\.0\.10/);
  assert.equal(manifest.patchedVersions['@opentelemetry/instrumentation-http'], '0.222.0');
  assert.equal(manifest.patchedVersions.minimatch, '11.0.10');
  for (const bad of manifest.forbiddenVulnerableVersions) {
    assert.doesNotMatch(added, new RegExp(bad.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')), bad);
  }
});

test('prepare.py materializes candidate tree when local archived source is available', (t) => {
  const source = process.env.NUNI_API_SECURITY_SOURCE;
  if (!source || !existsSync(join(source, '.git'))) {
    t.skip('NUNI_API_SECURITY_SOURCE not set');
    return;
  }
  const result = spawnSync(
    'python3',
    [join(root, 'prepare.py'), '--source', source, '--skip-docker', '--print-plan'],
    { encoding: 'utf8' },
  );
  assert.equal(result.status, 0, result.stderr || result.stdout);
  const plan = JSON.parse(result.stdout);
  assert.equal(plan.candidateTree, manifest.candidateTree);
  assert.equal(plan.productionTree, manifest.productionTree);
  assert.equal(plan.imageTag, manifest.imageTag);
  assert.equal(plan.deploys, false);
  assert.equal(plan.runsMigrations, false);
});

test('current-base 候選疊在現行正式來源 6d4a8981 上，且 patch 校驗碼一致', () => {
  const base = JSON.parse(readFileSync(join(root, 'current-base/source.json'), 'utf8'));
  assert.equal(base.baseTree, '6d4a898131e24530c7dac9eb70fb36243e825b14');
  assert.equal(base.rollbackRevision, base.baseTree);
  assert.equal(
    base.rollbackImage,
    'registry.fly.io/nuni-api@sha256:a0b2bd6c5e28919438c4e8d954b671ecbe5585228333351d33314299af172b9a',
  );
  assert.equal(base.baseImage, base.rollbackImage);
  assert.equal(base.candidateTree, 'ce60150ace32def36e1565952e4b63313fb05794');
  assert.equal(base.patches.at(-1).resultTree, base.candidateTree);
  assert.deepEqual(
    base.patches.map((p) => p.file),
    ['0001-runtime-deps-security.patch', '0003-api-dependency-security-370.patch', '0004-runtime-node-24.23.0.patch'],
  );
  for (const patch of base.patches) {
    assert.equal(sha256(join(root, 'patches', patch.file)), patch.sha256, patch.file);
    assert.match(patch.resultTree, /^[0-9a-f]{40}$/);
  }
  assert.match(base.imageDigest, /^sha256:[0-9a-f]{64}$/);
  assert.deepEqual(base.machines.started, ['857656ef1e7798', 'd897e35f345428']);
  assert.equal(base.machines.doNotTouch, '8303d0c7191918');
  assert.deepEqual(base.requiredMigrations, ['284_tronclass_account_closure_outbox', '285_platform_agent_awareness']);
  assert.equal(base.deploys, false);
  assert.equal(base.runsMigrations, false);
  const nodePatch = readFileSync(join(root, 'patches/0004-runtime-node-24.23.0.patch'), 'utf8');
  const files = [...nodePatch.matchAll(/^diff --git a\/(\S+) b\//gmu)].map((m) => m[1]);
  assert.deepEqual(files, ['apps/api/Dockerfile']);
  assert.match(nodePatch, /^\+FROM node:24\.23\.0-alpine@sha256:c20202e30389495313c0525dea9595a486ff2b09dda6bdf40bf95706e2498a54 AS base$/m);
  assert.ok(base.runtimeNodeImage && nodePatch.includes(base.runtimeNodeImage));
  const verify = spawnSync('python3', [join(root, 'current-base/prepare.py'), '--verify-only'], { encoding: 'utf8' });
  assert.equal(verify.status, 0, verify.stderr || verify.stdout);
});
