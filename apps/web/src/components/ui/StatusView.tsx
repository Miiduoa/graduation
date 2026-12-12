'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { Button } from './Button';
import { SummaryList, type SummaryItem } from './Summary';
import styles from './StatusView.module.css';

/** A button action, or a link to another page. */
export type StatusViewAction =
  | { label: string; onClick: () => void; href?: never }
  | { label: string; href: string; onClick?: never };

type StatusViewBase = {
  title?: string;
  description?: ReactNode;
  /** Replaces the default glyph (loading always shows its indicator). Never an emoji. */
  icon?: ReactNode;
  /** `compact` for cards and panels, `inline` for start-aligned rows inside a form or list. */
  size?: 'regular' | 'compact' | 'inline';
  headingLevel?: 2 | 3 | 4;
  className?: string;
  /** Summary rows (狀態 / 錯誤 / 讀取時間…) shown under the title instead of a paragraph. */
  details?: readonly SummaryItem[];
};

export type StatusViewProps =
  | (StatusViewBase & { kind: 'loading' })
  | (StatusViewBase & {
      kind: 'empty';
      title: string;
      action?: StatusViewAction;
      secondaryAction?: StatusViewAction;
    })
  | (StatusViewBase & {
      /** An error always offers a way forward: retrying is required. */
      kind: 'error';
      onRetry: () => void;
      retryLabel?: string;
      secondaryAction?: StatusViewAction;
    })
  | (StatusViewBase & {
      /** The feature exists but cannot be used right now (not enabled, outside hours, offline). */
      kind: 'unavailable';
      title: string;
      action?: StatusViewAction;
    });

export const statusViewDefaults = {
  loading: '正在載入…',
  errorTitle: '無法載入這項內容',
  // The cause is unknown here, so do not guess (e.g. blame the network).
  errorDescription: '請稍後再試一次。',
  retry: '再試一次',
} as const;

function ErrorGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" />
      <path d="M12 7.5v5.5" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="12" cy="16.25" r="1.1" fill="currentColor" />
    </svg>
  );
}

function UnavailableGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="1.8" />
      <path d="M8 12h8" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function ActionControl({ action, primary }: { action: StatusViewAction; primary: boolean }) {
  if (action.href !== undefined) {
    return (
      <Link href={action.href} className={primary ? 'btn primary' : 'btn'}>
        {action.label}
      </Link>
    );
  }
  return (
    <Button variant={primary ? 'primary' : 'default'} onClick={action.onClick}>
      {action.label}
    </Button>
  );
}

/**
 * One consistent way to show loading, empty, error and unavailable states.
 * Copy stays honest: say what is known, and offer the next step.
 */
export function StatusView(props: StatusViewProps) {
  const { kind, description, icon, size = 'regular', headingLevel = 2, className } = props;
  const Heading = `h${headingLevel}` as 'h2' | 'h3' | 'h4';
  const classes = [
    styles.root,
    size === 'compact' ? styles.compact : '',
    size === 'inline' ? styles.inline : '',
    className ?? '',
  ]
    .filter(Boolean)
    .join(' ');

  if (kind === 'loading') {
    // A polite status region; the title doubles as the announcement.
    return (
      <div className={classes} data-kind={kind} role="status" aria-live="polite" aria-atomic="true">
        <span className={styles.spinner} aria-hidden="true" />
        <p className={styles.title}>{props.title ?? statusViewDefaults.loading}</p>
        {description && <p className={styles.description}>{description}</p>}
      </div>
    );
  }

  const title = kind === 'error' ? (props.title ?? statusViewDefaults.errorTitle) : props.title;
  const glyph =
    icon ??
    (kind === 'error' ? <ErrorGlyph /> : kind === 'unavailable' ? <UnavailableGlyph /> : null);
  const body =
    kind === 'error' ? (description ?? statusViewDefaults.errorDescription) : description;

  let actions: ReactNode = null;
  if (kind === 'error') {
    actions = (
      <>
        <Button variant="primary" onClick={props.onRetry}>
          {props.retryLabel ?? statusViewDefaults.retry}
        </Button>
        {props.secondaryAction && <ActionControl action={props.secondaryAction} primary={false} />}
      </>
    );
  } else if (kind === 'empty' && (props.action || props.secondaryAction)) {
    actions = (
      <>
        {props.action && <ActionControl action={props.action} primary />}
        {props.secondaryAction && <ActionControl action={props.secondaryAction} primary={false} />}
      </>
    );
  } else if (kind === 'unavailable' && props.action) {
    actions = <ActionControl action={props.action} primary={false} />;
  }

  return (
    <div className={classes} data-kind={kind} role={kind === 'error' ? 'alert' : undefined}>
      {glyph && (
        <span className={styles.icon} aria-hidden="true">
          {glyph}
        </span>
      )}
      <Heading className={styles.title}>{title}</Heading>
      {body && <p className={styles.description}>{body}</p>}
      {props.details?.length ? (
        <SummaryList items={props.details} className={styles.details} />
      ) : null}
      {actions && <div className={styles.actions}>{actions}</div>}
    </div>
  );
}
