'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { Button } from './Button';
import styles from './StateCard.module.css';

/**
 * One block for a write or access state: editing, confirmation, receipt, write-failed,
 * unknown result, permission-denied and not-enabled. A receipt (`done`) is only shown
 * after the server replied. Rows carry the facts; `message` is one line (error, deadline,
 * place or amount), never an explanatory paragraph.
 */
export type StateCardKind =
  | 'info'
  | 'confirm'
  | 'pending'
  | 'done'
  | 'error'
  | 'unknown'
  | 'denied'
  | 'unavailable';

export type StateCardAction =
  | { label: string; onClick: () => void; disabled?: boolean; href?: never }
  | { label: string; href: string; onClick?: never; disabled?: never };

export type StateCardRow = { label: string; value: ReactNode };

const PILL: Partial<Record<StateCardKind, { label: string; tone: string }>> = {
  pending: { label: '處理中', tone: 'brand' },
  done: { label: '已完成', tone: 'success' },
  error: { label: '未完成', tone: 'danger' },
  unknown: { label: '待確認', tone: 'warning' },
  denied: { label: '無權限', tone: 'warning' },
  unavailable: { label: '尚未開放', tone: 'neutral' },
};

function PillGlyph({ kind }: { kind: StateCardKind }) {
  if (kind === 'done')
    return (
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
        <path
          d="m5 12.5 4.5 4.5L19 7.5"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  if (kind === 'error' || kind === 'unknown' || kind === 'denied')
    return (
      <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
        <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" />
        <path d="M12 7.5v5.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
        <circle cx="12" cy="16.25" r="1.1" fill="currentColor" />
      </svg>
    );
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" />
      <path d="M8 12h8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function ActionControl({ action, primary }: { action: StateCardAction; primary: boolean }) {
  if (action.href !== undefined)
    return (
      <Link href={action.href} className={primary ? 'btn primary' : 'btn'}>
        {action.label}
      </Link>
    );
  return (
    <Button
      variant={primary ? 'primary' : 'default'}
      disabled={action.disabled}
      onClick={action.onClick}
    >
      {action.label}
    </Button>
  );
}

export function StateCard({
  kind = 'info',
  title,
  headingLevel = 2,
  status,
  message,
  rows = [],
  children,
  primaryAction,
  secondaryAction,
  className,
  testId,
}: {
  kind?: StateCardKind;
  title: string;
  headingLevel?: 2 | 3;
  /** Overrides the pill label; the tone still follows `kind`. */
  status?: string;
  message?: ReactNode;
  rows?: StateCardRow[];
  children?: ReactNode;
  primaryAction?: StateCardAction;
  secondaryAction?: StateCardAction;
  className?: string;
  testId?: string;
}) {
  const Heading = headingLevel === 3 ? 'h3' : 'h2';
  const pill = PILL[kind];
  const role =
    kind === 'error'
      ? 'alert'
      : kind === 'done' || kind === 'unknown' || kind === 'pending'
        ? 'status'
        : undefined;
  return (
    <section
      className={[styles.card, className].filter(Boolean).join(' ')}
      data-kind={kind}
      data-testid={testId}
      role={role}
      aria-busy={kind === 'pending' || undefined}
      aria-label={title}
    >
      <div className={styles.heading}>
        <Heading className={styles.title}>{title}</Heading>
        {pill ? (
          <span className={styles.pill} data-tone={pill.tone}>
            <PillGlyph kind={kind} />
            {status ?? pill.label}
          </span>
        ) : null}
      </div>
      {message ? <p className={styles.message}>{message}</p> : null}
      {rows.length ? (
        <dl className={styles.rows}>
          {rows.map((row) => (
            <div className={styles.row} key={row.label}>
              <dt>{row.label}</dt>
              <dd>{row.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {children}
      {primaryAction || secondaryAction ? (
        <div className={styles.actions}>
          {secondaryAction ? <ActionControl action={secondaryAction} primary={false} /> : null}
          {primaryAction ? <ActionControl action={primaryAction} primary /> : null}
        </div>
      ) : null}
    </section>
  );
}
