// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import {
  createTronClassBindingService,
  readTronClassBindingLifetime,
  TRONCLASS_BINDING_MAX_TTL_MS,
  TRONCLASS_BINDING_RENEW_STEP_MS,
  TRONCLASS_BINDING_TTL_MS,
  TRONCLASS_LOGIN_WINDOW_MS,
  type TronClassBindingStore,
} from './tronClassBinding';
import { PuCampusError, type PuCampusGateway, type TronClassSession } from './puCampusClient';
vi.mock('server-only', () => ({}));

const schedulerReady = vi.hoisted(() => vi.fn(() => true));
const waitForFirstSweep = vi.hoisted(() => vi.fn<() => Promise<void>>());
vi.mock('./tronClassRetentionScheduler', () => ({
  isTronClassRetentionSchedulerReady: schedulerReady,
  waitForTronClassRetentionFirstSweep: waitForFirstSweep,
}));
const closureReady = vi.hoisted(() => vi.fn(() => true));
const waitForFirstClosureBatch = vi.hoisted(() => vi.fn<() => Promise<void>>());
const catchUpClosure = vi.hoisted(() => vi.fn(async () => true));
vi.mock('./tronClassPlatformClosureScheduler', () => ({
  isTronClassPlatformClosureSchedulerReady: closureReady,
  waitForTronClassPlatformClosureFirstBatch: waitForFirstClosureBatch,
  ensureTronClassPlatformClosureCatchUp: catchUpClosure,
}));

const OWNER = 'platform:pa_12345678-1234-1234-1234-123456789abc';
const SECRET = 'binding-tests-only-secret-at-least-thirty-two';
const PASSWORD = 'private-password-not-for-storage';
const SOURCE_COOKIES = { session: 'private-school-cookie', route: 'fixture-route' };
const NOW = Date.parse('2026-11-13T08:00:00Z');
const loginResult = (): TronClassSession => ({ cookies: { ...SOURCE_COOKIES }, userId: 123,
  userName: '學生甲', role: 'teacher' });

function store() {
  const docs = new Map<string, Record<string, unknown>>();
  let tail: Promise<unknown> = Promise.resolve();
  const snapshot = (path: string) => {
    const value = structuredClone(docs.get(path));
    return { exists: value !== undefined, data: () => value };
  };
  const db: TronClassBindingStore = {
    doc: (path) => ({ path, get: async () => snapshot(path) }),
    runTransaction: (work) => {
      const operation = tail.then(async () => {
        const writes = new Map<string, Record<string, unknown>>();
        const value = await work({ get: async (ref) => {
          if (writes.size) throw new Error('Firestore reads must precede writes');
          return snapshot(ref.path);
        },
          set: (ref, data) => { writes.set(ref.path, structuredClone(data)); } });
        writes.forEach((data, path) => docs.set(path, data));
        return value;
      });
      tail = operation.catch(() => {});
      return operation;
    },
  };
  return { db, docs };
}

function input(expectedRevision: string | null = null, account = '410123456') {
  return { schoolId: 'pu' as const, account, password: PASSWORD, expectedRevision };
}

function setup() {
  const data = store();
  const clock = { value: NOW };
  const login = vi.fn<PuCampusGateway['loginTronClass']>(async () => loginResult());
  const service = createTronClassBindingService({ db: data.db, login, now: () => clock.value, encryptionSecret: SECRET });
  return { ...data, service, login, clock };
}

function bindingPath(owner = OWNER) { return `_tronClassBindings/${createHash('sha256').update(owner).digest('hex')}`; }

function seedSchoolGrant(docs: Map<string, Record<string, unknown>>, revision: string) {
  const id = createHash('sha256').update(OWNER).digest('hex');
  const uid = 'pu-410123456';
  const path = `_tronClassSchoolGrants/${id}`;
  const userPath = `users/${uid}`, memberPath = `schools/pu/members/${uid}`;
  const expiresAt = new Date(NOW + 86_400_000);
  const entry = { ownerKey: OWNER, bindingRevision: revision, expiresAt, role: 'student', studentId: '410123456' };
  const otherId = 'b'.repeat(64);
  const other = { ...entry, ownerKey: 'firebase:another-owner', bindingRevision: 'b'.repeat(32) };
  docs.set(path, { uid, ...entry, schoolId: 'pu', sourceUserId: 123, state: 'active', verifiedAt: new Date(NOW) });
  docs.set(userPath, { role: 'student', schoolId: 'pu', primarySchoolId: 'pu', status: 'active', displayName: '學校使用者',
    tronClassSchoolGrants: { [id]: entry, [otherId]: other } });
  docs.set(memberPath, { role: 'member', status: 'active', profileBoundGeneration: 'independent-school-login',
    tronClassSchoolGrants: { [id]: entry, [otherId]: other } });
  return { id, path, userPath, memberPath, entry, otherId, other };
}

beforeEach(() => {
  waitForFirstSweep.mockReset().mockResolvedValue(undefined);
  schedulerReady.mockReset();
  schedulerReady.mockReturnValue(true);
  closureReady.mockReset().mockReturnValue(true);
  waitForFirstClosureBatch.mockReset().mockResolvedValue(undefined);
  catchUpClosure.mockReset().mockResolvedValue(true);
  vi.stubEnv('TRONCLASS_RETENTION_ENABLED', 'true');
  vi.stubEnv('TRONCLASS_PLATFORM_CLOSURE_WORKER_ENABLED', 'true');
  vi.stubEnv('TRONCLASS_PLATFORM_CLOSURE_DATABASE_URL', 'postgresql://synthetic:synthetic@127.0.0.1:5432/synthetic');
});
afterEach(() => vi.unstubAllEnvs());

describe('independent TronClass binding', () => {
  it.each(['reconnect', 'disconnect'] as const)('%s revokes the replaced revision and both mirrors without changing school authority', async action => {
    const f = setup();
    const first = await f.service.connect(OWNER, input());
    const grant = seedSchoolGrant(f.docs, first.revision!);
    const user = f.docs.get(grant.userPath)!, member = f.docs.get(grant.memberPath)!;
    f.clock.value += 1000;
    if (action === 'reconnect') await f.service.connect(OWNER, input(first.revision));
    else await f.service.disconnect(OWNER, first.revision);
    expect(f.docs.get(grant.path)).toMatchObject({ state: 'revoked', bindingRevision: first.revision,
      expiresAt: new Date(f.clock.value), revokedAt: new Date(f.clock.value) });
    expect(f.docs.get(grant.userPath)).toEqual({ ...user, tronClassSchoolGrants: { [grant.otherId]: grant.other } });
    expect(f.docs.get(grant.memberPath)).toEqual({ ...member, tronClassSchoolGrants: { [grant.otherId]: grant.other } });
    expect(f.docs.get(bindingPath())?.revision).not.toBe(first.revision);
  });

  it('does not revoke the school identity when only the LMS session expires', async () => {
    const f = setup();
    const first = await f.service.connect(OWNER, input());
    const grant = seedSchoolGrant(f.docs, first.revision!);
    const before = [grant.path, grant.userPath, grant.memberPath].map(path => structuredClone(f.docs.get(path)));
    f.clock.value += 1000;
    await f.service.expire(OWNER, first.revision!);
    expect([grant.path, grant.userPath, grant.memberPath].map(path => f.docs.get(path))).toEqual(before);
    expect(await f.service.getStatus(OWNER)).toMatchObject({ connected: false });
  });

  it('keeps newer or different-owner mirror entries when retiring a grant', async () => {
    const f = setup();
    const first = await f.service.connect(OWNER, input());
    const grant = seedSchoolGrant(f.docs, first.revision!);
    const user = f.docs.get(grant.userPath)!, member = f.docs.get(grant.memberPath)!;
    f.docs.set(grant.userPath, { ...user, tronClassSchoolGrants: { [grant.id]: { ...grant.entry, bindingRevision: 'c'.repeat(32) } } });
    f.docs.set(grant.memberPath, { ...member, tronClassSchoolGrants: { [grant.id]: { ...grant.entry, ownerKey: 'firebase:other' } } });
    const before = [f.docs.get(grant.userPath), f.docs.get(grant.memberPath)];
    await f.service.disconnect(OWNER, first.revision);
    expect(f.docs.get(grant.path)?.state).toBe('revoked');
    expect([f.docs.get(grant.userPath), f.docs.get(grant.memberPath)]).toEqual(before);
  });

  it.each(['different-revision', 'different-owner'] as const)('does not retire an unrelated %s grant', async reason => {
    const f = setup();
    const first = await f.service.connect(OWNER, input());
    const grant = seedSchoolGrant(f.docs, first.revision!);
    f.docs.set(grant.path, { ...f.docs.get(grant.path), ...(reason === 'different-revision'
      ? { bindingRevision: 'd'.repeat(32) } : { ownerKey: 'firebase:other' }) });
    const before = [grant.path, grant.userPath, grant.memberPath].map(path => structuredClone(f.docs.get(path)));
    await f.service.disconnect(OWNER, first.revision);
    expect([grant.path, grant.userPath, grant.memberPath].map(path => f.docs.get(path))).toEqual(before);
  });

  it('does not extend an already expired grant while revoking it', async () => {
    const f = setup();
    const first = await f.service.connect(OWNER, input());
    const grant = seedSchoolGrant(f.docs, first.revision!);
    const ended = new Date(NOW - 1000);
    f.docs.set(grant.path, { ...f.docs.get(grant.path), expiresAt: ended });
    await f.service.disconnect(OWNER, first.revision);
    expect(f.docs.get(grant.path)).toMatchObject({ state: 'revoked', expiresAt: ended });
  });

  it('rejects a late unlink without touching the newly established school grant', async () => {
    const f = setup();
    const first = await f.service.connect(OWNER, input());
    const next = await f.service.connect(OWNER, input(first.revision));
    const grant = seedSchoolGrant(f.docs, next.revision!);
    const before = [grant.path, grant.userPath, grant.memberPath, bindingPath()].map(path => structuredClone(f.docs.get(path)));
    await expect(f.service.disconnect(OWNER, first.revision)).rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED' });
    expect([grant.path, grant.userPath, grant.memberPath, bindingPath()].map(path => f.docs.get(path))).toEqual(before);
  });

  it('does not recreate missing profile or membership records while retiring a grant', async () => {
    const f = setup();
    const first = await f.service.connect(OWNER, input());
    const grant = seedSchoolGrant(f.docs, first.revision!);
    f.docs.delete(grant.userPath);
    f.docs.delete(grant.memberPath);
    await f.service.disconnect(OWNER, first.revision);
    expect(f.docs.get(grant.path)?.state).toBe('revoked');
    expect(f.docs.has(grant.userPath)).toBe(false);
    expect(f.docs.has(grant.memberPath)).toBe(false);
  });

  it.each(['disconnect', 'reconnect'] as const)('%s after retention removed the binding still retires its school grant and mirrors', async action => {
    const f = setup();
    const first = await f.service.connect(OWNER, input());
    const grant = seedSchoolGrant(f.docs, first.revision!);
    // Retention may erase expired LMS cookies while the school grant is still
    // valid. The transaction now sees a missing binding, so the CAS token is null.
    f.docs.delete(bindingPath());
    if (action === 'disconnect') await f.service.disconnect(OWNER, null);
    else await f.service.connect(OWNER, input(null));
    expect(f.docs.get(grant.path)).toMatchObject({ state: 'revoked', bindingRevision: first.revision });
    for (const path of [grant.userPath, grant.memberPath]) {
      expect(f.docs.get(path)?.tronClassSchoolGrants).toEqual({ [grant.otherId]: grant.other });
    }
    expect(f.docs.get(bindingPath())?.revision).not.toBe(first.revision);
  });

  it('connects a platform account without a portal or membership, stores only encrypted cookies, and grants no role', async () => {
    const { service, docs, login } = setup();
    expect(await service.getStatus(OWNER)).toEqual({ schoolId: 'pu', connected: false, revision: null, account: null, userName: null, expiresAt: null, studentKey: null });
    const status = await service.connect(OWNER, input());
    expect(status).toMatchObject({ connected: true, account: '410123456', userName: '學生甲' });
    expect(status.revision).toMatch(/^[a-f0-9]{32}$/);
    expect(status.studentKey).toMatch(/^[a-f0-9]{64}$/);
    // 不從輸入的帳號猜學生或老師，帳號原樣交給 TronClass。
    expect(login).toHaveBeenCalledWith('410123456', PASSWORD, expect.objectContaining({ timeoutMs: 25_000 }));
    expect(login.mock.calls[0]?.[2]).not.toHaveProperty('route');
    expect(await service.requireBinding(OWNER)).toMatchObject({ revision: status.revision, userId: 123, cookies: SOURCE_COOKIES });
    const persisted = JSON.stringify([...docs]);
    for (const value of [PASSWORD, SOURCE_COOKIES.session, SOURCE_COOKIES.route, '_puSessions', 'schools/', 'users/']) expect(persisted).not.toContain(value);
    expect(JSON.stringify(status)).not.toContain('cookies');
    expect(JSON.stringify(status)).not.toContain('teacher');
    expect(await service.getStatus(OWNER)).toEqual(status);
    expect(docs.get(bindingPath())?.purgeAt).toEqual(new Date(NOW + TRONCLASS_BINDING_TTL_MS));
    const budget = {
      timestamps: [expect.objectContaining({ timestamp: NOW, id: expect.any(String) })],
      purgeAt: new Date(NOW + TRONCLASS_LOGIN_WINDOW_MS),
    };
    const rows = [...docs.values()];
    expect(rows.find((row) => row.scope === 'owner')).toMatchObject({ ...budget, ownerKey: OWNER });
    expect(rows.find((row) => row.scope === 'owner-account')).toMatchObject({ ...budget, ownerKey: OWNER });
    const target = rows.find((row) => row.scope === 'target-account');
    expect(target).toMatchObject(budget);
    expect(target).not.toHaveProperty('ownerKey');
    expect(rows.some((row) => row.scope === 'account')).toBe(false);
  });

  it('lets read-only work use another listed school while keeping PU-only writes', async () => {
    vi.stubEnv('TRONCLASS_LOGIN_SCHOOLS', 'thu');
    const { service, docs } = setup();
    const status = await service.connect(OWNER, input());
    docs.set(bindingPath(), { ...docs.get(bindingPath())!, schoolId: 'thu' });
    expect(await service.requireReadBinding(OWNER, status.revision!)).toMatchObject({
      schoolId: 'thu', revision: status.revision, userId: 123, cookies: SOURCE_COOKIES });
    await expect(service.requireBinding(OWNER, status.revision!)).rejects.toMatchObject({ code: 'TRONCLASS_SCHOOL_NOT_SUPPORTED' });
    docs.set(bindingPath(), { ...docs.get(bindingPath())!, schoolId: 'example' });
    await expect(service.requireReadBinding(OWNER)).rejects.toMatchObject({ status: expect.any(Number) });
    await expect(service.requireBinding(OWNER)).rejects.toMatchObject({ status: expect.any(Number) });
  });

  it('denies read-only work when the bound school is listed but not enabled for TronClass login', async () => {
    const { service, docs } = setup();
    const status = await service.connect(OWNER, input());
    docs.set(bindingPath(), { ...docs.get(bindingPath())!, schoolId: 'thu' });
    await expect(service.requireReadBinding(OWNER, status.revision!)).rejects.toMatchObject({
      code: 'TRONCLASS_SCHOOL_NOT_SUPPORTED',
    });
    await expect(service.requireBinding(OWNER, status.revision!)).rejects.toMatchObject({
      code: 'TRONCLASS_SCHOOL_NOT_SUPPORTED',
    });
  });

  it('includes the remaining login window on TRONCLASS_LOGIN_RATE_LIMITED', async () => {
    const f = setup();
    let revision: string | null = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const status = await f.service.connect(OWNER, input(revision));
      revision = status.revision;
      if (attempt < 4) f.clock.value += 1_000;
    }
    await expect(f.service.connect(OWNER, input(revision))).rejects.toMatchObject({
      status: 429,
      code: 'TRONCLASS_LOGIN_RATE_LIMITED',
      retryAfterMs: TRONCLASS_LOGIN_WINDOW_MS - 4_000,
    });
  });

  it('keeps provider owners isolated even when their account id text is the same', async () => {
    const { service } = setup();
    const linked = await service.connect(OWNER, input());
    const firebaseOwner = OWNER.replace('platform:', 'firebase:');
    expect(await service.getStatus(firebaseOwner)).toMatchObject({ connected: false, revision: null });
    await expect(service.requireBinding(firebaseOwner)).rejects.toMatchObject({ status: 401 });
    await service.assertCurrent(OWNER, linked.revision!);
  });

  it('rejects a mismatched bound student identity and ignores that session', async () => {
    const { service, docs } = setup();
    const linked = await service.connect(OWNER, input());
    const before = structuredClone(docs.get(bindingPath()));
    await expect(service.assertCurrent(OWNER, linked.revision!, 999))
      .rejects.toMatchObject({ status: 409, code: 'TRONCLASS_BINDING_CHANGED' });
    expect(docs.get(bindingPath())).toEqual(before);
    await service.assertCurrent(OWNER, linked.revision!, 123);
  });

  it('treats a legacy assertCurrent without boundUserId as still connected', async () => {
    const { service } = setup();
    const linked = await service.connect(OWNER, input());
    await expect(service.assertCurrent(OWNER, linked.revision!)).resolves.toBeUndefined();
    await expect(service.requireBinding(OWNER, linked.revision!))
      .resolves.toMatchObject({ userId: 123, revision: linked.revision });
  });

  it('keeps the draft identity stable across a new revision and account spelling only for the same verified student', async () => {
    const { service, login } = setup();
    const first = await service.connect(OWNER, input());
    const sameStudent = await service.connect(OWNER, input(first.revision, 's410123456@pu.edu.tw'));
    expect(sameStudent.revision).not.toBe(first.revision);
    expect(sameStudent.studentKey).toBe(first.studentKey);
    login.mockResolvedValueOnce({ ...loginResult(), userId: 999 });
    const otherStudent = await service.connect(OWNER, input(sameStudent.revision, 's410123456@pu.edu.tw'));
    expect(otherStudent.studentKey).not.toBe(first.studentKey);
    expect(JSON.stringify(otherStudent)).not.toContain('userId');
  });

  it('scopes the opaque draft identity to its nuni owner and secret', async () => {
    const { service, db, login, clock } = setup();
    const first = await service.connect(OWNER, input());
    const otherOwner = await service.connect('firebase:other-owner', input());
    expect(otherOwner.studentKey).not.toBe(first.studentKey);
    const rotated = createTronClassBindingService({ db, login, now: () => clock.value,
      encryptionSecret: `${SECRET}-rotated` });
    expect(await rotated.getStatus(OWNER)).toMatchObject({ connected: false, studentKey: null });
    const afterRotation = await rotated.connect(OWNER, input(first.revision));
    expect(afterRotation.studentKey).not.toBe(first.studentKey);
  });

  it('rejects a ciphertext transplanted to a different owner', async () => {
    const { service, docs } = setup();
    await service.connect(OWNER, input());
    const otherOwner = 'firebase:other-account';
    const row = docs.get(bindingPath())!;
    docs.set(bindingPath(otherOwner), { ...row, ownerKey: otherOwner });
    await expect(service.requireBinding(otherOwner)).rejects.toMatchObject({ status: 401, code: 'TRONCLASS_RECONNECT_REQUIRED' });
    expect(await service.getStatus(otherOwner)).toMatchObject({ connected: false, studentKey: null });
  });

  it('rejects a ciphertext transplanted across revisions for the same owner', async () => {
    const { service, docs } = setup();
    await service.connect(OWNER, input());
    const row = docs.get(bindingPath())!;
    docs.set(bindingPath(), { ...row, revision: 'f'.repeat(32) });
    await expect(service.requireBinding(OWNER)).rejects.toMatchObject({ code: 'TRONCLASS_RECONNECT_REQUIRED' });
  });

  it('rejects publication when the current revision no longer has usable encrypted credentials', async () => {
    const { service, docs, db, login, clock } = setup();
    const linked = await service.connect(OWNER, input());
    const session = await service.requireBinding(OWNER, linked.revision!);
    const row = docs.get(bindingPath())!;
    const rotated = createTronClassBindingService({ db, login, now: () => clock.value,
      encryptionSecret: `${SECRET}-rotated` });
    await expect(rotated.assertCurrent(OWNER, session.revision, session.userId))
      .rejects.toMatchObject({ status: 401, code: 'TRONCLASS_RECONNECT_REQUIRED' });
    const corrupt = { ...row, sealedCookies: 'v2.invalid.invalid.invalid' };
    docs.set(bindingPath(), corrupt);
    await expect(service.assertCurrent(OWNER, session.revision, session.userId))
      .rejects.toMatchObject({ status: 401, code: 'TRONCLASS_RECONNECT_REQUIRED' });
    expect(docs.get(bindingPath())).toEqual(corrupt);
    expect(await service.getStatus(OWNER)).toMatchObject({ connected: false, revision: linked.revision });
  });

  it.each([
    ['account', { account: '410987654' }],
    ['display name', { userName: '學生乙' }],
    ['expiry', { expiresAt: NOW + TRONCLASS_BINDING_TTL_MS + 1000 }],
    ['update time', { updatedAt: NOW + 1000 }],
  ] as const)('does not publish stale connection metadata when %s changes under the same revision', async (_label, mutation) => {
    const { db, docs, login, clock } = setup();
    let changedRow: Record<string, unknown> | undefined;
    const racingDb: TronClassBindingStore = {
      ...db,
      doc: (path) => {
        const ref = db.doc(path);
        return { ...ref, get: async () => {
          if (path === bindingPath()) {
            const row = docs.get(path);
            if (row?.state === 'connected') {
              changedRow = { ...row, ...mutation };
              docs.set(path, changedRow);
            }
          }
          return ref.get();
        } };
      },
    };
    const service = createTronClassBindingService({ db: racingDb, login, now: () => clock.value,
      encryptionSecret: SECRET });
    await expect(service.connect(OWNER, input()))
      .rejects.toMatchObject({ status: 409, code: 'TRONCLASS_BINDING_CHANGED' });
    expect(login).toHaveBeenCalledTimes(1);
    expect(changedRow).toBeDefined();
    expect(docs.get(bindingPath())).toEqual(changedRow);
  });

  it('does not return a successful connection if the verified user changes before the final read', async () => {
    const { db, docs, login, clock } = setup();
    const racingDb: TronClassBindingStore = {
      ...db,
      doc: (path) => {
        const ref = db.doc(path);
        return { ...ref, get: async () => {
          if (path === bindingPath()) {
            const row = docs.get(path);
            if (row?.state === 'connected') docs.set(path, { ...row, userId: 999 });
          }
          return ref.get();
        } };
      },
    };
    const service = createTronClassBindingService({ db: racingDb, login, now: () => clock.value,
      encryptionSecret: SECRET });
    await expect(service.connect(OWNER, input()))
      .rejects.toMatchObject({ status: 409, code: 'TRONCLASS_BINDING_CHANGED' });
    expect(login).toHaveBeenCalledTimes(1);
    expect(docs.get(bindingPath())).toMatchObject({ userId: 999 });
  });

  it('replaces the cookie payload with a tombstone when disconnected', async () => {
    const { service, docs } = setup();
    const status = await service.connect(OWNER, input());
    const unlinked = await service.disconnect(OWNER, status.revision);
    expect(unlinked).toMatchObject({ connected: false, account: null, userName: null, expiresAt: null, studentKey: null });
    expect(unlinked.revision).not.toBe(status.revision);
    expect(docs.get(bindingPath())).not.toHaveProperty('sealedCookies');
    await expect(service.requireBinding(OWNER)).rejects.toMatchObject({ status: 401 });
    await expect(service.assertCurrent(OWNER, status.revision!)).rejects.toMatchObject({ status: 409 });
    await expect(service.disconnect(OWNER, status.revision)).rejects.toMatchObject({ status: 409 });
    expect((await service.connect(OWNER, input(unlinked.revision))).connected).toBe(true);
  });

  it('does not publish an obsolete disconnect after another device reconnects', async () => {
    const { service: otherDevice, db, docs, login, clock } = setup();
    const linked = await otherDevice.connect(OWNER, input());
    let replacement: Awaited<ReturnType<typeof otherDevice.connect>> | undefined;
    const racingDb: TronClassBindingStore = {
      ...db,
      doc: (path) => {
        const ref = db.doc(path);
        return { ...ref, get: async () => {
          const row = docs.get(path);
          if (path === bindingPath() && row?.state === 'disconnected' && !replacement) {
            clock.value += 1;
            replacement = await otherDevice.connect(OWNER, input(row.revision as string));
          }
          return ref.get();
        } };
      },
    };
    const service = createTronClassBindingService({ db: racingDb, login, now: () => clock.value,
      encryptionSecret: SECRET });
    await expect(service.disconnect(OWNER, linked.revision))
      .rejects.toMatchObject({ status: 409, code: 'TRONCLASS_BINDING_CHANGED' });
    expect(replacement).toBeDefined();
    expect(await otherDevice.getStatus(OWNER)).toEqual(replacement);
    expect(await otherDevice.requireBinding(OWNER, replacement!.revision!))
      .toMatchObject({ userId: 123, cookies: SOURCE_COOKIES });
    expect(docs.get(bindingPath())).toMatchObject({ state: 'connected', revision: replacement!.revision });
    expect(login).toHaveBeenCalledTimes(2);
  });

  it('admits one concurrent disconnect and rejects another owner using the same revision', async () => {
    const { service, docs } = setup();
    const otherOwner = 'firebase:other-student';
    const linked = await service.connect(OWNER, input());
    const before = structuredClone(docs.get(bindingPath()));
    await expect(service.disconnect(otherOwner, linked.revision)).rejects.toMatchObject({
      status: 409, code: 'TRONCLASS_BINDING_CHANGED',
    });
    expect(docs.get(bindingPath())).toEqual(before);
    expect(docs.has(bindingPath(otherOwner))).toBe(false);

    const outcomes = await Promise.allSettled([
      service.disconnect(OWNER, linked.revision),
      service.disconnect(OWNER, linked.revision),
    ]);
    const winners = outcomes.filter(result => result.status === 'fulfilled');
    const losers = outcomes.filter(result => result.status === 'rejected');
    expect(winners).toHaveLength(1);
    expect(losers).toHaveLength(1);
    expect(losers[0].reason).toMatchObject({ status: 409, code: 'TRONCLASS_BINDING_CHANGED' });
    const winner = winners[0].value;
    expect(winner.revision).not.toBe(linked.revision);
    expect(await service.getStatus(OWNER)).toEqual(winner);
    expect(docs.get(bindingPath())).toMatchObject({ state: 'disconnected', revision: winner.revision });
    expect(docs.get(bindingPath())).not.toHaveProperty('sealedCookies');
    expect(docs.has(bindingPath(otherOwner))).toBe(false);
  });

  it('does not return a locally expired session or assert it as current', async () => {
    const { service, clock } = setup();
    const status = await service.connect(OWNER, input());
    clock.value += TRONCLASS_BINDING_TTL_MS;
    expect(await service.getStatus(OWNER)).toMatchObject({ connected: false, account: '410123456', revision: status.revision, studentKey: null });
    await expect(service.requireBinding(OWNER)).rejects.toMatchObject({ status: 401 });
    await expect(service.assertCurrent(OWNER, status.revision!)).rejects.toMatchObject({ status: 401 });
  });

  it('keeps an actively used connection alive without a new password login or revision', async () => {
    const { service, docs, login, clock } = setup();
    const status = await service.connect(OWNER, input());
    const sealed = docs.get(bindingPath())!.sealedCookies;
    // Grants and other fields on the same revision survive a renewal.
    docs.set(bindingPath(), { ...docs.get(bindingPath())!, agentGrant: { version: 'v', permissions: {}, updatedAt: NOW } });
    clock.value += TRONCLASS_BINDING_TTL_MS - 60_000;
    const renewed = await service.renew(OWNER, status.revision!);
    expect(renewed).toBe(new Date(clock.value + TRONCLASS_BINDING_TTL_MS).toISOString());
    const row = docs.get(bindingPath())!;
    expect(row).toMatchObject({ revision: status.revision, updatedAt: NOW, connectedAt: NOW, renewedAt: clock.value,
      expiresAt: clock.value + TRONCLASS_BINDING_TTL_MS, sealedCookies: sealed, agentGrant: { version: 'v' } });
    expect(row.purgeAt).toEqual(new Date(clock.value + TRONCLASS_BINDING_TTL_MS));
    clock.value += 120_000;
    await expect(service.getStatus(OWNER)).resolves.toMatchObject({ connected: true, revision: status.revision,
      studentKey: status.studentKey });
    await expect(service.requireBinding(OWNER, status.revision!)).resolves.toMatchObject({ cookies: SOURCE_COOKIES });
    expect(login).toHaveBeenCalledTimes(1);
  });

  it('persists a profile cookie rotation with the same owner/revision/expiry and preserves school grants', async () => {
    const { service, docs, clock, login } = setup();
    const status = await service.connect(OWNER, input());
    const bound = await service.requireBinding(OWNER, status.revision!);
    const grant = seedSchoolGrant(docs, status.revision!);
    const grantBefore = [grant.path, grant.userPath, grant.memberPath].map(path => structuredClone(docs.get(path)));
    const before = structuredClone(docs.get(bindingPath()))!;
    const updated = { ...bound.cookies, session: 'rotated-cookie', 'XSRF-TOKEN': 'rotated-xsrf' };
    clock.value += 1000;
    await service.refreshCookies(OWNER, bound, updated);
    const after = docs.get(bindingPath())!;
    expect(after).toEqual({ ...before, sealedCookies: after.sealedCookies });
    expect(after.sealedCookies).not.toBe(before.sealedCookies);
    expect(JSON.stringify(after)).not.toContain('rotated-cookie');
    expect(JSON.stringify(after)).not.toContain('rotated-xsrf');
    expect(await service.requireBinding(OWNER, status.revision!)).toMatchObject({ cookies: updated, expiresAt: bound.expiresAt });
    expect([grant.path, grant.userPath, grant.memberPath].map(path => docs.get(path))).toEqual(grantBefore);
    expect(login).toHaveBeenCalledTimes(1);
  });

  it('does not reseal unchanged cookies', async () => {
    const { service, docs } = setup();
    const status = await service.connect(OWNER, input());
    const bound = await service.requireBinding(OWNER, status.revision!);
    const before = structuredClone(docs.get(bindingPath()));
    await service.refreshCookies(OWNER, bound, { route: bound.cookies.route, session: bound.cookies.session });
    expect(docs.get(bindingPath())).toEqual(before);
  });

  it('rejects an older same-revision rotation without revoking the successful newer school session', async () => {
    const { service, docs } = setup();
    const status = await service.connect(OWNER, input());
    const bound = await service.requireBinding(OWNER, status.revision!);
    const grant = seedSchoolGrant(docs, status.revision!);
    await service.refreshCookies(OWNER, bound, { ...bound.cookies, session: 'newer-cookie' });
    const before = structuredClone(docs.get(bindingPath()));
    const grantBefore = [grant.path, grant.userPath, grant.memberPath].map(path => structuredClone(docs.get(path)));
    await expect(service.refreshCookies(OWNER, bound, { ...bound.cookies, session: 'late-older-cookie' }))
      .rejects.toMatchObject({ status: 409, code: 'TRONCLASS_COOKIE_REFRESH_CONFLICT' });
    expect(docs.get(bindingPath())).toEqual(before);
    expect([grant.path, grant.userPath, grant.memberPath].map(path => docs.get(path))).toEqual(grantBefore);
  });

  it.each(['disconnect', 'reconnect', 'closed', 'expired', 'retained-out', 'subject'])
    ('does not restore cookies after its original binding changed: %s', async reason => {
      const { service, docs, clock } = setup();
      const status = await service.connect(OWNER, input());
      const bound = await service.requireBinding(OWNER, status.revision!);
      if (reason === 'disconnect') await service.disconnect(OWNER, status.revision!);
      if (reason === 'reconnect') await service.connect(OWNER, input(status.revision!));
      if (reason === 'closed') docs.set(bindingPath(), {
        schoolId: 'pu', state: 'closed', ownerHash: createHash('sha256').update(OWNER).digest('hex'),
      });
      if (reason === 'expired') clock.value += TRONCLASS_BINDING_TTL_MS;
      if (reason === 'retained-out') docs.delete(bindingPath());
      if (reason === 'subject') docs.get(bindingPath())!.userId = 999;
      const before = structuredClone(docs.get(bindingPath()));
      await expect(service.refreshCookies(OWNER, bound, { ...bound.cookies, session: 'late-cookie' }))
        .rejects.toMatchObject({ code: reason === 'closed' ? 'SIGN_IN_REQUIRED'
          : reason === 'expired' ? 'TRONCLASS_RECONNECT_REQUIRED' : 'TRONCLASS_BINDING_CHANGED' });
      expect(docs.get(bindingPath())).toEqual(before);
    });

  it.each([{}, { Session: 'wrong-case' }, { session: 's', SESSION: 'duplicate' }, { session: 'bad\r\nvalue' },
    { session: 'unsafe space' }] as Record<string, string>[])
    ('rejects unsafe refresh jars before changing storage (%j)', async updated => {
      const { service, docs } = setup();
      const status = await service.connect(OWNER, input());
      const bound = await service.requireBinding(OWNER, status.revision!);
      const before = structuredClone(docs.get(bindingPath()));
      await expect(service.refreshCookies(OWNER, bound, updated))
        .rejects.toMatchObject({ code: 'TRONCLASS_IDENTITY_UNVERIFIED' });
      expect(docs.get(bindingPath())).toEqual(before);
    });

  it('renews at most once per step and never beyond the absolute limit', async () => {
    const { service, docs, clock } = setup();
    const status = await service.connect(OWNER, input());
    clock.value += TRONCLASS_BINDING_RENEW_STEP_MS - 1;
    await expect(service.renew(OWNER, status.revision!)).resolves.toBe(new Date(NOW + TRONCLASS_BINDING_TTL_MS).toISOString());
    expect(docs.get(bindingPath())).not.toHaveProperty('renewedAt');
    const limit = NOW + TRONCLASS_BINDING_MAX_TTL_MS;
    for (let round = 0; round < 20 && docs.get(bindingPath())!.expiresAt !== limit; round++) {
      clock.value += TRONCLASS_BINDING_TTL_MS / 2;
      await service.renew(OWNER, status.revision!);
    }
    expect(docs.get(bindingPath())!.expiresAt).toBe(limit);
    clock.value = limit;
    await expect(service.renew(OWNER, status.revision!)).resolves.toBeNull();
    await expect(service.requireBinding(OWNER)).rejects.toMatchObject({ code: 'TRONCLASS_RECONNECT_REQUIRED' });
  });

  it('renews a row written before connectedAt existed from its original login time', async () => {
    const { service, docs, clock } = setup();
    const status = await service.connect(OWNER, input());
    const legacy = { ...docs.get(bindingPath())! };
    delete legacy.connectedAt;
    // Rows written before sliding renewal carried a fixed 12-hour lifetime.
    docs.set(bindingPath(), { ...legacy, expiresAt: NOW + 12 * 60 * 60 * 1000 });
    clock.value += 11 * 60 * 60 * 1000;
    await service.renew(OWNER, status.revision!);
    expect(docs.get(bindingPath())).toMatchObject({ connectedAt: NOW, expiresAt: clock.value + TRONCLASS_BINDING_TTL_MS });
  });

  it('does not renew or resurrect a replaced, disconnected, closed or expired connection', async () => {
    const { service, docs, clock } = setup();
    const first = await service.connect(OWNER, input());
    const second = await service.connect(OWNER, input(first.revision));
    const replaced = structuredClone(docs.get(bindingPath()));
    await expect(service.renew(OWNER, first.revision!)).resolves.toBeNull();
    expect(docs.get(bindingPath())).toEqual(replaced);
    const unlinked = await service.disconnect(OWNER, second.revision);
    await expect(service.renew(OWNER, second.revision!)).resolves.toBeNull();
    expect(docs.get(bindingPath())).toMatchObject({ state: 'disconnected', revision: unlinked.revision });
    expect(docs.get(bindingPath())).not.toHaveProperty('sealedCookies');
    const third = await service.connect(OWNER, input(unlinked.revision));
    clock.value += TRONCLASS_BINDING_TTL_MS;
    await expect(service.renew(OWNER, third.revision!)).resolves.toBeNull();
    expect(docs.get(bindingPath())!.expiresAt).toBe(NOW + TRONCLASS_BINDING_TTL_MS);
    docs.set(bindingPath(), { schoolId: 'pu', state: 'closed', ownerHash: createHash('sha256').update(OWNER).digest('hex') });
    await expect(service.renew(OWNER, third.revision!)).rejects.toMatchObject({ code: 'SIGN_IN_REQUIRED' });
    expect(docs.get(bindingPath())).toMatchObject({ state: 'closed' });
  });

  it('ends a connection the school rejected so every device reports the same status', async () => {
    const { service, docs, clock } = setup();
    const first = await service.connect(OWNER, input());
    clock.value += 60_000;
    await service.expire(OWNER, first.revision!);
    expect(docs.get(bindingPath())).toMatchObject({ revision: first.revision, expiresAt: clock.value, purgeAt: new Date(clock.value) });
    await expect(service.getStatus(OWNER)).resolves.toMatchObject({ connected: false, account: '410123456', revision: first.revision });
    await expect(service.requireBinding(OWNER)).rejects.toMatchObject({ code: 'TRONCLASS_RECONNECT_REQUIRED' });
    // A late rejection of an older session cannot end a newer login.
    const second = await service.connect(OWNER, input(first.revision));
    await service.expire(OWNER, first.revision!);
    await expect(service.getStatus(OWNER)).resolves.toMatchObject({ connected: true, revision: second.revision });
  });

  it('reads bounded lifetime settings and ignores invalid values', () => {
    expect(readTronClassBindingLifetime({})).toEqual({ idleMs: TRONCLASS_BINDING_TTL_MS, maxMs: TRONCLASS_BINDING_MAX_TTL_MS });
    expect(readTronClassBindingLifetime({ TRONCLASS_BINDING_IDLE_HOURS: '12', TRONCLASS_BINDING_MAX_DAYS: '7' }))
      .toEqual({ idleMs: 12 * 3_600_000, maxMs: 7 * 86_400_000 });
    expect(readTronClassBindingLifetime({ TRONCLASS_BINDING_IDLE_HOURS: '400', TRONCLASS_BINDING_MAX_DAYS: '1' }))
      .toEqual({ idleMs: 86_400_000, maxMs: 86_400_000 });
    for (const value of ['0', '-1', '1.5', 'abc', '99999']) {
      expect(readTronClassBindingLifetime({ TRONCLASS_BINDING_IDLE_HOURS: value, TRONCLASS_BINDING_MAX_DAYS: value }))
        .toEqual({ idleMs: TRONCLASS_BINDING_TTL_MS, maxMs: TRONCLASS_BINDING_MAX_TTL_MS });
    }
  });

  it('lets the same school account rebind even when the expected revision is stale', async () => {
    const { service, login, clock } = setup();
    const first = await service.connect(OWNER, input());
    clock.value += 1;
    const again = await service.connect(OWNER, input('0'.repeat(32)));
    expect(again).toMatchObject({ connected: true, account: '410123456' });
    expect(again.revision).not.toBe(first.revision);
    expect(login).toHaveBeenCalledTimes(2);
    await expect(service.requireBinding(OWNER)).resolves.toMatchObject({ revision: again.revision, userId: 123 });
  });

  it.each(['s410123456', '410123456@pu.edu.tw', 's410123456@pu.edu.tw'])(
    'recovers the same verified student with a stale revision and equivalent account %s',
    async (alias) => {
      const { service, login, clock } = setup();
      const first = await service.connect(OWNER, input());
      clock.value += 1;
      const recovered = await service.connect(OWNER, input('0'.repeat(32), alias));
      expect(recovered.connected).toBe(true);
      expect(recovered.revision).not.toBe(first.revision);
      expect(recovered.studentKey).toBe(first.studentKey);
      expect(login).toHaveBeenCalledTimes(2);
      await expect(service.requireBinding(OWNER)).resolves.toMatchObject({ revision: recovered.revision, userId: 123 });
    },
  );

  it('rejects an equivalent account reconnect with a stale revision when verified student identity changes', async () => {
    const { service, login, clock } = setup();
    const first = await service.connect(OWNER, input());
    clock.value += 1;
    login.mockResolvedValueOnce({ ...loginResult(), userId: 999 });
    await expect(service.connect(OWNER, input('0'.repeat(32), 's410123456@pu.edu.tw')))
      .rejects.toMatchObject({ status: 409, code: 'TRONCLASS_BINDING_CHANGED' });
    expect(login).toHaveBeenCalledTimes(2);
    expect(await service.getStatus(OWNER)).toEqual(first);
  });

  it('does not let a pending equivalent-account reconnect overwrite a newer revision', async () => {
    const { service, login, clock } = setup();
    const first = await service.connect(OWNER, input());
    clock.value += 1;
    let finish!: (value: TronClassSession) => void;
    login.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const pending = service.connect(OWNER, input('0'.repeat(32), 's410123456'));
    const rejected = expect(pending).rejects.toMatchObject({ status: 409, code: 'TRONCLASS_BINDING_CHANGED' });
    await vi.waitFor(() => expect(login).toHaveBeenCalledTimes(2));
    clock.value += 1;
    const fresh = await service.connect(OWNER, input(first.revision));
    finish(loginResult());
    await rejected;
    expect(await service.getStatus(OWNER)).toEqual(fresh);
  });

  it('does not let a slower same-account login overwrite a newer credential', async () => {
    const { service, login } = setup();
    const first = await service.connect(OWNER, input());
    let finish!: (value: TronClassSession) => void;
    login.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const pending = service.connect(OWNER, input('0'.repeat(32)));
    await vi.waitFor(() => expect(login).toHaveBeenCalledTimes(2));
    const fresh = await service.connect(OWNER, input(first.revision));
    finish({ cookies: { session: 'stale-cookie' }, userId: 123, userName: '學生甲', role: 'teacher' });
    await expect(pending).rejects.toMatchObject({ status: 409, code: 'TRONCLASS_BINDING_CHANGED' });
    await expect(service.requireBinding(OWNER)).resolves.toMatchObject({ revision: fresh.revision });
  });

  it('does not resurrect a same-account reconnect after unlink', async () => {
    const { service, login } = setup();
    const first = await service.connect(OWNER, input());
    let finish!: (value: TronClassSession) => void;
    login.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const pending = service.connect(OWNER, input('0'.repeat(32)));
    await vi.waitFor(() => expect(login).toHaveBeenCalledTimes(2));
    const disconnected = await service.disconnect(OWNER, first.revision);
    finish(loginResult());
    await expect(pending).rejects.toMatchObject({ status: 409, code: 'TRONCLASS_BINDING_CHANGED' });
    expect(await service.getStatus(OWNER)).toEqual(disconnected);
  });

  it('still rejects reconnecting a different TronClass user with a stale revision', async () => {
    const { service, login } = setup();
    const first = await service.connect(OWNER, input());
    login.mockResolvedValueOnce({ ...loginResult(), userId: 999 });
    await expect(service.connect(OWNER, input(null, '410999999'))).rejects.toMatchObject({
      status: 409, code: 'TRONCLASS_BINDING_CHANGED',
    });
    expect(login).toHaveBeenCalledTimes(2);
    expect(await service.getStatus(OWNER)).toEqual(first);
  });

  it('decides a stale reconnect by the TronClass user id, never by how the account was typed', async () => {
    const { service, login, clock } = setup();
    const first = await service.connect(OWNER, input());
    clock.value += 1;
    // Another school's account format, or a CAS account beside the student number: same TronClass user.
    const recovered = await service.connect(OWNER, input('0'.repeat(32), '1098765'));
    expect(recovered).toMatchObject({ connected: true });
    expect(recovered.revision).not.toBe(first.revision);
    expect(login).toHaveBeenCalledTimes(2);
    await expect(service.requireBinding(OWNER)).resolves.toMatchObject({ revision: recovered.revision, userId: 123 });
  });

  it('does not consume quota or contact school for an already cancelled connection', async () => {
    const { service, login, docs } = setup();
    const controller = new AbortController();
    controller.abort(new Error('private caller cancellation reason'));
    await expect(service.connect(OWNER, input(), controller.signal)).rejects.toMatchObject({
      status: 499, code: 'TRONCLASS_LOGIN_CANCELLED', message: 'TRONCLASS_LOGIN_CANCELLED',
    });
    expect(login).not.toHaveBeenCalled();
    expect(docs.size).toBe(0);
  });

  it('stops waiting for a store that ignores cancellation without starting school login later', async () => {
    const { db, docs } = store();
    const controller = new AbortController();
    let finish!: (value: TronClassBindingStore) => void;
    const getStore = vi.fn(() => new Promise<TronClassBindingStore>((resolve) => { finish = resolve; }));
    const login = vi.fn<PuCampusGateway['loginTronClass']>(async () => loginResult());
    const service = createTronClassBindingService({ getStore, login, encryptionSecret: SECRET });
    const pending = service.connect(OWNER, input(), controller.signal);
    const rejected = expect(pending).rejects.toMatchObject({ code: 'TRONCLASS_LOGIN_CANCELLED' });
    await vi.waitFor(() => expect(getStore).toHaveBeenCalledOnce());
    controller.abort();
    await rejected;
    finish(db);
    await Promise.resolve();
    expect(login).not.toHaveBeenCalled();
    expect(docs.size).toBe(0);
  });

  it('cancels a late ignored login, keeps its rate-limit attempt, and never persists its session', async () => {
    const { service, login, docs } = setup();
    const controller = new AbortController();
    const add = vi.spyOn(controller.signal, 'addEventListener');
    const remove = vi.spyOn(controller.signal, 'removeEventListener');
    let finish!: (value: TronClassSession) => void;
    login.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const pending = service.connect(OWNER, input(), controller.signal);
    const rejected = expect(pending).rejects.toMatchObject({ status: 499, code: 'TRONCLASS_LOGIN_CANCELLED' });
    await vi.waitFor(() => expect(login).toHaveBeenCalledOnce());
    expect(login.mock.calls[0]?.[2]?.signal).toBe(controller.signal);
    controller.abort();
    await rejected;
    finish(loginResult());
    await Promise.resolve();
    expect(docs.has(bindingPath())).toBe(false);
    expect([...docs.values()].filter(row => row.scope === 'owner' || row.scope === 'owner-account'))
      .toEqual(expect.arrayContaining([expect.objectContaining({ timestamps: [expect.objectContaining({ timestamp: NOW })] })]));
    const registered = add.mock.calls.filter(([event]) => event === 'abort').map(([, listener]) => listener);
    // Retention, platform closure import, catch-up, store and login waits; each listener is removed.
    expect(registered).toHaveLength(5);
    expect(remove.mock.calls.filter(([event]) => event === 'abort').map(([, listener]) => listener)).toEqual(registered);
    expect(await service.getStatus(OWNER)).toMatchObject({ connected: false, revision: null });
  });

  it.each([false, true])('does not write an aborted binding after transaction read (existing connection: %s)', async (connected) => {
    const { service, login, docs, db } = setup();
    const prior = connected ? await service.connect(OWNER, input()) : await service.getStatus(OWNER);
    const original = structuredClone(docs.get(bindingPath()));
    const controller = new AbortController();
    const run = db.runTransaction;
    let attempts = 0;
    db.runTransaction = (work) => run(transaction => {
      attempts++;
      return work({
        ...transaction,
        get: async ref => {
          const value = await transaction.get(ref);
          // The first transaction records quota; the second persists binding.
          if (attempts === 2) controller.abort();
          return value;
        },
      });
    });
    await expect(service.connect(OWNER, input(prior.revision), controller.signal))
      .rejects.toMatchObject({ status: 499, code: 'TRONCLASS_LOGIN_CANCELLED' });
    expect(login).toHaveBeenCalledTimes(connected ? 2 : 1);
    expect(docs.get(bindingPath())).toEqual(original);
    expect(await service.getStatus(OWNER)).toEqual(prior);
  });

  it('aborts quota transaction before writes and never sends credentials', async () => {
    const { service, login, docs, db } = setup();
    const controller = new AbortController();
    const run = db.runTransaction;
    db.runTransaction = (work) => run(transaction => work({
      ...transaction,
      get: async ref => { const value = await transaction.get(ref); controller.abort(); return value; },
    }));
    await expect(service.connect(OWNER, input(), controller.signal)).rejects.toMatchObject({ code: 'TRONCLASS_LOGIN_CANCELLED' });
    expect(login).not.toHaveBeenCalled();
    expect(docs.size).toBe(0);
  });

  it('preserves a completed connection when its former caller later aborts', async () => {
    const { service } = setup();
    const controller = new AbortController();
    const add = vi.spyOn(controller.signal, 'addEventListener');
    const remove = vi.spyOn(controller.signal, 'removeEventListener');
    const status = await service.connect(OWNER, input(), controller.signal);
    const registered = add.mock.calls.filter(([event]) => event === 'abort').map(([, listener]) => listener);
    // Retention, platform closure import, catch-up, store, login and final read waits; each listener is removed.
    expect(registered).toHaveLength(6);
    expect(remove.mock.calls.filter(([event]) => event === 'abort').map(([, listener]) => listener)).toEqual(registered);
    controller.abort();
    expect(await service.getStatus(OWNER)).toEqual(status);
  });

  it('stops waiting for a final status read after cancellation without undoing the committed binding', async () => {
    const { db, docs, login, clock } = setup();
    const controller = new AbortController();
    let started = false;
    let release!: () => void;
    const delayedDb: TronClassBindingStore = {
      ...db,
      doc: (path) => {
        const ref = db.doc(path);
        return { ...ref, get: async () => {
          if (path === bindingPath() && !started) {
            started = true;
            await new Promise<void>((resolve) => { release = resolve; });
          }
          return ref.get();
        } };
      },
    };
    const service = createTronClassBindingService({ db: delayedDb, login, now: () => clock.value,
      encryptionSecret: SECRET });
    let outcome: unknown;
    const pending = service.connect(OWNER, input(), controller.signal).then(
      value => { outcome = value; }, error => { outcome = error; });
    await vi.waitFor(() => expect(started).toBe(true));
    const committed = structuredClone(docs.get(bindingPath()));
    expect(committed).toMatchObject({ state: 'connected' });
    controller.abort();
    try {
      // The provider is still blocked; cancellation must not depend on its result.
      await vi.waitFor(() => expect(outcome).toMatchObject({ status: 499, code: 'TRONCLASS_LOGIN_CANCELLED' }));
    } finally {
      release();
      await pending;
    }
    expect(login).toHaveBeenCalledOnce();
    expect(docs.get(bindingPath())).toEqual(committed);
    expect(await service.getStatus(OWNER)).toMatchObject({ connected: true, revision: committed?.revision });
  });

  it('cannot resurrect a pending first connection after unlink', async () => {
    const { service, login } = setup();
    let finish!: (value: TronClassSession) => void;
    login.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const pending = service.connect(OWNER, input());
    await vi.waitFor(() => expect(login).toHaveBeenCalledOnce());
    const disconnected = await service.disconnect(OWNER, null);
    finish(loginResult());
    await expect(pending).rejects.toMatchObject({ status: 409 });
    expect(await service.getStatus(OWNER)).toEqual(disconnected);
  });

  it('cannot resurrect credentials or quota after the account closure barrier is written', async () => {
    const { service, login, docs } = setup();
    let finish!: (value: TronClassSession) => void;
    login.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const pending = service.connect(OWNER, input());
    await vi.waitFor(() => expect(login).toHaveBeenCalledOnce());
    const marker = { schoolId: 'pu', state: 'closed', ownerHash: createHash('sha256').update(OWNER).digest('hex'),
      revision: 'c'.repeat(32), updatedAt: NOW };
    docs.set(bindingPath(), marker);
    for (const [path, row] of docs) if (row.ownerKey === OWNER && path.startsWith('_tronClassLoginAttempts/')) docs.delete(path);
    finish(loginResult());
    await expect(pending).rejects.toMatchObject({ code: 'SIGN_IN_REQUIRED' });
    await expect(service.connect(OWNER, input(marker.revision))).rejects.toMatchObject({ code: 'SIGN_IN_REQUIRED' });
    await expect(service.disconnect(OWNER, marker.revision)).rejects.toMatchObject({ code: 'SIGN_IN_REQUIRED' });
    await expect(service.requireBinding(OWNER)).rejects.toMatchObject({ code: 'SIGN_IN_REQUIRED' });
    expect(docs.get(bindingPath())).toEqual(marker);
    expect([...docs.values()].filter(row => row.scope === 'owner' || row.scope === 'owner-account')).toEqual([]);
    expect([...docs.values()].find(row => row.scope === 'target-account')).toMatchObject({
      timestamps: [expect.objectContaining({ timestamp: NOW })],
    });
    expect(login).toHaveBeenCalledOnce();
  });

  it('does not let a slow old connection replace a completed newer connection', async () => {
    const { service, login } = setup();
    let finish!: (value: TronClassSession) => void;
    login.mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const pending = service.connect(OWNER, input());
    await vi.waitFor(() => expect(login).toHaveBeenCalledOnce());
    const fresh = await service.connect(OWNER, input(null, 's410999999'));
    finish(loginResult());
    await expect(pending).rejects.toMatchObject({ status: 409 });
    expect(await service.getStatus(OWNER)).toEqual(fresh);
  });

  it('sanitizes school errors and does not persist the password', async () => {
    const { service, login, docs } = setup();
    login.mockRejectedValueOnce(new PuCampusError('credentials', `bad ${PASSWORD} ${SOURCE_COOKIES.session}`));
    await expect(service.connect(OWNER, input())).rejects.toMatchObject({ status: 401, message: 'TRONCLASS_INVALID_CREDENTIALS' });
    login.mockRejectedValueOnce(new Error(`network ${PASSWORD} ${SOURCE_COOKIES.session}`));
    await expect(service.connect(OWNER, input())).rejects.toMatchObject({ status: 502, message: 'TRONCLASS_LOGIN_UNAVAILABLE' });
    expect(JSON.stringify([...docs])).not.toContain(PASSWORD);
    expect(docs.has(bindingPath())).toBe(false);
  });

  it('enforces a persistent owner/account limit across equivalent account spellings without affecting another owner', async () => {
    const { service, login, db, clock } = setup();
    login.mockRejectedValue(new PuCampusError('credentials', 'fixture'));
    for (let i = 0; i < 5; i++) {
      await expect(service.connect(OWNER, input(null, i % 2 ? 's410123456@pu.edu.tw' : '410123456')))
        .rejects.toMatchObject({ status: 401 });
    }
    // Recreating the service does not reset the rate limit.
    const restarted = createTronClassBindingService({ db, login, now: () => clock.value, encryptionSecret: SECRET });
    await expect(restarted.connect(OWNER, input())).rejects.toMatchObject({ status: 429 });
    expect(login).toHaveBeenCalledTimes(5);
    await expect(restarted.connect('firebase:new-owner', input())).rejects.toMatchObject({ status: 401 });
    clock.value += TRONCLASS_LOGIN_WINDOW_MS;
    await expect(restarted.connect(OWNER, input())).rejects.toMatchObject({ status: 401 });
    expect(login).toHaveBeenCalledTimes(7);
  });

  it('refunds transport failures without refunding verified credential failures at the same timestamp', async () => {
    const { service, login, docs } = setup();
    login.mockRejectedValueOnce(new PuCampusError('credentials', 'fixture'));
    await expect(service.connect(OWNER, input())).rejects.toMatchObject({ status: 401 });
    login.mockRejectedValue(new PuCampusError('timeout', 'fixture', { loginNotDelivered: true }));
    for (let i = 0; i < 6; i++) {
      await expect(service.connect(OWNER, input())).rejects.toMatchObject({ code: 'TRONCLASS_LOGIN_UNAVAILABLE' });
    }
    expect([...docs.values()].find(row => row.scope === 'target-account')?.timestamps)
      .toEqual([expect.objectContaining({ timestamp: NOW })]);
    login.mockRejectedValue(new PuCampusError('credentials', 'fixture'));
    for (let i = 0; i < 4; i++) {
      await expect(service.connect(OWNER, input())).rejects.toMatchObject({ status: 401 });
    }
    await expect(service.connect(OWNER, input())).rejects.toMatchObject({ status: 429 });
  });

  it('cancels waiting for a transport refund without altering a previously bound session', async () => {
    const { service, login, docs, db } = setup();
    const original = await service.connect(OWNER, input());
    const originalRow = structuredClone(docs.get(bindingPath()));
    login.mockRejectedValueOnce(new PuCampusError('timeout', 'fixture', { loginNotDelivered: true }));
    const controller = new AbortController();
    const run = db.runTransaction;
    let count = 0;
    let started = false;
    let release!: () => void;
    let refund: Promise<unknown> | undefined;
    db.runTransaction = (work) => {
      if (++count !== 2) return run(work);
      const operation = run(async transaction => {
        started = true;
        await new Promise<void>(resolve => { release = resolve; });
        return work(transaction);
      });
      refund = operation;
      return operation;
    };
    let outcome: unknown;
    const pending = service.connect(OWNER, input(original.revision), controller.signal).then(
      value => { outcome = value; }, error => { outcome = error; });
    await vi.waitFor(() => expect(started).toBe(true));
    controller.abort();
    try {
      await vi.waitFor(() => expect(outcome).toMatchObject({
        status: 499, code: 'TRONCLASS_LOGIN_CANCELLED',
      }));
    } finally {
      release();
      await refund;
      await pending;
    }
    expect(docs.get(bindingPath())).toEqual(originalRow);
    expect(await service.getStatus(OWNER)).toEqual(original);
    expect(login).toHaveBeenCalledTimes(2);
    expect([...docs.values()].find(row => row.scope === 'target-account')?.timestamps)
      .toEqual([expect.objectContaining({ timestamp: NOW })]);
  });

  it('shares the target budget across callers and leaves room after one caller is limited', async () => {
    const { service, login, docs } = setup();
    login.mockRejectedValue(new PuCampusError('credentials', 'fixture'));
    for (let caller = 0; caller < 4; caller++) {
      const owner = `platform:pa_caller${caller}`;
      for (let attempt = 0; attempt < 5; attempt++) {
        const account = attempt % 2 ? ' CHANGYI@PU.EDU.TW ' : 'changyi';
        await expect(service.connect(owner, input(null, account))).rejects.toMatchObject({ status: 401 });
      }
      await expect(service.connect(owner, input(null, 'changyi'))).rejects.toMatchObject({ status: 429 });
    }
    const freshOwner = 'platform:pa_fresh';
    await expect(service.connect(freshOwner, input(null, 'changyi@pu.edu.tw'))).rejects.toMatchObject({ status: 429 });
    expect(login).toHaveBeenCalledTimes(20);
    const budget = [...docs.values()].find(row => row.scope === 'target-account');
    expect(budget).toMatchObject({ timestamps: expect.any(Array), purgeAt: new Date(NOW + 15 * 60_000) });
    expect(budget).not.toHaveProperty('ownerKey');
  });

  it.each([
    new PuCampusError('unavailable', 'fixture', { code: 'HTTP_403' }),
    new PuCampusError('timeout', 'fixture', { code: 'UND_ERR_HEADERS_TIMEOUT' }),
  ])('keeps the debit when delivery cannot be ruled out (%s)', async (failure) => {
    const { service, login } = setup();
    login.mockRejectedValue(failure);
    for (let attempt = 0; attempt < 5; attempt++) {
      await expect(service.connect(OWNER, input())).rejects.toMatchObject({ status: 502 });
    }
    await expect(service.connect(OWNER, input())).rejects.toMatchObject({ status: 429 });
    expect(login).toHaveBeenCalledTimes(5);
  });

  it('checks the source revision before unsealing a connected replacement session', async () => {
    const { service, docs } = setup();
    const original = await service.connect(OWNER, input());
    const replacement = await service.connect(OWNER, input(original.revision));
    expect(await service.getStatus(OWNER)).toMatchObject({ connected: true, revision: replacement.revision });
    await expect(service.requireBinding(OWNER, original.revision!)).rejects.toMatchObject({
      code: 'TRONCLASS_BINDING_CHANGED',
    });
    const row = docs.get(bindingPath())!;
    docs.set(bindingPath(), { ...row, sealedCookies: 'unreadable-fixture' });
    await expect(service.requireBinding(OWNER, original.revision!)).rejects.toMatchObject({
      code: 'TRONCLASS_BINDING_CHANGED',
    });
    await expect(service.requireBinding(OWNER, replacement.revision!)).rejects.toMatchObject({
      code: 'TRONCLASS_RECONNECT_REQUIRED',
    });
  });

  it('distinguishes an expired replacement from a stale device revision', async () => {
    const { service, db, login, clock } = setup();
    const deviceB = createTronClassBindingService({ db, login, now: () => clock.value,
      encryptionSecret: SECRET });
    const original = await service.connect(OWNER, input());
    const replacement = await deviceB.connect(OWNER, input(original.revision));
    clock.value += TRONCLASS_BINDING_TTL_MS;
    await expect(service.requireBinding(OWNER, original.revision!)).rejects.toMatchObject({
      status: 409, code: 'TRONCLASS_BINDING_CHANGED',
    });
    await expect(service.requireBinding(OWNER, replacement.revision!)).rejects.toMatchObject({
      status: 401, code: 'TRONCLASS_RECONNECT_REQUIRED',
    });
    expect(await service.getStatus(OWNER)).toMatchObject({ connected: false, revision: replacement.revision });
  });

  it('invalidates a stale source revision after another device disconnects without exposing another owner', async () => {
    const { service, db, login, clock } = setup();
    const deviceB = createTronClassBindingService({ db, login, now: () => clock.value,
      encryptionSecret: SECRET });
    const original = await service.connect(OWNER, input());
    const disconnected = await deviceB.disconnect(OWNER, original.revision);
    await expect(service.requireBinding(OWNER, original.revision!)).rejects.toMatchObject({
      status: 409, code: 'TRONCLASS_BINDING_CHANGED',
    });
    await expect(service.requireBinding(OWNER, disconnected.revision!)).rejects.toMatchObject({
      status: 401, code: 'TRONCLASS_RECONNECT_REQUIRED',
    });
    await expect(service.requireBinding('firebase:unbound-device', original.revision!)).rejects.toMatchObject({
      status: 401, code: 'TRONCLASS_RECONNECT_REQUIRED',
    });
    expect(await service.getStatus(OWNER)).toEqual(disconnected);
  });

  it('requires reconnection for a legacy cookie jar while preserving its revision', async () => {
    const { service, docs } = setup();
    const connected = await service.connect(OWNER, input());
    const row = docs.get(bindingPath())!;
    docs.set(bindingPath(), { ...row, sealedCookies: String(row.sealedCookies).replace(/^v2\./, 'v1.') });
    await expect(service.getStatus(OWNER)).resolves.toMatchObject({ connected: false, revision: connected.revision });
    await expect(service.requireBinding(OWNER)).rejects.toMatchObject({ code: 'TRONCLASS_RECONNECT_REQUIRED' });
    await expect(service.connect(OWNER, input(connected.revision))).resolves.toMatchObject({ connected: true });
  });

  it.each([undefined, 'false', 'TRUE'])('rejects binding before school login or storage when retention is %s', async (flag) => {
    vi.stubEnv('TRONCLASS_RETENTION_ENABLED', flag);
    const { service, login, docs } = setup();
    await expect(service.connect(OWNER, input())).rejects.toMatchObject({ status: 503, code: 'TRONCLASS_RETENTION_REQUIRED' });
    expect(login).not.toHaveBeenCalled();
    expect(docs.size).toBe(0);
  });

  it.each([
    ['worker flag off', { TRONCLASS_PLATFORM_CLOSURE_WORKER_ENABLED: 'false' }],
    ['database URL missing', { TRONCLASS_PLATFORM_CLOSURE_DATABASE_URL: '' }],
    ['database URL invalid', { TRONCLASS_PLATFORM_CLOSURE_DATABASE_URL: 'https://not-a-database.example/closure' }],
  ])('rejects a platform binding before login and storage when account cleanup is not ready (%s)', async (_name, env) => {
    for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
    const { service, login, docs } = setup();
    await expect(service.connect(OWNER, input())).rejects.toMatchObject({ status: 503, code: 'TRONCLASS_RETENTION_REQUIRED' });
    expect(login).not.toHaveBeenCalled();
    expect(docs.size).toBe(0);
  });

  it('rejects a platform binding before login and storage until a worker batch has verified the closure pipeline', async () => {
    closureReady.mockReturnValue(false);
    const { service, login, docs } = setup();
    await expect(service.connect(OWNER, input())).rejects.toMatchObject({ status: 503, code: 'TRONCLASS_RETENTION_REQUIRED' });
    expect(waitForFirstClosureBatch).toHaveBeenCalledOnce();
    expect(login).not.toHaveBeenCalled();
    expect(docs.size).toBe(0);
  });

  it('proceeds when the first verified closure batch completes during the initial wait', async () => {
    closureReady.mockReturnValue(false);
    waitForFirstClosureBatch.mockImplementation(async () => { closureReady.mockReturnValue(true); });
    const { service, login } = setup();
    await expect(service.connect(OWNER, input())).resolves.toMatchObject({ connected: true });
    expect(login).toHaveBeenCalledOnce();
  });

  it('does not require the platform closure pipeline for a Firebase owner', async () => {
    closureReady.mockReturnValue(false);
    vi.stubEnv('TRONCLASS_PLATFORM_CLOSURE_WORKER_ENABLED', 'false');
    const { service, login } = setup();
    await expect(service.connect('firebase:school-user-1', input())).resolves.toMatchObject({ connected: true });
    expect(login).toHaveBeenCalledOnce();
    expect(waitForFirstClosureBatch).not.toHaveBeenCalled();
    expect(catchUpClosure).not.toHaveBeenCalled();
  });

  it('rejects a platform binding when on-demand closure catch-up fails', async () => {
    catchUpClosure.mockResolvedValue(false);
    const { service, login, docs } = setup();
    await expect(service.connect(OWNER, input())).rejects.toMatchObject({ status: 503, code: 'TRONCLASS_RETENTION_REQUIRED' });
    expect(catchUpClosure).toHaveBeenCalledOnce();
    expect(login).not.toHaveBeenCalled();
    expect(docs.size).toBe(0);
  });

  it('lets a stale verified pipeline catch up during connect before opening a platform binding', async () => {
    closureReady.mockReturnValue(false);
    catchUpClosure.mockImplementation(async () => {
      closureReady.mockReturnValue(true);
      return true;
    });
    const { service, login } = setup();
    await expect(service.connect(OWNER, input())).resolves.toMatchObject({ connected: true });
    expect(catchUpClosure).toHaveBeenCalledOnce();
    expect(login).toHaveBeenCalledOnce();
  });

  it('rejects binding before login and storage when retention is still unready after the initial wait', async () => {
    schedulerReady.mockReturnValue(false);
    const { service, login, docs } = setup();
    await expect(service.connect(OWNER, input())).rejects.toMatchObject({ status: 503, code: 'TRONCLASS_RETENTION_REQUIRED' });
    expect(login).not.toHaveBeenCalled();
    expect(docs.size).toBe(0);
  });

  it('proceeds when the first sweep makes retention ready during the initial wait', async () => {
    schedulerReady.mockReturnValue(false);
    const { service, login, docs } = setup();
    waitForFirstSweep.mockImplementationOnce(async () => {
      expect(login).not.toHaveBeenCalled();
      expect(docs.size).toBe(0);
      schedulerReady.mockReturnValue(true);
    });
    await expect(service.connect(OWNER, input())).resolves.toMatchObject({ connected: true });
    expect(waitForFirstSweep).toHaveBeenCalledOnce();
  });

  it('does not save a verified session if the last successful sweep becomes stale during login', async () => {
    const { service, login, docs } = setup();
    login.mockImplementationOnce(async () => {
      schedulerReady.mockReturnValue(false);
      return loginResult();
    });
    await expect(service.connect(OWNER, input())).rejects.toMatchObject({ code: 'TRONCLASS_RETENTION_REQUIRED' });
    expect(waitForFirstSweep).not.toHaveBeenCalled();
    expect(docs.has(bindingPath())).toBe(false);
  });

  it('does not save a verified session if retention is disabled during login', async () => {
    const { service, login, docs } = setup();
    login.mockImplementationOnce(async () => {
      vi.stubEnv('TRONCLASS_RETENTION_ENABLED', 'false');
      return loginResult();
    });
    await expect(service.connect(OWNER, input())).rejects.toMatchObject({ code: 'TRONCLASS_RETENTION_REQUIRED' });
    expect(docs.has(bindingPath())).toBe(false);
  });

  it('limits one platform account across different school accounts', async () => {
    const { service, login } = setup();
    login.mockRejectedValue(new PuCampusError('credentials', 'fixture'));
    for (let i = 0; i < 6; i++) {
      await expect(service.connect(OWNER, input(null, `41012345${i}`))).rejects.toMatchObject({ status: 401 });
    }
    await expect(service.connect(OWNER, input(null, '410123459'))).rejects.toMatchObject({ status: 429 });
    expect(login).toHaveBeenCalledTimes(6);
  });

  it('does not reset corrupt rate limit records', async () => {
    const { service, login, docs } = setup();
    login.mockRejectedValue(new PuCampusError('credentials', 'fixture'));
    await expect(service.connect(OWNER, input())).rejects.toMatchObject({ status: 401 });
    const path = [...docs.keys()].find((key) => key.startsWith('_tronClassLoginAttempts/'))!;
    docs.set(path, { timestamps: null });
    await expect(service.connect(OWNER, input())).rejects.toMatchObject({ status: 503 });
    expect(login).toHaveBeenCalledOnce();
  });

  it.each([
    { ...loginResult(), userId: null },
    { ...loginResult(), cookies: { session: 'line\r\nbreak' } },
    { ...loginResult(), cookies: {} },
  ] as TronClassSession[])('requires a verified numeric source identity and usable cookies', async (source) => {
    const { service, login } = setup();
    login.mockResolvedValueOnce(source);
    await expect(service.connect(OWNER, input())).rejects.toMatchObject({ status: 502, code: 'TRONCLASS_IDENTITY_UNVERIFIED' });
    expect((await service.getStatus(OWNER)).connected).toBe(false);
  });

  it('fails before login if encryption is not configured', async () => {
    vi.stubEnv('TRONCLASS_SESSION_SECRET', '');
    vi.stubEnv('BFF_SESSION_SECRET', '');
    const { db, login } = setup();
    const service = createTronClassBindingService({ db, login });
    await expect(service.connect(OWNER, input())).rejects.toMatchObject({ code: 'TRONCLASS_CONFIGURATION_REQUIRED' });
    expect(login).not.toHaveBeenCalled();
  });

  // 每間學校的帳號格式不同：只擋空白、控制字元和過長的輸入，其餘交給 TronClass 判斷。
  it.each(['', '   ', 'a b', 'a\tb', 'x'.repeat(129)])('rejects invalid accounts without attempting login: %j', async (account) => {
    const { service, login } = setup();
    await expect(service.connect(OWNER, input(null, account))).rejects.toMatchObject({ status: 422 });
    expect(login).not.toHaveBeenCalled();
  });
});
