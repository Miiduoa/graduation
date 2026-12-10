import { sanitizeInternalPath } from './navigation';
import { isPublicCampusPath } from './publicCampusServices';

const PLATFORM_LOST_FOUND_ITEM = /^\/lost-found\/platform\/plf_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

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
      '/settings',
      '/student-card',
      '/ai-assistant',
      '/social',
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
      '/merchant/workspace',
      // School staff sign in with their own Google account, not a school login.
      '/school/admin',
    ].includes(path) ||
    /^\/cafeteria\/[^/]+$/.test(path) ||
    /^\/classroom\/course\/cw_[0-9a-f-]{36}$/.test(path)
  )
    return safe;
  return '/classroom';
}
