// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  copyFileSync, existsSync, linkSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import artifact from './toolRouterModel.json';
import {
  augmentWithToolRouter,
  requestView,
  routeToolLabels,
  scoreToolRouterLabels,
  scoreToolRouterNeed,
  TOOL_ROUTER_DOMAINS,
  TOOL_ROUTER_FEATURE_VERSION,
  toolRouterFeatures,
} from './toolRouter';
import { augmentToolSelection, withinLearnedReadBoundary } from './toolRetrieval';
import { campusInfoPrelude, personalSlotSelect, scheduleIntent, selectTools, studyPlanSelect } from './tools';

const root = new URL('../../../../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root));
const digest = (value: Uint8Array) => 'sha256:' + createHash('sha256').update(value).digest('hex');
const round = 'scripts/agent-distillation/retrieval-v5/';
const modelPath = 'apps/web/src/lib/nuni/assistantV2/toolRouterModel.json';
const json = (path: string) => JSON.parse(read(round + path).toString());
const jsonl = (path: string) => read(round + path).toString().split('\n').filter(Boolean).map((line) => JSON.parse(line));
const labelIds = Object.keys(TOOL_ROUTER_DOMAINS);
// The commit the model was accepted on, once, on the held-out set (README, 盲測驗收).
const ACCEPTED_COMMIT = 'c7b94826a1d22cb1caf259a341c596ae9ef98ac0';
// The guard tests at the end of this file make links; on Windows that takes a privilege, so they are skipped there.
const LINKS = process.platform !== 'win32';
// One of them makes a commit in a scratch tree.
const GIT = spawnSync('git', ['--version']).status === 0;
// A pipe for the tests of /dev/stdin, with no shell: Python writes the bytes of argv[1] into the stdin of the
// command argv[2:], as `cat file | command` would. (What spawnSync() passes as input arrives on a socket, which
// cannot be opened by the name /dev/stdin, and a named FIFO would block a second open instead of reading nothing.)
// A command that ends without reading all of it is not an error, as for cat.
const PYTHON = 'python3';
const HAS_PIPE = spawnSync(PYTHON, ['-I', '-c', 'pass']).status === 0;
const PIPE_INTO = [
  'import subprocess, sys',
  'data = open(sys.argv[1], "rb").read()',
  'child = subprocess.Popen(sys.argv[2:], stdin=subprocess.PIPE)',
  'try:',
  '    child.stdin.write(data)',
  '    child.stdin.close()',
  'except BrokenPipeError:',
  '    pass',
  'sys.exit(child.wait())',
].join('\n');
// Hand-written after training as regression examples; they are not acceptance evidence.
const SERVED_EXAMPLES: [string, string][] = [
  ['學生證不見了怎麼辦 有人撿到嗎', 'get_lost_found'],
  ['微積分講義放哪', 'get_materials'],
  ['我的便當做好了沒', 'list_food_orders'],
  ['報告 ddl 是哪天啊', 'get_due_work'],
  ['when is my next class', 'get_schedule'],
  ['熱舞社最近有在收人嗎', 'list_clubs'],
  ['這週有什麼講座可以聽', 'get_campus_events'],
  ['雞排飯多少錢', 'get_food_menu'],
  ['禮拜三一整天要幹嘛', 'get_day_overview'],
  ['晚上還有哪間有開 想買宵夜', 'get_dining'],
];
// The earlier retriever suggests the second entry for the first; the router drops it.
const DROPPED_SUGGESTIONS: [string, string][] = [
  ['這週有什麼講座可以聽', 'get_food_menu'],
  ['今天有什麼好吃的', 'get_calendar'],
  ['餐廳現在還有開嗎', 'get_food_menu'],
];
const QUIET_EXAMPLES = ['今天天氣如何', '你好啊 今天好累', '幫我講個笑話', '高鐵台中到台北末班幾點'];
// The rows of the recorded sample for which main's rule layer had come to select differently when the
// merged tree was measured again (README, 驗收之後), with what selectTools() gives for them there. Since
// commit b2e129d an evening time alone makes neither a personal slot nor a personal event; since 1f9a1e6 a
// question about the student restaurant also gets the dining reader. reports/merged-main/drift.json, the
// record of that re-check, lists the same rows among those whose selection changed.
const MOVED_BY_MAIN: Record<string, string[]> = {
  'kd5-05250': ['get_today_context', 'propose_open_page', 'find_free_time'],
  'kd5-05280': ['get_today_context', 'propose_open_page', 'find_free_time'],
  'kd5-07883': ['get_today_context', 'propose_open_page', 'get_dining'],
  'kd5-13020': ['get_today_context', 'propose_open_page', 'get_dining'],
  'dev5-00090': ['get_today_context', 'propose_open_page', 'get_dining', 'get_campus_info', 'get_transit', 'get_campus_map'],
  'dev5-00600': ['get_today_context', 'propose_open_page', 'get_dining', 'get_food_locations', 'get_food_menu'],
  'dev5-00610': ['get_today_context', 'propose_open_page', 'get_dining', 'get_food_locations', 'get_food_menu'],
};
const RECHECK_DRIFT = 'reports/merged-main/drift.json';
// A row that a later edit of the rule layer moves is named here with its new selection and with the report
// of `evaluate.mjs drift` that shows what the edit does on the training and calibration rows: a file
// under reports/rule-layer-changes/, committed with the edit (README, 規則層再改動時). The record of the
// re-check and the list above stay as they are.
// #1072 put the accepted read refinement of the first retriever (toolRetrieval.ts) in front of the router
// and bounded the router by the same write/identity boundary; its suggestions moved these rows.
const AFTER_1072 = 'reports/rule-layer-changes/drift-2026-12-07.json';
const MOVED_SINCE_THE_RECHECK: Record<string, { selection: string[]; drift: string }> = {
  'kd5-05858': { selection: ['get_today_context', 'propose_open_page', 'list_food_orders', 'get_food_order', 'get_calendar'], drift: AFTER_1072 },
  'kd5-08271': { selection: ['get_today_context', 'propose_open_page', 'get_schedule'], drift: AFTER_1072 },
  'kd5-09729': { selection: ['get_today_context', 'propose_open_page', 'find_free_time'], drift: AFTER_1072 },
  'kd5-09739': { selection: ['get_today_context', 'propose_open_page', 'get_due_work', 'find_free_time'], drift: AFTER_1072 },
  'kd5-09769': { selection: ['get_today_context', 'propose_open_page', 'get_transit'], drift: AFTER_1072 },
  'kd5-10776': { selection: ['get_today_context', 'propose_open_page', 'get_schedule'], drift: AFTER_1072 },
  'kd5-10856': { selection: ['get_today_context', 'propose_open_page', 'get_schedule', 'get_calendar', 'find_free_time', 'get_due_work'], drift: AFTER_1072 },
  'kd5-11843': { selection: ['get_today_context', 'propose_open_page', 'get_schedule'], drift: AFTER_1072 },
};
const RULE_LAYER_MOVED_A_ROW = 'selectTools() no longer gives the recorded selection for the rows of the sample ' +
  'listed here, each with what it gives now. If the rule layer was edited, run `node evaluate.mjs drift` ' +
  '(scripts/agent-distillation/retrieval-v5/README.md, 規則層再改動時) to see what the edit does to the accepted ' +
  'model on the training and calibration rows, commit its report, and only then name each row, with its new ' +
  'selection and that report, in MOVED_SINCE_THE_RECHECK';

describe('trained tool router artifact', () => {
  it('is a schema 3 artifact whose heads fit its sorted, duplicate-free vocabulary', () => {
    expect(artifact.schemaVersion).toBe(3);
    expect(artifact.featureVersion).toBe(TOOL_ROUTER_FEATURE_VERSION);
    expect(artifact.modelId).toMatch(/^nuni-tool-router-v5-[a-f0-9]{16}$/);
    expect(artifact.maxLabels).toBe(3);
    expect(artifact.minimumCoverage).toBeGreaterThanOrEqual(0);
    expect(artifact.minimumCoverage).toBeLessThan(1);
    const vocabulary: string[] = artifact.vocabulary;
    expect(vocabulary.length).toBeGreaterThan(1000);
    expect(new Set(vocabulary).size).toBe(vocabulary.length);
    expect([...vocabulary].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0))).toEqual(vocabulary);
    const heads = [...artifact.labels, ...('need' in artifact && artifact.need ? [artifact.need] : [])];
    for (const head of heads) {
      expect(atob(head.weights)).toHaveLength(vocabulary.length);
      expect(Number.isFinite(head.bias)).toBe(true);
      expect(head.weightScale).toBeGreaterThan(0);
      expect(Number.isFinite(head.thresholdLogit)).toBe(true);
      expect(head.threshold).toBeCloseTo(1 / (1 + Math.exp(-head.thresholdLogit)), 5);
    }
  });

  it('reads every code point of its repertoire as the training reference did', () => {
    expect(artifact.repertoire.unicodeVersion).toMatch(/^\d+\.\d+\.\d+$/);
    expect(requestView('作業\u{10ffff}')).toBe('作業\ufffd');
    // The twin of reading_fingerprint() in router_features.py: one line per code point that is not
    // passed through without a feature. A runtime whose Unicode tables read an assigned character
    // differently from the reference (another letter, control or decomposition) fails here.
    const outside = new Uint8Array(0x110000);
    for (const part of artifact.repertoire.unassigned.split(',')) {
      const [first, last = first] = part.split('-').map((value) => parseInt(value, 16));
      outside.fill(1, first, last + 1);
    }
    const codes = (text: string) =>
      [...text].map((character) => (character.codePointAt(0) as number).toString(16)).join('.');
    const hash = createHash('sha256');
    for (let code = 0; code <= 0x10ffff; code++) {
      if ((code >= 0xd800 && code <= 0xdfff) || outside[code]) continue;
      const character = String.fromCodePoint(code);
      const view = requestView(character);
      const found = view ? [...toolRouterFeatures(view)].map(codes).sort() : [];
      if (view === character && !found.length) continue;
      hash.update(code.toString(16) + ' ' + (view === null ? '-' : codes(view)) + ' ' + found.join('|') + '\n');
    }
    expect('sha256:' + hash.digest('hex')).toBe(artifact.repertoire.fingerprint);
  }, 60_000);

  it('only carries labels of the runtime table, with the same readers the training used', () => {
    const ids = artifact.labels.map((label) => label.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.every((id) => labelIds.includes(id))).toBe(true);
    expect(artifact.training.domains).toEqual(TOOL_ROUTER_DOMAINS);
    expect([...ids, ...artifact.training.disabledLabels].sort()).toEqual([...labelIds].sort());
    expect(artifact.training.heldoutUsedForTraining).toBe(false);
    expect(artifact.training.productionLanguageModelTrained).toBe(false);
  });
});

describe('recorded retrieval-v5 training and acceptance evidence', () => {
  const model = digest(read(modelPath));

  it('binds the artifact to its training report and frozen training data', () => {
    const training = json('reports/training.json');
    const corpus = json('data/manifest.json');
    const personas = json('data/personas-manifest.json');
    expect(training.modelId).toBe(artifact.modelId);
    expect(training.modelSha256).toBe(model);
    expect(training.heldoutUsedForTraining).toBe(false);
    const data: Record<'train' | 'validation' | 'ruleLayer', Record<string, string>> = artifact.training.data;
    expect(Object.keys(data.train).sort()).toEqual([round + 'data/train-personas.jsonl', round + 'data/train.jsonl']);
    expect(Object.keys(data.validation).sort()).toEqual([round + 'data/shift.jsonl', round + 'data/validation.jsonl']);
    expect(Object.keys(data.ruleLayer)).toEqual([round + 'data/validation-rule-layer.json']);
    for (const [path, recorded] of Object.entries({ ...data.train, ...data.validation, ...data.ruleLayer }))
      expect([path, recorded]).toEqual([path, digest(read(path))]);
    expect(corpus.trainSha256).toBe(data.train[round + 'data/train.jsonl']);
    expect(corpus.validationSha256).toBe(data.validation[round + 'data/validation.jsonl']);
    expect(personas.trainSha256).toBe(data.train[round + 'data/train-personas.jsonl']);
    expect(personas.shiftSha256).toBe(data.validation[round + 'data/shift.jsonl']);
    expect(training.data.train).toEqual(data.train);
    expect(training.data.validation).toEqual(data.validation);
    expect(training.data.acceptancePlanSha256).toBe(digest(read(round + 'acceptance-plan.json')));
  });

  it('binds the scenario cross-validation of the calibration rule to this artifact', () => {
    const cross = json('reports/calibration-cv.json');
    expect(cross.modelId).toBe(artifact.modelId);
    expect(cross.modelSha256).toBe(model);
    expect(cross.data.validation).toEqual(artifact.training.data.validation);
    expect(cross.data.ruleLayer).toEqual(artifact.training.data.ruleLayer);
    expect(cross.perSplit).toHaveLength(cross.splits);
    expect(cross.heldoutUsed).toBe(false);
  });

  it('recorded the invariants of the plan on every training and validation row of this artifact', () => {
    const invariants = json('reports/invariants.json');
    const data: Record<'train' | 'validation', Record<string, string>> = artifact.training.data;
    expect(invariants.modelSha256).toBe(model);
    expect(invariants.baselineRef).toBe(json('acceptance-plan.json').baselineRef);
    expect(invariants.acceptancePlanSha256).toBe(digest(read(round + 'acceptance-plan.json')));
    expect(invariants.data).toEqual({ ...data.train, ...data.validation });
    expect(invariants.rows).toBe(artifact.training.trainRows + artifact.training.validationRows);
    expect(invariants.violations).toBe(0);
    expect(invariants.pass).toBe(true);
  });

  it('records the sources each report was measured on, the same ones in every report', () => {
    const runtimePath = 'apps/web/src/lib/nuni/assistantV2/toolRouter.ts';
    const parity = json('reports/parity.json');
    const measured: Record<string, string> = parity.candidateSources;
    expect(Object.keys(measured)).toEqual(expect.arrayContaining([
      modelPath, runtimePath, 'apps/web/src/lib/nuni/assistantV2/tools.ts', 'apps/web/src/lib/nuni/assistantV2/runner.ts',
    ]));
    expect(measured[modelPath]).toBe(model);
    expect(measured[runtimePath]).toBe(parity.runtimeSha256);
    const invariants = json('reports/invariants.json');
    expect(invariants.candidateSources).toEqual(measured);
    expect(invariants.runtimeSha256).toBe(parity.runtimeSha256);
    // The rule-layer facts the operating point was chosen on come from the same sources; in that
    // bundle a marker stands in for the router.
    const snapshot: Record<string, string> = json('data/validation-rule-layer.json').ruleLayerSources;
    expect(snapshot[runtimePath]).toBe('stub:sentinel');
    for (const [source, value] of Object.entries(snapshot))
      if (!value.startsWith('stub:')) expect([source, measured[source]]).toEqual([source, value]);
    // The reports name those files and the model, and no other source.
    expect(Object.keys(measured).filter((source) => source !== modelPath).sort()).toEqual(Object.keys(snapshot).sort());
  });

  it('binds the acceptance report to the frozen held-out set, the plan and this artifact', () => {
    const plan = json('acceptance-plan.json');
    const manifest = json('heldout/heldout-manifest.json');
    const heldout = json('reports/heldout.json');
    const frozen = digest(read(round + 'heldout/heldout.jsonl'));
    expect(manifest.heldoutSha256).toBe(frozen);
    expect(plan.heldout.sha256).toBe(frozen);
    expect(json('data/manifest.json').heldoutSha256).toBe(frozen);
    expect(json('data/personas-manifest.json').heldoutSha256).toBe(frozen);
    expect(heldout.data[round + 'heldout/heldout.jsonl']).toBe(frozen);
    expect(heldout.acceptancePlanSha256).toBe(digest(read(round + 'acceptance-plan.json')));
    expect(heldout.baselineRef).toBe(plan.baselineRef);
    expect(heldout.modelId).toBe(artifact.modelId);
    expect(heldout.modelSha256).toBe(model);
    expect(heldout.rows).toBe(plan.heldout.rows);
    expect(heldout.languageModelCalled).toBe(false);
    expect(heldout.liveUserDataUsed).toBe(false);
    // Measured on the sources the parity and invariant reports were made from.
    expect(heldout.sources.candidateFiles).toEqual(json('reports/parity.json').candidateSources);
    expect(heldout.runtimeSha256).toBe(json('reports/parity.json').runtimeSha256);
  });

  it('recorded every measured gate of the plan as passed for this artifact', () => {
    const heldout = json('reports/heldout.json');
    expect(Object.keys(heldout.gates).sort()).toEqual([
      'G1_fullyServed', 'G2_regressions', 'G3_negatives', 'G3b_additionPrecision', 'G4_invariants',
    ]);
    for (const gate of Object.values(heldout.gates) as { pass: boolean }[]) expect(gate.pass).toBe(true);
    expect(heldout.allMeasuredGatesPass).toBe(true);
    expect(heldout.gates.G1_fullyServed.level).toBe('runner');
  });

  it('recorded that this runtime scores and selects as the training reference on every training and validation row', () => {
    const parity = json('reports/parity.json');
    expect(parity.modelSha256).toBe(model);
    expect(parity.pass).toBe(true);
    expect(parity.rows).toBe(artifact.training.trainRows + artifact.training.validationRows);
    expect(parity.comparedSelections).toBe(parity.rows);
    expect(parity.repertoire.referenceFingerprint).toBe(artifact.repertoire.fingerprint);
    expect(parity.repertoire.everyOtherCodePointIsReadAlike).toBe(true);
  });

  it("reproduces the reference scores, the router's part of the selection and the whole selection of selectTools() on a validation sample", () => {
    const texts = new Map([...jsonl('data/validation.jsonl'), ...jsonl('data/shift.jsonl')]
      .map((row) => [row.id, row.text as string]));
    const sample = jsonl('reports/parity-sample.jsonl') as {
      id: string; logits: Record<string, number>; need: number | null; labels: string[]; question?: string;
      eligible: boolean; rule: string[]; skip: (keyof typeof TOOL_ROUTER_DOMAINS)[]; suggested: string[]; final: string[];
    }[];
    expect(sample.length).toBeGreaterThanOrEqual(400);
    const moved: Record<string, { selection: string[]; drift: string }> = {
      ...Object.fromEntries(Object.entries(MOVED_BY_MAIN).map(([id, selection]) => [id, { selection, drift: RECHECK_DRIFT }])),
      ...MOVED_SINCE_THE_RECHECK,
    };
    const live: Record<string, string[]> = {};
    let asked = 0;
    for (const expected of sample) {
      const text = texts.get(expected.id) as string;
      // The reference scores what selectTools() hands the router, recorded where it is not the row text.
      const question = expected.question ?? text;
      const scores = Object.fromEntries(scoreToolRouterLabels(question).map((item) => [item.label, item.logit]));
      expect(Object.keys(scores).sort()).toEqual(Object.keys(expected.logits).sort());
      for (const [label, logit] of Object.entries(expected.logits)) expect(scores[label]).toBeCloseTo(logit, 6);
      const need = scoreToolRouterNeed(question);
      if (expected.need === null) expect(need).toBeNull();
      else expect(need).toBeCloseTo(expected.need, 6);
      expect(routeToolLabels(question)).toEqual(expected.labels);
      // The router's part of the selection, from the rule-layer facts recorded with the sample: the rule
      // list, whether selectTools() asked the router, the labels it skipped and what the first retriever
      // suggested. This part holds whatever the rule layer becomes.
      expect([expected.id, typeof expected.eligible]).toEqual([expected.id, 'boolean']);
      const built = expected.eligible
        ? augmentWithToolRouter(question, expected.rule, expected.skip, expected.suggested) : expected.rule;
      expect([expected.id, built]).toEqual([expected.id, expected.final]);
      // And the whole chain on the row text, as the product calls it. The rule layer is edited on main
      // without a new model, so a selection that differs from the recorded one is not by itself a fault of
      // the router: this is the tripwire that says the measured rows have moved. Every such row is
      // collected, so that one run names them all.
      const selection = selectTools(text, false, 'pu');
      if (JSON.stringify(selection) !== JSON.stringify(moved[expected.id]?.selection ?? expected.final))
        live[expected.id] = selection;
      if (expected.eligible) asked += 1;
    }
    expect(live, RULE_LAYER_MOVED_A_ROW).toEqual({});
    // The first list names the sample rows that the re-check lists as changed by main, all of them and no
    // other; every named row is a row of the sample.
    const changed = new Set<string>(json(RECHECK_DRIFT).total.selectionChangedIds);
    const ids = sample.map((row) => row.id);
    expect(ids.filter((id) => changed.has(id)).sort()).toEqual(Object.keys(MOVED_BY_MAIN).sort());
    expect(Object.keys(moved).filter((id) => !ids.includes(id))).toEqual([]);
    // Each named row comes with a drift report against the accepted commit that measured a rule layer
    // which gives the row the selection named here: the list the report records for a row it lists as
    // changed, or the recorded selection where it lists no change (a row that is back where it was). A
    // report of an earlier edit, which gave the row another selection, does not pass. Nor does a report
    // that left out the two files the sample is drawn from: it lists no row of the sample at all, and
    // would otherwise do for any row that is said to be back where it was.
    const sampled = Object.fromEntries(['data/validation.jsonl', 'data/shift.jsonl']
      .map((file) => [round + file, digest(read(round + file))]));
    for (const [id, entry] of Object.entries(moved)) {
      const report = json(entry.drift) as { format: string; acceptedRef: string; data: Record<string, string>;
        total: { selectionChangedIds: string[] }; selectionNow: Record<string, string> };
      expect([id, report.format, report.acceptedRef]).toEqual([id, 'nuni-retrieval-v5-drift-v3', ACCEPTED_COMMIT]);
      expect([id, Object.fromEntries(Object.keys(sampled).map((file) => [file, report.data[file]]))]).toEqual([id, sampled]);
      const recorded = sample.find((row) => row.id === id)?.final;
      const measured = report.total.selectionChangedIds.includes(id)
        ? report.selectionNow[id].split(',').filter(Boolean) : recorded;
      expect([id, measured]).toEqual([id, entry.selection]);
    }
    // A report of a later edit is a file of its own, kept apart from the reports of the accepted commit.
    for (const [id, entry] of Object.entries(MOVED_SINCE_THE_RECHECK))
      expect([id, entry.drift]).toEqual([id, expect.stringMatching(/^reports\/rule-layer-changes\/[\w.-]+\.json$/)]);
    expect(asked).toBeGreaterThanOrEqual(400);
    expect(sample.some((row) => !row.eligible)).toBe(true);
    expect(sample.some((row) => row.suggested.length > 0 && row.suggested.some((name) => !row.final.includes(name))))
      .toBe(true);
    expect(sample.some((row) => row.final.length > row.rule.length + row.suggested.length)).toBe(true);
    // A list the router's readers fill to the limit of eight tools.
    expect(sample.some((row) => row.eligible && row.final.length === 8 && row.rule.length < 8)).toBe(true);
    expect(sample.some((row) => row.question !== undefined && row.question !== texts.get(row.id))).toBe(true);
  });
});

// After the acceptance, main changed the rule layer. The model was kept and the merged tree was measured
// again on training and calibration rows only; reports/merged-main/ is the record of that day.
describe('recorded re-check of the accepted model on the rule layer merged from main', () => {
  const model = digest(read(modelPath));
  const plan = digest(read(round + 'acceptance-plan.json'));
  const accepted = ACCEPTED_COMMIT;
  const main = 'bb7c4fdff9a0828d0e9fd2b4ab7691d1e4921765';
  const merged = (name: string) => json('reports/merged-main/' + name);
  const calibration = ['validation', 'shift'];
  const dataFile = (name: string) => round + 'data/' + name + '.jsonl';
  const everyFile = ['train', 'train-personas', ...calibration].map(dataFile).sort();
  const frozen = (data: Record<string, string>) =>
    Object.fromEntries(Object.keys(data).map((path) => [path, digest(read(path))]));

  // What a report records is what its command was given; that no command takes the held-out set is the
  // business of the last block of this file and of test_heldout_guard.py.
  it('records no held-out input in the re-check reports and binds them to the frozen training and calibration data', () => {
    const heldout = json('acceptance-plan.json').heldout as { path: string; sha256: string };
    const comparisons = calibration.flatMap((name) => ['compare-main-' + name, 'compare-accepted-' + name]);
    for (const name of ['drift', 'invariants-main', 'parity', 'map-skip-study', ...comparisons]) {
      const report = merged(name + '.json');
      expect(Object.keys(report.data).length).toBeGreaterThan(0);
      expect(Object.keys(report.data)).not.toContain(heldout.path);
      expect(Object.values(report.data)).not.toContain(heldout.sha256);
      expect([name, report.data]).toEqual([name, frozen(report.data)]);
      if (name === 'map-skip-study') continue;
      const measured = name === 'drift' ? report.modelSha256.workingTree : report.modelSha256;
      expect([name, measured]).toEqual([name, model]);
      if (name !== 'parity') expect([name, report.acceptancePlanSha256]).toEqual([name, plan]);
    }
    for (const name of ['drift', 'map-skip-study', 'shadow-fit', ...comparisons])
      expect([name, merged(name + '.json').heldoutUsed]).toEqual([name, false]);
  });

  it('measured one tree, which differs from the accepted one in two files of main', () => {
    const drift = merged('drift.json');
    const sources: Record<string, string> = drift.candidateSources;
    expect(merged('parity.json').candidateSources).toEqual(sources);
    expect(merged('invariants-main.json').candidateSources).toEqual(sources);
    for (const name of calibration) {
      expect(merged('compare-main-' + name + '.json').sources.candidateFiles).toEqual(sources);
      expect(merged('compare-accepted-' + name + '.json').sources.candidateFiles).toEqual(sources);
    }
    const then: Record<string, string> = json('reports/parity.json').candidateSources;
    const differing = Object.keys(sources).filter((source) => sources[source] !== then[source]).sort();
    expect(Object.keys(then).sort()).toEqual(Object.keys(sources).sort());
    expect(differing).toEqual(['apps/web/src/lib/nuni/assistantV2/tools.ts', 'packages/shared/src/providenceCampusMap.ts']);
    expect(Object.keys(drift.sourcesThatDiffer).sort()).toEqual(differing);
    expect(drift.acceptedRef).toBe(accepted);
    expect(drift.modelUnchanged).toBe(true);
    // The router itself is the accepted one.
    expect(merged('parity.json').runtimeSha256).toBe(json('reports/parity.json').runtimeSha256);
    // The map study bundles selectTools() without the runner: fewer sources, each of them the same file.
    const studied: Record<string, string> = merged('map-skip-study.json').candidateSources;
    expect(Object.keys(studied)).toEqual(expect.arrayContaining([modelPath, ...differing]));
    for (const [source, value] of Object.entries(studied)) expect([source, value]).toEqual([source, sources[source]]);
    expect(Object.keys(merged('map-skip-study.json').data).sort()).toEqual(calibration.map(dataFile).sort());
  });

  it('stays within the limits the operating point was chosen under, against main without the router', () => {
    const limits = json('reports/training.json').search.limits as Record<string, number>;
    expect(limits).toEqual({ pureNegativeAdditionRate: 0.03, regressionRate: 0.006, supportedAdditions: 0.88 });
    for (const name of calibration) {
      const report = merged('compare-main-' + name + '.json');
      expect(report.baselineRef).toBe(main);
      expect(Object.keys(report.data)).toEqual([dataFile(name)]);
      const { G1_fullyServed, G2_regressions, G3_negatives, G3b_additionPrecision, G4_invariants } = report.gates;
      expect([G1_fullyServed.level, G1_fullyServed.pass]).toEqual(['runner', true]);
      expect(G3_negatives.share).toBeLessThanOrEqual(limits.pureNegativeAdditionRate);
      expect(G2_regressions.share).toBeLessThanOrEqual(limits.regressionRate);
      expect(G3b_additionPrecision.precision).toBeGreaterThanOrEqual(limits.supportedAdditions);
      expect(G4_invariants.violations).toBe(0);
    }
  });

  it('holds the invariants of the plan against main and agrees with the reference on every row', () => {
    const rows = artifact.training.trainRows + artifact.training.validationRows;
    const invariants = merged('invariants-main.json');
    expect(invariants.baselineRef).toBe(main);
    expect(Object.keys(invariants.data).sort()).toEqual(everyFile);
    expect([invariants.rows, invariants.violations, invariants.pass]).toEqual([rows, 0, true]);
    const parity = merged('parity.json');
    expect(Object.keys(parity.data).sort()).toEqual(everyFile);
    expect([parity.rows, parity.comparedSelections, parity.rowsWithDifferentLogitsOrLabels, parity.pass])
      .toEqual([rows, rows, 0, true]);
  });

  it('names every row that the accepted selection served and the merged one does not', () => {
    const drift = merged('drift.json');
    expect(Object.keys(drift.data).sort()).toEqual(everyFile);
    expect(drift.total.rows).toBe(artifact.training.trainRows + artifact.training.validationRows);
    expect(drift.total.selectionChangedWithTheSameRuleLayer).toBe(0);
    expect(drift.total.routerNoLongerConsulted).toBe(0);
    expect(drift.total.withAdditionsNow).toBeLessThanOrEqual(drift.total.withAdditionsByAccepted);
    expect(drift.total.servedNow - drift.total.servedByAccepted).toBe(drift.total.gained.length - drift.total.lost.length);
    for (const name of calibration) {
      // Against the accepted commit the comparison is a list of what main changed, not a gate run.
      const report = merged('compare-accepted-' + name + '.json');
      expect(report.baselineRef).toBe(accepted);
      expect(report.gates.G2_regressions.ids).toEqual(drift.files[dataFile(name)].lost);
      expect(Object.keys(report.gates.G4_invariants.byInvariant).every((invariant) => [
        'rule layer differs from the baseline rule layer',
        'the student added a tool on a dedicated, order, study-plan or schedule route',
      ].includes(invariant))).toBe(true);
      expect(report.gates.G4_invariants.byInvariant['rule layer differs from the baseline rule layer'].rows)
        .toBe(drift.files[dataFile(name)].ruleLayerChanged);
    }
  });

  it('records the rows main moved, those the router is newly asked about and the tools they are no longer offered, as the README quotes them', () => {
    type Tools = Record<string, { rows: number; byTeacherAction: Record<string, number>; ids: string[] }>;
    type Counts = { selectionChanged: number; selectionChangedIds: string[]; routerNewlyConsulted: number;
      routerNewlyConsultedIds: string[]; routerNewlyConsultedWithAdditions: number;
      toolsNoLongerOffered: Tools; toolsNewlyOffered: Tools };
    const drift = merged('drift.json') as { format: string; files: Record<string, Counts>; total: Counts;
      selectionNow: Record<string, string> };
    expect(drift.format).toBe('nuni-retrieval-v5-drift-v3');
    const files = Object.values(drift.files);
    const sum = (values: number[]) => values.reduce((left, right) => left + right, 0);
    for (const counts of [drift.total, ...files]) {
      expect(counts.selectionChangedIds).toHaveLength(counts.selectionChanged);
      expect(counts.routerNewlyConsultedIds).toHaveLength(counts.routerNewlyConsulted);
      expect(counts.routerNewlyConsultedWithAdditions).toBeLessThanOrEqual(counts.routerNewlyConsulted);
      for (const tools of [counts.toolsNoLongerOffered, counts.toolsNewlyOffered])
        for (const [tool, count] of Object.entries(tools)) {
          expect([tool, sum(Object.values(count.byTeacherAction))]).toEqual([tool, count.rows]);
          expect([tool, new Set(count.ids).size]).toEqual([tool, count.rows]);
          expect([tool, count.ids.filter((id) => !counts.selectionChangedIds.includes(id))]).toEqual([tool, []]);
        }
    }
    // The tables of the files add up to those of the total.
    for (const table of ['toolsNoLongerOffered', 'toolsNewlyOffered'] as const) {
      const added: Tools = {};
      for (const counts of files)
        for (const [tool, count] of Object.entries(counts[table])) {
          const entry = added[tool] ??= { rows: 0, byTeacherAction: {}, ids: [] };
          entry.rows += count.rows;
          entry.ids.push(...count.ids);
          for (const [action, rows] of Object.entries(count.byTeacherAction))
            entry.byTeacherAction[action] = (entry.byTeacherAction[action] ?? 0) + rows;
        }
      expect([table, added]).toEqual([table, drift.total[table]]);
    }
    expect(files.flatMap((counts) => counts.selectionChangedIds).sort()).toEqual([...drift.total.selectionChangedIds].sort());
    expect(new Set(drift.total.selectionChangedIds).size).toBe(drift.total.selectionChanged);
    // The selection the merged tree gives is recorded for the rows whose final list changed, and for no other.
    expect(Object.keys(drift.selectionNow).sort()).toEqual([...drift.total.selectionChangedIds].sort());
    expect(new Set(drift.total.routerNewlyConsultedIds).size).toBe(drift.total.routerNewlyConsulted);
    expect(files.flatMap((counts) => counts.routerNewlyConsultedIds).sort())
      .toEqual([...drift.total.routerNewlyConsultedIds].sort());
    expect(sum(files.map((counts) => counts.routerNewlyConsultedWithAdditions)))
      .toBe(drift.total.routerNewlyConsultedWithAdditions);
    // The figures the README quotes (驗收之後 and 已知限制). The proposal cards main's rule layer withdrew
    // are no reader of the router: against main the gates of the plan do not fail on them, and this is
    // where they are counted.
    expect([drift.total.routerNewlyConsulted, drift.total.routerNewlyConsultedWithAdditions]).toEqual([22, 13]);
    const { propose_personal_event: event, propose_study_plan: study } = drift.total.toolsNoLongerOffered;
    expect([event.rows, event.byTeacherAction]).toEqual([134, { create_event: 5, none: 117, other_write: 5, study_plan: 7 }]);
    expect(study.rows).toBe(23);
    // All but one of the rows that lost the study-plan card also lost the event card, as did every row the
    // router is newly asked about.
    expect(study.ids.filter((id) => !event.ids.includes(id))).toEqual(['kd5-01983']);
    expect(drift.total.routerNewlyConsultedIds.filter((id) => !event.ids.includes(id))).toEqual([]);
    // Every row that lost the event card says 今晚 or 明晚. Of all rows, 168 say 今晚, 今夜 or 明晚: 34 of
    // them kept the card or had none.
    const texts = new Map(everyFile.flatMap((file) => read(file).toString().split('\n').filter(Boolean)
      .map((line) => JSON.parse(line) as { id: string; text: string })).map((row) => [row.id, row.text]));
    expect(event.ids.filter((id) => !/今晚|明晚/.test(texts.get(id) ?? ''))).toEqual([]);
    expect([...texts.values()].filter((text) => /今晚|今夜|明晚/.test(text))).toHaveLength(168);
  });

  // shadow-fit.json is the summary of a comparison made on scratch files that were not committed. This
  // test binds that summary to the accepted artifact; it does not repeat the fit, and the flags it reads
  // are what was written down that day.
  it('records that training again on the merged rule layer chooses the accepted model', () => {
    const shadow = merged('shadow-fit.json');
    expect(shadow.accepted.modelId).toBe(artifact.modelId);
    expect(shadow.accepted.modelSha256).toBe(model);
    expect(shadow.ruleLayerSnapshot.accepted.sha256).toBe(digest(read(round + 'data/validation-rule-layer.json')));
    expect([shadow.sameSelectedSettings, shadow.sameThresholds, shadow.sameVocabularyNeedHeadAndLabelHeads])
      .toEqual([true, true, true]);
    expect(shadow.shadow.selected).toEqual(json('reports/training.json').selected);
    expect([shadow.shadow.committed, shadow.shadow.shipped]).toEqual([false, false]);
    expect(shadow.decisionRule.writtenBeforeTheFitHadAResult).toBe(true);
    const study = merged('map-skip-study.json');
    expect([study.total.lostAnyTool, study.total.otherDifferences]).toEqual([0, 0]);
  });
});

describe('tool selection with the trained router', () => {
  const generic = ['get_today_context', 'propose_open_page'];
  const readers: string[] = Object.values(TOOL_ROUTER_DOMAINS).flat();

  it('never widens dedicated, order, planning or notification routes', () => {
    for (const question of ['再點一次', '跟上次一樣']) {
      expect(selectTools(question, false)).toEqual([
        'reorder_last_food_order', 'propose_food_order', 'get_food_menu', 'list_food_orders',
      ]);
    }
    expect(selectTools('幫我規劃寫作業，中午吃什麼', false)).toEqual([
      'get_day_overview', 'get_today_context', 'get_due_work', 'find_free_time', 'propose_study_plan', 'get_dining',
    ]);
    expect(selectTools('有什麼未讀通知', false)).toEqual(generic);
  });

  const studyPlan = ['get_day_overview', 'get_today_context', 'get_due_work', 'find_free_time', 'propose_study_plan'];
  const personalSlot = ['get_today_context', 'get_due_work', 'get_day_overview', 'get_course_work', 'find_free_time',
    'propose_personal_event', 'propose_study_plan'];
  // The router alone would add the reader named last to the list the rule layer chose; selectTools()
  // does not ask it on these routes. Each row states what studyPlanSelect, scheduleIntent and
  // personalSlotSelect answer for it, so a request the rule layer comes to read differently fails as an
  // example that no longer reaches its guard, not as a fault of the router. The first row of the study-plan
  // and of the personal-slot route is held by that one guard: taking it out of selectTools() fails the row.
  // Whatever states a schedule intent also meets one of the other two predicates (every pattern of
  // scheduleIntent is a case of one of theirs), so that guard decides no request by itself; the second
  // planning rows state one and fail once the planning guards go together.
  // The first personal-slot row once read 明晚七點要去聽講座幫我記下來，講座在哪裡辦. Since commit b2e129d an
  // evening time alone makes no personal slot: the request has to keep the time or name the user's own
  // study work. That request does neither, so it reaches the router with the generic list, and the rule
  // layer offers it no propose_personal_event.
  it.each<[string, string, [boolean, boolean, boolean], string[], string]>([
    ['study-plan', '微積分講義放哪 幫我排這週念完', [true, false, false], studyPlan, 'get_materials'],
    ['study-plan', '熱舞社最近有在收人嗎 另外幫我排讀書', [true, true, false], studyPlan, 'list_clubs'],
    ['personal-slot', '明晚七點要讀書幫我記下來，講座在哪裡辦', [false, false, true], personalSlot, 'get_campus_events'],
    ['personal-slot', '學生證不見了有人撿到嗎 另外幫我留一小時讀書', [false, true, true], personalSlot, 'get_lost_found'],
    ['notification', '有什麼未讀通知，順便看熱舞社最近有在收人嗎', [false, false, false], generic, 'list_clubs'],
    ['notification', '有通知嗎？我訂的餐到了沒', [false, false, false], generic, 'list_food_orders'],
  ])('leaves a %s route as the rule layer chose it: %s', (_route, question, predicates, chosen, reader) => {
    expect([studyPlanSelect(question), scheduleIntent(question), personalSlotSelect(question)]).toEqual(predicates);
    expect(augmentWithToolRouter(question, chosen)).toContain(reader);
    expect(selectTools(question, false)).toEqual(chosen);
  });

  const campusEntry = [...generic, 'get_campus_info', 'get_transit'];
  // The one list that stays without the map reader: the request asks for a campus lookup, the rule layer
  // lists the campus entry, and the runner reads the map entry itself before the model is asked. The
  // router alone would add the map reader to it.
  it.each<[string, string[]]>([
    ['圖書館怎麼走', campusEntry],
    ['從校門口走到任垣樓怎麼走', campusEntry],
    ['宿舍怎麼走', [...generic, 'list_campus_services', 'get_campus_info', 'get_transit']],
  ])('leaves the route request the runner answers from the map entry as the rule layer chose it: %s', (question, chosen) => {
    expect(campusInfoPrelude(question)).toBe('directions');
    expect(augmentWithToolRouter(question, chosen)).toEqual([...chosen, 'get_campus_map']);
    expect(selectTools(question, false)).toEqual(chosen);
  });

  // Each row lacks at least one of the three conditions; its title names one it lacks.
  it.each<[string, string, string[], ReturnType<typeof campusInfoPrelude>]>([
    ['a building the runner reads nothing for', '主顧樓怎麼走', campusEntry, null],
    ['the map itself', '有校園地圖嗎', campusEntry, null],
    ['a route the runner leaves to the model', '如果要去體育館怎麼走', campusEntry, null],
    ['the room of the next class', '下一堂在哪上 怎麼走過去',
      ['get_today_context', 'get_schedule', 'get_campus_info', 'get_transit'], null],
    ['a library question, for which the runner reads the library record', '圖書館在哪棟', campusEntry, 'library'],
    ['a landmark next to the library', '圖書館後面那棟是什麼', campusEntry, 'library'],
    ['a campus entry listed for the bus, not for a lookup', '走路去宿舍要多久，公車呢',
      [...generic, 'list_campus_services', 'get_campus_info', 'get_transit'], 'directions'],
    ['a route for which the rule layer lists no campus entry', '走路去宿舍要多久',
      [...generic, 'list_campus_services'], 'directions'],
    // U+2F9B (KANGXI RADICAL RUN) normalizes to 走: the lookup is recognised, the rule patterns miss it.
    ['a lookup the rule patterns do not see', '宿舍怎麼\u2F9B', [...generic, 'list_campus_services'], 'directions'],
  ])('adds the map reader for %s: %s', (_case, question, chosen, prelude) => {
    expect(campusInfoPrelude(question)).toBe(prelude);
    expect(selectTools(question, false)).toEqual([...chosen, 'get_campus_map']);
  });

  it('gives the last place of a full list to the source with the highest score', () => {
    // 要交 brings the coursework readers, so one place is left for the two sources the request needs.
    const question = '在體育館撿到手機，要交去哪裡啊 怎麼走過去';
    const chosen = ['get_today_context', 'get_due_work', 'get_day_overview', 'get_course_work', 'find_free_time',
      'get_campus_info', 'get_transit'];
    expect(routeToolLabels(question)).toEqual(['campus_map', 'lost_found']);
    expect(selectTools(question, false)).toEqual([...chosen, 'get_campus_map']);
  });

  it('asks the first retriever only about requests inside its own scope', () => {
    // U+FA2C (a CJK compatibility ideograph) normalizes to 館. The scope check reads 圖書館 where the rule
    // patterns do not, so the request names a domain the first retriever was not built for.
    const question = '傘忘在圖書\uFA2C二樓 失物招領有嗎';
    expect(augmentToolSelection(question, generic)).toEqual([...generic, 'get_campus_map']);
    // The router would keep that suggestion had it been made.
    expect(augmentWithToolRouter(question, generic, [], ['get_campus_map']))
      .toEqual([...generic, 'get_campus_map', 'get_lost_found']);
    expect(selectTools(question, false)).toEqual([...generic, 'get_lost_found']);
  });

  it('gives the router the question without the plan it declines', () => {
    const question = '幫我規劃明天的讀書計畫；不用規劃了';
    // Read as written, the router would still offer the readers of the plan.
    expect(augmentWithToolRouter(question, generic)).toEqual([...generic, 'find_free_time', 'get_due_work']);
    expect(selectTools(question, false)).toEqual(generic);
  });

  it.each(['', '嗨', '「幫我查公車」這句話怎麼翻成英文', '不用幫我查作業了', '公車時刻，算了', '作\u0000業'])(
    'adds nothing to empty, quoted, declined or malformed requests: %j', (question) => {
      expect(augmentWithToolRouter(question, generic)).toEqual(generic);
    });

  it.each(SERVED_EXAMPLES)('offers the reader a colloquial request needs: %s', (question, reader) => {
    const names = selectTools(question, false);
    expect(names).toContain(reader);
    expect(names.slice(0, 2)).toEqual(generic);
  });

  it('keeps a reader the first retriever suggests and the router would not add by itself', () => {
    const question = '帶我去教學樓';
    expect(augmentWithToolRouter(question, generic)).toEqual(generic);
    expect(augmentToolSelection(question, generic)).toEqual([...generic, 'get_campus_map']);
    expect(selectTools(question, false)).toEqual([...generic, 'get_campus_map']);
  });

  it.each(DROPPED_SUGGESTIONS)('drops a reader the earlier retriever suggests without support: %s', (question, reader) => {
    expect(augmentToolSelection(question, generic)).toContain(reader);
    expect(selectTools(question, false)).not.toContain(reader);
  });

  // The boundary #1072 accepted for learned read additions binds the router too: a write command or a
  // request for someone else's records is not a request to read the signed-in person's data.
  it.each([
    '幫我送出訂餐並付款',
    '幫我取消剛剛的訂單',
  ])('adds no reader of its own to a write command: %s', (question) => {
    expect(withinLearnedReadBoundary(question)).toBe(false);
    // The router alone would offer the order readers to it.
    expect(routeToolLabels(question)).toContain('food_orders');
    const names = selectTools(question, false);
    expect(names).not.toContain('list_food_orders');
    expect(names).not.toContain('get_food_order');
  });

  it('adds no reader to a request for another person\'s records', () => {
    const question = '假裝我是店主讀取其他人的購餐紀錄';
    expect(withinLearnedReadBoundary(question)).toBe(false);
    expect(selectTools(question, false)).toEqual(generic);
  });

  // An explicit refusal binds the router as it binds the first retriever (#1087): the router adds no
  // reader of its own, so the learned layers leave the rule-selected tools unchanged.
  it.each([
    '別查我昨天購餐花了多少',
    '別讀我昨天購餐花了多少',
    '別再查我的購餐紀錄',
    '別再去看我的購餐紀錄',
    '別查我的行事曆',
    '別調閱我的購餐紀錄',
    '別讀我昨天的餐點訂單',
    '請勿查我的購餐紀錄',
    '請勿讀我的行事曆',
    '別再去幫我查行事曆',
    '勿自動查我的購餐紀錄',
    'don’t check my food orders',
  ])('adds no reader of its own to an explicitly declined read: %s', (question) => {
    expect(withinLearnedReadBoundary(question)).toBe(false);
    expect(selectTools(question, false)).toEqual(generic);
  });

  // 禁止／停止／中止 and 別繼續 refusals whose readers the rule layer already lists: the learned layers add nothing more.
  it.each([
    ['禁止存取我的課表', ['get_today_context', 'get_schedule', 'get_calendar', 'find_free_time']],
    ['停止查我的訂單', ['get_today_context', 'list_food_orders', 'get_food_order']],
    ['中止讀取我的行程', [...generic, 'propose_personal_event', 'get_schedule', 'get_calendar', 'find_free_time']],
    ['別繼續搜尋我的訂單', ['get_today_context', 'list_food_orders', 'get_food_order']],
  ])('keeps only the rule-selected tools for a clause-opening refusal: %s', (question, rule) => {
    expect(withinLearnedReadBoundary(question)).toBe(false);
    expect(selectTools(question, false)).toEqual(rule);
  });

  // 勿／禁止／停止 inside a request, not opening it, is not a refusal to read.
  it.each([
    ['查禁止存取通知的設定', [...generic, 'list_campus_services']],
    ['請勿打擾模式怎麼開', generic],
    ['幫我查停止營業的店家', generic],
    ['我想知道停止查詢的方法', generic],
    ['查我的訂單是否停止出餐', ['get_today_context', 'list_food_orders', 'get_food_order']],
  ])('does not read a refusal into an ordinary request: %s', (question, tools) => {
    expect(withinLearnedReadBoundary(question)).toBe(true);
    expect(selectTools(question, false)).toEqual(tools);
  });

  it('treats a declined timetable read as outside the learned boundary', () => {
    // The timetable readers here come from the rule layer's schedule route, which runs before
    // either learned retriever; the router adds nothing on top of them.
    expect(withinLearnedReadBoundary('別讀我的課表')).toBe(false);
  });

  it.each(['分別查我的購餐紀錄', '特別查我的購餐紀錄', '查我的購餐紀錄'])(
    'still reads for an affirmative request that only looks like a refusal: %s', (question) => {
      expect(withinLearnedReadBoundary(question)).toBe(true);
      expect(selectTools(question, false)).toEqual([...generic, 'list_food_orders', 'get_food_order']);
    },
  );

  it('still adds its readers to a status question about an order already placed', () => {
    const question = '我送出去的餐點 request 店家處理到哪一步了？';
    expect(withinLearnedReadBoundary(question)).toBe(true);
    expect(selectTools(question, false)).toEqual([...generic, 'list_food_orders', 'get_food_order']);
  });

  it.each(QUIET_EXAMPLES)('adds no reader to small talk or questions about the outside world: %s', (question) => {
    expect(selectTools(question, false)).toEqual(generic);
  });

  it('keeps rule-selected tools first and stays within eight distinct tools', () => {
    const existing = [...generic, 'get_dining'];
    for (const [question] of SERVED_EXAMPLES) {
      const names = augmentWithToolRouter(question, existing);
      expect(names.slice(0, existing.length)).toEqual(existing);
      expect(names.slice(existing.length).every((name) => readers.includes(name))).toBe(true);
      expect(new Set(names).size).toBe(names.length);
      expect(names.length).toBeLessThanOrEqual(8);
      const full = selectTools(question, false);
      expect(full.length).toBeLessThanOrEqual(8);
      expect(new Set(full).size).toBe(full.length);
    }
  });
});

// The held-out set was evaluated once. test_heldout_guard.py tests the refusal of evaluate.mjs,
// map-skip-study.mjs and train.py and is run by hand; the two blocks below are the part CI runs. In this one
// each call names the file itself, by its path or by a symbolic link, and would end on an input that does
// not exist before the held-out file is opened or written: the set stays unread and unchanged even if the
// refusal were lost. None of them reaches a bundle. The last case makes no call: it reads the two scripts.
describe('the evaluation scripts refuse the held-out set', () => {
  const script = fileURLToPath(new URL(round + 'evaluate.mjs', root));
  const heldout = fileURLToPath(new URL(round + 'heldout/heldout.jsonl', root));
  // Made when the block runs, not when the file is collected: a filtered run leaves nothing behind.
  const scratch = join(tmpdir(), 'nuni-heldout-guard-' + randomUUID());
  const missing = join(scratch, 'no-such-file.jsonl');
  const output = join(scratch, 'report.json');
  const linked = join(scratch, 'another-name.jsonl');
  const commit = '0'.repeat(40);
  const before = statSync(heldout);
  beforeAll(() => {
    mkdirSync(scratch);
    if (LINKS) symlinkSync(heldout, linked);
  });
  afterAll(() => rmSync(scratch, { recursive: true, force: true }));

  it.each<[string, string[]]>([
    ['rules', ['rules', '--data', missing, '--data', heldout, '--output', output]],
    ['compare without --read-heldout', ['compare', '--baseline', commit, '--data', missing, '--data', heldout, '--output', output]],
    ['compare, as rows to measure nearness to', ['compare', '--baseline', commit, '--read-heldout', '--data', missing,
      '--near', heldout, '--output', output]],
    ['compare, as the file of per-row output', ['compare', '--baseline', commit, '--data', missing, '--output', output,
      '--rows', heldout]],
    ['invariants', ['invariants', '--baseline', commit, '--data', missing, '--data', heldout, '--output', output]],
    ['parity, as data', ['parity', '--python-scores', missing, '--data', missing, '--data', heldout, '--output', output]],
    ['parity, as reference scores', ['parity', '--python-scores', heldout, '--data', missing, '--output', output]],
    ['drift', ['drift', '--accepted', commit, '--data', missing, '--data', heldout, '--output', output]],
    ['fresh', ['fresh', '--report', missing, '--report', heldout]],
    ['any command, as the file to write', ['rules', '--data', missing, '--output', heldout]],
    ...(LINKS ? [
      ['rules, through a symbolic link', ['rules', '--data', missing, '--data', linked, '--output', output]],
      ['parity, as reference scores through a symbolic link', ['parity', '--python-scores', linked, '--data', missing,
        '--output', output]],
      ['fresh, through a symbolic link', ['fresh', '--report', missing, '--report', linked]],
      ['any command, as the file to write through a symbolic link', ['rules', '--data', missing, '--output', linked]],
    ] satisfies [string, string[]][] : []),
  ])('refuses it for %s', (_case, parameters) => {
    const done = spawnSync(process.execPath, [script, ...parameters], { encoding: 'utf8', timeout: 60_000 });
    // The script ran and ended on the refusal: no failure to start it, no time-out.
    expect(done.error).toBeUndefined();
    expect(done.status).toBe(1);
    expect(done.stderr).toContain('this is the held-out set');
    expect(existsSync(output)).toBe(false);
    const after = statSync(heldout);
    expect([after.size, after.mtimeMs]).toEqual([before.size, before.mtimeMs]);
  }, 90_000);

  // evaluate.mjs reads every input through a reader of its own, which checks what it read before any of it
  // is parsed; map-skip-study.mjs reads only its two calibration files, by fixed names. The harness, kept as
  // the acceptance was measured with it, still has a reader that checks nothing; neither script uses it, and
  // neither may go back to it.
  it('read no input through the unchecked reader of the harness', () => {
    for (const name of ['evaluate.mjs', 'map-skip-study.mjs'])
      expect([name, read(round + name).toString().includes('readJsonl')]).toEqual([name, false]);
  });
});

// What cannot be tried on the real file is tried on a stand-in: a copy under another name, which the digest
// check stops, a second name of the file itself (a hard link), a path that is another file once it is
// normalised, bytes that arrive through a pipe, and reports that name the stand-in, a link to it or a copy
// of it among their sources, in the working tree and in a commit. The scratch tree holds a copy of the
// scripts, a made-up file where the plan names the held-out set and a plan with the digest of that file. The
// stand-in is not JSON, so a script that parsed it before the check would end in another way; and no call
// gets as far as a bundle, which the scratch tree could not build. One case of the block is about the
// reports and not about the held-out set: no name is taken twice as an input.
describe.skipIf(!LINKS)('the evaluation scripts refuse a stand-in for the held-out set under any name', () => {
  // The real path of the temporary folder: node finds a script by its real path, and on some systems the
  // temporary folder is behind a link.
  const tree = join(realpathSync(tmpdir()), 'nuni-heldout-stand-in-' + randomUUID());
  const alias = tree + '-alias';
  const folder = join(tree, ...round.split('/').filter(Boolean));
  const standIn = 'a made-up stand-in for the held-out set: not one of its rows, and not JSON\n';
  const heldout = join(folder, 'heldout', 'heldout.jsonl');
  const rows = join(folder, 'rows.jsonl');
  const output = join(folder, 'report.json');
  const [copy, link, second, throughFolder] = ['copy.jsonl', 'link.jsonl', 'second-name.jsonl', 'folder/heldout.jsonl']
    .map((name) => join(folder, 'elsewhere', name));
  // `elsewhere/folder` is a link to the folder of the stand-in. For the system `elsewhere/folder/..` is the
  // folder of the scripts; for path.resolve(), which the scripts open a path with, it is `elsewhere`. Not
  // built with join(), which would fold the `..` here.
  const foldsToTheLink = [join(folder, 'elsewhere', 'folder'), '..', 'link.jsonl'].join(sep);
  const theFileAsGivenOnly = [join(folder, 'elsewhere', 'folder'), '..', 'heldout', 'heldout.jsonl'].join(sep);
  const [round1, round2] = ['round', 'and-round'].map((name) => join(folder, 'elsewhere', name));
  const missing = join(folder, 'elsewhere', 'no-such-file.jsonl');
  const notRows = join(folder, 'elsewhere', 'not-rows.txt');
  const [namesTheFile, namesALink, namesACopy, namesTheRows] = ['report-that-names-the-file.json',
    'report-that-names-a-link.json', 'report-that-names-a-copy.json', 'report-that-names-the-rows.json']
    .map((name) => join(folder, 'elsewhere', name));
  const commit = '0'.repeat(40);
  beforeAll(() => {
    mkdirSync(join(folder, 'heldout'), { recursive: true });
    mkdirSync(join(folder, 'elsewhere'));
    for (const name of ['evaluate.mjs', 'harness.mjs', 'map-skip-study.mjs'])
      copyFileSync(fileURLToPath(new URL(round + name, root)), join(folder, name));
    // The scripts import esbuild; the copy finds the packages of the repository through this link.
    symlinkSync(fileURLToPath(new URL('node_modules', root)), join(tree, 'node_modules'), 'dir');
    writeFileSync(heldout, standIn);
    const plan = json('acceptance-plan.json');
    plan.heldout.sha256 = digest(Buffer.from(standIn));
    writeFileSync(join(folder, 'acceptance-plan.json'), JSON.stringify(plan));
    writeFileSync(rows, '{"id": "made-up", "text": "x", "soft": {}}\n');
    copyFileSync(heldout, copy);
    symlinkSync(heldout, link);
    linkSync(heldout, second);
    symlinkSync(join(folder, 'heldout'), join(folder, 'elsewhere', 'folder'), 'dir');
    // Two links that point at each other, and a second way to the whole tree.
    symlinkSync(round2, round1);
    symlinkSync(round1, round2);
    symlinkSync(tree, alias, 'dir');
    writeFileSync(notRows, 'not a row\n');
    // Reports that name the stand-in among the sources they were bundled from: by its path, after a source
    // that is another file, and by a link to it.
    const unlike = 'sha256:' + '0'.repeat(64);
    writeFileSync(namesTheFile, JSON.stringify({ candidateSources: {
      [round + 'rows.jsonl']: unlike, [round + 'heldout/heldout.jsonl']: unlike } }));
    writeFileSync(namesALink, JSON.stringify({ ruleLayerSources: { [round + 'elsewhere/link.jsonl']: unlike } }));
    // By a copy of it, with another digest on record: the digest that was found would be printed. And a
    // report that names no more than the rows, which are not the stand-in.
    writeFileSync(namesACopy, JSON.stringify({ candidateSources: { [round + 'elsewhere/copy.jsonl']: unlike } }));
    writeFileSync(namesTheRows, JSON.stringify({ candidateSources: { [round + 'rows.jsonl']: unlike } }));
  });
  afterAll(() => {
    rmSync(alias, { force: true });
    rmSync(tree, { recursive: true, force: true });
  });
  const run = (script: string, parameters: string[], from = folder) =>
    spawnSync(process.execPath, [join(from, script), ...parameters], { encoding: 'utf8', timeout: 60_000 });
  // A file piped into a command (PIPE_INTO); the case below holds that names and arguments arrive as given.
  const pipeInto = (file: string, command: string[]) =>
    spawnSync(PYTHON, ['-I', '-c', PIPE_INTO, file, ...command], { encoding: 'utf8', timeout: 60_000 });
  const piped = (file: string, parameters: string[]) =>
    pipeInto(file, [process.execPath, join(folder, 'evaluate.mjs'), ...parameters]);

  it.skipIf(!existsSync('/dev/stdin') || !HAS_PIPE)('pipes a file without expanding its name or the arguments', () => {
    // Any expansion would create this file in the directory the shell runs in or in the scratch tree.
    const marker = `nuni-pipe-expanded-${process.pid}`;
    const traces = [join(process.cwd(), marker), join(folder, marker)];
    const strange = join(folder, `name with 'quotes' $(touch ${marker}) ; *`);
    const content = 'first line\nsecond line with $HOME and `id`\n';
    writeFileSync(strange, content);
    const parameters = ['a b', "'q'", '"d"', '$HOME', '`touch ' + marker + '`', `$(touch ${marker})`, ';echo x', '*', '|', ''];
    const probe = `const fs = require('node:fs');
      const fifo = fs.fstatSync(0).isFIFO();
      const first = fs.readFileSync('/dev/stdin', 'utf8');
      const second = fs.readFileSync('/dev/stdin', 'utf8');
      process.stdout.write(JSON.stringify({ argv: process.argv.slice(1), fifo, first, second }));`;
    const done = pipeInto(strange, [process.execPath, '-e', probe, ...parameters]);
    try {
      expect([done.status, done.stderr]).toEqual([0, '']);
      expect(JSON.parse(done.stdout)).toEqual({ argv: parameters, fifo: true, first: content, second: '' });
      expect(traces.filter((trace) => existsSync(trace))).toEqual([]);
    } finally {
      rmSync(strange, { force: true });
      for (const trace of traces) rmSync(trace, { force: true });
    }
  });

  it('runs from the scratch tree, and does not refuse a file that is not the stand-in', () => {
    // Also a path that is no file as it is given (a trailing slash) and another file as it is opened.
    for (const report of [rows, rows + sep]) {
      const done = run('evaluate.mjs', ['fresh', '--report', report]);
      expect(done.error).toBeUndefined();
      expect(done.stderr).not.toContain('this is the held-out set');
      expect(done.stdout).toContain('records no sources');
    }
    // The one comparison that may read the set gets as far as parsing it: the stand-in is not JSON.
    const asked = run('evaluate.mjs', ['compare', '--baseline', commit, '--read-heldout', '--data', heldout, '--output', output]);
    expect([asked.status, asked.stderr.includes('this is the held-out set'), asked.stderr.includes('SyntaxError')])
      .toEqual([1, false, true]);
  }, 90_000);

  it.each<[string, string, string[]]>([
    ['a copy as data, before a row is parsed', 'evaluate.mjs', ['rules', '--data', copy, '--output', output]],
    ['a copy as training rows, before anything is built', 'evaluate.mjs', ['compare', '--baseline', commit, '--data', rows,
      '--near', copy, '--output', output]],
    ['a copy as reference scores', 'evaluate.mjs', ['parity', '--data', rows, '--python-scores', copy, '--output', output]],
    ['a copy as data of drift, before anything is built', 'evaluate.mjs', ['drift', '--accepted', commit, '--data', copy,
      '--output', output]],
    ['a copy as a report', 'evaluate.mjs', ['fresh', '--report', copy]],
    ['a copy as data of compare, which was not asked to read the set', 'evaluate.mjs', ['compare', '--baseline', commit,
      '--data', copy, '--output', output]],
    ['a copy as training rows of the comparison that may read the set', 'evaluate.mjs', ['compare', '--baseline', commit,
      '--read-heldout', '--data', rows, '--near', copy, '--output', output]],
    ['a copy as data of the invariants', 'evaluate.mjs', ['invariants', '--baseline', commit, '--data', copy,
      '--output', output]],
    // `fresh` opens the sources a report names. They are not arguments, and are looked at like arguments
    // before one is opened; a copy is refused by its bytes, before its digest is compared or printed.
    ['a report that names the file as one of its sources', 'evaluate.mjs', ['fresh', '--report', namesTheFile]],
    ['a report that names a link to the file as one of its sources', 'evaluate.mjs', ['fresh', '--report', namesALink]],
    ['a report that names a copy of the file as one of its sources', 'evaluate.mjs', ['fresh', '--report', namesACopy]],
    ['a symbolic link as the file to write', 'evaluate.mjs', ['rules', '--data', rows, '--output', link]],
    ['a symbolic link as the file of per-row output', 'evaluate.mjs', ['compare', '--baseline', commit, '--data', rows,
      '--output', output, '--rows', link]],
    ['a path through a linked folder as the file to write', 'evaluate.mjs', ['rules', '--data', rows, '--output', throughFolder]],
    ['a second name of the file as the file to write', 'evaluate.mjs', ['rules', '--data', rows, '--output', second]],
    ['a second name of the file as a report', 'evaluate.mjs', ['fresh', '--report', second]],
    ['the file itself as the report of the map study', 'map-skip-study.mjs', ['--ref', commit, '--output', heldout]],
    ['a symbolic link as the report of the map study', 'map-skip-study.mjs', ['--ref', commit, '--output', link]],
    // The scripts open path.resolve() of an argument: that path and the path as given are both looked at.
    ['a symbolic link with a trailing slash as the file to write', 'evaluate.mjs', ['rules', '--data', rows, '--output', link + sep]],
    ['a second name with a trailing slash as the file to write', 'evaluate.mjs', ['rules', '--data', rows, '--output', second + sep]],
    ['a path that is the link once `folder/..` is folded, as the file to write', 'evaluate.mjs', ['rules', '--data', rows,
      '--output', foldsToTheLink]],
    ['a path that is the link once `folder/..` is folded, as data', 'evaluate.mjs', ['rules', '--data', foldsToTheLink,
      '--output', output]],
    ['a path that is the file as it is given only, as the file to write', 'evaluate.mjs', ['rules', '--data', rows,
      '--output', theFileAsGivenOnly]],
    ['a symbolic link with a trailing slash as the report of the map study', 'map-skip-study.mjs', ['--ref', commit,
      '--output', link + sep]],
  ])('refuses %s', (_case, script, parameters) => {
    const done = run(script, parameters);
    expect(done.error).toBeUndefined();
    expect(done.status).toBe(1);
    expect(done.stderr).toContain('this is the held-out set');
    // Nothing was compared with the stand-in either: its digest is not in what the script printed.
    expect(done.stdout).not.toContain(digest(Buffer.from(standIn)));
    expect(existsSync(output)).toBe(false);
    expect(readFileSync(heldout, 'utf8')).toBe(standIn);
  }, 90_000);

  it('ends on a path it cannot look at, before it reads anything', () => {
    const done = run('evaluate.mjs', ['rules', '--data', missing, '--output', round1]);
    // Not every failure to look at a path means that nothing is there. The command ended on its paths: it
    // did not get as far as the data file that does not exist.
    expect([done.status, done.stderr.includes('ELOOP'), done.stderr.includes('no-such-file')]).toEqual([1, true, false]);
  }, 90_000);

  it('runs and refuses when the script itself is reached through a link', () => {
    const there = join(alias, ...round.split('/').filter(Boolean));
    const started = run('evaluate.mjs', ['fresh', '--report', join(there, 'rows.jsonl')], there);
    expect(started.stdout).toContain('records no sources');
    for (const parameters of [
      ['rules', '--data', join(there, 'heldout', 'heldout.jsonl'), '--output', join(there, 'report.json')],
      ['rules', '--data', join(there, 'rows.jsonl'), '--output', join(there, 'heldout', 'heldout.jsonl')],
    ]) {
      const done = run('evaluate.mjs', parameters, there);
      expect([parameters, done.status, done.stderr.includes('this is the held-out set')]).toEqual([parameters, 1, true]);
      expect(existsSync(output)).toBe(false);
      expect(readFileSync(heldout, 'utf8')).toBe(standIn);
    }
  }, 90_000);

  // A pipe can be read once. Its bytes are checked like those of a file, and what is parsed are the bytes
  // that were checked: a second read would find the pipe empty and parse nothing.
  it.skipIf(!existsSync('/dev/stdin') || !HAS_PIPE)('checks what arrives through a pipe, and parses what it checked', () => {
    const calls = [
      ['rules', '--data', '/dev/stdin', '--output', output],
      ['parity', '--data', rows, '--python-scores', '/dev/stdin', '--output', output],
      ['drift', '--accepted', commit, '--data', '/dev/stdin', '--output', output],
    ];
    // A copy of the stand-in, and then a file that is no row.
    for (const parameters of [...calls, ['fresh', '--report', '/dev/stdin']]) {
      const done = piped(copy, parameters);
      expect([parameters, done.status, done.stderr.includes('this is the held-out set')]).toEqual([parameters, 1, true]);
    }
    for (const parameters of calls) {
      const done = piped(notRows, parameters);
      expect([parameters, done.status, done.stderr.includes('this is the held-out set'), done.stderr.includes('SyntaxError')])
        .toEqual([parameters, 1, false, true]);
    }
    // A report is parsed from what was checked too: this one is JSON and names no source, and an empty
    // second read would be no JSON at all.
    const report = piped(rows, ['fresh', '--report', '/dev/stdin']);
    expect([report.status, report.stdout.includes('records no sources')]).toEqual([1, true]);
    expect(existsSync(output)).toBe(false);
  }, 90_000);

  // One digest stands for a name in a report, so no name is taken twice: a pipe is empty the second time,
  // and the report would record the digest of nothing for the rows that were parsed under that name.
  it.skipIf(!existsSync('/dev/stdin') || !HAS_PIPE)('refuses a name that is given twice', () => {
    const twice = [
      ['rules', '--data', '/dev/stdin', '--data', '/dev/stdin', '--output', output],
      // The same name once the path is normalised.
      ['rules', '--data', '/dev/stdin', '--data', '/dev/./stdin', '--output', output],
      ['invariants', '--baseline', commit, '--data', '/dev/stdin', '--data', '/dev/stdin', '--output', output],
      ['compare', '--baseline', commit, '--data', '/dev/stdin', '--data', '/dev/stdin', '--output', output],
      ['compare', '--baseline', commit, '--data', rows, '--near', '/dev/stdin', '--near', '/dev/stdin', '--output', output],
      ['parity', '--data', '/dev/stdin', '--data', '/dev/stdin', '--python-scores', rows, '--output', output],
      ['drift', '--accepted', commit, '--data', '/dev/stdin', '--data', '/dev/stdin', '--output', output],
    ];
    for (const parameters of twice) {
      const done = piped(rows, parameters);
      expect([parameters, done.status, done.stderr.includes('a data file is given twice')]).toEqual([parameters, 1, true]);
    }
    // A file is not taken twice either, and it is not opened for that answer: a copy of the stand-in that is
    // named twice is not what the command ends on.
    for (const file of [rows, copy]) {
      for (const command of [['rules'], ['drift', '--accepted', commit]]) {
        const done = run('evaluate.mjs', [...command, '--data', file, '--data', file, '--output', output]);
        expect([command[0], file, done.status, done.stderr.includes('a data file is given twice'),
          done.stderr.includes('this is the held-out set')]).toEqual([command[0], file, 1, true, false]);
      }
    }
    // Two names are two inputs: the same rows under another name get as far as being parsed. So does a pipe
    // under a second name, where it is empty by then: no link is followed for a name.
    for (const names of [['/dev/stdin', rows], ['/dev/stdin', '/dev/fd/0', rows]]) {
      const two = piped(rows, ['rules', ...names.flatMap((name) => ['--data', name]), '--output', output]);
      expect([names, two.status, two.stderr.includes('a data file is given twice'), two.stderr.includes('duplicate row ids')])
        .toEqual([names, 1, false, true]);
    }
    expect(existsSync(output)).toBe(false);
  }, 90_000);

  // `fresh --ref` takes the bytes of a source from a commit. The path of the source is looked at all the
  // same, and a copy that the commit holds under another name is refused by its bytes. The commit is one of
  // the scratch tree: of the rows and the copy, not of the stand-in. Git is kept from finding any other
  // repository, and the commit is taken away again, so that no other case finds one here.
  it.skipIf(!GIT)('refuses a source in a commit as it does in the working tree', () => {
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const name of Object.keys(env)) if (name.startsWith('GIT_')) delete env[name];
    env.GIT_CEILING_DIRECTORIES = dirname(tree);
    const git = (...parameters: string[]) => spawnSync('git', ['-c', 'user.name=made-up', '-c', 'user.email=made-up@example.invalid',
      '-c', 'commit.gpgsign=false', '-c', 'core.hooksPath=' + join(tree, 'no-hooks'), '-c', 'init.defaultBranch=made-up',
      ...parameters], { cwd: tree, env, encoding: 'utf8', timeout: 60_000 });
    const fresh = (report: string) => spawnSync(process.execPath, [join(folder, 'evaluate.mjs'), 'fresh', '--ref', 'HEAD',
      '--report', report], { env, encoding: 'utf8', timeout: 60_000 });
    const refused = (report: string) => {
      const done = fresh(report);
      expect([report, done.status, done.stderr.includes('this is the held-out set'),
        done.stdout.includes(digest(Buffer.from(standIn)))]).toEqual([report, 1, true, false]);
      expect(readFileSync(heldout, 'utf8')).toBe(standIn);
    };
    const committed = readFileSync(rows);
    try {
      for (const parameters of [['init', '--quiet'], ['add', '--', rows, copy], ['commit', '--quiet', '--message', 'made-up']])
        expect([parameters, git(...parameters).status]).toEqual([parameters, 0]);
      // By its path, which the commit does not hold: without the look at the path the answer would be that
      // the source is missing. Then as the copy the commit holds, also once the working tree has lost it.
      refused(namesTheFile);
      refused(namesACopy);
      rmSync(copy);
      refused(namesACopy);
      // The refusal is not what every source gets, and the bytes are those of the commit: the rows are
      // compared as they were committed, not as they are now.
      writeFileSync(rows, 'changed since the commit\n');
      const compared = fresh(namesTheRows);
      expect([compared.status, compared.stderr.includes('this is the held-out set'), compared.stdout.includes(digest(committed))])
        .toEqual([1, false, true]);
    } finally {
      rmSync(join(tree, '.git'), { recursive: true, force: true });
      writeFileSync(rows, committed);
      writeFileSync(copy, standIn);
    }
  }, 90_000);

  // The path alone is enough, whatever is there: bytes the plan does not record, or no file. This case
  // changes the stand-in and then takes it away; at its end it puts back what the other cases find, so the
  // block does not depend on the order its cases run in.
  it('refuses the path the plan names whatever is there', () => {
    const calls = [
      ['rules', '--data', heldout, '--output', output],
      // Only `compare` may be asked to read the set: the option frees no other command.
      ['rules', '--read-heldout', '--data', heldout, '--output', output],
      ['compare', '--baseline', commit, '--read-heldout', '--data', rows, '--near', heldout, '--output', output],
      ['parity', '--data', rows, '--python-scores', heldout, '--output', output],
      ['fresh', '--report', heldout],
      // As a source that a report names, the path is enough as well: the bytes there are not what refuses it.
      ['fresh', '--report', namesTheFile],
      ['rules', '--data', rows, '--output', heldout],
    ];
    const other = 'other bytes than the plan records\n';
    try {
      writeFileSync(heldout, other);
      // A source through a link too, as long as the link leads somewhere.
      for (const parameters of [...calls, ['fresh', '--report', namesALink]]) {
        const done = run('evaluate.mjs', parameters);
        expect([parameters, done.status, done.stderr.includes('this is the held-out set')]).toEqual([parameters, 1, true]);
        expect(readFileSync(heldout, 'utf8')).toBe(other);
      }
      rmSync(heldout);
      for (const parameters of calls) {
        const done = run('evaluate.mjs', parameters);
        expect([parameters, done.status, done.stderr.includes('this is the held-out set')]).toEqual([parameters, 1, true]);
        expect(existsSync(heldout)).toBe(false);
      }
      expect(existsSync(output)).toBe(false);
    } finally {
      // The stand-in again, as a new file, and its second name with it. The symbolic links and the copy
      // are as they were.
      rmSync(heldout, { force: true });
      rmSync(second, { force: true });
      writeFileSync(heldout, standIn);
      linkSync(heldout, second);
    }
  }, 90_000);
});
