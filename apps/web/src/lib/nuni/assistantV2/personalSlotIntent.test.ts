// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { assistantServiceHref } from '@campus/shared/src/assistantServices';
import type { Model } from './contracts';
import { fixtureAdapter, fixtureBinding as binding, FIXTURE_NOW as now, FIXTURE_SECRET as secret } from './fixtures';
import { publicCampusSourcePath, type PublicCampusRead } from './publicCampus';
import { publicEventHref } from './publicEvent';
import { run } from './runner';
import { personalSlotSelect, selectTools } from './tools';

const usage = { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 };
// The tools the study-slot path adds; a question about something else needs none of them.
const STUDY_TOOLS = ['get_due_work', 'get_day_overview', 'get_course_work', 'find_free_time', 'propose_study_plan'];

/** Calls `tool` once if it is offered, then answers without further tools. */
function readOnce(tool?: string, args: Record<string, unknown> = {}): Model {
  let called = false;
  return async (input) => {
    const offered = (input.tools ?? []).map((item) => (item as { function: { name: string } }).function.name);
    if (tool && !called && offered.includes(tool)) {
      called = true;
      return { message: { role: 'assistant', tool_calls: [{ id: 'read', type: 'function',
        function: { name: tool, arguments: JSON.stringify(args) } }] }, usage };
    }
    return { message: { role: 'assistant', content: '已依查詢結果回覆。' }, usage };
  };
}
function ask(question: string, model: Model, f = fixtureAdapter()) {
  return run({ question, history: [], binding, adapter: f.adapter, model, now, secret,
    writes: true, signal: new AbortController().signal, log: () => {} });
}
function eveningEvents(): PublicCampusRead {
  const schoolId = binding.schoolId, source = 'school-club-events' as const, id = 'evening-show';
  return { version: 1, kind: 'events', schoolId, source, sourcePath: publicCampusSourcePath(schoolId, source),
    checkedAt: new Date(now).toISOString(), status: 'ready', partial: false,
    items: [{ id, schoolId, title: '社團成果展', startsAt: '2026-11-05T11:00:00.000Z', endsAt: '2026-11-05T13:00:00.000Z',
      location: '活動中心', href: publicEventHref({ schoolId, source, id }), summary: '' }],
    href: assistantServiceHref('events', schoolId)! };
}

describe('an evening clock time alone is not a request to keep that time', () => {
  it.each([
    ['今晚8點的公車還有嗎', 'get_transit', { action: 'campus' }],
    ['今晚8點還有公車嗎', 'get_transit', { action: 'campus' }],
    ['明晚7點的活動在哪', 'get_campus_events', {}],
    ['今晚九點學餐還有開嗎', 'get_dining', {}],
  ] as const)('%s keeps its own readers and gets no study card', async (question, reader, args) => {
    expect(personalSlotSelect(question)).toBe(false);
    const names = selectTools(question, false);
    for (const name of STUDY_TOOLS) expect(names).not.toContain(name);
    if (reader) expect(names).toContain(reader);
    const f = fixtureAdapter();
    f.adapter.publicCampus = async () => eveningEvents();
    const result = await ask(question, readOnce(reader, args), f);
    expect(result.cards).toEqual([]);
    expect(result.steps.map((step) => step.name)).not.toContain('propose_personal_event');
    expect(result.answer).not.toContain('寫作業');
    if (reader) expect(result.steps).toContainEqual(expect.objectContaining({ name: reader, status: 'ok' }));
    if (reader === 'get_transit') expect(result.answer).not.toContain('未查到交通資料');
    if (reader === 'get_campus_events') expect(result.answer).toContain('社團成果展');
    expect(f.writes).toEqual([]);
  });

  it.each([
    '今晚九點圖書館還能讀書嗎',
    '明晚7點的讀書會在哪',
    '今晚8點自習室還開嗎',
    '今晚七點的課在哪間教室',
    '今晚8點吃什麼',
    '今晚8點我有空嗎',
    '今晚8點的公車還有嗎，我要回去讀書',
    '今晚8點的座位可以幫我保留嗎',
    '今晚8點的活動要預留時間嗎',
    // Saying what the user will do then does not turn a question into a request.
    '今晚九點要讀書，圖書館還開嗎',
    '今晚8點回去讀書，公車還有嗎',
    '明晚7點想複習，哪間教室有空',
    '今晚8點想讀書，幫我找間教室',
    '今晚8點寫作業，明天中午吃什麼',
  ])('does not prepare a study slot for %s', async (question) => {
    expect(personalSlotSelect(question)).toBe(false);
    const f = fixtureAdapter();
    const result = await ask(question, readOnce(), f);
    expect(result.cards).toEqual([]);
    expect(result.steps.map((step) => step.name)).not.toContain('propose_personal_event');
    expect(f.writes).toEqual([]);
  });
});

describe('a request to keep evening time for the user’s own work still prepares the slot', () => {
  it.each([
    ['今晚八點幫我留一小時寫', '2026-11-04', '20:00'],
    ['今晚八點幫我排寫作業', '2026-11-04', '20:00'],
    ['今晚八點幫我新增讀書行程', '2026-11-04', '20:00'],
    ['今晚8點寫作業', '2026-11-04', '20:00'],
    ['明晚七點讀書', '2026-11-05', '19:00'],
    ['今晚8點幫我保留兩個小時', '2026-11-04', '20:00'],
    ['可以幫我新增今晚8點讀書的行程嗎', '2026-11-04', '20:00'],
    ['今晚8點可以留一個小時讀書嗎', '2026-11-04', '20:00'],
  ])('%s', async (question, date, startTime) => {
    expect(personalSlotSelect(question)).toBe(true);
    const f = fixtureAdapter();
    const result = await ask(question, readOnce(), f);
    expect(result.cards).toEqual([expect.objectContaining({
      tool: 'propose_personal_event',
      args: expect.objectContaining({ date, startTime, title: expect.stringMatching(/^寫作業/) }),
    })]);
    expect(f.writes).toEqual([]);
  });

  it.each([
    '今晚8點到10點，我要讀書',
    '幫我新增個人行程，今晚20:00到21:00讀書',
    '明晚8點準備期中考',
    '今晚八點幫我排寫作業，好嗎',
    '今晚8點能留時間讀書嗎',
    '今晚8點可以新增讀書行程嗎',
    '今晚8點寫幾題習題',
    '今晚8點讀英文',
    '今晚8點看書',
  ])('keeps the stated work as a slot request: %s', (question) => {
    expect(personalSlotSelect(question)).toBe(true);
  });
});
