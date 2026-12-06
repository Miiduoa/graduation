import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  announceAgentAwarenessChange, readAgentAwareness, subscribeAgentAwarenessChange, updateAgentAwareness,
} from './agentAwarenessClient';
import { awarenessAlice as alice, awarenessBob as bob, awarenessJson as json, awarenessSnapshot as snapshot } from './agentAwareness.testSupport';

beforeEach(() => { localStorage.clear(); });
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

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
  await expect(updateAgentAwareness(alice, { schoolId: 'pu', expectedRevision: 0, command })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  const count = fetcher.mock.calls.length;
  await expect(updateAgentAwareness(alice, { schoolId: 'nthu', expectedRevision: 0, command })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  expect(fetcher).toHaveBeenCalledTimes(count);
});

it('never retries a lost mutation and preserves the conflict status for the editor', async () => {
  const fetcher = vi.fn(async () => json({ error: 'AGENT_AWARENESS_REVISION_CONFLICT' }, 409));
  vi.stubGlobal('fetch', fetcher);
  await expect(updateAgentAwareness(alice, { schoolId: 'pu', expectedRevision: 0, command: { type: 'memory.clear' } })).rejects.toMatchObject({ status: 409 });
  expect(fetcher).toHaveBeenCalledTimes(1);
  fetcher.mockRejectedValue(new TypeError('network disconnected after write'));
  await expect(updateAgentAwareness(alice, { schoolId: 'pu', expectedRevision: 0, command: { type: 'memory.clear' } })).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('does not treat a retained memory as a successful delete or an unchanged reminder as read', async () => {
  const fetcher = vi.fn(async () => json({ ...snapshot(), revision: 1 }));
  vi.stubGlobal('fetch', fetcher);
  await expect(updateAgentAwareness(alice, { schoolId: 'pu', expectedRevision: 0, command: { type: 'memory.delete', id: 'memory-1' } })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  await expect(updateAgentAwareness(alice, { schoolId: 'pu', expectedRevision: 0, command: { type: 'notification.read', id: 'notice-1' } })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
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
