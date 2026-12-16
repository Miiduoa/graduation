'use client';

import { useState, useEffect } from 'react';
import styles from './SystemNotice.module.css';

/** How long the "connection restored" announcement stays in the live region. */
export const RESTORED_NOTICE_MS = 5000;

export function OfflineBanner() {
  const [connectivity, setConnectivity] = useState<'initial' | 'offline' | 'restored'>('initial');

  useEffect(() => {
    const handleOnline = () => setConnectivity((previous) =>
      previous === 'offline' ? 'restored' : previous,
    );
    const handleOffline = () => setConnectivity('offline');

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    if (!navigator.onLine) handleOffline();

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  useEffect(() => {
    if (connectivity !== 'restored') return;
    const timer = window.setTimeout(() => setConnectivity('initial'), RESTORED_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [connectivity]);

  const isOffline = connectivity === 'offline';
  // Keep the live region mounted before the first change, so assistive
  // technology can announce both loss and restoration without moving focus.
  return (
    <div
      className={isOffline ? styles.offline : styles.offlineStatusIdle}
      role="status"
      aria-live="polite"
      aria-atomic="true"
    >
      {isOffline
        ? '目前沒有網路連線，恢復連線後再試。'
        : connectivity === 'restored'
          ? '裝置已恢復網路連線，可以再試一次。'
          : ''}
    </div>
  );
}

export default OfflineBanner;
