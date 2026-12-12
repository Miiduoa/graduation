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

/** In-memory Firestore with transactional reads and merge writes that apply array ops. */
function fakeDb(seed: Record<string, Doc> = {}) {
  const docs = new Map<string, Doc>(Object.entries(structuredClone(seed)));
  const writes: string[] = [];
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
      const pending: Array<[string, Doc, boolean]> = [];
      const result = await work({
        get: async (ref) => {
          const data = docs.get((ref as { path: string }).path);
          return { exists: data !== undefined, data: () => (data ? structuredClone(data) : undefined) };
        },
        set: (ref, data, options) => { pending.push([(ref as { path: string }).path, data, options?.merge === true]); },
      });
      for (const [path, data, merge] of pending) apply(path, data, merge);
      return result;
    },
  };
  return { db, docs, writes };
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
  result: matchTronClassCourses(raw, TEACHER_ID), now: NOW, ...extra,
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
    expect(matchTronClassCourses([course(1), course(1)], STUDENT_ID)).toMatchObject({ complete: true });
    expect(matchTronClassCourses([course(1), { id: 2 }], STUDENT_ID)).toEqual({ matches: [], complete: false });
    expect(matchTronClassCourses([course(1), null], STUDENT_ID)).toEqual({ matches: [], complete: false });
    expect(matchTronClassCourses([course(1)], 0)).toEqual({ matches: [], complete: false });
    expect(matchTronClassCourses({ courses: [course(1)] }, STUDENT_ID)).toEqual({ matches: [], complete: false });
    expect(matchTronClassCourses(Array.from({ length: 1001 }, (_, index) => course(index + 1)), STUDENT_ID))
      .toEqual({ matches: [], complete: false });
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
