'use client';

import { useLinkStatus } from 'next/link';
import styles from './NavigationLinkFeedback.module.css';

/** Place inside a positioned Next Link. The router owns completion and cancellation. */
export function NavigationLinkFeedback({ label }: { label: string }) {
  const { pending } = useLinkStatus();
  return (
    <>
      <span
        className={styles.hint}
        data-navigation-pending={pending ? 'true' : undefined}
        aria-hidden="true"
      >
        <span className={styles.spinner} />
      </span>
      <span className={styles.announcement} aria-live="polite" aria-atomic="true">
        {pending ? `正在開啟${label}…` : ''}
      </span>
    </>
  );
}
