// @vitest-environment node
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import nativeReadTools from '../../../../../../backend/ai-server/training/native_read_tools.json';
import artifact from './toolRetrievalModel.json';
import { schemas, selectTools, validateTool } from './tools';

const root = new URL('../../../../../../', import.meta.url);
const read = (path: string) => readFileSync(new URL(path, root));
const digest = (value: Uint8Array) => createHash('sha256').update(value).digest('hex');
const modelPath = 'apps/web/src/lib/nuni/assistantV2/toolRetrievalModel.json';
const selectorPath = 'apps/web/src/lib/nuni/assistantV2/tools.ts';
const runtimePath = 'apps/web/src/lib/nuni/assistantV2/toolRetrieval.ts';
const refinementModelPath = 'apps/web/src/lib/nuni/assistantV2/toolRetrievalRefinementModel.json';
const refinementFreezePath = 'scripts/agent-distillation/retrieval-v4/candidate-freeze.json';
type RecordedSource = { path: string; digest: string; gitBlobSha: string };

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

  it('keeps the original held-out report bound to its frozen baseline implementation', () => {
    const heldout = JSON.parse(read('scripts/agent-distillation/reports/heldout.json').toString());
    const frozen = JSON.parse(read(refinementFreezePath).toString());
    expect(frozen.baseline).toBe('59b1bc2ca3759f688dc82a66e6de08022db86e2b');
    // Independently hashed with git show at the commit above, not derived from
    // either report. Keep these anchors usable in CI's shallow checkout.
    const originalSources = [
      { path: selectorPath, reportField: 'sourceSha256',
        digest: 'sha256:a733de4d7c0ccd14962eba0ee2457f5d62c5b38f3a3196b4e47484f014713c19',
        gitBlobSha: '7f63ccba0eb84f246ce0cb725b247313c87384e9' },
      { path: runtimePath, reportField: 'runtimeSha256',
        digest: 'sha256:2668e50eff3e4a10f30a9f0cec328427f60365a5a6bd2737ba3537e536158a8a',
        gitBlobSha: 'ff60f03562037c727a9859038e996e1237ef1dbf' },
    ];
    for (const { reportField, ...original } of originalSources) {
      expect(`sha256:${heldout[reportField]}`).toBe(original.digest);
      const sources = (frozen.baselineInputs as RecordedSource[]).filter(source => source.path === original.path);
      expect(sources).toEqual([original]);
    }
  });

  it('rejects a refinement report from different live selector, inference or model bytes', () => {
    const frozen = JSON.parse(read(refinementFreezePath).toString());
    const report = JSON.parse(read('scripts/agent-distillation/retrieval-v4/reports/independent-acceptance.json').toString());
    const refinement = JSON.parse(read(refinementModelPath).toString());
    expect(report.frozenCandidateDigest).toBe(`sha256:${digest(read(refinementFreezePath))}`);
    expect(report.baseline).toBe(frozen.baseline);
    expect(report.sourceVerification.baselineExactCommit).toBe(true);
    expect(report.sourceVerification.baselineInputs).toEqual(frozen.baselineInputs);
    expect(report.sourceVerification.candidateInputs).toEqual(frozen.candidateInputs);
    expect(report.modelId).toBe(refinement.modelId);
    expect(frozen.modelId).toBe(refinement.modelId);
    expect(frozen.modelPath).toBe('scripts/agent-distillation/retrieval-v4/candidate-model.json');
    expect(frozen.modelDigest).toBe(`sha256:${digest(read(frozen.modelPath))}`);
    expect(report.modelDigest).toBe(`sha256:${digest(read(refinementModelPath))}`);
    expect(frozen.modelDigest).toBe(report.modelDigest);
    for (const path of [selectorPath, runtimePath, modelPath, refinementModelPath]) {
      const sources = (frozen.candidateInputs as RecordedSource[]).filter(source => source.path === path);
      expect(sources).toHaveLength(1);
      expect(sources[0]?.digest).toBe(`sha256:${digest(read(path))}`);
    }
  });
});
