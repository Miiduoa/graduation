import { tronClassListedOriginOf } from './tronClassLoginSchools';

/** Explicitly supported source identifiers with a course entry, not a native action contract. */
export const TRONCLASS_OTHER_ACTIVITY_TYPES = [
  'attendance', 'survey', 'forum', 'discussion', 'classroom', 'live',
] as const;

export type TronClassOtherActivityType = typeof TRONCLASS_OTHER_ACTIVITY_TYPES[number];

/** Descriptive index only. There is no completion, receipt or write permission here. */
export type TronClassOtherActivity = {
  id: number;
  courseId: number;
  title: string;
  type: TronClassOtherActivityType;
  href: string;
};

/** Normalize only these supported identifiers; do not guess unfamiliar activities. */
export function normalizeTronClassOtherActivityType(value: unknown): TronClassOtherActivityType | null {
  if (typeof value !== 'string' || value.length > 40) return null;
  const type = value.trim().toLowerCase();
  return TRONCLASS_OTHER_ACTIVITY_TYPES.find(candidate => candidate === type) ?? null;
}

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const id = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

/**
 * The surrounding snapshot authenticates its owner/revision. This decoder binds
 * each row to that snapshot's course index and optional selected course.
 * Omitted collections are handled by callers as unknown, never decoded as [].
 */
export function decodeTronClassOtherActivities(
  value: unknown,
  expected: { courseIds: readonly number[]; courseId?: number },
): TronClassOtherActivity[] | null {
  if (!record(expected) || !Array.isArray(expected.courseIds) || expected.courseIds.length > 1000 ||
    !Array.from(expected.courseIds).every(id) || new Set(expected.courseIds).size !== expected.courseIds.length ||
    (expected.courseId !== undefined && (!id(expected.courseId) || !expected.courseIds.includes(expected.courseId))) ||
    !Array.isArray(value) || value.length > 5000) return null;
  const courses = new Set(expected.courseIds);
  const seen = new Set<string>();
  const rows: TronClassOtherActivity[] = [];
  // One payload comes from one school's TronClass: every link uses the same listed school origin.
  let origin: string | null = null;
  const sameOrigin = (found: string | null): boolean => {
    if (!found || (origin !== null && found !== origin)) return false;
    origin = found;
    return true;
  };
  for (const row of value) {
    if (!record(row) || Object.keys(row).some(key => !['id', 'courseId', 'title', 'type', 'href'].includes(key)) ||
      !id(row.id) || !id(row.courseId) || !courses.has(row.courseId) ||
      (expected.courseId !== undefined && row.courseId !== expected.courseId) ||
      typeof row.title !== 'string' || !row.title.trim() || row.title.length > 300 ||
      normalizeTronClassOtherActivityType(row.type) !== row.type ||
      typeof row.href !== 'string' || !sameOrigin(tronClassListedOriginOf(row.href, `/course/${row.courseId}/content`))) return null;
    const type = normalizeTronClassOtherActivityType(row.type);
    if (!type) return null;
    const key = `${row.courseId}:${row.id}`;
    if (seen.has(key)) return null;
    seen.add(key);
    rows.push({ id: row.id, courseId: row.courseId, title: row.title, type, href: row.href });
  }
  return rows;
}
