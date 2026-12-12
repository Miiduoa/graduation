import {
  courseVerificationErrorMessage,
  type CourseVerificationDecisionInput,
  type CourseVerificationDecisionResult,
  type CourseVerificationItem,
  type CourseVerificationList,
} from '@campus/shared/src/courseVerification';
import { callWithHostedFallback } from '@/lib/callableFallback';

export const listLimit = 200;
export const labels = {
  unverified: '待審核',
  verified_teacher: '老師認證',
  verified_org: '官方認證',
  rejected: '已拒絕',
} as const;

export async function readVerificationList(uid: string, schoolId: string, signal: AbortSignal) {
  const { data } = await callWithHostedFallback<unknown, CourseVerificationList>(
    'listCourseVerifications',
    { schoolId },
    uid,
    signal,
  );
  if (
    !Array.isArray(data?.courses) ||
    data.courses.length > listLimit ||
    typeof data.truncated !== 'boolean' ||
    data.courses.some(
      (course) =>
        !course?.id ||
        typeof course.name !== 'string' ||
        !Object.hasOwn(labels, course.verification?.status),
    )
  ) {
    throw new Error('invalid-list');
  }
  return data;
}

export async function sendVerification(
  uid: string,
  input: CourseVerificationDecisionInput,
  signal: AbortSignal,
) {
  const { data } = await callWithHostedFallback<unknown, CourseVerificationDecisionResult>(
    'decideCourseVerification',
    input,
    uid,
    signal,
  );
  const status = input.decision === 'approve' ? 'verified_teacher' : 'rejected';
  if (
    data?.success !== true ||
    data.groupId !== input.groupId ||
    data.status !== status ||
    typeof data.alreadyDecided !== 'boolean'
  )
    throw new Error('invalid-receipt');
  return data;
}

export function verificationFailure(error: unknown) {
  const failure = error as { code?: unknown; details?: { reason?: string } } | null;
  const code = typeof failure?.code === 'string' ? failure.code.replace(/^functions\//, '') : '';
  const reason = failure?.details?.reason;
  const denied =
    reason === 'not-school-admin' ||
    reason === 'account-deletion' ||
    code === 'unauthenticated' ||
    (code === 'permission-denied' && !reason);
  const uncertain =
    !code || ['deadline-exceeded', 'unavailable', 'internal', 'unknown'].includes(code);
  const titles: Record<string, string> = {
    'course-members-joined': '已有其他成員加入',
    'self-review-forbidden': '無法認證自己建立的課程',
    'course-owner-changed': '課程擁有者已變更',
    'course-owner-inactive': '建立者資格不符',
    'verification-state-changed': '認證狀態已更新',
    'course-already-verified': '這門課先前已處理',
    'course-not-found': '找不到這門課程',
  };
  return {
    denied,
    uncertain,
    heading: reason && titles[reason],
    message: courseVerificationErrorMessage(error),
  };
}

export function approvalBlock(course: CourseVerificationItem, uid: string) {
  if (course.createdBy === uid) return '無法認證自己建立的課程';
  if (!course.createdBy) return '無法確認課程建立者';
  if ((course.memberCount ?? 0) > 1) return '已有其他成員加入';
  return null;
}
