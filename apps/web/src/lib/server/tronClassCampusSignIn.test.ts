// @vitest-environment node
import { generateKeyPairSync, verify } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NuniError } from '@campus/shared/src/nuni';
import {
  createTronClassCampusSignIn, deliverTronClassCampusSession, getTronClassCampusLoginCapability,
  type TronClassCampusSignInDependencies, type TronClassCampusSignInInput,
} from './tronClassCampusSignIn';
import { createPuCampusGateway, PuCampusError, type PuCampusGateway, type PuTimetableCampusGateway,
  type TronClassSession } from './puCampusClient';
import { createEcampusLoginCourseRead, type EcampusLoginGradesRead } from './ecampusLoginCourseTimes';
import type { PuOfficialCreditAuditSource } from './puOfficialCreditAuditHandler';
import { officialAuditFixture } from '../../test/puOfficialCreditAudit';
import { createTronClassBindingService, type TronClassBindingStore } from './tronClassBinding';
vi.mock('server-only', () => ({}));

const retentionReady = vi.hoisted(() => vi.fn(() => true));
const closureReady = vi.hoisted(() => vi.fn(() => true));
const getAdmin = vi.hoisted(() => vi.fn(async (): Promise<{ db: object } | null> => ({ db: {} })));
vi.mock('./firebaseAdmin', () => ({ getFirebaseAdmin: getAdmin }));
vi.mock('./tronClassRetentionScheduler', () => ({
  isTronClassRetentionSchedulerReady: retentionReady,
  waitForTronClassRetentionFirstSweep: async () => {},
}));
vi.mock('./tronClassPlatformClosureScheduler', () => ({
  isTronClassPlatformClosureSchedulerReady: closureReady,
  waitForTronClassPlatformClosureFirstBatch: async () => {},
  ensureTronClassPlatformClosureCatchUp: async () => true,
}));

const NOW = Date.parse('2026-12-04T00:00:00Z');
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const PRIVATE_KEY = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const KEY_ID = 'fixture-campus-key';
const SECRET = 'fixture-platform-cookie-and-binding-secret-only';
const PASSWORD = 'fixture-school-password-never-store';
const ACCOUNT = 'pa_12345678-1234-1234-1234-123456789abc';
const OTHER_ACCOUNT = 'pa_12345678-1234-1234-1234-123456789def';
const HANDLE = `ps_${Buffer.alloc(32, 4).toString('base64url')}`;
const EXISTING_HANDLE = `ps_${Buffer.alloc(32, 5).toString('base64url')}`;
const TRANSACTION = { transactionId: `cl_${Buffer.alloc(32, 6).toString('base64url')}`,
  nonce: Buffer.alloc(32, 7).toString('base64url'), expiresInSeconds: 300 };
const SESSION_REPLY = { sessionHandle: HANDLE, expiresInSeconds: 180, platformAccountId: ACCOUNT, created: true };
const REVISION = 'a'.repeat(32);
const source = (): TronClassSession => ({
  cookies: { session: 'fixture-private-school-session', route: 'fixture-school-node' },
  userId: 57, userName: '校園使用者', role: '',
  identityEvidence: { schoolId: 'pu', source: 'authenticated-profile', issuer: 'https://tronclass.pu.edu.tw', subject: '57' },
});
const input = (override: Partial<TronClassCampusSignInInput> = {}): TronClassCampusSignInInput => ({
  schoolId: 'pu', account: 's1234567', password: PASSWORD, consent: true, mode: 'sign-in', ...override,
});
const status = (connected = false) => ({ schoolId: 'pu' as const, connected, revision: connected ? REVISION : null,
  account: connected ? 's1234567' : null, userName: connected ? '校園使用者' : null,
  expiresAt: connected ? new Date(NOW + 3600_000).toISOString() : null, studentKey: null });

function fixture() {
  const login = vi.fn<PuCampusGateway['loginTronClass']>(async () => source());
  const request = vi.fn<NonNullable<TronClassCampusSignInDependencies['request']>>(async (path, _body, session) => {
    if (path === 'campus-login/start') return TRANSACTION;
    if (path === 'campus-login/complete') return session ? { ...SESSION_REPLY, sessionHandle: session.sessionHandle,
      expiresInSeconds: Math.floor((session.expiresAt - NOW) / 1000), created: false } : SESSION_REPLY;
    if (path === 'sessions/current') return { authenticated: true, platformAccountId: ACCOUNT, isPlatformOperator: false };
    if (path === 'campus-login/cancel') return { status: 'cancelled' };
    if (path === 'logout') return { signedOut: true };
    throw new Error('unexpected path');
  });
  const binding = {
    getStatus: vi.fn(async () => status()),
    requireSchoolBinding: vi.fn(async () => ({ schoolId: 'pu' as const, revision: REVISION, account: 's1234567', userId: 57,
      userName: '校園使用者', cookies: source().cookies, expiresAt: new Date(NOW + 3600_000).toISOString() })),
    connect: vi.fn(async () => status(true)),
    disconnect: vi.fn(async () => status()),
  };
  const createBinding = vi.fn<NonNullable<TronClassCampusSignInDependencies['createBinding']>>(() => binding);
  const dependencies = { login, request, createBinding, now: () => NOW };
  return { login, request, binding, createBinding, dependencies, signIn: createTronClassCampusSignIn(dependencies) };
}

beforeEach(() => {
  vi.stubEnv('NUNI_CLASSROOM_ENABLED', 'true');
  vi.stubEnv('CAMPUS_BACKEND', 'nuni');
  vi.stubEnv('NUNI_CAMPUS_LOGIN_ENABLED', 'true');
  vi.stubEnv('NUNI_CAMPUS_LOGIN_ASSERTION_PRIVATE_KEY', PRIVATE_KEY);
  vi.stubEnv('NUNI_CAMPUS_LOGIN_ASSERTION_KEY_ID', KEY_ID);
  vi.stubEnv('WEB_PUBLIC_ORIGIN', 'https://nuni.tw');
  vi.stubEnv('NUNI_API_BASE_URL', 'https://api.nuni.tw');
  vi.stubEnv('BFF_SESSION_SECRET', SECRET);
  vi.stubEnv('TRONCLASS_SESSION_SECRET', SECRET);
  vi.stubEnv('TRONCLASS_INTEGRATION_ENABLED', 'true');
  vi.stubEnv('TRONCLASS_RETENTION_ENABLED', 'true');
  vi.stubEnv('TRONCLASS_PLATFORM_CLOSURE_WORKER_ENABLED', 'true');
  vi.stubEnv('TRONCLASS_PLATFORM_CLOSURE_DATABASE_URL', 'postgresql://fixture:fixture@127.0.0.1:5432/fixture');
  vi.stubEnv('FIREBASE_SERVICE_ACCOUNT_JSON', 'fixture-only-rate-limit-material');
  retentionReady.mockReturnValue(true);
  closureReady.mockReturnValue(true);
  getAdmin.mockResolvedValue({ db: {} });
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('campus account capability', () => {
  it('exposes only safe availability with complete server configuration and active cleanup', async () => {
    expect(await getTronClassCampusLoginCapability()).toEqual({ available: true, schoolIds: ['pu'], provider: 'tronclass' });
  });
  it.each([
    ['NUNI_CAMPUS_LOGIN_ENABLED', 'false'], ['NUNI_CAMPUS_LOGIN_ASSERTION_PRIVATE_KEY', ''],
    ['NUNI_CAMPUS_LOGIN_ASSERTION_PRIVATE_KEY', 'not-a-key'], ['NUNI_CAMPUS_LOGIN_ASSERTION_KEY_ID', ''],
    ['NUNI_CAMPUS_LOGIN_ASSERTION_KEY_ID', 'url/key'], ['WEB_PUBLIC_ORIGIN', 'https://nuni.tw/path'],
    ['NUNI_API_BASE_URL', 'https://api.nuni.tw?target=other'], ['BFF_SESSION_SECRET', 'short'],
    ['TRONCLASS_SESSION_SECRET', 'short'], ['TRONCLASS_INTEGRATION_ENABLED', 'false'],
    ['TRONCLASS_RETENTION_ENABLED', 'false'], ['TRONCLASS_PLATFORM_CLOSURE_WORKER_ENABLED', 'false'],
    ['TRONCLASS_PLATFORM_CLOSURE_DATABASE_URL', ''],
    ['FIREBASE_SERVICE_ACCOUNT_JSON', ''],
  ])('fails closed before credentials when %s is missing or invalid', async (key, value) => {
    vi.stubEnv(key, value);
    const f = fixture();
    expect(await getTronClassCampusLoginCapability()).toMatchObject({ available: false });
    await expect(f.signIn(input())).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_DISABLED' });
    expect(f.request).not.toHaveBeenCalled();
    expect(f.login).not.toHaveBeenCalled();
  });
  it('requires the platform backend, Ed25519 and recent successful cleanup, not flags alone', async () => {
    vi.stubEnv('NUNI_CLASSROOM_ENABLED', 'false');
    vi.stubEnv('CAMPUS_BACKEND', 'firebase');
    expect(await getTronClassCampusLoginCapability()).toMatchObject({ available: false });
    vi.stubEnv('CAMPUS_BACKEND', 'nuni');
    const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
    vi.stubEnv('NUNI_CAMPUS_LOGIN_ASSERTION_PRIVATE_KEY', rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString());
    expect(await getTronClassCampusLoginCapability()).toMatchObject({ available: false });
    vi.stubEnv('NUNI_CAMPUS_LOGIN_ASSERTION_PRIVATE_KEY', PRIVATE_KEY);
    retentionReady.mockReturnValue(false);
    expect(await getTronClassCampusLoginCapability()).toMatchObject({ available: false });
    retentionReady.mockReturnValue(true);
    closureReady.mockReturnValue(false);
    expect(await getTronClassCampusLoginCapability()).toMatchObject({ available: false });
  });
  it('requires initialized Firebase Admin for rate limits and one-time session delivery', async () => {
    getAdmin.mockResolvedValue(null);
    expect(await getTronClassCampusLoginCapability()).toMatchObject({ available: false });
  });
});

describe('authenticated profile to the existing platform identity', () => {
  it('signs the exact subject/issuer/transaction contract and grants no membership, role or card', async () => {
    const f = fixture();
    const result = await f.signIn(input());
    expect(result).toEqual({ session: { sessionHandle: HANDLE, expiresAt: NOW + 180_000 }, platformAccountId: ACCOUNT,
      created: true, lms: { status: 'connected', revision: REVISION } });
    expect(f.login).toHaveBeenCalledWith('s1234567', PASSWORD, expect.objectContaining({
      requireCampusIdentityEvidence: true, timeoutMs: 25_000, hopTimeoutMs: 10_000,
    }));
    expect(f.login.mock.calls[0]?.[2]).not.toHaveProperty('route');
    expect(f.request.mock.calls.map(([path]) => path)).toEqual(['campus-login/start', 'campus-login/complete', 'sessions/current']);
    const completed = f.request.mock.calls.find(([path]) => path === 'campus-login/complete')!;
    const proof = completed[1]?.assertion as string;
    const [header, claims, signature] = proof.split('.');
    expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({ alg: 'EdDSA', typ: 'JWT', kid: KEY_ID });
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toEqual({
      iss: 'https://nuni.tw', aud: 'nuni-platform-campus-login', sub: '57', schoolId: 'pu',
      sourceIssuer: 'https://tronclass.pu.edu.tw', source: 'authenticated-profile',
      jti: TRANSACTION.transactionId, nonce: TRANSACTION.nonce, iat: NOW / 1000, exp: NOW / 1000 + 60,
    });
    expect(verify(null, Buffer.from(`${header}.${claims}`), publicKey, Buffer.from(signature, 'base64url'))).toBe(true);
    expect(f.binding.connect).toHaveBeenCalledWith(`platform:${ACCOUNT}`, { schoolId: 'pu', account: 's1234567',
      password: PASSWORD, expectedRevision: null }, expect.any(AbortSignal));
    const apiTraffic = JSON.stringify(f.request.mock.calls);
    for (const secret of [PASSWORD, source().cookies.session, 's1234567', PRIVATE_KEY]) expect(apiTraffic).not.toContain(secret);
    expect(JSON.stringify(result)).not.toMatch(/cookies|subject|identityEvidence|assertion|membership|teacher|studentCard/);
  });

  it('handles a supported nonstudent account as the same profile-only identity flow', async () => {
    const f = fixture();
    await expect(f.signIn(input({ account: ' CHANGYI@PU.EDU.TW ' }))).resolves.toMatchObject({ platformAccountId: ACCOUNT });
    // 只去掉前後空白，不改寫使用者打的帳號。
    expect(f.login).toHaveBeenCalledWith('CHANGYI@PU.EDU.TW', PASSWORD, expect.objectContaining({ requireCampusIdentityEvidence: true }));
  });

  it('requires explicit linking and preserves the existing platform session after proof of both holders', async () => {
    const f = fixture();
    const existingSession = { sessionHandle: EXISTING_HANDLE, expiresAt: NOW + 1800_000 };
    const result = await f.signIn(input({ mode: 'link-existing' }), { existingSession });
    expect(result).toMatchObject({ session: existingSession, platformAccountId: ACCOUNT, created: false });
    expect(f.request.mock.calls.map(([path]) => path)).toEqual(['sessions/current', 'campus-login/start', 'campus-login/complete', 'sessions/current']);
    expect(f.request.mock.calls.every(([, , session]) => session?.sessionHandle === EXISTING_HANDLE)).toBe(true);
    await expect(f.signIn(input(), { existingSession })).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_REAUTH_REQUIRED' });
    await expect(f.signIn(input({ mode: 'link-existing' }))).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_REAUTH_REQUIRED' });
  });

  it.each([
    { schoolId: 'other' }, { schoolId: 'thu' }, { account: 'has space' }, { account: {} }, { account: 'a'.repeat(101) },
    { password: '' }, { password: 'x'.repeat(1025) }, { mode: 'merge' }, { subject: '57' }, { role: 'teacher' }, { assertion: 'client-proof' },
  ])('rejects client authority and malformed input before any platform or school request (%o)', async (override) => {
    const f = fixture();
    await expect(f.signIn({ ...input(), ...override } as TronClassCampusSignInInput)).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_INPUT_INVALID' });
    expect(f.request).not.toHaveBeenCalled();
    expect(f.login).not.toHaveBeenCalled();
  });

  it('requires fresh explicit consent', async () => {
    const f = fixture();
    await expect(f.signIn({ ...input(), consent: false } as unknown as TronClassCampusSignInInput))
      .rejects.toMatchObject({ code: 'CAMPUS_LOGIN_CONSENT_REQUIRED' });
    expect(f.request).not.toHaveBeenCalled();
  });

  it('does not send school credentials when the platform API candidate is not registered', async () => {
    const f = fixture();
    f.request.mockRejectedValue(new NuniError(404, 'REQUEST_FAILED'));
    await expect(f.signIn(input())).rejects.toMatchObject({ status: 503, code: 'CAMPUS_LOGIN_DISABLED' });
    expect(f.login).not.toHaveBeenCalled();
  });

  it.each([
    { transactionId: 'cl_bad' }, { nonce: 'a'.repeat(43) }, { expiresInSeconds: 301 },
    { expiresInSeconds: 0 }, { assertion: 'upstream-claim' },
  ])('validates the entire start contract before sending school credentials (%o)', async (override) => {
    const f = fixture();
    f.request.mockResolvedValue({ ...TRANSACTION, ...override });
    await expect(f.signIn(input())).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_INVALID_RESPONSE' });
    expect(f.login).not.toHaveBeenCalled();
    expect(f.createBinding).not.toHaveBeenCalled();
  });

  it('does not continue explicit linking when the existing platform session is no longer valid', async () => {
    const f = fixture();
    f.request.mockRejectedValue(new NuniError(401, 'SIGN_IN_REQUIRED'));
    await expect(f.signIn(input({ mode: 'link-existing' }), {
      existingSession: { sessionHandle: EXISTING_HANDLE, expiresAt: NOW + 3600_000 },
    })).rejects.toMatchObject({ code: 'SIGN_IN_REQUIRED' });
    expect(f.request.mock.calls.map(([path]) => path)).toEqual(['sessions/current']);
    expect(f.login).not.toHaveBeenCalled();
  });

  it.each([
    { identityEvidence: undefined }, { userId: 58 }, { role: 'student' }, { cookies: {} },
    { identityEvidence: { ...source().identityEvidence!, source: 'login-response' } },
    { identityEvidence: { ...source().identityEvidence!, issuer: 'https://other.example' } },
    { identityEvidence: { ...source().identityEvidence!, schoolId: 'other' } },
    { identityEvidence: { ...source().identityEvidence!, subject: 's1234567' } },
    { identityEvidence: { ...source().identityEvidence!, role: 'teacher' } },
  ])('never signs insufficient or altered server profile evidence (%o)', async (override) => {
    const f = fixture();
    f.login.mockResolvedValue({ ...source(), ...override } as TronClassSession);
    await expect(f.signIn(input())).rejects.toMatchObject({ code: 'CAMPUS_SCHOOL_IDENTITY_UNVERIFIED' });
    expect(f.request.mock.calls.map(([path]) => path)).toEqual(['campus-login/start', 'campus-login/cancel']);
    expect(f.createBinding).not.toHaveBeenCalled();
  });

  it('cancels a failed login without reflecting passwords or source error messages', async () => {
    const f = fixture();
    f.login.mockRejectedValue(new PuCampusError('credentials', PASSWORD));
    await expect(f.signIn(input())).rejects.toMatchObject({ status: 401, code: 'CAMPUS_LOGIN_INVALID_CREDENTIALS' });
    expect(f.request.mock.calls.map(([path]) => path)).toEqual(['campus-login/start', 'campus-login/cancel']);
  });

  it('maps a native-login 400 that cannot continue through CAS to a named school failure', async () => {
    const f = fixture();
    const fetchMock = vi.fn(async () => new Response(JSON.stringify({ error: 'native login disabled' }), {
      status: 400, headers: { 'Content-Type': 'application/json' },
    }));
    const signIn = createTronClassCampusSignIn({
      ...f.dependencies, login: createPuCampusGateway({ fetch: fetchMock }).loginTronClass,
    });
    await expect(signIn(input())).rejects.toMatchObject({ status: 503, code: 'CAMPUS_SCHOOL_UNAVAILABLE' });
    expect(f.request.mock.calls.map(([path]) => path)).toEqual(['campus-login/start', 'campus-login/cancel']);
    expect(JSON.stringify(f.request.mock.calls)).not.toContain(PASSWORD);
  });

  it('completes campus sign-in through identity CAS after native /api/login 400', async () => {
    const f = fixture();
    const casHtml = '<form action="https://identity.pu.edu.tw/auth/realms/pu/login-actions/authenticate"><input type="hidden" name="credentialId" value=""></form>';
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const href = String(url);
      const method = String(init?.method || 'GET').toUpperCase();
      if (href.endsWith('/api/login') && method === 'POST') {
        expect(new Headers(init?.headers).get('Content-Type')).toBe('application/json');
        expect(String(init?.body || '')).toBe(JSON.stringify({ user_name: 's1234567', password: PASSWORD }));
        return new Response(JSON.stringify({ error: 'native login disabled' }), {
          status: 400, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (href.startsWith('https://tronclass.pu.edu.tw/login')) {
        return new Response('', {
          status: 302,
          headers: { Location: 'https://identity.pu.edu.tw/auth/realms/pu/protocol/cas/login' },
        });
      }
      if (href.includes('identity.pu.edu.tw') && method !== 'POST') {
        return new Response(casHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
      }
      if (href.includes('/login-actions/authenticate') && method === 'POST') {
        expect(String(init?.body || '')).toContain(`username=${encodeURIComponent('s1234567')}`);
        return new Response('', {
          status: 302,
          headers: { Location: 'https://tronclass.pu.edu.tw/user/index?ticket=ST-fixture' },
        });
      }
      if (href.startsWith('https://tronclass.pu.edu.tw/user/index')) {
        return new Response('<html></html>', {
          status: 200, headers: { 'Content-Type': 'text/html', 'set-cookie': 'session=tc-cas; Path=/' },
        });
      }
      if (href.endsWith('/api/profile')) {
        return new Response(JSON.stringify({ id: 57, login_name: 's1234567', role: 'student' }), {
          status: 200, headers: { 'Content-Type': 'application/json', 'set-cookie': 'session=tc-cas; Path=/' },
        });
      }
      throw new Error(`unexpected ${method} ${href}`);
    });
    const signIn = createTronClassCampusSignIn({
      ...f.dependencies, login: createPuCampusGateway({ fetch: fetchMock }).loginTronClass,
    });
    await expect(signIn(input())).resolves.toMatchObject({ platformAccountId: ACCOUNT, created: true });
    expect(f.request.mock.calls.map(([path]) => path)).toEqual(['campus-login/start', 'campus-login/complete', 'sessions/current']);
    expect(fetchMock.mock.calls.some(([url]) => String(url).endsWith('/api/login'))).toBe(true);
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes('identity.pu.edu.tw'))).toBe(true);
  });

  it('completes campus sign-in when CAS profile login is nested and the session path rotates', async () => {
    const f = fixture();
    const casHtml = '<form action="https://identity.pu.edu.tw/auth/realms/pu/login-actions/authenticate"><input type="hidden" name="credentialId" value=""></form>';
    const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
      const href = String(url);
      const method = String(init?.method || 'GET').toUpperCase();
      if (href.endsWith('/api/login') && method === 'POST') {
        return new Response(JSON.stringify({ error: 'native login disabled' }), {
          status: 400, headers: { 'Content-Type': 'application/json' },
        });
      }
      if (href.startsWith('https://tronclass.pu.edu.tw/login')) {
        return new Response('', {
          status: 302,
          headers: { Location: 'https://identity.pu.edu.tw/auth/realms/pu/protocol/cas/login' },
        });
      }
      if (href.includes('identity.pu.edu.tw') && method !== 'POST') {
        return new Response(casHtml, { status: 200, headers: { 'Content-Type': 'text/html' } });
      }
      if (href.includes('/login-actions/authenticate') && method === 'POST') {
        return new Response('', {
          status: 302,
          headers: { Location: 'https://tronclass.pu.edu.tw/user/index?ticket=ST-fixture' },
        });
      }
      if (href.startsWith('https://tronclass.pu.edu.tw/user/index')) {
        return new Response('<html></html>', {
          status: 200, headers: { 'Content-Type': 'text/html', 'set-cookie': 'session=tc-cas; Path=/' },
        });
      }
      if (href.endsWith('/api/profile')) {
        return new Response(JSON.stringify({ id: 57, user: { login_name: 's1234567@pu.edu.tw' } }), {
          status: 200, headers: { 'Content-Type': 'application/json', 'set-cookie': 'session=api-scope; Path=/api' },
        });
      }
      throw new Error(`unexpected ${method} ${href}`);
    });
    const signIn = createTronClassCampusSignIn({
      ...f.dependencies, login: createPuCampusGateway({ fetch: fetchMock }).loginTronClass,
    });
    await expect(signIn(input())).resolves.toMatchObject({ platformAccountId: ACCOUNT, created: true });
    expect(f.request.mock.calls.map(([path]) => path)).toEqual(['campus-login/start', 'campus-login/complete', 'sessions/current']);
  });

  it('completes campus sign-in when every /api/profile rotates the session and identity matches', async () => {
    const f = fixture();
    let profiles = 0;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/api/login')) {
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'set-cookie': 'session=login-session; Path=/' },
        });
      }
      if (url.endsWith('/api/profile')) {
        profiles += 1;
        return new Response(JSON.stringify({ id: 57, login_name: 's1234567' }), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'set-cookie': `session=profile-${profiles}; Path=/`,
          },
        });
      }
      throw new Error(`unexpected ${url}`);
    });
    const signIn = createTronClassCampusSignIn({
      ...f.dependencies, login: createPuCampusGateway({ fetch: fetchMock }).loginTronClass,
    });
    await expect(signIn(input())).resolves.toMatchObject({ platformAccountId: ACCOUNT, created: true });
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/api/profile'))).toHaveLength(2);
    expect(f.request.mock.calls.map(([path]) => path)).toEqual(['campus-login/start', 'campus-login/complete', 'sessions/current']);
    const completed = f.request.mock.calls.find(([path]) => path === 'campus-login/complete')!;
    const proof = completed[1]?.assertion as string;
    const claims = JSON.parse(Buffer.from(proof.split('.')[1]!, 'base64url').toString()) as { sub: string };
    expect(claims.sub).toBe('57');
  });

  it('maps a rotated confirm profile for a different subject as unverified, not unavailable', async () => {
    const f = fixture();
    let profiles = 0;
    const fetchMock = vi.fn(async (url: string) => {
      if (url.endsWith('/api/login')) {
        return new Response(JSON.stringify({}), {
          status: 200,
          headers: { 'Content-Type': 'application/json', 'set-cookie': 'session=login-session; Path=/' },
        });
      }
      if (url.endsWith('/api/profile')) {
        profiles += 1;
        return new Response(JSON.stringify({
          id: profiles === 1 ? 57 : 91,
          login_name: 's1234567',
        }), {
          status: 200,
          headers: {
            'Content-Type': 'application/json',
            'set-cookie': `session=profile-${profiles}; Path=/`,
          },
        });
      }
      throw new Error(`unexpected ${url}`);
    });
    const signIn = createTronClassCampusSignIn({
      ...f.dependencies, login: createPuCampusGateway({ fetch: fetchMock }).loginTronClass,
    });
    await expect(signIn(input())).rejects.toMatchObject({ status: 502, code: 'CAMPUS_SCHOOL_IDENTITY_UNVERIFIED' });
    expect(fetchMock.mock.calls.filter(([url]) => String(url).endsWith('/api/profile'))).toHaveLength(2);
    expect(f.request.mock.calls.map(([path]) => path)).toEqual(['campus-login/start', 'campus-login/cancel']);
    expect(f.createBinding).not.toHaveBeenCalled();
  });

  it('maps a school identity miss before complete without using a generic unavailable code', async () => {
    const f = fixture();
    f.login.mockRejectedValue(new PuCampusError('unverified', '目前無法驗證校園帳號', {
      route: 'student', stage: 'verify', code: 'IDENTITY_EVIDENCE_UNAVAILABLE',
    }));
    await expect(f.signIn(input())).rejects.toMatchObject({ status: 502, code: 'CAMPUS_SCHOOL_IDENTITY_UNVERIFIED' });
    expect(f.request.mock.calls.map(([path]) => path)).toEqual(['campus-login/start', 'campus-login/cancel']);
  });

  it('does not relabel a generic failure after complete as a school-only miss', async () => {
    const f = fixture();
    f.request.mockImplementation(async (path) => {
      if (path === 'campus-login/start') return TRANSACTION;
      if (path === 'campus-login/complete') throw new Error('socket hang up');
      return {};
    });
    await expect(f.signIn(input())).rejects.toMatchObject({ status: 503, code: 'CAMPUS_LOGIN_UNAVAILABLE' });
    expect(f.request.mock.calls.filter(([path]) => path === 'campus-login/complete')).toHaveLength(1);
  });

  it('cleans up a completed session that resolves to a different canonical owner', async () => {
    const f = fixture();
    f.request.mockImplementation(async (path) => {
      if (path === 'campus-login/start') return TRANSACTION;
      if (path === 'campus-login/complete') return SESSION_REPLY;
      if (path === 'sessions/current') return { authenticated: true, platformAccountId: OTHER_ACCOUNT, isPlatformOperator: false };
      return {};
    });
    await expect(f.signIn(input())).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_INVALID_RESPONSE' });
    expect(f.createBinding).not.toHaveBeenCalled();
    expect(f.request.mock.calls.filter(([path]) => path === 'logout')).toHaveLength(1);
    expect(f.request.mock.calls.filter(([path]) => path === 'campus-login/cancel')).toHaveLength(1);
  });

  it.each([181, 86400])('rejects an older API that mints a %s-second session before one-time delivery and cleans up both transaction and handle', async (expiresInSeconds) => {
    const f = fixture();
    f.request.mockImplementation(async (path) => {
      if (path === 'campus-login/start') return TRANSACTION;
      if (path === 'campus-login/complete') return { ...SESSION_REPLY, expiresInSeconds };
      return {};
    });
    await expect(f.signIn(input())).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_INVALID_RESPONSE' });
    expect(f.request.mock.calls.map(([path]) => path)).toEqual([
      'campus-login/start', 'campus-login/complete', 'campus-login/cancel', 'logout',
    ]);
    expect(f.request.mock.calls.find(([path]) => path === 'logout')?.[2]?.sessionHandle).toBe(HANDLE);
    expect(f.createBinding).not.toHaveBeenCalled();
  });

  it('continues to accept a normal existing session lifetime when explicitly linking', async () => {
    const f = fixture();
    const existingSession = { sessionHandle: EXISTING_HANDLE, expiresAt: NOW + 86400_000 };
    await expect(f.signIn(input({ mode: 'link-existing' }), { existingSession }))
      .resolves.toMatchObject({ session: existingSession, created: false });
    expect(f.request.mock.calls.some(([path]) => path === 'logout' || path === 'campus-login/cancel')).toBe(false);
  });

  it.each([
    { sessionHandle: 'ps_bad' }, { expiresInSeconds: 86401 }, { expiresInSeconds: 0 },
    { platformAccountId: 'pa_untrusted' }, { created: 'true' }, { campusRole: 'student' },
  ])('rejects malformed platform replies and cancels the transaction even when no handle can be trusted (%o)', async (override) => {
    const f = fixture();
    f.request.mockImplementation(async (path) => path === 'campus-login/start' ? TRANSACTION
      : path === 'campus-login/complete' ? { ...SESSION_REPLY, ...override } : {});
    await expect(f.signIn(input())).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_INVALID_RESPONSE' });
    expect(f.request.mock.calls.filter(([path]) => path === 'campus-login/cancel')).toHaveLength(1);
    expect(f.createBinding).not.toHaveBeenCalled();
  });
});

describe('LMS binding ownership and partial availability', () => {
  it('reuses the authenticated school session through the encrypted existing binding service without a second password request', async () => {
    const docs = new Map<string, Record<string, unknown>>();
    const snapshot = (path: string) => ({ exists: docs.has(path), data: () => structuredClone(docs.get(path)) });
    const db: TronClassBindingStore = {
      doc: path => ({ path, get: async () => snapshot(path) }),
      runTransaction: async work => work({ get: async ref => snapshot(ref.path), set: (ref, row) => { docs.set(ref.path, structuredClone(row)); } }),
    };
    const f = fixture();
    const nativeFetch = vi.fn(async (url: string) => new Response(JSON.stringify(url.endsWith('/api/login') ? { id: 999 }
      : { id: 57, login_name: 's1234567', role: 'teacher' }), {
      status: 200, headers: { 'Content-Type': 'application/json', 'set-cookie': 'session=school-private-cookie; Path=/' },
    }));
    const login = createPuCampusGateway({ fetch: nativeFetch }).loginTronClass;
    const signIn = createTronClassCampusSignIn({ ...f.dependencies, login,
      createBinding: verifiedLogin => createTronClassBindingService({ db, login: verifiedLogin, now: () => NOW, encryptionSecret: SECRET }),
    });
    await expect(signIn(input())).resolves.toMatchObject({ lms: { status: 'connected' } });
    expect(nativeFetch.mock.calls.map(([url]) => url)).toEqual(['https://tronclass.pu.edu.tw/api/login', 'https://tronclass.pu.edu.tw/api/profile']);
    const records = JSON.stringify([...docs]);
    for (const privateValue of [PASSWORD, 'school-private-cookie', 'membership', 'teacher', '_puSessions', 'users/']) expect(records).not.toContain(privateValue);
    expect([...docs.keys()].every(path => /^_tronClass(?:Bindings|LoginAttempts)\//.test(path))).toBe(true);
    expect([...docs.values()].find(row => row.sealedCookies)).toMatchObject({ ownerKey: `platform:${ACCOUNT}`, schoolId: 'pu', userId: 57 });
  });

  it('keeps a successful platform login when own-coursework connection is temporarily unavailable', async () => {
    const f = fixture();
    f.binding.connect.mockRejectedValue(new NuniError(503, 'TRONCLASS_RETENTION_REQUIRED'));
    await expect(f.signIn(input())).resolves.toMatchObject({ session: { sessionHandle: HANDLE },
      lms: { status: 'needs-connection', reason: 'TRONCLASS_CONNECTION_UNAVAILABLE' } });
    expect(f.request.mock.calls.some(([path]) => path === 'logout' || path === 'campus-login/cancel')).toBe(false);
  });

  it('preserves a different existing TronClass user instead of silently replacing it at login', async () => {
    const f = fixture();
    f.binding.getStatus.mockResolvedValue({ ...status(true), account: 's7654321' });
    f.binding.requireSchoolBinding.mockResolvedValue({ schoolId: 'pu', revision: REVISION, account: 's7654321', userId: 58,
      userName: '他人', cookies: {}, expiresAt: new Date(NOW + 3600_000).toISOString() });
    await expect(f.signIn(input())).resolves.toMatchObject({ lms: { status: 'needs-connection', reason: 'TRONCLASS_ACCOUNT_CONFLICT' } });
    expect(f.binding.connect).not.toHaveBeenCalled();
  });

  it('keeps the same TronClass user connected when the account was typed another way', async () => {
    const f = fixture();
    // The earlier connection was typed as a student number; this login used another account spelling.
    f.binding.getStatus.mockResolvedValue({ ...status(true), account: '410123456' });
    f.binding.requireSchoolBinding.mockResolvedValue({ schoolId: 'pu', revision: REVISION, account: '410123456', userId: 57,
      userName: '校園使用者', cookies: {}, expiresAt: new Date(NOW + 3600_000).toISOString() });
    await expect(f.signIn(input())).resolves.toMatchObject({ lms: { status: 'connected' } });
    expect(f.binding.connect).toHaveBeenCalledOnce();
  });

  it('also detects a different school subject behind the same spelling of a connected account', async () => {
    const f = fixture();
    f.binding.getStatus.mockResolvedValue(status(true));
    f.binding.requireSchoolBinding.mockResolvedValue({ schoolId: 'pu', revision: REVISION, account: 's1234567', userId: 58,
      userName: '他人', cookies: {}, expiresAt: new Date(NOW + 3600_000).toISOString() });
    await expect(f.signIn(input())).resolves.toMatchObject({ lms: { status: 'needs-connection', reason: 'TRONCLASS_ACCOUNT_CONFLICT' } });
    expect(f.binding.connect).not.toHaveBeenCalled();
  });

  it('does not turn an account closure barrier into a partial-success login', async () => {
    const f = fixture();
    f.binding.getStatus.mockRejectedValue(new NuniError(401, 'SIGN_IN_REQUIRED'));
    await expect(f.signIn(input())).rejects.toMatchObject({ code: 'SIGN_IN_REQUIRED' });
    expect(f.request.mock.calls.some(([path]) => path === 'logout')).toBe(true);
  });
});

describe('cancellation and unknown completion', () => {
  it('does not send credentials or create a transaction for an abandoned request', async () => {
    const f = fixture();
    const controller = new AbortController();
    controller.abort(new Error(PASSWORD));
    await expect(f.signIn(input(), { signal: controller.signal })).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_CANCELLED' });
    expect(f.request).not.toHaveBeenCalled();
    expect(f.login).not.toHaveBeenCalled();
  });

  it('ignores a late school gateway result and cancels the pending transaction', async () => {
    const f = fixture();
    const controller = new AbortController();
    let finish!: (session: TronClassSession) => void;
    f.login.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const pending = f.signIn(input(), { signal: controller.signal });
    const failed = expect(pending).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_CANCELLED' });
    await vi.waitFor(() => expect(f.login).toHaveBeenCalledOnce());
    controller.abort(new Error(PASSWORD));
    await failed;
    finish(source());
    await Promise.resolve();
    expect(f.request.mock.calls.map(([path]) => path)).toEqual(['campus-login/start', 'campus-login/cancel']);
    expect(f.createBinding).not.toHaveBeenCalled();
  });

  it('cancels a completion with an unknown outcome and revokes a late returned new handle', async () => {
    const f = fixture();
    const controller = new AbortController();
    let finish!: (value: unknown) => void;
    f.request.mockImplementation(async (path) => {
      if (path === 'campus-login/start') return TRANSACTION;
      if (path === 'campus-login/complete') return new Promise(resolve => { finish = resolve; });
      return {};
    });
    const pending = f.signIn(input(), { signal: controller.signal });
    const failed = expect(pending).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_CANCELLED' });
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    controller.abort();
    await failed;
    expect(f.request.mock.calls.filter(([path]) => path === 'campus-login/cancel')).toHaveLength(1);
    finish(SESSION_REPLY);
    await vi.waitFor(() => expect(f.request.mock.calls.filter(([path]) => path === 'logout')).toHaveLength(1));
    expect(f.createBinding).not.toHaveBeenCalled();
  });

  it('cancels a late start response before the school password is sent', async () => {
    const f = fixture();
    const controller = new AbortController();
    let finish!: (value: unknown) => void;
    f.request.mockImplementation(async (path) => path === 'campus-login/start' ? new Promise(resolve => { finish = resolve; }) : {});
    const pending = f.signIn(input(), { signal: controller.signal });
    const failed = expect(pending).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_CANCELLED' });
    await vi.waitFor(() => expect(finish).toBeTypeOf('function'));
    controller.abort();
    await failed;
    finish(TRANSACTION);
    await vi.waitFor(() => expect(f.request.mock.calls.filter(([path]) => path === 'campus-login/cancel')).toHaveLength(1));
    expect(f.login).not.toHaveBeenCalled();
  });

  it('never retries complete after transport failure and retains an existing session on link failure', async () => {
    const f = fixture();
    f.request.mockImplementation(async (path) => {
      if (path === 'sessions/current') return { authenticated: true, platformAccountId: ACCOUNT, isPlatformOperator: false };
      if (path === 'campus-login/start') return TRANSACTION;
      if (path === 'campus-login/complete') throw new NuniError(503, 'CAMPUS_LOGIN_UNAVAILABLE');
      return {};
    });
    await expect(f.signIn(input({ mode: 'link-existing' }), { existingSession: { sessionHandle: EXISTING_HANDLE, expiresAt: NOW + 3600_000 } }))
      .rejects.toMatchObject({ code: 'CAMPUS_LOGIN_UNAVAILABLE' });
    expect(f.request.mock.calls.filter(([path]) => path === 'campus-login/complete')).toHaveLength(1);
    expect(f.request.mock.calls.filter(([path]) => path === 'campus-login/cancel')).toHaveLength(1);
    expect(f.request.mock.calls.some(([path]) => path === 'logout')).toBe(false);
  });

  it('wires the runtime platform transport to fixed server endpoints without credentials or automatic retry', async () => {
    const f = fixture();
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const path = String(url).replace('https://api.nuni.tw/v1/auth/platform/', '');
      expect(String(init?.body ?? '')).not.toContain(PASSWORD);
      expect(init).toMatchObject({ cache: 'no-store', redirect: 'error' });
      if (path === 'campus-login/complete') return new Response(JSON.stringify({ error: { code: 'CAMPUS_LOGIN_UNAVAILABLE' } }), {
        status: 503, headers: { 'Content-Type': 'application/json' },
      });
      return new Response(JSON.stringify(path === 'campus-login/start' ? TRANSACTION : { status: 'cancelled' }), {
        status: 200, headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);
    const signIn = createTronClassCampusSignIn({ login: f.login, createBinding: f.createBinding, now: () => NOW });
    await expect(signIn(input())).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_UNAVAILABLE' });
    expect(fetchMock.mock.calls.map(([url]) => String(url))).toEqual([
      'https://api.nuni.tw/v1/auth/platform/campus-login/start',
      'https://api.nuni.tw/v1/auth/platform/campus-login/complete',
      'https://api.nuni.tw/v1/auth/platform/campus-login/cancel',
    ]);
  });
});

describe('one-time delivery of the short-lived platform session', () => {
  const session = () => ({ sessionHandle: HANDLE, expiresAt: Date.now() + 180_000 });
  const response = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
    status, headers: { 'Content-Type': 'application/json' },
  });

  it('extends only the same authenticated handle through the fixed delivery endpoint', async () => {
    const fetchMock = vi.fn(async () => response({ sessionHandle: HANDLE, expiresInSeconds: 86400 }));
    vi.stubGlobal('fetch', fetchMock);
    const started = Date.now();
    const delivered = await deliverTronClassCampusSession(session());
    expect(delivered.sessionHandle).toBe(HANDLE);
    expect(delivered.expiresAt).toBeGreaterThanOrEqual(started + 86400_000);
    expect(delivered.expiresAt).toBeLessThanOrEqual(Date.now() + 86400_000);
    expect(fetchMock).toHaveBeenCalledExactlyOnceWith('https://api.nuni.tw/v1/auth/platform/campus-login/deliver',
      expect.objectContaining({ method: 'POST', body: '{}', cache: 'no-store', redirect: 'error',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Platform ${HANDLE}` } }));
  });

  it.each([
    { sessionHandle: EXISTING_HANDLE }, { expiresInSeconds: 0 }, { expiresInSeconds: 86401 },
    { expiresInSeconds: 3.5 }, { expiresInSeconds: '86400' }, { platformAccountId: ACCOUNT },
  ])('rejects a substituted handle or invalid delivery lifetime/shape (%o)', async (override) => {
    const fetchMock = vi.fn(async () => response({ sessionHandle: HANDLE, expiresInSeconds: 86400, ...override }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(deliverTronClassCampusSession(session())).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_INVALID_RESPONSE' });
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('rejects an expired or pending-logout handle before sending a delivery request', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    await expect(deliverTronClassCampusSession({ ...session(), expiresAt: Date.now() - 1 }))
      .rejects.toMatchObject({ code: 'CAMPUS_LOGIN_REAUTH_REQUIRED' });
    await expect(deliverTronClassCampusSession({ ...session(), pendingLogout: true }))
      .rejects.toMatchObject({ code: 'CAMPUS_LOGIN_REAUTH_REQUIRED' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('does not retry a rejected or unavailable delivery and leaves cleanup to its BFF caller', async () => {
    for (const status of [401, 503]) {
      const code = status === 401 ? 'CAMPUS_LOGIN_REAUTH_REQUIRED' : 'CAMPUS_LOGIN_UNAVAILABLE';
      const fetchMock = vi.fn(async () => response({ error: { code } }, status));
      vi.stubGlobal('fetch', fetchMock);
      await expect(deliverTronClassCampusSession(session())).rejects.toMatchObject({ code });
      expect(fetchMock).toHaveBeenCalledOnce();
    }
  });

  it('respects caller cancellation before and during delivery, even if transport ignores abort', async () => {
    const controller = new AbortController();
    let finish!: (value: Response) => void;
    const fetchMock = vi.fn(() => new Promise<Response>(resolve => { finish = resolve; }));
    vi.stubGlobal('fetch', fetchMock);
    const pending = deliverTronClassCampusSession(session(), { signal: controller.signal });
    const rejected = expect(pending).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_CANCELLED' });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    controller.abort(new Error(PASSWORD));
    await rejected;
    await expect(deliverTronClassCampusSession(session(), { signal: controller.signal }))
      .rejects.toMatchObject({ code: 'CAMPUS_LOGIN_CANCELLED' });
    finish(response({ sessionHandle: HANDLE, expiresInSeconds: 86400 }));
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalledOnce();
  });

  it('bounds an unresponsive delivery without automatically replaying it', async () => {
    vi.useFakeTimers();
    const fetchMock = vi.fn(() => new Promise<Response>(() => {}));
    vi.stubGlobal('fetch', fetchMock);
    const pending = deliverTronClassCampusSession(session());
    const rejected = expect(pending).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_UNAVAILABLE' });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce());
    await vi.advanceTimersByTimeAsync(10_000);
    await rejected;
    expect(fetchMock).toHaveBeenCalledOnce();
  });
});

describe('one-time e-campus timetable handoff at login', () => {
  const CAPTURE = { studentId: '411012345', cookies: { SID: 'server-only-ecampus-cookie' }, fetchedAt: NOW,
    timetable: { success: true as const, semester: '1151', partial: true, courses: [
      { name: '資料庫系統', code: '1234', meetings: [{ dayOfWeek: 5, startPeriod: 3, endPeriod: 4,
        startTime: '10:10', endTime: '12:00', location: '教室 A' }] },
      { name: '服務學習', code: '3456', meetings: [] },
    ] } };
  const RECEIPT = { kind: 'pu-timetable-login' as const, token: Buffer.alloc(32, 8).toString('base64url'),
    accountId: ACCOUNT, bindingRevision: REVISION, expiresAt: new Date(NOW + 10 * 60_000).toISOString() };
  const withUserNo = () => ({ ...source(), profileUserNo: '411012345' });

  it('reads once after TronClass accepts the account, then hands off only an opaque receipt after binding succeeds', async () => {
    const f = fixture();
    f.login.mockResolvedValue(withUserNo());
    const readCourseTimes = vi.fn(async () => CAPTURE);
    const writeTimetableLogin = vi.fn(async () => RECEIPT);
    const result = await createTronClassCampusSignIn({ ...f.dependencies, readCourseTimes, writeTimetableLogin })(
      input(), { readCourseTimes: true });
    expect(result).toMatchObject({ platformAccountId: ACCOUNT, lms: { status: 'connected' }, timetableLogin: RECEIPT });
    expect(result).not.toHaveProperty('courseTimes');
    expect(readCourseTimes).toHaveBeenCalledExactlyOnceWith({
      account: 's1234567', password: PASSWORD, profileUserNo: '411012345', signal: expect.any(AbortSignal),
    });
    expect(readCourseTimes.mock.invocationCallOrder[0]).toBeGreaterThan(f.login.mock.invocationCallOrder[0]);
    expect(writeTimetableLogin).toHaveBeenCalledExactlyOnceWith({
      ownerKey: `platform:${ACCOUNT}`, bindingRevision: REVISION, studentId: '411012345',
      result: { cookies: CAPTURE.cookies, timetable: CAPTURE.timetable, fetchedAt: NOW }, signal: expect.any(AbortSignal),
    });
    expect(writeTimetableLogin.mock.invocationCallOrder[0]).toBeGreaterThan(f.binding.connect.mock.invocationCallOrder[0]);
    expect(JSON.stringify(f.request.mock.calls)).not.toMatch(/411012345|資料庫系統|fixture-school-password|server-only-ecampus-cookie/);
    expect(JSON.stringify(result)).not.toMatch(/411012345|資料庫系統|fixture-school-password|server-only-ecampus-cookie|coursePage/);
    expect(f.login).toHaveBeenCalledTimes(1);
  });

  it('hands off the actual login-time timetable without a second school login or course read', async () => {
    const f = fixture();
    f.login.mockResolvedValue(withUserNo());
    const courseUrl = 'https://alcat.pu.edu.tw/stu_query/query_course.html';
    const coursePage = `
<html><body>
<div>班級(Class)：資管三A&#12288;學號(Student No.)：411012345&#12288;姓名(Student Name)：測試學生</div>
<div>114學年度 第1學期 選課資料</div>
<table><tr><td>導覽</td></tr></table>
<table>
  <tr><th>選課代號<br>Course Code</th><th>開課班級</th><th>科目名稱 Course</th><th>選別</th><th>學分 Credits</th><th>上課時間/地點</th><th>授課教師</th></tr>
  <tr><td>1234</td><td>資管三A</td><td>資料庫系統Database Systems</td><td>必</td><td>3</td><td>五(Fri)3,4:主顧樓306</td><td>wang@pu.edu.tw</td></tr>
</table>
</body></html>`;
    const fetch = vi.fn(async (url: string, init?: RequestInit) => {
      if (url === 'https://alcat.pu.edu.tw/') return new Response('<form action="index_check.php"></form>');
      if (url === 'https://alcat.pu.edu.tw/index_check.php' && init?.method === 'POST')
        return new Response('登入完成', { headers: { 'set-cookie': 'SID=server-only-ecampus-cookie; Path=/; HttpOnly' } });
      if (url === courseUrl) return new Response(coursePage);
      throw new Error('Unexpected school request');
    });
    const campus = createPuCampusGateway({ fetch });
    const timetableLogin = vi.spyOn(campus, 'loginStudentTimetable');
    const broadLogin = vi.spyOn(campus, 'loginStudent');
    const profileRead = vi.spyOn(campus, 'fetchStudentInfo');
    const writeTimetableLogin = vi.fn(async () => RECEIPT);
    const result = await createTronClassCampusSignIn({
      ...f.dependencies, readCourseTimes: createEcampusLoginCourseRead({ gateway: campus, now: () => NOW }),
      writeTimetableLogin,
    })(input(), { readCourseTimes: true });
    expect(f.login).toHaveBeenCalledTimes(1);
    expect(timetableLogin).toHaveBeenCalledExactlyOnceWith('s1234567', PASSWORD, expect.objectContaining({
      expectedStudentId: '411012345', accountFromTronClass: true,
    }));
    expect(broadLogin).not.toHaveBeenCalled();
    expect(profileRead).not.toHaveBeenCalled();
    expect(fetch.mock.calls.filter(([, init]) => init?.method === 'POST')).toHaveLength(1);
    expect(fetch.mock.calls.filter(([url]) => url === courseUrl)).toHaveLength(1);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(writeTimetableLogin).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      ownerKey: `platform:${ACCOUNT}`, bindingRevision: REVISION, studentId: '411012345',
      result: { cookies: { SID: 'server-only-ecampus-cookie' }, fetchedAt: NOW,
        timetable: { success: true, semester: '1141', partial: false, courses: [{
          code: '1234', name: '資料庫系統Database Systems', credit: 3, meetings: [{ dayOfWeek: 5,
            startPeriod: 3, endPeriod: 4, startTime: '10:10', endTime: '12:00', location: '主顧樓306' }],
        }] } },
    }));
    expect(result).toMatchObject({ platformAccountId: ACCOUNT, lms: { status: 'connected' }, timetableLogin: RECEIPT });
    expect(result).not.toHaveProperty('courseTimes');
    expect(JSON.stringify(result)).not.toMatch(/411012345|資料庫系統|fixture-school-password|server-only-ecampus-cookie|coursePage/);
  });

  const SCHOOL_GRADES = () => ({
    success: true, allSemesters: ['1151'],
    grades: [{ semester: '1151', courseName: '資料庫系統', credits: 3, score: 91 }],
    cookies: { SID: 'grade-cookie-leak' }, mypuCookies: { MYPU: 'server-only-mypu' },
    error: 'private internal response', stack: 'Error: private stack', html: '<html>private</html>',
  });
  const loginRead = (readCreditAudit: PuOfficialCreditAuditSource['read']) => createEcampusLoginCourseRead({
    gateway: { loginStudentTimetable: vi.fn<PuTimetableCampusGateway['loginStudentTimetable']>()
      .mockResolvedValue({ cookies: CAPTURE.cookies, timetable: CAPTURE.timetable }) },
    readCreditAudit,
    readHistoricalGrades: vi.fn<EcampusLoginGradesRead>().mockResolvedValue(SCHOOL_GRADES()),
    now: () => NOW,
  });
  const PRIVATE_TEXT = /server-only-ecampus-cookie|server-only-mypu|audit-mypu|grade-cookie-leak|資料庫系統|historicalGrades|mypu|fixture-school-password/i;

  it('hands off public login-time grades, their fetch time and the MYPU session after a full read', async () => {
    const f = fixture();
    f.login.mockResolvedValue(withUserNo());
    const report = officialAuditFixture({ studentId: '411012345', fetchedAt: new Date(NOW).toISOString() });
    const writeTimetableLogin = vi.fn<NonNullable<TronClassCampusSignInDependencies['writeTimetableLogin']>>(async () => RECEIPT);
    const result = await createTronClassCampusSignIn({
      ...f.dependencies, writeTimetableLogin,
      readCourseTimes: loginRead(async () => ({ report, mypuCookies: { MYPU: 'audit-mypu' } })),
    })(input(), { readCourseTimes: true });
    expect(writeTimetableLogin).toHaveBeenCalledTimes(1);
    const written = writeTimetableLogin.mock.calls[0]![0].result as unknown as Record<string, unknown>;
    expect(written).toMatchObject({
      cookies: CAPTURE.cookies, fetchedAt: NOW, officialCreditAudit: report,
      mypuCookies: { MYPU: 'audit-mypu' }, historicalGradesFetchedAt: NOW,
      historicalGrades: { success: true, allSemesters: ['1151'], grades: [{ courseName: '資料庫系統', score: 91 }] },
    });
    const publicGrades = written.historicalGrades as Record<string, unknown>;
    for (const key of ['cookies', 'mypuCookies', 'error', 'stack', 'html']) expect(publicGrades).not.toHaveProperty(key);
    expect(JSON.stringify(publicGrades)).not.toMatch(/grade-cookie-leak|server-only-mypu|audit-mypu|private/);
    expect(result).toMatchObject({ platformAccountId: ACCOUNT, lms: { status: 'connected' }, timetableLogin: RECEIPT });
    expect(JSON.stringify(result)).not.toMatch(PRIVATE_TEXT);
    expect(JSON.stringify(f.request.mock.calls)).not.toMatch(PRIVATE_TEXT);
    expect(f.login).toHaveBeenCalledTimes(1);
  });

  it('still carries the MYPU session from grades when the audit failed', async () => {
    const f = fixture();
    f.login.mockResolvedValue(withUserNo());
    const writeTimetableLogin = vi.fn<NonNullable<TronClassCampusSignInDependencies['writeTimetableLogin']>>(async () => RECEIPT);
    const result = await createTronClassCampusSignIn({
      ...f.dependencies, writeTimetableLogin,
      readCourseTimes: loginRead(async () => { throw new Error('audit unavailable'); }),
    })(input(), { readCourseTimes: true });
    const written = writeTimetableLogin.mock.calls[0]![0].result as unknown as Record<string, unknown>;
    expect(written).toMatchObject({
      cookies: CAPTURE.cookies, mypuCookies: { MYPU: 'server-only-mypu' }, historicalGradesFetchedAt: NOW,
      historicalGrades: { success: true, grades: [{ courseName: '資料庫系統' }] },
    });
    expect(written).not.toHaveProperty('officialCreditAudit');
    expect(result).toMatchObject({ platformAccountId: ACCOUNT, timetableLogin: RECEIPT });
    expect(JSON.stringify(result)).not.toMatch(PRIVATE_TEXT);
  });

  it('never starts the optional read without opt-in or a verified student number', async () => {
    for (const [context, userNo] of [
      [{}, '411012345'], [{ readCourseTimes: true }, undefined], [{ readCourseTimes: true }, 'teacher-name'],
    ] as const) {
      const f = fixture();
      f.login.mockResolvedValue({ ...source(), ...(userNo ? { profileUserNo: userNo } : {}) });
      const readCourseTimes = vi.fn(async () => CAPTURE);
      const writeTimetableLogin = vi.fn(async () => RECEIPT);
      const result = await createTronClassCampusSignIn({ ...f.dependencies, readCourseTimes, writeTimetableLogin })(input(), context);
      expect(result).not.toHaveProperty('timetableLogin');
      expect(readCourseTimes).not.toHaveBeenCalled();
      expect(writeTimetableLogin).not.toHaveBeenCalled();
    }
  });

  it('does not start a PU timetable read for another enabled school', async () => {
    vi.stubEnv('TRONCLASS_LOGIN_SCHOOLS', 'thu');
    const f = fixture();
    f.login.mockResolvedValue({ ...withUserNo(), identityEvidence: {
      schoolId: 'thu', source: 'authenticated-profile', issuer: 'https://ilearn.thu.edu.tw', subject: '57',
    } });
    const readCourseTimes = vi.fn(async () => CAPTURE);
    const writeTimetableLogin = vi.fn(async () => RECEIPT);
    const result = await createTronClassCampusSignIn({ ...f.dependencies, readCourseTimes, writeTimetableLogin })(
      input({ schoolId: 'thu' }), { readCourseTimes: true });
    expect(result).not.toHaveProperty('timetableLogin');
    expect(readCourseTimes).not.toHaveBeenCalled();
    expect(writeTimetableLogin).not.toHaveBeenCalled();
  });

  it('publishes a failed-attempt receipt after a failed or empty E-campus read without repeating the read', async () => {
    for (const outcome of [async () => null, async () => { throw new Error('e-campus down'); }]) {
      const f = fixture();
      f.login.mockResolvedValue(withUserNo());
      const readCourseTimes = vi.fn(outcome);
      const writeTimetableLogin = vi.fn(async () => RECEIPT);
      const result = await createTronClassCampusSignIn({ ...f.dependencies, readCourseTimes, writeTimetableLogin })(
        input(), { readCourseTimes: true });
      expect(result).toMatchObject({ platformAccountId: ACCOUNT, lms: { status: 'connected' }, timetableLogin: RECEIPT });
      expect(readCourseTimes).toHaveBeenCalledTimes(1);
      expect(writeTimetableLogin).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
        studentId: '411012345', result: null,
      }));
    }
  });

  it('does not hand off a capture whose student differs from the verified profile', async () => {
    const f = fixture();
    f.login.mockResolvedValue(withUserNo());
    const readCourseTimes = vi.fn(async () => ({ ...CAPTURE, studentId: '499999999' }));
    const writeTimetableLogin = vi.fn(async () => RECEIPT);
    await createTronClassCampusSignIn({ ...f.dependencies, readCourseTimes, writeTimetableLogin })(input(), { readCourseTimes: true });
    expect(writeTimetableLogin).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ studentId: '411012345', result: null }));
  });

  it('keeps a successful platform login if the optional handoff writer fails', async () => {
    const f = fixture();
    f.login.mockResolvedValue(withUserNo());
    const readCourseTimes = vi.fn(async () => CAPTURE);
    const writeTimetableLogin = vi.fn(async () => { throw new Error('temporary private-store failure'); });
    const result = await createTronClassCampusSignIn({ ...f.dependencies, readCourseTimes, writeTimetableLogin })(
      input(), { readCourseTimes: true });
    expect(result).toMatchObject({ platformAccountId: ACCOUNT, lms: { status: 'connected' } });
    expect(result).not.toHaveProperty('timetableLogin');
    expect(readCourseTimes).toHaveBeenCalledTimes(1);
    expect(writeTimetableLogin).toHaveBeenCalledTimes(1);
  });

  it('never writes a timetable receipt without a successful same-login binding', async () => {
    const f = fixture();
    f.login.mockResolvedValue(withUserNo());
    f.binding.connect.mockRejectedValue(new NuniError(409, 'TRONCLASS_BINDING_CHANGED'));
    const readCourseTimes = vi.fn(async () => CAPTURE);
    const writeTimetableLogin = vi.fn(async () => RECEIPT);
    const result = await createTronClassCampusSignIn({ ...f.dependencies, readCourseTimes, writeTimetableLogin })(input(), { readCourseTimes: true });
    expect(result.lms.status).toBe('needs-connection');
    expect(result).not.toHaveProperty('timetableLogin');
    expect(writeTimetableLogin).not.toHaveBeenCalled();
  });

  it.each([
    { accountId: OTHER_ACCOUNT }, { bindingRevision: 'b'.repeat(32) }, { expiresAt: new Date(NOW - 1).toISOString() },
  ])('drops a handoff receipt outside the completed login scope: %j', async patch => {
    const f = fixture();
    f.login.mockResolvedValue(withUserNo());
    const result = await createTronClassCampusSignIn({ ...f.dependencies,
      readCourseTimes: async () => CAPTURE, writeTimetableLogin: async () => ({ ...RECEIPT, ...patch }),
    })(input(), { readCourseTimes: true });
    expect(result).toMatchObject({ platformAccountId: ACCOUNT, lms: { status: 'connected' } });
    expect(result).not.toHaveProperty('timetableLogin');
  });

  it('does not start E-campus reads or handoffs when TronClass authentication fails', async () => {
    const f = fixture();
    f.login.mockRejectedValue(new PuCampusError('credentials', '帳號或密碼錯誤', { stage: 'submit' }));
    const readCourseTimes = vi.fn(async () => CAPTURE);
    const writeTimetableLogin = vi.fn(async () => RECEIPT);
    await expect(createTronClassCampusSignIn({ ...f.dependencies, readCourseTimes, writeTimetableLogin })(input(), { readCourseTimes: true }))
      .rejects.toMatchObject({ code: 'CAMPUS_LOGIN_INVALID_CREDENTIALS' });
    expect(readCourseTimes).not.toHaveBeenCalled();
    expect(writeTimetableLogin).not.toHaveBeenCalled();
  });

  it('stops the E-campus read when the platform login is abandoned', async () => {
    const f = fixture();
    f.login.mockResolvedValue(withUserNo());
    let seen: AbortSignal | undefined;
    const readCourseTimes = vi.fn(({ signal }: { signal: AbortSignal }) => {
      seen = signal;
      return new Promise<null>(resolve => signal.addEventListener('abort', () => resolve(null)));
    });
    const writeTimetableLogin = vi.fn(async () => RECEIPT);
    f.request.mockImplementation(async (path) => {
      if (path === 'campus-login/start') return TRANSACTION;
      if (path === 'campus-login/complete') throw new NuniError(503, 'CAMPUS_LOGIN_UNAVAILABLE');
      return { status: 'cancelled' };
    });
    await expect(createTronClassCampusSignIn({ ...f.dependencies, readCourseTimes, writeTimetableLogin })(input(), { readCourseTimes: true }))
      .rejects.toMatchObject({ code: 'CAMPUS_LOGIN_UNAVAILABLE' });
    expect(seen?.aborted).toBe(true);
    expect(writeTimetableLogin).not.toHaveBeenCalled();
  });

  it('does not deliver a receipt that completes after cancellation', async () => {
    const f = fixture();
    f.login.mockResolvedValue(withUserNo());
    const controller = new AbortController();
    let finish!: (value: typeof RECEIPT) => void;
    const writeTimetableLogin = vi.fn(() => new Promise<typeof RECEIPT>(resolve => { finish = resolve; }));
    const pending = createTronClassCampusSignIn({ ...f.dependencies, readCourseTimes: async () => CAPTURE, writeTimetableLogin })(
      input(), { readCourseTimes: true, signal: controller.signal });
    const rejected = expect(pending).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_CANCELLED' });
    await vi.waitFor(() => expect(writeTimetableLogin).toHaveBeenCalledTimes(1));
    controller.abort();
    await rejected;
    finish(RECEIPT);
    expect(f.binding.disconnect).toHaveBeenCalledTimes(1);
  });
});
