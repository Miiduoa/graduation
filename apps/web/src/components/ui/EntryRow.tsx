'use client';

import Link from 'next/link';
import { Children, isValidElement, useId, type ReactNode } from 'react';
import styles from './Kit.module.css';

function Chevron({ kind }: { kind: 'next' | 'external' | 'selected' }) {
  return (
    <svg
      className={styles.entryChevron}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {kind === 'selected' ? (
        <path d="m5 12.5 4.5 4.5L19 7.5" />
      ) : kind === 'external' ? (
        <path d="M14 5h5v5M19 5l-8 8M17 14v4a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1h4" />
      ) : (
        <path d="m10 6 6 6-6 6" />
      )}
    </svg>
  );
}

type EntryRowBase = {
  /** The entry name. There is deliberately no description prop (DEVELOPMENT.md). */
  name: string;
  /** Decorative icon, e.g. `<CampusIcon name="settings" />`. */
  icon?: ReactNode;
  /** Current choice (workspace, school): soft fill and a check. */
  selected?: boolean;
  danger?: boolean;
  /** Trailing StatusPill or count badge — data, not a caption. */
  trailing?: ReactNode;
  /** Screen-reader-only condition (sign-in required, not enabled…), via aria-describedby. */
  srHint?: string;
  className?: string;
};

export type EntryRowProps = EntryRowBase &
  (
    | { href: string; external?: boolean; onClick?: never; disabled?: never }
    | { href?: never; external?: never; onClick: () => void; disabled?: boolean }
  );

/** 60px entry row: icon, name, chevron. */
export function EntryRow(props: EntryRowProps) {
  const hintId = useId();
  const { name, icon, selected = false, danger = false, trailing, srHint, className } = props;
  const content = (
    <>
      {icon ? (
        <span className={styles.entryIcon} aria-hidden="true">
          {icon}
        </span>
      ) : null}
      <span className={styles.entryName}>{name}</span>
      {trailing}
      <Chevron kind={selected ? 'selected' : props.external ? 'external' : 'next'} />
    </>
  );
  // Outside the control so it describes the row without becoming part of its name.
  const hint = srHint ? (
    <span id={hintId} className={styles.srOnly}>
      {srHint}
    </span>
  ) : null;
  const shared = {
    className: [styles.entry, className].filter(Boolean).join(' '),
    'data-selected': selected ? 'true' : undefined,
    'data-danger': danger ? 'true' : undefined,
    'aria-describedby': srHint ? hintId : undefined,
  };

  if (props.href !== undefined) {
    if (props.external) {
      return (
        <>
          <a {...shared} href={props.href} target="_blank" rel="noopener noreferrer">
            {content}
            <span className={styles.srOnly}>（另開分頁）</span>
          </a>
          {hint}
        </>
      );
    }
    return (
      <>
        <Link {...shared} href={props.href} aria-current={selected ? 'true' : undefined}>
          {content}
        </Link>
        {hint}
      </>
    );
  }
  return (
    <>
      <button
        {...shared}
        type="button"
        onClick={props.onClick}
        disabled={props.disabled}
        aria-pressed={selected ? true : undefined}
      >
        {content}
      </button>
      {hint}
    </>
  );
}

/** A white card of entry rows separated by dividers. */
export function EntryGroup({
  children,
  label,
  className,
}: {
  children: ReactNode;
  /** Accessible name of the list. */
  label?: string;
  className?: string;
}) {
  return (
    <ul className={[styles.entryGroup, className].filter(Boolean).join(' ')} aria-label={label}>
      {Children.toArray(children)
        .filter(isValidElement)
        .map((child, index) => (
          <li key={child.key ?? index}>{child}</li>
        ))}
    </ul>
  );
}
