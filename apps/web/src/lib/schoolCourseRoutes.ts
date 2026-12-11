import { buildTronClassWorkHref, type TronClassWorkLanding } from './tronClassWorkLanding';

export type SchoolCourseTab = 'homework' | 'announcements' | 'materials';
export type SchoolCourseDestination = {
  campus: 'pu';
  courseId: number;
  revision: string;
  tab: SchoolCourseTab;
};
export type SchoolCourseLanding = TronClassWorkLanding | SchoolCourseDestination;

const validId = (value: number) => Number.isSafeInteger(value) && value > 0;
const validRevision = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const validTab = (value: unknown): value is SchoolCourseTab =>
  value === 'homework' || value === 'announcements' || value === 'materials';

/** A destination identifies a current source; it never grants course access or submits work. */
export function schoolCourseHref(courseId: number, options: {
  tab?: SchoolCourseTab;
  homeworkId?: number;
  revision?: string | null;
} = {}): string {
  if (!validId(courseId) || !validRevision(options.revision) ||
    (options.tab !== undefined && !validTab(options.tab))) return '/classroom?campus=pu';
  if (options.homeworkId !== undefined) {
    if (options.tab !== undefined && options.tab !== 'homework') return '/classroom?campus=pu';
    return buildTronClassWorkHref({ courseId, homeworkId: options.homeworkId, revision: options.revision })
      ?? '/classroom?campus=pu';
  }
  const search = new URLSearchParams({ campus: 'pu', courseId: String(courseId),
    revision: options.revision, tab: options.tab ?? 'homework' });
  return `/tronclass?${search}`;
}

export function schoolCourseLandingHref(target: SchoolCourseLanding): string | null {
  if (target.campus !== 'pu') return null;
  if ('homeworkId' in target) return buildTronClassWorkHref(target);
  const href = schoolCourseHref(target.courseId, target);
  return href.startsWith('/tronclass?') ? href : null;
}

/** A course tab cannot accept duplicate, cross-campus or mixed homework selectors. */
export function parseSchoolCourseDestination(search: Pick<URLSearchParams, 'getAll'>): SchoolCourseDestination | null {
  const one = (name: string) => {
    const values = search.getAll(name);
    return values.length === 1 ? values[0] : null;
  };
  const campus = one('campus'), course = one('courseId'), revision = one('revision'), tab = one('tab');
  if (campus !== 'pu' || !course || !/^[1-9]\d{0,15}$/.test(course) || !validRevision(revision) ||
    !validTab(tab) || search.getAll('homeworkId').length || search.getAll('homework').length ||
    ['school', 'schoolId'].some(name => search.getAll(name).length > 1 ||
      search.getAll(name).some(value => value !== 'pu'))) return null;
  const courseId = Number(course);
  return validId(courseId) ? { campus, courseId, revision, tab } : null;
}
