import { isTronClassLoginSchoolId } from './tronClassLoginSchools';

export type TronClassCourseGrade =
  | { state: 'published'; score: number }
  | { state: 'unpublished' | 'unavailable'; score: null };

/** The bound student's two independently released course scores, never a class gradebook. */
export type TronClassCourseGradesResult = {
  source: 'tronclass';
  /** 連線學校的代號，一定在 TronClass 登入學校清單上。 */
  schoolId: string;
  courseId: number;
  revision: string;
  fetchedAt: string;
  totalScore: TronClassCourseGrade;
  rawScore: TronClassCourseGrade;
};

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function only(value: Record<string, unknown>, keys: readonly string[]): boolean {
  return Object.keys(value).every(key => keys.includes(key));
}

function positiveId(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
}

function grade(value: unknown): TronClassCourseGrade | null {
  if (!record(value) || !only(value, ['state', 'score'])) return null;
  if (value.state === 'published' && typeof value.score === 'number' && Number.isFinite(value.score)) {
    return { state: 'published', score: value.score };
  }
  if ((value.state === 'unpublished' || value.state === 'unavailable') && value.score === null) {
    return { state: value.state, score: null };
  }
  return null;
}

export function decodeTronClassCourseGrades(
  value: unknown,
  expected: { courseId: number; revision: string },
): TronClassCourseGradesResult | null {
  if (!record(value) || !record(expected) || !only(value, ['source', 'schoolId', 'courseId', 'revision', 'fetchedAt', 'totalScore', 'rawScore']) ||
    value.source !== 'tronclass' || !isTronClassLoginSchoolId(value.schoolId) || !positiveId(expected.courseId) ||
    value.courseId !== expected.courseId || typeof expected.revision !== 'string' || !/^[a-f0-9]{32}$/.test(expected.revision) ||
    value.revision !== expected.revision || typeof value.fetchedAt !== 'string' || value.fetchedAt.length !== 24 ||
    !Number.isFinite(Date.parse(value.fetchedAt)) || new Date(value.fetchedAt).toISOString() !== value.fetchedAt) return null;
  const totalScore = grade(value.totalScore);
  const rawScore = grade(value.rawScore);
  if (!totalScore || !rawScore) return null;
  return { source: 'tronclass', schoolId: value.schoolId, courseId: expected.courseId, revision: expected.revision,
    fetchedAt: value.fetchedAt, totalScore, rawScore };
}
