'use client';

import { useId, useState } from 'react';
import { requestPwaInstallation, usePwaInstallation } from '@/lib/pwaInstallation';
import { Button } from './ui/Button';
import styles from './PWAInstallSettings.module.css';

export function PWAInstallSettings() {
  const installation = usePwaInstallation();
  const [helpOpen, setHelpOpen] = useState(false);
  const id = useId();
  const canPrompt = installation.canPrompt || installation.busy;
  const status = installation.installed
    ? 'nuni 已加入主畫面。'
    : installation.result === 'accepted'
      ? '已送出安裝要求，等待瀏覽器完成安裝。'
      : installation.result === 'dismissed'
        ? '已取消安裝。之後想加入時，可以再回到這裡。'
        : '';

  return (
    <section className={styles.install} aria-labelledby={`${id}-title`}>
      <div className={styles.heading}>
        <div>
          <h3 id={`${id}-title`}>把 nuni 放在主畫面</h3>
        </div>
        <Button
          type="button"
          variant={canPrompt ? 'primary' : 'default'}
          loading={installation.busy}
          disabled={!installation.ready || installation.installed}
          aria-expanded={!canPrompt && !installation.installed ? helpOpen : undefined}
          aria-controls={!canPrompt && !installation.installed ? `${id}-help` : undefined}
          onClick={() => {
            if (installation.canPrompt) void requestPwaInstallation();
            else setHelpOpen((value) => !value);
          }}
        >
          {installation.installed
            ? '已加入主畫面'
            : canPrompt
              ? '加入主畫面'
              : helpOpen
                ? '收起加入方式'
                : '查看加入方式'}
        </Button>
      </div>
      <p className={styles.status} role="status" aria-live="polite">
        {status}
      </p>
      {installation.result === 'failed' && !installation.installed ? (
        <p className={styles.error} role="alert">
          無法開啟安裝視窗。可以稍後再試，或使用瀏覽器選單加入。
        </p>
      ) : null}
      <div id={`${id}-help`} hidden={!helpOpen || installation.installed} className={styles.help}>
        {installation.isIOS ? (
          <ol>
            <li>在 Safari 開啟分享選單</li>
            <li>選擇加入主畫面</li>
            <li>確認 nuni 名稱並加入</li>
          </ol>
        ) : (
          <ol>
            <li>開啟瀏覽器選單</li>
            <li>選擇安裝應用程式或加入主畫面</li>
            <li>如果沒有這個選項，改把 nuni 加入書籤</li>
          </ol>
        )}
      </div>
    </section>
  );
}
