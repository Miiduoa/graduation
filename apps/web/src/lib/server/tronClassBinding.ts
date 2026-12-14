import { createCipheriv, createDecipheriv, createHash, createHmac, randomBytes } from 'node:crypto';
import { NuniError } from '@campus/shared/src/nuni';
import type { TronClassBindingStatus, TronClassConnectInput } from '@campus/shared/src/tronClassIntegration';
import { getFirebaseAdmin } from './firebaseAdmin';
import { createPuCampusGateway, PuCampusError, type PuCampusGateway, type TronClassSession } from './puCampusClient';
import { canonicalizePuStudentId } from './puIdentity';
import { getTronClassLoginSchool, normalizeTronClassLoginAccount } from '@campus/shared/src/tronClassLoginSchools';
import { enabledTronClassLoginSchool } from './tronClassLoginSchoolPolicy';
import { planTronClassSchoolGrantRevocation } from '../../../../../backend/functions/tronClassSchoolGrantLifecycle.js';

export type { TronClassBindingStatus, TronClassConnectInput };

type RecordData = Record<string, unknown>;
type Snapshot = { exists: boolean; data(): RecordData | undefined };
export type TronClassBindingRef = { path: string; get(): Promise<Snapshot> };
export type TronClassBindingStore = {
  doc(path: string): TronClassBindingRef;
  runTransaction<T>(callback: (transaction: {
    get(ref: TronClassBindingRef): Promise<Snapshot>;
    set(ref: TronClassBindingRef, value: RecordData): unknown;
  }) => Promise<T>): Promise<T>;
};

/**
 * Server-only. Never serialize the return value of requireBinding into an HTTP response.
 * 課程、作業等讀取目前只會連靜宜的 TronClass，所以 requireBinding 只交出靜宜的連線；
 * 別校的連線只給不連校方網址的身分檢查使用（requireSchoolBinding）。
 */
export type TronClassBoundSession = {
  schoolId: 'pu';
  revision: string;
  account: string;
  userId: number;
  userName: string | null;
  cookies: Record<string, string>;
  expiresAt: string;
};

/** 任何已開放學校的連線；schoolId 是學校清單上的代號。 */
export type TronClassSchoolBoundSession = Omit<TronClassBoundSession, 'schoolId'> & { schoolId: string };

type StoredBinding = {
  ownerKey: string;
  /** 學校清單上的代號；舊資料一律是 'pu'。 */
  schoolId: string;
  revision: string;
  state: 'connected' | 'disconnected';
  updatedAt: number;
  account?: string;
  userId?: number;
  userName?: string | null;
  expiresAt?: number;
  /** Password login time; renewal never extends a connection beyond its absolute limit. */
  connectedAt?: number;
  renewedAt?: number;
  purgeAt?: Date;
  sealedCookies?: string;
};

export type TronClassBindingDependencies = {
  db?: TronClassBindingStore;
  getStore?: () => Promise<TronClassBindingStore | null>;
  login?: PuCampusGateway['loginTronClass'];
  now?: () => number;
  encryptionSecret?: string;
  /** Test/ops override; defaults read TRONCLASS_BINDING_IDLE_HOURS / TRONCLASS_BINDING_MAX_DAYS. */
  lifetime?: TronClassBindingLifetime;
};

export type TronClassBindingLifetime = { idleMs: number; maxMs: number };

const HOUR_MS = 60 * 60 * 1000;
/**
 * Idle lifetime. Every school read that the stored session passes slides the
 * deadline forward, so an actively used connection does not ask for the school
 * password again. A connection left unused this long must log in again.
 */
export const TRONCLASS_BINDING_TTL_MS = 3 * 24 * HOUR_MS;
/** Absolute lifetime from the password login; renewal never goes beyond it. */
export const TRONCLASS_BINDING_MAX_TTL_MS = 14 * 24 * HOUR_MS;
/** Renew only once the deadline moves this far, so reads do not write on every call. */
export const TRONCLASS_BINDING_RENEW_STEP_MS = HOUR_MS;

function boundedSetting(value: string | undefined, unitMs: number, min: number, max: number, fallback: number): number {
  if (value === undefined || !/^\d{1,4}$/.test(value.trim())) return fallback;
  const amount = Number(value.trim());
  return amount >= min && amount <= max ? amount * unitMs : fallback;
}

export function readTronClassBindingLifetime(env: Record<string, string | undefined> = process.env): TronClassBindingLifetime {
  const idleMs = boundedSetting(env.TRONCLASS_BINDING_IDLE_HOURS, HOUR_MS, 1, 14 * 24, TRONCLASS_BINDING_TTL_MS);
  const maxMs = boundedSetting(env.TRONCLASS_BINDING_MAX_DAYS, 24 * HOUR_MS, 1, 30, TRONCLASS_BINDING_MAX_TTL_MS);
  return { idleMs: Math.min(idleMs, maxMs), maxMs };
}
export const TRONCLASS_LOGIN_WINDOW_MS = 15 * 60 * 1000;
export const TRONCLASS_OWNER_LOGIN_LIMIT = 6;
export const TRONCLASS_ACCOUNT_LOGIN_LIMIT = 5;
export const TRONCLASS_TARGET_LOGIN_LIMIT = 20;
const REVISION = /^[a-f0-9]{32}$/;
const MAX_COOKIES_BYTES = 32 * 1024;

function unavailable(): never { throw new NuniError(503, 'TRONCLASS_UNAVAILABLE'); }
/** 這個功能還沒有支援這間學校的 TronClass；不送出別校的登入資料到靜宜網址。 */
function schoolNotSupported(): never { throw new NuniError(409, 'TRONCLASS_SCHOOL_NOT_SUPPORTED'); }
function changed(): never { throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED'); }
function reconnect(): never { throw new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'); }

function sameBoundAccount(row: StoredBinding | null, userId?: number): boolean {
  if (row?.state !== 'connected') return false;
  // 同一個人可能在不同裝置用學號、帳號或信箱登入。TronClass 驗證過的使用者編號相同就是同一個人；
  // 不解析或比對輸入的帳號字串。登入前還不知道編號，讓這次登入進行，登入後再比對編號；
  // revision 與時間檢查仍在提交時進行。
  return userId === undefined || row.userId === userId;
}

function isControlCharacter(character: string): boolean {
  const code = character.charCodeAt(0);
  return code < 32 || code === 127;
}

function checkedOwner(ownerKey: string): string {
  if (typeof ownerKey !== 'string' || ownerKey.length > 200 || [...ownerKey].some(isControlCharacter) ||
    !/^(?:platform:pa_[A-Za-z0-9_-]+|firebase:[^\s/]{1,128})$/.test(ownerKey)) {
    throw new NuniError(401, 'SIGN_IN_REQUIRED');
  }
  return ownerKey;
}

function hash(value: string): string { return createHash('sha256').update(value).digest('hex'); }

function checkedRevision(value: unknown): asserts value is string | null {
  if (value !== null && (typeof value !== 'string' || !REVISION.test(value))) {
    throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
  }
}

/** 每間學校的帳號格式都不同：只去掉前後空白，原樣交給 TronClass 判斷。 */
function checkedAccount(value: unknown): string {
  const account = typeof value === 'string' && value.length <= 100 ? normalizeTronClassLoginAccount(value) : null;
  if (!account) throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
  return account;
}

/** 限制登入次數用的帳號鍵。靜宜沿用舊的鍵，別校加上學校代號，避免不同學校同名帳號互相影響。 */
function loginAccountKey(schoolId: string, account: string): string {
  const lowered = account.toLowerCase();
  if (schoolId === 'pu') return canonicalizePuStudentId(lowered) ?? lowered.replace(/@pu\.edu\.tw$/, '');
  return `${schoolId}:${lowered}`;
}

function registeredSchoolId(value: unknown): value is string {
  return typeof value === 'string' && getTronClassLoginSchool(value)?.schoolId === value;
}

function cookies(value: unknown): Record<string, string> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (!entries.length || entries.length > 100 || entries.some(([name, item]) =>
    !name || name.length > 200 || /[\s;=]/.test(name) || [...name].some(isControlCharacter) ||
    typeof item !== 'string' || !item || item.length > MAX_COOKIES_BYTES || item.includes(';') || [...item].some(isControlCharacter))) return null;
  if (Buffer.byteLength(JSON.stringify(value), 'utf8') > MAX_COOKIES_BYTES) return null;
  return Object.fromEntries(entries) as Record<string, string>;
}

function stored(snapshot: Snapshot, ownerKey: string): StoredBinding | null {
  if (!snapshot.exists) return null;
  const row = snapshot.data();
  // Account deletion replaces the record with a permanent, credential-free
  // barrier. Never treat it as an unbound account or allow a later login CAS.
  if (row?.state === 'closed' && row.ownerHash === hash(ownerKey)) {
    throw new NuniError(401, 'SIGN_IN_REQUIRED');
  }
  if (!row || row.ownerKey !== ownerKey || !registeredSchoolId(row.schoolId) ||
    typeof row.revision !== 'string' || !REVISION.test(row.revision) ||
    !['connected', 'disconnected'].includes(String(row.state)) ||
    typeof row.updatedAt !== 'number' || !Number.isSafeInteger(row.updatedAt) || row.updatedAt < 0 ||
    !Number.isFinite(new Date(row.updatedAt).getTime())) unavailable();
  if (row.state === 'connected' && (
    typeof row.account !== 'string' || !row.account || row.account.length > 100 ||
    typeof row.userId !== 'number' || !Number.isSafeInteger(row.userId) || row.userId <= 0 ||
    !(row.userName === null || (typeof row.userName === 'string' && row.userName.length <= 200)) ||
    typeof row.expiresAt !== 'number' || !Number.isSafeInteger(row.expiresAt) || row.expiresAt <= row.updatedAt ||
    !Number.isFinite(new Date(row.expiresAt).getTime()) ||
    // Rows written before renewal existed have no connectedAt; their login time is updatedAt.
    !(row.connectedAt === undefined || (typeof row.connectedAt === 'number' && Number.isSafeInteger(row.connectedAt) &&
      row.connectedAt > 0 && row.connectedAt <= row.updatedAt)) ||
    !(row.renewedAt === undefined || (typeof row.renewedAt === 'number' && Number.isSafeInteger(row.renewedAt) &&
      row.renewedAt > 0)) ||
    typeof row.sealedCookies !== 'string' || row.sealedCookies.length > 50_000)) unavailable();
  return row as StoredBinding;
}

function publicStatus(row: StoredBinding | null, now: number): TronClassBindingStatus {
  const linked = row?.state === 'connected';
  return {
    schoolId: linked ? row!.schoolId : 'pu', connected: !!linked && row!.expiresAt! > now,
    revision: row?.revision ?? null,
    account: linked ? row!.account! : null,
    userName: linked ? row!.userName ?? null : null,
    expiresAt: linked ? new Date(row!.expiresAt!).toISOString() : null,
    studentKey: null,
  };
}

type LoginAttempt = number | { timestamp: number; id: string };

export function tronClassLoginAttemptTimestamp(entry: unknown): number {
  const timestamp = typeof entry === 'object' && entry !== null &&
    'id' in entry && typeof entry.id === 'string' && REVISION.test(entry.id) &&
    'timestamp' in entry ? entry.timestamp : entry;
  return typeof timestamp === 'number' && Number.isSafeInteger(timestamp) && timestamp >= 0 ? timestamp : NaN;
}

function recentAttempts(snapshot: Snapshot, now: number, limit: number): LoginAttempt[] {
  if (!snapshot.exists) return [];
  const value = snapshot.data()?.timestamps;
  if (!Array.isArray(value) || value.length > limit || value.some((entry) => {
    const timestamp = tronClassLoginAttemptTimestamp(entry);
    return !Number.isFinite(timestamp) || timestamp > now;
  })) unavailable();
  return (value as LoginAttempt[]).filter((entry) => tronClassLoginAttemptTimestamp(entry) > now - TRONCLASS_LOGIN_WINDOW_MS);
}

function assertRetentionEnabled(schedulerReady: boolean, closureReady: boolean): void {
  if (process.env.TRONCLASS_RETENTION_ENABLED !== 'true' || !schedulerReady) {
    throw new NuniError(503, 'TRONCLASS_RETENTION_REQUIRED');
  }
  // 平台帳號硬刪後只能靠帳號關閉 outbox 清理；worker 設定未通過同一份驗證時，不保存新的校方 session。
  if (!closureReady) {
    throw new NuniError(503, 'TRONCLASS_RETENTION_REQUIRED');
  }
}

/** Owns independent LMS connections; never creates a school membership or an e-campus session. */
export function createTronClassBindingService(dependencies: TronClassBindingDependencies = {}) {
  const now = dependencies.now ?? Date.now;
  const lifetime = () => dependencies.lifetime ?? readTronClassBindingLifetime();
  const getStore = async (): Promise<TronClassBindingStore> => {
    const db = dependencies.db ?? await (dependencies.getStore ?? (async () =>
      (await getFirebaseAdmin())?.db as unknown as TronClassBindingStore ?? null))();
    if (!db) unavailable();
    return db;
  };
  const key = (): Buffer => {
    const secret = dependencies.encryptionSecret ?? process.env.TRONCLASS_SESSION_SECRET ?? process.env.BFF_SESSION_SECRET;
    if (!secret || secret.trim().length < 32) throw new NuniError(503, 'TRONCLASS_CONFIGURATION_REQUIRED');
    return createHash('sha256').update(`nuni-tronclass-session-v1\0${secret}`).digest();
  };
  const bindingRef = (db: TronClassBindingStore, ownerKey: string) =>
    db.doc(`_tronClassBindings/${hash(checkedOwner(ownerKey))}`);
  const seal = (ownerKey: string, revision: string, value: Record<string, string>) => {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key(), iv);
    cipher.setAAD(Buffer.from(JSON.stringify(['tronclass:lms-cookies:v2', ownerKey, revision])));
    const encrypted = Buffer.concat([cipher.update(JSON.stringify(value), 'utf8'), cipher.final()]);
    return ['v2', iv.toString('base64url'), encrypted.toString('base64url'), cipher.getAuthTag().toString('base64url')].join('.');
  };
  const unseal = (row: StoredBinding): Record<string, string> => {
    const encryptionKey = key();
    try {
      const [version, ...parts] = row.sealedCookies!.split('.');
      // Legacy jars have no provenance and may contain CAS identity cookies.
      if (version !== 'v2' || parts.length !== 3) reconnect();
      const [iv, encrypted, tag] = parts.map((part) => Buffer.from(part, 'base64url'));
      if (iv.length !== 12 || tag.length !== 16 || encrypted.length > MAX_COOKIES_BYTES ||
        [iv, encrypted, tag].some((bytes, index) => bytes.toString('base64url') !== parts[index])) reconnect();
      const cipher = createDecipheriv('aes-256-gcm', encryptionKey, iv);
      cipher.setAAD(Buffer.from(JSON.stringify(['tronclass:lms-cookies:v2', row.ownerKey, row.revision])));
      cipher.setAuthTag(tag);
      const value = cookies(JSON.parse(Buffer.concat([cipher.update(encrypted), cipher.final()]).toString('utf8')));
      if (!value) reconnect();
      return value;
    } catch { reconnect(); }
  };
  const read = async (ownerKey: string) => {
    const db = await getStore();
    return stored(await bindingRef(db, ownerKey).get(), ownerKey);
  };

  const getStatus = async (ownerKey: string): Promise<TronClassBindingStatus> => {
    const row = await read(ownerKey);
    const status = publicStatus(row, now());
    if (status.connected) {
      try { unseal(row!); }
      catch (error) {
        if (error instanceof NuniError && error.code === 'TRONCLASS_RECONNECT_REQUIRED') return { ...status, connected: false };
        throw error;
      }
      return { ...status, studentKey: studentKey(row!) };
    }
    return status;
  };

  // Stable only for the same verified school student and nuni owner. Neither
  // the supplied account spelling nor a numeric school ID is exposed as a key.
  const studentKey = (row: StoredBinding): string => createHmac('sha256', key())
    .update(JSON.stringify(['tronclass-draft-student:v1', row.ownerKey, row.schoolId, row.userId]))
    .digest('hex');

  const connect = async (ownerKey: string, input: TronClassConnectInput, signal?: AbortSignal): Promise<TronClassBindingStatus> => {
    const cancelled = () => new NuniError(499, 'TRONCLASS_LOGIN_CANCELLED');
    const check = () => { if (signal?.aborted) throw cancelled(); };
    const wait = async <T>(work: () => Promise<T>): Promise<T> => {
      check();
      if (!signal) return work();
      let rejectCancellation!: (reason: NuniError) => void;
      const cancellation = new Promise<never>((_, reject) => { rejectCancellation = reject; });
      const abort = () => rejectCancellation(cancelled());
      signal.addEventListener('abort', abort, { once: true });
      try {
        // A custom provider may ignore the signal. Its eventual result must
        // never continue into the binding transaction after caller departure.
        return await Promise.race([Promise.resolve().then(() => { check(); return work(); }), cancellation]);
      } finally {
        signal.removeEventListener('abort', abort);
      }
    };
    check();
    checkedOwner(ownerKey);
    const school = input ? enabledTronClassLoginSchool(input.schoolId) : null;
    if (!input || !school || Object.keys(input).some((field) =>
      !['schoolId', 'account', 'password', 'expectedRevision'].includes(field)) ||
      typeof input.password !== 'string' || !input.password || input.password.length > 1024) {
      throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
    }
    checkedRevision(input.expectedRevision);
    const expectedRevision = input.expectedRevision;
    const account = checkedAccount(input.account);
    const attemptStartedAt = now();
    const { isTronClassRetentionSchedulerReady, waitForTronClassRetentionFirstSweep } =
      await wait(() => import('./tronClassRetentionScheduler'));
    if (process.env.TRONCLASS_RETENTION_ENABLED === 'true' && !isTronClassRetentionSchedulerReady()) {
      await wait(waitForTronClassRetentionFirstSweep);
    }
    // A platform account also needs a verified closure pipeline (outbox, worker
    // privileges and triggers), proven by a recent successful worker batch.
    const platformClosure = ownerKey.startsWith('platform:')
      ? await wait(async () => {
        const [{ readTronClassPlatformClosureConfig }, scheduler] = await Promise.all([
          import('./tronClassPlatformClosure'), import('./tronClassPlatformClosureScheduler'),
        ]);
        return { readTronClassPlatformClosureConfig, ...scheduler };
      })
      : null;
    if (platformClosure && platformClosure.readTronClassPlatformClosureConfig(process.env) !== null &&
      !platformClosure.isTronClassPlatformClosureSchedulerReady()) {
      await wait(platformClosure.waitForTronClassPlatformClosureFirstBatch);
    }
    const closureCaughtUp = platformClosure &&
      platformClosure.readTronClassPlatformClosureConfig(process.env) !== null
      ? await wait(platformClosure.ensureTronClassPlatformClosureCatchUp)
      : true;
    check();
    const closureReady = () => platformClosure === null ||
      (platformClosure.readTronClassPlatformClosureConfig(process.env) !== null &&
        platformClosure.isTronClassPlatformClosureSchedulerReady() && closureCaughtUp);
    assertRetentionEnabled(isTronClassRetentionSchedulerReady(), closureReady());
    const encryptionKey = key();
    const db = await wait(getStore);
    check();
    const ref = bindingRef(db, ownerKey);
    const rateId = (kind: string, ...values: string[]) => createHmac('sha256', encryptionKey)
      .update(JSON.stringify(['tronclass-login:v1', kind, ...values])).digest('hex');
    const accountKey = loginAccountKey(school.schoolId, account);
    const budgets = [
      { ref: db.doc(`_tronClassLoginAttempts/${rateId('owner', ownerKey)}`), scope: 'owner', limit: TRONCLASS_OWNER_LOGIN_LIMIT },
      { ref: db.doc(`_tronClassLoginAttempts/${rateId('owner-account', ownerKey, accountKey)}`), scope: 'owner-account', limit: TRONCLASS_ACCOUNT_LOGIN_LIMIT },
      { ref: db.doc(`_tronClassLoginAttempts/${rateId('target-account', accountKey)}`), scope: 'target-account', limit: TRONCLASS_TARGET_LOGIN_LIMIT },
    ];
    const attemptId = randomBytes(16).toString('hex');
    const budgetRow = (scope: string, timestamps: LoginAttempt[], at: number) => ({
      ...(scope === 'target-account' ? {} : { ownerKey }), scope, timestamps,
      purgeAt: new Date(timestamps.length ? Math.max(...timestamps.map(tronClassLoginAttemptTimestamp)) + TRONCLASS_LOGIN_WINDOW_MS : at),
    });
    await db.runTransaction(async (transaction) => {
      check();
      const [binding, ...snapshots] = await Promise.all([
        transaction.get(ref), ...budgets.map((budget) => transaction.get(budget.ref)),
      ]);
      check();
      const currentBinding = stored(binding, ownerKey);
      if ((currentBinding?.revision ?? null) !== expectedRevision &&
        !sameBoundAccount(currentBinding)) changed();
      const timestamp = now();
      const attemptsByBudget = budgets.map(({ limit }, index) => {
        const attempts = recentAttempts(snapshots[index], timestamp, limit);
        if (attempts.length >= limit) {
          const oldest = Math.min(...attempts.map(tronClassLoginAttemptTimestamp));
          const remaining = Math.max(1, oldest + TRONCLASS_LOGIN_WINDOW_MS - timestamp);
          throw new NuniError(429, 'TRONCLASS_LOGIN_RATE_LIMITED', remaining);
        }
        return attempts;
      });
      budgets.forEach(({ ref, scope }, index) => {
        transaction.set(ref, budgetRow(scope, [...attemptsByBudget[index], { timestamp, id: attemptId }], timestamp));
      });
    });
    const refundAttempt = () => db.runTransaction(async (transaction) => {
      const snapshots = await Promise.all(budgets.map((budget) => transaction.get(budget.ref)));
      const at = now();
      budgets.forEach(({ ref, scope, limit }, index) => {
        const attempts = recentAttempts(snapshots[index], at, limit);
        const remaining = attempts.filter((attempt) => typeof attempt === 'number' || attempt.id !== attemptId);
        // Cleanup may already have removed the row. Never recreate it on refund.
        if (remaining.length !== attempts.length) transaction.set(ref, budgetRow(scope, remaining, at));
      });
    });
    check();
    let session: TronClassSession;
    try {
      const login = dependencies.login ?? createPuCampusGateway({ school }).loginTronClass;
      // 不從輸入的帳號猜學生或老師；這個連線也不保存角色。
      session = await wait(() => login(account, input.password, {
        timeoutMs: 25_000, hopTimeoutMs: 10_000, signal,
      }));
    } catch (error) {
      check();
      if (error instanceof PuCampusError && error.kind === 'credentials') {
        throw new NuniError(401, 'TRONCLASS_INVALID_CREDENTIALS');
      }
      if (error instanceof PuCampusError && error.loginNotDelivered) {
        // The school never received this attempt. Refund only its unique debit,
        // but do not keep a departed caller waiting on Firestore cleanup.
        await wait(refundAttempt);
        check();
      }
      throw new NuniError(502, 'TRONCLASS_LOGIN_UNAVAILABLE');
    }
    check();
    const verifiedCookies = cookies(session?.cookies);
    if (!verifiedCookies || !Number.isSafeInteger(session?.userId) || session.userId! <= 0) {
      throw new NuniError(502, 'TRONCLASS_IDENTITY_UNVERIFIED');
    }
    const timestamp = now();
    const revision = randomBytes(16).toString('hex');
    const row: StoredBinding = {
      ownerKey, schoolId: school.schoolId, revision, state: 'connected', account,
      userId: session.userId!,
      userName: typeof session.userName === 'string' ? [...session.userName].filter(character => !isControlCharacter(character)).join('').trim().slice(0, 200) || null : null,
      updatedAt: timestamp, connectedAt: timestamp, expiresAt: timestamp + lifetime().idleMs,
      purgeAt: new Date(timestamp + lifetime().idleMs),
      sealedCookies: seal(ownerKey, revision, verifiedCookies),
    };
    await db.runTransaction(async (transaction) => {
      check();
      const current = stored(await transaction.get(ref), ownerKey);
      // Re-check inside every Firestore transaction attempt after its read;
      // abort before this write must not replace or establish a connection.
      check();
      if ((current?.revision ?? null) !== expectedRevision) {
        if (!sameBoundAccount(current, session.userId!)) changed();
        // A same-account reconnect may use a stale CAS token, but it cannot
        // replace credentials that landed after this attempt started.
        if ((current?.updatedAt ?? 0) >= attemptStartedAt) changed();
      }
      const revocation = await planTronClassSchoolGrantRevocation({
        doc: path => db.doc(path), read: grantRef => transaction.get(grantRef),
        ownerKey, expectedRevision: current?.revision ?? null, revokedAt: timestamp,
      });
      check();
      assertRetentionEnabled(isTronClassRetentionSchedulerReady(), closureReady());
      for (const write of revocation.writes) transaction.set(write.ref, write.data);
      transaction.set(ref, row);
    });
    check();
    // The commit is already durable. Stop waiting on a stalled final read if
    // the caller leaves; a later status request can recover the committed session.
    const current = await wait(() => readCurrent(ownerKey, revision, session.userId!));
    check();
    // A revision identifies one immutable verified school session. Do not
    // publish the locally committed snapshot if its metadata has since changed.
    // Agent consent may change independently without replacing that session.
    if (current.account !== row.account || current.userName !== row.userName ||
      current.updatedAt !== row.updatedAt || current.expiresAt !== row.expiresAt ||
      current.sealedCookies !== row.sealedCookies) changed();
    const status = publicStatus(current, now());
    if (!status.connected) reconnect();
    return { ...status, studentKey: studentKey(current) };
  };

  const disconnect = async (ownerKey: string, expectedRevision: string | null): Promise<TronClassBindingStatus> => {
    checkedOwner(ownerKey);
    checkedRevision(expectedRevision);
    const db = await getStore();
    const ref = bindingRef(db, ownerKey);
    // 中斷後不屬於任何學校的連線；沿用舊資料的 'pu'。
    const tombstone: StoredBinding = {
      ownerKey, schoolId: 'pu', revision: randomBytes(16).toString('hex'), state: 'disconnected', updatedAt: now(),
    };
    await db.runTransaction(async (transaction) => {
      const current = stored(await transaction.get(ref), ownerKey);
      if ((current?.revision ?? null) !== expectedRevision) changed();
      const revocation = await planTronClassSchoolGrantRevocation({
        doc: path => db.doc(path), read: grantRef => transaction.get(grantRef),
        ownerKey, expectedRevision: current?.revision ?? null, revokedAt: tombstone.updatedAt,
      });
      // Retain a new revision to prevent an in-flight first connection from resurrecting after unlink.
      for (const write of revocation.writes) transaction.set(write.ref, write.data);
      transaction.set(ref, tombstone);
    });
    // Another device may reconnect after our transaction commits. Do not
    // publish an obsolete disconnected revision over its newer session.
    const current = stored(await ref.get(), ownerKey);
    if (!current || current.revision !== tombstone.revision ||
      current.state !== 'disconnected' || current.updatedAt !== tombstone.updatedAt) changed();
    return publicStatus(current, now());
  };

  const requireSchoolBinding = async (ownerKey: string, sourceRevision?: string,
    options: { preferReconnect?: boolean } = {}): Promise<TronClassSchoolBoundSession> => {
    if (sourceRevision !== undefined) checkedRevision(sourceRevision);
    const row = await read(ownerKey);
    // Device snapshots refresh on known revision changes; Agent authorization
    // instead preserves its reconnect-required response for inactive bindings.
    // Both paths reject a stale revision before decrypting any credentials.
    const revisionChanged = row && sourceRevision !== undefined && row.revision !== sourceRevision;
    if (!options.preferReconnect && revisionChanged) changed();
    if (row?.state !== 'connected' || !(row.expiresAt! > now())) reconnect();
    if (revisionChanged) changed();
    return { schoolId: row.schoolId, revision: row.revision, account: row.account!, userId: row.userId!,
      userName: row.userName ?? null, cookies: unseal(row), expiresAt: new Date(row.expiresAt!).toISOString() };
  };

  /** 課程、作業等讀取用：只交出靜宜的連線，別校的連線在支援前一律拒絕。 */
  const requireBinding = async (ownerKey: string, sourceRevision?: string,
    options: { preferReconnect?: boolean } = {}): Promise<TronClassBoundSession> => {
    const bound = await requireSchoolBinding(ownerKey, sourceRevision, options);
    if (bound.schoolId !== 'pu') schoolNotSupported();
    return { ...bound, schoolId: 'pu' };
  };

  /**
   * 唯讀的課程、作業、公告、成績和考試用：目前有開放 TronClass 登入的學校才可以讀。
   * 清單上但還沒開放的學校不行。交作業、點名、下載和助理代辦仍用 requireBinding，只限靜宜。
   */
  const requireReadBinding = async (ownerKey: string, sourceRevision?: string,
    options: { preferReconnect?: boolean } = {}): Promise<TronClassSchoolBoundSession> => {
    const bound = await requireSchoolBinding(ownerKey, sourceRevision, options);
    if (!enabledTronClassLoginSchool(bound.schoolId)) schoolNotSupported();
    return bound;
  };

  const readCurrent = async (ownerKey: string, revision: string, studentId?: number): Promise<StoredBinding> => {
    checkedRevision(revision);
    const current = await read(ownerKey);
    if (!current || current.revision !== revision || current.state !== 'connected' ||
      (studentId !== undefined && current.userId !== studentId)) changed();
    if (!(current.expiresAt! > now())) reconnect();
    // A matching revision alone does not prove that its encrypted session is
    // still usable (for example, after a secret rotation or damaged payload).
    // Fail closed before callers publish results from an earlier session.
    unseal(current);
    return current;
  };

  const assertCurrent = async (ownerKey: string, revision: string, studentId?: number): Promise<void> => {
    await readCurrent(ownerKey, revision, studentId);
  };

  /** Persist an authenticated profile's rotation without changing identity or extending its lifetime. */
  const refreshCookies = async (
    ownerKey: string, bound: TronClassSchoolBoundSession, updatedCookies: Readonly<Record<string, string>>,
  ): Promise<void> => {
    checkedOwner(ownerKey);
    checkedRevision(bound.revision);
    const expected = cookies(bound.cookies);
    const next = cookies(updatedCookies);
    if (!registeredSchoolId(bound.schoolId) || !Number.isSafeInteger(bound.userId) || bound.userId <= 0 || !expected || !next ||
        Object.keys(next).filter(name => name.toLowerCase() === 'session').length !== 1 || !next.session ||
        Object.entries(next).some(([name, value]) => !/^[!#$%&'*+.^_`|~0-9A-Za-z-]{1,200}$/.test(name) ||
          !/^[\x21-\x3a\x3c-\x7e]+$/u.test(value))) {
      throw new NuniError(502, 'TRONCLASS_IDENTITY_UNVERIFIED');
    }
    const revision = bound.revision, userId = bound.userId, account = bound.account;
    const sameCookies = (left: Record<string, string>, right: Record<string, string>) =>
      Object.keys(left).length === Object.keys(right).length &&
      Object.entries(left).every(([name, value]) => Object.hasOwn(right, name) && right[name] === value);
    const db = await getStore();
    const ref = bindingRef(db, ownerKey);
    await db.runTransaction(async transaction => {
      const current = stored(await transaction.get(ref), ownerKey);
      if (!current || current.state !== 'connected' || current.revision !== revision ||
          current.schoolId !== bound.schoolId || current.userId !== userId || current.account !== account) changed();
      if (!(current.expiresAt! > now())) reconnect();
      const live = unseal(current);
      // Another authenticated read may have rotated cookies on this same
      // revision. Its credentials must not be overwritten by an older reply.
      if (!sameCookies(live, expected)) throw new NuniError(409, 'TRONCLASS_COOKIE_REFRESH_CONFLICT');
      if (sameCookies(live, next)) return;
      transaction.set(ref, { ...current, sealedCookies: seal(ownerKey, revision, next) });
    });
  };

  /**
   * Slide the deadline after the school accepted this exact stored session.
   * The revision, sealed cookies and agent grant are kept: the verified school
   * identity has not changed, so open pages and in-flight reads stay valid.
   * Never resurrects a replaced, disconnected, closed or already expired row,
   * never shortens a deadline, and never passes the absolute limit.
   * Returns the deadline now in force, or null when this revision is not live.
   */
  const renew = async (ownerKey: string, revision: string): Promise<string | null> => {
    checkedRevision(revision);
    const { idleMs, maxMs } = lifetime();
    const db = await getStore();
    const ref = bindingRef(db, ownerKey);
    return db.runTransaction(async (transaction) => {
      const current = stored(await transaction.get(ref), ownerKey);
      const at = now();
      if (current?.state !== 'connected' || current.revision !== revision || !(current.expiresAt! > at)) return null;
      const connectedAt = current.connectedAt ?? current.updatedAt;
      const next = Math.min(at + idleMs, connectedAt + maxMs);
      if (next - current.expiresAt! < TRONCLASS_BINDING_RENEW_STEP_MS) return new Date(current.expiresAt!).toISOString();
      // updatedAt stays the login time: a same-account reconnect that started
      // before this renewal must still be able to replace the credentials.
      transaction.set(ref, {
        ...current, connectedAt, renewedAt: Math.max(at, current.updatedAt), expiresAt: next, purgeAt: new Date(next),
      });
      return new Date(next).toISOString();
    });
  };

  /**
   * The school rejected this exact stored session. End it now so every device
   * and tab sees the same status, and let retention remove the dead cookies.
   */
  const expire = async (ownerKey: string, revision: string): Promise<void> => {
    checkedRevision(revision);
    const db = await getStore();
    const ref = bindingRef(db, ownerKey);
    await db.runTransaction(async (transaction) => {
      const current = stored(await transaction.get(ref), ownerKey);
      const at = now();
      if (current?.state !== 'connected' || current.revision !== revision || !(current.expiresAt! > at)) return;
      const ended = Math.max(at, current.updatedAt + 1);
      if (ended >= current.expiresAt!) return;
      transaction.set(ref, { ...current, expiresAt: ended, purgeAt: new Date(ended) });
    });
  };

  return {
    getStatus, connect, disconnect, requireBinding, requireReadBinding, requireSchoolBinding, assertCurrent, refreshCookies, renew, expire,
  };
}

export type TronClassBindingService = ReturnType<typeof createTronClassBindingService>;
