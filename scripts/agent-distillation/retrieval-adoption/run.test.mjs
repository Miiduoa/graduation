import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, unlinkSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { run } from './run.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPORT = path.join(HERE, 'reports/main-6513ad2b.json');

test('real selector rerun reproduces every recorded case and source input', async () => {
  const original = JSON.parse(readFileSync(REPORT, 'utf8'));
  const output = path.join(HERE, `reports/.repeat-${randomUUID()}.json`);
  try {
    // Historical evidence must replay its exact evaluated source, not a later working tree.
    const repeated = await run({ output, candidateRef: 'd101cefc287e8f7ca0f0a36d12b85e3ab73690a3' });
    assert.deepEqual(repeated.results, original.results);
    assert.deepEqual(repeated.summary, original.summary);
    assert.deepEqual(repeated.sourceVerification, original.sourceVerification);
    assert.deepEqual(repeated.historicalEvidence, original.historicalEvidence);
    assert.equal(repeated.independentAcceptance, false);
    assert.equal(repeated.heldoutAlreadyConsumed, true);
    assert.equal(repeated.newFitting, false);
    assert.equal(repeated.tuningPerformed, false);
    assert.equal(repeated.languageModelCalled, false);
    assert.equal(repeated.liveDataUsed, false);
    assert.equal(repeated.productionActivated, false);
    assert.equal(repeated.regressionPassed, true);
  } finally {
    if (existsSync(output)) unlinkSync(output);
  }
});

test('a repeated output path cannot replace existing regression evidence', async () => {
  const before = readFileSync(REPORT);
  await assert.rejects(run({ output: REPORT }), /refusing to overwrite/);
  assert.deepEqual(readFileSync(REPORT), before);
});
