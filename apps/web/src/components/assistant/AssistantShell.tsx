'use client';

import type { ReactNode } from 'react';
import Link from 'next/link';
import type { CanonicalTask, SyncHealthStatus, TaskUrgency } from '@campus/shared/src/todaySnapshot';
import styles from './AssistantShell.module.css';

const URGENCY_LABEL: Record<TaskUrgency, string> = {
  overdue: '已逾期',
  due_soon: '24 小時內',
  upcoming: '即將到期',
  undated: '待安排',
};

export interface AssistantShellProps {
  title?: string;
  focusTasks: CanonicalTask[];
  syncStatus: SyncHealthStatus;
  onRetrySync?: () => void;
  assistantSlot: ReactNode;
  secondarySlot?: ReactNode;
}

/**
 * Unified AI-first surface designed to replace the split TodayAssistantDisclosure,
 * TodayAgent, and standalone /ai-assistant entry points.
 */
export function AssistantShell({
  title = '今天要處理什麼？',
  focusTasks,
  syncStatus,
  onRetrySync,
  assistantSlot,
  secondarySlot,
}: AssistantShellProps) {
  const showSyncWarning = syncStatus === 'partial' || syncStatus === 'degraded';

  return (
    <section className={styles.shell} aria-label="nuni AI 主畫布">
      <header className={styles.header}>
        <h1 className={styles.title}>{title}</h1>
        {showSyncWarning ? (
          <div className={styles.syncAlert} role="status">
            <span>
              {syncStatus === 'degraded'
                ? '目前無法同步課程資料'
                : '部分來源尚未同步，已先顯示可用項目'}
            </span>
            {onRetrySync ? (
              <button type="button" className={styles.retryButton} onClick={onRetrySync}>
                重試
              </button>
            ) : null}
          </div>
        ) : syncStatus === 'loading' ? (
          <span className={styles.syncQuiet} role="status">
            同步中…
          </span>
        ) : null}
      </header>

      {focusTasks.length > 0 ? (
        <div className={styles.focusStrip} aria-label="當下焦點待辦">
          {focusTasks.slice(0, 3).map((task) => (
            <Link key={task.canonicalId} href={task.href} className={styles.focusCard}>
              <span className={styles.badge} data-urgency={task.urgency}>
                {URGENCY_LABEL[task.urgency]}
              </span>
              <strong className={styles.taskTitle}>{task.title}</strong>
              <span className={styles.courseName}>{task.courseName}</span>
            </Link>
          ))}
        </div>
      ) : null}

      <div className={styles.primaryCanvas}>{assistantSlot}</div>

      {secondarySlot ? <div className={styles.secondary}>{secondarySlot}</div> : null}
    </section>
  );
}
