/** Public, account-scoped attendance data. Never include school cookies or number_code. */
export type TronClassAttendanceMethod = 'number' | 'self_registration' | 'qr' | 'radar' | 'manual' | 'unknown';
export type TronClassAttendanceStatus = 'present' | 'late' | 'absent' | 'excused' | 'leave_early' | 'pending' | 'unknown';
export type TronClassAttendanceScope = { courseId: number; revision: string };
export type TronClassAttendanceSession = {
  id: number;
  courseId: number;
  title: string;
  method: TronClassAttendanceMethod;
  status: TronClassAttendanceStatus;
  isOpen: boolean;
  startedAt: string | null;
  endsAt: string | null;
  canCheckIn: boolean;
  blockedReason: string | null;
};
export type TronClassAttendanceSnapshot = TronClassAttendanceScope & {
  source: 'tronclass';
  schoolId: 'pu';
  fetchedAt: string;
  sessions: TronClassAttendanceSession[];
};
export type TronClassAttendanceCheckInInput = TronClassAttendanceScope & {
  rollcallId: number;
  method: 'number' | 'self_registration';
  numberCode?: string;
  confirmed: true;
};
export type TronClassAttendanceCheckInResult = TronClassAttendanceScope & {
  source: 'tronclass';
  schoolId: 'pu';
  rollcallId: number;
  outcome: 'confirmed' | 'unknown';
  snapshot: TronClassAttendanceSnapshot | null;
};

const methods: readonly string[] = ['number', 'self_registration', 'qr', 'radar', 'manual', 'unknown'];
const statuses: readonly string[] = ['present', 'late', 'absent', 'excused', 'leave_early', 'pending', 'unknown'];
const object = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);
const id = (value: unknown): value is number => typeof value === 'number' && Number.isSafeInteger(value) && value > 0;
const instant = (value: unknown): value is string => typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) &&
  Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
const only = (row: Record<string, unknown>, keys: readonly string[]) => Object.keys(row).every(key => keys.includes(key));
const scopeMatches = (row: Record<string, unknown>, scope: TronClassAttendanceScope) =>
  id(scope.courseId) && row.courseId === scope.courseId && typeof scope.revision === 'string' &&
  /^[a-f0-9]{32}$/.test(scope.revision) && row.revision === scope.revision;

export function isTronClassAttendanceScope(value: unknown): value is TronClassAttendanceScope {
  return object(value) && only(value, ['courseId', 'revision']) && id(value.courseId) &&
    typeof value.revision === 'string' && /^[a-f0-9]{32}$/.test(value.revision);
}

export function isTronClassAttendanceCheckInInput(value: unknown): value is TronClassAttendanceCheckInInput {
  return object(value) && only(value, ['courseId', 'revision', 'rollcallId', 'method', 'numberCode', 'confirmed']) &&
    isTronClassAttendanceScope({ courseId: value.courseId, revision: value.revision }) && id(value.rollcallId) &&
    value.confirmed === true && (value.method === 'number' ? typeof value.numberCode === 'string' && /^\d{4}$/.test(value.numberCode)
      : value.method === 'self_registration' && value.numberCode === undefined);
}

export function isTronClassAttendanceConfirmed(status: TronClassAttendanceStatus): boolean {
  return status === 'present' || status === 'late' || status === 'leave_early';
}

/** Reject mismatched, duplicated, incomplete or expanded private responses at both clients. */
export function parseTronClassAttendanceSnapshot(value: unknown, scope: TronClassAttendanceScope): TronClassAttendanceSnapshot | null {
  if (!object(value) || !only(value, ['source', 'schoolId', 'courseId', 'revision', 'fetchedAt', 'sessions']) ||
    value.source !== 'tronclass' || value.schoolId !== 'pu' || !scopeMatches(value, scope) ||
    !instant(value.fetchedAt) || !Array.isArray(value.sessions) || value.sessions.length > 500) return null;
  const seen = new Set<number>();
  for (const row of value.sessions) {
    if (!object(row) || !only(row, ['id', 'courseId', 'title', 'method', 'status', 'isOpen', 'startedAt', 'endsAt', 'canCheckIn', 'blockedReason']) ||
      !id(row.id) || seen.has(row.id) || row.courseId !== scope.courseId ||
      typeof row.title !== 'string' || !row.title.trim() || row.title.length > 300 ||
      typeof row.method !== 'string' || !methods.includes(row.method) ||
      typeof row.status !== 'string' || !statuses.includes(row.status) ||
      typeof row.isOpen !== 'boolean' || typeof row.canCheckIn !== 'boolean' ||
      !(row.startedAt === null || instant(row.startedAt)) || !(row.endsAt === null || instant(row.endsAt)) ||
      !(row.blockedReason === null || (typeof row.blockedReason === 'string' && row.blockedReason.length > 0 && row.blockedReason.length <= 300))) return null;
    if (row.canCheckIn && (!row.isOpen || row.status !== 'pending' ||
      !['number', 'self_registration'].includes(String(row.method)) || row.blockedReason !== null)) return null;
    seen.add(row.id);
  }
  return value as TronClassAttendanceSnapshot;
}

export function parseTronClassAttendanceCheckInResult(
  value: unknown, scope: TronClassAttendanceScope & { rollcallId: number },
): TronClassAttendanceCheckInResult | null {
  if (!object(value) || !only(value, ['source', 'schoolId', 'courseId', 'revision', 'rollcallId', 'outcome', 'snapshot']) ||
    value.source !== 'tronclass' || value.schoolId !== 'pu' || !scopeMatches(value, scope) ||
    !id(scope.rollcallId) || value.rollcallId !== scope.rollcallId ||
    (value.outcome !== 'confirmed' && value.outcome !== 'unknown')) return null;
  const snapshot = value.snapshot === null ? null : parseTronClassAttendanceSnapshot(value.snapshot, scope);
  if (value.snapshot !== null && !snapshot) return null;
  if (value.outcome === 'confirmed' && !snapshot?.sessions.some(row => row.id === scope.rollcallId && isTronClassAttendanceConfirmed(row.status))) return null;
  return value as TronClassAttendanceCheckInResult;
}
