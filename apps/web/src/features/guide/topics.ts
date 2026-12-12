import { findCampusPlaces } from './places';
import type { GuideTopic } from './types';

/** "學生證不見了怎麼辦": the school reissues the card, so the answer is how to reach it. */
export const LOST_CARD =
  /(?:補辦|補發|遺失|弄丟|丟了|掉了)[^，。！？,.!?]{0,4}學生證|學生證[^，。！？,.!?]{0,6}(?:不見|遺失|掉了|弄丟|丟了|補辦|補發|毀損|壞了|消磁)/;

const RULES: ReadonlyArray<readonly [GuideTopic, RegExp]> = [
  // A lost card is a question for the school office, not for the digital card behind sign-in.
  ['private', /作業|成績|學分|gpa|點名|出席紀錄|請假|繳費|學雜費|我的通知|未讀|訊息|私訊|訂單|密碼|(?<!補辦|補發|遺失|弄丟|丟了|掉了)學生證(?![^，。！？,.!?]{0,6}(?:不見|遺失|掉了|弄丟|丟了|補辦|補發|毀損|壞了|消磁))|\b(?:assignments?|grades?|notifications?|homework)\b/i],
  ['schedule', /課表|(?:什麼|哪些|幾堂|幾節|有沒有|還有|有)課|下一?堂|上課嗎|幾點(?:上|下)課|\b(?:timetable|classes|next class|my schedule)\b/i],
  ['dining', /吃|餐|飯|便當|麵|宵夜|消夜|下午茶|早點|點心|甜點|小吃|飲料|飲品|手搖|奶茶|豆漿|咖啡|喝|餓|美食|菜單|便利商店|超商|漢堡|三明治|吐司|蛋餅|鬆餅|薯條|沙拉|鍋貼|素食|蔬食|全素|蛋奶素|便宜的?(?:東西|吃的|餐點?|是什麼|是哪(?:個|樣|家)|有什麼|有哪些)|最便宜(?=[\s？?！!。.]*$)|\b(?:eat|food|meal|breakfast|brunch|lunch|dinner|coffee|drinks?|restaurants?|cafeteria|canteen|hungry)\b/i],
  ['library', /圖書館|圖館|館藏|借書|還書|找書|續借|自習|讀書|唸書|念書|k書|\blibrar(?:y|ies)\b|\bstudy\b/i],
  ['bus', /公車|巴士|客運|接駁|車站|高鐵|火車|台鐵|臺鐵|捷運|搭車|坐車|班次|班車|校車|交通車|末班|首班|發車|(?:幾點|什麼時候|何時|還)有車|到站|通勤|回家|\b(?:bus|buses|shuttle|train|hsr|mrt)\b/i],
  ['events', /活動|社團|講座|演講|比賽|展覽|工作坊|營隊|市集/],
  ['announcements', /公告|最新消息|停課|放假|校曆|行事曆|期中考|期末考|考試週|開學|寒假|暑假|春假|連假|補假|補課|校慶|畢業典禮|加退選|選課/],
  ['school', new RegExp(`電話|地址|校址|官網|網站|聯絡方式|怎麼聯絡|${LOST_CARD.source}`)],
  ['help', /你(?:會|能|可以)(?:做|幫我?)?(?:什麼|甚麼)|(?:能|可以)(?:問|做)(?:什麼|甚麼)|怎麼用|有(?:什麼|哪些)功能|使用說明|what can (?:you|i) (?:do|ask)|how (?:do i use this|can you help)/i],
];

const GREETING = /^(?:嗨|哈囉|你好|您好|hi|hello|hey|安安|早安|午安|晚安|在嗎)[\s!！~～,，。.]*$/i;
const THANKS = /^(?:好的?[,，\s]*)?(?:謝謝你?|感謝|謝啦|謝了|感恩|3q|thanks?(?: you)?|thank you|thx|ty)[\s!！~～,，。.]*$/i;

/** The visitor is closing the exchange, not asking anything. */
export function isThanks(question: string): boolean {
  return THANKS.test(normalize(question));
}
const LOCATING = /在哪|哪裡|哪裏|哪邊|怎麼走|位置|地圖|幾樓|怎麼去|怎麼到|如何(?:去|到|前往)|\bwhere\b|\bhow (?:do i|can i|to) get\b/i;
const TRAVEL = /怎麼(?:去|到|搭|坐)|如何(?:去|到|前往)|\bhow (?:do i|can i|to) get\b/i;
const EATING = /吃|喝|菜單|便當|賣什麼|餓|\b(?:eat|drink|food|menu|hungry)\b/i;
const CLAUSE_END = /[，。！？、；,.!?;]/;
/** Topics whose own answer says where to go. */
const OWN_LOCATION: ReadonlySet<GuideTopic> = new Set(['dining', 'library', 'bus']);
/** A kind of place on campus, as opposed to a bare "哪裡有" that continues the previous clause. */
const SOMEWHERE = /教室|大樓|館|中心|宿舍|廁所|洗手間|停車|辦公室|校門|操場|球場|地圖/;

function normalize(question: string): string {
  return question.normalize('NFKC').trim();
}

/**
 * Topics a visitor is asking about, in the order they appear. Detection is
 * deliberately literal: an unknown question falls back to service shortcuts
 * instead of a guessed answer.
 */
export function detectGuideTopics(question: string, schoolId: string | null): GuideTopic[] {
  const text = normalize(question);
  if (!text) return [];
  if (GREETING.test(text)) return ['greeting'];
  const hits: Array<{ topic: GuideTopic; at: number }> = [];
  for (const [topic, pattern] of RULES) {
    const match = pattern.exec(text);
    if (match) hits.push({ topic, at: match.index });
  }
  const has = (topic: GuideTopic) => hits.some((hit) => hit.topic === topic);
  const places = findCampusPlaces(text, schoolId);
  const locating = LOCATING.exec(text);
  const onlyLibrary = places.length > 0 && places.every((place) => place.id === 'pu-library');
  if (places.length && !(onlyLibrary && has('library'))) {
    // "宜園餐廳在哪" asks for a place, not for every shop on campus.
    if (locating && !EATING.test(text)) {
      const dining = hits.findIndex((hit) => hit.topic === 'dining');
      if (dining >= 0) hits.splice(dining, 1);
    }
    hits.push({ topic: 'place', at: locating?.index ?? 0 });
  } else if (locating && !has('dining') && !has('library') && !has('bus')) {
    // No known place was named: leaving campus is a bus question, the rest is a map search.
    hits.push({ topic: TRAVEL.test(text) && !/教室|大樓|樓/.test(text) ? 'bus' : 'place', at: locating.index });
  } else if (locating) {
    // Food, the library and buses answer their own "在哪". A separate clause that names
    // somewhere else ("我要借書。教室在哪裡？") is a second question, for the map.
    let offset = 0;
    for (const clause of text.split(CLAUSE_END)) {
      const asks = LOCATING.exec(clause);
      if (asks && SOMEWHERE.test(clause) && !RULES.some(([topic, names]) => OWN_LOCATION.has(topic) && names.test(clause))) {
        hits.push({ topic: 'place', at: offset + asks.index });
        break;
      }
      offset += clause.length + 1;
    }
  }
  return hits
    .sort((a, b) => a.at - b.at)
    .map((hit) => hit.topic)
    .filter((topic, index, all) => all.indexOf(topic) === index)
    .slice(0, 3);
}

/** One clause both names the topic and asks where it is or how to get there. */
export function asksWhere(question: string, topic: GuideTopic): boolean {
  const names = RULES.find(([name]) => name === topic)?.[1];
  return names !== undefined &&
    normalize(question).split(CLAUSE_END).some((clause) => LOCATING.test(clause) && names.test(clause));
}

/** Topics that cannot be answered without knowing the campus. */
export function topicNeedsSchool(topic: GuideTopic): boolean {
  return topic !== 'private' && topic !== 'help' && topic !== 'greeting';
}
