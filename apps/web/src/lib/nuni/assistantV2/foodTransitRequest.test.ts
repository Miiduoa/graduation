import { describe, expect, it } from 'vitest';
import { isFoodBudgetTransitQuestion } from './foodTransitRequest';

describe('isFoodBudgetTransitQuestion', () => {
  it('recognizes the demo read-only food budget plus transit question', () => {
    expect(
      isFoodBudgetTransitQuestion('我想買 80 元內的東西，吃完再搭公車回沙鹿車站，有什麼選擇？'),
    ).toBe(true);
  });
  it('matches the server when a mobile IME enters full-width digits and spaces', () => {
    expect(isFoodBudgetTransitQuestion('我想買　８０　元內的餐，吃完再搭公車回沙鹿車站')).toBe(true);
    expect(isFoodBudgetTransitQuestion('幫我訂　８０　元內的餐，吃完再搭公車回沙鹿車站')).toBe(false);
  });
  it('rejects write actions and questions without a budget', () => {
    expect(isFoodBudgetTransitQuestion('幫我訂 80 元內的餐點，吃完搭公車回沙鹿車站')).toBe(false);
    expect(isFoodBudgetTransitQuestion('吃完搭公車回沙鹿車站，有什麼選擇？')).toBe(false);
  });
});
