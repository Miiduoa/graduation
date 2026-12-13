import type { TronClassAgentReply } from '../../tronClassAgentTypes';
import { schoolCourseHref } from '../../schoolCourseRoutes';
import { fail } from './contracts';

/** The student's own words for the school LMS. */
export const TRONCLASS_WORDS = /(玩課雲|tron ?class|wow ?class|創課)/iu;

export const TRONCLASS_AREAS = ['courses', 'homework', 'announcements', 'materials'] as const;
export type TronClassArea = (typeof TRONCLASS_AREAS)[number];
export type TronClassOverviewArgs = { area: TronClassArea; pendingOnly?: boolean; course?: string };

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
  if (Object.keys(a).some(key => !['area', 'pendingOnly', 'course'].includes(key))) return fail();
  if (!TRONCLASS_AREAS.includes(a.area as TronClassArea)) return fail();
  if (a.pendingOnly !== undefined && typeof a.pendingOnly !== 'boolean') return fail();
  if (a.course !== undefined && (typeof a.course !== 'string' || !a.course.trim() || a.course.length > 60)) return fail();
  return {
    area: a.area as TronClassArea,
    ...(a.pendingOnly === true && a.area === 'homework' ? { pendingOnly: true } : {}),
    ...(typeof a.course === 'string' ? { course: a.course.trim() } : {}),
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
  courses?: { id: number; name: string }[];
  homework?: { id: number; title: string; course: string; deadline: string; status: '已繳交' | '尚未繳交' | '未確認'; href: string }[];
  announcements?: { id: string | number; title: string; course: string; href: string }[];
  materials?: { id: string | number; title: string; course: string; href: string }[];
  more?: number;
  /** The student has not connected TronClass or has not allowed the assistant to read it. */
  unavailable?: 'not_connected' | 'permission_required';
};

const courseHref = (courseId: number | null, tab: 'homework' | 'announcements' | 'materials', homeworkId?: number) =>
  courseId === null ? '/tronclass' : schoolCourseHref(courseId, { tab, ...(homeworkId !== undefined ? { homeworkId } : {}) });

/** Compact, bounded data for the model; school text stays data. */
export function compactTronClassReply(reply: TronClassAgentReply, args: TronClassOverviewArgs): TronClassOverview {
  const snapshot = reply.snapshot;
  const base: TronClassOverview = { source: 'tronclass', area: args.area, href: '/tronclass',
    partial: !snapshot || snapshot.partial || snapshot.errors.length > 0 };
  if (!snapshot) return base;
  const wanted = args.course ? fold(args.course) : '';
  const matches = (name: string) => !wanted || fold(name).includes(wanted) || wanted.includes(fold(name));
  const take = <T,>(items: T[]) => {
    if (items.length > LIMIT) base.more = items.length - LIMIT;
    return items.slice(0, LIMIT);
  };
  if (args.area === 'courses')
    base.courses = take(snapshot.courses.filter(course => matches(course.name))
      .map(course => ({ id: course.id, name: clip(course.name, 60) })));
  if (args.area === 'homework')
    base.homework = take(snapshot.homework
      .filter(item => matches(item.courseName) && (!args.pendingOnly || item.submitted !== true))
      .map(item => ({ id: item.id, title: clip(item.title), course: clip(item.courseName, 60), deadline: clip(item.deadlineLabel, 40),
        status: item.submitted === true ? '已繳交' as const : item.submitted === false ? '尚未繳交' as const : '未確認' as const,
        href: courseHref(item.courseId, 'homework', item.id) })));
  if (args.area === 'announcements')
    base.announcements = take(snapshot.announcements.filter(item => matches(item.courseName))
      .map(item => ({ id: item.id, title: clip(item.title), course: clip(item.courseName, 60),
        href: courseHref(item.courseId, 'announcements') })));
  if (args.area === 'materials')
    base.materials = take(snapshot.materials.filter(item => matches(item.courseName))
      .map(item => ({ id: item.id, title: clip(item.title), course: clip(item.courseName, 60),
        href: courseHref(item.courseId, 'materials') })));
  return base;
}

/**
 * Exams, quizzes, questionnaires and roll call are the student's own work.
 * The assistant finds them, reminds and opens the page; it never answers,
 * fills in or checks in on the student's behalf.
 */
const RESTRICTED_ITEM = /(期中考|期末考|考試|小考|測驗|測試卷|問卷|點名|簽到|打卡出席|代考|代簽|代點|代填|quiz|exam|questionnaire|survey|check-?in|roll ?call)/iu;
const PROXY_WORD = /(代考|代簽|代點|代填|代寫)/u;
const ON_BEHALF = /(幫我|替我|代我|幫忙|代為|代替我|自動)/u;
/** Write, fill or submit the restricted item itself. 做／完成 stay out: they also mean 複習計畫 and 考試準備. */
const WRITE_OR_SUBMIT = /(寫|填|答|作答|交|送出|提交)/u;
const TAKE_EXAM = /考/u;
/** Finding, reminding and planning stay with the assistant. Deadline, grade and time words are not in this list.
 * 查詢／查看／查一下 (and 查 not inside 調查／檢查); never a bare 查 that matches 調查. */
const QUERY = /(查詢|查看|查一下|(?<![調檢])查)/u;
const SUPPORTING_INTENT = /(查詢|查看|查一下|(?<![調檢])查|讀書|複習|範圍|準備|提醒|紀錄|在哪|哪裡|安排|排進|行事曆)/u;
const ATTENDANCE = /(點名|簽到|打卡出席|check-?in|roll ?call|代簽|代點)/iu;

export type RestrictedTronClassRequest = { page: 'tronclass' | 'tronclass-attendance'; kind: 'attendance' | 'assessment' };

function restrictedPage(text: string): RestrictedTronClassRequest {
  return ATTENDANCE.test(text)
    ? { page: 'tronclass-attendance', kind: 'attendance' }
    : { page: 'tronclass', kind: 'assessment' };
}

export function restrictedTronClassRequest(question: string): RestrictedTronClassRequest | null {
  const text = question.normalize('NFKC');
  if (PROXY_WORD.test(text)) return restrictedPage(text);
  const item = RESTRICTED_ITEM.exec(text);
  if (!item || !ON_BEHALF.test(text)) return null;
  const rest = text.replace(item[0], '');
  // Write／fill／attend／take-exam on behalf wins over any supporting word.
  const doItForMe = WRITE_OR_SUBMIT.test(rest) || TAKE_EXAM.test(rest)
    || ((ATTENDANCE.test(item[0]) || ATTENDANCE.test(rest)) && !QUERY.test(text));
  if (doItForMe) return restrictedPage(text);
  if (SUPPORTING_INTENT.test(text)) return null;
  return restrictedPage(text);
}

export function restrictedTronClassAnswer(request: RestrictedTronClassRequest): string {
  return request.kind === 'attendance'
    ? '點名要你本人在現場完成，我不能代簽。已幫你準備好點名頁。'
    : '考試、測驗和問卷要你本人作答，我不能代做。已幫你準備好玩課雲頁面，也可以問我截止時間。';
}
