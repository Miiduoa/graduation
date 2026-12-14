import 'server-only';
import type { NextRequest } from 'next/server';
import { NuniError } from '@campus/shared/src/nuni';
import { isTronClassLoginSchoolId, PU_TRONCLASS_LOGIN_SCHOOL } from '@campus/shared/src/tronClassLoginSchools';
import {
  apiOrigin, fetchJson, readPlatformAuthorization, requireSameOrigin, requireSession,
} from '../nuni/server';
import type { TronClassActor } from './tronClassIntegrationAuth';

const platformOwner = /^platform:(pa_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/;
type Dependencies = { request?: typeof fetchJson };
/** The TronClass user ID and the school whose TronClass returned it. A bare ID is a PU one. */
type Source = string | { subject: string; schoolId: string };

/** Check the canonical credential owner with the same authenticated transport.
 * The school subject comes from the verified school profile, never request JSON.
 * This receipt proves ownership at this instant, not enrollment or a school role.
 * A PU check sends only the subject, as before; another school's check also names the school.
 */
export async function assertTronClassPlatformOwner(
  request: NextRequest,
  actor: TronClassActor,
  source: Source,
  dependencies: Dependencies = {},
): Promise<void> {
  const match = platformOwner.exec(actor.ownerKey);
  const subject = typeof source === 'string' ? source : source?.subject;
  const schoolId = typeof source === 'string' ? PU_TRONCLASS_LOGIN_SCHOOL.schoolId : source?.schoolId;
  if (actor.provider !== 'platform' || !match || typeof subject !== 'string' || !/^[1-9][0-9]{0,15}$/.test(subject) ||
      !Number.isSafeInteger(Number(subject)) || !isTronClassLoginSchoolId(schoolId)) {
    throw new NuniError(409, 'TRONCLASS_CAMPUS_ACCOUNT_CONFLICT');
  }
  if (request.signal.aborted) throw new NuniError(499, 'CAMPUS_LOGIN_CANCELLED');
  const header = readPlatformAuthorization(request);
  // An explicit but invalid credential must not select a different cookie user.
  if (request.headers.has('authorization') && !header) throw new NuniError(401, 'SIGN_IN_REQUIRED');
  if (!header) requireSameOrigin(request);
  const session = header ?? requireSession(request);
  let receipt: unknown;
  try {
    receipt = await (dependencies.request ?? fetchJson)(
      `${apiOrigin()}/v1/auth/platform/campus-login/verify-owner`,
      {
        method: 'POST',
        headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Platform ${session.sessionHandle}` },
        body: JSON.stringify(schoolId === PU_TRONCLASS_LOGIN_SCHOOL.schoolId ? { subject } : { subject, schoolId }),
        signal: request.signal,
      },
      1024,
      { retry: false },
    );
  } catch (error) {
    if (request.signal.aborted) throw new NuniError(499, 'CAMPUS_LOGIN_CANCELLED');
    if (error instanceof NuniError) {
      if (error.status === 401) throw new NuniError(401, 'SIGN_IN_REQUIRED');
      if (error.status === 403) throw new NuniError(403, 'ACCOUNT_UNAVAILABLE');
      if (error.status === 409) throw new NuniError(409, 'TRONCLASS_CAMPUS_ACCOUNT_CONFLICT');
      if (error.status === 429) throw new NuniError(429, 'TRONCLASS_RATE_LIMITED');
    }
    throw new NuniError(503, 'TRONCLASS_AUTH_UNAVAILABLE');
  }
  if (request.signal.aborted) throw new NuniError(499, 'CAMPUS_LOGIN_CANCELLED');
  if (!receipt || typeof receipt !== 'object' || Array.isArray(receipt) ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(receipt)) ||
      Reflect.ownKeys(receipt).length !== 2 ||
      Object.getOwnPropertyDescriptor(receipt, 'matched')?.value !== true ||
      Object.getOwnPropertyDescriptor(receipt, 'platformAccountId')?.value !== match[1]) {
    throw new NuniError(503, 'TRONCLASS_AUTH_UNAVAILABLE');
  }
}
