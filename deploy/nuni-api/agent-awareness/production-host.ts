import { withAgentAwarenessDeliveryGuard, type AwarenessDeliveryGuard,
  type AwarenessDeliveryProvider } from './notification-provider-guard';

/** Structural host types so this file can be copied into the API tree without Web sources. */
export type PackagedAwarenessQuery = (sql: string, params?: unknown[]) => Promise<unknown[]>;
export type PackagedAwarenessDatabase = {
  query: PackagedAwarenessQuery;
  transaction<T>(run: (query: PackagedAwarenessQuery) => Promise<T>): Promise<T>;
};
export type PackagedAwarenessScope = { accountId: string; schoolId: string };
export type PackagedAwarenessSourceReader = (
  scope: PackagedAwarenessScope,
  preferences: unknown,
  signal: AbortSignal,
) => Promise<unknown>;
export type PackagedAwarenessStore = {
  withNotificationDeliveryGuard<T>(
    tenantId: string,
    notificationId: string,
    send: (signal: AbortSignal) => Promise<T>,
    revalidate: (
      scope: PackagedAwarenessScope,
      preferences: unknown,
      query: PackagedAwarenessQuery,
      sourceSignal: AbortSignal,
    ) => Promise<unknown>,
    input?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<{ decision: { action: string; deliverAt?: string; reason: string }; result?: T }>;
};

/** Concrete host composition; no provider registration or channel preference changes. */
export function createAgentAwarenessGuardedProviders(input: {
  providers: Partial<Record<'push' | 'email' | 'sms', AwarenessDeliveryProvider>>;
  store: PackagedAwarenessStore;
  createSourceReader(database: PackagedAwarenessDatabase): PackagedAwarenessSourceReader;
}): Partial<Record<'push' | 'email' | 'sms', AwarenessDeliveryProvider>> {
  const guard: AwarenessDeliveryGuard = {
    withNotificationDeliveryGuard: (tenantId, notificationId, send, signal) => input.store.withNotificationDeliveryGuard(
      tenantId, notificationId, send,
      (scope, preferences, query, sourceSignal) => {
        // The store already owns this connection's account/scope transaction.
        // A collector transaction remains on that same connection and lock scope.
        const database: PackagedAwarenessDatabase = { query, transaction: run => run(query) };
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
