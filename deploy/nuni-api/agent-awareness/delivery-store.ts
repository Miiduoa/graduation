import {
  AGENT_AWARENESS_SOURCES,
  AGENT_ATTENTION_RECHECK_MS,
  defaultAgentAwarenessPreferences,
  evaluateAgentAttentionDelivery,
  type AgentAttentionItem,
  type AgentAwarenessPreferences,
  type AgentAwarenessSource,
  type AgentSourceSnapshot,
  type SourceObservation,
} from './delivery-policy';
import type {
  PackagedAwarenessDatabase,
  PackagedAwarenessQuery,
  PackagedAwarenessScope,
  PackagedAwarenessSourceResult,
  PackagedAwarenessStore,
} from './production-host';

type FreshReader = (
  scope: PackagedAwarenessScope,
  preferences: unknown,
  query: PackagedAwarenessQuery,
  sourceSignal: AbortSignal,
) => Promise<PackagedAwarenessSourceResult>;

type Row = Record<string, unknown>;
type Scope = { accountId: string; schoolId: string };
type ScopeRow = Row & {
  generation: number;
  preferences: AgentAwarenessPreferences;
  sources: AgentSourceSnapshot[];
  observations: SourceObservation[];
};
const MIN_SWEEP_MS = 60_000;
const iso = (value: unknown): string => new Date(value as string | number | Date).toISOString();
const timestamp = (value: unknown) => Date.parse(iso(value));

class DeliveryStoreError extends Error {
  constructor(readonly status: number, readonly code: string) {
    super(code);
    this.name = 'DeliveryStoreError';
  }
}

function scopeArguments(scope: Scope): [string, string] {
  if (!/^pa_[0-9a-f-]{36}$/u.test(scope.accountId)) throw new DeliveryStoreError(401, 'SIGN_IN_REQUIRED');
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/u.test(scope.schoolId) || scope.schoolId === 'personal')
    throw new DeliveryStoreError(422, 'AGENT_AWARENESS_INVALID_SCOPE');
  return [scope.accountId, scope.schoolId];
}

function asPreferences(value: unknown): AgentAwarenessPreferences {
  const fallback = defaultAgentAwarenessPreferences();
  if (!value || typeof value !== 'object') return fallback;
  const row = value as Record<string, unknown>;
  const sources = row.sources && typeof row.sources === 'object' ? row.sources as Record<string, unknown> : {};
  const quiet = row.quietHours && typeof row.quietHours === 'object' ? row.quietHours as Record<string, unknown> : {};
  return {
    enabled: row.enabled === true,
    sources: {
      coursework: sources.coursework !== false,
      calendar: sources.calendar !== false,
      announcements: sources.announcements === true,
      tronclass: sources.tronclass === true,
    },
    frequency: row.frequency === 'hourly' || row.frequency === 'daily' ? row.frequency : 'immediate',
    quietHours: {
      enabled: quiet.enabled !== false,
      start: typeof quiet.start === 'string' ? quiet.start : '22:00',
      end: typeof quiet.end === 'string' ? quiet.end : '08:00',
      timeZone: typeof quiet.timeZone === 'string' ? quiet.timeZone : 'Asia/Taipei',
    },
  };
}

function asSources(value: unknown): AgentSourceSnapshot[] {
  return Array.isArray(value) ? value as AgentSourceSnapshot[] : [];
}
function asObservations(value: unknown): SourceObservation[] {
  return Array.isArray(value) ? value as SourceObservation[] : [];
}

function itemFromRow(row: Row): AgentAttentionItem {
  const item = (row.item && typeof row.item === 'object' ? row.item : {}) as Record<string, unknown>;
  return {
    ...(item as unknown as AgentAttentionItem),
    state: String(row.state ?? item.state ?? 'queued'),
    deliverAt: iso(row.deliver_at ?? item.deliverAt),
    validUntil: iso(row.valid_until ?? item.validUntil),
    observationIds: Array.isArray(item.observationIds) ? item.observationIds.map(String) : [],
    sourceVersions: item.sourceVersions && typeof item.sourceVersions === 'object'
      ? item.sourceVersions as Record<string, string> : {},
    source: item.source as AgentAwarenessSource,
    kind: String(item.kind ?? ''),
  };
}

function completeSources(
  listed: AgentSourceSnapshot[],
  preferences: AgentAwarenessPreferences,
): AgentSourceSnapshot[] {
  return AGENT_AWARENESS_SOURCES.map(source => listed.find(item => item.source === source) ?? {
    source,
    status: preferences.enabled && preferences.sources[source] ? 'unavailable' : 'disabled',
    coverage: 'none', checkedAt: null, validUntil: null, itemCount: 0,
    message: preferences.enabled && preferences.sources[source] ? '尚未完成來源核對。' : null,
  });
}

export function createPackagedAwarenessDeliveryStore(
  database: PackagedAwarenessDatabase,
  options: { now?: () => number } = {},
): PackagedAwarenessStore<PackagedAwarenessSourceResult> {
  const now = options.now ?? Date.now;
  async function active(query: PackagedAwarenessQuery, scope: Scope) {
    scopeArguments(scope);
    if (!(await query("SELECT id FROM platform_accounts WHERE id=$1 AND state='active' FOR SHARE", [scope.accountId])).length)
      throw new DeliveryStoreError(401, 'SIGN_IN_REQUIRED');
  }
  async function notificationDecision(
    query: PackagedAwarenessQuery,
    tenantId: string,
    notificationId: string,
    revalidate?: FreshReader,
    signal?: AbortSignal,
  ) {
    const rows = await query(`SELECT platform_account_id,school_id FROM platform_agent_attention_outbox
      WHERE notification_tenant_id=$1 AND notification_id=$2`, [tenantId, notificationId]);
    if (rows.length !== 1) return { action: 'revoke' as const, reason: 'ATTENTION_RECORD_MISSING' };
    const scope = { accountId: String(rows[0].platform_account_id), schoolId: String(rows[0].school_id) };
    try { await active(query, scope); }
    catch (error) {
      if (error instanceof DeliveryStoreError && error.status === 401)
        return { action: 'revoke' as const, reason: 'ACCOUNT_UNAVAILABLE' };
      throw error;
    }
    const currentRows = await query(`SELECT * FROM platform_agent_awareness_scopes
      WHERE platform_account_id=$1 AND school_id=$2 FOR UPDATE`, scopeArguments(scope));
    const current = currentRows[0] as ScopeRow | undefined;
    const stored = (await query(`SELECT * FROM platform_agent_attention_outbox
      WHERE notification_tenant_id=$1 AND notification_id=$2 FOR UPDATE`, [tenantId, notificationId]))[0];
    if (!current || !stored || Number(current.generation) !== Number(stored.generation) || stored.state !== 'delivered')
      return { action: 'revoke' as const, reason: 'ATTENTION_REVOKED' };
    const preferences = asPreferences(current.preferences);
    let sources = completeSources(asSources(current.sources), preferences);
    let observations = asObservations(current.observations);
    if (revalidate) {
      try {
        const fresh = await revalidate(scope, preferences, query, signal ?? new AbortController().signal);
        sources = completeSources(fresh.sources as AgentSourceSnapshot[], preferences);
        observations = fresh.observations as SourceObservation[];
      } catch {
        return timestamp(stored.valid_until) <= now() + MIN_SWEEP_MS
          ? { action: 'expire' as const, reason: 'SOURCE_RECHECK_TOO_LATE' }
          : { action: 'defer' as const, reason: 'SOURCE_RECHECK_UNAVAILABLE', deliverAt: iso(now() + MIN_SWEEP_MS) };
      }
    }
    return evaluateAgentAttentionDelivery({ ...itemFromRow(stored), state: 'queued' }, {
      now: now(), preferences, sources, observations,
    });
  }

  return {
    async withNotificationDeliveryGuard(tenantId, notificationId, send, revalidate, input = {}) {
      if (!revalidate) return { decision: { action: 'defer', reason: 'SOURCE_RECHECK_REQUIRED',
        deliverAt: iso(now() + MIN_SWEEP_MS) } };
      const timeoutMs = input.timeoutMs ?? 30_000;
      const controller = new AbortController();
      const abort = () => controller.abort(input.signal?.reason);
      if (input.signal?.aborted) abort();
      else input.signal?.addEventListener('abort', abort, { once: true });
      const timer = setTimeout(
        () => controller.abort(new DOMException('Awareness dispatch deadline exceeded', 'TimeoutError')),
        timeoutMs,
      );
      const boundedCall = async <V>(run: () => Promise<V>): Promise<V> => {
        controller.signal.throwIfAborted();
        let remove = () => {};
        try {
          return await Promise.race([run(), new Promise<never>((_, reject) => {
            const cancelled = () => reject(controller.signal.reason ?? new DOMException('Aborted', 'AbortError'));
            controller.signal.addEventListener('abort', cancelled, { once: true });
            remove = () => controller.signal.removeEventListener('abort', cancelled);
            if (controller.signal.aborted) cancelled();
          })]);
        } finally { remove(); }
      };
      let sendFailed = false, sendError: unknown;
      try {
        const result = await database.transaction(async query => {
          const decision = await notificationDecision(query, tenantId, notificationId,
            (scope, preferences, tx, sourceSignal) => boundedCall(() => revalidate(scope, preferences, tx, sourceSignal)),
            controller.signal);
          if (decision.action !== 'deliver') return { decision };
          try { return { decision, result: await boundedCall(() => send(controller.signal)) }; }
          catch (error) { sendFailed = true; sendError = error; return { decision }; }
        });
        if (sendFailed) throw sendError;
        return result;
      } finally {
        clearTimeout(timer);
        input.signal?.removeEventListener('abort', abort);
      }
    },
  };
}

export { AGENT_ATTENTION_RECHECK_MS };
