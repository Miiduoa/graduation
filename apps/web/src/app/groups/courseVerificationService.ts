import { doc, getDocFromServer } from 'firebase/firestore';
import type { CourseVerificationFlowStatus } from '@campus/shared/src/courseVerificationFlow';
import { getAuth, getCloudFunctionUrl, getDb, isFirebaseConfigured } from '@/lib/firebase';

/**
 * 課程認證（web）。清單與決定走 hosted callable（/api/fn），與 mobile 共用
 * backend/functions/courseVerification.js；伺服器會再確認「本校有效管理員」。
 */
export type CourseVerificationCourse = {
  id: string;
  name: string;
  description: string | null;
  createdBy: string | null;
  createdAt: string | null;
  memberCount: number | null;
  verification: {
    status: CourseVerificationFlowStatus;
    decidedBy: string | null;
    decidedAt: string | null;
    note: string | null;
    rejectionReason: string | null;
  };
};

export type CourseVerificationListResult = { courses: CourseVerificationCourse[]; truncated: boolean };

export type CourseVerificationDecision = {
  schoolId: string;
  groupId: string;
  decision: 'approve' | 'reject';
  expectedStatus: CourseVerificationFlowStatus;
  note?: string | null;
  reason?: string | null;
};

export type CourseVerificationDecisionResult = {
  success: boolean;
  groupId: string;
  status: CourseVerificationFlowStatus;
  alreadyDecided: boolean;
  decidedBy?: string | null;
  decidedAt?: string | null;
};

async function callCourseVerification<T>(name: string, uid: string, data: unknown): Promise<T> {
  const user = getAuth()?.currentUser;
  if (!user || user.uid !== uid) {
    throw Object.assign(new Error('請先登入。'), { code: 'functions/unauthenticated' });
  }
  const token = await user.getIdToken();
  if (getAuth()?.currentUser !== user) {
    throw Object.assign(new Error('登入身分已變更。'), { code: 'functions/unauthenticated' });
  }
  let response: Response;
  try {
    response = await fetch(getCloudFunctionUrl(name), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify({ data }),
      cache: 'no-store',
      signal: AbortSignal.timeout(20000),
    });
  } catch {
    // 沒有收到回應：寫入可能已完成，由畫面顯示「待確認」。
    throw Object.assign(new Error('沒有收到伺服器回應。'), { code: 'functions/unavailable' });
  }
  const body = (await response.json().catch(() => ({}))) as {
    result?: T;
    error?: { status?: string; message?: string; details?: unknown };
  };
  if (getAuth()?.currentUser !== user) {
    throw Object.assign(new Error('登入身分已變更。'), { code: 'functions/unauthenticated' });
  }
  if (!response.ok || body.error) {
    const status = String(body.error?.status || 'internal').toLowerCase().replaceAll('_', '-');
    throw Object.assign(new Error(body.error?.message || '目前無法使用。'), {
      code: `functions/${status}`,
      details: body.error?.details,
    });
  }
  return body.result as T;
}

export function listCourseVerificationsForWeb(uid: string, schoolId: string) {
  return callCourseVerification<CourseVerificationListResult>('listCourseVerifications', uid, { schoolId });
}

export function decideCourseVerificationForWeb(uid: string, input: CourseVerificationDecision) {
  return callCourseVerification<CourseVerificationDecisionResult>('decideCourseVerification', uid, input);
}

/** 只用來決定是否顯示入口；伺服器仍會再檢查權限。 */
export async function readIsSchoolAdmin(uid: string, schoolId: string): Promise<boolean> {
  if (!isFirebaseConfigured()) return false;
  try {
    const snap = await getDocFromServer(doc(getDb(), 'users', uid));
    const data = snap.data() ?? {};
    return data.schoolMembershipSchoolId === schoolId && data.schoolMembershipRole === 'admin';
  } catch {
    return false;
  }
}
