'use client';

/**
 * One write-flow state as a panel: heading + status pill, label/value rows, one
 * optional message line (error, deadline, place, amount) and up to two actions.
 * Explanations go to `srHint` (screen readers only), never as grey copy.
 */
import Link from 'next/link';
import { useId, type ReactNode } from 'react';
import { Button, buttonClassName } from '@/components/ui/Button';
import { StatusPill, type StatusPillStatus } from '@/components/ui/StatusPill';
import { SummaryCard, SummaryList, type SummaryItem } from '@/components/ui/Summary';
import kit from '@/components/ui/Kit.module.css';
import styles from './FlowStatePanel.module.css';

export type FlowStatePanelAction =
  | {
      label: string;
      onClick: () => void;
      href?: never;
      variant?: 'primary' | 'secondary' | 'default' | 'danger';
      disabled?: boolean;
      loading?: boolean;
    }
  | {
      label: string;
      href: string;
      onClick?: never;
      variant?: 'primary' | 'secondary' | 'default' | 'danger';
      disabled?: never;
      loading?: never;
    };

export type FlowStatePanelProps = {
  title: string;
  headingLevel?: 2 | 3 | 4;
  status?: { status: StatusPillStatus; label?: string };
  items?: readonly SummaryItem[];
  message?: string;
  messageTone?: 'error' | 'default';
  srHint?: string;
  primary?: FlowStatePanelAction;
  secondary?: FlowStatePanelAction;
  children?: ReactNode;
  className?: string;
  /** Live-region role for the whole panel (status for progress/results, alert for errors). */
  role?: 'status' | 'alert' | 'region';
};

function ActionControl({
  action,
  fallback,
}: {
  action: FlowStatePanelAction;
  fallback: 'primary' | 'default';
}) {
  const variant = action.variant ?? fallback;
  if (action.href !== undefined) {
    return (
      <Link className={buttonClassName({ variant, size: 'action' })} href={action.href}>
        {action.label}
      </Link>
    );
  }
  return (
    <Button
      type="button"
      variant={variant}
      size="action"
      disabled={action.disabled}
      loading={action.loading}
      onClick={action.onClick}
    >
      {action.label}
    </Button>
  );
}

export function FlowStatePanel({
  title,
  headingLevel = 2,
  status,
  items,
  message,
  messageTone = 'default',
  srHint,
  primary,
  secondary,
  children,
  className,
  role = 'region',
}: FlowStatePanelProps) {
  const hintId = useId();
  const headingId = useId();
  const Heading = `h${headingLevel}` as 'h2' | 'h3' | 'h4';
  return (
    <section
      className={[styles.panel, className].filter(Boolean).join(' ')}
      role={role === 'region' ? undefined : role}
      aria-labelledby={headingId}
      aria-describedby={srHint ? hintId : undefined}
    >
      <SummaryCard as="div">
        <div className={kit.cardHeader}>
          <Heading id={headingId} className={kit.cardTitle}>
            {title}
          </Heading>
          {status ? <StatusPill status={status.status} label={status.label} /> : null}
        </div>
        {items?.length ? <SummaryList items={items} /> : null}
        {srHint ? (
          <span id={hintId} className={kit.srOnly}>
            {srHint}
          </span>
        ) : null}
      </SummaryCard>
      {message ? (
        <p
          className={styles.message}
          data-tone={messageTone === 'error' ? 'error' : undefined}
          role={messageTone === 'error' && role !== 'alert' ? 'alert' : undefined}
        >
          {message}
        </p>
      ) : null}
      {children}
      {primary || secondary ? (
        <div className={styles.actions}>
          {secondary ? <ActionControl action={secondary} fallback="default" /> : null}
          {primary ? <ActionControl action={primary} fallback="primary" /> : null}
        </div>
      ) : null}
    </section>
  );
}
