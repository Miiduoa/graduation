// @vitest-environment node
import { createHash } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NuniError } from '@campus/shared/src/nuni';
import { createMemoryGroupStore } from './memoryGroupStore';
import { cardIdentity } from './studentCard';
import { handleTronClassSchoolSession, TRONCLASS_SCHOOL_IDENTITY_LIFETIME_MS, type CourseMatcher } from './tronClassSchoolSession';
import type { TronClassSchoolBoundSession } from './tronClassBinding';
import type { TronClassSchoolIdentity } from './tronClassSchoolIdentity';
import type { TronClassActor } from './tronClassIntegrationAuth';
import { verifyTronClassSchoolIdentity } from './tronClassSchoolIdentity';
import { assertTronClassPlatformOwner } from './tronClassPlatformOwner';
import { isTronClassSchoolSessionGrantCurrent, readTronClassSchoolSessionClaims } from '@campus/shared/src/tronClassSchoolSessionGrant';

vi.mock('server-only', () => ({}));

const NOW = Date.parse('2026-12-08T10:00:00Z');
const OWNER = 'platform:pa_00000000-0000-4000-8000-000000000001';
const REVISION = 'a'.repeat(32);
const UID = 'pu-410000001';
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const GRANT = hash(OWNER);
const SOURCE = hash('https://tronclass.pu.edu.tw\0' + '44');
const BINDING_PATH = `_tronClassBindings/${GRANT}`;
const GRANT_PATH = `_tronClassSchoolGrants/${GRANT}`;
const IDENTITY_PATH = `_tronClassSchoolIdentities/${UID}`;
const SOURCE_PATH = `_tronClassSchoolSubjects/${SOURCE}`;
/** The older account under the student number TronClass names, as the fixture seeds it. */
const LEGACY_ACCOUNT = { schoolId: 'pu' };

function setup(options: {
  ownerKey?: string; provider?: 'platform' | 'firebase'; store?: ReturnType<typeof createMemoryGroupStore>;
  /** No account of this person exists yet (first TronClass login, no older student-number account). */
  firstLogin?: boolean;
} = {}) {
  const ownerKey = options.ownerKey ?? OWNER;
  const provider = options.provider ?? 'platform';
  const bound: TronClassSchoolBoundSession = {
    schoolId: 'pu', revision: REVISION, account: 's410000001@pu.edu.tw', userId: 44,
    userName: '同學甲', cookies: { session: 'server-only-cookie' }, expiresAt: new Date(NOW + 60_000).toISOString(),
  };
  const identity: TronClassSchoolIdentity = {
    schoolId: 'pu', issuer: 'https://tronclass.pu.edu.tw', subject: '44', account: '410000001',
    role: 'student', studentId: '410000001', schoolNumber: '410000001', email: null, displayName: '同學甲',
  };
  const store = options.store ?? createMemoryGroupStore([]);
  // Most cases are a person whose account already exists under the student number TronClass names.
  if (!options.firstLogin && !store.docs.has(`users/${UID}`)) store.docs.set(`users/${UID}`, { schoolId: 'pu' });
  const clock = { now: NOW };
  store.docs.set(`_tronClassBindings/${hash(ownerKey)}`, {
      ownerKey, schoolId: 'pu', state: 'connected', revision: REVISION,
      account: bound.account, userId: 44, expiresAt: NOW + 60_000,
  });
  const authenticate = vi.fn(async (): Promise<TronClassActor> => ({ ownerKey, provider }));
  const requireBinding = vi.fn(async () => bound);
  const assertCurrent = vi.fn(async () => {
    const row = store.docs.get(`_tronClassBindings/${hash(ownerKey)}`);
    if (row?.state !== 'connected' || row.revision !== REVISION) throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
    if (!(Number(row?.expiresAt) > clock.now)) throw new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED');
  });
  const refreshCookies = vi.fn<(_ownerKey: string, _bound: TronClassSchoolBoundSession, _cookies: Readonly<Record<string, string>>) => Promise<void>>(async () => {});
  const verifyIdentity = vi.fn<typeof verifyTronClassSchoolIdentity>(async () => identity);
  const verifyOwner = vi.fn<typeof assertTronClassPlatformOwner>(async () => {});
  const mint = vi.fn<(_uid: string, _claims: Record<string, string>) => Promise<string>>(async () => 'fixture-custom-token');
  const dependencies = {
    db: store.db, authenticate, bindings: { requireSchoolBinding: requireBinding, assertCurrent, refreshCookies }, verifyIdentity, verifyOwner, mint,
    now: () => clock.now, rateLimit: vi.fn(),
  };
  const request = (input: unknown = { expectedRevision: REVISION }, signal?: AbortSignal, url = 'https://nuni.tw/api/tronclass/school-session') =>
    handleTronClassSchoolSession(new NextRequest(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://nuni.tw' },
      body: JSON.stringify(input), signal,
    }), dependencies);
  return { store, bound, identity, dependencies, authenticate, requireBinding, assertCurrent, refreshCookies, verifyIdentity, verifyOwner, mint, request, clock };
}

beforeEach(() => vi.stubEnv('TRONCLASS_INTEGRATION_ENABLED', 'true'));
afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe('TronClass verified school session', () => {
  it('uses the existing school UID and writes member, profile and grant atomically, with student-card claims', async () => {
    const test = setup();
    test.store.docs.set(`users/${UID}`, { displayName: '舊姓名', role: 'student', schoolId: 'pu',
      department: '資訊管理學系', unrelatedPreference: true });
    const response = await test.request();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      schoolId: 'pu', uid: UID, role: 'student', customToken: 'fixture-custom-token',
      bindingRevision: REVISION, verifiedAt: NOW, expiresAt: NOW + TRONCLASS_SCHOOL_IDENTITY_LIFETIME_MS,
    });
    expect(test.requireBinding).toHaveBeenCalledWith(OWNER, REVISION);
    expect(test.verifyIdentity).toHaveBeenCalledWith(test.bound, { signal: expect.any(AbortSignal) });
    expect(test.store.docs.get(`users/${UID}`)).toMatchObject({
      email: '410000001@pu.edu.tw', studentId: '410000001', schoolId: 'pu', primarySchoolId: 'pu',
      role: 'student', department: '資訊管理學系', unrelatedPreference: true,
    });
    expect(test.store.docs.get(`schools/pu/members/${UID}`)).toMatchObject({ status: 'active', role: 'member', studentId: '410000001' });
    expect(test.store.docs.get(GRANT_PATH)).toMatchObject({
      uid: UID, ownerKey: OWNER, sourceUserId: 44, role: 'student', studentId: '410000001',
      bindingRevision: REVISION, state: 'active', verifiedAt: new Date(NOW), expiresAt: new Date(NOW + 86_400_000),
    });
    expect(test.store.docs.get(IDENTITY_PATH)).toEqual({ uid: UID, schoolId: 'pu', sourceKey: SOURCE, platformOwnerKey: OWNER });
    expect(test.store.docs.get(SOURCE_PATH)).toEqual({ uid: UID, schoolId: 'pu', sourceKey: SOURCE, platformOwnerKey: OWNER });
    expect(test.mint).toHaveBeenCalledWith(UID, {
      schoolId: 'pu', role: 'student', campusCardStudentId: '410000001', schoolIdentitySource: 'tronclass',
      tronClassOwnerKey: OWNER, tronClassGrantId: GRANT, bindingRevision: REVISION,
      schoolIdentityExpiresAt: String(NOW + 86_400_000),
      schoolIdentityAuthorityVersion: '2',
    });
    expect(test.verifyOwner).toHaveBeenCalledTimes(2);
    expect(test.verifyOwner).toHaveBeenNthCalledWith(1, expect.any(NextRequest), { ownerKey: OWNER, provider: 'platform' },
      { subject: '44', schoolId: 'pu' });
    expect(test.verifyOwner).toHaveBeenNthCalledWith(2, expect.any(NextRequest), { ownerKey: OWNER, provider: 'platform' },
      { subject: '44', schoolId: 'pu' });
    expect(test.store.docs.get(GRANT_PATH)?.authorityVersion).toBe('2');
    expect((test.store.docs.get(`users/${UID}`)?.tronClassSchoolGrants as Record<string, Record<string, unknown>>)[GRANT].authorityVersion).toBe('2');
    const claims = test.mint.mock.calls[0][1];
    expect(cardIdentity({ ...claims, uid: UID, firebase: { sign_in_provider: 'custom' }, auth_time: NOW / 1000 }, 'pu', NOW))
      .toEqual({ schoolId: 'pu', studentId: '410000001' });
    expect(JSON.stringify([...test.store.docs])).not.toContain('server-only-cookie');
    expect(response.headers.get('Cache-Control')).toContain('no-store');
    expect(response.headers.get('Vary')).toContain('Authorization');
  });

  it.each([
    {
      schoolId: 'pu', issuer: 'https://tronclass.pu.edu.tw', account: 's410000001@pu.edu.tw',
      identityAccount: '410000001', studentId: '410000001', firstLogin: false, schools: undefined,
    },
    {
      schoolId: 'thu', issuer: 'https://ilearn.thu.edu.tw', account: 'a1234567',
      identityAccount: 'a1234567', studentId: 'a1234567', firstLogin: true, schools: 'thu',
    },
  ])('passes the school on both platform-owner checks ($schoolId)', async school => {
    if (school.schools) vi.stubEnv('TRONCLASS_LOGIN_SCHOOLS', school.schools);
    const test = setup({ firstLogin: school.firstLogin });
    test.bound.schoolId = school.schoolId;
    test.bound.account = school.account;
    Object.assign(test.identity, {
      schoolId: school.schoolId, issuer: school.issuer, account: school.identityAccount, studentId: school.studentId,
    });
    test.store.docs.set(`_tronClassBindings/${hash(OWNER)}`, {
      ownerKey: OWNER, schoolId: school.schoolId, state: 'connected', revision: REVISION,
      account: school.account, userId: 44, expiresAt: NOW + 60_000,
    });
    const source = { subject: '44', schoolId: school.schoolId };
    expect((await test.request()).status).toBe(200);
    expect(test.verifyOwner).toHaveBeenCalledTimes(2);
    expect(test.verifyOwner).toHaveBeenNthCalledWith(1, expect.any(NextRequest), { ownerKey: OWNER, provider: 'platform' }, source);
    expect(test.verifyOwner).toHaveBeenNthCalledWith(2, expect.any(NextRequest), { ownerKey: OWNER, provider: 'platform' }, source);
  });

  it('connects the real strict profile verifier to the actual membership writer and card identity validator', async () => {
    const test = setup();
    const fetch = vi.fn(async () => new Response(JSON.stringify({
      id: 44, login_name: 's410000001', user_no: '410000001', role: 'student', name: '校方姓名', student_id: '410000001',
    }), { headers: { 'Content-Type': 'application/json' } }));
    test.verifyIdentity.mockImplementation(bound => verifyTronClassSchoolIdentity(bound, { fetch, now: () => NOW }));
    const response = await test.request();
    expect(response.status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(test.store.docs.get(`users/${UID}`)).toMatchObject({ displayName: '校方姓名', role: 'student', studentId: '410000001' });
    const claims = test.mint.mock.calls[0][1];
    expect(cardIdentity({ ...claims, uid: UID, firebase: { sign_in_provider: 'custom' }, auth_time: NOW / 1000 }, 'pu', NOW).studentId)
      .toBe('410000001');
  });

  it('fills department, grade and class from the verified profile and keeps self-entered values it lacks', async () => {
    const test = setup();
    test.store.docs.set(`users/${UID}`, { grade: '自填年級', className: '自填班級', schoolId: 'pu' });
    test.verifyIdentity.mockResolvedValue({ ...test.identity,
      affiliation: { department: '資訊管理學系', grade: null, className: '資管三A', program: null } });
    expect((await test.request()).status).toBe(200);
    expect(test.store.docs.get(`users/${UID}`)).toMatchObject({
      department: '資訊管理學系', grade: '自填年級', className: '資管三A',
    });
    expect(test.store.docs.get(`schools/pu/members/${UID}`)).toMatchObject({ department: '資訊管理學系' });
    expect(test.store.docs.get(`schools/pu/members/${UID}`)).not.toHaveProperty('className');
  });

  it('persists the complete authenticated profile from flat and nested school labels', async () => {
    const test = setup();
    const fetch = vi.fn(async () => new Response(JSON.stringify({
      id: 44, user_no: '410000001', role: 'student', display_name: '校方姓名',
      department_name: '資訊管理學系', grade: '四年級', klass: '資管四B',
      user: { email: 'student@pu.edu.tw', avatar_big_url: '/uploads/avatar.png', program: { name: '學士班' } },
    }), { headers: { 'Content-Type': 'application/json' } }));
    test.verifyIdentity.mockImplementation(bound => verifyTronClassSchoolIdentity(bound, { fetch, now: () => NOW }));
    expect((await test.request()).status).toBe(200);
    expect(test.store.docs.get(`users/${UID}`)).toMatchObject({
      displayName: '校方姓名', studentId: '410000001', role: 'student', email: 'student@pu.edu.tw',
      department: '資訊管理學系', grade: '四年級', className: '資管四B', program: '學士班',
      avatarUrl: 'https://tronclass.pu.edu.tw/uploads/avatar.png',
    });
    expect(test.mint.mock.calls[0][1]).not.toHaveProperty('avatarUrl');
    expect(test.mint.mock.calls[0][1]).not.toHaveProperty('program');
  });

  it('retains the saved program and avatar when the school profile supplies neither', async () => {
    const test = setup();
    test.store.docs.set(`users/${UID}`, { schoolId: 'pu', program: '自填學程', avatarUrl: 'https://images.example/avatar.png' });
    expect((await test.request()).status).toBe(200);
    expect(test.store.docs.get(`users/${UID}`)).toMatchObject({ program: '自填學程', avatarUrl: 'https://images.example/avatar.png' });
  });

  it('refreshes the same grant without moving the platform account or creating another school user', async () => {
    const test = setup();
    expect((await test.request()).status).toBe(200);
    expect((await test.request()).status).toBe(200);
    expect([...test.store.docs.keys()].filter(path => path.startsWith('users/'))).toEqual([`users/${UID}`]);
    expect(test.authenticate).toHaveBeenCalledTimes(6);
  });

  it('saves strictly verified cookie rotation before granting a school session without exposing the jar', async () => {
    const test = setup();
    const updatedCookies = { session: 'rotated-server-cookie', 'XSRF-TOKEN': 'rotated-xsrf' };
    test.verifyIdentity.mockResolvedValue({ ...test.identity, updatedCookies });
    test.refreshCookies.mockImplementation(async () => {
      expect(test.store.docs.has(GRANT_PATH)).toBe(false);
      expect(test.mint).not.toHaveBeenCalled();
    });
    const response = await test.request();
    expect(response.status).toBe(200);
    expect(test.refreshCookies).toHaveBeenCalledWith(OWNER, test.bound, updatedCookies);
    expect(await response.text()).not.toContain('rotated-');
    expect(JSON.stringify([...test.store.docs])).not.toContain('rotated-');
  });

  it('does not mint or write a grant when a newer cookie refresh wins the connection CAS', async () => {
    const test = setup();
    test.verifyIdentity.mockResolvedValue({ ...test.identity, updatedCookies: { session: 'older-rotation' } });
    test.refreshCookies.mockRejectedValue(new NuniError(409, 'TRONCLASS_COOKIE_REFRESH_CONFLICT'));
    const response = await test.request();
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: 'TRONCLASS_COOKIE_REFRESH_CONFLICT' });
    expect(test.store.docs.has(GRANT_PATH)).toBe(false);
    expect(test.mint).not.toHaveBeenCalled();
  });

  it('keeps both tokens valid when an older proof commits after a newer tab has signed in', async () => {
    const test = setup();
    let releaseOlder!: () => void;
    let olderIsWaiting!: () => void;
    const held = new Promise<void>(resolve => { releaseOlder = resolve; });
    const waiting = new Promise<void>(resolve => { olderIsWaiting = resolve; });
    const runTransaction = test.store.db.runTransaction.bind(test.store.db);
    let transactions = 0;
    test.dependencies.db = {
      ...test.store.db,
      runTransaction: async callback => {
        if (++transactions === 1) { olderIsWaiting(); await held; }
        return runTransaction(callback);
      },
    };
    let now = NOW;
    test.dependencies.now = () => now;
    const olderRequest = test.request();
    await waiting;
    now += 1_000;
    const newer = await test.request();
    expect(newer.status).toBe(200);
    releaseOlder();
    const older = await olderRequest;
    expect(older.status).toBe(200);
    const expiresAt = now + TRONCLASS_SCHOOL_IDENTITY_LIFETIME_MS;
    expect(await newer.json()).toMatchObject({ verifiedAt: now, expiresAt });
    expect(await older.json()).toMatchObject({ verifiedAt: now, expiresAt });
    const grant = test.store.docs.get(GRANT_PATH)!;
    expect(grant).toMatchObject({ verifiedAt: new Date(now), expiresAt: new Date(expiresAt) });
    for (const [, claims] of test.mint.mock.calls) {
      const decoded = readTronClassSchoolSessionClaims({ ...claims, uid: UID, firebase: { sign_in_provider: 'custom' } });
      expect(decoded).not.toBeNull();
      expect(isTronClassSchoolSessionGrantCurrent(decoded!, grant, test.store.docs.get(BINDING_PATH), now + 1)).toBe(true);
    }
  });

  it('allows an existing canonical Firebase school account to use the same verified source', async () => {
    const test = setup({ ownerKey: `firebase:${UID}`, provider: 'firebase' });
    test.store.docs.set(IDENTITY_PATH, { uid: UID, schoolId: 'pu', sourceKey: SOURCE });
    test.store.docs.set(SOURCE_PATH, { uid: UID, schoolId: 'pu', sourceKey: SOURCE });
    expect((await test.request()).status).toBe(200);
    expect(test.mint.mock.calls[0][0]).toBe(UID);
  });

  it('does not let a second nuni owner claim the same TronClass identity', async () => {
    const first = setup();
    expect((await first.request()).status).toBe(200);
    const claimed = first.store.docs.get(SOURCE_PATH);
    expect(claimed).toEqual({ uid: UID, schoolId: 'pu', sourceKey: SOURCE, platformOwnerKey: OWNER });
    const second = setup({ ownerKey: 'platform:pa_other' });
    second.store.docs.set(SOURCE_PATH, { ...claimed });
    second.store.docs.set(IDENTITY_PATH, { ...first.store.docs.get(IDENTITY_PATH) });
    const response = await second.request();
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: 'TRONCLASS_CAMPUS_ACCOUNT_CONFLICT' });
    expect(second.mint).not.toHaveBeenCalled();
    expect(second.store.docs.get(SOURCE_PATH)).toEqual(claimed);
    expect(second.store.docs.has(`_tronClassSchoolGrants/${hash('platform:pa_other')}`)).toBe(false);
  });

  it.each(['platform-first', 'firebase-first'])('keeps independent school login and canonical platform ownership separate: %s', async order => {
    const platform = setup();
    const firebase = setup({ ownerKey: `firebase:${UID}`, provider: 'firebase', store: platform.store });
    const first = order === 'platform-first' ? platform : firebase;
    const second = order === 'platform-first' ? firebase : platform;
    expect((await first.request()).status).toBe(200);
    expect((await second.request()).status).toBe(200);
    expect((await first.request()).status).toBe(200);
    expect(platform.store.docs.get(IDENTITY_PATH)).toEqual({ uid: UID, schoolId: 'pu', sourceKey: SOURCE, platformOwnerKey: OWNER });
    expect(platform.store.docs.get(SOURCE_PATH)).toEqual(platform.store.docs.get(IDENTITY_PATH));
    expect(firebase.verifyOwner).not.toHaveBeenCalled();
    expect(platform.verifyOwner).toHaveBeenCalled();
    expect([...platform.store.docs.keys()].filter(path => path.startsWith('users/'))).toEqual([`users/${UID}`]);
    expect(platform.store.docs.get(`_tronClassSchoolGrants/${hash(`firebase:${UID}`)}`)?.ownerKey).toBe(`firebase:${UID}`);
    expect(platform.store.docs.get(GRANT_PATH)?.ownerKey).toBe(OWNER);
  });

  it.each([undefined, OWNER, `firebase:${UID}`])('upgrades consistent historical mappings only after canonical proof (%s)', async legacyOwner => {
    const test = setup();
    const row = { uid: UID, schoolId: 'pu', sourceKey: SOURCE, ...(legacyOwner ? { ownerKey: legacyOwner } : {}) };
    test.store.docs.set(IDENTITY_PATH, row); test.store.docs.set(SOURCE_PATH, row);
    test.verifyOwner.mockImplementation(async () => {
      if (test.verifyOwner.mock.calls.length === 1) expect(test.store.docs.get(SOURCE_PATH)).toEqual(row);
    });
    expect((await test.request()).status).toBe(200);
    expect(test.store.docs.get(SOURCE_PATH)).toEqual({ uid: UID, schoolId: 'pu', sourceKey: SOURCE, platformOwnerKey: OWNER });
  });

  it.each([
    { ownerKey: 'platform:pa_00000000-0000-4000-8000-000000000002' },
    { platformOwnerKey: 'platform:pa_00000000-0000-4000-8000-000000000002' },
    { ownerKey: 'firebase:pu-another-person' }, { ownerKey: null }, { platformOwnerKey: null },
    { ownerKey: 123 }, { platformOwnerKey: 'invalid' },
  ])('preserves conflicting or malformed history for explicit reconciliation (%o)', async owner => {
    const test = setup();
    const row = { uid: UID, schoolId: 'pu', sourceKey: SOURCE, ...owner };
    test.store.docs.set(SOURCE_PATH, row);
    expect((await test.request()).status).toBe(409);
    expect(test.store.docs.get(SOURCE_PATH)).toEqual(row);
    expect(test.store.docs.has(GRANT_PATH)).toBe(false);
    expect(test.mint).not.toHaveBeenCalled();
  });

  it('does not have an independent Firebase login convert an unverified legacy platform owner into canonical proof', async () => {
    const test = setup({ ownerKey: `firebase:${UID}`, provider: 'firebase' });
    const row = { uid: UID, schoolId: 'pu', sourceKey: SOURCE, ownerKey: OWNER };
    test.store.docs.set(SOURCE_PATH, row);
    expect((await test.request()).status).toBe(200);
    expect(test.store.docs.get(SOURCE_PATH)).toEqual(row);
    expect(test.store.docs.get(IDENTITY_PATH)).toEqual(row);
    expect(test.verifyOwner).not.toHaveBeenCalled();
  });

  it.each([401, 403, 409, 503])('does not grant authority when the canonical owner lookup rejects (%s)', async status => {
    const test = setup();
    test.store.docs.set(SOURCE_PATH, { uid: UID, schoolId: 'pu', sourceKey: SOURCE });
    const before = [...test.store.docs];
    test.verifyOwner.mockRejectedValue(new NuniError(status, 'TRONCLASS_AUTH_UNAVAILABLE'));
    expect((await test.request()).status).toBe(status);
    expect([...test.store.docs]).toEqual(before);
    expect(test.mint).not.toHaveBeenCalled();
  });

  it('does not deliver a token when canonical ownership is revoked during signing', async () => {
    const test = setup();
    test.verifyOwner.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new NuniError(409, 'TRONCLASS_CAMPUS_ACCOUNT_CONFLICT'));
    const response = await test.request();
    expect(response.status).toBe(409);
    expect(test.mint).toHaveBeenCalledOnce();
    expect(test.verifyOwner).toHaveBeenCalledTimes(2);
    expect(await response.text()).not.toContain('fixture-custom-token');
    expect(test.store.docs.get(GRANT_PATH)?.state).toBe('revoked');
    expect(test.store.docs.get(`users/${UID}`)?.tronClassSchoolGrants).not.toHaveProperty(GRANT);
    expect(test.store.docs.get(`schools/pu/members/${UID}`)?.tronClassSchoolGrants).not.toHaveProperty(GRANT);
  });

  it('invalidates previously issued v2 claims when the current renewal discovers a canonical revocation', async () => {
    const test = setup();
    expect((await test.request()).status).toBe(200);
    const oldClaims = readTronClassSchoolSessionClaims({ ...test.mint.mock.calls[0][1], uid: UID, firebase: { sign_in_provider: 'custom' } })!;
    expect(isTronClassSchoolSessionGrantCurrent(oldClaims, test.store.docs.get(GRANT_PATH), test.store.docs.get(BINDING_PATH), NOW + 1)).toBe(true);
    test.verifyOwner.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new NuniError(401, 'SIGN_IN_REQUIRED'));
    test.mint.mockImplementationOnce(async () => {
      for (const path of [`users/${UID}`, `schools/pu/members/${UID}`]) {
        const profile = test.store.docs.get(path)!;
        profile.tronClassSchoolGrants = { ...profile.tronClassSchoolGrants as object, unrelated: { ownerKey: `firebase:${UID}` } };
      }
      return 'never-deliver';
    });
    expect((await test.request()).status).toBe(401);
    expect(isTronClassSchoolSessionGrantCurrent(oldClaims, test.store.docs.get(GRANT_PATH), test.store.docs.get(BINDING_PATH), NOW + 1)).toBe(false);
    expect(test.store.docs.get(`users/${UID}`)?.tronClassSchoolGrants).toEqual({ unrelated: { ownerKey: `firebase:${UID}` } });
    expect(test.store.docs.get(`schools/pu/members/${UID}`)?.tronClassSchoolGrants).toEqual({ unrelated: { ownerKey: `firebase:${UID}` } });
    expect(test.store.docs.get(SOURCE_PATH)?.platformOwnerKey).toBe(OWNER);
  });

  it.each([401, 403, 409])('revokes the observed earlier issuance when the initial authority read rejects (%s)', async status => {
    const test = setup();
    expect((await test.request()).status).toBe(200);
    const previous = readTronClassSchoolSessionClaims({ ...test.mint.mock.calls[0][1], uid: UID, firebase: { sign_in_provider: 'custom' } })!;
    test.verifyOwner.mockRejectedValueOnce(new NuniError(status, 'TRONCLASS_CAMPUS_ACCOUNT_CONFLICT'));
    expect((await test.request()).status).toBe(status);
    expect(test.mint).toHaveBeenCalledOnce();
    expect(isTronClassSchoolSessionGrantCurrent(previous, test.store.docs.get(GRANT_PATH), test.store.docs.get(BINDING_PATH), NOW + 1)).toBe(false);
    expect(test.store.docs.get(`users/${UID}`)?.tronClassSchoolGrants).not.toHaveProperty(GRANT);
  });

  it('does not let a late rejected request revoke a newer independently verified issuance', async () => {
    const test = setup();
    let release!: () => void;
    let signing!: () => void;
    const paused = new Promise<void>(resolve => { release = resolve; });
    const ready = new Promise<void>(resolve => { signing = resolve; });
    test.mint.mockImplementationOnce(async () => { signing(); await paused; return 'older-never-deliver'; });
    test.verifyOwner.mockImplementation(async () => {
      if (test.verifyOwner.mock.calls.length === 4) throw new NuniError(401, 'SIGN_IN_REQUIRED');
    });
    const older = test.request();
    await ready;
    const olderId = test.store.docs.get(GRANT_PATH)?.issuanceId;
    expect((await test.request()).status).toBe(200);
    const newerId = test.store.docs.get(GRANT_PATH)?.issuanceId;
    expect(newerId).not.toBe(olderId);
    release();
    const rejected = await older;
    expect(rejected.status).toBe(401);
    expect(await rejected.text()).not.toContain('older-never-deliver');
    expect(test.store.docs.get(GRANT_PATH)).toMatchObject({ state: 'active', issuanceId: newerId });
    const claims = readTronClassSchoolSessionClaims({ ...test.mint.mock.calls[1][1], uid: UID, firebase: { sign_in_provider: 'custom' } })!;
    expect(isTronClassSchoolSessionGrantCurrent(claims, test.store.docs.get(GRANT_PATH), test.store.docs.get(BINDING_PATH), NOW + 1)).toBe(true);
    expect((test.store.docs.get(`users/${UID}`)?.tronClassSchoolGrants as Record<string, Record<string, unknown>>)[GRANT].issuanceId).toBe(newerId);
  });

  it('does not erase a valid existing session on a temporary authority service failure', async () => {
    const test = setup();
    expect((await test.request()).status).toBe(200);
    const previous = readTronClassSchoolSessionClaims({ ...test.mint.mock.calls[0][1], uid: UID, firebase: { sign_in_provider: 'custom' } })!;
    test.verifyOwner.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new NuniError(503, 'TRONCLASS_AUTH_UNAVAILABLE'));
    expect((await test.request()).status).toBe(503);
    expect(isTronClassSchoolSessionGrantCurrent(previous, test.store.docs.get(GRANT_PATH), test.store.docs.get(BINDING_PATH), NOW + 1)).toBe(true);
  });

  it('starts a new verified lifetime instead of inheriting an unverified historical grant', async () => {
    const test = setup();
    test.store.docs.set(GRANT_PATH, {
      uid: UID, ownerKey: OWNER, sourceUserId: 44, state: 'active', bindingRevision: REVISION,
      verifiedAt: new Date(NOW + 30_000), expiresAt: new Date(NOW + 30_000 + TRONCLASS_SCHOOL_IDENTITY_LIFETIME_MS),
    });
    expect((await test.request()).status).toBe(200);
    expect(test.store.docs.get(GRANT_PATH)).toMatchObject({ authorityVersion: '2', verifiedAt: new Date(NOW), expiresAt: new Date(NOW + TRONCLASS_SCHOOL_IDENTITY_LIFETIME_MS) });
  });

  it('does not silently replace an unrelated Firebase account', async () => {
    const test = setup({ ownerKey: 'firebase:google-user', provider: 'firebase' });
    const response = await test.request();
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: 'TRONCLASS_CAMPUS_ACCOUNT_CONFLICT' });
    expect(test.mint).not.toHaveBeenCalled();
    expect(test.store.docs.get(`users/${UID}`)).toEqual(LEGACY_ACCOUNT);
  });

  it('keeps a verified teacher as teacher and never issues a student-card claim', async () => {
    const test = setup();
    test.bound.account = 'Professor.Wang@pu.edu.tw';
    test.store.docs.get(BINDING_PATH)!.account = test.bound.account;
    // An older teacher account found by the number TronClass names for this user.
    test.store.docs.set('users/pu-t-professor.wang', { schoolId: 'pu' });
    test.verifyIdentity.mockResolvedValue({ ...test.identity, account: 'professor.wang', role: 'teacher', studentId: null,
      schoolNumber: 'professor.wang' });
    const response = await test.request();
    expect(response.status).toBe(200);
    expect(test.mint.mock.calls[0][0]).toBe('pu-t-professor.wang');
    expect(test.mint.mock.calls[0][1]).toMatchObject({ role: 'teacher', schoolId: 'pu' });
    expect(test.mint.mock.calls[0][1]).not.toHaveProperty('campusCardStudentId');
    expect(test.store.docs.get('schools/pu/members/pu-t-professor.wang')?.role).toBe('member');
  });

  it('reports an already verified account with unknown role without granting student membership', async () => {
    const test = setup();
    test.verifyIdentity.mockResolvedValue({ ...test.identity, role: 'unknown', studentId: null });
    const response = await test.request();
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', schoolVerified: true });
    expect(test.mint).not.toHaveBeenCalled();
    expect(test.store.docs.size).toBe(2);
  });

  it('preserves the school editor permission while keeping the verified student identity', async () => {
    const test = setup();
    test.store.docs.set(`schools/pu/members/${UID}`, { status: 'active', role: 'editor' });
    const response = await test.request();
    expect(response.status).toBe(200);
    expect(test.mint.mock.calls[0][1].role).toBe('student');
    expect(test.mint.mock.calls[0][1].campusCardStudentId).toBe('410000001');
    expect(test.store.docs.get(`schools/pu/members/${UID}`)?.role).toBe('editor');
  });

  it.each(['deleted', 'disabled', 'suspended', 'inactive'])('does not reactivate an unavailable user: %s', async status => {
    const test = setup();
    test.store.docs.set(`users/${UID}`, { status });
    const response = await test.request();
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: 'ACCOUNT_UNAVAILABLE' });
    expect(test.store.docs.get(`users/${UID}`)).toEqual({ status });
    expect(test.store.docs.has(GRANT_PATH)).toBe(false);
    expect(test.mint).not.toHaveBeenCalled();
  });

  it.each(['disabled', 'suspended', 'inactive'])('does not reactivate an unavailable membership: %s', async status => {
    const test = setup();
    test.store.docs.set(`schools/pu/members/${UID}`, { status });
    const response = await test.request();
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ error: 'SCHOOL_MEMBERSHIP_UNAVAILABLE' });
    expect(test.store.docs.has(GRANT_PATH)).toBe(false);
    expect(test.store.docs.has(IDENTITY_PATH)).toBe(false);
    expect(test.mint).not.toHaveBeenCalled();
  });

  it.each([
    [IDENTITY_PATH, { uid: UID, schoolId: 'pu', sourceKey: 'different-source' }],
    [SOURCE_PATH, { uid: UID, schoolId: 'pu', sourceKey: 'different-source' }],
    [SOURCE_PATH, { uid: 42, schoolId: 'pu', sourceKey: SOURCE }],
    [GRANT_PATH, { uid: 'pu-another-person', ownerKey: OWNER, sourceUserId: 44 }],
    [GRANT_PATH, { uid: UID, ownerKey: 'platform:pa_other', sourceUserId: 44 }],
    [GRANT_PATH, { uid: UID, ownerKey: OWNER, sourceUserId: 99 }],
  ] as const)('never overwrites conflicting identity ownership (%s, %o)', async (path, row) => {
    const test = setup();
    test.store.docs.set(path, row);
    const response = await test.request();
    expect(response.status).toBe(409);
    expect(test.store.docs.get(path)).toEqual(row);
    expect(test.store.docs.get(`users/${UID}`)).toEqual(LEGACY_ACCOUNT);
    expect(test.mint).not.toHaveBeenCalled();
  });

  it.each([
    null, [], {}, { expectedRevision: null }, { expectedRevision: 'bad' },
    { expectedRevision: REVISION, uid: UID }, { expectedRevision: REVISION, role: 'student' },
    { expectedRevision: REVISION, studentId: '410000001' }, { expectedRevision: REVISION, ownerKey: OWNER },
    { expectedRevision: REVISION, password: 'not-accepted' },
  ])('rejects client-supplied authority or malformed inputs: %o', async input => {
    const test = setup();
    expect((await test.request(input)).status).toBe(422);
    expect(test.requireBinding).not.toHaveBeenCalled();
    expect(test.mint).not.toHaveBeenCalled();
  });

  it('does not write any profile if the school proof names another source subject', async () => {
    const test = setup();
    test.verifyIdentity.mockResolvedValue({ ...test.identity, subject: '55' });
    expect((await test.request()).status).toBe(502);
    expect(test.store.docs.size).toBe(2);
    expect(test.mint).not.toHaveBeenCalled();
  });

  it('does not write any profile if the actor changes while the school reply is pending', async () => {
    const test = setup();
    test.authenticate.mockResolvedValueOnce({ ownerKey: OWNER, provider: 'platform' })
      .mockResolvedValue({ ownerKey: 'platform:pa_other', provider: 'platform' });
    expect((await test.request()).status).toBe(409);
    expect(test.store.docs.size).toBe(2);
    expect(test.mint).not.toHaveBeenCalled();
  });

  it('checks the binding again inside the profile transaction, even after the preceding read passed', async () => {
    const test = setup();
    test.assertCurrent.mockImplementationOnce(async () => {
      test.store.docs.set(BINDING_PATH, { ...test.store.docs.get(BINDING_PATH), state: 'disconnected', revision: 'b'.repeat(32) });
    });
    expect((await test.request()).status).toBe(409);
    expect(test.store.docs.has(GRANT_PATH)).toBe(false);
    expect(test.store.docs.get(`users/${UID}`)).toEqual(LEGACY_ACCOUNT);
    expect(test.mint).not.toHaveBeenCalled();
  });

  it('does not deliver a token when the connection is removed during signing', async () => {
    const test = setup();
    test.mint.mockImplementation(async () => {
      test.store.docs.set(BINDING_PATH, { ...test.store.docs.get(BINDING_PATH), state: 'disconnected', revision: 'b'.repeat(32) });
      return 'do-not-deliver';
    });
    const response = await test.request();
    expect(response.status).toBe(409);
    expect(await response.text()).not.toContain('do-not-deliver');
  });

  it('does not deliver a token when the platform session disappears during signing', async () => {
    const test = setup();
    test.authenticate.mockResolvedValueOnce({ ownerKey: OWNER, provider: 'platform' })
      .mockResolvedValueOnce({ ownerKey: OWNER, provider: 'platform' })
      .mockRejectedValueOnce(new NuniError(401, 'SIGN_IN_REQUIRED'));
    const response = await test.request();
    expect(response.status).toBe(401);
    expect(await response.text()).not.toContain('fixture-custom-token');
  });

  it('leaves no membership, mapping or grant after a transaction commit fails', async () => {
    const test = setup();
    test.store.failNextCommit();
    expect((await test.request()).status).toBe(503);
    expect(test.store.docs.size).toBe(2);
    expect(test.mint).not.toHaveBeenCalled();
  });

  it.each(['before', 'profile', 'mint'])('cancels %s without delivering a usable token', async phase => {
    const test = setup();
    const abort = new AbortController();
    if (phase === 'before') abort.abort();
    if (phase === 'profile') test.verifyIdentity.mockImplementation(async () => { abort.abort(); return test.identity; });
    if (phase === 'mint') test.mint.mockImplementation(async () => { abort.abort(); return 'do-not-deliver'; });
    const response = await test.request(undefined, abort.signal);
    expect(response.status).toBe(499);
    expect(await response.text()).not.toContain('do-not-deliver');
    if (phase !== 'mint') expect(test.store.docs.has(GRANT_PATH)).toBe(false);
  });

  it('stops a cancelled exchange after authentication before charging the rate limit or reading the binding', async () => {
    const test = setup();
    const abort = new AbortController();
    test.authenticate.mockImplementationOnce(async () => {
      abort.abort();
      return { ownerKey: OWNER, provider: 'platform' };
    });
    const response = await test.request(undefined, abort.signal);
    expect(response.status).toBe(499);
    expect(await response.json()).toEqual({ error: 'CAMPUS_LOGIN_CANCELLED' });
    expect(test.dependencies.rateLimit).not.toHaveBeenCalled();
    expect(test.requireBinding).not.toHaveBeenCalled();
    expect(test.store.docs.has(GRANT_PATH)).toBe(false);
  });

  it('does not recheck or rotate a binding after the platform owner read is cancelled', async () => {
    const test = setup();
    const abort = new AbortController();
    test.verifyIdentity.mockResolvedValue({ ...test.identity, updatedCookies: { session: 'rotated-fixture' } });
    test.verifyOwner.mockImplementationOnce(async () => { abort.abort(); });
    const response = await test.request(undefined, abort.signal);
    expect(response.status).toBe(499);
    expect(test.assertCurrent).not.toHaveBeenCalled();
    expect(test.refreshCookies).not.toHaveBeenCalled();
    expect(test.mint).not.toHaveBeenCalled();
    expect(test.store.docs.has(GRANT_PATH)).toBe(false);
  });

  it('never persists a late cookie rotation when the binding recheck completes after cancellation', async () => {
    const test = setup();
    const abort = new AbortController();
    test.verifyIdentity.mockResolvedValue({ ...test.identity, updatedCookies: { session: 'rotated-fixture' } });
    test.assertCurrent.mockImplementationOnce(async () => { abort.abort(); });
    const response = await test.request(undefined, abort.signal);
    expect(response.status).toBe(499);
    expect(await response.json()).toEqual({ error: 'CAMPUS_LOGIN_CANCELLED' });
    expect(test.refreshCookies).not.toHaveBeenCalled();
    expect(test.mint).not.toHaveBeenCalled();
    expect(test.store.docs.has(GRANT_PATH)).toBe(false);
  });

  it('does not reauthenticate or deliver a token after cancellation during the final binding recheck', async () => {
    const test = setup();
    const abort = new AbortController();
    test.assertCurrent.mockImplementationOnce(async () => {}).mockImplementationOnce(async () => {})
      .mockImplementationOnce(async () => { abort.abort(); });
    const response = await test.request(undefined, abort.signal);
    expect(response.status).toBe(499);
    expect(await response.json()).toEqual({ error: 'CAMPUS_LOGIN_CANCELLED' });
    expect(test.mint).toHaveBeenCalledTimes(1);
    expect(test.authenticate).toHaveBeenCalledTimes(2);
    expect(test.verifyOwner).toHaveBeenCalledTimes(1);
  });

  it('never exposes raw school credentials or thrown error text', async () => {
    const test = setup();
    test.verifyIdentity.mockRejectedValue(new Error('password=private; cookie=server-only-cookie'));
    const response = await test.request();
    expect(response.status).toBe(503);
    expect(await response.json()).toEqual({ error: 'TRONCLASS_AUTH_UNAVAILABLE' });
    expect(test.store.docs.size).toBe(2);
  });

  it('matches TronClass courses after the response with the verified session, and never blocks sign-in on it', async () => {
    const test = setup();
    const scheduled: Array<() => Promise<void>> = [];
    const matchCourses = vi.fn<CourseMatcher>(async () => { throw new Error('cookie=server-only-cookie'); });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    Object.assign(test.dependencies, { matchCourses, afterResponse: (task: () => Promise<void>) => { scheduled.push(task); } });
    const response = await test.request();
    expect(response.status).toBe(200);
    expect(matchCourses).not.toHaveBeenCalled();
    expect(scheduled).toHaveLength(1);
    await scheduled[0]();
    expect(matchCourses).toHaveBeenCalledWith({
      bound: test.bound, uid: UID, grantId: expect.any(String), issuanceId: expect.any(String), signal: expect.any(AbortSignal),
    });
    // The background sync carries the exact grant this sign-in issued, so a later
    // reconnect or revoke makes it stale instead of letting it write.
    const { grantId, issuanceId } = matchCourses.mock.calls[0][0];
    expect(test.store.docs.get(`_tronClassSchoolGrants/${grantId}`)).toMatchObject({ uid: UID, issuanceId, state: 'active' });
    expect(JSON.stringify(warn.mock.calls)).not.toContain('server-only-cookie');
  });

  it('matches courses with the rotated cookie jar the school exchange just verified', async () => {
    const test = setup();
    const scheduled: Array<() => Promise<void>> = [];
    const matchCourses = vi.fn<CourseMatcher>(async () => {});
    test.verifyIdentity.mockResolvedValue({ ...test.identity, updatedCookies: { session: 'rotated-cookie' } });
    Object.assign(test.dependencies, { matchCourses, afterResponse: (task: () => Promise<void>) => { scheduled.push(task); } });
    expect((await test.request()).status).toBe(200);
    await scheduled[0]();
    expect(matchCourses.mock.calls[0][0]).toMatchObject({ bound: { userId: 44, cookies: { session: 'rotated-cookie' } } });
  });

  it('does not match courses when sign-in is refused', async () => {
    const test = setup();
    const scheduled: Array<() => Promise<void>> = [];
    test.verifyIdentity.mockResolvedValue({ ...test.identity, role: 'unknown', studentId: null });
    Object.assign(test.dependencies, { matchCourses: vi.fn(), afterResponse: (task: () => Promise<void>) => { scheduled.push(task); } });
    expect((await test.request()).status).toBe(403);
    expect(scheduled).toHaveLength(0);
  });

  it('does not call the school when integration is disabled', async () => {
    const test = setup();
    vi.stubEnv('TRONCLASS_INTEGRATION_ENABLED', 'false');
    expect((await test.request()).status).toBe(503);
    expect(test.authenticate).not.toHaveBeenCalled();
    expect(test.verifyIdentity).not.toHaveBeenCalled();
  });

  it('returns 429 TRONCLASS_RATE_LIMITED with Retry-After and retryAfterMs', async () => {
    const test = setup();
    Object.assign(test.dependencies, {
      rateLimit: () => {
        throw Object.assign(new Error('Too many requests'), {
          code: 'resource-exhausted',
          details: { retryAfterMs: 45_000 },
        });
      },
    });
    const response = await test.request();
    expect(response.status).toBe(429);
    expect(response.headers.get('Retry-After')).toBe('45');
    expect(await response.json()).toEqual({ error: 'TRONCLASS_RATE_LIMITED', retryAfterMs: 45_000 });
    expect(test.requireBinding).not.toHaveBeenCalled();
    expect(test.mint).not.toHaveBeenCalled();
  });
});

describe('TronClass school session when the connection expires during the write', () => {
  const CONNECTION_EXPIRES_AT = NOW + 60_000;

  /** A clock the test moves, used for both the proof time and the commit-time check. */
  function controlledClock(test: ReturnType<typeof setup>) {
    return test.clock;
  }

  /** Runs the real store transaction and moves the clock when a document is read inside it. */
  function moveClockOnRead(test: ReturnType<typeof setup>, clock: { now: number }, path: string, to: number) {
    const runTransaction = test.store.db.runTransaction.bind(test.store.db);
    test.dependencies.db = {
      ...test.store.db,
      runTransaction: async callback => runTransaction(async tx => callback({
        ...tx,
        get: async (reference: { path: string }) => {
          const snapshot = await tx.get(reference);
          if (reference.path === path) clock.now = to;
          return snapshot;
        },
      })),
    };
  }

  /**
   * The identity transaction's first attempt loses its commit race: its writes are
   * discarded and the callback runs again. Other transactions run once as usual.
   */
  function retryOnce(test: ReturnType<typeof setup>, between: () => void) {
    const runTransaction = test.store.db.runTransaction.bind(test.store.db);
    let attempts = 0;
    let retried = false;
    test.dependencies.db = {
      ...test.store.db,
      runTransaction: async callback => {
        if (retried) return runTransaction(callback);
        let identityTransaction = false;
        await runTransaction(async tx => callback({
          ...tx, set: () => {}, update: () => {}, create: () => {},
          get: async (reference: { path: string }) => {
            if (reference.path === IDENTITY_PATH) { identityTransaction = true; attempts += 1; }
            return tx.get(reference);
          },
        }));
        if (!identityTransaction) return runTransaction(callback);
        retried = true;
        between();
        attempts += 1;
        return runTransaction(callback);
      },
    };
    return () => attempts;
  }

  async function expectNothingCommitted(test: ReturnType<typeof setup>, response: Response) {
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: 'TRONCLASS_RECONNECT_REQUIRED' });
    // Only the fixture's connection row and older account: no profile, membership, identity, source or grant.
    expect([...test.store.docs.keys()].sort()).toEqual([BINDING_PATH, `users/${UID}`].sort());
    expect(test.store.docs.get(`users/${UID}`)).toEqual(LEGACY_ACCOUNT);
    expect(test.mint).not.toHaveBeenCalled();
  }

  it.each([
    ['the connection itself is read', BINDING_PATH],
    ['the profile writer reads the account', `users/${UID}`],
    ['the profile writer reads the school membership', `schools/pu/members/${UID}`],
  ])('commits nothing when the connection expires while %s', async (_case, path) => {
    const test = setup();
    const clock = controlledClock(test);
    moveClockOnRead(test, clock, path, CONNECTION_EXPIRES_AT);
    await expectNothingCommitted(test, await test.request());
  });

  it('commits nothing when a retried attempt runs after the connection expired', async () => {
    const test = setup();
    const clock = controlledClock(test);
    const attempts = retryOnce(test, () => { clock.now = CONNECTION_EXPIRES_AT; });
    await expectNothingCommitted(test, await test.request());
    expect(attempts()).toBe(2);
  });

  it('keeps a retried attempt inside the connection lifetime, with the original proof window', async () => {
    const test = setup();
    const clock = controlledClock(test);
    const attempts = retryOnce(test, () => { clock.now = CONNECTION_EXPIRES_AT - 1; });
    const response = await test.request();
    expect(response.status).toBe(200);
    expect(attempts()).toBe(2);
    expect(await response.json()).toMatchObject({ verifiedAt: NOW, expiresAt: NOW + TRONCLASS_SCHOOL_IDENTITY_LIFETIME_MS });
    expect(test.store.docs.get(GRANT_PATH)).toMatchObject({
      state: 'active', verifiedAt: new Date(NOW), expiresAt: new Date(NOW + TRONCLASS_SCHOOL_IDENTITY_LIFETIME_MS),
    });
    expect(test.mint).toHaveBeenCalledTimes(1);
  });

  it('still commits one millisecond before expiry and never lengthens the proof from the later time', async () => {
    const test = setup();
    const clock = controlledClock(test);
    moveClockOnRead(test, clock, `schools/pu/members/${UID}`, CONNECTION_EXPIRES_AT - 1);
    const response = await test.request();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ verifiedAt: NOW, expiresAt: NOW + TRONCLASS_SCHOOL_IDENTITY_LIFETIME_MS });
    expect(test.store.docs.get(GRANT_PATH)).toMatchObject({ verifiedAt: new Date(NOW) });
    expect(test.store.docs.has(`users/${UID}`)).toBe(true);
    expect(test.store.docs.has(IDENTITY_PATH)).toBe(true);
    expect(test.store.docs.has(SOURCE_PATH)).toBe(true);
  });

  it('expires after commit, before mint -> no token / grant revoked', async () => {
    const test = setup();
    const clock = controlledClock(test);
    const original = test.assertCurrent.getMockImplementation()!;
    let checks = 0;
    test.assertCurrent.mockImplementation(async () => {
      checks += 1;
      if (checks === 2) clock.now = CONNECTION_EXPIRES_AT;
      return original();
    });
    const response = await test.request();
    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: 'TRONCLASS_RECONNECT_REQUIRED' });
    expect(test.mint).not.toHaveBeenCalled();
    expect(test.store.docs.get(GRANT_PATH)?.state).toBe('revoked');
    expect(test.store.docs.get(`users/${UID}`)?.tronClassSchoolGrants).not.toHaveProperty(GRANT);
    expect(test.store.docs.get(`schools/pu/members/${UID}`)?.tronClassSchoolGrants).not.toHaveProperty(GRANT);
  });

  it('does not treat an unusable clock as a still-valid connection', async () => {
    const test = setup();
    const clock = controlledClock(test);
    moveClockOnRead(test, clock, BINDING_PATH, Number.NaN);
    const response = await test.request();
    expect(response.status).toBe(503);
    expect(await response.json()).toMatchObject({ error: 'TRONCLASS_AUTH_UNAVAILABLE' });
    expect([...test.store.docs.keys()].sort()).toEqual([BINDING_PATH, `users/${UID}`].sort());
    expect(test.mint).not.toHaveBeenCalled();
  });
});

describe('which site account a TronClass login uses', () => {
  it('gives a first-time student the student number TronClass returns, the same account the student-number login uses', async () => {
    const test = setup({ firstLogin: true });
    test.verifyIdentity.mockResolvedValue({ ...test.identity, email: 's1098765@pu.edu.tw' });
    const response = await test.request();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ uid: UID, role: 'student' });
    expect(test.store.docs.get(SOURCE_PATH)).toEqual({ uid: UID, schoolId: 'pu', sourceKey: SOURCE, platformOwnerKey: OWNER });
    expect(test.store.docs.get(`users/${UID}`)).toMatchObject({
      email: 's1098765@pu.edu.tw', studentId: '410000001', role: 'student', schoolId: 'pu',
    });
    expect(test.store.docs.get(`schools/pu/members/${UID}`)).toMatchObject({ status: 'active', studentId: '410000001' });
    expect(test.mint).toHaveBeenLastCalledWith(UID, expect.objectContaining({ campusCardStudentId: '410000001' }));
    expect(test.store.docs.has('users/pu-tc-44')).toBe(false);

    // Later logins keep the same account.
    expect((await test.request()).status).toBe(200);
    expect(test.mint).toHaveBeenLastCalledWith(UID, expect.anything());
    expect(test.store.docs.has('users/pu-tc-44')).toBe(false);
  });

  it('uses the account a student-number login made first for the same student', async () => {
    const test = setup();
    test.store.docs.set(`users/${UID}`, { schoolId: 'pu', studentId: '410000001', role: 'student' });
    const response = await test.request();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ uid: UID });
    expect(test.store.docs.get(SOURCE_PATH)).toMatchObject({ uid: UID });
    expect(test.store.docs.has('users/pu-tc-44')).toBe(false);
  });

  it('keeps the account of someone who logged in with TronClass before, even under another spelling', async () => {
    const test = setup();
    const earlier = { uid: 'pu-1234567', schoolId: 'pu', sourceKey: SOURCE, platformOwnerKey: OWNER };
    test.store.docs.set(SOURCE_PATH, earlier);
    test.store.docs.set('_tronClassSchoolIdentities/pu-1234567', earlier);
    test.store.docs.set('users/pu-1234567', { schoolId: 'pu', studentId: '1234567' });
    const response = await test.request();
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({ uid: 'pu-1234567' });
    // The student number now comes from TronClass, not from how the account was typed back then.
    expect(test.mint).toHaveBeenCalledWith('pu-1234567', expect.objectContaining({ campusCardStudentId: '410000001' }));
    expect(test.store.docs.get(GRANT_PATH)).toMatchObject({ uid: 'pu-1234567', studentId: '410000001' });
    expect(test.store.docs.get(`users/${UID}`)).toEqual(LEGACY_ACCOUNT);
    expect(test.store.docs.has('users/pu-tc-44')).toBe(false);
  });

  it('decides the account without the typed account: another spelling reaches the same account', async () => {
    const test = setup();
    test.bound.account = '1098765';
    test.store.docs.get(BINDING_PATH)!.account = '1098765';
    test.verifyIdentity.mockResolvedValue({ ...test.identity, account: '1098765' });
    expect((await test.request()).status).toBe(200);
    expect(test.mint).toHaveBeenCalledWith(UID, expect.objectContaining({ campusCardStudentId: '410000001' }));
    expect(test.store.docs.has('users/pu-1098765')).toBe(false);
  });

  it('gives a first-time teacher the TronClass user id and keeps any earlier e-mail when TronClass gives none', async () => {
    const test = setup({ firstLogin: true });
    test.bound.account = 'Professor.Wang@pu.edu.tw';
    test.store.docs.get(BINDING_PATH)!.account = test.bound.account;
    test.verifyIdentity.mockResolvedValue({ ...test.identity, account: 'professor.wang', role: 'teacher', studentId: null,
      schoolNumber: null, email: null });
    expect((await test.request()).status).toBe(200);
    expect(test.mint.mock.calls[0][0]).toBe('pu-tc-44');
    expect(test.mint.mock.calls[0][1]).not.toHaveProperty('campusCardStudentId');
    expect(test.store.docs.get('users/pu-tc-44')).toMatchObject({ role: 'teacher' });
    expect(test.store.docs.get('users/pu-tc-44')).not.toHaveProperty('email');
    expect(test.store.docs.has('users/pu-t-professor.wang')).toBe(false);
  });

  it('does not sign in a student whose TronClass profile names no student number', async () => {
    const test = setup({ firstLogin: true });
    test.verifyIdentity.mockResolvedValue({ ...test.identity, studentId: null, schoolNumber: null });
    const response = await test.request();
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ error: 'CAMPUS_IDENTITY_UNVERIFIED' });
    expect([...test.store.docs.keys()]).toEqual([BINDING_PATH]);
    expect(test.mint).not.toHaveBeenCalled();
  });
});
