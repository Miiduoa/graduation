import { createHash, randomBytes } from 'node:crypto';
import { decodePuOfficialCreditAuditStorage, encodePuOfficialCreditAuditStorage } from './puOfficialCreditAuditStorage';
import { assertTronClassSchoolSessionGrant, readTronClassSchoolSessionClaims } from '@campus/shared/src/tronClassSchoolSessionGrant';
import { decodePuTimetableSnapshot, PU_LOGIN_IMPORT_MAX_GRADES, type PuLoginImportSummary, type PuTimetableConnection,
  type PuTimetableLoginClaimResult, type PuTimetableSnapshot } from '../puTimetable';
import type { CallableRequest } from './groupInviteHandlers';
import { HttpsError } from './httpsError';
import { canonicalizePuStudentId } from './puIdentity';
import { schoolSessionCookies, schoolSessionExpiry } from './academicRecordsHandlers';
import { cleanPuHistoricalGrades, PU_TIMETABLE_LOGIN_TTL_MS, puTimetableLoginHandoffPath } from './puTimetableLoginScope';
import { fitsPuSchoolDocument } from './puSchoolDocumentBudget';

type Data = Record<string, unknown>;
type Snapshot = { exists: boolean; data(): Data | undefined; ref?: Doc };
type Doc = { path: string; get(): Promise<Snapshot> };
type Transaction = {
  get(ref: Doc): Promise<Snapshot>;
  set(ref: Doc, data: Data): void;
  delete(ref: Doc): void;
};
export type PuTimetableFirestore = {
  doc(path: string): Doc;
  collection(path: string): {
    where(field: string, operation: string, value: unknown): {
      orderBy(field: string, direction: 'desc'): {
        limit(count: number): { get(): Promise<{ docs: Array<Snapshot & { ref: Doc }> }> };
      };
    };
  };
  runTransaction<T>(work: (tx: Transaction) => Promise<T>): Promise<T>;
};
export type PuTimetableSource = {
  /** Only this verified student's timetable; the password never enters a stored document. */
  connect(studentId: string, password: string, signal?: AbortSignal): Promise<{
    cookies: Record<string, string>;
    timetable: unknown;
  }>;
  read(cookies: Record<string, string>, studentId: string, signal?: AbortSignal): Promise<unknown>;
};

const REVISION = /^[a-f0-9]{32}$/;
const LOGIN_OWNER = /^platform:pa_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
// This is the existing PU session maximum; an upstream expiry ends it earlier.
const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;
const CONNECT_PENDING_TTL_MS = 60_000;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const object = (value: unknown): value is Data => !!value && typeof value === 'object' && !Array.isArray(value);
function withoutOptionalSchoolAudit(data: Data): Data {
  const next = { ...data };
  delete next.officialCreditAudit;
  delete next.officialCreditAuditRevision;
  delete next.mypuCookies;
  return next;
}
/** Historical grades are the first optional field dropped when a document is too large. */
function withoutHistoricalGrades(data: Data): Data {
  const next = { ...data };
  delete next.historicalGrades;
  delete next.historicalGradesFetchedAt;
  if (!next.officialCreditAudit) delete next.mypuCookies;
  return next;
}
const stopped = (signal?: AbortSignal) => {
  if (signal?.aborted) throw new HttpsError('unavailable', '課表連線已取消。', { code: 'PU_TIMETABLE_UNAVAILABLE' });
};
function connectionRequired(): never {
  throw new HttpsError('failed-precondition', '請先連線 E 校園課表。', { code: 'PU_TIMETABLE_CONNECT_REQUIRED' });
}
function expired(): never {
  throw new HttpsError('failed-precondition', 'E 校園課表連線已失效，請重新連線。', { code: 'PU_TIMETABLE_SESSION_EXPIRED' });
}
function mismatch(): never {
  throw new HttpsError('permission-denied', 'E 校園帳號與目前的校園帳號不符。', { code: 'PU_TIMETABLE_IDENTITY_MISMATCH' });
}
function unavailable(): never {
  throw new HttpsError('unavailable', '目前無法更新 E 校園課表，請稍後手動更新。', { code: 'PU_TIMETABLE_UNAVAILABLE' });
}

function sourceFailure(error: unknown): never {
  if (error instanceof HttpsError) throw error;
  const value = object(error) ? error : {};
  if (value.code === 'session-expired') expired();
  if (value.code === 'identity-mismatch') mismatch();
  if (value.kind === 'credentials') {
    throw new HttpsError('invalid-argument', 'E 校園密碼不正確，請重新輸入。', { code: 'PU_TIMETABLE_CREDENTIALS' });
  }
  unavailable();
}

function uidOf(request: CallableRequest): string {
  const uid = request.auth?.uid;
  const token = request.auth?.token;
  const firebase = object(token?.firebase) ? token.firebase : {};
  if (!uid || !/^[^\s/\x00-\x1f\x7f]{1,128}$/.test(uid) || firebase.sign_in_provider === 'anonymous') {
    throw new HttpsError('unauthenticated', '請先登入校園帳號。');
  }
  if (token?.schoolId !== 'pu') mismatch();
  return uid;
}

async function academicOwner(db: PuTimetableFirestore, uid: string, token: Data, now: () => number, tx?: Transaction): Promise<string> {
  const get = (ref: Doc) => tx ? tx.get(ref) : ref.get();
  // Revalidate the signed school grant after every slow school request too.
  // The transaction reads the same grant/binding that unlink or closure revokes.
  let authorityReadFailed = false;
  try {
    await assertTronClassSchoolSessionGrant({ ...token, uid }, async path => {
      try {
        const snapshot = await get(db.doc(path));
        return snapshot.exists ? snapshot.data() : undefined;
      } catch (error) {
        authorityReadFailed = true;
        throw error;
      }
    }, now);
  } catch {
    if (authorityReadFailed) unavailable();
    throw new HttpsError('unauthenticated', '校園登入已失效，請重新登入。', { code: 'PU_TIMETABLE_SESSION_EXPIRED' });
  }
  const [profile, membership] = await Promise.all([
    get(db.doc(`users/${uid}`)), get(db.doc(`schools/pu/members/${uid}`)),
  ]).catch(() => unavailable());
  const user = profile.data();
  const member = membership.data();
  // users.studentId is editable display data. The school membership is written
  // by the server and supplies the student's identity for this narrow source.
  const studentId = canonicalizePuStudentId(member?.studentId);
  if (!profile.exists || user?.schoolId !== 'pu' || !studentId ||
      canonicalizePuStudentId(user.studentId) !== studentId ||
      user.accountDeletionInProgress === true ||
      ['deleted', 'disabled', 'suspended', 'inactive'].includes(String(user.status)) ||
      !membership.exists || member?.status !== 'active' ||
      (token.campusCardStudentId !== undefined && canonicalizePuStudentId(token.campusCardStudentId) !== studentId)) mismatch();
  return studentId;
}

type OwnedSession = { ref: Doc; data: Data; revision: string; expiresAt: number; cookies: Record<string, string> };
function ownedSession(ref: Doc, data: Data | undefined, uid: string, studentId: string, now: number): OwnedSession | null {
  const cookies = schoolSessionCookies(data?.cookies);
  const expiresAt = schoolSessionExpiry(data?.expiresAt);
  if (!data || data.ownerUid !== uid || canonicalizePuStudentId(data.studentId) !== studentId ||
      !cookies || !(expiresAt > now)) return null;
  // A pre-existing, server-owned E campus login can supply the first timetable.
  // Its opaque revision includes its exact cookie jar, so replacement is fenced.
  const revision = typeof data.timetableRevision === 'string' && REVISION.test(data.timetableRevision)
    ? data.timetableRevision
    : digest(JSON.stringify([ref.path, uid, studentId, Object.entries(cookies).sort(), expiresAt])).slice(0, 32);
  return { ref, data, revision, expiresAt, cookies };
}

// Both narrow school sources must enforce the same server-owned membership and
// current signed grant before and after an upstream request.
export { uidOf as puSchoolSessionUid, academicOwner as requirePuSchoolSessionOwner,
  ownedSession as readOwnedPuSchoolSession };
export type { OwnedSession as OwnedPuSchoolSession };

function publicConnection(uid: string, session: OwnedSession | null): PuTimetableConnection {
  return {
    kind: 'pu-timetable-connection', ownerUid: uid, schoolId: 'pu', connected: !!session,
    revision: session?.revision ?? null,
    expiresAt: session ? new Date(session.expiresAt).toISOString() : null,
  };
}

function snapshotOf(value: unknown, uid: string, revision: string, expiresAt: number, now: number): PuTimetableSnapshot {
  if (!object(value) || value.success !== true) sourceFailure(value);
  const decoded = decodePuTimetableSnapshot({
    kind: 'pu-timetable', ownerUid: uid, schoolId: 'pu', revision,
    expiresAt: new Date(expiresAt).toISOString(), fetchedAt: new Date(now).toISOString(),
    semester: value.semester, courses: value.courses, partial: value.partial,
  });
  if (!decoded) unavailable();
  return decoded;
}

function creditResponse(snapshot: PuTimetableSnapshot, version: unknown): PuTimetableSnapshot {
  if (version === 1) return snapshot;
  return { ...snapshot, courses: snapshot.courses.map(course => {
    const legacy = { ...course };
    delete legacy.credit;
    return legacy;
  }) };
}

function nothingImported(): PuLoginImportSummary {
  return { timetable: 'missing', courseCount: 0, creditAudit: 'missing', gradeHistory: 'missing', gradeCount: 0 };
}

/** Describes what the canonical session now holds, after every budget fallback. */
function importedSummary(session: Data, snapshot: PuTimetableSnapshot): PuLoginImportSummary {
  const audit = !!decodePuOfficialCreditAuditStorage(session.officialCreditAudit) && !!schoolSessionCookies(session.mypuCookies);
  const stored = session.historicalGrades;
  const grades = object(stored) && Array.isArray(stored.grades) ? stored.grades : null;
  return {
    timetable: 'saved', courseCount: snapshot.courses.length,
    creditAudit: audit ? 'saved' : 'missing',
    gradeHistory: grades ? 'saved' : 'missing',
    gradeCount: grades ? Math.min(grades.length, PU_LOGIN_IMPORT_MAX_GRADES) : 0,
  };
}

/** No profile, membership, grades or LMS grants are created by this connection. */
export function createPuTimetableHandler({ db, source, now = Date.now, signal }: {
  db: PuTimetableFirestore;
  source: PuTimetableSource;
  now?: () => number;
  signal?: AbortSignal;
}) {
  return async (request: CallableRequest): Promise<PuTimetableConnection | PuTimetableSnapshot | PuTimetableLoginClaimResult> => {
    const uid = uidOf(request);
    const data = request.data;
    if (!object(data) || !['status', 'read', 'connect', 'claim-login'].includes(String(data.action)) ||
        Object.keys(data).some(key => !['action', ...(data.action === 'connect' ? ['password', 'creditContextVersion']
          : data.action === 'read' ? ['expectedRevision', 'creditContextVersion']
          : data.action === 'claim-login' ? ['token', 'creditContextVersion'] : [])].includes(key)) ||
        (data.creditContextVersion !== undefined && data.creditContextVersion !== 1) ||
        (data.action === 'read' && (typeof data.expectedRevision !== 'string' || !REVISION.test(data.expectedRevision))) ||
        (data.action === 'claim-login' && !puTimetableLoginHandoffPath(data.token)) ||
        (data.action === 'connect' && (typeof data.password !== 'string' || !data.password || data.password.length > 1024 || /[\r\n\u0000]/.test(data.password)))) {
      throw new HttpsError('invalid-argument', '課表連線請求格式不正確。');
    }
    stopped(signal);
    const owner = (tx?: Transaction) => academicOwner(db, uid, request.auth?.token ?? {}, now, tx);
    const studentId = await owner();
    stopped(signal);
    const ref = db.doc(`_puSessions/timetable-${digest(uid)}`);

    async function selectedSession(): Promise<OwnedSession | null> {
      const current = await ref.get();
      if (current.exists) return ownedSession(ref, current.data(), uid, studentId, now());
      const legacy = await db.collection('_puSessions').where('ownerUid', '==', uid)
        .orderBy('expiresAt', 'desc').limit(1).get();
      const candidate = legacy.docs[0];
      return candidate ? ownedSession(candidate.ref, candidate.data(), uid, studentId, now()) : null;
    }

    if (data.action === 'claim-login') {
      // The opaque receipt cannot select a student or supply identity. Only the
      // signed, currently valid school grant can redeem its platform owner.
      const claims = readTronClassSchoolSessionClaims({ ...request.auth?.token, uid });
      if (!claims || claims.role !== 'student' || !LOGIN_OWNER.test(claims.tronClassOwnerKey) ||
          canonicalizePuStudentId(claims.campusCardStudentId) !== studentId) mismatch();
      const pendingRef = db.doc(puTimetableLoginHandoffPath(data.token)!);
      const bindingRef = db.doc(`_tronClassBindings/${digest(claims.tronClassOwnerKey)}`);
      try {
        // A failed login-time school read may preserve an existing legacy
        // connection, but never creates one or performs another school read.
        const selected = await selectedSession();
        const result = await db.runTransaction(async tx => {
          const [currentOwner, pendingSnapshot, canonical, bindingSnapshot, legacy] = await Promise.all([
            owner(tx), tx.get(pendingRef), tx.get(ref), tx.get(bindingRef),
            selected && selected.ref.path !== ref.path ? tx.get(selected.ref) : null,
          ]);
          stopped(signal);
          if (currentOwner !== studentId) mismatch();
          const pending = pendingSnapshot.exists ? pendingSnapshot.data() : undefined;
          // A writer outage intentionally leaves no document. Do not turn it
          // into a fresh school request or an authorization to connect.
          if (!pending) unavailable();
          if (pending.ownerKey !== claims.tronClassOwnerKey || pending.bindingRevision !== claims.bindingRevision ||
              pending.studentId !== studentId || (pending.claimedUid !== undefined && pending.claimedUid !== uid)) mismatch();
          const binding = bindingSnapshot.exists ? bindingSnapshot.data() : undefined;
          if (!binding || binding.state !== 'connected' || binding.schoolId !== 'pu' ||
              binding.ownerKey !== claims.tronClassOwnerKey || binding.revision !== claims.bindingRevision) expired();
          const claimedAt = now();
          const createdAt = schoolSessionExpiry(pending.createdAt);
          const handoffExpiresAt = schoolSessionExpiry(pending.expiresAt);
          if (pending.version !== 1 || pending.purpose !== 'timetable-login' ||
              typeof pending.timetableRevision !== 'string' || !REVISION.test(pending.timetableRevision) ||
              !Number.isFinite(createdAt) || createdAt > claimedAt + 60_000 ||
              !Number.isFinite(handoffExpiresAt) || handoffExpiresAt <= createdAt ||
              handoffExpiresAt > createdAt + PU_TIMETABLE_LOGIN_TTL_MS) unavailable();
          if (handoffExpiresAt <= claimedAt) expired();
          const currentData = canonical.exists ? canonical.data() : undefined;
          if (currentData && currentData.ownerUid !== uid) mismatch();
          const current = ownedSession(ref, currentData, uid, studentId, claimedAt);
          const response = (session: OwnedSession | null, snapshot: PuTimetableSnapshot | null,
            imported: PuLoginImportSummary): PuTimetableLoginClaimResult => ({
            kind: 'pu-timetable-login-result', ownerUid: uid, schoolId: 'pu',
            connection: publicConnection(uid, session), snapshot, imported,
          });
          const retained = () => canonical.exists ? current : selected && legacy?.exists
            ? ownedSession(selected.ref, legacy.data(), uid, studentId, claimedAt) : null;
          if (pending.result === null) {
            if (!pending.claimedUid) {
              const claimedPending = { ...pending, claimedUid: uid };
              if (!fitsPuSchoolDocument(pendingRef.path, claimedPending)) unavailable();
              tx.set(pendingRef, claimedPending);
            }
            return response(retained(), null, nothingImported());
          }
          // A later explicit connect, including one still awaiting the school,
          // wins over this older login receipt. Transaction retries recheck it.
          if (currentData && (Object.hasOwn(currentData, 'pendingTimetableRevision') ||
              schoolSessionExpiry(currentData.createdAt) > createdAt)) expired();
          const capture = pending.result;
          if (!object(capture) || !Number.isSafeInteger(capture.fetchedAt) ||
              Number(capture.fetchedAt) > claimedAt + 60_000 ||
              handoffExpiresAt > Number(capture.fetchedAt) + PU_TIMETABLE_LOGIN_TTL_MS) unavailable();
          const cookies = schoolSessionCookies(capture.cookies);
          if (!cookies) unavailable();
          const fetchedAt = Number(capture.fetchedAt);
          const expiresAt = fetchedAt + SESSION_TTL_MS;
          const snapshot = snapshotOf(capture.timetable, uid, pending.timetableRevision, expiresAt, fetchedAt);
          const audit = decodePuOfficialCreditAuditStorage(capture.officialCreditAudit);
          const mypuCookies = schoolSessionCookies(capture.mypuCookies);
          const officialCreditAudit = audit && mypuCookies && audit.studentId === studentId &&
            audit.summaryAvailability === 'available' && Date.parse(audit.fetchedAt) <= claimedAt + 60_000 &&
            Date.parse(audit.fetchedAt) > claimedAt - PU_TIMETABLE_LOGIN_TTL_MS ? audit : null;
          const historical = cleanPuHistoricalGrades(capture.historicalGrades, capture.historicalGradesFetchedAt,
            claimedAt, PU_TIMETABLE_LOGIN_TTL_MS);
          if (pending.claimedUid) {
            // A lost response can be retried, but a deleted/replaced canonical
            // session is never resurrected by replaying its receipt.
            if (!current || current.revision !== pending.timetableRevision || current.expiresAt !== expiresAt ||
                digest(JSON.stringify(Object.entries(current.cookies).sort())) !== digest(JSON.stringify(Object.entries(cookies).sort()))) expired();
            return response(current, snapshot, importedSummary(current.data, snapshot));
          }
          let sessionData: Data = {
            ownerUid: uid, studentId, purpose: 'timetable', cookies,
            timetableRevision: pending.timetableRevision,
            createdAt: new Date(createdAt), expiresAt: new Date(expiresAt),
            ...(officialCreditAudit && mypuCookies ? { officialCreditAudit: encodePuOfficialCreditAuditStorage(officialCreditAudit), mypuCookies,
              officialCreditAuditRevision: digest(JSON.stringify([
                pending.timetableRevision, claims.bindingRevision,
              ])).slice(0, 32) } : {}),
            ...(historical ? {
              ...historical,
              ...(!officialCreditAudit && mypuCookies ? { mypuCookies } : {}),
            } : {}),
          };
          if (!sessionData.officialCreditAudit && currentData) {
            const savedAudit = decodePuOfficialCreditAuditStorage(currentData.officialCreditAudit);
            const savedMypuCookies = schoolSessionCookies(currentData.mypuCookies);
            const priorRevision = digest(JSON.stringify([
              current?.revision ?? currentData.timetableRevision, claims.bindingRevision,
            ])).slice(0, 32);
            if (savedAudit && savedMypuCookies && currentData.officialCreditAuditRevision === priorRevision &&
                savedAudit.studentId === studentId && savedAudit.summaryAvailability === 'available' &&
                Date.parse(savedAudit.fetchedAt) <= claimedAt + 60_000 &&
                Date.parse(savedAudit.fetchedAt) > claimedAt - PU_TIMETABLE_LOGIN_TTL_MS) {
              sessionData = {
                ...sessionData,
                officialCreditAudit: encodePuOfficialCreditAuditStorage(savedAudit),
                mypuCookies: savedMypuCookies,
                officialCreditAuditRevision: digest(JSON.stringify([
                  pending.timetableRevision, claims.bindingRevision,
                ])).slice(0, 32),
              };
            }
          }
          let claimedPending: Data = { ...pending, claimedUid: uid };
          // Older receipts may predate the writer's complete-document budget.
          // Apply the same audit-first fallback to both transaction writes.
          if (!fitsPuSchoolDocument(ref.path, sessionData) || !fitsPuSchoolDocument(pendingRef.path, claimedPending)) {
            claimedPending = { ...claimedPending, result: withoutHistoricalGrades(capture) };
            sessionData = withoutHistoricalGrades(sessionData);
          }
          if (!fitsPuSchoolDocument(ref.path, sessionData) || !fitsPuSchoolDocument(pendingRef.path, claimedPending)) {
            const timetableOnly = { ...capture };
            delete timetableOnly.officialCreditAudit;
            delete timetableOnly.mypuCookies;
            delete timetableOnly.historicalGrades;
            delete timetableOnly.historicalGradesFetchedAt;
            claimedPending = { ...claimedPending, result: timetableOnly };
            sessionData = withoutOptionalSchoolAudit(sessionData);
          }
          if (!fitsPuSchoolDocument(ref.path, sessionData) || !fitsPuSchoolDocument(pendingRef.path, claimedPending)) {
            // Never truncate courses or report a snapshot that cannot survive a
            // retry. Preserve the prior connection using the failed-capture path.
            claimedPending = { ...claimedPending, result: null };
            if (!fitsPuSchoolDocument(pendingRef.path, claimedPending)) unavailable();
            tx.set(pendingRef, claimedPending);
            return response(retained(), null, nothingImported());
          }
          stopped(signal);
          tx.set(ref, sessionData);
          tx.set(pendingRef, claimedPending);
          return response(ownedSession(ref, sessionData, uid, studentId, claimedAt), snapshot,
            importedSummary(sessionData, snapshot));
        });
        stopped(signal);
        return { ...result, snapshot: result.snapshot ? creditResponse(result.snapshot, data.creditContextVersion) : null };
      } catch (error) {
        sourceFailure(error);
      }
    }

    if (data.action === 'status') {
      const session = await selectedSession();
      if (await owner() !== studentId) mismatch();
      stopped(signal);
      return publicConnection(uid, session);
    }

    if (data.action === 'read') {
      const session = await selectedSession();
      if (!session) connectionRequired();
      if (session.revision !== data.expectedRevision) expired();
      let value: unknown;
      try { value = await source.read(session.cookies, studentId, signal); }
      catch (error) { sourceFailure(error); }
      stopped(signal);
      const result = snapshotOf(value, uid, session.revision, session.expiresAt, now());
      // Recheck the exact selected document after the school reply. A concurrent
      // logout, credential replacement or membership revocation wins over it.
      await db.runTransaction(async tx => {
        const [currentOwner, latest, canonical] = await Promise.all([
          owner(tx), tx.get(session.ref), tx.get(ref),
        ]);
        const current = latest.exists ? ownedSession(session.ref, latest.data(), uid, studentId, now()) : null;
        if ((session.ref.path !== ref.path && canonical.exists) ||
            currentOwner !== studentId || !current || current.revision !== session.revision ||
            digest(JSON.stringify(Object.entries(current.cookies).sort())) !== digest(JSON.stringify(Object.entries(session.cookies).sort()))) expired();
        stopped(signal);
      });
      return creditResponse(result, data.creditContextVersion);
    }

    const revision = randomBytes(16).toString('hex');
    const tokenBinding = request.auth?.token?.bindingRevision;
    const auditScope = typeof tokenBinding === 'string' ? tokenBinding : 'school-session';
    let previous: Data | null = null;
    // Publish a credential-free pending marker before the school request. The
    // existing logout cleanup deletes it; completion cannot recreate it later.
    await db.runTransaction(async tx => {
      const [currentOwner, prior] = await Promise.all([owner(tx), tx.get(ref)]);
      if (currentOwner !== studentId) mismatch();
      const priorData = prior.exists ? prior.data() : undefined;
      if (priorData && priorData.ownerUid !== uid) mismatch();
      const completed = ownedSession(ref, priorData, uid, studentId, now());
      const savedAudit = decodePuOfficialCreditAuditStorage(completed?.data.officialCreditAudit);
      const savedMypuCookies = schoolSessionCookies(completed?.data.mypuCookies);
      const auditRevision = completed ? digest(JSON.stringify([completed.revision, auditScope])).slice(0, 32) : null;
      const retainedAudit = completed && savedAudit && savedMypuCookies &&
        completed.data.officialCreditAuditRevision === auditRevision && savedAudit.studentId === studentId &&
        savedAudit.summaryAvailability === 'available' && Date.parse(savedAudit.fetchedAt) <= now() + 60_000 &&
        Date.parse(savedAudit.fetchedAt) < completed.expiresAt
        ? { officialCreditAudit: encodePuOfficialCreditAuditStorage(savedAudit), officialCreditAuditRevision: auditRevision, mypuCookies: savedMypuCookies } : {};
      // Saved grades belong to this student, not to one cookie jar; keep them if
      // they were read during the completed session.
      const savedGrades = completed ? cleanPuHistoricalGrades(completed.data.historicalGrades,
        completed.data.historicalGradesFetchedAt, now(), SESSION_TTL_MS) : null;
      const retainedGrades = completed && savedGrades && savedGrades.historicalGradesFetchedAt < completed.expiresAt ? {
        ...savedGrades,
        ...(!('officialCreditAudit' in retainedAudit) && savedMypuCookies ? { mypuCookies: savedMypuCookies } : {}),
      } : {};
      // A failed newer attempt may restore a completed session, never an older
      // attempt's pending marker (which would revive a superseded password POST).
      // Keep its verified audit too; only a successful replacement changes scope.
      previous = completed ? {
        ownerUid: uid, studentId, purpose: 'timetable', cookies: completed.cookies,
        timetableRevision: completed.revision, expiresAt: new Date(completed.expiresAt),
        ...(completed.data.createdAt ? { createdAt: completed.data.createdAt } : {}),
        ...retainedAudit,
        ...retainedGrades,
      } : null;
      stopped(signal);
      let pendingData: Data = {
        ...(previous ?? {}), ownerUid: uid, studentId, purpose: 'timetable',
        pendingTimetableRevision: revision,
        expiresAt: previous?.expiresAt ?? new Date(now() + CONNECT_PENDING_TTL_MS),
      };
      if (!fitsPuSchoolDocument(ref.path, pendingData)) pendingData = withoutHistoricalGrades(pendingData);
      if (!fitsPuSchoolDocument(ref.path, pendingData)) pendingData = withoutOptionalSchoolAudit(pendingData);
      if (!fitsPuSchoolDocument(ref.path, pendingData)) unavailable();
      tx.set(ref, pendingData);
    });
    try {
      stopped(signal);
      const connected = await source.connect(studentId, data.password as string, signal);
      stopped(signal);
      const cookies = schoolSessionCookies(connected.cookies);
      if (!cookies) unavailable();
      const fetchedAt = now();
      const expiresAt = fetchedAt + SESSION_TTL_MS;
      const result = snapshotOf(connected.timetable, uid, revision, expiresAt, fetchedAt);
      await db.runTransaction(async tx => {
        const [currentOwner, current] = await Promise.all([owner(tx), tx.get(ref)]);
        const pending = current.data();
        if (currentOwner !== studentId || !current.exists || pending?.ownerUid !== uid ||
            pending.pendingTimetableRevision !== revision) expired();
        stopped(signal);
        // Keep the verified audit and grades the pending marker carried over from
        // the completed session; the marker itself is never written back.
        const marker: Data = pending ?? {};
        const keptAudit = decodePuOfficialCreditAuditStorage(marker.officialCreditAudit);
        const keptMypu = schoolSessionCookies(marker.mypuCookies);
        const audit = keptAudit && keptMypu && keptAudit.studentId === studentId &&
          typeof marker.timetableRevision === 'string' &&
          marker.officialCreditAuditRevision === digest(JSON.stringify([marker.timetableRevision, auditScope])).slice(0, 32)
          ? keptAudit : null;
        const keptGrades = cleanPuHistoricalGrades(marker.historicalGrades, marker.historicalGradesFetchedAt,
          fetchedAt, SESSION_TTL_MS);
        let sessionData: Data = {
          ownerUid: uid, studentId, purpose: 'timetable', cookies,
          timetableRevision: revision, createdAt: new Date(fetchedAt), expiresAt: new Date(expiresAt),
          ...(audit && keptMypu ? {
            officialCreditAudit: encodePuOfficialCreditAuditStorage(audit), mypuCookies: keptMypu,
            officialCreditAuditRevision: digest(JSON.stringify([revision, auditScope])).slice(0, 32),
          } : {}),
          ...(keptGrades ? { ...keptGrades, ...(!audit && keptMypu ? { mypuCookies: keptMypu } : {}) } : {}),
        };
        if (!fitsPuSchoolDocument(ref.path, sessionData)) sessionData = withoutHistoricalGrades(sessionData);
        if (!fitsPuSchoolDocument(ref.path, sessionData)) sessionData = withoutOptionalSchoolAudit(sessionData);
        if (!fitsPuSchoolDocument(ref.path, sessionData)) unavailable();
        tx.set(ref, sessionData);
      });
      stopped(signal);
      return creditResponse(result, data.creditContextVersion);
    } catch (error) {
      // Only undo this attempt. A newer login or a deleted session stays intact.
      await db.runTransaction(async tx => {
        const latest = await tx.get(ref);
        const current = latest.data();
        if (!latest.exists || current?.ownerUid !== uid ||
            (current.pendingTimetableRevision !== revision && current.timetableRevision !== revision)) return;
        if (previous && !signal?.aborted) tx.set(ref, previous);
        else tx.delete(ref);
      }).catch(() => undefined);
      sourceFailure(error);
    }
  };
}
