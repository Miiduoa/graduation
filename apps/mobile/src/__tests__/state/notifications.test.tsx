import React from 'react';
import { Text } from 'react-native';
import { act, render, waitFor } from '@testing-library/react-native';
import { getDocs, setDoc } from 'firebase/firestore';
import { NotificationsProvider, useNotifications } from '../../state/notifications';

const mockAuth: { user: { uid: string } | null } = { user: { uid: 'a' } };
const mockCommit = jest.fn();
const mockUpdate = jest.fn();
const mockReport = jest.fn();
jest.mock('../../state/auth', () => ({ useAuth: () => mockAuth }));
jest.mock('../../firebase', () => ({
  getDb: () => ({}),
  hasUsableFirebaseConfig: () => true,
}));
jest.mock('../../services/aiBrain', () => ({
  aiBrain: { reportToolOutcome: (...args: unknown[]) => mockReport(...args) },
}));
jest.mock('../../services/companionEngine', () => ({
  recordCompanionFeatureSignal: jest.fn(),
}));
jest.mock('firebase/firestore', () => ({
  collection: (_db: unknown, ...path: string[]) => path.join('/'),
  doc: (_db: unknown, ...path: string[]) => path.join('/'),
  // Keep returning the collection path so existing account-fence assertions stay stable.
  query: (ref: unknown) => ref,
  orderBy: jest.fn((...args: unknown[]) => ({ orderBy: args })),
  limit: jest.fn((n: number) => ({ limit: n })),
  startAfter: jest.fn((cursor: unknown) => ({ startAfter: cursor })),
  getDocs: jest.fn(),
  setDoc: jest.fn(),
  serverTimestamp: () => 'server-time',
  writeBatch: () => ({ update: mockUpdate, commit: mockCommit }),
}));

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
function snapshot(ids: string | string[], read = false) {
  const list = Array.isArray(ids) ? ids : [ids];
  return {
    docs: list.map((id) => ({
      id,
      data: () => ({ title: id, read }),
    })),
  };
}
type Context = ReturnType<typeof useNotifications>;
let latest: Context;
let renders: Array<{ uid: string | null; ids: string[]; unread: number; loading: boolean }>;
function Probe() {
  latest = useNotifications();
  renders.push({
    uid: mockAuth.user?.uid ?? null,
    ids: latest.notifications.map((row) => row.id),
    unread: latest.unreadCount,
    loading: latest.loading,
  });
  return <Text>{latest.notifications.map((row) => row.title).join(',') || 'empty'}</Text>;
}
function tree() {
  return (
    <NotificationsProvider>
      <Probe />
    </NotificationsProvider>
  );
}
function changeAccount(view: ReturnType<typeof render>, uid: string | null) {
  mockAuth.user = uid ? { uid } : null;
  view.rerender(tree());
}

beforeEach(() => {
  jest.clearAllMocks();
  mockAuth.user = { uid: 'a' };
  renders = [];
  jest.mocked(getDocs).mockResolvedValue(snapshot('a-notice') as never);
  jest.mocked(setDoc).mockResolvedValue(undefined);
  mockCommit.mockResolvedValue(undefined);
});

test('preserves the Firestore envelope and nested school for the destination check', async () => {
  jest.mocked(getDocs).mockResolvedValueOnce({
    docs: [
      {
        id: 'scope',
        data: () => ({ title: '校園通知', schoolId: 'nthu', data: { schoolId: 'pu' } }),
      },
    ],
  } as never);
  const view = render(tree());
  await view.findByText('校園通知');
  expect(latest.notifications[0]).toMatchObject({ schoolId: 'nthu', data: { schoolId: 'pu' } });
});

test('legacy or malformed notification fields remain safe to render and search', async () => {
  jest.mocked(getDocs).mockResolvedValueOnce({
    docs: [
      {
        id: 'malformed',
        data: () => ({ title: {}, body: 42, type: ['message'], read: 'false' }),
      },
      { id: 'new-type', data: () => ({ type: 'quiz', title: '期中考' }) },
    ],
  } as never);
  render(tree());
  await waitFor(() => expect(latest.notifications).toHaveLength(2));
  expect(latest.notifications[0]).toMatchObject({
    title: '',
    body: '',
    type: 'system',
    read: false,
  });
  expect(latest.notifications[1]).toMatchObject({ title: '期中考', body: '', type: 'quiz' });
});

test('every B render hides A rows and unread count while B loads, fails, then retries', async () => {
  const b = deferred<ReturnType<typeof snapshot>>();
  jest
    .mocked(getDocs)
    .mockResolvedValueOnce(snapshot('a-private') as never)
    .mockReturnValueOnce(b.promise as never)
    .mockResolvedValueOnce(snapshot('b-private') as never);
  const view = render(tree());
  await view.findByText('a-private');
  expect(latest.unreadCount).toBe(1);
  changeAccount(view, 'b');
  expect(latest.loading).toBe(true);
  expect(latest.notifications).toEqual([]);
  expect(latest.unreadCount).toBe(0);
  await act(async () => b.reject(new Error('B offline')));
  expect(latest.error).toBe('B offline');
  expect(latest.loading).toBe(false);
  expect(
    renders
      .filter((row) => row.uid === 'b')
      .every((row) => row.ids.length === 0 && row.unread === 0),
  ).toBe(true);
  await act(async () => latest.reload());
  await view.findByText('b-private');
  expect(latest.unreadCount).toBe(1);
  expect(getDocs).toHaveBeenLastCalledWith('users/b/notifications');
});

test('a delayed A response cannot replace the current B notifications', async () => {
  const a = deferred<ReturnType<typeof snapshot>>();
  jest
    .mocked(getDocs)
    .mockReturnValueOnce(a.promise as never)
    .mockResolvedValueOnce(snapshot('b-private') as never);
  const view = render(tree());
  changeAccount(view, 'b');
  await view.findByText('b-private');
  await act(async () => a.resolve(snapshot('a-private')));
  expect(latest.notifications.map((row) => row.id)).toEqual(['b-private']);
  expect(latest.unreadCount).toBe(1);
  expect(
    renders.filter((row) => row.uid === 'b').some((row) => row.ids.includes('a-private')),
  ).toBe(false);
});

test('logout immediately removes rows, unread counts and stale mutation callbacks', async () => {
  const view = render(tree());
  await view.findByText('a-notice');
  const old = latest;
  changeAccount(view, null);
  expect(latest.notifications).toEqual([]);
  expect(latest.unreadCount).toBe(0);
  expect(latest.loading).toBe(false);
  expect(latest.error).toBeNull();
  await act(async () => {
    await old.markAsRead('a-notice');
    await old.markAllAsRead();
    old.reload();
  });
  expect(setDoc).not.toHaveBeenCalled();
  expect(mockCommit).not.toHaveBeenCalled();
  expect(getDocs).toHaveBeenCalledTimes(1);
  expect(
    renders
      .filter((row) => row.uid === null)
      .every((row) => !row.ids.length && row.unread === 0 && !row.loading),
  ).toBe(true);
});

test('a read that completes after logout stays hidden, including after A logs in again', async () => {
  const oldA = deferred<ReturnType<typeof snapshot>>();
  jest
    .mocked(getDocs)
    .mockReturnValueOnce(oldA.promise as never)
    .mockResolvedValueOnce(snapshot('new-a') as never);
  const view = render(tree());
  changeAccount(view, null);
  await act(async () => oldA.resolve(snapshot('old-a')));
  expect(latest.notifications).toEqual([]);
  expect(latest.loading).toBe(false);
  changeAccount(view, 'a');
  await view.findByText('new-a');
  expect(latest.notifications.map((row) => row.id)).toEqual(['new-a']);
});

test.each(['single', 'all'] as const)(
  'a failed A %s-read write cannot roll back a same-ID notification or report success for B',
  async (mode) => {
    const pending = deferred<void>();
    jest
      .mocked(getDocs)
      .mockResolvedValueOnce(snapshot('shared-id') as never)
      .mockResolvedValueOnce(snapshot('shared-id', true) as never);
    if (mode === 'single') jest.mocked(setDoc).mockReturnValueOnce(pending.promise);
    else mockCommit.mockReturnValueOnce(pending.promise);
    const view = render(tree());
    await view.findByText('shared-id');
    const old = latest;
    let write!: Promise<void>;
    act(() => {
      write = mode === 'single' ? latest.markAsRead('shared-id') : latest.markAllAsRead();
    });
    expect(latest.unreadCount).toBe(0);
    changeAccount(view, 'b');
    await waitFor(() => expect(latest.loading).toBe(false));
    expect(latest.notifications[0]?.read).toBe(true);
    await act(async () => {
      await old.markAsRead('shared-id');
      await old.markAllAsRead();
      pending.reject(new Error('old write failed'));
      await write;
    });
    expect(latest.notifications[0]?.read).toBe(true);
    expect(latest.unreadCount).toBe(0);
    expect(mockReport).not.toHaveBeenCalled();
    expect(mode === 'single' ? setDoc : mockCommit).toHaveBeenCalledTimes(1);
    if (mode === 'single') {
      expect(setDoc).toHaveBeenCalledWith(
        'users/a/notifications/shared-id',
        { read: true, readAt: 'server-time' },
        { merge: true },
      );
    } else {
      expect(mockUpdate).toHaveBeenCalledWith('users/a/notifications/shared-id', {
        read: true,
        readAt: 'server-time',
      });
    }
  },
);

test('failed same-account writes restore unread state and allow a successful retry', async () => {
  jest.mocked(setDoc).mockRejectedValueOnce(new Error('offline'));
  const view = render(tree());
  await view.findByText('a-notice');
  await act(async () => latest.markAsRead('a-notice'));
  expect(latest.notifications[0]?.read).toBe(false);
  expect(latest.unreadCount).toBe(1);
  await act(async () => latest.markAllAsRead());
  expect(latest.notifications[0]?.read).toBe(true);
  expect(latest.unreadCount).toBe(0);
  expect(mockCommit).toHaveBeenCalledTimes(1);
});

test('paginates beyond the first 50 rows with stable cursors and dedupe', async () => {
  const { startAfter, limit } = jest.requireMock('firebase/firestore') as {
    startAfter: jest.Mock;
    limit: jest.Mock;
  };
  const firstPage = Array.from({ length: 50 }, (_, i) => `n-${i}`);
  const secondPage = ['n-49', 'n-50', 'n-51']; // n-49 duplicates first page edge
  jest
    .mocked(getDocs)
    .mockReset()
    .mockResolvedValueOnce(snapshot(firstPage) as never)
    .mockResolvedValueOnce(snapshot(secondPage) as never);
  render(tree());
  await waitFor(() => expect(latest.notifications).toHaveLength(50));
  expect(latest.hasMore).toBe(true);
  expect(latest.unreadScope).toBe('loaded');
  expect(limit).toHaveBeenCalledWith(50);
  await act(async () => latest.loadMore());
  expect(startAfter).toHaveBeenCalled();
  expect(latest.notifications.map((row) => row.id)).toEqual([...firstPage, 'n-50', 'n-51']);
  expect(latest.hasMore).toBe(false);
  expect(latest.unreadCount).toBe(52);
});

test('mark-all only covers the loaded page and exposes loaded unread scope', async () => {
  jest
    .mocked(getDocs)
    .mockReset()
    .mockResolvedValue(snapshot(['a', 'b']) as never);
  render(tree());
  await waitFor(() => expect(latest.notifications.map((row) => row.id)).toEqual(['a', 'b']));
  expect(latest.unreadScope).toBe('loaded');
  expect(latest.unreadCount).toBe(2);
  await act(async () => {
    const ok = await latest.markAllAsRead();
    expect(ok).toBe(true);
  });
  expect(latest.unreadCount).toBe(0);
  expect(mockUpdate).toHaveBeenCalledTimes(2);
  expect(mockUpdate).toHaveBeenCalledWith('users/a/notifications/a', {
    read: true,
    readAt: 'server-time',
  });
  expect(mockUpdate).toHaveBeenCalledWith('users/a/notifications/b', {
    read: true,
    readAt: 'server-time',
  });
  expect(mockCommit).toHaveBeenCalledTimes(1);
});

test('loadMore failure surfaces retryable error without wiping loaded rows', async () => {
  const firstPage = Array.from({ length: 50 }, (_, i) => `p-${i}`);
  jest
    .mocked(getDocs)
    .mockReset()
    .mockResolvedValueOnce(snapshot(firstPage) as never)
    .mockRejectedValueOnce(new Error('page-2 offline'));
  render(tree());
  await waitFor(() => expect(latest.notifications).toHaveLength(50));
  await act(async () => latest.loadMore());
  expect(latest.error).toBe('page-2 offline');
  expect(latest.notifications).toHaveLength(50);
  expect(latest.loadingMore).toBe(false);
});

test.each(['success', 'failure'] as const)(
  'a stale page %s cannot change or unlock the refreshed notification list',
  async (outcome) => {
    const oldPage = deferred<ReturnType<typeof snapshot>>();
    const newPage = deferred<ReturnType<typeof snapshot>>();
    const initial = Array.from({ length: 50 }, (_, i) => `initial-${i}`);
    const refreshed = Array.from({ length: 50 }, (_, i) => `refreshed-${i}`);
    jest
      .mocked(getDocs)
      .mockResolvedValueOnce(snapshot(initial) as never)
      .mockReturnValueOnce(oldPage.promise as never)
      .mockResolvedValueOnce(snapshot(refreshed) as never)
      .mockReturnValueOnce(newPage.promise as never);
    render(tree());
    await waitFor(() => expect(latest.notifications[0]?.id).toBe('initial-0'));

    let firstRequest!: Promise<void>;
    act(() => {
      firstRequest = latest.loadMore();
    });
    await act(async () => latest.reload());
    await waitFor(() => expect(latest.notifications[0]?.id).toBe('refreshed-0'));
    let secondRequest!: Promise<void>;
    act(() => {
      secondRequest = latest.loadMore();
    });
    await act(async () => {
      if (outcome === 'success') oldPage.resolve(snapshot('obsolete'));
      else oldPage.reject(new Error('obsolete page offline'));
      await firstRequest;
    });
    expect(latest.notifications.map((row) => row.id)).toEqual(refreshed);
    expect(latest.error).toBeNull();
    expect(latest.loadingMore).toBe(true);
    await act(async () => latest.loadMore());
    expect(getDocs).toHaveBeenCalledTimes(4);
    await act(async () => {
      newPage.resolve(snapshot('next'));
      await secondRequest;
    });
    expect(latest.notifications.map((row) => row.id)).toEqual([...refreshed, 'next']);
    expect(latest.hasMore).toBe(false);
  },
);

test('a failed refresh preserves the pagination cursor for the rows still on screen', async () => {
  const first = snapshot(Array.from({ length: 50 }, (_, i) => `notice-${i}`));
  jest
    .mocked(getDocs)
    .mockResolvedValueOnce(first as never)
    .mockRejectedValueOnce(new Error('refresh offline'))
    .mockResolvedValueOnce(snapshot('next') as never);
  render(tree());
  await waitFor(() => expect(latest.hasMore).toBe(true));
  await act(async () => latest.reload());
  expect(latest.error).toBe('refresh offline');
  await act(async () => latest.loadMore());
  expect(jest.requireMock('firebase/firestore').startAfter).toHaveBeenCalledWith(first.docs[49]);
  expect(latest.notifications).toHaveLength(51);
  expect(latest.notifications[50]?.id).toBe('next');
  expect(latest.error).toBeNull();
});
