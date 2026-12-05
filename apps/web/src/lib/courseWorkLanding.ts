import { sanitizeInternalPath } from './navigation';

export const COURSE_WORK_LANDING_ATTR = 'data-course-work-landed';
export const COURSE_WORK_SCROLL_MARGIN = '48px';
export const COURSE_WORK_MISSING_ASSIGNMENT =
  '找不到這份作業。可能已被老師刪除，或你沒有查看權限。請從作業列表選擇其他作業。';
export const COURSE_WORK_MISSING_QUIZ =
  '找不到這份測驗。可能已被老師刪除，或你沒有查看權限。請從測驗列表選擇其他測驗。';
export const COURSE_WORK_MISSING_MATERIAL =
  '找不到這份教材。可能已被老師刪除、尚未載入較早頁面，或你沒有查看權限。請從課程教材選擇其他教材。';
export const COURSE_WORK_OPEN_ASSIGNMENT = '前往這份作業';
export const COURSE_WORK_OPEN_QUIZ = '前往這份測驗';
export const COURSE_WORK_OPEN_MATERIAL = '開啟這份教材';
export const COURSE_WORK_OPEN_COURSE = '開啟課程';

const ID = /^[\w.-]{1,200}$/;
const NUNI_COURSE = /^cw_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export type CourseWorkKind = 'assignment' | 'quiz' | 'material';

export type CourseWorkLink = {
  kind: CourseWorkKind;
  id: string;
};

export function parseCourseWorkHash(hash: string | null | undefined): CourseWorkLink | null {
  const value = (hash || '').replace(/^#/, '').split('#')[0];
  const match = /^(assignment|quiz|material)-(.+)$/.exec(value);
  if (!match) return null;
  try {
    const id = decodeURIComponent(match[2]);
    return textId(id) ? { kind: match[1] as CourseWorkKind, id } : null;
  } catch {
    return null;
  }
}

export function coursePageReturnPath(courseId: string, hash?: string | null): string {
  const path = `/course/${encodeURIComponent(courseId)}`;
  const linked = parseCourseWorkHash(hash);
  return linked ? `${path}#${courseWorkElementId(linked.kind, linked.id)}` : path;
}

export function courseWorkElementId(kind: CourseWorkKind, id: string): string {
  return `${kind}-${id}`;
}

export function textId(value: unknown): string | null {
  if (
    typeof value !== 'string' ||
    !value ||
    value === '.' ||
    value === '..' ||
    value.includes('/') ||
    !ID.test(value)
  ) {
    return null;
  }
  return value;
}

function isQuizFlag(data: Record<string, unknown>): boolean {
  return (
    data.isQuiz === true ||
    data.isQuiz === 'true' ||
    data.kind === 'quiz' ||
    data.type === 'quiz' ||
    data.category === 'exam'
  );
}

function safeCourseWorkHref(value: unknown): string | null {
  if (typeof value !== 'string' || !value) return null;
  const safe = sanitizeInternalPath(value, '');
  if (!safe) return null;
  try {
    const url = new URL(safe, 'https://campus.local');
    return isCourseWorkPath(url.pathname) && parseCourseWorkHash(url.hash) ? safe : null;
  } catch {
    return null;
  }
}

export function isCourseWorkPath(pathname: string): boolean {
  return /^\/course\/[^/]+$/.test(pathname) || /^\/classroom\/course\/cw_[0-9a-f-]{36}$/i.test(pathname);
}

export function isAssignmentNotificationType(type: string | null | undefined): boolean {
  return (
    type === 'assignment' ||
    type === 'assignment_due' ||
    type === 'homework' ||
    type === 'quiz'
  );
}

export function isMaterialNotificationType(type: string | null | undefined): boolean {
  return type === 'material' || type === 'unread_material' || type === 'course_material';
}

export function courseWorkHrefFromData(
  data: Record<string, unknown> | null | undefined,
  type?: string | null,
): string | null {
  const row = data && typeof data === 'object' ? data : {};
  const courseId = textId(row.workspaceId) || textId(row.courseId) || textId(row.groupId);
  const quizId = textId(row.quizId);
  const assignmentId = textId(row.assignmentId);
  const materialId = textId(row.materialId);
  const materialNotice =
    type === 'material' ||
    type === 'unread_material' ||
    type === 'course_material' ||
    row.kind === 'material' ||
    row.type === 'material';
  const kind: CourseWorkKind = materialNotice || (materialId && !assignmentId && !quizId)
    ? 'material'
    : type === 'quiz' || quizId || isQuizFlag(row)
      ? 'quiz'
      : 'assignment';
  const workId =
    kind === 'material'
      ? materialId
      : kind === 'quiz'
        ? quizId || assignmentId
        : assignmentId || quizId;
  // Strong kind hints still matter when a legacy notice has no structured work ID.
  // Do not infer assignment from its default: older feedback may link to a quiz.
  const knownKind = Boolean(workId || materialNotice || type === 'quiz' || isQuizFlag(row));
  for (const value of [row.href, row.url]) {
    const candidate = safeCourseWorkHref(value);
    if (!candidate) continue;
    const url = new URL(candidate, 'https://campus.local');
    // Native nuni workspace IDs are canonical; school-course aliases remain supported.
    if (
      courseId && NUNI_COURSE.test(courseId) && url.pathname.startsWith('/classroom/course/') &&
      url.pathname !== `/classroom/course/${courseId}`
    ) continue;
    const work = parseCourseWorkHash(url.hash);
    if (work && (!knownKind || work.kind === kind) && (!workId || work.id === workId)) {
      return candidate;
    }
  }
  if (!courseId || !workId) return null;
  const path = coursePathFromId(courseId);
  return path ? `${path}#${kind}-${encodeURIComponent(workId)}` : null;
}

function coursePathFromId(courseId: string): string | null {
  const path = NUNI_COURSE.test(courseId)
    ? `/classroom/course/${encodeURIComponent(courseId)}`
    : `/course/${encodeURIComponent(courseId)}`;
  const safe = sanitizeInternalPath(path, '');
  if (!safe) return null;
  try {
    const url = new URL(safe, 'https://campus.local');
    return isCourseWorkPath(url.pathname) && !url.hash ? url.pathname : null;
  } catch {
    return null;
  }
}

export function courseHrefFromData(
  data: Record<string, unknown> | null | undefined,
): string | null {
  const row = data && typeof data === 'object' ? data : {};
  const courseId = textId(row.workspaceId) || textId(row.courseId) || textId(row.groupId);
  return courseId ? coursePathFromId(courseId) : null;
}

export function courseWorkOpenLabel(href: string): string {
  try {
    const url = new URL(href, 'https://campus.local');
    if (!url.hash) return COURSE_WORK_OPEN_COURSE;
    const kind = parseCourseWorkHash(url.hash)?.kind;
    if (kind === 'quiz') return COURSE_WORK_OPEN_QUIZ;
    if (kind === 'material') return COURSE_WORK_OPEN_MATERIAL;
    return COURSE_WORK_OPEN_ASSIGNMENT;
  } catch {
    return COURSE_WORK_OPEN_ASSIGNMENT;
  }
}

export function landOnCourseWork(id: string): boolean {
  if (typeof document === 'undefined') return false;
  document.querySelectorAll(`[${COURSE_WORK_LANDING_ATTR}="true"]`).forEach((node) => {
    node.removeAttribute(COURSE_WORK_LANDING_ATTR);
  });
  const element = document.getElementById(id);
  if (!element) return false;
  element.setAttribute(COURSE_WORK_LANDING_ATTR, 'true');
  element.scrollIntoView?.({ block: 'start' });
  if (typeof element.focus === 'function') element.focus({ preventScroll: true });
  return true;
}
