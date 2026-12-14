import { tronClassListedOriginOf } from './tronClassLoginSchools';

/** School-confirmed receipt metadata only; never questions, answers or hidden grades. */
export type TronClassExamReceipt = {
  id: number;
  submittedAt: string;
  method: 'time-limit' | 'unknown';
};

/** One exam or practice quiz as TronClass reports it for the bound student. */
export type TronClassExamItem = {
  id: number;
  courseId: number;
  courseName: string;
  title: string;
  kind: 'exam' | 'practice' | 'unknown';
  opensAt: string | null;
  closesAt: string | null;
  /** From the source's own started/closed flags; times alone never decide it. */
  window: 'upcoming' | 'open' | 'closed' | 'unknown';
  attempted: boolean | null;
  attempts: number | null;
  /** The student's own score as text. Null unless scoreStatus is "available". */
  score: string | null;
  scoreStatus: 'available' | 'unpublished' | 'none' | 'unread';
  href: string;
  /** Undefined on older servers; null means confirmation was unavailable. */
  receipts?: TronClassExamReceipt[] | null;
};

/** Read-only exam list for one course. nuni never starts or submits an attempt. */
export type TronClassCourseExams = {
  kind: 'course-exams';
  revision: string;
  fetchedAt: string;
  courseId: number;
  exams: TronClassExamItem[];
  /** True when some scores could not be read; the exam list itself is complete. */
  partial: boolean;
};

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max;
const only = (value: Record<string, unknown>, keys: string[]): boolean =>
  Object.keys(value).every((key) => keys.includes(key));
const instant = (value: unknown): value is string =>
  typeof value === 'string' && value.length === 24 && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;
const positive = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

const KINDS = ['exam', 'practice', 'unknown'];
const WINDOWS = ['upcoming', 'open', 'closed', 'unknown'];
const SCORE_STATES = ['available', 'unpublished', 'none', 'unread'];

/**
 * Shared Web/native decoder. Rows are copied field by field, so an unexpected
 * source field, another course's exam or an unpublished score cannot pass.
 */
export function decodeTronClassCourseExams(value: unknown, courseId: number): TronClassCourseExams | null {
  if (!record(value) || !only(value, ['kind', 'revision', 'fetchedAt', 'courseId', 'exams', 'partial']) ||
    value.kind !== 'course-exams' || typeof value.revision !== 'string' || !/^[a-f0-9]{32}$/.test(value.revision) ||
    !instant(value.fetchedAt) || !positive(value.courseId) || value.courseId !== courseId ||
    !Array.isArray(value.exams) || value.exams.length > 500 || typeof value.partial !== 'boolean') return null;
  const exams: TronClassExamItem[] = [];
  const seen = new Set<number>();
  // One payload comes from one school's TronClass: every link uses the same listed school origin.
  let origin: string | null = null;
  const sameOrigin = (found: string | null): boolean => {
    if (!found || (origin !== null && found !== origin)) return false;
    origin = found;
    return true;
  };
  for (const row of value.exams) {
    if (!record(row) || !only(row, ['id', 'courseId', 'courseName', 'title', 'kind', 'opensAt', 'closesAt', 'window',
      'attempted', 'attempts', 'score', 'scoreStatus', 'href', 'receipts']) ||
      !positive(row.id) || seen.has(row.id) || row.courseId !== courseId ||
      !text(row.courseName, 300) || !text(row.title, 300) || !row.title.trim() ||
      typeof row.kind !== 'string' || !KINDS.includes(row.kind) ||
      !(row.opensAt === null || instant(row.opensAt)) || !(row.closesAt === null || instant(row.closesAt)) ||
      typeof row.window !== 'string' || !WINDOWS.includes(row.window) ||
      !(row.attempted === null || typeof row.attempted === 'boolean') ||
      !(row.attempts === null || (typeof row.attempts === 'number' && Number.isSafeInteger(row.attempts) && row.attempts >= 0)) ||
      typeof row.scoreStatus !== 'string' || !SCORE_STATES.includes(row.scoreStatus) ||
      // A score is only ever the source's own published value.
      !(row.scoreStatus === 'available'
        ? typeof row.score === 'string' && /^\d{1,6}(?:\.\d{1,2})?$/.test(row.score)
        : row.score === null) ||
      typeof row.href !== 'string' || !sameOrigin(tronClassListedOriginOf(row.href, `/course/${courseId}/content`))) return null;
    let receipts: TronClassExamReceipt[] | null | undefined;
    if (row.receipts === null) receipts = null;
    else if (row.receipts !== undefined) {
      if (row.attempted !== true || !Array.isArray(row.receipts) || row.receipts.length > 100) return null;
      receipts = [];
      const receiptIds = new Set<number>();
      for (const receipt of row.receipts) {
        if (!record(receipt) || !only(receipt, ['id', 'submittedAt', 'method']) ||
          !positive(receipt.id) || receiptIds.has(receipt.id) || !instant(receipt.submittedAt) ||
          (receipt.method !== 'time-limit' && receipt.method !== 'unknown')) return null;
        receiptIds.add(receipt.id);
        receipts.push({ id: receipt.id, submittedAt: receipt.submittedAt, method: receipt.method });
      }
    }
    seen.add(row.id);
    exams.push({
      id: row.id, courseId, courseName: row.courseName, title: row.title,
      kind: row.kind as TronClassExamItem['kind'],
      opensAt: row.opensAt as string | null, closesAt: row.closesAt as string | null,
      window: row.window as TronClassExamItem['window'],
      attempted: row.attempted as boolean | null, attempts: row.attempts as number | null,
      score: row.score as string | null, scoreStatus: row.scoreStatus as TronClassExamItem['scoreStatus'],
      href: row.href,
      ...(receipts !== undefined ? { receipts } : {}),
    });
  }
  return { kind: 'course-exams', revision: value.revision, fetchedAt: value.fetchedAt, courseId, exams, partial: value.partial };
}

const WINDOW_LABELS: Record<TronClassExamItem['window'], string> = {
  open: '開放中', upcoming: '尚未開始', closed: '已結束', unknown: '開放狀態待確認',
};
const WINDOW_ORDER: Record<TronClassExamItem['window'], number> = { open: 0, upcoming: 1, unknown: 2, closed: 3 };

export function tronClassExamWindowLabel(item: TronClassExamItem): string {
  return WINDOW_LABELS[item.window];
}

export function tronClassExamKindLabel(item: TronClassExamItem): string {
  return item.kind === 'practice' ? '練習測驗' : item.kind === 'exam' ? '正式測驗' : '測驗';
}

/** Attempt and score in one line; a withheld or unread score is never shown as a result. */
export function tronClassExamResultLabel(item: TronClassExamItem): string {
  const attempt = item.attempted === null ? '作答紀錄待確認'
    : !item.attempted ? (item.window === 'closed' ? '沒有作答紀錄' : '尚未作答')
      : item.attempts && item.attempts > 1 ? `已作答 ${item.attempts} 次` : '已作答';
  const score = item.scoreStatus === 'available' ? `TronClass 成績 ${item.score}`
    : item.scoreStatus === 'unpublished' ? '成績尚未公布'
      : item.scoreStatus === 'unread' && item.attempted ? '成績請到 TronClass 查看' : '';
  return score ? `${attempt} · ${score}` : attempt;
}

/** Open exams first, then upcoming; within a group the nearest close time leads. */
export function compareTronClassExams(left: TronClassExamItem, right: TronClassExamItem): number {
  return WINDOW_ORDER[left.window] - WINDOW_ORDER[right.window] ||
    (Date.parse(left.closesAt ?? '') || Infinity) - (Date.parse(right.closesAt ?? '') || Infinity) ||
    left.id - right.id;
}
