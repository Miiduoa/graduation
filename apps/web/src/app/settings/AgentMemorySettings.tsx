'use client';

import Link from 'next/link';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { NuniError } from '@campus/shared/src/nuni';
import {
  AGENT_AWARENESS_SOURCES,
  parseAgentAwarenessPreferences,
  type AgentAwarenessCommand,
  type AgentAwarenessPreferences,
  type AgentAwarenessSnapshot,
  type AgentAwarenessSource,
  type AgentMemory,
  type AgentMemoryInput,
} from '@campus/shared/src/agentAwareness';
import { useNuniSession } from '@/features/nuni/Session';
import { useCampusBrowseContext } from '@/lib/useCampusBrowseContext';
import { useOptionalAgentAwareness } from '@/components/AgentAwarenessContext';
import { useAgentAwareness, type AgentAwarenessState } from '@/lib/useAgentAwareness';
import {
  agentAwarenessErrorMessage,
  agentAwarenessScopeKey,
  announceAgentAwarenessChange,
  updateAgentAwareness,
  type AgentAwarenessScope,
} from '@/lib/agentAwarenessClient';
import { loginHref } from '@/lib/navigation';
import { agentAwarenessSourceHref } from '@/lib/agentAwarenessView';
import { useSettingsAnchor } from './useSettingsAnchor';
import styles from './AgentMemorySettings.module.css';

const SOURCE_LABELS: Record<AgentAwarenessSource, string> = {
  coursework: '課程作業與測驗', calendar: '課表與個人行程', announcements: '校園公告', tronclass: 'TronClass',
};
const MEMORY_LABELS = { preference: '偏好', goal: '目標', note: '筆記' } as const;
const TIME_ZONES = ['Asia/Taipei', 'Asia/Tokyo', 'America/Los_Angeles', 'Europe/London'];
const samePreferences = (left: AgentAwarenessPreferences, right: AgentAwarenessPreferences) => JSON.stringify(left) === JSON.stringify(right);

/** Preserve only this editor's changes when another device has updated unrelated settings. */
export function mergeAgentAwarenessPreferences(base: AgentAwarenessPreferences, draft: AgentAwarenessPreferences, remote: AgentAwarenessPreferences): AgentAwarenessPreferences {
  const pick = <T,>(old: T, local: T, current: T) => old === local ? current : local;
  return {
    enabled: pick(base.enabled, draft.enabled, remote.enabled),
    sources: Object.fromEntries(AGENT_AWARENESS_SOURCES.map(source => [source, pick(base.sources[source], draft.sources[source], remote.sources[source])])) as AgentAwarenessPreferences['sources'],
    frequency: pick(base.frequency, draft.frequency, remote.frequency),
    quietHours: {
      enabled: pick(base.quietHours.enabled, draft.quietHours.enabled, remote.quietHours.enabled),
      start: pick(base.quietHours.start, draft.quietHours.start, remote.quietHours.start),
      end: pick(base.quietHours.end, draft.quietHours.end, remote.quietHours.end),
      timeZone: pick(base.quietHours.timeZone, draft.quietHours.timeZone, remote.quietHours.timeZone),
    },
  };
}

function timeLabel(value: string, timeZone = 'Asia/Taipei'): string {
  return new Intl.DateTimeFormat('zh-TW', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false, timeZone }).format(new Date(value));
}

export function AgentMemorySettings() {
  const auth = useNuniSession();
  const campus = useCampusBrowseContext();
  const scope = !auth.loading && !auth.error && !auth.pendingLogout && auth.session && campus.status === 'ready' && campus.schoolId
    ? { accountId: auth.session.platformAccountId, context: auth.session.context, schoolId: campus.schoolId } : null;
  const key = scope ? agentAwarenessScopeKey(scope) : null;
  const currentScope = useRef(key);
  useLayoutEffect(() => { currentScope.current = key; }, [key]);
  const isCurrent = useCallback(() => key !== null && currentScope.current === key, [key]);
  const shared = useOptionalAgentAwareness(scope);
  const local = useAgentAwareness(shared ? null : scope);
  if (auth.loading || campus.status === 'loading') return <p role="status">正在確認記憶與追蹤設定…</p>;
  if (auth.error || auth.pendingLogout) return <div className={styles.notice} role="alert">
    <p>帳號尚未確認，暫時無法讀取記憶與追蹤設定。</p>
    <button type="button" className="btn" onClick={() => void (auth.pendingLogout ? auth.logout() : auth.refresh())}>重新確認帳號</button>
  </div>;
  if (!auth.session) return <div className={styles.notice}>
    <h3>記憶與持續留意</h3>
    <Link href={loginHref('/settings?section=assistant')} className="btn">登入後管理跨裝置記憶</Link>
  </div>;
  if (!scope) return <p role="status">先選擇校園，再管理這個校園的記憶與提醒。</p>;
  return <AgentMemoryEditor key={key} scope={scope} awareness={shared ?? local} isCurrent={isCurrent} />;
}

type MemoryDraft = { value: AgentMemoryInput; revision: number; existing: boolean; removed: boolean; serverText?: string };
type Removal = { type: 'one'; id: string; text: string; revision: number } | { type: 'all'; revision: number };

function AgentMemoryEditor({ scope, awareness, isCurrent }: {
  scope: AgentAwarenessScope; awareness: AgentAwarenessState; isCurrent(): boolean;
}) {
  const [base, setBase] = useState<AgentAwarenessSnapshot | null>(null);
  const [draft, setDraft] = useState<AgentAwarenessPreferences | null>(null);
  const [memoryDraft, setMemoryDraft] = useState<MemoryDraft | null>(null);
  const [removal, setRemoval] = useState<Removal | null>(null);
  const [busy, setBusy] = useState(false);
  const [needsReload, setNeedsReload] = useState(false);
  const [message, setMessage] = useState('');
  const [failed, setFailed] = useState(false);
  const [authorityLost, setAuthorityLost] = useState(false);
  const mounted = useRef(false);
  const lock = useRef(false);
  const pending = useRef<AbortController | null>(null);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; pending.current?.abort(); };
  }, []);
  const current = () => mounted.current && isCurrent();
  // A normal revalidation keeps the same editor DOM and its open sections.
  // Its last verified baseline is read-only until the new scope read finishes;
  // an authority/read failure hides private contents instead.
  const snapshot = awareness.snapshot ?? (!awareness.error ? base : null);
  const dirty = !!base && !!draft && !samePreferences(base.preferences, draft);
  // A fresh remote snapshot initializes the form, but never replaces a draft.
  if (snapshot && (!base || (!dirty && !memoryDraft && !busy && !needsReload && base.revision !== snapshot.revision))) {
    setBase(snapshot);
    setDraft(snapshot.preferences);
  }
  const remoteChanged = !!base && !!snapshot && base.revision !== snapshot.revision;
  const disabled = busy || awareness.loading || !awareness.snapshot || awareness.stale || needsReload;
  const error = failed ? message : awareness.error;
  const memoryAnchor = useSettingsAnchor<HTMLDetailsElement>(
    'agent-memory-settings', !!draft && !!snapshot && !authorityLost && !awareness.error,
  );

  async function reload() {
    if (lock.current || !current()) return;
    lock.current = true;
    setBusy(true);
    setMessage('');
    setFailed(false);
    try {
      const next = await awareness.refresh();
      if (!current()) return;
      if (!next) {
        setFailed(true);
        setMessage('尚未取得最新版本，原本的變更仍保留。');
        return;
      }
      setDraft(base && draft ? mergeAgentAwarenessPreferences(base.preferences, draft, next.preferences) : next.preferences);
      setBase(next);
      setMemoryDraft(previous => {
        if (!previous) return null;
        const remote = next.memories.find(item => item.id === previous.value.id);
        return { ...previous, revision: next.revision, removed: previous.existing && !remote,
          serverText: remote && remote.text !== previous.value.text ? remote.text : undefined };
      });
      setRemoval(null);
      setNeedsReload(false);
      setAuthorityLost(false);
      setMessage(dirty || memoryDraft ? '已讀取最新版本；請核對保留的變更後再儲存。' : '已讀取帳號中的最新狀態。');
    } finally {
      lock.current = false;
      if (current()) setBusy(false);
    }
  }

  async function mutate(command: AgentAwarenessCommand, revision: number): Promise<boolean> {
    if (lock.current || !current() || disabled) return false;
    lock.current = true;
    setBusy(true);
    setFailed(false);
    setMessage('');
    const controller = new AbortController();
    pending.current = controller;
    try {
      const result = await updateAgentAwareness(scope, { schoolId: scope.schoolId, expectedRevision: revision, command }, controller.signal);
      if (!current() || controller.signal.aborted) return false;
      setDraft(base && draft && command.type !== 'preferences.update'
        ? mergeAgentAwarenessPreferences(base.preferences, draft, result.preferences) : result.preferences);
      setBase(result);
      setNeedsReload(false);
      setAuthorityLost(false);
      setRemoval(null);
      setMessage(command.type === 'preferences.update' ? '記憶與提醒設定已同步至帳號。'
        : command.type === 'memory.upsert' ? '記憶已儲存，其他裝置可讀取。'
        : command.type === 'memory.delete' ? '這筆記憶已從帳號移除。'
        : command.type === 'memory.clear' ? '帳號中的記憶已清除。' : '提醒狀態已更新。');
      announceAgentAwarenessChange(scope);
      return true;
    } catch (failure) {
      if (!current() || controller.signal.aborted) return false;
      setNeedsReload(true);
      setAuthorityLost(failure instanceof NuniError && (failure.status === 401 || failure.status === 403 || failure.code === 'SESSION_CHANGED'));
      setFailed(true);
      setMessage(agentAwarenessErrorMessage(failure));
      return false;
    } finally {
      if (pending.current === controller) pending.current = null;
      lock.current = false;
      if (current()) setBusy(false);
    }
  }

  function editMemory(memory?: AgentMemory) {
    if (disabled || !snapshot) return;
    setMemoryDraft({ value: memory ? { id: memory.id, kind: memory.kind, text: memory.text, expiresAt: memory.expiresAt }
      : { id: crypto.randomUUID(), kind: 'preference', text: '', expiresAt: null },
      revision: snapshot.revision, existing: !!memory, removed: false });
    setRemoval(null);
    setMessage('');
  }
  async function savePreferences() {
    if (!base || !draft) return;
    try { parseAgentAwarenessPreferences(draft); }
    catch {
      setFailed(true);
      setMessage('請核對勿擾時間：使用完整的 24 小時制，開始與結束時間須不同。');
      return;
    }
    await mutate({ type: 'preferences.update', preferences: draft }, base.revision);
  }

  const runtime = !snapshot ? '' : !snapshot.preferences.enabled ? '尚未開啟背景追蹤'
    : snapshot.runtime.status === 'unavailable' ? '背景追蹤暫時無法執行'
    : snapshot.runtime.status === 'paused' ? '背景追蹤已暫停'
    : snapshot.runtime.lastCheckedAt ? '最近檢查 ' + timeLabel(snapshot.runtime.lastCheckedAt, snapshot.preferences.quietHours.timeZone)
    : '等待伺服器首次檢查';
  const notifications = snapshot?.notifications.filter(item => item.state === 'delivered' || item.state === 'read') ?? [];

  return <section className={styles.panel} aria-label="記憶與持續留意設定">
    <div className={styles.heading}>
      <h3>記憶與持續留意</h3>
      <button type="button" className={styles.linkButton} disabled={busy || awareness.loading} onClick={() => void reload()}>重新讀取</button>
    </div>
    {runtime && <p className={styles.status}>{awareness.stale ? '上次狀態：' : ''}{runtime}</p>}
    {awareness.loading && !snapshot && <p role="status">正在讀取帳號中的記憶與追蹤設定…</p>}
    {error && <div className={styles.notice} role="alert"><p>{error}</p>
      <button type="button" className="btn" disabled={busy || awareness.loading} onClick={() => void reload()}>讀取最新版本並保留變更</button>
    </div>}
    {!failed && message && <p role="status">{message}</p>}
    {remoteChanged && dirty && !needsReload && <div className={styles.notice} role="status">
      <p>其他裝置已更新設定，你尚未儲存的變更仍保留。</p>
      <button type="button" className="btn" disabled={busy} onClick={() => void reload()}>合併最新設定</button>
    </div>}
    {draft && snapshot && !authorityLost && !awareness.error && <>
      <div className={styles.row}>
        <label htmlFor="agent-awareness-enabled">在伺服器持續留意</label>
        <input id="agent-awareness-enabled" className={styles.toggle} type="checkbox" role="switch" checked={draft.enabled} disabled={disabled}
          onChange={event => setDraft({ ...draft, enabled: event.target.checked })} />
      </div>
      <details className={styles.section}>
        <summary>資料來源與提醒方式</summary>
        <div className={styles.content}>
          {AGENT_AWARENESS_SOURCES.map(source => {
            const evidence = snapshot?.sources.find(item => item.source === source);
            const status = !evidence ? '尚未核對' : evidence.status === 'ready'
              ? (evidence.coverage === 'partial' ? '部分資料' : '已連線') :
                { unavailable: '暫時無法讀取', not_connected: '尚未連線或授權', disabled: '未啟用' }[evidence.status];
            return <div className={styles.row} key={source}>
              <div className={styles.source}><label htmlFor={'agent-source-' + source}>{SOURCE_LABELS[source]}</label>
                <span title={evidence?.message ?? undefined}>{awareness.stale ? '上次：' : ''}{status}</span></div>
              <input id={'agent-source-' + source} className={styles.toggle} type="checkbox" checked={draft.sources[source]} disabled={disabled}
                onChange={event => setDraft({ ...draft, sources: { ...draft.sources, [source]: event.target.checked } })} />
            </div>;
          })}
          <label className={styles.field}>提醒頻率
            <select value={draft.frequency} disabled={disabled} onChange={event => setDraft({ ...draft, frequency: event.target.value as AgentAwarenessPreferences['frequency'] })}>
              <option value="immediate">即時提醒</option><option value="hourly">每小時整理</option><option value="daily">每日整理</option>
            </select>
          </label>
          <div className={styles.row}><label htmlFor="agent-quiet-enabled">啟用勿擾時間</label>
            <input id="agent-quiet-enabled" className={styles.toggle} type="checkbox" checked={draft.quietHours.enabled} disabled={disabled}
              onChange={event => setDraft({ ...draft, quietHours: { ...draft.quietHours, enabled: event.target.checked } })} />
          </div>
          <div className={styles.fields}>
            <label className={styles.field}>勿擾開始<input type="time" value={draft.quietHours.start} disabled={disabled || !draft.quietHours.enabled}
              onChange={event => setDraft({ ...draft, quietHours: { ...draft.quietHours, start: event.target.value } })} /></label>
            <label className={styles.field}>勿擾結束<input type="time" value={draft.quietHours.end} disabled={disabled || !draft.quietHours.enabled}
              onChange={event => setDraft({ ...draft, quietHours: { ...draft.quietHours, end: event.target.value } })} /></label>
            <label className={styles.field}>提醒時區<select value={draft.quietHours.timeZone} disabled={disabled}
              onChange={event => setDraft({ ...draft, quietHours: { ...draft.quietHours, timeZone: event.target.value } })}>
              {[...new Set([...TIME_ZONES, draft.quietHours.timeZone])].map(zone => <option key={zone} value={zone}>{zone === 'Asia/Taipei' ? '台灣時間' : zone}</option>)}
            </select></label>
          </div>
          {snapshot?.runtime.nextCheckAt && <p className={styles.status}>下次檢查 {timeLabel(snapshot.runtime.nextCheckAt, draft.quietHours.timeZone)}</p>}
          <button type="button" className={styles.linkButton} disabled={disabled || !snapshot?.preferences.enabled}
            onClick={() => void awareness.refresh({ sources: true })}>重新檢查來源</button>
        </div>
      </details>
      {dirty && <div className={styles.actions}>
        <button type="button" className="btn primary" disabled={disabled || remoteChanged} onClick={() => void savePreferences()}>{busy ? '儲存中…' : '儲存記憶與提醒設定'}</button>
      </div>}
      <details id="agent-memory-settings" ref={memoryAnchor} tabIndex={-1} className={styles.section}>
        <summary>記住的事{snapshot ? ` · ${snapshot.memories.length}` : ''}</summary>
        <div className={styles.content}>
          <div className={styles.actions}>
            <button type="button" className={styles.linkButton} disabled={disabled || !!memoryDraft} onClick={() => editMemory()}>新增記憶</button>
            {!!snapshot?.memories.length && <button type="button" className={`${styles.linkButton} ${styles.danger}`} disabled={disabled}
              onClick={() => { setRemoval({ type: 'all', revision: snapshot.revision }); setMemoryDraft(null); }}>清除全部記憶</button>}
          </div>
          {!snapshot?.memories.length && !memoryDraft && <p>尚未儲存任何記憶。</p>}
          <ul className={styles.items}>{snapshot?.memories.map(memory => <li key={memory.id} className={styles.item}>
            <span>{MEMORY_LABELS[memory.kind]}</span><p>{memory.text}</p>
            <div className={styles.actions}>
              <button type="button" className={styles.linkButton} disabled={disabled} aria-label={'修改記憶：' + memory.text} onClick={() => editMemory(memory)}>修改</button>
              <button type="button" className={styles.linkButton} disabled={disabled} aria-label={'刪除記憶：' + memory.text}
                onClick={() => { setRemoval({ type: 'one', id: memory.id, text: memory.text, revision: snapshot.revision }); setMemoryDraft(null); }}>刪除</button>
            </div>
          </li>)}</ul>
          {memoryDraft && <div className={styles.editor}>
            <label className={styles.field}>記憶類型<select value={memoryDraft.value.kind} disabled={disabled}
              onChange={event => setMemoryDraft({ ...memoryDraft, value: { ...memoryDraft.value, kind: event.target.value as AgentMemoryInput['kind'] } })}>
              {Object.entries(MEMORY_LABELS).map(([kind, label]) => <option key={kind} value={kind}>{label}</option>)}
            </select></label>
            <label className={styles.field}>記憶內容<textarea maxLength={2000} value={memoryDraft.value.text} disabled={busy}
              onChange={event => setMemoryDraft({ ...memoryDraft, value: { ...memoryDraft.value, text: event.target.value } })} /></label>
            {memoryDraft.serverText && <div className={styles.notice}><p>帳號最新內容：{memoryDraft.serverText}</p></div>}
            {memoryDraft.removed && <p role="alert">這筆記憶已在其他裝置移除；你的草稿仍保留，可另存為新記憶。</p>}
            <div className={styles.actions}>
              {memoryDraft.removed ? <button type="button" className="btn" disabled={disabled} onClick={() => setMemoryDraft({ ...memoryDraft,
                value: { ...memoryDraft.value, id: crypto.randomUUID() }, existing: false, removed: false, serverText: undefined })}>另存為新記憶</button>
                : <button type="button" className="btn primary" disabled={disabled || !memoryDraft.value.text.trim()} onClick={() => {
                  const captured = memoryDraft;
                  void mutate({ type: 'memory.upsert', memory: { ...captured.value, text: captured.value.text.trim() } }, captured.revision)
                    .then(saved => { if (saved && current()) setMemoryDraft(null); });
                }}>儲存記憶</button>}
              <button type="button" className={styles.linkButton} disabled={busy} onClick={() => setMemoryDraft(null)}>取消修改</button>
            </div>
          </div>}
          {removal && <div className={styles.notice} role="group" aria-label="確認移除記憶">
            <p>{removal.type === 'all' ? '清除這個帳號與校園的全部記憶？' : `刪除「${removal.text}」？`}</p>
            <div className={styles.actions}>
              <button type="button" className="btn" disabled={disabled} onClick={() => void mutate(removal.type === 'all'
                ? { type: 'memory.clear' } : { type: 'memory.delete', id: removal.id }, removal.revision)}>
                {removal.type === 'all' ? '確認清除全部記憶' : '確認刪除這筆記憶'}</button>
              <button type="button" className={styles.linkButton} disabled={busy} onClick={() => setRemoval(null)}>保留記憶</button>
            </div>
          </div>}
        </div>
      </details>
      <details className={styles.section}>
        <summary>助理提醒 · {notifications.filter(item => item.state === 'delivered').length}</summary>
        <div className={styles.content}>
          {!notifications.length && <p>目前沒有已送達的站內提醒。</p>}
          <ul className={styles.items}>{notifications.slice(0, 20).map(item => <li key={item.id} className={styles.item}>
            <p className={styles.itemTitle}>{item.title}</p><p>{item.body}</p>
            <div className={styles.actions}><Link href={agentAwarenessSourceHref(item.href, scope.schoolId)}>查看來源</Link>
              {item.state === 'delivered' && <button type="button" className={styles.linkButton} disabled={disabled} onClick={() => void mutate({ type: 'notification.read', id: item.id }, snapshot!.revision)}>標記已讀</button>}
              <button type="button" className={styles.linkButton} disabled={disabled} onClick={() => void mutate({ type: 'notification.dismiss', id: item.id }, snapshot!.revision)}>移除提醒</button>
            </div>
          </li>)}</ul>
          {notifications.length > 20 && <p>顯示最近 20 則提醒。</p>}
        </div>
      </details>
    </>}
  </section>;
}
