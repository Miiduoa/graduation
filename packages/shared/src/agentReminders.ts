import { sha256 } from 'js-sha256';
import { agentDayStart, agentPlainText } from './agentPerception';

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
    const soon = /等一下|待會兒?|等等|晚點|晚一點|過一會兒?/u.exec(text);
    return soon ? { at: now + 30 * MINUTE, rest: cut(text, soon), exact: false, past: false } : null;
  }
  let exact = hour !== null;
  if (hour === null) hour = label ? PART_DEFAULT[label] : 9;
  let at = (day ?? dayStart) + hour * HOUR + minute * MINUTE;
  let past = false;
  let ask = false;
  if (at <= now) {
    // 00:30 is never 12:30, and a wake-up time is never moved to the evening.
    const laterToday = !!clock && !label && !wake && hour >= 1 && hour < 12 && at + 12 * HOUR > now;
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

/**
 * Understand "提醒我…" / "…叫我…". Returns null for a question, a standing
 * watch ("有消息提醒我"), or a sentence that is not asking to be reminded.
 */
export function parseAgentReminderRequest(input: string, now: number): AgentReminderRequest | null {
  const text = agentPlainText(input, 160)
    .normalize('NFKC')
    .replace(/[。.!！~～\s]+$/u, '')
    // "不要忘記提醒我…" / "別忘了叫我起床" ask for the reminder; only the plain "不要提醒我" refuses.
    .replace(/^(?:請)?(?:你)?(?:不要|別|不能|不可以)忘(?:記|了|掉)(?:了)?(?:要)?/u, '');
  if (text.length < 4 || text.length > 100) return null;
  // A question about a time ("提醒我一下明天的會議幾點") is never a reminder to set. A question
  // mark or a sentence-final 嗎/呢 anywhere is enough: "可以提醒我嗎，明天九點" is rare enough to ask about.
  if (
    /[?？]|[嗎呢](?=$|[，,。.!！、\s])|什麼|甚麼|哪些|哪個|幾個|幾點|幾號|幾月|幾時|多少|多久|何時|啥|有沒有|是不是|怎麼|如何/u.test(
      text,
    )
  )
    return null;
  if (/^(?:不用|不必|別|不要|取消|停止|暫停)/u.test(text)) return null;
  const match =
    /^(?:請|麻煩)?(?:你)?(?:記得|到時候|到時|可以|能不能|可不可以)?(.*?)(?:的時候|時)?(?:再)?(提醒|叫|通知)(?:一下)?我(?:一下|一聲)?(.*)$/u.exec(text) ??
    /^(?:please\s+)?()(remind) me (?:to\s+)?(.*)$/iu.exec(text);
  if (!match) return null;
  const before = match[1].trim();
  const verb = match[2].toLowerCase() === 'remind' ? '提醒' : match[2];
  const after = match[3].trim();
  // "明天不要提醒我" / "明天就不用再叫我了" / "明天要不要提醒我" refuse or ask; they set nothing.
  // "特別提醒我" / "分別提醒我" are not 別.
  if (/(?:不用|不必|(?<![特分區識類告個級辨])別|不要|不需要|不需|無須|毋須|甭)(?:再)?$/u.test(before)) return null;
  // "有消息提醒我" is a standing watch, not a timed reminder.
  if (!after && /有(?:新)?(?:的)?(?:消息|公告|更新|通知|動態)|出來|公布|公佈|開放報名|放榜/u.test(before)) return null;
  let whole = `${before} ${after}`.trim();
  // "叫我起床" and "記得叫我" ask for a reminder even before a time is named; "我媽都叫我起床"
  // reports something, and "叫我小安" / "叫我一聲" are not reminders at all.
  const wakeCall =
    verb === '叫' &&
    before.replace(EVERY, '').trim() === '' &&
    (/^(?:起床|起來)(?:喔|哦|啦|吧|囉)?$/u.test(after) || (!after && /^(?:請|麻煩)?(?:你)?記得叫我/u.test(text)));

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
  const body = (when ? when.rest : whole)
    .replace(/^(?:[，,、:：]\s*)+/u, '')
    // What is left of "今天開始…" / "從今天起…" once the day is taken out.
    .replace(/^(?:從\s*)?(?:開始|起)\s+/u, '')
    // "去" stays: "去實驗室" without it would read as just a place.
    .replace(/^(?:要記得|記得|要|該|得|說)\s*/u, '')
    .replace(/(?:[，,、]\s*)+$/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!body && !when && !anchor && !wakeCall) return null;
  let at = when && !when.past && !when.ask ? when.at : null;
  let past = when?.past ?? false;
  // "今天開始每天早上八點" said at 10:00: today's first time has gone by, the repeat has not.
  if (when && repeat && (when.past || when.ask)) {
    at = nextAgentReminderAt({ at: when.at, repeat }, now);
    past = false;
  }
  if (at !== null && repeat === 'weekdays') at = nextAgentReminderAt({ at, repeat }, at - 1);
  return {
    text: agentPlainText(body || '時間到了', 80),
    at,
    exact: when?.exact ?? false,
    past,
    repeat,
    anchor,
  };
}

/** Within the range a Date can hold, so every later date computation stays finite. */
function validInstant(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= 8.64e15;
}

export function createAgentReminder(
  request: { text: string; at: number; repeat?: AgentReminderRepeat | null },
  now: number,
): AgentReminder {
  const text = agentPlainText(request.text, 80) || '時間到了';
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

/** Close one-off reminders nobody acknowledged, move repeating ones on, and drop finished ones after a day. */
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
  return changed ? kept : (reminders as AgentReminder[]);
}

/** Add a reminder; finished ones make room first. Null when the list is full. */
export function addAgentReminder(
  reminders: readonly AgentReminder[],
  reminder: AgentReminder,
  now: number,
): AgentReminder[] | null {
  const live = pruneAgentReminders(reminders, now);
  const open = live.filter((item) => item.doneAt === null);
  if (open.some((item) => item.text === reminder.text && item.repeat === reminder.repeat && Math.abs(item.at - reminder.at) < MINUTE))
    return live;
  if (open.length >= AGENT_REMINDER_MAX) return null;
  return [...live, reminder].sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

/** The user acknowledged a reminder: a one-off is done, a repeating one waits for its next time. */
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
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

export function dueAgentReminders(reminders: readonly AgentReminder[], now: number): AgentReminder[] {
  return reminders
    .filter((item) => item.doneAt === null && item.at <= now && now - item.at <= AGENT_REMINDER_LAPSE_MS)
    .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
}

export type AgentReminderRemoval = { all: true } | { all: false; topic: string };

/** 取消提醒交作業 / 不用提醒我倒垃圾了 / 取消全部提醒 */
export function parseAgentReminderRemoval(input: string): AgentReminderRemoval | null {
  const text = agentPlainText(input, 120)
    .normalize('NFKC')
    .replace(/[。.!！~～\s]+$/u, '');
  if (!text || text.length > 60 || /[?？]$|嗎$/u.test(text)) return null;
  const match =
    /^(?:請|麻煩)?(?:你)?(?:幫我)?(?:取消|刪掉|刪除|移除|清除|清掉)(?:掉)?(.*?)(?:的)?提醒(?:我)?(.*?)(?:了|吧)?$/u.exec(text) ??
    /^(?:請|麻煩)?(?:你)?(?:不用|不必|別|不要)(?:再)?提醒我(.*?)()(?:了|囉|啦)?$/u.exec(text);
  if (!match) return null;
  const topic = `${match[1]} ${match[2]}`
    .replace(/^\s*(?:要|去|記得)\s*/u, '')
    .replace(/\s+/gu, ' ')
    .trim();
  if (!topic) return null;
  if (/^(?:全部|所有|每一個|一切)(?:的)?$/u.test(topic)) return { all: true };
  return { all: false, topic };
}

export function agentRemindersMatching(reminders: readonly AgentReminder[], removal: AgentReminderRemoval): AgentReminder[] {
  const open = reminders.filter((item) => item.doneAt === null);
  if (removal.all) return open;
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
