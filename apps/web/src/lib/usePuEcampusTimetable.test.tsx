import { StrictMode } from 'react';
import { act, cleanup, fireEvent, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { usePuEcampusTimetable } from './usePuEcampusTimetable';
import { clearPuTimetableSnapshots } from './puTimetableSnapshot';
import { createPuTimetableClient } from './puTimetableClient';
import { stashPuTimetableLogin } from './ecampusCourseTimes';

const state = vi.hoisted(() => ({ auth: {} as Record<string, unknown>, nuni: null as Record<string, unknown> | null,
  api: { status: vi.fn(), read: vi.fn(), connect: vi.fn(), claimLogin: vi.fn() } }));
vi.mock('@/components/AuthGuard', () => ({ useOptionalAuth: () => state.auth }));
vi.mock('@/features/nuni/Session', () => ({ useOptionalNuniSession: () => state.nuni }));
vi.mock('./puTimetableClient', async original => ({ ...(await original<typeof import('./puTimetableClient')>()), createPuTimetableClient: vi.fn(() => state.api) }));
const revision = 'a'.repeat(32), now = Date.parse('2026-12-14T00:00:00Z');
const user = { uid: 'student-a', metadata: { lastSignInTime: new Date(now).toUTCString() }, getIdToken: async () => 'fixture-token' };
const status = { kind: 'pu-timetable-connection', ownerUid: user.uid, schoolId: 'pu', connected: true, revision, expiresAt: new Date(now + 86_400_000).toISOString() };
const value = { kind: 'pu-timetable', ownerUid: user.uid, schoolId: 'pu', revision, expiresAt: status.expiresAt,
  fetchedAt: new Date(now).toISOString(), semester: '1151', partial: false,
  courses: [{ code: 'C', name: '資料庫', meetings: [{ dayOfWeek: 1, startPeriod: 2, endPeriod: 2, startTime: '09:10', endTime: '10:00', location: 'A101' }] }] };
beforeEach(() => {
  vi.useFakeTimers({ now, toFake: ['Date'] }); clearPuTimetableSnapshots(); sessionStorage.clear();
  state.auth = { user, loading: false, error: null }; state.nuni = null;
  state.api.status.mockReset().mockResolvedValue(status); state.api.read.mockReset().mockResolvedValue(value);
  state.api.connect.mockReset().mockResolvedValue(value); vi.mocked(createPuTimetableClient).mockClear();
  state.api.claimLogin.mockReset().mockResolvedValue({ kind: 'pu-timetable-login-result', ownerUid: user.uid,
    schoolId: 'pu', connection: status, snapshot: value });
});
afterEach(() => { cleanup(); clearPuTimetableSnapshots(); vi.useRealTimers(); vi.restoreAllMocks(); });
it('shares the first login read across consumers and StrictMode, navigation and browser focus', async () => {
  const first = renderHook(() => [usePuEcampusTimetable('pu'), usePuEcampusTimetable('pu')], { wrapper: StrictMode });
  await waitFor(() => expect(first.result.current[0].records).toHaveLength(1));
  expect(state.api.read).toHaveBeenCalledTimes(1);
  first.unmount();
  const next = renderHook(() => usePuEcampusTimetable('pu'));
  await waitFor(() => expect(next.result.current.records).toHaveLength(1));
  fireEvent.focus(window); fireEvent(window, new Event('pageshow'));
  await act(async () => {}); expect(state.api.read).toHaveBeenCalledTimes(1);
  await act(async () => { await Promise.all([next.result.current.reload(), next.result.current.reload()]); });
  expect(state.api.read).toHaveBeenCalledTimes(2);
});
it('waits for the school bridge and keeps persistence during a temporary identity check', async () => {
  state.auth = { user: null, loading: true, error: null };
  const hook = renderHook(() => usePuEcampusTimetable('pu'));
  await act(async () => {}); expect(state.api.status).not.toHaveBeenCalled();
  state.auth = { user, loading: false, error: null }; hook.rerender();
  await waitFor(() => expect(hook.result.current.records).toHaveLength(1));
  state.auth = { user: null, loading: true, error: null }; hook.rerender();
  expect(hook.result.current.records).toEqual([]); expect(localStorage.length).toBeGreaterThan(0);
  state.auth = { user, loading: false, error: null }; hook.rerender();
  await waitFor(() => expect(hook.result.current.records).toHaveLength(1));
  expect(state.api.read).toHaveBeenCalledTimes(1);
});
it('does not connect or read on first mount without a saved E-campus session or login receipt', async () => {
  state.api.status.mockResolvedValue({ ...status, connected: false, revision: null, expiresAt: null });
  const hook = renderHook(() => usePuEcampusTimetable('pu'));
  await act(async () => {});
  expect(hook.result.current.connected).toBe(false);
  expect(hook.result.current.records).toEqual([]);
  expect(state.api.status).toHaveBeenCalledTimes(1);
  expect(state.api.read).not.toHaveBeenCalled();
  expect(state.api.connect).not.toHaveBeenCalled();
  expect(state.api.claimLogin).not.toHaveBeenCalled();
});

it('does not require a TronClass login revision and does not request unsupported schools', async () => {
  state.nuni = { session: { platformAccountId: 'pa_a', context: 'context-a' }, loading: false, error: '', pendingLogout: false };
  const hook = renderHook(({ school }) => usePuEcampusTimetable(school), { initialProps: { school: 'other' } });
  await act(async () => {}); expect(state.api.status).not.toHaveBeenCalled();
  hook.rerender({ school: 'pu' }); await waitFor(() => expect(hook.result.current.records).toHaveLength(1));
  expect(state.api.read).toHaveBeenCalledTimes(1);
});
it('hides and discards the previous owner after an explicit logout', async () => {
  const hook = renderHook(() => usePuEcampusTimetable('pu'));
  await waitFor(() => expect(hook.result.current.records).toHaveLength(1));
  state.auth = { user: null, loading: false, error: null }; hook.rerender();
  expect(hook.result.current.records).toEqual([]); expect(localStorage.length).toBe(0);
});
it('disables anonymous Firebase users even when they have a UID and login timestamp', async () => {
  state.auth = { user: { ...user, isAnonymous: true }, loading: false, error: null };
  const hook = renderHook(() => usePuEcampusTimetable('pu'));
  await act(async () => {});
  expect(hook.result.current.view.phase).toBe('disabled');
  expect(hook.result.current.records).toEqual([]);
  expect(await hook.result.current.connect('fixture-password')).toBe(false);
  expect(await hook.result.current.reload()).toBe(false);
  expect(createPuTimetableClient).not.toHaveBeenCalled();
  expect(state.api.status).not.toHaveBeenCalled();
  expect(state.api.read).not.toHaveBeenCalled();
  expect(state.api.connect).not.toHaveBeenCalled();
});
it('does not treat an expired school session as connected', async () => {
  state.api.status.mockResolvedValue({ ...status, expiresAt: new Date(now - 1_000).toISOString() });
  const hook = renderHook(() => usePuEcampusTimetable('pu'));
  await act(async () => {});
  expect(hook.result.current.connected).toBe(false);
  expect(hook.result.current.records).toEqual([]);
  expect(state.api.read).not.toHaveBeenCalled();
});
it('hides the timetable at the connection deadline without reading the school again', async () => {
  vi.useRealTimers();
  vi.useFakeTimers({ now });
  const expiresAt = new Date(now + 1_500).toISOString();
  state.api.status.mockResolvedValue({ ...status, expiresAt });
  state.api.read.mockResolvedValue({ ...value, expiresAt });
  const hook = renderHook(() => usePuEcampusTimetable('pu'));
  await act(async () => {});
  expect(hook.result.current.records).toHaveLength(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(1_499); });
  expect(hook.result.current.connected).toBe(true);
  expect(hook.result.current.records).toHaveLength(1);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(hook.result.current.connected).toBe(false);
  expect(hook.result.current.view.phase).toBe('disconnected');
  expect(hook.result.current.view.snapshot).toBeNull();
  expect(hook.result.current.records).toEqual([]);
  expect(hook.result.current.reconnect).toBe(true);
  expect(state.api.status).toHaveBeenCalledTimes(1);
  expect(state.api.read).toHaveBeenCalledTimes(1);
  expect(state.api.connect).not.toHaveBeenCalled();
});
it('keeps an expired saved timetable hidden on a fresh mount without another school read', async () => {
  const first = renderHook(() => usePuEcampusTimetable('pu'));
  await waitFor(() => expect(first.result.current.records).toHaveLength(1));
  const key = Object.keys(localStorage).find(item => item.startsWith('nuni-pu-timetable:v1:'))!;
  const saved = localStorage.getItem(key)!;
  first.unmount();
  clearPuTimetableSnapshots();
  localStorage.setItem(key, saved);
  vi.setSystemTime(Date.parse(status.expiresAt) + 1);
  state.api.status.mockClear(); state.api.read.mockClear();
  const next = renderHook(() => usePuEcampusTimetable('pu'));
  expect(next.result.current.records).toEqual([]);
  await act(async () => {});
  expect(next.result.current.connected).toBe(false);
  expect(next.result.current.view.phase).toBe('disconnected');
  expect(next.result.current.records).toEqual([]);
  expect(state.api.status).toHaveBeenCalledTimes(1);
  expect(state.api.read).not.toHaveBeenCalled();
});
it('retires an existing snapshot if the current identity becomes anonymous', async () => {
  const hook = renderHook(() => usePuEcampusTimetable('pu'));
  await waitFor(() => expect(hook.result.current.records).toHaveLength(1));
  state.auth = { user: { ...user, isAnonymous: true }, loading: false, error: null }; hook.rerender();
  expect(hook.result.current.view.phase).toBe('disabled');
  expect(hook.result.current.records).toEqual([]);
  expect(localStorage.length).toBe(0);
  expect(state.api.read).toHaveBeenCalledTimes(1);
});

it('waits for bridge and login metadata, then shares one claim across consumers, navigation and focus', async () => {
  const platform = { platformAccountId: 'pa_11111111-1111-4111-8111-111111111111', context: 'context-a' };
  const receipt = { kind: 'pu-timetable-login', token: 't'.repeat(43), accountId: platform.platformAccountId,
    bindingRevision: 'b'.repeat(32), expiresAt: new Date(now + 600_000).toISOString() };
  stashPuTimetableLogin(receipt);
  state.nuni = { session: platform, loading: false, error: '', pendingLogout: false };
  state.auth = { user: null, loading: true, error: null };
  const first = renderHook(() => [usePuEcampusTimetable('pu'), usePuEcampusTimetable('pu')], { wrapper: StrictMode });
  await act(async () => {}); expect(state.api.claimLogin).not.toHaveBeenCalled(); expect(state.api.read).not.toHaveBeenCalled();
  state.auth = { user, loading: false, error: null }; first.rerender();
  await act(async () => {}); expect(state.api.claimLogin).not.toHaveBeenCalled(); expect(state.api.status).not.toHaveBeenCalled();
  // A stale hint must not permanently block a newer receipt; the claim server verifies the binding.
  state.nuni = { ...state.nuni, session: { ...platform, courseworkRevision: 'a'.repeat(32) } }; first.rerender();
  await waitFor(() => expect(first.result.current[0].records).toHaveLength(1));
  expect(first.result.current[1].records).toHaveLength(1);
  expect(state.api.claimLogin).toHaveBeenCalledTimes(1); expect(state.api.read).not.toHaveBeenCalled();
  first.unmount(); const next = renderHook(() => usePuEcampusTimetable('pu'));
  await waitFor(() => expect(next.result.current.records).toHaveLength(1));
  fireEvent.focus(window); await act(async () => {});
  expect(state.api.claimLogin).toHaveBeenCalledTimes(1); expect(state.api.read).not.toHaveBeenCalled();
  await act(async () => { await next.result.current.reload(); }); expect(state.api.read).toHaveBeenCalledTimes(1);
});
