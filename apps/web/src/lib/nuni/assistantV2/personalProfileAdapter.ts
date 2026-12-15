import 'server-only';
import { NuniError } from '@campus/shared/src/nuni';
import { createTronClassBindingService } from '../../server/tronClassBinding';
import { createTronClassAgentGrantService } from '../../server/tronClassAgentGrants';
import { verifyTronClassSchoolIdentity } from '../../server/tronClassSchoolIdentity';
import { canonicalizePuCampusAccount } from '../../server/puIdentity';
import { isTronClassIntegrationEnabled } from '../../tronClassIntegrationEnabled';
import type { PersonalProfileRead } from './personalProfile';

type Bindings = Pick<ReturnType<typeof createTronClassBindingService>, 'requireBinding' | 'assertCurrent' | 'refreshCookies'>;
type Grants = Pick<ReturnType<typeof createTronClassAgentGrantService>, 'require' | 'assertCurrent'>;
export type PersonalProfileDependencies = {
  bindings?: Bindings;
  grants?: Grants;
  identity?: typeof verifyTronClassSchoolIdentity;
  now?: () => number;
};

export async function readPersonalProfile(input: {
  accountId: string;
  schoolId: string;
  signal: AbortSignal;
  revalidateAccount: () => Promise<void>;
}, dependencies: PersonalProfileDependencies = {}): Promise<PersonalProfileRead> {
  const now = dependencies.now ?? Date.now;
  const unavailable = (reason: PersonalProfileRead['reason']): PersonalProfileRead => ({
    source: 'tronclass', schoolId: input.schoolId, checkedAt: new Date(now()).toISOString(),
    status: 'unavailable', reason,
  });
  if (!/^pa_[A-Za-z0-9_-]{1,160}$/.test(input.accountId)) throw new NuniError(401, 'UNAUTHENTICATED');
  input.signal.throwIfAborted();
  if (input.schoolId !== 'pu') return unavailable('unsupported_school');
  if (!dependencies.bindings && !isTronClassIntegrationEnabled()) return unavailable('source_unavailable');
  const ownerKey = `platform:${input.accountId}`;
  const bindings = dependencies.bindings ?? createTronClassBindingService();
  const grants = dependencies.grants ?? createTronClassAgentGrantService({ bindings });
  await input.revalidateAccount();
  input.signal.throwIfAborted();
  try {
    const grant = await grants.require(ownerKey, 'readCourseData');
    input.signal.throwIfAborted();
    if (!grant.permissions.readCourseData || !grant.version) return unavailable('permission_required');
    const bound = await bindings.requireBinding(ownerKey, grant.revision);
    const assertCurrent = async () => {
      input.signal.throwIfAborted();
      await bindings.assertCurrent(ownerKey, bound.revision, bound.userId);
      await grants.assertCurrent(ownerKey, grant, 'readCourseData');
      input.signal.throwIfAborted();
    };
    if (bound.schoolId !== input.schoolId || bound.revision !== grant.revision)
      throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
    await assertCurrent();
    const identity = await (dependencies.identity ?? verifyTronClassSchoolIdentity)(bound, {
      signal: input.signal, now,
    });
    input.signal.throwIfAborted();
    if (identity.schoolId !== input.schoolId || identity.issuer !== 'https://tronclass.pu.edu.tw' ||
        identity.subject !== String(bound.userId) || !canonicalizePuCampusAccount(bound.account) ||
        canonicalizePuCampusAccount(identity.account) !== canonicalizePuCampusAccount(bound.account))
      throw new NuniError(403, 'FORBIDDEN_SCOPE');
    await input.revalidateAccount();
    await assertCurrent();
    if (identity.updatedCookies) {
      await bindings.refreshCookies(ownerKey, bound, identity.updatedCookies);
      await assertCurrent();
    }
    // Construct fields individually: the identity's account, cookies, subject,
    // email, avatar and other transport fields never become model/tool output.
    const text = (value: unknown) => typeof value === 'string'
      ? value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim().slice(0, 120) || null : null;
    return {
      source: 'tronclass', schoolId: input.schoolId, checkedAt: new Date(now()).toISOString(), status: 'ready',
      fields: {
        name: text(identity.displayName), studentId: identity.role === 'student' ? text(identity.studentId) : null,
        department: text(identity.affiliation?.department), yearLevel: text(identity.affiliation?.grade),
        className: text(identity.affiliation?.className), program: text(identity.affiliation?.program), role: identity.role,
      },
    };
  } catch (error) {
    input.signal.throwIfAborted();
    const code = (error as { code?: string })?.code;
    if (code && ['TRONCLASS_AGENT_PERMISSION_REQUIRED', 'TRONCLASS_AGENT_PERMISSION_CHANGED'].includes(code))
      return unavailable('permission_required');
    if (code && ['TRONCLASS_NOT_CONNECTED', 'TRONCLASS_BINDING_REQUIRED', 'TRONCLASS_BINDING_NOT_FOUND',
      'TRONCLASS_RECONNECT_REQUIRED', 'TRONCLASS_SESSION_EXPIRED'].includes(code)) return unavailable('not_connected');
    if (code && ['SESSION_CHANGED', 'UNAUTHENTICATED', 'FORBIDDEN_SCOPE', 'TRONCLASS_BINDING_CHANGED'].includes(code)) throw error;
    if ((error as { status?: number })?.status === 401) throw error;
    return unavailable('source_unavailable');
  }
}
