import 'server-only';
import https from 'node:https';
import type { ClientRequest } from 'node:http';
import { NuniError } from '@campus/shared/src/nuni';
import {
  getTronClassLoginSchool, listTronClassLoginSchools, normalizeTronClassLoginAccount, type TronClassLoginSchool,
} from '@campus/shared/src/tronClassLoginSchools';
import type { TronClassSchoolBoundSession } from './tronClassBinding';
import { canonicalizePuCampusAccount, canonicalizePuStudentId } from './puIdentity';
import {
  createPuRelayFetch, readPuEdgeRelayAltConfig, readPuEdgeRelayConfig, selectPuEdgeRelayRoute,
  type FetchLike,
} from './puEdgeRelay';
import { parseTronClassProfileIdentity } from './tronClassIdentityEvidence';

export const TRONCLASS_SCHOOL_IDENTITY_TIMEOUT_MS = 10_000;
export const TRONCLASS_SCHOOL_IDENTITY_MAX_BYTES = 64 * 1024;
/** 別校學生的學號：每間學校格式不同，只接受 TronClass 回傳的英數字。 */
const OTHER_SCHOOL_STUDENT_NUMBER = /^[a-z0-9]{4,20}$/;
const COOKIE_NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,200}$/;
const COOKIE_VALUE = /^[\x21-\x3a\x3c-\x7e]+$/u;
const TEACHER_ROLES = new Set(['teacher', 'instructor', 'faculty', 'professor']);
const ROLE_FIELDS = ['role', 'user_type', 'userType'] as const;

export type TronClassSchoolIdentity = Readonly<{
  /** 學校清單上的代號。 */
  schoolId: string;
  /** 該校 TronClass 網址，也就是發出這個身分的來源。 */
  issuer: string;
  subject: string;
  account: string;
  role: 'student' | 'teacher' | 'unknown';
  /** 學生的學號，只取 TronClass 個人資料的 `user_no`；不是學生或學校沒給時為 null。不解析輸入的帳號。 */
  studentId: string | null;
  /** TronClass 個人資料的 `user_no`，用來找回 TronClass 前就登入過的舊帳號；不參與身分判斷。 */
  schoolNumber?: string | null;
  /** TronClass 個人資料的信箱；只用來顯示與聯絡。 */
  email?: string | null;
  displayName: string | null;
  /**
   * 系所、年級、班級、學程，取自同一份 `/api/profile`（`department`、`grade`、`klass`、`program` 的 name）。
   * 學校沒給任何一項時省略。只用來顯示與預填，不參與身分判斷。
   */
  affiliation?: TronClassSchoolAffiliation;
  /** Server-only rotation; persist against the exact source jar before granting a session. */
  updatedCookies?: Readonly<Record<string, string>>;
}>;

export type TronClassSchoolAffiliation = Readonly<{
  department: string | null;
  grade: string | null;
  className: string | null;
  program: string | null;
}>;

export type TronClassSchoolIdentityOptions = {
  signal?: AbortSignal;
  /** Server transport only; the function supplies the sole permitted target. */
  fetch?: FetchLike;
  now?: () => number;
};

function unverified(): never { throw new NuniError(502, 'CAMPUS_IDENTITY_UNVERIFIED'); }
function cancelled(): NuniError { return new NuniError(499, 'CAMPUS_LOGIN_CANCELLED'); }
function timeout(): NuniError { return new NuniError(504, 'TRONCLASS_READ_TIMEOUT'); }
function unavailable(): NuniError { return new NuniError(503, 'TRONCLASS_SOURCE_UNAVAILABLE'); }
function record(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null ? value as Record<string, unknown> : null;
}

/** 連線所屬學校；不在學校清單上的連線一律要求重新連線。 */
function boundSchool(bound: TronClassSchoolBoundSession): TronClassLoginSchool {
  const school = getTronClassLoginSchool(bound?.schoolId);
  if (!school || school.schoolId !== bound.schoolId) throw new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED');
  return school;
}

function profileUrlOf(school: TronClassLoginSchool): string { return `${school.lmsOrigin}/api/profile`; }

function checkedCookies(bound: TronClassSchoolBoundSession, now: number): string {
  const jar = record(bound?.cookies);
  boundSchool(bound);
  if (!/^[a-f0-9]{32}$/.test(bound.revision) ||
      !Number.isSafeInteger(bound.userId) || bound.userId <= 0 ||
      typeof bound.account !== 'string' || !normalizeTronClassLoginAccount(bound.account) || !Number.isFinite(now) ||
      !Number.isFinite(Date.parse(bound.expiresAt)) || Date.parse(bound.expiresAt) <= now) {
    throw new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED');
  }
  if (!jar || Object.keys(jar).length > 100 ||
      Object.keys(jar).filter(key => key.toLowerCase() === 'session').length !== 1 ||
      typeof jar.session !== 'string' || !COOKIE_VALUE.test(jar.session)) return unverified();
  const entries = Object.entries(jar);
  if (entries.some(([key, value]) => !COOKIE_NAME.test(key) || typeof value !== 'string' ||
      !COOKIE_VALUE.test(value))) return unverified();
  const header = entries.map(([key, value]) => `${key}=${value}`).join('; ');
  if (Buffer.byteLength(header, 'utf8') > 32 * 1024) return unverified();
  return header;
}

function checkLength(headers: Headers): void {
  const raw = headers.get('content-length');
  if (raw !== null && (!/^\d+$/.test(raw) || !Number.isSafeInteger(Number(raw)) ||
      Number(raw) > TRONCLASS_SCHOOL_IDENTITY_MAX_BYTES)) unverified();
}

/**
 * Bindings store a flat jar, so accept root-scoped updates only. A different
 * session Path could create two live cookies with the same name; its scope
 * cannot safely be reconstructed from the encrypted legacy jar.
 */
function rotatedCookies(
  headers: Headers, bound: TronClassSchoolBoundSession, now: number,
): Readonly<Record<string, string>> | undefined {
  const host = new URL(boundSchool(bound).lmsOrigin).hostname;
  const listed = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  const fallback = headers.get('set-cookie');
  const lines = listed.length ? listed : fallback ? [fallback] : [];
  if (!lines.length) return undefined;
  if (lines.length > 100 || Buffer.byteLength(lines.join('\n'), 'utf8') > 32 * 1024) unverified();
  const jar = new Map(Object.entries(bound.cookies));
  const updated = new Set<string>();
  for (const line of lines) {
    // Expires dates contain commas, but a folded second cookie is ambiguous.
    if (/,\s*[^;,=\s]+=/.test(line)) unverified();
    const [pair, ...attributes] = line.split(';').map(part => part.trim());
    const separator = pair.indexOf('=');
    const name = pair.slice(0, separator);
    const value = pair.slice(separator + 1);
    const session = name.toLowerCase() === 'session';
    if (session && name !== 'session') unverified();
    const invalid = () => { if (session) unverified(); };
    if (separator <= 0 || !COOKIE_NAME.test(name) || (value !== '' && !COOKIE_VALUE.test(value))) {
      invalid(); continue;
    }
    const scoped = new Map<string, string>();
    let malformed = false;
    for (const attribute of attributes) {
      const index = attribute.indexOf('=');
      const key = (index < 0 ? attribute : attribute.slice(0, index)).trim().toLowerCase();
      if (!['domain', 'path', 'expires', 'max-age'].includes(key)) continue;
      if (index < 0 || scoped.has(key)) malformed = true;
      scoped.set(key, index < 0 ? '' : attribute.slice(index + 1).trim());
    }
    const domain = scoped.get('domain')?.replace(/^\./, '').toLowerCase();
    // The default path for /api/profile is /api, which cannot replace a root cookie.
    const path = scoped.get('path') ?? '/api';
    if (malformed || (domain !== undefined && domain !== host) || path !== '/') {
      invalid(); continue;
    }
    if (updated.has(name)) unverified();
    updated.add(name);
    let expiresAt: number | null = null;
    const maxAge = scoped.get('max-age');
    if (maxAge !== undefined) {
      const seconds = Number(maxAge);
      if (!/^-?\d+$/.test(maxAge) || !Number.isSafeInteger(seconds) ||
          !Number.isSafeInteger(now + seconds * 1000)) { invalid(); continue; }
      expiresAt = seconds <= 0 ? 0 : now + seconds * 1000;
    } else if (scoped.has('expires')) {
      expiresAt = Date.parse(scoped.get('expires')!);
      if (!Number.isFinite(expiresAt)) { invalid(); continue; }
    }
    if (!value || (expiresAt !== null && expiresAt <= now)) jar.delete(name);
    else jar.set(name, value);
  }
  if (!jar.has('session')) throw new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED');
  const next = Object.fromEntries(jar);
  checkedCookies({ ...bound, cookies: next }, now);
  if (jar.size === Object.keys(bound.cookies).length &&
      [...jar].every(([name, value]) => bound.cookies[name] === value)) return undefined;
  return Object.freeze(next);
}

/** IPv4 remains usable on PU; stop buffering at the profile limit, before constructing Response. */
const boundedDirectFetch = (profileUrl: string): FetchLike => (url, init = {}) => new Promise((resolve, reject) => {
  if (url !== profileUrl || init.method !== 'GET' || init.body) { reject(unavailable()); return; }
  if (init.signal?.aborted) { reject(cancelled()); return; }
  let request: ClientRequest | undefined;
  let settled = false;
  const finish = (error?: unknown, response?: Response) => {
    if (settled) return;
    settled = true;
    init.signal?.removeEventListener('abort', abort);
    if (error) { reject(error); request?.destroy(); }
    else resolve(response!);
  };
  const abort = () => finish(cancelled());
  const headers: Record<string, string> = {};
  new Headers(init.headers).forEach((value, key) => { headers[key] = value; });
  try {
    request = https.request(profileUrl, {
      servername: new URL(profileUrl).hostname, method: 'GET', family: 4, headers,
    }, response => {
      response.on('error', error => finish(error));
      response.on('aborted', () => finish(unavailable()));
      const out = new Headers();
      for (const name of ['content-type', 'content-length', 'content-encoding', 'location']) {
        const value = response.headers[name];
        if (value !== undefined) out.set(name, Array.isArray(value) ? value.join(', ') : value);
      }
      for (const cookie of response.headers['set-cookie'] ?? []) out.append('set-cookie', cookie);
      try { checkLength(out); } catch (error) { finish(error); return; }
      const chunks: Buffer[] = [];
      let size = 0;
      response.on('data', (chunk: Buffer) => {
        if (settled) return;
        size += chunk.length;
        if (size > TRONCLASS_SCHOOL_IDENTITY_MAX_BYTES) { finish(new NuniError(502, 'CAMPUS_IDENTITY_UNVERIFIED')); return; }
        chunks.push(chunk);
      });
      response.on('end', () => {
        if (settled) return;
        try {
          const status = response.statusCode ?? 502;
          finish(undefined, new Response([204, 205, 304].includes(status) ? null : Buffer.concat(chunks), { status, headers: out }));
        } catch (error) { finish(error); }
      });
    });
    request.on('error', error => finish(error));
    init.signal?.addEventListener('abort', abort, { once: true });
    if (init.signal?.aborted) { abort(); return; }
    request.end();
  } catch (error) { finish(error); }
});

async function defaultFetch(url: string, init?: RequestInit): Promise<Response> {
  // 只連學校清單上某間學校的 TronClass 個人資料網址。
  const profileUrl = listTronClassLoginSchools().map(profileUrlOf).find(candidate => candidate === url);
  if (!profileUrl) return unverified();
  // 只有靜宜（*.pu.edu.tw）走轉送；別校直接連該校 TronClass。
  const relayed = new URL(profileUrl).hostname.endsWith('.pu.edu.tw');
  const config = relayed ? readPuEdgeRelayConfig() : null;
  // Fetch normalizes its response URL (root slash, hostname case, default port).
  // Compare with the same serialization of the pinned endpoint; its full path
  // and query still have to match, and followed redirects are still rejected.
  const relayUrl = config
    ? new URL(selectPuEdgeRelayRoute(profileUrl, config, readPuEdgeRelayAltConfig()).route.url).href
    : null;
  const response = await createPuRelayFetch({ directFetch: boundedDirectFetch(profileUrl) })(url, init);
  if (response.redirected || (response.url && response.url !== profileUrl && response.url !== relayUrl)) {
    void response.body?.cancel().catch(() => {});
    return unverified();
  }
  // A configured relay reports its own transport URL. It was requested with the
  // signed fixed school target and no redirect; do not treat that URL as identity data.
  const headers = new Headers(response.headers);
  if (relayUrl && response.status === 200 && /^(gzip|deflate|br)$/i.test(headers.get('content-encoding')?.trim() ?? '')) {
    // Only this relay path uses native Fetch, which has already decoded these
    // encodings but retains their wire headers. Direct https.request returns raw
    // bytes and must keep its encoding checks. Bound both the original length
    // here and the decoded stream in the verifier below; never buffer it here.
    try { checkLength(headers); }
    catch (error) { void response.body?.cancel().catch(() => {}); throw error; }
    headers.delete('content-encoding');
    headers.delete('content-length');
  }
  return new Response(response.body, { status: response.status, headers });
}

function profileRole(sources: Record<string, unknown>[]): TronClassSchoolIdentity['role'] {
  const roles: ('student' | 'teacher' | 'unknown')[] = [];
  for (const source of sources) {
    for (const key of ROLE_FIELDS) {
      if (!Object.hasOwn(source, key)) continue;
      const value = typeof source[key] === 'string' ? source[key].trim().toLowerCase() : '';
      roles.push(value === 'student' ? 'student' : TEACHER_ROLES.has(value) ? 'teacher' : 'unknown');
    }
  }
  return roles.length && roles.every(role => role === roles[0]) ? roles[0] : 'unknown';
}

const AFFILIATION_MAX_LENGTH = 100;

/** TronClass 以 `{ id, code, name }` 物件表示系所、年級、班級、學程；只取可顯示的名稱。 */
function namedLabel(sources: Record<string, unknown>[], key: string): string | null {
  for (const source of sources) {
    const value = record(source[key]);
    const name = value?.name;
    if (typeof name !== 'string') continue;
    const label = name.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, AFFILIATION_MAX_LENGTH);
    if (label) return label;
  }
  return null;
}

function profileAffiliation(sources: Record<string, unknown>[]): TronClassSchoolAffiliation | null {
  const affiliation = {
    department: namedLabel(sources, 'department'),
    grade: namedLabel(sources, 'grade'),
    className: namedLabel(sources, 'klass'),
    program: namedLabel(sources, 'program'),
  };
  return Object.values(affiliation).some(Boolean) ? Object.freeze(affiliation) : null;
}

const EMAIL = /^[^\s@<>"'`\\,;:()[\]]{1,64}@[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)+$/;

/** TronClass 個人資料的 `user_no`（上層或 `user` 裡）。兩處不一致時不取任何一個。 */
function profileUserNo(sources: Record<string, unknown>[]): string | null {
  const values = new Set<string>();
  for (const source of sources) {
    if (!Object.hasOwn(source, 'user_no')) continue;
    const value = source.user_no;
    if (value === null || value === undefined || value === '') continue;
    const text = typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? String(value)
      : typeof value === 'string' ? value.trim() : '';
    if (!text || text.length > 128) return null;
    values.add(text.toLowerCase());
  }
  return values.size === 1 ? [...values][0]! : null;
}

function profileEmail(sources: Record<string, unknown>[]): string | null {
  for (const source of sources) {
    const value = typeof source.email === 'string' ? source.email.trim().toLowerCase() : '';
    if (value.length <= 254 && EMAIL.test(value)) return value;
  }
  return null;
}

/**
 * 連線帳號的顯示寫法：靜宜的舊連線沿用原本的寫法，別校只去掉前後空白。
 * 只用來顯示與比對同一筆連線，不參與身分判斷。
 */
export function tronClassBoundAccountLabel(schoolId: string, account: unknown): string | null {
  if (typeof account !== 'string') return null;
  return schoolId === 'pu' ? canonicalizePuCampusAccount(account) ?? normalizeTronClassLoginAccount(account)
    : normalizeTronClassLoginAccount(account);
}

function profileIdentity(body: unknown, bound: TronClassSchoolBoundSession): TronClassSchoolIdentity {
  const profile = record(body);
  const school = boundSchool(bound);
  const pu = school.schoolId === 'pu';
  // Same rule as login: the person is TronClass's own profile id for this
  // bound session. The typed account is never parsed into a student number
  // or compared with profile fields; the student number is TronClass's own
  // `user_no` for this same authenticated profile.
  const evidence = parseTronClassProfileIdentity(body, school);
  if (!profile || !evidence || evidence.subject !== String(bound.userId)) return unverified();
  const nested = record(profile.user);
  const sources = nested ? [profile, nested] : [profile];
  const account = tronClassBoundAccountLabel(school.schoolId, bound.account);
  if (!account) return unverified();
  const userNo = profileUserNo(sources);
  const schoolNumber = userNo ? pu ? canonicalizePuCampusAccount(userNo) : userNo : null;
  const role = profileRole(sources);
  const name = sources.flatMap(source => [source.name, source.display_name, source.displayName])
    .find(value => typeof value === 'string' && value.trim());
  const displayName = typeof name === 'string' ? name.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 200) || null : null;
  const affiliation = profileAffiliation(sources);
  const studentId = role !== 'student' || !userNo ? null
    : pu ? canonicalizePuStudentId(userNo) : OTHER_SCHOOL_STUDENT_NUMBER.test(userNo) ? userNo : null;
  return Object.freeze({
    schoolId: school.schoolId, issuer: school.lmsOrigin, subject: evidence.subject, account, role,
    studentId,
    schoolNumber, email: profileEmail(sources), displayName,
    ...(affiliation ? { affiliation } : {}),
  });
}

/**
 * Only pass a server-decrypted current binding. The caller must recheck its
 * owner/revision after this read and before committing a school identity.
 */
export async function verifyTronClassSchoolIdentity(
  bound: TronClassSchoolBoundSession,
  options: TronClassSchoolIdentityOptions = {},
): Promise<TronClassSchoolIdentity> {
  if (options.signal?.aborted) throw cancelled();
  const now = options.now ?? Date.now;
  const cookie = checkedCookies(bound, now());
  const school = boundSchool(bound);
  const profileUrl = profileUrlOf(school);
  const snapshot = Object.freeze({ ...bound, cookies: Object.freeze({ ...bound.cookies }) });
  const controller = new AbortController();
  let timedOut = false;
  const abort = () => controller.abort();
  options.signal?.addEventListener('abort', abort, { once: true });
  if (options.signal?.aborted) controller.abort();
  const timer = setTimeout(() => { timedOut = true; controller.abort(); }, TRONCLASS_SCHOOL_IDENTITY_TIMEOUT_MS);
  const check = () => {
    if (options.signal?.aborted) throw cancelled();
    if (timedOut) throw timeout();
    if (controller.signal.aborted) throw cancelled();
    checkedCookies(snapshot, now());
  };
  let rejectAborted!: (reason: NuniError) => void;
  const interruption = new Promise<never>((_, reject) => { rejectAborted = reject; });
  const interrupted = () => rejectAborted(options.signal?.aborted ? cancelled() : timedOut ? timeout() : cancelled());
  controller.signal.addEventListener('abort', interrupted, { once: true });
  const wait = async <T>(work: Promise<T>): Promise<T> => {
    // Observe the already-started operation before checking departure/expiry;
    // otherwise its later rejection could escape when a synchronous fetch hook expires the binding.
    const result = await Promise.race([work, interruption]);
    check();
    return result;
  };
  let response: Response | undefined;
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    check();
    response = await wait<Response>((options.fetch ?? defaultFetch)(profileUrl, {
      method: 'GET', redirect: 'error', cache: 'no-store', credentials: 'omit', signal: controller.signal,
      headers: { Accept: 'application/json', 'Accept-Encoding': 'identity', 'X-Requested-With': 'XMLHttpRequest',
        Referer: `${school.lmsOrigin}/user/index`, Cookie: cookie },
    }).then(value => {
      try { check(); }
      catch (error) { void value.body?.cancel().catch(() => {}); throw error; }
      return value;
    }));
    if (response.status === 401 || response.status === 403) throw new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED');
    if (response.status !== 200 || response.redirected || (response.url && response.url !== profileUrl) ||
        response.headers.has('location') || !/^application\/json(?:\s*;|$)/i.test(response.headers.get('content-type') ?? '') ||
        !response.body) return unverified();
    checkLength(response.headers);
    const encoding = response.headers.get('content-encoding');
    if (encoding && encoding.toLowerCase() !== 'identity') return unverified();
    reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    while (true) {
      const chunk = await wait(reader.read());
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > TRONCLASS_SCHOOL_IDENTITY_MAX_BYTES) return unverified();
      chunks.push(chunk.value);
    }
    let body: unknown;
    try { body = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks))); }
    catch { return unverified(); }
    check();
    const identity = profileIdentity(body, snapshot);
    const updatedCookies = rotatedCookies(response.headers, snapshot, now());
    return updatedCookies ? Object.freeze({ ...identity, updatedCookies }) : identity;
  } catch (error) {
    if (options.signal?.aborted) throw cancelled();
    if (timedOut) throw timeout();
    if (error instanceof NuniError) throw error;
    throw unavailable();
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', abort);
    controller.signal.removeEventListener('abort', interrupted);
    // Cancellation is best effort; an uncooperative reader must not hold the request open.
    if (reader) void reader.cancel().catch(() => {});
    else if (response?.body) void response.body.cancel().catch(() => {});
    controller.abort();
  }
}
