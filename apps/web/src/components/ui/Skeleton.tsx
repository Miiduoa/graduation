'use client';

import type { CSSProperties } from 'react';
import styles from './Skeleton.module.css';

interface SkeletonProps {
  width?: string | number;
  height?: string | number;
  borderRadius?: string | number;
  style?: CSSProperties;
  className?: string;
}

/** A decorative placeholder. Announce loading from the surrounding region, not here. */
export function Skeleton({
  width = '100%',
  height = '20px',
  borderRadius,
  style,
  className,
}: SkeletonProps) {
  return (
    <span
      aria-hidden="true"
      className={[styles.skeleton, className].filter(Boolean).join(' ')}
      style={{ width, height, borderRadius, ...style }}
    />
  );
}

export function SkeletonText({
  lines = 3,
  width = '100%',
  lastLineWidth = '60%',
  gap = '12px',
}: {
  lines?: number;
  width?: string | number;
  lastLineWidth?: string | number;
  gap?: string | number;
}) {
  return (
    <span className={styles.stack} style={{ gap }} aria-hidden="true">
      {Array.from({ length: lines }).map((_, i) => (
        <Skeleton key={i} width={i === lines - 1 ? lastLineWidth : width} height="14px" />
      ))}
    </span>
  );
}

export function SkeletonCard() {
  return (
    <div className={styles.card} aria-hidden="true">
      <div className={styles.cardHead}>
        <Skeleton width="48px" height="48px" borderRadius="var(--radius-sm)" />
        <div className={styles.cardHeadText}>
          <Skeleton width="60%" height="16px" />
          <Skeleton width="40%" height="12px" />
        </div>
      </div>
      <SkeletonText lines={2} />
    </div>
  );
}

export function SkeletonList({ count = 3 }: { count?: number }) {
  return (
    <div className={styles.list} aria-hidden="true">
      {Array.from({ length: count }).map((_, i) => (
        <SkeletonCard key={i} />
      ))}
    </div>
  );
}

export function SkeletonAvatar({ size = 40 }: { size?: number }) {
  return <Skeleton width={size} height={size} borderRadius="50%" />;
}

export function SkeletonButton({ width = '100px' }: { width?: string | number }) {
  return <Skeleton width={width} height="44px" borderRadius="var(--radius-sm)" />;
}

export function SkeletonTable({ rows = 5, columns = 4 }: { rows?: number; columns?: number }) {
  const columnStyle = { '--skeleton-columns': columns } as CSSProperties;
  return (
    <div className={styles.table} aria-hidden="true">
      <div className={`${styles.tableRow} ${styles.tableHead}`} style={columnStyle}>
        {Array.from({ length: columns }).map((_, i) => (
          <Skeleton key={i} width="80%" height="14px" />
        ))}
      </div>
      {Array.from({ length: rows }).map((_, rowIndex) => (
        <div key={rowIndex} className={styles.tableRow} style={columnStyle}>
          {Array.from({ length: columns }).map((_, colIndex) => (
            <Skeleton key={colIndex} width={colIndex === 0 ? '90%' : '70%'} height="14px" />
          ))}
        </div>
      ))}
    </div>
  );
}

export type { SkeletonProps };
