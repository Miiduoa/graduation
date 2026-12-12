'use client';

import {
  notificationTypeLabel,
  notificationCampusLabel,
} from '@campus/shared/src/notificationListFilter';

import {
  Fragment,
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
import { PlatformInbox } from './PlatformInbox';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { useWebLanguage } from '@/lib/useWebLanguage';
import { loginHref, schoolLoginHref } from '@/lib/navigation';
import { notificationInboxView } from '@/lib/notificationInboxNavigation';
import { subscribeServiceListQuery } from '@/lib/serviceListNavigation';
import { findSchoolById } from '@campus/shared/src/schools';
import { useAuth } from '@/components/AuthGuard';
import { courseHrefFromData, isCourseWorkPath, parseCourseWorkHash } from '@/lib/courseWorkLanding';
import { useMinuteClock } from '@/lib/useMinuteClock';
import { taipeiDayKey, taipeiParts } from '@campus/shared/src/taipeiTime';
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
  markLoadedNotificationsRead,
  notificationDestination,
  type MessagingSession,
  type MessagingFailure,
  type AccountNotification,
  type PreparedPrivateConversation,
} from '@/lib/privateMessages';
import { isConversationUnread } from '@/lib/conversationAccess';
import { DmPhotoComposer, DmPhotoMessage } from './DmPhotos';
import styles from './messaging.module.css';

const reactionChoices = [
  { emoji: '👍', label: '讚' }, // ui-copy-allow: Firestore reaction key, only the text label is displayed.
  { emoji: '❤️', label: '愛心' }, // ui-copy-allow: Firestore reaction key, only the text label is displayed.
] as const;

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
function StateNotice({ status, retry }: { status: string; retry: () => void }) {
  if (status === 'ready') return null;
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
  const params = useSearchParams();
  const campusSearch = useCampusNavigationSearch(params);
  const platform = useOptionalNuniSession();
  const t = useWebLanguage();
  const inboxPath = section === 'notifications' ? '/messages' : '/dms';
  const listPage = !returnUrl || returnUrl.split('?')[0] === inboxPath;
  const explicitPlatformInbox = listPage && params?.get('inbox') === 'platform';
  const explicitSchoolInbox = listPage && params?.get('inbox') === 'school';
  const platformBox = listPage && !explicitSchoolInbox && (!user || explicitPlatformInbox);
  const inboxQuery = explicitPlatformInbox ? '?inbox=platform' : explicitSchoolInbox ? '?inbox=school' : '';
  function inboxReturn(kind: 'platform' | 'school') {
    const url = new URL(returnUrl ?? inboxPath, 'https://nuni.tw');
    url.searchParams.set('inbox', kind);
    return campusServiceHref(url.pathname + url.search, campusSearch);
  }
  const platformReady = platform?.session && !platform.pendingLogout && !platform.error && !platform.loading;
  const uid = !loading && !platformBox ? (user?.uid ?? '') : '';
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
      showAcademicNavigation={false}
      schoolName={session ? findSchoolById(session.schoolId)?.name : undefined}
    >
      <div className={styles.stack}>
        <nav className={styles.tabs} aria-label="訊息導覽">
          <Link href={campusServiceHref('/dms' + inboxQuery, campusSearch)} aria-current={section === 'conversations' ? 'page' : undefined}>
            {t('訊息', 'Messages')}
          </Link>
          <Link href={campusServiceHref('/messages' + inboxQuery, campusSearch)} aria-current={section === 'notifications' ? 'page' : undefined}>
            {t('通知', 'Notifications')}
          </Link>
        </nav>
        {listPage && platformReady && !platformBox && <Link className={styles.button} href={campusServiceHref(inboxPath + '?inbox=platform', campusSearch)}>
          {t('查看平台收件匣', 'Platform inbox')}
        </Link>}
        {loading || (platformBox && platform?.loading) ? (
          <StateNotice status="loading" retry={retry} />
        ) : platformBox && platformReady && platform?.session ? (
          <PlatformInbox
            key={platform.session.context + inboxPath}
            context={platform.session.context}
            notifications={section === 'notifications'}
            schoolHref={campusServiceHref(inboxPath + '?inbox=school', campusSearch)}
            notificationsHref={campusServiceHref('/messages?inbox=platform', campusSearch)}
          />
        ) : platformBox ? (
          <div className={styles.notice}>
            <h2>{t('登入後開啟收件匣', 'Sign in to open your inbox')}</h2>
            <Link className={styles.primary} href={loginHref(inboxReturn('platform'))}>{t('登入 nuni', 'Sign in to Nuni')}</Link>
            <Link className={styles.button} href={schoolLoginHref(inboxReturn('school'))}>{t('使用校內收件匣', 'Use school inbox')}</Link>
          </div>
        ) : !uid ? (
          <section className={styles.notice}>
            <h2>登入後查看訊息</h2>
            <p>校內訊息只提供已確認學校身分、且具備對話或通知存取資格的成員。Google 平台登入不會自動連結校內帳號或讀取私人對話。</p>
            <Link
              className={styles.primary}
              href={schoolLoginHref(listPage ? inboxReturn('school') : campusServiceHref(returnUrl!, campusSearch))}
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
function clock(value: string | null) {
  const parts = value && taipeiParts(value);
  if (!parts) return '時間未提供';
  return `${String(parts.hour24).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
}

function dayLabel(value: string | null, now: number | null) {
  if (!value) return '時間未提供';
  const parts = taipeiParts(value);
  if (!parts) return '時間未提供';
  const key = taipeiDayKey(value);
  if (now !== null && key === taipeiDayKey(now)) return '今天';
  if (now !== null && key === taipeiDayKey(now - 86400000)) return '昨天';
  const year = now !== null && taipeiParts(now)?.year === parts.year ? '' : `${parts.year} 年 `;
  return `${year}${parts.month} 月 ${parts.day} 日`;
}

function firstOfDay(rows: { createdAt: string | null }[], index: number) {
  const key = (value: string | null) => value && taipeiDayKey(value);
  return index === 0 || key(rows[index].createdAt) !== key(rows[index - 1].createdAt);
}

function PeerAvatar({ name }: { name: string | null }) {
  return <span className={styles.avatar} aria-hidden="true">{Array.from(name?.trim() || '訊')[0]}</span>;
}

/** Only recognize a complete internal course link. Arbitrary message text stays plain text. */
function CourseMessageLink({ text, campusSearch }: { text: string; campusSearch: string }) {
  const match = /^(?:https:\/\/nuni\.tw)?(\/(?:classroom\/)?course\/([\w.-]{1,200}))(#[^\s?#]+)?$/u.exec(text.trim());
  if (!match || !isCourseWorkPath(match[1])) return null;
  const path = courseHrefFromData({ courseId: match[2] });
  if (!path || path !== match[1]) return null;
  const work = parseCourseWorkHash(match[3]);
  if (match[3] && !work) return null;
  const href = work ? `${path}#${work.kind}-${encodeURIComponent(work.id)}` : path;
  return (
    <Link className={styles.startThread} prefetch={false} href={campusServiceHref(href, campusSearch)}>
      查看課程
    </Link>
  );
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
  const campusSearch = useCampusNavigationSearch(useSearchParams());
  const now = useMinuteClock();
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
  const query = search.trim().toLocaleLowerCase();
  const matching = conversations.filter(
    (row) => !query || `${row.peerName ?? ''} ${row.preview}`.toLocaleLowerCase().includes(query),
  );
  const unreadRows = matching.filter(isUnread);
  const rows = onlyUnread ? unreadRows : matching;

  return (
    <div className={styles.stack}>
      <div className={styles.threadSearch}>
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
            全部{query && <span>{matching.length}</span>}
          </button>
          <button
            type="button"
            className={styles.filterButton}
            aria-pressed={onlyUnread}
            onClick={() => setOnlyUnread(true)}
          >
            未讀{query && <span>{unreadRows.length}</span>}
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
            {query && <p className={styles.resultCount} role="status">
              {onlyUnread ? `尚未讀取的 ${rows.length} 個對話` : `顯示 ${rows.length} 個對話`}
            </p>}
            {rows.map((row) => {
              const unread = isUnread(row);
              const day = dayLabel(row.lastMessageAt, now);
              return (
                <Link
                  className={styles.conversation}
                  data-unread={unread}
                  key={row.id}
                  href={campusServiceHref(`/dms/${encodeURIComponent(row.id)}`, campusSearch)}
                >
                  <PeerAvatar name={row.peerName} />
                  <div className={styles.conversationBody}>
                    <div className={styles.row}>
                      <strong>{row.peerName || '對話'}</strong>
                      <time dateTime={row.lastMessageAt ?? undefined}>
                        {day === '今天' ? clock(row.lastMessageAt) : day}
                      </time>
                    </div>
                    <p>{row.preview || '尚無訊息內容'}</p>
                    {unread && <span className={styles.badge}>未讀</span>}
                  </div>
                </Link>
              );
            })}
          </div>
        ) : (
          <section className={styles.notice}>
            <h2>
              {search.trim()
                ? '沒有符合的對話'
                : onlyUnread
                  ? '所有對話都已讀'
                  : '目前沒有訊息'}
            </h2>
            <p>
              {search.trim()
                ? '可以試著改用對方姓名，或清除搜尋重新查看。'
                : onlyUnread
                  ? '有新訊息時會出現在這個分類。'
                  : '選一位同校同學，傳送文字或照片開始聊天。'}
            </p>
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
            </div>
          </section>
        ))}
      <Link className={styles.startThread} href={campusServiceHref('/dms/new', campusSearch)}>
        建立對話
      </Link>
      <div className={styles.inboxActions}>
        <Link className={styles.button} href={campusServiceHref('/community', campusSearch)}>
          返回交流
        </Link>
        <Link className={styles.button} href={campusServiceHref('/friends', campusSearch)}>
          尋找同學
        </Link>
        <Link className={styles.button} href={campusServiceHref('/groups', campusSearch)}>
          我的群組
        </Link>
      </div>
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
  const campusSearch = useCampusNavigationSearch(useSearchParams());
  const now = useMinuteClock();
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
  const react = async (messageId: string, emoji: (typeof reactionChoices)[number]['emoji']) => {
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
        <Link href={campusServiceHref('/dms', campusSearch)}>返回對話列表</Link>
        {prepared && <Link href={campusServiceHref('/dms/new', campusSearch)}>更換收件人</Link>}
        {state.status === 'ready' && (
          <button className={styles.button} type="button" onClick={retry} disabled={sending}>
            重新連線
          </button>
        )}
      </div>
      <StateNotice status={state.status} retry={retry} />
      {state.data && (
        <>
          <div className={styles.chatHeader}>
            <div className={styles.peer}>
              <PeerAvatar name={state.data.conversation.peerName} />
              <h2>{state.data.conversation.peerName || '同學'}</h2>
            </div>
            {state.data.exists !== false &&
              (isConversationUnread({
                uid: session.uid,
                lastMessageAt: state.data.conversation.lastMessageAt,
                lastReadAt: state.data.conversation.lastReadAt,
                lastMessageSenderId: state.data.conversation.lastSenderId,
              }) ? (
                <button
                  className={styles.button}
                  type="button"
                  onClick={read}
                  disabled={reading || state.status !== 'ready'}
                >
                  {reading ? '更新中…' : '標記已讀'}
                </button>
              ) : (
                <span className={styles.readIndicator}>對話已讀</span>
              ))}
          </div>
          {state.data.exists !== false && (
            <details className={styles.searchOptions}>
              <summary>{messageSearch ? '調整搜尋' : '搜尋最近訊息'}</summary>
              <div className={styles.toolbar}>
                <label className={styles.field}>
                  搜尋此對話
                  <input
                    type="search"
                    value={messageSearch}
                    onChange={(event) => setMessageSearch(event.target.value)}
                    placeholder="搜尋最近 100 則訊息"
                  />
                </label>
                {messageSearch && (
                  <button
                    className={styles.button}
                    type="button"
                    onClick={() => setMessageSearch('')}
                  >
                    清除搜尋
                  </button>
                )}
              </div>
            </details>
          )}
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
              visibleMessages.map((row, index) => (
                <Fragment key={row.id}>
                  {firstOfDay(visibleMessages, index) && row.createdAt && (
                    <li className={styles.day}>{dayLabel(row.createdAt, now)}</li>
                  )}
                  <li className={row.senderId === session.uid ? styles.mine : styles.theirs}>
                    <span className={styles.srOnly}>
                      {row.senderId === session.uid
                        ? '我'
                        : state.data?.conversation.peerName || '同學'}
                    </span>
                    {!row.recalled && row.isStoryReply && (
                      <span className={styles.messageMeta}>回覆了限時動態</span>
                    )}
                    {!row.recalled && row.type === 'image' && row.attachmentPath ? (
                      <DmPhotoMessage
                        key={JSON.stringify([
                          session.uid,
                          session.schoolId,
                          conversationId,
                          row.id,
                          row.attachmentPath,
                        ])}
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
                    {!row.recalled && (row.type === 'text' || row.type === 'reply') ? (
                      <>
                        {state.status === 'ready' && (
                          <CourseMessageLink text={row.content} campusSearch={campusSearch} />
                        )}
                        <details className={styles.messageActions}>
                          <summary aria-label={`${clock(row.createdAt)} 訊息操作`}>
                            <time dateTime={row.createdAt ?? undefined}>
                              {clock(row.createdAt)}
                            </time>
                            <span aria-hidden="true">•••</span>
                          </summary>
                          <div className={styles.messageMeta}>
                            <button
                              className={styles.copyMessage}
                              type="button"
                              disabled={sending || state.status !== 'ready'}
                              onClick={() => {
                                const quote = Array.from(row.content.trim().replace(/\s+/gu, ' '));
                                const excerpt =
                                  quote.slice(0, 100).join('') + (quote.length > 100 ? '…' : '');
                                const next = `「${excerpt}」\n${draft}`;
                                if (next.length > 4000) {
                                  setFeedback('草稿加上引文超過 4,000 字，請先縮短草稿。');
                                  return;
                                }
                                setFeedback('');
                                setDraft(next);
                                textInput.current?.focus();
                              }}
                            >
                              回覆
                            </button>
                            <button
                              className={styles.copyMessage}
                              type="button"
                              onClick={() => void copyMessage(row.id, row.content)}
                            >
                              {copiedMessageId === row.id ? '已複製' : '複製'}
                            </button>
                          </div>
                          <div className={styles.messageReactions} aria-label="訊息表情回應">
                            {reactionChoices.map(({ emoji, label }) => {
                              const members = row.reactions?.[emoji] ?? [];
                              const mine = members.includes(session.uid);
                              return (
                                <button
                                  key={emoji}
                                  type="button"
                                  aria-label={`${label}，目前 ${members.length} 人回應`}
                                  aria-pressed={mine}
                                  className={styles.reactionButton}
                                  disabled={reacting !== null || state.status !== 'ready'}
                                  onClick={() => void react(row.id, emoji)}
                                >
                                  {label}
                                  {members.length ? ` ${members.length}` : ''}
                                </button>
                              );
                            })}
                          </div>
                        </details>
                      </>
                    ) : (
                      <time dateTime={row.createdAt ?? undefined}>{clock(row.createdAt)}</time>
                    )}
                  </li>
                </Fragment>
              ))
            ) : (
              <li className={styles.empty}>
                {messageSearch.trim()
                  ? '找不到符合的訊息，試著調整關鍵字。'
                  : state.data.exists === false
                    ? '傳送文字或照片，開始這段對話。'
                    : '目前還沒有訊息。'}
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
            rows={1}
            disabled={sending || state.status !== 'ready'}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (
                !event.nativeEvent.isComposing &&
                (event.metaKey || event.ctrlKey) &&
                event.key === 'Enter'
              ) {
                event.preventDefault();
                void send();
              }
            }}
            placeholder="輸入訊息"
            aria-keyshortcuts="Meta+Enter Control+Enter"
          />
        </label>
        <button
          className={styles.primary}
          type="submit"
          aria-label={sending ? '傳送中…' : '傳送訊息'}
          disabled={sending || state.status !== 'ready' || !draft.trim()}
        >
          {sending ? '傳送中…' : '傳送'}
        </button>
        {state.status !== 'permission' && (
          <DmPhotoComposer
            key={draftKey}
            scope={prepared ? { ...photoScope, peerUid: prepared.peerUid } : photoScope}
            ready={state.status === 'ready'}
            confirmedPhotos={
              state.status === 'ready'
                ? state.data?.messages.filter(
                    (message) => message.senderId === session.uid && message.type === 'image',
                  )
                : undefined
            }
            onSent={confirmedDelivery}
          />
        )}
        {draft.length > 3600 && <span className={styles.muted}>{draft.length} / 4000</span>}
      </form>
    </div>
  );
}
const quickFilters = [
  { category: 'all', label: '全部' },
  { category: 'course', label: '課務' },
  { category: 'services', label: '生活' },
] as const;

export function PrivateNotifications({ session }: { session: MessagingSession }) {
  const now = useMinuteClock();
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
  const routeView = notificationInboxView(useSearchParams()?.get('view'));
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
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [bulk, setBulk] = useState<{
    status: 'pending' | 'failed' | 'saved';
    targets: AccountNotification[];
  } | null>(null);
  const [marked, setMarked] = useState<string | null>(null);
  const lock = useRef(false);
  const mark = async (notification: AccountNotification) => {
    if (!isCurrent() || lock.current || state.status !== 'ready' || state.data?.loadingEarlier) return;
    lock.current = true;
    const key = `${notification.source}:${notification.id}`;
    setPending(key);
    setBulk(null);
    setMarked(null);
    setError('');
    try {
      await markAccountNotificationRead(session, notification);
      if (isCurrent()) setMarked(key);
    } catch {
      if (isCurrent()) setError('未能更新已讀狀態，請稍後再試。');
    } finally {
      lock.current = false;
      if (isCurrent()) setPending(null);
    }
  };
  const loaded = state.data?.notifications ?? [];
  const failedTargets = new Set(bulk?.status === 'failed'
    ? bulk.targets.map((row) => `${row.source}:${row.id}`) : []);
  const loadedUnread = loaded.filter((row) => !row.read);
  const remaining = loadedUnread.filter((row) => failedTargets.has(`${row.source}:${row.id}`));
  async function markAll() {
    if (!isCurrent() || lock.current || state.status !== 'ready' || state.data?.loadingEarlier) return;
    // A retry stays scoped to the original selection, even if newer unread rows arrived.
    const targets = remaining.length ? remaining : loadedUnread;
    if (!targets.length) return;
    lock.current = true;
    setError('');
    setMarked(null);
    setBulk({ status: 'pending', targets });
    try {
      await markLoadedNotificationsRead(session, targets, isCurrent);
      if (isCurrent()) setBulk({ status: 'saved', targets });
    } catch {
      if (isCurrent()) setBulk({ status: 'failed', targets });
    } finally {
      lock.current = false;
    }
  }
  const bulkPending = bulk?.status === 'pending';
  const rows = filterNotifications(loaded, filters);
  const hasSearchFilters = !!filters.q.trim() || filters.category !== 'all';
  const unreadCount = loadedUnread.length;
  return (
    <div className={styles.stack}>
      <div className={styles.quickFilters} role="group" aria-label="通知分類">
        {quickFilters.map(({ category, label }) => (
          <button
            type="button"
            key={category}
            aria-pressed={filters.category === category}
            onClick={() => setFilters({ ...filters, category })}
          >
            {label}
          </button>
        ))}
      </div>
      <details className={styles.searchOptions}>
        <summary>{hasSearchFilters || filters.onlyUnread ? '調整篩選' : '搜尋與篩選'}</summary>
      <div className={styles.inboxToolbar}>
        <label className={styles.field}>
          搜尋通知
          <input
            ref={searchRef}
            aria-describedby="notification-search-range"
            type="search"
            value={filters.q}
            maxLength={200}
            placeholder="搜尋標題、內容或通知類型"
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
      </details>
      <span className={styles.srOnly} id="notification-search-range">
        搜尋目前已載入的本校通知。
      </span>
      <StateNotice status={state.status} retry={retry} />
      {state.status === 'ready' && (
        <div className={styles.toolbar}>
          {state.data?.loadEarlier && (
            <button className={styles.button} type="button" disabled={!!pending || bulkPending}
              onClick={state.data.loadEarlier}>載入更早通知</button>
          )}
          {state.data?.loadingEarlier && <p role="status">正在載入更早通知…</p>}
          {unreadCount > 0 && (
            <button className={styles.button} type="button"
              disabled={!!pending || bulkPending || state.data?.loadingEarlier} onClick={() => void markAll()}>
              {remaining.length ? '重試全部已讀' : '將已載入的通知全部標為已讀'}
            </button>
          )}
          {bulkPending && <p role="status">正在同步已讀狀態…</p>}
          {remaining.length > 0 && <p role="alert">全部已讀同步失敗，請確認連線後重試。</p>}
          {bulk?.status === 'saved' && <p role="status">已同步這次選取的 {bulk.targets.length} 則通知。</p>}
        </div>
      )}
      {marked && state.status === 'ready' && state.data?.notifications.some((item) =>
        `${item.source}:${item.id}` === marked && item.read
      ) && <p role="status">通知已標為已讀</p>}
      {error && (
        <p role="alert" className={styles.feedback}>
          {error}
        </p>
      )}
      {state.status === 'ready' && (
        <>
          {(hasSearchFilters || filters.onlyUnread) && <p role="status" className={styles.muted}>
            顯示 {rows.length} / {state.data?.notifications.length ?? 0} 則通知
            {' · '}
            <span>{unreadCount} 則未讀（只含已載入）</span>
          </p>}
          {!!state.data?.unscopedCount && (
            <p className={styles.muted}>部分通知尚未標示學校，未列入本頁。</p>
          )}
          {rows.length ? (
            <div className={styles.list}>
              {rows.map((notification, index) => {
                const target = notificationDestination(notification);
                const DestinationLink = notification.type === 'live_session' ? 'a' : Link;
                const id = `${notification.source}:${notification.id}`;
                return (
                  <Fragment key={id}>
                  {firstOfDay(rows, index) && notification.createdAt && (
                    <h2 className={styles.day}>{dayLabel(notification.createdAt, now)}</h2>
                  )}
                  <article
                    className={styles.notification}
                    data-unread={!notification.read}
                  >
                    <div className={styles.row}>
                      <h2>{notification.title || '通知'}</h2>
                      {!notification.read && <span className={styles.badge}>未讀</span>}
                    </div>
                    <p className={styles.muted}>
                      {notificationTypeLabel(notification.type)} ·{' '}
                      {notificationCampusLabel(notification.data)}
                    </p>
                    <p>{notification.body}</p>
                    <time className={styles.muted} dateTime={notification.createdAt ?? undefined}>
                      {clock(notification.createdAt)}
                    </time>
                    <div className={styles.actions}>
                      {target && (
                        <DestinationLink className={styles.button} href={target.href}>
                          {target.label}
                        </DestinationLink>
                      )}
                      {!target && (
                        <p className={styles.muted}>這則通知目前沒有可開啟的服務連結。</p>
                      )}
                      {!notification.read && (
                        <button
                          className={styles.button}
                          type="button"
                          disabled={pending !== null || bulkPending || state.data?.loadingEarlier}
                          onClick={() => void mark(notification)}
                        >
                          {pending === id ? '更新中…' : '標記已讀'}
                        </button>
                      )}
                    </div>
                  </article>
                  </Fragment>
                );
              })}
            </div>
          ) : (
            <section className={styles.notice}>
              <h2>
                {hasSearchFilters
                  ? '找不到符合的通知'
                  : filters.onlyUnread
                    ? '目前沒有未讀通知'
                    : '目前沒有本校通知'}
              </h2>
              <p>
                {hasSearchFilters
                  ? '試著調整關鍵字或通知類型，也可以清除篩選查看已載入的通知。'
                  : filters.onlyUnread
                    ? '你可以切回全部通知，查看之前收到的消息。'
                    : '收到課程、活動或服務的新消息時，會顯示在這裡。'}
              </p>
              {(hasSearchFilters || filters.onlyUnread) && (
                <button
                  className={styles.button}
                  type="button"
                  onClick={() => {
                    setFilters(DEFAULT_NOTIFICATION_FILTERS);
                    const options = searchRef.current?.closest('details');
                    if (options) options.open = true;
                    searchRef.current?.focus();
                  }}
                >
                  {hasSearchFilters ? '清除篩選' : '查看全部通知'}
                </button>
              )}
            </section>
          )}
        </>
      )}
    </div>
  );
}
