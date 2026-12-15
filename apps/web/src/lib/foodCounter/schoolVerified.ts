import { parseNuniMemberships } from '@campus/shared/src/nuniAccount';

/** 已通過學校驗證的校園身分才能點餐。 */
export function isVerifiedSchoolMembership(value: unknown, tenantId: string): boolean {
  return parseNuniMemberships(value).some((row) => row.tenantId === tenantId && row.state === 'verified');
}
