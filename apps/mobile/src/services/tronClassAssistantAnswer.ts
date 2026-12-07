import { compareTronClassHomework, tronClassHomeworkState } from '@campus/shared/src/tronClassWorkspacePresentation';
import { parseAssignmentDeadlineWindow, type AssignmentDeadlineWindow } from './assignmentDeadlineWindow';
import { taipeiDayNumber } from './campusStudyAgenda';
import { isAssignmentDeadlineQuestion } from './queryAssignmentDeadlines';
import type {
  TronClassAnnouncementDigest,
  TronClassConnection,
  TronClassHomework,
  TronClassSnapshot,
} from './tronClassIntegrationTypes';

/**
 * Deterministic assistant answers over the student's own 靜宜玩課雲 (TronClass)
 * all-course snapshot and announcement digest. Nothing here calls a model:
 * school-provided titles and excerpts are shown as plain data and never
 * interpreted as instructions. Callers must keep these answers, and the
 * questions they answer, out of any model history.
 */

export type TronClassAssistantTopic = 'homework' | 'announcements' | 'courses';
export type TronClassAssistantIntent =
  | {
      kind: 'read';
      topics: TronClassAssistantTopic[];
      /** False for a generic homework question that did not name 玩課雲. */
      explicit: boolean;
      /** The text used for deadline windows and course names. */
      question: string;
    }
  | { kind: 'unsupported' };
export type TronClassAssistantConnection = 'connected' | 'reconnect' | 'disconnected' | 'unknown';

export const TRONCLASS_ASSISTANT_SOURCE = '靜宜大學玩課雲';
export const TRONCLASS_ASSISTANT_CONNECT =
  '還沒有連接靜宜玩課雲。請先到「玩課雲課務」連接學校帳號，之後就能在這裡查詢作業、截止時間與繳交狀態。';
export const TRONCLASS_ASSISTANT_RECONNECT =
  '靜宜玩課雲的連線已過期。請到「玩課雲課務」重新連接後再問一次。';
export const TRONCLASS_ASSISTANT_READ_FAILED = '目前無法讀取靜宜玩課雲資料，請稍後再試一次。';
export const TRONCLASS_ASSISTANT_UNSUPPORTED =
  '助理只能查詢玩課雲的作業、截止時間、繳交狀態、課程與公告；準備或繳交作業、下載教材請到「玩課雲課務」操作，助理不會代為送出。';
export const TRONCLASS_ASSISTANT_PARTIAL = '這次只讀到部分課程資料，不能據此判定作業都已完成。';
export const TRONCLASS_ASSISTANT_ANNOUNCEMENTS_FAILED = '目前無法讀取玩課雲公告，請稍後再試一次。';
export const TRONCLASS_ASSISTANT_ANNOUNCEMENTS_PARTIAL = '這次只讀到部分課程的公告，以下內容可能不完整。';

const SOURCE = /玩課雲|tron\s*-?\s*class|校方(?:的)?作業|學校平台/i;
const HOMEWORK = /作業|功課|待[交繳]|未[交繳]|沒[交繳]|[交繳]了(?:沒|嗎)|繳交|截止|期限|到期|逾期|deadline|\bdue\b|homework|assignment/i;
const ANNOUNCEMENTS = /公告|announcement/i;
const COURSES = /課程|修課|(?:哪些|幾門|什麼)課|course/i;
const CONCEPT = /什麼意思|怎麼用|如何使用|是什麼東西|介紹一下/;
const HOW_TO_ACT = /代[交繳]|自動[交繳]|(?:怎麼|如何|要怎樣)(?:繳交|提交|上傳|下載|交|繳)/;
const ASSISTED_ACT = /(?:幫我|替我|幫忙|代我|代為|請你)\s*(?:把|將)?[^，。？?！!]{0,12}?(?:繳交|提交|上傳|下載|撰寫|寫|做完|完成|刪除|修改|撤回|準備|交)/;
const READ_WORDS = /查|看|列|哪些|哪幾|什麼|有沒有|幾[份個門則]|多少|清單|狀態|[交繳]了(?:沒|嗎)|是否已/;
// Generic questions keep their existing tools when they point at a class or another source.
const CLASS_CONTEXT = /這堂|這節|[上下]一?堂|[上下]一?節|這門課|(?:現在|目前)(?:的|上的)?課/;
const OTHER_SOURCE = /nuni|課程與作業|e\s*校園|ilearn|moodle|classroom|測驗|考試|小考|quiz|exam/i;
// Course announcements, as opposed to the campus notices answered by the campus tools.
const COURSE_ANNOUNCEMENTS = /(?:課程|課堂|老師|教授|教師|授課)[^，。？?！!]{0,6}公告/;
const CAMPUS_NOTICE = /校園|學校|校方|全校|系辦|系上|學務|教務|總務|行政|圖書館|宿舍|住宿/;
const PERIOD_ONLY = /^(?:[上下本這]?(?:週|周|星期|禮拜)[一二三四五六日天末]?|今天|今日|明天|明日|後天|(?:接下來|未來)\s*[七7]\s*天)$/;

const DAY_MS = 86_400_000;
const TAIPEI_OFFSET_MS = 8 * 3_600_000; // Taiwan has no daylight saving time.
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
const MAX_PENDING = 8;
const MAX_UNKNOWN = 5;
const MAX_ANNOUNCEMENTS = 6;
const ANNOUNCEMENT_DAYS = 14;
const ANNOUNCEMENT_EXCERPT = 50;
const MAX_COURSES = 10;

function normalizeQuestion(question: string): string {
  return question.normalize('NFKC').trim().slice(0, 1600).replace(/([上下本這])個(星期|禮拜)/g, '$1$2');
}

/** A bare period after a TronClass reply ("那下週呢？") continues that homework lookup. */
function periodFollowUp(text: string): string | null {
  const period = text
    .replace(/^(?:那|那麼|那如果是|如果是|改成|換成|改查|再查|查)\s*/, '')
    .replace(/(?:截止)?(?:的)?(?:作業)?(?:呢|咧|勒|嗎)?[？?。!！\s]*$/, '')
    .trim();
  return PERIOD_ONLY.test(period) ? period : null;
}

/**
 * Explicit mentions of 玩課雲／TronClass always qualify. A generic homework
 * question qualifies only when `allowGeneric` (callers use it for students
 * without a nuni platform session, whose own coursework flows otherwise answer).
 */
export function parseTronClassAssistantIntent(question: string, options: {
  allowGeneric: boolean;
  followsTronClassReply?: boolean;
}): TronClassAssistantIntent | null {
  if (typeof question !== 'string') return null;
  const text = normalizeQuestion(question);
  if (!text) return null;
  if (SOURCE.test(text)) {
    if (HOW_TO_ACT.test(text) || (ASSISTED_ACT.test(text) && !READ_WORDS.test(text))) return { kind: 'unsupported' };
    if (CONCEPT.test(text)) return null;
    const topics: TronClassAssistantTopic[] = [];
    if (HOMEWORK.test(text)) topics.push('homework');
    if (ANNOUNCEMENTS.test(text)) topics.push('announcements');
    if (!topics.length && COURSES.test(text)) topics.push('courses');
    return topics.length ? { kind: 'read', topics, explicit: true, question: text } : null;
  }
  const followUp = options.followsTronClassReply ? periodFollowUp(text) : null;
  if (followUp) return { kind: 'read', topics: ['homework'], explicit: true, question: followUp };
  const courseNotice = ANNOUNCEMENTS.test(text) && !CAMPUS_NOTICE.test(text) && !OTHER_SOURCE.test(text) &&
    !HOW_TO_ACT.test(text) && !(ASSISTED_ACT.test(text) && !READ_WORDS.test(text));
  // "那公告呢？" right after a TronClass reply stays with TronClass; campus notices keep their tools.
  if (courseNotice && options.followsTronClassReply) {
    return { kind: 'read', topics: ['announcements'], explicit: true, question: text };
  }
  if (!options.allowGeneric || CLASS_CONTEXT.test(text) || OTHER_SOURCE.test(text)) return null;
  if (courseNotice && COURSE_ANNOUNCEMENTS.test(text)) {
    return { kind: 'read', topics: ['announcements'], explicit: false, question: text };
  }
  if (!isAssignmentDeadlineQuestion(text)) return null;
  return { kind: 'read', topics: ['homework'], explicit: false, question: text };
}

/** The same "live" rule as the shared coursework view; `null` means not yet checked. */
export function tronClassAssistantConnection(connection: TronClassConnection | null | undefined,
  now = Date.now()): TronClassAssistantConnection {
  if (!connection) return 'unknown';
  const live = connection.connected && !!connection.revision &&
    (connection.expiresAt === null || Date.parse(connection.expiresAt) > now);
  if (live) return 'connected';
  return connection.account ? 'reconnect' : 'disconnected';
}

export function tronClassAssistantConnectionReply(state: TronClassAssistantConnection): string {
  return state === 'reconnect' ? TRONCLASS_ASSISTANT_RECONNECT
    : state === 'disconnected' ? TRONCLASS_ASSISTANT_CONNECT : TRONCLASS_ASSISTANT_READ_FAILED;
}

/** School text is data: no control characters, line breaks or unbounded length. */
function clean(value: unknown, max: number, fallback: string): string {
  const text = typeof value === 'string'
    ? value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu, ' ').replace(/\s+/g, ' ').trim() : '';
  if (!text) return fallback;
  return text.length > max ? text.slice(0, max - 1) + '…' : text;
}

function timestamp(value: string | null | undefined): number {
  const parsed = typeof value === 'string' ? Date.parse(value) : NaN;
  return Number.isFinite(parsed) ? parsed : NaN;
}

function taipeiTime(ms: number, now: number, withTime = true): string {
  const date = new Date(ms + TAIPEI_OFFSET_MS);
  const year = date.getUTCFullYear() !== new Date(now + TAIPEI_OFFSET_MS).getUTCFullYear()
    ? date.getUTCFullYear() + '/' : '';
  const day = `${year}${date.getUTCMonth() + 1}/${date.getUTCDate()}（${WEEKDAYS[date.getUTCDay()]}）`;
  if (!withTime) return day;
  const pad = (value: number) => String(value).padStart(2, '0');
  return `${day}${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

function dayLabel(day: number): string {
  const date = new Date(day * DAY_MS);
  return `${date.getUTCMonth() + 1}/${date.getUTCDate()}`;
}

function windowLabel(window: AssignmentDeadlineWindow): string {
  const range = window.endDay - window.startDay > 1
    ? `${dayLabel(window.startDay)}–${dayLabel(window.endDay - 1)}` : dayLabel(window.startDay);
  return `${window.label}（${range}）`;
}

function compact(value: string): string {
  return value.normalize('NFKC').toLowerCase().replace(/\s+/g, '');
}

type NamedCourse = { id: number; name: string; code?: string };

/** Courses the student named in the question; an empty result keeps all courses. */
function namedCourses(question: string, courses: NamedCourse[]) {
  const text = compact(question);
  return courses.filter((course) => {
    const name = typeof course.name === 'string' ? compact(course.name) : '';
    const code = typeof course.code === 'string' ? compact(course.code) : '';
    return (name.length >= 2 && text.includes(name)) || (code.length >= 3 && text.includes(code));
  });
}

function homeworkLine(item: TronClassHomework, now: number): string {
  const due = timestamp(item.deadline);
  return `${clean(item.title, 60, '未命名作業')}｜${clean(item.courseName, 40, '未提供課程')}｜` +
    (Number.isFinite(due) ? `截止 ${taipeiTime(due, now)}` : '截止時間未提供');
}

function homeworkSection(snapshot: TronClassSnapshot, question: string, now: number,
  courseIds: Set<number> | null, subject: string): string[] {
  const lines: string[] = [];
  const parsed = parseAssignmentDeadlineWindow(question, now);
  const window = parsed && parsed !== 'clarify' ? parsed : null;
  if (parsed === 'clarify') lines.push('這個日期條件無法完整辨識，以下列出全部作業。');
  const rows = snapshot.homework
    .filter((item) => !courseIds || courseIds.has(item.courseId))
    .slice()
    .sort((left, right) => compareTronClassHomework(left, right, now))
    .map((item) => ({ item, state: tronClassHomeworkState(item, now), due: timestamp(item.deadline) }));
  if (!rows.length) {
    lines.push(`這次沒有讀到${subject}作業。`);
    return lines;
  }
  const inWindow = (due: number) => {
    if (!window) return true;
    if (!Number.isFinite(due)) return false;
    const day = taipeiDayNumber(due);
    return day >= window.startDay && day < window.endDay && (!/未來|接下來/.test(window.label) || due >= now);
  };
  const selected = rows.filter((row) => inWindow(row.due));
  const pending = selected.filter((row) => row.state === 'pending');
  const overdue = selected.filter((row) => row.state === 'overdue').length;
  const unknown = selected.filter((row) => row.state === 'unknown');
  const submitted = selected.filter((row) => row.state === 'submitted').length;
  const scope = window ? `${windowLabel(window)}截止的${subject}` : subject;
  if (pending.length) {
    lines.push(`${scope}待交作業 ${pending.length} 份（依截止時間，台灣時間）：`);
    pending.slice(0, MAX_PENDING).forEach(({ item }, index) => lines.push(`${index + 1}. ${homeworkLine(item, now)}`));
    if (pending.length > MAX_PENDING) {
      lines.push(`另有 ${pending.length - MAX_PENDING} 份待交作業未列出，可到「玩課雲課務」查看。`);
    }
  } else {
    lines.push(`這次讀到的${scope}作業中，沒有已確認待交的項目。`);
  }
  if (overdue) lines.push(`已過截止仍未交：${overdue} 份（能否補交依課程規定）。`);
  if (unknown.length) {
    lines.push(`繳交狀態待確認：${unknown.length} 份（校方未提供狀態，不列為已交或未交）：`);
    unknown.slice(0, MAX_UNKNOWN).forEach(({ item }) => lines.push(`• ${homeworkLine(item, now)}`));
    if (unknown.length > MAX_UNKNOWN) lines.push(`另有 ${unknown.length - MAX_UNKNOWN} 份狀態待確認。`);
  }
  if (submitted) lines.push(`校方標示已交：${submitted} 份。`);
  if (window) {
    const later = rows.filter((row) => row.state === 'pending' && Number.isFinite(row.due) && !inWindow(row.due)).length;
    const undated = rows.filter((row) => row.state !== 'submitted' && !Number.isFinite(row.due)).length;
    if (later) lines.push(`這段期間以外還有 ${later} 份待交作業。`);
    if (undated) lines.push(`另有 ${undated} 份未提供截止時間，無法歸入這段期間。`);
  }
  return lines;
}

/** Announcements published in the last 14 days, newest first, each with a short excerpt. */
function announcementSection(digest: TronClassAnnouncementDigest | null, now: number,
  courseIds: Set<number> | null, scope: string): string[] {
  if (!digest) return [TRONCLASS_ASSISTANT_ANNOUNCEMENTS_FAILED];
  const lines: string[] = [];
  if (digest.partial || digest.errors.length > 0) lines.push(TRONCLASS_ASSISTANT_ANNOUNCEMENTS_PARTIAL);
  const since = now - ANNOUNCEMENT_DAYS * DAY_MS;
  const rows = digest.announcements
    .filter((item) => !courseIds || courseIds.has(item.courseId))
    .map((item) => ({ item, published: timestamp(item.publishedAt) }));
  const recent = rows.filter((row) => Number.isFinite(row.published) && row.published >= since)
    .sort((left, right) => right.published - left.published);
  const undated = rows.filter((row) => !Number.isFinite(row.published)).length;
  if (!recent.length) {
    lines.push(`${scope}最近 ${ANNOUNCEMENT_DAYS} 天沒有玩課雲公告。`);
  } else {
    lines.push(`${scope}最近 ${ANNOUNCEMENT_DAYS} 天的玩課雲公告 ${recent.length} 則（由新到舊）：`);
    recent.slice(0, MAX_ANNOUNCEMENTS).forEach(({ item, published }, index) => {
      const title = clean(item.title, 60, '未命名公告');
      lines.push(`${index + 1}. ${title}｜${clean(item.courseName, 40, '未提供課程')}｜${taipeiTime(published, now, false)}`);
      const excerpt = clean(item.content, ANNOUNCEMENT_EXCERPT, '');
      if (excerpt && excerpt !== title) lines.push(`   ${excerpt}`);
    });
    if (recent.length > MAX_ANNOUNCEMENTS) {
      lines.push(`另有 ${recent.length - MAX_ANNOUNCEMENTS} 則公告未列出，可到「玩課雲課務」查看。`);
    }
  }
  if (undated) lines.push(`另有 ${undated} 則公告未提供發布日期，沒有列入。`);
  return lines;
}

function courseSection(snapshot: TronClassSnapshot): string[] {
  if (!snapshot.courses.length) return ['這次沒有讀到玩課雲課程。'];
  const lines = [`這次讀到 ${snapshot.courses.length} 門玩課雲課程：`];
  for (const course of snapshot.courses.slice(0, MAX_COURSES)) {
    const details = [clean(course.semester, 20, ''), clean(course.code, 30, '')].filter(Boolean);
    lines.push(`• ${[clean(course.name, 40, `課程 ${course.id}`), ...details].join(' · ')}`);
  }
  if (snapshot.courses.length > MAX_COURSES) lines.push(`另有 ${snapshot.courses.length - MAX_COURSES} 門課程未列出。`);
  return lines;
}

/**
 * Answer text for a read intent: sections, then the source and fetch time.
 * Homework and courses come from the all-course snapshot, announcements from
 * the announcement digest; a missing source is reported, never shown as empty.
 */
export function formatTronClassAssistantAnswer(intent: Extract<TronClassAssistantIntent, { kind: 'read' }>,
  snapshot: TronClassSnapshot | null, now: number, announcements: TronClassAnnouncementDigest | null = null): string {
  const sections: string[][] = [];
  const usesSnapshot = intent.topics.some((topic) => topic !== 'announcements');
  if (usesSnapshot && snapshot && (snapshot.partial || snapshot.errors.length > 0)) {
    sections.push([intent.topics.includes('homework') ? TRONCLASS_ASSISTANT_PARTIAL : '這次只讀到部分課程資料，以下內容可能不完整。']);
  }
  const known = new Map<number, NamedCourse>();
  for (const course of snapshot?.courses ?? []) known.set(course.id, course);
  for (const item of announcements?.announcements ?? []) {
    if (!known.has(item.courseId)) known.set(item.courseId, { id: item.courseId, name: item.courseName });
  }
  const named = intent.topics.includes('courses') ? [] : namedCourses(intent.question, [...known.values()]);
  const courseIds = named.length ? new Set(named.map((course) => course.id)) : null;
  const names = named.map((course) => clean(course.name, 40, `課程 ${course.id}`)).join('、');
  const subject = named.length ? `「${names}」的玩課雲` : '玩課雲';
  for (const topic of intent.topics) {
    if (topic === 'announcements') {
      sections.push(announcementSection(announcements, now, courseIds, named.length ? `「${names}」` : ''));
    } else if (!snapshot) sections.push([TRONCLASS_ASSISTANT_READ_FAILED]);
    else if (topic === 'homework') sections.push(homeworkSection(snapshot, intent.question, now, courseIds, subject));
    else sections.push(courseSection(snapshot));
  }
  // The older of the sources used is the one the answer can vouch for.
  const fetched = Math.min(...[usesSnapshot ? snapshot?.fetchedAt : null,
    intent.topics.includes('announcements') ? announcements?.fetchedAt : null]
    .map((value) => timestamp(value)).filter(Number.isFinite));
  sections.push([`來源：${TRONCLASS_ASSISTANT_SOURCE} · ` +
    (Number.isFinite(fetched) ? `擷取於 ${taipeiTime(fetched, now)}（台灣時間）` : '擷取時間未提供')]);
  return sections.map((lines) => lines.join('\n')).join('\n\n');
}
