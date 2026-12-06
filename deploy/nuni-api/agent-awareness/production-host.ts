import { withAgentAwarenessDeliveryGuard, type AwarenessDeliveryDecision, type AwarenessDeliveryGuard,
  type AwarenessDeliveryProvider } from './notification-provider-guard';

/** Structural host types so this file can be copied into the API tree without Web sources. */
export type PackagedAwarenessQuery = (sql: string, params?: unknown[]) => Promise<Record<string, unknown>[]>;
export type PackagedAwarenessDatabase = {
  query: PackagedAwarenessQuery;
  transaction<T>(run: (query: PackagedAwarenessQuery) => Promise<T>): Promise<T>;
};
export type PackagedAwarenessScope = { accountId: string; schoolId: string };
export type PackagedAwarenessSourceResult = {
  sources: ReadonlyArray<{
    source: string;
    status: string;
    coverage: string;
    checkedAt: string | null;
    validUntil: string | null;
    itemCount: number;
    message: string | null;
  }>;
  observations: ReadonlyArray<{
    id: string;
    source: string;
    schoolId: string;
    kind: string;
    roles: readonly string[];
    title: string;
    detail: string;
    href: string;
    version: string;
    observedAt: string;
    validUntil: string;
    state: string;
    startsAt: string | null;
    endsAt: string | null;
    dueAt: string | null;
    publishedAt: string | null;
    allDay?: true;
  }>;
};
export type PackagedAwarenessSourceReader<Result extends PackagedAwarenessSourceResult = PackagedAwarenessSourceResult> = (
  scope: PackagedAwarenessScope,
  preferences: unknown,
  signal: AbortSignal,
) => Promise<Result>;
export type PackagedAwarenessStore<Result extends PackagedAwarenessSourceResult = PackagedAwarenessSourceResult> = {
  withNotificationDeliveryGuard<T>(
    tenantId: string,
    notificationId: string,
    send: (signal: AbortSignal) => Promise<T>,
    revalidate: (
      scope: PackagedAwarenessScope,
      preferences: unknown,
      query: PackagedAwarenessQuery,
      sourceSignal: AbortSignal,
    ) => Promise<Result>,
    input?: { signal?: AbortSignal; timeoutMs?: number },
  ): Promise<{ decision: AwarenessDeliveryDecision; result?: T }>;
};

/** Concrete host composition; no provider registration or channel preference changes. */
export function createAgentAwarenessGuardedProviders<Result extends PackagedAwarenessSourceResult>(input: {
  providers: Partial<Record<'push' | 'email' | 'sms', AwarenessDeliveryProvider>>;
  store: PackagedAwarenessStore<Result>;
  createSourceReader(database: PackagedAwarenessDatabase): PackagedAwarenessSourceReader<Result>;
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
