// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { NuniError } from '@campus/shared/src/nuni';
import { createGoogleLoginDeliveryRoute, googleLoginPendingCookie, stageGoogleLogin } from './googleLoginDelivery';
import { createCampusAccountLoginRoutes, CAMPUS_LOGIN_COOKIE } from './campusAccountLogin';
import { createCampusLoginHandoffStore } from '../server/campusLoginHandoff';
import type { RateLimitFirestore } from '../server/loginRateLimit';
import { LOGIN_COOKIE, SESSION_COOKIE, openCookie, sealCookie, type PlatformSession } from './server';
import { POLICY_VERSION } from '../legal';
import { GOOGLE_LOGIN_DELIVERY_PATH } from '../googleLoginDeliveryContract';
import { startGoogle } from './oauth';
vi.mock('../server/tronClassCampusSignIn', () => ({ getTronClassCampusLoginCapability: vi.fn(),
  signInWithTronClassCampus: vi.fn(), deliverTronClassCampusSession: vi.fn() }));
const flow = 'f'.repeat(43), loginState = 's'.repeat(43), handle = 'ps_' + 'g'.repeat(43);
const accountId = 'pa_11111111-1111-4111-8111-111111111111';
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; }
function ledger() {
  const rows = new Map<string, Record<string, unknown>>(); let queue = Promise.resolve();
  const db: RateLimitFirestore = { doc: path => ({ path }), runTransaction: work => {
    const next = queue.then(() => work({ get: async ref => ({ exists: rows.has(ref.path!), data: () => rows.get(ref.path!)! }),
      set: (ref, value, options) => rows.set(ref.path!, { ...(options?.merge ? rows.get(ref.path!) : {}), ...value }) }));
    queue = next.then(() => {}, () => {}); return next;
  } };
  return createCampusLoginHandoffStore(db);
}
function fixture(store = ledger()) {
  let now = Date.now();
  const session: PlatformSession = { sessionHandle: handle, expiresAt: now + 3600_000,
    consent: { version: POLICY_VERSION, acceptedAt: now, audience: 'adult' } };
  const login = { state: loginState, transactionId: 'pt_' + 't'.repeat(43), expiresAt: now + 600_000,
    consent: session.consent, returnUrl: '/food?campus=pu#order' };
  const staged = stageGoogleLogin(session, login, now);
  const state = new URL(staged.headers.get('location')!).searchParams.get('state')!;
  const name = googleLoginPendingCookie(state);
  const pending = openCookie(name, staged.cookies.get(name)!.value)!;
  const cookie = (change?: Record<string, unknown>, extra = '') => `${LOGIN_COOKIE}=${sealCookie(LOGIN_COOKIE, login)}; ${name}=${sealCookie(name, { ...pending, ...change })}${extra}`;
  const deps = { now: () => now, enabled: vi.fn(() => true), begin: vi.fn(store.beginUnclaimed), create: vi.fn(store.create),
    consume: vi.fn(store.consume), claim: vi.fn(store.claimDelivery), validate: vi.fn(async () => accountId), revoke: vi.fn(async () => {}) };
  return { session, login, state, name, pending, cookie, staged, deps, deliver: createGoogleLoginDeliveryRoute(deps),
    setNow: (value: number) => { now = value; }, now: () => now, store };
}
function request(state: string, cookie: string, options: { body?: unknown; origin?: string; signal?: AbortSignal; method?: string; query?: string } = {}) {
  return new NextRequest('https://nuni.tw' + GOOGLE_LOGIN_DELIVERY_PATH + (options.query ?? ''), {
    method: options.method ?? 'POST', signal: options.signal,
    headers: { origin: options.origin ?? 'https://nuni.tw', 'content-type': 'application/json', cookie },
    ...(options.method === 'GET' ? {} : { body: JSON.stringify(options.body ?? { state, browserFlow: flow }) }),
  });
}
beforeEach(() => { vi.stubEnv('WEB_PUBLIC_ORIGIN', 'https://nuni.tw'); vi.stubEnv('BFF_SESSION_SECRET', 'test-session-secret-longer-than-thirty-two-characters'); });
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('stages only an encrypted 60-second pending session, then activates once after fresh POST validation', async () => {
  const f = fixture();
  expect(f.staged.cookies.has(SESSION_COOKIE)).toBe(false); expect(f.staged.cookies.has(LOGIN_COOKIE)).toBe(false);
  expect(f.pending).toMatchObject({ loginState, returnUrl: '/food?campus=pu#order', expiresAt: f.now() + 60_000 });
  expect(f.staged.cookies.get(f.name)).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/' });
  expect(f.staged.cookies.get(f.name)!.maxAge).toBeLessThanOrEqual(60);
  expect(f.staged.headers.get('location')).not.toContain(handle);
  expect(f.pending).not.toHaveProperty('idToken'); expect(f.pending).not.toHaveProperty('password');
  const delivered = await f.deliver(request(f.state, f.cookie()));
  expect(await delivered.json()).toEqual({ returnUrl: '/food?campus=pu#order' });
  expect(openCookie(SESSION_COOKIE, delivered.cookies.get(SESSION_COOKIE)?.value)).toMatchObject(f.session);
  expect(f.deps.validate).toHaveBeenCalledTimes(1); expect(f.deps.claim).toHaveBeenCalledTimes(1);
  expect(delivered.cookies.has(LOGIN_COOKIE)).toBe(false); expect(delivered.cookies.has(f.name)).toBe(false);
});
it.each(['signed-in', 'same-delivered-session', 'pending-logout'])('never overwrites %s, before creating a new epoch', async kind => {
  const f = fixture(); const current = { ...f.session, sessionHandle: kind === 'same-delivered-session' ? handle : 'ps_' + 'b'.repeat(43),
    ...(kind === 'pending-logout' ? { pendingLogout: true } : {}) };
  const result = await f.deliver(request(f.state, f.cookie(undefined, `; ${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, current)}`)));
  expect(await result.json()).toEqual({ error: 'SESSION_CHANGED' });
  expect(result.cookies.has(SESSION_COOKIE)).toBe(false); expect(f.deps.begin).not.toHaveBeenCalled(); expect(f.deps.revoke).not.toHaveBeenCalled();
});
it('rejects stale Google state before it can supersede a newer Google browser epoch', async () => {
  const f = fixture();
  const current = `${LOGIN_COOKIE}=${sealCookie(LOGIN_COOKIE, { ...f.login, state: 'n'.repeat(43) })}; ${f.name}=${sealCookie(f.name, f.pending)}`;
  const response = await f.deliver(request(f.state, current));
  expect(await response.json()).toEqual({ error: 'GOOGLE_LOGIN_EXPIRED' }); expect(f.deps.begin).not.toHaveBeenCalled();
});
it.each(['expiry', 'future-issue', 'old-consent', 'wrong-state', 'wrong-session'])('rejects malformed or stale pending proof: %s', async kind => {
  const f = fixture();
  const changes = kind === 'expiry' ? { expiresAt: f.now() } : kind === 'future-issue' ? { issuedAt: f.now() + 1 }
    : kind === 'old-consent' ? { session: { ...f.session, consent: { ...f.session.consent, version: 'obsolete' } } }
      : kind === 'wrong-state' ? { state: 'x'.repeat(43) } : { session: { ...f.session, sessionHandle: 'invalid' } };
  const response = await f.deliver(request(f.state, f.cookie(changes)));
  expect(response.status).toBe(409); expect(f.deps.begin).not.toHaveBeenCalled(); expect(f.deps.validate).not.toHaveBeenCalled();
});
it('replay cannot consume or revoke a session already delivered to the browser', async () => {
  const f = fixture(); await f.deliver(request(f.state, f.cookie()));
  const replay = await f.deliver(request(f.state, f.cookie()));
  expect(replay.status).toBe(409); expect(replay.cookies.has(SESSION_COOKIE)).toBe(false);
  expect(f.deps.revoke).not.toHaveBeenCalled(); expect(f.deps.validate).toHaveBeenCalledTimes(1);
});
it('a consumed Google state replay cannot invalidate a newer pending campus epoch', async () => {
  const f = fixture(); await f.deliver(request(f.state, f.cookie()));
  const nextState = 'n'.repeat(43), nextHandle = 'ps_' + 'n'.repeat(43);
  await f.store.begin(flow, nextState, f.now());
  await f.store.create(nextState, nextHandle, f.now() + 60_000, flow);
  await f.store.consume(nextState, nextHandle, f.now(), flow);
  const replay = await f.deliver(request(f.state, f.cookie()));
  expect(replay.status).toBe(409);
  await expect(f.store.claimDelivery(flow, nextState, f.now())).resolves.toBeUndefined();
  expect(f.deps.revoke).not.toHaveBeenCalled();
});
it('a disabled Google entry never changes another pending browser epoch', async () => {
  const f = fixture(); f.deps.enabled.mockReturnValue(false);
  const result = await f.deliver(request(f.state, f.cookie()));
  expect(await result.json()).toEqual({ error: 'SIGN_IN_UNAVAILABLE' });
  expect(f.deps.begin).not.toHaveBeenCalled(); expect(f.deps.revoke).not.toHaveBeenCalled();
});
it('reports expiry clearly if TTL ends immediately before constructing the timeout', async () => {
  const f = fixture();
  f.deps.enabled.mockImplementation(() => { f.setNow(f.now() + 60_000); return true; });
  const result = await f.deliver(request(f.state, f.cookie()));
  expect(await result.json()).toEqual({ error: 'GOOGLE_LOGIN_EXPIRED' }); expect(f.deps.begin).not.toHaveBeenCalled();
});
it('revokes only an owned un-delivered session after fresh principal validation fails', async () => {
  const f = fixture(); f.deps.validate.mockRejectedValueOnce(new NuniError(401, 'SIGN_IN_REQUIRED'));
  const result = await f.deliver(request(f.state, f.cookie()));
  expect(result.status).toBe(401); expect(result.cookies.has(SESSION_COOKIE)).toBe(false);
  expect(f.deps.revoke).toHaveBeenCalledExactlyOnceWith(f.session);
  await f.deliver(request(f.state, f.cookie())); expect(f.deps.revoke).toHaveBeenCalledTimes(1);
});
it.each(['expired', 'abort'])('does not deliver after %s while validation is pending, even if transport ignores cancellation', async change => {
  const f = fixture(); const wait = deferred<string>(); const began = deferred<void>();
  f.deps.validate.mockImplementationOnce(async () => { began.resolve(); return wait.promise; });
  const controller = new AbortController(); const pending = f.deliver(request(f.state, f.cookie(), { signal: controller.signal }));
  await began.promise;
  if (change === 'expired') f.setNow(f.now() + 60_001); else controller.abort();
  wait.resolve(accountId); const result = await pending;
  expect(result.cookies.has(SESSION_COOKIE)).toBe(false); expect(f.deps.claim).not.toHaveBeenCalled();
  expect(f.deps.revoke).toHaveBeenCalledExactlyOnceWith(f.session);
});
it('separate staged callbacks cannot overwrite each other’s pending cookie', () => {
  const f = fixture(); const second = stageGoogleLogin({ ...f.session, sessionHandle: 'ps_' + 'b'.repeat(43) }, { ...f.login, state: 'b'.repeat(43) });
  const state = new URL(second.headers.get('location')!).searchParams.get('state')!;
  expect(googleLoginPendingCookie(state)).not.toBe(f.name);
  expect(f.staged.cookies.has(googleLoginPendingCookie(state))).toBe(false); expect(second.cookies.has(f.name)).toBe(false);
});
it.each([{ origin: 'https://outside.example' }, { method: 'GET' }, { query: '?state=extra' }, { body: { state: loginState } }])('rejects a malformed/foreign delivery before any ledger mutation: %j', async options => {
  const f = fixture(); const result = await f.deliver(request(f.state, f.cookie(), options));
  expect(result.status).toBeGreaterThanOrEqual(400); expect(f.deps.begin).not.toHaveBeenCalled(); expect(result.cookies.has(SESSION_COOKIE)).toBe(false);
});

function campus(store: ReturnType<typeof ledger>) {
  const campusHandle = 'ps_' + 'c'.repeat(43), state = 'c'.repeat(43);
  const deps = { capability: async () => ({ available: true, schoolId: 'pu' as const, provider: 'tronclass' as const }),
    signIn: async () => ({ session: { sessionHandle: campusHandle, expiresAt: Date.now() + 180_000 }, platformAccountId: accountId,
      created: true, lms: { status: 'needs-connection' as const, reason: 'TRONCLASS_CONNECTION_UNAVAILABLE' as const } }),
    rateLimit: async () => {}, beginHandoff: store.begin, createHandoff: store.create, consumeHandoff: store.consume,
    claimDelivery: store.claimDelivery, validateSession: vi.fn(async () => accountId),
    deliverSession: async (value: PlatformSession) => ({ ...value, expiresAt: Date.now() + 3600_000 }),
    revoke: vi.fn(async () => {}), randomState: () => state };
  const routes = createCampusAccountLoginRoutes(deps);
  const call = (path: 'start' | 'complete', value: unknown, cookie = '') => new NextRequest(`https://nuni.tw/auth/platform/campus/${path}`, {
    method: 'POST', headers: { origin: 'https://nuni.tw', 'content-type': 'application/json', cookie }, body: JSON.stringify(value) });
  async function start() {
    const result = await routes.start(call('start', { schoolId: 'pu', account: 's123456789', password: 'synthetic', consent: true,
      accountConsent: { policyVersion: POLICY_VERSION, termsAccepted: 'yes', adultConfirmed: 'yes' }, mode: 'sign-in', browserFlow: flow }));
    return `${CAMPUS_LOGIN_COOKIE}=${result.cookies.get(CAMPUS_LOGIN_COOKIE)!.value}`;
  }
  return { ...routes, deps, state, campusHandle, call, start };
}
it('an old Google delivery cannot replace a newer completed campus login', async () => {
  const shared = ledger(), google = fixture(shared), school = campus(shared);
  const began = deferred<void>(), wait = deferred<string>();
  google.deps.validate.mockImplementationOnce(async () => { began.resolve(); return wait.promise; });
  const older = google.deliver(request(google.state, google.cookie())); await began.promise;
  const cookie = await school.start(); const newer = await school.complete(school.call('complete', { state: school.state }, cookie));
  expect(openCookie(SESSION_COOKIE, newer.cookies.get(SESSION_COOKIE)?.value)?.sessionHandle).toBe(school.campusHandle);
  wait.resolve(accountId); const late = await older;
  expect(late.cookies.has(SESSION_COOKIE)).toBe(false); expect(google.deps.revoke).toHaveBeenCalledExactlyOnceWith(google.session);
  expect(school.deps.revoke).not.toHaveBeenCalled();
});
it('an old campus delivery cannot replace a newer completed Google login', async () => {
  const shared = ledger(), google = fixture(shared), school = campus(shared);
  const cookie = await school.start(); const began = deferred<void>(), wait = deferred<string>();
  school.deps.validateSession.mockImplementationOnce(async () => { began.resolve(); return wait.promise; });
  const older = school.complete(school.call('complete', { state: school.state }, cookie)); await began.promise;
  // Delivery happens after the campus attempt; its epoch uses delivery time, not callback time.
  google.setNow(Date.now());
  const newer = await google.deliver(request(google.state, google.cookie()));
  expect(openCookie(SESSION_COOKIE, newer.cookies.get(SESSION_COOKIE)?.value)?.sessionHandle).toBe(handle);
  wait.resolve(accountId); const late = await older;
  expect(late.cookies.has(SESSION_COOKIE)).toBe(false); expect(school.deps.revoke).toHaveBeenCalledTimes(1);
  expect(google.deps.revoke).not.toHaveBeenCalled();
});
it('a slow anonymous Google start cannot clear a campus session completed while it was pending', async () => {
  vi.stubEnv('NUNI_CLASSROOM_ENABLED', 'true'); vi.stubEnv('NUNI_API_BASE_URL', 'https://api.nuni.tw');
  vi.stubEnv('PLATFORM_GOOGLE_LOGIN_ENABLED', 'true'); vi.stubEnv('PLATFORM_GOOGLE_CLIENT_SECRET', 'synthetic-secret');
  const began = deferred<void>(), pending = deferred<Response>();
  const fetcher = vi.fn(async (url: string) => {
    expect(url).toBe('https://api.nuni.tw/v1/auth/platform/login-transactions');
    began.resolve(); return pending.promise;
  });
  vi.stubGlobal('fetch', fetcher);
  const old = startGoogle(new NextRequest('https://nuni.tw/auth/platform/start', {
    method: 'POST', headers: { origin: 'https://nuni.tw', 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ policyVersion: POLICY_VERSION, termsAccepted: 'yes', adultConfirmed: 'yes' }).toString(),
  }));
  await began.promise;
  const school = campus(ledger()), cookie = await school.start();
  const completed = await school.complete(school.call('complete', { state: school.state }, cookie));
  const current = completed.cookies.get(SESSION_COOKIE)!.value;
  expect(openCookie(SESSION_COOKIE, current)?.sessionHandle).toBe(school.campusHandle);
  pending.resolve(new Response(JSON.stringify({ kind: 'google-consumer', transactionId: 'pt_' + 't'.repeat(43),
    nonce: 'n'.repeat(43), clientId: 'synthetic.apps.googleusercontent.com', issuer: 'https://accounts.google.com',
    authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth', tokenEndpoint: 'https://oauth2.googleapis.com/token',
    expiresInSeconds: 600 }), { headers: { 'content-type': 'application/json' } }));
  const late = await old;
  expect(new URL(late.headers.get('location')!).origin).toBe('https://accounts.google.com');
  expect(late.cookies.has(SESSION_COOKIE)).toBe(false);
  // Applying every late cookie response leaves the active campus session intact.
  const browserCookies = new Map([[SESSION_COOKIE, current]]);
  for (const item of late.cookies.getAll()) browserCookies.set(item.name, item.value);
  expect(openCookie(SESSION_COOKIE, browserCookies.get(SESSION_COOKIE))?.sessionHandle).toBe(school.campusHandle);
  expect(school.deps.revoke).not.toHaveBeenCalled(); expect(fetcher).toHaveBeenCalledOnce();
});

it('binds invited store staff to the delivered account using the Google-verified email, without blocking sign-in', async () => {
  vi.stubEnv('FOOD_COUNTER_ENABLED', 'true');
  const f = fixture();
  const staged = stageGoogleLogin(f.session, f.login, f.now(), 'staff@example.com');
  const state = new URL(staged.headers.get('location')!).searchParams.get('state')!;
  const name = googleLoginPendingCookie(state);
  const pending = openCookie(name, staged.cookies.get(name)!.value)!;
  expect(pending.verifiedEmail).toBe('staff@example.com');
  const bindStaff = vi.fn(async () => { throw new Error('store down'); });
  const deliver = createGoogleLoginDeliveryRoute({ ...f.deps, bindStaff });
  const cookie = `${LOGIN_COOKIE}=${sealCookie(LOGIN_COOKIE, f.login)}; ${name}=${sealCookie(name, pending)}`;
  const delivered = await deliver(request(state, cookie));
  expect(await delivered.json()).toEqual({ returnUrl: '/food?campus=pu#order' });
  expect(bindStaff).toHaveBeenCalledWith(accountId, 'staff@example.com');
  expect(delivered.cookies.has(SESSION_COOKIE)).toBe(true);
});

it('does not bind staff when the login carried no verified email', async () => {
  vi.stubEnv('FOOD_COUNTER_ENABLED', 'true');
  const f = fixture();
  const bindStaff = vi.fn(async () => {});
  const deliver = createGoogleLoginDeliveryRoute({ ...f.deps, bindStaff });
  await deliver(request(f.state, f.cookie()));
  expect(bindStaff).not.toHaveBeenCalled();
});

it('does not call bindStaff when the food-counter flag is off', async () => {
  vi.stubEnv('FOOD_COUNTER_ENABLED', 'false');
  const f = fixture();
  const staged = stageGoogleLogin(f.session, f.login, f.now(), 'staff@example.com');
  const state = new URL(staged.headers.get('location')!).searchParams.get('state')!;
  const name = googleLoginPendingCookie(state);
  const pending = openCookie(name, staged.cookies.get(name)!.value)!;
  const bindStaff = vi.fn(async () => {});
  const deliver = createGoogleLoginDeliveryRoute({ ...f.deps, bindStaff });
  const cookie = `${LOGIN_COOKIE}=${sealCookie(LOGIN_COOKIE, f.login)}; ${name}=${sealCookie(name, pending)}`;
  const delivered = await deliver(request(state, cookie));
  expect(delivered.status).toBe(200);
  expect(bindStaff).not.toHaveBeenCalled();
});
