import React from 'react';
import { act, fireEvent, render, waitFor } from '@testing-library/react-native';
import NotificationsAiFirstScreen from '../screens/NotificationsAiFirstScreen';
import { applyNotificationDestination } from '../utils/applyNotificationDestination';
import { rootNavigateAssistant, rootNavigateNested } from '../app/rootNavigation';
import { AgentPerceptionContext } from '../state/agentPerceptionContext';
import {
  readAssistantReplyNotices,
  recordAssistantReply,
  resetAssistantReplyNoticesForTests,
} from '../services/assistantReplyNotices';

const mockAuth = {
  user: { uid: 'alice' } as { uid: string } | null,
  profile: { role: 'student' as const, schoolId: 'pu', uid: 'alice' },
};
let mockFocus: (() => void) | undefined;
let mockBlur: (() => void) | undefined;
const mockNavigate = { navigate: jest.fn(), goBack: jest.fn() };
const mockNotifs = {
  notifications: [] as Array<Record<string, unknown>>,
  unreadCount: 0,
  unreadScope: 'loaded' as const,
  loading: false,
  loadingMore: false,
  hasMore: false,
  error: null as string | null,
  markAsRead: jest.fn(async () => true),
  markAllAsRead: jest.fn(async () => true),
  loadMore: jest.fn(async () => undefined),
  reload: jest.fn(),
};

jest.mock('../state/auth', () => ({
  useAuth: () => mockAuth,
}));
jest.mock('../state/notifications', () => ({
  useNotifications: () => mockNotifs,
}));
jest.mock('../app/rootNavigation', () => ({
  rootNavigateNested: jest.fn(),
  rootNavigateNested2: jest.fn(),
  rootNavigateAssistant: jest.fn(),
}));
jest.mock('../utils/applyNotificationDestination', () => ({
  applyNotificationDestination: jest.fn(() => true),
}));
jest.mock('@react-navigation/native', () => ({
  useNavigation: () => mockNavigate,
  useFocusEffect: (callback: () => () => void) => {
    const React = require('react');
    React.useEffect(() => {
      mockFocus = () => {
        mockBlur = callback();
      };
      mockFocus();
      return mockBlur;
    }, [callback]);
  },
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((yes) => {
    resolve = yes;
  });
  return { promise, resolve };
}

function openFilters(view: ReturnType<typeof render>) {
  fireEvent.press(view.getByRole('button', { name: '篩選通知' }));
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth.user = { uid: 'alice' };
  mockAuth.profile = { role: 'student', schoolId: 'pu', uid: 'alice' };
  mockNotifs.notifications = [];
  mockNotifs.unreadCount = 0;
  mockNotifs.hasMore = false;
  mockNotifs.loading = false;
  mockNotifs.error = null;
  mockNotifs.markAsRead.mockResolvedValue(true);
  mockNotifs.markAllAsRead.mockResolvedValue(true);
  jest.mocked(applyNotificationDestination).mockReturnValue(true);
  resetAssistantReplyNoticesForTests();
});

test('does not render hardcoded sample notifications when the inbox is empty', () => {
  const view = render(<NotificationsAiFirstScreen />);
  expect(view.getByText('目前沒有通知')).toBeTruthy();
  expect(view.queryByText('有新的作業、成績或系統訊息時會顯示在這裡。')).toBeNull();
  expect(view.queryByText('顯示這組帳號已載入的通知')).toBeNull();
});

test('segments split 課務 and 生活, group by Taipei day and open notification settings', () => {
  jest.useFakeTimers({
    now: new Date('2026-12-11T06:00:00.000Z'),
    doNotFake: ['nextTick', 'setImmediate'],
  });
  try {
    mockNotifs.notifications = [
      {
        id: 'c',
        type: 'assignment',
        title: '期末專題報告',
        read: false,
        createdAt: '2026-12-11T02:42:00.000Z',
        data: { courseName: '資料庫系統', submitted: false },
      },
      {
        id: 'o',
        type: 'order',
        title: '餐點可以取餐',
        read: false,
        createdAt: '2026-12-10T10:25:00.000Z',
        data: { shopName: '學餐', status: 'ready' },
      },
      {
        id: 's',
        type: 'system',
        title: '系統維護',
        read: true,
        createdAt: '2026-12-08T01:00:00.000Z',
      },
    ];
    mockNotifs.unreadCount = 2;
    const view = render(<NotificationsAiFirstScreen />);
    expect(view.getByText('今天')).toBeTruthy();
    expect(view.getByText('昨天')).toBeTruthy();
    expect(view.getByText('12/8')).toBeTruthy();
    expect(view.getByText('資料庫系統 · 10:42')).toBeTruthy();
    expect(view.getByText('學餐 · 12/10 18:25')).toBeTruthy();
    expect(view.getByText('待繳交')).toBeTruthy();
    expect(view.getByText('待取餐')).toBeTruthy();
    fireEvent.press(view.getByRole('tab', { name: '課務' }));
    expect(view.getByText('期末專題報告')).toBeTruthy();
    expect(view.queryByText('餐點可以取餐')).toBeNull();
    expect(view.queryByText('系統維護')).toBeNull();
    fireEvent.press(view.getByRole('tab', { name: '生活' }));
    expect(view.getByText('餐點可以取餐')).toBeTruthy();
    expect(view.queryByText('期末專題報告')).toBeNull();
    fireEvent.press(view.getByRole('button', { name: '通知設定' }));
    expect(mockNavigate.navigate).not.toHaveBeenCalledWith('NotificationSettings');
    expect(require('../app/rootNavigation').rootNavigateNested).toHaveBeenCalledWith(
      '我的',
      'NotificationSettings',
    );
  } finally {
    jest.useRealTimers();
  }
});

test('read error shows the Figma copy and retries', () => {
  mockNotifs.error = 'network';
  const view = render(<NotificationsAiFirstScreen />);
  expect(view.getByText('通知讀取失敗')).toBeTruthy();
  fireEvent.press(view.getByRole('button', { name: '重新讀取通知' }));
  expect(mockNotifs.reload).toHaveBeenCalled();
});

test('opens an assignment notification with its ids instead of a class feed', async () => {
  mockNotifs.notifications = [
    {
      id: 'n1',
      type: 'assignment',
      title: '期末報告截止',
      body: '請於週五前繳交',
      read: false,
      createdAt: '2026-10-19T02:00:00.000Z',
      data: { groupId: 'course-a', assignmentId: 'homework-a', groupName: '資料結構' },
    },
  ];
  mockNotifs.unreadCount = 1;
  const view = render(<NotificationsAiFirstScreen />);
  fireEvent.press(view.getByText('期末報告截止'));
  await waitFor(() => expect(mockNotifs.markAsRead).toHaveBeenCalledWith('n1'));
  expect(applyNotificationDestination).toHaveBeenCalledWith(
    expect.objectContaining({
      ok: true,
      mode: 'inboxTask',
      task: expect.objectContaining({
        kind: 'assignment',
        groupId: 'course-a',
        assignmentId: 'homework-a',
      }),
    }),
    expect.objectContaining({ role: 'student' }),
  );
});

test('opens message / event / announcement without inventing destinations', async () => {
  mockNotifs.notifications = [
    {
      id: 'm1',
      type: 'message',
      title: '新訊息',
      body: '你好',
      read: false,
      data: { peerId: 'peer-9' },
    },
  ];
  mockNotifs.unreadCount = 1;
  const view = render(<NotificationsAiFirstScreen />);
  fireEvent.press(view.getByText('新訊息'));
  await waitFor(() => expect(mockNotifs.markAsRead).toHaveBeenCalledWith('m1'));
  expect(applyNotificationDestination).toHaveBeenCalledWith(
    expect.objectContaining({
      ok: true,
      mode: 'nested',
      screen: 'Chat',
      params: { kind: 'dm', peerId: 'peer-9' },
    }),
    expect.any(Object),
  );
});

test('markAsRead false keeps unread and opens content with retry', async () => {
  mockNotifs.markAsRead.mockResolvedValue(false);
  mockNotifs.notifications = [
    {
      id: 'n-fail',
      type: 'message',
      title: '讀取會失敗',
      body: '',
      read: false,
      data: { peerId: 'peer-1' },
    },
  ];
  mockNotifs.unreadCount = 1;
  const view = render(<NotificationsAiFirstScreen />);
  fireEvent.press(view.getByText('讀取會失敗'));
  await waitFor(() => expect(view.getByText(/已讀狀態尚未同步/)).toBeTruthy());
  expect(view.getByText('未讀')).toBeTruthy();
  expect(applyNotificationDestination).toHaveBeenCalledTimes(1);
  fireEvent.press(view.getByLabelText(/^重試已讀同步：/));
  await waitFor(() => expect(mockNotifs.markAsRead).toHaveBeenCalledTimes(2));
  expect(applyNotificationDestination).toHaveBeenCalledTimes(1);
});

test('manual mark-read failure preserves explanation and unread notice', async () => {
  mockNotifs.notifications = [
    {
      id: 'bad',
      type: 'announcement',
      title: '殘缺公告',
      body: '缺少編號',
      read: false,
      data: {},
    },
  ];
  mockNotifs.unreadCount = 1;
  const view = render(<NotificationsAiFirstScreen />);
  fireEvent.press(view.getByText('殘缺公告'));
  await waitFor(() => expect(view.getByText(/缺少可用的公告編號/)).toBeTruthy());
  mockNotifs.markAsRead.mockResolvedValueOnce(false);
  fireEvent.press(view.getByText('標成已讀'));
  await waitFor(() => expect(view.getByText(/標為已讀失敗/)).toBeTruthy());
  expect(view.getByText(/缺少可用的公告編號/)).toBeTruthy();
  expect(view.getByText('標成已讀')).toBeTruthy();
});

test.each([true, false])(
  'deferred mark-read %s after account switch ignores the old result',
  async (result) => {
    const pending = deferred<boolean>();
    mockNotifs.markAsRead.mockReturnValueOnce(pending.promise);
    mockNotifs.notifications = [
      {
        id: 'm1',
        type: 'message',
        title: '跨帳號通知',
        body: '',
        read: false,
        data: { peerId: 'peer-9' },
      },
    ];
    mockNotifs.unreadCount = 1;
    const view = render(<NotificationsAiFirstScreen />);
    fireEvent.press(view.getByText('跨帳號通知'));
    mockAuth.user = { uid: 'bob' };
    mockAuth.profile = { role: 'teacher', schoolId: 'nthu', uid: 'bob' };
    view.rerender(<NotificationsAiFirstScreen />);
    await act(async () => pending.resolve(result));
    expect(view.queryByText(/已讀狀態尚未同步/)).toBeNull();
    await waitFor(() => expect(mockNotifs.markAsRead).toHaveBeenCalledWith('m1'));
    expect(applyNotificationDestination).not.toHaveBeenCalled();
  },
);

test('school mismatch on grade notice keeps unread without opening homework', async () => {
  mockNotifs.notifications = [
    {
      id: 'g1',
      type: 'grade',
      title: '成績已公布',
      body: '資料庫 A',
      read: false,
      data: { type: 'grade', gradeId: 'grade-9', schoolId: 'nthu', channel: 'grades' },
    },
  ];
  mockNotifs.unreadCount = 1;
  const view = render(<NotificationsAiFirstScreen />);
  fireEvent.press(view.getByText('成績已公布'));
  await waitFor(() => expect(view.getByText('通知屬於其他學校')).toBeTruthy());
  expect(view.getByText(/請切換到對應學校後再開啟/)).toBeTruthy();
  expect(mockNotifs.markAsRead).not.toHaveBeenCalled();
  expect(applyNotificationDestination).not.toHaveBeenCalled();
});

test('unknown type opens notification center and marks read', async () => {
  mockNotifs.notifications = [
    {
      id: 'lib1',
      type: 'library_due',
      title: '圖書館催還',
      body: '請盡快還書',
      read: false,
      data: {},
    },
  ];
  mockNotifs.unreadCount = 1;
  const view = render(<NotificationsAiFirstScreen />);
  fireEvent.press(view.getByText('圖書館催還'));
  await waitFor(() => expect(mockNotifs.markAsRead).toHaveBeenCalledWith('lib1'));
  expect(applyNotificationDestination).toHaveBeenCalled();
  expect(view.queryByText(/尚不支援開啟/)).toBeNull();
});

test('opens only the signed-in subscription page from an older menu notice', async () => {
  mockNotifs.notifications = [
    {
      id: 'menu',
      type: 'menu_subscription',
      title: '午餐菜單',
      read: false,
      data: { cafeteriaId: 'a', meal: 'lunch' },
    },
  ];
  const view = render(<NotificationsAiFirstScreen />);
  fireEvent.press(view.getByText('午餐菜單'));
  await waitFor(() =>
    expect(applyNotificationDestination).toHaveBeenCalledWith(
      {
        ok: true,
        mode: 'nested',
        tab: '校園',
        screen: 'MenuSubscription',
        summary: '查看我的菜單訂閱',
      },
      expect.objectContaining({ role: 'student' }),
    ),
  );
  expect(mockNotifs.markAsRead).toHaveBeenCalledWith('menu');
});

test('malformed destinations keep unread and offer explicit mark-read', async () => {
  mockNotifs.notifications = [
    {
      id: 'bad',
      type: 'announcement',
      title: '格式錯誤公告',
      body: '編號無效',
      read: false,
      data: { announcementId: '../evil' },
    },
  ];
  mockNotifs.unreadCount = 1;
  const view = render(<NotificationsAiFirstScreen />);
  fireEvent.press(view.getByText('格式錯誤公告'));
  await waitFor(() => expect(view.getByText(/格式無效/)).toBeTruthy());
  expect(mockNotifs.markAsRead).not.toHaveBeenCalled();
  fireEvent.press(view.getByText('標成已讀'));
  await waitFor(() => expect(mockNotifs.markAsRead).toHaveBeenCalledWith('bad'));
});

test('loads earlier pages when hasMore and surfaces loaded unread scope', async () => {
  mockNotifs.notifications = [
    {
      id: 'n1',
      type: 'system',
      title: '系統',
      body: '',
      read: true,
      data: {},
    },
  ];
  mockNotifs.hasMore = true;
  mockNotifs.unreadCount = 0;
  const view = render(<NotificationsAiFirstScreen />);
  expect(view.queryByText(/則已載入/)).toBeNull();
  expect(view.queryByText(/只含已載入的通知/)).toBeNull();
  expect(view.queryByText('顯示這組帳號已載入的通知')).toBeNull();
  fireEvent.press(view.getByText('載入更早通知'));
  await waitFor(() => expect(mockNotifs.loadMore).toHaveBeenCalled());
});

for (const outcome of ['false', 'throw'] as const) {
  test(`navigation ${outcome} reports failure without claiming unread sync succeeded`, async () => {
    mockNotifs.notifications = [
      { id: 'm1', type: 'message', title: '內容通知', read: false, data: { peerId: 'peer-1' } },
    ];
    mockNotifs.markAsRead.mockResolvedValue(false);
    jest.mocked(applyNotificationDestination).mockImplementation(() => {
      if (outcome === 'throw') throw new Error('navigation unavailable');
      return false;
    });
    const view = render(<NotificationsAiFirstScreen />);
    fireEvent.press(view.getByText('內容通知'));
    await waitFor(() => expect(view.getByText(/內容暫時打不開，已讀也尚未同步/)).toBeTruthy());
    expect(view.getByText('未讀')).toBeTruthy();
    expect(view.getByLabelText(/^重試已讀同步：/)).toBeTruthy();
  });
}

test('completion after leaving the screen does not open content', async () => {
  const pending = deferred<boolean>();
  mockNotifs.markAsRead.mockReturnValueOnce(pending.promise);
  mockNotifs.notifications = [
    { id: 'm1', type: 'message', title: '稍後完成', read: false, data: { peerId: 'peer-1' } },
  ];
  const view = render(<NotificationsAiFirstScreen />);
  fireEvent.press(view.getByText('稍後完成'));
  view.unmount();
  await act(async () => pending.resolve(false));
  expect(applyNotificationDestination).not.toHaveBeenCalled();
});

test('blur while still mounted ignores a late read failure', async () => {
  const pending = deferred<boolean>();
  mockNotifs.markAsRead.mockReturnValueOnce(pending.promise);
  mockNotifs.notifications = [
    { id: 'm1', type: 'message', title: '離開清單', read: false, data: { peerId: 'peer-1' } },
  ];
  const view = render(<NotificationsAiFirstScreen />);
  fireEvent.press(view.getByText('離開清單'));
  act(() => mockBlur?.());
  await act(async () => pending.resolve(false));
  expect(applyNotificationDestination).not.toHaveBeenCalled();
  expect(view.queryByText(/已讀狀態尚未同步/)).toBeNull();
});

test('pending optimistic read stays unread and ignores duplicate presses until confirmed', async () => {
  const pending = deferred<boolean>();
  mockNotifs.markAsRead.mockReturnValueOnce(pending.promise);
  mockNotifs.notifications = [
    { id: 'm1', type: 'message', title: '等待確認', read: false, data: { peerId: 'peer-1' } },
  ];
  mockNotifs.unreadCount = 1;
  const view = render(<NotificationsAiFirstScreen />);
  fireEvent.press(view.getByText('等待確認'));
  mockNotifs.notifications = [{ ...mockNotifs.notifications[0], read: true }];
  mockNotifs.unreadCount = 0;
  view.rerender(<NotificationsAiFirstScreen />);
  expect(view.getByText('未讀')).toBeTruthy();
  expect(view.queryByText(/則未讀/)).toBeNull();
  // The unread count (now on the filter chip) still counts the unconfirmed row.
  openFilters(view);
  expect(view.getByText('未讀（1）')).toBeTruthy();
  fireEvent.press(view.getByText('等待確認'));
  expect(mockNotifs.markAsRead).toHaveBeenCalledTimes(1);
  await act(async () => pending.resolve(true));
  expect(view.queryByText('未讀')).toBeNull();
  expect(applyNotificationDestination).toHaveBeenCalledTimes(1);
});

test('rejected read sync still opens content and lets the user retry', async () => {
  mockNotifs.markAsRead.mockRejectedValueOnce(new Error('offline'));
  mockNotifs.notifications = [
    { id: 'm1', type: 'message', title: '離線通知', read: false, data: { peerId: 'peer-1' } },
  ];
  const view = render(<NotificationsAiFirstScreen />);
  fireEvent.press(view.getByText('離線通知'));
  await waitFor(() => expect(view.getByLabelText(/^重試已讀同步：/)).toBeTruthy());
  expect(view.getByText('未讀')).toBeTruthy();
  expect(applyNotificationDestination).toHaveBeenCalledTimes(1);
  fireEvent.press(view.getByLabelText(/^重試已讀同步：/));
  await waitFor(() => expect(view.queryByLabelText(/^重試已讀同步：/)).toBeNull());
  expect(applyNotificationDestination).toHaveBeenCalledTimes(1);
});

function setupRows() {
  mockNotifs.notifications = ['A', 'B'].map((id) => ({
    id,
    title: `通知${id}`,
    type: 'message',
    read: false,
    data: { peerId: id },
  }));
  mockNotifs.unreadCount = 2;
}

test('blur then successful sync then refocus clears optimistic unread without navigation', async () => {
  setupRows();
  const pending = deferred<boolean>();
  mockNotifs.markAsRead.mockReturnValueOnce(pending.promise);
  const view = render(<NotificationsAiFirstScreen />);
  fireEvent.press(view.getByText('通知A'));
  mockNotifs.notifications[0] = { ...mockNotifs.notifications[0], read: true };
  mockNotifs.unreadCount = 1;
  view.rerender(<NotificationsAiFirstScreen />);
  expect(view.getByLabelText('正在同步已讀：通知A').props.accessibilityState).toEqual({
    busy: true,
    disabled: true,
  });
  expect(view.getAllByText('未讀')).toHaveLength(2);
  act(() => mockBlur?.());
  await act(async () => pending.resolve(true));
  act(() => mockFocus?.());
  expect(view.getAllByText('未讀')).toHaveLength(1);
  expect(view.queryByLabelText('正在同步已讀：通知A')).toBeNull();
  expect(applyNotificationDestination).not.toHaveBeenCalled();
});

test('refocus and press while optimistic write waits preserves original failure and retry', async () => {
  setupRows();
  const pending = deferred<boolean>();
  mockNotifs.markAsRead.mockReturnValueOnce(pending.promise);
  const view = render(<NotificationsAiFirstScreen />);
  fireEvent.press(view.getByText('通知A'));
  mockNotifs.notifications[0] = { ...mockNotifs.notifications[0], read: true };
  mockNotifs.unreadCount = 1;
  view.rerender(<NotificationsAiFirstScreen />);
  act(() => mockBlur?.());
  act(() => mockFocus?.());
  fireEvent.press(view.getByText('通知A'));
  expect(mockNotifs.markAsRead).toHaveBeenCalledTimes(1);
  expect(view.getAllByText('未讀')).toHaveLength(2);
  mockNotifs.notifications[0] = { ...mockNotifs.notifications[0], read: false };
  mockNotifs.unreadCount = 2;
  await act(async () => pending.resolve(false));
  expect(view.getByLabelText('重試已讀同步：通知A')).toBeTruthy();
  expect(applyNotificationDestination).not.toHaveBeenCalled();
  fireEvent.press(view.getByLabelText('重試已讀同步：通知A'));
  await waitFor(() => expect(view.queryByLabelText('重試已讀同步：通知A')).toBeNull());
  expect(mockNotifs.markAsRead).toHaveBeenCalledTimes(2);
});

test('single failure then all-read success clears that batch errors and unread masks', async () => {
  setupRows();
  mockNotifs.markAsRead.mockResolvedValueOnce(false);
  const batch = deferred<boolean>();
  mockNotifs.markAllAsRead.mockReturnValueOnce(batch.promise);
  const view = render(<NotificationsAiFirstScreen />);
  fireEvent.press(view.getByText('通知A'));
  await waitFor(() => expect(view.getByLabelText('重試已讀同步：通知A')).toBeTruthy());
  fireEvent.press(view.getByText('全部標為已讀'));
  mockNotifs.notifications = mockNotifs.notifications.map((row) => ({ ...row, read: true }));
  mockNotifs.unreadCount = 0;
  view.rerender(<NotificationsAiFirstScreen />);
  expect(view.getAllByText('未讀')).toHaveLength(2);
  await act(async () => batch.resolve(true));
  expect(view.queryByText('未讀')).toBeNull();
  expect(view.queryByText(/重試已讀同步/)).toBeNull();
  expect(view.queryByText(/已讀狀態尚未同步/)).toBeNull();
});

test('interleaved row completion keeps the other row failure and retry', async () => {
  setupRows();
  mockNotifs.markAsRead.mockResolvedValueOnce(false);
  const view = render(<NotificationsAiFirstScreen />);
  fireEvent.press(view.getByText('通知A'));
  await waitFor(() => expect(view.getByLabelText('重試已讀同步：通知A')).toBeTruthy());
  const retry = deferred<boolean>();
  const other = deferred<boolean>();
  mockNotifs.markAsRead.mockReturnValueOnce(retry.promise).mockReturnValueOnce(other.promise);
  fireEvent.press(view.getByLabelText('重試已讀同步：通知A'));
  fireEvent.press(view.getByText('通知B'));
  await act(async () => other.resolve(false));
  await act(async () => retry.resolve(true));
  expect(view.queryByLabelText('重試已讀同步：通知A')).toBeNull();
  expect(view.getByLabelText('重試已讀同步：通知B')).toBeTruthy();
  expect(view.getByText(/已讀狀態尚未同步/)).toBeTruthy();
});

for (const operation of ['single', 'batch'] as const) {
  test.each([true, false])(
    `${operation} completion %s from a previous login preserves confirmed reads after returning`,
    async (result) => {
      setupRows();
      const pending = deferred<boolean>();
      const write = operation === 'single' ? mockNotifs.markAsRead : mockNotifs.markAllAsRead;
      write.mockReturnValueOnce(pending.promise);
      const view = render(<NotificationsAiFirstScreen />);
      fireEvent.press(view.getByText(operation === 'single' ? '通知A' : '全部標為已讀'));
      mockAuth.user = { uid: 'bob' };
      view.rerender(<NotificationsAiFirstScreen />);
      mockAuth.user = { uid: 'alice' };
      mockNotifs.notifications = mockNotifs.notifications.map((row) => ({ ...row, read: true }));
      mockNotifs.unreadCount = 0;
      view.rerender(<NotificationsAiFirstScreen />);
      expect(view.queryByText('未讀')).toBeNull();
      expect(view.queryByLabelText('正在同步已讀：通知A')).toBeNull();
      await act(async () => pending.resolve(result));
      expect(view.queryByText('未讀')).toBeNull();
      expect(view.queryByText(/則未讀/)).toBeNull();
      expect(view.queryByText(/同步失敗|尚未同步|重試已讀同步/)).toBeNull();
      expect(applyNotificationDestination).not.toHaveBeenCalled();
    },
  );

  for (const nextOperation of ['single', 'batch'] as const) {
    test.each([true, false])(
      `${operation} old completion %s cannot block or release a new ${nextOperation} operation`,
      async (result) => {
        setupRows();
        const oldPending = deferred<boolean>();
        const newPending = deferred<boolean>();
        const oldWrite = operation === 'single' ? mockNotifs.markAsRead : mockNotifs.markAllAsRead;
        const newWrite =
          nextOperation === 'single' ? mockNotifs.markAsRead : mockNotifs.markAllAsRead;
        oldWrite.mockReturnValueOnce(oldPending.promise);
        const view = render(<NotificationsAiFirstScreen />);
        fireEvent.press(view.getByText(operation === 'single' ? '通知A' : '全部標為已讀'));
        mockAuth.user = { uid: 'bob' };
        view.rerender(<NotificationsAiFirstScreen />);
        mockAuth.user = { uid: 'alice' };
        view.rerender(<NotificationsAiFirstScreen />);
        newWrite.mockReturnValueOnce(newPending.promise);
        const callsBefore = newWrite.mock.calls.length;
        fireEvent.press(view.getByText(nextOperation === 'single' ? '通知A' : '全部標為已讀'));
        expect(newWrite).toHaveBeenCalledTimes(callsBefore + 1);
        await act(async () => oldPending.resolve(result));
        expect(view.getByLabelText('正在同步已讀：通知A')).toBeTruthy();
        fireEvent.press(view.getByText('通知A'));
        fireEvent.press(view.getByText('全部標為已讀'));
        expect(newWrite).toHaveBeenCalledTimes(callsBefore + 1);
        expect(view.queryByText(/同步失敗|尚未同步|重試已讀同步/)).toBeNull();
        expect(applyNotificationDestination).not.toHaveBeenCalled();
        mockNotifs.notifications = mockNotifs.notifications.map((row) => ({ ...row, read: true }));
        mockNotifs.unreadCount = 0;
        await act(async () => newPending.resolve(true));
        expect(view.queryByText('未讀')).toBeNull();
      },
    );
  }
}

test('unread filter is immediate, scoped to loaded rows and has a way back', () => {
  mockNotifs.notifications = [{ id: 'read', type: 'system', title: '舊消息', read: true }];
  mockNotifs.hasMore = true;
  const view = render(<NotificationsAiFirstScreen />);
  openFilters(view);
  fireEvent.press(view.getByLabelText('顯示未讀通知'));
  expect(view.queryByText('舊消息')).toBeNull();
  expect(view.queryByText(/只含已載入的通知/)).toBeNull();
  expect(view.getByText('已載入通知都已讀')).toBeTruthy();
  expect(view.getByText('較早的通知尚未載入。')).toBeTruthy();
  fireEvent.press(view.getByText('載入更早通知'));
  expect(mockNotifs.loadMore).toHaveBeenCalled();
  fireEvent.press(view.getByText('查看全部通知'));
  expect(view.getByText('舊消息')).toBeTruthy();
});

test('combines keyword, category and unread without marking hidden notices', () => {
  mockNotifs.notifications = [
    { id: 'q', type: 'quiz', title: '程式測驗', body: 'ＡＩ 單元', read: false },
    { id: 'a', type: 'assignment', title: '昨日作業', body: 'AI 單元', read: true },
    { id: 'm', type: 'message', title: '同學來信', body: 'AI 單元', read: false },
    { id: 'g', type: 'grade', title: '成績公布', body: '資料庫單元', read: false },
  ];
  mockNotifs.unreadCount = 3;
  const view = render(<NotificationsAiFirstScreen />);
  expect(view.queryByLabelText('搜尋通知')).toBeNull();
  openFilters(view);
  fireEvent.changeText(view.getByLabelText('搜尋通知'), ' ai ');
  fireEvent.press(view.getByRole('radio', { name: '課業與點名' }));
  fireEvent.press(view.getByLabelText('顯示未讀通知'));
  expect(view.getByText('程式測驗')).toBeTruthy();
  expect(view.getByText('符合 1 則，共載入 4 則')).toBeTruthy();
  expect(view.queryByText('昨日作業')).toBeNull();
  expect(view.queryByText('同學來信')).toBeNull();
  expect(view.queryByText('成績公布')).toBeNull();
  expect(view.queryByText('全部標為已讀')).toBeNull();
  fireEvent.press(view.getByRole('button', { name: '清除搜尋與類型' }));
  expect(view.getByText('同學來信')).toBeTruthy();
  expect(view.queryByText('昨日作業')).toBeNull();
  expect(view.getByText('全部標為已讀')).toBeTruthy();
  expect(mockNotifs.markAllAsRead).not.toHaveBeenCalled();
  expect(mockNotifs.markAsRead).not.toHaveBeenCalled();
});

test('retains a search across loading older pages and resets it on school change', () => {
  mockNotifs.notifications = [{ id: 'a', type: 'event', title: '迎新', read: false }];
  mockNotifs.hasMore = true;
  const view = render(<NotificationsAiFirstScreen />);
  openFilters(view);
  fireEvent.press(view.getByRole('radio', { name: '課業與點名' }));
  fireEvent.changeText(view.getByLabelText('搜尋通知'), '教材');
  expect(view.getByText('已載入通知沒有符合項目')).toBeTruthy();
  fireEvent.press(view.getByText('載入更早通知'));
  expect(mockNotifs.loadMore).toHaveBeenCalledTimes(1);
  mockNotifs.notifications.push({ id: 'b', type: 'material', title: '講義上架', read: true });
  view.rerender(<NotificationsAiFirstScreen />);
  expect(view.getByText('講義上架')).toBeTruthy();
  expect(view.queryByText('迎新')).toBeNull();
  mockAuth.profile = { ...mockAuth.profile, schoolId: 'nthu' };
  view.rerender(<NotificationsAiFirstScreen />);
  expect(view.getByText('迎新')).toBeTruthy();
  expect(view.queryByLabelText('搜尋通知')).toBeNull();
  openFilters(view);
  expect(view.getByRole('radio', { name: '全部類型', checked: true })).toBeTruthy();
  expect(view.getByDisplayValue('')).toBeTruthy();
});

test('changing search while a read is pending keeps its result without navigating', async () => {
  setupRows();
  const pending = deferred<boolean>();
  mockNotifs.markAsRead.mockReturnValueOnce(pending.promise);
  const view = render(<NotificationsAiFirstScreen />);
  fireEvent.press(view.getByText('通知A'));
  openFilters(view);
  fireEvent.changeText(view.getByLabelText('搜尋通知'), '通知B');
  await act(async () => pending.resolve(false));
  expect(view.getByText('通知B')).toBeTruthy();
  expect(applyNotificationDestination).not.toHaveBeenCalled();
  fireEvent.press(view.getByRole('button', { name: '清除搜尋與類型' }));
  expect(view.getByLabelText('重試已讀同步：通知A')).toBeTruthy();
});

test('failed optimistic read remains in unread filter across toggles and successful retry removes it', async () => {
  const pending = deferred<boolean>();
  mockNotifs.markAsRead.mockReturnValueOnce(pending.promise);
  mockNotifs.notifications = [
    { id: 'm', type: 'message', title: '要保留的訊息', read: false, data: { peerId: 'p' } },
  ];
  mockNotifs.unreadCount = 1;
  const view = render(<NotificationsAiFirstScreen />);
  openFilters(view);
  fireEvent.press(view.getByLabelText('顯示未讀通知'));
  fireEvent.press(view.getByText('要保留的訊息'));
  mockNotifs.notifications[0] = { ...mockNotifs.notifications[0], read: true };
  mockNotifs.unreadCount = 0;
  view.rerender(<NotificationsAiFirstScreen />);
  await act(async () => pending.resolve(false));
  fireEvent.press(view.getByLabelText('顯示全部通知'));
  fireEvent.press(view.getByLabelText('顯示未讀通知'));
  expect(view.getByText('要保留的訊息')).toBeTruthy();
  expect(view.getByText('未讀（1）')).toBeTruthy();
  fireEvent.press(view.getByLabelText('重試已讀同步：要保留的訊息'));
  await waitFor(() => expect(view.queryByText('要保留的訊息')).toBeNull());
  expect(view.getByText('目前沒有未讀通知。')).toBeTruthy();
});

test('source labels never borrow the signed-in campus and cross-campus assignment cannot open', async () => {
  mockNotifs.notifications = [
    {
      id: 'x',
      type: 'assignment',
      title: '另一校作業',
      read: false,
      data: { schoolId: 'other-campus', groupId: 'g', assignmentId: 'a' },
    },
  ];
  const view = render(<NotificationsAiFirstScreen />);
  expect(view.getByText(/^校園（other-campus）/)).toBeTruthy();
  expect(
    view.getByRole('button', { name: /^另一校作業，作業，校園（other-campus）/ }),
  ).toBeTruthy();
  fireEvent.press(view.getByText('另一校作業'));
  await waitFor(() => expect(view.getByText(/這則通知屬於其他學校/)).toBeTruthy());
  expect(mockNotifs.markAsRead).not.toHaveBeenCalled();
  expect(applyNotificationDestination).not.toHaveBeenCalled();
});

test('filter switches retain the scroll container and read state without reloading', async () => {
  mockNotifs.notifications = [
    { id: 'r', type: 'system', title: '已讀消息', read: true },
    { id: 'u', type: 'system', title: '未讀消息', read: false },
  ];
  const view = render(<NotificationsAiFirstScreen />);
  const { ScrollView } = require('react-native');
  const scroll = view.UNSAFE_getByType(ScrollView);
  const scrollTo = jest.spyOn(scroll.instance, 'scrollTo');
  fireEvent.scroll(scroll, { nativeEvent: { contentOffset: { y: 240 } } });
  openFilters(view);
  fireEvent.press(view.getByLabelText('顯示未讀通知'));
  expect(view.UNSAFE_getByType(ScrollView)).toBe(scroll);
  expect(view.queryByText('已讀消息')).toBeNull();
  await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ y: 0, animated: false }));
  fireEvent.scroll(scroll, { nativeEvent: { contentOffset: { y: 80 } } });
  fireEvent.press(view.getByLabelText('顯示全部通知'));
  expect(view.UNSAFE_getByType(ScrollView)).toBe(scroll);
  expect(view.getByText('已讀消息')).toBeTruthy();
  await waitFor(() => expect(scrollTo).toHaveBeenCalledWith({ y: 240, animated: false }));
  expect(mockNotifs.reload).not.toHaveBeenCalled();
  expect(mockNotifs.markAsRead).not.toHaveBeenCalled();
});

test('opening a school announcement notification passes its original school and source to detail', async () => {
  mockNotifs.notifications = [
    {
      id: 'school-notice',
      type: 'announcement',
      title: '校園公告',
      body: '停課公告',
      read: false,
      data: { announcementId: 'a1', schoolId: 'pu' },
    },
  ];
  const view = render(<NotificationsAiFirstScreen />);
  fireEvent.press(view.getByText('校園公告'));
  await waitFor(() =>
    expect(applyNotificationDestination).toHaveBeenCalledWith(
      expect.objectContaining({
        screen: '公告詳情',
        params: { id: 'a1', schoolId: 'pu', sourceKind: 'school-announcement' },
      }),
      expect.any(Object),
    ),
  );
  expect(mockNotifs.markAsRead).toHaveBeenCalledWith('school-notice');
});

describe('rows this phone keeps', () => {
  const NOW = Date.parse('2026-12-13T02:00:00.000Z');
  function insight(id: string, kind: string, extra: Record<string, unknown> = {}) {
    return {
      id,
      kind,
      stage: 1,
      level: 'soon',
      score: 1,
      title: `${kind} title`,
      body: `${kind} body`,
      reason: '',
      signalIds: [],
      href: '/timetable',
      ask: null,
      when: null,
      validUntil: NOW + 3_600_000,
      standing: true,
      state: 'new',
      firstAt: NOW - 600_000,
      raisedAt: NOW - 600_000,
      snoozedUntil: null,
      closedAt: null,
      ...extra,
    };
  }
  const perception = {
    identity: { owner: 'firebase:alice', schoolId: 'pu', kind: 'firebase', firebaseUid: 'alice', platformAccountId: null },
    active: [] as Array<Record<string, unknown>>,
    markSeen: jest.fn(),
    open: jest.fn(),
  };
  function renderWithPerception() {
    return render(
      <AgentPerceptionContext.Provider value={perception as never}>
        <NotificationsAiFirstScreen />
      </AgentPerceptionContext.Provider>,
    );
  }

  beforeEach(() => {
    jest.useFakeTimers({ now: NOW, doNotFake: ['nextTick', 'setImmediate'] });
    perception.active = [
      insight('class:1', 'class_soon', { title: '資料庫系統 10 分鐘後上課' }),
      insight('due:1', 'deadline', { title: '期末報告明天截止', state: 'seen', href: '/classroom' }),
      insight('brief:1', 'morning_brief', { title: '今天的摘要' }),
    ];
    perception.markSeen.mockClear();
    perception.open.mockClear();
    recordAssistantReply('firebase:alice', {
      conversationId: 'campus-assistant',
      title: '下週有哪些考試？',
      body: '下週二有資料庫期中考。',
      href: '/ai-assistant',
      at: NOW - 60_000,
    });
    recordAssistantReply('firebase:bob', {
      conversationId: 'campus-assistant',
      title: '別人的問題',
      body: '別人的回答',
      href: '/ai-assistant',
      at: NOW - 30_000,
    });
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  test('class reminders, coursework and nuni replies show beside an empty inbox', () => {
    const view = renderWithPerception();
    expect(view.queryByText('目前沒有通知')).toBeNull();
    expect(view.getByText('下週有哪些考試？')).toBeTruthy();
    expect(view.getByText('資料庫系統 10 分鐘後上課')).toBeTruthy();
    expect(view.getByText('期末報告明天截止')).toBeTruthy();
    // Another account's reply and daily summaries stay out.
    expect(view.queryByText('別人的問題')).toBeNull();
    expect(view.queryByText('今天的摘要')).toBeNull();
    expect(view.getByText(/^助理回覆 · /)).toBeTruthy();
    expect(view.getByText(/^上課提醒 · /)).toBeTruthy();
    expect(view.getByRole('button', { name: '篩選通知' })).toBeTruthy();
    // The reply is newest, so it comes first.
    const titles = view.getAllByText(/下週有哪些考試？|資料庫系統 10 分鐘後上課|期末報告明天截止/).map(
      (node) => node.props.children,
    );
    expect(titles).toEqual(['下週有哪些考試？', '資料庫系統 10 分鐘後上課', '期末報告明天截止']);
  });

  test('the 課務 segment keeps class and coursework rows and leaves replies to 全部', () => {
    const view = renderWithPerception();
    fireEvent.press(view.getByText('課務'));
    expect(view.getByText('資料庫系統 10 分鐘後上課')).toBeTruthy();
    expect(view.getByText('期末報告明天截止')).toBeTruthy();
    expect(view.queryByText('下週有哪些考試？')).toBeNull();
  });

  test('only-unread and search apply to these rows too', () => {
    const view = renderWithPerception();
    openFilters(view);
    expect(view.getByText('未讀（2）')).toBeTruthy();
    fireEvent.press(view.getByRole('radio', { name: '顯示未讀通知' }));
    expect(view.queryByText('期末報告明天截止')).toBeNull();
    expect(view.getByText('資料庫系統 10 分鐘後上課')).toBeTruthy();
    fireEvent.changeText(view.getByLabelText('搜尋通知'), '考試');
    expect(view.getByText('下週有哪些考試？')).toBeTruthy();
    expect(view.queryByText('資料庫系統 10 分鐘後上課')).toBeNull();
  });

  test('opening a reply goes back to the conversation and reads it', () => {
    const view = renderWithPerception();
    fireEvent.press(view.getByText('下週有哪些考試？'));
    expect(rootNavigateAssistant).toHaveBeenCalledTimes(1);
    expect(readAssistantReplyNotices('firebase:alice')[0]?.read).toBe(true);
    expect(readAssistantReplyNotices('firebase:bob')[0]?.read).toBe(false);
  });

  test('opening a class reminder follows its link and counts as opened', () => {
    const view = renderWithPerception();
    fireEvent.press(view.getByText('資料庫系統 10 分鐘後上課'));
    expect(perception.open).toHaveBeenCalledWith('class:1');
    expect(rootNavigateNested).toHaveBeenCalledWith('學習', 'PersonalTimetable', undefined);
  });

  test('全部標為已讀 also reads what this phone keeps', async () => {
    const view = renderWithPerception();
    await act(async () => {
      fireEvent.press(view.getByText('全部標為已讀'));
    });
    expect(perception.markSeen).toHaveBeenCalledWith(['class:1']);
    expect(readAssistantReplyNotices('firebase:alice')[0]?.read).toBe(true);
    expect(mockNotifs.markAllAsRead).toHaveBeenCalledTimes(1);
  });
});
