import { createHash, randomBytes } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { NuniError, nuniRecord } from '@campus/shared/src/nuni';
import { platformDestination } from '../accountDestination';
import { readAccountConsent } from '../server/accountConsent';
import { validAccountConsentReceipt } from '../accountConsent';
import type { LoginIssue } from '../loginIssue';
import { googleLoginRecoveryHref } from '../googleLoginDeliveryContract';
import { stageGoogleLogin } from './googleLoginDelivery';
import type { PlatformSession } from './server';
import {
  HANDLE,
  LOGIN_COOKIE,
  equalSecret,
  errorResponse,
  fetchJson,
  nuniEnabled,
  openCookie,
  platformRequest,
  publicOrigin,
  readSession,
  requireSameOrigin,
  revokeSession,
  setCookie,
} from './server';

const GOOGLE_AUTH = 'https://accounts.google.com/o/oauth2/v2/auth';
const GOOGLE_TOKEN = 'https://oauth2.googleapis.com/token';

/**
 * Google 直接從 token endpoint（TLS、附 client secret）回傳的 id_token 不需再驗簽；
 * 仍核對 issuer、audience、nonce 與 email_verified，只用來綁定後台邀請的店員信箱。
 */
export function verifiedGoogleEmail(idToken: string, clientId: string, nonce: string, now = Date.now()): string | undefined {
  try {
    const payload = idToken.split('.')[1];
    if (!payload) return undefined;
    const claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as Record<string, unknown>;
    if (claims.iss !== 'https://accounts.google.com' && claims.iss !== 'accounts.google.com') return undefined;
    if (typeof claims.exp !== 'number' || !Number.isFinite(claims.exp) || Math.floor(now / 1000) >= claims.exp)
      return undefined;
    if (claims.aud !== clientId || claims.nonce !== nonce || claims.email_verified !== true) return undefined;
    if (typeof claims.email !== 'string' || claims.email.length > 254) return undefined;
    const email = claims.email.trim().toLowerCase();
    return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : undefined;
  } catch {
    return undefined;
  }
}

function enabled(): void {
  if (
    !nuniEnabled() ||
    process.env.PLATFORM_GOOGLE_LOGIN_ENABLED !== 'true' ||
    !process.env.PLATFORM_GOOGLE_CLIENT_SECRET?.trim()
  ) {
    throw new NuniError(503, 'SIGN_IN_UNAVAILABLE');
  }
}

function redirect(path: string): NextResponse {
  const response = NextResponse.redirect(new URL(path, publicOrigin()), 303);
  response.headers.set('Cache-Control', 'no-store');
  response.headers.set('Referrer-Policy', 'no-referrer');
  return response;
}

function retryLogin(returnUrl: string, issue: LoginIssue): NextResponse {
  return redirect(googleLoginRecoveryHref(returnUrl, issue));
}

/** Only local checks can choose a specific recovery message; upstream codes are untrusted. */
class LoginRecoveryError extends Error {
  constructor(readonly issue: Exclude<LoginIssue, 'unavailable'>) {
    super(issue);
    this.name = 'LoginRecoveryError';
  }
}

function loginRecoveryIssue(error: unknown): LoginIssue {
  if (error instanceof LoginRecoveryError) return error.issue;
  // A started login whose token or session exchange was lost is retryable as
  // expired; other upstream failures stay unavailable so provider details are
  // never turned into a more specific local reason.
  if (error instanceof NuniError && error.code === 'SERVICE_UNAVAILABLE') return 'expired';
  return 'unavailable';
}

export async function startGoogle(request: NextRequest): Promise<NextResponse> {
  const returnUrl = platformDestination(request.nextUrl.searchParams.get('returnUrl'));
  try {
    enabled();
    requireSameOrigin(request);
    // Reject a missing/old/unchecked confirmation before revoking sessions or contacting Google.
    const consent = await readAccountConsent(request).catch((error: unknown) => {
      // This classification belongs only to our form reader, never a later upstream request.
      if (error instanceof NuniError && error.code === 'ACCOUNT_CONSENT_REQUIRED')
        throw new LoginRecoveryError('consent');
      throw error;
    });
    // Account switching uses the explicit logout flow. A stale sign-in form must
    // never revoke, clear, or rewrite an account completed in another tab.
    if (readSession(request)) throw new LoginRecoveryError('session_changed');
    const tx = nuniRecord(
      await platformRequest('login-transactions', undefined, { kind: 'google-consumer' }),
    );
    if (
      tx.kind !== 'google-consumer' ||
      typeof tx.transactionId !== 'string' ||
      !/^pt_[A-Za-z0-9_-]{43}$/.test(tx.transactionId) ||
      typeof tx.nonce !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/.test(tx.nonce) ||
      typeof tx.clientId !== 'string' ||
      !/^[A-Za-z0-9._-]{1,240}\.apps\.googleusercontent\.com$/.test(tx.clientId) ||
      tx.issuer !== 'https://accounts.google.com' ||
      tx.authorizationEndpoint !== GOOGLE_AUTH ||
      tx.tokenEndpoint !== GOOGLE_TOKEN ||
      typeof tx.expiresInSeconds !== 'number' ||
      !Number.isInteger(tx.expiresInSeconds) ||
      tx.expiresInSeconds < 1 ||
      tx.expiresInSeconds > 600
    ) {
      throw new NuniError(502, 'INVALID_RESPONSE');
    }
    const state = randomBytes(32).toString('base64url');
    const verifier = randomBytes(32).toString('base64url');
    const expiresAt = Date.now() + tx.expiresInSeconds * 1000;
    const callback = `${publicOrigin()}/auth/platform/callback`;
    const url = new URL(GOOGLE_AUTH);
    url.search = new URLSearchParams({
      client_id: tx.clientId,
      redirect_uri: callback,
      response_type: 'code',
      scope: 'openid email profile',
      state,
      nonce: tx.nonce,
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      prompt: 'select_account',
    }).toString();
    const response = redirect('/classroom/login');
    response.headers.set('Location', url.href);
    setCookie(
      response,
      LOGIN_COOKIE,
      {
        transactionId: tx.transactionId,
        nonce: tx.nonce,
        clientId: tx.clientId,
        state,
        verifier,
        callback,
        returnUrl,
        consent,
        expiresAt,
      },
      expiresAt,
    );
    return response;
  } catch (error) {
    try {
      return retryLogin(returnUrl, loginRecoveryIssue(error));
    } catch (error) {
      return errorResponse(error);
    }
  }
}

export async function finishGoogle(request: NextRequest): Promise<NextResponse> {
  let returnUrl = '/classroom';
  let issued: PlatformSession | null = null;
  try {
    const tx = openCookie(LOGIN_COOKIE, request.cookies.get(LOGIN_COOKIE)?.value);
    if (tx && typeof tx.returnUrl === 'string') returnUrl = platformDestination(tx.returnUrl);
    enabled();
    const params = request.nextUrl.searchParams;
    if (
      !tx ||
      !validAccountConsentReceipt(tx.consent) ||
      typeof tx.expiresAt !== 'number' ||
      tx.expiresAt <= Date.now() ||
      tx.expiresAt > Date.now() + 600_000 ||
      typeof tx.state !== 'string' ||
      !equalSecret(params.get('state'), tx.state) ||
      params.getAll('state').length !== 1 ||
      typeof tx.verifier !== 'string' ||
      !/^[A-Za-z0-9_-]{43}$/.test(tx.verifier) ||
      typeof tx.clientId !== 'string' ||
      typeof tx.transactionId !== 'string' ||
      typeof tx.nonce !== 'string' ||
      tx.callback !== `${publicOrigin()}/auth/platform/callback`
    )
      throw new LoginRecoveryError('expired');
    // A provider cancellation is meaningful only for this verified, unexpired transaction.
    // Never reflect the provider's error text or allow a mixed/duplicate callback shape.
    if (params.has('error')) {
      if (params.getAll('error').length !== 1 || params.has('code'))
        throw new LoginRecoveryError('expired');
      if (params.get('error') === 'access_denied') throw new LoginRecoveryError('cancelled');
      throw new NuniError(503, 'SIGN_IN_UNAVAILABLE');
    }
    if (
      params.getAll('code').length !== 1 ||
      !params.get('code') ||
      params.get('code')!.length > 4000
    )
      throw new LoginRecoveryError('expired');
    // A login completed in another tab must not silently replace its active account.
    if (readSession(request)) throw new LoginRecoveryError('session_changed');
    const token = nuniRecord(
      await fetchJson(GOOGLE_TOKEN, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          grant_type: 'authorization_code',
          code: params.get('code')!,
          client_id: tx.clientId,
          redirect_uri: tx.callback,
          code_verifier: tx.verifier,
          client_secret: process.env.PLATFORM_GOOGLE_CLIENT_SECRET!.trim(),
        }).toString(),
      }),
    );
    if (typeof token.id_token !== 'string' || token.id_token.length > 16384)
      throw new NuniError(502, 'INVALID_RESPONSE');
    const result = nuniRecord(
      await platformRequest('sessions', undefined, {
        kind: 'google-consumer',
        transactionId: tx.transactionId,
        nonce: tx.nonce,
        idToken: token.id_token,
      }),
    );
    if (
      typeof result.sessionHandle !== 'string' ||
      !HANDLE.test(result.sessionHandle) ||
      typeof result.expiresInSeconds !== 'number' ||
      !Number.isInteger(result.expiresInSeconds) ||
      result.expiresInSeconds < 1 ||
      result.expiresInSeconds > 86400
    )
      throw new NuniError(502, 'INVALID_RESPONSE');
    issued = {
      sessionHandle: result.sessionHandle,
      expiresAt: Date.now() + result.expiresInSeconds * 1000,
      consent: tx.consent,
    };
    request.signal.throwIfAborted();
    const response = stageGoogleLogin(issued, tx, Date.now(),
      verifiedGoogleEmail(token.id_token, tx.clientId, tx.nonce));
    issued = null;
    return response;
  } catch (error) {
    if (issued) { try { await revokeSession(issued); } catch { /* bounded upstream expiry */ } }
    try {
      // Even an invalid or cancelled old callback can arrive with a newer login cookie.
      return retryLogin(returnUrl, loginRecoveryIssue(error));
    } catch (error) {
      return errorResponse(error);
    }
  }
}
