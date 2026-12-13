/**
 * Shared wording and state for "edit → confirm → server receipt / write failed" flows
 * (club profile, club official data, course role permissions, rubric names).
 *
 * - `done` is only shown after the server answered with success.
 * - `failed` keeps the form values; it never claims the change was saved.
 * - `denied` (no permission) is distinct from `failed` (the write did not complete).
 */
export type WriteFlowPhase = 'editing' | 'confirming' | 'submitting' | 'done' | 'failed' | 'denied';

export const WRITE_FLOW_COPY = {
  statusLabel: '處理狀態',
  fieldError: '這次變更未完成，請核對內容與目前狀態。',
  failedStatus: '資料未確認儲存，已保留本次填寫內容。',
  confirmCheck: '我已核對內容',
  reviewContent: '確認內容',
  backToEdit: '返回修改',
  checkStatus: '查詢目前狀態',
  cancel: '取消',
  accessLabel: '存取狀態',
  recheckPermission: '重新確認權限',
} as const;

/** 「X未完成」, the title for a write that did not complete. */
export function writeFlowFailedTitle(action: string): string {
  return `${action}未完成`;
}

/**
 * Classifies a thrown write error. Permission errors (HTTP 403 / callable
 * `permission-denied`) get their own state; everything else is an unconfirmed write.
 */
export function writeFlowErrorPhase(error: unknown): 'failed' | 'denied' {
  const code = String(
    (error as { code?: unknown; status?: unknown } | null)?.code ??
      (error as { status?: unknown } | null)?.status ??
      '',
  ).toLowerCase();
  if (['permission-denied', 'permission_denied', '403', '42501'].includes(code)) return 'denied';
  return 'failed';
}
