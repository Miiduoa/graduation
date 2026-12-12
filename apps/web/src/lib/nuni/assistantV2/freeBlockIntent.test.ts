// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { freeBlockTitle, planWeekDates } from './runner';

describe('「幫我安排空檔」 keeps time even with no homework due', () => {
  it.each([
    ['幫我安排空檔', '預留時間'],
    ['幫我安排這週的讀書時間', '讀書時間'],
    ['明天幫我排時間運動', '運動'],
    ['幫我規劃複習時段', '讀書時間'],
  ])('%s → %s', (question, title) => expect(freeBlockTitle(question)).toBe(title));

  it.each(['幫我安排作業', '安排一下功課', '幫我安排'])('%s plans homework only', (question) =>
    expect(freeBlockTitle(question)).toBeUndefined());
});

describe('這週 covers the rest of the week from today', () => {
  it('runs from a Wednesday through Sunday', () =>
    expect(planWeekDates('幫我安排這週的空檔', '2026-11-04')).toEqual([
      '2026-11-04', '2026-11-05', '2026-11-06', '2026-11-07', '2026-11-08',
    ]));
  it('is today alone on a Sunday', () =>
    expect(planWeekDates('這禮拜幫我排讀書時間', '2026-11-08')).toEqual(['2026-11-08']));
  it('takes seven days for 未來七天', () =>
    expect(planWeekDates('未來七天幫我安排空檔', '2026-11-04')).toHaveLength(7));
  it('leaves a single-day request alone', () =>
    expect(planWeekDates('幫我安排空檔', '2026-11-04')).toBeUndefined());
});
