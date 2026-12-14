import { StrictMode, type ReactNode } from 'react';
import { act, cleanup, fireEvent, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createTronClassClient, TronClassRequestError } from './tronClassIntegrationClient';
import type { TronClassConnection, TronClassCourseIndex } from './tronClassIntegrationTypes';
import {
  clearTronClassSnapshotContinuity,
  notifyTronClassConnectionSettled,
} from './tronClassSnapshotContinuity';
import { clearTronClassTimetableSnapshots } from './tronClassTimetableSnapshot';
import { useTronClassTimetable } from './useTronClassTimetable';

const api = vi.hoisted(() => ({ status: vi.fn(), courses: vi.fn() }));
vi.mock('./tronClassIntegrationClient', async (original) => ({
  ...(await original<typeof import('./tronClassIntegrationClient')>()),
  createTronClassClient: vi.fn(() => api),
}));

type Options = Parameters<typeof useTronClassTimetable>[0];
const now = Date.parse('2026-12-14T03:00:00.000Z');
const revision = 'a'.repeat(32);
const nextRevision = 'b'.repeat(32);
const session = { accountId: 'pa_alice', context: 'a'.repeat(43) };
const options: Options = { session, schoolId: 'pu', loginRevision: revision };

function connection(binding = revision): TronClassConnection {
  return {
    schoolId: 'pu',
    connected: true,
    revision: binding,
    account: 'synthetic-student',
    userName: '測試學生',
    expiresAt: new Date(now + 24 * 60 * 60_000).toISOString(),
  };
}

function courseIndex(name = '資料庫課表', binding = revision): TronClassCourseIndex {
  return {
    kind: 'course-index',
    revision: binding,
    fetchedAt: new Date(Date.now()).toISOString(),
    courses: [
      {
        id: 12,
        name,
        code: 'DB101',
        teachers: [],
        semester: '1151',
        status: 'ongoing',
        href: 'https://tronclass.pu.edu.tw/course/12/content',
        courseRole: 'student',
        studentAuthorized: true,
        datedMeetings: [
          { date: '2026-12-15', startTime: '09:00', endTime: '10:00', location: 'A101' },
        ],
        scheduleWindow: { startDate: '2026-12-14', endDate: '2026-12-27' },
      },
    ],
    errors: [],
    partial: false,
  };
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

async function settle() {
  await act(async () => {
    await Promise.resolve();
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  clearTronClassTimetableSnapshots();
  clearTronClassSnapshotContinuity();
  vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible');
  api.status.mockReset().mockImplementation(async () => connection());
  api.courses.mockReset().mockImplementation(async () => courseIndex());
  vi.mocked(createTronClassClient).mockClear();
});

afterEach(() => {
  cleanup();
  clearTronClassTimetableSnapshots();
  clearTronClassSnapshotContinuity();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it.each([
  { session: null, schoolId: 'pu' },
  { session, schoolId: 'nthu' },
  { session, schoolId: 'pu', paused: true },
] satisfies Options[])(
  'does not check a binding or request timetable data while disabled: %j',
  async (input) => {
    const { result } = renderHook(() => useTronClassTimetable(input));
    await settle();
    expect(result.current.view).toMatchObject({
      phase: 'disabled',
      connection: null,
      snapshot: null,
    });
    await act(async () => {
      await result.current.load(true);
    });
    expect(createTronClassClient).not.toHaveBeenCalled();
    expect(api.status).not.toHaveBeenCalled();
    expect(api.courses).not.toHaveBeenCalled();
  },
);

it.each([undefined, revision])(
  'validates the initial binding before the first automatic timetable read (login hint %s)',
  async (loginRevision) => {
    const pending = deferred<TronClassConnection>();
    api.status.mockReturnValueOnce(pending.promise);
    const { result } = renderHook(() =>
      useTronClassTimetable({
        session,
        schoolId: 'pu',
        ...(loginRevision ? { loginRevision } : {}),
      }),
    );
    await settle();
    expect(result.current.view).toMatchObject({ phase: 'checking', snapshot: null });
    expect(api.status).toHaveBeenCalledTimes(1);
    expect(api.courses).not.toHaveBeenCalled();

    await act(async () => {
      pending.resolve(connection());
    });
    expect(api.courses).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal), revision, true);
    expect(result.current.view).toMatchObject({
      phase: 'ready',
      snapshot: { kind: 'saved-timetable', revision, courses: [{ id: 12, name: '資料庫課表' }] },
    });
    expect(result.current.view.snapshot?.courses[0]).not.toHaveProperty('courseRole');
    expect(result.current.view.snapshot?.courses[0]).not.toHaveProperty('studentAuthorized');
  },
);

it('does not request a timetable before the school account is connected', async () => {
  api.status.mockResolvedValueOnce({
    ...connection(),
    connected: false,
    revision: null,
    account: null,
  });
  const { result } = renderHook(() => useTronClassTimetable(options));
  await settle();
  expect(result.current.view).toMatchObject({ phase: 'disconnected', snapshot: null });
  expect(api.status).toHaveBeenCalledTimes(1);
  expect(api.courses).not.toHaveBeenCalled();
});

it('shares the first in-flight timetable read across multiple consumers and StrictMode mounts', async () => {
  const pending = deferred<TronClassCourseIndex>();
  api.courses.mockReturnValueOnce(pending.promise);
  const wrapper = ({ children }: { children: ReactNode }) => <StrictMode>{children}</StrictMode>;
  const first = renderHook(() => useTronClassTimetable(options), { wrapper });
  const second = renderHook(() => useTronClassTimetable({ ...options, schoolId: 'tw-pu' }), {
    wrapper,
  });
  await settle();
  expect(createTronClassClient).toHaveBeenCalledExactlyOnceWith({
    kind: 'platform',
    context: session.context,
  });
  expect(api.status).toHaveBeenCalledTimes(1);
  expect(api.courses).toHaveBeenCalledTimes(1);
  expect(first.result.current.view.phase).toBe('reading');
  expect(second.result.current.view.phase).toBe('reading');

  first.unmount();
  const remounted = renderHook(() => useTronClassTimetable(options), { wrapper });
  await settle();
  expect(api.courses).toHaveBeenCalledTimes(1);
  await act(async () => {
    pending.resolve(courseIndex());
  });
  expect(second.result.current.view.snapshot?.courses[0]?.name).toBe('資料庫課表');
  expect(remounted.result.current.view.snapshot?.courses[0]?.name).toBe('資料庫課表');
  expect(api.courses).toHaveBeenCalledTimes(1);
});

it('keeps the saved timetable on remount, focus, pageshow, visibility changes and after five minutes', async () => {
  const first = renderHook(() => useTronClassTimetable(options));
  await settle();
  const fetchedAt = first.result.current.view.snapshot?.fetchedAt;
  expect(first.result.current.view.phase).toBe('ready');
  first.unmount();

  const second = renderHook(() => useTronClassTimetable(options));
  await settle();
  expect(api.status).toHaveBeenCalledTimes(2);
  for (const dispatch of [
    () => fireEvent.focus(window),
    () => fireEvent(window, new Event('pageshow')),
    () => fireEvent(document, new Event('visibilitychange')),
  ]) {
    await act(async () => {
      dispatch();
    });
    expect(second.result.current.view.phase).toBe('ready');
    expect(second.result.current.view.snapshot?.fetchedAt).toBe(fetchedAt);
    expect(api.courses).toHaveBeenCalledTimes(1);
  }
  await act(async () => {
    await vi.advanceTimersByTimeAsync(5 * 60_000 + 1);
  });
  await act(async () => {
    fireEvent.focus(window);
  });
  expect(second.result.current.view).toMatchObject({ phase: 'ready', snapshot: { fetchedAt } });
  expect(api.courses).toHaveBeenCalledTimes(1);
});

it('makes one new timetable request only after an explicit manual refresh', async () => {
  const { result } = renderHook(() => useTronClassTimetable(options));
  await settle();
  expect(api.courses).toHaveBeenCalledTimes(1);
  vi.setSystemTime(now + 60_000);
  api.courses.mockResolvedValueOnce(courseIndex('更新後課表'));
  await act(async () => {
    await result.current.load(true);
  });
  expect(api.status).toHaveBeenCalledTimes(2);
  expect(api.courses).toHaveBeenCalledTimes(2);
  expect(result.current.view.snapshot?.courses[0]?.name).toBe('更新後課表');
  expect(result.current.view.snapshot?.fetchedAt).toBe(new Date(now + 60_000).toISOString());
  await act(async () => {
    await result.current.load(false);
  });
  expect(api.courses).toHaveBeenCalledTimes(2);
});

it('coalesces concurrent manual refreshes from multiple consumers without focus aborting their request', async () => {
  const first = renderHook(() => useTronClassTimetable(options));
  const second = renderHook(() => useTronClassTimetable(options));
  await settle();
  const pending = deferred<TronClassCourseIndex>();
  api.courses.mockReturnValueOnce(pending.promise);
  let firstLoad!: Promise<void>;
  let secondLoad!: Promise<void>;
  act(() => {
    firstLoad = first.result.current.load(true);
    secondLoad = second.result.current.load(true);
  });
  await settle();
  expect(api.status).toHaveBeenCalledTimes(2);
  expect(api.courses).toHaveBeenCalledTimes(2);
  const signal = api.courses.mock.calls[1][0] as AbortSignal;
  await act(async () => {
    fireEvent.focus(window);
    fireEvent(window, new Event('pageshow'));
    fireEvent(document, new Event('visibilitychange'));
  });
  expect(signal.aborted).toBe(false);
  expect(api.courses).toHaveBeenCalledTimes(2);
  await act(async () => {
    pending.resolve(courseIndex('共同更新課表'));
    await Promise.all([firstLoad, secondLoad]);
  });
  expect(first.result.current.view.snapshot?.courses[0]?.name).toBe('共同更新課表');
  expect(second.result.current.view.snapshot?.courses[0]?.name).toBe('共同更新課表');
});

it('does not repeat a failed first timetable request on navigation or focus and permits manual retry', async () => {
  api.courses.mockRejectedValueOnce(
    new TronClassRequestError('READ_UNAVAILABLE', '目前讀不到課表。', 503),
  );
  const first = renderHook(() => useTronClassTimetable(options));
  await settle();
  expect(first.result.current.view).toMatchObject({ phase: 'error', snapshot: null });
  first.unmount();
  const second = renderHook(() => useTronClassTimetable(options));
  await settle();
  await act(async () => {
    fireEvent.focus(window);
    fireEvent(window, new Event('pageshow'));
    await vi.advanceTimersByTimeAsync(5 * 60_000 + 1);
  });
  expect(second.result.current.view.phase).toBe('error');
  expect(api.courses).toHaveBeenCalledTimes(1);
  await act(async () => {
    await second.result.current.load(true);
  });
  expect(api.courses).toHaveBeenCalledTimes(2);
  expect(second.result.current.view.snapshot?.courses[0]?.name).toBe('資料庫課表');
});

it.each([
  { label: 'platform owner', next: { ...options, session: { ...session, accountId: 'pa_bob' } } },
  {
    label: 'login context',
    next: { ...options, session: { ...session, context: 'b'.repeat(43) } },
  },
])('does not show a late response from the previous $label in the new scope', async ({ next }) => {
  const pending = deferred<TronClassCourseIndex>();
  api.courses
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(courseIndex('新登入的課表'));
  const observed: string[][] = [];
  const { result, rerender } = renderHook(
    (input: Options) => {
      const state = useTronClassTimetable(input);
      observed.push(state.view.snapshot?.courses.map((course) => course.name) ?? []);
      return state;
    },
    { initialProps: options },
  );
  await settle();
  expect(api.courses).toHaveBeenCalledTimes(1);
  const beforeSwitch = observed.length;
  rerender(next);
  expect(result.current.view.snapshot).toBeNull();
  await settle();
  expect(result.current.view.snapshot?.courses[0]?.name).toBe('新登入的課表');
  await act(async () => {
    pending.resolve(courseIndex('舊登入遲到的課表'));
  });
  expect(result.current.view.snapshot?.courses[0]?.name).toBe('新登入的課表');
  expect(observed.slice(beforeSwitch).flat()).not.toContain('舊登入遲到的課表');
  expect(api.courses).toHaveBeenCalledTimes(2);
  await act(async () => {
    fireEvent.focus(window);
  });
  expect(result.current.view.snapshot?.courses[0]?.name).toBe('新登入的課表');
  expect(api.courses).toHaveBeenCalledTimes(2);
});

it('shares the pending response when login metadata arrives after the first consumer mounts', async () => {
  const pending = deferred<TronClassCourseIndex>();
  api.courses.mockReturnValueOnce(pending.promise);
  const first = renderHook((input: Options) => useTronClassTimetable(input), {
    initialProps: { session, schoolId: 'pu' } as Options,
  });
  await settle();
  expect(api.courses).toHaveBeenCalledTimes(1);
  first.rerender(options);
  const second = renderHook(() => useTronClassTimetable(options));
  await settle();
  expect(createTronClassClient).toHaveBeenCalledTimes(1);
  expect(api.courses).toHaveBeenCalledTimes(1);
  await act(async () => {
    pending.resolve(courseIndex());
  });
  expect(first.result.current.view.snapshot?.courses[0]?.name).toBe('資料庫課表');
  expect(second.result.current.view.snapshot?.courses[0]?.name).toBe('資料庫課表');
  expect(api.courses).toHaveBeenCalledTimes(1);
});

it.each([revision, nextRevision])('uses the verified new binding after reconnect and ignores the previous binding response (login hint %s)', async (loginHint) => {
  const pending = deferred<TronClassCourseIndex>();
  api.courses
    .mockReturnValueOnce(pending.promise)
    .mockResolvedValueOnce(courseIndex('新校方帳號課表', nextRevision));
  const { result, rerender } = renderHook(useTronClassTimetable, { initialProps: options });
  await settle();
  const oldSignal = api.courses.mock.calls[0][0] as AbortSignal;
  api.status.mockResolvedValue(connection(nextRevision));
  act(() => {
    rerender({ ...options, loginRevision: loginHint });
    notifyTronClassConnectionSettled({ kind: 'platform', ...session, schoolId: 'pu' });
  });
  await settle();
  expect(oldSignal.aborted).toBe(true);
  expect(api.courses).toHaveBeenLastCalledWith(expect.any(AbortSignal), nextRevision, true);
  expect(result.current.view.snapshot).toMatchObject({
    revision: nextRevision,
    courses: [{ name: '新校方帳號課表' }],
  });
  await act(async () => {
    pending.resolve(courseIndex('舊校方帳號遲到的課表'));
  });
  expect(result.current.view.snapshot).toMatchObject({
    revision: nextRevision,
    courses: [{ name: '新校方帳號課表' }],
  });
  expect(api.courses).toHaveBeenCalledTimes(2);
});
