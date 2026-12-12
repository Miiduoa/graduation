import { NuniError } from '@campus/shared/src/nuni';
import {
  isTronClassAttendanceConfirmed,
  type TronClassAttendanceCheckInInput,
  type TronClassAttendanceCheckInResult,
  type TronClassAttendanceMethod,
  type TronClassAttendanceScope,
  type TronClassAttendanceSession,
  type TronClassAttendanceSnapshot,
  type TronClassAttendanceStatus,
} from '@campus/shared/src/tronClassAttendance';
import { createTronClassBindingService, type TronClassBoundSession } from './tronClassBinding';
import { assertTronClassStudentEnrollment } from './tronClassCourseEnrollment';
import { verifyTronClassSchoolIdentity } from './tronClassSchoolIdentity';
import { createTronClassAttendanceTransport } from './tronClassAttendanceTransport';
import type { LmsReadonlySource } from './tronClassLmsSource';

type Bindings = Pick<ReturnType<typeof createTronClassBindingService>, 'requireBinding' | 'assertCurrent' | 'refreshCookies'>;
export type TronClassAttendanceDependencies = {
  bindings?: Bindings;
  transport?: ReturnType<typeof createTronClassAttendanceTransport>;
  identity?: typeof verifyTronClassSchoolIdentity;
  coursePage?: NonNullable<LmsReadonlySource['fetchCoursePage']>;
  assertActor?: () => Promise<void>;
  now?: () => number;
};

const inFlight = new Set<string>();
const positiveId = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
function invalidSource(): never { throw new NuniError(502, 'TRONCLASS_ATTENDANCE_INVALID_SOURCE'); }
function invalidInput(): never { throw new NuniError(422, 'TRONCLASS_INVALID_INPUT'); }

/** Source uses moment.utc for its time fields; do not interpret naive values in the host timezone. */
function sourceInstant(value: unknown): string | null {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})?$/.test(value)) return null;
  const normalized = /(?:Z|[+-]\d{2}:\d{2})$/.test(value) ? value : `${value}Z`;
  const at = Date.parse(normalized);
  if (!Number.isFinite(at)) return null;
  // Date.parse normalizes impossible dates. Validate the calendar independently.
  const date = value.slice(0, 10);
  if (new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) !== date) return null;
  return new Date(at).toISOString();
}

function method(row: Record<string, unknown>): TronClassAttendanceMethod {
  if (row.is_radar === true) return 'radar';
  // Missing or contradictory method flags cannot authorize an answer.
  if (row.is_radar !== false || typeof row.is_number !== 'boolean') return 'unknown';
  if (row.is_number) return row.type === 'another' ? 'number' : 'unknown';
  if (row.type === 'self_registration') return 'self_registration';
  if (row.type === 'qr_rollcall') return 'qr';
  if (row.type === 'manual' || (row.type === 'another' && !row.external_api_key_id)) return 'manual';
  return 'unknown';
}

function attendanceStatus(own: Record<string, unknown> | undefined, phase: string): TronClassAttendanceStatus {
  if (own?.status === 'on_call') {
    // Timetable's on_call confirms attendance; its lateness detail schema is not verified.
    return 'present';
  }
  if (own?.status === 'absent') return phase === 'in_progress' ? 'pending' : phase === 'finished' ? 'absent' : 'unknown';
  if (own?.status === 'on_leave') return 'excused';
  return 'unknown';
}

/** Official timetable response; project only the bound student's row, never the roster or answer code. */
export function normalizeTronClassAttendance(
  value: unknown, scope: TronClassAttendanceScope, studentId: number, now: number,
): TronClassAttendanceSession[] {
  const envelope = record(value);
  if (!envelope || !Array.isArray(envelope.rollcalls) || envelope.rollcalls.length > 500 || !positiveId(studentId)) invalidSource();
  const seen = new Set<number>();
  return envelope.rollcalls.map(raw => {
    const row = record(raw);
    if (!row || !positiveId(row.id) || seen.has(row.id) || record(row.course)?.id !== scope.courseId ||
      (row.course_id !== undefined && row.course_id !== scope.courseId) ||
      typeof row.status !== 'string' || !Array.isArray(row.student_rollcalls) || row.student_rollcalls.length > 5000) invalidSource();
    seen.add(row.id);
    const students = row.student_rollcalls.map(record);
    if (students.some(student => !student || !positiveId(student.student_id))) invalidSource();
    const ownRows = students.filter(student => student!.student_id === studentId) as Record<string, unknown>[];
    if (ownRows.length > 1) invalidSource();
    const own = ownRows[0];
    if (own && ((own.rollcall_id !== undefined && own.rollcall_id !== row.id) ||
      (own.course_id !== undefined && own.course_id !== scope.courseId))) invalidSource();
    const attendanceMethod = method(row);
    const startedAt = sourceInstant(row.rollcall_time);
    const endsAt = sourceInstant(row.end_time);
    const invalidEnd = row.end_time !== undefined && row.end_time !== null && row.end_time !== '' && !endsAt;
    const invalidStart = row.rollcall_time !== undefined && row.rollcall_time !== null && row.rollcall_time !== '' && !startedAt;
    const notStarted = startedAt !== null && Date.parse(startedAt) > now;
    const isOpen = row.status === 'in_progress' && !invalidStart && !notStarted && !invalidEnd && (!endsAt || Date.parse(endsAt) > now);
    const status = attendanceStatus(own, row.status);
    const canCheckIn = isOpen && own?.status === 'absent' && ['number', 'self_registration'].includes(attendanceMethod);
    let blockedReason: string | null = null;
    if (!canCheckIn && !isTronClassAttendanceConfirmed(status)) {
      blockedReason = invalidStart ? '點名開始時間無法確認，請重新整理。'
        : notStarted ? '這次點名尚未開始。'
        : invalidEnd ? '點名截止時間無法確認，請重新整理。'
        : status === 'unknown' ? '尚未取得本人的點名狀態，請重新整理。'
        : !isOpen ? '這次點名已停止接受簽到。'
        : attendanceMethod === 'qr' ? '這次使用 QR 點名，站內掃碼尚未開放。'
        : attendanceMethod === 'radar' ? '這次使用雷達點名，站內近距離驗證尚未開放。'
        : attendanceMethod === 'manual' ? '這次由教師登記出席。'
        : '目前無法使用這種點名方式。';
    }
    return {
      id: row.id, courseId: scope.courseId,
      title: typeof row.title === 'string' && row.title.trim() ? row.title.trim().slice(0, 300) : '課堂點名',
      method: attendanceMethod, status, isOpen, startedAt, endsAt, canCheckIn, blockedReason,
    };
  });
}

function scopeInput(input: TronClassAttendanceScope): void {
  if (!input || !positiveId(input.courseId) || typeof input.revision !== 'string' || !/^[a-f0-9]{32}$/.test(input.revision)) invalidInput();
}

function checkInInput(input: TronClassAttendanceCheckInInput): void {
  scopeInput(input);
  if (!positiveId(input.rollcallId) || input.confirmed !== true ||
    (input.method !== 'number' && input.method !== 'self_registration') ||
    (input.method === 'number' ? typeof input.numberCode !== 'string' || !/^\d{4}$/.test(input.numberCode)
      : input.numberCode !== undefined)) invalidInput();
}

export function createTronClassAttendanceService(dependencies: TronClassAttendanceDependencies = {}) {
  const bindings = dependencies.bindings ?? createTronClassBindingService();
  const transport = dependencies.transport ?? createTronClassAttendanceTransport();
  const now = dependencies.now ?? Date.now;

  async function run(
    ownerKey: string, input: TronClassAttendanceScope, signal: AbortSignal | undefined,
    answer?: TronClassAttendanceCheckInInput,
  ): Promise<TronClassAttendanceSnapshot | TronClassAttendanceCheckInResult> {
    scopeInput(input);
    if (answer) checkInInput(answer);
    const controller = new AbortController();
    const abort = () => controller.abort();
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) abort();
    const timer = setTimeout(abort, 45_000);
    const timedOut = () => new NuniError(504, 'TRONCLASS_READ_TIMEOUT');
    let onAbort!: () => void;
    const interrupted = new Promise<never>((_, reject) => {
      onAbort = () => reject(timedOut());
      controller.signal.addEventListener('abort', onAbort, { once: true });
      if (controller.signal.aborted) onAbort();
    });
    void interrupted.catch(() => undefined);
    const wait = <T>(pending: Promise<T>): Promise<T> => Promise.race([pending, interrupted]);
    let binding!: TronClassBoundSession;
    let studentId: number | undefined;
    let readDays: string[] | undefined;
    const check = async () => {
      if (controller.signal.aborted) throw new NuniError(504, 'TRONCLASS_READ_TIMEOUT');
      await wait(dependencies.assertActor?.() ?? Promise.resolve());
      if (binding) {
        if (binding.revision !== input.revision || binding.schoolId !== 'pu' || !positiveId(binding.userId) ||
          (studentId !== undefined && binding.userId !== studentId)) {
          throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
        }
        await wait(bindings.assertCurrent(ownerKey, binding.revision, binding.userId));
        if (!Number.isFinite(Date.parse(binding.expiresAt)) || Date.parse(binding.expiresAt) <= now()) {
          throw new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED');
        }
      }
      if (controller.signal.aborted) throw new NuniError(504, 'TRONCLASS_READ_TIMEOUT');
    };
    // A failed authorization check must not be treated as an ordinary readback failure.
    let snapshotAccessFailed = false;
    const checkSnapshotAccess = async () => {
      try { await check(); }
      catch (error) { snapshotAccessFailed = true; throw error; }
    };
    const readSnapshot = async (): Promise<TronClassAttendanceSnapshot> => {
      const at = now();
      if (!Number.isFinite(at)) invalidSource();
      // Match the official UTC default and also cover Taiwan's next calendar day.
      const days = readDays ??= [...new Set([new Date(at).toISOString().slice(0, 10), new Date(at + 8 * 3600_000).toISOString().slice(0, 10)])];
      const sessions = new Map<number, TronClassAttendanceSession>();
      for (const day of days) {
        await checkSnapshotAccess();
        const value = await wait(transport(binding, { method: 'GET',
          schoolPath: `/api/timetable_rollcalls?course_ids=${input.courseId}&rollcall_date=${day}` }, controller.signal));
        await checkSnapshotAccess();
        for (const session of normalizeTronClassAttendance(value, input, binding.userId, now())) {
          const previous = sessions.get(session.id);
          // A concurrent change across date reads cannot grant a check-in or a receipt.
          sessions.set(session.id, previous && JSON.stringify(previous) !== JSON.stringify(session)
            ? { ...session, status: 'unknown', canCheckIn: false, blockedReason: '點名狀態剛有變更，請重新整理。' }
            : session);
        }
      }
      const fetchedAt = now();
      if (!Number.isFinite(fetchedAt)) invalidSource();
      // An earlier date response can expire while the next date is being read.
      // Only close a previously open session; never reopen it from elapsed time.
      const currentSessions = [...sessions.values()].map(session => {
        if (!session.isOpen) return session;
        const notStarted = session.startedAt !== null && Date.parse(session.startedAt) > fetchedAt;
        const expired = session.endsAt !== null && Date.parse(session.endsAt) <= fetchedAt;
        if (!notStarted && !expired) return session;
        return {
          ...session, isOpen: false, canCheckIn: false,
          blockedReason: isTronClassAttendanceConfirmed(session.status) ? null
            : notStarted ? '這次點名尚未開始。' : '這次點名已停止接受簽到。',
        };
      });
      return { source: 'tronclass', schoolId: 'pu', courseId: input.courseId, revision: input.revision,
        fetchedAt: new Date(fetchedAt).toISOString(), sessions: currentSessions.sort((a, b) => Number(b.isOpen) - Number(a.isOpen) || b.id - a.id) };
    };
    const result = (snapshot: TronClassAttendanceSnapshot | null): TronClassAttendanceCheckInResult => ({
      source: 'tronclass', schoolId: 'pu', courseId: input.courseId, revision: input.revision, rollcallId: answer!.rollcallId,
      outcome: snapshot?.sessions.some(row => row.id === answer!.rollcallId && isTronClassAttendanceConfirmed(row.status)) ? 'confirmed' : 'unknown',
      snapshot,
    });
    try {
      await check();
      binding = await wait(bindings.requireBinding(ownerKey, input.revision));
      studentId = binding.userId;
      await check();
      const identity = await wait((dependencies.identity ?? verifyTronClassSchoolIdentity)(binding, { signal: controller.signal }));
      await check();
      if (identity.updatedCookies) {
        await wait(bindings.refreshCookies(ownerKey, binding, identity.updatedCookies));
        binding = await wait(bindings.requireBinding(ownerKey, input.revision));
        await check();
      }
      const coursePage = dependencies.coursePage ?? (await import('./tronClassLmsSource')).tronClassLmsReadonlySource.fetchCoursePage!;
      await check();
      const page = await wait(coursePage(binding.cookies, input.courseId, { signal: controller.signal, timeoutMs: 8000 }));
      await check();
      if (!page.ok) throw new NuniError(page.status === 401 ? 401 : 403,
        page.status === 401 ? 'TRONCLASS_RECONNECT_REQUIRED' : 'TRONCLASS_COURSE_ACCESS_DENIED');
      assertTronClassStudentEnrollment(page.value, input.courseId);
      const before = await readSnapshot();
      if (!answer) return before;
      const selected = before.sessions.find(row => row.id === answer.rollcallId);
      if (!selected) throw new NuniError(404, 'TRONCLASS_ATTENDANCE_NOT_FOUND');
      if (isTronClassAttendanceConfirmed(selected.status)) return result(before);
      if (!selected.canCheckIn || selected.method !== answer.method) throw new NuniError(409, 'TRONCLASS_ATTENDANCE_BLOCKED');
      await check();
      // Authorization may take long enough for the previously read window to close.
      const writeAt = now();
      if (!Number.isFinite(writeAt) || (selected.startedAt && Date.parse(selected.startedAt) > writeAt) ||
        (selected.endsAt && Date.parse(selected.endsAt) <= writeAt)) {
        throw new NuniError(409, 'TRONCLASS_ATTENDANCE_BLOCKED');
      }
      let writeError: unknown;
      try {
        await wait(transport(binding, { method: 'PUT',
          schoolPath: `/api/rollcall/${answer.rollcallId}/${answer.method === 'number' ? 'answer_number_rollcall' : 'answer_self_registration_rollcall'}`,
          body: answer.method === 'number' ? { numberCode: answer.numberCode } : {} }, controller.signal));
      } catch (error) { writeError = error; }
      // One dispatch only. Even after a lost response, query the same person's source record.
      await check();
      let after: TronClassAttendanceSnapshot | null = null;
      try { after = await readSnapshot(); }
      catch (error) {
        if (snapshotAccessFailed || (error instanceof NuniError && [401, 403, 409].includes(error.status))) throw error;
      }
      const outcome = result(after);
      if (outcome.outcome !== 'confirmed' && writeError instanceof NuniError &&
        ['TRONCLASS_ATTENDANCE_REJECTED', 'TRONCLASS_RECONNECT_REQUIRED', 'TRONCLASS_COURSE_ACCESS_DENIED', 'TRONCLASS_ATTENDANCE_NOT_FOUND'].includes(writeError.code)) throw writeError;
      return outcome;
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      controller.signal.removeEventListener('abort', onAbort);
      controller.abort();
    }
  }

  return {
    read: (ownerKey: string, input: TronClassAttendanceScope, signal?: AbortSignal) =>
      run(ownerKey, input, signal) as Promise<TronClassAttendanceSnapshot>,
    async checkIn(ownerKey: string, input: TronClassAttendanceCheckInInput, signal?: AbortSignal): Promise<TronClassAttendanceCheckInResult> {
      checkInInput(input);
      const key = JSON.stringify([ownerKey, input.revision, input.courseId, input.rollcallId]);
      if (inFlight.has(key)) throw new NuniError(409, 'TRONCLASS_ATTENDANCE_IN_PROGRESS');
      inFlight.add(key);
      try { return await run(ownerKey, input, signal, input) as TronClassAttendanceCheckInResult; }
      finally { inFlight.delete(key); }
    },
  };
}
