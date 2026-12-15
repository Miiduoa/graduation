/**
 * Personalized cards for the web home page.
 *
 * Pure and deterministic: the caller passes "now" and only the signed-in
 * user's own data. Nothing here fetches, guesses, or widens permissions; a
 * missing, loading or failed source simply contributes no card.
 */
import { SCHOOL_STAFF_SIGN_IN_PATH, schoolWorkLinks } from './accountWork';

/** Status literals mirror the school audit statuses without importing them. */
export type HomeCreditAuditStatus =
  | 'passed' | 'in_progress' | 'missing' | 'waived' | 'failed' | 'unknown';

/**
 * Minimal structural subset of a school credit audit: only what this module
 * reads. A full PuOfficialCreditAudit is assignable to it.
 */
export type HomeCreditAuditSnapshot = {
  partial: boolean;
  summaryAvailability: 'available' | 'unavailable';
  earnedCreditsSubtotal: number | null;
  requiredGraduationCredits: number | null;
  requiredCourses: {
    availability: 'available' | 'empty' | 'unavailable';
    rows: Array<{
      grade: string;
      name: string;
      status: HomeCreditAuditStatus;
    }>;
  };
  graduationConditions: {
    availability: 'available' | 'empty' | 'unavailable';
    rows: Array<{
      name: string;
      status: HomeCreditAuditStatus;
    }>;
  };
};

export type HomeRecommendationKind =
  | 'next-class'
  | 'deadline'
  | 'credit-required'
  | 'credit-general'
  | 'credit-total'
  | 'graduation-condition'
  | 'teaching'
  | 'school-work'
  | 'operator'
  | 'link-school'
  | 'sign-in';

export type HomeRecommendationInput = {
  now: Date;
  signedIn: boolean;
  roles: {
    isPlatformOperator: boolean;
    schoolRole: string | null;
    campusRole: string | null;
    teachingCourseCount: number;
    studyingCourseCount: number;
    appealsAssigned: boolean;
    /** Existing operator workbench route; the card is skipped without it. */
    operatorHref?: string | null;
    /** Existing teaching route; defaults to '/teacher'. */
    teacherHref?: string | null;
    /** Existing school administration route; the card is skipped without it. */
    schoolWorkHref?: string | null;
  };
  school: { linked: boolean; schoolId: string | null; connectHref?: string | null };
  /** Display-only; may be null. */
  affiliation: { department: string | null; grade: string | null } | null;
  nextClass: {
    title: string;
    startAt: string;
    endAt?: string | null;
    location?: string | null;
    href?: string | null;
  } | null;
  todos: Array<{
    id: string;
    title: string;
    dueAt: string | null;
    href?: string | null;
    courseName?: string | null;
  }>;
  todosStatus: 'ready' | 'loading' | 'error' | 'unavailable';
  creditAudit: HomeCreditAuditSnapshot | null;
  creditAuditStatus: 'ready' | 'loading' | 'error' | 'unavailable' | 'needs-login';
};

export type HomeRecommendation = {
  id: string;
  kind: HomeRecommendationKind;
  title: string;
  detail: string;
  reason: string;
  href: string;
  actionLabel: string;
  priority: number;
  tone: 'urgent' | 'normal' | 'calm';
  /**
   * Optional hand-off to the assistant. Never embeds names, IDs, grades or
   * to-do titles: the assistant reads the user's own data itself.
   */
  assistantPrompt?: string;
};

export const HOME_RECOMMENDATION_LIMIT = 5;

/** Short row labels shown beside each card. */
export const HOME_RECOMMENDATION_LABELS: Record<HomeRecommendationKind, string> = {
  'next-class': '課表',
  deadline: '截止',
  'credit-required': '學分',
  'credit-general': '學分',
  'credit-total': '學分',
  'graduation-condition': '畢業',
  teaching: '授課',
  'school-work': '校務',
  operator: '平台',
  'link-school': '開始使用',
  'sign-in': '開始使用',
};

const DEADLINE_PROMPT = '幫我排這週要交的作業，先做最趕的';
const CREDIT_PROMPT = '依我學校的成績審查，下學期怎麼排課補齊缺的學分？';
const TEACHING_PROMPT = '整理我授課課程裡還沒批改的作業';
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const TAIPEI_OFFSET = 8 * HOUR;
const CREDIT_HREF = '/credit-planner';
const SIGN_IN_HREF = '/login?returnUrl=%2F';
const ASSIGNMENTS_HREF = '/assignments';
const WEEKDAYS = '日一二三四五六';
const OPEN_STATUS: ReadonlySet<HomeCreditAuditStatus> = new Set(['missing', 'failed']);

const pad = (value: number) => String(value).padStart(2, '0');

function instant(value: string | null | undefined): number | null {
  if (!value) return null;
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : null;
}

/** Asia/Taipei has no daylight saving, so a fixed offset is exact. */
function taipeiClock(ms: number): string {
  const d = new Date(ms + TAIPEI_OFFSET);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** "12/17（四）23:59" in Asia/Taipei. */
function taipeiDueDate(ms: number): string {
  const d = new Date(ms + TAIPEI_OFFSET);
  return `${d.getUTCMonth() + 1}/${d.getUTCDate()}（${WEEKDAYS[d.getUTCDay()]}）${taipeiClock(ms)}`;
}

function taipeiDayIndex(ms: number): number {
  return Math.floor((ms + TAIPEI_OFFSET) / DAY);
}

/** "今天 18:00" / "明天 09:00" / "後天 23:59", otherwise "12/18（五）18:00". */
function dueWhen(at: number, nowMs: number): string {
  const word = ['今天', '明天', '後天'][taipeiDayIndex(at) - taipeiDayIndex(nowMs)];
  return word ? `${word} ${taipeiClock(at)}` : taipeiDueDate(at);
}

function formatCredits(value: number): string {
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, '');
}

const CHINESE_GRADE: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7 };

/** Reads "3", "大三", "三年級" as 3; anything else stays unknown. */
export function gradeNumber(value: string | null | undefined): number | null {
  if (!value) return null;
  const text = value.normalize('NFKC');
  const digits = text.match(/\d+/);
  if (digits) {
    const n = Number(digits[0]);
    return n >= 1 && n <= 7 ? n : null;
  }
  for (const ch of text) if (CHINESE_GRADE[ch]) return CHINESE_GRADE[ch];
  return null;
}

function compare(a: HomeRecommendation, b: HomeRecommendation): number {
  if (b.priority !== a.priority) return b.priority - a.priority;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/**
 * One summary card for the coming week's deadlines. Today already lists every
 * to-do by title, so the card only counts them and dates the nearest one; it
 * never repeats a to-do title or course name.
 */
function deadlineCard(input: HomeRecommendationInput, nowMs: number): HomeRecommendation | null {
  if (input.todosStatus !== 'ready') return null;
  const seen = new Set<string>();
  const due: Array<{ id: string; at: number; href: string | null }> = [];
  for (const todo of input.todos) {
    const at = instant(todo.dueAt);
    if (at === null || at <= nowMs || at - nowMs > 7 * DAY) continue;
    if (!todo.title.trim() || seen.has(todo.id)) continue;
    seen.add(todo.id);
    due.push({ id: todo.id, at, href: todo.href?.trim() || null });
  }
  if (!due.length) return null;
  due.sort((a, b) => a.at - b.at || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  const first = due[0];
  const urgent = first.at - nowMs <= 72 * HOUR;
  const within48 = due.filter((item) => item.at - nowMs <= 48 * HOUR).length;
  return {
    id: 'deadline',
    kind: 'deadline',
    title: within48 ? `有 ${within48} 份作業 48 小時內要交` : `這週有 ${due.length} 份作業要交`,
    detail: `最近一份：${taipeiDueDate(first.at)} 截止`,
    reason: `最近一份作業${dueWhen(first.at, nowMs)} 截止`,
    href: first.href || ASSIGNMENTS_HREF,
    actionLabel: first.href ? '前往繳交' : '查看作業',
    priority: urgent ? 90 : 60,
    tone: urgent ? 'urgent' : 'normal',
    assistantPrompt: DEADLINE_PROMPT,
  };
}

function nextClassCard(input: HomeRecommendationInput, nowMs: number): HomeRecommendation | null {
  const next = input.nextClass;
  if (!next || !next.title.trim()) return null;
  const start = instant(next.startAt);
  if (start === null) return null;
  const end = instant(next.endAt);
  const ongoing = start <= nowMs && end !== null && end > nowMs;
  const upcoming = start > nowMs && start - nowMs <= 12 * HOUR;
  if (!ongoing && !upcoming) return null;
  const time = end !== null && end > start
    ? `${taipeiClock(start)}–${taipeiClock(end)}` : taipeiClock(start);
  return {
    id: 'next-class',
    kind: 'next-class',
    title: next.title.trim(),
    detail: [time, next.location?.trim()].filter(Boolean).join(' · '),
    reason: ongoing && end !== null
      ? `這堂課正在上，${taipeiClock(end)} 下課`
      : `你的課表下一堂 ${taipeiClock(start)} 開始`,
    href: next.href || '/timetable',
    actionLabel: '查看課表',
    priority: ongoing || start - nowMs <= 2 * HOUR ? 85 : 70,
    tone: 'normal',
  };
}

function creditCards(input: HomeRecommendationInput): HomeRecommendation[] {
  const { roles } = input;
  const studentish = roles.studyingCourseCount > 0 || roles.teachingCourseCount === 0;
  const audit = input.creditAuditStatus === 'ready' ? input.creditAudit : null;
  if (!studentish || !audit || audit.summaryAvailability !== 'available') return [];
  const partial = audit.partial ? '（部分資料）' : '';
  const cards: HomeRecommendation[] = [];

  if (audit.requiredCourses.availability === 'available') {
    const open = audit.requiredCourses.rows.filter((row) => OPEN_STATUS.has(row.status));
    if (open.length) {
      const names = open.slice(0, 3).map((row) => row.name.trim());
      const userGrade = gradeNumber(input.affiliation?.grade);
      const dueCount = userGrade === null ? 0 : open.filter((row) => {
        const g = gradeNumber(row.grade);
        return g !== null && g <= userGrade;
      }).length;
      const due = dueCount > 0;
      cards.push({
        id: 'credit-required',
        kind: 'credit-required',
        title: '必修還沒修完',
        detail: `共 ${open.length} 門：${names.join('、')}${open.length > 3 ? '…' : ''}${partial}`,
        reason: due
          ? `你這個年級該修的必修還有 ${dueCount} 門沒修`
          : `學校的成績審查顯示還有 ${open.length} 門必修沒修`,
        href: CREDIT_HREF,
        actionLabel: '查看學分規劃',
        priority: due ? 80 : 50,
        tone: due ? 'urgent' : 'normal',
        assistantPrompt: CREDIT_PROMPT,
      });
    }
  }

  const earned = audit.earnedCreditsSubtotal;
  const required = audit.requiredGraduationCredits;
  if (earned !== null && required !== null && earned < required) {
    cards.push({
      id: 'credit-total',
      kind: 'credit-total',
      title: `還差 ${formatCredits(required - earned)} 學分`,
      detail: `${formatCredits(earned)} / ${formatCredits(required)} 學分${partial}`,
      reason: `學校的成績審查：已修 ${formatCredits(earned)}，畢業要 ${formatCredits(required)} 學分`,
      href: CREDIT_HREF,
      actionLabel: '查看學分規劃',
      priority: 45,
      tone: 'normal',
      assistantPrompt: CREDIT_PROMPT,
    });
  }

  if (audit.graduationConditions.availability === 'available') {
    const open = audit.graduationConditions.rows.filter((row) => OPEN_STATUS.has(row.status));
    if (open.length) {
      const names = open.slice(0, 3).map((row) => row.name.trim());
      cards.push({
        id: 'graduation-condition',
        kind: 'graduation-condition',
        title: '畢業條件還沒完成',
        detail: `${names.join('、')}${open.length > 3 ? '…' : ''}${partial}`,
        reason: `學校的成績審查有 ${open.length} 項畢業條件未完成`,
        href: CREDIT_HREF,
        actionLabel: '查看學分規劃',
        priority: 40,
        tone: 'normal',
        assistantPrompt: CREDIT_PROMPT,
      });
    }
  }
  return cards;
}

export function rankHomeRecommendations(input: HomeRecommendationInput): HomeRecommendation[] {
  const nowMs = input.now.getTime();
  if (!Number.isFinite(nowMs)) return [];
  if (!input.signedIn) {
    return [{
      id: 'sign-in',
      kind: 'sign-in',
      title: '登入後依你的身分推薦',
      detail: '課表、作業與學分會依你的身分整理在這裡。',
      reason: '你目前還沒登入',
      href: SIGN_IN_HREF,
      actionLabel: '登入',
      priority: 100,
      tone: 'calm',
    }];
  }

  const { roles } = input;
  const cards: HomeRecommendation[] = [];

  if (!input.school.linked) {
    cards.push({
      id: 'link-school',
      kind: 'link-school',
      title: '連結學校帳號',
      detail: '課表、學分、作業會自動帶進來',
      reason: '你的帳號還沒連結學校',
      href: input.school.connectHref || SCHOOL_STAFF_SIGN_IN_PATH,
      actionLabel: '開始連結',
      priority: 95,
      tone: 'calm',
    });
  }

  const nextClass = nextClassCard(input, nowMs);
  if (nextClass) cards.push(nextClass);
  const deadline = deadlineCard(input, nowMs);
  if (deadline) cards.push(deadline);
  cards.push(...creditCards(input));

  if (roles.teachingCourseCount > 0) {
    cards.push({
      id: 'teaching',
      kind: 'teaching',
      title: '批改與成績',
      detail: `${roles.teachingCourseCount} 門授課課程`,
      reason: `你在 ${roles.teachingCourseCount} 門課是授課老師`,
      href: roles.teacherHref || '/teacher',
      actionLabel: '開始批改',
      priority: 55,
      tone: 'normal',
      assistantPrompt: TEACHING_PROMPT,
    });
  }

  const links = schoolWorkLinks(roles.schoolRole, { appealsAssigned: roles.appealsAssigned });
  if (links.length && roles.schoolWorkHref) {
    cards.push({
      id: 'school-work',
      kind: 'school-work',
      title: '校方工作',
      detail: links.map((link) => link.label).join('、'),
      reason: `你的校方身分可處理 ${links.length} 項工作`,
      href: roles.schoolWorkHref,
      actionLabel: `開啟${links[0].label}`,
      priority: 52,
      tone: 'normal',
    });
  }

  if (roles.isPlatformOperator && roles.operatorHref) {
    cards.push({
      id: 'operator',
      kind: 'operator',
      title: '平台管理',
      detail: '審核學校、店家資格與檢舉',
      reason: '你的帳號有平台管理權限',
      href: roles.operatorHref,
      actionLabel: '開啟平台管理',
      priority: 58,
      tone: 'calm',
    });
  }

  return cards.sort(compare).slice(0, HOME_RECOMMENDATION_LIMIT);
}
