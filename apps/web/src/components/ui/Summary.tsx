import type { ReactNode } from 'react';
import styles from './Kit.module.css';

export type SummaryItem = {
  label: string;
  /** Text, a StatusPill or a switch. Missing data reads 「—」, never sample data. */
  value: ReactNode;
  tone?: 'default' | 'danger' | 'warning' | 'brand';
};

/** Detail field — Summary rows as a description list (label left, value right). */
export function SummaryList({
  items,
  className,
}: {
  items: readonly SummaryItem[];
  className?: string;
}) {
  if (!items.length) return null;
  return (
    <dl className={[styles.summaryList, className].filter(Boolean).join(' ')}>
      {items.map((item) => (
        <div key={item.label} className={styles.summaryRow}>
          <dt>{item.label}</dt>
          <dd data-tone={item.tone && item.tone !== 'default' ? item.tone : undefined}>
            {item.value}
          </dd>
        </div>
      ))}
    </dl>
  );
}

export type SummaryCardProps = {
  /** Heading 18/28 (optional). */
  title?: string;
  headingLevel?: 2 | 3 | 4;
  /** e.g. a StatusPill to the right of the title. */
  titleAccessory?: ReactNode;
  items?: readonly SummaryItem[];
  children?: ReactNode;
  /** `soft` uses the soft green fill (heading / identity cards). */
  variant?: 'surface' | 'soft';
  className?: string;
  as?: 'section' | 'div';
};

/** White card (radius 20, padding 20) with heading and label/value rows. */
export function SummaryCard({
  title,
  headingLevel = 2,
  titleAccessory,
  items,
  children,
  variant = 'surface',
  className,
  as: Tag = 'section',
}: SummaryCardProps) {
  const Heading = `h${headingLevel}` as 'h2' | 'h3' | 'h4';
  return (
    <Tag className={[styles.card, className].filter(Boolean).join(' ')} data-variant={variant}>
      {title || titleAccessory ? (
        <div className={styles.cardHeader}>
          {title ? <Heading className={styles.cardTitle}>{title}</Heading> : <span />}
          {titleAccessory}
        </div>
      ) : null}
      {items ? <SummaryList items={items} /> : null}
      {children}
    </Tag>
  );
}
