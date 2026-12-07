// @vitest-environment node
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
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
import { augmentToolSelection } from './toolRetrieval';
import { campusInfoPrelude, personalSlotSelect, scheduleIntent, selectTools, studyPlanSelect } from './tools';

const root = new URL('../../../../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root));
const digest = (value: Uint8Array) => 'sha256:' + createHash('sha256').update(value).digest('hex');
const round = 'scripts/agent-distillation/retrieval-v5/';
const modelPath = 'apps/web/src/lib/nuni/assistantV2/toolRouterModel.json';
const json = (path: string) => JSON.parse(read(round + path).toString());
const jsonl = (path: string) => read(round + path).toString().split('\n').filter(Boolean).map((line) => JSON.parse(line));
const labelIds = Object.keys(TOOL_ROUTER_DOMAINS);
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
// A row that a later edit of the rule layer moves is named here with its new selection, once
// `evaluate.mjs drift` has shown what the edit does on the training and calibration rows (README,
// 規則層再改動時). The record of the re-check and the list above stay as they are.
const MOVED_SINCE_THE_RECHECK: Record<string, string[]> = {};
const RULE_LAYER_MOVED_A_ROW = 'selectTools() no longer gives the recorded selection for a row of the sample. ' +
  'If the rule layer was edited, run `node evaluate.mjs drift` (scripts/agent-distillation/retrieval-v5/README.md, ' +
  '規則層再改動時) to see what the edit does to the accepted model on the training and calibration rows, and ' +
  'only then name the row, with its new selection, in MOVED_SINCE_THE_RECHECK';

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

  it('reproduces the reference scores and what the router decides of the selection on a validation sample', () => {
    const texts = new Map([...jsonl('data/validation.jsonl'), ...jsonl('data/shift.jsonl')]
      .map((row) => [row.id, row.text as string]));
    const sample = jsonl('reports/parity-sample.jsonl') as {
      id: string; logits: Record<string, number>; need: number | null; labels: string[]; question?: string;
      eligible: boolean; rule: string[]; skip: (keyof typeof TOOL_ROUTER_DOMAINS)[]; suggested: string[]; final: string[];
    }[];
    expect(sample.length).toBeGreaterThanOrEqual(400);
    const moved: Record<string, string[]> = { ...MOVED_BY_MAIN, ...MOVED_SINCE_THE_RECHECK };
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
      // the router: this line is the tripwire that says the measured rows have moved.
      expect([expected.id, selectTools(text, false, 'pu')], RULE_LAYER_MOVED_A_ROW)
        .toEqual([expected.id, moved[expected.id] ?? expected.final]);
      if (expected.eligible) asked += 1;
    }
    // The first list names the sample rows that the re-check lists as changed by main, all of them and no
    // other; every named row is a row of the sample.
    const changed = new Set<string>(json('reports/merged-main/drift.json').total.selectionChangedIds);
    const ids = sample.map((row) => row.id);
    expect(ids.filter((id) => changed.has(id)).sort()).toEqual(Object.keys(MOVED_BY_MAIN).sort());
    expect(Object.keys(moved).filter((id) => !ids.includes(id))).toEqual([]);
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
  const accepted = 'c7b94826a1d22cb1caf259a341c596ae9ef98ac0';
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

  it('names the rows main moved, those the router is newly asked about and the tools they are no longer offered', () => {
    type Tools = Record<string, { rows: number; byTeacherAction: Record<string, number> }>;
    type Counts = { selectionChanged: number; selectionChangedIds: string[]; routerNewlyConsulted: number;
      routerNewlyConsultedIds: string[]; routerNewlyConsultedWithAdditions: number;
      toolsNoLongerOffered: Tools; toolsNewlyOffered: Tools };
    const drift = merged('drift.json') as { format: string; files: Record<string, Counts>; total: Counts };
    expect(drift.format).toBe('nuni-retrieval-v5-drift-v2');
    const files = Object.values(drift.files);
    const sum = (values: number[]) => values.reduce((left, right) => left + right, 0);
    for (const counts of [drift.total, ...files]) {
      expect(counts.selectionChangedIds).toHaveLength(counts.selectionChanged);
      expect(counts.routerNewlyConsultedIds).toHaveLength(counts.routerNewlyConsulted);
      expect(counts.routerNewlyConsultedWithAdditions).toBeLessThanOrEqual(counts.routerNewlyConsulted);
      for (const tools of [counts.toolsNoLongerOffered, counts.toolsNewlyOffered])
        for (const [tool, count] of Object.entries(tools))
          expect([tool, sum(Object.values(count.byTeacherAction))]).toEqual([tool, count.rows]);
    }
    expect(files.flatMap((counts) => counts.selectionChangedIds).sort()).toEqual([...drift.total.selectionChangedIds].sort());
    expect(new Set(drift.total.selectionChangedIds).size).toBe(drift.total.selectionChanged);
    expect(files.flatMap((counts) => counts.routerNewlyConsultedIds).sort())
      .toEqual([...drift.total.routerNewlyConsultedIds].sort());
    expect(sum(files.map((counts) => counts.routerNewlyConsultedWithAdditions)))
      .toBe(drift.total.routerNewlyConsultedWithAdditions);
    // The figures the README quotes (驗收之後 and 已知限制). The proposal cards main's rule layer withdrew
    // are no reader of the router, so the plan's gates do not count them; they are counted here.
    expect([drift.total.routerNewlyConsulted, drift.total.routerNewlyConsultedWithAdditions]).toEqual([22, 13]);
    expect(drift.total.toolsNoLongerOffered.propose_personal_event).toEqual({
      byTeacherAction: { create_event: 5, none: 117, other_write: 5, study_plan: 7 }, rows: 134,
    });
    expect(drift.total.toolsNoLongerOffered.propose_study_plan.rows).toBe(23);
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

// The held-out set was evaluated once. test_heldout_guard.py tests the refusal of both tools and is run by
// hand; this block is the part CI runs. Every call names a file that does not exist before the held-out
// set, so the set would stay unread even if the refusal were lost, and none of them reaches a bundle.
describe('the evaluation script refuses the held-out set', () => {
  const script = fileURLToPath(new URL(round + 'evaluate.mjs', root));
  const heldout = fileURLToPath(new URL(round + 'heldout/heldout.jsonl', root));
  const scratch = mkdtempSync(join(tmpdir(), 'nuni-heldout-guard-'));
  const missing = join(scratch, 'no-such-file.jsonl');
  const output = join(scratch, 'report.json');
  const commit = '0'.repeat(40);
  const before = statSync(heldout);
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
});
