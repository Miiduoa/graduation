'use client';

import type { AgentAwarenessState } from '@/lib/useAgentAwareness';
import { agentAwarenessSourceHref, currentAgentAttention } from '@/lib/agentAwarenessView';
import { AssistantReplyLink } from './AssistantReplyLink';
import styles from './AwarenessBriefing.module.css';

export function AwarenessBriefing({ awareness }: { awareness: AgentAwarenessState }) {
  const snapshot = awareness.snapshot;
  if (!snapshot || (!snapshot.preferences.enabled && snapshot.memories.length === 0)) return null;
  const items = awareness.stale ? [] : currentAgentAttention(snapshot);
  const summary = awareness.stale ? '等待更新' : items.length ? `${items.length} 則提醒`
    : !snapshot.preferences.enabled ? '背景追蹤未啟用'
    : snapshot.runtime.status === 'unavailable' ? '來源待確認' : '目前沒有新提醒';
  return <details className={styles.briefing}>
    <summary className={styles.heading}>帳號記憶與提醒<span>{summary}</span></summary>
    <div className={styles.content}>
      <div className={styles.actions}>
        <AssistantReplyLink href={'/settings?' + new URLSearchParams({ section: 'assistant', schoolId: snapshot.schoolId })}>管理記憶與提醒</AssistantReplyLink>
        <button type="button" disabled={awareness.loading} onClick={() => void awareness.refresh({ sources: true })}>{awareness.loading ? '檢查中…' : '重新檢查來源'}</button>
      </div>
      {snapshot.memories.length > 0 && <p>帳號中已記住 {snapshot.memories.length} 件事。</p>}
      {snapshot.runtime.lastCheckedAt && <p>伺服器最近檢查 <time dateTime={snapshot.runtime.lastCheckedAt}>{new Intl.DateTimeFormat('zh-TW', {
        month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false,
        timeZone: snapshot.preferences.quietHours.timeZone,
      }).format(new Date(snapshot.runtime.lastCheckedAt))}</time></p>}
      <ul className={styles.items}>{items.slice(0, 3).map(item => <li key={item.id}>
        <strong>{item.title}</strong><p>{item.body}</p>
        <AssistantReplyLink href={agentAwarenessSourceHref(item.href, snapshot.schoolId)}>查看來源</AssistantReplyLink>
      </li>)}</ul>
    </div>
  </details>;
}
