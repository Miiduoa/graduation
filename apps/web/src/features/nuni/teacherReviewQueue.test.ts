import { describe, expect, it, vi } from 'vitest';
import {
  NuniError,
  type NuniAssignment,
  type NuniQuiz,
  type NuniWorkspace,
} from '@campus/shared/src/nuni';
import {
  isTeachingWorkspace,
  readReviewCourse,
  REVIEW_ACTIVITY_BATCH,
  reviewRowState,
  type TeacherReviewApi,
} from './teacherReviewQueue';

const workspace: NuniWorkspace = {
  id: 'cw_11111111-1111-4111-8111-111111111111',
  title: '資料庫',
  state: 'active',
  memberRole: 'owner-teacher',
};
const assignment = (id = 'a1'): NuniAssignment => ({
  id,
  workspaceId: workspace.id,
  title: id,
  instructions: '',
  state: 'open',
  createdAt: '2026-12-01T00:00:00Z',
  closedAt: null,
  dueAt: null,
  unitId: null,
  unitTitle: null,
  submissionCount: 1,
  mySubmission: null,
});
const quiz: NuniQuiz = {
  id: 'q1',
  workspaceId: workspace.id,
  title: '測驗一',
  prompt: '',
  state: 'open',
  createdAt: '2026-12-01T00:00:00Z',
  closedAt: null,
  dueAt: null,
  unitId: null,
  unitTitle: null,
  responseCount: 1,
  myResponse: null,
};
const receipt = {
  platformAccountId: 'pa_22222222-2222-4222-8222-222222222222',
  displayName: '林同學',
  state: 'submitted' as const,
  submittedAt: '2026-12-11T08:00:00Z',
  teacherFeedback: null,
  reviewedAt: null,
};
function api(): TeacherReviewApi {
  return {
    get: vi.fn().mockResolvedValue(workspace),
    assignments: vi.fn().mockResolvedValue([assignment()]),
    quizzes: vi.fn().mockResolvedValue([quiz]),
    submissions: vi
      .fn()
      .mockImplementation(async (_id, assignmentId) => [
        { ...receipt, assignmentId, body: 'private body', files: [] },
      ]),
    quizResponses: vi
      .fn()
      .mockImplementation(async (_id, quizId) => [
        { ...receipt, quizId, answer: 'private answer' },
      ]),
  };
}

describe('teacher review aggregation', () => {
  it('includes only active owner/co-teacher membership and rechecks it before private reads', async () => {
    expect(isTeachingWorkspace(workspace)).toBe(true);
    expect(isTeachingWorkspace({ ...workspace, memberRole: 'co-teacher' })).toBe(true);
    expect(isTeachingWorkspace({ ...workspace, memberRole: 'student' })).toBe(false);
    expect(isTeachingWorkspace({ ...workspace, state: 'archived' })).toBe(false);
    const source = api();
    vi.mocked(source.get).mockResolvedValue({ ...workspace, memberRole: 'student' });
    await expect(readReviewCourse(source, workspace.id, () => true)).rejects.toMatchObject({
      status: 403,
    });
    expect(source.assignments).not.toHaveBeenCalled();
    expect(source.submissions).not.toHaveBeenCalled();
  });

  it('keeps the same student distinct across assignment and quiz without copying answers or files', async () => {
    const result = await readReviewCourse(api(), workspace.id, () => true);
    expect(result.complete).toBe(true);
    expect(result.rows).toHaveLength(2);
    expect(new Set(result.rows.map((row) => row.key)).size).toBe(2);
    expect(JSON.stringify(result)).not.toContain('private body');
    expect(JSON.stringify(result)).not.toContain('private answer');
    expect(result.rows[0]).not.toHaveProperty('files');
  });

  it('limits fanout and continues a large course without rereading completed activities', async () => {
    const source = api();
    vi.mocked(source.quizzes).mockResolvedValue([]);
    vi.mocked(source.assignments).mockResolvedValue(
      Array.from({ length: 25 }, (_, index) => assignment(`a${index}`)),
    );
    let running = 0;
    let peak = 0;
    vi.mocked(source.submissions).mockImplementation(async (_id, assignmentId) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((resolve) => setTimeout(resolve, 0));
      running--;
      return [{ ...receipt, assignmentId, body: '' }];
    });
    const first = await readReviewCourse(source, workspace.id, () => true);
    expect(source.submissions).toHaveBeenCalledTimes(REVIEW_ACTIVITY_BATCH);
    expect(peak).toBe(2);
    expect(first.complete).toBe(false);
    expect(first.remaining).toBe(13);
    const next = await readReviewCourse(source, workspace.id, () => true, first);
    expect(next.rows).toHaveLength(24);
    expect(next.remaining).toBe(1);
    expect(source.get).toHaveBeenCalledTimes(2);
    const final = await readReviewCourse(source, workspace.id, () => true, next);
    expect(final.complete).toBe(true);
    expect(final.rows).toHaveLength(25);
    expect(source.submissions).toHaveBeenCalledTimes(25);
  });

  it('retains successful activities on a partial failure and retries only unread activities', async () => {
    const source = api();
    vi.mocked(source.submissions).mockRejectedValueOnce(new NuniError(503, 'UNAVAILABLE'));
    const partial = await readReviewCourse(source, workspace.id, () => true);
    expect(partial.complete).toBe(false);
    expect(partial.rows.map((row) => row.kind)).toEqual(['quiz']);
    expect(partial.errors).toHaveLength(1);
    const recovered = await readReviewCourse(source, workspace.id, () => true, partial);
    expect(recovered.complete).toBe(true);
    expect(recovered.rows).toHaveLength(2);
    expect(source.quizResponses).toHaveBeenCalledTimes(1);
  });

  it('keeps metadata failures incomplete even if the successfully read kind is empty', async () => {
    const source = api();
    vi.mocked(source.assignments).mockRejectedValueOnce(new NuniError(500, 'FAILED'));
    vi.mocked(source.quizzes).mockResolvedValue([]);
    const partial = await readReviewCourse(source, workspace.id, () => true);
    expect(partial.rows).toEqual([]);
    expect(partial.complete).toBe(false);
    expect(partial.errors).toHaveLength(1);
  });

  it.each([401, 403, 404])(
    'rejects the whole course on %s and does not return stale prior rows',
    async (status) => {
      const source = api();
      const previous = await readReviewCourse(source, workspace.id, () => true);
      vi.mocked(source.assignments).mockRejectedValue(new NuniError(status, 'ACCESS_CHANGED'));
      await expect(
        readReviewCourse(source, workspace.id, () => true, previous),
      ).rejects.toMatchObject({ status });
    },
  );

  it('does not start receipt reads when a session expires during metadata loading', async () => {
    const source = api();
    let active = true;
    vi.mocked(source.assignments).mockImplementation(async () => {
      active = false;
      return [assignment()];
    });
    await expect(readReviewCourse(source, workspace.id, () => active)).rejects.toMatchObject({
      code: 'SESSION_CHANGED',
    });
    expect(source.submissions).not.toHaveBeenCalled();
    expect(source.quizResponses).not.toHaveBeenCalled();
  });

  it('distinguishes first feedback, resubmissions and current feedback by submitted time', async () => {
    const {
      rows: [row],
    } = await readReviewCourse(api(), workspace.id, () => true);
    expect(reviewRowState(row)).toBe('first');
    expect(
      reviewRowState({ ...row, teacherFeedback: '請補充', reviewedAt: '2026-12-10T08:00:00Z' }),
    ).toBe('resubmitted');
    expect(
      reviewRowState({ ...row, teacherFeedback: '已確認', reviewedAt: '2026-12-12T08:00:00Z' }),
    ).toBe('reviewed');
  });
});
