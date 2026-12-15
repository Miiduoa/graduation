// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { NuniError } from '@campus/shared/src/nuni';
import type { TronClassBoundSession } from '../../server/tronClassBinding';
import type { TronClassSchoolIdentity } from '../../server/tronClassSchoolIdentity';
import { readPersonalProfile, type PersonalProfileDependencies } from './personalProfileAdapter';
vi.mock('server-only', () => ({}));

const now = Date.parse('2026-12-15T03:00:00Z');
function fixture() {
  const controller = new AbortController();
  const bound: TronClassBoundSession = { schoolId: 'pu', revision: 'a'.repeat(32), account: 's411000001',
    userId: 42, userName: '合成學生', cookies: { session: 'secret-cookie' }, expiresAt: new Date(now + 60000).toISOString() };
  const identity: TronClassSchoolIdentity = { schoolId: 'pu', issuer: 'https://tronclass.pu.edu.tw',
    subject: '42', account: 's411000001', role: 'student', studentId: '411000001', displayName: '合成學生',
    email: 'private@example.invalid', affiliation: { department: '資訊管理學系', grade: '4', className: '四B', program: null },
    updatedCookies: { session: 'rotated-secret' } };
  const grant = { revision: bound.revision, version: 'b'.repeat(32),
    permissions: { readCourseData: true, downloadMaterials: false, prepareHomework: false },
    updatedAt: new Date(now).toISOString() };
  const bindings = { requireBinding: vi.fn(async () => bound), assertCurrent: vi.fn(async () => {}),
    refreshCookies: vi.fn(async () => {}) };
  const grants = { require: vi.fn(async () => grant), assertCurrent: vi.fn(async () => {}) };
  const verify = vi.fn(async () => identity);
  const revalidateAccount = vi.fn(async () => {});
  const dependencies: PersonalProfileDependencies = { bindings, grants, identity: verify, now: () => now };
  const input = { accountId: 'pa_synthetic_alice', schoolId: 'pu', signal: controller.signal, revalidateAccount };
  return { input, dependencies, bindings, grants, verify, revalidateAccount, controller, identity, bound };
}

describe('own verified school profile reader', () => {
  it('reads only the bound account, revalidates and projects no transport secrets', async () => {
    const f = fixture();
    const read = await readPersonalProfile(f.input, f.dependencies);
    expect(read).toMatchObject({ status: 'ready', fields: { name: '合成學生', studentId: '411000001',
      department: '資訊管理學系', yearLevel: '4', className: '四B', program: null } });
    expect(f.grants.require).toHaveBeenCalledWith('platform:pa_synthetic_alice', 'readCourseData');
    expect(f.bindings.requireBinding).toHaveBeenCalledWith('platform:pa_synthetic_alice', f.bound.revision);
    expect(f.revalidateAccount).toHaveBeenCalledTimes(2);
    expect(f.bindings.refreshCookies).toHaveBeenCalledWith('platform:pa_synthetic_alice', f.bound, f.identity.updatedCookies);
    const serialized = JSON.stringify(read);
    expect(serialized).not.toMatch(/secret|cookies|private@example|s411000001|subject|pa_synthetic/);
  });
  it('cannot query another school with the Providence reader', async () => {
    const f = fixture();
    expect(await readPersonalProfile({ ...f.input, schoolId: 'nthu' }, f.dependencies))
      .toMatchObject({ status: 'unavailable', reason: 'unsupported_school' });
    expect(f.grants.require).not.toHaveBeenCalled();
    expect(f.verify).not.toHaveBeenCalled();
  });
  it('requires a read grant before touching the school profile', async () => {
    const f = fixture();
    f.grants.require.mockRejectedValue(new NuniError(403, 'TRONCLASS_AGENT_PERMISSION_REQUIRED'));
    expect(await readPersonalProfile(f.input, f.dependencies)).toMatchObject({ reason: 'permission_required' });
    expect(f.verify).not.toHaveBeenCalled();
  });
  it('discards a result if permission is withdrawn during the read', async () => {
    const f = fixture();
    f.grants.assertCurrent.mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new NuniError(403, 'TRONCLASS_AGENT_PERMISSION_CHANGED'));
    expect(await readPersonalProfile(f.input, f.dependencies)).toMatchObject({ status: 'unavailable', reason: 'permission_required' });
    expect(f.bindings.refreshCookies).not.toHaveBeenCalled();
  });
  it.each(['subject', 'account', 'issuer', 'schoolId'] as const)('rejects mismatched identity %s', async field => {
    const f = fixture();
    f.verify.mockResolvedValue({ ...f.identity, [field]: 'wrong' });
    await expect(readPersonalProfile(f.input, f.dependencies)).rejects.toMatchObject({ code: 'FORBIDDEN_SCOPE' });
    expect(f.bindings.refreshCookies).not.toHaveBeenCalled();
  });
  it('discards a result when the platform session changed', async () => {
    const f = fixture();
    f.revalidateAccount.mockResolvedValueOnce(undefined).mockRejectedValueOnce(new NuniError(409, 'SESSION_CHANGED'));
    await expect(readPersonalProfile(f.input, f.dependencies)).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
    expect(f.bindings.refreshCookies).not.toHaveBeenCalled();
  });
  it('aborts without returning a school response after cancellation', async () => {
    const f = fixture();
    f.verify.mockImplementation(async () => { f.controller.abort(); return f.identity; });
    await expect(readPersonalProfile(f.input, f.dependencies)).rejects.toMatchObject({ name: 'AbortError' });
    expect(f.bindings.refreshCookies).not.toHaveBeenCalled();
  });
  it('does not infer missing fields or student numbers from a teacher account', async () => {
    const f = fixture();
    f.verify.mockResolvedValue({ ...f.identity, role: 'teacher', affiliation: undefined });
    expect(await readPersonalProfile(f.input, f.dependencies)).toMatchObject({ fields: {
      studentId: null, department: null, yearLevel: null, className: null, role: 'teacher' } });
  });
  it('refuses an invalid account before invoking the bindings', async () => {
    const f = fixture();
    await expect(readPersonalProfile({ ...f.input, accountId: 'someone/else' }, f.dependencies))
      .rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(f.bindings.requireBinding).not.toHaveBeenCalled();
  });
});
