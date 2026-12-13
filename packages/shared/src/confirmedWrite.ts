/**
 * Confirmed write flow shared by admin forms on web and mobile
 * (校園公告、外部教學工具、推播派發、會員權限…).
 *
 *   edit ──確認內容──▶ review ──(我已核對內容 + 送出)──▶ submitting
 *        ◀──返回修改──         ├─ server receipt ──▶ done
 *                              └─ throw / no receipt ─▶ unconfirmed (draft kept)
 *
 * `done` is only reachable with a receipt from the server. A thrown or empty
 * response is never treated as success: it becomes `unconfirmed`, which keeps
 * the draft so the operator can check the current record before retrying.
 */
export type ConfirmedWriteState<Receipt> =
  | { step: 'edit'; fieldError?: string }
  | { step: 'review'; checked: boolean }
  | { step: 'submitting' }
  | { step: 'done'; receipt: Receipt }
  | { step: 'unconfirmed'; message: string };

export type ConfirmedWriteEvent<Receipt> =
  | { type: 'invalid'; fieldError: string }
  | { type: 'review' }
  | { type: 'toggleChecked'; checked: boolean }
  | { type: 'backToEdit' }
  | { type: 'submit' }
  | { type: 'receipt'; receipt: Receipt | null | undefined }
  | { type: 'failed'; message?: string }
  | { type: 'reset' };

/** Status line shown when the server did not confirm the write. */
export const WRITE_UNCONFIRMED_LINE = '資料未確認儲存，已保留本次填寫內容。';
/** Line shown under the failure title (the cause may be unknown). */
export const WRITE_UNCONFIRMED_HINT = '這次變更未完成，請核對內容與目前狀態。';
export const REVIEW_CHECKBOX_LABEL = '我已核對內容';

export const initialConfirmedWrite = { step: 'edit' } as const;

export function confirmedWriteReducer<Receipt>(
  state: ConfirmedWriteState<Receipt>,
  event: ConfirmedWriteEvent<Receipt>,
): ConfirmedWriteState<Receipt> {
  switch (event.type) {
    case 'invalid':
      return state.step === 'submitting' ? state : { step: 'edit', fieldError: event.fieldError };
    case 'review':
      return state.step === 'edit' || state.step === 'unconfirmed'
        ? { step: 'review', checked: false }
        : state;
    case 'toggleChecked':
      return state.step === 'review' ? { step: 'review', checked: event.checked } : state;
    case 'backToEdit':
      return state.step === 'submitting' ? state : { step: 'edit' };
    case 'submit':
      return state.step === 'review' && state.checked ? { step: 'submitting' } : state;
    case 'receipt':
      if (state.step !== 'submitting') return state;
      // No receipt means the server did not confirm the write.
      return event.receipt == null
        ? { step: 'unconfirmed', message: WRITE_UNCONFIRMED_LINE }
        : { step: 'done', receipt: event.receipt };
    case 'failed':
      if (state.step !== 'submitting') return state;
      return { step: 'unconfirmed', message: event.message?.trim() || WRITE_UNCONFIRMED_LINE };
    case 'reset':
      return { step: 'edit' };
    default:
      return state;
  }
}

/** True while the form fields should stay read-only. */
export function confirmedWriteLocked(state: ConfirmedWriteState<unknown>): boolean {
  return state.step === 'review' || state.step === 'submitting' || state.step === 'done';
}
