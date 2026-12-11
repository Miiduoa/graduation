import { createHash, randomBytes } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { NuniError, nuniRecord } from '@campus/shared/src/nuni';
import { platformDestination } from '../accountDestination';
import { readAccountConsent } from '../server/accountConsent';
import { validAccountConsentReceipt } from '../accountConsent';
import type { LoginIssue } from '../loginIssue';
import {
  HANDLE,
  LOGIN_COOKIE,
  SESSION_COOKIE,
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
  // A merchant who cancels consent should retry from the merchant sign-in screen.
  const path = new URL(returnUrl, publicOrigin()).pathname;
  const entry = path === '/merchant' || path.startsWith('/merchant/') ? '/login' : '/classroom/login';
  const query = new URLSearchParams({ issue });
  if (returnUrl !== '/classroom') query.set('returnUrl', returnUrl);
  return redirect(`${entry}?${query}`);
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
    // Account changes must finish revoking the previous handle before another login starts.
    const previous = readSession(request);
    if (previous) {
      try {
        await revokeSession(previous);
      } catch (error) {
        const response = errorResponse(error);
        setCookie(
          response,
          SESSION_COOKIE,
          { ...previous, pendingLogout: true },
          previous.expiresAt,
        );
        return response;
      }
    }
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
    setCookie(response, SESSION_COOKIE, null);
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
    const session = {
      sessionHandle: result.sessionHandle,
      expiresAt: Date.now() + result.expiresInSeconds * 1000,
      consent: tx.consent,
    };
    const response = redirect(
      platformDestination(typeof tx.returnUrl === 'string' ? tx.returnUrl : null),
    );
    setCookie(response, SESSION_COOKIE, session, session.expiresAt);
    // A newer start may already have replaced this cookie while the token exchange
    // was pending. Let its bounded TTL expire; callbacks must not erase another flow.
    return response;
  } catch (error) {
    try {
      // Classify the local recovery reason. Do not Set-Cookie LOGIN_COOKIE: an
      // invalid or cancelled old callback can arrive after a newer login started.
      return retryLogin(returnUrl, loginRecoveryIssue(error));
    } catch (error) {
      return errorResponse(error);
    }
  }
}
