import 'server-only';
import { createHash, randomUUID } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { NuniError } from '@campus/shared/src/nuni';
import { TRONCLASS_SCHOOL_AUTHORITY_VERSION } from '@campus/shared/src/tronClassSchoolSessionGrant';
import { boundedJson } from '../nuni/server';
import { isTronClassIntegrationEnabled } from '../tronClassIntegrationEnabled';
import { getFirebaseAdmin, readServiceAccountSigner } from './firebaseAdmin';
import { signFirebaseCustomToken } from './firebaseCustomToken';
import { authenticateTronClassActor, type TronClassActor } from './tronClassIntegrationAuth';
import { assertTronClassPlatformOwner } from './tronClassPlatformOwner';
import {
  createTronClassBindingService, type TronClassBoundSession, type TronClassSchoolBoundSession,
} from './tronClassBinding';
import {
  tronClassBoundAccountLabel, verifyTronClassSchoolIdentity, type TronClassSchoolIdentity,
} from './tronClassSchoolIdentity';
import { enabledTronClassLoginSchool } from './tronClassLoginSchoolPolicy';
import { writeSchoolLoginProfile, type SchoolLoginFirestore } from './schoolLoginProfile';
import {
  buildPuStudentEmail, buildPuStudentUid, buildPuTeacherUid, buildPuTronClassUid,
  canonicalizePuCampusAccount, canonicalizePuStudentId,
} from './puIdentity';
import { createUidRateLimiter } from './uidRateLimit';
import { scheduleAfterResponse } from './scheduleAfterResponse';
import { matchTronClassCourses, recordTronClassCourseMatches, type CourseMatchFirestore } from './tronClassCourseMatching';

export const TRONCLASS_SCHOOL_IDENTITY_LIFETIME_MS = 24 * 60 * 60 * 1000;
const revisionPattern = /^[a-f0-9]{32}$/;
const limiter = createUidRateLimiter({ requestsPerMinute: 6 });
type Bindings = Pick<ReturnType<typeof createTronClassBindingService>, 'requireSchoolBinding' | 'assertCurrent' | 'refreshCookies'>;
type Mint = (uid: string, claims: Record<string, string>) => Promise<string>;
export type CourseMatcher = (input: {
  bound: TronClassBoundSession;
  uid: string;
  grantId: string;
  issuanceId: string;
  signal: AbortSignal;
}) => Promise<unknown>;
type AfterResponse = (task: () => Promise<void>) => void;

const COURSE_MATCH_TIMEOUT_MS = 25_000;

/** Read the user's own course list over the verified TronClass session and record their role per course. */
async function matchCoursesFromTronClass({ bound, uid, grantId, issuanceId, signal }: Parameters<CourseMatcher>[0]) {
  const [{ tronClassLmsReadonlySource }, admin] = await Promise.all([
    import('./tronClassLmsSource'),
    getFirebaseAdmin(),
  ]);
  if (!admin?.db) return;
  const rows: unknown[] = [];
  let complete = true;
  for (const status of ['ongoing', 'upcoming'] as const) {
    try {
      const raw = await tronClassLmsReadonlySource.fetchCourses(
        bound.cookies, { userId: bound.userId, status }, { signal, timeoutMs: COURSE_MATCH_TIMEOUT_MS },
      );
      if (!Array.isArray(raw)) { complete = false; break; }
      rows.push(...raw);
    } catch (error) {
      if (status === 'ongoing') throw error;
      complete = false;
    }
  }
  const result = matchTronClassCourses(rows, bound.userId);
  await recordTronClassCourseMatches(admin.db as unknown as CourseMatchFirestore, {
    uid, grantId, issuanceId, bindingRevision: bound.revision, tronClassUserId: bound.userId,
    result: complete ? result : { matches: result.matches, complete: false },
  });
}

export type TronClassSchoolSessionDependencies = {
  authenticate?: typeof authenticateTronClassActor;
  bindings?: Bindings;
  verifyIdentity?: typeof verifyTronClassSchoolIdentity;
  verifyOwner?: typeof assertTronClassPlatformOwner;
  db?: SchoolLoginFirestore;
  mint?: Mint;
  now?: () => number;
  rateLimit?: (ownerKey: string) => void;
  /** Tests inject a fake db; the course match then runs only when injected too. */
  matchCourses?: CourseMatcher | null;
  afterResponse?: AfterResponse;
};

function hash(value: string): string { return createHash('sha256').update(value).digest('hex'); }
function cancelled(signal: AbortSignal): void {
  if (signal.aborted) throw new NuniError(499, 'CAMPUS_LOGIN_CANCELLED');
}
function conflict(): never { throw new NuniError(409, 'TRONCLASS_CAMPUS_ACCOUNT_CONFLICT'); }
function changed(): never { throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED'); }
function reconnect(): never { throw new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'); }
function timestampMillis(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (value && typeof value === 'object' && 'toMillis' in value && typeof value.toMillis === 'function') {
    return value.toMillis();
  }
  return NaN;
}

const uidPattern = /^[^\s/\x00-\x1f\x7f]{1,128}$/;
/** 別校學生的學號與 TronClass 使用者編號；格式和 tronClassSchoolIdentity 一致。 */
const OTHER_SCHOOL_STUDENT_NUMBER = /^[a-z0-9]{4,20}$/;
const TRONCLASS_SUBJECT = /^[1-9][0-9]{0,15}$/;

/**
 * 別校的網站帳號：學生用 TronClass 回傳的學號（學校代號-學號），
 * 沒有學號的人（例如老師）用學校代號加 TronClass 使用者編號（學校代號-tc-編號）。
 * 和靜宜同一個規則，但別校沒有學號登入入口或舊手機版，所以沒有舊帳號要沿用。
 */
async function resolveOtherSchoolAccount(db: SchoolLoginFirestore, identity: TronClassSchoolIdentity, sourceKey: string) {
  if (identity.role === 'unknown') throw new NuniError(403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED');
  const studentId = identity.role === 'student' && typeof identity.studentId === 'string' &&
    OTHER_SCHOOL_STUDENT_NUMBER.test(identity.studentId) ? identity.studentId : null;
  if (identity.role === 'student' && !studentId) throw new NuniError(502, 'CAMPUS_IDENTITY_UNVERIFIED');
  if (!TRONCLASS_SUBJECT.test(identity.subject)) throw new NuniError(502, 'CAMPUS_IDENTITY_UNVERIFIED');
  const uid = await db.runTransaction(async tx => {
    const mapped = await tx.get(db.doc(`_tronClassSchoolSubjects/${sourceKey}`));
    if (mapped.exists) {
      const value = mapped.data().uid;
      if (typeof value !== 'string' || !uidPattern.test(value) || !value.startsWith(`${identity.schoolId}-`)) conflict();
      return value;
    }
    return studentId ? `${identity.schoolId}-${studentId}` : `${identity.schoolId}-tc-${identity.subject}`;
  });
  return { uid, email: identity.email ?? '', studentId };
}

/**
 * 網站內部帳號只從 TronClass 回傳的資料決定，不解析使用者輸入的帳號：
 * 1. 這個 TronClass 使用者以前登入過：沿用當時的帳號。
 * 2. 學生：用 TronClass 個人資料回傳的學號開帳號（pu-學號），和學號登入入口、
 *    舊手機版更新與宿舍查核是同一個帳號，先走哪個入口都不會分成兩個帳號。
 * 3. 沒有學號的人（例如老師）：之前用校內帳號登入過的舊帳號沿用，
 *    否則用學校代號加 TronClass 使用者編號。
 * 不搬移任何既有資料。交易內仍會再檢查一次，兩個分頁同時登入也不會分成兩個帳號。
 */
async function resolveSchoolAccount(db: SchoolLoginFirestore, identity: TronClassSchoolIdentity, sourceKey: string) {
  if (identity.schoolId !== 'pu') return resolveOtherSchoolAccount(db, identity, sourceKey);
  if (identity.role === 'unknown') throw new NuniError(403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED');
  const studentId = identity.role === 'student' ? canonicalizePuStudentId(identity.studentId) : null;
  // 學生證與校內規則都需要學號；學校沒給學號就不能當成學生登入。
  if (identity.role === 'student' && !studentId) throw new NuniError(502, 'CAMPUS_IDENTITY_UNVERIFIED');
  const schoolNumber = canonicalizePuCampusAccount(identity.schoolNumber);
  const legacyUid = studentId ? buildPuStudentUid(studentId)
    : schoolNumber && !canonicalizePuStudentId(schoolNumber) ? buildPuTeacherUid(schoolNumber) : null;
  const uid = await db.runTransaction(async tx => {
    const mapped = await tx.get(db.doc(`_tronClassSchoolSubjects/${sourceKey}`));
    if (mapped.exists) {
      const value = mapped.data().uid;
      if (typeof value !== 'string' || !uidPattern.test(value)) conflict();
      return value;
    }
    if (studentId) return legacyUid;
    if (legacyUid && (await tx.get(db.doc(`users/${legacyUid}`))).exists) return legacyUid;
    return buildPuTronClassUid(identity.subject);
  });
  if (!uid) throw new NuniError(502, 'CAMPUS_IDENTITY_UNVERIFIED');
  return { uid, email: identity.email ?? (studentId ? buildPuStudentEmail(studentId) : ''), studentId };
}

const platformOwnerPattern = /^platform:pa_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

/** Keep the canonical school UID separate from platform credential ownership.
 * Only the SQL-confirmed platform actor may establish platformOwnerKey.
 * An independent school login can use the same UID without claiming that owner.
 * Conflicting legacy platform records require reconciliation, never first-writer adoption.
 */
function identityRecord(
  records: Array<Record<string, unknown> | null>,
  uid: string,
  sourceKey: string,
  actor: TronClassActor,
  schoolId: string,
): Record<string, unknown> {
  let platformOwnerKey: string | undefined;
  let legacyPlatformOwner: string | undefined;
  for (const record of records) {
    if (!record) continue;
    if (record.uid !== uid || record.schoolId !== schoolId || record.sourceKey !== sourceKey) conflict();
    if (Object.hasOwn(record, 'platformOwnerKey')) {
      const owner = record.platformOwnerKey;
      if (typeof owner !== 'string' || !platformOwnerPattern.test(owner) ||
          (platformOwnerKey && platformOwnerKey !== owner)) conflict();
      platformOwnerKey = owner;
    }
    if (Object.hasOwn(record, 'ownerKey')) {
      const owner = record.ownerKey;
      if (owner === `firebase:${uid}`) continue;
      if (typeof owner !== 'string' || !platformOwnerPattern.test(owner) ||
          (legacyPlatformOwner && legacyPlatformOwner !== owner)) conflict();
      legacyPlatformOwner = owner;
    }
  }
  if (platformOwnerKey && legacyPlatformOwner && platformOwnerKey !== legacyPlatformOwner) conflict();
  if (actor.provider === 'platform') {
    if (!platformOwnerPattern.test(actor.ownerKey) ||
        (platformOwnerKey && platformOwnerKey !== actor.ownerKey) ||
        (legacyPlatformOwner && legacyPlatformOwner !== actor.ownerKey)) conflict();
    platformOwnerKey = actor.ownerKey;
    legacyPlatformOwner = undefined;
  }
  return {
    uid, schoolId, sourceKey,
    ...(platformOwnerKey ? { platformOwnerKey } : {}),
    ...(legacyPlatformOwner ? { ownerKey: legacyPlatformOwner } : {}),
  };
}

/** The source and owner are read only from the authenticated server transports. */
async function writeSchoolIdentity(
  db: SchoolLoginFirestore,
  actor: TronClassActor,
  bound: TronClassSchoolBoundSession,
  identity: TronClassSchoolIdentity,
  verifiedAt: number,
  signal: AbortSignal,
  clock: () => number,
) {
  const sourceKey = hash(`${identity.issuer}\0${identity.subject}`);
  const account = await resolveSchoolAccount(db, identity, sourceKey);
  cancelled(signal);
  // A Firebase account with another UID must use the explicit account-link flow.
  // Never silently move its files, conversations, memberships or credentials.
  if (actor.provider === 'firebase' && actor.ownerKey !== `firebase:${account.uid}`) conflict();
  const grantId = hash(actor.ownerKey);
  const bindingRef = db.doc(`_tronClassBindings/${grantId}`);
  const grantRef = db.doc(`_tronClassSchoolGrants/${grantId}`);
  const identityRef = db.doc(`_tronClassSchoolIdentities/${account.uid}`);
  const sourceRef = db.doc(`_tronClassSchoolSubjects/${sourceKey}`);
  const issuanceId = randomUUID();
  let committedWindow = { verifiedAt, expiresAt: verifiedAt + TRONCLASS_SCHOOL_IDENTITY_LIFETIME_MS };
  // The connection must still be live when this attempt is about to commit, not only
  // when the school reply was verified: a slow read, the profile writer or a retry can
  // cross its expiry. The clock only narrows that window; the proof lifetime below
  // still starts at verifiedAt and is never extended by it.
  const lapsed = (expiresAt: number) => {
    const now = clock();
    if (!Number.isSafeInteger(now)) throw new NuniError(503, 'TRONCLASS_AUTH_UNAVAILABLE');
    return expiresAt <= Math.max(verifiedAt, now);
  };

  // Run the existing profile/membership writer inside the same transaction as
  // identity ownership and binding preconditions. No active grant can survive a
  // failed member check, and a concurrent disconnect invalidates this commit.
  const guardedDb: SchoolLoginFirestore = {
    doc: path => db.doc(path),
    runTransaction: work => db.runTransaction(async tx => {
      cancelled(signal);
      const [binding, previousGrant, previousIdentity, previousSource] = await Promise.all([
        tx.get(bindingRef), tx.get(grantRef), tx.get(identityRef), tx.get(sourceRef),
      ]);
      const current = binding.exists ? binding.data() : null;
      if (!current || current.ownerKey !== actor.ownerKey || current.schoolId !== identity.schoolId ||
          current.state !== 'connected' || current.revision !== bound.revision ||
          current.userId !== bound.userId || typeof current.expiresAt !== 'number' ||
          tronClassBoundAccountLabel(identity.schoolId, current.account) !== identity.account) changed();
      if (lapsed(current.expiresAt)) reconnect();
      const connectionExpiresAt: number = current.expiresAt;
      const canonicalIdentity = identityRecord([
        previousIdentity.exists ? previousIdentity.data() : null,
        previousSource.exists ? previousSource.data() : null,
      ], account.uid, sourceKey, actor, identity.schoolId);
      // Reconnects may refresh this same person. Replacing the school account on
      // an existing platform owner requires an explicit unlink/migration flow.
      if (previousGrant.exists && (previousGrant.data().uid !== account.uid ||
          previousGrant.data().ownerKey !== actor.ownerKey || previousGrant.data().sourceUserId !== bound.userId)) conflict();
      // Another tab may commit a newer proof while this request is waiting for
      // its transaction. Never shorten the lifetime of that already issued token.
      const prior = previousGrant.exists ? previousGrant.data() : null;
      const priorVerifiedAt = timestampMillis(prior?.verifiedAt);
      const priorExpiresAt = timestampMillis(prior?.expiresAt);
      const newestVerifiedAt = prior?.state === 'active' && prior.authorityVersion === TRONCLASS_SCHOOL_AUTHORITY_VERSION &&
        prior.bindingRevision === bound.revision &&
        Number.isSafeInteger(priorVerifiedAt) && Number.isSafeInteger(priorExpiresAt) &&
        priorExpiresAt > priorVerifiedAt && priorExpiresAt - priorVerifiedAt <= TRONCLASS_SCHOOL_IDENTITY_LIFETIME_MS
        ? Math.max(verifiedAt, priorVerifiedAt) : verifiedAt;
      const expiresAt = newestVerifiedAt + TRONCLASS_SCHOOL_IDENTITY_LIFETIME_MS;
      cancelled(signal);
      const result = await work(tx);
      cancelled(signal);
      if (lapsed(connectionExpiresAt)) reconnect();
      tx.set(identityRef, canonicalIdentity);
      tx.set(sourceRef, canonicalIdentity);
      // The grant has its own lifetime. Ordinary LMS cookie expiration does not
      // erase an already verified school identity; an unlink/closure tombstone
      // still revokes this grant immediately through the shared auth checks.
      const role = identity.role;
      const mirror = {
        authorityVersion: TRONCLASS_SCHOOL_AUTHORITY_VERSION,
        issuanceId,
        bindingRevision: bound.revision, expiresAt: new Date(expiresAt), role,
        studentId: account.studentId, ownerKey: actor.ownerKey,
      };
      tx.set(db.doc(`users/${account.uid}`), { tronClassSchoolGrants: { [grantId]: mirror } }, { merge: true });
      tx.set(db.doc(`schools/${identity.schoolId}/members/${account.uid}`),
        { tronClassSchoolGrants: { [grantId]: mirror } }, { merge: true });
      tx.set(grantRef, {
        uid: account.uid, ownerKey: actor.ownerKey, schoolId: identity.schoolId,
        authorityVersion: TRONCLASS_SCHOOL_AUTHORITY_VERSION,
        issuanceId,
        sourceUserId: bound.userId, role, studentId: account.studentId,
        bindingRevision: bound.revision, state: 'active',
        verifiedAt: new Date(newestVerifiedAt), expiresAt: new Date(expiresAt),
      });
      committedWindow = { verifiedAt: newestVerifiedAt, expiresAt };
      if (lapsed(connectionExpiresAt)) reconnect();
      return result;
    }),
  };
  await writeSchoolLoginProfile({
    db: guardedDb,
    uid: account.uid,
    schoolId: identity.schoolId,
    source: 'tronclass',
    profile: {
      email: account.email,
      displayName: identity.displayName || identity.account,
      role: identity.role,
      ...(account.studentId ? { studentId: account.studentId } : {}),
      // TronClass 個人資料帶的系所、年級、班級取代已停用的 E 校園來源；沒給的欄位保留使用者自填值。
      ...(identity.affiliation?.department ? { department: identity.affiliation.department } : {}),
      ...(identity.affiliation?.grade ? { grade: identity.affiliation.grade } : {}),
      ...(identity.affiliation?.className ? { className: identity.affiliation.className } : {}),
      ...(identity.affiliation?.program ? { program: identity.affiliation.program } : {}),
      ...(identity.avatarUrl ? { avatarUrl: identity.avatarUrl } : {}),
    },
    membershipFields: {
      displayName: identity.displayName || identity.account,
      ...(account.studentId ? { studentId: account.studentId } : {}),
      ...(identity.affiliation?.department ? { department: identity.affiliation.department } : {}),
    },
  });
  return { ...account, schoolId: identity.schoolId, role: identity.role, grantId, issuanceId, ...committedWindow };
}

/** A definitive rejection after signing also invalidates already issued tokens.
 * Compare this request's generation so a late failure cannot revoke a newer,
 * independently verified renewal. Keep unrelated owners and profile data intact.
 */
async function revokeRejectedIssuance(
  db: SchoolLoginFirestore,
  actor: TronClassActor,
  school: { uid: string; grantId: string; issuanceId: string; schoolId: string },
  revokedAt: number,
): Promise<void> {
  await db.runTransaction(async tx => {
    const grantRef = db.doc(`_tronClassSchoolGrants/${school.grantId}`);
    const snapshot = await tx.get(grantRef);
    const grant = snapshot.exists ? snapshot.data() : null;
    if (!grant || grant.uid !== school.uid || grant.ownerKey !== actor.ownerKey ||
        grant.issuanceId !== school.issuanceId || grant.schoolId !== school.schoolId ||
        grant.authorityVersion !== TRONCLASS_SCHOOL_AUTHORITY_VERSION) return;
    const refs = [db.doc(`users/${school.uid}`), db.doc(`schools/${school.schoolId}/members/${school.uid}`)];
    const profiles = await Promise.all(refs.map(ref => tx.get(ref)));
    const previousExpiry = timestampMillis(grant.expiresAt);
    tx.set(grantRef, { ...grant, state: 'revoked', revokedAt: new Date(revokedAt),
      expiresAt: new Date(Number.isFinite(previousExpiry) ? Math.min(previousExpiry, revokedAt) : revokedAt) });
    profiles.forEach((profile, index) => {
      const data = profile.exists ? profile.data() : null;
      const value = data?.tronClassSchoolGrants;
      if (!value || typeof value !== 'object' || Array.isArray(value)) return;
      const grants = value as Record<string, unknown>;
      const mirror = grants[school.grantId];
      if (!mirror || typeof mirror !== 'object' || !('issuanceId' in mirror) ||
          !('ownerKey' in mirror) || mirror.issuanceId !== school.issuanceId || mirror.ownerKey !== actor.ownerKey) return;
      const remaining = { ...grants };
      delete remaining[school.grantId];
      tx.update(refs[index], { tronClassSchoolGrants: remaining });
    });
  });
}

async function previousOwnedIssuance(
  db: SchoolLoginFirestore,
  actor: TronClassActor,
  bound: TronClassSchoolBoundSession,
): Promise<{ uid: string; grantId: string; issuanceId: string; schoolId: string } | null> {
  const grantId = hash(actor.ownerKey);
  return db.runTransaction(async tx => {
    const snapshot = await tx.get(db.doc(`_tronClassSchoolGrants/${grantId}`));
    const grant = snapshot.exists ? snapshot.data() : null;
    if (!grant || grant.ownerKey !== actor.ownerKey || grant.sourceUserId !== bound.userId ||
        grant.bindingRevision !== bound.revision || grant.schoolId !== bound.schoolId ||
        grant.authorityVersion !== TRONCLASS_SCHOOL_AUTHORITY_VERSION ||
        typeof grant.uid !== 'string' || !/^[^\s/\x00-\x1f\x7f]{1,128}$/.test(grant.uid) ||
        typeof grant.issuanceId !== 'string' || !/^[0-9a-f-]{36}$/.test(grant.issuanceId)) return null;
    return { uid: grant.uid, grantId, issuanceId: grant.issuanceId, schoolId: bound.schoolId };
  });
}

function retryAfterMsFromError(error: unknown): number | undefined {
  if (error instanceof NuniError) return error.retryAfterMs;
  if (!error || typeof error !== 'object' || !('details' in error)) return undefined;
  const details = (error as { details?: unknown }).details;
  if (!details || typeof details !== 'object' || Array.isArray(details) || !('retryAfterMs' in details)) return undefined;
  const value = (details as { retryAfterMs?: unknown }).retryAfterMs;
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? Math.ceil(value) : undefined;
}

function response(status: number, value: unknown, retryAfterMs?: number): Response {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store, private',
    Vary: 'Cookie, X-Campus-Session, Authorization',
    'X-Content-Type-Options': 'nosniff',
  };
  if (typeof retryAfterMs === 'number' && Number.isFinite(retryAfterMs) && retryAfterMs > 0) {
    headers['Retry-After'] = String(Math.max(1, Math.ceil(retryAfterMs / 1000)));
  }
  return new Response(JSON.stringify(value), { status, headers });
}

const messages: Record<string, string> = {
  TRONCLASS_CAMPUS_ROLE_UNVERIFIED: 'TronClass 帳號已驗證，但校方尚未提供學生或教師身分。',
  TRONCLASS_CAMPUS_ACCOUNT_CONFLICT: '這個學校身分與目前帳號的連結不一致，請重新確認帳號。',
  TRONCLASS_BINDING_CHANGED: '學校連線已變更，請重新確認。',
  TRONCLASS_COOKIE_REFRESH_CONFLICT: '學校連線已更新，請重新確認。',
  TRONCLASS_RECONNECT_REQUIRED: '學校連線已到期，請重新連線。',
  CAMPUS_IDENTITY_UNVERIFIED: '暫時無法確認校方回傳的身分資料，請稍後再試。',
  ACCOUNT_UNAVAILABLE: '目前帳號無法使用校園功能。',
  SCHOOL_MEMBERSHIP_UNAVAILABLE: '目前學校身分已停用，請聯絡校方管理員。',
};

/** Exchange an existing authenticated LMS connection; never ask for a password again. */
export async function handleTronClassSchoolSession(
  request: NextRequest,
  dependencies: TronClassSchoolSessionDependencies = {},
): Promise<Response> {
  try {
    if (!isTronClassIntegrationEnabled()) throw new NuniError(503, 'TRONCLASS_DISABLED');
    if (request.method !== 'POST') return response(405, { error: 'METHOD_NOT_ALLOWED' });
    if (request.nextUrl.search || request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json') {
      throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
    }
    cancelled(request.signal);
    const authenticate = dependencies.authenticate ?? authenticateTronClassActor;
    const actor = await authenticate(request);
    cancelled(request.signal);
    try {
      (dependencies.rateLimit ?? limiter.check)(actor.ownerKey);
    } catch (error) {
      if (error && typeof error === 'object' && 'code' in error && error.code === 'resource-exhausted') {
        const remaining = dependencies.rateLimit
          ? retryAfterMsFromError(error)
          : limiter.remainingPerMinuteMs(actor.ownerKey);
        throw new NuniError(429, 'TRONCLASS_RATE_LIMITED', remaining);
      }
      throw error;
    }
    const input: unknown = await boundedJson(request, 1024);
    cancelled(request.signal);
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).some(key => key !== 'expectedRevision') || !('expectedRevision' in input) ||
        typeof input.expectedRevision !== 'string' || !revisionPattern.test(input.expectedRevision)) {
      throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
    }
    // The writer reads data only after checking exists; the Admin SDK's wider
    // optional-data snapshot type is compatible with that transactional contract.
    const db = dependencies.db ?? ((await getFirebaseAdmin())?.db as unknown as SchoolLoginFirestore | undefined);
    cancelled(request.signal);
    const signer = dependencies.mint ? null : readServiceAccountSigner();
    if (!db || (!dependencies.mint && !signer)) throw new NuniError(503, 'TRONCLASS_AUTH_UNAVAILABLE');
    const mint = dependencies.mint ?? (async (uid, claims) => signFirebaseCustomToken(signer!, uid, claims));
    const bindings = dependencies.bindings ?? createTronClassBindingService();
    const bound = await bindings.requireSchoolBinding(actor.ownerKey, input.expectedRevision);
    cancelled(request.signal);
    // 只發給伺服器有開放的學校；關閉某校後，那間學校的連線不能再換到網站身分。
    const loginSchool = enabledTronClassLoginSchool(bound.schoolId);
    if (!loginSchool || loginSchool.schoolId !== bound.schoolId) throw new NuniError(409, 'TRONCLASS_SCHOOL_NOT_SUPPORTED');
    const identity = await (dependencies.verifyIdentity ?? verifyTronClassSchoolIdentity)(bound, { signal: request.signal });
    cancelled(request.signal);
    if (identity.schoolId !== loginSchool.schoolId || identity.issuer !== loginSchool.lmsOrigin ||
        identity.subject !== String(bound.userId) ||
        identity.account !== tronClassBoundAccountLabel(loginSchool.schoolId, bound.account)) {
      throw new NuniError(502, 'CAMPUS_IDENTITY_UNVERIFIED');
    }
    const freshActor = await authenticate(request);
    cancelled(request.signal);
    if (freshActor.ownerKey !== actor.ownerKey || freshActor.provider !== actor.provider) changed();
    const verifyOwner = dependencies.verifyOwner ?? assertTronClassPlatformOwner;
    if (actor.provider === 'platform') {
      const previous = await previousOwnedIssuance(db, actor, bound);
      cancelled(request.signal);
      try {
        await verifyOwner(request, actor, { subject: identity.subject, schoolId: identity.schoolId });
      } catch (error) {
        if (previous && error instanceof NuniError && [401, 403, 409].includes(error.status)) {
          await revokeRejectedIssuance(db, actor, previous, (dependencies.now ?? Date.now)());
        }
        throw error;
      }
    }
    cancelled(request.signal);
    await bindings.assertCurrent(actor.ownerKey, bound.revision, bound.userId);
    // Do not rotate the persisted cookie jar for a cancelled school exchange.
    cancelled(request.signal);
    if (identity.updatedCookies) await bindings.refreshCookies(actor.ownerKey, bound, identity.updatedCookies);
    cancelled(request.signal);
    const clock = dependencies.now ?? Date.now;
    const verifiedAt = clock();
    const school = await writeSchoolIdentity(db, actor, bound, identity, verifiedAt, request.signal, clock);
    try {
      cancelled(request.signal);
      await bindings.assertCurrent(actor.ownerKey, bound.revision, bound.userId);
      cancelled(request.signal);
      const customToken = await mint(school.uid, {
        schoolId: identity.schoolId, role: school.role,
        schoolIdentitySource: 'tronclass', tronClassOwnerKey: actor.ownerKey,
        schoolIdentityAuthorityVersion: TRONCLASS_SCHOOL_AUTHORITY_VERSION,
        tronClassGrantId: school.grantId, bindingRevision: bound.revision,
        schoolIdentityExpiresAt: String(school.expiresAt),
        ...(school.role === 'student' && school.studentId ? { campusCardStudentId: school.studentId } : {}),
      });
      cancelled(request.signal);
      await bindings.assertCurrent(actor.ownerKey, bound.revision, bound.userId);
      cancelled(request.signal);
      const finalActor = await authenticate(request);
      cancelled(request.signal);
      if (finalActor.ownerKey !== actor.ownerKey || finalActor.provider !== actor.provider) changed();
      if (actor.provider === 'platform') {
        await verifyOwner(request, actor, { subject: identity.subject, schoolId: identity.schoolId });
      }
      cancelled(request.signal);
      const matchCourses = dependencies.matchCourses !== undefined ? dependencies.matchCourses
        : dependencies.db ? null : matchCoursesFromTronClass;
      // 課程對照目前只會讀靜宜的 TronClass；別校之後改成各校網址再開。
      if (matchCourses && bound.schoolId === 'pu') {
        // Course matching runs after the response and is best effort: it never delays or blocks sign-in.
        const puBound: TronClassBoundSession = { ...bound, schoolId: 'pu' };
        const matchedBound = identity.updatedCookies ? { ...puBound, cookies: { ...identity.updatedCookies } } : puBound;
        (dependencies.afterResponse ?? scheduleAfterResponse)(async () => {
          try {
            await matchCourses({
              bound: matchedBound, uid: school.uid, grantId: school.grantId, issuanceId: school.issuanceId,
              signal: AbortSignal.timeout(COURSE_MATCH_TIMEOUT_MS + 2_000),
            });
          } catch (error) {
            console.warn('[tronclass] course match skipped', error instanceof Error ? error.name : 'error');
          }
        });
      }
      return response(200, {
        schoolId: identity.schoolId, uid: school.uid, role: school.role, customToken,
        bindingRevision: bound.revision, verifiedAt: school.verifiedAt, expiresAt: school.expiresAt,
      });
    } catch (error) {
      if (error instanceof NuniError && [401, 403, 409].includes(error.status)) {
        await revokeRejectedIssuance(db, actor, school, (dependencies.now ?? Date.now)());
      }
      throw error;
    }
  } catch (error) {
    if (error instanceof NuniError) {
      const retryAfterMs = error.retryAfterMs;
      return response(error.status, {
        error: error.code,
        ...(messages[error.code] ? { message: messages[error.code] } : {}),
        ...(error.code === 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED' ? { schoolVerified: true } : {}),
        ...(retryAfterMs ? { retryAfterMs } : {}),
      }, retryAfterMs);
    }
    const code = error instanceof Error ? error.message : '';
    if (code === 'account-deletion') return response(403, { error: 'ACCOUNT_UNAVAILABLE', message: messages.ACCOUNT_UNAVAILABLE });
    if (code === 'membership-disabled') return response(403, { error: 'SCHOOL_MEMBERSHIP_UNAVAILABLE', message: messages.SCHOOL_MEMBERSHIP_UNAVAILABLE });
    if (error && typeof error === 'object' && 'code' in error && error.code === 'resource-exhausted') {
      const retryAfterMs = retryAfterMsFromError(error);
      return response(429, {
        error: 'TRONCLASS_RATE_LIMITED',
        ...(retryAfterMs ? { retryAfterMs } : {}),
      }, retryAfterMs);
    }
    return response(503, { error: 'TRONCLASS_AUTH_UNAVAILABLE' });
  }
}
