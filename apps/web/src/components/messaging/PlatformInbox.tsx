'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useWebLanguage } from '@/lib/useWebLanguage';
import inbox from './PlatformInbox.module.css';

type Thread = { id: string; name: string; unread: boolean };
type Message = { id: string; text: string; mine: boolean; time: number };

export function PlatformInbox({
  context,
  notifications,
}: {
  context: string;
  notifications: boolean;
}) {
  const t = useWebLanguage();
  const [threads, setThreads] = useState<Thread[]>([]);
  const [thread, setThread] = useState<Thread | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [invitation, setInvitation] = useState('');
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState<'rate-limit' | 'send' | 'invitation' | null>(null);
  const [revision, refresh] = useState(0);
  const sending = useRef(false);
  const messageId = useRef('');
  const api = useCallback(
    async (id?: string, input?: Record<string, unknown>, signal?: AbortSignal) => {
      const res = await fetch('/api/platform-inbox' + (id ? '?thread=' + id : ''), {
        method: input ? 'POST' : 'GET',
        cache: 'no-store',
        credentials: 'same-origin',
        redirect: 'error',
        signal,
        headers: {
          'X-Campus-Session': context,
          ...(input ? { 'Content-Type': 'application/json' } : {}),
        },
        body: input ? JSON.stringify(input) : undefined,
      });
      if (!res.ok) throw new Error(String(res.status));
      return res.json();
    },
    [context],
  );
  useEffect(() => {
    const controller = new AbortController();
    const signal = controller.signal;
    let loading = false;
    async function load() {
      if (loading || document.hidden) return;
      loading = true;
      try {
        const snapshot = await api(thread?.id, undefined, signal);
        if (signal.aborted) return;
        if (thread) {
          const items: Message[] = snapshot.messages;
          setMessages(items);
          const last = items.at(-1);
          // A reply from another device may be newer than an unread incoming message.
          if (last && !document.hidden)
            await api(thread.id, { action: 'read', lastMessage: last.id }, signal);
        } else setThreads(snapshot.threads);
        if (!signal.aborted) {
          setReady(true);
          setError('');
        }
      } catch {
        if (!signal.aborted) {
          setReady(false);
          setError(t('無法載入收件匣，請重試。', 'Could not load your inbox. Please retry.'));
        }
      } finally {
        loading = false;
      }
    }
    void load();
    const timer = window.setInterval(load, 15000);
    document.addEventListener('visibilitychange', load);
    return () => {
      controller.abort();
      clearInterval(timer);
      document.removeEventListener('visibilitychange', load);
    };
  }, [api, thread, revision, t]);
  async function act(action: 'invite' | 'accept' | 'send') {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setActionError(null);
    try {
      if (action === 'send' && !messageId.current) messageId.current = crypto.randomUUID();
      const result = await api(thread?.id, {
        action,
        name,
        code: code.trim(),
        text: draft,
        id: messageId.current,
      });
      if (action === 'invite') setInvitation(result.code);
      if (action === 'send') {
        setDraft('');
        messageId.current = '';
      }
      if (action === 'accept') setCode('');
      refresh((v) => v + 1);
    } catch (failure) {
      setActionError(
        action === 'send'
          ? 'send'
          : failure instanceof Error && failure.message === '429'
            ? 'rate-limit'
            : 'invitation',
      );
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  function select(next: Thread | null) {
    setThread(next);
    setMessages([]);
    setReady(false);
    setError('');
    setActionError(null);
    setDraft('');
    messageId.current = '';
  }
  const visible = notifications ? threads.filter((row) => row.unread) : threads;
  return (
    <section className={inbox.panel}>
      <h2>
        {thread?.name ??
          (notifications
            ? t('新訊息通知', 'New message notifications')
            : t('平台收件匣', 'Platform inbox'))}
      </h2>
      {error && (
        <p role="alert">
          {error}{' '}
          <button className="btn" onClick={() => refresh((v) => v + 1)}>
            {t('重試', 'Retry')}
          </button>
        </p>
      )}
      {actionError && (
        <p role="alert">
          {actionError === 'rate-limit'
            ? t('邀請碼操作過於頻繁，請等候約 1 分鐘後再試。', 'Too many invitation attempts. Wait about a minute and try again.')
            : actionError === 'send'
              ? t('無法確認訊息是否傳送成功，請再次按下傳送。', 'Could not confirm delivery. Press Send to try again.')
              : t('操作未完成，請確認連線和邀請碼後重試。', 'Could not complete the action. Check your connection or invitation code and retry.')}
        </p>
      )}
      {!ready && !error && <p role="status">{t('載入中…', 'Loading…')}</p>}
      {thread ? (
        <>
          <button className="btn" disabled={busy} onClick={() => select(null)}>
            {t('返回清單', 'Back to list')}
          </button>
          {ready &&
            messages.map((m) => (
              <p className={inbox.message} key={m.id}>
                <strong>{m.mine ? t('我', 'Me') : thread.name}</strong> ·{' '}
                {new Date(m.time).toLocaleString()}
                <br />
                {m.text}
              </p>
            ))}
          <label>
            {t('訊息內容', 'Message')}
            <textarea
              value={draft}
              disabled={busy}
              maxLength={1500}
              onChange={(e) => {
                setDraft(e.target.value);
                messageId.current = '';
              }}
            />
          </label>
          <button
            className="btn primary"
            disabled={busy || !draft.trim()}
            onClick={() => void act('send')}
          >
            {t('傳送', 'Send')}
          </button>
        </>
      ) : (
        <>
          {ready && !visible.length && (
            <p>
              {notifications
                ? t('沒有未讀訊息', 'No unread messages')
                : t('使用邀請碼建立第一段對話。', 'Start a conversation with an invitation code.')}
            </p>
          )}
          {ready &&
            visible.map((row) => (
              <button key={row.id} className="btn" onClick={() => select(row)}>
                {row.name} {row.unread && t('未讀', 'Unread')}
              </button>
            ))}
          {!notifications && (
            <details>
              <summary>{t('建立對話', 'Start a conversation')}</summary>
              <label>
                {t('對方看到的名字', 'Your name for this conversation')}{' '}
                <input value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
              </label>
              <p>
                <button
                  className="btn"
                  disabled={busy || !name.trim()}
                  onClick={() => void act('invite')}
                >
                  {t('產生一天有效的單次邀請碼', 'Create a one-day invitation code')}
                </button>
              </p>
              {invitation && (
                <p role="status">
                  {t('把這組邀請碼交給對方', 'Share this code with your contact')}{' '}
                  <code>{invitation}</code>
                </p>
              )}
              <label>
                {t('收到的邀請碼', 'Invitation code from your contact')}{' '}
                <input value={code} onChange={(e) => setCode(e.target.value)} />
              </label>
              <button
                className="btn"
                disabled={busy || !name.trim() || !code.trim()}
                onClick={() => void act('accept')}
              >
                {t('接受邀請', 'Accept invitation')}
              </button>
            </details>
          )}
        </>
      )}
    </section>
  );
}
