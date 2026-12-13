'use client';

import Link from 'next/link';
import { useId, type ReactNode } from 'react';
import {
  REVIEW_CHECKBOX_LABEL,
  WRITE_UNCONFIRMED_HINT,
  WRITE_UNCONFIRMED_LINE,
} from '@campus/shared/src/confirmedWrite';
import { Button, buttonClassName } from './Button';
import { StatusPill } from './StatusPill';
import { SummaryCard, type SummaryItem } from './Summary';
import styles from './WriteFlow.module.css';

export type WriteFlowAction =
  | { label: string; onClick: () => void; href?: never; disabled?: boolean }
  | { label: string; href: string; onClick?: never; disabled?: never };

function FlowAction({ action, variant }: { action: WriteFlowAction; variant: 'primary' | 'default' }) {
  if (action.href !== undefined) {
    return (
      <Link href={action.href} className={buttonClassName({ variant, size: 'action' })}>
        {action.label}
      </Link>
    );
  }
  return (
    <Button type="button" variant={variant} size="action" onClick={action.onClick} disabled={action.disabled}>
      {action.label}
    </Button>
  );
}

/** Secondary first, primary last (desktop reads left → right, primary on the right). */
export function WriteFlowActions({
  primary,
  secondary,
}: {
  primary?: WriteFlowAction;
  secondary?: WriteFlowAction;
}) {
  if (!primary && !secondary) return null;
  return (
    <div className={styles.actions}>
      {secondary ? <FlowAction action={secondary} variant="default" /> : null}
      {primary ? <FlowAction action={primary} variant="primary" /> : null}
    </div>
  );
}

export type ReviewPanelProps = {
  /** e.g. 確認發布校園公告 */
  title: string;
  items: readonly SummaryItem[];
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  /** e.g. 發布公告 / 確認重試 */
  submitLabel: string;
  onSubmit: () => void;
  onBack: () => void;
  busy?: boolean;
  /** Extra confirmation shown above the checkbox (e.g. 我了解清理後無法還原). */
  children?: ReactNode;
};

/**
 * Review step: the exact values that will be written, a 「我已核對內容」 checkbox
 * and the submit action, which stays disabled until the box is checked.
 */
export function ReviewPanel({
  title,
  items,
  checked,
  onCheckedChange,
  submitLabel,
  onSubmit,
  onBack,
  busy = false,
  children,
}: ReviewPanelProps) {
  const checkboxId = useId();
  return (
    <SummaryCard title={title} items={items} className={styles.panel}>
      {children}
      <label className={styles.check} htmlFor={checkboxId}>
        <input
          id={checkboxId}
          type="checkbox"
          checked={checked}
          disabled={busy}
          onChange={(event) => onCheckedChange(event.target.checked)}
        />
        <span>{REVIEW_CHECKBOX_LABEL}</span>
      </label>
      <div className={styles.actions}>
        <Button type="button" size="action" onClick={onBack} disabled={busy}>
          返回修改
        </Button>
        <Button
          type="button"
          variant="primary"
          size="action"
          onClick={onSubmit}
          disabled={!checked || busy}
          loading={busy}
        >
          {submitLabel}
        </Button>
      </div>
    </SummaryCard>
  );
}

export type WriteResultPanelProps = {
  kind: 'done' | 'unconfirmed';
  /** done: 校園公告已發布; unconfirmed: 校園公告變更未完成 */
  title: string;
  items?: readonly SummaryItem[];
  /** Server error text when there is one; the default line otherwise. */
  message?: string;
  primary?: WriteFlowAction;
  secondary?: WriteFlowAction;
};

/**
 * Receipt (only after a server receipt) or unconfirmed write. Unconfirmed is an
 * alert and never reads as success; the form keeps the operator's draft.
 */
export function WriteResultPanel({ kind, title, items = [], message, primary, secondary }: WriteResultPanelProps) {
  const done = kind === 'done';
  const statusItems: SummaryItem[] = [
    ...items,
    {
      label: '處理狀態',
      value: done ? <StatusPill status="done" label={title} /> : WRITE_UNCONFIRMED_LINE,
      tone: done ? 'default' : 'warning',
    },
  ];
  return (
    <section
      className={styles.result}
      data-kind={kind}
      role={done ? 'status' : 'alert'}
      aria-label={title}
    >
      <SummaryCard title={title} items={statusItems} as="div">
        {!done ? (
          <p className={styles.message}>{message?.trim() || WRITE_UNCONFIRMED_HINT}</p>
        ) : null}
        <WriteFlowActions primary={primary} secondary={secondary} />
      </SummaryCard>
    </section>
  );
}
