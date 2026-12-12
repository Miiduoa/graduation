// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { Firestore } from 'firebase-admin/firestore';
import { issueStudentCard, redeemStudentCard } from './studentCard';

const now = Date.parse('2026-12-08T09:00:00Z');
const grantId = 'b'.repeat(64);
const revision = 'a'.repeat(32);
const account = {
  uid: 'pu-410000001', schoolId: 'pu', role: 'student', campusCardStudentId: '410000001',
  firebase: { sign_in_provider: 'custom' }, auth_time: now / 1000,
  schoolIdentitySource: 'tronclass', schoolIdentityAuthorityVersion: '2', tronClassOwnerKey: 'platform:pa_student',
  tronClassGrantId: grantId, bindingRevision: revision, schoolIdentityExpiresAt: String(now + 86_400_000),
};
const verificationId = '12345678-1234-4123-8123-123456789abc';

function setup() {
  const mirror = {
    authorityVersion: '2',
    ownerKey: account.tronClassOwnerKey, bindingRevision: revision, role: 'student',
    studentId: account.campusCardStudentId, expiresAt: new Date(now + 86_400_000),
  };
  const user: Record<string, unknown> = {
    schoolId: 'pu', primarySchoolId: 'pu', role: 'student',
    studentId: 'SELF-EDITED-NUMBER', tronClassSchoolGrants: { [grantId]: mirror },
  };
  let record: Record<string, unknown> | undefined;
  const ref = { id: account.uid, path: `_studentCardPresentations/${account.uid}` };
  const snapshot = () => ({
    exists: record !== undefined, id: account.uid, ref,
    get: (key: string) => record?.[key],
  });
  const tx = {
    getAll: async () => [
      { exists: true, get: (key: string) => user[key] },
      { exists: true, get: (key: string) => key === 'status' ? 'active' : undefined },
    ],
    get: async () => snapshot(),
    set: vi.fn((_ref, data) => { record = data; }),
    update: vi.fn((_ref, data) => { record = { ...record, ...data }; }),
  };
  const db = {
    doc: (path: string) => ({ path }),
    collection: () => ({
      doc: () => ref,
      where: () => ({ limit: () => ({ get: async () => ({ docs: record ? [snapshot()] : [] }) }) }),
    }),
    runTransaction: (work: (value: typeof tx) => Promise<unknown>) => work(tx),
  } as unknown as Firestore;
  return { db, user, mirror, tx, record: () => record };
}

beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(now); });
afterEach(() => vi.restoreAllMocks());

it('issues and verifies the server-proven school number despite an editable profile number', async () => {
  const test = setup();
  const result = await issueStudentCard(test.db, account, 'pu');
  expect(result.studentId).toBe('410000001');
  expect(test.record()?.schoolSession).toMatchObject({ tronClassGrantId: grantId, bindingRevision: revision });
  expect(JSON.stringify(test.record())).not.toContain(account.campusCardStudentId);
  expect(JSON.stringify(test.record())).not.toContain(account.tronClassOwnerKey);
  await expect(redeemStudentCard(test.db, result.token, verificationId)).resolves.toMatchObject({
    schoolName: '靜宜大學', maskedId: '•••• 0001', verifiedAt: now,
  });
});

it.each(['removed', 'revision', 'owner', 'expired', 'role', 'number', 'authority'])(
  'refuses a new presentation when its derived mirror was revoked or changed: %s', async reason => {
    const test = setup();
    if (reason === 'removed') test.user.tronClassSchoolGrants = {};
    if (reason === 'revision') test.mirror.bindingRevision = 'c'.repeat(32);
    if (reason === 'owner') test.mirror.ownerKey = 'platform:pa_other';
    if (reason === 'expired') test.mirror.expiresAt = new Date(now);
    if (reason === 'role') test.mirror.role = 'teacher';
    if (reason === 'number') test.mirror.studentId = '410009999';
    if (reason === 'authority') test.mirror.authorityVersion = '1';
    await expect(issueStudentCard(test.db, account, 'pu')).rejects.toThrow('SCHOOL_SIGN_IN_REQUIRED');
    expect(test.tx.set).not.toHaveBeenCalled();
  },
);

it.each([false, true])('revokes an already issued code and its saved receipt after unlink (redeemed=%s)', async redeemed => {
  const test = setup();
  const result = await issueStudentCard(test.db, account, 'pu');
  if (redeemed) await redeemStudentCard(test.db, result.token, verificationId);
  test.user.tronClassSchoolGrants = {};
  await expect(redeemStudentCard(test.db, result.token, verificationId)).rejects.toThrow('CARD_UNAVAILABLE');
});

it('never lets a refreshed grant extend an older token past its signed identity deadline', async () => {
  const test = setup();
  const expiring = { ...account, schoolIdentityExpiresAt: String(now + 1_000) };
  const result = await issueStudentCard(test.db, expiring, 'pu');
  test.mirror.expiresAt = new Date(now + 86_400_000);
  vi.spyOn(Date, 'now').mockReturnValue(now + 1_000);
  await expect(redeemStudentCard(test.db, result.token, verificationId)).rejects.toThrow('CARD_UNAVAILABLE');
});

it.each([undefined, '1', 2])('does not issue a card from an old signed authority version even after mirror renewal: %s', async version => {
  const test = setup();
  await expect(issueStudentCard(test.db, { ...account, schoolIdentityAuthorityVersion: version }, 'pu'))
    .rejects.toThrow('SCHOOL_SIGN_IN_REQUIRED');
  expect(test.tx.set).not.toHaveBeenCalled();
});

it.each([false, true])('keeps an old QR and its receipt invalid after a version 2 mirror is issued (redeemed=%s)', async redeemed => {
  const test = setup();
  const result = await issueStudentCard(test.db, account, 'pu');
  if (redeemed) await redeemStudentCard(test.db, result.token, verificationId);
  const oldScope = test.record()!.schoolSession as Record<string, unknown>;
  delete oldScope.schoolIdentityAuthorityVersion;
  expect(test.mirror.authorityVersion).toBe('2');
  await expect(redeemStudentCard(test.db, result.token, verificationId)).rejects.toThrow('CARD_UNAVAILABLE');
});

it('does not require a TronClass grant for an independently verified school login', async () => {
  const test = setup();
  test.user.tronClassSchoolGrants = {};
  const independent = {
    uid: account.uid, role: 'student', schoolId: 'pu', campusCardStudentId: account.campusCardStudentId,
    firebase: { sign_in_provider: 'custom' }, auth_time: now / 1000,
  };
  const result = await issueStudentCard(test.db, independent, 'pu');
  expect(test.record()).not.toHaveProperty('schoolSession');
  await expect(redeemStudentCard(test.db, result.token)).resolves.toMatchObject({ maskedId: '•••• 0001' });
});

it('rejects a partial bridge marker instead of treating it as an independent login', async () => {
  const test = setup();
  await expect(issueStudentCard(test.db, { ...account, tronClassGrantId: undefined }, 'pu')).rejects.toThrow('SCHOOL_SIGN_IN_REQUIRED');
  expect(test.tx.set).not.toHaveBeenCalled();
});
