type ExamKind = 'practice' | 'exam' | 'unknown';
type ExamAvailability = 'upcoming' | 'started' | 'closed' | 'unknown';
export type TronClassExamSubmission = { state: 'submitted'; submittedAt: string | null } | { state: 'unknown'; submittedAt: null };

export type TronClassCourseExams = {
  courseId: number;
  revision: string;
  exams: { id: number; title: string; startsAt: string | null; endsAt: string | null; kind?: ExamKind; availability?: ExamAvailability }[];
};

export type TronClassExamScore = {
  courseId: number;
  examId: number;
  revision: string;
  submission?: TronClassExamSubmission;
} & ({ state: 'published'; score: number } | { state: 'unpublished' | 'unavailable'; score: null });

export function decodeTronClassExamScore(value: unknown): TronClassExamScore | null {
  if (!record(value) || !positiveId(value.courseId) || !positiveId(value.examId) ||
    typeof value.revision !== 'string' || !/^[a-f0-9]{32}$/.test(value.revision)) return null;
  const target: Pick<TronClassExamScore, 'courseId' | 'examId' | 'revision' | 'submission'> =
    { courseId: value.courseId, examId: value.examId, revision: value.revision };
  if (value.submission !== undefined) {
    const row = value.submission;
    if (!record(row)) return null;
    if (row.state === 'submitted' && nullableInstant(row.submittedAt))
      target.submission = { state: 'submitted', submittedAt: row.submittedAt };
    else if (row.state === 'unknown' && row.submittedAt === null)
      target.submission = { state: 'unknown', submittedAt: null };
    else return null;
  }
  if (value.state === 'published' && typeof value.score === 'number' && Number.isFinite(value.score)) {
    return { ...target, state: 'published', score: value.score };
  }
  if ((value.state === 'unpublished' || value.state === 'unavailable') && value.score === null) {
    return { ...target, state: value.state, score: null };
  }
  return null;
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function positiveId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function nullableInstant(value: unknown): value is string | null {
  return value === null || (typeof value === 'string' && value.length === 24 &&
    Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value);
}

export function decodeTronClassCourseExams(value: unknown): TronClassCourseExams | null {
  if (!record(value) || !positiveId(value.courseId) ||
    typeof value.revision !== 'string' || !/^[a-f0-9]{32}$/.test(value.revision) ||
    !Array.isArray(value.exams) || value.exams.length > 1000) return null;
  const exams: TronClassCourseExams['exams'] = [];
  const seen = new Set<number>();
  for (const row of value.exams) {
    if (!record(row) || !positiveId(row.id) || seen.has(row.id) ||
      typeof row.title !== 'string' || !row.title.trim() || row.title.length > 300 ||
      !nullableInstant(row.startsAt) || !nullableInstant(row.endsAt)) return null;
    seen.add(row.id);
    const item: TronClassCourseExams['exams'][number] =
      { id: row.id, title: row.title, startsAt: row.startsAt, endsAt: row.endsAt };
    if (row.kind !== undefined) {
      if (row.kind !== 'practice' && row.kind !== 'exam' && row.kind !== 'unknown') return null;
      item.kind = row.kind;
    }
    if (row.availability !== undefined) {
      if (row.availability !== 'started' && row.availability !== 'upcoming' &&
        row.availability !== 'closed' && row.availability !== 'unknown') return null;
      item.availability = row.availability;
    }
    exams.push(item);
  }
  return { courseId: value.courseId, revision: value.revision, exams };
}
