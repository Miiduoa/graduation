import { sha256 } from 'js-sha256';
import {
  agentCompareCodeUnits,
  agentPlainText,
  agentSignalEnd,
  type AgentSignal,
  type AgentSignalDomain,
  type AgentWorld,
} from './agentPerception';
import { agentOnlyAboutTelling, agentTellingTail, agentToldByOthers } from './agentReminders';

/**
 * Standing instructions: "幫我留意獎學金的公告", "實習有消息跟我說".
 *
 * A watch is a plain keyword rule the user can read back and delete. It only
 * matches items the assistant can already see for this account and campus; it
 * never searches on its own and never widens access.
 */
export type AgentWatch = {
  id: string;
  /** What the user asked for, in their own words. */
  text: string;
  /** Any one of these appearing in an item is a match. Empty: everything in `domains`. */
  terms: string[];
  /** Empty: every domain. */
  domains: AgentSignalDomain[];
  createdAt: number;
  /** Items already reported for this watch: signal id → version. */
  reported: Record<string, string>;
  lastHitAt: number | null;
};

export const AGENT_WATCH_MAX = 20;
export const AGENT_WATCH_MAX_TERMS = 5;
const REPORTED_MAX = 200;

const DOMAIN_HINTS: ReadonlyArray<readonly [RegExp, readonly AgentSignalDomain[]]> = [
  [/公告|消息|新聞|佈告|布告|announcement|news/iu, ['announcement']],
  [/作業|報告|小考|測驗|考試|繳交|homework|assignment|quiz/iu, ['coursework']],
  [/成績|分數|回饋|評分|grade|score|feedback/iu, ['feedback']],
  [/活動|講座|工作坊|比賽|競賽|徵才|說明會|event|workshop/iu, ['event', 'calendar', 'announcement']],
  [/訂單|餐點|取餐|order/iu, ['order']],
  [/通知|notification/iu, ['notification']],
  [/借書|還書|館藏|預約書|圖書館|library/iu, ['library']],
  [/失物|遺失|招領|lost/iu, ['lostfound']],
  [/公車|校車|班次|bus/iu, ['transit']],
];

/** Words that describe the kind of item, not the topic the user cares about. */
const GENERIC = /^(?:新|最新|任何|所有|全部|相關|有關|關於|的|有|之|一下|訊息|消息|公告|新聞|通知|更新|動態|資訊|作業|活動|東西|事情|事|內容|清單|列表|項目|我的|問題|時間|需要|結果|進度|狀況|情況|記得|變化|變動|改變|new|any|all|about|the|latest|recent|important|upcoming|some|more|other|news|updates?|announcements?|events?|changes?|openings?|opportunit(?:y|ies)|postings?|posts?|info|information|details?|stuff|things?)+$/iu;
/**
 * A time or condition makes this a reminder, not a keyword watch. "考完試再告訴我" and
 * "下課後告訴我" wait for a moment, not for an item to appear.
 */
const CONDITIONAL = /今天|明天|後天|今晚|明早|下週|下周|下星期|下禮拜|這週|這周|本週|[0-9０-９]+\s*[點时時:：分]|之前|以前|到期|截止前|快要|開始前|幾點|的時候|(?:做|考|寫|忙|弄|吃|讀|聽)完(?![整善備全美])|(?:下課|放學|到家|回家)了?$|(?:之後|以後|後)$|^(?:等等|等一下|待會|晚點|晚一點)|(?:有空|沒事|沒課|有時間)$/u;
/**
 * "晚上的活動" / "下個月的活動" scope a watch to a time the engine cannot filter on; keeping
 * "晚上" as the term would match any item that merely mentions the evening.
 */
const TIME_SCOPED = /^(?:早上|上午|中午|下午|傍晚|晚上|半夜|凌晨|週末|周末|今年|明年|去年|這學期|下學期|本學期|上學期|下個?月|這個?月|本月|上個?月|月底|月初|年底)(?:的|$)/u;
/**
 * Topics that are about the conversation itself ("謝謝你", "等你查好", "不懂的地方"),
 * or a bare state ("好了", "到了", "想到"), never something to match items on.
 */
const NOT_A_TOPIC = /(?<!迷)你|妳|您|(?:找|叫|等|輪到|換|問|幫|讓)我|沒有?人|無人|不$|不懂|不清楚|不知道|不確定|疑問|[?？]|^(?:想到|看到|查好|弄好|做好|好|到|出來|公布|公佈|開放|更新|出現|可以|結束|開始|完成|搞定|時間到|快到|到站|忘記|忘掉|忘|偷偷|悄悄|私下|老實|坦白|誠實)了?$|^(?:安全|身體|健康|休息|保暖|作息|飲食)$/u;
/** English references to the conversation ("it", "your day") name nothing to match items on. */
const NOT_A_TOPIC_EN = /^(?:it|that|this|these|those|them|him|her|me|everything|anything|something|nothing|what .*|how .*)$|\b(?:you|your|yours|yourself)\b/iu;
/** Kinds of item named on their own; a watch phrased with one of them is about that kind. */
const KIND_WORD = /公告|消息|通知|新聞|動態|資訊|訊息/u;
const TELL_ME = /(?:跟我說|告訴我|通知我|提醒我|叫我|讓我知道)/u;
/** Courtesy and sentence-final particles that are not part of the request's topic. */
const COURTESY_TAIL = /[，,。.!！~～\s]*(?:謝謝(?:你|妳|您)?|感謝|多謝|thanks?(?: you)?|thx)[啦喔囉哦!！。.~～\s]*$/iu;
const PARTICLE_TAIL = /(?<=\S)(?:喔|哦|啦|唷|囉|呀)[!！。.~～\s]*$/u;
/** English filler that names the kind of post, not its topic: "internship openings" is about internships. */
const ENGLISH_FILLER = /(?:\s+(?:news|updates?|announcements?|notices?|openings?|opportunit(?:y|ies)|postings?|posts?|info|information|details?|stuff|things?))+$/iu;

function normalize(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
}

function splitTerms(topic: string): string[] {
  const pieces = topic
    // "12/20" is a date, not two topics; "獎學金/實習" is two.
    .split(/[、,，;；|]|[/／](?![0-9０-９])|(?<![0-9０-９])[/／]|\s+(?:and|or)\s+/iu)
    .flatMap((piece) => {
      // "獎學金和實習" names two topics; "和平樓" does not.
      const split = (part: string): string[] => {
        const match = /^(.{2,})(?:和|與|或|以及|還有|跟)(.{2,})$/u.exec(part.trim());
        return match ? [...split(match[1]), match[2]] : [part];
      };
      return split(piece);
    })
    .map((piece) =>
      agentPlainText(piece, 30)
        .replace(/^(?:有關|關於|任何|所有|新的|最新的|新|有)+/u, '')
        .replace(/(?:相關|有關)?(?:的)?(?:最新)?(?:消息|公告|新聞|通知|更新|動態|資訊|訊息|內容)$/u, '')
        // "實習的活動" names the kind after 的; "社團活動" without 的 is the topic itself.
        .replace(/的(?:活動|作業)$/u, '')
        // "獎學金、實習等等": the list's "etc." is not part of the last topic.
        .replace(/等等$/u, '')
        .replace(/的$/u, '')
        .replace(/^(?:(?:any|new|the|all|latest|recent|important|upcoming|some|more|other)\s+)+(?=\S)/iu, '')
        .replace(ENGLISH_FILLER, '')
        .trim(),
    )
    .filter((piece) => piece.length >= 2 && !GENERIC.test(piece));
  return [...new Set(pieces)].slice(0, AGENT_WATCH_MAX_TERMS);
}

/** The end of a topic that says news came, as the second pattern reads it: "實習有消息", "成績公布了", "獎學金的公告". */
const NEWS_TAIL =
  /(?:一)?(?:(?:有|出現|出來|公布|公佈|開放|更新)(?:了|以後|之後|後)?)?(?:新)?(?:的)?(消息|公告|更新|通知|動態)?(?:了)?(?:的話|時)?[，,\s]*$/u;

/**
 * 獎學金有消息跟我說 / 有實習的公告通知我 / 如果有期中考的公告就告訴我.
 * Groups: 1 a condition, 2 "有", 3 the topic, 4 news arriving, 5 the kind of item, 6 the telling verb.
 */
const TOLD =
  /^(?:(如果|要是|只要|一旦)|以後|之後)?(一有|有)?(.+?)(?:一)?((?:有|出現|出來|公布|公佈|開放|更新)(?:了|以後|之後|後)?)?(?:新)?(?:的)?(消息|公告|更新|通知|動態)?(?:了)?(?:的話|時)?[，,\s]*(?:就|再|請|馬上|立刻|記得)?(跟我說|告訴我|通知我|提醒我|叫我|讓我知道)(?:一聲|一下)?[。.!！\s]*$/u;

const ADD_PATTERNS: readonly RegExp[] = [
  // 幫我留意獎學金的公告 / 請持續關注實習消息，有的話跟我說
  /^(?:請|麻煩)?(?:你)?(?:幫我|替我|幫忙|可以幫我|能幫我|可不可以幫我|能不能幫我)?(?:持續|繼續|一直|多|隨時)?(?:留意|注意|盯著|盯|關注|追蹤|監看|看著|keep an eye (?:out )?(?:on|for)|watch (?:out )?for)(?:一下|著)?(?:看看)?(?:有沒有|是否有|有無)?(.+?)(?:[，,。.!！\s]*(?:有|一有|如果有)?(?:的話|消息|更新|新的)?(?:就|再|請|馬上|立刻)?(?:跟我說|告訴我|通知我|提醒我|叫我|讓我知道)(?:一聲|一下)?)?[。.!！\s]*$/iu,
  TOLD,
  // "tell me about X" asks for an answer now; only "tell me when/if there is X" waits.
  /^(?:please\s+)?(?:(?:let me know|notify me|alert me)\s+(?:about|of)|(?:let me know|notify me|tell me|alert me)\s+(?:when there(?:'s| is| are)(?: any)?(?: news (?:on|about))?|if there(?:'s| is| are)(?: any)?))\s+(.+?)[.!\s]*$/iu,
];

export type AgentWatchRequest = { text: string; terms: string[]; domains: AgentSignalDomain[] };

/**
 * Understand a request to keep watching for something. Returns null when the
 * sentence is a question, a timed reminder, or names nothing to match on.
 */
export function parseAgentWatchRequest(input: string): AgentWatchRequest | null {
  let text = agentPlainText(input, 120);
  if (text.length < 4 || text.length > 80) return null;
  // "幫我留意獎學金，謝謝" / "有獎學金就告訴我喔": the courtesy is not part of the topic.
  text = text.replace(COURTESY_TAIL, '').replace(PARTICLE_TAIL, '').trim();
  if (text.length < 4) return null;
  if (/什麼|哪些|哪裡|怎麼|多少|幾個|(?<![無])誰/u.test(text)) return null;
  // "可以幫我留意…嗎" is a polite request, not a question about the watch list.
  const polite = /^(?:請|麻煩)?(?:你)?(?:可以|能|可不可以|能不能)(?:幫我|替我)(?:持續|繼續|一直|多|隨時)?(?:留意|注意|盯著|盯|關注|追蹤)/u;
  const asked = /\s*(?:嗎|呢)?[?？]?[。.!！\s]*$/u;
  if (/[?？]$|嗎[。.!！\s]*$/u.test(text)) {
    if (!polite.test(text)) return null;
    text = text.replace(asked, '');
  }
  if (/^(?:不用|不必|別|不要|停止|取消|別再|不要再)/u.test(text)) return null;
  // "請注意安全" / "多注意身體" is advice to the listener, not a request to watch. Without
  // 幫我 or a tell-me tail, 注意 counts only when it names a kind of item (注意停水的公告).
  if (
    /^(?:請|麻煩)?(?:你)?(?:要)?(?:持續|繼續|一直|多|隨時)?注意/u.test(text) &&
    !TELL_ME.test(text) &&
    !KIND_WORD.test(text)
  )
    return null;
  for (const pattern of ADD_PATTERNS) {
    const match = pattern.exec(text);
    if (!match) continue;
    const told = pattern === TOLD;
    let topic = (told ? match[3] : match[1]).trim();
    let kind = (told && match[5]) || '';
    const tell = told ? match[6] : '';
    // Whether the sentence itself says there is news to wait for ("有…", "…出來", "…的公告", "只要…").
    let marked = told && !!(match[1] || match[2] || match[4] || kind);
    if (told) {
      // "老師有跟我說" / "獎學金有通知我": 有 right before the verb says the telling already happened.
      if (/有(?:跟我說|告訴我|通知我|提醒我|叫我|讓我知道)(?:一聲|一下)?[。.!！\s]*$/u.test(text)) return null;
      // "特別提醒我" / "到時候記得提醒我" / "提前一天告訴我" say how or when to tell, not what to look for.
      if (agentOnlyAboutTelling(topic)) return null;
      const telling = agentTellingTail(topic);
      if (telling.tail) {
        // "考試到時候提醒我" / "報告要提前提醒我" name a moment or a manner, which makes them reminders.
        if (telling.moment) return null;
        // The 也 of "獎學金公告也告訴我" is emphasis: what is before it is read again without it.
        const news = NEWS_TAIL.exec(telling.head);
        topic = telling.head.slice(0, news?.index ?? telling.head.length).trim();
        kind = kind || news?.[1] || '';
        marked = marked || !!news?.[0].trim();
      }
    }
    if (!topic || CONDITIONAL.test(topic) || TIME_SCOPED.test(topic) || NOT_A_TOPIC.test(topic) || NOT_A_TOPIC_EN.test(topic))
      return null;
    // "老師告訴我" / "學長有跟我說" say who told the user, and "老師說有獎學金再告訴我" quotes them: none asks for a watch.
    if (told && agentToldByOthers(topic, marked)) return null;
    // "吃飯叫我" / "還書提醒我" / "作業要交提醒我" ask to be called or reminded, at a moment the assistant
    // may not even be able to see. 叫我 and 提醒我 report news only when the sentence says there is some
    // ("成績出來叫我", "有實習的公告提醒我", "只要停課就提醒我").
    if ((tell === '叫我' || tell === '提醒我') && !marked) return null;
    // "提醒我明天交作業" / "告訴我今天有什麼課" are not watches.
    if (/^(?:我|你|他|她|它|這|那|怎|為何|為什麼|是否|要不要|該不該)/u.test(topic)) return null;
    const domains = [
      ...new Set(
        DOMAIN_HINTS.flatMap(([hint, hinted]) => (hint.test(`${topic}${kind}`) ? hinted : [])),
      ),
    ] as AgentSignalDomain[];
    const terms = splitTerms(topic);
    if (!terms.length && !domains.length) return null;
    return { text, terms, domains };
  }
  return null;
}

export function createAgentWatch(request: AgentWatchRequest, now: number): AgentWatch {
  return {
    id: `watch_${sha256(JSON.stringify([request.terms, request.domains, request.text])).slice(0, 16)}`,
    text: agentPlainText(request.text, 80),
    terms: request.terms.map((term) => agentPlainText(term, 30)).filter(Boolean).slice(0, AGENT_WATCH_MAX_TERMS),
    domains: [...new Set(request.domains)],
    createdAt: Math.trunc(now),
    reported: {},
    lastHitAt: null,
  };
}

/** A short, honest description of what the watch will and will not catch. */
export function describeAgentWatch(watch: Pick<AgentWatch, 'terms' | 'domains'>): string {
  const names: Partial<Record<AgentSignalDomain, string>> = {
    announcement: '公告',
    coursework: '作業與測驗',
    feedback: '成績回饋',
    event: '活動',
    calendar: '行程',
    order: '訂單',
    notification: '通知',
    library: '圖書館',
    lostfound: '失物招領',
    transit: '交通',
    class: '課表',
  };
  const where = watch.domains.length
    ? [...new Set(watch.domains.map((domain) => names[domain] ?? '').filter(Boolean))].join('、')
    : '公告、作業、活動與通知';
  return watch.terms.length
    ? `${where}裡提到「${watch.terms.join('」或「')}」的新項目`
    : `新的${where}`;
}

function termMatches(haystack: string, term: string): boolean {
  const needle = normalize(term);
  if (!needle) return false;
  // Short Latin terms need a word boundary: "ai" must not match "email".
  if (/^[a-z0-9]{1,3}$/u.test(needle)) return new RegExp(`(?:^|[^a-z0-9])${needle}(?:[^a-z0-9]|$)`, 'u').test(haystack);
  return haystack.includes(needle);
}

export function agentWatchMatches(watch: AgentWatch, signal: AgentSignal): boolean {
  if (watch.domains.length && !watch.domains.includes(signal.domain)) return false;
  // The timetable, personal calendar and follow-ups are the user's own entries, never news
  // to them, even when a hint such as 活動 brought 'calendar' into the watch's domains.
  const ownKind = signal.domain === 'class' || signal.domain === 'calendar' || signal.domain === 'followup';
  if (ownKind && signal.origin === 'device') return false;
  // A school calendar seen by the server is news only to a watch that asked for that domain.
  if (ownKind && !watch.domains.length) return false;
  if (!watch.terms.length) return true;
  const haystack = [signal.title, signal.context, signal.detail, signal.place]
    .map((part) => part.normalize('NFKC').toLowerCase())
    .join(' \u0000 ');
  const compact = haystack.replace(/\s+/gu, '');
  return watch.terms.some((term) => termMatches(haystack, term) || termMatches(compact, term));
}

export type AgentWatchHit = { watch: AgentWatch; signal: AgentSignal };

function relevant(signal: AgentSignal, now: number): boolean {
  if (signal.state === 'done' || signal.state === 'cancelled') return false;
  // Scheduled items stop mattering when they end.
  if (signal.startsAt !== null || signal.dueAt !== null) {
    const end = agentSignalEnd(signal);
    return end === null || end > now;
  }
  // A feed item with its own end (a registration window) is over when that end passes,
  // however recently it was published. An end before publication is contradictory feed
  // data (e.g. a 1970 placeholder); it must not hide a fresh item, so publication decides.
  if (signal.endsAt !== null && (signal.publishedAt === null || signal.endsAt >= signal.publishedAt))
    return signal.endsAt > now;
  // Other feed items stay current for two weeks after publication.
  return signal.publishedAt === null || now - signal.publishedAt < 14 * 24 * 60 * 60_000;
}

function evidenceTime(signal: AgentSignal): number {
  return signal.publishedAt ?? signal.startsAt ?? signal.dueAt ?? 0;
}

/** Everything a watch currently matches, newest evidence first. */
export function currentAgentWatchMatches(watch: AgentWatch, world: AgentWorld, now: number): AgentSignal[] {
  return world.signals
    .filter((signal) => relevant(signal, now) && agentWatchMatches(watch, signal))
    .sort(
      (a, b) =>
        evidenceTime(b) - evidenceTime(a) ||
        // Code units, not localeCompare: the order must not depend on the device's ICU data.
        agentCompareCodeUnits(a.id, b.id),
    );
}

/** Matches not yet reported to the user (new items, or items whose content changed). */
export function pendingAgentWatchHits(watches: readonly AgentWatch[], world: AgentWorld, now: number): AgentWatchHit[] {
  return watches.flatMap((watch) =>
    currentAgentWatchMatches(watch, world, now)
      // The reported map holds REPORTED_MAX items. Offering more than that would evict
      // what was just reported and announce it again on the next pass, forever.
      .slice(0, REPORTED_MAX)
      .filter((signal) => watch.reported[signal.id] !== signal.version)
      .map((signal) => ({ watch, signal })),
  );
}

/** Record that these items were shown, so one item is announced once per version. */
export function markAgentWatchReported(watch: AgentWatch, signals: readonly AgentSignal[], now: number): AgentWatch {
  if (!signals.length) return watch;
  // One entry per id (the last version given), oldest evidence first, so that when a batch
  // is larger than the cap the newest items are the ones kept: they are the ones
  // pendingAgentWatchHits offers, and dropping them would announce them again.
  const latest = new Map<string, { signal: AgentSignal; index: number }>();
  signals.forEach((signal, index) => latest.set(signal.id, { signal, index }));
  const batch = [...latest.values()]
    .sort((a, b) => evidenceTime(a.signal) - evidenceTime(b.signal) || a.index - b.index)
    .map(({ signal }) => [signal.id, signal.version] as const);
  // A re-reported item moves to the end, so the cap drops the oldest report first.
  const entries = [...Object.entries(watch.reported).filter(([id]) => !latest.has(id)), ...batch];
  return {
    ...watch,
    reported: Object.fromEntries(entries.slice(-REPORTED_MAX)),
    lastHitAt: Math.trunc(now),
  };
}

/** Add a watch, replacing one with the same meaning. Null when the list is full. */
export function addAgentWatch(watches: readonly AgentWatch[], watch: AgentWatch): AgentWatch[] | null {
  const same = (item: AgentWatch) =>
    item.id === watch.id ||
    (JSON.stringify([...item.terms].sort()) === JSON.stringify([...watch.terms].sort()) &&
      JSON.stringify([...item.domains].sort()) === JSON.stringify([...watch.domains].sort()));
  const rest = watches.filter((item) => !same(item));
  if (rest.length >= AGENT_WATCH_MAX) return null;
  return [...rest, watch];
}

/**
 * `unnamed`: the sentence says to stop watching without saying what ("不用再留意了"). With one watch it
 * can only mean that one; with several it is asked which, and nothing is removed.
 * `aside`: what another clause of such a sentence says, when it is more than a reason ("獎學金找到了，不用
 * 再留意了"). The watch it names is the one meant; when it names something that is not watched, none is.
 * `whole`: the topic with the 吧 the sentence ended in ("取消留意爵士吧"). A watch of that very name is the
 * one meant; only without one is the 吧 tone.
 * `kept`: what the sentence says is still to be watched ("除了實習，不用再留意了", "不用留意了，只留實習",
 * "除了實習以外都不用留意了"). With `unnamed`, which of the others are to go is not said, so none does,
 * whatever is on the list; only a watch that goes by the very words said (`topic`) is the one named. Beside a
 * topic of its own ("不用留意獎學金了，實習還是要"), the topic alone goes.
 */
export type AgentWatchRemoval = { all: true } | { all: false; topic: string; unnamed?: true; aside?: string; whole?: string; kept?: string };

/** A kind of item named on its own in a removal: "公告" / "活動" / "news". */
const REMOVABLE_KIND = /^(?:消息|公告|通知|新聞|更新|活動|講座|作業|成績|訂單|announcements?|news|notifications?|events?)$/iu;

const WATCH_REMOVAL_LEAD = '(?:請|麻煩)?(?:你)?(?:幫我)?';
const WATCH_REMOVAL_VERB = '(?:取消|刪掉|刪除|移除|清除|清掉|清空)(?:掉)?';
const WATCH_NOUN = '留意(?:項目|清單|列表)?';
const WATCH_EACH = '(?:都|全部|全都|通通|統統)';
/** 取消獎學金的留意 / 取消所有留意 / 清空留意清單: 留意 as the thing kept, named after the verb. */
const WATCH_NAMED_AFTER = new RegExp(`^${WATCH_REMOVAL_LEAD}${WATCH_REMOVAL_VERB}(.+?)(?:的)?${WATCH_NOUN}(?:吧)?[。.!！\\s]*$`, 'u');
const WATCH_LIST_AFTER = new RegExp(
  `^${WATCH_REMOVAL_LEAD}(?:(?:清空|清除|清掉)(?:掉)?${WATCH_NOUN}|(?:取消|刪掉|刪除|移除)(?:掉)?留意(?:清單|列表))(?:吧)?[。.!！\\s]*$`,
  'u',
);
/** 把留意清單清空: the list itself, so everything on it. */
const WATCH_LIST_BEFORE = new RegExp(`^${WATCH_REMOVAL_LEAD}把留意(?:清單|列表)${WATCH_EACH}?${WATCH_REMOVAL_VERB}(?:吧)?[。.!！\\s]*$`, 'u');
/** 把獎學金的留意取消 / 把所有留意都刪除 / 所有留意都取消: named before the verb. */
const WATCH_NAMED_BEFORE = new RegExp(`^${WATCH_REMOVAL_LEAD}把(.*?)(?:的)?${WATCH_NOUN}(${WATCH_EACH})?${WATCH_REMOVAL_VERB}(?:吧)?[。.!！\\s]*$`, 'u');
const WATCH_ALL_BEFORE = new RegExp(
  `^${WATCH_REMOVAL_LEAD}(?:(?:全部|所有|每一個|一切)(?:的)?${WATCH_NOUN}${WATCH_EACH}?|${WATCH_NOUN}${WATCH_EACH})${WATCH_REMOVAL_VERB}(?:吧)?[。.!！\\s]*$`,
  'u',
);
const WATCH_EVERYTHING = /^(?:(?:全部|所有|任何(?:東西|事)?|everything|all|這些|那些)(?:的?(?:東西|事情|項目))?(?:都|也)?|都|全都|通通|統統)$/iu;

/** The watch named by a removal that uses 留意 as a noun; undefined when the sentence is not one. */
function nominalWatchRemoval(text: string): AgentWatchRemoval | null | undefined {
  if (WATCH_ALL_BEFORE.test(text) || WATCH_LIST_AFTER.test(text) || WATCH_LIST_BEFORE.test(text)) return { all: true };
  const before = WATCH_NAMED_BEFORE.exec(text);
  const named = (before ?? WATCH_NAMED_AFTER.exec(text))?.[1];
  if (named === undefined) return undefined;
  const topic = named.trim().replace(/^(?:有關|關於)/u, '').replace(/的$/u, '').trim();
  if (WATCH_EVERYTHING.test(topic) || (!topic && before?.[2])) return { all: true };
  // "把留意取消" names nothing: it can only mean the one watch there is.
  if (!topic) return before ? { all: false, topic: '', unnamed: true } : null;
  // "取消實習以外的留意" / "把除了實習以外的留意都刪掉": what is named is what stays.
  if (TOPIC_KEEPS.test(topic)) return { all: false, topic, unnamed: true, kept: topic };
  // "老師把獎學金的留意取消" is not said to the assistant.
  return !/[把被讓]/u.test(topic) ? { all: false, topic } : null;
}

/**
 * "我已經找到了" / "找到了" / "不需要了" / "沒關係": a clause beside "不用留意了" that says why and names
 * nothing. Anything else in that place may name what is meant ("獎學金找到了"), or something else entirely.
 */
const ASIDE_NAMES_NOTHING = new RegExp(
  '^(?:因為|反正)?(?:我們?|你|妳|它|他|她|這個?|那個?)?(?:已經|都|早就|剛剛?|剛才|現在|目前|暫時|也|就|先|自己)*' +
    '(?:找到|看到|知道|收到|拿到|查到|問到|申請到|報名|報到|買到|訂到|搶到|搞定|處理好|解決|弄好|用不到|不需要|不用|不必|不想要?|不要|沒差|沒關係|沒事|夠|好|可以|有|結束|過)?' +
    '(?:了|啦|囉|喔|哦|吧|的)*$',
  'u',
);

/**
 * A clause beside "不用留意了" that says what stays. It opens by setting something apart ("除了實習", "只留實習",
 * "不過獎學金還是要", "但實習要繼續") or closes on keeping it ("實習還是要留意", "留下獎學金就好", "實習留著").
 * The same characters inside a name are not that: 但丁, 繼續教育, 只有今天的優惠.
 */
const KEEP_OPENS = /^(?:除了|但是|但(?!丁)|不過|可是|只是|只留|只剩|只(?:要|有|想|需要)?(?:留意|注意|關注|追蹤|盯))/u;
const KEEP_CLOSES = new RegExp(
  '(?:(?:還是要|還要|仍然?要|也要|要繼續|要留著?|要保留|繼續|照舊|留著|留下|保留|別取消|不要取消|不能取消|別刪|不要刪)(?:留意|注意|關注|追蹤|盯著?)?' +
    '|就好|就行|就可以|就夠|即可|(?:以外|之外|除外)(?:的)?(?:其他|其它|其餘|別的)?(?:的)?(?:都|全部|全都)?)(?:了|喔|哦|啦|囉|吧)*$',
  'u',
);
const keeps = (clause: string) => KEEP_OPENS.test(clause) || KEEP_CLOSES.test(clause);
/** What is named in place of a watch, when it says what stays: "除了實習以外都", "實習以外". */
const TOPIC_KEEPS = /^除了|(?:以外|之外|除外)(?:的)?(?:其他|其它|其餘|別的)?(?:的)?(?:都|全部|全都)?$/u;
/** "其他" / "其他的都" / "別的留意": the rest, whatever that is. It names none of them. */
const THE_REST = /^(?:其他|其它|其餘|別的|剩下)(?:的)?(?:留意)?(?:項目)?(?:都|全部|全都|通通|統統)?$/u;

/** 不用再留意獎學金了 / 取消留意實習 / 全部都不用留意了 / 取消獎學金的留意 / 把所有留意都刪除 */
export function parseAgentWatchRemoval(input: string): AgentWatchRemoval | null {
  const said = agentPlainText(input, 120)
    .replace(/[。.!！~～\s]+$/u, '')
    // "不用留意了，謝謝" / "好，不用留意了": thanks and a word of acknowledgement are not what was being watched.
    .replace(/[，,、\s]*(?:謝謝(?:你|妳|您)?|謝啦|謝了|感謝|感恩|thanks|thx)$/iu, '');
  // A closing particle is tone ("取消留意獎學金吧"); "酒吧" and "網吧" are places.
  const toneless = said.replace(/(?<=\S)(?:喔|哦|啦|囉|唷|(?<![酒網貼氧書水琴])吧)+$/u, '');
  const removal = readWatchRemoval(toneless);
  // "取消留意爵士吧" may name a 爵士吧: the name as it was said is kept beside the topic.
  if (removal && removal.all !== true && removal.unnamed !== true && said === `${toneless}吧`) {
    const full = readWatchRemoval(said);
    if (full && full.all !== true && full.unnamed !== true && full.topic === `${removal.topic}吧`) return { ...removal, whole: full.topic };
  }
  return removal;
}

/** A removal read from a sentence whose thanks and closing tone are already taken off. */
function readWatchRemoval(said: string): AgentWatchRemoval | null {
  const text = said
    .replace(/^(?:好的?|好喔|好啊|好啦|好吧|好了|嗯+|ok(?:ay)?|那就?|算了(?:吧|啦)?)[，,、\s]+/iu, '')
    // "那就不用留意獎學金了" / "好啦不用留意了" / "算了不用留意了": said to settle it, with no pause after.
    .replace(/^(?:那就?|那麼|好啦|好吧|好了|好的|算了(?:吧|啦)?)(?=不用|不必|別|不要|停止|取消|把)/u, '');
  if (!text || text.length > 80) return null;
  const nominal = nominalWatchRemoval(text);
  if (nominal !== undefined) return nominal;
  const verbFirst =
    /^(?:請|麻煩)?(?:你)?(?:可以)?(?:不用|不必|別|不要|停止|取消|別再|不要再|不用再|不必再)(?:再)?(?:幫我)?(?:繼續)?(?:留意|注意|盯著|盯|關注|追蹤|監看)(?:了)?(.*?)(?:了|囉|啦)?[。.!！\s]*$/u.exec(
      text,
    );
  const topicFirst = verbFirst
    ? null
    : /^(.+?)(?:的(?:消息|公告|通知))?(?:不用|不必|別|不要)(?:再)?(?:幫我)?(?:留意|注意|盯著|盯|關注|追蹤)(?:了|囉|啦)?[。.!！\s]*$/u.exec(text);
  const match =
    verbFirst ??
    topicFirst ??
    /^(?:please\s+)?(?:stop (?:watching|tracking)(?: for)?|take)\s+(.+?)(?:\s+off (?:the|my) list)?[.!\s]*$/iu.exec(text);
  if (!match) return null;
  // "不用留意了，我已經找到了" / "找到了，不用再留意了": the other clause says why, not which watch. When it
  // says more ("獎學金找到了，不用再留意了"), what it says is kept: it may name the watch, or something else.
  if ((verbFirst && /^[，,、]/u.test(match[1].trim())) || (topicFirst && /[，,、]$/u.test(match[1].trim()))) {
    const aside = match[1].replace(/^[，,、\s]+|[，,、\s]+$/gu, '');
    if (ASIDE_NAMES_NOTHING.test(aside)) return { all: false, topic: '', unnamed: true };
    // What it names is to be kept, not removed: "除了實習，不用再留意了".
    return keeps(aside) ? { all: false, topic: '', unnamed: true, kept: aside } : { all: false, topic: '', unnamed: true, aside };
  }
  const stating = match[1].trim();
  // "不用留意獎學金了，實習還是要" / "實習還是要，獎學金不用留意了": the clause that says what stays is not part
  // of what goes.
  const clauses = stating.split(/[，,；;]+/u).map((clause) => clause.trim()).filter(Boolean);
  const staying = clauses.length > 1 ? clauses.filter(keeps) : [];
  const going = staying.length
    ? clauses
        .filter((clause) => !keeps(clause))
        .map((clause) => clause.replace(/(?:了|囉|啦)$/u, ''))
        // "除了實習之外，其他都不用留意了": "the rest" names none of them.
        .filter((clause) => !THE_REST.test(clause))
    : [];
  const stated = going.length ? going.join('、') : stating;
  const named = stated.replace(/^(?:有關|關於)/u, '').replace(/^(?:相關)?的?|的$/gu, '').trim();
  const topic = named
    .replace(/(?:相關)?(?:的)?(?:消息|公告|通知|新聞|更新)$/u, '')
    .replace(/的$/u, '')
    .trim();
  // "除了實習以外都不用留意了" / "不用再留意實習以外的了" / "只留實習，其他不用留意了": what is named is what
  // stays. A watch that goes by those very words ("意料之外") is still the one named.
  if (staying.length && !going.length) return { all: false, topic: '', unnamed: true, kept: stating };
  if (!staying.length && TOPIC_KEEPS.test(named)) return { all: false, topic, unnamed: true, kept: stating };
  const kept = staying.length ? { kept: staying.join('，') } : {};
  // "不用再留意公告了" names a kind of item, not "everything": keep the kind as the topic so
  // only the watches of that kind go, instead of clearing the whole list.
  if (!topic && REMOVABLE_KIND.test(named)) return { all: false, topic: named, ...kept };
  // "全部都不用留意了，實習還是要": not all of them, and which is not said.
  if (WATCH_EVERYTHING.test(topic)) return staying.length ? { all: false, topic: '', unnamed: true, kept: stating } : { all: true };
  // Clearing the list takes the word for it ("全部都不用留意了", "取消所有留意"): a sentence that names nothing does not.
  if (!topic) return { all: false, topic: '', unnamed: true, ...kept };
  return { all: false, topic, ...kept };
}

// Spaced forms keep word edges, so "ai" is found in "ai news" but not in "email".
const spaced = (value: string) => value.normalize('NFKC').toLowerCase();
const contains = (haystack: string, needle: string) => termMatches(spaced(haystack), needle) || termMatches(normalize(haystack), needle);

/** The watches a clause names by a word of their own. */
function watchesNamedIn(watches: readonly AgentWatch[], clause: string): AgentWatch[] {
  return watches.filter((watch) =>
    watch.terms.length
      ? watch.terms.some((term) => normalize(term).length >= 2 && contains(clause, term))
      : normalize(watch.text).length >= 2 && normalize(clause).includes(normalize(watch.text)),
  );
}

/** The watches "除了實習，不用再留意了" says are to stay. Empty when the sentence says no such thing, or names none. */
export function agentWatchesKept(watches: readonly AgentWatch[], removal: AgentWatchRemoval): AgentWatch[] {
  return removal.all !== true && removal.kept ? watchesNamedIn(watches, removal.kept) : [];
}

/** Watches the removal refers to. An unclear topic removes nothing. */
export function agentWatchesMatchingRemoval(watches: readonly AgentWatch[], removal: AgentWatchRemoval): AgentWatch[] {
  if (removal.all === true) return [...watches];
  if (removal.unnamed === true) {
    // "除了實習，不用再留意了" says what stays, not what goes: not even the only watch there is. A watch that
    // goes by the very words said is the one named ("學籍保留，不用留意了", "不用再留意意料之外了").
    if (removal.kept) {
      const whole = [removal.topic, removal.kept].map(normalize).filter((value) => value.length >= 2);
      return watches.filter((watch) => watch.terms.some((term) => whole.includes(normalize(term))));
    }
    const aside = removal.aside;
    if (!aside) return watches.length === 1 ? [...watches] : [];
    // "獎學金找到了，不用再留意了": the one watch the other clause names. One it does not name is never removed
    // for it ("獎學金已經公布了" is not about a watch on 實習), and two named at once are asked about.
    const named = watchesNamedIn(watches, aside);
    return named.length === 1 ? named : [];
  }
  const matching = (said: string): AgentWatch[] => {
    const topic = normalize(said);
    if (topic.length < 2) return [];
    // A bare kind removes the watches confined to exactly the domains that kind stands for:
    // "公告" removes an announcement watch, not an events watch that also covers announcements.
    const kind = REMOVABLE_KIND.test(said.trim()) ? [...new Set(DOMAIN_HINTS.flatMap(([hint, hinted]) => (hint.test(said) ? hinted : [])))] : [];
    const sameDomains = (watch: AgentWatch) =>
      kind.length > 0 &&
      watch.domains.length === kind.length &&
      watch.domains.every((domain) => kind.includes(domain));
    return watches.filter(
      (watch) =>
        sameDomains(watch) ||
        watch.terms.some((term) => contains(term, said) || contains(said, term)) ||
        (!watch.terms.length && normalize(watch.text).includes(topic)),
    );
  };
  if (removal.whole) {
    // "取消留意爵士吧": a watch on 爵士吧 is the one named, and a watch on 爵士音樂節 is not. Only when nothing
    // watched goes by that name is the 吧 the tone of the sentence ("取消留意獎學金吧").
    const whole = normalize(removal.whole);
    const exact = watches.filter((watch) => watch.terms.some((term) => normalize(term) === whole));
    if (exact.length) return exact;
    const holding = watches.filter((watch) => watch.terms.some((term) => contains(term, removal.whole!)));
    if (holding.length) return holding;
  }
  return matching(removal.topic);
}
