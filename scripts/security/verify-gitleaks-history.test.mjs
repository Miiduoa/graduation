import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { blobSha, controlMarker, parseFingerprint, summarizeFindings, validateAliases, validateProposedTokenizerChecksums,
  verifyAliases, verifyProposedTokenizerChecksums, verifyPublicWorkflowReference } from './verify-gitleaks-history.mjs';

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
test('every tokenizer fingerprint component, blob, filename and digest is immutable', () => {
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
      assert.throws(() => verifyProposedTokenizerChecksums(altered, () => { throw new Error('must not read'); }), /Only the four proposed tokenizer/);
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
test('tokenizer checksum evidence verifies both complete historical blobs and exact metadata lines', () => {
  // Integrity-only reads: no evaluation case, expected answer or generated text is inspected or printed.
  const evidence = verifyProposedTokenizerChecksums(tokenizerProposal);
  assert.equal(evidence.verifiedFindingCount, 4);
  assert.equal(evidence.independentHumanReviewRequired, true);
  assert.equal(evidence.reviewStatus, 'pending-independent-human-review');
});
test('tokenizer evidence fails closed on wrong tree identity, changed bytes or unavailable objects', () => {
  let readWrongObject = false;
  assert.throws(() => verifyProposedTokenizerChecksums(tokenizerProposal, () => 'd'.repeat(40), () => {
    readWrongObject = true;
    return '{}';
  }), /file identity changed/);
  assert.equal(readWrongObject, false);
  const resolve = (_commit, path) => tokenizerProposal.findings.find(({ fingerprint }) => parseFingerprint(fingerprint).path === path).blob;
  assert.throws(() => verifyProposedTokenizerChecksums(tokenizerProposal, resolve, () => '{}\n'), /pinned complete blob/);
  assert.throws(() => verifyProposedTokenizerChecksums(tokenizerProposal, () => undefined), /file identity changed/);
  assert.throws(() => verifyProposedTokenizerChecksums(tokenizerProposal, resolve, () => { throw new Error('object unavailable'); }), /object unavailable/);
});
test('all four tokenizer exception positions have distinct nonfunctional new-commit control markers', () => {
  const positions = validateProposedTokenizerChecksums(tokenizerProposal).map(({ fingerprint }) => parseFingerprint(fingerprint));
  const markers = positions.map(({ rule, path, line }) => controlMarker(rule, path, line));
  assert.equal(new Set(positions.map(({ path, line }) => path + ':' + line)).size, 4);
  assert.equal(new Set(markers).size, 4);
  for (const marker of markers) assert.match(marker, /^[A-Za-z0-9_-]{43}$/);
});
