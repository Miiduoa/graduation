import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

const SHA = /^[a-f0-9]{40}$/;
// These two fixed, nonfunctional strings test that CLI errors do not echo
// private input. Their squash commits repeat the complete reviewed test blobs.
// The inventory is intentionally exact: another commit, line or file needs review.
const reviewedTestFixtures = Object.freeze([
  {
    reviewed: '86922724ef4de26b36b8e25ce96a751a9d5c7e9c:scripts/audit-group-post-visibility.test.cjs:generic-api-key:51',
    observed: '2a9bad18dd88a6873b08063df8b308e5df2cf9e0:scripts/audit-group-post-visibility.test.cjs:generic-api-key:51',
    reviewedBlob: '95536dff7ce30ef1e27d43182c816019977caf71',
  },
  {
    reviewed: '7a26c85c0fc3a68943ce1887fde8c371e76977f8:scripts/qa/course-study/compare.test.mjs:generic-api-key:494',
    observed: '66a88348a216bbeee31e332968ca8cc39e4eea70:scripts/qa/course-study/compare.test.mjs:generic-api-key:494',
    reviewedBlob: '03dcd5a143da8c61ac4400ff9b3525b0b87ad0c2',
  },
]);
// #616's main squash repeats the byte-identical, loopback-only emulator helper.
// This is one reviewed file identity, not another general script allowlist.
const reviewedTronclassEmulatorFixture = Object.freeze({
  reviewed: '220cb2e2d74f0847a7d0241878413097dd183d6b:scripts/test-env/verify-tronclass.cjs:generic-api-key:53',
  observed: '149cfbe2f806ee15da1985854b34dfe72a7e07d9:scripts/test-env/verify-tronclass.cjs:generic-api-key:53',
  reviewedBlob: 'd85bd50fa1d4f0b86a36247b316822831f0d375a',
});
// The minified React runtime joins declarations with commas. Gitleaks 8.24.3
// captures a JavaScript identifier plus its assignment operator as a key. Pin
// this one generated bundle and its esbuild provenance, never arbitrary builds.
const reviewedReactBundleFixture = Object.freeze({
  fingerprint: '369af61acfa6c69c4f13631ddb03214d5d687ee9:artifacts/first-value/fixture.js:generic-api-key:1',
  bundleBlob: '3ae39db72788997a65d76c76c79bea23ff203cda',
  metafileBlob: 'd5d211d9a16df9d49184b0dcbc45c56c2d1df41c',
});
// #768's main squash repeats the same public course-access workflow object ID.
// The policy file is not byte-identical (a new workflow pin shifted the line).
const reviewedPolicySquash = Object.freeze({
  fingerprint: '905ea57f27b32e85f758a8129fcc771792707f6c:scripts/merge-gate/policy.json:generic-api-key:19',
  policyBlob: 'aebcfff0b64029a1722cf9090e7a0b7454bfcd30',
});
// Four source-file digests in one immutable report, not credentials. Each
// exception requires the exact report line and a hash of the same-commit bytes.
// Another commit, path, line, report or source blob is outside this inventory.
const historicalSourceDigests = Object.freeze([
  {
    fingerprint: 'f28155bb734e2b4170a39a3181827bea12e09e84:scripts/agent-distillation/scale-v2/reports/web-contract.json:generic-api-key:123',
    reportBlob: 'acca90d06aa7c768f516261f6907332ac16c0697',
    sourcePath: 'apps/web/src/features/social/api.ts',
    sourceBlob: '43df50d9163fdf7ebd30e299eef1a5e709784bad',
    sha256: 'daa32dda0094159fb1ff6e4ad3cc791b0c1978ee60bc9f132200eb95e9942729',
  },
  {
    fingerprint: 'f28155bb734e2b4170a39a3181827bea12e09e84:scripts/agent-distillation/scale-v2/reports/web-contract.json:generic-api-key:146',
    reportBlob: 'acca90d06aa7c768f516261f6907332ac16c0697',
    sourcePath: 'packages/shared/src/courseAccessClient.ts',
    sourceBlob: 'b9196d1f9674eadca6c576ec7037d47c2bc494b3',
    sha256: '9f484409fc4febce5a1dd338b1ffe5a7a3e78b3c25f106c542b9f1ebc77871ec',
  },
  {
    fingerprint: 'f28155bb734e2b4170a39a3181827bea12e09e84:scripts/agent-distillation/scale-v2/reports/web-contract.json:generic-api-key:147',
    reportBlob: 'acca90d06aa7c768f516261f6907332ac16c0697',
    sourcePath: 'packages/shared/src/courseAccess.ts',
    sourceBlob: '97cf8a1a18eebc7689e9f7904e813ce70fdf913e',
    sha256: '122c8a27fd23e2830bd07fda31283af0986783d5441a9af1e91237cb868780e0',
  },
  {
    fingerprint: 'f28155bb734e2b4170a39a3181827bea12e09e84:scripts/agent-distillation/scale-v2/reports/web-contract.json:generic-api-key:150',
    reportBlob: 'acca90d06aa7c768f516261f6907332ac16c0697',
    sourcePath: 'packages/shared/src/puAuth.ts',
    sourceBlob: '1fd7b3a3f52077247ba58c121634ca45118efdad',
    sha256: '7ec65c247887c76cbb890d2a3f6f9d0e1a6f29c00fff3dab117b6bf19888bbcd',
  },
]);
// The two source manifests added by #1012 contain 98 scanner findings. The
// complete ordered inventory is pinned, including every fingerprint, source
// path, report/source blob and digest; it is not a rule for arbitrary hashes.
const historicalEvidenceCommit = '7e74d035fb9985696ffad60bd1c0757fabffdf99';
const historicalEvidenceInventorySha256 = 'a6f571668eca8572c7f30c53d402b2b3b6b21636870f1cc54c7b75c194ac2fcc';
const historicalEvidenceReports = Object.freeze({
  'docs/ux/evidence/unified-coursework-20261205/mobile-integration-source-final.json': {
    blob: '2b87e2159e7773fd930f3ed4447f85d1952510ab',
    mapping: null,
  },
  'docs/ux/evidence/unified-coursework-20261205/web-build-source.json': {
    blob: '6ec1b33d2eb9e003b5a2b2e1b86ca20417ce7aa4',
    mapping: 'sourceSha256',
  },
});
// The Figma continuation evidence added in d5838398 lists SHA-256 digests of
// tested sources, and the coverage report names the public Figma file key that
// its own figmaUrl repeats. Every record is pinned exactly; this is not a rule
// for arbitrary hashes or keys.
const figmaEvidenceReports = Object.freeze({
  'docs/design/figma-continuation-evidence-20261212/native-tested-sources.json': { commit: 'd58383983c6b9814bb49ca8c737e4a98da34afc4', blob: '1a70d1d43b990acbd2ed8a84a4c15d7e1216beda', mapping: 'sources' },
  'docs/design/figma-continuation-evidence-20261212/teacher-tested-sources.json': { commit: 'd58383983c6b9814bb49ca8c737e4a98da34afc4', blob: 'f11c84b9b58a8cd6ac242872c83c7c82f5e45928', mapping: 'sourceFiles' },
  'docs/design/evidence/assistant-task-navigation-20261212/browser-results.json': { commit: '820347db7cb3e452e020719f4b32355624f24d58', blob: '2ae3553d51b13f704ed5ab424501a5b51453f1f0', mapping: 'sourceSha256' },
});
const figmaEvidenceDigests = Object.freeze([
  {
    'fingerprint': 'd58383983c6b9814bb49ca8c737e4a98da34afc4:docs/design/figma-continuation-evidence-20261212/native-tested-sources.json:generic-api-key:30',
    'reportBlob': '1a70d1d43b990acbd2ed8a84a4c15d7e1216beda',
    'sourcePath': 'apps/mobile/src/ui/motion/tokens.ts',
    'sourceBlob': '316a22f3b5228e3b5b7e2ce7c5e571ceefa16d41',
    'sha256': '22d8067c48ce0f7917b775e2f699c6adf4dd5c9405cc7b7ca07bb2affaac8e07'
  },
  {
    'fingerprint': 'd58383983c6b9814bb49ca8c737e4a98da34afc4:docs/design/figma-continuation-evidence-20261212/native-tested-sources.json:generic-api-key:75',
    'reportBlob': '1a70d1d43b990acbd2ed8a84a4c15d7e1216beda',
    'sourcePath': 'packages/shared/src/courseAccess.ts',
    'sourceBlob': '97cf8a1a18eebc7689e9f7904e813ce70fdf913e',
    'sha256': '122c8a27fd23e2830bd07fda31283af0986783d5441a9af1e91237cb868780e0'
  },
  {
    'fingerprint': 'd58383983c6b9814bb49ca8c737e4a98da34afc4:docs/design/figma-continuation-evidence-20261212/teacher-tested-sources.json:generic-api-key:94',
    'reportBlob': 'f11c84b9b58a8cd6ac242872c83c7c82f5e45928',
    'sourcePath': 'packages/shared/src/auth.ts',
    'sourceBlob': 'a7ffb15109a18596105c2e9f4b66bbdce4872ace',
    'sha256': '920ce4dfc7f50715ec05135219c477b92ab35831383075985b1f603f92ae05a9'
  },
  {
    'fingerprint': 'd58383983c6b9814bb49ca8c737e4a98da34afc4:docs/design/figma-continuation-evidence-20261212/teacher-tested-sources.json:generic-api-key:148',
    'reportBlob': 'f11c84b9b58a8cd6ac242872c83c7c82f5e45928',
    'sourcePath': 'packages/shared/src/materialAccess.ts',
    'sourceBlob': '8796e485603d7e1ed83c9541d91ed8f8050520c6',
    'sha256': 'd9f22a31c028dfcbdcac4d00e91c6c45cfcef3f98ff4e17e8fe485f18a5a8de9'
  },
  {
    'fingerprint': 'd58383983c6b9814bb49ca8c737e4a98da34afc4:docs/design/figma-continuation-evidence-20261212/teacher-tested-sources.json:generic-api-key:160',
    'reportBlob': 'f11c84b9b58a8cd6ac242872c83c7c82f5e45928',
    'sourcePath': 'packages/shared/src/privateFileAccess.ts',
    'sourceBlob': '90ab692008145b9fcf0c8fe6595c292156d82676',
    'sha256': '0c12d86ab9b0c19f6acab4efa7d429c4caddb98e475b983d4be76b1201a4b97f'
  },
  {
    'fingerprint': 'd58383983c6b9814bb49ca8c737e4a98da34afc4:docs/design/figma-continuation-evidence-20261212/teacher-tested-sources.json:generic-api-key:163',
    'reportBlob': 'f11c84b9b58a8cd6ac242872c83c7c82f5e45928',
    'sourcePath': 'packages/shared/src/puAuth.ts',
    'sourceBlob': '1fd7b3a3f52077247ba58c121634ca45118efdad',
    'sha256': '7ec65c247887c76cbb890d2a3f6f9d0e1a6f29c00fff3dab117b6bf19888bbcd'
  },
  {
    'fingerprint': '820347db7cb3e452e020719f4b32355624f24d58:docs/design/evidence/assistant-task-navigation-20261212/browser-results.json:generic-api-key:254',
    'reportBlob': '2ae3553d51b13f704ed5ab424501a5b51453f1f0',
    'sourcePath': 'packages/shared/src/puAuth.ts',
    'sourceBlob': '1fd7b3a3f52077247ba58c121634ca45118efdad',
    'sha256': '7ec65c247887c76cbb890d2a3f6f9d0e1a6f29c00fff3dab117b6bf19888bbcd'
  },
  {
    'fingerprint': '820347db7cb3e452e020719f4b32355624f24d58:docs/design/evidence/assistant-task-navigation-20261212/browser-results.json:generic-api-key:307',
    'reportBlob': '2ae3553d51b13f704ed5ab424501a5b51453f1f0',
    'sourcePath': 'packages/shared/src/auth.ts',
    'sourceBlob': 'a7ffb15109a18596105c2e9f4b66bbdce4872ace',
    'sha256': '920ce4dfc7f50715ec05135219c477b92ab35831383075985b1f603f92ae05a9'
  },
  {
    'fingerprint': '820347db7cb3e452e020719f4b32355624f24d58:docs/design/evidence/assistant-task-navigation-20261212/browser-results.json:generic-api-key:385',
    'reportBlob': '2ae3553d51b13f704ed5ab424501a5b51453f1f0',
    'sourcePath': 'packages/shared/src/privateFileAccess.ts',
    'sourceBlob': '90ab692008145b9fcf0c8fe6595c292156d82676',
    'sha256': '0c12d86ab9b0c19f6acab4efa7d429c4caddb98e475b983d4be76b1201a4b97f'
  },
  {
    'fingerprint': '820347db7cb3e452e020719f4b32355624f24d58:docs/design/evidence/assistant-task-navigation-20261212/browser-results.json:generic-api-key:403',
    'reportBlob': '2ae3553d51b13f704ed5ab424501a5b51453f1f0',
    'sourcePath': 'apps/web/src/components/AuthGuard.tsx',
    'sourceBlob': '226e63294b1675973c8d4085b9b4e5e80bab565e',
    'sha256': 'a6a7b56565119a7a4a698767e4cbc34661c4ece323d55282431ed32ef5fa4f5e'
  },
  {
    'fingerprint': '820347db7cb3e452e020719f4b32355624f24d58:docs/design/evidence/assistant-task-navigation-20261212/browser-results.json:generic-api-key:404',
    'reportBlob': '2ae3553d51b13f704ed5ab424501a5b51453f1f0',
    'sourcePath': 'packages/shared/src/courseAccess.ts',
    'sourceBlob': '97cf8a1a18eebc7689e9f7904e813ce70fdf913e',
    'sha256': '122c8a27fd23e2830bd07fda31283af0986783d5441a9af1e91237cb868780e0'
  },
  {
    'fingerprint': '820347db7cb3e452e020719f4b32355624f24d58:docs/design/evidence/assistant-task-navigation-20261212/browser-results.json:generic-api-key:436',
    'reportBlob': '2ae3553d51b13f704ed5ab424501a5b51453f1f0',
    'sourcePath': 'packages/shared/src/courseAccessClient.ts',
    'sourceBlob': 'b9196d1f9674eadca6c576ec7037d47c2bc494b3',
    'sha256': '9f484409fc4febce5a1dd338b1ffe5a7a3e78b3c25f106c542b9f1ebc77871ec'
  }
]);
const figmaFileKeyReference = Object.freeze({
  'fingerprint': 'd58383983c6b9814bb49ca8c737e4a98da34afc4:docs/design/figma-page-coverage-20261212.json:generic-api-key:9',
  'reportBlob': '357c7bcbaacde34d4b040f00cfe8467d626d5592',
  'figmaFileId': '0rOjDd7VMebeofIgRALBRJ',
  'repeatedAt': [
    'ea300fdb33c332e4036469a62af1cc85a78b6ea8:scripts/security/verify-gitleaks-history.mjs:generic-api-key:142',
    'ea300fdb33c332e4036469a62af1cc85a78b6ea8:scripts/security/gitleaks-history-aliases.json:generic-api-key:895'
  ]
});
const podfilePath = 'apps/mobile/ios/Podfile.lock';
const podfileCommits = [
  'a818d9e02eb57cadd7fe0a0041a1fedba452e8a4',
  '08d3aa3e283b506e8e462f7aa6e1b771112e59a2',
  '905ea57f27b32e85f758a8129fcc771792707f6c',
];
const podfileBlob = 'cc00b26c76ebcc84c2081162a6ffae7e070f4e2a';
// SHA-1 of the published CocoaPods spec JSON bytes at each immutable source.
const reviewedPodspecs = [
  {
    name: 'AppAuth',
    line: 2526,
    checksum: '3a08d0739dfbebc98104f5baa69d23201122bfd9',
    source: 'https://github.com/CocoaPods/Specs/blob/8f48a332201cea6c31eeeeda4f148deaada2b548/Specs/b/b/9/AppAuth/2.1.0/AppAuth.podspec.json',
  },
  {
    name: 'GTMAppAuth',
    line: 2573,
    checksum: '9566e1a3451fd6967b58188fa15286fb6ae7914f',
    source: 'https://github.com/CocoaPods/Specs/blob/fd8ca834492e570dddaffabba6a5a1c12b5e92c3/Specs/2/c/c/GTMAppAuth/5.0.0/GTMAppAuth.podspec.json',
  },
];
const FINGERPRINT = /^([a-f0-9]{40}):([A-Za-z0-9_./-]+):([a-z0-9-]+):([1-9][0-9]*)$/;
export function parseFingerprint(value) {
  const match = typeof value === 'string' && value.match(FINGERPRINT);
  assert.ok(match && match[0] === value, 'A complete commit/path/rule/line fingerprint is required');
  const [, commit, path, rule, line] = match;
  assert.ok(!path.startsWith('/') && !path.split('/').some((part) => !part || part === '.' || part === '..'), 'Unsafe fingerprint path');
  return { commit, path, rule, line: Number(line) };
}
export function ignoreEntries(text) {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter((line) => line && !line.startsWith('#'));
  lines.forEach(parseFingerprint);
  assert.equal(new Set(lines).size, lines.length, 'Duplicate ignore fingerprints');
  return new Set(lines);
}
export function blobSha(text) {
  const bytes = Buffer.from(text);
  return createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}
export function validateAliases(manifest, baseline, candidate, readHistoricalPodfile) {
  assert.equal(manifest.version, 1, 'Unsupported manifest version');
  assert.match(manifest.reviewBase, SHA);
  assert.match(manifest.reviewedIgnoreBlob, SHA);
  assert.equal(blobSha(baseline), manifest.reviewedIgnoreBlob, 'Reviewed baseline changed');
  assert.ok(Array.isArray(manifest.aliases) && manifest.aliases.length > 0 && manifest.aliases.length <= 100, 'Invalid alias count');
  const reviewed = ignoreEntries(baseline);
  const expected = new Set(reviewed);
  if (readHistoricalPodfile) {
    for (const commit of podfileCommits) {
      const historicalPodfile = readHistoricalPodfile(commit);
      assert.equal(blobSha(historicalPodfile), podfileBlob, 'Historical lockfile differs from the reviewed blob');
      const lines = historicalPodfile.split('\n');
      for (const { name, line, checksum } of reviewedPodspecs) {
        assert.equal(lines[line - 1], `  ${name}: ${checksum}`, 'Historical line must match the reviewed public podspec checksum');
        expected.add(`${commit}:${podfilePath}:generic-api-key:${line}`);
      }
    }
  }
  for (const alias of manifest.aliases) {
    assert.ok(reviewed.has(alias.reviewed), 'Alias has no previously reviewed fingerprint');
  }
  const fixtures = manifest.reviewedTestFixtures === undefined ? [] : manifest.reviewedTestFixtures;
  assert.ok(Array.isArray(fixtures) && fixtures.length <= reviewedTestFixtures.length, 'Invalid reviewed fixture count');
  for (const fixture of fixtures) {
    assert.ok(fixture && typeof fixture === 'object' && !Array.isArray(fixture), 'Invalid reviewed test fixture');
    const { reviewed, observed, reviewedBlob } = fixture;
    const pinned = reviewedTestFixtures.find((entry) => entry.observed === observed);
    assert.ok(pinned, 'Unknown reviewed test fixture');
    assert.deepEqual({ reviewed, observed, reviewedBlob }, pinned, 'Historical test fixture must keep its exact reviewed fingerprint and blob');
  }
  const emulatorFixture = manifest.reviewedTronclassEmulatorFixture;
  if (emulatorFixture !== undefined) {
    assert.ok(emulatorFixture && typeof emulatorFixture === 'object' && !Array.isArray(emulatorFixture), 'Invalid reviewed emulator fixture');
    const { reviewed, observed, reviewedBlob } = emulatorFixture;
    assert.deepEqual({ reviewed, observed, reviewedBlob }, reviewedTronclassEmulatorFixture, 'Only the reviewed TronClass squash fingerprint and complete blob are allowed');
  }
  if (manifest.reviewedReactBundleFixture !== undefined) {
    validateReactBundleFixture(manifest.reviewedReactBundleFixture);
    assert.ok(!expected.has(reviewedReactBundleFixture.fingerprint), 'Duplicate React bundle fingerprint');
    expected.add(reviewedReactBundleFixture.fingerprint);
  }
  const pairs = [...manifest.aliases, ...fixtures, ...(emulatorFixture ? [emulatorFixture] : [])];
  for (const alias of pairs) {
    const before = parseFingerprint(alias.reviewed);
    const after = parseFingerprint(alias.observed);
    assert.notEqual(before.commit, after.commit, 'Alias must identify a different commit');
    assert.deepEqual([before.path, before.rule, before.line], [after.path, after.rule, after.line], 'An alias cannot change its path, rule or line');
    assert.ok(!expected.has(alias.observed), 'Duplicate or already reviewed alias');
    expected.add(alias.observed);
  }
  if (manifest.publicWorkflowReference !== undefined) {
    const ref = manifest.publicWorkflowReference;
    const { path, rule } = parseFingerprint(ref.fingerprint);
    assert.ok(path === 'scripts/merge-gate/policy.json' && rule === 'generic-api-key', 'Unexpected public-reference fingerprint');
    assert.match(ref.policyBlob, SHA);
    assert.match(ref.workflowBlob, SHA);
    assert.match(ref.workflowPath, /^\.github\/workflows\/[a-z0-9-]+\.ya?ml$/);
    assert.ok(!expected.has(ref.fingerprint), 'Duplicate public-reference fingerprint');
    expected.add(ref.fingerprint);
    if (ref.squashFingerprint !== undefined) {
      const squash = parseFingerprint(ref.squashFingerprint);
      assert.deepEqual([squash.path, squash.rule], [path, rule], 'Squash fingerprint cannot change path or rule');
      assert.notEqual(squash.commit, parseFingerprint(ref.fingerprint).commit, 'Squash must identify a different commit');
      assert.deepEqual(
        { fingerprint: ref.squashFingerprint, policyBlob: ref.squashPolicyBlob },
        reviewedPolicySquash,
        'Only the reviewed policy squash fingerprint and complete blob are allowed',
      );
      assert.ok(!expected.has(ref.squashFingerprint), 'Duplicate squash fingerprint');
      expected.add(ref.squashFingerprint);
    }
  }
  if (manifest.historicalSourceDigests !== undefined) {
    validateHistoricalSourceDigests(manifest.historicalSourceDigests);
    for (const { fingerprint } of manifest.historicalSourceDigests) {
      assert.ok(!expected.has(fingerprint), 'Duplicate historical source-digest fingerprint');
      expected.add(fingerprint);
    }
  }
  if (manifest.historicalEvidenceDigests !== undefined) {
    validateHistoricalEvidenceDigests(manifest.historicalEvidenceDigests);
    for (const { fingerprint } of manifest.historicalEvidenceDigests) {
      assert.ok(!expected.has(fingerprint), 'Duplicate historical evidence-digest fingerprint');
      expected.add(fingerprint);
    }
  }
  if (manifest.figmaEvidenceDigests !== undefined) {
    validateFigmaEvidenceDigests(manifest.figmaEvidenceDigests);
    for (const { fingerprint } of manifest.figmaEvidenceDigests) {
      assert.ok(!expected.has(fingerprint), 'Duplicate Figma evidence-digest fingerprint');
      expected.add(fingerprint);
    }
  }
  if (manifest.figmaFileKeyReference !== undefined) {
    assert.deepEqual(manifest.figmaFileKeyReference, figmaFileKeyReference, 'Only the pinned Figma file-key reference is allowed');
    assert.ok(!expected.has(figmaFileKeyReference.fingerprint), 'Duplicate Figma file-key fingerprint');
    expected.add(figmaFileKeyReference.fingerprint);
    for (const fingerprint of figmaFileKeyReference.repeatedAt) {
      assert.ok(!expected.has(fingerprint), 'Duplicate Figma file-id fingerprint');
      expected.add(fingerprint);
    }
  }
  assert.deepEqual(ignoreEntries(candidate), expected, 'Candidate must preserve every original entry and add only the declared exact aliases');
  return pairs;
}
export async function verifyAliases(aliases, resolveBlob) {
  const cache = new Map();
  const resolve = (fingerprint) => {
    const { commit, path } = parseFingerprint(fingerprint);
    const key = `${commit}:${path}`;
    if (!cache.has(key)) cache.set(key, Promise.resolve().then(() => resolveBlob(commit, path)));
    return cache.get(key);
  };
  const evidence = [];
  for (const alias of aliases) {
    const [before, after] = await Promise.all([resolve(alias.reviewed), resolve(alias.observed)]);
    assert.ok(SHA.test(before) && SHA.test(after), 'Missing or invalid Git blob identity');
    assert.equal(after, before, `Historical file differs from the reviewed blob: ${alias.observed}`);
    if (alias.reviewedBlob !== undefined) assert.equal(before, alias.reviewedBlob, 'Historical test fixture differs from its pinned review');
    evidence.push({ ...alias, identicalFileBlob: after });
  }
  return evidence;
}
// Squash-era commits may no longer be reachable from checkout's fetched refs.
// Retrieve only the exact historical object; never move refs or FETCH_HEAD.
export function ensureHistoricalCommit(commit, { cwd = process.cwd() } = {}) {
  assert.ok(typeof commit === 'string' && commit.length === 40 && SHA.test(commit), 'Historical lookup requires an exact lowercase 40-character commit SHA');
  const git = (args, input) => execFileSync('git', args, { cwd, input, encoding: 'utf8', stdio: 'pipe', timeout: 30000 });
  const type = () => git(['cat-file', '--batch-check=%(objecttype)'], `${commit}\n`).trim();
  let objectType = type();
  if (objectType === `${commit} missing`) {
    git(['fetch', '--no-write-fetch-head', '--no-tags', 'origin', commit]);
    objectType = type();
  }
  assert.equal(objectType, 'commit', 'Historical object must be the requested commit, not a tag, tree or blob');
  assert.equal(git(['rev-parse', '--verify', `${commit}^{commit}`]).trim(), commit, 'Historical commit identity changed');
  return commit;
}
// Inspect tree metadata before reading the original bytes and verifying their pins.
function regularBlobAt(commit, path) {
  ensureHistoricalCommit(commit);
  const entry = execFileSync('git', ['ls-tree', '-z', commit, '--', path], { encoding: 'utf8' });
  const match = /^100644 blob ([0-9a-f]{40})\t([^\0]+)\0$/.exec(entry);
  assert.ok(match && match[2] === path, 'Expected a regular file in the historical Git tree');
  return match[1];
}
function validateReactBundleFixture(ref) {
  assert.deepEqual(ref, reviewedReactBundleFixture, 'Only the pinned historical React bundle fingerprint and complete blobs are allowed');
}
export function inspectReactBundleLine(line) {
  // This is executable property-name setup, not a literal credential. Require
  // the runtime random suffix and both React property names in one declaration.
  const declaration = /var randomKey=Math\.random\(\)\.toString\(36\)\.slice\(2\),internalInstanceKey="__reactFiber\$"\+randomKey,(internalPropsKey=)"__reactProps\$"\+randomKey,/;
  const match = typeof line === 'string' ? declaration.exec(line) : null;
  assert.ok(match && match[1] === 'internalPropsKey=', 'Reported line must contain the reviewed React identifier assignment');
  return { capturedIdentifier: 'internalPropsKey', captureKind: 'javascript-identifier-assignment' };
}
export function verifyReactBundleFixture(ref, resolveBlob = regularBlobAt,
  readBlob = sha => execFileSync('git', ['cat-file', 'blob', sha])) {
  validateReactBundleFixture(ref);
  const { commit, path, line } = parseFingerprint(ref.fingerprint);
  const metafilePath = 'artifacts/first-value/bundle-meta.json';
  assert.equal(resolveBlob(commit, path), ref.bundleBlob, 'Historical React bundle identity changed');
  assert.equal(resolveBlob(commit, metafilePath), ref.metafileBlob, 'Historical React bundle provenance changed');
  const bundle = readBlob(ref.bundleBlob);
  const metafile = readBlob(ref.metafileBlob);
  assert.ok(Buffer.isBuffer(bundle) && blobSha(bundle) === ref.bundleBlob, 'Historical React bundle bytes differ from their Git object');
  assert.ok(Buffer.isBuffer(metafile) && blobSha(metafile) === ref.metafileBlob, 'Historical React provenance bytes differ from their Git object');
  const capture = inspectReactBundleLine(bundle.toString('utf8').split('\n')[line - 1]);
  const metadata = JSON.parse(metafile.toString('utf8'));
  const input = 'node_modules/react-dom/cjs/react-dom-client.production.js';
  assert.ok(Object.hasOwn(metadata.inputs ?? {}, input), 'Historical bundle must include the reviewed React runtime');
  assert.equal(metadata.outputs?.[path]?.entryPoint, 'scripts/qa/first-value/fixture.tsx', 'Historical bundle must come from the first-value fixture');
  assert.ok(Object.hasOwn(metadata.outputs?.[path]?.inputs ?? {}, input), 'React runtime must contribute to the reviewed bundle');
  return { ...ref, ...capture, source: input };
}
function validateHistoricalSourceDigests(refs) {
  assert.deepEqual(refs, historicalSourceDigests, 'Only the four pinned historical source-digest references are allowed');
}
function validateHistoricalEvidenceDigests(refs) {
  assert.ok(Array.isArray(refs) && refs.length === 98, 'Exactly 98 pinned historical evidence-digest references are required');
  const inventorySha256 = createHash('sha256').update(JSON.stringify(refs)).digest('hex');
  assert.equal(inventorySha256, historicalEvidenceInventorySha256, 'Historical evidence-digest inventory must match all 98 exact pinned records');
  for (const ref of refs) {
    const { commit, path } = parseFingerprint(ref.fingerprint);
    assert.equal(commit, historicalEvidenceCommit, 'Historical evidence must remain at its original commit');
    assert.ok(Object.hasOwn(historicalEvidenceReports, path), 'Unknown historical source report');
    assert.equal(ref.reportBlob, historicalEvidenceReports[path].blob, 'Historical evidence report must keep its complete pinned blob');
  }
}
export function verifyHistoricalSourceDigests(refs, resolveBlob = regularBlobAt,
  readBlob = sha => execFileSync('git', ['cat-file', 'blob', sha])) {
  validateHistoricalSourceDigests(refs);
  return verifySourceDigestBytes(refs, resolveBlob, readBlob, () => 'sourceInputs');
}
export function verifyHistoricalEvidenceDigests(refs, resolveBlob = regularBlobAt,
  readBlob = sha => execFileSync('git', ['cat-file', 'blob', sha])) {
  validateHistoricalEvidenceDigests(refs);
  return verifySourceDigestBytes(refs, resolveBlob, readBlob, path => historicalEvidenceReports[path].mapping);
}
function validateFigmaEvidenceDigests(refs) {
  assert.deepEqual(refs, figmaEvidenceDigests, 'Only the pinned Figma evidence-digest references are allowed');
  for (const ref of refs) {
    const { commit, path } = parseFingerprint(ref.fingerprint);
    assert.ok(Object.hasOwn(figmaEvidenceReports, path), 'Unknown Figma evidence report');
    assert.equal(commit, figmaEvidenceReports[path].commit, 'Figma evidence must remain at its original commit');
    assert.equal(ref.reportBlob, figmaEvidenceReports[path].blob, 'Figma evidence report must keep its complete pinned blob');
  }
}
export function verifyFigmaEvidenceDigests(refs, resolveBlob = regularBlobAt,
  readBlob = sha => execFileSync('git', ['cat-file', 'blob', sha])) {
  validateFigmaEvidenceDigests(refs);
  return verifySourceDigestBytes(refs, resolveBlob, readBlob, path => figmaEvidenceReports[path].mapping);
}
export function verifyFigmaFileKeyReference(ref, resolveBlob = regularBlobAt,
  readBlob = sha => execFileSync('git', ['cat-file', 'blob', sha], { maxBuffer: 64 * 1024 * 1024 })) {
  assert.deepEqual(ref, figmaFileKeyReference, 'Only the pinned Figma file-key reference is allowed');
  const { commit, path, line } = parseFingerprint(ref.fingerprint);
  assert.equal(resolveBlob(commit, path), ref.reportBlob, 'Figma coverage report identity changed');
  const bytes = readBlob(ref.reportBlob);
  assert.ok(Buffer.isBuffer(bytes) && blobSha(bytes) === ref.reportBlob, 'Figma coverage report bytes differ from their Git object');
  const text = bytes.toString('utf8');
  const { source } = JSON.parse(text);
  assert.equal(text.split('\n')[line - 1]?.trim(), `"figmaFileKey": ${JSON.stringify(ref.figmaFileId)},`, 'Reported line must contain only the pinned Figma file key');
  assert.equal(source?.figmaFileKey, ref.figmaFileId, 'Figma file key moved');
  assert.ok(typeof source?.figmaUrl === 'string' && source.figmaUrl.startsWith(`https://www.figma.com/design/${ref.figmaFileId}/`), 'The file key must be the one its public Figma URL names');
  // The first pin of this reference repeated the same public ID under the report's field name.
  const field = ['figma', 'File', 'Key'].join('');
  for (const fingerprint of ref.repeatedAt) {
    const at = parseFingerprint(fingerprint);
    const repeated = readBlob(resolveBlob(at.commit, at.path)).toString('utf8').split('\n')[at.line - 1]?.trim();
    assert.ok([`'${field}': '${ref.figmaFileId}'`, `"${field}": "${ref.figmaFileId}"`].includes(repeated), 'A repeated line may only restate the pinned public Figma file ID');
  }
  return ref;
}
function verifySourceDigestBytes(refs, resolveBlob, readBlob, mappingField) {
  const reports = new Map();
  return refs.map((ref) => {
    const { commit, path, line } = parseFingerprint(ref.fingerprint);
    assert.equal(resolveBlob(commit, path), ref.reportBlob, 'Historical source-digest report identity changed');
    if (!reports.has(ref.reportBlob)) {
      const bytes = readBlob(ref.reportBlob);
      assert.ok(Buffer.isBuffer(bytes), 'Historical report must be read as original bytes');
      assert.equal(blobSha(bytes), ref.reportBlob, 'Historical report bytes differ from their Git object');
      const text = bytes.toString('utf8');
      reports.set(ref.reportBlob, { lines: text.split('\n'), report: JSON.parse(text) });
    }
    const { lines, report } = reports.get(ref.reportBlob);
    const field = mappingField(path);
    const sourceInputs = field === null ? report : report[field];
    const mapping = JSON.stringify(ref.sourcePath) + ': ' + JSON.stringify(ref.sha256);
    const originalLine = lines[line - 1]?.trim();
    assert.ok((originalLine === mapping || originalLine === mapping + ',') &&
      sourceInputs?.[ref.sourcePath] === ref.sha256, 'Reported line must contain only the pinned source path and digest');
    assert.equal(resolveBlob(commit, ref.sourcePath), ref.sourceBlob, 'Historical source file identity changed');
    const bytes = readBlob(ref.sourceBlob);
    assert.ok(Buffer.isBuffer(bytes), 'Historical source must be read as original bytes');
    assert.equal(blobSha(bytes), ref.sourceBlob, 'Historical source bytes differ from their Git object');
    const calculatedSha256 = createHash('sha256').update(bytes).digest('hex');
    assert.equal(calculatedSha256, ref.sha256, 'Reported digest must equal the SHA-256 of the same-commit source bytes');
    return { ...ref, calculatedSha256 };
  });
}
export function verifyPublicWorkflowReference(ref, resolveBlob = regularBlobAt,
  readPolicy = sha => execFileSync('git', ['cat-file', 'blob', sha], { encoding: 'utf8' })) {
  const { commit, path, line } = parseFingerprint(ref.fingerprint);
  assert.equal(resolveBlob(commit, path), ref.policyBlob, 'Original policy file identity changed');
  const source = readPolicy(ref.policyBlob);
  assert.equal(blobSha(source), ref.policyBlob, 'Original policy content differs from its Git object');
  const policy = JSON.parse(source);
  assert.match(policy.baseline, SHA);
  const mapping = JSON.stringify(ref.workflowPath) + ': ' + JSON.stringify(ref.workflowBlob);
  const originalLine = source.split('\n')[line - 1]?.trim();
  assert.ok((originalLine === mapping || originalLine === mapping + ',') &&
    policy.workflowBlobs?.[ref.workflowPath] === ref.workflowBlob, 'Reported line must contain only the reviewed workflow and its blob ID');
  for (const revision of [commit, policy.baseline])
    assert.equal(resolveBlob(revision, ref.workflowPath), ref.workflowBlob, 'Workflow ID does not match the historical Git tree');
  if (ref.squashFingerprint !== undefined) {
    const squash = parseFingerprint(ref.squashFingerprint);
    assert.equal(resolveBlob(squash.commit, squash.path), ref.squashPolicyBlob, 'Squash policy file identity changed');
    const squashSource = readPolicy(ref.squashPolicyBlob);
    assert.equal(blobSha(squashSource), ref.squashPolicyBlob, 'Squash policy content differs from its Git object');
    const squashLine = squashSource.split('\n')[squash.line - 1]?.trim();
    const squashPolicy = JSON.parse(squashSource);
    assert.ok((squashLine === mapping || squashLine === mapping + ',') &&
      squashPolicy.workflowBlobs?.[ref.workflowPath] === ref.workflowBlob, 'Squash line must contain only the reviewed workflow and its blob ID');
    assert.equal(resolveBlob(squash.commit, ref.workflowPath), ref.workflowBlob, 'Workflow ID does not match the squash Git tree');
  }
  return { ...ref, workflowBaseline: policy.baseline };
}
async function githubBlob(commit, path) {
  const repository = process.env.GITHUB_REPOSITORY;
  assert.equal(repository, 'Miiduoa/graduation', 'Unexpected verification repository');
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (process.env.GITHUB_TOKEN) headers.Authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const url = `https://api.github.com/repos/${repository}/contents/${path.split('/').map(encodeURIComponent).join('/')}?ref=${commit}`;
  const response = await fetch(url, { headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
  assert.ok(response.ok, `Historical blob lookup failed (HTTP ${response.status})`);
  const data = await response.json();
  assert.equal(data.type, 'file', 'Historical path is not a file');
  return data.sha;
}
export function summarizeFindings(findings) {
  assert.ok(Array.isArray(findings), 'Invalid scanner report');
  return { count: findings.length, findings: findings.map((finding) => ({ rule: finding.RuleID, file: finding.File, line: finding.StartLine, commit: finding.Commit })) };
}
// Deterministic high-entropy stand-ins. Generic markers alternate letters and
// digits: unrestricted base64 can accidentally contain default stopwords such
// as "role" or "link", which would invalidate a same-position scanner control.
export function controlMarker(rule, path, line) {
  assert.ok(typeof rule === 'string' && rule.length > 0, 'Marker rule is required');
  assert.ok(typeof path === 'string' && path.length > 0, 'Marker path is required');
  assert.ok(Number.isInteger(line) && line > 0, 'Marker line is required');
  const bytes = createHash('sha256').update(`campus.positive-control:${rule}:${path}:${line}`).digest();
  // The default old-format Sentry rule requires exactly 64 hexadecimal digits.
  if (rule === 'sentry-access-token') return bytes.toString('hex');
  const digest = bytes.toString('base64url');
  if (rule === 'gcp-api-key') return `AIza${digest.slice(0, 35)}`;
  return Array.from(bytes.subarray(0, 21), byte => String.fromCharCode(65 + (byte >> 4)) + (byte % 10)).join('') + (bytes[21] % 10);
}
function positiveControl() {
  const root = mkdtempSync(join(tmpdir(), 'campus-secret-scan-control-'));
  try {
    mkdirSync(join(root, 'apps/mobile'), { recursive: true });
    writeFileSync(join(root, '.gitleaksignore'), readFileSync('.gitleaksignore'));
    // Generated, nonfunctional test marker. Never print or upload its value.
    const marker = controlMarker('gcp-api-key', 'apps/mobile/eas.json', 55);
    writeFileSync(join(root, 'apps/mobile/eas.json'), ['{', ...Array(53).fill(''), `"apiKey": "${marker}"`, '}'].join('\n'));
    const { reviewedTestFixtures, reviewedTronclassEmulatorFixture: emulatorFixture, reviewedReactBundleFixture: reactBundle, publicWorkflowReference, historicalSourceDigests: sourceDigests, historicalEvidenceDigests: evidenceDigests } = JSON.parse(readFileSync('scripts/security/gitleaks-history-aliases.json', 'utf8'));
    const fixturePositions = reviewedTestFixtures.map(({ observed }) => parseFingerprint(observed));
    if (emulatorFixture) fixturePositions.push(parseFingerprint(emulatorFixture.observed));
    if (reactBundle) {
      validateReactBundleFixture(reactBundle);
      fixturePositions.push(parseFingerprint(reactBundle.fingerprint));
    }
    const podPositions = reviewedPodspecs.map(({ line }) => ({ path: podfilePath, rule: 'generic-api-key', line }));
    const positions = [...fixturePositions, ...podPositions];
    if (publicWorkflowReference) {
      positions.push(parseFingerprint(publicWorkflowReference.fingerprint));
      if (publicWorkflowReference.squashFingerprint) positions.push(parseFingerprint(publicWorkflowReference.squashFingerprint));
    }
    if (sourceDigests !== undefined) {
      validateHistoricalSourceDigests(sourceDigests);
      positions.push(...sourceDigests.map(({ fingerprint }) => parseFingerprint(fingerprint)));
    }
    if (evidenceDigests !== undefined) {
      validateHistoricalEvidenceDigests(evidenceDigests);
      positions.push(...evidenceDigests.map(({ fingerprint }) => parseFingerprint(fingerprint)));
    }
    const manifestFigma = JSON.parse(readFileSync('scripts/security/gitleaks-history-aliases.json', 'utf8'));
    if (manifestFigma.figmaEvidenceDigests !== undefined) {
      validateFigmaEvidenceDigests(manifestFigma.figmaEvidenceDigests);
      positions.push(...manifestFigma.figmaEvidenceDigests.map(({ fingerprint }) => parseFingerprint(fingerprint)));
    }
    if (manifestFigma.figmaFileKeyReference !== undefined) {
      const { fingerprint, repeatedAt } = manifestFigma.figmaFileKeyReference;
      positions.push(...[fingerprint, ...repeatedAt].map(parseFingerprint));
    }
    const files = new Map();
    for (const { path, rule, line } of positions) {
      if (!files.has(path)) files.set(path, []);
      const name = rule === 'sentry-access-token' ? 'sentry_token' : 'secret';
      files.get(path)[line - 1] = `const ${name} = '${controlMarker(rule, path, line)}';`;
    }
    for (const [path, lines] of files) {
      const file = join(root, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, lines.join('\n') + '\n');
    }
    const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
    git('init', '-q'); git('config', 'user.name', 'Scanner control'); git('config', 'user.email', 'scanner@example.invalid');
    git('add', '.'); git('commit', '-qm', 'Synthetic scanner positive control');
    const report = join(root, 'report.json');
    const result = spawnSync('gitleaks', ['git', '--redact', '--no-banner', '--log-opts=HEAD', '--exit-code=1', '--report-format=json', `--report-path=${report}`], { cwd: root, encoding: 'utf8', timeout: 30000 });
    assert.equal(result.status, 1, 'Scanner must reject a new marker despite the historical ignore list');
    const findings = JSON.parse(readFileSync(report, 'utf8'));
    assert.ok(findings.some((item) => item.RuleID === 'gcp-api-key' && item.File === 'apps/mobile/eas.json' && item.StartLine === 55), 'Same-path/same-line new commit must still be detected');
    for (const { path, rule, line } of positions) {
      assert.ok(findings.some((item) => item.RuleID === rule && item.File === path && item.StartLine === line), 'New commit at a reviewed position must still be detected');
    }
    console.log(`Positive control passed: default rules detected new markers at all ${positions.length + 1} reviewed positions.`);
  } finally { rmSync(root, { recursive: true, force: true }); }
}
async function main() {
  if (process.argv[2] === 'positive-control') return positiveControl();
  if (process.argv[2] === 'summarize') {
    console.log(JSON.stringify(summarizeFindings(JSON.parse(readFileSync(process.argv[3], 'utf8'))), null, 2));
    return;
  }
  assert.equal(process.argv[2], 'verify', 'Use verify, summarize or positive-control');
  const manifest = JSON.parse(readFileSync('scripts/security/gitleaks-history-aliases.json', 'utf8'));
  assert.match(manifest.reviewBase, SHA);
  ensureHistoricalCommit(manifest.reviewBase);
  const baseline = execFileSync('git', ['show', `${manifest.reviewBase}:.gitleaksignore`], { encoding: 'utf8' });
  const readHistoricalPodfile = (commit) => {
    ensureHistoricalCommit(commit);
    return execFileSync('git', ['show', `${commit}:${podfilePath}`], { encoding: 'utf8' });
  };
  const aliases = validateAliases(manifest, baseline, readFileSync('.gitleaksignore', 'utf8'), readHistoricalPodfile);
  const publicWorkflowReference = manifest.publicWorkflowReference && verifyPublicWorkflowReference(manifest.publicWorkflowReference);
  const sourceDigests = manifest.historicalSourceDigests && verifyHistoricalSourceDigests(manifest.historicalSourceDigests);
  const evidenceDigests = manifest.historicalEvidenceDigests && verifyHistoricalEvidenceDigests(manifest.historicalEvidenceDigests);
  const figmaDigests = manifest.figmaEvidenceDigests && verifyFigmaEvidenceDigests(manifest.figmaEvidenceDigests);
  const figmaFileKey = manifest.figmaFileKeyReference && verifyFigmaFileKeyReference(manifest.figmaFileKeyReference);
  const reactBundle = manifest.reviewedReactBundleFixture && verifyReactBundleFixture(manifest.reviewedReactBundleFixture);
  const evidence = await verifyAliases(aliases, githubBlob);
  mkdirSync('security-evidence', { recursive: true });
  writeFileSync('security-evidence/verified-podspecs.json', JSON.stringify({ commits: podfileCommits, path: podfilePath, blob: podfileBlob, podspecs: reviewedPodspecs }, null, 2) + '\n');
  writeFileSync('security-evidence/verified-aliases.json', `${JSON.stringify({ reviewBase: manifest.reviewBase, count: evidence.length, evidence, publicWorkflowReference, historicalSourceDigests: sourceDigests, historicalEvidenceDigests: evidenceDigests, figmaEvidenceDigests: figmaDigests, figmaFileKeyReference: figmaFileKey, reviewedReactBundleFixture: reactBundle }, null, 2)}\n`);
  console.log(`Verified ${evidence.length} exact fingerprints against their reviewed file blobs.`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(`Security history verification failed: ${String(error.message).split('\n')[0]}`); process.exitCode = 1; });
}
