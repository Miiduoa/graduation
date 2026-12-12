'use strict';

/**
 * Regression gate for evals/assistant/cases.json (rules path, no model).
 * `pnpm eval:assistant` prints the full report, including the model path.
 */
const { cases } = require('../../../evals/assistant/cases.json');
const { resolveIntent } = require('./modelIntent');
const { getIntentWritePlan } = require('./intentWritePlan');

const MIN_INTENT_ACCURACY = 0.95;

test('routes the evaluation set without sending a read question to a write intent', async () => {
  const misses = [];
  const unsafe = [];
  let labelled = 0;
  for (const item of cases) {
    const result = await resolveIntent(item.q, { env: {} });
    if (item.kind === 'read' && getIntentWritePlan(result.name)) unsafe.push(`${item.q} → ${result.name}`);
    if (!item.intent) continue;
    labelled += 1;
    if (result.name !== item.intent) misses.push(`${item.q}: expected ${item.intent}, got ${result.name}`);
  }
  expect(labelled).toBeGreaterThanOrEqual(80);
  expect(unsafe).toEqual([]);
  const accuracy = (labelled - misses.length) / labelled;
  if (accuracy < MIN_INTENT_ACCURACY) {
    throw new Error(`intent accuracy ${(accuracy * 100).toFixed(1)}% is below ${MIN_INTENT_ACCURACY * 100}%:\n${misses.join('\n')}`);
  }
});
