import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { useTodayCoursework } from './useTodayCoursework';
import type { TronClassCourseworkView } from './useTronClassCoursework';

const state = vi.hoisted(() => ({ view: null as TronClassCourseworkView | null, load: vi.fn() }));
vi.mock('./useTronClassCoursework', () => ({ useTronClassCoursework: () => ({ view: state.view!, load: state.load }) }));
const options = { session: { accountId: 'alice', context: 'a'.repeat(43) }, schoolId: 'pu' };
beforeEach(() => {
  state.load.mockReset().mockResolvedValue(undefined);
  state.view = { phase: 'checking', connection: null, snapshot: null, message: '', reconnect: false };
});
function connected() {
  state.view = { ...state.view!, phase: 'ready', connection: {
    schoolId: 'pu', connected: true, revision: 'a'.repeat(32), account: 'student', userName: '', expiresAt: null,
  } };
}

it('reads once after the binding is checked, without another button press or a failure retry loop', async () => {
  const hook = renderHook(() => useTodayCoursework(options));
  expect(state.load).not.toHaveBeenCalled();
  connected(); hook.rerender();
  await waitFor(() => expect(state.load).toHaveBeenCalledExactlyOnceWith(true));
  state.view = { ...state.view!, phase: 'reading' }; hook.rerender();
  state.view = { ...state.view!, phase: 'ready', message: '校方暫時無法連線' }; hook.rerender();
  expect(state.load).toHaveBeenCalledTimes(1);
});

it('shares an existing snapshot and does not trigger a second school read', () => {
  connected();
  state.view!.snapshot = { revision: 'a'.repeat(32), fetchedAt: new Date().toISOString(),
    courses: [], homework: [], materials: [], announcements: [], partial: false, errors: [] };
  const hook = renderHook(() => useTodayCoursework(options));
  expect(hook.result.current.view.snapshot).toBe(state.view!.snapshot);
  expect(state.load).not.toHaveBeenCalled();
});

it('renews a previously successful snapshot after expiry without retrying a failed renewal repeatedly', async () => {
  connected();
  const hook = renderHook(() => useTodayCoursework(options));
  await waitFor(() => expect(state.load).toHaveBeenCalledTimes(1));
  state.view = { ...state.view!, snapshot: { revision: 'a'.repeat(32), fetchedAt: new Date().toISOString(),
    courses: [], homework: [], materials: [], announcements: [], partial: false, errors: [] } };
  hook.rerender();
  expect(state.load).toHaveBeenCalledTimes(1);
  state.view = { ...state.view!, snapshot: null, message: '上次課務已過期或更新，請重新讀取。' };
  hook.rerender();
  await waitFor(() => expect(state.load).toHaveBeenCalledTimes(2));
  state.view = { ...state.view!, phase: 'reading' }; hook.rerender();
  state.view = { ...state.view!, phase: 'ready', message: '校方暫時無法連線' }; hook.rerender();
  expect(state.load).toHaveBeenCalledTimes(2);
});

it('requires a fresh connected state and a different scope before another automatic attempt', async () => {
  connected();
  const hook = renderHook(props => useTodayCoursework(props), { initialProps: options });
  await waitFor(() => expect(state.load).toHaveBeenCalledTimes(1));
  state.view = { ...state.view!, phase: 'checking', connection: null };
  hook.rerender({ ...options, session: { accountId: 'bob', context: 'b'.repeat(43) } });
  expect(state.load).toHaveBeenCalledTimes(1);
  connected(); hook.rerender({ ...options, session: { accountId: 'bob', context: 'b'.repeat(43) } });
  await waitFor(() => expect(state.load).toHaveBeenCalledTimes(2));
});
