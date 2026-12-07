import { NuniError } from '@campus/shared/src/nuni';
import type { TronClassCourseGrade } from '@campus/shared/src/tronClassCourseGrades';

export type CourseGradePublication = {
  totalScore: TronClassCourseGrade['state'];
  rawScore: TronClassCourseGrade['state'];
};

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function inScope(row: Record<string, unknown>, courseId: number, studentId: number): boolean {
  return !('error' in row || 'errors' in row || row.success === false ||
    (typeof row.status === 'number' && row.status >= 400)) &&
    (row.course_id === undefined || row.course_id === courseId) &&
    (row.user_id === undefined || row.user_id === studentId) &&
    (row.student_id === undefined || row.student_id === studentId) &&
    (row.user === undefined || (record(row.user) && row.user.id === studentId)) &&
    (row.student === undefined || (record(row.student) && row.student.id === studentId));
}

function payload(raw: unknown, key: string, courseId: number, studentId: number): Record<string, unknown> {
  if (!record(raw) || !inScope(raw, courseId, studentId) || !record(raw[key]) ||
    !inScope(raw[key], courseId, studentId)) throw new NuniError(502, 'TRONCLASS_INVALID_SOURCE');
  return raw[key];
}

function publication(type: unknown, timePassed: unknown): TronClassCourseGrade['state'] {
  if (type === 'immediate_announce') return 'published';
  if (type === 'no_announce') return 'unpublished';
  if (type === 'timed_announce') {
    if (timePassed === true) return 'published';
    if (timePassed === false) return 'unpublished';
  }
  return 'unavailable';
}

/** Official student-score controller 160182, 79137.cf5b6a1f.js (2026-12-06). */
export function parseTronClassCourseGradePublication(raw: unknown, courseId: number, studentId: number): CourseGradePublication {
  const row = payload(raw, 'announce_score_settings', courseId, studentId);
  // Each release is independent. Do not infer a release from a date, a truthy
  // string, or the legacy UI's permissive fallback when settings are absent.
  return {
    totalScore: publication(row.announce_score_type, row.is_announce_score_time_passed),
    rawScore: publication(row.announce_raw_score_type, row.is_announce_raw_score_time_passed),
  };
}

/** Fixed /api/course/{id}/student-self-score: the school session selects its owner. */
export function parseTronClassOwnCourseScores(raw: unknown, courseId: number, studentId: number) {
  const row = payload(raw, 'self_score', courseId, studentId);
  const finite = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null;
  // The public model exposes only these scalar scores. Missing, textual, or
  // structured values are not a numeric grade and must never become zero.
  return { totalScore: finite(row.total_score), rawScore: finite(row.raw_score) };
}

export function releasedCourseGrade(
  before: TronClassCourseGrade['state'], after: TronClassCourseGrade['state'], score: number | null,
): TronClassCourseGrade {
  if (before === 'published' && after === 'published' && score !== null) return { state: 'published', score };
  return { state: after === 'unpublished' ? 'unpublished' : 'unavailable', score: null };
}
