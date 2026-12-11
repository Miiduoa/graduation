'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Input';
import {
  ServiceIcon,
  ServiceSection,
  ServiceWorkspace,
} from '@/components/services/ServiceWorkspace';
import { useWebLanguage } from '@/lib/useWebLanguage';
import inbox from './PlatformInbox.module.css';

type Thread = { id: string; name: string; unread: boolean };
type Message = { id: string; text: string; mine: boolean; time: number };
type Invitation = { code: string; expiresAt: number | null };
type Props = { context: string; notifications: boolean };

/** A confirmed platform session owns the entire inbox, including unfinished input. */
export function PlatformInbox(props: Props) {
  return <PlatformInboxSession key={`${props.context}:${props.notifications}`} {...props} />;
}

function PlatformInboxSession({ context, notifications }: Props) {
  const t = useWebLanguage();
  const [threads, setThreads] = useState<Thread[]>([]);
  const [thread, setThread] = useState<Thread | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [draft, setDraft] = useState('');
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState<'rate-limit' | 'send' | 'invitation' | null>(null);
  const [revision, refresh] = useState(0);
  const sending = useRef(false);
  const messageId = useRef('');
  const actionController = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const focusHeading = useRef(false);
  const actionErrorId = 'platform-inbox-action-error';
  useEffect(() => () => actionController.current?.abort(), []);
  useLayoutEffect(() => {
    if (focusHeading.current) {
      focusHeading.current = false;
      heading.current?.focus();
    }
  }, [thread, creating, invitation]);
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
          // The conversation is usable even if updating its read receipt fails.
          setReady(true);
          setError('');
          // Another device may have replied without reading an incoming message.
          if (last && !document.hidden) {
            try {
              await api(thread.id, { action: 'read', lastMessage: last.id }, signal);
            } catch {
              // The next visible refresh retries; do not hide successfully loaded messages.
            }
          }
        } else {
          setThreads(snapshot.threads);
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
    const controller = new AbortController();
    actionController.current = controller;
    sending.current = true;
    setBusy(true);
    setActionError(null);
    try {
      if (action === 'send' && !messageId.current) messageId.current = crypto.randomUUID();
      const result = await api(
        thread?.id,
        {
          action,
          name,
          code: code.trim(),
          text: draft,
          id: messageId.current,
        },
        controller.signal,
      );
      if (controller.signal.aborted) return;
      if (action === 'invite') {
        setInvitation({
          code: result.code,
          expiresAt: typeof result.expiresAt === 'number' ? result.expiresAt : null,
        });
        focusHeading.current = true;
      }
      if (action === 'send') {
        setDraft('');
        messageId.current = '';
      }
      if (action === 'accept') {
        setCode('');
        setCreating(false);
        focusHeading.current = true;
      }
      refresh((v) => v + 1);
    } catch (failure) {
      if (controller.signal.aborted) return;
      setActionError(
        action === 'send'
          ? 'send'
          : failure instanceof Error && failure.message === '429'
            ? 'rate-limit'
            : 'invitation',
      );
    } finally {
      if (!controller.signal.aborted) {
        sending.current = false;
        setBusy(false);
      }
    }
  }
  function select(next: Thread | null) {
    focusHeading.current = true;
    setThread(next);
    setMessages([]);
    setReady(false);
    setError('');
    setActionError(null);
    setDraft('');
    messageId.current = '';
  }
  const visible = notifications ? threads.filter((row) => row.unread) : threads;
  const title =
    thread?.name ??
    (creating
      ? invitation
        ? t('單次邀請碼', 'One-time invitation code')
        : t('建立對話', 'Start a conversation')
      : notifications
        ? t('新訊息通知', 'New message notifications')
        : t('平台收件匣', 'Platform inbox'));
  const date = (value: number) =>
    new Date(value).toLocaleString(t('zh-TW', 'en-GB'), {
      timeZone: 'Asia/Taipei',
      month: 'numeric',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
  return (
    <ServiceWorkspace>
      <div className={inbox.header}>
        {(thread || creating) && (
          <Button
            type="button"
            variant="ghost"
            disabled={busy}
            onClick={() => {
              if (thread) select(null);
              else {
                focusHeading.current = true;
                setCreating(false);
                setActionError(null);
              }
            }}
          >
            {t('返回清單', 'Back to list')}
          </Button>
        )}
        <h2 ref={heading} tabIndex={-1}>
          {title}
        </h2>
      </div>
      {error && (
        <div className={inbox.notice} role="alert">
          <p>{error}</p>
          <Button type="button" onClick={() => refresh((v) => v + 1)}>
            {t('重試', 'Retry')}
          </Button>
        </div>
      )}
      {actionError && (
        <p className={inbox.notice} role="alert" id={actionErrorId}>
          {actionError === 'rate-limit'
            ? t(
                '邀請碼操作過於頻繁，請等候約 1 分鐘後再試。',
                'Too many invitation attempts. Wait about a minute and try again.',
              )
            : actionError === 'send'
              ? t(
                  '無法確認訊息是否傳送成功，請再次按下傳送。',
                  'Could not confirm delivery. Press Send to try again.',
                )
              : t(
                  '操作未完成，請確認連線和邀請碼後重試。',
                  'Could not complete the action. Check your connection or invitation code and retry.',
                )}
        </p>
      )}
      {!ready && !error && <p role="status">{t('載入中…', 'Loading…')}</p>}
      {thread ? (
        <>
          <div className={inbox.messages} aria-label={t('對話內容', 'Conversation')}>
            {ready && !messages.length && <p>{t('還沒有訊息', 'No messages yet')}</p>}
            {ready &&
              messages.map((m) => (
                <article className={inbox.message} data-mine={m.mine || undefined} key={m.id}>
                  <header>
                    <strong>{m.mine ? t('我', 'Me') : thread.name}</strong>
                    <time dateTime={new Date(m.time).toISOString()}>{date(m.time)}</time>
                  </header>
                  <p>{m.text}</p>
                </article>
              ))}
          </div>
          <form
            className={inbox.composer}
            onSubmit={(event) => {
              event.preventDefault();
              if (draft.trim()) void act('send');
            }}
          >
            <Textarea
              label={t('輸入訊息', 'Message')}
              value={draft}
              disabled={busy}
              maxLength={1500}
              aria-describedby={actionError ? actionErrorId : undefined}
              rows={3}
              onChange={(event) => {
                setDraft(event.target.value);
                messageId.current = '';
              }}
            />
            <Button
              type="submit"
              variant="primary"
              fullWidth
              loading={busy}
              disabled={!draft.trim()}
            >
              {t('傳送', 'Send')}
            </Button>
          </form>
        </>
      ) : creating ? (
        invitation ? (
          <ServiceSection title={t('邀請對方', 'Invite your contact')}>
            <code className={inbox.code}>{invitation.code}</code>
            {invitation.expiresAt !== null && (
              <dl className={inbox.expiry}>
                <dt>{t('有效期限', 'Expires')}</dt>
                <dd>{date(invitation.expiresAt)}</dd>
              </dl>
            )}
            <p>
              {t(
                '交給一位對方使用。重新產生後，舊碼會失效。',
                'Share with one contact. Creating another code invalidates the previous one.',
              )}
            </p>
            <Button type="button" fullWidth loading={busy} onClick={() => void act('invite')}>
              {t('重新產生邀請碼', 'Create another invitation code')}
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={busy}
              onClick={() => {
                focusHeading.current = true;
                setInvitation(null);
              }}
            >
              {t('接受其他邀請', 'Accept another invitation')}
            </Button>
          </ServiceSection>
        ) : (
          <div className={inbox.form}>
            <ServiceSection title={t('產生單次邀請', 'Create an invitation')}>
              <Input
                label={t('對方看到的名字', 'Your name for this conversation')}
                value={name}
                maxLength={60}
                disabled={busy}
                autoComplete="nickname"
                aria-describedby={actionError ? actionErrorId : undefined}
                onChange={(event) => setName(event.target.value)}
              />
              <Button
                type="button"
                variant="primary"
                fullWidth
                loading={busy}
                disabled={!name.trim()}
                onClick={() => void act('invite')}
              >
                {t('產生一天有效的單次邀請碼', 'Create a one-day invitation code')}
              </Button>
            </ServiceSection>
            <ServiceSection title={t('接受邀請', 'Accept an invitation')}>
              <Input
                label={t('收到的邀請碼', 'Invitation code from your contact')}
                value={code}
                maxLength={32}
                disabled={busy}
                autoCapitalize="none"
                autoComplete="off"
                spellCheck={false}
                aria-describedby={actionError ? actionErrorId : undefined}
                onChange={(event) => setCode(event.target.value)}
              />
              <Button
                type="button"
                fullWidth
                loading={busy}
                disabled={!name.trim() || !code.trim()}
                onClick={() => void act('accept')}
              >
                {t('接受邀請', 'Accept invitation')}
              </Button>
            </ServiceSection>
          </div>
        )
      ) : (
        <>
          <ServiceSection title={t('收件匣', 'Inbox')}>
            {ready && !visible.length && (
              <p>
                {notifications
                  ? t('沒有未讀訊息', 'No unread messages')
                  : t(
                      '使用邀請碼建立第一段對話。',
                      'Start a conversation with an invitation code.',
                    )}
              </p>
            )}
            {ready &&
              visible.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  className={inbox.thread}
                  onClick={() => select(row)}
                >
                  <ServiceIcon name="people" />
                  <span>{row.name}</span>
                  {row.unread && <span className={inbox.unread}>{t('未讀', 'Unread')}</span>}
                  <ServiceIcon name="arrow" />
                </button>
              ))}
            {!notifications && (
              <Button
                type="button"
                variant="primary"
                fullWidth
                onClick={() => {
                  focusHeading.current = true;
                  setCreating(true);
                }}
              >
                {t('建立對話', 'Start a conversation')}
              </Button>
            )}
          </ServiceSection>
        </>
      )}
    </ServiceWorkspace>
  );
}
