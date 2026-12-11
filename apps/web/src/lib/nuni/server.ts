import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { NuniError, nuniRecord } from '@campus/shared/src/nuni';
import { WAKE_REQUEST_TIMEOUT_MS, withWakeRetry } from '@campus/shared/src/wakeAwareRequest';
import { canWakeRetryNuniRequest } from '@campus/shared/src/nuniRetryPolicy';

import { boundedBytes as readBoundedBytes } from '../server/boundedBytes';
import { validAccountConsentReceipt, type AccountConsentReceipt } from '../accountConsent';

export const boundedBytes = readBoundedBytes as (
  source: Request | Response, limit: number,
) => ReturnType<typeof readBoundedBytes>;

export const SESSION_COOKIE =
  process.env.NODE_ENV === 'production'
    ? '__Host-campus-platform-session'
    : 'campus-platform-session';
export const COURSEWORK_SESSION_COOKIE = process.env.NODE_ENV === 'production'
  ? '__Host-campus-platform-coursework' : 'campus-platform-coursework';
export const LOGIN_COOKIE =
  process.env.NODE_ENV === 'production' ? '__Host-campus-one-login' : 'campus-one-login';
export const HANDLE = /^ps_[A-Za-z0-9_-]{43}$/;
export type PlatformServiceAccess = { social: boolean; cloudAi: boolean };
export type PlatformSession = {
  sessionHandle: string;
  expiresAt: number;
  pendingLogout?: true;
  courseworkRevision?: string;
  /** Evidence of this browser's explicit entry confirmation, not a durable audit or guardian verification. */
  consent?: AccountConsentReceipt;
  /** Legacy cookie field; ignored on read and removed on update. */
  restrictedServices?: { social?: true; cloudAi?: true };
};

// Existing platform services are always enabled. Legacy preferences are ignored.
export function platformServiceAccess(_session: PlatformSession): PlatformServiceAccess {
  return { social: true, cloudAi: true };
}

export function requirePlatformService(_session: PlatformSession, _service: keyof PlatformServiceAccess): void {
  // Compatibility helper: service preferences cannot revoke existing capabilities.
}

export function withPlatformServiceAccess(
  session: PlatformSession,
  _requested: PlatformServiceAccess,
): PlatformSession {
  const enabled = { ...session };
  delete enabled.restrictedServices;
  return enabled;
}

export function nuniEnabled() {
  // The legacy flag remains an API compatibility gate; it never selects the application shell.
  return process.env.NUNI_CLASSROOM_ENABLED === 'true' || process.env.CAMPUS_BACKEND === 'nuni';
}

export function publicOrigin(): string {
  const value = process.env.WEB_PUBLIC_ORIGIN?.trim();
  if (!value) throw new NuniError(503, 'CONFIGURATION_REQUIRED');
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new NuniError(503, 'CONFIGURATION_REQUIRED');
  }
  const local =
    process.env.NODE_ENV !== 'production' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  ) {
    throw new NuniError(503, 'CONFIGURATION_REQUIRED');
  }
  return url.origin;
}

export function requireSameOrigin(request: NextRequest): void {
  if (
    request.headers.get('origin') !== publicOrigin() ||
    request.headers.get('sec-fetch-site') === 'cross-site'
  ) {
    throw new NuniError(403, 'ORIGIN_REJECTED');
  }
}

function key(): Buffer {
  const secret = process.env.BFF_SESSION_SECRET?.trim();
  if (!secret || secret.length < 32) throw new NuniError(503, 'CONFIGURATION_REQUIRED');
  return createHash('sha256').update(secret).digest();
}

export function sealCookie(name: string, value: object): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(name));
  const encrypted = Buffer.concat([
    cipher.update(JSON.stringify({ v: 1, ...value }), 'utf8'),
    cipher.final(),
  ]);
  const result = `${iv.toString('base64url')}.${encrypted.toString('base64url')}.${cipher.getAuthTag().toString('base64url')}`;
  if (result.length > 3800) throw new NuniError(503, 'COOKIE_TOO_LARGE');
  return result;
}

export function openCookie(name: string, value?: string): Record<string, unknown> | null {
  if (!value || value.length > 3800) return null;
  const parts = value.split('.');
  if (parts.length !== 3) return null;
  try {
    const bytes = parts.map((part) => Buffer.from(part, 'base64url'));
    if (
      bytes[0].length !== 12 ||
      bytes[2].length !== 16 ||
      bytes.some((part, index) => part.toString('base64url') !== parts[index])
    )
      return null;
    const decipher = createDecipheriv('aes-256-gcm', key(), bytes[0]);
    decipher.setAAD(Buffer.from(name));
    decipher.setAuthTag(bytes[2]);
    const result = nuniRecord(
      JSON.parse(Buffer.concat([decipher.update(bytes[1]), decipher.final()]).toString('utf8')),
    );
    return result.v === 1 ? result : null;
  } catch (error) {
    if (error instanceof NuniError && error.code === 'CONFIGURATION_REQUIRED') throw error;
    return null;
  }
}

export function setCookie(
  response: NextResponse,
  name: string,
  value: object | null,
  expiresAt = 0,
): void {
  response.cookies.set(name, value ? sealCookie(name, value) : '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    path: '/',
    maxAge: value ? Math.max(1, Math.floor((expiresAt - Date.now()) / 1000)) : 0,
  });
}

export function readSession(request: NextRequest): PlatformSession | null {
  const value = openCookie(SESSION_COOKIE, request.cookies.get(SESSION_COOKIE)?.value);
  if (
    !value ||
    typeof value.sessionHandle !== 'string' ||
    !HANDLE.test(value.sessionHandle) ||
    typeof value.expiresAt !== 'number' ||
    !Number.isSafeInteger(value.expiresAt) ||
    value.expiresAt <= Date.now() ||
    value.expiresAt > Date.now() + 31 * 86400_000 ||
    (value.pendingLogout !== undefined && value.pendingLogout !== true)
  )
    return null;
  // Obsolete service restrictions must never invalidate a session or disable a service.
  const session: PlatformSession = {
    sessionHandle: value.sessionHandle,
    expiresAt: value.expiresAt,
    ...(typeof value.courseworkRevision === 'string' && /^[a-f0-9]{32}$/.test(value.courseworkRevision)
      ? { courseworkRevision: value.courseworkRevision } : {}),
    ...(value.pendingLogout === true ? { pendingLogout: true } : {}),
    ...(validAccountConsentReceipt(value.consent, Date.now(), 31 * 86400_000)
      ? { consent: value.consent } : {}),
  };
  // Linking can finish after another tab changes accounts. Update only scoped
  // coursework metadata, never reinstall the login cookie from that old request.
  const coursework = openCookie(COURSEWORK_SESSION_COOKIE, request.cookies.get(COURSEWORK_SESSION_COOKIE)?.value);
  if (!session.pendingLogout && coursework?.schoolId === 'pu' &&
      coursework.expiresAt === session.expiresAt &&
      typeof coursework.revision === 'string' && /^[a-f0-9]{32}$/.test(coursework.revision) &&
      equalSecret(coursework.context, sessionContext(session))) {
    session.courseworkRevision = coursework.revision;
  }
  return session;
}

export function sessionContext(session: PlatformSession): string {
  return createHmac('sha256', key())
    .update(`campus-one-view:${session.sessionHandle}`)
    .digest('base64url');
}

export function equalSecret(left: unknown, right: string): boolean {
  if (typeof left !== 'string' || left.length !== right.length) return false;
  const bytes = Buffer.from(left);
  const expected = Buffer.from(right);
  return bytes.length === expected.length && timingSafeEqual(bytes, expected);
}

export function requireSession(request: NextRequest): PlatformSession {
  const session = readSession(request);
  if (!session || session.pendingLogout) throw new NuniError(401, 'SIGN_IN_REQUIRED');
  if (!equalSecret(request.headers.get('x-campus-session'), sessionContext(session)))
    throw new NuniError(409, 'SESSION_CHANGED');
  return session;
}

export function binaryResponse(
  bytes: Uint8Array,
  contentType: string,
  fileName: string,
  download = false,
): NextResponse {
  const safeName = fileName.replace(/[^\x20-\x7e]|["\\]/g, '_') || 'download';
  const encodedName = encodeURIComponent(fileName).replace(/[!'()*]/g, (character) =>
    `%${character.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return new NextResponse(Buffer.from(bytes), {
    status: 200,
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(bytes.byteLength),
      'Content-Disposition': `${download ? 'attachment' : 'inline'}; filename="${safeName}"; filename*=UTF-8''${encodedName}`,
      'Cache-Control': 'no-store, private',
      'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

export function readPlatformAuthorization(request: NextRequest): PlatformSession | null {
  const header = request.headers.get('authorization') ?? '';
  const match = /^Platform (ps_[A-Za-z0-9_-]{43})$/.exec(header);
  if (!match) return null;
  return { sessionHandle: match[1], expiresAt: Date.now() + 3600_000 };
}

export async function boundedJson(
  source: Request | Response,
  limit = 1024 * 1024,
  retryableReadSignal?: AbortSignal,
): Promise<unknown> {
  if (!source.headers.get('content-type')?.toLowerCase().startsWith('application/json'))
    throw new NuniError(502, 'INVALID_RESPONSE');
  const declared = source.headers.get('content-length');
  if (declared && Number(declared) > limit) throw new NuniError(413, 'BODY_TOO_LARGE');
  if (!source.body) throw new NuniError(502, 'INVALID_RESPONSE');
  const reader = source.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new NuniError(503, 'READ_TIMEOUT')), WAKE_REQUEST_TIMEOUT_MS);
  });
  try {
    while (true) {
      const result = await Promise.race([reader.read(), deadline]);
      if (result.done) break;
      size += result.value.byteLength;
      if (size > limit) throw new NuniError(413, 'BODY_TOO_LARGE');
      chunks.push(result.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
  } catch (error) {
    void reader.cancel().catch(() => {});
    if (error instanceof NuniError) throw error;
    // A timed-out GET body is a transport failure; malformed JSON remains non-retryable.
    if (
      retryableReadSignal?.aborted &&
      error instanceof Error &&
      (error.name === 'AbortError' || error.name === 'TimeoutError')
    )
      throw new NuniError(503, 'READ_TIMEOUT');
    throw new NuniError(502, 'INVALID_RESPONSE');
  } finally {
    clearTimeout(timer);
    reader.releaseLock();
  }
}

export function apiOrigin(): string {
  const url = new URL(process.env.NUNI_API_BASE_URL || 'https://api.nuni.tw');
  const local =
    process.env.NODE_ENV !== 'production' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (
    (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== '/'
  ) {
    throw new NuniError(503, 'CONFIGURATION_REQUIRED');
  }
  return url.origin;
}

export async function fetchJson(
  url: string,
  init: RequestInit,
  responseLimit = 1024 * 1024,
  options: { retry?: boolean } = {},
): Promise<unknown> {
  return withWakeRetry(
    async (signal) => {
      try {
        const response = await fetch(url, {
          ...init,
          cache: 'no-store',
          redirect: 'error',
          signal,
        });
        if (!response.ok) {
          let code = 'REQUEST_FAILED';
          try {
            const body = nuniRecord(await boundedJson(response, 8192));
            const failure =
              typeof body.error === 'object' && body.error ? nuniRecord(body.error) : body;
            if (typeof failure.code === 'string' && /^[A-Z0-9_]{1,100}$/.test(failure.code))
              code = failure.code;
          } catch {
            void response.body?.cancel().catch(() => {});
          }
          throw new NuniError(response.status >= 500 ? 503 : response.status, code);
        }
        return await boundedJson(
          response,
          responseLimit,
          (init.method ?? 'GET').toUpperCase() === 'GET' ? signal : undefined,
        );
      } catch (error) {
        if (error instanceof NuniError) throw error;
        throw new NuniError(503, 'SERVICE_UNAVAILABLE');
      }
    },
    {
      timeoutMs: WAKE_REQUEST_TIMEOUT_MS,
      externalSignal: init.signal ?? undefined,
      retry: options.retry ?? canWakeRetryNuniRequest(init.method ?? 'GET'),
    },
  );
}

export function platformRequest(
  path: string,
  session?: PlatformSession,
  input?: Record<string, unknown>,
  query?: Record<string, string>,
  method?: 'GET' | 'POST' | 'PUT',
): Promise<unknown> {
  if (!/^[a-zA-Z0-9/_-]+$/.test(path)) throw new NuniError(400, 'INVALID_PATH');
  const search = new URLSearchParams(query);
  const verb = method ?? (input !== undefined ? 'POST' : 'GET');
  const sendJson = verb !== 'GET';
  return fetchJson(`${apiOrigin()}/v1/auth/platform/${path}${search.size ? `?${search}` : ''}`, {
    method: verb,
    headers: {
      Accept: 'application/json',
      ...(session ? { Authorization: `Platform ${session.sessionHandle}` } : {}),
      ...(sendJson ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(sendJson ? { body: JSON.stringify(input ?? {}) } : {}),
  }, undefined, { retry: canWakeRetryNuniRequest(verb, path) });
}

export async function revokeSession(session: PlatformSession): Promise<void> {
  try {
    const result = nuniRecord(await platformRequest('logout', session, {}));
    if (result.signedOut !== true) throw new NuniError(502, 'INVALID_RESPONSE');
  } catch (error) {
    if (!(error instanceof NuniError && error.status === 401)) throw error;
  }
}

export function jsonResponse(
  value: unknown,
  status = 200,
  cache: 'private' | 'public' = 'private',
): NextResponse {
  return NextResponse.json(value, {
    status,
    headers: {
      'Cache-Control': cache === 'public' ? 'public, max-age=60' : 'no-store, private',
      Vary: 'Cookie, X-Campus-Session',
      'Referrer-Policy': 'no-referrer',
    },
  });
}

export function publicRequest(path: string): Promise<unknown> {
  if (
    !/^schools\/[a-z0-9][a-z0-9-]{0,78}[a-z0-9]\/cafeterias(?:\/[A-Za-z0-9_-]{1,100})?$/.test(path)
  ) {
    throw new NuniError(400, 'INVALID_PATH');
  }
  return fetchJson(`${apiOrigin()}/v1/public/${path}`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
}

export function errorResponse(error: unknown): NextResponse {
  return jsonResponse(
    { error: error instanceof NuniError ? error.code : 'SERVICE_UNAVAILABLE' },
    error instanceof NuniError ? error.status : 503,
  );
}
