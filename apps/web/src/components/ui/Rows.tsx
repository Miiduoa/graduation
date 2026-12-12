'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import styles from './Kit.module.css';

type RowTarget = { href?: string; onClick?: () => void; ariaLabel?: string };

function Target({
  href,
  onClick,
  ariaLabel,
  className,
  children,
}: RowTarget & { className: string; children: ReactNode }) {
  if (href) {
    return (
      <Link href={href} className={className} aria-label={ariaLabel}>
        {children}
      </Link>
    );
  }
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={className} aria-label={ariaLabel}>
        {children}
      </button>
    );
  }
  return <div className={className}>{children}</div>;
}

export type TaskCardProps = RowTarget & {
  title: string;
  /** StatusPill shown to the right of the title. */
  status?: ReactNode;
  /** One meta line: course・deadline, place, amount. Data only. */
  meta?: string;
  className?: string;
};

/** Task / notification card: title + status pill + one meta line. */
export function TaskCard({ title, status, meta, className, ...target }: TaskCardProps) {
  return (
    <Target {...target} className={[styles.taskCard, className].filter(Boolean).join(' ')}>
      <span className={styles.taskTop}>
        <span className={styles.taskTitle}>{title}</span>
        {status}
      </span>
      {meta ? <span className={styles.meta}>{meta}</span> : null}
    </Target>
  );
}

export type TimelineRowProps = RowTarget & {
  /** Time column, e.g. 「10:10」 or 「全天」. */
  time: string;
  title: string;
  /** Place and/or duration. */
  meta?: string;
  className?: string;
};

/** Timeline / event row: brand time column + card with title and one meta line. */
export function TimelineRow({ time, title, meta, className, ...target }: TimelineRowProps) {
  const interactive = Boolean(target.href || target.onClick);
  const ariaLabel =
    target.ariaLabel ?? (interactive ? [time, title, meta].filter(Boolean).join('，') : undefined);
  return (
    <div className={[styles.timeline, className].filter(Boolean).join(' ')}>
      <span className={styles.timelineTime} aria-hidden={interactive || undefined}>
        {time}
      </span>
      <Target {...target} ariaLabel={ariaLabel} className={styles.timelineCard}>
        <span className={styles.taskTitle}>{title}</span>
        {meta ? <span className={styles.meta}>{meta}</span> : null}
      </Target>
    </div>
  );
}
