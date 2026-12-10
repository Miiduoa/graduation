import type { AppRole } from './permissions';

/**
 * 首頁派發用的角色：同義角色合併（教授→教師；系主任、校長→系辦；校方→管理員），
 * 店家獨立於職員。值域由 App 帳號角色推導，不另寫一份列舉。
 */
export type ResolvedDashboardRole = Exclude<
  AppRole,
  'professor' | 'department_head' | 'principal' | 'school'
>;

/** Display routing uses the authenticated profile, never an identifier naming convention. */
export function resolveDashboardRole(
  profile: { uid?: string | null; roleGroup?: string | null; role?: string | null } | null,
): ResolvedDashboardRole {
  if (!profile) return 'guest';
  const group = profile.roleGroup;
  if (
    group === 'student' ||
    group === 'teacher' ||
    group === 'ta' ||
    group === 'club_officer' ||
    group === 'admin' ||
    group === 'alumni' ||
    group === 'guest'
  )
    return group;
  if (group === 'department_head' || group === 'department') return 'department';
  const role = profile.role;
  if (role === 'vendor' || role === 'cafeteria') return 'vendor';
  if (group === 'staff') return 'staff';
  if (role === 'professor' || role === 'teacher') return 'teacher';
  if (role === 'assistant' || role === 'ta') return 'ta';
  if (role === 'school' || role === 'admin') return 'admin';
  if (role === 'department_head' || role === 'principal' || role === 'department')
    return 'department';
  if (role === 'staff' || role === 'service') return 'staff';
  if (role === 'student' || role === 'club_officer' || role === 'alumni' || role === 'guest')
    return role;
  return 'guest';
}
