// @vitest-environment node
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { assistantRoleToolAllowed } from '@campus/shared/src/assistantRoleProfiles';
import {
  augmentWithToolRouter,
  requestView,
  routeToolLabels,
  scoreToolRouterLabels,
  scoreToolRouterNeed,
  TOOL_ROUTER_DOMAINS,
  TOOL_ROUTER_FEATURE_VERSION,
  toolRouterFeatures,
  type ToolRouterModel,
} from './toolRouter';
import { toolNames } from './tools';

const GENERIC_TOOLS = ['get_today_context', 'propose_open_page'];
type Head = { bias: number; weightScale: number; thresholdLogit: number; threshold: number; weights: string };
/** Signed 8-bit weights as the artifact stores them. */
const pack = (values: number[]) => btoa(String.fromCharCode(...values.map((value) => value & 255)));
const head = (bias: number, weights: number[] = [0, 0, 0], thresholdLogit = 0): Head =>
  ({ bias, weightScale: 0.5, thresholdLogit, threshold: 0.5, weights: pack(weights) });
// Stands in for the code points the reference tables of a trained artifact leave unassigned.
const UNKNOWN = { unicodeVersion: 'fixture', unassigned: '378-379,1fae9,e0080-e00ff', fingerprint: 'sha256:fixture' };
function fixture(overrides: Partial<ToolRouterModel> = {}): ToolRouterModel {
  return {
    schemaVersion: 3,
    modelId: 'test-fixture-not-trained',
    featureVersion: TOOL_ROUTER_FEATURE_VERSION,
    repertoire: UNKNOWN,
    vocabulary: ['作', '作業', '業'],
    minimumCoverage: 0.2,
    maxLabels: 3,
    labels: [{ id: 'coursework', ...head(-1, [2, 6, 4]) }],
    ...overrides,
  };
}
const always = (...ids: (keyof typeof TOOL_ROUTER_DOMAINS)[]) =>
  ids.map((id, position) => ({ id, ...head(ids.length - position) }));

describe('request view of the tool router', () => {
  it('produces the views and features shared with the Python reference runtime', () => {
    const { cases } = JSON.parse(readFileSync(new URL(
      '../../../../../../scripts/agent-distillation/retrieval-v5/runtime-cases.json', import.meta.url), 'utf8')) as {
      cases: { text: string; view: string | null; features: string[] | null }[];
    };
    expect(cases.length).toBeGreaterThanOrEqual(80);
    for (const item of cases) {
      const view = requestView(item.text);
      expect([item.text, view]).toEqual([item.text, item.view]);
      expect(view === null ? null : [...toolRouterFeatures(view)].sort()).toEqual(item.features);
    }
  });

  it.each([
    '', 'q'.repeat(1001), '作\u0000業', '作\u200b業', '他說「查作業', '翻譯 作業', '例如作業', 'translate 作業',
  ])('abstains on empty, oversized, malformed, half-quoted or meta input: %j', (question) => {
    expect(requestView(question)).toBeNull();
    expect(scoreToolRouterLabels(question, fixture({ labels: always('coursework') }))).toEqual([]);
  });

  it('treats quoted spans as data and removes them', () => {
    expect(requestView('「查作業」是什麼意思')).toBe('是什麼意思');
    expect(requestView('幫我把"作業"這兩個字寫大一點')).toBe('幫我把\n這兩個字寫大一點');
  });

  it('reads line breaks and tabs as clause breaks', () => {
    expect(requestView('明天有什麼課？\r\n還有作業\t公車')).toBe('明天有什麼課\n還有作業\n公車');
    expect(toolRouterFeatures(requestView('作\n業') as string)).toEqual(new Set(['作', '業']));
    expect(routeToolLabels('作業\n\n作業', fixture())).toEqual(['coursework']);
  });

  it.each([
    ['不用幫我查作業了，明天第一節在哪', '明天第一節在哪'],
    ['作業不用查但是幫我看公車', '但是幫我看公車'],
    ['不用查作業還有公車', ''],
    ['先別管作業。晚餐吃什麼', '晚餐吃什麼'],
    ['不想知道還有幾份作業', ''],
    ['可不可以不要提醒我交作業', ''],
    ['我要兩個便當，飲料不用了', '我要兩個便當'],
    ['作業不用了謝謝', ''],
    ["don't check my homework, when is the next bus", ' when is the next bus'],
    ['do not show me the menu', ''],
  ])('drops the clause that declines help and keeps the rest: %s', (question, view) => {
    expect(requestView(question)).toBe(view);
  });

  it.each([
    ['明天的作業，算了', ''],
    ['作業 不用了', ''],
    ['查作業，算了，看公車好了', '看公車好了'],
    ['不用了，幫我看公車', '幫我看公車'],
    ['show my homework... never mind', ''],
    ['What time is my next class? Never mind.', ''],
    ['查公車，還是不用了', ''],
    ['查公車，不用好了', ''],
    ['查公車，想想還是算了', ''],
    ['show schedule no thanks', ''],
  ])('lets a clause that only declines withdraw the clause before it: %s', (question, view) => {
    expect(requestView(question)).toBe(view);
  });

  it.each([
    ['要交作業嗎，還是不用', '要交作業嗎'],
    ['學餐今天有開嗎？還是不用？', '學餐今天有開嗎'],
    ['Did I forget my homework due tomorrow?', 'Did I forget my homework due tomorrow'],
    ['Is there no need to register?', 'Is there no need to register'],
    ['我已經計算了學分', '我已經計算了學分'],
    ['免費的活動有哪些', '免費的活動有哪些'],
  ])('keeps the second half of a question and words that only look like declining: %s', (question, view) => {
    expect(requestView(question)).toBe(view);
  });

  it('ends a clause at a period only before a space or the end, so decimals stay whole', () => {
    expect(requestView('3.5 學分夠嗎')).toBe('3.5\n學分夠嗎');
    expect(requestView('a.b.c')).toBe('a.b.c');
    expect(requestView("When is my next class. Don't show the menu.")).toBe('When is my next class');
    expect(requestView('No thanks. Show my schedule')).toBe(' Show my schedule');
  });

  it('keeps a lone surrogate as an unknown character instead of failing', () => {
    expect(requestView('作業\ud83d')).toBe('作業\ud83d');
    expect([...toolRouterFeatures('作業\ud83d')].sort()).toEqual(['作', '作業', '業']);
    expect(routeToolLabels('作業\ud83d', fixture())).toEqual(['coursework']);
  });

  it('reads a code point outside the repertoire of the model as U+FFFD', () => {
    expect(requestView('作業\u0378公車', fixture())).toBe('作業\ufffd公車');
    expect(requestView('作業\u{1fae9}', fixture())).toBe('作業\ufffd');
    expect(requestView('\u{e0080}\u{e00ff}', fixture())).toBe('\ufffd\ufffd');
    // Inside the repertoire of the fixture, so it stays; the trained artifact does not know it.
    expect(requestView('\u{1ccd7}\u{1ccea}\u{1cce8}', fixture())).toBe('BUS');
    expect(requestView('\u{1ccd7}\u{1ccea}\u{1cce8}')).toBe('\ufffd\ufffd\ufffd');
    expect(requestView('作業\u{1f602}', fixture())).toBe('作業\u{1f602}');
    // The replacement comes first: what these tables call a format control, the reference never saw as one.
    expect(requestView('作\u200b業', fixture())).toBeNull();
    expect(requestView('作\u200b業', fixture({ repertoire: { ...UNKNOWN, unassigned: '200b' } }))).toBe('作\ufffd業');
    expect(routeToolLabels('作業\u0378', fixture())).toEqual(['coursework']);
  });

  it.each([
    undefined, null, {}, { unassigned: '' }, { unassigned: 'zz' }, { unassigned: '5-3' }, { unassigned: '110000' },
    { unassigned: '10-20,15-30' }, { unassigned: 'E0080' }, { unassigned: ['378'] }, { unassigned: '378,' },
  ])('abstains when the model states no usable repertoire: %j', (repertoire) => {
    const candidate = fixture({ repertoire: repertoire as ToolRouterModel['repertoire'] });
    expect(requestView('作業', candidate)).toBeNull();
    expect(scoreToolRouterLabels('作業', candidate)).toEqual([]);
    expect(augmentWithToolRouter('作業', GENERIC_TOOLS, [], ['get_transit'], candidate))
      .toEqual([...GENERIC_TOOLS, 'get_transit']);
  });

  it.each([
    '要不要幫我查一下作業', '你是不是要查作業', '需不需要看一下作業', '這堂課到底要不要',
    '特別想知道作業有幾份', '分別查作業和公車', '系別查詢', '我不知道作業有幾份', '我想申請學雜費減免',
    "don't forget to remind me about homework",
  ])('does not read a question or an ordinary 別, 不 or 免 as declining help: %s', (question) => {
    expect(requestView(question)).toBe(question);
  });
});

describe('features of the tool router', () => {
  it('uses character 1-3 grams for CJK runs, by code point', () => {
    expect([...toolRouterFeatures('作業')].sort()).toEqual(['作', '作業', '業']);
    expect([...toolRouterFeatures('𠮷野')].sort()).toEqual(['野', '𠮷', '𠮷野'].sort());
    expect(toolRouterFeatures('交作業')).toEqual(new Set(['交', '作', '業', '交作', '作業', '交作業']));
  });

  it('uses whole tokens and padded trigrams for Latin runs, and a length class for numbers', () => {
    expect(toolRouterFeatures('Bus')).toEqual(new Set(['=bus', '<bu', 'bus', 'us>']));
    expect(toolRouterFeatures('208')).toEqual(new Set(['=#3']));
    expect(toolRouterFeatures('20261206')).toEqual(new Set(['=#4']));
    expect(toolRouterFeatures('ab')).toEqual(new Set(['=ab']));
    expect(toolRouterFeatures('a1 作業')).toEqual(new Set(['=a1', '作', '業', '作業']));
  });

  it('lowers one code point at a time, so a final capital sigma is read like any other', () => {
    expect([...toolRouterFeatures('ΟΔΟΣ')].sort()).toEqual(['δ', 'δο', 'δοσ', 'ο', 'οδ', 'οδο', 'οσ', 'σ']);
    expect(toolRouterFeatures('ΟΔΟΣ')).toEqual(toolRouterFeatures('οδοσ'));
    expect(toolRouterFeatures('BUS')).toEqual(toolRouterFeatures('bus'));
  });

  it('never joins grams across punctuation, spaces or clause breaks', () => {
    expect(toolRouterFeatures('作\n業')).toEqual(new Set(['作', '業']));
    expect(toolRouterFeatures('作，業')).toEqual(new Set(['作', '業']));
  });
});

describe('tool router scoring', () => {
  it('scores binary features scaled by the active vocabulary size', () => {
    const scores = scoreToolRouterLabels('作業！', fixture());
    expect(scores).toHaveLength(1);
    expect(scores[0].label).toBe('coursework');
    expect(scores[0].logit).toBeCloseTo(-1 + (12 * 0.5) / Math.sqrt(3), 12);
    expect(scores[0].score).toBeCloseTo(1 / (1 + Math.exp(-scores[0].logit)), 12);
    expect(scores[0].selected).toBe(true);
    expect(routeToolLabels('作業', fixture())).toEqual(['coursework']);
    expect(routeToolLabels('作業', fixture({ labels: [{ id: 'coursework', ...head(-1, [2, 6, 4], 2.5) }] }))).toEqual([]);
  });

  it('reads negative weights and disables a head whose weights do not fit the vocabulary', () => {
    const negative = fixture({ labels: [{ id: 'coursework', ...head(1, [-128, 127, -3], -1000) }] });
    expect(scoreToolRouterLabels('作業', negative)[0].logit).toBeCloseTo(1 + (-4 * 0.5) / Math.sqrt(3), 12);
    const broken = fixture({ labels: [
      { id: 'coursework', ...head(100, [1, 1]) },
      { id: 'transit', ...head(100), weights: 'not base64 !' },
      { id: 'clubs', ...head(1) },
    ] });
    expect(scoreToolRouterLabels('作業', broken).map((item) => item.label)).toEqual(['clubs']);
    // atob() alone would skip the spaces and accept a URL-safe alphabet; the reference decoder does not.
    for (const weights of ['AA AA', 'AAAA\n', 'AAA', 'AA-_', '=AAA', 12 as unknown as string]) {
      const lenient = fixture({ labels: [{ id: 'coursework', ...head(100), weights }] });
      expect(scoreToolRouterLabels('作業', lenient)).toEqual([]);
    }
    const closed = fixture({ need: { ...head(100), weights: pack([0, 0]) }, labels: always('clubs') });
    expect(scoreToolRouterNeed('作業', closed)).toBeNull();
    expect(routeToolLabels('作業', closed)).toEqual([]);
  });

  it('abstains on unseen text, fewer than two known features and low vocabulary coverage', () => {
    expect(scoreToolRouterLabels('完全沒看過的字', fixture())).toEqual([]);
    expect(scoreToolRouterLabels('作', fixture())).toEqual([]);
    expect(scoreToolRouterLabels('作業跟完全沒看過的一長串字', fixture({ minimumCoverage: 0.5 }))).toEqual([]);
    expect(scoreToolRouterLabels('作業跟完全沒看過的一長串字', fixture({ minimumCoverage: 0 }))).toHaveLength(1);
  });

  it('selects no label below the boundary of the need head', () => {
    const closed = fixture({ need: head(-5), labels: always('coursework', 'transit') });
    expect(scoreToolRouterNeed('作業', closed)).toBe(-5);
    expect(scoreToolRouterLabels('作業', closed).map((item) => item.selected)).toEqual([false, false]);
    expect(routeToolLabels('作業', closed)).toEqual([]);
    expect(augmentWithToolRouter('作業', GENERIC_TOOLS, [], [], closed)).toEqual(GENERIC_TOOLS);
    const open = fixture({ need: head(-5, [0, 0, 0], -5), labels: always('coursework', 'transit') });
    expect(routeToolLabels('作業', open)).toEqual(['coursework', 'transit']);
    expect(scoreToolRouterNeed('作業', fixture())).toBeNull();
    expect(scoreToolRouterNeed('完全沒看過的字', closed)).toBeNull();
  });

  it('orders labels by confidence, bounds their number and honours the skip list', () => {
    const candidate = fixture({ maxLabels: 2, labels: [
      { id: 'coursework', ...head(1) }, { id: 'availability', ...head(3) }, { id: 'food_orders', ...head(2) },
    ] });
    expect(routeToolLabels('作業', candidate)).toEqual(['availability', 'food_orders']);
    expect(routeToolLabels('作業', candidate, ['availability'])).toEqual(['food_orders', 'coursework']);
    expect(routeToolLabels('作業', fixture({ maxLabels: 0 }))).toEqual([]);
  });

  it('ignores unknown labels, unusable boundaries and incompatible artifacts', () => {
    const candidate = fixture({ labels: [
      { id: 'propose_food_order', ...head(100) },
      { id: 'transit', ...head(100, [0, 0, 0], Number.NaN) },
    ] as unknown as ToolRouterModel['labels'] });
    expect(routeToolLabels('作業', candidate)).toEqual([]);
    expect(scoreToolRouterLabels('作業', fixture({ schemaVersion: 2 as 3 }))).toEqual([]);
    expect(scoreToolRouterLabels('作業', fixture({ featureVersion: 'other' as typeof TOOL_ROUTER_FEATURE_VERSION })))
      .toEqual([]);
    expect(routeToolLabels('作業', fixture({ need: head(5, [0, 0, 0], Number.NaN), labels: always('transit') })))
      .toEqual([]);
    const extremes = scoreToolRouterLabels('作業', fixture({ labels: [
      { id: 'coursework', ...head(1000) }, { id: 'transit', ...head(-1000) },
    ] }));
    expect(extremes.map((item) => item.logit)).toEqual([1000, -1000]);
    expect(extremes[0].score).toBe(1);
    expect(extremes[1].score).toBeGreaterThanOrEqual(0);
    expect(extremes[1].score).toBeLessThan(1e-12);
  });
});

describe('additive selection with the tool router', () => {
  it('keeps existing tools and their order and adds only missing readers', () => {
    const existing = [...GENERIC_TOOLS, 'get_food_locations'];
    const before = [...existing];
    const result = augmentWithToolRouter('作業', existing, [], [], fixture({
      labels: always('food_menu', 'coursework', 'clubs'),
    }));
    expect(result).toEqual([...before, 'get_food_menu', 'get_due_work', 'list_clubs', 'get_club_feed']);
    expect(existing).toEqual(before);
    expect(augmentWithToolRouter('作業', result, [], [], fixture({ labels: always('food_menu', 'coursework', 'clubs') })))
      .toEqual(result);
  });

  it('adds a label only when all of its readers fit the eight-tool limit', () => {
    const seven = [...GENERIC_TOOLS, 'get_due_work', 'get_schedule', 'get_calendar', 'find_free_time', 'get_dining'];
    const candidate = fixture({ labels: always('clubs', 'transit', 'events') });
    expect(augmentWithToolRouter('作業', seven, [], [], candidate)).toEqual([...seven, 'get_transit']);
    const eight = [...seven, 'get_materials'];
    expect(augmentWithToolRouter('作業', eight, [], [], candidate)).toEqual(eight);
  });

  it('leaves a label alone when the caller already routed it', () => {
    const candidate = fixture({ labels: always('campus_map', 'transit') });
    expect(augmentWithToolRouter('作業', GENERIC_TOOLS, ['campus_map'], [], candidate))
      .toEqual([...GENERIC_TOOLS, 'get_transit']);
  });

  it('keeps every reader an earlier retriever suggested when the model carries no floor', () => {
    // On 作業: coursework scores about 2.46 and is selected, transit scores exactly -3.
    const candidate = fixture({ labels: [{ id: 'coursework', ...head(-1, [2, 6, 4]) }, { id: 'transit', ...head(-3) }] });
    expect(augmentWithToolRouter('作業', GENERIC_TOOLS, [], ['get_transit', 'get_due_work'], candidate))
      .toEqual([...GENERIC_TOOLS, 'get_transit', 'get_due_work']);
  });

  it('drops a suggested reader whose label it scores below the floor, before adding its own labels', () => {
    const labels = [{ id: 'coursework' as const, ...head(-1, [2, 6, 4]) }, { id: 'transit' as const, ...head(-3) }];
    expect(augmentWithToolRouter('作業', GENERIC_TOOLS, [], ['get_transit', 'get_calendar'],
      fixture({ labels, suggestionFloorLogit: -2 }))).toEqual([...GENERIC_TOOLS, 'get_calendar', 'get_due_work']);
    expect(augmentWithToolRouter('作業', GENERIC_TOOLS, [], ['get_transit'],
      fixture({ labels, suggestionFloorLogit: -3 }))).toEqual([...GENERIC_TOOLS, 'get_transit', 'get_due_work']);
    // The floor reviews suggestions only: a skipped label keeps the reader the caller routed itself.
    expect(augmentWithToolRouter('作業', [...GENERIC_TOOLS, 'get_transit'], ['transit'], [],
      fixture({ labels, suggestionFloorLogit: 100 }))).toEqual([...GENERIC_TOOLS, 'get_transit', 'get_due_work']);
  });

  it('keeps a suggestion when it has no score for it or no usable floor', () => {
    const labels = [{ id: 'coursework' as const, ...head(-1, [2, 6, 4]) }, { id: 'transit' as const, ...head(-3) }];
    const strict = fixture({ labels, suggestionFloorLogit: 100 });
    expect(augmentWithToolRouter('完全沒看過的字', GENERIC_TOOLS, [], ['get_transit'], strict))
      .toEqual([...GENERIC_TOOLS, 'get_transit']);
    expect(augmentWithToolRouter('作業', GENERIC_TOOLS, [], ['get_calendar', 'propose_food_order'], strict))
      .toEqual([...GENERIC_TOOLS, 'get_calendar', 'propose_food_order', 'get_due_work']);
    expect(augmentWithToolRouter('作業', GENERIC_TOOLS, [], ['get_transit'], strict))
      .toEqual([...GENERIC_TOOLS, 'get_due_work']);
    for (const floor of [Number.NaN, Number.POSITIVE_INFINITY, '0' as unknown as number]) {
      expect(augmentWithToolRouter('作業', GENERIC_TOOLS, ['coursework'], ['get_transit'],
        fixture({ labels, suggestionFloorLogit: floor }))).toEqual([...GENERIC_TOOLS, 'get_transit']);
    }
  });

  it('never repeats a suggested tool or lets suggestions pass the eight-tool limit', () => {
    const seven = [...GENERIC_TOOLS, 'get_schedule', 'get_calendar', 'find_free_time', 'get_dining', 'get_materials'];
    expect(augmentWithToolRouter('作業', seven, [], ['get_calendar', 'get_transit', 'get_due_work'], fixture()))
      .toEqual([...seven, 'get_transit']);
    const eight = [...seven, 'get_transit'];
    expect(augmentWithToolRouter('作業', eight, [], ['get_due_work'], fixture())).toEqual(eight);
  });

  it('only ever names existing read-only tools, still subject to the role filter', () => {
    const readers = Object.values(TOOL_ROUTER_DOMAINS).flat();
    expect(new Set(readers).size).toBe(readers.length);
    expect(readers.every((name) => toolNames.includes(name))).toBe(true);
    expect(readers.every((name) => /^(get_|list_|find_free_time$)/.test(name)
      && !/propose|reorder|write|execute|submit|cancel/.test(name))).toBe(true);
    const selected = augmentWithToolRouter('作業', GENERIC_TOOLS, [], [], fixture({
      labels: always('coursework', 'food_orders', 'timetable'),
    }));
    const teacher = selected.filter((name) => assistantRoleToolAllowed('teacher', name));
    expect(teacher).toContain('get_schedule');
    expect(teacher).not.toContain('get_due_work');
    expect(teacher).not.toContain('list_food_orders');
    expect(selected.filter((name) => assistantRoleToolAllowed('student', name))).toEqual(selected);
  });
});
