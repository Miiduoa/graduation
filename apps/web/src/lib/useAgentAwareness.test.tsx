import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useAgentAwareness } from './useAgentAwareness';
import { announceAgentAwarenessChange, type AgentAwarenessScope } from './agentAwarenessClient';
import { awarenessAlice as alice, awarenessBob as bob, awarenessDeferred as deferred, awarenessJson as json, awarenessNow, awarenessSnapshot as snapshot } from './agentAwareness.testSupport';

const settle = () => act(async () => { for (let index = 0; index < 15; index++) await Promise.resolve(); });
const advance = (milliseconds: number) => act(async () => { await vi.advanceTimersByTimeAsync(milliseconds); });
let visibility: DocumentVisibilityState;
let online: boolean;
beforeEach(() => {
  vi.useFakeTimers(); vi.setSystemTime(awarenessNow);
  visibility = 'visible'; online = true;
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('does not read before a verified scope and never starts a background source mutation', async () => {
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => json(snapshot()));
  vi.stubGlobal('fetch', fetcher);
  const view = renderHook<ReturnType<typeof useAgentAwareness>, { scope: AgentAwarenessScope | null }>(({ scope }) => useAgentAwareness(scope), { initialProps: { scope: null } });
  await advance(120_000);
  expect(fetcher).not.toHaveBeenCalled();
  view.rerender({ scope: alice }); await settle();
  expect(view.result.current.snapshot?.accountId).toBe(alice.accountId);
  expect(view.result.current.stale).toBe(false);
  await advance(60_000);
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(fetcher.mock.calls.every(([, init]) => init.method === 'GET' && init.body === undefined)).toBe(true);
});

it('aborts and immediately hides account/campus data, including Alice → Bob → Alice', async () => {
  const reads = [deferred<Response>(), deferred<Response>(), deferred<Response>()];
  let index = 0;
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(() => reads[index++].promise);
  vi.stubGlobal('fetch', fetcher);
  const view = renderHook<ReturnType<typeof useAgentAwareness>, { scope: AgentAwarenessScope | null }>(({ scope }) => useAgentAwareness(scope), { initialProps: { scope: alice } });
  await settle();
  const oldRefresh = view.result.current.refresh;
  view.rerender({ scope: bob });
  expect(view.result.current.snapshot).toBeNull(); await settle();
  expect(fetcher.mock.calls[0][1].signal?.aborted).toBe(true);
  view.rerender({ scope: alice }); await settle();
  reads[2].resolve(json({ ...snapshot(), revision: 5 })); await settle();
  reads[0].resolve(json(snapshot())); reads[1].resolve(json(snapshot(bob))); await settle();
  expect(view.result.current.snapshot?.revision).toBe(5);
  await act(async () => { expect(await oldRefresh()).toBeNull(); });
  expect(fetcher).toHaveBeenCalledTimes(3);
  view.rerender({ scope: null });
  expect(view.result.current).toMatchObject({ snapshot: null, scopeKey: null, error: '' });
});

it('isolates an explicit campus change and a replacement session', async () => {
  const other = { ...alice, context: 'c'.repeat(43), schoolId: 'nthu' };
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async url => json(snapshot(url.includes('nthu') ? other : alice)));
  vi.stubGlobal('fetch', fetcher);
  const view = renderHook(({ scope }) => useAgentAwareness(scope), { initialProps: { scope: alice } });
  await settle(); view.rerender({ scope: other });
  expect(view.result.current.snapshot).toBeNull(); await settle();
  expect(view.result.current.snapshot?.schoolId).toBe('nthu');
  expect(fetcher.mock.calls[1][1].headers).toMatchObject({ 'X-Campus-Session': other.context });
});

it.each(['hidden', 'offline'])('suspends snapshot reads while %s and checks when available again', async mode => {
  if (mode === 'hidden') visibility = 'hidden'; else online = false;
  const fetcher = vi.fn(async () => json(snapshot()));
  vi.stubGlobal('fetch', fetcher);
  const view = renderHook(() => useAgentAwareness(alice));
  await advance(180_000); expect(fetcher).not.toHaveBeenCalled();
  visibility = 'visible'; online = true;
  await act(async () => { window.dispatchEvent(new Event('online')); document.dispatchEvent(new Event('visibilitychange')); });
  await settle();
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(view.result.current.stale).toBe(false);
});

it('clears private observations after a failed authority check and requires an explicit retry', async () => {
  const fetcher = vi.fn(async () => json(snapshot()));
  vi.stubGlobal('fetch', fetcher);
  const view = renderHook(() => useAgentAwareness(alice)); await settle();
  fetcher.mockResolvedValue(json({ error: 'FORBIDDEN' }, 403));
  await advance(60_000);
  expect(view.result.current.snapshot).toBeNull();
  expect(view.result.current.error).toContain('授權已變更');
  await advance(180_000); expect(fetcher).toHaveBeenCalledTimes(2);
  fetcher.mockImplementation(async () => json(snapshot()));
  await act(async () => { await view.result.current.refresh(); });
  expect(view.result.current.snapshot?.accountId).toBe(alice.accountId);
});

it('invalidates an in-flight old read when a same-account setting is confirmed elsewhere', async () => {
  const old = deferred<Response>();
  const fetcher = vi.fn(async () => json({ ...snapshot(), revision: 1 }));
  fetcher.mockImplementationOnce(() => old.promise);
  vi.stubGlobal('fetch', fetcher);
  const view = renderHook(() => useAgentAwareness(alice)); await settle();
  await act(async () => { announceAgentAwarenessChange(alice); });
  await advance(100); await settle();
  expect(view.result.current.snapshot?.revision).toBe(1);
  old.resolve(json(snapshot())); await settle();
  expect(view.result.current.snapshot?.revision).toBe(1);
});

it('does not call old data current while hidden beyond freshness', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => json(snapshot())));
  const view = renderHook(() => useAgentAwareness(alice)); await settle();
  visibility = 'hidden';
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  await advance(300_000);
  expect(view.result.current.snapshot?.accountId).toBe(alice.accountId);
  expect(view.result.current.stale).toBe(true);
});

it('scans sources only through an explicit request, never through automatic snapshot refresh', async () => {
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => json(snapshot()));
  vi.stubGlobal('fetch', fetcher);
  const view = renderHook(() => useAgentAwareness(alice)); await settle();
  await act(async () => { await view.result.current.refresh({ sources: true }); });
  expect(fetcher.mock.calls[1]).toMatchObject(['/api/nuni/agent-awareness/refresh', {
    method: 'POST', body: JSON.stringify({ schoolId: 'pu' }),
  }]);
  await advance(60_000);
  expect(fetcher.mock.calls[2][1].method).toBe('GET');
});
