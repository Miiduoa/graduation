import { decodePuOfficialCreditAuditState, type PuOfficialCreditAuditState } from './puOfficialCreditAudit';
import { PU_TIMETABLE_REVISION } from './puTimetable';

export type PuCreditAuditAuthUser = { uid: string; getIdToken: () => Promise<string> };
const TERMINAL_CODES = new Set([
  'PU_CREDIT_AUDIT_CONNECT_REQUIRED', 'PU_CREDIT_AUDIT_SESSION_EXPIRED',
  'PU_CREDIT_AUDIT_IDENTITY_MISMATCH', 'PU_CREDIT_AUDIT_REVISION_MISMATCH',
]);

export class PuOfficialCreditAuditError extends Error {
  readonly terminal: boolean;
  constructor(readonly code: string, terminal = TERMINAL_CODES.has(code)) {
    super(code);
    this.name = 'PuOfficialCreditAuditError';
    this.terminal = terminal;
  }
}

export type PuOfficialCreditAuditClient = {
  saved(signal: AbortSignal): Promise<PuOfficialCreditAuditState>;
  refresh(signal: AbortSignal, expectedRevision: string): Promise<PuOfficialCreditAuditState>;
};
const object = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};

/** Only an explicit refresh asks the server to read the school. */
export function createPuOfficialCreditAuditClient(currentUser: () => PuCreditAuditAuthUser | null): PuOfficialCreditAuditClient {
  async function request(action: 'saved' | 'refresh', signal: AbortSignal, expectedRevision?: string) {
    const user = currentUser();
    if (!user) throw new PuOfficialCreditAuditError('PU_CREDIT_AUDIT_IDENTITY_MISMATCH');
    if (action === 'refresh' && (!expectedRevision || !PU_TIMETABLE_REVISION.test(expectedRevision)))
      throw new PuOfficialCreditAuditError('PU_CREDIT_AUDIT_REVISION_MISMATCH');
    const startedAt = Date.now();
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
    const timer = setTimeout(abort, 45_000);
    const deadline = new Promise<never>((_, reject) => {
      const fail = () => reject(new PuOfficialCreditAuditError('PU_CREDIT_AUDIT_UNAVAILABLE'));
      if (controller.signal.aborted) fail();
      else controller.signal.addEventListener('abort', fail, { once: true });
    });
    const checkOwner = () => {
      if (currentUser() !== user) throw new PuOfficialCreditAuditError('PU_CREDIT_AUDIT_IDENTITY_MISMATCH');
      if (controller.signal.aborted) throw new PuOfficialCreditAuditError('PU_CREDIT_AUDIT_UNAVAILABLE');
    };
    try {
      return await Promise.race([deadline, (async () => {
        const token = await user.getIdToken();
        checkOwner();
        const response = await fetch('/api/fn/puOfficialCreditAudit', {
          method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ data: { action, ...(action === 'refresh' ? { expectedRevision } : {}) } }),
          cache: 'no-store', redirect: 'error', signal: controller.signal,
        });
        const payload = object(await response.json());
        checkOwner();
        if (!response.ok || payload.error) {
          const details = object(object(payload.error).details);
          const code = typeof details.code === 'string' && /^PU_CREDIT_AUDIT_[A-Z_]+$/.test(details.code)
            ? details.code : response.status === 401 || response.status === 403
              ? 'PU_CREDIT_AUDIT_IDENTITY_MISMATCH' : 'PU_CREDIT_AUDIT_UNAVAILABLE';
          throw new PuOfficialCreditAuditError(code, response.status === 401 || response.status === 403 || TERMINAL_CODES.has(code));
        }
        const state = decodePuOfficialCreditAuditState(payload.result);
        if (!state) throw new PuOfficialCreditAuditError('PU_CREDIT_AUDIT_UNAVAILABLE');
        if (state.ownerUid !== user.uid) throw new PuOfficialCreditAuditError('PU_CREDIT_AUDIT_IDENTITY_MISMATCH');
        if (state.connected && Date.parse(state.expiresAt!) <= Date.now())
          throw new PuOfficialCreditAuditError('PU_CREDIT_AUDIT_SESSION_EXPIRED');
        if (state.snapshot && Date.parse(state.snapshot.fetchedAt) > Date.now() + 60_000)
          throw new PuOfficialCreditAuditError('PU_CREDIT_AUDIT_UNAVAILABLE');
        if (action === 'refresh') {
          if (!state.connected) throw new PuOfficialCreditAuditError('PU_CREDIT_AUDIT_CONNECT_REQUIRED');
          if (state.revision !== expectedRevision) throw new PuOfficialCreditAuditError('PU_CREDIT_AUDIT_REVISION_MISMATCH');
          // An old saved report is not a successful manual school update.
          if (!state.snapshot || Date.parse(state.snapshot.fetchedAt) < startedAt - 60_000)
            throw new PuOfficialCreditAuditError('PU_CREDIT_AUDIT_UNAVAILABLE');
        }
        return state;
      })()]);
    } catch (error) {
      if (error instanceof PuOfficialCreditAuditError) throw error;
      throw new PuOfficialCreditAuditError('PU_CREDIT_AUDIT_UNAVAILABLE');
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
  }
  return {
    saved: signal => request('saved', signal),
    refresh: (signal, revision) => request('refresh', signal, revision),
  };
}
