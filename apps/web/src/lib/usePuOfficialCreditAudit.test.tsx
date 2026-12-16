import { act, cleanup, fireEvent, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resetPuOfficialCreditAuditCache, usePuOfficialCreditAudit } from './usePuOfficialCreditAudit';
import { PuOfficialCreditAuditError } from './puOfficialCreditAuditClient';
import type { PuOfficialCreditAuditState } from './puOfficialCreditAudit';
import { officialAuditFixture, officialAuditStateFixture, PU_AUDIT_TEST_NOW as NOW, PU_AUDIT_TEST_REVISION as REVISION } from '@/test/puOfficialCreditAudit';
import { stashPuTimetableLogin, consumePuTimetableLogin } from './ecampusCourseTimes';

const state = vi.hoisted(() => ({
  auth: {} as Record<string, unknown>, nuni: null as Record<string, unknown> | null,
  api: { saved: vi.fn(), refresh: vi.fn() },
}));
vi.mock('@/components/AuthGuard', () => ({ useOptionalAuth: () => state.auth }));
vi.mock('@/features/nuni/Session', () => ({ useOptionalNuniSession: () => state.nuni }));
vi.mock('./puOfficialCreditAuditClient', async original => ({
  ...(await original<typeof import('./puOfficialCreditAuditClient')>()),
  createPuOfficialCreditAuditClient: () => state.api,
}));
const user = { uid: 'student-a', metadata: { lastSignInTime: new Date(NOW).toUTCString() }, getIdToken: async () => 'synthetic-token' };
const updated = () => officialAuditStateFixture({ snapshot: officialAuditFixture({
  fetchedAt: new Date(NOW).toISOString(), earnedCreditsSubtotal: 103,
}) });
beforeEach(() => {
  vi.useFakeTimers({ now: NOW, toFake: ['Date'] }); sessionStorage.clear(); localStorage.clear();
  resetPuOfficialCreditAuditCache();
  state.auth = { user, loading: false, error: null, refreshUser: vi.fn(async () => {}) };
  state.nuni = null;
  state.api.saved.mockReset().mockResolvedValue(officialAuditStateFixture());
  state.api.refresh.mockReset().mockResolvedValue(updated());
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

it('loads only saved data on opening, rerender and focus; the school read requires the refresh action', async () => {
  const hook = renderHook(() => usePuOfficialCreditAudit('pu'));
  await waitFor(() => expect(hook.result.current.snapshot?.earnedCreditsSubtotal).toBe(100));
  hook.rerender(); fireEvent.focus(window); await act(async () => {});
  expect(state.api.saved).toHaveBeenCalledTimes(1);
  expect(state.api.refresh).not.toHaveBeenCalled();
  await act(async () => { await hook.result.current.refresh(); });
  expect(state.api.refresh).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal), REVISION);
  expect(hook.result.current.snapshot?.earnedCreditsSubtotal).toBe(103);
});

it('keeps the report and timestamp on a temporary update failure and coalesces repeated clicks', async () => {
  let fail!: (error: unknown) => void;
  state.api.refresh.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
  const hook = renderHook(() => usePuOfficialCreditAudit('pu'));
  await waitFor(() => expect(hook.result.current.snapshot).not.toBeNull());
  const before = hook.result.current.snapshot;
  let first!: Promise<boolean>, second!: Promise<boolean>;
  await act(async () => { first = hook.result.current.refresh(); second = hook.result.current.refresh(); });
  expect(first).toBe(second);
  expect(state.api.refresh).toHaveBeenCalledTimes(1);
  expect(hook.result.current.updating).toBe(true);
  await act(async () => { fail(new PuOfficialCreditAuditError('PU_CREDIT_AUDIT_UNAVAILABLE')); await first; });
  expect(hook.result.current.snapshot).toEqual(before);
  expect(hook.result.current.error).toBe('PU_CREDIT_AUDIT_UNAVAILABLE');
  expect(hook.result.current.canRefresh).toBe(true);
});

it.each(['CONNECT_REQUIRED', 'SESSION_EXPIRED', 'IDENTITY_MISMATCH', 'REVISION_MISMATCH'])
('clears the old report after an authoritative %s response', async suffix => {
  const hook = renderHook(() => usePuOfficialCreditAudit('pu'));
  await waitFor(() => expect(hook.result.current.snapshot).not.toBeNull());
  state.api.refresh.mockRejectedValue(new PuOfficialCreditAuditError(`PU_CREDIT_AUDIT_${suffix}`));
  await act(async () => { await hook.result.current.refresh(); });
  expect(hook.result.current.snapshot).toBeNull();
  expect(hook.result.current.connected).toBe(false);
  expect(hook.result.current.needsLogin).toBe(true);
});

it('accepts a verified empty saved state so the first school update stays available', async () => {
  state.api.saved.mockResolvedValue(officialAuditStateFixture({ snapshot: null }));
  const hook = renderHook(() => usePuOfficialCreditAudit('pu'));
  await waitFor(() => expect(hook.result.current.canRefresh).toBe(true));
  expect(hook.result.current.snapshot).toBeNull();
  expect(hook.result.current.needsLogin).toBe(false);
  expect(state.api.refresh).not.toHaveBeenCalled();
});

it('hides the previous owner immediately and ignores a late response after switching accounts', async () => {
  let finish!: (value: PuOfficialCreditAuditState) => void;
  state.api.refresh.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  const hook = renderHook(() => usePuOfficialCreditAudit('pu'));
  await waitFor(() => expect(hook.result.current.snapshot).not.toBeNull());
  let pending!: Promise<boolean>;
  await act(async () => { pending = hook.result.current.refresh(); });
  state.auth = { ...state.auth, user: { ...user, uid: 'student-b' } };
  state.api.saved.mockResolvedValue(officialAuditStateFixture({ ownerUid: 'student-b', snapshot: null }));
  hook.rerender(); expect(hook.result.current.snapshot).toBeNull();
  await act(async () => { finish(updated()); await pending; });
  await waitFor(() => expect(hook.result.current.canRefresh).toBe(true));
  expect(hook.result.current.snapshot).toBeNull();
});

it('clears data when the same platform owner changes binding revision or begins logout', async () => {
  const session = { platformAccountId: 'pa_11111111-1111-4111-8111-111111111111', context: 'context-a', courseworkRevision: REVISION };
  state.nuni = { session, loading: false, error: '', pendingLogout: false };
  const hook = renderHook(() => usePuOfficialCreditAudit('pu'));
  await waitFor(() => expect(hook.result.current.snapshot).not.toBeNull());
  state.api.saved.mockResolvedValue(officialAuditStateFixture({ revision: 'b'.repeat(32), snapshot: null }));
  state.nuni = { ...state.nuni, session: { ...session, courseworkRevision: 'b'.repeat(32) } };
  hook.rerender(); expect(hook.result.current.snapshot).toBeNull();
  await waitFor(() => expect(hook.result.current.canRefresh).toBe(true));
  state.nuni = { ...state.nuni, pendingLogout: true }; hook.rerender();
  expect(hook.result.current.snapshot).toBeNull();
  expect(hook.result.current.canRefresh).toBe(false);
  expect(state.api.refresh).not.toHaveBeenCalled();
});

it('does not read school data for another campus, an anonymous user or unresolved identity', async () => {
  const hook = renderHook(({ school }) => usePuOfficialCreditAudit(school), { initialProps: { school: 'nthu' } });
  await act(async () => {}); expect(state.api.saved).not.toHaveBeenCalled();
  state.auth = { ...state.auth, user: { ...user, isAnonymous: true } }; hook.rerender({ school: 'pu' });
  await act(async () => {}); expect(state.api.saved).not.toHaveBeenCalled();
  state.auth = { ...state.auth, user, loading: true }; hook.rerender({ school: 'pu' });
  expect(hook.result.current.loading).toBe(true);
  expect(hook.result.current.snapshot).toBeNull();
  expect(state.api.saved).not.toHaveBeenCalled();
});

it('removes the report at connection expiry without reading the school again', async () => {
  vi.useRealTimers(); vi.useFakeTimers({ now: NOW });
  state.api.saved.mockResolvedValue(officialAuditStateFixture({ expiresAt: new Date(NOW + 1000).toISOString() }));
  const hook = renderHook(() => usePuOfficialCreditAudit('pu'));
  await act(async () => {}); expect(hook.result.current.snapshot).not.toBeNull();
  await act(async () => { await vi.advanceTimersByTimeAsync(999); });
  expect(hook.result.current.snapshot).not.toBeNull();
  expect(hook.result.current.canRefresh).toBe(true);
  await act(async () => { await vi.advanceTimersByTimeAsync(1); });
  expect(hook.result.current.snapshot).toBeNull();
  expect(hook.result.current.error).toBe('PU_CREDIT_AUDIT_SESSION_EXPIRED');
  expect(state.api.saved).toHaveBeenCalledTimes(1);
  expect(state.api.refresh).not.toHaveBeenCalled();
});

it('reuses the saved report on a second mount for the same identity without another saved read', async () => {
  const first = renderHook(() => usePuOfficialCreditAudit('pu'));
  await waitFor(() => expect(first.result.current.snapshot?.earnedCreditsSubtotal).toBe(100));
  first.unmount();
  const second = renderHook(() => usePuOfficialCreditAudit('pu'));
  expect(second.result.current.snapshot?.earnedCreditsSubtotal).toBe(100);
  expect(second.result.current.loading).toBe(false);
  expect(second.result.current.canRefresh).toBe(true);
  await act(async () => {});
  expect(state.api.saved).toHaveBeenCalledTimes(1);
  await act(async () => { await second.result.current.refresh(); });
  expect(state.api.refresh).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal), REVISION);
  expect(second.result.current.snapshot?.earnedCreditsSubtotal).toBe(103);
  await act(async () => { await second.result.current.reloadSaved(); });
  expect(state.api.saved).toHaveBeenCalledTimes(2);
});

it('reads saved data again for a different identity instead of reusing the cache', async () => {
  const first = renderHook(() => usePuOfficialCreditAudit('pu'));
  await waitFor(() => expect(first.result.current.snapshot).not.toBeNull());
  first.unmount();
  state.auth = { ...state.auth, user: { ...user, uid: 'student-b' } };
  state.api.saved.mockResolvedValue(officialAuditStateFixture({ ownerUid: 'student-b', snapshot: null }));
  const second = renderHook(() => usePuOfficialCreditAudit('pu'));
  expect(second.result.current.snapshot).toBeNull();
  await waitFor(() => expect(state.api.saved).toHaveBeenCalledTimes(2));
  await waitFor(() => expect(second.result.current.canRefresh).toBe(true));
  expect(second.result.current.snapshot).toBeNull();
});

it('reads saved data again when the cached connection has expired', async () => {
  state.api.saved.mockResolvedValueOnce(officialAuditStateFixture({ expiresAt: new Date(NOW + 1000).toISOString() }));
  const first = renderHook(() => usePuOfficialCreditAudit('pu'));
  await waitFor(() => expect(first.result.current.snapshot).not.toBeNull());
  first.unmount();
  vi.setSystemTime(NOW + 2000);
  const second = renderHook(() => usePuOfficialCreditAudit('pu'));
  expect(second.result.current.snapshot).toBeNull();
  await waitFor(() => expect(state.api.saved).toHaveBeenCalledTimes(2));
  expect(state.api.refresh).not.toHaveBeenCalled();
});

it('checks saved data again after the existing login handoff establishes its session, with no extra school refresh', async () => {
  const session = { platformAccountId: 'pa_11111111-1111-4111-8111-111111111111', context: 'context-a', courseworkRevision: REVISION };
  state.nuni = { session, loading: false, error: '', pendingLogout: false };
  const receipt = { kind: 'pu-timetable-login' as const, token: 't'.repeat(43), accountId: session.platformAccountId,
    bindingRevision: REVISION, expiresAt: new Date(NOW + 600_000).toISOString() };
  stashPuTimetableLogin(receipt);
  state.api.saved.mockResolvedValueOnce(officialAuditStateFixture({ connected: false, revision: null, expiresAt: null, snapshot: null }));
  const hook = renderHook(() => usePuOfficialCreditAudit('pu'));
  await waitFor(() => expect(hook.result.current.needsLogin).toBe(true));
  await act(async () => { consumePuTimetableLogin(receipt, JSON.stringify(['platform', session.platformAccountId, session.context])); });
  await waitFor(() => expect(hook.result.current.snapshot?.earnedCreditsSubtotal).toBe(100));
  expect(state.api.saved).toHaveBeenCalledTimes(2);
  expect(state.api.refresh).not.toHaveBeenCalled();
});

it('rechecks the saved connection after a login handoff completes during an old refresh', async () => {
  const session = { platformAccountId: 'pa_11111111-1111-4111-8111-111111111111', context: 'context-a', courseworkRevision: REVISION };
  state.nuni = { session, loading: false, error: '', pendingLogout: false };
  const receipt = { kind: 'pu-timetable-login' as const, token: 't'.repeat(43), accountId: session.platformAccountId,
    bindingRevision: REVISION, expiresAt: new Date(NOW + 600_000).toISOString() };
  stashPuTimetableLogin(receipt);
  let failRefresh!: (error: unknown) => void;
  state.api.refresh.mockImplementation(() => new Promise((_resolve, reject) => { failRefresh = reject; }));
  const hook = renderHook(() => usePuOfficialCreditAudit('pu'));
  await waitFor(() => expect(hook.result.current.snapshot?.earnedCreditsSubtotal).toBe(100));

  let pending!: Promise<boolean>;
  await act(async () => { pending = hook.result.current.refresh(); });
  state.api.saved.mockResolvedValue(updated());
  await act(async () => {
    consumePuTimetableLogin(receipt, JSON.stringify(['platform', session.platformAccountId, session.context]));
  });
  expect(state.api.saved).toHaveBeenCalledTimes(1);
  await act(async () => {
    failRefresh(new PuOfficialCreditAuditError('PU_CREDIT_AUDIT_REVISION_MISMATCH'));
    await pending;
  });

  await waitFor(() => expect(hook.result.current.snapshot?.earnedCreditsSubtotal).toBe(103));
  expect(hook.result.current.needsLogin).toBe(false);
  expect(state.api.saved).toHaveBeenCalledTimes(2);
  expect(state.api.refresh).toHaveBeenCalledExactlyOnceWith(expect.any(AbortSignal), REVISION);
});
