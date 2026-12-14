import { parseFragment, serialize, type DefaultTreeAdapterMap } from 'parse5';
import {
  isPuEcampusDataFetchEnabled,
  isPuEcampusDataHost,
  isPuEcampusLoginCourseReadEnabled,
  assertPuEcampusTimetableRequestAllowed,
  PU_ECAMPUS_DATA_PAUSED_CODE,
  PU_ECAMPUS_DATA_PAUSED_MESSAGE,
} from '@campus/shared/src/puEcampusDataPolicy';
import {
  MAX_TRANSIENT_HOP_RETRIES,
  STUDENT_LOGIN_TOTAL_TIMEOUT_MS,
  studentLoginHopTimeoutMs,
} from '../schoolLoginTimeouts';
import { createPuRelayFetch, normalizeRelayHostname, normalizeRelayTarget } from './puEdgeRelay';
import {
  campusIdentityEvidenceLogFields, inspectTronClassProfileIdentity, parseTronClassProfileIdentity,
  readTronClassUserId, type TronClassProfileEvidence,
} from './tronClassIdentityEvidence';
import { canonicalizePuStudentId } from './puIdentity';
import {
  getTronClassLoginSchool, normalizeTronClassLoginAccount, PU_TRONCLASS_LOGIN_SCHOOL,
  type TronClassLoginSchool,
} from '@campus/shared/src/tronClassLoginSchools';
import { logCampusLoginFailure, logCampusLoginInfo } from './campusLoginLog';
import { parsePuTimetableDocument } from '../../../../../backend/functions/lib/puTimetableDocument.js';

const ALCAT_ORIGIN = 'https://alcat.pu.edu.tw';
const TRONCLASS_ORIGIN = PU_TRONCLASS_LOGIN_SCHOOL.lmsOrigin;
const IDENTITY_ORIGIN = PU_TRONCLASS_LOGIN_SCHOOL.identityOrigin;
/** 單次校園 HTTP 逾時。Fly nrt 到學校比台灣慢，需大於舊版 10 秒。 */
export const DEFAULT_TIMEOUT_MS = 15_000;
const CAS_MIN_REMAINING_MS = 500;
const LMS_PROFILE_TIMEOUT_MS = 2_500;
const LMS_PROFILE_MIN_REMAINING_MS = 800;
const USER_AGENT =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';

export type CampusErrorKind = 'credentials' | 'timeout' | 'closed' | 'unavailable' | 'unverified' | 'paused';
export type CampusLoginRoute = 'student' | 'teacher';
export type CampusLoginStage = 'home' | 'submit' | 'redirect' | 'verify';

export type CampusErrorDetails = {
  route?: CampusLoginRoute;
  stage?: CampusLoginStage;
  code?: string;
  loginNotDelivered?: boolean;
};

export class PuCampusError extends Error {
  readonly kind: CampusErrorKind;
  readonly route?: CampusLoginRoute;
  readonly stage?: CampusLoginStage;
  readonly code?: string;
  readonly loginNotDelivered: boolean;

  constructor(kind: CampusErrorKind, message: string, details: CampusErrorDetails = {}) {
    super(message);
    this.name = 'PuCampusError';
    this.kind = kind;
    this.route = details.route;
    this.stage = details.stage;
    this.code = details.code;
    this.loginNotDelivered = details.loginNotDelivered === true;
  }
}

export type CookieJar = Record<string, string>;

export type StudentCampusLogin = {
  cookies: CookieJar;
  studentId?: string;
  studentName?: string;
  studentClass?: string;
  /** 課表頁的 HTML，只在 `coursePage: true` 時回傳；呼叫端讀完就丟，不保存。 */
  coursePage?: string;
};

export type StudentCampusInfo = {
  studentId?: string | null;
  name?: string | null;
  class?: string | null;
};

export type TronClassSession = {
  cookies: CookieJar;
  userId: number | null;
  userName: string;
  role: string;
  /** Server-only profile evidence, not permission to mint a platform session. */
  identityEvidence?: TronClassProfileEvidence;
  /**
   * 同一份 TronClass 個人資料的 `user_no`（嚴格登入才有）。只用來確認登入時讀的
   * E校園課表是同一個人的；不是身分，也不保存。
   */
  profileUserNo?: string;
};

export type TronClassCourse = {
  name: string;
  role: string;
  teachers: Array<{ name?: string }>;
};

export type TronClassLoginOptions = {
  /** 整段 TronClass／CAS 總預算；未傳時每跳用 gateway 預設逾時。 */
  timeoutMs?: number;
  /** 單跳上限，需與總預算分開；未傳時等於 gateway 預設逾時。 */
  hopTimeoutMs?: number;
  route?: CampusLoginRoute;
  /** Stop every native/CAS/profile hop when the originating login is abandoned. */
  signal?: AbortSignal;
  /** Candidate native-login path: no HTML/login-body fallback, no implicit student role. */
  requireStudentIdentityEvidence?: boolean;
  /** Strict native profile proof for any supported PU account; grants no campus or course role. */
  requireCampusIdentityEvidence?: boolean;
};

export type StudentLoginOptions = {
  /** 整段 e 校園登入總預算；未傳時用 STUDENT_LOGIN_TOTAL_TIMEOUT_MS。 */
  timeoutMs?: number;
  /** 單跳上限，需與總預算分開；未傳時等於 gateway 預設逾時。 */
  hopTimeoutMs?: number;
  /** 登入被放棄時停止所有 E校園請求。 */
  signal?: AbortSignal;
  /** 一併回傳課表頁的 HTML（登入最後一跳本來就會讀這頁）。 */
  coursePage?: boolean;
};

export type PuTimetableMeeting = {
  dayOfWeek: number;
  startPeriod: number;
  endPeriod: number;
  startTime: string;
  endTime: string;
  location: string;
};
export type PuTimetableData = {
  success: true;
  semester: string | null;
  courses: Array<{ code: string; name: string; meetings: PuTimetableMeeting[] }>;
  partial: boolean;
};
export type StudentTimetableLoginOptions = StudentLoginOptions & {
  expectedStudentId: string;
  signal?: AbortSignal;
};

export type PuCampusGateway = {
  loginStudent: (
    studentId: string,
    password: string,
    options?: StudentLoginOptions,
  ) => Promise<StudentCampusLogin>;
  fetchStudentInfo: (cookies: CookieJar) => Promise<StudentCampusInfo>;
  loginTronClass: (
    account: string,
    password: string,
    options?: TronClassLoginOptions,
  ) => Promise<TronClassSession>;
  fetchTronClassCourses: (session: TronClassSession) => Promise<TronClassCourse[]>;
};

export type PuTimetableCampusGateway = PuCampusGateway & {
  loginStudentTimetable: (
    account: string,
    password: string,
    options: StudentTimetableLoginOptions,
  ) => Promise<{ cookies: CookieJar; timetable: PuTimetableData }>;
};

type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

type SentPage = {
  status: number;
  contentType: string | null;
  html: string;
  cookies: CookieJar;
  json: unknown;
  location: string | null;
  url: string;
};

function cookieHeader(jar: CookieJar): string {
  return Object.entries(jar)
    .map(([key, value]) => `${key}=${value}`)
    .join('; ');
}

function mergeCookies(jar: CookieJar, headers: Headers): CookieJar {
  const next = { ...jar };
  const listed = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  const fallback = headers.get('set-cookie');
  const lines = listed.length > 0 ? listed : fallback ? [fallback] : [];
  for (const line of lines) {
    const pair = String(line).split(';')[0]?.trim() || '';
    const idx = pair.indexOf('=');
    if (idx > 0) next[pair.slice(0, idx)] = pair.slice(idx + 1);
  }
  return next;
}

type StrictTronClassCookies = Map<string, { value: string; path: string; expiresAt: number | null }>;
const profileUrlOf = (lmsOrigin: string) => lmsOrigin + '/api/profile';
const COOKIE_NAME = /^[!#$%&'*+\-.^_\x60|~0-9A-Za-z]+$/u;
const COOKIE_VALUE = /^[\x21\x23-\x2b\x2d-\x3a\x3c-\x5b\x5d-\x7e]*$/u;

function cookiePathMatches(path: string, pathname: string): boolean {
  return pathname === path || pathname.startsWith(path.endsWith('/') ? path : path + '/');
}

function strictCookieValues(jar: StrictTronClassCookies, url: string, lmsOrigin: string): CookieJar {
  const target = new URL(url);
  if (target.origin !== lmsOrigin) return {};
  const now = Date.now();
  return Object.fromEntries([...jar].filter(([name, cookie]) => {
    if (cookie.expiresAt !== null && cookie.expiresAt <= now) {
      jar.delete(name);
      return false;
    }
    return cookiePathMatches(cookie.path, target.pathname);
  }).map(([name, cookie]) => [name, cookie.value]));
}

/** Native evidence uses its own origin/path/expiry-aware jar; legacy CAS stays unchanged. */
function mergeStrictTronClassCookies(
  jar: StrictTronClassCookies, headers: Headers, requestUrl: string, receivedAt: number,
  context: CampusErrorDetails,
): void {
  const reject = (reason: 'folded' | 'duplicate' | 'name' | 'invalid') => {
    logCampusLoginFailure({
      code: 'IDENTITY_EVIDENCE_UNAVAILABLE',
      stage: context.stage || 'verify',
      sessionCookieCount: sessionUpdates,
      sessionPathCoversProfile: reason !== 'folded' && reason !== 'duplicate',
    });
    throw new PuCampusError('unverified', '目前無法驗證校園帳號', {
      ...context, code: 'IDENTITY_EVIDENCE_UNAVAILABLE',
    });
  };
  const listed = typeof headers.getSetCookie === 'function' ? headers.getSetCookie() : [];
  const fallback = headers.get('set-cookie');
  const lines = listed.length ? listed : fallback ? [fallback] : [];
  const origin = new URL(requestUrl);
  let sessionUpdates = 0;
  for (const line of lines) {
    // A folded header can hide a session update behind an unrelated first cookie.
    // Normal Expires date commas have no following cookie-pair and remain valid.
    if (/,\s*[^;,=\s]+=/.test(line)) reject('folded');
    const [pair, ...attributes] = line.split(';').map(part => part.trim());
    const separator = pair.indexOf('=');
    const name = pair.slice(0, separator);
    const value = pair.slice(separator + 1);
    const session = name.toLowerCase() === 'session';
    if (session && name !== 'session') reject('name');
    if (session && ++sessionUpdates > 1) reject('duplicate');
    const covering = (path: string) => cookiePathMatches(path, '/api/profile');
    if (separator <= 0 || !COOKIE_NAME.test(name) || !COOKIE_VALUE.test(value)) {
      if (session) reject('invalid');
      continue;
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
    // Duplicate Path/Domain is ambiguous even if the last value looks out of scope.
    if (session && malformed) reject('invalid');
    // A strict identity cookie cannot acquire authority from another host or ambiguous scope.
    const domain = scoped.get('domain')?.replace(/^\./, '').toLowerCase();
    const path = scoped.get('path') ?? (origin.pathname.slice(0, origin.pathname.lastIndexOf('/')) || '/');
    if (malformed || (domain !== undefined && domain !== origin.hostname) || !path.startsWith('/')) {
      continue;
    }
    let expiresAt: number | null = null;
    const maxAge = scoped.get('max-age');
    if (maxAge !== undefined) {
      const seconds = Number(maxAge);
      if (!/^-?\d+$/.test(maxAge) || !Number.isSafeInteger(seconds) ||
          !Number.isSafeInteger(receivedAt + seconds * 1000)) {
        if (session && covering(path)) reject('invalid');
        continue;
      }
      expiresAt = seconds <= 0 ? 0 : receivedAt + seconds * 1000;
    } else if (scoped.has('expires')) {
      expiresAt = Date.parse(scoped.get('expires')!);
      if (!Number.isFinite(expiresAt)) {
        if (session && covering(path)) reject('invalid');
        continue;
      }
    }
    if (session) {
      if (!covering(path)) continue;
      const previous = jar.get(name);
      if (previous && (previous.expiresAt === null || previous.expiresAt > Date.now()) && previous.path !== path) {
        // Keep the covering cookie already in the jar. A later Path=/api rotation from
        // /api/profile must not create a second live session in the flat binding jar.
        continue;
      }
    }
    if (!value || (expiresAt !== null && expiresAt <= Date.now())) jar.delete(name);
    else jar.set(name, { value, path, expiresAt });
  }
}

export function rewriteAllowedCampusLocation(
  location: string | null | undefined,
  requestUrl: string,
  allowedOrigins: readonly string[],
): string | null {
  if (!location) return null;
  try {
    const target = new URL(location, requestUrl);
    if (target.protocol !== 'http:' && target.protocol !== 'https:') return null;
    if (target.username || target.password) return null;
    const host = normalizeRelayHostname(target.hostname);
    if (!host) return null;
    target.hostname = host;
    const allowed = allowedOrigins.some((origin) => {
      const item = new URL(origin);
      return (
        host === normalizeRelayHostname(item.hostname) && target.port === item.port
      );
    });
    if (!allowed) return null;
    target.protocol = 'https:';
    target.hash = '';
    return target.toString();
  } catch {
    return null;
  }
}

export function rewriteCampusPortalLocation(
  location: string | null | undefined,
  requestUrl: string,
  portalOrigin: string,
): string | null {
  return rewriteAllowedCampusLocation(location, requestUrl, [portalOrigin]);
}

/**
 * CAS 含密碼的 POST 只能送到這間學校登入主機的精確主機名，不含帳密、也不接受非 443 連接埠。
 * 沒指定時是靜宜的登入主機。
 */
export function isCasPasswordPostUrl(
  url: string | null | undefined,
  identityOrigin: string = IDENTITY_ORIGIN,
): boolean {
  if (!url) return false;
  try {
    const target = new URL(url);
    return (
      target.protocol === 'https:' &&
      !target.username &&
      !target.password &&
      normalizeRelayHostname(target.hostname) === normalizeRelayHostname(new URL(identityOrigin).hostname) &&
      (target.port === '' || target.port === '443')
    );
  } catch {
    return false;
  }
}

function hostnameOf(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  try {
    const host = normalizeRelayHostname(new URL(url).hostname);
    return host || undefined;
  } catch {
    return undefined;
  }
}

function logCasPasswordPostRejected(details: {
  reason: 'untrusted_action' | 'redirect_preserves_body';
  host?: string;
  status?: number;
}): void {
  console.info(
    JSON.stringify({
      msg: 'pu_tronclass_cas_post_rejected',
      reason: details.reason,
      ...(details.host ? { host: details.host } : {}),
      ...(details.status != null ? { status: details.status } : {}),
    }),
  );
}

const TIMEOUT_CODES = new Set([
  'ETIMEDOUT',
  'ESOCKETTIMEDOUT',
  'UND_ERR_CONNECT_TIMEOUT',
  'UND_ERR_HEADERS_TIMEOUT',
  'UND_ERR_BODY_TIMEOUT',
]);

// These failures occur before a connection can carry the request.
const PRE_CONNECTION_CODES = new Set([
  'ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT',
]);

const TRANSIENT_NETWORK_CODES = new Set([
  ...TIMEOUT_CODES,
  'ECONNRESET',
  'EPIPE',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETUNREACH',
]);

function readErrorCode(error: unknown): string | undefined {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const record = current as { code?: unknown; cause?: unknown; name?: unknown };
    if (typeof record.code === 'string' && record.code.trim()) return record.code;
    if (record.name === 'AbortError' || record.name === 'TimeoutError') return String(record.name);
    current = record.cause;
  }
  return undefined;
}

const CLOSED_PAGE_TEXT = /尚未開放|系統維護|暫停服務|暫時關閉/;
const IGNORED_HTML_NODES = new Set(['#comment', 'script', 'style']);

type HtmlNode = DefaultTreeAdapterMap['node'];
type HtmlParent = DefaultTreeAdapterMap['parentNode'];

function isHtmlParent(node: HtmlNode): node is HtmlParent {
  return 'childNodes' in node && Array.isArray(node.childNodes);
}

function pruneIgnoredHtml(node: HtmlNode): void {
  if (!isHtmlParent(node)) return;
  node.childNodes = node.childNodes.filter((child) => {
    if (IGNORED_HTML_NODES.has(child.nodeName.toLowerCase())) return false;
    pruneIgnoredHtml(child);
    return true;
  });
}

function collectHtmlText(node: HtmlNode, omit?: (node: HtmlNode) => boolean): string {
  if (omit?.(node)) return '';
  if (node.nodeName === '#text' && 'value' in node) {
    return String(node.value || '');
  }
  if (!isHtmlParent(node)) return '';
  return node.childNodes.map((child) => collectHtmlText(child, omit)).join(' ');
}

function inspectCampusHtml(html: string): { markup: string; text: string } {
  const fragment = parseFragment(String(html || ''));
  pruneIgnoredHtml(fragment);
  return {
    markup: serialize(fragment),
    text: collectHtmlText(fragment).replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim(),
  };
}

function stripIgnoredHtml(html: string): string {
  return inspectCampusHtml(html).markup;
}

function visibleCampusText(html: string): string {
  return inspectCampusHtml(html).text;
}

const PROFILE_NON_TEXT = new Set([
  ...IGNORED_HTML_NODES, 'template', 'noscript', 'input', 'textarea', 'select', 'button',
]);

function skipProfileNode(node: HtmlNode): boolean {
  return (
    PROFILE_NON_TEXT.has(node.nodeName) ||
    ('attrs' in node && node.attrs.some(({ name, value }) =>
      name === 'hidden' ||
      (name === 'aria-hidden' && value.toLowerCase() === 'true') ||
      (name === 'style' && /(?:^|;)\s*(?:display\s*:\s*none|visibility\s*:\s*hidden)\b/i.test(value)),
    ))
  );
}

function studentNumberOnPage(page: SentPage, portalOrigin: string): string | undefined {
  const source = new URL(page.url);
  if (
    page.status !== 200 ||
    source.origin !== portalOrigin ||
    source.pathname !== '/stu_query/query_course.html'
  )
    return undefined;
  const text = collectHtmlText(parseFragment(page.html), skipProfileNode);
  const fields = [...text.matchAll(/學號\(Student No\.\)\s*[：:]\s*(\S*)/g)];
  const number = fields.length === 1 ? fields[0]?.[1] : undefined;
  return number && /^\d{7,10}$/.test(number) ? number : undefined;
}

export function campusPageHasLoginForm(html: string): boolean {
  const markup = stripIgnoredHtml(html).toLowerCase();
  return (
    markup.includes('action="index_check.php"') ||
    markup.includes("action='index_check.php'") ||
    (markup.includes('name="uid"') && markup.includes('name="upassword"'))
  );
}

function hasStudentContext(html: string): boolean {
  const markup = stripIgnoredHtml(html);
  return (
    markup.includes('學號(Student No.)') ||
    markup.includes('姓名(Student Name)') ||
    markup.includes('query_course')
  );
}

export function campusPageLooksClosed(html: string): boolean {
  if (campusPageHasLoginForm(html)) return false;
  return CLOSED_PAGE_TEXT.test(visibleCampusText(html));
}

function isClosedPage(html: string): boolean {
  return campusPageLooksClosed(html);
}

function isCredentialPage(html: string): boolean {
  return /帳號或密碼錯誤|login_fail|Login Failed|密碼錯誤|_INVALID_PASSWORD_|無效的使用者名稱或密碼|Invalid username or password|Invalid credentials/.test(
    stripIgnoredHtml(html),
  );
}

function extractCasLoginForm(
  html: string,
  fallbackUrl: string,
): { action: string; hiddenFields: Record<string, string> } | null {
  if (!/<form[\s>]/i.test(html)) return null;
  const formActionMatch = html.match(/<form[^>]+action=["']([^"']+)["']/i);
  const actionRaw = (formActionMatch?.[1] || fallbackUrl).replace(/&amp;/g, '&');
  let action: string;
  try {
    action = new URL(actionRaw, fallbackUrl).toString();
  } catch {
    return null;
  }
  const hiddenFields: Record<string, string> = {};
  const hiddenRegex = /<input[^>]+type=["']hidden["'][^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = hiddenRegex.exec(html)) !== null) {
    const nameMatch = match[0].match(/name=["']([^"']+)["']/i);
    const valueMatch = match[0].match(/value=["']([^"']*)["']/i);
    if (nameMatch?.[1]) hiddenFields[nameMatch[1]] = (valueMatch?.[1] ?? '').replace(/&amp;/g, '&');
  }
  return { action, hiddenFields };
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readTrimmed(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function positiveId(value: unknown): number | null {
  const parsed = typeof value === 'number' ? value : Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function sessionCookieValue(jar: CookieJar): string {
  for (const [key, value] of Object.entries(jar)) {
    if (key.toLowerCase() === 'session' && String(value || '').trim()) {
      return String(value);
    }
  }
  return '';
}

function parseTronClassUserIdFromHtml(html: string): number | null {
  const match =
    html.match(/userId['":\s]+(\d+)/) ||
    html.match(/user_id['":\s]+(\d+)/i) ||
    html.match(/id=["']userId["'][^>]*value=["'](\d+)["']/i) ||
    html.match(/value=["'](\d+)["'][^>]*id=["']userId["']/i);
  return positiveId(match?.[1]);
}

function parseTronClassUserNameFromHtml(html: string, fallback: string): string {
  const match =
    html.match(/class=["']user-?name["'][^>]*>([^<]+)</i) || html.match(/"name"\s*:\s*"([^"]+)"/);
  return readTrimmed(match?.[1]) || fallback;
}

function isTronClassUserIndexUrl(url: string): boolean {
  try {
    const path = new URL(url).pathname.toLowerCase();
    return path === '/user/index' || path.startsWith('/user/index/');
  } catch {
    return false;
  }
}

function isCasLoginBounce(html: string, identityOrigin: string, realm: string): boolean {
  return html.includes(`/auth/realms/${realm}`) || html.includes(new URL(identityOrigin).hostname);
}

function looksLikeHtml(body: string): boolean {
  return body.trimStart().startsWith('<');
}

function displayNameFrom(data: Record<string, unknown>, fallback: string): string {
  const nested = asRecord(data.user);
  return (
    readTrimmed(data.name) ||
    readTrimmed(data.display_name) ||
    readTrimmed(nested.name) ||
    readTrimmed(nested.display_name) ||
    fallback
  );
}

function roleFrom(data: Record<string, unknown>): string {
  const nested = asRecord(data.user);
  return readTrimmed(data.role ?? nested.role).toLowerCase();
}

function authenticatedJson(page: SentPage): Record<string, unknown> | null {
  if (page.status === 401 || page.status === 403 || page.status === 302) return null;
  if (page.status !== 200 || looksLikeHtml(page.html) || !page.json || typeof page.json !== 'object') {
    return null;
  }
  return asRecord(page.json);
}

function inspectStrictProfilePage(page: SentPage, school: TronClassLoginSchool) {
  const sessionCookieCount = Object.keys(page.cookies)
    .filter(key => key.toLowerCase() === 'session').length;
  const jsonContentType = /^application\/json(?:\s*;|$)/i.test(page.contentType ?? '');
  const profileUrlPinned = page.url === profileUrlOf(school.lmsOrigin);
  const profileData = authenticatedJson(page);
  const inspection = inspectTronClassProfileIdentity(profileData);
  const session = page.cookies.session;
  const evidence = page.status === 200 && profileUrlPinned && jsonContentType &&
    sessionCookieCount === 1 &&
    typeof session === 'string' && /^[\x21-\x3a\x3c-\x7e]+$/u.test(session)
    ? parseTronClassProfileIdentity(profileData, school)
    : null;
  return { evidence, inspection, sessionCookieCount, jsonContentType, profileUrlPinned, profileData };
}

/** The one `user_no` a profile names at the top level or in `user`; none when absent or disagreeing. */
function profileUserNoField(profile: Record<string, unknown> | null): { profileUserNo?: string } {
  if (!profile) return {};
  const user = profile.user;
  const nested = user && typeof user === 'object' && !Array.isArray(user) ? user as Record<string, unknown> : null;
  const values = new Set<string>();
  for (const source of nested ? [profile, nested] : [profile]) {
    if (!Object.hasOwn(source, 'user_no')) continue;
    const value = source.user_no;
    if (value === null || value === undefined || value === '') continue;
    const text = typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? String(value)
      : typeof value === 'string' ? value.trim() : '';
    if (!text || text.length > 64) return {};
    values.add(text);
  }
  return values.size === 1 ? { profileUserNo: [...values][0]! } : {};
}

export function isTransientCampusError(error: unknown): boolean {
  if (error instanceof PuCampusError) {
    return error.kind === 'timeout' || error.kind === 'unavailable';
  }
  const name = error instanceof Error ? error.name : '';
  if (name === 'TimeoutError' || name === 'AbortError') return true;
  const code = readErrorCode(error);
  return Boolean(code && TRANSIENT_NETWORK_CODES.has(code));
}

export function classifyCampusFailure(error: unknown, details: CampusErrorDetails = {}): PuCampusError {
  if (error instanceof PuCampusError) {
    return new PuCampusError(error.kind, error.message, {
      route: error.route || details.route,
      stage: error.stage || details.stage,
      code: error.code || details.code || readErrorCode(error),
      loginNotDelivered: error.loginNotDelivered || details.loginNotDelivered,
    });
  }
  const name = error instanceof Error ? error.name : '';
  const code = details.code || readErrorCode(error);
  if (name === 'TimeoutError' || name === 'AbortError' || (code != null && TIMEOUT_CODES.has(code))) {
    return new PuCampusError('timeout', '學校系統無回應', { ...details, code: code || name });
  }
  return new PuCampusError('unavailable', '學校系統無回應', { ...details, code });
}

export { createPuRelayFetch, readPuEdgeRelayConfig } from './puEdgeRelay';

async function readTimetableHtml(response: Response, signal: AbortSignal): Promise<string> {
  const limit = 4 * 1024 * 1024;
  if (Number(response.headers.get('content-length')) > limit) {
    void response.body?.cancel().catch(() => {});
    throw new PuCampusError('unavailable', '學校課表回應過大', { code: 'DOCUMENT_TOO_LARGE' });
  }
  if (!response.body) return '';
  const reader = response.body.getReader();
  const abort = () => { void reader.cancel().catch(() => {}); };
  signal.addEventListener('abort', abort, { once: true });
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      if (signal.aborted) throw new PuCampusError('unavailable', '學校登入已取消', { code: 'CANCELLED' });
      const next = await reader.read();
      if (next.done) break;
      length += next.value.byteLength;
      if (length > limit) throw new PuCampusError('unavailable', '學校課表回應過大', { code: 'DOCUMENT_TOO_LARGE' });
      chunks.push(next.value);
    }
    return Buffer.concat(chunks).toString('utf8');
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    signal.removeEventListener('abort', abort);
    reader.releaseLock();
  }
}

export function createPuCampusGateway(
  options: {
    fetch?: FetchLike;
    timeoutMs?: number;
    portalOrigin?: string;
    lmsOrigin?: string;
    identityOrigin?: string;
    /** 用 TronClass 帳號登入的學校；網址取自學校清單，沒指定時是靜宜。 */
    school?: TronClassLoginSchool;
    /**
     * E校園仍暫停，只放行 TronClass 登入時讀一次課表（擁有者 2026-12-14 指示）。
     * 只開 E校園入口（alcat），myPU 與其他 E校園資料仍擋下。
     */
    ecampusLoginCourseRead?: boolean;
  } = {},
): PuTimetableCampusGateway {
  const request = options.fetch ?? createPuRelayFetch();
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const portalOrigin = options.portalOrigin || ALCAT_ORIGIN;
  const lmsOrigin = options.school?.lmsOrigin || options.lmsOrigin || TRONCLASS_ORIGIN;
  const identityOrigin = options.school?.identityOrigin || options.identityOrigin || IDENTITY_ORIGIN;
  const lmsAllowedOrigins = [lmsOrigin, identityOrigin];
  // 嚴格登入只接受學校清單上的學校，而且網址必須和清單完全相同。
  const listedSchool = getTronClassLoginSchool(options.school?.schoolId ?? 'pu');
  const loginSchool = listedSchool && listedSchool.lmsOrigin === lmsOrigin &&
    listedSchool.identityOrigin === identityOrigin ? listedSchool : null;
  const lmsProfileUrl = profileUrlOf(lmsOrigin);

  async function send(
    url: string,
    init: RequestInit & {
      cookies?: CookieJar;
      timeoutMs?: number;
      deadline?: number;
      context?: CampusErrorDetails;
      confineOrigin?: string;
      confineOrigins?: readonly string[];
      cookiesByOrigin?: Map<string, CookieJar>;
      initialTronClassLogin?: boolean;
      strictCookies?: StrictTronClassCookies;
      /** 只有 loginStudent 讀課表的那幾跳會帶；見 ecampusLoginCourseRead。 */
      loginCourseRead?: boolean;
      timetableLogin?: boolean;
    } = {},
  ): Promise<SentPage> {
    const target = new URL(url);
    const hostname = normalizeRelayHostname(target.hostname);
    const portalHostname = normalizeRelayHostname(new URL(portalOrigin).hostname);
    const loginCourseRead = options.ecampusLoginCourseRead === true && init.loginCourseRead === true &&
      isPuEcampusLoginCourseReadEnabled() && hostname === portalHostname && hostname !== 'mypu.pu.edu.tw';
    if (init.timetableLogin) {
      try { assertPuEcampusTimetableRequestAllowed(url, init.method || 'GET', 'login'); }
      catch {
        throw new PuCampusError('unavailable', 'E校園課表連線範圍不符。', {
          ...init.context, code: 'PU_ECAMPUS_TIMETABLE_SCOPE',
        });
      }
    } else if (!isPuEcampusDataFetchEnabled() && !loginCourseRead &&
      (hostname === portalHostname || isPuEcampusDataHost(hostname))) {
      throw new PuCampusError('paused', PU_ECAMPUS_DATA_PAUSED_MESSAGE, {
        ...init.context,
        code: PU_ECAMPUS_DATA_PAUSED_CODE,
      });
    }
    const context = init.context || {};
    const cancelled = () => new PuCampusError('unavailable', '學校登入已取消', { ...context, code: 'CANCELLED' });
    const strictJar = init.strictCookies;
    const pinLmsCookies = Boolean(strictJar) && target.origin === lmsOrigin;
    const deadline = strictJar
      ? Math.min(init.deadline ?? Infinity, Date.now() + (init.timeoutMs ?? timeoutMs))
      : init.deadline;
    const deadlineError = () => new PuCampusError('timeout', '學校系統無回應', {
      ...context, code: 'DEADLINE',
    });
    let deadlineExpired = false;
    const assertDeadline = () => {
      if (init.signal?.aborted) throw cancelled();
      if (deadlineExpired || (deadline !== undefined && Date.now() >= deadline)) throw deadlineError();
    };
    assertDeadline();
    const waitMs = Math.min(init.timeoutMs ?? timeoutMs,
      deadline === undefined ? Infinity : deadline - Date.now());
    const controller = new AbortController();
    let rejectDeadline: ((reason: PuCampusError) => void) | undefined;
    const strictDeadline = Boolean(strictJar) || init.timetableLogin;
    const expired = strictDeadline ? new Promise<never>((_resolve, reject) => {
      rejectDeadline = reject;
    }) : null;
    const timer = setTimeout(() => {
      if (strictDeadline) {
        deadlineExpired = true;
        rejectDeadline?.(deadlineError());
      }
      controller.abort();
    }, waitMs);
    let rejectCancellation: ((reason: PuCampusError) => void) | undefined;
    const cancellation = init.signal ? new Promise<never>((_resolve, reject) => { rejectCancellation = reject; }) : null;
    // Both explicit cancellation and strict identity deadlines settle independently
    // of transport cooperation, including an unresponsive response-body reader.
    const cancel = () => { controller.abort(); rejectCancellation?.(cancelled()); };
    const wait = <T>(promise: Promise<T>): Promise<T> => Promise.race([
      promise,
      ...(cancellation ? [cancellation] : []),
      ...(expired ? [expired] : []),
    ]);
    init.signal?.addEventListener('abort', cancel, { once: true });
    let receivedResponse = false;
    try {
      assertDeadline();
      const headers = new Headers(init.headers);
      headers.set('User-Agent', USER_AGENT);
      headers.set('Accept-Language', 'zh-TW,zh;q=0.9');
      const jar = pinLmsCookies && strictJar
        ? strictCookieValues(strictJar, url, lmsOrigin)
        : (init.cookiesByOrigin ? init.cookiesByOrigin.get(target.origin) : init.cookies) ?? {};
      if (Object.keys(jar).length > 0) headers.set('Cookie', cookieHeader(jar));
      const read = async () => {
        assertDeadline();
        const response = await request(url, {
          method: init.method,
          headers,
          body: init.body,
          redirect: 'manual',
          signal: controller.signal,
        });
        receivedResponse = true;
        const receivedAt = Date.now();
        try { assertDeadline(); } catch (error) {
          void response.body?.cancel().catch(() => {});
          throw error;
        }
        const html = init.timetableLogin
          ? await readTimetableHtml(response, controller.signal)
          : await response.text();
        assertDeadline();
        return { response, html, receivedAt };
      };
      const { response, html, receivedAt } = await wait(read());
      assertDeadline();
      const locationHeader = response.headers.get('location');
      const allowedOrigins = init.confineOrigins || (init.confineOrigin ? [init.confineOrigin] : null);
      const location = allowedOrigins
        ? rewriteAllowedCampusLocation(locationHeader, url, allowedOrigins)
        : locationHeader
          ? normalizeRelayTarget(new URL(locationHeader, url).toString()) ||
            new URL(locationHeader, url).toString()
          : null;
      if (init.timetableLogin && [301, 302, 303, 307, 308].includes(response.status) && !location) {
        throw new PuCampusError('unavailable', 'E校園課表轉址無法確認。', { code: 'PU_ECAMPUS_TIMETABLE_SCOPE' });
      }
      if (pinLmsCookies && strictJar) {
        mergeStrictTronClassCookies(strictJar, response.headers, url, receivedAt, context);
      }
      const cookies = pinLmsCookies && strictJar
        ? strictCookieValues(strictJar, lmsProfileUrl, lmsOrigin)
        : mergeCookies(jar, response.headers);
      if (!pinLmsCookies) init.cookiesByOrigin?.set(target.origin, cookies);
      let json: unknown = null;
      try { json = JSON.parse(html) as unknown; } catch { /* HTML responses remain valid in compatibility mode. */ }
      assertDeadline();
      return {
        status: response.status,
        contentType: response.headers.get('content-type'),
        html,
        cookies,
        location,
        url,
        json,
      };
    } catch (error) {
      if (init.signal?.aborted) throw cancelled();
      const code = readErrorCode(error);
      throw classifyCampusFailure(error, {
        ...context,
        loginNotDelivered: init.initialTronClassLogin && !receivedResponse && !!code && PRE_CONNECTION_CODES.has(code),
      });
    } finally {
      clearTimeout(timer);
      init.signal?.removeEventListener('abort', cancel);
    }
  }

  async function getFollow(
    url: string,
    cookies: CookieJar,
    hops = 3,
    context: CampusErrorDetails = {},
  ): Promise<SentPage> {
    let current = url;
    let jar = cookies;
    let page = await send(current, { cookies: jar, context, confineOrigin: portalOrigin });
    let remainingHops = hops;
    while ((page.status === 301 || page.status === 302) && page.location && remainingHops > 0) {
      current = page.location;
      jar = page.cookies;
      page = await send(current, { cookies: jar, context, confineOrigin: portalOrigin });
      remainingHops -= 1;
    }
    return page;
  }

  async function followLms(
    url: string,
    init: {
      cookiesByOrigin: Map<string, CookieJar>;
      method?: string;
      body?: string;
      headers?: HeadersInit;
      hops?: number;
      timeoutMs?: number;
      deadline?: number;
      context?: CampusErrorDetails;
      signal?: AbortSignal;
      strictCookies?: StrictTronClassCookies;
    },
  ): Promise<SentPage> {
    let current = url;
    let method = init.method;
    let body = init.body;
    let hops = init.hops ?? 8;
    let page = await send(current, {
      method,
      body,
      headers: init.headers,
      cookiesByOrigin: init.cookiesByOrigin,
      timeoutMs: init.timeoutMs,
      deadline: init.deadline,
      signal: init.signal,
      context: init.context,
      confineOrigins: lmsAllowedOrigins,
      strictCookies: init.strictCookies,
    });
    while ([301, 302, 303, 307, 308].includes(page.status) && page.location && hops > 0) {
      current = page.location;
      if (page.status !== 307 && page.status !== 308) {
        method = 'GET';
        body = undefined;
      }
      page = await send(current, {
        method,
        body,
        headers: init.headers,
        cookiesByOrigin: init.cookiesByOrigin,
        timeoutMs: init.timeoutMs,
        deadline: init.deadline,
        signal: init.signal,
        context: init.context,
        confineOrigins: lmsAllowedOrigins,
        strictCookies: init.strictCookies,
      });
      hops -= 1;
    }
    return page;
  }

  async function postCasCredentials(
    action: string,
    init: {
      cookiesByOrigin: Map<string, CookieJar>;
      body: string;
      headers?: HeadersInit;
      hops?: number;
      timeoutMs?: number;
      deadline?: number;
      context?: CampusErrorDetails;
      signal?: AbortSignal;
      strictCookies?: StrictTronClassCookies;
    },
  ): Promise<SentPage> {
    if (!isCasPasswordPostUrl(action, identityOrigin)) {
      logCasPasswordPostRejected({
        reason: 'untrusted_action',
        host: hostnameOf(action),
      });
      throw new PuCampusError('unavailable', '學校系統無回應', {
        ...(init.context || {}),
        code: 'CAS_UNTRUSTED_ACTION',
      });
    }
    let current = action;
    let hops = init.hops ?? 8;
    let carryingPassword = true;
    let page = await send(current, {
      method: 'POST',
      body: init.body,
      headers: init.headers,
      cookiesByOrigin: init.cookiesByOrigin,
      timeoutMs: init.timeoutMs,
      deadline: init.deadline,
      signal: init.signal,
      context: init.context,
      confineOrigins: lmsAllowedOrigins,
      strictCookies: init.strictCookies,
    });
    while ([301, 302, 303, 307, 308].includes(page.status) && hops > 0) {
      const preservesBody = page.status === 307 || page.status === 308;
      if (carryingPassword && preservesBody) {
        if (!page.location || !isCasPasswordPostUrl(page.location, identityOrigin)) {
          logCasPasswordPostRejected({
            reason: 'redirect_preserves_body',
            host: hostnameOf(page.location),
            status: page.status,
          });
          throw new PuCampusError('unavailable', '學校系統無回應', {
            ...(init.context || {}),
            code: 'CAS_POST_REDIRECT',
          });
        }
        current = page.location;
        page = await send(current, {
          method: 'POST',
          body: init.body,
          headers: init.headers,
          cookiesByOrigin: init.cookiesByOrigin,
          timeoutMs: init.timeoutMs,
          deadline: init.deadline,
          signal: init.signal,
          context: init.context,
          confineOrigins: lmsAllowedOrigins,
          strictCookies: init.strictCookies,
        });
        hops -= 1;
        continue;
      }
      if (!page.location) break;
      carryingPassword = false;
      current = page.location;
      page = await send(current, {
        method: 'GET',
        headers: init.headers,
        cookiesByOrigin: init.cookiesByOrigin,
        timeoutMs: init.timeoutMs,
        deadline: init.deadline,
        signal: init.signal,
        context: init.context,
        confineOrigins: lmsAllowedOrigins,
        strictCookies: init.strictCookies,
      });
      hops -= 1;
    }
    return page;
  }

  async function readTronClassProfile(
    cookies: CookieJar,
    account: string,
    route: CampusLoginRoute,
    timeoutMsRemaining: number,
    unauthorized: 'credentials' | 'missing' = 'missing',
    deadline?: number,
    signal?: AbortSignal,
    identityEvidence: 'student' | 'campus' | null = null,
    strictCookies?: StrictTronClassCookies,
  ): Promise<TronClassSession | null> {
    const profileHeaders = {
      Accept: 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
      Referer: `${lmsOrigin}/user/index`,
    };
    const sentSession = strictCookies
      ? strictCookieValues(strictCookies, lmsProfileUrl, lmsOrigin).session
      : cookies.session;
    const profilePage = await send(`${lmsOrigin}/api/profile`, {
      cookies,
      headers: profileHeaders,
      timeoutMs: timeoutMsRemaining,
      deadline,
      signal,
      context: { route, stage: 'verify' },
      strictCookies,
    });
    if (profilePage.status === 401 || profilePage.status === 403 || profilePage.status === 302) {
      if (unauthorized === 'credentials') {
        throw new PuCampusError('credentials', '學號或密碼錯誤', { route, stage: 'verify' });
      }
      return null;
    }
    const profileData = authenticatedJson(profilePage);
    if (identityEvidence) {
      // The general compatibility parser may recover IDs from the login response or HTML.
      // That is not sufficient evidence for a new account identity.
      const first = inspectStrictProfilePage(profilePage, loginSchool ?? PU_TRONCLASS_LOGIN_SCHOOL);
      if (!first.evidence) {
        logCampusLoginFailure({
          code: 'IDENTITY_EVIDENCE_UNAVAILABLE',
          stage: 'verify',
          ...campusIdentityEvidenceLogFields(first.inspection),
          sessionCookieCount: first.sessionCookieCount,
          jsonContentType: first.jsonContentType,
          profileUrlPinned: first.profileUrlPinned,
        });
        return null;
      }
      const persistedSession = profilePage.cookies.session;
      if (persistedSession !== sentSession) {
        const confirmTimeoutMs = deadline !== undefined
          ? Math.min(timeoutMsRemaining, Math.max(0, deadline - Date.now()))
          : timeoutMsRemaining;
        if (deadline !== undefined && Date.now() >= deadline) {
          throw new PuCampusError('timeout', '學校系統無回應', {
            route, stage: 'verify', code: 'DEADLINE',
          });
        }
        const confirmPage = await send(`${lmsOrigin}/api/profile`, {
          cookies: {},
          headers: profileHeaders,
          timeoutMs: confirmTimeoutMs,
          deadline,
          signal,
          context: { route, stage: 'verify' },
          strictCookies,
        });
        // A 401 after rotation is missing persisted-cookie evidence, not a wrong password.
        if (confirmPage.status === 401 || confirmPage.status === 403 || confirmPage.status === 302) {
          logCampusLoginFailure({
            code: 'IDENTITY_EVIDENCE_UNAVAILABLE',
            stage: 'verify',
            sessionRotated: true,
            identityMatched: false,
          });
          return null;
        }
        const confirm = inspectStrictProfilePage(confirmPage, loginSchool ?? PU_TRONCLASS_LOGIN_SCHOOL);
        const sessionRotatedAgain = confirmPage.cookies.session !== persistedSession;
        const identityMatched = Boolean(
          confirm.evidence &&
          confirm.evidence.schoolId === first.evidence.schoolId &&
          confirm.evidence.source === first.evidence.source &&
          confirm.evidence.issuer === first.evidence.issuer &&
          confirm.evidence.subject === first.evidence.subject,
        );
        // TronClass issues a new covering session on each /api/profile. Confirm
        // still has to name the same subject on a pinned JSON profile; persist
        // the newest cookie so later LMS calls use the current session.
        const confirmPinnedJson = confirm.profileUrlPinned && confirm.jsonContentType;
        if (!confirm.evidence || !identityMatched || !confirmPinnedJson) {
          logCampusLoginFailure({
            code: 'IDENTITY_EVIDENCE_UNAVAILABLE',
            stage: 'verify',
            ...campusIdentityEvidenceLogFields(confirm.inspection),
            sessionCookieCount: confirm.sessionCookieCount,
            jsonContentType: confirm.jsonContentType,
            profileUrlPinned: confirm.profileUrlPinned,
            sessionRotated: true,
            identityMatched,
            sessionRotatedAgain,
          });
          return null;
        }
        if (sessionRotatedAgain) {
          logCampusLoginInfo({
            stage: 'verify',
            sessionCookieCount: confirm.sessionCookieCount,
            jsonContentType: confirm.jsonContentType,
            profileUrlPinned: confirm.profileUrlPinned,
            sessionRotated: true,
            identityMatched: true,
            sessionRotatedAgain: true,
          });
        }
        return {
          cookies: confirmPage.cookies,
          userId: Number(confirm.evidence.subject),
          userName: displayNameFrom(confirm.profileData!, account),
          role: '', // LMS profile evidence does not establish school membership or any role.
          identityEvidence: confirm.evidence,
          ...profileUserNoField(confirm.profileData),
        };
      }
      return {
        cookies: profilePage.cookies,
        userId: Number(first.evidence.subject),
        userName: displayNameFrom(first.profileData!, account),
        role: '', // LMS profile evidence does not establish school membership or any role.
        identityEvidence: first.evidence,
        ...profileUserNoField(first.profileData),
      };
    }
    // Who signed in is TronClass's own profile id for this fresh session, never
    // a comparison between the typed account and profile fields.
    // The login response is never identity evidence; only the profile names the person.
    const profileUser = readTronClassUserId(profileData);
    if (profileData && profileUser.id !== null) {
      return {
        // The authenticated profile response may rotate the session or issue
        // the XSRF token needed by later LMS requests. Keep that latest jar.
        cookies: profilePage.cookies,
        userId: profileUser.id,
        userName: displayNameFrom(profileData, account),
        role: roleFrom(profileData),
      };
    }
    return null;
  }

    return null;
  }

  async function loginStudentPage(
    studentId: string, password: string,
    options: StudentLoginOptions & { signal?: AbortSignal } = {},
    timetableLogin = false,
  ): Promise<{ login: StudentCampusLogin; page: SentPage }> {
    const student = { route: 'student' as const };
    const started = Date.now();
    const budget = options.timeoutMs ?? STUDENT_LOGIN_TOTAL_TIMEOUT_MS;
    const hopCap = options.hopTimeoutMs ?? timeoutMs;
    const leftover = () => budget - (Date.now() - started);
    const deadlineError = (stage: CampusLoginStage) =>
      new PuCampusError('timeout', '學校系統無回應', {
        ...student,
        stage,
        code: 'DEADLINE',
      });

    async function sendWithinBudget(
      url: string,
      init: RequestInit & {
        cookies?: CookieJar;
        confineOrigin?: string;
      },
      stage: CampusLoginStage,
      retry: boolean,
    ): Promise<SentPage> {
      const attempts = retry && !timetableLogin ? MAX_TRANSIENT_HOP_RETRIES + 1 : 1;
      let lastError: unknown;
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        const leftoverMs = leftover();
        if (leftoverMs <= 0) throw deadlineError(stage);
        try {
          return await send(url, {
            ...init,
            timeoutMs: studentLoginHopTimeoutMs(hopCap, leftoverMs),
            context: { ...student, stage },
            confineOrigin: init.confineOrigin,
            ...(options.signal ? { signal: options.signal } : {}),
            ...(options.coursePage === true ? { loginCourseRead: true } : {}),
            ...(timetableLogin ? {
              timetableLogin: true, deadline: started + budget,
            } : {}),
          });
        } catch (error) {
          lastError = error;
          if (timetableLogin && (options.signal?.aborted ||
            (error instanceof PuCampusError && error.code === 'DEADLINE'))) throw error;
          if (!retry || !isTransientCampusError(error) || attempt === attempts - 1) {
            throw error;
          }
        }
      }
      throw lastError;
    }

    async function followWithinBudget(
      url: string,
      cookies: CookieJar,
      hops: number,
      stage: CampusLoginStage,
    ): Promise<SentPage> {
      let current = url;
      let jar = cookies;
      let page = await sendWithinBudget(
        current,
        { cookies: jar, confineOrigin: portalOrigin },
        stage,
        true,
      );
      let remainingHops = hops;
      while ((page.status === 301 || page.status === 302) && page.location && remainingHops > 0) {
        current = page.location;
        jar = page.cookies;
        page = await sendWithinBudget(
          current,
          { cookies: jar, confineOrigin: portalOrigin },
          stage,
          true,
        );
        remainingHops -= 1;
      }
      return page;
    }

    try {
      const warmup = await sendWithinBudget(
        `${portalOrigin}/`,
        { confineOrigin: portalOrigin },
        'home',
        true,
      );
      if (isClosedPage(warmup.html)) {
        throw new PuCampusError('closed', '尚未開放', { ...student, stage: 'home' });
      }
      const body = `uid=${encodeURIComponent(studentId)}&upassword=${encodeURIComponent(password)}&en_flag=zh`;
      const posted = await sendWithinBudget(
        `${portalOrigin}/index_check.php`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body,
          cookies: warmup.cookies,
          confineOrigin: portalOrigin,
        },
        'submit',
        false,
      );
      if (isClosedPage(posted.html)) {
        throw new PuCampusError('closed', '尚未開放', { ...student, stage: 'submit' });
      }
      if (isCredentialPage(posted.html)) {
        throw new PuCampusError('credentials', '學號或密碼錯誤', {
          ...student, stage: 'submit', ...(timetableLogin ? { code: 'credentials' } : {}),
        });
      }
      if (posted.status !== 200 && posted.status !== 302) {
        throw new PuCampusError('unavailable', '學校系統無回應', { ...student, stage: 'submit' });
      }
      const redirected =
        posted.status === 302 && posted.location
          ? await followWithinBudget(posted.location, posted.cookies, 3, 'redirect')
          : posted;
      const verify = timetableLogin && redirected.status === 200 &&
        redirected.url === `${portalOrigin}/stu_query/query_course.html`
        ? redirected
        : await followWithinBudget(
          `${portalOrigin}/stu_query/query_course.html`, redirected.cookies, 3, 'verify',
        );
      if (isClosedPage(verify.html)) {
        throw new PuCampusError('closed', '尚未開放', { ...student, stage: 'verify' });
      }
      if (timetableLogin && verify.status !== 200) {
        throw new PuCampusError('unavailable', '學校系統無回應', { ...student, stage: 'verify' });
      }
      if (!timetableLogin && (verify.status !== 200 || !hasStudentContext(verify.html))) {
        throw new PuCampusError('credentials', '學號或密碼錯誤', { ...student, stage: 'verify' });
      }
      const nameMatch =
        verify.html.match(/姓名\(Student Name\)[：:]\s*([^\s<]+)/) ||
        verify.html.match(/([^\s<]+)同學您好/);
      return {
        page: verify,
        login: {
          cookies: verify.cookies,
          studentId: studentNumberOnPage(verify, portalOrigin),
          ...(!timetableLogin ? {
            studentName: nameMatch?.[1],
            studentClass: verify.html.match(/班級\(Class\)[：:]\s*([^\s<]+)/)?.[1],
            ...(options.coursePage ? { coursePage: verify.html } : {}),
          } : {}),
        },
      };
    } catch (error) {
      throw classifyCampusFailure(error, student);
    }
  }

  return {
    async loginStudent(studentId, password, options = {}) {
      return (await loginStudentPage(studentId, password, options)).login;
    },

    async loginStudentTimetable(account, password, options) {
      const expected = canonicalizePuStudentId(options.expectedStudentId);
      if (!expected || canonicalizePuStudentId(account) !== expected) {
        throw new PuCampusError('unverified', 'E校園帳號與目前登入帳號不符。', { code: 'identity-mismatch' });
      }
      const { login, page } = await loginStudentPage(account, password, options, true);
      const timetable = parsePuTimetableDocument(page.html, { expectedStudentId: expected });
      if (!timetable.success) {
        const kind = timetable.code === 'identity-mismatch' || timetable.code === 'session-expired'
          ? 'unverified' : 'unavailable';
        throw new PuCampusError(kind, timetable.error, { code: timetable.code });
      }
      if (options.signal?.aborted) throw new PuCampusError('unavailable', '學校登入已取消', { code: 'CANCELLED' });
      return { cookies: login.cookies, timetable };
    },

    async fetchStudentInfo(cookies) {
      try {
        const page = await getFollow(`${portalOrigin}/stu_query/query_course.html`, cookies, 3, {
          route: 'student',
          stage: 'verify',
        });
        if (isClosedPage(page.html)) {
          throw new PuCampusError('closed', '尚未開放', { route: 'student', stage: 'verify' });
        }
        if (!hasStudentContext(page.html)) {
          return {};
        }
        return {
          studentId: studentNumberOnPage(page, portalOrigin) ?? null,
          name: page.html.match(/姓名\(Student Name\)[：:]\s*([^\s<]+)/)?.[1] ?? null,
          class: page.html.match(/班級\(Class\)[：:]\s*([^\s<]+)/)?.[1] ?? null,
        };
      } catch (error) {
        throw classifyCampusFailure(error);
      }
    },

    async loginTronClass(account, password, options = {}) {
      const started = Date.now();
      // Keep the original student-only contract when both options are supplied.
      const identityEvidence = options.requireStudentIdentityEvidence === true ? 'student'
        : options.requireCampusIdentityEvidence === true ? 'campus' : null;
      const strict = identityEvidence !== null;
      const strictCookies: StrictTronClassCookies | undefined = strict ? new Map() : undefined;
      const budget = strict ? options.timeoutMs ?? DEFAULT_TIMEOUT_MS : options.timeoutMs;
      const deadline = budget === undefined ? undefined : started + budget;
      const hopCap = options.hopTimeoutMs ?? timeoutMs;
      const leftover = () => (budget == null ? hopCap : budget - (Date.now() - started));
      const route = options.route || 'teacher';
      const remaining = (stage: CampusLoginStage) => {
        if (options.signal?.aborted) {
          throw new PuCampusError('unavailable', '學校登入已取消', { route, stage, code: 'CANCELLED' });
        }
        const available = leftover();
        if (available <= 0) {
          throw new PuCampusError('timeout', '學校系統無回應', { route, stage, code: 'DEADLINE' });
        }
        return Math.min(hopCap, available);
      };
      try {
        if (strict && (!loginSchool || typeof account !== 'string' || account.length > 128 ||
            (identityEvidence === 'student'
              ? loginSchool.schoolId !== 'pu' || route !== 'student' || !canonicalizePuStudentId(account)
              : !normalizeTronClassLoginAccount(account)) || typeof password !== 'string' || !password ||
            password.length > 1024 || typeof budget !== 'number' || !Number.isSafeInteger(budget) ||
            budget <= 0 || budget > 60_000 || !Number.isSafeInteger(hopCap) || hopCap <= 0)) {
          throw new PuCampusError('unverified', '目前無法驗證校園帳號', { route, stage: 'verify', code: 'IDENTITY_EVIDENCE_UNAVAILABLE' });
        }
        const posted = await send(`${lmsOrigin}/api/login`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ user_name: account, password }),
          timeoutMs: remaining('submit'),
          deadline,
          signal: options.signal,
          context: { route, stage: 'submit' },
          initialTronClassLogin: true,
          strictCookies,
        });
        if (posted.status === 200 && isCredentialPage(posted.html)) {
          throw new PuCampusError('credentials', '學號或密碼錯誤', { route, stage: 'submit' });
        }
        if (posted.status === 200 && sessionCookieValue(posted.cookies)) {
          if (strict && leftover() <= 0) throw new PuCampusError('timeout', '學校系統無回應', {
            route, stage: 'verify', code: 'DEADLINE',
          });
          const session = await readTronClassProfile(
            posted.cookies,
            account,
            route,
            remaining('verify'),
            'credentials',
            deadline,
            options.signal,
            identityEvidence,
            strictCookies,
          );
          if (session) { remaining('verify'); return session; }
          throw new PuCampusError('unverified', strict ? '目前無法驗證校園帳號' : '暫時無法驗證老師身分', {
            route, stage: 'verify', ...(strict ? { code: 'IDENTITY_EVIDENCE_UNAVAILABLE' } : {}),
          });
        }
        // Student identity evidence stays native-only. Campus login follows the
        // working workspace path: PU native /api/login currently answers 400,
        // so continue through identity CAS with a fresh LMS cookie jar. Native
        // 401/403/429 are refusals, not a disabled API, so they do not resubmit
        // the password to CAS. HTML from CAS is still not campus identity
        // evidence; campus callers must read /api/profile after CAS. A native
        // 200 without a usable session is not treated as "API disabled".
        if (identityEvidence === 'student' || (strict && posted.status === 200)) {
          throw new PuCampusError('unverified', '目前無法驗證校園帳號', {
            route, stage: 'verify', code: 'IDENTITY_EVIDENCE_UNAVAILABLE',
          });
        }
        if (identityEvidence === 'campus' && (posted.status === 401 || posted.status === 403)) {
          throw new PuCampusError('unverified', '目前無法驗證校園帳號', {
            route, stage: 'verify', code: 'IDENTITY_EVIDENCE_UNAVAILABLE',
          });
        }
        if (identityEvidence === 'campus' && posted.status === 429) {
          throw new PuCampusError('unavailable', '學校系統無回應', {
            route, stage: 'submit', code: 'HTTP_429',
          });
        }
        const nativeFallback = new PuCampusError('unavailable', '學校系統無回應', {
          route,
          stage: 'submit',
          code: `HTTP_${posted.status}`,
        });

        if (leftover() < CAS_MIN_REMAINING_MS) {
          throw nativeFallback;
        }

        const cookiesByOrigin = new Map<string, CookieJar>();
        const campusLmsCookies: StrictTronClassCookies | undefined =
          identityEvidence === 'campus' ? new Map() : undefined;
        const loginPage = await followLms(`${lmsOrigin}/login?next=/user/index`, {
          cookiesByOrigin,
          headers: { Accept: 'text/html' },
          hops: 5,
          timeoutMs: remaining('redirect'),
          deadline,
          signal: options.signal,
          context: { route, stage: 'redirect' },
          strictCookies: campusLmsCookies,
        });
        if (loginPage.status !== 200) {
          throw nativeFallback || new PuCampusError('unavailable', '學校系統無回應', {
            route,
            stage: 'redirect',
            code: `HTTP_${loginPage.status}`,
          });
        }
        const form = extractCasLoginForm(loginPage.html, loginPage.url);
        if (!form) {
          throw nativeFallback || new PuCampusError('unavailable', '學校系統無回應', {
            route,
            stage: 'redirect',
          });
        }
        const formData = new URLSearchParams({
          ...form.hiddenFields,
          username: account,
          password,
          login: '',
        }).toString();
        const postedCas = await postCasCredentials(form.action, {
          body: formData,
          cookiesByOrigin,
          headers: {
            Accept: 'text/html',
            'Content-Type': 'application/x-www-form-urlencoded',
            Referer: `${identityOrigin}/`,
          },
          hops: 8,
          timeoutMs: remaining('submit'),
          deadline,
          signal: options.signal,
          context: { route, stage: 'submit' },
          strictCookies: campusLmsCookies,
        });
        if (isCredentialPage(postedCas.html)) {
          throw new PuCampusError('credentials', '學號或密碼錯誤', { route, stage: 'submit' });
        }
        const indexPage =
          postedCas.status === 200 && isTronClassUserIndexUrl(postedCas.url)
            ? postedCas
            : await followLms(`${lmsOrigin}/user/index`, {
                cookiesByOrigin,
                headers: { Accept: 'text/html' },
                hops: 3,
                timeoutMs: remaining('verify'),
                deadline,
                signal: options.signal,
                context: { route, stage: 'verify' },
                strictCookies: campusLmsCookies,
              });
        if (isCredentialPage(indexPage.html)) {
          throw new PuCampusError('credentials', '學號或密碼錯誤', { route, stage: 'verify' });
        }
        if (isCasLoginBounce(indexPage.html, identityOrigin, loginSchool?.realm ?? 'pu')) {
          throw new PuCampusError('unavailable', '學校系統無回應', { route, stage: 'verify' });
        }
        const lmsCookies = cookiesByOrigin.get(new URL(lmsOrigin).origin) ?? {};
        const casSession =
          isTronClassUserIndexUrl(indexPage.url) && Object.keys(lmsCookies).length > 0
            ? {
                cookies: lmsCookies,
                userId: parseTronClassUserIdFromHtml(indexPage.html),
                userName: parseTronClassUserNameFromHtml(indexPage.html, account),
                role: route === 'student' ? 'student' : '',
              }
            : null;
        if (identityEvidence === 'campus') {
          const verified = await readTronClassProfile(
            {},
            account,
            route,
            remaining('verify'),
            'missing',
            deadline,
            options.signal,
            identityEvidence,
            campusLmsCookies,
          );
          if (verified) { remaining('verify'); return verified; }
          throw new PuCampusError('unverified', '目前無法驗證校園帳號', {
            route, stage: 'verify', code: 'IDENTITY_EVIDENCE_UNAVAILABLE',
          });
        }
        const profileWait = leftover();
        if (profileWait >= LMS_PROFILE_MIN_REMAINING_MS) {
          try {
            const verified = await readTronClassProfile(
              lmsCookies,
              account,
              route,
              Math.min(LMS_PROFILE_TIMEOUT_MS, profileWait),
              'missing',
              deadline,
              options.signal,
            );
            if (verified) { remaining('verify'); return verified; }
          } catch (error) {
            const timedOut = error instanceof PuCampusError && error.kind === 'timeout';
            if (!timedOut || !casSession) throw error;
          }
        }
        if (casSession) {
          remaining('verify');
          return casSession;
        }
        throw new PuCampusError('unverified', '暫時無法驗證老師身分', { route, stage: 'verify' });
      } catch (error) {
        throw classifyCampusFailure(error, { route });
      }
    },

    async fetchTronClassCourses(session) {
      try {
        const posted = await send(`${lmsOrigin}/api/my-courses`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ conditions: { status: ['ongoing'] }, page: 1, page_size: 50 }),
          cookies: session.cookies,
        });
        if (posted.status !== 200) return [];
        const data =
          posted.json && typeof posted.json === 'object'
            ? (posted.json as { courses?: unknown })
            : {};
        const courses = Array.isArray(data.courses) ? data.courses : [];
        return courses.map((item) => {
          const row = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
          const people = Array.isArray(row.teachers)
            ? row.teachers
            : Array.isArray(row.instructors)
              ? row.instructors
              : [];
          return {
            name: String(row.name || '').trim(),
            role: String(row.role ?? row.enroll_role ?? 'student').toLowerCase(),
            teachers: people.map((person) => {
              const teacher =
                person && typeof person === 'object' ? (person as Record<string, unknown>) : {};
              return { name: typeof teacher.name === 'string' ? teacher.name : undefined };
            }),
          };
        });
      } catch (error) {
        throw classifyCampusFailure(error);
      }
    },
  };
}
