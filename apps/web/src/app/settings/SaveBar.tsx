'use client';

import type { ReactNode } from 'react';
import styles from './settings.module.css';

/**
 * One save model for every explicit-save group in settings:
 * 有未儲存的變更 → 儲存中… → 已儲存 (only after a verified server read-back)
 * or 未確認 (the result is unknown; verify by reading again, never auto-resend).
 */
export type SaveState = 'idle' | 'dirty' | 'saving' | 'saved' | 'unconfirmed';

export const SAVE_STATE_COPY: Record<Exclude<SaveState, 'idle'>, string> = {
  dirty: '有未儲存的變更',
  saving: '儲存中…',
  saved: '已儲存',
  unconfirmed: '未確認',
};

export function saveStateOf({
  saving,
  unconfirmed,
  dirty,
  saved,
}: {
  saving: boolean;
  unconfirmed: boolean;
  dirty: boolean;
  saved: boolean;
}): SaveState {
  if (saving) return 'saving';
  if (unconfirmed) return 'unconfirmed';
  if (dirty) return 'dirty';
  if (saved) return 'saved';
  return 'idle';
}

export function SaveBar({
  id,
  state,
  idleText = '',
  detail,
  verify,
  children,
}: {
  /** Referenced by the save button's aria-describedby. */
  id: string;
  state: SaveState;
  /** Where the change is stored, shown before anything is edited. */
  idleText?: string;
  /** One sentence shown with 未確認. */
  detail?: string;
  /** The way to verify an unknown result: read the stored values again. */
  verify?: { label: string; onClick: () => void; disabled?: boolean };
  /** The save button; it stays mounted in every state. */
  children: ReactNode;
}) {
  const label = state === 'idle' ? idleText : SAVE_STATE_COPY[state];
  return (
    <div className={styles.saveBar} data-save-state={state}>
      <p id={id} className={styles.saveStatus} role="status" aria-live="polite" aria-atomic="true">
        {state !== 'idle' && <span className={styles.saveGlyph} aria-hidden="true" />}
        <span>
          {state === 'idle' ? label : <strong>{label}</strong>}
          {state === 'unconfirmed' && detail ? <span> {detail}</span> : null}
        </span>
      </p>
      <div className={styles.saveActions}>
        {state === 'unconfirmed' && verify && (
          <button type="button" className="btn" disabled={verify.disabled} onClick={verify.onClick}>
            {verify.label}
          </button>
        )}
        {children}
      </div>
    </div>
  );
}
