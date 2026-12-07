import { act, cleanup, fireEvent, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createTronClassClient, TronClassRequestError } from './tronClassIntegrationClient';
import type { TronClassConnection, TronClassSnapshot } from './tronClassIntegrationTypes';
import {
  captureTronClassSnapshotGuard,
  clearTronClassSnapshotContinuity,
  invalidateTronClassSnapshot,
  TRONCLASS_SNAPSHOT_MAX_AGE_MS,
  publishTronClassSnapshot,
  readTronClassSnapshot,
} from './tronClassSnapshotContinuity';
import { useTronClassCoursework, type TronClassCourseworkOptions } from './useTronClassCoursework';

const api = vi.hoisted(() => ({ status: vi.fn(), sync: vi.fn() }));
vi.mock('./tronClassIntegrationClient', async (original) => ({
  ...(await original<typeof import('./tronClassIntegrationClient')>()),
  createTronClassClient: vi.fn(() => api),
}));

const now = Date.parse('2026-12-03T03:00:00.000Z');
const revision = 'a'.repeat(32);
const session = { accountId: 'pa_alice', context: 'a'.repeat(43) };
const otherSession = { accountId: 'pa_bob', context: 'b'.repeat(43) };
const options: TronClassCourseworkOptions = { session, schoolId: 'pu' };
const scope = { kind: 'platform' as const, ...session, schoolId: 'pu' as const };
const otherScope = { kind: 'platform' as const, ...otherSession, schoolId: 'pu' as const };

function connection(overrides: Partial<TronClassConnection> = {}): TronClassConnection {
  return { schoolId: 'pu', connected: true, revision, account: 'student-one', userName: '目前學生',
    studentKey: 'c'.repeat(64), expiresAt: new Date(now + 60_000).toISOString(), ...overrides };
}

function snapshot(overrides: Partial<TronClassSnapshot> = {}): TronClassSnapshot {
  return {
    revision, fetchedAt: new Date(now).toISOString(), partial: false, errors: [],
    courses: [{ id: 12, name: '資料庫', code: 'DB', teachers: [], semester: null,
      status: 'ongoing', href: 'https://tronclass.pu.edu.tw/course/12' }],
    homework: [{ id: 51, courseId: 12, courseName: '資料庫', title: '甲的作業',
      deadline: '2026-12-04T15:59:00Z', deadlineLabel: '12/4 23:59', submitted: false,
      description: '', href: 'https://tronclass.pu.edu.tw/course/12/learning-activity/full-screen#/51' }],
    announcements: [], materials: [], ...overrides,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((done, fail) => { resolve = done; reject = fail; });
  return { promise, resolve, reject };
}

type Boundary = 'account' | 'context' | 'campus' | 'pause' | 'logout';
function across(boundary: Boundary): TronClassCourseworkOptions {
  if (boundary === 'account') return { ...options, session: { ...session, accountId: 'pa_bob' } };
  if (boundary === 'context') return { ...options, session: { ...session, context: 'b'.repeat(43) } };
  if (boundary === 'campus') return { ...options, schoolId: 'nthu' };
  if (boundary === 'pause') return { ...options, paused: true };
  return { ...options, session: null };
}
const boundaries: Boundary[] = ['account', 'context', 'campus', 'pause', 'logout'];

beforeEach(() => {
  clearTronClassSnapshotContinuity();
  vi.spyOn(Date, 'now').mockReturnValue(now);
  api.status.mockReset().mockResolvedValue(connection());
  api.sync.mockReset().mockResolvedValue(snapshot());
  vi.mocked(createTronClassClient).mockClear();
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.useRealTimers(); });

it.each([
  { session: null, schoolId: 'pu' },
  { session: { ...session, accountId: '' }, schoolId: 'pu' },
  { session: { ...session, context: '' }, schoolId: 'pu' },
  { session, schoolId: null },
  { session, schoolId: 'nthu' },
  { session, schoolId: 'pu', paused: true },
])('stays disabled and does not read a binding or school data for %j', async (disabled) => {
  const { result } = renderHook(() => useTronClassCoursework(disabled));
  expect(result.current.view).toMatchObject({ phase: 'disabled', snapshot: null, connection: null });
  await act(async () => { await result.current.load(false); await result.current.load(true); });
  expect(createTronClassClient).not.toHaveBeenCalled();
  expect(api.status).not.toHaveBeenCalled();
  expect(api.sync).not.toHaveBeenCalled();
});

it('verifies a remembered all-course snapshot without implicitly reading the school on mount or focus', async () => {
  publishTronClassSnapshot(scope, revision, snapshot(), 'all');
  const pending = deferred<TronClassConnection>();
  api.status.mockReturnValueOnce(pending.promise);
  const { result } = renderHook(() => useTronClassCoursework(options));
  expect(result.current.view).toMatchObject({ phase: 'checking', snapshot: null });
  expect(api.sync).not.toHaveBeenCalled();
  await act(async () => pending.resolve(connection()));
  expect(result.current.view.snapshot?.homework[0].title).toBe('甲的作業');
  fireEvent.focus(window);
  expect(result.current.view.snapshot).toBeNull();
  await waitFor(() => expect(result.current.view.phase).toBe('ready'));
  expect(result.current.view.snapshot?.homework[0].title).toBe('甲的作業');
  expect(api.status).toHaveBeenCalledTimes(2);
  expect(api.sync).not.toHaveBeenCalled();
});

it.each(['status', 'sync'] as const)(
  'does not interrupt an explicit refresh on focus or pageshow while awaiting %s',
  async stage => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const { result } = renderHook(() => useTronClassCoursework(options));
    await waitFor(() => expect(result.current.view.phase).toBe('ready'));
    const pendingStatus = deferred<TronClassConnection>();
    const pendingSync = deferred<TronClassSnapshot>();
    if (stage === 'status') api.status.mockReturnValueOnce(pendingStatus.promise);
    api.sync.mockReturnValueOnce(pendingSync.promise);
    let reading!: Promise<void>;
    act(() => { reading = result.current.load(true); });
    await waitFor(() => expect(api.status).toHaveBeenCalledTimes(2));
    if (stage === 'sync') await waitFor(() => expect(api.sync).toHaveBeenCalledTimes(1));
    const signal = api.status.mock.calls[1][0] as AbortSignal;
    fireEvent.focus(window);
    fireEvent(window, new Event('pageshow'));
    await act(async () => { await result.current.load(false); await result.current.load(true); });
    expect(signal.aborted).toBe(false);
    expect(result.current.view.phase).toBe('reading');
    expect(api.status).toHaveBeenCalledTimes(2);
    if (stage === 'status') await act(async () => pendingStatus.resolve(connection()));
    await waitFor(() => expect(api.sync).toHaveBeenCalledTimes(1));
    await act(async () => { pendingSync.resolve(snapshot()); await reading; });
    expect(result.current.view.phase).toBe('ready');
    expect(result.current.view.snapshot).toEqual(snapshot());
    expect(api.sync).toHaveBeenCalledTimes(1);
    expect(api.status).toHaveBeenCalledTimes(2);
  },
);

it('defers a hidden mount until visible and rechecks before exposing remembered coursework', async () => {
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
  publishTronClassSnapshot(scope, revision, snapshot(), 'all');
  const pending = deferred<TronClassConnection>();
  api.status.mockReturnValueOnce(pending.promise);
  const { result } = renderHook(() => useTronClassCoursework(options));
  await act(async () => {});
  expect(result.current.view).toMatchObject({ phase: 'checking', snapshot: null });
  expect(api.status).not.toHaveBeenCalled();
  fireEvent.focus(window);
  await act(async () => { await result.current.load(false); await result.current.load(true); });
  expect(api.status).not.toHaveBeenCalled();
  expect(api.sync).not.toHaveBeenCalled();
  expect(result.current.view.snapshot).toBeNull();

  visibility.mockReturnValue('visible');
  fireEvent(document, new Event('visibilitychange'));
  expect(api.status).toHaveBeenCalledTimes(1);
  expect(result.current.view.snapshot).toBeNull();
  await act(async () => pending.resolve(connection()));
  expect(result.current.view.snapshot).toEqual(snapshot());
  expect(api.sync).not.toHaveBeenCalled();
});

it.each(boundaries)('hides the previous snapshot on the first render across a %s boundary in the same hook instance', async boundary => {
  publishTronClassSnapshot(scope, revision, snapshot(), 'all');
  const renders: Array<ReturnType<typeof useTronClassCoursework>['view']> = [];
  const { result, rerender } = renderHook((input: TronClassCourseworkOptions) => {
    const coursework = useTronClassCoursework(input);
    renders.push(coursework.view);
    return coursework;
  }, { initialProps: options });
  await waitFor(() => expect(result.current.view.snapshot?.homework[0].title).toBe('甲的作業'));
  const before = renders.length;
  rerender(across(boundary));
  expect(renders[before].snapshot).toBeNull();
  expect(renders.slice(before).every(view => view.snapshot === null)).toBe(true);
  await act(async () => {});
  expect(result.current.view.snapshot).toBeNull();
  expect(api.sync).not.toHaveBeenCalled();
});

it.each(boundaries)('retires an in-flight read across %s away and back even with identical restored credentials', async boundary => {
  const pending = deferred<TronClassSnapshot>();
  api.sync.mockReturnValueOnce(pending.promise);
  const { result, rerender } = renderHook(useTronClassCoursework, { initialProps: options });
  await waitFor(() => expect(result.current.view.phase).toBe('ready'));
  const oldLoad = result.current.load;
  let reading!: Promise<void>;
  act(() => { reading = result.current.load(true); });
  await waitFor(() => expect(api.sync).toHaveBeenCalledTimes(1));
  const signal = api.sync.mock.calls[0][1] as AbortSignal;
  rerender(across(boundary));
  expect(signal.aborted).toBe(true);
  rerender(options);
  await waitFor(() => expect(result.current.view.phase).toBe('ready'));
  const statusCount = api.status.mock.calls.length;
  await act(async () => { await oldLoad(true); await oldLoad(false); });
  expect(api.status).toHaveBeenCalledTimes(statusCount);
  expect(api.sync).toHaveBeenCalledTimes(1);
  await act(async () => { pending.resolve(snapshot()); await reading; });
  expect(result.current.view.snapshot).toBeNull();
  expect(readTronClassSnapshot(scope, connection())).toBeNull();
});

it('aborts an old status read and ignores a late revoked-session error after the account changes', async () => {
  const pending = deferred<TronClassConnection>();
  api.status.mockReturnValueOnce(pending.promise);
  const invalidated = vi.fn();
  const { result, rerender } = renderHook(useTronClassCoursework, {
    initialProps: { ...options, onSessionInvalidated: invalidated },
  });
  const oldSignal = api.status.mock.calls[0][0] as AbortSignal;
  rerender({ ...options, session: otherSession, onSessionInvalidated: invalidated });
  expect(oldSignal.aborted).toBe(true);
  await waitFor(() => expect(result.current.view.phase).toBe('ready'));
  await act(async () => pending.reject(new TronClassRequestError('SESSION_CHANGED', '舊登入已撤銷', 409)));
  expect(result.current.view.phase).toBe('ready');
  expect(invalidated).not.toHaveBeenCalled();
  expect(api.sync).not.toHaveBeenCalled();
});

it('cannot invalidate the new account or its cached rows with a late error from the old read', async () => {
  const pending = deferred<TronClassSnapshot>();
  const bob = snapshot({ homework: [{ ...snapshot().homework[0], title: '乙的作業' }] });
  api.sync.mockReturnValueOnce(pending.promise).mockResolvedValueOnce(bob);
  const invalidated = vi.fn();
  const { result, rerender } = renderHook(useTronClassCoursework, {
    initialProps: { ...options, onSessionInvalidated: invalidated },
  });
  await waitFor(() => expect(result.current.view.phase).toBe('ready'));
  let reading!: Promise<void>;
  act(() => { reading = result.current.load(true); });
  await waitFor(() => expect(api.sync).toHaveBeenCalledTimes(1));
  rerender({ ...options, session: otherSession, onSessionInvalidated: invalidated });
  await waitFor(() => expect(result.current.view.phase).toBe('ready'));
  await act(async () => result.current.load(true));
  expect(result.current.view.snapshot?.homework[0].title).toBe('乙的作業');
  await act(async () => {
    pending.reject(new TronClassRequestError('SESSION_CHANGED', '舊登入已撤銷', 409));
    await reading;
  });
  expect(invalidated).not.toHaveBeenCalled();
  expect(result.current.view.snapshot?.homework[0].title).toBe('乙的作業');
  expect(readTronClassSnapshot(otherScope, connection())?.homework[0].title).toBe('乙的作業');
});

it('retains a current snapshot across equivalent option objects and uses the latest session-invalidated callback', async () => {
  const oldCallback = vi.fn();
  const currentCallback = vi.fn();
  const { result, rerender } = renderHook(useTronClassCoursework, {
    initialProps: { ...options, onSessionInvalidated: oldCallback },
  });
  await waitFor(() => expect(result.current.view.phase).toBe('ready'));
  await act(async () => result.current.load(true));
  const statusCount = api.status.mock.calls.length;
  const currentLoad = result.current.load;
  rerender({ ...options, session: { ...session }, onSessionInvalidated: currentCallback });
  expect(result.current.load).toBe(currentLoad);
  expect(result.current.view.snapshot?.homework[0].title).toBe('甲的作業');
  expect(api.status).toHaveBeenCalledTimes(statusCount);
  api.sync.mockRejectedValueOnce(new TronClassRequestError('SESSION_CHANGED', '登入已變更', 409));
  await act(async () => result.current.load(true));
  expect(oldCallback).not.toHaveBeenCalled();
  expect(currentCallback).toHaveBeenCalledTimes(1);
  expect(result.current.view.snapshot).toBeNull();
});

it('requires a new explicit read after a school-account replacement and never syncs the displaced revision', async () => {
  const nextRevision = 'd'.repeat(32);
  const nextConnection = connection({ revision: nextRevision, account: 'student-two' });
  api.status.mockResolvedValueOnce(connection()).mockResolvedValue(nextConnection);
  api.sync.mockResolvedValue(snapshot({ revision: nextRevision }));
  const { result } = renderHook(() => useTronClassCoursework(options));
  await waitFor(() => expect(result.current.view.phase).toBe('ready'));
  await act(async () => result.current.load(true));
  expect(result.current.view).toMatchObject({ phase: 'ready', snapshot: null });
  expect(result.current.view.message).toContain('連接的學校帳號已變更');
  expect(api.sync).not.toHaveBeenCalled();
  await act(async () => result.current.load(true));
  expect(api.sync).toHaveBeenCalledWith(undefined, expect.any(AbortSignal), nextRevision);
  expect(result.current.view.snapshot?.revision).toBe(nextRevision);
});

it.each(['SESSION_EXPIRED', 'SESSION_CHANGED', 'SIGN_IN_REQUIRED'] as const)(
  'keeps reconnect reachable after %s without wiping the nuni identity',
  async code => {
    const onSessionInvalidated = vi.fn();
    api.sync.mockRejectedValueOnce(new TronClassRequestError(code, '登入狀態已變更', code === 'SESSION_CHANGED' ? 409 : 401));
    const { result } = renderHook(() => useTronClassCoursework({ ...options, onSessionInvalidated }));
    await waitFor(() => expect(result.current.view.phase).toBe('ready'));
    await act(async () => result.current.load(true));
    expect(result.current.view).toMatchObject({ phase: 'disconnected', reconnect: true, snapshot: null });
    expect(onSessionInvalidated).toHaveBeenCalledTimes(1);
    expect(createTronClassClient).toHaveBeenCalledTimes(1);
  },
);

it('keeps an upstream-rejected revision disconnected through focus checks until a new binding appears', async () => {
  api.sync.mockRejectedValueOnce(new TronClassRequestError('TRONCLASS_RECONNECT_REQUIRED', '校方登入已失效', 401));
  const { result } = renderHook(() => useTronClassCoursework(options));
  await waitFor(() => expect(result.current.view.phase).toBe('ready'));
  await act(async () => result.current.load(true));
  expect(result.current.view).toMatchObject({ phase: 'disconnected', reconnect: true, snapshot: null });
  fireEvent.focus(window);
  await waitFor(() => expect(result.current.view.phase).toBe('disconnected'));
  await act(async () => result.current.load(true));
  expect(api.sync).toHaveBeenCalledTimes(1);
  const nextRevision = 'd'.repeat(32);
  api.status.mockResolvedValue(connection({ revision: nextRevision }));
  await act(async () => result.current.load(false));
  expect(result.current.view.phase).toBe('ready');
  expect(result.current.view.connection?.revision).toBe(nextRevision);
  expect(api.sync).toHaveBeenCalledTimes(1);
});

it('rejects cached coursework outside the verified course scope before any rows are exposed', async () => {
  const wrong = snapshot({ homework: [{ ...snapshot().homework[0], courseId: 999 }] });
  publishTronClassSnapshot(scope, revision, wrong, 'all');
  const { result } = renderHook(() => useTronClassCoursework(options));
  await waitFor(() => expect(result.current.view.phase).toBe('error'));
  expect(result.current.view.snapshot).toBeNull();
  expect(result.current.view.message).toContain('這次作業來源無法核對');
  expect(readTronClassSnapshot(scope, connection())).toBeNull();
  expect(api.sync).not.toHaveBeenCalled();
});

it('rejects a live response for another binding and does not publish it to shared display memory', async () => {
  api.sync.mockResolvedValue(snapshot({ revision: 'd'.repeat(32) }));
  const { result } = renderHook(() => useTronClassCoursework(options));
  await waitFor(() => expect(result.current.view.phase).toBe('ready'));
  await act(async () => result.current.load(true));
  expect(result.current.view).toMatchObject({ phase: 'error', snapshot: null });
  expect(result.current.view.message).toContain('連接已變更');
  expect(readTronClassSnapshot(scope, connection())).toBeNull();
});

it('aborts on unmount and ignores a saved load callback and its late response', async () => {
  const pending = deferred<TronClassSnapshot>();
  api.sync.mockReturnValueOnce(pending.promise);
  const { result, unmount } = renderHook(() => useTronClassCoursework(options));
  await waitFor(() => expect(result.current.view.phase).toBe('ready'));
  const load = result.current.load;
  let reading!: Promise<void>;
  act(() => { reading = load(true); });
  await waitFor(() => expect(api.sync).toHaveBeenCalledTimes(1));
  const signal = api.sync.mock.calls[0][1] as AbortSignal;
  unmount();
  expect(signal.aborted).toBe(true);
  await load(true);
  await load(false);
  pending.resolve(snapshot());
  await reading;
  expect(api.sync).toHaveBeenCalledTimes(1);
  expect(readTronClassSnapshot(scope, connection())).toBeNull();
});

it.each(['long-deadline', 'clock-rollback'] as const)(
  'does not prematurely require rebinding on a %s expiry timer',
  async scenario => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const lifetime = scenario === 'long-deadline' ? 2 ** 31 + 60_000 : 60_000;
    const status = connection({ expiresAt: new Date(now + lifetime).toISOString() });
    api.status.mockResolvedValue(status);
    const { result } = renderHook(() => useTronClassCoursework(options));
    await act(async () => {});
    expect(result.current.view.phase).toBe('ready');

    // The timer can fire before the wall-clock deadline, either because the
    // delay exceeded the browser's range or because the local clock moved back.
    vi.mocked(Date.now).mockReturnValue(now + (scenario === 'long-deadline' ? 60_000 : -30_000));
    act(() => vi.advanceTimersByTime(60_000));
    expect(result.current.view).toMatchObject({ phase: 'ready', reconnect: false, connection: status });
    expect(api.status).toHaveBeenCalledTimes(1);
    expect(api.sync).not.toHaveBeenCalled();

    // At the real deadline the view hides private data and verifies status
    // again (the server may have renewed); an expired binding stays disconnected.
    vi.mocked(Date.now).mockReturnValue(now + lifetime);
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(api.status).toHaveBeenCalledTimes(2);
    expect(result.current.view).toMatchObject({ phase: 'disconnected', reconnect: true, snapshot: null });
    expect(api.sync).not.toHaveBeenCalled();
  },
);

it('keeps a connection the server renewed when the previous local deadline passes', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  const first = connection({ expiresAt: new Date(now + 60_000).toISOString() });
  api.status.mockResolvedValue(first);
  const { result } = renderHook(() => useTronClassCoursework(options));
  await act(async () => {});
  expect(result.current.view).toMatchObject({ phase: 'ready', connection: first });
  const renewed = connection({ expiresAt: new Date(now + 3 * 86_400_000).toISOString() });
  api.status.mockResolvedValue(renewed);
  vi.mocked(Date.now).mockReturnValue(now + 60_000);
  await act(async () => { vi.advanceTimersByTime(60_000); });
  expect(api.status).toHaveBeenCalledTimes(2);
  expect(result.current.view).toMatchObject({ phase: 'ready', reconnect: false, connection: renewed });
  expect(api.sync).not.toHaveBeenCalled();
});

it.each(['renewed', 'network-error'] as const)(
  'does not let the previous deadline interrupt a pending status verification: %s',
  async scenario => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    const { result } = renderHook(() => useTronClassCoursework(options));
    await act(async () => {});
    expect(result.current.view.phase).toBe('ready');
    const pending = deferred<TronClassConnection>();
    api.status.mockReturnValueOnce(pending.promise);
    let reading!: Promise<void>;
    act(() => { reading = result.current.load(true); });
    const signal = api.status.mock.calls[1][0] as AbortSignal;
    expect(result.current.view).toMatchObject({ phase: 'reading', connection: null, snapshot: null });

    vi.mocked(Date.now).mockReturnValue(now + 60_000);
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(signal.aborted).toBe(false);
    expect(api.sync).not.toHaveBeenCalled();

    const renewed = connection({ expiresAt: new Date(now + 600_000).toISOString() });
    api.status.mockResolvedValue(renewed);
    await act(async () => {
      if (scenario === 'renewed') pending.resolve(renewed);
      else pending.reject(new Error('status unavailable'));
      await reading;
    });
    if (scenario === 'network-error') {
      expect(result.current.view).toMatchObject({ phase: 'error', reconnect: false, connection: null, snapshot: null });
      expect(api.sync).not.toHaveBeenCalled();
      await act(async () => result.current.load(false));
    }
    expect(result.current.view).toMatchObject({ phase: 'ready', reconnect: false, connection: renewed });
    expect(api.sync).toHaveBeenCalledTimes(scenario === 'renewed' ? 1 : 0);
  },
);

it.each(['fresh', 'expired-cache', 'invalidated-cache', 'expired-binding'] as const)(
  'rechecks %s before restoring coursework after a delayed network failure',
  async scenario => {
    const status = connection({ expiresAt: new Date(now + 2 * TRONCLASS_SNAPSHOT_MAX_AGE_MS).toISOString() });
    api.status.mockResolvedValue(status);
    publishTronClassSnapshot(scope, revision, snapshot(), 'all');
    const pending = deferred<TronClassSnapshot>();
    api.sync.mockReturnValueOnce(pending.promise);
    const { result } = renderHook(() => useTronClassCoursework(options));
    await waitFor(() => expect(result.current.view.snapshot?.revision).toBe(revision));
    let reading!: Promise<void>;
    act(() => { reading = result.current.load(true); });
    await waitFor(() => expect(api.sync).toHaveBeenCalledTimes(1));
    expect(result.current.view.snapshot?.revision).toBe(revision);
    if (scenario === 'expired-cache') {
      vi.mocked(Date.now).mockReturnValue(now + TRONCLASS_SNAPSHOT_MAX_AGE_MS);
    } else if (scenario === 'invalidated-cache') {
      act(() => invalidateTronClassSnapshot(scope));
    } else if (scenario === 'expired-binding') {
      vi.mocked(Date.now).mockReturnValue(now + 2 * TRONCLASS_SNAPSHOT_MAX_AGE_MS);
    }
    await act(async () => {
      pending.reject(new Error('network unavailable'));
      await reading;
    });
    if (scenario === 'fresh') {
      expect(result.current.view.phase).toBe('ready');
      expect(result.current.view.snapshot?.revision).toBe(revision);
      expect(result.current.view.message).toContain('目前顯示上次讀取的課務');
    } else {
      expect(result.current.view.snapshot).toBeNull();
      expect(result.current.view.message).not.toContain('目前顯示上次讀取的課務');
      expect(readTronClassSnapshot(scope, status)).toBeNull();
      const phase = scenario === 'expired-binding' ? 'disconnected' : scenario === 'invalidated-cache' ? 'error' : 'ready';
      expect(result.current.view.phase).toBe(phase);
      if (scenario === 'expired-binding') expect(result.current.view.reconnect).toBe(true);
    }
  },
);

it.each(['same-scope', 'other-scope', 'status-failure'] as const)(
  'only restores a newly available snapshot after verified binding on %s failure',
  async scenario => {
    const { result } = renderHook(() => useTronClassCoursework(options));
    await waitFor(() => expect(result.current.view.phase).toBe('ready'));
    expect(result.current.view.snapshot).toBeNull();
    const pendingStatus = deferred<TronClassConnection>();
    const pendingSync = deferred<TronClassSnapshot>();
    if (scenario === 'status-failure') api.status.mockReturnValueOnce(pendingStatus.promise);
    api.sync.mockReturnValueOnce(pendingSync.promise);
    let reading!: Promise<void>;
    act(() => { reading = result.current.load(true); });
    if (scenario !== 'status-failure') {
      await waitFor(() => expect(api.sync).toHaveBeenCalledTimes(1));
    } else {
      expect(api.status).toHaveBeenCalledTimes(2);
      expect(api.sync).not.toHaveBeenCalled();
    }
    const fresh = snapshot();
    expect(publishTronClassSnapshot(scenario === 'other-scope' ? otherScope : scope,
      revision, fresh, 'all')).toBe(true);
    await act(async () => {
      if (scenario === 'status-failure') pendingStatus.reject(new Error('status unavailable'));
      else pendingSync.reject(new Error('school read unavailable'));
      await reading;
    });
    expect(result.current.view.phase).toBe(scenario === 'status-failure' ? 'error' : 'ready');
    if (scenario === 'status-failure') {
      expect(result.current.view.connection).toBeNull();
      expect(result.current.view.snapshot).toBeNull();
      await act(async () => { await result.current.load(true); });
      expect(api.status).toHaveBeenCalledTimes(2);
      expect(api.sync).not.toHaveBeenCalled();
      await act(async () => { await result.current.load(false); });
      expect(result.current.view.phase).toBe('ready');
      expect(result.current.view.snapshot).toEqual(fresh);
      expect(api.status).toHaveBeenCalledTimes(3);
      expect(api.sync).not.toHaveBeenCalled();
      return;
    }
    if (scenario === 'same-scope') {
      expect(result.current.view.snapshot).toEqual(fresh);
      expect(result.current.view.message).toContain('目前顯示上次讀取的課務');
    } else {
      expect(result.current.view.snapshot).toBeNull();
      expect(result.current.view.message).not.toContain('目前顯示上次讀取的課務');
    }
  },
);

it.each([
  'invalid-time',
  new Date(now - TRONCLASS_SNAPSHOT_MAX_AGE_MS).toISOString(),
  new Date(now + 60_001).toISOString(),
])('does not display or cache an unacceptable successful response timestamp: %s', async fetchedAt => {
  api.sync.mockResolvedValue(snapshot({ fetchedAt }));
  const { result } = renderHook(() => useTronClassCoursework(options));
  await waitFor(() => expect(result.current.view.phase).toBe('ready'));
  await act(async () => result.current.load(true));
  expect(result.current.view).toMatchObject({ phase: 'ready', reconnect: false, snapshot: null });
  expect(result.current.view.message).toContain('本次課務時間無法核對或已過期');
  expect(readTronClassSnapshot(scope, connection())).toBeNull();
});

it('keeps a verified shared snapshot rather than displaying an invalidly dated successful response', async () => {
  const valid = snapshot();
  publishTronClassSnapshot(scope, revision, valid, 'all');
  api.sync.mockResolvedValue(snapshot({ fetchedAt: 'invalid-time', homework: [] }));
  const { result } = renderHook(() => useTronClassCoursework(options));
  await waitFor(() => expect(result.current.view.snapshot).toEqual(valid));
  await act(async () => result.current.load(true));
  expect(result.current.view.snapshot).toEqual(valid);
  expect(result.current.view.message).toContain('目前顯示上次讀取的課務');
  expect(readTronClassSnapshot(scope, connection())).toEqual(valid);
});

it.each(['binding invalidation', 'logout clear'])(
  'does not republish a successful response that arrives after external %s',
  async scenario => {
    const pending = deferred<TronClassSnapshot>();
    api.sync.mockReturnValueOnce(pending.promise);
    const { result } = renderHook(() => useTronClassCoursework(options));
    await waitFor(() => expect(result.current.view.phase).toBe('ready'));
    let reading!: Promise<void>;
    act(() => { reading = result.current.load(true); });
    await waitFor(() => expect(api.sync).toHaveBeenCalledTimes(1));

    act(() => {
      if (scenario === 'logout clear') clearTronClassSnapshotContinuity();
      else invalidateTronClassSnapshot(scope);
    });
    await act(async () => { pending.resolve(snapshot()); await reading; });

    expect(result.current.view.snapshot).toBeNull();
    expect(readTronClassSnapshot(scope, connection())).toBeNull();
    expect(api.sync).toHaveBeenCalledTimes(1);
  },
);

it('retires an in-flight success without evicting a newly published replacement binding', async () => {
  const pending = deferred<TronClassSnapshot>();
  api.sync.mockReturnValueOnce(pending.promise);
  const { result } = renderHook(() => useTronClassCoursework(options));
  await waitFor(() => expect(result.current.view.phase).toBe('ready'));
  let reading!: Promise<void>;
  act(() => { reading = result.current.load(true); });
  await waitFor(() => expect(api.sync).toHaveBeenCalledTimes(1));
  const replacementRevision = 'd'.repeat(32);
  const replacementConnection = connection({ revision: replacementRevision, account: 'student-two' });
  const replacement = snapshot({ revision: replacementRevision,
    homework: [{ ...snapshot().homework[0], title: '乙的作業' }] });
  api.status.mockResolvedValue(replacementConnection);
  act(() => {
    invalidateTronClassSnapshot(scope);
    publishTronClassSnapshot(scope, replacementRevision, replacement, 'all');
  });
  await act(async () => { pending.resolve(snapshot()); await reading; });

  expect(result.current.view.snapshot?.homework[0]?.title).not.toBe('甲的作業');
  expect(readTronClassSnapshot(scope, replacementConnection)).toEqual(replacement);
  expect(api.sync).toHaveBeenCalledTimes(1);
});

it.each(['TRONCLASS_BINDING_CHANGED', 'SESSION_CHANGED'])(
  'ignores an old %s response after another consumer replaces the binding',
  async code => {
    const pending = deferred<TronClassSnapshot>();
    api.sync.mockReturnValueOnce(pending.promise);
    const onSessionInvalidated = vi.fn();
    const { result } = renderHook(() => useTronClassCoursework({ ...options, onSessionInvalidated }));
    await waitFor(() => expect(result.current.view.phase).toBe('ready'));
    let reading!: Promise<void>;
    act(() => { reading = result.current.load(true); });
    await waitFor(() => expect(api.sync).toHaveBeenCalledTimes(1));
    const replacementRevision = 'd'.repeat(32);
    const replacementConnection = connection({ revision: replacementRevision, account: 'student-two' });
    const replacement = snapshot({ revision: replacementRevision });
    api.status.mockResolvedValue(replacementConnection);
    act(() => {
      invalidateTronClassSnapshot(scope);
      publishTronClassSnapshot(scope, replacementRevision, replacement, 'all');
    });
    await act(async () => {
      pending.reject(new TronClassRequestError(code, '舊請求失效', 409));
      await reading;
    });

    expect(readTronClassSnapshot(scope, replacementConnection)).toEqual(replacement);
    expect(onSessionInvalidated).not.toHaveBeenCalled();
  },
);

it('immediately hides invalidated coursework in a mounted consumer without another school read', async () => {
  publishTronClassSnapshot(scope, revision, snapshot(), 'all');
  const { result } = renderHook(() => useTronClassCoursework(options));
  await waitFor(() => expect(result.current.view.snapshot?.revision).toBe(revision));

  act(() => invalidateTronClassSnapshot(scope));

  expect(result.current.view.snapshot).toBeNull();
  expect(api.sync).not.toHaveBeenCalled();
});

it('ignores a delayed binding status after another consumer accepts a replacement', async () => {
  const pending = deferred<TronClassConnection>();
  api.status.mockReturnValueOnce(pending.promise);
  const { result } = renderHook(() => useTronClassCoursework(options));
  const replacementRevision = 'd'.repeat(32);
  const replacementConnection = connection({ revision: replacementRevision, account: 'student-two' });
  const replacement = snapshot({ revision: replacementRevision });
  api.status.mockResolvedValue(replacementConnection);
  act(() => {
    invalidateTronClassSnapshot(scope);
    publishTronClassSnapshot(scope, replacementRevision, replacement, 'all');
  });
  await act(async () => pending.resolve(connection()));

  expect(result.current.view.connection?.revision).not.toBe(revision);
  expect(readTronClassSnapshot(scope, replacementConnection)).toEqual(replacement);
  expect(api.sync).not.toHaveBeenCalled();
});

it('hides a reused snapshot at its memory deadline even when the server clock is ahead', async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  api.status.mockResolvedValue(connection({ expiresAt: new Date(now + 2 * TRONCLASS_SNAPSHOT_MAX_AGE_MS).toISOString() }));
  const value = snapshot({ fetchedAt: new Date(now + 60_000).toISOString() });
  expect(publishTronClassSnapshot(scope, revision, value, 'all')).toBe(true);
  vi.mocked(Date.now).mockReturnValue(now + TRONCLASS_SNAPSHOT_MAX_AGE_MS - 15_000);
  const { result } = renderHook(() => useTronClassCoursework(options));
  await act(async () => {});
  expect(result.current.view.snapshot).toEqual(value);
  vi.mocked(Date.now).mockReturnValue(now + TRONCLASS_SNAPSHOT_MAX_AGE_MS - 1);
  await act(async () => { vi.advanceTimersByTime(14_999); });
  expect(result.current.view.snapshot).toEqual(value);
  vi.mocked(Date.now).mockReturnValue(now + TRONCLASS_SNAPSHOT_MAX_AGE_MS);
  await act(async () => { vi.advanceTimersByTime(1); });
  expect(result.current.view.snapshot).toBeNull();
  expect(api.status).toHaveBeenCalledTimes(1);
  expect(api.sync).not.toHaveBeenCalled();
});

it.each(['replacement', 'expired-cache', 'changed-binding'] as const)(
  'rechecks status only when a visible ready view detects a same-binding replacement: %s',
  async scenario => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const status = connection({ expiresAt: new Date(now + 2 * TRONCLASS_SNAPSHOT_MAX_AGE_MS).toISOString() });
    api.status.mockResolvedValue(status);
    publishTronClassSnapshot(scope, revision, snapshot(), 'all');
    const { result } = renderHook(() => useTronClassCoursework(options));
    await act(async () => {});
    expect(result.current.view.snapshot?.homework).toHaveLength(1);

    const later = now + 1_000;
    const next = snapshot({ fetchedAt: new Date(later).toISOString(), homework: [] });
    const pending = deferred<TronClassConnection>();
    api.status.mockReturnValueOnce(pending.promise);
    if (scenario !== 'expired-cache') {
      vi.mocked(Date.now).mockReturnValue(later);
      expect(publishTronClassSnapshot(scope, revision, next, 'all')).toBe(true);
    }
    vi.mocked(Date.now).mockReturnValue(now +
      (scenario === 'expired-cache' ? TRONCLASS_SNAPSHOT_MAX_AGE_MS : 60_000));
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(result.current.view.snapshot).toBeNull();
    expect(api.sync).not.toHaveBeenCalled();

    if (scenario === 'expired-cache') {
      expect(api.status).toHaveBeenCalledTimes(1);
      expect(result.current.view.phase).toBe('ready');
      return;
    }
    expect(api.status).toHaveBeenCalledTimes(2);
    expect(result.current.view.phase).toBe('checking');
    await act(async () => pending.resolve(scenario === 'changed-binding'
      ? { ...status, revision: 'd'.repeat(32) } : status));
    expect(result.current.view.phase).toBe('ready');
    expect(result.current.view.snapshot).toEqual(scenario === 'replacement' ? next : null);
    expect(api.sync).not.toHaveBeenCalled();
  },
);

it.each(['same-scope', 'other-scope', 'revoked-binding'] as const)(
  'checks for a first shared snapshot on a mounted empty view: %s',
  async scenario => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const status = connection({ expiresAt: new Date(now + 600_000).toISOString() });
    api.status.mockResolvedValue(status);
    const { result } = renderHook(() => useTronClassCoursework(options));
    await act(async () => {});
    expect(result.current.view).toMatchObject({ phase: 'ready', snapshot: null });

    // Empty-cache checks must not generate status or school requests.
    vi.mocked(Date.now).mockReturnValue(now + 60_000);
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(api.status).toHaveBeenCalledTimes(1);
    const value = snapshot({ fetchedAt: new Date(now + 60_000).toISOString() });
    expect(publishTronClassSnapshot(scenario === 'other-scope' ? otherScope : scope,
      revision, value, 'all')).toBe(true);
    const pending = deferred<TronClassConnection>();
    api.status.mockReturnValueOnce(pending.promise);
    vi.mocked(Date.now).mockReturnValue(now + 120_000);
    await act(async () => { vi.advanceTimersByTime(60_000); });
    expect(result.current.view.snapshot).toBeNull();
    expect(api.sync).not.toHaveBeenCalled();
    if (scenario === 'other-scope') {
      expect(api.status).toHaveBeenCalledTimes(1);
      expect(result.current.view.phase).toBe('ready');
      return;
    }
    expect(api.status).toHaveBeenCalledTimes(2);
    expect(result.current.view.phase).toBe('checking');
    await act(async () => pending.resolve(scenario === 'revoked-binding'
      ? { ...status, connected: false, revision: null } : status));
    expect(result.current.view.snapshot).toEqual(scenario === 'same-scope' ? value : null);
    expect(result.current.view.phase).toBe(scenario === 'same-scope' ? 'ready' : 'disconnected');
    expect(api.sync).not.toHaveBeenCalled();
  },
);

it.each([
  ['status', 'resolve'], ['status', 'reject'],
  ['sync', 'resolve'], ['sync', 'reject'],
  ['status', 'revoked-session'], ['sync', 'revoked-session'],
] as const)(
  'recovers a mounted view when guard capacity retires an in-flight %s (%s) without a notification',
  async (stage, outcome) => {
    const pendingStatus = deferred<TronClassConnection>();
    const pendingSync = deferred<TronClassSnapshot>();
    if (stage === 'status') api.status.mockReturnValueOnce(pendingStatus.promise);
    else api.sync.mockReturnValueOnce(pendingSync.promise);
    const onSessionInvalidated = vi.fn();
    const { result } = renderHook(() => useTronClassCoursework({ ...options, onSessionInvalidated }));
    let reading: Promise<void> | undefined;
    if (stage === 'sync') {
      await waitFor(() => expect(result.current.view.phase).toBe('ready'));
      act(() => { reading = result.current.load(true); });
      await waitFor(() => expect(api.sync).toHaveBeenCalledTimes(1));
    }
    expect(result.current.view.phase).toBe(stage === 'status' ? 'checking' : 'reading');
    // Fill the bounded guard map without issuing any invalidation notification.
    for (let i = 0; i < 8; i++) {
      captureTronClassSnapshotGuard({ ...scope, context: `capacity-scope-${i}` });
    }
    await act(async () => {
      if (outcome !== 'resolve') {
        const error = outcome === 'revoked-session'
          ? new TronClassRequestError('SESSION_CHANGED', '舊登入已撤銷', 409)
          : new Error('retired request failed');
        if (stage === 'status') pendingStatus.reject(error);
        else pendingSync.reject(error);
      } else if (stage === 'status') pendingStatus.resolve(connection());
      else pendingSync.resolve(snapshot());
      await reading;
    });
    expect(result.current.view).toMatchObject({
      phase: 'error', snapshot: null, connection: null, reconnect: false,
    });
    expect(readTronClassSnapshot(scope, connection())).toBeNull();
    expect(onSessionInvalidated).not.toHaveBeenCalled();
    await act(async () => result.current.load(false));
    expect(result.current.view).toMatchObject({ phase: 'ready', connection: connection(), snapshot: null });
    expect(api.sync).toHaveBeenCalledTimes(stage === 'sync' ? 1 : 0);
  },
);

describe('automatic reads', () => {
  const auto: TronClassCourseworkOptions = { ...options, autoRead: true };

  it('reads once after verifying the binding, without a button press', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const { result } = renderHook(() => useTronClassCoursework(auto));
    await waitFor(() => expect(result.current.view.snapshot?.homework).toHaveLength(1));
    expect(result.current.view).toMatchObject({ phase: 'ready', message: '' });
    expect(api.status).toHaveBeenCalledTimes(1);
    expect(api.sync).toHaveBeenCalledTimes(1);
    expect(api.sync.mock.calls[0][2]).toBe(revision);
    expect(readTronClassSnapshot(scope, connection())).not.toBeNull();
    // Focus only verifies status and reuses the shared snapshot.
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(api.sync).toHaveBeenCalledTimes(1);
  });

  it('shares one school read between views that open at the same time', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const pending = deferred<TronClassSnapshot>();
    api.sync.mockReturnValueOnce(pending.promise);
    const home = renderHook(() => useTronClassCoursework(auto));
    const calendar = renderHook(() => useTronClassCoursework(auto));
    await waitFor(() => expect(calendar.result.current.view.phase).toBe('reading'));
    expect(home.result.current.view.phase).toBe('reading');
    expect(api.sync).toHaveBeenCalledTimes(1);
    await act(async () => pending.resolve(snapshot()));
    expect(home.result.current.view.snapshot?.homework).toHaveLength(1);
    expect(calendar.result.current.view.snapshot?.homework).toHaveLength(1);
    expect(api.sync).toHaveBeenCalledTimes(1);
  });

  it('keeps the shared read for a remaining view when another view leaves', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const pending = deferred<TronClassSnapshot>();
    api.sync.mockReturnValueOnce(pending.promise);
    const home = renderHook(() => useTronClassCoursework(auto));
    const calendar = renderHook(() => useTronClassCoursework(auto));
    await waitFor(() => expect(calendar.result.current.view.phase).toBe('reading'));
    const signal = api.sync.mock.calls[0][1] as AbortSignal;
    home.unmount();
    expect(signal.aborted).toBe(false);
    await act(async () => pending.resolve(snapshot()));
    expect(calendar.result.current.view.snapshot?.homework).toHaveLength(1);
    calendar.unmount();
  });

  it('stops the shared read once every view leaves', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    api.sync.mockReturnValueOnce(new Promise(() => {}));
    const home = renderHook(() => useTronClassCoursework(auto));
    await waitFor(() => expect(home.result.current.view.phase).toBe('reading'));
    const signal = api.sync.mock.calls[0][1] as AbortSignal;
    home.unmount();
    expect(signal.aborted).toBe(true);
  });

  it('does not retry an automatic read on every focus after a failure', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    api.sync.mockRejectedValueOnce(new TronClassRequestError('TRONCLASS_READ_TIMEOUT', 'slow'));
    const { result } = renderHook(() => useTronClassCoursework(auto));
    await waitFor(() => expect(result.current.view.message).toContain('slow'));
    expect(result.current.view.phase).toBe('ready');
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(api.status).toHaveBeenCalledTimes(3);
    expect(api.sync).toHaveBeenCalledTimes(1);
    // An explicit read is still available right away.
    await act(async () => result.current.load(true));
    expect(api.sync).toHaveBeenCalledTimes(2);
    expect(result.current.view.snapshot?.homework).toHaveLength(1);
  });

  it('waits for confirmation instead of reading a replaced school account', async () => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
    const { result } = renderHook(() => useTronClassCoursework(auto));
    await waitFor(() => expect(result.current.view.snapshot).not.toBeNull());
    api.status.mockResolvedValue(connection({ revision: 'd'.repeat(32), account: 'student-two' }));
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(result.current.view).toMatchObject({ phase: 'ready', snapshot: null });
    expect(result.current.view.message).toContain('帳號已變更');
    expect(api.sync).toHaveBeenCalledTimes(1);
  });

  it('never reads automatically in a hidden tab or for a disconnected binding', async () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    const hidden = renderHook(() => useTronClassCoursework(auto));
    await act(async () => {});
    expect(api.status).not.toHaveBeenCalled();
    hidden.unmount();
    visibility.mockReturnValue('visible');
    api.status.mockResolvedValue(connection({ connected: false }));
    const { result } = renderHook(() => useTronClassCoursework(auto));
    await waitFor(() => expect(result.current.view.phase).toBe('disconnected'));
    expect(api.sync).not.toHaveBeenCalled();
  });
});
