/**
 * 社團幹部審核入社申請（Figma R528–R537）。
 *
 * list → detail → approve（取消／確認通過）或 decline（填理由 → 核對 → 確認不通過）
 * → done（伺服器回覆成功後）／failed（保留理由，可查詢目前狀態或返回修改）。
 */
export type ClubReviewDecision = 'approved' | 'declined';

export type ClubReviewStep =
  | { step: 'list' }
  | { step: 'detail'; id: string }
  | { step: 'approve'; id: string }
  | { step: 'decline'; id: string; reason: string }
  | { step: 'decline-confirm'; id: string; reason: string }
  | { step: 'done'; id: string; name: string; decision: ClubReviewDecision; reason: string }
  /** message：伺服器或連線回報的原因（例如「請重新登入」）；沒有時為空字串。 */
  | { step: 'failed'; id: string; decision: ClubReviewDecision; reason: string; message: string };

export const CLUB_REVIEW_COPY = {
  listTitle: '待審入社申請',
  pending: '待審核',
  detailTitle: '入社申請詳情',
  review: '審核申請',
  approveTitle: '通過入社申請',
  approveAction: '通過申請',
  approveConfirm: '確認通過',
  approveDone: '入社申請已通過',
  declineTitle: '不通過入社申請',
  declineAction: '不通過',
  declineConfirmTitle: '確認不通過入社申請',
  declineConfirm: '確認不通過',
  declineDone: '入社申請未通過',
  reasonLabel: '不通過理由',
  failureLabel: '原因',
  empty: '目前沒有待審入社申請',
  emptyStatus: '目前沒有符合條件的資料。',
  club: '社團',
  applicant: '申請人',
  backToList: '返回工作台',
  cancel: '取消',
} as const;

export const CLUB_REVIEW_REASON_MAX = 200;

/** 失敗標題用的動作名稱（「通過入社申請未完成」「不通過入社申請未完成」）。 */
export function clubReviewAction(decision: ClubReviewDecision): string {
  return decision === 'approved' ? CLUB_REVIEW_COPY.approveTitle : CLUB_REVIEW_COPY.declineTitle;
}

export function clubReviewDoneTitle(decision: ClubReviewDecision): string {
  return decision === 'approved' ? CLUB_REVIEW_COPY.approveDone : CLUB_REVIEW_COPY.declineDone;
}

/** 伺服器收到的 review 請求內容；理由只在不通過時送出。 */
export function clubReviewInput(id: string, decision: ClubReviewDecision, reason: string) {
  return decision === 'approved'
    ? { action: 'review', targetUid: id, decision }
    : { action: 'review', targetUid: id, decision, reason: reason.trim().slice(0, CLUB_REVIEW_REASON_MAX) };
}

/** 失敗時的錯誤原因；只取 Error.message，不猜測其他內容。 */
export function clubReviewFailureMessage(error: unknown): string {
  return error instanceof Error ? error.message.trim() : '';
}
