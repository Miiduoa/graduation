// @vitest-environment node
import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { emptyTronClassAgentPermissions } from '@campus/shared/src/tronClassAgentPermissions';
import { createTronClassBindingService, TRONCLASS_BINDING_TTL_MS, type TronClassBindingStore } from './tronClassBinding';
import { createTronClassAgentGrantService } from './tronClassAgentGrants';
vi.mock('server-only', () => ({}));

vi.mock('./tronClassRetentionScheduler', () => ({ isTronClassRetentionSchedulerReady: () => true, waitForTronClassRetentionFirstSweep: async () => undefined }));
vi.mock('./tronClassPlatformClosureScheduler', () => ({
  isTronClassPlatformClosureSchedulerReady: () => true,
  waitForTronClassPlatformClosureFirstBatch: async () => undefined,
  ensureTronClassPlatformClosureCatchUp: async () => true,
}));

const OWNER = 'platform:pa_grant_fixture';
const NOW = Date.parse('2026-11-13T09:00:00Z');
const ALL = { readCourseData: true, downloadMaterials: true, prepareHomework: true };
const NONE = emptyTronClassAgentPermissions();
function bindingPath(owner = OWNER) { return `_tronClassBindings/${createHash('sha256').update(owner).digest('hex')}`; }

async function setup() {
  const rows = new Map<string, Record<string, unknown>>();
  const clock = { now: NOW };
  let tail: Promise<unknown> = Promise.resolve();
  const hooks = { beforeTransaction: null as (() => void) | null };
  const snapshot = (path: string) => { const row = structuredClone(rows.get(path)); return { exists: !!row, data: () => row }; };
  const db: TronClassBindingStore = {
    doc: (path) => ({ path, get: async () => snapshot(path) }),
    runTransaction: (work) => {
      const operation = tail.then(async () => {
        const hook = hooks.beforeTransaction; hooks.beforeTransaction = null; hook?.();
        const writes = new Map<string, Record<string, unknown>>();
        const value = await work({ get: async (ref) => snapshot(ref.path), set: (ref, row) => writes.set(ref.path, structuredClone(row)) });
        writes.forEach((row, path) => rows.set(path, row));
        return value;
      });
      tail = operation.catch(() => {});
      return operation;
    },
  };
  const bindings = createTronClassBindingService({ db, now: () => clock.now,
    encryptionSecret: 'grant-tests-only-secret-longer-than-thirty-two',
    login: vi.fn(async () => ({ cookies: { session: 'private-school-cookie' }, userId: 42, userName: '測試同學', role: 'student' })),
  });
  const linked = await bindings.connect(OWNER, { schoolId: 'pu', account: '410123456', password: 'private-password', expectedRevision: null });
  const grants = createTronClassAgentGrantService({ db, bindings, now: () => clock.now });
  return { rows, clock, hooks, bindings, grants, db, revision: linked.revision! };
}

beforeEach(() => {
  vi.stubEnv('TRONCLASS_RETENTION_ENABLED', 'true');
  vi.stubEnv('TRONCLASS_PLATFORM_CLOSURE_WORKER_ENABLED', 'true');
  vi.stubEnv('TRONCLASS_PLATFORM_CLOSURE_DATABASE_URL', 'postgresql://synthetic:synthetic@127.0.0.1:5432/synthetic');
});
afterEach(() => vi.unstubAllEnvs());

describe('TronClass Agent grants', () => {
  it('requires separate consent and never returns school credentials or account fields', async () => {
    const { grants, revision } = await setup();
    const result = await grants.get(OWNER);
    expect(result).toEqual({ revision, version: null, permissions: NONE, updatedAt: null });
    for (const scope of ['readCourseData', 'downloadMaterials', 'prepareHomework'] as const) {
      await expect(grants.require(OWNER, scope)).rejects.toMatchObject({ status: 403, code: 'TRONCLASS_AGENT_PERMISSION_REQUIRED' });
    }
    expect(JSON.stringify(result)).not.toMatch(/cookie|410123456|private-password|測試同學/);
  });

  it('rejects stale status, scopes and writes when the replacement has its own active grant', async () => {
    const { grants, bindings, revision } = await setup();
    const replacement = await bindings.connect(OWNER, {
      schoolId: 'pu', account: '410123457', password: 'synthetic-password', expectedRevision: revision,
    });
    const current = await grants.set(OWNER, { revision: replacement.revision!, expectedVersion: null, permissions: ALL });
    for (const read of [
      () => grants.get(OWNER, revision),
      () => grants.require(OWNER, 'readCourseData', revision),
      () => grants.set(OWNER, { revision, expectedVersion: null, permissions: NONE }),
    ]) {
      await expect(read()).rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED' });
    }
    expect(await grants.get(OWNER)).toEqual(current);
  });

  it('preserves encrypted login and expiry while saving exactly the allowed capabilities', async () => {
    const { grants, rows, revision } = await setup();
    const before = structuredClone(rows.get(bindingPath()));
    const result = await grants.set(OWNER, { revision, expectedVersion: null, permissions: ALL });
    expect(result).toMatchObject({ revision, permissions: ALL, updatedAt: new Date(NOW).toISOString() });
    expect(result.version).toMatch(/^[a-f0-9]{32}$/);
    expect(rows.get(bindingPath())).toEqual({ ...before, agentGrant: { version: result.version, permissions: ALL, updatedAt: NOW } });
    expect(await grants.require(OWNER, 'downloadMaterials')).toEqual(result);
    await grants.assertCurrent(OWNER, result, 'prepareHomework');
  });

  it('isolates owners across providers and rejects another account before writing', async () => {
    const { grants, revision, rows } = await setup();
    await grants.set(OWNER, { revision, expectedVersion: null, permissions: ALL });
    const before = JSON.stringify([...rows]);
    await expect(grants.get(OWNER.replace('platform:', 'firebase:'))).rejects.toMatchObject({ status: 401 });
    await expect(grants.set('firebase:another-user', { revision, expectedVersion: null, permissions: ALL })).rejects.toMatchObject({ status: 401 });
    expect(JSON.stringify([...rows])).toBe(before);
  });

  it('lets only one simultaneous consent edit win its expected version', async () => {
    const { grants, revision } = await setup();
    const results = await Promise.allSettled([
      grants.set(OWNER, { revision, expectedVersion: null, permissions: ALL }),
      grants.set(OWNER, { revision, expectedVersion: null, permissions: { ...NONE, readCourseData: true } }),
    ]);
    expect(results.filter((value) => value.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find((value) => value.status === 'rejected') as PromiseRejectedResult;
    expect(rejected.reason).toMatchObject({ status: 409, code: 'TRONCLASS_AGENT_PERMISSION_CHANGED' });
  });

  it('revokes an in-flight grant immediately and treats reapproval as a new version', async () => {
    const { grants, revision } = await setup();
    const first = await grants.set(OWNER, { revision, expectedVersion: null, permissions: ALL });
    const denied = await grants.set(OWNER, { revision, expectedVersion: first.version, permissions: NONE });
    await expect(grants.assertCurrent(OWNER, first, 'readCourseData')).rejects.toMatchObject({ status: 403 });
    const reopened = await grants.set(OWNER, { revision, expectedVersion: denied.version, permissions: ALL });
    expect(reopened.version).not.toBe(first.version);
    await expect(grants.assertCurrent(OWNER, first, 'readCourseData')).rejects.toMatchObject({ status: 409 });
  });

  it('does not allow read-only consent to prepare or download', async () => {
    const { grants, revision } = await setup();
    await grants.set(OWNER, { revision, expectedVersion: null, permissions: { ...NONE, readCourseData: true } });
    await grants.require(OWNER, 'readCourseData');
    await expect(grants.require(OWNER, 'downloadMaterials')).rejects.toMatchObject({ status: 403 });
    await expect(grants.require(OWNER, 'prepareHomework')).rejects.toMatchObject({ status: 403 });
  });

  it('resets consent when the same student reconnects and blocks the old revision', async () => {
    const { grants, bindings, revision } = await setup();
    const previous = await grants.set(OWNER, { revision, expectedVersion: null, permissions: ALL });
    const linked = await bindings.connect(OWNER, { schoolId: 'pu', account: '410123456', password: 'private-password', expectedRevision: revision });
    expect(await grants.get(OWNER)).toEqual({ revision: linked.revision, version: null, permissions: NONE, updatedAt: null });
    await expect(grants.set(OWNER, { revision, expectedVersion: previous.version, permissions: ALL })).rejects.toMatchObject({ status: 409 });
  });

  it('does not resurrect a binding closed after the session check', async () => {
    const { grants, hooks, rows, revision } = await setup();
    const closed = { state: 'closed', ownerHash: createHash('sha256').update(OWNER).digest('hex'), revision: 'b'.repeat(32), updatedAt: NOW };
    hooks.beforeTransaction = () => rows.set(bindingPath(), closed);
    await expect(grants.set(OWNER, { revision, expectedVersion: null, permissions: ALL })).rejects.toMatchObject({ status: 409 });
    expect(rows.get(bindingPath())).toEqual(closed);
  });

  it.each(['disconnect', 'expired replacement', 'active replacement', 'foreign owner'] as const)(
    'rechecks a %s after the initial Agent session check for both reads and writes',
    async (change) => {
      for (const operation of ['get', 'set'] as const) {
        const { grants, bindings, db, rows, clock, revision } = await setup();
        const first = await grants.set(OWNER, { revision, expectedVersion: null, permissions: ALL });
        let afterChange: Record<string, unknown> | undefined;
        const racing = createTronClassAgentGrantService({
          db, now: () => clock.now,
          bindings: { requireBinding: async (...args) => {
            const session = await bindings.requireBinding(...args);
            if (change === 'disconnect') {
              await bindings.disconnect(OWNER, revision);
            } else if (change === 'foreign owner') {
              rows.set(bindingPath(), { ...rows.get(bindingPath())!, ownerKey: 'firebase:foreign-fixture' });
            } else {
              await bindings.connect(OWNER, {
                schoolId: 'pu', account: '410123456', password: 'synthetic-password', expectedRevision: revision,
              });
              if (change === 'expired replacement') clock.now += TRONCLASS_BINDING_TTL_MS;
            }
            afterChange = structuredClone(rows.get(bindingPath()));
            return session;
          } },
        });
        const inactive = change === 'disconnect' || change === 'expired replacement';
        await expect(operation === 'get'
          ? racing.get(OWNER, revision)
          : racing.set(OWNER, { revision, expectedVersion: first.version, permissions: NONE })
        ).rejects.toMatchObject({
          status: inactive ? 401 : 409,
          code: inactive ? 'TRONCLASS_RECONNECT_REQUIRED' : 'TRONCLASS_BINDING_CHANGED',
        });
        expect(afterChange).toBeDefined();
        expect(rows.get(bindingPath())).toEqual(afterChange);
      }
    },
  );

  it.each([
    { account: '410123457' },
    { userId: 43 },
    { expiresAt: NOW + 24 * 3600_000 },
    // Renewal only ever extends a session; a shortened expiry is not one.
    { expiresAt: NOW + 3600_000, renewedAt: NOW },
  ])('rejects a same-revision session mutation after the initial check %#', async (mutation) => {
    for (const operation of ['get', 'set'] as const) {
      const { grants, bindings, db, rows, clock, revision } = await setup();
      const first = await grants.set(OWNER, { revision, expectedVersion: null, permissions: ALL });
      const racing = createTronClassAgentGrantService({
        db, now: () => clock.now,
        bindings: { requireBinding: async (...args) => {
          const session = await bindings.requireBinding(...args);
          rows.set(bindingPath(), { ...rows.get(bindingPath())!, ...mutation });
          return session;
        } },
      });
      const expected = { ...rows.get(bindingPath())!, ...mutation };
      await expect(operation === 'get'
        ? racing.get(OWNER, revision)
        : racing.set(OWNER, { revision, expectedVersion: first.version, permissions: NONE })
      ).rejects.toMatchObject({ status: 409, code: 'TRONCLASS_BINDING_CHANGED' });
      expect(rows.get(bindingPath())).toEqual(expected);
    }
  });

  it('keeps consent across a renewal that lands after the initial session check', async () => {
    for (const operation of ['get', 'set'] as const) {
      const { grants, bindings, db, rows, clock, revision } = await setup();
      const first = await grants.set(OWNER, { revision, expectedVersion: null, permissions: ALL });
      clock.now += TRONCLASS_BINDING_TTL_MS / 2;
      const before = rows.get(bindingPath())!.expiresAt as number;
      const racing = createTronClassAgentGrantService({
        db, now: () => clock.now,
        bindings: { requireBinding: async (...args) => {
          const session = await bindings.requireBinding(...args);
          await bindings.renew(OWNER, revision);
          return session;
        } },
      });
      const result = operation === 'get'
        ? await racing.get(OWNER, revision)
        : await racing.set(OWNER, { revision, expectedVersion: first.version, permissions: NONE });
      expect(rows.get(bindingPath())!.expiresAt as number).toBeGreaterThan(before);
      expect(result.revision).toBe(revision);
      expect(result.permissions).toEqual(operation === 'get' ? ALL : NONE);
    }
  });

  it('rejects expired or disconnected bindings without extending their lifetime', async () => {
    const { grants, bindings, clock, revision } = await setup();
    const first = await grants.set(OWNER, { revision, expectedVersion: null, permissions: ALL });
    clock.now += TRONCLASS_BINDING_TTL_MS;
    await expect(grants.require(OWNER, 'readCourseData')).rejects.toMatchObject({ status: 401 });
    clock.now = NOW;
    await bindings.disconnect(OWNER, revision);
    await expect(grants.assertCurrent(OWNER, first, 'readCourseData')).rejects.toMatchObject({ status: 401 });
  });

  it('rejects stale Agent grants against an expired replacement or disconnected binding without writes', async () => {
    const { grants, bindings, clock, revision, rows } = await setup();
    const first = await grants.set(OWNER, { revision, expectedVersion: null, permissions: ALL });
    const replacement = await bindings.connect(OWNER, {
      schoolId: 'pu', account: '410123456', password: 'synthetic-password', expectedRevision: revision,
    });
    const fresh = await grants.set(OWNER, { revision: replacement.revision!, expectedVersion: null, permissions: ALL });
    // A live replacement is a revision conflict, never implicit consent.
    await expect(grants.assertCurrent(OWNER, first, 'readCourseData')).rejects.toMatchObject({
      status: 409, code: 'TRONCLASS_BINDING_CHANGED',
    });
    const rejectedOperations = async () => {
      const before = structuredClone([...rows]);
      for (const operation of [
        () => grants.get(OWNER, revision),
        () => grants.require(OWNER, 'readCourseData', revision),
        () => grants.set(OWNER, { revision, expectedVersion: first.version, permissions: ALL }),
        () => grants.assertCurrent(OWNER, fresh, 'readCourseData'),
      ]) {
        await expect(operation()).rejects.toMatchObject({ status: 401, code: 'TRONCLASS_RECONNECT_REQUIRED' });
      }
      expect([...rows]).toEqual(before);
    };
    clock.now += TRONCLASS_BINDING_TTL_MS;
    await rejectedOperations();
    clock.now = NOW;
    await bindings.disconnect(OWNER, replacement.revision);
    await rejectedOperations();
  });

  it.each([
    { readCourseData: false, downloadMaterials: true, prepareHomework: false },
    { readCourseData: false, downloadMaterials: false, prepareHomework: true },
    { ...ALL, submitHomework: true },
    { readCourseData: 'true', downloadMaterials: true, prepareHomework: true },
  ])('rejects inconsistent or expanded capability input %#', async (permissions) => {
    const { grants, revision, rows } = await setup();
    const before = JSON.stringify([...rows]);
    await expect(grants.set(OWNER, { revision, expectedVersion: null, permissions: permissions as typeof ALL })).rejects.toMatchObject({ status: 422 });
    expect(JSON.stringify([...rows])).toBe(before);
  });

  it('treats malformed stored consent as no permission', async () => {
    const { grants, rows } = await setup();
    rows.get(bindingPath())!.agentGrant = { version: 'a'.repeat(32), permissions: { ...ALL, submitHomework: true }, updatedAt: NOW };
    expect((await grants.get(OWNER)).permissions).toEqual(NONE);
    await expect(grants.require(OWNER, 'readCourseData')).rejects.toMatchObject({ status: 403 });
  });
});
