import 'server-only';
import { createHash, randomBytes } from 'node:crypto';
import { decodePuOfficialCreditAudit } from '@campus/shared/src/puOfficialCreditAudit';
import { decodePuTimetableSnapshot, type PuTimetableLoginReceipt } from '../puTimetable';
import { schoolSessionCookies } from './academicRecordsHandlers';
import { getFirebaseAdmin } from './firebaseAdmin';
import { canonicalizePuStudentId } from './puIdentity';
import { encodePuOfficialCreditAuditStorage, type PuOfficialCreditAuditStorage } from './puOfficialCreditAuditStorage';
import { fitsPuSchoolDocument, PU_SCHOOL_DOCUMENT_RESERVE_BYTES } from './puSchoolDocumentBudget';
import type { PuTimetableFirestore } from './puTimetableHandler';
import { cleanPuHistoricalGrades, PU_TIMETABLE_LOGIN_TTL_MS, puTimetableLoginHandoffPath,
  type PuTimetableLoginCapture, type PuTimetableStoredLoginCapture, type PuTimetableLoginHandoffRecord } from './puTimetableLoginScope';
export { PU_TIMETABLE_LOGIN_TTL_MS, puTimetableLoginHandoffPath } from './puTimetableLoginScope';
export type { PuTimetableLoginCapture, PuTimetableLoginHandoffRecord } from './puTimetableLoginScope';

const SESSION_TTL_MS = 30 * 24 * 60 * 60_000;
const REVISION = /^[a-f0-9]{32}$/;
const OWNER = /^platform:(pa_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
const digest = (value: string) => createHash('sha256').update(value).digest('hex');
// The claim accepts at most 128 UTF-16 code units. A unit needs at most three
// UTF-8 bytes; include both the future field name and string terminators too.
const HANDOFF_RESERVE_BYTES = PU_SCHOOL_DOCUMENT_RESERVE_BYTES + Buffer.byteLength('claimedUid', 'utf8') + 1 + 128 * 3 + 1;

function cleanCapture(value: PuTimetableLoginCapture | null, revision: string, studentId: string, now: number): PuTimetableStoredLoginCapture | null {
  if (!value || !Number.isSafeInteger(value.fetchedAt) || value.fetchedAt > now + 60_000 ||
      value.fetchedAt <= now - PU_TIMETABLE_LOGIN_TTL_MS) return null;
  const cookies = schoolSessionCookies(value.cookies);
  const raw = value.timetable && typeof value.timetable === 'object'
    ? value.timetable as Record<string, unknown> : null;
  if (!cookies || raw?.success !== true) return null;
  const parsed = decodePuTimetableSnapshot({
    kind: 'pu-timetable', ownerUid: 'pending-school-login', schoolId: 'pu', revision,
    fetchedAt: new Date(value.fetchedAt).toISOString(),
    expiresAt: new Date(value.fetchedAt + SESSION_TTL_MS).toISOString(),
    semester: raw.semester, courses: raw.courses, partial: raw.partial,
  });
  if (!parsed) return null;
  const audit = decodePuOfficialCreditAudit(value.officialCreditAudit);
  const mypuCookies = schoolSessionCookies(value.mypuCookies);
  const validAudit = audit && mypuCookies && audit.studentId === studentId &&
    audit.summaryAvailability === 'available' && Date.parse(audit.fetchedAt) <= now + 60_000 &&
    Date.parse(audit.fetchedAt) > now - PU_TIMETABLE_LOGIN_TTL_MS ? audit : null;
  let officialCreditAudit: PuOfficialCreditAuditStorage | null = null;
  if (validAudit) {
    try { officialCreditAudit = encodePuOfficialCreditAuditStorage(validAudit); }
    catch { /* An oversized optional audit must not discard the verified timetable. */ }
  }
  const grades = cleanPuHistoricalGrades(value.historicalGrades, value.historicalGradesFetchedAt,
    now, PU_TIMETABLE_LOGIN_TTL_MS);
  return {
    cookies, fetchedAt: value.fetchedAt,
    timetable: { success: true, semester: parsed.semester, courses: parsed.courses, partial: parsed.partial },
    ...(officialCreditAudit && mypuCookies ? { officialCreditAudit } : {}),
    ...((officialCreditAudit || grades) && mypuCookies ? { mypuCookies } : {}),
    ...(grades ?? {}),
  };
}

/**
 * Carries the single login-time school response across the existing school-session
 * bridge. It grants no identity and cannot be redeemed without the matching grant.
 * A persistence failure still yields an opaque failed-attempt receipt: the client
 * must offer manual update instead of silently contacting the school a second time.
 */
export async function createPuTimetableLoginHandoff(input: {
  ownerKey: string;
  bindingRevision: string;
  studentId: string;
  result: PuTimetableLoginCapture | null;
  signal?: AbortSignal;
}, dependencies: { db?: PuTimetableFirestore; now?: () => number } = {}): Promise<PuTimetableLoginReceipt> {
  const owner = OWNER.exec(input.ownerKey);
  const studentId = canonicalizePuStudentId(input.studentId);
  if (!owner || !studentId || !REVISION.test(input.bindingRevision)) throw new Error('Invalid timetable login scope');
  input.signal?.throwIfAborted();
  const now = (dependencies.now ?? Date.now)();
  const token = randomBytes(32).toString('base64url');
  const revision = randomBytes(16).toString('hex');
  const result = cleanCapture(input.result, revision, studentId, now);
  const expiresAt = Math.min(now + PU_TIMETABLE_LOGIN_TTL_MS,
    result ? result.fetchedAt + PU_TIMETABLE_LOGIN_TTL_MS : Infinity);
  const receipt: PuTimetableLoginReceipt = {
    kind: 'pu-timetable-login', token, accountId: owner[1]!,
    bindingRevision: input.bindingRevision, expiresAt: new Date(expiresAt).toISOString(),
  };
  try {
    const db = dependencies.db ?? (await getFirebaseAdmin())?.db as PuTimetableFirestore | undefined;
    if (!db) return receipt;
    const ref = db.doc(puTimetableLoginHandoffPath(token)!);
    const bindingRef = db.doc(`_tronClassBindings/${digest(input.ownerKey)}`);
    await db.runTransaction(async tx => {
      const binding = await tx.get(bindingRef);
      const value = binding.exists ? binding.data() : undefined;
      input.signal?.throwIfAborted();
      if (!value || value.state !== 'connected' || value.schoolId !== 'pu' ||
          value.ownerKey !== input.ownerKey || value.revision !== input.bindingRevision) return;
      let record: PuTimetableLoginHandoffRecord = {
        version: 1, purpose: 'timetable-login', ownerKey: input.ownerKey,
        bindingRevision: input.bindingRevision, studentId,
        createdAt: new Date(now), expiresAt: new Date(expiresAt),
        timetableRevision: revision, result,
      };
      const fitsClaimable = () => fitsPuSchoolDocument(ref.path, record, { reserveBytes: HANDOFF_RESERVE_BYTES });
      // Budget the complete Firestore document, including cookies, timetable,
      // metadata and the later claimedUid. The audit is optional at login;
      // retaining it must never make an otherwise usable timetable disappear.
      // Historical grades are dropped first, then the audit, never the timetable.
      if (!fitsClaimable() && record.result && record.result.historicalGrades !== undefined) {
        const withoutGrades = { ...record.result };
        delete withoutGrades.historicalGrades;
        delete withoutGrades.historicalGradesFetchedAt;
        if (!withoutGrades.officialCreditAudit) delete withoutGrades.mypuCookies;
        record = { ...record, result: withoutGrades };
      }
      if (!fitsClaimable() && record.result) {
        const timetableOnly = { ...record.result };
        delete timetableOnly.officialCreditAudit;
        delete timetableOnly.mypuCookies;
        delete timetableOnly.historicalGrades;
        delete timetableOnly.historicalGradesFetchedAt;
        record = { ...record, result: timetableOnly };
      }
      if (!fitsClaimable()) record = { ...record, result: null };
      if (!fitsClaimable()) return;
      tx.set(ref, record);
    });
  } catch {
    // School credentials, response bodies and the receipt are never logged.
  }
  input.signal?.throwIfAborted();
  return receipt;
}
