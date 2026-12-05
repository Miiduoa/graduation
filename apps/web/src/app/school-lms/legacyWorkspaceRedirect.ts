import { isExplicitPuTronClassScope, tronClassWorkspaceHref } from '@/lib/tronClassWorkspaceLink';
import { schoolLmsPositiveId, SCHOOL_LMS_VIEWS } from './schoolLmsNavigation';

export type LegacyLmsSearch = Record<string, string | string[] | undefined>;
export type LegacyHomeworkParams = { courseId: string; homeworkId: string };

/** Bookmarks carry a campus and optional list filters. Only forward verified route identifiers. */
export function legacyWorkspaceRedirect(search: LegacyLmsSearch, detail?: LegacyHomeworkParams): string {
  if (!isExplicitPuTronClassScope(search)) return '/classroom';
  if (detail) {
    const courseId = schoolLmsPositiveId(detail.courseId);
    const homeworkId = schoolLmsPositiveId(detail.homeworkId);
    return courseId && homeworkId ? tronClassWorkspaceHref(courseId, homeworkId) : '/classroom';
  }
  const courseId = typeof search.course === 'string' ? schoolLmsPositiveId(search.course) : null;
  if (search.course !== undefined && !courseId) return '/classroom';
  if (search.view !== undefined && !SCHOOL_LMS_VIEWS.some((view) => view === search.view)) return '/classroom';
  const view = search.view === 'announcements' || search.view === 'materials' ? search.view : undefined;
  return tronClassWorkspaceHref(courseId ?? undefined, undefined, view);
}
