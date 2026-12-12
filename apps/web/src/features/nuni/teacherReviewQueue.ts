import {
  NuniError,
  nuniErrorMessage,
  type createNuniClasses,
  type NuniAssignment,
  type NuniQuiz,
  type NuniWorkspace,
} from '@campus/shared/src/nuni';
import { needsFeedbackReview } from '@campus/shared/src/lmsReviewQueue';

export const REVIEW_COURSE_BATCH = 4;
export const REVIEW_ACTIVITY_BATCH = 12;
export const REVIEW_CONCURRENCY = 2;

export type TeacherReviewApi = Pick<
  ReturnType<typeof createNuniClasses>,
  'get' | 'assignments' | 'quizzes' | 'submissions' | 'quizResponses'
>;
export type ReviewKind = 'assignment' | 'quiz';
export type TeacherReviewRow = {
  key: string;
  workspaceId: string;
  courseTitle: string;
  kind: ReviewKind;
  activityId: string;
  activityTitle: string;
  dueAt: string | null;
  platformAccountId: string;
  displayName: string;
  submittedAt: string;
  reviewedAt: string | null;
  teacherFeedback: string | null;
};
export type ReviewCoursePage = {
  workspace: NuniWorkspace;
  rows: TeacherReviewRow[];
  loaded: string[];
  remaining: number;
  errors: string[];
  complete: boolean;
};

export function isTeachingWorkspace(workspace: NuniWorkspace) {
  return (
    workspace.state === 'active' &&
    (workspace.memberRole === 'owner-teacher' || workspace.memberRole === 'co-teacher')
  );
}

export function reviewSessionExpired(error: unknown) {
  return error instanceof NuniError && (error.status === 401 || error.code === 'SESSION_CHANGED');
}

function stopsCourseRead(error: unknown) {
  return (
    reviewSessionExpired(error) || (error instanceof NuniError && [403, 404].includes(error.status))
  );
}

/** Workers stop taking new jobs as soon as their scope expires. */
export async function inReviewBatches<T>(
  values: readonly T[],
  visit: (value: T) => Promise<void>,
  active: () => boolean,
  concurrency = REVIEW_CONCURRENCY,
) {
  let index = 0;
  await Promise.all(
    Array.from({ length: Math.min(concurrency, values.length) }, async () => {
      while (active()) {
        const current = index++;
        if (current >= values.length) return;
        await visit(values[current]);
      }
    }),
  );
}

export function reviewRowState(row: TeacherReviewRow): 'first' | 'resubmitted' | 'reviewed' {
  if (!needsFeedbackReview(row)) return 'reviewed';
  return row.teacherFeedback?.trim() && row.reviewedAt ? 'resubmitted' : 'first';
}

/** Each continuation rechecks membership; no bodies, answers or file URLs leave this reader. */
export async function readReviewCourse(
  api: TeacherReviewApi,
  workspaceId: string,
  active: () => boolean,
  previous?: ReviewCoursePage,
): Promise<ReviewCoursePage> {
  const check = () => {
    if (!active()) throw new NuniError(409, 'SESSION_CHANGED');
  };
  check();
  const workspace = await api.get(workspaceId);
  check();
  if (!isTeachingWorkspace(workspace)) throw new NuniError(403, 'TEACHER_ACCESS_REQUIRED');
  const results = await Promise.allSettled([
    api.assignments(workspaceId),
    api.quizzes(workspaceId),
  ]);
  check();
  for (const result of results) {
    if (result.status === 'rejected' && stopsCourseRead(result.reason)) throw result.reason;
  }
  const errors: string[] = [];
  const activities: { kind: ReviewKind; item: NuniAssignment | NuniQuiz; key: string }[] = [];
  results.forEach((result, index) => {
    const kind = index === 0 ? 'assignment' : 'quiz';
    if (result.status === 'rejected') {
      errors.push(`${kind === 'assignment' ? '作業' : '測驗'}：${nuniErrorMessage(result.reason)}`);
      return;
    }
    result.value.forEach((item) => activities.push({ kind, item, key: `${kind}:${item.id}` }));
  });
  const available = new Set(activities.map((activity) => activity.key));
  const loaded = new Set((previous?.loaded ?? []).filter((key) => available.has(key)));
  let rows = (previous?.rows ?? []).filter((row) => available.has(`${row.kind}:${row.activityId}`));
  const next = activities
    .filter((activity) => !loaded.has(activity.key))
    .slice(0, REVIEW_ACTIVITY_BATCH);
  let fatal: unknown;
  await inReviewBatches(
    next,
    async ({ kind, item, key }) => {
      try {
        check();
        const receipts =
          kind === 'assignment'
            ? await api.submissions(workspaceId, item.id)
            : await api.quizResponses(workspaceId, item.id);
        check();
        if (fatal) return;
        loaded.add(key);
        rows = rows.concat(
          receipts.map((receipt) => ({
            key: `${workspaceId}:${key}:${receipt.platformAccountId}`,
            workspaceId,
            courseTitle: workspace.title,
            kind,
            activityId: item.id,
            activityTitle: item.title,
            dueAt: item.dueAt,
            platformAccountId: receipt.platformAccountId,
            displayName: receipt.displayName,
            submittedAt: receipt.submittedAt,
            reviewedAt: receipt.reviewedAt,
            teacherFeedback: receipt.teacherFeedback,
          })),
        );
      } catch (error) {
        if (stopsCourseRead(error)) fatal = error;
        else errors.push(`${item.title}：${nuniErrorMessage(error)}`);
      }
    },
    () => active() && !fatal,
  );
  check();
  if (fatal) throw fatal;
  const remaining = activities.length - loaded.size;
  return {
    workspace,
    rows,
    loaded: [...loaded],
    remaining,
    errors,
    complete: remaining === 0 && errors.length === 0,
  };
}
