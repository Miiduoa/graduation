/**
 * Course leave (請假) for students, through the same server handlers as the web
 * `/leave` page: reads query the student's own `leaveRequests`, writes go to the
 * hosted `submitLeaveRequest` / `withdrawLeaveRequest` callables. Replaces the
 * AsyncStorage-only leave in `smartAttendanceEngine` for students.
 */
import { collection, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import {
  sortLeaveRequestsNewestFirst,
  validLeaveDates,
  LEAVE_DATE_ERROR,
  type LeaveKind,
  type LeavePeriod,
  type LeaveRequest,
} from '@campus/shared/src/leave/leaveModel';
import type { PersonalCourse } from '@campus/shared';
import { getDb } from '../firebase';
import { postNuniWebFn } from './nuniWebFn';
import { ensureTimetableIndex } from './personalTimetable';

export type LeaveFailureKind = 'unavailable' | 'unauthenticated' | 'forbidden' | 'conflict' | 'unknown';

/** Map a callable / Firestore error to one of the screen states. */
export function leaveFailureKind(error: unknown): LeaveFailureKind {
  const code = String((error as { code?: unknown })?.code ?? '').toLowerCase();
  const message = String((error as { message?: unknown })?.message ?? '');
  if (code.includes('unavailable') && /尚未啟用/.test(message)) return 'unavailable';
  if (/尚未啟用/.test(message)) return 'unavailable';
  if (code.includes('unauthenticated')) return 'unauthenticated';
  if (code.includes('permission-denied')) return 'forbidden';
  if (code.includes('failed-precondition') || code.includes('already-exists')) return 'conflict';
  return 'unknown';
}

export async function listMyLeaveRequests(uid: string, schoolId: string): Promise<LeaveRequest[]> {
  const result = await getDocs(
    query(
      collection(getDb(), 'leaveRequests'),
      where('uid', '==', uid),
      where('schoolId', '==', schoolId),
      where('source', '==', 'campus-one'),
      orderBy('createdAt', 'desc'),
      limit(100),
    ),
  );
  return sortLeaveRequestsNewestFirst(
    result.docs
      .filter((doc) => doc.data().source === 'campus-one' && Array.isArray(doc.data().courses))
      .map((doc) => ({ ...doc.data(), id: doc.id }) as LeaveRequest),
  );
}

export async function submitLeaveRequest(
  uid: string,
  data: {
    schoolId: string;
    requestId: string;
    startDate: string;
    endDate: string;
    kind: LeaveKind;
    period: LeavePeriod;
    detail: string;
    courseIds: string[];
  },
  localCourses?: PersonalCourse[],
): Promise<{ id: string; alreadySubmitted: boolean }> {
  if (!validLeaveDates(data.startDate, data.endDate)) throw new Error(LEAVE_DATE_ERROR);
  // The server checks the school-scoped timetable index, as for appeals.
  await ensureTimetableIndex(uid, data.schoolId, localCourses);
  return postNuniWebFn<typeof data, { id: string; alreadySubmitted: boolean }>(
    'submitLeaveRequest',
    data,
    uid,
  );
}

export async function withdrawLeaveRequest(uid: string, requestId: string): Promise<void> {
  await postNuniWebFn<{ requestId: string }, { status: string }>(
    'withdrawLeaveRequest',
    { requestId },
    uid,
  );
}

export function newLeaveRequestId(): string {
  const random =
    typeof globalThis.crypto?.randomUUID === 'function'
      ? globalThis.crypto.randomUUID()
      : Math.random().toString(36).slice(2, 12) + Math.random().toString(36).slice(2, 12);
  return 'leave-' + Date.now() + '-' + random.replace(/[^a-z0-9]/gi, '').slice(0, 20).toLowerCase();
}
