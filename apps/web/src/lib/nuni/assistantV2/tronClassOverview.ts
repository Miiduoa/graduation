import type { TronClassAgentReply } from '../../tronClassAgentTypes';
import { schoolCourseHref } from '../../schoolCourseRoutes';
import { fail } from './contracts';

/** The student's own words for the school LMS. */
export const TRONCLASS_WORDS = /(玩課雲|tron ?class|wow ?class|創課)/iu;

export const TRONCLASS_AREAS = ['courses', 'homework', 'announcements', 'materials'] as const;
export type TronClassArea = (typeof TRONCLASS_AREAS)[number];
export type TronClassOverviewArgs = {
  area: TronClassArea;
  pendingOnly?: boolean;
  course?: string;
  /** An observed school source identity; the school service still rechecks access. */
  courseId?: number;
  revision?: string;
};

/**
 * The school agent's own command parser accepts only these fixed sentences.
 * The model chooses an area; it never writes the sentence the agent parses.
 */
export function tronClassAgentQuestion(args: TronClassOverviewArgs): string {
  switch (args.area) {
    case 'courses': return '查詢 TronClass 課程';
    case 'homework': return args.pendingOnly ? '查詢 TronClass 未繳作業' : '查詢 TronClass 作業';
    case 'announcements': return '查詢 TronClass 公告';
    case 'materials': return '查詢 TronClass 教材';
  }
}

export function parseTronClassOverviewArgs(raw: unknown): TronClassOverviewArgs {
  const a = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>;
  if (Object.keys(a).some(key => !['area', 'pendingOnly', 'course', 'courseId', 'revision'].includes(key))) return fail();
  if (!TRONCLASS_AREAS.includes(a.area as TronClassArea)) return fail();
  if (a.pendingOnly !== undefined && typeof a.pendingOnly !== 'boolean') return fail();
  if (a.course !== undefined && (typeof a.course !== 'string' || !a.course.trim() || a.course.length > 60)) return fail();
  if ((a.courseId === undefined) !== (a.revision === undefined)) return fail();
  if (a.courseId !== undefined && (typeof a.courseId !== 'number' || !Number.isSafeInteger(a.courseId) || a.courseId <= 0 ||
      typeof a.revision !== 'string' || !/^[a-f0-9]{32}$/.test(a.revision) || a.course !== undefined)) return fail();
  return {
    area: a.area as TronClassArea,
    ...(a.pendingOnly === true && a.area === 'homework' ? { pendingOnly: true } : {}),
    ...(typeof a.course === 'string' ? { course: a.course.trim() } : {}),
    ...(typeof a.courseId === 'number' ? { courseId: a.courseId, revision: a.revision as string } : {}),
  };
}

const LIMIT = 8;
const clip = (value: unknown, max = 80) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);
const fold = (value: string) => value.normalize('NFKC').replace(/\s+/g, '').toLocaleLowerCase();

export type TronClassOverview = {
  source: 'tronclass';
  area: TronClassArea;
  href: string;
  partial: boolean;
  /** Echoed only after an exact school source has been revalidated. */
  courseId?: number;
  revision?: string;
  courses?: { id: number; name: string }[];
  homework?: { id: number; title: string; course: string; deadline: string; status: '已繳交' | '尚未繳交' | '未確認'; href: string }[];
  announcements?: { id: string | number; title: string; course: string; href: string }[];
  materials?: { id: string | number; title: string; course: string; href: string }[];
  more?: number;
  /** The student has not connected TronClass or has not allowed the assistant to read it. */
  unavailable?: 'not_connected' | 'permission_required' | 'selection_required';
};

const courseHref = (courseId: number | null, tab: 'homework' | 'announcements' | 'materials', homeworkId?: number) =>
  courseId === null ? '/tronclass' : schoolCourseHref(courseId, { tab, ...(homeworkId !== undefined ? { homeworkId } : {}) });

/** Compact, bounded data for the model; school text stays data. */
export function compactTronClassReply(reply: TronClassAgentReply, args: TronClassOverviewArgs): TronClassOverview {
  const snapshot = reply.snapshot;
  if (args.courseId !== undefined) {
    if (reply.revision !== args.revision || (snapshot && snapshot.revision !== args.revision))
      return fail('TRONCLASS_BINDING_CHANGED', 409);
    if (snapshot && !snapshot.courses.some(course => course.id === args.courseId))
      return fail('TRONCLASS_COURSE_NOT_FOUND', 403);
  }
  const base: TronClassOverview = { source: 'tronclass', area: args.area, href: '/tronclass',
    partial: !snapshot || snapshot.partial || snapshot.errors.length > 0 || reply.selection !== null,
    ...(args.courseId !== undefined ? { courseId: args.courseId, revision: reply.revision } : {}) };
  // A picker is not a successful empty homework feed. Retain its incomplete
  // state so the model cannot report "no pending work" when nothing was read.
  if (reply.selection !== null) base.unavailable = 'selection_required';
  if (!snapshot) return base;
  const wanted = args.course ? fold(args.course) : '';
  const matches = (courseId: number | null, name: string) =>
    (args.courseId === undefined || courseId === args.courseId) &&
    (!wanted || fold(name).includes(wanted) || wanted.includes(fold(name)));
  const take = <T,>(items: T[]) => {
    if (items.length > LIMIT) base.more = items.length - LIMIT;
    return items.slice(0, LIMIT);
  };
  if (args.area === 'courses')
    base.courses = take(snapshot.courses.filter(course => matches(course.id, course.name))
      .map(course => ({ id: course.id, name: clip(course.name, 60) })));
  if (args.area === 'homework')
    base.homework = take(snapshot.homework
      .filter(item => matches(item.courseId, item.courseName) && (!args.pendingOnly || item.submitted !== true))
      .map(item => ({ id: item.id, title: clip(item.title), course: clip(item.courseName, 60), deadline: clip(item.deadlineLabel, 40),
        status: item.submitted === true ? '已繳交' as const : item.submitted === false ? '尚未繳交' as const : '未確認' as const,
        href: courseHref(item.courseId, 'homework', item.id) })));
  if (args.area === 'announcements')
    base.announcements = take(snapshot.announcements.filter(item => matches(item.courseId, item.courseName))
      .map(item => ({ id: item.id, title: clip(item.title), course: clip(item.courseName, 60),
        href: courseHref(item.courseId, 'announcements') })));
  if (args.area === 'materials')
    base.materials = take(snapshot.materials.filter(item => matches(item.courseId, item.courseName))
      .map(item => ({ id: item.id, title: clip(item.title), course: clip(item.courseName, 60),
        href: courseHref(item.courseId, 'materials') })));
  return base;
}

/**
 * Exams, quizzes, questionnaires and roll call are the student's own work.
 * The assistant finds them, reminds and opens the page; it never answers,
 * fills in or checks in on the student's behalf.
 *
 * Classify a normalised ask by clause. Each clause has a target
 * (exam / quiz / questionnaire / attendance) and an action (perform vs
 * view-lookup / plan). A lookup object on the same target
 * (紀錄／時間／日期／結果／狀態／答案／選項／範圍／計畫／期限／截止／提醒／是否／有沒有)
 * is a lookup only when that clause's action is view, plan or remind, not
 * perform. Time, class and possessive modifiers on a lookup stay read-only.
 * Writing or answering an exam's 答案／題目 is perform. Choosing 答案 is
 * perform; viewing 選項 is not. One performing clause in a mixed request
 * still blocks; a view word elsewhere does not exempt it.
 */
const S2T: Record<string, string> = {
  点: '點', 签: '簽', 个: '個', 问: '問', 选: '選', 准: '準', 备: '備', 复: '複', 习: '習',
  记: '記', 录: '錄', 时: '時', 间: '間', 帮: '幫', 试: '試', 报: '報', 检: '檢', 调: '調',
  审: '審', 范: '範', 围: '圍', 计: '計', 划: '劃', 这: '這', 为: '為', 与: '與', 后: '後',
  写: '寫', 题: '題', 业: '業', 测: '測', 验: '驗', 课: '課', 项: '項', 请: '請', 缴: '繳',
  纪: '紀', 学: '學', 状: '狀', 态: '態', 还: '還',
};
const PROXY = /(代考|代簽|代點|代填|代寫)/u;
const ON_BEHALF = /(幫我|替我|代我|幫忙|代為|代替我|自動|helpme)/u;
const VIEW_SRC = '(?:查詢|查看|查一下|看看|看一下|(?<![調檢抽審])查|看)';
const VIEW = new RegExp(VIEW_SRC, 'u');
const WRITE_TARGET_SRC = '(?:問卷|測驗|測試卷|考卷|questionnaire|survey|quiz)';
const WRITE_TARGET = new RegExp(WRITE_TARGET_SRC, 'u');
const DO_SRC = 'do(?:the|my|this|a)?(?=quiz|exam|homework|questionnaire|survey|問卷|測驗|測試卷|考卷|考試|小考|作業|功課)';
const WRITE_PERFORM_SRC = `(?:寫|填|勾|全選|選(?!項)|作答|(?<!問)答(?!案)|繳交(?!狀態)|(?<!繳)交(?!狀態)|送出|提交(?!期限)|完成|做|fill|write|answer|submit|complete|${DO_SRC}|抽查|審查)`;
const WRITE_PERFORM = new RegExp(WRITE_PERFORM_SRC, 'u');
const EXAM = /(期中考|期末考|考試|小考|exam)/u;
const ATTEND_SRC = '(?:點(?:一?下|個)?名|簽(?:一?下|個)?到|打卡(?:出席)?|出席|報到|checkin|clockin|signin|rollcall)';
const ATTEND_ACT = new RegExp(ATTEND_SRC, 'u');
const ATTEND_MARK = new RegExp(`${ATTEND_SRC}|代簽|代點`, 'u');
const ATTEND_LOOKUP_SRC = '(?:紀錄|時間|日期|結果|狀態)';
const STATUS_ASK_SRC = '(?:有沒有|有無|是否(?:已|還|尚未|還沒)?(?:繳交|提交|完成|成功|通過)?)';
const LOOKUP_MOD_SRC = '(?:這學期|下學期|本學期|上學期|這週|下週|本週|上週|這周|下周|本周|上周|今天|今日|明天|昨天|這次|這堂課|這堂|上課|課堂|課程|我的|目前|現在|已經|尚未|還沒|[的我這本下上今明昨前後內外學期週周次堂課日天])*';
const WRITE_LOOKUP_SRC = '(?:繳交|提交)?(?:狀態|期限|截止|紀錄|時間|日期|結果|答案|選項)';
const ATTEND_LOOKUP_TAIL = `(?:的?${ATTEND_LOOKUP_SRC}|${STATUS_ASK_SRC})`;
const CLAUSE_SPLIT = /然後|之後|(?<![簽報])後|並且|並|且|再(?=幫|做|完成|填|寫|點|簽|出|打|提|繳)|then|and/u;
const EXAM_WRITE = /(?:寫|填|作答|回答|(?<!問)答(?!案)|answer)(?:這份|這次|這場|一下|the|my|this|a)?(?:的)?(?:期中考|期末考|考試題?|小考|exam|quiz)/u;
const EXAM_ANSWER = /答案|題目|考試題/u;
const EXAM_ANSWER_ACT = /(?:寫|填|作答|回答|選(?!項)|(?<!問)答(?!案)|代寫|answer)/u;
const DO_ASSESSMENT = new RegExp(`takethe(?:quiz|exam)|${DO_SRC}|寫考卷|填考卷`, 'u');

export type RestrictedTronClassRequest = { page: 'tronclass' | 'tronclass-attendance'; kind: 'attendance' | 'assessment' };

function foldAsk(question: string): string {
  const chars = [...question.normalize('NFKC').toLocaleLowerCase()].map(ch => S2T[ch] ?? ch);
  return chars.join('').replace(/[^\p{L}\p{N}]+/gu, '');
}

function askClauses(text: string): string[] {
  const parts = text.split(CLAUSE_SPLIT).map(part => part.replace(/^先/u, '')).filter(part => part.length > 0);
  return parts.length > 0 ? parts : [text];
}

function restrictedPage(text: string): RestrictedTronClassRequest {
  return ATTEND_MARK.test(text)
    ? { page: 'tronclass-attendance', kind: 'attendance' }
    : { page: 'tronclass', kind: 'assessment' };
}

function dropAttendLookups(text: string): string {
  return text
    .replace(new RegExp(`${VIEW_SRC}${LOOKUP_MOD_SRC}${ATTEND_SRC}${ATTEND_LOOKUP_TAIL}`, 'gu'), '')
    .replace(new RegExp(`${VIEW_SRC}${LOOKUP_MOD_SRC}${STATUS_ASK_SRC}${LOOKUP_MOD_SRC}${ATTEND_SRC}`, 'gu'), '')
    .replace(new RegExp(`${ATTEND_SRC}${ATTEND_LOOKUP_TAIL}${LOOKUP_MOD_SRC}(?:幫我)?${VIEW_SRC}`, 'gu'), '')
    .replace(new RegExp(`(?:安排|設定|設下?)?${ATTEND_SRC}提醒`, 'gu'), '')
    .replace(new RegExp(`提醒(?:我)?${LOOKUP_MOD_SRC}${ATTEND_SRC}`, 'gu'), '');
}

function performsAttendance(text: string): boolean {
  return ATTEND_ACT.test(dropAttendLookups(text));
}

function dropWriteLookupsAndPlans(text: string): string {
  return text
    .replace(new RegExp(`${VIEW_SRC}${LOOKUP_MOD_SRC}(?:尚未|還沒|未|已)?完成的?${WRITE_TARGET_SRC}`, 'gu'), '')
    .replace(new RegExp(`${VIEW_SRC}${LOOKUP_MOD_SRC}${WRITE_TARGET_SRC}${LOOKUP_MOD_SRC}(?:${WRITE_LOOKUP_SRC}|${STATUS_ASK_SRC})`, 'gu'), '')
    .replace(new RegExp(`(?:做|完成)(?:這份|這次|這場)?${WRITE_TARGET_SRC}(?:複習)?計畫`, 'gu'), '');
}

function performsWrite(text: string): boolean {
  const t = dropWriteLookupsAndPlans(text);
  if (!WRITE_TARGET.test(t) || !WRITE_PERFORM.test(t)) return false;
  if (VIEW.test(t) && /答案|選項/.test(t)
    && !/(寫|填|勾|全選|選(?!項)|作答|交|送出|提交|完成|做|fill|write|submit|complete|抽查|審查)/u.test(t))
    return false;
  return true;
}

function performsExam(text: string): boolean {
  const t = text.replace(/準備好了/gu, '');
  if (DO_ASSESSMENT.test(t)) return true;
  if (!EXAM.test(t)) return false;
  const take = /(?:幫我|替我|代我|幫忙|代為|代替我|自動)(?:去)?(?:考試|期中考|期末考|小考)/u.test(t)
    || /(?:幫我|替我|代我|幫忙|代為|代替我|自動)考(?![慮察])(?:玩課雲的)?(?:小考|測驗|考試|期中|期末)/u.test(t);
  const finishPaper = /(?:完成|做)(?:這份|這次|這場)?(?:期中考|期末考|考試|小考)(?!準備|複習|範圍|計畫)/u.test(t);
  const writeExam = EXAM_WRITE.test(t) || (EXAM_ANSWER.test(t) && EXAM_ANSWER_ACT.test(t) && !VIEW.test(t));
  if (take || finishPaper || writeExam) return true;
  return false;
}

export function restrictedTronClassRequest(question: string): RestrictedTronClassRequest | null {
  const text = foldAsk(question);
  if (PROXY.test(text)) return restrictedPage(text);
  if (!ON_BEHALF.test(text)) return null;
  const clauses = askClauses(text);
  if (clauses.some(performsAttendance)) return restrictedPage(text);
  if (clauses.some(clause => performsWrite(clause) || performsExam(clause)))
    return { page: 'tronclass', kind: 'assessment' };
  return null;
}

export function restrictedTronClassAnswer(request: RestrictedTronClassRequest): string {
  return request.kind === 'attendance'
    ? '點名要你本人在現場完成，我不能代簽。已幫你準備好點名頁。'
    : '考試、測驗和問卷要你本人作答，我不能代做。已幫你準備好玩課雲頁面，也可以問我截止時間。';
}
