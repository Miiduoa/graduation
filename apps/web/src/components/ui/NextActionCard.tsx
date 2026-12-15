'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { Button, buttonClassName } from './Button';
import styles from './Kit.module.css';

type HeroAction =
  | { label: string; href: string; onClick?: never }
  | { label: string; onClick: () => void; href?: never };

export type NextActionCardProps = {
  /** The one real next task, wrapping to keep its full name readable. */
  title: string;
  /** Deadline / time / place line, e.g. 「今晚 23:59 截止」. */
  meta?: string;
  accessory?: ReactNode;
  action: HeroAction;
  /** Optional outline secondary (desktop). */
  secondaryAction?: HeroAction;
  headingLevel?: 2 | 3;
  className?: string;
};

function HeroButton({
  action,
  primary,
  title,
}: {
  action: HeroAction;
  primary: boolean;
  title: string;
}) {
  const variant = primary ? 'inverse' : 'onBrand';
  const label = primary ? `${action.label}：${title}` : undefined;
  if (action.href !== undefined) {
    return (
      <Link
        href={action.href}
        aria-label={label}
        className={buttonClassName({ variant, size: 'action' })}
      >
        {action.label}
      </Link>
    );
  }
  return (
    <Button variant={variant} size="action" onClick={action.onClick} aria-label={label}>
      {action.label}
    </Button>
  );
}

/** Next-action hero: brand fill, on-brand text, white (inverse) primary button. */
export function NextActionCard({
  title,
  meta,
  accessory,
  action,
  secondaryAction,
  headingLevel = 2,
  className,
}: NextActionCardProps) {
  const Heading = `h${headingLevel}` as 'h2' | 'h3';
  return (
    <section className={[styles.hero, className].filter(Boolean).join(' ')}>
      <div>
        {accessory}
        {meta ? <p className={styles.heroMeta}>{meta}</p> : null}
        <Heading className={styles.heroTitle}>{title}</Heading>
      </div>
      <div className={styles.heroActions}>
        <HeroButton action={action} primary title={title} />
        {secondaryAction ? (
          <HeroButton action={secondaryAction} primary={false} title={title} />
        ) : null}
      </div>
    </section>
  );
}
