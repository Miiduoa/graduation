/**
 * 課程認證畫面狀態（Figma R728–R751）。mobile 與 web 共用：
 * 伺服器原因碼 → 擋下說明、權限不足、結果待確認，與批次結果彙整。
 * 原因碼對應 backend/functions/courseVerification.js 的 COURSE_VERIFICATION_REASONS。
 */

export type CourseVerificationFlowStatus =
  | 'unverified'
  | 'verified_teacher'
  | 'verified_org'
  | 'rejected';

export type CourseVerificationFailureKind =
  /** 伺服器規則擋下這門課（成員、擁有者、自己建立、狀態已變更…）。 */
  | 'blocked'
  /** 不是本校有效管理員，或帳號已停用。 */
  | 'permission'
  /** 沒有收到伺服器結果：可能已寫入，也可能沒有，要先重新讀取。 */
  | 'unknown-outcome'
  /** 伺服器明確拒絕，但不是上面幾種（格式錯誤等）。 */
  | 'error';

export type CourseVerificationFailure = {
  kind: CourseVerificationFailureKind;
  reason: string | null;
  title: string;
  /** 一行錯誤說明。 */
  message: string;
};

const BLOCKS: Record<string, { title: string; message: string }> = {
  'course-members-joined': {
    title: '已有其他成員加入',
    message: '已有建立者以外的成員，無法直接認證。',
  },
  'self-review-forbidden': {
    title: '無法認證自己建立的課程',
    message: '請交由另一位本校管理員處理。',
  },
  'course-owner-changed': {
    title: '課程擁有者已變更',
    message: '建立者已不是課程擁有者。',
  },
  'course-owner-inactive': {
    title: '建立者資格不符',
    message: '建立者已不是本校有效成員或帳號已停用，無法認證。',
  },
  'verification-state-changed': {
    title: '認證狀態已更新',
    message: '這門課剛由其他管理員處理。',
  },
  'course-already-verified': {
    title: '這門課先前已處理',
    message: '這門課已經通過認證，不能拒絕或改判。',
  },
  'course-not-found': {
    title: '找不到這門課',
    message: '這門課可能已被刪除或不屬於本校。',
  },
};

const PERMISSION_REASONS = new Set(['not-school-admin', 'account-deletion']);
const UNKNOWN_OUTCOME_CODES = new Set(['unavailable', 'deadline-exceeded', 'internal', 'unknown', 'cancelled']);

function failureParts(error: unknown): { code: string; reason: string | null } {
  const failure = (error && typeof error === 'object' ? error : {}) as {
    code?: unknown;
    details?: { reason?: unknown } | null;
  };
  const reason = typeof failure.details?.reason === 'string' ? failure.details.reason : null;
  const code = typeof failure.code === 'string' ? failure.code.replace(/^functions\//, '') : '';
  return { code, reason };
}

/** 寫入（認證／拒絕）失敗時要顯示哪一種狀態。 */
export function classifyCourseVerificationFailure(error: unknown): CourseVerificationFailure {
  const { code, reason } = failureParts(error);
  if (reason && BLOCKS[reason]) return { kind: 'blocked', reason, ...BLOCKS[reason] };
  if (code === 'aborted') {
    return { kind: 'blocked', reason: 'verification-state-changed', ...BLOCKS['verification-state-changed'] };
  }
  if ((reason && PERMISSION_REASONS.has(reason)) || code === 'permission-denied' || code === 'unauthenticated') {
    return {
      kind: 'permission',
      reason,
      title: '沒有課程認證權限',
      message:
        code === 'unauthenticated'
          ? '登入狀態已失效，請重新登入。'
          : reason === 'account-deletion'
            ? '你的帳號正在刪除或已停用。'
            : '此功能限本校有效管理員使用。',
    };
  }
  if (!code || UNKNOWN_OUTCOME_CODES.has(code)) {
    return {
      kind: 'unknown-outcome',
      reason,
      title: '認證結果待確認',
      message: '尚未取得結果，請先重新讀取目前認證。',
    };
  }
  if (code === 'invalid-argument') {
    return { kind: 'error', reason, title: '無法送出', message: '備註或原因最多 500 字。' };
  }
  return { kind: 'error', reason, title: '無法處理課程認證', message: '課程認證暫時無法處理，請稍後再試。' };
}

/** 讀取清單失敗：權限不足與一般讀取失敗分開顯示。 */
export function isCourseVerificationPermissionError(error: unknown): boolean {
  const { code, reason } = failureParts(error);
  return (
    (reason != null && PERMISSION_REASONS.has(reason)) ||
    code === 'permission-denied' ||
    code === 'unauthenticated'
  );
}

export function courseVerificationStatusLabel(status: CourseVerificationFlowStatus | null | undefined): string {
  switch (status) {
    case 'verified_teacher':
      return '老師課程';
    case 'verified_org':
      return '官方認證';
    case 'rejected':
      return '已拒絕';
    default:
      return '待審核';
  }
}

export function isCourseVerificationPending(status: CourseVerificationFlowStatus | null | undefined): boolean {
  return !status || status === 'unverified';
}

/** 待審核且只有建立者時才能直接認證；伺服器仍會再檢查一次。 */
export function canApproveCourseDirectly(course: {
  memberCount: number | null;
  verification?: { status?: CourseVerificationFlowStatus | null } | null;
}): boolean {
  return isCourseVerificationPending(course.verification?.status) && (course.memberCount ?? 0) <= 1;
}

export type CourseVerificationBatchOutcome = {
  id: string;
  name: string;
  /** done：伺服器已回覆；failed：伺服器拒絕；unknown：沒有收到結果。 */
  result: 'done' | 'failed' | 'unknown';
  reason?: string;
};

export function summarizeCourseVerificationBatch(outcomes: readonly CourseVerificationBatchOutcome[]) {
  const done = outcomes.filter((o) => o.result === 'done');
  const notDone = outcomes.filter((o) => o.result !== 'done');
  return {
    doneCount: done.length,
    notDoneCount: notDone.length,
    unknownCount: outcomes.filter((o) => o.result === 'unknown').length,
    notDone,
    allDone: outcomes.length > 0 && notDone.length === 0,
  };
}
