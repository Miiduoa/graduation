import type { NextRequest } from 'next/server';
import { NuniError, nuniId } from '@campus/shared/src/nuni';
import { campusLoginRateKey, rateLimitCampusAccountLogin } from './campusAccountLogin';
import { boundedJson, errorResponse, HANDLE, jsonResponse, publicOrigin, revokeSession, type PlatformSession } from './server';
import { LoginRateLimitError, LoginRateStoreError } from '../server/loginRateLimit';
import { normalizeTronClassLoginAccount } from '@campus/shared/src/tronClassLoginSchools';
import { enabledTronClassLoginSchool } from '../server/tronClassLoginSchoolPolicy';
import { getTronClassCampusLoginCapability, signInWithTronClassCampus } from '../server/tronClassCampusSignIn';

const defaults = {
  capability: getTronClassCampusLoginCapability, signIn: signInWithTronClassCampus,
  rateLimit: rateLimitCampusAccountLogin, revoke: revokeSession,
  now: Date.now,
};

export function createNativeCampusAccountLogin(overrides: Partial<typeof defaults> = {}) {
  const deps = { ...defaults, ...overrides };
  return async (request: NextRequest) => {
    let pending: PlatformSession | null = null;
    try {
      if (request.method !== 'POST') throw new NuniError(405, 'METHOD_NOT_ALLOWED');
      if (request.nextUrl.origin !== publicOrigin() || request.nextUrl.pathname !== '/api/nuni/native/campus-login' ||
          request.nextUrl.search) throw new NuniError(400, 'INVALID_REQUEST');
      // Native callers have no cookie session. Browser login uses the separate HttpOnly handoff.
      if (request.headers.get('x-nuni-native') !== '1' ||
          ['origin', 'referer', 'cookie', 'authorization', 'x-campus-session'].some(key => request.headers.has(key)) ||
          [...request.headers.keys()].some(key => key.startsWith('sec-fetch-'))) {
        throw new NuniError(403, 'ORIGIN_REJECTED');
      }
      if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
        throw new NuniError(415, 'INVALID_REQUEST');
      const input = await boundedJson(request, 4096);
      if (!input || typeof input !== 'object' || Array.isArray(input) ||
          Object.keys(input).some(key => !['schoolId', 'account', 'password', 'consent'].includes(key)) ||
          !('schoolId' in input) || !('account' in input) ||
          typeof input.account !== 'string' || input.account.length > 100 ||
          !('password' in input) || typeof input.password !== 'string' || !input.password || input.password.length > 1024 ||
          !('consent' in input) || input.consent !== true) throw new NuniError(400, 'INVALID_REQUEST');
      const school = enabledTronClassLoginSchool(input.schoolId);
      const account = normalizeTronClassLoginAccount(input.account);
      if (!school || !account) throw new NuniError(400, 'INVALID_REQUEST');
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(55_000)]);
      signal.throwIfAborted();
      if (!(await deps.capability()).available) throw new NuniError(503, 'CAMPUS_LOGIN_UNAVAILABLE');
      signal.throwIfAborted();
      await deps.rateLimit(request, campusLoginRateKey(school.schoolId, account));
      signal.throwIfAborted();
      const result = await deps.signIn({
        schoolId: school.schoolId, account, password: input.password, consent: true, mode: 'sign-in',
      }, { signal });
      if (result.session && HANDLE.test(result.session.sessionHandle)) pending = result.session;
      signal.throwIfAborted();
      const platformAccountId = nuniId(result.platformAccountId, 'pa');
      const remaining = pending ? pending.expiresAt - deps.now() : 0;
      if (!pending || pending.pendingLogout || !Number.isSafeInteger(pending.expiresAt) ||
          remaining < 1000 || remaining > 180_000) throw new NuniError(502, 'CAMPUS_LOGIN_INVALID_RESPONSE');
      // Only the short-lived, owner-checked handle leaves this request. The app must
      // deliver it once at the platform API before saving the verified session.
      const response = jsonResponse({ platformAccountId, sessionHandle: pending.sessionHandle,
        expiresInSeconds: Math.floor(remaining / 1000) });
      pending = null;
      return response;
    } catch (error) {
      if (pending) await deps.revoke(pending).catch(() => {});
      if (error instanceof LoginRateLimitError) return errorResponse(new NuniError(429, 'RATE_LIMITED'));
      if (error instanceof LoginRateStoreError) return errorResponse(new NuniError(503, 'CAMPUS_LOGIN_UNAVAILABLE'));
      return errorResponse(error);
    }
  };
}

export const startNativeCampusAccountLogin = createNativeCampusAccountLogin();
