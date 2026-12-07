'use client';

/* eslint-disable @next/next/no-html-link-for-pages -- Native links must also work when the application router has failed. */

import { useEffect, useRef, useSyncExternalStore } from 'react';
import styles from './GlobalRecovery.module.css';

function subscribeToConnection(onChange: () => void) {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

/** This view must work after the application providers themselves have failed. */
export function GlobalRecovery({ onRetry }: { onRetry: () => void }) {
  const heading = useRef<HTMLHeadingElement>(null);
  const online = useSyncExternalStore(
    subscribeToConnection,
    () => navigator.onLine,
    () => true,
  );

  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, []);

  return (
    <main className={styles.main} aria-labelledby="recovery-title">
      <a href="/" className={styles.brand} aria-label="nuni 首頁">
        nuni
      </a>
      <section className={styles.content}>
        <span className={styles.symbol} aria-hidden="true">
          <svg
            viewBox="0 0 24 24"
            width="24"
            height="24"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          >
            <path d="M19.5 8A8 8 0 1 0 20 15M19.5 8V3m0 5h-5" />
          </svg>
        </span>
        <h1 id="recovery-title" ref={heading} tabIndex={-1}>
          nuni 暫時打不開
        </h1>
        <p className={styles.description}>這次載入沒有完成，可以再試一次。</p>
        <p className={styles.connection} role="status" aria-live="polite" aria-atomic="true">
          {!online ? '目前沒有網路連線，恢復後再試一次。' : ''}
        </p>
        <div className={styles.actions}>
          <button
            type="button"
            className={styles.primary}
            aria-describedby="recovery-note"
            onClick={onRetry}
          >
            再試一次
          </button>
          <button
            type="button"
            className={styles.secondary}
            aria-describedby="recovery-note"
            onClick={() => window.location.reload()}
          >
            重新整理頁面
          </button>
        </div>
        <p id="recovery-note" className={styles.note}>
          重新整理會留在目前網址，尚未儲存的內容可能需要重新輸入。
        </p>
        <div className={styles.links}>
          <a href="/">返回今天</a>
          <a href="/support">取得協助</a>
        </div>
      </section>
    </main>
  );
}
