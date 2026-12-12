import 'server-only';
import { FieldValue } from 'firebase-admin/firestore';
import { courseOfferingId } from '@campus/shared/src/timetable/course';
import { parseTronClassCourseRole } from '@campus/shared/src/tronClassCourseRole';

/**
 * On each TronClass sign-in, record only the signed-in user's own membership:
 * which courses they teach and which they take. Teachers and students meet on
 * the same TronClass course id. Teaching is decided by the course's
 * instructors[].id matching the verified TronClass user id, never by name.
 * No classmate roster is read or stored (TronClass refuses member lists to students).
 */
export type TronClassCourseMatch = {
  courseId: number;
  name: string;
  code: string;
  semester: string | null;
  instructorIds: number[];
  instructorNames: string[];
  role: 'teacher' | 'student';
};

const MAX_COURSES = 200;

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

export function matchTronClassCourses(raw: unknown, tronClassUserId: number): TronClassCourseMatch[] {
  if (!Array.isArray(raw) || !Number.isSafeInteger(tronClassUserId) || tronClassUserId <= 0) return [];
  const seen = new Set<number>();
  const matches: TronClassCourseMatch[] = [];
  for (const value of raw.slice(0, 1000)) {
    const row = record(value);
    const courseId = positiveId(row.id);
    const name = text(row.name);
    if (!courseId || !name || seen.has(courseId)) continue;
    seen.add(courseId);
    const people = Array.isArray(row.instructors) ? row.instructors : Array.isArray(row.teachers) ? row.teachers : [];
    const instructors = people.slice(0, 30).map(record)
      .map((person) => ({ id: positiveId(person.id), name: text(person.name, 100) }));
    const instructorIds = [...new Set(instructors.map((person) => person.id).filter((id): id is number => id !== null))];
    const instructorNames = [...new Set(instructors.map((person) => person.name).filter(Boolean))];
    const explicit = ['role', 'enroll_role'].some((key) => Object.hasOwn(row, key));
    const courseRole = parseTronClassCourseRole(row);
    let role: TronClassCourseMatch['role'] | null;
    if (instructorIds.includes(tronClassUserId) || courseRole === 'teacher') role = 'teacher';
    // With no role field (PU today), a course in the user's own list that they do not
    // teach is a course they take. An explicit role other than student or teacher (a TA
    // or a conflict) is left unmatched so it is never counted as a student.
    else if (!explicit || courseRole === 'student') role = 'student';
    else role = null;
    if (!role) continue;
    const semester = text(row.semester, 100) || text(record(row.semester).name, 100) || null;
    matches.push({ courseId, name, code: text(row.course_code, 100), semester, instructorIds, instructorNames, role });
    if (matches.length >= MAX_COURSES) break;
  }
  return matches;
}

/** Offering ids ("course｜teacher") already used by leave and appeal review in courseTeachers. */
export function teachingOfferingIds(match: TronClassCourseMatch, displayName: string): string[] {
  const ids = new Set<string>();
  const own = displayName.trim();
  if (own) ids.add(courseOfferingId({ name: match.name, teacher: own }));
  if (match.instructorNames.length > 1) {
    ids.add(courseOfferingId({ name: match.name, teacher: match.instructorNames.join('、') }));
  }
  return [...ids].filter((id) => id.length > 0 && id.length <= 200);
}

type WriteRef = { set: (data: Record<string, unknown>, options: { merge: true }) => Promise<unknown> };
export type CourseMatchFirestore = {
  doc: (path: string) => WriteRef;
  collection: (path: string) => {
    where: (field: string, op: 'array-contains', value: unknown) => {
      limit: (count: number) => { get: () => Promise<{ docs: Array<{ id: string }> }> };
    };
  };
};

export async function recordTronClassCourseMatches(
  db: CourseMatchFirestore,
  input: {
    uid: string;
    tronClassUserId: number;
    displayName: string;
    matches: TronClassCourseMatch[];
    now?: Date;
  },
): Promise<{ teaching: number[]; studying: number[] }> {
  const { uid, tronClassUserId, displayName, matches } = input;
  const now = input.now ?? new Date();
  const teaching = matches.filter((match) => match.role === 'teacher').map((match) => match.courseId);
  const studying = matches.filter((match) => match.role === 'student').map((match) => match.courseId);
  const writes: Promise<unknown>[] = [];
  for (const match of matches) {
    const teacher = match.role === 'teacher';
    writes.push(db.doc(`schools/pu/tronClassCourses/${match.courseId}`).set({
      courseId: match.courseId,
      name: match.name,
      code: match.code,
      semester: match.semester,
      instructorTronClassIds: match.instructorIds,
      instructorNames: match.instructorNames,
      teacherUids: teacher ? FieldValue.arrayUnion(uid) : FieldValue.arrayRemove(uid),
      studentUids: teacher ? FieldValue.arrayRemove(uid) : FieldValue.arrayUnion(uid),
      updatedAt: now,
    }, { merge: true }));
    if (!teacher) continue;
    for (const offeringId of teachingOfferingIds(match, displayName)) {
      writes.push(db.doc(`schools/pu/courseTeachers/${offeringId}`).set({
        teacherUids: FieldValue.arrayUnion(uid),
        tronClassCourseIds: FieldValue.arrayUnion(match.courseId),
      }, { merge: true }));
    }
  }
  // Courses that students' sign-ins recorded with this instructor id, but that this
  // teacher's own list did not include, are linked too.
  const listed = new Set(matches.map((match) => match.courseId));
  const earlier = await db.collection('schools/pu/tronClassCourses')
    .where('instructorTronClassIds', 'array-contains', tronClassUserId).limit(MAX_COURSES).get();
  for (const row of earlier.docs) {
    const courseId = positiveId(row.id);
    if (!courseId || listed.has(courseId)) continue;
    teaching.push(courseId);
    writes.push(db.doc(`schools/pu/tronClassCourses/${courseId}`).set({
      teacherUids: FieldValue.arrayUnion(uid),
      studentUids: FieldValue.arrayRemove(uid),
      updatedAt: now,
    }, { merge: true }));
  }
  writes.push(db.doc(`users/${uid}`).set({
    tronClassTeachingCourseIds: teaching,
    tronClassStudyingCourseIds: studying,
    tronClassCoursesMatchedAt: now,
  }, { merge: true }));
  await Promise.all(writes);
  return { teaching, studying };
}

/** A matched teacher of the course reads its matched members; students never read classmates. */
export async function readTronClassCourseMembers(
  db: { doc: (path: string) => { get: () => Promise<{ exists: boolean; data: () => Record<string, unknown> | undefined }> } },
  uid: string,
  courseId: number,
): Promise<{ teacherUids: string[]; studentUids: string[] } | null> {
  if (!positiveId(courseId)) return null;
  const snap = await db.doc(`schools/pu/tronClassCourses/${courseId}`).get();
  if (!snap.exists) return null;
  const data = snap.data() ?? {};
  const list = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [];
  const teacherUids = list(data.teacherUids);
  if (!teacherUids.includes(uid)) return null;
  return { teacherUids, studentUids: list(data.studentUids) };
}
