import { parseTaipeiInstant } from '@campus/shared/src/taipeiTime';

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

/** The student's /api/exams/{examId}/submissions response documented by the school read fixture. */
export function ownTronClassExamScore(raw: unknown, courseId: number, examId: number, studentId: number): number | null {
  function inScope(row: Record<string, unknown>) {
    return !('error' in row || 'errors' in row || row.success === false) &&
      (row.course_id === undefined || row.course_id === courseId) &&
      (row.exam_id === undefined || row.exam_id === examId) &&
      (row.user_id === undefined || row.user_id === studentId) &&
      (row.student_id === undefined || row.student_id === studentId) &&
      (row.student === undefined || (record(row.student) && row.student.id === studentId)) &&
      (row.user === undefined || (record(row.user) && row.user.id === studentId));
  }
  if (!record(raw) || !inScope(raw) || !Array.isArray(raw.submissions) ||
    !raw.submissions.length || raw.submissions.length > 1000) return null;
  const attempts = new Set<number>();
  let hasGradedAttempt = false;
  for (const row of raw.submissions) {
    if (!record(row) || !inScope(row) || row.exam_id !== examId || typeof row.id !== 'number' ||
      !Number.isSafeInteger(row.id) || row.id < 1 || attempts.has(row.id)) return null;
    attempts.add(row.id);
    if (typeof row.submitted_at === 'string' && parseTaipeiInstant(row.submitted_at) !== null &&
      typeof row.score === 'string' && /^-?\d+(?:\.\d+)?$/.test(row.score) && Number.isFinite(Number(row.score))) hasGradedAttempt = true;
  }
  if (!hasGradedAttempt) return null;
  const score = raw.exam_final_score ?? raw.exam_score;
  return typeof score === 'number' && Number.isFinite(score) ? score : null;
}
