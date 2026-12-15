import { createHash } from 'node:crypto';
import { decodePuOfficialCreditAudit, type PuOfficialCreditAudit } from '@campus/shared/src/puOfficialCreditAudit';
import type { PuOfficialCreditAuditState } from '../puOfficialCreditAudit';
import type { CallableRequest } from './groupInviteHandlers';
import { HttpsError } from './httpsError';
import { schoolSessionCookies } from './academicRecordsHandlers';
import { decodePuOfficialCreditAuditStorage, encodePuOfficialCreditAuditStorage } from './puOfficialCreditAuditStorage';
import { fitsPuSchoolDocument } from './puSchoolDocumentBudget';
import { puSchoolSessionUid, requirePuSchoolSessionOwner, readOwnedPuSchoolSession,
  type OwnedPuSchoolSession, type PuTimetableFirestore } from './puTimetableHandler';

type Data = Record<string, unknown>;
export type PuOfficialCreditAuditSource = {
  read(cookies: Record<string, string>, studentId: string, options?: {
    signal?: AbortSignal; mypuCookies?: Record<string, string> | null;
  }): Promise<{ report: PuOfficialCreditAudit; mypuCookies: Record<string, string> }>;
};
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
const object = (value: unknown): value is Data => !!value && typeof value === 'object' && !Array.isArray(value);
const revisionPattern = /^[a-f0-9]{32}$/;
type Failure = 'CONNECT_REQUIRED' | 'SESSION_EXPIRED' | 'IDENTITY_MISMATCH' | 'REVISION_MISMATCH' | 'UNAVAILABLE';
function fail(kind: Failure): never {
  const messages: Record<Failure, string> = {
    CONNECT_REQUIRED: '請先登入學校帳號，再更新學分試算。',
    SESSION_EXPIRED: '學校連線已過期，請重新登入學校帳號。',
    IDENTITY_MISMATCH: '學分試算與目前的校園帳號不符，請重新登入。',
    REVISION_MISMATCH: '學校連線已更新，請重新載入學分試算。',
    UNAVAILABLE: '目前無法更新校方學分試算，請稍後再試。',
  };
  throw new HttpsError(kind === 'UNAVAILABLE' ? 'unavailable' : kind === 'IDENTITY_MISMATCH' ? 'permission-denied' : 'failed-precondition',
    messages[kind], { code: `PU_CREDIT_AUDIT_${kind}` });
}
function sourceFailure(error: unknown): never {
  if (error instanceof HttpsError && object(error.details) &&
      String(error.details.code).startsWith('PU_CREDIT_AUDIT_')) throw error;
  const code = object(error) ? String(error.code ?? '') : '';
  if (code === 'identity-mismatch' || code === 'permission-denied') fail('IDENTITY_MISMATCH');
  if (code === 'unauthenticated') throw new HttpsError('unauthenticated', '請重新登入學校帳號。', {
    code: 'PU_CREDIT_AUDIT_SESSION_EXPIRED',
  });
  if (code === 'session-expired') fail('SESSION_EXPIRED');
  fail('UNAVAILABLE');
}
const cookiesDigest = (cookies: Record<string, string>) => digest(JSON.stringify(Object.entries(cookies).sort()));

/** Saved reads never contact school. Refresh accepts only an opaque, owned revision. */
export function createPuOfficialCreditAuditHandler({ db, source, now = Date.now, signal }: {
  db: PuTimetableFirestore; source: PuOfficialCreditAuditSource; now?: () => number; signal?: AbortSignal;
}) {
  return async (request: CallableRequest): Promise<PuOfficialCreditAuditState> => {
    const data = request.data;
    if (!object(data) || !['saved', 'refresh'].includes(String(data.action)) ||
        Object.keys(data).some(key => !['action', ...(data.action === 'refresh' ? ['expectedRevision'] : [])].includes(key)) ||
        (data.action === 'refresh' && (typeof data.expectedRevision !== 'string' || !revisionPattern.test(data.expectedRevision)))) {
      throw new HttpsError('invalid-argument', '學分試算請求格式不正確。');
    }
    const stop = () => { if (signal?.aborted) fail('UNAVAILABLE'); };
    stop();
    let uid: string;
    try { uid = puSchoolSessionUid(request); } catch (error) { sourceFailure(error); }
    const token = request.auth?.token ?? {};
    const owner = async (tx?: Parameters<Parameters<PuTimetableFirestore['runTransaction']>[0]>[0]) => {
      try { return await requirePuSchoolSessionOwner(db, uid, token, now, tx); }
      catch (error) { return sourceFailure(error); }
    };
    const studentId = await owner();
    const canonicalRef = db.doc(`_puSessions/timetable-${digest(uid)}`);
    const scopeRevision = (session: OwnedPuSchoolSession) => digest(JSON.stringify([
      session.revision, typeof token.bindingRevision === 'string' ? token.bindingRevision : 'school-session',
    ])).slice(0, 32);
    const readSession = (ref: OwnedPuSchoolSession['ref'], value: Data | undefined) => {
      if (value && Object.hasOwn(value, 'pendingTimetableRevision')) return null;
      return readOwnedPuSchoolSession(ref, value, uid, studentId, now());
    };
    const publicState = (session: OwnedPuSchoolSession | null): PuOfficialCreditAuditState => {
      const revision = session ? scopeRevision(session) : null;
      const saved = session?.data.officialCreditAuditRevision === revision
        ? decodePuOfficialCreditAuditStorage(session?.data.officialCreditAudit) : null;
      const snapshot = saved && saved.studentId === studentId &&
        Date.parse(saved.fetchedAt) <= now() + 60_000 ? saved : null;
      return { kind: 'pu-official-credit-audit-state', ownerUid: uid, schoolId: 'pu', connected: !!session,
        revision, expiresAt: session ? new Date(session.expiresAt).toISOString() : null, snapshot };
    };
    let session: OwnedPuSchoolSession | null;
    let legacyRef: OwnedPuSchoolSession['ref'] | null = null;
    try {
      const current = await canonicalRef.get();
      if (current.exists) session = readSession(canonicalRef, current.data());
      else {
        const legacy = await db.collection('_puSessions').where('ownerUid', '==', uid)
          .orderBy('expiresAt', 'desc').limit(1).get();
        const candidate = legacy.docs[0];
        legacyRef = candidate && candidate.ref.path !== canonicalRef.path ? candidate.ref : null;
        session = candidate ? readSession(candidate.ref, candidate.data()) : null;
      }
    } catch { fail('UNAVAILABLE'); }
    if (data.action === 'saved') {
      try {
        // Read the owner and winning session together; the initial legacy
        // snapshot may already have been replaced by a canonical connection.
        const state = await db.runTransaction(async tx => {
          const [currentOwner, canonical] = await Promise.all([owner(tx), tx.get(canonicalRef)]);
          if (currentOwner !== studentId) fail('IDENTITY_MISMATCH');
          let current = canonical.exists ? readSession(canonicalRef, canonical.data()) : null;
          if (!canonical.exists && legacyRef) {
            const legacy = await tx.get(legacyRef);
            current = legacy.exists ? readSession(legacyRef, legacy.data()) : null;
          }
          stop();
          return publicState(current);
        });
        stop();
        return state;
      } catch (error) { sourceFailure(error instanceof HttpsError ? error : undefined); }
    }
    if (!session) fail('CONNECT_REQUIRED');
    if (scopeRevision(session) !== data.expectedRevision) fail('REVISION_MISMATCH');
    let captured: Awaited<ReturnType<PuOfficialCreditAuditSource['read']>>;
    try {
      captured = await source.read(session.cookies, studentId, {
        signal, mypuCookies: schoolSessionCookies(session.data.mypuCookies),
      });
    } catch (error) { sourceFailure(error); }
    stop();
    const report = decodePuOfficialCreditAudit(captured.report);
    if (!report || report.summaryAvailability !== 'available' ||
        !Number.isFinite(Date.parse(report.fetchedAt)) || Date.parse(report.fetchedAt) > now() + 60_000 ||
        Date.parse(report.fetchedAt) < now() - 5 * 60_000) fail('UNAVAILABLE');
    if (report.studentId !== studentId) fail('IDENTITY_MISMATCH');
    const mypuCookies = schoolSessionCookies(captured.mypuCookies);
    if (!mypuCookies) fail('UNAVAILABLE');
    // School I/O occurs outside the transaction. Revocation, replacement, or a
    // later login wins even if the old request finishes successfully.
    try {
      return await db.runTransaction(async tx => {
        const [currentOwner, latest, canonical] = await Promise.all([
          owner(tx), tx.get(session.ref), tx.get(canonicalRef),
        ]);
        const current = latest.exists ? readSession(session.ref, latest.data()) : null;
        if (currentOwner !== studentId) fail('IDENTITY_MISMATCH');
        if (!current || (session.ref.path !== canonicalRef.path && canonical.exists) ||
            scopeRevision(current) !== data.expectedRevision ||
            cookiesDigest(current.cookies) !== cookiesDigest(session.cookies)) fail('REVISION_MISMATCH');
        stop();
        const saved = publicState(current).snapshot;
        if (saved && Date.parse(saved.fetchedAt) > Date.parse(report.fetchedAt)) return publicState(current);
        const updated = { ...current.data, mypuCookies, officialCreditAudit: encodePuOfficialCreditAuditStorage(report),
          officialCreditAuditRevision: scopeRevision(current) };
        // The report's own limit does not cover the existing session fields.
        // Reject before writing so an unavailable refresh preserves its snapshot.
        if (!fitsPuSchoolDocument(current.ref.path, updated)) fail('UNAVAILABLE');
        tx.set(current.ref, updated);
        return publicState({ ...current, data: updated });
      });
    } catch (error) { sourceFailure(error); }
  };
}
