import { collection, doc, getDocFromServer, getDocsFromServer, limit, query, where } from 'firebase/firestore';
import { getAuth, getDb, isFirebaseConfigured } from './firebase';
import { authorizeTeacherCourse, TeacherCourseError, type TeacherCourse, type TeacherScope } from './teacherCourse';

export const TEACHER_OVERVIEW_LIMITS = { memberships: 100, courses: 24, assignments: 20, submissions: 200, sessions: 10 } as const;
export type TeacherOverviewScope = Pick<TeacherScope, 'uid' | 'schoolId'>;
export type TeacherOverviewAssignment = { id: string; title: string; dueAt: string | null; pending: number; partial: boolean };
export type TeacherOverviewSession = { id: string; startedAt: string | null; attendeeCount: number | null };
export type TeacherOverviewCourse = TeacherCourse & {
  assignments: TeacherOverviewAssignment[];
  sessions: TeacherOverviewSession[];
  canStartAttendance: boolean;
  partial: boolean;
};
export type TeacherOverview = { courses: TeacherOverviewCourse[]; partial: boolean };

export function isTeacherOverviewId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 150 &&
    !value.startsWith('cw_') && !/[\s/]/.test(value) && value !== '.' && value !== '..';
}
function current(scope: TeacherOverviewScope, isCurrent: () => boolean) {
  if (!isFirebaseConfigured() || !isCurrent() || !isTeacherOverviewId(scope.uid) ||
      !isTeacherOverviewId(scope.schoolId) || getAuth()?.currentUser?.uid !== scope.uid) {
    throw new TeacherCourseError('請登入目前學校的教師帳號後再試。');
  }
}
async function schoolAccess(scope: TeacherOverviewScope, isCurrent: () => boolean) {
  current(scope, isCurrent);
  const snapshot = await getDocFromServer(doc(getDb(), 'schools', scope.schoolId, 'members', scope.uid));
  current(scope, isCurrent);
  if (!snapshot.exists() || snapshot.data().status !== 'active') {
    throw new TeacherCourseError('你目前沒有這所學校的有效成員資格。');
  }
}
function iso(value: unknown): string | null {
  try {
    if (typeof value === 'string' && (!/^\d{4}-\d\d-\d\dT(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.test(value) ||
        new Date(`${value.slice(0, 10)}T00:00:00.000Z`).toISOString().slice(0, 10) !== value.slice(0, 10))) return null;
    const date = value instanceof Date ? value : typeof (value as { toDate?: unknown } | null)?.toDate === 'function'
      ? (value as { toDate: () => Date }).toDate() : typeof value === 'string'
        ? new Date(value) : null;
    return date instanceof Date && Number.isFinite(date.getTime()) ? date.toISOString() : null;
  } catch { return null; }
}
const label = (value: unknown, fallback: string) => typeof value === 'string' && value.trim() ? value.trim() : fallback;
async function mapBounded<T, R>(values: T[], concurrency: number, work: (value: T) => Promise<R>): Promise<R[]> {
  const result: R[] = new Array(values.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, async () => {
    for (let index = next++; index < values.length; index = next++) result[index] = await work(values[index]);
  }));
  return result;
}
async function courseOverview(scope: TeacherScope, isCurrent: () => boolean): Promise<TeacherOverviewCourse> {
  const authorized = await authorizeTeacherCourse(scope, isCurrent);
  const db = getDb();
  const [assignmentSnap, sessionSnap] = await Promise.all([
    getDocsFromServer(query(collection(db, 'groups', scope.courseId, 'assignments'), limit(TEACHER_OVERVIEW_LIMITS.assignments + 1))),
    getDocsFromServer(query(collection(db, 'groups', scope.courseId, 'attendanceSessions'),
      where('schemaVersion', '==', 2), where('active', '==', true), limit(TEACHER_OVERVIEW_LIMITS.sessions + 1))),
  ]);
  current(scope, isCurrent);
  let partial = assignmentSnap.docs.length > TEACHER_OVERVIEW_LIMITS.assignments || sessionSnap.docs.length > TEACHER_OVERVIEW_LIMITS.sessions;
  const assignments = await mapBounded(assignmentSnap.docs.slice(0, TEACHER_OVERVIEW_LIMITS.assignments)
    .filter(entry => isTeacherOverviewId(entry.id) && entry.data().published !== false && entry.data().status !== 'draft'), 4,
  async entry => {
    current(scope, isCurrent);
    const row = entry.data();
    const submissions = await getDocsFromServer(query(collection(db, 'groups', scope.courseId, 'assignments', entry.id, 'submissions'),
      limit(TEACHER_OVERVIEW_LIMITS.submissions + 1)));
    current(scope, isCurrent);
    const incomplete = submissions.docs.length > TEACHER_OVERVIEW_LIMITS.submissions;
    if (incomplete) partial = true;
    const pending = submissions.docs.slice(0, TEACHER_OVERVIEW_LIMITS.submissions).filter(submission => {
      const value = submission.data();
      return isTeacherOverviewId(submission.id) && value.userId === submission.id && iso(value.submittedAt) !== null &&
        value.gradePublished !== true;
    }).length;
    return { id: entry.id, title: label(row.title, '未命名作業'), dueAt: iso(row.dueAt), pending, partial: incomplete };
  });
  const confirmed = await authorizeTeacherCourse(scope, isCurrent);
  if (confirmed.role !== authorized.role) throw new TeacherCourseError('課程權限已變更，請重新讀取授課總覽。');
  const sessions = sessionSnap.docs.slice(0, TEACHER_OVERVIEW_LIMITS.sessions).flatMap(entry => {
    const row = entry.data();
    if (!isTeacherOverviewId(entry.id) || row.schemaVersion !== 2 || row.active !== true ||
        (row.sessionId !== undefined && row.sessionId !== entry.id) ||
        (row.groupId !== undefined && row.groupId !== scope.courseId)) return [];
    return [{ id: entry.id, startedAt: iso(row.startedAt), attendeeCount:
      typeof row.attendeeCount === 'number' && Number.isSafeInteger(row.attendeeCount) && row.attendeeCount >= 0
        ? row.attendeeCount : null }];
  }).sort((a, b) => (b.startedAt ?? '').localeCompare(a.startedAt ?? ''));
  return { ...confirmed, assignments: assignments.sort((a, b) => b.pending - a.pending ||
    (a.dueAt ?? '9999').localeCompare(b.dueAt ?? '9999')), sessions,
    canStartAttendance: ['owner', 'instructor'].includes(confirmed.role), partial };
}

/** Membership summaries only locate candidates. Every private course read needs fresh school/group authorization. */
export async function loadTeacherOverview(scope: TeacherOverviewScope, isCurrent = () => true): Promise<TeacherOverview> {
  await schoolAccess(scope, isCurrent);
  const membershipSnap = await getDocsFromServer(query(collection(getDb(), 'users', scope.uid, 'groups'),
    limit(TEACHER_OVERVIEW_LIMITS.memberships + 1)));
  current(scope, isCurrent);
  const candidates = [...new Set(membershipSnap.docs.slice(0, TEACHER_OVERVIEW_LIMITS.memberships)
    .filter(entry => isTeacherOverviewId(entry.id) && entry.data().type === 'course' &&
      (entry.data().groupId === undefined || entry.data().groupId === entry.id) &&
      (entry.data().schoolId === undefined || entry.data().schoolId === scope.schoolId))
    .map(entry => entry.id))];
  let partial = membershipSnap.docs.length > TEACHER_OVERVIEW_LIMITS.memberships || candidates.length > TEACHER_OVERVIEW_LIMITS.courses;
  const results = await mapBounded(candidates.slice(0, TEACHER_OVERVIEW_LIMITS.courses), 3, async courseId => {
    try { return await courseOverview({ ...scope, courseId }, isCurrent); }
    catch (error) {
      current(scope, isCurrent);
      if (!(error instanceof TeacherCourseError)) throw error;
      partial = true;
      return null;
    }
  });
  await schoolAccess(scope, isCurrent);
  const courses = results.filter((course): course is TeacherOverviewCourse => course !== null);
  return { courses, partial: partial || courses.some(course => course.partial) };
}
