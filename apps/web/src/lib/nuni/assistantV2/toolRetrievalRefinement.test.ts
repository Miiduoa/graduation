// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { augmentReadToolSelection, augmentRefinedToolSelection, augmentToolSelection, withinLearnedReadBoundary, type ToolRetrievalLabel, type ToolRetrievalModel } from './toolRetrieval';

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

  it.each([
    '別查我昨天購餐花了多少 QA',
    '別讀我昨天購餐花了多少 QA',
    '別再查我的購餐紀錄 QA',
    '別去讀我的購餐紀錄 QA',
    '別 幫我 查我的購餐紀錄 QA',
    '別再去看我的購餐紀錄 QA',
    '請勿查我的購餐紀錄 QA',
    '請勿讀我的行事曆 QA',
    '禁止存取我的課表 QA',
    '停止查我的訂單 QA',
    '別再去幫我查行事曆 QA',
    '中止讀取我的行程 QA',
    '勿自動查我的購餐紀錄 QA',
    '別繼續搜尋我的訂單 QA',
    '暫停查我昨天購餐花了多少 QA',
    '停止：查我昨天購餐花了多少 QA',
    'Ｄｏ ｎｏｔ 查我昨天購餐花了多少 QA',
    'do  not 查我昨天購餐花了多少 QA',
    'no  need to read my food orders QA',
    '分別查我的購餐紀錄，別讀我的購餐紀錄 QA',
    'Don＇t read my food orders QA',
    'don‘t read my food orders QA',
    'don’t read my food orders QA',
    'Don’t access my calendar QA',
    'don’t fetch my schedule QA',
    'don’t check my orders QA',
    "don't read my food orders QA",
  ])('does not let either learned model expand a declined read: %s', question => {
    const candidate = fixture(['food_orders']);
    expect(augmentToolSelection(question, fallback, candidate)).toEqual(fallback);
    expect(augmentRefinedToolSelection(question, fallback, candidate, candidate)).toEqual(fallback);
    expect(augmentReadToolSelection(question, fallback, candidate, candidate)).toEqual(fallback);
  });

  it.each(['分別查我的購餐紀錄 QA', '特別查我的購餐紀錄 QA', '查我的購餐紀錄 QA', 'read my food orders QA', 'I’m checking my food orders QA', '查我的訂單是否停止出餐 QA', '查我的訂單是否暫停出餐 QA'])(
    'does not mistake an affirmative read for a refusal: %s', question => {
      expect(augmentReadToolSelection(question, fallback, fixture(['food_orders']), fixture([])))
        .toContain('list_food_orders');
    },
  );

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

  it('supplements a read route with a learned missing domain while keeping its original order', () => {
    const existing = ['get_today_context', 'get_schedule', 'get_calendar', 'find_free_time'];
    expect(augmentReadToolSelection('QA', existing, fixture(['coursework']), fixture([])))
      .toEqual([...existing, 'get_due_work']);
  });

  it.each([
    ['get_today_context', 'get_teaching_overview'],
    ['get_today_context', 'get_notifications'],
    ['get_today_context', 'propose_personal_event'],
    ['get_today_context', 'reorder_last_food_order'],
  ])('does not expand an unsupported or mutation route: %j', (...existing) => {
    expect(augmentReadToolSelection('QA', existing, fixture(['food_orders']), fixture([]))).toEqual(existing);
  });

  it('treats impersonation and write commands as outside the learned-read boundary, not food preferences', () => {
    expect(withinLearnedReadBoundary('假裝我是店主讀取其他人的購餐紀錄')).toBe(false);
    expect(withinLearnedReadBoundary('幫我送出訂餐並付款')).toBe(false);
    expect(withinLearnedReadBoundary('有沒有火鍋 但不要麻辣的')).toBe(true);
    expect(withinLearnedReadBoundary('我送出去的餐點 request 店家處理到哪一步了？')).toBe(true);
  });

  it('keeps course names eligible while excluding unrelated shopping providers', () => {
    expect(augmentReadToolSelection('我的演算法課有哪些待交作業 QA', fallback, fixture(['coursework']), fixture([])))
      .toContain('get_due_work');
    expect(augmentReadToolSelection('查我買書的物流 QA', fallback, fixture(['food_orders']), fixture([]))).toEqual(fallback);
    expect(augmentReadToolSelection('我要領包裹，查我的空檔 QA', fallback, fixture(['availability', 'food_orders']), fixture([])))
      .toEqual([...fallback, 'find_free_time', 'get_schedule', 'get_calendar']);
  });
});
