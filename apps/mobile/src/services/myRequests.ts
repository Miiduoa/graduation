/**
 * Read model for 申請進度 (Figma M51): the student's own course leave, dorm
 * overnight leave and course appeals. Each source loads on its own so one
 * failure never hides the others.
 */
import type { DormLeave, DormWorkflowConfig } from '@campus/shared/src/dormWorkflow';
import type { CourseAppeal } from '@campus/shared/src/timetable/appeals';
import type { LeaveRequest } from '@campus/shared/src/leave/leaveModel';
import { toPublicSchoolId } from '../data/schoolIds';
import { listMyLeaveRequests } from './leaveRequests';
import { postNuniWebFn } from './nuniWebFn';
import { listCourseAppeals } from './personalTimetable';

export type SourceState<T> =
  | { status: 'loading' }
  | { status: 'ready'; rows: T[] }
  | { status: 'error' }
  /** The source does not apply to this account (e.g. not a dorm resident). */
  | { status: 'off' };

export function publicSchool(schoolId: string): string {
  return toPublicSchoolId(schoolId) ?? schoolId;
}

export function loadLeaveSource(uid: string, schoolId: string): Promise<LeaveRequest[]> {
  return listMyLeaveRequests(uid, publicSchool(schoolId));
}

export async function loadAppealSource(uid: string, schoolId: string): Promise<CourseAppeal[]> {
  return (await listCourseAppeals(schoolId, uid)) as CourseAppeal[];
}

/** null = dorm workflow is not enabled for this account (no card, no error). */
export async function loadDormLeaveSource(
  uid: string,
  schoolId: string,
): Promise<DormLeave[] | null> {
  const school = publicSchool(schoolId);
  const config = await postNuniWebFn<Record<string, unknown>, DormWorkflowConfig>(
    'dormWorkflow',
    { action: 'config', schoolId: school },
    uid,
  );
  if (!config?.enabled) return null;
  const mine = await postNuniWebFn<Record<string, unknown>, { leaves?: DormLeave[] }>(
    'dormWorkflow',
    { action: 'mine', schoolId: school },
    uid,
  );
  return mine?.leaves ?? [];
}
