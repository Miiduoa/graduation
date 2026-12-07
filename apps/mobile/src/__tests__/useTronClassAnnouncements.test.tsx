import { act, renderHook } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { NuniError } from '@campus/shared/src/nuni';
import { useTronClassAnnouncements } from '../hooks/useTronClassAnnouncements';
import { useTronClassCoursework } from '../hooks/useTronClassCoursework';
import {
  clearTronClassCoursework,
  publishTronClassAnnouncements,
  publishTronClassConnection,
  publishTronClassSnapshot,
  readTronClassAnnouncements,
  TRONCLASS_ANNOUNCEMENTS_MAX_AGE_MS,
  TRONCLASS_AUTO_ANNOUNCEMENTS_INTERVAL_MS,
} from '../services/tronClassCourseworkStore';
import type {
  TronClassAnnouncementDigest,
  TronClassConnection,
  TronClassSnapshot,
} from '../services/tronClassIntegrationTypes';

let mockEnabled = true;
let mockAccess: { client: ReturnType<typeof fakeClient> } | null = null;
let mockOwner = 'firebase:A';
let mockFocused = true;
jest.mock('../services/tronClassDataEnabled', () => ({ isTronClassDataFetchEnabled: () => mockEnabled }));
jest.mock('../hooks/useNativeTronClassAccess', () => ({
  useNativeTronClassAccess: () => ({ access: mockAccess, owner: mockOwner }),
}));
jest.mock('@react-navigation/native', () => ({
  useFocusEffect: (effect: () => void | (() => void)) => {
    const focused = mockFocused;
    require('react').useEffect(() => (focused ? effect() : undefined), [effect, focused]);
  },
}));

const OWNER = 'firebase:A';
const OLD = 'a'.repeat(32);
const NEW = 'b'.repeat(32);
const NOW = Date.parse('2026-12-07T08:00:00.000Z');
const connection = (revision = OLD, patch: Partial<TronClassConnection> = {}): TronClassConnection => ({
  schoolId: 'pu', connected: true, revision, account: '410123456', userName: null,
  expiresAt: new Date(NOW + 3 * 24 * 3600_000).toISOString(), ...patch,
});
const snapshot = (revision = OLD): TronClassSnapshot => ({
  revision, fetchedAt: new Date(Date.now()).toISOString(), courses: [], homework: [],
  announcements: [], materials: [], errors: [], partial: false,
});
const digest = (revision = OLD): TronClassAnnouncementDigest => ({
  kind: 'announcements', revision, fetchedAt: new Date(Date.now()).toISOString(), errors: [], partial: false,
  announcements: [{ id: 'course:7:1', courseId: 7, courseName: '資料結構', title: '期中考範圍', content: '',
    publishedAt: new Date(NOW - 3600_000).toISOString(), href: 'https://tronclass.pu.edu.tw/course/7/content', source: 'course' }],
});

/** Publishes like the continuity wrapper every real client is wrapped in. */
function fakeClient(status: () => TronClassConnection = () => connection()) {
  return {
    owner: OWNER,
    isCurrent: jest.fn(() => true),
    status: jest.fn(async () => {
      const value = status();
      publishTronClassConnection(OWNER, value);
      return value;
    }),
    sync: jest.fn(async (revision: string) => {
      const value = snapshot(revision);
      publishTronClassSnapshot(OWNER, value);
      return value;
    }),
    announcements: jest.fn(async (revision: string) => {
      const value = digest(revision);
      publishTronClassAnnouncements(OWNER, value);
      return value;
    }),
  };
}

let appStateListeners: Array<(state: AppStateStatus) => void> = [];
const originalAddEventListener = AppState.addEventListener;
const originalState = AppState.currentState;

async function settle() {
  for (let turn = 0; turn < 10; turn += 1) await act(async () => { await Promise.resolve(); });
}

beforeEach(() => {
  jest.useFakeTimers({ doNotFake: ['setTimeout', 'clearTimeout', 'setImmediate', 'nextTick', 'queueMicrotask'] });
  jest.setSystemTime(NOW);
  clearTronClassCoursework();
  mockEnabled = true;
  mockOwner = OWNER;
  mockAccess = null;
  mockFocused = true;
  appStateListeners = [];
  (AppState as { currentState: AppStateStatus }).currentState = 'active';
  AppState.addEventListener = ((_event: string, listener: (state: AppStateStatus) => void) => {
    appStateListeners.push(listener);
    return { remove: () => { appStateListeners = appStateListeners.filter((item) => item !== listener); } };
  }) as typeof AppState.addEventListener;
});

afterEach(() => {
  AppState.addEventListener = originalAddEventListener;
  (AppState as { currentState: AppStateStatus }).currentState = originalState;
  jest.useRealTimers();
});

test('reads once for a live binding on a focused screen and shares the digest', async () => {
  const client = fakeClient();
  mockAccess = { client };
  publishTronClassConnection(OWNER, connection());
  const { result, unmount } = renderHook(() => useTronClassAnnouncements({ autoRead: true }));
  await settle();
  expect(client.announcements).toHaveBeenCalledTimes(1);
  expect(client.announcements).toHaveBeenCalledWith(OLD);
  expect(client.status).not.toHaveBeenCalled();
  expect(result.current.digest?.announcements[0].title).toBe('期中考範圍');
  expect(result.current).toMatchObject({ owner: OWNER, reading: false, error: '' });
  unmount();
  // Another screen uses the fresh digest without a request.
  const other = renderHook(() => useTronClassAnnouncements({ autoRead: true }));
  await settle();
  expect(other.result.current.digest).not.toBeNull();
  expect(client.announcements).toHaveBeenCalledTimes(1);
});

test('never reads without autoRead, a live binding, focus or the foreground', async () => {
  const client = fakeClient();
  mockAccess = { client };
  publishTronClassConnection(OWNER, connection());
  const manual = renderHook(() => useTronClassAnnouncements());
  await settle();
  expect(client.announcements).not.toHaveBeenCalled();
  manual.unmount();

  clearTronClassCoursework();
  publishTronClassConnection(OWNER, connection(OLD, { connected: false }));
  const expired = renderHook(() => useTronClassAnnouncements({ autoRead: true }));
  await settle();
  expect(client.announcements).not.toHaveBeenCalled();
  // The binding the coursework view publishes is followed without another status check.
  act(() => publishTronClassConnection(OWNER, connection()));
  await settle();
  expect(client.announcements).toHaveBeenCalledTimes(1);
  expect(client.status).not.toHaveBeenCalled();
  expired.unmount();

  clearTronClassCoursework();
  publishTronClassConnection(OWNER, connection());
  mockFocused = false;
  const blurred = renderHook(() => useTronClassAnnouncements({ autoRead: true }));
  await settle();
  expect(client.announcements).toHaveBeenCalledTimes(1);
  blurred.unmount();

  mockFocused = true;
  (AppState as { currentState: AppStateStatus }).currentState = 'background';
  const background = renderHook(() => useTronClassAnnouncements({ autoRead: true }));
  await settle();
  expect(client.announcements).toHaveBeenCalledTimes(1);
  act(() => appStateListeners.forEach((listener) => listener('active')));
  await settle();
  expect(client.announcements).toHaveBeenCalledTimes(2);
  background.unmount();
});

test('is unavailable without a client, with TronClass data disabled, or for a stale owner', async () => {
  publishTronClassConnection(OWNER, connection());
  expect(renderHook(() => useTronClassAnnouncements({ autoRead: true })).result.current)
    .toEqual({ owner: null, digest: null, reading: false, error: '' });
  const client = fakeClient();
  mockAccess = { client };
  mockEnabled = false;
  renderHook(() => useTronClassAnnouncements({ autoRead: true }));
  mockEnabled = true;
  client.isCurrent.mockReturnValue(false);
  renderHook(() => useTronClassAnnouncements({ autoRead: true }));
  await settle();
  expect(client.announcements).not.toHaveBeenCalled();
});

test('a failed automatic read is reported here, throttled, and leaves the coursework view alone', async () => {
  const client = fakeClient();
  client.announcements.mockImplementation(async () => { throw new NuniError(429, 'TRONCLASS_RATE_LIMITED'); });
  mockAccess = { client };
  const { result, unmount } = renderHook(() => ({
    coursework: useTronClassCoursework({ autoRead: true }),
    announcements: useTronClassAnnouncements({ autoRead: true }),
  }));
  await settle();
  expect(client.status).toHaveBeenCalledTimes(1);
  expect(client.sync).toHaveBeenCalledTimes(1);
  expect(client.announcements).toHaveBeenCalledTimes(1);
  expect(result.current.coursework.phase).toBe('ready');
  expect(result.current.coursework.error).toBe('');
  expect(result.current.coursework.snapshot).not.toBeNull();
  expect(result.current.announcements).toMatchObject({ digest: null, reading: false, error: '操作較頻繁，請稍候再試。' });
  unmount();

  // A failed automatic read still counts toward the per-binding interval.
  renderHook(() => useTronClassAnnouncements({ autoRead: true }));
  await settle();
  expect(client.announcements).toHaveBeenCalledTimes(1);
  jest.setSystemTime(NOW + TRONCLASS_AUTO_ANNOUNCEMENTS_INTERVAL_MS);
  client.announcements.mockImplementation(async (revision: string) => {
    const value = digest(revision);
    publishTronClassAnnouncements(OWNER, value);
    return value;
  });
  const retried = renderHook(() => useTronClassAnnouncements({ autoRead: true }));
  await settle();
  expect(client.announcements).toHaveBeenCalledTimes(2);
  expect(retried.result.current).toMatchObject({ error: '', reading: false });
  expect(retried.result.current.digest).not.toBeNull();
});

test('a rejected school session is left to the connection state', async () => {
  const client = fakeClient();
  client.announcements.mockImplementation(async () => { throw new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'); });
  mockAccess = { client };
  publishTronClassConnection(OWNER, connection());
  const { result } = renderHook(() => useTronClassAnnouncements({ autoRead: true }));
  await settle();
  expect(client.announcements).toHaveBeenCalledTimes(1);
  expect(result.current).toMatchObject({ digest: null, reading: false, error: '' });
});

test('reads again for a new binding and after the digest ages out while visible', async () => {
  const client = fakeClient();
  mockAccess = { client };
  publishTronClassConnection(OWNER, connection());
  const { result } = renderHook(() => useTronClassAnnouncements({ autoRead: true }));
  await settle();
  expect(client.announcements).toHaveBeenCalledTimes(1);

  act(() => publishTronClassConnection(OWNER, connection(NEW)));
  await settle();
  expect(client.announcements).toHaveBeenCalledTimes(2);
  expect(client.announcements).toHaveBeenLastCalledWith(NEW);
  expect(result.current.digest?.revision).toBe(NEW);

  // Still shown for its whole display window, then read again at the next check.
  act(() => { jest.advanceTimersByTime(TRONCLASS_ANNOUNCEMENTS_MAX_AGE_MS); });
  await settle();
  expect(client.announcements).toHaveBeenCalledTimes(2);
  act(() => { jest.advanceTimersByTime(TRONCLASS_AUTO_ANNOUNCEMENTS_INTERVAL_MS / 2); });
  await settle();
  expect(client.announcements).toHaveBeenCalledTimes(3);
  expect(readTronClassAnnouncements(OWNER)).not.toBeNull();
});
