import { randomBytes } from 'node:crypto';
import { NextRequest } from 'next/server';
import { NuniError, parseNuniPrincipal } from '@campus/shared/src/nuni';
import { campusLoginDestination } from '../accountDestination';
import { validAccountConsentReceipt } from '../accountConsent';
import { accountConsentFailureReasonOf, readJsonAccountConsent } from '../server/accountConsent';
import { getFirebaseAdmin } from '../server/firebaseAdmin';
import { canonicalizePuCampusAccount } from '../server/puIdentity';
import { normalizeTronClassLoginAccount } from '@campus/shared/src/tronClassLoginSchools';
import { decodePuTimetableLoginReceipt, type PuTimetableLoginReceipt } from '../puTimetable';
import { enabledTronClassLoginSchool } from '../server/tronClassLoginSchoolPolicy';
import {
  consumeLoginAccountLimit, consumeLoginIpLimit, requireRateLimitSalt,
  LoginRateLimitError, LoginRateStoreError, type RateLimitFirestore,
} from '../server/loginRateLimit';
import {
  campusLoginHandoffStore, CAMPUS_LOGIN_HANDOFF_TTL_MS,
} from '../server/campusLoginHandoff';
import { logCampusLoginFailure } from '../server/campusLoginLog';
import { campusLoginLogCode } from './campusLoginCodes';
import {
  getTronClassCampusLoginCapability, signInWithTronClassCampus, deliverTronClassCampusSession,
} from '../server/tronClassCampusSignIn';
import {
  apiOrigin, boundedJson, equalSecret, errorResponse, fetchJson, HANDLE, jsonResponse, openCookie,
  readSession, requireSameOrigin, requireSession, revokeSession,
  COURSEWORK_SESSION_COOKIE, SESSION_COOKIE, sessionContext, setCookie, type PlatformSession,
} from './server';

export const CAMPUS_ACCOUNT_PAGE = '/auth/platform/campus';
export const CAMPUS_LOGIN_COOKIE = process.env.NODE_ENV === 'production'
  ? '__Host-campus-account-login' : 'campus-account-login';
const STATE = /^[A-Za-z0-9_-]{43}$/;
const ACCOUNT = /^pa_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
type LmsStatus = { status: 'connected' | 'needs-connection' };
type PendingLogin = {
  state: string;
  browserFlow: string;
  session: PlatformSession;
  platformAccountId: string;
  issuedAt: number;
  expiresAt: number;
  courseworkRevision?: string;
  returnUrl: string;
  lms: LmsStatus;
};

/**
 * 限制登入次數用的帳號鍵。靜宜沿用學號登入入口的寫法，兩個入口共用同一份次數；
 * 別校加上學校代號，避免不同學校的同名帳號互相占用次數。輸入的帳號只用來計次，不判斷身分。
 */
export function campusLoginRateKey(schoolId: string, account: string): string {
  const lowered = account.toLowerCase();
  return schoolId === 'pu' ? canonicalizePuCampusAccount(account) ?? lowered : `${schoolId}:${lowered}`;
}

export async function rateLimitCampusAccountLogin(request: NextRequest, account: string): Promise<void> {
  const admin = await getFirebaseAdmin();
  if (!admin) throw new NuniError(503, 'CAMPUS_LOGIN_UNAVAILABLE');
  const context = { db: admin.db as unknown as RateLimitFirestore, salt: requireRateLimitSalt() };
  // Fly supplies this header. Do not trust arbitrary forwarded-for chains.
  const ip = request.headers.get('fly-client-ip')?.trim() || 'unknown';
  // Share the existing PU scopes so another login entry cannot bypass the budget.
  await consumeLoginIpLimit(ip, context);
  await consumeLoginAccountLimit(account, context);
}

const defaults = {
  capability: getTronClassCampusLoginCapability,
  signIn: signInWithTronClassCampus,
  rateLimit: rateLimitCampusAccountLogin,
  beginHandoff: async (browserFlow: string, state: string, now: number) =>
    (await campusLoginHandoffStore()).begin(browserFlow, state, now),
  createHandoff: async (state: string, handle: string, expiresAt: number, browserFlow: string) =>
    (await campusLoginHandoffStore()).create(state, handle, expiresAt, browserFlow),
  consumeHandoff: async (state: string, handle: string, now: number, browserFlow: string) =>
    (await campusLoginHandoffStore()).consume(state, handle, now, browserFlow),
  claimDelivery: async (browserFlow: string, state: string, now: number) =>
    (await campusLoginHandoffStore()).claimDelivery(browserFlow, state, now),
  validateSession: async (session: PlatformSession, signal?: AbortSignal) =>
    parseNuniPrincipal(await fetchJson(`${apiOrigin()}/v1/auth/platform/sessions/current`, {
      headers: { Accept: 'application/json', Authorization: `Platform ${session.sessionHandle}` },
      signal,
    }, 16_384, { retry: false })).platformAccountId,
  deliverSession: deliverTronClassCampusSession,
  revoke: revokeSession,
  now: () => Date.now(),
  randomState: () => randomBytes(32).toString('base64url'),
};

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new NuniError(400, 'INVALID_REQUEST');
  return value as Record<string, unknown>;
}

function validSession(value: unknown, now: number, maximumTtlMs = 86400_000): value is PlatformSession {
  if (!value || typeof value !== 'object') return false;
  const row = value as PlatformSession;
  return typeof row.sessionHandle === 'string' && HANDLE.test(row.sessionHandle) &&
    Number.isSafeInteger(row.expiresAt) && row.expiresAt > now &&
    row.expiresAt <= now + maximumTtlMs && row.pendingLogout === undefined;
}

function lmsStatus(value: unknown): LmsStatus {
  const row = record(value);
  if (row.status !== 'connected' && row.status !== 'needs-connection')
    throw new NuniError(502, 'CAMPUS_LOGIN_INVALID_RESPONSE');
  return { status: row.status };
}

async function input(request: NextRequest, path: string, keys: string[]) {
  if (request.method !== 'POST') throw new NuniError(405, 'METHOD_NOT_ALLOWED');
  if (request.nextUrl.pathname !== path || request.nextUrl.search)
    throw new NuniError(400, 'INVALID_REQUEST');
  requireSameOrigin(request);
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    throw new NuniError(415, 'INVALID_REQUEST');
  const value = record(await boundedJson(request, 4096));
  if (Object.keys(value).some((key) => !keys.includes(key)))
    throw new NuniError(400, 'INVALID_REQUEST');
  return value;
}

function pendingLogin(request: NextRequest, state: unknown, now: number): PendingLogin {
  const value = openCookie(CAMPUS_LOGIN_COOKIE, request.cookies.get(CAMPUS_LOGIN_COOKIE)?.value);
  if (typeof state !== 'string' || !STATE.test(state) || !value ||
      !equalSecret(value.state, state) || !validSession(value.session, now, 180_000) ||
      !validAccountConsentReceipt(value.session.consent, now) ||
      typeof value.browserFlow !== 'string' || !STATE.test(value.browserFlow) ||
      typeof value.platformAccountId !== 'string' || !ACCOUNT.test(value.platformAccountId) ||
      typeof value.issuedAt !== 'number' || !Number.isSafeInteger(value.issuedAt) || value.issuedAt > now ||
      typeof value.expiresAt !== 'number' || !Number.isSafeInteger(value.expiresAt) ||
      value.expiresAt <= now || value.expiresAt - value.issuedAt !== CAMPUS_LOGIN_HANDOFF_TTL_MS ||
      typeof value.returnUrl !== 'string' || value.returnUrl !== campusLoginDestination(value.returnUrl))
    throw new NuniError(409, 'CAMPUS_LOGIN_EXPIRED');
  return { ...value, lms: lmsStatus(value.lms) } as PendingLogin;
}

/**
 * Cloudflare replaces an origin 502/504 with its own error page, so the browser never sees our
 * JSON code and can only show a generic reference. Send those as 500 with the same code.
 */
function edgeSafeError(error: NuniError): NuniError {
  return error.status === 502 || error.status === 504 ? new NuniError(500, error.code) : error;
}

function responseError(error: unknown) {
  if (error instanceof LoginRateLimitError) {
    logCampusLoginFailure({ code: 'RATE_LIMITED', stage: 'bff' });
    return errorResponse(new NuniError(429, 'RATE_LIMITED'));
  }
  if (error instanceof LoginRateStoreError) {
    logCampusLoginFailure({ code: 'CAMPUS_LOGIN_UNAVAILABLE', stage: 'bff' });
    return errorResponse(new NuniError(503, 'CAMPUS_LOGIN_UNAVAILABLE'));
  }
  const code = error instanceof NuniError ? campusLoginLogCode(error.code) : 'SERVICE_UNAVAILABLE';
  const consentReason = code === 'ACCOUNT_CONSENT_REQUIRED' ? accountConsentFailureReasonOf(error) : undefined;
  logCampusLoginFailure({
    code,
    stage: 'bff',
    ...(consentReason ? { consentReason } : {}),
  });
  return errorResponse(error instanceof NuniError ? edgeSafeError(error) : error);
}

/** The school bridge redeems this receipt; no timetable or school cookies enter login JSON. */
function timetableLoginField(result: { timetableLogin?: unknown; platformAccountId: string; lms: { status: string; revision?: unknown } }):
  { timetableLogin?: PuTimetableLoginReceipt } {
  const receipt = decodePuTimetableLoginReceipt(result.timetableLogin);
  return receipt && receipt.accountId === result.platformAccountId && result.lms.status === 'connected' &&
    receipt.bindingRevision === result.lms.revision ? { timetableLogin: receipt } : {};
}

export function createCampusAccountLoginRoutes(overrides: Partial<typeof defaults> = {}) {
  const deps = { ...defaults, ...overrides };
  // Cleanup is best effort. Never put an opaque handle or upstream response in a log.
  const discard = async (session: PlatformSession) => { try { await deps.revoke(session); } catch { /* expires upstream */ } };
  return {
    async native(request: NextRequest) {
      let staged: PlatformSession | null = null;
      try {
        // A bearer handoff is only for the native client. Browser requests use the cookie flow.
        if (request.method !== 'POST' || request.nextUrl.search ||
            ['origin', 'sec-fetch-site', 'authorization', 'cookie'].some(name => request.headers.has(name)) ||
            request.headers.get('x-nuni-native') !== 'campus-login')
          throw new NuniError(403, 'ORIGIN_REJECTED');
        if (request.headers.get('content-type')?.split(';')[0]?.trim() !== 'application/json')
          throw new NuniError(415, 'INVALID_REQUEST');
        const value = record(await boundedJson(request, 4096));
        readJsonAccountConsent(value.accountConsent, deps.now());
        const enteredAccount = typeof value.account === 'string' && value.account.length <= 100
          ? normalizeTronClassLoginAccount(value.account) : null;
        const school = enabledTronClassLoginSchool(value.schoolId);
        if (Object.keys(value).sort().join(',') !== 'account,accountConsent,consent,password,schoolId' ||
            !school || !enteredAccount || value.consent !== true ||
            typeof value.password !== 'string' || !value.password || value.password.length > 1024)
          throw new NuniError(400, 'INVALID_REQUEST');
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(65_000)]);
        if (!(await deps.capability()).available) throw new NuniError(503, 'CAMPUS_LOGIN_UNAVAILABLE');
        await deps.rateLimit(request, campusLoginRateKey(school.schoolId, enteredAccount));
        signal.throwIfAborted();
        const result = await deps.signIn({
          mode: 'sign-in', schoolId: school.schoolId, account: enteredAccount, password: value.password, consent: true,
        }, { signal });
        staged = result.session;
        if (!validSession(staged, deps.now(), 180_000) || !ACCOUNT.test(result.platformAccountId) ||
            await deps.validateSession(staged, signal) !== result.platformAccountId)
          throw new NuniError(502, 'CAMPUS_LOGIN_INVALID_RESPONSE');
        signal.throwIfAborted();
        const delivered = await deps.deliverSession(staged, { signal });
        signal.throwIfAborted();
        if (!validSession(delivered, deps.now()) || delivered.sessionHandle !== staged.sessionHandle)
          throw new NuniError(502, 'CAMPUS_LOGIN_INVALID_RESPONSE');
        return jsonResponse({
          sessionHandle: delivered.sessionHandle, platformAccountId: result.platformAccountId,
          expiresInSeconds: Math.floor((delivered.expiresAt - deps.now()) / 1000),
          courseworkRevision: result.lms.status === 'connected' ? result.lms.revision : null,
        });
      } catch (error) {
        if (staged) await discard(staged);
        return responseError(error);
      }
    },
    async start(request: NextRequest) {
      let newSession: PlatformSession | null = null;
      try {
        const value = await input(request, `${CAMPUS_ACCOUNT_PAGE}/start`,
          ['schoolId', 'account', 'password', 'consent', 'accountConsent', 'mode', 'returnUrl', 'browserFlow']);
        const accountConsent = readJsonAccountConsent(value.accountConsent, deps.now());
        const account = typeof value.account === 'string' && value.account.length <= 100
          ? normalizeTronClassLoginAccount(value.account) : null;
        const school = enabledTronClassLoginSchool(value.schoolId);
        if (!school || !account || value.consent !== true ||
            typeof value.browserFlow !== 'string' || !STATE.test(value.browserFlow) ||
            typeof value.password !== 'string' || !value.password || value.password.length > 1024 ||
            (value.mode !== 'sign-in' && value.mode !== 'link-existing') ||
            (value.returnUrl !== undefined && (typeof value.returnUrl !== 'string' || value.returnUrl.length > 1200)))
          throw new NuniError(400, 'INVALID_REQUEST');
        const existing = value.mode === 'link-existing' ? requireSession(request) : undefined;
        if (!existing && readSession(request)) throw new NuniError(409, 'SESSION_CHANGED');
        request.signal.throwIfAborted();
        if (!(await deps.capability()).available) throw new NuniError(503, 'CAMPUS_LOGIN_UNAVAILABLE');
        request.signal.throwIfAborted();
        await deps.rateLimit(request, campusLoginRateKey(school.schoolId, account));
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(55_000)]);
        signal.throwIfAborted();
        const state = deps.randomState();
        if (!existing) await deps.beginHandoff(value.browserFlow, state, deps.now());
        signal.throwIfAborted();
        const result = await deps.signIn({
          schoolId: school.schoolId, account, password: value.password,
          consent: true, mode: value.mode,
        }, { signal, readCourseTimes: true, ...(existing ? { existingSession: existing } : {}) });
        if (!existing && validSession(result.session, deps.now())) newSession = result.session;
        signal.throwIfAborted();
        if (!validSession(result.session, deps.now(), existing ? 31 * 86400_000 : 180_000) ||
            !ACCOUNT.test(result.platformAccountId))
          throw new NuniError(502, 'CAMPUS_LOGIN_INVALID_RESPONSE');
        const lms = lmsStatus(result.lms);
        const returnUrl = campusLoginDestination(value.returnUrl as string | undefined);
        if (existing) {
          if (result.session.sessionHandle !== existing.sessionHandle || result.created !== false ||
              await deps.validateSession(existing, signal) !== result.platformAccountId)
            throw new NuniError(409, 'SESSION_CHANGED');
          signal.throwIfAborted();
          if (!validSession(existing, deps.now(), 31 * 86400_000))
            throw new NuniError(401, 'SIGN_IN_REQUIRED');
          // Linking never replaces the existing session cookie, even if another tab changes accounts.
          const response = jsonResponse({ linked: true, returnUrl, lms, ...timetableLoginField(result) });
          // 課業讀取目前只連靜宜，別校不發課業連線的 cookie。
          if (result.lms.status === 'connected' && school.schoolId === 'pu') {
            if (typeof result.lms.revision !== 'string' || !/^[a-f0-9]{32}$/.test(result.lms.revision))
              throw new NuniError(502, 'CAMPUS_LOGIN_INVALID_RESPONSE');
            // This proof comes only from the trusted, same-account campus login.
            // A late link response cannot replace another tab's platform login.
            setCookie(response, COURSEWORK_SESSION_COOKIE, {
              context: sessionContext(existing), schoolId: 'pu', revision: result.lms.revision,
              expiresAt: existing.expiresAt,
            }, existing.expiresAt);
          }
          return response;
        }
        const issuedAt = deps.now();
        const expiresAt = issuedAt + CAMPUS_LOGIN_HANDOFF_TTL_MS;
        await deps.createHandoff(state, result.session.sessionHandle, expiresAt, value.browserFlow);
        signal.throwIfAborted();
        // Only the opaque receipt crosses the page; it is not a school-session grant.
        const response = jsonResponse({
          next: `${CAMPUS_ACCOUNT_PAGE}/complete`, state, mode: 'sign-in', ...timetableLoginField(result),
        });
        setCookie(response, CAMPUS_LOGIN_COOKIE, {
          state, browserFlow: value.browserFlow,
          session: { ...result.session, consent: accountConsent }, platformAccountId: result.platformAccountId,
          issuedAt, expiresAt, returnUrl, lms,
          ...(result.lms.status === 'connected' ? { courseworkRevision: result.lms.revision } : {}),
        }, expiresAt);
        newSession = null; // Only the short-lived pending cookie is delivered here.
        return response;
      } catch (error) {
        if (newSession) await discard(newSession);
        return responseError(error);
      }
    },
    async complete(request: NextRequest) {
      let owned: PendingLogin | null = null;
      try {
        const value = await input(request, `${CAMPUS_ACCOUNT_PAGE}/complete`, ['state']);
        const pending = pendingLogin(request, value.state, deps.now());
        // A second request must not revoke a session already handed to the first request.
        await deps.consumeHandoff(pending.state, pending.session.sessionHandle, deps.now(), pending.browserFlow);
        owned = pending;
        const current = readSession(request);
        if (current) {
          if (current.sessionHandle === pending.session.sessionHandle) owned = null;
          throw new NuniError(409, 'SESSION_CHANGED');
        }
        if (!(await deps.capability()).available) throw new NuniError(503, 'CAMPUS_LOGIN_UNAVAILABLE');
        request.signal.throwIfAborted();
        const remaining = pending.expiresAt - deps.now();
        if (remaining <= 0) throw new NuniError(409, 'CAMPUS_LOGIN_EXPIRED');
        const signal = AbortSignal.any([request.signal, AbortSignal.timeout(Math.min(remaining, 15_000))]);
        if (await deps.validateSession(pending.session, signal) !== pending.platformAccountId)
          throw new NuniError(409, 'SESSION_CHANGED');
        signal.throwIfAborted();
        if (pending.expiresAt <= deps.now()) throw new NuniError(409, 'CAMPUS_LOGIN_EXPIRED');
        const delivered = await deps.deliverSession(pending.session, { signal });
        signal.throwIfAborted();
        if (!validSession(delivered, deps.now()) || delivered.sessionHandle !== pending.session.sessionHandle)
          throw new NuniError(502, 'CAMPUS_LOGIN_INVALID_RESPONSE');
        if (pending.expiresAt <= deps.now() || !validSession(pending.session, deps.now()))
          throw new NuniError(409, 'CAMPUS_LOGIN_EXPIRED');
        // Last asynchronous operation: an older response must not deliver after a newer
        // campus attempt became current while platform validation/delivery was pending.
        // The client additionally holds one same-origin Web Lock through response parsing.
        await deps.claimDelivery(pending.browserFlow, pending.state, deps.now());
        signal.throwIfAborted();
        if (pending.expiresAt <= deps.now()) throw new NuniError(409, 'CAMPUS_LOGIN_EXPIRED');
        const response = jsonResponse({ returnUrl: pending.returnUrl, lms: pending.lms });
        setCookie(response, SESSION_COOKIE, {
          ...delivered,
          consent: pending.session.consent,
          ...(pending.courseworkRevision ? { courseworkRevision: pending.courseworkRevision } : {}),
        }, delivered.expiresAt);
        // A concurrent start may already have delivered a newer pending cookie.
        // Leave this one to its 60-second TTL; the shared ledger prevents replay.
        owned = null;
        return response;
      } catch (error) {
        if (owned) await discard(owned.session);
        // A late error response must not erase a newer pending login cookie.
        return responseError(error);
      }
    },
  };
}

const routes = createCampusAccountLoginRoutes();
export const nativeCampusAccountLogin = routes.native;
export const startCampusAccountLogin = routes.start;
export const completeCampusAccountLogin = routes.complete;
