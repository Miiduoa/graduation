'use client';

import { useState } from 'react';
import { useOptionalAgentPerception } from '@/components/agentPerception/AgentPerceptionContext';
import styles from './settings.module.css';

/**
 * Web pop-ups need the browser's permission, which only a click can ask for. Allowing it also turns
 * on background notices for what nuni noticed, so class, coursework and reply notices can show.
 */
export function BrowserNotificationRow() {
  const perception = useOptionalAgentPerception();
  const [asking, setAsking] = useState(false);
  if (!perception || perception.notificationPermission === 'unsupported') return null;
  const permission = perception.notificationPermission;
  const systemOn = !!perception.state?.settings.systemNotify;
  return (
    <section className={styles.group} aria-label="瀏覽器通知">
      <div className={styles.row}>
        <div className={styles.rowText}>
          <h3>瀏覽器通知</h3>
          {permission === 'denied' && <p role="status">瀏覽器已封鎖這個網站的通知</p>}
        </div>
        <div className={styles.control}>
          {permission === 'granted' && systemOn ? (
            <span role="status">已允許</span>
          ) : permission === 'denied' ? null : (
            <button
              type="button"
              className="btn"
              disabled={asking}
              onClick={() => {
                setAsking(true);
                void perception.requestSystemNotifications().finally(() => setAsking(false));
              }}
            >
              允許
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
