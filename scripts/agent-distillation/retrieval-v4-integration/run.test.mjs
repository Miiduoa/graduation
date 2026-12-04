import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertExpectedSourceDelta, assertHistoricalRows, selectionDelta } from './run.mjs';
import { verifyFrozenFiles } from '../retrieval-v4/evaluate.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const old = [{ path: 'selector.ts', digest: 'unchanged' }, { path: 'map.ts', digest: 'old-map' }];
const merged = [{ path: 'selector.ts', digest: 'unchanged' }, { path: 'map.ts', digest: 'new-map' }];
const expected = [{ path: 'map.ts', oldDigest: 'old-map', mainDigest: 'new-map' }];

test('permits only the exact reviewed main dependency delta', () => {
  assert.equal(assertExpectedSourceDelta(old, merged, expected).length, 1);
  assert.throws(() => assertExpectedSourceDelta(old,
    [{ path: 'selector.ts', digest: 'retuned' }, merged[1]], expected), /unexpected runtime source delta/);
  assert.throws(() => assertExpectedSourceDelta(old,
    [merged[0], { path: 'map.ts', digest: 'unreviewed-map' }], expected), /does not match exact main/);
});

test('detects disappearing or newly imported runtime dependencies', () => {
  assert.throws(() => assertExpectedSourceDelta(old, [merged[0]], expected), /dependency added or removed/);
  assert.throws(() => assertExpectedSourceDelta(old,
    [...merged, { path: 'new-reader.ts', digest: 'new' }], expected), /unexpected runtime source delta/);
});

test('cannot silently compare relabeled, missing, or duplicated historical cases', () => {
  const row = { id: 'case', family: 'scenario', text: 'sample', labels: ['calendar'] };
  assert.equal(assertHistoricalRows([row], [row]).size, 1);
  assert.throws(() => assertHistoricalRows([row], [{ ...row, labels: ['timetable'] }]), /labels differ/);
  assert.throws(() => assertHistoricalRows([row], []), /count differs/);
  assert.throws(() => assertHistoricalRows([row, row], [row, row]), /duplicate historical result ID/);
});

test('tool-set invariance detects substitutions even when broad domain coverage is unchanged', () => {
  const result = selectionDelta(['get_food_order'], ['list_food_orders']);
  assert.equal(result.sameToolSet, false);
  assert.deepEqual(result.removed, ['get_food_order']);
  assert.deepEqual(result.added, ['list_food_orders']);
  assert.equal(selectionDelta(['get_calendar'], ['get_calendar', 'propose_personal_event']).sameToolSet, false);
});

test('preserves a separate ordered-selection check', () => {
  const result = selectionDelta(['get_schedule', 'get_calendar'], ['get_calendar', 'get_schedule']);
  assert.equal(result.sameToolSet, true);
  assert.equal(result.sameToolOrder, false);
});

test('original frozen independent evaluator still rejects the merged dependency', () => {
  const frozen = JSON.parse(readFileSync(path.join(root,
    'scripts/agent-distillation/retrieval-v4/candidate-freeze.json'), 'utf8'));
  assert.throws(() => verifyFrozenFiles(root, frozen.files),
    /frozen input changed: packages\/shared\/src\/campusClassroomLookup\.ts/);
});
