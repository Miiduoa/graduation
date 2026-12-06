// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { defaultAgentAwarenessPreferences, type AgentAwarenessSnapshot } from '@campus/shared/src/agentAwareness';
import { emptyAgentSourceSnapshots } from '@campus/shared/src/agentAttentionPolicy';
import { createAgentAwarenessService } from './agentAwarenessService';
import { resolveAgentAwarenessStore, type AgentAwarenessStore, type AgentAwarenessSweepClaim } from './agentAwarenessStore';
import { AgentAwarenessDeliveryDeferred, agentAwarenessDeferredUntil,
  withAgentAwarenessDeliveryGuard, type AwarenessDeliveryMessage } from '../../../../../deploy/nuni-api/agent-awareness/notification-provider-guard';

const scope = { accountId: 'pa_11111111-1111-4111-8111-111111111111', schoolId: 'pu' };
const now = Date.parse('2026-12-05T04:00:00Z');
const preferences = { ...defaultAgentAwarenessPreferences(), enabled: true };
const snapshot: AgentAwarenessSnapshot = { ...scope, version: 1, revision: 1, serverTime: new Date(now).toISOString(),
  preferences, memories: [], sources: emptyAgentSourceSnapshots(), observations: [], notifications: [],
  runtime: { status: 'unavailable', lastCheckedAt: null, nextCheckAt: new Date(now).toISOString() } };
const claim: AgentAwarenessSweepClaim = { ...scope, token: 'test-lease', generation: 1,
  leaseUntil: new Date(now + 60_000).toISOString(), snapshot };

describe('agent awareness orchestration boundaries', () => {
  it('fails closed without a database instead of pretending a preference was saved', async () => {
    const store = resolveAgentAwarenessStore({});
    await expect(store.read(scope)).rejects.toMatchObject({ status: 503, code: 'AGENT_AWARENESS_STORE_UNAVAILABLE' });
    await expect(store.updatePreferences(scope, 0, preferences)).rejects.toMatchObject({ status: 503 });
  });

  it('joins one in-flight explicit refresh and returns the durable state', async () => {
    const requestSweep = vi.fn(async () => {}), completeSweep = vi.fn(async () => true), read = vi.fn(async () => snapshot);
    let finish: (value: { sources: typeof snapshot.sources; observations: [] }) => void = () => {};
    const readSources = vi.fn(async () => new Promise<{ sources: typeof snapshot.sources; observations: [] }>(resolve => { finish = resolve; }));
    const store = { requestSweep, claimSweep: vi.fn(async () => claim), completeSweep, read,
      failSweep: vi.fn(async () => true) } as unknown as AgentAwarenessStore;
    const service = createAgentAwarenessService({ store, readSources, now: () => now });
    const first = service.refresh(scope), second = service.refresh(scope);
    expect(first).toBe(second);
    await vi.waitFor(() => expect(readSources).toHaveBeenCalledTimes(1));
    finish({ sources: snapshot.sources, observations: [] });
    expect(await first).toBe(snapshot);
    expect(requestSweep).toHaveBeenCalledTimes(1);
    expect(completeSweep).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('leases at most three immediately runnable sources rather than letting a batch tail expire in a queue', async () => {
    let available = 7, active = 0, maximum = 0;
    const claimedLimits: number[] = [];
    const store = {
      claimSweeps: vi.fn(async ({ limit }: { limit: number }) => {
        claimedLimits.push(limit);
        const count = Math.min(available, limit); available -= count;
        return Array.from({ length: count }, (_, index) => ({ ...claim, token: `lease-${available}-${index}` }));
      }), completeSweep: vi.fn(async () => true), failSweep: vi.fn(async () => true),
    } as unknown as AgentAwarenessStore;
    const service = createAgentAwarenessService({ store, now: () => now, readSources: async () => {
      active++; maximum = Math.max(maximum, active);
      await new Promise(resolve => setTimeout(resolve, 5));
      active--;
      return { sources: snapshot.sources, observations: [] };
    } });
    expect(await service.runBatch({ limit: 7 })).toMatchObject({ claimed: 7, checked: 7, failed: 0 });
    expect(claimedLimits).toEqual([3, 3, 1]);
    expect(maximum).toBe(3);
  });
});

describe('candidate nuni notification worker adapter', () => {
  const message: AwarenessDeliveryMessage = { tenantId: 'pu', notificationId: 'test-notification',
    recipientPersonId: 'existing-person', channel: 'push', title: 'nuni', body: '新提醒', topic: 'system',
    templateKey: 'platform-agent-awareness-v1', templateVersion: 1 };

  it('does not accept forged, past or unbounded deferral metadata', () => {
    const next = new Date(now + 60_000).toISOString();
    expect(agentAwarenessDeferredUntil({ resumeAt: next }, now)).toBeNull();
    expect(agentAwarenessDeferredUntil(new AgentAwarenessDeliveryDeferred(new Date(now - 1).toISOString()), now)).toBeNull();
    expect(agentAwarenessDeferredUntil(new AgentAwarenessDeliveryDeferred(new Date(now + 4 * 86400_000).toISOString()), now)).toBeNull();
    expect(agentAwarenessDeferredUntil(new AgentAwarenessDeliveryDeferred(next), now)).toBe(next);
  });

  it('honors cancellation and leaves unrelated notifications with their original provider', async () => {
    const send = vi.fn(async () => ({ providerReference: 'accepted' }));
    const guard = vi.fn(async () => ({ decision: { action: 'revoke' as const, reason: 'revoked' } }));
    const provider = withAgentAwarenessDeliveryGuard({ send }, { withNotificationDeliveryGuard: guard });
    const abort = new AbortController(); abort.abort();
    await expect(provider.send(message, abort.signal)).rejects.toThrow();
    expect(guard).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(await provider.send({ ...message, templateKey: 'existing-notice' })).toEqual({ providerReference: 'accepted' });
    expect(guard).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
  });
});
