import 'server-only';
import { createHash } from 'node:crypto';
import type { NextRequest } from 'next/server';
import { NuniError } from '@campus/shared/src/nuni';
import { boundedJson } from '../nuni/server';
import { isTronClassIntegrationEnabled } from '../tronClassIntegrationEnabled';
import { getFirebaseAdmin, readServiceAccountSigner } from './firebaseAdmin';
import { signFirebaseCustomToken } from './firebaseCustomToken';
import { authenticateTronClassActor, type TronClassActor } from './tronClassIntegrationAuth';
import { createTronClassBindingService, type TronClassBoundSession } from './tronClassBinding';
import { verifyTronClassSchoolIdentity, type TronClassSchoolIdentity } from './tronClassSchoolIdentity';
import { TRONCLASS_IDENTITY_ORIGIN } from './tronClassIdentityEvidence';
import { writeSchoolLoginProfile, type SchoolLoginFirestore } from './schoolLoginProfile';
import {
  buildPuStudentEmail, buildPuStudentUid, buildPuTeacherEmail, buildPuTeacherUid,
  canonicalizePuCampusAccount, canonicalizePuStudentId,
} from './puIdentity';
import { createUidRateLimiter } from './uidRateLimit';

export const TRONCLASS_SCHOOL_IDENTITY_LIFETIME_MS = 24 * 60 * 60 * 1000;
const revisionPattern = /^[a-f0-9]{32}$/;
const limiter = createUidRateLimiter({ requestsPerMinute: 6 });
type Bindings = Pick<ReturnType<typeof createTronClassBindingService>, 'requireBinding' | 'assertCurrent' | 'refreshCookies'>;
type Mint = (uid: string, claims: Record<string, string>) => Promise<string>;

export type TronClassSchoolSessionDependencies = {
  authenticate?: typeof authenticateTronClassActor;
  bindings?: Bindings;
  verifyIdentity?: typeof verifyTronClassSchoolIdentity;
  db?: SchoolLoginFirestore;
  mint?: Mint;
  now?: () => number;
  rateLimit?: (ownerKey: string) => void;
};

function hash(value: string): string { return createHash('sha256').update(value).digest('hex'); }
function cancelled(signal: AbortSignal): void {
  if (signal.aborted) throw new NuniError(499, 'CAMPUS_LOGIN_CANCELLED');
}
function conflict(): never { throw new NuniError(409, 'TRONCLASS_CAMPUS_ACCOUNT_CONFLICT'); }
function changed(): never { throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED'); }
function timestampMillis(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (value && typeof value === 'object' && 'toMillis' in value && typeof value.toMillis === 'function') {
    return value.toMillis();
  }
  return NaN;
}

function schoolAccount(identity: TronClassSchoolIdentity) {
  if (identity.role === 'unknown') throw new NuniError(403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED');
  const account = canonicalizePuCampusAccount(identity.account);
  const studentId = canonicalizePuStudentId(identity.studentId);
  if (!account || (identity.role === 'student' && (!studentId || studentId !== account))) {
    throw new NuniError(502, 'CAMPUS_IDENTITY_UNVERIFIED');
  }
  return identity.role === 'student'
    ? { uid: buildPuStudentUid(studentId!), email: buildPuStudentEmail(studentId!), studentId: studentId! }
    : { uid: buildPuTeacherUid(account), email: buildPuTeacherEmail(account), studentId: null };
}

/** The source and owner are read only from the authenticated server transports. */
async function writeSchoolIdentity(
  db: SchoolLoginFirestore,
  actor: TronClassActor,
  bound: TronClassBoundSession,
  identity: TronClassSchoolIdentity,
  verifiedAt: number,
  signal: AbortSignal,
) {
  const account = schoolAccount(identity);
  // A Firebase account with another UID must use the explicit account-link flow.
  // Never silently move its files, conversations, memberships or credentials.
  if (actor.provider === 'firebase' && actor.ownerKey !== `firebase:${account.uid}`) conflict();
  const grantId = hash(actor.ownerKey);
  const sourceKey = hash(`${identity.issuer}\0${identity.subject}`);
  const bindingRef = db.doc(`_tronClassBindings/${grantId}`);
  const grantRef = db.doc(`_tronClassSchoolGrants/${grantId}`);
  const identityRef = db.doc(`_tronClassSchoolIdentities/${account.uid}`);
  const sourceRef = db.doc(`_tronClassSchoolSubjects/${sourceKey}`);
  let committedWindow = { verifiedAt, expiresAt: verifiedAt + TRONCLASS_SCHOOL_IDENTITY_LIFETIME_MS };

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
      if (!current || current.ownerKey !== actor.ownerKey || current.schoolId !== 'pu' ||
          current.state !== 'connected' || current.revision !== bound.revision ||
          current.userId !== bound.userId || typeof current.expiresAt !== 'number' ||
          current.expiresAt <= verifiedAt || canonicalizePuCampusAccount(current.account) !== identity.account) changed();
      if (previousIdentity.exists && (previousIdentity.data().uid !== account.uid ||
          previousIdentity.data().sourceKey !== sourceKey || previousIdentity.data().schoolId !== 'pu' ||
          (typeof previousIdentity.data().ownerKey === 'string' && previousIdentity.data().ownerKey !== actor.ownerKey))) {
        conflict();
      }
      if (previousSource.exists && (previousSource.data().uid !== account.uid ||
          previousSource.data().sourceKey !== sourceKey || previousSource.data().schoolId !== 'pu' ||
          (typeof previousSource.data().ownerKey === 'string' && previousSource.data().ownerKey !== actor.ownerKey))) {
        conflict();
      }
      // Reconnects may refresh this same person. Replacing the school account on
      // an existing platform owner requires an explicit unlink/migration flow.
      if (previousGrant.exists && (previousGrant.data().uid !== account.uid ||
          previousGrant.data().ownerKey !== actor.ownerKey || previousGrant.data().sourceUserId !== bound.userId)) conflict();
      // Another tab may commit a newer proof while this request is waiting for
      // its transaction. Never shorten the lifetime of that already issued token.
      const prior = previousGrant.exists ? previousGrant.data() : null;
      const priorVerifiedAt = timestampMillis(prior?.verifiedAt);
      const priorExpiresAt = timestampMillis(prior?.expiresAt);
      const newestVerifiedAt = prior?.state === 'active' && prior.bindingRevision === bound.revision &&
        Number.isSafeInteger(priorVerifiedAt) && Number.isSafeInteger(priorExpiresAt) &&
        priorExpiresAt > priorVerifiedAt && priorExpiresAt - priorVerifiedAt <= TRONCLASS_SCHOOL_IDENTITY_LIFETIME_MS
        ? Math.max(verifiedAt, priorVerifiedAt) : verifiedAt;
      const expiresAt = newestVerifiedAt + TRONCLASS_SCHOOL_IDENTITY_LIFETIME_MS;
      cancelled(signal);
      const result = await work(tx);
      cancelled(signal);
      const identityRecord = { uid: account.uid, schoolId: 'pu', sourceKey, ownerKey: actor.ownerKey };
      tx.set(identityRef, identityRecord);
      tx.set(sourceRef, identityRecord);
      // The grant has its own lifetime. Ordinary LMS cookie expiration does not
      // erase an already verified school identity; an unlink/closure tombstone
      // still revokes this grant immediately through the shared auth checks.
      const role = identity.role;
      const mirror = {
        bindingRevision: bound.revision, expiresAt: new Date(expiresAt), role,
        studentId: account.studentId, ownerKey: actor.ownerKey,
      };
      tx.set(db.doc(`users/${account.uid}`), { tronClassSchoolGrants: { [grantId]: mirror } }, { merge: true });
      tx.set(db.doc(`schools/pu/members/${account.uid}`), { tronClassSchoolGrants: { [grantId]: mirror } }, { merge: true });
      tx.set(grantRef, {
        uid: account.uid, ownerKey: actor.ownerKey, schoolId: 'pu',
        sourceUserId: bound.userId, role, studentId: account.studentId,
        bindingRevision: bound.revision, state: 'active',
        verifiedAt: new Date(newestVerifiedAt), expiresAt: new Date(expiresAt),
      });
      committedWindow = { verifiedAt: newestVerifiedAt, expiresAt };
      return result;
    }),
  };
  await writeSchoolLoginProfile({
    db: guardedDb,
    uid: account.uid,
    schoolId: 'pu',
    profile: {
      email: account.email,
      displayName: identity.displayName || identity.account,
      role: identity.role,
      ...(account.studentId ? { studentId: account.studentId } : {}),
    },
    membershipFields: {
      displayName: identity.displayName || identity.account,
      ...(account.studentId ? { studentId: account.studentId } : {}),
    },
  });
  return { ...account, role: identity.role, grantId, ...committedWindow };
}

function response(status: number, value: unknown): Response {
  return new Response(JSON.stringify(value), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store, private',
      Vary: 'Cookie, X-Campus-Session, Authorization',
      'X-Content-Type-Options': 'nosniff',
    },
  });
}

const messages: Record<string, string> = {
  TRONCLASS_CAMPUS_ROLE_UNVERIFIED: '學校帳號已驗證，但校方尚未提供學生或教師身分。',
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
    (dependencies.rateLimit ?? limiter.check)(actor.ownerKey);
    const input: unknown = await boundedJson(request, 1024);
    if (!input || typeof input !== 'object' || Array.isArray(input) ||
        Object.keys(input).some(key => key !== 'expectedRevision') || !('expectedRevision' in input) ||
        typeof input.expectedRevision !== 'string' || !revisionPattern.test(input.expectedRevision)) {
      throw new NuniError(422, 'TRONCLASS_INVALID_INPUT');
    }
    // The writer reads data only after checking exists; the Admin SDK's wider
    // optional-data snapshot type is compatible with that transactional contract.
    const db = dependencies.db ?? ((await getFirebaseAdmin())?.db as unknown as SchoolLoginFirestore | undefined);
    const signer = dependencies.mint ? null : readServiceAccountSigner();
    if (!db || (!dependencies.mint && !signer)) throw new NuniError(503, 'TRONCLASS_AUTH_UNAVAILABLE');
    const mint = dependencies.mint ?? (async (uid, claims) => signFirebaseCustomToken(signer!, uid, claims));
    const bindings = dependencies.bindings ?? createTronClassBindingService();
    const bound = await bindings.requireBinding(actor.ownerKey, input.expectedRevision);
    cancelled(request.signal);
    const identity = await (dependencies.verifyIdentity ?? verifyTronClassSchoolIdentity)(bound, { signal: request.signal });
    cancelled(request.signal);
    if (identity.schoolId !== 'pu' || identity.issuer !== TRONCLASS_IDENTITY_ORIGIN || identity.subject !== String(bound.userId) ||
        identity.account !== canonicalizePuCampusAccount(bound.account)) {
      throw new NuniError(502, 'CAMPUS_IDENTITY_UNVERIFIED');
    }
    const freshActor = await authenticate(request);
    if (freshActor.ownerKey !== actor.ownerKey || freshActor.provider !== actor.provider) changed();
    await bindings.assertCurrent(actor.ownerKey, bound.revision, bound.userId);
    if (identity.updatedCookies) await bindings.refreshCookies(actor.ownerKey, bound, identity.updatedCookies);
    cancelled(request.signal);
    const verifiedAt = (dependencies.now ?? Date.now)();
    const school = await writeSchoolIdentity(db, actor, bound, identity, verifiedAt, request.signal);
    cancelled(request.signal);
    const customToken = await mint(school.uid, {
      schoolId: 'pu', role: school.role,
      schoolIdentitySource: 'tronclass', tronClassOwnerKey: actor.ownerKey,
      tronClassGrantId: school.grantId, bindingRevision: bound.revision,
      schoolIdentityExpiresAt: String(school.expiresAt),
      ...(school.role === 'student' && school.studentId ? { campusCardStudentId: school.studentId } : {}),
    });
    cancelled(request.signal);
    await bindings.assertCurrent(actor.ownerKey, bound.revision, bound.userId);
    const finalActor = await authenticate(request);
    if (finalActor.ownerKey !== actor.ownerKey || finalActor.provider !== actor.provider) changed();
    cancelled(request.signal);
    return response(200, {
      schoolId: 'pu', uid: school.uid, role: school.role, customToken,
      bindingRevision: bound.revision, verifiedAt: school.verifiedAt, expiresAt: school.expiresAt,
    });
  } catch (error) {
    if (error instanceof NuniError) return response(error.status, {
      error: error.code,
      ...(messages[error.code] ? { message: messages[error.code] } : {}),
      ...(error.code === 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED' ? { schoolVerified: true } : {}),
    });
    const code = error instanceof Error ? error.message : '';
    if (code === 'account-deletion') return response(403, { error: 'ACCOUNT_UNAVAILABLE', message: messages.ACCOUNT_UNAVAILABLE });
    if (code === 'membership-disabled') return response(403, { error: 'SCHOOL_MEMBERSHIP_UNAVAILABLE', message: messages.SCHOOL_MEMBERSHIP_UNAVAILABLE });
    if (error && typeof error === 'object' && 'code' in error && error.code === 'resource-exhausted') {
      return response(429, { error: 'TRONCLASS_RATE_LIMITED' });
    }
    return response(503, { error: 'TRONCLASS_AUTH_UNAVAILABLE' });
  }
}
