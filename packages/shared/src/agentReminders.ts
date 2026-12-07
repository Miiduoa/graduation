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
};

const PARTS = '凌晨|清晨|一早|明早|明晚|今晚|早上|上午|中午|下午|傍晚|晚上|半夜|睡前';
/** A part of day or a clock right after a day-sized span: "三天後早上九點" picks the day, not the instant. */
const TIME_FOLLOWS = new RegExp(`^\\s*(?:的)?\\s*(?:${PARTS}|\\d{1,2}\\s*[:：]\\s*\\d{2}|${NUM}\\s*[點時])`, 'u');
/** A spoken clock: "九點" / "八點半" / "八點一刻" / "十點零五分". "第二點" is an ordinal. */
const SPOKEN_CLOCK = `(?<![第\\d])(${NUM})\\s*[點时時]\\s*(半|[一二兩两三]刻|${NUM}\\s*分?|整)?`;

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
  /[一二兩两三四五六七八九]{2}\s*個?\s*(?:天|週|周|星期|禮拜|月)\s*(?:之後|以後|後)|(?:幾|好幾|十多|多)\s*個?\s*(?:天|週|周|星期|禮拜|月)\s*(?:之後|以後|後)|過(?:幾|一兩|兩三)天|月底|月初|月中|下個?月|個月(?:之後|以後|後)|[百千萬來]\s*個?\s*(?:分鐘|分|小時|鐘頭|天|週|周|星期|禮拜|年)\s*(?:之後|以後|後)|(?:\d|[一二兩两三四五六七八九十半])\s*個?\s*年(?:之後|以後|後)/u;

function taipeiDate(year: number, month: number, dayOfMonth: number): number | null {
  const at = Date.UTC(year, month - 1, dayOfMonth) - TAIPEI_OFFSET;
  const check = new Date(at + TAIPEI_OFFSET);
  // 2/30 does not exist; Date.UTC would silently roll it into March.
  return check.getUTCMonth() === month - 1 && check.getUTCDate() === dayOfMonth ? at : null;
}

/**
 * Read one time expression out of a sentence, in Taipei time.
 * Returns null when the sentence names no time, or names one too vaguely to schedule.
 */
export function parseAgentWhen(input: string, now: number): AgentWhen | null {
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

  const take = (pattern: RegExp): RegExpExecArray | null => {
    const match = pattern.exec(rest);
    if (match) rest = cut(rest, match);
    return match;
  };
  const year = new Date(dayStart + TAIPEI_OFFSET).getUTCFullYear();
  /** A bare weekday means its next occurrence, so it may still move a week ahead. */
  let weekly = false;
  const span = day !== null;
  if (!span) {
    const full = take(/(?<!\d)(\d{4})\s*[-/年]\s*(\d{1,2})\s*[-/月]\s*(\d{1,2})\s*(?:日|號)?(?!\d)/u);
    if (full) {
      const y = Number(full[1]);
      if (y < year - 1 || y > year + 5) return null;
      day = taipeiDate(y, Number(full[2]), Number(full[3]));
      if (day === null) return null;
    }
  }
  if (!span && day === null) {
    // "第3/4頁" and "3/4章" are pages and fractions, not March 4.
    const date = take(/(?<![\d/第])(\d{1,2})\s*(?:\/|月)\s*(\d{1,2})\s*(?:日|號)?(?![\d/]|\s*(?:頁|章|題|節))/u);
    if (date) {
      const month = Number(date[1]);
      const dayOfMonth = Number(date[2]);
      if (month < 1 || month > 12 || dayOfMonth < 1 || dayOfMonth > 31) return null;
      // The nearest such date that is not more than ~30 days gone: "12/25" said on 12/31 is a
      // date that just passed (reported as past), "1/1" said then is next year's.
      for (const y of [year - 1, year, year + 1]) {
        const candidate = taipeiDate(y, month, dayOfMonth);
        // Never more than a year ahead: "2/29" said in a common year is not two years off.
        if (candidate !== null && candidate >= dayStart - 30 * DAY && candidate <= dayStart + 366 * DAY) {
          day = candidate;
          break;
        }
      }
      if (day === null) return null;
    }
  }
  if (!span && day === null) {
    // "一週一次" / "兩週一" are frequencies and "這週三個晚上" a count, not a weekday;
    // "週五個人報告" still is one.
    const week = take(/(下下|下|這|本)?\s*個?\s*(?<![\d零一二兩两三四五六七八九十])(?:週|周|星期|禮拜)\s*([一二三四五六日天])(?!次|個(?!人|別))/u);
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
    const named = take(/(大後天|後天|明天|明日|今天|今日)/u);
    if (named) day = dayStart + NAMED_DAY[named[1]] * DAY;
  }
  const part = take(new RegExp(`(${PARTS})`, 'u'));
  const label = part?.[1] ?? '';
  if (label && day === null) {
    if (label === '明早' || label === '明晚') day = dayStart + DAY;
    else if (label === '今晚') day = dayStart;
  }
  let clock = take(/(\d{1,2})\s*[:：]\s*(\d{2})/u);
  const digital = !!clock;
  if (!clock) {
    // "第二點" is an ordinal, not two o'clock.
    const spoken = new RegExp(SPOKEN_CLOCK, 'u').exec(rest);
    // "八點四刻" is no quarter there is; better to ask than to read it as 8:04.
    if (spoken && /^\s*刻/u.test(rest.slice(spoken.index + spoken[0].length))) return null;
    // "多喝一點水" is an amount, not one o'clock.
    if (spoken && !(spoken[1] === '一' && !spoken[2] && !label)) {
      clock = spoken;
      rest = cut(rest, spoken);
    }
  }
  let hour: number | null = null;
  let minute = 0;
  const wake = /起床|早起|晨|早餐|日出/u.test(text);
  if (clock) {
    hour = number(clock[1]);
    const tail = (clock[2] ?? '').replace(/\s*分?$/u, '');
    minute = digital
      ? Number(clock[2])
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
    // "3 點" with nothing else said means the afternoon, unless it is about getting up.
    else if (!label && !digital && hour >= 1 && hour <= 5 && !wake) hour += 12;
  }
  if (day === null && hour === null && !label) {
    const soon = /等一下|待會兒?|等會兒?|等等|晚點|晚一點|稍後|稍晚|過一會兒?/u.exec(text);
    return soon ? { at: now + 30 * MINUTE, rest: cut(text, soon), exact: false, past: false } : null;
  }
  let exact = hour !== null;
  if (hour === null) hour = label ? PART_DEFAULT[label] : 9;
  let at = (day ?? dayStart) + hour * HOUR + minute * MINUTE;
  let past = false;
  let ask = false;
  if (at <= now) {
    // 00:30 is never 12:30, and a wake-up time is never moved to the evening.
    // A dated digital time or a zero-padded hour is explicit. Preserve the existing
    // next-occurrence convention only for spoken times and undated shorthand like 8:30.
    const ambiguous = !digital || (day === null && clock?.[1].length === 1);
    const laterToday = !!clock && ambiguous && !label && !wake && hour >= 1 && hour < 12 && at + 12 * HOUR > now;
    if (day === null) {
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
};

const EVERY =
  /每(?:個)?(?:週|周|星期|禮拜)(?:的)?([一二三四五六日天])?|平日|每個?(?:上課日|工作日)|(?:週|周)一到(?:週|周)五|每天|每日|天天|每晚|每個?早上|每個?晚上|每早/u;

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
  /什麼|甚麼|啥|哪|多少|怎麼|怎樣|如何|為什麼|為何|是不是|有沒有|要不要|是否|對不對|幾點|幾號|幾月|幾時|何時|多久|幾(?!何)\S?(?:呢|啊|呀)?$/u;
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
  '(?:特別|一定要?|務必|千萬要?|順便|記得要?|可?(?:不要|別)忘(?:了|記)(?:要)?|到時候?|屆時|改天|下次|哪天|有一天|過(?:兩|一)天|過一?陣子' +
  '|(?<![明今清])[早快]一?點|準時|按時|即時|及時|大聲|小聲|盡量|儘量|盡快|儘快|趕快|馬上|立刻|直接|好好' +
  '|(?:提前|提早|事先|預先)(?:\\s*(?:\\d+|[一二兩两三四五六七八九十半]+)\\s*個?(?:分鐘|小時|天|週|周|星期|禮拜))?' +
  '|常常|經常|時常|不時|隨時|定期|定時|每次|一直|持續|不斷|(?<![很好許太更最不麼眾諸大居繁過])多|(?<![首京成大古國故帝])都' +
  // One character is an adverb only where it is not the end of a word: "書要還" returns a book, "很重要" is important.
  '|也|(?<![成遷將早高屈造])就|(?<![歸償退交要該得去來])還(?:要|是)?|(?<![重需必主摘綱只想扼首機紀概簡提大])要)';
/** Those words right before the verb: "明天特別提醒我交作業", "明天別忘了提醒我", "改天再提醒我". */
const ASK_ADVERB = new RegExp(`${TELLING}+$`, 'u');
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
const MOMENT = /到時|屆時|改天|下次|哪天|有一天|過(?:兩|一)天|過一?陣子|提前|提早|事先|預先|[早快]一?點|準時|按時|順便/u;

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
    // "不要忘記提醒我…" / "別忘了叫我起床" ask for the reminder; only the plain "不要提醒我" refuses.
    .replace(/^(?:請)?(?:你)?(?:不要|別|不能|不可以)忘(?:記|了|掉)(?:了)?(?:要)?/u, '');
  if (plain.length < 4 || plain.length > 100) return null;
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
  const match =
    // The 時 of "下課時" is not part of the task; the 時 of 隨時 / 準時 / 屆時 / 半小時 is part of a word.
    /^(?:請|麻煩)?(?:你)?(?:記得|到時候|到時|可以|能不能|可不可以)?(.*?)(?:的時候|(?<![隨不定準按屆到即及同平有臨暫小])時)?(?:再)?(提醒|叫|通知)(?:一下)?我(?:一下|一聲)?(.*)$/u.exec(text) ??
    /^(?:please\s+)?()(remind) me (?:to\s+)?(.*)$/iu.exec(text);
  if (!match) return null;
  const before = match[1].trim();
  const verb = match[2].toLowerCase() === 'remind' ? '提醒' : match[2];
  const after = match[3].trim();
  // "明天不要提醒我" / "明天就不用再叫我了" / "明天要不要提醒我" refuse or ask; they set nothing.
  // "特別提醒我" / "分別提醒我" are not 別.
  if (/(?:不用|不必|(?<![特分區識類告個級辨])別|不要|不需要|不需|無須|毋須|甭)(?:再)?$/u.test(before)) return null;
  // "你昨天沒提醒我" / "你忘了提醒我交作業" report a lapse; "別忘了提醒我" is a request.
  if (/(?:沒有?|(?<!不要|別)忘(?:了|記)(?:了)?)$/u.test(before)) return null;
  // "你都不提醒我" / "都沒人提醒我" / "你很少提醒我" complain; they ask for nothing to be set.
  if (/(?:不|不會|不肯|不想|不太|沒有?人|無人|很少|難得|懶得|從未|從來沒有?)$/u.test(before)) return null;
  // "有消息提醒我" is a standing watch, not a timed reminder.
  if (!after && /有(?:新)?(?:的)?(?:消息|公告|更新|通知|動態)|出來|公布|公佈|開放報名|放榜/u.test(before)) return null;
  // Words about the telling come off the end of the lead: "明天特別提醒我交作業", "改天再提醒我".
  const said = ASK_ADVERB.exec(before)?.[0] ?? '';
  let lead = before.slice(0, before.length - said.length).trim();
  // "之後提醒我" / "以後都提醒我": what is left of the lead names no task either.
  const afterwards = AFTERWARDS.test(lead);
  if (afterwards) lead = '';
  // "多提醒我" / "隨時提醒我" / "以後都提醒我" ask for a habit, which is nothing to schedule.
  const habit = HOW_OFTEN.test(said);
  // "特別提醒我" / "記得提醒我" / "到時候提醒我" still ask for a reminder with nothing else said.
  const adverb = !habit && (said !== '' || afterwards || /^(?:請|麻煩)?(?:你)?(?:記得|到時候?)/u.test(text));
  let whole = `${lead} ${after}`.trim();
  // "叫我起床" and "記得叫我" ask for a reminder even before a time is named; "我媽都叫我起床"
  // reports something, and "叫我小安" / "叫我一聲" are not reminders at all.
  const wakeCall =
    verb === '叫' &&
    lead.replace(EVERY, '').trim() === '' &&
    (/^(?:起床|起來)(?:喔|哦|啦|吧|囉)?$/u.test(after) || (!after && adverb));

  let repeat: AgentReminderRepeat | null = null;
  const every = EVERY.exec(whole);
  if (every) {
    const word = every[0];
    repeat = /平日|上課日|工作日|到/u.test(word) ? 'weekdays' : /週|周|星期|禮拜/u.test(word) ? 'weekly' : 'daily';
    const stand = repeat === 'weekly' && every[1] ? `週${every[1]}` : /晚/u.test(word) ? '晚上' : /早/u.test(word) ? '早上' : '';
    whole = `${whole.slice(0, every.index)}${stand}${whole.slice(every.index + word.length)}`.trim();
  }

  let anchor: AgentReminderRequest['anchor'] = null;
  const afterClass = /(?:這堂課?|這節課?)?(?:下課|上完課|課後)(?:之後|以後|後|的時候|時)?/u.exec(whole);
  const beforeClass = /(?:下一?堂課?|下節課?)?(?:上課|課)(?:之前|以前|前)/u.exec(whole);
  const when = parseAgentWhen(whole, now);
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
  const body = (when ? when.rest : whole)
    .replace(/^(?:[，,、:：]\s*)+/u, '')
    // What is left of "今天開始…" / "從今天起…" once the day is taken out.
    .replace(/^(?:從\s*)?(?:開始|起)\s+/u, '')
    // What is left of "以後每天早上八點…" / "每次上課前…" once the time is taken out.
    .replace(/^(?:以後|之後|今後|往後|從今以後|從現在開始|從現在起|每一?次)\s+/u, '')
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
    .replace(/^(?:一次|一遍|一回|一下下?|沒事|有空|有時間|等我(?:一下)?|時間到了?)(?:的話|的時候|時)?$/u, '');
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
  const written = text.slice(0, text.length - match[3].length).replace(/\s+/gu, '');
  if (!ASKING_TASK.test(written) && LEAD_QUESTION.test(written)) return null;
  let at = when && !when.past && !when.ask ? when.at : null;
  let past = when?.past ?? false;
  // "今天開始每天早上八點" said at 10:00: today's first time has gone by, the repeat has not.
  if (when && repeat && (when.past || when.ask)) {
    at = nextAgentReminderAt({ at: when.at, repeat }, now);
    past = false;
  }
  if (at !== null && repeat === 'weekdays') at = nextAgentReminderAt({ at, repeat }, at - 1);
  return {
    text: agentPlainText(unheld(body), 80) || AGENT_REMINDER_PLACEHOLDER,
    at,
    exact: when?.exact ?? false,
    past,
    repeat,
    anchor,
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

export type AgentReminderRemoval = { all: true } | { all: false; topic: string };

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
const REMINDER_ALL_FRONTED = new RegExp(
  `^${REMOVAL_LEAD}(?:${REMOVAL_EVERY}(?:的)?提醒(?:事項)?${REMOVAL_EACH}?|提醒(?:事項)?${REMOVAL_EACH}|把(?:你)?(?:要)?提醒我的(?:事情|事|東西|項目)?${REMOVAL_EACH}?)${REMOVAL_VERB}(?:吧)?$`,
  'u',
);

/** 取消提醒交作業 / 不用提醒我倒垃圾了 / 取消全部提醒 / 把交作業的提醒取消 / 所有提醒都取消 */
export function parseAgentReminderRemoval(input: string): AgentReminderRemoval | null {
  const text = agentPlainText(input, 120)
    .normalize('NFKC')
    .replace(/[。.!！~～\s]+$/u, '');
  if (!text || text.length > 60 || /[?？]$|嗎$/u.test(text)) return null;
  if (REMINDER_ALL_FRONTED.test(text)) return { all: true };
  const fronted = REMINDER_FRONTED.exec(text);
  if (fronted) {
    const named = fronted[1].trim();
    if (REMOVAL_ONLY_EVERY.test(named) || (!named && fronted[2])) return { all: true };
    // "把提醒取消" names no reminder, and "老師把明天的提醒取消" is not said to the assistant.
    return named && !/[把被讓]/u.test(named) ? { all: false, topic: named } : null;
  }
  const match =
    /^(?:請|麻煩)?(?:你)?(?:幫我)?(?:取消|刪掉|刪除|移除|清除|清掉)(?:掉)?(.*?)(?:的)?提醒(?:我)?(.*?)(?:了|吧)?$/u.exec(text) ??
    /^(?:請|麻煩)?(?:你)?(?:不用|不必|別|不要)(?:再)?提醒我(.*?)()(?:了|囉|啦)?$/u.exec(text);
  if (!match) return null;
  const topic = `${match[1]} ${match[2]}`
    .replace(/^\s*(?:要|去|記得)\s*/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!topic) return null;
  if (REMOVAL_ONLY_EVERY.test(topic)) return { all: true };
  return { all: false, topic };
}

export function agentRemindersMatching(reminders: readonly AgentReminder[], removal: AgentReminderRemoval): AgentReminder[] {
  const open = reminders.filter((item) => item.doneAt === null);
  if (removal.all === true) return open;
  const flat = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
  const needle = flat(removal.topic);
  if (!needle) return [];
  return open.filter((item) => flat(item.text).includes(needle) || (needle.length >= 2 && needle.includes(flat(item.text))));
}

const REMINDER_INSIGHT = /^reminder:(rem_[0-9a-f]{16}):/u;

/** One insight per occurrence, so tomorrow's repeat is raised afresh. */
export function agentReminderInsightId(reminder: Pick<AgentReminder, 'id' | 'at'>): string {
  return `reminder:${reminder.id}:${Math.trunc(reminder.at / MINUTE)}`;
}

export function agentReminderIdOfInsight(insightId: string): string | null {
  return REMINDER_INSIGHT.exec(insightId)?.[1] ?? null;
}
