import { getAuthInstance, isFirebaseMockMode } from '../firebase';
import { postNuniWebFn } from './nuniWebFn';

/**
 * 課程認證走 nuni-web hosted callable（/api/fn，共用 backend/functions/courseVerification.js）：
 * Firestore 規則不讓用戶端跨群組列出課程，也不讓用戶端寫 verification，
 * 所以清單與核准／拒絕都由伺服器確認「本校有效管理員」後處理。
 * 入口對本校管理員開放；伺服器仍會再檢查一次，非管理員只會看到拒絕說明。
 */
export function courseVerificationEntryAvailable(auth: { isAdmin?: boolean | null }): boolean {
  return Boolean(auth.isAdmin);
}

export type CourseVerificationStatus = 'unverified' | 'verified_teacher' | 'verified_org' | 'rejected';

export type CourseVerificationItem = {
  id: string;
  name: string;
  description: string | null;
  createdBy: string | null;
  createdAt: string | null;
  memberCount: number | null;
  verification: {
    status: CourseVerificationStatus;
    decidedBy: string | null;
    decidedAt: string | null;
    note: string | null;
    rejectionReason: string | null;
  };
};

export type CourseVerificationList = { courses: CourseVerificationItem[]; truncated: boolean };

export type CourseVerificationDecisionInput = {
  schoolId: string;
  groupId: string;
  decision: 'approve' | 'reject';
  /** 畫面上看到的狀態；伺服器上的狀態不同時會拒絕，避免覆蓋別人的決定。 */
  expectedStatus: CourseVerificationStatus;
  note?: string | null;
  reason?: string | null;
};

export type CourseVerificationDecisionResult = {
  success: boolean;
  groupId: string;
  status: CourseVerificationStatus;
  alreadyDecided: boolean;
  decidedBy?: string | null;
  decidedAt?: string | null;
};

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

/** 與 backend/functions/courseVerification.js 的 COURSE_VERIFICATION_REASONS 對應。 */
const REASON_MESSAGES: Record<string, string> = {
  'not-school-admin': '只有本校的有效管理員可以處理課程認證。若你剛被調整權限，請重新登入後再試。',
  'course-not-found': '找不到這門課，可能已被刪除或不屬於本校。請重新整理清單。',
  'self-review-forbidden': '不能認證自己建立的課程，請由另一位本校管理員處理。',
  'verification-state-changed': '這門課的認證狀態剛被其他管理員更新，請重新整理後確認再處理。',
  'course-already-verified': '這門課已經通過認證，這裡不能拒絕或改判。',
  'course-members-joined':
    '這門課已有其他成員加入，不能直接認證。請先與建立者確認課程來源，或拒絕認證。',
  'course-owner-changed': '建立者已不是這門課的擁有者（可能已轉移或離開），不能認證。',
  'course-owner-inactive': '建立者已不是本校的有效成員，或帳號已停用，不能認證。',
  'account-deletion': '你的帳號正在刪除或已停用，無法處理課程認證。',
};

const CODE_MESSAGES: Record<string, string> = {
  unauthenticated: '登入狀態已失效，請重新登入後再試。',
  'permission-denied': '你沒有處理本校課程認證的權限。',
  'invalid-argument': '送出的資料格式不正確（備註或原因最多 500 字），請修改後再試。',
  aborted: REASON_MESSAGES['verification-state-changed'],
  unavailable: '目前連不上伺服器，請確認網路後再試。',
  'deadline-exceeded': '伺服器回應逾時，請重新整理確認結果後再試。',
};

/** 把 callable 錯誤轉成畫面上的說明；未知錯誤不顯示內部訊息。 */
export function courseVerificationErrorMessage(error: unknown): string {
  const failure = (error && typeof error === 'object' ? error : {}) as {
    code?: unknown;
    details?: { reason?: unknown } | null;
  };
  const reason = typeof failure.details?.reason === 'string' ? failure.details.reason : null;
  if (reason && REASON_MESSAGES[reason]) return REASON_MESSAGES[reason];
  const code = typeof failure.code === 'string' ? failure.code.replace(/^functions\//, '') : '';
  return CODE_MESSAGES[code] ?? '課程認證暫時無法處理，請稍後再試。';
}
