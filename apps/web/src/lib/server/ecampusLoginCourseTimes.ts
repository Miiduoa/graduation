import 'server-only';
import { isPuEcampusLoginCourseReadEnabled } from '@campus/shared/src/puEcampusDataPolicy';
import { createPuCampusGateway, type PuTimetableCampusGateway } from './puCampusClient';
import { canonicalizePuStudentId } from './puIdentity';
import type { PuOfficialCreditAudit } from '@campus/shared/src/puOfficialCreditAudit';
import type { PuOfficialCreditAuditSource } from './puOfficialCreditAuditHandler';

/** The optional E campus read shares the login flow, so it has its own smaller deadline. */
export const ECAMPUS_LOGIN_READ_TIMEOUT_MS = 15_000;
const ECAMPUS_LOGIN_HOP_TIMEOUT_MS = 8_000;

/** Server-only handoff input; cookies and the verified student number never enter the login response. */
export type EcampusLoginCourseResult = {
  studentId: string;
  cookies: Record<string, string>;
  timetable: unknown;
  fetchedAt: number;
  officialCreditAudit?: PuOfficialCreditAudit;
  mypuCookies?: Record<string, string>;
};
export type EcampusLoginCourseRead = (input: {
  account: string;
  password: string;
  /** The authenticated TronClass profile names the student; the typed account is only a login spelling. */
  profileUserNo: string;
  signal: AbortSignal;
}) => Promise<EcampusLoginCourseResult | null>;

/**
 * Reuse the single bounded timetable login/parser. Its final page must name the
 * verified profile's student number, and missing meetings remain partial courses.
 * Any failure only omits the optional timetable; it never fails TronClass sign-in.
 */
export function createEcampusLoginCourseRead(dependencies: {
  gateway?: Pick<PuTimetableCampusGateway, 'loginStudentTimetable'>;
  timeoutMs?: number;
  now?: () => number;
  /** Optional narrow source shares this login's already verified cookie jar and deadline. */
  readCreditAudit?: PuOfficialCreditAuditSource['read'];
} = {}): EcampusLoginCourseRead {
  return async ({ account, password, profileUserNo, signal }) => {
    if (!isPuEcampusLoginCourseReadEnabled() || signal.aborted) return null;
    const expected = canonicalizePuStudentId(profileUserNo);
    if (!expected) return null;
    const requested = dependencies.timeoutMs ?? ECAMPUS_LOGIN_READ_TIMEOUT_MS;
    const timeoutMs = Number.isFinite(requested) && requested > 0
      ? Math.min(ECAMPUS_LOGIN_READ_TIMEOUT_MS, requested) : ECAMPUS_LOGIN_READ_TIMEOUT_MS;
    const controller = new AbortController();
    const stop = AbortSignal.any([signal, controller.signal]);
    let captured: EcampusLoginCourseResult | null = null;
    let onAbort!: () => void;
    const cancelled = new Promise<EcampusLoginCourseResult | null>(resolve => {
      onAbort = () => resolve(signal.aborted ? null : captured);
      stop.addEventListener('abort', onAbort, { once: true });
      if (stop.aborted) onAbort();
    });
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const gateway = dependencies.gateway ?? createPuCampusGateway();
      const read = Promise.resolve().then(async () => {
        if (stop.aborted) return null;
        const result = await gateway.loginStudentTimetable(account, password, {
          expectedStudentId: expected, accountFromTronClass: true,
          timeoutMs, hopTimeoutMs: Math.min(ECAMPUS_LOGIN_HOP_TIMEOUT_MS, timeoutMs), signal: stop,
        });
        if (stop.aborted) return null;
        captured = { studentId: expected, cookies: result.cookies, timetable: result.timetable,
          fetchedAt: (dependencies.now ?? Date.now)() };
        if (dependencies.readCreditAudit) {
          try {
            const audit = await dependencies.readCreditAudit(result.cookies, expected, { signal: stop });
            if (!stop.aborted && audit.report.studentId === expected) captured = {
              ...captured, officialCreditAudit: audit.report, mypuCookies: audit.mypuCookies,
            };
          } catch { /* A slow or unavailable audit never discards the verified timetable. */ }
        }
        return signal.aborted ? null : captured;
      }).catch(() => null);
      return await Promise.race([read, cancelled]);
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
      stop.removeEventListener('abort', onAbort);
      controller.abort();
    }
  };
}

export const readEcampusCourseTimesAtLogin = createEcampusLoginCourseRead({
  readCreditAudit: async (...args) =>
    (await import('./puOfficialCreditAuditSource')).puOfficialCreditAuditSource.read(...args),
});
