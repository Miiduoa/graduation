// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import nativeReadTools from '../../../../../../backend/ai-server/training/native_read_tools.json';
import artifact from './toolRetrievalModel.json';
import refinementArtifact from './toolRetrievalRefinementModel.json';
import { schemas, selectTools, validateTool } from './tools';

const root = new URL('../../../../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root));
const digest = (value: Uint8Array) => createHash('sha256').update(value).digest('hex');
const modelPath = 'apps/web/src/lib/nuni/assistantV2/toolRetrievalModel.json';
const originalSources = [
  { path: 'apps/web/src/lib/nuni/assistantV2/tools.ts', field: 'sourceSha256',
    digest: 'sha256:a733de4d7c0ccd14962eba0ee2457f5d62c5b38f3a3196b4e47484f014713c19',
    gitBlobSha: '7f63ccba0eb84f246ce0cb725b247313c87384e9' },
  { path: 'apps/web/src/lib/nuni/assistantV2/toolRetrieval.ts', field: 'runtimeSha256',
    digest: 'sha256:2668e50eff3e4a10f30a9f0cec328427f60365a5a6bd2737ba3537e536158a8a',
    gitBlobSha: 'ff60f03562037c727a9859038e996e1237ef1dbf' },
] as const;
type HistoricalReport = Record<string, unknown> & {
  sourceVerification: { candidateInputs: Record<string, { sha256: string; gitBlobSha: string }> };
};
function verifyHistoricalSources(heldout: HistoricalReport): void {
  expect(heldout.baselineRef).toBe('2a90d8e989d4798887f9ca80b2098fd81b6c4886');
  for (const original of originalSources) {
    expect(`sha256:${heldout[original.field]}`).toBe(original.digest);
    expect(heldout.sourceVerification.candidateInputs[original.path]).toEqual({
      sha256: original.digest.slice('sha256:'.length), gitBlobSha: original.gitBlobSha,
    });
  }
}

describe('native tool training contracts', () => {
  it('keeps the converter allowlist identical to actual advertised runtime schemas', () => {
    const names = nativeReadTools.map(tool => tool.function.name);
    expect(names).toHaveLength(11);
    expect(new Set(names).size).toBe(11);
    expect(nativeReadTools).toEqual(schemas(names));
    expect(names.every(name => /^(get_|list_|find_free_time$)/.test(name))).toBe(true);
  });

  it.each([
    ['get_today_context', {}],
    ['get_due_work', { from: '2026-12-03', to: '2026-12-09' }],
    ['get_schedule', { from: '2026-12-03', to: '2026-12-09' }],
    ['get_calendar', { from: '2026-12-03', to: '2026-12-09' }],
    ['find_free_time', { date: '2026-12-03', from: '09:00', to: '18:00', minMinutes: 60 }],
    ['get_campus_map', { query: '資訊樓', limit: 3 }],
    ['get_food_locations', {}],
    ['get_food_menu', {}],
    ['list_food_orders', { limit: 3 }],
    ['get_food_order', { tenantId: 'synthetic-realm', orderId: 'synthetic-order' }],
    ['get_transit', { action: 'campus' }],
  ] as const)('checks synthetic %s arguments through the real validator without executing the reader', (name, args) => {
    expect(() => validateTool(name, args)).not.toThrow();
  });

  it.each([
    ['get_schedule', {}],
    ['get_calendar', { from: '2026-02-30', to: '2026-03-01' }],
    ['get_food_order', { orderId: 'synthetic-order' }],
    ['get_transit', { action: 'arrivals' }],
  ])('retains runtime requirements beyond a loose conversational shape for %s', (name, args) => {
    expect(() => validateTool(String(name), args)).toThrow();
  });

  it('keeps explicitly recognized services outside the eight trained domains on their existing route', () => {
    expect(selectTools('有什麼未讀通知', false)).toEqual(['get_today_context', 'propose_open_page']);
    expect(selectTools('有什麼未讀通知', true)).toEqual(['get_today_context', 'propose_open_page', 'get_notifications']);
    expect(selectTools('我加入的社團最近有什麼消息', false))
      .toEqual(['get_today_context', 'propose_open_page', 'list_clubs', 'get_club_feed']);
  });
});

describe('recorded training and held-out artifact identity', () => {
  it('loads the exact accepted refinement weights without retraining or substituting a checkpoint', () => {
    // #986's frozen independent result belongs to that historical source.
    // Current-main integration and runner behavior are tested separately.
    expect(digest(read('apps/web/src/lib/nuni/assistantV2/toolRetrievalRefinementModel.json')))
      .toBe('3f72f6e77ff5cacfe4a5b87f87d487224b07ab5315bd9ff3661703c13b59de07');
    expect(refinementArtifact.modelId).toBe('nuni-tool-retrieval-v1-f01d6ff282b09df3');
    expect(refinementArtifact.training.heldoutUsedForTraining).toBe(false);
    expect(refinementArtifact.training.productionLanguageModelTrained).toBe(false);
  });

  it('binds the model and reports to their exact training, validation and held-out data', () => {
    const training = JSON.parse(read('scripts/agent-distillation/reports/training.json').toString());
    const heldout = JSON.parse(read('scripts/agent-distillation/reports/heldout.json').toString());
    const modelDigest = digest(read(modelPath));
    expect(training.modelId).toBe(artifact.modelId);
    expect(heldout.modelId).toBe(artifact.modelId);
    expect(training.modelSha256).toBe(modelDigest);
    expect(heldout.modelSha256).toBe(modelDigest);
    expect(training.training).toEqual(artifact.training);
    expect(heldout.training).toEqual(artifact.training);
    expect(artifact.training.trainSha256).toBe(digest(read('scripts/agent-distillation/data/train.jsonl')));
    expect(artifact.training.validationSha256).toBe(digest(read('scripts/agent-distillation/data/validation.jsonl')));
    expect(heldout.heldoutSha256).toBe(digest(read('scripts/agent-distillation/data/heldout.jsonl')));
    expect(artifact.training.heldoutUsedForTraining).toBe(false);
    expect(artifact.training.productionLanguageModelTrained).toBe(false);
  });

  it('keeps the historical held-out report bound to its exact evaluated selector and inference bytes', () => {
    const heldout = JSON.parse(read('scripts/agent-distillation/reports/heldout.json').toString());
    // Independently recomputed with git show / git rev-parse at historical main
    // 59b1bc2ca3759f688dc82a66e6de08022db86e2b, as in #986. Fixed digest/blob
    // anchors also work in shallow CI. The old report does not validate today's
    // selector; current behavior and schemas are exercised by the runtime tests.
    verifyHistoricalSources(heldout);
  });

  it.each(originalSources)('rejects simultaneous report and inventory substitution for $path', original => {
    const heldout = JSON.parse(read('scripts/agent-distillation/reports/heldout.json').toString());
    heldout[original.field] = '0'.repeat(64);
    heldout.sourceVerification.candidateInputs[original.path] = { sha256: '0'.repeat(64), gitBlobSha: '0'.repeat(40) };
    expect(() => verifyHistoricalSources(heldout)).toThrow();
  });
});
