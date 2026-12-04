import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, writeFile, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  labelPredictionMetrics, normalizeDatasetText, readEvaluationDataset, sha256,
  unexpectedAddedTools, validateEvaluationPartitions, verifyBaselineInputs,
  verifyBaselineManifests,
} from './evaluate.mjs';

const row = (split, changes = {}) => ({
  id: `${split}-1`, family: `${split}-family`, text: `${split} 校園查詢`, labels: ['timetable'],
  provenance: 'assistant-authored-synthetic', split, ...changes,
});
const partitions = () => Object.fromEntries(['train', 'validation', 'heldout']
  .map(split => [split, [row(split)]]));
const shellGit = (directory, args, input) => execFileSync('git', args, {
  cwd: directory, input, stdio: ['pipe', 'pipe', 'pipe'],
}).toString('utf8').trim();

async function temporaryDirectory(action) {
  const directory = await mkdtemp(path.join(os.tmpdir(), 'nuni-evaluation-contract-'));
  try { return await action(directory); }
  finally { await rm(directory, { recursive: true, force: true }); }
}

async function withRepository(action) {
  return temporaryDirectory(async directory => {
    const files = {
      'entry.ts': 'export { value } from "./dependency";\n',
      'dependency.ts': 'export const value = 1;\n',
      'package.json': '{"private":true}\n',
      'pnpm-lock.yaml': 'lockfileVersion: "9.0"\n',
      'pnpm-workspace.yaml': 'packages: []\n',
    };
    for (const [name, contents] of Object.entries(files))
      await writeFile(path.join(directory, name), contents);
    shellGit(directory, ['init', '--quiet']);
    shellGit(directory, ['config', 'user.name', 'Evaluation Regression']);
    shellGit(directory, ['config', 'user.email', 'evaluation@example.invalid']);
    shellGit(directory, ['add', '.']);
    shellGit(directory, ['-c', 'commit.gpgsign=false', 'commit', '--quiet', '-m', 'baseline fixture']);
    const baseline = shellGit(directory, ['rev-parse', 'HEAD']);
    await action(directory, baseline);
  });
}

async function inputProof(directory, filename) {
  const bytes = await readFile(path.join(directory, filename));
  return { [filename]: { sha256: sha256(bytes),
    gitBlobSha: shellGit(directory, ['hash-object', '--stdin'], bytes) } };
}

test('dataset normalization matches Unicode letters/numbers, codepoints and NFKC', () => {
  assert.equal(normalizeDatasetText('ＡＡ１🙂空 堂！'), 'aa1空堂');
  assert.equal(normalizeDatasetText('É𝐀𐐀'), 'éa𐐨');
  assert.equal(normalizeDatasetText('I\u0307'), 'i');
});

test('the evaluator rejects reused IDs, normalized text and families across all three splits', () => {
  for (const [field, value, error] of [
    ['id', 'train-1', /duplicate dataset id/],
    ['text', 'ｔｒａｉｎ　校園查詢！', /duplicate normalized text/],
    ['family', 'train-family', /family leaks/],
  ]) {
    const data = partitions();
    data.heldout[0][field] = value;
    assert.throws(() => validateEvaluationPartitions(data), error);
  }
  assert.doesNotThrow(() => validateEvaluationPartitions(partitions()));
});

test('the evaluator rejects invalid targets or misleading production provenance', () => {
  for (const change of [
    { labels: ['execute_order'] }, { labels: ['timetable', 'timetable'] },
    { provenance: 'production-user' }, { split: 'train' }, { text: '🙂' },
  ]) {
    const data = partitions();
    data.heldout[0] = row('heldout', change);
    assert.throws(() => validateEvaluationPartitions(data), /invalid dataset row/);
  }
});

test('dataset files must match model training hashes and row counts before evaluation', async () => {
  await temporaryDirectory(async directory => {
    const data = partitions(), encoded = {};
    for (const split of Object.keys(data)) {
      encoded[split] = data[split].map(value => JSON.stringify(value)).join('\n') + '\n';
      await writeFile(path.join(directory, `${split}.jsonl`), encoded[split]);
    }
    const model = { training: {
      teacher: 'assistant-authored-synthetic', heldoutUsedForTraining: false,
      productionLanguageModelTrained: false,
      trainSha256: sha256(encoded.train), validationSha256: sha256(encoded.validation),
      trainRows: 1, validationRows: 1,
    } };
    const result = await readEvaluationDataset(directory, model);
    assert.equal(result.proof.heldoutSha256, sha256(encoded.heldout));
    assert.equal(result.proof.modelTrainingFingerprintsMatched, true);
    await assert.rejects(readEvaluationDataset(directory, {
      training: { ...model.training, validationRows: 2 },
    }), /validation dataset fingerprint or row count mismatch/);
    // Formatting changes are real content changes even when the parsed row is identical.
    await writeFile(path.join(directory, 'train.jsonl'), encoded.train + '\n');
    await assert.rejects(readEvaluationDataset(directory, model), /train dataset fingerprint or row count mismatch/);
  });
});

test('baseline imported sources must be the exact Git blobs used by the reference', async () => {
  await withRepository(async (directory, baseline) => {
    const original = await inputProof(directory, 'dependency.ts');
    assert.doesNotThrow(() => verifyBaselineInputs(directory, baseline, original));
    await writeFile(path.join(directory, 'dependency.ts'), 'export const value = 2;\n');
    const changed = await inputProof(directory, 'dependency.ts');
    assert.throws(() => verifyBaselineInputs(directory, baseline, changed), /baseline dependency differs/);
    await writeFile(path.join(directory, 'new.ts'), 'export const value = 3;\n');
    const absent = await inputProof(directory, 'new.ts');
    assert.throws(() => verifyBaselineInputs(directory, baseline, absent), /baseline dependency unavailable/);
  });
});

test('dependency manifests and lockfiles cannot drift behind a baseline SHA', async () => {
  await withRepository(async (directory, baseline) => {
    const proof = await verifyBaselineManifests(directory, baseline);
    assert.ok(proof['package.json']);
    assert.ok(proof['pnpm-lock.yaml']);
    await writeFile(path.join(directory, 'pnpm-lock.yaml'), 'lockfileVersion: "changed"\n');
    await assert.rejects(verifyBaselineManifests(directory, baseline), /baseline dependency differs.*pnpm-lock.yaml/);
  });
});


test('a newly added package manifest cannot silently change baseline dependency resolution', async () => {
  await withRepository(async (directory, baseline) => {
    await writeFile(path.join(directory, 'package.json'), '{"private":true}\n');
    await writeFile(path.join(directory, '.npmrc'), 'node-linker=hoisted\n');
    await assert.rejects(verifyBaselineManifests(directory, baseline), /manifest inventory differs/);
  });
});

test('availability helper reads are legitimate, unrelated read domains are exposed', () => {
  const domains = {
    availability: ['find_free_time', 'get_schedule', 'get_calendar'],
    coursework: ['get_due_work'], food_menu: ['get_food_locations', 'get_food_menu'],
  };
  assert.deepEqual(unexpectedAddedTools(['availability'],
    ['find_free_time', 'get_schedule', 'get_calendar'], domains), []);
  assert.deepEqual(unexpectedAddedTools(['availability'],
    ['get_schedule', 'get_food_menu'], domains), ['get_food_menu']);
  assert.deepEqual(unexpectedAddedTools(['availability', 'coursework'],
    ['get_schedule', 'get_due_work'], domains), []);
  assert.deepEqual(unexpectedAddedTools([], ['get_food_menu'], domains), ['get_food_menu']);
  // Existing baseline tools never enter this added-tool-only measurement.
  const before = ['get_today_context', 'propose_open_page'];
  const after = [...before, 'get_food_locations', 'get_food_menu'];
  assert.deepEqual(unexpectedAddedTools(['food_menu'],
    after.filter(name => !before.includes(name)), domains), []);
});

test('per-label precision counts false suggestions even when a required label is present', () => {
  const metrics = labelPredictionMetrics([
    { labels: ['coursework'], studentPredictedLabels: ['coursework', 'food_menu'] },
    { labels: ['food_menu'], studentPredictedLabels: [] },
    { labels: [], studentPredictedLabels: ['food_menu'] },
  ]);
  assert.equal(metrics.coursework.truePositive, 1);
  assert.equal(metrics.coursework.precision, 1);
  assert.equal(metrics.food_menu.falsePositive, 2);
  assert.equal(metrics.food_menu.falseNegative, 1);
  assert.equal(metrics.food_menu.precision, 0);
  assert.equal(metrics.food_menu.recall, 0);
  assert.equal(metrics.food_orders.precision, null);
});
