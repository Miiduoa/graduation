/** Frozen, independent comparison of actual Web schema selection. No LLM calls. */
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { digest, loadSelection, MODEL, REFINEMENT_MODEL } from './runtime.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../../..');
const READ_TOOLS = new Set(['get_due_work', 'get_food_locations', 'get_food_menu',
  'list_food_orders', 'get_food_order', 'get_schedule', 'get_calendar',
  'find_free_time', 'get_campus_map', 'get_transit']);
const REQUIRED = {
  coursework: ['get_due_work', 'get_course_work', 'get_day_overview'],
  food_menu: ['get_food_menu'], food_orders: ['list_food_orders', 'get_food_order'],
  timetable: ['get_schedule', 'get_day_overview'], calendar: ['get_calendar'],
  availability: ['find_free_time'], campus_map: ['get_campus_map'], transit: ['get_transit'],
};
const json = filename => JSON.parse(readFileSync(filename, 'utf8'));
const normalized = value => value.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
const rows = filename => readFileSync(filename, 'utf8').split(/\r?\n/).filter(line => line.trim()).map(JSON.parse);
const relative = (root, filename) => {
  const value = path.relative(root, path.resolve(filename)).split(path.sep).join('/');
  if (!value || value === '..' || value.startsWith('../') || path.isAbsolute(value))
    throw new Error('evaluation input must be inside the repository');
  return value;
};
const record = (root, filename) => ({ path: relative(root, filename), digest: digest(readFileSync(filename)) });
const write = (filename, value) => {
  mkdirSync(path.dirname(filename), { recursive: true });
  writeFileSync(filename, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
};

export function validatePartitions(partitions) {
  const ids = new Set(), texts = new Set(), families = new Map();
  for (const [split, records] of Object.entries(partitions)) {
    if (!records.length) throw new Error(`empty ${split} split`);
    for (const row of records) {
      if (!row || !['id', 'family', 'text'].every(key => typeof row[key] === 'string' && row[key].trim()) ||
          row.split !== split || row.provenance !== 'assistant-authored-synthetic' ||
          !Array.isArray(row.labels) || row.labels.some(label => !Object.hasOwn(REQUIRED, label)) ||
          new Set(row.labels).size !== row.labels.length || row.text.length > 1000 || !normalized(row.text))
        throw new Error(`invalid ${split} row`);
      const text = normalized(row.text);
      if (ids.has(row.id) || texts.has(text)) throw new Error(`duplicate row: ${row.id}`);
      if (families.has(row.family) && families.get(row.family) !== split)
        throw new Error(`family leakage: ${row.family}`);
      ids.add(row.id); texts.add(text); families.set(row.family, split);
    }
  }
}

export function compareRows(records, before, after, domains) {
  if (Object.keys(REQUIRED).some(label => !Array.isArray(domains[label]) || domains[label].some(tool => !READ_TOOLS.has(tool))))
    throw new Error('retrieval domain mapping contains an unrecognized reader');
  return records.map(row => {
    const baseline = before(row.text), candidate = after(row.text);
    const added = candidate.filter(tool => !baseline.includes(tool));
    const removed = baseline.filter(tool => !candidate.includes(tool));
    const allowed = new Set(row.labels.flatMap(label => domains[label]));
    const covered = tools => row.labels.every(label => REQUIRED[label].some(tool => tools.includes(tool)));
    return { id: row.id, family: row.family, text: row.text, labels: row.labels,
      baseline, candidate, added, removed, baselineCovered: covered(baseline), candidateCovered: covered(candidate),
      unrelatedAdded: added.filter(tool => !allowed.has(tool)),
      nonReadAdded: added.filter(tool => !READ_TOOLS.has(tool)), toolBudgetExceeded: candidate.length > 8 };
  });
}

export function summarize(results, criteria) {
  const positive = results.filter(row => row.labels.length), negative = results.filter(row => !row.labels.length);
  const summary = {
    totalCases: results.length, positiveCases: positive.length, negativeCases: negative.length,
    baselineFullyCovered: positive.filter(row => row.baselineCovered).length,
    candidateFullyCovered: positive.filter(row => row.candidateCovered).length,
    improvedCases: positive.filter(row => !row.baselineCovered && row.candidateCovered).length,
    regressedCases: positive.filter(row => row.baselineCovered && !row.candidateCovered).length,
    negativeCasesWithAddedTools: negative.filter(row => row.added.length).length,
    positiveUnrelatedAddedToolEvents: positive.reduce((total, row) => total + row.unrelatedAdded.length, 0),
    positiveCasesWithUnrelatedAddedTools: positive.filter(row => row.unrelatedAdded.length).length,
    nonReadToolsAdded: results.reduce((total, row) => total + row.nonReadAdded.length, 0),
    removedBaselineTools: results.reduce((total, row) => total + row.removed.length, 0),
    overBudgetCases: results.filter(row => row.toolBudgetExceeded).length,
  };
  const gates = {
    coverageGain: summary.candidateFullyCovered - summary.baselineFullyCovered >= criteria.min_positive_fully_covered_gain,
    noCoverageRegression: summary.regressedCases <= criteria.max_baseline_covered_regressions,
    noNegativeExpansion: summary.negativeCasesWithAddedTools <= criteria.max_negative_rows_with_added_tools,
    readOnlyAdditions: summary.nonReadToolsAdded <= criteria.max_new_write_tools,
    originalToolsPreserved: summary.removedBaselineTools <= criteria.max_removed_baseline_tools,
    unrelatedAdditionsBounded: summary.positiveUnrelatedAddedToolEvents <= criteria.max_positive_added_unrelated_tool_events,
    eightToolBudget: summary.overBudgetCases === 0,
  };
  return { ...summary, gates, accepted: Object.values(gates).every(Boolean) };
}

export function verifyFrozenFiles(root, records) {
  for (const entry of records) {
    const filename = path.resolve(root, entry.path);
    relative(root, filename);
    if (digest(readFileSync(filename)) !== entry.digest) throw new Error(`frozen input changed: ${entry.path}`);
  }
}

export async function freeze({ root = ROOT, baseline, modelPath, output, planPath = path.join(HERE, 'acceptance-plan.json') }) {
  if (existsSync(output)) throw new Error('refusing to overwrite a frozen candidate');
  const plan = json(planPath), model = json(modelPath);
  if (plan.source_base_commit !== baseline) throw new Error('acceptance baseline differs');
  if (!model.training || model.training.heldoutUsedForTraining !== false || model.training.productionLanguageModelTrained !== false)
    throw new Error('model training boundary missing');
  const baselineRuntime = await loadSelection({ root, ref: baseline });
  const candidateRuntime = await loadSelection({ root });
  const modelDigest = digest(readFileSync(modelPath));
  if (candidateRuntime.sourceInputs.find(entry => entry.path === REFINEMENT_MODEL)?.digest !== modelDigest)
    throw new Error('candidate runtime did not load the frozen refinement model');
  if (candidateRuntime.sourceInputs.find(entry => entry.path === MODEL)?.digest !==
      baselineRuntime.sourceInputs.find(entry => entry.path === MODEL)?.digest)
    throw new Error('established model was replaced');
  const files = new Map(candidateRuntime.sourceInputs.map(entry => [entry.path, entry]));
  for (const filename of [modelPath, planPath, path.join(HERE, 'data/train.jsonl'), path.join(HERE, 'data/validation.jsonl'),
    path.join(HERE, '../train.py'), path.join(HERE, '../dataset.py'), path.join(HERE, 'runtime.mjs'),
    path.join(HERE, 'training-plan.json'), path.join(HERE, 'reports/training.json'), fileURLToPath(import.meta.url)]) {
    const entry = record(root, filename); files.set(entry.path, entry);
  }
  for (const split of ['train', 'validation']) {
    const bytes = readFileSync(path.join(HERE, `data/${split}.jsonl`));
    if (digest(bytes) !== 'sha256:' + model.training[`${split}Sha256`]) throw new Error(`model ${split} mismatch`);
  }
  const result = { format: 'nuni-retrieval-candidate-freeze-v1', frozenAt: new Date().toISOString(), baseline,
    modelPath: relative(root, modelPath), modelId: model.modelId, modelDigest: digest(readFileSync(modelPath)),
    planPath: relative(root, planPath), heldoutExpectedDigest: plan.dataset.sha256,
    baselineInputs: baselineRuntime.sourceInputs, candidateInputs: candidateRuntime.sourceInputs,
    files: [...files.values()].sort((a, b) => a.path.localeCompare(b.path)),
    heldoutReadDuringFreeze: false, nodeVersion: process.version };
  verifyFrozenFiles(root, result.files);
  write(output, result);
  return result;
}

export async function evaluate({ root = ROOT, frozenPath, output }) {
  if (existsSync(output)) throw new Error('refusing to overwrite independent evaluation evidence');
  const frozen = json(frozenPath);
  verifyFrozenFiles(root, frozen.files);
  const plan = json(path.join(root, frozen.planPath));
  if (JSON.stringify(plan.labels) !== JSON.stringify(REQUIRED)) throw new Error('acceptance required readers differ');
  const heldoutPath = path.join(root, plan.dataset.path);
  if (digest(readFileSync(heldoutPath)) !== frozen.heldoutExpectedDigest) throw new Error('heldout changed after freeze');
  const model = json(path.join(root, frozen.modelPath));
  const partitions = { train: rows(path.join(HERE, 'data/train.jsonl')), validation: rows(path.join(HERE, 'data/validation.jsonl')),
    heldout: rows(heldoutPath) };
  validatePartitions(partitions);
  if (partitions.heldout.length !== plan.dataset.rows || new Set(partitions.heldout.map(row => row.family)).size !== plan.dataset.scenario_families)
    throw new Error('heldout inventory changed');
  const before = await loadSelection({ root, ref: frozen.baseline });
  const after = await loadSelection({ root });
  if (JSON.stringify(before.sourceInputs) !== JSON.stringify(frozen.baselineInputs) ||
      JSON.stringify(after.sourceInputs) !== JSON.stringify(frozen.candidateInputs))
    throw new Error('runtime source inventory changed after freeze');
  if (JSON.stringify(before.runtime.TOOL_RETRIEVAL_DOMAINS) !== JSON.stringify(after.runtime.TOOL_RETRIEVAL_DOMAINS))
    throw new Error('read-tool mapping changed');
  const originalFetch = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('network is forbidden in schema retrieval evaluation'); };
  let results;
  try {
    results = compareRows(partitions.heldout, q => before.selector.selectTools(q, false, 'pu'),
      q => after.selector.selectTools(q, false, 'pu'), after.runtime.TOOL_RETRIEVAL_DOMAINS);
  } finally { globalThis.fetch = originalFetch; }
  verifyFrozenFiles(root, frozen.files);
  if (digest(readFileSync(heldoutPath)) !== frozen.heldoutExpectedDigest) throw new Error('heldout changed during evaluation');
  const report = { format: 'nuni-retrieval-independent-report-v1', evaluatedAt: new Date().toISOString(),
    scope: 'synthetic Web tool-schema availability; not arguments, model answers, authorization or end-to-end task success',
    baseline: frozen.baseline, frozenCandidateDigest: digest(readFileSync(frozenPath)), modelId: model.modelId,
    modelDigest: frozen.modelDigest, heldoutDigest: frozen.heldoutExpectedDigest,
    datasetVerification: { trainRows: partitions.train.length, validationRows: partitions.validation.length,
      normalizedDuplicates: 0, duplicateIds: 0, familyCollisions: 0, heldoutFamilies: plan.dataset.scenario_families },
    ...summarize(results, plan.acceptance_criteria), requiredTools: REQUIRED, allowedDomainTools: after.runtime.TOOL_RETRIEVAL_DOMAINS,
    sourceVerification: { baselineExactCommit: true, baselineInputs: before.sourceInputs, candidateInputs: after.sourceInputs,
      runtime: 'Node stripTypeScriptTypes transform; original function bodies and real imports; no stubs', nodeVersion: process.version },
    languageModelCalled: false, liveDataUsed: false, productionActivated: false, results };
  write(output, report);
  return report;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { values } = parseArgs({ options: { mode: { type: 'string' }, baseline: { type: 'string' },
    model: { type: 'string' }, frozen: { type: 'string' }, output: { type: 'string' } } });
  let result;
  if (values.mode === 'freeze' && values.baseline && values.model && values.output)
    result = await freeze({ baseline: values.baseline, modelPath: path.resolve(values.model), output: path.resolve(values.output) });
  else if (values.mode === 'evaluate' && values.frozen && values.output)
    result = await evaluate({ frozenPath: path.resolve(values.frozen), output: path.resolve(values.output) });
  else throw new Error('use --mode freeze --baseline SHA --model FILE --output FILE, or --mode evaluate --frozen FILE --output FILE');
  const { results: _results, sourceVerification: _sourceVerification, files: _files,
    baselineInputs: _baseline, candidateInputs: _candidate, ...summary } = result;
  console.log(JSON.stringify(summary, null, 2));
}
