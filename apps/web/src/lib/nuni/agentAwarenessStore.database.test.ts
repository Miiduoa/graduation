// @vitest-environment node
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { defaultAgentAwarenessPreferences, AGENT_AWARENESS_SOURCES,
  type AgentAttentionCandidate, type AgentAwarenessPreferences, type AgentSourceSnapshot, type SourceObservation } from '@campus/shared/src/agentAwareness';
import { createSqlAgentAwarenessStore, enqueueSqlAgentAwarenessNotification,
  type AgentAwarenessDatabase, type AgentAwarenessStore, type AgentAwarenessSweepClaim } from './agentAwarenessStore';
import { createAgentAwarenessService } from './agentAwarenessService';
import { AGENT_REVIEWED_COURSES_SQL, createAgentAwarenessSourceCollector } from './agentAwarenessSources';
import { createAgentAwarenessGuardedProviders } from '../../../../../deploy/nuni-api/agent-awareness/production-host';
import { AgentAwarenessDeliveryDeferred, AgentAwarenessDeliverySuppressed,
  type AwarenessDeliveryMessage } from '../../../../../deploy/nuni-api/agent-awareness/notification-provider-guard';

// Only an explicitly selected disposable PostgreSQL/PGlite database is permitted.
// Ambient DATABASE_URL and real identities are never used by this suite.
const modulePath = process.env.NUNI_AWARENESS_TEST_PGLITE;
const port = process.env.NUNI_TEST_POSTGRES_PORT;
const schema = `awareness_${process.pid}_${randomUUID().replaceAll('-', '').slice(0, 10)}`;
const a = 'pa_11111111-1111-4111-8111-111111111111';
const b = 'pa_22222222-2222-4222-8222-222222222222';
const scope = { accountId: a, schoolId: 'pu' };
type Queryable = { query(sql: string, params?: unknown[]): Promise<{ rows: Record<string, unknown>[] }> };
type PgClient = Queryable & { connect(): Promise<void>; end(): Promise<void> };
type Embedded = Queryable & { exec(sql: string): Promise<unknown>; transaction<T>(run: (tx: Queryable) => Promise<T>): Promise<T>; close(): Promise<void> };
let db: AgentAwarenessDatabase;
let exec: (sql: string) => Promise<unknown>;
let cleanup: () => Promise<void>;
let store: AgentAwarenessStore;
let now: number;
let prefs: AgentAwarenessPreferences;
const at = (offset = 0) => new Date(now + offset).toISOString();

function sourceData(version = 'source-v1', state: SourceObservation['state'] = 'pending') {
  const observation: SourceObservation = { id: 'assignment:one', source: 'coursework', schoolId: 'pu',
    kind: 'assignment', roles: ['student'], title: '資料庫作業', detail: '本人課班作業', href: '/classroom?schoolId=pu',
    version, observedAt: at(), validUntil: at(10 * 60_000), state,
    startsAt: null, endsAt: null, dueAt: at(60 * 60_000), publishedAt: null };
  const sources: AgentSourceSnapshot[] = AGENT_AWARENESS_SOURCES.map(source => source === 'coursework'
    ? { source, status: 'ready', coverage: 'complete', checkedAt: at(), validUntil: at(10 * 60_000), itemCount: 1, message: null }
    : { source, status: 'disabled', coverage: 'none', checkedAt: null, validUntil: null, itemCount: 0, message: null });
  return { sources, observations: [observation] };
}
function candidate(version = 'source-v1'): AgentAttentionCandidate {
  return { dedupeKey: `due_soon:assignment:one:${version}`, kind: 'due_soon', source: 'coursework',
    observationIds: ['assignment:one'], sourceVersions: { 'assignment:one': version }, title: '作業即將截止',
    body: '資料庫作業一小時後截止。', href: '/classroom?schoolId=pu', createdAt: at(), deliverAt: at(), validUntil: at(60 * 60_000) };
}
async function sweep(claim?: AgentAwarenessSweepClaim, version = 'source-v1', state: SourceObservation['state'] = 'pending') {
  const lease = claim ?? await store.claimSweep(scope);
  expect(lease).not.toBeNull();
  return store.completeSweep(lease!, { ...sourceData(version, state), candidates: state === 'pending' ? [candidate(version)] : [],
    revokedIds: [], expiredIds: [], nextCheckAt: at(5 * 60_000) });
}

describe.skipIf(!modulePath && !port)('isolated PostgreSQL agent awareness domain', () => {
  beforeAll(async () => {
    if (port) {
      const numeric = Number(port);
      if (!/^\d+$/.test(port) || numeric < 1 || numeric > 65535) throw new Error('Explicit test port required');
      const { Client } = createRequire(import.meta.url)('pg') as { Client: new (opts: Record<string, unknown>) => PgClient };
      const configuration = { host: '127.0.0.1', port: numeric, user: 'box', database: 'postgres',
        password: 'attachment_test_only', ssl: false, connectionTimeoutMillis: 3000, statement_timeout: 10000,
        application_name: schema };
      const setup = new Client(configuration);
      await setup.connect();
      await setup.query(`CREATE SCHEMA ${schema}; SET search_path TO ${schema}`);
      db = {
        query: async (sql, params) => (await setup.query(sql, params)).rows,
        async transaction(run) {
          const client = new Client(configuration);
          await client.connect();
          try {
            await client.query(`BEGIN; SET LOCAL search_path TO ${schema}`);
            const result = await run(async (sql, params) => (await client.query(sql, params)).rows);
            await client.query('COMMIT');
            return result;
          } catch (error) { await client.query('ROLLBACK'); throw error; }
          finally { await client.end(); }
        },
      };
      exec = sql => setup.query(sql);
      cleanup = async () => { await setup.query(`DROP SCHEMA ${schema} CASCADE`); await setup.end(); };
    } else {
      const { PGlite } = createRequire(import.meta.url)(modulePath!) as { PGlite: new () => Embedded };
      const embedded = new PGlite();
      await embedded.exec(`CREATE SCHEMA ${schema}; SET search_path TO ${schema}`);
      db = { query: async (sql, params) => (await embedded.query(sql, params)).rows,
        transaction: run => embedded.transaction(tx => run(async (sql, params) => (await tx.query(sql, params)).rows)) };
      exec = sql => embedded.exec(sql);
      cleanup = () => embedded.close();
    }
    await exec(`CREATE TABLE platform_accounts(id text PRIMARY KEY,state text NOT NULL);
      CREATE TABLE tenants(id text PRIMARY KEY,state text NOT NULL);
      CREATE TABLE people(tenant_id text,id text,credential_status text,PRIMARY KEY(tenant_id,id));
      CREATE TABLE platform_tenant_personas(platform_account_id text,tenant_id text,person_id text,PRIMARY KEY(platform_account_id,tenant_id));
      CREATE TABLE notifications(tenant_id text,id text,person_id text,title text,body text,level text,topic text,
        action_ref text,template_key text,template_version integer,PRIMARY KEY(tenant_id,id));
      CREATE TABLE class_workspaces(id text PRIMARY KEY,state text NOT NULL);
      CREATE TABLE class_workspace_members(workspace_id text REFERENCES class_workspaces(id),platform_account_id text REFERENCES platform_accounts(id),
        role text,state text,PRIMARY KEY(workspace_id,platform_account_id));
      CREATE TABLE course_access_directory(id text PRIMARY KEY,workspace_id text REFERENCES class_workspaces(id),state text,
        teacher_id text REFERENCES platform_accounts(id),teacher_request_id text,school_id text,academic_year text,semester text,
        metadata jsonb,version integer);
      CREATE TABLE course_access_requests(id text PRIMARY KEY,workspace_id text REFERENCES class_workspaces(id),applicant_id text REFERENCES platform_accounts(id),
        state text,kind text,school_id text,academic_year text,semester text,course_id text,course_version integer);
      CREATE TABLE class_workspace_affiliations(workspace_id text PRIMARY KEY REFERENCES class_workspaces(id),tenant_id text,state text,section_id text);
      CREATE TABLE class_workspace_assignments(id text PRIMARY KEY,workspace_id text REFERENCES class_workspaces(id),title text,state text,due_at timestamptz,created_at timestamptz);
      CREATE TABLE class_workspace_assignment_submissions(assignment_id text REFERENCES class_workspace_assignments(id),platform_account_id text REFERENCES platform_accounts(id),
        submitted_at timestamptz,reviewed_at timestamptz,PRIMARY KEY(assignment_id,platform_account_id));
      CREATE TABLE class_assignment_submission_withdrawals(assignment_id text,platform_account_id text,submitted_at timestamptz);
      CREATE TABLE class_workspace_quizzes(id text PRIMARY KEY,workspace_id text REFERENCES class_workspaces(id),title text,state text,due_at timestamptz,created_at timestamptz);
      CREATE TABLE class_workspace_quiz_responses(quiz_id text REFERENCES class_workspace_quizzes(id),platform_account_id text REFERENCES platform_accounts(id),
        submitted_at timestamptz,reviewed_at timestamptz,PRIMARY KEY(quiz_id,platform_account_id))`);
    const migration = await readFile(path.resolve(process.cwd(), '../../deploy/nuni-api/agent-awareness/285_platform_agent_awareness.sql'), 'utf8');
    await exec(migration);
  }, 30_000);
  beforeEach(async () => {
    now = Date.now();
    prefs = { ...defaultAgentAwarenessPreferences(), enabled: true,
      sources: { coursework: true, calendar: false, announcements: false, tronclass: false },
      quietHours: { enabled: false, start: '22:00', end: '08:00', timeZone: 'Asia/Taipei' } };
    await db.query('TRUNCATE platform_accounts,tenants,people,platform_tenant_personas,notifications,class_workspaces,class_assignment_submission_withdrawals CASCADE');
    await db.query("INSERT INTO platform_accounts VALUES ($1,'active'),($2,'active')", [a, b]);
    await db.query("INSERT INTO tenants VALUES ('pu','open')");
    store = createSqlAgentAwarenessStore(db, { now: () => now });
  });
  afterAll(async () => { if (cleanup) await cleanup(); });

  it('keeps unsaved state paused and persists explicit settings across store instances', async () => {
    expect(await store.read(scope)).toMatchObject({ revision: 0, preferences: { enabled: false }, runtime: { status: 'paused' } });
    expect((await store.updatePreferences(scope, 0, prefs)).revision).toBe(1);
    expect((await createSqlAgentAwarenessStore(db, { now: () => now }).read(scope)).preferences).toEqual(prefs);
    expect((await store.read({ accountId: b, schoolId: 'pu' })).revision).toBe(0);
    expect((await store.read({ accountId: a, schoolId: 'other-school' })).revision).toBe(0);
  });

  it('serializes first saves and rejects stale revisions, including invented nonzero creation', async () => {
    await expect(store.updatePreferences(scope, 9, prefs)).rejects.toMatchObject({ status: 409 });
    const outcomes = await Promise.allSettled([store.updatePreferences(scope, 0, prefs), store.updatePreferences(scope, 0, prefs)]);
    expect(outcomes.filter(row => row.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.filter(row => row.status === 'rejected')).toHaveLength(1);
    await expect(store.updatePreferences(scope, 0, prefs)).rejects.toMatchObject({ code: 'AGENT_AWARENESS_REVISION_CONFLICT' });
  });

  it('supports explicit memory CRUD and clear without stale write resurrection', async () => {
    const memory = { id: `mem_${randomUUID()}`, kind: 'preference' as const, text: '平日晚上安排讀書', expiresAt: null };
    expect((await store.putMemory(scope, 0, memory)).memories).toHaveLength(1);
    expect((await store.putMemory(scope, 1, { ...memory, text: '平日八點後讀書' })).memories[0].text).toBe('平日八點後讀書');
    expect((await store.deleteMemory(scope, 2, memory.id)).memories).toEqual([]);
    await expect(store.putMemory(scope, 2, memory)).rejects.toMatchObject({ status: 409 });
    await store.putMemory(scope, 3, memory);
    expect((await store.clearMemories(scope, 4)).memories).toEqual([]);
    await expect(store.putMemory(scope, 4, memory)).rejects.toMatchObject({ status: 409 });
    expect((await store.read({ accountId: b, schoolId: 'pu' })).memories).toEqual([]);
  });

  it('hides expired memories and refuses past-expiry or invalid commands', async () => {
    const memory = { id: 'mem_expiring', kind: 'note' as const, text: '這週要完成報告', expiresAt: at(60_000) };
    await store.putMemory(scope, 0, memory);
    now += 60_001;
    expect((await store.read(scope)).memories).toEqual([]);
    await expect(store.putMemory(scope, 1, memory)).rejects.toMatchObject({ status: 422 });
    await expect(store.command(scope, 1, { type: 'memory.upsert', memory: { ...memory, text: '\u0000' } })).rejects.toMatchObject({ status: 422 });
  });

  it('claims a sweep once and prevents an expired lease from overwriting its successor', async () => {
    await store.updatePreferences(scope, 0, prefs);
    const claim = (await store.claimSweep(scope, 1000))!;
    expect(await store.claimSweep(scope)).toBeNull();
    now += 1001;
    const successor = (await store.claimSweep(scope))!;
    expect(successor.token).not.toBe(claim.token);
    expect(await sweep(claim)).toBe(false);
    expect(await sweep(successor)).toBe(true);
    expect((await store.read(scope)).revision).toBe(1);
  });

  it('fences an ongoing read on pause and cannot revive it after re-enabling', async () => {
    await store.updatePreferences(scope, 0, prefs);
    const claim = (await store.claimSweep(scope))!;
    await store.updatePreferences(scope, 1, { ...prefs, enabled: false });
    await store.updatePreferences(scope, 2, prefs);
    expect(await sweep(claim)).toBe(false);
    expect((await store.read(scope)).observations).toEqual([]);
    expect(await sweep()).toBe(true);
  });

  it('clears durable state and rejects both a stale lease and a stale memory edit', async () => {
    await store.updatePreferences(scope, 0, prefs);
    const claim = (await store.claimSweep(scope))!;
    expect((await store.clear(scope, 1)).preferences.enabled).toBe(false);
    expect(await sweep(claim)).toBe(false);
    await expect(store.putMemory(scope, 1, { id: 'mem_old', kind: 'note', text: 'old', expiresAt: null })).rejects.toMatchObject({ status: 409 });
    expect(await store.claimSweep(scope)).toBeNull();
  });

  it('persists normalized source truth and deduplicates reminder decisions across worker restarts', async () => {
    await store.updatePreferences(scope, 0, prefs);
    await sweep();
    const before = await store.read(scope);
    expect(before.observations[0].version).toBe('source-v1');
    expect(before.notifications).toHaveLength(1);
    now += 5 * 60_000;
    store = createSqlAgentAwarenessStore(db, { now: () => now });
    await sweep();
    expect((await store.read(scope)).notifications).toHaveLength(1);
    expect((await store.read(scope)).revision).toBe(1);
  });

  it('does not turn failed reads into cached successful observations', async () => {
    await store.updatePreferences(scope, 0, prefs);
    await sweep();
    now += 5 * 60_000;
    const claim = (await store.claimSweep(scope))!;
    expect(await store.failSweep(claim)).toBe(true);
    expect(await store.read(scope)).toMatchObject({ observations: [], runtime: { status: 'unavailable', lastCheckedAt: null } });
  });

  it('keeps a missing persona queued without claiming delivery or creating an identity', async () => {
    await store.updatePreferences(scope, 0, prefs);
    await sweep();
    expect(await store.deliverDue(enqueueSqlAgentAwarenessNotification)).toMatchObject({ linked: 0, failed: 1 });
    expect((await store.read(scope)).notifications[0].state).toBe('queued');
    expect(await db.query('SELECT * FROM people')).toEqual([]);
    expect(await db.query('SELECT * FROM notifications')).toEqual([]);
  });

  async function mappedPersona() {
    await db.query("INSERT INTO people VALUES ('pu','existing-person','active')");
    await db.query("INSERT INTO platform_tenant_personas VALUES ($1,'pu','existing-person')", [a]);
  }

  it('atomically links the existing notification pipeline exactly once and retains generic lock-screen content', async () => {
    await mappedPersona();
    await store.updatePreferences(scope, 0, prefs);
    await sweep();
    const results = await Promise.all([store.deliverDue(enqueueSqlAgentAwarenessNotification), store.deliverDue(enqueueSqlAgentAwarenessNotification)]);
    expect(results.reduce((sum, result) => sum + result.linked, 0)).toBe(1);
    const messages = await db.query('SELECT * FROM notifications');
    expect(messages).toHaveLength(1);
    expect(messages[0].person_id).toBe('existing-person');
    expect(messages[0].body).not.toContain('資料庫');
    expect((await store.read(scope)).notifications[0].state).toBe('delivered');
    expect(await store.guardNotification('pu', String(messages[0].id))).toMatchObject({ action: 'deliver' });
  });

  it('rolls back a notification insert when enqueue fails before link and can retry safely', async () => {
    await mappedPersona();
    await store.updatePreferences(scope, 0, prefs);
    await sweep();
    expect(await store.deliverDue(async (query, input) => {
      await enqueueSqlAgentAwarenessNotification(query, input);
      throw new Error('commit not reached');
    })).toMatchObject({ linked: 0, failed: 1 });
    expect(await db.query('SELECT * FROM notifications')).toEqual([]);
    now += 60_001;
    expect(await store.deliverDue(enqueueSqlAgentAwarenessNotification)).toMatchObject({ linked: 1 });
    expect(await db.query('SELECT * FROM notifications')).toHaveLength(1);
  });

  it('rechecks source changes and user dismissals before delayed external delivery', async () => {
    await mappedPersona();
    await store.updatePreferences(scope, 0, prefs);
    await sweep();
    await store.deliverDue(enqueueSqlAgentAwarenessNotification);
    const message = (await db.query('SELECT * FROM notifications'))[0];
    now += 5 * 60_000;
    await sweep(undefined, 'source-v2', 'completed');
    expect((await store.guardNotification('pu', String(message.id))).action).not.toBe('deliver');
    const notice = (await store.read(scope)).notifications[0];
    await store.command(scope, 1, { type: 'notification.dismiss', id: notice.id });
    expect(await store.guardNotification('pu', String(message.id))).toMatchObject({ action: 'revoke' });
  });

  it('cancels delivery after pause, suspension or account closure and cannot resurrect from an old worker', async () => {
    await mappedPersona();
    await store.updatePreferences(scope, 0, prefs);
    const old = (await store.claimSweep(scope))!;
    await sweep(old);
    await store.deliverDue(enqueueSqlAgentAwarenessNotification);
    const message = (await db.query('SELECT * FROM notifications'))[0];
    await store.updatePreferences(scope, 1, { ...prefs, enabled: false });
    expect(await store.guardNotification('pu', String(message.id))).toMatchObject({ action: 'revoke' });
    await db.query("UPDATE platform_accounts SET state='suspended' WHERE id=$1", [a]);
    await expect(store.read(scope)).rejects.toMatchObject({ status: 401 });
    expect(await sweep(old)).toBe(false);
    await db.query("UPDATE platform_accounts SET state='closed' WHERE id=$1", [a]);
    expect(await db.query('SELECT * FROM platform_agent_awareness_scopes')).toEqual([]);
    expect(await store.guardNotification('pu', String(message.id))).toMatchObject({ action: 'revoke' });
    expect(await sweep(old)).toBe(false);
  });

  it('applies background changes without a browser and shares the same snapshot with another instance', async () => {
    await store.updatePreferences(scope, 0, prefs);
    const service = createAgentAwarenessService({ store, readSources: async () => sourceData(), now: () => now });
    const result = await service.runBatch();
    expect(result).toMatchObject({ claimed: 1, checked: 1, failed: 0, linked: 0 });
    const otherDevice = createSqlAgentAwarenessStore(db, { now: () => now });
    expect((await otherDevice.read(scope)).observations).toHaveLength(1);
    expect((await otherDevice.read(scope)).runtime.lastCheckedAt).toBe(at());
  });

  function message(row: Record<string, unknown>): AwarenessDeliveryMessage {
    return { tenantId: 'pu', notificationId: String(row.id), recipientPersonId: String(row.person_id), channel: 'push',
      title: String(row.title), body: String(row.body), topic: String(row.topic),
      templateKey: String(row.template_key), templateVersion: 1 };
  }

  it('uses the actual host provider wrapper and re-reads completed work immediately before sending', async () => {
    await mappedPersona();
    await store.updatePreferences(scope, 0, prefs);
    await sweep();
    await store.deliverDue(enqueueSqlAgentAwarenessNotification);
    const notice = message((await db.query('SELECT * FROM notifications'))[0]);
    let calls = 0;
    let freshState: SourceObservation['state'] = 'completed';
    const providers = createAgentAwarenessGuardedProviders({ store,
      providers: { push: { async send() { calls++; return { providerReference: 'accepted' }; } } },
      createSourceReader: database => async (_scope, _preferences, signal) => {
        signal.throwIfAborted();
        // This query must be usable on the same guarded transaction connection.
        expect((await database.query('SELECT id FROM platform_accounts WHERE id=$1', [a]))).toHaveLength(1);
        return sourceData('source-v1', freshState);
      },
    });
    await expect(providers.push!.send(notice)).rejects.toBeInstanceOf(AgentAwarenessDeliverySuppressed);
    expect(calls).toBe(0);
    freshState = 'pending';
    expect(await providers.push!.send(notice)).toEqual({ providerReference: 'accepted' });
    expect(calls).toBe(1);
  });

  it('defers a temporary fresh-source failure instead of consuming a provider attempt or sending stale data', async () => {
    await mappedPersona();
    await store.updatePreferences(scope, 0, prefs);
    await sweep();
    await store.deliverDue(enqueueSqlAgentAwarenessNotification);
    const notice = message((await db.query('SELECT * FROM notifications'))[0]);
    let sent = false;
    const providers = createAgentAwarenessGuardedProviders({ store,
      providers: { push: { async send() { sent = true; return { providerReference: 'invalid' }; } } },
      createSourceReader: () => async () => { throw new Error('temporary source outage'); },
    });
    await expect(providers.push!.send(notice)).rejects.toBeInstanceOf(AgentAwarenessDeliveryDeferred);
    expect(sent).toBe(false);
    expect((await store.withNotificationDeliveryGuard('pu', notice.notificationId, async () => 'never')).decision.reason)
      .toBe('SOURCE_RECHECK_REQUIRED');
  });

  it('preserves provider retry/suppression metadata through the guarded transaction', async () => {
    await mappedPersona();
    await store.updatePreferences(scope, 0, prefs);
    await sweep();
    await store.deliverDue(enqueueSqlAgentAwarenessNotification);
    const notice = message((await db.query('SELECT * FROM notifications'))[0]);
    const providerError = Object.assign(new Error('unsubscribed'), { deliverableToRecipient: false, code: 'PUSH_NO_DEVICE' });
    const providers = createAgentAwarenessGuardedProviders({ store,
      providers: { push: { async send() { throw providerError; } } },
      createSourceReader: () => async () => sourceData(),
    });
    await expect(providers.push!.send(notice)).rejects.toBe(providerError);
  });

  it('does not report a stale or wholly unknown snapshot as ready', async () => {
    await store.updatePreferences(scope, 0, prefs);
    expect((await store.read(scope)).runtime.status).toBe('unavailable');
    await sweep();
    expect((await store.read(scope)).runtime.status).toBe('ready');
    now += 15 * 60_000;
    expect((await store.read(scope)).runtime.status).toBe('unavailable');
    await sweep(undefined, 'unverified', 'unknown');
    expect((await store.read(scope)).runtime.status).toBe('unavailable');
  });

  it('honors the actual abort deadline and discards a late collector result', async () => {
    await store.updatePreferences(scope, 0, prefs);
    let signal: AbortSignal | undefined;
    let resolve: (value: ReturnType<typeof sourceData>) => void = () => {};
    const service = createAgentAwarenessService({ store, now: () => now, readTimeoutMs: 15,
      readSources: async (_scope, _preferences, observed) => {
        signal = observed;
        return new Promise(done => { resolve = done; });
      },
    });
    expect(await service.runBatch()).toMatchObject({ checked: 0, failed: 1 });
    expect(signal?.aborted).toBe(true);
    resolve(sourceData());
    await Promise.resolve();
    expect((await store.read(scope)).observations).toEqual([]);
  });

  it.skipIf(!port).each(['pause', 'close'] as const)('serializes %s against an already guarded provider dispatch on separate PostgreSQL connections', async action => {
    await mappedPersona();
    await store.updatePreferences(scope, 0, prefs);
    await sweep();
    await store.deliverDue(enqueueSqlAgentAwarenessNotification);
    const notice = message((await db.query('SELECT * FROM notifications'))[0]);
    let entered: () => void = () => {}, release: () => void = () => {};
    const inside = new Promise<void>(resolve => { entered = resolve; });
    const gate = new Promise<void>(resolve => { release = resolve; });
    const delivery = store.withNotificationDeliveryGuard('pu', notice.notificationId, async () => {
      entered();
      await gate;
      return { providerReference: 'provider-accepted' };
    }, async () => sourceData());
    await inside;
    let changed = false;
    const change = (action === 'pause' ? store.updatePreferences(scope, 1, { ...prefs, enabled: false })
      : db.transaction(query => query("UPDATE platform_accounts SET state='closed' WHERE id=$1", [a])))
      .then(() => { changed = true; });
    try {
      let waiting = false;
      for (let attempt = 0; attempt < 200; attempt++) {
        const rows = await db.query("SELECT 1 FROM pg_stat_activity WHERE application_name=$1 AND wait_event_type='Lock'", [schema]);
        if (rows.length) { waiting = true; break; }
        await new Promise(resolve => setTimeout(resolve, 10));
      }
      expect(waiting).toBe(true);
      expect(changed).toBe(false);
    } finally { release(); await delivery; await change; }
    expect(changed).toBe(true);
    let called = false;
    const next = await store.withNotificationDeliveryGuard('pu', notice.notificationId,
      async () => { called = true; return {}; }, async () => sourceData());
    expect(next.decision.action).toBe('revoke');
    expect(called).toBe(false);
  }, 15_000);

  it('treats a missing schema as unavailable instead of accepting local saves', async () => {
    await db.query('ALTER TABLE platform_agent_awareness_scopes RENAME TO temporarily_missing_scopes');
    try {
      await expect(store.read(scope)).rejects.toMatchObject({ status: 503 });
      await expect(store.updatePreferences(scope, 0, prefs)).rejects.toMatchObject({ status: 503 });
    } finally { await db.query('ALTER TABLE temporarily_missing_scopes RENAME TO platform_agent_awareness_scopes'); }
  });

  async function reviewedCourse() {
    await db.query("INSERT INTO class_workspaces VALUES ('cw_verified','active')");
    await db.query("INSERT INTO class_workspace_members VALUES ('cw_verified',$1,'student','active'),('cw_verified',$2,'owner-teacher','active')", [a, b]);
    await db.query(`INSERT INTO course_access_directory VALUES
      ('ccd_verified','cw_verified','active',$1,'car_teacher','pu','115','1',$2::jsonb,1)`,
    [b, JSON.stringify({ title: '資料庫管理', schoolId: 'pu', academicYear: '115', semester: '1' })]);
    await db.query(`INSERT INTO course_access_requests VALUES
      ('car_teacher','cw_verified',$1,'approved','teacher','pu','115','1',NULL,NULL),
      ('car_student','cw_verified',$2,'approved','student','pu','115','1','ccd_verified',1)`, [b, a]);
    await db.query("INSERT INTO class_workspace_affiliations VALUES ('cw_verified','pu','active','section_verified')");
    await db.query("INSERT INTO class_workspace_assignments VALUES ('assignment_verified','cw_verified','正式作業','open',$1,$2)", [at(60 * 60_000), at(-60_000)]);
    await db.query("INSERT INTO class_workspace_quizzes VALUES ('quiz_verified','cw_verified','正式測驗','open',$1,$2)", [at(2 * 60 * 60_000), at(-60_000)]);
  }
  async function readCourseSql(accountId = a, schoolId = 'pu') {
    const [result] = await db.query(AGENT_REVIEWED_COURSES_SQL, [accountId, schoolId, 251]);
    return result as { workspace_count: number; items: Record<string, unknown>[] };
  }

  it('runs the exact production source SQL for a reviewed member and normalizes actual PostgreSQL timestamps', async () => {
    await reviewedCourse();
    const result = await readCourseSql();
    expect(result.workspace_count).toBe(1);
    expect(result.items.map(row => row.kind)).toEqual(['assignment', 'quiz']);
    expect(result.items.every(row => row.role === 'student' && row.submitted === false)).toBe(true);
    const collector = createAgentAwarenessSourceCollector({ database: db, now: () => now });
    const real = await collector(scope, prefs, new AbortController().signal);
    expect(real.sources.find(source => source.source === 'coursework')).toMatchObject({ status: 'ready', coverage: 'complete', itemCount: 2 });
    expect(real.observations.map(row => row.dueAt)).toEqual([at(60 * 60_000), at(2 * 60 * 60_000)]);
  });

  it.each([
    "UPDATE course_access_requests SET state='pending' WHERE id='car_student'",
    "UPDATE class_workspace_members SET state='removed' WHERE role='student'",
    "UPDATE course_access_requests SET course_version=2 WHERE id='car_student'",
    "UPDATE class_workspace_affiliations SET tenant_id='foreign-school'",
    "UPDATE course_access_directory SET state='revoked'",
    "UPDATE course_access_requests SET state='revoked' WHERE id='car_teacher'",
  ])('does not project an unreviewed, removed, foreign or stale membership: %s', async mutation => {
    await reviewedCourse();
    await db.query(mutation);
    expect(await readCourseSql()).toEqual({ workspace_count: 0, items: [] });
  });

  it('does not let the same verified membership leak across selected schools', async () => {
    await reviewedCourse();
    expect(await readCourseSql(a, 'foreign-school')).toEqual({ workspace_count: 0, items: [] });
    await db.query("UPDATE platform_accounts SET state='suspended' WHERE id=$1", [b]);
    expect(await readCourseSql()).toEqual({ workspace_count: 0, items: [] });
  });

  it('honors exact withdrawn submission versions and keeps teacher review queues within the reviewed workspace', async () => {
    await reviewedCourse();
    const submittedAt = at(-30_000);
    await db.query("INSERT INTO class_workspace_assignment_submissions VALUES ('assignment_verified',$1,$2,NULL)", [a, submittedAt]);
    await db.query("INSERT INTO class_workspace_quiz_responses VALUES ('quiz_verified',$1,$2,NULL)", [a, submittedAt]);
    expect((await readCourseSql()).items.every(row => row.submitted === true)).toBe(true);
    expect((await readCourseSql(b)).items.map(row => row.pending_reviews)).toEqual([1, 1]);
    await db.query("INSERT INTO class_assignment_submission_withdrawals VALUES ('assignment_verified',$1,$2)", [a, submittedAt]);
    const withdrawn = await readCourseSql();
    expect(withdrawn.items.find(row => row.kind === 'assignment')?.submitted).toBe(false);
    expect(withdrawn.items.find(row => row.kind === 'quiz')?.submitted).toBe(true);
    expect((await readCourseSql(b)).items.map(row => row.pending_reviews)).toEqual([0, 1]);
    await db.query("UPDATE class_workspace_assignment_submissions SET submitted_at=$1 WHERE assignment_id='assignment_verified'", [at(-10_000)]);
    expect((await readCourseSql()).items.find(row => row.kind === 'assignment')?.submitted).toBe(true);
    expect((await readCourseSql(b)).items.find(row => row.kind === 'assignment')?.pending_reviews).toBe(1);
    await db.query("UPDATE class_workspace_quiz_responses SET reviewed_at=$1 WHERE quiz_id='quiz_verified'", [at()]);
    expect((await readCourseSql(b)).items.find(row => row.kind === 'quiz')?.pending_reviews).toBe(0);
    const collector = createAgentAwarenessSourceCollector({ database: db, now: () => now });
    const teacher = await collector({ accountId: b, schoolId: 'pu' }, prefs, new AbortController().signal);
    expect(teacher.observations.every(row => row.kind === 'review_queue' && row.roles.join() === 'teacher')).toBe(true);
  });
});
