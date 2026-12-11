/** Navigation only. The destination must recheck the current binding and coursework. */
export type TronClassWorkLanding = {
  campus: 'pu';
  courseId: number;
  homeworkId: number;
  revision: string;
};

type WorkTarget = {
  campus?: string;
  courseId: number;
  homeworkId: number;
  revision: string | null | undefined;
};
const validId = (value: number) => Number.isSafeInteger(value) && value > 0;
const validRevision = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);

export function buildTronClassWorkHref(target: WorkTarget): string | null {
  if ((target.campus ?? 'pu') !== 'pu' || !validId(target.courseId) ||
    !validId(target.homeworkId) || !validRevision(target.revision)) return null;
  const search = new URLSearchParams({ campus: 'pu', courseId: String(target.courseId),
    homeworkId: String(target.homeworkId), revision: target.revision });
  return `/tronclass?${search}`;
}

/** Duplicate keys, coercible numbers and an unbound target never select private coursework. */
export function parseTronClassWorkLanding(search: Pick<URLSearchParams, 'getAll'>): TronClassWorkLanding | null {
  const one = (name: string) => {
    const values = search.getAll(name);
    return values.length === 1 ? values[0] : null;
  };
  const campus = one('campus'), course = one('courseId'), homework = one('homeworkId'), revision = one('revision');
  if (campus !== 'pu' || !course || !homework || !/^[1-9]\d{0,15}$/.test(course) ||
    !/^[1-9]\d{0,15}$/.test(homework) || !validRevision(revision) ||
    search.getAll('tab').length > 1 || search.getAll('tab').some(value => value !== 'homework') ||
    search.getAll('homework').length || ['school', 'schoolId'].some(name =>
      search.getAll(name).length > 1 || search.getAll(name).some(value => value !== 'pu'))) return null;
  const courseId = Number(course), homeworkId = Number(homework);
  return validId(courseId) && validId(homeworkId) ? { campus, courseId, homeworkId, revision } : null;
}
