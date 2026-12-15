import { decodePuOfficialCreditAudit, type PuOfficialCreditAudit } from '@campus/shared/src/puOfficialCreditAudit';
import { isPuTimetableInstant, PU_TIMETABLE_REVISION } from './puTimetable';

export type PuOfficialCreditAuditState = {
  kind: 'pu-official-credit-audit-state';
  ownerUid: string;
  schoolId: 'pu';
  revision: string | null;
  connected: boolean;
  expiresAt: string | null;
  snapshot: PuOfficialCreditAudit | null;
};

/** The server binds the saved school report to this exact owner and connection. */
export function decodePuOfficialCreditAuditState(value: unknown): PuOfficialCreditAuditState | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const row = value as Record<string, unknown>;
  if (Object.keys(row).some(key => !['kind', 'ownerUid', 'schoolId', 'revision', 'connected', 'expiresAt', 'snapshot'].includes(key)) ||
      row.kind !== 'pu-official-credit-audit-state' || row.schoolId !== 'pu' ||
      typeof row.ownerUid !== 'string' || !/^[^\s/\x00-\x1f\x7f]{1,128}$/.test(row.ownerUid) ||
      typeof row.connected !== 'boolean') return null;
  if (row.connected) {
    if (typeof row.revision !== 'string' || !PU_TIMETABLE_REVISION.test(row.revision) ||
        !isPuTimetableInstant(row.expiresAt)) return null;
  } else if (row.revision !== null || row.expiresAt !== null || row.snapshot !== null) return null;
  const snapshot = row.snapshot === null ? null : decodePuOfficialCreditAudit(row.snapshot);
  if (row.snapshot !== null && (!snapshot || Date.parse(snapshot.fetchedAt) >= Date.parse(row.expiresAt as string))) return null;
  return {
    kind: 'pu-official-credit-audit-state', ownerUid: row.ownerUid, schoolId: 'pu',
    revision: row.revision as string | null, connected: row.connected,
    expiresAt: row.expiresAt as string | null, snapshot,
  };
}
