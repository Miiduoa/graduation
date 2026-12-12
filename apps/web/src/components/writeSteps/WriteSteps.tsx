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
  | { kind: 'failed'; message?: string }
  | { kind: 'denied' };

export const WRITE_FAILED_STATUS = '資料未確認儲存，已保留本次填寫內容。';
export const WRITE_FAILED_LINE = '這次變更未完成，請核對內容與目前狀態。';

export type WriteAction = { label: string; onClick: () => void } | { label: string; href: string };

function ActionButton({ action, variant }: { action: WriteAction; variant: 'primary' | 'default' }) {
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
          disabled={!checked || busy}
          loading={busy}
          onClick={onConfirm}
        >
          {confirmLabel}
        </Button>
        <Button type="button" variant="default" size="action" disabled={busy} onClick={onBack}>
          返回修改
        </Button>
      </div>
    </div>
  );
}

export function WriteResultPanel({
  outcome,
  doneTitle,
  failedTitle,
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
              <ActionButton key={action.label} action={action} variant={index === 0 ? 'primary' : 'default'} />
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
          <Button type="button" variant="default" size="action" aria-describedby={hintId} onClick={onBack}>
            返回
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className={styles.panel} role="alert" data-testid="write-failed">
      <SummaryCard
        title={failedTitle}
        headingLevel={headingLevel}
        titleAccessory={<StatusPill status="error" />}
        items={[...items, { label: '處理狀態', value: WRITE_FAILED_STATUS, tone: 'danger' }]}
      >
        <p className={styles.error}>{outcome.message || WRITE_FAILED_LINE}</p>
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
