import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256 } from 'js-sha256';
import {
  canReadSchoolSession, hasAdmittedTronClassSchoolSession, parseTronClassSchoolSession, prepareSchoolSessionUser, readHiddenSchoolSessionUsers, readSchoolSessionPending,
  readVerifiedTronClassSchoolAccount, schoolSessionErrorMessage, subscribeVerifiedTronClassSchoolAccount,
  retryAfterMsFromFailure, TronClassSchoolSessionController, TronClassSchoolSessionError, type SchoolSessionScope, type SchoolSessionUser,
} from '@campus/shared/src/tronClassSchoolSession';

const revision = 'a'.repeat(32);
const expiresAt = Date.now() + 86_400_000;
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
}
function receipt(uid = 'school-a') {
  return { schoolId: 'pu', uid, role: 'student', customToken: `custom-token-for-${uid}-${'x'.repeat(30)}`,
    bindingRevision: revision, verifiedAt: Date.now(), expiresAt };
}
function user(uid = 'school-a', ownerKey: string | null = 'platform:a'): SchoolSessionUser {
  return { uid, getIdTokenResult: vi.fn(async () => ({ claims: ownerKey ? {
    schoolId: 'pu', schoolIdentitySource: 'tronclass', schoolIdentityAuthorityVersion: '2', tronClassOwnerKey: ownerKey,
    tronClassGrantId: sha256(ownerKey),
    bindingRevision: revision, role: 'student', schoolIdentityExpiresAt: String(expiresAt),
  } : {} })) };
}
const controllers: TronClassSchoolSessionController<SchoolSessionUser>[] = [];
afterEach(async () => {
  for (const controller of controllers.splice(0)) {
    controller.setScope(null);
    await controller.refresh(true);
    controller.dispose();
  }
  vi.useRealTimers();
});
function fixture(initial: SchoolSessionUser | null = null) {
  let current = initial;
  let owner = 'a';
  let loading = false;
  const changes = vi.fn();
  const signOut = vi.fn(async (target: SchoolSessionUser) => { if (current === target) current = null; });
  const signIn = vi.fn(async (token: string) => {
    const nextOwner = token.includes('school-b') ? 'b' : 'a';
    current = user(`school-${nextOwner}`, `platform:${nextOwner}`);
    return current;
  });
  const refresh = vi.fn(async () => {});
  const verifyExisting = vi.fn(async () => false);
  const controller = new TronClassSchoolSessionController({
    currentUser: () => current, signIn, signOut, refresh, verifyExisting, changed: changes,
  });
  controllers.push(controller);
  const scope = (name: string): SchoolSessionScope => ({
    key: `${name}:context`, ownerKey: `platform:${name}`, isCurrent: () => !loading && owner === name,
    status: vi.fn(async () => ({ connected: true, revision, account: `account-${name}`, expiresAt: new Date(Date.now() + 10_000).toISOString() })),
    exchange: vi.fn(async () => receipt(`school-${name}`)),
  });
  const copyScope = (base: SchoolSessionScope): SchoolSessionScope => ({
    key: base.key, ownerKey: base.ownerKey, isCurrent: base.isCurrent, status: base.status, exchange: base.exchange,
  });
  return { controller, scope, copyScope, changes, signOut, signIn, refresh, verifyExisting,
    current: () => current, setCurrent: (next: SchoolSessionUser | null) => { current = next; },
    setOwner: (next: string) => { owner = next; },
    setLoading: (next: boolean) => { loading = next; } };
}

describe('TronClass school session bridge', () => {
  it('prefers JSON retryAfterMs over the Retry-After header', () => {
    expect(retryAfterMsFromFailure({ retryAfterMs: 45_000 }, '10')).toBe(45_000);
    expect(retryAfterMsFromFailure({ error: 'TRONCLASS_RATE_LIMITED' }, '60')).toBe(60_000);
    expect(retryAfterMsFromFailure({}, null)).toBeUndefined();
  });

  it.each([
    ['86401', 86_401_000],
    ['99999', 99_999_000],
    ['60', 60_000],
    ['0', 0],
    ['-1', undefined],
    ['0x10', undefined],
    ['1e2', undefined],
    ['1.5', undefined],
    ['9007199254740992', undefined],
    ['', undefined],
    ['   ', undefined],
  ] as const)('parses Retry-After delay-seconds %j', (header, expected) => {
    expect(retryAfterMsFromFailure({}, header)).toBe(expected);
  });

  it('parses a legal HTTP-date Retry-After without treating delay-seconds as a date', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-13T19:00:00.000Z'));
    expect(retryAfterMsFromFailure({}, 'Sun, 13 Dec 2026 20:00:00 GMT')).toBe(3_600_000);
    expect(retryAfterMsFromFailure({}, '86401')).toBe(86_401_000);
  });

  it.each([
    ['TRONCLASS_RECONNECT_REQUIRED', '學校連線已到期，請重新連線 TronClass。'],
    ['TRONCLASS_BINDING_CHANGED', '學校連線已變更，請重新確認校園身分。'],
    ['IDENTITY_EVIDENCE_UNAVAILABLE', '暫時無法確認校園身分，請重新確認。'],
    ['CAMPUS_IDENTITY_UNVERIFIED', '暫時無法確認校園身分，請重新確認。'],
    ['CAMPUS_SCHOOL_IDENTITY_UNVERIFIED', '暫時無法確認校園身分，請重新確認。'],
  ])('maps %s to the intended school-session notice', (code, message) => {
    expect(schoolSessionErrorMessage(code)).toBe(message);
  });

  it('never admits a newly exchanged Firebase token with legacy authority metadata', async () => {
    const f = fixture();
    f.signIn.mockImplementationOnce(async () => {
      const issued = user();
      const original = await issued.getIdTokenResult();
      delete original.claims.schoolIdentityAuthorityVersion;
      issued.getIdTokenResult = async () => original;
      f.setCurrent(issued);
      return issued;
    });
    f.controller.setScope(f.scope('a'));
    await f.controller.refresh(true);
    expect(f.current()).toBeNull();
    expect(f.refresh).not.toHaveBeenCalled();
    expect(f.signOut).toHaveBeenCalledTimes(1);
    expect(f.changes).toHaveBeenLastCalledWith({ status: 'error', message: '暫時無法確認校園身分，請重新確認。' });
  });

  it('admits another open TronClass school only when the issued token names the same school', async () => {
    const f = fixture();
    const thuUser = (claimSchool: string) => {
      const issued = user();
      const base = issued.getIdTokenResult;
      issued.getIdTokenResult = async () => {
        const result = await base();
        return { claims: { ...result.claims, schoolId: claimSchool } };
      };
      return issued;
    };
    const scope = f.scope('a');
    vi.mocked(scope.exchange).mockImplementation(async () => ({ ...receipt(), schoolId: 'thu' }));
    f.signIn.mockImplementationOnce(async () => { const issued = thuUser('thu'); f.setCurrent(issued); return issued; });
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(f.current()?.uid).toBe('school-a');
    expect(f.changes).toHaveBeenLastCalledWith({ status: 'ready', message: '' });

    const other = fixture();
    const mismatched = other.scope('a');
    vi.mocked(mismatched.exchange).mockImplementation(async () => ({ ...receipt(), schoolId: 'thu' }));
    other.signIn.mockImplementationOnce(async () => { const issued = thuUser('pu'); other.setCurrent(issued); return issued; });
    other.controller.setScope(mismatched);
    await other.controller.refresh(true);
    expect(other.current()).toBeNull();
    expect(other.signOut).toHaveBeenCalledTimes(1);
  });

  it.each(['thu', 'ncut'])('accepts a server receipt from the open TronClass login school %s', schoolId => {
    expect(parseTronClassSchoolSession({ ...receipt(), schoolId }, revision).schoolId).toBe(schoolId);
  });

  it.each(['ntu', 'tw-pu', 'PU', '', null])('rejects a server receipt for a school outside the TronClass login list (%j)', schoolId => {
    expect(() => parseTronClassSchoolSession({ ...receipt(), schoolId }, revision)).toThrow();
  });

  it('restores the real school session and refreshes the existing profile once', async () => {
    const f = fixture();
    f.controller.setScope(f.scope('a'));
    await f.controller.refresh(true);
    expect(f.current()?.uid).toBe('school-a');
    expect(f.refresh).toHaveBeenCalledTimes(1);
    expect(f.changes).toHaveBeenLastCalledWith({ status: 'ready', message: '' });
    expect(readHiddenSchoolSessionUsers()).not.toContain('school-a');
    expect(hasAdmittedTronClassSchoolSession(f.current(), 'a:context')).toBe(true);
    expect(hasAdmittedTronClassSchoolSession(f.current(), 'b:context')).toBe(false);
    expect(hasAdmittedTronClassSchoolSession(f.current(), null)).toBe(false);
    await f.controller.refresh();
    expect(f.signIn).toHaveBeenCalledTimes(1);
  });

  it('discards an old exchange response after switching platform owners', async () => {
    const f = fixture();
    const late = deferred<unknown>();
    const a = f.scope('a');
    a.exchange = vi.fn(() => late.promise);
    f.controller.setScope(a);
    await vi.waitFor(() => expect(a.exchange).toHaveBeenCalled());
    f.setOwner('b');
    f.controller.setScope(f.scope('b'));
    await f.controller.refresh(true);
    late.resolve(receipt());
    await Promise.resolve();
    expect(f.current()?.uid).toBe('school-b');
    expect(f.signIn).toHaveBeenCalledTimes(1);
  });

  it('hides an in-flight Firebase exchange and cleans its late user before signing in B', async () => {
    const f = fixture();
    const late = deferred<SchoolSessionUser>();
    f.signIn.mockImplementationOnce(() => late.promise);
    f.controller.setScope(f.scope('a'));
    await vi.waitFor(() => expect(f.signIn).toHaveBeenCalledTimes(1));
    expect(readHiddenSchoolSessionUsers()).toContain('school-a');
    f.setOwner('b');
    f.controller.setScope(f.scope('b'));
    const a = user();
    f.setCurrent(a);
    late.resolve(a);
    await f.controller.refresh(true);
    expect(f.signOut).toHaveBeenCalledWith(a);
    expect(f.current()?.uid).toBe('school-b');
    expect(readHiddenSchoolSessionUsers()).not.toContain('school-a');
  });

  it('clears a restored derived session on platform logout', async () => {
    const initial = user();
    const f = fixture(initial);
    f.controller.setScope(null);
    await f.controller.refresh(true);
    expect(f.signOut).toHaveBeenCalledWith(initial);
    expect(f.current()).toBeNull();
  });

  it('keeps independent school login intact during platform logout', async () => {
    const initial = user('independent', null);
    expect(hasAdmittedTronClassSchoolSession(initial, 'a:context')).toBe(false);
    const f = fixture(initial);
    f.controller.setScope(null);
    await f.controller.refresh(true);
    expect(f.signOut).not.toHaveBeenCalled();
    expect(f.current()).toBe(initial);
  });

  it('does not replace another independent school account', async () => {
    const initial = user('independent', null);
    const f = fixture(initial);
    f.controller.setScope(f.scope('a'));
    await f.controller.refresh(true);
    expect(f.signIn).not.toHaveBeenCalled();
    expect(f.current()).toBe(initial);
    expect(f.changes.mock.lastCall?.[0].status).toBe('error');
  });

  it('clears only its derived session after an explicit disconnect', async () => {
    const f = fixture(user());
    const scope = f.scope('a');
    scope.status = vi.fn(async () => ({ connected: false, revision, account: null, expiresAt: null }));
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(f.current()).toBeNull();
    expect(scope.exchange).not.toHaveBeenCalled();
  });

  it('reuses a current school grant on startup even when the binding is still connected', async () => {
    const initial = user();
    const f = fixture(initial);
    f.verifyExisting.mockResolvedValue(true);
    const scope = f.scope('a');
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(f.verifyExisting).toHaveBeenCalledWith(initial);
    expect(scope.exchange).not.toHaveBeenCalled();
    expect(f.signIn).not.toHaveBeenCalled();
    expect(hasAdmittedTronClassSchoolSession(initial, scope.key)).toBe(true);
  });

  it('uses the school exchange when a connected binding cannot restore its grant', async () => {
    const f = fixture(user());
    f.verifyExisting.mockRejectedValue(new Error('Mirror unavailable'));
    const scope = f.scope('a');
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(scope.exchange).toHaveBeenCalledWith(revision, expect.any(AbortSignal));
    expect(hasAdmittedTronClassSchoolSession(f.current(), scope.key)).toBe(true);
  });

  it('retains a current campus grant when only the LMS cookie expires', async () => {
    const initial = user();
    const f = fixture(initial);
    f.verifyExisting.mockResolvedValue(true);
    const scope = f.scope('a');
    scope.status = vi.fn(async () => ({ connected: false, revision, account: 'account-a', expiresAt: new Date(Date.now() - 1).toISOString() }));
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(f.current()).toBe(initial);
    expect(f.signOut).not.toHaveBeenCalled();
    expect(scope.exchange).not.toHaveBeenCalled();
    expect(f.changes).toHaveBeenLastCalledWith({ status: 'ready', message: '' });
  });

  it.each([
    ['TRONCLASS_CAMPUS_ACCOUNT_CONFLICT', '這個學校身分與目前帳號的連結不一致，請重新確認帳號。'],
    ['ACCOUNT_UNAVAILABLE', '目前帳號無法使用校園功能。'],
    ['SCHOOL_MEMBERSHIP_UNAVAILABLE', '目前學校身分已停用，請聯絡校方管理員。'],
  ])(
    'clears only a derived school session after a deterministic authority rejection: %s', async (code, message) => {
      const initial = user();
      const f = fixture(initial);
      const scope = f.scope('a');
      scope.status = vi.fn(async () => { throw new TronClassSchoolSessionError(403, code, false); });
      f.controller.setScope(scope);
      await f.controller.refresh(true);
      expect(f.signOut).toHaveBeenCalledWith(initial);
      expect(f.current()).toBeNull();
      expect(scope.exchange).not.toHaveBeenCalled();
      expect(f.changes).toHaveBeenLastCalledWith({ status: 'error', message });
    },
  );

  it.each([
    [401, 'TRONCLASS_RECONNECT_REQUIRED', '學校連線已到期，請重新連線 TronClass。'],
    [409, 'TRONCLASS_BINDING_CHANGED', '學校連線已變更，請重新確認校園身分。'],
  ])('clears a derived school session when exchange returns %s %s', async (status, code, message) => {
    const initial = user();
    const f = fixture(initial);
    const scope = f.scope('a');
    scope.exchange = vi.fn(async () => { throw new TronClassSchoolSessionError(status, code, false); });
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(scope.exchange).toHaveBeenCalled();
    expect(f.signOut).toHaveBeenCalledWith(initial);
    expect(f.current()).toBeNull();
    expect(f.signIn).not.toHaveBeenCalled();
    expect(f.changes).toHaveBeenLastCalledWith({ status: 'error', message });
  });

  it.each([
    [502, 'IDENTITY_EVIDENCE_UNAVAILABLE', '暫時無法確認校園身分，請重新確認。'],
    [502, 'CAMPUS_IDENTITY_UNVERIFIED', '暫時無法確認校園身分，請重新確認。'],
  ])('does not mint when exchange returns %s %s', async (status, code, message) => {
    const initial = user();
    const f = fixture(initial);
    const scope = f.scope('a');
    scope.exchange = vi.fn(async () => { throw new TronClassSchoolSessionError(status, code, false); });
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(scope.exchange).toHaveBeenCalled();
    expect(f.signIn).not.toHaveBeenCalled();
    expect(f.changes).toHaveBeenLastCalledWith({ status: 'error', message });
  });

  it.each(['TRONCLASS_CAMPUS_ACCOUNT_CONFLICT', 'ACCOUNT_UNAVAILABLE', 'SCHOOL_MEMBERSHIP_UNAVAILABLE'])(
    'preserves an independently signed-in Firebase user when platform authority fails: %s', async code => {
      const initial = user('independent', null);
      const f = fixture(initial);
      const scope = f.scope('a');
      scope.status = vi.fn(async () => { throw new TronClassSchoolSessionError(403, code, false); });
      f.controller.setScope(scope);
      await f.controller.refresh(true);
      expect(f.signOut).not.toHaveBeenCalled();
      expect(f.current()).toBe(initial);
    },
  );

  it('keeps a derived Firebase login during a retryable authority outage', async () => {
    const initial = user();
    const f = fixture(initial);
    const scope = f.scope('a');
    scope.status = vi.fn(async () => { throw new TronClassSchoolSessionError(503, 'TRONCLASS_AUTH_UNAVAILABLE', false); });
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(f.signOut).not.toHaveBeenCalled();
    expect(f.current()).toBe(initial);
    expect(f.changes).toHaveBeenLastCalledWith(
      { status: 'error', message: '校園身分服務暫時無法使用，請稍後重新確認。' });
  });

  it('treats an unknown campus role as connected but unverified, without retrying automatically', async () => {
    const f = fixture(user());
    const scope = f.scope('a');
    scope.exchange = vi.fn(async () => { throw new TronClassSchoolSessionError(403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', true); });
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    await f.controller.refresh();
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    expect(f.current()).toBeNull();
    expect(f.changes.mock.lastCall?.[0].status).toBe('unverified');
    expect(readVerifiedTronClassSchoolAccount()).toEqual({
      schoolId: 'pu', scopeKey: 'a:context', ownerKey: 'platform:a', bindingRevision: revision,
      qualification: 'unconfirmed', expiresAt: expect.any(Number),
    });
    expect(f.signIn).not.toHaveBeenCalled();
    expect(hasAdmittedTronClassSchoolSession(f.current(), 'a:context')).toBe(false);
  });

  it.each([
    [403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', undefined, '校方尚未提供學生或教師身分，請重新確認。'],
    [403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', false, '校方尚未提供學生或教師身分，請重新確認。'],
    [403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', 'true', '校方尚未提供學生或教師身分，請重新確認。'],
    [502, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', true, '校方尚未提供學生或教師身分，請重新確認。'],
    [403, 'TRONCLASS_RECONNECT_REQUIRED', true, '學校連線已到期，請重新連線 TronClass。'],
  ])('does not claim a verified school account from incomplete proof (%s, %s, %s)', async (status, code, verified, message) => {
    const f = fixture(user());
    const scope = f.scope('a');
    scope.exchange = vi.fn(async () => { throw new TronClassSchoolSessionError(status, code, verified); });
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(readVerifiedTronClassSchoolAccount()).toBeNull();
    expect(f.changes).toHaveBeenLastCalledWith({ status: 'error', message });
    expect(f.current()).toBeNull();
    expect(f.signIn).not.toHaveBeenCalled();
  });

  it('does not accept a generic error carrying an unverified role as a verified account', async () => {
    const f = fixture();
    const scope = f.scope('a');
    scope.exchange = vi.fn(async () => { throw Object.assign(new Error(), {
      status: 403, code: 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', schoolVerified: true,
    }); });
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(readVerifiedTronClassSchoolAccount()).toBeNull();
    expect(f.changes.mock.lastCall?.[0].status).toBe('error');
  });

  it.each([null, 'not-a-date', new Date(0).toISOString()])('requires a reliable future binding expiry (%s)', async expiry => {
    const f = fixture();
    const scope = f.scope('a');
    scope.status = vi.fn(async () => ({ connected: true, revision, account: 'account-a', expiresAt: expiry }));
    scope.exchange = vi.fn(async () => { throw new TronClassSchoolSessionError(403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', true); });
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(readVerifiedTronClassSchoolAccount()).toBeNull();
    expect(f.changes.mock.lastCall?.[0].status).not.toBe('unverified');
  });

  it.each(['pause', 'logout', 'connection', 'refresh', 'dispose'])('synchronously clears verified account display and notice on %s', async event => {
    const f = fixture();
    const scope = f.scope('a');
    scope.exchange = vi.fn(async () => { throw new TronClassSchoolSessionError(403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', true); });
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(readVerifiedTronClassSchoolAccount()).not.toBeNull();
    scope.status = vi.fn(async () => ({ connected: false, revision: null, account: null, expiresAt: null }));
    if (event === 'pause') f.controller.setScope(undefined);
    if (event === 'logout') f.controller.setScope(null);
    if (event === 'connection') f.controller.connectionChanged();
    if (event === 'refresh') void f.controller.refresh(true);
    if (event === 'dispose') f.controller.dispose();
    expect(readVerifiedTronClassSchoolAccount()).toBeNull();
    // A manual retry reports progress synchronously; the other events clear to idle.
    expect(f.changes).toHaveBeenLastCalledWith(event === 'refresh'
      ? { status: 'syncing', message: '正在同步校園身分…' }
      : { status: 'idle', message: '' });
    await f.controller.refresh();
  });

  it('does not republish a late role proof after the binding revision changes', async () => {
    const f = fixture();
    const late = deferred<unknown>();
    const scope = f.scope('a');
    scope.exchange = vi.fn(async () => {
      await late.promise;
      throw new TronClassSchoolSessionError(403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', true);
    });
    f.controller.setScope(scope);
    await vi.waitFor(() => expect(scope.exchange).toHaveBeenCalledTimes(1));
    scope.status = vi.fn(async () => ({ connected: false, revision: 'b'.repeat(32), account: null, expiresAt: null }));
    f.controller.connectionChanged('b'.repeat(32));
    await f.controller.refresh(true);
    late.resolve(null);
    await Promise.resolve();
    await Promise.resolve();
    expect(readVerifiedTronClassSchoolAccount()).toBeNull();
    expect(f.changes.mock.lastCall?.[0].status).toBe('idle');
    expect(f.signIn).not.toHaveBeenCalled();
  });

  it.each(['owner', 'context'])('ignores late proof after its %s is replaced', async kind => {
    const f = fixture();
    const late = deferred<unknown>();
    const a = f.scope('a');
    a.exchange = vi.fn(async () => {
      await late.promise;
      throw new TronClassSchoolSessionError(403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', true);
    });
    f.controller.setScope(a);
    await vi.waitFor(() => expect(a.exchange).toHaveBeenCalled());
    const replacement = f.scope(kind === 'owner' ? 'b' : 'a');
    if (kind === 'owner') f.setOwner('b');
    else replacement.key = 'a:replacement';
    replacement.exchange = vi.fn(async () => { throw new TronClassSchoolSessionError(403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', true); });
    f.controller.setScope(replacement);
    expect(readVerifiedTronClassSchoolAccount()).toBeNull();
    await f.controller.refresh(true);
    const snapshot = readVerifiedTronClassSchoolAccount();
    expect(snapshot?.scopeKey).toBe(replacement.key);
    late.resolve(null);
    await Promise.resolve();
    await Promise.resolve();
    expect(readVerifiedTronClassSchoolAccount()).toBe(snapshot);
  });

  it('does not let an older controller cleanup remove a replacement controller display', async () => {
    const first = fixture();
    const firstScope = first.scope('a');
    firstScope.exchange = vi.fn(async () => { throw new TronClassSchoolSessionError(403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', true); });
    first.controller.setScope(firstScope);
    await first.controller.refresh(true);
    const second = fixture();
    const secondScope = second.scope('a');
    secondScope.exchange = firstScope.exchange;
    second.controller.setScope(secondScope);
    await second.controller.refresh(true);
    const snapshot = readVerifiedTronClassSchoolAccount();
    first.controller.dispose();
    expect(readVerifiedTronClassSchoolAccount()).toBe(snapshot);
    expect(snapshot).not.toBeNull();
  });

  it.each(['pause', 'logout', 'connection', 'dispose'])('cannot publish a stale notice when a snapshot listener triggers %s', async event => {
    vi.useFakeTimers();
    const f = fixture();
    const scope = f.scope('a');
    scope.exchange = vi.fn(async () => { throw new TronClassSchoolSessionError(403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', true); });
    const unsubscribe = subscribeVerifiedTronClassSchoolAccount(() => {
      if (!readVerifiedTronClassSchoolAccount()) return;
      scope.status = vi.fn(async () => ({ connected: false, revision: null, account: null, expiresAt: null }));
      if (event === 'pause') f.controller.setScope(undefined);
      if (event === 'logout') f.controller.setScope(null);
      if (event === 'connection') f.controller.connectionChanged(null);
      if (event === 'dispose') f.controller.dispose();
    });
    try {
      f.controller.setScope(scope);
      await f.controller.refresh(true);
      await f.controller.refresh();
      expect(readVerifiedTronClassSchoolAccount()).toBeNull();
      expect(f.changes.mock.calls.some(([state]) => state.status === 'unverified')).toBe(false);
      expect(vi.getTimerCount()).toBe(0);
      expect(f.signIn).not.toHaveBeenCalled();
    } finally { unsubscribe(); }
  });

  it('rejects account display proof that arrives after its binding expires', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const scope = f.scope('a');
    const pending = deferred<unknown>();
    const started = deferred<void>();
    scope.exchange = vi.fn(async () => {
      started.resolve();
      await pending.promise;
      throw new TronClassSchoolSessionError(403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', true);
    });
    f.controller.setScope(scope);
    await started.promise;
    await vi.advanceTimersByTimeAsync(10_001);
    pending.resolve(null);
    await f.controller.refresh(true);
    expect(readVerifiedTronClassSchoolAccount()).toBeNull();
    expect(f.changes).toHaveBeenLastCalledWith(
      { status: 'error', message: '校方尚未提供學生或教師身分，請重新確認。' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([5_000, 100 * 365 * 86_400_000])('expires account display and notice without retrying (%s ms binding)', async bindingLifetime => {
    vi.useFakeTimers();
    const f = fixture();
    const scope = f.scope('a');
    const start = Date.now();
    scope.status = vi.fn(async () => ({ connected: true, revision, account: 'account-a', expiresAt: new Date(start + bindingLifetime).toISOString() }));
    scope.exchange = vi.fn(async () => { throw new TronClassSchoolSessionError(403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', true); });
    const notify = vi.fn();
    const unsubscribe = subscribeVerifiedTronClassSchoolAccount(notify);
    try {
      f.controller.setScope(scope);
      await f.controller.refresh(true);
      const lifetime = Math.min(bindingLifetime, 600_000);
      expect(readVerifiedTronClassSchoolAccount()?.expiresAt).toBe(start + lifetime);
      await vi.advanceTimersByTimeAsync(lifetime - 1);
      expect(readVerifiedTronClassSchoolAccount()).not.toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      expect(readVerifiedTronClassSchoolAccount()).toBeNull();
      expect(f.changes).toHaveBeenLastCalledWith({ status: 'idle', message: '' });
      expect(scope.exchange).toHaveBeenCalledTimes(1);
      expect(notify).toHaveBeenCalledTimes(2);
      expect(f.signIn).not.toHaveBeenCalled();
    } finally { unsubscribe(); }
  });

  it('offers a manual retry after a transient failure and does not loop', async () => {
    const f = fixture();
    const scope = f.scope('a');
    scope.exchange = vi.fn().mockRejectedValueOnce(new Error('503')).mockResolvedValue(receipt());
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    await f.controller.refresh();
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    await f.controller.refresh(true);
    expect(scope.exchange).toHaveBeenCalledTimes(2);
    expect(f.current()?.uid).toBe('school-a');
  });

  it('rejects a server receipt for another binding revision', () => {
    expect(() => parseTronClassSchoolSession({ ...receipt(), bindingRevision: 'b'.repeat(32) }, revision)).toThrow();
  });

  it('preserves an existing server-authorized admin role in the response', () => {
    expect(parseTronClassSchoolSession({ ...receipt(), role: 'admin' }, revision).role).toBe('admin');
  });

  it('admits a restored derived user only after checking the active owner and a live grant', async () => {
    const initial = user();
    await prepareSchoolSessionUser(initial, () => true);
    expect(readHiddenSchoolSessionUsers()).toContain(initial.uid);
    expect(canReadSchoolSession(initial, 'a:context')).toBe(false);
    const f = fixture(initial);
    f.verifyExisting.mockResolvedValue(true);
    const scope = f.scope('a');
    scope.status = vi.fn(async () => ({ connected: false, revision: null, account: null, expiresAt: null }));
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(f.verifyExisting).toHaveBeenCalledWith(initial);
    expect(f.current()).toBe(initial);
    expect(canReadSchoolSession(initial, 'a:context')).toBe(true);
    // The first render in B must already be hidden, before controller effects.
    expect(canReadSchoolSession(initial, 'b:context')).toBe(false);
    expect(canReadSchoolSession(initial, null)).toBe(false);
    expect(readHiddenSchoolSessionUsers()).not.toContain(initial.uid);
  });

  it('does not admit a partial bridge marker as an independent school login', async () => {
    const initial = { uid: 'partial', getIdTokenResult: async () => ({ claims: { bindingRevision: revision } }) };
    await prepareSchoolSessionUser(initial, () => true);
    expect(canReadSchoolSession(initial, 'a:context')).toBe(false);
    const f = fixture(initial);
    f.controller.setScope(null);
    await f.controller.refresh(true);
    expect(f.current()).toBeNull();
  });

  it('ignores stale admission claims after Firebase changes users', async () => {
    const late = deferred<{ claims: Record<string, unknown> }>();
    const initial = { uid: 'late-admission', getIdTokenResult: () => late.promise };
    const preparation = prepareSchoolSessionUser(initial, () => false);
    late.resolve({ claims: { schoolIdentitySource: 'tronclass' } });
    await preparation;
    expect(readHiddenSchoolSessionUsers()).not.toContain(initial.uid);
  });

  it('preserves an independent login for the same school account after platform logout', async () => {
    const initial = user('school-a', null);
    const f = fixture(initial);
    f.controller.setScope(f.scope('a'));
    await f.controller.refresh(true);
    expect(f.signIn).not.toHaveBeenCalled();
    f.controller.setScope(null);
    await f.controller.refresh(true);
    expect(f.current()).toBe(initial);
    expect(f.signOut).not.toHaveBeenCalled();
  });

  it.each(['grant', 'expiry'])('rejects a signed token whose %s does not match the receipt', async field => {
    const f = fixture();
    f.signIn.mockImplementationOnce(async () => {
      const base = await user().getIdTokenResult();
      const initial = { uid: 'school-a', getIdTokenResult: async () => ({ claims: {
        ...base.claims,
        ...(field === 'grant' ? { tronClassGrantId: 'f'.repeat(64) } : { schoolIdentityExpiresAt: String(expiresAt + 1) }),
      } }) };
      f.setCurrent(initial);
      return initial;
    });
    f.controller.setScope(f.scope('a'));
    await f.controller.refresh(true);
    expect(f.current()).toBeNull();
    expect(f.refresh).not.toHaveBeenCalled();
    expect(f.changes.mock.lastCall?.[0].status).toBe('error');
  });

  it('keeps school gates loading while the first token exchange is unresolved', async () => {
    const f = fixture();
    const late = deferred<unknown>();
    const scope = f.scope('a');
    scope.exchange = vi.fn(() => late.promise);
    f.controller.setScope(scope);
    await vi.waitFor(() => expect(scope.exchange).toHaveBeenCalled());
    expect(readSchoolSessionPending()).toBe(true);
    late.resolve(receipt());
    await f.controller.refresh(true);
    expect(readSchoolSessionPending()).toBe(false);
  });

  it('retries a transient failure automatically with backoff and then recovers', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const scope = f.scope('a');
    scope.exchange = vi.fn()
      .mockRejectedValueOnce(new TronClassSchoolSessionError(503, 'TRONCLASS_AUTH_UNAVAILABLE', false))
      .mockRejectedValueOnce(new TronClassSchoolSessionError(429, 'TRONCLASS_RATE_LIMITED', false))
      .mockResolvedValue(receipt());
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    expect(f.changes).toHaveBeenLastCalledWith(
      { status: 'error', message: '校園身分服務暫時無法使用，請稍後重新確認。' });
    await vi.advanceTimersByTimeAsync(4_999);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(scope.exchange).toHaveBeenCalledTimes(2);
    expect(f.changes).toHaveBeenLastCalledWith(
      { status: 'error', message: '確認校園身分的請求太頻繁，請稍後再試。' });
    // A 429 without Retry-After still waits out the 60s limiter window, not the 15s backoff.
    await vi.advanceTimersByTimeAsync(59_999);
    expect(scope.exchange).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(1);
    expect(scope.exchange).toHaveBeenCalledTimes(3);
    expect(f.current()?.uid).toBe('school-a');
    expect(f.changes).toHaveBeenLastCalledWith({ status: 'ready', message: '' });
    // Only the grant-expiry timer remains; the retry schedule is done.
    expect(vi.getTimerCount()).toBe(1);
  });

  it('does not warn a platform-only account with no binding when status fails', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const scope = f.scope('a');
    scope.status = vi.fn()
      .mockRejectedValueOnce(new TronClassSchoolSessionError(503, 'TRONCLASS_AUTH_UNAVAILABLE', false))
      .mockResolvedValue({ connected: false, revision: null, account: null, expiresAt: null });
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(f.changes.mock.calls.some(([state]) => state.status === 'error')).toBe(false);
    expect(f.changes).toHaveBeenLastCalledWith({ status: 'idle', message: '' });
    // The silent retry still notices the (absent) binding without exchanging.
    await vi.advanceTimersByTimeAsync(5_000);
    expect(scope.status).toHaveBeenCalledTimes(2);
    expect(scope.exchange).not.toHaveBeenCalled();
    expect(f.changes.mock.calls.some(([state]) => state.status === 'error')).toBe(false);
  });

  it('shows syncing when a manual retry joins an in-flight check', async () => {
    const f = fixture();
    const late = deferred<unknown>();
    const scope = f.scope('a');
    scope.exchange = vi.fn(() => late.promise);
    f.controller.setScope(scope);
    await vi.waitFor(() => expect(scope.exchange).toHaveBeenCalledTimes(1));
    const joined = f.controller.refresh(true);
    expect(f.changes).toHaveBeenLastCalledWith(
      { status: 'syncing', message: '正在同步校園身分…' });
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    late.resolve(receipt());
    await joined;
    expect(f.changes).toHaveBeenLastCalledWith({ status: 'ready', message: '' });
  });

  it('discards a late grant check when the platform changes owners', async () => {
    const f = fixture(user());
    const late = deferred<boolean>();
    f.verifyExisting.mockImplementationOnce(() => late.promise);
    const scope = f.scope('a');
    scope.status = vi.fn(async () => ({ connected: false, revision: null, account: null, expiresAt: null }));
    f.controller.setScope(scope);
    await vi.waitFor(() => expect(f.verifyExisting).toHaveBeenCalled());
    f.setOwner('b');
    f.controller.setScope(f.scope('b'));
    await f.controller.refresh(true);
    const next = f.current()!;
    late.resolve(true);
    await Promise.resolve();
    expect(f.current()).toBe(next);
    expect(canReadSchoolSession(next, 'b:context')).toBe(true);
  });

  it('does not start a new exchange after a same-key platform loading flicker', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const scope = f.scope('a');
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    f.controller.setScope(undefined);
    f.controller.setScope(scope);
    f.controller.setScope(undefined);
    f.controller.setScope(scope);
    await vi.advanceTimersByTimeAsync(1);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    expect(readSchoolSessionPending()).toBe(false);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
  });

  it('clears school-session pending after a same-key flicker, including after a 429', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const scope = f.scope('a');
    scope.exchange = vi.fn(async () => {
      throw new TronClassSchoolSessionError(429, 'TRONCLASS_RATE_LIMITED', false, 60_000);
    });
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(readSchoolSessionPending()).toBe(false);
    f.controller.setScope(undefined);
    f.controller.setScope(scope);
    f.controller.setScope(undefined);
    f.controller.setScope(scope);
    expect(readSchoolSessionPending()).toBe(false);
    expect(f.current()).toBeNull();
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    expect(readSchoolSessionPending()).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(scope.exchange).toHaveBeenCalledTimes(2);
    expect(readSchoolSessionPending()).toBe(false);
  });

  it('still auto-retries after a rate-limit timer fires while the platform scope is paused', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const scope = f.scope('a');
    scope.exchange = vi.fn()
      .mockRejectedValueOnce(new TronClassSchoolSessionError(429, 'TRONCLASS_RATE_LIMITED', false, 10_000))
      .mockResolvedValue(receipt());
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    f.controller.setScope(undefined);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    f.controller.setScope(scope);
    await vi.advanceTimersByTimeAsync(1);
    expect(scope.exchange).toHaveBeenCalledTimes(2);
    expect(f.current()?.uid).toBe('school-a');
    expect(readSchoolSessionPending()).toBe(false);
  });

  it('reuses an in-flight exchange when connectionChanged reports the same binding revision', async () => {
    const f = fixture();
    const late = deferred<unknown>();
    const scope = f.scope('a');
    scope.exchange = vi.fn(() => late.promise);
    f.controller.setScope(scope);
    await vi.waitFor(() => expect(scope.exchange).toHaveBeenCalledTimes(1));
    f.controller.connectionChanged(revision);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    late.resolve(receipt());
    await f.controller.refresh();
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    expect(f.current()?.uid).toBe('school-a');
  });

  it('does not reuse an in-flight exchange when connectionChanged omits the revision', async () => {
    const f = fixture();
    const late = deferred<unknown>();
    const scope = f.scope('a');
    scope.exchange = vi.fn(() => late.promise);
    f.controller.setScope(scope);
    await vi.waitFor(() => expect(scope.exchange).toHaveBeenCalledTimes(1));
    f.controller.connectionChanged();
    await vi.waitFor(() => expect(scope.exchange).toHaveBeenCalledTimes(2));
    late.resolve(receipt());
    await f.controller.refresh();
    expect(f.signIn).toHaveBeenCalledTimes(1);
    expect(f.current()?.uid).toBe('school-a');
  });

  it('does not reuse an in-flight check when the binding revision is not known yet', async () => {
    const f = fixture();
    const lateStatus = deferred<{ connected: boolean; revision: string | null; account: string | null; expiresAt: string | null }>();
    const scope = f.scope('a');
    const connected = { connected: true, revision, account: 'account-a', expiresAt: new Date(Date.now() + 10_000).toISOString() };
    scope.status = vi.fn()
      .mockImplementationOnce(() => lateStatus.promise)
      .mockResolvedValue(connected);
    f.controller.setScope(scope);
    await vi.waitFor(() => expect(scope.status).toHaveBeenCalledTimes(1));
    f.controller.connectionChanged(revision);
    await vi.waitFor(() => expect(scope.status).toHaveBeenCalledTimes(2));
    lateStatus.resolve(connected);
    await f.controller.refresh();
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    expect(f.current()?.uid).toBe('school-a');
  });

  it('withdraws an in-flight exchange when connectionChanged reports a disconnect', async () => {
    const f = fixture();
    const late = deferred<unknown>();
    const scope = f.scope('a');
    scope.exchange = vi.fn(() => late.promise);
    f.controller.setScope(scope);
    await vi.waitFor(() => expect(scope.exchange).toHaveBeenCalledTimes(1));
    f.controller.connectionChanged(null);
    await vi.waitFor(() => expect(scope.exchange).toHaveBeenCalledTimes(2));
    late.resolve(receipt());
    await f.controller.refresh();
    expect(f.signIn).toHaveBeenCalledTimes(1);
    expect(f.current()?.uid).toBe('school-a');
  });

  it('does not sign in a receipt that arrives after an unknown connection event', async () => {
    const f = fixture();
    const lateExchange = deferred<unknown>();
    const lateSignIn = deferred<SchoolSessionUser>();
    const scope = f.scope('a');
    scope.exchange = vi.fn(() => lateExchange.promise);
    f.signIn.mockImplementation(async () => {
      const issued = await lateSignIn.promise;
      f.setCurrent(issued);
      return issued;
    });
    f.controller.setScope(scope);
    await vi.waitFor(() => expect(scope.exchange).toHaveBeenCalledTimes(1));
    lateExchange.resolve(receipt());
    await vi.waitFor(() => expect(f.signIn).toHaveBeenCalledTimes(1));
    f.controller.connectionChanged();
    lateSignIn.resolve(user());
    await Promise.resolve();
    await Promise.resolve();
    expect(f.signOut).toHaveBeenCalled();
    expect(f.current()).toBeNull();
    await f.controller.refresh();
    expect(scope.exchange).toHaveBeenCalledTimes(2);
    expect(f.current()?.uid).toBe('school-a');
  });

  it('does not sign in a receipt after the binding revision changes during exchange', async () => {
    const f = fixture();
    const late = deferred<unknown>();
    const scope = f.scope('a');
    const nextRevision = 'b'.repeat(32);
    scope.exchange = vi.fn(() => late.promise);
    f.controller.setScope(scope);
    await vi.waitFor(() => expect(scope.exchange).toHaveBeenCalledTimes(1));
    scope.status = vi.fn(async () => ({
      connected: true, revision: nextRevision, account: 'account-a', expiresAt: new Date(Date.now() + 10_000).toISOString(),
    }));
    scope.exchange = vi.fn(async () => ({ ...receipt(), bindingRevision: nextRevision }));
    f.signIn.mockImplementation(async (token: string) => {
      const issued = user();
      issued.getIdTokenResult = vi.fn(async () => ({ claims: {
        schoolId: 'pu', schoolIdentitySource: 'tronclass', schoolIdentityAuthorityVersion: '2',
        tronClassOwnerKey: 'platform:a', tronClassGrantId: sha256('platform:a'),
        bindingRevision: nextRevision, role: 'student', schoolIdentityExpiresAt: String(expiresAt),
      } }));
      f.setCurrent(issued);
      expect(token).toContain('school-a');
      return issued;
    });
    f.controller.connectionChanged(nextRevision);
    late.resolve(receipt());
    await f.controller.refresh();
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    expect(f.current()?.uid).toBe('school-a');
  });

  it('keeps Retry-After after an unknown connection event and does not send immediately', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const scope = f.scope('a');
    scope.exchange = vi.fn()
      .mockRejectedValueOnce(new TronClassSchoolSessionError(429, 'TRONCLASS_RATE_LIMITED', false, 60_000))
      .mockResolvedValue(receipt());
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    f.controller.connectionChanged();
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    expect(readSchoolSessionPending()).toBe(false);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(scope.exchange).toHaveBeenCalledTimes(2);
    expect(f.current()?.uid).toBe('school-a');
  });

  it('does not auto-retry TRONCLASS_RATE_LIMITED before Retry-After, even on the 5s schedule', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const scope = f.scope('a');
    scope.exchange = vi.fn(async () => {
      throw new TronClassSchoolSessionError(429, 'TRONCLASS_RATE_LIMITED', false, 60_000);
    });
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(54_999);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(scope.exchange).toHaveBeenCalledTimes(2);
  });

  it('does not auto-retry TRONCLASS_LOGIN_RATE_LIMITED inside its window, but a manual retry still runs', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const scope = f.scope('a');
    scope.exchange = vi.fn()
      .mockRejectedValueOnce(new TronClassSchoolSessionError(429, 'TRONCLASS_LOGIN_RATE_LIMITED', false, 15 * 60_000))
      .mockResolvedValue(receipt());
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    f.controller.setScope(undefined);
    f.controller.setScope(scope);
    expect(readSchoolSessionPending()).toBe(false);
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    await f.controller.refresh(true);
    expect(scope.exchange).toHaveBeenCalledTimes(2);
    expect(f.current()?.uid).toBe('school-a');
  });

  it('keeps a rate-limit retry when the timer fires while platform loading makes isCurrent false', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const scope = f.scope('a');
    scope.exchange = vi.fn()
      .mockRejectedValueOnce(new TronClassSchoolSessionError(429, 'TRONCLASS_RATE_LIMITED', false, 10_000))
      .mockResolvedValue(receipt());
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    f.setLoading(true);
    f.controller.setScope(undefined);
    expect(scope.isCurrent()).toBe(false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    f.setLoading(false);
    f.controller.setScope(f.copyScope(scope));
    await vi.advanceTimersByTimeAsync(1);
    expect(scope.exchange).toHaveBeenCalledTimes(2);
    expect(f.current()?.uid).toBe('school-a');
    expect(readSchoolSessionPending()).toBe(false);
  });

  it('keeps a rate-limit retry after restoring a new scope object with the same key', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const scope = f.scope('a');
    scope.exchange = vi.fn()
      .mockRejectedValueOnce(new TronClassSchoolSessionError(429, 'TRONCLASS_RATE_LIMITED', false, 10_000))
      .mockResolvedValue(receipt());
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    f.setLoading(true);
    f.controller.setScope(undefined);
    f.setLoading(false);
    const restored = f.copyScope(scope);
    expect(restored).not.toBe(scope);
    expect(restored.key).toBe(scope.key);
    f.controller.setScope(restored);
    expect(readSchoolSessionPending()).toBe(false);
    await vi.advanceTimersByTimeAsync(9_999);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(scope.exchange).toHaveBeenCalledTimes(2);
    expect(f.current()?.uid).toBe('school-a');
  });

  it('does not shorten a 180s Retry-After to the 120s local retry cap', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const scope = f.scope('a');
    scope.exchange = vi.fn()
      .mockRejectedValueOnce(new TronClassSchoolSessionError(429, 'TRONCLASS_RATE_LIMITED', false, 180_000))
      .mockResolvedValue(receipt());
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(120_000);
    await f.controller.refresh();
    f.controller.connectionChanged(revision);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(59_999);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(scope.exchange).toHaveBeenCalledTimes(2);
    expect(f.current()?.uid).toBe('school-a');
  });

  it('honours Retry-After on HTTP 429 even when the body code is REQUEST_FAILED', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const scope = f.scope('a');
    scope.exchange = vi.fn()
      .mockRejectedValueOnce(new TronClassSchoolSessionError(429, 'REQUEST_FAILED', false, 60_000))
      .mockResolvedValue(receipt());
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(54_999);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(scope.exchange).toHaveBeenCalledTimes(2);
    expect(f.current()?.uid).toBe('school-a');
  });

  it('keeps a server Retry-After after the auto-retry budget is spent so visibility cannot skip it', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const scope = f.scope('a');
    scope.exchange = vi.fn()
      .mockRejectedValueOnce(new TronClassSchoolSessionError(503, 'TRONCLASS_AUTH_UNAVAILABLE', false))
      .mockRejectedValueOnce(new TronClassSchoolSessionError(503, 'TRONCLASS_AUTH_UNAVAILABLE', false))
      .mockRejectedValueOnce(new TronClassSchoolSessionError(503, 'TRONCLASS_AUTH_UNAVAILABLE', false))
      .mockRejectedValueOnce(new TronClassSchoolSessionError(503, 'TRONCLASS_AUTH_UNAVAILABLE', false))
      .mockRejectedValueOnce(new TronClassSchoolSessionError(429, 'TRONCLASS_RATE_LIMITED', false, 60_000))
      .mockResolvedValue(receipt());
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(scope.exchange).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(15_000);
    expect(scope.exchange).toHaveBeenCalledTimes(3);
    await vi.advanceTimersByTimeAsync(45_000);
    expect(scope.exchange).toHaveBeenCalledTimes(4);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(scope.exchange).toHaveBeenCalledTimes(5);
    await f.controller.refresh();
    f.controller.connectionChanged(revision);
    expect(scope.exchange).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(59_999);
    await f.controller.refresh();
    f.controller.connectionChanged(revision);
    expect(scope.exchange).toHaveBeenCalledTimes(5);
    await vi.advanceTimersByTimeAsync(1);
    await f.controller.refresh();
    expect(scope.exchange).toHaveBeenCalledTimes(6);
    expect(f.current()?.uid).toBe('school-a');
  });

  function liveReceipt(uid = 'school-a') {
    const now = Date.now();
    return { ...receipt(uid), verifiedAt: now, expiresAt: now + 86_400_000 };
  }
  function liveSignIn(f: ReturnType<typeof fixture>) {
    f.signIn.mockImplementation(async (token: string) => {
      const nextOwner = token.includes('school-b') ? 'b' : 'a';
      const issued = user(`school-${nextOwner}`, `platform:${nextOwner}`);
      issued.getIdTokenResult = vi.fn(async () => ({ claims: {
        schoolId: 'pu', schoolIdentitySource: 'tronclass', schoolIdentityAuthorityVersion: '2',
        tronClassOwnerKey: `platform:${nextOwner}`,
        tronClassGrantId: sha256(`platform:${nextOwner}`),
        bindingRevision: revision, role: 'student',
        schoolIdentityExpiresAt: String(Date.now() + 86_400_000),
      } }));
      f.setCurrent(issued);
      return issued;
    });
  }

  it('chains a 30-day Retry-After across setTimeout 32-bit chunks without shortening it', async () => {
    vi.useFakeTimers();
    const month = 30 * 86_400_000;
    const f = fixture();
    liveSignIn(f);
    const scope = f.scope('a');
    scope.exchange = vi.fn()
      .mockRejectedValueOnce(new TronClassSchoolSessionError(429, 'TRONCLASS_RATE_LIMITED', false, month))
      .mockImplementation(async () => liveReceipt());
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(2_147_483_647);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    await f.controller.refresh();
    f.controller.connectionChanged(revision);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(month - 2_147_483_647 - 1);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(scope.exchange).toHaveBeenCalledTimes(2);
    expect(f.current()?.uid).toBe('school-a');
  });

  it('cancels a long Retry-After timer when the platform owner changes', async () => {
    vi.useFakeTimers();
    const month = 30 * 86_400_000;
    const f = fixture();
    liveSignIn(f);
    const a = f.scope('a');
    a.exchange = vi.fn()
      .mockRejectedValueOnce(new TronClassSchoolSessionError(429, 'TRONCLASS_RATE_LIMITED', false, month))
      .mockImplementation(async () => liveReceipt());
    f.controller.setScope(a);
    await f.controller.refresh(true);
    expect(a.exchange).toHaveBeenCalledTimes(1);
    f.setOwner('b');
    const b = f.scope('b');
    b.exchange = vi.fn().mockImplementation(async () => liveReceipt('school-b'));
    f.controller.setScope(b);
    await f.controller.refresh(true);
    expect(b.exchange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(month);
    expect(a.exchange).toHaveBeenCalledTimes(1);
    expect(f.current()?.uid).toBe('school-b');
  });

  it('does not auto-refresh before Retry-After, including visibility refresh', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const scope = f.scope('a');
    scope.exchange = vi.fn()
      .mockRejectedValueOnce(new TronClassSchoolSessionError(429, 'TRONCLASS_RATE_LIMITED', false, 120_000))
      .mockResolvedValue(receipt());
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(61_000);
    await f.controller.refresh();
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    f.controller.setScope(undefined);
    f.controller.setScope(f.copyScope(scope));
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(58_999);
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(scope.exchange).toHaveBeenCalledTimes(2);
    expect(f.current()?.uid).toBe('school-a');
  });
});
