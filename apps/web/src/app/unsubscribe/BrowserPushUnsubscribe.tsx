'use client';

import { useState, useRef } from 'react';
import { Button } from '@/components/ui/Button';
import {
  unsubscribeBrowserPush,
  type BrowserPushUnsubscribeResult,
} from '@/lib/browserPushSubscription';
import styles from './unsubscribe.module.css';

const messages: Record<BrowserPushUnsubscribeResult['status'], string> = {
  unsubscribed: '已取消這個瀏覽器的 nuni 推播訂閱。',
  'not-subscribed': '這個瀏覽器目前沒有 nuni 推播訂閱，不需要取消。',
  unsupported: '這個瀏覽器無法使用網站推播管理。請到瀏覽器或手機的網站通知設定確認。',
  failed: '目前無法確認推播已取消。請再試一次，或到瀏覽器的網站通知設定關閉權限。',
  timeout: '這次等候已超時，還無法確認是否已取消。請重新確認，或到瀏覽器的網站通知設定檢查。',
};

export function BrowserPushUnsubscribe() {
  const [pending, setPending] = useState(false);
  const running = useRef(false);
  const [result, setResult] = useState<BrowserPushUnsubscribeResult | null>(null);
  return (
    <div className={styles.controls}>
      <Button
        variant="primary"
        fullWidth
        type="button"
        disabled={pending}
        aria-busy={pending}
        onClick={async () => {
          if (running.current) return;
          running.current = true;
          setPending(true);
          setResult(null);
          try {
            setResult(await unsubscribeBrowserPush());
          } catch {
            setResult({ status: 'failed' });
          } finally {
            running.current = false;
            setPending(false);
          }
        }}
      >
        {pending
          ? '正在確認推播訂閱…'
          : result?.status === 'timeout' || result?.status === 'failed'
            ? '重新確認'
            : '取消此瀏覽器推播'}
      </Button>
      <p role="status" aria-live="polite">
        {pending ? '正在確認，請稍候。' : result ? messages[result.status] : ''}
      </p>
    </div>
  );
}
