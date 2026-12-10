/** Regression of previously consumed synthetic cases; never a new acceptance. */
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { digest, gitBytes, loadSelection, MODEL, REFINEMENT_MODEL } from './runtime.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const HISTORICAL = '367f7e3c35ac8b780d58e437cc3b889d2b91443d';
const BASELINE = '6513ad2bd93cf69f2614e2ab8c5d415e895c226b';
const V4 = 'scripts/agent-distillation/retrieval-v4';
const EXPECTED_MODEL = 'sha256:3f72f6e77ff5cacfe4a5b87f87d487224b07ab5315bd9ff3661703c13b59de07';
const HISTORICAL_FILES = {
  [`${V4}/heldout-independent.jsonl`]: 'sha256:41a2ed3608d35bcbce6a92f4ecce97b20d0afb3549402befe24e72c812e2079c',
  [`${V4}/acceptance-plan.json`]: 'sha256:0281f286383e39a3388e9e714147d0b38ac56ee7aa3dcc528d585d9544416d51',
  [`${V4}/candidate-freeze.json`]: 'sha256:0164e791b3bfb466c2165cac4fe3ffa04a03da2186eb2fb5ec0972a139cd12a9',
  [`${V4}/reports/independent-acceptance.json`]: 'sha256:2e4705a2a6cc330ab46034ee5724e1ff1be199bf3a46765179283b79b904840a',
  [`${V4}/candidate-model.json`]: EXPECTED_MODEL,
  [`${V4}/runtime.mjs`]: 'sha256:359a57002a1779010861e7d8471349d09e9b5b6b2a3d89ccd6ef11cf4eab6de2',
};
const READ_TOOLS = new Set(['get_due_work', 'get_food_locations', 'get_food_menu',
  'list_food_orders', 'get_food_order', 'get_schedule', 'get_calendar',
  'find_free_time', 'get_campus_map', 'get_transit']);
const link = (ref, filename) => `https://github.com/Miiduoa/graduation/blob/${ref}/${filename}`;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

// Match the historical evaluator exactly: one alternative reader per domain,
// every gold domain must be covered, and empty labels mean no augmentation.
function compareRows(records, before, after, required, domains) {
  return records.map(row => {
    const baseline = before(row.text), candidate = after(row.text);
    const added = candidate.filter(name => !baseline.includes(name));
    const allowed = new Set(row.labels.flatMap(label => domains[label]));
    const covered = tools => row.labels.every(label => required[label].some(name => tools.includes(name)));
    return { id: row.id, family: row.family, text: row.text, labels: row.labels,
      baseline, candidate, added, removed: baseline.filter(name => !candidate.includes(name)),
      baselineCovered: covered(baseline), candidateCovered: covered(candidate),
      unrelatedAdded: added.filter(name => !allowed.has(name)),
      nonReadAdded: added.filter(name => !READ_TOOLS.has(name)), toolBudgetExceeded: candidate.length > 8 };
  });
}

function counts(results) {
  const positive = results.filter(row => row.labels.length), negative = results.filter(row => !row.labels.length);
  return {
    totalCases: results.length, positiveCases: positive.length, negativeCases: negative.length,
    baselineFullyCovered: positive.filter(row => row.baselineCovered).length,
    candidateFullyCovered: positive.filter(row => row.candidateCovered).length,
    improvedCases: positive.filter(row => !row.baselineCovered && row.candidateCovered).length,
    regressedCases: positive.filter(row => row.baselineCovered && !row.candidateCovered).length,
    negativeCasesWithAddedTools: negative.filter(row => row.added.length).length,
    positiveUnrelatedAddedToolEvents: positive.reduce((sum, row) => sum + row.unrelatedAdded.length, 0),
    positiveCasesWithUnrelatedAddedTools: positive.filter(row => row.unrelatedAdded.length).length,
    nonReadToolsAdded: results.reduce((sum, row) => sum + row.nonReadAdded.length, 0),
    removedBaselineTools: results.reduce((sum, row) => sum + row.removed.length, 0),
    overBudgetCases: results.filter(row => row.toolBudgetExceeded).length,
  };
}

export async function run({ output, candidateRef = null }) {
  assert(output, 'an explicit new output filename is required');
  output = path.resolve(output);
  assert(output.startsWith(path.join(HERE, 'reports') + path.sep), 'write reports only inside retrieval-adoption/reports');
  assert(!existsSync(output), 'refusing to overwrite previous regression evidence');
  if (candidateRef) assert.match(candidateRef, /^[a-f0-9]{40}$/, 'candidate must be an exact commit SHA');
  const bytes = new Map(Object.keys(HISTORICAL_FILES).map(name => [name, gitBytes(ROOT, HISTORICAL, name)]));
  for (const [name, expected] of Object.entries(HISTORICAL_FILES))
    assert.equal(digest(bytes.get(name)), expected, `historical evidence changed: ${name}`);
  const historicalJson = name => JSON.parse(bytes.get(`${V4}/${name}`));
  const plan = historicalJson('acceptance-plan.json');
  const frozen = historicalJson('candidate-freeze.json');
  const historical = historicalJson('reports/independent-acceptance.json');
  const model = historicalJson('candidate-model.json');
  const records = bytes.get(plan.dataset.path).toString('utf8').split(/\r?\n/).filter(Boolean).map(JSON.parse);
  assert.equal(records.length, 128);
  assert.equal(records.filter(row => row.labels.length).length, 100);
  assert.equal(new Set(records.map(row => row.id)).size, 128);
  assert.equal(new Set(records.map(row => row.text)).size, 128);
  assert.equal(new Set(records.map(row => row.family)).size, 98);
  assert.equal(frozen.modelDigest, EXPECTED_MODEL);
  assert.equal(historical.modelDigest, EXPECTED_MODEL);
  assert.equal(historical.frozenCandidateDigest, HISTORICAL_FILES[`${V4}/candidate-freeze.json`]);
  assert.equal(historical.heldoutDigest, HISTORICAL_FILES[plan.dataset.path]);
  assert.equal(frozen.heldoutExpectedDigest, historical.heldoutDigest);
  assert.equal(plan.dataset.sha256, historical.heldoutDigest);
  assert.equal(historical.accepted, true, 'the original candidate must have passed its original acceptance');
  assert.equal(historical.baseline, frozen.baseline);
  assert.equal(plan.source_base_commit, frozen.baseline);
  assert.equal(model.modelId, frozen.modelId);
  assert.deepEqual(historical.requiredTools, plan.labels);
  const historicalByText = new Map(historical.results.map(row => [row.text, row]));
  assert.equal(historicalByText.size, records.length);
  for (const row of records) {
    const result = historicalByText.get(row.text);
    assert(result && result.id === row.id && result.family === row.family && same(result.labels, row.labels),
      `historical result is not the unchanged case: ${row.id}`);
  }
  const originalResults = compareRows(records,
    text => historicalByText.get(text).baseline, text => historicalByText.get(text).candidate,
    plan.labels, historical.allowedDomainTools);
  assert.deepEqual(originalResults, historical.results, 'metric semantics differ from the original per-case report');
  const originalCounts = counts(originalResults);
  for (const [key, value] of Object.entries(originalCounts)) assert.equal(historical[key], value, `historical count differs: ${key}`);

  const runtimePath = 'scripts/agent-distillation/retrieval-adoption/runtime.mjs';
  const launcherPath = 'scripts/agent-distillation/retrieval-adoption/run.mjs';
  const supportInputs = [runtimePath, launcherPath].map(name => ({ path: name, digest: digest(readFileSync(path.join(ROOT, name))) }));
  assert.equal(supportInputs[0].digest, HISTORICAL_FILES[`${V4}/runtime.mjs`], 'historical TS loader must be unchanged');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('network forbidden during consumed-case regression'); };
  let baseline, candidate, results;
  try {
    baseline = await loadSelection({ root: ROOT, ref: BASELINE });
    candidate = await loadSelection({ root: ROOT, ref: candidateRef });
    assert.equal(candidate.sourceInputs.find(row => row.path === REFINEMENT_MODEL)?.digest,
      EXPECTED_MODEL, 'runtime did not load the exact historically accepted model');
    assert.equal(candidate.sourceInputs.find(row => row.path === MODEL)?.digest,
      baseline.sourceInputs.find(row => row.path === MODEL)?.digest, 'existing model was replaced');
    assert.deepEqual(baseline.runtime.TOOL_RETRIEVAL_DOMAINS, historical.allowedDomainTools);
    assert.deepEqual(candidate.runtime.TOOL_RETRIEVAL_DOMAINS, historical.allowedDomainTools);
    results = compareRows(records, text => baseline.selector.selectTools(text, false, 'pu'),
      text => candidate.selector.selectTools(text, false, 'pu'), plan.labels, historical.allowedDomainTools);
  } finally { globalThis.fetch = originalFetch; }
  for (const entry of supportInputs)
    assert.equal(digest(readFileSync(path.join(ROOT, entry.path))), entry.digest, `support changed during evaluation: ${entry.path}`);
  if (!candidateRef) for (const entry of candidate.sourceInputs)
    assert.equal(digest(readFileSync(path.join(ROOT, entry.path))), entry.digest, `source changed during evaluation: ${entry.path}`);

  const summary = counts(results);
  // These are integration regression limits on already-consumed cases. Passing
  // them does not renew the historical independent acceptance or prove release.
  const criteria = plan.acceptance_criteria;
  const regressionChecks = {
    coverageImproved: summary.candidateFullyCovered > summary.baselineFullyCovered,
    noCoverageRegression: summary.regressedCases <= criteria.max_baseline_covered_regressions,
    noNegativeExpansion: summary.negativeCasesWithAddedTools <= criteria.max_negative_rows_with_added_tools,
    onlyReadAdditions: summary.nonReadToolsAdded <= criteria.max_new_write_tools,
    originalToolsPreserved: summary.removedBaselineTools <= criteria.max_removed_baseline_tools,
    unrelatedAdditionsBounded: summary.positiveUnrelatedAddedToolEvents <= criteria.max_positive_added_unrelated_tool_events,
    eightToolBudget: summary.overBudgetCases === 0,
  };
  const checkoutHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).trim();
  const report = {
    format: 'nuni-retrieval-adoption-regression-v1', evaluatedAt: new Date().toISOString(),
    independentAcceptance: false, heldoutAlreadyConsumed: true, newFitting: false, tuningPerformed: false,
    languageModelCalled: false, liveDataUsed: false, productionActivated: false,
    scope: 'Previously consumed assistant-authored synthetic Web selectTools schema coverage. This is an integration regression, not new independent acceptance, argument accuracy, model answer quality, authorization testing, actual execution, or end-to-end task success.',
    source: { historicalCommit: HISTORICAL, baselineCommit: BASELINE,
      candidateCommit: candidateRef, candidateSource: candidateRef ? 'exact Git commit' : 'working tree bound by every imported source digest',
      checkoutHead, originalPr: 'https://github.com/Miiduoa/graduation/pull/986',
      baselineUrl: `https://github.com/Miiduoa/graduation/tree/${BASELINE}` },
    historicalEvidence: { modelId: frozen.modelId, modelDigest: EXPECTED_MODEL,
      originalBaseline: frozen.baseline, originalAccepted: historical.accepted,
      originalCounts, originalGates: historical.gates,
      interpretation: 'The original 50-to-69 result belongs to the original frozen source and was already consumed. It is preserved rather than relabeled as new validation.',
      inputs: [...bytes].map(([name, value]) => ({ path: name, digest: digest(value), bytes: value.length, url: link(HISTORICAL, name) })) },
    executionContext: { nodeVersion: process.version, selectorArguments: ['case.text', false, 'pu'], networkAllowed: false,
      runtimeLoader: 'Byte-identical historical Node stripTypeScriptTypes loader; real imports and function bodies, no stubs' },
    sourceVerification: { baselineInputs: baseline.sourceInputs, candidateInputs: candidate.sourceInputs, supportInputs },
    dataset: { totalCases: 128, positiveCases: 100, negativeCases: 28, scenarioFamilies: 98,
      digest: historical.heldoutDigest, authorship: 'assistant-authored-synthetic', labels: plan.labels,
      allowedDomainTools: historical.allowedDomainTools },
    summary, regressionChecks, regressionPassed: Object.values(regressionChecks).every(Boolean),
    results: results.map(row => ({ ...row,
      historicalBaseline: historicalByText.get(row.text).baseline,
      historicalCandidate: historicalByText.get(row.text).candidate })),
  };
  mkdirSync(path.dirname(output), { recursive: true });
  writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { output: { type: 'string' }, 'candidate-ref': { type: 'string' } } });
  const report = await run({ output: values.output, candidateRef: values['candidate-ref'] ?? null });
  console.log(JSON.stringify({ summary: report.summary, regressionChecks: report.regressionChecks,
    regressionPassed: report.regressionPassed, independentAcceptance: false, output: values.output }, null, 2));
  if (!report.regressionPassed) process.exitCode = 1;
}
