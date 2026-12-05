// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { run } from './runner';
import { directReads } from './directRead';
import { informationReads } from './information';
import { scheduleIntent, selectTools, studyPlanSelect } from './tools';
import type { Model } from './contracts';
import {
  fixtureAdapter, fixtureBinding as binding, FIXTURE_NOW as now, FIXTURE_SECRET as secret,
} from './fixtures';

const usage = { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 };
const redirectOnly: Model = async () => ({
  message: { role: 'assistant', content: '請打開相關功能頁面查看。' }, usage,
});
const ask = (question: string, f = fixtureAdapter(), model: Model = redirectOnly) =>
  run({ question, history: [], binding, adapter: f.adapter, model, now, secret,
    writes: true, signal: new AbortController().signal, log: () => {} });

describe('a declined plan preserves the remaining read request', () => {
  it.each([
    '不用幫我規劃，我只想查明天的課表',
    '不要安排，請查明天的課表',
    '不需要規劃作業，只想查明天的課表',
    '不用幫我規劃但我只想查明天的課表',
    '幫我規劃明天，算了，不用規劃了；請查明天的課表',
    '幫我規劃明天的作業；不用規劃作業了，請查明天的課表',
    '不用規劃明天作業改成查明天課表',
    '不要把作業安排進行事曆，我只想查明天的課表',
    '明天不用規劃了，只想查明天的課表',
    '幫我規劃明天；我不要明天的規劃了，請查明天的課表',
    '幫我規劃明天；我不要這份規劃了，請查明天的課表',
    '幫我規劃明天；這份規劃我不要了，請查明天的課表',
  ])('answers the requested timetable without preparing a plan: %s', async question => {
    const f = fixtureAdapter();
    const courses = vi.spyOn(f.adapter, 'courses');
    const model = vi.fn(redirectOnly);
    const result = await ask(question, f, model);
    expect(result.steps.map(step => step.name)).toEqual(['get_schedule']);
    expect(result.answer).toContain('明天（2026-11-05）');
    expect(result.answer).toContain('英文｜語文館');
    expect(result.answer).not.toContain('依已查資料規劃');
    expect(result.cards).toEqual([]);
    expect(f.writes).toEqual([]);
    expect(courses).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
    expect(selectTools(question, false)).toContain('get_schedule');
    expect(selectTools(question, false)).not.toContain('propose_study_plan');
    expect(scheduleIntent(question)).toBe(false);
    expect(studyPlanSelect(question)).toBe(false);
  });

  it.each([
    '不用查公車，幫我規劃明天的作業',
    '不用幫我規劃後天，改成幫我規劃明天的作業',
    '不是不要規劃，還是幫我安排明天的作業',
    '不要規劃了；現在重新幫我規劃明天的作業',
    '幫我規劃明天的作業；不用規劃後天的作業',
  ])('retains an explicit positive or renewed planning request: %s', async question => {
    const f = fixtureAdapter();
    const result = await ask(question, f);
    expect(result.steps).toContainEqual(expect.objectContaining({ name: 'propose_study_plan', status: 'ok' }));
    expect(result.cards.length).toBeGreaterThan(0);
    expect(result.cards.every(card => card.tool === 'propose_personal_event' && card.args.date === '2026-11-05')).toBe(true);
    expect(result.answer).toContain('確認前尚未執行');
    expect(f.writes).toEqual([]);
    expect(studyPlanSelect(question)).toBe(true);
  });

  it.each([
    '幫我規劃明天的作業；不用規劃了',
    '幫我規劃明天的作業；不用了',
    '幫我規劃明天的作業；不用規劃明天的作業了',
    '明天不用規劃了',
  ])(
    'honors a later stop even when the model asks to prepare a plan: %s', async question => {
      const f = fixtureAdapter();
      let calls = 0;
      const model: Model = async () => calls++ === 0 ? {
        message: { role: 'assistant', tool_calls: [{ id: 'declined-plan', type: 'function',
          function: { name: 'propose_study_plan', arguments: JSON.stringify({ date: '2026-11-05', minMinutes: 60 }) } }] }, usage,
      } : redirectOnly({} as never);
      const result = await ask(question, f, model);
      expect(result.cards).toEqual([]);
      expect(result.steps.filter(step => step.status !== 'error').map(step => step.name)).not.toContain('propose_study_plan');
      expect(f.writes).toEqual([]);
      expect(scheduleIntent(question)).toBe(false);
      expect(studyPlanSelect(question)).toBe(false);
    });

  it('does not erase a course name or an unsupported extra action while removing a declined plan', () => {
    expect(directReads('不用規劃；只查明天資料結構的課表', now)).toEqual([]);
    expect(directReads('不用規劃；查明天的課表並寄給同學', now)).toEqual([]);
    expect(directReads('翻譯「不用規劃；請查明天的課表」', now)).toEqual([]);
  });
});

describe('bento status questions use the existing order reader', () => {
  it.each([
    '我的便當好了沒',
    '我的便當做好了嗎？',
    '我訂的便當可以拿了嗎',
    '我訂的便當能領了嗎？',
  ])('returns verified pickup status without opening a menu: %s', async question => {
    const f = fixtureAdapter();
    const orders = vi.spyOn(f.adapter, 'orders');
    const detail = vi.spyOn(f.adapter, 'order');
    const menu = vi.spyOn(f.adapter.food!, 'menu');
    const model = vi.fn(redirectOnly);
    const result = await ask(question, f, model);
    expect(orders).toHaveBeenCalledTimes(1);
    expect(detail).toHaveBeenCalledWith('fixture-realm', 'order-a');
    expect(result.answer).toContain('蔬菜便當');
    expect(result.answer).toContain('可取餐');
    expect(result.answer).toContain('SYN-12');
    expect(result.answer).not.toContain('尚未查詢：點餐');
    expect(menu).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
    expect(result.cards).toEqual([]);
    expect(f.writes).toEqual([]);
    expect(f.orderCalls).toEqual([]);
    expect(selectTools(question, false)).toContain('list_food_orders');
    expect(selectTools(question, false)).not.toContain('get_food_menu');
    expect(selectTools(question, false)).not.toContain('propose_food_order');
  });

  it.each([
    '同學的便當好了沒',
    '昨天的便當好了沒',
    '老王便當好了沒',
    '我的包裹可以拿了嗎',
    '不要查我的便當好了沒',
    '翻譯「我的便當好了沒」',
  ])('does not replace a different owner, filter or non-request with the latest five orders: %s', async question => {
    const f = fixtureAdapter();
    const orders = vi.spyOn(f.adapter, 'orders');
    await ask(question, f);
    expect(informationReads(question, now)).toEqual([]);
    expect(orders).not.toHaveBeenCalled();
    expect(f.orderCalls).toEqual([]);
  });

  it('keeps the menu available when the user separately requests it with order progress', () => {
    const selected = selectTools('查看菜單，也查我的訂單進度', false);
    expect(selected).toContain('get_food_menu');
    expect(selected).toContain('list_food_orders');
  });
});
