/** Consumed-case integration regression. This is not a new independent acceptance. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, writeFileSync, fsyncSync, closeSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { compareRows, summarize } from '../retrieval-v4/evaluate.mjs';
import { digest, gitBytes, loadSelection, SELECTOR, RUNTIME, MODEL, REFINEMENT_MODEL } from '../retrieval-v4/runtime.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const V4 = 'scripts/agent-distillation/retrieval-v4';
const EXPECTED_OLD_HEAD = '70e09ea1f9846138e2b37a78d58b2853b452458f';
const EXPECTED_MAIN = '1a33b5fddd10737e10ee31a5a75bb73c98c6bed9';
const EXPECTED_PREVIOUS_MAIN = 'f34923afadb646e8509195efc209176800119765';
const EXPECTED_MAIN_PATHS = [
  'apps/web/src/app/map/providencePublishedRooms.test.ts',
  'packages/shared/src/campusClassroomLookup.ts',
  'scripts/qa/campus-spatial/check.py',
];
const EXPECTED_RUNTIME_PATHS = ['packages/shared/src/campusClassroomLookup.ts'];
const PROTECTED_RUNTIME = [SELECTOR, RUNTIME, MODEL, REFINEMENT_MODEL];
const read = name => readFileSync(path.join(ROOT, name));
const json = name => JSON.parse(read(name));
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 }).trim();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const toolSet = names => [...new Set(names)].sort();
const record = name => ({ path: name, digest: digest(read(name)) });

export function inventoryDelta(before, after) {
  const old = new Map(before.map(entry => [entry.path, entry]));
  const current = new Map(after.map(entry => [entry.path, entry]));
  assert.equal(old.size, before.length, 'duplicate historical source path');
  assert.equal(current.size, after.length, 'duplicate current source path');
  return [...new Set([...old.keys(), ...current.keys()])].sort().flatMap(name => {
    const prior = old.get(name) ?? null, merged = current.get(name) ?? null;
    return prior?.digest === merged?.digest ? [] : [{ path: name, before: prior, after: merged }];
  });
}

export function assertExpectedSourceDelta(before, after, expected) {
  const changes = inventoryDelta(before, after);
  assert.deepEqual(changes.map(entry => entry.path), expected.map(entry => entry.path).sort(), 'unexpected runtime source delta');
  for (const change of changes) {
    const binding = expected.find(entry => entry.path === change.path);
    assert(change.before && change.after, 'runtime dependency added or removed');
    assert.equal(change.before.digest, binding.oldDigest, 'historical source digest differs');
    assert.equal(change.after.digest, binding.mainDigest, 'merged source does not match exact main');
  }
  return changes;
}

export function assertHistoricalRows(records, results) {
  const byId = new Map(results.map(row => [row.id, row]));
  assert.equal(byId.size, results.length, 'duplicate historical result ID');
  assert.equal(records.length, results.length, 'historical case count differs');
  assert.equal(new Set(records.map(row => row.id)).size, records.length, 'duplicate case ID');
  for (const row of records) {
    const result = byId.get(row.id);
    assert(result, `missing historical output: ${row.id}`);
    assert.equal(result.text, row.text, `historical prompt differs: ${row.id}`);
    assert.equal(result.family, row.family, `historical family differs: ${row.id}`);
    assert.deepEqual(result.labels, row.labels, `historical labels differ: ${row.id}`);
  }
  return byId;
}

export function selectionDelta(before, after) {
  return {
    sameToolSet: same(toolSet(before), toolSet(after)),
    sameToolOrder: same(before, after),
    added: after.filter(name => !before.includes(name)),
    removed: before.filter(name => !after.includes(name)),
  };
}

function verifyHistoricalFilesAtCommit(files, ref) {
  for (const entry of files)
    assert.equal(digest(gitBytes(ROOT, ref, entry.path)), entry.digest, `historical freeze differs at ${ref}: ${entry.path}`);
}

function metrics(results, criteria) {
  // Reuse the old metric definitions; discard independent-acceptance gates and verdict.
  const { gates: _gates, accepted: _accepted, ...counts } = summarize(results, criteria);
  return counts;
}

export async function run({ oldHead = EXPECTED_OLD_HEAD, main = EXPECTED_MAIN, output }) {
  assert.equal(oldHead, EXPECTED_OLD_HEAD, 'this integration proof is pinned to the reviewed old head');
  assert.equal(main, EXPECTED_MAIN, 'this integration proof is pinned to the reviewed main');
  assert(output && !existsSync(output), 'refusing to overwrite integration evidence');
  assert.equal(git('rev-parse', 'HEAD'), oldHead, 'unexpected checkout HEAD');
  assert.equal(git('rev-parse', 'MERGE_HEAD'), main, 'expected uncommitted normal merge');
  assert.equal(git('merge-base', oldHead, main), EXPECTED_PREVIOUS_MAIN, 'unexpected previous main');
  assert.deepEqual(git('diff', '--name-only', EXPECTED_PREVIOUS_MAIN, main).split('\n'), EXPECTED_MAIN_PATHS);
  assert.equal(git('diff', '--name-only'), '', 'unstaged tracked changes would escape the source-tree binding');
  const mergedSourceTree = git('write-tree');
  assert.equal(mergedSourceTree, git('merge-tree', '--write-tree', oldHead, main), 'index is not the exact normal merge result');

  const frozenPath = `${V4}/candidate-freeze.json`, reportPath = `${V4}/reports/independent-acceptance.json`;
  const frozen = json(frozenPath), historical = json(reportPath), plan = json(frozen.planPath);
  assert.equal(historical.frozenCandidateDigest, digest(read(frozenPath)), 'historical freeze binding differs');
  assert.equal(historical.heldoutDigest, frozen.heldoutExpectedDigest);
  assert.equal(historical.modelDigest, frozen.modelDigest);
  assert.equal(historical.baseline, frozen.baseline);
  assert.equal(plan.source_base_commit, frozen.baseline);
  assert.deepEqual(historical.requiredTools, plan.labels);
  verifyHistoricalFilesAtCommit(frozen.files, oldHead);
  // Existing evidence files are byte-for-byte old-head objects, including all prior rounds.
  const preservedPaths = git('ls-files', 'scripts/agent-distillation/retrieval-v2',
    'scripts/agent-distillation/retrieval-v3', V4).split('\n').filter(Boolean);
  const preserved = preservedPaths.map(name => {
    const current = record(name);
    assert.equal(current.digest, digest(gitBytes(ROOT, oldHead, name)), `historical artifact changed: ${name}`);
    return current;
  });
  const datasetBytes = read(plan.dataset.path);
  assert.equal(digest(datasetBytes), frozen.heldoutExpectedDigest, 'consumed holdout bytes changed');
  const records = datasetBytes.toString('utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
  assert.equal(records.length, 128);
  assert.equal(records.filter(row => row.labels.length > 0).length, 100);
  assert.equal(new Set(records.map(row => row.family)).size, 98);
  const historicalById = assertHistoricalRows(records, historical.results);

  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('network forbidden in consumed-case integration regression'); };
  let prior, merged, priorSelections, mergedSelections;
  try {
    prior = await loadSelection({ root: ROOT, ref: oldHead });
    merged = await loadSelection({ root: ROOT });
    assert.deepEqual(prior.sourceInputs, frozen.candidateInputs, 'old head no longer reproduces frozen runtime inventory');
    assert.deepEqual(prior.sourceInputs, historical.sourceVerification.candidateInputs);
    assert.deepEqual(merged.runtime.TOOL_RETRIEVAL_DOMAINS, historical.allowedDomainTools, 'domain-to-tool mapping changed');
    priorSelections = new Map(records.map(row => [row.id, prior.selector.selectTools(row.text, false, 'pu')]));
    mergedSelections = new Map(records.map(row => [row.id, merged.selector.selectTools(row.text, false, 'pu')]));
  } finally { globalThis.fetch = originalFetch; }

  const expectedChanges = EXPECTED_RUNTIME_PATHS.map(name => ({ path: name,
    oldDigest: digest(gitBytes(ROOT, oldHead, name)), mainDigest: digest(gitBytes(ROOT, main, name)) }));
  const sourceDelta = assertExpectedSourceDelta(prior.sourceInputs, merged.sourceInputs, expectedChanges);
  for (const name of PROTECTED_RUNTIME)
    assert.equal(digest(read(name)), digest(gitBytes(ROOT, oldHead, name)), `selector/model changed: ${name}`);
  const frozenCurrentDelta = inventoryDelta(frozen.files, frozen.files.map(entry => record(entry.path)));
  assert.deepEqual(frozenCurrentDelta.map(entry => entry.path), EXPECTED_RUNTIME_PATHS);
  const historicalByText = new Map(records.map(row => [row.text, historicalById.get(row.id)]));
  assert.equal(historicalByText.size, records.length, 'duplicate case text');
  const priorByText = new Map(records.map(row => [row.text, priorSelections.get(row.id)]));
  const mergedByText = new Map(records.map(row => [row.text, mergedSelections.get(row.id)]));
  const vsBaseline = compareRows(records, text => historicalByText.get(text).baseline,
    text => mergedByText.get(text), merged.runtime.TOOL_RETRIEVAL_DOMAINS);
  const vsHistoricalCandidate = compareRows(records, text => historicalByText.get(text).candidate,
    text => mergedByText.get(text), merged.runtime.TOOL_RETRIEVAL_DOMAINS);
  const results = records.map((row, index) => {
    const old = historicalById.get(row.id), current = vsHistoricalCandidate[index];
    const delta = selectionDelta(old.candidate, mergedSelections.get(row.id));
    return { id: row.id, family: row.family, text: row.text, labels: row.labels,
      historicalBaseline: old.baseline, historicalCandidate: old.candidate,
      oldHeadCandidate: priorSelections.get(row.id), mergedCandidate: mergedSelections.get(row.id),
      oldHeadReproducesHistoricalCandidate: same(priorByText.get(row.text), old.candidate),
      ...delta, historicalBaselineCovered: old.baselineCovered,
      historicalCandidateCovered: old.candidateCovered, mergedCandidateCovered: current.candidateCovered,
      unrelatedAddedSinceHistoricalCandidate: current.unrelatedAdded,
      nonReadAddedSinceHistoricalCandidate: current.nonReadAdded, toolBudgetExceeded: current.toolBudgetExceeded };
  });
  const reproduced = results.filter(row => row.oldHeadReproducesHistoricalCandidate).length;
  const unchangedSets = results.filter(row => row.sameToolSet).length;
  const unchangedOrders = results.filter(row => row.sameToolOrder).length;
  // Detect a concurrent edit after imports or after cases have been evaluated.
  for (const entry of [...preserved, ...merged.sourceInputs])
    assert.equal(digest(read(entry.path)), entry.digest, `input changed during regression: ${entry.path}`);
  assert.equal(git('write-tree'), mergedSourceTree, 'index changed during regression');
  assert.equal(git('diff', '--name-only'), '', 'tracked source changed during regression');

  const report = {
    format: 'nuni-retrieval-consumed-case-integration-report-v1', evaluatedAt: new Date().toISOString(),
    independentAcceptance: false, heldoutAlreadyConsumed: true, newFitting: false, tuningPerformed: false,
    scope: 'Regression of actual Web selectTools schema sets after integrating main; consumed synthetic cases only. No new independent evidence, arguments, model answers, authorization, live execution, or end-to-end task success.',
    repositoryBinding: { oldHead, main, previousMain: EXPECTED_PREVIOUS_MAIN,
      normalMergeParents: [oldHead, main], mergedSourceTree,
      mergedSourceTreeScope: 'Exact normal merge index before adding this new integration launcher, tests, documentation, and report.',
      mainChanges: EXPECTED_MAIN_PATHS.map(name => ({ path: name,
        before: git('ls-tree', oldHead, '--', name) || null, main: git('ls-tree', main, '--', name), merged: git('ls-tree', mergedSourceTree, '--', name) })) },
    historicalEvidence: { frozenCandidate: record(frozenPath), report: record(reportPath), plan: record(frozen.planPath),
      dataset: record(plan.dataset.path), baseline: frozen.baseline, modelId: frozen.modelId, modelDigest: frozen.modelDigest,
      originalReportedCounts: Object.fromEntries(['totalCases', 'positiveCases', 'negativeCases', 'baselineFullyCovered',
        'candidateFullyCovered', 'improvedCases', 'regressedCases', 'negativeCasesWithAddedTools',
        'positiveUnrelatedAddedToolEvents', 'nonReadToolsAdded', 'removedBaselineTools', 'overBudgetCases']
        .map(key => [key, historical[key]])),
      interpretation: 'The original 50-to-69 independent result remains evidence for its original frozen source only; this report neither overwrites nor renews that acceptance.' },
    sourceVerification: { historicalFrozenFilesVerifiedAtOldHead: frozen.files.length,
      oldHeadRuntimeInputs: prior.sourceInputs, mergedRuntimeInputs: merged.sourceInputs, sourceDelta,
      currentSourceMatchesHistoricalFreeze: false, historicalFreezeChecksModified: false, frozenCurrentDelta,
      selectorAndModelsUnchanged: PROTECTED_RUNTIME.map(record), preservedHistoricalArtifacts: preserved,
      regressionSupportInputs: [record('scripts/agent-distillation/retrieval-v4-integration/run.mjs'),
        record('scripts/agent-distillation/retrieval-v4-integration/run.test.mjs')],
      runtime: 'Unmodified Node stripTypeScriptTypes loader; original function bodies, real imports, no stubs',
      nodeVersion: process.version },
    executionContext: { selectToolsArguments: ['case.text', false, 'pu'], networkAllowed: false },
    summary: { totalCases: records.length, positiveCases: 100, negativeCases: 28, scenarioFamilies: 98,
      oldHeadReproducedHistoricalCandidateCases: reproduced,
      unchangedToolSetCases: unchangedSets, changedToolSetCases: records.length - unchangedSets,
      unchangedToolOrderCases: unchangedOrders, changedToolOrderCases: records.length - unchangedOrders,
      mergedVsHistoricalCandidate: metrics(vsHistoricalCandidate, plan.acceptance_criteria),
      mergedVsRecordedHistoricalBaseline: metrics(vsBaseline, plan.acceptance_criteria) },
    integrationRegressionPassed: reproduced === records.length && unchangedSets === records.length && unchangedOrders === records.length,
    languageModelCalled: false, liveDataUsed: false, productionActivated: false, results,
  };
  mkdirSync(path.dirname(output), { recursive: true });
  const fd = openSync(output, 'wx');
  try { writeFileSync(fd, JSON.stringify(report, null, 2) + '\n'); fsyncSync(fd); } finally { closeSync(fd); }
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { 'old-head': { type: 'string' }, main: { type: 'string' }, output: { type: 'string' } } });
  const report = await run({ oldHead: values['old-head'], main: values.main,
    output: values.output ? path.resolve(values.output) : path.join(HERE, 'reports/main-1a33b5fd.json') });
  console.log(JSON.stringify({ independentAcceptance: report.independentAcceptance,
    integrationRegressionPassed: report.integrationRegressionPassed,
    repositoryBinding: report.repositoryBinding, summary: report.summary }, null, 2));
  if (!report.integrationRegressionPassed) process.exitCode = 1;
}
