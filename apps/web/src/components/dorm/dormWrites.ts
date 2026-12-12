import { dormRequestKey, type DormAnnouncementReceipt } from '@campus/shared/src/dormWorkflow';

const CREATES = new Set(['requestLeave', 'submitRepair', 'registerPackage', 'announce']);

/**
 * The server deduplicates creates by key without comparing their contents. Keep a
 * separate key for every unresolved payload, only in this mounted account's memory.
 */
export function prepareDormWrite(
  pending: Map<string, string>,
  scope: string,
  data: Record<string, unknown>,
) {
  if (!CREATES.has(String(data.action))) return { payload: data, clear: () => {} };
  const fingerprint = JSON.stringify([scope, data]);
  const key = pending.get(fingerprint) ?? dormRequestKey();
  pending.set(fingerprint, key);
  return {
    payload: { ...data, key },
    clear: () => {
      if (pending.get(fingerprint) === key) pending.delete(fingerprint);
    },
  };
}

type DormWriteReceipt = DormAnnouncementReceipt & {
  success: boolean;
  updated?: number;
  skipped?: number;
};

function count(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

/** A successful HTTP transport does not prove that a mutation was accepted. */
export function validateDormWrite(action: string, raw: unknown): DormWriteReceipt {
  const invalid = new Error('尚未確認操作結果，請重新整理紀錄後再試。');
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) throw invalid;
  const row = raw as Record<string, unknown>;
  if (action === 'collectPackages' || action === 'returnPackage') {
    if (!count(row.updated) || !count(row.skipped) || row.success !== (row.updated > 0)) throw invalid;
    return { success: row.success, updated: row.updated, skipped: row.skipped };
  }
  if (row.success !== true) throw invalid;
  if (CREATES.has(action) && (typeof row.id !== 'string' || !row.id.trim())) throw invalid;
  const receipt: DormWriteReceipt = { success: true };
  if (action === 'announce') {
    for (const key of ['recipients', 'acceptedRecipients', 'pendingRecipients', 'unconfirmedRecipients'] as const) {
      const value = row[key];
      if (value === undefined) continue;
      if (!count(value)) throw invalid;
      receipt[key] = value;
    }
  }
  return receipt;
}
