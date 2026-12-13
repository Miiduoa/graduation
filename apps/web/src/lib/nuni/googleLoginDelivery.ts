import { randomBytes } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { NuniError, parseNuniPrincipal } from '@campus/shared/src/nuni';
import { platformDestination } from '../accountDestination';
import { validAccountConsentReceipt } from '../accountConsent';
import { ACCOUNT_LOGIN_FLOW_TOKEN } from '../accountLoginCoordination';
import { GOOGLE_LOGIN_COMPLETE_PAGE, GOOGLE_LOGIN_DELIVERY_PATH, GOOGLE_LOGIN_DELIVERY_STATE,
  GOOGLE_LOGIN_DELIVERY_TTL_MS } from '../googleLoginDeliveryContract';
import { campusLoginHandoffStore } from '../server/campusLoginHandoff';
import { isFoodCounterEnabled } from '../foodCounter/enabled';
import { foodCounterStore, readFoodCounterConfig } from '../foodCounter/store';
import { apiOrigin, boundedJson, equalSecret, errorResponse, fetchJson, HANDLE, jsonResponse, LOGIN_COOKIE,
  nuniEnabled, openCookie, publicOrigin, readSession, requireSameOrigin, revokeSession, SESSION_COOKIE,
  setCookie, type PlatformSession } from './server';

type PendingGoogleLogin = {
  state: string; loginState: string; transactionId: string; loginExpiresAt: number;
  issuedAt: number; expiresAt: number; session: PlatformSession; returnUrl: string;
  /** Google 驗證過的信箱，只用於綁定後台邀請的店員。 */
  verifiedEmail?: string;
};
export function googleLoginPendingCookie(state: string): string {
  if (!GOOGLE_LOGIN_DELIVERY_STATE.test(state)) throw new NuniError(409, 'GOOGLE_LOGIN_EXPIRED');
  // Separate flow cookies prevent a late callback from replacing a newer pending handoff.
  return `${process.env.NODE_ENV === 'production' ? '__Host-' : ''}campus-google-delivery-${state}`;
}
function validSession(value: unknown, now: number): value is PlatformSession {
  if (!value || typeof value !== 'object') return false;
  const row = value as PlatformSession;
  return typeof row.sessionHandle === 'string' && HANDLE.test(row.sessionHandle) &&
    Number.isSafeInteger(row.expiresAt) && row.expiresAt > now && row.expiresAt <= now + 86400_000 &&
    row.pendingLogout === undefined && validAccountConsentReceipt(row.consent, now);
}

/** The callback stages an opaque session. It never installs the browser's active login. */
export function stageGoogleLogin(session: PlatformSession, transaction: Record<string, unknown>, now = Date.now(),
  verifiedEmail?: string): NextResponse {
  if (!validSession(session, now) || typeof transaction.state !== 'string' || !GOOGLE_LOGIN_DELIVERY_STATE.test(transaction.state) ||
      typeof transaction.transactionId !== 'string' || !/^pt_[A-Za-z0-9_-]{43}$/.test(transaction.transactionId) ||
      !Number.isSafeInteger(transaction.expiresAt) || (transaction.expiresAt as number) <= now ||
      (transaction.expiresAt as number) > now + 600_000) throw new NuniError(409, 'GOOGLE_LOGIN_EXPIRED');
  const state = randomBytes(32).toString('base64url');
  const returnUrl = platformDestination(typeof transaction.returnUrl === 'string' ? transaction.returnUrl : undefined);
  const expiresAt = Math.min(now + GOOGLE_LOGIN_DELIVERY_TTL_MS, transaction.expiresAt as number, session.expiresAt);
  const pending: PendingGoogleLogin = { state, loginState: transaction.state, transactionId: transaction.transactionId,
    loginExpiresAt: transaction.expiresAt as number, issuedAt: now, expiresAt, session, returnUrl,
    ...(verifiedEmail ? { verifiedEmail } : {}) };
  const query = new URLSearchParams({ state, returnUrl });
  const response = NextResponse.redirect(new URL(`${GOOGLE_LOGIN_COMPLETE_PAGE}?${query}`, publicOrigin()), 303);
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  setCookie(response, googleLoginPendingCookie(state), pending, expiresAt);
  return response;
}

const defaults = {
  now: () => Date.now(),
  enabled: () => nuniEnabled() && process.env.PLATFORM_GOOGLE_LOGIN_ENABLED === 'true' && !!process.env.PLATFORM_GOOGLE_CLIENT_SECRET?.trim(),
  begin: async (flow: string, state: string, now: number) => (await campusLoginHandoffStore()).beginUnclaimed(flow, state, now),
  create: async (state: string, handle: string, expiresAt: number, flow: string) => (await campusLoginHandoffStore()).create(state, handle, expiresAt, flow),
  consume: async (state: string, handle: string, now: number, flow: string) => (await campusLoginHandoffStore()).consume(state, handle, now, flow),
  claim: async (flow: string, state: string, now: number) => (await campusLoginHandoffStore()).claimDelivery(flow, state, now),
  validate: async (session: PlatformSession, signal: AbortSignal) => parseNuniPrincipal(await fetchJson(
    `${apiOrigin()}/v1/auth/platform/sessions/current`, { headers: { Accept: 'application/json',
      Authorization: `Platform ${session.sessionHandle}` }, signal }, 16_384, { retry: false })).platformAccountId,
  revoke: revokeSession,
  // 店員綁定失敗不影響登入；下次登入會再試。
  bindStaff: async (accountId: string, email: string) => {
    if (!isFoodCounterEnabled() || !readFoodCounterConfig()) return;
    try { await foodCounterStore().bindEmail(accountId, email); } catch { /* retried on next sign-in */ }
  },
};

function readPending(request: NextRequest, state: string, now: number): PendingGoogleLogin {
  const pending = openCookie(googleLoginPendingCookie(state), request.cookies.get(googleLoginPendingCookie(state))?.value);
  if (!pending || !equalSecret(pending.state, state) || typeof pending.loginState !== 'string' ||
      !GOOGLE_LOGIN_DELIVERY_STATE.test(pending.loginState) || typeof pending.transactionId !== 'string' ||
      !/^pt_[A-Za-z0-9_-]{43}$/.test(pending.transactionId) || !validSession(pending.session, now) ||
      !Number.isSafeInteger(pending.issuedAt) || (pending.issuedAt as number) > now ||
      !Number.isSafeInteger(pending.expiresAt) || (pending.expiresAt as number) <= now ||
      (pending.expiresAt as number) - (pending.issuedAt as number) > GOOGLE_LOGIN_DELIVERY_TTL_MS ||
      !Number.isSafeInteger(pending.loginExpiresAt) || (pending.loginExpiresAt as number) < (pending.expiresAt as number) ||
      typeof pending.returnUrl !== 'string' || platformDestination(pending.returnUrl) !== pending.returnUrl) {
    throw new NuniError(409, 'GOOGLE_LOGIN_EXPIRED');
  }
  return pending as PendingGoogleLogin;
}

export function createGoogleLoginDeliveryRoute(overrides: Partial<typeof defaults> = {}) {
  const deps = { ...defaults, ...overrides };
  return async (request: NextRequest) => {
    let owned: PendingGoogleLogin | null = null;
    try {
      if (request.method !== 'POST') throw new NuniError(405, 'METHOD_NOT_ALLOWED');
      if (request.nextUrl.pathname !== GOOGLE_LOGIN_DELIVERY_PATH || request.nextUrl.search) throw new NuniError(400, 'INVALID_REQUEST');
      requireSameOrigin(request);
      if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') throw new NuniError(415, 'INVALID_REQUEST');
      const value: unknown = await boundedJson(request, 1024);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new NuniError(400, 'INVALID_REQUEST');
      const input = value as Record<string, unknown>;
      if (Object.keys(input).sort().join(',') !== 'browserFlow,state' || typeof input.state !== 'string' ||
          !GOOGLE_LOGIN_DELIVERY_STATE.test(input.state) || typeof input.browserFlow !== 'string' ||
          !ACCOUNT_LOGIN_FLOW_TOKEN.test(input.browserFlow)) throw new NuniError(400, 'INVALID_REQUEST');
      const pending = readPending(request, input.state, deps.now());
      // Check the latest request cookies before starting a new browser epoch. A stale
      // Google callback must not supersede the newer Google intent or an active account.
      const login = openCookie(LOGIN_COOKIE, request.cookies.get(LOGIN_COOKIE)?.value);
      if (!login || !equalSecret(login.state, pending.loginState) || login.transactionId !== pending.transactionId ||
          login.expiresAt !== pending.loginExpiresAt || (login.expiresAt as number) <= deps.now() ||
          !validAccountConsentReceipt(login.consent, deps.now())) throw new NuniError(409, 'GOOGLE_LOGIN_EXPIRED');
      if (readSession(request)) throw new NuniError(409, 'SESSION_CHANGED');
      if (!deps.enabled()) throw new NuniError(503, 'SIGN_IN_UNAVAILABLE');
      request.signal.throwIfAborted();
      const remaining = pending.expiresAt - deps.now();
      if (remaining <= 0) throw new NuniError(409, 'GOOGLE_LOGIN_EXPIRED');
      const signal = AbortSignal.any([request.signal, AbortSignal.timeout(Math.min(15_000, remaining))]);
      await deps.begin(input.browserFlow, pending.state, deps.now());
      signal.throwIfAborted();
      await deps.create(pending.state, pending.session.sessionHandle, pending.expiresAt, input.browserFlow);
      await deps.consume(pending.state, pending.session.sessionHandle, deps.now(), input.browserFlow);
      owned = pending;
      signal.throwIfAborted();
      const account = await deps.validate(pending.session, signal);
      if (!/^pa_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(account)) throw new NuniError(502, 'INVALID_RESPONSE');
      signal.throwIfAborted();
      if (pending.expiresAt <= deps.now() || !validSession(pending.session, deps.now())) throw new NuniError(409, 'GOOGLE_LOGIN_EXPIRED');
      // The last asynchronous boundary also sees newer campus attempts after abort.
      await deps.claim(input.browserFlow, pending.state, deps.now());
      signal.throwIfAborted();
      if (pending.expiresAt <= deps.now()) throw new NuniError(409, 'GOOGLE_LOGIN_EXPIRED');
      if (isFoodCounterEnabled() && typeof pending.verifiedEmail === 'string') {
        try { await deps.bindStaff(account, pending.verifiedEmail); } catch { /* never blocks sign-in */ }
      }
      const response = jsonResponse({ returnUrl: pending.returnUrl });
      setCookie(response, SESSION_COOKIE, pending.session, pending.session.expiresAt);
      owned = null;
      // Neither LOGIN_COOKIE nor another flow's pending cookie is erased by a late response.
      return response;
    } catch (error) {
      if (owned) { try { await deps.revoke(owned.session); } catch { /* bounded upstream expiry */ } }
      return errorResponse(error);
    }
  };
}
export const deliverGoogleLogin = createGoogleLoginDeliveryRoute();
