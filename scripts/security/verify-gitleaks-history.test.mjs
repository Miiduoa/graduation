import assert from 'node:assert/strict';
import test from 'node:test';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { blobSha, controlMarker, parseFingerprint, summarizeFindings, validateAliases, verifyAliases, verifyHistoricalEvidenceDigests, verifyHistoricalSourceDigests, verifyPublicWorkflowReference } from './verify-gitleaks-history.mjs';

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

const sourceDigests = JSON.parse(readFileSync(new URL('./gitleaks-history-aliases.json', import.meta.url), 'utf8')).historicalSourceDigests;
test('allows exactly the four pinned historical source-digest fingerprints without changing the baseline', () => {
  assert.equal(sourceDigests.length, 4);
  const m = { ...manifest(), historicalSourceDigests: sourceDigests };
  const ignore = candidate + sourceDigests.map(({ fingerprint }) => fingerprint).join('\n') + '\n';
  assert.equal(validateAliases(m, baseline, ignore).length, 1);
  for (const { fingerprint } of sourceDigests) {
    assert.throws(() => validateAliases(m, baseline, ignore.replace(fingerprint + '\n', '')), /Candidate must preserve/);
  }
  assert.throws(() => validateAliases(manifest(), baseline, ignore), /Candidate must preserve/);
});
test('source-digest exceptions reject another commit, path, rule, line, report, source or declared digest', () => {
  const ref = sourceDigests[0];
  for (const change of [
    { fingerprint: ref.fingerprint.replace(/^.{40}/, newCommit) },
    { fingerprint: ref.fingerprint.replace('web-contract.json', 'another.json') },
    { fingerprint: ref.fingerprint.replace('generic-api-key', 'gcp-api-key') },
    { fingerprint: ref.fingerprint.replace(':123', ':124') },
    { reportBlob: 'd'.repeat(40) },
    { sourcePath: 'packages/shared/src/another.ts' },
    { sourceBlob: 'd'.repeat(40) },
    { sha256: 'd'.repeat(64) },
  ]) {
    const altered = [{ ...ref, ...change }, ...sourceDigests.slice(1)];
    const m = { ...manifest(), historicalSourceDigests: altered };
    const ignore = candidate + altered.map(({ fingerprint }) => fingerprint).join('\n') + '\n';
    assert.throws(() => validateAliases(m, baseline, ignore), /Only the four pinned/);
    let reads = 0;
    assert.throws(() => verifyHistoricalSourceDigests(altered, () => { reads++; }), /Only the four pinned/);
    assert.equal(reads, 0, 'Invalid references must fail before inspecting any file');
  }
});
test('source-digest inventory rejects missing, duplicate, extra and malformed records', () => {
  for (const invalid of [null, {}, [], [null], sourceDigests.slice(1), [...sourceDigests, sourceDigests[0]], [sourceDigests[0], sourceDigests[0], ...sourceDigests.slice(2)]]) {
    assert.throws(() => validateAliases({ ...manifest(), historicalSourceDigests: invalid }, baseline, candidate), /Only the four pinned/);
    assert.throws(() => verifyHistoricalSourceDigests(invalid), /Only the four pinned/);
  }
});
test('recomputes all four report digests from the original same-commit Git bytes', () => {
  const evidence = verifyHistoricalSourceDigests(sourceDigests);
  assert.equal(evidence.length, 4);
  assert.deepEqual(evidence.map(({ calculatedSha256 }) => calculatedSha256), sourceDigests.map(({ sha256 }) => sha256));
});
test('source-digest verification fails closed before reading a changed report or source object', () => {
  const resolve = (_commit, path) => sourceDigests.find(({ sourcePath }) => sourcePath === path)?.sourceBlob ?? sourceDigests[0].reportBlob;
  const read = sha => execFileSync('git', ['cat-file', 'blob', sha]);
  let reads = 0;
  assert.throws(() => verifyHistoricalSourceDigests(sourceDigests, () => 'd'.repeat(40), () => { reads++; }), /report identity changed/);
  assert.equal(reads, 0);
  const changedSource = (commit, path) => path === sourceDigests[0].sourcePath ? 'd'.repeat(40) : resolve(commit, path);
  assert.throws(() => verifyHistoricalSourceDigests(sourceDigests, changedSource, sha => { reads++; return read(sha); }), /source file identity changed/);
  assert.equal(reads, 1, 'Only the verified report may be read before rejecting the changed source');
  assert.throws(() => verifyHistoricalSourceDigests(sourceDigests, () => { throw new Error('unavailable'); }), /unavailable/);
  for (const ref of sourceDigests) {
    for (const target of [ref.reportBlob, ref.sourceBlob]) {
      const altered = sha => sha === target ? Buffer.concat([read(sha), Buffer.from('\n')]) : read(sha);
      assert.throws(() => verifyHistoricalSourceDigests(sourceDigests, resolve, altered), /bytes differ from their Git object/);
    }
  }
  assert.throws(() => verifyHistoricalSourceDigests(sourceDigests, resolve, sha => read(sha).toString('utf8')), /original bytes/);
});

const evidenceDigests = JSON.parse(readFileSync(new URL('./gitleaks-history-aliases.json', import.meta.url), 'utf8')).historicalEvidenceDigests;
test('adds only the 98 source-manifest findings while preserving all four earlier source-digest checks', () => {
  assert.equal(evidenceDigests.length, 98);
  assert.equal(new Set(evidenceDigests.map(({ fingerprint }) => fingerprint)).size, 98);
  const positions = evidenceDigests.map(({ fingerprint }) => parseFingerprint(fingerprint));
  assert.equal(positions.filter(({ rule }) => rule === 'sentry-access-token').length, 8);
  assert.equal(positions.filter(({ rule }) => rule === 'generic-api-key').length, 90);
  assert.equal(new Set(positions.map(({ commit }) => commit)).size, 1);
  assert.equal(new Set(positions.map(({ path }) => path)).size, 2);
  const m = { ...manifest(), historicalSourceDigests: sourceDigests, historicalEvidenceDigests: evidenceDigests };
  const additions = [...sourceDigests, ...evidenceDigests].map(({ fingerprint }) => fingerprint);
  const ignore = candidate + additions.join('\n') + '\n';
  assert.equal(validateAliases(m, baseline, ignore).length, 1);
  for (const fingerprint of additions) {
    assert.throws(() => validateAliases(m, baseline, ignore.replace(fingerprint + '\n', '')), /Candidate must preserve/);
  }
  assert.throws(() => validateAliases({ ...manifest(), historicalSourceDigests: sourceDigests }, baseline, ignore), /Candidate must preserve/);
});
test('the complete source-manifest inventory rejects any changed position, source identity or extra field before reads', () => {
  const ref = evidenceDigests[0];
  for (const change of [
    { fingerprint: ref.fingerprint.replace(/^.{40}/, newCommit) },
    { fingerprint: ref.fingerprint.replace('mobile-integration-source-final.json', 'another.json') },
    { fingerprint: ref.fingerprint.replace('generic-api-key', 'sentry-access-token') },
    { fingerprint: ref.fingerprint.replace(/:[0-9]+$/, ':8') },
    { reportBlob: 'd'.repeat(40) },
    { sourcePath: 'apps/mobile/src/unknown.ts' },
    { sourceBlob: 'd'.repeat(40) },
    { sourceBlob: undefined },
    { sha256: 'd'.repeat(64) },
    { allowOtherPaths: true },
  ]) {
    const refs = [{ ...ref, ...change }, ...evidenceDigests.slice(1)];
    const m = { ...manifest(), historicalEvidenceDigests: refs };
    const ignore = candidate + refs.map(({ fingerprint }) => fingerprint).join('\n') + '\n';
    assert.throws(() => validateAliases(m, baseline, ignore), /98 exact pinned records/);
    let reads = 0;
    assert.throws(() => verifyHistoricalEvidenceDigests(refs, () => { reads++; }), /98 exact pinned records/);
    assert.equal(reads, 0);
  }
  for (const invalid of [undefined, null, {}, [], evidenceDigests.slice(1), [...evidenceDigests, ref], [ref, ref, ...evidenceDigests.slice(2)]]) {
    assert.throws(() => verifyHistoricalEvidenceDigests(invalid), /98.*(?:references|records)/);
  }
});
test('recomputes all 98 exact-line digests from the original commit for both source-manifest formats', () => {
  const evidence = verifyHistoricalEvidenceDigests(evidenceDigests);
  assert.equal(evidence.length, 98);
  assert.deepEqual(evidence.map(({ calculatedSha256 }) => calculatedSha256), evidenceDigests.map(({ sha256 }) => sha256));
});
test('both source-manifest reports reject changed Git identity and bytes without trusting the inventory alone', () => {
  const firstByReport = [...new Map(evidenceDigests.map(ref => [ref.reportBlob, ref])).values()];
  const resolve = (_commit, path) => evidenceDigests.find(({ sourcePath }) => sourcePath === path)?.sourceBlob ??
    evidenceDigests.find(({ fingerprint }) => parseFingerprint(fingerprint).path === path)?.reportBlob;
  const read = sha => execFileSync('git', ['cat-file', 'blob', sha]);
  for (const ref of firstByReport) {
    const path = parseFingerprint(ref.fingerprint).path;
    assert.throws(() => verifyHistoricalEvidenceDigests(evidenceDigests,
      (commit, file) => file === path ? 'd'.repeat(40) : resolve(commit, file), read), /report identity changed/);
    assert.throws(() => verifyHistoricalEvidenceDigests(evidenceDigests,
      (commit, file) => file === ref.sourcePath ? 'd'.repeat(40) : resolve(commit, file), read), /source file identity changed/);
    for (const target of [ref.reportBlob, ref.sourceBlob]) {
      assert.throws(() => verifyHistoricalEvidenceDigests(evidenceDigests, resolve,
        sha => sha === target ? Buffer.concat([read(sha), Buffer.from('\n')]) : read(sha)), /bytes differ from their Git object/);
    }
  }
});
test('Sentry controls use deterministic old-format markers distinct from generic and other-position markers', () => {
  const path = 'docs/ux/evidence/unified-coursework-20261205/mobile-integration-source-final.json';
  const marker = controlMarker('sentry-access-token', path, 401);
  assert.match(marker, /^[a-f0-9]{64}$/);
  assert.equal(marker, controlMarker('sentry-access-token', path, 401));
  assert.notEqual(marker, controlMarker('sentry-access-token', path, 907));
  assert.notEqual(marker, controlMarker('generic-api-key', path, 401));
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
