import { createRequire } from 'node:module';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { NuniError } from '@campus/shared/src/nuni';
import type {
  AgentAwarenessSnapshot, AgentAwarenessPreferences, AgentMemory,
  AgentSourceSnapshot, SourceObservation, AgentAttentionItem,
  AgentAttentionCandidate, AgentAwarenessCommand,
} from '@campus/shared/src/agentAwareness';
import {
  defaultAgentAwarenessPreferences,
  AGENT_AWARENESS_SOURCES,
  parseAgentAwarenessCommand,
  parseAgentAwarenessSnapshot,
} from '@campus/shared/src/agentAwareness';
import { agentSourceFreshness, evaluateAgentAttentionDelivery } from '@campus/shared/src/agentAttentionPolicy';
import { postgresQuery, type SqlQuery } from './assignmentFileStore';

export type AgentAwarenessScope = { accountId: string; schoolId: string };
/** A transaction must execute every callback query on one checked-out connection. */
export interface AgentAwarenessDatabase {
  query: SqlQuery;
  transaction<T>(run: (query: SqlQuery) => Promise<T>): Promise<T>;
}
export type AgentAwarenessSourceResult = {
  sources: AgentSourceSnapshot[];
  observations: SourceObservation[];
};
export type AgentAwarenessDeliverySourceReader = (
  scope: AgentAwarenessScope, preferences: AgentAwarenessPreferences, query: SqlQuery, signal: AbortSignal,
) => Promise<AgentAwarenessSourceResult>;
export type AgentAwarenessSweepClaim = AgentAwarenessScope & {
  token: string;
  generation: number;
  leaseUntil: string;
  snapshot: AgentAwarenessSnapshot;
};
export type AgentAwarenessSweepResult = AgentAwarenessSourceResult & {
  candidates: AgentAttentionCandidate[];
  revokedIds: string[];
  expiredIds: string[];
  nextCheckAt: string;
};
/** This only enqueues into the existing SQL notification pipeline; never sends externally. */
export type AgentAwarenessNotificationSink = (
  query: SqlQuery,
  input: AgentAwarenessScope & { item: AgentAttentionItem },
) => Promise<{ notificationId: string; tenantId: string; personId: string }>;
export const AGENT_AWARENESS_NOTIFICATION_TEMPLATE = 'platform-agent-awareness-v1';

type Row = Record<string, unknown>;
export type AgentNotificationDeliveryDecision = {
  action: 'deliver' | 'defer' | 'expire' | 'revoke'; deliverAt?: string; reason: string;
};
type ScopeRow = Row & {
  revision: number; generation: number; preferences: AgentAwarenessPreferences;
  sources: AgentSourceSnapshot[]; observations: SourceObservation[];
  last_checked_at: string | Date | null; next_check_at: string | Date;
  last_error: string | null; sweep_token: string | null; sweep_lease_until: string | Date | null;
};
const MAX_SCOPES = 20;
const MAX_MEMORIES = 100;
const MAX_OUTBOX = 1000;
const MAX_REVISION = 2_147_483_646;
const DEFAULT_LEASE_MS = 60_000;
const MIN_SWEEP_MS = 60_000;
const iso = (value: unknown): string => new Date(value as string | number | Date).toISOString();
const timestamp = (value: unknown) => Date.parse(iso(value));
const failure = (status: number, code: string): never => { throw new NuniError(status, code); };
const unavailable = (): never => failure(503, 'AGENT_AWARENESS_STORE_UNAVAILABLE');
function scopeArguments(scope: AgentAwarenessScope): [string, string] {
  if (!/^pa_[0-9a-f-]{36}$/u.test(scope.accountId)) return failure(401, 'SIGN_IN_REQUIRED');
  if (!/^[a-z0-9][a-z0-9-]{0,79}$/u.test(scope.schoolId) || scope.schoolId === 'personal')
    return failure(422, 'AGENT_AWARENESS_INVALID_SCOPE');
  return [scope.accountId, scope.schoolId];
}
function revision(value: number) {
  if (!Number.isSafeInteger(value) || value < 0 || value > MAX_REVISION)
    failure(422, 'AGENT_AWARENESS_INVALID_REVISION');
}
function bounded(value: number, minimum: number, maximum: number, code = 'AGENT_AWARENESS_INVALID_LIMIT') {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) failure(422, code);
  return value;
}
function itemFromRow(row: Row): AgentAttentionItem {
  return { ...(row.item as AgentAttentionItem), state: row.state as AgentAttentionItem['state'],
    deliverAt: iso(row.deliver_at), validUntil: iso(row.valid_until) };
}

export class SqlAgentAwarenessStore {
  constructor(readonly database: AgentAwarenessDatabase, private readonly now: () => number = Date.now) {}

  private async transaction<T>(run: (query: SqlQuery) => Promise<T>): Promise<T> {
    try { return await this.database.transaction(run); }
    catch (error) {
      if (error instanceof NuniError) throw error;
      return unavailable();
    }
  }

  private async active(query: SqlQuery, scope: AgentAwarenessScope) {
    scopeArguments(scope);
    if (!(await query("SELECT id FROM platform_accounts WHERE id=$1 AND state='active' FOR SHARE", [scope.accountId])).length)
      failure(401, 'SIGN_IN_REQUIRED');
  }

  private async row(query: SqlQuery, scope: AgentAwarenessScope, lock = false): Promise<ScopeRow | null> {
    const rows = await query(`SELECT * FROM platform_agent_awareness_scopes
      WHERE platform_account_id=$1 AND school_id=$2${lock ? ' FOR UPDATE' : ''}`, scopeArguments(scope));
    return rows[0] as ScopeRow ?? null;
  }

  private async snapshot(query: SqlQuery, scope: AgentAwarenessScope, row: ScopeRow | null): Promise<AgentAwarenessSnapshot> {
    const now = this.now();
    const preferences = row?.preferences ?? defaultAgentAwarenessPreferences();
    const memories = row ? await query(`SELECT id,kind,text_content,created_at,updated_at,expires_at
      FROM platform_agent_memories WHERE platform_account_id=$1 AND school_id=$2
      AND (expires_at IS NULL OR expires_at>$3::timestamptz) ORDER BY created_at,id LIMIT $4`,
    [...scopeArguments(scope), iso(now), MAX_MEMORIES]) : [];
    const notices = row ? await query(`SELECT item,state,deliver_at,valid_until FROM platform_agent_attention_outbox
      WHERE platform_account_id=$1 AND school_id=$2 ORDER BY created_at DESC,id DESC LIMIT 100`, scopeArguments(scope)) : [];
    const sources: AgentSourceSnapshot[] = AGENT_AWARENESS_SOURCES.map(source => row?.sources.find(item => item.source === source) ?? {
      source, status: preferences.enabled && preferences.sources[source] ? 'unavailable' : 'disabled',
      coverage: 'none', checkedAt: null, validUntil: null, itemCount: 0,
      message: preferences.enabled && preferences.sources[source] ? '尚未完成來源核對。' : null,
    });
    const selected = (row?.observations ?? []).filter(item => preferences.sources[item.source]);
    const current = row?.last_checked_at && timestamp(row.last_checked_at) > now - 15 * 60_000 &&
      sources.some(source => preferences.sources[source.source] && agentSourceFreshness(source, now) === 'current') &&
      (!selected.length || selected.some(item => item.state !== 'unknown'));
    return parseAgentAwarenessSnapshot({
      version: 1, accountId: scope.accountId, schoolId: scope.schoolId, revision: row?.revision ?? 0,
      serverTime: iso(now), preferences,
      memories: memories.map(memory => ({ id: memory.id, kind: memory.kind, text: memory.text_content,
        createdAt: iso(memory.created_at), updatedAt: iso(memory.updated_at),
        expiresAt: memory.expires_at ? iso(memory.expires_at) : null })),
      sources, observations: row?.observations ?? [],
      notifications: notices.map(itemFromRow),
      runtime: { status: !preferences.enabled ? 'paused' : row?.last_error || !current ? 'unavailable' : 'ready',
        lastCheckedAt: row?.last_checked_at ? iso(row.last_checked_at) : null,
        nextCheckAt: preferences.enabled && row ? iso(row.next_check_at) : null },
    });
  }

  async read(scope: AgentAwarenessScope): Promise<AgentAwarenessSnapshot> {
    return this.transaction(async query => {
      await this.active(query, scope);
      return this.snapshot(query, scope, await this.row(query, scope));
    });
  }

  /** A retained scope revision is the deletion tombstone: delayed old writes cannot restore memories. */
  async command(scope: AgentAwarenessScope, expectedRevision: number, raw: AgentAwarenessCommand): Promise<AgentAwarenessSnapshot> {
    revision(expectedRevision);
    let command: AgentAwarenessCommand;
    try { command = parseAgentAwarenessCommand(raw); }
    catch { return failure(422, 'AGENT_AWARENESS_INVALID_COMMAND'); }
    return this.transaction(async query => {
      await this.active(query, scope);
      await query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [`agent-awareness:${scope.accountId}`]);
      let current = await this.row(query, scope, true);
      if ((current?.revision ?? 0) !== expectedRevision) return failure(409, 'AGENT_AWARENESS_REVISION_CONFLICT');
      if (!current) {
        const count = Number((await query('SELECT count(*)::int AS count FROM platform_agent_awareness_scopes WHERE platform_account_id=$1', [scope.accountId]))[0]?.count ?? 0);
        if (count >= MAX_SCOPES) return failure(429, 'AGENT_AWARENESS_SCOPE_LIMIT');
        await query(`INSERT INTO platform_agent_awareness_scopes(platform_account_id,school_id,preferences)
          VALUES ($1,$2,$3::jsonb)`, [...scopeArguments(scope), JSON.stringify(defaultAgentAwarenessPreferences())]);
        current = (await this.row(query, scope, true))!;
      }
      const now = iso(this.now());
      if (command.type === 'preferences.update') {
        await query(`UPDATE platform_agent_awareness_scopes SET preferences=$3::jsonb,
          generation=generation+1,sweep_token=NULL,sweep_lease_until=NULL,
          sources='[]'::jsonb,observations='[]'::jsonb,last_checked_at=NULL,last_error=NULL,next_check_at=$4,updated_at=$4
          WHERE platform_account_id=$1 AND school_id=$2`, [...scopeArguments(scope), JSON.stringify(command.preferences), now]);
        await query(`UPDATE platform_agent_attention_outbox SET state='revoked',updated_at=$3
          WHERE platform_account_id=$1 AND school_id=$2 AND state IN ('queued','delivered')`, [...scopeArguments(scope), now]);
      } else if (command.type === 'memory.upsert') {
        const memory = command.memory;
        if (memory.expiresAt && Date.parse(memory.expiresAt) <= this.now()) return failure(422, 'AGENT_MEMORY_ALREADY_EXPIRED');
        await query(`DELETE FROM platform_agent_memories WHERE platform_account_id=$1 AND school_id=$2
          AND expires_at<=$3::timestamptz`, [...scopeArguments(scope), now]);
        const existing = await query(`SELECT id FROM platform_agent_memories
          WHERE platform_account_id=$1 AND school_id=$2 AND id=$3`, [...scopeArguments(scope), memory.id]);
        if (!existing.length) {
          const count = Number((await query(`SELECT count(*)::int AS count FROM platform_agent_memories
            WHERE platform_account_id=$1 AND school_id=$2`, scopeArguments(scope)))[0]?.count ?? 0);
          if (count >= MAX_MEMORIES) return failure(429, 'AGENT_MEMORY_LIMIT');
        }
        await query(`INSERT INTO platform_agent_memories(platform_account_id,school_id,id,kind,text_content,created_at,updated_at,expires_at)
          VALUES ($1,$2,$3,$4,$5,$6,$6,$7) ON CONFLICT (platform_account_id,school_id,id)
          DO UPDATE SET kind=EXCLUDED.kind,text_content=EXCLUDED.text_content,updated_at=EXCLUDED.updated_at,expires_at=EXCLUDED.expires_at`,
        [...scopeArguments(scope), memory.id, memory.kind, memory.text, now, memory.expiresAt]);
      } else if (command.type === 'memory.delete') {
        await query('DELETE FROM platform_agent_memories WHERE platform_account_id=$1 AND school_id=$2 AND id=$3', [...scopeArguments(scope), command.id]);
      } else if (command.type === 'memory.clear') {
        await query('DELETE FROM platform_agent_memories WHERE platform_account_id=$1 AND school_id=$2', scopeArguments(scope));
      } else if (command.type === 'notification.read' || command.type === 'notification.dismiss') {
        const result = await query(`UPDATE platform_agent_attention_outbox SET state=$4,updated_at=$5
          WHERE platform_account_id=$1 AND school_id=$2 AND id=$3 RETURNING id`,
        [...scopeArguments(scope), command.id, command.type === 'notification.read' ? 'read' : 'dismissed', now]);
        if (!result.length) return failure(404, 'AGENT_NOTIFICATION_NOT_FOUND');
      }
      await query(`UPDATE platform_agent_awareness_scopes SET revision=revision+1,updated_at=$3
        WHERE platform_account_id=$1 AND school_id=$2`, [...scopeArguments(scope), now]);
      return this.snapshot(query, scope, await this.row(query, scope));
    });
  }

  updatePreferences(scope: AgentAwarenessScope, expectedRevision: number, preferences: AgentAwarenessPreferences) {
    return this.command(scope, expectedRevision, { type: 'preferences.update', preferences });
  }
  putMemory(scope: AgentAwarenessScope, expectedRevision: number, memory: Pick<AgentMemory, 'id' | 'kind' | 'text' | 'expiresAt'>) {
    return this.command(scope, expectedRevision, { type: 'memory.upsert', memory });
  }
  deleteMemory(scope: AgentAwarenessScope, expectedRevision: number, id: string) {
    return this.command(scope, expectedRevision, { type: 'memory.delete', id });
  }
  clearMemories(scope: AgentAwarenessScope, expectedRevision: number) {
    return this.command(scope, expectedRevision, { type: 'memory.clear' });
  }

  /** Explicitly clears private state and stops tracking. A stale lease cannot recreate it. */
  async clear(scope: AgentAwarenessScope, expectedRevision: number): Promise<AgentAwarenessSnapshot> {
    revision(expectedRevision);
    return this.transaction(async query => {
      await this.active(query, scope);
      const row = await this.row(query, scope, true);
      if (!row || row.revision !== expectedRevision) return failure(409, 'AGENT_AWARENESS_REVISION_CONFLICT');
      await query('DELETE FROM platform_agent_memories WHERE platform_account_id=$1 AND school_id=$2', scopeArguments(scope));
      await query('DELETE FROM platform_agent_attention_outbox WHERE platform_account_id=$1 AND school_id=$2', scopeArguments(scope));
      await query(`UPDATE platform_agent_awareness_scopes SET revision=revision+1,generation=generation+1,
        preferences=$3::jsonb,sources='[]'::jsonb,observations='[]'::jsonb,last_checked_at=NULL,last_error=NULL,
        sweep_token=NULL,sweep_lease_until=NULL,updated_at=$4 WHERE platform_account_id=$1 AND school_id=$2`,
      [...scopeArguments(scope), JSON.stringify(defaultAgentAwarenessPreferences()), iso(this.now())]);
      return this.snapshot(query, scope, await this.row(query, scope));
    });
  }

  async requestSweep(scope: AgentAwarenessScope): Promise<void> {
    await this.transaction(async query => {
      await this.active(query, scope);
      const row = await this.row(query, scope, true);
      if (!row?.preferences.enabled) return;
      const earliest = row.last_checked_at ? timestamp(row.last_checked_at) + MIN_SWEEP_MS : this.now();
      await query(`UPDATE platform_agent_awareness_scopes SET next_check_at=$3 WHERE platform_account_id=$1 AND school_id=$2`,
        [...scopeArguments(scope), iso(Math.max(this.now(), earliest))]);
    });
  }

  async claimSweep(scope: AgentAwarenessScope, leaseMs = DEFAULT_LEASE_MS): Promise<AgentAwarenessSweepClaim | null> {
    bounded(leaseMs, 1_000, 300_000);
    return this.transaction(async query => {
      await this.active(query, scope);
      const row = await this.row(query, scope, true);
      const now = this.now();
      if (!row?.preferences.enabled || timestamp(row.next_check_at) > now ||
          (row.sweep_lease_until && timestamp(row.sweep_lease_until) > now)) return null;
      const token = randomBytes(32).toString('hex'), leaseUntil = iso(now + leaseMs);
      await query(`UPDATE platform_agent_awareness_scopes SET sweep_token=$3,sweep_lease_until=$4
        WHERE platform_account_id=$1 AND school_id=$2`, [...scopeArguments(scope), token, leaseUntil]);
      return { ...scope, token, generation: row.generation, leaseUntil,
        snapshot: await this.snapshot(query, scope, row) };
    });
  }

  async claimSweeps(input: { limit?: number; leaseMs?: number } = {}): Promise<AgentAwarenessSweepClaim[]> {
    const limit = bounded(input.limit ?? 20, 1, 100);
    let rows: Row[];
    try {
      rows = await this.database.query(`SELECT s.platform_account_id,s.school_id FROM platform_agent_awareness_scopes s
        JOIN platform_accounts a ON a.id=s.platform_account_id AND a.state='active'
        WHERE s.preferences->>'enabled'='true' AND s.next_check_at<=$1
        AND (s.sweep_lease_until IS NULL OR s.sweep_lease_until<=$1)
        ORDER BY s.next_check_at,s.platform_account_id,s.school_id LIMIT $2`, [iso(this.now()), limit]);
    } catch { return unavailable(); }
    const claims: AgentAwarenessSweepClaim[] = [];
    for (const row of rows) {
      try {
        const claim = await this.claimSweep({ accountId: String(row.platform_account_id), schoolId: String(row.school_id) }, input.leaseMs);
        if (claim) claims.push(claim);
      } catch (error) {
        if (!(error instanceof NuniError) || error.status !== 401) throw error;
      }
    }
    return claims;
  }

  private owns(row: ScopeRow | null, claim: AgentAwarenessSweepClaim) {
    return row?.preferences.enabled === true && row.generation === claim.generation &&
      row.sweep_token === claim.token && row.sweep_lease_until && timestamp(row.sweep_lease_until) > this.now();
  }

  async completeSweep(claim: AgentAwarenessSweepClaim, result: AgentAwarenessSweepResult): Promise<boolean> {
    return this.transaction(async query => {
      await this.active(query, claim);
      const row = await this.row(query, claim, true);
      if (!this.owns(row, claim)) return false;
      const now = this.now();
      // Reuse the public strict parser before persisting any collector output.
      parseAgentAwarenessSnapshot({ ...claim.snapshot, sources: result.sources, observations: result.observations,
        notifications: result.candidates.map(candidate => ({ ...candidate, id: `att_${randomUUID()}`, state: 'queued' })), serverTime: iso(now) });
      if (!Number.isFinite(Date.parse(result.nextCheckAt)) || Date.parse(result.nextCheckAt) < now + MIN_SWEEP_MS)
        return failure(422, 'AGENT_AWARENESS_INVALID_NEXT_CHECK');
      for (const [ids, state] of [[result.revokedIds, 'revoked'], [result.expiredIds, 'expired']] as const) {
        if (ids.length) await query(`UPDATE platform_agent_attention_outbox SET state=$4,updated_at=$5
          WHERE platform_account_id=$1 AND school_id=$2 AND id=ANY($3::text[]) AND state IN ('queued','delivered')`,
        [...scopeArguments(claim), ids, state, iso(now)]);
      }
      await query(`UPDATE platform_agent_attention_outbox SET state='expired',updated_at=$3
        WHERE platform_account_id=$1 AND school_id=$2 AND valid_until<=$3 AND state IN ('queued','delivered')`, [...scopeArguments(claim), iso(now)]);
      // A bounded tombstone set prevents unbounded personal history. Old items are
      // removed only after their validity horizon, when their source cannot resend.
      await query(`DELETE FROM platform_agent_attention_outbox WHERE platform_account_id=$1 AND school_id=$2
        AND valid_until<$3::timestamptz-interval '30 days'`, [...scopeArguments(claim), iso(now)]);
      let count = Number((await query(`SELECT count(*)::int AS count FROM platform_agent_attention_outbox
        WHERE platform_account_id=$1 AND school_id=$2`, scopeArguments(claim)))[0]?.count ?? 0);
      for (const candidate of result.candidates) {
        if (Date.parse(candidate.validUntil) <= now || count >= MAX_OUTBOX) continue;
        const item: AgentAttentionItem = { ...candidate, id: `att_${randomUUID()}`, state: 'queued' };
        const inserted = await query(`INSERT INTO platform_agent_attention_outbox
          (id,platform_account_id,school_id,generation,dedupe_key,item,state,deliver_at,valid_until,created_at,updated_at)
          VALUES ($1,$2,$3,$4,$5,$6::jsonb,'queued',$7,$8,$9,$9)
          ON CONFLICT (platform_account_id,school_id,dedupe_key) DO NOTHING RETURNING id`,
        [item.id, claim.accountId, claim.schoolId, claim.generation, createHash('sha256').update(item.dedupeKey).digest('hex'),
          JSON.stringify(item), item.deliverAt, item.validUntil, iso(now)]);
        if (inserted.length) count++;
      }
      const hasFailure = result.sources.some(source => source.status === 'unavailable' || source.coverage === 'partial');
      await query(`UPDATE platform_agent_awareness_scopes SET sources=$3::jsonb,observations=$4::jsonb,
        last_checked_at=$5,next_check_at=$6,last_error=$7,sweep_token=NULL,sweep_lease_until=NULL,updated_at=$5
        WHERE platform_account_id=$1 AND school_id=$2`,
      [...scopeArguments(claim), JSON.stringify(result.sources), JSON.stringify(result.observations), iso(now), result.nextCheckAt,
        hasFailure ? 'SOURCE_UNAVAILABLE' : null]);
      return true;
    }).catch(error => {
      if (error instanceof NuniError && error.status === 401) return false;
      throw error;
    });
  }

  async failSweep(claim: AgentAwarenessSweepClaim, code = 'SOURCE_UNAVAILABLE'): Promise<boolean> {
    if (!/^[A-Z0-9_]{1,80}$/u.test(code)) code = 'SOURCE_UNAVAILABLE';
    return this.transaction(async query => {
      await this.active(query, claim);
      const row = await this.row(query, claim, true);
      if (!this.owns(row, claim)) return false;
      await query(`UPDATE platform_agent_awareness_scopes SET sources='[]'::jsonb,observations='[]'::jsonb,
        last_checked_at=NULL,last_error=$3,next_check_at=$4,sweep_token=NULL,sweep_lease_until=NULL,updated_at=$5
        WHERE platform_account_id=$1 AND school_id=$2`,
      [...scopeArguments(claim), code, iso(this.now() + MIN_SWEEP_MS), iso(this.now())]);
      return true;
    }).catch(error => {
      if (error instanceof NuniError && error.status === 401) return false;
      throw error;
    });
  }

  /** The account+scope locks serialize this commit against pause, closure and source updates. */
  async deliverDue(sink: AgentAwarenessNotificationSink, limit = 20): Promise<{ linked: number; deferred: number; suppressed: number; failed: number }> {
    bounded(limit, 1, 100);
    let due: Row[];
    try {
      due = await this.database.query(`SELECT id,platform_account_id,school_id FROM platform_agent_attention_outbox
        WHERE state='queued' AND deliver_at<=$1 ORDER BY deliver_at,id LIMIT $2`, [iso(this.now()), limit]);
    } catch { return unavailable(); }
    const result = { linked: 0, deferred: 0, suppressed: 0, failed: 0 };
    for (const candidate of due) {
      const scope = { accountId: String(candidate.platform_account_id), schoolId: String(candidate.school_id) };
      try {
        const outcome = await this.transaction(async query => {
          await this.active(query, scope);
          const current = await this.row(query, scope, true);
          const stored = (await query(`SELECT * FROM platform_agent_attention_outbox
            WHERE platform_account_id=$1 AND school_id=$2 AND id=$3 FOR UPDATE`, [...scopeArguments(scope), candidate.id]))[0];
          if (!stored || stored.state !== 'queued' || timestamp(stored.deliver_at) > this.now()) return null;
          const item = itemFromRow(stored);
          const decision = !current || current.generation !== Number(stored.generation)
            ? { action: 'revoke' as const, reason: 'POLICY_CHANGED' }
            : evaluateAgentAttentionDelivery(item, { now: this.now(), preferences: current.preferences,
              sources: current.sources, observations: current.observations });
          if (decision.action !== 'deliver') {
            const state = decision.action === 'defer' ? 'queued' : decision.action === 'expire' ? 'expired' : 'revoked';
            await query(`UPDATE platform_agent_attention_outbox SET state=$2,deliver_at=$3,updated_at=$4 WHERE id=$1`,
              [stored.id, state, 'deliverAt' in decision ? decision.deliverAt : item.deliverAt, iso(this.now())]);
            return decision.action === 'defer' ? 'deferred' : 'suppressed';
          }
          // A missing persona or unavailable notification pipeline throws, rolling
          // back BOTH insertion and link. No external request occurs in this callback.
          const receipt = await sink(query, { ...scope, item });
          if (!receipt.notificationId || receipt.tenantId !== scope.schoolId || !receipt.personId)
            return failure(503, 'AGENT_NOTIFICATION_INVALID_RECEIPT');
          await query(`UPDATE platform_agent_attention_outbox SET state='delivered',notification_id=$2,
            notification_tenant_id=$3,notification_person_id=$4,delivery_attempts=delivery_attempts+1,last_error=NULL,updated_at=$5 WHERE id=$1`,
          [stored.id, receipt.notificationId, receipt.tenantId, receipt.personId, iso(this.now())]);
          return 'linked';
        });
        if (outcome) result[outcome]++;
      } catch (error) {
        if (error instanceof NuniError && error.status === 401) { result.suppressed++; continue; }
        result.failed++;
        // Retry only the SQL transaction. The existing delivery worker owns provider retries.
        await this.transaction(async query => {
          await this.active(query, scope);
          await this.row(query, scope, true);
          await query(`UPDATE platform_agent_attention_outbox SET deliver_at=$4,delivery_attempts=delivery_attempts+1,
            last_error='NOTIFICATION_PIPELINE_UNAVAILABLE',updated_at=$5
            WHERE platform_account_id=$1 AND school_id=$2 AND id=$3 AND state='queued'`,
          [...scopeArguments(scope), candidate.id, iso(this.now() + MIN_SWEEP_MS), iso(this.now())]);
        }).catch(() => { /* Account closure or DB outage cannot turn failure into delivery. */ });
      }
    }
    return result;
  }

  /** Must be called again by the existing external delivery worker after quiet-hours/retries. */
  async guardNotification(tenantId: string, notificationId: string): Promise<AgentNotificationDeliveryDecision> {
    return this.transaction(query => this.notificationDecision(query, tenantId, notificationId));
  }

  private async notificationDecision(query: SqlQuery, tenantId: string, notificationId: string,
    revalidate?: AgentAwarenessDeliverySourceReader, signal?: AbortSignal): Promise<AgentNotificationDeliveryDecision> {
      const rows = await query(`SELECT platform_account_id,school_id FROM platform_agent_attention_outbox
        WHERE notification_tenant_id=$1 AND notification_id=$2`, [tenantId, notificationId]);
      if (rows.length !== 1) return { action: 'revoke', reason: 'ATTENTION_RECORD_MISSING' };
      const scope = { accountId: String(rows[0].platform_account_id), schoolId: String(rows[0].school_id) };
      try { await this.active(query, scope); }
      catch (error) { if (error instanceof NuniError && error.status === 401) return { action: 'revoke', reason: 'ACCOUNT_UNAVAILABLE' }; throw error; }
      const current = await this.row(query, scope, true);
      const stored = (await query(`SELECT * FROM platform_agent_attention_outbox
        WHERE notification_tenant_id=$1 AND notification_id=$2 FOR UPDATE`, [tenantId, notificationId]))[0];
      if (!current || !stored || current.generation !== Number(stored.generation) || stored.state !== 'delivered')
        return { action: 'revoke', reason: 'ATTENTION_REVOKED' };
      let sources = current.sources, observations = current.observations;
      if (revalidate) {
        try {
          const fresh = await revalidate(scope, current.preferences, query, signal ?? new AbortController().signal);
          const normalized = parseAgentAwarenessSnapshot({ ...await this.snapshot(query, scope, current),
            sources: fresh.sources, observations: fresh.observations, serverTime: iso(this.now()) }, scope);
          sources = normalized.sources;
          observations = normalized.observations;
        } catch {
          // Failure to verify is temporary; never treat it as source completion.
          return timestamp(stored.valid_until) <= this.now() + MIN_SWEEP_MS
            ? { action: 'expire', reason: 'SOURCE_RECHECK_TOO_LATE' }
            : { action: 'defer', reason: 'SOURCE_RECHECK_UNAVAILABLE', deliverAt: iso(this.now() + MIN_SWEEP_MS) };
        }
      }
      // The shared policy handles source freshness as well as individual versions.
      return evaluateAgentAttentionDelivery({ ...itemFromRow(stored), state: 'queued' }, {
        now: this.now(), preferences: current.preferences, sources, observations,
      });
  }

  /**
   * Existing delivery workers must use this around their bounded provider send.
   * Holding account+scope locks until send returns serializes pause/closure with
   * dispatch; calling guardNotification and releasing its locks is only a preview.
   * Provider retries and unknown transport outcomes remain the worker's concern.
   */
  async withNotificationDeliveryGuard<T>(tenantId: string, notificationId: string, send: (signal: AbortSignal) => Promise<T>,
    revalidate?: AgentAwarenessDeliverySourceReader, input: { signal?: AbortSignal; timeoutMs?: number } = {}):
    Promise<{ decision: AgentNotificationDeliveryDecision; result?: T }> {
    if (!revalidate) return { decision: { action: 'defer', reason: 'SOURCE_RECHECK_REQUIRED',
      deliverAt: iso(this.now() + MIN_SWEEP_MS) } };
    const timeoutMs = bounded(input.timeoutMs ?? 30_000, 10, 35_000);
    const controller = new AbortController();
    const abort = () => controller.abort(input.signal?.reason);
    if (input.signal?.aborted) abort();
    else input.signal?.addEventListener('abort', abort, { once: true });
    const timer = setTimeout(() => controller.abort(new DOMException('Awareness dispatch deadline exceeded', 'TimeoutError')), timeoutMs);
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
      const result = await this.transaction(async query => {
        const decision = await this.notificationDecision(query, tenantId, notificationId,
          (scope, preferences, tx, signal) => boundedCall(() => revalidate(scope, preferences, tx, signal)), controller.signal);
        if (decision.action !== 'deliver') return { decision };
        try { return { decision, result: await boundedCall(() => send(controller.signal)) }; }
        catch (error) { sendFailed = true; sendError = error; return { decision }; }
      });
      // Preserve provider-specific retry/suppression metadata for the existing worker.
      if (sendFailed) throw sendError;
      return result;
    } finally { clearTimeout(timer); input.signal?.removeEventListener('abort', abort); }
  }
}

export type AgentAwarenessStore = SqlAgentAwarenessStore;
export function createSqlAgentAwarenessStore(database: AgentAwarenessDatabase, options: { now?: () => number } = {}) {
  return new SqlAgentAwarenessStore(database, options.now);
}

/** Existing person mapping only: no guessed campus subject, new Firebase identity or synthetic actor. */
export const enqueueSqlAgentAwarenessNotification: AgentAwarenessNotificationSink = async (query, input) => {
  const rows = await query(`SELECT p.person_id FROM platform_tenant_personas p
    JOIN platform_accounts a ON a.id=p.platform_account_id AND a.state='active'
    JOIN people person ON person.tenant_id=p.tenant_id AND person.id=p.person_id AND person.credential_status='active'
    JOIN tenants tenant ON tenant.id=p.tenant_id AND tenant.state IN ('provisioned','open')
    WHERE p.platform_account_id=$1 AND p.tenant_id=$2 FOR SHARE OF p,a,person,tenant`, scopeArguments(input));
  if (rows.length !== 1) return failure(503, 'AGENT_NOTIFICATION_PERSONA_UNAVAILABLE');
  const notificationId = randomUUID(), personId = String(rows[0].person_id);
  // notification_on_insert() atomically maintains the inbox and delivery jobs.
  // Lock-screen content stays generic; authenticated attention UI owns details.
  await query(`INSERT INTO notifications(tenant_id,id,person_id,title,body,level,topic,action_ref,template_key,template_version)
    VALUES ($1,$2,$3,'nuni 校園助理','有一則新提醒，開啟助理查看。','info','system',$4,$5,1)`,
  [input.schoolId, notificationId, personId, `/ai-assistant?schoolId=${encodeURIComponent(input.schoolId)}`,
    AGENT_AWARENESS_NOTIFICATION_TEMPLATE]);
  return { notificationId, tenantId: input.schoolId, personId };
};

type PgConnection = { query(sql: string, params?: unknown[]): Promise<{ rows: Row[] }>; release(): void };
type PgPool = { connect(): Promise<PgConnection> };
const databases = new Map<string, AgentAwarenessDatabase>();

/** The shared query helper is for independent reads; BEGIN/COMMIT use one real connection. */
export function createPostgresAgentAwarenessDatabase(connectionString: string): AgentAwarenessDatabase {
  const existing = databases.get(connectionString);
  if (existing) return existing;
  const { Pool } = createRequire(import.meta.url)('pg') as { Pool: new (options: Record<string, unknown>) => PgPool };
  const pool = new Pool({ connectionString, max: 4, connectionTimeoutMillis: 5000,
    statement_timeout: 15000, idle_in_transaction_session_timeout: 40000 });
  const database: AgentAwarenessDatabase = {
    query: postgresQuery(connectionString),
    async transaction(run) {
      const connection = await pool.connect();
      try {
        await connection.query('BEGIN');
        await connection.query("SET LOCAL lock_timeout = '5s'");
        const result = await run(async (sql, params) => (await connection.query(sql, params)).rows);
        await connection.query('COMMIT');
        return result;
      } catch (error) {
        await connection.query('ROLLBACK').catch(() => {});
        throw error;
      } finally { connection.release(); }
    },
  };
  databases.set(connectionString, database);
  return database;
}

export function resolveAgentAwarenessStore(env: Record<string, string | undefined> = process.env): AgentAwarenessStore {
  const url = env.PLATFORM_ASSISTANT_DATABASE_URL?.trim() || env.ASSIGNMENT_FILE_DATABASE_URL?.trim() || env.DATABASE_URL?.trim();
  if (!url) return createSqlAgentAwarenessStore({ query: async () => unavailable(), transaction: async () => unavailable() });
  return createSqlAgentAwarenessStore(createPostgresAgentAwarenessDatabase(url));
}
