import { tronClassTabLabels, type TronClassCourseTab } from '@campus/shared/src/tronClassWorkspacePresentation';

export type SchoolCourseDestination = {
  courseId: number;
  tab: TronClassCourseTab;
  homeworkId?: number;
};

type SearchParams = Record<string, string | string[] | undefined>;

function positiveId(value: unknown): number | null {
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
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
  if (typeof tab !== 'string' || !Object.hasOwn(tronClassTabLabels, tab)) return null;
  if (params.homework === undefined) return { courseId, tab: tab as TronClassCourseTab };
  const homeworkId = positiveId(params.homework);
  return homeworkId && tab === 'homework' ? { courseId, tab, homeworkId } : null;
}

export function schoolCourseHref(
  courseId: number,
  options: { tab?: TronClassCourseTab; homeworkId?: number } = {},
): string {
  const params = new URLSearchParams({ campus: 'pu' });
  if (options.tab) params.set('tab', options.tab);
  if (options.homeworkId !== undefined) params.set('homework', String(options.homeworkId));
  if (!parseSchoolCourseDestination(String(courseId), Object.fromEntries(params))) return '/classroom?campus=pu';
  return `/classroom/school/${courseId}?${params}`;
}
