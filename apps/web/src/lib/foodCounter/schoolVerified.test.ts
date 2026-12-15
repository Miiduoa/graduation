import { expect, it } from 'vitest';
import { isVerifiedSchoolMembership } from './schoolVerified';

const verified = {
  memberships: [
    {
      membershipId: 'mc-a',
      tenantId: 'pu',
      campusName: '靜宜',
      state: 'verified',
      assurance: 'staff-verified',
    },
  ],
};

it('accepts a verified membership for the store school only', () => {
  expect(isVerifiedSchoolMembership(verified, 'pu')).toBe(true);
  expect(isVerifiedSchoolMembership(verified, 'ntu')).toBe(false);
});

it('rejects pending or revoked memberships', () => {
  expect(
    isVerifiedSchoolMembership(
      { memberships: [{ ...verified.memberships[0], state: 'pending' }] },
      'pu',
    ),
  ).toBe(false);
  expect(isVerifiedSchoolMembership({ memberships: [] }, 'pu')).toBe(false);
});
