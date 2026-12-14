import { describe, expect, it } from 'vitest';
import { decodeTronClassCourseIndex } from '@campus/shared/src/tronClassCourseIndex';
import {
  authorizedTronClassStudentCourse, authorizedTronClassStudentRole, consistentTronClassStudentGrant,
  intersectDuplicateTronClassCourse, isTronClassCourseRole, listedTronClassCourseRole,
  parseTronClassCourseRole, tronClassCourseRoleEvidence,
} from '@campus/shared/src/tronClassCourseRole';

describe('TronClass course context', () => {
  it.each(['student', 'teacher'] as const)('keeps an explicit %s role scoped to its course', role => {
    expect(parseTronClassCourseRole({ role })).toBe(role);
    expect(parseTronClassCourseRole({ enroll_role: role })).toBe(role);
    expect(parseTronClassCourseRole({ role, enroll_role: role })).toBe(role);
  });

  it.each([
    {}, { teachers: [{ name: '王老師' }] }, { user: { role: 'teacher' } },
    { role: 'student', enroll_role: 'teacher' }, { role: 'teacher', enroll_role: 'student' },
    { role: 'teacher', enroll_role: null }, { role: null, enroll_role: 'student' },
    { role: undefined, enroll_role: 'teacher' }, { role: 'admin' }, { role: 'ta' },
    { role: 'assistant' }, { role: 'student_assistant' }, { role: 'instructor' },
    { role: 'Teacher' }, { role: ' student ' }, { role: ['teacher'] },
    { role: { value: 'teacher' } }, null, [], 'teacher',
  ])('keeps absent, ambiguous or undocumented source roles unknown: %j', row => {
    expect(parseTronClassCourseRole(row)).toBe('unknown');
  });

  it('reads instructor evidence only for a verified user id, from either alias, never by name', () => {
    const row = { instructors: [{ id: '12', name: '同學甲' }], teachers: [] };
    expect(tronClassCourseRoleEvidence(row)).toEqual({
      role: 'unknown', instructor: false, explicit: false, denyStudent: false, complete: true, instructorLists: false,
    });
    expect(tronClassCourseRoleEvidence(row, 12)).toMatchObject({ role: 'teacher', instructor: true, denyStudent: true });
    expect(tronClassCourseRoleEvidence({ teachers: [{ name: '同學甲' }] }, 12))
      .toMatchObject({ role: 'unknown', instructor: false, denyStudent: true, complete: false });
    expect(tronClassCourseRoleEvidence(row, 0)).toMatchObject({ role: 'unknown', denyStudent: true, complete: false });
    expect(tronClassCourseRoleEvidence({ role: 'student', teachers: null }, 12)).toMatchObject({ role: 'student', denyStudent: false, complete: true });
  });

  it('treats a complete listed course without a role field as a course the bound user takes', () => {
    const other = { id: 501, name: '林老師' };
    const listed = { instructors: [other], teachers: [other] };
    const evidence = tronClassCourseRoleEvidence(listed, 12);
    expect(evidence).toMatchObject({
      role: 'unknown', instructor: false, explicit: false, complete: true, denyStudent: false, instructorLists: true,
    });
    expect(listedTronClassCourseRole(evidence, 12)).toBe('student');
    expect(authorizedTronClassStudentRole(evidence)).toBe(true);
    expect(listedTronClassCourseRole(evidence)).toBe('unknown');
    expect(listedTronClassCourseRole(tronClassCourseRoleEvidence({ role: 'ta' }, 12), 12)).toBe('unknown');
    expect(listedTronClassCourseRole(tronClassCourseRoleEvidence({ instructors: [{ id: 12 }] }, 12), 12)).toBe('teacher');
  });

  it('does not treat missing instructor aliases as complete non-instructor evidence', () => {
    const missing = tronClassCourseRoleEvidence({ status: 'ongoing' }, 12);
    expect(missing).toMatchObject({
      role: 'unknown', instructor: false, explicit: false, complete: true, denyStudent: false, instructorLists: false,
    });
    expect(listedTronClassCourseRole(missing, 12)).toBe('unknown');
    expect(authorizedTronClassStudentRole(missing)).toBe(false);
    const explicit = tronClassCourseRoleEvidence({ role: 'student' }, 12);
    expect(explicit).toMatchObject({ instructorLists: false, complete: true, role: 'student' });
    expect(listedTronClassCourseRole(explicit, 12)).toBe('student');
    expect(authorizedTronClassStudentRole(explicit)).toBe(true);
  });

  const other = { id: 501, name: '林老師' };
  it.each([
    ['null', null], ['a name only', { name: '王老師' }], ['id zero', { id: 0, name: '王老師' }], ['an empty object', {}],
    ['a negative id', { id: -3 }], ['a fractional id', { id: 1.5 }], ['a non-numeric id', { id: 'abc' }],
    ['a zero-padded id', { id: '012' }], ['a bare id', 12], ['a list', [12]],
  ])('cannot rule out the user when an instructor is listed with %s', (_case, person) => {
    const unreadable = { role: 'unknown', denyStudent: true, complete: false };
    for (const row of [
      { role: 'student', instructors: [person] },
      { role: 'student', instructors: [other], teachers: [person] },
      { role: 'student', instructors: [other, person], teachers: [] },
      { instructors: [person, other] },
    ]) expect(tronClassCourseRoleEvidence(row, 12)).toMatchObject(unreadable);
    // The user listed beside an unreadable person is still never a student here.
    expect(tronClassCourseRoleEvidence({ instructors: [{ id: 12 }, person] }, 12))
      .toMatchObject({ role: 'unknown', instructor: true, denyStudent: true, complete: false });
    // Without a bound user id only the explicit role fields count.
    expect(tronClassCourseRoleEvidence({ role: 'student', instructors: [person] }))
      .toMatchObject({ role: 'student', denyStudent: false, complete: true });
  });

  it.each([
    ['teaches the course', { instructors: [{ id: 12 }, other] }, { role: 'teacher', instructor: true, denyStudent: true }],
    ['is an explicit student', { role: 'student', instructors: [other], teachers: [{ id: '502' }] },
      { role: 'student', instructor: false, denyStudent: false }],
    ['takes a course with no explicit role', { instructors: [other] }, { role: 'unknown', instructor: false, denyStudent: false }],
    ['has empty instructor lists', { role: 'student', instructors: [], teachers: [] },
      { role: 'student', instructor: false, denyStudent: false }],
    ['has no instructor alias (older rows)', { role: 'student' }, { role: 'student', instructor: false, denyStudent: false }],
  ])('keeps complete evidence when every listed instructor has a readable id: user %s', (_case, row, expected) => {
    expect(tronClassCourseRoleEvidence(row, 12)).toMatchObject({ ...expected, complete: true });
  });

  it('does not accept inherited profile authority', () => {
    expect(parseTronClassCourseRole(Object.create({ role: 'teacher' }))).toBe('unknown');
    expect(parseTronClassCourseRole(Object.assign(Object.create(null), { role: 'student' }))).toBe('student');
  });

  const course = { id: 101, name: '資料庫', code: 'CS01', teachers: ['王老師'], semester: '115-1',
    status: 'ongoing', href: 'https://tronclass.pu.edu.tw/course/101/content' };
  const index = { kind: 'course-index', revision: 'a'.repeat(32), fetchedAt: '2026-12-04T00:00:00.000Z',
    courses: [course], errors: [], partial: false };

  it.each(['student', 'teacher', 'unknown'] as const)('decodes the canonical %s context for Web and native', courseRole => {
    const value = { ...index, courses: [{ ...course, courseRole }] };
    expect(isTronClassCourseRole(courseRole)).toBe(true);
    expect(decodeTronClassCourseIndex(value)).toEqual(value);
  });

  it('preserves the v1 homework grant on the client course index', () => {
    const decoded = decodeTronClassCourseIndex({
      ...index, courses: [{ ...course, courseRole: 'student', studentAuthorized: true }],
    });
    expect(decoded?.courses[0]).toEqual({ ...course, courseRole: 'student', studentAuthorized: true });
  });

  it('rejects a malformed homework grant on the client course index', () => {
    expect(decodeTronClassCourseIndex({
      ...index, courses: [{ ...course, courseRole: 'student', studentAuthorized: 'true' }],
    })).toBeNull();
  });

  it.each(['teacher', 'unknown', undefined] as const)(
    'rejects a homework grant beside a %s display role on the client course index', courseRole => {
      const row = courseRole === undefined
        ? { ...course, studentAuthorized: true }
        : { ...course, courseRole, studentAuthorized: true };
      expect(consistentTronClassStudentGrant(row)).toBe(false);
      expect(authorizedTronClassStudentCourse(row)).toBe(false);
      expect(decodeTronClassCourseIndex({ ...index, courses: [row] })).toBeNull();
    },
  );

  it('does not treat a leftover homework grant as personal work without a student role', () => {
    expect(authorizedTronClassStudentCourse({ courseRole: 'student', studentAuthorized: true })).toBe(true);
    expect(authorizedTronClassStudentCourse({ courseRole: 'unknown', studentAuthorized: true })).toBe(false);
    expect(authorizedTronClassStudentCourse({ courseRole: 'teacher', studentAuthorized: true })).toBe(false);
    expect(authorizedTronClassStudentCourse({ courseRole: 'student' })).toBe(false);
  });

  it.each([
    ['student', 'teacher'],
    ['teacher', 'student'],
    ['student', 'unknown'],
    ['unknown', 'student'],
  ] as const)('clears a homework grant when duplicate feeds disagree %s then %s', (first, second) => {
    const denied = new Set<number>();
    const previous = {
      id: 101, courseRole: first,
      ...(first === 'student' ? { studentAuthorized: true as const } : {}),
    };
    if (first === 'teacher') denied.add(101);
    intersectDuplicateTronClassCourse(previous, {
      courseRole: second,
      ...(second === 'student' ? { studentAuthorized: true as const } : {}),
    }, denied);
    expect(previous.courseRole).toBe('unknown');
    expect(previous).not.toHaveProperty('studentAuthorized');
    expect(denied.has(101)).toBe(true);
    expect(authorizedTronClassStudentCourse(previous)).toBe(false);
  });

  it.each([
    [{ studentAuthorized: true as const }, {}],
    [{}, { studentAuthorized: true as const }],
  ])('clears a same-role grant when the other feed omits it: %j', (firstGrant, secondGrant) => {
    const denied = new Set<number>();
    const previous = { id: 101, courseRole: 'student' as const, ...firstGrant };
    intersectDuplicateTronClassCourse(previous, { courseRole: 'student', ...secondGrant }, denied);
    expect(previous.courseRole).toBe('student');
    expect(previous).not.toHaveProperty('studentAuthorized');
    expect(denied.size).toBe(0);
    expect(authorizedTronClassStudentCourse(previous)).toBe(false);
    intersectDuplicateTronClassCourse(previous, { courseRole: 'student', studentAuthorized: true }, denied);
    expect(previous).not.toHaveProperty('studentAuthorized');
    expect(authorizedTronClassStudentCourse(previous)).toBe(false);
  });

  it('does not restore a homework grant after a later agreeing student feed', () => {
    const denied = new Set<number>();
    const previous = { id: 101, courseRole: 'student' as const, studentAuthorized: true as const };
    intersectDuplicateTronClassCourse(previous, { courseRole: 'teacher', studentAuthorized: true }, denied);
    expect(previous.courseRole).toBe('unknown');
    expect(previous).not.toHaveProperty('studentAuthorized');
    intersectDuplicateTronClassCourse(previous, { courseRole: 'student', studentAuthorized: true }, denied);
    expect(previous.courseRole).toBe('unknown');
    expect(previous).not.toHaveProperty('studentAuthorized');
    expect(denied.has(101)).toBe(true);
    expect(authorizedTronClassStudentCourse(previous)).toBe(false);
  });

  it('keeps a false homework grant as display-only on the client course index', () => {
    expect(decodeTronClassCourseIndex({
      ...index, courses: [{ ...course, courseRole: 'student', studentAuthorized: false }],
    })?.courses[0]).toEqual({ ...course, courseRole: 'student' });
    expect(decodeTronClassCourseIndex({
      ...index, courses: [{ ...course, courseRole: 'teacher', studentAuthorized: false }],
    })?.courses[0]).toEqual({ ...course, courseRole: 'teacher' });
  });

  it('preserves older responses without inferring student enrollment', () => {
    const decoded = decodeTronClassCourseIndex(index);
    expect(decoded).toEqual(index);
    expect(decoded?.courses[0]).not.toHaveProperty('courseRole');
  });

  it.each(['admin', 'ta', 'Teacher', '', null, undefined, 1, true, ['teacher']])(
    'rejects a malformed canonical context: %j', courseRole => {
      expect(isTronClassCourseRole(courseRole)).toBe(false);
      expect(decodeTronClassCourseIndex({ ...index, courses: [{ ...course, courseRole }] })).toBeNull();
    },
  );
});
