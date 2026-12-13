'use client';

import Link from 'next/link';
import { useId, useState, type ReactNode } from 'react';
import { Button, buttonClassName } from '@/components/ui/Button';
import { StatusPill } from '@/components/ui/StatusPill';
import { SummaryCard, type SummaryItem } from '@/components/ui/Summary';
import styles from './WriteSteps.module.css';

/**
 * Edit → confirm → receipt / write-failed / denied, shared by teacher and admin
 * write flows (Figma 「確認…」「…已完成」「…未完成」).
 * `done` is only rendered after a server answer; `failed` keeps the draft.
 */
export type WriteOutcome =
  | { kind: 'done'; items?: readonly SummaryItem[] }
  /** `uncertain`: no server answer (network / 5xx); the write may or may not have landed. */
  | { kind: 'failed'; message?: string; uncertain?: boolean }
  | { kind: 'denied' };

export const WRITE_FAILED_STATUS = '資料未確認儲存，已保留本次填寫內容。';
export const WRITE_UNCERTAIN_TITLE = '尚未確認處理結果';
export const WRITE_UNCERTAIN_STATUS = '尚未收到伺服器回覆，已保留本次填寫內容。';
export const WRITE_UNCERTAIN_LINE = '請先查詢目前狀態，再決定是否重試。';

/** No server answer: a network error or a 408 / 5xx. Such a write may still have landed. */
export function isUncertainFailure(failure: unknown): boolean {
  if (!failure || typeof failure !== 'object') return true;
  const status = (failure as { status?: unknown }).status;
  if (typeof status !== 'number' || status === 0) return true;
  return status === 408 || status >= 500;
}
export const WRITE_FAILED_LINE = '這次變更未完成，請核對內容與目前狀態。';

export type WriteAction = { label: string; onClick: () => void } | { label: string; href: string };

function ActionButton({
  action,
  variant,
}: {
  action: WriteAction;
  variant: 'primary' | 'default';
}) {
  if ('href' in action)
    return (
      <Link href={action.href} className={buttonClassName({ variant, size: 'action' })}>
        {action.label}
      </Link>
    );
  return (
    <Button type="button" variant={variant} size="action" onClick={action.onClick}>
      {action.label}
    </Button>
  );
}

/** Classify a write failure: permission refusals are not the same as a failed write. */
export function isPermissionFailure(failure: unknown): boolean {
  if (!failure || typeof failure !== 'object') return false;
  const record = failure as { status?: unknown; code?: unknown };
  return (
    record.status === 403 ||
    record.code === '42501' ||
    record.code === 'PGRST301' ||
    record.code === 'PERMISSION_DENIED' ||
    record.code === 'permission-denied'
  );
}

export function WriteConfirmPanel({
  title,
  items,
  confirmLabel,
  onConfirm,
  onBack,
  busy = false,
  children,
  checkLabel = '我已核對內容',
  checkDescribedBy,
  backLabel = '返回修改',
  disabled = false,
  headingLevel = 2,
}: {
  title: string;
  items: readonly SummaryItem[];
  confirmLabel: string;
  onConfirm: () => void;
  onBack: () => void;
  busy?: boolean;
  /** One line shown above the checkbox (e.g. 停止收件後 …). */
  children?: ReactNode;
  checkLabel?: string;
  /** id of a scope line (often screen-reader-only) read with the checkbox. */
  checkDescribedBy?: string;
  backLabel?: string;
  /** Keeps the confirm button off for reasons outside this panel (e.g. 封存課程). */
  disabled?: boolean;
  headingLevel?: 2 | 3 | 4;
}) {
  const [checked, setChecked] = useState(false);
  return (
    <div className={styles.panel} data-testid="write-confirm">
      <SummaryCard title={title} headingLevel={headingLevel} items={items}>
        {children}
        <label className={styles.checkbox}>
          <input
            type="checkbox"
            checked={checked}
            aria-describedby={checkDescribedBy}
            onChange={(event) => setChecked(event.target.checked)}
            disabled={busy}
          />
          {checkLabel}
        </label>
      </SummaryCard>
      <div className={styles.actions}>
        <Button
          type="button"
          variant="primary"
          size="action"
          disabled={!checked || busy || disabled}
          loading={busy}
          onClick={onConfirm}
        >
          {confirmLabel}
        </Button>
        <Button type="button" variant="default" size="action" disabled={busy} onClick={onBack}>
          {backLabel}
        </Button>
      </div>
    </div>
  );
}

export function WriteResultPanel({
  outcome,
  doneTitle,
  failedTitle,
  uncertainTitle = WRITE_UNCERTAIN_TITLE,
  deniedTitle = '沒有這項操作的權限',
  items,
  onBack,
  onCheck,
  doneActions,
  headingLevel = 2,
}: {
  outcome: WriteOutcome;
  doneTitle: string;
  failedTitle: string;
  /** Title when the server did not answer; defaults to 尚未確認處理結果. */
  uncertainTitle?: string;
  deniedTitle?: string;
  items: readonly SummaryItem[];
  onBack: () => void;
  /** 查詢目前狀態: re-read from the server. */
  onCheck?: () => void;
  doneActions?: readonly WriteAction[];
  headingLevel?: 2 | 3 | 4;
}) {
  const hintId = useId();
  if (outcome.kind === 'done') {
    return (
      <div className={styles.panel} role="status" data-testid="write-done">
        <SummaryCard
          title={doneTitle}
          headingLevel={headingLevel}
          titleAccessory={<StatusPill status="done" label="已確認" />}
          items={[...items, ...(outcome.items ?? []), { label: '處理狀態', value: doneTitle }]}
        />
        {doneActions?.length ? (
          <div className={styles.actions}>
            {doneActions.map((action, index) => (
              <ActionButton
                key={action.label}
                action={action}
                variant={index === 0 ? 'primary' : 'default'}
              />
            ))}
          </div>
        ) : null}
      </div>
    );
  }
  if (outcome.kind === 'denied') {
    return (
      <div className={styles.panel} role="alert" data-testid="write-denied">
        <SummaryCard
          title={deniedTitle}
          headingLevel={headingLevel}
          titleAccessory={<StatusPill status="error" label="無權限" />}
          items={items}
        />
        <span id={hintId} className={styles.srOnly}>
          目前帳號沒有這項操作的權限，內容沒有寫入。
        </span>
        <div className={styles.actions}>
          <Button
            type="button"
            variant="default"
            size="action"
            aria-describedby={hintId}
            onClick={onBack}
          >
            返回
          </Button>
        </div>
      </div>
    );
  }
  const uncertain = !!outcome.uncertain;
  return (
    <div
      className={styles.panel}
      role="alert"
      data-testid={uncertain ? 'write-uncertain' : 'write-failed'}
    >
      <SummaryCard
        title={uncertain ? uncertainTitle : failedTitle}
        headingLevel={headingLevel}
        titleAccessory={uncertain ? <StatusPill status="unknown" /> : <StatusPill status="error" />}
        items={[
          ...items,
          uncertain
            ? { label: '處理狀態', value: WRITE_UNCERTAIN_STATUS, tone: 'warning' as const }
            : { label: '處理狀態', value: WRITE_FAILED_STATUS, tone: 'danger' as const },
        ]}
      >
        <p className={styles.error}>
          {outcome.message || (uncertain ? WRITE_UNCERTAIN_LINE : WRITE_FAILED_LINE)}
        </p>
      </SummaryCard>
      <div className={styles.actions}>
        {onCheck ? (
          <Button type="button" variant="primary" size="action" onClick={onCheck}>
            查詢目前狀態
          </Button>
        ) : null}
        <Button type="button" variant="default" size="action" onClick={onBack}>
          返回修改
        </Button>
      </div>
    </div>
  );
}
