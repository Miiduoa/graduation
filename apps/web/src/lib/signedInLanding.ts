import { SCHOOL_ADMIN_PATH, schoolAdminHref, type SchoolRole } from './schoolRoles';

const KEY = 'campus:signed-in-landing';
/** A sign-in that never reached the home page must not move a later visit. */
const TTL_MS = 2 * 60_000;

function isHomeDestination(destination: string): boolean {
  try {
    return new URL(destination, 'https://campus.local').pathname === '/';
  } catch {
    return false;
  }
}

/**
 * Called right before a finished sign-in leaves for its destination. Only a
 * sign-in that returns to the home page (no task to go back to) is remembered,
 * so the home page can open an administrator's workbench once.
 */
export function rememberSignedInLanding(destination: string, now = Date.now()): void {
  if (typeof window === 'undefined' || !isHomeDestination(destination)) return;
  try {
    window.sessionStorage.setItem(KEY, String(now));
  } catch {
    // Storage can be unavailable (private mode); the person simply stays on the home page.
  }
}

/** Reads and clears the mark; true only for a sign-in that just finished. */
export function takeSignedInLanding(now = Date.now()): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.sessionStorage.getItem(KEY);
    window.sessionStorage.removeItem(KEY);
    if (!raw || !/^\d{1,16}$/.test(raw)) return false;
    const age = now - Number(raw);
    return age >= 0 && age <= TTL_MS;
  } catch {
    return false;
  }
}

/** Where an administrator works. Everyone else stays on the home page. */
export function workbenchLanding(session: {
  isPlatformOperator?: boolean;
  schoolRoles?: readonly SchoolRole[] | null;
}): string | null {
  if (session.isPlatformOperator) return '/admin';
  const roles = session.schoolRoles ?? [];
  if (!roles.length) return null;
  const schools = new Set(roles.map((role) => role.tenantId));
  // One school opens it directly; several let the school page ask which one.
  return schools.size === 1 ? schoolAdminHref(roles[0].tenantId) : SCHOOL_ADMIN_PATH;
}
