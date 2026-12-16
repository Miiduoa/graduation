import 'server-only';
import {
  isPuEcampusHistoricalGradesFetchEnabled,
  isPuEcampusLoginCourseReadEnabled,
} from '@campus/shared/src/puEcampusDataPolicy';
import { createPuCampusGateway, type PuTimetableCampusGateway } from './puCampusClient';
import { canonicalizePuStudentId } from './puIdentity';
import type { PuOfficialCreditAudit } from '@campus/shared/src/puOfficialCreditAudit';
import type { PuOfficialCreditAuditSource } from './puOfficialCreditAuditHandler';
import { schoolSessionCookies } from './academicRecordsHandlers';
import { publicCampusDataResult } from '../../../../../backend/functions/lib/puSessionStore.js';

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
  /** Public grades result only (no cookies or internal errors). */
  historicalGrades?: unknown;
  historicalGradesFetchedAt?: number;
};
/** Reads historical grades with an existing school cookie jar; it never logs in. */
export type EcampusLoginGradesRead = (
  cookies: Record<string, string>,
  studentId: string,
  options: { signal: AbortSignal; mypuCookies: Record<string, string> | null },
) => Promise<unknown>;

/** Defense in depth: none of these ever belong in a saved public grades result. */
const PRIVATE_GRADE_FIELDS = ['cookies', 'mypuCookies', 'error', 'stack', 'html', 'rawHtml'];

function publicHistoricalGrades(value: unknown): {
  historicalGrades: Record<string, unknown>; mypuCookies: Record<string, string> | null;
} | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const source = value as Record<string, unknown>;
  if (source.success !== true || !Array.isArray(source.grades)) return null;
  const historicalGrades = { ...(publicCampusDataResult('grades', source) as Record<string, unknown>) };
  for (const key of PRIVATE_GRADE_FIELDS) delete historicalGrades[key];
  return { historicalGrades, mypuCookies: schoolSessionCookies(source.mypuCookies) };
}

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
  /** Optional historical grades read; same cookie jar, same deadline, called at most once. */
  readHistoricalGrades?: EcampusLoginGradesRead;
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
        const clock = dependencies.now ?? Date.now;
        let current: EcampusLoginCourseResult = { studentId: expected, cookies: result.cookies,
          timetable: result.timetable, fetchedAt: clock() };
        captured = current;
        // The audit and grades start together on the same verified alcat cookie jar,
        // so the shared deadline keeps whichever already finished. Neither posts credentials.
        const readAudit = dependencies.readCreditAudit;
        const audit = readAudit ? (async () => {
          try {
            const value = await readAudit(result.cookies, expected, { signal: stop });
            if (!stop.aborted && value.report.studentId === expected) {
              // The audit's MYPU session is preferred over the one from the grades read.
              current = { ...current, officialCreditAudit: value.report, mypuCookies: value.mypuCookies };
              captured = current;
            }
          } catch { /* A slow or unavailable audit never discards the verified timetable. */ }
        })() : null;
        const readGrades = isPuEcampusHistoricalGradesFetchEnabled() ? dependencies.readHistoricalGrades : undefined;
        const grades = readGrades ? (async () => {
          try {
            // No MYPU session is passed: the reader walks its own SSO bridge from the alcat session.
            const value = publicHistoricalGrades(await readGrades(result.cookies, expected, {
              signal: stop, mypuCookies: null,
            }));
            if (value && !stop.aborted) {
              current = {
                ...current, historicalGrades: value.historicalGrades, historicalGradesFetchedAt: clock(),
                ...(!current.officialCreditAudit && value.mypuCookies ? { mypuCookies: value.mypuCookies } : {}),
              };
              captured = current;
            }
          } catch { /* Grades are optional; a failure never discards the timetable or audit. */ }
        })() : null;
        await Promise.all([audit, grades]);
        return signal.aborted ? null : current;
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
  // The academic source installs the campus relay transport before using puScraper.puFetchGrades.
  readHistoricalGrades: async (cookies, studentId, options) => {
    void studentId;
    return (await import('./academicSchoolSource')).academicSchoolSource.grades(cookies, '', options);
  },
});
