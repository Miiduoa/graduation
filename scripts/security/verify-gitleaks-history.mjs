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
// #768's main squash repeats the same public course-access workflow object ID.
// The policy file is not byte-identical (a new workflow pin shifted the line).
const reviewedPolicySquash = Object.freeze({
  fingerprint: '905ea57f27b32e85f758a8129fcc771792707f6c:scripts/merge-gate/policy.json:generic-api-key:19',
  policyBlob: 'aebcfff0b64029a1722cf9090e7a0b7454bfcd30',
});
// Proposed exceptions, pending independent human review. These two SHA-256s
// were recomputed from the pinned base tokenizer files and matched the original
// candidate manifest. This is not a generic checksum or model-path allowlist.
const checksumFindingPrefix = '22fe677cf17e61a4794bc2dc36afaf6c93e68c68:scripts/agent-distillation/scale-v3/results/2026-12-04/regression/';
const proposedTokenizerChecksums = Object.freeze({
  reviewStatus: 'pending-independent-human-review',
  baseRepository: 'Qwen/Qwen3-0.6B',
  baseRevision: 'c1899de289a04d12100db370d81485cdf75e47ca',
  findings: [
    {
      fingerprint: checksumFindingPrefix + 'evaluation_input_manifest.json:generic-api-key:78',
      blob: 'c0d5ad551ba2bf2926da81a5801e803641dbd822',
      filename: 'tokenizer.json',
      sha256: 'aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4',
    },
    {
      fingerprint: checksumFindingPrefix + 'evaluation_input_manifest.json:generic-api-key:79',
      blob: 'c0d5ad551ba2bf2926da81a5801e803641dbd822',
      filename: 'tokenizer_config.json',
      sha256: 'd5d09f07b48c3086c508b30d1c9114bd1189145b74e982a265350c923acd8101',
    },
    {
      fingerprint: checksumFindingPrefix + 'report.json:generic-api-key:78',
      blob: '8a86eb7aef00e7bec829f44eb3c0312e967286d9',
      filename: 'tokenizer.json',
      sha256: 'aeb13307a71acd8fe81861d94ad54ab689df773318809eed3cbe794b4492dae4',
    },
    {
      fingerprint: checksumFindingPrefix + 'report.json:generic-api-key:79',
      blob: '8a86eb7aef00e7bec829f44eb3c0312e967286d9',
      filename: 'tokenizer_config.json',
      sha256: 'd5d09f07b48c3086c508b30d1c9114bd1189145b74e982a265350c923acd8101',
    },
  ],
});
// Separate proposed exceptions, pending independent human review. Each value
// must be recomputed from the exact source Git blob at the report's commit.
const sourceInputFindingPrefix = 'f28155bb734e2b4170a39a3181827bea12e09e84:scripts/agent-distillation/scale-v2/reports/web-contract.json:generic-api-key:';
const proposedSourceInputChecksums = Object.freeze({
  reviewStatus: 'pending-independent-human-review',
  reportBlob: 'acca90d06aa7c768f516261f6907332ac16c0697',
  findings: [
    {
      fingerprint: sourceInputFindingPrefix + '123',
      sourcePath: 'apps/web/src/features/social/api.ts',
      sourceBlob: '43df50d9163fdf7ebd30e299eef1a5e709784bad',
      sha256: 'daa32dda0094159fb1ff6e4ad3cc791b0c1978ee60bc9f132200eb95e9942729',
    },
    {
      fingerprint: sourceInputFindingPrefix + '146',
      sourcePath: 'packages/shared/src/courseAccessClient.ts',
      sourceBlob: 'b9196d1f9674eadca6c576ec7037d47c2bc494b3',
      sha256: '9f484409fc4febce5a1dd338b1ffe5a7a3e78b3c25f106c542b9f1ebc77871ec',
    },
    {
      fingerprint: sourceInputFindingPrefix + '147',
      sourcePath: 'packages/shared/src/courseAccess.ts',
      sourceBlob: '97cf8a1a18eebc7689e9f7904e813ce70fdf913e',
      sha256: '122c8a27fd23e2830bd07fda31283af0986783d5441a9af1e91237cb868780e0',
    },
    {
      fingerprint: sourceInputFindingPrefix + '150',
      sourcePath: 'packages/shared/src/puAuth.ts',
      sourceBlob: '1fd7b3a3f52077247ba58c121634ca45118efdad',
      sha256: '7ec65c247887c76cbb890d2a3f6f9d0e1a6f29c00fff3dab117b6bf19888bbcd',
    },
  ],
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
export function validateProposedTokenizerChecksums(record) {
  assert.deepEqual(record, proposedTokenizerChecksums,
    'Only the four proposed tokenizer fingerprints, complete blobs and pinned digests are allowed; independent human review remains required');
  return record.findings;
}
export function validateProposedSourceInputChecksums(record) {
  assert.deepEqual(record, proposedSourceInputChecksums,
    'Only the four proposed source-input fingerprints, report blob, source blobs and digests are allowed; independent human review remains required');
  return record.findings;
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
  if (manifest.proposedTokenizerChecksums !== undefined) {
    for (const { fingerprint } of validateProposedTokenizerChecksums(manifest.proposedTokenizerChecksums)) {
      assert.ok(!expected.has(fingerprint), 'Duplicate proposed tokenizer fingerprint');
      expected.add(fingerprint);
    }
  }
  if (manifest.proposedSourceInputChecksums !== undefined) {
    for (const { fingerprint } of validateProposedSourceInputChecksums(manifest.proposedSourceInputChecksums)) {
      assert.ok(!expected.has(fingerprint), 'Duplicate proposed source-input fingerprint');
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
// Git tree lookups only inspect metadata. Read the original public policy after its object ID is confirmed.
const readGit = (args, options = {}) => execFileSync('git', args, { encoding: 'utf8', ...options });
function regularBlobAt(commit, path, git = readGit) {
  const entry = git(['ls-tree', '-z', commit, '--', path]);
  const match = /^100644 blob ([0-9a-f]{40})\t([^\0]+)\0$/.exec(entry);
  assert.ok(match && match[2] === path, 'Expected a regular file in the historical Git tree');
  return match[1];
}
export function readLocalHistoricalFile(commit, path, expectedBlob, git = readGit) {
  const exists = (sha, type) => {
    const result = git(['cat-file', '--batch-check=%(objectname) %(objecttype)'], { input: sha + '\n' });
    if (result === sha + ' missing\n') return false;
    assert.equal(result, sha + ' ' + type + '\n', 'Unexpected local historical object type or lookup result');
    return true;
  };
  if (!exists(commit, 'commit')) return null;
  assert.equal(regularBlobAt(commit, path, git), expectedBlob, 'Local historical file identity changed');
  if (!exists(expectedBlob, 'blob')) return null;
  return git(['cat-file', 'blob', expectedBlob]);
}
// Squashed review commits need not be reachable in a fresh fetch-depth: 0 clone.
// Only a confirmed missing local object permits a fixed-origin API read. Existing
// local tree/type/read errors fail closed; every API byte still needs the same pin.
export async function loadHistoricalFile(commit, path, expectedBlob, {
  readLocal = readLocalHistoricalFile, request = fetch,
  repository = process.env.GITHUB_REPOSITORY, token = process.env.GITHUB_TOKEN,
} = {}) {
  parseFingerprint(`${commit}:${path}:generic-api-key:1`);
  assert.match(expectedBlob, SHA);
  const local = readLocal(commit, path, expectedBlob);
  if (local !== null) {
    assert.equal(typeof local, 'string', 'Invalid local historical content');
    assert.equal(blobSha(local), expectedBlob, 'Local historical bytes differ from the pinned complete blob');
    return { blob: expectedBlob, source: local };
  }
  assert.equal(repository, 'Miiduoa/graduation', 'Unexpected verification repository');
  const origin = 'https://api.github.com/repos/' + repository;
  const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  if (token) headers.Authorization = `Bearer ${token}`;
  const readJson = async url => {
    const response = await request(url, { headers, redirect: 'error', signal: AbortSignal.timeout(15000) });
    assert.ok(response.ok && response.status === 200, `Historical content lookup failed (HTTP ${response.status})`);
    assert.ok(response.url === url && response.redirected !== true, 'Historical content response changed origin or URL');
    return response.json();
  };
  const revision = await readJson(`${origin}/git/commits/${commit}`);
  assert.equal(revision.sha, commit, 'Historical API commit changed');
  assert.match(revision.tree?.sha, SHA);
  const tree = await readJson(`${origin}/git/trees/${revision.tree.sha}?recursive=1`);
  assert.equal(tree.sha, revision.tree.sha, 'Historical API tree changed');
  assert.ok(tree.truncated === false && Array.isArray(tree.tree), 'Incomplete historical API tree');
  const matches = tree.tree.filter(entry => entry.path === path);
  assert.ok(matches.length === 1 && matches[0].type === 'blob' && matches[0].mode === '100644' &&
    matches[0].sha === expectedBlob, 'Historical API path must be the pinned regular file');
  const encodedPath = path.split('/').map(encodeURIComponent).join('/');
  const url = `${origin}/contents/${encodedPath}?ref=${commit}`;
  const data = await readJson(url);
  assert.ok(data?.type === 'file' && data.encoding === 'base64' && data.path === path &&
    data.name === path.split('/').at(-1) && data.sha === expectedBlob && data.url === url &&
    data.git_url === `${origin}/git/blobs/${expectedBlob}` &&
    data.html_url === `https://github.com/${repository}/blob/${commit}/${encodedPath}`,
  'Historical contents metadata does not match the pinned commit, path and blob');
  assert.ok(typeof data.content === 'string' && /^[A-Za-z0-9+/=\r\n]*$/.test(data.content), 'Invalid historical base64 encoding');
  const encoded = data.content.replace(/\r?\n/g, '');
  const bytes = Buffer.from(encoded, 'base64');
  assert.ok(bytes.toString('base64') === encoded && Number.isSafeInteger(data.size) && data.size === bytes.length,
    'Historical base64 or byte count is not canonical');
  assert.equal(blobSha(bytes), expectedBlob, 'Historical API bytes differ from the pinned complete blob');
  const source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  return { blob: expectedBlob, source };
}
// Pure metadata-content checking. Only the strict wrapper below can validate
// the proposed exception inventory before requesting historical content.
export async function verifyTokenizerContent({ findings }, load) {
  const sources = new Map();
  for (const finding of findings) {
    const { commit, path, line } = parseFingerprint(finding.fingerprint);
    const key = commit + ':' + path;
    if (!sources.has(key)) {
      const file = await load(commit, path, finding.blob);
      assert.equal(file.blob, finding.blob, 'Historical tokenizer metadata file identity changed');
      assert.equal(blobSha(file.source), finding.blob, 'Historical tokenizer metadata bytes differ from the pinned complete blob');
      sources.set(key, { blob: file.blob, lines: file.source.split('\n'), metadata: JSON.parse(file.source).baseFiles });
    }
    const { blob, lines, metadata } = sources.get(key);
    assert.equal(blob, finding.blob, 'Historical tokenizer metadata file identity changed');
    const mapping = JSON.stringify(finding.filename) + ': ' + JSON.stringify(finding.sha256) + ',';
    assert.equal(lines[line - 1]?.trim(), mapping, 'Reported tokenizer line must contain only its pinned filename and SHA-256');
    assert.equal(metadata?.[finding.filename], finding.sha256, 'Tokenizer SHA-256 must be baseFiles metadata');
  }
  return { verifiedFindingCount: findings.length };
}
export async function verifyProposedTokenizerChecksums(record, load = loadHistoricalFile) {
  const findings = validateProposedTokenizerChecksums(record);
  const evidence = await verifyTokenizerContent({ findings }, load);
  return { ...record, ...evidence, independentHumanReviewRequired: true };
}
// Pure content checking only: this helper does not authorize an ignore entry or
// approve a proposal. The production wrapper validates all fixed pins first.
export async function verifySourceInputContent({ reportBlob, findings }, load) {
  const original = parseFingerprint(findings[0].fingerprint);
  const report = await load(original.commit, original.path, reportBlob);
  assert.equal(report.blob, reportBlob, 'Source-input report file identity changed');
  assert.equal(blobSha(report.source), reportBlob, 'Source-input report bytes differ from the pinned complete blob');
  const lines = report.source.split('\n'), metadata = JSON.parse(report.source).sourceInputs;
  for (const finding of findings) {
    const { commit, line } = parseFingerprint(finding.fingerprint);
    const mapping = JSON.stringify(finding.sourcePath) + ': ' + JSON.stringify(finding.sha256);
    const actualLine = lines[line - 1]?.trim();
    assert.ok(actualLine === mapping || actualLine === mapping + ',', 'Reported source-input line must contain only the fixed path and digest');
    assert.equal(metadata?.[finding.sourcePath], finding.sha256, 'Source-input digest must be sourceInputs metadata');
    const source = await load(commit, finding.sourcePath, finding.sourceBlob);
    assert.equal(source.blob, finding.sourceBlob, 'Source-input original file identity changed');
    assert.equal(blobSha(source.source), finding.sourceBlob, 'Source-input original bytes differ from the pinned complete blob');
    assert.equal(createHash('sha256').update(source.source).digest('hex'), finding.sha256,
      'Source-input SHA-256 must be independently recomputed from the pinned source bytes');
  }
  return { verifiedFindingCount: findings.length };
}
export async function verifyProposedSourceInputChecksums(record, load = loadHistoricalFile) {
  const findings = validateProposedSourceInputChecksums(record);
  const evidence = await verifySourceInputContent({ reportBlob: record.reportBlob, findings }, load);
  return { ...record, ...evidence, independentHumanReviewRequired: true };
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
export async function verifyHistoricalPublicWorkflowReference(ref, load = loadHistoricalFile) {
  const files = new Map(), sources = new Map();
  const preload = async (commit, path, expectedBlob) => {
    const file = await load(commit, path, expectedBlob);
    assert.equal(file.blob, expectedBlob, 'Preloaded historical file identity changed');
    assert.equal(blobSha(file.source), expectedBlob, 'Preloaded historical bytes changed');
    files.set(commit + ':' + path, expectedBlob);
    sources.set(expectedBlob, file.source);
    return file.source;
  };
  const original = parseFingerprint(ref.fingerprint);
  const policy = JSON.parse(await preload(original.commit, original.path, ref.policyBlob));
  assert.match(policy.baseline, SHA);
  const references = [original.commit, policy.baseline];
  if (ref.squashFingerprint !== undefined) {
    const squash = parseFingerprint(ref.squashFingerprint);
    await preload(squash.commit, squash.path, ref.squashPolicyBlob);
    references.push(squash.commit);
  }
  await Promise.all(references.map(commit => preload(commit, ref.workflowPath, ref.workflowBlob)));
  return verifyPublicWorkflowReference(ref, (commit, path) => {
    assert.ok(files.has(commit + ':' + path), 'Historical file was not preloaded');
    return files.get(commit + ':' + path);
  }, sha => {
    assert.ok(sources.has(sha), 'Historical content was not preloaded');
    return sources.get(sha);
  });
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
// Deterministic high-entropy stand-ins. Raw 32-byte random values sometimes fall
// below generic-api-key entropy on Podfile.lock, so a new commit at a reviewed
// lockfile line would be missed even though the ignore list must not hide it.
export function controlMarker(rule, path, line) {
  assert.ok(typeof rule === 'string' && rule.length > 0, 'Marker rule is required');
  assert.ok(typeof path === 'string' && path.length > 0, 'Marker path is required');
  assert.ok(Number.isInteger(line) && line > 0, 'Marker line is required');
  const digest = createHash('sha256').update(`campus.positive-control:${rule}:${path}:${line}`).digest('base64url');
  if (rule === 'gcp-api-key') return `AIza${digest.slice(0, 35)}`;
  return digest;
}
function positiveControl() {
  const root = mkdtempSync(join(tmpdir(), 'campus-secret-scan-control-'));
  try {
    mkdirSync(join(root, 'apps/mobile'), { recursive: true });
    writeFileSync(join(root, '.gitleaksignore'), readFileSync('.gitleaksignore'));
    // Generated, nonfunctional test marker. Never print or upload its value.
    const marker = controlMarker('gcp-api-key', 'apps/mobile/eas.json', 55);
    writeFileSync(join(root, 'apps/mobile/eas.json'), ['{', ...Array(53).fill(''), `"apiKey": "${marker}"`, '}'].join('\n'));
    const { reviewedTestFixtures, reviewedTronclassEmulatorFixture: emulatorFixture, publicWorkflowReference,
      proposedTokenizerChecksums: tokenizerProposal, proposedSourceInputChecksums: sourceInputProposal } =
      JSON.parse(readFileSync('scripts/security/gitleaks-history-aliases.json', 'utf8'));
    const fixturePositions = reviewedTestFixtures.map(({ observed }) => parseFingerprint(observed));
    if (emulatorFixture) fixturePositions.push(parseFingerprint(emulatorFixture.observed));
    const podPositions = reviewedPodspecs.map(({ line }) => ({ path: podfilePath, rule: 'generic-api-key', line }));
    const positions = [...fixturePositions, ...podPositions];
    if (publicWorkflowReference) {
      positions.push(parseFingerprint(publicWorkflowReference.fingerprint));
      if (publicWorkflowReference.squashFingerprint) positions.push(parseFingerprint(publicWorkflowReference.squashFingerprint));
    }
    if (tokenizerProposal !== undefined) {
      positions.push(...validateProposedTokenizerChecksums(tokenizerProposal).map(({ fingerprint }) => parseFingerprint(fingerprint)));
    }
    if (sourceInputProposal !== undefined) {
      positions.push(...validateProposedSourceInputChecksums(sourceInputProposal).map(({ fingerprint }) => parseFingerprint(fingerprint)));
    }
    const files = new Map();
    for (const { path, rule, line } of positions) {
      if (!files.has(path)) files.set(path, []);
      files.get(path)[line - 1] = `const secret = '${controlMarker(rule, path, line)}';`;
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
    console.log(`Positive control passed: default rules detected new markers at all ${positions.length + 1} exception positions.`);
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
  const baseline = execFileSync('git', ['show', `${manifest.reviewBase}:.gitleaksignore`], { encoding: 'utf8' });
  const historicalPodfiles = new Map(await Promise.all(podfileCommits.map(async commit =>
    [commit, (await loadHistoricalFile(commit, podfilePath, podfileBlob)).source])));
  const readHistoricalPodfile = commit => historicalPodfiles.get(commit);
  const aliases = validateAliases(manifest, baseline, readFileSync('.gitleaksignore', 'utf8'), readHistoricalPodfile);
  const publicWorkflowReference = manifest.publicWorkflowReference && await verifyHistoricalPublicWorkflowReference(manifest.publicWorkflowReference);
  const tokenizerChecksumEvidence = manifest.proposedTokenizerChecksums === undefined ? undefined :
    await verifyProposedTokenizerChecksums(manifest.proposedTokenizerChecksums);
  const sourceInputChecksumEvidence = manifest.proposedSourceInputChecksums === undefined ? undefined :
    await verifyProposedSourceInputChecksums(manifest.proposedSourceInputChecksums);
  const evidence = await verifyAliases(aliases, githubBlob);
  mkdirSync('security-evidence', { recursive: true });
  writeFileSync('security-evidence/verified-podspecs.json', JSON.stringify({ commits: podfileCommits, path: podfilePath, blob: podfileBlob, podspecs: reviewedPodspecs }, null, 2) + '\n');
  writeFileSync('security-evidence/verified-aliases.json', `${JSON.stringify({ reviewBase: manifest.reviewBase, count: evidence.length, evidence, publicWorkflowReference, proposedTokenizerChecksums: tokenizerChecksumEvidence, proposedSourceInputChecksums: sourceInputChecksumEvidence }, null, 2)}\n`);
  console.log(`Verified ${evidence.length} exact fingerprints against their reviewed file blobs.`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => { console.error(`Security history verification failed: ${String(error.message).split('\n')[0]}`); process.exitCode = 1; });
}
