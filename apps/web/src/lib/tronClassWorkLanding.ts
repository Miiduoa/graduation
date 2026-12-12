/** A navigation target only. The destination must recheck the current binding and coursework. */
export type TronClassWorkLanding = {
  campus: 'pu';
  courseId: number;
  homeworkId: number;
  revision: string;
  draftHandoff?: string;
};

type WorkTarget = {
  campus?: string;
  courseId: number;
  homeworkId: number;
  revision: string | null | undefined;
  draftHandoff?: string;
};

const validId = (value: number) => Number.isSafeInteger(value) && value > 0;
const validRevision = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);

export const isTronClassDraftHandoffId = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value);

export function buildTronClassWorkHref(target: WorkTarget): string | null {
  if ((target.campus ?? 'pu') !== 'pu' || !validId(target.courseId) ||
    !validId(target.homeworkId) || !validRevision(target.revision) ||
    (target.draftHandoff !== undefined && !isTronClassDraftHandoffId(target.draftHandoff))) return null;
  const search = new URLSearchParams({ campus: 'pu', courseId: String(target.courseId),
    homeworkId: String(target.homeworkId), revision: target.revision });
  if (target.draftHandoff !== undefined) search.set('draftHandoff', target.draftHandoff);
  return `/tronclass?${search}`;
}

/** Duplicate keys, coercible numbers and an unbound target never select private coursework. */
export function parseTronClassWorkLanding(
  search: Pick<URLSearchParams, 'getAll'>,
): TronClassWorkLanding | null {
  const one = (name: string) => {
    const values = search.getAll(name);
    return values.length === 1 ? values[0] : null;
  };
  const campus = one('campus');
  const course = one('courseId');
  const homework = one('homeworkId');
  const revision = one('revision');
  const handoffs = search.getAll('draftHandoff');
  if (search.getAll('view').length || (handoffs.length && search.getAll('tab').length) ||
    handoffs.length > 1 || (handoffs.length === 1 && !isTronClassDraftHandoffId(handoffs[0]))) return null;
  if (campus !== 'pu' || !course || !homework || !/^[1-9]\d{0,15}$/.test(course) ||
    !/^[1-9]\d{0,15}$/.test(homework) || !validRevision(revision) ||
    search.getAll('tab').length > 1 || search.getAll('tab').some(value => value !== 'homework') ||
    search.getAll('homework').length || ['school', 'schoolId'].some(name =>
      search.getAll(name).length > 1 || search.getAll(name).some(value => value !== 'pu'))) return null;
  const courseId = Number(course);
  const homeworkId = Number(homework);
  return validId(courseId) && validId(homeworkId)
    ? { campus, courseId, homeworkId, revision, ...(handoffs.length ? { draftHandoff: handoffs[0] } : {}) } : null;
}
