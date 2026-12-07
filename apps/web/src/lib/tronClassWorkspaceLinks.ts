/**
 * In-app links into the TronClass workspace. The workspace verifies the
 * binding, course and homework itself; a link never grants access.
 */
const isId = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value > 0;

/**
 * `/tronclass?campus=pu[&course=<id>[&homework=<id>]]`. Existing /tronclass links
 * keep the browsing campus, so deep links do too; invalid ids open the entry.
 */
export function tronClassWorkspaceHref(target?: { courseId: number; homeworkId?: number }): string {
  const query = new URLSearchParams({ campus: 'pu' });
  if (!target || !isId(target.courseId)) return `/tronclass?${query}`;
  query.set('course', String(target.courseId));
  if (isId(target.homeworkId)) query.set('homework', String(target.homeworkId));
  return `/tronclass?${query}`;
}

/** Calendar deadlines carry `tronclass:<courseId>:<homeworkId>` ids; anything else has no workspace link. */
export function tronClassWorkspaceHrefForDeadline(id: string): string | null {
  const match = /^tronclass:([1-9]\d{0,15}):([1-9]\d{0,15})$/.exec(id);
  if (!match) return null;
  const courseId = Number(match[1]);
  const homeworkId = Number(match[2]);
  return isId(courseId) && isId(homeworkId) ? tronClassWorkspaceHref({ courseId, homeworkId }) : null;
}
