// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createHash } from 'node:crypto';
import { createNuniClasses, parseNuniWorkspace } from '@campus/shared/src/nuni';
import { WAKE_REQUEST_TIMEOUT_MS } from '@campus/shared/src/wakeAwareRequest';
import { handleNuni } from './api';
import { finishGoogle, startGoogle } from './oauth';
import { googleLoginPendingCookie } from './googleLoginDelivery';
import { POLICY_VERSION } from '../legal';
import {
  COURSEWORK_SESSION_COOKIE,
  LOGIN_COOKIE,
  SESSION_COOKIE,
  boundedJson,
  binaryResponse,
  fetchJson,
  openCookie,
  nuniEnabled,
  publicOrigin,
  readSession,
  sealCookie,
  sessionContext,
} from './server';

const id = 'cw_11111111-1111-4111-8111-111111111111';
const assignmentId = 'cwa_22222222-2222-4222-8222-222222222222';
const account = 'pa_33333333-3333-4333-8333-333333333333';
const session = () => ({ sessionHandle: `ps_${'a'.repeat(43)}`, expiresAt: Date.now() + 3600_000 });
const workspace = { id, title: '設計專題', state: 'active', memberRole: 'owner-teacher' };
const response = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const fetcher = vi.fn();
vi.mock('../server/tronClassCampusSignIn', () => ({ getTronClassCampusLoginCapability: vi.fn() }));

const consentFields = { policyVersion: POLICY_VERSION, termsAccepted: 'yes', adultConfirmed: 'yes' };

function request(
  path: string,
  options: { post?: object; cookie?: string; context?: string; origin?: string } = {},
) {
  const isConsentForm = path.startsWith('auth/platform/start') && options.post;
  return new NextRequest(`https://nuni.tw/${path}`, {
    method: options.post ? 'POST' : 'GET',
    headers: {
      ...(options.cookie ? { Cookie: options.cookie } : {}),
      ...(options.context ? { 'X-Campus-Session': options.context } : {}),
      ...(options.post
        ? { Origin: options.origin ?? 'https://nuni.tw', 'Content-Type': isConsentForm ? 'application/x-www-form-urlencoded' : 'application/json' }
        : {}),
    },
    ...(options.post ? { body: isConsentForm ? new URLSearchParams(options.post as Record<string, string>).toString() : JSON.stringify(options.post) } : {}),
  });
}

beforeEach(() => {
  vi.stubEnv('NUNI_CLASSROOM_ENABLED', 'true');
  vi.stubEnv('CAMPUS_BACKEND', '');
  vi.stubEnv('WEB_PUBLIC_ORIGIN', 'https://nuni.tw');
  vi.stubEnv('BFF_SESSION_SECRET', 'test-session-secret-longer-than-32-characters');
  vi.stubEnv('PLATFORM_GOOGLE_LOGIN_ENABLED', 'true');
  vi.stubEnv('PLATFORM_GOOGLE_CLIENT_SECRET', 'test-client-secret');
  vi.stubEnv('NUNI_API_BASE_URL', 'https://api.nuni.tw');
  vi.stubEnv('SCHOOL_STUDENT_ID_LOGIN_ENABLED', '');
  vi.stubEnv('TRONCLASS_INTEGRATION_ENABLED', '');
  vi.stubEnv('NUNI_CAMPUS_LOGIN_ENABLED', '');
  campusLoginCapability.mockReset().mockResolvedValue({ available: false, schoolId: 'pu', provider: 'tronclass' });
  vi.stubGlobal('fetch', fetcher.mockReset());
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

function useFakeRequestTimeouts() {
  vi.useFakeTimers();
  vi.spyOn(AbortSignal, 'timeout').mockImplementation((milliseconds) => {
    const controller = new AbortController();
    setTimeout(
      () => controller.abort(new DOMException('Upstream timed out.', 'TimeoutError')),
      milliseconds,
    );
    return controller.signal;
  });
}

function responseWithPendingBody(signal: AbortSignal, status = 200) {
  return new Response(
    new ReadableStream({
      start(controller) {
        signal.addEventListener(
          'abort',
          () => controller.error(new DOMException('Body read aborted.', 'AbortError')),
          { once: true },
        );
      },
    }),
    { status, headers: { 'Content-Type': 'application/json' } },
  );
}

it('waits at least ten seconds and retries a waking API once', async () => {
  fetcher
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValueOnce(response({ ok: true }));
  await expect(fetchJson('https://api.nuni.tw/v1/public/schools/pu/cafeterias', {})).resolves.toEqual(
    { ok: true },
  );
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('does not retry a 4xx API failure', async () => {
  fetcher.mockResolvedValueOnce(response({ error: { code: 'AUTH_REQUIRED' } }, 401));
  await expect(fetchJson('https://api.nuni.tw/v1/public/schools/pu/cafeterias', {})).rejects.toMatchObject({
    status: 401,
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('retries a GET when headers arrived but its first response body timed out', async () => {
  useFakeRequestTimeouts();
  fetcher
    .mockImplementationOnce((_url: string, init: RequestInit) =>
      responseWithPendingBody(init.signal!),
    )
    .mockResolvedValueOnce(response({ workspaces: [workspace] }));
  const outcome = fetchJson('https://api.nuni.tw/v1/auth/platform/class-workspaces', {}).then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  );
  await vi.advanceTimersByTimeAsync(WAKE_REQUEST_TIMEOUT_MS - 1);
  expect(fetcher).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1);
  await expect(outcome).resolves.toEqual({ value: { workspaces: [workspace] } });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it.each(['POST', 'PUT'])(
  'does not add a %s retry when its response body is aborted',
  async (method) => {
    useFakeRequestTimeouts();
    fetcher.mockImplementation((_url: string, init: RequestInit) =>
      responseWithPendingBody(init.signal!),
    );
    const outcome = fetchJson('https://api.nuni.tw/v1/auth/platform/class-workspaces', {
      method,
      body: '{}',
    }).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(WAKE_REQUEST_TIMEOUT_MS);
    await expect(outcome).resolves.toMatchObject({ status: 502, code: 'INVALID_RESPONSE' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  },
);

it.each([401, 403])(
  'does not retry HTTP %s when reading its error body times out',
  async (status) => {
    useFakeRequestTimeouts();
    fetcher.mockImplementation((_url: string, init: RequestInit) =>
      responseWithPendingBody(init.signal!, status),
    );
    const outcome = fetchJson('https://api.nuni.tw/v1/auth/platform/class-workspaces', {}).catch(
      (error: unknown) => error,
    );
    await vi.advanceTimersByTimeAsync(WAKE_REQUEST_TIMEOUT_MS);
    await expect(outcome).resolves.toMatchObject({ status });
    expect(fetcher).toHaveBeenCalledTimes(1);
  },
);

it.each([
  ['malformed JSON', '{broken', 1024, 502, 'INVALID_RESPONSE'],
  ['oversized body', '123456789', 4, 413, 'BODY_TOO_LARGE'],
] as const)('does not retry a GET with %s', async (_kind, body, limit, status, code) => {
  fetcher.mockResolvedValueOnce(
    new Response(body, { headers: { 'Content-Type': 'application/json' } }),
  );
  await expect(
    fetchJson('https://api.nuni.tw/v1/auth/platform/class-workspaces', {}, limit),
  ).rejects.toMatchObject({ status, code });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

describe('Nuni additive classroom configuration', () => {
  it('keeps the guest shell usable when optional course integration is disabled without opening course APIs', async () => {
    vi.stubEnv('NUNI_CLASSROOM_ENABLED', '');
    vi.stubEnv('CAMPUS_BACKEND', 'firebase');
    const current = await handleNuni(request('api/nuni/session'), ['session']);
    expect(await current.json()).toEqual({ authenticated: false });
    const options = await handleNuni(request('api/nuni/sign-in-options'), ['sign-in-options']);
    expect(await options.json()).toEqual({ google: false, studentId: false });
    const courses = await handleNuni(request('api/nuni/class-workspaces'), ['class-workspaces']);
    expect(courses.status).toBe(404);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('tells the browser which schools the account works for, and nothing when that list is unusable', async () => {
    const value = session();
    const cookie = `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, value)}`;
    const school = { tenantId: 'school-one', schoolName: '第一學校', role: 'school_admin' };
    fetcher.mockResolvedValueOnce(
      response({
        authenticated: true,
        platformAccountId: account,
        isPlatformOperator: false,
        schoolIssuedRoles: [{ ...school, personId: 'not-forwarded' }],
      }),
    );
    const current = await handleNuni(request('api/nuni/session', { cookie }), ['session']);
    expect(await current.json()).toMatchObject({ authenticated: true, schoolRoles: [school] });

    fetcher.mockResolvedValueOnce(
      response({
        authenticated: true,
        platformAccountId: account,
        isPlatformOperator: false,
        schoolIssuedRoles: [{ ...school, role: 'owner' }],
      }),
    );
    const unusable = await handleNuni(request('api/nuni/session', { cookie }), ['session']);
    const body = await unusable.json();
    expect(body.authenticated).toBe(true);
    expect('schoolRoles' in body).toBe(false);
  });
  it('verifies and revokes an existing session even after course integration is disabled', async () => {
    vi.stubEnv('NUNI_CLASSROOM_ENABLED', 'false');
    const value = session();
    const cookie = `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, value)}`;
    fetcher.mockResolvedValueOnce(
      response({ authenticated: true, platformAccountId: account, isPlatformOperator: false }),
    );
    const current = await handleNuni(request('api/nuni/session', { cookie }), ['session']);
    expect(await current.json()).toMatchObject({
      authenticated: true,
      context: sessionContext(value),
    });
    expect(current.headers.has('set-cookie')).toBe(false);
    fetcher.mockResolvedValueOnce(response({ signedOut: true }));
    const done = await handleNuni(
      request('api/nuni/logout', { cookie, context: sessionContext(value), post: {} }),
      ['logout'],
    );
    expect(done.status).toBe(200);
    expect(done.cookies.get(SESSION_COOKIE)?.value).toBe('');
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(
      (await handleNuni(request('api/nuni/class-workspaces', { cookie }), ['class-workspaces']))
        .status,
    ).toBe(404);
  });
  it.each([
    ['true', '', true],
    ['true', 'firebase', true],
    ['', 'nuni', true],
    ['', 'firebase', false],
    ['', '', false],
    ['false', '', false],
    ['1', '', false],
  ])('gates only Nuni access with classroom=%s and legacy=%s', (flag, legacy, expected) => {
    vi.stubEnv('NUNI_CLASSROOM_ENABLED', flag);
    vi.stubEnv('CAMPUS_BACKEND', legacy);
    expect(nuniEnabled()).toBe(expected);
  });

  it('serves the Nuni API with the additive flag while nuni uses Firebase', async () => {
    vi.stubEnv('CAMPUS_BACKEND', 'firebase');
    const value = session();
    fetcher.mockResolvedValue(response({ workspaces: [workspace] }));
    const result = await handleNuni(
      request('api/nuni/class-workspaces', {
        cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, value)}`,
        context: sessionContext(value),
      }),
      ['class-workspaces'],
    );
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ workspaces: [workspace] });
  });

  it('keeps the legacy flag as an API-only compatibility gate', async () => {
    vi.stubEnv('NUNI_CLASSROOM_ENABLED', '');
    vi.stubEnv('CAMPUS_BACKEND', 'nuni');
    const result = await handleNuni(request('api/nuni/session'), ['session']);
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ authenticated: false });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('keeps disabled classroom APIs closed and directs OAuth errors to the classroom login', async () => {
    vi.stubEnv('NUNI_CLASSROOM_ENABLED', 'false');
    expect(
      (await handleNuni(request('api/nuni/class-workspaces'), ['class-workspaces'])).status,
    ).toBe(404);
    const started = await startGoogle(request('auth/platform/start', { post: consentFields }));
    expect(started.headers.get('location')).toBe(
      'https://nuni.tw/classroom/login?issue=unavailable',
    );
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('independent school sign-in capability', () => {
  it.each([true, false])('checks local campus sign-in readiness with Google and school ID login disabled (%s)', async (available) => {
    vi.stubEnv('NUNI_CAMPUS_LOGIN_ENABLED', 'true');
    vi.stubEnv('TRONCLASS_INTEGRATION_ENABLED', 'true');
    vi.stubEnv('SCHOOL_STUDENT_ID_LOGIN_ENABLED', 'false');
    vi.stubEnv('PLATFORM_GOOGLE_LOGIN_ENABLED', 'false');
    const service = await import('../server/tronClassCampusSignIn');
    const readiness = vi.spyOn(service, 'getTronClassCampusLoginCapability').mockResolvedValue({
      available, schoolId: 'pu', provider: 'tronclass',
    });
    try {
      const result = await handleNuni(request('api/nuni/sign-in-options?scope=school&schoolId=pu'), ['sign-in-options']);
      expect(await result.json()).toEqual({
        studentId: false, tronClassWorkspace: true, ...(available ? { campusAccountLogin: true } : {}),
      });
      expect(readiness).toHaveBeenCalledOnce();
      expect(fetcher).not.toHaveBeenCalled();
    } finally {
      readiness.mockRestore();
    }
  });

  it.each([
    { schoolId: 'pu', flag: 'true', ready: true, offered: true },
    { schoolId: 'pu', flag: 'true', ready: false, offered: false },
    { schoolId: 'pu', flag: 'false', ready: true, offered: false },
    { schoolId: 'ntu', flag: 'true', ready: true, offered: false },
    { schoolId: '', flag: 'true', ready: true, offered: false },
  ])('offers campus login only for a ready provider and explicit school (%j)', async ({ schoolId, flag, ready, offered }) => {
    vi.stubEnv('NUNI_CAMPUS_LOGIN_ENABLED', flag);
    vi.stubEnv('PLATFORM_GOOGLE_LOGIN_ENABLED', '');
    campusLoginCapability.mockResolvedValueOnce({ available: ready, schoolId: 'pu', provider: 'tronclass' });
    const query = 'scope=school' + (schoolId ? `&schoolId=${schoolId}` : '');
    const result = await handleNuni(request(`api/nuni/sign-in-options?${query}`), ['sign-in-options']);
    expect(await result.json()).toEqual({ studentId: false, ...(offered ? { campusAccountLogin: true } : {}) });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('keeps other school options usable when campus account readiness cannot be checked', async () => {
    vi.stubEnv('NUNI_CAMPUS_LOGIN_ENABLED', 'true');
    campusLoginCapability.mockRejectedValueOnce(new Error('unavailable'));
    const result = await handleNuni(request('api/nuni/sign-in-options?scope=school&schoolId=pu'), ['sign-in-options']);
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ studentId: false });
  });
  it.each([
    { flag: 'true', schoolId: 'pu', available: true },
    { flag: 'true', schoolId: 'tw-pu', available: true },
    { flag: 'false', schoolId: 'pu', available: false },
    { flag: 'true', schoolId: 'fju', available: false },
    { flag: 'true', schoolId: '', available: false },
  ])('exposes the configured TronClass workspace only for explicit Providence ($schoolId, $flag)', async ({ flag, schoolId, available }) => {
    vi.stubEnv('TRONCLASS_INTEGRATION_ENABLED', flag);
    vi.stubEnv('SCHOOL_STUDENT_ID_LOGIN_ENABLED', 'false');
    const query = 'scope=school' + (schoolId ? `&schoolId=${schoolId}` : '');
    const result = await handleNuni(request(`api/nuni/sign-in-options?${query}`), ['sign-in-options']);
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual(available ? { studentId: false, tronClassWorkspace: true } : { studentId: false });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each(['pending', 'rejected'] as const)(
    'answers locally without waiting for a %s platform providers request',
    async (transport) => {
      vi.stubEnv('SCHOOL_STUDENT_ID_LOGIN_ENABLED', 'true');
      if (transport === 'pending') fetcher.mockImplementation(() => new Promise(() => {}));
      else fetcher.mockRejectedValue(new TypeError('Platform providers unavailable'));

      const result = await handleNuni(
        request('api/nuni/sign-in-options?scope=school&schoolId=pu'),
        ['sign-in-options'],
      );
      expect(result.status).toBe(200);
      expect(await result.json()).toEqual({ studentId: true });
      expect(result.headers.get('cache-control')).toContain('no-store');
      expect(fetcher).not.toHaveBeenCalled();
    },
  );

  it.each(['true', 'false'])(
    'does not require platform or OAuth configuration with classroom enabled=%s',
    async (classroomEnabled) => {
      vi.stubEnv('NUNI_CLASSROOM_ENABLED', classroomEnabled);
      vi.stubEnv('CAMPUS_BACKEND', 'firebase');
      vi.stubEnv('SCHOOL_STUDENT_ID_LOGIN_ENABLED', 'true');
      vi.stubEnv('WEB_PUBLIC_ORIGIN', '');
      vi.stubEnv('NUNI_API_BASE_URL', '');
      vi.stubEnv('PLATFORM_GOOGLE_LOGIN_ENABLED', '');
      vi.stubEnv('PLATFORM_GOOGLE_CLIENT_SECRET', '');
      vi.stubEnv('BFF_SESSION_SECRET', '');

      for (const query of ['scope=school', 'schoolId=pu&scope=school']) {
        const result = await handleNuni(request(`api/nuni/sign-in-options?${query}`), ['sign-in-options']);
        expect(result.status).toBe(200);
        expect(await result.json()).toEqual({ studentId: true });
      }
      expect(fetcher).not.toHaveBeenCalled();
    },
  );

  it.each([
    { schoolFlag: '', schoolId: 'pu' },
    { schoolFlag: 'false', schoolId: 'pu' },
    { schoolFlag: 'true', schoolId: 'ntu' },
    { schoolFlag: 'true', schoolId: 'unknown-campus' },
  ])('keeps school access closed for $schoolId with school flag "$schoolFlag"', async ({ schoolFlag, schoolId }) => {
    vi.stubEnv('SCHOOL_STUDENT_ID_LOGIN_ENABLED', schoolFlag);
    const result = await handleNuni(
      request(`api/nuni/sign-in-options?scope=school&schoolId=${schoolId}`),
      ['sign-in-options'],
    );
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ studentId: false });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it.each([
    { classroom: 'true', school: 'true' },
    { classroom: 'true', school: 'false' },
    { classroom: 'false', school: 'true' },
    { classroom: 'false', school: 'false' },
  ])('rejects invalid query before any provider lookup (classroom=$classroom, school=$school)', async ({ classroom, school }) => {
    vi.stubEnv('NUNI_CLASSROOM_ENABLED', classroom);
    vi.stubEnv('CAMPUS_BACKEND', 'firebase');
    vi.stubEnv('SCHOOL_STUDENT_ID_LOGIN_ENABLED', school);
    for (const query of [
      'scope=',
      'scope=all',
      'scope=School',
      'scope=school&scope=school',
      'scope=school&scope=platform',
      'scope=school&schoolId=pu&schoolId=pu',
      'scope=school&schoolId=pu&schoolId=ntu',
      'scope=school&schoolId=',
      'scope=school&schoolId=PU',
      'scope=school&schoolId=pu%2Fadmin',
      'scope=school&unexpected=true',
      'schoolId=pu&schoolId=pu',
      'schoolId=',
      'unexpected=true',
    ]) {
      const result = await handleNuni(request(`api/nuni/sign-in-options?${query}`), ['sign-in-options']);
      expect(result.status, query).toBe(400);
      expect(await result.json(), query).toEqual({ error: 'INVALID_INPUT' });
    }
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('keeps the unscoped provider failure distinct from a closed Google integration', async () => {
    vi.stubEnv('SCHOOL_STUDENT_ID_LOGIN_ENABLED', 'true');
    fetcher.mockImplementation(() => response({ error: { code: 'PROVIDERS_UNAVAILABLE' } }, 503));
    const result = await handleNuni(request('api/nuni/sign-in-options?schoolId=pu'), ['sign-in-options']);
    expect(result.status).toBe(503);
    expect(await result.json()).toEqual({ error: 'PROVIDERS_UNAVAILABLE' });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });
});

describe('Nuni browser session boundary', () => {
  it('only advertises Google when both the Web and the API are configured', async () => {
    vi.stubEnv('PLATFORM_GOOGLE_CLIENT_SECRET', '');
    fetcher.mockResolvedValueOnce(response({ kinds: ['google-consumer'] }));
    expect(
      await (await handleNuni(request('api/nuni/sign-in-options'), ['sign-in-options'])).json(),
    ).toEqual({ google: false, studentId: false });
    expect(fetcher).toHaveBeenCalledOnce();
    vi.stubEnv('PLATFORM_GOOGLE_CLIENT_SECRET', 'test-secret');
    fetcher.mockResolvedValueOnce(response({ kinds: [] }));
    expect(
      await (await handleNuni(request('api/nuni/sign-in-options'), ['sign-in-options'])).json(),
    ).toEqual({ google: false, studentId: false });
    fetcher.mockResolvedValueOnce(response({ kinds: ['google-consumer'] }));
    expect(
      await (await handleNuni(request('api/nuni/sign-in-options'), ['sign-in-options'])).json(),
    ).toEqual({ google: true, studentId: false });
  });
  it('advertises student ID only when the school login switch is on', async () => {
    fetcher.mockResolvedValueOnce(response({ kinds: ['google-consumer', 'school-issued'] }));
    expect(
      await (await handleNuni(request('api/nuni/sign-in-options'), ['sign-in-options'])).json(),
    ).toEqual({ google: true, studentId: false });
    vi.stubEnv('SCHOOL_STUDENT_ID_LOGIN_ENABLED', 'true');
    fetcher.mockResolvedValueOnce(response({ kinds: ['google-consumer'] }));
    expect(
      await (await handleNuni(request('api/nuni/sign-in-options'), ['sign-in-options'])).json(),
    ).toEqual({ google: true, studentId: true });
    vi.stubEnv('SCHOOL_STUDENT_ID_LOGIN_ENABLED', '');
    fetcher.mockResolvedValueOnce(response({ kinds: ['student-id'] }));
    expect(
      await (await handleNuni(request('api/nuni/sign-in-options'), ['sign-in-options'])).json(),
    ).toEqual({ google: false, studentId: false });
  });
  it('advertises student ID only for an open school login config', async () => {
    vi.stubEnv('SCHOOL_STUDENT_ID_LOGIN_ENABLED', 'true');
    fetcher.mockResolvedValueOnce(response({ kinds: ['google-consumer'] }));
    expect(
      await (
        await handleNuni(request('api/nuni/sign-in-options?schoolId=pu'), ['sign-in-options'])
      ).json(),
    ).toEqual({ google: true, studentId: true });
    fetcher.mockResolvedValueOnce(response({ kinds: ['google-consumer'] }));
    expect(
      await (
        await handleNuni(request('api/nuni/sign-in-options?schoolId=ntu'), ['sign-in-options'])
      ).json(),
    ).toEqual({ google: true, studentId: false });
  });
  it('does not treat an unrelated successful JSON response as acknowledged logout', async () => {
    const value = session();
    fetcher.mockResolvedValue(response({ ok: true }));
    const result = await handleNuni(
      request('api/nuni/logout', {
        post: {},
        cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, value)}`,
        context: sessionContext(value),
      }),
      ['logout'],
    );
    expect(result.status).toBe(502);
    expect(
      openCookie(SESSION_COOKIE, result.cookies.get(SESSION_COOKIE)?.value)?.pendingLogout,
    ).toBe(true);
  });
  it('fails closed for expired cookies without making an authenticated API call', async () => {
    const value = { ...session(), expiresAt: Date.now() - 1000 };
    const result = await handleNuni(
      request('api/nuni/class-workspaces', {
        cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, value)}`,
        context: sessionContext(value),
      }),
      ['class-workspaces'],
    );
    expect(result.status).toBe(401);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('accepts the existing encrypted Nuni cookie format and rejects tampering or another purpose', () => {
    const value = session();
    const sealed = sealCookie(SESSION_COOKIE, value);
    expect(sealed).not.toContain(value.sessionHandle);
    expect(openCookie(SESSION_COOKIE, sealed)).toMatchObject(value);
    expect(openCookie(LOGIN_COOKIE, sealed)).toBeNull();
    expect(openCookie(SESSION_COOKIE, `${sealed.slice(0, 8)}!${sealed.slice(9)}`)).toBeNull();
  });
  it.each([
    { schoolId: 'ntu' }, { context: 'z'.repeat(43) }, { expiresAt: 0 },
    { expiresAt: Date.now() + 31 * 86400_000 }, { revision: 'invalid' }, { revision: undefined },
  ])('ignores coursework metadata outside the original session scope (%j)', change => {
    const value = { ...session(), courseworkRevision: 'a'.repeat(32) };
    const coursework = { context: sessionContext(value), schoolId: 'pu', revision: 'b'.repeat(32),
      expiresAt: value.expiresAt, ...change };
    expect(readSession(request('api/nuni/session', { cookie:
      `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, value)}; ` +
      `${COURSEWORK_SESSION_COOKIE}=${sealCookie(COURSEWORK_SESSION_COOKIE, coursework)}` }))).toEqual(value);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each(['missing', 'expired', 'pending-logout', 'changed'])('cannot restore or replace a %s login with coursework metadata', kind => {
    const value = { ...session(), courseworkRevision: 'a'.repeat(32) };
    const coursework = { context: sessionContext(value), schoolId: 'pu', revision: 'b'.repeat(32), expiresAt: value.expiresAt };
    const current = { ...value,
      ...(kind === 'expired' ? { expiresAt: Date.now() - 1 } : {}),
      ...(kind === 'pending-logout' ? { pendingLogout: true as const } : {}),
      ...(kind === 'changed' ? { sessionHandle: 'ps_' + 'z'.repeat(43) } : {}),
    };
    const actual = readSession(request('api/nuni/session', { cookie:
      (kind === 'missing' ? '' : `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, current)}; `) +
      `${COURSEWORK_SESSION_COOKIE}=${sealCookie(COURSEWORK_SESSION_COOKIE, coursework)}` }));
    expect(actual).toEqual(kind === 'missing' || kind === 'expired' ? null : current);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('keeps the original coursework revision when companion metadata is unsealed or tampered', () => {
    const value = { ...session(), courseworkRevision: 'a'.repeat(32) };
    const coursework = { context: sessionContext(value), schoolId: 'pu', revision: 'b'.repeat(32), expiresAt: value.expiresAt };
    const sealed = sealCookie(COURSEWORK_SESSION_COOKIE, coursework);
    for (const candidate of [JSON.stringify(coursework), sealCookie(SESSION_COOKIE, coursework),
      `${sealed.slice(0, 8)}!${sealed.slice(9)}`]) {
      expect(readSession(request('api/nuni/session', { cookie:
        `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, value)}; ${COURSEWORK_SESSION_COOKIE}=${candidate}` }))).toEqual(value);
    }
  });
  it('returns refreshed coursework through the session API without changing its principal, authority or login cookie', async () => {
    const value = { ...session(), courseworkRevision: 'a'.repeat(32) };
    const revision = 'b'.repeat(32);
    const coursework = { context: sessionContext(value), schoolId: 'pu', revision, expiresAt: value.expiresAt };
    fetcher.mockResolvedValueOnce(response({ authenticated: true, platformAccountId: account, isPlatformOperator: false }));
    const result = await handleNuni(request('api/nuni/session', { cookie:
      `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, value)}; ` +
      `${COURSEWORK_SESSION_COOKIE}=${sealCookie(COURSEWORK_SESSION_COOKIE, coursework)}` }), ['session']);
    expect(await result.json()).toEqual({ authenticated: true, platformAccountId: account,
      isPlatformOperator: false, context: sessionContext(value), courseworkRevision: revision });
    expect(result.headers.has('set-cookie')).toBe(false);
    expect(fetcher).toHaveBeenCalledExactlyOnceWith('https://api.nuni.tw/v1/auth/platform/sessions/current',
      expect.objectContaining({ headers: expect.objectContaining({ Authorization: `Platform ${value.sessionHandle}` }) }));
  });
  it('never uses request Host or forwarded headers to allow an external write', async () => {
    const value = session();
    const incoming = request('api/nuni/class-workspaces', {
      post: { title: '課程', idempotencyKey: 'create-12345' },
      cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, value)}`,
      context: sessionContext(value),
      origin: 'https://attacker.example',
    });
    incoming.headers.set('host', 'attacker.example');
    incoming.headers.set('x-forwarded-host', 'attacker.example');
    expect((await handleNuni(incoming, ['class-workspaces'])).status).toBe(403);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('requires explicit valid browser origin configuration', () => {
    vi.stubEnv('WEB_PUBLIC_ORIGIN', '');
    expect(publicOrigin).toThrow();
    vi.stubEnv('WEB_PUBLIC_ORIGIN', 'https://nuni.tw/attacker');
    expect(publicOrigin).toThrow();
  });
  it('does not expose the session handle or server privileges in the session response', async () => {
    const value = session();
    fetcher.mockResolvedValue(
      response({
        authenticated: true,
        platformAccountId: account,
        isPlatformOperator: false,
        sessionHandle: value.sessionHandle,
        schoolIssuedRoles: [{ role: 'admin' }],
      }),
    );
    const result = await handleNuni(
      request('api/nuni/session', {
        cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, value)}`,
      }),
      ['session'],
    );
    expect(await result.json()).toEqual({
      authenticated: true,
      platformAccountId: account,
      isPlatformOperator: false,
      context: sessionContext(value),
    });
    expect(result.headers.get('cache-control')).toContain('no-store');
  });
  it('rejects stale account writes before calling the backend', async () => {
    const old = session();
    const current = { ...old, sessionHandle: `ps_${'b'.repeat(43)}` };
    const result = await handleNuni(
      request('api/nuni/class-workspaces', {
        post: { title: '課程', idempotencyKey: 'request-123' },
        cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, current)}`,
        context: sessionContext(old),
      }),
      ['class-workspaces'],
    );
    expect(result.status).toBe(409);
    expect(await result.json()).toEqual({ error: 'SESSION_CHANGED' });
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('blocks ordinary reads after logout revocation fails, while allowing a retry', async () => {
    const value = session();
    fetcher.mockRejectedValue(new TypeError('offline'));
    const failed = await handleNuni(
      request('api/nuni/logout', {
        post: {},
        cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, value)}`,
        context: sessionContext(value),
      }),
      ['logout'],
    );
    expect(failed.status).toBe(503);
    const pendingCookie = failed.cookies.get(SESSION_COOKIE)!.value;
    expect(openCookie(SESSION_COOKIE, pendingCookie)?.pendingLogout).toBe(true);
    const blocked = await handleNuni(
      request('api/nuni/class-workspaces', {
        cookie: `${SESSION_COOKIE}=${pendingCookie}`,
        context: sessionContext(value),
      }),
      ['class-workspaces'],
    );
    expect(blocked.status).toBe(401);
    expect(fetcher).toHaveBeenCalledTimes(2);
    fetcher.mockResolvedValueOnce(response({ signedOut: true }));
    const done = await handleNuni(
      request('api/nuni/logout', {
        post: {},
        cookie: `${SESSION_COOKIE}=${pendingCookie}`,
        context: sessionContext(value),
      }),
      ['logout'],
    );
    expect(done.status).toBe(200);
    expect(done.cookies.get(SESSION_COOKIE)?.value).toBe('');
  });
  it('does not erase a newer cookie when a delayed read returns unauthorized', async () => {
    fetcher.mockResolvedValue(response({}, 401));
    const value = session();
    const result = await handleNuni(
      request('api/nuni/session', {
        cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, value)}`,
      }),
      ['session'],
    );
    expect(await result.json()).toEqual({ authenticated: false });
    expect(result.headers.has('set-cookie')).toBe(false);
  });
  it('allows only implemented routes, never an arbitrary proxy path', async () => {
    const value = session();
    const result = await handleNuni(
      request('api/nuni/ops', {
        cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, value)}`,
        context: sessionContext(value),
      }),
      ['ops'],
    );
    expect(result.status).toBe(404);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('rejects oversized chunked JSON without reading unbounded input', async () => {
    let cancelled = false;
    const stream = new ReadableStream({
      pull(controller) {
        controller.enqueue(new Uint8Array(20));
      },
      cancel() {
        cancelled = true;
      },
    });
    await expect(
      boundedJson(new Response(stream, { headers: { 'content-type': 'application/json' } }), 30),
    ).rejects.toMatchObject({ status: 413 });
    expect(cancelled).toBe(true);
  });
  it('rejects cross-origin API redirects without forwarding the platform credential', async () => {
    fetcher.mockResolvedValue(response({ workspaces: [workspace] }));
    const value = session();
    await handleNuni(
      request('api/nuni/class-workspaces', {
        cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, value)}`,
        context: sessionContext(value),
      }),
      ['class-workspaces'],
    );
    expect(fetcher).toHaveBeenCalledWith(
      'https://api.nuni.tw/v1/auth/platform/class-workspaces',
      expect.objectContaining({
        redirect: 'error',
        cache: 'no-store',
        headers: expect.objectContaining({ Authorization: `Platform ${value.sessionHandle}` }),
      }),
    );
  });
});

describe('Nuni Google authorization code flow', () => {
  const tx = () => ({
    kind: 'google-consumer',
    transactionId: `pt_${'t'.repeat(43)}`,
    nonce: 'n'.repeat(43),
    clientId: '123-test.apps.googleusercontent.com',
    issuer: 'https://accounts.google.com',
    authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
    expiresInSeconds: 600,
  });
  it('keeps the consent receipt after the login transaction has expired while the session is valid', () => {
    const value = {
      ...session(),
      consent: { version: POLICY_VERSION, audience: 'adult', acceptedAt: Date.now() - 3600_000 },
    };
    const current = readSession(request('api/nuni/session', {
      cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, value)}`,
    }));
    expect(current).toEqual(value);
  });
  it('keeps a pre-existing session valid without inventing a consent receipt', () => {
    const value = session();
    const current = readSession(request('api/nuni/session', {
      cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, value)}`,
    }));
    expect(current).toEqual(value);
    expect(current).not.toHaveProperty('consent');
  });
  it.each(['missing', 'expired'])('rejects a %s consent receipt before a token exchange', async (kind) => {
    const login = {
      ...tx(),
      ...(kind === 'expired' ? {
        consent: { version: POLICY_VERSION, audience: 'adult', acceptedAt: Date.now() - 600_001 },
      } : {}),
      state: 's'.repeat(43),
      verifier: 'v'.repeat(43),
      callback: 'https://nuni.tw/auth/platform/callback',
      expiresAt: Date.now() + 600_000,
    };
    const result = await finishGoogle(request(`auth/platform/callback?state=${login.state}&code=test-code`, {
      cookie: `${LOGIN_COOKIE}=${sealCookie(LOGIN_COOKIE, login)}`,
    }));
    expect(result.headers.get('location')).toBe('https://nuni.tw/classroom/login?issue=expired');
    expect(result.cookies.has(LOGIN_COOKIE)).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([
    { policyVersion: POLICY_VERSION, termsAccepted: 'yes' },
    { ...consentFields, policyVersion: 'old-policy-version' },
  ])('rejects incomplete or old consent before upstream requests or revoking the current account: %j', async (post) => {
    const current = session();
    const started = await startGoogle(request('auth/platform/start', {
      post,
      cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, current)}`,
    }));
    expect(fetcher).not.toHaveBeenCalled();
    expect(started.cookies.has(SESSION_COOKIE)).toBe(false);
    expect(started.cookies.has(LOGIN_COOKIE)).toBe(false);
    expect(started.headers.get('location')).toContain('issue=consent');
  });
  it('keeps the same-origin boundary and current account when a cross-site form includes valid confirmations', async () => {
    const started = await startGoogle(request('auth/platform/start?returnUrl=https://attacker.example', {
      post: consentFields,
      origin: 'https://attacker.example',
      cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, session())}`,
    }));
    expect(fetcher).not.toHaveBeenCalled();
    expect(started.cookies.has(SESSION_COOKIE)).toBe(false);
    expect(started.cookies.has(LOGIN_COOKIE)).toBe(false);
    expect(started.headers.get('location')).toBe('https://nuni.tw/classroom/login?issue=unavailable');
  });
  it('keeps state, verifier and nonce encrypted and binds S256 to the registered callback', async () => {
    fetcher.mockResolvedValue(response(tx()));
    const started = await startGoogle(request('auth/platform/start', { post: consentFields }));
    expect(started.status).toBe(303);
    expect(started.cookies.has(SESSION_COOKIE)).toBe(false);
    const cookie = started.cookies.get(LOGIN_COOKIE)!.value;
    const login = openCookie(LOGIN_COOKIE, cookie)!;
    const destination = new URL(started.headers.get('location')!);
    expect(destination.origin).toBe('https://accounts.google.com');
    expect(destination.searchParams.get('redirect_uri')).toBe(
      'https://nuni.tw/auth/platform/callback',
    );
    expect(destination.searchParams.get('state')).toBe(login.state);
    expect(destination.searchParams.get('code_challenge')).toBe(
      createHash('sha256').update(String(login.verifier)).digest('base64url'),
    );
    expect(started.cookies.get(LOGIN_COOKIE)?.httpOnly).toBe(true);
    expect(cookie).not.toContain(String(login.verifier));
    expect(login.consent).toEqual({ version: POLICY_VERSION, audience: 'adult', acceptedAt: expect.any(Number) });
  });
  it.each(['active', 'pending-logout'])('preserves the %s account on a stale Google start without implicit logout', async kind => {
    const current = { ...session(), ...(kind === 'pending-logout' ? { pendingLogout: true } : {}) };
    const result = await startGoogle(request('auth/platform/start?returnUrl=%2Fmerchant%2Fworkspace', {
      post: consentFields, cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, current)}`,
    }));
    const location = new URL(result.headers.get('location')!);
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('issue')).toBe('session_changed');
    expect(location.searchParams.get('returnUrl')).toBe('/merchant/workspace');
    expect(result.headers.has('set-cookie')).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('rejects a malicious token endpoint returned by the upstream', async () => {
    fetcher.mockResolvedValue(response({ ...tx(), tokenEndpoint: 'https://attacker.example' }));
    const result = await startGoogle(request('auth/platform/start', { post: consentFields }));
    expect(result.headers.get('location')).toBe(
      'https://nuni.tw/classroom/login?issue=unavailable',
    );
    expect(result.cookies.has(LOGIN_COOKIE)).toBe(false);
  });
  it.each(['ACCOUNT_CONSENT_REQUIRED', 'LOGIN_CANCELLED', 'LOGIN_EXPIRED', 'SESSION_CHANGED'])(
    'does not treat upstream start code %s as a local recovery reason',
    async (code) => {
      fetcher.mockResolvedValueOnce(response({ error: { code } }, 400));
      const result = await startGoogle(request('auth/platform/start', { post: consentFields }));
      expect(new URL(result.headers.get('location')!).searchParams.get('issue')).toBe('unavailable');
      expect(result.cookies.has(LOGIN_COOKIE)).toBe(false);
      expect(result.cookies.has(SESSION_COOKIE)).toBe(false);
    },
  );
  it.each([
    '/social?campus=tw-pu',
    '/orders?campus=pu',
    '/student-card?campus=pu',
    '/ai-assistant?campus=pu',
    '/merchant',
    '/merchant/apply',
    '/merchant/workspace',
    '/auth/platform/class-workspace/join',
    '/auth/platform/class-workspace/new',
    '/timetable?schoolId=ntu#today',
    '/calendar?campus=nthu#week',
    '/import?schoolId=pu',
    '/dormitory?schoolId=ntu',
    '/food?tenant=pu&order=order-1',
    '/food?school=PU&schoolId=pu&campus=nthu',
    '/shops/?campus=all',
    '/shops?schoolId=pu&campus=nthu',
    '/lost-found?schoolId=pu',
    '/lost-found/platform?schoolId=nthu&mine=1',
    '/lost-found/platform/post?schoolId=pu',
    '/lost-found/platform/plf_11111111-1111-4111-8111-111111111111?schoolId=pu#contact',
    '/grades',
    '/classroom/material-bookmarks?campus=pu',
    '/tronclass',
    '/map?school=pu&focus=library#route',
    '/bus?school=pu',
    '/announcements/news-123?schoolId=tw-pu',
    '/cafeteria/stall?schoolId=pu',
    '/classroom/course/cw_11111111-1111-4111-8111-111111111111#assignment-cwa_22222222-2222-4222-8222-222222222222',
  ])('returns to the verified original task after OAuth: %s', async (returnUrl) => {
    fetcher.mockResolvedValueOnce(response(tx()));
    const started = await startGoogle(
      request(`auth/platform/start?returnUrl=${encodeURIComponent(returnUrl)}`, { post: consentFields }),
    );
    const cookie = started.cookies.get(LOGIN_COOKIE)!.value;
    const login = openCookie(LOGIN_COOKIE, cookie)!;
    expect(login.returnUrl).toBe(returnUrl);
    fetcher
      .mockResolvedValueOnce(response({ id_token: 'signed-provider-token' }))
      .mockResolvedValueOnce(
        response({ sessionHandle: session().sessionHandle, expiresInSeconds: 3600 }),
      );
    const result = await finishGoogle(
      request(`auth/platform/callback?state=${login.state}&code=test-code`, {
        cookie: `${LOGIN_COOKIE}=${cookie}`,
      }),
    );
    const next = new URL(result.headers.get('location')!);
    expect(next.pathname).toBe('/auth/platform/google/complete');
    expect(next.searchParams.get('returnUrl')).toBe(returnUrl);
    const pendingCookie = googleLoginPendingCookie(next.searchParams.get('state')!);
    expect(openCookie(pendingCookie, result.cookies.get(pendingCookie)?.value)?.returnUrl).toBe(returnUrl);
    expect(result.cookies.has(SESSION_COOKIE)).toBe(false);
  });
  it('preserves a safe merchant destination when starting login is unavailable', async () => {
    vi.stubEnv('PLATFORM_GOOGLE_LOGIN_ENABLED', 'false');
    const result = await startGoogle(
      request('auth/platform/start?returnUrl=%2Fmerchant', { post: consentFields }),
    );
    const location = new URL(result.headers.get('location')!);
    expect(location.pathname).toBe('/login');
    expect(location.searchParams.get('returnUrl')).toBe('/merchant');
    expect(location.searchParams.get('issue')).toBe('unavailable');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each([
    '/merchant?application=current',
    '/merchant/workspace',
    '/merchant/apply',
    `/classroom/course/${id}#assignment-${assignmentId}`,
    '/grades?tab=feedback',
    '/food?tenant=pu&order=order-1',
    'https://attacker.example',
  ])(
    'only keeps the trusted safe transaction destination after cancellation: %s',
    async (target) => {
      const login = {
        ...tx(),
        consent: { version: POLICY_VERSION, acceptedAt: Date.now(), audience: 'adult' },
        returnUrl: target,
        state: 's'.repeat(43),
        verifier: 'v'.repeat(43),
        callback: 'https://nuni.tw/auth/platform/callback',
        expiresAt: Date.now() + 600_000,
      };
      const result = await finishGoogle(
        request(
          `auth/platform/callback?state=${login.state}&error=access_denied&returnUrl=https://attacker.example`,
          { cookie: `${LOGIN_COOKIE}=${sealCookie(LOGIN_COOKIE, login)}` },
        ),
      );
      const destination = new URL(result.headers.get('location')!);
      expect(destination.origin).toBe('https://nuni.tw');
      expect(destination.pathname).toBe(target.startsWith('/merchant') ? '/login' : '/classroom/login');
      expect(destination.searchParams.get('issue')).toBe('cancelled');
      expect(destination.searchParams.get('returnUrl')).toBe(
        target.startsWith('/') ? target : null,
      );
      expect(result.cookies.has(LOGIN_COOKIE)).toBe(false);
      expect(result.cookies.has(SESSION_COOKIE)).toBe(false);
      expect(fetcher).not.toHaveBeenCalled();
    },
  );
  it.each([
    'missing transaction',
    'expired transaction',
    'missing consent',
    'wrong state',
    'duplicate state',
    'duplicate error',
    'code and error',
    'invalid verifier',
  ])('does not trust a cancellation with %s', async (kind) => {
    const login: Record<string, unknown> = {
      ...tx(),
      consent: { version: POLICY_VERSION, acceptedAt: Date.now(), audience: 'adult' },
      state: 's'.repeat(43),
      verifier: 'v'.repeat(43),
      callback: 'https://nuni.tw/auth/platform/callback',
      expiresAt: Date.now() + 600_000,
    };
    const query = new URLSearchParams({ state: String(login.state), error: 'access_denied' });
    if (kind === 'expired transaction') login.expiresAt = Date.now() - 1;
    if (kind === 'missing consent') delete login.consent;
    if (kind === 'wrong state') query.set('state', 'wrong');
    if (kind === 'duplicate state') query.append('state', String(login.state));
    if (kind === 'duplicate error') query.append('error', 'access_denied');
    if (kind === 'code and error') query.set('code', 'do-not-exchange');
    if (kind === 'invalid verifier') login.verifier = 'invalid';
    const result = await finishGoogle(request(`auth/platform/callback?${query}`, {
      ...(kind === 'missing transaction' ? {} : { cookie: `${LOGIN_COOKIE}=${sealCookie(LOGIN_COOKIE, login)}` }),
    }));
    expect(new URL(result.headers.get('location')!).searchParams.get('issue')).toBe('expired');
    expect(result.cookies.has(LOGIN_COOKIE)).toBe(false);
    expect(result.cookies.has(SESSION_COOKIE)).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it.each(['provider error', 'invalid token response', 'disabled service'])(
    'preserves the task and reports service unavailability for %s without reflecting provider details',
    async (kind) => {
      const login = {
        ...tx(),
        consent: { version: POLICY_VERSION, acceptedAt: Date.now(), audience: 'adult' },
        returnUrl: '/merchant/workspace?application=current#status',
        state: 's'.repeat(43),
        verifier: 'v'.repeat(43),
        callback: 'https://nuni.tw/auth/platform/callback',
        expiresAt: Date.now() + 600_000,
      };
      const query = new URLSearchParams({ state: login.state });
      if (kind === 'provider error') {
        query.set('error', 'server_error');
        query.set('error_description', 'sensitive-provider-details');
      } else {
        query.set('code', 'test-code');
      }
      if (kind === 'disabled service') vi.stubEnv('PLATFORM_GOOGLE_LOGIN_ENABLED', 'false');
      if (kind === 'invalid token response') fetcher.mockResolvedValueOnce(response({ unexpected: true }));
      const result = await finishGoogle(request(`auth/platform/callback?${query}`, {
        cookie: `${LOGIN_COOKIE}=${sealCookie(LOGIN_COOKIE, login)}`,
      }));
      const location = new URL(result.headers.get('location')!);
      expect(location.pathname).toBe('/login');
      expect(location.searchParams.get('returnUrl')).toBe(login.returnUrl);
      expect(location.searchParams.get('issue')).toBe('unavailable');
      expect(JSON.stringify([...result.headers])).not.toContain('sensitive-provider-details');
      expect(result.cookies.has(LOGIN_COOKIE)).toBe(false);
      expect(result.cookies.has(SESSION_COOKIE)).toBe(false);
      expect(fetcher).toHaveBeenCalledTimes(kind === 'invalid token response' ? 1 : 0);
    },
  );
  it.each(['ACCOUNT_CONSENT_REQUIRED', 'LOGIN_CANCELLED', 'LOGIN_EXPIRED', 'SESSION_CHANGED'])(
    'does not treat upstream session code %s as a local recovery reason after a verified callback',
    async (code) => {
      const login = {
        ...tx(),
        consent: { version: POLICY_VERSION, acceptedAt: Date.now(), audience: 'adult' },
        returnUrl: '/merchant/workspace?application=current#status',
        state: 's'.repeat(43),
        verifier: 'v'.repeat(43),
        callback: 'https://nuni.tw/auth/platform/callback',
        expiresAt: Date.now() + 600_000,
      };
      fetcher
        .mockResolvedValueOnce(response({ id_token: 'signed-provider-token' }))
        .mockResolvedValueOnce(response({ error: { code } }, 400));
      const result = await finishGoogle(request(`auth/platform/callback?state=${login.state}&code=test-code`, {
        cookie: `${LOGIN_COOKIE}=${sealCookie(LOGIN_COOKIE, login)}`,
      }));
      const location = new URL(result.headers.get('location')!);
      expect(location.pathname).toBe('/login');
      expect(location.searchParams.get('returnUrl')).toBe(login.returnUrl);
      expect(location.searchParams.get('issue')).toBe('unavailable');
      expect(result.cookies.has(LOGIN_COOKIE)).toBe(false);
      expect(result.cookies.has(SESSION_COOKIE)).toBe(false);
      expect(fetcher).toHaveBeenCalledTimes(2);
    },
  );
  it.each([
    'https://attacker.example', '//attacker.example', '/auth/platform/start', '/grades?tab=semester',
    '/lost-found?source=school&schoolId=pu', '/lost-found/post', '/lost-found/legacy-item',
    '/lost-found/platform/legacy-item', '/lost-found/platform/post/extra',
  ])(
    'does not carry an external or school-only destination into the login transaction: %s',
    async (target) => {
      fetcher.mockResolvedValue(response(tx()));
      const started = await startGoogle(
        request(`auth/platform/start?returnUrl=${encodeURIComponent(target)}`, { post: consentFields }),
      );
      const login = openCookie(LOGIN_COOKIE, started.cookies.get(LOGIN_COOKIE)!.value)!;
      expect(login.returnUrl).toBe('/classroom');
    },
  );
  it('rejects mismatched state before any token exchange', async () => {
    const login = {
      ...tx(),
      consent: { version: POLICY_VERSION, acceptedAt: Date.now(), audience: 'adult' },
      state: 's'.repeat(43),
      verifier: 'v'.repeat(43),
      callback: 'https://nuni.tw/auth/platform/callback',
      expiresAt: Date.now() + 600_000,
    };
    const result = await finishGoogle(
      request('auth/platform/callback?state=wrong&code=secret-code', {
        cookie: `${LOGIN_COOKIE}=${sealCookie(LOGIN_COOKIE, login)}`,
      }),
    );
    expect(result.headers.get('location')).toBe('https://nuni.tw/classroom/login?issue=expired');
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('exchanges only at Google and stages the returned platform handle without activating the login', async () => {
    const login = {
      ...tx(),
      consent: { version: POLICY_VERSION, acceptedAt: Date.now(), audience: 'adult' },
      state: 's'.repeat(43),
      verifier: 'v'.repeat(43),
      callback: 'https://nuni.tw/auth/platform/callback',
      expiresAt: Date.now() + 600_000,
    };
    fetcher
      .mockResolvedValueOnce(response({ id_token: 'signed-provider-token' }))
      .mockResolvedValueOnce(
        response({ sessionHandle: session().sessionHandle, expiresInSeconds: 3600 }),
      );
    const result = await finishGoogle(
      request(`auth/platform/callback?state=${login.state}&code=secret-code`, {
        cookie: `${LOGIN_COOKIE}=${sealCookie(LOGIN_COOKIE, login)}`,
      }),
    );
    const next = new URL(result.headers.get('location')!);
    expect(next.pathname).toBe('/auth/platform/google/complete');
    const cookieName = googleLoginPendingCookie(next.searchParams.get('state')!);
    expect(openCookie(cookieName, result.cookies.get(cookieName)?.value)?.session).toMatchObject({ sessionHandle: session().sessionHandle });
    expect(result.cookies.get(cookieName)?.httpOnly).toBe(true);
    expect(result.cookies.get(cookieName)?.maxAge).toBeLessThanOrEqual(60);
    expect(result.cookies.has(SESSION_COOKIE)).toBe(false);
    expect(result.cookies.has(LOGIN_COOKIE)).toBe(false);
    expect(fetcher.mock.calls[0][0]).toBe('https://oauth2.googleapis.com/token');
    expect(fetcher.mock.calls[1][0]).toBe('https://api.nuni.tw/v1/auth/platform/sessions');
    expect(JSON.stringify([...result.headers])).not.toContain('signed-provider-token');
  });
  it('rejects a delayed callback when another account is already signed in', async () => {
    const login = {
      ...tx(),
      consent: { version: POLICY_VERSION, acceptedAt: Date.now(), audience: 'adult' },
      state: 's'.repeat(43),
      verifier: 'v'.repeat(43),
      callback: 'https://nuni.tw/auth/platform/callback',
      expiresAt: Date.now() + 600_000,
    };
    const result = await finishGoogle(
      request(`auth/platform/callback?state=${login.state}&code=secret-code`, {
        cookie: `${LOGIN_COOKIE}=${sealCookie(LOGIN_COOKIE, login)}; ${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, session())}`,
      }),
    );
    expect(fetcher).not.toHaveBeenCalled();
    expect(new URL(result.headers.get('location')!).searchParams.get('issue')).toBe('session_changed');
    expect(result.cookies.has(SESSION_COOKIE)).toBe(false);
    expect(result.cookies.has(LOGIN_COOKIE)).toBe(false);
  });
  it.each(['success', 'token failure', 'unknown platform result'] as const)(
    'preserves a newer pending login when an older callback finishes with %s',
    async (outcome) => {
      fetcher.mockResolvedValueOnce(response(tx()));
      const firstStart = await startGoogle(request('auth/platform/start', { post: consentFields }));
      const firstCookie = firstStart.cookies.get(LOGIN_COOKIE)!.value;
      const firstLogin = openCookie(LOGIN_COOKIE, firstCookie)!;
      const waiting = Promise.withResolvers<void>();
      const lateReply = Promise.withResolvers<Response>();
      fetcher.mockImplementation((url: string) => {
        if (url === 'https://api.nuni.tw/v1/auth/platform/login-transactions') {
          return Promise.resolve(response({
            ...tx(), transactionId: `pt_${'b'.repeat(43)}`, nonce: 'c'.repeat(43),
          }));
        }
        if (url === 'https://oauth2.googleapis.com/token' && outcome !== 'token failure') {
          return Promise.resolve(response({ id_token: 'signed-provider-token' }));
        }
        if (url === 'https://oauth2.googleapis.com/token' ||
            url === 'https://api.nuni.tw/v1/auth/platform/sessions') {
          waiting.resolve();
          return lateReply.promise;
        }
        throw new Error('Unexpected OAuth request in deferred callback test');
      });
      const firstFinish = finishGoogle(request(
        `auth/platform/callback?state=${firstLogin.state}&code=first-code`,
        { cookie: `${LOGIN_COOKIE}=${firstCookie}` },
      ));
      await waiting.promise;

      const newerStart = await startGoogle(request('auth/platform/start', { post: consentFields }));
      const newerCookie = newerStart.cookies.get(LOGIN_COOKIE)!.value;
      const newerLogin = openCookie(LOGIN_COOKIE, newerCookie)!;
      expect(newerLogin.state).not.toBe(firstLogin.state);
      expect(newerLogin.transactionId).toBe(`pt_${'b'.repeat(43)}`);
      expect(newerStart.cookies.get(LOGIN_COOKIE)?.maxAge).toBeGreaterThan(0);
      expect(newerStart.cookies.get(LOGIN_COOKIE)?.maxAge).toBeLessThanOrEqual(600);

      if (outcome === 'success') {
        lateReply.resolve(response({ sessionHandle: session().sessionHandle, expiresInSeconds: 3600 }));
      } else {
        lateReply.reject(new TypeError('Synthetic response was lost'));
      }
      const late = await firstFinish;
      // Applying this late response must leave the newer HttpOnly transaction intact.
      expect(late.cookies.has(LOGIN_COOKIE)).toBe(false);
      expect(late.cookies.has(SESSION_COOKIE)).toBe(false);
      if (outcome === 'success') {
        const next = new URL(late.headers.get('location')!);
        expect(next.pathname).toBe('/auth/platform/google/complete');
        const name = googleLoginPendingCookie(next.searchParams.get('state')!);
        expect(openCookie(name, late.cookies.get(name)?.value)?.loginState).toBe(firstLogin.state);
      } else expect(late.headers.get('location')).toBe('https://nuni.tw/classroom/login?issue=expired');
      expect(fetcher.mock.calls.filter(([url]) => url === 'https://oauth2.googleapis.com/token')).toHaveLength(1);
      expect(fetcher.mock.calls.filter(([url]) => url === 'https://api.nuni.tw/v1/auth/platform/sessions'))
        .toHaveLength(outcome === 'token failure' ? 0 : 1);
    },
  );
  it('rejects a replay from an older flow without deleting the newer login cookie', async () => {
    fetcher.mockImplementation(() => Promise.resolve(response(tx())));
    const first = await startGoogle(request('auth/platform/start', { post: consentFields }));
    const firstLogin = openCookie(LOGIN_COOKIE, first.cookies.get(LOGIN_COOKIE)!.value)!;
    const newer = await startGoogle(request('auth/platform/start', { post: consentFields }));
    const newerCookie = newer.cookies.get(LOGIN_COOKIE)!.value;
    fetcher.mockClear();

    const replay = await finishGoogle(request(
      `auth/platform/callback?state=${firstLogin.state}&code=replayed-code`,
      { cookie: `${LOGIN_COOKIE}=${newerCookie}` },
    ));
    expect(replay.headers.get('location')).toBe('https://nuni.tw/classroom/login?issue=expired');
    expect(replay.headers.has('set-cookie')).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });
  it('still rejects an expired retained login cookie before exchanging any credential', async () => {
    const login = {
      ...tx(), consent: { version: POLICY_VERSION, acceptedAt: Date.now(), audience: 'adult' },
      state: 's'.repeat(43), verifier: 'v'.repeat(43),
      callback: 'https://nuni.tw/auth/platform/callback', expiresAt: Date.now() - 1,
    };
    const expired = await finishGoogle(request(
      `auth/platform/callback?state=${login.state}&code=expired-code`,
      { cookie: `${LOGIN_COOKIE}=${sealCookie(LOGIN_COOKIE, login)}` },
    ));
    expect(expired.headers.get('location')).toBe('https://nuni.tw/classroom/login?issue=expired');
    expect(expired.headers.has('set-cookie')).toBe(false);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe('Nuni coursework contracts', () => {
  it('rejects malformed lists, unknown roles and cross-workspace receipts', async () => {
    expect(() => parseNuniWorkspace({ ...workspace, memberRole: 'admin' })).toThrow();
    const classes = createNuniClasses(async () => ({ workspaces: null }));
    await expect(classes.list()).rejects.toThrow();
    const assignments = createNuniClasses(async () => ({
      assignments: [
        {
          id: assignmentId,
          workspaceId: id.replace('11111111', '99999999'),
          title: '作業',
          instructions: '內容',
          state: 'open',
          createdAt: new Date().toISOString(),
          closedAt: null,
          unitId: null,
          unitTitle: null,
          dueAt: null,
          submissionCount: 0,
          mySubmission: null,
        },
      ],
    }));
    await expect(assignments.assignments(id)).rejects.toThrow();
  });
  it('parses the actual assignment envelope returned after submission, not a fabricated receipt', async () => {
    const assignment = {
      id: assignmentId,
      workspaceId: id,
      title: '作業',
      instructions: '內容',
      state: 'open',
      createdAt: new Date().toISOString(),
      closedAt: null,
      unitId: null,
      unitTitle: null,
      dueAt: null,
      submissionCount: 1,
      mySubmission: {
        assignmentId,
        platformAccountId: account,
        displayName: '同學',
        body: '答案',
        state: 'submitted',
        submittedAt: new Date().toISOString(),
        teacherFeedback: null,
        reviewedAt: null,
      },
    };
    const transport = vi.fn(async () => assignment);
    const result = await createNuniClasses(transport, account).submit(
      id,
      assignmentId,
      '答案',
      'retry-stable-key',
    );
    expect(result.mySubmission?.body).toBe('答案');
    expect(transport).toHaveBeenCalledWith(
      `class-workspaces/${id}/assignments/${assignmentId}/submit`,
      { body: '答案', idempotencyKey: 'retry-stable-key' },
    );
  });
});

describe('binary attachment responses', () => {
  it.each(['ordinary.txt', '作業照片.pdf', 'quote"\\name\r\n.pdf', "a!b'c(d)*.pdf"])(
    'serves unchanged bytes with a safe filename: %s',
    async (name) => {
      const bytes = new TextEncoder().encode('synthetic attachment');
      for (const download of [false, true]) {
        const result = binaryResponse(bytes, 'application/octet-stream', name, download);
        expect(result.status).toBe(200);
        expect(new Uint8Array(await result.arrayBuffer())).toEqual(bytes);
        const disposition = result.headers.get('Content-Disposition')!;
        expect(disposition).toMatch(download ? /^attachment;/ : /^inline;/);
        expect(disposition).toMatch(/^[\x20-\x7e]+$/);
        expect(disposition).toMatch(/filename="[^"\\]*"; filename\*=UTF-8''/);
        expect(decodeURIComponent(disposition.split("filename*=UTF-8''")[1])).toBe(name);
        if (name === 'ordinary.txt') expect(disposition).toContain('filename="ordinary.txt"');
      }
    },
  );
});
