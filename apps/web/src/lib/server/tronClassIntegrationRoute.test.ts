// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NuniError } from '@campus/shared/src/nuni';
import { LMS_FIXTURE_COURSE } from './fixtures/tronclass-lms-readonly';
import { handleTronClassIntegration, type TronClassRouteDependencies } from './tronClassIntegrationRoute';
import type { LmsReadonlySource } from './tronClassLmsSource';
import { TRONCLASS_MAX_FILE_BYTES } from './tronClassSubmission';

vi.mock('./tronClassIntegrationSource', () => ({ createTronClassIntegrationReader: vi.fn(), createTronClassCourseIndexReader: vi.fn(), createTronClassExamReader: vi.fn(), createTronClassCourseGradesReader: vi.fn() }));
vi.mock('./tronClassSubmission', async (importOriginal) => ({
  ...await importOriginal<typeof import('./tronClassSubmission')>(),
  getDefaultTronClassSubmissionService: vi.fn(),
}));

const revision = 'a'.repeat(32);
const operationId = 'operation-1234567890';
const fileId = 'attachment-1234567890';
const ownerKey = 'platform:pa_00000000-0000-4000-8000-000000000001';
const disconnected = { schoolId: 'pu', connected: false, revision: null, account: null, userName: null, expiresAt: null };

function setup({ attachmentWritesEnabled = false } = {}) {
  const bindings = {
    getStatus: vi.fn().mockResolvedValue(disconnected),
    connect: vi.fn().mockResolvedValue({ ...disconnected, connected: true, revision, account: '410000001' }),
    disconnect: vi.fn().mockResolvedValue({ ...disconnected, revision }),
    requireBinding: vi.fn(), assertCurrent: vi.fn().mockResolvedValue(undefined),
  };
  const submissions = {
    assertAttachmentWritesEnabled: vi.fn(() => {
      if (!attachmentWritesEnabled) throw new NuniError(503, 'TRONCLASS_WRITES_DISABLED');
    }),
    prepare: vi.fn(), upload: vi.fn(), submit: vi.fn(), reconcile: vi.fn(), cancelPreparation: vi.fn(), recoverOperationId: vi.fn(),
  };
  const authenticate = vi.fn().mockResolvedValue({ ownerKey, provider: 'platform' });
  const read = vi.fn().mockResolvedValue({ revision, fetchedAt: '2026-11-13T00:00:00.000Z', courses: [], homework: [], errors: [], partial: false });
  const courses = vi.fn().mockResolvedValue({ kind: 'course-index', revision, fetchedAt: '2026-11-18T00:00:00.000Z', courses: [], errors: [], partial: false });
  const exams = vi.fn().mockResolvedValue({ kind: 'course-exams', revision, fetchedAt: '2026-12-06T00:00:00.000Z', courseId: 101, exams: [], partial: false });
  const courseGrades = vi.fn().mockResolvedValue({ source: 'tronclass', schoolId: 'pu', courseId: 101, revision,
    fetchedAt: '2026-12-06T00:00:00.000Z', totalScore: { state: 'published', score: 0 }, rawScore: { state: 'unpublished', score: null } });
  const getSubmissions = vi.fn().mockResolvedValue(submissions);
  const dependencies = { bindings, authenticate, read, courses, exams, courseGrades, submissions: getSubmissions, rateLimit: vi.fn() } as unknown as TronClassRouteDependencies;
  const request = (input: unknown, headers: Record<string, string> = {}) => handleTronClassIntegration(new NextRequest('https://nuni.tw/api/tronclass', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://nuni.tw', ...headers }, body: JSON.stringify(input),
  }), dependencies);
  return { request, dependencies, authenticate, bindings, submissions, getSubmissions, read, courses, exams, courseGrades };
}

async function setupSourceRead() {
  const state = setup();
  const { createTronClassIntegrationReader, createTronClassCourseIndexReader } =
    await vi.importActual<typeof import('./tronClassIntegrationSource')>('./tronClassIntegrationSource');
  const binding = { schoolId: 'pu' as const, revision, account: 'synthetic-student', userId: 12,
    userName: '合成學生', cookies: { session: 'synthetic-session-fixture' }, expiresAt: '2099-01-01T00:00:00.000Z' };
  let current: typeof binding | null = binding;
  state.bindings.requireBinding.mockImplementation(async () => {
    if (!current) throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
    return current;
  });
  state.bindings.assertCurrent.mockImplementation(async (_owner: string, expected: string, userId?: number) => {
    if (!current || expected !== current.revision || (userId !== undefined && userId !== current.userId)) {
      throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
    }
  });
  const source = {
    fetchCourses: vi.fn().mockImplementation(async (_cookies, options) => options.status === 'ongoing'
      ? [{ ...LMS_FIXTURE_COURSE, id: 101, name: 'private-course-fixture', role: 'student', classroom_schedule: '星期三下午', teachers: [] }] : []),
    fetchHomeworkPage: vi.fn().mockResolvedValue({ ok: true, value: { homework_activities: [
      { id: 201, course_id: 101, title: 'private-homework-fixture', submitted: false, deadline: '2099-01-01T00:00:00Z' },
    ], total: 1 } }),
    fetchActivities: vi.fn().mockResolvedValue({ ok: true, value: [] }),
    fetchCourseAnnouncements: vi.fn().mockResolvedValue({ ok: true, value: [] }),
    fetchSiteAnnouncements: vi.fn().mockResolvedValue({ ok: true, value: [] }),
  } satisfies LmsReadonlySource;
  const readers = { bindings: state.bindings, source, now: () => Date.parse('2026-12-11T00:00:00.000Z') };
  state.dependencies.read = createTronClassIntegrationReader(readers);
  state.dependencies.courses = createTronClassCourseIndexReader(readers);
  return { ...state, source, changeBinding: (change: 'disconnect' | 'rebind') => {
    current = change === 'disconnect' ? null : { ...binding, revision: 'b'.repeat(32), userId: 34 };
  } };
}

beforeEach(() => vi.stubEnv('TRONCLASS_INTEGRATION_ENABLED', 'true'));
afterEach(() => vi.unstubAllEnvs());

it.each(['sync', 'courses'])('preserves legacy %s responses and explicitly negotiates course context v1', async action => {
  const { request, bindings } = await setupSourceRead();
  const legacy = await request({ action });
  expect(legacy.status).toBe(200);
  const legacyBody = await legacy.json();
  expect(legacyBody.courses[0]).not.toHaveProperty('courseRole');
  expect(legacyBody.courses[0]).not.toHaveProperty('schedule');
  expect(legacyBody.courses[0]).not.toHaveProperty('studentAuthorized');
  expect(bindings.assertCurrent).toHaveBeenLastCalledWith(ownerKey, revision);
  const current = await request({ action, courseContextVersion: 1 });
  expect(current.status).toBe(200);
  const currentBody = await current.json();
  expect(currentBody).toEqual({ ...legacyBody,
    courses: [{ ...legacyBody.courses[0], courseRole: 'student', schedule: '星期三下午', studentAuthorized: true }] });
  expect(bindings.assertCurrent).toHaveBeenLastCalledWith(ownerKey, revision);
});

it('refreshes coursework membership and feeds without a background timetable read', async () => {
  const { request, source } = await setupSourceRead();
  source.fetchCourses.mockImplementation(async (_cookies, options) => {
    if (options.includeSchedule) throw new Error('Timetable is read only during its explicit sync');
    return options.status === 'ongoing'
      ? [{ ...LMS_FIXTURE_COURSE, id: 101, name: 'private-course-fixture', role: 'student', teachers: [] }] : [];
  });
  const response = await request({ action: 'sync', revision, overviewContents: true,
    courseContextVersion: 1, scheduleContextVersion: 1 });
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result.partial).toBe(false);
  expect(result.homework).toHaveLength(1);
  expect(source.fetchCourses.mock.calls.map(([, options]) => options)).toEqual([
    { userId: 12, status: 'ongoing' }, { userId: 12, status: 'upcoming' },
  ]);
  expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(1);
  expect(source.fetchCourseAnnouncements).toHaveBeenCalledTimes(1);
  expect(source.fetchSiteAnnouncements).toHaveBeenCalledTimes(1);
  expect(source.fetchActivities).toHaveBeenCalledTimes(2);
});

it('keeps dated timetable enrichment in the explicit versioned course-index sync', async () => {
  const { request, source } = await setupSourceRead();
  const datedMeetings = [{ date: '2026-12-14', startTime: '09:25', endTime: '11:15' }];
  const scheduleWindow = { startDate: '2026-12-14', endDate: '2026-12-27' };
  source.fetchCourses.mockImplementation(async (_cookies, options) => options.status === 'ongoing'
    ? [{ ...LMS_FIXTURE_COURSE, id: 101, name: 'private-course-fixture', role: 'student', teachers: [],
      ...(options.includeSchedule ? { datedMeetings, scheduleWindow } : {}) }] : []);
  const response = await request({ action: 'courses', revision, includeSchedule: true,
    courseContextVersion: 1, scheduleContextVersion: 1 });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ kind: 'course-index', revision, partial: false,
    courses: [{ id: 101, datedMeetings, scheduleWindow }] });
  expect(source.fetchCourses.mock.calls.map(([, options]) => options)).toEqual([
    { userId: 12, status: 'ongoing', includeSchedule: true },
    { userId: 12, status: 'upcoming', includeSchedule: true },
  ]);
  expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
  expect(source.fetchActivities).not.toHaveBeenCalled();
  expect(source.fetchCourseAnnouncements).not.toHaveBeenCalled();
});

it.each((['sync', 'courses'] as const).flatMap(action =>
  (['disconnect', 'rebind'] as const).flatMap(change =>
    [undefined, 1].map(version => ({ action, change, version })))),
)('discards $action after $change during final platform authentication (context $version)', async ({ action, change, version }) => {
  const { request, authenticate, bindings, source, changeBinding } = await setupSourceRead();
  let checksBeforeAuthentication = 0;
  authenticate.mockResolvedValueOnce({ ownerKey, provider: 'platform' })
    .mockImplementationOnce(async () => {
      checksBeforeAuthentication = bindings.assertCurrent.mock.calls.length;
      changeBinding(change);
      return { ownerKey, provider: 'platform' };
    });
  // Unscoped reads must fence the actual result's revision, not an input field.
  const result = await request({ action, courseContextVersion: version });
  expect(source.fetchCourses).toHaveBeenCalledTimes(2);
  expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(action === 'sync' ? 1 : 0);
  expect(checksBeforeAuthentication).toBeGreaterThan(0);
  expect(authenticate).toHaveBeenCalledTimes(2);
  expect(bindings.assertCurrent).toHaveBeenCalledTimes(checksBeforeAuthentication + 1);
  expect(bindings.assertCurrent).toHaveBeenLastCalledWith(ownerKey, revision);
  expect(result.status).toBe(409);
  const body = await result.json();
  expect(body).toMatchObject({ error: 'TRONCLASS_BINDING_CHANGED' });
  expect(JSON.stringify(body)).not.toMatch(/private-course-fixture|private-homework-fixture/);
});

it.each([0, 2, '1', null, true])('keeps unsupported course context version %j on the legacy contract without inventing roles', async version => {
  const { request, read, courses } = setup();
  read.mockResolvedValue({ revision, fetchedAt: '2026-11-13T00:00:00.000Z',
    courses: [{ id: 101, courseRole: 'student' }], homework: [], errors: [], partial: false });
  courses.mockResolvedValue({ kind: 'course-index', revision, fetchedAt: '2026-11-18T00:00:00.000Z',
    courses: [{ id: 101, courseRole: 'student' }], errors: [], partial: false });
  for (const action of ['sync', 'courses']) {
    const response = await request({ action, revision, courseContextVersion: version });
    expect(response.status).toBe(200);
    expect((await response.json()).courses[0]).not.toHaveProperty('courseRole');
  }
  expect(read).toHaveBeenCalled();
  expect(courses).toHaveBeenCalled();
});

it('gets status for the verified platform account without asking for a school portal', async () => {
  const { request, bindings } = setup();
  const response = await request({ action: 'status' });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(disconnected);
  expect(bindings.getStatus).toHaveBeenCalledWith(ownerKey);
  expect(response.headers.get('cache-control')).toBe('no-store, private');
});

it.each(['courses', 'sync'])('returns credits for the opted-in %s client while preserving released decoder contracts', async action => {
  const { request, read, courses } = setup();
  const value = { revision, fetchedAt: '2026-12-14T00:00:00.000Z',
    courses: [{ id: 101, name: '零學分課程', credit: 0 }], errors: [], partial: false };
  read.mockResolvedValue({ ...value, homework: [] });
  courses.mockResolvedValue({ ...value, kind: 'course-index' });
  const legacy = await request({ action, revision, courseContextVersion: 1, scheduleContextVersion: 1 });
  expect(legacy.status).toBe(200);
  expect((await legacy.json()).courses[0]).not.toHaveProperty('credit');
  const current = await request({ action, revision, courseContextVersion: 1, creditContextVersion: 1 });
  expect(current.status).toBe(200);
  expect((await current.json()).courses[0].credit).toBe(0);
  expect(value.courses[0].credit).toBe(0);
});

it.each([0, 2, '1', null, true])('rejects unknown credit context %j before a school read', async creditContextVersion => {
  const { request, read, courses } = setup();
  for (const action of ['sync', 'courses']) {
    expect((await request({ action, revision, creditContextVersion })).status).toBe(422);
  }
  expect(read).not.toHaveBeenCalled(); expect(courses).not.toHaveBeenCalled();
});

it('requires authentication before any binding or school access', async () => {
  const { request, authenticate, read, bindings } = setup();
  authenticate.mockRejectedValue(new NuniError(401, 'SIGN_IN_REQUIRED'));
  const response = await request({ action: 'sync' });
  expect(response.status).toBe(401);
  expect(read).not.toHaveBeenCalled();
  expect(bindings.getStatus).not.toHaveBeenCalled();
});

it('keeps the read-only activity index behind selected-course sync and final actor reauthentication', async () => {
  const { request, read, authenticate, getSubmissions } = setup();
  const otherActivities = [{ id: 701, courseId: 101, title: '課堂點名', type: 'attendance',
    href: 'https://tronclass.pu.edu.tw/course/101/content' }];
  read.mockResolvedValue({ revision, fetchedAt: '2026-12-06T00:00:00.000Z', courses: [],
    homework: [], announcements: [], materials: [], otherActivities, errors: [], partial: false });
  const input = { action: 'sync', courseId: 101, revision, courseContextVersion: 1 };
  const success = await request(input);
  expect(success.status).toBe(200);
  expect(await success.json()).toHaveProperty('otherActivities', otherActivities);
  expect(read).toHaveBeenCalledExactlyOnceWith(ownerKey, { courseId: 101, revision }, expect.any(AbortSignal));
  expect(success.headers.get('cache-control')).toBe('no-store, private');
  authenticate.mockResolvedValueOnce({ ownerKey }).mockResolvedValueOnce({ ownerKey: 'different-owner' });
  const changed = await request(input);
  expect(changed.status).toBe(409);
  expect(await changed.json()).not.toHaveProperty('otherActivities');
  expect(getSubmissions).not.toHaveBeenCalled();
});

it('reads exams only with a checked course and binding and rechecks the actor before disclosure', async () => {
  const { request, authenticate, exams, getSubmissions } = setup();
  expect((await request({ action: 'exams', courseId: 101 })).status).toBe(422);
  expect((await request({ action: 'exams', courseId: 0, revision })).status).toBe(422);
  expect(exams).not.toHaveBeenCalled();
  expect((await request({ action: 'exams', courseId: 101, revision })).status).toBe(200);
  expect(exams).toHaveBeenCalledExactlyOnceWith(ownerKey, { courseId: 101, revision }, expect.any(AbortSignal));
  authenticate.mockResolvedValueOnce({ ownerKey }).mockResolvedValueOnce({ ownerKey: 'another-owner' });
  expect((await request({ action: 'exams', courseId: 101, revision })).status).toBe(409);
  expect(getSubmissions).not.toHaveBeenCalled();
});

it('reads only the checked course’s own grades and reauthenticates before disclosure without starting any write service', async () => {
  const { request, authenticate, courseGrades, getSubmissions } = setup();
  const response = await request({ action: 'course-grades', courseId: 101, revision });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ source: 'tronclass', schoolId: 'pu', courseId: 101, revision,
    totalScore: { state: 'published', score: 0 }, rawScore: { state: 'unpublished', score: null } });
  expect(courseGrades).toHaveBeenCalledExactlyOnceWith(ownerKey, 101, revision, expect.any(AbortSignal), undefined);
  expect(response.headers.get('cache-control')).toBe('no-store, private');
  authenticate.mockResolvedValueOnce({ ownerKey }).mockResolvedValueOnce({ ownerKey: 'another-owner' });
  expect((await request({ action: 'course-grades', courseId: 101, revision })).status).toBe(409);
  expect(getSubmissions).not.toHaveBeenCalled();
});

it.each([{ courseId: 0 }, { courseId: '101' }, { revision: undefined }, { userId: 12 }, { ownerKey: 'another-owner' },
  { url: 'https://tronclass.pu.edu.tw/api/gradebook' }, { schoolId: 'pu' }])(
  'rejects ambiguous or caller-selected grade identity fields (%#)', async change => {
    const { request, courseGrades } = setup();
    expect((await request({ action: 'course-grades', courseId: 101, revision, ...change })).status).toBe(422);
    expect(courseGrades).not.toHaveBeenCalled();
  },
);

it('authenticates before reading course grades and never returns raw school errors', async () => {
  const { request, authenticate, courseGrades } = setup();
  authenticate.mockRejectedValueOnce(new NuniError(401, 'SIGN_IN_REQUIRED'));
  expect((await request({ action: 'course-grades', courseId: 101, revision })).status).toBe(401);
  expect(courseGrades).not.toHaveBeenCalled();
  courseGrades.mockRejectedValue(new NuniError(502, 'TRONCLASS_INVALID_SOURCE'));
  const failed = await request({ action: 'course-grades', courseId: 101, revision });
  expect(failed.status).toBe(502);
  expect(await failed.json()).toMatchObject({ error: 'TRONCLASS_INVALID_SOURCE' });
});

it('shares the bounded personal-results quota with exams and leaves coursework sync independently available', async () => {
  const { request, dependencies, authenticate, courseGrades } = setup();
  delete dependencies.rateLimit;
  authenticate.mockResolvedValue({ ownerKey: 'firebase:course-grades-rate-limit', provider: 'firebase' });
  // The exam list has its own six-per-minute limit; its personal results also
  // spend the shared fifteen-per-minute quota.
  for (let i = 0; i < 6; i++) expect((await request({ action: 'exams', courseId: 101, revision })).status).toBe(200);
  expect((await request({ action: 'exams', courseId: 101, revision })).status).toBe(429);
  for (let i = 0; i < 9; i++) expect((await request({ action: 'course-grades', courseId: 101, revision })).status).toBe(200);
  expect((await request({ action: 'course-grades', courseId: 101, revision })).status).toBe(429);
  expect(courseGrades).toHaveBeenCalledTimes(9);
  expect((await request({ action: 'sync', courseId: 101, revision })).status).toBe(200);
});

it('limits historical reads to a versioned index or a single verified course', async () => {
  const { request, courses, exams, courseGrades, read } = setup();
  const archive = { coursePeriod: 'ended', courseContextVersion: 1, revision };
  for (const input of [
    { ...archive, action: 'sync' }, { ...archive, action: 'courses', revision: undefined },
    { ...archive, action: 'courses', courseContextVersion: 2 }, { ...archive, action: 'courses', coursePeriod: 'other' },
    { ...archive, action: 'sync', courseId: 101, overviewContents: true }, { ...archive, action: 'prepare', courseId: 101, homeworkId: 1 },
  ]) expect((await request(input)).status).toBe(422);
  expect(courses).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
  expect((await request({ ...archive, action: 'courses' })).status).toBe(200);
  expect(courses).toHaveBeenCalledExactlyOnceWith(ownerKey, expect.any(AbortSignal), revision, 'ended');
  for (const action of ['sync', 'exams', 'course-grades'])
    expect((await request({ ...archive, action, courseId: 101 })).status).toBe(200);
  expect(read).toHaveBeenCalledExactlyOnceWith(ownerKey, { revision, courseId: 101, coursePeriod: 'ended' }, expect.any(AbortSignal));
  expect(exams).toHaveBeenCalledExactlyOnceWith(ownerKey, { revision, courseId: 101, coursePeriod: 'ended' }, expect.any(AbortSignal));
  expect(courseGrades).toHaveBeenCalledExactlyOnceWith(ownerKey, 101, revision, expect.any(AbortSignal), 'ended');
});

it.each(['courses', 'sync'] as const)('keeps the legacy %s response compatible with released clients', async action => {
  const { request, courses, read } = setup();
  const source = { revision, fetchedAt: '2026-12-04T00:00:00.000Z',
    courses: [{ id: 101, name: '資料庫', code: 'CS01', teachers: ['王老師'], semester: '115-1',
      schedule: '週三 09:00', status: 'ongoing', href: 'https://tronclass.pu.edu.tw/course/101/content', courseRole: 'teacher' }],
    errors: [], partial: false,
    ...(action === 'courses' ? { kind: 'course-index' } : { homework: [], announcements: [], materials: [] }) };
  (action === 'courses' ? courses : read).mockResolvedValue(source);
  const response = await request({ action, revision });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.courses[0]).not.toHaveProperty('courseRole');
  expect(body.courses[0]).not.toHaveProperty('schedule');
  expect(body.courses[0]).toMatchObject({ id: 101, name: '資料庫' });
  expect(source.courses[0].courseRole).toBe('teacher');
});

it.each(['courses', 'sync'] as const)('returns course context only for the supported %s contract version', async action => {
  const { request, courses, read, authenticate } = setup();
  const source = { revision, fetchedAt: '2026-12-04T00:00:00.000Z',
    courses: [{ id: 101, name: '資料庫', code: 'CS01', teachers: [], semester: null,
      schedule: '週三 09:00', status: 'ongoing', href: 'https://tronclass.pu.edu.tw/course/101/content', courseRole: 'teacher' }],
    errors: [], partial: false,
    ...(action === 'courses' ? { kind: 'course-index' } : { homework: [], announcements: [], materials: [] }) };
  (action === 'courses' ? courses : read).mockResolvedValue(source);
  const response = await request({ action, revision, courseContextVersion: 1 });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(source);
  expect(authenticate).toHaveBeenCalledTimes(2);
  const [calledOwner, ...scope] = (action === 'courses' ? courses : read).mock.calls[0];
  expect(calledOwner).toBe(ownerKey);
  if (action === 'sync') expect(scope[0]).toEqual({ revision });
  else expect(scope[1]).toBe(revision);
});

it.each(['courses', 'sync'] as const)('negotiates dated meetings separately from the released %s course contract', async action => {
  const { request, courses, read } = setup();
  const datedMeetings = [{ date: '2026-12-14', startTime: '09:25', endTime: '11:15' }];
  const scheduleWindow = { startDate: '2026-12-14', endDate: '2026-12-27' };
  const row = { id: 101, name: '資料庫', code: 'CS01', teachers: [], semester: null,
    datedMeetings, scheduleWindow, status: 'ongoing', href: 'https://tronclass.pu.edu.tw/course/101/content',
    courseRole: 'student', studentAuthorized: true };
  const source = { revision, courses: [row] };
  (action === 'courses' ? courses : read).mockResolvedValue(source);
  const legacy = await request({ action, revision, courseContextVersion: 1 });
  expect(legacy.status).toBe(200);
  expect((await legacy.json()).courses[0]).toEqual({ ...row, datedMeetings: undefined, scheduleWindow: undefined });
  const current = await request({ action, revision, courseContextVersion: 1, scheduleContextVersion: 1 });
  expect(current.status).toBe(200);
  expect((await current.json()).courses[0]).toEqual(row);
  expect(source.courses[0].datedMeetings).toBe(datedMeetings);
});

it.each([0, 2, '1', null, true])('rejects unsupported dated schedule version %j before reading school data', async scheduleContextVersion => {
  const { request, courses, read } = setup();
  for (const action of ['courses', 'sync']) {
    expect((await request({ action, scheduleContextVersion })).status).toBe(422);
  }
  expect(courses).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
});

it.each([
  ['courses', 2], ['sync', 2], ['courses', '1'], ['sync', null],
  ['courses', { role: 'teacher' }], ['sync', ['teacher']],
] as const)('ignores unsupported %s course-context version %j without inventing roles', async (action, courseContextVersion) => {
  const { request, courses, read } = setup();
  (action === 'courses' ? courses : read).mockResolvedValue({ courses: [{ id: 101, courseRole: 'student' }] });
  const response = await request({ action, courseContextVersion });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ courses: [{ id: 101 }] });
});

it('does not accept context negotiation on binding actions or caller-supplied roles', async () => {
  const { request, bindings, courses } = setup();
  expect((await request({ action: 'status', courseContextVersion: 1 })).status).toBe(422);
  expect((await request({ action: 'courses', courseContextVersion: 1, courseRole: 'teacher' })).status).toBe(422);
  expect(bindings.getStatus).not.toHaveBeenCalled();
  expect(courses).not.toHaveBeenCalled();
});

it('passes request cancellation to the sync reader separately from caller-supplied scope', async () => {
  const { dependencies, read } = setup();
  const controller = new AbortController();
  const request = new NextRequest('https://nuni.tw/api/tronclass', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://nuni.tw' },
    body: JSON.stringify({ action: 'sync', courseId: 101, revision }), signal: controller.signal,
  });
  const response = await handleTronClassIntegration(request, dependencies);
  expect(response.status).toBe(200);
  expect(read).toHaveBeenCalledExactlyOnceWith(ownerKey, { courseId: 101, revision }, request.signal);
  controller.abort();
  expect(read.mock.calls[0][2].aborted).toBe(true);
});

it('passes the actual connection request signal to school binding', async () => {
  const { dependencies, bindings } = setup();
  const controller = new AbortController();
  const input = { schoolId: 'pu', account: '410000001', password: 'private-test-password', expectedRevision: null };
  const request = new NextRequest('https://nuni.tw/api/tronclass', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://nuni.tw' },
    body: JSON.stringify({ action: 'connect', ...input }), signal: controller.signal,
  });
  expect((await handleTronClassIntegration(request, dependencies)).status).toBe(200);
  expect(bindings.connect).toHaveBeenCalledExactlyOnceWith(ownerKey, input, request.signal);
  controller.abort();
  expect(bindings.connect.mock.calls[0][2].aborted).toBe(true);
});

it('reports canceled binding separately from incorrect school credentials', async () => {
  const { request, bindings } = setup();
  bindings.connect.mockRejectedValue(new NuniError(499, 'TRONCLASS_LOGIN_CANCELLED'));
  const response = await request({ action: 'connect', schoolId: 'pu', account: '410000001', password: 'private-test-password', expectedRevision: null });
  expect(response.status).toBe(499);
  expect(await response.json()).toEqual({ error: 'TRONCLASS_LOGIN_CANCELLED', message: '已取消這次 TronClass 連接。' });
});

it('passes prepare cancellation to the submission reader without adding a client-controlled field', async () => {
  const { dependencies, submissions } = setup();
  submissions.prepare.mockResolvedValue({ canSubmit: false });
  const controller = new AbortController();
  const request = new NextRequest('https://nuni.tw/api/tronclass', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://nuni.tw' },
    body: JSON.stringify({ action: 'prepare', courseId: 101, homeworkId: 202, revision }), signal: controller.signal,
  });
  expect((await handleTronClassIntegration(request, dependencies)).status).toBe(200);
  expect(submissions.prepare).toHaveBeenCalledExactlyOnceWith(ownerKey, { courseId: 101, homeworkId: 202, revision }, request.signal);
  controller.abort();
  expect(submissions.prepare.mock.calls[0][2].aborted).toBe(true);
});

it('loads only the authenticated course index and forwards cancellation without creating a submission service', async () => {
  const { dependencies, courses, read, getSubmissions, authenticate } = setup();
  const controller = new AbortController();
  const request = new NextRequest('https://nuni.tw/api/tronclass', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://nuni.tw' },
    body: JSON.stringify({ action: 'courses' }), signal: controller.signal,
  });
  const response = await handleTronClassIntegration(request, dependencies);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ kind: 'course-index', courses: [], partial: false });
  expect(courses).toHaveBeenCalledExactlyOnceWith(ownerKey, request.signal, undefined, false);
  expect(authenticate).toHaveBeenCalledTimes(2);
  expect(read).not.toHaveBeenCalled();
  expect(getSubmissions).not.toHaveBeenCalled();
  controller.abort();
  expect(courses.mock.calls[0][1].aborted).toBe(true);
});

it.each(['before binding load', 'after binding load'])('rejects a course index after rebinding %s without calling the school', async (stage) => {
  const { request, dependencies, bindings } = setup();
  const { createTronClassCourseIndexReader } = await vi.importActual<typeof import('./tronClassIntegrationSource')>('./tronClassIntegrationSource');
  const original = { schoolId: 'pu', revision, userId: 12, cookies: { session: 'session-a-fixture' } };
  const replacement = { schoolId: 'pu', revision: 'b'.repeat(32), userId: 34, cookies: { session: 'session-b-fixture' } };
  let current = original;
  bindings.requireBinding.mockImplementation(async () => {
    if (stage === 'before binding load') current = replacement;
    const loaded = current;
    current = replacement;
    return loaded;
  });
  bindings.assertCurrent.mockImplementation(async (_owner, expected) => {
    if (expected !== current.revision) throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
  });
  const source = {
    fetchCourses: vi.fn().mockResolvedValue([]),
    fetchHomeworkPage: vi.fn(), fetchActivities: vi.fn(),
    fetchCourseAnnouncements: vi.fn(), fetchSiteAnnouncements: vi.fn(),
  } satisfies LmsReadonlySource;
  dependencies.courses = createTronClassCourseIndexReader({ bindings, source });

  const stale = await request({ action: 'courses', revision });
  expect(stale.status).toBe(409);
  expect(await stale.json()).toMatchObject({ error: 'TRONCLASS_BINDING_CHANGED' });
  expect(source.fetchCourses).not.toHaveBeenCalled();

  const unscoped = await request({ action: 'courses' });
  expect(unscoped.status).toBe(200);
  expect(await unscoped.json()).toMatchObject({ revision: replacement.revision });
  expect(source.fetchCourses).toHaveBeenCalledTimes(2);
  expect(source.fetchCourses).toHaveBeenCalledWith(replacement.cookies, { userId: 34, status: 'ongoing' }, expect.anything());
});

it('passes the optional schedule flag only for a validated course request', async () => {
  const { request, courses } = setup();
  expect((await request({ action: 'courses', revision, includeSchedule: 'true' })).status).toBe(422);
  expect(courses).not.toHaveBeenCalled();
  expect((await request({ action: 'courses', revision, includeSchedule: true })).status).toBe(200);
  expect(courses).toHaveBeenCalledExactlyOnceWith(ownerKey, expect.anything(), revision, true);
});

it('returns Retry-After from the uid limiter window on 429', async () => {
  const { request, dependencies, authenticate, courses } = setup();
  delete dependencies.rateLimit;
  authenticate.mockResolvedValue({ ownerKey: 'platform:pa_retry_after_window_fixture', provider: 'platform' });
  for (let attempt = 0; attempt < 6; attempt++) {
    expect((await request({ action: 'courses' })).status).toBe(200);
  }
  const limited = await request({ action: 'courses' });
  expect(limited.status).toBe(429);
  const body = await limited.json();
  expect(body).toMatchObject({ error: 'TRONCLASS_RATE_LIMITED' });
  expect(typeof body.retryAfterMs).toBe('number');
  expect(body.retryAfterMs).toBeGreaterThan(0);
  expect(body.retryAfterMs).toBeLessThanOrEqual(60_000);
  const retryAfter = limited.headers.get('Retry-After');
  expect(retryAfter).toMatch(/^[1-9]\d*$/);
  expect(Number(retryAfter)).toBe(Math.max(1, Math.ceil(body.retryAfterMs / 1000)));
  expect(courses).toHaveBeenCalledTimes(6);
});

it('requires authentication before loading a course index', async () => {
  const { request, authenticate, courses } = setup();
  authenticate.mockRejectedValue(new NuniError(401, 'SIGN_IN_REQUIRED'));
  expect((await request({ action: 'courses' })).status).toBe(401);
  expect(courses).not.toHaveBeenCalled();
});

it('keeps course-picker reads separate from the six-sync budget while limiting both and total requests', async () => {
  const { request, dependencies, authenticate, read, courses } = setup();
  delete dependencies.rateLimit;
  authenticate.mockResolvedValue({ ownerKey: 'platform:pa_course_index_quota_fixture', provider: 'platform' });
  // Opening the workspace reads the directory and overview; five subsequent
  // course choices must retain the same full-sync allowance as before.
  expect((await request({ action: 'courses' })).status).toBe(200);
  expect((await request({ action: 'sync' })).status).toBe(200);
  for (const courseId of [101, 102, 103, 104, 105]) {
    expect((await request({ action: 'sync', courseId, revision })).status).toBe(200);
  }
  expect((await request({ action: 'sync', courseId: 106, revision })).status).toBe(429);
  expect(read).toHaveBeenCalledTimes(6);
  for (let attempt = 0; attempt < 5; attempt++) {
    expect((await request({ action: 'courses' })).status).toBe(200);
  }
  expect((await request({ action: 'courses' })).status).toBe(429);
  expect(courses).toHaveBeenCalledTimes(6);
  // Both buckets still consume the overall owner budget, including rejected
  // attempts. Fourteen requests above leave forty-six ordinary status reads.
  for (let attempt = 0; attempt < 46; attempt++) {
    expect((await request({ action: 'status' })).status).toBe(200);
  }
  expect((await request({ action: 'status' })).status).toBe(429);
});

it('preserves passwords exactly for the login adapter and omits them from its response', async () => {
  const { request, bindings } = setup();
  const response = await request({ action: 'connect', schoolId: 'pu', account: '410000001', password: ' password with spaces ', expectedRevision: null });
  expect(bindings.connect).toHaveBeenCalledWith(ownerKey, { schoolId: 'pu', account: '410000001', password: ' password with spaces ', expectedRevision: null }, expect.any(AbortSignal));
  expect(JSON.stringify(await response.json())).not.toMatch(/password|cookie/);
});

it.each([
  { action: 'status', ownerKey: 'other-account' },
  { action: 'courses', ownerKey: 'other-account' },
  { action: 'courses', courseId: 101 },
  { action: 'courses', revision: null },
  { action: 'courses', revision: 'invalid' },
  { action: 'sync', schoolId: 'attacker' },
  { action: 'sync', courseId: '101' },
  { action: 'sync', courseId: 1.5 },
  { action: 'connect', schoolId: 'pu', account: '410000001', password: 'secret', expectedRevision: null, host: 'https://attacker.test' },
  { action: 'disconnect', expectedRevision: null, cookies: {} },
])('rejects caller-controlled ownership, hosts or malformed scopes: %j', async (input) => {
  const { request, read, bindings, getSubmissions } = setup();
  expect((await request(input)).status).toBe(422);
  expect(read).not.toHaveBeenCalled();
  expect(bindings.connect).not.toHaveBeenCalled();
  expect(bindings.disconnect).not.toHaveBeenCalled();
  expect(getSubmissions).not.toHaveBeenCalled();
});

it('requires the exact preview confirmation before submission', async () => {
  const { request, submissions } = setup();
  const response = await request({ action: 'submit', courseId: 101, homeworkId: 201, revision, operationId, content: '作業', attachments: [], confirmed: false });
  expect(response.status).toBe(422);
  expect(submissions.submit).not.toHaveBeenCalled();
});

it('returns verification pending as unknown and never resends a submission automatically', async () => {
  const { request, submissions } = setup();
  submissions.submit.mockResolvedValue({ status: 'unknown', operationId, receipt: null });
  const response = await request({ action: 'submit', courseId: 101, homeworkId: 201, revision, operationId, content: '作業', attachments: [], confirmed: true });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ status: 'unknown', operationId, receipt: null });
  expect(submissions.submit).toHaveBeenCalledTimes(1);
});

it('forwards the actual request cancellation signal to final submission', async () => {
  const { dependencies, submissions } = setup();
  const controller = new AbortController();
  submissions.submit.mockResolvedValue({ status: 'unknown', operationId, receipt: null });
  const request = new NextRequest('https://nuni.tw/api/tronclass', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, signal: controller.signal,
    body: JSON.stringify({ action: 'submit', courseId: 101, homeworkId: 201, revision, operationId,
      content: '作業', attachments: [], confirmed: true }),
  });
  expect((await handleTronClassIntegration(request, dependencies)).status).toBe(200);
  const actualSignal = submissions.submit.mock.calls[0][2];
  expect(actualSignal).toBe(request.signal);
  controller.abort();
  expect(actualSignal.aborted).toBe(true);
});

it('reconciliation uses only the recorded operation, never a new payload', async () => {
  const { request, submissions } = setup();
  submissions.reconcile.mockResolvedValue({ status: 'unknown', operationId, receipt: null });
  expect((await request({ action: 'reconcile', operationId, revision })).status).toBe(200);
  expect(submissions.reconcile).toHaveBeenCalledWith(ownerKey, { operationId, revision });
  expect(submissions.submit).not.toHaveBeenCalled();
});

it('stops only the authenticated owner preparation through a separate scoped action', async () => {
  const { request, submissions } = setup();
  const scope = { courseId: 101, homeworkId: 201, operationId, revision };
  const expected = { status: 'cancelled', operationId, courseId: 101, homeworkId: 201 };
  submissions.cancelPreparation.mockResolvedValue(expected);
  const response = await request({ action: 'cancel-preparation', ...scope });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(expected);
  expect(submissions.cancelPreparation).toHaveBeenCalledExactlyOnceWith(ownerKey, scope);
  expect(submissions.submit).not.toHaveBeenCalled();
  expect(submissions.upload).not.toHaveBeenCalled();
  expect(submissions.reconcile).not.toHaveBeenCalled();
  expect(response.headers.get('cache-control')).toBe('no-store, private');
});

it.each([
  { courseId: '101' }, { homeworkId: 0 }, { operationId: 'short' }, { revision: null },
  { ownerKey: 'firebase:other' }, { studentId: 999 }, { content: 'replacement' },
  { action: ['cancel-preparation'] },
])('rejects malformed or broadened cancellation scope: %j', async change => {
  const { request, submissions } = setup();
  const response = await request({ action: 'cancel-preparation', courseId: 101, homeworkId: 201, operationId, revision, ...change });
  expect(response.status).toBe(422);
  expect(submissions.cancelPreparation).not.toHaveBeenCalled();
});

it('does not return a cancellation after the nuni session changes', async () => {
  const { request, submissions, authenticate } = setup();
  submissions.cancelPreparation.mockResolvedValue({ status: 'cancelled', courseId: 101, homeworkId: 201, operationId });
  authenticate.mockResolvedValueOnce({ ownerKey, provider: 'platform' })
    .mockResolvedValueOnce({ ownerKey: 'platform:pa_other', provider: 'platform' });
  const response = await request({ action: 'cancel-preparation', courseId: 101, homeworkId: 201, operationId, revision });
  expect(response.status).toBe(409);
  expect(await response.text()).not.toContain('cancelled');
});

it('returns an acknowledged version confirmation without inventing a legacy submitted-at receipt', async () => {
  const { request, submissions, bindings } = setup();
  const confirmed = { status: 'confirmed', operationId, receipt: null, confirmation: {
    kind: 'acknowledged-readback', source: 'tronclass', schoolId: 'pu', operationId,
    submissionId: 301, courseId: 101, homeworkId: 201,
    confirmedAt: '2026-11-18T05:00:00.000Z', sourceRecordedAt: null,
  } };
  submissions.reconcile.mockResolvedValue(confirmed);
  bindings.assertCurrent.mockRejectedValue(new NuniError(409, 'TRONCLASS_BINDING_CHANGED'));
  const response = await request({ action: 'reconcile', operationId, revision });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(confirmed);
  expect(response.headers.get('cache-control')).toBe('no-store, private');
  expect(response.headers.get('vary')).toContain('Authorization');
  expect(submissions.submit).not.toHaveBeenCalled();
  expect(submissions.upload).not.toHaveBeenCalled();
  expect(bindings.assertCurrent).not.toHaveBeenCalled();
});

it('discards even a confirmed school version when the authenticated nuni owner changes during reconciliation', async () => {
  const { request, submissions, authenticate } = setup();
  submissions.reconcile.mockResolvedValue({ status: 'confirmed', operationId, receipt: null,
    confirmation: { submissionId: 301, privateTestMarker: 'must-not-escape' } });
  authenticate.mockResolvedValueOnce({ ownerKey, provider: 'platform' })
    .mockResolvedValueOnce({ ownerKey: 'platform:pa_other', provider: 'platform' });
  const response = await request({ action: 'reconcile', operationId, revision });
  expect(response.status).toBe(409);
  expect(await response.text()).not.toContain('must-not-escape');
  expect(submissions.submit).not.toHaveBeenCalled();
});

it.each(['sync', 'courses'])('keeps the original platform-session error when both access paths change after %s', async action => {
  const { request, authenticate, bindings, changeBinding } = await setupSourceRead();
  let checksBeforeAuthentication = 0;
  authenticate.mockResolvedValueOnce({ ownerKey, provider: 'platform' }).mockImplementationOnce(async () => {
    checksBeforeAuthentication = bindings.assertCurrent.mock.calls.length;
    changeBinding('disconnect');
    throw new NuniError(401, 'SIGN_IN_REQUIRED');
  });
  const response = await request({ action, courseContextVersion: 1 });
  expect(response.status).toBe(401);
  const body = await response.json();
  expect(body).toMatchObject({ error: 'SIGN_IN_REQUIRED' });
  expect(JSON.stringify(body)).not.toMatch(/private-course-fixture|private-homework-fixture/);
  expect(checksBeforeAuthentication).toBeGreaterThan(0);
  expect(bindings.assertCurrent).toHaveBeenCalledTimes(checksBeforeAuthentication);
});

it('does not expose upstream exception bodies or session secrets', async () => {
  const { request, read } = setup();
  read.mockRejectedValue(new Error('Cookie: secret-cookie Password: private-pass'));
  const response = await request({ action: 'sync' });
  expect(response.status).toBe(503);
  expect(await response.text()).not.toMatch(/secret-cookie|private-pass/);
});

it('accepts an authenticated bounded raw upload with a checked binding version', async () => {
  const { dependencies, submissions, bindings } = setup({ attachmentWritesEnabled: true });
  submissions.upload.mockResolvedValue({ fileId, name: '報告.pdf', contentType: 'application/pdf', size: 3, sha256: 'a'.repeat(64), status: 'uploaded' });
  const params = new URLSearchParams({ courseId: '101', homeworkId: '201', revision, operationId, fileId, name: '報告.pdf' });
  const response = await handleTronClassIntegration(new NextRequest(`https://nuni.tw/api/tronclass?${params}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/pdf' }, body: new Uint8Array([1, 2, 3]),
  }), dependencies);
  expect(response.status).toBe(200);
  expect(bindings.assertCurrent).toHaveBeenCalledWith(ownerKey, revision);
  expect(submissions.upload).toHaveBeenCalledWith(ownerKey, expect.objectContaining({ name: '報告.pdf', courseId: 101, homeworkId: 201, fileId }), expect.any(AbortSignal));
});

function uploadRequest(headers: Record<string, string> = {}) {
  const params = new URLSearchParams({ courseId: '101', homeworkId: '201', revision, operationId, fileId, name: 'report.pdf' });
  return new NextRequest(`https://nuni.tw/api/tronclass?${params}`, {
    method: 'PUT', headers: { 'Content-Type': 'application/pdf', ...headers }, body: new Uint8Array([1]),
  });
}

it('rejects an oversized declared Content-Length before accessing the body or provider', async () => {
  const { dependencies, submissions, bindings, getSubmissions } = setup({ attachmentWritesEnabled: true });
  const request = uploadRequest({ 'Content-Length': String(TRONCLASS_MAX_FILE_BYTES + 1) });
  const body = vi.spyOn(request, 'body', 'get');
  const response = await handleTronClassIntegration(request, dependencies);
  expect(response.status).toBe(413);
  expect(body).not.toHaveBeenCalled();
  expect(getSubmissions).not.toHaveBeenCalled();
  expect(bindings.assertCurrent).not.toHaveBeenCalled();
  expect(submissions.upload).not.toHaveBeenCalled();
});

it('rejects an upload with writes disabled before accessing the body or binding', async () => {
  const { dependencies, submissions, bindings } = setup();
  const request = uploadRequest();
  const body = vi.spyOn(request, 'body', 'get');
  const response = await handleTronClassIntegration(request, dependencies);
  expect(response.status).toBe(503);
  expect(await response.json()).toMatchObject({ error: 'TRONCLASS_WRITES_DISABLED' });
  expect(body).not.toHaveBeenCalled();
  expect(bindings.assertCurrent).not.toHaveBeenCalled();
  expect(submissions.upload).not.toHaveBeenCalled();
});

it('rejects the third concurrent upload before accessing its body and releases slots after failure', async () => {
  const { dependencies, submissions } = setup({ attachmentWritesEnabled: true });
  let releaseUploads!: () => void;
  const pending = new Promise<void>((resolve) => { releaseUploads = resolve; });
  submissions.upload.mockImplementation(async () => {
    await pending;
    throw new Error('fixture upload failure');
  });
  const first = handleTronClassIntegration(uploadRequest(), dependencies);
  const second = handleTronClassIntegration(uploadRequest(), dependencies);
  try {
    await vi.waitFor(() => expect(submissions.upload).toHaveBeenCalledTimes(2));
    const request = uploadRequest();
    const body = vi.spyOn(request, 'body', 'get');
    const response = await handleTronClassIntegration(request, dependencies);
    expect(response.status).toBe(429);
    expect(await response.json()).toMatchObject({ error: 'TRONCLASS_UPLOAD_BUSY' });
    expect(body).not.toHaveBeenCalled();
  } finally {
    releaseUploads();
    await Promise.all([first, second]);
  }
  expect((await first).status).toBe(503);
  expect((await second).status).toBe(503);
  submissions.upload.mockResolvedValue({ status: 'uploaded' });
  expect((await handleTronClassIntegration(uploadRequest(), dependencies)).status).toBe(200);
});

it.each([undefined, 'false', 'TRUE'])('requires explicit integration opt-in before any school or auth access (%s)', async (flag) => {
  vi.stubEnv('TRONCLASS_INTEGRATION_ENABLED', flag);
  const { request, authenticate, read } = setup();
  expect((await request({ action: 'sync' })).status).toBe(503);
  expect(authenticate).not.toHaveBeenCalled();
  expect(read).not.toHaveBeenCalled();
});

it('reads one course\'s exams for the verified owner with the request\'s cancellation signal', async () => {
  const { dependencies, read, courses } = setup();
  const exams = vi.fn().mockResolvedValue({ kind: 'course-exams', revision, fetchedAt: '2026-12-06T00:00:00.000Z', courseId: 101, exams: [], partial: false });
  const request = new NextRequest('https://nuni.tw/api/tronclass', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://nuni.tw' },
    body: JSON.stringify({ action: 'exams', courseId: 101, revision }),
  });
  const response = await handleTronClassIntegration(request, { ...dependencies, exams });
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ kind: 'course-exams', courseId: 101, exams: [] });
  expect(exams).toHaveBeenCalledExactlyOnceWith(ownerKey, { courseId: 101, revision }, request.signal);
  expect(read).not.toHaveBeenCalled();
  expect(courses).not.toHaveBeenCalled();
});

it.each([
  ['a missing course', { action: 'exams', revision }],
  ['a missing binding revision', { action: 'exams', courseId: 101 }],
  ['a non-numeric course', { action: 'exams', courseId: '101', revision }],
  ['an exam id supplied by the caller', { action: 'exams', courseId: 101, revision, examId: 7 }],
])('rejects an exam read with %s before contacting the school', async (_name, input) => {
  const { request, dependencies } = setup();
  const exams = vi.fn();
  (dependencies as { exams?: unknown }).exams = exams;
  const response = await request(input);
  expect(response.status).toBe(422);
  expect(exams).not.toHaveBeenCalled();
});

it('recovers only the caller’s matching operation reference without invoking a school mutation', async () => {
  const s = setup();
  const input = { action: 'recover-operation', courseId: 12, homeworkId: 51, revision, hint: operationId };
  s.submissions.recoverOperationId.mockResolvedValue(operationId);
  const response = await s.request(input);
  expect(await response.json()).toEqual({ source: 'tronclass', schoolId: 'pu', courseId: 12, homeworkId: 51, revision, operationId });
  expect(s.submissions.recoverOperationId).toHaveBeenCalledWith(ownerKey, { courseId: 12, homeworkId: 51, revision, hint: operationId });
  expect((await s.request({ ...input, studentId: 99 })).status).toBe(422);
  expect(s.submissions.recoverOperationId).toHaveBeenCalledTimes(1);
  expect(s.submissions.submit).not.toHaveBeenCalled();
  expect(s.submissions.reconcile).not.toHaveBeenCalled();
});

function assistantGrant(submitTronClassHomework: boolean, submitAssignment = submitTronClassHomework) {
  return vi.fn().mockResolvedValue({ scope: 'platform-account', accountId: ownerKey.slice('platform:'.length), revision: 2,
    permissions: { createPersonalEvent: false, prepareFoodOrder: false, submitAssignment, submitTronClassHomework } });
}
const assistantWritesOn = () => vi.stubEnv('CAMPUS_ASSISTANT_V2_WRITES_ENABLED', 'true');
const assistantSubmit = { action: 'submit', courseId: 101, homeworkId: 201, revision, operationId, content: '作業',
  attachments: [], confirmed: true, via: 'assistant' };

it('submits from the assistant card only after a fresh read of the account grant', async () => {
  assistantWritesOn();
  const { request, dependencies, submissions } = setup();
  const grant = assistantGrant(true);
  dependencies.assistantPermissions = grant;
  submissions.submit.mockResolvedValue({ status: 'unknown', operationId, receipt: null });
  const response = await request(assistantSubmit);
  expect(response.status).toBe(200);
  expect(grant).toHaveBeenCalledExactlyOnceWith(ownerKey.slice('platform:'.length));
  expect(submissions.submit).toHaveBeenCalledOnce();
  expect(submissions.submit.mock.calls[0][1]).not.toHaveProperty('via');
});

it.each<[string, () => NonNullable<TronClassRouteDependencies['assistantPermissions']>, Record<string, unknown>, number, string]>([
  ['the account grant is off', () => assistantGrant(false), {}, 403, 'ASSISTANT_PERMISSION_DENIED'],
  ['only the TronClass grant is on', () => assistantGrant(true, false), {}, 403, 'ASSISTANT_PERMISSION_DENIED'],
  ['only the assignment grant is on', () => assistantGrant(false, true), {}, 403, 'ASSISTANT_PERMISSION_DENIED'],
  ['the grant store is unavailable', () => vi.fn().mockRejectedValue(new Error('down')), {}, 503, 'ASSISTANT_PERMISSION_STORE_UNAVAILABLE'],
  ['the submission carries attachments', () => assistantGrant(true), { attachments: [fileId] }, 422, 'TRONCLASS_ASSISTANT_TEXT_ONLY'],
  ['the path marker is unknown', () => assistantGrant(true), { via: 'agent' }, 422, 'TRONCLASS_INVALID_INPUT'],
])('refuses an assistant submission when %s', async (_label, makeGrant, change, status, code) => {
  assistantWritesOn();
  const { request, dependencies, submissions } = setup();
  dependencies.assistantPermissions = makeGrant();
  const response = await request({ ...assistantSubmit, ...change });
  expect(response.status).toBe(status);
  expect(JSON.stringify(await response.json())).toContain(code);
  expect(submissions.submit).not.toHaveBeenCalled();
});

it('refuses an assistant submission from a session without a platform account', async () => {
  assistantWritesOn();
  const { request, dependencies, authenticate, submissions } = setup();
  const grant = assistantGrant(true);
  dependencies.assistantPermissions = grant;
  authenticate.mockResolvedValue({ ownerKey: 'firebase:student-uid', provider: 'firebase' });
  const response = await request(assistantSubmit);
  expect(response.status).toBe(403);
  expect(grant).not.toHaveBeenCalled();
  expect(submissions.submit).not.toHaveBeenCalled();
});

it.each([['false'], [''], [undefined]])('refuses every assistant submission while the site-wide assistant write switch is %j', async (flag) => {
  if (flag === undefined) vi.stubEnv('CAMPUS_ASSISTANT_V2_WRITES_ENABLED', undefined as unknown as string);
  else vi.stubEnv('CAMPUS_ASSISTANT_V2_WRITES_ENABLED', flag);
  const { request, dependencies, submissions } = setup();
  const grant = assistantGrant(true);
  dependencies.assistantPermissions = grant;
  submissions.submit.mockResolvedValue({ status: 'unknown', operationId, receipt: null });
  const response = await request(assistantSubmit);
  expect(response.status).toBe(403);
  expect(JSON.stringify(await response.json())).toContain('ASSISTANT_WRITES_DISABLED');
  expect(grant).not.toHaveBeenCalled();
  expect(submissions.submit).not.toHaveBeenCalled();
});

it('keeps the student\'s own submission independent of the assistant write switch', async () => {
  vi.stubEnv('CAMPUS_ASSISTANT_V2_WRITES_ENABLED', 'false');
  const { request, dependencies, submissions } = setup();
  const grant = assistantGrant(false);
  dependencies.assistantPermissions = grant;
  submissions.submit.mockResolvedValue({ status: 'unknown', operationId, receipt: null });
  const own = { ...assistantSubmit } as Record<string, unknown>;
  delete own.via;
  const response = await request(own);
  expect(response.status).toBe(200);
  expect(grant).not.toHaveBeenCalled();
  expect(submissions.submit).toHaveBeenCalledOnce();
});
