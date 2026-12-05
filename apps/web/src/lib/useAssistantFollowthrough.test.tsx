import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createAssistantCalendarReceipt } from '@campus/shared/src/assistantExecution';
import type { AssistantCourseworkFollowup } from '@campus/shared/src/assistantCourseworkFollowup';
import {
  readTodayAgentFollowups, saveTodayAgentFollowup, todayAgentFollowupStorageKey,
  type TodayAgentFollowupEntry,
} from './todayAgentFollowups';
import { useAssistantFollowthrough, type AssistantFollowthroughScope, type AssistantFollowthroughResult } from './useAssistantFollowthrough';

const now = new Date('2026-12-05T05:00:00.000Z');
const alice = { context: 'a'.repeat(43), accountId: 'alice', schoolId: 'pu' };
const bob = { context: 'b'.repeat(43), accountId: 'bob', schoolId: 'pu' };
const local = (scope = alice) => ({ owner: 'platform:' + scope.accountId, schoolId: scope.schoolId });
const pauseKey = (scope = alice) => 'campus.assistant-followthrough.paused.v1:' +
  [scope.accountId, scope.schoolId].map(encodeURIComponent).join(':');
function proof(id = 'arrangement-0001', schoolId = 'pu'): TodayAgentFollowupEntry {
  return { issuedContext: 'i'.repeat(43), conversationId: 'original-conversation',
    verifiedAt: '2026-12-05T04:00:00.000Z', card: {
      tool: 'propose_personal_event', token: 'signed-' + id, mutationId: id, schoolId, destination: '個人行事曆',
      args: { title: '準備資料結構作業', date: '2026-12-05', allDay: false, startTime: '14:00', endTime: '14:30' },
    } };
}
function seed(entries = [proof()], scope = alice) {
  localStorage.setItem(todayAgentFollowupStorageKey(local(scope)), JSON.stringify({ version: 1, ...local(scope), entries }));
}
async function addProof(entry: TodayAgentFollowupEntry, scope = alice) {
  const { card, verifiedAt } = entry;
  const receipt = createAssistantCalendarReceipt({ schoolId: scope.schoolId, mutationId: card.mutationId,
    event: card.args, storage: 'synced', revision: 1, verifiedAt,
    record: { ...card.args, id: card.mutationId, batchId: card.mutationId, kind: 'events', schoolId: scope.schoolId,
      academicYear: '', semester: '', importedAt: verifiedAt,
      source: { type: 'paste', name: '已確認安排', line: 1, rawText: '' } } });
  await saveTodayAgentFollowup(local(scope), { issuedContext: entry.issuedContext, conversationId: entry.conversationId, card }, receipt, () => true);
}
function reply(entry = proof(), patch: Partial<AssistantCourseworkFollowup> = {}): AssistantCourseworkFollowup {
  return { version: 1, operation: 'coursework.followup', mutationId: entry.card.mutationId,
    schoolId: entry.card.schoolId, checkedAt: new Date(Date.now()).toISOString(), status: 'scheduled',
    task: { workspaceId: 'course-a', taskId: 'homework-a', kind: 'assignment' },
    source: { title: '資料結構作業', courseName: '資料結構', dueAt: '2026-12-06T15:59:00.000Z', state: 'open', submitted: false },
    calendar: 'matching', event: entry.card.args, ...patch };
}
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'Content-Type': 'application/json' },
});
type Request = { url: string; init: RequestInit; body: Record<string, unknown> };
function api(handler: (request: Request) => Response | Promise<Response> = () => json(reply())) {
  const calls: Request[] = [];
  const fetcher = vi.fn((url: string, init: RequestInit) => {
    const request = { url, init, body: JSON.parse(String(init.body)) as Record<string, unknown> };
    calls.push(request);
    return Promise.resolve(handler(request));
  });
  vi.stubGlobal('fetch', fetcher);
  return { fetcher, calls };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const settle = () => act(async () => {
  for (let index = 0; index < 12; index++) await Promise.resolve();
});
const advance = (milliseconds: number) => act(async () => { await vi.advanceTimersByTimeAsync(milliseconds); });
let visibility: DocumentVisibilityState;
let online: boolean;
beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(now);
  visibility = 'visible';
  online = true;
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
  Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });
  Object.defineProperty(navigator, 'locks', { configurable: true, value: { request: async (_key: string, run: () => unknown) => run() } });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('does nothing without an active scope, then authenticates only the original saved proof', async () => {
  seed();
  const before = localStorage.getItem(todayAgentFollowupStorageKey(local()));
  const { calls } = api();
  const view = renderHook<ReturnType<typeof useAssistantFollowthrough>, { scope: AssistantFollowthroughScope | null }>(({ scope }) => useAssistantFollowthrough(scope),
    { initialProps: { scope: null } });
  await advance(600_000);
  expect(calls).toHaveLength(0);
  expect(view.result.current).toMatchObject({ scopeKey: null, items: [], loading: false, checkedAt: null });
  vi.setSystemTime(now);
  view.rerender({ scope: alice });
  await settle();
  expect(calls).toHaveLength(1);
  expect(calls[0].url).toBe('/api/nuni/assistant/followup');
  expect(calls[0].init).toMatchObject({ method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
    headers: { 'X-Campus-Session': alice.context, 'Content-Type': 'application/json' } });
  expect(calls[0].body).toEqual({ schoolId: 'pu', conversationId: proof().conversationId,
    issuedContext: proof().issuedContext, token: proof().card.token, args: proof().card.args });
  expect(view.result.current).toMatchObject({ scopeKey: JSON.stringify([alice.context, 'alice', 'pu']),
    loading: false, checkedAt: now.toISOString(), error: '', items: [reply()] });
  expect(localStorage.getItem(todayAgentFollowupStorageKey(local()))).toBe(before);
});

it('shares a successful empty registry check without continually changing its timestamp', async () => {
  const { calls } = api();
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  const checkedAt = view.result.current.checkedAt;
  expect(checkedAt).toBe(now.toISOString());
  for (let index = 0; index < 5; index++) {
    await advance(1);
    await act(async () => {
      expect(await view.result.current.refresh()).toEqual({ items: [], error: '', checkedAt });
    });
    expect(view.result.current.checkedAt).toBe(checkedAt);
  }
  expect(calls).toHaveLength(0);
});

it('keeps at most three source reads in flight and returns every verified arrangement', async () => {
  const entries = Array.from({ length: 5 }, (_, index) => proof('arrangement-000' + index));
  seed(entries);
  const requests = entries.map(() => deferred<Response>());
  const { calls } = api(({ body }) => requests[entries.findIndex(entry => entry.card.token === body.token)].promise);
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  expect(calls).toHaveLength(3);
  expect(view.result.current.loading).toBe(true);
  requests[1].resolve(json(reply(entries[1])));
  await settle();
  expect(calls).toHaveLength(4);
  requests[2].resolve(json(reply(entries[2])));
  await settle();
  expect(calls).toHaveLength(5);
  requests[0].resolve(json(reply(entries[0])));
  requests[3].resolve(json(reply(entries[3])));
  requests[4].resolve(json(reply(entries[4])));
  await settle();
  expect(view.result.current.items.map(item => item.mutationId)).toEqual(entries.map(entry => entry.card.mutationId));
  expect(view.result.current.loading).toBe(false);
});

it('reads the first newly saved arrangement immediately after an empty cached scan', async () => {
  const { calls } = api();
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  expect(calls).toHaveLength(0);
  await act(async () => { await addProof(proof()); });
  await act(async () => { await view.result.current.refresh(); });
  expect(calls).toHaveLength(1);
  expect(view.result.current.items).toEqual([reply()]);
  await advance(1_000);
  expect(calls).toHaveLength(1);
});

it('explicitly rechecks a recent success while automatic consumers reuse its cache', async () => {
  seed();
  let failed = false;
  const { calls } = api(() => json(failed ? { error: 'unavailable' } : reply(), failed ? 503 : 200));
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  failed = true;
  await act(async () => { await view.result.current.refresh(); });
  expect(calls).toHaveLength(1);
  await act(async () => { await view.result.current.refresh({ force: true }); });
  expect(calls).toHaveLength(2);
  expect(view.result.current.checkedAt).toBeNull();
  expect(view.result.current.error).toMatch(/尚未核對完整/);
});

it('does not revive Alice results after Alice → Bob → Alice or after logout', async () => {
  seed();
  seed([proof('bob-arrangement')], bob);
  const pending = Array.from({ length: 3 }, () => deferred<Response>());
  let index = 0;
  const { calls } = api(() => pending[index++].promise);
  const view = renderHook<ReturnType<typeof useAssistantFollowthrough>, { scope: AssistantFollowthroughScope | null }>(({ scope }) => useAssistantFollowthrough(scope),
    { initialProps: { scope: alice } });
  await settle();
  view.rerender({ scope: bob });
  expect(view.result.current.items).toEqual([]);
  expect(calls[0].init.signal?.aborted).toBe(true);
  await settle();
  view.rerender({ scope: alice });
  expect(view.result.current.items).toEqual([]);
  expect(calls[1].init.signal?.aborted).toBe(true);
  await settle();
  const newest = reply(proof(), { status: 'source_changed', source: { ...reply().source!, title: '新的作業期限' } });
  pending[2].resolve(json(newest));
  await settle();
  expect(view.result.current.items).toEqual([newest]);
  pending[0].resolve(json(reply()));
  pending[1].resolve(json(reply(proof('bob-arrangement'))));
  await settle();
  expect(view.result.current.items).toEqual([newest]);
  view.rerender({ scope: null });
  expect(view.result.current).toMatchObject({ scopeKey: null, items: [], checkedAt: null, loading: false });
});

it('isolates a new campus and a replacement session while retaining the original proof issuer', async () => {
  seed();
  const other = { ...alice, schoolId: 'nthu', context: 'c'.repeat(43) };
  const entry = proof('other-campus-arrangement', 'nthu');
  seed([entry], other);
  const { calls } = api(({ body }) => json(reply(body.schoolId === 'pu' ? proof() : entry)));
  const view = renderHook(({ scope }) => useAssistantFollowthrough(scope), { initialProps: { scope: alice } });
  await settle();
  view.rerender({ scope: other });
  expect(view.result.current.items).toEqual([]);
  await settle();
  expect(view.result.current.items[0].schoolId).toBe('nthu');
  expect(calls[1].body.issuedContext).toBe(entry.issuedContext);
  expect(calls[1].init.headers).toMatchObject({ 'X-Campus-Session': other.context });
  expect(readTodayAgentFollowups(local())).toEqual([proof()]);
});

it('does not let callbacks captured by an old scope read or change the replacement account', async () => {
  seed();
  seed([proof('bob-arrangement')], bob);
  const { calls } = api(({ body }) => json(reply(body.token === proof().card.token ? proof() : proof('bob-arrangement'))));
  const view = renderHook(({ scope }) => useAssistantFollowthrough(scope), { initialProps: { scope: alice } });
  await settle();
  const oldRefresh = view.result.current.refresh;
  const oldPause = view.result.current.setPaused;
  view.rerender({ scope: bob });
  await settle();
  const before = calls.length;
  await act(async () => {
    expect(await oldRefresh()).toMatchObject({ items: [], checkedAt: null });
    oldPause(true);
  });
  expect(calls).toHaveLength(before);
  expect(view.result.current.paused).toBe(false);
  expect(localStorage.getItem(pauseKey(bob))).toBeNull();
  expect(view.result.current.items[0].mutationId).toBe('bob-arrangement');
});

it.each(['hidden', 'offline'])('starts no reads while %s and checks on returning to an available foreground', async (mode) => {
  seed();
  if (mode === 'hidden') visibility = 'hidden'; else online = false;
  const { calls } = api();
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await advance(300_250);
  expect(calls).toHaveLength(0);
  expect(view.result.current.items).toEqual([]);
  visibility = 'visible'; online = true;
  act(() => { if (mode === 'hidden') document.dispatchEvent(new Event('visibilitychange'));
    else window.dispatchEvent(new Event('online')); });
  await advance(250);
  expect(calls).toHaveLength(1);
  expect(view.result.current.items).toHaveLength(1);
});

it('polls every five minutes and coalesces repeated foreground events behind the automatic cooldown', async () => {
  seed();
  const { calls } = api();
  renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  for (let n = 0; n < 20; n++) act(() => window.dispatchEvent(new Event('pageshow')));
  await advance(59_999);
  expect(calls).toHaveLength(1);
  await advance(1);
  expect(calls).toHaveLength(2);
  await advance(240_250);
  expect(calls).toHaveLength(3);
});

it.each(['hidden', 'offline'])('expires freshness while %s and verifies again on focus without background reads', async (mode) => {
  seed();
  const { calls } = api();
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  expect(view.result.current.checkedAt).toBe(now.toISOString());
  if (mode === 'hidden') visibility = 'hidden'; else online = false;
  act(() => { if (mode === 'hidden') document.dispatchEvent(new Event('visibilitychange'));
    else window.dispatchEvent(new Event('offline')); });
  await advance(299_999);
  expect(view.result.current.checkedAt).not.toBeNull();
  await advance(1);
  expect(view.result.current.checkedAt).toBeNull();
  expect(view.result.current.items).toHaveLength(1);
  expect(calls).toHaveLength(1);
  visibility = 'visible'; online = true;
  act(() => window.dispatchEvent(new Event('focus')));
  await advance(250);
  expect(calls).toHaveLength(2);
  expect(view.result.current.checkedAt).toBe(new Date(Date.now()).toISOString());
});

it('expires from the actual verification time even when the original source read was slow', async () => {
  seed();
  const waiting = deferred<Response>();
  api(() => waiting.promise);
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  await advance(10_000);
  waiting.resolve(json(reply()));
  await settle();
  const checkedAt = view.result.current.checkedAt;
  expect(checkedAt).toBe(new Date(now.getTime() + 10_000).toISOString());
  visibility = 'hidden';
  act(() => document.dispatchEvent(new Event('visibilitychange')));
  await advance(299_999);
  expect(view.result.current.checkedAt).toBe(checkedAt);
  await advance(1);
  expect(view.result.current.checkedAt).toBeNull();
});

it('queues a saved proof arriving during a read and does not lose it or duplicate unchanged events', async () => {
  seed();
  const waiting = deferred<Response>();
  const added = proof('arrangement-0002');
  let first = true;
  const { calls } = api(({ body }) => {
    if (first) { first = false; return waiting.promise; }
    return json(reply(body.token === added.card.token ? added : proof()));
  });
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  await act(async () => { await addProof(added); });
  waiting.resolve(json(reply()));
  await settle();
  expect(view.result.current.items.map(item => item.mutationId)).toEqual([proof().card.mutationId]);
  expect(view.result.current.checkedAt).toBeNull();
  await advance(250);
  await settle();
  expect(calls).toHaveLength(3);
  expect(view.result.current.items.map(item => item.mutationId)).toEqual([proof().card.mutationId, added.card.mutationId]);
  for (let n = 0; n < 5; n++) act(() => window.dispatchEvent(new StorageEvent('storage', {
    key: todayAgentFollowupStorageKey(local()),
  })));
  await advance(60_000);
  expect(calls).toHaveLength(3);
});

it('withdraws removed proofs immediately and ignores a late response for the removed item', async () => {
  seed();
  const waiting = deferred<Response>();
  const { calls } = api(() => waiting.promise);
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  seed([]);
  act(() => window.dispatchEvent(new StorageEvent('storage', { key: todayAgentFollowupStorageKey(local()) })));
  waiting.resolve(json(reply()));
  await settle();
  expect(view.result.current.items).toEqual([]);
  await advance(60_000);
  expect(calls).toHaveLength(1);
  expect(view.result.current.loading).toBe(false);
  expect(readTodayAgentFollowups(local())).toEqual([]);
});

it('invalidates a previous success when its fresh read fails without changing the saved proof', async () => {
  seed();
  const raw = localStorage.getItem(todayAgentFollowupStorageKey(local()));
  let fails = false;
  const { calls } = api(() => fails ? json({}, 503) : json(reply()));
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  expect(view.result.current.items).toHaveLength(1);
  fails = true;
  await advance(60_000);
  await act(() => view.result.current.refresh());
  expect(calls).toHaveLength(2);
  expect(view.result.current).toMatchObject({ items: [], checkedAt: null, loading: false });
  expect(view.result.current.error).toContain('1 筆');
  expect(localStorage.getItem(todayAgentFollowupStorageKey(local()))).toBe(raw);
  fails = false;
  await advance(5_000);
  await act(() => view.result.current.refresh());
  expect(view.result.current.items).toHaveLength(1);
  expect(view.result.current.error).toBe('');
});

it('retains only this round’s verified successes and makes a partial sweep explicit', async () => {
  const second = proof('arrangement-0002');
  seed([proof(), second]);
  api(({ body }) => body.token === second.card.token ? json({}, 503) : json(reply()));
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  expect(view.result.current.items).toEqual([reply()]);
  expect(view.result.current.checkedAt).toBeNull();
  expect(view.result.current.error).toContain('1 筆');
});

it('returns unavailable evidence as incomplete without restoring its previous ready status', async () => {
  seed();
  let unavailable = false;
  api(() => json(unavailable ? reply(proof(), { status: 'unavailable', source: null, calendar: 'unavailable' }) : reply()));
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  unavailable = true;
  await advance(60_000);
  await act(async () => {
    const result = await view.result.current.refresh();
    expect(result.items).toMatchObject([{ status: 'unavailable', source: null, calendar: 'unavailable' }]);
    expect(result.checkedAt).toBeNull();
    expect(result.error).toContain('1 筆');
  });
  expect(view.result.current.items[0].status).toBe('unavailable');
});

it('returns verified non-coursework and completion states for consumers without retiring their proofs', async () => {
  const entries = [proof(), proof('arrangement-0002')];
  seed(entries);
  api(({ body }) => body.token === entries[0].card.token
    ? json(reply(entries[0], { status: 'not_coursework', task: null, source: null, calendar: 'unavailable' }))
    : json(reply(entries[1], { status: 'submitted', source: { ...reply().source!, submitted: true } })));
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  expect(view.result.current.items.map(item => item.status)).toEqual(['not_coursework', 'submitted']);
  expect(view.result.current.error).toBe('');
  expect(readTodayAgentFollowups(local())).toEqual(entries);
});

it.each(['future', 'old', 'school', 'mutation', 'event'])('rejects a %s response without accepting it as a fresh fact', async (kind) => {
  seed();
  const value = reply();
  if (kind === 'future') value.checkedAt = new Date(now.getTime() + 5001).toISOString();
  if (kind === 'old') value.checkedAt = new Date(now.getTime() - 5001).toISOString();
  if (kind === 'school') value.schoolId = 'nthu';
  if (kind === 'mutation') value.mutationId = 'wrong-arrangement';
  if (kind === 'event') value.event = { ...value.event, title: '替換過的行程' };
  api(() => json(value));
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  expect(view.result.current.items).toEqual([]);
  expect(view.result.current.checkedAt).toBeNull();
  expect(view.result.current.error).toContain('1 筆');
  expect(readTodayAgentFollowups(local())).toEqual([proof()]);
});

it('keeps last known arrangements after a later rate-limited refresh', async () => {
  seed();
  let limited = false;
  api(() => limited ? json({}, 429) : json(reply()));
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  expect(view.result.current.items).toHaveLength(1);
  limited = true;
  await advance(60_000);
  await act(() => view.result.current.refresh());
  expect(view.result.current.items).toHaveLength(1);
  expect(view.result.current.checkedAt).toBeNull();
  expect(view.result.current.error).toContain('請稍後');
});

it.each([401, 403, 429])('stops the remaining fanout after HTTP %i instead of spending more source reads', async (status) => {
  const entries = Array.from({ length: 6 }, (_, index) => proof('arrangement-000' + index));
  seed(entries);
  const waiting = deferred<Response>();
  const { calls } = api(({ body }) => body.token === entries[0].card.token ? json({}, status) : waiting.promise);
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  expect(calls).toHaveLength(3);
  expect(calls.slice(1).every(call => call.init.signal?.aborted)).toBe(true);
  expect(view.result.current).toMatchObject({ items: [], checkedAt: null, loading: false });
  expect(view.result.current.error).not.toBe('');
  if (status !== 429) {
    await advance(300_250);
    expect(calls).toHaveLength(3);
  }
});

it('enforces a real fifteen-second request deadline even when the transport ignores cancellation', async () => {
  seed();
  const waiting = deferred<Response>();
  const { calls } = api(() => waiting.promise);
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  await advance(15_000);
  expect(calls[0].init.signal?.aborted).toBe(true);
  expect(view.result.current).toMatchObject({ items: [], checkedAt: null, loading: false });
  expect(view.result.current.error).toContain('1 筆');
  waiting.resolve(json(reply()));
  await settle();
  expect(view.result.current.items).toEqual([]);
  expect(readTodayAgentFollowups(local())).toEqual([proof()]);
});

it('coalesces overlapping manual refreshes and lets an explicit retry read again', async () => {
  seed();
  const waiting = deferred<Response>();
  let first = true;
  const { calls } = api(() => { if (first) { first = false; return waiting.promise; } return json(reply()); });
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  let firstRefresh!: Promise<AssistantFollowthroughResult>, secondRefresh!: Promise<AssistantFollowthroughResult>;
  act(() => { firstRefresh = view.result.current.refresh(); secondRefresh = view.result.current.refresh(); });
  expect(calls).toHaveLength(1);
  await act(async () => {
    waiting.resolve(json(reply()));
    expect(await firstRefresh).toEqual({ items: [reply()], error: '', checkedAt: now.toISOString() });
    expect(await secondRefresh).toEqual({ items: [reply()], error: '', checkedAt: now.toISOString() });
  });
  await act(async () => {
    expect(await view.result.current.refresh()).toEqual({ items: [reply()], error: '', checkedAt: now.toISOString() });
  });
  expect(calls).toHaveLength(1);
  await act(async () => {
    expect(await view.result.current.refresh({ force: true })).toEqual({ items: [reply()], error: '', checkedAt: now.toISOString() });
  });
  expect(calls).toHaveLength(2);
});

it('pauses and aborts immediately, preserves all proofs, and persists the pause across remounts', async () => {
  seed();
  const waiting = deferred<Response>();
  const { calls } = api(() => waiting.promise);
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  act(() => view.result.current.setPaused(true));
  expect(calls[0].init.signal?.aborted).toBe(true);
  expect(view.result.current).toMatchObject({ paused: true, items: [], checkedAt: null, loading: false });
  expect(JSON.parse(localStorage.getItem(pauseKey())!).paused).toBe(true);
  waiting.resolve(json(reply()));
  await settle();
  await advance(300_250);
  expect(calls).toHaveLength(1);
  expect(readTodayAgentFollowups(local())).toEqual([proof()]);
  view.unmount();
  const mounted = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  expect(mounted.result.current.paused).toBe(true);
  expect(calls).toHaveLength(1);
  const resumed = api();
  act(() => mounted.result.current.setPaused(false));
  await settle();
  expect(resumed.calls).toHaveLength(1);
  expect(mounted.result.current.items).toHaveLength(1);
});

it('respects cross-tab pause changes only for the active account and campus', async () => {
  seed();
  const { calls } = api();
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  localStorage.setItem(pauseKey(bob), JSON.stringify({ version: 1, accountId: 'bob', schoolId: 'pu', paused: true }));
  act(() => window.dispatchEvent(new StorageEvent('storage', { key: pauseKey(bob) })));
  expect(view.result.current.paused).toBe(false);
  localStorage.setItem(pauseKey(), JSON.stringify({ version: 1, accountId: 'alice', schoolId: 'pu', paused: true }));
  act(() => window.dispatchEvent(new StorageEvent('storage', { key: pauseKey() })));
  expect(view.result.current.paused).toBe(true);
  expect(view.result.current.items).toEqual([]);
  await advance(300_250);
  expect(calls).toHaveLength(1);
});

it('keeps damaged proof storage untouched and does not mistake it for an empty tracking list', async () => {
  const key = todayAgentFollowupStorageKey(local());
  localStorage.setItem(key, '{damaged');
  const { calls } = api();
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  expect(calls).toHaveLength(0);
  expect(view.result.current.checkedAt).toBeNull();
  expect(view.result.current.error).toContain('原有紀錄仍保留');
  expect(localStorage.getItem(key)).toBe('{damaged');
});

it('fails closed on an unreadable pause preference until the user explicitly changes it', async () => {
  seed();
  localStorage.setItem(pauseKey(), '{damaged');
  const { calls } = api();
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  expect(view.result.current.paused).toBe(true);
  expect(calls).toHaveLength(0);
  act(() => view.result.current.setPaused(false));
  await settle();
  expect(view.result.current.paused).toBe(false);
  expect(calls).toHaveLength(1);
});

it('stops this page even when the pause preference cannot be saved, and reports the persistence failure', async () => {
  seed();
  const { calls } = api();
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  const write = Storage.prototype.setItem;
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(function (this: Storage, key, value) {
    if (this === localStorage && key === pauseKey()) throw new Error('storage full');
    write.call(this, key, value);
  });
  act(() => view.result.current.setPaused(true));
  expect(view.result.current.paused).toBe(true);
  expect(view.result.current.error).toContain('只適用目前頁面');
  await act(async () => {
    expect(await view.result.current.refresh()).toMatchObject({ items: [], checkedAt: null });
  });
  await advance(300_250);
  expect(calls).toHaveLength(1);
  expect(readTodayAgentFollowups(local())).toEqual([proof()]);
});

it('reads a proof saved after the empty mount sweep without treating the wait as a verification error', async () => {
  const { calls } = api();
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  expect(view.result.current.checkedAt).toBe(now.toISOString());
  expect(calls).toHaveLength(0);
  await act(async () => { await addProof(proof()); });
  let result!: AssistantFollowthroughResult;
  await act(async () => { result = await view.result.current.refresh(); });
  expect(result).toMatchObject({ items: [reply()], error: '', checkedAt: now.toISOString() });
  expect(calls).toHaveLength(1);
  expect(view.result.current).toMatchObject({ items: [reply()], error: '', loading: false });
});

it('keeps still-tracked arrangements visible when another proof is added', async () => {
  seed();
  const added = proof('arrangement-0002');
  api(({ body }) => json(reply(body.token === added.card.token ? added : proof())));
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  expect(view.result.current.items).toHaveLength(1);
  await act(async () => { await addProof(added); });
  expect(view.result.current.items.map(item => item.mutationId)).toEqual([proof().card.mutationId]);
  expect(view.result.current.checkedAt).toBeNull();
  await advance(250);
  await settle();
  expect(view.result.current.items.map(item => item.mutationId)).toEqual([proof().card.mutationId, added.card.mutationId]);
  expect(view.result.current.error).toBe('');
});

it.each(['hidden', 'offline'])('keeps last known items when a later sweep is interrupted while %s', async (mode) => {
  seed();
  const waiting = deferred<Response>();
  let first = true;
  const { calls } = api(() => { if (first) { first = false; return json(reply()); } return waiting.promise; });
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  expect(view.result.current.items).toHaveLength(1);
  await advance(60_000);
  act(() => window.dispatchEvent(new Event('pageshow')));
  await advance(250);
  await settle();
  expect(calls).toHaveLength(2);
  expect(view.result.current.loading).toBe(true);
  if (mode === 'hidden') visibility = 'hidden'; else online = false;
  act(() => { if (mode === 'hidden') document.dispatchEvent(new Event('visibilitychange'));
    else window.dispatchEvent(new Event('offline')); });
  waiting.resolve(json(reply()));
  await settle();
  expect(view.result.current.items).toHaveLength(1);
  expect(view.result.current.checkedAt).toBeNull();
});

it.each(['hidden', 'offline'])('aborts an in-flight sweep on becoming %s and excludes its late response', async (mode) => {
  seed();
  const waiting = deferred<Response>();
  let first = true;
  const { calls } = api(() => { if (first) { first = false; return waiting.promise; } return json(reply()); });
  const view = renderHook(() => useAssistantFollowthrough(alice));
  await settle();
  if (mode === 'hidden') visibility = 'hidden'; else online = false;
  act(() => { if (mode === 'hidden') document.dispatchEvent(new Event('visibilitychange'));
    else window.dispatchEvent(new Event('offline')); });
  expect(calls[0].init.signal?.aborted).toBe(true);
  waiting.resolve(json(reply()));
  await settle();
  expect(view.result.current.items).toEqual([]);
  visibility = 'visible'; online = true;
  act(() => { if (mode === 'hidden') document.dispatchEvent(new Event('visibilitychange'));
    else window.dispatchEvent(new Event('online')); });
  await advance(59_999);
  expect(calls).toHaveLength(1);
  await advance(1);
  expect(calls).toHaveLength(2);
  expect(view.result.current.items).toHaveLength(1);
});
