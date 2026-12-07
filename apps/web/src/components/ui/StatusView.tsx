'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { Button } from './Button';
import styles from './StatusView.module.css';

/**
 * What a status can offer next:
 * - `{ label, onClick }` renders a button.
 * - `{ label, href }` renders an in-app link (站內前往).
 * - `{ label, href, external: true }` opens another site in a new tab: it gets
 *   `target="_blank" rel="noopener noreferrer"`, a decorative ↗, and an
 *   accessible name that says it opens a new tab. Use it only for other sites.
 */
export type StatusViewAction =
  | { label: string; onClick: () => void; href?: never; external?: never }
  | { label: string; href: string; onClick?: never; external?: boolean };

type StatusViewBase = {
  title?: string;
  description?: ReactNode;
  /** Replaces the default glyph (loading always shows its indicator). Never an emoji. */
  icon?: ReactNode;
  /** `compact` for cards and panels, `inline` for start-aligned rows inside a form or list. */
  size?: 'regular' | 'compact' | 'inline';
  headingLevel?: 2 | 3 | 4;
  className?: string;
};

/**
 * Pick the kind by what is true, not by how it should look:
 * - `loading`: still reading; announced politely, no actions.
 * - `empty`: the read finished and there is nothing (never use it for a failure).
 * - `error`: the read failed; a retry is required.
 * - `unavailable`: the feature cannot be used right now (not enabled, outside
 *   hours, no permission). Its optional action is a secondary way elsewhere.
 * - `signin`: the content needs an account. Neutral, not a warning; signing in
 *   is the one next step, so `action` is required and rendered as primary.
 */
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
    })
  | (StatusViewBase & {
      /** Sign in to continue: the primary action is the way in (usually a login link). */
      kind: 'signin';
      title: string;
      action: StatusViewAction;
      secondaryAction?: StatusViewAction;
    });

export const statusViewDefaults = {
  loading: '正在載入…',
  errorTitle: '無法載入這項內容',
  // The cause is unknown here, so do not guess (e.g. blame the network).
  errorDescription: '請稍後再試一次。',
  retry: '再試一次',
  /** Appended to an external link's accessible name. */
  opensNewTab: '（在新分頁開啟）',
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

/** A person: an account is needed. Deliberately not a lock or a warning sign. */
function SigninGlyph() {
  return (
    <svg viewBox="0 0 24 24" fill="none" aria-hidden="true" focusable="false">
      <circle cx="12" cy="8.5" r="3.5" stroke="currentColor" strokeWidth="1.8" />
      <path
        d="M5.5 19.5c.8-3.3 3.4-5.25 6.5-5.25s5.7 1.95 6.5 5.25"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ActionControl({ action, primary }: { action: StatusViewAction; primary: boolean }) {
  const className = primary ? 'btn primary' : 'btn';
  if (action.href !== undefined && action.external) {
    return (
      <a href={action.href} className={className} target="_blank" rel="noopener noreferrer">
        {action.label}
        <span aria-hidden="true">↗</span>
        <span className={styles.srOnly}>{statusViewDefaults.opensNewTab}</span>
      </a>
    );
  }
  if (action.href !== undefined) {
    return (
      <Link href={action.href} className={className}>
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

function glyphFor(kind: Exclude<StatusViewProps['kind'], 'loading'>) {
  if (kind === 'error') return <ErrorGlyph />;
  if (kind === 'unavailable') return <UnavailableGlyph />;
  if (kind === 'signin') return <SigninGlyph />;
  return null;
}

/**
 * One consistent way to show loading, empty, error, unavailable and
 * sign-in states. Copy stays honest: say what is known, and offer the next step.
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
  const glyph = icon ?? glyphFor(kind);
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
  } else if ((kind === 'empty' || kind === 'signin') && (props.action || props.secondaryAction)) {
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
      {actions && <div className={styles.actions}>{actions}</div>}
    </div>
  );
}
