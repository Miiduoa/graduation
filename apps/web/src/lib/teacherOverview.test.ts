import { beforeEach, expect, it, vi } from 'vitest';
import { getDocFromServer, getDocsFromServer } from 'firebase/firestore';
import { loadTeacherOverview } from './teacherOverview';

const identity = vi.hoisted(() => ({ uid: 'teacher', configured: true }));
vi.mock('./firebase', () => ({ getDb: () => ({}), getAuth: () => ({ currentUser: { uid: identity.uid } }),
  isFirebaseConfigured: () => identity.configured }));
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...parts: string[]) => parts.join('/'),
  collection: (_db: unknown, ...parts: string[]) => parts.join('/'),
  query: (path: string, ...constraints: unknown[]) => ({ path, constraints }),
  limit: (value: number) => ({ limit: value }), where: (...value: unknown[]) => ({ where: value }),
  getDocFromServer: vi.fn(), getDocsFromServer: vi.fn(), onSnapshot: vi.fn(),
}));
const scope = { uid: 'teacher', schoolId: 'pu' };
const snapshot = (data: Record<string, unknown> | null) => ({ exists: () => data !== null, data: () => data });
const entry = (id: string, data: Record<string, unknown>) => ({ id, data: () => data });
let documents: Record<string, Record<string, unknown> | null>;
let collections: Record<string, ReturnType<typeof entry>[]>;
beforeEach(() => {
  vi.clearAllMocks(); identity.uid = 'teacher'; identity.configured = true;
  documents = { 'schools/pu/members/teacher': { status: 'active' },
    'groups/course-a': { name: '資料庫管理', schoolId: 'pu', type: 'course' },
    'groups/course-a/members/teacher': { role: 'instructor', status: 'active' } };
  collections = { 'users/teacher/groups': [entry('course-a', { type: 'course', name: '不可採用的摘要名稱', role: 'student' })],
    'groups/course-a/assignments': [entry('work-a', { title: '正規化練習', dueAt: '2026-12-14T10:00:00Z' })] };
  vi.mocked(getDocFromServer).mockImplementation(async path => snapshot(documents[String(path)] ?? null) as never);
  vi.mocked(getDocsFromServer).mockImplementation(async query => ({ docs: collections[(query as unknown as { path: string }).path] ?? [] }) as never);
});
it('uses membership summaries only to discover courses, and reads exact current server roles before and after content', async () => {
  const result = await loadTeacherOverview(scope);
  expect(result).toMatchObject({ partial: false, courses: [{ name: '資料庫管理', role: 'instructor', canStartAttendance: true,
    assignments: [{ id: 'work-a', pending: 0, dueAt: '2026-12-14T10:00:00.000Z' }] }] });
  expect(getDocFromServer).toHaveBeenCalledWith('groups/course-a/members/teacher');
  expect(vi.mocked(getDocFromServer).mock.calls.filter(([path]) => String(path) === 'groups/course-a/members/teacher')).toHaveLength(2);
});
it('rejects a forged discovery role before reading protected assignments or sessions', async () => {
  collections['users/teacher/groups'] = [entry('course-a', { type: 'course', role: 'owner' })];
  documents['groups/course-a/members/teacher'] = { role: 'student', status: 'active' };
  expect(await loadTeacherOverview(scope)).toEqual({ courses: [], partial: true });
  expect(getDocsFromServer).toHaveBeenCalledTimes(1);
});
it.each(['owner', 'instructor', 'admin', 'moderator'])('shows %s attendance according to the freshly authorized role', async role => {
  documents['groups/course-a/members/teacher'] = { role, status: 'active' };
  const result = await loadTeacherOverview(scope);
  expect(result.courses[0].canStartAttendance).toBe(['owner', 'instructor'].includes(role));
});
it('counts only valid exact-user submitted records, and never counts published zero grades as pending', async () => {
  collections['groups/course-a/assignments/work-a/submissions'] = [
    entry('pending', { userId: 'pending', submittedAt: '2026-12-12T01:00:00Z' }),
    entry('zero', { userId: 'zero', submittedAt: '2026-12-12T01:00:00Z', gradePublished: true, gradeScore: 0 }),
    entry('feedback', { userId: 'feedback', submittedAt: '2026-12-12T01:00:00Z', gradePublished: true }),
    entry('saved-grade', { userId: 'saved-grade', submittedAt: '2026-12-12T01:00:00Z', gradePublished: false, gradeScore: 50 }),
    entry('wrong-user', { userId: 'different', submittedAt: '2026-12-12T01:00:00Z' }),
    entry('draft', { userId: 'draft' }), entry('invalid', { userId: 'invalid', submittedAt: 'yesterday' }),
    entry('invalid-day', { userId: 'invalid-day', submittedAt: '2026-02-30T01:00:00Z' }),
    entry('naive-time', { userId: 'naive-time', submittedAt: '2026-12-12T01:00:00' }),
    entry('broken-date', { userId: 'broken-date', submittedAt: { toDate() { throw Error('broken'); } } }),
  ];
  expect((await loadTeacherOverview(scope)).courses[0].assignments[0].pending).toBe(2);
});
it('selects schema v2 active sessions and retains their exact document identity', async () => {
  collections['groups/course-a/attendanceSessions'] = [
    entry('live-a', { schemaVersion: 2, active: true, startedAt: '2026-12-12T01:00:00Z', attendeeCount: 0 }),
    entry('wrong-id', { schemaVersion: 2, active: true, sessionId: 'other' }),
    entry('wrong-group', { schemaVersion: 2, active: true, groupId: 'course-b' }),
    entry('legacy', { schemaVersion: 1, active: true }), entry('ended', { schemaVersion: 2, active: false }),
  ];
  expect((await loadTeacherOverview(scope)).courses[0].sessions).toEqual([{ id: 'live-a', startedAt: '2026-12-12T01:00:00.000Z', attendeeCount: 0 }]);
  expect(getDocsFromServer).toHaveBeenCalledWith({ path: 'groups/course-a/attendanceSessions', constraints: [
    { where: ['schemaVersion', '==', 2] }, { where: ['active', '==', true] }, { limit: 11 }] });
});
it.each(['removed', 'moderator'])('discards a course whose role changes to %s during the read', async role => {
  vi.mocked(getDocsFromServer).mockImplementation(async query => {
    const path = (query as unknown as { path: string }).path;
    if (path.endsWith('/submissions')) documents['groups/course-a/members/teacher'] = { role, status: 'active' };
    return { docs: collections[path] ?? [] } as never;
  });
  expect(await loadTeacherOverview(scope)).toEqual({ courses: [], partial: true });
});
it('rejects late scope changes and network failures instead of showing false empty totals', async () => {
  let active = true;
  vi.mocked(getDocsFromServer).mockImplementationOnce(async () => { active = false; return { docs: [] } as never; });
  await expect(loadTeacherOverview(scope, () => active)).rejects.toThrow('登入');
  active = true;
  vi.mocked(getDocsFromServer).mockRejectedValueOnce(new Error('offline'));
  await expect(loadTeacherOverview(scope)).rejects.toThrow('offline');
});
it.each(['cw_platform', 'other-account'])('never reads private Firebase data for %s', async uid => {
  await expect(loadTeacherOverview({ ...scope, uid })).rejects.toThrow();
  expect(getDocFromServer).not.toHaveBeenCalled(); expect(getDocsFromServer).not.toHaveBeenCalled();
});
it('bounds membership discovery and course reads, and marks overflow as partial', async () => {
  collections['users/teacher/groups'] = Array.from({ length: 101 }, (_, i) => entry(`course-${i}`, { type: 'course' }));
  for (let i = 0; i < 101; i++) {
    documents[`groups/course-${i}`] = { name: `課程 ${i}`, schoolId: 'pu', type: 'course' };
    documents[`groups/course-${i}/members/teacher`] = { role: 'instructor', status: 'active' };
  }
  const result = await loadTeacherOverview(scope);
  expect(result.partial).toBe(true); expect(result.courses).toHaveLength(24);
  expect(getDocsFromServer).toHaveBeenCalledWith({ path: 'users/teacher/groups', constraints: [{ limit: 101 }] });
  expect(vi.mocked(getDocFromServer).mock.calls.some(([path]) => String(path).startsWith('groups/course-24'))).toBe(false);
});
it('caps assignment, submission and session reads with one sentinel per collection', async () => {
  collections['groups/course-a/assignments'] = Array.from({ length: 21 }, (_, i) => entry(`work-${i}`, { title: `作業 ${i}` }));
  collections['groups/course-a/attendanceSessions'] = Array.from({ length: 11 }, (_, i) => entry(`live-${i}`, { schemaVersion: 2, active: true }));
  for (let i = 0; i < 21; i++) collections[`groups/course-a/assignments/work-${i}/submissions`] = Array.from({ length: 201 }, (_, j) =>
    entry(`student-${j}`, { userId: `student-${j}`, submittedAt: '2026-12-12T01:00:00Z' }));
  const result = await loadTeacherOverview(scope);
  expect(result.partial).toBe(true);
  expect(result.courses[0].assignments).toHaveLength(20);
  expect(result.courses[0].assignments.every(work => work.pending === 200 && work.partial)).toBe(true);
  expect(result.courses[0].sessions).toHaveLength(10);
  const reads = vi.mocked(getDocsFromServer).mock.calls.map(([query]) => query as unknown as { path: string; constraints: unknown[] });
  expect(reads.find(read => read.path.endsWith('/assignments'))?.constraints).toEqual([{ limit: 21 }]);
  expect(reads.filter(read => read.path.endsWith('/submissions'))).toHaveLength(20);
  expect(reads.filter(read => read.path.endsWith('/submissions')).every(read => JSON.stringify(read.constraints) === '[{"limit":201}]')).toBe(true);
});
