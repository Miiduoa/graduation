import 'server-only';
import { createPrivateKey, sign, type KeyObject } from 'node:crypto';
import { NuniError, parseNuniPrincipal } from '@campus/shared/src/nuni';
import {
  apiOrigin, fetchJson, HANDLE, nuniEnabled, publicOrigin, type PlatformSession,
} from '../nuni/server';
import { isTronClassIntegrationEnabled } from '../tronClassIntegrationEnabled';
import { createPuCampusGateway, PuCampusError, type PuCampusGateway, type TronClassSession } from './puCampusClient';
import { normalizeTronClassLoginAccount, type TronClassLoginSchool } from '@campus/shared/src/tronClassLoginSchools';
import { createTronClassBindingService, type TronClassBindingService } from './tronClassBinding';
import { enabledTronClassLoginSchool, enabledTronClassLoginSchools } from './tronClassLoginSchoolPolicy';
import { logCampusLoginFailure } from './campusLoginLog';
import { getFirebaseAdmin } from './firebaseAdmin';
import { requireRateLimitSalt } from './loginRateLimit';
import { decodePuTimetableLoginReceipt, type PuTimetableLoginReceipt } from '../puTimetable';
import type { EcampusLoginCourseRead, EcampusLoginCourseResult } from './ecampusLoginCourseTimes';
import type { createPuTimetableLoginHandoff } from './puTimetableLoginHandoff';
import { canonicalizePuStudentId } from './puIdentity';

const ASSERTION_ISSUER = 'https://nuni.tw';
const ASSERTION_AUDIENCE = 'nuni-platform-campus-login';
const MAX_ASSERTION_SECONDS = 60;
const MAX_SESSION_SECONDS = 86_400;
const MAX_PENDING_SESSION_SECONDS = 180;
const MAX_FLOW_MS = 60_000;
const CLEANUP_TIMEOUT_MS = 3_000;
const DELIVERY_TIMEOUT_MS = 10_000;
const ACCOUNT_ID = /^pa_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const RANDOM = /^[A-Za-z0-9_-]{43}$/;

export type TronClassCampusLoginCapability = {
  available: boolean;
  /** 開放用 TronClass 帳號登入的學校代號。 */
  schoolIds: readonly string[];
  provider: 'tronclass';
};

export type TronClassCampusSignInInput = {
  /** 學校清單上、而且伺服器有開放的學校。 */
  schoolId: string;
  account: string;
  password: string;
  consent: true;
  mode: 'sign-in' | 'link-existing';
};

export type TronClassCampusSignInContext = {
  signal?: AbortSignal;
  /** Read and verified by the same-origin BFF, never supplied in request JSON. */
  existingSession?: PlatformSession;
  /**
   * 靜宜的網頁登入：TronClass 登入成功後，用同一組帳密讀一次 E校園課表的上課時間。
   * 讀不到不影響登入；不保存密碼，結果只交給綁定同一校園身分的課表服務。
   */
  readCourseTimes?: boolean;
};

type LmsResult = { status: 'connected'; revision: string } | {
  status: 'needs-connection';
  reason: 'TRONCLASS_ACCOUNT_CONFLICT' | 'TRONCLASS_BINDING_CHANGED' | 'TRONCLASS_CONNECTION_UNAVAILABLE';
};

/** Server-only: the route seals session in the existing HttpOnly platform cookie. */
export type TronClassCampusSignInResult = {
  session: PlatformSession;
  platformAccountId: string;
  created: boolean;
  lms: LmsResult;
  /** Opaque receipt only; the authenticated school-session bridge must finish before the timetable can be claimed. */
  timetableLogin?: PuTimetableLoginReceipt;
};

type Configuration = { privateKey: KeyObject; keyId: string };
type Transaction = { transactionId: string; nonce: string; expiresAt: number };
type PlatformPath = 'campus-login/start' | 'campus-login/complete' | 'campus-login/cancel' |
  'campus-login/deliver' | 'sessions/current' | 'logout';
type PlatformRequest = (
  path: PlatformPath,
  input: Record<string, unknown> | undefined,
  session: PlatformSession | undefined,
  signal: AbortSignal,
) => Promise<unknown>;
type Binding = Pick<TronClassBindingService, 'getStatus' | 'connect' | 'requireSchoolBinding' | 'disconnect'>;

export type TronClassCampusSignInDependencies = {
  /** 測試用；沒給時依學校建立該校的 TronClass 登入。 */
  login?: PuCampusGateway['loginTronClass'];
  request?: PlatformRequest;
  /** A private authenticated session is handed only to the existing encrypted binding service. */
  createBinding?: (login: PuCampusGateway['loginTronClass']) => Binding;
  /** 測試用；沒給時用 E校園登入讀課表。 */
  readCourseTimes?: EcampusLoginCourseRead;
  writeTimetableLogin?: (input: Parameters<typeof createPuTimetableLoginHandoff>[0]) => Promise<PuTimetableLoginReceipt>;
  now?: () => number;
};

function plainRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null ? value as Record<string, unknown> : null;
}

function invalidResponse(): never { throw new NuniError(502, 'CAMPUS_LOGIN_INVALID_RESPONSE'); }
function cancelled(): NuniError { return new NuniError(499, 'CAMPUS_LOGIN_CANCELLED'); }

async function readConfiguration(): Promise<Configuration | null> {
  if (!nuniEnabled() || process.env.NUNI_CAMPUS_LOGIN_ENABLED !== 'true' ||
      !isTronClassIntegrationEnabled() || process.env.TRONCLASS_RETENTION_ENABLED !== 'true') return null;
  try {
    publicOrigin();
    apiOrigin();
    const sessionSecret = process.env.BFF_SESSION_SECRET?.trim();
    const bindingSecret = (process.env.TRONCLASS_SESSION_SECRET ?? process.env.BFF_SESSION_SECRET)?.trim();
    const keyId = process.env.NUNI_CAMPUS_LOGIN_ASSERTION_KEY_ID;
    const pem = process.env.NUNI_CAMPUS_LOGIN_ASSERTION_PRIVATE_KEY;
    if (!sessionSecret || sessionSecret.length < 32 || !bindingSecret || bindingSecret.length < 32 ||
        !keyId || !/^[A-Za-z0-9_-]{1,64}$/.test(keyId) || !pem || pem.length > 8192) return null;
    const privateKey = createPrivateKey(pem);
    if (privateKey.type !== 'private' || privateKey.asymmetricKeyType !== 'ed25519') return null;
    requireRateLimitSalt();
    // Initialization validates the configured project/credential; rate-limit and
    // one-time handoff transactions still fail closed on any later store failure.
    const admin = await getFirebaseAdmin();
    if (!admin?.db) return null;
    const [retention, closure, scheduler] = await Promise.all([
      import('./tronClassRetentionScheduler'), import('./tronClassPlatformClosure'),
      import('./tronClassPlatformClosureScheduler'),
    ]);
    if (!retention.isTronClassRetentionSchedulerReady() || !closure.readTronClassPlatformClosureConfig() ||
        !scheduler.isTronClassPlatformClosureSchedulerReady()) return null;
    return { privateKey, keyId };
  } catch { return null; }
}

/** Public readiness contains no secrets and performs no school or platform API request. */
export async function getTronClassCampusLoginCapability(): Promise<TronClassCampusLoginCapability> {
  return {
    available: (await readConfiguration()) !== null,
    schoolIds: enabledTronClassLoginSchools().map(school => school.schoolId),
    provider: 'tronclass',
  };
}

function checkedInput(value: TronClassCampusSignInInput, context: TronClassCampusSignInContext, now: number) {
  const input = plainRecord(value);
  const school = input ? enabledTronClassLoginSchool(input.schoolId) : null;
  if (!input || Object.keys(input).some(key => !['schoolId', 'account', 'password', 'consent', 'mode'].includes(key)) ||
      !school || typeof input.account !== 'string' || input.account.length > 100 ||
      !normalizeTronClassLoginAccount(input.account) || typeof input.password !== 'string' ||
      !input.password || input.password.length > 1024 || typeof input.mode !== 'string' ||
      !['sign-in', 'link-existing'].includes(input.mode)) {
    throw new NuniError(422, 'CAMPUS_LOGIN_INPUT_INVALID');
  }
  if (input.consent !== true) throw new NuniError(403, 'CAMPUS_LOGIN_CONSENT_REQUIRED');
  const existing = context.existingSession;
  if ((input.mode === 'sign-in' && existing !== undefined) || (input.mode === 'link-existing' &&
      (!existing || !HANDLE.test(existing.sessionHandle) || !Number.isSafeInteger(existing.expiresAt) ||
        existing.expiresAt <= now || existing.pendingLogout))) {
    throw new NuniError(401, 'CAMPUS_LOGIN_REAUTH_REQUIRED');
  }
  // 帳號只去掉前後空白、原樣送給 TronClass；不轉小寫、不拆解，因為每間學校的帳號格式都不同。
  return { school, account: normalizeTronClassLoginAccount(input.account)!, password: input.password,
    mode: input.mode as TronClassCampusSignInInput['mode'] };
}

function randomToken(value: unknown): value is string {
  return typeof value === 'string' && RANDOM.test(value) && Buffer.from(value, 'base64url').toString('base64url') === value;
}

function checkedTransaction(value: unknown, now: number): Transaction {
  const item = plainRecord(value);
  if (!item || Object.keys(item).some(key => !['transactionId', 'nonce', 'expiresInSeconds'].includes(key)) ||
      typeof item.transactionId !== 'string' || !item.transactionId.startsWith('cl_') ||
      !randomToken(item.transactionId.slice(3)) || !randomToken(item.nonce) ||
      typeof item.expiresInSeconds !== 'number' || !Number.isSafeInteger(item.expiresInSeconds) ||
      item.expiresInSeconds <= 0 || item.expiresInSeconds > 300) return invalidResponse();
  return { transactionId: item.transactionId, nonce: item.nonce, expiresAt: now + item.expiresInSeconds * 1000 };
}

function checkedSession(value: unknown, now: number) {
  const item = plainRecord(value);
  if (!item || Object.keys(item).some(key => !['sessionHandle', 'expiresInSeconds', 'platformAccountId', 'created'].includes(key)) ||
      typeof item.sessionHandle !== 'string' || !HANDLE.test(item.sessionHandle) ||
      !randomToken(item.sessionHandle.slice(3)) || typeof item.expiresInSeconds !== 'number' ||
      !Number.isSafeInteger(item.expiresInSeconds) || item.expiresInSeconds <= 0 || item.expiresInSeconds > MAX_SESSION_SECONDS ||
      typeof item.platformAccountId !== 'string' || !ACCOUNT_ID.test(item.platformAccountId) ||
      typeof item.created !== 'boolean') return invalidResponse();
  return { session: { sessionHandle: item.sessionHandle, expiresAt: now + item.expiresInSeconds * 1000 },
    platformAccountId: item.platformAccountId, created: item.created, expiresInSeconds: item.expiresInSeconds };
}

function checkedSchoolSession(session: TronClassSession, school: TronClassLoginSchool): TronClassSession {
  const evidence = plainRecord(session?.identityEvidence);
  const cookies = plainRecord(session?.cookies);
  const hasId = Number.isSafeInteger(session?.userId) && session.userId! > 0;
  const sessionCookieCount = cookies
    ? Object.keys(cookies).filter(key => key.toLowerCase() === 'session').length : 0;
  const evidencePresent = evidence !== null;
  const loginMatched = evidencePresent && evidence.schoolId === school.schoolId &&
    evidence.source === 'authenticated-profile' && evidence.issuer === school.lmsOrigin &&
    hasId && evidence.subject === String(session.userId);
  if (!evidence || Object.keys(evidence).some(key => !['schoolId', 'source', 'issuer', 'subject'].includes(key)) ||
      !loginMatched || session.role !== '' || !cookies || sessionCookieCount !== 1 ||
      typeof cookies.session !== 'string' || cookies.session.length > 32768 || !/^[\x21-\x3a\x3c-\x7e]+$/u.test(cookies.session)) {
    logCampusLoginFailure({
      code: 'CAMPUS_SCHOOL_IDENTITY_UNVERIFIED',
      stage: 'checkedSchoolSession',
      hasId,
      loginFieldPresent: evidencePresent,
      loginMatched,
      sessionCookieCount,
    });
    throw new NuniError(502, 'CAMPUS_SCHOOL_IDENTITY_UNVERIFIED');
  }
  return session;
}

function assertion(
  config: Configuration, transaction: Transaction, session: TronClassSession, school: TronClassLoginSchool, now: number,
): string {
  if (transaction.expiresAt <= now) throw new NuniError(401, 'CAMPUS_LOGIN_REAUTH_REQUIRED');
  const iat = Math.floor(now / 1000);
  const header = Buffer.from(JSON.stringify({ alg: 'EdDSA', typ: 'JWT', kid: config.keyId })).toString('base64url');
  const claims = Buffer.from(JSON.stringify({
    iss: ASSERTION_ISSUER, aud: ASSERTION_AUDIENCE, sub: session.identityEvidence!.subject,
    schoolId: school.schoolId, sourceIssuer: school.lmsOrigin, source: 'authenticated-profile',
    jti: transaction.transactionId, nonce: transaction.nonce, iat,
    exp: Math.min(iat + MAX_ASSERTION_SECONDS, Math.floor(transaction.expiresAt / 1000)),
  })).toString('base64url');
  const content = `${header}.${claims}`;
  return `${content}.${sign(null, Buffer.from(content), config.privateKey).toString('base64url')}`;
}

const defaultRequest: PlatformRequest = (path, input, session, signal) => fetchJson(
  `${apiOrigin()}/v1/auth/platform/${path}`,
  { method: input === undefined ? 'GET' : 'POST', headers: {
    Accept: 'application/json', ...(input === undefined ? {} : { 'Content-Type': 'application/json' }),
    ...(session ? { Authorization: `Platform ${session.sessionHandle}` } : {}),
  }, ...(input === undefined ? {} : { body: JSON.stringify(input) }), signal },
  8192,
  // Start/complete/cancel are single-use operations. Never retry an unknown result.
  { retry: false },
);

/** Credentials remain in this request only. No user/profile, school membership or role document is written. */
export function createTronClassCampusSignIn(dependencies: TronClassCampusSignInDependencies = {}) {
  const now = dependencies.now ?? Date.now;
  const request = dependencies.request ?? defaultRequest;
  return async (value: TronClassCampusSignInInput, context: TronClassCampusSignInContext = {}): Promise<TronClassCampusSignInResult> => {
    if (context.signal?.aborted) throw cancelled();
    const input = checkedInput(value, context, now());
    const config = await readConfiguration();
    if (!config) throw new NuniError(503, 'CAMPUS_LOGIN_DISABLED');
    const controller = new AbortController();
    const abort = () => controller.abort();
    context.signal?.addEventListener('abort', abort, { once: true });
    if (context.signal?.aborted) controller.abort();
    const timer = setTimeout(abort, MAX_FLOW_MS);
    const signal = controller.signal;
    const check = () => { if (signal.aborted) throw cancelled(); };
    const wait = async <T>(work: () => Promise<T>): Promise<T> => {
      check();
      let rejectCancellation!: (error: NuniError) => void;
      const cancellation = new Promise<never>((_, reject) => { rejectCancellation = reject; });
      const stop = () => rejectCancellation(cancelled());
      signal.addEventListener('abort', stop, { once: true });
      try { return await Promise.race([Promise.resolve().then(() => { check(); return work(); }), cancellation]); }
      finally { signal.removeEventListener('abort', stop); }
    };
    const existing = input.mode === 'link-existing' ? context.existingSession : undefined;
    let transaction: Transaction | undefined;
    let issued: ReturnType<typeof checkedSession> | undefined;
    let binding: Binding | undefined;
    let bound: { ownerKey: string; revision: string } | undefined;
    let finished = false;
    let abandoned = false;
    const cleanupTasks = new Map<string, Promise<void>>();
    const cleanup = (key: string, path: 'campus-login/cancel' | 'logout', body: Record<string, unknown>, session?: PlatformSession) => {
      const previous = cleanupTasks.get(key);
      if (previous) return previous;
      const cleanupController = new AbortController();
      const timeout = setTimeout(() => cleanupController.abort(), CLEANUP_TIMEOUT_MS);
      const operation = Promise.race([
        Promise.resolve().then(() => request(path, body, session, cleanupController.signal)),
        new Promise<void>(resolve => cleanupController.signal.addEventListener('abort', () => resolve(), { once: true })),
      ]).then(() => {}, () => {}).finally(() => clearTimeout(timeout));
      cleanupTasks.set(key, operation);
      return operation;
    };
    const cancelTransaction = (current: Transaction) => cleanup(current.transactionId, 'campus-login/cancel', {
      transactionId: current.transactionId, nonce: current.nonce,
    }, existing);
    const revokeIssued = (current: ReturnType<typeof checkedSession>) => existing
      ? Promise.resolve() : cleanup(current.session.sessionHandle, 'logout', {}, current.session);
    const discardBinding = async (current: { ownerKey: string; revision: string }, service: Binding) => {
      let deadline: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([
          service.disconnect(current.ownerKey, current.revision).catch(() => {}),
          new Promise<void>(resolve => { deadline = setTimeout(resolve, CLEANUP_TIMEOUT_MS); }),
        ]);
      } finally { clearTimeout(deadline); }
    };
    try {
      let existingAccountId: string | undefined;
      if (existing) {
        existingAccountId = parseNuniPrincipal(await wait(() => request('sessions/current', undefined, existing, signal))).platformAccountId;
        check();
      }
      transaction = await wait(async () => {
        let response: unknown;
        try { response = await request('campus-login/start', {}, existing, signal); }
        catch (error) {
          if (error instanceof NuniError && error.status === 404) throw new NuniError(503, 'CAMPUS_LOGIN_DISABLED');
          throw error;
        }
        const result = checkedTransaction(response, now());
        if (abandoned || signal.aborted) await cancelTransaction(result);
        return result;
      });
      check();
      const login = dependencies.login ?? createPuCampusGateway({ school: input.school }).loginTronClass;
      let source: TronClassSession;
      try {
        // 不從輸入的帳號猜學生或老師；身分和角色都等 TronClass 登入後回傳。
        source = checkedSchoolSession(await wait(() => login(input.account, input.password, {
          requireCampusIdentityEvidence: true, timeoutMs: 25_000, hopTimeoutMs: 10_000, signal,
        })), input.school);
      } catch (error) {
        check();
        if (error instanceof PuCampusError) {
          if (error.kind === 'credentials') {
            logCampusLoginFailure({ code: 'CAMPUS_LOGIN_INVALID_CREDENTIALS', stage: error.stage || 'submit' });
            throw new NuniError(401, 'CAMPUS_LOGIN_INVALID_CREDENTIALS');
          }
          if (error.kind === 'unverified') {
            logCampusLoginFailure({
              code: 'CAMPUS_SCHOOL_IDENTITY_UNVERIFIED', stage: error.stage || 'verify',
            });
            throw new NuniError(502, 'CAMPUS_SCHOOL_IDENTITY_UNVERIFIED');
          }
          logCampusLoginFailure({ code: 'CAMPUS_SCHOOL_UNAVAILABLE', stage: error.stage || 'submit' });
          throw new NuniError(503, 'CAMPUS_SCHOOL_UNAVAILABLE');
        }
        if (error instanceof NuniError) throw error;
        logCampusLoginFailure({ code: 'CAMPUS_SCHOOL_UNAVAILABLE', stage: 'verify' });
        throw new NuniError(503, 'CAMPUS_SCHOOL_UNAVAILABLE');
      }
      check();
      // TronClass 已確認帳密，才用同一組帳密讀一次 E校園課表；和平台登入同時進行。
      // 失敗一律當作沒有時間，不擋登入。
      const profileUserNo = canonicalizePuStudentId(source.profileUserNo);
      const courseTimes: Promise<EcampusLoginCourseResult | null> | null =
        context.readCourseTimes === true && input.school.schoolId === 'pu' && profileUserNo
          ? Promise.resolve().then(async () => (dependencies.readCourseTimes ??
              (await import('./ecampusLoginCourseTimes')).readEcampusCourseTimesAtLogin)({
              account: input.account, password: input.password, profileUserNo, signal,
            })).catch(() => null)
          : null;
      const currentTransaction = transaction;
      const proof = assertion(config, currentTransaction, source, input.school, now());
      issued = await wait(async () => {
        const result = checkedSession(await request('campus-login/complete', {
          transactionId: currentTransaction.transactionId, nonce: currentTransaction.nonce, assertion: proof,
        }, existing, signal), now());
        if (abandoned || signal.aborted) await revokeIssued(result);
        return result;
      });
      check();
      // An older API may still mint a normal session before browser handoff.
      // Reject it and clean up the known handle; delivery is the only extension.
      if (!existing && issued.expiresInSeconds > MAX_PENDING_SESSION_SECONDS) return invalidResponse();
      if (existing && (issued.session.sessionHandle !== existing.sessionHandle || issued.created ||
          issued.platformAccountId !== existingAccountId)) return invalidResponse();
      const principal = parseNuniPrincipal(await wait(() => request('sessions/current', undefined, issued!.session, signal)));
      check();
      if (principal.platformAccountId !== issued.platformAccountId) return invalidResponse();
      const ownerKey = `platform:${principal.platformAccountId}`;
      // This callback can only reuse the authenticated result for this exact request.
      // It is not an HTTP import endpoint and never accepts a browser-supplied subject/cookie jar.
      const verifiedLogin: PuCampusGateway['loginTronClass'] = async (account, _password, options) => {
        check();
        if (options?.signal?.aborted || normalizeTronClassLoginAccount(account) !== input.account) {
          throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
        }
        return source;
      };
      binding = (dependencies.createBinding ?? (verified => createTronClassBindingService({ login: verified })))(verifiedLogin);
      let lms: LmsResult;
      try {
        const previous = await wait(() => binding!.getStatus(ownerKey));
        check();
        // 同一個人換一種帳號寫法（學號、帳號、信箱）登入時，只比對 TronClass 回傳的使用者編號，
        // 不比對輸入的帳號字串。不同的人仍由編號不符、平台帳號與學校身分的檢查擋下。
        if (previous.connected) {
          const current = await wait(() => binding!.requireSchoolBinding(ownerKey, previous.revision!));
          check();
          if (current.schoolId !== input.school.schoolId || current.userId !== source.userId) {
            throw new NuniError(409, 'TRONCLASS_ACCOUNT_CONFLICT');
          }
        }
        const connected = await wait(() => binding!.connect(ownerKey, {
          schoolId: input.school.schoolId, account: input.account, password: input.password,
          expectedRevision: previous.revision,
        }, signal));
        if (!connected.connected || !connected.revision) throw new NuniError(503, 'TRONCLASS_CONNECTION_UNAVAILABLE');
        bound = { ownerKey, revision: connected.revision };
        check();
        lms = { status: 'connected', revision: connected.revision };
      } catch (error) {
        check();
        if (error instanceof NuniError && ['SIGN_IN_REQUIRED', 'ACCOUNT_UNAVAILABLE'].includes(error.code)) throw error;
        const reason = error instanceof NuniError &&
          (error.code === 'TRONCLASS_ACCOUNT_CONFLICT' || error.code === 'TRONCLASS_BINDING_CHANGED')
          ? error.code : 'TRONCLASS_CONNECTION_UNAVAILABLE';
        lms = { status: 'needs-connection', reason };
      }
      check();
      const times = courseTimes ? await wait(() => courseTimes) : null;
      check();
      let timetableLogin: PuTimetableLoginReceipt | undefined;
      if (courseTimes && profileUserNo && lms.status === 'connected') {
        const bindingRevision = lms.revision;
        try {
          const verified = times && times.studentId === profileUserNo ? times : null;
          const hasGrades = verified?.historicalGrades !== undefined && verified?.historicalGradesFetchedAt !== undefined;
          // Server-only handoff input: the MYPU session travels with whichever optional read succeeded.
          const capture = verified ? {
            cookies: verified.cookies, timetable: verified.timetable, fetchedAt: verified.fetchedAt,
            ...(verified.officialCreditAudit ? { officialCreditAudit: verified.officialCreditAudit } : {}),
            ...(hasGrades ? { historicalGrades: verified.historicalGrades,
              historicalGradesFetchedAt: verified.historicalGradesFetchedAt } : {}),
            ...((verified.officialCreditAudit || hasGrades) && verified.mypuCookies
              ? { mypuCookies: verified.mypuCookies } : {}),
          } : null;
          const receipt = decodePuTimetableLoginReceipt(await wait(async () =>
            (dependencies.writeTimetableLogin ??
              (await import('./puTimetableLoginHandoff')).createPuTimetableLoginHandoff)({
              ownerKey, bindingRevision, studentId: profileUserNo, result: capture, signal,
            })));
          check();
          if (receipt?.accountId === principal.platformAccountId && receipt.bindingRevision === bindingRevision &&
              Date.parse(receipt.expiresAt) > now()) timetableLogin = receipt;
        } catch {
          // An optional timetable handoff never turns a successful platform login
          // into a failure. Cancellation still prevents returning that login.
          check();
        }
      }
      check();
      finished = true;
      return {
        session: existing ?? issued.session, platformAccountId: issued.platformAccountId, created: issued.created, lms,
        ...(timetableLogin ? { timetableLogin } : {}),
      };
    } catch (error) {
      abandoned = true;
      await Promise.allSettled([
        ...(transaction ? [cancelTransaction(transaction)] : []),
        ...(issued ? [revokeIssued(issued)] : []),
        ...(bound && binding ? [discardBinding(bound, binding)] : []),
      ]);
      if (signal.aborted) throw cancelled();
      if (error instanceof NuniError) throw error;
      logCampusLoginFailure({ code: 'CAMPUS_LOGIN_UNAVAILABLE', stage: 'complete' });
      throw new NuniError(503, 'CAMPUS_LOGIN_UNAVAILABLE');
    } finally {
      if (!finished) {
        abandoned = true;
        // 也停下還在跑的 E校園讀取。
        controller.abort();
      }
      clearTimeout(timer);
      context.signal?.removeEventListener('abort', abort);
    }
  };
}

export const signInWithTronClassCampus = createTronClassCampusSignIn();

/**
 * Extend the short-lived new session only after the BFF consumes its one-time
 * handoff and re-verifies the owner. The caller owns logout on any unknown result.
 * Explicit account linking keeps its existing session and never calls this method.
 */
export async function deliverTronClassCampusSession(
  session: PlatformSession,
  context: { signal?: AbortSignal } = {},
): Promise<PlatformSession> {
  if (context.signal?.aborted) throw cancelled();
  if (!session || !HANDLE.test(session.sessionHandle) || !randomToken(session.sessionHandle.slice(3)) ||
      !Number.isSafeInteger(session.expiresAt) || session.expiresAt <= Date.now() || session.pendingLogout) {
    throw new NuniError(401, 'CAMPUS_LOGIN_REAUTH_REQUIRED');
  }
  if (!(await readConfiguration())) throw new NuniError(503, 'CAMPUS_LOGIN_DISABLED');
  const controller = new AbortController();
  const abort = () => controller.abort();
  context.signal?.addEventListener('abort', abort, { once: true });
  if (context.signal?.aborted) controller.abort();
  let timedOut = false;
  const timeout = setTimeout(() => { timedOut = true; controller.abort(); }, DELIVERY_TIMEOUT_MS);
  let rejectCancellation!: () => void;
  const cancellation = new Promise<never>((_, reject) => { rejectCancellation = () => reject(cancelled()); });
  controller.signal.addEventListener('abort', rejectCancellation, { once: true });
  try {
    if (controller.signal.aborted) throw cancelled();
    const value = await Promise.race([
      defaultRequest('campus-login/deliver', {}, session, controller.signal), cancellation,
    ]);
    if (controller.signal.aborted) throw cancelled();
    const item = plainRecord(value);
    if (!item || Object.keys(item).some(key => !['sessionHandle', 'expiresInSeconds'].includes(key)) ||
        item.sessionHandle !== session.sessionHandle || typeof item.expiresInSeconds !== 'number' ||
        !Number.isSafeInteger(item.expiresInSeconds) || item.expiresInSeconds <= 0 ||
        item.expiresInSeconds > MAX_SESSION_SECONDS) return invalidResponse();
    return { sessionHandle: session.sessionHandle, expiresAt: Date.now() + item.expiresInSeconds * 1000 };
  } catch (error) {
    if (context.signal?.aborted) throw cancelled();
    if (timedOut) throw new NuniError(503, 'CAMPUS_LOGIN_UNAVAILABLE');
    if (error instanceof NuniError) throw error;
    throw new NuniError(503, 'CAMPUS_LOGIN_UNAVAILABLE');
  } finally {
    clearTimeout(timeout);
    controller.signal.removeEventListener('abort', rejectCancellation);
    context.signal?.removeEventListener('abort', abort);
  }
}
