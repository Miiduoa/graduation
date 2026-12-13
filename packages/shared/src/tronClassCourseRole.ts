/** Course context from the authenticated LMS response; never a campus or write permission. */
export type TronClassCourseRole = 'student' | 'teacher' | 'unknown';

export function isTronClassCourseRole(value: unknown): value is TronClassCourseRole {
  return value === 'student' || value === 'teacher' || value === 'unknown';
}

/**
 * Parse only an authenticated course row on the server. The account format,
 * profile role and teacher name list cannot establish this course's role.
 * Unrecognised roles (including unverified TA aliases) remain unknown.
 */
export function parseTronClassCourseRole(value: unknown): TronClassCourseRole {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 'unknown';
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return 'unknown';
  const descriptors = Object.getOwnPropertyDescriptors(value);
  const fields = ['role', 'enroll_role'].filter(key => Object.hasOwn(descriptors, key));
  if (fields.some(key => !Object.hasOwn(descriptors[key], 'value'))) return 'unknown';
  const roles = fields.map(key => descriptors[key].value);
  const role = roles[0];
  if ((role !== 'student' && role !== 'teacher') || roles.some(value => value !== role)) return 'unknown';
  return role;
}

/**
 * How many people each instructor alias may list before the list is treated as
 * unreadable. A longer list never means "not an instructor": the evidence is
 * incomplete and personal student results stay denied. Display caps are separate.
 */
export const TRONCLASS_INSTRUCTOR_SCAN_LIMIT = 200;
const INSTRUCTOR_ALIASES = ['instructors', 'teachers'] as const;

export type TronClassCourseRoleEvidence = Readonly<{
  /** Course context only: unknown when evidence is missing, conflicting or unreadable. */
  role: TronClassCourseRole;
  /** The verified TronClass user id appears in either instructor alias. */
  instructor: boolean;
  /** The row carries an explicit role or enroll_role field. */
  explicit: boolean;
  /** Personal student results (scores, attempts) must never be read for this course. */
  denyStudent: boolean;
  /** False when an instructor alias was malformed, too long, or listed someone without a readable id. */
  complete: boolean;
  /** True when at least one instructor alias was present and inspected. Missing aliases are not complete non-instructor evidence. */
  instructorLists: boolean;
}>;

function instructorId(value: unknown): number | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const raw = (value as { id?: unknown }).id;
  const id = typeof raw === 'string' && /^[1-9]\d{0,15}$/.test(raw) ? Number(raw) : raw;
  return typeof id === 'number' && Number.isSafeInteger(id) && id > 0 ? id : null;
}

/**
 * The one course-role decision shared by sign-in matching and the course reader.
 * Both instructor aliases are checked in full against the bound, verified
 * TronClass user id (never a name). An instructor id beside an explicit student,
 * TA or conflicting role stays unknown and denies the student view. Without a
 * bound user id only the explicit role fields count.
 */
export function tronClassCourseRoleEvidence(value: unknown, boundUserId?: number): TronClassCourseRoleEvidence {
  const parsed = parseTronClassCourseRole(value);
  const row = value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const explicit = ['role', 'enroll_role'].some(key => Object.hasOwn(row, key));
  let instructor = false;
  let complete = true;
  let instructorLists = false;
  if (boundUserId !== undefined) {
    if (!Number.isSafeInteger(boundUserId) || boundUserId <= 0) complete = false;
    for (const key of INSTRUCTOR_ALIASES) {
      if (!complete || !Object.hasOwn(row, key) || row[key] === null || row[key] === undefined) continue;
      instructorLists = true;
      const people = row[key];
      if (!Array.isArray(people) || people.length > TRONCLASS_INSTRUCTOR_SCAN_LIMIT) { complete = false; continue; }
      if (people.some(person => instructorId(person) === boundUserId)) instructor = true;
      // A listed person without a readable id could be this user, so the list
      // cannot rule them out. An empty list is still complete.
      if (people.some(person => instructorId(person) === null)) complete = false;
    }
  }
  if (!complete) return { role: 'unknown', instructor, explicit, denyStudent: true, complete, instructorLists };
  if (instructor) {
    return { role: !explicit || parsed === 'teacher' ? 'teacher' : 'unknown', instructor, explicit, denyStudent: true, complete, instructorLists };
  }
  // A missing legacy role can still be checked against the course HTML; an
  // explicit unknown or conflicting role cannot.
  return { role: parsed, instructor, explicit, denyStudent: explicit && parsed !== 'student', complete, instructorLists };
}

/**
 * Display and membership role for a course that appears in the bound user's
 * own list. Explicit teacher/student still win; an instructor id beside a
 * conflicting role stays unknown. PU often omits role fields: a complete
 * instructor list that does not include this user is a course they take.
 * Missing instructor aliases are not complete non-instructor evidence.
 * Personal student homework and planning stay gated by
 * `authorizedTronClassStudentRole`, not this display role.
 */
export function listedTronClassCourseRole(
  evidence: TronClassCourseRoleEvidence,
  boundUserId?: number,
): TronClassCourseRole {
  if (!evidence.complete) return 'unknown';
  if (evidence.role === 'teacher') return 'teacher';
  if (evidence.instructor) return 'unknown';
  if (evidence.role === 'student') return 'student';
  if (!evidence.explicit && evidence.instructorLists && boundUserId !== undefined
    && Number.isSafeInteger(boundUserId) && boundUserId > 0) {
    return 'student';
  }
  return 'unknown';
}

/**
 * Homework, today to-dos, timetable drafts and assistant planning share this
 * grant. An explicit student role still wins. PU often omits role fields: a
 * complete instructor list that does not include this user is also a student
 * course. Missing instructor aliases never grant this.
 */
export function authorizedTronClassStudentRole(evidence: TronClassCourseRoleEvidence): boolean {
  return evidence.complete && !evidence.denyStudent && !evidence.instructor &&
    (evidence.role === 'student' || (!evidence.explicit && evidence.instructorLists));
}

/** The same grant as `authorizedTronClassStudentRole`, carried on a parsed course. */
export function authorizedTronClassStudentCourse(
  course: { studentAuthorized?: boolean; courseRole?: TronClassCourseRole } | undefined,
): boolean {
  return course?.studentAuthorized === true && course.courseRole === 'student';
}

/** Wire payloads must not grant homework beside a non-student display role. */
export function consistentTronClassStudentGrant(course: {
  studentAuthorized?: unknown;
  courseRole?: unknown;
}): boolean {
  if (course.studentAuthorized === undefined) return true;
  if (typeof course.studentAuthorized !== 'boolean') return false;
  return course.studentAuthorized !== true || course.courseRole === 'student';
}

/**
 * Ongoing and upcoming rows for the same course keep only the conservative
 * intersection. A conflicting role or a missing grant never inherits the
 * other feed's homework authorization.
 */
export function intersectDuplicateTronClassCourse(
  previous: { id: number; courseRole?: TronClassCourseRole; studentAuthorized?: boolean },
  incoming: { courseRole?: TronClassCourseRole; studentAuthorized?: boolean },
  deniedStudentRoles: Set<number>,
): void {
  if (previous.courseRole !== incoming.courseRole) {
    previous.courseRole = 'unknown';
    deniedStudentRoles.add(previous.id);
  }
  if (
    deniedStudentRoles.has(previous.id) ||
    !authorizedTronClassStudentCourse(previous) ||
    !authorizedTronClassStudentCourse(incoming)
  ) {
    delete previous.studentAuthorized;
  }
}
