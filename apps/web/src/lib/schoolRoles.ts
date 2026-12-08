import { NuniError, nuniRecord } from '@campus/shared/src/nuni';

export const SCHOOL_TENANT = /^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$/;
export const SCHOOL_ADMIN_PATH = '/school/admin';

/** A role a platform operator or school administrator gave this account in one school. */
export type SchoolRole = {
  tenantId: string;
  schoolName: string;
  role: 'school_admin' | 'school_staff';
};

export function schoolRoleLabel(role: SchoolRole['role']): string {
  return role === 'school_admin' ? '學校管理員' : '學校職員';
}

/** The school's own page. The tenant only preselects; the server still checks the role. */
export function schoolAdminHref(tenantId?: string | null): string {
  return tenantId
    ? `${SCHOOL_ADMIN_PATH}?tenantId=${encodeURIComponent(tenantId)}`
    : SCHOOL_ADMIN_PATH;
}

/** Strict reading for decisions: any malformed row rejects the whole list. */
export function parseSchoolRoles(rows: unknown): SchoolRole[] {
  if (!Array.isArray(rows)) throw new NuniError(502, 'INVALID_RESPONSE');
  return rows.map((value) => {
    const row = nuniRecord(value);
    if (
      typeof row.tenantId !== 'string' ||
      !SCHOOL_TENANT.test(row.tenantId) ||
      typeof row.schoolName !== 'string' ||
      !row.schoolName.trim() ||
      row.schoolName.length > 200 ||
      (row.role !== 'school_admin' && row.role !== 'school_staff')
    )
      throw new NuniError(502, 'INVALID_RESPONSE');
    return { tenantId: row.tenantId, schoolName: row.schoolName, role: row.role };
  });
}

/**
 * Lenient reading for navigation only. A missing or malformed list hides the
 * shortcut to the school page; it never blocks signing in, and the school page
 * itself re-checks the role on the server.
 */
export function schoolRoleHints(rows: unknown): SchoolRole[] {
  try {
    return parseSchoolRoles(rows).slice(0, 20);
  } catch {
    return [];
  }
}
