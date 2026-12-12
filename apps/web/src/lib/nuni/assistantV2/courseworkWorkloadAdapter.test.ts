// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { createAdapter } from './adapter';

const workspaceId = 'cw_11111111-1111-4111-8111-111111111111';
const receipt = () => ({ workspaceId, memberRole: 'student', membershipActive: true, status: 'reviewed',
  course: { workspaceId, schoolId: 'pu', id: 'ccd_11111111-1111-4111-8111-111111111111', version: 1,
    verification: 'administrator-reviewed', academicYear: '115', semester: '1', courseCode: 'CS301',
    teacher: '老師', className: '三甲', title: '本校已核對課程' } });
const source = () => createAdapter({ sessionHandle: 'fixture-session', expiresAt: Date.now() + 1000 },
  'pu', new AbortController().signal);
afterEach(() => { vi.unstubAllGlobals(); });

it('uses the scoped transactional membership endpoint without fetching a truncated global course list', async () => {
  const fetcher = vi.fn(async (url: string, init: RequestInit) => {
    expect(new URL(url).pathname).toBe('/v1/auth/platform/course-access/workspace-course');
    expect(init.headers).toMatchObject({ Authorization: 'Platform fixture-session' });
    expect(init.cache).toBe('no-store');
    expect(init.redirect).toBe('error');
    expect(JSON.parse(String(init.body))).toEqual({ workspaceId, schoolId: 'pu' });
    return Response.json(receipt());
  });
  vi.stubGlobal('fetch', fetcher);
  const instance = source();
  expect(await instance.adapter.workloadCourse!(workspaceId)).toEqual({ id: workspaceId, title: '本校已核對課程' });
  expect(instance.apiCalls()).toBe(1);
  expect(fetcher).toHaveBeenCalledOnce();
});

it.each(['unreviewed', 'teacher'])('does not promote %s access to student coursework', async mode => {
  const row = receipt();
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(mode === 'unreviewed'
    ? { ...row, status: 'unreviewed', course: null } : { ...row, memberRole: 'owner-teacher' })));
  expect(await source().adapter.workloadCourse!(workspaceId)).toBeNull();
});

it.each(['school', 'workspace', 'membership', 'role'])('rejects a mismatched %s receipt', async field => {
  const row = receipt();
  if (field === 'school') row.course.schoolId = 'other-school';
  if (field === 'workspace') row.course.workspaceId = 'cw_22222222-2222-4222-8222-222222222222';
  if (field === 'membership') row.membershipActive = false;
  if (field === 'role') row.memberRole = 'co-teacher';
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(row)));
  await expect(source().adapter.workloadCourse!(workspaceId)).rejects.toThrow();
});

it('does not hide revoked or archived memberships returned as 404 by the source', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ error: 'NOT_FOUND' }, { status: 404 })));
  await expect(source().adapter.workloadCourse!(workspaceId)).rejects.toMatchObject({ status: 404 });
});
