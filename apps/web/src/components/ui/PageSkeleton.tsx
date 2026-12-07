'use client';

import { Skeleton, SkeletonText } from './Skeleton';
import styles from './PageSkeleton.module.css';

export type PageSkeletonShape = 'list' | 'panel';

export type PageSkeletonProps = {
  /** Announced to assistive technology, e.g. 「正在載入公車資訊…」. The shapes are decorative. */
  label: string;
  /**
   * `list`: rows shaped like a service list (meta line, title, detail).
   * `panel`: one bordered card with a title, text and two actions (sign-in
   * gates, forms, detail panels).
   */
  shape?: PageSkeletonShape;
  /** Rows in the `list` shape. Match the first page of real results. */
  rows?: number;
  /** A search field and a filter button above the content. */
  toolbar?: boolean;
  /** Layout only (e.g. a max width that matches the final card). */
  className?: string;
};

/**
 * A page or section while it loads, shaped like what will replace it so
 * nothing jumps when content arrives. Dependency-free on purpose (only
 * `Skeleton`), so isolated QA fixture bundles can render it; pair it with
 * `StatusView` for the states that follow (empty, error, unavailable, sign-in).
 */
export function PageSkeleton({
  label,
  shape = 'list',
  rows = 4,
  toolbar = true,
  className,
}: PageSkeletonProps) {
  return (
    <div
      className={[styles.skeleton, className].filter(Boolean).join(' ')}
      role="status"
      aria-live="polite"
      data-shape={shape}
    >
      <span className={styles.srOnly}>{label}</span>
      {toolbar && (
        <span className={styles.toolbar} aria-hidden="true">
          <Skeleton height="44px" borderRadius="var(--radius-sm)" className={styles.search} />
          <Skeleton width="6rem" height="44px" borderRadius="var(--radius-sm)" />
        </span>
      )}
      {shape === 'panel' ? (
        <span className={styles.panel} aria-hidden="true">
          <Skeleton width="min(16rem, 70%)" height="1.375rem" />
          <SkeletonText lines={3} lastLineWidth="55%" />
          <span className={styles.actions}>
            <Skeleton width="7rem" height="44px" borderRadius="var(--radius-sm)" />
            <Skeleton width="6rem" height="44px" borderRadius="var(--radius-sm)" />
          </span>
        </span>
      ) : (
        <span className={styles.rows} aria-hidden="true">
          {Array.from({ length: rows }, (_, row) => (
            <span key={row} className={styles.row}>
              <span className={styles.meta}>
                <Skeleton width="3rem" height="0.75rem" />
                <Skeleton width="5rem" height="0.75rem" />
              </span>
              <Skeleton width="min(22rem, 80%)" height="1.125rem" />
              <Skeleton width="min(30rem, 92%)" height="0.875rem" />
            </span>
          ))}
        </span>
      )}
    </div>
  );
}
