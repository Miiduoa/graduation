/**
 * All-course TronClass announcement digest (`action: "announcements"`).
 * A bounded, read-only overview of recent notices from in-progress courses.
 * It never carries course homework, materials or school cookies.
 */

/** In-progress courses read per request, in course-index order. */
export const TRONCLASS_ANNOUNCEMENT_MAX_COURSES = 20;
export const TRONCLASS_ANNOUNCEMENTS_PER_COURSE = 10;
export const TRONCLASS_ANNOUNCEMENTS_MAX = 60;
/** Content length including the trailing ellipsis of a shortened notice. */
export const TRONCLASS_ANNOUNCEMENT_CONTENT_MAX = 1_000;
const MAX_ERRORS = 50;

export type TronClassAnnouncementDigestItem = {
  id: string;
  courseId: number;
  courseName: string;
  title: string;
  content: string;
  publishedAt: string | null;
  href: string;
  source: 'course' | 'activity';
};

export type TronClassAnnouncementDigestError = {
  courseId: number | null;
  area: 'courses' | 'announcements';
  message: string;
};

export type TronClassAnnouncementDigest = {
  kind: 'announcements';
  revision: string;
  fetchedAt: string;
  announcements: TronClassAnnouncementDigestItem[];
  errors: TronClassAnnouncementDigestError[];
  partial: boolean;
};

const ORIGIN = 'https://tronclass.pu.edu.tw';

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const only = (value: Record<string, unknown>, keys: string[]): boolean =>
  Object.keys(value).every((key) => keys.includes(key)) && keys.every((key) => key in value);
const text = (value: unknown, max: number): value is string =>
  typeof value === 'string' && value.length <= max;
const label = (value: unknown, max: number): value is string => text(value, max) && value.trim().length > 0;
const positiveId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const instant = (value: unknown): value is string =>
  typeof value === 'string' && value.length === 24 && Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString() === value;

/** The only source link an announcement row may carry; derived from its own identity. */
export function tronClassAnnouncementSourceHref(item: Pick<TronClassAnnouncementDigestItem, 'courseId' | 'source' | 'id'>): string | null {
  const match = /^(course|activity):([1-9]\d{0,15}):([1-9]\d{0,15})$/.exec(item.id);
  if (!match || match[1] !== item.source || Number(match[2]) !== item.courseId ||
    !Number.isSafeInteger(Number(match[3]))) return null;
  return item.source === 'activity'
    ? `${ORIGIN}/course/${item.courseId}/content#/activity/${match[3]}`
    : `${ORIGIN}/course/${item.courseId}/content`;
}

/** Keep at most the content limit, ending a shortened notice with "…" and never splitting a surrogate pair. */
export function clipTronClassAnnouncementContent(value: string): string {
  const content = value.trim();
  if (content.length <= TRONCLASS_ANNOUNCEMENT_CONTENT_MAX) return content;
  let end = TRONCLASS_ANNOUNCEMENT_CONTENT_MAX - 1;
  const last = content.charCodeAt(end - 1);
  if (last >= 0xd800 && last <= 0xdbff) end--;
  return `${content.slice(0, end).trimEnd()}…`;
}

/** Newest first; undated notices last; otherwise keep the given order. */
export function compareTronClassAnnouncements(
  a: Pick<TronClassAnnouncementDigestItem, 'publishedAt'>,
  b: Pick<TronClassAnnouncementDigestItem, 'publishedAt'>,
): number {
  const left = a.publishedAt ? Date.parse(a.publishedAt) : NaN;
  const right = b.publishedAt ? Date.parse(b.publishedAt) : NaN;
  if (Number.isFinite(left) && Number.isFinite(right)) return right - left;
  if (Number.isFinite(left)) return -1;
  if (Number.isFinite(right)) return 1;
  return 0;
}

/** Shared Web/native decoder; a sync snapshot or course index cannot pass as this digest. */
export function decodeTronClassAnnouncementDigest(value: unknown): TronClassAnnouncementDigest | null {
  if (!record(value) || !only(value, ['kind', 'revision', 'fetchedAt', 'announcements', 'errors', 'partial']) ||
    value.kind !== 'announcements' || typeof value.revision !== 'string' || !/^[a-f0-9]{32}$/.test(value.revision) ||
    !instant(value.fetchedAt) ||
    !Array.isArray(value.announcements) || value.announcements.length > TRONCLASS_ANNOUNCEMENTS_MAX ||
    !Array.isArray(value.errors) || value.errors.length > MAX_ERRORS ||
    typeof value.partial !== 'boolean' || value.partial !== (value.errors.length > 0)) return null;
  const announcements: TronClassAnnouncementDigestItem[] = [];
  const ids = new Set<string>();
  const perCourse = new Map<number, number>();
  for (const row of value.announcements) {
    if (!record(row) || !only(row, ['id', 'courseId', 'courseName', 'title', 'content', 'publishedAt', 'href', 'source']) ||
      typeof row.id !== 'string' || ids.has(row.id) || !positiveId(row.courseId) ||
      !label(row.courseName, 300) || !label(row.title, 300) ||
      !text(row.content, TRONCLASS_ANNOUNCEMENT_CONTENT_MAX) ||
      !(row.publishedAt === null || instant(row.publishedAt)) ||
      (row.source !== 'course' && row.source !== 'activity') || typeof row.href !== 'string') return null;
    const item: TronClassAnnouncementDigestItem = {
      id: row.id, courseId: row.courseId, courseName: row.courseName, title: row.title, content: row.content,
      publishedAt: row.publishedAt, href: row.href, source: row.source,
    };
    const count = (perCourse.get(item.courseId) ?? 0) + 1;
    if (tronClassAnnouncementSourceHref(item) !== item.href || count > TRONCLASS_ANNOUNCEMENTS_PER_COURSE) return null;
    perCourse.set(item.courseId, count);
    ids.add(item.id);
    announcements.push(item);
  }
  const errors: TronClassAnnouncementDigestError[] = [];
  for (const error of value.errors) {
    if (!record(error) || !only(error, ['courseId', 'area', 'message']) ||
      !(error.courseId === null || positiveId(error.courseId)) ||
      (error.area !== 'courses' && error.area !== 'announcements') ||
      (error.area === 'courses' && error.courseId !== null) || !label(error.message, 500)) return null;
    errors.push({ courseId: error.courseId, area: error.area, message: error.message });
  }
  return { kind: 'announcements', revision: value.revision, fetchedAt: value.fetchedAt,
    announcements, errors, partial: value.partial };
}
