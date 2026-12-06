import type { AgentAwarenessPreferences, AgentAwarenessSnapshot } from '@campus/shared/src/agentAwareness';
import { parseAgentAwarenessSnapshot } from '@campus/shared/src/agentAwareness';
import { planAgentAttention } from '@campus/shared/src/agentAttentionPolicy';
import {
  type AgentAwarenessNotificationSink,
  type AgentAwarenessScope,
  type AgentAwarenessSourceResult,
  type AgentAwarenessStore,
  type AgentAwarenessSweepClaim,
} from './agentAwarenessStore';

export type AgentAwarenessSourceReader = (
  scope: AgentAwarenessScope,
  preferences: AgentAwarenessPreferences,
  signal: AbortSignal,
) => Promise<AgentAwarenessSourceResult>;
export type AgentAwarenessServiceOptions = {
  store: AgentAwarenessStore;
  readSources: AgentAwarenessSourceReader;
  /** A SQL sink is optional: without it notifications remain visibly queued. */
  enqueueNotification?: AgentAwarenessNotificationSink;
  now?: () => number;
  readTimeoutMs?: number;
  sweepIntervalMs?: number;
};
export type AgentAwarenessBatchResult = {
  claimed: number; checked: number; failed: number;
  linked: number; deferred: number; suppressed: number; deliveryFailed: number;
};

/** No session retention, model call or client-presence requirement. */
export function createAgentAwarenessService(options: AgentAwarenessServiceOptions) {
  const now = options.now ?? Date.now;
  const timeout = options.readTimeoutMs ?? 20_000;
  const interval = options.sweepIntervalMs ?? 5 * 60_000;
  if (!Number.isInteger(timeout) || timeout < 10 || timeout > 120_000 ||
      !Number.isInteger(interval) || interval < 60_000 || interval > 60 * 60_000)
    throw new Error('Invalid agent awareness worker timing');
  const inFlight = new Map<string, Promise<AgentAwarenessSnapshot>>();

  async function check(claim: AgentAwarenessSweepClaim, signal?: AbortSignal): Promise<boolean> {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const abort = () => controller.abort(signal?.reason);
    if (signal?.aborted) abort();
    else signal?.addEventListener('abort', abort, { once: true });
    let cancelDeadline: (() => void) | undefined;
    try {
      const deadline = new Promise<never>((_, reject) => {
        const cancel = () => reject(new DOMException('Source read cancelled', 'AbortError'));
        cancelDeadline = () => controller.signal.removeEventListener('abort', cancel);
        controller.signal.addEventListener('abort', cancel, { once: true });
        timer = setTimeout(() => controller.abort(new DOMException('Source read deadline exceeded', 'TimeoutError')), timeout);
        if (controller.signal.aborted) cancel();
      });
      const sources = await Promise.race([
        options.readSources({ accountId: claim.accountId, schoolId: claim.schoolId }, claim.snapshot.preferences, controller.signal),
        deadline,
      ]);
      controller.signal.throwIfAborted();
      // Strict canonical projection prevents a collector from storing cross-school
      // identifiers, unsafe destinations or a future checked-at success.
      const normalized = parseAgentAwarenessSnapshot({ ...claim.snapshot,
        sources: sources.sources, observations: sources.observations, serverTime: new Date(now()).toISOString() }, claim);
      const plan = planAgentAttention({ now: now(), schoolId: claim.schoolId,
        preferences: claim.snapshot.preferences, sources: normalized.sources, observations: normalized.observations,
        previousObservations: claim.snapshot.observations, existing: claim.snapshot.notifications });
      return await options.store.completeSweep(claim, {
        sources: normalized.sources, observations: normalized.observations, ...plan,
        nextCheckAt: new Date(now() + interval).toISOString(),
      });
    } catch (error) {
      await options.store.failSweep(claim, controller.signal.aborted ? 'SOURCE_READ_ABORTED' : 'SOURCE_UNAVAILABLE');
      if (signal?.aborted) throw signal.reason ?? error;
      return false;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      cancelDeadline?.();
    }
  }

  async function deliver(limit: number) {
    if (!options.enqueueNotification) return { linked: 0, deferred: 0, suppressed: 0, failed: 0 };
    return options.store.deliverDue(options.enqueueNotification, limit);
  }

  return {
    /** UI refresh joins its own in-flight read, then uses the shared durable lease. */
    refresh(scope: AgentAwarenessScope, input: { signal?: AbortSignal } = {}): Promise<AgentAwarenessSnapshot> {
      const key = JSON.stringify([scope.accountId, scope.schoolId]);
      const active = inFlight.get(key);
      if (active) return active;
      const pending = (async () => {
        input.signal?.throwIfAborted();
        await options.store.requestSweep(scope);
        const claim = await options.store.claimSweep(scope, Math.max(60_000, timeout + 15_000));
        if (claim) await check(claim, input.signal);
        input.signal?.throwIfAborted();
        // This endpoint never dispatches notifications for a different user.
        // The periodic worker owns global delivery; the UI still sees queued items.
        return options.store.read(scope);
      })();
      inFlight.set(key, pending);
      void pending.finally(() => { if (inFlight.get(key) === pending) inFlight.delete(key); }).catch(() => {});
      return pending;
    },
    async runBatch(input: { limit?: number; signal?: AbortSignal } = {}): Promise<AgentAwarenessBatchResult> {
      input.signal?.throwIfAborted();
      const limit = input.limit ?? 20;
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) throw new Error('Invalid awareness batch size');
      const result: AgentAwarenessBatchResult = { claimed: 0, checked: 0, failed: 0,
        linked: 0, deferred: 0, suppressed: 0, deliveryFailed: 0 };
      // Claim only work that can start immediately, so the tail of a large batch
      // cannot lose its lease while waiting behind a slow source reader.
      while (result.claimed < limit) {
        input.signal?.throwIfAborted();
        const claims = await options.store.claimSweeps({ limit: Math.min(3, limit - result.claimed),
          leaseMs: Math.max(60_000, timeout + 15_000) });
        if (!claims.length) break;
        result.claimed += claims.length;
        const outcomes = await Promise.allSettled(claims.map(async claim => {
          if (input.signal?.aborted) { await options.store.failSweep(claim, 'SOURCE_READ_ABORTED'); return false; }
          return check(claim, input.signal);
        }));
        for (const outcome of outcomes) {
          if (outcome.status === 'fulfilled' && outcome.value) result.checked++;
          else result.failed++;
        }
      }
      input.signal?.throwIfAborted();
      const delivery = await deliver(limit);
      return { ...result, linked: delivery.linked, deferred: delivery.deferred,
        suppressed: delivery.suppressed, deliveryFailed: delivery.failed };
    },
  };
}
export type AgentAwarenessService = ReturnType<typeof createAgentAwarenessService>;
