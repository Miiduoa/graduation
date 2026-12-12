import { getAuthInstance, isFirebaseMockMode } from '../firebase';
import { postNuniWebFn } from './nuniWebFn';
import type { CourseVerificationDecisionInput, CourseVerificationDecisionResult, CourseVerificationList } from '@campus/shared/src/courseVerification';
export * from '@campus/shared/src/courseVerification';

/**
 * 課程認證走 nuni-web hosted callable（/api/fn，共用 backend/functions/courseVerification.js）：
 * Firestore 規則不讓用戶端跨群組列出課程，也不讓用戶端寫 verification，
 * 所以清單與核准／拒絕都由伺服器確認「本校有效管理員」後處理。
 * 入口對本校管理員開放；伺服器仍會再檢查一次，非管理員只會看到拒絕說明。
 */
export function courseVerificationEntryAvailable(auth: { isAdmin?: boolean | null }): boolean {
  return Boolean(auth.isAdmin);
}

function requireViewerUid(): string {
  if (isFirebaseMockMode()) {
    throw Object.assign(new Error('示範模式不會連到伺服器。'), { code: 'functions/unavailable' });
  }
  const uid = getAuthInstance().currentUser?.uid;
  if (!uid) throw Object.assign(new Error('請先登入。'), { code: 'functions/unauthenticated' });
  return uid;
}

export async function listCourseVerifications(schoolId: string): Promise<CourseVerificationList> {
  return postNuniWebFn<{ schoolId: string }, CourseVerificationList>(
    'listCourseVerifications',
    { schoolId },
    requireViewerUid(),
  );
}

export async function decideCourseVerification(
  input: CourseVerificationDecisionInput,
): Promise<CourseVerificationDecisionResult> {
  return postNuniWebFn<CourseVerificationDecisionInput, CourseVerificationDecisionResult>(
    'decideCourseVerification',
    input,
    requireViewerUid(),
  );
}
