import { collection, doc, getDoc, getDocs, type SnapshotMetadata } from 'firebase/firestore';
import { parseTaipeiInstant, taipeiDayKey } from '@campus/shared/src/taipeiTime';
import { getDb, isFirebaseConfigured } from './firebase';
import type { MaterialSearchSeed } from './courseMaterials';

export interface HomeCourse {
  schoolId?: string;
  id: string;
  name: string;
  role: string;
  unreadCount: number;
  href?: string;
}
export interface HomeTask {
  /** A school binding confirmed with the membership, work and submission reads. */
  schoolId?: string;
  kind?: 'assignment' | 'quiz';
  id: string;
  courseId: string;
  courseName: string;
  title: string;
  dueAt: string | null;
  href?: string;
  acceptsLate?: boolean;
}
export interface HomeMaterial {
  id: string;
  courseId: string;
  courseName: string;
  title: string;
  unitTitle: string | null;
  createdAt: string;
  href: string;
}
/** Published teacher feedback visible to the signed-in student. */
export interface HomeFeedback {
  kind: 'assignment' | 'quiz';
  id: string;
  courseId: string;
  courseName: string;
  title: string;
  feedback: string;
  score: number | null;
  reviewedAt: string | null;
  /** Student submission time; used to warn when published feedback predates a later resubmit. */
  submittedAt?: string | null;
  href: string;
}

export function isPublishedHomeGrade(row: {
  gradePublished?: unknown;
  gradeFeedback?: unknown;
  gradeScore?: unknown;
}): boolean {
  if (row.gradePublished !== true) return false;
  const hasFeedback =
    typeof row.gradeFeedback === 'string' && row.gradeFeedback.trim().length > 0;
  const hasScore = typeof row.gradeScore === 'number' && Number.isFinite(row.gradeScore);
  return hasFeedback || hasScore;
}

export function feedbackPredatesSubmission(
  reviewedAt: string | null | undefined,
  submittedAt: string | null | undefined,
): boolean {
  if (!reviewedAt || !submittedAt) return false;
  const reviewed = parseTaipeiInstant(reviewedAt);
  const submitted = parseTaipeiInstant(submittedAt);
  return reviewed !== null && submitted !== null && reviewed < submitted;
}
export interface HomeData {
  tasksError?: string | null;
  /** The calendar could not confirm every deadline against current server data. */
  tasksUnconfirmed?: true;
  courses: HomeCourse[];
  tasks: HomeTask[];
  /** Newest published teacher feedback across enrolled courses (student view). */
  recentFeedback?: HomeFeedback[];
  materials?: HomeMaterial[];
  /** Set when materials could not be read; assignments and feedback may still be present. */
  materialsError?: string | null;
  /** Successful material reads the today-page search box can reuse without another round-trip. */
  materialSearchSeed?: MaterialSearchSeed;
  unreadCount: number;
  archivedCount?: number;
}

const FEEDBACK_LIMIT = 8;

export function isRetryableSchoolReadCode(code: unknown): boolean {
  return typeof code === 'string' && [
    'unavailable', 'deadline-exceeded', 'aborted', 'resource-exhausted', 'internal', 'unknown',
  ].includes(code);
}

function serverConfirmed({ metadata }: { metadata: SnapshotMetadata }): boolean {
  return metadata?.fromCache === false && metadata.hasPendingWrites === false;
}

function dateString(value: unknown): string | null {
  if (!value) return null;
  const timestamp = value as { toDate?: () => Date };
  const date =
    typeof timestamp.toDate === 'function' ? timestamp.toDate() : new Date(String(value));
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function assignmentDeadline(value: unknown): string | null {
  if (typeof value !== 'string') return dateString(value);
  const raw = value.trim();
  const instant = parseTaipeiInstant(raw);
  if (instant === null) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return taipeiDayKey(instant) === raw ? raw : null;
  return new Date(instant).toISOString();
}

function coursePath(courseId: string): string {
  return `/course/${encodeURIComponent(courseId)}`;
}

function assignmentHref(courseId: string, assignmentId: string, quizLike: boolean): string {
  const hash = quizLike ? 'quiz' : 'assignment';
  return `${coursePath(courseId)}#${hash}-${encodeURIComponent(assignmentId)}`;
}

function sortFeedback(rows: HomeFeedback[]): HomeFeedback[] {
  return rows
    .sort(
      (a, b) =>
        (b.reviewedAt ? parseTaipeiInstant(b.reviewedAt) ?? 0 : 0) -
        (a.reviewedAt ? parseTaipeiInstant(a.reviewedAt) ?? 0 : 0),
    )
    .slice(0, FEEDBACK_LIMIT);
}

export async function loadHomeData(
  uid: string,
  { forCalendar = false } = {},
): Promise<HomeData> {
  if (!uid || !isFirebaseConfigured()) throw new Error('校園服務尚未連線，請稍後再試。');
  const db = getDb();
  let tasksUnconfirmed = false;
  let missingTaskRead = false;
  let checkedAnyWork = false;
  function onTaskReadFailure(error: unknown): null {
    const code = (error as { code?: unknown } | null)?.code;
    if (
      code === 'unauthenticated' ||
      code === 'permission-denied' ||
      (!forCalendar && !isRetryableSchoolReadCode(code))
    ) {
      throw error;
    }
    missingTaskRead = true;
    return null;
  }
  function observeTaskRead(snapshot: { metadata: SnapshotMetadata }) {
    if (forCalendar && !serverConfirmed(snapshot)) tasksUnconfirmed = true;
  }
  const memberships = await getDocs(collection(db, 'users', uid, 'groups'));
  observeTaskRead(memberships);
  const courses = memberships.docs.flatMap((entry): HomeCourse[] => {
    observeTaskRead(entry);
    const row = entry.data();
    if (row.type !== 'course' || row.status !== 'active') return [];
    const id = String(row.groupId ?? entry.id);
    return [
      {
        id,
        ...(serverConfirmed(memberships) && serverConfirmed(entry) && typeof row.schoolId === 'string' && row.schoolId
          ? { schoolId: row.schoolId } : {}),
        name: String(row.name ?? '未命名課程'),
        role: String(row.role ?? 'member'),
        unreadCount: Number(row.unreadCount) || 0,
        href: coursePath(id),
      },
    ];
  });
  const tasks: HomeTask[] = [];
  const recentFeedback: HomeFeedback[] = [];
  await Promise.all(
    courses.map(async (course) => {
      if (['owner', 'instructor', 'moderator'].includes(course.role)) return;
      const assignments = await getDocs(collection(db, 'groups', course.id, 'assignments')).catch(
        onTaskReadFailure,
      );
      if (!assignments) return;
      observeTaskRead(assignments);
      if (!assignments.docs.length) checkedAnyWork = true;
      await Promise.all(
        assignments.docs.map(async (entry) => {
          observeTaskRead(entry);
          const assignment = entry.data();
          if (assignment.published === false || assignment.status === 'draft') {
            checkedAnyWork = true;
            return;
          }
          // Closed work has no pending deadline, even if its feedback cannot be read.
          if (assignment.status === 'closed') checkedAnyWork = true;
          const quizLike = ['quiz', 'exam'].includes(String(assignment.type ?? ''));
          const kind: HomeTask['kind'] = quizLike ? 'quiz' : 'assignment';
          const href = assignmentHref(course.id, entry.id, quizLike);
          const title = String(assignment.title ?? '未命名作業');
          const submission = await getDoc(
            doc(db, 'groups', course.id, 'assignments', entry.id, 'submissions', uid),
          ).catch(onTaskReadFailure);
          if (!submission) return;
          checkedAnyWork = true;
          observeTaskRead(submission);
          if (submission.exists()) {
            const row = submission.data();
            const submittedAt = dateString(row.submittedAt);
            if (isPublishedHomeGrade(row)) {
              recentFeedback.push({
                kind,
                id: entry.id,
                courseId: course.id,
                courseName: course.name,
                title,
                feedback: typeof row.gradeFeedback === 'string' ? row.gradeFeedback : '',
                score:
                  typeof row.gradeScore === 'number' && Number.isFinite(row.gradeScore)
                    ? row.gradeScore
                    : null,
                reviewedAt: dateString(row.gradePublishedAt),
                submittedAt,
                href,
              });
            }
            if (row.submittedAt) return;
          }
          if (assignment.status === 'closed') return;
          tasks.push({
            ...(course.schoolId && serverConfirmed(assignments) && serverConfirmed(entry) && serverConfirmed(submission)
              ? { schoolId: course.schoolId } : {}),
            kind,
            id: entry.id,
            courseId: course.id,
            courseName: course.name,
            title,
            dueAt: assignmentDeadline(assignment.dueAt),
            href,
            acceptsLate: assignment.allowLateSubmission === true,
          });
        }),
      );
    }),
  );
  if (forCalendar && missingTaskRead && !checkedAnyWork) throw new Error('目前無法確認課程期限。');
  tasks.sort(
    (a, b) =>
      (a.dueAt ? parseTaipeiInstant(a.dueAt) ?? Infinity : Infinity) -
      (b.dueAt ? parseTaipeiInstant(b.dueAt) ?? Infinity : Infinity),
  );
  return {
    courses,
    tasks,
    ...(forCalendar && (tasksUnconfirmed || missingTaskRead) ? { tasksUnconfirmed: true } : {}),
    ...(!forCalendar && missingTaskRead ? { tasksError: '部分課業紀錄暫時讀不到，請重試以確認完整的待辦。' } : {}),
    recentFeedback: sortFeedback(recentFeedback),
    unreadCount: courses.reduce((sum, course) => sum + course.unreadCount, 0),
  };
}
