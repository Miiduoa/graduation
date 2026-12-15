import Link from 'next/link';
import type { ReactNode } from 'react';
import styles from './Kit.module.css';

export type PageTitleProps = {
  /** Shared page-title scale. No intro paragraph below (AGENTS.md). */
  title: string;
  /** One heading action (180×52 Button, e.g. 新增行程). */
  action?: ReactNode;
  /** Element id so `aria-labelledby` can point at it. */
  id?: string;
  className?: string;
};

/** In-content page heading (h1) with a right-aligned action slot. */
export function PageTitle({ title, action, id, className }: PageTitleProps) {
  return (
    <div className={[styles.pageTitle, className].filter(Boolean).join(' ')}>
      <h1 id={id} className={styles.pageTitleText}>
        {title}
      </h1>
      {action ? <div className={styles.pageTitleAction}>{action}</div> : null}
    </div>
  );
}

export type SectionHeadingProps = {
  /** Shared section-heading scale. */
  title: string;
  headingLevel?: 2 | 3;
  id?: string;
  /** Right-side text action: a link or a button. */
  action?:
    | { label: string; href: string; onClick?: never }
    | { label: string; onClick: () => void; href?: never };
  /** Spoken label when the visible action word alone is ambiguous (default 「{title}，{label}」). */
  actionAriaLabel?: string;
  /** Replaces the text action (e.g. month arrows). */
  trailing?: ReactNode;
  className?: string;
};

/** Section header with an optional right-side text action (44px hit area). */
export function SectionHeading({
  title,
  headingLevel = 2,
  id,
  action,
  actionAriaLabel,
  trailing,
  className,
}: SectionHeadingProps) {
  const Heading = `h${headingLevel}` as 'h2' | 'h3';
  const ariaLabel = actionAriaLabel ?? (action ? `${title}，${action.label}` : undefined);
  return (
    <div className={[styles.sectionHeading, className].filter(Boolean).join(' ')}>
      <Heading id={id} className={styles.sectionHeadingText}>
        {title}
      </Heading>
      {trailing ??
        (action ? (
          action.href !== undefined ? (
            <Link className={styles.textAction} href={action.href} aria-label={ariaLabel}>
              {action.label}
            </Link>
          ) : (
            <button
              type="button"
              className={styles.textAction}
              onClick={action.onClick}
              aria-label={ariaLabel}
            >
              {action.label}
            </button>
          )
        ) : null)}
    </div>
  );
}
