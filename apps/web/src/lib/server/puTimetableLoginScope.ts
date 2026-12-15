import { createHash } from 'node:crypto';
import type { PuOfficialCreditAudit } from '@campus/shared/src/puOfficialCreditAudit';
import type { PuOfficialCreditAuditStorage } from './puOfficialCreditAuditStorage';

/** Pure protocol helpers; importing the callable must not initialize the writer. */
export const PU_TIMETABLE_LOGIN_TTL_MS = 10 * 60_000;
const TOKEN = /^[A-Za-z0-9_-]{43}$/;

export type PuTimetableLoginCapture = {
  cookies: Record<string, string>;
  timetable: unknown;
  fetchedAt: number;
  officialCreditAudit?: PuOfficialCreditAudit;
  mypuCookies?: Record<string, string>;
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

/** The credential is opaque; only its digest is used as a server document key. */
export function puTimetableLoginHandoffPath(token: unknown): string | null {
  return typeof token === 'string' && TOKEN.test(token)
    // Reuse the existing expiring handoff retention worker, with a disjoint key.
    ? `_campusLoginHandoffs/timetable_${createHash('sha256').update(token).digest('hex')}` : null;
}
