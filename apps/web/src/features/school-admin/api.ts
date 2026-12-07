import { NuniError, nuniRecord } from '@campus/shared/src/nuni';
import { managementRequest, parseSchool, type AdminSchool } from '@/features/admin/api';
import {
  parseOversightCatalogRow,
  parseOversightPeople,
  type OversightMerchantCatalogRow,
  type OversightPeople,
} from '@/features/admin/oversightApi';
import type { PlatformResponse } from '@/features/platform/platformFetch';
import { parseOpsCapabilities, type OpsCapability } from '@/lib/opsCapabilities';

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
  /** What the deployed API lets a school's administrator do beyond the roster. */
  capabilities: OpsCapability[];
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
  return { schools, school, people, capabilities: parseOpsCapabilities(row) };
}

/** The school's own name, description and services, as its administrator may edit them. */
export function parseSchoolAdminSchool(value: unknown, tenantId: string): AdminSchool {
  const row = nuniRecord(value);
  const school = parseSchool('school' in row ? row.school : row);
  if (school.kind !== 'tenant' || school.tenantId !== tenantId) invalid();
  return school;
}

/** Stores listed under this school only. */
export function parseSchoolAdminStores(
  value: unknown,
  tenantId: string,
): OversightMerchantCatalogRow[] {
  const rows = nuniRecord(value).catalog;
  if (!Array.isArray(rows) || rows.length > 2000) invalid();
  return rows.map((item) => {
    const store = parseOversightCatalogRow(item);
    if (store.tenantId !== tenantId) invalid();
    return store;
  });
}

/** The school door, for the shared loading and saving hooks: failures throw. */
export function schoolAdminJson(
  path: string,
  context?: string,
  input?: Record<string, unknown>,
  signal?: AbortSignal,
): Promise<unknown> {
  return managementRequest('/api/school-admin', path, context, input, signal);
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
