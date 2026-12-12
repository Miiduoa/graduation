import { beforeEach, expect, it, vi } from 'vitest';
import { loadAnalytics, saveGrade, verifyGrade, reportKeys, semesters, type Grade } from './data';
const f = vi.hoisted(() => ({
  docs: new Map<string, Record<string, unknown>>(),
  lists: new Map<string, unknown[]>(),
  failure: new Set<string>(),
  user: 'alice',
  write: vi.fn(),
  table: vi.fn(),
  official: vi.fn(),
  imports: vi.fn(),
  read: vi.fn(),
}));
vi.mock('@/lib/firebase', () => ({
  getDb: () => '',
  getAuth: () => ({ currentUser: { uid: f.user, isAnonymous: false } }),
}));
vi.mock('@/lib/academicClient', () => ({
  loadAcademicRecords: (...args: unknown[]) => f.official(...args),
}));
vi.mock('@/lib/timetable/store', () => ({
  loadPersonalTimetable: (...args: unknown[]) => f.table(...args),
}));
vi.mock('@/lib/personalImports', () => ({
  readPersonalImports: (...args: unknown[]) => f.imports(...args),
}));
vi.mock('firebase/firestore', () => {
  const path = (...p: string[]) => p.filter(Boolean).join('/');
  const doc = (ref: string) => ({
    ref,
    id: ref.split('/').at(-1),
    exists: () => f.docs.has(ref),
    data: () => f.docs.get(ref),
  });
  return {
    collection: path,
    doc: path,
    query: (r: string) => r,
    limit: () => null,
    orderBy: () => null,
    serverTimestamp: () => 0,
    getDocsFromServer: async (r: string) => {
      f.read(r);
      if (f.failure.has(r)) throw Error('offline');
      const rows =
        f.lists.get(r) ??
        [...f.docs.keys()]
          .filter((k) => k.startsWith(r + '/') && !k.slice(r.length + 1).includes('/'))
          .map(doc);
      return { size: rows.length, docs: rows };
    },
    getDocFromServer: async (r: string) => {
      f.read(r);
      if (f.failure.has(r)) throw Error('offline');
      return doc(r);
    },
    runTransaction: async (_: unknown, call: (tx: unknown) => unknown) =>
      call({
        get: async (r: string) => doc(r),
        set: (r: string, v: Record<string, unknown>) => {
          f.write(r, v);
          f.docs.set(r, v);
        },
      }),
  };
});
const scope = { uid: 'alice', owner: 'school:alice', schoolId: 'pu' },
  now = new Date('2026-12-12T12:00:00+08:00');
const grade: Grade = { id: 'db', name: '資料庫', grade: 88, credits: 3, semester: '115-1' };
const gpath = 'users/alice/schools/pu/grades';
const dto = (g: Grade) => ({
  courseName: g.name,
  grade: g.grade,
  credits: g.credits,
  semester: g.semester,
  schoolId: 'pu',
});
beforeEach(() => {
  f.docs.clear();
  f.lists.clear();
  f.failure.clear();
  f.write.mockClear();
  f.read.mockClear();
  f.user = 'alice';
  f.official.mockResolvedValue({
    ownerUid: 'alice',
    schoolId: 'pu',
    records: { semester: '1151', courses: [] },
  });
  f.table.mockResolvedValue({ meta: {}, courses: [] });
  f.imports.mockReturnValue([]);
});
it('uses the Taipei week crossing a year and January belongs to the preceding academic year', () => {
  expect(reportKeys(new Date('2027-01-03T23:30:00+08:00'))).toEqual([
    '2026-12-28_2027-01-03',
    '2026-W53',
  ]);
  expect(semesters(new Date('2027-01-31T23:59:00+08:00'))).toEqual([
    '115-1',
    '114-2',
    '114-1',
    '113-2',
  ]);
  expect(semesters(new Date('2027-02-01T00:00:00+08:00'))[0]).toBe('115-2');
});
it('does not read another campus or the unscoped legacy grades and retains explicit failure', async () => {
  f.docs.set('users/alice/grades/db', dto(grade));
  f.docs.set('users/alice/schools/other/grades/db', dto(grade));
  f.failure.add('users/alice/groups');
  expect(await loadAnalytics(scope, () => true, now)).toEqual({
    grades: [],
    submissions: null,
    weekly: false,
    courses: [],
  });
  expect(
    f.read.mock.calls
      .flat()
      .every((s) => !s.includes('/other/') && !s.startsWith('users/alice/grades')),
  ).toBe(true);
});
it('only shows legacy report identifiers and reads verified statistics from this week', async () => {
  const path = 'users/alice/schools/pu/weeklyReports/' + reportKeys(now)[0];
  const report = {
    weekId: reportKeys(now)[0],
    schoolId: 'pu',
    summary: '學習摘要',
    stats: { newAchievements: 0, totalSubmissions: 0, onTimeRate: null },
  };
  f.docs.set(path, report);
  expect((await loadAnalytics(scope, () => true, now)).weekly).toEqual({
    week: report.weekId,
    unverified: true,
  });
  f.docs.set(path, { ...report, schoolScopeVersion: 1 });
  expect((await loadAnalytics(scope, () => true, now)).weekly).toEqual({
    week: report.weekId,
    summary: '學習摘要',
    achievements: 0,
    submissions: 0,
    rate: null,
  });
});
it('confirms the parent school before reading a submission and treats missing due dates as unknown', async () => {
  for (const [id, schoolId] of [
    ['a', 'pu'],
    ['b', 'other'],
  ]) {
    f.docs.set('users/alice/groups/' + id, { type: 'course', status: 'active' });
    f.docs.set('groups/' + id, { schoolId });
    f.docs.set(`groups/${id}/assignments/t`, { title: id });
    f.docs.set(`groups/${id}/assignments/t/submissions/alice`, {
      userId: 'alice',
      submittedAt: now,
      gradePublished: false,
      gradeScore: 99,
    });
  }
  const result = await loadAnalytics(scope, () => true, now);
  expect(result.submissions).toEqual([
    { id: 'a/t', title: 'a', at: +now, late: null, score: null },
  ]);
  expect(f.read.mock.calls.flat()).not.toContain('groups/b/assignments');
});
it('withholds submissions if the student ID conflicts with the document owner', async () => {
  f.docs.set('users/alice/groups/a', { type: 'course', status: 'active' });
  f.docs.set('groups/a', { schoolId: 'pu' });
  f.docs.set('groups/a/assignments/t', { title: 'Assignment' });
  f.docs.set('groups/a/assignments/t/submissions/alice', {
    userId: 'alice',
    studentId: 'bob',
    submittedAt: now,
    gradePublished: true,
    gradeScore: 99,
  });
  expect((await loadAnalytics(scope, () => true, now)).submissions).toBeNull();
});
it('preserves partial diagnostics when the group school is unverifiable', async () => {
  f.docs.set('users/alice/groups/a', { type: 'course', status: 'active' });
  f.docs.set('groups/a', {});
  expect((await loadAnalytics(scope, () => true, now)).submissions).toBe(null);
});
it('keeps unknown credits unknown and does not include past imported terms', async () => {
  f.table.mockResolvedValue({ meta: {}, courses: [{ id: 'manual', name: '手動課程' }] });
  f.imports.mockReturnValue([
    {
      id: 'current',
      title: '匯入課程',
      kind: 'timetable',
      schoolId: 'pu',
      academicYear: '115',
      semester: '1',
      credits: 3,
    },
    {
      id: 'old',
      title: '舊課程',
      kind: 'timetable',
      schoolId: 'pu',
      academicYear: '114',
      semester: '2',
      credits: 6,
    },
  ]);
  expect((await loadAnalytics(scope, () => true, now)).courses).toEqual([
    { id: 'manual', name: '手動課程', credits: null },
    { id: 'import:current', name: '匯入課程', credits: 3 },
  ]);
});
it('will not overwrite a race with another semester, and confirms a consented update by server and analysis rereads', async () => {
  const old = { ...grade, semester: '114-2', grade: 72 };
  f.docs.set(gpath + '/db', dto(old));
  expect(await saveGrade(scope, grade, undefined, () => true)).toEqual({
    kind: 'conflict',
    existing: old,
  });
  expect(f.write).not.toHaveBeenCalled();
  expect(await saveGrade(scope, grade, old, () => true)).toEqual({ kind: 'confirmed' });
  expect(f.write).toHaveBeenCalledTimes(1);
  expect(await saveGrade(scope, grade, old, () => true)).toEqual({ kind: 'confirmed' });
  expect(f.write).toHaveBeenCalledTimes(1);
});
it('distinguishes mismatching analysis, uncertain receipt and wrong account without retrying a write', async () => {
  f.docs.set(gpath + '/db', dto(grade));
  f.lists.set(gpath, []);
  expect(await verifyGrade(scope, grade, () => true)).toEqual({ kind: 'mismatch' });
  f.failure.add(gpath + '/db');
  expect(await verifyGrade(scope, grade, () => true)).toEqual({ kind: 'unconfirmed' });
  f.user = 'other';
  expect(await saveGrade(scope, grade, undefined, () => true)).toEqual({ kind: 'failed' });
  expect(f.write).not.toHaveBeenCalled();
});

it('merges current school courses without double counting weekly meetings and preserves personal records when the official read fails', async () => {
  f.table.mockResolvedValue({ meta: {}, courses: [{ id: 'a', name: '資料庫' }] });
  const course = { name: '資料庫', code: 'D100', semester: '1151', credits: 3, id: 'time1' };
  f.official.mockResolvedValue({
    ownerUid: 'alice',
    schoolId: 'pu',
    records: { semester: '1151', courses: [course, { ...course, id: 'time2' }] },
  });
  expect((await loadAnalytics(scope, () => true, now)).courses).toEqual([
    { id: 'a', name: '資料庫', credits: 3 },
  ]);
  f.official.mockRejectedValue(Error('offline'));
  expect(await loadAnalytics(scope, () => true, now)).toMatchObject({
    courseSourcesIncomplete: true,
    courses: [{ id: 'a', name: '資料庫', credits: null }],
  });
});
