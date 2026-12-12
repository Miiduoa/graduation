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
  readTronClassCourseMembers,
  recordTronClassCourseMatches,
  teachingOfferingIds,
  type CourseMatchFirestore,
} from './tronClassCourseMatching';

const TEACHER_ID = 501;
const STUDENT_ID = 44;
const course = (id: number, extra: Record<string, unknown> = {}) => ({
  id, name: `課程${id}`, course_code: `C${id}`, semester: '115-1',
  instructors: [{ id: TEACHER_ID, name: '王老師' }], ...extra,
});

function fakeDb(earlier: string[] = []) {
  const writes: Array<{ path: string; data: Record<string, unknown> }> = [];
  const queries: Array<{ path: string; field: string; value: unknown }> = [];
  const db: CourseMatchFirestore = {
    doc: (path) => ({ set: async (data) => { writes.push({ path, data }); } }),
    collection: (path) => ({
      where: (field, _op, value) => ({
        limit: () => ({ get: async () => { queries.push({ path, field, value }); return { docs: earlier.map((id) => ({ id })) }; } }),
      }),
    }),
  };
  return { db, writes, queries };
}

describe('matchTronClassCourses', () => {
  it('marks a course as teaching only when the verified TronClass user id is an instructor', () => {
    const rows = [course(1), course(2, { instructors: [{ id: 777, name: '李老師' }] })];
    expect(matchTronClassCourses(rows, TEACHER_ID).map(({ courseId, role }) => ({ courseId, role })))
      .toEqual([{ courseId: 1, role: 'teacher' }, { courseId: 2, role: 'student' }]);
    expect(matchTronClassCourses(rows, STUDENT_ID).every((match) => match.role === 'student')).toBe(true);
  });

  it('never matches by name, and keeps a TA or conflicting role out of the student list', () => {
    const rows = [
      course(1, { instructors: [{ id: 9, name: '同學甲' }] }),
      course(2, { role: 'ta' }),
      course(3, { role: 'student', enroll_role: 'teacher' }),
      course(4, { role: 'student' }),
      course(5, { role: 'teacher', instructors: [] }),
    ];
    expect(matchTronClassCourses(rows, STUDENT_ID).map(({ courseId, role }) => ({ courseId, role })))
      .toEqual([{ courseId: 1, role: 'student' }, { courseId: 4, role: 'student' }, { courseId: 5, role: 'teacher' }]);
  });

  it('skips invalid rows, duplicates and an invalid user id', () => {
    expect(matchTronClassCourses([course(1), course(1), { id: 'x', name: 'n' }, { id: 2 }, null], STUDENT_ID)).toHaveLength(1);
    expect(matchTronClassCourses([course(1)], 0)).toEqual([]);
    expect(matchTronClassCourses({ courses: [course(1)] }, STUDENT_ID)).toEqual([]);
  });

  it('builds the offering ids that leave and appeal review already use', () => {
    const [match] = matchTronClassCourses([course(1, {
      instructors: [{ id: TEACHER_ID, name: '王老師' }, { id: 502, name: '陳老師' }],
    })], TEACHER_ID);
    expect(teachingOfferingIds(match, '王老師')).toEqual(['課程1｜王老師', '課程1｜王老師、陳老師']);
    expect(teachingOfferingIds(match, '')).toEqual(['課程1｜王老師、陳老師']);
  });
});

describe('recordTronClassCourseMatches', () => {
  const now = new Date('2026-12-12T15:00:00Z');

  it('records only the signed-in user on each course and links a teacher to the offering', async () => {
    const { db, writes, queries } = fakeDb();
    const matches = matchTronClassCourses([course(1), course(2, { instructors: [{ id: 777, name: '李老師' }] })], TEACHER_ID);
    const result = await recordTronClassCourseMatches(db, {
      uid: 'pu-t001', tronClassUserId: TEACHER_ID, displayName: '王老師', matches, now,
    });
    expect(result).toEqual({ teaching: [1], studying: [2] });
    const byPath = new Map(writes.map((write) => [write.path, write.data]));
    expect(byPath.get('schools/pu/tronClassCourses/1')).toMatchObject({
      courseId: 1, instructorTronClassIds: [TEACHER_ID],
      teacherUids: { op: 'union', values: ['pu-t001'] }, studentUids: { op: 'remove', values: ['pu-t001'] },
    });
    expect(byPath.get('schools/pu/tronClassCourses/2')).toMatchObject({
      teacherUids: { op: 'remove', values: ['pu-t001'] }, studentUids: { op: 'union', values: ['pu-t001'] },
    });
    expect(byPath.get('schools/pu/courseTeachers/課程1｜王老師')).toEqual({
      teacherUids: { op: 'union', values: ['pu-t001'] }, tronClassCourseIds: { op: 'union', values: [1] },
    });
    expect([...byPath.keys()].filter((path) => path.startsWith('schools/pu/courseTeachers/'))).toHaveLength(1);
    expect(byPath.get('users/pu-t001')).toEqual({
      tronClassTeachingCourseIds: [1], tronClassStudyingCourseIds: [2], tronClassCoursesMatchedAt: now,
    });
    expect(queries).toEqual([{ path: 'schools/pu/tronClassCourses', field: 'instructorTronClassIds', value: TEACHER_ID }]);
  });

  it('links a teacher to courses that students recorded with this instructor id', async () => {
    const { db, writes } = fakeDb(['1', '9', 'bad']);
    const matches = matchTronClassCourses([course(1)], TEACHER_ID);
    const result = await recordTronClassCourseMatches(db, {
      uid: 'pu-t001', tronClassUserId: TEACHER_ID, displayName: '王老師', matches, now,
    });
    expect(result.teaching).toEqual([1, 9]);
    expect(writes.find((write) => write.path === 'schools/pu/tronClassCourses/9')?.data).toEqual({
      teacherUids: { op: 'union', values: ['pu-t001'] }, studentUids: { op: 'remove', values: ['pu-t001'] }, updatedAt: now,
    });
  });
});

describe('readTronClassCourseMembers', () => {
  const db = (data: Record<string, unknown> | null) => ({
    doc: () => ({ get: async () => ({ exists: data !== null, data: () => data ?? undefined }) }),
  });

  it('lets only a matched teacher read the course members', async () => {
    const row = { teacherUids: ['pu-t001'], studentUids: ['pu-410000001', 'pu-410000002'] };
    await expect(readTronClassCourseMembers(db(row), 'pu-t001', 1)).resolves.toEqual(row);
    await expect(readTronClassCourseMembers(db(row), 'pu-410000001', 1)).resolves.toBeNull();
    await expect(readTronClassCourseMembers(db(null), 'pu-t001', 1)).resolves.toBeNull();
    await expect(readTronClassCourseMembers(db(row), 'pu-t001', -1)).resolves.toBeNull();
  });
});
