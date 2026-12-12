import { schoolLmsPositiveId } from '@/app/school-lms/schoolLmsNavigation';

export type TronClassCourseView = 'announcements' | 'materials' | 'exams' | 'attendance' | 'school';
export type TronClassCourseTarget = { courseId: number; homeworkId?: number; view?: TronClassCourseView };
export type TronClassWorkspaceDestination = TronClassCourseTarget | 'invalid' | 'unsupported-school' | null;
type SearchParams = Record<string, string | string[] | undefined>;

function campusValues(params: SearchParams) {
  return [params.campus, params.schoolId, params.school].filter(value => value !== undefined);
}

export function isExplicitPuTronClassScope(params: SearchParams): boolean {
  const values = campusValues(params);
  return values.length > 0 && values.every(value =>
    typeof value === 'string' && ['pu', 'tw-pu'].includes(value.toLowerCase()));
}

export function parseTronClassWorkspaceDestination(params: SearchParams): TronClassWorkspaceDestination {
  const { courseId, homeworkId, view } = params;
  if (campusValues(params).length && !isExplicitPuTronClassScope(params)) return 'unsupported-school';
  if (courseId === undefined && homeworkId === undefined && view === undefined) return null;
  const course = typeof courseId === 'string' ? schoolLmsPositiveId(courseId) : null;
  if (!course || (view !== undefined && view !== 'announcements' && view !== 'materials' && view !== 'exams' && view !== 'attendance' && view !== 'school')) return 'invalid';
  if (homeworkId !== undefined) {
    const homework = typeof homeworkId === 'string' ? schoolLmsPositiveId(homeworkId) : null;
    return homework && !view ? { courseId: course, homeworkId: homework } : 'invalid';
  }
  return view ? { courseId: course, view } : { courseId: course };
}

export function tronClassWorkspaceHref(courseId?: number, homeworkId?: number, view?: TronClassCourseView): string {
  const base = '/tronclass?campus=pu';
  if (!courseId || !Number.isSafeInteger(courseId) || courseId < 1 ||
      (homeworkId !== undefined && (!Number.isSafeInteger(homeworkId) || homeworkId < 1 || view))) return base;
  const params = new URLSearchParams({ courseId: String(courseId) });
  if (homeworkId !== undefined) params.set('homeworkId', String(homeworkId));
  if (view) params.set('view', view);
  return base + '&' + params;
}
