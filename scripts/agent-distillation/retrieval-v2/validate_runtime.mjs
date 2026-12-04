/** Validation-only comparison of the actual Web selector. Never opens heldout. */
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { digest, loadSelection, MODEL, RUNTIME, SELECTOR } from './runtime.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const baselineRef = '59b1bc2ca3759f688dc82a66e6de08022db86e2b';
const validationPath = path.join(here, 'data/validation.jsonl');
const candidatePath = path.join(here, 'candidate-model.json');
const { values } = parseArgs({ options: { refinement: { type: 'boolean', default: false } } });
const refinementMode = values.refinement;
const validationBytes = readFileSync(validationPath);
const rows = validationBytes.toString('utf8').trim().split('\n').map(line => JSON.parse(line));
if (rows.some(row => row.split !== 'validation')) throw Error('Validation split required');

const before = await loadSelection({ root, ref: baselineRef });
const after = await loadSelection(refinementMode ? { root } :
  { root, ref: baselineRef, candidateModel: candidatePath });
const permittedChanges = new Set(refinementMode ? [RUNTIME, SELECTOR] : [MODEL]);
const sourceMismatches = before.sourceInputs.filter(input => !permittedChanges.has(input.path) &&
  !after.sourceInputs.some(candidate => candidate.path === input.path && candidate.digest === input.digest));
if (sourceMismatches.length) throw Error('Runtime source drift: ' + sourceMismatches.map(item => item.path).join(', '));
if (refinementMode && !after.sourceInputs.some(input =>
  input.path === 'apps/web/src/lib/nuni/assistantV2/toolRetrievalRefinementModel.json' &&
  input.digest === digest(readFileSync(candidatePath)))) throw Error('Runtime refinement differs from the trained candidate');

const required = {
  coursework: ['get_due_work', 'get_course_work', 'get_day_overview'],
  food_menu: ['get_food_menu'],
  food_orders: ['list_food_orders', 'get_food_order'],
  timetable: ['get_schedule', 'get_day_overview'],
  calendar: ['get_calendar'],
  availability: ['find_free_time'],
  campus_map: ['get_campus_map'],
  transit: ['get_transit'],
};
const details = rows.map(row => {
  const baseline = before.selector.selectTools(row.text, false, 'pu');
  const candidate = after.selector.selectTools(row.text, false, 'pu');
  const covers = names => row.labels.every(label => required[label].some(name => names.includes(name)));
  const allowed = new Set(row.labels.flatMap(label => after.runtime.TOOL_RETRIEVAL_DOMAINS[label]));
  const added = candidate.filter(name => !baseline.includes(name));
  return {
    id: row.id, family: row.family, text: row.text, labels: row.labels,
    baseline, candidate, added, removed: baseline.filter(name => !candidate.includes(name)),
    unexpectedAdded: added.filter(name => !allowed.has(name)),
    baselineCovered: covers(baseline), candidateCovered: covers(candidate),
  };
});
const positive = details.filter(row => row.labels.length);
const negative = details.filter(row => !row.labels.length);
const report = {
  format: refinementMode ? 'nuni-retrieval-round2-validation-refinement-v1' : 'nuni-retrieval-round2-validation-runtime-v1',
  comparison: refinementMode ? 'Baseline versus current additive refinement runtime' : 'Fixed baseline runtime with candidate weights only',
  scope: 'Development validation only; actual selectTools, no tool execution or LLM calls; not independent acceptance.',
  baselineRef, validationSha256: digest(validationBytes), candidateModelSha256: digest(readFileSync(candidatePath)),
  sourceInputs: { baseline: before.sourceInputs, candidate: after.sourceInputs },
  summary: {
    rows: details.length, positiveRows: positive.length, negativeRows: negative.length,
    baselineFullCoverage: positive.filter(row => row.baselineCovered).length,
    candidateFullCoverage: positive.filter(row => row.candidateCovered).length,
    improvedCoverage: positive.filter(row => !row.baselineCovered && row.candidateCovered).length,
    regressedCoverage: positive.filter(row => row.baselineCovered && !row.candidateCovered).length,
    negativeRowsWithNewTools: negative.filter(row => row.added.length).length,
    positiveRowsWithUnexpectedAdded: positive.filter(row => row.unexpectedAdded.length).length,
    removedTools: details.reduce((sum, row) => sum + row.removed.length, 0),
  },
  perLabel: Object.fromEntries(Object.keys(required).map(label => {
    const labelled = positive.filter(row => row.labels.includes(label));
    const covered = (row, which) => required[label].some(name => row[which].includes(name));
    return [label, { positiveRows: labelled.length,
      baselineCovered: labelled.filter(row => covered(row, 'baseline')).length,
      candidateCovered: labelled.filter(row => covered(row, 'candidate')).length }];
  })),
  cases: details,
};
const output = refinementMode ? 'validation-refinement.json' : 'validation-runtime.json';
writeFileSync(path.join(here, 'reports', output), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ summary: report.summary, perLabel: report.perLabel,
  regressions: positive.filter(row => row.baselineCovered && !row.candidateCovered),
  newNegativeTools: negative.filter(row => row.added.length),
  unexpectedAdded: positive.filter(row => row.unexpectedAdded.length) }, null, 2));
