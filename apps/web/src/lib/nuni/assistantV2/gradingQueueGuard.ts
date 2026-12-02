import { courseIdentifier, courseVersion } from '@campus/shared/src/courseAccess';
import { parseAssignmentReviewQueue } from '@campus/shared/src/courseAccessClient';
import { fail, object, type Adapter, type Binding } from './contracts';

export type GradingCourse = { workspaceId: string; courseId: string; courseVersion: number };
export type GradingGuard = { gradingCourses: GradingCourse[] };

export function parseGradingGuard(raw: unknown): GradingGuard {
  const { gradingCourses } = object(raw, ['gradingCourses']);
  if (!Array.isArray(gradingCourses) || !gradingCourses.length || gradingCourses.length > 3)
    return fail('CONFIRMATION_INVALID', 409);
  const courses = gradingCourses.map(item => {
    const row = object(item, ['workspaceId', 'courseId', 'courseVersion']);
    return { workspaceId: courseIdentifier(row.workspaceId, 'cw'), courseId: courseIdentifier(row.courseId, 'ccd'),
      courseVersion: courseVersion(row.courseVersion) };
  });
  if (new Set(courses.map(course => course.workspaceId)).size !== courses.length) return fail('CONFIRMATION_INVALID', 409);
  return { gradingCourses: courses };
}

/** Confirm against the courses that justified this preview, even if the teacher now has other courses. */
export async function verifyGradingGuard(adapter: Adapter, binding: Binding, guard: GradingGuard) {
  if (!adapter.assignmentReviewQueue) return fail('TEACHING_UNAVAILABLE', 503);
  let pending = false;
  for (const course of guard.gradingCourses) {
    const row = parseAssignmentReviewQueue(await adapter.assignmentReviewQueue(course.workspaceId), course.workspaceId, binding.schoolId);
    if (row.courseId !== course.courseId || row.courseVersion !== course.courseVersion)
      return fail('GRADING_QUEUE_CHANGED', 409);
    pending ||= row.firstReviewCount > 0 || row.resubmissionCount > 0;
  }
  if (!pending) return fail('GRADING_QUEUE_CHANGED', 409);
}
