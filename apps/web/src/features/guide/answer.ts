import { cafeteriaHref } from '@campus/shared/src/cafeteriaCatalog';
import {
  buildOfficialLibraryCatalogUrl,
  getOfficialLibrary,
} from '@campus/shared/src/officialLibraries';
import {
  buildPublicSchoolMapsSearchUrl,
  formatPublicSchoolAddress,
  getPublicSchoolInfo,
  getPublicSchoolTelHref,
  getSafePublicSchoolWebsiteUrl,
} from '@campus/shared/src/publicSchoolInfo';
import { buildCampusClassroomMapHref } from '@campus/shared/src/campusClassroomLookup';
import { getOfficialCampusMapUrl } from '@campus/shared/src/campusMapLookup';
import type { PublicCourseAssistantAnswer } from '@campus/shared/src/publicCourseAssistant';
import { campusServiceHref } from '@/lib/campusNavigationLinks';
import { isWebOnlineOrderingEnabled } from '@/lib/onlineOrdering';
import { resolvePublicCampusQuestion } from '@/lib/publicCampusAnswer';
import { getQuickCampusActions } from '@/lib/quickCampusActions';
import {
  campusEtaView,
  campusHeadingText,
  hasCampusNext,
  pickCampusNext,
  type TransitQuery,
  type TransitResult,
} from '@/lib/transit';
import { campusBusStops, campusPlaceCategories, findCampusPlaces } from './places';
import { GUIDE_STARTERS, guideLookupQuestion } from './starters';
import { LOST_CARD, asksWhere, detectGuideTopics, isThanks, topicNeedsSchool } from './topics';
import type {
  GuideAnswer,
  GuideBlock,
  GuideCard,
  GuideLink,
  GuideSchedule,
  GuideTopic,
} from './types';

export type GuideShop = {
  id: string;
  name: string;
  location?: string;
  openingHours?: string;
  intro?: string;
  merchantMode?: string;
  sourceLabel?: string;
  reviewStatus?: string;
};
export type GuideMenuItem = {
  name: string;
  cafeteriaId?: string;
  price?: number;
  category?: string;
  description?: string;
  available?: boolean;
  soldOut?: boolean;
};

export type GuideLoaders = {
  cafeterias(schoolId: string): Promise<{ cafeterias: GuideShop[]; menus: GuideMenuItem[] }>;
  transit(query: TransitQuery, signal: AbortSignal): Promise<TransitResult>;
  /** Device-local timetable; 0 is today, 1 is tomorrow. */
  /** May wait for the device's saved timetable to finish loading. */
  schedule(dayOffset: number): GuideSchedule | Promise<GuideSchedule>;
  courses(
    question: string,
    schoolId: string,
    signal: AbortSignal,
  ): Promise<PublicCourseAssistantAnswer | null>;
};

export type GuideContext = {
  language?: string;
  schoolId: string | null;
  schoolName: string;
  /** Campus query string appended to in-app links, without the leading "?". */
  search: string;
  now: Date;
  signal: AbortSignal;
  loaders: GuideLoaders;
};

export { GUIDE_STARTERS } from './starters';

const text = (value: string): GuideBlock => ({ kind: 'text', text: value });
const link = (ctx: GuideContext, label: string, path: string): GuideLink => ({
  label,
  href: campusServiceHref(path, ctx.search),
});
const external = (label: string, href: string): GuideLink => ({ label, href, external: true });

/* ---------------------------------- 餐飲 ---------------------------------- */

const FOOD_TERMS = [
  '咖啡', '拿鐵', '便當', '套餐', '漢堡', '三明治', '吐司', '蛋餅', '鬆餅', '甜點', '薯條', '沙拉',
  '鍋貼', '豆漿', '麵包', '飯', '麵', '雞', '牛', '豬', '魚', '茶', '奶',
] as const;
const DRINK = /飲料|飲品|喝的|喝什麼|想喝|手搖/;
/** A drink by its own name or menu section; a set meal that comes with tea is not one. */
const DRINK_ITEM = /茶(?!葉蛋)|咖啡|拿鐵|豆漿|牛奶|鮮奶|奶昔|可可|果汁|汁$|冰沙|可樂|汽水|飲/;
const VEGETARIAN = /素食|蔬食|吃素|全素|蛋奶素|奶素|vegan|vegetarian/i;
const MEAT = /雞|牛|豬|羊|鴨|鵝|魚|肉|蝦|蟹|培根|火腿|鮪|里肌|熱狗|香腸|海鮮|貢丸|排骨/;
/**
 * A meal named in the question, and the time of day a shop has to be open to
 * serve it. A shop that names the meal ("…早午餐") counts when it publishes no hours.
 */
const MEALS: ReadonlyArray<{ name: string; asks: RegExp; at: number; shop?: RegExp }> = [
  { name: '早午餐', asks: /早午餐|\bbrunch\b/i, at: 10 * 60 + 30, shop: /早午餐|brunch/i },
  { name: '早餐', asks: /早餐|早點|早飯|早上|\bbreakfast\b/i, at: 8 * 60, shop: /早餐|早午餐|早點/ },
  { name: '下午茶', asks: /下午茶/, at: 15 * 60, shop: /下午茶/ },
  { name: '午餐', asks: /午餐|午飯|中餐|中午|\blunch\b/i, at: 12 * 60 },
  { name: '晚餐', asks: /晚餐|晚飯|晚上|傍晚|\b(?:dinner|supper)\b/i, at: 18 * 60 },
  { name: '宵夜', asks: /宵夜|消夜|半夜/, at: 22 * 60, shop: /宵夜|消夜/ },
];
const CONVENIENCE = /便利商店|超商|全家|7-?11|小七|萊爾富/i;
const CONVENIENCE_SHOP = /便利商店|全家|7-?ELEVEN|萊爾富|OK ?mart/i;
const CHEAP = /便宜|省錢|\bcheap(?:est)?\b/i;
/** "全家明天有開嗎": hours carry no weekdays, so whether a shop is open now says nothing about another day. */
const ANOTHER_DAY = /明天|後天|明早|明晚|週[一二三四五六日末]|星期|禮拜|假日|\btomorrow\b/i;
const HOURS = /(\d{1,2})[:：](\d{2})\s*[–—\-~～至到]\s*(\d{1,2})[:：](\d{2})/;

/** Words that say what kind of shop it is; what is left is what people call it ("路易莎", "全家"). */
const SHOP_KIND = /便利商店|超商|咖啡廳|咖啡館|咖啡|早午餐|早餐店|快餐|自助餐|餐廳|餐館|小吃|麵店|飲料店|商店/g;

function shopNames(shop: GuideShop): string[] {
  const full = shop.name.normalize('NFKC').replace(/\s+/g, '');
  const short = full.replace(SHOP_KIND, '');
  return [full, short].filter((name, index, all) => name.length >= 2 && all.indexOf(name) === index);
}

/** A shop name as written in a question, with or without spaces and in any letter case. */
const spelled = (name: string, flags = 'i') =>
  new RegExp([...name].map((char) => char.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s*'), flags);

/** Campus shops the question names, by their full name or the name people use for them. */
export function findNamedShops<T extends GuideShop>(question: string, shops: readonly T[]): T[] {
  const asked = question.normalize('NFKC');
  return shops.filter((shop) => shopNames(shop).some((name) => spelled(name).test(asked)));
}

/** The question without the shop names in it, so "路易莎咖啡" asks for no coffee and "好好日子早午餐" for no brunch. */
function withoutShopNames(question: string, shops: readonly GuideShop[]): string {
  return shops
    .flatMap(shopNames)
    .reduce((rest, name) => rest.replace(spelled(name, 'gi'), ' '), question);
}

function taipeiMinutes(now: Date): number {
  const taipei = new Date(now.getTime() + 8 * 3_600_000);
  return taipei.getUTCHours() * 60 + taipei.getUTCMinutes();
}

export function parseShopHours(shop: GuideShop): { label: string; from: number; to: number } | null {
  const match = HOURS.exec(`${shop.openingHours ?? ''} ${shop.intro ?? ''}`);
  if (!match) return null;
  const [h1, m1, h2, m2] = match.slice(1).map(Number);
  if (h1 >= 24 || h2 > 24 || m1 > 59 || m2 > 59 || (h2 === 24 && m2 !== 0)) return null;
  const from = h1 * 60 + m1;
  const to = h2 * 60 + m2;
  if (from === to) return null; // Equal endpoints do not establish a 24-hour schedule.
  const pad = (value: number) => String(value).padStart(2, '0');
  return { label: `${pad(h1)}:${pad(m1)}–${pad(h2)}:${pad(m2)}`, from, to };
}

function isWithinShopHours(hours: NonNullable<ReturnType<typeof parseShopHours>>, minutes: number): boolean {
  return hours.from < hours.to
    ? minutes >= hours.from && minutes < hours.to
    : minutes >= hours.from || minutes < hours.to;
}

export function parseBudget(question: string): number | null {
  // Consume the complete amount, including small, decimal and grouped amounts.
  const match = /(?<![\d.,+\-])(\d+(?:,\d{3})*(?:\.\d+)?)\s*(?:元|塊)|預算\s*(\d+(?:,\d{3})*(?:\.\d+)?)(?![\d.,])/.exec(question.normalize('NFKC'));
  const amount = match?.[1] ?? match?.[2];
  if (amount === undefined) return null;
  const value = Number(amount.replace(/,/g, ''));
  return Number.isFinite(value) && value >= 0 ? value : null;
}

async function answerDining(question: string, ctx: GuideContext, schoolId: string): Promise<GuideBlock[]> {
  const more = link(ctx, '看全部餐廳', '/cafeteria');
  let catalog: Awaited<ReturnType<GuideLoaders['cafeterias']>>;
  try {
    catalog = await ctx.loaders.cafeterias(schoolId);
  } catch {
    return [text('餐廳資料現在讀不到，稍後再問我一次，或直接到餐廳頁看看。'), { kind: 'links', links: [more] }];
  }
  if (!catalog.cafeterias.length)
    return [text(`${ctx.schoolName}還沒有校內餐廳資料。`), { kind: 'links', links: [more] }];

  const asked = question.normalize('NFKC');
  // "路易莎幾點開" is about that shop alone; its name says nothing about what to eat.
  const named = findNamedShops(asked, catalog.cafeterias);
  const normalized = named.length ? withoutShopNames(asked, named) : asked;
  const budget = parseBudget(normalized);
  const meal = MEALS.find((item) => item.asks.test(normalized));
  const wantsVegetarian = VEGETARIAN.test(normalized);
  // "吃飯" means having a meal, not asking for rice dishes; "下午茶" and "蛋奶素" name no tea or milk.
  const wanted = normalized.replace(/吃飯|午飯|晚飯|早飯|飯後|喝茶聊天|下午茶|蛋奶素|奶素/g, '');
  const terms = FOOD_TERMS.filter((term) => wanted.includes(term));
  const wantsDrink = DRINK.test(normalized);
  const wantsConvenience = !named.length && CONVENIENCE.test(normalized);
  const wantsCheapest = CHEAP.test(normalized);
  const wantsNow = /現在|目前|這個時間|還有開|開著|\b(?:now|open)\b/i.test(normalized);
  const nowMinutes = taipeiMinutes(ctx.now);
  // Sold-out dishes are not food options; "加蛋", "加起司" are add-ons, not a meal.
  const isOffered = (item: GuideMenuItem) =>
    item.available !== false && !item.soldOut && !/^加/.test(item.name);
  const label = (item: GuideMenuItem) => `${item.name} ${item.category ?? ''}`;
  // Menus carry no vegetarian mark, so only a dish that says so and names no meat is offered.
  const looksVegetarian = (item: GuideMenuItem) =>
    /素|蔬/.test(label(item).replace(/酵素|元素|色素|味素|素材/g, '')) && !MEAT.test(item.name);
  const priced = (item: GuideMenuItem): item is GuideMenuItem & { price: number } =>
    typeof item.price === 'number' && Number.isFinite(item.price) && item.price >= 0;
  const itemMatches = (item: GuideMenuItem) => {
    if (!isOffered(item)) return false;
    if (budget !== null && !(priced(item) && item.price <= budget)) return false;
    // Only a listed price can be compared.
    if (wantsCheapest && !priced(item)) return false;
    // "最便宜的吃的" is not answered with a cup of tea.
    if (wantsCheapest && !wantsDrink && /吃|餐|飯|食/.test(normalized) && DRINK_ITEM.test(label(item))) return false;
    if (wantsDrink && !DRINK_ITEM.test(label(item))) return false;
    if (wantsVegetarian && !looksVegetarian(item)) return false;
    const haystack = `${label(item)} ${item.description ?? ''}`;
    return terms.every((term) => haystack.includes(term));
  };
  // "薯條" is the dish itself before it is the side of a set meal.
  const namesDish = (item: GuideMenuItem) =>
    terms.length > 0 && terms.every((term) => label(item).includes(term));
  const asksItems = budget !== null || terms.length > 0 || wantsDrink || wantsVegetarian || wantsCheapest;
  const filtered = asksItems || wantsConvenience;
  const price = (item: GuideMenuItem) => item.price ?? 0;

  const rows = (named.length ? named : catalog.cafeterias).map((shop) => {
    const hours = parseShopHours(shop);
    const open = hours ? isWithinShopHours(hours, nowMinutes) : null;
    // Published hours decide whether a shop serves the meal; without them only its name can say so.
    const serves = !meal
      ? null
      : hours
        ? isWithinShopHours(hours, meal.at)
        : meal.shop?.test(shop.name)
          ? true
          : null;
    const menu = catalog.menus.filter((item) => item.cafeteriaId === shop.id);
    const offered = menu.filter(isOffered);
    // Asked for the cheapest, the lowest price leads; with only a budget, the fullest meal that still fits.
    const picks = offered.filter(itemMatches).sort((a, b) =>
      wantsCheapest
        ? price(a) - price(b)
        : budget !== null
          ? price(b) - price(a)
          : Number(namesDish(b)) - Number(namesDish(a)));
    const nameHit = wantsConvenience
      ? CONVENIENCE_SHOP.test(shop.name)
      : wantsVegetarian
        ? /素食|蔬食/.test(shop.name)
        : wantsDrink
          ? /咖啡|茶|飲/.test(shop.name)
          : terms.length > 0 && terms.every((term) => `${shop.name} ${shop.intro ?? ''}`.includes(term));
    return { shop, hours, open, serves, menu, offered, picks, nameHit };
  });
  type Row = (typeof rows)[number];
  const criteria = [
    meal?.name ?? '',
    budget !== null ? `${budget} 元以內` : '',
    wantsConvenience ? '便利商店' : '',
    wantsVegetarian ? '素食' : '',
    wantsDrink ? '飲料' : '',
    ...terms,
  ].filter(Boolean).join('、');
  const source = catalog.cafeterias.find((shop) => shop.sourceLabel)?.sourceLabel;
  const shopCards = (cards: GuideCard[]): GuideBlock => ({
    kind: 'cards',
    cards,
    note: source ? `資料來源：${source}。實際營業以店家現場為準。` : '實際營業以店家現場為準。',
  });
  const shopCard = (row: Row, pool: readonly GuideMenuItem[], tags: string[]): GuideCard => {
    const samples = pool.slice(0, 3);
    return {
      id: row.shop.id,
      title: row.shop.name,
      meta: [row.shop.location, row.hours?.label].filter(Boolean).join(' · ') || undefined,
      lines: [
        ...samples.map((item) =>
          typeof item.price === 'number' ? `${item.name}　$${item.price}` : item.name,
        ),
        ...(pool.length > samples.length ? [`還有 ${pool.length - samples.length} 項`] : []),
      ],
      tags: [
        ...tags,
        ...(row.shop.merchantMode === 'native_order' && isWebOnlineOrderingEnabled()
          ? ['可線上點餐']
          : []),
      ],
      link: {
        label: row.menu.length ? '看菜單' : '看店家資訊',
        href: campusServiceHref(cafeteriaHref(schoolId, row.shop.id), ctx.search),
      },
    };
  };

  if (named.length) {
    // Published hours say nothing about weekdays, so "現在" only answers a question about today.
    const today = !ANOTHER_DAY.test(normalized);
    const lead = rows
      .map((row) => {
        const where = row.shop.location ? `在${row.shop.location}` : '';
        const hours = !row.hours
          ? '沒有公告營業時間，去之前先確認'
          : meal
            ? `公告營業時間 ${row.hours.label}，${
                !row.serves ? `不含${meal.name}時段` : today ? `${meal.name}時段有開` : `涵蓋${meal.name}時段`
              }`
            : today
              ? `公告營業時間 ${row.hours.label}，現在${row.open ? '在' : '不在'}營業時段內`
              : `公告營業時間 ${row.hours.label}`;
        const cheapest = wantsCheapest ? row.picks[0] : undefined;
        const items = !asksItems
          ? ''
          : cheapest
            ? `最便宜的是${cheapest.name}，$${cheapest.price}`
            : row.picks.length
              ? ''
              : !row.menu.length
                ? '沒有公開菜單'
                : criteria
                  ? `菜單裡沒找到「${criteria}」`
                  : '菜單沒有標價格';
        return `${row.shop.name}${where}，${hours}${items ? `；${items}` : ''}。`;
      })
      .join('');
    const cards = rows.map((row) =>
      shopCard(
        row,
        asksItems ? row.picks : row.offered,
        !today || row.open === null ? [] : [row.open ? '營業時段內' : '現在不在營業時段'],
      ),
    );
    return [text(lead), shopCards(cards), { kind: 'links', links: [more] }];
  }

  // A shop whose published hours miss the meal is not a suggestion for it.
  const mealCandidates = meal ? rows.filter((row) => row.serves !== false) : rows;
  // A known-closed shop cannot satisfy a specific request about now.
  // Keep the general directory intact when no item filter was requested.
  const candidates = wantsNow && filtered ? mealCandidates.filter((row) => row.open !== false) : mealCandidates;
  if (wantsNow && filtered && mealCandidates.length && !candidates.length) {
    return [text('符合時段的校內店家目前都不在公告營業時間內。'), { kind: 'links', links: [more] }];
  }
  if (meal && !candidates.length) {
    return [text(`校內店家公告的營業時間都不含${meal.name}時段。`), { kind: 'links', links: [more] }];
  }
  const matched = filtered
    ? candidates.filter((row) => {
        // A shop name alone cannot prove that any item fits a stated budget or is the cheapest.
        if (budget !== null || wantsCheapest) return row.picks.length > 0 && (!wantsConvenience || row.nameHit);
        return wantsConvenience ? row.nameHit : row.nameHit || row.picks.length > 0;
      })
    : candidates;
  // Shops known to serve the meal lead, published hours before a name; then whatever is open now.
  const rank = (row: Row) =>
    (row.serves === true ? (row.hours ? 4 : 2) : 0) + Number(row.open === true);
  const lowest = (row: Row) => (row.picks.length ? price(row.picks[0]) : Infinity);
  const shown = (matched.length ? matched : candidates)
    .slice()
    .sort((a, b) => (wantsCheapest && matched.length ? lowest(a) - lowest(b) : rank(b) - rank(a)));

  const serving = candidates.filter((row) => row.serves === true).length;
  // When no shop is known to serve the meal, the lead already says none publishes hours.
  const marksUnknownHours = meal !== undefined && (filtered || serving > 0);
  const cards: GuideCard[] = shown.slice(0, 6).map((row) => {
    // With a budget only verified in-budget items count; an unfiltered list shows what is on offer.
    const pool =
      budget !== null || (wantsNow && filtered) ? (matched.length ? row.picks : []) : matched.length && filtered ? row.picks : row.offered;
    const tags: string[] = [];
    if (row.open === true) tags.push('營業時段內');
    else if (row.open === false && wantsNow) tags.push('現在不在營業時段');
    if ((marksUnknownHours || (wantsNow && filtered)) && !row.hours) tags.push('未公告營業時間');
    return shopCard(row, pool, tags);
  });

  let lead: string;
  if (wantsCheapest && matched.length) {
    const best = shown[0];
    const item = best.picks[0];
    const unlisted = candidates.filter((row) => !row.menu.length).length;
    lead = `${criteria ? `「${criteria}」裡` : '校內菜單上'}最便宜的是${best.shop.name}的${item.name}，$${item.price}。${
      unlisted ? `另外 ${unlisted} 家沒有公開菜單，沒有算進來。` : ''
    }`;
  } else if (wantsCheapest && !criteria) {
    lead = `校內餐廳的菜單都沒有標價格，比不出哪樣最便宜。先列出全部 ${candidates.length} 家：`;
  } else if (filtered && !matched.length) {
    lead = `校內餐廳的菜單裡沒找到「${criteria}」，先列出${meal ? '' : '全部'} ${candidates.length} 家：`;
  } else if (filtered) {
    lead = `「${criteria}」可以看這 ${matched.length} 家${
      wantsVegetarian ? '（菜單沒有標示全素或蛋奶素，點餐前先問店家）' : ''
    }：`;
  } else if (meal) {
    const unknown = candidates.length - serving;
    const closed = rows.filter((row) => row.serves === false).slice(0, 2);
    lead = serving
      ? `${meal.name}可以${unknown ? '先' : ''}看這 ${serving} 家${
          unknown ? `；其餘 ${unknown} 家沒有公告營業時間，去之前先確認` : ''
        }：`
      : `沒有店家公告的營業時間涵蓋${meal.name}時段${
          closed.length ? `（${closed.map((row) => `${row.shop.name} ${row.hours?.label}`).join('、')}）` : ''
        }。這 ${unknown} 家沒有公告營業時間，去之前先確認：`;
  } else {
    lead = `${ctx.schoolName}校內有 ${rows.length} 家餐飲：`;
  }
  const known = rows.filter((row) => row.open !== null);
  if (wantsNow && !filtered && !meal) {
    const open = known.filter((row) => row.open).length;
    lead = known.length
      ? `${rows.length} 家校內餐飲中，${open ? `${open} 家現在在公告的營業時段內` : '有公告時間的店家現在都不在營業時段'}：`
      : `${ctx.schoolName}校內有 ${rows.length} 家餐飲，店家沒有公告營業時間：`;
  }
  if (wantsNow && filtered && matched.some((row) => row.open === null)) {
    lead += '部分店家未公告營業時間，不能確認現在有開。';
  }
  return [text(lead), shopCards(cards), { kind: 'links', links: [more] }];
}

/* ---------------------------------- 地點 ---------------------------------- */

/**
 * "主顧樓405在哪" names a room. When the map's classroom lookup resolves that wording to
 * one building, the link keeps the wording so the room number reaches the map search.
 */
function roomSearch(question: string, schoolId: string): { placeId: string; href: string } | null {
  const asked = resolvePublicCampusQuestion(question, schoolId);
  if (asked?.kind !== 'place' || asked.places.length !== 1 || !/\d/.test(asked.query)) return null;
  const [place] = asked.places;
  return place.mapHref === buildCampusClassroomMapHref({ schoolId, location: asked.query })
    ? { placeId: place.id, href: place.mapHref }
    : null;
}

function placeCards(question: string, ctx: GuideContext, schoolId: string): GuideCard[] {
  const room = roomSearch(question, schoolId);
  return findCampusPlaces(question, schoolId).map((place) => ({
    id: place.id,
    title: place.name,
    meta: place.category,
    lines: place.walkMinutes === null ? [] : [`從校門口走路約 ${place.walkMinutes} 分鐘（直線估算）`],
    tags: [...place.facilities].slice(0, 3),
    link: link(
      ctx,
      '在地圖上看',
      room?.placeId === place.id ? room.href : `/map?focus=${encodeURIComponent(place.id)}`,
    ),
  }));
}

function answerPlace(question: string, ctx: GuideContext, schoolId: string): GuideBlock[] {
  const cards = placeCards(question, ctx, schoolId);
  const mapLink = link(ctx, '打開校園地圖', '/map');
  if (cards.length) return [{ kind: 'cards', cards }, { kind: 'links', links: [mapLink] }];
  const categories = campusPlaceCategories(schoolId);
  if (categories.length) {
    return [
      text(`我在${ctx.schoolName}的地圖資料裡沒有對到這個地點。目前收錄的有${categories.slice(0, 8).join('、')}等類別，可以換個說法，或直接在地圖上搜尋。`),
      { kind: 'links', links: [mapLink] },
    ];
  }
  const info = getPublicSchoolInfo(schoolId, ctx.schoolName);
  return [
    text(info
      ? `${ctx.schoolName}還沒有逐棟的校內地圖資料。學校位置在 ${formatPublicSchoolAddress(info)}。`
      : `${ctx.schoolName}還沒有逐棟的校內地圖資料。`),
    { kind: 'links', links: mapLinks(ctx, schoolId) },
  ];
}

/** Where to look when no place card answers "在哪": our map, then the school's own and Google's. */
function mapLinks(ctx: GuideContext, schoolId: string): GuideLink[] {
  const links: GuideLink[] = [link(ctx, '打開校園地圖', '/map')];
  if (campusPlaceCategories(schoolId).length) return links;
  const info = getPublicSchoolInfo(schoolId, ctx.schoolName);
  const official = getOfficialCampusMapUrl(schoolId);
  if (official) links.push(external('校方校園地圖', official));
  if (info) links.push(external('在 Google 地圖開啟', buildPublicSchoolMapsSearchUrl(info)));
  return links;
}

/* --------------------------------- 圖書館 --------------------------------- */

function bookKeyword(question: string): string {
  const quoted = /[「《『"“]([^」》』"”]{1,40})[」》』"”]/.exec(question);
  if (quoted) return quoted[1].trim();
  const match = /(?:找書|館藏|借|有沒有|查)\s*(?:一本|這本)?\s*([^，,。？?！!]{2,30}?)(?:這本書|的書|嗎|$)/.exec(question);
  const value = match?.[1]?.trim() ?? '';
  return /圖書館|館藏|哪|怎麼|時間|幾點/.test(value) ? '' : value;
}

function answerLibrary(question: string, ctx: GuideContext, schoolId: string): GuideBlock[] {
  const library = getOfficialLibrary(schoolId, ctx.schoolName);
  const cards = placeCards('圖書館', ctx, schoolId).map((card) => ({ ...card, tags: [] }));
  const keyword = bookKeyword(question.normalize('NFKC'));
  const links: GuideLink[] = [];
  if (library) {
    if (keyword) {
      const url = buildOfficialLibraryCatalogUrl(schoolId, keyword, 'FullText', ctx.schoolName);
      if (url) links.push(external(`在館藏查「${keyword}」`, url));
    }
    if (library.hoursUrl) links.push(external('今天的開館時間', library.hoursUrl));
    if (!keyword) links.push(external('查館藏', library.catalogUrl));
    if (library.spacesUrl) links.push(external('空間與座位', library.spacesUrl));
    if (library.accountUrl) links.push(external('我的借閱', library.accountUrl));
  }
  links.push(link(ctx, '圖書館頁面', '/library'));
  // Asked how to get there, but this campus has no card for the building: offer the maps.
  const wayfinding = !cards.length && asksWhere(question, 'library');
  if (wayfinding) links.unshift(...mapLinks(ctx, schoolId));
  const name = library?.name ?? `${ctx.schoolName}圖書館`;
  const lead = /幾點|開到|開館|閉館|時間|有開|\b(?:hours|open|close[sd]?)\b/i.test(question)
    ? `我這裡沒有${name}的開館時間資料，不能直接告訴你幾點關。館方公布的時間在這裡：`
    : keyword
      ? `可以直接到${name}的館藏系統查「${keyword}」：`
      : cards.length
        ? `${name}在這裡：`
        : wayfinding
          ? `${name}的位置可以從地圖找，常用入口也在這裡：`
          : `${name}的常用入口：`;
  return [text(lead), ...(cards.length ? [{ kind: 'cards' as const, cards }] : []), { kind: 'links', links }];
}

/* ---------------------------------- 公車 ---------------------------------- */

const NOT_A_DESTINATION = /^(?:學校|靜宜|校內|校園|這裡|那裡|哪裡|哪|家|宿舍)$/;
const FIRST_OR_LAST_BUS = /末班|首班|最後一班|第一班|頭班/;

export function parseBusDestination(question: string): string {
  const value = question.normalize('NFKC').replace(/\s+/g, '');
  const match =
    /(?:怎麼|如何)(?:搭車?|坐車?)?(?:去|到|前往)([^，,。？?！!]{2,14})/.exec(value) ??
    /(?:到|去|往|回)([^，,。？?！!的]{2,14}?)(?:的?(?:公車|班次|車(?!站))|要?(?:怎麼|如何)|要?搭|要?坐|有(?:什麼|哪些)車)/.exec(value) ??
    // "幾點有車到台中", "公車到沙鹿車站要多久"
    /(?:有車|班車|公車|巴士|客運)(?:到|去|往)([^，,。？?！!的]{2,14}?)(?:要多久|多久|幾點|嗎|呢|$)/.exec(value);
  const destination = (match?.[1] ?? '').replace(/(?:比較快|最快|比較好|呢|啊|嗎|的公車|公車)+$/u, '');
  return destination.length >= 2 && !NOT_A_DESTINATION.test(destination) ? destination : '';
}

async function answerBus(question: string, ctx: GuideContext, schoolId: string): Promise<GuideBlock[]> {
  const busLink = link(ctx, '打開公車頁', '/bus');
  const destination = parseBusDestination(question);
  const now = ctx.now.getTime();
  const stopCards = (): GuideBlock[] => {
    const stops = campusBusStops(schoolId);
    return stops.length
      ? [{ kind: 'cards', cards: stops.slice(0, 6).map((stop) => ({ id: stop.id, title: stop.name, lines: [stop.routes] })) }]
      : [];
  };
  // Live arrivals say when the next bus comes, not when a route starts or stops running.
  if (FIRST_OR_LAST_BUS.test(question)) {
    const cards = stopCards();
    return [
      text(`各路線的首末班車時間我這裡沒有，要看業者公告的時刻表。${
        cards.length ? `${ctx.schoolName}各站牌有這些公車：` : ''
      }`),
      ...cards,
      { kind: 'links', links: [busLink] },
    ];
  }
  if (destination) {
    try {
      const result = await ctx.loaders.transit({ action: 'direct', schoolId, destination }, ctx.signal);
      if (result.status === 'ready' && result.kind === 'direct') {
        const label = result.destination?.label ?? destination;
        const cards: GuideCard[] = [
          ...result.trips.slice(0, 3).map((trip, index) => ({
            id: `trip-${index}`,
            title: `${trip.route} 路`,
            meta: `${trip.boardStopName} 上車 → ${trip.alightStopName} 下車`,
            lines: [
              `走到站牌約 ${trip.walkMinutes} 分鐘`,
              ...(trip.arrival ? [`下一班：${campusEtaView(trip.arrival, now).text}`] : []),
            ],
          })),
          ...result.transfers.slice(0, 2).map((trip, index) => ({
            id: `transfer-${index}`,
            title: `${trip.firstRoute} 轉 ${trip.secondRoute}`,
            meta: `${trip.boardStopName} 上車，在 ${trip.transferStopName} 轉乘`,
            lines: [`全程約 ${trip.totalMinutes} 分鐘，到 ${trip.alightStopName} 下車`],
          })),
        ];
        const links = [external('在 Google 地圖看完整路線', result.googleMapsUrl), busLink];
        return cards.length
          ? [text(`從${ctx.schoolName}到${label}可以這樣搭：`), { kind: 'cards', cards }, { kind: 'links', links }]
          : [text(`沒有找到從${ctx.schoolName}直達「${label}」的公車，可以用地圖看轉乘方式。`), { kind: 'links', links }];
      }
    } catch {
      // Falls through to the stop list; the bus page can retry the route search.
    }
  }
  if (hasCampusNext(schoolId)) {
    try {
      const result = await ctx.loaders.transit({ action: 'campus-next', schoolId }, ctx.signal);
      if (result.status === 'ready' && result.kind === 'arrivals') {
        const rows = pickCampusNext(result.arrivals, now).filter((row) => {
          const kind = campusEtaView(row.arrival, now).kind;
          return kind === 'live' || kind === 'soon' || kind === 'scheduled';
        });
        if (rows.length) {
          return [
            text(`${ctx.schoolName}站牌接下來的班次：`),
            {
              kind: 'cards',
              layout: 'rows',
              cards: rows.slice(0, 5).map((row, index) => ({
                id: `next-${index}`,
                title: `${row.route} 路`,
                meta: campusHeadingText(row) || undefined,
                lines: [campusEtaView(row.arrival, now).text],
              })),
            },
            { kind: 'links', links: [busLink] },
          ];
        }
      }
    } catch {
      // Live arrivals are optional; the reviewed stop list below still answers which bus to take.
    }
  }
  const stops = stopCards();
  if (stops.length) {
    return [
      text(destination
        ? `暫時查不到往「${destination}」的路線，先列出${ctx.schoolName}各站牌的公車：`
        : `現在拿不到即時到站時間，先列出${ctx.schoolName}各站牌有哪些公車：`),
      ...stops,
      { kind: 'links', links: [link(ctx, '到公車頁看到站時間', '/bus')] },
    ];
  }
  return [text(`${ctx.schoolName}附近的站牌與到站時間可以在公車頁查。`), { kind: 'links', links: [busLink] }];
}

/* ---------------------------------- 課表 ---------------------------------- */

async function answerSchedule(question: string, ctx: GuideContext): Promise<GuideBlock[]> {
  const dayOffset = /後天/.test(question) ? 2 : /明天|明日/.test(question) ? 1 : 0;
  const day = ['今天', '明天', '後天'][dayOffset];
  const schedule = await ctx.loaders.schedule(dayOffset);
  const timetable = link(ctx, '打開課表', '/timetable');
  if (schedule.status === 'unavailable')
    return [text('這台裝置的課表現在讀不到，可以到課表頁重新整理。'), { kind: 'links', links: [timetable] }];
  if (schedule.status === 'none') {
    return [
      text('這台裝置還沒有你的課表。把課表匯入或貼上一次，之後就能直接問我今天、明天上什麼課。'),
      { kind: 'links', links: [link(ctx, '匯入我的課表', '/import?kind=timetable'), timetable] },
    ];
  }
  const wantsNext = /下一?堂/.test(question);
  const classes = wantsNext
    ? schedule.classes.filter((item) => item.status !== 'ended').slice(0, 1)
    : schedule.classes;
  if (!classes.length) {
    return [
      text(wantsNext ? '今天接下來沒有課了。' : `${day}沒有排課。`),
      { kind: 'links', links: [timetable] },
    ];
  }
  return [
    text(wantsNext ? '你的下一堂課：' : `${day}有 ${classes.length} 堂課：`),
    {
      kind: 'cards',
      cards: classes.map((item, index) => ({
        id: `class-${index}`,
        title: item.title,
        meta: [`${item.startTime}–${item.endTime}`, item.location].filter(Boolean).join(' · '),
        lines: item.teacher ? [item.teacher] : [],
        tags: item.status === 'ongoing' ? ['上課中'] : [],
      })),
      note: '依這台裝置保存的課表整理。',
    },
    { kind: 'links', links: [timetable] },
  ];
}

/* ------------------------------- 其他公開資訊 ------------------------------- */

function answerSchool(question: string, ctx: GuideContext, schoolId: string): GuideBlock[] {
  const info = getPublicSchoolInfo(schoolId, ctx.schoolName);
  // The digital card behind sign-in does not replace a lost physical one.
  const lostCard = LOST_CARD.test(question.normalize('NFKC'));
  const lead = lostCard
    ? [text(`學生證遺失或損壞要向${ctx.schoolName}申請補發。補發的地點、費用和要帶的證件我這裡沒有資料，${
        info ? '可以打電話問學校或查學校官網：' : '可以直接問學校。'
      }`)]
    : [];
  if (!info) return lostCard ? lead : [text(`${ctx.schoolName}的聯絡資訊還沒有收錄。`)];
  const website = getSafePublicSchoolWebsiteUrl(info.websiteUrl);
  const tel = getPublicSchoolTelHref(info.telephone);
  const links: GuideLink[] = [];
  if (tel) links.push(external(`撥打 ${info.telephone}`, tel));
  if (website) links.push(external('學校官網', website));
  links.push(external('在 Google 地圖開啟', buildPublicSchoolMapsSearchUrl(info)));
  return [
    ...lead,
    {
      kind: 'cards',
      cards: [{
        id: 'school',
        title: info.name,
        lines: [`地址：${formatPublicSchoolAddress(info)}`, ...(info.telephone ? [`電話：${info.telephone}`] : [])],
      }],
      note: `教育部 ${info.academicYear} 學年度公開資料。`,
    },
    { kind: 'links', links },
  ];
}

/** Dates the school sets for everyone. The in-app calendar is the visitor's own and does not hold them. */
const ACADEMIC_DATES = /期中考|期末考|考試週|開學|放假|寒假|暑假|春假|連假|補假|補課|校慶|畢業典禮|加退選|選課|校曆/;

function answerAnnouncements(question: string, ctx: GuideContext, schoolId: string): GuideBlock[] {
  const announcements = link(ctx, '校園公告', '/announcements');
  if (!ACADEMIC_DATES.test(question)) {
    return [
      text(`${ctx.schoolName}的公告與行事曆在這裡：`),
      { kind: 'links', links: [announcements, link(ctx, '行事曆', '/calendar')] },
    ];
  }
  const info = getPublicSchoolInfo(schoolId, ctx.schoolName);
  const website = info ? getSafePublicSchoolWebsiteUrl(info.websiteUrl) : null;
  return [
    text(`我這裡還沒有${ctx.schoolName}的校曆。選課、考試週、開學和放假的日期以學校公布的行事曆為準${
      website ? '，可以從官網查' : ''
    }；臨時停課或調整會出現在校園公告。`),
    { kind: 'links', links: [...(website ? [external('學校官網', website)] : []), announcements] },
  ];
}

const HELP_TEXT =
  '可以直接問我校園裡的事：哪裡有東西吃、某棟樓怎麼走、公車怎麼搭、圖書館的入口，還有你存在這台裝置的課表。作業、成績這類個人資料，登入後我才看得到。';

/** Same intent in different words: asking when the library closes must not
 * suggest asking when it is open until. A follow-up is dropped when it shares
 * a subject and an intent group with the question just asked. */
const FOLLOWUP_SUBJECTS = ['圖書館', '公車', '課表', '影印', '停車', '咖啡'] as const;
const FOLLOWUP_INTENTS = [
  /幾點|開到|開館|閉館|關門|開門|有開|開放時間|營業時間/,
  /在哪|怎麼走|位置|怎麼去/,
  /有什麼課|上什麼課|下一堂/,
] as const;

function repeatsQuestion(followup: string, asked: string): boolean {
  if (asked.includes(followup)) return true;
  const subject = FOLLOWUP_SUBJECTS.some(
    (word) => asked.includes(word) && followup.includes(word),
  );
  return (
    subject &&
    FOLLOWUP_INTENTS.some((intent) => intent.test(asked) && intent.test(followup))
  );
}

function schoolCanAnswerStarter(
  item: (typeof GUIDE_STARTERS)[number],
  schoolId: string | null,
): boolean {
  switch (item) {
    case '現在哪裡有東西吃':
    case '圖書館怎麼走':
    case '今天有什麼課':
      return true;
    case '下一班公車':
      return schoolId !== null && (hasCampusNext(schoolId) || campusBusStops(schoolId).length > 0);
    default: {
      const _exhaustive: never = item;
      return _exhaustive;
    }
  }
}

function topicFollowups(
  topics: readonly GuideTopic[],
  schoolId: string | null,
  asked = '',
): string[] {
  // Only suggest what this campus can answer: named buildings need its place
  // data, and the two stations are where Providence students actually go.
  const mapped = schoolId !== null && campusPlaceCategories(schoolId).length > 0;
  const pool: Record<GuideTopic, string[]> = {
    dining: ['100 元以內吃什麼', '哪裡有咖啡'],
    library: ['圖書館開到幾點', ...(mapped ? ['哪裡可以影印'] : [])],
    bus: schoolId === 'pu' ? ['怎麼去沙鹿車站', '怎麼去台中車站'] : [],
    place: mapped ? ['體育館在哪', '哪裡可以停車'] : [],
    schedule: ['明天有什麼課', '下一堂課在哪'],
    private: ['今天有什麼課', '現在哪裡有東西吃'],
    events: ['現在哪裡有東西吃'],
    announcements: ['下一班公車'],
    school: ['圖書館怎麼走'],
    help: GUIDE_STARTERS.filter((item) => schoolCanAnswerStarter(item, schoolId)),
    greeting: GUIDE_STARTERS.filter((item) => schoolCanAnswerStarter(item, schoolId)),
  };
  const seen = new Set<string>();
  const result: string[] = [];
  for (const topic of topics) for (const item of pool[topic]) {
    if (!seen.has(item)) { seen.add(item); result.push(item); }
  }
  for (const item of GUIDE_STARTERS) {
    if (result.length >= 3) break;
    if (seen.has(item) || !schoolCanAnswerStarter(item, schoolId)) continue;
    seen.add(item);
    result.push(item);
  }
  // Drop repeats after filling, so a dropped suggestion is not backfilled
  // with a starter this campus may not be able to answer.
  return result.filter((item) => !repeatsQuestion(item, asked)).slice(0, 4);
}

/* ------------------------------ 一句話問幾件事 ------------------------------ */

type ServiceAction = ReturnType<typeof getQuickCampusActions>[number];

/** Pages a visitor can use without an account. */
const OPEN_TO_VISITORS: ReadonlySet<ServiceAction['access']> = new Set(['public', 'device']);
const BORROWING = /借書|續借|還書|\b(?:borrow|renew|return) (?:(?:a|the|my|our|some) )?books?\b/i;
// The wording the shared service intent reads as declining or cancelling a request.
const DECLINES_BORROWING = /(?:不要|不想要?|不打算|不用|不需要|不必|別|取消)(?:再|幫我|去|辦理){0,3}(?:借書|續借|還書)/;
const CANCELS =
  /(?:算了|不用了|取消|不要了)(?=$|[，。！？、；,.!?;])|\b(?:never mind|nevermind|forget it|cancel that|not really)\b/i;

/** In-app path of a link, without the campus query. */
const pathOf = (href: string) => href.split(/[?#]/, 1)[0];

/** In-app pages an answer already links, from its link rows and its cards. */
function inAppPaths(blocks: readonly GuideBlock[]): string[] {
  return blocks
    .flatMap((block) =>
      block.kind === 'links'
        ? block.links
        : block.kind === 'cards'
          ? block.cards.flatMap((card) => (card.link ? [card.link] : []))
          : [],
    )
    .filter((item) => !item.external)
    .map((item) => pathOf(item.href));
}

/**
 * "教室在哪裡，借書以及算了": the borrowing was taken back. The topic rules are
 * literal and would still answer it, so the service intent — which already
 * left the library out — decides.
 */
function takesBackLibrary(question: string, actions: readonly ServiceAction[]): boolean {
  const asked = question.normalize('NFKC');
  return (
    BORROWING.test(asked) &&
    (DECLINES_BORROWING.test(asked) || CANCELS.test(asked)) &&
    !actions.some((action) => pathOf(action.href) === '/library')
  );
}


/** A kind of place the map answers ("教室在哪"), as opposed to a name it may not know ("全家在哪"). */
const PLACE_KIND =
  /教室|大樓|樓|館|中心|宿舍|廁所|洗手間|停車|辦公室|處|室|校門|操場|球場|\b(?:classrooms?|buildings?|rooms?|toilets?|restrooms?|offices?|parking|gate)\b/i;

/**
 * Only a question nothing else answers is checked against shop names, so a timetable
 * question stays on this device and a classroom question goes to the map unread.
 */
function mayNameShop(question: string, topics: readonly GuideTopic[], schoolId: string): boolean {
  if (!topics.length) return true;
  const asked = question.normalize('NFKC');
  return (
    topics.every((topic) => topic === 'place') &&
    findCampusPlaces(asked, schoolId).length === 0 &&
    !PLACE_KIND.test(asked)
  );
}

async function namesCampusShop(question: string, ctx: GuideContext, schoolId: string): Promise<boolean> {
  try {
    return findNamedShops(question, (await ctx.loaders.cafeterias(schoolId)).cafeterias).length > 0;
  } catch {
    // Without the catalogue the question is answered as if it named no shop.
    return false;
  }
}

/**
 * Answer a visitor's question from public campus data and this device's own
 * timetable. Nothing here reads an account; private topics return a sign-in step.
 */
export async function answerGuideQuestion(question: string, ctx: GuideContext): Promise<GuideAnswer> {
  const asked = guideLookupQuestion(question.trim().slice(0, 1000));
  const english = ctx.language === 'en-US';
  const help = english ? 'Ask me about campus dining, directions, buses, the library or the timetable saved on this device. Sign in for assignments and grades.' : HELP_TEXT;
  const privateReason = english ? 'Sign in to see your assignments, grades and notifications.' : '作業、成績、通知這些個人資料，登入後才看得到。';
  if (!asked) return { blocks: [text(help)], followups: [...GUIDE_STARTERS] };
  if (isThanks(asked)) {
    return { blocks: [text(english ? 'You’re welcome. What else would you like to know?' : '不客氣，還想知道什麼可以直接問我。')], followups: [...GUIDE_STARTERS] };
  }

  if (ctx.schoolId) {
    try {
      const courses = await ctx.loaders.courses(asked, ctx.schoolId, ctx.signal);
      if (courses) {
        return {
          blocks: courses.read ? [{ kind: 'courses', read: courses.read }] : [text(courses.content)],
          followups: topicFollowups([], ctx.schoolId),
        };
      }
    } catch {
      // The public catalogue is optional; continue with the other topics.
    }
  }

  // The service intent shared with search reads a sentence clause by clause.
  const actions = getQuickCampusActions(asked);
  const detected = detectGuideTopics(asked, ctx.schoolId);
  const topics = takesBackLibrary(asked, actions) ? detected.filter((topic) => topic !== 'library') : detected;
  if (!ctx.schoolId && (topics.length === 0 || topics.some(topicNeedsSchool))) {
    const priv = topics.includes('private');
    // One next step only: a private question needs sign-in (which settles the
    // campus), a public one needs the campus. Never both at once.
    return {
      blocks: priv
        ? [{ kind: 'signin' as const, reason: privateReason }]
        : [
            text(english ? 'Choose your campus so I can look this up.' : '先告訴我你的學校，我就直接回答這一題。'),
            { kind: 'choose-school' as const },
          ],
      followups: [],
      needsSchool: !priv,
    };
  }
  const schoolId = ctx.schoolId ?? '';
  // Shop names come from the catalogue, so "全家有開嗎" is only recognised once it is read;
  // the dining answer then reuses that read.
  let catalog: ReturnType<GuideLoaders['cafeterias']> | undefined;
  const shared: GuideContext = {
    ...ctx,
    loaders: { ...ctx.loaders, cafeterias: (id) => (catalog ??= ctx.loaders.cafeterias(id)) },
  };
  const answering: GuideTopic[] =
    schoolId && mayNameShop(asked, topics, schoolId) && (await namesCampusShop(asked, shared, schoolId))
      ? // "全家在哪" is answered by the shop's own location, not by a map search that knows no shops.
        ['dining']
      : topics;
  const blocks: GuideBlock[] = [];
  for (const topic of answering) {
    if (ctx.signal.aborted) break;
    switch (topic) {
      case 'greeting':
        blocks.push(text(english ? `Hi, I’m Nuni. ${help}` : `嗨，我是 nuni。${help}`));
        break;
      case 'help':
        blocks.push(text(help));
        break;
      case 'private':
        blocks.push({ kind: 'signin', reason: privateReason });
        break;
      case 'schedule':
        blocks.push(...(await answerSchedule(asked, ctx)));
        break;
      case 'dining':
        blocks.push(...(await answerDining(asked, shared, schoolId)));
        break;
      case 'library':
        blocks.push(...answerLibrary(asked, ctx, schoolId));
        break;
      case 'bus':
        blocks.push(...(await answerBus(asked, ctx, schoolId)));
        break;
      case 'place':
        blocks.push(...answerPlace(asked, ctx, schoolId));
        break;
      case 'events':
        blocks.push(text(`${ctx.schoolName}的活動與社團消息在這裡：`), {
          kind: 'links',
          links: [link(ctx, '近期活動', '/events'), link(ctx, '社團', '/clubs')],
        });
        break;
      case 'announcements':
        blocks.push(...answerAnnouncements(asked, ctx, schoolId));
        break;
      case 'school':
        blocks.push(...answerSchool(asked, ctx, schoolId));
        break;
      default: {
        const _exhaustive: never = topic;
        return _exhaustive;
      }
    }
  }
  if (blocks.length) {
    // A second request in the same sentence ("圖書館在哪？宿舍要報修") still gets its page.
    // Wayfinding is left to the answers above, which know whether this campus has map data.
    const linked = new Set(['/map', ...inAppPaths(blocks)]);
    // The answer has just said the school's dates are not in the visitor's own calendar.
    if (topics.includes('announcements') && ACADEMIC_DATES.test(asked)) linked.add('/calendar');
    const missed = actions.filter(
      (action) => OPEN_TO_VISITORS.has(action.access) && !linked.has(pathOf(action.href)),
    );
    if (missed.length) {
      blocks.push(text('這些頁面也幫得上忙：'), {
        kind: 'links',
        links: missed.map((action) => link(ctx, action.name, action.href)),
      });
    }
  } else if (actions.length) {
    blocks.push(text('這題我還不能直接回答，這些頁面可以處理：'), {
      kind: 'links',
      links: actions.slice(0, 3).map((action) => link(ctx, action.name, action.href)),
    });
  } else {
    // Service search matches service names, so handing it this sentence would find nothing.
    const info = schoolId ? getPublicSchoolInfo(schoolId, ctx.schoolName) : null;
    const website = info ? getSafePublicSchoolWebsiteUrl(info.websiteUrl) : null;
    blocks.push(
      text(
        `這題我還答不了。我目前能回答校內餐廳、地點、公車、圖書館和你存在這台裝置的課表；其他事情可以從所有服務裡找${website ? '，或到學校官網查' : ''}。`,
      ),
      {
        kind: 'links',
        links: [link(ctx, '看所有服務', '/search'), ...(website ? [external('學校官網', website)] : [])],
      },
    );
  }
  // Never suggest what was just asked, in the same words or a synonym.
  // After a sign-in step, only public questions are suggested, so the next
  // step never contradicts itself.
  const followups = topicFollowups(answering, ctx.schoolId, asked);
  return {
    blocks,
    followups: blocks.some((block) => block.kind === 'signin')
      ? followups.filter((item) => !/有什麼課|下一堂|作業|成績/.test(item))
      : followups,
  };
}
