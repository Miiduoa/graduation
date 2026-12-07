// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { run } from './runner';
import { personalSlotSelect, selectTools } from './tools';
import type { Model } from './contracts';
import {
  fixtureAdapter, fixtureBinding as binding, FIXTURE_NOW as now, FIXTURE_SECRET as secret,
} from './fixtures';

// Never calls a tool, so any card comes from the server's own slot fallback.
const prose: Model = async () => ({
  message: { role: 'assistant', content: '請查看結果。' },
  usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
});
async function ask(question: string) {
  const f = fixtureAdapter();
  const result = await run({ question, history: [], binding, adapter: f.adapter, model: prose, secret, now,
    writes: true, signal: new AbortController().signal, log: () => {} });
  return { ...result, writes: f.writes };
}
const PLANNING = ['get_due_work', 'get_day_overview', 'get_course_work', 'find_free_time', 'propose_study_plan'];

describe('an evening clock time alone is not a study slot', () => {
  it.each([
    '今晚8點的公車還有嗎', '明晚7點的活動在哪', '明晚19:30的活動', '今晚11點還有公車嗎',
    '今晚8點學餐還開嗎', '今晚八點圖書館還開嗎', '今晚八點有課嗎', '今晚七點的讀書會在哪',
  ])('%s gets no homework card', async (question) => {
    expect(personalSlotSelect(question)).toBe(false);
    const result = await ask(question);
    expect(result.cards).toEqual([]);
    expect(result.steps.map((step) => step.name)).not.toContain('propose_personal_event');
    expect(result.answer).not.toContain('寫作業');
    expect(result.writes).toHaveLength(0);
  });

  it('keeps the requested readers instead of study planning tools', () => {
    const transit = selectTools('今晚8點的公車還有嗎', false);
    expect(transit).toEqual(expect.arrayContaining(['get_transit', 'get_campus_info']));
    expect(transit.filter((name) => PLANNING.includes(name))).toEqual([]);
    const events = selectTools('明晚7點的活動在哪', false);
    expect(events).toContain('get_campus_events');
    expect(events.filter((name) => PLANNING.includes(name))).toEqual([]);
    const dining = selectTools('今晚8點學餐還開嗎', false);
    expect(dining).toContain('get_dining');
    expect(dining).not.toContain('propose_personal_event');
    expect(dining.filter((name) => PLANNING.includes(name))).toEqual([]);
  });
});

describe('an explicit reservation or review of course material is still a slot request', () => {
  it.each([
    '幫我預留今晚七點到八點去運動', '幫我保留明晚七點練球', '明晚七點複習課本', '明晚七點複習考古題', '明晚七點複習考試範圍',
  ])('%s', (question) => {
    expect(personalSlotSelect(question)).toBe(true);
    expect(selectTools(question, false)).toContain('propose_personal_event');
  });

  it.each(['今晚七點複習班的教室在哪', '今晚八點的複習課在哪', '今晚七點圖書館還開嗎，幫我預留位子'])('%s stays a question', (question) => {
    expect(personalSlotSelect(question)).toBe(false);
  });
});

describe('an evening clock time with study work still reserves the slot', () => {
  it.each([
    ['今晚八點寫', '2026-11-04', '20:00', '21:00'],
    ['今晚八點讀書', '2026-11-04', '20:00', '21:00'],
    ['今夜八點寫報告', '2026-11-04', '20:00', '21:00'],
    ['明晚七點複習英文', '2026-11-05', '19:00', '20:00'],
    ['明晚 19:30 讀書', '2026-11-05', '19:30', '20:30'],
  ])('%s', async (question, date, startTime, endTime) => {
    expect(personalSlotSelect(question)).toBe(true);
    const result = await ask(question);
    expect(result.cards.map((card) => card.tool)).toEqual(['propose_personal_event']);
    expect(result.cards[0].args).toMatchObject({ date, startTime, endTime, allDay: false });
    expect(result.writes).toHaveLength(0);
  });

  it.each([
    '今晚八點幫我留一小時寫', '剛剛那份最急的，今晚八點幫我留一小時寫',
    '今晚八點幫我新增讀書行程', '幫我新增個人行程，今晚20:00到21:00讀書',
  ])('still accepts %s', (question) => {
    expect(personalSlotSelect(question)).toBe(true);
  });
});
