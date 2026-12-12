'use client';

import {
  matchesNotificationSegment,
  NOTIFICATION_SEGMENTS,
  notificationTypeLabel,
  notificationCampusLabel,
  type NotificationSegment,
} from '@campus/shared/src/notificationListFilter';
import {
  groupNotificationsByDay,
  notificationCreatedMs,
  notificationSource,
  notificationStatusPill,
  notificationTimeLabel,
} from '@campus/shared/src/notificationPresentation';
import { EntryRow, SegmentedTabs, StatusPill } from '@/components/ui';


import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { campusServiceHref, useCampusNavigationSearch } from '@/lib/campusNavigation';
import { schoolLoginHref } from '@/lib/navigation';
import { notificationInboxView } from '@/lib/notificationInboxNavigation';
import { subscribeServiceListQuery } from '@/lib/serviceListNavigation';
import { findSchoolById } from '@campus/shared/src/schools';
import { useAuth } from '@/components/AuthGuard';
import { SiteShell } from '@/components/SiteShell';
import { getAuth } from '@/lib/firebase';
import {
  DEFAULT_NOTIFICATION_FILTERS,
  NOTIFICATION_CATEGORIES,
  filterNotifications,
  readNotificationListFilters,
  type NotificationListFilters,
} from '@/lib/notificationListState';
import {
  watchMessagingSession,
  watchPrivateConversations,
  watchConversationContents,
  watchNewPrivateConversation,
  watchAccountNotifications,
  sendPrivateMessage,
  sendPreparedPrivateMessage,
  newPrivateMessageId,
  markConversationRead,
  togglePrivateMessageReaction,
  markAccountNotificationRead,
  notificationDestination,
  notificationDestinationMissing,
  type MessagingSession,
  type MessagingFailure,
  type AccountNotification,
  type PreparedPrivateConversation,
} from '@/lib/privateMessages';
import { isConversationUnread } from '@/lib/conversationAccess';
import { DmPhotoComposer, DmPhotoMessage } from './DmPhotos';
import styles from './messaging.module.css';

type FeedState<T> = {
  scope: string;
  attempt: number;
  status: 'loading' | 'ready' | MessagingFailure;
  data?: T;
};
function useFeed<T>(
  scope: string,
  subscribe: (receive: (value: T) => void, fail: (reason: MessagingFailure) => void) => () => void,
  retainHistory = false,
) {
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<FeedState<T>>({ scope, attempt, status: 'loading' });
  useEffect(() => {
    let active = true;
    let stop: (() => void) | undefined;
    try {
      stop = subscribe(
        (data) => {
          if (active) setState({ scope, attempt, status: 'ready', data });
        },
        (status) => {
          if (active) setState((previous) => ({
            scope, attempt, status,
            data: retainHistory && status !== 'permission' && previous.scope === scope
              ? previous.data : undefined,
          }));
        },
      );
    } catch {
      queueMicrotask(() => {
        if (active) setState((previous) => ({
          scope, attempt, status: 'unavailable',
          data: retainHistory && previous.scope === scope ? previous.data : undefined,
        }));
      });
    }
    return () => {
      active = false;
      stop?.();
    };
  }, [scope, attempt, subscribe, retainHistory]);
  return {
    state:
      state.scope === scope && state.attempt === attempt
        ? state
        : {
            scope, attempt, status: 'loading' as const,
            data: retainHistory && state.scope === scope ? state.data : undefined,
          },
    retry: () => setAttempt((value) => value + 1),
  };
}
function StateNotice({
  status,
  retry,
  failure,
}: {
  status: string;
  retry: () => void;
  /** Feed-specific copy for a failed read (not permission or stale). */
  failure?: { title: string; message: string; retryLabel: string };
}) {
  if (status === 'ready') return null;
  if (failure && (status === 'unavailable' || status === 'error')) {
    return (
      <section className={styles.notice} role="alert">
        <h2>{failure.title}</h2>
        <p>{failure.message}</p>
        <button className={styles.button} type="button" onClick={retry}>
          {failure.retryLabel}
        </button>
      </section>
    );
  }
  return (
    <section
      className={styles.notice}
      role={status === 'loading' || status === 'stale' ? 'status' : 'alert'}
    >
      <h2>
        {status === 'loading'
          ? '正在讀取'
          : status === 'permission'
            ? '目前無法開啟這些資料'
            : status === 'stale'
              ? '正在確認最新資料'
              : '暫時無法連線'}
      </h2>
      <p>
        {status === 'permission'
          ? '請確認登入帳號、所屬學校與對話權限。'
          : status === 'stale'
            ? '尚未取得伺服器確認，請檢查網路後重試。'
            : status === 'loading'
              ? '正在向校園服務取得資料。'
              : '資料沒有成功載入，請稍後重試。'}
      </p>
      {status !== 'loading' && (
        <button className={styles.button} type="button" onClick={retry}>
          重新連線
        </button>
      )}
    </section>
  );
}
export function MessagingShell({
  title,
  subtitle,
  section = 'conversations',
  returnUrl,
  children,
}: {
  title: string;
  subtitle?: string;
  section?: 'conversations' | 'notifications';
  returnUrl?: string;
  children: (session: MessagingSession) => ReactNode;
}) {
  const { user, loading } = useAuth();
  const campusSearch = useCampusNavigationSearch(useSearchParams());
  const uid = !loading ? (user?.uid ?? '') : '';
  const subscribe = useCallback(
    (receive: (session: MessagingSession) => void, fail: (reason: MessagingFailure) => void) => {
      if (!uid) return () => {};
      return watchMessagingSession(uid, receive, fail);
    },
    [uid],
  );
  const { state, retry } = useFeed(uid, subscribe);
  const session = uid && state.status === 'ready' ? state.data : undefined;
  return (
    <SiteShell
      title={title}
      subtitle={subtitle}
      schoolName={session ? findSchoolById(session.schoolId)?.name : undefined}
    >
      <div className={styles.stack}>
        <nav className={styles.tabs} aria-label="訊息導覽">
          <Link href={campusServiceHref('/dms', campusSearch)} aria-current={section === 'conversations' ? 'page' : undefined}>
            訊息
          </Link>
          <Link href={campusServiceHref('/messages', campusSearch)} aria-current={section === 'notifications' ? 'page' : undefined}>
            通知
          </Link>
        </nav>
        {loading ? (
          <StateNotice status="loading" retry={retry} />
        ) : !uid ? (
          <section className={styles.notice}>
            <h2>{section === 'notifications' ? '登入後查看通知' : '登入學校以使用校園訊息'}</h2>
            <Link
              className={styles.primary}
              href={schoolLoginHref(campusServiceHref(
                returnUrl ?? (section === 'notifications' ? '/messages' : '/dms'), campusSearch,
              ))}
            >
              連結學校帳號
            </Link>
          </section>
        ) : session ? (
          <div key={`${session.uid}:${session.schoolId}`}>{children(session)}</div>
        ) : (
          <StateNotice status={state.status} retry={retry} />
        )}
      </div>
    </SiteShell>
  );
}
function time(value: string | null) {
  return value
    ? new Intl.DateTimeFormat('zh-TW', {
        month: 'numeric',
        day: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }).format(new Date(value))
    : '時間未提供';
}
function useCurrent(session: MessagingSession) {
  const active = useRef(true);
  const scope = `${session.uid}:${session.schoolId}`;
  const currentScope = useRef(scope);
  useLayoutEffect(() => {
    currentScope.current = scope;
    active.current = true;
    return () => {
      active.current = false;
    };
  }, [scope]);
  return () =>
    active.current && currentScope.current === scope && getAuth()?.currentUser?.uid === session.uid;
}
export function PrivateConversationList({ session }: { session: MessagingSession }) {
  const subscribe = useCallback(
    (
      receive: Parameters<typeof watchPrivateConversations>[1],
      fail: Parameters<typeof watchPrivateConversations>[2],
    ) => watchPrivateConversations(session, receive, fail),
    [session],
  );
  const { state, retry } = useFeed(`${session.uid}:${session.schoolId}`, subscribe);
  const [search, setSearch] = useState('');
  const [onlyUnread, setOnlyUnread] = useState(false);
  const conversations = state.status === 'ready' ? (state.data ?? []) : [];
  const isUnread = (row: (typeof conversations)[number]) =>
    isConversationUnread({
      uid: session.uid,
      lastMessageAt: row.lastMessageAt,
      lastReadAt: row.lastReadAt,
      lastMessageSenderId: row.lastSenderId,
    });
  const unreadCount = conversations.filter(isUnread).length;
  const query = search.trim().toLocaleLowerCase();
  const rows = conversations.filter(
    (row) =>
      (!onlyUnread || isUnread(row)) &&
      (!query || `${row.peerName ?? ''} ${row.preview}`.toLocaleLowerCase().includes(query)),
  );

  return (
    <div className={styles.stack}>
      <div className={styles.inboxHeading}>
        <div className={styles.inboxActions}>
          <Link className={styles.primary} href="/dms/new">
            建立對話
          </Link>
          <Link className={styles.button} href="/groups">
            群組
          </Link>
        </div>
      </div>
      <div className={styles.inboxToolbar}>
        <label className={styles.field}>
          搜尋對話
          <input
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="搜尋姓名或訊息"
          />
        </label>
        <div className={styles.filterRow} role="group" aria-label="對話篩選">
          <button
            type="button"
            className={styles.filterButton}
            aria-pressed={!onlyUnread}
            onClick={() => setOnlyUnread(false)}
          >
            全部
          </button>
          <button
            type="button"
            className={styles.filterButton}
            aria-pressed={onlyUnread}
            onClick={() => setOnlyUnread(true)}
          >
            未讀
          </button>
        </div>
        <button className={styles.button} type="button" onClick={retry}>
          更新對話
        </button>
      </div>
      <StateNotice status={state.status} retry={retry} />
      {state.status === 'ready' &&
        (rows.length ? (
          <div className={styles.list} aria-label="對話列表">
            {query ? (
              <p className={styles.resultCount} role="status">
                {`符合 ${rows.length} 則對話`}
              </p>
            ) : null}
            {rows.map((row) => {
              const unread = isUnread(row);
              return (
                <Link
                  className={styles.conversation}
                  data-unread={unread}
                  key={row.id}
                  href={`/dms/${encodeURIComponent(row.id)}`}
                >
                  <div className={styles.avatar} aria-hidden="true">
                    {row.peerName?.slice(0, 1) || '訊'}
                  </div>
                  <div className={styles.conversationBody}>
                    <div className={styles.row}>
                      <strong>{row.peerName || '對話'}</strong>
                      {unread && <StatusPill label="未讀" tone="brand" icon={false} />}
                    </div>
                    <p>{row.preview || '尚無訊息內容'}</p>
                  </div>
                  <time className={styles.muted} dateTime={row.lastMessageAt ?? undefined}>
                    {time(row.lastMessageAt)}
                  </time>
                </Link>
              );
            })}
          </div>
        ) : (
          <section className={styles.notice}>
            <h2>
              {search.trim()
                ? '找不到符合的對話'
                : onlyUnread
                  ? '目前沒有未讀訊息'
                  : '尚未開始對話'}
            </h2>
            <div className={styles.actions}>
              {search.trim() && (
                <button className={styles.button} type="button" onClick={() => setSearch('')}>
                  清除搜尋
                </button>
              )}
              {onlyUnread && (
                <button className={styles.button} type="button" onClick={() => setOnlyUnread(false)}>
                  查看全部對話
                </button>
              )}
              {!search.trim() && !onlyUnread && (
                <Link className={styles.primary} href="/dms/new">
                  建立對話
                </Link>
              )}
            </div>
          </section>
        ))}
    </div>
  );
}
export function PrivateConversationView({
  session,
  conversationId,
  prepared,
}: {
  session: MessagingSession;
  conversationId: string;
  prepared?: PreparedPrivateConversation;
}) {
  const viewScope = JSON.stringify([session.uid, session.schoolId, conversationId, prepared?.peerUid]);
  const attempt = useRef<{ scope: string; id: string; body: string; confirmed: boolean } | null>(null);
  const [acknowledgedScope, setAcknowledgedScope] = useState<string | null>(null);
  const established = !prepared || prepared.exists || acknowledgedScope === viewScope;
  const subscribe = useCallback(
    (
      receive: Parameters<typeof watchConversationContents>[2],
      fail: Parameters<typeof watchConversationContents>[3],
    ) => {
      const received: typeof receive = (contents) => {
        const pending = attempt.current;
        if (pending?.scope === viewScope && contents.messages.some((message) =>
          message.id === pending.id && message.senderId === session.uid &&
          message.type === 'text' && message.content === pending.body,
        )) pending.confirmed = true;
        receive(contents);
      };
      return established
        ? watchConversationContents(session, conversationId, received, fail)
        : watchNewPrivateConversation(session, prepared!, received, fail);
    },
    [session, conversationId, prepared, established, viewScope],
  );
  const { state, retry } = useFeed(
    viewScope,
    subscribe,
    true,
  );
  const isCurrent = useCurrent(session);
  const [draftState, setDraftState] = useState<{ scope: string; text: string }>({ scope: '', text: '' });
  const [messageSearch, setMessageSearch] = useState('');
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [reading, setReading] = useState(false);
  const [reacting, setReacting] = useState<string | null>(null);
  const [copiedMessageId, setCopiedMessageId] = useState<string | null>(null);
  const [showJumpToLatest, setShowJumpToLatest] = useState(false);
  const messageListRef = useRef<HTMLOListElement>(null);
  const textInput = useRef<HTMLTextAreaElement>(null);
  const followsLatestRef = useRef(true);
  const lastVisibleRef = useRef<{ scope: string; messageId: string } | null>(null);
  const sendLock = useRef(false);
  const readLock = useRef(false);
  const reactionLock = useRef(false);
  const sendRequest = useRef<AbortController | null>(null);
  const currentConversation = useRef(viewScope);
  useLayoutEffect(() => {
    currentConversation.current = viewScope;
    return () => sendRequest.current?.abort();
  }, [viewScope]);
  const active = () => isCurrent() && currentConversation.current === viewScope;
  const photoScope = { viewerUid: session.uid, schoolId: session.schoolId, conversationId };
  useEffect(() => {
    if (prepared && state.status === 'ready') textInput.current?.focus();
  }, [prepared, state.status]);
  const lastMessageId =
    state.status === 'ready' ? state.data?.messages.at(-1)?.id ?? '' : '';
  useLayoutEffect(() => {
    const list = messageListRef.current;
    if (!list || state.status !== 'ready' || !state.data) return;
    const scope = `${session.uid}:${session.schoolId}:${conversationId}`;
    const previous = lastVisibleRef.current;
    const firstLoad = previous?.scope !== scope;
    const newMessage = !firstLoad && previous?.messageId !== lastMessageId;
    lastVisibleRef.current = { scope, messageId: lastMessageId };
    // New conversations start at the latest message. Incoming messages only
    // move the viewport if the reader was already following the bottom.
    if (firstLoad || (newMessage && followsLatestRef.current && !messageSearch.trim())) {
      list.scrollTop = list.scrollHeight;
      followsLatestRef.current = true;
      setShowJumpToLatest(false);
    } else if (newMessage && !messageSearch.trim()) {
      setShowJumpToLatest(true);
    }
  }, [
    session.uid,
    session.schoolId,
    conversationId,
    state.status,
    state.data,
    lastMessageId,
    messageSearch,
  ]);
  const jumpToLatest = () => {
    const list = messageListRef.current;
    if (!list) return;
    list.scrollTop = list.scrollHeight;
    followsLatestRef.current = true;
    setShowJumpToLatest(false);
  };
  const confirmedDelivery = () => {
    if (!active()) return;
    if (prepared) setAcknowledgedScope(viewScope);
    jumpToLatest();
  };
  const draftKey = `campus-one:dm-draft:${session.uid}:${session.schoolId}:${conversationId}`;
  // Keep draft state bound to its conversation: effects for a newly selected
  // conversation must never persist text from the previous account or thread.
  const draft = draftState.scope === draftKey ? draftState.text : '';
  const setDraft = (value: string) => setDraftState({ scope: draftKey, text: value });
  useEffect(() => {
    let saved = '';
    try {
      saved = sessionStorage.getItem(draftKey)?.slice(0, 4000) ?? '';
    } catch {
      // Session storage is unavailable in some private browsing contexts.
    }
    setDraftState({ scope: draftKey, text: saved });
  }, [draftKey]);
  useEffect(() => {
    if (draftState.scope !== draftKey) return;
    try {
      if (draftState.text) sessionStorage.setItem(draftKey, draftState.text);
      else sessionStorage.removeItem(draftKey);
    } catch {
      // Private browsing can block storage; the live draft remains editable.
    }
  }, [draftKey, draftState.scope, draftState.text]);
  useLayoutEffect(() => {
    const submission = attempt.current;
    if (
      sending || state.status !== 'ready' || submission?.scope !== viewScope ||
      !submission.confirmed || getAuth()?.currentUser?.uid !== session.uid
    ) return;
    setDraftState((current) => current.scope === draftKey && current.text.trim() === submission.body
      ? { scope: draftKey, text: '' } : current);
    setFeedback('');
    attempt.current = null;
    if (prepared) setAcknowledgedScope(viewScope);
  }, [draftKey, prepared, sending, session.uid, state, viewScope]);
  const send = async () => {
    const body = draft.trim();
    if (!body || body.length > 4000 || sendLock.current || state.status !== 'ready' || !active())
      return;
    sendLock.current = true;
    const controller = new AbortController();
    sendRequest.current = controller;
    setSending(true);
    setFeedback('');
    try {
      if (!attempt.current || attempt.current.scope !== viewScope || attempt.current.body !== body)
        attempt.current = { scope: viewScope, id: newPrivateMessageId(conversationId), body, confirmed: false };
      const submission = attempt.current;
      // Existing member conversations remain writable after a peer transfers schools.
      await (prepared && !established
        ? sendPreparedPrivateMessage(session, prepared, submission.id, body, controller.signal)
        : sendPrivateMessage(session, conversationId, submission.id, body)
      ).catch((error) => {
        if (!submission.confirmed) throw error;
      });
      if (!active() || controller.signal.aborted) return;
      setDraft('');
      attempt.current = null;
      confirmedDelivery();
    } catch {
      if (active()) setFeedback('尚未確認送出，內容已保留。請重新連線後再試。');
    } finally {
      if (sendRequest.current === controller) sendRequest.current = null;
      sendLock.current = false;
      if (active()) setSending(false);
    }
  };
  const read = async () => {
    if (state.status !== 'ready' || !state.data || readLock.current || !active()) return;
    readLock.current = true;
    setReading(true);
    setFeedback('');
    try {
      await markConversationRead(
        session,
        conversationId,
        state.data.messages.map((row) => row.id),
      );
    } catch {
      if (active()) setFeedback('未能更新已讀狀態，請稍後再試。');
    } finally {
      readLock.current = false;
      if (active()) setReading(false);
    }
  };
  const react = async (messageId: string, emoji: '👍' | '❤️') => {
    if (reactionLock.current || state.status !== 'ready' || !active()) return;
    reactionLock.current = true;
    setReacting(`${messageId}:${emoji}`);
    setFeedback('');
    try {
      await togglePrivateMessageReaction(session, conversationId, messageId, emoji);
    } catch {
      if (active()) setFeedback('無法更新表情回應，請確認網路後重試。');
    } finally {
      reactionLock.current = false;
      if (active()) setReacting(null);
    }
  };
  const copyMessage = async (messageId: string, content: string) => {
    if (!active()) return;
    setFeedback('');
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(content);
      if (active()) setCopiedMessageId(messageId);
    } catch {
      if (active()) setFeedback('無法自動複製訊息，請選取文字後手動複製。');
    }
  };
  const visibleMessages = (state.data?.messages ?? []).filter(
    (row) =>
      (state.status === 'ready' || row.type === 'text' || row.type === 'reply') &&
      (!messageSearch.trim() ||
        (!row.recalled &&
          row.content.toLocaleLowerCase().includes(messageSearch.trim().toLocaleLowerCase()))),
  );
  return (
    <div className={styles.stack}>
      <div className={styles.toolbar}>
        <Link href="/dms" aria-label="返回訊息">‹ 訊息</Link>
        {prepared && <Link href="/dms/new">更換收件人</Link>}
        <button className={styles.button} type="button" onClick={retry} disabled={sending}>
          重新連線
        </button>
      </div>
      <StateNotice status={state.status} retry={retry} />
      {state.data && (
        <>
          <div className={styles.chatHeader}>
            <div className={styles.contactRow}>
              <span className={styles.avatar} aria-hidden="true">
                {Array.from((state.data.conversation.peerName || '同學').trim())[0]}
              </span>
              <h2>{state.data.conversation.peerName || '同學'}</h2>
            </div>
            {state.data.exists !== false && (isConversationUnread({
              uid: session.uid,
              lastMessageAt: state.data.conversation.lastMessageAt,
              lastReadAt: state.data.conversation.lastReadAt,
              lastMessageSenderId: state.data.conversation.lastSenderId,
            }) ? (
              <button className={styles.button} type="button" onClick={read} disabled={reading || state.status !== 'ready'}>
                {reading ? '更新中…' : '標記已讀'}
              </button>
            ) : null)}
          </div>
          {state.data.exists !== false && <div className={styles.toolbar}>
            <label className={styles.field}>
              搜尋此對話
              <input
                type="search"
                value={messageSearch}
                onChange={(event) => setMessageSearch(event.target.value)}
                placeholder="搜尋訊息"
              />
            </label>
            {messageSearch && (
              <button className={styles.button} type="button" onClick={() => setMessageSearch('')}>
                清除搜尋
              </button>
            )}
          </div>}
          {showJumpToLatest && !messageSearch.trim() && (
            <div className={styles.jumpRow}>
              <button className={styles.jumpButton} type="button" onClick={jumpToLatest}>
                跳到最新訊息
              </button>
            </div>
          )}
          <ol
            ref={messageListRef}
            className={styles.messages}
            role="log"
            aria-label="對話內容"
            aria-live="polite"
            aria-relevant="additions"
            onScroll={(event) => {
              const list = event.currentTarget;
              const following = list.scrollHeight - list.scrollTop - list.clientHeight < 96;
              followsLatestRef.current = following;
              setShowJumpToLatest(!following);
            }}
          >
            {visibleMessages.length ? (
              visibleMessages.map((row) => (
                <li
                  key={row.id}
                  className={row.senderId === session.uid ? styles.mine : styles.theirs}
                >
                  {!row.recalled && row.isStoryReply && (
                    <small className={styles.messageMeta}>回覆了限時動態</small>
                  )}
                  {!row.recalled && row.type === 'image' && row.attachmentPath ? (
                    <DmPhotoMessage
                      key={JSON.stringify([session.uid, session.schoolId, conversationId, row.id, row.attachmentPath])}
                      scope={{ ...photoScope, messageId: row.id }}
                      path={row.attachmentPath}
                    />
                  ) : (
                    <p>
                      {row.recalled
                        ? '訊息已收回'
                        : row.type === 'text' || row.type === 'reply'
                          ? row.content
                          : '此類型訊息請在 App 中查看。'}
                    </p>
                  )}
                  <div className={styles.messageMeta}>
                    <time dateTime={row.createdAt ?? undefined}>{time(row.createdAt)}</time>
                    {!row.recalled && (row.type === 'text' || row.type === 'reply') && (
                      <button
                        className={styles.copyMessage}
                        type="button"
                        onClick={() => void copyMessage(row.id, row.content)}
                      >
                        {copiedMessageId === row.id ? '已複製' : '複製'}
                      </button>
                    )}
                  </div>
                  {!row.recalled && (row.type === 'text' || row.type === 'reply') && (
                    <div className={styles.messageReactions} aria-label="訊息表情回應">
                      {(['👍', '❤️'] as const).map((emoji) => {
                        const members = row.reactions?.[emoji] ?? [];
                        const mine = members.includes(session.uid);
                        return (
                          <button
                            key={emoji}
                            type="button"
                            aria-label={`${emoji === '👍' ? '讚' : '愛心'}，目前 ${members.length} 人回應`}
                            aria-pressed={mine}
                            className={styles.reactionButton}
                            disabled={reacting !== null || state.status !== 'ready'}
                            onClick={() => void react(row.id, emoji)}
                          >
                            {emoji === '👍' ? '讚' : '愛心'}{members.length ? ` ${members.length}` : ''}
                          </button>
                        );
                      })}
                    </div>
                  )}
                </li>
              ))
            ) : (
              <li className={styles.empty}>
                {messageSearch.trim()
                  ? '找不到符合的訊息'
                  : '開始這段私人對話'}
              </li>
            )}
          </ol>
        </>
      )}
      {feedback && (
        <p className={styles.feedback} role="alert">
          {feedback}
        </p>
      )}
      <form
        className={styles.composer}
        onSubmit={(event) => {
          event.preventDefault();
          void send();
        }}
      >
        <label className={styles.field}>
          訊息內容
          <textarea
            ref={textInput}
            value={draft}
            maxLength={4000}
            rows={3}
            disabled={sending || state.status !== 'ready'}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (!event.nativeEvent.isComposing && (event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                event.preventDefault();
                void send();
              }
            }}
            placeholder="輸入訊息"
            aria-keyshortcuts="Control+Enter Meta+Enter"
          />
        </label>
        {state.status !== 'permission' && (
          <DmPhotoComposer
            key={draftKey}
            scope={prepared ? { ...photoScope, peerUid: prepared.peerUid } : photoScope}
            ready={state.status === 'ready'}
            confirmedPhotos={state.status === 'ready' ? state.data?.messages.filter((message) =>
              message.senderId === session.uid && message.type === 'image',
            ) : undefined}
            onSent={confirmedDelivery}
          />
        )}
        <div className={styles.row}>
          <small className={styles.muted} aria-live="polite">
            {draft.length >= 3600 ? `${draft.length} / 4000` : ''}
          </small>
          <button
            className={styles.primary}
            type="submit"
            disabled={sending || state.status !== 'ready' || !draft.trim()}
          >
            {sending ? '傳送中…' : '傳送訊息'}
          </button>
        </div>
      </form>
    </div>
  );
}
export function PrivateNotifications({ session }: { session: MessagingSession }) {
  const subscribe = useCallback(
    (
      receive: Parameters<typeof watchAccountNotifications>[1],
      fail: Parameters<typeof watchAccountNotifications>[2],
    ) => watchAccountNotifications(session, receive, fail),
    [session],
  );
  const { state, retry } = useFeed(`${session.uid}:${session.schoolId}`, subscribe);
  const isCurrent = useCurrent(session);
  const filterKey = `campus-one:notification-filters:${encodeURIComponent(session.uid)}:${encodeURIComponent(session.schoolId)}`;
  const searchParams = useSearchParams();
  const campusSearch = useCampusNavigationSearch(searchParams);
  const routeView = notificationInboxView(searchParams?.get('view'));
  const view = useSyncExternalStore(
    subscribeServiceListQuery,
    () => notificationInboxView(new URLSearchParams(window.location.search).get('view')),
    () => routeView,
  );
  const filterScope = view ? `${filterKey}:${view}` : filterKey;
  const [filterState, setFilterState] = useState({
    scope: '',
    filters: DEFAULT_NOTIFICATION_FILTERS,
  });
  const savedFilters = useSyncExternalStore(
    useCallback((onChange: () => void) => {
      window.addEventListener('storage', onChange);
      return () => window.removeEventListener('storage', onChange);
    }, []),
    useCallback(() => {
      try {
        return sessionStorage.getItem(filterKey) ?? '';
      } catch {
        return '';
      }
    }, [filterKey]),
    () => '',
  );
  let filters = DEFAULT_NOTIFICATION_FILTERS;
  if (filterState.scope === filterScope) {
    filters = filterState.filters;
  } else if (view) {
    filters = { ...DEFAULT_NOTIFICATION_FILTERS, onlyUnread: view === 'unread' };
  } else {
    try {
      filters = readNotificationListFilters(JSON.parse(savedFilters || 'null'));
    } catch {
      // Ignore malformed saved filters.
    }
  }
  const setFilters = (value: NotificationListFilters) => {
    // A home shortcut opens a fresh list. After the first edit, return to the
    // normal tab-scoped filters so refresh and Back preserve the user's choice.
    let scope = filterScope;
    if (view) {
      const url = new URL(window.location.href);
      if (url.pathname === '/messages' && url.searchParams.get('view') === view) {
        url.searchParams.delete('view');
        try {
          // Let the Next.js router synchronize its search params with the new URL.
          window.history.replaceState(null, '', url.pathname + url.search + url.hash);
          scope = filterKey;
        } catch {
          // History can be unavailable. Keep the edit in memory for this view.
        }
      }
    }
    setFilterState({ scope, filters: value });
    try {
      sessionStorage.setItem(filterKey, JSON.stringify(value));
    } catch {
      // Keep the current controls usable without browser storage.
    }
  };
  const searchRef = useRef<HTMLInputElement>(null);
  // `pending` is one notification key, or 'all' while 全部標為已讀 runs.
  const [pending, setPending] = useState<string | null>(null);
  // Keys whose read write was rejected; they stay unread until the server confirms.
  const [readFailures, setReadFailures] = useState<{ scope: string; keys: string[] }>({
    scope: '',
    keys: [],
  });
  // Keys a 全部標為已讀 run could not confirm; the alert lasts only while one of them is still unread.
  const [batchFailed, setBatchFailed] = useState<{ scope: string; keys: string[] }>({
    scope: '',
    keys: [],
  });
  const failureScope = `${session.uid}:${session.schoolId}`;
  const failedKeys = readFailures.scope === failureScope ? readFailures.keys : [];
  const lock = useRef(false);
  const notificationKey = (notification: AccountNotification) =>
    `${notification.source}:${notification.id}`;
  const recordFailure = (key: string, failed: boolean) =>
    setReadFailures((previous) => {
      const keys = (previous.scope === failureScope ? previous.keys : []).filter(
        (item) => item !== key,
      );
      return { scope: failureScope, keys: failed ? [...keys, key] : keys };
    });
  const mark = async (notification: AccountNotification) => {
    if (!isCurrent() || lock.current || state.status !== 'ready') return;
    lock.current = true;
    const key = notificationKey(notification);
    setPending(key);
    try {
      await markAccountNotificationRead(session, notification);
      if (isCurrent()) recordFailure(key, false);
    } catch {
      if (isCurrent()) recordFailure(key, true);
    } finally {
      lock.current = false;
      if (isCurrent()) setPending(null);
    }
  };
  const markAll = async () => {
    if (!isCurrent() || lock.current || state.status !== 'ready') return;
    const unread = (state.data?.notifications ?? []).filter((row) => !row.read);
    if (!unread.length) return;
    lock.current = true;
    setPending('all');
    setBatchFailed({ scope: failureScope, keys: [] });
    const failed: string[] = [];
    try {
      // One confirmed transaction per notification; a rejected one stays unread.
      for (const notification of unread) {
        if (!isCurrent()) return;
        try {
          await markAccountNotificationRead(session, notification);
          if (isCurrent()) recordFailure(notificationKey(notification), false);
        } catch {
          failed.push(notificationKey(notification));
        }
      }
      if (isCurrent() && failed.length) setBatchFailed({ scope: failureScope, keys: failed });
    } finally {
      lock.current = false;
      if (isCurrent()) setPending(null);
    }
  };
  const [segment, setSegment] = useState<NotificationSegment>('all');
  const loaded = state.data?.notifications ?? [];
  const failedRows = loaded.filter(
    (row) => !row.read && failedKeys.includes(notificationKey(row)),
  );
  const loadedUnread = loaded.filter((row) => !row.read).length;
  const batchStillUnread =
    batchFailed.scope === failureScope &&
    loaded.some((row) => !row.read && batchFailed.keys.includes(notificationKey(row)));
  const rows = filterNotifications(loaded, filters).filter((row) =>
    matchesNotificationSegment(row, segment),
  );
  const hasSearchFilters = !!filters.q.trim() || filters.category !== 'all';
  const [now] = useState(() => Date.now());
  const groups = groupNotificationsByDay(rows, now);
  const settingsHref = campusServiceHref('/settings?section=notifications', campusSearch);
  return (
    <div className={`${styles.stack} ${styles.notificationPage}`}>
      <SegmentedTabs
        tabs={NOTIFICATION_SEGMENTS.map((item) => ({ id: item.value, label: item.label }))}
        selected={segment}
        onSelect={setSegment}
        label="通知分類"
      />
      <div className={styles.inboxToolbar}>
        <label className={styles.field}>
          搜尋通知
          <input
            ref={searchRef}
            type="search"
            value={filters.q}
            maxLength={200}
            placeholder="搜尋通知"
            onChange={(event) => setFilters({ ...filters, q: event.target.value })}
          />
        </label>
        <label className={styles.field}>
          通知類型
          <select
            value={filters.category}
            onChange={(event) =>
              setFilters(readNotificationListFilters({ ...filters, category: event.target.value }))
            }
          >
            {NOTIFICATION_CATEGORIES.map((category) => (
              <option key={category.value} value={category.value}>
                {category.label}
              </option>
            ))}
          </select>
        </label>
        {filters.q && (
          <button
            className={styles.button}
            type="button"
            onClick={() => {
              setFilters({ ...filters, q: '' });
              searchRef.current?.focus();
            }}
          >
            清除搜尋
          </button>
        )}
      </div>
      <div className={styles.toolbar}>
        <label className={styles.checkbox}>
          <input
            type="checkbox"
            checked={filters.onlyUnread}
            onChange={(event) => setFilters({ ...filters, onlyUnread: event.target.checked })}
          />
          只看未讀
        </label>
        <button className={styles.button} type="button" onClick={retry}>
          更新通知
        </button>
      </div>
      <StateNotice
        status={state.status}
        retry={retry}
        failure={{
          title: '通知讀取失敗',
          message: '請確認網路後重新讀取。',
          retryLabel: '重新讀取通知',
        }}
      />
      {state.status === 'ready' && pending !== null && (
        <p role="status" className={styles.muted}>
          正在同步已讀狀態
        </p>
      )}
      {state.status === 'ready' && batchStillUnread && (
        <section className={styles.notice} role="alert">
          <h2>全部已讀同步失敗</h2>
          <p className={styles.feedback}>已保留未讀狀態，請確認連線後再試。</p>
          <button
            className={styles.button}
            type="button"
            disabled={pending !== null}
            onClick={() => void markAll()}
          >
            重試全部已讀
          </button>
        </section>
      )}
      {state.status === 'ready' &&
        failedRows.map((row) => (
          <section key={`read-failed-${notificationKey(row)}`} className={styles.notice} role="alert">
            <h2>已讀狀態尚未同步</h2>
            <p className={styles.feedback}>{`${row.title || '通知'}：此通知保留未讀，請重試同步。`}</p>
            <button
              className={styles.button}
              type="button"
              aria-label={`重試已讀同步：${row.title || '通知'}`}
              disabled={pending !== null}
              onClick={() => void mark(row)}
            >
              重試已讀同步
            </button>
          </section>
        ))}
      {state.status === 'ready' && (
        <>
          {hasSearchFilters && (
            <p role="status" className={styles.muted}>
              符合 {rows.length} 則，共載入 {loaded.length} 則
            </p>
          )}
          {rows.length ? (
            groups.map((group) => (
              <section
                key={group.key}
                className={styles.notificationGroup}
                aria-labelledby={`notification-day-${group.key}`}
              >
                <h2 id={`notification-day-${group.key}`} className={styles.notificationDay}>
                  {group.label}
                </h2>
                <div className={styles.list}>
                  {group.rows.map((notification) => {
                    const target = notificationDestination(notification);
                    const DestinationLink = notification.type === 'live_session' ? 'a' : Link;
                    const id = `${notification.source}:${notification.id}`;
                    const source =
                      notificationSource({ data: notification.data }) ||
                      notificationCampusLabel(notification.data);
                    const when = notificationTimeLabel(
                      notificationCreatedMs(notification.createdAt),
                      now,
                    );
                    const pill = notificationStatusPill(notification, !notification.read);
                    return (
                      <article
                        key={id}
                        className={styles.notification}
                        data-unread={!notification.read}
                      >
                        <div className={styles.row}>
                          <h3>{notification.title || '通知'}</h3>
                          {pill && <StatusPill label={pill.label} tone={pill.tone} />}
                        </div>
                        <p className={styles.muted}>
                          <span className={styles.srOnly}>
                            {notificationTypeLabel(notification.type)}，
                          </span>
                          {[source, when].filter(Boolean).join(' · ')}
                        </p>
                        {/* With nowhere to open, the card is the only place its content can be read. */}
                        {!target && notification.body ? <p>{notification.body}</p> : null}
                        {notificationDestinationMissing(notification) ? (
                          <p className={styles.feedback}>
                            通知缺少目的地資料
                          </p>
                        ) : null}
                        {(target || !notification.read) && (
                          <div className={styles.actions}>
                            {target && (
                              <DestinationLink className={styles.button} href={target.href}>
                                {target.label}
                              </DestinationLink>
                            )}
                            {!notification.read && (
                              <button
                                className={styles.button}
                                type="button"
                                disabled={pending !== null}
                                aria-busy={pending === id || pending === 'all'}
                                onClick={() => void mark(notification)}
                              >
                                {pending === id ? '更新中…' : '標記已讀'}
                              </button>
                            )}
                          </div>
                        )}
                      </article>
                    );
                  })}
                </div>
              </section>
            ))
          ) : (
            <section className={styles.notice}>
              <h2>
                {hasSearchFilters || (segment !== 'all' && loaded.length)
                  ? '已載入通知沒有符合項目'
                  : filters.onlyUnread && loaded.length
                    ? '已載入通知都已讀'
                    : '目前沒有通知'}
              </h2>
              {(hasSearchFilters || filters.onlyUnread) && (
                <button
                  className={styles.button}
                  type="button"
                  onClick={() => {
                    setFilters(DEFAULT_NOTIFICATION_FILTERS);
                    if (!hasSearchFilters) setSegment('all');
                    searchRef.current?.focus();
                  }}
                >
                  {hasSearchFilters ? '清除搜尋與類型' : '查看全部通知'}
                </button>
              )}
              {!hasSearchFilters && !filters.onlyUnread && segment !== 'all' && (
                <button className={styles.button} type="button" onClick={() => setSegment('all')}>
                  查看全部通知
                </button>
              )}
            </section>
          )}
        </>
      )}
      {state.status === 'ready' && loadedUnread > 0 && !hasSearchFilters && (
        <button
          className={styles.button}
          type="button"
          disabled={pending !== null}
          aria-busy={pending === 'all'}
          onClick={() => void markAll()}
        >
          全部標為已讀
        </button>
      )}
      <EntryRow name="通知設定" href={settingsHref} />
    </div>
  );
}
