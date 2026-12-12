// @vitest-environment node
import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  assertTronClassSchoolSessionGrant,
  isTronClassSchoolGrantMirrorValid,
  type TronClassSchoolSessionClaims,
} from '@campus/shared/src/tronClassSchoolSessionGrant';
import { schoolSessionAwareVerifier } from './firebaseAdmin';

const NOW = Date.parse('2026-12-08T01:00:00Z');
const OWNER = 'platform:pa_12345678-1234-1234-1234-123456789abc';
const HASH = createHash('sha256').update(OWNER).digest('hex');
const REVISION = 'a'.repeat(32);
const claims = (): TronClassSchoolSessionClaims & Record<string, unknown> => ({
  uid: 'pu-123456789', schoolIdentitySource: 'tronclass', schoolIdentityAuthorityVersion: '2', tronClassOwnerKey: OWNER,
  tronClassGrantId: HASH, bindingRevision: REVISION, schoolId: 'pu', role: 'student',
  campusCardStudentId: '123456789', schoolIdentityExpiresAt: String(NOW + 60_000),
  firebase: { sign_in_provider: 'custom' },
});
const grant = (): Record<string, unknown> => ({
  authorityVersion: '2',
  uid: 'pu-123456789', ownerKey: OWNER, schoolId: 'pu', sourceUserId: 51,
  role: 'student', studentId: '123456789', bindingRevision: REVISION,
  verifiedAt: new Date(NOW - 1000), expiresAt: new Date(NOW + 60_000), state: 'active',
});
const binding = (): Record<string, unknown> => ({
  ownerKey: OWNER, schoolId: 'pu', userId: 51, revision: REVISION, state: 'connected',
  expiresAt: NOW - 1,
});
const reader = (currentGrant: unknown = grant(), currentBinding: unknown = binding()) =>
  vi.fn(async (path: string) => path === `_tronClassSchoolGrants/${HASH}` ? currentGrant
    : path === `_tronClassBindings/${HASH}` ? currentBinding : undefined);

afterEach(() => vi.useRealTimers());

describe('derived school session admission', () => {
  it('accepts verified identity after a coursework cookie expires, with exactly its two private records', async () => {
    const read = reader();
    await expect(assertTronClassSchoolSessionGrant(claims(), read, () => NOW)).resolves.toBeUndefined();
    expect(read.mock.calls.flat()).toEqual([`_tronClassSchoolGrants/${HASH}`, `_tronClassBindings/${HASH}`]);
  });

  it.each([
    ['missing grant', undefined, binding()],
    ['revoked grant after binding retention', { ...grant(), state: 'revoked' }, undefined],
    ['malformed binding', grant(), false],
    ['another user', { ...grant(), uid: 'other' }, binding()],
    ['another owner', { ...grant(), ownerKey: 'firebase:other' }, binding()],
    ['another school', { ...grant(), schoolId: 'other' }, binding()],
    ['another role', { ...grant(), role: 'teacher' }, binding()],
    ['another student', { ...grant(), studentId: '987654321' }, binding()],
    ['revoked grant', { ...grant(), state: 'revoked' }, binding()],
    ['expired grant', { ...grant(), expiresAt: new Date(NOW) }, binding()],
    ['future verification', { ...grant(), verifiedAt: new Date(NOW + 1) }, binding()],
    ['excessive lifetime', { ...grant(), expiresAt: new Date(NOW + 86_400_000) }, binding()],
    ['binding disconnected', grant(), { ...binding(), state: 'disconnected' }],
    ['binding closed', grant(), { ...binding(), state: 'closed' }],
    ['binding owner replaced', grant(), { ...binding(), ownerKey: 'firebase:other' }],
    ['binding source replaced', grant(), { ...binding(), userId: 52 }],
    ['binding revision replaced', grant(), { ...binding(), revision: 'b'.repeat(32) }],
  ])('rejects %s', async (_name, currentGrant, currentBinding) => {
    // Explicit undefined must not trigger the fixture reader defaults.
    const read = vi.fn(async (path: string) => path.startsWith('_tronClassSchoolGrants/') ? currentGrant : currentBinding);
    await expect(assertTronClassSchoolSessionGrant(claims(), read, () => NOW))
      .rejects.toThrow('SCHOOL_SESSION_REAUTH_REQUIRED');
  });

  it('keeps an active grant after expired cookie retention removes its binding', async () => {
    const read = vi.fn(async (path: string) => path.startsWith('_tronClassSchoolGrants/') ? grant() : undefined);
    await expect(assertTronClassSchoolSessionGrant(claims(), read, () => NOW)).resolves.toBeUndefined();
  });

  it.each([
    { schoolIdentitySource: 'unrecognized' }, { tronClassOwnerKey: OWNER },
    { bindingRevision: REVISION }, { schoolIdentityExpiresAt: String(NOW + 1) },
    { ...claims(), schoolIdentitySource: null }, { ...claims(), tronClassGrantId: '../other' },
    { ...claims(), bindingRevision: 'x' }, { ...claims(), campusCardStudentId: undefined },
    { ...claims(), firebase: { sign_in_provider: 'password' } },
    { ...claims(), schoolIdentityExpiresAt: 'Infinity' },
    { ...claims(), schoolIdentityExpiresAt: '9007199254740992' },
  ])('does not fall back to ordinary auth for malformed bridge metadata %#', async (identity) => {
    const read = reader();
    await expect(assertTronClassSchoolSessionGrant(identity, read, () => NOW))
      .rejects.toThrow('SCHOOL_SESSION_REAUTH_REQUIRED');
    expect(read).not.toHaveBeenCalled();
  });

  it('does not extend an old token when its grant is re-verified', async () => {
    const identity = { ...claims(), schoolIdentityExpiresAt: String(NOW) };
    const renewed = { ...grant(), verifiedAt: new Date(NOW - 1), expiresAt: new Date(NOW + 3_600_000) };
    await expect(assertTronClassSchoolSessionGrant(identity, reader(renewed), () => NOW))
      .rejects.toThrow('SCHOOL_SESSION_REAUTH_REQUIRED');
  });

  it('keeps independent school and ordinary Firebase logins free of bridge reads', async () => {
    const read = reader();
    await assertTronClassSchoolSessionGrant({ uid: 'legacy', schoolId: 'pu', role: 'student' }, read, () => NOW);
    expect(read).not.toHaveBeenCalled();
  });

  it.each([undefined, null, '', '1', 2, '3'])('rejects old or invalid signed authority versions without reading grants: %s', async version => {
    const read = reader();
    await expect(assertTronClassSchoolSessionGrant({ ...claims(), schoolIdentityAuthorityVersion: version }, read, () => NOW))
      .rejects.toThrow('SCHOOL_SESSION_REAUTH_REQUIRED');
    expect(read).not.toHaveBeenCalled();
  });

  it.each([undefined, null, '', '1', 2, '3'])('rejects grants and mirrors from an unverified authority generation: %s', async version => {
    const oldGrant = { ...grant(), authorityVersion: version };
    await expect(assertTronClassSchoolSessionGrant(claims(), reader(oldGrant), () => NOW))
      .rejects.toThrow('SCHOOL_SESSION_REAUTH_REQUIRED');
    expect(isTronClassSchoolGrantMirrorValid(claims(), claims().uid, oldGrant, NOW)).toBe(false);
  });

  it('does not treat the authority version marker alone as independent school authentication', async () => {
    const read = reader();
    await expect(assertTronClassSchoolSessionGrant({ uid: 'legacy', schoolIdentityAuthorityVersion: '2' }, read, () => NOW))
      .rejects.toThrow('SCHOOL_SESSION_REAUTH_REQUIRED');
    expect(read).not.toHaveBeenCalled();
  });

  it('accepts a non-student role only without a student-card claim', async () => {
    const identity = { ...claims(), role: 'teacher' };
    delete identity.campusCardStudentId;
    await expect(assertTronClassSchoolSessionGrant(identity, reader({ ...grant(), role: 'teacher', studentId: null }), () => NOW))
      .resolves.toBeUndefined();
    await expect(assertTronClassSchoolSessionGrant({ ...identity, campusCardStudentId: '123456789' }, reader(), () => NOW))
      .rejects.toThrow('SCHOOL_SESSION_REAUTH_REQUIRED');
  });
});

describe('Firebase Admin wrapper and stored presentation scopes', () => {
  it('verifies the real auth boundary before reading a grant and preserves checkRevoked', async () => {
    vi.useFakeTimers().setSystemTime(NOW);
    const verify = vi.fn(async () => claims());
    const read = reader();
    const aware = schoolSessionAwareVerifier(verify, read);
    await expect(aware('signed-token', true)).resolves.toEqual(claims());
    expect(verify).toHaveBeenCalledWith('signed-token', true);
    verify.mockRejectedValueOnce(new Error('auth/revoked'));
    read.mockClear();
    await expect(aware('revoked-token', true)).rejects.toThrow('auth/revoked');
    expect(read).not.toHaveBeenCalled();
  });

  it('rejects a grant hash that is unrelated to the signed owner', async () => {
    const read = reader();
    const aware = schoolSessionAwareVerifier(async () => ({ ...claims(), tronClassGrantId: 'b'.repeat(64) }), read);
    await expect(aware('signed-token')).rejects.toThrow('SCHOOL_SESSION_REAUTH_REQUIRED');
    expect(read).not.toHaveBeenCalled();
  });

  it('checks stored card scopes against only the expected user mirror', () => {
    const scope = { ...claims() };
    delete scope.campusCardStudentId;
    delete scope.firebase;
    expect(isTronClassSchoolGrantMirrorValid(scope, scope.uid, grant(), NOW)).toBe(true);
    expect(isTronClassSchoolGrantMirrorValid(scope, 'another-user', grant(), NOW)).toBe(false);
    expect(isTronClassSchoolGrantMirrorValid(scope, scope.uid, undefined, NOW)).toBe(false);
    expect(isTronClassSchoolGrantMirrorValid(scope, scope.uid, { ...grant(), bindingRevision: 'b'.repeat(32) }, NOW)).toBe(false);
    expect(isTronClassSchoolGrantMirrorValid(scope, scope.uid, grant(), NOW + 60_000)).toBe(false);
  });
});
