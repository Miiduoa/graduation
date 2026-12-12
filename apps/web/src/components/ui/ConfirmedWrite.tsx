'use client';

import Link from 'next/link';
import { useState, type ReactNode } from 'react';
import { Button, buttonClassName } from './Button';
import { StatusPill } from './StatusPill';
import { SummaryCard, type SummaryItem } from './Summary';
import styles from './ConfirmedWrite.module.css';

export type ConfirmedWriteAction =
  | { label: string; onClick: () => void; href?: never; disabled?: boolean }
  | { label: string; href: string; onClick?: never; disabled?: never };

function ActionControl({
  action,
  variant,
}: {
  action: ConfirmedWriteAction;
  variant: 'primary' | 'secondary' | 'default' | 'danger';
}) {
  if (action.href !== undefined)
    return (
      <Link className={buttonClassName({ variant, size: 'action', fullWidth: true })} href={action.href}>
        {action.label}
      </Link>
    );
  return (
    <Button variant={variant} size="action" fullWidth disabled={action.disabled} onClick={action.onClick}>
      {action.label}
    </Button>
  );
}

/**
 * Awaiting-confirmation step: what will be written, a 「我已核對內容」 check that gates
 * the one write, and a way back to the draft.
 */
export function ReviewConfirm({
  title,
  items,
  checkLabel = '我已核對內容',
  confirmLabel,
  confirmVariant = 'primary',
  onConfirm,
  backLabel = '返回修改',
  onBack,
  busy = false,
  disabled = false,
  headingLevel = 3,
}: {
  title: string;
  items: readonly SummaryItem[];
  checkLabel?: string;
  confirmLabel: string;
  confirmVariant?: 'primary' | 'danger';
  onConfirm: () => void;
  backLabel?: string;
  onBack: () => void;
  busy?: boolean;
  disabled?: boolean;
  headingLevel?: 2 | 3 | 4;
}) {
  const [checked, setChecked] = useState(false);
  const Heading = `h${headingLevel}` as 'h2' | 'h3' | 'h4';
  return (
    <form
      className={styles.stack}
      aria-label={title}
      onSubmit={(event) => {
        event.preventDefault();
        if (!checked || busy || disabled) return;
        onConfirm();
      }}
    >
      <Heading className={styles.title}>{title}</Heading>
      <SummaryCard as="div" items={items}>
        <label className={styles.check}>
          <span>{checkLabel}</span>
          <input
            type="checkbox"
            checked={checked}
            disabled={busy}
            onChange={(event) => setChecked(event.target.checked)}
          />
        </label>
      </SummaryCard>
      <div className={styles.actions}>
        <Button
          type="submit"
          variant={confirmVariant}
          size="action"
          fullWidth
          loading={busy}
          disabled={!checked || busy || disabled}
        >
          {confirmLabel}
        </Button>
        <Button type="button" size="action" fullWidth disabled={busy} onClick={onBack}>
          {backLabel}
        </Button>
      </div>
    </form>
  );
}

/**
 * Result of a write. `done` only after a server receipt (or, for a local file, after the
 * file was produced); `failed` keeps the draft and says nothing was confirmed.
 */
export function WriteResult({
  kind,
  title,
  items = [],
  message,
  primary,
  secondary,
  headingLevel = 3,
  children,
}: {
  kind: 'done' | 'failed' | 'pending';
  title: string;
  items?: readonly SummaryItem[];
  /** One line: an error, or where the result can be checked. */
  message?: string;
  primary?: ConfirmedWriteAction;
  secondary?: ConfirmedWriteAction;
  headingLevel?: 2 | 3 | 4;
  children?: ReactNode;
}) {
  const Heading = `h${headingLevel}` as 'h2' | 'h3' | 'h4';
  const pill =
    kind === 'done' ? (
      <StatusPill status="done" />
    ) : kind === 'failed' ? (
      <StatusPill status="error" />
    ) : (
      <StatusPill status="unknown" />
    );
  return (
    <section
      className={styles.stack}
      role={kind === 'failed' ? 'alert' : 'status'}
      aria-label={title}
      data-result={kind}
    >
      <Heading className={styles.title}>{title}</Heading>
      <SummaryCard as="div" titleAccessory={pill} items={items}>
        {message ? (
          <p className={styles.message} data-tone={kind === 'failed' ? 'danger' : undefined}>
            {message}
          </p>
        ) : null}
        {children}
      </SummaryCard>
      {primary || secondary ? (
        <div className={styles.actions}>
          {primary ? <ActionControl action={primary} variant="primary" /> : null}
          {secondary ? <ActionControl action={secondary} variant="default" /> : null}
        </div>
      ) : null}
    </section>
  );
}
