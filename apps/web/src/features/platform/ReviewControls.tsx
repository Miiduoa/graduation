'use client';

import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Textarea } from '@/components/ui/Input';
import styles from './Platform.module.css';

export type ReviewDecision = 'approve' | 'reject';

/** Approving is the common case, so its reason starts filled in and stays editable. */
export const DEFAULT_APPROVE_REASON = '申請資料核對無誤，同意核准。';

export function ReviewControls({
  subject,
  approveLabel,
  approveReason = DEFAULT_APPROVE_REASON,
  disabled,
  busy,
  onDecide,
  onDraftChange,
}: {
  subject: string;
  approveLabel: string;
  approveReason?: string;
  disabled: boolean;
  busy: boolean;
  onDecide: (decision: ReviewDecision, reason: string) => Promise<boolean>;
  onDraftChange?: (dirty: boolean) => void;
}) {
  const [decision, setDecision] = useState<ReviewDecision | null>(null);
  const [reason, setReason] = useState('');
  const note = reason.trim();
  const valid = note.length >= 5 && note.length <= 500;
  const draftListener = useRef(onDraftChange);
  useLayoutEffect(() => {
    draftListener.current = onDraftChange;
  }, [onDraftChange]);
  useEffect(() => {
    draftListener.current?.(decision !== null || busy);
  }, [decision, busy]);
  useEffect(() => () => draftListener.current?.(false), []);

  function choose(next: ReviewDecision) {
    if (disabled) return;
    setDecision(next);
    setReason(next === 'approve' ? approveReason : '');
  }

  return (
    <div className={styles.reviewControls}>
      {decision ? (
        <form
          className={styles.reviewForm}
          onSubmit={(event) => {
            event.preventDefault();
            if (disabled || !valid) return;
            void onDecide(decision, note).then((completed) => {
              if (completed) {
                setDecision(null);
                setReason('');
              }
            });
          }}
        >
          <fieldset disabled={disabled} className={styles.reviewFieldset}>
            <div className={styles.reviewConfirmation}>
              <strong>{decision === 'approve' ? '確認核准' : '確認拒絕'}</strong>
              <p>
                {decision === 'approve'
                  ? `即將核准：${subject}。理由可以直接修改。`
                  : `即將拒絕：${subject}。請寫下拒絕的原因，方便日後查對。`}
              </p>
            </div>
            <Textarea
              label="審核理由"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              required
              minLength={5}
              maxLength={500}
              rows={3}
              autoFocus
              hint="至少 5 個字，會記入操作紀錄。"
            />
            <div className={styles.actions}>
              <Button
                type="submit"
                variant={decision === 'approve' ? 'primary' : 'danger'}
                disabled={disabled || !valid}
              >
                {busy ? '處理中…' : decision === 'approve' ? '確認核准' : '確認拒絕'}
              </Button>
              <Button
                type="button"
                disabled={disabled}
                onClick={() => {
                  setDecision(null);
                  setReason('');
                }}
              >
                取消
              </Button>
            </div>
          </fieldset>
        </form>
      ) : (
        <div className={styles.actions}>
          <Button
            type="button"
            variant="primary"
            disabled={disabled}
            onClick={() => choose('approve')}
          >
            {approveLabel}
          </Button>
          <Button type="button" disabled={disabled} onClick={() => choose('reject')}>
            拒絕
          </Button>
        </div>
      )}
    </div>
  );
}
