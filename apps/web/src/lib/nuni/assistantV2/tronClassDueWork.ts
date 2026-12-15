import { authorizedTronClassStudentCourse } from '@campus/shared/src/tronClassCourseRole';
import type { TronClassAgentReply } from '../../tronClassAgentTypes';
import { schoolCourseHref } from '../../schoolCourseRoutes';
import { date, fail, type TronClassCourseworkSource } from './contracts';

/** The school reader has its own bounded pagination; a normal four-second API
 * timeout cannot cover the student's course list and all homework feeds. */
export const TRONCLASS_ASSISTANT_READ_TIMEOUT_MS = 25_000;
export const TRONCLASS_DUE_WORK_SOURCE_TIMEOUT_MS = 20_000;

/** A display/selection result, never an authorized nuni workspace task. A
 * selected school task is re-read by tronClassCoursework before a proposal. */
export type TronClassDueWorkTask = {
  id: string;
  courseId: string;
  kind: 'assignment';
  source: 'tronclass';
  title: string;
  courseTitle: string;
  dueAt: string | null;
  submitted: boolean | null;
  state: 'open';
  href: string;
  courseworkSource: TronClassCourseworkSource;
};

export type TronClassDueWorkRead = {
  source: 'tronclass';
  tasks: TronClassDueWorkTask[];
  partial: boolean;
  unqueried: { id: string; title: string; reason: string }[];
  fetchedAt?: string;
  href: '/tronclass';
  unavailable?: 'not_connected' | 'permission_required' | 'selection_required' | 'unavailable';
};

const label = (value: string) => value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
  .replace(/\s+/g, ' ').trim().slice(0, 300);
const positiveId = (value: number) => Number.isSafeInteger(value) && value > 0;
function verifiedDeadline(value: string | null): string | null {
  if (value === null) return null;
  const match = value.match(/^\d{4}-\d{2}-\d{2}T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/);
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59 || Number(match[3] ?? 0) > 59 ||
      !Number.isFinite(Date.parse(value))) return null;
  try { date(value.slice(0, 10)); } catch { return null; }
  return value;
}

/** Keep machine-readable deadlines and three-way submission state. The generic
 * model overview intentionally strips these fields and is not a task source. */
export function summarizeTronClassDueWork(reply: TronClassAgentReply): TronClassDueWorkRead {
  if (reply.source !== 'tronclass' || reply.intent !== 'homework' ||
      !/^[a-f0-9]{32}$/.test(reply.revision) ||
      !/^[a-f0-9]{32}$/.test(reply.grantVersion) ||
      reply.capabilities.readCourseData !== true)
    return fail('TRONCLASS_INVALID_SOURCE', 502);
  const snapshot = reply.snapshot;
  if (snapshot && snapshot.revision !== reply.revision) return fail('TRONCLASS_BINDING_CHANGED', 409);
  const result: TronClassDueWorkRead = {
    source: 'tronclass', tasks: [], href: '/tronclass', unqueried: [],
    fetchedAt: snapshot?.fetchedAt ?? reply.fetchedAt,
    partial: !snapshot || snapshot.partial || snapshot.errors.length > 0 || reply.selection !== null,
  };
  if (!snapshot || reply.selection !== null) {
    result.unavailable = reply.selection === 'course' ? 'selection_required' : 'unavailable';
    return result;
  }
  const courses = new Map(snapshot.courses.map(course => [course.id, course]));
  if (courses.size !== snapshot.courses.length) return fail('TRONCLASS_INVALID_SOURCE', 502);
  const unread = new Map<string, TronClassDueWorkRead['unqueried'][number]>();
  const missing = (courseId: number | null, title: string, reason: string) => {
    const id = courseId === null ? 'tronclass' : `tronclass_${courseId}`;
    unread.set(id, { id, title: label(title), reason });
    result.partial = true;
  };
  for (const course of snapshot.courses) {
    if (!positiveId(course.id) || typeof course.name !== 'string') return fail('TRONCLASS_INVALID_SOURCE', 502);
    if (course.courseRole !== 'teacher' && !authorizedTronClassStudentCourse(course))
      missing(course.id, course.name, 'TRONCLASS_STUDENT_ROLE_UNVERIFIED');
  }
  for (const error of snapshot.errors) {
    if (error.area === 'courses' || error.area === 'homework')
      missing(error.courseId, courses.get(error.courseId ?? 0)?.name ?? 'TronClass 課程作業', 'TRONCLASS_SOURCE_INCOMPLETE');
  }
  const seen = new Set<string>();
  for (const item of snapshot.homework) {
    const course = courses.get(item.courseId);
    if (!course) {
      missing(null, 'TronClass 課程作業', 'TRONCLASS_SOURCE_INCOMPLETE');
      continue;
    }
    // A teacher's feed or a display role alone does not establish that this is
    // the student's own pending work.
    if (!authorizedTronClassStudentCourse(course)) continue;
    const key = `${item.courseId}:${item.id}`;
    if (!positiveId(item.id) || seen.has(key) || typeof item.title !== 'string' || !label(item.title) ||
        !(item.submitted === true || item.submitted === false || item.submitted === null) ||
        !(item.deadline === null || typeof item.deadline === 'string'))
      return fail('TRONCLASS_INVALID_SOURCE', 502);
    seen.add(key);
    const dueAt = verifiedDeadline(item.deadline);
    if (item.deadline !== null && dueAt === null)
      missing(course.id, course.name, 'TRONCLASS_DEADLINE_UNVERIFIED');
    result.tasks.push({
      id: `tronclass_${item.courseId}_${item.id}`, courseId: `tronclass_${item.courseId}`,
      kind: 'assignment', source: 'tronclass', title: label(item.title), courseTitle: label(course.name),
      dueAt, submitted: item.submitted, state: 'open',
      href: schoolCourseHref(item.courseId, { tab: 'homework', homeworkId: item.id }),
      courseworkSource: { source: 'tronclass', courseId: item.courseId, homeworkId: item.id,
        revision: reply.revision, kind: 'assignment' },
    });
  }
  result.tasks.sort((a, b) => (a.dueAt ? Date.parse(a.dueAt) : Infinity) -
    (b.dueAt ? Date.parse(b.dueAt) : Infinity) || a.id.localeCompare(b.id));
  result.unqueried = [...unread.values()];
  return result;
}
