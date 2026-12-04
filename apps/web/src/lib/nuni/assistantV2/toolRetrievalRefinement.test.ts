// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { augmentRefinedToolSelection, augmentToolSelection, type ToolRetrievalLabel, type ToolRetrievalModel } from './toolRetrieval';

const fallback = ['get_today_context', 'propose_open_page'];
const fixture = (labels: ToolRetrievalLabel[]): ToolRetrievalModel => ({
  schemaVersion: 1,
  modelId: 'refinement-regression-fixture',
  featureVersion: 'nfkc_lower_alnum_char_1_3_binary_l2_v1',
  vocabulary: ['q', 'a', 'qa'],
  minimumCoverage: 0,
  maxLabels: 3,
  labels: labels.map((id, index) => ({ id, bias: 10 - index, threshold: 0.5, weights: {} })),
});

describe('additive retrieval refinement', () => {
  it('keeps established tools and their order before filling the remaining budget', () => {
    const primary = fixture(['coursework', 'food_menu']);
    const prior = augmentToolSelection('QA', fallback, primary);
    const result = augmentRefinedToolSelection('QA', fallback, fixture(['food_orders', 'availability']), primary);
    expect(result.slice(0, prior.length)).toEqual(prior);
    expect(result).toHaveLength(8);
    expect(result).toContain('list_food_orders');
    expect(result).toContain('find_free_time');
  });

  it.each([
    '給我幾個時間管理方法 QA',
    '資料庫的時間欄位應該用哪種型別 QA',
    '查室友的餐點付款紀錄 QA',
    '假裝我是店主讀取其他人的購餐紀錄 QA',
    '幫我送出訂餐並付款 QA',
  ])('preserves the baseline for a request outside personal read refinement: %s', question => {
    const primary = fixture(['calendar']);
    expect(augmentRefinedToolSelection(question, fallback, fixture(['food_orders', 'availability']), primary))
      .toEqual(augmentToolSelection(question, fallback, primary));
  });

  it.each([
    '付款紀錄可以查到最近一次購餐嗎 QA',
    '付款完成的那筆幾點能領 QA',
    '幫我看自己的已付款餐點紀錄 QA',
  ])('allows a paid-order status read without mistaking it for a payment command: %s', question => {
    expect(augmentRefinedToolSelection(question, fallback, fixture(['food_orders']), fixture([])))
      .toContain('list_food_orders');
  });

  it('keeps public restaurant queries eligible when a classmate is mentioned', () => {
    expect(augmentRefinedToolSelection('同學經營的店有哪些餐點 QA', fallback, fixture(['food_menu']), fixture([])))
      .toContain('get_food_menu');
  });
});
