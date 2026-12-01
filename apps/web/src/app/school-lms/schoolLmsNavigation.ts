export type SchoolLmsView = 'axis' | 'homework' | 'announcements' | 'materials';

export const SCHOOL_LMS_VIEWS: SchoolLmsView[] = ['axis', 'homework', 'announcements', 'materials'];

type SearchLike = { get(name: string): string | null };
export type SchoolLmsNavigation = { view: SchoolLmsView; courseId: number | null };

export function schoolLmsPositiveId(value: string | null): number | null {
  if (!value || !/^[1-9]\d{0,15}$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) ? id : null;
}

export function readSchoolLmsNavigation(params: SearchLike): SchoolLmsNavigation {
  const requested = params.get('view');
  return {
    view: SCHOOL_LMS_VIEWS.find((view) => view === requested) ?? 'axis',
    courseId: schoolLmsPositiveId(params.get('course')),
  };
}

/** Carry only browsing state, never an action, token or nested return destination. */
export function schoolLmsHref(
  path: string,
  schoolSearch: string,
  { view, courseId }: SchoolLmsNavigation,
): string {
  const source = new URLSearchParams(schoolSearch);
  const search = new URLSearchParams();
  for (const key of ['school', 'schoolId', 'campus']) {
    const value = source.get(key);
    const valid = key === 'school' ? /^[a-z0-9][a-z0-9_-]{0,79}$/i : /^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$/;
    if (value && valid.test(value)) search.set(key, value);
  }
  if (courseId !== null && Number.isSafeInteger(courseId) && courseId > 0) {
    search.set('course', String(courseId));
  }
  if (view !== 'axis') search.set('view', view);
  const query = search.toString();
  return `${path}${query ? `?${query}` : ''}`;
}
