// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { NuniError } from '@campus/shared/src/nuni';
import { sealCookie, SESSION_COOKIE, sessionContext } from '../nuni/server';
import { authenticateTronClassActor, type TronClassIntegrationAuthDependencies } from './tronClassIntegrationAuth';

const session = { sessionHandle: `ps_${'a'.repeat(43)}`, expiresAt: Date.now() + 3600_000 };
const principal = { authenticated: true, platformAccountId: 'pa_12345678-1234-1234-1234-123456789abc', isPlatformOperator: false };

function request(mode: 'web' | 'platform' | 'firebase' = 'web', method = 'POST', signal?: AbortSignal) {
  return new NextRequest('https://nuni.tw/api/tronclass/binding', {
    method, signal, headers: {
      Origin: 'https://nuni.tw', 'Sec-Fetch-Site': 'same-origin',
      ...(mode === 'web' ? { Cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, session)}`, 'X-Campus-Session': sessionContext(session) } : {}),
      ...(mode === 'platform' ? { Authorization: `Platform ${session.sessionHandle}` } : {}),
      ...(mode === 'firebase' ? { Authorization: 'Bearer firebase-token' } : {}),
    },
  });
}

function setup() {
  const verifyPlatformSession = vi.fn().mockResolvedValue(principal);
  const verifyIdToken = vi.fn().mockResolvedValue({ uid: 'pu-410123456' });
  const get = vi.fn().mockResolvedValue({ exists: true, data: () => ({ status: 'active' }) });
  const doc = vi.fn(() => ({ get }));
  const getAdmin = vi.fn(async () => ({ verifyIdToken, db: { doc } }));
  return { verifyPlatformSession, verifyIdToken, get, doc, getAdmin,
    dependencies: { verifyPlatformSession, getAdmin } satisfies TronClassIntegrationAuthDependencies };
}

beforeEach(() => {
  vi.stubEnv('WEB_PUBLIC_ORIGIN', 'https://nuni.tw');
  vi.stubEnv('BFF_SESSION_SECRET', 'tronclass-auth-test-only-secret-at-least-thirty-two');
});
afterEach(() => vi.unstubAllEnvs());

describe('TronClass actor resolution', () => {
  it.each(['web', 'platform'] as const)('accepts verified platform %s sessions without Firebase or school membership', async (mode) => {
    const { dependencies, verifyPlatformSession, getAdmin } = setup();
    expect(await authenticateTronClassActor(request(mode), dependencies)).toEqual({ ownerKey: `platform:${principal.platformAccountId}`, provider: 'platform' });
    expect(verifyPlatformSession).toHaveBeenCalledWith(expect.objectContaining({ sessionHandle: session.sessionHandle }));
    expect(getAdmin).not.toHaveBeenCalled();
  });

  it('uses Firebase revoked-token verification without requiring pu custom claims', async () => {
    const { dependencies, verifyIdToken, verifyPlatformSession, doc } = setup();
    expect(await authenticateTronClassActor(request('firebase'), dependencies)).toEqual({ ownerKey: 'firebase:pu-410123456', provider: 'firebase' });
    expect(verifyIdToken).toHaveBeenCalledWith('firebase-token', true);
    expect(doc).toHaveBeenCalledWith('users/pu-410123456');
    expect(verifyPlatformSession).not.toHaveBeenCalled();
  });

  it.each(['unavailable', 'initialization failure'] as const)('fails closed when Firebase Admin is %s without falling back to a browser session', async reason => {
    const { dependencies, verifyPlatformSession, verifyIdToken, doc } = setup();
    const req = request('web');
    req.headers.set('Authorization', 'Bearer firebase-token');
    const getAdmin = vi.fn(async () => {
      if (reason === 'initialization failure') throw new Error('private initialization detail');
      return null;
    });
    await expect(authenticateTronClassActor(req, { ...dependencies, getAdmin })).rejects.toMatchObject({
      status: 503, code: 'TRONCLASS_AUTH_UNAVAILABLE', message: 'TRONCLASS_AUTH_UNAVAILABLE',
    });
    expect(getAdmin).toHaveBeenCalledTimes(1);
    expect(verifyPlatformSession).not.toHaveBeenCalled();
    expect(verifyIdToken).not.toHaveBeenCalled();
    expect(doc).not.toHaveBeenCalled();
  });

  it('does not promote a platform-derived school token into an independent Firebase owner', async () => {
    const { dependencies, verifyIdToken, doc, verifyPlatformSession } = setup();
    verifyIdToken.mockResolvedValue({
      uid: 'pu-410123456', schoolId: 'pu', role: 'student', campusCardStudentId: '410123456',
      schoolIdentitySource: 'tronclass', schoolIdentityAuthorityVersion: '2',
      tronClassOwnerKey: `platform:${principal.platformAccountId}`, tronClassGrantId: 'a'.repeat(64),
      bindingRevision: 'b'.repeat(32), schoolIdentityExpiresAt: String(Date.now() + 60_000),
      firebase: { sign_in_provider: 'custom' },
    });
    const req = request(); req.headers.set('Authorization', 'Bearer derived-token');
    await expect(authenticateTronClassActor(req, dependencies)).rejects.toMatchObject({ status: 401, code: 'SIGN_IN_REQUIRED' });
    expect(doc).not.toHaveBeenCalled();
    expect(verifyPlatformSession).not.toHaveBeenCalled();
  });

  it('keeps the independently authenticated canonical Firebase owner usable', async () => {
    const { dependencies, verifyIdToken } = setup();
    verifyIdToken.mockResolvedValue({
      uid: 'pu-410123456', schoolId: 'pu', role: 'student', campusCardStudentId: '410123456',
      schoolIdentitySource: 'tronclass', schoolIdentityAuthorityVersion: '2',
      tronClassOwnerKey: 'firebase:pu-410123456', tronClassGrantId: 'a'.repeat(64),
      bindingRevision: 'b'.repeat(32), schoolIdentityExpiresAt: String(Date.now() + 60_000),
      firebase: { sign_in_provider: 'custom' },
    });
    expect(await authenticateTronClassActor(request('firebase'), dependencies))
      .toEqual({ ownerKey: 'firebase:pu-410123456', provider: 'firebase' });
  });

  it.each([
    { schoolIdentityAuthorityVersion: '2' }, { schoolIdentitySource: 'tronclass' },
    { tronClassOwnerKey: 'firebase:pu-410123456' }, { schoolIdentityAuthorityVersion: 2 },
  ])('rejects partial bridge markers without using another login: %o', async markers => {
    const { dependencies, verifyIdToken, verifyPlatformSession } = setup();
    verifyIdToken.mockResolvedValue({ uid: 'pu-410123456', ...markers });
    await expect(authenticateTronClassActor(request('firebase'), dependencies)).rejects.toMatchObject({ status: 401 });
    expect(verifyPlatformSession).not.toHaveBeenCalled();
  });

  it.each(['', 'Basic token', 'Platform invalid', 'Bearer a b'])('rejects malformed explicit authorization without using the browser account: %s', async (header) => {
    const { dependencies, verifyPlatformSession, verifyIdToken } = setup();
    const req = request();
    req.headers.set('Authorization', header);
    await expect(authenticateTronClassActor(req, dependencies)).rejects.toMatchObject({ status: 401 });
    expect(verifyPlatformSession).not.toHaveBeenCalled();
    expect(verifyIdToken).not.toHaveBeenCalled();
  });

  it('rejects cross-origin mutations and stale browser session contexts before verification', async () => {
    const { dependencies, verifyPlatformSession } = setup();
    const cross = request(); cross.headers.set('Origin', 'https://evil.example');
    await expect(authenticateTronClassActor(cross, dependencies)).rejects.toMatchObject({ status: 403 });
    const stale = request(); stale.headers.set('X-Campus-Session', 'old');
    await expect(authenticateTronClassActor(stale, dependencies)).rejects.toMatchObject({ status: 409 });
    expect(verifyPlatformSession).not.toHaveBeenCalled();
  });

  it('supports a same-origin browser GET without an Origin header and rejects cross-site GET', async () => {
    const { dependencies } = setup();
    const req = request('web', 'GET'); req.headers.delete('Origin');
    expect((await authenticateTronClassActor(req, dependencies)).provider).toBe('platform');
    req.headers.set('Sec-Fetch-Site', 'cross-site');
    await expect(authenticateTronClassActor(req, dependencies)).rejects.toMatchObject({ status: 403 });
  });

  it('does not treat a platform handle as proof of a current session', async () => {
    const { dependencies, verifyPlatformSession } = setup();
    verifyPlatformSession.mockRejectedValueOnce(new NuniError(401, 'SIGN_IN_REQUIRED'));
    await expect(authenticateTronClassActor(request('platform'), dependencies)).rejects.toMatchObject({ status: 401 });
    verifyPlatformSession.mockResolvedValueOnce({ ...principal, authenticated: false });
    await expect(authenticateTronClassActor(request('platform'), dependencies)).rejects.toMatchObject({ status: 503 });
  });

  it.each(['deleted', 'disabled', 'suspended', 'inactive'])('rejects disabled Firebase account status %s', async (status) => {
    const { dependencies, get } = setup();
    get.mockResolvedValue({ exists: true, data: () => ({ status }) });
    await expect(authenticateTronClassActor(request('firebase'), dependencies)).rejects.toMatchObject({ status: 403 });
  });

  it('rejects account deletion and anonymous Firebase tokens', async () => {
    const { dependencies, get, verifyIdToken } = setup();
    get.mockResolvedValue({ exists: true, data: () => ({ accountDeletionInProgress: true }) });
    await expect(authenticateTronClassActor(request('firebase'), dependencies)).rejects.toMatchObject({ status: 403 });
    verifyIdToken.mockResolvedValue({ uid: 'anonymous', firebase: { sign_in_provider: 'anonymous' } });
    await expect(authenticateTronClassActor(request('firebase'), dependencies)).rejects.toMatchObject({ status: 401 });
  });

  it.each(['auth/internal-error', 'app/network-error', 'app/network-timeout', 'auth/network-request-failed',
    'auth/invalid-credential', 'auth/insufficient-permission', 'auth/project-not-found', 4, 7, 8, 10, 13, 14, 16])(
    'does not treat a verifier dependency failure (%s) as an expired login or fall back to a cookie',
    async code => {
      const { dependencies, verifyIdToken, verifyPlatformSession, doc } = setup();
      const req = request('web');
      req.headers.set('Authorization', 'Bearer firebase-token');
      verifyIdToken.mockRejectedValue(Object.assign(new Error('private dependency detail'), { code }));
      await expect(authenticateTronClassActor(req, dependencies)).rejects.toMatchObject({
        status: 503, code: 'TRONCLASS_AUTH_UNAVAILABLE', message: 'TRONCLASS_AUTH_UNAVAILABLE',
      });
      expect(verifyPlatformSession).not.toHaveBeenCalled();
      expect(doc).not.toHaveBeenCalled();
    },
  );

  it.each(['auth/id-token-expired', 'auth/id-token-revoked', 'auth/argument-error', 'auth/invalid-id-token', 'auth/user-disabled'])(
    'still requires sign-in for rejected credentials (%s)', async code => {
      const { dependencies, verifyIdToken, verifyPlatformSession, doc } = setup();
      const req = request('web');
      req.headers.set('Authorization', 'Bearer firebase-token');
      verifyIdToken.mockRejectedValue(Object.assign(new Error('private credential detail'), { code }));
      await expect(authenticateTronClassActor(req, dependencies)).rejects.toMatchObject({
        status: 401, code: 'SIGN_IN_REQUIRED', message: 'SIGN_IN_REQUIRED',
      });
      expect(verifyPlatformSession).not.toHaveBeenCalled();
      expect(doc).not.toHaveBeenCalled();
    },
  );

  it.each(['web', 'platform', 'firebase'] as const)('rejects an already cancelled %s request before any authority read', async mode => {
    const { dependencies, verifyPlatformSession, getAdmin } = setup();
    const abort = new AbortController();
    abort.abort();
    await expect(authenticateTronClassActor(request(mode, 'POST', abort.signal), dependencies))
      .rejects.toMatchObject({ status: 499, code: 'CAMPUS_LOGIN_CANCELLED' });
    expect(verifyPlatformSession).not.toHaveBeenCalled();
    expect(getAdmin).not.toHaveBeenCalled();
  });

  it.each(['resolve', 'reject'] as const)('preserves cancellation when platform verification %ss', async outcome => {
    const { dependencies, verifyPlatformSession, getAdmin } = setup();
    const abort = new AbortController();
    verifyPlatformSession.mockImplementation(async () => {
      abort.abort();
      if (outcome === 'reject') throw new NuniError(401, 'SIGN_IN_REQUIRED');
      return principal;
    });
    await expect(authenticateTronClassActor(request('platform', 'POST', abort.signal), dependencies))
      .rejects.toMatchObject({ status: 499, code: 'CAMPUS_LOGIN_CANCELLED' });
    expect(getAdmin).not.toHaveBeenCalled();
  });

  it('does not verify a token after Firebase initialization is cancelled', async () => {
    const { dependencies, verifyIdToken, doc, verifyPlatformSession } = setup();
    const abort = new AbortController();
    const getAdmin = vi.fn(async () => {
      const admin = await dependencies.getAdmin();
      abort.abort();
      return admin;
    });
    await expect(authenticateTronClassActor(request('firebase', 'POST', abort.signal), { ...dependencies, getAdmin }))
      .rejects.toMatchObject({ status: 499, code: 'CAMPUS_LOGIN_CANCELLED' });
    expect(verifyIdToken).not.toHaveBeenCalled();
    expect(doc).not.toHaveBeenCalled();
    expect(verifyPlatformSession).not.toHaveBeenCalled();
  });

  it.each(['resolve', 'reject'] as const)('does not read the profile when cancelled token verification %ss', async outcome => {
    const { dependencies, verifyIdToken, doc, verifyPlatformSession } = setup();
    const abort = new AbortController();
    const req = request('web', 'POST', abort.signal);
    req.headers.set('Authorization', 'Bearer firebase-token');
    verifyIdToken.mockImplementation(async () => {
      abort.abort();
      if (outcome === 'reject') throw new Error('private credential detail');
      return { uid: 'pu-410123456' };
    });
    await expect(authenticateTronClassActor(req, dependencies))
      .rejects.toMatchObject({ status: 499, code: 'CAMPUS_LOGIN_CANCELLED' });
    expect(doc).not.toHaveBeenCalled();
    expect(verifyPlatformSession).not.toHaveBeenCalled();
  });

  it.each(['resolve', 'reject'] as const)('does not return an actor when a cancelled profile read %ss', async outcome => {
    const { dependencies, get, verifyPlatformSession } = setup();
    const abort = new AbortController();
    get.mockImplementation(async () => {
      abort.abort();
      if (outcome === 'reject') throw new Error('private database detail');
      return { exists: true, data: () => ({ status: 'active' }) };
    });
    await expect(authenticateTronClassActor(request('firebase', 'POST', abort.signal), dependencies))
      .rejects.toMatchObject({ status: 499, code: 'CAMPUS_LOGIN_CANCELLED' });
    expect(verifyPlatformSession).not.toHaveBeenCalled();
  });

  it('returns a stable authentication error instead of leaking a verifier exception', async () => {
    const { dependencies, verifyIdToken } = setup();
    verifyIdToken.mockRejectedValue(new Error('raw private token and credentials'));
    await expect(authenticateTronClassActor(request('firebase'), dependencies)).rejects.toMatchObject({ status: 401, message: 'SIGN_IN_REQUIRED' });
  });
});
