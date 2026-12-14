// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest, type NextResponse } from 'next/server';
import { NuniError } from '@campus/shared/src/nuni';
import { createCampusAccountLoginRoutes, CAMPUS_ACCOUNT_PAGE, CAMPUS_LOGIN_COOKIE } from './campusAccountLogin';
import { COURSEWORK_SESSION_COOKIE, openCookie, readSession, sealCookie, SESSION_COOKIE, sessionContext, type PlatformSession } from './server';
import { POLICY_VERSION } from '../legal';
import { LoginRateLimitError, LoginRateStoreError } from '../server/loginRateLimit';
import type { TronClassCampusSignInResult } from '../server/tronClassCampusSignIn';

vi.mock('../server/tronClassCampusSignIn', () => ({
  getTronClassCampusLoginCapability: vi.fn(async () => ({ available: false, schoolId: 'pu', provider: 'tronclass' })),
  signInWithTronClassCampus: vi.fn(),
  deliverTronClassCampusSession: vi.fn(),
}));

const state = 'b'.repeat(43);
const browserFlow = 'f'.repeat(43);
const handle = 'ps_' + 'a'.repeat(43);
const accountId = 'pa_11111111-1111-4111-8111-111111111111';
const courseworkRevision = 'c'.repeat(32);
const session = (): PlatformSession => ({ sessionHandle: handle, expiresAt: Date.now() + 180_000 });
const accountConsent = { policyVersion: POLICY_VERSION, termsAccepted: 'yes', adultConfirmed: 'yes' };
const body = () => ({ schoolId: 'pu', account: 's123456789', password: 'fixture-password', consent: true, accountConsent,
  mode: 'sign-in', returnUrl: '/tronclass', browserFlow });
const packed = (name: string, value: object) => `${name}=${sealCookie(name, value)}`;

function request(path: 'start' | 'complete', value: unknown, options: {
  cookies?: string; origin?: string; context?: string; query?: string; signal?: AbortSignal;
  contentType?: string; site?: string;
} = {}) {
  return new NextRequest(`https://nuni.tw${CAMPUS_ACCOUNT_PAGE}/${path}${options.query ?? ''}`, {
    method: 'POST',
    headers: {
      origin: options.origin ?? 'https://nuni.tw',
      'content-type': options.contentType ?? 'application/json',
      ...(options.cookies ? { cookie: options.cookies } : {}),
      ...(options.context ? { 'x-campus-session': options.context } : {}),
      ...(options.site ? { 'sec-fetch-site': options.site } : {}),
    },
    body: JSON.stringify(value), signal: options.signal,
  });
}

function fixture() {
  const used = new Set<string>();
  const latest = new Map<string, string>();
  const deps = {
    capability: vi.fn(async () => ({ available: true, schoolIds: ['pu'], provider: 'tronclass' as const })),
    signIn: vi.fn(async (): Promise<TronClassCampusSignInResult> => ({ session: session(), platformAccountId: accountId, created: true,
      lms: { status: 'connected', revision: courseworkRevision } })),
    rateLimit: vi.fn(async () => {}),
    beginHandoff: vi.fn(async (flow: string, value: string) => { latest.set(flow, value); }),
    createHandoff: vi.fn(async () => {}),
    consumeHandoff: vi.fn(async (value: string) => {
      if (used.has(value)) throw new NuniError(409, 'CAMPUS_LOGIN_EXPIRED');
      used.add(value);
    }),
    claimDelivery: vi.fn(async (flow: string, value: string) => {
      if (latest.get(flow) !== value) throw new NuniError(409, 'SESSION_CHANGED');
      latest.delete(flow);
    }),
    validateSession: vi.fn(async (candidate: PlatformSession) => {
      expect(candidate.sessionHandle).toMatch(/^ps_[A-Za-z0-9_-]{43}$/);
      return accountId;
    }),
    deliverSession: vi.fn(async (candidate: PlatformSession) => ({ ...candidate, expiresAt: Date.now() + 86400_000 })),
    revoke: vi.fn(async () => {}),
    randomState: vi.fn(() => state),
    now: () => Date.now(),
  };
  const routes = createCampusAccountLoginRoutes(deps);
  return { ...routes, deps };
}

function pending(response: NextResponse): string {
  const value = response.cookies.get(CAMPUS_LOGIN_COOKIE)?.value;
  expect(value).toBeTruthy();
  return `${CAMPUS_LOGIN_COOKIE}=${value}`;
}

beforeEach(() => {
  vi.stubEnv('WEB_PUBLIC_ORIGIN', 'https://nuni.tw');
  vi.stubEnv('BFF_SESSION_SECRET', 'fixture-session-secret-longer-than-thirty-two-characters');
});
afterEach(() => { vi.unstubAllEnvs(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('native campus account entry', () => {
  const native = (headers: Record<string, string> = {}) => new NextRequest('https://nuni.tw/auth/platform/campus/native', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-nuni-native': 'campus-login', ...headers },
    body: JSON.stringify({ schoolId: 'pu', account: 's410000001', password: 'fixture', consent: true, accountConsent }),
  });
  it('delivers a verified platform session without installing a browser cookie', async () => {
    const f = fixture();
    const response = await f.native(native());
    expect(response.status).toBe(200);
    expect(response.headers.has('set-cookie')).toBe(false);
    expect(await response.json()).toMatchObject({ sessionHandle: handle, platformAccountId: accountId });
    expect(f.deps.rateLimit).toHaveBeenCalledWith(expect.anything(), '410000001');
    expect(f.deps.signIn).toHaveBeenCalledWith(expect.objectContaining({ account: 's410000001' }), expect.anything());
    expect(f.deps.deliverSession).toHaveBeenCalledOnce();
  });
  it.each(['cookie', 'origin', 'authorization', 'sec-fetch-site'])('rejects browser or mixed credentials before sign-in (%s)', async header => {
    const f = fixture();
    expect((await f.native(native({ [header]: 'present' }))).status).toBe(403);
    expect(f.deps.signIn).not.toHaveBeenCalled();
  });
});

describe('campus account browser entry', () => {
  it.each([
    undefined, null, true, [], {},
    { ...accountConsent, policyVersion: 'old-policy' },
    { ...accountConsent, termsAccepted: 'no' },
    { ...accountConsent, adultConfirmed: 'no' },
    { ...accountConsent, adultConfirmed: true },
    { ...accountConsent, acceptedAt: Date.now() },
    { policyVersion: POLICY_VERSION, termsAccepted: 'yes' },
  ])('requires the current policy and adult confirmation before processing browser or native credentials: %j', async (consent) => {
    const f = fixture();
    const browser = await f.start(request('start', { ...body(), accountConsent: consent }));
    const native = await f.native(new NextRequest('https://nuni.tw/auth/platform/campus/native', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-nuni-native': 'campus-login' },
      body: JSON.stringify({ schoolId: 'pu', account: 's410000001', password: 'fixture', consent: true, accountConsent: consent }),
    }));
    for (const response of [browser, native]) {
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: 'ACCOUNT_CONSENT_REQUIRED' });
      expect(response.headers.has('set-cookie')).toBe(false);
    }
    expect(f.deps.capability).not.toHaveBeenCalled();
    expect(f.deps.rateLimit).not.toHaveBeenCalled();
    expect(f.deps.signIn).not.toHaveBeenCalled();
    expect(f.deps.revoke).not.toHaveBeenCalled();
  });

  it.each([
    [undefined, 'wrong_body_shape'],
    [{ ...accountConsent, extra: '1' }, 'extra_key'],
    [{ ...accountConsent, policyVersion: 'old-policy' }, 'policy_version_mismatch'],
    [{ ...accountConsent, termsAccepted: 'no' }, 'terms_accepted'],
    [{ ...accountConsent, adultConfirmed: 'no' }, 'adult_confirmed'],
    [{ ...accountConsent, adultConfirmed: true }, 'wrong_body_shape'],
  ])('logs which consent check failed without changing the response (%j)', async (consent, reason) => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      const f = fixture();
      const response = await f.start(request('start', { ...body(), accountConsent: consent }));
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ error: 'ACCOUNT_CONSENT_REQUIRED' });
      const lines = info.mock.calls.map(([line]) => String(line)).filter((line) => line.includes('campus_login_failure'));
      expect(lines).toEqual([JSON.stringify({
        msg: 'campus_login_failure', code: 'ACCOUNT_CONSENT_REQUIRED', stage: 'bff', consentReason: reason,
      })]);
      expect(lines.join('')).not.toMatch(/old-policy|s123456789|fixture-password|birthday/i);
    } finally {
      info.mockRestore();
    }
  });

  it('creates a sealed one-time pending login; only a fresh finish request gets the platform cookie', async () => {
    const f = fixture();
    const start = await f.start(request('start', body()));
    expect(start.status).toBe(200);
    expect(await start.json()).toEqual({ next: CAMPUS_ACCOUNT_PAGE + '/complete', state, mode: 'sign-in' });
    expect(start.cookies.has(SESSION_COOKIE)).toBe(false);
    expect(start.headers.get('set-cookie')).toContain('HttpOnly');
    expect(start.headers.get('set-cookie')).not.toContain(handle);
    expect(start.headers.get('set-cookie')).not.toContain('fixture-password');
    expect(start.headers.get('cache-control')).toContain('no-store');
    expect(f.deps.rateLimit).toHaveBeenCalledWith(expect.anything(), '123456789');
    const credentials = { schoolId: 'pu', account: 's123456789', password: 'fixture-password',
      consent: true, mode: 'sign-in' };
    expect(f.deps.signIn).toHaveBeenCalledExactlyOnceWith(credentials, expect.anything());
    const finish = await f.complete(request('complete', { state }, { cookies: pending(start) }));
    expect(finish.status).toBe(200);
    expect(await finish.json()).toEqual({ returnUrl: '/tronclass', lms: { status: 'connected' } });
    expect(openCookie(SESSION_COOKIE, finish.cookies.get(SESSION_COOKIE)?.value)).toMatchObject({ sessionHandle: handle, consent: { version: POLICY_VERSION, audience: 'adult', acceptedAt: expect.any(Number) } });
    expect(finish.cookies.has(CAMPUS_LOGIN_COOKIE)).toBe(false);
    expect(f.deps.consumeHandoff).toHaveBeenCalledOnce();
    expect(f.deps.validateSession).toHaveBeenCalledOnce();
    expect(f.deps.deliverSession).toHaveBeenCalledOnce();
  });

  it('hands the e-campus class times read at login to this browser only, never into a cookie', async () => {
    const f = fixture();
    const courseTimes = { academicYear: 114, semester: 1, courses: [
      { name: '資料庫系統', code: '1234', slots: [{ dayOfWeek: 5, startTime: '10:10', endTime: '12:00', location: '主顧樓306' }] },
    ] };
    f.deps.signIn.mockResolvedValueOnce({ session: session(), platformAccountId: accountId, created: true,
      lms: { status: 'connected', revision: courseworkRevision }, courseTimes } as TronClassCampusSignInResult);
    const start = await f.start(request('start', body()));
    expect(f.deps.signIn).toHaveBeenCalledTimes(1);
    expect(f.deps.signIn).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({ readCourseTimes: true }));
    // The browser keeps them only for the platform account this sign-in delivers.
    expect(await start.json()).toEqual({ next: CAMPUS_ACCOUNT_PAGE + '/complete', state, mode: 'sign-in',
      courseTimes, courseTimesAccount: accountId });
    expect(start.headers.get('set-cookie')).not.toContain('1234');
    expect(JSON.stringify(openCookie(CAMPUS_LOGIN_COOKIE, start.cookies.get(CAMPUS_LOGIN_COOKIE)?.value)))
      .not.toMatch(/資料庫系統|courseTimes/);
    // Anything malformed is dropped instead of being passed on.
    f.deps.signIn.mockResolvedValueOnce({ session: session(), platformAccountId: accountId, created: true,
      lms: { status: 'connected', revision: courseworkRevision },
      courseTimes: { ...courseTimes, courses: [{ name: 'x', slots: [{ dayOfWeek: 9 }] }] } } as unknown as TronClassCampusSignInResult);
    const malformed = await f.start(request('start', body()));
    const dropped = await malformed.json();
    expect(dropped).not.toHaveProperty('courseTimes');
    expect(dropped).not.toHaveProperty('courseTimesAccount');
  });

  it('ties e-campus class times read while linking to the signed-in account', async () => {
    const f = fixture();
    const existing = { ...session(), expiresAt: Date.now() + 30 * 86400_000 };
    const courseTimes = { academicYear: 114, semester: 1, courses: [
      { name: '資料庫系統', slots: [{ dayOfWeek: 5, startTime: '10:10', endTime: '12:00' }] },
    ] };
    f.deps.signIn.mockResolvedValueOnce({ session: existing, platformAccountId: accountId, created: false,
      lms: { status: 'connected', revision: courseworkRevision }, courseTimes } as TronClassCampusSignInResult);
    const result = await f.start(request('start', { ...body(), mode: 'link-existing' }, {
      cookies: packed(SESSION_COOKIE, existing), context: sessionContext(existing),
    }));
    expect(await result.json()).toEqual({ linked: true, returnUrl: '/tronclass', lms: { status: 'connected' },
      courseTimes, courseTimesAccount: accountId });
  });

  it('never asks the native client login to read e-campus', async () => {
    const f = fixture();
    await f.native(new NextRequest('https://nuni.tw/auth/platform/campus/native', {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-nuni-native': 'campus-login' },
      body: JSON.stringify({ schoolId: 'pu', account: 's410000001', password: 'fixture', consent: true, accountConsent }),
    }));
    expect((f.deps.signIn.mock.calls[0] as unknown[] | undefined)?.[1]).not.toHaveProperty('readCourseTimes');
  });

  it('is closed by default without calling campus credentials or setting cookies', async () => {
    const routes = createCampusAccountLoginRoutes();
    const result = await routes.start(request('start', body()));
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ error: 'CAMPUS_LOGIN_UNAVAILABLE' });
    expect(result.headers.has('set-cookie')).toBe(false);
  });

  it.each([
    ['CAMPUS_SCHOOL_UNAVAILABLE', 503, 503],
    // Cloudflare replaces an origin 502/504 page, so the browser would lose the JSON code.
    ['CAMPUS_SCHOOL_IDENTITY_UNVERIFIED', 502, 500],
    ['CAMPUS_LOGIN_INVALID_RESPONSE', 504, 500],
    ['CAMPUS_LOGIN_INVALID_CREDENTIALS', 401, 401],
  ] as const)('returns JSON %s when school verification fails before complete', async (code, status, sent) => {
    const f = fixture();
    f.deps.signIn.mockRejectedValueOnce(new NuniError(status, code));
    const result = await f.start(request('start', body()));
    expect(result.status).toBe(sent);
    expect(await result.json()).toEqual({ error: code });
    expect(result.headers.has('set-cookie')).toBe(false);
  });

  it.each([
    { origin: 'https://elsewhere.invalid' }, { site: 'cross-site' }, { query: '?mode=sign-in' },
    { contentType: 'application/x-www-form-urlencoded' },
  ])('rejects untrusted or malformed request metadata before credential verification: %j', async (options) => {
    const f = fixture();
    const result = await f.start(request('start', body(), options));
    expect(result.status).toBeGreaterThanOrEqual(400);
    expect(f.deps.signIn).not.toHaveBeenCalled();
    expect(f.deps.rateLimit).not.toHaveBeenCalled();
    expect(result.headers.has('set-cookie')).toBe(false);
  });

  it.each([
    { schoolId: 'ntu' }, { consent: false }, { consent: 'true' }, { mode: 'automatic' },
    { account: 'has space' }, { account: [] }, { password: '' },
    { password: 'a'.repeat(1025) }, { platformAccountId: accountId }, { roles: ['teacher'] },
    { browserFlow: undefined }, { browserFlow: 'short' },
    { courseworkRevision }, { grant: { readCourseData: true } },
  ])('rejects invalid values and browser-supplied identity claims: %j', async (change) => {
    const f = fixture();
    const result = await f.start(request('start', { ...body(), ...change }));
    expect(result.status).toBe(400);
    expect(f.deps.signIn).not.toHaveBeenCalled();
  });

  it('bounds the request before processing a password', async () => {
    const f = fixture();
    expect((await f.start(request('start', { ...body(), password: 'x'.repeat(5000) }))).status).toBe(413);
    expect(f.deps.signIn).not.toHaveBeenCalled();
  });

  it.each([false, true])('does not replace an existing session, including pending logout (%s)', async (pendingLogout) => {
    const f = fixture();
    const existing = { ...session(), ...(pendingLogout ? { pendingLogout: true as const } : {}) };
    const result = await f.start(request('start', body(), { cookies: packed(SESSION_COOKIE, existing) }));
    expect(result.status).toBe(409);
    expect(result.headers.has('set-cookie')).toBe(false);
    expect(f.deps.signIn).not.toHaveBeenCalled();
  });

  it.each([undefined, 'd'.repeat(32)])('updates linked coursework for the same session without replacing its login cookie (%s)', async (previousRevision) => {
    const f = fixture();
    const existing = { ...session(), expiresAt: Date.now() + 30 * 86400_000,
      ...(previousRevision ? { courseworkRevision: previousRevision } : {}) };
    f.deps.signIn.mockResolvedValueOnce({ session: existing, platformAccountId: accountId, created: false,
      lms: { status: 'connected', revision: courseworkRevision } });
    const result = await f.start(request('start', { ...body(), mode: 'link-existing' }, {
      cookies: packed(SESSION_COOKIE, existing), context: sessionContext(existing),
    }));
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ linked: true, returnUrl: '/tronclass', lms: { status: 'connected' } });
    expect(f.deps.signIn).toHaveBeenCalledWith(expect.objectContaining({ mode: 'link-existing' }),
      expect.objectContaining({ existingSession: existing }));
    expect(f.deps.validateSession).toHaveBeenCalledExactlyOnceWith(existing, expect.any(AbortSignal));
    expect(result.cookies.has(SESSION_COOKIE)).toBe(false);
    const coursework = result.cookies.get(COURSEWORK_SESSION_COOKIE);
    expect(coursework).toMatchObject({ httpOnly: true, sameSite: 'lax', path: '/' });
    expect(coursework?.maxAge).toBeLessThanOrEqual(30 * 86400);
    expect(openCookie(COURSEWORK_SESSION_COOKIE, coursework?.value)).toEqual({ v: 1,
      context: sessionContext(existing), schoolId: 'pu', revision: courseworkRevision, expiresAt: existing.expiresAt });
    const refreshed = readSession(request('start', {}, { cookies:
      `${packed(SESSION_COOKIE, existing)}; ${COURSEWORK_SESSION_COOKIE}=${coursework?.value}` }));
    expect(refreshed).toEqual({ ...existing, courseworkRevision });
    expect(sessionContext(refreshed!)).toBe(sessionContext(existing));
    expect(f.deps.createHandoff).not.toHaveBeenCalled();
    expect(f.deps.deliverSession).not.toHaveBeenCalled();
    expect(f.deps.revoke).not.toHaveBeenCalled();
  });

  it('ignores a late linking result for a different platform session without replacing that account', async () => {
    const f = fixture();
    const existing = { ...session(), courseworkRevision: 'd'.repeat(32) };
    f.deps.signIn.mockResolvedValueOnce({ session: existing, platformAccountId: accountId, created: false,
      lms: { status: 'connected', revision: courseworkRevision } });
    const result = await f.start(request('start', { ...body(), mode: 'link-existing' }, {
      cookies: packed(SESSION_COOKIE, existing), context: sessionContext(existing),
    }));
    const other = { ...session(), sessionHandle: 'ps_' + 'z'.repeat(43), courseworkRevision: 'e'.repeat(32) };
    const actual = readSession(request('start', {}, { cookies: `${packed(SESSION_COOKIE, other)}; ` +
      `${COURSEWORK_SESSION_COOKIE}=${result.cookies.get(COURSEWORK_SESSION_COOKIE)?.value}` }));
    expect(actual).toEqual(other);
    expect(result.cookies.has(SESSION_COOKIE)).toBe(false);
  });

  it('keeps valid coursework metadata when trusted campus login could not finish the LMS binding', async () => {
    const f = fixture();
    const existing = { ...session(), courseworkRevision: 'd'.repeat(32) };
    f.deps.signIn.mockResolvedValueOnce({ session: existing, platformAccountId: accountId, created: false,
      lms: { status: 'needs-connection', reason: 'TRONCLASS_ACCOUNT_CONFLICT' } });
    const result = await f.start(request('start', { ...body(), mode: 'link-existing' }, {
      cookies: packed(SESSION_COOKIE, existing), context: sessionContext(existing),
    }));
    expect(result.status).toBe(200);
    expect(await result.json()).toMatchObject({ linked: true, lms: { status: 'needs-connection' } });
    expect(result.headers.has('set-cookie')).toBe(false);
    expect(f.deps.deliverSession).not.toHaveBeenCalled();
    expect(f.deps.revoke).not.toHaveBeenCalled();
  });

  it.each(['new-account', 'other-account', 'invalid-revision'])('rejects untrusted linking results before updating coursework (%s)', async kind => {
    const f = fixture();
    const existing = { ...session(), courseworkRevision: 'd'.repeat(32) };
    f.deps.signIn.mockResolvedValueOnce({ session: existing,
      platformAccountId: kind === 'other-account' ? 'pa_22222222-2222-4222-8222-222222222222' : accountId,
      created: kind === 'new-account', lms: { status: 'connected',
        revision: kind === 'invalid-revision' ? 'untrusted' : courseworkRevision } });
    const result = await f.start(request('start', { ...body(), mode: 'link-existing' }, {
      cookies: packed(SESSION_COOKIE, existing), context: sessionContext(existing),
    }));
    expect(result.status).toBe(kind === 'invalid-revision' ? 500 : 409);
    expect(result.headers.has('set-cookie')).toBe(false);
    expect(f.deps.revoke).not.toHaveBeenCalled();
  });

  it('does not extend or restore a session that expires during the linking request', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const existing = { ...session(), expiresAt: Date.now() + 1000 };
    f.deps.signIn.mockResolvedValueOnce({ session: existing, platformAccountId: accountId, created: false,
      lms: { status: 'connected', revision: courseworkRevision } });
    f.deps.validateSession.mockImplementationOnce(async () => {
      vi.setSystemTime(Date.now() + 2000);
      return accountId;
    });
    const result = await f.start(request('start', { ...body(), mode: 'link-existing' }, {
      cookies: packed(SESSION_COOKIE, existing), context: sessionContext(existing),
    }));
    expect(result.status).toBe(401);
    expect(result.headers.has('set-cookie')).toBe(false);
    expect(f.deps.revoke).not.toHaveBeenCalled();
  });

  it.each(['missing', 'wrong', 'logout'])('rejects linking without fresh session evidence (%s)', async (kind) => {
    const f = fixture();
    const existing = { ...session(), ...(kind === 'logout' ? { pendingLogout: true as const } : {}) };
    const result = await f.start(request('start', { ...body(), mode: 'link-existing' }, {
      ...(kind === 'missing' ? {} : { cookies: packed(SESSION_COOKIE, existing) }),
      context: kind === 'wrong' ? 'z'.repeat(43) : sessionContext(existing),
    }));
    expect([401, 409]).toContain(result.status);
    expect(f.deps.signIn).not.toHaveBeenCalled();
  });

  it('never switches sessions when a linking response returns an unexpected handle', async () => {
    const f = fixture();
    const existing = { ...session(), sessionHandle: 'ps_' + 'z'.repeat(43) };
    const result = await f.start(request('start', { ...body(), mode: 'link-existing' }, {
      cookies: packed(SESSION_COOKIE, existing), context: sessionContext(existing),
    }));
    expect(result.status).toBe(409);
    expect(result.headers.has('set-cookie')).toBe(false);
    expect(f.deps.revoke).not.toHaveBeenCalled();
  });

  it.each([new LoginRateLimitError(), new LoginRateStoreError()])('fails closed when the shared login budget rejects the request', async (error) => {
    const f = fixture(); f.deps.rateLimit.mockRejectedValueOnce(error);
    const result = await f.start(request('start', body()));
    expect(result.status).toBe(error.status);
    expect(f.deps.signIn).not.toHaveBeenCalled();
    expect(result.headers.has('set-cookie')).toBe(false);
  });

  it.each([
    ['20261213004217', 'UNLISTED_CODE'],
    ['SYNTHETICUPPERCASETOKENVALUE0042', 'UNLISTED_CODE'],
    ['CAMPUS_LOGIN_UNAVAILABLE', 'CAMPUS_LOGIN_UNAVAILABLE'],
  ])('logs only public campus login codes (%s)', async (code, logged) => {
    const info = vi.spyOn(console, 'info').mockImplementation(() => {});
    try {
      const f = fixture(); f.deps.signIn.mockRejectedValueOnce(new NuniError(503, code));
      expect((await f.start(request('start', body()))).status).toBe(503);
      const lines = info.mock.calls.map(([line]) => String(line)).filter((line) => line.includes('campus_login_failure'));
      expect(lines).toEqual([JSON.stringify({ msg: 'campus_login_failure', code: logged, stage: 'bff' })]);
      if (logged !== code) expect(lines.join('')).not.toContain(code);
    } finally {
      info.mockRestore();
    }
  });

  it('revokes a new session if storing its one-time handoff fails', async () => {
    const f = fixture(); f.deps.createHandoff.mockRejectedValueOnce(new Error('offline'));
    const result = await f.start(request('start', body()));
    expect(result.status).toBe(503);
    expect(f.deps.revoke).toHaveBeenCalledWith(expect.objectContaining({ sessionHandle: handle }));
    expect(result.headers.has('set-cookie')).toBe(false);
  });

  it('rejects a stale deployment that returns a long-lived session before browser delivery', async () => {
    const f = fixture();
    f.deps.signIn.mockResolvedValueOnce({ session: { ...session(), expiresAt: Date.now() + 86400_000 },
      platformAccountId: accountId, created: true, lms: { status: 'connected', revision: 'fixture' } });
    const result = await f.start(request('start', body()));
    expect(result.status).toBe(500);
    expect(result.headers.has('set-cookie')).toBe(false);
    expect(f.deps.revoke).toHaveBeenCalledOnce();
  });

  it('cancels before campus authentication and cleans a newly returned session after cancellation', async () => {
    const f = fixture(); const aborted = new AbortController(); aborted.abort();
    expect((await f.start(request('start', body(), { signal: aborted.signal }))).status).toBe(503);
    expect(f.deps.signIn).not.toHaveBeenCalled();
    expect(f.deps.rateLimit).not.toHaveBeenCalled();
    const late = new AbortController();
    f.deps.signIn.mockImplementationOnce(async () => {
      late.abort();
      return { session: session(), platformAccountId: accountId, created: true,
        lms: { status: 'connected', revision: 'fixture' } };
    });
    const result = await f.start(request('start', body(), { signal: late.signal }));
    expect(result.status).toBe(503);
    expect(f.deps.revoke).toHaveBeenCalledOnce();
    expect(result.headers.has('set-cookie')).toBe(false);
  });

  it('normalizes destinations so a campus sign-in cannot redirect to an external site', async () => {
    const f = fixture();
    const start = await f.start(request('start', { ...body(), returnUrl: 'https://elsewhere.invalid' }));
    const finish = await f.complete(request('complete', { state }, { cookies: pending(start) }));
    expect(await finish.json()).toMatchObject({ returnUrl: '/classroom' });
  });

  it.each([
    '/grades?tab=semester&campus=pu',
    '/lost-found?source=school&schoolId=pu',
  ])('preserves school-task returnUrl %s through start and complete', async (returnUrl) => {
    const f = fixture();
    const start = await f.start(request('start', { ...body(), returnUrl }));
    expect(start.status).toBe(200);
    const finish = await f.complete(request('complete', { state }, { cookies: pending(start) }));
    expect(finish.status).toBe(200);
    expect(await finish.json()).toMatchObject({ returnUrl });
  });

  it('does not consume, clear or revoke a mismatching pending login', async () => {
    const f = fixture(); const start = await f.start(request('start', body()));
    const result = await f.complete(request('complete', { state: 'z'.repeat(43) }, { cookies: pending(start) }));
    expect(result.status).toBe(409);
    expect(f.deps.consumeHandoff).not.toHaveBeenCalled();
    expect(f.deps.revoke).not.toHaveBeenCalled();
    expect(result.headers.has('set-cookie')).toBe(false);
  });

  it('rejects a replay without revoking the first successfully delivered session', async () => {
    const f = fixture(); const start = await f.start(request('start', body()));
    const cookies = pending(start);
    expect((await f.complete(request('complete', { state }, { cookies }))).status).toBe(200);
    const replay = await f.complete(request('complete', { state }, { cookies }));
    expect(replay.status).toBe(409);
    expect(replay.headers.has('set-cookie')).toBe(false);
    expect(f.deps.revoke).not.toHaveBeenCalled();
  });

  it('checks the fresh request for another tab signing in, revoking only the unused new session', async () => {
    const f = fixture(); const start = await f.start(request('start', body()));
    const current = { ...session(), sessionHandle: 'ps_' + 'c'.repeat(43) };
    const cookies = pending(start) + '; ' + packed(SESSION_COOKIE, current);
    const result = await f.complete(request('complete', { state }, { cookies }));
    expect(result.status).toBe(409);
    expect(result.cookies.has(SESSION_COOKIE)).toBe(false);
    expect(f.deps.revoke).toHaveBeenCalledWith(expect.objectContaining({ sessionHandle: handle }));
    expect(f.deps.validateSession).not.toHaveBeenCalled();
  });

  it('never revokes a current session that matches the pending handle', async () => {
    const f = fixture(); const start = await f.start(request('start', body()));
    const result = await f.complete(request('complete', { state }, {
      cookies: pending(start) + '; ' + packed(SESSION_COOKIE, session()),
    }));
    expect(result.status).toBe(409);
    expect(result.cookies.has(SESSION_COOKIE)).toBe(false);
    expect(f.deps.revoke).not.toHaveBeenCalled();
  });

  it('rechecks platform ownership before committing a login cookie', async () => {
    const f = fixture(); const start = await f.start(request('start', body()));
    f.deps.validateSession.mockResolvedValueOnce('pa_22222222-2222-4222-8222-222222222222');
    const result = await f.complete(request('complete', { state }, { cookies: pending(start) }));
    expect(result.status).toBe(409);
    expect(result.cookies.has(SESSION_COOKIE)).toBe(false);
    expect(f.deps.revoke).toHaveBeenCalledOnce();
  });

  it('rechecks expiry after a slow platform verification and never delivers the expired pending session', async () => {
    vi.useFakeTimers();
    const f = fixture(); const start = await f.start(request('start', body()));
    f.deps.validateSession.mockImplementationOnce(async () => {
      vi.setSystemTime(Date.now() + 61_000); return accountId;
    });
    const result = await f.complete(request('complete', { state }, { cookies: pending(start) }));
    expect(result.status).toBe(409);
    expect(result.cookies.has(SESSION_COOKIE)).toBe(false);
    expect(f.deps.revoke).toHaveBeenCalledOnce();
  });

  it('fails closed and revokes the undelivered session if the provider is paused before completion', async () => {
    const f = fixture(); const start = await f.start(request('start', body()));
    f.deps.capability.mockResolvedValueOnce({ available: false, schoolIds: ['pu'], provider: 'tronclass' });
    const result = await f.complete(request('complete', { state }, { cookies: pending(start) }));
    expect(result.status).toBe(503);
    expect(result.cookies.has(SESSION_COOKIE)).toBe(false);
    expect(f.deps.revoke).toHaveBeenCalledOnce();
  });

  it('does not clear a newer pending cookie when delivery fails or returns a different account session', async () => {
    const f = fixture(); const start = await f.start(request('start', body()));
    f.deps.deliverSession.mockResolvedValueOnce({ ...session(), sessionHandle: 'ps_' + 'x'.repeat(43) });
    const result = await f.complete(request('complete', { state }, { cookies: pending(start) }));
    expect(result.status).toBe(500);
    expect(await result.json()).toEqual({ error: 'CAMPUS_LOGIN_INVALID_RESPONSE' });
    expect(result.headers.has('set-cookie')).toBe(false);
    expect(f.deps.revoke).toHaveBeenCalledWith(expect.objectContaining({ sessionHandle: handle }));
  });

  it('revokes the known pending session without retrying an uncertain delivery', async () => {
    const f = fixture(); const start = await f.start(request('start', body()));
    f.deps.deliverSession.mockRejectedValueOnce(new NuniError(503, 'CAMPUS_LOGIN_UNAVAILABLE'));
    const result = await f.complete(request('complete', { state }, { cookies: pending(start) }));
    expect(result.status).toBe(503);
    expect(result.headers.has('set-cookie')).toBe(false);
    expect(f.deps.deliverSession).toHaveBeenCalledOnce();
    expect(f.deps.revoke).toHaveBeenCalledOnce();
  });

  it.each(['verify', 'deliver'])('rejects an older account after another state completed while %s was pending', async (stage) => {
    const f = fixture();
    const laterState = 'z'.repeat(43);
    const laterHandle = 'ps_' + 'c'.repeat(43);
    const laterAccount = 'pa_22222222-2222-4222-8222-222222222222';
    f.deps.randomState.mockReturnValueOnce(state).mockReturnValueOnce(laterState);
    const first = await f.start(request('start', body()));
    let release!: () => void;
    let entered!: () => void;
    const pendingWork = new Promise<void>(resolve => { release = resolve; });
    const startedWork = new Promise<void>(resolve => { entered = resolve; });
    f.deps.validateSession.mockImplementation(async candidate => {
      if (candidate.sessionHandle === handle && stage === 'verify') { entered(); await pendingWork; }
      return candidate.sessionHandle === handle ? accountId : laterAccount;
    });
    f.deps.deliverSession.mockImplementation(async candidate => {
      if (candidate.sessionHandle === handle && stage === 'deliver') { entered(); await pendingWork; }
      return { ...candidate, expiresAt: Date.now() + 86400_000 };
    });
    const firstFinish = f.complete(request('complete', { state }, { cookies: pending(first) }));
    await startedWork;
    f.deps.signIn.mockResolvedValueOnce({ session: { ...session(), sessionHandle: laterHandle },
      platformAccountId: laterAccount, created: true, lms: { status: 'connected', revision: 'fixture' } });
    const later = await f.start(request('start', body(), { cookies: pending(first) }));
    const secondFinish = await f.complete(request('complete', { state: laterState }, { cookies: pending(later) }));
    expect(secondFinish.status).toBe(200);
    expect(openCookie(SESSION_COOKIE, secondFinish.cookies.get(SESSION_COOKIE)?.value))
      .toMatchObject({ sessionHandle: laterHandle });
    release();
    const stale = await firstFinish;
    expect(stale.status).toBe(409);
    expect(stale.headers.has('set-cookie')).toBe(false);
    expect(f.deps.revoke).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sessionHandle: handle }));
  });
});
