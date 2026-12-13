import { NuniError, nuniId, nuniRecord, parseNuniPrincipal } from '@campus/shared/src/nuni';
import { retryAfterMsFromFailure, TronClassSchoolSessionError } from '@campus/shared/src/tronClassSchoolSession';
import { WAKE_REQUEST_TIMEOUT_MS, withWakeRetry } from '@campus/shared/src/wakeAwareRequest';
import { canWakeRetryNuniRequest } from '@campus/shared/src/nuniRetryPolicy';

import { PERSONAL_IMPORT_SYNC_BODY_LIMIT } from '@campus/shared/src/imports/sync';
import { NATIVE_CAMPUS_LOGIN_ENDPOINT, tronClassCredentialFetch } from './tronClassCredentialFetch';

const API = 'https://api.nuni.tw/v1/auth/platform/';
const PUBLIC_API = 'https://api.nuni.tw/v1/public/';
export const NUNI_HANDLE = /^ps_[A-Za-z0-9_-]{43}$/;
const PUBLIC_CAFETERIA_PATH =
  /^schools\/[a-z0-9][a-z0-9-]{0,78}[a-z0-9]\/cafeterias(?:\/[A-Za-z0-9_-]{1,100})?$/;
export type NuniTransport = (
  path: string,
  handle?: string,
  input?: Record<string, unknown>,
  signal?: AbortSignal,
  method?: 'PUT',
  query?: Record<string, string>,
) => Promise<unknown>;

/** Credentials are sent only to the platform API, never to a supplied URL. */
export const nuniPlatformRequest: NuniTransport = async (
  path,
  handle,
  input,
  signal,
  method,
  query,
) => {
  const validPath = /^[a-z0-9-]+(?:\/[A-Za-z0-9_-]+)*$/.test(path) ||
    /^merchant-workspaces\/[a-z0-9][a-z0-9-]*[a-z0-9]\/[A-Za-z0-9_-]+\/menu\/items\/[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/.test(path);
  if (!validPath || (handle && !NUNI_HANDLE.test(handle)))
    throw new NuniError(400, 'INVALID_REQUEST');
  if (
    query &&
    (input ||
      method ||
      Object.keys(query).length > 10 ||
      Object.entries(query).some(
        ([key, value]) =>
          !/^[A-Za-z][A-Za-z0-9]{0,31}$/.test(key) ||
          typeof value !== 'string' ||
          value.length > 500,
      ))
  )
    throw new NuniError(400, 'INVALID_REQUEST');
  if (signal?.aborted) throw new NuniError(0, 'REQUEST_CANCELLED');
  const search = new URLSearchParams(query).toString();
  return withWakeRetry(
    async (attemptSignal) => {
      try {
        const response = await fetch(`${API}${path}${search ? `?${search}` : ''}`, {
          method: method ?? (input ? 'POST' : 'GET'),
          redirect: 'error',
          cache: 'no-store',
          signal: attemptSignal,
          headers: {
            Accept: 'application/json',
            ...(handle ? { Authorization: `Platform ${handle}` } : {}),
            ...(input ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(input ? { body: JSON.stringify(input) } : {}),
        });
        const body = await response.text();
        const limit =
          path === 'personal-imports/read' || path === 'personal-imports/write'
            ? PERSONAL_IMPORT_SYNC_BODY_LIMIT
            : 2_000_000;
        if (body.length > limit) throw new NuniError(502, 'INVALID_RESPONSE');
        let value: unknown;
        try {
          value = JSON.parse(body);
        } catch {
          throw new NuniError(response.ok ? 502 : response.status, 'INVALID_RESPONSE');
        }
        if (!response.ok) {
          const record = nuniRecord(value);
          const failure = typeof record.error === 'object' && record.error ? record.error : record;
          const code = nuniRecord(failure).code;
          throw new NuniError(
            response.status,
            typeof code === 'string' && /^[A-Z0-9_]{1,100}$/.test(code) ? code : 'REQUEST_FAILED',
          );
        }
        return value;
      } catch (error) {
        if (error instanceof NuniError) throw error;
        throw new NuniError(0, signal?.aborted ? 'REQUEST_CANCELLED' : 'NETWORK_ERROR');
      }
    },
    {
      timeoutMs: Math.max(12000, WAKE_REQUEST_TIMEOUT_MS),
      externalSignal: signal,
      // A lost response does not prove that a mutation failed. Replay only known safe requests.
      retry: canWakeRetryNuniRequest(method ?? (input ? 'POST' : 'GET'), path),
    },
  );
};

export async function nuniPublicRequest(path: string, signal?: AbortSignal): Promise<unknown> {
  if (!PUBLIC_CAFETERIA_PATH.test(path)) throw new NuniError(400, 'INVALID_REQUEST');
  if (signal?.aborted) throw new NuniError(0, 'REQUEST_CANCELLED');
  return withWakeRetry(
    async (attemptSignal) => {
      try {
        const response = await fetch(`${PUBLIC_API}${path}`, {
          method: 'GET',
          redirect: 'error',
          cache: 'no-store',
          signal: attemptSignal,
          headers: { Accept: 'application/json' },
        });
        const body = await response.text();
        if (body.length > 2_000_000) throw new NuniError(502, 'INVALID_RESPONSE');
        let value: unknown;
        try {
          value = JSON.parse(body);
        } catch {
          throw new NuniError(response.ok ? 502 : response.status, 'INVALID_RESPONSE');
        }
        if (!response.ok) {
          const record = nuniRecord(value);
          const failure = typeof record.error === 'object' && record.error ? record.error : record;
          const code = nuniRecord(failure).code;
          throw new NuniError(
            response.status,
            typeof code === 'string' && /^[A-Z0-9_]{1,100}$/.test(code) ? code : 'REQUEST_FAILED',
          );
        }
        return value;
      } catch (error) {
        if (error instanceof NuniError) throw error;
        throw new NuniError(0, signal?.aborted ? 'REQUEST_CANCELLED' : 'NETWORK_ERROR');
      }
    },
    { timeoutMs: Math.max(12000, WAKE_REQUEST_TIMEOUT_MS), externalSignal: signal },
  );
}

function nuniBffFailure(
  value: unknown,
  status: number,
  schoolSession: boolean,
  retryAfterHeader?: string | null,
): never {
  const record = nuniRecord(value);
  const failure = typeof record.error === 'object' && record.error ? record.error : record;
  const code = typeof record.error === 'string' ? record.error : nuniRecord(failure).code;
  const safeCode = typeof code === 'string' && /^[A-Z0-9_]{1,100}$/.test(code) ? code : 'REQUEST_FAILED';
  const retryAfterMs = schoolSession ? retryAfterMsFromFailure(value, retryAfterHeader) : undefined;
  throw schoolSession
    ? new TronClassSchoolSessionError(status, safeCode, record.schoolVerified, retryAfterMs)
    : new NuniError(status, safeCode, retryAfterMs);
}

async function parseNuniBffJson(
  response: Pick<Response, 'ok' | 'status' | 'text'> & { headers?: { get(name: string): string | null } },
  schoolSession = false,
): Promise<unknown> {
  const text = await response.text();
  if (text.length > 2_000_000) throw new NuniError(502, 'INVALID_RESPONSE');
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    throw new NuniError(response.ok ? 502 : response.status, 'INVALID_RESPONSE');
  }
  if (!response.ok) nuniBffFailure(value, response.status, schoolSession, response.headers?.get('Retry-After'));
  return value;
}

export async function nuniBffRequest(
  path: string,
  handle: string,
  input?: Record<string, unknown>,
  signal?: AbortSignal,
  query?: Record<string, string>,
): Promise<unknown> {
  if (!/^[a-z0-9-]+(?:\/[A-Za-z0-9_-]+)*$/.test(path) || !NUNI_HANDLE.test(handle))
    throw new NuniError(400, 'INVALID_REQUEST');
  if (query && (path !== 'agent-awareness' || input !== undefined || Object.keys(query).length !== 1 ||
      !/^[a-z0-9][a-z0-9-]{0,79}$/.test(query.schoolId ?? '') || query.schoolId === 'personal'))
    throw new NuniError(400, 'INVALID_REQUEST');
  const tronClass = path === 'tronclass';
  const nativeAssistantAction = /^assistant-native\/(capability|ask|plan|assignment-targets|assignment-preview|confirm|cancel|reconcile)$/.exec(path)?.[1];
  if (path.startsWith('assistant-native/') && (!nativeAssistantAction || query ||
      (nativeAssistantAction === 'capability' ? input !== undefined : !input)))
    throw new NuniError(400, 'INVALID_REQUEST');
  const schoolSession = path === 'tronclass/school-session';
  if (schoolSession && (!input || Object.keys(input).length !== 1 ||
    typeof input.expectedRevision !== 'string' || !/^[a-f0-9]{32}$/.test(input.expectedRevision)))
    throw new NuniError(400, 'INVALID_REQUEST');
  if (
    tronClass &&
    (!input || typeof input.action !== 'string' || !['status', 'connect', 'disconnect', 'courses', 'sync', 'course-grades',
      'prepare', 'recover-operation', 'submit', 'reconcile', 'cancel-preparation', 'exams', 'attendance', 'attendance-check-in'].includes(input.action))
  )
    throw new NuniError(400, 'INVALID_REQUEST');
  if (signal?.aborted) throw new NuniError(0, 'REQUEST_CANCELLED');
  return withWakeRetry(
    async (attemptSignal) => {
      try {
        const endpoint = schoolSession ? 'https://nuni.tw/api/tronclass/school-session'
          : tronClass ? 'https://nuni.tw/api/tronclass'
          : `https://nuni.tw/api/nuni/${path}${query ? '?' + new URLSearchParams(query).toString() : ''}`;
        if (tronClass && input?.action === 'connect') {
          // The school password leaves the device only through the redirect-safe native transport.
          const response = await tronClassCredentialFetch(endpoint, {
            signal: attemptSignal,
            headers: {
              Accept: 'application/json',
              Authorization: `Platform ${handle}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify(input),
          });
          return await parseNuniBffJson(response as unknown as Response);
        }
        const response = await fetch(endpoint, {
          method: input ? 'POST' : 'GET',
          ...(nativeAssistantAction ? { credentials: 'omit' as const } : {}),
          redirect: 'error',
          cache: 'no-store',
          signal: attemptSignal,
          headers: {
            Accept: 'application/json',
            Authorization: `Platform ${handle}`,
            ...(tronClass && input?.action === 'prepare' ? { 'X-TronClass-Group-History': '1' } : {}),
            ...(input ? { 'Content-Type': 'application/json' } : {}),
          },
          ...(input ? { body: JSON.stringify(input) } : {}),
        });
        return await parseNuniBffJson(response, schoolSession);
      } catch (error) {
        if (error instanceof NuniError) throw error;
        throw new NuniError(0, signal?.aborted ? 'REQUEST_CANCELLED' : 'NETWORK_ERROR');
      }
    },
    {
      timeoutMs: nativeAssistantAction ? (nativeAssistantAction === 'ask' ? 65_000 : 25_000) : schoolSession ? 30_000 : tronClass
        ? (['connect', 'disconnect'].includes(String(input?.action)) ? 90000 : 60000)
        : Math.max(12000, WAKE_REQUEST_TIMEOUT_MS),
      externalSignal: signal,
      // A mutation may have committed before a timeout; only reads can wake-retry.
      retry: nativeAssistantAction ? nativeAssistantAction === 'capability' : schoolSession ? false : tronClass
        ? ['status', 'courses', 'sync', 'course-grades', 'prepare', 'recover-operation', 'reconcile', 'exams', 'attendance'].includes(String(input?.action))
        : canWakeRetryNuniRequest(input ? 'POST' : 'GET', path),
    },
  );
}

export async function nuniBffFilePut(
  path: string,
  handle: string,
  body: Uint8Array,
  contentType: string,
  signal?: AbortSignal,
  query?: Record<string, string>,
): Promise<unknown> {
  if (!/^[a-z0-9-]+(?:\/[A-Za-z0-9_-]+)*$/.test(path) || !NUNI_HANDLE.test(handle))
    throw new NuniError(400, 'INVALID_REQUEST');
  if (signal?.aborted) throw new NuniError(0, 'REQUEST_CANCELLED');
  const tronClass = path === 'tronclass';
  if (tronClass ? !validTronClassUploadQuery(query) : query !== undefined)
    throw new NuniError(400, 'INVALID_REQUEST');
  return withWakeRetry(
    async (attemptSignal) => {
      try {
        const endpoint = tronClass
          ? `https://nuni.tw/api/tronclass?${new URLSearchParams(query).toString()}`
          : `https://nuni.tw/api/nuni/${path}`;
        const response = await fetch(endpoint, {
          method: 'PUT',
          redirect: 'error',
          cache: 'no-store',
          signal: attemptSignal,
          headers: {
            Accept: 'application/json',
            Authorization: `Platform ${handle}`,
            'Content-Type': contentType,
          },
          body: body as unknown as BodyInit,
        });
        return await parseNuniBffJson(response);
      } catch (error) {
        if (error instanceof NuniError) throw error;
        throw new NuniError(0, signal?.aborted ? 'REQUEST_CANCELLED' : 'NETWORK_ERROR');
      }
    },
    { timeoutMs: 60000, externalSignal: signal, retry: false },
  );
}

/** The upload scope is data, never a caller-selected host or path. */
export function validTronClassUploadQuery(query: Record<string, string> | undefined): boolean {
  if (!query || Object.keys(query).sort().join(',') !== 'courseId,fileId,homeworkId,name,operationId,revision') return false;
  return ['courseId', 'homeworkId'].every(key => /^[1-9]\d{0,15}$/.test(query[key]) && Number.isSafeInteger(Number(query[key]))) &&
    /^[a-f0-9]{32}$/.test(query.revision) &&
    ['operationId', 'fileId'].every(key => /^[A-Za-z0-9_-]{16,80}$/.test(query[key])) &&
    typeof query.name === 'string' && query.name.length > 0 && query.name.length <= 200 && !/[\\/]/.test(query.name) &&
    !Array.from(query.name).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127);
}

export type NativeCampusCredentials = { account: string; password: string; consent: true };

export async function startNativeCampusLogin(credentials: NativeCampusCredentials, signal: AbortSignal) {
  const response = await tronClassCredentialFetch(NATIVE_CAMPUS_LOGIN_ENDPOINT, {
    signal,
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Nuni-Native': '1' },
    body: JSON.stringify({ schoolId: 'pu', account: credentials.account.trim(),
      password: credentials.password, consent: credentials.consent }),
  });
  const row = nuniRecord(await parseNuniBffJson(response));
  const receipt = parseNuniSessionReceipt(row);
  if (receipt.expiresInSeconds > 180) throw new NuniError(502, 'INVALID_RESPONSE');
  if (!(row.courseworkRevision === undefined || row.courseworkRevision === null
    || (typeof row.courseworkRevision === 'string' && /^[a-f0-9]{32}$/.test(row.courseworkRevision))))
    throw new NuniError(502, 'INVALID_RESPONSE');
  return {
    ...receipt,
    platformAccountId: nuniId(row.platformAccountId, 'pa'),
    campusLogin: true as const,
    courseworkRevision: typeof row.courseworkRevision === 'string' ? row.courseworkRevision : null,
  };
}

export function parseNuniLoginTransaction(value: unknown, purpose: 'login' | 'link' = 'login') {
  const row = nuniRecord(value);
  if (
    (purpose === 'login' && row.kind !== 'google-consumer') ||
    typeof row.transactionId !== 'string' ||
    !(purpose === 'login' ? /^pt_[A-Za-z0-9_-]{43}$/ : /^gl_[A-Za-z0-9_-]{43}$/).test(row.transactionId) ||
    typeof row.nonce !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(row.nonce) ||
    typeof row.clientId !== 'string' ||
    !/^[A-Za-z0-9._-]{1,240}\.apps\.googleusercontent\.com$/.test(row.clientId) ||
    row.issuer !== 'https://accounts.google.com' ||
    row.authorizationEndpoint !== 'https://accounts.google.com/o/oauth2/v2/auth' ||
    row.tokenEndpoint !== 'https://oauth2.googleapis.com/token' ||
    typeof row.expiresInSeconds !== 'number' ||
    !Number.isInteger(row.expiresInSeconds) ||
    row.expiresInSeconds < 1 ||
    row.expiresInSeconds > 600
  )
    throw new NuniError(502, 'INVALID_RESPONSE');
  return {
    transactionId: row.transactionId,
    nonce: row.nonce,
    clientId: row.clientId,
    expiresInSeconds: row.expiresInSeconds,
  };
}

export function parseNuniSessionReceipt(value: unknown) {
  const row = nuniRecord(value);
  if (
    typeof row.sessionHandle !== 'string' ||
    !NUNI_HANDLE.test(row.sessionHandle) ||
    typeof row.expiresInSeconds !== 'number' ||
    !Number.isInteger(row.expiresInSeconds) ||
    row.expiresInSeconds < 1 ||
    row.expiresInSeconds > 86400
  )
    throw new NuniError(502, 'INVALID_RESPONSE');
  return {
    sessionHandle: row.sessionHandle,
    expiresInSeconds: row.expiresInSeconds,
  };
}

export function parseNuniLoginSession(value: unknown) {
  const row = nuniRecord(value);
  return { ...parseNuniSessionReceipt(row), ...parseNuniPrincipal({ ...row, authenticated: true }) };
}
