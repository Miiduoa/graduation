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
