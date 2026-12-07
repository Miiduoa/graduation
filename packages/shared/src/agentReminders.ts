import { sha256 } from 'js-sha256';
import { agentCompareCodeUnits, agentDayStart, agentPlainText } from './agentPerception';

/**
 * "明天早上九點提醒我交作業": reminders the user asks for in their own words.
 *
 * A reminder is a note and an instant, kept on this device. It is raised when
 * its time comes while the app can run; the app that hosts it decides whether
 * it can also schedule a system notification for when it is closed.
 */
export type AgentReminderRepeat = 'daily' | 'weekdays' | 'weekly';

export type AgentReminder = {
  id: string;
  text: string;
  /** The next instant this reminder is due. A repeating reminder moves forward after each occurrence. */
  at: number;
  repeat: AgentReminderRepeat | null;
  createdAt: number;
  /** Set when the user acknowledged it, or it lapsed. Repeating reminders stay open. */
  doneAt: number | null;
};

export const AGENT_REMINDER_MAX = 40;
/** A reminder nobody acknowledged stops being raised after this long. */
export const AGENT_REMINDER_LAPSE_MS = 12 * 60 * 60_000;
/** The text of a reminder asked for with nothing to say ("記得叫我"). */
export const AGENT_REMINDER_PLACEHOLDER = '時間到了';

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const TAIPEI_OFFSET = 8 * HOUR;
const NUM = '(?:\\d{1,3}|[零一二兩两三四五六七八九十]{1,3})';
const DIGIT: Record<string, number> = { 零: 0, 一: 1, 二: 2, 兩: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const WEEKDAY: Record<string, number> = { 日: 0, 天: 0, 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6 };
const NAMED_DAY: Record<string, number> = { 大後天: 3, 後天: 2, 明天: 1, 明日: 1, 今天: 0, 今日: 0 };
const PART_DEFAULT: Record<string, number> = {
  凌晨: 5,
  清晨: 6,
  一早: 7,
  明早: 8,
  早上: 8,
  上午: 9,
  中午: 12,
  下午: 15,
  傍晚: 18,
  晚上: 20,
  今晚: 20,
  明晚: 20,
  睡前: 22,
  半夜: 23,
};
const EVENING = /下午|傍晚|晚上|今晚|明晚|睡前/u;

function number(value: string): number | null {
  const text = value.normalize('NFKC');
  if (/^\d+$/.test(text)) return Number(text);
  if (text === '十') return 10;
  const tens = /^([一二兩两三四五六七八九])?十([一二三四五六七八九])?$/u.exec(text);
  if (tens) return (tens[1] ? DIGIT[tens[1]] : 1) * 10 + (tens[2] ? DIGIT[tens[2]] : 0);
  // "八點零五分": a leading 零 only pads the minute.
  const padded = /^零([一二三四五六七八九])$/u.exec(text);
  if (padded) return DIGIT[padded[1]];
  return text.length === 1 && text in DIGIT ? DIGIT[text] : null;
}

export type AgentWhen = {
  at: number;
  /** The text with the time expression removed. */
  rest: string;
  /** False when only a day or part of day was named and an hour was assumed. */
  exact: boolean;
  /** True when the named time has already gone by, so nothing can be scheduled for it. */
  past: boolean;
  /**
   * True when the day is today but the hour was only assumed and that hour has gone by
   * ("今天交作業" said at 10:00). `at` is that assumed instant; nothing should be scheduled
   * for it, and the user did not name a past time either, so the assistant should ask when.
   */
  ask?: boolean;
  /** True when no day was said, only a clock or a part of the day ("十點", "晚上"): the day is the next that fits. */
  dayless?: true;
  /** True when only a day was said ("明天", "週五", "12/20"): the hour is the one assumed for any day. */
  hourless?: true;
};

/** 下午茶 is a tea and 睡前故事 a story: neither names a part of the day. */
const PARTS = '凌晨|清晨|一早|明早|明晚|今晚|早上|上午|中午|下午(?!茶)|傍晚|晚上|半夜|睡前(?!故事)';
/** A part of day or a clock right after a day-sized span: "三天後早上九點" picks the day, not the instant. */
const TIME_FOLLOWS = new RegExp(`^\\s*(?:的)?\\s*(?:${PARTS}|\\d{1,2}\\s*[:：]\\s*\\d{2}|${NUM}\\s*[點時])`, 'u');
/** One more numeral after a number means the number is longer than what was read. */
const NUMERAL = '[\\d零一二兩两三四五六七八九十]';
/**
 * A word that can only be a measure says the number before it is not minutes: "九點十五號要繳費",
 * "八點二十個同學", "三點15個人要來", "十點三十頁". Words that merely begin like one are left alone:
 * "二十個人報告", "十五日文課", "三十元旦晚會", "十五樓下集合".
 */
const MEASURE =
  '(?:號|日(?![文語本記期常曆光劇式幣])|個(?!人(?:報告|作業|簡報|面談|發表|申請|專題|心得|賽)|別)|份|頁|篇|件|位(?!置)|杯|塊|元(?![旦宵])|歲|題(?!目)|次(?!要)|樓(?![下上梯頂]))';
/** What 一 begins when it is a word of its own and not the last numeral of the minutes: "一起", "一定", "一下". */
const ONE_WORD =
  '(?:起(?![床來飛身])|定(?![期時位])|直(?![播達])|下(?![課班樓車午雨])|會兒|早(?![餐上自])|些|樣|共|同(?![學事])|般|旦|邊|路(?![上過口線])|律|切|向|再|半|併|堆)';
const TENS = '[二三四五]?十';
/**
 * Minutes said without 分. Two numerals are minutes ("九點十五交作業", "六點四十起床", "9點30開會")
 * unless a measure follows; a padded one always is ("九點零五", "9點05"). A single numeral is minutes
 * only where the phrase ends, because it far more often begins the next word: "八點一定要起床",
 * "九點兩個人開會", "九點三餐都要吃".
 */
const BARE_MINUTES =
  `0\\d(?!\\d)|[1-5]\\d(?!\\d|\\s*${MEASURE})` +
  `|${TENS}[二三四五六七八九](?!${NUMERAL}|\\s*${MEASURE})` +
  // "七點五十一的火車" is 7:51, "八點二十一起去吃飯" is 8:20 and the 一 belongs to 一起.
  `|${TENS}一(?!${NUMERAL}|\\s*${MEASURE}|${ONE_WORD})` +
  `|${TENS}(?=一${ONE_WORD}|(?!${NUMERAL}))(?!\\s*${MEASURE})` +
  `|零[一二三四五六七八九](?!${NUMERAL})` +
  `|(?:\\d|[一二三四五六七八九])(?=$|[\\s，,。.、!！的])`;
/** Said after a clock, it is about how exact the time is, not about the task: "九點左右". */
const ROUGHLY = '(?:\\s*(?:左右|前後))?';
/** A spoken clock: "九點" / "三點鐘" / "八點半" / "八點一刻" / "十點零五分" / "九點十五". "第二點" is an ordinal, "三點透視" a way of drawing. */
const SPOKEN_CLOCK = `(?<![第\\d])(${NUM})\\s*[點时時](?!透視)鐘?\\s*(半|[一二兩两三]刻|${NUM}\\s*分|${BARE_MINUTES}|整)?${ROUGHLY}`;
/** The end of a range said after its first clock: "九點到十點開會", "9:00-10:30". Only the start is a time to be reminded at. */
const RANGE_END = new RegExp(
  `^\\s*(?:-|~|–|—|到|至)\\s*(?:${PARTS})?\\s*(?:\\d{1,2}\\s*[:：]\\s*\\d{2}|${NUM}\\s*[點时時]鐘?\\s*(?:半|[一二兩两三]刻|${NUM}\\s*分|${BARE_MINUTES}|整)?)${ROUGHLY}`,
  'u',
);
/**
 * A range said with one 點: "9-10點開會", "九到十點". Group 1 is the hour it starts at. The minutes of a clock
 * are not such a start: "九點十五到十點" is 9:15, with the end of its range after it.
 */
const HOUR_RANGE = new RegExp(
  `(?<![第\\d.零一二兩两三四五六七八九十點时時])(${NUM})\\s*(?:-|~|–|—|到|至)\\s*${NUM}\\s*[點时時]鐘?(?!\\s*(?:半|[一二兩两三]刻|\\d|[零一二兩两三四五六七八九十]))${ROUGHLY}`,
  'u',
);
/** A day of the month said alone: "15號", "二十號", "下個月一號". */
const DAY_OF_MONTH = '(?:\\d{1,2}|[一二三]?十[一二三四五六七八九]?|[一二三四五六七八九])';
/** What makes "N號" a numbered thing and not a date: "3號館", "15號公車", "2號出口", "10號球衣". */
const NUMBERED_THING =
  '(?:館|樓|教室|公車|車|線|出口|門|床|桌|房|窗口|櫃|月台|球|碼|機|店|倉|廳|室|場|棟|宿舍|電池|國道|省道|公路|字|包裹|箱|筆刷|畫筆|鉛筆|捷運|同學(?!會)|選手|球員|座位|艙|診間|電梯|水門|隧道)';
/**
 * "15號" / "下個月一號" / "十二月二十號" / "20日": a date named by its day of the month. Group 1 is 這個月 or
 * 下個月, group 2 a month in Chinese numerals, group 3 the day before 號 and group 4 the day before 日.
 * Right after a clock the number belongs to what follows it: "九點十五號要繳費" is at nine, about the 15th.
 * 日 counts only after a number that is not a word of its own ("一日三餐", "一日遊").
 */
const MONTH_DAY = new RegExp(
  `(?:(這個?月|本月|下個?月)\\s*(?:的)?\\s*|(?<![\\d零一二兩两三四五六七八九十])(十[一二]?|[一二三四五六七八九])月\\s*|(?<![\\d/第點时時:：月零一二兩两三四五六七八九十]))` +
    `(?:(${DAY_OF_MONTH})\\s*號(?!${NUMBERED_THING})|(\\d{1,2}|[一二三]?十[一二三四五六七八九]?)\\s*日(?![文語本記期常曆光劇式幣遊子後內夜用間系程誌報均圓]))(?!\\d)`,
  'u',
);

/**
 * Whether a clock appears anywhere in the text. A bare part of day is left out: "把晚上的作業交了"
 * names a thing, not a time. A bare "一點" is an amount ("多喝一點水"), so it only counts with a
 * minute after it.
 */
function namesClock(text: string): boolean {
  if (/\d{1,2}\s*[:：]\s*\d{2}/u.test(text)) return true;
  for (const match of text.matchAll(new RegExp(SPOKEN_CLOCK, 'gu'))) if (match[1] !== '一' || match[2]) return true;
  return false;
}
/**
 * Spans too loose to schedule: "一兩天後", "過幾天", "月底". Guessing a day for them would
 * be a reminder at the wrong time, so the sentence is treated as naming no time. Spans this
 * parser cannot count ("一百天後", "一年後", "十來天後") are here too: otherwise the clock after
 * them ("一百天後早上九點") would be read alone and land on tomorrow.
 */
const VAGUE =
  /[一二兩两三四五六七八九]{2}\s*個?\s*(?:天|週|周|星期|禮拜|月)\s*(?:之後|以後|後)|(?:幾|好幾|十多|多)\s*個?\s*(?:天|週|周|星期|禮拜|月)\s*(?:之後|以後|後)|過(?:幾|一兩|兩三)天|月底|月初|月中|下個?月(?!\s*(?:的)?\s*(?:\d{1,2}|[一二三]?十[一二三四五六七八九]?|[一二三四五六七八九])\s*[號日])|個月(?:之後|以後|後)|[百千萬來]\s*個?\s*(?:分鐘|分|小時|鐘頭|天|週|周|星期|禮拜|年)\s*(?:之後|以後|後)|(?:\d|[一二兩两三四五六七八九十半])\s*個?\s*年(?:之後|以後|後)/u;

function taipeiDate(year: number, month: number, dayOfMonth: number): number | null {
  const at = Date.UTC(year, month - 1, dayOfMonth) - TAIPEI_OFFSET;
  const check = new Date(at + TAIPEI_OFFSET);
  // 2/30 does not exist; Date.UTC would silently roll it into March.
  return check.getUTCMonth() === month - 1 && check.getUTCDate() === dayOfMonth ? at : null;
}

/**
 * The start of the Taipei day a day of the month names: in this month or the next when that was said
 * (`which`), and otherwise the next time that day comes, today included. "31號" said in a month without
 * one is the next month's that has it. Null when the month named has no such day.
 */
function dayOfMonthStart(dayStart: number, dayOfMonth: number, which: 'this' | 'next' | null): number | null {
  const today = new Date(dayStart + TAIPEI_OFFSET);
  const inMonth = (ahead: number) => {
    const months = today.getUTCMonth() + ahead;
    return taipeiDate(today.getUTCFullYear() + Math.floor(months / 12), (months % 12) + 1, dayOfMonth);
  };
  if (which) return inMonth(which === 'next' ? 1 : 0);
  for (const ahead of [0, 1, 2]) {
    const candidate = inMonth(ahead);
    if (candidate !== null && candidate >= dayStart) return candidate;
  }
  return null;
}

/**
 * Whether a bare "一點" is one o'clock. It is when it opens the phrase ("一點開會", and "明天一點…" once the
 * day is taken out) and no amount follows: "多喝一點水", "有一點事", "一點都不想去", "一點一滴" are amounts.
 */
function oneOClock(rest: string, match: RegExpExecArray): boolean {
  if (/點鐘/u.test(match[0])) return true;
  if (!match[0].includes('點')) return false;
  const before = rest.slice(0, match.index);
  if (before && !/(?:[\s，,、]|在|於)$/u.test(before)) return false;
  return !/^\s*(?:都|也|兒|點|一|小|事|東西|建議|意見|時間|空間|錢|水|心|力|忙|頭緒|概念|印象|進度|進展|想法|問題|不|沒)/u.test(
    rest.slice(match.index + match[0].length),
  );
}

/** Words that only ask or place: what may stand before a day that leads the sentence ("幫我15號提醒我…", "請在週末…"). */
const BEFORE_DAY =
  '(?:請|麻煩|拜託|幫忙|幫我|替我|你|妳|您|我想要?|我要|我希望|想要|希望|記得|可以|能不能|可不可以|要|從|現在|開始|起|以後|之後|今後|往後|[\\s，,、:：])*';
const ONLY_BEFORE_DAY = new RegExp(`^${BEFORE_DAY}(?:在|於|等到?|到了?)?\\s*$`, 'u');
/**
 * Whether a day said at `index` leads the words or follows a break in them. That is where it says when;
 * after the verb of a task it says which ("訂15號的高鐵票", "拿3號包裹").
 */
function leadsWords(source: string, index: number): boolean {
  const before = source.slice(0, index);
  return ONLY_BEFORE_DAY.test(before) || /[\s，,、:：]$/u.test(before);
}
/** "週五前" / "15號之前" / "九點以前" set a limit, not a time to be reminded at. 前往 and 前後 are other words. */
const UNTIL = /^\s*(?:之前|以前|前(?![往進去來後面排]))/u;
/** "週末以後" / "15號過後": some time after it, which is no day in particular. */
const AFTER_IT = /^\s*(?:之後|以後|過後|後(?![天面來續台勤援悔])|結束|過完)/u;
/** After 的, a day still says when only before the time itself: "15號的時候", "週末的早上". */
const OF_A_THING = new RegExp(`^\\s*的(?!\\s*(?:時候|${PARTS}|\\d{1,2}\\s*[:：]|${NUM}\\s*[點時]))`, 'u');
/**
 * "週末提醒我打掃" / "下週末…" / "請在週末…": the weekend where it leads the words. Group 1 is what asks before it,
 * group 2 the weekend as said and group 3 which one. Inside a task ("規劃週末行程") it is part of the task, and so
 * is a thing named after it ("週末班", "週末市集", "週末的行程"); "週末兩天" counts days.
 */
const WEEKEND = new RegExp(
  `^(${BEFORE_DAY})((?:在|於|等到?|到了?)?\\s*(下下|下|這|本)?\\s*個?\\s*(?:週|周)末(?:的時候|時(?![間段光]))?)` +
    '(?!\\s*[\\d零一二兩两三四五六七八九十半幾]+\\s*(?:天|日|個|次|場|夜|晚|堂|節))' +
    '(?!班|營|版|市集|夜市|假期|假日|課程|特價|優惠|限定|檔|場|行程|計畫|計劃|活動|出遊|旅行|旅遊|派對|聚會|聚餐|時光|愉快|快樂|電影|影展|講座|工作坊)',
  'u',
);
/** What makes twelve o'clock the one at noon whenever it is said: "十二點提醒我吃午餐". */
const NOON_TASK = /午餐|午飯|中餐|中飯|午膳|便當|午休|午睡|學餐|吃飯|用餐/u;

/**
 * Read one time expression out of a sentence, in Taipei time.
 * Returns null when the sentence names no time, or names one too vaguely to schedule.
 * A clock with no part of day that has gone by today is read as its next coming ("七點" said at ten is
 * 19:00), except for a reminder that repeats: its hour does not depend on when it was asked for.
 */
export function parseAgentWhen(input: string, now: number, options: { repeating?: boolean } = {}): AgentWhen | null {
  const text = agentPlainText(input, 200).normalize('NFKC');
  if (!text || !Number.isFinite(now)) return null;
  if (VAGUE.test(text)) return null;
  const cut = (source: string, match: RegExpExecArray) =>
    `${source.slice(0, match.index)} ${source.slice(match.index + match[0].length)}`.replace(/\s+/gu, ' ').trim();
  const dayStart = agentDayStart(now);
  let day: number | null = null;
  let rest = text;

  // 30 分鐘後 / 一個半小時後 / 兩天後 / 兩個禮拜後. "1.5小時後" is not read as "5小時後".
  const relative = new RegExp(
    `(?<![\\d.零一二兩两三四五六七八九十])(${NUM}|半)\\s*個?\\s*(半)?\\s*(分鐘|分|小時|鐘頭|天|週|周|星期|禮拜)(半)?\\s*(?:之後|以後|後)`,
    'u',
  ).exec(text);
  if (relative) {
    const count = relative[1] === '半' ? 0.5 : number(relative[1]);
    if (count !== null && count > 0) {
      const word = relative[3];
      const days = word === '天' ? 1 : /週|周|星期|禮拜/u.test(word) ? 7 : 0;
      const half = relative[1] === '半' || !!(relative[2] || relative[4]);
      const tail = text.slice(relative.index + relative[0].length);
      // "三天後點名，早上九點": a clock anywhere else in the sentence is the time on that day,
      // not something to leave in the reminder text while the span sets the hour.
      const timed = days > 0 && (TIME_FOLLOWS.test(tail) || namesClock(cut(text, relative)));
      // "兩天半後早上九點" and "一週半後" have no clear day.
      if (half && (timed || days === 7)) return null;
      if (timed) {
        if (count * days > 366) return null;
        day = dayStart + count * days * DAY;
        rest = `${text.slice(0, relative.index)} ${tail.replace(/^\s*的/u, '')}`.replace(/\s+/gu, ' ').trim();
      } else {
        const unit = word.startsWith('分') ? MINUTE : days ? days * DAY : HOUR;
        const span = Math.round((count + (relative[2] || relative[4] ? 0.5 : 0)) * unit);
        if (span <= 366 * DAY) return { at: now + span, rest: cut(text, relative), exact: true, past: false };
      }
    }
  }

  /** What follows a match in the words it was found in. */
  const following = (match: RegExpExecArray) => rest.slice(match.index + match[0].length);
  /** Takes the first match out of the words, unless `refused` says it is not a time there. */
  const take = (pattern: RegExp, refused?: (match: RegExpExecArray) => boolean): RegExpExecArray | null => {
    const match = pattern.exec(rest);
    if (!match || refused?.(match)) return null;
    rest = cut(rest, match);
    return match;
  };
  /** "週五前交作業" is due by Friday: the day is a limit there, and stays in the words. */
  const limit = (match: RegExpExecArray) => UNTIL.test(following(match));
  const year = new Date(dayStart + TAIPEI_OFFSET).getUTCFullYear();
  /** A bare weekday means its next occurrence, so it may still move a week ahead. */
  let weekly = false;
  const span = day !== null;
  if (!span) {
    const full = take(/(?<!\d)(\d{4})\s*[-/年]\s*(\d{1,2})\s*[-/月]\s*(\d{1,2})\s*(?:日|號)?(?!\d)/u, limit);
    if (full) {
      const y = Number(full[1]);
      if (y < year - 1 || y > year + 5) return null;
      day = taipeiDate(y, Number(full[2]), Number(full[3]));
      if (day === null) return null;
    }
  }
  /**
   * The nearest such date that is not more than ~30 days gone: "12/25" said on 12/31 is a date that
   * just passed (reported as past), "1/1" said then is next year's.
   */
  const nearest = (month: number, dayOfMonth: number): number | null => {
    if (month < 1 || month > 12 || dayOfMonth < 1 || dayOfMonth > 31) return null;
    for (const y of [year - 1, year, year + 1]) {
      const candidate = taipeiDate(y, month, dayOfMonth);
      // Never more than a year ahead: "2/29" said in a common year is not two years off.
      if (candidate !== null && candidate >= dayStart - 30 * DAY && candidate <= dayStart + 366 * DAY) return candidate;
    }
    return null;
  };
  if (!span && day === null) {
    // "第3/4頁" and "3/4章" are pages and fractions, not March 4.
    // After the verb of a task and before 的, the date says which: "訂12/20的高鐵票".
    const date = take(
      /(?<![\d/第])(\d{1,2})\s*(?:\/|月)\s*(\d{1,2})\s*(?:日|號)?(?![\d/]|\s*(?:頁|章|題|節))/u,
      (match) => limit(match) || (!leadsWords(rest, match.index) && OF_A_THING.test(following(match))),
    );
    if (date) {
      day = nearest(Number(date[1]), Number(date[2]));
      if (day === null) return null;
    }
  }
  if (!span && day === null) {
    const found = MONTH_DAY.exec(rest);
    // Only where it leads the words: "訂15號的高鐵票" and "拿3號包裹" name a thing by its number, and
    // "15號前" / "15號以後" are not the 15th.
    const dated = found && leadsWords(rest, found.index) && !limit(found) && !AFTER_IT.test(following(found)) ? found : null;
    const dayOfMonth = dated ? number(dated[3] ?? dated[4]) : null;
    // "32號" is not a day of any month: it is left in the words, as a numbered thing would be.
    if (dated && dayOfMonth !== null && dayOfMonth >= 1 && dayOfMonth <= 31) {
      // "在15號繳費": the 在 goes with the day.
      const placed = /(?:在|於)\s*$/u.exec(rest.slice(0, dated.index));
      rest = `${rest.slice(0, dated.index - (placed ? placed[0].length : 0))} ${following(dated)}`.replace(/\s+/gu, ' ').trim();
      day = dated[2]
        ? nearest(number(dated[2]) ?? 0, dayOfMonth)
        : dayOfMonthStart(dayStart, dayOfMonth, !dated[1] ? null : /下/u.test(dated[1]) ? 'next' : 'this');
      if (day === null) return null;
    }
  }
  /** The day is a weekend's Saturday, which has a Sunday after it. */
  let saturday = false;
  if (!span && day === null) {
    // "週末提醒我打掃" / "下週末提醒我回家": the weekend is its Saturday where it leads the words, and today when
    // it is said on one. "週末前" and "週末以後" are not the weekend, and "週末的行程" is a thing.
    const weekend = WEEKEND.exec(rest);
    const tail = weekend ? rest.slice(weekend[0].length) : '';
    if (weekend && !UNTIL.test(tail) && !AFTER_IT.test(tail) && !OF_A_THING.test(tail)) {
      const monday = (new Date(dayStart + TAIPEI_OFFSET).getUTCDay() + 6) % 7;
      const ahead = weekend[3] === '下下' ? 14 : weekend[3] === '下' ? 7 : 0;
      day = dayStart + (ahead === 0 && monday >= 5 ? 0 : 5 - monday + ahead) * DAY;
      saturday = (new Date(day + TAIPEI_OFFSET).getUTCDay() + 6) % 7 === 5;
      rest = `${weekend[1]} ${tail}`.replace(/\s+/gu, ' ').trim();
    }
  }
  if (!span && day === null) {
    // "一週一次" / "兩週一" are frequencies and "這週三個晚上" a count, not a weekday;
    // "週五個人報告" still is one.
    // "每週五的報告" names a report: where the repeat was not taken as one, its weekday is not a day either.
    const week = take(
      /(?<!每\s*(?:一)?(?:個)?)(下下|下|這|本)?\s*個?\s*(?<![\d零一二兩两三四五六七八九十每])(?:週|周|星期|禮拜)\s*([一二三四五六日天])(?!次|個(?!人|別))/u,
      limit,
    );
    if (week) {
      const today = new Date(dayStart + TAIPEI_OFFSET).getUTCDay();
      // Weeks run Monday to Sunday, as "下週一" is commonly meant.
      const offset = ((WEEKDAY[week[2]] + 6) % 7) - ((today + 6) % 7);
      let delta = offset + (week[1] === '下下' ? 14 : week[1] === '下' ? 7 : 0);
      if (!week[1]) {
        weekly = true;
        if (delta < 0) delta += 7;
      }
      day = dayStart + delta * DAY;
    }
  }
  if (!span && day === null) {
    const named = take(/(大後天|後天|明天|明日|今天|今日)/u, limit);
    if (named) day = dayStart + NAMED_DAY[named[1]] * DAY;
  }
  const part = take(new RegExp(`(${PARTS})`, 'u'), limit);
  const label = part?.[1] ?? '';
  if (label && day === null) {
    if (label === '明早' || label === '明晚') day = dayStart + DAY;
    else if (label === '今晚') day = dayStart;
  }
  /** Takes a clock out of the words, with the end of a range said after it. */
  const takeClock = (match: RegExpExecArray) => {
    const tail = rest.slice(match.index + match[0].length);
    const end = RANGE_END.exec(tail);
    rest = `${rest.slice(0, match.index)} ${end ? tail.slice(end[0].length) : tail}`.replace(/\s+/gu, ' ').trim();
  };
  /** The hour and the minutes as they were said, once a clock is found. */
  let clock: { hour: string; minutes: string } | null = null;
  const written = new RegExp(`(\\d{1,2})\\s*[:：]\\s*(\\d{2})${ROUGHLY}`, 'u').exec(rest);
  const digital = !!written;
  // "九點前提醒我出門" is before nine, at no time that was said: any hour picked for it would be a guess.
  if (written && limit(written)) return null;
  if (written) {
    clock = { hour: written[1], minutes: written[2] };
    takeClock(written);
  } else {
    const range = HOUR_RANGE.exec(rest);
    // "第二點" is an ordinal, not two o'clock, and "第2-3點" are two of them.
    const ordinals = /第\s*(?:\d+|[一二兩两三四五六七八九十]+)\s*(?:-|~|–|—|到|至|、|和|跟)\s*(?:\d+|[一二兩两三四五六七八九十]+)\s*點/u.exec(rest);
    const found = range ? null : new RegExp(SPOKEN_CLOCK, 'u').exec(rest);
    const spoken = found && ordinals && found.index >= ordinals.index && found.index < ordinals.index + ordinals[0].length ? null : found;
    // "八點四刻" is no quarter there is; better to ask than to read it as eight o'clock, or as 8:04.
    if (spoken && /^\s*[\d零一二兩两三四五六七八九十]*\s*刻/u.test(rest.slice(spoken.index + spoken[0].length))) return null;
    if ((range && limit(range)) || (spoken && !(spoken[1] === '一' && !spoken[2]) && limit(spoken))) return null;
    if (range) {
      // "9-10點開會" starts at nine.
      clock = { hour: range[1], minutes: '' };
      rest = cut(rest, range);
    } else if (spoken && !(spoken[1] === '一' && !spoken[2] && !label && !oneOClock(rest, spoken))) {
      // "多喝一點水" is an amount, not one o'clock.
      clock = { hour: spoken[1], minutes: spoken[2] ?? '' };
      takeClock(spoken);
    }
  }
  let hour: number | null = null;
  let minute = 0;
  const wake = /起床|早起|晨|早餐|日出/u.test(text);
  // "十一點睡覺" is at night and "兩點睡覺" after midnight, whatever the hour looks like alone.
  const bedtime =
    !label && !digital && /(?:[點时時半刻分整鐘]|\d)\s*(?:就|要|該|得|準時|去|乖乖|早點|關燈)*(?:上床)?(?:睡覺|就寢|熄燈|睡了)/u.test(text);
  if (clock) {
    hour = number(clock.hour);
    const tail = clock.minutes.replace(/\s*分?$/u, '');
    minute = digital
      ? Number(clock.minutes)
      : tail === '半'
        ? 30
        : tail === '一刻'
          ? 15
          : /^[二兩两]刻$/u.test(tail)
            ? 30
            : tail === '三刻'
            ? 45
            : tail && tail !== '整'
              ? (number(tail) ?? -1)
              : 0;
    if (hour === null || hour > 24 || minute < 0 || minute > 59 || (hour === 24 && minute > 0)) return null;
    // "晚上一點" / "今晚兩點" is after midnight, never the afternoon.
    if (/晚上|今晚|明晚|睡前/u.test(label) && hour >= 1 && hour <= 4) hour += day === null ? 0 : 24;
    else if (EVENING.test(label) && hour < 12) hour += 12;
    else if (label === '半夜' && hour >= 9 && hour < 12) hour += 12;
    else if (label === '中午' && hour < 11) hour += 12;
    else if (/晚上|今晚|明晚|半夜/u.test(label) && hour === 12) hour = 24;
    // "凌晨十二點" is midnight, not noon.
    else if (label === '凌晨' && hour === 12) hour = 0;
    else if (bedtime && hour >= 9 && hour <= 12) hour += 12;
    // "3 點" with nothing else said means the afternoon, unless it is about getting up or going to bed.
    else if (!label && !digital && hour >= 1 && hour <= 5 && !wake && !bedtime) hour += 12;
  }
  if (day === null && hour === null && !label) {
    const soon = /等一下|待會兒?|等會兒?|等等|晚點|晚一點|稍後|稍晚|過一會兒?/u.exec(text);
    return soon ? { at: now + 30 * MINUTE, rest: cut(text, soon), exact: false, past: false } : null;
  }
  let exact = hour !== null;
  const hourless = hour === null && !label && day !== null;
  if (hour === null) hour = label ? PART_DEFAULT[label] : 9;
  let at = (day ?? dayStart) + hour * HOUR + minute * MINUTE;
  let past = false;
  let ask = false;
  if (at <= now) {
    // 00:30 is never 12:30, and a wake-up time is never moved to the evening. A reminder that repeats keeps
    // the hour it was given: "每天七點" is 07:00 whether it is asked for at six or at ten.
    // "十二點" is the midnight that follows only once it is evening, and never for lunch: "十二點提醒我吃午餐"
    // said at one is noon tomorrow. Written as 12:00 it is always noon.
    const midnight = hour === 12 && !digital && now - dayStart >= 18 * HOUR && !NOON_TASK.test(text);
    const laterToday = !!clock && !label && !wake && !bedtime && !options.repeating && hour >= 1 && (hour < 12 || midnight) && at + 12 * HOUR > now;
    if (saturday && day === dayStart && (clock || label) && !laterToday) {
      // "週末早上十點" said on Saturday after ten: the weekend still has its Sunday.
      at += DAY;
    } else if (day === null) {
      // No day was named: the next time this clock time comes around.
      at += laterToday ? 12 * HOUR : DAY;
    } else if (weekly) {
      at += 7 * DAY;
    } else if (day === dayStart && laterToday) {
      at += 12 * HOUR;
    } else if (day === dayStart && !clock && /今晚|晚上|睡前|半夜/u.test(label)) {
      // "今晚提醒我" said late in the evening.
      at = now + 30 * MINUTE;
      exact = false;
    } else if (day === dayStart && !clock) {
      // Today, but only the hour we assumed has gone by: the user never named a past time.
      ask = true;
    } else {
      past = true;
    }
  }
  const result: AgentWhen = { at, rest: rest.replace(/\s+/gu, ' ').trim(), exact, past };
  if (ask) result.ask = true;
  if (day === null) result.dayless = true;
  if (hourless) result.hourless = true;
  return result;
}

export type AgentReminderRequest = {
  text: string;
  /** Null when the user named no time, so the assistant can ask instead of guessing. */
  at: number | null;
  exact: boolean;
  past: boolean;
  repeat: AgentReminderRepeat | null;
  /** "下課提醒我…" / "上課前提醒我…": resolved against the timetable when answering. */
  anchor: 'after_class' | 'before_class' | null;
  /** "明天九點再提醒我一次": no task is named because it is the one reminded of last. */
  again?: true;
  /** "每個月15號提醒我繳房租": a repeat that was asked for and cannot be kept, as it was said ("每個月"). */
  unkept?: string;
  /** The id of a reminder already set that this is a new time for ("十點", said after "我先抓這個時間"). */
  moves?: string;
};

const EVERY =
  /每(?:一)?(?:個)?(?:週|周|星期|禮拜)(?:的)?([一二三四五六日天末])?|平日|每個?(?:上課日|工作日)|(?:週|周)一到(?:週|周)五|每一?天|每日|天天|每晚|每個?早上|每個?晚上|每早/u;

/**
 * A repeat the device cannot keep: 每個月, 每年, 每季, 每學期, 每小時, 每兩週, 每三天, 每隔一天, 每次, 隔週. "每一天"
 * and "每一週" are ones it can, so a lone 一 does not count here.
 */
const UNKEPT_EVERY =
  /每(?:一)?(?:個)?(?:月|年|季|學期|(?:半)?(?:個)?(?:小時|鐘頭))|每隔\s*(?:\d+|[一二兩两三四五六七八九十半]+)?\s*(?:個)?(?:半)?(?:天|日|週|周|星期|禮拜|月|年|小時|鐘頭|分鐘)|每\s*(?:\d+|[二兩两三四五六七八九十半][一二兩两三四五六七八九十]*)\s*(?:個)?(?:半)?(?:天|日|週|周|星期|禮拜|月|年|小時|鐘頭|分鐘)|每一?次|隔(?:週|周)/u;
/** What may come before such a repeat for it to be about the reminding: the asking, and where it starts. */
const UNKEPT_LEAD = /^(?:請|麻煩|拜託|你|幫我|幫忙|替我|在|從|今天|今日|明天|明日|後天|現在|開始|起|以後|之後|今後|往後|[，,、\s])*$/u;

/**
 * Takes a repeat that cannot be kept out of the words: "每個月15號" leaves "15號" and "每個月底" leaves "月底".
 * Null when there is none, or when it describes a thing ("每個月的報表") instead of the reminding.
 */
function unkeptRepeat(source: string): { said: string; rest: string } | null {
  const found = UNKEPT_EVERY.exec(source);
  if (!found || !UNKEPT_LEAD.test(source.slice(0, found.index))) return null;
  let tail = source.slice(found.index + found[0].length);
  if (/^的/u.test(tail)) {
    // "每個月的15號" is still a day and "每兩週的週一" a weekday; "每個月的報表" is a report.
    if (
      !/^的\s*(?:(?:\d{1,2}|[一二三]?十[一二三四五六七八九]?|[一二三四五六七八九])\s*[號日]|月?[初底]|最後一?天|(?:週|周|星期|禮拜)\s*[一二三四五六日天末])/u.test(
        tail,
      )
    )
      return null;
    tail = tail.slice(1);
  }
  // "每兩週一次" / "每個月一次": how often, said twice.
  tail = tail.replace(/^\s*一(?:次|回|遍|趟)/u, '');
  // What the repeat is said on stays to be read as a time: "每個月底" is 月底, "每個月最後一天" too, and
  // "隔週五" / "每兩週一" / "每隔週五" are 週五 and 週一. "每學期初" names no time this can place.
  if (/月$/u.test(found[0])) tail = tail.replace(/^(?:的)?最後一?天/u, '底');
  if (/(?:學期|季|年)$/u.test(found[0])) tail = tail.replace(/^(?:初|末|底|尾|中(?![午餐文秋]))/u, '');
  const weekly = /(?:週|周|星期|禮拜)$/u.test(found[0]);
  const kept =
    /月$/u.test(found[0]) && /^(?:初|底|尾|中旬)/u.test(tail)
      ? '月'
      : weekly && /^[一二三四五六日天末](?!次|個|回|遍|趟|堂|節|天)/u.test(tail)
        ? '週'
        : '';
  return { said: found[0].replace(/\s+/gu, ''), rest: `${source.slice(0, found.index)}${kept}${tail}`.trim() };
}

/** What may stand before a repeat that a request asks for: the asking, and where it starts. */
const EVERY_LEAD = /^(?:請|麻煩|拜託|你|幫我|幫忙|替我|記得|要|該|得|在|從|今天|今日|明天|明日|後天|現在|開始|起|以後|之後|今後|往後|[，,、:：\s])*$/u;

/**
 * The repeat a request asks for: "每天…" where it leads the words, follows a break or a time in them, or has a
 * time or nothing after it. After the verb of a task it is part of a name ("買每日C", "交每週報告", "買平日票"),
 * and so null.
 */
function repeatAsked(whole: string, now: number): RegExpExecArray | null {
  const every = EVERY.exec(whole);
  if (!every) return null;
  const before = whole.slice(0, every.index);
  const after = whole.slice(every.index + every[0].length);
  if (EVERY_LEAD.test(before) || /[，,、:：\s]$/u.test(before)) return every;
  if (!after.trim() || TIME_FOLLOWS.test(after)) return every;
  const when = parseAgentWhen(before, now);
  return when && EVERY_LEAD.test(when.rest) ? every : null;
}

const REPEATS: readonly AgentReminderRepeat[] = ['daily', 'weekdays', 'weekly'];

const REPEAT_LABEL: Record<AgentReminderRepeat, string> = { daily: '每天', weekdays: '平日', weekly: '每週' };

export function agentReminderRepeatLabel(repeat: AgentReminderRepeat): string {
  return REPEAT_LABEL[repeat];
}

function weekdayOf(at: number): number {
  return new Date(at + TAIPEI_OFFSET).getUTCDay();
}

/** The next occurrence of a repeating reminder strictly after `now`. */
export function nextAgentReminderAt(reminder: Pick<AgentReminder, 'at' | 'repeat'>, now: number): number {
  if (!reminder.repeat) return reminder.at;
  const step = reminder.repeat === 'weekly' ? 7 * DAY : DAY;
  let at = reminder.at;
  if (at <= now) at += Math.ceil((now - at + 1) / step) * step;
  if (reminder.repeat === 'weekdays') while (weekdayOf(at) === 0 || weekdayOf(at) === 6) at += DAY;
  return at;
}

/** A task that is nothing but a question: "提醒我什麼" / "你提醒我幾點" / "提醒我哪些事". */
const ONLY_QUESTION =
  /^(?:會|能|可以)?\s*(?:什麼|甚麼|啥|哪些|哪個|哪裡|哪天|幾點|幾號|幾時|何時|多久|多少|什麼時候|甚麼時候)(?:事情?|東西|時候)?(?:呢|啊|呀)?$/u;
/**
 * A question word anywhere in the task asks to be told something now: "提醒我下一堂課在哪", "提醒我交什麼作業".
 * 幾 only asks at the end ("報告要交幾頁"); before a noun it is "a few" ("買幾個便當"), and 幾何 is a word.
 */
const TASK_QUESTION =
  /什麼|甚麼|啥|哪|多少|怎麼|怎樣|如何|為什麼|為何|是不是|有沒有|要不要|會不會|能不能|可不可以|好不好|行不行|是否|對不對|幾點|幾號|幾月|幾時|何時|多久|幾(?!何)\S?(?:呢|啊|呀)?$/u;
/** "去哪裡都要帶傘" / "什麼時候都可以": a question word before 都/也 means "any", not a question. */
const ANY_WORD = /(?:什麼|甚麼|哪(?:裡|裏|邊|兒|個|些|間|天)?|多少|幾\S)[^都也，,\s]{0,6}?[都也]/gu;
/** Asking about a time before the verb ("何時提醒我繳費") or asking about the reminding itself ("你怎麼沒提醒我"). */
const LEAD_QUESTION =
  /什麼|甚麼|啥|哪|多少|怎麼|怎樣|如何|為什麼|為何|是不是|有沒有|是否|幾點|幾號|幾月|幾時|何時|多久/u;
/** A task that is itself asking, checking or deciding something ("問老師報告幾號交") keeps its question words. */
const ASKING_TASK =
  /^(?:去|再|先|要)?(?:(?:跟|向|找|和)[^\s，,]{1,8}?)?(?:問|詢問|確認|查|看看|決定|討論|想想|想一下|想好|想清楚)(?:一下|問|看)?/u;
/**
 * Words about the telling, not the task: emphasis ("特別", "一定要", "別忘了"), manner ("早點", "準時", "提前一天"),
 * a moment too loose to be a time ("到時候", "改天", "下次") and how often ("常常", "隨時", "每次都").
 * "明天特別提醒我交作業" is a reminder to 交作業, and "改天提醒我" is not a reminder called 改天.
 */
const TELLING =
  '(?:特別|一定要?|務必|千萬要?|順便|記得要?|可?(?:不要|別)忘(?:了|記)(?:要)?|到時候?|屆時|改天|下次|哪天|有一天|那一?天|那個?時候|過(?:兩|一)天|過一?陣子' +
  '|(?<![明今清])[早快]一?點|準時|按時|即時|及時|大聲|小聲|盡量|儘量|盡快|儘快|趕快|馬上|立刻|直接|好好' +
  '|(?:提前|提早|事先|預先)(?:\\s*(?:\\d+|[一二兩两三四五六七八九十半]+)\\s*個?(?:分鐘|小時|天|週|周|星期|禮拜))?' +
  '|常常|經常|時常|不時|隨時|定期|定時|每次|一直|持續|不斷|(?<![很好許太更最不麼眾諸大居繁過])多|(?<![首京成大古國故帝])都' +
  // One character is an adverb only where it is not the end of a word: "書要還" returns a book, "很重要" is important.
  '|也|(?<![成遷將早高屈造])就|(?<![歸償退交要該得去來])還(?:要|是)?|(?<![重需必主摘綱只想扼首機紀概簡提大])要)';
/** Those words right before the verb: "明天特別提醒我交作業", "明天別忘了提醒我", "改天再提醒我". */
const ASK_ADVERB = new RegExp(`${TELLING}+$`, 'u');
/** Nothing but those words. */
const ONLY_MANNER = new RegExp(`^${TELLING}+$`, 'u');
/** Of those, the ones that ask for a habit, which is nothing to schedule: "多提醒我", "隨時提醒我", "以後都提醒我". */
const HOW_OFTEN = /常常|經常|時常|不時|隨時|定期|定時|每次|一直|持續|不斷|多|都/u;
/** What is left of a lead that only says "from now on" or "afterwards". */
const AFTERWARDS = /^(?:之後|以後|然後|今後|往後|從今以後|從現在開始|從現在起)$/u;
const ONLY_TELLING = new RegExp(
  `^(?:${TELLING}|${EVERY.source}|${VAGUE.source}|之後|以後|然後|今後|往後|沒事|有事|有空|等我一下|的|了|再|請|先|\\s)+$`,
  'u',
);

/**
 * True when the words say only how, how often or roughly when to tell ("特別", "到時候", "提前一天", "每次都"):
 * they name no task to be reminded of, and nothing to look for either.
 */
export function agentOnlyAboutTelling(words: string): boolean {
  return ONLY_TELLING.test(agentPlainText(words, 80).normalize('NFKC'));
}

/** A moment or a manner of telling, as opposed to emphasis ("也", "一定要") and how often ("都", "常常"). */
const MOMENT = /到時|屆時|改天|下次|哪天|有一天|那一?天|那個?時候|過(?:兩|一)天|過一?陣子|提前|提早|事先|預先|[早快]一?點|準時|按時|順便/u;

/**
 * The words about the telling at the end of `words` ("作業也" → "也", "考試到時候" → "到時候"), what comes
 * before them, and whether they name a moment or a manner. Those make the sentence a reminder
 * ("考試到時候提醒我"); emphasis does not change what a sentence is about ("獎學金公告也告訴我").
 */
export function agentTellingTail(words: string): { head: string; tail: string; moment: boolean } {
  const text = agentPlainText(words, 80).normalize('NFKC');
  const tail = ASK_ADVERB.exec(text)?.[0] ?? '';
  return { head: text.slice(0, text.length - tail.length).trim(), tail, moment: MOMENT.test(tail) };
}

/**
 * Who else can be the one reminding, telling or calling: "老師叫我明天去辦公室", "系辦通知我去領證書".
 * Single-character kin terms count only after 我 ("我爸"); 同學會 is a reunion, 其他 and 吉他 are words.
 */
const OTHER_PARTY =
  '(?:老師|教授|助教|導師|班導|教官|教練|系辦|系上|學校|校方|班代|同學(?!會)|室友|朋友|學長|學姊|學姐|學弟|學妹' +
  '|爸爸|媽媽|爸媽|父母|家人|哥哥|姊姊|姐姐|弟弟|妹妹|老爸|老媽|阿公|阿嬤|爺爺|奶奶|男友|女友|男朋友|女朋友|老公|老婆' +
  '|老闆|主管|同事|醫生|醫師|房東|店員|客服|(?<=我)[爸媽哥姊姐弟妹]|(?<![其吉])他們?|她們?|有人|別人|人家|大家|手機|鬧鐘|行事曆|日曆)';
/**
 * The words before the verb end with someone else as its subject: the sentence reports what they said
 * ("老師提醒我們明天要考試") or will do ("我請他明天提醒我"). After a verb or a preposition the same
 * word is not the subject: "見到老師提醒我問成績", "去系辦的時候提醒我拿證書", "明天要聯絡教授提醒我" and
 * "明天要 email 助教提醒我" still ask, and "用手機提醒我" says what to remind with.
 */
const REPORTED_BY = new RegExp(
  `(?<![到見找問跟和給遇碰看等陪幫把被對向與同替為是在去回離從往進出接載約絡訪覆訊送還用A-Za-z])${OTHER_PARTY}` +
    '(?:剛剛|剛才|今天|昨天|明天|後天|早上|上午|中午|下午|晚上|上課時?|下課時?|已經|有|也|都|又|還|就|才|會|要|說|一直|常常|每天|每次|特別|特地|再三)*$',
  'u',
);
/** The same subject followed by a word for speaking: what follows is what they said. */
const QUOTED_FROM = new RegExp(`^${OTHER_PARTY}(?:們)?(?:剛剛|剛才|今天|昨天|已經|有|也|都|又|還)*(?:說|講|表示|提到|告訴)`, 'u');

/**
 * Whether the words before a telling verb name someone else as the one who told ("老師告訴我",
 * "學長有跟我說") or quote them ("老師說有獎學金再告訴我"). A sentence that says news is awaited
 * ("老師有公告通知我": `awaited`) is about that person's news, so only a quotation rules it out.
 */
export function agentToldByOthers(words: string, awaited: boolean): boolean {
  const text = agentPlainText(words, 80).normalize('NFKC').replace(/\s+/gu, '');
  return QUOTED_FROM.test(text) || (!awaited && REPORTED_BY.test(text));
}
/** "我叫我媽明天去郵局": the user is the one telling. */
const TOLD_BY_USER =
  /^(?:今天|明天|後天|昨天|剛剛|剛才|早上|上午|中午|下午|晚上|今晚|明早|明晚|等一下|待會兒?|[，,\s])*我(?:剛剛|剛才|已經|有|也|會|要|想|得|該|再|就|才|先)*$/u;
/** "謝謝你提醒我" / "幸好你提醒我帶傘" / "還好有你提醒我": thanks for a reminder that already came. */
const THANKS_FOR =
  /(?:謝謝|感謝|多謝|感恩|謝啦|幸好|還好|好險|多虧|好在|幸虧)(?:有)?(?:你|妳|您)?(?:的)?(?:有|還|都|也|一直|總是|每次|及時|即時|剛剛|剛才|特別|特地|今天|昨天|早上|記得|會|來)*$/u;
/** "你剛剛提醒我了" / "昨天你提醒我交作業了": the reminding is in the past. */
const LOOKING_BACK =
  /(?:剛剛|剛才|方才|昨天|昨晚|前天|上次|上週|上周|上禮拜|上星期|已經|早就)(?:你|妳|您)?(?:有|就|才|也|都|已經|還)*$/u;
/** What follows 我 only says how the reminding went: "你提醒我了", "你提醒我太晚了", "你每天都提醒我好煩". */
const JUDGED =
  /^(?:(?:過)?了|(?:得)?(?:太|好|很|真的?|超級?|蠻|滿|挺|非常|有夠|有點|這麼|那麼)(?:晚|早|慢|快|多次?|少|煩|吵|頻繁|準時?|即時|及時|貼心|棒|好|久|兇|大聲|小聲|囉嗦))(?:了|啦|喔|哦|啊|耶|欸|吧|呢)*$/u;

/**
 * A first word that only asks for the reminder: what is left of "幫我明天九點提醒我…", "明天九點請提醒我…"
 * or "我想要你明天提醒我…" once the time is taken out. It is a word of its own there, so "幫我買牛奶" stays whole.
 */
const ASKING_WORD =
  /^(?:(?:拜託|請麻煩|請|麻煩|幫忙)(?:你|妳|您)?(?:幫我|替我|幫忙)?(?:在)?|(?:幫我|替我)?在|(?:你|妳|您)?(?:可以|能不能|可不可以|能)?(?:幫我|替我)(?:找(?:個|一個)?時間|設定|設置|設|訂)?|(?:你|妳|您)?(?:可以|能不能|可不可以|能)|(?:我)?(?:想要|想說|想請|想|希望|需要|要)(?:請)?(?:你|妳|您)?|你|妳|您|我)(?:\s+|$)/u;
/**
 * The same request with 提醒 as a noun: "幫我設一個明天九點的提醒", "設定提醒：明天九點交作業",
 * "新增提醒 下午三點開會", "幫我設定吃藥提醒". Groups: 1 the verb, 2 a counter (一個), 3 what stands before
 * 提醒, 4 a 的 before it, 5 the mark after it, 6 the words after that.
 * "設定提醒時間" and "設定提醒音效" are about settings, and "設定…提醒我…" is the verb form.
 */
const SET_REMINDER =
  /^(?:請|麻煩)?(?:你|妳|您)?(?:可以)?(?:幫我|替我)?(設定|設置|新增|建立|加入|設|加|訂)(?:一下)?(一個|個)?(.*?)(的)?提醒(?:事項)?(?!我|你|妳|您|時間|音效|鈴聲|聲音|方式|功能|設定|頻率|開關|通知|清單|列表|名單|項目)([：:，,、\s]*)(.*)$/u;
/** The same with only a time said first: "明天九點幫我設一個提醒". Group 1 is what stands before the asking. */
const SET_REMINDER_AFTER =
  /^(.{1,30}?)[，,、\s]*(?:請|麻煩)?(?:你|妳|您)?(?:可以)?(?:幫我|替我)?(?:設定|設置|新增|建立|加入|設|加|訂)(?:一下)?(?:一個|個)?提醒(?:事項)?(?:吧|喔|哦|啦|囉)?$/u;
/** What makes 設 / 加 / 訂 the start of another word: "設計提醒 App", "加強提醒", "訂閱提醒". */
const SET_COMPOUND: Record<string, RegExp> = {
  設: /^[計備法施想立宴限防局身]/u,
  加: /^[強油班上大速深重總減法值薪碼熱工倍分選簽保購點緊劇害以州]/u,
  訂: /^[購閱單位票房餐正定製做金婚戶立出下]/u,
};
/** Kinds of notice the app has its own settings or lists for, which a one-off reminder is not: "設定作業提醒", "設定上課提醒". */
const REMINDER_KIND =
  /^(?:(?:作業|功課)(?:截止|到期|繳交)?(?:日期?)?|截止(?:日期?)?|到期|繳交|上課前?|下課|課前|課程|課表|公告|活動|通知|訊息|消息|新聞|行事曆|成績|推播|系統|手機|鬧鐘|日曆)$/u;
/** How a time opens: what lets "設定提醒明天九點交作業" be read with no mark after 提醒. */
const TIME_LEAD =
  /^(?:今天|今日|明天|明日|後天|大後天|今晚|今早|明早|明晚|早上|上午|中午|下午|傍晚|晚上|凌晨|半夜|睡前|每|平日|(?:下下|下|這|本)?個?(?:週|周|禮拜|星期)[一二三四五六日天]|\d|[零一二兩两三四五六七八九十半]+\s*(?:點|時|分鐘|個|小時|鐘頭|天後|號|月))/u;
/** The words after 提醒 are about the reminder, not something to be reminded of: "設定提醒好難", "設定提醒明天再說". */
const NOT_A_TASK =
  /^(?:好|很|太|真|超|有夠|有點|蠻|滿|挺|非常|一直|還是|也|都|就|卻|又|才|會|不|沒|已經|成功|失敗|完成)|了$|再(?:說|看|想|決定|討論|處理|弄|設|來)(?:吧|啦|喔)?$|(?:比較|最|更)(?:好|方便|保險|安全|合適|適合|重要|有用|有效)(?:吧|啦|喔)?$|會不會|能不能|可不可以|好不好|行不行|是不是|有沒有|要不要|對不對|怎麼|如何|為什麼|為何|哪|什麼|甚麼|幾點|多久|多少/u;
/** "下課" / "上課前" said alone: a moment the timetable gives. */
const CLASS_MOMENT = /^(?:(?:這堂課?|這節課?)?(?:下課|上完課|課後)(?:之後|以後|後|的時候|時)?|(?:下一?堂課?|下節課?)?(?:上課|課)(?:之前|以前|前))$/u;

/**
 * Reads "幫我設一個明天九點的提醒" as the verb form it stands for ("提醒我明天九點"). Null when the sentence
 * only has that shape: a statement or a question about reminders ("設定提醒好難", "設好明天九點的提醒了",
 * "設定提醒在下午三點會不會太晚"), another word ("加強提醒", "設計提醒 App") or a kind of notice the app has
 * its own place for ("設定作業提醒"). Reading one of those as a request would set an alarm nobody asked for.
 */
function reminderNounForm(text: string, now: number): string | null {
  const match = SET_REMINDER.exec(text);
  if (!match) {
    // "明天九點幫我設一個提醒": the time said first is all there is to the request.
    const timed = SET_REMINDER_AFTER.exec(text);
    const said = timed ? timed[1].trim() : '';
    return said && (parseAgentWhen(said, now)?.rest === '' || CLASS_MOMENT.test(said)) ? `${said}提醒我` : null;
  }
  const [, verb, counter, before, of, mark, after] = match;
  let head = before.trim();
  // "設定好提醒", "設了提醒還是遲到" and "設定的提醒不見了" tell what happened to one.
  if (/^[好了過完著的]/u.test(head) || (!head && of)) return null;
  if (!counter && SET_COMPOUND[verb]?.test(head)) return null;
  // "設一個重要的提醒" and "設一個早一點的提醒" say nothing about what it is for.
  head = head.replace(/^(?:在|於)(?=\S)/u, '').replace(/^(?:很|非常|超)?(?:重要|緊急|新|特別)$/u, '');
  if (ONLY_MANNER.test(head)) head = '';
  let tail = after
    .trim()
    .replace(/[，,、\s]*(?:謝謝(?:你|妳|您)?|謝啦|感謝)$/u, '')
    .replace(/^(?:吧|喔|哦|啦|囉|唷|好了|一下)+$/u, '');
  // "設一個提醒提醒我交作業": the request follows in its verb form.
  if (/^(?:再)?(?:提醒|叫|通知)(?:一下)?我/u.test(tail)) return `${head} ${tail}`.trim();
  if (!tail) {
    // Not a task but a kind of notice, with or without a day: "設定作業提醒", "幫我設定明天上課提醒".
    const named = (parseAgentWhen(head, now)?.rest ?? head).replace(/\s+/gu, '');
    return REMINDER_KIND.test(named) ? null : `提醒我${head}`;
  }
  if (!/[：:]/u.test(mark)) {
    if (NOT_A_TASK.test(tail)) return null;
    if (!mark) {
      // With nothing in between, only a time shows where the reminder's own words begin.
      tail = tail.replace(/^(?:在|於)(?=\S)/u, '');
      const when = parseAgentWhen(tail, now);
      if (!when || !when.exact) return null;
      const task = when.rest.replace(/\s+/gu, '');
      const timeLast = task.length >= 2 && !/^[在到於跟和與給把被]/u.test(task) && tail.replace(/\s+/gu, '').startsWith(task);
      if (!TIME_LEAD.test(tail) && !timeLast) return null;
    }
  }
  return `提醒我${head} ${tail}`.trim();
}

/**
 * Thanks that close a request: set off by a comma or a space, or run on ("…開會謝謝") where the word
 * before does not make them something to say, send or do ("說謝謝", "回謝謝", "要謝謝").
 */
const REQUEST_THANKS =
  /(?:[，,、。.!！~～\s]+(?:謝謝(?:你|妳|您)?|謝啦|謝了|感謝|感恩|thanks|thx)|(?<=[^說講道聲句回覆寫打傳發送要該得去來跟向對和與給，,、。.!！~～\s])(?:謝謝(?:你|妳|您)?|謝啦|謝了))$/iu;

/** A word of acknowledgement before the request: "好，…", "謝謝，…", "嗯嗯…". */
const ACKNOWLEDGING = '(?:謝謝(?:你|妳|您)?|謝啦|謝了|感謝|好的?|好喔|好啊|嗯+|ok(?:ay)?|收到|了解|知道了|沒問題)';
/** "那就明天提醒我" / "那明天九點叫我": 那 opening the request, as opposed to 那天, 那個, 那堂課. */
const THEN_LEAD =
  /^那(?:就|麼)?(?=今天|明天|後天|大後天|今晚|明早|明晚|早上|上午|中午|下午|晚上|\d|[一二兩两三四五六七八九十半]+\s*(?:點|分鐘|個|小時)|等一下|待會|晚點|下課|上課|每|平日|週|周|星期|禮拜|提醒|叫我|記得|幫我|請|麻煩|到時|改天|下次|設|新增)/u;
/** People a task may seem to open with a verb for: "幫我提醒領隊集合" is about the 領隊. */
const NOT_A_VERB = '(?!領隊|領班|領導|看護|接待|交警|送貨員|收銀|開發商|出納|上司|上級|下屬|寫手|打手|讀者|買家|賣家|查理|關(?:小姐|先生|老師|同學))';
/**
 * "幫我提醒交作業" / "明天幫我提醒一下交作業": 提醒 with the 我 left out. What follows opens with a time or with
 * something to do. A name or a role there ("幫我提醒小明明天交報告", "幫我提醒組員開會") is someone else to
 * remind, which is nothing this can do: such a sentence is left as it is, and comes to nothing.
 */
const HELP_REMIND = new RegExp(
  `(?:幫我|替我)提醒(?:一下)?(?=${TIME_LEAD.source.slice(1)}|等一下|待會|晚點|稍後|下課|上課|睡前|起床|(?:週|周)末|要|該|記得|別忘|不要忘|去(?!年)` +
    `|${NOT_A_VERB}(?:交|繳|買|寫|做|打|吃|喝|拿|還|看|訂|約|洗|倒|寄|帶|背|讀|念|唸|查|問|找|填|簽|印|傳|存|刷|掃|睡|跑|搭|練|充|關|開|回|領|收|換|接|送|報|上|下|出` +
    '|複習|預習|準備|完成|提交|運動|整理|檢查|確認|聯絡|聯繫|預約|申請|參加|繼續|開始|休息|註冊|選課|加選|退選|更新|備份|登記|登入|簽到|量|餵|遛|澆|曬|晾|丟|修|剪|擦|拖|煮))',
  'u',
);
/** What is said around a moment and adds nothing to it: "請你到時候…", "…的時候再". */
const AROUND_A_MOMENT = /(?:請|麻煩|拜託|你|妳|您|記得|到時候?|屆時|的時候|再|就|[，,、\s])+/gu;
/**
 * Whether the words name a moment and nothing else: "十分鐘後", "明天早上九點", "下課". "如果明天下雨" and
 * "明天有停課公告" wait on something happening, which no time stands for.
 */
function onlyAMoment(words: string, now: number): boolean {
  const said = words.replace(AROUND_A_MOMENT, '');
  if (!said) return false;
  if (CLASS_MOMENT.test(said)) return true;
  const when = parseAgentWhen(words, now);
  return !!when && !when.rest.replace(AROUND_A_MOMENT, '');
}

/** A task said in quotes, and the mark that stands for it while the rest of the sentence is read. */
const QUOTED_TASK = /「([^「」]{1,80})」|『([^『』]{1,80})』/gu;
const HELD_TASK = /\uE000([\uE100-\uE13F])\uE001/gu;
const ONLY_HELD = /^\uE000([\uE100-\uE13F])\uE001$/u;

/**
 * Understand "提醒我…" / "…叫我…". Returns null for a question, a standing
 * watch ("有消息提醒我"), or a sentence that is not asking to be reminded.
 * Question words inside the task ("提醒我問老師報告幾號交", "提醒我買幾個便當") do not make it a
 * question; this is the only place that decides whether a reminder sentence is one.
 */
export function parseAgentReminderRequest(input: string, now: number): AgentReminderRequest | null {
  const plain = agentPlainText(input, 160)
    .normalize('NFKC')
    // The marks that stand for a quoted task below are never part of what someone typed.
    .replace(/[\uE000-\uF8FF]/gu, '')
    .replace(/[。.!！~～\s]+$/u, '')
    // "明天九點提醒我開會，謝謝" / "提醒我開會謝謝": thanks at the end are tone. "跟老師說謝謝" is the task itself.
    .replace(REQUEST_THANKS, '')
    .replace(/[，,、。.!！~～\s]+$/u, '')
    // "謝謝，明天九點也提醒我吃藥" / "好，明天提醒我": a word of acknowledgement set off at the start is not the task.
    .replace(new RegExp(`^(?:${ACKNOWLEDGING}[，,、。.!！~～\\s]+)+(?:那(?:就|麼)?(?![天個些裡邊時位種樣]))?`, 'iu'), '')
    // "好那明天九點提醒我" / "那就明天提醒我": the same said without a comma, before a time or the asking itself.
    .replace(new RegExp(`^${ACKNOWLEDGING}(?=那)`, 'iu'), '')
    .replace(THEN_LEAD, '')
    // "不要忘記提醒我…" / "別忘了叫我起床" ask for the reminder; only the plain "不要提醒我" refuses.
    .replace(/^(?:請)?(?:你)?(?:不要|別|不能|不可以)忘(?:記|了|掉)(?:了)?(?:要)?(?=提醒|叫|通知)/u, '記得')
    .replace(/^(?:請)?(?:你)?(?:不要|別|不能|不可以)忘(?:記|了|掉)(?:了)?(?:要)?/u, '')
    // "設一個鬧鐘提醒我交作業" / "幫我設鬧鐘明天七點叫我起床": the alarm is how, the rest is the request.
    .replace(/^((?:請|麻煩)?(?:你|妳|您)?(?:幫我|替我)?)(?:設定?|訂|開|調)(?:一下)?(?:一個|個)?鬧(?:鐘|鈴)(?=.*(?:提醒|叫)我)/u, '$1')
    // "幫我提醒交作業" / "明天幫我提醒一下交作業" leave out the 我; "幫我提醒老師" is about someone else.
    .replace(HELP_REMIND, '提醒我')
    // "十分鐘後跟我說一聲" asks to be told then, with nothing to say. With more than a moment before it
    // ("如果明天下雨跟我說一聲") it asks to be told when something happens, which is not a time.
    .replace(/^(.*?)跟我(?:說|講)一聲(?=(?:就好|就行|就可以了?|喔|哦|啦|吧|囉)*$)/u, (said: string, head: string) =>
      onlyAMoment(head, now) ? `${head}叫我一聲` : said,
    );
  // "設提醒" / "加提醒" are short, and still ask for one.
  if ((plain.length < 4 && !/^(?:設|加)個?提醒$/u.test(plain)) || plain.length > 100) return null;
  // A task in quotes is taken as written: "明天九點提醒我「12/20 期末報告」" is not a reminder on 12/20,
  // and "提醒我寫「什麼是 AI」的心得" is not a question. Each quote is held aside under a mark.
  const held: { inner: string; written: string }[] = [];
  // A sentence that is one quote from end to end quotes the request itself; it is read as if unquoted.
  const quoting = /^[「『]([^「」『』]+)[」』]$/u.exec(plain);
  const text = (quoting ? quoting[1] : plain).replace(QUOTED_TASK, (written: string, corner?: string, white?: string) => {
    const inner = (corner ?? white ?? '').trim();
    if (!inner || held.length >= 64) return written;
    held.push({ inner, written });
    return `\uE000${String.fromCharCode(0xe100 + held.length - 1)}\uE001`;
  });
  // Alone, the quoted task is the reminder ("作業三"); inside a longer one its quotes stay ("寫「什麼是 AI」的心得").
  const unheld = (value: string) => {
    const only = ONLY_HELD.exec(value.trim());
    if (only) return held[only[1].charCodeAt(0) - 0xe100]?.inner ?? '';
    return value.replace(HELD_TASK, (_all: string, mark: string) => held[mark.charCodeAt(0) - 0xe100]?.written ?? '');
  };
  // A question mark or a clause-final 嗎/呢 anywhere is a question: "可以提醒我嗎，明天九點" is rare
  // enough to ask about. 呢 inside a word ("毛呢外套") is not.
  if (/[?？]|[嗎呢](?=$|[，,。.!！、\s])/u.test(text)) return null;
  if (/^(?:不用|不必|別|不要|取消|停止|暫停)/u.test(text)) return null;
  // Said with 提醒 as a noun, it is read as the verb form it stands for.
  const nominal = reminderNounForm(text, now);
  const request = nominal ?? text;
  const match =
    // The 時 of "下課時" is not part of the task; the 時 of 隨時 / 準時 / 屆時 / 半小時 is part of a word.
    /^(?:請|麻煩)?(?:你)?(?:記得|到時候|到時|可以|能不能|可不可以)?(.*?)(?:的時候|(?<![隨不定準按屆到即及同平有臨暫小])時)?(再)?(提醒|叫|通知)(?:一下)?我(?:們)?(?:一下|一聲)?(.*)$/u.exec(request) ??
    /^(?:please\s+)?()()(remind) me (?:to\s+)?(.*)$/iu.exec(request);
  if (!match) return null;
  const before = match[1].trim();
  // "明天九點再提醒我一次": again, the thing reminded of before.
  const again = !!match[2] || /再$/u.test(before);
  const verb = match[3].toLowerCase() === 'remind' ? '提醒' : match[3];
  // "提醒我自己明天交作業": reminding oneself is still asking for the reminder.
  const toSelf = /^自己/u.test(match[4].trim());
  const afterVerb = match[4]
    .trim()
    .replace(/^自己(?:一下|一聲)?/u, '')
    .trim()
    // "明天九點再提醒我一次" names no task. Taken off here, before the time is read from the whole.
    .replace(/^(?:一次|一遍|一回|一下下?)$/u, '');
  // "再提醒我一次交作業": once more, and then the task.
  const after = again ? afterVerb.replace(/^(?:一次|一遍|一回)(?=\S)/u, '') : afterVerb;
  // "明天不要提醒我" / "明天就不用再叫我了" / "明天要不要提醒我" refuse or ask; they set nothing.
  // "特別提醒我" / "分別提醒我" are not 別.
  if (/(?:不用|不必|(?<![特分區識類告個級辨])別|不要|不需要|不需|無須|毋須|甭)(?:再)?$/u.test(before)) return null;
  // "你昨天沒提醒我" / "你忘了提醒我交作業" report a lapse; "別忘了提醒我" is a request.
  if (/(?:沒有?|(?<!不要|別)忘(?:了|記)(?:了)?)$/u.test(before)) return null;
  // "你都不提醒我" / "都沒人提醒我" / "你很少提醒我" complain; they ask for nothing to be set.
  if (/(?:不|不會|不肯|不想|不太|沒有?人|無人|很少|難得|懶得|從未|從來沒有?)$/u.test(before)) return null;
  // "老師叫我明天去辦公室" / "我叫我媽明天去郵局" report what was said between people; "謝謝你提醒我" and
  // "你剛剛提醒我了" look back on a reminder; "你提醒我太晚了" says how it went. None asks for one.
  if (REPORTED_BY.test(before) || (!toSelf && TOLD_BY_USER.test(before))) return null;
  if (THANKS_FOR.test(before) || LOOKING_BACK.test(before) || JUDGED.test(after)) return null;
  // "剛剛的提醒我沒看到" / "這個提醒我很喜歡" / "明天的提醒我改成十點": 提醒 is a thing there, and 我 begins what is said of it.
  if (/(?:的|這個?|那個?|這則|那則|這次|那次)$/u.test(before)) return null;
  // "有消息提醒我" is a standing watch, not a timed reminder.
  if (!after && /有(?:新)?(?:的)?(?:消息|公告|更新|通知|動態)|出來|公布|公佈|開放報名|放榜/u.test(before)) return null;
  // Words about the telling come off the end of the lead: "明天特別提醒我交作業", "改天再提醒我".
  const said = ASK_ADVERB.exec(before)?.[0] ?? '';
  // "明天九點用手機提醒我交作業": what to remind with is not the task.
  let lead = before
    .slice(0, before.length - said.length)
    .trim()
    .replace(/用(?:手機|鬧鐘|行事曆|日曆)$/u, '')
    .trim();
  // "之後提醒我" / "以後都提醒我": what is left of the lead names no task either.
  const afterwards = AFTERWARDS.test(lead);
  if (afterwards) lead = '';
  // "多提醒我" / "隨時提醒我" / "以後都提醒我" ask for a habit, which is nothing to schedule.
  const habit = HOW_OFTEN.test(said);
  // "特別提醒我" / "記得提醒我" / "到時候提醒我" still ask for a reminder with nothing else said.
  // "幫我設一個提醒" asks for one as well.
  const adverb = !habit && (said !== '' || afterwards || nominal !== null || /^(?:請|麻煩)?(?:你)?(?:記得|到時候?)/u.test(text));
  let whole = `${lead} ${after}`.trim();
  // "叫我起床" and "記得叫我" ask for a reminder even before a time is named; "我媽都叫我起床"
  // reports something, and "叫我小安" / "叫我一聲" are not reminders at all.
  const wakeCall =
    verb === '叫' &&
    lead.replace(EVERY, '').trim() === '' &&
    (/^(?:起床|起來)(?:喔|哦|啦|吧|囉)?$/u.test(after) || (!after && adverb));

  // "每逢週五" is every Friday.
  whole = whole.replace(/每逢(?=(?:週|周|星期|禮拜)\s*[一二三四五六日天末])/u, '每');
  let repeat: AgentReminderRepeat | null = null;
  const every = repeatAsked(whole, now);
  if (every) {
    const word = every[0];
    repeat = /平日|上課日|工作日|到/u.test(word) ? 'weekdays' : /週|周|星期|禮拜/u.test(word) ? 'weekly' : 'daily';
    // "每週末" is every Saturday.
    const weekday = every[1] === '末' ? '六' : every[1];
    const stand = repeat === 'weekly' && weekday ? `週${weekday}` : /晚/u.test(word) ? '晚上' : /早/u.test(word) ? '早上' : '';
    whole = `${whole.slice(0, every.index)}${stand}${whole.slice(every.index + word.length)}`.trim();
  }
  // "每個月15號早上九點提醒我繳房租": the repeat cannot be kept, and it is neither the task nor part of the time.
  // It is taken out and carried, so that what is set is the 15th at nine and the answer can say it is only once.
  let unkept: string | null = null;
  if (!repeat) {
    const leading = unkeptRepeat(lead);
    const trailing = leading ? null : unkeptRepeat(after);
    if (leading) whole = `${leading.rest} ${after}`.trim();
    else if (trailing) whole = `${lead} ${trailing.rest}`.trim();
    unkept = (leading ?? trailing)?.said ?? null;
  }

  let anchor: AgentReminderRequest['anchor'] = null;
  const afterClass = /(?:[這那]堂課?|[這那]節課?)?(?:下課|上完課|課後)(?:之後|以後|後|的時候|時)?/u.exec(whole);
  const beforeClass = /(?:下一?堂課?|下節課?)?(?:上課|課)(?:之前|以前|前)/u.exec(whole);
  const when = parseAgentWhen(whole, now, { repeating: repeat !== null });
  if (!when && (afterClass || beforeClass)) {
    const found = (afterClass ?? beforeClass)!;
    anchor = afterClass ? 'after_class' : 'before_class';
    whole = `${whole.slice(0, found.index)} ${whole.slice(found.index + found[0].length)}`.trim();
  }
  // Without a time, "叫我小安" is a name and "通知我" is not a reminder.
  if (!when && !anchor && verb !== '提醒' && !wakeCall) return null;
  // "月底" / "過幾天" are times too loose to schedule, but times all the same: left in the task, every
  // sentence that names a time for it ("明天早上九點提醒我月底繳房租") would be too loose again.
  const vague = when ? null : VAGUE.exec(whole);
  if (vague) {
    whole = `${whole.slice(0, vague.index)} ${whole.slice(vague.index + vague[0].length)}`.trim();
    // A clock said with it ("月底下午三點") goes too: it has no day to belong to.
    whole = parseAgentWhen(whole, now)?.rest ?? whole;
  }
  const taskWords = (when ? when.rest : whole).replace(/^(?:[，,、:：]\s*)+/u, '');
  // "幫我明天九點提醒我交作業" / "明天九點請提醒我交作業": the asking, said before the verb, is not the task.
  const body = (lead ? taskWords.replace(ASKING_WORD, '').replace(/^用(?:手機|鬧鐘|行事曆|日曆)(?:\s+|$)/u, '') : taskWords)
    // What is left of "今天開始…" / "從今天起…" once the day is taken out.
    .replace(/^(?:從\s*)?(?:開始|起)\s+/u, '')
    // What is left of "以後每天早上八點…" / "每次上課前…" once the time is taken out.
    .replace(/^(?:以後|之後|今後|往後|從今以後|從現在開始|從現在起|每一?次)(?:\s+|$)/u, '')
    // "去" stays: "去實驗室" without it would read as just a place.
    .replace(/^(?:要記得|記得|要|該|得|說)\s*/u, '')
    // What is left of "十點的會" once the time is taken out; "的確" and "的士" are words.
    .replace(/^的(?![確士話])\s*/u, '')
    .replace(/(?:[，,、]\s*)+$/u, '')
    // A closing particle is tone, not task; "酒吧" and "網吧" are places.
    .replace(/(?<=\S)(?:喔|哦|啦|囉|唷|(?<![酒網貼氧書水琴])吧)$/u, '')
    .replace(/\s+/gu, ' ')
    .trim()
    // "再提醒我一次" names no task, and neither does the 沒事 of "下課沒事提醒我".
    .replace(/^(?:一次|一遍|一回|一下下?|沒事|有空|有時間|等我(?:一下)?|時間到了?|好了|就好|就行|就可以了?|即可)(?:的話|的時候|時)?$/u, '');
  // "特別提醒我" / "每天提醒我" alone still ask for a reminder; what and when are asked back.
  if (!body && !when && !anchor && !wakeCall && !adverb && !vague && !repeat) return null;
  // The sentence is itself a question when the task is only a question phrase, or holds a question
  // word without being a task of asking or checking. "查什麼" asks what to check: still a question.
  const task = body.replace(/\s+/gu, '');
  const asking = ASKING_TASK.exec(task);
  if (ONLY_QUESTION.test(asking ? task.slice(asking[0].length) : task)) return null;
  if (!asking && TASK_QUESTION.test(task.replace(ANY_WORD, ''))) return null;
  // "何時提醒我繳費" / "你怎麼沒提醒我" / "明天幾點都可以，提醒我…": the 時 of 何時 is read as "when"
  // above, so the words before the verb are checked as written.
  const written = text.slice(0, text.length - match[4].length).replace(/\s+/gu, '');
  if (!ASKING_TASK.test(written) && LEAD_QUESTION.test(written)) return null;
  let at = when && !when.past && !when.ask ? when.at : null;
  let past = when?.past ?? false;
  // "今天開始每天早上八點" said at 10:00: today's first time has gone by, the repeat has not.
  if (when && repeat && (when.past || when.ask)) {
    at = nextAgentReminderAt({ at: when.at, repeat }, now);
    past = false;
  }
  if (at !== null && repeat === 'weekdays') at = nextAgentReminderAt({ at, repeat }, at - 1);
  const named = agentPlainText(unheld(body), 80);
  return {
    text: named || AGENT_REMINDER_PLACEHOLDER,
    at,
    exact: when?.exact ?? false,
    past,
    repeat,
    anchor,
    ...(again && !named ? { again: true as const } : {}),
    ...(unkept ? { unkept } : {}),
  };
}

/**
 * "<when>提醒我<task>", worded so that it reads back as this task at a time (exactly `expect.at`, when
 * given). The task goes in quotes when something in it would otherwise be read as a time, a repeat or a
 * question ("12/20 期末報告", "每週小考"). Null when the sentence still would not come back as the same task.
 */
export function agentReminderSentence(
  when: string,
  task: string,
  now: number,
  expect: { at?: number; repeat?: AgentReminderRepeat | null } = {},
): string | null {
  const lead = agentPlainText(when, 40);
  // The request is read in NFKC, so that is the form its text comes back in.
  const text = agentPlainText(task, 80).normalize('NFKC');
  if (!lead || !text || text === AGENT_REMINDER_PLACEHOLDER) return null;
  const inner = agentPlainText(text.replace(/[「」『』]/gu, ' '), 80);
  const gap = /[0-9A-Za-z]$/u.test(lead) ? ' ' : '';
  for (const [words, expected] of [
    [text, text],
    [`「${inner}」`, inner],
  ]) {
    const sentence = `${lead}${gap}提醒我${words}`;
    const parsed = parseAgentReminderRequest(sentence, now);
    if (!parsed || parsed.at === null || parsed.past || parsed.text !== expected) continue;
    if (parsed.repeat !== (expect.repeat ?? null)) continue;
    // A caller that offers a particular moment needs the sentence to land on it, not just near it.
    if (expect.at === undefined || parsed.at === expect.at) return sentence;
  }
  return null;
}

/** Within the range a Date can hold, so every later date computation stays finite. */
function validInstant(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 8.64e15;
}

export function createAgentReminder(
  request: { text: string; at: number; repeat?: AgentReminderRepeat | null },
  now: number,
): AgentReminder {
  const text = agentPlainText(request.text, 80) || AGENT_REMINDER_PLACEHOLDER;
  const repeat = REPEATS.includes(request.repeat as AgentReminderRepeat) ? (request.repeat as AgentReminderRepeat) : null;
  // Callers check 'at' first (remindInAgentMind refuses non-finite times); this only keeps a
  // stray NaN or an out-of-range number from being stored, where every comparison would fail.
  const createdAt = validInstant(now) ? Math.trunc(now) : 0;
  const at = validInstant(request.at) ? Math.trunc(request.at) : createdAt;
  return {
    id: `rem_${sha256(JSON.stringify([text, at, repeat, createdAt])).slice(0, 16)}`,
    text,
    at,
    repeat,
    createdAt,
    doneAt: null,
  };
}

/**
 * The bound storage reads reminders back with (agentMind parseReminders): the first
 * AGENT_REMINDER_MAX open ones in list order, and the most recently finished filling the rest of
 * AGENT_REMINDER_MAX * 2. Keeping the live list inside it means a reload never loses a reminder the
 * user can still see. Ids are unique because addAgentReminder never adds one twice. Order is kept;
 * null when nothing has to go.
 */
function boundAgentReminders(reminders: readonly AgentReminder[]): AgentReminder[] | null {
  const open = reminders.filter((item) => item.doneAt === null).slice(0, AGENT_REMINDER_MAX);
  const done = reminders
    .filter((item) => item.doneAt !== null)
    .sort((a, b) => b.doneAt! - a.doneAt! || agentCompareCodeUnits(a.id, b.id))
    .slice(0, AGENT_REMINDER_MAX * 2 - open.length);
  if (open.length + done.length === reminders.length) return null;
  const keep = new Set<AgentReminder>([...open, ...done]);
  return reminders.filter((item) => keep.has(item));
}

/**
 * Close one-off reminders nobody acknowledged, move repeating ones on, drop finished ones after a day,
 * and keep the list within what storage reads back (the most recently finished are kept).
 */
export function pruneAgentReminders(reminders: readonly AgentReminder[], now: number): AgentReminder[] {
  let changed = false;
  // Every rule below must leave its own output alone, so pruning twice is pruning once:
  // a one-off that lapsed more than a day ago is dropped outright rather than closed and
  // then dropped by the next pass, and broken records are dropped rather than closed.
  const kept = reminders.flatMap((stored) => {
    // Out of the Date range, rolling a repeat forward loses all precision (-1e300 + steps is 0),
    // and the next pass would move it again.
    if (!stored || typeof stored !== 'object' || !validInstant(stored.at) || (stored.doneAt != null && !validInstant(stored.doneAt))) {
      changed = true;
      return [];
    }
    // A record written without doneAt is an open reminder, not a broken one.
    let item = stored;
    if (item.doneAt === undefined) {
      changed = true;
      item = { ...item, doneAt: null };
    }
    if (item.doneAt !== null) {
      if (now - item.doneAt < DAY) return [item];
      changed = true;
      return [];
    }
    if (now - item.at <= AGENT_REMINDER_LAPSE_MS) return [item];
    changed = true;
    if (item.repeat) return [{ ...item, at: nextAgentReminderAt(item, now) }];
    const doneAt = item.at + AGENT_REMINDER_LAPSE_MS;
    return now - doneAt < DAY ? [{ ...item, doneAt }] : [];
  });
  const bounded = boundAgentReminders(kept);
  if (bounded) return bounded;
  return changed ? kept : (reminders as AgentReminder[]);
}

/**
 * One-off reminders whose time went by while nothing could raise them: exactly those that
 * pruneAgentReminders(reminders, now) closes or drops for lapsing (still open, a valid `at` more than
 * AGENT_REMINDER_LAPSE_MS before `now`), whose current insight id is not in `shown`. Newest time
 * first, then id. Call it on the list before pruning it: pruning closes them, and they are gone
 * from this answer afterwards.
 */
export function missedAgentReminders(
  reminders: readonly AgentReminder[],
  shown: ReadonlySet<string>,
  now: number,
): AgentReminder[] {
  if (!validInstant(now) || !Array.isArray(reminders)) return [];
  return reminders
    .filter(
      (item) =>
        !!item &&
        typeof item === 'object' &&
        validInstant(item.at) &&
        item.doneAt == null &&
        !item.repeat &&
        now - item.at > AGENT_REMINDER_LAPSE_MS &&
        !shown.has(agentReminderInsightId(item)),
    )
    .sort((a, b) => b.at - a.at || agentCompareCodeUnits(a.id, b.id));
}

/** Add a reminder; finished ones make room first. Null when the list is full. */
export function addAgentReminder(
  reminders: readonly AgentReminder[],
  reminder: AgentReminder,
  now: number,
): AgentReminder[] | null {
  const live = pruneAgentReminders(reminders, now);
  const open = live.filter((item) => item.doneAt === null);
  // The same id is the same reminder (same text, time, repeat and creation instant); storage keeps one.
  if (live.some((item) => item.id === reminder.id)) return live;
  if (open.some((item) => item.text === reminder.text && item.repeat === reminder.repeat && Math.abs(item.at - reminder.at) < MINUTE))
    return live;
  if (open.length >= AGENT_REMINDER_MAX) return null;
  // One more open reminder leaves one less slot for finished ones.
  const added = [...live, reminder];
  return (boundAgentReminders(added) ?? added).sort((a, b) => a.at - b.at || agentCompareCodeUnits(a.id, b.id));
}

/**
 * The user acknowledged a reminder: a one-off is done, a repeating one waits for its next time.
 * Replacing an open entry with its result never takes a list past the stored bound: one fewer open
 * reminder leaves room for one more finished one.
 */
export function completeAgentReminder(reminder: AgentReminder, now: number): AgentReminder {
  // A broken clock must not write NaN into storage: the reminder's own time stands in for it.
  const valid = validInstant(now);
  return reminder.repeat
    ? { ...reminder, at: nextAgentReminderAt(reminder, valid ? Math.max(now, reminder.at) : reminder.at) }
    : { ...reminder, doneAt: valid ? Math.trunc(now) : reminder.at };
}

export function upcomingAgentReminders(reminders: readonly AgentReminder[], now: number): AgentReminder[] {
  return reminders
    .filter((item) => item.doneAt === null && item.at > now)
    .sort((a, b) => a.at - b.at || agentCompareCodeUnits(a.id, b.id));
}

export function dueAgentReminders(reminders: readonly AgentReminder[], now: number): AgentReminder[] {
  return reminders
    .filter((item) => item.doneAt === null && item.at <= now && now - item.at <= AGENT_REMINDER_LAPSE_MS)
    .sort((a, b) => a.at - b.at || agentCompareCodeUnits(a.id, b.id));
}

/**
 * Which reminders a removal names by when they are due, not by what they say: "把明天的提醒取消",
 * "取消晚上九點的提醒", "把每天的提醒都刪掉", "取消剛剛設的提醒". Every constraint given has to hold.
 */
export type AgentReminderScope = {
  /**
   * One reminder, pointed at: 'recent' ("剛剛設的") is the one set last, within the hour; 'last'
   * ("上一個") the one set last; 'this' ("這個") the one that is due now, or else the one just set.
   */
  latest?: 'recent' | 'last' | 'this';
  /** Only repeating reminders: of this kind, or of any kind ("重複的"). */
  repeat?: AgentReminderRepeat | 'any';
  /** The weekday (0 Sunday) a weekly repeat falls on: "每週一的提醒". */
  on?: number;
  /** Days from today in Taipei: 0 today, 1 tomorrow. */
  day?: number;
  /** A weekday (0 Sunday): its next coming (`week` null), this week's (0), next week's (1) or the one after (2). */
  weekday?: { day: number; week: 0 | 1 | 2 | null };
  /** A month and day: the next time that date comes, today included. */
  date?: { month: number; day: number };
  /** A day of the month ("15號"): the next time it comes, today included, or this month's or next month's when that was said. */
  monthDay?: { day: number; month: 'this' | 'next' | null };
  /** A weekend ("週末"): the Saturday and the Sunday of this week (0), of next week (1) or of the one after (2). */
  weekend?: 0 | 1 | 2;
  /** Minutes of the Taipei day the reminder's time falls in, `from` included and `to` not; `from` > `to` runs past midnight. */
  from?: number;
  to?: number;
  /** The same clock read as the afternoon or evening ("九點" is also 21:00), used when nothing is due at the first reading. */
  later?: number;
};

export type AgentReminderRemoval =
  | { all: true }
  | {
      all: false;
      topic: string;
      scope?: AgentReminderScope;
      /** "取消提醒" names no reminder: it stands for the only one there is, and for none when there are several. */
      unnamed?: true;
      /**
       * Said while the assistant was still asking when to remind of something ("要什麼時候提醒你？" → "取消提醒",
       * "算了"): it may be that request, never set, that is meant, so nothing that is set goes for it.
       */
      pending?: true;
    };

const REMOVAL_LEAD = '(?:請|麻煩)?(?:你)?(?:幫我)?';
const REMOVAL_VERB = '(?:取消|刪掉|刪除|移除|清除|清掉)(?:掉)?';
const REMOVAL_EVERY = '(?:全部|所有|每一個|一切)';
const REMOVAL_EACH = '(?:都|全部|全都|通通|統統)';
const REMOVAL_ONLY_EVERY = new RegExp(`^${REMOVAL_EVERY}(?:的)?$`, 'u');
/** 把交作業的提醒取消: the reminder named first. Group 1 is what names it, group 2 a trailing "都". */
const REMINDER_FRONTED = new RegExp(`^${REMOVAL_LEAD}把(.*?)(?:的)?提醒(?:事項)?(${REMOVAL_EACH})?${REMOVAL_VERB}(?:吧)?$`, 'u');
/**
 * 所有提醒都取消 / 提醒全部取消: said without 把, only "all of them" is clear enough to act on.
 * 把要提醒我的事都取消: everything the assistant was to remind of.
 */
/** 明天的提醒都取消 / 晚上九點的提醒取消: without 把, acted on only when group 1 is a time (see reminderScope). */
const REMINDER_TIMED_FRONTED = new RegExp(`^${REMOVAL_LEAD}(.+?)(?:的)?提醒(?:事項)?${REMOVAL_EACH}?${REMOVAL_VERB}(?:吧)?$`, 'u');
const REMINDER_ALL_FRONTED = new RegExp(
  `^${REMOVAL_LEAD}(?:${REMOVAL_EVERY}(?:的)?提醒(?:事項)?${REMOVAL_EACH}?|提醒(?:事項)?${REMOVAL_EACH}|把(?:你)?(?:要)?提醒我的(?:事情|事|東西|項目)?${REMOVAL_EACH}?)${REMOVAL_VERB}(?:吧)?$`,
  'u',
);

const SCOPE_DAY: Record<string, number> = { 今天: 0, 今日: 0, 明天: 1, 明日: 1, 後天: 2, 大後天: 3 };
/** The stretch of the day each part names, in minutes; 半夜 runs past midnight. Each holds its PART_DEFAULT hour. */
const SCOPE_PART: Record<string, readonly [number, number]> = {
  凌晨: [0, 6 * 60],
  清晨: [5 * 60, 8 * 60],
  一早: [5 * 60, 9 * 60],
  明早: [5 * 60, 12 * 60],
  早上: [5 * 60, 12 * 60],
  上午: [6 * 60, 12 * 60],
  中午: [11 * 60, 14 * 60],
  下午: [12 * 60, 18 * 60],
  傍晚: [17 * 60, 19 * 60],
  晚上: [18 * 60, 24 * 60],
  今晚: [18 * 60, 24 * 60],
  明晚: [18 * 60, 24 * 60],
  睡前: [21 * 60, 24 * 60],
  半夜: [23 * 60, 5 * 60],
};
const SCOPE_RECENT = /^(?:我)?(?:剛剛|剛才|方才|剛)(?:才)?(?:設定好?|設好?|加|新增|建立|說|講|弄)?(?:的)?(?:那個|那一個)?$/u;
const SCOPE_LAST = /^(?:上一個|上個|最後(?:一個|那個)|最新(?:的|那個)?|最近(?:設定?|加|新增)的)$/u;
const SCOPE_THIS = /^(?:這|那)(?:一)?(?:個|則|項)$/u;
const SCOPE_REPEAT_ANY = /^(?:重複|重覆|定期|固定|例行|循環)(?:的)?$/u;
/**
 * A day, then a part of day, then a clock, each optional: all that a topic naming only a time can hold.
 * Groups: 1 a named day, 2-3 a weekday and which week, 4-5 a month and day, 6-7 which month and a day
 * of the month, 8 a part of day, 9-10 a digital clock, 11-12 a spoken one.
 */
const SCOPE_TIME = new RegExp(
  '^(?:(?:(今天|今日|明天|明日|後天|大後天)|(下下|下|這|本)?個?(?:週|周|星期|禮拜)([一二三四五六日天])' +
    `|(\\d{1,2}|十[一二]?|[一二三四五六七八九])\\s*(?:\\/|月)\\s*(${DAY_OF_MONTH})\\s*(?:日|號)?` +
    `|(這個?月|本月|下個?月)?(?:的)?(${DAY_OF_MONTH})\\s*[號日])(?:的)?)?` +
    `(?:(${PARTS})(?:的)?)?(?:(\\d{1,2})\\s*[:：]\\s*(\\d{2})|${SPOKEN_CLOCK})?(?:的)?$`,
  'u',
);

/**
 * What a removal's topic names when it is only a time, a repeat or a pointer ("剛剛設的", "這個"), or
 * null when it says what the reminder is about ("交作業", "明天交作業").
 */
function reminderScope(topic: string): AgentReminderScope | null {
  const text = topic.replace(/\s+/gu, '');
  if (!text) return null;
  if (SCOPE_RECENT.test(text)) return { latest: 'recent' };
  if (SCOPE_LAST.test(text)) return { latest: 'last' };
  if (SCOPE_THIS.test(text)) return { latest: 'this' };
  if (SCOPE_REPEAT_ANY.test(text)) return { repeat: 'any' };
  const scope: AgentReminderScope = {};
  let rest = text;
  const every = EVERY.exec(text);
  if (every && every.index === 0) {
    const word = every[0];
    scope.repeat = /平日|上課日|工作日|到/u.test(word) ? 'weekdays' : /週|周|星期|禮拜/u.test(word) ? 'weekly' : 'daily';
    if (every[1]) scope.on = every[1] === '末' ? 6 : WEEKDAY[every[1]];
    // "每晚" / "每天早上" say a part of day as well.
    rest = `${/晚/u.test(word) ? '晚上' : /早/u.test(word) ? '早上' : ''}${text.slice(word.length).replace(/^的/u, '')}`;
  }
  // "週末的提醒" / "下週末晚上的提醒": the weekend, read as parseAgentWhen reads it, is two days.
  const weekend = scope.repeat === undefined ? /^(下下|下|這|本)?個?(?:週|周)末(?:的)?/u.exec(rest) : null;
  if (weekend) {
    scope.weekend = weekend[1] === '下下' ? 2 : weekend[1] === '下' ? 1 : 0;
    rest = rest.slice(weekend[0].length);
  }
  const match = SCOPE_TIME.exec(rest);
  if (!match) return null;
  const [, dayWord, week, weekday, month, dayOfMonth, whichMonth, monthDay, part, digitalHour, digitalMinute, spokenHour, spokenMinute] = match;
  const dated = dayWord !== undefined || weekday !== undefined || month !== undefined || monthDay !== undefined;
  // A repeat has no day of its own, and a weekend no other: "每天明天的提醒" and "週末明天的提醒" name nothing.
  if (dated && (scope.repeat !== undefined || scope.weekend !== undefined)) return null;
  if (scope.weekend !== undefined && (part === '明早' || part === '明晚' || part === '今晚')) return null;
  if (dayWord !== undefined) scope.day = SCOPE_DAY[dayWord];
  if (weekday !== undefined) scope.weekday = { day: WEEKDAY[weekday], week: week === '下下' ? 2 : week === '下' ? 1 : week ? 0 : null };
  if (month !== undefined) {
    // "12/20", "12月20號" and "十二月二十號" are the same date.
    const m = number(month);
    const d = number(dayOfMonth);
    if (m === null || d === null || m < 1 || m > 12 || d < 1 || d > 31) return null;
    scope.date = { month: m, day: d };
  }
  if (monthDay !== undefined) {
    const day = number(monthDay);
    if (day === null || day < 1 || day > 31) return null;
    scope.monthDay = { day, month: whichMonth === undefined ? null : /下/u.test(whichMonth) ? 'next' : 'this' };
  }
  if (part !== undefined && !dated && scope.repeat === undefined) {
    if (part === '明早' || part === '明晚') scope.day = 1;
    else if (part === '今晚') scope.day = 0;
  }
  if (digitalHour !== undefined) {
    const hour = Number(digitalHour);
    const minute = Number(digitalMinute);
    if (hour > 23 || minute > 59) return null;
    scope.from = hour * 60 + minute;
    scope.to = scope.from + 1;
  } else if (spokenHour !== undefined) {
    let hour = number(spokenHour);
    const tail = (spokenMinute ?? '').replace(/\s*分?$/u, '');
    const minute =
      tail === '半' ? 30 : tail === '一刻' ? 15 : /^[二兩两]刻$/u.test(tail) ? 30 : tail === '三刻' ? 45 : tail && tail !== '整' ? (number(tail) ?? -1) : 0;
    if (hour === null || hour > 23 || minute < 0 || minute > 59) return null;
    // The clock is read the way parseAgentWhen reads it, so that a reminder set with the same words is found.
    // "晚上一點" is after midnight, on a day this does not work out: the reminder's text is the way to name it.
    if (part !== undefined && /晚上|今晚|明晚|睡前/u.test(part) && hour >= 1 && hour <= 4) return null;
    if (part !== undefined && EVENING.test(part) && hour < 12) hour += 12;
    else if (part === '半夜' && hour >= 9 && hour < 12) hour += 12;
    else if (part === '中午' && hour < 11) hour += 12;
    else if (part === '凌晨' && hour === 12) hour = 0;
    else if (part === undefined && hour >= 1 && hour <= 11) scope.later = (hour + 12) * 60 + minute;
    if (hour > 23) return null;
    scope.from = hour * 60 + minute;
    scope.to = scope.from + 1;
  } else if (part !== undefined) {
    [scope.from, scope.to] = SCOPE_PART[part];
  }
  return scope.repeat !== undefined || dated || scope.weekend !== undefined || scope.day !== undefined || scope.from !== undefined ? scope : null;
}

/** 取消提醒交作業 / 不用提醒我倒垃圾了 / 取消全部提醒 / 把交作業的提醒取消 / 所有提醒都取消 / 把明天的提醒取消 / 取消提醒 */
export function parseAgentReminderRemoval(input: string): AgentReminderRemoval | null {
  const text = agentPlainText(input, 120)
    .normalize('NFKC')
    .replace(/[。.!！~～\s]+$/u, '')
    // "不用提醒我倒垃圾了，謝謝": thanks are not part of what is named.
    .replace(/[，,、\s]*(?:謝謝(?:你|妳|您)?|謝啦|謝了|感謝|感恩|thanks|thx)$/iu, '')
    .replace(/[。.!！~～\s]+$/u, '')
    // "取消提醒交作業好了" / "把明天的提醒取消算了": said to settle it, not part of what is named.
    .replace(/(?<=\S)(?:好了|算了|就好)$/u, '');
  if (!text || text.length > 60 || /[?？]$|嗎$/u.test(text)) return null;
  if (REMINDER_ALL_FRONTED.test(text)) return { all: true };
  const named = (topic: string): AgentReminderRemoval | null => {
    const scope = reminderScope(topic);
    if (scope) return { all: false, topic, scope };
    // A time this cannot place ("三天後", "下個月", "晚上一點") is not what a reminder says either: matched
    // against the texts it would only come back as "no such reminder", which may well be false.
    const when = parseAgentWhen(topic, 0);
    if ((when && !when.rest.trim()) || ONLY_TELLING.test(topic.replace(/\s+/gu, ''))) return null;
    return { all: false, topic };
  };
  const fronted = REMINDER_FRONTED.exec(text);
  if (fronted) {
    const topic = fronted[1].trim();
    if (REMOVAL_ONLY_EVERY.test(topic) || (!topic && fronted[2])) return { all: true };
    // "把提醒取消" names no reminder: it can only mean the one there is.
    if (!topic) return { all: false, topic: '', unnamed: true };
    // "老師把明天的提醒取消" is not said to the assistant.
    return !/[把被讓]/u.test(topic) ? named(topic) : null;
  }
  // Without 把, a time names the reminders as clearly as "all of them" does; anything else is left alone.
  const timed = REMINDER_TIMED_FRONTED.exec(text);
  if (timed) {
    const scope = reminderScope(timed[1].trim());
    if (scope) return { all: false, topic: timed[1].trim(), scope };
  }
  const cancelled =
    /^(?:請|麻煩)?(?:你)?(?:幫我)?(?:取消|刪掉|刪除|移除|清除|清掉)(?:掉|一下)?(.*?)(?:的)?提醒(?:事項(?=$|[了囉啦喔哦啊呀耶吧]))?(?:我)?(.*?)(?:了|囉|啦|喔|哦|啊|呀|耶|吧)*$/u.exec(text);
  // "取消提醒通知" / "取消提醒音效" / "取消提醒要怎麼做" are about the feature or how to use it, not about a reminder.
  // "取消提醒時間到了" names the reminder that says only that.
  if (cancelled && /^(?:的)?(?:時間(?!到)|音效|聲音|鈴聲|功能|設定|通知|推播|權限|方法|方式|按鈕|頁面|開關|頻率|清單|列表)|怎麼|怎樣|如何|在哪|哪裡/u.test(cancelled[2])) return null;
  const match =
    cancelled ??
    // A run of closing particles is tone: "不用提醒我倒垃圾了啦" names 倒垃圾, and "不用提醒我了啦" names nothing.
    /^(?:請|麻煩)?(?:你)?(?:不用|不必|別|不要)(?:再)?提醒我(.*?)()(?:了|囉|啦|喔|哦|啊|呀|耶)*$/u.exec(text);
  if (!match) return null;
  const topic = `${match[1]} ${match[2]}`
    .replace(/^\s*(?:要|去|記得)\s*/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
  // "取消提醒" asks for a cancellation without naming one, and so does one said with only tone after it
  // ("取消提醒好了", "取消提醒算了", "取消提醒一下"). "不用提醒我了" asks for quiet, which is not this.
  if (!topic || /^(?:了|囉|啦|喔|哦|啊|呀|耶|吧|的|好|算|一下|先|就)+$/u.test(topic)) {
    // "取消提醒了" may just as well say that it was cancelled, or ask whether it was.
    return cancelled && !/提醒(?:事項)?了$/u.test(text) ? { all: false, topic: '', unnamed: true } : null;
  }
  if (REMOVAL_ONLY_EVERY.test(topic)) return { all: true };
  return named(topic);
}

function minuteOfTaipeiDay(at: number): number {
  return Math.floor((at - agentDayStart(at)) / MINUTE);
}

/** The start of the Taipei day a scope names, or null when it names none (or one that does not exist). */
function scopeDay(scope: AgentReminderScope, now: number): number | null | undefined {
  const today = agentDayStart(now);
  if (scope.day !== undefined) return today + scope.day * DAY;
  if (scope.weekday) {
    // Weeks run Monday to Sunday, as parseAgentWhen reads them; a bare weekday is its next coming, today included.
    const offset = ((scope.weekday.day + 6) % 7) - ((weekdayOf(today) + 6) % 7);
    let delta = offset + (scope.weekday.week === 2 ? 14 : scope.weekday.week === 1 ? 7 : 0);
    if (scope.weekday.week === null && delta < 0) delta += 7;
    return today + delta * DAY;
  }
  if (scope.date) {
    const year = new Date(today + TAIPEI_OFFSET).getUTCFullYear();
    for (const y of [year, year + 1]) {
      const candidate = taipeiDate(y, scope.date.month, scope.date.day);
      if (candidate !== null && candidate >= today) return candidate;
    }
    return null;
  }
  if (scope.monthDay) return dayOfMonthStart(today, scope.monthDay.day, scope.monthDay.month);
  // Weeks run Monday to Sunday: said on a Sunday, "週末" began the day before.
  if (scope.weekend !== undefined) return today + (5 - ((weekdayOf(today) + 6) % 7) + scope.weekend * 7) * DAY;
  return undefined;
}

/**
 * The open reminders a time scope names, and the repeating ones it leaves alone. A day names one
 * occurrence, and one occurrence of a repeating reminder cannot be cancelled by itself: those are
 * returned as `repeating`, so that the answer can say they still stand.
 */
export function agentRemindersInScope(
  reminders: readonly AgentReminder[],
  scope: AgentReminderScope,
  now: number,
): { targets: AgentReminder[]; repeating: AgentReminder[] } {
  const none = { targets: [], repeating: [] };
  if (!validInstant(now) || !Array.isArray(reminders)) return none;
  const open = reminders
    .filter((item) => !!item && typeof item === 'object' && item.doneAt === null && validInstant(item.at))
    .sort((a, b) => a.at - b.at || agentCompareCodeUnits(a.id, b.id));
  if (scope.latest) {
    const byNewest = [...open].sort((a, b) => b.createdAt - a.createdAt || agentCompareCodeUnits(a.id, b.id));
    // Two set at the same moment: nothing says which of them is "the last one", so neither is.
    const newest = byNewest.length > 1 && byNewest[0].createdAt === byNewest[1].createdAt ? undefined : byNewest[0];
    const justSet = !!newest && now - newest.createdAt >= 0 && now - newest.createdAt <= HOUR;
    if (scope.latest === 'this') {
      // "這個提醒" is the one on screen: the one whose time has come, or else the one just set.
      const due = open.filter((item) => item.at <= now && now - item.at <= AGENT_REMINDER_LAPSE_MS);
      return { targets: due.length === 1 ? due : !due.length && justSet ? [newest] : [], repeating: [] };
    }
    return { targets: newest && (scope.latest === 'last' || justSet) ? [newest] : [], repeating: [] };
  }
  const named = scopeDay(scope, now);
  if (named === null) return none;
  const from = scope.from;
  const to = scope.to;
  const clocked = from !== undefined && to !== undefined;
  /** A part of day ("晚上") rather than one minute ("九點"). */
  const span = clocked && (to - from + 24 * 60) % (24 * 60) > 1;
  const within = (minute: number, start: number, end: number) => (start <= end ? minute >= start && minute < end : minute >= start || minute < end);
  const kind = (item: AgentReminder) =>
    scope.repeat === undefined ||
    (item.repeat !== null && (scope.repeat === 'any' || item.repeat === scope.repeat) && (scope.on === undefined || weekdayOf(item.at) === scope.on));
  /** A weekend is two days; everything else that names a day names one. */
  const days = scope.weekend !== undefined ? 2 : 1;
  /** Whether the reminder is due on a named day at all: a repeating one from its next time on. */
  const onDay = (item: AgentReminder) => {
    if (named === undefined) return true;
    const first = agentDayStart(item.at);
    for (let day = named; day < named + days * DAY; day += DAY) {
      if (!item.repeat) {
        if (first === day) return true;
      } else if (day >= first) {
        const weekday = weekdayOf(day);
        if (item.repeat === 'daily' || (item.repeat === 'weekdays' ? weekday >= 1 && weekday <= 5 : weekday === weekdayOf(first))) return true;
      }
    }
    return false;
  };
  const pick = (shift: number) =>
    open.filter((item) => kind(item) && onDay(item) && (!clocked || within(minuteOfTaipeiDay(item.at), from + shift, to + shift)));
  let found = pick(0);
  // "九點" is also 21:00.
  let later = scope.later !== undefined && from !== undefined ? pick(scope.later - from) : [];
  // "晚上的提醒" / "九點的提醒" name no day: the next day that has one is meant, not every day there is.
  if (named === undefined && clocked && scope.repeat === undefined && found.length + later.length > 0) {
    const soonest = Math.min(...[...found, ...later].map((item) => agentDayStart(item.at)));
    found = found.filter((item) => agentDayStart(item.at) === soonest);
    later = later.filter((item) => agentDayStart(item.at) === soonest);
  }
  if (!found.length) found = later;
  // Named by its repeat or by its clock, a repeating reminder is the thing meant; a day or a part of day names only one of its times.
  const whole = scope.repeat !== undefined || (named === undefined && !span);
  return {
    targets: found.filter((item) => whole || !item.repeat),
    repeating: found.filter((item) => !whole && !!item.repeat),
  };
}

/** The open reminders a removal names. A removal that names them by time needs `now` to place the day. */
export function agentRemindersMatching(
  reminders: readonly AgentReminder[],
  removal: AgentReminderRemoval,
  now?: number,
): AgentReminder[] {
  const open = reminders.filter((item) => item.doneAt === null);
  if (removal.all === true) return open;
  // Nothing named: the only reminder there is, and none of them when there are several.
  if (removal.unnamed === true) return open.length === 1 ? open : [];
  if (removal.scope !== undefined && now !== undefined) return agentRemindersInScope(reminders, removal.scope, now).targets;
  const flat = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
  const needle = flat(removal.topic);
  if (!needle) return [];
  // A lone particle or function word ("了", "的", "a") names nothing, unless it is all the reminder says.
  const weak = needle.length === 1 && (!/^\p{Script=Han}$/u.test(needle) || /^[了的啦喔哦吧啊呀耶囉嗎呢我你妳要去在是有個和跟也都就還再]$/u.test(needle));
  return open.filter((item) => {
    const text = flat(item.text);
    return weak ? text === needle : text.includes(needle) || (needle.length >= 2 && needle.includes(text));
  });
}

const REMINDER_INSIGHT = /^reminder:(rem_[0-9a-f]{16}):/u;

/** One insight per occurrence, so tomorrow's repeat is raised afresh. */
export function agentReminderInsightId(reminder: Pick<AgentReminder, 'id' | 'at'>): string {
  return `reminder:${reminder.id}:${Math.trunc(reminder.at / MINUTE)}`;
}

export function agentReminderIdOfInsight(insightId: string): string | null {
  return REMINDER_INSIGHT.exec(insightId)?.[1] ?? null;
}
