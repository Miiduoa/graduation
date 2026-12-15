import { beforeEach, expect, it, vi } from 'vitest';
import { NuniError } from '@campus/shared/src/nuni';
import {
  clearOperatorMutationKey,
  decideOperatorCourseVerification,
  hideOperatorAnnouncement,
  operatorMutationKey,
  upsertOperatorAnnouncement,
} from './platformOversightClient';

const adminRequest = vi.hoisted(() => vi.fn());
vi.mock('@/features/admin/api', () => ({ adminRequest: (...args: unknown[]) => adminRequest(...args) }));

beforeEach(() => {
  adminRequest.mockReset();
  clearOperatorMutationKey('announcement-upsert:pu:new');
  clearOperatorMutationKey('announcement-upsert:pu:ann-1');
  clearOperatorMutationKey('announcement-hide:pu:ann-1');
  clearOperatorMutationKey('course-decide:pu:course-1:approve');
});

it('sends an 8–100 character idempotency key on announcement and course mutations', async () => {
  adminRequest.mockResolvedValue({ success: true, announcementId: 'ann-1' });
  await upsertOperatorAnnouncement('ctx', { schoolId: 'pu', title: '停課' });
  expect(adminRequest).toHaveBeenCalledWith(
    'oversight/announcements/pu',
    'ctx',
    expect.objectContaining({
      title: '停課',
      idempotencyKey: expect.stringMatching(/^[\da-f-]{36}$/),
    }),
  );
  adminRequest.mockResolvedValue({ success: true });
  await hideOperatorAnnouncement('ctx', { schoolId: 'pu', announcementId: 'ann-1' });
  expect(adminRequest).toHaveBeenCalledWith(
    'oversight/announcements/pu/ann-1/delete',
    'ctx',
    { idempotencyKey: expect.stringMatching(/^[\da-f-]{36}$/) },
  );
  adminRequest.mockResolvedValue({
    success: true,
    groupId: 'course-1',
    status: 'verified_teacher',
    alreadyDecided: false,
  });
  await decideOperatorCourseVerification('ctx', {
    schoolId: 'pu',
    groupId: 'course-1',
    decision: 'approve',
    expectedStatus: 'unverified',
  });
  expect(adminRequest).toHaveBeenCalledWith(
    'oversight/course-verifications/pu/course-1/decision',
    'ctx',
    expect.objectContaining({
      decision: 'approve',
      idempotencyKey: expect.stringMatching(/^[\da-f-]{36}$/),
    }),
  );
});

it('reuses the same key while a mutation is unconfirmed, then issues a new key', async () => {
  adminRequest.mockRejectedValueOnce(new NuniError(503, 'SERVICE_UNAVAILABLE'));
  adminRequest.mockResolvedValue({ success: true, announcementId: 'ann-1' });
  const first = operatorMutationKey('announcement-upsert:pu:ann-1');
  await expect(
    upsertOperatorAnnouncement('ctx', { schoolId: 'pu', announcementId: 'ann-1', title: '停課' }),
  ).rejects.toBeInstanceOf(NuniError);
  await upsertOperatorAnnouncement('ctx', {
    schoolId: 'pu',
    announcementId: 'ann-1',
    title: '停課',
  });
  expect(adminRequest.mock.calls[0][2].idempotencyKey).toBe(first);
  expect(adminRequest.mock.calls[1][2].idempotencyKey).toBe(first);
  adminRequest.mockResolvedValue({ success: true, announcementId: 'ann-1' });
  await upsertOperatorAnnouncement('ctx', {
    schoolId: 'pu',
    announcementId: 'ann-1',
    title: '停課',
  });
  expect(adminRequest.mock.calls[2][2].idempotencyKey).not.toBe(first);
  expect(adminRequest.mock.calls[2][2].idempotencyKey).toMatch(/^[\da-f-]{36}$/);
});
