'use client';

import { Fragment, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/Button';
import { Input, Textarea } from '@/components/ui/Input';
import {
  ServiceBackLink,
  ServiceIcon,
  ServiceLink,
  ServiceSection,
  ServiceWorkspace,
} from '@/components/services/ServiceWorkspace';
import { taipeiDayKey } from '@campus/shared/src/taipeiTime';
import { useMinuteClock } from '@/lib/useMinuteClock';
import { useWebLanguage } from '@/lib/useWebLanguage';
import inbox from './PlatformInbox.module.css';
import shared from './messaging.module.css';

type Thread = { id: string; name: string; unread: boolean; lastMessageAt?: number };
type Message = { id: string; text: string; mine: boolean; time: number };
type Invitation = { code: string; expiresAt: number };
type Props = {
  context: string;
  notifications: boolean;
  schoolHref?: string;
  notificationsHref?: string;
};

function InvitationCode({ invitation }: { invitation: Invitation }) {
  const t = useWebLanguage();
  const [expired, setExpired] = useState(() => invitation.expiresAt <= Date.now());
  const [copied, setCopied] = useState<'ok' | 'error' | null>(null);
  useEffect(() => {
    const check = () => setExpired(invitation.expiresAt <= Date.now());
    const timer = window.setTimeout(check, Math.max(0, invitation.expiresAt - Date.now()));
    document.addEventListener('visibilitychange', check);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, [invitation.expiresAt]);

  async function copy() {
    if (Date.now() >= invitation.expiresAt) {
      setExpired(true);
      return;
    }
    try {
      await navigator.clipboard.writeText(invitation.code);
      setCopied('ok');
    } catch {
      setCopied('error');
    }
  }

  if (expired) return <p role="status">{t('邀請碼已到期', 'Invitation expired')}</p>;
  return (
    <>
      <code className={inbox.code}>{invitation.code}</code>
      <Button type="button" fullWidth onClick={copy}>
        {copied === 'ok'
          ? t('已複製邀請碼', 'Invitation copied')
          : t('複製邀請碼', 'Copy invitation code')}
      </Button>
      {copied === 'error' && (
        <p role="alert">
          {t('無法自動複製，請選取上方邀請碼。', 'Select the code above to copy it manually.')}
        </p>
      )}
    </>
  );
}

/** A confirmed platform session owns the entire inbox, including unfinished input. */
export function PlatformInbox(props: Props) {
  return <PlatformInboxSession key={`${props.context}:${props.notifications}`} {...props} />;
}

function PlatformInboxSession({
  context,
  notifications,
  schoolHref = '/dms?inbox=school',
  notificationsHref = '/messages?inbox=platform',
}: Props) {
  const t = useWebLanguage();
  const now = useMinuteClock();
  const [query, setQuery] = useState('');
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [threads, setThreads] = useState<Thread[]>([]);
  const [thread, setThread] = useState<Thread | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [invitation, setInvitation] = useState<Invitation | null>(null);
  const [replacing, setReplacing] = useState(false);
  const [draft, setDraft] = useState('');
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [actionError, setActionError] = useState<'rate-limit' | 'send' | 'invitation' | null>(null);
  const [revision, refresh] = useState(0);
  const log = useRef<HTMLDivElement>(null);
  const followLatest = useRef(true);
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
  }, [thread, creating, invitation, replacing]);
  useLayoutEffect(() => {
    if (log.current && followLatest.current) log.current.scrollTop = log.current.scrollHeight;
  }, [messages]);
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
    setSent(false);
    setActionError(null);
    try {
      if (action === 'send' && !messageId.current) messageId.current = crypto.randomUUID();
      const payload =
        action === 'send'
          ? { action, text: draft, id: messageId.current }
          : action === 'accept'
            ? { action, name: name.trim(), code: code.trim() }
            : { action, name: name.trim() };
      const result = await api(thread?.id, payload, controller.signal);
      if (controller.signal.aborted) return;
      if (action === 'invite') {
        if (
          typeof result?.code !== 'string' ||
          !/^[a-f0-9]{32}$/u.test(result.code) ||
          !Number.isSafeInteger(result.expiresAt) ||
          !Number.isFinite(new Date(result.expiresAt).getTime())
        )
          throw new Error('Invalid invitation receipt');
        setReplacing(false);
        setInvitation({ code: result.code, expiresAt: result.expiresAt });
        focusHeading.current = true;
      } else if (result?.ok !== true) {
        throw new Error('Missing confirmation');
      }
      if (action === 'send') {
        followLatest.current = true;
        setSent(true);
        setDraft('');
        messageId.current = '';
      }
      if (action === 'accept') {
        setInvitation(null);
        setReplacing(false);
        setCode('');
        setCreating(false);
        focusHeading.current = true;
        // Older servers only acknowledge acceptance. Never infer the peer from inbox order.
        const accepted = result.thread;
        if (
          typeof accepted?.id === 'string' &&
          /^[a-f0-9]{64}$/u.test(accepted.id) &&
          typeof accepted.name === 'string' &&
          accepted.name.trim() &&
          typeof accepted.unread === 'boolean'
        ) {
          select(accepted);
          return;
        }
      }
      refresh((v) => v + 1);
    } catch (failure) {
      if (controller.signal.aborted) return;
      if (action === 'invite' && replacing) {
        focusHeading.current = true;
        setReplacing(false);
      }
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
    followLatest.current = true;
    setThread(next);
    setSent(false);
    setMessages([]);
    setReady(false);
    setError('');
    setActionError(null);
    setDraft('');
    messageId.current = '';
  }
  const normalized = query.normalize('NFKC').trim().toLocaleLowerCase();
  const visible = threads.filter(
    (row) =>
      (!(notifications || unreadOnly) || row.unread) &&
      row.name.normalize('NFKC').toLocaleLowerCase().includes(normalized),
  );
  const day = (time: number) => {
    const key = taipeiDayKey(time);
    if (now !== null && key === taipeiDayKey(now)) return t('今天', 'Today');
    if (now !== null && key === taipeiDayKey(now - 86400000)) return t('昨天', 'Yesterday');
    return new Date(time).toLocaleDateString(t('zh-TW', 'en-GB'), { timeZone: 'Asia/Taipei' });
  };
  const time = (value: number) =>
    new Date(value).toLocaleTimeString(t('zh-TW', 'en-GB'), {
      timeZone: 'Asia/Taipei',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  const title =
    thread?.name ??
    (creating
      ? invitation && !replacing
        ? t('單次邀請碼', 'One-time invitation code')
        : t('邀請對方開始對話', 'Invite someone to chat')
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
                setReplacing(false);
                setCreating(false);
                setActionError(null);
              }
            }}
          >
            {t('返回清單', 'Back to list')}
          </Button>
        )}
        {!thread && !creating && !notifications && (
          <ServiceBackLink href={schoolHref}>{t('返回', 'Back')}</ServiceBackLink>
        )}
        <div className={shared.peer}>
          {thread && (
            <span className={shared.avatar} aria-hidden="true">
              {Array.from(thread.name)[0]}
            </span>
          )}
          <h2 ref={heading} tabIndex={-1}>
            {title}
          </h2>
        </div>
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
          <div
            className={inbox.messages}
            aria-label={t('對話內容', 'Conversation')}
            role="log"
            ref={log}
            onScroll={(event) => {
              const element = event.currentTarget;
              followLatest.current =
                element.scrollHeight - element.clientHeight - element.scrollTop < 96;
            }}
          >
            {ready && !messages.length && <p>{t('還沒有訊息', 'No messages yet')}</p>}
            {ready &&
              messages.map((message, index) => (
                <Fragment key={message.id}>
                  {(index === 0 ||
                    taipeiDayKey(messages[index - 1].time) !== taipeiDayKey(message.time)) && (
                    <span className={inbox.day}>{day(message.time)}</span>
                  )}
                  <article className={inbox.message} data-mine={message.mine || undefined}>
                    <span className={shared.srOnly}>
                      {message.mine ? t('我', 'Me') : thread.name}
                    </span>
                    <p>{message.text}</p>
                    <time dateTime={new Date(message.time).toISOString()}>
                      {time(message.time)}
                    </time>
                  </article>
                </Fragment>
              ))}
          </div>
          {sent && <p role="status">{t('平台訊息已傳送', 'Message sent')}</p>}
          <form
            className={inbox.composer}
            onSubmit={(event) => {
              event.preventDefault();
              if (ready && draft.trim()) void act('send');
            }}
          >
            <Textarea
              label={t('輸入訊息', 'Message')}
              value={draft}
              disabled={busy}
              maxLength={1500}
              aria-describedby={actionError ? actionErrorId : undefined}
              rows={1}
              onChange={(event) => {
                setDraft(event.target.value);
                setSent(false);
                setActionError(null);
                messageId.current = '';
              }}
            />
            <Button
              type="submit"
              variant="primary"
              fullWidth
              loading={busy}
              disabled={!ready || !draft.trim()}
            >
              {t('傳送', 'Send')}
            </Button>
          </form>
          {!notifications && (
            <ServiceSection title={t('通知', 'Notifications')}>
              <ServiceLink href={notificationsHref}>
                {t('新訊息通知', 'New message notifications')}
              </ServiceLink>
            </ServiceSection>
          )}
        </>
      ) : creating ? (
        invitation && !replacing ? (
          <ServiceSection title={t('邀請對方', 'Invite your contact')}>
            <InvitationCode key={invitation.code} invitation={invitation} />
            <dl className={inbox.expiry}>
              <dt>{t('有效期限', 'Expires')}</dt>
              <dd>{date(invitation.expiresAt)}</dd>
            </dl>
            <p>
              {t(
                '限一人使用，重新產生後舊碼會失效。',
                'Share with one contact. Creating another code invalidates the previous one.',
              )}
            </p>
            <Button
              type="button"
              fullWidth
              disabled={busy}
              onClick={() => {
                focusHeading.current = true;
                setActionError(null);
                setReplacing(true);
              }}
            >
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
            {ready && threads.length > 0 && (
              <>
                <Input
                  label={t('搜尋對話', 'Search conversations')}
                  type="search"
                  value={query}
                  placeholder={t('搜尋姓名', 'Search by name')}
                  onChange={(event) => setQuery(event.target.value)}
                />
                {!notifications && (
                  <div
                    className={shared.filterRow}
                    role="group"
                    aria-label={t('對話篩選', 'Conversation filters')}
                  >
                    <button
                      type="button"
                      className={shared.filterButton}
                      aria-pressed={!unreadOnly}
                      onClick={() => setUnreadOnly(false)}
                    >
                      {t('全部', 'All')}
                    </button>
                    <button
                      type="button"
                      className={shared.filterButton}
                      aria-pressed={unreadOnly}
                      onClick={() => setUnreadOnly(true)}
                    >
                      {t('未讀', 'Unread')}
                    </button>
                  </div>
                )}
              </>
            )}
            {ready && !visible.length && normalized && (
              <div className={inbox.notice}>
                <p role="status">{t('找不到符合的對話', 'No matching conversations')}</p>
                <Button type="button" variant="ghost" onClick={() => setQuery('')}>
                  {t('清除搜尋', 'Clear search')}
                </Button>
              </div>
            )}
            {ready && !visible.length && !normalized && (
              <p>
                {notifications || unreadOnly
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
                  <span className={shared.avatar} aria-hidden="true">
                    {Array.from(row.name)[0]}
                  </span>
                  <span>{row.name}</span>
                  {row.lastMessageAt && (
                    <time dateTime={new Date(row.lastMessageAt).toISOString()}>
                      {now !== null && taipeiDayKey(row.lastMessageAt) === taipeiDayKey(now)
                        ? time(row.lastMessageAt)
                        : day(row.lastMessageAt)}
                    </time>
                  )}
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
          <ServiceSection title={t('其他收件匣', 'Other inboxes')}>
            <ServiceLink href={schoolHref}>
              {notifications
                ? t('校內通知', 'School notifications')
                : t('校內私訊', 'School messages')}
            </ServiceLink>
          </ServiceSection>
        </>
      )}
    </ServiceWorkspace>
  );
}
