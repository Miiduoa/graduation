// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));
vi.mock('firebase-admin/firestore', () => ({
  FieldValue: {
    arrayUnion: (...values: unknown[]) => ({ op: 'union', values }),
    arrayRemove: (...values: unknown[]) => ({ op: 'remove', values }),
  },
}));

import {
  matchTronClassCourses,
  recordTronClassCourseMatches,
  type CourseMatchFirestore,
  type RecordCourseMatchInput,
} from './tronClassCourseMatching';

const TEACHER_ID = 501;
const STUDENT_ID = 44;
const UID = 'pu-t001';
const GRANT = 'g'.repeat(64);
const REVISION = 'a'.repeat(32);
const NOW = new Date('2026-12-12T15:00:00Z');
const course = (id: number, extra: Record<string, unknown> = {}) => ({
  id, name: `課程${id}`, course_code: `C${id}`, semester: { id: 1151, name: '115-1' },
  instructors: [{ id: TEACHER_ID, name: '王老師' }], ...extra,
});
const roles = (raw: unknown, userId: number) =>
  matchTronClassCourses(raw, userId).matches.map(({ courseId, role }) => ({ courseId, role }));

type Doc = Record<string, unknown>;
type Op = { op: 'union' | 'remove'; values: unknown[] };
const isOp = (value: unknown): value is Op =>
  !!value && typeof value === 'object' && 'op' in value && 'values' in value;

type FakeDbOptions = {
  /** Runs while each transactional read is in flight, for example to let a test clock move on. */
  duringRead?: (path: string) => void;
  /**
   * Runs after each attempt's callback. Returning true throws that attempt's
   * writes away and runs the callback again, the way Firestore retries a
   * contended transaction.
   */
  retryAfter?: (attempt: number) => boolean;
};

/** In-memory Firestore with transactional reads and merge writes that apply array ops. */
function fakeDb(seed: Record<string, Doc> = {}, options: FakeDbOptions = {}) {
  const docs = new Map<string, Doc>(Object.entries(structuredClone(seed)));
  const writes: string[] = [];
  let attempts = 0;
  const apply = (path: string, data: Doc, merge: boolean) => {
    const next: Doc = merge ? { ...(docs.get(path) ?? {}) } : {};
    for (const [key, value] of Object.entries(data)) {
      if (!isOp(value)) { next[key] = value; continue; }
      const current = Array.isArray(next[key]) ? next[key] as unknown[] : [];
      next[key] = value.op === 'union'
        ? [...current, ...value.values.filter((item) => !current.includes(item))]
        : current.filter((item) => !value.values.includes(item));
    }
    docs.set(path, next);
    writes.push(path);
  };
  const db: CourseMatchFirestore = {
    doc: (path) => ({ path }),
    runTransaction: async (work) => {
      for (;;) {
        attempts += 1;
        const pending: Array<[string, Doc, boolean]> = [];
        const result = await work({
          get: async (ref) => {
            // Firestore rejects a transactional read once the attempt has written.
            if (pending.length > 0) throw new Error('transaction read after write');
            const path = (ref as { path: string }).path;
            await Promise.resolve();
            options.duringRead?.(path);
            const data = docs.get(path);
            return { exists: data !== undefined, data: () => (data ? structuredClone(data) : undefined) };
          },
          set: (ref, data, setOptions) => {
            pending.push([(ref as { path: string }).path, data, setOptions?.merge === true]);
          },
        });
        if (options.retryAfter?.(attempts)) continue;
        for (const [path, data, merge] of pending) apply(path, data, merge);
        return result;
      }
    },
  };
  return { db, docs, writes, attempts: () => attempts };
}

/** A clock the test moves by hand; it records every time it was read. */
function testClock(start = NOW) {
  let at = start.getTime();
  const reads: number[] = [];
  return {
    now: () => { reads.push(at); return new Date(at); },
    advance: (ms: number) => { at += ms; },
    reads,
  };
}

const binding = (extra: Doc = {}): Doc => ({
  ownerKey: 'firebase:pu-t001', schoolId: 'pu', state: 'connected', revision: REVISION,
  userId: TEACHER_ID, expiresAt: NOW.getTime() + 3_600_000, ...extra,
});
const grant = (extra: Doc = {}): Doc => ({
  uid: UID, schoolId: 'pu', state: 'active', issuanceId: 'issue-1', bindingRevision: REVISION,
  sourceUserId: TEACHER_ID, expiresAt: new Date(NOW.getTime() + 86_400_000), ...extra,
});
const signedIn = (extra: Record<string, Doc> = {}) => ({
  [`_tronClassBindings/${GRANT}`]: binding(),
  [`_tronClassSchoolGrants/${GRANT}`]: grant(),
  ...extra,
});
const input = (raw: unknown, extra: Partial<RecordCourseMatchInput> = {}): RecordCourseMatchInput => ({
  uid: UID, grantId: GRANT, issuanceId: 'issue-1', bindingRevision: REVISION, tronClassUserId: TEACHER_ID,
  result: matchTronClassCourses(raw, TEACHER_ID), clock: () => NOW, ...extra,
});

describe('matchTronClassCourses', () => {
  it('marks a course as teaching only when the verified TronClass user id is an instructor', () => {
    const rows = [course(1), course(2, { instructors: [{ id: 777, name: '李老師' }] })];
    expect(roles(rows, TEACHER_ID)).toEqual([{ courseId: 1, role: 'teacher' }, { courseId: 2, role: 'student' }]);
    expect(roles(rows, STUDENT_ID)).toEqual([{ courseId: 1, role: 'student' }, { courseId: 2, role: 'student' }]);
  });

  it('never matches by name, and leaves a TA or conflicting role unmatched', () => {
    const rows = [
      course(1, { instructors: [{ id: 9, name: '同學甲' }] }),
      course(2, { role: 'ta' }),
      course(3, { role: 'student', enroll_role: 'teacher' }),
      course(4, { role: 'student' }),
      course(5, { role: 'teacher', instructors: [] }),
      course(6, { role: 'student', instructors: [{ id: STUDENT_ID, name: '同學甲' }] }),
    ];
    expect(roles(rows, STUDENT_ID)).toEqual([
      { courseId: 1, role: 'student' }, { courseId: 4, role: 'student' }, { courseId: 5, role: 'teacher' },
    ]);
  });

  it('checks both instructor aliases in full and treats an unreadable list as incomplete', () => {
    const others = (count: number) => Array.from({ length: count }, (_, index) => ({ id: 900 + index }));
    expect(roles([course(1, { instructors: [], teachers: [{ id: TEACHER_ID }] })], TEACHER_ID))
      .toEqual([{ courseId: 1, role: 'teacher' }]);
    expect(roles([course(1, { instructors: others(30).concat({ id: TEACHER_ID }) })], TEACHER_ID))
      .toEqual([{ courseId: 1, role: 'teacher' }]);
    expect(roles([course(1, { role: 'student', instructors: [], teachers: [{ id: TEACHER_ID }] })], TEACHER_ID)).toEqual([]);
    expect(matchTronClassCourses([course(1, { instructors: others(201) })], STUDENT_ID)).toEqual({ matches: [], complete: false });
    expect(matchTronClassCourses([course(1, { teachers: 'unreadable' })], STUDENT_ID)).toEqual({ matches: [], complete: false });
  });

  it('keeps courses with the same name in different semesters apart', () => {
    const rows = [
      course(11, { name: '資料庫', semester: { name: '114-2' } }),
      course(12, { name: '資料庫', semester: { name: '115-1' } }),
    ];
    expect(matchTronClassCourses(rows, TEACHER_ID).matches.map(({ courseId, semester }) => ({ courseId, semester })))
      .toEqual([{ courseId: 11, semester: '114-2' }, { courseId: 12, semester: '115-1' }]);
  });

  it('reports a list it cannot fully read as incomplete instead of guessing', () => {
    expect(matchTronClassCourses([course(1), course(1)], STUDENT_ID)).toEqual({
      matches: [expect.objectContaining({ courseId: 1, role: 'student' })],
      complete: true,
    });
    expect(matchTronClassCourses([course(1), { id: 2 }], STUDENT_ID)).toEqual({ matches: [], complete: false });
    expect(matchTronClassCourses([course(1), null], STUDENT_ID)).toEqual({ matches: [], complete: false });
    expect(matchTronClassCourses([course(1)], 0)).toEqual({ matches: [], complete: false });
    expect(matchTronClassCourses({ courses: [course(1)] }, STUDENT_ID)).toEqual({ matches: [], complete: false });
    expect(matchTronClassCourses(Array.from({ length: 1001 }, (_, index) => course(index + 1)), STUDENT_ID))
      .toEqual({ matches: [], complete: false });
  });

  it.each([
    ['student', 'teacher'],
    ['teacher', 'student'],
    ['student', 'unknown'],
    ['unknown', 'student'],
  ] as const)('does not write membership when duplicate feeds disagree %s then %s', (first, second) => {
    const row = (role: typeof first) => role === 'unknown'
      ? course(1, { role: 'assistant', instructors: [{ id: 777, name: '李老師' }] })
      : role === 'teacher'
        ? course(1, { role: 'teacher', instructors: [{ id: TEACHER_ID, name: '王老師' }] })
        : course(1, { role: 'student', instructors: [{ id: 777, name: '李老師' }] });
    expect(matchTronClassCourses([row(first), row(second)], TEACHER_ID)).toEqual({ matches: [], complete: true });
    expect(matchTronClassCourses([row(second), row(first)], TEACHER_ID)).toEqual({ matches: [], complete: true });
  });

  it('keeps one membership when duplicate feeds agree the bound user takes the course', () => {
    const rows = [
      course(1, { role: 'student', instructors: [{ id: 777, name: '李老師' }] }),
      course(1, { role: 'student', instructors: [{ id: 888, name: '陳老師' }] }),
    ];
    expect(matchTronClassCourses(rows, STUDENT_ID)).toEqual({
      matches: [expect.objectContaining({ courseId: 1, role: 'student' })],
      complete: true,
    });
  });

  it('treats a later unreadable instructor list as incomplete even when the first row matched', () => {
    expect(matchTronClassCourses(
      [course(1, { role: 'student', instructors: [{ id: 777 }] }), course(1, { teachers: 'unreadable' })],
      STUDENT_ID,
    )).toEqual({ matches: [], complete: false });
  });
});

describe('recordTronClassCourseMatches', () => {
  it('records only this user on each course and never touches review permissions', async () => {
    const manual = { teacherUids: [UID, 'pu-t002'], tronClassCourseIds: [1] };
    const test = fakeDb(signedIn({ 'schools/pu/courseTeachers/課程1｜王老師': manual }));
    const result = await recordTronClassCourseMatches(test.db, input([
      course(1), course(2, { instructors: [{ id: 777, name: '李老師' }] }),
    ]));
    expect(result).toEqual({ status: 'recorded', teaching: [1], studying: [2] });
    expect(test.docs.get('schools/pu/tronClassCourses/1')).toMatchObject({
      courseId: 1, semester: '115-1', instructorTronClassIds: [TEACHER_ID], teacherUids: [UID], studentUids: [],
    });
    expect(test.docs.get('schools/pu/tronClassCourses/2')).toMatchObject({ teacherUids: [], studentUids: [UID] });
    // Admin-assigned review rights stay exactly as they were.
    expect(test.docs.get('schools/pu/courseTeachers/課程1｜王老師')).toEqual(manual);
    expect(test.writes.filter((path) => !path.startsWith('schools/pu/tronClass'))).toEqual([]);
  });

  it('moves a teacher who now takes the course to the student list', async () => {
    const test = fakeDb(signedIn());
    await recordTronClassCourseMatches(test.db, input([course(1)]));
    test.docs.set(`_tronClassSchoolGrants/${GRANT}`, grant({ issuanceId: 'issue-2' }));
    const result = await recordTronClassCourseMatches(test.db, input(
      [course(1, { instructors: [{ id: 777, name: '李老師' }] })], { issuanceId: 'issue-2' },
    ));
    expect(result).toMatchObject({ status: 'recorded', teaching: [], studying: [1] });
    expect(test.docs.get('schools/pu/tronClassCourses/1')).toMatchObject({ teacherUids: [], studentUids: [UID] });
  });

  it('removes this user from a course they no longer have and keeps everyone else', async () => {
    const test = fakeDb(signedIn({
      'schools/pu/tronClassCourses/2': { courseId: 2, teacherUids: ['pu-t002'], studentUids: ['pu-410000002'] },
    }));
    await recordTronClassCourseMatches(test.db, input([course(1), course(2)]));
    expect(test.docs.get('schools/pu/tronClassCourses/2')).toMatchObject({ teacherUids: ['pu-t002', UID] });
    const result = await recordTronClassCourseMatches(test.db, input([course(1)]));
    expect(result).toMatchObject({ status: 'recorded', teaching: [1] });
    expect(test.docs.get('schools/pu/tronClassCourses/2')).toMatchObject({
      teacherUids: ['pu-t002'], studentUids: ['pu-410000002'],
    });
    expect(test.docs.get(`schools/pu/tronClassMembers/${UID}`)).toMatchObject({ teaching: [1], studying: [] });
  });

  it('writes and revokes nothing when the course list is incomplete', async () => {
    const test = fakeDb(signedIn());
    await recordTronClassCourseMatches(test.db, input([course(1)]));
    const before = structuredClone([...test.docs]);
    const result = await recordTronClassCourseMatches(test.db, input([{ id: 1 }]));
    expect(result).toEqual({ status: 'incomplete', teaching: [], studying: [] });
    expect([...test.docs]).toEqual(before);
  });

  it('does not start a transaction when a later duplicate row is unreadable', async () => {
    const test = fakeDb(signedIn());
    await recordTronClassCourseMatches(test.db, input([course(1)]));
    const before = structuredClone([...test.docs]);
    const attempts = test.attempts();
    const result = await recordTronClassCourseMatches(test.db, input([
      course(1), course(1, { teachers: 'unreadable' }),
    ]));
    expect(result).toEqual({ status: 'incomplete', teaching: [], studying: [] });
    expect(test.attempts()).toBe(attempts);
    expect([...test.docs]).toEqual(before);
  });

  it('revokes an existing membership instead of keeping a conflicting first-row role', async () => {
    const test = fakeDb(signedIn());
    await recordTronClassCourseMatches(test.db, input([course(1)]));
    expect(test.docs.get('schools/pu/tronClassCourses/1')).toMatchObject({ teacherUids: [UID], studentUids: [] });
    const result = await recordTronClassCourseMatches(test.db, input([
      course(1, { role: 'student', instructors: [{ id: 777, name: '李老師' }] }),
      course(1),
    ]));
    expect(result).toEqual({ status: 'recorded', teaching: [], studying: [] });
    expect(test.docs.get('schools/pu/tronClassCourses/1')).toMatchObject({ teacherUids: [], studentUids: [] });
    expect(test.docs.get(`schools/pu/tronClassMembers/${UID}`)).toMatchObject({ teaching: [], studying: [] });
  });

  it('updates a consistent remaining course while omitting a conflicting duplicate', async () => {
    const test = fakeDb(signedIn());
    await recordTronClassCourseMatches(test.db, input([
      course(1), course(2, { instructors: [{ id: 777, name: '李老師' }] }),
    ]));
    const result = await recordTronClassCourseMatches(test.db, input([
      course(1),
      course(2, { role: 'student', instructors: [{ id: 777, name: '李老師' }] }),
      course(2, { role: 'teacher', instructors: [{ id: TEACHER_ID, name: '王老師' }] }),
    ]));
    expect(result).toEqual({ status: 'recorded', teaching: [1], studying: [] });
    expect(test.docs.get('schools/pu/tronClassCourses/1')).toMatchObject({ teacherUids: [UID], studentUids: [] });
    expect(test.docs.get('schools/pu/tronClassCourses/2')).toMatchObject({ teacherUids: [], studentUids: [] });
    expect(test.docs.get(`schools/pu/tronClassMembers/${UID}`)).toMatchObject({ teaching: [1], studying: [] });
  });

  it.each([
    ['a reconnect changed the binding', { [`_tronClassBindings/${GRANT}`]: binding({ revision: 'b'.repeat(32) }) }],
    ['the account was disconnected', { [`_tronClassBindings/${GRANT}`]: binding({ state: 'disconnected' }) }],
    ['the binding moved to another TronClass user', { [`_tronClassBindings/${GRANT}`]: binding({ userId: 999 }) }],
    ['the TronClass session expired', { [`_tronClassBindings/${GRANT}`]: binding({ expiresAt: NOW.getTime() }) }],
    ['a newer sign-in replaced the grant', { [`_tronClassSchoolGrants/${GRANT}`]: grant({ issuanceId: 'issue-2' }) }],
    ['the grant was revoked', { [`_tronClassSchoolGrants/${GRANT}`]: grant({ state: 'revoked' }) }],
    ['the grant expired', { [`_tronClassSchoolGrants/${GRANT}`]: grant({ expiresAt: NOW }) }],
    ['the grant is gone', { [`_tronClassSchoolGrants/${GRANT}`]: undefined }],
  ])('drops a late background sync when %s', async (_reason, changed) => {
    const seed = { ...signedIn(), ...changed } as Record<string, Doc | undefined>;
    const test = fakeDb(Object.fromEntries(Object.entries(seed).filter((entry): entry is [string, Doc] => !!entry[1])));
    const result = await recordTronClassCourseMatches(test.db, input([course(1)]));
    expect(result).toEqual({ status: 'stale', teaching: [], studying: [] });
    expect(test.writes).toEqual([]);
  });
});

describe('recordTronClassCourseMatches expiry clock', () => {
  const MINUTE = 60_000;
  const HOUR = 60 * MINUTE;
  const DAY = 24 * HOUR;
  const STALE = { status: 'stale', teaching: [], studying: [] };
  // Each case's binding and grant deadlines, as offsets from NOW.
  const deadlines = (bindingMs: number, grantMs: number) => signedIn({
    [`_tronClassBindings/${GRANT}`]: binding({ expiresAt: NOW.getTime() + bindingMs }),
    [`_tronClassSchoolGrants/${GRANT}`]: grant({ expiresAt: new Date(NOW.getTime() + grantMs) }),
  });
  const onlyMembershipWrites = (writes: string[]) =>
    expect(writes.filter((path) => !path.startsWith('schools/pu/tronClass'))).toEqual([]);

  it.each([
    // Three reads at 30 minutes each end 90 minutes on, past a one-hour binding.
    ['the binding', deadlines(HOUR, DAY), 30 * MINUTE],
    // Three reads at 12 hours each end 36 hours on, past a one-day grant.
    ['the grant', deadlines(7 * DAY, DAY), 12 * HOUR],
  ])('drops the sync when %s expires while the reads are in flight', async (_which, seed, perRead) => {
    const clock = testClock();
    const test = fakeDb(seed, { duringRead: () => clock.advance(perRead) });
    const result = await recordTronClassCourseMatches(test.db, input([course(1)], { clock: clock.now }));
    expect(result).toEqual(STALE);
    expect(test.writes).toEqual([]);
    // The time is taken once, after all three reads returned.
    expect(clock.reads).toEqual([NOW.getTime() + 3 * perRead]);
  });

  it.each([
    ['the binding', deadlines(HOUR, DAY), HOUR / 3],
    ['the grant', deadlines(7 * DAY, DAY), DAY / 3],
  ])('treats a time exactly at %s deadline as expired, and one millisecond before as current', async (_which, seed, perRead) => {
    const atDeadline = testClock();
    const expired = fakeDb(seed, { duringRead: () => atDeadline.advance(perRead) });
    expect(await recordTronClassCourseMatches(expired.db, input([course(1)], { clock: atDeadline.now }))).toEqual(STALE);
    expect(expired.writes).toEqual([]);

    const justBefore = testClock(new Date(NOW.getTime() - 1));
    const current = fakeDb(seed, { duringRead: () => justBefore.advance(perRead) });
    const result = await recordTronClassCourseMatches(current.db, input([course(1)], { clock: justBefore.now }));
    expect(result).toEqual({ status: 'recorded', teaching: [1], studying: [] });
  });

  it.each([
    ['the binding', deadlines(HOUR, DAY), 2 * HOUR],
    ['the grant', deadlines(7 * DAY, DAY), 2 * DAY],
  ])('reads the time again on a retry and drops the sync once %s has lapsed', async (_which, seed, wait) => {
    const clock = testClock();
    const test = fakeDb(seed, {
      // The first attempt is still valid, but its commit is contended and retried later.
      retryAfter: (attempt) => {
        if (attempt > 1) return false;
        clock.advance(wait);
        return true;
      },
    });
    const result = await recordTronClassCourseMatches(test.db, input([course(1)], { clock: clock.now }));
    expect(result).toEqual(STALE);
    expect(test.attempts()).toBe(2);
    expect(clock.reads).toEqual([NOW.getTime(), NOW.getTime() + wait]);
    // Nothing from the valid first attempt survives.
    expect(test.writes).toEqual([]);
  });

  it('keeps only the retried attempt\'s writes, stamped with that attempt\'s time', async () => {
    const clock = testClock();
    const test = fakeDb(signedIn(), {
      retryAfter: (attempt) => {
        if (attempt > 1) return false;
        clock.advance(10 * MINUTE);
        return true;
      },
    });
    const result = await recordTronClassCourseMatches(test.db, input([course(1)], { clock: clock.now }));
    expect(result).toEqual({ status: 'recorded', teaching: [1], studying: [] });
    expect(test.writes).toEqual(['schools/pu/tronClassCourses/1', `schools/pu/tronClassMembers/${UID}`]);
    const retriedAt = new Date(NOW.getTime() + 10 * MINUTE);
    expect(test.docs.get('schools/pu/tronClassCourses/1')).toMatchObject({ teacherUids: [UID], updatedAt: retriedAt });
    expect(test.docs.get(`schools/pu/tronClassMembers/${UID}`)).toMatchObject({ teaching: [1], updatedAt: retriedAt });
  });

  it('records normal data after slow reads, stamped with the time the reads finished', async () => {
    const clock = testClock();
    const test = fakeDb(signedIn({
      [`schools/pu/tronClassMembers/${UID}`]: { uid: UID, teaching: [3], studying: [] },
      'schools/pu/tronClassCourses/3': { courseId: 3, teacherUids: [UID, 'pu-t002'], studentUids: [] },
    }), { duringRead: () => clock.advance(MINUTE) });
    const result = await recordTronClassCourseMatches(test.db, input(
      [course(1), course(2, { instructors: [{ id: 777, name: '李老師' }] })], { clock: clock.now },
    ));
    expect(result).toEqual({ status: 'recorded', teaching: [1], studying: [2] });
    const finishedAt = new Date(NOW.getTime() + 3 * MINUTE);
    expect(clock.reads).toEqual([finishedAt.getTime()]);
    expect(test.docs.get('schools/pu/tronClassCourses/1')).toMatchObject({ teacherUids: [UID], updatedAt: finishedAt });
    expect(test.docs.get('schools/pu/tronClassCourses/2')).toMatchObject({ studentUids: [UID], updatedAt: finishedAt });
    // The course the user no longer has loses only this user.
    expect(test.docs.get('schools/pu/tronClassCourses/3')).toMatchObject({
      teacherUids: ['pu-t002'], studentUids: [], updatedAt: finishedAt,
    });
    onlyMembershipWrites(test.writes);
  });

  it('starts no transaction and never reads the time for an incomplete course list', async () => {
    const clock = testClock();
    const test = fakeDb(signedIn(), { duringRead: () => clock.advance(MINUTE) });
    const result = await recordTronClassCourseMatches(test.db, input([{ id: 1 }], { clock: clock.now }));
    expect(result).toEqual({ status: 'incomplete', teaching: [], studying: [] });
    expect(test.attempts()).toBe(0);
    expect(clock.reads).toEqual([]);
    expect(test.writes).toEqual([]);
  });
});
