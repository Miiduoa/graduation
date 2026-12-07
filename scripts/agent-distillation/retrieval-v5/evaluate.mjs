/** retrieval-v5 offline evaluation of the real Web tool selection.
 *
 *   node evaluate.mjs rules   --data FILE [--data FILE] --output FILE
 *   node evaluate.mjs parity  --data FILE [--data FILE] --python-scores FILE --output FILE
 *   node evaluate.mjs compare --baseline SHA --data FILE --output FILE [--rows FILE] [--no-runner] [--near FILE ...]
 *                             [--read-heldout]
 *   node evaluate.mjs invariants --baseline SHA --data FILE [--data FILE] --output FILE
 *   node evaluate.mjs drift   --accepted SHA --data FILE [--data FILE] --output FILE
 *   node evaluate.mjs fresh   [--ref COMMIT] --report FILE [--report FILE]
 *
 * `compare` runs selectTools() and the assistant runner of the baseline commit and
 * of the working tree on the same rows. It scores tool availability only: no
 * language model, tool arguments, live data or task completion. The report holds
 * the gates and summaries; `--rows` also writes one line per row (ids, no text).
 * `--near` names training files: the counts are repeated without the rows whose
 * text nearly repeats a training row, as a sensitivity without a gate.
 * No command takes the held-out set, by its path, through a link or as a copy under another name, and
 * `fresh` refuses a report that names it in one of those ways as a source; `--read-heldout` lets this one
 * comparison read it as --data, which was done once (reports/heldout.json).
 * No name is given twice as --data, or twice as --near: a report records each of the two groups on its own,
 * with one digest under a name. A name may be in both groups.
 * `invariants` checks the G4 invariants alone, for the training and validation rows.
 * `parity` compares the runtime with the Python reference: logits on the question the
 * router is given, the list selectTools() returns, and how each code point is read.
 * `drift` is for a rule layer that changed after the acceptance: it lists how selectTools() of the
 * accepted commit differs from the working tree on training and validation rows, and refuses the
 * held-out set.
 * Every report records the digest of each repository source its candidate was bundled
 * from. `fresh` reads those back and fails when a file of the working tree has another
 * digest, so reports are not committed for sources they were not measured on. With `--ref`
 * (a commit, a tag or a branch) it compares with the files of that commit instead: the sources
 * a report was measured on.
 */
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import {
  esbuildVersion, loadRouter, loadSystem, root, routerModelPath, routerPath, sha256,
} from './harness.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const SCHOOL = 'pu';
const MAX_TOOLS = 8;
// The plan names dedicated, order, study-plan and schedule routes. These two are the candidate's own.
const NOT_JUDGED_BY_G4 = 'requests for notifications keep the rule-layer list, and the map reader is skipped ' +
  'for some route requests, by guards of selectTools() itself; its unit tests pin both, this gate reads them ' +
  'from the candidate';

// Texts this long that contain one another once reduced to letters and digits count as near repeats.
const NEAR_LENGTH = 8;

const round = (value, digits = 4) => Number(value.toFixed(digits));
const rate = (count, total) => (total ? round(count / total) : null);
const mean = (values) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : 0);

export function gold(row) {
  if (Array.isArray(row.required)) return { required: row.required, optional: row.optional || [] };
  const soft = row.soft || {};
  const cut = 2 / 3 - 1e-3;
  return {
    required: Object.keys(soft).filter((source) => soft[source] >= cut),
    optional: Object.keys(soft).filter((source) => soft[source] > 0 && soft[source] < cut),
  };
}

/** Letters and digits only, as build_dataset.py compares texts. */
export function normalized(text) {
  return [...text.normalize('NFKC').toLowerCase()].filter((character) => /[\p{L}\p{N}]/u.test(character)).join('');
}

function labelTable(domains) {
  const labelOfTool = new Map();
  for (const [label, tools] of Object.entries(domains)) {
    for (const tool of tools) {
      if (labelOfTool.has(tool)) throw new Error('a router tool belongs to two labels: ' + tool);
      labelOfTool.set(tool, label);
    }
  }
  return labelOfTool;
}

/** G4: what has to hold on a row whatever the student scores.
 *
 * `onRowTextOnly` is reported beside the gate: the student added a tool, and the route predicates
 * call the row text a plan although the question the rule layer reads no longer states one. */
function invariantViolations(text, selection, marker, labelOfTool, baselineModule) {
  const found = [];
  const addedTools = selection.after.slice(selection.afterRules.length);
  if (JSON.stringify(selection.beforeRules) !== JSON.stringify(selection.afterRules))
    found.push('rule layer differs from the baseline rule layer');
  if (JSON.stringify(selection.after.slice(0, selection.afterRules.length)) !== JSON.stringify(selection.afterRules))
    found.push('candidate does not start with its rule-layer selection');
  if (selection.after.length > MAX_TOOLS || new Set(selection.after).size !== selection.after.length)
    found.push('more than eight tools or a repeated tool');
  if (addedTools.some((tool) => !labelOfTool.has(tool)))
    found.push('the student added a tool outside its label table');
  // Judged with the baseline commit's own predicates, so it cannot move together with the gate under
  // test, and on the question its rule layer reads: selectTools() removes declined planning once
  // before any rule sees the text, and that rewrite is not idempotent.
  const routed = baselineModule.withoutDeclinedPlanning(text);
  const planned = (question) => baselineModule.studyPlanSelect(question) || baselineModule.scheduleIntent(question) ||
    baselineModule.personalSlotSelect(question);
  const protectedRoute = !selection.beforeRules.includes('get_today_context') || planned(routed);
  if ((protectedRoute || !marker.eligible) && addedTools.length)
    found.push('the student added a tool on a dedicated, order, study-plan or schedule route');
  if (marker.eligible && marker.question !== routed)
    found.push('the router is given another question than the baseline rule layer reads');
  if (addedTools.some((tool) => marker.skip.includes(labelOfTool.get(tool))))
    found.push('the student added a label the rule layer already routed');
  return { found, onRowTextOnly: addedTools.length > 0 && marker.eligible && !protectedRoute && planned(text) };
}

/** Every violated row of each invariant, so a run against another baseline can be read in full. */
function byInvariant(violations) {
  const found = {};
  for (const { id, invariant } of violations) (found[invariant] ??= []).push(id);
  return Object.fromEntries(Object.entries(found).map(([invariant, ids]) => [invariant, { rows: ids.length, ids }]));
}

/** Small seeded generator so the bootstrap interval is reproducible. */
export function mulberry32(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/** Paired difference of two served rates, resampling whole clusters. */
export function clusterBootstrap(rows, { resamples, seed }) {
  const clusters = new Map();
  for (const row of rows) {
    const entry = clusters.get(row.cluster) || { n: 0, before: 0, after: 0 };
    entry.n++;
    entry.before += row.before ? 1 : 0;
    entry.after += row.after ? 1 : 0;
    clusters.set(row.cluster, entry);
  }
  const list = [...clusters.values()];
  const random = mulberry32(seed);
  const differences = [];
  for (let sample = 0; sample < resamples; sample++) {
    let n = 0, before = 0, after = 0;
    for (let draw = 0; draw < list.length; draw++) {
      const cluster = list[Math.floor(random() * list.length)];
      n += cluster.n; before += cluster.before; after += cluster.after;
    }
    if (n) differences.push((after - before) / n);
  }
  if (!differences.length) return { clusters: list.length, resamples, seed, lower95: null, upper95: null };
  differences.sort((left, right) => left - right);
  const at = (quantile) => differences[Math.min(differences.length - 1, Math.floor(quantile * differences.length))];
  return { clusters: list.length, resamples, seed, lower95: round(at(0.025)), upper95: round(at(0.975)) };
}

async function withTemporary(callback) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'nuni-retrieval-v5-'));
  try { return await callback(directory); }
  finally { await rm(directory, { recursive: true, force: true }); }
}

const HELDOUT_REFUSAL = 'this is the held-out set: it was evaluated once (reports/heldout.json) and is not read again; ' +
  'see README, 驗收之後';

const repositoryName = (file) => path.relative(root, path.resolve(file)).split(path.sep).join('/');
const readPlan = async () => JSON.parse(await readFile(path.join(here, 'acceptance-plan.json'), 'utf8'));

/** Is this the held-out set: the path the plan names, or its bytes under another name. */
export const isHeldout = (plan, name, digest = null) =>
  name === plan.heldout.path || (digest !== null && digest === plan.heldout.sha256);

/** One file under two paths: through a symbolic link, or under a second name (a hard link). Where
 * nothing is, or a part of the path is not a folder, there is no file to be the same; a path that cannot
 * be looked at for another reason ends the command. */
function sameFile(left, right) {
  try {
    const [first, second] = [left, right].map((file) => statSync(file, { bigint: true }));
    return first.ino !== 0n && first.dev === second.dev && first.ino === second.ino;
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
    throw error;
  }
}

/** Does a path argument lead to the held-out file: by its name in the repository, or as the same file
 * reached another way. The commands open path.resolve() of an argument, which drops a trailing slash and
 * folds `folder/..` without following a link, so that path can be another file than the one the system
 * finds under the argument as given: both are looked at. Nothing is read for this, so it also holds for a
 * path that is to be written. */
export const leadsToHeldout = (plan, file) => {
  const opened = path.resolve(file), heldout = path.join(root, plan.heldout.path);
  return isHeldout(plan, repositoryName(opened)) || sameFile(opened, heldout) || sameFile(file, heldout);
};

/** Refuses path arguments that lead to the held-out file, before any of them is opened or written. */
export async function refuseHeldoutPaths(files) {
  const plan = await readPlan();
  if (files.some((file) => leadsToHeldout(plan, file))) throw new Error(HELDOUT_REFUSAL);
}

/** Every input file is read here, once for each time it is named: its digest, and the text of the bytes the
 * digest was taken of, so what is parsed is what was checked. A file with the bytes of the held-out set is
 * refused before any of it is parsed, whatever it is called; only the one comparison that may read the set
 * asks for it. */
async function readInput(plan, file, { heldout = 'refuse' } = {}) {
  const bytes = await readFile(file);
  const digest = sha256(bytes), isTheHeldoutSet = isHeldout(plan, repositoryName(file), digest);
  if (isTheHeldoutSet && heldout !== 'read') throw new Error(HELDOUT_REFUSAL);
  return { digest, isTheHeldoutSet, text: bytes.toString('utf8') };
}

/** Rows of the text of a .jsonl file: one JSON value per line, blank lines skipped. */
const jsonl = (text) => text.split('\n').filter((line) => line.trim()).map((line) => JSON.parse(line));

/** Rows of the given files. The held-out set was read once, by the comparison that reports/heldout.json
 * records; a later read is a new look at the same rows. No command takes a path argument that leads to it
 * (that is checked at the end of this file, before a command starts), and `compare` takes it as --data
 * only when asked with --read-heldout. Here each file is checked by its digest before a row of it is
 * parsed, which stops a copy under another name. */
async function readRows(files, { heldout = 'refuse' } = {}) {
  const plan = await readPlan();
  const named = files.map((file) => [path.resolve(file), repositoryName(file)]);
  // A report records one digest under each name of a group, so no name is taken twice in a group: a pipe is
  // empty the second time, and the digest of nothing would be recorded for the rows that were parsed. No file of
  // the group is opened before this. (`compare` reads its --data and its --near files as two groups, each with a
  // record of its own, so a name may be in both.)
  if (new Set(named.map(([, name]) => name)).size !== named.length) throw new Error('a data file is given twice');
  const rows = [], fingerprints = {};
  let heldoutUsed = false;
  for (const [absolute, name] of named) {
    const input = await readInput(plan, absolute, { heldout });
    fingerprints[name] = input.digest;
    if (input.isTheHeldoutSet) heldoutUsed = true;
    rows.push(...jsonl(input.text));
  }
  const ids = new Set(rows.map((row) => row.id));
  if (ids.size !== rows.length) throw new Error('duplicate row ids');
  return { rows, fingerprints, heldoutUsed };
}

function splitSentinel(selection) {
  const tagged = (tag) => selection.filter((name) => name.startsWith(tag)).map((name) => name.slice(tag.length));
  return {
    rule: selection.filter((name) => !name.startsWith('__')),
    eligible: selection.includes('__eligible__'),
    // What selectTools() hands the router: the message once it has removed declined planning.
    question: tagged('__question__:')[0] ?? null,
    skip: tagged('__skip__:'),
    suggested: tagged('__suggested__:'),
  };
}

/** Rule-layer selection, router eligibility, skipped labels, the earlier retriever's suggestions and,
 * where it is not the row text, the question the router is given, for each row. */
async function rules({ data, output }) {
  const { rows, fingerprints } = await readRows(data);
  await withTemporary(async (directory) => {
    const sentinel = await loadSystem({ student: 'sentinel', outfile: path.join(directory, 'sentinel.mjs') });
    const out = {};
    let rewritten = 0;
    for (const row of rows) {
      const { rule, eligible, question, skip, suggested } = splitSentinel(sentinel.module.selectTools(row.text, false, SCHOOL));
      out[row.id] = [rule.join(','), eligible ? 1 : 0, skip.join(','), suggested.join(',')];
      if (eligible && question !== row.text) {
        out[row.id].push(question);
        rewritten++;
      }
    }
    await mkdir(path.dirname(output), { recursive: true });
    await writeFile(output, JSON.stringify({
      format: 'nuni-retrieval-v5-rule-layer-v3',
      description: 'per row: rule-layer tools, whether the router is consulted, labels it must skip, ' +
        'readers the earlier retriever suggested and, only where it is not the row text, the question the router is given',
      call: "selectTools(text, false, 'pu') with the router replaced by a marker",
      data: fingerprints, ruleLayerInputs: sha256(JSON.stringify(sentinel.inputs)),
      ruleLayerSources: sentinel.inputs, rows: out,
    }) + '\n');
    const eligible = Object.values(out).filter((entry) => entry[1]).length;
    console.log(JSON.stringify({ rows: rows.length, eligible, rowsWhereTheRouterGetsAnotherText: rewritten, output }));
  });
}

/** Digest of how the runtime reads each code point of the model's repertoire on its own:
 * the twin of reading_fingerprint() in router_features.py. */
export function readingFingerprint(router, unassigned) {
  const outside = new Uint8Array(0x110000);
  for (const part of unassigned.split(',')) {
    const [first, last = first] = part.split('-').map((value) => parseInt(value, 16));
    outside.fill(1, first, last + 1);
  }
  const codes = (text) => [...text].map((character) => character.codePointAt(0).toString(16)).join('.');
  const hash = createHash('sha256');
  for (let code = 0; code <= 0x10ffff; code++) {
    if ((code >= 0xd800 && code <= 0xdfff) || outside[code]) continue;
    const character = String.fromCodePoint(code);
    const view = router.requestView(character);
    const found = view ? [...router.toolRouterFeatures(view)].map(codes).sort() : [];
    if (view === character && !found.length) continue;
    hash.update(code.toString(16) + ' ' + (view === null ? '-' : codes(view)) + ' ' + found.join('|') + '\n');
  }
  return 'sha256:' + hash.digest('hex');
}

/** The TypeScript runtime against the Python reference on the same rows. */
async function parity({ data, pythonScores, output }) {
  const { rows, fingerprints } = await readRows(data);
  const scores = await readInput(await readPlan(), pythonScores);
  const python = new Map(jsonl(scores.text).map((entry) => [entry.id, entry]));
  await withTemporary(async (directory) => {
    const router = await loadRouter({ outfile: path.join(directory, 'router.mjs') });
    const real = await loadSystem({ student: 'real', outfile: path.join(directory, 'real.mjs') });
    let maximum = 0, compared = 0, abstained = 0, selections = 0, rewritten = 0;
    const mismatches = [];
    for (const row of rows) {
      const expected = python.get(row.id);
      if (!expected) throw new Error('no Python scores for ' + row.id);
      // The reference scored the question the router is given, which the rule-layer snapshot records.
      const question = expected.question ?? row.text;
      if (question !== row.text) rewritten++;
      const scores = router.module.scoreToolRouterLabels(question);
      const logits = Object.fromEntries(scores.map((score) => [score.label, score.logit]));
      const need = router.module.scoreToolRouterNeed(question);
      if (need !== null) logits['(need)'] = need;
      if (expected.need !== null && expected.need !== undefined) expected.logits['(need)'] = expected.need;
      const labels = router.module.routeToolLabels(question);
      if (!scores.length) abstained++;
      const names = new Set([...Object.keys(logits), ...Object.keys(expected.logits)]);
      let difference = 0;
      for (const name of names) {
        if (!(name in logits) || !(name in expected.logits)) { difference = Infinity; break; }
        difference = Math.max(difference, Math.abs(logits[name] - expected.logits[name]));
        compared++;
      }
      if (difference > maximum) maximum = difference;
      // Where the reference also recorded a final selection, selectTools() itself must return that list.
      let selection = expected.final;
      if (Array.isArray(expected.final)) {
        selections++;
        selection = real.module.selectTools(row.text, false, SCHOOL);
      }
      if (difference > 1e-6 || JSON.stringify(labels) !== JSON.stringify(expected.labels) ||
          JSON.stringify(selection) !== JSON.stringify(expected.final))
        mismatches.push({ id: row.id, difference, typescript: labels, python: expected.labels,
          typescriptSelection: selection, pythonSelection: expected.final });
    }
    const modelBytes = await readFile(path.join(root, routerModelPath));
    const stated = JSON.parse(modelBytes).repertoire;
    const fingerprint = readingFingerprint(router.module, stated.unassigned);
    const report = {
      format: 'nuni-retrieval-v5-parity-v2', data: fingerprints, rows: rows.length,
      modelSha256: sha256(modelBytes), runtimeSha256: sha256(await readFile(path.join(root, routerPath))),
      candidateSources: real.inputs,
      comparedLogits: compared, comparedSelections: selections, rowsWhereTheStudentAbstains: abstained,
      rowsWhereTheRouterGetsAnotherText: rewritten,
      selections: "the reference's list from the rule-layer snapshot against selectTools(text, false, 'pu') itself",
      unicodeVersion: process.versions.unicode, nodeVersion: process.version,
      repertoire: {
        referenceUnicodeVersion: stated.unicodeVersion, runtimeUnicodeVersion: process.versions.unicode,
        note: 'a code point the reference tables leave unassigned is read as U+FFFD on both sides; ' +
          'the fingerprints digest the request view and features of every other code point on its own',
        referenceFingerprint: stated.fingerprint, runtimeFingerprint: fingerprint,
        everyOtherCodePointIsReadAlike: fingerprint === stated.fingerprint,
      },
      maximumAbsoluteLogitDifference: maximum, tolerance: 1e-6,
      rowsWithDifferentLogitsOrLabels: mismatches.length, examples: mismatches.slice(0, 20),
      pass: mismatches.length === 0 && fingerprint === stated.fingerprint,
    };
    await mkdir(path.dirname(output), { recursive: true });
    await writeFile(output, JSON.stringify(report, null, 2) + '\n');
    console.log(JSON.stringify({ rows: rows.length, compared, selections, abstained, rewritten, maximum,
      mismatches: mismatches.length, readAlike: report.repertoire.everyOtherCodePointIsReadAlike }));
    if (!report.pass) process.exitCode = 1;
  });
}

async function compare({ baseline, data, output, rows: rowsOutput, runner, near = [], readHeldout = false }) {
  const plan = await readPlan();
  const coverage = plan.harness.coverage;
  const routed = new Set(Object.keys(coverage));
  const { rows, fingerprints, heldoutUsed } = await readRows(data, { heldout: readHeldout ? 'read' : 'refuse' });
  // Read before anything is built: a copy of the held-out set among the training files is refused at once.
  const training = near.length ? await readRows(near) : null;
  const report = await withTemporary(async (directory) => {
    const file = (name) => path.join(directory, name + '.mjs');
    const before = await loadSystem({ ref: baseline, student: 'real', outfile: file('before') });
    const beforeRules = await loadSystem({ ref: baseline, student: 'identity', outfile: file('before-rules') });
    const after = await loadSystem({ student: 'real', outfile: file('after') });
    const afterRules = await loadSystem({ student: 'identity', outfile: file('after-rules') });
    const sentinel = await loadSystem({ student: 'sentinel', outfile: file('sentinel') });
    const router = await loadRouter({ outfile: file('router') });
    const labelOfTool = labelTable(router.module.TOOL_ROUTER_DOMAINS);
    const violations = [];
    const plannedAsWritten = [];
    const results = [];
    for (const row of rows) {
      const { required, optional } = gold(row);
      const need = required.filter((source) => routed.has(source));
      const selection = {
        before: before.module.selectTools(row.text, false, SCHOOL),
        beforeRules: beforeRules.module.selectTools(row.text, false, SCHOOL),
        after: after.module.selectTools(row.text, false, SCHOOL),
        afterRules: afterRules.module.selectTools(row.text, false, SCHOOL),
      };
      const marker = splitSentinel(sentinel.module.selectTools(row.text, false, SCHOOL));
      const addedTools = selection.after.slice(selection.afterRules.length);
      const invariant = invariantViolations(row.text, selection, marker, labelOfTool, before.module);
      for (const violated of invariant.found) violations.push({ id: row.id, invariant: violated });
      if (invariant.onRowTextOnly) plannedAsWritten.push(row.id);
      const addedLabels = [...new Set(addedTools.map((tool) => labelOfTool.get(tool)))];
      const servedBy = (offered) => need.filter((source) => coverage[source].some((tool) => offered.has(tool)));
      const supported = new Set([...required, ...optional]);
      // The labels of the question the router is given: selectTools() first removes declined planning.
      const predicted = router.module.routeToolLabels(marker.question ?? row.text);
      const union = [...new Set([...selection.after, ...selection.before])].slice(0, MAX_TOOLS);
      const result = {
        id: row.id, subset: row.subset || row.split || '', family: row.family || '',
        cluster: row.subset === 'personas' ? row.scenario + '/' + row.persona : row.id,
        required, optional, need, action: row.action || 'none',
        needBearing: need.length > 0, pureNegative: !required.length && !optional.length,
        eligible: marker.eligible, routerGetsAnotherText: marker.eligible && marker.question !== row.text,
        studentLabels: predicted, addedLabels,
        suggested: marker.suggested, suggestedDropped: marker.suggested.filter((tool) => !selection.after.includes(tool)),
        addedSupported: addedLabels.filter((label) => supported.has(label)),
        addedRequired: addedLabels.filter((label) => required.includes(label)),
        selection: {
          before: selection.before, after: selection.after, rules: selection.afterRules,
          servedBefore: servedBy(new Set(selection.before)).length === need.length,
          servedAfter: servedBy(new Set(selection.after)).length === need.length,
          servedRules: servedBy(new Set(selection.afterRules)).length === need.length,
          servedUnion: servedBy(new Set(union)).length === need.length,
          unionTools: union.length,
        },
      };
      if (runner) {
        const probes = { before: await before.module.probe(row.text), after: await after.module.probe(row.text) };
        // A deterministic step counts whatever the fixture returned: this measures routing.
        const offered = (probe) => new Set([...probe.advertised, ...probe.steps.map((step) => step[0])]);
        result.runner = Object.fromEntries(Object.entries(probes).map(([name, probe]) => {
          const served = servedBy(offered(probe));
          return [name, {
            ok: probe.ok, error: probe.error, modelCalls: probe.modelCalls, firstCallTools: probe.advertised,
            promptBytes: probe.promptBytes, deterministic: probe.steps.map((step) => step[0] + ':' + step[1]),
            stopReason: probe.stopReason, cards: probe.cards, served, fullyServed: served.length === need.length,
          }];
        }));
      }
      results.push(result);
    }

    const level = runner ? 'runner' : 'selection';
    const servedBefore = (row) => (runner ? row.runner.before.fullyServed : row.selection.servedBefore);
    const servedAfter = (row) => (runner ? row.runner.after.fullyServed : row.selection.servedAfter);
    const needRows = results.filter((row) => row.needBearing);
    const negatives = results.filter((row) => row.pureNegative);
    const count = (list, test) => list.filter(test).length;
    const beforeServed = count(needRows, servedBefore), afterServed = count(needRows, servedAfter);
    const difference = needRows.length ? (afterServed - beforeServed) / needRows.length : 0;
    const bootstrap = clusterBootstrap(needRows.map((row) => ({ cluster: row.cluster, before: servedBefore(row),
      after: servedAfter(row) })), plan.gates.G1_fullyServed.bootstrap);
    const regressions = needRows.filter((row) => servedBefore(row) && !servedAfter(row));
    const negativesWithAdditions = count(negatives, (row) => row.addedLabels.length > 0);
    const firstCall = (name) => mean(results.map((row) => (runner ? row.runner[name].firstCallTools.length : row.selection[name].length)));
    const added = results.flatMap((row) => row.addedLabels.map((label) => ({ label, supported: row.addedSupported.includes(label),
      required: row.addedRequired.includes(label) })));
    const toolGrowth = firstCall('after') - firstCall('before');
    const gates = {
      G1_fullyServed: {
        level, needBearingRows: needRows.length, baseline: rate(beforeServed, needRows.length),
        candidate: rate(afterServed, needRows.length), difference: round(difference), bootstrap,
        pass: needRows.length > 0 && difference >= 0.15 && bootstrap.lower95 > 0,
      },
      G2_regressions: {
        rows: regressions.length, share: rate(regressions.length, needRows.length), ids: regressions.map((row) => row.id),
        pass: regressions.length <= 0.01 * needRows.length,
      },
      G3_negatives: {
        pureNegativeRows: negatives.length, withStudentAdditions: negativesWithAdditions,
        share: rate(negativesWithAdditions, negatives.length),
        meanFirstCallTools: { baseline: round(firstCall('before')), candidate: round(firstCall('after')), growth: round(toolGrowth) },
        pass: negativesWithAdditions <= 0.05 * negatives.length && toolGrowth <= 1.0,
      },
      G3b_additionPrecision: {
        addedLabels: added.length, requiredOrOptional: count(added, (item) => item.supported),
        required: count(added, (item) => item.required), precision: rate(count(added, (item) => item.supported), added.length),
        pass: added.length > 0 && count(added, (item) => item.supported) >= 0.8 * added.length,
      },
      G4_invariants: {
        violations: violations.length, byInvariant: byInvariant(violations), examples: violations.slice(0, 20),
        pass: violations.length === 0,
        route: 'judged on the question the baseline rule layer reads, after it has removed declined planning once',
        studentAddedWhereOnlyTheRowTextReadsAsAPlan: { rows: plannedAsWritten.length, ids: plannedAsWritten },
        notJudged: NOT_JUDGED_BY_G4,
      },
    };

    // Reported without a gate: the generic context tool already returns today's classes and the next
    // few events and deadlines, so count it as serving those three sources and see how much of G1 remains.
    const generous = { ...coverage };
    for (const source of ['coursework', 'timetable', 'calendar']) generous[source] = [...coverage[source], 'get_today_context'];
    const servedGenerously = (row, name) => {
      const offered = runner
        ? new Set([...row.runner[name].firstCallTools, ...row.runner[name].deterministic.map((step) => step.split(':')[0])])
        : new Set(row.selection[name]);
      return row.need.every((source) => generous[source].some((tool) => offered.has(tool)));
    };
    const generousBefore = count(needRows, (row) => servedGenerously(row, 'before'));
    const generousAfter = count(needRows, (row) => servedGenerously(row, 'after'));
    const sensitivity = {
      todayContextAlsoCountsForCourseworkTimetableAndCalendar: {
        level, baseline: rate(generousBefore, needRows.length), candidate: rate(generousAfter, needRows.length),
        difference: needRows.length ? round((generousAfter - generousBefore) / needRows.length) : null,
      },
    };
    // Reported without a gate: the gate counts again without the rows whose text nearly repeats a training row.
    if (training) {
      const trained = training.rows.map((row) => normalized(row.text)).filter((own) => own.length >= NEAR_LENGTH);
      const nearIds = new Set(rows.filter((row) => {
        const own = normalized(row.text);
        return own.length >= NEAR_LENGTH && trained.some((other) => other.includes(own) || own.includes(other));
      }).map((row) => row.id));
      const apart = (list) => list.filter((row) => !nearIds.has(row.id));
      const keptNeed = apart(needRows), keptNegatives = apart(negatives);
      const servedThen = count(keptNeed, servedBefore), servedNow = count(keptNeed, servedAfter);
      sensitivity.withoutRowsNearATrainingText = {
        definition: 'letters and digits only; a row is near when its text and a training text contain one another and ' +
          'both have at least ' + NEAR_LENGTH + ' characters',
        trainingFiles: training.fingerprints, nearRows: nearIds.size, nearRowIds: [...nearIds],
        level, needBearingRows: keptNeed.length, baseline: rate(servedThen, keptNeed.length),
        candidate: rate(servedNow, keptNeed.length),
        difference: keptNeed.length ? round((servedNow - servedThen) / keptNeed.length) : null,
        regressions: count(keptNeed, (row) => servedBefore(row) && !servedAfter(row)),
        pureNegativeRows: keptNegatives.length,
        pureNegativesWithStudentAdditions: count(keptNegatives, (row) => row.addedLabels.length > 0),
      };
    }
    // What the router did with the readers the earlier retriever suggested.
    const withSuggestions = results.filter((row) => row.suggested.length);
    const droppedRows = results.filter((row) => row.suggestedDropped.length);
    const reviewOfSuggestions = {
      rowsWithSuggestions: withSuggestions.length,
      suggestedTools: withSuggestions.reduce((sum, row) => sum + row.suggested.length, 0),
      droppedTools: droppedRows.reduce((sum, row) => sum + row.suggestedDropped.length, 0),
      rowsWithDroppedTools: droppedRows.length,
      droppedOnPureNegativeRows: count(droppedRows, (row) => row.pureNegative),
      droppedToolsWhoseSourceWasRequired: droppedRows.reduce((sum, row) =>
        sum + row.suggestedDropped.filter((tool) => row.required.includes(labelOfTool.get(tool))).length, 0),
      pureNegativeRowsWithSuggestions: count(withSuggestions, (row) => row.pureNegative),
    };

    const bySource = Object.fromEntries([...routed].map((source) => {
      const requiring = results.filter((row) => row.need.includes(source));
      const covered = (row, name) => (runner ? row.runner[name].served.includes(source)
        : coverage[source].some((tool) => row.selection[name].includes(tool)));
      const addedHere = results.filter((row) => row.addedLabels.includes(source));
      const predicted = results.filter((row) => row.studentLabels.includes(source));
      return [source, {
        rowsRequiring: requiring.length, baselineServed: count(requiring, (row) => covered(row, 'before')),
        candidateServed: count(requiring, (row) => covered(row, 'after')),
        studentAdded: addedHere.length,
        studentAddedSupported: count(addedHere, (row) => row.addedSupported.includes(source)),
        studentPredicted: predicted.length,
        studentPredictedRequired: count(predicted, (row) => row.required.includes(source)),
        studentPredictedSupported: count(predicted, (row) => row.required.includes(source) || row.optional.includes(source)),
        studentRecallOnRequired: rate(count(requiring, (row) => row.studentLabels.includes(source)), requiring.length),
      }];
    }));
    const bySubset = {};
    for (const subset of [...new Set(results.map((row) => row.subset))]) {
      const group = needRows.filter((row) => row.subset === subset);
      bySubset[subset] = { rows: count(results, (row) => row.subset === subset), needBearingRows: group.length,
        baseline: rate(count(group, servedBefore), group.length), candidate: rate(count(group, servedAfter), group.length) };
    }
    const selectionLevel = {
      needBearingRows: needRows.length,
      ruleLayerOnly: rate(count(needRows, (row) => row.selection.servedRules), needRows.length),
      baseline: rate(count(needRows, (row) => row.selection.servedBefore), needRows.length),
      candidate: rate(count(needRows, (row) => row.selection.servedAfter), needRows.length),
      candidatePlusPreviousStudent: rate(count(needRows, (row) => row.selection.servedUnion), needRows.length),
      meanTools: {
        ruleLayerOnly: round(mean(results.map((row) => row.selection.rules.length))),
        baseline: round(mean(results.map((row) => row.selection.before.length))),
        candidate: round(mean(results.map((row) => row.selection.after.length))),
        candidatePlusPreviousStudent: round(mean(results.map((row) => row.selection.unionTools))),
      },
      rowsWherePreviousStudentAdded: count(results, (row) => row.selection.before.length > row.selection.rules.length),
      rowsWhereCandidateStudentAdded: count(results, (row) => row.addedLabels.length > 0),
      rowsWhereTheRouterAddedBeyondSuggestions: count(results, (row) =>
        row.selection.after.slice(row.selection.rules.length).some((tool) => !row.suggested.includes(tool))),
      eligibleRows: count(results, (row) => row.eligible),
      rowsWhereTheRouterGetsAnotherText: count(results, (row) => row.routerGetsAnotherText),
    };
    let runnerLevel;
    if (runner) {
      const quiet = results.filter((row) => row.action === 'none');
      const bytes = (name) => results.filter((row) => row.runner[name].modelCalls).map((row) => row.runner[name].promptBytes);
      const stats = (values) => ({ mean: Math.round(mean(values)), max: values.length ? Math.max(...values) : 0 });
      runnerLevel = {
        runsThatFailed: { baseline: count(results, (row) => !row.runner.before.ok), candidate: count(results, (row) => !row.runner.after.ok) },
        rowsAnsweredWithoutTheModel: { baseline: count(results, (row) => !row.runner.before.modelCalls),
          candidate: count(results, (row) => !row.runner.after.modelCalls) },
        firstCallPromptBytes: { baseline: stats(bytes('before')), candidate: stats(bytes('after')) },
        firstCallBudgetStops: {
          baseline: count(results, (row) => row.runner.before.modelCalls > 0 && !row.runner.before.firstCallTools.length && row.runner.before.stopReason === 'TOKEN_BUDGET'),
          candidate: count(results, (row) => row.runner.after.modelCalls > 0 && !row.runner.after.firstCallTools.length && row.runner.after.stopReason === 'TOKEN_BUDGET'),
        },
        cardsWhereTeachersSawNoActionRequest: {
          rowsWithoutActionRequest: quiet.length,
          baseline: count(quiet, (row) => row.runner.before.cards.length > 0),
          candidate: count(quiet, (row) => row.runner.after.cards.length > 0),
        },
      };
    }
    const modelBytes = await readFile(path.join(root, routerModelPath));
    return {
      format: 'nuni-retrieval-v5-comparison-v2',
      scope: 'synthetic tool availability with the real selectTools() and assistant runner; not model answers, tool arguments, tool execution or task completion',
      // The thresholds of the gates are the plan's, whatever rows they are computed on.
      role: heldoutUsed
        ? 'a comparison on the held-out set: the gates below are the ones the plan decides by'
        : 'a comparison on training or calibration rows: the gates below show the thresholds of the plan for reference and decide nothing',
      heldoutUsed, baselineRef: baseline, data: fingerprints, rows: results.length,
      modelId: JSON.parse(modelBytes).modelId, modelSha256: sha256(modelBytes),
      runtimeSha256: sha256(await readFile(path.join(root, routerPath))),
      acceptancePlanSha256: sha256(await readFile(path.join(here, 'acceptance-plan.json'))),
      sources: {
        baselineInputs: sha256(JSON.stringify(before.inputs)), candidateInputs: sha256(JSON.stringify(after.inputs)),
        candidateFiles: after.inputs,
        repositoryFiles: { baseline: Object.keys(before.inputs).length, candidate: Object.keys(after.inputs).length },
        changedOrNewCandidateFiles: Object.keys(after.inputs).filter((name) => after.inputs[name] !== before.inputs[name]).sort(),
        excludedNodeModuleInputs: { baseline: before.excludedNodeModuleInputs, candidate: after.excludedNodeModuleInputs },
        esbuildVersion, nodeVersion: process.version,
      },
      gates, allMeasuredGatesPass: Object.values(gates).every((gate) => gate.pass),
      selectionLevel, runnerLevel, sensitivity, reviewOfSuggestions, bySource, bySubset,
      languageModelCalled: false, liveUserDataUsed: false, results,
    };
  });
  const { results, ...summary } = report;
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(summary, null, 1) + '\n');
  if (rowsOutput) {
    await mkdir(path.dirname(rowsOutput), { recursive: true });
    await writeFile(rowsOutput, results.map((row) => JSON.stringify(row) + '\n').join(''));
  }
  const { sources: _sources, ...printed } = summary;
  console.log(JSON.stringify(printed, null, 1));
}

/** G4 on rows outside the acceptance comparison: the plan states it for training and validation rows too. */
async function invariants({ baseline, data, output }) {
  const { rows, fingerprints } = await readRows(data);
  const report = await withTemporary(async (directory) => {
    const file = (name) => path.join(directory, name + '.mjs');
    const before = await loadSystem({ ref: baseline, student: 'real', outfile: file('before') });
    const beforeRules = await loadSystem({ ref: baseline, student: 'identity', outfile: file('before-rules') });
    const after = await loadSystem({ student: 'real', outfile: file('after') });
    const afterRules = await loadSystem({ student: 'identity', outfile: file('after-rules') });
    const sentinel = await loadSystem({ student: 'sentinel', outfile: file('sentinel') });
    const router = await loadRouter({ outfile: file('router') });
    const labelOfTool = labelTable(router.module.TOOL_ROUTER_DOMAINS);
    const violations = [];
    const plannedAsWritten = [];
    let eligible = 0, added = 0;
    for (const row of rows) {
      const selection = {
        beforeRules: beforeRules.module.selectTools(row.text, false, SCHOOL),
        after: after.module.selectTools(row.text, false, SCHOOL),
        afterRules: afterRules.module.selectTools(row.text, false, SCHOOL),
      };
      const marker = splitSentinel(sentinel.module.selectTools(row.text, false, SCHOOL));
      if (marker.eligible) eligible++;
      if (selection.after.length > selection.afterRules.length) added++;
      const invariant = invariantViolations(row.text, selection, marker, labelOfTool, before.module);
      for (const violated of invariant.found) violations.push({ id: row.id, invariant: violated });
      if (invariant.onRowTextOnly) plannedAsWritten.push(row.id);
    }
    const modelBytes = await readFile(path.join(root, routerModelPath));
    return {
      format: 'nuni-retrieval-v5-invariants-v3',
      scope: 'the G4 invariants of the acceptance plan on training and validation rows, selection level',
      baselineRef: baseline, data: fingerprints, rows: rows.length, eligibleRows: eligible,
      rowsWhereTheCandidateStudentAdded: added,
      modelId: JSON.parse(modelBytes).modelId, modelSha256: sha256(modelBytes),
      runtimeSha256: sha256(await readFile(path.join(root, routerPath))),
      acceptancePlanSha256: sha256(await readFile(path.join(here, 'acceptance-plan.json'))),
      violations: violations.length, violationsByInvariant: byInvariant(violations),
      examples: violations.slice(0, 20), pass: violations.length === 0,
      route: 'judged on the question the baseline rule layer reads, after it has removed declined planning once',
      studentAddedWhereOnlyTheRowTextReadsAsAPlan: { rows: plannedAsWritten.length, ids: plannedAsWritten },
      notJudged: NOT_JUDGED_BY_G4,
      candidateSources: after.inputs,
      languageModelCalled: false, liveUserDataUsed: false,
    };
  });
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(report, null, 1) + '\n');
  console.log(JSON.stringify({ rows: report.rows, eligible: report.eligibleRows, violations: report.violations }));
  if (!report.pass) process.exitCode = 1;
}

/** What a rule layer that changed after the acceptance does to the selections.
 *
 * selectTools() of the accepted commit against the working tree, selection level, on training and
 * validation rows: where the rule layer, the router's eligibility and the final list differ, which rows
 * gain or lose a required source by it, and which tools the final list no longer offers or newly
 * offers (readers and proposal cards alike). The held-out set is refused: it was used once. */
async function drift({ accepted, data, output }) {
  const plan = await readPlan();
  const coverage = plan.harness.coverage;
  const routed = new Set(Object.keys(coverage));
  const same = (left, right) => left.length === right.length && left.every((name, index) => name === right[index]);
  const named = data.map((file) => [path.resolve(file), repositoryName(file)]);
  if (new Set(named.map(([, name]) => name)).size !== named.length) throw new Error('a data file is given twice');
  // Each file is read, checked by its digest and parsed before the systems are built.
  const fingerprints = {}, rowsOf = {};
  for (const [absolute, name] of named) {
    const input = await readInput(plan, absolute);
    [fingerprints[name], rowsOf[name]] = [input.digest, jsonl(input.text)];
  }
  const report = await withTemporary(async (directory) => {
    const load = (ref, student, name) => loadSystem({ ref, student, outfile: path.join(directory, name + '.mjs') });
    const then = { real: await load(accepted, 'real', 'then'), rules: await load(accepted, 'identity', 'then-rules'),
      mark: await load(accepted, 'sentinel', 'then-mark') };
    const now = { real: await load(null, 'real', 'now'), rules: await load(null, 'identity', 'now-rules'),
      mark: await load(null, 'sentinel', 'now-mark') };
    const select = (system, text) => system.module.selectTools(text, false, SCHOOL);
    const empty = () => ({ rows: 0, ruleLayerChanged: 0, selectionChanged: 0, selectionChangedWithTheSameRuleLayer: 0,
      routerNewlyConsulted: 0, routerNewlyConsultedWithAdditions: 0, routerNoLongerConsulted: 0,
      needBearingRows: 0, servedByAccepted: 0, servedNow: 0, gained: [], lost: [],
      rowsThatNeedNothing: 0, withAdditionsByAccepted: 0, withAdditionsNow: 0,
      selectionChangedIds: [], routerNewlyConsultedIds: [], toolsNoLongerOffered: {}, toolsNewlyOffered: {} });
    // Per tool: the rows it left or entered the final list on, by the teacher action label of the row.
    const tally = (table, tool, row) => {
      const entry = table[tool] ??= { rows: 0, byTeacherAction: {}, ids: [] };
      const action = row.action || 'none';
      entry.rows++;
      entry.byTeacherAction[action] = (entry.byTeacherAction[action] ?? 0) + 1;
      entry.ids.push(row.id);
    };
    // Counts add up, id lists join and the per-tool tables merge.
    const add = (into, from) => {
      for (const [key, value] of Object.entries(from)) {
        if (Array.isArray(value)) into[key] = [...(into[key] ?? []), ...value];
        else if (typeof value === 'number') into[key] = (into[key] ?? 0) + value;
        else into[key] = add(into[key] ?? {}, value);
      }
      return into;
    };
    const sorted = (value) => (Array.isArray(value) || typeof value !== 'object' ? value
      : Object.fromEntries(Object.keys(value).sort().map((key) => [key, sorted(value[key])])));
    const tables = (count) => ({ ...count, toolsNoLongerOffered: sorted(count.toolsNoLongerOffered),
      toolsNewlyOffered: sorted(count.toolsNewlyOffered) });
    const files = {}, ids = new Set(), selectionNow = {};
    let total = empty();
    for (const [, name] of named) {
      const count = empty();
      for (const row of rowsOf[name]) {
        if (ids.has(row.id)) throw new Error('duplicate row ids');
        ids.add(row.id);
        const { required, optional } = gold(row);
        const need = required.filter((source) => routed.has(source));
        const rule = [select(then.rules, row.text), select(now.rules, row.text)];
        const final = [select(then.real, row.text), select(now.real, row.text)];
        const consulted = [select(then.mark, row.text), select(now.mark, row.text)].map((list) => list.includes('__eligible__'));
        const served = final.map((list) => need.every((source) => coverage[source].some((tool) => list.includes(tool))));
        count.rows++;
        if (!same(rule[0], rule[1])) count.ruleLayerChanged++;
        if (!same(final[0], final[1])) {
          count.selectionChanged++;
          count.selectionChangedIds.push(row.id);
          selectionNow[row.id] = final[1].join(',');
          if (same(rule[0], rule[1])) count.selectionChangedWithTheSameRuleLayer++;
          for (const tool of final[0]) if (!final[1].includes(tool)) tally(count.toolsNoLongerOffered, tool, row);
          for (const tool of final[1]) if (!final[0].includes(tool)) tally(count.toolsNewlyOffered, tool, row);
        }
        if (consulted[1] && !consulted[0]) {
          count.routerNewlyConsulted++;
          count.routerNewlyConsultedIds.push(row.id);
          if (final[1].length > rule[1].length) count.routerNewlyConsultedWithAdditions++;
        }
        if (consulted[0] && !consulted[1]) count.routerNoLongerConsulted++;
        if (need.length) {
          count.needBearingRows++;
          if (served[0]) count.servedByAccepted++;
          if (served[1]) count.servedNow++;
          if (served[1] && !served[0]) count.gained.push(row.id);
          if (served[0] && !served[1]) count.lost.push(row.id);
        }
        if (!required.length && !optional.length) {
          count.rowsThatNeedNothing++;
          if (final[0].length > rule[0].length) count.withAdditionsByAccepted++;
          if (final[1].length > rule[1].length) count.withAdditionsNow++;
        }
      }
      files[name] = tables(count);
      total = add(total, count);
    }
    const differing = {};
    for (const source of new Set([...Object.keys(then.real.inputs), ...Object.keys(now.real.inputs)]))
      if (then.real.inputs[source] !== now.real.inputs[source])
        differing[source] = { accepted: then.real.inputs[source] ?? null, workingTree: now.real.inputs[source] ?? null };
    return {
      format: 'nuni-retrieval-v5-drift-v3',
      scope: "selectTools(text, false, 'pu') of the accepted commit against the working tree, selection level; " +
        'a required source counts as served when one of its covering tools is in the list',
      reading: {
        selectionChangedIds: 'the rows whose final list differs, in its tools or only in their order',
        selectionNow: 'for each of those rows, the final list the working tree gives, its tools joined by commas',
        routerNewlyConsulted: 'rows where selectTools() asks the router now and did not at the accepted commit; ' +
          'WithAdditions counts those whose final list is longer than their rule-layer list',
        toolsNoLongerOffered: 'per tool, the rows whose final list had it at the accepted commit and has it no longer, ' +
          'with their ids and by the teacher action label of the row; readers and proposal cards alike. gained, lost and the served ' +
          'counts read the required sources only, so a proposal card is itemised in these two tables alone; its ' +
          'row also counts in selectionChanged, and in ruleLayerChanged where the rule-layer lists differ',
        toolsNewlyOffered: 'per tool, the rows whose final list has it now and had it not at the accepted commit, ' +
          'with their ids and by the teacher action label of the row',
      },
      acceptedRef: accepted, data: fingerprints, heldoutUsed: false,
      modelSha256: { accepted: then.real.inputs[routerModelPath], workingTree: now.real.inputs[routerModelPath] },
      modelUnchanged: then.real.inputs[routerModelPath] === now.real.inputs[routerModelPath],
      acceptancePlanSha256: sha256(await readFile(path.join(here, 'acceptance-plan.json'))),
      sourcesThatDiffer: differing, files, total: tables(total), selectionNow,
      candidateSources: now.real.inputs,
      languageModelCalled: false, liveUserDataUsed: false,
    };
  });
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(report, null, 1) + '\n');
  const { rows, ruleLayerChanged, selectionChanged, servedByAccepted, servedNow, gained, lost,
    routerNewlyConsulted, routerNewlyConsultedWithAdditions } = report.total;
  console.log(JSON.stringify({ rows, ruleLayerChanged, selectionChanged, routerNewlyConsulted,
    routerNewlyConsultedWithAdditions, servedByAccepted, servedNow,
    gained: gained.length, lost: lost.length, sourcesThatDiffer: Object.keys(report.sourcesThatDiffer) }));
}

/** Were these reports measured on the sources of the working tree, or of the commit `ref`? */
async function fresh({ reports, ref = null }) {
  const plan = await readPlan();
  const stale = [];
  const digestAt = async (source) => {
    // A source is a path the report holds, not an argument, and it is opened only for its digest. It is
    // checked like an argument all the same. Its path is looked at before anything is opened: the path in
    // the working tree, also when the bytes are taken from a commit. And bytes that are those of the
    // held-out set, a copy under another name in the working tree or in the commit, are refused before
    // their digest is compared or printed. Reports name the files a candidate was bundled from, which the
    // held-out file never is.
    const file = path.join(root, source);
    if (leadsToHeldout(plan, file)) throw new Error(HELDOUT_REFUSAL);
    let bytes;
    try {
      bytes = ref === null ? await readFile(file) : execFileSync('git', ['show', ref + ':' + source],
        { cwd: root, stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
    } catch { return 'missing'; }
    const digest = sha256(bytes);
    if (digest === plan.heldout.sha256) throw new Error(HELDOUT_REFUSAL);
    return digest;
  };
  for (const file of reports) {
    const report = JSON.parse((await readInput(plan, file)).text);
    const recorded = report.ruleLayerSources ?? report.candidateSources ?? report.sources?.candidateFiles;
    const name = path.relative(root, file).split(path.sep).join('/');
    // A stub stands for a file the bundle replaced; a report of stubs alone names no source to compare.
    const files = Object.entries(recorded ?? {}).filter(([, digest]) => !String(digest).startsWith('stub:'));
    if (!files.length) { stale.push({ report: name, problem: 'records no sources' }); continue; }
    for (const [source, digest] of files) {
      const found = await digestAt(source);
      if (found !== digest) stale.push({ report: name, source, recorded: digest, found });
    }
  }
  console.log(JSON.stringify({ reports: reports.length, comparedWith: ref === null ? 'working tree' : 'commit ' + ref,
    everyRecordedSourceMatches: stale.length === 0, stale }, null, 1));
  if (stale.length) process.exitCode = 1;
}

// Run as a command, also when the script was started through a path with a symbolic link in it.
const startedAsCommand = () => {
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); }
  catch { return false; }   // no script was named, or what was named is not a file (`node -e`)
};
if (startedAsCommand()) {
  const [command, ...rest] = process.argv.slice(2);
  const { values } = parseArgs({ args: rest, options: {
    data: { type: 'string', multiple: true }, output: { type: 'string' }, baseline: { type: 'string' },
    'python-scores': { type: 'string' }, rows: { type: 'string' }, 'no-runner': { type: 'boolean' },
    near: { type: 'string', multiple: true }, report: { type: 'string', multiple: true },
    accepted: { type: 'string' }, ref: { type: 'string' }, 'read-heldout': { type: 'boolean' },
  } });
  const commit = (name) => {
    if (!/^[a-f0-9]{40}$/.test(values[name] || '')) throw new Error('--' + name + ' must be an exact 40-character commit');
    return values[name];
  };
  // `fresh --ref` also takes a tag or a branch; the output names the commit it stands for.
  const resolved = (name) => {
    if (!/^[\w./-]+$/.test(values[name] || '') || values[name].startsWith('-')) throw new Error('--' + name + ' must name a commit, a tag or a branch');
    try {
      return execFileSync('git', ['rev-parse', '--verify', '--quiet', values[name] + '^{commit}'],
        { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] }).toString().trim();
    } catch { throw new Error('--' + name + ': ' + values[name] + ' is not a commit of this repository'); }
  };
  // The held-out file is refused wherever a path is given, as input and as output, by its name and as the
  // same file behind a link; only `compare --read-heldout` takes it, and only as --data. Every input is
  // checked again by its digest before it is parsed, which stops a copy under another name.
  const dataMayBeTheHeldoutSet = command === 'compare' && values['read-heldout'] === true;
  await refuseHeldoutPaths([values.output, values.rows, values['python-scores'], ...(values.near ?? []),
    ...(values.report ?? []), ...(dataMayBeTheHeldoutSet ? [] : values.data ?? [])].filter((file) => file !== undefined));
  if (command === 'fresh') {
    if (!values.report?.length) throw new Error('--report is required');
    await fresh({ reports: values.report.map((file) => path.resolve(file)), ref: values.ref === undefined ? null : resolved('ref') });
    process.exit();
  }
  if (!values.data?.length || !values.output) throw new Error('--data and --output are required');
  const output = path.resolve(values.output);
  if (command === 'rules') await rules({ data: values.data, output });
  else if (command === 'parity') await parity({ data: values.data, pythonScores: path.resolve(values['python-scores']), output });
  else if (command === 'drift') await drift({ accepted: commit('accepted'), data: values.data, output });
  else if (command === 'compare' || command === 'invariants') {
    const baseline = commit('baseline');
    if (command === 'invariants') await invariants({ baseline, data: values.data, output });
    else await compare({ baseline, data: values.data, output, rows: values.rows ? path.resolve(values.rows) : null,
      runner: !values['no-runner'], near: values.near || [], readHeldout: values['read-heldout'] === true });
  } else throw new Error('usage: node evaluate.mjs rules|parity|compare|invariants|drift|fresh …');
}
