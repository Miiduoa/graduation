import { isProfileRole, type ProfileRole } from './roles';
import { NuniError } from './nuni';
import { sha256 } from 'js-sha256';
import { hasTronClassSchoolSessionClaims as hasBridgeMetadata, isTronClassSchoolGrantMirrorValid, TRONCLASS_SCHOOL_AUTHORITY_VERSION } from './tronClassSchoolSessionGrant';

/** Client-only coordination. The server remains the authority for campus roles and tokens. */
export type TronClassSchoolSession = {
  schoolId: 'pu';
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
  status(signal: AbortSignal): Promise<{ connected: boolean; revision: string | null; account: string | null; expiresAt: string | null }>;
  exchange(revision: string, signal: AbortSignal): Promise<unknown>;
};
export type SchoolSessionBridgeState = {
  status: 'idle' | 'syncing' | 'ready' | 'error' | 'unverified';
  message: string;
};
/** A transport may preserve this fact only from the school-session endpoint. */
export class TronClassSchoolSessionError extends NuniError {
  readonly schoolVerified: boolean;
  constructor(status: number, code: string, schoolVerified: unknown) {
    super(status, code);
    this.schoolVerified = status === 403 && code === 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED' && schoolVerified === true;
  }
}

/** Display only. This is neither a school membership nor an admitted Firebase identity. */
export type VerifiedTronClassSchoolAccount = Readonly<{
  schoolId: 'pu';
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
const GRANT_RECHECK_MS = 10 * 60_000;
// A display receipt stays in memory for at most ten minutes and never outlives
// its binding. Expiration clears the notice too; it does not trigger a retry.
const ACCOUNT_VERIFICATION_LIFETIME_MS = 10 * 60_000;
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
  return claims.schoolId === 'pu' && claims.schoolIdentitySource === 'tronclass' &&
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
  if (!row || row.schoolId !== 'pu' || typeof row.uid !== 'string' || !row.uid || row.uid.length > 128 ||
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
  private accountVerificationTimer: ReturnType<typeof setTimeout> | undefined;
  private accepted: { key: string; revision: string; at: number; expiresAt: number; user: U } | null = null;
  constructor(private readonly port: Port<U>) {}

  setScope(scope: SchoolSessionScope | null | undefined) {
    if (this.scope?.key === scope?.key && (this.scope === undefined) === (scope === undefined)) {
      return;
    }
    this.clearAccountVerification();
    this.scope = scope;
    ++this.generation;
    this.request?.abort();
    this.request = null;
    this.pending = null;
    this.lastCheck = 0;
    clearTimeout(this.expiryTimer);
    if (this.accepted) hide(this.accepted.user.uid, true);
    if (scope !== undefined && this.accepted?.key !== scope?.key) this.accepted = null;
    setBridgePending(this, !!scope);
    if (scope !== undefined) void this.refresh(true);
  }

  connectionChanged() {
    this.clearAccountVerification();
    ++this.generation;
    this.request?.abort();
    this.pending = null;
    this.lastCheck = 0;
    if (this.accepted) hide(this.accepted.user.uid, true);
    this.accepted = null;
    setBridgePending(this, !!this.scope);
    void this.refresh(true);
  }

  /** undefined pauses for platform verification; null is a confirmed platform logout. */
  async refresh(manual = false): Promise<void> {
    const scope = this.scope;
    if (scope === undefined) return;
    if (this.pending) return this.pending;
    if (!manual && Date.now() - this.lastCheck < AUTO_RECHECK_MS) return;
    this.clearAccountVerification();
    setBridgePending(this, !!scope);
    this.lastCheck = Date.now();
    const run = ++this.generation;
    const controller = new AbortController();
    this.request?.abort();
    this.request = controller;
    const current = () => run === this.generation && !controller.signal.aborted && this.scope === scope &&
      (!scope || scope.isCurrent());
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
        if (!scope) { this.port.changed({ status: 'idle', message: '' }); return; }
        this.port.changed({ status: 'syncing', message: '' });
        const connection = await scope.status(controller.signal);
        if (!current()) return;
        const revision = connection.revision;
        const activeBinding = !!connection.account && !!revision && REVISION.test(revision) && connection.connected &&
          (connection.expiresAt === null || Date.parse(connection.expiresAt) > Date.now());
        if (activeBinding && this.accepted?.key === scope.key && this.accepted.revision === revision &&
          this.port.currentUser() === this.accepted.user && this.accepted.expiresAt > Date.now() &&
          Date.now() - this.accepted.at < GRANT_RECHECK_MS) {
          hide(this.accepted.user.uid, false);
          this.scheduleExpiry(this.accepted.expiresAt);
          this.port.changed({ status: 'ready', message: '' });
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
          this.port.changed({ status: 'ready', message: '' });
          return;
        }
        if (!activeBinding) {
          await this.clearDerived(current);
          if (current()) this.port.changed({ status: 'idle', message: '' });
          return;
        }
        const bindingExpiresAt = Date.parse(connection.expiresAt ?? '');
        if (Number.isSafeInteger(bindingExpiresAt) && bindingExpiresAt > Date.now()) {
          accountVerification = {
            schoolId: 'pu', scopeKey: scope.key, ownerKey: scope.ownerKey, bindingRevision: revision,
            qualification: 'unconfirmed', expiresAt: Math.min(bindingExpiresAt, Date.now() + ACCOUNT_VERIFICATION_LIFETIME_MS),
          };
        }
        const receipt = parseTronClassSchoolSession(await scope.exchange(revision, controller.signal), revision);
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
                this.port.changed({ status: 'error', message: '目前 TronClass 帳號與校園連線不同，請先登出 TronClass 帳號後再試。' });
              } else {
                await this.port.refresh();
                if (current()) this.port.changed({ status: 'ready', message: '' });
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
            if (!current() || this.port.currentUser() !== issued || !bridgeClaims(claims) || claims.tronClassOwnerKey !== scope.ownerKey ||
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
            this.port.changed({ status: 'ready', message: '' });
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
        if (roleUnverified || ['TRONCLASS_RECONNECT_REQUIRED', 'TRONCLASS_BINDING_CHANGED', 'SIGN_IN_REQUIRED', 'SESSION_CHANGED',
          'TRONCLASS_CAMPUS_ACCOUNT_CONFLICT', 'ACCOUNT_UNAVAILABLE', 'SCHOOL_MEMBERSHIP_UNAVAILABLE'].includes(String(code))) {
          try { await this.clearDerived(current); } catch {
            if (current()) this.port.changed({ status: 'error', message: '暫時無法確認校園身分，請重新確認。' });
            return;
          }
        }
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
            if (current()) this.port.changed({ status: 'unverified', message: 'TronClass 帳號已連結，目前尚未取得學生或教師身分。' });
          }
        } else {
          if (!current()) return;
          this.port.changed({ status: 'error', message: '暫時無法確認校園身分，請重新確認。' });
        }
      }
    };
    const work = execute().finally(() => {
      if (this.pending === work) { this.pending = null; setBridgePending(this, false); }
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
    if (hadVerification) this.port.changed({ status: 'idle', message: '' });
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
    this.expiryTimer = setTimeout(() => { void this.refresh(true); }, Math.max(0, expiresAt - Date.now()));
  }

  dispose() {
    this.clearAccountVerification();
    ++this.generation;
    this.request?.abort();
    clearTimeout(this.expiryTimer);
    setBridgePending(this, false);
    this.scope = undefined;
  }
}
