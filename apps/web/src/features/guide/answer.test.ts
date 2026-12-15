import { afterEach, expect, it, vi } from 'vitest';
import {
  answerGuideQuestion,
  parseBudget,
  parseBusDestination,
  parseShopHours,
  type GuideContext,
  type GuideLoaders,
} from './answer';
import { campusBusStops, findCampusPlaces } from './places';
import { detectGuideTopics } from './topics';
import type { GuideAnswer, GuideBlock, GuideCard } from './types';

afterEach(() => {
  vi.unstubAllEnvs();
});

const shops = [
  { id: 'brunch', name: '好好日子早午餐', location: '至善樓 1F', merchantMode: 'native_order', sourceLabel: '校方餐廳資訊' },
  { id: 'hill', name: '早安山丘', location: '宜園 B1', intro: '宜園餐廳 · 06:00–13:30 · 04-26521951' },
  { id: 'louisa', name: '路易莎咖啡', location: '至善樓 2F' },
  { id: 'family', name: '全家便利商店', location: '至善樓 1F' },
];
const menus = [
  { name: '起司牛肉堡套餐', cafeteriaId: 'brunch', price: 125, category: '超值套餐' },
  { name: '鐵板麵套餐', cafeteriaId: 'brunch', price: 100, category: '超值套餐' },
  { name: '火腿蛋餅', cafeteriaId: 'brunch', price: 40, category: '蛋餅' },
  { name: '加蛋', cafeteriaId: 'brunch', price: 15, category: '輕食' },
  { name: '奶茶', cafeteriaId: 'brunch', price: 25, category: '飲料' },
];

function context(overrides: Partial<GuideContext> = {}, loaders: Partial<GuideLoaders> = {}): GuideContext {
  return {
    schoolId: 'pu',
    schoolName: '靜宜大學',
    search: 'schoolId=pu&campus=pu',
    // 09:00 in Taipei.
    now: new Date('2026-12-07T01:00:00Z'),
    signal: new AbortController().signal,
    loaders: {
      cafeterias: vi.fn(async () => ({ cafeterias: shops, menus })),
      transit: vi.fn(async () => ({ status: 'unavailable' as const, reason: 'not-configured' as const })),
      schedule: vi.fn(() => ({ status: 'none' as const })),
      courses: vi.fn(async () => null),
      ...loaders,
    },
    ...overrides,
  };
}

const cards = (answer: GuideAnswer): GuideCard[] =>
  answer.blocks.flatMap((block) => (block.kind === 'cards' ? block.cards : []));
const texts = (answer: GuideAnswer): string =>
  answer.blocks.flatMap((block) => (block.kind === 'text' ? [block.text] : [])).join('\n');
const links = (answer: GuideAnswer) =>
  answer.blocks.flatMap((block) => (block.kind === 'links' ? block.links : []));
const kinds = (answer: GuideAnswer): GuideBlock['kind'][] => answer.blocks.map((block) => block.kind);

it.each([
  ['現在哪裡有東西吃', ['dining']],
  ['圖書館怎麼走？', ['library']],
  ['公車什麼時候來？', ['bus']],
  ['怎麼去沙鹿車站', ['bus']],
  ['主顧樓在哪', ['place']],
  ['宜園餐廳在哪', ['place']],
  ['今天要上什麼課？', ['schedule']],
  ['我要交作業', ['private']],
  ['明天沒課，想讀書再吃飯', ['library', 'dining']],
  ['我要借書。教室在哪裡？', ['library', 'place']],
  ['教室怎麼走？我要續借', ['place', 'library']],
  ['現在哪裡有東西吃，教室在哪', ['dining', 'place']],
  ['想喝咖啡，哪裡有', ['dining']],
  ['有素食嗎', ['dining']],
  ['想喝奶茶', ['dining']],
  ['什麼時候期中考', ['announcements']],
  ['末班車幾點', ['bus']],
  ['幾點有車到台中', ['bus']],
  ['where can I eat', ['dining']],
  ['where is the library', ['library']],
  ['next bus', ['bus']],
  ['business school 在哪', ['place']],
  ['哈囉', ['greeting']],
  ['幫我寫一首詩', []],
])('reads %s as %j', (question, expected) => {
  expect(detectGuideTopics(question, 'pu')).toEqual(expected);
});

it('finds campus places by official name, short name and everyday words', () => {
  expect(findCampusPlaces('主顧聖母堂在哪', 'pu').map((place) => place.id)).toEqual(['pu-chapel']);
  expect(findCampusPlaces('主顧怎麼走', 'pu').map((place) => place.id)).toEqual(['pu-zhugu']);
  expect(findCampusPlaces('哪裡可以影印', 'pu').map((place) => place.id)).toEqual(['pu-zhishan', 'pu-library']);
  expect(findCampusPlaces('體育館', 'pu')[0]).toMatchObject({ id: 'pu-gym', category: '運動' });
  expect(findCampusPlaces('體育館', 'pu')[0].walkMinutes).toBeGreaterThan(0);
  // No reviewed map exists for other schools; nothing is guessed.
  expect(findCampusPlaces('體育館', 'nthu')).toEqual([]);
});

it('merges the two sides of a road into one stop per name', () => {
  const stops = campusBusStops('pu');
  expect(new Set(stops.map((stop) => stop.name)).size).toBe(stops.length);
  expect(stops.find((stop) => stop.name === '靜宜大學（英才路）')?.routes).toContain('162 往沙鹿火車站');
  expect(stops.every((stop) => !stop.routes.includes('公車頁'))).toBe(true);
});

it('reads a budget, opening hours and a destination out of plain questions', () => {
  expect(parseBudget('100 元以內吃什麼')).toBe(100);
  expect(parseBudget('預算 80 的午餐')).toBe(80);
  expect(parseBudget('有什麼好吃的')).toBeNull();
  expect(parseShopHours(shops[1])).toEqual({ label: '06:00–13:30', from: 360, to: 810 });
  expect(parseShopHours(shops[0])).toBeNull();
  expect(parseBusDestination('怎麼去沙鹿車站')).toBe('沙鹿車站');
  expect(parseBusDestination('到台中車站要搭什麼車')).toBe('台中車站');
  expect(parseBusDestination('下一班公車')).toBe('');
  expect(parseBusDestination('怎麼回學校')).toBe('');
  expect(parseBusDestination('幾點有車到台中')).toBe('台中');
  expect(parseBusDestination('公車到沙鹿車站要多久')).toBe('沙鹿車站');
  expect(parseBusDestination('末班車幾點')).toBe('');
});

it.each([
  ['5 元以內吃什麼', 5],
  ['0 元以內吃什麼', 0],
  ['預算 ５．５ 的飲料', 5.5],
  ['12,000 元以內吃什麼', 12000],
  ['12345 元以內吃什麼', 12345],
])('preserves the full budget in %s', (question, expected) => {
  expect(parseBudget(question)).toBe(expected);
});

it('never recommends paid items for a zero or single-digit budget', async () => {
  for (const question of ['0 元以內吃什麼', '5 元以內吃什麼']) {
    const answer = await answerGuideQuestion(question, context());
    expect(texts(answer)).toContain('沒找到');
    expect(cards(answer).every((card) => !card.lines?.length)).toBe(true);
  }
});

it('does not accept negative or non-finite menu prices as verified matches', async () => {
  const answer = await answerGuideQuestion('5 元以內吃什麼', context({}, {
    cafeterias: vi.fn(async () => ({
      cafeterias: shops,
      menus: [
        { name: '錯誤價格麵包', cafeteriaId: 'brunch', price: -1 },
        { name: '未知價格麵包', cafeteriaId: 'brunch', price: -Infinity },
        { name: '免費試吃', cafeteriaId: 'brunch', price: 0 },
      ],
    })),
  }));
  expect(cards(answer)).toHaveLength(1);
  expect(cards(answer)[0].lines).toEqual(['免費試吃　$0']);
});

it('lists every campus shop, open ones first, with a link to each menu', async () => {
  const answer = await answerGuideQuestion('現在哪裡有東西吃', context());
  expect(texts(answer)).toContain('4 家校內餐飲中，1 家現在在公告的營業時段內');
  expect(cards(answer).map((card) => card.title)).toEqual([
    '早安山丘', '好好日子早午餐', '路易莎咖啡', '全家便利商店',
  ]);
  expect(cards(answer)[0]).toMatchObject({ meta: '宜園 B1 · 06:00–13:30', tags: ['營業時段內'] });
  expect(cards(answer)[1].link?.href).toBe('/cafeteria/brunch?schoolId=pu&campus=pu');
  expect(cards(answer)[1].tags ?? []).not.toContain('可線上點餐');
});

it('tags native-order shops as orderable only while platform ordering is on', async () => {
  vi.stubEnv('NEXT_PUBLIC_ONLINE_ORDERING', 'true');
  const answer = await answerGuideQuestion('現在哪裡有東西吃', context());
  expect(cards(answer)[1].tags).toEqual(['可線上點餐']);
});

it.each([
  ['22:00–02:00', 1320, true],
  ['22:00–02:00', 0, true],
  ['22:00–02:00', 119, true],
  ['22:00–02:00', 120, false],
  ['22:00–02:00', 720, false],
  ['22:00–24:00', 1439, true],
  ['22:00–24:00', 0, false],
  ['06:00–13:30', 360, true],
  ['06:00–13:30', 810, false],
  ['24:30–02:00', 0, null],
  ['08:00–24:30', 600, null],
  ['24:00–02:00', 0, null],
  ['08:00–08:00', 480, null],
  ['00:00–24:00', 0, true],
  ['00:00–24:00', 1439, true],
  ['未公告', 600, null],
] as const)('reports published shop hours %s at Taipei minute %i as %s', async (openingHours, minutes, expected) => {
  const answer = await answerGuideQuestion('現在哪裡有東西吃', context({
    now: new Date(Date.parse('2026-12-06T16:00:00Z') + minutes * 60_000),
  }, {
    cafeterias: vi.fn(async () => ({
      cafeterias: [{ id: 'night-shop', name: '測試店家', openingHours }],
      menus: [],
    })),
  }));
  expect(cards(answer)).toHaveLength(1);
  expect(cards(answer)[0].tags).toEqual(
    expected === null ? [] : [expected ? '營業時段內' : '現在不在營業時段'],
  );
});

it('never presents sold-out or unavailable dishes, or add-ons, as food options', async () => {
  const cafeterias = vi.fn(async () => ({
    cafeterias: shops,
    menus: [
      { name: '加蛋', cafeteriaId: 'brunch', price: 15 },
      { name: '限量牛排', cafeteriaId: 'brunch', price: 180, soldOut: true },
      { name: '季節鬆餅', cafeteriaId: 'brunch', price: 90, available: false },
      { name: '火腿蛋餅', cafeteriaId: 'brunch', price: 40 },
      { name: '鐵板麵套餐', cafeteriaId: 'brunch', price: 100 },
    ],
  }));
  const brunch = (answer: GuideAnswer) => cards(answer).find((card) => card.title === '好好日子早午餐');
  // The default starter is not filtered, so it reads the whole menu.
  const all = await answerGuideQuestion('現在哪裡有東西吃', context({}, { cafeterias }));
  expect(brunch(all)?.lines).toEqual(['火腿蛋餅　$40', '鐵板麵套餐　$100']);
  // A search that matches nothing falls back to every shop, with the same rule.
  const fallback = await answerGuideQuestion('想吃甜點', context({}, { cafeterias }));
  expect(texts(fallback)).toContain('沒找到「甜點」');
  expect(brunch(fallback)?.lines).toEqual(['火腿蛋餅　$40', '鐵板麵套餐　$100']);
  // The shop still links to its full menu.
  expect(brunch(all)?.link?.label).toBe('看菜單');
});

it('keeps a budget answer to real meals that fit, fullest first', async () => {
  const answer = await answerGuideQuestion('100 元以內吃什麼', context());
  expect(texts(answer)).toContain('「100 元以內」可以看這 1 家');
  expect(cards(answer)).toHaveLength(1);
  // The add-on and the 125 元 set are left out.
  expect(cards(answer)[0].lines).toEqual(['鐵板麵套餐　$100', '火腿蛋餅　$40', '奶茶　$25']);
});

it('does not claim a shop fits a budget when only its name matches', async () => {
  const answer = await answerGuideQuestion('預算 50 的咖啡', context());
  expect(texts(answer)).toContain('沒找到');
  expect(texts(answer)).not.toContain('可以看這');
  expect(cards(answer).every((card) => !card.lines?.length)).toBe(true);
});

it('does not present over-budget or sold-out menu items as fallback recommendations', async () => {
  const answer = await answerGuideQuestion('10 元以內吃什麼', context({}, {
    cafeterias: vi.fn(async () => ({
      cafeterias: shops,
      menus: [...menus, { name: '特價麵包', cafeteriaId: 'brunch', price: 10, soldOut: true }],
    })),
  }));
  expect(texts(answer)).toContain('沒找到');
  expect(cards(answer)).toHaveLength(4);
  expect(cards(answer).every((card) => !card.lines?.length)).toBe(true);
});

it('requires a verified in-budget item even for a named convenience store', async () => {
  const answer = await answerGuideQuestion('預算 50 的超商', context());
  expect(texts(answer)).toContain('沒找到');
  expect(cards(answer).every((card) => !card.lines?.length)).toBe(true);
});


it('excludes known-closed shops from a specific request about now', async () => {
  const cafeterias = vi.fn(async () => ({
    cafeterias: [
      { id: 'closed', name: '關門咖啡', openingHours: '10:00–18:00' },
      { id: 'open', name: '早班咖啡', openingHours: '06:00–12:00' },
      { id: 'unknown', name: '未知咖啡' },
    ],
    menus: ['closed', 'open', 'unknown'].map((cafeteriaId) => ({ cafeteriaId, name: '咖啡', price: 40 })),
  }));
  const answer = await answerGuideQuestion('現在有 50 元以內的咖啡嗎', context({}, { cafeterias }));
  expect(cards(answer).map((card) => card.id)).toEqual(['open', 'unknown']);
  expect(cards(answer)[1].tags).toContain('未公告營業時間');
  expect(texts(answer)).toContain('不能確認現在有開');
  const later = await answerGuideQuestion('50 元以內的咖啡', context({}, { cafeterias }));
  expect(cards(later).map((card) => card.id)).toContain('closed');
});

it('does not recommend a closed shop when it is the only match for now', async () => {
  const cafeterias = vi.fn(async () => ({
    cafeterias: [{ id: 'closed', name: '關門咖啡', openingHours: '10:00–18:00' }],
    menus: [{ cafeteriaId: 'closed', name: '咖啡', price: 40 }],
  }));
  const answer = await answerGuideQuestion('現在有咖啡嗎', context({}, { cafeterias }));
  expect(cards(answer)).toEqual([]);
  expect(texts(answer)).toContain('不在公告營業時間內');
  expect(links(answer).map((item) => item.label)).toEqual(['看全部餐廳']);
});

it('does not show unrelated menu samples as a fallback for a specific request about now', async () => {
  const answer = await answerGuideQuestion('現在想吃甜點', context());
  expect(texts(answer)).toContain('沒找到');
  expect(cards(answer).every((card) => !card.lines?.length)).toBe(true);
});

it('matches shops by what they sell and says so when nothing matches', async () => {
  expect(cards(await answerGuideQuestion('哪裡有咖啡', context())).map((card) => card.title)).toEqual(['路易莎咖啡']);
  expect(cards(await answerGuideQuestion('附近有超商嗎', context())).map((card) => card.title)).toEqual(['全家便利商店']);
  const none = await answerGuideQuestion('想吃甜點', context());
  expect(texts(none)).toContain('沒找到「甜點」，先列出全部 4 家');
  expect(cards(none)).toHaveLength(4);
  // "吃飯" is a meal, not a request for rice dishes.
  expect(texts(await answerGuideQuestion('想吃飯', context()))).toContain('靜宜大學校內有 4 家餐飲');
});

it('answers a meal by the hours shops publish, not by a word on the menu', async () => {
  const breakfast = await answerGuideQuestion('早餐吃什麼', context());
  // One shop publishes hours that cover breakfast; the brunch shop says so in its name.
  expect(texts(breakfast)).toContain('早餐可以先看這 2 家；其餘 2 家沒有公告營業時間，去之前先確認');
  expect(cards(breakfast).map((card) => card.title)).toEqual([
    '早安山丘', '好好日子早午餐', '路易莎咖啡', '全家便利商店',
  ]);
  expect(cards(breakfast)[0].tags).toEqual(['營業時段內']);
  expect(cards(breakfast)[1].tags).toEqual(['未公告營業時間']);

  // A shop that closes at 13:30 is not a dinner suggestion, even while it is open now.
  const dinner = await answerGuideQuestion('晚餐推薦', context());
  expect(texts(dinner)).toContain('沒有店家公告的營業時間涵蓋晚餐時段（早安山丘 06:00–13:30）。這 3 家沒有公告營業時間');
  expect(cards(dinner).map((card) => card.title)).toEqual(['好好日子早午餐', '路易莎咖啡', '全家便利商店']);
  // The lead has said it once; the cards do not repeat it.
  expect(cards(dinner).flatMap((card) => card.tags ?? [])).toEqual([]);

  const onlyMorning = await answerGuideQuestion('宵夜吃什麼', context({}, {
    cafeterias: vi.fn(async () => ({ cafeterias: [shops[1]], menus: [] })),
  }));
  expect(texts(onlyMorning)).toBe('校內店家公告的營業時間都不含宵夜時段。');
  expect(cards(onlyMorning)).toEqual([]);
  expect(links(onlyMorning).map((item) => item.label)).toEqual(['看全部餐廳']);

  // Hours that run past midnight still cover a late-night meal.
  const overnight = await answerGuideQuestion('宵夜吃什麼', context({}, {
    cafeterias: vi.fn(async () => ({
      cafeterias: [shops[1], { id: 'night', name: '深夜食堂', openingHours: '20:00–02:00' }],
      menus: [],
    })),
  }));
  expect(texts(overnight)).toContain('宵夜可以看這 1 家：');
  expect(cards(overnight).map((card) => card.title)).toEqual(['深夜食堂']);
});

it('keeps a meal together with a budget', async () => {
  const answer = await answerGuideQuestion('早餐 50 元以內', context());
  expect(texts(answer)).toContain('「早餐、50 元以內」可以看這 1 家');
  expect(cards(answer).map((card) => card.title)).toEqual(['好好日子早午餐']);
  expect(cards(answer)[0].lines).toEqual(['火腿蛋餅　$40', '奶茶　$25']);
  // Nothing fits at dinner either, and the morning-only shop stays out of the fallback.
  const dinner = await answerGuideQuestion('晚餐 5 元以內', context());
  expect(texts(dinner)).toContain('沒找到「晚餐、5 元以內」，先列出 3 家');
  expect(cards(dinner).map((card) => card.title)).not.toContain('早安山丘');
});

it('lists drinks and the dish asked for, not the set meals that include them', async () => {
  const cafeterias = vi.fn(async () => ({
    cafeterias: shops,
    menus: [
      { name: '起司牛肉堡套餐', cafeteriaId: 'brunch', price: 125, category: '超值套餐', description: '起司牛肉堡.薯條.紅茶' },
      { name: '茶葉蛋', cafeteriaId: 'brunch', price: 15, category: '輕食' },
      { name: '薯條', cafeteriaId: 'brunch', price: 40, category: '輕食' },
      { name: '紅茶', cafeteriaId: 'brunch', price: 20, category: '飲料' },
      { name: '無糖豆漿', cafeteriaId: 'brunch', price: 25, category: '飲料' },
    ],
  }));
  const brunch = (answer: GuideAnswer) => cards(answer).find((card) => card.title === '好好日子早午餐');
  const drinks = await answerGuideQuestion('有什麼飲料', context({}, { cafeterias }));
  expect(cards(drinks).map((card) => card.title)).toEqual(['好好日子早午餐', '路易莎咖啡']);
  expect(brunch(drinks)?.lines).toEqual(['紅茶　$20', '無糖豆漿　$25']);
  // The dish itself comes before the set it is a side of.
  const fries = await answerGuideQuestion('想吃薯條', context({}, { cafeterias }));
  expect(brunch(fries)?.lines).toEqual(['薯條　$40', '起司牛肉堡套餐　$125']);
});

it('offers dishes that call themselves vegetarian and says the menu does not certify them', async () => {
  const answer = await answerGuideQuestion('有素食嗎', context({}, {
    cafeterias: vi.fn(async () => ({
      cafeterias: shops,
      menus: [
        { name: '鮮蔬沙拉', cafeteriaId: 'brunch', price: 50, category: '沙拉' },
        { name: '雞胸沙拉', cafeteriaId: 'brunch', price: 80, category: '沙拉' },
        { name: '蔬菜雞肉捲', cafeteriaId: 'brunch', price: 60, category: '輕食' },
      ],
    })),
  }));
  expect(texts(answer)).toContain('「素食」可以看這 1 家（菜單沒有標示全素或蛋奶素，點餐前先問店家）');
  expect(cards(answer)).toHaveLength(1);
  expect(cards(answer)[0].lines).toEqual(['鮮蔬沙拉　$50']);
  // No dish says so: every shop is listed instead of a guess.
  const none = await answerGuideQuestion('有素食嗎', context());
  expect(texts(none)).toContain('沒找到「素食」，先列出全部 4 家');
});

it('does not send a question about exam or term dates to the personal calendar', async () => {
  const answer = await answerGuideQuestion('什麼時候期中考', context());
  expect(texts(answer)).toContain('我這裡還沒有靜宜大學的校曆');
  expect(links(answer)).toEqual([
    { label: '學校官網', href: 'http://www.pu.edu.tw', external: true },
    { label: '校園公告', href: '/announcements?schoolId=pu&campus=pu' },
  ]);
  // Naming the calendar in the same question does not bring the personal one back.
  const term = await answerGuideQuestion('行事曆上什麼時候開學', context());
  expect(texts(term)).toContain('我這裡還沒有靜宜大學的校曆');
  expect(links(term).map((item) => item.label)).toEqual(['學校官網', '校園公告']);
  // Announcements themselves keep both pages.
  const notices = await answerGuideQuestion('學校有什麼公告', context());
  expect(links(notices).map((item) => item.label)).toEqual(['校園公告', '行事曆']);
});

it('says it has no first or last bus times instead of answering with the next arrival', async () => {
  const transit = vi.fn(async () => ({ status: 'unavailable' as const, reason: 'not-configured' as const }));
  const answer = await answerGuideQuestion('末班車幾點', context({}, { transit }));
  expect(texts(answer)).toContain('各路線的首末班車時間我這裡沒有，要看業者公告的時刻表。靜宜大學各站牌有這些公車：');
  expect(transit).not.toHaveBeenCalled();
  expect(cards(answer).length).toBeGreaterThan(0);
  expect(links(answer)).toEqual([{ label: '打開公車頁', href: '/bus?schoolId=pu&campus=pu' }]);
});

it('takes thanks as the end of an exchange, not as a question it cannot answer', async () => {
  const ctx = context();
  const answer = await answerGuideQuestion('好，謝謝！', ctx);
  expect(texts(answer)).toBe('不客氣，還想知道什麼可以直接問我。');
  expect(ctx.loaders.courses).not.toHaveBeenCalled();
  // No campus is needed to be thanked.
  const visitor = await answerGuideQuestion('thanks', context({ schoolId: null, schoolName: '' }));
  expect(kinds(visitor)).toEqual(['text']);
  // A question that happens to contain the word is still a question.
  expect(texts(await answerGuideQuestion('謝謝，那圖書館怎麼走', context()))).toContain('蓋夏圖書館');
});

it('understands the same questions asked in English', async () => {
  expect(texts(await answerGuideQuestion('where can I eat', context()))).toContain('靜宜大學校內有 4 家餐飲');
  expect(texts(await answerGuideQuestion('where can I get lunch', context()))).toContain('午餐可以先看這 1 家');
  expect(texts(await answerGuideQuestion('library hours', context()))).toContain('沒有蓋夏圖書館的開館時間資料');
});

it('says plainly when shop data cannot be read instead of showing an empty list', async () => {
  const answer = await answerGuideQuestion('哪裡有東西吃', context({}, {
    cafeterias: vi.fn(async () => { throw new Error('offline'); }),
  }));
  expect(texts(answer)).toContain('餐廳資料現在讀不到');
  expect(links(answer)[0]).toEqual({ label: '看全部餐廳', href: '/cafeteria?schoolId=pu&campus=pu' });
});

it('keeps a room number in the map search and points a building by itself at its place', async () => {
  const room = await answerGuideQuestion('主顧樓405在哪', context());
  expect(cards(room).map((card) => card.title)).toEqual(['主顧樓']);
  // The map's classroom lookup takes the person's wording further than the building.
  expect(cards(room)[0].link).toEqual({
    label: '在地圖上看',
    href: `/map?schoolId=pu&query=${encodeURIComponent('主顧樓405')}&campus=pu`,
  });
  const building = await answerGuideQuestion('主顧樓在哪', context());
  expect(cards(building).map((card) => card.title)).toEqual(['主顧樓']);
  expect(cards(building)[0].link?.href).toBe(
    `/map?focus=${encodeURIComponent(cards(building)[0].id)}&schoolId=pu&campus=pu`,
  );
  // A number that is not a room in one known building changes nothing.
  const library = await answerGuideQuestion('圖書館 3 樓怎麼走', context());
  expect(cards(library)[0].link?.href).toBe('/map?focus=pu-library&schoolId=pu&campus=pu');
});

it('answers where the library is and links to its official entrances', async () => {
  const answer = await answerGuideQuestion('圖書館怎麼走', context());
  expect(cards(answer)[0]).toMatchObject({ id: 'pu-library', title: '蓋夏圖書館' });
  expect(cards(answer)[0].link?.href).toBe('/map?focus=pu-library&schoolId=pu&campus=pu');
  expect(links(answer).map((item) => item.label)).toEqual([
    '今天的開館時間', '查館藏', '空間與座位', '我的借閱', '圖書館頁面',
  ]);
  const book = await answerGuideQuestion('圖書館有沒有「原子習慣」', context());
  expect(links(book)[0].label).toBe('在館藏查「原子習慣」');
  expect(links(book)[0].href).toContain('searchInput=');
});

it('plans a bus trip to a named destination and falls back to the stop list', async () => {
  const transit = vi.fn(async () => ({
    status: 'ready' as const,
    kind: 'direct' as const,
    destination: { query: '沙鹿車站', label: '沙鹿車站', kind: 'landmark' as const, lat: 24.2, lon: 120.5 },
    origin: { lat: 24.2, lon: 120.5 },
    trips: [{ route: '162', boardStopName: '靜宜大學(英才路)', alightStopName: '沙鹿車站', walkMeters: 289, walkMinutes: 4, arrival: null }],
    transfers: [],
    googleMapsUrl: 'https://www.google.com/maps/dir/?api=1',
    fetchedAt: '2026-12-07T01:00:00Z',
  }));
  const trip = await answerGuideQuestion('怎麼去沙鹿車站', context({}, { transit }));
  expect(transit).toHaveBeenCalledWith({ action: 'direct', schoolId: 'pu', destination: '沙鹿車站' }, expect.anything());
  expect(cards(trip)[0]).toMatchObject({
    title: '162 路',
    meta: '靜宜大學(英才路) 上車 → 沙鹿車站 下車',
    lines: ['走到站牌約 4 分鐘'],
  });
  expect(links(trip)[0]).toMatchObject({ external: true, href: 'https://www.google.com/maps/dir/?api=1' });

  const stops = await answerGuideQuestion('下一班公車', context());
  expect(texts(stops)).toContain('現在拿不到即時到站時間');
  expect(cards(stops).length).toBeGreaterThan(2);
});

it('shows the classes saved on this device and how to add a timetable when there are none', async () => {
  const schedule = vi.fn(() => ({
    status: 'ready' as const,
    classes: [
      { title: '微積分', startTime: '08:10', endTime: '10:00', location: '主顧 301', teacher: '王老師', status: 'ended' as const },
      { title: '資料庫', startTime: '13:10', endTime: '15:00', location: '任垣 205', status: 'upcoming' as const },
    ],
  }));
  const today = await answerGuideQuestion('今天有什麼課', context({}, { schedule }));
  expect(schedule).toHaveBeenCalledWith(0);
  expect(texts(today)).toContain('今天有 2 堂課');
  expect(cards(today)[0]).toMatchObject({ title: '微積分', meta: '08:10–10:00 · 主顧 301', lines: ['王老師'] });

  const next = await answerGuideQuestion('下一堂課在哪', context({}, { schedule }));
  expect(cards(next).map((card) => card.title)).toEqual(['資料庫']);

  await answerGuideQuestion('明天有什麼課', context({}, { schedule }));
  expect(schedule).toHaveBeenLastCalledWith(1);

  const empty = await answerGuideQuestion('今天有什麼課', context());
  expect(links(empty)[0]).toEqual({ label: '匯入我的課表', href: '/import?kind=timetable&schoolId=pu&campus=pu' });
});

it('never reads account data: private topics return a sign-in step', async () => {
  const ctx = context();
  const answer = await answerGuideQuestion('我的成績', ctx);
  expect(kinds(answer)).toEqual(['signin']);
  expect(ctx.loaders.cafeterias).not.toHaveBeenCalled();
  expect(ctx.loaders.transit).not.toHaveBeenCalled();
});

it('asks for the campus before answering a campus question, without loading anything', async () => {
  const ctx = context({ schoolId: null, schoolName: '', search: 'campus=all' });
  const answer = await answerGuideQuestion('圖書館怎麼走', ctx);
  expect(answer.needsSchool).toBe(true);
  expect(kinds(answer)).toEqual(['text', 'choose-school']);
  expect(ctx.loaders.courses).not.toHaveBeenCalled();
  expect(ctx.loaders.cafeterias).not.toHaveBeenCalled();
  // A greeting needs no campus.
  expect((await answerGuideQuestion('你好', ctx)).needsSchool).toBeUndefined();
});

it('answers several things asked at once, in the order they were asked', async () => {
  const answer = await answerGuideQuestion('明天沒課，想讀書再吃飯', context());
  const titles = cards(answer).map((card) => card.title);
  expect(titles[0]).toBe('蓋夏圖書館');
  expect(titles).toContain('早安山丘');
});

const paths = (answer: GuideAnswer) =>
  links(answer).filter((item) => !item.external).map((item) => item.href.split('?')[0]);

it('answers a second request made in the same sentence instead of dropping it', async () => {
  // Borrowing is answered by the library; the classroom question still gets the map.
  const borrow = await answerGuideQuestion('我要借書。教室在哪裡？', context());
  expect(texts(borrow)).toContain('圖書館');
  expect(paths(borrow)).toEqual(expect.arrayContaining(['/library', '/map']));
  // A service the answers above did not link is offered once, by its own name.
  const repair = await answerGuideQuestion('圖書館開到幾點？宿舍要報修', context());
  expect(texts(repair)).toContain('這些頁面也幫得上忙');
  expect(links(repair).at(-1)).toEqual({ label: '宿舍', href: '/dormitory?schoolId=pu&campus=pu' });
  const bus = await answerGuideQuestion('圖書館怎麼走？公車何時到？', context());
  expect(paths(bus).filter((path) => path === '/bus')).toHaveLength(1);
  expect(paths(bus).filter((path) => path === '/library')).toHaveLength(1);
  expect(texts(bus)).not.toContain('這些頁面也幫得上忙');
});

it('offers a map for the way to the library on a campus without building data', async () => {
  const ntu = { schoolId: 'ntu', schoolName: '臺灣大學', search: 'schoolId=ntu&campus=ntu' };
  const way = await answerGuideQuestion('圖書館怎麼走？', context(ntu));
  expect(cards(way)).toHaveLength(0);
  expect(texts(way)).toContain('位置可以從地圖找');
  expect(links(way)[0]).toEqual({ label: '打開校園地圖', href: '/map?schoolId=ntu&campus=ntu' });
  expect(paths(way)).toContain('/library');
  // Opening hours are not directions, and directions to somewhere else are not the library's.
  expect(paths(await answerGuideQuestion('圖書館開到幾點', context(ntu)))).not.toContain('/map');
  const classroom = await answerGuideQuestion('教室怎麼走？我要續借', context(ntu));
  expect(texts(classroom)).not.toContain('位置可以從地圖找');
  expect(paths(classroom).filter((path) => path === '/map')).toHaveLength(1);
});

it('offers the public classroom directory from a mixed homework question without sending visitors to account-only pages', async () => {
  const answer = await answerGuideQuestion('圖書館在哪？我要交作業', context());
  expect(kinds(answer)).toContain('signin');
  expect(paths(answer)).toContain('/classroom');
  expect(paths(answer)).toContain('/library');
  expect(paths(answer)).not.toContain('/grades');
  expect(paths(answer)).not.toContain('/classroom/account');
});

it('drops a library request the visitor took back in the same sentence', async () => {
  for (const question of [
    '教室在哪裡，借書以及算了',
    '教室在哪裡？我不要借書了',
    'Where are the classrooms, borrow a book and never mind',
  ]) {
    const answer = await answerGuideQuestion(question, context());
    expect(paths(answer), question).toContain('/map');
    expect(paths(answer), question).not.toContain('/library');
    expect(links(answer).some((item) => item.external), question).toBe(false);
    expect(texts(answer), question).not.toContain('館藏');
  }
  const ntu = { schoolId: 'ntu', schoolName: '臺灣大學', search: 'schoolId=ntu&campus=ntu' };
  const english = await answerGuideQuestion(
    'Where are the classrooms, borrow a book and never mind',
    context(ntu),
  );
  expect(paths(english)).toContain('/map');
  expect(paths(english)).not.toContain('/library');
  // Declining one action does not cancel another that is still wanted.
  const kept = await answerGuideQuestion('我不想借書，想還書', context());
  expect(paths(kept)).toContain('/library');
  // "特別" is not "別借書": asking where to borrow is still a library question.
  const where = await answerGuideQuestion('借書的地方在哪，有什麼特別規定', context());
  expect(cards(where)[0]).toMatchObject({ id: 'pu-library' });
});

it('admits what it cannot answer and offers the service directory and the school site instead of guessing', async () => {
  const answer = await answerGuideQuestion('幫我寫一首詩', context());
  expect(texts(answer)).toContain('這題我還答不了');
  // Service search matches service names; sending it the whole sentence would find nothing.
  const [directory, website] = links(answer);
  expect(new URL(directory.href, 'https://campus.example').pathname).toBe('/search');
  expect(new URL(directory.href, 'https://campus.example').searchParams.has('q')).toBe(false);
  expect(directory.external).toBeUndefined();
  expect(website).toEqual({ label: '學校官網', href: 'http://www.pu.edu.tw', external: true });
  expect(texts(answer)).toContain('學校官網');
  expect(answer.followups.length).toBeGreaterThan(0);
});

it('does not promise a school site it cannot link to', async () => {
  const unknown = { schoolId: 'no-such-school', schoolName: '測試大學', search: 'schoolId=no-such-school' };
  const answer = await answerGuideQuestion('幫我寫一首詩', context(unknown));
  expect(texts(answer)).toContain('這題我還答不了');
  expect(texts(answer)).not.toContain('官網');
  expect(links(answer).map((item) => item.label)).toEqual(['看所有服務']);
});

it('only suggests follow-ups the campus can answer', async () => {
  const pu = await answerGuideQuestion('圖書館怎麼走？公車何時到？', context());
  expect(pu.followups).toEqual(['圖書館開到幾點', '哪裡可以影印', '怎麼去沙鹿車站', '怎麼去台中車站']);
  // Another campus has neither Providence's stations nor its building data.
  const ntu = { schoolId: 'ntu', schoolName: '臺灣大學', search: 'schoolId=ntu&campus=ntu' };
  const other = await answerGuideQuestion('圖書館怎麼走？公車何時到？', context(ntu));
  expect(other.followups).toEqual(['圖書館開到幾點', '現在哪裡有東西吃']);
});

it('does not suggest the question that was just asked', async () => {
  const answer = await answerGuideQuestion('100 元以內吃什麼', context());
  expect(answer.followups).not.toContain('100 元以內吃什麼');
  expect(answer.followups).toContain('哪裡有咖啡');
});

it('says plainly when it has no library hours, and does not re-suggest the same question', async () => {
  const answer = await answerGuideQuestion('圖書館幾點關門？', context());
  expect(texts(answer)).toContain('沒有');
  expect(texts(answer)).toContain('開館時間資料');
  expect(texts(answer)).not.toContain('為準');
  expect(answer.followups).not.toContain('圖書館開到幾點');
});

it('gives a signed-out private question one next step, not sign-in plus choose-school', async () => {
  const answer = await answerGuideQuestion('我的作業有哪些，圖書館在哪', context({ schoolId: null }));
  expect(kinds(answer)).toEqual(['signin']);
  expect(answer.needsSchool).toBe(false);
});

it('answers English help and waits for a campus before looking up an English starter', async () => {
  const guest = context({ schoolId: null, language: 'en-US' });
  const help = await answerGuideQuestion('What can you do?', guest);
  expect(texts(help)).toContain('Ask me about campus dining');
  const prompt = await answerGuideQuestion('How do I get to the library?', guest);
  expect(texts(prompt)).toContain('Choose your campus');
  expect(prompt.needsSchool).toBe(true);
  expect(guest.loaders.courses).not.toHaveBeenCalled();
});

it('looks up the same campus places from translated follow-up buttons', async () => {
  const english = await answerGuideQuestion('Where can I make photocopies?', context({ language: 'en-US' }));
  const chinese = await answerGuideQuestion('哪裡可以影印', context());
  expect(cards(english).length).toBeGreaterThan(0);
  expect(cards(english).map((place) => place.id)).toEqual(cards(chinese).map((place) => place.id));
});

it('answers a question that only names a campus shop with its place and hours', async () => {
  const ctx = context();
  const family = await answerGuideQuestion('全家有開嗎', ctx);
  expect(texts(family)).toBe('全家便利商店在至善樓 1F，沒有公告營業時間，去之前先確認。');
  expect(cards(family).map((card) => card.title)).toEqual(['全家便利商店']);
  expect(cards(family)[0].link).toEqual({ label: '看店家資訊', href: '/cafeteria/family?schoolId=pu&campus=pu' });
  // The question and the answer share one read of the catalogue.
  expect(ctx.loaders.cafeterias).toHaveBeenCalledTimes(1);

  const hill = await answerGuideQuestion('早安山丘幾點開', context());
  expect(texts(hill)).toBe('早安山丘在宜園 B1，公告營業時間 06:00–13:30，現在在營業時段內。');
  expect(cards(hill)[0].tags).toEqual(['營業時段內']);

  // A question another topic answers does not read the shop list to look for names.
  const device = context();
  await answerGuideQuestion('今天有什麼課', device);
  await answerGuideQuestion('教室在哪裡？', device);
  await answerGuideQuestion('Borrow a book; where are the classrooms?', device);
  expect(device.loaders.cafeterias).not.toHaveBeenCalled();
});

it('does not read a shop name as a request for what the name says', async () => {
  // "咖啡" and "早午餐" are part of the names, not an order for coffee or brunch.
  const louisa = await answerGuideQuestion('路易莎咖啡幾點開', context());
  expect(cards(louisa).map((card) => card.title)).toEqual(['路易莎咖啡']);
  const brunch = await answerGuideQuestion('好好日子早午餐有開嗎', context());
  expect(cards(brunch).map((card) => card.title)).toEqual(['好好日子早午餐']);
  expect(texts(brunch)).not.toContain('早午餐時段');
  // Names are read without spaces and in any letter case.
  const yami = await answerGuideQuestion('yami 有開嗎', context({}, {
    cafeterias: vi.fn(async () => ({ cafeterias: [{ id: 'yami', name: 'YAMI快餐', location: '至善樓 1F' }], menus: [] })),
  }));
  expect(cards(yami).map((card) => card.title)).toEqual(['YAMI快餐']);
});

it('answers a named shop for another day or meal without claiming it is open now', async () => {
  const tomorrow = await answerGuideQuestion('早安山丘明天有開嗎', context());
  expect(texts(tomorrow)).toBe('早安山丘在宜園 B1，公告營業時間 06:00–13:30。');
  expect(cards(tomorrow)[0].tags).toEqual([]);
  const dinner = await answerGuideQuestion('早安山丘晚餐有開嗎', context());
  expect(texts(dinner)).toContain('不含晚餐時段');
  const breakfast = await answerGuideQuestion('早安山丘早餐有開嗎', context());
  expect(texts(breakfast)).toBe('早安山丘在宜園 B1，公告營業時間 06:00–13:30，早餐時段有開。');
  // Hours carry no weekdays: for another day the answer only says what the published hours cover.
  const sunday = await answerGuideQuestion('早安山丘週日早餐有開嗎', context());
  expect(texts(sunday)).toBe('早安山丘在宜園 B1，公告營業時間 06:00–13:30，涵蓋早餐時段。');
  expect(cards(sunday)[0].tags).toEqual([]);
});

it('answers where a shop is from the shop list instead of a map that has no shops', async () => {
  const answer = await answerGuideQuestion('全家在哪', context());
  expect(texts(answer)).toContain('全家便利商店在至善樓 1F');
  expect(texts(answer)).not.toContain('地圖資料裡沒有');
});

it('falls back as before when the shop list cannot be read', async () => {
  const answer = await answerGuideQuestion('全家有開嗎', context({}, {
    cafeterias: vi.fn(async () => { throw new Error('offline'); }),
  }));
  expect(texts(answer)).toContain('這題我還答不了');
});

it('names the cheapest priced item and says which shops publish no menu', async () => {
  expect(detectGuideTopics('最便宜的是什麼', 'pu')).toEqual(['dining']);
  expect(detectGuideTopics('哪個最便宜？', 'pu')).toEqual(['dining']);
  // Cheapness alone is not about food.
  expect(detectGuideTopics('最便宜怎麼去台中', 'pu')).toEqual(['bus']);

  const answer = await answerGuideQuestion('最便宜的是什麼', context());
  // "加蛋" is an add-on, not something to order by itself.
  expect(texts(answer)).toBe('校內菜單上最便宜的是好好日子早午餐的奶茶，$25。另外 3 家沒有公開菜單，沒有算進來。');
  expect(cards(answer).map((card) => card.title)).toEqual(['好好日子早午餐']);
  expect(cards(answer)[0].lines?.slice(0, 3)).toEqual(['奶茶　$25', '火腿蛋餅　$40', '鐵板麵套餐　$100']);

  const food = await answerGuideQuestion('最便宜的吃的是什麼', context());
  expect(texts(food)).toContain('好好日子早午餐的火腿蛋餅，$40');

  const shop = await answerGuideQuestion('好好日子最便宜的是什麼', context());
  expect(texts(shop)).toContain('最便宜的是奶茶，$25');

  const unpriced = await answerGuideQuestion('最便宜的是什麼', context({}, {
    cafeterias: vi.fn(async () => ({ cafeterias: shops, menus: [{ name: '鐵板麵套餐', cafeteriaId: 'brunch' }] })),
  }));
  expect(texts(unpriced)).toContain('菜單都沒有標價格');
});

it('sends a lost student card to the school instead of asking to sign in', async () => {
  expect(detectGuideTopics('學生證不見了怎麼辦', 'pu')).toEqual(['school']);
  expect(detectGuideTopics('補辦學生證要去哪', 'pu')).toEqual(['school']);
  // The digital card itself is still behind sign-in.
  expect(detectGuideTopics('我的學生證', 'pu')).toEqual(['private']);

  const answer = await answerGuideQuestion('學生證不見了怎麼辦', context());
  expect(kinds(answer)).not.toContain('signin');
  expect(texts(answer)).toContain('申請補發');
  expect(links(answer).map((item) => item.label)).toEqual(
    expect.arrayContaining(['學校官網', expect.stringMatching(/^撥打 /)]),
  );
});

it('treats course selection as a school date', async () => {
  expect(detectGuideTopics('選課什麼時候', 'pu')).toEqual(['announcements']);
  const answer = await answerGuideQuestion('選課什麼時候', context());
  expect(texts(answer)).toContain('選課、考試週');
  expect(links(answer).map((item) => item.label)).toContain('學校官網');
});
