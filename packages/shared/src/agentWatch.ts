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
 * "下課後告訴我" wait for a moment, not for an item to appear; so do "下課後十分鐘跟我說一聲" and
 * "上課前半小時通知我", which count a stretch from a class.
 */
const CONDITIONAL = /今天|明天|後天|今晚|明早|下週|下周|下星期|下禮拜|這週|這周|本週|[0-9０-９]+\s*[點时時:：分]|之前|以前|到期|截止前|快要|開始前|幾點|的時候|(?:做|考|寫|忙|弄|吃|讀|聽)完(?![整善備全美])|(?:下課|放學|到家|回家)了?$|(?:之後|以後|後)$|^(?:等等|等一下|待會|晚點|晚一點)|(?:有空|沒事|沒課|有時間)$|上課前$|(?:上課|下課|[上下]完課)(?:之前|以前|前|之後|以後|後)?(?:再過?|過)?(?:大概|大約|約)?[0-9０-９零一二兩两三四五六七八九十半]+\s*個?\s*半?\s*(?:分鐘?|小時?|鐘頭?)?半?(?:左右)?(?:之前|以前|前|之後|以後|後)?$/u;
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

/**
 * Words a name opens with that only say "about", "any", "all" or "new": "關於獎學金", "所有的獎學金", "全部獎學金",
 * "最新的獎學金", "新實習", "有實習". A name that merely begins with the same character keeps it: 新生訓練, 新竹,
 * 新聞系, 有機化學, 有氧舞蹈, 所有權講座.
 */
/**
 * What follows 有 where it is a name's own first character: 有機化學, 有氧舞蹈, 有效期限, 有線電視, 有限公司, 有聲書.
 * "有機會", "有機車位", "有機器人比賽", "有線上課程", "有線性代數" and "有限時優惠" say there is one.
 */
const NAMED_WITH_HAVE =
  '機(?!會|車|器|械|構|關|場|票|位|率|密|智|制|台|臺|長|組|房|師|緣|遇|電(?!子))|氧(?!氣|化)|效(?:期|日期|證件|票)' +
  '|線(?:電視|網路|廣播|電話|電纜|傳輸|耳機)|限(?:公司|元素|責任|合夥)|聲(?:書|讀)|害(?:物|廢|垃圾|氣體|事業)|償(?!還)' +
  '|價證券|獎徵|獎問|獎活|理數|絲分裂|性生殖|神論';
/** "X開放報名" / "X開始申請": X is what the news is about. */
const OPENS_FOR = '(?:開放|開始)(?:報名|申請|登記|預約|選課|加選|購票|訂票|領取)';
const TERM_LEAD = new RegExp(
  '^(?:有關|關於' +
    // How many: "所有的獎學金", "各種獎學金", "每個獎學金". 所有權 is a word of its own.
    '|(?:任何|所有(?!權)|全部|一切|各種|各類|各項|各式(?:各樣)?|每(?:一)?[個項筆則場])(?:的)?' +
    '|(?:最新|新)的|最新' +
    // "新實習" is a new 實習. 新生, 新竹, 新聞, 新創 and the like are names, so 新 goes only before a kind of thing.
    '|新(?=實習|獎學金|助學金|公告|消息|通知|活動|作業|工作|職缺|講座|演講|比賽|競賽|課程|成績|打工|家教|機會|徵才|名額|場次|梯次|班次|展覽|表演|研討會|志工|補助|社團)' +
    // "有實習" says there is one. 有機化學, 有氧舞蹈, 有效期限, 有線電視, 有限公司, 有聲書 are names; 有機會, 有機車,
    // 有線上課程 and 有限時優惠 are not.
    `|有(?!${NAMED_WITH_HAVE}))+`,
  'u',
);
/** "獎學金的所有公告" / "實習相關的最新消息": the kind of item a name closes on, and the words that lead up to it. */
const TERM_KIND_TAIL =
  /(?:相關|有關)?(?:的)?(?:所有|全部|任何|一切|各種|各類|各項)?(?:的)?(?:最新|新)?(?:的)?(?:消息|公告|新聞|通知|更新|動態|資訊|訊息|內容)$/u;

const TERM_OPENS_TAIL = new RegExp(`(?<=.{2})${OPENS_FOR}(?:了)?$`, 'u');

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
        .replace(TERM_LEAD, '')
        .replace(TERM_KIND_TAIL, '')
        // "獎學金開放申請": the news waited for is about 獎學金.
        .replace(TERM_OPENS_TAIL, '')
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
const NEWS_TAIL = new RegExp(
  String.raw`(?:一)?(?:(?:有|出現|出來|公布|公佈|${OPENS_FOR}|開放|更新)(?:了|以後|之後|後)?)?(?:新)?(?:的)?(消息|公告|更新|通知|動態)?(?:了)?(?:的話|時)?[，,\s]*$`,
  'u',
);

/**
 * 獎學金有消息跟我說 / 有實習的公告通知我 / 如果有期中考的公告就告訴我.
 * Groups: 1 a condition, 2 "有", 3 the topic, 4 news arriving, 5 the kind of item, 6 the telling verb.
 */
const TOLD = new RegExp(
  // "有機化學有公告跟我說": the 有 that opens a name is the name's own, and "一有機化學的公告" is 一 before it.
  String.raw`^(?:(如果|要是|只要|一旦)|以後|之後)?(一(?=有(?:${NAMED_WITH_HAVE}))|一有|有(?!關|${NAMED_WITH_HAVE}))?(.+?)(?:一)?((?:有|出現|出來|公布|公佈|${OPENS_FOR}|開放|更新)(?:了|以後|之後|後)?)?(?:新)?(?:的)?(消息|公告|更新|通知|動態)?(?:了)?(?:的話|時)?[，,\s]*(?:就|再|請|馬上|立刻|記得)?(跟我說|告訴我|通知我|提醒我|叫我|讓我知道)(?:一聲|一下)?[。.!！\s]*$`,
  'u',
);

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
 * `every`: the sentence says all of the ones the other clause names go ("獎學金跟實習，都不用留意了"): each watch
 * `aside` names goes, however many they are, and when it names none it is asked which.
 * `whole`: the topic with the 吧 the sentence ended in ("取消留意爵士吧"). A watch of that very name is the
 * one meant; only without one is the 吧 tone. Also the words as they stood before a bare 外 set part of them
 * apart ("除夕外出活動"): a watch that goes by all of them is the one named.
 * `kept`: what the sentence says is still to be watched ("除了實習，不用再留意了", "不用留意了，只留實習",
 * "除了實習以外都不用留意了"). With `unnamed`, which of the others are to go is not said, so none does,
 * whatever is on the list; only a watch that goes by the very words said (`topic`) is the one named. Beside a
 * topic of its own ("不用留意獎學金了，實習還是要"), the topic alone goes.
 * `beside`: what another clause says beside a topic, when it is read neither as what stays nor as what goes
 * ("不用留意獎學金了，實習還在找"). A watch it names is left alone, unless it is the very one the topic names.
 * `rest`: the sentence also says "the rest" go, beside a watch it names and something else it says ("不用留意獎學金
 * 了，實習還是要，其他也不用"). Which those are is not said, so they stay, and are told.
 */
export type AgentWatchRemoval =
  | { all: true }
  | { all: false; topic: string; unnamed?: true; aside?: string; every?: true; whole?: string; kept?: string; beside?: string; rest?: true; reported?: string };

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
    '(?:找到|看到|知道|收到|拿到|查到|問到|申請到|申請好|申請完|報名好|報名完|辦好|辦完|弄完|交了|報名|報到|買到|訂到|搶到|搞定|處理好|解決|弄好|用不到|不需要|不用|不必|不想要?|不要|沒差|沒關係|沒事|夠|好|可以|有|結束|過)?' +
    '(?:了|啦|囉|喔|哦|吧|的)*$',
  'u',
);
/**
 * "謝啦" / "對了" / "已經截止了" / "太麻煩了": thanks, a word said in passing, or why, with nothing in it that
 * could be a watch. "也是" after such a clause follows the one before it.
 */
const SAID_IN_PASSING = new RegExp(
  '^(?:(?:謝謝(?:你|妳|您)?|謝啦|謝了|感謝|感恩|辛苦了|麻煩你了|thanks|thx)' +
    '|(?:喔|哦|啊|欸|嗯)*對了?(?:啦|喔|哦)?|(?:喔|哦|啊|欸|嗯)+|好的?|好喔|好啊|沒錯|是的|就這樣|先這樣' +
    '|(?:因為|反正|畢竟)?(?:已經|都|早就|剛剛?|剛才|現在|目前|也|就|太|很|好|有點|真的|實在)*' +
    '(?:截止|過期|額滿|結束|公布|公佈|錄取|上榜|落榜|放棄|算了|麻煩|晚|遲|貴|遠|累|忙|來不及|沒興趣|沒空|沒時間|沒錢|沒機會|沒希望|沒必要|沒用|沒意義|不重要|不急|不缺|不去|不想去|不考慮|不打算|用不著|無所謂)' +
    '(?:了|啦|囉|喔|哦|吧|的)*)$',
  'iu',
);
/** "申請已經截止了" / "活動取消了": a thing, and only how it stands now. */
const STATUS_REPORTED =
  /^[^\s，,、。]{1,8}?(?:已經|都|早就|也|剛剛?)*(?:截止|額滿|結束|取消|停辦|延期|過期|公布|公佈|放榜|錄取|關閉|下架)(?:了|啦|囉)+$/u;
/** A clause that names no watch: it says why, or nothing at all. */
const namesNothing = (clause: string) => ASIDE_NAMES_NOTHING.test(clause) || SAID_IN_PASSING.test(clause);

/**
 * A clause beside "不用留意了" that says what stays. It opens by setting something apart ("除了實習", "只留實習",
 * "不過獎學金還是要", "但實習要繼續"), after a word that only starts the sentence ("嗯除了實習", "其實除了實習"), or
 * closes on keeping it ("實習還是要留意", "留下獎學金就好", "實習留著").
 * The same characters inside a name are not that: 但丁, 繼續教育, 只有今天的優惠.
 */
const KEEP_OPENS =
  /^(?:嗯+|喔|哦|啊|欸|那就?|其實|就是|我是?說|我的意思是)?[，,、\s]*(?:除了|但是|但(?!丁)|不過|可是|只是|只留|只剩|只(?:要|有|想|需要)?(?:留意|注意|關注|追蹤|盯))/u;
const KEEP_CLOSES = new RegExp(
  '(?:(?:還是要|還要|仍然?要|也要|要繼續|要留著?|要保留|繼續|照舊|留著|留下|保留|(?:還是?|仍然?|也)需要|(?:先)?(?:別|不要|不能|不可以|不用|不必)(?:取消|刪(?:掉|除)?|停掉?|拿掉|移除|動))(?:留意|注意|關注|追蹤|盯著?)?' +
    // "實習還在找" / "實習還沒找到": still wanted, said as how it stands.
    '|(?:還|仍)在(?:找|等)|還沒(?:找到|等到|有(?:消息|結果|下文)|公布|公佈|出來)' +
    '|就好|就行|就可以|就夠|即可|(?:以外|之外|除外)(?:的)?(?:其他|其它|其餘|別的)?(?:的)?(?:都|全部|全都)?)(?:了|喔|哦|啦|囉|吧)*$',
  'u',
);
const APART_TAIL = '(?:的)?(?:其他|其它|其餘|別的)?(?:的)?(?:都|全部|全都)?';
/** 除 as the end of another word: 排除了, 刪除了, 解除了. */
const NOT_REMOVED = '(?<![排解破開切刪消拆廢免去移清扣剔革驅掃摒])';
/**
 * Something set apart wherever the words say so, after whatever opens them: "老師說除了實習", "嗯除了實習",
 * "除實習外".
 */
const KEEP_APART = new RegExp(`${NOT_REMOVED}除了|${NOT_REMOVED}除[^了，,]{1,20}?(?:以外|之外|外)${APART_TAIL}$`, 'u');
/**
 * 不用 / 不要 where they say no. "要不要" and "用不用" ask instead; "不重要不要" and "沒用不用" still say no.
 */
const NOT_NEEDED = '(?:(?<!(?<![沒有使利作費信實應適運])用)不用|不必|(?<!(?<![重需主必想只])要)不要)';
/**
 * A clause that takes a watch away itself, whatever it opens with: "不過實習也不用留意了", "但實習也取消",
 * "實習也不要留著", "實習也是". It keeps nothing. "實習別取消" and "實習不用取消" do keep, and so does a clause
 * that says it may not go ("實習不可以不要").
 */
const CLAUSE_DROPS = new RegExp(
  `(?:(?<!不是|不是說|並非|沒說|沒有說|不可以|不能|不行|不可|不准)(?:${NOT_NEEDED}|(?<!需)不需要|別|甭)(?:再)?(?:繼續)?(?:留意|注意|關注|追蹤|盯著?|留著?|留下|保留|管)?` +
    '|(?<!別|不要|不能|不可以|不用|不必)(?:取消|刪掉|刪除|移除|拿掉|停掉|停止)(?:掉)?(?:留意|注意|關注|追蹤)?' +
    '|也(?:是|一樣|同樣))(?:了|喔|哦|啦|囉|吧)*$',
  'u',
);
/**
 * "我沒說實習不用" / "不是說實習不要" / "實習不是不用" / "實習不可以不要": the clause denies that it goes, which
 * says that it stays.
 */
const DENIES_DROP = new RegExp(
  '(?:沒有?說過?|不是說|並非|並不是|不代表|不表示)[^，,；;]*?(?:不用|不必|不要|不需要|取消|刪|移除|拿掉|停)' +
    '|(?:不是|並非|並不是)(?:不用|不必|不要|不需要)' +
    '|(?:不可以|不能|不行|不可|不准)(?:不要|不用|不管|不留意|不注意|沒有)',
  'u',
);
const keeps = (clause: string) =>
  DENIES_DROP.test(clause) || (!CLAUSE_DROPS.test(clause) && (KEEP_OPENS.test(clause) || KEEP_CLOSES.test(clause) || KEEP_APART.test(clause)));
/** "宿舍也是" / "宿舍也一樣": the same as was just said of another, whichever that was. */
const SAME_AS_BEFORE = /^.{1,20}?也(?:是|一樣|同樣)(?:了|喔|哦|啦|囉|吧)*$/u;
/**
 * Whether the clause at `index` says something stays: in its own words, or as "也是" after one that does. A
 * clause that names nothing ("謝啦", "我找到了") is looked past.
 */
const staysAt = (clauses: readonly string[], index: number): boolean => {
  if (index === 0 || !SAME_AS_BEFORE.test(clauses[index])) return keeps(clauses[index]);
  let prior = index - 1;
  while (prior > 0 && namesNothing(clauses[prior])) prior -= 1;
  return staysAt(clauses, prior);
};
/** "不過", "然後", "也": what joins a clause on to the one before it, and is no part of what it names. */
const CLAUSE_LEAD = /^(?:不過|但是|但(?!丁)|可是|然後|還有|另外|而且|以及|順便|也)+/u;
/** The name left when the words around it are taken off: "關於獎學金的消息" → 獎學金. */
const nameOf = (stated: string) => {
  const named = stated.replace(/^(?:有關|關於)/u, '').replace(/^(?:相關)?的?|的$/gu, '').trim();
  return {
    named,
    topic: named
      .replace(/(?:相關)?(?:的)?(?:消息|公告|通知|新聞|更新)$/u, '')
      .replace(/的$/u, '')
      .trim(),
  };
};
/** "不用再留意獎學金了" / "取消留意實習": the verb, and then what is named. */
const VERB_FIRST =
  /^(?:請|麻煩)?(?:你)?(?:可以)?(?:不用|不必|別|不要|停止|取消|別再|不要再|不用再|不必再)(?:再)?(?:幫我)?(?:繼續)?(?:留意|注意|盯著|盯|關注|追蹤|監看)(?:了)?(.*?)(?:了|囉|啦)?[。.!！\s]*$/u;
/** "獎學金不用留意了": what is named, and then the verb. "獎學金要不要留意" asks, and is not this. */
const TOPIC_FIRST = new RegExp(
  `^(.+?)(?:的(?:消息|公告|通知))?(?:${NOT_NEEDED}|別)(?:再)?(?:幫我)?(?:留意|注意|盯著|盯|關注|追蹤)(?:了|囉|啦)?[。.!！\\s]*$`,
  'u',
);
/**
 * "取消留意宿舍" / "也不用再留意宿舍了" / "把宿舍的留意取消": a clause that is a removal of its own, said the way a
 * whole sentence says one. The name it gives; empty when the clause is not one, or names nothing.
 */
const droppedFirst = (clause: string): string => {
  const said = clause.replace(CLAUSE_LEAD, '');
  const nominal = nominalWatchRemoval(said);
  if (nominal) return nominal.all === true ? '全部' : nominal.unnamed === true ? '' : nominal.topic;
  const named = VERB_FIRST.exec(said)?.[1] ?? '';
  return named && !/^[，,、\s]/u.test(named) ? nameOf(named.replace(/(?:了|囉|啦)+$/u, '')).topic : '';
};
/**
 * "宿舍也搞定了" / "宿舍找到了" / "說明會結束了": how it ended, said of something named. "實習還沒找到",
 * "實習快找到了", "實習應該找到了" and "實習沒差" do not say that it is over.
 */
const SETTLED = new RegExp(
  '^(.{2,}?)(?<![沒未不別快想要等])(?<!如果|要是|一旦|只要|希望|差點|可以|應該|可能|好像|大概|也許|或許)(?:也|都|已經|早就|剛剛?|剛才|現在|終於|總算)*' +
    '(?:(?:找到|搞定|處理好|解決|弄好|辦好|申請到|申請好|報名好|訂到|買到|租到|拿到|抽到|搶到|排到|錄取|上榜|結束|截止|過期|額滿|放棄)(?:了|啦|囉)+|(?:用不到|用不著|不缺)(?:了|啦|囉)*)' +
    '(?:喔|哦|吧)*$',
  'u',
);
/** Whose it is, when it is not the user's: "我朋友的實習找到了" is not about the watch on 實習. */
const OTHERS_OWN = /[我你妳您他她它的說講問]|朋友|同學|室友|學長|學姊|學姐|學弟|學妹|哥哥|姊姊|姐姐|弟弟|妹妹|爸|媽|老師|教授|男友|女友|男朋友|女朋友|老公|老婆|同事|別人|人家|大家/u;
/** What a clause says is over, beside "不用留意…了": "宿舍也搞定了" → 宿舍. Empty when it does not say so of a name. */
const settledOf = (clause: string): string => {
  const said = clause.replace(CLAUSE_LEAD, '');
  if (/^(?:如果|要是|假如|萬一|一旦|只要|等到?|當|若是?|除非|就算|即使|雖然)/u.test(said)) return '';
  const name = (SETTLED.exec(said)?.[1] ?? '').replace(/^我們?/u, '');
  return normalize(name).length >= 2 && !OTHERS_OWN.test(name) && !REMOVABLE_KIND.test(name) ? name : '';
};
/**
 * What a clause that takes a watch away names: "不過實習也不用留意了" → 實習, "實習也是" → 實習, "取消留意宿舍" →
 * 宿舍, "宿舍找到了" → 宿舍.
 */
const droppedIn = (clause: string): string => {
  const first = droppedFirst(clause);
  if (first) return first;
  if (!CLAUSE_DROPS.test(clause)) return settledOf(clause);
  const said = clause
    .replace(CLAUSE_DROPS, '')
    .replace(/^(?:不過|但是|但(?!丁)|可是|然後|還有|另外|而且|以及)/u, '')
    // "把宿舍刪掉": the 把 belongs to the verb.
    .replace(/(?:取消|刪掉|刪除|移除|拿掉|停掉)(?:掉)?(?:了|喔|哦|啦|囉|吧)*$/u.test(clause) ? /^(?:把|將)/u : /^$/u, '')
    .replace(/(?:也|都)+$/u, '')
    .trim();
  // "別的也不用" is the rest, not something that goes by 別.
  return THE_REST.test(said) ? said : said.replace(/(?:也|都|的)+$/u, '').trim();
};
/** What is named in place of a watch, when it says what stays: "除了實習以外都", "實習以外", "除實習外". */
const TOPIC_KEEPS = new RegExp(`${KEEP_APART.source}|(?:以外|之外|除外)${APART_TAIL}$`, 'u');
/** "其他" / "其他的都" / "別的留意": the rest, whatever that is. It names none of them. */
const THE_REST = /^(?:其他|其它|其餘|別的|剩下)(?:的)?(?:留意)?(?:項目)?(?:都|全部|全都|通通|統統)?$/u;
/** "獎學金和其他的": a name, and the rest beside it. "獎學金和其他補助" is one name. */
const NAME_AND_REST = /^(.{2,}?)(?:和|跟|與|及|以及|還有)((?:其他|其它|其餘|別的|剩下).*)$/u;
/** "都" / "全部都", said after the names it stands for: "獎學金跟實習，都不用留意了". */
const EACH_OF_THEM = /^(?:也)?(?:都|全都|全部都?|通通|統統)$/u;

/** Words before "…不用留意了" that ask about it, or wonder: "獎學金是不是", "為什麼獎學金", "不知道為什麼獎學金". */
const TOPIC_ASKS =
  /^(?:我)?(?:想知道|想問|請問|問一下|不知道|不曉得|不懂|不清楚|好奇|為什麼|為何|怎麼|是不是|難道|幹嘛|何必)|(?:是不是|是否|要不要|該不該|需不需要|能不能|可不可以|為什麼|為何|怎麼會?|幹嘛|難道)$/u;
/** …that deny it: "獎學金不是", "我沒說獎學金", "不是說獎學金". */
const TOPIC_DENIES = /^(?:我|你|妳|您)?(?:又|也|並|可|才|從來)?(?:沒有?說過?|不是說?|並非|並不是)|(?:不是|並非|並不是|沒有|沒說)$/u;
/** …or that pass on what was heard: "聽說獎學金", "公告說獎學金". Someone named is told by agentToldByOthers. */
const HEARD_SAID =
  /^(?:我)?(?:剛剛?|剛才|今天|昨天|之前|好像|有)?(?:聽說|據說|聽人家?說|聽別人說|聽到(?:有人)?說|(?:公告|網站|網路|官網|群組|信|通知|新聞|簡章|上面)(?:上面?|裡面?)?(?:有人)?(?:說|寫|講|表示))/u;
/** Whether the words open by passing on what someone said, or what was heard. */
const heardSaid = (words: string) => {
  const said = words.replace(CLAUSE_LEAD, '');
  return HEARD_SAID.test(said) || agentToldByOthers(said, true);
};
/**
 * "聽說截止了" / "同學說不用了": what was heard is only why, and names no watch. "老師說的" passes on the sentence
 * itself, and "老師說實習也不用" speaks of a watch.
 */
const heardWhy = (clause: string) => {
  if (!heardSaid(clause)) return false;
  const heard = clause.replace(CLAUSE_LEAD, '').replace(/^.*?(?:聽說|據說|說|講|寫|表示|提到|告訴我?)/u, '');
  return heard.replace(/(?:了|啦|囉|喔|哦|吧|的)+$/u, '') !== '' && namesNothing(heard);
};
/** Whether what stands before "…不用留意了" makes it something other than telling the assistant to. */
const notTold = (words: string) => {
  const said = words.replace(CLAUSE_LEAD, '').trim();
  return TOPIC_ASKS.test(said) || TOPIC_DENIES.test(said) || heardSaid(said);
};
/** A clause beside the removal that asks instead of telling: "實習要不要", "那宿舍怎麼辦". "不知道為什麼" only remarks. */
const CLAUSE_ASKS = /是不是|要不要|用不用|需不需要|該不該|能不能|可不可以|好不好|對不對|行不行|有沒有|怎麼辦|為什麼|為何/u;
const ONLY_WONDERS = /不知道|不曉得|不確定|不清楚|不懂|不管|無論|不論|隨便/u;
const asksOfIt = (clause: string) => CLAUSE_ASKS.test(clause) && !ONLY_WONDERS.test(clause);

type ClauseSide = 'keep' | 'drop' | 'beside' | 'none';
/**
 * How a clause beside the one the verb stands in is read: it says what stays, what goes as well, why (`none`), or
 * something that is none of these (`beside`). Null when the sentence is not one to act on: the clause asks, or it
 * opens the sentence by passing on what someone said, which may be all that follows.
 * `before`: the side of the last clause before it that said anything of a watch, which "也是" takes.
 * `later`: the clause stands after the one the verb is in.
 */
function clauseSide(clause: string, before: ClauseSide | undefined, later: boolean): ClauseSide | null {
  if (asksOfIt(clause)) return null;
  // "聽說截止了，獎學金不用留意了": what was heard is why.
  if (heardWhy(clause)) return 'none';
  // "…，老師說實習也不用": what someone else said of another watch is not the user's own word on it.
  if (heardSaid(clause)) return later ? 'beside' : null;
  if (droppedFirst(clause)) return 'drop';
  if (before && SAME_AS_BEFORE.test(clause)) return before;
  if (keeps(clause)) return 'keep';
  if (CLAUSE_DROPS.test(clause)) return 'drop';
  if (namesNothing(clause)) return 'none';
  return settledOf(clause) ? 'drop' : 'beside';
}

/**
 * Where "除…以外" / "除…之外" / "除…外" ends, when more is said after it without a pause ("除實習外獎學金"); 0 when
 * the words do not go that way. A 外 inside a word sets nothing apart: 校外, 國外, 意外.
 */
function setApartAt(words: string): { at: number; bare: boolean } {
  if (/[，,；;]/u.test(words)) return { at: 0, bare: false };
  const marked = /^除了?.{1,20}?(?:以外|之外)(?=.)/u.exec(words);
  if (marked) return { at: marked[0].length, bare: false };
  if (!/^除/u.test(words)) return { at: 0, bare: false };
  for (let at = words.indexOf('外', 2); at > 0 && at <= 22; at = words.indexOf('外', at + 1))
    if (at + 1 < words.length && !/[校國海課戶室意額例境野郊另此以之號老內]$/u.test(words.slice(0, at))) return { at: at + 1, bare: true };
  return { at: 0, bare: false };
}

/** "獎學金跟其他都不用留意了" → 獎學金: the name a sentence gives beside "the rest". Empty when it gives none. */
function namedBesideRest(sentence: string): string {
  const stated = (VERB_FIRST.exec(sentence) ?? TOPIC_FIRST.exec(sentence))?.[1]?.trim() ?? '';
  // "獎學金跟其他，都": the pause before 都 is no part of either.
  const joined = NAME_AND_REST.exec(stated.replace(/[，,、]\s*(?=(?:也)?(?:都|全都|全部都?|通通|統統)$)/u, ''));
  return joined && THE_REST.test(joined[2]) ? nameOf(joined[1]).topic : '';
}

/** 不用再留意獎學金了 / 取消留意實習 / 全部都不用留意了 / 取消獎學金的留意 / 把所有留意都刪除 */
export function parseAgentWatchRemoval(input: string): AgentWatchRemoval | null {
  const said = agentPlainText(input, 120)
    .replace(/[。.!！~～\s]+$/u, '')
    // "不用留意了，謝謝" / "好，不用留意了": thanks and a word of acknowledgement are not what was being watched.
    .replace(/[，,、\s]*(?:謝謝(?:你|妳|您)?|謝啦|謝了|感謝|感恩|thanks|thx)$/iu, '');
  // "不用再留意獎學金了對吧" / "…對不對" ask whether, as "…了嗎" does.
  if (/(?:對吧|是吧|對不對|是不是|好不好|可不可以|行不行)[?？]*$/u.test(said)) return null;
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
  // "不用留意獎學金了嗎？" / "不用留意獎學金了？實習呢" / "不用留意獎學金了呢" ask whether; they do not tell the
  // assistant to.
  if (/[?？]/u.test(text) || /(?:嗎|呢)\s*(?:[，,；;]|$)/u.test(text)) return null;
  const nominal = nominalWatchRemoval(text);
  if (nominal !== undefined) return nominal;
  const verbFirst = VERB_FIRST.exec(text);
  const topicFirst = verbFirst ? null : TOPIC_FIRST.exec(text);
  const match =
    verbFirst ??
    topicFirst ??
    /^(?:please\s+)?(?:stop (?:watching|tracking)(?: for)?|take)\s+(.+?)(?:\s+off (?:the|my) list)?[.!\s]*$/iu.exec(text);
  if (!match) {
    // "實習不用留意了，獎學金還是要" / "實習不用留意了，獎學金也是": what stays, or what goes as well, said after
    // a sentence that already names the watch that goes.
    const parts = text.split(/[，,；;]+/u).map((clause) => clause.trim()).filter(Boolean);
    if (parts.length < 2) return null;
    const tail = parts[parts.length - 1];
    const before = parts.slice(0, -1).join('，');
    const head = readWatchRemoval(before);
    if (!head) return null;
    // "獎學金不用留意了，實習要不要" asks about the other one: none of it is taken for told.
    if (asksOfIt(tail)) return null;
    // "實習不用留意了，我找到了" / "…，聽說截止了": why, and no word of another watch.
    const why = namesNothing(tail) || heardWhy(tail);
    // "獎學金不用留意了，老師說實習也是": what someone else said of another watch is not the user's own word on it.
    const heard = !why && heardSaid(tail);
    // "宿舍也是" takes the side of the clause before it: after "獎學金還是要", 宿舍 stays as well.
    const stays = !heard && !why && staysAt(parts, parts.length - 1);
    if (head.all === true) {
      // "全部都不用留意了，我找到了": why.
      if (why) return head;
      // "全部都不用留意了，實習還是要": not all of them, and which is not said.
      if (!stays) return null;
      // "獎學金跟其他都不用留意了，宿舍還是要": the one named goes; which the rest are is not said.
      const named = namedBesideRest(before);
      if (named) return { all: false, topic: named, kept: tail, rest: true };
      // "獎學金不用留意了，其他也不用，宿舍還是要": the same, with "the rest" in a clause of its own.
      const rest = parts.length > 2 ? droppedIn(parts[parts.length - 2]) : '';
      const first = rest && THE_REST.test(rest) ? readWatchRemoval(parts.slice(0, -2).join('，')) : null;
      return first && first.all !== true && first.unnamed !== true && first.topic
        ? { ...first, kept: first.kept ? `${first.kept}，${tail}` : tail, rest: true }
        : { all: false, topic: '', unnamed: true, kept: tail };
    }
    if (head.unnamed === true) {
      // "獎學金跟實習，都不用留意了，宿舍還是要" / "…，我找到了" / "…，宿舍也是": the ones named go; one more stays,
      // or goes with them.
      if (head.every && head.aside) {
        if (stays) return { ...head, kept: head.kept ? `${head.kept}，${tail}` : tail };
        if (why) return head;
        const more = heard ? '' : droppedIn(tail);
        return more && !THE_REST.test(more) && !WATCH_EVERYTHING.test(more) ? { ...head, aside: `${head.aside}，${more}` } : null;
      }
      // "其他都不用留意了，除了實習" / "除了實習都不用留意了，宿舍也是": one more that stays, and still none named to go.
      return stays && head.kept ? { ...head, kept: `${head.kept}，${tail}` } : null;
    }
    if (!head.topic) return null;
    if (heard) return { ...head, beside: head.beside ? `${head.beside}，${tail}` : tail };
    if (stays) return { ...head, kept: head.kept ? `${head.kept}，${tail}` : tail };
    if (why) return head;
    // "…，獎學金也不用" / "…，取消留意宿舍" / "…，宿舍找到了": one more that goes. Anything else is not read.
    const also = droppedIn(tail);
    if (!also) return null;
    // "實習不用留意了，其他也不用": that one and the rest is all of them, unless something else was said of one.
    if (THE_REST.test(also) || WATCH_EVERYTHING.test(also)) return head.kept || head.beside ? { ...head, rest: true } : { all: true };
    // "…，申請已經截止了": how a thing stands. It goes where it is a watch, and is no name to report where it is not.
    const reported = STATUS_REPORTED.test(tail) ? { reported: head.reported ? `${head.reported}、${also}` : also } : {};
    return { ...head, topic: `${head.topic}、${also}`, ...reported };
  }
  // "不用留意了，我已經找到了" / "找到了，不用再留意了": the other clause says why, not which watch. When it
  // says more ("獎學金找到了，不用再留意了"), what it says is kept: it may name the watch, or something else.
  if ((verbFirst && /^[，,、]/u.test(match[1].trim())) || (topicFirst && /[，,、]$/u.test(match[1].trim()))) {
    const aside = match[1].replace(/^[，,、\s]+|[，,、\s]+$/gu, '');
    if (namesNothing(aside)) return { all: false, topic: '', unnamed: true };
    // "實習要不要，不用留意了" asks.
    if (asksOfIt(aside)) return null;
    // What it names is to be kept, not removed: "除了實習，不用再留意了", "不用留意了，只留實習，宿舍也是".
    const asides = aside.split(/[，,；;]+/u).map((clause) => clause.trim()).filter(Boolean);
    const kept = keeps(aside) || (asides.length > 1 && asides.every((_, index) => staysAt(asides, index)));
    return kept ? { all: false, topic: '', unnamed: true, kept: aside } : { all: false, topic: '', unnamed: true, aside };
  }
  // "除了實習之外獎學金也不用留意了" / "除實習外獎學金不用留意了": what is set apart, and then the one that goes, as
  // if a pause stood between.
  const stated = match[1].trim();
  const apart = setApartAt(stated);
  const after = apart.at ? stated.slice(apart.at).replace(/^的/u, '').replace(/(?:也|都)+$/u, '') : '';
  const split = apart.at > 0 && after !== '' && !THE_REST.test(after) && !WATCH_EVERYTHING.test(after);
  const stating = split ? `${stated.slice(0, apart.at)}，${stated.slice(apart.at)}` : stated;
  // "不用留意獎學金了，實習還是要" / "實習還是要，獎學金不用留意了": the clause that says what stays is not part
  // of what goes.
  const clauses = stating.split(/[，,；;]+/u).map((clause) => clause.trim()).filter(Boolean);
  if (clauses.length > 1) {
    // Each clause is read for itself. The one the verb stands in names what goes ("不用留意獎學金了，…",
    // "…，獎學金不用留意了"); another says what stays, what goes as well, why, or something that is none of these.
    // After "除…外" the verb's clause is what follows it, whichever way the sentence was said.
    const last = clauses.length - 1;
    const own = verbFirst && !split ? 0 : last;
    const bare = (clause: string) => clause.replace(/(?:了|囉|啦)$/u, '');
    // The 了 the sentence closes on belongs to its last clause: "…，宿舍也搞定了".
    const closing = verbFirst ? (/(了|囉|啦)[。.!！\s]*$/u.exec(text)?.[1] ?? '') : '';
    const full = (index: number) => (index === last && index !== own ? `${clauses[index]}${closing}` : clauses[index]);
    const sides: ClauseSide[] = [];
    for (const [index, clause] of clauses.entries()) {
      if (index === own) {
        sides.push(TOPIC_KEEPS.test(bare(clause)) ? 'keep' : 'drop');
        continue;
      }
      // "也是" says the same as the last clause that said anything of a watch.
      const before = sides.slice(0, index).reverse().find((side) => side !== 'none');
      const side = clauseSide(full(index), before, index > own);
      if (side === null) return null;
      sides.push(side);
    }
    const said = (side: ClauseSide) => clauses.filter((_, index) => sides[index] === side);
    const staying = said('keep');
    const other = said('beside');
    // "…，但實習不用留意了": the word that joins the clause is no part of the name.
    const ownWords = verbFirst && !split ? bare(clauses[own]) : bare(clauses[own]).replace(/^(?:不過|但是|但(?!丁)|可是|然後|另外|而且)/u, '');
    // "實習還是要，老師說獎學金不用留意了" reports what someone said of a watch, "…，獎學金是不是不用留意了" asks and
    // "…，我沒說獎學金不用留意了" denies it: none of them is said to the assistant to do.
    if (topicFirst && (notTold(ownWords) || asksOfIt(ownWords))) return null;
    const names = clauses.flatMap((clause, index) => {
      if (sides[index] !== 'drop') return [];
      if (index !== own) return [droppedIn(full(index))];
      const { named, topic } = nameOf(ownWords);
      // "獎學金和其他都": a name, and the rest beside it.
      const joined = NAME_AND_REST.exec(bare(clause));
      return joined && THE_REST.test(joined[2]) ? [nameOf(joined[1]).topic, joined[2]] : [topic || (REMOVABLE_KIND.test(named) ? named : '')];
    });
    // "除了實習之外，其他都不用留意了": "the rest" names none of them. With nothing said to stay, one that is
    // named and the rest are all of them ("不用留意獎學金了，其他也不用").
    const rest = names.filter((name) => THE_REST.test(name) || WATCH_EVERYTHING.test(name));
    const going = names.filter((name) => name && !rest.includes(name));
    const reported = clauses.flatMap((clause, index) =>
      index !== own && sides[index] === 'drop' && STATUS_REPORTED.test(full(index)) ? [droppedIn(full(index))].filter(Boolean) : [],
    );
    // "獎學金跟實習，都不用留意了": 都 stands for the ones just named, so they are what goes, and no other. What a
    // clause before it names is looked up on the list; when it names none there, it is asked which.
    if (topicFirst && sides[own] === 'drop' && EACH_OF_THEM.test(nameOf(ownWords).topic)) {
      const named = [...other, ...going];
      // "全部，都不用留意了" / "獎學金跟其他，都不用留意了": all of them, or one that is named and the rest. With one
      // said to stay, which the rest are is not said.
      const withRest = other.map((clause) => NAME_AND_REST.exec(clause)).find((joined) => joined && THE_REST.test(joined[2]));
      if (!staying.length && (withRest || other.some((clause) => WATCH_EVERYTHING.test(clause)))) return { all: true };
      if (withRest) return { all: false, topic: nameOf(withRest[1]).topic, kept: staying.join('，'), rest: true };
      if (named.length)
        return {
          all: false,
          topic: '',
          unnamed: true,
          aside: clauses.filter((clause, index) => index !== own && (sides[index] === 'beside' || going.includes(droppedIn(full(index))))).join('，'),
          every: true,
          ...(staying.length ? { kept: staying.join('，') } : {}),
        };
    }
    const everything = rest.some((name) => WATCH_EVERYTHING.test(name)) || (rest.length > 0 && going.length > 0);
    if (rest.length && !staying.length && !other.length && everything) return { all: true };
    // What is named is what stays, or nothing is named to go: none goes, and it is asked which.
    if (!going.length) return { all: false, topic: '', unnamed: true, kept: stating };
    return {
      all: false,
      topic: going.join('、'),
      // "除夕外出活動不用留意了": a watch that goes by all of the words is the one named.
      ...(split && apart.bare ? { whole: stated } : {}),
      ...(staying.length ? { kept: staying.join('，') } : {}),
      ...(other.length ? { beside: other.join('，') } : {}),
      // "不用留意獎學金了，實習還是要，其他也不用": the one named goes; which the rest are is not said.
      ...(rest.length ? { rest: true as const } : {}),
      // "…，申請已經截止了": how a thing stands. It goes where it is a watch, and is no name to report where it is not.
      ...(reported.length ? { reported: reported.join('、') } : {}),
    };
  }
  // "獎學金是不是不用留意了" / "為什麼獎學金不用留意了" ask: they do not tell the assistant to.
  if (topicFirst && (TOPIC_ASKS.test(stating) || asksOfIt(stating))) return null;
  const { named, topic } = nameOf(stating);
  // "除了實習以外都不用留意了" / "不用再留意實習以外的了": what is named is what stays. A watch that goes by
  // those very words ("意料之外") is still the one named.
  if (TOPIC_KEEPS.test(named)) return { all: false, topic, unnamed: true, kept: stating };
  // "獎學金不是不用留意了" denies it and "聽說獎學金不用留意了" passes on what was heard: neither tells the
  // assistant to.
  if (topicFirst && notTold(stating)) return null;
  // "不用再留意公告了" names a kind of item, not "everything": keep the kind as the topic so
  // only the watches of that kind go, instead of clearing the whole list.
  if (!topic && REMOVABLE_KIND.test(named)) return { all: false, topic: named };
  if (WATCH_EVERYTHING.test(topic)) return { all: true };
  // "其他都不用留意了": the rest of what? None is named, so none goes, and it is asked which.
  if (THE_REST.test(topic)) return { all: false, topic: '', unnamed: true, kept: stating };
  // "不用留意獎學金和其他的了": one that is named and the rest are all of them.
  const joined = NAME_AND_REST.exec(stating);
  if (joined && THE_REST.test(joined[2])) return { all: true };
  // Clearing the list takes the word for it ("全部都不用留意了", "取消所有留意"): a sentence that names nothing does not.
  if (!topic) return { all: false, topic: '', unnamed: true };
  // "老師說獎學金不用留意了" reports what someone said of a watch: it is not said to the assistant.
  if (topicFirst && agentToldByOthers(topic, true)) return null;
  return { all: false, topic };
}

// Spaced forms keep word edges, so "ai" is found in "ai news" but not in "email".
const spaced = (value: string) => value.normalize('NFKC').toLowerCase();
const contains = (haystack: string, needle: string) => termMatches(spaced(haystack), needle) || termMatches(normalize(haystack), needle);

/**
 * The watches a clause names by a word of their own. A word said only inside a longer one that names another
 * watch does not name its own: "校內獎學金還是要" is about the watch on 校內獎學金, not the one on 獎學金.
 */
function watchesNamedIn(watches: readonly AgentWatch[], clause: string): AgentWatch[] {
  const said = normalize(clause);
  const words = (watch: AgentWatch) =>
    (watch.terms.length ? watch.terms.filter((term) => contains(clause, term)) : said.includes(normalize(watch.text)) ? [watch.text] : [])
      .map(normalize)
      .filter((word) => word.length >= 2);
  const named = watches.map((watch) => ({ watch, words: words(watch) })).filter((entry) => entry.words.length > 0);
  const places = (word: string) => {
    const found: number[] = [];
    for (let at = said.indexOf(word); at >= 0; at = said.indexOf(word, at + 1)) found.push(at);
    return found;
  };
  const longer = (entry: (typeof named)[number]) =>
    named.flatMap((other) => (other === entry ? [] : other.words)).flatMap((word) => places(word).map((at) => ({ at, end: at + word.length })));
  // Said on its own somewhere: not every place it stands in is inside a longer word that was said.
  const alone = (entry: (typeof named)[number]) =>
    entry.words.some((word) => {
      const spans = longer(entry).filter((span) => span.end - span.at > word.length);
      const stands = places(word);
      return !stands.length || stands.some((at) => !spans.some((span) => span.at <= at && at + word.length <= span.end));
    });
  return named.filter(alone).map((entry) => entry.watch);
}

/** The pieces of a topic that names more than one thing: "獎學金、實習". */
const topicPieces = (topic: string) =>
  topic
    .split(/[，,、；;]+/u)
    .map((piece) => piece.trim())
    .filter((piece) => normalize(piece).length >= 2);

/** The watches whose own name holds what was said: "獎學金" is held by 校內獎學金. */
const watchesHolding = (watches: readonly AgentWatch[], said: string) =>
  watches.filter((watch) => watch.terms.some((term) => contains(term, said)) || (!watch.terms.length && normalize(watch.text).includes(normalize(said))));

/** "所有獎學金都" / "獎學金相關的都": words around a name that only say how many. */
const HOW_MANY_BEFORE = /^(?:所有|全部|任何|一切)(?:的)?(?=.{2})/u;
const HOW_MANY_AFTER = /(?<=.{2})(?:(?:相關)?(?:的)?(?:也|都|全部|全都|通通|統統)+|相關的?)$/u;
/** "校內的獎學金" / "校內那個獎學金": the word between what sets a name apart and the name. */
const SETS_APART = /的|[那這][個些]/gu;
/** "校內和校外獎學金": names said side by side. */
const NAMES_JOINED = /以及|還有|和|跟|與|及|或/u;

/**
 * The watches one name reaches, in the ways a name is said: the one that goes by exactly that name and the ones
 * whose names hold it ("獎學金" takes 校內獎學金 too); the same without the words that only say how many
 * ("所有獎學金都"); a name said in two parts ("校內的獎學金" is 校內獎學金); else a watch whose name stands inside
 * what was said, when no longer name said there is another watch's ("校內獎學金" does not take the watch on 獎學金).
 * `unsure`: the name closes on a watch's name after a word that sets one apart, no watch goes by all of it, and
 * another watch's name holds the same word ("學校的獎學金", with watches on 獎學金 and 校內獎學金). Which is meant is
 * not said: none is reached, and these are the ones to ask about.
 */
function watchesReachedBy(watches: readonly AgentWatch[], said: string): { reached: AgentWatch[]; unsure: AgentWatch[]; missed?: string[] } {
  const sure = (reached: AgentWatch[]) => ({ reached, unsure: [] });
  const direct = (name: string) => [...watchesNamedExactly(watches, name), ...watchesHolding(watches, name)];
  // "獎學金都" / "所有獎學金" is 獎學金, and reaches what 獎學金 does, unless a watch goes by the very words said.
  const plain = said.replace(HOW_MANY_BEFORE, '').replace(HOW_MANY_AFTER, '');
  const verbatim = watches.some((watch) => watch.terms.some((term) => normalize(term) === normalize(said))) || watchesHolding(watches, said).length > 0;
  if (plain !== said && !verbatim) {
    const all = watchesReachedBy(watches, plain);
    if (all.reached.length || all.unsure.length) return all;
  }
  const whole = direct(said);
  if (whole.length) return sure([...whole, ...watchesNamedIn(watches, said)]);
  const tight = said.replace(SETS_APART, '');
  const joined = tight !== said && normalize(tight).length >= 2 ? direct(tight) : [];
  if (joined.length) return sure([...joined, ...watchesNamedIn(watches, tight)]);
  const named = watchesNamedIn(watches, said);
  const parts = said
    .split(NAMES_JOINED)
    .map((part) => part.trim())
    .filter((part) => normalize(part).length >= 2);
  if (parts.length > 1) {
    // Names said side by side are each looked up for themselves: "校內的獎學金跟實習" is 校內獎學金 and 實習.
    // "校內和校外獎學金": 校內 closes on the 獎學金 that 校外 does. "校內獎學金和助學金": 助學金 opens on 校內. Only a
    // watch that goes by exactly the name so made is taken for it, and it comes before one that merely holds the
    // word ("校內" alone would take 校內活動 too).
    const first = parts[0];
    const last = parts[parts.length - 1];
    const exactly = (name: string) => watches.filter((watch) => watch.terms.some((term) => normalize(term) === normalize(name)));
    const lengths = (word: string) => [...Array(Math.max(0, word.length - 2)).keys()].map((short) => word.length - short - 1);
    const each = parts.map((part) => {
      if (exactly(part).length) return watchesReachedBy(watches, part);
      const tails = part !== last && exactly(last).length ? lengths(last).map((length) => `${part}${last.slice(last.length - length)}`) : [];
      const heads = part !== first && exactly(first).length ? lengths(first).map((length) => `${first.slice(0, length)}${part}`) : [];
      const shared = [...tails, ...heads].flatMap(exactly);
      return shared.length ? sure(shared) : watchesReachedBy(watches, part);
    });
    const unsure = each.flatMap((found) => found.unsure);
    if (unsure.length) return { reached: [], unsure: watches.filter((watch) => unsure.includes(watch)) };
    // A watch whose own name holds the joining word ("跟團旅遊") stands in none of the parts.
    const spanning = named.filter((watch) => !parts.some((part) => watchesNamedIn([watch], part).length));
    // `missed`: the names among them that no watch goes by ("獎學金跟打工"), when the others are watches' own names.
    // In "校內和校外獎學金", with neither on the list, 校內 is no name by itself.
    const own = (index: number) => !each[index].reached.length || direct(parts[index]).length > 0;
    const missed = spanning.length || !parts.every((_, index) => own(index)) ? [] : parts.filter((_, index) => !each[index].reached.length);
    return { ...sure([...spanning, ...each.flatMap((found) => found.reached)]), missed };
  }
  // What the words close on, after a word that sets it apart: "學校的獎學金" closes on 獎學金.
  const closing = /(?:的|[那這][個些])([^的]+)$/u.exec(said)?.[1] ?? '';
  const closed = closing ? named.filter((watch) => watch.terms.some((term) => normalize(term) === normalize(closing))) : [];
  const wider = watches.filter(
    (watch) => !named.includes(watch) && closed.some((short) => short.terms.some((term) => watch.terms.some((own) => contains(own, term)))),
  );
  if (closed.length && wider.length) return { reached: [], unsure: [...closed, ...wider] };
  return sure(named);
}

/** The watches that go by exactly the name said, or by the kind of item said ("公告"). */
function watchesNamedExactly(watches: readonly AgentWatch[], said: string): AgentWatch[] {
  const topic = normalize(said);
  // A bare kind removes the watches confined to exactly the domains that kind stands for:
  // "公告" removes an announcement watch, not an events watch that also covers announcements.
  const kind = REMOVABLE_KIND.test(said.trim()) ? [...new Set(DOMAIN_HINTS.flatMap(([hint, hinted]) => (hint.test(said) ? hinted : [])))] : [];
  return watches.filter(
    (watch) =>
      (kind.length > 0 && watch.domains.length === kind.length && watch.domains.every((domain) => kind.includes(domain))) ||
      // "獎學金也" / "獎學金都", as the name stands before "…不用留意了", is still that name.
      watch.terms.some((term) => normalize(term) === topic || normalize(term) === topic.replace(/(?:也|都)$/u, '')),
  );
}

/**
 * The watches a clause beside the topic names, which are therefore left alone ("不用留意獎學金了，校內獎學金還在
 * 等"). The one the topic itself names is not among them: "不用留意獎學金了，獎學金已經申請到了" says why.
 */
function watchesLeftAlone(watches: readonly AgentWatch[], removal: AgentWatchRemoval): AgentWatch[] {
  if (removal.all === true || removal.unnamed === true || !removal.beside) return [];
  const exact = [...topicPieces(removal.topic).flatMap((piece) => watchesNamedExactly(watches, piece)), ...watchesJoinedOn(watches, removal)];
  return watchesNamedBeside(watches, removal.beside).filter((watch) => !exact.includes(watch));
}

/**
 * The watches the clauses said beside the topic name, each clause read for itself. A name said in two parts is the
 * watch that goes by both: "校內的獎學金還是要" is about 校內獎學金, not the watch on 獎學金.
 */
function watchesNamedBeside(watches: readonly AgentWatch[], said: string): AgentWatch[] {
  const found = said.split(/[，,；;]+/u).flatMap((clause) => {
    const named = watchesNamedIn(watches, clause);
    const tight = clause.replace(SETS_APART, '');
    const joined = tight === clause ? [] : watchesNamedIn(watches, tight);
    return joined.some((watch) => !named.includes(watch)) ? joined : named;
  });
  return watches.filter((watch) => found.includes(watch));
}

/** "還有實習" / "跟宿舍的消息": a name joined on to the one that goes, and nothing more. */
const JOINED_NAME = /^(?:另外)?(?:還有|以及|和|跟|與|及)(.+?)(?:相關)?(?:的)?(?:消息|公告|通知|新聞|更新)?(?:也|都)?$/u;

/**
 * The watches a clause beside the topic joins on to it ("不用留意獎學金了，還有實習"): they go with it. Only a
 * watch that goes by exactly the name said is taken for one; anything else said there is left as it is.
 */
function watchesJoinedOn(watches: readonly AgentWatch[], removal: AgentWatchRemoval): AgentWatch[] {
  if (removal.all === true || removal.unnamed === true || !removal.beside) return [];
  return removal.beside.split(/[，,；;]+/u).flatMap((clause) => {
    const joined = JOINED_NAME.exec(clause.trim());
    return joined ? watchesNamedExactly(watches, joined[1]) : [];
  });
}

/**
 * The watches the sentence says are to stay ("除了實習，不用再留意了"), and the ones another clause names without
 * saying they go ("不用留意獎學金了，實習還在找"). Empty when the sentence says no such thing, or names none.
 */
export function agentWatchesKept(watches: readonly AgentWatch[], removal: AgentWatchRemoval): AgentWatch[] {
  if (removal.all === true) return [];
  const kept = removal.kept ? watchesNamedBeside(watches, removal.kept) : [];
  return [...kept, ...watchesLeftAlone(watches, removal).filter((watch) => !kept.includes(watch))];
}

/**
 * A clause said something is to stay, or said something else, and no watch can be told from it ("獎學金不用留意
 * 了，但校內的要留著"). It may be about any watch the topic reaches, so only one that goes by exactly the name
 * said is taken for the one meant.
 */
/** "實習跟校內的" / "校內的跟實習": beside a name, words that set one more apart without naming it. */
const ONE_SET_APART =
  /(?:以及|還有|和|跟|與|及|或|、)\s*[^\s，,、的]{1,8}(?:的|[那這][個些])(?=之外|以外|外|也|都|還|要|得|先|繼續|留|就|不|$)|[^\s，,、的了]{1,8}?(?:的|[那這][個些])(?:以及|還有|和|跟|與|及|或|、)/u;

function namesNoWatch(watches: readonly AgentWatch[], removal: AgentWatchRemoval): boolean {
  if (removal.all === true || removal.unnamed === true || !(removal.kept || removal.beside)) return false;
  // "實習還是要，但校內的要留著" / "除了實習跟校內的之外": each thing said to stay is looked at for itself. One that
  // names no watch may be any of them.
  const staying = (removal.kept ?? '')
    .split(/[，,；;]+/u)
    .map((clause) => clause.trim())
    .filter(Boolean);
  const untold = (clause: string) => {
    const named = watchesNamedBeside(watches, clause);
    if (!named.length) return true;
    const more = ONE_SET_APART.exec(clause);
    if (more && !watchesNamedBeside(watches, more[0]).length) return true;
    // "學校的獎學金還是要": it closes on a watch's name after a word that sets one apart, no watch goes by all of it,
    // and other watches' names hold that word.
    const text = normalize(clause);
    return named.some((watch) =>
      watch.terms.some((term) => {
        const at = text.indexOf(normalize(term));
        return (
          at > 0 &&
          /(?:的|[那這][個些])$/u.test(text.slice(0, at)) &&
          watches.some((other) => !named.includes(other) && other.terms.some((own) => contains(own, term)))
        );
      }),
    );
  };
  if (staying.some(untold)) return true;
  return ![removal.kept, removal.beside].some((clause) => clause && watchesNamedBeside(watches, clause).length > 0);
}

/**
 * The watches the topic reaches that were not removed, because the sentence also said something of a watch that
 * cannot be told from the list. They are named in the reply, with the sentence that removes each.
 */
export function agentWatchesHeldBack(watches: readonly AgentWatch[], removal: AgentWatchRemoval): AgentWatch[] {
  if (!namesNoWatch(watches, removal) || removal.all === true) return [];
  const removed = agentWatchesMatchingRemoval(watches, removal);
  // One that another clause names as staying is told as that, not as one that could not be told.
  const kept = agentWatchesKept(watches, removal);
  return agentWatchesMatchingRemoval(watches, { ...removal, kept: undefined, beside: undefined }).filter(
    (watch) => !removed.includes(watch) && !kept.includes(watch),
  );
}

/**
 * The watches a name could mean, when it is said with a word that sets one apart and more than one watch could be
 * the one ("不用留意學校的獎學金了", with watches on 獎學金 and 校內獎學金). None of them goes; they are named, and it is
 * asked which. `name` is the words that could not be told apart, without the ones that only say how many
 * ("學校的獎學金都"). Null when every name said is clear.
 */
export function agentWatchesUnsure(watches: readonly AgentWatch[], removal: AgentWatchRemoval): { name: string; among: AgentWatch[] } | null {
  if (removal.all === true || namesNoWatch(watches, removal)) return null;
  // "學校的獎學金，都不用留意了" names them in the clause before.
  const said = removal.unnamed === true ? (removal.every && removal.aside ? removal.aside : '') : removal.topic;
  for (const piece of topicPieces(said)) {
    const { unsure } = watchesReachedBy(watches, piece);
    if (!unsure.length) continue;
    const plain = piece.replace(HOW_MANY_BEFORE, '').replace(HOW_MANY_AFTER, '');
    return { name: plain !== piece && watchesReachedBy(watches, plain).unsure.length ? plain : piece, among: unsure };
  }
  return null;
}

/**
 * The names said to go that no watch goes by ("不用留意獎學金了，取消留意打工", with nothing watched on 打工). They are
 * told with what went, so that one that was never there is not taken for removed.
 */
export function agentWatchNamesUnmatched(watches: readonly AgentWatch[], removal: AgentWatchRemoval): string[] {
  if (removal.all === true || namesNoWatch(watches, removal)) return [];
  // "獎學金跟打工，都不用留意了" names them in the clause before.
  const named = removal.unnamed === true ? (removal.every && removal.aside ? removal.aside : '') : removal.topic;
  const reported = removal.unnamed === true || !removal.reported ? [] : topicPieces(removal.reported).map(normalize);
  return topicPieces(named).flatMap((said) => {
    const found = watchesReachedBy(watches, said);
    if (found.unsure.length) return [];
    if (!found.reached.length && reported.includes(normalize(said))) return [];
    return found.reached.length ? (found.missed ?? []) : [said];
  });
}

/** Watches the removal refers to. An unclear topic removes nothing. */
export function agentWatchesMatchingRemoval(watches: readonly AgentWatch[], removal: AgentWatchRemoval): AgentWatch[] {
  if (removal.all === true) return [...watches];
  if (removal.unnamed === true) {
    // "獎學金跟實習，都不用留意了": every watch the clause before it names, and no other. One it says is to stay
    // stays.
    if (removal.every && removal.aside) {
      const staying = removal.kept ? watchesNamedBeside(watches, removal.kept) : [];
      const named = topicPieces(removal.aside).flatMap((said) => watchesReachedBy(watches, said).reached);
      return watches.filter((watch) => named.includes(watch) && !staying.includes(watch));
    }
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
    if (named.length === 1) return named;
    // "獎學金跟實習，不用留意了": nothing but names, said side by side, and each is a watch's own: all of them.
    const parts = aside
      .split(/以及|還有|和|跟|與|及|[，,、；;]/u)
      .map((part) => part.trim())
      .filter(Boolean);
    return parts.length > 1 && parts.every((part) => watchesNamedExactly(watches, part).length > 0) ? named : [];
  }
  const exactOnly = namesNoWatch(watches, removal);
  // Each name said is matched for itself. A watch whose name holds it goes with the one that has it ("獎學金"
  // takes 校內獎學金 too). A watch whose name only stands inside what was said is the one meant when no longer
  // name said there is another watch's: "校內獎學金" does not take the watch on 獎學金. A name that could mean more
  // than one watch takes none, and neither do the names said with it: it is asked which.
  const matching = (topic: string): AgentWatch[] => {
    const found = new Set<AgentWatch>();
    for (const said of topicPieces(topic)) {
      const { reached, unsure } = exactOnly ? { reached: watchesNamedExactly(watches, said), unsure: [] } : watchesReachedBy(watches, said);
      if (unsure.length) return [];
      for (const watch of reached) found.add(watch);
    }
    return watches.filter((watch) => found.has(watch));
  };
  const going = (): AgentWatch[] => {
    if (removal.whole) {
      // "取消留意爵士吧": a watch on 爵士吧 is the one named, and a watch on 爵士音樂節 is not. Only when nothing
      // watched goes by that name is the 吧 the tone of the sentence ("取消留意獎學金吧").
      const whole = normalize(removal.whole);
      const exact = watches.filter((watch) => watch.terms.some((term) => normalize(term) === whole));
      if (exact.length) return exact;
      const holding = watches.filter((watch) => watch.terms.some((term) => contains(term, removal.whole!)));
      if (holding.length) return holding;
    }
    const named = [...matching(removal.topic), ...watchesJoinedOn(watches, removal)];
    return watches.filter((watch) => named.includes(watch));
  };
  // "不用留意獎學金了，校內獎學金還是要": the watch said to stay is not among the ones that go, though it holds
  // the word that names them.
  const staying = agentWatchesKept(watches, removal);
  return going().filter((watch) => !staying.includes(watch));
}
