/**
 * Splits a failed callable write into: a definite rejection (safe to edit and resend),
 * a blocked account (failed-precondition), or an unknown result that must be read
 * back before resending (network / timeout / server error).
 */
export type AdminWriteFailure = 'rejected' | 'blocked' | 'unknown';

const UNCERTAIN = new Set(['unavailable', 'deadline-exceeded', 'internal', 'unknown', 'aborted', 'cancelled']);

export function classifyAdminWriteError(error: unknown): AdminWriteFailure {
  const raw = (error as { code?: unknown } | null)?.code;
  if (typeof raw !== 'string' || !raw) return 'unknown';
  const code = raw.replace(/^functions\//, '');
  if (UNCERTAIN.has(code)) return 'unknown';
  if (code === 'failed-precondition') return 'blocked';
  return 'rejected';
}
