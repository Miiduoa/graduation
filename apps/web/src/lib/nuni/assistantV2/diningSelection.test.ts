// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { foodOrderIntent } from './food';
import { run } from './runner';
import { selectTools, toolSelectionNotice } from './tools';
import type { Model, ModelInput } from './contracts';
import {
  fixtureAdapter, fixtureBinding as binding, FIXTURE_NOW as now, FIXTURE_SECRET as secret,
} from './fixtures';

const usage = { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 };
const offeredNames = (request?: ModelInput) =>
  (request?.tools ?? []).map(tool => (tool as { function: { name: string } }).function.name);
const ask = (question: string, model: Model, f = fixtureAdapter()) =>
  run({ question, history: [], binding, adapter: f.adapter, model, now, secret,
    writes: true, signal: new AbortController().signal, log: () => {} });

describe('cafeteria questions that say 學餐', () => {
  it.each([
    '今晚學餐還有開嗎',
    '今晚九點學餐還有開嗎',
    '學餐營業時間',
    '學餐今天幾點關',
  ])('selects get_dining and reports the 餐廳 domain: %s', question => {
    expect(selectTools(question, false)).toContain('get_dining');
    expect(toolSelectionNotice(question, false, [])).toMatch(/尚未完成查詢：[^。]*餐廳/);
    expect(toolSelectionNotice(question, false, ['get_dining'])).not.toContain('餐廳');
  });

  it.each(['今晚學餐還有開嗎', '學餐營業時間', '學餐今天幾點關'])(
    'selects the same tools as the 學生餐廳 wording: %s', question => {
      const longForm = question.replace('學餐', '學生餐廳');
      expect(selectTools(question, false)).toEqual(selectTools(longForm, false));
      expect(toolSelectionNotice(question, false, [])).toBe(toolSelectionNotice(longForm, false, []));
    });

  it('gives the model the cafeteria hours to answer from', async () => {
    const f = fixtureAdapter();
    const dining = vi.spyOn(f.adapter, 'dining');
    const requests: ModelInput[] = [];
    const model: Model = async input => {
      requests.push(input);
      return requests.length === 1
        ? { message: { role: 'assistant', content: '', tool_calls: [{ id: 'dining', type: 'function',
          function: { name: 'get_dining', arguments: '{}' } }] }, usage }
        : { message: { role: 'assistant', content: '學餐今天營業到 14:00。' }, usage };
    };
    const result = await ask('今晚學餐還有開嗎', model, f);
    expect(offeredNames(requests[0])).toContain('get_dining');
    expect(dining).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(requests[1]?.messages)).toContain('11:00–14:00');
    expect(result.steps).toContainEqual(expect.objectContaining({ name: 'get_dining', status: 'ok' }));
    expect(result.answer).not.toMatch(/尚未查詢：[^。]*餐廳/);
    expect(result.cards).toEqual([]);
    expect(f.writes).toEqual([]);
  });
});

describe('food orders that mention 學餐 stay orders', () => {
  it.each([
    ['學餐幫我點一份便當', ['get_food_locations', 'get_food_menu', 'propose_food_order']],
    ['幫我點一份學餐的便當', ['get_food_locations', 'get_food_menu', 'propose_food_order']],
    ['跟上次一樣再點一次學餐', ['reorder_last_food_order', 'propose_food_order', 'get_food_menu', 'list_food_orders']],
  ])('keeps the ordering tools for %s', (question, names) => {
    expect(foodOrderIntent(question)).toBe(true);
    expect(selectTools(question, false)).toEqual(names);
    expect(toolSelectionNotice(question, false, [])).not.toContain('餐廳');
  });

  it('preloads food realms and prepares the order card without the cafeteria directory', async () => {
    const f = fixtureAdapter();
    const dining = vi.spyOn(f.adapter, 'dining');
    const requests: ModelInput[] = [];
    const model: Model = async input => {
      requests.push(input);
      return { message: { role: 'assistant', content: '請核對訂單。' }, usage };
    };
    const result = await ask('學餐幫我點一份便當', model, f);
    const context = requests[0]?.messages.find(message => String(message.content).startsWith('<context'));
    expect(String(context?.content)).toContain('"tenantId":"fixture-realm"');
    expect(requests.flatMap(offeredNames)).not.toContain('get_dining');
    expect(dining).not.toHaveBeenCalled();
    expect(result.cards.map(card => card.tool)).toEqual(['propose_food_order']);
    expect(f.orderCalls).toEqual([]);
  });

  it('keeps the order readers for an order-status question that names 學餐', () => {
    expect(selectTools('學餐訂單好了嗎', false)).toEqual(expect.arrayContaining(['list_food_orders', 'get_food_order']));
  });
});
