import { afterEach, describe, expect, it, vi } from 'vitest';
import { sha256 } from 'js-sha256';
import {
  canReadSchoolSession, hasAdmittedTronClassSchoolSession, parseTronClassSchoolSession, prepareSchoolSessionUser, readHiddenSchoolSessionUsers, readSchoolSessionPending,
  TronClassSchoolSessionController, type SchoolSessionScope, type SchoolSessionUser,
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
    schoolId: 'pu', schoolIdentitySource: 'tronclass', tronClassOwnerKey: ownerKey,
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
});
function fixture(initial: SchoolSessionUser | null = null) {
  let current = initial;
  let owner = 'a';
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
    key: `${name}:context`, ownerKey: `platform:${name}`, isCurrent: () => owner === name,
    status: vi.fn(async () => ({ connected: true, revision, account: `account-${name}`, expiresAt: new Date(Date.now() + 10_000).toISOString() })),
    exchange: vi.fn(async () => receipt(`school-${name}`)),
  });
  return { controller, scope, changes, signOut, signIn, refresh, verifyExisting,
    current: () => current, setCurrent: (next: SchoolSessionUser | null) => { current = next; },
    setOwner: (next: string) => { owner = next; } };
}

describe('TronClass school session bridge', () => {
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

  it('treats an unknown campus role as connected but unverified, without retrying automatically', async () => {
    const f = fixture(user());
    const scope = f.scope('a');
    scope.exchange = vi.fn(async () => { throw Object.assign(new Error(), { code: 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED' }); });
    f.controller.setScope(scope);
    await f.controller.refresh(true);
    await f.controller.refresh();
    expect(scope.exchange).toHaveBeenCalledTimes(1);
    expect(f.current()).toBeNull();
    expect(f.changes.mock.lastCall?.[0].status).toBe('unverified');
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
});
