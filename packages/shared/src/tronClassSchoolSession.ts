import { isProfileRole, type ProfileRole } from './roles';
import { NuniError } from './nuni';
import { sha256 } from 'js-sha256';
import { hasTronClassSchoolSessionClaims as hasBridgeMetadata, isTronClassSchoolGrantMirrorValid, TRONCLASS_SCHOOL_AUTHORITY_VERSION } from './tronClassSchoolSessionGrant';
import { isTronClassLoginSchoolId } from './tronClassLoginSchools';

/** Client-only coordination. The server remains the authority for campus roles and tokens. */
export type TronClassSchoolSession = {
  /** 開放 TronClass 登入的學校代號（見 tronClassLoginSchools）。 */
  schoolId: string;
  uid: string;
  role: ProfileRole;
  customToken: string;
  bindingRevision: string;
  verifiedAt: number;
  expiresAt: number;
};

type Claims = Record<string, unknown>;
export type SchoolSessionUser = {
  uid: string;
  getIdTokenResult(): Promise<{ claims: Claims }>;
};
export type SchoolSessionScope = {
  key: string;
  ownerKey: string;
  isCurrent(): boolean;
  status(signal: AbortSignal): Promise<{ schoolId?: string; connected: boolean; revision: string | null; account: string | null; expiresAt: string | null }>;
  exchange(revision: string, signal: AbortSignal): Promise<unknown>;
};
export type SchoolSessionBridgeState = {
  status: 'idle' | 'syncing' | 'ready' | 'error' | 'unverified';
  message: string;
};
function retryAfterMsFromHeader(header: string | null | undefined): number | undefined {
  if (typeof header !== 'string') return undefined;
  const trimmed = header.trim();
  if (!trimmed) return undefined;
  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    const ms = seconds * 1000;
    if (!Number.isSafeInteger(seconds) || !Number.isSafeInteger(ms)) return undefined;
    return ms;
  }
  const date = Date.parse(trimmed);
  if (!Number.isFinite(date) || new Date(date).toUTCString() !== trimmed) return undefined;
  const remaining = date - Date.now();
  if (!Number.isSafeInteger(remaining)) return undefined;
  return Math.max(0, remaining);
}

/** Prefer JSON `retryAfterMs`; otherwise HTTP Retry-After (seconds or HTTP-date). */
export function retryAfterMsFromFailure(value: unknown, retryAfterHeader?: string | null): number | undefined {
  const row = record(value);
  const body = row?.retryAfterMs;
  if (typeof body === 'number' && Number.isFinite(body) && body > 0 && body <= 24 * 60 * 60 * 1000) {
    return Math.ceil(body);
  }
  return retryAfterMsFromHeader(retryAfterHeader);
}

/** A transport may preserve this fact only from the school-session endpoint. */
export class TronClassSchoolSessionError extends NuniError {
  readonly schoolVerified: boolean;
  constructor(status: number, code: string, schoolVerified: unknown, retryAfterMs?: number) {
    super(status, code, retryAfterMs);
    this.schoolVerified = status === 403 && code === 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED' && schoolVerified === true;
  }
}

/** Display only. This is neither a school membership nor an admitted Firebase identity. */
export type VerifiedTronClassSchoolAccount = Readonly<{
  schoolId: string;
  scopeKey: string;
  ownerKey: string;
  bindingRevision: string;
  qualification: 'unconfirmed';
  expiresAt: number;
}>;
type Port<U extends SchoolSessionUser> = {
  currentUser(): U | null;
  signIn(token: string): Promise<U>;
  signOut(user: U): Promise<void>;
  verifyExisting(user: U): Promise<boolean>;
  refresh(): Promise<void>;
  changed(state: SchoolSessionBridgeState): void;
};

const REVISION = /^[a-f0-9]{32}$/;
const AUTO_RECHECK_MS = 60_000;
/** setTimeout's delay is a signed 32-bit int; longer waits must be chained. */
const MAX_RETRY_TIMER_MS = 2_147_483_647;
const GRANT_RECHECK_MS = 10 * 60_000;
// A display receipt stays in memory for at most ten minutes and never outlives
// its binding. Expiration clears the notice too; it does not trigger a retry.
const ACCOUNT_VERIFICATION_LIFETIME_MS = 10 * 60_000;
// Transient failures retry on their own with backoff; the manual retry stays
// available after the schedule is exhausted.
const RETRY_DELAYS_MS = [5_000, 15_000, 45_000, 120_000] as const;
// Deterministic authority rejections: the derived session must be cleared and
// retrying the same request cannot change the answer.
const CLEAR_DERIVED_CODES = new Set([
  'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', 'TRONCLASS_RECONNECT_REQUIRED', 'TRONCLASS_BINDING_CHANGED',
  'SIGN_IN_REQUIRED', 'SESSION_CHANGED', 'TRONCLASS_CAMPUS_ACCOUNT_CONFLICT',
  'ACCOUNT_UNAVAILABLE', 'SCHOOL_MEMBERSHIP_UNAVAILABLE',
]);
// Codes that by themselves prove a binding or membership exists, so the
// warning is relevant even before a status read confirms the binding.
const BOUND_EVIDENCE_CODES = new Set([
  'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', 'TRONCLASS_RECONNECT_REQUIRED', 'TRONCLASS_BINDING_CHANGED',
  'TRONCLASS_CAMPUS_ACCOUNT_CONFLICT', 'ACCOUNT_UNAVAILABLE', 'SCHOOL_MEMBERSHIP_UNAVAILABLE',
]);
const NON_RETRYABLE_CODES = new Set([
  ...CLEAR_DERIVED_CODES, 'TRONCLASS_NOT_CONNECTED', 'TRONCLASS_DISABLED',
  'TRONCLASS_CONFIGURATION_REQUIRED', 'CONFIGURATION_REQUIRED', 'INVALID_INPUT', 'INVALID_REQUEST',
]);

/** Reason copy per error code; unknown failures keep the generic wording. */
export function schoolSessionErrorMessage(code: unknown): string {
  switch (code) {
    case 'TRONCLASS_RECONNECT_REQUIRED':
      return '學校連線已到期，請重新連線 TronClass。';
    case 'TRONCLASS_BINDING_CHANGED':
    case 'TRONCLASS_COOKIE_REFRESH_CONFLICT':
      return '學校連線已變更，請重新確認校園身分。';
    case 'TRONCLASS_CAMPUS_ACCOUNT_CONFLICT':
      return '這個學校身分與目前帳號的連結不一致，請重新確認帳號。';
    case 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED':
      return '校方尚未提供學生或教師身分，請重新確認。';
    case 'ACCOUNT_UNAVAILABLE':
      return '目前帳號無法使用校園功能。';
    case 'SCHOOL_MEMBERSHIP_UNAVAILABLE':
      return '目前學校身分已停用，請聯絡校方管理員。';
    case 'SIGN_IN_REQUIRED':
    case 'SESSION_CHANGED':
    case 'SESSION_EXPIRED':
    case 'PLATFORM_SESSION_INVALID':
      return '登入狀態已變更，請重新登入後再確認校園身分。';
    case 'RATE_LIMITED':
    case 'TRONCLASS_RATE_LIMITED':
    case 'TRONCLASS_LOGIN_RATE_LIMITED':
      return '確認校園身分的請求太頻繁，請稍後再試。';
    case 'TRONCLASS_DISABLED':
    case 'TRONCLASS_CONFIGURATION_REQUIRED':
    case 'CONFIGURATION_REQUIRED':
      return '校園身分同步目前未開放，請稍後再試。';
    case 'TRONCLASS_AUTH_UNAVAILABLE':
    case 'TRONCLASS_CONNECTION_UNAVAILABLE':
    case 'TRONCLASS_LOGIN_UNAVAILABLE':
    case 'SERVICE_UNAVAILABLE':
    case 'UNAVAILABLE':
      return '校園身分服務暫時無法使用，請稍後重新確認。';
    case 'TIMEOUT':
    case 'READ_TIMEOUT':
    case 'TRONCLASS_READ_TIMEOUT':
      return '確認校園身分逾時，請確認網路後重新確認。';
    case 'IDENTITY_EVIDENCE_UNAVAILABLE':
    case 'CAMPUS_IDENTITY_UNVERIFIED':
    case 'CAMPUS_SCHOOL_IDENTITY_UNVERIFIED':
      return '暫時無法確認校園身分，請重新確認。';
    default:
      return '暫時無法確認校園身分，請重新確認。';
  }
}

function isRetryableFailure(failure: unknown, code: unknown): boolean {
  if (typeof code === 'string') {
    if (code === 'TRONCLASS_BINDING_CHANGED' || code === 'TRONCLASS_COOKIE_REFRESH_CONFLICT') return true;
    if (NON_RETRYABLE_CODES.has(code)) return false;
    if (code.endsWith('_RATE_LIMITED') || code === 'RATE_LIMITED') return true;
  }
  const status = record(failure)?.status;
  if (typeof status === 'number') return status >= 500 || status === 408 || status === 429;
  // No HTTP status: a network-level failure or an unavailable dependency.
  return true;
}

function isRateLimitedFailure(failure: unknown, code: unknown): boolean {
  if (typeof code === 'string' && (code.endsWith('_RATE_LIMITED') || code === 'RATE_LIMITED')) return true;
  return record(failure)?.status === 429;
}

let mutations = Promise.resolve();
let hiddenUsers: readonly string[] = [];
const visibilityListeners = new Set<() => void>();
const admittedUsers = new WeakMap<SchoolSessionUser, string>();
const classifiedUsers = new WeakMap<SchoolSessionUser, boolean>();
const pendingControllers = new Set<object>();
let verifiedAccount: { controller: object; value: VerifiedTronClassSchoolAccount } | null = null;
const verifiedAccountListeners = new Set<() => void>();
export const readVerifiedTronClassSchoolAccount = () =>
  verifiedAccount && verifiedAccount.value.expiresAt > Date.now() ? verifiedAccount.value : null;
export const readServerVerifiedTronClassSchoolAccount = () => null;
export function subscribeVerifiedTronClassSchoolAccount(listener: () => void) {
  verifiedAccountListeners.add(listener);
  return () => { verifiedAccountListeners.delete(listener); };
}
function setVerifiedAccount(controller: object, value: VerifiedTronClassSchoolAccount | null) {
  if (!value && verifiedAccount?.controller !== controller) return;
  verifiedAccount = value ? { controller, value } : null;
  for (const listener of [...verifiedAccountListeners]) listener();
}
export const readHiddenSchoolSessionUsers = () => hiddenUsers;
export const readServerHiddenSchoolSessionUsers = (): readonly string[] => EMPTY;
export const readSchoolSessionPending = () => pendingControllers.size > 0;
export const readServerSchoolSessionPending = () => false;
export const canReadSchoolSession = (user: SchoolSessionUser, scopeKey: string | null) =>
  !classifiedUsers.get(user) || (!!scopeKey && admittedUsers.get(user) === scopeKey);
/** Display only: an admitted TronClass identity for this exact platform account/context. */
export const hasAdmittedTronClassSchoolSession = (user: SchoolSessionUser | null, scopeKey: string | null) =>
  !!user && !!scopeKey && classifiedUsers.get(user) === true &&
  admittedUsers.get(user) === scopeKey && !hiddenUsers.includes(user.uid);
const EMPTY: readonly string[] = [];
export function subscribeSchoolSessionVisibility(listener: () => void) {
  visibilityListeners.add(listener);
  return () => { visibilityListeners.delete(listener); };
}
function hide(uid: string, hidden: boolean) {
  const next = hidden ? [...new Set([...hiddenUsers, uid])] : hiddenUsers.filter(value => value !== uid);
  if (next.length === hiddenUsers.length && next.every((value, index) => value === hiddenUsers[index])) return;
  hiddenUsers = next;
  for (const listener of [...visibilityListeners]) listener();
}
function setBridgePending(controller: object, value: boolean) {
  const before = readSchoolSessionPending();
  if (value) pendingControllers.add(controller); else pendingControllers.delete(controller);
  if (before !== readSchoolSessionPending()) for (const listener of [...visibilityListeners]) listener();
}
function serialize<T>(work: () => Promise<T>): Promise<T> {
  const result = mutations.then(work, work);
  mutations = result.then(() => {}, () => {});
  return result;
}
function bridgeClaims(claims: Claims) {
  return isTronClassLoginSchoolId(claims.schoolId) && claims.schoolIdentitySource === 'tronclass' &&
    claims.schoolIdentityAuthorityVersion === TRONCLASS_SCHOOL_AUTHORITY_VERSION && typeof claims.tronClassOwnerKey === 'string' &&
    claims.tronClassGrantId === sha256(claims.tronClassOwnerKey);
}

/** Called before Auth providers publish restored users to private readers. */
export function prepareSchoolSessionUser(user: SchoolSessionUser, isCurrent: () => boolean): Promise<void> | undefined {
  if (typeof user.getIdTokenResult !== 'function') return;
  return user.getIdTokenResult().then(({ claims }) => {
    if (!isCurrent()) return;
    classifiedUsers.set(user, hasBridgeMetadata(claims));
    if (hasBridgeMetadata(claims)) {
      if (!admittedUsers.has(user)) hide(user.uid, true);
    } else {
      hide(user.uid, false);
    }
  }, () => {
    // An unclassified restored token must not briefly expose an earlier campus account.
    if (isCurrent()) { classifiedUsers.set(user, true); hide(user.uid, true); }
  });
}
function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
}
export function parseTronClassSchoolSession(value: unknown, expectedRevision: string): TronClassSchoolSession {
  const row = record(value);
  if (!row || !isTronClassLoginSchoolId(row.schoolId) || typeof row.uid !== 'string' || !row.uid || row.uid.length > 128 ||
    !isProfileRole(row.role) || typeof row.customToken !== 'string' ||
    row.customToken.length < 20 || row.customToken.length > 16_384 || row.bindingRevision !== expectedRevision ||
    !REVISION.test(expectedRevision) || typeof row.verifiedAt !== 'number' || !Number.isSafeInteger(row.verifiedAt) ||
    row.verifiedAt <= 0 || row.verifiedAt > Date.now() + 60_000 || typeof row.expiresAt !== 'number' ||
    !Number.isSafeInteger(row.expiresAt) || row.expiresAt <= Date.now() || row.expiresAt <= row.verifiedAt)
    throw new Error('Invalid school session');
  return row as TronClassSchoolSession;
}

/** The supplied reader must bypass offline caches; a missing mirror is a revoked grant. */
export async function verifyTronClassSchoolSessionMirror(
  user: SchoolSessionUser,
  readProfile: (uid: string) => Promise<unknown>,
): Promise<boolean> {
  const { claims } = await user.getIdTokenResult();
  const profile = record(await readProfile(user.uid));
  const grants = record(profile?.tronClassSchoolGrants);
  return isTronClassSchoolGrantMirrorValid(
    { ...claims, uid: user.uid }, user.uid,
    typeof claims.tronClassGrantId === 'string' ? grants?.[claims.tronClassGrantId] : undefined,
    Date.now(),
  );
}

/** One exchange at a time, fenced by both account/context and the binding revision. */
export class TronClassSchoolSessionController<U extends SchoolSessionUser> {
  private scope: SchoolSessionScope | null | undefined;
  private generation = 0;
  private request: AbortController | null = null;
  private lastCheck = 0;
  private pending: Promise<void> | null = null;
  private expiryTimer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  private retryAttempt = 0;
  // True only once a binding is confirmed for this scope (status account, an
  // accepted grant, or a derived session). Without it a failure must not
  // warn a platform-only account that never bound a school identity.
  private knownBound = false;
  private published: SchoolSessionBridgeState = { status: 'idle', message: '' };
  private accountVerificationTimer: ReturnType<typeof setTimeout> | undefined;
  private accepted: { key: string; revision: string; at: number; expiresAt: number; user: U } | null = null;
  // Platform loading briefly returns undefined for the same key. Keep the last
  // defined scope so an in-flight exchange can finish instead of restarting.
  private held = false;
  private exchangingRevision: string | null = null;
  private retryHeld = false;
  private retryDueAt = 0;
  private retryEpoch = 0;
  private retryKey: string | null = null;
  private retryOwnerKey: string | null = null;
  private notBefore = 0;
  constructor(private readonly port: Port<U>) {}

  setScope(scope: SchoolSessionScope | null | undefined) {
    if (this.held && scope != null && this.scope?.key === scope.key) {
      this.held = false;
      this.scope = scope;
      if (this.pending) return;
      if (this.flushHeldRetry()) return;
      if (this.blockedByBackoff()) {
        setBridgePending(this, false);
        return;
      }
      if (Date.now() - this.lastCheck < AUTO_RECHECK_MS) {
        setBridgePending(this, false);
        return;
      }
      void this.runRefresh(false, true);
      return;
    }
    if (scope === undefined && this.scope != null) {
      this.clearAccountVerification();
      this.held = true;
      return;
    }
    if (this.scope?.key === scope?.key && (this.scope === undefined) === (scope === undefined)) {
      return;
    }
    this.held = false;
    this.clearAccountVerification();
    this.scope = scope;
    ++this.generation;
    this.request?.abort();
    this.request = null;
    this.pending = null;
    this.exchangingRevision = null;
    this.lastCheck = 0;
    this.knownBound = false;
    this.cancelRetry(true);
    clearTimeout(this.expiryTimer);
    if (this.accepted) hide(this.accepted.user.uid, true);
    if (scope !== undefined && this.accepted?.key !== scope?.key) this.accepted = null;
    setBridgePending(this, !!scope);
    if (scope !== undefined) void this.runRefresh(false, true);
  }

  connectionChanged(revision?: string | null) {
    if (this.pending) {
      const known = this.exchangingRevision ?? this.accepted?.revision ?? null;
      // Web and cross-tab events omit revision and cannot prove the same binding.
      if (typeof revision === 'string' && known !== null && revision === known) {
        return this.pending;
      }
    }
    this.clearAccountVerification();
    ++this.generation;
    this.request?.abort();
    this.pending = null;
    this.exchangingRevision = null;
    this.lastCheck = 0;
    this.knownBound = false;
    if (this.accepted) hide(this.accepted.user.uid, true);
    this.accepted = null;
    if (this.held) return;
    if (this.blockedByBackoff()) {
      setBridgePending(this, false);
      return;
    }
    setBridgePending(this, !!this.scope);
    void this.runRefresh(false, true);
  }

  private publish(state: SchoolSessionBridgeState, keepRetry = false) {
    this.published = state;
    if (!keepRetry && (state.status === 'ready' || state.status === 'idle')) this.cancelRetry(true);
    this.port.changed(state);
  }

  private cancelRetry(resetAttempt = false) {
    this.retryEpoch += 1;
    clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
    this.retryHeld = false;
    this.retryDueAt = 0;
    this.retryKey = null;
    this.retryOwnerKey = null;
    this.notBefore = 0;
    if (resetAttempt) this.retryAttempt = 0;
  }

  private blockedByBackoff(): boolean {
    return this.notBefore > Date.now();
  }

  private armRetry(wait: number) {
    const epoch = this.retryEpoch;
    const key = this.scope?.key ?? null;
    const ownerKey = this.scope?.ownerKey ?? null;
    clearTimeout(this.retryTimer);
    this.retryKey = key;
    this.retryOwnerKey = ownerKey;
    this.retryDueAt = Date.now() + wait;
    this.notBefore = Math.max(this.notBefore, this.retryDueAt);
    this.queueRetryTimer(epoch, key, ownerKey);
  }

  private queueRetryTimer(epoch: number, key: string | null, ownerKey: string | null) {
    const remaining = Math.max(0, this.retryDueAt - Date.now());
    const delay = Math.min(remaining, MAX_RETRY_TIMER_MS);
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      if (epoch !== this.retryEpoch) return;
      if (this.held) {
        this.retryHeld = true;
        return;
      }
      if (!key || !this.scope || this.scope.key !== key) return;
      if (ownerKey !== null && this.scope.ownerKey !== ownerKey) return;
      if (!this.scope.isCurrent()) {
        this.retryHeld = true;
        return;
      }
      if (Date.now() < this.retryDueAt) {
        this.queueRetryTimer(epoch, key, ownerKey);
        return;
      }
      if (this.pending) return;
      void this.runRefresh(false, true);
    }, delay);
  }

  /** True when this path already kept or started the paused retry. */
  private flushHeldRetry(): boolean {
    if (!this.retryHeld) return false;
    this.retryHeld = false;
    const remaining = Math.max(0, this.retryDueAt - Date.now());
    if (remaining > 0) {
      this.queueRetryTimer(this.retryEpoch, this.retryKey, this.retryOwnerKey);
      setBridgePending(this, false);
      return true;
    }
    void this.runRefresh(false, true);
    return true;
  }

  private scheduleRetry(scope: SchoolSessionScope, failure: unknown, code: unknown) {
    if (this.scope?.key !== scope.key) return;
    const retryAfterMs = failure instanceof NuniError ? failure.retryAfterMs : undefined;
    if (code === 'TRONCLASS_LOGIN_RATE_LIMITED') {
      this.cancelRetry(true);
      this.notBefore = Date.now() + (retryAfterMs && retryAfterMs > 0 ? retryAfterMs : 15 * 60_000);
      return;
    }
    const rateLimited = isRateLimitedFailure(failure, code);
    const serverWait = rateLimited
      ? (retryAfterMs && retryAfterMs > 0 ? retryAfterMs : AUTO_RECHECK_MS)
      : 0;
    if (serverWait > 0) this.notBefore = Math.max(this.notBefore, Date.now() + serverWait);
    if (this.retryTimer !== undefined || this.retryAttempt >= RETRY_DELAYS_MS.length) return;
    this.retryHeld = false;
    const delay = RETRY_DELAYS_MS[this.retryAttempt++];
    const wait = rateLimited ? Math.max(delay, serverWait) : delay;
    this.armRetry(wait);
  }

  /** undefined pauses for platform verification; null is a confirmed platform logout. */
  async refresh(manual = false): Promise<void> {
    return this.runRefresh(manual, false);
  }

  private async runRefresh(manual: boolean, force: boolean): Promise<void> {
    const scope = this.scope;
    if (this.held || scope === undefined) return;
    if (this.pending) {
      // A manual retry during an in-flight check must still show progress
      // instead of leaving the previous warning untouched.
      if (manual && scope) this.publish({ status: 'syncing', message: '正在同步校園身分…' });
      return this.pending;
    }
    if (!manual && this.blockedByBackoff()) {
      setBridgePending(this, false);
      return;
    }
    if (!manual && !force && Date.now() - this.lastCheck < AUTO_RECHECK_MS) return;
    if (manual) this.cancelRetry(true);
    this.clearAccountVerification();
    if (manual && scope) this.publish({ status: 'syncing', message: '正在同步校園身分…' });
    setBridgePending(this, !!scope);
    this.lastCheck = Date.now();
    const run = ++this.generation;
    const controller = new AbortController();
    this.request?.abort();
    this.request = controller;
    const current = () => {
      if (run !== this.generation || controller.signal.aborted) return false;
      if (!scope) return this.scope == null;
      return this.scope?.key === scope.key && (this.held || this.scope.isCurrent());
    };
    const execute = async () => {
      let accountVerification: VerifiedTronClassSchoolAccount | null = null;
      try {
        // Clear only sessions created by this bridge. Independent school sign-in is untouched.
        await serialize(async () => {
          if (!current()) return;
          const user = this.port.currentUser();
          if (!user) return;
          const { claims } = await user.getIdTokenResult();
          if (!current() || this.port.currentUser() !== user) return;
          classifiedUsers.set(user, hasBridgeMetadata(claims));
          if (scope && hasBridgeMetadata(claims) && claims.tronClassOwnerKey === scope.ownerKey)
            this.knownBound = true;
          if (!hasBridgeMetadata(claims)) hide(user.uid, false);
          const expiresAt = Number(claims.schoolIdentityExpiresAt);
          if (hasBridgeMetadata(claims) && (!bridgeClaims(claims) || !scope || claims.tronClassOwnerKey !== scope.ownerKey ||
            !Number.isFinite(expiresAt) || expiresAt <= Date.now())) {
            hide(user.uid, true);
            await this.port.signOut(user);
            hide(user.uid, false);
          }
        });
        if (!current()) return;
        if (!scope) { this.publish({ status: 'idle', message: '' }); return; }
        if (!manual && this.published.status !== 'error' && this.published.status !== 'unverified')
          this.publish({ status: 'syncing', message: '' });
        const connection = await scope.status(controller.signal);
        if (!current()) return;
        this.knownBound = !!connection.account || this.accepted?.key === scope.key;
        const revision = connection.revision;
        const activeBinding = !!connection.account && !!revision && REVISION.test(revision) && connection.connected &&
          (connection.expiresAt === null || Date.parse(connection.expiresAt) > Date.now());
        if (activeBinding && this.accepted?.key === scope.key && this.accepted.revision === revision &&
          this.port.currentUser() === this.accepted.user && this.accepted.expiresAt > Date.now() &&
          Date.now() - this.accepted.at < GRANT_RECHECK_MS) {
          hide(this.accepted.user.uid, false);
          this.scheduleExpiry(this.accepted.expiresAt);
          this.publish({ status: 'ready', message: '' });
          return;
        }
        // A valid campus grant already proves identity. Reopening the app or a new tab
        // needs the current server mirror, not another request to the school for the same profile.
        const retained = await this.retainExisting(scope, connection.account ? revision : null, current)
          .catch(error => {
            if (!activeBinding) throw error;
            return false; // The authoritative exchange can still recover a failed mirror read.
          });
        if (!current()) return;
        if (retained) {
          this.knownBound = true;
          this.publish({ status: 'ready', message: '' });
          return;
        }
        if (!activeBinding) {
          await this.clearDerived(current);
          if (current()) this.publish({ status: 'idle', message: '' });
          return;
        }
        const bindingExpiresAt = Date.parse(connection.expiresAt ?? '');
        if (Number.isSafeInteger(bindingExpiresAt) && bindingExpiresAt > Date.now()) {
          accountVerification = {
            schoolId: isTronClassLoginSchoolId(connection.schoolId) ? connection.schoolId : 'pu',
            scopeKey: scope.key, ownerKey: scope.ownerKey, bindingRevision: revision,
            qualification: 'unconfirmed', expiresAt: Math.min(bindingExpiresAt, Date.now() + ACCOUNT_VERIFICATION_LIFETIME_MS),
          };
        }
        this.exchangingRevision = revision;
        const receipt = parseTronClassSchoolSession(await scope.exchange(revision, controller.signal), revision);
        this.exchangingRevision = null;
        if (!current()) return;
        await serialize(async () => {
          if (!current()) return;
          const previous = this.port.currentUser();
          if (previous) {
            const { claims } = await previous.getIdTokenResult();
            if (!current() || this.port.currentUser() !== previous) return;
            // Existing independent school login is not silently replaced by a different person.
            if (!hasBridgeMetadata(claims)) {
              if (previous.uid !== receipt.uid) {
                this.publish({ status: 'error', message: '目前 TronClass 帳號與校園連線不同，請先登出 TronClass 帳號後再試。' });
              } else {
                await this.port.refresh();
                if (current()) this.publish({ status: 'ready', message: '' });
              }
              return;
            }
          }
          hide(receipt.uid, true);
          let issued: U | null = null;
          try {
            issued = await this.port.signIn(receipt.customToken);
            if (!current() || this.port.currentUser() !== issued || issued.uid !== receipt.uid) {
              if (this.port.currentUser() === issued) await this.port.signOut(issued);
              return;
            }
            const { claims } = await issued.getIdTokenResult();
            if (!current() || this.port.currentUser() !== issued || !bridgeClaims(claims) || claims.schoolId !== receipt.schoolId ||
              claims.tronClassOwnerKey !== scope.ownerKey ||
              claims.bindingRevision !== revision || claims.role !== receipt.role ||
              !Number.isSafeInteger(Number(claims.schoolIdentityExpiresAt)) ||
              Number(claims.schoolIdentityExpiresAt) <= Date.now() || Number(claims.schoolIdentityExpiresAt) > receipt.expiresAt) {
              if (this.port.currentUser() === issued) await this.port.signOut(issued);
              if (current()) throw new Error('School session did not match its owner');
              return;
            }
            classifiedUsers.set(issued, true);
            await this.port.refresh();
            if (!current() || this.port.currentUser() !== issued) {
              if (this.port.currentUser() === issued) await this.port.signOut(issued);
              return;
            }
            const expiresAt = Number(claims.schoolIdentityExpiresAt);
            this.accepted = { key: scope.key, revision, at: Date.now(), expiresAt, user: issued };
            admittedUsers.set(issued, scope.key);
            this.scheduleExpiry(expiresAt);
            this.publish({ status: 'ready', message: '' });
          } finally {
            // A failed stale sign-out stays hidden until a later cleanup succeeds.
            if (this.port.currentUser()?.uid !== receipt.uid || (current() && this.accepted?.user === issued))
              hide(receipt.uid, false);
          }
        });
      } catch (failure) {
        if (!current()) return;
        const code = record(failure)?.code;
        const roleUnverified = code === 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED';
        if (typeof code === 'string' && CLEAR_DERIVED_CODES.has(code)) {
          try { await this.clearDerived(current); } catch {
            if (current()) {
              this.publish({ status: 'error', message: schoolSessionErrorMessage(code) });
              if (scope) this.scheduleRetry(scope, failure, code);
            }
            return;
          }
        }
        if (code === 'TRONCLASS_NOT_CONNECTED') this.knownBound = false;
        if (failure instanceof TronClassSchoolSessionError && failure.schoolVerified && accountVerification &&
          accountVerification.expiresAt > Date.now()) {
          if (current()) {
            const expiryTimer = setTimeout(() => {
              if (this.accountVerificationTimer !== expiryTimer) return;
              this.clearAccountVerification();
            }, Math.max(0, accountVerification.expiresAt - Date.now()));
            this.accountVerificationTimer = expiryTimer;
            setVerifiedAccount(this, accountVerification);
            // Subscribers may synchronously invalidate the owner or binding.
            if (current() && !this.held) this.publish({ status: 'unverified', message: 'TronClass 帳號已連結，目前尚未取得學生或教師身分。' });
          }
        } else {
          if (!current()) return;
          // No confirmed binding (for example a Google-only account): keep
          // retrying silently instead of warning about a school identity
          // that was never bound.
          if (!this.knownBound && !(typeof code === 'string' && BOUND_EVIDENCE_CODES.has(code))) {
            this.publish({ status: 'idle', message: '' }, true);
          } else {
            this.publish({ status: 'error', message: schoolSessionErrorMessage(code) });
          }
          if (scope && isRetryableFailure(failure, code)) this.scheduleRetry(scope, failure, code);
        }
      }
    };
    const work = execute().finally(() => {
      if (this.pending === work) {
        this.pending = null;
        this.exchangingRevision = null;
        setBridgePending(this, false);
      }
    });
    this.pending = work;
    return work;
  }

  private clearDerived(current: () => boolean) {
    if (!current()) return Promise.resolve();
    this.accepted = null;
    return serialize(async () => {
      if (!current()) return;
      const user = this.port.currentUser();
      if (!user) return;
      const { claims } = await user.getIdTokenResult();
      if (!current() || this.port.currentUser() !== user || !hasBridgeMetadata(claims)) return;
      hide(user.uid, true);
      await this.port.signOut(user);
      hide(user.uid, false);
    });
  }

  private clearAccountVerification() {
    const hadVerification = this.accountVerificationTimer !== undefined;
    clearTimeout(this.accountVerificationTimer);
    this.accountVerificationTimer = undefined;
    if (hadVerification) this.publish({ status: 'idle', message: '' });
    setVerifiedAccount(this, null);
  }

  private async retainExisting(scope: SchoolSessionScope, revision: string | null, current: () => boolean) {
    const user = this.port.currentUser();
    if (!user) return false;
    const { claims } = await user.getIdTokenResult();
    if (!current() || this.port.currentUser() !== user || !bridgeClaims(claims) ||
      claims.tronClassOwnerKey !== scope.ownerKey ||
      (revision !== null && claims.bindingRevision !== revision) ||
      typeof claims.bindingRevision !== 'string' || !REVISION.test(claims.bindingRevision) ||
      !Number.isSafeInteger(Number(claims.schoolIdentityExpiresAt)) || Number(claims.schoolIdentityExpiresAt) <= Date.now()) return false;
    if (!await this.port.verifyExisting(user) || !current() || this.port.currentUser() !== user) return false;
    const expiresAt = Number(claims.schoolIdentityExpiresAt);
    if (expiresAt <= Date.now()) return false;
    admittedUsers.set(user, scope.key);
    this.accepted = { key: scope.key, revision: claims.bindingRevision, at: Date.now(), expiresAt, user };
    hide(user.uid, false);
    this.scheduleExpiry(expiresAt);
    return true;
  }

  private scheduleExpiry(expiresAt: number) {
    clearTimeout(this.expiryTimer);
    this.expiryTimer = setTimeout(() => { void this.runRefresh(false, true); }, Math.max(0, expiresAt - Date.now()));
  }

  dispose() {
    this.clearAccountVerification();
    this.held = false;
    this.exchangingRevision = null;
    ++this.generation;
    this.request?.abort();
    clearTimeout(this.expiryTimer);
    this.cancelRetry(true);
    setBridgePending(this, false);
    this.scope = undefined;
  }
}
