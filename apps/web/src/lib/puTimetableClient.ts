import { decodePuTimetableConnection, decodePuTimetableSnapshot, decodePuTimetableLoginClaimResult,
  type PuTimetableConnection, type PuTimetableSnapshot, type PuTimetableLoginClaimResult } from './puTimetable';

export type PuTimetableAuthUser = { uid: string; getIdToken: () => Promise<string> };
export class PuTimetableRequestError extends Error {
  constructor(readonly code: string, readonly terminal = false) {
    super(puTimetableErrorMessage(code));
    this.name = 'PuTimetableRequestError';
  }
}
export function puTimetableErrorMessage(code: string): string {
  if (code === 'PU_TIMETABLE_CREDENTIALS') return 'E 校園密碼無法確認，請重新輸入。';
  if (code === 'PU_TIMETABLE_IDENTITY_MISMATCH') return '目前無法確認你的校園身分，請重新登入。';
  if (code === 'PU_TIMETABLE_CONNECT_REQUIRED' || code === 'PU_TIMETABLE_SESSION_EXPIRED') return '請連接 E 校園以讀取課表。';
  return 'E 校園課表暫時無法更新，已保留上次讀取的資料。';
}
export type PuTimetableClient = {
  status: (signal: AbortSignal) => Promise<PuTimetableConnection>;
  read: (signal: AbortSignal, expectedRevision: string) => Promise<PuTimetableSnapshot>;
  connect: (signal: AbortSignal, password: string) => Promise<PuTimetableSnapshot>;
  claimLogin?: (signal: AbortSignal, token: string) => Promise<PuTimetableLoginClaimResult>;
};
const record = (value: unknown): Record<string, unknown> =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const terminalCodes = new Set(['PU_TIMETABLE_SESSION_EXPIRED', 'PU_TIMETABLE_IDENTITY_MISMATCH', 'PU_TIMETABLE_CONNECT_REQUIRED']);

/** Same-origin callable. The server selects the student's account and session. */
export function createPuTimetableClient(currentUser: () => PuTimetableAuthUser | null): PuTimetableClient {
  async function request(data: Record<string, string | number>, signal: AbortSignal) {
    const user = currentUser();
    if (!user) throw new PuTimetableRequestError('PU_TIMETABLE_IDENTITY_MISMATCH', true);
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) controller.abort();
    const timer = setTimeout(abort, 45_000);
    const deadline = new Promise<never>((_, reject) => {
      const fail = () => reject(new PuTimetableRequestError('PU_TIMETABLE_UNAVAILABLE'));
      if (controller.signal.aborted) fail();
      else controller.signal.addEventListener('abort', fail, { once: true });
    });
    try {
      return await Promise.race([deadline, (async () => {
      const token = await user.getIdToken();
      if (currentUser() !== user) throw new PuTimetableRequestError('PU_TIMETABLE_IDENTITY_MISMATCH', true);
      if (controller.signal.aborted) throw new PuTimetableRequestError('PU_TIMETABLE_UNAVAILABLE');
      const response = await fetch('/api/fn/puTimetable', {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ data }), cache: 'no-store', redirect: 'error', signal: controller.signal,
      });
      const payload = record(await response.json());
      if (currentUser() !== user) throw new PuTimetableRequestError('PU_TIMETABLE_IDENTITY_MISMATCH', true);
      if (controller.signal.aborted) throw new PuTimetableRequestError('PU_TIMETABLE_UNAVAILABLE');
      if (!response.ok || payload.error) {
        const error = record(payload.error), details = record(error.details);
        const code = typeof details.code === 'string' && /^PU_TIMETABLE_[A-Z_]+$/.test(details.code)
          ? details.code : response.status === 401 || response.status === 403 ? 'PU_TIMETABLE_IDENTITY_MISMATCH' : 'PU_TIMETABLE_UNAVAILABLE';
        throw new PuTimetableRequestError(code, response.status === 401 || response.status === 403 || terminalCodes.has(code));
      }
      const decoded = data.action === 'status' ? decodePuTimetableConnection(payload.result)
        : data.action === 'claim-login' ? decodePuTimetableLoginClaimResult(payload.result) : decodePuTimetableSnapshot(payload.result);
      if (!decoded) throw new PuTimetableRequestError('PU_TIMETABLE_UNAVAILABLE');
      if (decoded.ownerUid !== user.uid || (data.action === 'read' && (!('revision' in decoded) || decoded.revision !== data.expectedRevision)))
        throw new PuTimetableRequestError('PU_TIMETABLE_IDENTITY_MISMATCH', true);
      return decoded;
      })()]);
    } catch (error) {
      if (error instanceof PuTimetableRequestError) throw error;
      throw new PuTimetableRequestError('PU_TIMETABLE_UNAVAILABLE');
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', abort);
    }
  }
  return {
    status: signal => request({ action: 'status' }, signal) as Promise<PuTimetableConnection>,
    read: (signal, expectedRevision) => request({ action: 'read', expectedRevision, creditContextVersion: 1 }, signal) as Promise<PuTimetableSnapshot>,
    connect: (signal, password) => request({ action: 'connect', password, creditContextVersion: 1 }, signal) as Promise<PuTimetableSnapshot>,
    claimLogin: (signal, token) => request({ action: 'claim-login', token, creditContextVersion: 1 }, signal) as Promise<PuTimetableLoginClaimResult>,
  };
}
