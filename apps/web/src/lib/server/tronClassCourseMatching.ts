import 'server-only';
import { FieldValue } from 'firebase-admin/firestore';
import { listedTronClassCourseRole, tronClassCourseRoleEvidence } from '@campus/shared/src/tronClassCourseRole';

/**
 * On each TronClass sign-in, record only the signed-in user's own membership:
 * which courses they teach and which they take. Teachers and students meet on
 * the same TronClass course id. Teaching is decided by the course's
 * instructors[].id matching the verified TronClass user id, never by name.
 * No classmate roster is read or stored (TronClass refuses member lists to students).
 *
 * This record is course context only. It never writes courseTeachers or any
 * other school permission, so admin-assigned review rights are untouched.
 */
export type TronClassCourseMatch = {
  courseId: number;
  name: string;
  code: string;
  semester: string | null;
  instructorIds: number[];
  role: 'teacher' | 'student';
};

export type TronClassCourseMatchResult = {
  matches: TronClassCourseMatch[];
  /** False when the course list may be partial; nothing is then written or revoked. */
  complete: boolean;
};

const MAX_ROWS = 1000;
const MAX_COURSES = 200;
const MEMBER_STATE = (uid: string) => `schools/pu/tronClassMembers/${uid}`;
const COURSE = (courseId: number) => `schools/pu/tronClassCourses/${courseId}`;

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function text(value: unknown, max = 200): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : '';
}

function positiveId(value: unknown): number | null {
  const id = typeof value === 'string' && /^[1-9]\d{0,15}$/.test(value) ? Number(value) : value;
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function matchTronClassCourses(raw: unknown, tronClassUserId: number): TronClassCourseMatchResult {
  if (!Array.isArray(raw) || raw.length > MAX_ROWS || !Number.isSafeInteger(tronClassUserId) || tronClassUserId <= 0) {
    return { matches: [], complete: false };
  }
  type Entry = { kind: 'match'; match: TronClassCourseMatch } | { kind: 'omit' };
  const pending = new Map<number, Entry>();
  let matchCount = 0;
  for (const value of raw) {
    const row = record(value);
    const courseId = positiveId(row.id);
    const name = text(row.name);
    // A row we cannot identify could be a course the user still teaches: never revoke on it.
    if (!courseId || !name) return { matches: [], complete: false };
    // The same evidence rule as the course reader: both instructor aliases, checked in full.
    const evidence = tronClassCourseRoleEvidence(row, tronClassUserId);
    // An instructor list we cannot read in full cannot rule out teaching: never guess.
    if (!evidence.complete) return { matches: [], complete: false };
    const listed = listedTronClassCourseRole(evidence, tronClassUserId);
    let role: TronClassCourseMatch['role'] | null;
    switch (listed) {
      case 'teacher': role = 'teacher'; break;
      case 'student': role = 'student'; break;
      case 'unknown': role = null; break;
      default: {
        const _never: never = listed;
        return { matches: [], complete: false };
      }
    }
    const previous = pending.get(courseId);
    if (previous?.kind === 'omit') continue;
    if (previous?.kind === 'match') {
      if (role !== previous.match.role) {
        pending.set(courseId, { kind: 'omit' });
        matchCount -= 1;
      }
      continue;
    }
    if (!role) {
      pending.set(courseId, { kind: 'omit' });
      continue;
    }
    if (matchCount >= MAX_COURSES) return { matches: [], complete: false };
    // Stored for display only; it grants nothing.
    const instructorIds = [...new Set(['instructors', 'teachers'].flatMap((key) =>
      Array.isArray(row[key]) ? (row[key] as unknown[]).map((person) => positiveId(record(person).id)) : []))]
      .filter((id): id is number => id !== null).slice(0, 30);
    const semester = text(row.semester, 100) || text(record(row.semester).name, 100) || null;
    pending.set(courseId, {
      kind: 'match',
      match: { courseId, name, code: text(row.course_code, 100), semester, instructorIds, role },
    });
    matchCount += 1;
  }
  return {
    matches: [...pending.values()].flatMap((entry) => entry.kind === 'match' ? [entry.match] : []),
    complete: true,
  };
}

type Snapshot = { exists: boolean; data: () => Record<string, unknown> | undefined };
type Transaction = {
  get: (ref: unknown) => Promise<Snapshot>;
  set: (ref: unknown, data: Record<string, unknown>, options?: { merge: true }) => unknown;
};
export type CourseMatchFirestore = {
  doc: (path: string) => unknown;
  runTransaction: <T>(work: (tx: Transaction) => Promise<T>) => Promise<T>;
};

function millis(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  if (typeof value === 'number') return value;
  const toMillis = record(value).toMillis;
  return typeof toMillis === 'function' ? Number((toMillis as () => number).call(value)) : Number.NaN;
}

function courseIds(value: unknown): number[] {
  return Array.isArray(value) ? value.map(positiveId).filter((id): id is number => id !== null).slice(0, MAX_COURSES) : [];
}

export type RecordCourseMatchInput = {
  uid: string;
  grantId: string;
  issuanceId: string;
  bindingRevision: string;
  tronClassUserId: number;
  result: TronClassCourseMatchResult;
  /** Reads the current time. Tests inject a controllable clock; production uses the system clock. */
  clock?: () => Date;
};

/**
 * Replace the user's own course membership in one transaction, only while the
 * school grant that started this sync is still the current, active issuance on
 * the same TronClass binding. Courses the user no longer has are removed.
 */
export async function recordTronClassCourseMatches(
  db: CourseMatchFirestore,
  input: RecordCourseMatchInput,
): Promise<{ status: 'recorded' | 'incomplete' | 'stale'; teaching: number[]; studying: number[] }> {
  const { uid, grantId, issuanceId, bindingRevision, tronClassUserId, result } = input;
  const clock = input.clock ?? (() => new Date());
  const teaching = result.matches.filter((match) => match.role === 'teacher').map((match) => match.courseId);
  const studying = result.matches.filter((match) => match.role === 'student').map((match) => match.courseId);
  if (!result.complete) return { status: 'incomplete', teaching: [], studying: [] };
  const bindingRef = db.doc(`_tronClassBindings/${grantId}`);
  const grantRef = db.doc(`_tronClassSchoolGrants/${grantId}`);
  const stateRef = db.doc(MEMBER_STATE(uid));
  const status = await db.runTransaction(async (tx) => {
    const [binding, grant, state] = await Promise.all([tx.get(bindingRef), tx.get(grantRef), tx.get(stateRef)]);
    const bound = binding.exists ? binding.data() ?? {} : {};
    const granted = grant.exists ? grant.data() ?? {} : {};
    // Read the clock only after this attempt's reads return, and again on every
    // retry: a slow read or a retried transaction must not check expiry against
    // a time taken before the binding or grant could have lapsed.
    const now = clock();
    const current = bound.schoolId === 'pu' && bound.state === 'connected' && bound.revision === bindingRevision &&
      bound.userId === tronClassUserId && millis(bound.expiresAt) > now.getTime() &&
      granted.state === 'active' && granted.uid === uid && granted.issuanceId === issuanceId &&
      granted.bindingRevision === bindingRevision && granted.sourceUserId === tronClassUserId &&
      millis(granted.expiresAt) > now.getTime();
    // A reconnect, a revoked grant or a newer sign-in makes this sync stale: write nothing.
    if (!current) return 'stale' as const;
    const previous = state.exists ? state.data() ?? {} : {};
    const listed = new Set(result.matches.map((match) => match.courseId));
    for (const match of result.matches) {
      const teacher = match.role === 'teacher';
      tx.set(db.doc(COURSE(match.courseId)), {
        courseId: match.courseId,
        name: match.name,
        code: match.code,
        semester: match.semester,
        instructorTronClassIds: match.instructorIds,
        teacherUids: teacher ? FieldValue.arrayUnion(uid) : FieldValue.arrayRemove(uid),
        studentUids: teacher ? FieldValue.arrayRemove(uid) : FieldValue.arrayUnion(uid),
        updatedAt: now,
      }, { merge: true });
    }
    for (const courseId of new Set([...courseIds(previous.teaching), ...courseIds(previous.studying)])) {
      if (listed.has(courseId)) continue;
      tx.set(db.doc(COURSE(courseId)), {
        teacherUids: FieldValue.arrayRemove(uid),
        studentUids: FieldValue.arrayRemove(uid),
        updatedAt: now,
      }, { merge: true });
    }
    tx.set(stateRef, {
      uid, tronClassUserId, bindingRevision, issuanceId, teaching, studying, updatedAt: now,
    });
    return 'recorded' as const;
  });
  return status === 'recorded' ? { status, teaching, studying } : { status, teaching: [], studying: [] };
}
