'use client';

import { useState, useEffect, useRef } from 'react';
import { activateServiceWorkerUpdate } from '@/lib/serviceWorkerUpdates';
import { loadFailureCopy } from '@campus/shared/src/loadFailureCopy';
import { Button } from './ui/Button';
import styles from './SystemNotice.module.css';

export function UpdateBanner() {
  const [showUpdate, setShowUpdate] = useState(false);
  const [deferred, setDeferred] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const registration = useRef<ServiceWorkerRegistration | null>(null);
  const mounted = useRef(false);
  const updating = useRef(false);

  useEffect(() => {
    mounted.current = true;
    if (!('serviceWorker' in navigator)) return;
    const check = async () => {
      try {
        const current = await navigator.serviceWorker.getRegistration();
        if (mounted.current && current?.waiting) {
          registration.current = current;
          setShowUpdate(true);
        }
      } catch {
        // An unavailable worker must not prevent the current page from working.
      }
    };
    window.addEventListener('swUpdate', check);
    void check();
    return () => {
      mounted.current = false;
      window.removeEventListener('swUpdate', check);
    };
  }, []);

  async function handleRefresh() {
    if (!registration.current || updating.current) return;
    updating.current = true;
    setBusy(true);
    setError('');
    try {
      await activateServiceWorkerUpdate(registration.current);
      if (mounted.current) window.location.reload();
    } catch (error) {
      if (mounted.current) {
        setError(
          `更新尚未完成，頁面已保留。${loadFailureCopy(error, { online: navigator.onLine })}。`,
        );
      }
    } finally {
      updating.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  if (!showUpdate || deferred) return null;

  return (
    <section className={styles.notice} aria-label="版本更新" aria-busy={busy || undefined}>
      <div className={styles.content}>
        <h2 className={styles.title}>{busy ? '正在更新' : '新版本已準備完成'}</h2>
        {/* ui-gate: allow-helper-copy — draft-loss risk cue, kept visible on purpose */}
        <p id="update-banner-hint" className={styles.description}>
          儲存正在編輯的內容後，再重新載入。
        </p>
      </div>
      <div className={styles.actions}>
        <Button
          type="button"
          variant="primary"
          loading={busy}
          aria-describedby="update-banner-hint"
          onClick={() => void handleRefresh()}
        >
          {busy ? '正在套用新版本…' : '更新並重新載入'}
        </Button>
        <Button type="button" disabled={busy} onClick={() => setDeferred(true)}>
          稍後更新
        </Button>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

export default UpdateBanner;
