import type { AssignmentOverviewItem } from '@campus/shared/src/assignmentsOverview';
import { authorizedTronClassStudentCourse } from '@campus/shared/src/tronClassCourseRole';
import type { TronClassSnapshot } from '@/lib/tronClassIntegrationTypes';
import { buildTronClassWorkHref } from '@/lib/tronClassWorkLanding';

export type AssignmentListItem = AssignmentOverviewItem & { href: string };

/** The caller supplies only the current account's verified, unexpired snapshot. */
export function schoolAssignmentItems(snapshot: TronClassSnapshot | null): AssignmentListItem[] {
  if (!snapshot) return [];
  const courses = new Map(snapshot.courses.map((course) => [course.id, course]));
  const items = new Map<string, AssignmentListItem>();
  for (const homework of snapshot.homework) {
    if (!authorizedTronClassStudentCourse(courses.get(homework.courseId))) continue;
    const href = buildTronClassWorkHref({
      courseId: homework.courseId,
      homeworkId: homework.id,
      revision: snapshot.revision,
    });
    if (!href) continue;
    items.set(`${homework.courseId}:${homework.id}`, {
      source: 'tronclass',
      id: String(homework.id),
      courseId: String(homework.courseId),
      courseName: homework.courseName,
      title: homework.title,
      dueAt: homework.deadline,
      submitState: homework.submitted === true ? 'submitted' : homework.submitted === false ? 'none' : 'pending',
      hasFeedback: false,
      href,
    });
  }
  return [...items.values()];
}

/** Missing course roles or a partial read cannot establish that all work is done. */
export function schoolAssignmentsComplete(snapshot: TronClassSnapshot | null): boolean {
  return !!snapshot && !snapshot.partial && snapshot.errors.length === 0 &&
    snapshot.courses.every((course) => course.courseRole === 'teacher' || authorizedTronClassStudentCourse(course));
}
