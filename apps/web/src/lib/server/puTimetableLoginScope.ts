import { createHash } from 'node:crypto';
import type { PuOfficialCreditAudit } from '@campus/shared/src/puOfficialCreditAudit';
import type { PuOfficialCreditAuditStorage } from './puOfficialCreditAuditStorage';
import { publicCampusDataResult } from '../../../../../backend/functions/lib/puSessionStore.js';

/** Pure protocol helpers; importing the callable must not initialize the writer. */
export const PU_TIMETABLE_LOGIN_TTL_MS = 10 * 60_000;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export type PuTimetableLoginCapture = {
  cookies: Record<string, string>;
  timetable: unknown;
  fetchedAt: number;
  officialCreditAudit?: PuOfficialCreditAudit;
  mypuCookies?: Record<string, string>;
  historicalGrades?: unknown;
  historicalGradesFetchedAt?: number;
};
/** Private Firestore shape; the source/display report remains a separate contract. */
export type PuTimetableStoredLoginCapture = Omit<PuTimetableLoginCapture, 'officialCreditAudit'> & {
  officialCreditAudit?: PuOfficialCreditAuditStorage;
};
export type PuTimetableLoginHandoffRecord = {
  version: 1;
  purpose: 'timetable-login';
  ownerKey: string;
  bindingRevision: string;
  studentId: string;
  createdAt: Date;
  expiresAt: Date;
  timetableRevision: string;
  result: PuTimetableStoredLoginCapture | null;
  claimedUid?: string;
};

/**
 * Validates a saved or captured historical grades result: only the public
 * grade fields, a grades array, and a source time inside the allowed window.
 * The JSON round trip drops undefined values and any non-plain data.
 */
export function cleanPuHistoricalGrades(value: unknown, fetchedAt: unknown, now: number, maxAgeMs: number): {
  historicalGrades: Record<string, unknown>; historicalGradesFetchedAt: number;
} | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  if ((value as Record<string, unknown>).success !== true || !Number.isSafeInteger(fetchedAt)) return null;
  const at = fetchedAt as number;
  if (at > now + 60_000 || at <= now - maxAgeMs) return null;
  let historicalGrades: Record<string, unknown>;
  try {
    historicalGrades = JSON.parse(JSON.stringify(publicCampusDataResult('grades', value))) as Record<string, unknown>;
  } catch { return null; }
  if (!Array.isArray(historicalGrades.grades)) return null;
  return { historicalGrades, historicalGradesFetchedAt: at };
}

/** The credential is opaque; only its digest is used as a server document key. */
export function puTimetableLoginHandoffPath(token: unknown): string | null {
  return typeof token === 'string' && TOKEN.test(token)
    // Reuse the existing expiring handoff retention worker, with a disjoint key.
    ? `_campusLoginHandoffs/timetable_${createHash('sha256').update(token).digest('hex')}` : null;
}
