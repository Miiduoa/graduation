'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AGENT_DELETE_MODEL_ACTION,
  AGENT_MODEL_DELETED_TEXT,
  AGENT_MODEL_EVENT,
  listAcceptedAgentConsentKeys,
  notifyAgentModelChanged,
} from '@campus/shared/src/todaySenseAgent';
import {
  deleteTodaySenseModelCache,
  inspectTodaySenseModelCache,
} from '@/lib/todaySenseAgentRuntime';
import styles from './settings.module.css';

type Inventory = {
  cache: Awaited<ReturnType<typeof inspectTodaySenseModelCache>>;
  consent: boolean | null;
};

async function readInventory(): Promise<Inventory> {
  const cache = await inspectTodaySenseModelCache();
  try {
    return { cache, consent: listAcceptedAgentConsentKeys(window.localStorage).length > 0 };
  } catch {
    return { cache, consent: null };
  }
}

function describe(inventory: Inventory | null) {
  if (!inventory) return '正在確認裝置儲存空間…';
  if (inventory.cache === 'unavailable' || inventory.consent === null)
    return '暫時無法確認裝置儲存狀態。';
  if (inventory.cache === 'present') return '這台裝置有模型檔案。';
  return inventory.consent ? '有使用同意紀錄，目前沒有模型檔案。' : '裝置尚未安裝模型';
}

export function DeviceModelSettings() {
  const [inventory, setInventory] = useState<Inventory | null>(null);
  const [phase, setPhase] = useState<'view' | 'confirm' | 'deleting' | 'removed' | 'failed'>(
    'view',
  );
  const request = useRef(0);
  const active = useRef(false);
  const busy = useRef(false);

  const refresh = useCallback(async () => {
    if (busy.current) return;
    const id = ++request.current;
    const result = await readInventory();
    if (active.current && id === request.current) setInventory(result);
  }, []);

  useEffect(() => {
    active.current = true;
    void refresh();
    window.addEventListener('storage', refresh);
    window.addEventListener(AGENT_MODEL_EVENT, refresh);
    return () => {
      active.current = false;
      window.removeEventListener('storage', refresh);
      window.removeEventListener(AGENT_MODEL_EVENT, refresh);
    };
  }, [refresh]);

  async function remove() {
    if (busy.current || phase !== 'confirm') return;
    busy.current = true;
    ++request.current;
    setPhase('deleting');
    try {
      for (const key of listAcceptedAgentConsentKeys(window.localStorage)) {
        window.localStorage.removeItem(key);
      }
      notifyAgentModelChanged();
      const result = await deleteTodaySenseModelCache();
      const saved = await readInventory();
      if (active.current) {
        setInventory(saved);
        setPhase(
          result.released && saved.cache === 'empty' && saved.consent === false
            ? 'removed'
            : 'failed',
        );
      }
    } catch {
      if (active.current) setPhase('failed');
    } finally {
      busy.current = false;
    }
  }

  const hasData = inventory?.cache === 'present' || inventory?.consent === true;
  const uncertain = inventory?.cache === 'unavailable' || inventory?.consent === null;

  const messages = {
    view: describe(inventory),
    confirm: '刪除此瀏覽器的裝置端模型檔案與使用同意紀錄？',
    deleting: '正在清除模型檔案與同意紀錄。',
    failed: '尚未確認模型檔案與同意紀錄均已清除。',
    removed: !hasData && !uncertain ? AGENT_MODEL_DELETED_TEXT : describe(inventory),
  };

  return (
    <section aria-labelledby="device-model-heading" className={styles.row}>
      <div className={styles.rowText}>
        <h3 id="device-model-heading">裝置端模型</h3>
        <p role="status" aria-live="polite">
          {messages[phase]}
        </p>
      </div>
      <div className={styles.actions}>
        {phase === 'confirm' ? (
          <>
            <button type="button" className="btn primary" onClick={() => void remove()}>
              確認刪除
            </button>
            <button type="button" className="btn" onClick={() => setPhase('view')}>
              保留模型
            </button>
          </>
        ) : (
          phase !== 'deleting' && (
            <>
              {(hasData || phase === 'failed') && (
                <button type="button" className="btn" onClick={() => setPhase('confirm')}>
                  {AGENT_DELETE_MODEL_ACTION}
                </button>
              )}
              {(uncertain || phase === 'failed') && (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    setPhase('view');
                    void refresh();
                  }}
                >
                  重新確認
                </button>
              )}
            </>
          )
        )}
      </div>
    </section>
  );
}
