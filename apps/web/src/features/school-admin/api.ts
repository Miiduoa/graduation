import { NuniError, nuniRecord } from '@campus/shared/src/nuni';
import { parseOversightPeople, type OversightPeople } from '@/features/admin/oversightApi';
import type { PlatformResponse } from '@/features/platform/platformFetch';

export type SchoolAdminRole = {
  tenantId: string;
  schoolName: string;
  role: 'school_admin' | 'school_staff';
};

export type SchoolAdminWorkspace = {
  schools: SchoolAdminRole[];
  school: SchoolAdminRole;
  /** Null for staff: only an administrator may read the roster. */
  people: OversightPeople | null;
};

function invalid(): never {
  throw new NuniError(502, 'INVALID_RESPONSE');
}

function parseRole(value: unknown): SchoolAdminRole {
  const row = nuniRecord(value);
  if (
    typeof row.tenantId !== 'string' ||
    !/^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$/.test(row.tenantId) ||
    typeof row.schoolName !== 'string' ||
    !row.schoolName.trim() ||
    (row.role !== 'school_admin' && row.role !== 'school_staff')
  )
    invalid();
  return { tenantId: row.tenantId, schoolName: row.schoolName, role: row.role };
}

export function parseSchoolAdminWorkspace(value: unknown): SchoolAdminWorkspace {
  const row = nuniRecord(value);
  if (!Array.isArray(row.schools) || row.schools.length === 0) invalid();
  const schools = row.schools.map(parseRole);
  const school = parseRole(row.school);
  if (!schools.some((item) => item.tenantId === school.tenantId && item.role === school.role))
    invalid();
  const people = row.people === null ? null : parseOversightPeople(row.people);
  if (people && people.tenantId !== school.tenantId) invalid();
  if ((people === null) !== (school.role === 'school_staff')) invalid();
  return { schools, school, people };
}

export async function schoolAdminRequest(
  path: string,
  context: string,
  input?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<PlatformResponse> {
  const timeout = AbortSignal.timeout(12000);
  const response = await fetch(`/api/school-admin/${path}`, {
    method: input ? 'POST' : 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
    redirect: 'error',
    signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    headers: {
      'X-Campus-Session': context,
      ...(input ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(input ? { body: JSON.stringify(input) } : {}),
  });
  const body = ((await response.json().catch(() => ({}))) ?? {}) as Record<string, unknown>;
  return { status: response.status, ok: response.ok, body };
}
