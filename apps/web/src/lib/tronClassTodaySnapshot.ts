import { authorizedTronClassStudentCourse } from '@campus/shared/src/tronClassCourseRole';
import type { HomeData } from './homeOverview';
import { parseTaipeiInstant } from '@campus/shared/src/taipeiTime';
import { schoolCourseHref } from './schoolCourseRoutes';
import {
  TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS,
  TRONCLASS_SNAPSHOT_MAX_AGE_MS,
} from './tronClassSnapshotContinuity';
import type { TronClassSnapshot } from './tronClassIntegrationTypes';
import type { TronClassCourseworkView } from './useTronClassCoursework';

export type TronClassTodaySource = {
  data?: HomeData;
  error: string | null;
  loading: boolean;
  updatedAt: Date | null;
  requiresConnection?: boolean;
  revision?: string;
};

/** Display adapter only. Every item still opens the original school's guarded course view. */
export function tronClassHomeData(snapshot: TronClassSnapshot): HomeData {
  const validId = (id: number) => Number.isSafeInteger(id) && id > 0;
  const seen = new Set<string>();
  const invalid = !/^[a-f0-9]{32}$/.test(snapshot.revision) ||
    snapshot.courses.some(course => !validId(course.id)) ||
    new Set(snapshot.courses.map(course => course.id)).size !== snapshot.courses.length ||
    snapshot.homework.some(item => {
      const key = `${item.courseId}:${item.id}`;
      if (!validId(item.courseId) || !validId(item.id) || seen.has(key) ||
        !snapshot.courses.some(course => course.id === item.courseId)) return true;
      seen.add(key);
      return false;
    });
  if (invalid) return { courses: [], tasks: [], unreadCount: 0,
    tasksError: '學校課程來源無法核對，請重新讀取。' };
  const courses = new Map(snapshot.courses.map(course => [course.id, course]));
  const homework = snapshot.homework.filter(item =>
    authorizedTronClassStudentCourse(courses.get(item.courseId)));
  const unknownRoles = snapshot.courses.some(course => course.courseRole !== 'student' && course.courseRole !== 'teacher');
  const issues = [
    ...(snapshot.partial || snapshot.errors.length > 0 ? ['部分學校課程資料尚未取得。'] : []),
    ...(unknownRoles ? ['部分學校課程的修課身分尚未確認。'] : []),
    ...(homework.some(item => item.submitted !== false && item.submitted !== true) ? ['部分作業的繳交狀態尚未確認。'] : []),
    ...(homework.some(item => item.deadline && parseTaipeiInstant(item.deadline) === null)
      ? ['部分作業的截止時間尚未確認。'] : []),
  ];
  return {
    courses: snapshot.courses.map(course => ({
      id: String(course.id),
      schoolId: 'pu',
      name: course.name,
      // Unknown roles remain unknown; this projection never grants course access.
      role: course.courseRole === 'teacher' ? 'instructor' : course.courseRole ?? 'unknown',
      unreadCount: 0,
      href: schoolCourseHref(course.id, { revision: snapshot.revision }),
    })),
    tasks: homework.filter(item => item.submitted === false &&
      (!item.deadline || parseTaipeiInstant(item.deadline) !== null)).map(item => ({
      id: String(item.id),
      schoolId: 'pu',
      courseId: String(item.courseId),
      courseName: item.courseName,
      kind: 'assignment',
      title: item.title,
      dueAt: item.deadline,
      href: schoolCourseHref(item.courseId, { homeworkId: item.id, revision: snapshot.revision }),
    })),
    ...(issues.length ? { tasksError: issues.join(' ') } : {}),
    unreadCount: 0,
  };
}

/** Consume only the view already verified by useTronClassCoursework; never read a second cache. */
export function tronClassTodaySource(view: TronClassCourseworkView, now = Date.now()): TronClassTodaySource | null {
  if (view.phase === 'disabled') return null;
  const loading = view.phase === 'checking' || view.phase === 'reading';
  const connection = view.connection;
  const snapshot = view.snapshot;
  const fetchedAt = snapshot ? Date.parse(snapshot.fetchedAt) : NaN;
  const age = now - fetchedAt;
  const verified = (view.phase === 'ready' || view.phase === 'reading') && Number.isFinite(now) &&
    connection?.connected && connection.schoolId === 'pu' &&
    typeof connection.revision === 'string' && /^[a-f0-9]{32}$/.test(connection.revision) &&
    connection.revision === snapshot?.revision &&
    (connection.expiresAt === null || Date.parse(connection.expiresAt) > now) &&
    Number.isFinite(age) && age < TRONCLASS_SNAPSHOT_MAX_AGE_MS && age >= -TRONCLASS_SNAPSHOT_CLOCK_SKEW_MS;
  const data = verified && snapshot ? tronClassHomeData(snapshot) : undefined;
  const cachedNotice = '顯示上次讀取的課務，可重新讀取以更新。';
  return {
    ...(data ? { data, revision: snapshot!.revision } : {}),
    loading,
    updatedAt: data ? new Date(fetchedAt) : null,
    error: loading ? null : view.message && view.message !== cachedNotice
      ? view.message
      : !data ? '尚未取得學校課程，請重新讀取。' : null,
    ...(view.phase === 'disconnected' ? { requiresConnection: true } : {}),
  };
}
