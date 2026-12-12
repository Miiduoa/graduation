import { describe, expect, it } from 'vitest';
import { assistantRequestKind } from '@campus/shared/src/assistantRequestKind';
import evaluation from '../../../../evals/assistant/cases.json';

const MIN_ACCURACY = 0.95;

describe('assistantRequestKind', () => {
  it('classifies the shared evaluation set', () => {
    const misses = evaluation.cases
      .filter((item) => assistantRequestKind(item.q) !== item.kind)
      .map((item) => `${item.q}: expected ${item.kind}`);
    const accuracy = 1 - misses.length / evaluation.cases.length;
    expect(evaluation.cases.length).toBeGreaterThanOrEqual(100);
    expect(accuracy, misses.join('\n')).toBeGreaterThanOrEqual(MIN_ACCURACY);
  });

  it('treats lookups phrased with action words as reads', () => {
    for (const question of ['幫我查明天的課', '我的訂單好了沒', '如何請假', '報名費多少', '幫我點開圖書館頁面', '我的預約有哪些'])
      expect(assistantRequestKind(question), question).toBe('read');
  });

  it('treats direct requests to change something as writes', () => {
    for (const request of ['幫我預約明天的圖書館座位', '取消我的洗衣機預約', '把會議加到行事曆', '我要請假', 'book a library seat for me'])
      expect(assistantRequestKind(request), request).toBe('write');
  });

  it('is a read for empty input', () => {
    expect(assistantRequestKind('')).toBe('read');
    expect(assistantRequestKind('   ')).toBe('read');
  });
});
