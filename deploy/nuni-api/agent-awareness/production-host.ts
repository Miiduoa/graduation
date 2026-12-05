import type { AgentAwarenessDatabase, AgentAwarenessStore } from '../../../apps/web/src/lib/nuni/agentAwarenessStore';
import type { AgentAwarenessSourceReader } from '../../../apps/web/src/lib/nuni/agentAwarenessService';
import { withAgentAwarenessDeliveryGuard, type AwarenessDeliveryGuard,
  type AwarenessDeliveryProvider } from './notification-provider-guard';

/** Concrete host composition; no provider registration or channel preference changes. */
export function createAgentAwarenessGuardedProviders(input: {
  providers: Partial<Record<'push' | 'email' | 'sms', AwarenessDeliveryProvider>>;
  store: Pick<AgentAwarenessStore, 'withNotificationDeliveryGuard'>;
  createSourceReader(database: AgentAwarenessDatabase): AgentAwarenessSourceReader;
}): Partial<Record<'push' | 'email' | 'sms', AwarenessDeliveryProvider>> {
  const guard: AwarenessDeliveryGuard = {
    withNotificationDeliveryGuard: (tenantId, notificationId, send, signal) => input.store.withNotificationDeliveryGuard(
      tenantId, notificationId, send,
      (scope, preferences, query, sourceSignal) => {
        // The store already owns this connection's account/scope transaction.
        // A collector transaction remains on that same connection and lock scope.
        const database: AgentAwarenessDatabase = { query, transaction: run => run(query) };
        return input.createSourceReader(database)(scope, preferences, sourceSignal);
      }, { signal, timeoutMs: 30_000 },
    ),
  };
  const providers: Partial<Record<'push' | 'email' | 'sms', AwarenessDeliveryProvider>> = {};
  for (const channel of ['push', 'email', 'sms'] as const) {
    const provider = input.providers[channel];
    if (provider) providers[channel] = withAgentAwarenessDeliveryGuard(provider, guard);
  }
  return providers;
}
