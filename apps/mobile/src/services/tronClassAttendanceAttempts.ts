import type { TronClassAttendanceSession } from '@campus/shared/src/tronClassAttendance';

export type AttendanceRetry = Pick<TronClassAttendanceSession, 'id' | 'method' | 'endsAt'>;
export type AttendanceAttemptSession = AttendanceRetry & Pick<TronClassAttendanceSession, 'title' | 'startedAt'>;
export type AttendanceAttempt = {
  session: AttendanceAttemptSession;
  state: 'unknown' | 'rejected' | 'confirmed';
  retry: AttendanceRetry | null;
  error: string;
  notice: string;
};
export type AttendanceAttempts = Record<number, AttendanceAttempt>;
type Scope = { owner: string; revision: string; courseId: number };
type Entry = Scope & { touched: number; attempts: AttendanceAttempts };

// Only uncertainty survives navigation. No answer code, token or write permission is retained.
// The journal lives for this app process, is account/binding scoped, and has a fixed memory bound.
const entries = new Map<string, Entry>();
const maxScopes = 32;
const maxAttempts = 500;
const retentionMs = 24 * 60 * 60 * 1000;
const key = (scope: Scope) => JSON.stringify([scope.owner, scope.revision, scope.courseId]);
function prune() {
  const now = performance.now();
  for (const [id, entry] of entries) {
    if (now - entry.touched >= retentionMs) entries.delete(id);
  }
  while (entries.size > maxScopes) entries.delete(entries.keys().next().value!);
}
function withoutRetries(attempts: AttendanceAttempts): AttendanceAttempts {
  return Object.fromEntries(Object.entries(attempts)
    .filter(([, attempt]) => attempt.state !== 'confirmed')
    .slice(-maxAttempts)
    .map(([id, attempt]) => [id, {
      session: { id: attempt.session.id, title: attempt.session.title, method: attempt.session.method,
        startedAt: attempt.session.startedAt, endsAt: attempt.session.endsAt },
      state: attempt.state, error: attempt.error, notice: attempt.notice, retry: null,
    }]));
}

export function readNativeTronClassAttendanceAttempts(scope: Scope): AttendanceAttempts {
  prune();
  return withoutRetries(entries.get(key(scope))?.attempts ?? {});
}

export function rememberNativeTronClassAttendanceAttempts(scope: Scope, attempts: AttendanceAttempts): void {
  const id = key(scope);
  const retained = withoutRetries(attempts);
  entries.delete(id);
  if (Object.keys(retained).length) entries.set(id, { ...scope, touched: performance.now(), attempts: retained });
  prune();
}

/** A verified new binding or unlink retires only that owner's earlier binding data. */
export function retainNativeTronClassAttendanceRevision(owner: string, revision: string | null): void {
  for (const [id, entry] of entries) {
    if (entry.owner === owner && entry.revision !== revision) entries.delete(id);
  }
}
