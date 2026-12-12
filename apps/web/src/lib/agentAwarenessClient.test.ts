import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentAwarenessCommand, AgentAwarenessSnapshot } from '@campus/shared/src/agentAwareness';
import {
  announceAgentAwarenessChange, readAgentAwareness, subscribeAgentAwarenessChange, updateAgentAwareness,
} from './agentAwarenessClient';
import { awarenessAlice as alice, awarenessBob as bob, awarenessJson as json, awarenessSnapshot as snapshot } from './agentAwareness.testSupport';

beforeEach(() => { localStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); vi.useRealTimers(); });

it('reads the exact account/campus scope through the fixed same-origin route', async () => {
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => json(snapshot()));
  vi.stubGlobal('fetch', fetcher);
  expect(await readAgentAwareness(alice)).toEqual(snapshot());
  expect(fetcher).toHaveBeenCalledWith('/api/nuni/agent-awareness?schoolId=pu', expect.objectContaining({
    method: 'GET', cache: 'no-store', credentials: 'same-origin', redirect: 'error',
    headers: { Accept: 'application/json', 'X-Campus-Session': alice.context },
  }));
  expect(fetcher.mock.calls[0][1]).not.toHaveProperty('body');
});

it.each([snapshot(bob), snapshot({ ...alice, schoolId: 'nthu' })])('rejects a different account or campus in an otherwise valid response', async value => {
  vi.stubGlobal('fetch', vi.fn(async () => json(value)));
  await expect(readAgentAwareness(alice)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});

it('validates mutations before sending and requires the exact persisted value and next revision', async () => {
  const stored = snapshot();
  const preferences = { ...stored.preferences, frequency: 'hourly' as const };
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>(async () => json({ ...stored, revision: 1, preferences }));
  vi.stubGlobal('fetch', fetcher);
  const command = { type: 'preferences.update' as const, preferences };
  await updateAgentAwareness(alice, { schoolId: 'pu', expectedRevision: 0, command });
  expect(JSON.parse(String(fetcher.mock.calls[0][1]?.body))).toEqual({ schoolId: 'pu', expectedRevision: 0, command });
  fetcher.mockImplementation(async () => json({ ...stored, revision: 1 }));
  await expect(updateAgentAwareness(alice, { schoolId: 'pu', expectedRevision: 0, command })).rejects.toMatchObject({ code: 'AGENT_AWARENESS_RESULT_UNKNOWN' });
  const count = fetcher.mock.calls.length;
  await expect(updateAgentAwareness(alice, { schoolId: 'nthu', expectedRevision: 0, command })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  expect(fetcher).toHaveBeenCalledTimes(count);
});

it('preserves definite conflicts and only reads after a lost mutation, without retrying the write', async () => {
  const fetcher = vi.fn(async () => json({ error: 'AGENT_AWARENESS_REVISION_CONFLICT' }, 409));
  vi.stubGlobal('fetch', fetcher);
  await expect(updateAgentAwareness(alice, { schoolId: 'pu', expectedRevision: 0, command: { type: 'memory.clear' } })).rejects.toMatchObject({ status: 409 });
  expect(fetcher).toHaveBeenCalledTimes(1);
  fetcher.mockClear();
  fetcher.mockRejectedValue(new TypeError('network disconnected after write'));
  await expect(updateAgentAwareness(alice, { schoolId: 'pu', expectedRevision: 0, command: { type: 'memory.clear' } })).rejects.toMatchObject({ code: 'AGENT_AWARENESS_RESULT_UNKNOWN' });
  expect(fetcher).toHaveBeenCalledTimes(2);
  expect(vi.mocked(fetch).mock.calls.map(call => call[1]?.method)).toEqual(['POST', 'GET']);
});

it('does not treat a retained memory as a successful delete or an unchanged reminder as read', async () => {
  const fetcher = vi.fn(async () => json({ ...snapshot(), revision: 1 }));
  vi.stubGlobal('fetch', fetcher);
  await expect(updateAgentAwareness(alice, { schoolId: 'pu', expectedRevision: 0, command: { type: 'memory.delete', id: 'memory-1' } })).rejects.toMatchObject({ code: 'AGENT_AWARENESS_RESULT_UNKNOWN' });
  await expect(updateAgentAwareness(alice, { schoolId: 'pu', expectedRevision: 0, command: { type: 'notification.read', id: 'notice-1' } })).rejects.toMatchObject({ code: 'AGENT_AWARENESS_RESULT_UNKNOWN' });
});

const next = (): AgentAwarenessSnapshot => ({ ...snapshot(), revision: 1 });
const memory = { id: 'memory-2', kind: 'goal' as const, text: '每週完成兩次程式練習', expiresAt: '2026-12-06T05:00:00.000Z' };
const preferences = { ...snapshot().preferences, frequency: 'hourly' as const };
const committedCases: { command: AgentAwarenessCommand; saved: AgentAwarenessSnapshot }[] = [
  { command: { type: 'preferences.update', preferences }, saved: { ...next(), preferences } },
  { command: { type: 'memory.upsert', memory }, saved: { ...next(), memories: [...next().memories,
    { ...memory, createdAt: snapshot().serverTime, updatedAt: snapshot().serverTime }] } },
  { command: { type: 'memory.delete', id: 'memory-1' }, saved: { ...next(), memories: [] } },
  { command: { type: 'memory.clear' }, saved: { ...next(), memories: [] } },
  { command: { type: 'notification.read', id: 'notice-1' }, saved: { ...next(), notifications: [{ ...next().notifications[0], state: 'read' }] } },
  { command: { type: 'notification.dismiss', id: 'notice-1' }, saved: { ...next(), notifications: [{ ...next().notifications[0], state: 'dismissed' }] } },
];

it.each(committedCases)('recovers a lost but committed $command.type using its exact next revision and effect', async ({ command, saved }) => {
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
    .mockRejectedValueOnce(new TypeError('response lost after commit')).mockResolvedValueOnce(json(saved));
  vi.stubGlobal('fetch', fetcher);
  expect(await updateAgentAwareness(alice, { schoolId: 'pu', expectedRevision: 0, command })).toEqual(saved);
  expect(fetcher.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'GET']);
  expect(fetcher.mock.calls[1]).toEqual(['/api/nuni/agent-awareness?schoolId=pu', expect.objectContaining({
    headers: { Accept: 'application/json', 'X-Campus-Session': alice.context }, cache: 'no-store', credentials: 'same-origin',
  })]);
  expect(fetcher.mock.calls[1][1]).not.toHaveProperty('body');
});

it.each(['malformed', 'wrong-effect', 'unavailable'] as const)('reads once after a %s write response and accepts only confirmed state', async response => {
  const writeResponse = response === 'malformed' ? new Response('not-json')
    : response === 'wrong-effect' ? json(next()) : json({ error: 'SERVICE_UNAVAILABLE' }, 503);
  const saved = { ...next(), memories: [] };
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
    .mockResolvedValueOnce(writeResponse).mockResolvedValueOnce(json(saved));
  vi.stubGlobal('fetch', fetcher);
  expect(await updateAgentAwareness(alice, { schoolId: 'pu', expectedRevision: 0, command: { type: 'memory.clear' } })).toEqual(saved);
  expect(fetcher.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'GET']);
});

it.each([
  ['unchanged while the original write may still be in flight', snapshot()],
  ['later revision even with the requested effect', { ...next(), revision: 2, memories: [] }],
  ['wrong effect at the next revision', next()],
  ['another account', { ...snapshot(bob), revision: 1, memories: [] }],
  ['another campus', { ...snapshot({ ...alice, schoolId: 'nthu' }), revision: 1, memories: [] }],
] as const)('keeps a lost write unknown after readback shows %s', async (_label, readback) => {
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
    .mockRejectedValueOnce(new TypeError('response lost')).mockResolvedValueOnce(json(readback));
  vi.stubGlobal('fetch', fetcher);
  await expect(updateAgentAwareness(alice, { schoolId: 'pu', expectedRevision: 0, command: { type: 'memory.clear' } }))
    .rejects.toMatchObject({ code: 'AGENT_AWARENESS_RESULT_UNKNOWN' });
  expect(fetcher.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'GET']);
});

it.each([
  { id: 'other-memory' }, { kind: 'note' }, { text: '別的目標' }, { expiresAt: null },
])('does not accept a memory with a mismatched effect: %j', async mismatch => {
  const saved = committedCases[1].saved;
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
    .mockRejectedValueOnce(new TypeError('response lost')).mockResolvedValueOnce(json({ ...saved,
      memories: saved.memories.map(item => item.id === memory.id ? { ...item, ...mismatch } : item) }));
  vi.stubGlobal('fetch', fetcher);
  await expect(updateAgentAwareness(alice, { schoolId: 'pu', expectedRevision: 0, command: { type: 'memory.upsert', memory } }))
    .rejects.toMatchObject({ code: 'AGENT_AWARENESS_RESULT_UNKNOWN' });
  expect(fetcher.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'GET']);
});

it.each([400, 401, 403, 409, 422])('does not read or retry after definite HTTP %s rejection', async status => {
  const fetcher = vi.fn(async () => json({ error: 'REQUEST_REJECTED' }, status));
  vi.stubGlobal('fetch', fetcher);
  await expect(updateAgentAwareness(alice, { schoolId: 'pu', expectedRevision: 0, command: { type: 'memory.clear' } }))
    .rejects.toMatchObject({ status });
  expect(fetcher).toHaveBeenCalledOnce();
});

it.each(['malformed', 'oversized', 'interrupted'] as const)('preserves a definite rejection with a %s body without readback', async kind => {
  const response = new Response(kind === 'oversized' ? 'x'.repeat(6_000_001) : 'not-json', { status: 403 });
  if (kind === 'interrupted') vi.spyOn(response, 'text').mockRejectedValue(new TypeError('body interrupted'));
  const fetcher = vi.fn(async () => response);
  vi.stubGlobal('fetch', fetcher);
  await expect(updateAgentAwareness(alice, { schoolId: 'pu', expectedRevision: 0, command: { type: 'memory.clear' } }))
    .rejects.toMatchObject({ status: 403 });
  expect(fetcher).toHaveBeenCalledOnce();
});

it('does not read after an explicit session-change response', async () => {
  const fetcher = vi.fn(async () => json({ error: 'SESSION_CHANGED' }, 503));
  vi.stubGlobal('fetch', fetcher);
  await expect(updateAgentAwareness(alice, { schoolId: 'pu', expectedRevision: 0, command: { type: 'memory.clear' } }))
    .rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  expect(fetcher).toHaveBeenCalledOnce();
});

it.each(['accountId', 'context', 'schoolId'] as const)('does not read or accept late success after the %s scope changes', async field => {
  const scope = { ...alice };
  const fetcher = vi.fn(async () => {
    scope[field] = field === 'schoolId' ? 'nthu' : bob[field];
    return json({ ...next(), memories: [] });
  });
  vi.stubGlobal('fetch', fetcher);
  await expect(updateAgentAwareness(scope, { schoolId: 'pu', expectedRevision: 0, command: { type: 'memory.clear' } }))
    .rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  expect(fetcher).toHaveBeenCalledOnce();
});

it.each(['before', 'during'] as const)('does not read after an external abort %s the write', async when => {
  const controller = new AbortController();
  if (when === 'before') controller.abort();
  const fetcher = vi.fn(async () => { controller.abort(); throw new TypeError('response lost'); });
  vi.stubGlobal('fetch', fetcher);
  await expect(updateAgentAwareness(alice, { schoolId: 'pu', expectedRevision: 0, command: { type: 'memory.clear' } }, controller.signal))
    .rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
  expect(fetcher).toHaveBeenCalledTimes(when === 'before' ? 0 : 1);
});

it('discards a successful readback when the caller cancels during the read', async () => {
  const controller = new AbortController();
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
    .mockRejectedValueOnce(new TypeError('response lost'))
    .mockImplementationOnce(async () => { controller.abort(); return json({ ...next(), memories: [] }); });
  vi.stubGlobal('fetch', fetcher);
  await expect(updateAgentAwareness(alice, { schoolId: 'pu', expectedRevision: 0, command: { type: 'memory.clear' } }, controller.signal))
    .rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
  expect(fetcher.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'GET']);
});

it.each(['write', 'readback'] as const)('bounds a stalled %s request and never repeats the mutation', async stalled => {
  vi.useFakeTimers();
  const saved = { ...next(), memories: [] };
  const pendingResponse = (_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  });
  const fetcher = vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  if (stalled === 'write') fetcher.mockImplementationOnce(pendingResponse).mockResolvedValueOnce(json(saved));
  else fetcher.mockRejectedValueOnce(new TypeError('response lost')).mockImplementationOnce(pendingResponse);
  vi.stubGlobal('fetch', fetcher);
  const outcome = updateAgentAwareness(alice, { schoolId: 'pu', expectedRevision: 0, command: { type: 'memory.clear' } }).catch(error => error);
  await vi.advanceTimersByTimeAsync(20_000);
  if (stalled === 'write') expect(await outcome).toEqual(saved);
  else expect(await outcome).toMatchObject({ code: 'AGENT_AWARENESS_RESULT_UNKNOWN' });
  expect(fetcher.mock.calls.map(([, init]) => init.method)).toEqual(['POST', 'GET']);
  expect(vi.getTimerCount()).toBe(0);
});

it('broadcasts only an account/campus invalidation, never session or memory data', () => {
  const changed = vi.fn(), unrelated = vi.fn();
  const stop = subscribeAgentAwarenessChange(alice, changed);
  const stopOther = subscribeAgentAwarenessChange(bob, unrelated);
  announceAgentAwarenessChange(alice);
  expect(changed).toHaveBeenCalledTimes(1);
  expect(unrelated).not.toHaveBeenCalled();
  const stored = Object.keys(localStorage).map(key => key + localStorage.getItem(key)).join('');
  expect(stored).not.toContain(alice.context);
  expect(stored).not.toContain('重要作業');
  stop(); stopOther();
});
