import { NextRequest } from 'next/server';
import { NuniError, nuniRecord } from '@campus/shared/src/nuni';
import {
  boundedJson,
  errorResponse,
  jsonResponse,
  nuniEnabled,
  platformRequest,
  requireSameOrigin,
  requireSession,
  type PlatformSession,
} from './nuni/server';

const TENANT = /^[a-z0-9][a-z0-9-]{0,78}[a-z0-9]$/;
const PERSON = /^[A-Za-z0-9_-]{1,80}$/;

export type SchoolRole = {
  tenantId: string;
  schoolName: string;
  role: 'school_admin' | 'school_staff';
};

/** The schools this signed-in account was given a role in, as the API reports them right now. */
async function schoolRoles(session: PlatformSession): Promise<SchoolRole[]> {
  const current = nuniRecord(await platformRequest('sessions/current', session));
  if (current.authenticated !== true) throw new NuniError(401, 'SIGN_IN_REQUIRED');
  const rows = current.schoolIssuedRoles;
  // A missing list means this API build predates school roles, not "no roles".
  if (!Array.isArray(rows)) throw new NuniError(502, 'INVALID_RESPONSE');
  return rows.map((value) => {
    const row = nuniRecord(value);
    if (
      typeof row.tenantId !== 'string' ||
      !TENANT.test(row.tenantId) ||
      typeof row.schoolName !== 'string' ||
      !row.schoolName.trim() ||
      row.schoolName.length > 200 ||
      (row.role !== 'school_admin' && row.role !== 'school_staff')
    )
      throw new NuniError(502, 'INVALID_RESPONSE');
    return { tenantId: row.tenantId, schoolName: row.schoolName, role: row.role };
  });
}

function retryKey(value: unknown): value is string {
  return typeof value === 'string' && value.length >= 8 && value.length <= 100;
}

/**
 * The door a school's own administrator uses. Every call re-reads the account's
 * school roles, so a role that was suspended a minute ago stops working here
 * without waiting for the browser session to end. The API enforces the same
 * boundary; this check keeps a stale page from even asking.
 */
export async function handleSchoolAdmin(request: NextRequest, segments: string[]) {
  try {
    if (!nuniEnabled()) throw new NuniError(503, 'SERVICE_UNAVAILABLE');
    if (request.method !== 'GET' && request.method !== 'POST')
      throw new NuniError(405, 'METHOD_NOT_ALLOWED');
    if (request.method === 'POST') requireSameOrigin(request);
    const session = requireSession(request);
    const path = segments.join('/');
    const roles = await schoolRoles(session);

    if (request.method === 'GET') {
      if (path !== 'workspace') throw new NuniError(404, 'NOT_FOUND');
      const params = request.nextUrl.searchParams;
      const wanted = params.get('tenantId');
      if (
        [...params.keys()].some((key) => key !== 'tenantId') ||
        params.getAll('tenantId').length > 1
      )
        throw new NuniError(400, 'INVALID_QUERY');
      if (wanted !== null && !TENANT.test(wanted)) throw new NuniError(400, 'INVALID_QUERY');
      if (roles.length === 0) throw new NuniError(403, 'SCHOOL_ROLE_REQUIRED');
      const school =
        (wanted ? roles.find((role) => role.tenantId === wanted) : undefined) ??
        roles.find((role) => role.role === 'school_admin') ??
        roles[0];
      if (wanted && school.tenantId !== wanted)
        throw new NuniError(403, 'SCHOOL_ADMIN_TENANT_LOCKED');
      return jsonResponse({
        schools: roles,
        school,
        // Only an administrator may read the roster; staff see their own role and nothing else.
        people:
          school.role === 'school_admin'
            ? await platformRequest('ops/people', session, undefined, { tenantId: school.tenantId })
            : null,
      });
    }

    if ([...request.nextUrl.searchParams.keys()].length) throw new NuniError(400, 'INVALID_QUERY');
    let input: Record<string, unknown>;
    try {
      input = nuniRecord(await boundedJson(request, 8 * 1024));
    } catch (error) {
      if (error instanceof NuniError && error.code === 'BODY_TOO_LARGE') throw error;
      throw new NuniError(400, 'INVALID_INPUT');
    }
    const tenantId = input.tenantId;
    if (typeof tenantId !== 'string' || !TENANT.test(tenantId))
      throw new NuniError(400, 'INVALID_INPUT');
    const own = roles.find((role) => role.tenantId === tenantId);
    if (!own) throw new NuniError(403, 'SCHOOL_ADMIN_TENANT_LOCKED');
    if (own.role !== 'school_admin') throw new NuniError(403, 'SCHOOL_ADMIN_REQUIRED');

    const allow = (keys: string[]) => {
      if (Object.keys(input).some((key) => !keys.includes(key)))
        throw new NuniError(400, 'INVALID_INPUT');
    };
    if (path === 'people/bind') {
      allow(['tenantId', 'role', 'email', 'personId', 'idempotencyKey']);
      const hasIdentity = ['email', 'personId'].some((key) => {
        const value = input[key];
        return typeof value === 'string' && value.trim().length > 0 && value.length <= 200;
      });
      if (
        (input.role !== 'school_admin' && input.role !== 'school_staff') ||
        !hasIdentity ||
        !retryKey(input.idempotencyKey)
      )
        throw new NuniError(400, 'INVALID_INPUT');
      return jsonResponse(await platformRequest('ops/people/bind', session, input));
    }
    const action = /^people\/([^/]+)\/(role|suspend|revoke|restore)$/.exec(path);
    if (!action || !PERSON.test(action[1])) throw new NuniError(404, 'NOT_FOUND');
    allow(
      action[2] === 'role'
        ? ['tenantId', 'role', 'idempotencyKey']
        : ['tenantId', 'idempotencyKey'],
    );
    if (
      !retryKey(input.idempotencyKey) ||
      (action[2] === 'role' && input.role !== 'school_admin' && input.role !== 'school_staff')
    )
      throw new NuniError(400, 'INVALID_INPUT');
    const { tenantId: _tenant, ...body } = input;
    void _tenant;
    return jsonResponse(
      await platformRequest(`ops/people/${tenantId}/${action[1]}/${action[2]}`, session, body),
    );
  } catch (error) {
    return errorResponse(error);
  }
}
