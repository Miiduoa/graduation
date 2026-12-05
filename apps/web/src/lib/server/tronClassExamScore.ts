function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function submittedTime(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const match = /^(\d{4}-\d\d-\d\d)[T ]([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.(\d{1,9}))?)?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)?$/.exec(value.trim());
  if (!match) return null;
  const [, date, hour, minute, second = '00', fraction = '', offset = '+08:00'] = match;
  const wall = `${date}T${hour}:${minute}:${second}.${fraction.slice(0, 3).padEnd(3, '0')}`;
  // Date.parse normalizes impossible dates such as February 30. Verify the calendar date first.
  const calendar = Date.parse(`${wall}Z`);
  if (!Number.isFinite(calendar) || new Date(calendar).toISOString() !== `${wall}Z`) return null;
  const ms = Date.parse(wall + offset);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

/** The student's /api/exams/{examId}/submissions response documented by the school read fixture. */
export function ownTronClassExamResult(raw: unknown, courseId: number, examId: number, studentId: number) {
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
  let submittedAt: string | null = null;
  for (const row of raw.submissions) {
    if (!record(row) || !inScope(row) || row.exam_id !== examId || typeof row.id !== 'number' ||
      !Number.isSafeInteger(row.id) || row.id < 1 || attempts.has(row.id)) return null;
    attempts.add(row.id);
    const timestamp = submittedTime(row.submitted_at);
    if (timestamp) {
      if (!submittedAt || timestamp > submittedAt) submittedAt = timestamp;
      if (typeof row.score === 'string' && /^-?\d+(?:\.\d+)?$/.test(row.score) && Number.isFinite(Number(row.score))) {
        hasGradedAttempt = true;
      }
    }
  }
  const score = raw.exam_final_score ?? raw.exam_score;
  return { submittedAt, score: hasGradedAttempt && typeof score === 'number' && Number.isFinite(score) ? score : null };
}
