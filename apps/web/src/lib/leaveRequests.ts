'use client';

import { collection, documentId, getDocs, getDocsFromServer, limit, orderBy, query, where } from 'firebase/firestore';
import { courseOfferingId, type PersonalCourse } from '@campus/shared';
import {
  validLeaveDates,
  type LeaveKind, type LeavePeriod, type LeaveRequest, type LeaveStatus,
} from '@campus/shared/src/leave/leaveModel';
import { getAuth, getCloudFunctionUrl, getDb, isFirebaseConfigured } from '@/lib/firebase';
import { FunctionsUnconfiguredError } from '@/lib/functionsUrl';
import { parseLeaveRequestId } from '@/lib/leaveRequestLink';
import {
  leaveFailureCopy,
  leavePageFailureFromError,
  withLeaveLoadTimeout,
} from '@/lib/leavePageState';

export {
  LEAVE_DATE_ERROR, LEAVE_KINDS, LEAVE_PERIODS, LEAVE_STATUSES, LEAVE_REVIEWS,
  countLeaveReviews, formatLeaveDate, formatLeaveRange, leaveKindLabel,
  shiftLeaveDay, suggestedLeaveCourses, taipeiToday, validLeaveDates,
} from '@campus/shared/src/leave/leaveModel';
export type {
  LeaveKind, LeavePeriod, LeaveReviewStatus, LeaveStatus, LeaveCourse, LeaveRequest,
} from '@campus/shared/src/leave/leaveModel';

export type LeaveReviewRow = Omit<LeaveRequest, 'uid' | 'schoolId' | 'updatedAt' | 'officialSubmitted'> & {
  studentName: string;
  createdAt: string | null;
};

function timestampOf(value: unknown): number {
  if (typeof value === 'string') return Date.parse(value) || 0;
  if (value && typeof value === 'object') {
    const stamp = value as { toMillis?: () => number; seconds?: number };
    if (typeof stamp.toMillis === 'function') return stamp.toMillis();
    if (typeof stamp.seconds === 'number') return stamp.seconds * 1000;
  }
  return 0;
}

export function leaveRequestError(error: unknown): string {
  const code = String((error as { code?: string })?.code || '');
  if (code.includes('failed-precondition')) return '課表或狀態已變更，請重新整理後再試。';
  if (code.includes('already-exists')) return '申請已存在，請重新整理確認。';
  const failure = leavePageFailureFromError(error);
  if (failure.status === 'forbidden') return '目前沒有這所學校或這門課的操作權限。';
  if (failure.status !== 'error') {
    return leaveFailureCopy('submit', failure);
  }
  if (failure.reason === 'network') return '連線中斷，尚未確認這次操作是否完成。請先更新請假紀錄。';
  return '尚未確認這次操作是否完成。請先更新請假紀錄，再決定是否重試。';
}

function assertCloudUser(uid: string) {
  if (!isFirebaseConfigured()) throw new FunctionsUnconfiguredError('請假服務尚未接通');
  if (!uid || getAuth()?.currentUser?.uid !== uid) {
    throw withCallableCode('請先登入 TronClass。', 'UNAUTHENTICATED');
  }
}

function callableCode(status: string): string {
  return status.toLowerCase().replaceAll('_', '-');
}

function withCallableCode(message: string, status: string): Error {
  const error = new Error(message);
  (error as Error & { code: string }).code = `functions/${callableCode(status)}`;
  return error;
}

type LeaveCallableName =
  | 'submitLeaveRequest'
  | 'withdrawLeaveRequest'
  | 'reviewLeaveRequest'
  | 'listLeaveReviewQueue';

async function callLeaveFn<Input extends Record<string, unknown>, Output>(
  name: LeaveCallableName,
  data: Input,
): Promise<Output> {
  const user = getAuth()?.currentUser;
  if (!user) throw withCallableCode('請先登入 TronClass。', 'UNAUTHENTICATED');
  const idToken = await withLeaveLoadTimeout(user.getIdToken());
  assertCloudUser(user.uid);
  const response = await fetch(getCloudFunctionUrl(name), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${idToken}` },
    body: JSON.stringify({ data }),
    cache: 'no-store',
    signal: AbortSignal.timeout(15000),
  });
  const payload = (await response.json()) as {
    error?: { status?: unknown; message?: unknown };
    result?: unknown;
    data?: unknown;
  };
  const errorMessage =
    payload?.error && typeof payload.error === 'object' ? String(payload.error.message || '') : '';
  if (response.status === 503 || /尚未啟用/.test(errorMessage)) {
    throw new FunctionsUnconfiguredError('請假服務尚未接通');
  }
  if (!response.ok || payload.error) {
    const status =
      payload?.error && typeof payload.error === 'object' ? String(payload.error.status || '') : '';
    throw withCallableCode(
      errorMessage || '目前無法確認操作是否完成，請先重新整理紀錄，再決定是否重試。',
      status || 'UNKNOWN',
    );
  }
  return (payload.result ?? payload.data) as Output;
}

export async function listMyLeaveRequests(uid: string, schoolId: string): Promise<LeaveRequest[]> {
  assertCloudUser(uid);
  const result = await withLeaveLoadTimeout(getDocs(query(
    collection(getDb(), 'leaveRequests'),
    where('uid', '==', uid),
    where('schoolId', '==', schoolId),
    where('source', '==', 'campus-one'),
    orderBy('createdAt', 'desc'),
    limit(100),
  )));
  assertCloudUser(uid);
  return result.docs
    .filter((doc) => doc.data().source === 'campus-one' && Array.isArray(doc.data().courses))
    .map((doc) => ({ ...doc.data(), id: doc.id } as LeaveRequest))
    .sort((a, b) => timestampOf(b.createdAt) - timestampOf(a.createdAt));
}

export async function getMyLeaveRequest(
  uid: string, schoolId: string, requestId: string,
): Promise<LeaveRequest | null> {
  assertCloudUser(uid);
  if (!parseLeaveRequestId(requestId) || !/^[a-z0-9_-]{1,80}$/.test(schoolId)) {
    throw withCallableCode('請假單號或學校格式不正確。', 'INVALID_ARGUMENT');
  }
  // Keep the query constrained to this account, school and source.
  const result = await withLeaveLoadTimeout(getDocsFromServer(query(
    collection(getDb(), 'leaveRequests'),
    where('uid', '==', uid),
    where('schoolId', '==', schoolId),
    where('source', '==', 'campus-one'),
    where(documentId(), '==', requestId),
    limit(1),
  ))).catch((error: unknown) => {
    assertCloudUser(uid);
    throw error;
  });
  assertCloudUser(uid);
  const row = result.docs[0];
  if (!row) return null;
  const data = row.data();
  if (row.id !== requestId || data.uid !== uid || data.schoolId !== schoolId || data.source !== 'campus-one') {
    return null;
  }
  if (!Array.isArray(data.courses)) throw new Error('請假紀錄資料不完整');
  return { ...data, id: row.id } as LeaveRequest;
}

export async function submitLeaveRequest(
  uid: string,
  data: {
    schoolId: string; requestId: string; startDate: string; endDate: string;
    kind: LeaveKind; period: LeavePeriod; detail: string; courseIds: string[];
  },
) {
  assertCloudUser(uid);
  if (!validLeaveDates(data.startDate, data.endDate)) {
    throw new Error('請假日期不正確，一次最多 31 天。');
  }
  const result = await callLeaveFn<typeof data, { id: string; alreadySubmitted: boolean }>(
    'submitLeaveRequest',
    data,
  );
  assertCloudUser(uid);
  return result;
}

export async function withdrawLeaveRequest(uid: string, requestId: string) {
  assertCloudUser(uid);
  await callLeaveFn<{ requestId: string }, { status: string }>('withdrawLeaveRequest', { requestId });
  assertCloudUser(uid);
}

export async function listLeaveReviewQueue(uid: string, schoolId: string) {
  assertCloudUser(uid);
  const result = await withLeaveLoadTimeout(
    callLeaveFn<{ schoolId: string }, { rows: LeaveReviewRow[] }>(
      'listLeaveReviewQueue',
      { schoolId },
    ),
  );
  assertCloudUser(uid);
  return result.rows;
}

export async function reviewLeaveRequest(
  uid: string, requestId: string, courseId: string,
  decision: 'approved' | 'rejected', note: string,
) {
  assertCloudUser(uid);
  await callLeaveFn<{
    requestId: string; courseId: string; decision: 'approved' | 'rejected'; note: string;
  }, { id: string; status: LeaveStatus }>('reviewLeaveRequest', {
    requestId, courseId, decision, note,
  });
  assertCloudUser(uid);
}

export function leaveCourseOptions(courses: PersonalCourse[]) {
  return courses.filter((course) => course.name.trim()).map((course) => ({
    ...course,
    offeringId: courseOfferingId(course),
  }));
}
