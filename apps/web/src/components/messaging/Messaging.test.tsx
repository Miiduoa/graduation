import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import DmsListPage from '@/app/dms/page';
import DmChatPage from '@/app/dms/[conversationId]/page';
import MessagesPage from '@/app/messages/page';
import { MessagingShell, PrivateConversationView } from './Messaging';
import { AgentPerceptionContext, type AgentPerceptionValue } from '@/components/agentPerception/AgentPerceptionContext';
import {
  readAssistantReplyNotices,
  readCourseworkNoticesRead,
  recordAssistantReply,
} from '@/lib/notificationCenterStore';
import { agentSignal, buildAgentWorld, type AgentSignal } from '@campus/shared/src/agentPerception';
import { confirmDmPhoto, readDmPhoto, uploadDmPhoto } from '@/lib/dmPhotos';
vi.mock('@/lib/dmPhotos', async (original) => ({
  ...await original<typeof import('@/lib/dmPhotos')>(),
  confirmDmPhoto: vi.fn(), readDmPhoto: vi.fn(), uploadDmPhoto: vi.fn(),
}));
import {
  watchMessagingSession,
  watchPrivateConversations,
  watchConversationContents,
  watchAccountNotifications,
  sendPrivateMessage,
  sendPreparedPrivateMessage,
  watchNewPrivateConversation,
  type PreparedPrivateConversation,
  newPrivateMessageId,
  markConversationRead,
  togglePrivateMessageReaction,
  markAccountNotificationRead,
  markLoadedNotificationsRead,
  type PrivateConversation,
  type ConversationContents,
  type NotificationFeed,
} from '@/lib/privateMessages';
const account = vi.hoisted(() => ({
  user: { uid: 'alice' } as { uid: string } | null,
  loading: false,
}));
vi.mock('next/navigation', async (original) => ({
  ...await original<typeof import('next/navigation')>(),
  useSearchParams: () => new URLSearchParams(window.location.search),
}));
const platformAccount = vi.hoisted(() => ({
  session: null as { context: string } | null,
}));
vi.mock('@/features/nuni/Session', async (original) => ({
  ...await original<typeof import('@/features/nuni/Session')>(),
  useOptionalNuniSession: () => platformAccount.session
    ? { session: platformAccount.session, loading: false, pendingLogout: false, error: '' }
    : null,
}));
vi.mock('./PlatformInbox', () => ({
  PlatformInbox: ({ context, notifications, schoolHref }: { context: string; notifications: boolean; schoolHref: string }) => (
    <>
    <div data-testid="platform-inbox" data-context={context}>
      {notifications ? '平台通知' : '平台訊息'}
    </div>
    <a href={schoolHref}>校內私訊</a>
    </>
  ),
}));
vi.mock('@/components/AuthGuard', () => ({ useAuth: () => account }));
vi.mock('@/lib/firebase', () => ({ getAuth: () => ({ currentUser: account.user }) }));
vi.mock('@/components/SiteShell', () => ({
  SiteShell: ({ children, title }: { children: React.ReactNode; title: string }) => <main><h1>{title}</h1>{children}</main>,
}));
vi.mock('@/lib/privateMessages', async (original) => {
  const actual = await original<typeof import('@/lib/privateMessages')>();
  return {
    ...actual,
    watchMessagingSession: vi.fn(),
    watchPrivateConversations: vi.fn(),
    watchConversationContents: vi.fn(),
    watchAccountNotifications: vi.fn(),
    sendPrivateMessage: vi.fn(),
    sendPreparedPrivateMessage: vi.fn(),
    watchNewPrivateConversation: vi.fn(),
    newPrivateMessageId: vi.fn(),
    markConversationRead: vi.fn(),
    togglePrivateMessageReaction: vi.fn(),
    markAccountNotificationRead: vi.fn(),
    markLoadedNotificationsRead: vi.fn(),
  };
});
function conversation(patch: Partial<PrivateConversation> = {}): PrivateConversation {
  return {
    id: 'opaque_conversation_id_with_underscores',
    memberIds: ['alice', 'bob'],
    peerUid: 'bob',
    peerName: '真實目錄姓名',
    preview: '真實最近訊息',
    lastMessageAt: '2026-10-08T01:00:00Z',
    lastSenderId: 'bob',
    lastReadAt: null,
    ...patch,
  };
}
function contents(): ConversationContents {
  return {
    conversation: conversation(),
    messages: [
      {
        id: 'm-1',
        senderId: 'bob',
        content: '伺服器的訊息',
        type: 'text',
        createdAt: '2026-10-08T01:00:00Z',
        recalled: false,
      },
    ],
  };
}
function notifications(): NotificationFeed {
  return {
    notifications: [
      {
        id: 'n-1',
        source: 'user',
        title: '成績已公布',
        body: '請查看本人成績。',
        type: 'grade',
        read: false,
        createdAt: null,
        data: {},
      },
      {
        id: 'n-2',
        source: 'global',
        title: '請假待確認',
        body: '請至原校務服務確認。',
        type: 'leave',
        read: false,
        createdAt: null,
        data: {},
      },
    ],
    unscopedCount: 1,
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((done, fail) => {
    resolve = done;
    reject = fail;
  });
  return { promise, resolve, reject };
}
function Chat({ id = 'opaque_conversation_id_with_underscores', prepared }: { id?: string; prepared?: PreparedPrivateConversation }) {
  return (
    <MessagingShell title="訊息">
      {(session) => (
        <PrivateConversationView
          key={`${session.uid}:${session.schoolId}:${id}`}
          session={session}
          conversationId={id}
          prepared={prepared}
        />
      )}
    </MessagingShell>
  );
}
beforeEach(() => {
  sessionStorage.clear();
  vi.clearAllMocks();
  account.user = { uid: 'alice' };
  account.loading = false;
  platformAccount.session = null;
  vi.mocked(watchMessagingSession).mockImplementation((uid, receive) => {
    receive({ uid, schoolId: 'pu' });
    return vi.fn();
  });
  vi.mocked(watchPrivateConversations).mockImplementation((_session, receive) => {
    receive([conversation()]);
    return vi.fn();
  });
  vi.mocked(watchConversationContents).mockImplementation((_session, _id, receive) => {
    receive(contents());
    return vi.fn();
  });
  vi.mocked(watchAccountNotifications).mockImplementation((_session, receive) => {
    receive(notifications());
    return vi.fn();
  });
  vi.mocked(newPrivateMessageId).mockReturnValue('request-id');
  vi.mocked(sendPrivateMessage).mockResolvedValue();
  vi.mocked(sendPreparedPrivateMessage).mockResolvedValue();
  vi.mocked(watchNewPrivateConversation).mockImplementation((_session, _prepared, receive) => {
    receive(contents());
    return vi.fn();
  });
  vi.mocked(markConversationRead).mockResolvedValue();
  vi.mocked(togglePrivateMessageReaction).mockResolvedValue();
  vi.mocked(markAccountNotificationRead).mockResolvedValue();
  vi.mocked(markLoadedNotificationsRead).mockResolvedValue();
});

it('uses the authenticated account and real directory content instead of demo role or fake recipients', async () => {
  localStorage.setItem('demoRole', 'admin');
  render(<DmsListPage />);
  await screen.findByText('真實目錄姓名');
  expect(screen.getByRole('heading', { name: '訊息' })).toBeTruthy();
  expect(screen.getByText('真實最近訊息')).toBeTruthy();
  expect(watchPrivateConversations).toHaveBeenCalledWith(
    { uid: 'alice', schoolId: 'pu' },
    expect.any(Function),
    expect.any(Function),
  );
  expect(screen.queryByRole('button', { name: /^新對話|核准|刪除/ })).toBeNull();
  expect(screen.getByRole('link', { name: '建立對話' }).getAttribute('href')).toBe('/dms/new');
  expect(screen.getByRole('link', { name: /真實目錄姓名/ }).getAttribute('href')).toBe(
    '/dms/opaque_conversation_id_with_underscores',
  );
});
it('logged-out visitors do not subscribe to private data', async () => {
  account.user = null;
  render(<MessagesPage />);
  await screen.findByText('登入後開啟收件匣');
  expect(screen.getByRole('heading', { name: '通知' })).toBeTruthy();
  expect(watchMessagingSession).not.toHaveBeenCalled();
  expect(watchAccountNotifications).not.toHaveBeenCalled();
  expect(screen.getByRole('link', { name: '通知' }).getAttribute('aria-current')).toBe('page');
  expect(screen.getByRole('link', { name: '訊息' }).getAttribute('aria-current')).toBeNull();
  expect(screen.getByRole('link', { name: '使用校內收件匣' }).getAttribute('href')).toBe(
    '/login?reconnect=school&returnUrl=%2Fmessages%3Finbox%3Dschool',
  );
  expect(screen.queryByText(/Google 平台登入不會自動連結校內帳號/)).toBeNull();
  expect(screen.getByRole('link', { name: '登入 nuni' })).toBeTruthy();
});

it.each([
  ['/dms', '通知', '/messages', '平台訊息', '平台通知'],
  ['/messages', '訊息', '/dms', '平台通知', '平台訊息'],
] as const)('keeps the explicit platform inbox when switching from %s', async (
  source, tab, destination, initialContent, nextContent,
) => {
  const originalUrl = window.location.pathname + window.location.search + window.location.hash;
  platformAccount.session = { context: 'platform-context' };
  window.history.replaceState(null, '', source + '?inbox=platform&campus=pu&unrelated=old');
  try {
    const view = render(source === '/dms' ? <DmsListPage /> : <MessagesPage />);
    expect(screen.getByTestId('platform-inbox').textContent).toBe(initialContent);
    const href = screen.getByRole('link', { name: tab }).getAttribute('href')!;
    const next = new URL(href, window.location.origin);
    expect(next.pathname).toBe(destination);
    expect(next.searchParams.get('inbox')).toBe('platform');
    expect(next.searchParams.get('campus')).toBe('pu');
    expect(next.searchParams.has('unrelated')).toBe(false);

    window.history.replaceState(null, '', href);
    view.rerender(destination === '/dms' ? <DmsListPage /> : <MessagesPage />);
    expect(screen.getByTestId('platform-inbox').textContent).toBe(nextContent);
    expect(screen.getByTestId('platform-inbox').getAttribute('data-context')).toBe('platform-context');
    expect(watchPrivateConversations).not.toHaveBeenCalled();
    expect(watchAccountNotifications).not.toHaveBeenCalled();

    const schoolHref = screen.getByRole('link', { name: '校內私訊' }).getAttribute('href')!;
    expect(new URL(schoolHref, window.location.origin).searchParams.get('inbox')).toBe('school');
    window.history.replaceState(null, '', schoolHref);
    view.rerender(destination === '/dms' ? <DmsListPage /> : <MessagesPage />);
    await waitFor(() => expect(screen.queryByTestId('platform-inbox')).toBeNull());
    const otherTab = screen.getByRole('link', { name: destination === '/dms' ? '通知' : '訊息' });
    expect(new URL(otherTab.getAttribute('href')!, window.location.origin).searchParams.get('inbox')).toBe('school');
    await waitFor(() => expect(destination === '/dms' ? watchPrivateConversations : watchAccountNotifications).toHaveBeenCalled());
  } finally {
    window.history.replaceState(null, '', originalUrl);
    platformAccount.session = null;
  }
});

it.each([
  ['/dms', null],
  ['/messages', 'unread'],
] as const)('preserves an explicit platform inbox through sign-in from %s', (path, view) => {
  const originalUrl = window.location.pathname + window.location.search + window.location.hash;
  const query = new URLSearchParams({ inbox: 'platform', campus: 'pu', unrelated: 'old' });
  if (view) query.set('view', view);
  window.history.replaceState(null, '', path + '?' + query.toString());
  try {
    const rendered = render(path === '/dms' ? <DmsListPage /> : <MessagesPage />);
    const platformLogin = new URL(screen.getByRole('link', { name: '登入 nuni' }).getAttribute('href')!, window.location.origin);
    const platformReturn = new URL(platformLogin.searchParams.get('returnUrl')!, window.location.origin);
    expect(platformReturn.pathname).toBe(path);
    expect(platformReturn.searchParams.get('inbox')).toBe('platform');
    expect(platformReturn.searchParams.get('campus')).toBe('pu');
    expect(platformReturn.searchParams.get('view')).toBe(view);
    expect(platformReturn.searchParams.has('unrelated')).toBe(false);
    const schoolLogin = new URL(screen.getByRole('link', { name: '使用校內收件匣' }).getAttribute('href')!, window.location.origin);
    const schoolReturn = new URL(schoolLogin.searchParams.get('returnUrl')!, window.location.origin);
    expect(schoolLogin.searchParams.get('reconnect')).toBe('school');
    expect(schoolReturn.pathname).toBe(path);
    expect(schoolReturn.searchParams.get('inbox')).toBe('school');
    expect(schoolReturn.searchParams.get('campus')).toBe('pu');
    expect(schoolReturn.searchParams.get('view')).toBe(view);
    platformAccount.session = { context: 'platform-context' };
    window.history.replaceState(null, '', platformReturn.pathname + platformReturn.search);
    rendered.rerender(path === '/dms' ? <DmsListPage /> : <MessagesPage />);
    expect(screen.getByTestId('platform-inbox').getAttribute('data-context')).toBe('platform-context');
    expect(watchPrivateConversations).not.toHaveBeenCalled();
    expect(watchAccountNotifications).not.toHaveBeenCalled();
  } finally {
    window.history.replaceState(null, '', originalUrl);
    platformAccount.session = null;
  }
});

it('keeps the current section clear and allows recovery from an empty conversation search', async () => {
  render(<DmsListPage />);
  await screen.findByText('真實目錄姓名');
  expect(screen.getByRole('link', { name: '訊息' }).getAttribute('aria-current')).toBe('page');
  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋對話' }), {
    target: { value: '不存在的對話' },
  });
  expect(screen.queryByText('真實目錄姓名')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '清除搜尋' }));
  expect(screen.getByText('真實目錄姓名')).toBeTruthy();
});

it('allows returning to all notifications when the unread filter has no results', async () => {
  vi.mocked(watchAccountNotifications).mockImplementation((_session, receive) => {
    receive({
      notifications: notifications().notifications.map((row) => ({ ...row, read: true })),
      unscopedCount: 0,
    });
    return vi.fn();
  });
  render(<MessagesPage />);
  await screen.findByText('成績已公布');
  expect(screen.queryByText('部分通知尚未標示學校，未列入本頁。')).toBeNull();
  fireEvent.click(screen.getByRole('checkbox', { name: '只看未讀' }));
  expect(screen.queryByText('成績已公布')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看全部通知' }));
  expect(screen.getByText('成績已公布')).toBeTruthy();
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
});
it('successful empty conversations stay empty and an error remains distinct', async () => {
  vi.mocked(watchPrivateConversations).mockImplementationOnce((_session, receive) => {
    receive([]);
    return vi.fn();
  });
  const view = render(<DmsListPage />);
  await screen.findByText('尚未開始對話');
  view.unmount();
  vi.mocked(watchPrivateConversations).mockImplementationOnce((_session, _receive, fail) => {
    fail('unavailable');
    return vi.fn();
  });
  render(<DmsListPage />);
  await screen.findByText('暫時無法連線');
  expect(screen.queryByText('尚未開始對話')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新連線' }));
  await screen.findByText('真實目錄姓名');
});
it.each(['unavailable', 'stale'] as const)('%s preserves loaded history while reconnecting without photo authorization', async (failure) => {
  render(<Chat />);
  await screen.findByText('伺服器的訊息');
  const fail = vi.mocked(watchConversationContents).mock.lastCall![3];
  act(() => fail(failure));
  expect(screen.getByText('伺服器的訊息')).toBeTruthy();
  expect((screen.getByLabelText('訊息內容') as HTMLTextAreaElement).disabled).toBe(true);
  expect((screen.getByRole('button', { name: '加入照片' }) as HTMLButtonElement).disabled).toBe(true);
  vi.mocked(watchConversationContents).mockImplementationOnce(() => vi.fn());
  fireEvent.click(screen.getAllByRole('button', { name: '重新連線' })[0]);
  expect(screen.getByText('伺服器的訊息')).toBeTruthy();
  const receive = vi.mocked(watchConversationContents).mock.lastCall![2];
  act(() => receive(contents()));
  expect((screen.getByLabelText('訊息內容') as HTMLTextAreaElement).disabled).toBe(false);
  expect(screen.getByRole('button', { name: '加入照片' })).toBeTruthy();
});
it('a permission event removes previously loaded private conversation content', async () => {
  render(<Chat />);
  await screen.findByText('伺服器的訊息');
  const fail = vi.mocked(watchConversationContents).mock.calls.at(-1)![3];
  act(() => fail('permission'));
  expect(screen.queryByText('伺服器的訊息')).toBeNull();
  expect(screen.getByText('目前無法開啟這些資料')).toBeTruthy();
  expect((screen.getByLabelText('訊息內容') as HTMLTextAreaElement).disabled).toBe(true);
});
it('changing accounts clears names immediately and ignores old callback deliveries', async () => {
  const view = render(<DmsListPage />);
  await screen.findByText('真實目錄姓名');
  const old = vi.mocked(watchPrivateConversations).mock.calls.at(-1)![1];
  vi.mocked(watchPrivateConversations).mockImplementationOnce((_session, receive) => {
    receive([]);
    return vi.fn();
  });
  account.user = { uid: 'other-user' };
  view.rerender(<DmsListPage />);
  expect(screen.queryByText('真實目錄姓名')).toBeNull();
  act(() => old([conversation({ peerName: '不該出現的舊姓名' })]));
  expect(screen.queryByText('不該出現的舊姓名')).toBeNull();
  await screen.findByText('尚未開始對話');
});
it('a server school switch remounts the conversation reader without retaining the old school content', async () => {
  render(<DmsListPage />);
  await screen.findByText('真實目錄姓名');
  const session = vi.mocked(watchMessagingSession).mock.calls.at(-1)![1];
  vi.mocked(watchPrivateConversations).mockImplementationOnce((_session, receive) => {
    receive([]);
    return vi.fn();
  });
  act(() => session({ uid: 'alice', schoolId: 'another-school' }));
  expect(screen.queryByText('真實目錄姓名')).toBeNull();
  await screen.findByText('尚未開始對話');
});
it('sending waits for the confirmed write and a double click cannot duplicate it', async () => {
  const sent = deferred<void>();
  vi.mocked(sendPrivateMessage).mockReturnValueOnce(sent.promise);
  render(<Chat />);
  await screen.findByText('伺服器的訊息');
  fireEvent.change(screen.getByLabelText('訊息內容'), { target: { value: '我的新訊息' } });
  fireEvent.click(screen.getByRole('button', { name: '傳送訊息' }));
  fireEvent.click(screen.getByRole('button', { name: '傳送中…' }));
  expect(sendPrivateMessage).toHaveBeenCalledTimes(1);
  expect((screen.getByLabelText('訊息內容') as HTMLTextAreaElement).value).toBe('我的新訊息');
  expect(screen.getByRole('log', { name: '對話內容' }).textContent).not.toContain('我的新訊息');
  await act(async () => sent.resolve());
  expect((screen.getByLabelText('訊息內容') as HTMLTextAreaElement).value).toBe('');
});
it('a send failure retains the draft and retry reuses its message ID', async () => {
  vi.mocked(sendPrivateMessage).mockRejectedValueOnce(new Error('offline'));
  render(<Chat />);
  await screen.findByText('伺服器的訊息');
  fireEvent.change(screen.getByLabelText('訊息內容'), { target: { value: '保留草稿' } });
  fireEvent.click(screen.getByRole('button', { name: '傳送訊息' }));
  await screen.findByText('尚未確認送出，內容已保留。請重新連線後再試。');
  expect((screen.getByLabelText('訊息內容') as HTMLTextAreaElement).value).toBe('保留草稿');
  fireEvent.click(screen.getByRole('button', { name: '傳送訊息' }));
  await waitFor(() =>
    expect((screen.getByLabelText('訊息內容') as HTMLTextAreaElement).value).toBe(''),
  );
  expect(newPrivateMessageId).toHaveBeenCalledTimes(1);
  expect(vi.mocked(sendPrivateMessage).mock.calls.map((call) => call[2])).toEqual([
    'request-id',
    'request-id',
  ]);
});
it('an old pending send cannot clear the new account draft or produce its feedback', async () => {
  const sent = deferred<void>();
  vi.mocked(sendPrivateMessage).mockReturnValueOnce(sent.promise);
  const view = render(<Chat />);
  await screen.findByText('伺服器的訊息');
  fireEvent.change(screen.getByLabelText('訊息內容'), { target: { value: '舊草稿' } });
  fireEvent.click(screen.getByRole('button', { name: '傳送訊息' }));
  account.user = { uid: 'new-user' };
  view.rerender(<Chat />);
  await screen.findByText('伺服器的訊息');
  fireEvent.change(screen.getByLabelText('訊息內容'), { target: { value: '新帳號的草稿' } });
  await act(async () => sent.reject(new Error('old failure')));
  expect((screen.getByLabelText('訊息內容') as HTMLTextAreaElement).value).toBe('新帳號的草稿');
  expect(screen.queryByText('尚未確認送出，內容已保留。請重新連線後再試。')).toBeNull();
});
it('never persists a previous account conversation draft under the next account key', async () => {
  const previousId = 'draft-isolation-previous';
  const nextId = 'draft-isolation-next';
  const previousKey = `campus-one:dm-draft:alice:pu:${previousId}`;
  const nextKey = `campus-one:dm-draft:new-user:pu:${nextId}`;
  sessionStorage.removeItem(previousKey);
  sessionStorage.removeItem(nextKey);
  const view = render(
    <PrivateConversationView session={{ uid: 'alice', schoolId: 'pu' }} conversationId={previousId} />,
  );
  await screen.findByText('伺服器的訊息');
  fireEvent.change(screen.getByLabelText('訊息內容'), {
    target: { value: '只有 alice 能看到的草稿' },
  });
  await waitFor(() => expect(sessionStorage.getItem(previousKey)).toBe('只有 alice 能看到的草稿'));

  const writes = vi.spyOn(Storage.prototype, 'setItem');
  try {
    account.user = { uid: 'new-user' };
    view.rerender(
      <PrivateConversationView session={{ uid: 'new-user', schoolId: 'pu' }} conversationId={nextId} />,
    );
    await waitFor(() =>
      expect((screen.getByLabelText('訊息內容') as HTMLTextAreaElement).value).toBe(''),
    );
    expect(writes.mock.calls.some(([key, value]) =>
      key === nextKey && value === '只有 alice 能看到的草稿',
    )).toBe(false);
    expect(sessionStorage.getItem(nextKey)).toBeNull();
    expect(sessionStorage.getItem(previousKey)).toBe('只有 alice 能看到的草稿');
  } finally {
    writes.mockRestore();
    sessionStorage.removeItem(previousKey);
    sessionStorage.removeItem(nextKey);
  }
});

it('read-marker errors remain visible without clearing unread content optimistically', async () => {
  vi.mocked(markConversationRead).mockRejectedValueOnce(new Error('denied'));
  render(<Chat />);
  await screen.findByText('伺服器的訊息');
  fireEvent.click(screen.getByRole('button', { name: '標記已讀' }));
  await screen.findByText('未能更新已讀狀態，請稍後再試。');
  expect(screen.getByText('伺服器的訊息')).toBeTruthy();
});
it('notifications contain real task links and no local approval, purchase or reply simulation', async () => {
  render(<MessagesPage />);
  await screen.findByText('成績已公布');
  expect(screen.getByRole('link', { name: '查看課業成績與回饋' }).getAttribute('href')).toBe(
    '/grades?tab=feedback',
  );
  // The fixture has one notification without a school; the page says it is left out.
  expect(
    screen.getAllByRole('status').some((node) => node.textContent === '部分通知尚未標示學校，未列入本頁。'),
  ).toBe(true);
  expect(screen.queryByRole('button', { name: /核准|退回|訂單|回覆|加好友/ })).toBeNull();
});
it('a failed notification read update preserves its unread status until the server confirms', async () => {
  vi.mocked(markAccountNotificationRead).mockRejectedValueOnce(new Error('denied'));
  render(<MessagesPage />);
  await screen.findByText('成績已公布');
  fireEvent.click(screen.getAllByRole('button', { name: '標記已讀' })[0]);
  await screen.findByText('未能更新已讀狀態，請稍後再試。');
  fireEvent.click(screen.getByRole('checkbox', { name: '只看未讀' }));
  expect(screen.getByText('成績已公布')).toBeTruthy();
  expect(screen.queryByText(/則未讀（只含已載入）/)).toBeNull();
  expect(screen.getAllByText('未讀')).toHaveLength(2);
});
it('logout removes notifications and old subscription errors cannot restore them', async () => {
  const view = render(<MessagesPage />);
  await screen.findByText('成績已公布');
  const old = vi.mocked(watchAccountNotifications).mock.calls.at(-1)![1];
  account.user = null;
  view.rerender(<MessagesPage />);
  expect(screen.queryByText('成績已公布')).toBeNull();
  act(() => old(notifications()));
  expect(screen.queryByText('成績已公布')).toBeNull();
});

it('separates unread and read conversations without treating own messages as unread', async () => {
  vi.mocked(watchPrivateConversations).mockImplementation((_session, receive) => {
    receive([
      conversation({ id: 'unread', peerName: '未讀同學' }),
      conversation({ id: 'read', peerName: '已讀同學', lastSenderId: 'alice' }),
    ]);
    return vi.fn();
  });
  render(<DmsListPage />);
  await screen.findByText('未讀同學');
  fireEvent.click(screen.getByRole('button', { name: '未讀' }));
  expect(screen.getByText('未讀同學')).toBeTruthy();
  expect(screen.queryByText('已讀同學')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '全部' }));
  expect(screen.getByText('已讀同學')).toBeTruthy();
});

it('offers a recoverable unread empty state without erasing conversations', async () => {
  vi.mocked(watchPrivateConversations).mockImplementation((_session, receive) => {
    receive([conversation({ lastSenderId: 'alice' })]);
    return vi.fn();
  });
  render(<DmsListPage />);
  await screen.findByText('真實目錄姓名');
  fireEvent.click(screen.getByRole('button', { name: '未讀' }));
  expect(screen.getByText('目前沒有未讀訊息')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '查看全部對話' }));
  expect(screen.getByText('真實目錄姓名')).toBeTruthy();
});

it('filters only the loaded thread messages and can restore them', async () => {
  render(<Chat />);
  await screen.findByText('伺服器的訊息');
  fireEvent.click(screen.getByText('搜尋最近訊息'));
  const field = screen.getByRole('searchbox', { name: '搜尋此對話' });
  fireEvent.change(field, { target: { value: '不在對話內' } });
  expect(screen.queryByText('伺服器的訊息')).toBeNull();
  expect(screen.getByText('找不到符合的訊息')).toBeTruthy();
  fireEvent.change(field, { target: { value: '伺服器' } });
  expect(screen.getByText('伺服器的訊息')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '清除搜尋' }));
  expect((field as HTMLInputElement).value).toBe('');
  expect(screen.queryByRole('button', { name: '清除搜尋' })).toBeNull();
});

it('recovers an unsent message only for the same browser tab and conversation', async () => {
  const view = render(<Chat id="draft-restoration" />);
  await screen.findByText('伺服器的訊息');
  fireEvent.change(screen.getByLabelText('訊息內容'), { target: { value: '待傳送的訊息' } });
  await waitFor(() =>
    expect(sessionStorage.getItem('campus-one:dm-draft:alice:pu:draft-restoration')).toBe('待傳送的訊息'),
  );
  view.unmount();
  render(<Chat id="draft-restoration" />);
  await screen.findByText('伺服器的訊息');
  expect((screen.getByLabelText('訊息內容') as HTMLTextAreaElement).value).toBe('待傳送的訊息');
});

it('supports Cmd+Enter to send while preserving the confirmed-send guard', async () => {
  render(<Chat />);
  await screen.findByText('伺服器的訊息');
  const field = screen.getByLabelText('訊息內容');
  fireEvent.change(field, { target: { value: '快捷傳送' } });
  fireEvent.keyDown(field, { key: 'Enter', metaKey: true });
  await waitFor(() => expect(sendPrivateMessage).toHaveBeenCalledTimes(1));
  expect(vi.mocked(sendPrivateMessage).mock.calls[0][3]).toBe('快捷傳送');
});

it('sends reactions to the real conversation with the scoped account and leaves server state authoritative', async () => {
  render(<Chat />);
  await screen.findByText('伺服器的訊息');
  fireEvent.click(screen.getByLabelText(/訊息操作/));
  fireEvent.click(screen.getByRole('button', { name: '讚，目前 0 人回應' }));
  await waitFor(() => expect(togglePrivateMessageReaction).toHaveBeenCalledTimes(1));
  expect(togglePrivateMessageReaction).toHaveBeenCalledWith(
    { uid: 'alice', schoolId: 'pu' },
    'opaque_conversation_id_with_underscores',
    'm-1',
    '👍',
  );
  // The server listener, not a local toggle, is the single source of truth.
  expect(screen.getByRole('button', { name: '讚，目前 0 人回應' }).getAttribute('aria-pressed')).toBe('false');
});

it('a failed reaction reports the error instead of claiming it succeeded', async () => {
  vi.mocked(togglePrivateMessageReaction).mockRejectedValueOnce(new Error('network'));
  render(<Chat />);
  await screen.findByText('伺服器的訊息');
  fireEvent.click(screen.getByLabelText(/訊息操作/));
  fireEvent.click(screen.getByRole('button', { name: '愛心，目前 0 人回應' }));
  await screen.findByText('無法更新表情回應，請確認網路後重試。');
  expect(vi.mocked(togglePrivateMessageReaction)).toHaveBeenCalledTimes(1);
});

it('keeps a reader\'s scroll position when new messages arrive and offers a jump to latest', async () => {
  render(<Chat />);
  await screen.findByText('伺服器的訊息');
  const log = screen.getByRole('log', { name: '對話內容' }) as HTMLOListElement;
  Object.defineProperties(log, {
    scrollHeight: { configurable: true, value: 800 },
    clientHeight: { configurable: true, value: 160 },
  });
  act(() => {
    log.scrollTop = 100;
    fireEvent.scroll(log);
  });
  expect(screen.getByRole('button', { name: '跳到最新訊息' })).toBeTruthy();
  const receive = vi.mocked(watchConversationContents).mock.calls.at(-1)![2];
  act(() => {
    receive({
      conversation: conversation(),
      messages: [
        ...contents().messages,
        {
          id: 'm-2',
          senderId: 'bob',
          content: '最新訊息',
          type: 'text',
          createdAt: '2026-10-08T01:01:00Z',
          recalled: false,
        },
      ],
    });
  });
  expect(log.scrollTop).toBe(100);
  fireEvent.click(screen.getByRole('button', { name: '跳到最新訊息' }));
  expect(log.scrollTop).toBe(800);
  expect(screen.queryByRole('button', { name: '跳到最新訊息' })).toBeNull();
});

it('copies message text only after clipboard confirmation', async () => {
  const writeText = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  render(<Chat />);
  await screen.findByText('伺服器的訊息');
  fireEvent.click(screen.getByLabelText(/訊息操作/));
  fireEvent.click(screen.getByRole('button', { name: '複製' }));
  await waitFor(() => expect(writeText).toHaveBeenCalledWith('伺服器的訊息'));
  expect(screen.getByRole('button', { name: '已複製' })).toBeTruthy();
});

it('does not claim a failed message copy was successful', async () => {
  const writeText = vi.fn().mockRejectedValue(new Error('denied'));
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
  render(<Chat />);
  await screen.findByText('伺服器的訊息');
  fireEvent.click(screen.getByLabelText(/訊息操作/));
  fireEvent.click(screen.getByRole('button', { name: '複製' }));
  await screen.findByText('無法自動複製訊息，請選取文字後手動複製。');
  expect(screen.queryByRole('button', { name: '已複製' })).toBeNull();
});

it('can send in a new conversation while the previous send is still pending', async () => {
  const oldSend = deferred<void>();
  const nextSend = deferred<void>();
  vi.mocked(sendPrivateMessage)
    .mockReturnValueOnce(oldSend.promise)
    .mockReturnValueOnce(nextSend.promise);
  vi.mocked(newPrivateMessageId).mockImplementation((id) => `request-${id}`);
  const view = render(<Chat id="previous" />);
  await screen.findByText('伺服器的訊息');
  fireEvent.change(screen.getByLabelText('訊息內容'), { target: { value: '舊對話訊息' } });
  fireEvent.click(screen.getByRole('button', { name: '傳送訊息' }));

  view.rerender(<Chat id="next" />);
  await screen.findByText('伺服器的訊息');
  expect((screen.getByLabelText('訊息內容') as HTMLTextAreaElement).disabled).toBe(false);
  fireEvent.change(screen.getByLabelText('訊息內容'), { target: { value: '新對話訊息' } });
  fireEvent.click(screen.getByRole('button', { name: '傳送訊息' }));
  expect(sendPrivateMessage).toHaveBeenNthCalledWith(
    2, { uid: 'alice', schoolId: 'pu' }, 'next', 'request-next', '新對話訊息',
  );
  await act(async () => oldSend.reject(new Error('old failure')));
  expect(screen.queryByText('尚未確認送出，內容已保留。請重新連線後再試。')).toBeNull();
  expect((screen.getByLabelText('訊息內容') as HTMLTextAreaElement).value).toBe('新對話訊息');
  expect(screen.getByRole('button', { name: '傳送中…' })).toBeTruthy();
  await act(async () => nextSend.resolve());
  expect((screen.getByLabelText('訊息內容') as HTMLTextAreaElement).value).toBe('');
  expect(sessionStorage.getItem('campus-one:dm-draft:alice:pu:previous')).toBe('舊對話訊息');
});

it('resets search and copy feedback when switching conversation', async () => {
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true, value: { writeText: vi.fn().mockResolvedValue(undefined) },
  });
  const view = render(<Chat id="previous" />);
  await screen.findByText('伺服器的訊息');
  fireEvent.click(screen.getByLabelText(/訊息操作/));
  fireEvent.click(screen.getByRole('button', { name: '複製' }));
  await screen.findByRole('button', { name: '已複製' });
  fireEvent.click(screen.getByText('搜尋最近訊息'));
  fireEvent.change(screen.getByRole('searchbox', { name: '搜尋此對話' }), {
    target: { value: '舊對話關鍵字' },
  });
  view.rerender(<Chat id="next" />);
  await screen.findByText('伺服器的訊息');
  fireEvent.click(screen.getByText('搜尋最近訊息'));
  expect((screen.getByRole('searchbox', { name: '搜尋此對話' }) as HTMLInputElement).value).toBe('');
  expect(screen.queryByRole('button', { name: '已複製' })).toBeNull();
});

it('does not send Cmd+Enter while an IME composition is active', async () => {
  render(<Chat />);
  await screen.findByText('伺服器的訊息');
  const field = screen.getByLabelText('訊息內容');
  fireEvent.change(field, { target: { value: '中文組字中' } });
  fireEvent.keyDown(field, { key: 'Enter', metaKey: true, isComposing: true });
  expect(sendPrivateMessage).not.toHaveBeenCalled();
  expect((field as HTMLTextAreaElement).value).toBe('中文組字中');
});

it('shows source labels and limited coverage without inferring a campus', async () => {
  vi.mocked(watchAccountNotifications).mockImplementation((_session, receive) => {
    const feed = notifications();
    feed.notifications[0].data = { schoolId: 'pu' };
    receive(feed);
    return vi.fn();
  });
  render(<MessagesPage />);
  await screen.findByText('成績已公布');
  expect(screen.queryByText(/每個來源最多 50 則/)).toBeNull();
  expect(screen.getByText(/^靜宜大學/)).toBeTruthy();
  expect(screen.getByText(/^未標示校園/)).toBeTruthy();
  expect(screen.getByText(/搜尋目前已載入的本校通知/)).toBeTruthy();
});

it('combines notification text, type and unread filters with recoverable empty results', async () => {
  render(<MessagesPage />);
  await screen.findByText('成績已公布');
  const search = screen.getByRole('searchbox', { name: '搜尋通知' });
  fireEvent.change(search, { target: { value: '原校務服務' } });
  expect(screen.getByText('請假待確認')).toBeTruthy();
  expect(screen.queryByText('成績已公布')).toBeNull();
  expect(screen.getByText('符合 1 則，共載入 2 則').getAttribute('role')).toBe('status');
  fireEvent.click(screen.getByRole('button', { name: '清除搜尋' }));
  expect(document.activeElement).toBe(search);
  fireEvent.change(screen.getByRole('combobox', { name: '通知類型' }), {
    target: { value: 'course' },
  });
  fireEvent.click(screen.getByRole('checkbox', { name: '只看未讀' }));
  expect(screen.getByText('成績已公布')).toBeTruthy();
  expect(screen.queryByText('請假待確認')).toBeNull();
  fireEvent.change(search, { target: { value: '不存在' } });
  expect(screen.getByText('已載入通知沒有符合項目')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '清除搜尋與類型' }));
  expect((search as HTMLInputElement).value).toBe('');
  expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('all');
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(false);
  expect(screen.getByText('請假待確認')).toBeTruthy();
});

it('restores filters when returning to notifications in the same tab and account', async () => {
  const view = render(<MessagesPage />);
  await screen.findByText('成績已公布');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '成績' } });
  fireEvent.change(screen.getByRole('combobox'), { target: { value: 'course' } });
  fireEvent.click(screen.getByRole('checkbox', { name: '只看未讀' }));
  view.unmount();
  render(<MessagesPage />);
  await screen.findByText('成績已公布');
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('成績');
  expect((screen.getByRole('combobox') as HTMLSelectElement).value).toBe('course');
  expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
  expect(screen.queryByText('請假待確認')).toBeNull();
  expect(markAccountNotificationRead).not.toHaveBeenCalled();
});

it('clears notification filters on account changes and ignores the old feed', async () => {
  const view = render(<MessagesPage />);
  await screen.findByText('成績已公布');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '成績' } });
  const oldReceive = vi.mocked(watchAccountNotifications).mock.calls.at(-1)![1];
  vi.mocked(watchAccountNotifications).mockImplementationOnce((_session, receive) => {
    receive({ notifications: [], unscopedCount: 0 });
    return vi.fn();
  });
  account.user = { uid: 'next-user' };
  view.rerender(<MessagesPage />);
  await screen.findByText('目前沒有通知');
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
  act(() => oldReceive(notifications()));
  expect(screen.queryByText('成績已公布')).toBeNull();
  expect(sessionStorage.getItem('campus-one:notification-filters:next-user:pu')).toBeNull();
  expect(JSON.parse(sessionStorage.getItem('campus-one:notification-filters:alice:pu')!).q).toBe(
    '成績',
  );
});

it('restores only the current school notification filters', async () => {
  render(<MessagesPage />);
  await screen.findByText('成績已公布');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '成績' } });
  const receiveSession = vi.mocked(watchMessagingSession).mock.calls.at(-1)![1];
  act(() => receiveSession({ uid: 'alice', schoolId: 'ncnu' }));
  await screen.findByText('請假待確認');
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
  act(() => receiveSession({ uid: 'alice', schoolId: 'pu' }));
  await screen.findByText('成績已公布');
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('成績');
  expect(screen.queryByText('請假待確認')).toBeNull();
});

it('preserves the filter while retrying a failed notification feed', async () => {
  render(<MessagesPage />);
  await screen.findByText('成績已公布');
  fireEvent.change(screen.getByRole('searchbox'), { target: { value: '成績' } });
  const fail = vi.mocked(watchAccountNotifications).mock.calls.at(-1)![2];
  act(() => fail('unavailable'));
  expect(screen.getByText('暫時無法連線')).toBeTruthy();
  expect(screen.queryByText('已載入通知沒有符合項目')).toBeNull();
  expect(screen.queryByText('成績已公布')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '重新連線' }));
  await screen.findByText('成績已公布');
  expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('成績');
  expect(screen.queryByText('請假待確認')).toBeNull();
});

it('keeps notification filtering usable when tab storage is unavailable', async () => {
  const read = vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  const write = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
    throw new Error('blocked');
  });
  try {
    render(<MessagesPage />);
    await screen.findByText('成績已公布');
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: '請假' } });
    expect(screen.getByText('請假待確認')).toBeTruthy();
    expect(screen.queryByText('成績已公布')).toBeNull();
  } finally {
    read.mockRestore();
    write.mockRestore();
  }
});

it('keeps unsupported notifications readable without a link back to the current inbox', async () => {
  render(<MessagesPage />);
  await screen.findByText('請假待確認');
  expect(screen.queryByText('這則通知目前沒有可開啟的服務連結。')).toBeNull();
  expect(screen.queryByRole('link', { name: '開啟通知中心' })).toBeNull();
  expect(screen.getAllByRole('button', { name: '標記已讀' })).toHaveLength(2);
});

it('splits notifications into 課務 and 生活 segments and links notification settings', async () => {
  render(<MessagesPage />);
  await screen.findByText('成績已公布');
  fireEvent.click(screen.getByRole('tab', { name: '課務' }));
  expect(screen.getByText('成績已公布')).toBeTruthy();
  expect(screen.queryByText('請假待確認')).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '生活' }));
  expect(screen.getByText('請假待確認')).toBeTruthy();
  expect(screen.queryByText('成績已公布')).toBeNull();
  expect(screen.getByRole('link', { name: '通知設定' }).getAttribute('href')).toContain(
    '/settings?section=notifications',
  );
});

it('labels a story reply in the conversation and removes its context after recall', async () => {
  const thread = contents();
  thread.messages[0].isStoryReply = true;
  vi.mocked(watchConversationContents).mockImplementation((_session, _id, receive) => {
    receive(thread);
    return vi.fn();
  });
  render(<Chat />);
  await screen.findByText('回覆了限時動態');
  expect(screen.getByText('伺服器的訊息')).toBeTruthy();
  const receive = vi.mocked(watchConversationContents).mock.calls.at(-1)![2];
  act(() => receive({ ...thread, messages: [{ ...thread.messages[0], recalled: true }] }));
  expect(screen.getByText('訊息已收回')).toBeTruthy();
  expect(screen.queryByText('回覆了限時動態')).toBeNull();
  expect(screen.queryByText('伺服器的訊息')).toBeNull();
});

const photoId = 'privatePhotoMessage0001';
function selectPhoto(loaded = true) {
  fireEvent.change(screen.getByLabelText('選擇私訊照片'), {
    target: { files: [new File(['pic'], '校園.jpg', { type: 'image/jpeg' })] },
  });
  if (loaded) fireEvent.load(screen.getByRole('img', { name: '待傳送照片預覽' }));
}
function showPhotoMessage() {
  const thread = contents();
  const row = { ...thread.messages[0], id: photoId, type: 'image', content: '照片',
    attachmentPath: 'conversations/previous/photos/hash/sent.jpg' };
  vi.mocked(watchConversationContents).mockImplementation((_session, id, receive) => {
    receive(id === 'previous' ? { ...thread, messages: [row] } : thread);
    return vi.fn();
  });
  return { thread, row };
}

it('previews and removes a local photo without disturbing a text draft or sending a request', async () => {
  render(<Chat />);
  await screen.findByText('伺服器的訊息');
  fireEvent.change(screen.getByLabelText('訊息內容'), { target: { value: '文字草稿' } });
  fireEvent.change(screen.getByLabelText('選擇私訊照片'), {
    target: { files: [new File(['gif'], 'bad.gif', { type: 'image/gif' })] },
  });
  expect(screen.getByRole('alert').textContent).toMatch(/JPG、PNG 或 WebP/);
  expect(screen.queryByRole('img')).toBeNull();
  const release = vi.spyOn(URL, 'revokeObjectURL');
  selectPhoto();
  expect(screen.getByRole('img', { name: '待傳送照片預覽' }).getAttribute('src')).toMatch(/^blob:/);
  fireEvent.click(screen.getByRole('button', { name: '移除照片' }));
  expect(screen.queryByRole('img')).toBeNull();
  expect(release).toHaveBeenCalled();
  release.mockRestore();
  expect(uploadDmPhoto).not.toHaveBeenCalled();
  expect((screen.getByLabelText('訊息內容') as HTMLTextAreaElement).value).toBe('文字草稿');
});

it.each([
  'javascript:alert(1)',
  'data:image/svg+xml,<svg onload="alert(1)"/>',
  'https://example.test/photo.jpg',
  '<img src=x onerror="alert(1)">',
  'photo.jpg',
])('never assigns a non-blob preview URL to img src: %s', async (url) => {
  const create = vi.spyOn(URL, 'createObjectURL').mockReturnValueOnce(url);
  const release = vi.spyOn(URL, 'revokeObjectURL');
  try {
    render(<Chat />);
    await screen.findByText('伺服器的訊息');
    selectPhoto(false);
    expect(create).toHaveBeenCalledWith(expect.any(File));
    expect(screen.getByRole('img', { name: '待傳送照片預覽' }).getAttribute('src')).toBeNull();
    expect((screen.getByRole('button', { name: '讀取照片中…' }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.load(screen.getByRole('img', { name: '待傳送照片預覽' }));
    expect((screen.getByRole('button', { name: '讀取照片中…' }) as HTMLButtonElement).disabled).toBe(true);
    expect(uploadDmPhoto).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: '移除照片' }));
    expect(release).toHaveBeenCalledWith(url);
  } finally {
    create.mockRestore();
    release.mockRestore();
  }
});

it('replaces and revokes local preview URLs when the selected File changes and on unmount', async () => {
  const create = vi.spyOn(URL, 'createObjectURL')
    .mockReturnValueOnce('blob:first-photo').mockReturnValueOnce('blob:second-photo');
  const release = vi.spyOn(URL, 'revokeObjectURL');
  try {
    const view = render(<Chat />);
    await screen.findByText('伺服器的訊息');
    selectPhoto();
    expect(screen.getByRole('img', { name: '待傳送照片預覽' }).getAttribute('src')).toBe('blob:first-photo');
    selectPhoto();
    expect(release).toHaveBeenCalledWith('blob:first-photo');
    expect(screen.getByRole('img', { name: '待傳送照片預覽' }).getAttribute('src')).toBe('blob:second-photo');
    expect((screen.getByRole('button', { name: '傳送照片' }) as HTMLButtonElement).disabled).toBe(false);
    view.unmount();
    expect(release).toHaveBeenCalledWith('blob:second-photo');
  } finally {
    create.mockRestore();
    release.mockRestore();
  }
});

it('sending a photo shows it is not yet available and never starts an upload', async () => {
  vi.mocked(newPrivateMessageId).mockReturnValue(photoId);
  render(<Chat id="previous" />);
  await screen.findByText('伺服器的訊息');
  selectPhoto();
  fireEvent.click(screen.getByRole('button', { name: '傳送照片' }));
  expect(screen.getByText('照片私訊尚未開通')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: '重新傳送照片' }));
  expect(screen.getByText('照片私訊尚未開通')).toBeTruthy();
  expect(screen.getByRole('img', { name: '待傳送照片預覽' })).toBeTruthy();
  expect(screen.queryByText('照片已傳送')).toBeNull();
  expect(uploadDmPhoto).not.toHaveBeenCalled();
  expect(confirmDmPhoto).not.toHaveBeenCalled();
  expect(sessionStorage.length).toBe(0);
});

it('requests each chat photo on demand, hides upon recall and drops image failures', async () => {
  const { thread, row } = showPhotoMessage();
  vi.mocked(readDmPhoto).mockResolvedValue({ url: 'https://some-image.test/signed', expiresAt: new Date(Date.now() + 60_000).toISOString() });
  render(<Chat id="previous" />);
  const open = await screen.findByRole('button', { name: '查看照片' });
  expect(readDmPhoto).not.toHaveBeenCalled();
  fireEvent.click(open);
  let photo = await screen.findByRole('img', { name: '對話中的照片' });
  expect(photo.getAttribute('referrerpolicy')).toBe('no-referrer');
  expect(readDmPhoto).toHaveBeenCalledWith({ viewerUid: 'alice', schoolId: 'pu', conversationId: 'previous', messageId: photoId },
    row.attachmentPath, expect.anything());
  fireEvent.click(screen.getByRole('button', { name: '收合照片' }));
  expect(screen.queryByRole('img')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看照片' }));
  photo = await screen.findByRole('img', { name: '對話中的照片' });
  fireEvent.error(photo);
  expect(screen.queryByRole('img')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: '查看照片' }));
  await screen.findByRole('img', { name: '對話中的照片' });
  expect(readDmPhoto).toHaveBeenCalledTimes(3);
  const receive = vi.mocked(watchConversationContents).mock.calls.at(-1)![2];
  act(() => receive({ ...thread, messages: [{ ...row, recalled: true }] }));
  expect(screen.getByText('訊息已收回')).toBeTruthy();
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.queryByRole('button', { name: '查看照片' })).toBeNull();
  expect(sessionStorage.length).toBe(0);
});

it('discards a pending photo read and a declined photo draft when switching conversations', async () => {
  showPhotoMessage();
  const read = deferred<{ url: string; expiresAt: string }>();
  vi.mocked(readDmPhoto).mockReturnValueOnce(read.promise);
  const view = render(<Chat id="previous" />);
  fireEvent.click(await screen.findByRole('button', { name: '查看照片' }));
  selectPhoto();
  fireEvent.click(screen.getByRole('button', { name: '傳送照片' }));
  expect(screen.getByText('照片私訊尚未開通')).toBeTruthy();
  expect(uploadDmPhoto).not.toHaveBeenCalled();
  const oldRead = vi.mocked(readDmPhoto).mock.lastCall![2];
  view.rerender(<Chat id="next" />);
  await screen.findByText('伺服器的訊息');
  expect(oldRead.aborted).toBe(true);
  await act(async () => {
    read.resolve({ url: 'https://old-private.test/secret', expiresAt: new Date(Date.now() + 60_000).toISOString() });
  });
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.queryByText('照片已傳送')).toBeNull();
  expect(screen.queryByText('照片私訊尚未開通')).toBeNull();
  expect(uploadDmPhoto).not.toHaveBeenCalled();
  expect(confirmDmPhoto).not.toHaveBeenCalled();
});

it('closes an expired photo and requests a fresh grant if the viewer opens it again', async () => {
  showPhotoMessage();
  render(<Chat id="previous" />);
  const button = await screen.findByRole('button', { name: '查看照片' });
  vi.useFakeTimers();
  try {
    vi.mocked(readDmPhoto).mockImplementation(async () => ({
      url: 'https://some-image.test/view', expiresAt: new Date(Date.now() + 60_000).toISOString(),
    }));
    await act(async () => fireEvent.click(button));
    expect(screen.getByRole('img', { name: '對話中的照片' })).toBeTruthy();
    act(() => vi.advanceTimersByTime(60_001));
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByText('檢視時間已結束，可以再次開啟。')).toBeTruthy();
    await act(async () => fireEvent.click(screen.getByRole('button', { name: '查看照片' })));
    expect(screen.getByRole('img', { name: '對話中的照片' })).toBeTruthy();
    expect(readDmPhoto).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it('retains a local photo through a stale connection and keeps showing it is not yet available', async () => {
  vi.mocked(newPrivateMessageId).mockReturnValue(photoId);
  render(<Chat id="previous" />);
  await screen.findByText('伺服器的訊息');
  selectPhoto();
  fireEvent.click(screen.getByRole('button', { name: '傳送照片' }));
  expect(screen.getByText('照片私訊尚未開通')).toBeTruthy();
  await screen.findByRole('button', { name: '重新傳送照片' });
  const [, , receive, fail] = vi.mocked(watchConversationContents).mock.lastCall!;
  act(() => fail('stale'));
  expect(screen.getByRole('img', { name: '待傳送照片預覽' })).toBeTruthy();
  expect(screen.getByText('照片私訊尚未開通')).toBeTruthy();
  act(() => receive(contents()));
  fireEvent.click(screen.getByRole('button', { name: '重新傳送照片' }));
  expect(screen.getByText('照片私訊尚未開通')).toBeTruthy();
  expect(screen.queryByText('照片已傳送')).toBeNull();
  expect(uploadDmPhoto).not.toHaveBeenCalled();
  expect(confirmDmPhoto).not.toHaveBeenCalled();
});

it('discards an unreadable local preview before upload and lets the user pick a replacement', async () => {
  render(<Chat />);
  await screen.findByText('伺服器的訊息');
  selectPhoto(false);
  expect((screen.getByRole('button', { name: '讀取照片中…' }) as HTMLButtonElement).disabled).toBe(true);
  fireEvent.error(screen.getByRole('img', { name: '待傳送照片預覽' }));
  expect(screen.getByRole('alert').textContent).toContain('無法讀取這張照片');
  expect(screen.queryByRole('img')).toBeNull();
  expect(screen.getByRole('button', { name: '加入照片' })).toBeTruthy();
  expect(uploadDmPhoto).not.toHaveBeenCalled();
  selectPhoto();
  expect((screen.getByRole('button', { name: '傳送照片' }) as HTMLButtonElement).disabled).toBe(false);
});

it('closes a visible photo on pagehide and ignores old reads after hiding and reopening the tab', async () => {
  showPhotoMessage();
  const visibility = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  const first = deferred<{ url: string; expiresAt: string }>();
  const second = deferred<{ url: string; expiresAt: string }>();
  const grant = { url: 'https://image.test/private', expiresAt: new Date(Date.now() + 60_000).toISOString() };
  vi.mocked(readDmPhoto).mockResolvedValueOnce(grant).mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
  try {
    render(<Chat id="previous" />);
    fireEvent.click(await screen.findByRole('button', { name: '查看照片' }));
    const displayed = await screen.findByRole('img', { name: '對話中的照片' });
    act(() => window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true })));
    expect(displayed.getAttribute('src')).toBeNull();
    expect(screen.queryByRole('img')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: '查看照片' }));
    const oldSignal = vi.mocked(readDmPhoto).mock.lastCall![2];
    visibility.mockReturnValue(true);
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    expect(oldSignal.aborted).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: '查看照片' }));
    expect(readDmPhoto).toHaveBeenCalledTimes(2);
    visibility.mockReturnValue(false);
    act(() => document.dispatchEvent(new Event('visibilitychange')));
    fireEvent.click(screen.getByRole('button', { name: '查看照片' }));
    const newSignal = vi.mocked(readDmPhoto).mock.lastCall![2];
    await act(async () => first.resolve(grant));
    expect(screen.queryByRole('img')).toBeNull();
    expect(screen.getByRole('button', { name: '正在開啟…' })).toBeTruthy();
    act(() => window.dispatchEvent(new Event('pagehide')));
    expect(newSignal.aborted).toBe(true);
    await act(async () => second.resolve(grant));
    expect(screen.queryByRole('img')).toBeNull();
  } finally {
    visibility.mockRestore();
  }
});

it.each([undefined, true, false])('routes UI text sends through the member flow only for established conversations (exists=%s)', async (exists) => {
  const prepared = exists === undefined ? undefined : {
    conversationId: 'dm_pu_alice_bob', peerUid: 'bob', peerName: null, exists,
  };
  // An existing thread may be returned by prepare's fallback after the peer transfers schools.
  render(<Chat id="dm_pu_alice_bob" prepared={prepared} />);
  await screen.findByText('伺服器的訊息');
  fireEvent.change(screen.getByLabelText('訊息內容'), { target: { value: '繼續對話' } });
  fireEvent.click(screen.getByRole('button', { name: '傳送訊息' }));
  await waitFor(() => expect((screen.getByLabelText('訊息內容') as HTMLTextAreaElement).value).toBe(''));
  if (exists === false) {
    expect(sendPreparedPrivateMessage).toHaveBeenCalledWith(
      { uid: 'alice', schoolId: 'pu' }, prepared, 'request-id', '繼續對話', expect.any(AbortSignal),
    );
    expect(sendPrivateMessage).not.toHaveBeenCalled();
  } else {
    expect(sendPrivateMessage).toHaveBeenCalledWith(
      { uid: 'alice', schoolId: 'pu' }, 'dm_pu_alice_bob', 'request-id', '繼續對話',
    );
    expect(sendPreparedPrivateMessage).not.toHaveBeenCalled();
  }
});

it('reconnects the school account to the same notified conversation and campus', async () => {
  account.user = null;
  window.history.replaceState(null, '', '/dms/thread-7?campus=ntu&schoolId=ntu&unrelated=old');
  try {
    await act(async () => {
      render(<DmChatPage params={Promise.resolve({ conversationId: 'thread-7' })} />);
    });
    const login = new URL(screen.getByRole('link', { name: '連結 TronClass' }).getAttribute('href')!, window.location.origin);
    expect(login.searchParams.get('reconnect')).toBe('school');
    expect(login.searchParams.get('campus')).toBe('ntu');
    expect(login.searchParams.get('returnUrl')).toBe('/dms/thread-7?schoolId=ntu&campus=ntu');
    expect(watchConversationContents).not.toHaveBeenCalled();
  } finally {
    window.history.replaceState(null, '', '/');
  }
});

it.each(['all', 'unread'] as const)(
  'opens the %s shortcut without stale search filters and restores normal persistence after editing',
  async (view) => {
    const key = 'campus-one:notification-filters:alice:pu';
    const saved = JSON.stringify({ q: '舊搜尋', category: 'campus', onlyUnread: false });
    sessionStorage.setItem(key, saved);
    window.history.replaceState(null, '', `/messages?campus=pu&view=${view}#feed`);
    vi.mocked(watchAccountNotifications).mockImplementation((_session, receive) => {
      const data = notifications();
      data.notifications[1].read = true;
      receive(data);
      return vi.fn();
    });
    try {
      const page = render(<MessagesPage />);
      await screen.findByText('成績已公布');
      expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('');
      expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(view === 'unread');
      expect(!!screen.queryByText('請假待確認')).toBe(view === 'all');
      expect(sessionStorage.getItem(key)).toBe(saved);
      fireEvent.change(screen.getByRole('searchbox'), { target: { value: '成績' } });
      expect(window.location.search + window.location.hash).toBe('?campus=pu#feed');
      page.unmount();
      render(<MessagesPage />);
      await screen.findByText('成績已公布');
      expect((screen.getByRole('searchbox') as HTMLInputElement).value).toBe('成績');
      expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(view === 'unread');
      expect(screen.queryByText('請假待確認')).toBeNull();
    } finally {
      window.history.replaceState(null, '', '/');
    }
  },
);

it('opens only the verified campus inbox and preserves unread intent through school sign-in', async () => {
  window.history.replaceState(null, '', '/messages?campus=ntu&view=unread&q=private');
  try {
    account.user = null;
    const page = render(<MessagesPage />);
    const login = new URL(
      screen.getByRole('link', { name: '使用校內收件匣' }).getAttribute('href')!,
      window.location.origin,
    );
    expect(login.searchParams.get('returnUrl')).toBe('/messages?view=unread&inbox=school&campus=ntu');
    account.user = { uid: 'alice' };
    page.rerender(<MessagesPage />);
    await screen.findByText('通知屬於其他學校');
    expect(watchAccountNotifications).not.toHaveBeenCalled();
    const own = screen.getByRole('link', { name: '查看靜宜大學的通知' }).getAttribute('href')!;
    window.history.replaceState(null, '', own);
    page.rerender(<MessagesPage />);
    await screen.findByText('成績已公布');
    expect((screen.getByRole('checkbox') as HTMLInputElement).checked).toBe(true);
    expect(watchAccountNotifications).toHaveBeenCalledWith(
      { uid: 'alice', schoolId: 'pu' },
      expect.any(Function),
      expect.any(Function),
    );
  } finally {
    window.history.replaceState(null, '', '/');
  }
});

it('an explicit school inbox does not fall back to a signed-in platform account or read school data before school login', () => {
  const originalUrl = window.location.pathname + window.location.search;
  account.user = null;
  platformAccount.session = { context: 'platform-only' };
  window.history.replaceState(null, '', '/dms?inbox=school&campus=pu');
  try {
    render(<DmsListPage />);
    expect(screen.queryByTestId('platform-inbox')).toBeNull();
    const link = new URL(screen.getByRole('link', { name: '連結 TronClass' }).getAttribute('href')!, window.location.origin);
    expect(link.searchParams.get('returnUrl')).toBe('/dms?inbox=school&campus=pu');
    expect(watchMessagingSession).not.toHaveBeenCalled();
    expect(watchPrivateConversations).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: '查看平台收件匣' }).getAttribute('href')).toBe('/dms?inbox=platform&campus=pu');
  } finally { window.history.replaceState(null, '', originalUrl); }
});

it('opens the current campus for community, new and existing conversations without forwarding private parameters', async () => {
  window.history.replaceState(null, '', '/dms?campus=pu&peer=secret&token=secret');
  try {
    render(<DmsListPage />);
    await screen.findByText('真實目錄姓名');
    expect(screen.getByRole('link', { name: '建立對話' }).getAttribute('href')).toBe('/dms/new?campus=pu');
    expect(screen.getByRole('link', { name: '返回交流' }).getAttribute('href')).toBe('/community?campus=pu');
    expect(screen.getByRole('link', { name: /真實目錄姓名/ }).getAttribute('href')).toBe(
      '/dms/opaque_conversation_id_with_underscores?campus=pu',
    );
  } finally {
    window.history.replaceState(null, '', '/');
  }
});

it('adds an editable quotation to the current draft without sending or discarding it', async () => {
  render(<Chat />);
  await screen.findByText('伺服器的訊息');
  const text = screen.getByLabelText('訊息內容');
  fireEvent.change(text, { target: { value: '先前的草稿' } });
  fireEvent.click(screen.getByLabelText(/訊息操作/));
  fireEvent.click(screen.getByRole('button', { name: '回覆' }));
  expect(document.activeElement).toBe(text);
  expect(text).toHaveProperty('value', '「伺服器的訊息」\n先前的草稿');
  expect(sendPrivateMessage).not.toHaveBeenCalled();
  fireEvent.change(text, { target: { value: '文'.repeat(4000) } });
  fireEvent.click(screen.getByRole('button', { name: '回覆' }));
  expect(text).toHaveProperty('value', '文'.repeat(4000));
  expect(screen.getByRole('alert').textContent).toContain('4,000');
  expect(sendPrivateMessage).not.toHaveBeenCalled();
});

it('keeps course links scoped and never makes external, injected, or recalled content actionable', async () => {
  const rows = [
    '/course/abc#assignment-week2',
    'https://other.test/course/abc',
    '/course/abc?redirect=https://other.test',
    '/course/abc#assignment-..',
    '/course/abc#assignment-hidden',
  ];
  vi.mocked(watchConversationContents).mockImplementationOnce((_session, _id, receive) => {
    const feed = contents();
    receive({
      ...feed,
      messages: rows.map((content, index) => ({
        ...feed.messages[0], id: String(index), content, recalled: index === 4,
      })),
    });
    return vi.fn();
  });
  window.history.replaceState(null, '', '/dms/chat?campus=pu&peer=private');
  try {
    render(<Chat />);
    const link = await screen.findByRole('link', { name: '查看課程' });
    expect(link.getAttribute('href')).toBe('/course/abc?campus=pu#assignment-week2');
    expect(screen.queryByText(rows[4])).toBeNull();
    expect(screen.getByText('訊息已收回')).toBeTruthy();
  } finally {
    window.history.replaceState(null, '', '/');
  }
});

it('groups notifications at Taipei midnight and keeps fast and detailed filters in sync', async () => {
  const now = Date.parse('2026-12-11T16:30:00Z');
  const mock = vi.spyOn(Date, 'now').mockReturnValue(now);
  try {
    vi.mocked(watchAccountNotifications).mockImplementationOnce((_session, receive) => {
      const data = notifications();
      data.notifications[0].createdAt = '2026-12-11T16:01:00Z';
      data.notifications[1].createdAt = '2026-12-11T15:59:00Z';
      receive(data);
      return vi.fn();
    });
    render(<MessagesPage />);
    await screen.findByText('今天');
    expect(screen.getByText('昨天')).toBeTruthy();
    expect(screen.getByText(/00:01$/)).toBeTruthy();
    expect(screen.getByText(/23:59$/)).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: '課務' }));
    expect(screen.getByText('成績已公布')).toBeTruthy();
    expect(screen.queryByText('請假待確認')).toBeNull();
    expect(screen.queryByText('昨天')).toBeNull();
    fireEvent.click(screen.getByRole('tab', { name: '生活' }));
    expect(screen.queryByText('成績已公布')).toBeNull();
    expect(screen.getByText('請假待確認')).toBeTruthy();
    // The 課務/生活 segments stay independent of the detailed type filter.
    expect(screen.getByRole('combobox', { name: '通知類型' })).toHaveProperty('value', 'all');
    fireEvent.click(screen.getByRole('tab', { name: '全部' }));
    expect(screen.getByText('今天')).toBeTruthy();
    expect(screen.getByText('昨天')).toBeTruthy();
  } finally {
    mock.mockRestore();
  }
});

it('only confirms marking a notification as read after the matching feed updates', async () => {
  render(<MessagesPage />);
  await screen.findByText('成績已公布');
  const publish = vi.mocked(watchAccountNotifications).mock.lastCall![1];
  await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: '標記已讀' })[0]); });
  expect(screen.queryByText('通知已標為已讀')).toBeNull();
  const updated = notifications();
  updated.notifications[0].read = true;
  act(() => publish(updated));
  expect(screen.getByText('通知已標為已讀')).toBeTruthy();
});

it('keeps loaded notifications during history loading and clears old results when the account changes', async () => {
  const expand = vi.fn();
  vi.mocked(watchAccountNotifications).mockImplementationOnce((_session, receive) => {
    receive({ ...notifications(), loadEarlier: expand });
    return () => {};
  });
  const page = render(<MessagesPage />);
  await screen.findByText('成績已公布');
  const publish = vi.mocked(watchAccountNotifications).mock.lastCall![1];
  fireEvent.click(screen.getByRole('button', { name: '載入更早通知' }));
  expect(expand).toHaveBeenCalledTimes(1);
  act(() => publish({ ...notifications(), loadingEarlier: true }));
  expect(screen.getByText('正在載入更早通知…')).toBeTruthy();
  expect(screen.getByText('成績已公布')).toBeTruthy();
  expect(screen.queryByRole('button', { name: '載入更早通知' })).toBeNull();
  account.user = null;
  page.rerender(<MessagesPage />);
  act(() => publish(notifications()));
  expect(screen.queryByText('成績已公布')).toBeNull();
});

it('retries only the original loaded unread set without marking a newer arrival or hiding partial success', async () => {
  vi.mocked(markLoadedNotificationsRead).mockRejectedValueOnce(new Error('unavailable'));
  render(<MessagesPage />);
  await screen.findByText('成績已公布');
  const publish = vi.mocked(watchAccountNotifications).mock.lastCall![1];
  fireEvent.click(screen.getByRole('button', { name: '將已載入的通知全部標為已讀' }));
  await screen.findByText('全部已讀同步失敗，請確認連線後重試。');
  const next = notifications();
  next.notifications[0].read = true;
  next.notifications.push({ ...next.notifications[1], id: 'new', title: '新通知' });
  act(() => publish(next));
  fireEvent.click(screen.getByRole('button', { name: '重試全部已讀' }));
  await screen.findByText('已同步這次選取的 1 則通知。');
  expect(vi.mocked(markLoadedNotificationsRead).mock.lastCall![1].map((row) => row.id)).toEqual(['n-2']);
  expect(screen.getByText('新通知')).toBeTruthy();
});

it('flags a leave notification without its request ID as missing a destination', async () => {
  render(<MessagesPage />);
  await screen.findByText('請假待確認');
  expect(screen.getAllByText('通知缺少目的地資料')).toHaveLength(1);
});

function noticedInsight(kind: string, id: string, title: string, extra: Record<string, unknown> = {}) {
  const now = Date.now();
  return {
    id, kind, stage: 1, level: 'now', score: 1, title, body: '', reason: '', signalIds: [], href: '/timetable',
    ask: null, when: null, validUntil: now + 3_600_000, standing: true, state: 'new', firstAt: now - 60_000,
    raisedAt: now - 60_000, snoozedUntil: null, closedAt: null, ...extra,
  };
}

it('lists what this device noticed and nuni replies beside the account inbox', async () => {
  recordAssistantReply({ owner: 'school:alice' }, {
    conversationId: 'c1', title: '明天要交什麼', body: '明天要交兩份作業', href: '/ai-assistant', at: Date.now(),
  });
  const markSeen = vi.fn();
  const perception = {
    active: [
      noticedInsight('class_soon', 'class:1', '10 分鐘後上課：資料結構'),
      noticedInsight('morning_brief', 'brief:1', '今天的重點'),
    ],
    markSeen,
    open: vi.fn(),
  } as unknown as AgentPerceptionValue;
  render(
    <AgentPerceptionContext.Provider value={perception}>
      <MessagesPage />
    </AgentPerceptionContext.Provider>,
  );
  await screen.findByText('成績已公布');
  expect(screen.getByText('10 分鐘後上課：資料結構')).toBeTruthy();
  expect(screen.getByText('明天要交什麼')).toBeTruthy();
  expect(screen.getByText('明天要交兩份作業')).toBeTruthy();
  expect(screen.queryByText('今天的重點')).toBeNull();

  fireEvent.click(screen.getByRole('tab', { name: '課務' }));
  expect(screen.getByText('10 分鐘後上課：資料結構')).toBeTruthy();
  expect(screen.queryByText('明天要交什麼')).toBeNull();
  fireEvent.click(screen.getByRole('tab', { name: '全部' }));

  const classCard = screen.getByText('10 分鐘後上課：資料結構').closest('article')!;
  fireEvent.click(within(classCard).getByRole('button', { name: '標記已讀' }));
  expect(markSeen).toHaveBeenCalledWith(['class:1']);

  const replyCard = screen.getByText('明天要交什麼').closest('article')!;
  fireEvent.click(within(replyCard).getByRole('button', { name: '標記已讀' }));
  await waitFor(() => expect(within(replyCard).queryByRole('button', { name: '標記已讀' })).toBeNull());
  expect(readAssistantReplyNotices({ owner: 'school:alice' })[0].read).toBe(true);
});

it('shows device notices above the platform inbox for platform-only accounts', async () => {
  account.user = null;
  platformAccount.session = { context: 'ctx-1' };
  const perception = {
    active: [noticedInsight('deadline', 'deadline:1', '今天 23:59 截止：報告')],
    markSeen: vi.fn(),
    open: vi.fn(),
  } as unknown as AgentPerceptionValue;
  render(
    <AgentPerceptionContext.Provider value={perception}>
      <MessagesPage />
    </AgentPerceptionContext.Provider>,
  );
  expect(await screen.findByText('今天 23:59 截止：報告')).toBeTruthy();
  expect(screen.getByTestId('platform-inbox').textContent).toBe('平台通知');
});

it('lists open coursework the device read, even work overdue for weeks, and remembers it was read', async () => {
  localStorage.clear();
  const now = Date.now();
  const DAY = 86_400_000;
  const signals = [
    agentSignal({
      domain: 'coursework', key: 'talk5', kind: 'assignment', title: '演講五(11/05)心得', context: '通識講座',
      href: '/school-lms', state: 'open', dueAt: now - 38 * DAY,
    }),
    agentSignal({
      domain: 'coursework', key: 'quiz', kind: 'quiz', title: '小考', context: '資料結構',
      href: '/school-lms', state: 'open', dueAt: now + 2 * 3_600_000,
    }),
  ].filter((signal): signal is AgentSignal => !!signal);
  const world = buildAgentWorld({
    schoolId: 'pu', now, parts: [{ domain: 'coursework', status: 'ready', checkedAt: now, signals }],
  });
  const perception = {
    enabled: true,
    now,
    state: { world },
    // The quiz due in two hours is already raised; its own row speaks for it.
    active: [noticedInsight('deadline', 'deadline:coursework:quiz', '2 小時後截止：小考', { signalIds: ['coursework:quiz'] })],
    markSeen: vi.fn(),
    open: vi.fn(),
  } as unknown as AgentPerceptionValue;
  render(
    <AgentPerceptionContext.Provider value={perception}>
      <MessagesPage />
    </AgentPerceptionContext.Provider>,
  );
  await screen.findByText('成績已公布');
  fireEvent.click(screen.getByRole('tab', { name: '課務' }));
  const card = screen.getByText('已過截止：演講五(11/05)心得').closest('article')!;
  expect(screen.getAllByText(/小考/)).toHaveLength(1);
  fireEvent.click(within(card).getByRole('button', { name: '標記已讀' }));
  await waitFor(() => expect(within(card).queryByRole('button', { name: '標記已讀' })).toBeNull());
  expect([...readCourseworkNoticesRead({ owner: 'school:alice' })]).toEqual(['coursework:talk5:overdue']);
});

it('leaves coursework out while the user has the attention layer switched off', async () => {
  const now = Date.now();
  const signal = agentSignal({
    domain: 'coursework', key: 'talk5', kind: 'assignment', title: '演講五心得', state: 'open', dueAt: now - 86_400_000,
  })!;
  const perception = {
    enabled: false,
    now,
    state: { world: buildAgentWorld({ schoolId: 'pu', now, parts: [{ domain: 'coursework', status: 'ready', signals: [signal] }] }) },
    active: [],
    markSeen: vi.fn(),
    open: vi.fn(),
  } as unknown as AgentPerceptionValue;
  render(
    <AgentPerceptionContext.Provider value={perception}>
      <MessagesPage />
    </AgentPerceptionContext.Provider>,
  );
  await screen.findByText('成績已公布');
  expect(screen.queryByText('已過截止：演講五心得')).toBeNull();
});
