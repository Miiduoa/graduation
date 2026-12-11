import { agentActivityAreaLabel, summarizeAgentActivity } from './agentActivity';
import { activeAgentInsights } from './agentInsights';
import {
  agentMemoriesNamed,
  agentMemoriesNamedOnly,
  agentMemoryFromText,
  agentMemoryKindLabel,
  learnFromUtterance,
  type AgentMemoryCandidate,
  type AgentMindMemory,
  type AgentMindMemoryKind,
} from './agentLearning';
import {
  agentCoverageLines,
  agentPreferredName,
  askInAgentMind,
  cancelAgentReminders,
  composeAgentBrief,
  forgetInAgentMind,
  markAgentMindSeen,
  pauseAgentMind,
  rememberInAgentMind,
  remindInAgentMind,
  unwatchInAgentMind,
  watchInAgentMind,
  type AgentAskedReminder,
  type AgentMindState,
} from './agentMind';
import {
  agentAt,
  agentClock,
  agentDayStart,
  agentFreeWindows,
  agentPlainText,
  agentReachDay,
  agentSpan,
  agentWhen,
  agentWorkReaches,
  readAgentNow,
  type AgentNow,
  type AgentSignal,
  type AgentWorld,
} from './agentPerception';
import {
  AGENT_REMINDER_MAX,
  AGENT_REMINDER_PLACEHOLDER,
  agentClassTimeNamed,
  agentClassTimeSaid,
  agentEveningLeft,
  agentReminderRepeatLabel,
  agentReminderScopeMismatch,
  agentReminderSentence,
  agentReminderTextAt,
  agentReminderTextOn,
  agentRemindersInScope,
  agentRemindersMatching,
  agentToldByOthers,
  dueAgentReminders,
  nextAgentReminderAt,
  parseAgentReminderRemoval,
  parseAgentReminderRequest,
  parseAgentWhen,
  pruneAgentReminders,
  upcomingAgentReminders,
  type AgentReminder,
  type AgentReminderRemoval,
  type AgentReminderRequest,
} from './agentReminders';
import {
  AGENT_WATCH_MAX,
  agentWatchesHeldBack,
  agentWatchesKept,
  agentWatchNamesUnmatched,
  agentWatchesMatchingRemoval,
  agentWatchesUnsure,
  createAgentWatch,
  describeAgentWatch,
  parseAgentWatchRemoval,
  parseAgentWatchRequest,
  type AgentWatch,
  type AgentWatchRemoval,
  type AgentWatchRequest,
} from './agentWatch';

/**
 * Answering the user from what the assistant already perceives.
 *
 * These answers need no model and no network: they are read straight from the
 * world the device assembled, so they are available without external-data
 * consent, and they say plainly when a source is not connected instead of
 * guessing.
 */
export type AgentAskIntent =
  | { type: 'brief' }
  | { type: 'now' }
  | { type: 'today' }
  | { type: 'tomorrow' }
  | { type: 'week' }
  | { type: 'next_class' }
  /** exams: the question named a quiz or exam, which may be announced in class rather than listed. */
  | { type: 'deadlines'; range: 'today' | 'tomorrow' | 'week' | 'all'; exams?: true }
  | { type: 'free'; day: 'today' | 'tomorrow' }
  /**
   * Find time for one named thing. `quoted` titles are taken as written (an action offered on a noticed
   * deadline quotes the work's title, which may have been cut); `day` narrows it to today or tomorrow.
   */
  | { type: 'plan'; title: string; quoted: boolean; day: 'today' | 'tomorrow' | null }
  /** Which of the open work to do first. */
  | { type: 'order' }
  | { type: 'noticed' }
  | { type: 'know' }
  | { type: 'watching' }
  | { type: 'activity' }
  | { type: 'pause'; until: number }
  | { type: 'resume' }
  | { type: 'watch_add'; request: AgentWatchRequest }
  | { type: 'watch_remove'; removal: AgentWatchRemoval }
  | { type: 'remind_add'; request: AgentReminderRequest }
  | { type: 'remind_remove'; removal: AgentReminderRemoval }
  | { type: 'reminders' }
  | { type: 'remember'; candidate: AgentMemoryCandidate }
  /** `every`: the sentence said all of them ("把有關牛肉的都忘了"), so several that hold the words all go. */
  | { type: 'forget'; query: string; every?: true }
  | { type: 'forget_all' }
  | { type: 'learned'; candidates: AgentMemoryCandidate[] };

export type AgentAskReply = {
  text: string;
  links: { label: string; href: string }[];
  /** Follow-up questions the user can tap. */
  suggestions: string[];
  /** Where the answer came from, shown as a quiet provenance line. */
  basis: string;
  /** Memories saved by this turn, so the surface can offer to undo them. */
  saved: AgentMindMemory[];
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const DIGIT: Record<string, number> = { 零: 0, 一: 1, 二: 2, 兩: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };

function amount(value: string): number | null {
  const text = value.normalize('NFKC');
  if (/^\d+(?:\.\d+)?$/.test(text)) return Number(text);
  if (text === '半') return 0.5;
  if (text === '十') return 10;
  const tens = /^([一二兩两三四五六七八九])?十([一二三四五六七八九])?$/u.exec(text);
  if (tens) return (tens[1] ? DIGIT[tens[1]] : 1) * 10 + (tens[2] ? DIGIT[tens[2]] : 0);
  return text.length === 1 && text in DIGIT ? DIGIT[text] : null;
}

/** "一小時" / "30 分鐘" / "到明天" / "今晚" → the instant the pause ends. */
function pauseUntil(tail: string, now: number): number {
  const text = tail.normalize('NFKC');
  const dayStart = agentDayStart(now);
  // "一個半小時" and "一小時半" are both ninety minutes.
  const span = /(\d+(?:\.\d+)?|[零一二兩两三四五六七八九十半]+)\s*個?\s*(半)?\s*(分鐘|分|小時|鐘頭|天|min|mins|minutes?|h|hrs?|hours?)/iu.exec(text);
  if (span) {
    const count = amount(span[1]);
    const half = span[2] || /半/u.test(text.slice(span.index + span[0].length, span.index + span[0].length + 1)) ? 0.5 : 0;
    if (count !== null && count > 0) {
      const unit = /^(?:分鐘|分|min)/iu.test(span[3]) ? MINUTE : /^天/u.test(span[3]) ? DAY : HOUR;
      return now + Math.min(7 * DAY, Math.round((count + half) * unit));
    }
  }
  if (/半(?:個)?小時/u.test(text)) return now + 30 * MINUTE;
  if (/明天|明早|隔天|睡醒|起床/u.test(text)) return dayStart + DAY + 8 * HOUR;
  // Asked after midnight, "今晚" is the night already under way: it ends this morning.
  if (/今晚|晚上/u.test(text) && !/今天|今日|整天/u.test(text) && now - dayStart < 5 * HOUR) return dayStart + 7 * HOUR;
  if (/今天|今晚|今日|整天|晚上/u.test(text)) return dayStart + DAY + 7 * HOUR;
  if (/下課|這堂課/u.test(text)) return now + 2 * HOUR;
  return now + HOUR;
}

/** The sentence without its greeting and its closing marks, the spaces between its words kept. */
function spoken(input: string): string {
  return agentPlainText(input, 400)
    .normalize('NFKC')
    .replace(/^(?:(?:欸|嗨|哈囉|hello|hi|hey|nuni|請問|想問一下|想問|我想問|我想知道|可以告訴我|請告訴我|告訴我|跟我說|那就|那麼|那個(?=[，,、!！~～\s])|那(?![堂節門個]|(?:你|妳|您)(?:都|每次|每回|一直|總是|老是|固定))|所以|對了)[，,、!！~～\s]*)+/iu, '')
    .replace(/[。.!！~～\s]+$/u, '')
    .trim();
}

function tidy(input: string): string {
  return (
    spoken(input)
      // "今天 有什麼" (or a stripped control character) must read like "今天有什麼".
      .replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '')
      .trim()
  );
}

const ASKING = /[?？]$|嗎$|呢$|什麼|甚麼|啥|哪|幾|多少|怎麼|怎樣|如何|是否|有沒有|是不是/u;

/** Words that only set the scope of a deadline question (whose, when, how many), never its subject. */
const DUE_SCOPE =
  /我的|我|的|還沒有|有沒有|沒有|還有|有|還|什麼時候|什麼|哪些|啥|幾個|幾項|多少|何時|幾號|哪天|幾點|今天|今晚|今日|明天|明日|後天|這個?(?:週|周|星期|禮拜)|本(?:週|周)|最近|目前|現在|快要|快|就要|已經|是不是|是|要|會|東西|項目|事情|事|全部|所有|剩下|剩|都|也|再/gu;
const WORK_NOUN = /作業|報告|功課|小考|測驗|考試|期中|期末|專題|論文|習題|作品|心得|實驗|講義|quiz|hw|homework|assignment|project/iu;
/** Dates the student may well ask about that are never in their coursework. */
const NOT_COURSEWORK =
  /報名|申請|加退選|選課|繳費|學費|多益|托福|雅思|英檢|日檢|檢定|國考|體檢|健檢|簽證|護照|證件|學生證|信用卡|帳單|房租|租約|電費|水費|獎學金|會員|訂閱|優惠|定存|保險|駕照/iu;

/** Handing in is always the student's own work. */
const HAND_IN = /要交|該交|沒交|未交|待繳|繳交/u;
/** A time scope makes a deadline question about the student's list: "這週有什麼截止". */
const DUE_WHEN = /今天|今晚|今日|明天|明日|後天|這幾天|(?:這|本|下)個?(?:週|周|星期|禮拜)|最近|目前|現在|月底/u;

/** The text before a deadline word names the student's work, or nothing but scope. */
function ownWorkScope(prefix: string): boolean {
  return WORK_NOUN.test(prefix) || prefix.replace(DUE_SCOPE, '') === '';
}

/** What can follow "幫我安排時間" unquoted: something to do, not something to look up ("最近的班次"). */
const PLAN_VERB = /^(?:完成|做完|做|寫完|寫|處理|準備|讀完|讀|念|唸|複習|溫習|預習|交|繳|弄|趕|練習|練|背|整理|運動|健身|跑步|打球|休息)/u;
/** Groups: 1 and 2 a day, 3 a colon before what the time is for, 4 what it is for. */
const PLAN =
  /^(?:(今天|今晚|明天|明早)(?:早上|上午|中午|下午|晚上)?)?(?:請|麻煩)?(?:你)?(?:可以|能不能|可不可以|能)?(?:幫我|替我|幫忙)(?:在)?(今天|今晚|明天|明早|這幾天|最近|(?:這|本)(?:個)?(?:週|周|星期|禮拜))?(?:安排|排|規劃|找|抓|挑|空出|留)(?:一下|出|個|一個|一段|段|一點|點|些)?(?:時間|時段|空檔)(?!表|軸|點|上|內|管理|規劃|分配)(?:來|去|給我|讓我)?([:：]?)[，,\s]*(.*?)(?:(?:好|可以|行)?嗎|吧)?$/u;
const PLAN_NAMED = /^(?:請|麻煩)?(?:你)?(?:幫我|替我)(?:安排|排|規劃|找)(?:一下)?(?:完成|做|寫|讀|準備)?[「『]([^「」『』]+)[」』]的時間$/u;
const ORDER: readonly RegExp[] = [
  /^(?:請|麻煩)?(?:你)?(?:可以|能不能|可不可以)?(?:幫我|替我)?(?:排|安排|排列)(?:一下)?(?:我)?(?:的)?(?:這|那)?(?:幾|些)?(?:項|個|份)?(?:的)?(?:作業|待繳|報告|功課|項目)(?:的)?(?:先後|優先)?(?:順序|次序)(?:吧|好嗎|可以嗎|嗎)?$/u,
  /^(?:我)?(?:的)?(?:這幾項|這些)?(?:作業|待繳|報告|功課)(?:的)?(?:先後|優先)(?:順序|次序)(?:是什麼|呢|怎麼排|要怎麼排|該怎麼排)?$/u,
  /^(?:我)?(?:的)?(?:這幾項|這些)?(?:作業|待繳|報告|功課)(?:我)?(?:要|該|應該)?(?:怎麼排|先(?:做|寫|交|處理)哪(?:一)?(?:個|項|份))(?:順序)?(?:呢|好|比較好)?$/u,
  /^(?:我)?(?:要|該|應該)?先(?:做|寫|交|處理)哪(?:一)?(?:個|項|份)(?:作業|報告|功課)(?:呢|好|比較好)?$/u,
  /^哪(?:一)?(?:個|項|份)(?:作業|報告|功課)(?:要|該|應該)?(?:先|優先)(?:做|寫|交|處理)?(?:呢|好|比較好)?$/u,
];

/**
 * "幫我安排時間完成「期末報告」" / "幫我在這週找時間：考過多益" / "幫我排這幾項作業的先後順序": the actions
 * offered on what was noticed, and the ways someone types the same thing.
 */
function parseScheduling(bare: string): AgentAskIntent | null {
  if (ORDER.some((pattern) => pattern.test(bare))) return { type: 'order' };
  const named = PLAN_NAMED.exec(bare);
  if (named) return named[1].trim() ? { type: 'plan', title: named[1].trim(), quoted: true, day: null } : null;
  const match = PLAN.exec(bare);
  if (!match) return null;
  const scope = match[1] ?? match[2] ?? '';
  const day = /明/u.test(scope) ? 'tomorrow' : /今/u.test(scope) ? 'today' : null;
  const tail = match[4].trim();
  // "幫我安排時間" names nothing: it asks when there is time at all.
  if (!tail) return match[3] ? null : { type: 'free', day: day ?? 'today' };
  // In quotes the title is taken as written. A title cut short ("…「很長的標…」") or a sentence cut
  // before its closing quote still names the work it began with.
  const quote = /^(?:完成|做完|做|寫完|寫|處理|準備|讀完|讀|交)?[「『]([^「」『』]+)[」』]?$/u.exec(tail);
  if (quote?.[1].trim()) return { type: 'plan', title: quote[1].trim(), quoted: true, day };
  // After a colon anything is what the time is for; otherwise only something to do, and not a question.
  if (!match[3] && (!PLAN_VERB.test(tail) || ASKING.test(tail))) return null;
  const title = tail.replace(/[「」『』]/gu, ' ').replace(/\s+/gu, ' ').trim();
  if (!title) return null;
  // "幫我安排時間完成" stops before saying what: it is the same question as "幫我安排時間".
  if (/^(?:完成|做完|做|寫完|寫|處理|讀完|讀|念|唸|交|繳|弄|趕|背)$/u.test(title)) return match[3] ? null : { type: 'free', day: day ?? 'today' };
  return { type: 'plan', title: tail, quoted: false, day };
}

/**
 * Understand a message as something the assistant can answer from what it
 * perceives, or a standing instruction to it. Returns null for anything else,
 * so the surrounding conversation can handle the message its usual way.
 */
/**
 * "Forget everything you know about me". Forgetting can only be about memory, so 忘記/忘掉 need no
 * object ("全部忘掉"). Deleting and clearing can be about anything on screen ("全部刪掉" after a list
 * of reminders), so they count only when they name the memory or whose it is ("你記得的", "關於我的").
 * 忘了 also reports a lapse ("所有的事都忘了"), so it is an instruction only when worded as one.
 */
const FORGET_LEAD = '(?:請|麻煩)?(?:你)?(?:幫我)?';
const FORGET_EVERY = '(?:全部|所有|一切|每一?件)';
const FORGET_MEMORY = '(?:(?:你的?|助理的?)?記憶)';
const FORGET_OWNED = '(?:你記得的|你記住的|記得的|記住的|關於我的)';
const FORGET_WIPE = '(?:刪掉|刪除|清除|清掉|清空)';
/** What the user told the assistant, named as such: "我說過的" / "我跟你說的" / "以前講的". */
const FORGET_SAID =
  '(?:我(?:之前|以前)?(?:跟你|和你|對你)?(?:說過|講過|說|講|告訴過你|告訴你)的|(?:之前|以前)(?:我)?(?:跟你|和你|對你)?(?:說過|講過|說|講)的)';
/** Worded as an instruction: 忘了 after one of these is not a lapse being reported. */
const FORGET_ASKED = '(?:(?:請|麻煩)(?:你)?(?:幫我)?(?:把)?|(?:你)?幫我(?:把)?|把)';
const FORGET_ALL: readonly RegExp[] = [
  // 全部忘掉 / 把所有事都忘記 / 你記得的全部忘掉
  new RegExp(`^${FORGET_LEAD}(?:把)?(?:${FORGET_OWNED}|我的)?${FORGET_EVERY}(?:的)?(?:事情|事|${FORGET_MEMORY}|資料)?(?:都|全部)?(?:忘記|忘掉)(?:吧)?$`, 'u'),
  // 把所有的事都忘了 / 全部忘了吧
  new RegExp(`^(?:(?:請|麻煩)(?:你)?(?:幫我)?(?:把)?|(?:你)?幫我(?:把)?|把)(?:${FORGET_OWNED}|我的)?${FORGET_EVERY}(?:的)?(?:事情|事|${FORGET_MEMORY}|資料)?(?:都|全部)?忘了(?:吧)?$`, 'u'),
  new RegExp(`^(?:${FORGET_OWNED}|我的)?${FORGET_EVERY}(?:的)?(?:事情|事|${FORGET_MEMORY}|資料)?(?:都|全部)?忘了吧$`, 'u'),
  // 把你記得的都忘掉 / 你記住的刪掉吧 / 把關於我的資料都刪除
  new RegExp(`^${FORGET_LEAD}(?:把)?${FORGET_OWNED}(?:事情|事|資料)?(?:都|全部)?(?:忘記|忘掉|${FORGET_WIPE})(?:掉)?(?:吧)?$`, 'u'),
  // 把所有記憶清除 / 你記得的全部刪掉 / 把關於我的所有資料都刪掉
  new RegExp(`^${FORGET_LEAD}(?:把)?(?:${FORGET_OWNED}${FORGET_EVERY}(?:的)?(?:事情|事|記憶|資料)?|(?:我的)?${FORGET_EVERY}(?:的)?${FORGET_MEMORY})(?:都|全部)?${FORGET_WIPE}(?:掉)?(?:吧)?$`, 'u'),
  // 忘記全部的事 / 忘掉所有記憶
  new RegExp(`^${FORGET_LEAD}(?:忘記|忘掉)(?:掉)?${FORGET_EVERY}(?:的)?(?:事情|事|${FORGET_MEMORY})?$`, 'u'),
  // 清除所有記憶 / 刪除你記得的所有事 / 清除全部助理記憶
  new RegExp(`^${FORGET_LEAD}${FORGET_WIPE}(?:掉)?(?:${FORGET_OWNED}${FORGET_EVERY}(?:的)?(?:事情|事|記憶|資料)?|${FORGET_EVERY}(?:的)?${FORGET_MEMORY})$`, 'u'),
  // 清除記憶 / 幫我清空你的記憶
  new RegExp(`^${FORGET_LEAD}${FORGET_WIPE}(?:掉)?(?:你的|你記得的|助理的?)?記憶$`, 'u'),
  // 把記憶刪除 / 把我的記憶都刪掉 / 記憶全部清空: the same, said object-first ("記憶體" and "記憶卡" are not the memory).
  new RegExp(`^${FORGET_LEAD}把(?:你的?|我的|助理的?)?記憶(?:都|全部|全都)?${FORGET_WIPE}(?:掉)?(?:吧)?$`, 'u'),
  new RegExp(`^${FORGET_LEAD}(?:(?:你的?|我的|助理的?)記憶(?:都|全部|全都)?|記憶(?:都|全部|全都))${FORGET_WIPE}(?:掉)?(?:吧)?$`, 'u'),
  // 把我說過的都忘記 / 把我告訴你的事全部忘掉 / 請把我說過的一切忘了: everything, and worded as an instruction.
  new RegExp(
    `^${FORGET_ASKED}${FORGET_SAID}(?:${FORGET_EVERY}(?:的)?(?:話|事情|事|東西)?(?:都|全部|全都)?|(?:話|事情|事|東西)?(?:都|全部|全都))(?:忘記|忘掉|忘了)(?:吧)?$`,
    'u',
  ),
  // 忘掉我跟你說過的所有事 / 忘記我說過的一切
  new RegExp(`^${FORGET_LEAD}(?:忘記|忘掉)(?:掉)?${FORGET_SAID}${FORGET_EVERY}(?:的)?(?:話|事情|事|東西)?$`, 'u'),
];
/**
 * "你每件事都忘記" / "你所有事都忘記" / "你全部都忘記" complain about a memory. Asking for everything to be
 * forgotten is worded as an instruction: 請, 把, 幫我, a closing 吧, or the verb first ("忘記每一件事").
 */
const FORGET_COMPLAINT =
  /^(?:(?:你|妳)?每一?件(?:事情|事)?(?:都|全部)?|(?:你|妳)?(?:所有|一切)(?:的)?(?:事情|事)?都|(?:你|妳)全部都)(?:忘記|忘掉)$/u;
/**
 * "把不開心的事都忘了吧" / "忘掉煩惱" console someone; they are not about anything the assistant was told.
 * What names a memory says what it is about ("忘記我很煩惱期末考").
 */
const FORGET_FEELING =
  /^(?:(?:這|那)些)?(?:不開心|不愉快|不快樂|難過|傷心|煩惱|煩心|痛苦|討厭|不好|壞|悲傷|過去|以前|從前)(?:的)?(?:事情|事|回憶|記憶|東西)?$/u;
/** What the topic of a "忘記…" opens with when it only says whose words they were: "我說過的關於宿舍" names 宿舍. */
const FORGET_TOLD = new RegExp(`^(?:${FORGET_SAID})?(?:關於|有關(?![係聯心]))?`, 'u');
/** "把微積分都忘掉": the 都 is the sentence's; the 都 of 京都 or 東京都 is the name's. */
const FORGET_EVERY_AFTER = /(?<![京首成古故國帝東花港雨])(?:都|全部)$/u;
/** "忘記所有關於宿舍的事": a quantity before 關於 or 有關 is the sentence's too. */
const FORGET_EVERY_BEFORE = /^(?:所有|全部|一切)(?:的)?(?=關於|有關(?![係聯心]))/u;
/** "忘記關於宿舍的所有事" */
const FORGET_EVERY_OF = /的(?:所有|全部|一切)(?:事情|事|東西|內容)?$/u;
/** What is left of "把全部刪掉" once the verb is taken off: a quantity, not something that was remembered. */
const FORGET_NOTHING_NAMED = /^(?:你記得的|你記住的|關於我的|我的)?(?:全部|所有|一切)(?:的)?(?:事情|事|東西|內容|資料)?(?:都|全部)?$/u;
/**
 * "忘記它" / "忘記我" / "忘記我剛剛說的話" / "把記憶忘掉" point at something or name only the kind of
 * thing. What was meant is in the conversation, not in the sentence, so nothing here is looked up.
 */
const FORGET_UNNAMED = new RegExp(
  '^(?:' +
    '(?:了|的|吧|啊|呢|喔|哦|啦|它|他|她|這個?|那個?|這件事|那件事|一下|(?:這|那)(?:個|位)?人)+' +
    '|我們?|你們?|妳' +
    '|(?:你的?|我的|助理的?)?(?:記憶|資料)' +
    '|(?:(?:我|你|妳)?(?:剛剛|剛才|方才|之前|以前|上次|剛)?(?:跟你|和你|對你|跟我)?(?:說過|講過|說|講|提到|告訴過你|告訴你|記住|記得|記)的?)?' +
    '(?:這|那)?(?:一)?(?:些|件|個|句|段|則|條)?(?:話|事情|事|東西|內容)?' +
    ')$',
  'u',
);

/** How long a sentence that names only a time is read as the answer to "要什麼時候提醒你？". */
export const AGENT_ASKED_WINDOW_MS = 5 * MINUTE;

/** Words around the time in such an answer that say nothing: "好，大概明天九點吧", "改成明天九點好了", "明天九點可以嗎". */
const ANSWER_LEAD =
  /^(?:(?:好的?|好喔|好啊|嗯+|喔|哦|ok(?:ay)?|那就?|那麼|就|改成?|換成?|改到|在|於|大概|大約|差不多|應該是?|我想|可能|是)[，,、\s]*)+/iu;
const ANSWER_TAIL = /[，,、\s]*(?:好了|就好|就行|就可以了?|(?:可以|好|行|ok)嗎|可以|吧|啦|喔|哦|啊|呀|囉|唷)+$/iu;

/** What a caller passes of the assistant's state: the question it last asked, and what a sentence may point at. */
type AskedState = Pick<AgentMindState, 'asked'> & Partial<Pick<AgentMindState, 'reminders' | 'memories' | 'world' | 'settings' | 'schoolId'>>;

/** "上完微積分 交作業": what a request reads as when sitting through something is said with no 課. Groups: the verb, and what. */
const SAT_THROUGH_NAMED = /^([上下聽])完([^\s，,、。.的完課]{1,12}?)(?:之後|以後|後|的時候|時)?(?:\s|$)/u;

/** The question the assistant last asked, while it is still fresh. */
function openAsked(state: AskedState | null | undefined, now: number): AgentAskedReminder | null {
  const asked = state?.asked;
  if (!asked || typeof asked.text !== 'string' || !asked.text || typeof asked.at !== 'number') return null;
  return Number.isFinite(now) && now >= asked.at && now - asked.at <= AGENT_ASKED_WINDOW_MS ? asked : null;
}

/** Said with the time, these turn a repeat down: "明天一次就好", "只要明天", "這次就好". */
const ONLY_ONCE = /一次|這次|這一次|只要|只有|只(?=今|明|後|這|下|\d)|而已/gu;
/** "明天就好" / "週五就行": that day is enough. After only a clock ("早上八點就好") it says the time is fine. */
const IS_ENOUGH = /就好|就行|就可以/u;
/** What the words are when they ask something instead of answering. */
const NOT_AN_ANSWER =
  /[?？]|[嗎呢]$|什麼|甚麼|啥|哪|多少|怎麼|怎樣|如何|為什麼|為何|是否|有沒有|是不是|要不要|會不會|能不能|可不可以|好不好|對不對|行不行|幾(?:點|號|天|個|次|月|時)/u;
/** A clock that says which half of the day it is in: written out ("19:30"), or said with the part of the day. */
const SAYS_WHICH_HALF = /[:：]|[ap]\.?m|早|清晨|上午|中午|下午|傍晚|晚|夜|凌晨|睡前/iu;
/**
 * What is left beside the time when it is not something to be reminded of: declining ("不行", "不是"), putting off
 * ("再說"), or a remark ("很忙", "會下雨", "剛剛", "下課了"). "不要忘記帶傘" is a task.
 */
const NOT_A_TASK =
  /^(?!(?:不要|別)忘)(?:不|沒|別|甭|再(?:說|看|想|決定|約|議|問|講|來)|很|太|超|蠻|滿|挺|非常|有點|有夠|比較|好(?:忙|累|煩|冷|熱|遠|難|像|啊|喔|的)|是(?!否)|對|行|可以|應該|可能|大概|也許|或許|算了|隨便|都(?:可以|行|好)|剛剛?|剛才|已經|才|就(?:好|行|這樣)|天氣|會?下雨|放假|停課|有(?:空|事)|會(?!議|考|面|談|客|報|費|員|場|計|診))|(?:再說|再看看|再決定|再想想|再約|而已|了)$/u;

/**
 * The reminder a sentence completes when it answers the question the assistant last asked: the time the
 * assistant asked for, said by itself ("明天九點", "下課後", "每天早上八點吧") or as the request again with
 * still no task ("那明天九點提醒我"). A question about a reminder that had no task yet also takes the task
 * with the time ("明天九點交作業"), but not words that ask, decline or remark ("明天下雨嗎", "明天再說").
 * After a reminder was set at a time the assistant picked, the time said next is a new time for that one.
 * Null for anything else, and once the question is no longer fresh.
 */
function answerToAsked(input: string, now: number, state: AskedState | null | undefined): AgentReminderRequest | null {
  const asked = openAsked(state, now);
  if (!asked) return null;
  // Without the reminder in hand there is nothing to move.
  const reminders = Array.isArray(state?.reminders) ? state.reminders : [];
  const moved = asked.moves ? (reminders.find((item) => !!item && item.id === asked.moves && item.doneAt === null) ?? null) : null;
  if (asked.moves && !moved) return null;
  const heard = tidy(input).replace(ANSWER_LEAD, '').trim();
  if (!heard || heard.length > 40) return null;
  // "週五開會" asked "是幾點？" with 提前十分鐘 kept: an hour said next is the thing's, and the reminder that much before.
  if (asked.ahead && !asked.moves) {
    // "九點喔" / "九點，謝謝" / "九點開始" / "九點，提前十分鐘": the hour is what is said.
    const said = heard
      .replace(/[，,、\s]*(?:謝謝(?:你|妳|您)?|謝啦|謝了|感謝)$/u, '')
      .replace(new RegExp(`[，,、\\s]*${asked.ahead.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')}(?:提醒我?)?$`, 'u'), '')
      .replace(/(?:開始|開|喔|哦|啦|囉|吧|唷)+$/u, '')
      .trim();
    // The thing's words are read from when the question was asked: "明天開會", asked at 23:57, is still that 明天.
    const from = asked.said ?? asked.at;
    const hour = parseAgentWhen(said, from, { strict: true });
    // "週五開會" and "九點" are "週五九點開會": the hour goes after the day the thing was said with. An answer with a
    // day of its own ("明天九點") is that day instead.
    const its = parseAgentWhen(asked.text, from, { strict: true });
    const rest = its?.rest.trim() ?? '';
    const dayed = !!hour && hour.dayless !== true;
    const thing =
      its && rest && asked.text.endsWith(rest) ? `${dayed ? '' : asked.text.slice(0, asked.text.length - rest.length)}${said}${rest}` : `${asked.text}${said}`;
    const whole = hour && hour.hourless !== true && hour.rest.trim() === '' ? parseAgentReminderRequest(`${thing}，${asked.ahead}提醒我`, from) : null;
    // Its 明天 is the one of when it was said, and the reminder text is written from then.
    if (whole && whole.at !== null && whole.at > now) return { ...whole, said: from };
  }
  const flat = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
  const nameless = asked.text === AGENT_REMINDER_PLACEHOLDER;
  // "每天提醒我吃藥" → "明天一次就好" / "明天就好": the repeat is turned down with the answer.
  const day = parseAgentWhen(heard, now);
  const once = new RegExp(ONLY_ONCE.source, 'u').test(heard) || (IS_ENOUGH.test(heard) && !!day && day.dayless !== true);
  const repeating = once ? null : asked.repeat;
  const said = once ? heard.replace(ONLY_ONCE, '').trim() : heard;
  // The timetable, where the caller has it: a class said in answer is one only when it is found there.
  const world = state?.settings?.enabled && state.world && state.world.schoolId === state.schoolId ? state.world : null;
  // "明天下課後" names no class; "最後一堂下課後" names one by its place; "英文下課後" by a title the timetable has.
  // "我剛下課" and "老師說下課後" say something else.
  const classKnown = (by: NonNullable<AgentReminderRequest['byClass']>) => {
    if (!by.name || classPlace(by.name, by.anchor)) return true;
    const { named, among } = world ? classesNamed(timetableClasses(world), by.name) : { named: [], among: [] };
    return named.length > 0 || among.length > 0;
  };
  // What was said before the class and is a task: "交作業" of "交作業，最後一堂" and of "交作業，英文".
  const taskBefore = (by: NonNullable<AgentReminderRequest['byClass']>) => {
    const placed = classPlace(by.name, by.anchor);
    return taskBeforeClass(placed ? placed.fore : world ? coursesSaid(timetableClasses(world), by.name).fore : '', by.task);
  };
  const read = (sentence: string, at: number): AgentReminderRequest | null => {
    const first = parseAgentReminderRequest(sentence, at);
    // A repeat that was asked for stays: after "每天提醒我吃藥", "早上八點" is eight o'clock every day.
    const request = repeating && first && !first.repeat ? parseAgentReminderRequest(`${agentReminderRepeatLabel(repeating)}${sentence}`, at) : first;
    // "下課前" / "上課後提醒我" names a time by the class, though one the timetable cannot place: the task asked
    // about stays, and the time is asked for again.
    if (!request || (request.at === null && request.anchor === null && !request.past && !request.byClass && !request.loose)) return null;
    const known = !!request.byClass && classKnown(request.byClass);
    // "我剛下課": the words before 下課 are no class, and with nothing after it they are no task either.
    if (request.byClass && !known && !request.byClass.task) return null;
    // "提醒我交作業，最後一堂下課後": a task said before the class makes the sentence a request of its own, and
    // no answer about another task. Only the task asked about may be said there again ("提醒我買牛奶，最後一堂
    // 下課後"); to a question that had no task yet, it is the task, weighed as one said after the class is.
    const before = known ? taskBefore(request.byClass!) : '';
    if (before && !nameless && flat(before) !== flat(asked.text)) return null;
    // "英文下課後" / "明天下課後": only a class is said, by its name or its day, and that is the time asked for.
    // "英文下課後交作業", of the task asked about, says the same.
    const byClass = known && !(before && nameless) && (!request.byClass!.task || (!nameless && flat(request.byClass!.task) === flat(asked.text)));
    if (request.text === AGENT_REMINDER_PLACEHOLDER || byClass || (!nameless && flat(request.text) === flat(asked.text))) return request;
    // "設定提醒" → "明天九點交作業": the task comes with the time. What is left must not hold a second time
    // ("九點還是十點"), and must be something to do. A reminder that is already set takes only a new time.
    // "英文下課後沒空" declines, as "沒空" does: what is said after the class is what is weighed.
    return nameless &&
      !moved &&
      request.text.length >= 2 &&
      !parseAgentWhen(request.text, at, { strict: true }) &&
      !NOT_AN_ANSWER.test(heard) &&
      !NOT_A_TASK.test(request.text) &&
      !(request.byClass?.task && NOT_A_TASK.test(request.byClass.task)) &&
      !(before && NOT_A_TASK.test(before))
      ? request
      : null;
  };
  // Said as a request, it is read as it stands; otherwise the words are the time ("明天九點吧", "提醒我" understood).
  const words = said.replace(ANSWER_TAIL, '').trim();
  const asRequest = /提醒|叫我|通知/u.test(said);
  // "普通物理", said to "不確定你指的是哪一門": the course, for the class time that was asked about.
  const course = (at: number) =>
    asked.byClass && world && classesNamed(timetableClasses(world), words).named.length
      ? read(`${words}${classTimeSaid(asked.byClass.anchor, asked.byClass.shift)}提醒我`, at)
      : null;
  const reading = (at: number) =>
    asRequest ? read(said, at) : words ? (read(`${words}提醒我`, at) ?? read(`提醒我${words}`, at) ?? course(at)) : null;
  let found = reading(now);
  if (!found) return null;
  // "微積分" / "微積分下課後", said to a question about the classes of a day ("週三微積分跟英文下課後…"): that
  // day's class, as the sentence would read with the day said. A day or an hour said in the answer is its own.
  const askedDay = asked.byClass?.day !== undefined && asked.byClass.day >= agentDayStart(now) ? asked.byClass.day : null;
  if (askedDay !== null && found.byClass && found.byClass.day === undefined && found.at === null && found.anchor === found.byClass.anchor && !found.past) {
    const moment = classTimeSaid(found.byClass.anchor, found.shift);
    found = {
      ...found,
      text: agentPlainText(`${found.byClass.name}${moment}${found.byClass.task ? ` ${found.byClass.task}` : ''}`, 80),
      at: askedDay === agentDayStart(now) ? null : askedDay + 9 * HOUR,
      anchor: null,
      byClass: { ...found.byClass, day: askedDay },
    };
  }
  const when = moved && Number.isFinite(moved.at) ? parseAgentWhen(asRequest ? said : words, now) : null;
  if (moved && when?.dayless === true) {
    // "十點", after a reminder was set for tomorrow: ten o'clock on the day it is set for, when that is still ahead.
    const sameDay = reading(agentDayStart(moved.at) - 1);
    if (sameDay && sameDay.at !== null && sameDay.at > now) found = sameDay;
    // "九點", of a reminder set for the evening, is nine in the evening, and "十二點" of one set for the
    // morning is noon: of the hours a bare clock can mean, the one nearest to the hour the reminder has.
    const at = found.at;
    if (at !== null && found.exact && !SAYS_WHICH_HALF.test(asRequest ? said : words) && at - agentDayStart(at) < 12 * HOUR) {
      const hours = [at, at + 12 * HOUR, ...(at === agentDayStart(at) ? [at + 24 * HOUR] : [])].filter((hour) => hour > now);
      const nearest = hours.sort((a, b) => Math.abs(a - moved.at) - Math.abs(b - moved.at) || a - b)[0];
      if (nearest !== undefined && nearest !== at) found = { ...found, at: nearest };
    }
  } else if (moved && when?.hourless === true && found.at !== null && !found.exact) {
    // "後天", of a reminder set for the evening: the day changes, and the hour it has stays.
    const kept = agentDayStart(found.at) + (moved.at - agentDayStart(moved.at));
    if (kept > now) found = { ...found, at: kept };
  }
  // "晚上", said once the evening has come to a question about a thing of today or tomorrow ("準備明天的考試"):
  // what is left of this evening, for the next one would come too late.
  if (!moved && !nameless && found.text === AGENT_REMINDER_PLACEHOLDER && found.at !== null && !(found.repeat ?? repeating)) {
    const only = parseAgentWhen(asRequest ? said : words, now);
    const left = only && only.at === found.at ? agentEveningLeft(only, asked.text, asked.said ?? asked.at, now) : only;
    if (left && left !== only) found = { ...found, at: left.at, exact: false };
  }
  // "英文下課後", of a task asked about: the task is that one. The words before 下課 stay with it for a
  // timetable that has no such class, as they do in "英文下課後提醒我交作業".
  const classOnly = !!found.byClass && !found.byClass.task;
  const timeOnly = found.text === AGENT_REMINDER_PLACEHOLDER || classOnly;
  // "下課後", of a reminder set for another day: the class of that day, as "十點" is ten o'clock on it. Where
  // the timetable shows none, the reminder stays as it is. One that comes every week is on its weekday the
  // same way; one that comes every day has no day of its own. "下一堂課下課後" is counted from now.
  const everyDay = (found.repeat ?? repeating) === 'daily' || (found.repeat ?? repeating) === 'weekdays';
  const itsDay =
    moved &&
    Number.isFinite(moved.at) &&
    found.at === null &&
    found.anchor &&
    found.byClass?.day === undefined &&
    !everyDay &&
    classPlace(found.byClass?.name ?? '', found.anchor)?.nth !== 'next' &&
    agentDayStart(moved.at) > agentDayStart(now)
      ? { day: agentDayStart(moved.at), at: moved.at, anchor: found.anchor }
      : null;
  const byClass = itsDay
    ? { anchor: itsDay.anchor, name: found.byClass?.name ?? '', task: nameless ? '' : asked.text, day: itsDay.day }
    : found.byClass
      ? classOnly && !nameless
        ? { ...found.byClass, task: asked.text }
        : found.byClass
      : null;
  return {
    text:
      found.text === AGENT_REMINDER_PLACEHOLDER || itsDay
        ? asked.text
        : agentPlainText(classOnly && !nameless ? `${found.text} ${asked.text}` : found.text, 80),
    at: itsDay ? itsDay.at : found.at,
    exact: found.exact,
    past: found.past,
    repeat: found.repeat ?? repeating,
    anchor: itsDay ? null : found.anchor,
    ...(found.unkept ? { unkept: found.unkept } : {}),
    ...(moved ? { moves: moved.id } : {}),
    // Only the time is said now: the words of the task are the ones asked about, said when they were.
    ...(timeOnly && !nameless ? { said: asked.said ?? asked.at } : {}),
    ...(byClass ? { byClass } : {}),
    ...(found.shift !== undefined ? { shift: found.shift } : {}),
    ...(found.loose ? { loose: found.loose } : {}),
  };
}

/** "算了" / "不用了" / "先不要" / "取消": never mind. It is an instruction only as the answer to a question still open. */
const NEVER_MIND_WORD =
  '(?:算了(?:吧|啦)?|不用了?|不必了?|不要了?|先不用了?|先不要了?|先不設了?|不設了?|不用設了?|(?:先)?(?:不用|不必|別|不要)(?:再)?(?:提醒|叫|通知)(?:我)?了?|取消(?:掉|好了)?|當我沒說|沒事了?|免了)';
const NEVER_MIND = new RegExp(
  `^(?:好吧?|嗯+|喔|哦)?[，,、\\s]*${NEVER_MIND_WORD}(?:[，,、\\s]*${NEVER_MIND_WORD}){0,2}(?:啦|吧|喔|哦|囉)?(?:[，,、\\s]*(?:謝謝(?:你|妳|您)?|謝啦|謝了|感謝))?$`,
  'u',
);

/**
 * What a sentence takes back when it is said to "要什麼時候提醒你？" and may mean the request being asked about,
 * which was never set: never mind ("算了", "不用提醒了"), a removal that names nothing or points ("取消提醒",
 * "取消這個提醒", "取消剛剛那個提醒"), or one that names what was asked about ("取消交作業的提醒"). Null for
 * anything else, and for a reminder that is already set: "取消提醒" then means that one, as it always does.
 */
function droppingAsked(input: string, now: number, state: AskedState | null | undefined): Extract<AgentReminderRemoval, { all: false }> | null {
  const asked = openAsked(state, now);
  if (!asked || asked.moves) return null;
  const q = tidy(input);
  if (NEVER_MIND.test(q)) return { all: false, topic: '', unnamed: true, pending: true };
  const removal = parseAgentReminderRemoval(q);
  if (!removal || removal.all === true) return null;
  const flat = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
  const pointing = removal.unnamed === true || removal.scope?.latest === 'this' || removal.scope?.latest === 'recent';
  const topic = flat(removal.topic);
  const naming =
    removal.scope === undefined &&
    removal.unnamed !== true &&
    asked.text !== AGENT_REMINDER_PLACEHOLDER &&
    topic.length >= 2 &&
    (flat(asked.text).includes(topic) || topic.includes(flat(asked.text)));
  return pointing || naming ? { ...removal, pending: true } : null;
}

/**
 * Something was said in a conversation on this device, whoever answers it. The question the assistant
 * left open ("要什麼時候提醒你？") stays open only for a sentence that answers it or takes it back; anything
 * else closes it, so that a time said later, about something else, is never taken for the answer.
 */
export function agentAskHeard(state: AgentMindState, sentence: string, now: number): AgentMindState {
  if (state.asked === undefined) return state;
  return answerToAsked(sentence, now, state) || droppingAsked(sentence, now, state) ? state : askInAgentMind(state, null, now);
}

/**
 * `state` is the assistant's current state when the caller has it: a sentence that only answers the
 * question it last asked ("明天九點", after "要什麼時候提醒你？") is understood from it.
 */
export function parseAgentAsk(input: string, now: number, state?: AskedState | null): AgentAskIntent | null {
  if (typeof input !== 'string') return null;
  // Read first: "明天" alone would otherwise ask about tomorrow, and "明天九點" would be nothing at all.
  const answered = answerToAsked(input, now, state);
  if (answered) return { type: 'remind_add', request: answered };
  // "取消提醒" / "算了", said to a question still open, is about the request that question was for.
  const dropped = droppingAsked(input, now, state);
  if (dropped) return { type: 'remind_remove', removal: dropped };
  const q = tidy(input);
  // "嗨" / "hello" / "nuni" are greetings that tidy() strips down to nothing.
  if (!q)
    return /^(?:(?:欸|嗨|哈囉|hello|hi|hey|nuni)[，,、!！~～.。\s]*)+$/iu.test(agentPlainText(input, 40).normalize('NFKC')) ? { type: 'brief' } : null;
  const bare = q.replace(/[?？]+$/u, '');
  // An action offered on a noticed deadline carries the work's whole title: read before the length limit.
  const scheduling = q.length <= 200 ? parseScheduling(bare) : null;
  if (scheduling) return scheduling;
  if (q.length > 120) return null;

  // --- Standing instructions -------------------------------------------------
  if (q.length <= 40) {
    const pause =
      /^(?:請|麻煩)?(?:你)?(?:先|暫時|今天|今晚)?(?:別|不要|不用|不必|暫停|停止)(?:再)?(?:一直)?(提醒|吵|通知|打擾|煩)(?:我)?(?:了|啦)?(.*)$/u.exec(bare) ??
      /^(?:我要|我想|讓我|我需要|請|麻煩)?(?:你)?(?:先)?()(?:專心|安靜|靜一靜|勿擾|專注)(?:模式)?(.*)$/u.exec(bare);
    // What follows, without the tone: closing particles and thanks name nothing ("不用提醒我了啦", "不用提醒我了，謝謝").
    const rest = pause
      ? pause[2]
          .replace(/[，,、\s]*(?:謝謝(?:你|妳|您)?|謝啦|謝了|感謝|感恩|thanks|thx)$/iu, '')
          .replace(/^(?:了|囉|啦|喔|哦|啊|呀|耶|吧)+(?=$|[，,、\s])/u, '')
          .trim()
      : '';
    // "不用提醒我倒垃圾了" cancels one reminder; "不用提醒我了" / "別提醒我一小時" asks for quiet.
    const span = /^[\s，,、]*(?:到|直到)?\s*(?:(?:\d+|[零一二兩两三四五六七八九十半]+)\s*個?\s*半?\s*(?:分鐘|分|小時|鐘頭|天)|明天|明早|今晚|今天|晚上|下課|睡醒|起床|一下|一陣子|一會兒?|整天)/u;
    // "我要專心準備考試" / "我要專心讀書的方法" talk about studying, not about the assistant.
    const quiet =
      pause && (pause[1] === '' ? !rest || (span.test(rest) && !/的方法|怎麼|如何/u.test(rest)) : pause[1] !== '提醒' || !rest || span.test(rest));
    if (pause && quiet && !ASKING.test(rest)) return { type: 'pause', until: pauseUntil(rest || q, now) };
    if (
      /^(?:可以|請|你可以)?(?:繼續|恢復|重新開始|重新|開始)(?:提醒|通知)(?:我)?(?:了|吧|囉)?$/u.test(bare) ||
      /^(?:取消|關閉|結束|解除)(?:勿擾|安靜|暫停|專心)(?:模式)?$/u.test(bare) ||
      /^(?:可以|你可以)(?:提醒|吵|通知)我了$/u.test(bare)
    )
      return { type: 'resume' };
  }
  const unremind = parseAgentReminderRemoval(q);
  if (unremind) return { type: 'remind_remove', removal: unremind };
  // "留意清單" / "我的留意" ask to see the list; they are not a watch on the word "清單". A bare "留意" names nothing.
  if (/^(?:看|列出|顯示|打開|給我看)?(?:一下)?(?:(?:你的|我的)留意(?:清單|列表|項目)?|留意(?:清單|列表|項目))$/u.test(bare))
    return { type: 'watching' };
  const removal = parseAgentWatchRemoval(q);
  if (removal) return { type: 'watch_remove', removal };
  const request = parseAgentWatchRequest(q);
  if (request) return { type: 'watch_add', request };
  if (
    // Closing the sentence: "iPhone 有什麼提醒功能" / "你會提醒我什麼時候該交作業嗎" ask about something else.
    /(?:我|你)?(?:有|設了?|設定了?|還有|要)(?:哪些|什麼|幾個|多少)提醒(?:事項)?(?:呢|嗎|啊)?$/u.test(bare) ||
    /^你(?:會|要|還要|等一下要)?提醒我(?:什麼|哪些)(?:事)?(?:呢|嗎)?$/u.test(bare) ||
    // A bare "提醒" names nothing; "我的提醒" / "提醒清單" ask for the list.
    /^(?:我的提醒(?:清單|列表|事項)?|提醒(?:清單|列表|事項))(?:有哪些|有什麼)?$/u.test(bare) ||
    // Anchored on "我的": "有什麼要提醒新生的嗎" asks for advice, not for this user's reminders.
    /^(?:你)?(?:有|還有)(?:什麼|沒有)(?:事)?要提醒我的(?:事)?(?:嗎|呢)?$/u.test(bare)
  )
    return { type: 'reminders' };
  // parseAgentReminderRequest tells "提醒我一下明天的會議幾點" (a question) from "提醒我問老師報告幾號交" (a task).
  // "明天交報告 今晚提醒我": a space typed for a pause is read as one. Where the words so spaced are no request, they
  // are read run together, as they always were.
  const typed = spoken(input).replace(/\s+/gu, ' ');
  // "你明天會提醒我嗎 我怕忘記": a question closing a clause before the space stays one.
  const spacedHeard = typed === q ? q : parseAgentReminderRequest(typed, now) || /[嗎呢]\s/u.test(typed) ? typed : q;
  // Read run together, the words may name a class or its time that the pauses hid: that reading is kept.
  const together = spacedHeard !== q ? parseAgentReminderRequest(q, now) : null;
  const apart = spacedHeard !== q ? parseAgentReminderRequest(spacedHeard, now) : null;
  const heard = apart && together && !apart.byClass && !apart.anchor && (together.byClass || together.anchor) ? q : spacedHeard;
  const remind = parseAgentReminderRequest(heard, now);
  // The characters a space was typed between, and whether a comma was typed at all: a space or a comma the reading
  // left between them in the task is one it put there, and is closed up.
  const spacedPairs = new Set([...typed.matchAll(/(\p{Script=Han})\s+(?=(\p{Script=Han}))/gu)].map((pair) => `${pair[1]}${pair[2]}`));
  const commaTyped = /[，,、]/u.test(input);
  const closeUp = (words: string) =>
    words
      .replace(/(\p{Script=Han})\s*[,，]?\s*(?=(\p{Script=Han}))/gu, (all: string, left: string, right: string) => (spacedPairs.has(`${left}${right}`) ? left : all))
      .replace(commaTyped ? /^$/u : /\s*[,，]\s*/gu, ' ')
      .trim();
  const told = (request: AgentReminderRequest): AgentAskIntent => {
    if (heard === q || request.text === AGENT_REMINDER_PLACEHOLDER) return { type: 'remind_add', request };
    const text = closeUp(request.text);
    return {
      type: 'remind_add',
      request: {
        ...request,
        text: text || AGENT_REMINDER_PLACEHOLDER,
        // The class words keep their spaces: the timetable is read against them as typed ("交作業 最後一堂").
        ...(request.byClass ? { byClass: { ...request.byClass, task: closeUp(request.byClass.task) } } : {}),
      },
    };
  };
  // The timetable, where the caller has it, tells a course's name from the words around it.
  const classes = state?.settings?.enabled && state.world && state.world.schoolId === state.schoolId ? timetableClasses(state.world) : null;
  if (remind?.byClass?.name && classes) {
    // "班長英文下課後提醒我交作業": with 英文 a course of the timetable, 班長 is the one who reminds.
    const { named, among, fore } = coursesSaid(classes, remind.byClass.name);
    if (named.length && fore.trim() && agentToldByOthers(fore, false)) return null;
    // "明天有考試 下課後提醒我複習": the words before the class time name no class of the timetable, and a space was
    // typed among them. "明天要交報告 英文下課後提醒我複習" / "…最後一堂下課後…": a space sets other words off from the
    // class. Either way it is read as the pause it stands for: a thing said first, and then when.
    const placed = classPlace(remind.byClass.name, remind.byClass.anchor);
    const setOff = (placed ? placed.fore : named.length ? fore : '').trim() !== '' && /\S\s+\S/u.test(remind.byClass.name);
    if (heard !== q && ((!named.length && !among.length && !placed) || setOff)) {
      const paused = parseAgentReminderRequest(heard.replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '，'), now);
      // "明天 體育 下課後": a course the timetable does not have, after the day. "明天 有考試 下課後": a thing.
      // Only where the day is a word of its own, and the one word after it, right before the class time, names no thing.
      const fore = heard.slice(0, Math.max(0, heard.search(/(?:最後一堂|第一堂|第[一二三四五六七八九\d]+堂)?(?:下課|上課|放學)/u))).trim().split(/\s+/u);
      const course = fore.length >= 2 ? fore[fore.length - 1] : '';
      const dayWords = fore.slice(0, -1).join('');
      const dayAlone = !!course && !!dayWords && (parseAgentWhen(dayWords, now, { strict: true })?.rest.trim() ?? 'x') === '';
      const dayLost =
        !named.length && !among.length && dayAlone && remind.byClass.day !== undefined && paused?.byClass?.day !== remind.byClass.day && !/^(?:有|要|沒有?|得|該|會|去|交|考|帶)/u.test(course) &&
        // "明天 期中考 下課後": a thing that day, and no course.
        !/(?:考|試|測驗|報告|作業|會|賽|展|活動|典禮|面試|約|派對|聚餐|生日|截止|發表|口試)$/u.test(course);
      if (paused && !dayLost) return told(paused);
    }
  }
  // "上完微積分提醒我交作業": said with no 課, it is the end of a class only where the timetable has that course.
  const sat = remind && classes && !remind.byClass ? SAT_THROUGH_NAMED.exec(remind.text) : null;
  if (sat && classesNamed(classes!, sat[2]).named.length) {
    const sitting = `${sat[1]}完${sat[2]}`;
    // Read again as "微積分上完課…", the way a class sat through is read when it is said with 課.
    const byThat = heard.split(sitting).length === 2 ? parseAgentReminderRequest(heard.replace(sitting, `${sat[2]}${sat[1]}完課`), now) : null;
    if (byThat?.byClass) return told(byThat);
  }
  if (remind && heard !== q && !remind.byClass && /\s(?:\S*?)(?:下課|上課|放學)/u.test(heard)) {
    const paused = parseAgentReminderRequest(heard.replace(/(?<=\p{Script=Han})\s+(?=\p{Script=Han})/gu, '，'), now);
    if (paused && (paused.byClass || (paused.anchor && paused.at === null))) return told(paused);
  }
  if (remind) return told(remind);

  if (!FORGET_COMPLAINT.test(bare) && FORGET_ALL.some((pattern) => pattern.test(bare))) return { type: 'forget_all' };
  // 刪掉/刪除 only reach memories when they say so: "刪除帳號" / "刪掉照片" / "把作業刪掉" are not about memory.
  // "忘記我喜歡拿鐵，謝謝" / "忘記我喜歡拿鐵謝謝你": thanks at the end are not part of what is named, unless
  // they are what was said ("我說謝謝").
  const plain = bare
    .replace(/(?<!說|講|聲|道|回覆|回|寫|傳|表達|表示)[，,、\s]*(?:謝謝(?:你|妳|您)?|謝啦|謝了|感謝|感恩|thanks|thx)$/iu, '')
    .replace(/[，,、\s]+$/u, '');
  const fronted =
    /^(?:請)?把(.{1,60}?)(?:的?(?:記憶|這件事|那件事))?(?:忘記|忘掉|忘了)(?:吧)?$/u.exec(plain) ??
    /^(?:請)?把(.{1,60}?)(?:的?記憶|這件事|那件事)(?:刪掉|刪除)(?:吧)?$/u.exec(plain) ??
    /^(?:請)?把(?:你記得的|你記住的)(.{1,60}?)(?:刪掉|刪除)(?:吧)?$/u.exec(plain);
  const forget =
    /^(?:請)?(?:你)?(?:忘記|忘掉|忘了|不要記得|不要記住|不要記|別記得|別記住|別記|不用記得|不用記住|不用記)(?:掉)?(?:我說過的|我說的|關於|有關)?[:：\s]*(.{1,60}?)(?:的?(?:記憶|這件事|那件事|事))?(?:吧)?$/u.exec(plain) ??
    /^(?:請)?(?:你)?(?:刪掉|刪除)(?:掉)?(?:我說過的|我說的|你記得的|你記住的)?(?:關於|有關)?[:：\s]*(.{1,60}?)的?記憶(?:吧)?$/u.exec(plain) ??
    /^(?:請)?(?:你)?(?:刪掉|刪除)(?:掉)?(?:你記得的|你記住的)[:：\s]*(.{1,60}?)(?:吧)?$/u.exec(plain) ??
    fronted;
  // Said object-first, "都" and "的事" belong to the sentence: "把微積分的事都忘掉" names 微積分, "把京都忘掉" names 京都.
  // Whose words they were is not the topic either: "把我說過的關於宿舍的事都忘掉" names 宿舍.
  const captured = forget ? forget[1].trim() : '';
  // "把有關牛肉的都忘了" / "忘記所有關於宿舍的事" / "忘記關於宿舍的所有事": every one of them, said so.
  const every = (forget === fronted && FORGET_EVERY_AFTER.test(captured)) || FORGET_EVERY_BEFORE.test(captured) || FORGET_EVERY_OF.test(captured);
  const forgotten = forget
    ? (forget === fronted ? captured.replace(FORGET_EVERY_AFTER, '').replace(/的(?:事情|事)$/u, '') : captured)
        .trim()
        .replace(FORGET_EVERY_BEFORE, '')
        .replace(FORGET_TOLD, '')
        .replace(FORGET_EVERY_OF, '')
        .replace(/的(?:事情|事)?$/u, '')
        .trim()
    : '';
  // "忘了說我對花生過敏" / "忘記存檔" / "忘了今天要考試" tell of a lapse. Said plainly (no 請, 把, 吧, 忘掉, and no
  // "關於" or "這件事" naming a memory), 忘了 and 忘記 ask for something to be forgotten when it is something
  // that was remembered, or, after 忘記, a thing about the person ("忘記我喜歡拿鐵"); what was forgotten to
  // be said or asked never is.
  const plainly =
    !!forget &&
    forget !== fronted &&
    /^(?:忘記|忘了)(?!掉|我說過的|我說的|關於|有關)/u.test(plain) &&
    !/(?:吧|的?(?:記憶|這件事|那件事))$/u.test(plain);
  const lapse =
    plainly &&
    (/^(?:說|講|跟|和|告訴|問|提到?)/u.test(forgotten) ||
      (Array.isArray(state?.memories) && !agentMemoriesNamed(state.memories, forgotten).length && !(/^忘記/u.test(plain) && /^我/u.test(forgotten))));
  if (
    forget &&
    forgotten &&
    !lapse &&
    !ASKING.test(forgotten) &&
    !FORGET_FEELING.test(forgotten) &&
    // "你忘了我對花生過敏" / "你忘記提醒我了" tell the assistant what it forgot. Asking it to forget says 請, or 忘掉.
    !/^(?:你|妳)(?:忘了|忘記)/u.test(plain) &&
    // "忘記帶傘" / "忘記交作業了" / "忘了提醒我交作業" / "忘記你是誰" report a lapse or ask something; they are not
    // instructions. Told to forget in so many words ("忘掉拿鐵", "把拿鐵忘掉", "請忘記拿鐵", "忘記：拿鐵"),
    // something that is remembered may begin the same way: the 拿 of 拿鐵, with "喜歡拿鐵" held.
    (!/^(?:帶|拿|交|寫|做|去|你|妳|吃|關|開|鎖|繳|買|回|(?:提醒|通知|告訴)(?:我|你|妳))/u.test(forgotten) ||
      ((!plainly || /^(?:忘記|忘了)\s*[:：]/u.test(plain)) &&
        /^[帶拿交寫做去吃關開鎖繳買回]/u.test(forgotten) &&
        Array.isArray(state?.memories) &&
        agentMemoriesNamed(state.memories, forgotten).length > 0)) &&
    !/了$|密碼|帳號|帳密/u.test(forgotten) &&
    !FORGET_NOTHING_NAMED.test(forget[1].trim()) &&
    // "把提醒刪掉" is about a reminder or a watch, not about something remembered.
    (/^(?:請)?(?:你)?(?:忘記|忘掉|忘了|不要記|別記|不用記)/u.test(plain) || !/(?:提醒|留意)(?:事項|項目|清單|列表)?(?:都|全部)?$/u.test(forget[1].trim())) &&
    !FORGET_UNNAMED.test(forgotten)
  ) {
    return { type: 'forget', query: forgotten, ...(every ? { every: true as const } : {}) };
  }

  const remember =
    /^(?:請|麻煩)?(?:你)?(?:幫我)?(?:要)?(記住|記下來|記下|記一下|記起來|記著|記得)(偏好|目標|備註|筆記)?(?:這件事)?([:：，,\s]*)(.{2,120})$/u.exec(q);
  const [, verb, label, separator, said] = remember ?? [];
  if (
    remember &&
    !ASKING.test(said) &&
    !/^(?:提醒|叫|通知|告訴|跟|要|去|帶|我(?:什麼|哪些))/u.test(said) &&
    // "記住這個公式" points at something said earlier; there is nothing here to keep.
    !/^(?:這|那)(?:個|些|件|句|段)?(?:公式|東西|事情?|內容|資料|檔案)?$/u.test(said) &&
    // "記得吃飯" / "記得交作業喔" tell the user not to forget something; "記得我住…" / "記得：…" are facts.
    (verb !== '記得' || !!label || /[:：]/u.test(separator) || said.startsWith('我'))
  ) {
    const body = said;
    const learned = learnFromUtterance(body.startsWith('我') ? body : `我${body}`)[0];
    const kind: AgentMindMemoryKind =
      label === '偏好' ? 'preference' : label === '目標' ? 'goal' : label ? 'note' : (learned?.kind ?? 'note');
    const candidate = learned && !label ? learned : agentMemoryFromText(kind, body);
    if (candidate) return { type: 'remember', candidate: { ...candidate, kind } };
  }

  // --- Questions the perceived world can answer ------------------------------
  // Every pattern below is anchored to how a student asks about their own day, so
  // "今天天氣如何" / "作業系統是什麼" / "最近有什麼好看的電影" stay with the conversation.
  if (q.length > 60) return learnedOrNull(q);
  if (/^(?:早安|早|午安|晚安|你好|妳好|在嗎|安安|哈囉|嗨)(?:啊|呀|喔)?$/u.test(bare)) return { type: 'brief' };
  // Only the bare question: "今天天氣怎麼樣" / "今天過得怎麼樣" / "你今天怎麼樣" are about something else.
  if (/^(?:我)?今天(?:怎麼樣|如何|怎樣)(?:呢)?$/u.test(bare)) return { type: 'brief' };
  // "什麼是死線" / "deadline 是什麼意思" ask about words, not about the user's day.
  if (/意思|^什麼是|定義|英文|怎麼說|怎麼翻|怎麼念|怎麼唸/iu.test(bare)) return learnedOrNull(q);

  if (
    // "你知道我什麼時候要交作業嗎" asks about a deadline, not about what is remembered.
    /你(?:還)?(?:知道|了解|瞭解|認識|記得|記住|記)(?:了)?(?:我|關於我)(?:的)?(?:什麼|哪些|多少|啥)(?!時候|時間|地方)/u.test(q) ||
    /^你(?:還)?(?:記得|記住了?)(?:什麼|哪些)(?:事)?$/u.test(bare) ||
    /你對我(?:的)?(?:了解|瞭解|認識|知道)/u.test(q) ||
    /我(?:跟你|和你|有)?(?:說過|講過|告訴過你)(?:了)?(?:什麼|哪些)/u.test(q) ||
    /^你(?:還)?記得我嗎$/u.test(bare) ||
    /^你(?:還)?(?:知道|記得)(?:什麼|哪些)(?:關於我|有關我)(?:的事)?(?:呢|嗎)?$/u.test(bare)
  )
    return { type: 'know' };
  if (
    // Start-anchored: "面試時你會注意什麼" / "在台灣你可以看到什麼" ask for advice or facts.
    /^你(?:現在|目前)?(?:在|正在|有在|都在|會)?(?:幫我)?(?:留意|注意|看著|盯著|盯|關注|追蹤|監看)(?:著)?(?:什麼|哪些|啥)(?:事|東西|資料)?(?:呢|嗎)?$/u.test(bare) ||
    /^你(?:現在|目前)?(?:(?:能|可以|會)(?:看到|看見|知道|讀到|存取|讀)|看得到|讀得到)(?:我的?)?(?:什麼|哪些)(?:資料|東西|事)?(?:呢|嗎)?$/u.test(bare) ||
    /留意清單|^你(?:現在)?在看什麼(?:呢)?$/u.test(bare)
  )
    return { type: 'watching' };
  if (
    /我(?:剛剛|剛才|最近|之前|今天)(?:都)?(?:在)?(?:看|做|忙|用|逛)(?:了|過)?(?:什麼|哪些|啥)(?:頁面|東西|功能|事)?(?:呢|嗎)?$/u.test(bare) ||
    /我(?:最)?常(?:看|用|開)(?:什麼|哪些)(?:頁面|功能|東西)?(?:呢)?$/u.test(bare) ||
    /我的使用習慣/u.test(q)
  )
    return { type: 'activity' };

  const day = /明天|明早|明晚|明日/u.test(q) ? 'tomorrow' : 'today';
  // Someone else's schedule ("老師什麼時候有空") is not in the user's world.
  const other = /老師|教授|助教|他|她|你|妳|同學|朋友|學長|學姊|學姐|學弟|學妹|室友|爸|媽/u.test(q);
  const work = '(?:作業|報告|功課|小考|測驗)';
  const DUE = '(?:要交|該交|待繳|沒交|還沒交|未交|繳交|截止|到期|死線|deadline)';
  // Whatever the deadline word is about has to be the student's own work: "房租什麼時候要交" /
  // "護照什麼時候到期" / "這堂課有報告嗎" carry a subject the device knows nothing about.
  const due = new RegExp(DUE, 'iu').exec(bare);
  // "什麼時候截止" / "到期了嗎" name no subject and no scope: they continue whatever was being discussed.
  const dueOwn =
    !!due &&
    ownWorkScope(bare.slice(0, due.index)) &&
    (HAND_IN.test(bare) || WORK_NOUN.test(bare) || /我/u.test(bare) || DUE_WHEN.test(bare));
  const has = new RegExp(`(?:有|還有|有沒有|剩)(?:什麼|哪些|啥|幾個|幾項|多少)?${work}(?:要交|要寫|沒交|還沒交|沒寫|要做|待繳|截止)?(?:的)?(?:嗎|呢)?$`, 'u').exec(bare);
  if (
    !NOT_COURSEWORK.test(q) &&
    // The question word has to sit next to the deadline word and close the sentence:
    // "作業要交什麼格式" / "報告要交多少字" / "報告要交紙本嗎" ask about the work itself.
    ((dueOwn &&
      (new RegExp(`${DUE}.{0,6}?(?:什麼時候|什麼|哪些|啥|幾個|幾項|多少|何時|幾號|哪天|幾點|清單|列表)(?:作業|東西|報告|項目|事)?(?:了)?(?:嗎|呢)?$`, 'iu').test(bare) ||
        new RegExp(`(?:什麼|哪些|啥|幾個|幾項|多少|還有|有沒有|有)\\S{0,8}?${DUE}(?:了|的)?(?:作業|東西|報告|項目|有哪些|有什麼)?(?:嗎|呢)?$`, 'iu').test(bare) ||
        new RegExp(`${DUE}(?:了)?(?:的)?(?:作業|東西|報告|項目)?(?:嗎|呢)$`, 'iu').test(bare))) ||
      (!!has && bare.slice(0, has.index).replace(DUE_SCOPE, '') === '') ||
      new RegExp(`${work}(?:還)?(?:有|剩)?(?:哪些|幾個|幾項|多少)(?:要交|沒交|還沒交|要寫)?(?:呢|嗎)?$`, 'u').test(bare) ||
      new RegExp(`${work}\\S{0,8}(?:還有多久|剩多久|(?:什麼時候|何時|幾號|哪天|幾點)(?:要)?(?:交|截止|到期)?)(?:呢|嗎)?$`, 'u').test(bare) ||
      /^(?:我的)?(?:作業|待繳|待繳作業|作業清單|待繳清單|作業列表|deadlines?)$/iu.test(bare) ||
      /(?:要交|待繳|該交)的(?:作業|東西|報告|項目)$/u.test(bare))
  )
    return {
      type: 'deadlines',
      range: /明天/u.test(q) ? 'tomorrow' : /今天|今晚|今日/u.test(q) ? 'today' : /(?:這|本)(?:週|周|星期|禮拜)/u.test(q) ? 'week' : 'all',
      ...(/小考|考試|測驗|期中考|期末考|quiz|exam/iu.test(q) ? { exams: true as const } : {}),
    };
  // Start-anchored on the student and a time of day: "會議室什麼時候有空" / "球場今天有空嗎" ask about a
  // room, "空堂在哪裡讀書好" asks for a place, and a bare "我還有多少時間" continues the conversation.
  const when = '(?:今天|今日|明天|明早|明日|早上|上午|中午|下午|晚上|今晚|等一下|待會)';
  if (
    !other &&
    (new RegExp(`^(?:我)?${when}*(?:我)?(?:什麼時候|幾點|哪時|何時|哪個時段|哪些時段)(?:我)?(?:才|會|比較|還|都)?(?:有空|沒課|有空堂|有空檔|是空堂|沒事)(?:嗎|呢)?$`, 'u').test(bare) ||
      new RegExp(`^(?:我)?${when}*(?:我)?(?:有|還有|有沒有|幾點有|什麼時候有)(?:幾個|哪些|什麼)?(?:空堂|空檔)(?:時間)?(?:嗎|呢|啊)?$`, 'u').test(bare) ||
      new RegExp(`^(?:我)?${when}*(?:我)?(?:的)?(?:空堂|空檔)(?:時間)?(?:在|是|有)?(?:哪幾(?:節|堂|段|個)?|哪些|幾(?:點|節|堂|個|段)|什麼時候|何時|多久|多少)(?:呢|嗎|啊)?$`, 'u').test(bare) ||
      /^(?:我的)?(?:空堂|空檔)(?:時間)?$/u.test(bare) ||
      new RegExp(`^(?:我)?${when}+(?:我)?(?:還|都|會)?(?:有空|有沒有空|沒課|沒事)(?:嗎|呢)?$`, 'u').test(bare) ||
      new RegExp(`^(?:我)?${when}*(?:我)?(?:還)?有多少空檔(?:呢|嗎|啊)?$`, 'u').test(bare) ||
      new RegExp(`^(?:我)?${when}+(?:我)?(?:還)?有多少(?:空閒)?時間(?:呢|嗎|啊)?$`, 'u').test(bare))
  )
    return { type: 'free', day };
  // "我今天幾點下課" is answered by the end of today's last class; "老師今天幾點下課" is not ours.
  const finish =
    /^(?:我)?(?:今天|今日|明天)(?:的)?(?:最後一(?:堂|節)(?:課)?)?(?:是)?(?:幾點|什麼時候|何時)(?:才)?(?:下課|放學)(?:呢|啊)?$/u.test(bare) ||
    /^(?:我)?(?:今天|今日|明天)?(?:的)?最後一(?:堂|節)(?:課)?(?:是)?(?:幾點|什麼時候|何時)(?:結束|下課)(?:呢|啊)?$/u.test(bare);
  if (finish) return day === 'tomorrow' ? { type: 'tomorrow' } : { type: 'today' };
  if (
    // Only where/when/which: "下一堂課要帶什麼" / "下一節課教什麼" ask what the device cannot know.
    /^(?:我)?(?:今天)?(?:的)?下(?:一)?(?:堂|節)(?:課)?(?:的)?(?:是|在|要上|上)?(?:什麼課?|哪堂課?|哪門課?|幾點(?:上課|開始)?|什麼時候(?:上課|開始)?|何時(?:上課|開始)?|(?:在)?哪(?:裡|間|個教室)?(?:上課)?|教室(?:在)?(?:哪(?:裡|間)?)?|(?:還有)?多久|是什麼)?(?:呢|嗎|啊)?$/u.test(bare) ||
    // Anchored at both ends: "之後有什麼課要修比較好" / "現在有什麼課可以加選" plan a degree, and
    // "補習班幾點下課" / "他在哪上課" / "期末考教室在哪" are about someone or something else. A course
    // named in front ("微積分在哪上課") is left to the conversation too: next_class would answer with
    // whatever class is next, not the one named.
    /^(?:我)?(?:今天)?(?:等一下|等等|待會|接下來|之後|晚點|現在)(?:我)?(?:還|又|在)?(?:有|是|要上|上|在上)(?:什麼|哪堂|哪門|啥)?課(?:呢|嗎|啊)?$/u.test(bare) ||
    (!other && /^(?:我)?(?:今天|今日|明天|明早|明日|早上|上午|下午|晚上)?(?:我)?(?:要|都|是)?(?:幾點|什麼時候|何時)(?:要)?(?:上課|有課|下課)(?:呢|嗎|啊)?$/u.test(bare)) ||
    /^(?:我)?(?:今天|今日|明天|明日)?(?:要)?(?:在)?(?:哪裡|哪|哪間|哪個教室)上課(?:呢|啊)?$/u.test(bare) ||
    /^(?:我的?)?(?:今天|明天)?(?:的)?(?:教室|上課地點)(?:在|是)?(?:哪裡?|哪間|幾號|幾樓)(?:呢|啊)?$/u.test(bare) ||
    /^(?:我)?(?:還|等一下還|今天還)有課嗎$/u.test(bare)
  )
    return day === 'tomorrow' ? { type: 'tomorrow' } : { type: 'next_class' };
  if (
    // Start-anchored: "他現在要做什麼" / "我男友現在該做什麼" ask about someone else.
    /^(?:我)?(?:現在|接下來|等一下|等等|待會|再來|目前|這時候)(?:我)?(?:該|應該|要|可以|能|適合)?(?:先)?(?:做|幹|忙|處理|弄)(?:些)?(?:什麼|啥|嘛|哪件事|哪個)(?:呢|好|比較好|才好)?$/u.test(bare) ||
    /^(?:我)?(?:現在)?(?:該|應該|要)先(?:做|處理|弄|忙)(?:什麼|哪個|哪件|哪一個)(?:事)?(?:呢|好|比較好)?$/u.test(bare) ||
    /^(?:我的)?下一步(?:是什麼|呢|要幹嘛|該做什麼)?$/u.test(bare) ||
    /有什麼(?:是)?(?:我)?現在(?:該|可以|能)(?:做|處理)的/u.test(q)
  )
    return { type: 'now' };
  const asked =
    '(?:早上|上午|中午|下午|晚上)?(?:我)?(?:' +
    '(?:的)?(?:還)?(?:有|要|該|得|需要|應該)?(?:注意|做|忙|幹|處理)?(?:什麼|哪些|啥|甚麼|嘛|幾堂課?|幾件事)(?:事情?|課|行程|安排|計畫|活動|重點)?(?:要做|要注意|要忙|要處理|要上)?(?:的)?(?:嗎|呢)?' +
    '|(?:需要|要|該|應該)注意的事(?:情|項)?' +
    '|(?:的)?(?:行程|安排|計畫|重點|課表|課程|課)(?:是什麼|有哪些|有什麼|呢|如何|怎麼樣)?' +
    '|(?:有課|忙|有事|有沒有課|很忙|會很忙|忙不忙|有沒有事)(?:嗎|呢)?)';
  const about = (when: string) => new RegExp(`^(?:我)?(?:${when})${asked}$`, 'u').test(bare);
  if (about('明天|明早|明晚|明日') || /^(?:我)?明天(?:有)?(?:早八|第一堂(?:課)?)(?:嗎|是什麼|在哪|幾點|呢)?$/u.test(bare)) return { type: 'tomorrow' };
  if (about('(?:這|本)(?:個)?(?:週|周|星期|禮拜)|接下來(?:幾|七|7)天|未來(?:一週|一周|七天|幾天)')) return { type: 'week' };
  if (new RegExp(`^(?:我)?最近${asked}$`, 'u').test(bare) && !/忙|有課/u.test(bare)) return { type: 'noticed' };
  if (about('今天|今日|今晚')) return { type: 'today' };
  if (
    // Start-anchored: "實驗中你觀察到什麼" / "這張圖你注意到什麼" are homework questions.
    /^(?:你|妳)?(?:有)?(?:注意|發現|觀察)到(?:了)?(?:什麼|哪些|啥)(?:新的?|特別的|事情?)?(?:了|嗎|呢)?$/u.test(bare) ||
    /^(?:你|妳)(?:有)?發現(?:了)?(?:什麼|啥)(?:新的?|特別的)?(?:了|嗎|呢)?$/u.test(bare) ||
    // Only news for the student, from school: "台積電有什麼新消息" is general news.
    /^(?:(?:我|學校|系上|系辦|課程|你那邊|最近|今天|現在|目前|這週|還)(?:的)?)*有(?:什麼|啥|哪些|沒有)(?:新的?|新鮮事|新消息|新變化|變化|更新|新東西|新通知|新公告)(?:公告|通知|消息|變化|東西|事)?(?:嗎|呢)?$/u.test(bare) ||
    // Anchored: "期末報告有什麼要注意的" asks for advice about a topic.
    /^(?:我)?(?:現在|最近|今天|目前)?(?:有|還有)(?:什麼|啥|哪些)(?:是)?(?:我)?(?:要|需要|該|應該)(?:我)?(?:注意|留意|知道|處理)的?(?:事)?(?:嗎|呢)?$/u.test(bare) ||
    // Anchored on now: "開車需要注意的事" / "面試要注意什麼" ask for advice about a topic.
    /^(?:我)?(?:目前|現在)(?:我)?(?:有)?(?:什麼)?(?:需要|要|該|應該)(?:注意|留意)(?:的事(?:情|項)?|什麼|哪些)(?:嗎|呢)?$/u.test(bare) ||
    // What the assistant itself did lately is what it noticed and raised.
    /^你(?:最近|剛剛|剛才|今天)(?:有)?(?:幫我)?(?:做|處理|整理)(?:了)?(?:什麼|哪些|啥)(?:事)?(?:呢|嗎)?$/u.test(bare) ||
    /^(?:(?:助理|nuni|你)(?:的)?)?最新(?:的)?(?:簡報|摘要)$/iu.test(bare) ||
    /^(?:最近|今天)?我(?:最近|今天)?(?:錯過|漏掉|漏看)(?:了)?(?:什麼|哪些)(?:事|消息|通知|公告)?(?:了)?(?:嗎|呢)?$/u.test(bare) ||
    /^(?:我的|最新|目前|我(?:最新|目前)的?)?近況(?:如何|呢|怎樣|怎麼樣)?$/u.test(bare) ||
    /整理(?:一下)?(?:我的?)?(?:現在|目前|最近|今天)(?:的)?(?:狀況|重點|情況)$/u.test(bare) ||
    /^(?:幫我)?整理(?:一下)?我的(?:狀況|情況|近況)$/u.test(bare) ||
    /^(?:有事嗎|有什麼事嗎|怎麼了嗎|有新消息嗎|有更新嗎)$/u.test(bare)
  )
    return { type: 'noticed' };
  return learnedOrNull(q);
}

function learnedOrNull(text: string): AgentAskIntent | null {
  const analysis = analyzeAgentUtterance(text);
  return analysis.pure && analysis.candidates.length ? { type: 'learned', candidates: analysis.candidates } : null;
}

/**
 * What a message teaches about the user. `pure` is true when the message is
 * nothing but such statements, so there is no other request left to answer.
 */
export function analyzeAgentUtterance(input: string): { candidates: AgentMemoryCandidate[]; pure: boolean } {
  const whole = learnFromUtterance(input);
  if (typeof input !== 'string') return { candidates: whole, pure: false };
  // Every clause is judged on its own: "我喜歡吃辣，推薦我午餐" states a fact and then asks for something.
  let subject = false;
  const clauses = agentPlainText(input, 400)
    .split(/[。！!；;\n\r，,]+/u)
    .map((part) => part.trim())
    .filter((part) => part.length >= 2)
    .map((part) => {
      if (learnFromUtterance(part).length) {
        // Whatever learnFromUtterance reads is about the user, so later clauses share its subject.
        subject = true;
        return { text: part, role: 'statement' as const };
      }
      // "住在男一舍" after "我是資工系大二，" keeps the subject; "媽媽不吃牛" is about someone else. With no
      // earlier "我…" a bare "不吃牛" may answer something the conversation asked, and "住在哪" / "叫我一聲"
      // were never statements.
      const own = `我${part}`;
      if (
        subject &&
        !/^我|^叫(?:我|你|妳)/u.test(part) &&
        !REQUEST_CLAUSE.test(part) &&
        !CLAUSE_QUESTION.test(part) &&
        !SOMEONE_ELSE.test(part) &&
        learnFromUtterance(own).length
      )
        return { text: own, role: 'statement' as const };
      const asks = REQUEST_CLAUSE.test(part) || CLAUSE_QUESTION.test(part);
      return { text: part, role: asks ? ('ask' as const) : ('other' as const) };
    });
  // Learned again as one text, so a retraction or "不要記" anywhere in the message still stops it.
  const learned = clauses.length ? learnFromUtterance(clauses.map((clause) => clause.text).join('。')) : [];
  const pure = clauses.length > 0 && clauses.every((clause) => clause.role === 'statement') && learned.length > 0;
  // A clause that is neither a statement nor a separate ask ("除非是我媽煮的") may qualify the statement: only
  // what the message yields as a whole is kept then.
  const candidates = clauses.some((clause) => clause.role === 'other') ? whole : learned;
  return { candidates, pure };
}

/** A clause that asks the assistant to do something. */
const REQUEST_CLAUSE = /^(?:請|麻煩|幫我|幫忙|可以|能不能|可不可以|你|妳|給我|告訴我|跟我說|提醒我|推薦|介紹|查|找|列出|安排|教我|帶我)/u;
/** A clause that asks something. */
const CLAUSE_QUESTION =
  /[?？]|[嗎呢]$|什麼|甚麼|啥|哪|幾|多少|怎麼|怎樣|如何|是否|有沒有|是不是|能不能|可不可以|會不會|要不要|為什麼/u;
const SOMEONE_ELSE = /他|她|你|妳|媽|爸|哥|姊|姐|弟|妹|朋友|室友|同學|老師|教授|男友|女友|家人|大家|別人/u;

// ---------------------------------------------------------------------------
// Answers
// ---------------------------------------------------------------------------

const name = (signal: AgentSignal) => `「${agentPlainText(signal.title, 30)}」`;
const where = (signal: AgentSignal) => (signal.place ? `，${agentAt(signal.place)}` : '');
const slot = (signal: AgentSignal) =>
  `${agentClock(signal.startsAt!)}–${agentClock(signal.endsAt!)} ${agentPlainText(signal.title, 30)}${signal.place ? `（${signal.place}）` : ''}`;
const bullet = (lines: readonly string[]) => lines.map((line) => `・${line}`).join('\n');

function basis(world: AgentWorld | null, domains: readonly AgentSignal['domain'][], now: number): string {
  if (!world) return '';
  const parts = agentCoverageLines(world)
    .filter((line) => domains.includes(line.domain) && (line.status === 'ready' || line.status === 'partial'))
    .map((line) => {
      const stale = line.checkedAt !== null && now - line.checkedAt > 10 * MINUTE;
      return `${line.label}${line.status === 'partial' ? '（部分）' : ''}${stale ? ` ${agentWhen(line.checkedAt!, now)} 讀取` : ''}`;
    });
  return parts.length ? `依這台裝置讀到的${parts.join('、')}` : '';
}

/** The world this campus's state may answer from: never one captured for another campus. */
function ownWorld(state: AgentMindState): AgentWorld | null {
  return state.settings.enabled && state.world && state.world.schoolId === state.schoolId ? state.world : null;
}

/**
 * Why there is no world to answer from. Each cause needs a different next step,
 * and none of them means "nothing is scheduled".
 */
function worldMissing(state: AgentMindState): string {
  if (!state.settings.enabled) return '持續留意目前是關閉的，所以我沒有在讀你的課表和待繳。打開後我就能直接回答，也會主動整理新變化。';
  if (state.world && state.world.schoolId !== state.schoolId)
    return '我手上的課表和待繳不是這個學校的，所以先不拿來回答。重新讀取這個學校的資料後，再問我一次。';
  return '我還沒讀到你的課表和待繳，所以現在沒辦法回答。開啟今日頁面讓我讀一次，再問我一次。';
}

/**
 * Reminders and memories as storage may hand them over: records a broken write left behind
 * (null, numbers, a text that is not a string, an impossible time) are dropped, not read.
 */
function liveReminders(state: AgentMindState, now: number): AgentReminder[] {
  return Array.isArray(state.reminders) ? pruneAgentReminders(state.reminders, now).filter((item) => typeof item.text === 'string') : [];
}

function liveMemories(state: AgentMindState): AgentMindMemory[] {
  return Array.isArray(state.memories)
    ? state.memories.filter((memory) => !!memory && typeof memory === 'object' && typeof memory.text === 'string')
    : [];
}

function scheduleMissing(world: AgentWorld | null): string {
  return world?.coverage.class?.note === 'stale_term'
    ? '你存的課表不是這學期的。更新課表後，我就能直接回答上課時間、空堂和衝堂。'
    : '我還看不到你這學期的課表。加入課表後，我就能直接回答上課時間、空堂和衝堂。';
}

function courseworkMissing(world: AgentWorld | null): string {
  const status = world?.coverage.coursework?.status;
  return status === 'unavailable'
    ? '作業資料暫時讀不到，我稍後會再試一次。'
    : '我現在看不到你的作業資料。連上課程或開啟今日頁面後，我就能整理待繳和截止時間。';
}

/**
 * A coursework source that lists only a window ahead says nothing about what is due after it. When
 * what was asked reaches past that window (`end`: where the question stops looking), the answer may
 * claim "nothing due" only up to the last day the reading covers, and says the rest was not read.
 */
function workReach(reading: AgentNow, now: number, end = Infinity): { upTo: string; note: string; only: string } | null {
  const until = reading.courseworkUntil;
  if (until === null || until >= end - 1) return null;
  const day = agentReachDay(until, now);
  if (!day) return { upTo: '讀到的範圍裡', note: '更晚截止的項目還沒讀到。', only: '' };
  // "到週日為止", "到 12/20（週日）為止": a date reads better set off from the word before it.
  const spaced = /^\d/u.test(day) ? ` ${day}` : day;
  return { upTo: `到${spaced}為止`, note: `這裡只讀到${spaced}截止的項目，更晚的還沒讀到。`, only: `這裡只讀到${spaced}截止的項目` };
}

function dueLine(signal: AgentSignal, now: number): string {
  const due = signal.dueAt;
  const course = signal.context ? `（${agentPlainText(signal.context, 20)}）` : '';
  if (due === null) return `${agentPlainText(signal.title, 40)}${course}：未設定截止時間`;
  if (due <= now) return `${agentPlainText(signal.title, 40)}${course}：${agentWhen(due, now)} 已截止，還在待繳${signal.detail.includes('可補交') ? '（可補交）' : ''}`;
  return `${agentPlainText(signal.title, 40)}${course}：${agentWhen(due, now)} 截止，還有 ${agentSpan(due - now)}`;
}

/** Sentences that ask for the same reminder with a time, each of which parses back as one. */
function reminderTimes(request: AgentReminderRequest, now: number, tonight: boolean): string[] {
  const ask = request.text === AGENT_REMINDER_PLACEHOLDER ? '叫我' : `提醒我${request.text}`;
  // A task that holds a date or a repeat of its own ("12/20 期末報告") only reads back when it is quoted.
  const worded = (when: string) => agentReminderSentence(when, request.text, now, { repeat: request.repeat }) ?? `${when}${ask}`;
  // "每天提醒我吃藥" asked for a repeat: a suggestion without it would set a single reminder.
  if (request.repeat) {
    // "每週三微積分下課後…": the weekday that was said; with none said, today's.
    const on = request.byClass?.day ?? now;
    const every =
      request.repeat === 'weekly' ? `每週${'日一二三四五六'[new Date(on + 8 * HOUR).getUTCDay()]}` : request.repeat === 'weekdays' ? '平日' : '每天';
    return [worded(`${every}早上八點`), worded(`${every}晚上九點`)];
  }
  // "今晚八點" said after eight has already gone by.
  const evening = tonight && agentDayStart(now) + 20 * HOUR - now > 30 * MINUTE;
  return [worded('30 分鐘後'), ...(evening ? [worded('今晚八點')] : []), worded('明天早上九點')];
}

/**
 * The sentence offered for cancelling one reminder, checked to cancel that one and no other when it is
 * said back; null when no wording is that sure (two reminders that say the same).
 */
function cancelSentence(live: readonly AgentReminder[], item: AgentReminder, now: number, otherwise: readonly string[] = []): string | null {
  const named = `取消提醒${agentReminderTextAt(item, now)}`;
  // By when it is due: for a reminder whose words name nothing ("時間到了"), or say what another one says.
  // The date is said as it is ("12月8日"), not as 明天: the sentence may be used after midnight.
  const due = new Date(item.at + 8 * HOUR);
  const timed = `取消${due.getUTCMonth() + 1}月${due.getUTCDate()}日 ${agentClock(item.at)} 的提醒`;
  const sentences = item.text === AGENT_REMINDER_PLACEHOLDER ? [...otherwise, timed, named] : [named, ...otherwise, timed];
  return (
    sentences.find((sentence) => {
      const parsed = parseAgentReminderRemoval(sentence);
      const found = parsed ? agentRemindersMatching(live, parsed, now) : [];
      return found.length === 1 && found[0].id === item.id;
    }) ?? null
  );
}

/** What a title comes down to when what someone typed is matched to a source's title. */
function titleKey(value: string): string {
  return agentPlainText(value, 200)
    .normalize('NFKC')
    .toLowerCase()
    .replace(/(?:\.{3}|…)$/u, '')
    .replace(/[「」『』\s]/gu, '');
}

/** Open work with this title; when `loose`, also one whose title starts with or contains the words. */
function workNamed(reading: AgentNow, title: string, loose: boolean, now: number): AgentSignal | null {
  const key = titleKey(title);
  if (key.length < 2) return null;
  const rank = (signal: AgentSignal): number => {
    const own = titleKey(signal.title);
    if (own === key) return 4;
    if (!loose || own.length < 2) return 0;
    // "報告" is "期末報告" before it is a title that only mentions a report somewhere inside.
    if (own.startsWith(key)) return 3;
    if (own.endsWith(key)) return 2;
    return own.includes(key) || key.includes(own) ? 1 : 0;
  };
  // Work still ahead of its deadline first: that is what there is time left to plan for.
  const standing = (signal: AgentSignal) => (signal.dueAt === null ? 1 : signal.dueAt > now ? 0 : 2);
  let best: AgentSignal | null = null;
  let score = 0;
  // openWork is ordered by deadline, and a stable sort keeps that order within each group.
  for (const signal of [...reading.openWork].sort((a, b) => standing(a) - standing(b))) {
    const own = rank(signal);
    if (own > score) {
      best = signal;
      score = own;
    }
  }
  return best;
}

/** The open work a "find time for…" sentence names, if it names one. */
function plannedWork(reading: AgentNow, intent: { title: string; quoted: boolean }, now: number): AgentSignal | null {
  // Typed words match loosely only when they name coursework: "讀書" is not the assignment "讀書心得".
  const loose = intent.quoted || WORK_NOUN.test(intent.title);
  const rest = intent.quoted ? '' : intent.title.replace(PLAN_VERB, '').trim();
  return (
    workNamed(reading, intent.title, loose, now) ??
    (rest.length >= 2 && rest !== intent.title ? workNamed(reading, rest, loose, now) : null)
  );
}

function reply(text: string, extra: Partial<AgentAskReply> = {}): AgentAskReply {
  return { text, links: [], suggestions: [], basis: '', saved: [], ...extra };
}

/** A clause beside "不用留意獎學金了" that asks for something of its own: "幫我留意實習", "提醒我明天交報告". */
const ASKS_MORE =
  /幫我|替我|請|麻煩|提醒|留意|注意|關注|追蹤|記得|記住|記下|忘記|忘掉|取消|刪|改成|改到|設定|安排|告訴我|通知我|跟我說|幾點|什麼|甚麼|哪|誰|怎麼|多少|有沒有|是不是/u;
/**
 * One that opens as a request does, though it is not understood by itself: "請幫我看一下", "記得跟我說".
 * "申請已經截止了", "活動取消了" and "我會自己注意" only say why.
 */
const OPENS_A_REQUEST =
  /^(?:那|就|也|再|順便|另外|然後|還有)*(?:(?:請|麻煩|拜託)(?=[你妳您幫問給把再先看查告通提留說記跟])|幫我|替我|提醒我|告訴我|通知我|跟我說|記得(?=[跟告提通幫要叫把先再])|(?:別|不要)忘|記住|記下)/u;
/** One that asks a question: "那宿舍怎麼辦？". "不知道為什麼" and "我忘了是哪個" remark, and ask nothing. */
const ASKS_WHAT = /幾點|什麼|甚麼|哪|誰|怎麼|多少|有沒有|是不是/u;
const ONLY_REMARKS = /不知道|不曉得|不確定|不清楚|不懂|忘了|忘記|不管|無論|隨便/u;

function classesOn(world: AgentWorld, dayStart: number): AgentSignal[] {
  return world.signals
    .filter(
      (signal) =>
        signal.domain === 'class' &&
        signal.state !== 'cancelled' &&
        signal.startsAt !== null &&
        signal.endsAt !== null &&
        signal.startsAt >= dayStart &&
        signal.startsAt < dayStart + DAY,
    )
    .sort((a, b) => a.startsAt! - b.startsAt!);
}

function eventsOn(world: AgentWorld, dayStart: number): AgentSignal[] {
  return world.signals
    .filter(
      (signal) =>
        (signal.domain === 'calendar' || signal.domain === 'event') &&
        signal.state !== 'cancelled' &&
        signal.startsAt !== null &&
        signal.endsAt !== null &&
        signal.startsAt < dayStart + DAY &&
        signal.endsAt > dayStart,
    )
    .sort((a, b) => a.startsAt! - b.startsAt!);
}

/**
 * What "再提醒我一次" stands for: the reminder set or gone off last, within the day. Null when there is
 * none, or when it had no task of its own either.
 */
function lastReminded(state: AgentMindState, now: number): string | null {
  let text: string | null = null;
  let latest = -Infinity;
  for (const item of liveReminders(state, now)) {
    const moment = Math.max(item.createdAt, item.at <= now ? item.at : -Infinity);
    if (!(moment <= now) || now - moment > DAY || moment <= latest) continue;
    latest = moment;
    // Asked for again on another day, it is the task as it reads by now; one that repeats spoke from the day
    // it last came on.
    text = item.text === AGENT_REMINDER_PLACEHOLDER ? item.text : item.repeat ? agentReminderTextOn(item.text, moment, now) : agentReminderTextAt(item, now);
  }
  return text !== null && text !== AGENT_REMINDER_PLACEHOLDER ? text : null;
}

/**
 * Answer an intent from the assistant's current state. Instructions (remember,
 * watch, pause) return the updated state; questions return it unchanged except
 * for marking what was read out as seen.
 */
export function answerAgentAsk(
  state: AgentMindState,
  intent: AgentAskIntent,
  now: number,
): { state: AgentMindState; reply: AgentAskReply } {
  // Whatever is said next closes the question the assistant last asked; an answer that asks again opens its own.
  const closed = state.asked === undefined ? state : askInAgentMind(state, null, now);
  if (intent.type === 'remind_remove' && intent.removal.all !== true && intent.removal.pending === true) {
    const dropped = dropAsked(state, closed, intent.removal, now);
    if (dropped) return dropped;
  }
  return answerAsk(closed, intent, now);
}

/**
 * "取消提醒" / "算了" said to "要什麼時候提醒你？": the request that was being asked about is dropped. It was
 * never set, so there is nothing to remove, and no reminder that is set goes in its place. Null when the
 * sentence names a reminder that is set ("取消交作業的提醒", with one about 交作業 on the list): that one is
 * what it says.
 */
function dropAsked(
  state: AgentMindState,
  closed: AgentMindState,
  removal: Extract<AgentReminderRemoval, { all: false }>,
  now: number,
): { state: AgentMindState; reply: AgentAskReply } | null {
  const live = liveReminders(closed, now);
  if (removal.unnamed !== true && removal.scope === undefined && agentRemindersMatching(live, removal, now).length) return null;
  const asked = openAsked(state, now);
  const set = live.some((item) => item.doneAt === null);
  const suggestions = set ? ['我有哪些提醒'] : [];
  // The question was answered or went stale in between: nothing was being asked, and nothing set is touched.
  if (!asked || asked.moves)
    return {
      state: closed,
      reply: reply(`我沒有在等你回答的提醒，所以沒有取消任何東西。${set ? '要取消已經設好的提醒，請說「取消提醒＋內容」。' : ''}`, { suggestions }),
    };
  const what = asked.text === AGENT_REMINDER_PLACEHOLDER ? '這個提醒就先不設' : `「${agentPlainText(asked.text, 40)}」就先不設提醒`;
  return { state: closed, reply: reply(`好，${what}。${set ? '已經設好的提醒都沒有動。' : ''}`, { suggestions }) };
}

/** The classes the timetable shows, as far as it was read. */
function timetableClasses(world: AgentWorld): AgentSignal[] {
  return world.signals.filter(
    (signal) =>
      signal.domain === 'class' && signal.state !== 'cancelled' && signal.startsAt !== null && signal.endsAt !== null && typeof signal.title === 'string',
  );
}

/** The class running or coming today: what "下課後" and "上課前" mean with nothing said of which class. */
function nearestClass(world: AgentWorld, anchor: 'after_class' | 'before_class', now: number, reach = 0): AgentSignal | null {
  const classes = readAgentNow(world, now).today.filter((signal) => signal.domain === 'class');
  const running = classes.find((signal) => signal.startsAt! <= now);
  const coming = classes.find((signal) => signal.startsAt! > now);
  const near = (anchor === 'after_class' ? (running ?? coming) : coming) ?? null;
  // "下課十分鐘後", said three minutes after the last class ended: none is ahead, and ten minutes from that one still is.
  return near ?? latelyPassed(timetableClasses(world), anchor, now, reach);
}

/**
 * Of the classes whose time has gone by (the end of class, or its start), the latest one from which a stretch of
 * `reach` is still ahead: what "下課十分鐘後" means once the class is over. Null with no stretch after it.
 */
function latelyPassed(classes: readonly AgentSignal[], anchor: 'after_class' | 'before_class', now: number, reach: number): AgentSignal | null {
  if (reach <= 0) return null;
  const point = (signal: AgentSignal) => (anchor === 'after_class' ? signal.endsAt! : signal.startsAt!);
  const [latest = null] = classes.filter((signal) => point(signal) <= now && point(signal) + reach > now).sort((a, b) => point(b) - point(a));
  return latest;
}

/**
 * The meetings of the course that words before 下課 or 上課前 name ("英文" of "英文下課後", "請 第二節英文"): the
 * course whose title closes them, as it is written ("英文二" for 英文（二）) or without its number ("英文"), the
 * longest such; or the only course whose title holds them ("微積" of 微積分). Several courses that merely hold
 * them ("物理" of 普通物理 and 物理實驗) are not told apart here: their meetings come back as `among`, and none
 * is named. Anything else there ("第一節", "最後一堂課") names none.
 */
function classesNamed(classes: readonly AgentSignal[], words: string): { named: AgentSignal[]; among: AgentSignal[]; fore: string } {
  const squash = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
  // Brackets and marks are not said aloud.
  const plain = (value: string) => squash(value).replace(/[()[\]{}<>【】〔〕「」『』《》〈〉\-–—_·・:：,，、.。]/gu, '');
  const said = plain(words).replace(/課$/u, '');
  if (said.length < 2) return { named: [], among: [], fore: '' };
  const base = (title: string) =>
    plain(squash(title).replace(/[([{【〔].*$/u, '')).replace(/(?:[0-9一二三四五六七八九十上下甲乙丙]|(?<=\p{Script=Han})(?:i{1,3}|iv|v))+$/u, '');
  const closes = (signal: AgentSignal) =>
    Math.max(0, ...[plain(signal.title), base(signal.title)].filter((title) => title.length >= 2 && said.endsWith(title)).map((title) => title.length));
  const longest = Math.max(0, ...classes.map(closes));
  if (longest) {
    // What stands before the title, as it was said: "交作業，" of "交作業，英文".
    let cut = words.length;
    while (cut > 0 && plain(words.slice(cut)).replace(/課$/u, '').length < longest) cut -= 1;
    return { named: classes.filter((signal) => closes(signal) === longest), among: [], fore: words.slice(0, cut) };
  }
  const holding = classes.filter((signal) => plain(signal.title).includes(said));
  return new Set(holding.map((signal) => plain(signal.title))).size === 1 ? { named: holding, among: [], fore: '' } : { named: [], among: holding, fore: '' };
}

/**
 * Words before a course's name that only say which class or wait for it ("第二節英文", "等英文", "幫我在英文",
 * "我的英文", "上完英文"): they are not a task. Anything else there is one, said before the class:
 * "交作業，英文下課後".
 */
const CLASS_LEAD_ONLY =
  /^(?:請|麻煩|拜託|幫我|記得|那|就|是|對|還有|然後|另外|再來|接著|而且|順便|大概|大約|約|差不多|等到?|直到|到了?|在|等?我的?|[你妳]的?|今天的?|[上聽]完?|下完|第\s*(?:\d{1,2}|[一二三四五六七八九十]{1,3})\s*[節堂]課?的?|[這那下]一?[節堂]課?的?|\s)+$/u;
/** The same words where they open what says which class: the 在 of "在最後一堂". */
const CLASS_JOINS = /^(?:請|記得|就|是|在|等到?|直到|到了?|大概|大約|約|差不多)+/u;
/** A pause, and what is said after the last one: "交作業，" and "最後一堂" of "交作業，最後一堂". */
const AFTER_LAST_PAUSE = /^(.*[,，、。.；;：:])\s*([^,，、。.；;：:]+)$/u;
/** The same where a space was typed for the pause: "交作業 最後一堂". */
const AFTER_LAST_SPACE = /^(.*\S\s)\s*(\S+)$/u;

/**
 * "最後一堂" / "第一堂課" / "第二堂" / "下一堂課", said before 下課 or 上課前: a class by its place in the day.
 * 節 counts periods, which need not be classes: only "最後一節", and "第一節" before a class begins, are read so.
 */
function classPlace(words: string, anchor: 'after_class' | 'before_class'): { nth: number | 'last' | 'next'; said: string; fore: string } | null {
  // "交作業，最後一堂": the task was said first, and what follows the last pause says which class.
  const parted = AFTER_LAST_PAUSE.exec(words) ?? AFTER_LAST_SPACE.exec(words);
  const last = parted ? classPlaceSaid(parted[2].replace(CLASS_JOINS, ''), anchor) : null;
  if (last && parted) return { ...last, fore: parted[1] };
  // "等最後一堂" / "在最後一堂": the words that only join it to the sentence are no part of which class.
  const whole = classPlaceSaid(words.replace(CLASS_JOINS, ''), anchor);
  return whole ? { ...whole, fore: '' } : null;
}

function classPlaceSaid(words: string, anchor: 'after_class' | 'before_class'): { nth: number | 'last' | 'next'; said: string } | null {
  const text = words.replace(/\s+/gu, '').replace(/^的/u, '');
  if (/^最後(?:一|那)?[堂節]課?$/u.test(text)) return { nth: 'last', said: '最後一堂' };
  if (/^下一?[堂節]課?$/u.test(text)) return { nth: 'next', said: '下一堂' };
  const nth = /^第([一二三四五六七八九])堂課?$/u.exec(text) ?? (anchor === 'before_class' ? /^第(一)節課?$/u.exec(text) : null);
  return nth ? { nth: DIGIT[nth[1]], said: `第${nth[1]}堂` } : null;
}

/**
 * What was said before the class that is a task of its own: "交作業" of "交作業，英文". Words that only say
 * which class or join it to the sentence ("在", "等", "第二節") are none, and neither is the task said again
 * ("交作業，英文下課後交作業").
 */
function taskBeforeClass(fore: string, task: string): string {
  const flat = (value: string) => value.normalize('NFKC').toLowerCase().replace(/\s+/gu, '');
  const trim = (words: string) => words.replace(/^[\s,，、。.；;：:]+|[\s,，、。.；;：:]+$/gu, '');
  const whole = trim(fore);
  const parted = /^(.*[\s,，、。.；;：:])([^\s,，、。.；;：:]+)$/u.exec(whole);
  // The tone that closed the task ("交作業喔，英文下課後") is no part of it; "酒吧" and "網吧" are places.
  const before = (parted && CLASS_LEAD_ONLY.test(parted[2]) ? trim(parted[1]) : whole)
    .replace(/(?<=\S)(?:喔|哦|啦|囉|唷|(?<![酒網貼氧書水琴])吧)$/u, '')
    .replace(/(?<=[^\s現正實存自所好])(?:等到|在)$/u, '');
  return before && !CLASS_LEAD_ONLY.test(before) && flat(before) !== flat(task) ? before : '';
}

/** What joins courses said together: the 跟 of "微積分跟英文", the 、 of "微積分、英文". */
const COURSE_JOINED = /^(.*?)\s*(跟|和|與|及|或是?|或者|還是|、)$/u;

/**
 * The courses said before a class time: one ("英文"), or several said together ("微積分跟英文", "微積分、英文和
 * 物理"), each as classesNamed() finds it. `others` are the ones joined on before the last, in the order said,
 * and `fore` is what was said before all of them. A word joined on that is no course ("媽媽跟英文") stays in
 * `fore`, and so does a task that a 、 closes ("讀微積分、英文").
 */
function coursesSaid(classes: readonly AgentSignal[], words: string): { named: AgentSignal[]; among: AgentSignal[]; fore: string; others: AgentSignal[][] } {
  const last = classesNamed(classes, words);
  const others: AgentSignal[][] = [];
  let fore = last.fore;
  while (last.named.length && others.length < 6) {
    const joined = COURSE_JOINED.exec(fore.replace(/[\s,，。.；;：:]+$/u, ''));
    const other = joined ? classesNamed(classes, joined[1]) : null;
    if (!joined || !other?.named.length) break;
    if (joined[2] === '、' && other.fore && !/[\s,，、。.；;：:]$/u.test(other.fore) && !COURSE_JOINED.test(other.fore)) break;
    others.unshift(other.named);
    fore = other.fore;
  }
  return { named: last.named, among: last.among, fore, others };
}

/** Each course once, as it is first met: the meetings of 英文 on Monday and Wednesday are one course. */
function coursesOnce(signals: readonly AgentSignal[]): AgentSignal[] {
  return signals.filter((signal, index) => signals.findIndex((other) => other.title === signal.title) === index);
}

/** A class time as it is said: "下課後", "上課前", "下課後10分鐘", "上課前30分鐘", "下課前5分鐘". */
function classTimeSaid(anchor: 'after_class' | 'before_class', shift: number | undefined): string {
  if (shift === undefined) return anchor === 'after_class' ? '下課後' : '上課前';
  return `${anchor === 'after_class' ? '下課' : '上課'}${shift < 0 ? '前' : '後'}${Math.abs(shift)}分鐘`;
}

/**
 * The class a reminder is asked by, where its words say which: named ("英文下課後提醒我交作業"), on a day
 * ("明天下課後", "今天上課前"), or both ("明天物理下課後"). Returns the request as it reads by that class, and
 * the meeting meant: of a class named, its next one that has yet to end (or to begin), on the day said where
 * one is; with only a day said, today's class running or coming, and on a later day the last class to end, or
 * the first to begin (`place` then says so, where the day has several).
 *
 * `target` is null where the class is in the timetable and no meeting of it is ahead (today, when today is
 * said): another class is not put in its place, and the time is asked for. On a later day that shows no such
 * meeting, the request stays as the day alone reads; `absent` then names what the timetable does not show
 * there, said only of a day the reading reaches (one with a class on it or after it). Null where the words
 * settle nothing: no course is by that name.
 *
 * What is said before the course's name is kept as the task, or with it ("提醒我交作業，英文下課後"), unless it
 * only says which class. A class time that has just gone by is still the one meant where a stretch said after
 * it is ahead ("英文下課十分鐘後", three minutes after 英文 ended) and no meeting of it is ahead instead.
 *
 * Words that several courses hold ("物理", of 普通物理 and 物理實驗) mean the one of them running or coming next
 * today, or the only one of them meeting on the day said. Where that settles none, which one is not guessed:
 * `among` lists them, to be asked about (`idle`: today was said and none of them has a meeting left), and on
 * a later day the request stays as the day alone reads. A repeat with no day said is each time one course
 * meets, so there the words must name one: several that hold them, or that go by them ("英文", of 英文（一）
 * and 英文（二）), are asked about.
 *
 * Several courses said together ("微積分跟英文下課後") are asked about the same way (`joined`). A day said with
 * them stays (`day`): only those meeting on it are in question, the one that does is the one meant, and where
 * none does the request stays as the day alone reads.
 *
 * A class said by its place ("最後一堂下課後", "明天第一堂課上課前", "下一堂課下課後") is that one of the day
 * said, or of today; `over` is the one meant when it is today's and no longer ahead.
 */
function classAskedBy(
  world: AgentWorld,
  request: AgentReminderRequest,
  now: number,
): {
  request: AgentReminderRequest;
  target: AgentSignal | null;
  course: AgentSignal | null;
  place: string;
  absent: string;
  among?: { courses: AgentSignal[]; idle: boolean; joined?: true; day?: number };
  over?: { signal: AgentSignal; place: string };
  /** The one weekday the course meets on, where a repeat said for every day was made weekly for it. */
  weekday?: number;
  /** The weekdays the course meets on, where a repeat said for every day cannot be one time a week. */
  spread?: number[];
} | null {
  const said = request.byClass;
  // Without a day, the class is when only where nothing else is.
  if (!said || (said.day === undefined && (request.at !== null || request.anchor !== said.anchor))) return null;
  const today = agentDayStart(now);
  // "每週一英文下課後", said on a Monday once its hour has gone by: the day read is next week's, and the class
  // meant is the one of that weekday, which the timetable shows within the week it is read for.
  const weekly = request.repeat === 'weekly';
  const day =
    said.day === undefined ? null : weekly && said.day >= today + 7 * DAY ? said.day - Math.floor((said.day - today) / (7 * DAY)) * 7 * DAY : said.day;
  const classes = timetableClasses(world);
  const point = (signal: AgentSignal) => (said.anchor === 'after_class' ? signal.endsAt! : signal.startsAt!);
  const ahead = (signal: AgentSignal) => point(signal) > now;
  const then = (signal: AgentSignal) => day === null || agentDayStart(signal.startsAt!) === day;
  // "下課十分鐘後": the stretch said after the class time, for a class whose time has just gone by.
  const reach = Math.max(0, request.shift ?? 0) * MINUTE;
  const lately = (pool: readonly AgentSignal[]) => latelyPassed(pool, said.anchor, now, reach);
  // A repeat goes on after today: a class time that has gone by is still its hour, from its next time on.
  const gone = (pool: readonly AgentSignal[]): AgentSignal | null => (request.repeat ? ([...pool].sort((a, b) => point(b) - point(a))[0] ?? null) : null);
  const byThat: AgentReminderRequest = {
    ...request,
    text: said.task || AGENT_REMINDER_PLACEHOLDER,
    at: null,
    exact: false,
    past: false,
    anchor: said.anchor,
  };
  // What the timetable does not show on a later day is said only as far as the reading goes.
  const reached = day !== null && classes.some((signal) => agentDayStart(signal.startsAt!) >= day);
  // Where a timetable was read at all, a day it shows nothing for is said to have none to match.
  const unmatched = (what: string) => (readAgentNow(world, now).scheduleKnown ? `我讀到的課表裡對照不到${what}的課。` : '');
  const dayName = day === null ? '' : agentWhen(day, now).replace(/\s*\d{1,2}:\d{2}$/u, '');
  /**
   * The request by that class, with what was said before the class kept as the task, or with it: "提醒我交作業，
   * 英文下課後". Said again after it ("交作業，英文下課後交作業"), it is said once; and what only joins the class
   * to the sentence ("交作業，在英文下課後") is no task.
   */
  const withTask = (fore: string): AgentReminderRequest => {
    const kept = taskBeforeClass(fore, said.task);
    return kept ? { ...byThat, text: agentPlainText(`${kept} ${said.task}`.trim(), 80) } : byThat;
  };
  const placed = said.name ? classPlace(said.name, said.anchor) : null;
  if (placed) {
    const byPlace = withTask(placed.fore);
    const on = day ?? today;
    const those = classes.filter((signal) => agentDayStart(signal.startsAt!) === on).sort((a, b) => a.startsAt! - b.startsAt!);
    if (placed.nth === 'next') {
      // The class after the one running: only today has one.
      if (on !== today) return null;
      return { request: byPlace, target: those.find((signal) => signal.startsAt! > now) ?? null, course: null, place: '', absent: '' };
    }
    const later = (a: AgentSignal, b: AgentSignal) => (said.anchor === 'after_class' ? a.endsAt! > b.endsAt! : a.startsAt! > b.startsAt!);
    const pick =
      placed.nth === 'last' ? (those.length ? those.reduce((last, signal) => (later(signal, last) ? signal : last)) : null) : (those[placed.nth - 1] ?? null);
    // "每天最後一堂下課後", said once it is over: a repeat begins at its next time.
    if (pick && (ahead(pick) || lately([pick]) || request.repeat)) return { request: byPlace, target: pick, course: null, place: placed.said, absent: '' };
    if (on === today) return { request: byPlace, target: null, course: null, place: '', absent: '', ...(pick ? { over: { signal: pick, place: placed.said } } : {}) };
    return { request, target: null, course: null, place: '', absent: !those.length ? (reached ? `我讀到的課表裡，${dayName}沒有課。` : unmatched(dayName)) : '' };
  }
  if (said.name) {
    const { named: closing, among, fore, others } = coursesSaid(classes, said.name);
    if (!closing.length) {
      if (!among.length) return null;
      // "每天物理下課後", of 普通物理 and 物理實驗: a repeat is each time one course meets, and which is asked.
      if (request.repeat && day === null)
        return { request: byThat, target: null, course: null, place: '', absent: '', among: { courses: coursesOnce(among), idle: false } };
      const only = (on: number) => {
        const pool = among.filter((signal) => ahead(signal) && agentDayStart(signal.startsAt!) === on).sort((a, b) => a.startsAt! - b.startsAt!);
        return { some: pool.length > 0, one: new Set(pool.map((signal) => signal.title)).size === 1 ? pool[0] : null };
      };
      const near = day === null || day === today ? nearestClass(world, said.anchor, now) : null;
      const thatDay = only(day ?? today);
      const target = (near && among.some((signal) => signal.id === near.id) ? near : null) ?? thatDay.one ?? lately(among.filter(then));
      if (target) return { request: byThat, target, course: target, place: '', absent: '' };
      if (day !== null && day !== today) return null;
      return {
        request: byThat,
        target: null,
        course: null,
        place: '',
        absent: '',
        among: { courses: coursesOnce(among), idle: day === today && !thatDay.some, ...(day !== null ? { day } : {}) },
      };
    }
    const next = (pool: readonly AgentSignal[]) => {
      const [coming = null] = pool.filter(ahead).sort((a, b) => a.startsAt! - b.startsAt!);
      return coming ?? lately(pool) ?? gone(pool);
    };
    // "提醒我交作業，英文下課後": the task was said first.
    const byCourse = withTask(fore);
    const named = others.length ? [...others.flat(), ...closing] : closing;
    const courses = coursesOnce(named);
    // "微積分跟英文下課後": several courses are said, and which of their classes is meant is not guessed.
    if (others.length && courses.length > 1) {
      if (day === null) return { request: byCourse, target: null, course: null, place: '', absent: '', among: { courses, idle: false, joined: true } };
      // "明天英文跟物理下課後": the day said stays, and only the ones that meet on it are in question.
      const onDay = courses.map((course) => ({ course, target: next(named.filter((signal) => signal.title === course.title && then(signal))) }));
      const left = onDay.flatMap((row) => (row.target ? [row.target] : []));
      const without = onDay.filter((row) => !row.target).map((row) => name(row.course));
      const none = `我讀到的課表裡，${without.join('和')}${dayName}${day === today ? '接下來' : ''}${without.length > 1 ? '都' : ''}沒有課。`;
      if (left.length > 1) return { request: byCourse, target: null, course: null, place: '', absent: '', among: { courses: left, idle: false, joined: true, day } };
      if (left.length === 1) return { request: byCourse, target: left[0], course: left[0], place: '', absent: reached ? none : '' };
      if (day === today) return { request: byCourse, target: null, course: null, place: '', absent: '', among: { courses, idle: true, joined: true, day } };
      return { request, target: null, course: null, place: '', absent: reached ? none : '' };
    }
    // "每天英文下課後": each time 英文 meets. A repeat comes at one hour, so where the course meets on one
    // weekday it is kept weekly, on that day; where it meets on several, which one is not guessed.
    // "每週英文下課後", with no weekday said, is each week's 英文 the same way.
    if (request.repeat && day === null) {
      // "每週英文下課後", of 英文（一） on Mondays and 英文（二） on Wednesdays: two courses, not one that meets twice.
      if (courses.length > 1) return { request: byCourse, target: null, course: null, place: '', absent: '', among: { courses, idle: false } };
      const weekdays = [...new Set(named.map((signal) => new Date(signal.startsAt! + 8 * HOUR).getUTCDay()))].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
      if (weekdays.length > 1) return { request: byCourse, target: null, course: named[0], place: '', absent: '', spread: weekdays };
      if (request.repeat !== 'weekly')
        return { request: { ...byCourse, repeat: 'weekly' }, target: next(named), course: named[0], place: '', absent: '', weekday: weekdays[0] };
    }
    const target = next(named.filter(then));
    if (target || day === null || day === today) return { request: byCourse, target, course: target ?? named[0], place: '', absent: '' };
    return {
      request,
      target: null,
      course: named[0],
      place: '',
      absent: reached
        ? `我讀到的課表裡，${courses.map(name).join('和')}${dayName}${courses.length > 1 ? '都' : ''}沒有課。`
        : unmatched(`${courses.map(name).join('和')}${dayName}`),
    };
  }
  if (day === null) return null;
  // "每週一下課後", said on a Monday: the day's own class, as on any other day, so that the hour is the same
  // whenever it is said. Without a repeat, today's class is the one running or coming.
  if (day === today && !weekly) return { request: byThat, target: nearestClass(world, said.anchor, now, reach), course: null, place: '', absent: '' };
  const those = classes.filter((signal) => then(signal) && (weekly || ahead(signal))).sort((a, b) => a.startsAt! - b.startsAt!);
  if (!those.length) return { request, target: null, course: null, place: '', absent: reached ? `我讀到的課表裡，${dayName}沒有課。` : unmatched(dayName) };
  // "明天下課後" is once that day's classes are over; "明天上課前" is before the first of them.
  const target = said.anchor === 'after_class' ? those.reduce((last, signal) => (signal.endsAt! > last.endsAt! ? signal : last)) : those[0];
  return {
    request: byThat,
    target,
    course: null,
    place: those.length > 1 ? (said.anchor === 'after_class' ? '最後一堂' : '第一堂') : '',
    absent: '',
  };
}

function answerAsk(state: AgentMindState, intent: AgentAskIntent, now: number): { state: AgentMindState; reply: AgentAskReply } {
  const world = ownWorld(state);

  // Instructions work even while noticing is off: they are the user's own choices.
  switch (intent.type) {
    case 'pause': {
      const next = pauseAgentMind(state, intent.until, now);
      // What the person set for a time is theirs to keep: it rings through the quiet, and the reply says so.
      const ringing = liveReminders(next, now).some((item) => item.doneAt === null);
      return {
        state: next,
        reply: reply(
          `好，${agentWhen(next.pausedUntil ?? intent.until, now)} 前我不會主動提醒。清單還是會更新，你隨時可以問我。${
            ringing ? '\n你自己設的提醒照常會響；不要的話，請說「取消提醒＋內容」。' : ''
          }`,
          { suggestions: ['可以提醒我了', ...(ringing ? ['我有哪些提醒'] : [])] },
        ),
      };
    }
    case 'resume':
      return {
        state: pauseAgentMind(state, null, now),
        reply: reply(state.pausedUntil ? '好，我恢復主動提醒。' : '我本來就有在提醒，會繼續留意。', { suggestions: ['你注意到什麼'] }),
      };
    case 'watch_add': {
      const result = watchInAgentMind(state, createAgentWatch(intent.request, now), now);
      if (!result.watch)
        return { state, reply: reply(`留意清單已經有 ${AGENT_WATCH_MAX} 項了。先取消一項，我才能再加。`, { suggestions: ['你在留意什麼'] }) };
      const found = result.matches.slice(0, 3);
      return {
        state: result.state,
        reply: reply(
          [
            `好，我會留意${describeAgentWatch(result.watch)}，一有就告訴你。`,
            found.length ? `目前已經有 ${result.matches.length} 則相關：\n${bullet(found.map((signal) => agentPlainText(signal.title, 50)))}` : '目前還沒有相關的項目。',
            state.settings.enabled ? '' : '持續留意目前是關閉的，打開後才會開始比對。',
          ]
            .filter(Boolean)
            .join('\n'),
          {
            links: found.flatMap((signal) => (signal.href ? [{ label: agentPlainText(signal.title, 30), href: signal.href }] : [])),
            suggestions: ['你在留意什麼'],
            basis: '只比對我看得到的公告、作業、活動與通知',
          },
        ),
      };
    }
    case 'watch_remove': {
      const removal = intent.removal;
      // "不用留意獎學金了，幫我留意宿舍": a clause beside it that is a request of its own, about nothing on the
      // list, says nothing of which watch goes or stays. The rest is answered, and that clause is said back.
      const besides =
        removal.all !== true && removal.beside
          ? removal.beside
              .split(/[，,；;]+/u)
              .map((clause) => clause.trim())
              .filter(Boolean)
          : [];
      const asking = besides.filter((clause) => {
        if (!ASKS_MORE.test(clause)) return false;
        const own = parseAgentAsk(clause, now, state);
        if (!own) return false;
        // "提醒我明天去看宿舍" is a request of its own, though it names a watch; "宿舍還是要留意" speaks of the list.
        const ofList = own.type === 'watch_add' || own.type === 'watch_remove' || own.type === 'watching';
        return !ofList || !agentWatchesMatchingRemoval(state.watches, { all: false, topic: clause }).length;
      });
      if (removal.all !== true && asking.length) {
        const beside = besides.filter((clause) => !asking.includes(clause)).join('，');
        const rest = answerAgentAsk(state, { ...intent, removal: { ...removal, beside: beside || undefined } }, now);
        return {
          ...rest,
          reply: {
            ...rest.reply,
            text: `${rest.reply.text}另外那句「${asking.join('，')}」我沒有一起處理，請再單獨說一次。`,
            suggestions: [...rest.reply.suggestions, ...asking].slice(0, 4),
          },
        };
      }
      const targets = agentWatchesMatchingRemoval(state.watches, removal);
      const label = (watch: AgentWatch) => `「${watch.terms.join('、') || watch.text}」`;
      // Each offered sentence is checked to remove exactly that watch when it is said back.
      const removing = (watch: AgentWatch) => {
        const sentence = watch.terms.length ? `不用再留意${watch.terms[0]}了` : '';
        const parsed = sentence ? parseAgentWatchRemoval(sentence) : null;
        const found = parsed ? agentWatchesMatchingRemoval(state.watches, parsed) : [];
        return found.length === 1 && found[0].id === watch.id ? [sentence] : [];
      };
      // "不用留意學校的獎學金了", with watches on 獎學金 and 校內獎學金: which of them is meant is not said, so none
      // goes. They are named, with the sentence that removes each.
      const vague = !targets.length && removal.all !== true ? agentWatchesUnsure(state.watches, removal) : null;
      if (vague)
        return {
          state,
          reply: reply(
            `我分不出「${agentPlainText(vague.name, 30)}」指的是哪一項，所以沒有取消任何一項。名稱對得上的有：${vague.among
              .slice(0, 6)
              .map(label)
              .join('、')}${vague.among.length > 6 ? `等 ${vague.among.length} 項` : ''}，要我不再留意哪一項？`,
            { suggestions: [...vague.among.slice(0, 3).flatMap(removing), '你在留意什麼'] },
          ),
        };
      // "除了實習，不用再留意了" / "不用留意了，只留實習" say what stays. Which of the others go is not said, so
      // none does: they are told, and the sentences that remove them are offered.
      const keeping = removal.all !== true ? agentWatchesKept(state.watches, removal) : [];
      const staying = removal.all !== true && removal.unnamed === true ? keeping : [];
      if (!targets.length && staying.length) {
        const others = state.watches.filter((watch) => !staying.includes(watch));
        const kept = staying.slice(0, 6).map(label).join('、');
        if (!others.length)
          return { state, reply: reply(`${kept}我會繼續留意。除此之外我沒有在留意別的，所以沒有取消任何一項。`, { suggestions: ['你在留意什麼'] }) };
        return {
          state,
          reply: reply(
            `${kept}我會繼續留意，目前沒有取消任何一項。其他在留意的還有：${others.slice(0, 6).map(label).join('、')}${
              others.length > 6 ? `等 ${others.length} 項` : ''
            }，要我不再留意哪一項？`,
            { suggestions: [...others.slice(0, 3).flatMap(removing), '你在留意什麼'] },
          ),
        };
      }
      // "不用留意獎學金了，校內獎學金還是要", with a watch on 校內獎學金 alone: the only one the words could take
      // away is the one they say stays.
      if (
        !targets.length &&
        keeping.length &&
        removal.all !== true &&
        removal.unnamed !== true &&
        agentWatchesMatchingRemoval(state.watches, { ...removal, kept: undefined, beside: undefined }).length
      )
        return { state, reply: reply(`${keeping.slice(0, 6).map(label).join('、')}我會繼續留意，所以沒有取消任何一項。`, { suggestions: ['你在留意什麼'] }) };
      // "獎學金不用留意了，但校內的要留著": a clause says something of a watch that cannot be told from the list. It
      // may be any the topic reaches, so only one that goes by exactly the name said is removed; the others are
      // named, with the sentence that removes each.
      const held = removal.all !== true ? agentWatchesHeldBack(state.watches, removal) : [];
      const unsure = removal.all !== true && removal.kept ? '你說有一項要留著，但我對不上是哪一項' : '另外那句我看不出是在說哪一項';
      if (!targets.length && held.length && removal.all !== true)
        return {
          state,
          reply: reply(
            `${unsure}，所以沒有取消任何一項。和「${removal.topic}」對得上的有：${held.slice(0, 6).map(label).join('、')}${
              held.length > 6 ? `等 ${held.length} 項` : ''
            }，要我不再留意哪一項？`,
            { suggestions: [...held.slice(0, 3).flatMap(removing), '你在留意什麼'] },
          ),
        };
      // "不用再留意了" with several watches on the list: it is asked which one, and nothing is removed.
      if (!targets.length && removal.all !== true && removal.unnamed === true && state.watches.length > 1) {
        const offers = state.watches.slice(0, 3).flatMap(removing);
        return {
          state,
          reply: reply(
            `你要我不再留意哪一項？目前在留意：${state.watches.slice(0, 6).map(label).join('、')}${
              state.watches.length > 6 ? `等 ${state.watches.length} 項` : ''
            }。全部都不用的話，請說「取消所有留意」。`,
            { suggestions: [...offers, '取消所有留意'] },
          ),
        };
      }
      // "不用留意了，獎學金已經公布了" / "除了獎學金，不用再留意了", with one watch, on 實習: what was said beside it
      // is not that watch, so it stays, and the sentence that does remove it is offered.
      if (!targets.length && removal.all !== true && removal.unnamed === true && (removal.aside || removal.kept) && state.watches.length === 1) {
        const only = state.watches[0];
        const [sentence = ''] = removing(only);
        const sure = sentence !== '';
        return {
          state,
          reply: reply(
            `我目前留意的是${label(only)}，不確定你說的是不是這一項，所以沒有取消。${
              sure ? `要取消的話，請說「${sentence}」。` : '要取消的話，請說「取消所有留意」。'
            }`,
            { suggestions: [sure ? sentence : '取消所有留意', '你在留意什麼'] },
          ),
        };
      }
      if (!targets.length)
        return {
          state,
          reply: reply(state.watches.length ? '我的留意清單裡沒有符合的項目。' : '我目前沒有被交代要特別留意的事。', {
            suggestions: state.watches.length ? ['你在留意什麼'] : [],
          }),
        };
      // "不用留意獎學金了，實習還是要": the one said to stay is told with the one that went.
      const stays = keeping.filter((watch) => !targets.includes(watch));
      const [sentence = ''] = held.slice(0, 1).flatMap(removing);
      const heldBack = held.length
        ? `${unsure}，所以名稱不完全一樣的${held.slice(0, 6).map(label).join('、')}先沒有取消${sentence ? `；要取消的話，請說「${sentence}」` : ''}。`
        : '';
      // "不用留意獎學金了，請幫我看一下": the other clause asks for something that is not understood on its own
      // either. It is said back, so that it is not taken for done.
      // "申請已經截止了" and "不知道為什麼" only say why: they are no request, and are not said back as one.
      const asksMore = (clause: string) => OPENS_A_REQUEST.test(clause) || (ASKS_WHAT.test(clause) && /[?？嗎呢]$/u.test(clause) && !ONLY_REMARKS.test(clause));
      const more = removal.all !== true && !stays.length && !held.length ? besides.filter(asksMore).join('，') : '';
      // "不用留意獎學金了，實習還是要，其他也不用": which "the rest" are is not said, so they stay and are named.
      const untold =
        removal.all !== true && removal.rest ? state.watches.filter((watch) => !targets.includes(watch) && !keeping.includes(watch) && !held.includes(watch)) : [];
      const left = untold.length
        ? `其他的我沒有一起取消：${untold.slice(0, 6).map(label).join('、')}${untold.length > 6 ? `等 ${untold.length} 項` : ''}，要取消哪一項請再說一次。`
        : '';
      const offers = [...held.slice(0, 3).flatMap(removing), ...untold.slice(0, 3).flatMap(removing)];
      // "不用留意獎學金了，取消留意打工", with nothing watched on 打工: it is told that there was no such watch.
      const missing = removal.all !== true ? agentWatchNamesUnmatched(state.watches, removal) : [];
      const absent = missing.length ? `${missing.slice(0, 6).map((name) => `「${agentPlainText(name, 30)}」`).join('、')}不在我的留意清單裡。` : '';
      return {
        state: unwatchInAgentMind(state, targets.map((watch) => watch.id), now),
        reply: reply(
          `好，不再留意：${targets.map(label).join('、')}。${stays.length ? `${stays.slice(0, 6).map(label).join('、')}我會繼續留意。` : ''}${heldBack}${left}${absent}${
            more ? `另外那句「${more}」我沒有一起處理，請再單獨說一次。` : ''
          }`,
          offers.length ? { suggestions: offers } : {},
        ),
      };
    }
    case 'remember': {
      const result = rememberInAgentMind(state, intent.candidate, 'told', now);
      if (!result.memory)
        return {
          state,
          reply: reply(state.memories.length >= 100 ? '我記的事情已經滿了，先讓我忘掉幾件再記新的。' : '這件事我已經記得了。', {
            suggestions: ['你記得我什麼'],
          }),
        };
      return {
        state: result.state,
        reply: reply(
          `記住了（${agentMemoryKindLabel(result.memory.kind)}）：${result.memory.text}${
            // A learned memory confirmed with the same words is not an update worth announcing.
            result.replaced && result.replaced.text !== result.memory.text
              ? `\n原本記的是「${result.replaced.text}」，已更新。`
              : ''
          }`,
          { saved: [result.memory], suggestions: ['你記得我什麼'], basis: '只存在這台裝置，你可以隨時叫我忘記' },
        ),
      };
    }
    case 'learned': {
      if (!state.settings.learn)
        return { state, reply: reply('我有聽到，但「從對話學習」目前是關閉的，所以沒有記下來。要我記住的話，可以說「記住：…」。') };
      const safe = intent.candidates.filter((candidate) => !candidate.sensitive);
      const sensitive = intent.candidates.filter((candidate) => candidate.sensitive);
      let next = state;
      const saved: AgentMindMemory[] = [];
      for (const candidate of safe) {
        const result = rememberInAgentMind(next, candidate, 'learned', now);
        next = result.state;
        if (result.memory) saved.push(result.memory);
      }
      const called = saved.find((memory) => memory.topic === 'name');
      const others = saved.filter((memory) => memory !== called);
      const lines = [
        called ? `好，以後我叫你${agentPreferredName([called])}。` : '',
        others.length ? `我記下了：${others.map((memory) => memory.text).join('；')}。之後回答會考慮這點。` : '',
        !saved.length && safe.length ? '這我已經記得了。' : '',
        sensitive.length
          ? `「${sensitive.map((candidate) => candidate.text).join('；')}」比較私人，我先不記。要我記住的話，請說「記住：${sensitive[0].text}」。`
          : '',
      ].filter(Boolean);
      return {
        state: next,
        reply: reply(lines.join('\n'), {
          saved,
          suggestions: [...sensitive.slice(0, 2).map((candidate) => `記住：${candidate.text}`), ...(saved.length ? ['你記得我什麼'] : [])],
          basis: saved.length ? '只存在這台裝置，說「忘記…」就會刪掉' : '',
        }),
      };
    }
    case 'forget_all':
      return {
        state: forgetInAgentMind(state, 'all', now),
        reply: reply(state.memories.length ? `好，我把記得的 ${state.memories.length} 件事都忘了。` : '我本來就沒有記住任何關於你的事。'),
      };
    case 'forget': {
      // By a word that several things hold ("忘記：喜歡"), none of them is named: they are told, and nothing
      // goes. Said of all of them ("把有關牛肉的都忘了"), all of them go.
      const found = agentMemoriesNamedOnly(state.memories, intent.query);
      const targets = intent.every === true ? [...found.named, ...found.unsure] : found.named;
      if (!targets.length && found.unsure.length) {
        // Each sentence offered is checked to do what it says when it is said back: forget exactly that
        // one, or all of these and nothing else.
        const forgets = (sentence: string) => {
          const parsed = parseAgentAsk(sentence, now, state);
          if (parsed?.type !== 'forget') return [];
          const again = agentMemoriesNamedOnly(state.memories, parsed.query);
          return parsed.every === true ? [...again.named, ...again.unsure] : again.named;
        };
        const offers = found.unsure
          .slice(0, 3)
          .map((memory) => ({ memory, sentence: `忘記：${memory.text}` }))
          .filter(({ memory, sentence }) => {
            const gone = forgets(sentence);
            return gone.length === 1 && gone[0].id === memory.id;
          })
          .map(({ sentence }) => sentence);
        const all = `把有關${intent.query}的都忘掉`;
        const everyone = forgets(all);
        const allWorks = everyone.length === found.unsure.length && found.unsure.every((memory) => everyone.some((other) => other.id === memory.id));
        return {
          state,
          reply: reply(
            `我記的事情裡有 ${found.unsure.length} 件和「${agentPlainText(intent.query, 30)}」相近（${found.unsure
              .slice(0, 5)
              .map((memory) => `「${agentPlainText(memory.text, 30)}」`)
              .join('、')}${found.unsure.length > 5 ? '…' : ''}），不確定你指的是哪一件，所以沒有刪除。請把要忘掉的那一件完整說出來${
              allWorks ? `；都要忘掉的話，請說「${all}」` : ''
            }。`,
            { suggestions: [...offers, '你記得我什麼'] },
          ),
        };
      }
      if (!targets.length)
        return { state, reply: reply(`我沒有記住和「${agentPlainText(intent.query, 30)}」有關的事。`, { suggestions: state.memories.length ? ['你記得我什麼'] : [] }) };
      return {
        state: forgetInAgentMind(state, targets.map((memory) => memory.id), now),
        reply: reply(`好，我忘掉了：${targets.map((memory) => memory.text).join('；')}。`),
      };
    }
    case 'remind_add': {
      // "明天九點再提醒我一次" names no task: it is the one reminded of last.
      const again = intent.request.again === true && intent.request.text === AGENT_REMINDER_PLACEHOLDER ? lastReminded(state, now) : null;
      // Its words are as they read now, so a day they name is read from now, whatever time is said with them.
      const stated: AgentReminderRequest = again ? { ...intent.request, text: again, said: now } : intent.request;
      // "英文下課後提醒我交作業" / "明天下課後提醒我…": the class named, or the class of the day said, is the one
      // meant, and neither its name nor the day is part of the task.
      const meant = world ? classAskedBy(world, stated, now) : null;
      // "最後一堂下課後…", with no timetable to read: the words that say which class are still no part of the task.
      const unplaced = !world && stated.byClass && stated.at === null && stated.anchor === stated.byClass.anchor ? classPlace(stated.byClass.name, stated.byClass.anchor) : null;
      const placeless =
        unplaced && stated.byClass
          ? { ...stated, text: agentPlainText(`${unplaced.fore.replace(/[\s,，、。.；;：:]+$/u, '')} ${stated.byClass.task}`.trim(), 80) || AGENT_REMINDER_PLACEHOLDER }
          : stated;
      const request: AgentReminderRequest = meant ? meant.request : placeless;
      // The reminder a question is asked about is kept, so that an answer of only a time completes it. Asked
      // again, its words are still the ones said the first time.
      const asking = () =>
        askInAgentMind(
          state,
          {
            text: request.text,
            repeat: request.repeat,
            ...(request.moves ? { moves: request.moves } : {}),
            ...(request.said !== undefined ? { said: request.said } : {}),
            ...(request.ahead ? { ahead: request.ahead } : {}),
            // "物理下課後…", of two courses: the class time is kept, so that the course said next completes it.
            // "明天英文跟物理下課後…": so is the day, so that the course is the one of that day.
            ...(meant?.among && request.anchor
              ? {
                  byClass: {
                    anchor: request.anchor,
                    ...(request.shift !== undefined ? { shift: request.shift } : {}),
                    ...(meant.among.day !== undefined ? { day: meant.among.day } : {}),
                  },
                }
              : {}),
          },
          now,
        );
      // A request with no body ("記得叫我") carries the placeholder text, which is not worth quoting back.
      const bodyless = request.text === AGENT_REMINDER_PLACEHOLDER;
      const label = bodyless ? '' : `「${agentPlainText(request.text, 40)}」`;
      // "每個月15號提醒我繳房租": a repeat that cannot be kept is said, never quietly dropped.
      const unkept = request.unkept ? `我只能每天、平日或每週重複提醒，「${agentPlainText(request.unkept, 12)}」做不到` : '';
      let at = request.at;
      let anchored = '';
      let unanchored = '';
      if (at === null && request.anchor && !world) {
        unanchored = state.settings.enabled
          ? `${worldMissing(state).split('，所以')[0]}，所以沒辦法對照你的課。`
          : '持續留意目前是關閉的，所以我讀不到今天的課，沒辦法對照上下課時間。';
      } else if (at === null && request.anchor && world && !readAgentNow(world, now).scheduleKnown) {
        unanchored = scheduleMissing(world).split('。')[0] + '。';
      }
      // A class named, or the class of a day said, may meet on another day: the day is then said with the hour.
      const clock = (time: number) => (agentDayStart(time) === agentDayStart(now) ? agentClock(time) : agentWhen(time, now));
      // "最後一堂" is the last one read: said so where the timetable was only read in part.
      const partly = world && !readAgentNow(world, now).scheduleComplete ? '讀到的' : '';
      const placed = (signal: AgentSignal, place: string) =>
        `${agentWhen(signal.startsAt!, now).replace(/\s*\d{1,2}:\d{2}$/u, '')}${partly}${place}是${name(signal)}`;
      const stretch = (minutes: number) =>
        minutes % 60 === 0 ? `${minutes / 60} 小時` : minutes > 60 ? `${Math.floor(minutes / 60)} 小時 ${minutes % 60} 分鐘` : `${minutes} 分鐘`;
      let late = '';
      // "每天微積分下課後…", of a course that meets on Monday and Wednesday: one reminder comes at one hour a week.
      if (meant?.spread && meant.course && request.anchor) {
        const course = meant.course;
        const days = meant.spread.map((weekday) => `週${'日一二三四五六'[weekday]}`);
        const offers = days.slice(0, 3).flatMap((weekday) => {
          const sentence = `每${weekday}${agentPlainText(course.title, 30)}${classTimeSaid(request.anchor!, request.shift)}提醒我${bodyless ? '' : request.text}`;
          const back = parseAgentReminderRequest(sentence, now);
          const read = back ? classAskedBy(world!, back, now) : null;
          // Offered only where it reads as that course on that weekday, this task and this stretch.
          return read?.target?.title === course.title && read.request.repeat === 'weekly' && read.request.text === request.text && read.request.shift === request.shift
            ? [sentence]
            : [];
        });
        // "微積分下課後", said to move a reminder that is already set: that reminder stays the one in question, so
        // that the sentence offered moves it and does not add another beside it.
        const moving = request.moves ? liveReminders(state, now).find((item) => item.id === request.moves && item.doneAt === null) : undefined;
        return {
          state: moving ? asking() : state,
          reply: reply(
            `我讀到的課表裡，${name(course)}一週有 ${days.length} 天有課（${days.join('、')}），重複提醒一次只能排一個時間。請一天說一次${
              offers[0] ? `，例如「${offers[0]}」` : ''
            }。${moving ? `\n${label || '這個提醒'}目前還是${agentWhen(moving.at, now)}${moving.repeat ? `（${agentReminderRepeatLabel(moving.repeat)}）` : ''}。` : ''}`,
            { suggestions: offers },
          ),
        };
      }
      if (at === null && request.anchor && world) {
        const target = meant ? meant.target : nearestClass(world, request.anchor, now, Math.max(0, request.shift ?? 0) * MINUTE);
        if (target) {
          const ends = request.anchor === 'after_class';
          const point = ends ? target.endsAt! : target.startsAt!;
          // "上課前半小時" / "下課十分鐘後": the stretch said, from the class time. With none said, the end of class
          // itself, or ten minutes before it begins.
          const shift = request.shift;
          const meantAt = shift === undefined ? (ends ? point : point - 10 * MINUTE) : point + shift * MINUTE;
          // "上課前", said within ten minutes of the class: at once, and not after it has begun. A repeat keeps
          // the time meant instead.
          const soon = shift === undefined && !ends && !request.repeat && meantAt <= now;
          const due = soon ? Math.min(point, now + MINUTE) : meantAt;
          const which = meant?.place ? placed(target, meant.place) : name(target);
          const basis = `依你的課表，${which}${meant?.place ? `，${agentClock(point)}` : clock(point)} ${ends ? '下課' : '上課'}`;
          // "下課後提醒我三點去開會", said at two with the class ending at five: a reminder never comes after the
          // thing it is about, so the time is asked for.
          // "四點前交作業" names its hour as much as "四點交作業" does: the 前 after it is read off.
          const itsWords = request.text.replace(/(點(?:半|(?:\d{1,2}|[零一二兩两三四五六七八九十]{1,3})分?)?|[:：]\d{2})\s*(?:之|以)?前/u, '$1');
          const first = request.repeat ? null : parseAgentWhen(itsWords, now, { strict: true });
          // "跟老師說下課半小時後我會到": a stretch is counted from when it is read, and is no hour of the thing's.
          const counted = !!first && parseAgentWhen(itsWords, now + MINUTE, { strict: true })?.at === first.at + MINUTE;
          // "物理下課後提醒我晚上十點前交報告", with 物理 tomorrow: an hour said with no day is that day's.
          const thatDay = !!first && !counted && first.dayless === true && agentDayStart(due) > agentDayStart(now);
          const thing = !first || counted ? null : thatDay ? parseAgentWhen(itsWords, agentDayStart(due) - 1, { strict: true }) : first;
          const sooner = thing && !thing.past && thing.hourless !== true && thing.at > now && thing.at < due ? thing.at : null;
          if (sooner !== null) {
            // With a stretch after the class, the hour that is past the thing's own may be the reminder's and not
            // the class time: "下課後十分鐘提醒我五點去開會", with the class ending at five.
            const then = shift === undefined || sooner < point ? '那時' : `${ends ? '下課' : '上課'}後 ${stretch(shift)}是 ${clock(due)}，`;
            late = `${basis}，${then}已經過了${thatDay ? `那天的 ${agentClock(sooner)}` : `你說的 ${clock(sooner)}`}，`;
          } else if (due > now || request.repeat) {
            // "每天上課前半小時", said twenty minutes before the class: a repeat begins at its next time, and
            // "平日下課後", said on a Saturday, on a weekday.
            at = request.repeat ? nextAgentReminderAt({ at: due, repeat: request.repeat }, now) : due;
            anchored =
              shift === undefined
                ? `${basis}${ends ? '' : soon ? '，已經不到 10 分鐘，我馬上提醒你' : '，我提前 10 分鐘提醒'}。`
                : shift < 0
                  ? `${basis}，我提前 ${stretch(-shift)}提醒。`
                  : `${basis}，我在${ends ? '下課' : '上課'}後 ${stretch(shift)}提醒。`;
          } else {
            // "上課前半小時", said twenty minutes before the class: that time has gone by, and another is asked for.
            late = `${basis}，提前 ${stretch(Math.abs(shift ?? 0))}（${agentClock(due)}）已經過了，`;
          }
        }
      }
      if (at === null) {
        // "物理下課後…", of 普通物理 and 物理實驗: the courses the words could mean, and a sentence for each that names it.
        const unsure = meant?.among ?? null;
        // Two courses said ("微積分跟英文下課後") are named as they are; words that several courses hold are quoted.
        const both = unsure?.joined === true;
        const held = unsure
          ? both
            ? `${unsure.courses.slice(0, 4).map(name).join('和')}${unsure.idle ? '' : '是不同的課'}`
            : `名稱有「${agentPlainText(request.byClass?.name ?? '', 20)}」的課${unsure.idle ? '' : '不只一門'}（${unsure.courses.slice(0, 4).map(name).join('、')}${
                unsure.courses.length > 4 ? '…' : ''
              }）`
          : '';
        const shifted = request.shift;
        const moment = classTimeSaid(request.anchor === 'after_class' ? 'after_class' : 'before_class', shifted);
        const every = request.repeat === 'daily' ? '每天' : request.repeat === 'weekdays' ? '平日' : request.repeat === 'weekly' ? '每週' : '';
        // "明天英文跟物理下課後…" / "每週三微積分跟英文下課後…": the day that was said is said in each sentence.
        const onDay = unsure?.day;
        const dated = onDay === undefined ? null : new Date(onDay + 8 * HOUR);
        const days =
          onDay === undefined || !dated
            ? [every]
            : request.repeat === 'weekly'
              ? [`每週${'日一二三四五六'[dated.getUTCDay()]}`]
              : request.repeat
                ? []
                : [['今天', '明天', '後天'][Math.round((onDay - agentDayStart(now)) / DAY)] ?? '', `${dated.getUTCMonth() + 1}/${dated.getUTCDate()}`].filter(Boolean);
        const naming = (unsure && world ? unsure.courses.slice(0, 3) : []).flatMap((course) => {
          const sentences = days.map((day) => `${day}${agentPlainText(course.title, 30)}${moment}提醒我${bodyless ? '' : request.text}`);
          // Offered only where it reads as that course, this task and this stretch, repeating where this one
          // does, and on the day said where there is one.
          return sentences
            .filter((sentence) => {
              const back = parseAgentReminderRequest(sentence, now);
              const read = back && world ? classAskedBy(world, back, now) : null;
              return (
                read?.course?.title === course.title &&
                !!read.target &&
                !read.spread &&
                !read.absent &&
                (onDay === undefined || agentDayStart(read.target.startsAt!) === onDay) &&
                read.request.text === request.text &&
                read.request.shift === shifted &&
                Boolean(read.request.repeat) === Boolean(request.repeat) &&
                (onDay === undefined || (read.request.repeat ?? null) === (request.repeat ?? null))
              );
            })
            .slice(0, 1);
        });
        const gone = meant?.over ?? null;
        const why = request.past
          ? `你說的時間已經過了，${label}要改成什麼時候提醒？`
          : unanchored
            ? `${unanchored}${label}要幾點提醒？`
            : late
              ? `${late}${label}要幾點提醒？`
            : gone
              ? `依你的課表，${placed(gone.signal, gone.place)}，${
                  request.anchor === 'after_class' ? `${agentClock(gone.signal.endsAt!)} 已經下課了` : `${agentClock(gone.signal.startsAt!)} 已經上課了`
                }，${label}要幾點提醒？`
            : unsure
              ? unsure.idle
                ? `我讀到的課表裡，${held}今天接下來都沒有課可以對照，${label}要幾點提醒？`
                : `我讀到的課表裡，${held}，不確定你指的是哪一門。請${both ? '只說其中一門' : '把課名說完整'}，或直接說${label || '這個提醒'}要幾點提醒。`
            : meant?.course
              ? `我讀到的課表裡，${name(meant.course)}${request.byClass?.day !== undefined ? '今天' : ''}接下來沒有課可以對照，${label}要幾點提醒？`
            : request.anchor
            ? `我在今天的課表裡找不到可以對照的課，${label}要幾點提醒？`
            : request.loose
              ? `課表對照不出「${agentPlainText(request.loose, 12)}」是幾點，${label || '這個提醒'}要幾點提醒？也可以說「${agentPlainText(request.loose, 12)}五分鐘」這樣的說法。`
            : unkept
              ? `${unkept}，要一次一次設。${label}這一次要什麼時候提醒？`
              : request.ahead && label
                ? `好，${label}是幾點？我會${request.ahead}提醒你。`
                : `好，${label}要什麼時候提醒你？`;
        // "週五開會，提前十分鐘": what is offered is the thing's hour, which is what was asked.
        const times = request.ahead && !request.past ? ['早上九點', '下午兩點'] : reminderTimes(request, now, true);
        // "每個月下課後…", where no class is ahead: that it cannot repeat so is still said with the question.
        const told = unkept && !why.startsWith(unkept) ? `${unkept}，要一次一次設。${why}` : why;
        return { state: asking(), reply: reply(told, { suggestions: naming.length ? [...naming, times[0]] : times }) };
      }
      // A time that is not ahead of now is refused before the list is even looked at.
      if (!Number.isFinite(at) || at <= now)
        return {
          state: asking(),
          reply: reply(`${unkept ? `${unkept}，要一次一次設。` : ''}${Number.isFinite(at) ? `${agentWhen(at, now)} ` : '這個時間'}已經過了，${label}要改成什麼時候提醒？`, {
            suggestions: reminderTimes(request, now, false),
          }),
        };
      // "十點", said after a reminder was set at a time the assistant picked: that reminder is moved, not joined by another.
      const moved = request.moves ? (liveReminders(state, now).find((item) => item.id === request.moves && item.doneAt === null) ?? null) : null;
      // The time it already has ("九點就好", of one set for nine): nothing is changed, and the reply does not say it was.
      if (moved && moved.at === at && (moved.repeat ?? null) === (request.repeat ?? null))
        return {
          state,
          reply: reply(
            `${
              request.byClass && !anchored
                ? meant?.absent ||
                  (world
                    ? '我讀到的課表裡對照不到你說的課。'
                    : state.settings.enabled
                      ? `${worldMissing(state).split('，所以')[0]}，沒辦法對照你說的課。`
                      : '持續留意目前是關閉的，我讀不到課表，沒辦法對照你說的課。')
                : ''
            }${label || '這個提醒'}已經設在${agentWhen(moved.at, now)}${
              moved.repeat ? `（${agentReminderRepeatLabel(moved.repeat)}重複）` : ''
            }，沒有更動。`,
            { suggestions: ['我有哪些提醒'], basis: '提醒存在這台裝置' },
          ),
        };
      // "準備明天的考試", set for another day than it was said on, says which day that was: 明天 would mean a
      // different one by then. Said in one breath with its time ("明天早上提醒我今天要交作業"), 今天 by itself
      // speaks from the day the reminder comes; in a task that was said before its time, from the day it was said.
      const named = request.repeat ? request.text : agentPlainText(agentReminderTextOn(request.text, request.said ?? now, at, request.said ?? at), 80);
      const result = remindInAgentMind(moved ? cancelAgentReminders(state, [moved.id], now) : state, { text: named, at, repeat: request.repeat }, now);
      if (!result.reminder) {
        // Counted the way the list counts them, so the number matches what the user can cancel.
        const live = liveReminders(state, now);
        const count = live.filter((item) => item.doneAt === null).length;
        // The example is one that works as said: it cancels the soonest reminder it can name by itself.
        const example = upcomingAgentReminders(live, now).flatMap((item) => cancelSentence(live, item, now) ?? [])[0];
        return {
          state,
          reply: reply(
            `你已經有 ${count} 個提醒，到上限了（最多 ${AGENT_REMINDER_MAX} 個）。說「取消提醒＋內容」刪掉一個${
              example ? `（例如「${agentPlainText(example, 30)}」）` : ''
            }，我再幫你加。`,
            { suggestions: ['我有哪些提醒', ...(example ? [example] : [])] },
          ),
        };
      }
      // A time the assistant picked can be changed by saying one: the reminder stays in mind for that.
      const picked = !anchored && !request.exact && !request.anchor;
      const lines = [
        // The task as it is kept: "準備12/8的考試", where the day it was said with would read wrong by then.
        `好，${moved ? '改成' : ''}${agentWhen(result.reminder.at, now)} 提醒你${bodyless ? '' : `「${agentPlainText(result.reminder.text, 40)}」`}${
          result.reminder.repeat ? `，之後${agentReminderRepeatLabel(result.reminder.repeat)}同一時間都會提醒` : ''
        }。`,
        anchored,
        // "每天英文下課後…", of a course that meets on Mondays: said so, since every day was asked for.
        meant?.weekday !== undefined && meant.course && anchored
          ? `我讀到的課表裡，${name(meant.course)}只有週${'日一二三四五六'[meant.weekday]}有課，所以是每週${'日一二三四五六'[meant.weekday]}提醒。`
          : '',
        meant?.absent ?? '',
        picked && request.byClass?.day !== undefined && world && meant?.absent
          ? // "後天下課後提醒我…", of a day with no class to match: that was said just above.
            '所以我先抓這個時間；要改的話再說一次時間就好。'
          : picked && request.byClass?.day !== undefined && world && !meant && readAgentNow(world, now).scheduleKnown
            ? // "明天體育下課後…", of a course the timetable read does not show.
              '我讀到的課表裡對照不到你說的課，所以我先抓這個時間；要改的話再說一次時間就好。'
          : picked
          ? // "明天下課後提醒我…", with no timetable to read: the hour was said, by a class, and why it was not used is told.
            `${
              request.byClass?.day !== undefined && !world
                ? state.settings.enabled
                  ? `${worldMissing(state).split('，所以')[0]}，沒辦法對照上下課時間`
                  : '持續留意關閉時我讀不到課表，沒辦法對照上下課時間'
                : request.byClass?.day !== undefined && world && !readAgentNow(world, now).scheduleKnown
                  ? `${scheduleMissing(world).split('。')[0]}，沒辦法對照上下課時間`
                  : '你沒說幾點'
            }，我先抓這個時間；要改的話再說一次時間就好。`
          : '',
        unkept ? `${unkept}，所以這個只會提醒這一次。` : '',
        state.settings.enabled ? '' : '持續留意目前是關閉的，提醒不會跳出來；打開後我才能準時提醒。',
      ].filter(Boolean);
      // The sentence offered for taking it back cancels this reminder and no other: two reminders that
      // say the same ("時間到了" twice) are told apart by which was set last.
      const undoing = cancelSentence(liveReminders(result.state, now), result.reminder, now, ['取消剛剛設的提醒']);
      return {
        state: picked
          ? askInAgentMind(result.state, { text: result.reminder.text, repeat: result.reminder.repeat, moves: result.reminder.id }, now)
          : result.state,
        reply: reply(lines.join('\n'), {
          suggestions: ['我有哪些提醒', ...(undoing ? [undoing] : [])],
          basis: '提醒存在這台裝置',
        }),
      };
    }
    case 'remind_remove': {
      const live = liveReminders(state, now);
      // "取消下課後那個提醒": 那個 points at the reminder and is no part of what names it, so the words are
      // matched as "取消下課後的提醒" is. "下課後設的" speaks of how it was set, which no reminder keeps.
      const classTime =
        intent.removal.all !== true && intent.removal.unnamed !== true && !intent.removal.scope ? agentClassTimeNamed(intent.removal.topic) : null;
      const stated = intent.removal.all !== true && classTime && classTime.closes && !classTime.closes.includes('設') ? { ...intent.removal, topic: classTime.time } : intent.removal;
      // "取消英文那個提醒": so it is after any other words, where they name no reminder as they stand.
      const pointed =
        !classTime && stated.all !== true && stated.unnamed !== true && !stated.scope && !agentRemindersMatching(live, stated, now).length
          ? /^(.{2,}?)\s*的?[那這]一?[個則條項]$/u.exec(stated.topic)
          : null;
      const removal = pointed && stated.all !== true ? { ...stated, topic: pointed[1] } : stated;
      const scope = removal.all === true ? undefined : removal.scope;
      // "取消提醒" names none: it is carried out when there is only one, and asked back otherwise.
      const unnamed = removal.all !== true && removal.unnamed === true;
      const targets = agentRemindersMatching(live, removal, now);
      const open = live.filter((item) => item.doneAt === null);
      // Two set at the same moment: "剛剛設的" cannot say which, so neither is touched.
      const newestAt = open.reduce((latest, item) => Math.max(latest, item.createdAt), -Infinity);
      const newestTied = open.filter((item) => item.createdAt === newestAt).length > 1;
      const timed = (item: AgentReminder) =>
        `「${agentPlainText(agentReminderTextAt(item, now), 30)}」（${item.repeat ? `${agentReminderRepeatLabel(item.repeat)}，下次` : ''}${agentWhen(item.at, now)}）`;
      // Named by a day ("明天的提醒"), a repeating reminder is left alone: one of its times cannot be cancelled by itself.
      const kept = scope ? agentRemindersInScope(live, scope, now).repeating : [];
      const said = agentPlainText(removal.all === true ? '全部' : pointed ? removal.topic : (classTime?.time ?? removal.topic), 30);
      const still = kept.length
        ? `重複的提醒沒有動：${kept
            .slice(0, 3)
            .map((item) => `「${agentPlainText(item.text, 30)}」（${agentReminderRepeatLabel(item.repeat!)}）`)
            .join('、')}${kept.length > 3 ? `等 ${kept.length} 個` : ''}。要整個取消，請說「取消提醒＋內容」。`
        : '';
      // Each offered sentence is checked to cancel exactly that reminder when it is said back.
      const cancelling = (items: readonly AgentReminder[]) => items.slice(0, 2).flatMap((item) => cancelSentence(live, item, now) ?? []);
      if (!targets.length && unnamed && open.length > 1)
        return {
          state,
          reply: reply(
            `你要取消哪一個提醒？目前有：${open.slice(0, 6).map(timed).join('、')}${open.length > 6 ? `等 ${open.length} 個` : ''}。全部都不要的話，請說「取消所有提醒」。`,
            { suggestions: [...cancelling(open), '取消所有提醒'] },
          ),
        };
      // "取消下課後的提醒": a reminder set by a class time keeps the time that came of it, not those words, so
      // which one was set that way cannot be told. They are listed, and none is said not to exist.
      const ofCourse = (() => {
        const found = world && !scope && !unnamed && removal.all !== true ? classesNamed(timetableClasses(world), removal.topic) : null;
        return !!found && (found.among.length > 0 || (found.named.length > 0 && !found.fore.trim()));
      })();
      if (!targets.length && removal.all !== true && !unnamed && !scope && open.length && (agentClassTimeSaid(removal.topic) || ofCourse))
        return {
          state,
          reply: reply(
            `提醒存的是時間和內容，我分不出哪一個是照「${said}」${ofCourse && !agentClassTimeSaid(removal.topic) ? '的上下課時間' : ''}設的。目前有：${open.slice(0, 6).map(timed).join('、')}${
              open.length > 6 ? `等 ${open.length} 個` : ''
            }。要取消的話，請說「取消提醒＋內容」。`,
            { suggestions: [...cancelling(open), '我有哪些提醒'] },
          ),
        };
      // Whether the words name a course cannot be told without the timetable.
      const unread = !world || !readAgentNow(world, now).scheduleKnown;
      // "取消12/8(三)的提醒", of a 12/8 that is a Tuesday: which day is meant is not guessed, and none is said to be empty.
      if (!targets.length && scope && open.length && agentReminderScopeMismatch(scope, now))
        return {
          state,
          reply: reply(
            `「${said}」的日期和星期對不上，我不確定你說的是哪一天。目前有：${open.slice(0, 6).map(timed).join('、')}${
              open.length > 6 ? `等 ${open.length} 個` : ''
            }。要取消的話，請說「取消提醒＋內容」。`,
            { suggestions: [...cancelling(open), '我有哪些提醒'] },
          ),
        };
      if (!targets.length)
        return {
          state,
          reply: reply(
            !open.length
              ? '你目前沒有設定任何提醒。'
              : kept.length
                ? `「${said}」沒有單次的提醒。${still}`
                : scope?.latest === 'this' || (scope?.latest && newestTied)
                  ? '我不確定你指的是哪一個提醒。請說「取消提醒＋內容」，或先看「我有哪些提醒」。'
                  : scope?.latest
                    ? '我沒有找到剛設定的提醒。'
                    : scope
                      ? `我沒有找到時間是「${said}」的提醒。`
                      : unread && !unnamed
                        ? // "取消英文的提醒", with no timetable to tell whether 英文 is a course: one set by its class
                          // time may be meant, so none is said not to exist.
                          `我沒有找到內容有「${said}」的提醒。目前有：${open.slice(0, 6).map(timed).join('、')}${
                            open.length > 6 ? `等 ${open.length} 個` : ''
                          }。要取消的話，請說「取消提醒＋內容」。`
                        : `我沒有設定和「${said}」有關的提醒。`,
            { suggestions: open.length ? (unread && !unnamed && !scope && !kept.length ? [...cancelling(open), '我有哪些提醒'] : ['我有哪些提醒', ...cancelling(kept)]) : [] },
          ),
        };
      return {
        state: cancelAgentReminders({ ...state, reminders: live }, targets.map((item) => item.id), now),
        reply: reply(
          [
            // Named by when they are due, or not named at all, each is said with its time, so that what went can be checked;
            // so are ones that say the same, which the words alone would not tell apart.
            `好，取消了：${targets
              .map((item) =>
                scope || unnamed || targets.some((other) => other !== item && agentReminderTextAt(other, now) === agentReminderTextAt(item, now))
                  ? timed(item)
                  : `「${agentReminderTextAt(item, now)}」`,
              )
              .join('、')}。`,
            still,
          ]
            .filter(Boolean)
            .join('\n'),
          { suggestions: cancelling(kept) },
        ),
      };
    }
    case 'reminders': {
      const live = liveReminders(state, now);
      const due = dueAgentReminders(live, now);
      const upcoming = upcomingAgentReminders(live, now);
      if (!due.length && !upcoming.length)
        return {
          state,
          reply: reply('你目前沒有設定提醒。可以直接說「明天早上九點提醒我交作業」或「下課提醒我買午餐」。'),
        };
      const line = (item: AgentReminder) =>
        // One still waiting from yesterday is told as it reads today: "準備12/8的考試", not "準備明天的考試".
        `${agentWhen(item.at, now)} ${agentReminderTextAt(item, now)}${item.repeat ? `（${agentReminderRepeatLabel(item.repeat)}）` : ''}`;
      const lines = [
        due.length ? `時間到了還沒處理：\n${bullet(due.map(line))}` : '',
        upcoming.length ? `接下來會提醒你 ${upcoming.length} 件事：\n${bullet(upcoming.slice(0, 8).map(line))}${upcoming.length > 8 ? `\n…還有 ${upcoming.length - 8} 件` : ''}` : '',
        state.settings.enabled ? '' : '持續留意目前是關閉的，所以時間到了也不會跳出來。',
      ].filter(Boolean);
      const undo = upcoming[0] ? cancelSentence(live, upcoming[0], now) : null;
      return {
        state,
        reply: reply(lines.join('\n'), {
          suggestions: undo ? [undo] : [],
          basis: '提醒存在這台裝置',
        }),
      };
    }
    case 'know': {
      const groups = (['note', 'preference', 'goal'] as const).flatMap((kind) => {
        const items = liveMemories(state).filter((memory) => memory.kind === kind);
        return items.length ? [`${agentMemoryKindLabel(kind)}：${items.map((memory) => memory.text).join('；')}`] : [];
      });
      const habits = state.settings.activity ? summarizeAgentActivity(state.activity, now).frequent.filter((row) => row.days >= 3).slice(0, 3) : [];
      const lines = [
        groups.length ? `我記得關於你的事：\n${bullet(groups)}` : '我還沒有記住關於你的事。',
        habits.length ? `我觀察到你最近常用：${habits.map((row) => `${agentActivityAreaLabel(row.area)}（${row.days} 天）`).join('、')}。` : '',
        groups.length ? '' : '直接告訴我就可以，例如「我不吃牛」「我的目標是多益 800」；之後我也會從你說的話裡學起來。',
      ].filter(Boolean);
      return {
        state,
        reply: reply(lines.join('\n'), {
          suggestions: ['你在留意什麼', groups.length ? '忘記全部的事' : ''].filter(Boolean),
          basis: '記憶只存在這台裝置',
        }),
      };
    }
    default:
      break;
  }

  if (!world)
    return {
      state,
      reply: reply(worldMissing(state), {
        links: state.settings.enabled ? [{ label: '回今日頁面', href: '/' }] : [{ label: '開啟持續留意', href: '/settings?section=assistant' }],
      }),
    };

  const reading = readAgentNow(world, now);
  const dayStart = agentDayStart(now);
  switch (intent.type) {
    case 'brief':
    case 'today': {
      const brief = composeAgentBrief(state, now);
      const events = eventsOn(world, dayStart).filter((signal) => signal.endsAt! > now);
      const classes = classesOn(world, dayStart);
      const last = classes[classes.length - 1];
      const lines = [
        `${brief.greeting}。${brief.headline}`,
        ...brief.lines,
        // "今天幾點下課" is answered by the end of the last class, which the brief does not state.
        intent.type === 'today' && reading.scheduleKnown && last
          ? last.endsAt! > now
            ? `${reading.scheduleComplete ? '' : '讀到的'}最後一堂是${name(last)}，${agentClock(last.endsAt!)} 下課。`
            : `${reading.scheduleComplete ? '今天的課' : '讀到的課今天'} ${agentClock(last.endsAt!)} 就上完了。`
          : '',
        events.length ? `行事曆：${events.slice(0, 3).map((signal) => (signal.allDay ? `${agentPlainText(signal.title, 20)}（全天）` : slot(signal))).join('、')}。` : '',
        reading.courseworkKnown ? '' : courseworkMissing(world),
        brief.away ?? '',
      ].filter(Boolean);
      return {
        state: markAgentMindSeen(state, now),
        reply: reply(lines.join('\n'), {
          suggestions: brief.suggestions,
          basis: basis(world, ['class', 'calendar', 'coursework'], now),
          links: reading.scheduleKnown ? [] : [{ label: '加入課表', href: '/timetable' }],
        }),
      };
    }
    case 'next_class': {
      if (!reading.scheduleKnown) return { state, reply: reply(scheduleMissing(world), { links: [{ label: '加入課表', href: '/timetable' }] }) };
      const classes = reading.today.filter((signal) => signal.domain === 'class');
      const current = classes.find((signal) => signal.startsAt! <= now);
      const next = classes.find((signal) => signal.startsAt! > now);
      const later = world.signals
        .filter((signal) => signal.domain === 'class' && signal.state !== 'cancelled' && signal.startsAt !== null && signal.startsAt >= dayStart + DAY)
        .sort((a, b) => a.startsAt! - b.startsAt!)[0];
      // Only a fully read timetable may say there is no class.
      const read = reading.scheduleComplete ? '' : '讀到的課表裡，';
      const lines = [
        current ? `現在是${name(current)}（${agentClock(current.startsAt!)}–${agentClock(current.endsAt!)}${current.place ? `，${current.place}` : ''}）。` : '',
        next
          ? `下一堂是 ${agentClock(next.startsAt!)} 的${name(next)}${where(next)}，還有 ${agentSpan(next.startsAt! - now)}。`
          : later
            ? `${read}今天沒有接下來的課了。下一堂是${agentWhen(later.startsAt!, now)}的${name(later)}${where(later)}。`
            : `${read}今天沒有接下來的課，未來七天的課表裡也沒有排課。`,
        next?.context ? `授課：${next.context}。` : '',
      ].filter(Boolean);
      return {
        state,
        reply: reply(lines.join('\n'), {
          links: [{ label: '看課表', href: '/timetable' }],
          suggestions: ['我什麼時候有空', '最近要交什麼'],
          basis: basis(world, ['class'], now),
        }),
      };
    }
    case 'tomorrow': {
      const start = dayStart + DAY;
      const classes = classesOn(world, start);
      const events = eventsOn(world, start);
      const due = reading.openWork.filter((signal) => signal.dueAt !== null && signal.dueAt >= start && signal.dueAt < start + DAY);
      const lines = [
        !reading.scheduleKnown
          ? scheduleMissing(world)
          : classes.length
            ? `明天 ${classes.length} 堂課，第一堂 ${agentClock(classes[0].startsAt!)}：\n${bullet(classes.map(slot))}`
            : reading.scheduleComplete
              ? '明天沒有排課。'
              : '讀到的課表裡，明天沒有排課。',
        events.length ? `行事曆：${events.slice(0, 3).map((signal) => (signal.allDay ? `${agentPlainText(signal.title, 20)}（全天）` : slot(signal))).join('、')}。` : '',
        due.length
          ? `明天截止 ${due.length} 項：\n${bullet(due.slice(0, 5).map((signal) => dueLine(signal, now)))}`
          : reading.courseworkKnown
            ? // A read that stops before tomorrow has seen none of it, and one that stops during it only a part.
              reading.courseworkUntil !== null && reading.courseworkUntil < start
              ? '明天截止的作業還沒讀到。'
              : workReach(reading, now, start + DAY)
                ? `${reading.courseworkComplete ? '讀到的範圍裡，' : '讀到的部分裡，'}明天沒有要交的項目；更晚截止的還沒讀到。`
                : `${reading.courseworkComplete ? '' : '讀到的部分裡，'}明天沒有要交的項目。`
            : courseworkMissing(world),
      ].filter(Boolean);
      return {
        state,
        reply: reply(lines.join('\n'), {
          links: reading.scheduleKnown ? [{ label: '看課表', href: '/timetable' }] : [{ label: '加入課表', href: '/timetable' }],
          suggestions: ['最近要交什麼', '這週有什麼'],
          basis: basis(world, ['class', 'calendar', 'coursework'], now),
        }),
      };
    }
    case 'week': {
      const horizon = dayStart + 7 * DAY;
      const classes = world.signals.filter(
        (signal) => signal.domain === 'class' && signal.state !== 'cancelled' && signal.startsAt !== null && signal.startsAt >= now && signal.startsAt < horizon,
      );
      const events = world.signals
        .filter(
          (signal) =>
            (signal.domain === 'calendar' || signal.domain === 'event') &&
            signal.state !== 'cancelled' &&
            signal.startsAt !== null &&
            signal.startsAt >= now &&
            signal.startsAt < horizon,
        )
        .sort((a, b) => a.startsAt! - b.startsAt!);
      const due = reading.openWork.filter((signal) => signal.dueAt !== null && signal.dueAt > now && signal.dueAt < horizon);
      // The coursework read may stop short of the seven days asked about.
      const reach = workReach(reading, now, horizon);
      const lines = [
        reading.scheduleKnown
          ? `${reading.scheduleComplete ? '' : '讀到的課表裡，'}接下來七天還有 ${classes.length} 堂課。`
          : scheduleMissing(world),
        due.length
          ? `要交 ${due.length} 項：\n${bullet(due.slice(0, 6).map((signal) => dueLine(signal, now)))}${reach ? `\n${reach.note}` : ''}`
          : reading.courseworkKnown
            ? `${reading.courseworkComplete ? '' : '讀到的部分裡，'}${
                reach ? `${reach.upTo}沒有要交的作業或測驗；更晚截止的還沒讀到。` : '七天內沒有要交的作業或測驗。'
              }`
            : courseworkMissing(world),
        reading.overdue.length ? `另外有 ${reading.overdue.length} 項已過截止還在待繳。` : '',
        events.length ? `行程 ${events.length} 個：\n${bullet(events.slice(0, 5).map((signal) => `${agentWhen(signal.startsAt!, now)} ${agentPlainText(signal.title, 30)}`))}` : '',
      ].filter(Boolean);
      return {
        state,
        reply: reply(lines.join('\n'), {
          suggestions: ['我現在該做什麼', '明天有什麼'],
          basis: basis(world, ['class', 'calendar', 'coursework'], now),
        }),
      };
    }
    case 'deadlines': {
      if (!reading.courseworkKnown) return { state, reply: reply(courseworkMissing(world), { links: [{ label: '回今日頁面', href: '/' }] }) };
      const end =
        intent.range === 'today' ? dayStart + DAY : intent.range === 'tomorrow' ? dayStart + 2 * DAY : intent.range === 'week' ? dayStart + 7 * DAY : Infinity;
      const begin = intent.range === 'tomorrow' ? dayStart + DAY : -Infinity;
      const overdue = intent.range === 'tomorrow' ? [] : reading.overdue;
      // Long-overdue work is only worth a count, and only when the whole list was asked for.
      const older = intent.range === 'all' ? reading.staleOverdue : [];
      const upcoming = reading.openWork.filter((signal) => signal.dueAt !== null && signal.dueAt > now && signal.dueAt >= begin && signal.dueAt < end);
      const undated = intent.range === 'all' ? reading.openWork.filter((signal) => signal.dueAt === null) : [];
      const label = { today: '今天', tomorrow: '明天', week: '這週', all: '目前' }[intent.range];
      const partial = !reading.courseworkComplete;
      const read = partial ? '讀到的部分裡，' : '';
      // The source may list only a window ahead: past it nothing can be said, least of all "nothing due".
      const reach = workReach(reading, now, end);
      // Asked about tomorrow alone, "nothing due up to today" would speak of a day that was not asked about.
      const none = !reach ? label : intent.range !== 'tomorrow' ? reach.upTo : partial ? '明天' : '讀到的範圍裡明天';
      // A read that stops before tomorrow begins has seen nothing of the day that was asked about.
      const unread = intent.range === 'tomorrow' && reading.courseworkUntil !== null && reading.courseworkUntil < begin;
      // An empty list says nothing about quizzes and exams announced in class.
      const exams = intent.exams && !upcoming.length ? '課堂上的小考或考試不一定會列在這裡。' : '';
      if (!overdue.length && !upcoming.length && !undated.length && !older.length)
        return {
          state,
          reply: reply(
            unread
              ? `明天截止的作業或測驗還沒讀到${reach?.only ? `，${reach.only}` : ''}。${exams}`
              : `${read}${none}沒有待繳的作業或測驗${reach ? '；更晚截止的還沒讀到' : ''}。${partial ? '有些課程這次沒讀到，清單可能不完整。' : ''}${exams}`,
            {
              suggestions: intent.range === 'all' ? ['我什麼時候有空'] : ['最近要交什麼'],
              basis: basis(world, ['coursework'], now),
            },
          ),
        };
      const lines = [
        upcoming.length ? `${label}待繳 ${upcoming.length} 項：\n${bullet(upcoming.slice(0, 8).map((signal) => dueLine(signal, now)))}${upcoming.length > 8 ? `\n…還有 ${upcoming.length - 8} 項` : ''}` : `${read}${none}沒有即將截止的項目${reach ? '；更晚截止的還沒讀到' : ''}。`,
        overdue.length ? `已過截止還在待繳 ${overdue.length} 項：\n${bullet(overdue.slice(0, 4).map((signal) => dueLine(signal, now)))}` : '',
        undated.length ? `沒有截止時間的 ${undated.length} 項：${undated.slice(0, 3).map(name).join('、')}。` : '',
        // "更早還有" only reads right under a list of what went overdue more recently.
        older.length ? `${overdue.length ? '更早還' : ''}有 ${older.length} 項過了截止超過兩週，仍標示為待繳。` : '',
        // Said once: under a list it is its own line, and without one the line above already says it.
        reach && upcoming.length ? reach.note : '',
        partial ? '有些課程這次沒讀到，清單可能不完整。' : '',
        exams,
      ].filter(Boolean);
      const first = upcoming[0] ?? overdue[0];
      return {
        state,
        reply: reply(lines.join('\n'), {
          links: first?.href ? [{ label: `開啟${agentPlainText(first.title, 20)}`, href: first.href }] : [],
          suggestions: ['我現在該做什麼', '我什麼時候有空'],
          basis: basis(world, ['coursework'], now),
        }),
      };
    }
    case 'free': {
      if (!reading.scheduleKnown) return { state, reply: reply(scheduleMissing(world), { links: [{ label: '加入課表', href: '/timetable' }] }) };
      // Once less than 30 minutes of today's 08:00–22:00 remain, "no free slot today" would read as
      // "fully booked"; the useful answer is tomorrow's, said as such.
      const rolled = intent.day === 'today' && now + 30 * MINUTE > dayStart + 22 * HOUR;
      const tomorrow = intent.day === 'tomorrow' || rolled;
      const at = tomorrow ? dayStart + DAY + 8 * HOUR : now;
      const windows = agentFreeWindows(world, at);
      const label = tomorrow ? '明天' : '今天接下來';
      const lead = rolled ? '今天的時段已經過了，' : '';
      if (!windows.length)
        return {
          state,
          reply: reply(`${lead}${label} 08:00–22:00 之間${rolled ? '也' : ''}沒有超過 30 分鐘的空檔。`, {
            suggestions: ['明天有什麼'],
            basis: basis(world, ['class', 'calendar'], now),
          }),
        };
      const target = reading.dueToday[0] ?? reading.dueSoon[0];
      const lines = [
        `${rolled ? `${lead}以下是明天的空檔` : `${label}的空檔`}（08:00–22:00）：\n${bullet(
          windows.slice(0, 5).map((window) => `${agentClock(window.startsAt)}–${agentClock(window.endsAt)}（${agentSpan(window.endsAt - window.startsAt)}）`),
        )}`,
        target ? `最近要交的是${name(target)}（${agentWhen(target.dueAt!, now)}），可以排在其中一段。` : '',
        reading.scheduleComplete ? '' : '課表只讀到一部分，這些時段裡可能還有沒讀到的課。',
      ].filter(Boolean);
      return {
        state,
        reply: reply(lines.join('\n'), {
          suggestions: target ? [`幫我安排時間完成「${agentPlainText(target.title, 30)}」`] : ['最近要交什麼'],
          basis: basis(world, ['class', 'calendar'], now),
        }),
      };
    }
    case 'plan': {
      const said = agentPlainText(intent.title, 40);
      const work = plannedWork(reading, intent, now);
      const course = work?.context ? `（${agentPlainText(work.context, 20)}）` : '';
      const about = !work
        ? ''
        : work.dueAt === null
          ? `${name(work)}${course}還沒有設定截止時間。`
          : work.dueAt <= now
            ? `${name(work)}${course}${agentWhen(work.dueAt, now)} 已截止，還在待繳${work.detail.includes('可補交') ? '（可補交）' : ''}。`
            : `${name(work)}${course}${agentWhen(work.dueAt, now)} 截止，還有 ${agentSpan(work.dueAt - now)}。`;
      const links = work?.href ? [{ label: `開啟${agentPlainText(work.title, 20)}`, href: work.href }] : [];
      // Without a timetable there is no free time to offer, but what is known about the work still is.
      if (!reading.scheduleKnown)
        return {
          state,
          reply: reply([about, scheduleMissing(world)].filter(Boolean).join('\n'), {
            links: [{ label: '加入課表', href: '/timetable' }, ...links],
            basis: work ? basis(world, ['coursework'], now) : '',
          }),
        };
      // Asked for today once today's 08:00–22:00 has run out, the useful answer includes tomorrow.
      const day = intent.day === 'today' && now + 30 * MINUTE > dayStart + 22 * HOUR ? null : intent.day;
      const span = day === 'today' ? '今天' : day === 'tomorrow' ? '明天' : '今天和明天';
      const limit = work && work.dueAt !== null && work.dueAt > now ? work.dueAt : Infinity;
      const windows = (day === 'today' ? [now] : day === 'tomorrow' ? [dayStart + DAY + 8 * HOUR] : [now, dayStart + DAY + 8 * HOUR])
        .flatMap((from) => agentFreeWindows(world, from))
        // Time after the deadline is no use for this work.
        .map((window) => ({ startsAt: window.startsAt, endsAt: Math.min(window.endsAt, limit) }))
        .filter((window) => window.endsAt - window.startsAt >= 30 * MINUTE);
      // The deadline, not the end of the days looked at, is what closes the list.
      const bounded = limit < (day === 'today' ? dayStart : dayStart + DAY) + 22 * HOUR;
      const sources = basis(world, work ? ['class', 'calendar', 'coursework'] : ['class', 'calendar'], now);
      if (!windows.length) {
        const none =
          limit - now < 30 * MINUTE
            ? '離截止不到 30 分鐘，現在就得開始。'
            : `${reading.scheduleComplete ? '' : '已讀到的課表裡，'}${bounded ? '截止前' : span} 08:00–22:00 之間沒有超過 30 分鐘的空檔${
                // Before a deadline that still leaves time, what is left is short gaps and the night.
                bounded ? '，只剩零碎時間或 22:00 以後' : ''
              }。`;
        return {
          state,
          reply: reply([about, none].filter(Boolean).join('\n'), { links, suggestions: ['我現在該做什麼', '最近要交什麼'], basis: sources }),
        };
      }
      const shown = windows.slice(0, 4);
      const open = shown[0].startsAt <= now;
      // The reminder is worded so that it reads back as this task at the start of that window, or not offered.
      const task = (work ? agentPlainText(work.title, 30) : said).replace(/(?:…|\.{3})$/u, '');
      const offers = shown
        .filter((window) => window.startsAt > now)
        .slice(0, 2)
        // A window opens when a class or an event ends, which need not be on the minute; the reminder is.
        .map((window) => agentReminderSentence(agentWhen(window.startsAt, now), task, now, { at: Math.floor(window.startsAt / MINUTE) * MINUTE }))
        .filter((sentence): sentence is string => sentence !== null);
      const lines = [
        about,
        `${work ? (bounded ? '截止前的空檔' : `${span}的空檔`) : `${span}可以排給「${said}」的空檔`}（08:00–22:00）：\n${bullet(
          shown.map(
            (window) =>
              `${window.startsAt <= now ? '現在' : agentWhen(window.startsAt, now)}–${agentClock(window.endsAt)}（${agentSpan(window.endsAt - window.startsAt)}）`,
          ),
        )}`,
        open && offers.length
          ? '現在就有空，可以直接開始；想晚一點做，選一段我到時提醒你。'
          : open
            ? '現在就有空，可以直接開始。'
            : offers.length
              ? '選一段，我可以在開始時提醒你。'
              : '',
        reading.scheduleComplete ? '' : '課表只讀到一部分，這些時段裡可能還有沒讀到的課。',
      ].filter(Boolean);
      return { state, reply: reply(lines.join('\n'), { links, suggestions: [...offers, '最近要交什麼'], basis: sources }) };
    }
    case 'order': {
      if (!reading.courseworkKnown) return { state, reply: reply(courseworkMissing(world), { links: [{ label: '回今日頁面', href: '/' }] }) };
      const upcoming = reading.openWork.filter((signal) => signal.dueAt !== null && signal.dueAt > now);
      const partial = !reading.courseworkComplete;
      // Work due after the window the source lists cannot be put in order: it was not read.
      const reach = workReach(reading, now);
      const late = reading.overdue.length
        ? `另外有 ${reading.overdue.length} 項已過截止還在待繳${reading.overdue.some((signal) => signal.detail.includes('可補交')) ? '，可補交的可以先補' : ''}。`
        : '';
      if (!upcoming.length)
        return {
          state,
          reply: reply(
            [
              `${partial ? '讀到的部分裡，' : ''}${reach ? reach.upTo : '目前'}沒有即將截止的項目，不用排順序。${reach ? '更晚截止的還沒讀到。' : ''}`,
              late,
              partial ? '有些課程這次沒讀到，清單可能不完整。' : '',
            ]
              .filter(Boolean)
              .join('\n'),
            { suggestions: ['最近要交什麼', '我什麼時候有空'], basis: basis(world, ['coursework'], now) },
          ),
        };
      const free = reading.scheduleKnown ? reading.freeWindows.slice(0, 3) : [];
      const lines = [
        `照截止時間排，最早到期的先做：\n${upcoming
          .slice(0, 6)
          .map((signal, index) => `${index + 1}. ${dueLine(signal, now)}`)
          .join('\n')}${upcoming.length > 6 ? `\n…還有 ${upcoming.length - 6} 項更晚截止` : ''}`,
        late,
        free.length
          ? `今天接下來的空檔：${free.map((window) => `${agentClock(window.startsAt)}–${agentClock(window.endsAt)}`).join('、')}${
              reading.scheduleComplete ? '' : '（課表只讀到一部分）'
            }。`
          : '',
        // The order is by deadline alone, and says so: how long each one takes is not something the device reads.
        '我只知道截止時間，不知道每一項要花多久；份量大的可以提早開始。',
        reach ? reach.note : '',
        partial ? '有些課程這次沒讀到，清單可能不完整。' : '',
      ].filter(Boolean);
      return {
        state,
        reply: reply(lines.join('\n'), {
          links: upcoming[0].href ? [{ label: `開啟${agentPlainText(upcoming[0].title, 20)}`, href: upcoming[0].href }] : [],
          suggestions: [`幫我安排時間完成「${agentPlainText(upcoming[0].title, 30)}」`, '我什麼時候有空'],
          basis: basis(world, free.length ? ['coursework', 'class', 'calendar'] : ['coursework'], now),
        }),
      };
    }
    case 'now': {
      const ready = world.signals.find((signal) => signal.domain === 'order' && signal.state === 'ready');
      const classes = reading.today.filter((signal) => signal.domain === 'class' || signal.domain === 'calendar' || signal.domain === 'event');
      const next = classes.find((signal) => signal.startsAt! > now);
      const urgent = reading.dueToday.find((signal) => signal.dueAt! - now <= 3 * HOUR);
      const target = reading.dueToday[0] ?? reading.dueSoon[0];
      const gap = reading.freeWindows.find((window) => window.startsAt <= now + 5 * MINUTE && window.endsAt - now >= 30 * MINUTE);
      const late = reading.overdue.find((signal) => signal.detail.includes('可補交'));
      const goal = state.memories.find((memory) => memory.kind === 'goal');
      let text: string;
      let link: AgentSignal | undefined;
      if (ready) {
        text = `先去取餐：${name(ready)}已經可以拿了。`;
        link = ready;
      } else if (next && next.startsAt! - now <= 15 * MINUTE) {
        text = `準備去上課：${agentClock(next.startsAt!)} 的${name(next)}${where(next)}，還有 ${agentSpan(next.startsAt! - now)}。`;
        link = next;
      } else if (reading.current) {
        text = `你現在在${name(reading.current)}（到 ${agentClock(reading.current.endsAt!)}）。${
          urgent ? `下課後先處理${name(urgent)}，${agentClock(urgent.dueAt!)} 截止。` : next ? `接著是 ${agentClock(next.startsAt!)} 的${name(next)}。` : '之後今天沒有其他安排。'
        }`;
        link = urgent ?? reading.current;
      } else if (urgent) {
        text = `先處理${name(urgent)}：還有 ${agentSpan(urgent.dueAt! - now)}截止。`;
        link = urgent;
      } else if (gap && target) {
        text = `現在到 ${agentClock(gap.endsAt)} 有 ${agentSpan(gap.endsAt - now)}空檔，建議先做${name(target)}（${agentWhen(target.dueAt!, now)} 截止）。`;
        link = target;
      } else if (late) {
        text = `${name(late)}已過截止但還能補交，可以先補上。`;
        link = late;
      } else if (target) {
        text = `沒有馬上要趕的事。最近要交的是${name(target)}（${agentWhen(target.dueAt!, now)}）。${next ? `下一件事是 ${agentClock(next.startsAt!)} 的${name(next)}。` : ''}`;
        link = target;
      } else if (next) {
        // "Nothing to rush before then" is said only of coursework that was read, and only as far as it was read.
        const clear = !reading.courseworkKnown
          ? ''
          : `，${reading.courseworkComplete && agentWorkReaches(reading, next.startsAt!) ? '' : '讀到的部分裡'}在那之前沒有要趕的事`;
        text = `下一件事是 ${agentClock(next.startsAt!)} 的${name(next)}${where(next)}${clear}。`;
        link = next;
      } else {
        text =
          reading.scheduleKnown || reading.courseworkKnown
            ? `${reading.scheduleComplete && reading.courseworkComplete && agentWorkReaches(reading, now + 3 * DAY - 1) ? '' : '讀到的部分裡，'}目前沒有要趕的事。`
            : '我還看不到你的課表和作業，所以沒辦法幫你排先後。';
        if (goal && (reading.scheduleKnown || reading.courseworkKnown)) text += `要不要把時間留給你的目標「${goal.text}」？`;
      }
      // Advice that silently ignores unread coursework would look complete.
      if (!reading.courseworkKnown && (reading.scheduleKnown || reading.courseworkKnown)) text += `\n${courseworkMissing(world)}`;
      return {
        state,
        reply: reply(text, {
          links: link?.href ? [{ label: `開啟${agentPlainText(link.title, 20)}`, href: link.href }] : [],
          suggestions: ['最近要交什麼', '我什麼時候有空'],
          basis: basis(world, ['class', 'calendar', 'coursework', 'order'], now),
        }),
      };
    }
    case 'noticed': {
      const active = activeAgentInsights(state.insights, now).slice(0, 6);
      const coverage = agentCoverageLines(world).filter((line) => line.status === 'ready' || line.status === 'partial');
      if (!active.length)
        return {
          state: markAgentMindSeen(state, now),
          reply: reply(
            `目前沒有需要你注意的新變化。${coverage.length ? `我持續在看：${coverage.map((line) => line.label).join('、')}。` : ''}`,
            { suggestions: ['你在留意什麼', '今天有什麼'] },
          ),
        };
      return {
        state: markAgentMindSeen(state, now),
        reply: reply(
          `我注意到 ${active.length} 件事：\n${active
            .map((record, index) => `${index + 1}. ${record.title}${record.body ? `——${record.body}` : ''}`)
            .join('\n')}`,
          {
            links: active.flatMap((record) => (record.href ? [{ label: agentPlainText(record.title, 24), href: record.href }] : [])).slice(0, 3),
            suggestions: ['我現在該做什麼', '你在留意什麼'],
            basis: basis(world, ['class', 'calendar', 'coursework', 'feedback', 'announcement', 'notification', 'order'], now),
          },
        ),
      };
    }
    case 'watching': {
      const coverage = agentCoverageLines(world);
      const seeing = coverage.filter((line) => line.status === 'ready' || line.status === 'partial');
      const blind = coverage.filter((line) => line.status !== 'ready' && line.status !== 'partial');
      const lines = [
        seeing.length
          ? `我現在看得到：\n${bullet(seeing.map((line) => `${line.label}：${line.count} 筆${line.status === 'partial' ? '（部分）' : ''}${line.checkedAt ? `，${agentWhen(line.checkedAt, now)} 讀取` : ''}`))}`
          : '我現在還沒讀到任何資料。',
        blind.length
          ? `還看不到：${blind.map((line) => `${line.label}（${line.status === 'unavailable' ? '暫時讀不到' : line.status === 'off' ? '已關閉' : '尚未連結'}）`).join('、')}。`
          : '',
        state.watches.length
          ? `你交代我留意：\n${bullet(state.watches.map((watch) => `${describeAgentWatch(watch)}${watch.lastHitAt ? `（上次有消息：${agentWhen(watch.lastHitAt, now)}）` : ''}`))}`
          : '你還沒有交代我特別留意的事；可以說「幫我留意獎學金的公告」。',
        upcomingAgentReminders(liveReminders(state, now), now).length
          ? `另外有 ${upcomingAgentReminders(liveReminders(state, now), now).length} 個你設定的提醒。`
          : '',
        state.pausedUntil && state.pausedUntil > now ? `主動提醒暫停到 ${agentWhen(state.pausedUntil, now)}。` : '',
      ].filter(Boolean);
      return {
        state,
        reply: reply(lines.join('\n'), {
          suggestions: ['你注意到什麼', '你記得我什麼', ...(liveReminders(state, now).length ? ['我有哪些提醒'] : [])],
          basis: '只在這台裝置上比對，不會上傳',
        }),
      };
    }
    case 'activity': {
      if (!state.settings.activity) return { state, reply: reply('「使用習慣」記錄目前是關閉的，所以我沒有留下你看過哪些頁面。') };
      const summary = summarizeAgentActivity(state.activity, now);
      const page = (event: { area: Parameters<typeof agentActivityAreaLabel>[0]; label: string }) =>
        event.label ? `${event.label}（${agentActivityAreaLabel(event.area)}）` : agentActivityAreaLabel(event.area);
      const lines = [
        summary.current ? `你現在在：${page(summary.current)}。` : '',
        summary.recent.length ? `之前看過：${summary.recent.map(page).join('、')}。` : '',
        summary.frequent.length
          ? `最近兩週常用：${summary.frequent.slice(0, 4).map((row) => `${agentActivityAreaLabel(row.area)}（${row.days} 天）`).join('、')}。`
          : '',
      ].filter(Boolean);
      return {
        state,
        reply: reply(lines.length ? lines.join('\n') : '我還沒有留下你的使用紀錄。', {
          links: summary.recent.flatMap((event) => (event.href ? [{ label: page(event), href: event.href }] : [])).slice(0, 3),
          basis: '只記錄頁面類別與名稱，存在這台裝置',
        }),
      };
    }
    default:
      return { state, reply: reply('') };
  }
}

/**
 * Whether a conversation that can act for the user should be given this sentence before the device
 * answers it. Finding time and ordering work are answered here from the timetable and the deadlines
 * alone; a conversation the user has allowed to read and write for them can also put the block on the
 * calendar. The device's answer is for when there is no such conversation, or it does not take it.
 */
export function agentAskDefersToConversation(intent: AgentAskIntent): boolean {
  return intent.type === 'plan' || intent.type === 'order';
}

/**
 * Whether the device can answer this intent well by itself. Instructions and
 * questions about the assistant always can; a question about the day cannot
 * when the source it needs has not been read, so a conversation that is allowed
 * to use a live reader may prefer that instead. Neither can a sentence that
 * agentAskDefersToConversation gives to the conversation first.
 */
export function agentAskIsGrounded(state: AgentMindState, intent: AgentAskIntent, now: number): boolean {
  if (agentAskDefersToConversation(intent)) return false;
  switch (intent.type) {
    case 'brief':
    case 'now':
    case 'today':
    case 'tomorrow':
    case 'week':
    case 'next_class':
    case 'deadlines':
    case 'free':
      break;
    default:
      return true;
  }
  const world = ownWorld(state);
  if (!world) return false;
  const reading = readAgentNow(world, now);
  if (intent.type === 'deadlines') return reading.courseworkKnown;
  if (intent.type === 'next_class' || intent.type === 'free' || intent.type === 'tomorrow') return reading.scheduleKnown;
  return reading.scheduleKnown || reading.courseworkKnown;
}

/**
 * A compact, bounded description of the user's situation for a model call the
 * user has consented to. Titles come from sources and must be passed to the
 * model as untrusted data, never as instructions.
 */
export function buildAgentSituation(state: AgentMindState, now: number, maxChars = 420): string {
  // Bounded whatever the host passes: NaN, Infinity, negatives and fractions all land in [80, 1200].
  const limit = typeof maxChars !== 'number' || Number.isNaN(maxChars) ? 420 : Math.min(1200, Math.max(80, Math.floor(maxChars)));
  const world = ownWorld(state);
  const parts: string[] = [`現在 ${agentWhen(now, now).replace('今天 ', '')}`];
  // Source and user text is quoted and capped so it reads as data: it cannot close its own quote,
  // start a new clause with 。, or run long enough to look like an instruction block.
  // Full-, half- and vertical-width corner brackets all read as quote marks.
  const quote = (value: string, max = 14) => `「${agentPlainText(typeof value === 'string' ? value.replace(/[「」『』｢｣﹁﹂﹃﹄。｡]/gu, ' ') : value, max)}」`;
  if (world) {
    const reading = readAgentNow(world, now);
    if (reading.current) parts.push(`進行中：${quote(reading.current.title)}到${agentClock(reading.current.endsAt!)}`);
    if (reading.next) parts.push(`下一件：${agentClock(reading.next.startsAt!)} ${quote(reading.next.title)}${reading.next.place ? `@${quote(reading.next.place, 10)}` : ''}`);
    else if (reading.scheduleKnown) parts.push(reading.scheduleComplete ? '今天已無課' : '讀到的課表今天已無課');
    else parts.push('課表未知');
    const due = [...reading.dueToday, ...reading.dueSoon].slice(0, 3);
    if (due.length) parts.push(`待繳：${due.map((signal) => `${quote(signal.title)}(${agentWhen(signal.dueAt!, now)})`).join('、')}`);
    else if (reading.courseworkKnown) parts.push(reading.courseworkComplete && agentWorkReaches(reading, now + 3 * DAY - 1) ? '三天內無待繳' : '讀到的作業三天內無待繳');
    else parts.push('作業未知');
    if (reading.overdue.length) parts.push(`逾期未交${reading.overdue.length}項`);
    const gap = reading.freeWindows[0];
    if (gap) parts.push(`空檔：${agentClock(Math.max(gap.startsAt, now))}–${agentClock(gap.endsAt)}`);
    if (reading.tomorrowFirst) parts.push(`明天首堂：${agentClock(reading.tomorrowFirst.startsAt!)} ${quote(reading.tomorrowFirst.title)}`);
  }
  const reminder = upcomingAgentReminders(liveReminders(state, now), now)[0];
  if (reminder) parts.push(`已設提醒：${agentWhen(reminder.at, now)} ${quote(agentReminderTextAt(reminder, now))}`);
  const remembered = liveMemories(state);
  const callName = agentPreferredName(remembered);
  if (callName) parts.push(`稱呼：${quote(callName, 12)}`);
  const memories = remembered.filter((memory) => memory.topic !== 'name').slice(-4);
  if (memories.length) parts.push(`使用者說過：${memories.map((memory) => quote(memory.text, 24)).join('；')}`);
  let text = '';
  for (const part of parts) {
    const next = text ? `${text}。${part}` : part;
    if (next.length > limit) break;
    text = next;
  }
  // Belt and braces: nothing that could break the line or reorder text reaches the model.
  return text.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ');
}
