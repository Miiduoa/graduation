// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { assistantRoleToolAllowed } from '@campus/shared/src/assistantRoleProfiles';
import artifact from './toolRetrievalModel.json';
import {
  augmentToolSelection,
  retrieveToolCandidates,
  scoreToolLabels,
  TOOL_RETRIEVAL_DOMAINS,
  toolRetrievalFeatures,
  type ToolRetrievalModel,
} from './toolRetrieval';

const GENERIC_TOOLS = ['get_today_context', 'propose_open_page'];
function fixture(overrides: Partial<ToolRetrievalModel> = {}): ToolRetrievalModel {
  return {
    schemaVersion: 1,
    modelId: 'test-fixture-not-trained',
    featureVersion: 'nfkc_lower_alnum_char_1_3_binary_l2_v1',
    vocabulary: ['q', 'a', 'qa'],
    minimumCoverage: 0.15,
    maxLabels: 3,
    labels: [
      { id: 'coursework', bias: -1, threshold: 0.8, weights: { q: 1, a: 2, qa: 3 } },
    ],
    ...overrides,
  };
}

describe('trained read-tool retrieval inference', () => {
  it('normalizes NFKC, punctuation and case, using Unicode codepoints for grams', () => {
    expect([...toolRetrievalFeatures('Ｑ　Ａ！')]).toEqual(['q', 'a', 'qa']);
    expect([...toolRetrievalFeatures('𠮷野')]).toEqual(['𠮷', '野', '𠮷野']);
    expect(toolRetrievalFeatures('ＡＡＡＡ')).toEqual(toolRetrievalFeatures('aaaaaaaa'));
  });

  it('uses binary L2 features and a calibrated sigmoid rather than keyword counts', () => {
    const expected = 1 / (1 + Math.exp(-(-1 + 6 / Math.sqrt(3))));
    const scores = scoreToolLabels('ＱＡ！', fixture());
    expect(scores).toHaveLength(1);
    expect(scores[0].score).toBeCloseTo(expected, 12);
    expect(retrieveToolCandidates('QA', fixture())).toEqual(['get_due_work']);
    expect(retrieveToolCandidates('QA', fixture({ labels: [
      { id: 'coursework', bias: -1, threshold: 0.99, weights: { q: 1, a: 2, qa: 3 } },
    ] }))).toEqual([]);
  });

  it('abstains on unseen input, insufficient feature coverage, and fewer than two features', () => {
    expect(scoreToolLabels('不相關的全新字詞', fixture())).toEqual([]);
    expect(scoreToolLabels('q', fixture())).toEqual([]);
    expect(scoreToolLabels('qa不相關的全新字詞', fixture({ minimumCoverage: 0.5 }))).toEqual([]);
  });

  it.each([
    '', 'q\u0000a', 'q\u200ba', '不要查 QA', '不用幫我看 QA', '先別查 QA',
    '翻譯 QA', '例如 QA', '「QA」是什麼意思', 'do not query QA', 'translate QA', 'q'.repeat(1001),
  ])('leaves explicit negation, examples or malformed input on the existing route: %s', question => {
    expect(augmentToolSelection(question, GENERIC_TOOLS, fixture({ labels: [
      { id: 'coursework', bias: 100, threshold: 0, weights: {} },
    ] }))).toEqual(GENERIC_TOOLS);
  });

  it('can retrieve multiple domains, ordered by score, with a bounded domain count', () => {
    const candidate = fixture({ maxLabels: 2, labels: [
      { id: 'coursework', bias: 1, threshold: 0.5, weights: {} },
      { id: 'availability', bias: 3, threshold: 0.5, weights: {} },
      { id: 'food_orders', bias: 2, threshold: 0.5, weights: {} },
    ] });
    expect(retrieveToolCandidates('QA', candidate)).toEqual([
      'find_free_time', 'get_schedule', 'get_calendar', 'list_food_orders', 'get_food_order',
    ]);
  });

  it('ignores unknown labels and non-finite weights, preserving the read-only allowlist', () => {
    const candidate = fixture({ labels: [
      { id: 'propose_food_order', bias: 100, threshold: 0, weights: {} },
      { id: 'food_orders', bias: 0, threshold: 0, weights: { q: Number.NaN } },
    ] as unknown as ToolRetrievalModel['labels'] });
    expect(retrieveToolCandidates('QA', candidate)).toEqual([]);
    expect(Object.values(TOOL_RETRIEVAL_DOMAINS).flat().every(name =>
      /^(get_|list_|find_free_time$)/.test(name) && !/propose|reorder|write|execute/.test(name))).toBe(true);
  });

  it('has finite sigmoid scores at extreme logits and rejects incompatible model metadata', () => {
    expect(scoreToolLabels('QA', fixture({ labels: [
      { id: 'coursework', bias: 1000, threshold: 0.5, weights: {} },
      { id: 'food_orders', bias: -1000, threshold: 0.5, weights: {} },
    ] })).map(result => result.score)).toEqual([1, 0]);
    expect(scoreToolLabels('QA', fixture({ schemaVersion: 2 as 1 }))).toEqual([]);
    expect(scoreToolLabels('QA', fixture({ minimumCoverage: Number.NaN }))).toEqual([]);
    expect(retrieveToolCandidates('QA', fixture({ maxLabels: 0 }))).toEqual([]);
  });
});

describe('additive tool selection', () => {
  it('preserves existing tools and their order, adding only within the remaining eight-tool budget', () => {
    const existing = [...GENERIC_TOOLS, 'get_food_locations', 'get_food_menu'];
    const before = [...existing];
    const result = augmentToolSelection('QA', existing, fixture({ labels: [
      { id: 'coursework', bias: 3, threshold: 0.5, weights: {} },
      { id: 'food_orders', bias: 2, threshold: 0.5, weights: {} },
      { id: 'availability', bias: 1, threshold: 0.5, weights: {} },
    ] }));
    expect(result).toEqual([...before, 'get_due_work', 'list_food_orders', 'get_food_order', 'find_free_time']);
    expect(existing).toEqual(before);
    expect(augmentToolSelection('QA', result, fixture())).toEqual(result);
  });

  it('does not change exact routes or duplicate an already available reader', () => {
    expect(augmentToolSelection('QA', ['get_campus_map'], fixture())).toEqual(['get_campus_map']);
    expect(augmentToolSelection('QA', [...GENERIC_TOOLS, 'get_transit'], fixture()))
      .toEqual([...GENERIC_TOOLS, 'get_transit']);
    expect(augmentToolSelection('QA', [...GENERIC_TOOLS, 'get_due_work'], fixture()))
      .toEqual([...GENERIC_TOOLS, 'get_due_work']);
  });

  it('keeps learned buyer/student readers subject to the existing role filter', () => {
    const selected = augmentToolSelection('QA', GENERIC_TOOLS, fixture({ labels: [
      { id: 'coursework', bias: 3, threshold: 0.5, weights: {} },
      { id: 'food_orders', bias: 2, threshold: 0.5, weights: {} },
      { id: 'timetable', bias: 1, threshold: 0.5, weights: {} },
    ] }));
    const teacher = selected.filter(name => assistantRoleToolAllowed('teacher', name));
    expect(teacher).toContain('get_schedule');
    expect(teacher).not.toContain('get_due_work');
    expect(teacher).not.toContain('list_food_orders');
    expect(teacher).not.toContain('get_food_order');
    expect(selected.filter(name => assistantRoleToolAllowed('student', name))).toEqual(selected);
  });

  it('loads a compatible artifact containing finite sparse weights and only supported labels', () => {
    const trained = artifact as ToolRetrievalModel;
    expect(trained.schemaVersion).toBe(1);
    expect(trained.featureVersion).toBe('nfkc_lower_alnum_char_1_3_binary_l2_v1');
    expect(trained.vocabulary.length).toBeGreaterThan(1);
    expect(new Set(trained.vocabulary).size).toBe(trained.vocabulary.length);
    expect(trained.labels.map(label => label.id).sort()).toEqual(Object.keys(TOOL_RETRIEVAL_DOMAINS).sort());
    for (const label of trained.labels) {
      expect(Number.isFinite(label.bias)).toBe(true);
      expect(label.threshold).toBeGreaterThanOrEqual(0);
      expect(label.threshold).toBeLessThanOrEqual(1.01);
      expect(Object.values(label.weights).every(Number.isFinite)).toBe(true);
      expect(Object.keys(label.weights).every(feature => trained.vocabulary.includes(feature))).toBe(true);
    }
  });
});
