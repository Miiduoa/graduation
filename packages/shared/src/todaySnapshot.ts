import { parseTaipeiInstant, taipeiDayKey } from './taipeiTime';

export type DataSourceId = 'nuni' | 'school' | 'tronclass' | 'personal_import';

export type TaskUrgency = 'overdue' | 'due_soon' | 'upcoming' | 'undated';

export type SyncHealthStatus = 'idle' | 'loading' | 'healthy' | 'partial' | 'degraded';

export interface CanonicalCourse {
  canonicalId: string;
  source: DataSourceId;
  sourceId: string;
  schoolId?: string;
  name: string;
  role: string;
  isTeaching: boolean;
  unreadCount: number;
  href: string;
}

export interface CanonicalTask {
  canonicalId: string;
  source: DataSourceId;
  sourceId: string;
  courseId: string;
  courseName: string;
  schoolId?: string;
  kind: 'assignment' | 'quiz';
  title: string;
  dueAt: string | null;
  dueMs: number | null;
  urgency: TaskUrgency;
  acceptsLate: boolean;
  href: string;
}

export interface CanonicalFeedback {
  canonicalId: string;
  source: DataSourceId;
  kind: 'assignment' | 'quiz';
  courseId: string;
  courseName: string;
  title: string;
  feedback: string;
  score: number | null;
  reviewedAt: string | null;
  submittedAt: string | null;
  href: string;
}

export interface SourceHealth {
  source: DataSourceId;
  loading: boolean;
  error: string | null;
  partialError: string | null;
  updatedAt: string | null;
}

export interface SourceSnapshotInput {
  source: DataSourceId;
  loading: boolean;
  error?: string | null;
  partialError?: string | null;
  updatedAt?: Date | string | null;
  unreadCount?: number;
  courses?: Array<{
    id: string;
    schoolId?: string;
    name: string;
    role: string;
    unreadCount?: number;
    href?: string;
  }>;
  tasks?: Array<{
    id: string;
    schoolId?: string;
    kind?: 'assignment' | 'quiz';
    courseId: string;
    courseName: string;
    title: string;
    dueAt: string | null;
    href?: string;
    acceptsLate?: boolean;
  }>;
  recentFeedback?: Array<{
    kind: 'assignment' | 'quiz';
    id: string;
    courseId: string;
    courseName: string;
    title: string;
    feedback: string;
    score: number | null;
    reviewedAt: string | null;
    submittedAt?: string | null;
    href: string;
  }>;
}

export interface TodaySnapshot {
  courses: CanonicalCourse[];
  teachingCourses: CanonicalCourse[];
  studyingCourses: CanonicalCourse[];
  tasks: CanonicalTask[];
  recentFeedback: CanonicalFeedback[];
  unreadCount: number;
  sources: SourceHealth[];
  syncStatus: SyncHealthStatus;
  hasConfirmedAllSources: boolean;
  lastUpdatedAt: string | null;
}

const TEACHING_ROLES = new Set([
  'owner',
  'instructor',
  'moderator',
  'owner-teacher',
  'co-teacher',
]);

const DUE_SOON_WINDOW_MS = 24 * 60 * 60 * 1000;
const URGENCY_RANK: Record<TaskUrgency, number> = {
  overdue: 0,
  due_soon: 1,
  upcoming: 2,
  undated: 3,
};

export function isTeachingCourseRole(role: string): boolean {
  return TEACHING_ROLES.has(role);
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * The instant a deadline falls on, or null when it cannot be read.
 *
 * A bare date ("2026-12-07") means the whole Taipei day, as course pages show it, so the work is due
 * when that day ends. `Date.parse` reads it as UTC midnight, which is 08:00 in Taipei, and would call
 * the work overdue all through its due day. A date-time without a zone is Taipei wall time, whatever
 * zone the device is in.
 */
export function taskDueMs(dueAt: string | null | undefined): number | null {
  if (typeof dueAt !== 'string') return null;
  const text = dueAt.trim();
  if (!DATE_ONLY.test(text)) return parseTaipeiInstant(text);
  const end = parseTaipeiInstant(`${text}T23:59:59`);
  // An impossible date ("02-30") rolls over into another day; it is not a deadline.
  return end !== null && taipeiDayKey(end) === text ? end : null;
}

export function classifyTaskUrgency(dueAt: string | null, nowMs: number): {
  dueMs: number | null;
  urgency: TaskUrgency;
} {
  const parsed = taskDueMs(dueAt);
  if (parsed === null) return { dueMs: null, urgency: 'undated' };
  if (parsed < nowMs) return { dueMs: parsed, urgency: 'overdue' };
  if (parsed - nowMs <= DUE_SOON_WINDOW_MS) return { dueMs: parsed, urgency: 'due_soon' };
  return { dueMs: parsed, urgency: 'upcoming' };
}

function toIsoString(value: Date | string | null | undefined): string | null {
  if (!value) return null;
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }
  return Number.isFinite(value.getTime()) ? value.toISOString() : null;
}

export function computeSyncHealth(sources: SourceHealth[]): SyncHealthStatus {
  if (sources.length === 0) return 'idle';
  if (sources.every((s) => s.loading && !s.updatedAt)) return 'loading';
  const errorCount = sources.filter((s) => Boolean(s.error)).length;
  const partialCount = sources.filter((s) => Boolean(s.partialError)).length;
  if (errorCount === sources.length) return 'degraded';
  if (errorCount > 0 || partialCount > 0) return 'partial';
  if (sources.some((s) => s.loading)) return 'loading';
  return 'healthy';
}

export function mergeTodaySnapshots(
  inputs: SourceSnapshotInput[],
  nowMs: number = Date.now(),
): TodaySnapshot {
  const courseMap = new Map<string, CanonicalCourse>();
  const taskMap = new Map<string, CanonicalTask>();
  const feedbackMap = new Map<string, CanonicalFeedback>();
  const sources: SourceHealth[] = [];
  let unreadCount = 0;

  for (const input of inputs) {
    const updatedAt = toIsoString(input.updatedAt);
    sources.push({
      source: input.source,
      loading: input.loading,
      error: input.error ?? null,
      partialError: input.partialError ?? null,
      updatedAt,
    });
    unreadCount += input.unreadCount ?? 0;

    for (const raw of input.courses ?? []) {
      const canonicalId = `${input.source}:course:${raw.id}`;
      if (courseMap.has(canonicalId)) continue;
      courseMap.set(canonicalId, {
        canonicalId,
        source: input.source,
        sourceId: raw.id,
        schoolId: raw.schoolId,
        name: raw.name,
        role: raw.role,
        isTeaching: isTeachingCourseRole(raw.role),
        unreadCount: raw.unreadCount ?? 0,
        href: raw.href ?? `/course/${encodeURIComponent(raw.id)}`,
      });
    }

    for (const raw of input.tasks ?? []) {
      const kind = raw.kind ?? 'assignment';
      const canonicalId = `${input.source}:task:${kind}:${raw.courseId}:${raw.id}`;
      if (taskMap.has(canonicalId)) continue;
      const { dueMs, urgency } = classifyTaskUrgency(raw.dueAt, nowMs);
      taskMap.set(canonicalId, {
        canonicalId,
        source: input.source,
        sourceId: raw.id,
        courseId: raw.courseId,
        courseName: raw.courseName,
        schoolId: raw.schoolId,
        kind,
        title: raw.title,
        dueAt: raw.dueAt,
        dueMs,
        urgency,
        acceptsLate: raw.acceptsLate ?? false,
        href: raw.href ?? `/course/${encodeURIComponent(raw.courseId)}`,
      });
    }

    for (const raw of input.recentFeedback ?? []) {
      const canonicalId = `${input.source}:feedback:${raw.kind}:${raw.courseId}:${raw.id}`;
      if (feedbackMap.has(canonicalId)) continue;
      feedbackMap.set(canonicalId, {
        canonicalId,
        source: input.source,
        kind: raw.kind,
        courseId: raw.courseId,
        courseName: raw.courseName,
        title: raw.title,
        feedback: raw.feedback,
        score: raw.score,
        reviewedAt: raw.reviewedAt,
        submittedAt: raw.submittedAt ?? null,
        href: raw.href,
      });
    }
  }

  const courses = Array.from(courseMap.values());
  const teachingCourses = courses.filter((c) => c.isTeaching);
  const studyingCourses = courses.filter((c) => c.role === 'student' || c.role === 'member');

  const tasks = Array.from(taskMap.values()).sort((a, b) => {
    const rankDiff = URGENCY_RANK[a.urgency] - URGENCY_RANK[b.urgency];
    if (rankDiff !== 0) return rankDiff;
    const dueDiff = (a.dueMs ?? Number.POSITIVE_INFINITY) - (b.dueMs ?? Number.POSITIVE_INFINITY);
    if (a.dueMs !== b.dueMs) return dueDiff;
    return a.title.localeCompare(b.title, 'zh-TW');
  });

  const recentFeedback = Array.from(feedbackMap.values())
    .sort((a, b) => (parseTaipeiInstant(b.reviewedAt ?? '') ?? 0) - (parseTaipeiInstant(a.reviewedAt ?? '') ?? 0))
    .slice(0, 8);

  const updatedTimestamps = sources
    .map((s) => (s.updatedAt ? Date.parse(s.updatedAt) : null))
    .filter((ms): ms is number => ms !== null && Number.isFinite(ms));

  const lastUpdatedAt = updatedTimestamps.length
    ? new Date(Math.max(...updatedTimestamps)).toISOString()
    : null;

  const hasConfirmedAllSources =
    sources.length > 0 &&
    sources.every((s) => Boolean(s.updatedAt) && !s.loading && !s.error && !s.partialError);

  return {
    courses,
    teachingCourses,
    studyingCourses,
    tasks,
    recentFeedback,
    unreadCount,
    sources,
    syncStatus: computeSyncHealth(sources),
    hasConfirmedAllSources,
    lastUpdatedAt,
  };
}

export function selectFocusTasks(tasks: CanonicalTask[], limit = 3): CanonicalTask[] {
  return tasks.slice(0, Math.max(0, limit));
}
