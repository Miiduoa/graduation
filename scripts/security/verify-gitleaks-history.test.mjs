import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { blobSha, controlMarker, loadHistoricalFile, parseFingerprint, readLocalHistoricalFile, summarizeFindings,
  validateAliases, validateProposedTokenizerChecksums, verifyAliases, verifyHistoricalPublicWorkflowReference,
  validateProposedSourceInputChecksums, verifyProposedSourceInputChecksums, verifySourceInputContent,
  verifyProposedTokenizerChecksums, verifyPublicWorkflowReference, verifyTokenizerContent } from './verify-gitleaks-history.mjs';

const oldCommit = 'a'.repeat(40), newCommit = 'b'.repeat(40);
const reviewed = `${oldCommit}:fixtures/example.txt:generic-api-key:17`;
const observed = `${newCommit}:fixtures/example.txt:generic-api-key:17`;
const baseline = `# Original review\n${reviewed}\n`;
const candidate = baseline + observed + '\n';
const manifest = () => ({ version: 1, reviewBase: oldCommit, reviewedIgnoreBlob: blobSha(baseline), aliases: [{ reviewed, observed }] });

test('allows only a complete, same-position historical alias', () => {
  assert.equal(validateAliases(manifest(), baseline, candidate).length, 1);
});
for (const value of ['fixtures/example.txt:generic-api-key:17', `${newCommit}:../escape:key:1`, `${newCommit}:/absolute:key:1`, `${newCommit}:fixtures/*:key:1`, `${newCommit}:fixtures//file:key:1`, `${newCommit}:file:key:0`, `${newCommit}:file:key:1\nextra`, `${newCommit}:file:key:1\n`]) {
  test(`rejects non-exact fingerprint ${JSON.stringify(value)}`, () => assert.throws(() => parseFingerprint(value)));
}
for (const suffix of ['different.txt:generic-api-key:17', 'fixtures/example.txt:gcp-api-key:17', 'fixtures/example.txt:generic-api-key:18']) {
  test(`rejects changed fingerprint position ${suffix}`, () => {
    const m = manifest(); m.aliases[0].observed = `${newCommit}:${suffix}`;
    assert.throws(() => validateAliases(m, baseline, baseline + m.aliases[0].observed + '\n'));
  });
}
test('rejects changes to the pinned reviewed baseline', () => assert.throws(() => validateAliases(manifest(), baseline + '# changed\n', candidate)));
test('rejects a new finding with no prior reviewed fingerprint', () => {
  const m = manifest(); m.aliases[0].reviewed = `${'c'.repeat(40)}:fixtures/example.txt:generic-api-key:17`;
  assert.throws(() => validateAliases(m, baseline, candidate));
});
test('rejects removal of an existing exception', () => assert.throws(() => validateAliases(manifest(), baseline, observed + '\n')));
test('rejects an undeclared extra exception', () => assert.throws(() => validateAliases(manifest(), baseline, candidate + `${'c'.repeat(40)}:other.txt:generic-api-key:1\n`)));
test('rejects duplicate aliases and duplicate ignore entries', () => {
  const m = manifest(); m.aliases.push(m.aliases[0]);
  assert.throws(() => validateAliases(m, baseline, candidate));
  assert.throws(() => validateAliases(manifest(), baseline, candidate + observed + '\n'));
});
test('requires identical complete file blobs', async () => {
  const evidence = await verifyAliases(manifest().aliases, async () => 'c'.repeat(40));
  assert.equal(evidence[0].identicalFileBlob, 'c'.repeat(40));
  await assert.rejects(verifyAliases(manifest().aliases, async (commit) => commit));
});
const privacyFixtures = JSON.parse(readFileSync(new URL('./gitleaks-history-aliases.json', import.meta.url), 'utf8')).reviewedTestFixtures;
test('accepts only the two reviewed CLI privacy fixture squashes', async () => {
  assert.equal(privacyFixtures.length, 2);
  const m = { ...manifest(), reviewedTestFixtures: privacyFixtures };
  const updated = candidate + privacyFixtures.map((f) => f.observed).join('\n') + '\n';
  const pairs = validateAliases(m, baseline, updated);
  assert.equal(pairs.length, 3);
  const resolve = async (_commit, path) => privacyFixtures.find((f) => parseFingerprint(f.observed).path === path)?.reviewedBlob ?? 'c'.repeat(40);
  assert.equal((await verifyAliases(pairs, resolve)).length, 3);
  await assert.rejects(verifyAliases(pairs, async () => 'c'.repeat(40)), /pinned review/);
});
test('rejects changed fixture commit, path, rule, line and full blob', () => {
  const fixture = privacyFixtures[0];
  for (const change of [
    { reviewed: fixture.reviewed.replace(/^.{40}/, oldCommit) },
    { observed: fixture.observed.replace(/^.{40}/, newCommit) },
    { reviewed: fixture.reviewed.replace('.test.cjs', '.test.mjs') },
    { observed: fixture.observed.replace('generic-api-key', 'gcp-api-key') },
    { observed: fixture.observed.replace(':51', ':52') },
    { reviewedBlob: 'd'.repeat(40) },
    { reviewedBlob: undefined },
  ]) {
    const altered = { ...fixture, ...change };
    assert.throws(() => validateAliases({ ...manifest(), reviewedTestFixtures: [altered] }, baseline, candidate + altered.observed + '\n'));
  }
});
test('fixture inventory rejects duplicates, malformed entries and undeclared ignore records', () => {
  const fixture = privacyFixtures[0];
  assert.throws(() => validateAliases({ ...manifest(), reviewedTestFixtures: [fixture, fixture] }, baseline, candidate + fixture.observed + '\n'), /Duplicate/);
  for (const value of [null, {}, [null], ['not a fixture'], [...privacyFixtures, fixture]]) {
    assert.throws(() => validateAliases({ ...manifest(), reviewedTestFixtures: value }, baseline, candidate));
  }
  assert.throws(() => validateAliases({ ...manifest(), reviewedTestFixtures: privacyFixtures }, baseline, candidate), /Candidate must preserve/);
});
test('fails closed on missing blobs or lookup failures', async () => {
  await assert.rejects(verifyAliases(manifest().aliases, async () => undefined));
  await assert.rejects(verifyAliases(manifest().aliases, async () => { throw new Error('unavailable'); }));
});
test('allows only the reviewed TronClass main squash and requires its complete source blob', async () => {
  const fixture = {
    reviewed: '220cb2e2d74f0847a7d0241878413097dd183d6b:scripts/test-env/verify-tronclass.cjs:generic-api-key:53',
    observed: '149cfbe2f806ee15da1985854b34dfe72a7e07d9:scripts/test-env/verify-tronclass.cjs:generic-api-key:53',
    reviewedBlob: 'd85bd50fa1d4f0b86a36247b316822831f0d375a',
  };
  const m = { ...manifest(), reviewedTronclassEmulatorFixture: fixture };
  const ignore = candidate + fixture.observed + '\n';
  const pairs = validateAliases(m, baseline, ignore);
  const resolve = async (_commit, path) => path === 'scripts/test-env/verify-tronclass.cjs' ? fixture.reviewedBlob : 'c'.repeat(40);
  assert.equal((await verifyAliases(pairs, resolve)).length, 2);
  await assert.rejects(verifyAliases(pairs, async () => 'c'.repeat(40)), /pinned review/);
  await assert.rejects(verifyAliases(pairs, async (commit, path) => commit.startsWith('149cf') ? 'd'.repeat(40) : resolve(commit, path)), /differs from the reviewed blob/);
  assert.throws(() => validateAliases(m, baseline, ignore + fixture.reviewed + '\n'));
  for (const change of [
    { reviewed: fixture.reviewed.replace(/^.{40}/, oldCommit) },
    { observed: fixture.observed.replace(/^.{40}/, newCommit) },
    { reviewed: fixture.reviewed.replace('verify-tronclass.cjs', 'another.cjs'), observed: fixture.observed.replace('verify-tronclass.cjs', 'another.cjs') },
    { reviewed: fixture.reviewed.replace(':53', ':54'), observed: fixture.observed.replace(':53', ':54') },
    { reviewed: fixture.reviewed.replace(':generic-api-key:', ':gcp-api-key:'), observed: fixture.observed.replace(':generic-api-key:', ':gcp-api-key:') },
    { reviewedBlob: undefined },
    { reviewedBlob: 'c'.repeat(40) },
  ]) {
    const altered = { ...fixture, ...change };
    assert.throws(() => validateAliases({ ...m, reviewedTronclassEmulatorFixture: altered }, baseline, candidate + altered.observed + '\n'), /Only the reviewed TronClass/);
  }
  for (const invalid of [null, [], 'invalid']) {
    assert.throws(() => validateAliases({ ...m, reviewedTronclassEmulatorFixture: invalid }, baseline, ignore), /Invalid reviewed emulator/);
  }
  assert.throws(() => validateAliases({ ...manifest(), reviewedTestFixtures: [fixture] }, baseline, ignore), /Unknown reviewed test fixture/);
});
test('the dedicated emulator record does not increase the two test-script fixture limit', () => {
  const fixtures = [1, 2, 3].map((line) => ({
    reviewed: `${oldCommit}:scripts/example.test.mjs:generic-api-key:${line}`,
    observed: `${newCommit}:scripts/example.test.mjs:generic-api-key:${line}`,
    reviewedBlob: 'c'.repeat(40),
  }));
  assert.throws(() => validateAliases({ ...manifest(), reviewedTestFixtures: fixtures }, baseline, candidate + fixtures.map((f) => f.observed).join('\n')), /Invalid reviewed fixture count/);
});
test('requires the reviewed full lockfile before allowing its podspec checksum fingerprints', () => {
  const finding = 'a818d9e02eb57cadd7fe0a0041a1fedba452e8a4:apps/mobile/ios/Podfile.lock:generic-api-key:2526';
  const changed = candidate + finding + '\n';
  assert.throws(() => validateAliases(manifest(), baseline, changed));
  assert.throws(() => validateAliases(manifest(), baseline, changed, () => 'SPEC CHECKSUMS:\n'), /Historical lockfile differs/);
});
test('deduplicates blob reads without weakening per-finding verification', async () => {
  let calls = 0;
  const aliases = [...manifest().aliases, { reviewed: reviewed.replace(':17', ':18'), observed: observed.replace(':17', ':18') }];
  assert.equal((await verifyAliases(aliases, async () => { calls++; return 'c'.repeat(40); })).length, 2);
  assert.equal(calls, 2);
});
test('positive-control markers stay deterministic and do not reuse one value across positions', () => {
  const gcp = controlMarker('gcp-api-key', 'apps/mobile/eas.json', 55);
  const lockA = controlMarker('generic-api-key', 'apps/mobile/ios/Podfile.lock', 2526);
  const lockB = controlMarker('generic-api-key', 'apps/mobile/ios/Podfile.lock', 2573);
  assert.equal(gcp, controlMarker('gcp-api-key', 'apps/mobile/eas.json', 55));
  assert.equal(lockA, controlMarker('generic-api-key', 'apps/mobile/ios/Podfile.lock', 2526));
  assert.match(gcp, /^AIza[A-Za-z0-9_-]{35}$/);
  assert.match(lockA, /^[A-Za-z0-9_-]{43}$/);
  assert.notEqual(lockA, lockB);
  assert.notEqual(gcp.slice(4), lockA);
  assert.throws(() => controlMarker('generic-api-key', 'apps/mobile/ios/Podfile.lock', 0));
});
test('public scan summaries never include the match, secret or unknown fields', () => {
  const report = summarizeFindings([{ RuleID: 'test', File: 'file', StartLine: 1, Commit: oldCommit, Secret: 'not-for-output', Match: 'not-for-output', extra: 'not-for-output' }]);
  assert.equal(JSON.stringify(report).includes('not-for-output'), false);
  assert.deepEqual(summarizeFindings([]), { count: 0, findings: [] });
  assert.throws(() => summarizeFindings({}));
});

function workflowFixture() {
  const ref = { fingerprint: newCommit + ':scripts/merge-gate/policy.json:generic-api-key:4',
    workflowPath: '.github/workflows/example.yml', workflowBlob: 'c'.repeat(40) };
  const source = JSON.stringify({ baseline: oldCommit, workflowBlobs: { [ref.workflowPath]: ref.workflowBlob } }, null, 2);
  ref.policyBlob = blobSha(source);
  const resolve = (commit, path) => {
    if (commit === newCommit && path === 'scripts/merge-gate/policy.json') return ref.policyBlob;
    if ([oldCommit, newCommit].includes(commit) && path === ref.workflowPath) return ref.workflowBlob;
    throw new Error('Missing file');
  };
  return { ref, source, resolve };
}
test('the emulator alias preserves the public workflow reference and both strict privacy fixtures', () => {
  const { ref } = workflowFixture();
  const fixture = JSON.parse(readFileSync(new URL('./gitleaks-history-aliases.json', import.meta.url), 'utf8')).reviewedTronclassEmulatorFixture;
  const m = { ...manifest(), reviewedTestFixtures: privacyFixtures, reviewedTronclassEmulatorFixture: fixture, publicWorkflowReference: ref };
  const additions = [...privacyFixtures.map(({ observed }) => observed), fixture.observed, ref.fingerprint];
  const ignore = candidate + additions.join('\n') + '\n';
  assert.equal(validateAliases(m, baseline, ignore).length, 4);
  for (const required of additions) {
    assert.throws(() => validateAliases(m, baseline, ignore.replace(required + '\n', '')), /Candidate must preserve/);
  }
});
test('one declared public workflow mapping extends the original exact inventory', () => {
  const {ref} = workflowFixture();
  const m = { ...manifest(), publicWorkflowReference: ref };
  const updated = candidate + ref.fingerprint + '\n';
  validateAliases(m, baseline, updated);
  assert.throws(() => validateAliases(m, baseline, candidate));
  for (const changed of [ref.fingerprint.replace('generic-api-key', 'other'), ref.fingerprint.replace('policy.json', 'other.json')])
    assert.throws(() => validateAliases({...m, publicWorkflowReference: {...ref, fingerprint: changed}}, baseline, candidate + changed));
  assert.throws(() => validateAliases({...m, publicWorkflowReference: {...ref, workflowPath: '../example.yml'}}, baseline, updated));
});
test('the exact line and actual regular blob in both historical trees must match', () => {
  const {ref, source, resolve} = workflowFixture();
  assert.equal(verifyPublicWorkflowReference(ref, resolve, () => source).workflowBaseline, oldCommit);
  assert.throws(() => verifyPublicWorkflowReference({...ref, fingerprint: ref.fingerprint.replace(':4', ':3')}, resolve, () => source));
  assert.throws(() => verifyPublicWorkflowReference(ref, resolve, () => source + '\n'));
  for (const badRevision of [newCommit, oldCommit]) {
    const changed = (commit, path) => commit === badRevision && path === ref.workflowPath ? 'd'.repeat(40) : resolve(commit, path);
    assert.throws(() => verifyPublicWorkflowReference(ref, changed, () => source));
  }
  const extra = source.replace(/\n  }/, ', "other": "unreviewed"\n  }');
  const changed = {...ref, policyBlob: blobSha(extra)};
  assert.throws(() => verifyPublicWorkflowReference(changed, (commit, path) => path.endsWith('policy.json') ? changed.policyBlob : resolve(commit, path), () => extra));
  let readDifferentObject = false;
  assert.throws(() => verifyPublicWorkflowReference({...ref, policyBlob: 'd'.repeat(40)}, resolve, () => { readDifferentObject = true; return source; }));
  assert.equal(readDifferentObject, false);
});
test('allows only the reviewed policy squash fingerprint and complete blob', () => {
  const { ref } = workflowFixture();
  const squashFingerprint = '905ea57f27b32e85f758a8129fcc771792707f6c:scripts/merge-gate/policy.json:generic-api-key:19';
  const squashPolicyBlob = 'aebcfff0b64029a1722cf9090e7a0b7454bfcd30';
  const m = { ...manifest(), publicWorkflowReference: { ...ref, squashFingerprint, squashPolicyBlob } };
  const updated = candidate + ref.fingerprint + '\n' + squashFingerprint + '\n';
  validateAliases(m, baseline, updated);
  assert.throws(() => validateAliases(m, baseline, candidate + ref.fingerprint + '\n'), /Candidate must preserve/);
  assert.throws(() => validateAliases({
    ...m,
    publicWorkflowReference: { ...m.publicWorkflowReference, squashFingerprint: squashFingerprint.replace(':19', ':20') },
  }, baseline, candidate + ref.fingerprint + '\n' + squashFingerprint.replace(':19', ':20') + '\n'), /Only the reviewed policy squash/);
});
test('the squash line must still be the reviewed workflow object ID', () => {
  const { ref, source, resolve } = workflowFixture();
  const mapping = JSON.stringify(ref.workflowPath) + ': ' + JSON.stringify(ref.workflowBlob);
  const squashLines = ['{', `  "baseline": ${JSON.stringify(oldCommit)},`];
  for (let i = 0; i < 15; i++) squashLines.push(`  "pad${i}": 0,`);
  squashLines.push('  "workflowBlobs": {', `    ${mapping}`, '  }', '}');
  const squashSource = squashLines.join('\n');
  const squashPolicyBlob = blobSha(squashSource);
  const squashCommit = '905ea57f27b32e85f758a8129fcc771792707f6c';
  const squashFingerprint = `${squashCommit}:scripts/merge-gate/policy.json:generic-api-key:19`;
  const squashRef = { ...ref, squashFingerprint, squashPolicyBlob };
  const squashResolve = (commit, path) => {
    if (commit === squashCommit && path === 'scripts/merge-gate/policy.json') return squashPolicyBlob;
    if (commit === squashCommit && path === ref.workflowPath) return ref.workflowBlob;
    return resolve(commit, path);
  };
  const readPolicy = (sha) => sha === squashPolicyBlob ? squashSource : source;
  assert.equal(verifyPublicWorkflowReference(squashRef, squashResolve, readPolicy).workflowBaseline, oldCommit);
  const shifted = squashSource.replace(mapping, mapping.replace('.yml', '-other.yml'));
  assert.throws(() => verifyPublicWorkflowReference(
    { ...squashRef, squashPolicyBlob: blobSha(shifted) },
    (commit, path) => commit === squashCommit && path === 'scripts/merge-gate/policy.json' ? blobSha(shifted) : squashResolve(commit, path),
    (sha) => sha === blobSha(shifted) ? shifted : readPolicy(sha),
  ));
});

const tokenizerProposal = JSON.parse(readFileSync(new URL('./gitleaks-history-aliases.json', import.meta.url), 'utf8')).proposedTokenizerChecksums;
const tokenizerIgnore = candidate + tokenizerProposal.findings.map(({ fingerprint }) => fingerprint).join('\n') + '\n';
test('proposed tokenizer checksums extend only the exact inventory and claim no human approval', () => {
  const m = { ...manifest(), proposedTokenizerChecksums: tokenizerProposal };
  assert.equal(validateAliases(m, baseline, tokenizerIgnore).length, 1);
  assert.equal(validateProposedTokenizerChecksums(tokenizerProposal).length, 4);
  assert.equal(tokenizerProposal.reviewStatus, 'pending-independent-human-review');
  assert.equal(new Set(tokenizerProposal.findings.map(({ blob }) => blob)).size, 2);
  assert.equal(new Set(tokenizerProposal.findings.map(({ sha256 }) => sha256)).size, 2);
  assert.throws(() => validateAliases(manifest(), baseline, tokenizerIgnore), /Candidate must preserve/);
  assert.throws(() => validateAliases(m, baseline, candidate), /Candidate must preserve/);
  for (const { fingerprint } of tokenizerProposal.findings) {
    assert.throws(() => validateAliases(m, baseline, tokenizerIgnore.replace(fingerprint + '\n', '')), /Candidate must preserve/);
  }
  assert.throws(() => validateAliases(m, baseline, tokenizerIgnore.replace(reviewed + '\n', '')), /Candidate must preserve/);
});
test('every tokenizer fingerprint component, blob, filename and digest is immutable', async () => {
  const changes = [
    item => { item.fingerprint = item.fingerprint.replace(/^.{40}/, newCommit); },
    item => { item.fingerprint = item.fingerprint.replace('/regression/', '/another/'); },
    item => { item.fingerprint = item.fingerprint.replace('generic-api-key', 'gcp-api-key'); },
    item => { item.fingerprint = item.fingerprint.replace(/:[0-9]+$/, ':80'); },
    item => { item.blob = 'd'.repeat(40); },
    item => { item.filename = 'other.json'; },
    item => { item.sha256 = 'd'.repeat(64); },
    item => { item.extra = true; },
  ];
  for (let index = 0; index < tokenizerProposal.findings.length; index++) {
    for (const change of changes) {
      const altered = structuredClone(tokenizerProposal);
      change(altered.findings[index]);
      const ignore = candidate + altered.findings.map(({ fingerprint }) => fingerprint).join('\n') + '\n';
      assert.throws(() => validateAliases({ ...manifest(), proposedTokenizerChecksums: altered }, baseline, ignore), /Only the four proposed tokenizer/);
      await assert.rejects(verifyProposedTokenizerChecksums(altered, async () => { throw new Error('must not read'); }), /Only the four proposed tokenizer/);
    }
  }
});
test('tokenizer proposal rejects extra findings, missing findings, duplicates and approval claims', () => {
  const changes = [
    proposal => { proposal.findings.push({ ...proposal.findings[0], fingerprint: proposal.findings[0].fingerprint.replace(':78', ':80') }); },
    proposal => { proposal.findings.pop(); },
    proposal => { proposal.findings[1] = { ...proposal.findings[0] }; },
    proposal => { proposal.reviewStatus = 'approved'; },
    proposal => { proposal.baseRepository = 'other/model'; },
    proposal => { proposal.baseRevision = 'd'.repeat(40); },
    proposal => { proposal.extra = true; },
  ];
  for (const change of changes) {
    const altered = structuredClone(tokenizerProposal);
    change(altered);
    assert.throws(() => validateProposedTokenizerChecksums(altered), /Only the four proposed tokenizer/);
  }
  for (const malformed of [undefined, null, [], {}, 'approved']) {
    assert.throws(() => validateProposedTokenizerChecksums(malformed), /Only the four proposed tokenizer/);
  }
  const fifth = tokenizerProposal.findings[0].fingerprint.replace(':78', ':80');
  assert.throws(() => validateAliases({ ...manifest(), proposedTokenizerChecksums: tokenizerProposal }, baseline, tokenizerIgnore + fifth + '\n'), /Candidate must preserve/);
});
function tokenizerContentFixture() {
  const names = ['tokenizer.json', 'tokenizer_config.json'];
  const digests = Object.fromEntries(names.map((name, index) =>
    [name, createHash('sha256').update('synthetic metadata ' + index).digest('hex')]));
  const reports = new Map(['fixtures/input.json', 'fixtures/output.json'].map(path =>
    [path, JSON.stringify({ format: path, baseFiles: { ...digests, 'vocab.json': 'synthetic-other-file' } }, null, 2) + '\n']));
  const findings = [...reports].flatMap(([path, source]) => names.map(filename => ({
    fingerprint: `${oldCommit}:${path}:generic-api-key:${source.split('\n').findIndex(line => line.includes(JSON.stringify(filename))) + 1}`,
    blob: blobSha(source), filename, sha256: digests[filename],
  })));
  const record = { findings }, reads = [];
  const load = async (commit, path, blob) => {
    assert.equal(commit, oldCommit);
    assert.ok(reports.has(path));
    const source = reports.get(path);
    reads.push([commit, path, blob]);
    return { blob: blobSha(source), source };
  };
  return { record, reports, reads, load };
}
test('pure tokenizer checking verifies two synthetic reports but cannot authorize their proposal', async () => {
  const f = tokenizerContentFixture();
  assert.deepEqual(await verifyTokenizerContent(f.record, f.load), { verifiedFindingCount: 4 });
  assert.equal(f.reads.length, 2);
  let readUnapprovedData = false;
  await assert.rejects(verifyProposedTokenizerChecksums(f.record, async () => { readUnapprovedData = true; }), /Only the four proposed tokenizer/);
  assert.equal(readUnapprovedData, false);
});
test('tokenizer content rejects changed file identities, bytes and unavailable content', async () => {
  for (const path of tokenizerContentFixture().reports.keys()) {
    for (const corruptBlob of [true, false]) {
      const f = tokenizerContentFixture();
      await assert.rejects(verifyTokenizerContent(f.record, async (...args) => {
        const file = await f.load(...args);
        if (args[1] !== path) return file;
        return corruptBlob ? { ...file, blob: 'd'.repeat(40) } : { ...file, source: file.source + '\n' };
      }), /file identity changed|pinned complete blob/);
    }
  }
  const f = tokenizerContentFixture();
  await assert.rejects(verifyTokenizerContent(f.record, async () => { throw new Error('object unavailable'); }), /object unavailable/);
});
test('tokenizer content enforces exact lines, metadata context, digests and every cached blob pin', async () => {
  const shifted = tokenizerContentFixture();
  shifted.record.findings[0].fingerprint = shifted.record.findings[0].fingerprint.replace(/:[0-9]+$/, ':1');
  await assert.rejects(verifyTokenizerContent(shifted.record, shifted.load), /Reported tokenizer line/);
  const wrongDigest = tokenizerContentFixture();
  wrongDigest.record.findings[0].sha256 = 'd'.repeat(64);
  await assert.rejects(verifyTokenizerContent(wrongDigest.record, wrongDigest.load), /Reported tokenizer line/);
  const wrongContext = tokenizerContentFixture(), path = wrongContext.reports.keys().next().value;
  const changedSource = wrongContext.reports.get(path).replace('"baseFiles"', '"differentField"');
  wrongContext.reports.set(path, changedSource);
  for (const finding of wrongContext.record.findings.filter(item => parseFingerprint(item.fingerprint).path === path)) finding.blob = blobSha(changedSource);
  await assert.rejects(verifyTokenizerContent(wrongContext.record, wrongContext.load), /baseFiles metadata/);
  const changedCachedPin = tokenizerContentFixture();
  changedCachedPin.record.findings[1].blob = 'd'.repeat(40);
  await assert.rejects(verifyTokenizerContent(changedCachedPin.record, changedCachedPin.load), /file identity changed/);
});
test('all four tokenizer exception positions have distinct nonfunctional new-commit control markers', () => {
  const positions = validateProposedTokenizerChecksums(tokenizerProposal).map(({ fingerprint }) => parseFingerprint(fingerprint));
  const markers = positions.map(({ rule, path, line }) => controlMarker(rule, path, line));
  assert.equal(new Set(positions.map(({ path, line }) => path + ':' + line)).size, 4);
  assert.equal(new Set(markers).size, 4);
  for (const marker of markers) assert.match(marker, /^[A-Za-z0-9_-]{43}$/);
});

function historicalApiFixture() {
  const commit = oldCommit, path = 'fixtures/history.json', source = '{"public":"metadata"}\n';
  const blob = blobSha(source), tree = 'e'.repeat(40);
  const origin = 'https://api.github.com/repos/Miiduoa/graduation';
  const urls = [`${origin}/git/commits/${commit}`, `${origin}/git/trees/${tree}?recursive=1`, `${origin}/contents/${path}?ref=${commit}`];
  const documents = [
    { sha: commit, tree: { sha: tree } },
    { sha: tree, truncated: false, tree: [{ path, type: 'blob', mode: '100644', sha: blob }] },
    { type: 'file', encoding: 'base64', path, name: 'history.json', sha: blob,
      url: urls[2], git_url: `${origin}/git/blobs/${blob}`,
      html_url: `https://github.com/Miiduoa/graduation/blob/${commit}/${path}`,
      size: Buffer.byteLength(source), content: Buffer.from(source).toString('base64') + '\n' },
  ];
  const requests = [];
  const options = { readLocal: () => null, repository: 'Miiduoa/graduation', token: undefined,
    request: async (url, init) => {
      requests.push(url);
      assert.equal(init.redirect, 'error');
      assert.equal(new URL(url).origin, 'https://api.github.com');
      const index = urls.indexOf(url);
      assert.notEqual(index, -1, 'Only exact commit/tree/content requests are allowed');
      return { ok: true, status: 200, url, redirected: false, json: async () => documents[index] };
    } };
  return { commit, path, source, blob, urls, documents, requests, options };
}
test('a missing historical object uses exact-origin commit, tree mode and byte-verified contents', async () => {
  const f = historicalApiFixture();
  assert.deepEqual(await loadHistoricalFile(f.commit, f.path, f.blob, f.options), { blob: f.blob, source: f.source });
  assert.deepEqual(f.requests, f.urls);
});
test('valid local historical bytes do not use the API, while local failures are never masked', async () => {
  const f = historicalApiFixture();
  const options = { ...f.options, request: async () => { throw new Error('API must not be used'); } };
  assert.deepEqual(await loadHistoricalFile(f.commit, f.path, f.blob, { ...options, readLocal: () => f.source }), { blob: f.blob, source: f.source });
  await assert.rejects(loadHistoricalFile(f.commit, f.path, f.blob, { ...options, readLocal: () => f.source + '\n' }), /Local historical bytes/);
  await assert.rejects(loadHistoricalFile(f.commit, f.path, f.blob, { ...options, readLocal: () => undefined }), /Invalid local historical content/);
  await assert.rejects(loadHistoricalFile(f.commit, f.path, f.blob, { ...options, readLocal: () => { throw new Error('local tree read failed'); } }), /local tree read failed/);
});
test('only an explicit missing commit or blob permits the local loader to return a fallback signal', () => {
  const f = historicalApiFixture();
  const local = (missing, entry = `100644 blob ${f.blob}\t${f.path}\0`) => (args, options) => {
    if (args[0] === 'ls-tree') return entry;
    if (args[1] === 'blob') return f.source;
    const sha = options.input.trim();
    return `${sha} ${sha === missing ? 'missing' : sha === f.commit ? 'commit' : 'blob'}\n`;
  };
  assert.equal(readLocalHistoricalFile(f.commit, f.path, f.blob, local()), f.source);
  assert.equal(readLocalHistoricalFile(f.commit, f.path, f.blob, local(f.commit)), null);
  assert.equal(readLocalHistoricalFile(f.commit, f.path, f.blob, local(f.blob)), null);
  for (const entry of ['', `120000 blob ${f.blob}\t${f.path}\0`, `100755 blob ${f.blob}\t${f.path}\0`,
    `100644 blob ${f.blob}\tother.json\0`, `100644 blob ${newCommit}\t${f.path}\0`]) {
    assert.throws(() => readLocalHistoricalFile(f.commit, f.path, f.blob, local(undefined, entry)));
  }
  assert.throws(() => readLocalHistoricalFile(f.commit, f.path, f.blob, () => f.commit + ' blob\n'), /Unexpected local historical object/);
  assert.throws(() => readLocalHistoricalFile(f.commit, f.path, f.blob, () => { throw new Error('git unavailable'); }), /git unavailable/);
});
test('the default local reader distinguishes absent objects from invalid paths and modes in a clean Git repo', { concurrency: false }, () => {
  const originalCwd = process.cwd(), root = mkdtempSync(join(tmpdir(), 'historical-object-test-'));
  const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' });
  try {
    git('init', '-q');
    mkdirSync(join(root, 'fixtures'));
    writeFileSync(join(root, 'fixtures/regular.txt'), 'Public fixture\n');
    symlinkSync('regular.txt', join(root, 'fixtures/link'));
    git('add', '.');
    git('-c', 'user.name=Fixture', '-c', 'user.email=fixture@example.invalid', 'commit', '-qm', 'Public test fixture');
    const commit = git('rev-parse', 'HEAD').trim(), blob = git('rev-parse', 'HEAD:fixtures/regular.txt').trim();
    const linkBlob = git('rev-parse', 'HEAD:fixtures/link').trim();
    process.chdir(root);
    assert.equal(readLocalHistoricalFile(commit, 'fixtures/regular.txt', blob), 'Public fixture\n');
    assert.equal(readLocalHistoricalFile('f'.repeat(40), 'fixtures/regular.txt', blob), null);
    assert.throws(() => readLocalHistoricalFile(commit, 'fixtures/absent.txt', blob), /regular file/);
    assert.throws(() => readLocalHistoricalFile(commit, 'fixtures/link', linkBlob), /regular file/);
    assert.throws(() => readLocalHistoricalFile(commit, 'fixtures/regular.txt', 'e'.repeat(40)), /identity changed/);
    rmSync(join(root, '.git/objects', blob.slice(0, 2), blob.slice(2)));
    assert.equal(readLocalHistoricalFile(commit, 'fixtures/regular.txt', blob), null);
  } finally {
    process.chdir(originalCwd);
    rmSync(root, { recursive: true, force: true });
  }
});
test('API fallback rejects altered commit, tree, mode, path, metadata, encoding and content digest', async () => {
  const changes = [
    f => { f.documents[0].sha = newCommit; },
    f => { f.documents[0].tree.sha = 'not-a-tree'; },
    f => { f.documents[1].sha = newCommit; },
    f => { f.documents[1].truncated = true; },
    f => { f.documents[1].tree.push({ ...f.documents[1].tree[0] }); },
    f => { f.documents[1].tree[0].path = 'other.json'; },
    f => { f.documents[1].tree[0].mode = '120000'; },
    f => { f.documents[1].tree[0].mode = '100755'; },
    f => { f.documents[1].tree[0].type = 'tree'; },
    f => { f.documents[1].tree[0].sha = newCommit; },
    f => { f.documents[2].type = 'symlink'; },
    f => { f.documents[2].encoding = 'none'; },
    f => { f.documents[2].path = 'other.json'; },
    f => { f.documents[2].name = 'other.json'; },
    f => { f.documents[2].sha = newCommit; },
    f => { f.documents[2].url = f.urls[2].replace(f.commit, 'main'); },
    f => { f.documents[2].html_url = f.documents[2].html_url.replace(f.commit, 'main'); },
    f => { f.documents[2].git_url = f.documents[2].git_url.replace(f.blob, newCommit); },
    f => { f.documents[2].size++; },
    f => { f.documents[2].content += '!'; },
    f => { f.documents[2].content += '='; },
    f => { f.documents[2].content = Buffer.from(f.source.replace('metadata', 'modified')).toString('base64'); },
  ];
  for (const change of changes) {
    const f = historicalApiFixture();
    change(f);
    await assert.rejects(loadHistoricalFile(f.commit, f.path, f.blob, f.options));
  }
});
test('API fallback refuses redirects, foreign origins, wrong refs and unavailable responses', async () => {
  for (const fields of [{ ok: false, status: 404 }, { redirected: true },
    { url: 'https://untrusted.example/content' }, { url: 'https://api.github.com/repos/Miiduoa/graduation/git/commits/main' }]) {
    const f = historicalApiFixture(), original = f.options.request;
    f.options.request = async (...args) => ({ ...await original(...args), ...fields });
    await assert.rejects(loadHistoricalFile(f.commit, f.path, f.blob, f.options));
  }
  const f = historicalApiFixture();
  await assert.rejects(loadHistoricalFile(f.commit, f.path, f.blob, { ...f.options, repository: 'other/repo' }), /Unexpected verification repository/);
  await assert.rejects(loadHistoricalFile(f.commit, '../escape', f.blob, f.options), /Unsafe fingerprint path/);
  await assert.rejects(loadHistoricalFile('main', f.path, f.blob, f.options), /complete commit/);
  await assert.rejects(loadHistoricalFile(f.commit, f.path, f.blob, { ...f.options, request: async () => { throw new Error('lookup unavailable'); } }), /lookup unavailable/);
});
test('original public policy and workflow refs preload immutable content before the existing pure verifier', async () => {
  const workflowSource = 'name: Public example\n';
  const ref = { fingerprint: newCommit + ':scripts/merge-gate/policy.json:generic-api-key:4',
    workflowPath: '.github/workflows/example.yml', workflowBlob: blobSha(workflowSource) };
  const policySource = JSON.stringify({ baseline: oldCommit, workflowBlobs: { [ref.workflowPath]: ref.workflowBlob } }, null, 2);
  ref.policyBlob = blobSha(policySource);
  const calls = [];
  const load = async (commit, path, blob) => {
    calls.push([commit, path, blob]);
    const source = path === 'scripts/merge-gate/policy.json' ? policySource : workflowSource;
    return { blob: blobSha(source), source };
  };
  const result = await verifyHistoricalPublicWorkflowReference(ref, load);
  assert.equal(result.workflowBaseline, oldCommit);
  assert.deepEqual(calls, [[newCommit, 'scripts/merge-gate/policy.json', ref.policyBlob],
    [newCommit, ref.workflowPath, ref.workflowBlob], [oldCommit, ref.workflowPath, ref.workflowBlob]]);
  await assert.rejects(verifyHistoricalPublicWorkflowReference(ref, async () => ({ blob: ref.policyBlob, source: policySource + '\n' })), /Preloaded historical bytes changed/);
});
test('the workflow wrapper preserves original, baseline and squash relationships without network or detached objects', async () => {
  const workflowSource = 'name: Public example\n', workflowBlob = blobSha(workflowSource);
  const path = 'scripts/merge-gate/policy.json', workflowPath = '.github/workflows/example.yml';
  const policySource = JSON.stringify({ baseline: oldCommit, workflowBlobs: { [workflowPath]: workflowBlob } }, null, 2);
  const squashCommit = 'd'.repeat(40);
  const squashLines = ['{', `  "baseline": ${JSON.stringify(oldCommit)},`, ...Array.from({ length: 15 }, (_, i) => `  "pad${i}": 0,`),
    '  "workflowBlobs": {', `    ${JSON.stringify(workflowPath)}: ${JSON.stringify(workflowBlob)}`, '  }', '}'];
  const squashSource = squashLines.join('\n');
  const ref = { fingerprint: `${newCommit}:${path}:generic-api-key:4`, policyBlob: blobSha(policySource), workflowPath, workflowBlob,
    squashFingerprint: `${squashCommit}:${path}:generic-api-key:19`, squashPolicyBlob: blobSha(squashSource) };
  const requested = [];
  const load = async (commit, file, blob) => {
    requested.push([commit, file, blob]);
    const source = file === workflowPath ? workflowSource : commit === squashCommit ? squashSource : policySource;
    return { blob: blobSha(source), source };
  };
  assert.equal((await verifyHistoricalPublicWorkflowReference(ref, load)).workflowBaseline, oldCommit);
  assert.deepEqual(requested, [[newCommit, path, ref.policyBlob], [squashCommit, path, ref.squashPolicyBlob],
    [newCommit, workflowPath, workflowBlob], [oldCommit, workflowPath, workflowBlob], [squashCommit, workflowPath, workflowBlob]]);
  for (const unavailable of [newCommit, oldCommit, squashCommit]) {
    await assert.rejects(verifyHistoricalPublicWorkflowReference(ref, async (...args) => {
      if (args[0] === unavailable && args[1] === workflowPath) throw new Error('fixed workflow unavailable');
      return load(...args);
    }), /fixed workflow unavailable/);
  }
});

const sourceInputProposal = JSON.parse(readFileSync(new URL('./gitleaks-history-aliases.json', import.meta.url), 'utf8')).proposedSourceInputChecksums;
const sourceInputIgnore = sourceInputProposal.findings.map(({ fingerprint }) => fingerprint).join('\n') + '\n';
test('proposed source-input checksums add exactly four entries while preserving all prior exceptions', () => {
  const m = { ...manifest(), proposedTokenizerChecksums: tokenizerProposal, proposedSourceInputChecksums: sourceInputProposal };
  const ignore = tokenizerIgnore + sourceInputIgnore;
  assert.equal(validateAliases(m, baseline, ignore).length, 1);
  assert.equal(validateProposedSourceInputChecksums(sourceInputProposal).length, 4);
  assert.equal(sourceInputProposal.reviewStatus, 'pending-independent-human-review');
  for (const fingerprint of [reviewed, ...tokenizerProposal.findings.map(f => f.fingerprint), ...sourceInputProposal.findings.map(f => f.fingerprint)]) {
    assert.throws(() => validateAliases(m, baseline, ignore.replace(fingerprint + '\n', '')), /Candidate must preserve/);
  }
  assert.throws(() => validateAliases({ ...m, proposedSourceInputChecksums: undefined }, baseline, ignore), /Candidate must preserve/);
  const fifth = sourceInputProposal.findings[0].fingerprint.replace(':123', ':124');
  assert.throws(() => validateAliases(m, baseline, ignore + fifth + '\n'), /Candidate must preserve/);
});
test('every source-input fingerprint component, source path, source blob and digest is fixed', async () => {
  const changes = [
    item => { item.fingerprint = item.fingerprint.replace(/^.{40}/, newCommit); },
    item => { item.fingerprint = item.fingerprint.replace('web-contract.json', 'other.json'); },
    item => { item.fingerprint = item.fingerprint.replace('generic-api-key', 'gcp-api-key'); },
    item => { item.fingerprint = item.fingerprint.replace(/:[0-9]+$/, ':124'); },
    item => { item.sourcePath = 'other.ts'; },
    item => { item.sourceBlob = 'd'.repeat(40); },
    item => { item.sha256 = 'd'.repeat(64); },
    item => { item.extra = true; },
  ];
  for (let index = 0; index < sourceInputProposal.findings.length; index++) {
    for (const change of changes) {
      const altered = structuredClone(sourceInputProposal);
      change(altered.findings[index]);
      assert.throws(() => validateProposedSourceInputChecksums(altered), /Only the four proposed source-input/);
      await assert.rejects(verifyProposedSourceInputChecksums(altered, async () => { throw new Error('must not read'); }), /Only the four proposed source-input/);
    }
  }
});
test('source-input proposals reject changed report pins, extra or missing findings and approval claims', () => {
  for (const change of [
    p => { p.reportBlob = 'd'.repeat(40); }, p => { p.reviewStatus = 'approved'; }, p => { p.extra = true; },
    p => { p.findings.pop(); }, p => { p.findings.push({ ...p.findings[0] }); }, p => { p.findings[1] = { ...p.findings[0] }; },
  ]) {
    const changed = structuredClone(sourceInputProposal); change(changed);
    assert.throws(() => validateProposedSourceInputChecksums(changed), /Only the four proposed source-input/);
  }
  for (const malformed of [undefined, null, [], {}, 'approved']) {
    assert.throws(() => validateProposedSourceInputChecksums(malformed), /Only the four proposed source-input/);
  }
});
function sourceInputFixture() {
  // Fully synthetic bytes: unit tests never require old reports, source Git
  // objects or a network lookup, including after the PR is squash-merged.
  const commit = oldCommit, reportPath = 'fixtures/source-report.json';
  const sources = new Map(Array.from({ length: 4 }, (_, index) =>
    [`fixtures/source-${index}.ts`, `export const example${index} = ${index};\n`]));
  const hashes = Object.fromEntries([...sources].map(([path, source]) =>
    [path, createHash('sha256').update(source).digest('hex')]));
  const fixture = { reportPath, sources, reportSource: JSON.stringify({ sourceInputs: hashes }, null, 2) + '\n' };
  fixture.record = {
    reportBlob: blobSha(fixture.reportSource),
    findings: [...sources].map(([sourcePath, source]) => ({
      fingerprint: `${commit}:${reportPath}:generic-api-key:${fixture.reportSource.split('\n').findIndex(line => line.includes(JSON.stringify(sourcePath))) + 1}`,
      sourcePath, sourceBlob: blobSha(source), sha256: hashes[sourcePath],
    })),
  };
  fixture.load = async (requestedCommit, path, blob) => {
    assert.equal(requestedCommit, commit);
    if (path === reportPath) {
      assert.equal(blob, fixture.record.reportBlob);
      return { blob, source: fixture.reportSource };
    }
    const finding = fixture.record.findings.find(f => f.sourcePath === path);
    assert.ok(finding, 'Only declared synthetic sources may be read');
    assert.equal(blob, finding.sourceBlob);
    return { blob, source: fixture.sources.get(path) };
  };
  return fixture;
}
test('pure source-input checking verifies four synthetic files but cannot authorize their proposal', async () => {
  const f = sourceInputFixture();
  assert.deepEqual(await verifySourceInputContent(f.record, f.load), { verifiedFindingCount: 4 });
  let readUnapprovedData = false;
  await assert.rejects(verifyProposedSourceInputChecksums(f.record, async () => { readUnapprovedData = true; }), /Only the four proposed source-input/);
  assert.equal(readUnapprovedData, false);
});
test('source-input verification rejects changed report bytes and each changed source file identity or bytes', async () => {
  const f = sourceInputFixture();
  for (const path of [f.reportPath, ...f.record.findings.map(item => item.sourcePath)]) {
    for (const corruptBlob of [true, false]) {
      await assert.rejects(verifySourceInputContent(f.record, async (...args) => {
        const file = await f.load(...args);
        if (args[1] !== path) return file;
        return corruptBlob ? { ...file, blob: 'd'.repeat(40) } : { ...file, source: file.source + '\n' };
      }), /identity changed|bytes differ/);
    }
  }
  await assert.rejects(verifySourceInputContent(f.record, async () => { throw new Error('source unavailable'); }), /source unavailable/);
});
test('pure source-input checking rejects wrong lines, wrong metadata context and unrecomputed SHA-256', async () => {
  const shifted = sourceInputFixture();
  shifted.record.findings[0].fingerprint = shifted.record.findings[0].fingerprint.replace(/:[0-9]+$/, ':1');
  await assert.rejects(verifySourceInputContent(shifted.record, shifted.load), /Reported source-input line/);
  const wrongContext = sourceInputFixture();
  wrongContext.reportSource = wrongContext.reportSource.replace('"sourceInputs"', '"differentField"');
  wrongContext.record.reportBlob = blobSha(wrongContext.reportSource);
  await assert.rejects(verifySourceInputContent(wrongContext.record, wrongContext.load), /sourceInputs metadata/);
  const changedSource = sourceInputFixture(), finding = changedSource.record.findings[0];
  changedSource.sources.set(finding.sourcePath, 'export const changedExample = 10;\n');
  finding.sourceBlob = blobSha(changedSource.sources.get(finding.sourcePath));
  await assert.rejects(verifySourceInputContent(changedSource.record, changedSource.load), /independently recomputed/);
});
test('the four new source-input control positions are distinct from all tokenizer positions', () => {
  const sourcePositions = validateProposedSourceInputChecksums(sourceInputProposal).map(f => parseFingerprint(f.fingerprint));
  const positions = [...sourcePositions, ...validateProposedTokenizerChecksums(tokenizerProposal).map(f => parseFingerprint(f.fingerprint))];
  assert.equal(new Set(positions.map(p => p.path + ':' + p.line)).size, 8);
  assert.equal(new Set(sourcePositions.map(p => controlMarker(p.rule, p.path, p.line))).size, 4);
});
