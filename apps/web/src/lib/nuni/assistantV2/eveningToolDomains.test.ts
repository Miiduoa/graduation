// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { run } from './runner';
import { selectTools, toolSelectionNotice } from './tools';
import { augmentToolSelection } from './toolRetrieval';
import type { Model } from './contracts';
import {
  fixtureAdapter, fixtureBinding as binding, FIXTURE_NOW as now, FIXTURE_SECRET as secret,
} from './fixtures';

const usage = { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 };
// Answers in prose only, so every requested domain stays unqueried.
const prose: Model = async () => ({ message: { role: 'assistant', content: '請查看結果。' }, usage });
async function ask(question: string, model: Model = prose) {
  const f = fixtureAdapter();
  const result = await run({ question, history: [], binding, adapter: f.adapter, model, secret, now,
    writes: true, signal: new AbortController().signal, log: () => {} });
  return { ...result, writes: f.writes };
}
const notice = (labels: string) => `本輪尚未完成查詢：${labels}。這些項目的內容仍待確認。`;

describe('an evening word alone does not request a personal event', () => {
  it.each([
    ['今晚的公車還有嗎', notice('公車／交通')],
    ['今夜還有公車嗎', notice('公車／交通')],
    ['今晚8點的公車還有嗎', notice('公車／交通')],
    ['明晚7點的活動在哪', notice('公開活動')],
    ['明晚有什麼活動', notice('公開活動')],
    ['今晚吃什麼', notice('餐廳')],
    ['今晚學餐還有開嗎', notice('餐廳')],
  ])('%s', async (question, expected) => {
    const result = await ask(question);
    expect(result.answer).not.toContain('個人事件');
    if (expected) expect(result.answer.endsWith('\n\n' + expected)).toBe(true);
    else expect(result.answer).not.toContain('本輪尚未完成查詢');
    expect(result.cards).toEqual([]);
    expect(toolSelectionNotice(question, false, [])).not.toContain('個人事件');
    expect(selectTools(question, false)).not.toContain('propose_personal_event');
  });

  it.each([
    ['今晚的公車還有嗎', '公車還有嗎'],
    ['今晚8點的公車還有嗎', '8點的公車還有嗎'],
    ['明晚7點的活動在哪', '7點的活動在哪'],
    // More than eight tools: the evening word no longer takes a primary slot.
    ['今晚查教材、社團、公車和點餐菜單', '查教材、社團、公車和點餐菜單'],
    ['明晚的活動、公告、社團和教材', '活動、公告、社團和教材'],
    ['今晚學餐還有開嗎', '學餐還有開嗎'],
  ])('selects the same tools for %s as for %s', (evening, plain) => {
    expect(selectTools(evening, false)).toEqual(selectTools(plain, false));
    expect(selectTools(evening, true)).toEqual(selectTools(plain, true));
  });

  it('keeps the eight-tool budget for the requested readers', () => {
    const names = selectTools('今晚查教材、社團、公車和點餐菜單', false);
    expect(names).toHaveLength(8);
    expect(names).toEqual(expect.arrayContaining(['get_materials', 'list_clubs', 'get_transit', 'get_food_menu']));
    expect(names).not.toContain('propose_personal_event');
  });

  it('lets retrieval augment a question with no rule-matched domain', () => {
    const question = '今晚怎麼了';
    expect(toolSelectionNotice(question, true, [])).toBe('');
    expect(selectTools(question, false))
      .toEqual(augmentToolSelection(question, ['get_today_context', 'propose_open_page']));
  });

  it('routes 學餐 through get_dining and still prepares no personal-event card', async () => {
    const question = '今晚學餐還有開嗎';
    expect(selectTools(question, false)).toContain('get_dining');
    expect(selectTools(question, false)).not.toContain('propose_personal_event');
    const result = await ask(question);
    expect(result.cards).toEqual([]);
    expect(result.steps.map((step) => step.name)).not.toContain('propose_personal_event');
    expect(result.answer).not.toContain('寫作業');
    expect(result.answer).toContain('本輪尚未完成查詢：餐廳');
    expect(result.writes).toHaveLength(0);
  });
});

describe('genuine evening calendar requests keep the personal-event domain', () => {
  it.each([
    '今晚八點幫我新增讀書行程',
    '幫我新增個人行程，今晚20:00到21:00讀書',
    '今晚九點開會，幫我新增行程',
    '今晚七點的讀書會記到行事曆',
    '今晚的讀書會記到行事曆',
    '明晚七點跟同學聚餐，加到日曆',
    '今晚八點幫我留一小時寫',
    '今晚八點寫',
  ])('%s', (question) => {
    expect(toolSelectionNotice(question, false, [])).toContain('個人事件');
    expect(toolSelectionNotice(question, false, ['propose_personal_event'])).not.toContain('個人事件');
    expect(selectTools(question, false)).toContain('propose_personal_event');
  });

  it('keeps the event tool among more than eight tools when the calendar is named', () => {
    const names = selectTools('今晚的教材、社團、公車、活動，幫我記到行事曆', false);
    expect(names).toHaveLength(8);
    expect(names).toContain('propose_personal_event');
  });

  it('still reports an unproposed evening calendar entry', async () => {
    const result = await ask('今晚七點的讀書會記到行事曆');
    expect(result.cards).toEqual([]);
    expect(result.answer.endsWith('\n\n' + notice('個人事件'))).toBe(true);
  });

  it('offers the event tool for an evening calendar entry', async () => {
    let calls = 0;
    let advertised: unknown[] = [];
    const event = { title: '讀書會', date: '2026-11-04', allDay: false, startTime: '19:00', endTime: '20:00' };
    const model: Model = async (input) => {
      if (++calls > 1) return { message: { role: 'assistant', content: '請核對讀書會確認卡。' }, usage };
      advertised = input.tools ?? [];
      return { message: { role: 'assistant', content: null, tool_calls: [{ id: 'event', type: 'function',
        function: { name: 'propose_personal_event', arguments: JSON.stringify(event) } }] }, usage };
    };
    const result = await ask('今晚七點的讀書會記到行事曆', model);
    expect(advertised.map((tool) => (tool as { function: { name: string } }).function.name))
      .toContain('propose_personal_event');
    expect(result.cards.map((card) => card.tool)).toEqual(['propose_personal_event']);
    expect(result.cards[0].args).toMatchObject(event);
    expect(result.answer).not.toContain('本輪尚未完成查詢');
    expect(result.writes).toHaveLength(0);
  });
});
