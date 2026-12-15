import { sanitizeInternalPath } from './navigation';
import { isPublicCampusPath } from './publicCampusServices';
import { parseSchoolCourseDestination } from './schoolCourseRoutes';

const PLATFORM_LOST_FOUND_ITEM = /^\/lost-found\/platform\/plf_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function isSchoolCourseReturnPath(safe: string, destination: URL): boolean {
  // Check the original path too: URL normalization must not admit dot segments or encoded IDs.
  const match = /^\/classroom\/school\/([1-9]\d*)(?=[?#]|$)/.exec(safe);
  if (!match) return false;
  const params: Record<string, string | string[]> = {};
  for (const key of ['campus', 'school', 'schoolId', 'tab', 'homework']) {
    const values = destination.searchParams.getAll(key);
    if (values.length) params[key] = values.length === 1 ? values[0] : values;
  }
  // Preserve duplicate values so the route validator rejects ambiguous scope or task IDs.
  // This selects a destination only; the verified course index still controls access.
  return parseSchoolCourseDestination(match[1], params) !== null;
}

/** These workspaces use the merchant or administrator's existing platform account. */
export function isStudentLoginDestination(pathname: string): boolean {
  return !/^\/(?:merchant|admin|school\/admin)(?:\/|$)/.test(pathname);
}

/** Return to an existing platform or personal tool without granting school identity. */
export function platformDestination(value?: string | null): string {
  const safe = sanitizeInternalPath(value && value.length <= 1200 ? value : null, '/classroom');
  const destination = new URL(safe, 'https://campus.local');
  const path = destination.pathname;
  if (
    isPublicCampusPath(path) ||
    (path === '/lost-found' && !destination.searchParams.getAll('source').includes('school')) ||
    path === '/lost-found/platform' || path === '/lost-found/platform/post' ||
    PLATFORM_LOST_FOUND_ITEM.test(path) ||
    // GradesPage defaults to platform course feedback; only the semester tab reads school records.
    (path === '/grades' && destination.searchParams.get('tab') !== 'semester') ||
    [
      '/',
      '/profile',
      '/profile/work',
      '/profile/saved',
      '/saved',
      '/me/workspaces',
      '/settings',
      '/student-card',
      '/ai-assistant',
      '/social',
      '/connect',
      '/dms',
      '/messages',
      '/timetable',
      '/calendar',
      '/import',
      '/dormitory',
      '/food',
      '/orders',
      '/shops',
      '/shops/',
      '/classroom',
      '/tronclass',
      '/auth/platform/class-workspace/join',
      '/auth/platform/class-workspace/new',
      '/classroom/account',
      '/classroom/grades',
      '/classroom/material-bookmarks',
      '/admin',
      '/admin/ops',
      '/admin/school-review',
      '/merchant',
      '/merchant/apply',
      '/merchant/start',
      '/merchant/workspace',
      // School staff sign in with their own Google account, not a school login.
      '/school/admin',
      '/school/admin/members',
      '/school/admin/review',
      '/school/admin/records',
      '/school/admin/settings',
    ].includes(path) ||
    /^\/cafeteria\/[^/]+$/.test(path) ||
    /^\/classroom\/course\/cw_[0-9a-f-]{36}$/.test(path) ||
    isSchoolCourseReturnPath(safe, destination)
  )
    return safe;
  return '/classroom';
}

const NOT_A_TASK = /^\/(?:login|sso-callback|auth|api|_next)(?:\/|$)/;

/**
 * TronClass campus sign-in also restores the school identity, so a school-only
 * page survives the round trip. Merchant and admin workspaces keep their own
 * accounts, and login or auth routes are never a task to return to.
 */
export function campusLoginDestination(value?: string | null): string {
  const safe = sanitizeInternalPath(value && value.length <= 1200 ? value : null, '/classroom');
  const path = new URL(safe, 'https://campus.local').pathname;
  if (NOT_A_TASK.test(path) || !isStudentLoginDestination(path)) return '/classroom';
  // Classroom routes keep the course and task validation in platformDestination.
  if (/^\/classroom(?:\/|$)/.test(path)) return platformDestination(safe);
  return safe;
}
