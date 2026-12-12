import { tronClassTabLabels, type TronClassCourseTab } from '@campus/shared/src/tronClassWorkspacePresentation';
import { buildTronClassWorkHref, type TronClassWorkLanding } from './tronClassWorkLanding';

export type SchoolCourseTab = TronClassCourseTab;
export type SchoolCourseDestination = {
  courseId: number;
  tab: TronClassCourseTab;
  homeworkId?: number;
  revision?: string;
};
export type SchoolCourseQueryDestination = {
  campus: 'pu';
  courseId: number;
  revision: string;
  tab: SchoolCourseTab;
};
export type SchoolCourseLanding =
  | TronClassWorkLanding
  | ({ campus: 'pu' } & SchoolCourseDestination);

type SearchParams = Record<string, string | string[] | undefined>;

const validId = (value: number) => Number.isSafeInteger(value) && value > 0;
const validRevision = (value: unknown): value is string =>
  typeof value === 'string' && /^[a-f0-9]{32}$/.test(value);
const validTab = (value: unknown): value is TronClassCourseTab =>
  typeof value === 'string' && Object.hasOwn(tronClassTabLabels, value);

function positiveId(value: unknown): number | null {
  if (typeof value !== 'string' || !/^[1-9]\d{0,15}$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

function oneSearch(search: Pick<URLSearchParams, 'getAll'>, name: string) {
  const values = search.getAll(name);
  return values.length === 1 ? values[0] : null;
}

/** Addresses select a view; the verified course index still decides access. */
export function parseSchoolCourseDestination(
  rawCourseId: string,
  params: SearchParams,
): SchoolCourseDestination | null {
  const courseId = positiveId(rawCourseId);
  const scopes = [params.campus, params.school, params.schoolId].filter(value => value !== undefined);
  if (!courseId || scopes.some(value => typeof value !== 'string' || !['pu', 'tw-pu'].includes(value))) return null;
  const tab = params.tab ?? 'homework';
  if (typeof tab !== 'string' || !validTab(tab)) return null;
  const revision = params.revision;
  if (revision !== undefined && (typeof revision !== 'string' || !validRevision(revision))) return null;
  const bound = revision === undefined ? {} : { revision };
  if (params.homework === undefined) return { courseId, tab, ...bound };
  const homeworkId = positiveId(params.homework);
  return homeworkId && tab === 'homework' ? { courseId, tab, homeworkId, ...bound } : null;
}

/** A course tab on /tronclass cannot accept duplicate, cross-campus or mixed homework selectors. */
export function parseSchoolCourseQuery(search: Pick<URLSearchParams, 'getAll'>): SchoolCourseQueryDestination | null {
  const campus = oneSearch(search, 'campus');
  const course = oneSearch(search, 'courseId');
  const revision = oneSearch(search, 'revision');
  const tab = oneSearch(search, 'tab');
  if (campus !== 'pu' || !course || !positiveId(course) || !validRevision(revision) ||
    !validTab(tab) || search.getAll('homeworkId').length || search.getAll('homework').length ||
    ['school', 'schoolId'].some(name => search.getAll(name).length > 1 ||
      search.getAll(name).some(value => value !== 'pu'))) return null;
  return { campus, courseId: Number(course), revision, tab };
}

/** A destination identifies a current source; it never grants course access or submits work. */
export function schoolCourseHref(courseId: number, options: {
  tab?: TronClassCourseTab;
  homeworkId?: number;
  revision?: string | null;
} = {}): string {
  if (!validId(courseId) || (options.tab !== undefined && !validTab(options.tab))) return '/classroom?campus=pu';
  if (options.revision !== undefined && options.revision !== null && !validRevision(options.revision)) {
    return '/classroom?campus=pu';
  }
  const params = new URLSearchParams({ campus: 'pu' });
  if (options.tab) params.set('tab', options.tab);
  if (options.homeworkId !== undefined) {
    if (!validId(options.homeworkId) || (options.tab !== undefined && options.tab !== 'homework')) {
      return '/classroom?campus=pu';
    }
    params.set('homework', String(options.homeworkId));
  }
  if (validRevision(options.revision)) params.set('revision', options.revision);
  const search = Object.fromEntries(params);
  if (!parseSchoolCourseDestination(String(courseId), search)) return '/classroom?campus=pu';
  return `/classroom/school/${courseId}?${params}`;
}

export function schoolCourseLandingHref(target: SchoolCourseLanding): string | null {
  if (target.campus !== 'pu') return null;
  if (target.homeworkId !== undefined) {
    return buildTronClassWorkHref({
      campus: 'pu',
      courseId: target.courseId,
      homeworkId: target.homeworkId,
      revision: target.revision,
    });
  }
  const href = schoolCourseHref(target.courseId, target);
  return href.startsWith('/classroom/school/') ? href : null;
}
