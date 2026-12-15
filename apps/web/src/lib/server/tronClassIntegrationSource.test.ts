// @vitest-environment node
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NuniError } from '@campus/shared/src/nuni';
import { createTronClassAgentService } from './tronClassAgent';
import { matchTronClassCourses } from './tronClassCourseMatching';
import { authorizedTronClassStudentCourse } from '@campus/shared/src/tronClassCourseRole';
import { currentAcademicTermTaipei } from '@campus/shared/src/tronClassCourseTerm';
import { decodeTronClassCourseIndex } from '@campus/shared/src/tronClassCourseIndex';
import { createTronClassCourseIndexReader, createTronClassIntegrationReader, type TronClassSnapshotReadOptions } from './tronClassIntegrationSource';
import type { LmsHomeworkPage, LmsReadOptions, LmsReadResult, LmsReadonlySource } from './tronClassLmsSource';

const { normalizeTcCourse } = createRequire(import.meta.url)(
  '../../../../../backend/functions/tronClassScraper.js',
) as { normalizeTcCourse: (course: Record<string, unknown>, status: string) => Record<string, unknown> };

vi.mock('./tronClassLmsSource', () => ({ tronClassLmsReadonlySource: {} }));
vi.mock('server-only', () => ({}));

const term = currentAcademicTermTaipei();
const currentSemester = `${term.academicYear}-${term.semester}`;
const course = {
  id: 101, name: '資料庫管理', course_code: 'CS01', course_type: 1,
  teachers: [{ id: 501, name: '林老師' }],
  semester: { id: 68, name: currentSemester.replace('-', ''), code: currentSemester },
  academic_year: { code: term.academicYear, id: 17 },
  credit: '3.0',
  start_date: '2026-09-14',
  end_date: '2027-01-03',
  status: 'ongoing',
};
const assignment = { id: 201, title: '期中報告', course_id: 101, submitted: false, deadline: '2026-11-20T15:59:00Z', data: { description: '<p>請上傳報告</p>' } };
const binding = { schoolId: 'pu' as const, revision: 'revision_1234567890', account: '410000001', userId: 12, userName: '測試同學', cookies: { session: 'private-cookie' }, expiresAt: '2026-11-14T00:00:00Z' };

function setup() {
  const bindings = { requireBinding: vi.fn().mockResolvedValue(binding), assertCurrent: vi.fn().mockResolvedValue(undefined) };
  const source: LmsReadonlySource = {
    fetchCourses: vi.fn().mockImplementation(async (_cookie, opts) => opts.status === 'ongoing' ? [course] : []),
    fetchHomeworkPage: vi.fn().mockResolvedValue({ ok: true, value: { homework_activities: [assignment], total: 1 } }),
    fetchActivities: vi.fn().mockResolvedValue({ ok: true, value: [] }),
    fetchCourseAnnouncements: vi.fn().mockResolvedValue({ ok: true, value: [] }),
    fetchSiteAnnouncements: vi.fn().mockResolvedValue({ ok: true, value: [] }),
  };
  const reader = createTronClassIntegrationReader({ bindings, source });
  return { reader, bindings, source };
}

beforeEach(() => vi.restoreAllMocks());
afterEach(() => vi.useRealTimers());

describe('independent TronClass source', () => {
  it.each([[0, 0], ['0', 0], ['3.50', 3.5], [null, undefined], ['', undefined],
    [false, undefined], ['1e1', undefined], ['40.0000000000000000001', undefined]])(
    'keeps source credit %j through both course readers as %j', async (raw, credit) => {
      const { reader, source, bindings } = setup();
      const row = normalizeTcCourse({ ...course, credit: raw }, 'ongoing');
      vi.mocked(source.fetchCourses).mockImplementation(async (_, options) => options.status === 'ongoing' ? [row] : []);
      const index = await createTronClassCourseIndexReader({ bindings, source })('platform:owner');
      const snapshot = await reader('platform:owner', { include: {} });
      for (const result of [index, snapshot]) {
        expect(result.courses[0].credit).toBe(credit);
        if (credit === undefined) expect(result.courses[0]).not.toHaveProperty('credit');
        expect(result.courses[0]).not.toHaveProperty('earnedCredits');
      }
    });

  it('omits scope fields from the persisted course-index so main decodeTronClassCourseIndex still accepts it', async () => {
    const { source, bindings, reader } = setup();
    const index = await createTronClassCourseIndexReader({ source, bindings })('platform:pa_fixture');
    for (const field of ['semesterCode', 'academicYear', 'startDate', 'endDate', 'courseType', 'courseScope']) {
      expect(index.courses[0]).not.toHaveProperty(field);
    }
    const published = {
      kind: 'course-index' as const,
      revision: 'a'.repeat(32),
      fetchedAt: '2026-12-11T00:00:00.000Z',
      courses: index.courses,
      errors: [],
      partial: false,
    };
    expect(decodeTronClassCourseIndex(published)).toEqual(published);
    const snapshot = await reader('platform:pa_fixture', { include: {} });
    expect(snapshot.courses[0].semesterCode).toBe(currentSemester);
    expect(decodeTronClassCourseIndex({
      ...published,
      courses: [{ ...index.courses[0], semesterCode: currentSemester }],
    })).toBeNull();
  });

  it('preserves verified dated meetings and marks incomplete timing reads without losing the course list', async () => {
    const { reader, source, bindings } = setup();
    const datedMeetings = [{ date: '2026-12-19', startTime: '09:25', endTime: '11:15', location: '教室 A' }];
    vi.mocked(source.fetchCourses).mockImplementation(async (_, options) => options.status === 'ongoing'
      ? [{ ...course, datedMeetings }, { ...course, id: 102, scheduleReadError: 'unavailable' }] : []);
    const index = await createTronClassCourseIndexReader({ bindings, source })('platform:owner', undefined, binding.revision, true);
    expect(index.courses.map(item => item.id)).toEqual([101, 102]);
    expect(index.courses[0].datedMeetings).toEqual(datedMeetings);
    expect(index.courses[1]).not.toHaveProperty('scheduleReadError');
    expect(index.partial).toBe(true);
    expect(index.errors).toEqual([{ courseId: null, area: 'courses', message: '部分課程的上課時間尚未完整讀取，請重新整理。' }]);
    vi.mocked(source.fetchHomeworkPage).mockImplementation(async (_cookies, courseId) => ({
      ok: true, value: {
        homework_activities: [{ ...assignment, id: 200 + courseId, course_id: courseId }],
        total: 1,
      },
    }));
    const snapshot = await reader('platform:owner', { revision: binding.revision });
    expect(snapshot.courses[0].datedMeetings).toEqual(datedMeetings);
    expect(snapshot.partial).toBe(false);
    expect(snapshot.errors).toEqual([]);
  });

  it('does not treat leftover timetable read errors as missing homework during a coursework overview', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_, options) => options.status === 'ongoing'
      ? [{ ...course, datedMeetings: [{ date: '2026-12-19', startTime: '09:25', endTime: '11:15' }],
        scheduleReadError: 'unavailable' }] : []);
    const snapshot = await reader('platform:owner', { revision: binding.revision, overviewContents: true });
    expect(snapshot.homework).toHaveLength(1);
    expect(snapshot.partial).toBe(false);
    expect(snapshot.errors).toEqual([]);
    expect(vi.mocked(source.fetchCourses).mock.calls.every(([, query]) => query.includeSchedule === undefined)).toBe(true);
  });

  it('retains successful empty dated reads but does not publish invalid occurrences as complete', async () => {
    const { bindings, source } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_, options) => options.status === 'ongoing'
      ? [{ ...course, datedMeetings: [] }, { ...course, id: 102, classroom_schedule: '週一 09:00–10:00',
        datedMeetings: [{ date: '2026-02-30', startTime: '09:00', endTime: '10:00' }] }] : []);
    const index = await createTronClassCourseIndexReader({ bindings, source })('platform:owner', undefined, binding.revision, true);
    expect(index.courses[0].datedMeetings).toEqual([]);
    expect(index.courses[1]).not.toHaveProperty('datedMeetings');
    expect(index.courses[1]).not.toHaveProperty('schedule');
    expect(index.courses[1]).not.toHaveProperty('scheduleText');
    expect(index.partial).toBe(true);
  });

  it('keeps listed schedules and private feeds without refreshing the timetable in a coursework overview', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_, options) => options.status === 'ongoing'
      ? [{ ...course, classroom_schedule: '週一 09:00–10:00' }, { ...course, id: 102 }] : []);
    vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, id, query) => ({
      ok: true, value: query ? [] : [{ id: 701, course_id: id, type: 'survey', title: '課程問卷' }],
    }));
    const result = await reader('platform:owner', { revision: binding.revision, overviewContents: true });
    expect(result.otherActivities?.map(item => item.courseId).sort()).toEqual([101, 102]);
    expect(result.courses[0].schedule).toBe('週一 09:00–10:00');
    expect(result.courses[1].schedule).toBeUndefined();
    expect(vi.mocked(source.fetchCourseAnnouncements).mock.calls.map(call => call[1]).sort()).toEqual([101, 102]);
    expect(source.fetchActivities).toHaveBeenCalledTimes(4);
    expect(vi.mocked(source.fetchCourses).mock.calls.every(([, query]) => query.includeSchedule === undefined)).toBe(true);
  });

  it('reads the historical directory without starting feeds and restricts historical work to the selected course', async () => {
    const { reader, source, bindings } = setup();
    const owner = 'platform:owner', revision = binding.revision;
    vi.mocked(source.fetchCourses).mockImplementation(async (_, { status }) => status === 'ended'
      ? [{ ...course, id: 701, status }, { ...course, id: 702, status }] : [course]);
    const index = await createTronClassCourseIndexReader({ source, bindings })(owner, undefined, revision, 'ended');
    expect(index.courses.map(item => item.id)).toEqual([701, 702]);
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
    expect(source.fetchActivities).not.toHaveBeenCalled();
    const result = await reader(owner, { revision, courseId: 702, coursePeriod: 'ended' });
    expect(result.courses.map(item => item.id)).toEqual([701, 702]);
    expect(vi.mocked(source.fetchHomeworkPage).mock.calls.map(args => args[1])).toEqual([702]);
    expect(vi.mocked(source.fetchActivities).mock.calls.map(args => args[1])).toEqual([702, 702]);
    expect(source.fetchSiteAnnouncements).not.toHaveBeenCalled();
    await expect(reader(owner, { revision, courseId: course.id, coursePeriod: 'ended' }))
      .rejects.toMatchObject({ code: 'TRONCLASS_COURSE_NOT_FOUND' });
    await expect(reader(owner, { revision, courseId: 702, coursePeriod: 'ended' }, undefined, { binding, assertGrant: vi.fn() }))
      .rejects.toMatchObject({ code: 'TRONCLASS_INVALID_INPUT' });
    expect(vi.mocked(source.fetchCourses).mock.calls.map(call => call[1].status)).toEqual(['ended', 'ended', 'ended']);
  });

  it('shows visible school-wide notices only in the campus overview, including with no courses', async () => {
    const { reader, bindings, source } = setup();
    const notice = { id: 45, title: '校園日', content: '<b>下午一點</b>', published: true, href: 'https://untrusted.invalid/' };
    vi.mocked(source.fetchSiteAnnouncements).mockResolvedValue({ ok: true, value: [
      notice, { ...notice, id: 46, course_id: 999 }, { ...notice, id: 47, data: { course_id: 101 } },
      { ...notice, id: 48, is_hidden: true }, { ...notice, id: 49, publish_time: '2099-01-01T00:00:00Z' },
      { ...notice, id: 50 }, { ...notice, id: 50, hidden: true },
    ] });
    await reader('platform:owner', { courseId: 101, revision: binding.revision });
    await reader('platform:owner', { courseId: 101, include: { announcements: true } });
    expect(source.fetchSiteAnnouncements).not.toHaveBeenCalled();
    vi.mocked(source.fetchCourses).mockResolvedValue([]);
    const result = await reader('platform:owner', { revision: binding.revision, overviewContents: true });
    expect(result.announcements).toEqual([{ id: 'site:45', title: '校園日', courseId: null, courseName: '全校公告',
      content: '下午一點', publishedAt: null, source: 'site', href: 'https://tronclass.pu.edu.tw/' }]);
    expect(bindings.assertCurrent).toHaveBeenLastCalledWith('platform:owner', binding.revision, binding.userId);
  });

  it('does not read homework for TronClass non-course spaces', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_, options) => options.status === 'ongoing'
      ? [course, { id: 109, name: '115(1) 學生學習社群', semester: null, status: 'ongoing' }] : []);
    const snapshot = await reader('platform:owner', { revision: binding.revision });
    expect(snapshot.courses.map(item => item.id)).toEqual([101, 109]);
    expect(vi.mocked(source.fetchHomeworkPage).mock.calls.map(call => call[1])).toEqual([101]);
    expect(snapshot.errors).toEqual([]);
  });

  it('reads homework and contents for every listed course instead of marking a display cap as a failed source', async () => {
    const { reader, source } = setup();
    const rows = Array.from({ length: 41 }, (_, index) => ({
      ...course, id: 101 + index, name: `課程${index + 1}`,
    }));
    vi.mocked(source.fetchCourses).mockImplementation(async (_, options) => options.status === 'ongoing' ? rows : []);
    vi.mocked(source.fetchHomeworkPage).mockImplementation(async (_cookies, courseId) => ({
      ok: true, value: {
        homework_activities: [{ ...assignment, id: 1000 + courseId, course_id: courseId, title: `作業${courseId}` }],
        total: 1,
      },
    }));
    vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, courseId, query) => ({
      ok: true,
      value: query === 'type=courseware_activity'
        ? [{ id: 3000 + courseId, course_id: courseId, title: `講義${courseId}`, type: 'material' }]
        : [],
    }));
    const snapshot = await reader('platform:owner', { revision: binding.revision, overviewContents: true });
    expect(vi.mocked(source.fetchHomeworkPage).mock.calls.map(call => call[1]).sort((a, b) => a - b))
      .toEqual(rows.map(row => row.id));
    expect(vi.mocked(source.fetchCourseAnnouncements).mock.calls.map(call => call[1]).sort((a, b) => a - b))
      .toEqual(rows.map(row => row.id));
    expect(snapshot.homework).toHaveLength(41);
    expect(snapshot.materials.map(item => item.courseId).filter((id): id is number => id != null).sort((a, b) => a - b))
      .toEqual(rows.map(row => row.id));
    expect(snapshot.partial).toBe(false);
    expect(snapshot.errors).toEqual([]);
  });

  it('returns already-read coursework as a named partial when the remaining budget is exhausted', async () => {
    vi.useFakeTimers();
    const { source, bindings } = setup();
    const rows = Array.from({ length: 80 }, (_, index) => ({
      ...course, id: 101 + index, name: `課程${index + 1}`,
    }));
    vi.mocked(source.fetchCourses).mockImplementation(async (_, options) => options.status === 'ongoing' ? rows : []);
    let inFlight = 0;
    let peak = 0;
    vi.mocked(source.fetchHomeworkPage).mockImplementation((_cookies, courseId, _page, _size, options) => {
      if (courseId <= 103) {
        return Promise.resolve({
          ok: true as const,
          value: {
            homework_activities: [{ ...assignment, id: 1000 + courseId, course_id: courseId, title: `作業${courseId}` }],
            total: 1,
          },
        });
      }
      inFlight += 1;
      peak = Math.max(peak, inFlight);
      return new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => {
          inFlight -= 1;
          reject(new Error('private transport cancellation'));
        }, { once: true });
      });
    });
    const pending = createTronClassIntegrationReader({ source, bindings, budgetMs: 100 })(
      'platform:owner',
      { revision: binding.revision, overviewContents: true },
    );
    await vi.advanceTimersByTimeAsync(0);
    expect(peak).toBe(3);
    await vi.advanceTimersByTimeAsync(100);
    const snapshot = await pending;
    expect(snapshot.partial).toBe(true);
    expect(snapshot.homework.map(item => item.courseId).sort((a, b) => a - b)).toEqual([101, 102, 103]);
    expect(snapshot.errors.some(error => error.courseId === 180 && error.area === 'homework')).toBe(true);
    expect(snapshot.errors.some(error => error.area === 'announcements')).toBe(true);
    expect(snapshot.errors.some(error => error.area === 'materials')).toBe(true);
    expect(peak).toBe(3);
  });

  it('does not release a budget-limited snapshot after the bound identity is replaced', async () => {
    vi.useFakeTimers();
    const { source, bindings } = setup();
    vi.mocked(source.fetchHomeworkPage).mockImplementation((_cookies, _course, _page, _size, options) =>
      new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => reject(new Error('private transport cancellation')), { once: true });
      }));
    bindings.assertCurrent.mockImplementation(async () => {
      if (Date.now() >= 100) throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
    });
    const pending = createTronClassIntegrationReader({ source, bindings, budgetMs: 100 })(
      'platform:pa_fixture',
      { revision: binding.revision },
    );
    const result = expect(pending).rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED' });
    await vi.advanceTimersByTimeAsync(100);
    await result;
  });

  it('bounds a stalled identity check after the course directory is ready', async () => {
    vi.useFakeTimers();
    const { source, bindings } = setup();
    let directoryReady = false;
    vi.mocked(source.fetchCourses).mockImplementation(async (_, options) => {
      directoryReady = true;
      return options.status === 'ongoing' ? [course] : [];
    });
    bindings.assertCurrent.mockImplementation(async () => {
      if (directoryReady) return new Promise(() => {});
    });
    const pending = createTronClassIntegrationReader({ source, bindings, budgetMs: 100 })('platform:pa_fixture');
    const result = expect(pending).rejects.toMatchObject({ code: 'TRONCLASS_READ_TIMEOUT' });
    await vi.advanceTimersByTimeAsync(101);
    await result;
  });

  it('preserves the other verified coursework when only the school-wide announcement feed fails', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchSiteAnnouncements).mockResolvedValue({ ok: false, status: 503 });
    const result = await reader('platform:owner', { revision: binding.revision, overviewContents: true });
    expect(result.courses[0].id).toBe(course.id);
    expect(result).toMatchObject({ partial: true, errors: [{ courseId: null, area: 'announcements' }] });
  });

  it.each([
    [{ role: 'student' }, 'student'],
    [{ role: 'teacher' }, 'teacher'],
    [{ enroll_role: 'teacher' }, 'teacher'],
    [{ role: 'teacher', enroll_role: 'teacher' }, 'teacher'],
    [{ role: 'student', enroll_role: 'teacher' }, 'unknown'],
    [{ role: null, enroll_role: 'teacher' }, 'unknown'],
    [{ role: 'ta' }, 'unknown'],
    [{}, 'student'],
  ])('preserves course-scoped context without granting membership: %j', async (fields, courseRole) => {
    const { source, bindings, reader } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, options) =>
      options.status === 'ongoing' ? [{ ...course, ...fields }] : []);
    const index = await createTronClassCourseIndexReader({ source, bindings })('platform:pa_fixture');
    expect(index.courses[0]).toMatchObject({ id: course.id, courseRole });
    expect(index.courses[0]).not.toHaveProperty('enroll_role');
    expect(index.courses[0].studentAuthorized).toBe(courseRole === 'student' ? true : undefined);
    const snapshot = await reader('platform:pa_fixture', { include: {} });
    expect(snapshot.courses[0]).toMatchObject({ id: course.id, courseRole });
    expect(snapshot.courses[0]).not.toHaveProperty('role');
  });

  it('does not pick a role when two source feeds disagree about the same course', async () => {
    const { source, bindings } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, options) =>
      [{ ...course, role: options.status === 'ongoing' ? 'teacher' : 'student' }]);
    const index = await createTronClassCourseIndexReader({ source, bindings })('platform:pa_fixture');
    expect(index.courses).toHaveLength(1);
    expect(index.courses[0]).toMatchObject({ id: course.id, courseRole: 'unknown' });
    expect(index.courses[0]).not.toHaveProperty('studentAuthorized');
    expect(authorizedTronClassStudentCourse(index.courses[0])).toBe(false);
  });

  it.each([
    [{}, 'teacher'],
    [{ role: 'teacher' }, 'teacher'],
    [{ role: 'student' }, 'unknown'],
    [{ role: 'ta' }, 'unknown'],
  ])('marks a course as teaching when the bound TronClass user is one of its instructors: %j', async (fields, courseRole) => {
    const { source, bindings, reader } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, options) => options.status === 'ongoing'
      ? [{ ...course, ...fields, teachers: [{ id: binding.userId, name: '林老師' }] },
        { ...course, id: 102, teachers: [{ id: 999, name: '另一位老師' }] }] : []);
    const index = await createTronClassCourseIndexReader({ source, bindings })('platform:pa_fixture');
    expect(index.courses.map(item => item.courseRole)).toEqual([courseRole, 'student']);
    const snapshot = await reader('platform:pa_fixture', { include: {} });
    expect(snapshot.courses.map(item => item.courseRole)).toEqual([courseRole, 'student']);
  });

  const others = (count: number) => Array.from({ length: count }, (_, index) => ({ id: 900 + index, name: `老師${index}` }));
  const me = { id: binding.userId, name: '林老師' };
  it.each([
    ['only the instructors alias lists the user', { instructors: [me], teachers: [] }, 'teacher', 'teacher'],
    ['only the teachers alias lists the user', { instructors: [], teachers: [me] }, 'teacher', 'teacher'],
    ['the user is the 31st instructor', { instructors: others(30).concat(me), teachers: others(30).concat(me) }, 'teacher', 'teacher'],
    ['an explicit student role sits beside the user\'s instructor id', { role: 'student', instructors: [me], teachers: [] }, 'unknown', null],
    ['a TA role sits beside the user\'s instructor id', { role: 'ta', instructors: [], teachers: [me] }, 'unknown', null],
    ['the instructor list is too long to rule the user out', { instructors: others(201), teachers: [] }, 'unknown', 'incomplete'],
    ['the instructor list is malformed', { instructors: 'unreadable', teachers: [] }, 'unknown', 'incomplete'],
    ['an explicit student is taught by someone else', { role: 'student', instructors: others(2), teachers: others(2) }, 'student', 'student'],
    ['an explicit teacher is not listed', { role: 'teacher', instructors: others(2), teachers: others(2) }, 'teacher', 'teacher'],
    ['no role field and someone else teaches', { instructors: others(2), teachers: others(2) }, 'student', 'student'],
  ])('decides the same course role as sign-in matching when %s', async (_case, fields, courseRole, matched) => {
    const { source, bindings } = setup();
    const row = { ...course, ...fields };
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, options) => options.status === 'ongoing' ? [row] : []);
    const index = await createTronClassCourseIndexReader({ source, bindings })('platform:pa_fixture');
    expect(index.courses[0].courseRole).toBe(courseRole);
    expect(index.courses[0].studentAuthorized).toBe(courseRole === 'student' ? true : undefined);
    const result = matchTronClassCourses([row], binding.userId);
    if (matched === 'incomplete') expect(result).toEqual({ matches: [], complete: false });
    else expect(result.matches.map(match => match.role)).toEqual(matched ? [matched] : []);
    // Sign-in matching only calls a course taught when the reader shows it as teaching.
    expect(result.matches.some(match => match.role === 'teacher')).toBe(courseRole === 'teacher');
  });

  it('does not infer student from a listed course that omits instructor aliases', async () => {
    const { source, bindings } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, options) => options.status === 'ongoing'
      ? [{ id: 101, name: '資料庫管理', course_code: 'CS01', semester: { name: '115-1' }, status: 'ongoing' }] : []);
    const index = await createTronClassCourseIndexReader({ source, bindings })('platform:pa_fixture');
    expect(index.courses[0].courseRole).toBe('unknown');
    expect(index.courses[0]).not.toHaveProperty('studentAuthorized');
  });

  it('never treats a teacher name match as teaching', async () => {
    const { source, bindings } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, options) => options.status === 'ongoing'
      ? [{ ...course, teachers: [{ id: 999, name: binding.userName }] }] : []);
    const index = await createTronClassCourseIndexReader({ source, bindings })('platform:pa_fixture');
    expect(index.courses[0].courseRole).toBe('student');
  });

  it.each([
    [{ role: 'student' }, 'student'], [{ enroll_role: 'teacher' }, 'teacher'], [{}, 'student'],
    [{ role: 'student', enroll_role: 'teacher' }, 'unknown'], [{ role: 'assistant' }, 'unknown'],
  ])('derives the same course context from scraper-normalized rows %j', async (patch, expected) => {
    const { reader, source, bindings } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, options) => options.status === 'ongoing'
      ? [normalizeTcCourse({ ...course, ...patch, classroom_schedule: ['每週三下午', '教室另行公告'] }, 'ongoing')] : []);
    const snapshot = await reader('platform:pa_fixture');
    expect(snapshot.courses[0]).toMatchObject({ courseRole: expected, schedule: '每週三下午、教室另行公告' });
    const index = await createTronClassCourseIndexReader({ source, bindings })('platform:pa_fixture');
    expect(index.courses[0]).toMatchObject({
      id: snapshot.courses[0].id,
      courseRole: snapshot.courses[0].courseRole,
      schedule: snapshot.courses[0].schedule,
    });
    for (const field of ['semesterCode', 'academicYear', 'startDate', 'endDate', 'courseType', 'courseScope'] as const) {
      expect(index.courses[0]).not.toHaveProperty(field);
    }
  });

  it('keeps conflicting ongoing/upcoming course roles unknown', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, options) => [
      { ...course, role: options.status === 'ongoing' ? 'student' : 'teacher' },
    ]);
    const snapshot = await reader('platform:pa_fixture');
    expect(snapshot.courses).toEqual([
      expect.objectContaining({ id: course.id, courseRole: 'unknown' }),
    ]);
    expect(snapshot.courses[0]).not.toHaveProperty('studentAuthorized');
  });

  it.each([
    ['student', 'teacher'],
    ['teacher', 'student'],
    ['student', 'unknown'],
    ['unknown', 'student'],
  ] as const)('does not inherit a homework grant when ongoing is %s and upcoming is %s', async (ongoing, upcoming) => {
    const { reader, source, bindings } = setup();
    const sourceRole = (value: typeof ongoing) => value === 'unknown' ? 'assistant' : value;
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, options) => [
      { ...course, role: options.status === 'ongoing' ? sourceRole(ongoing) : sourceRole(upcoming) },
    ]);
    const index = await createTronClassCourseIndexReader({ source, bindings })('platform:pa_fixture');
    expect(index.courses[0]).toMatchObject({ id: course.id, courseRole: 'unknown' });
    expect(index.courses[0]).not.toHaveProperty('studentAuthorized');
    expect(authorizedTronClassStudentCourse(index.courses[0])).toBe(false);
    const result = await reader('platform:pa_fixture', {
      courseId: course.id, requireCompleteCourses: true,
      acceptCourseIndex: selected => selected.courses.some(item =>
        item.id === course.id && authorizedTronClassStudentCourse(item)),
      include: { homework: true, announcements: true, materials: true },
    });
    expect(result.homework).toEqual([]);
    expect(result.announcements).toEqual([]);
    expect(result.materials).toEqual([]);
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
    expect(source.fetchActivities).not.toHaveBeenCalled();
    expect(source.fetchCourseAnnouncements).not.toHaveBeenCalled();
  });

  it('keeps a homework grant when both feeds still authorize the bound student', async () => {
    const { source, bindings } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async () => [{ ...course, role: 'student' }]);
    const index = await createTronClassCourseIndexReader({ source, bindings })('platform:pa_fixture');
    expect(index.courses[0]).toMatchObject({ courseRole: 'student', studentAuthorized: true });
    expect(authorizedTronClassStudentCourse(index.courses[0])).toBe(true);
  });

  it('rechecks the exact bound school user before the next source request', async () => {
    const { reader, source, bindings } = setup();
    let currentUser = binding.userId;
    bindings.assertCurrent.mockImplementation(async (...args: unknown[]) => {
      if (args[2] !== currentUser) throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
    });
    vi.mocked(source.fetchCourses).mockImplementationOnce(async () => {
      currentUser = 99;
      return [{ ...course, role: 'student' }];
    });
    await expect(reader('platform:pa_fixture')).rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED' });
    expect(source.fetchCourses).toHaveBeenCalledTimes(1);
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
  });

  describe('reads with an authorized Agent binding snapshot', () => {
    const owner = 'platform:pa_fixture';
    const replacement = { ...binding, revision: 'revision_9876543210', cookies: { session: 'replacement-fixture' } };
    const grant = { revision: binding.revision, version: 'a'.repeat(32), updatedAt: null,
      permissions: { readCourseData: true, downloadMaterials: true, prepareHomework: false } };
    const grants = { get: vi.fn(async () => grant), require: vi.fn(async () => grant), assertCurrent: vi.fn(async () => {}) };
    function setupAgent(beforeRead?: (attempt: number) => void) {
      const { reader, bindings, source } = setup();
      let attempts = 0;
      const service = createTronClassAgentService({ grants, bindings, read: (...args) => {
        beforeRead?.(++attempts);
        return reader(...args);
      } });
      return { service, bindings, source };
    }

    it.each(['查玩課雲作業', '查玩課雲公告', '查玩課雲教材', '下載玩課雲教材'])(
      'rejects a replacement loaded after grant verification for explicit course reads of %s', async question => {
        const { service, bindings, source } = setupAgent();
        bindings.requireBinding.mockResolvedValue(replacement);
        await expect(service.ask(owner, { question, courseId: course.id, revision: binding.revision })).rejects.toMatchObject({
          code: 'TRONCLASS_BINDING_CHANGED',
        });
        expect(source.fetchCourses).not.toHaveBeenCalled();
        expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
        expect(source.fetchCourseAnnouncements).not.toHaveBeenCalled();
        expect(source.fetchActivities).not.toHaveBeenCalled();
      },
    );

    it.each([
      ['explicit', { courseId: course.id, revision: binding.revision }, 1, 0],
      ['automatic before the final index', {}, 3, 4],
      ['automatic before private feeds', {}, null, 6],
    ] as const)('rejects a stale %s read before the next school request', async (_stage, selection, changeOnRead, expectedCalls) => {
      let current = binding;
      const { service, bindings, source } = setupAgent(attempt => {
        if (attempt === changeOnRead) current = replacement;
      });
      bindings.requireBinding.mockImplementation(async () => current);
      bindings.assertCurrent.mockImplementation(async (_owner, revision) => {
        if (revision !== current.revision) throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
      });
      let calls = 0;
      vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, options) => {
        if (++calls === expectedCalls && changeOnRead === null) current = replacement;
        return options.status === 'ongoing' ? [course] : [];
      });
      await expect(service.ask(owner, { question: '查玩課雲『資料庫管理』公告', ...selection }))
        .rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED' });
      expect(bindings.requireBinding).toHaveBeenCalledExactlyOnceWith(owner, binding.revision);
      expect(source.fetchCourses).toHaveBeenCalledTimes(expectedCalls);
      for (const [cookies] of vi.mocked(source.fetchCourses).mock.calls) expect(cookies).toBe(binding.cookies);
      expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
      expect(source.fetchCourseAnnouncements).not.toHaveBeenCalled();
      expect(source.fetchActivities).not.toHaveBeenCalled();
    });

    it('uses the same authorized session for a valid explicit course read', async () => {
      const { service, bindings, source } = setupAgent();
      bindings.requireBinding.mockResolvedValueOnce(binding).mockResolvedValue(replacement);
      await expect(service.ask(owner, { question: '查玩課雲公告', courseId: course.id, revision: binding.revision })).resolves.toMatchObject({
        intent: 'announcements', selection: null, revision: binding.revision,
      });
      expect(bindings.requireBinding).toHaveBeenCalledExactlyOnceWith(owner, binding.revision);
      expect(source.fetchCourseAnnouncements).toHaveBeenCalledExactlyOnceWith(binding.cookies, course.id, expect.anything());
    });
  });

  it('returns available schedule text to timetable clients while preserving the legacy index shape', async () => {
    const { source, bindings } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, query) => query.status === 'ongoing'
      ? [{ ...course, classroom_schedule: '週二 10:10–12:00 資訊樓' }, { ...course, id: 102, classroom_schedule: null }]
      : []);
    const read = createTronClassCourseIndexReader({ source, bindings });
    const oldIndex = await read('platform:pa_fixture', undefined, binding.revision);
    expect(oldIndex.courses[0]).not.toHaveProperty('scheduleText');
    const index = await read('platform:pa_fixture', undefined, binding.revision, true);
    expect(index.courses[0].scheduleText).toBe('週二 10:10–12:00 資訊樓');
    expect(index.courses[1]).not.toHaveProperty('scheduleText');
  });

  it('normalizes listed schedule arrays while only the explicit timetable index requests enrichment', async () => {
    const { reader, source, bindings } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, query) => query.status === 'ongoing'
      ? [{ ...course, classroom_schedule: ['週一 09:00–10:00 資訊館', '週六 18:00–20:50 任垣樓'] }]
      : []);
    const index = await createTronClassCourseIndexReader({ source, bindings })('platform:pa_fixture', undefined, binding.revision, true);
    expect(vi.mocked(source.fetchCourses).mock.calls.every(([, query]) => query.includeSchedule === true)).toBe(true);
    vi.mocked(source.fetchCourses).mockClear();
    const snapshot = await reader('platform:pa_fixture');
    expect(index.courses[0].scheduleText).toBe('週一 09:00–10:00 資訊館、週六 18:00–20:50 任垣樓');
    expect(snapshot.courses[0].schedule).toBe(index.courses[0].scheduleText);
    expect(snapshot.courses[0]).not.toHaveProperty('scheduleText');
    expect(vi.mocked(source.fetchCourses).mock.calls.every(([, query]) => query.includeSchedule === undefined)).toBe(true);
  });

  it.each<TronClassSnapshotReadOptions>([
    {},
    { revision: binding.revision, overviewContents: true },
    { include: { homework: true, announcements: true } },
    { courseId: course.id },
  ])('refreshes direct coursework membership without requesting a timetable: %j', async options => {
    const { reader, source } = setup();
    const result = await reader('platform:pa_fixture', options);
    expect(vi.mocked(source.fetchCourses).mock.calls.map(([, query]) => query)).toEqual([
      { userId: binding.userId, status: 'ongoing' },
      { userId: binding.userId, status: 'upcoming' },
    ]);
    expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(1);
    expect(result.homework).toHaveLength(1);
  });

  it('keeps scoped Agent and course-picker reads free of timetable enrichment', async () => {
    const { reader, source, bindings } = setup();
    await reader('platform:pa_fixture', {}, undefined, { binding, assertGrant: vi.fn() });
    await createTronClassCourseIndexReader({ source, bindings })('platform:pa_fixture');
    expect(vi.mocked(source.fetchCourses).mock.calls.every(([, query]) => query.includeSchedule === undefined)).toBe(true);
  });

  it('returns a separate course index while an overview homework request is still waiting', async () => {
    const { reader, source, bindings } = setup();
    let finish!: (value: LmsReadResult<LmsHomeworkPage>) => void;
    vi.mocked(source.fetchHomeworkPage).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const overview = reader('platform:pa_fixture');
    await vi.waitFor(() => expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(1));
    const index = await createTronClassCourseIndexReader({ source, bindings })('platform:pa_fixture');
    expect(index).toMatchObject({ kind: 'course-index', revision: binding.revision,
      courses: [{ id: 101, name: course.name }], errors: [], partial: false });
    expect(Object.keys(index).sort()).toEqual(['courses', 'errors', 'fetchedAt', 'kind', 'partial', 'revision']);
    expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(1);
    expect(source.fetchActivities).not.toHaveBeenCalled();
    expect(JSON.stringify(index)).not.toMatch(/private-cookie|homework|materials|announcements/);
    finish({ ok: true, value: { homework_activities: [assignment], total: 1 } });
    expect((await overview).homework).toHaveLength(1);
  });

  it('keeps course-index coverage separate from homework coverage when upcoming courses fail', async () => {
    const { source, bindings } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, query) => {
      if (query.status === 'upcoming') throw new Error('temporary school failure');
      return [course];
    });
    const index = await createTronClassCourseIndexReader({ source, bindings })('platform:pa_fixture');
    expect(index).toMatchObject({ kind: 'course-index', partial: true, courses: [{ id: 101 }],
      errors: [{ courseId: null, area: 'courses' }] });
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
  });

  it.each([true, false])('classifies a missing scoped course by directory completeness (partial=%s)', async partial => {
    const { reader, source } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, query) => {
      if (query.status === 'ongoing') return [course];
      if (partial) throw new Error('temporary school failure');
      return [];
    });
    await expect(reader('platform:pa_fixture', { courseId: 102,
      include: { homework: true, announcements: true, materials: true } })).rejects.toMatchObject({
      status: partial ? 503 : 403,
      code: partial ? 'TRONCLASS_SOURCE_UNAVAILABLE' : 'TRONCLASS_COURSE_NOT_FOUND',
    });
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
    expect(source.fetchActivities).not.toHaveBeenCalled();
    expect(source.fetchCourseAnnouncements).not.toHaveBeenCalled();
    expect(source.fetchSiteAnnouncements).not.toHaveBeenCalled();
  });

  it('reads only the verified scoped course when its upcoming directory is incomplete', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, query) => {
      if (query.status === 'upcoming') throw new Error('temporary school failure');
      return [course];
    });
    const result = await reader('platform:pa_fixture', { courseId: 101, include: { homework: true } });
    expect(result).toMatchObject({ partial: true, homework: [{ id: 201, courseId: 101 }],
      errors: [{ area: 'courses' }] });
    expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(1);
    expect(source.fetchActivities).not.toHaveBeenCalled();
    expect(source.fetchCourseAnnouncements).not.toHaveBeenCalled();
  });

  it('can retry the same course link after a temporary failure to list upcoming courses', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchCourses)
      .mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('temporary school failure'))
      .mockResolvedValueOnce([]).mockResolvedValueOnce([course])
      .mockResolvedValueOnce([]).mockResolvedValueOnce([]);
    const openCourse = () => reader('platform:pa_fixture', { courseId: course.id });
    await expect(openCourse()).rejects.toMatchObject({ status: 503, code: 'TRONCLASS_SOURCE_UNAVAILABLE' });
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
    expect(source.fetchActivities).not.toHaveBeenCalled();
    await expect(openCourse()).resolves.toMatchObject({ homework: [{ id: assignment.id }] });
    await expect(openCourse()).rejects.toMatchObject({ status: 403, code: 'TRONCLASS_COURSE_NOT_FOUND' });
    expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(1);
  });

  it('stops a guarded scoped read before contacting any private data feeds when the index becomes partial', async () => {
    const { reader, source } = setup();
    let upcomingReads = 0;
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, query) => {
      if (query.status === 'ongoing') return [course];
      if (++upcomingReads === 1) return [];
      throw new Error('temporary school failure');
    });
    const index = await reader('platform:pa_fixture', { include: {} });
    expect(index).toMatchObject({ partial: false, courses: [{ id: 101 }] });

    const result = await reader('platform:pa_fixture', { courseId: 101, requireCompleteCourses: true,
      include: { homework: true, announcements: true, materials: true } });
    expect(result).toMatchObject({ partial: true, courses: [{ id: 101 }], errors: [{ area: 'courses' }],
      homework: [], announcements: [], materials: [] });
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
    expect(source.fetchActivities).not.toHaveBeenCalled();
    expect(source.fetchCourseAnnouncements).not.toHaveBeenCalled();
    expect(source.fetchSiteAnnouncements).not.toHaveBeenCalled();
  });

  it('does not contact private data feeds when the current complete index fails the selection check', async () => {
    const { reader, source } = setup();
    const acceptCourseIndex = vi.fn(() => false);
    const result = await reader('platform:pa_fixture', { courseId: 101, requireCompleteCourses: true, acceptCourseIndex,
      include: { homework: true, announcements: true, materials: true } });
    expect(acceptCourseIndex).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
      courses: expect.arrayContaining([expect.objectContaining({ id: 101 })]), partial: false, errors: [],
    }));
    expect(result).toMatchObject({ partial: false, homework: [], announcements: [], materials: [] });
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
    expect(source.fetchActivities).not.toHaveBeenCalled();
    expect(source.fetchCourseAnnouncements).not.toHaveBeenCalled();
    expect(source.fetchSiteAnnouncements).not.toHaveBeenCalled();
  });

  it('rejects a course index if the school binding changes during its course reads', async () => {
    const { source, bindings } = setup();
    bindings.assertCurrent.mockResolvedValueOnce(undefined).mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new NuniError(409, 'TRONCLASS_BINDING_CHANGED'));
    await expect(createTronClassCourseIndexReader({ source, bindings })('platform:pa_fixture'))
      .rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED' });
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
  });

  it('cancels a stalled course-index read and does not dispatch homework after its deadline', async () => {
    vi.useFakeTimers();
    const { source, bindings } = setup();
    vi.mocked(source.fetchCourses).mockImplementationOnce(() => new Promise(() => undefined));
    const result = expect(createTronClassCourseIndexReader({ source, bindings, budgetMs: 100 })('platform:pa_fixture'))
      .rejects.toMatchObject({ code: 'TRONCLASS_READ_TIMEOUT' });
    await vi.advanceTimersByTimeAsync(100);
    await result;
    expect(vi.mocked(source.fetchCourses).mock.calls[0][2]?.signal?.aborted).toBe(true);
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
  });

  it('uses the verified binding without a school portal and never exposes its cookies', async () => {
    const { reader, bindings, source } = setup();
    const result = await reader('platform:pa_fixture');
    expect(bindings.requireBinding).toHaveBeenCalledWith('platform:pa_fixture', undefined);
    expect(source.fetchCourses).toHaveBeenCalledWith(binding.cookies, { userId: 12, status: 'ongoing' },
      { signal: expect.any(AbortSignal), timeoutMs: expect.any(Number) });
    expect(result).toMatchObject({ revision: binding.revision, partial: false, homework: [{ id: 201, submitted: false, description: '請上傳報告' }] });
    expect(JSON.stringify(result)).not.toContain('private-cookie');
    expect(source.fetchActivities).not.toHaveBeenCalled();
  });

  it('does not call a missing submission flag an unsubmitted assignment', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchHomeworkPage).mockResolvedValue({ ok: true, value: { homework_activities: [{ ...assignment, submitted: undefined, homework_submissions: [1] }], total: 1 } });
    expect((await reader('platform:pa_fixture')).homework[0].submitted).toBeNull();
  });

  it('interprets a school deadline without an offset in Taipei and returns an unambiguous instant', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchHomeworkPage).mockResolvedValue({ ok: true, value: {
      homework_activities: [{ ...assignment, deadline: '2026-11-20T23:59:00' }], total: 1,
    } });
    expect((await reader('platform:pa_fixture')).homework[0].deadline).toBe('2026-11-20T15:59:00.000Z');
  });

  it('loads a courseware-only material and deduplicates materials returned by both feeds', async () => {
    const { reader, source } = setup();
    const first = { id: 301, course_id: 101, title: '講義', type: 'material', uploads: [
      { name: 'notes.pdf', key: 'visible', allow_download: true },
      { name: 'private.pdf', key: 'hidden-key', allow_download: false },
    ] };
    vi.mocked(source.fetchActivities).mockImplementation(async (_cookie, _course, query) => ({ ok: true, value: query ? [first, { ...first, id: 302, title: '課件' }] : [first] }));
    const result = await reader('platform:pa_fixture', { courseId: 101 });
    expect(result.materials.map((item) => item.id)).toEqual([301, 302]);
    expect(result.materials[0].files).toEqual([
      { name: 'notes.pdf', allowDownload: true, downloadHref: 'https://tronclass.pu.edu.tw/api/uploads/visible/blob' },
      { name: 'private.pdf', allowDownload: false, downloadHref: null },
    ]);
    expect(JSON.stringify(result)).not.toContain('hidden-key');
  });

  it('reads another listed school through the read binding and links to that school, without PU downloads', async () => {
    const { source } = setup();
    const thu = { ...binding, schoolId: 'thu' };
    const bindings = { requireBinding: vi.fn(), requireReadBinding: vi.fn().mockResolvedValue(thu),
      assertCurrent: vi.fn().mockResolvedValue(undefined) };
    const material = { id: 301, course_id: 101, title: '講義', type: 'material', uploads: [
      { name: 'notes.pdf', key: 'visible', allow_download: true },
    ] };
    vi.mocked(source.fetchActivities).mockImplementation(async (_cookie, _course, query) => ({ ok: true, value: query ? [] : [material] }));
    vi.mocked(source.fetchSiteAnnouncements).mockResolvedValue({ ok: true, value: [{ id: 9, title: '全校公告' }] });
    const result = await createTronClassIntegrationReader({ bindings, source })('platform:pa_fixture', { courseId: 101 });
    expect(bindings.requireReadBinding).toHaveBeenCalledExactlyOnceWith('platform:pa_fixture', undefined);
    expect(bindings.requireBinding).not.toHaveBeenCalled();
    expect(result.courses[0].href).toBe('https://ilearn.thu.edu.tw/course/101/content');
    expect(result.homework[0].href).toBe('https://ilearn.thu.edu.tw/course/101/content#/activity/201');
    expect(result.materials[0].href).toBe('https://ilearn.thu.edu.tw/course/101/content#/activity/301');
    expect(result.materials[0].files).toEqual([{ name: 'notes.pdf', allowDownload: true, downloadHref: null }]);
    expect(JSON.stringify(result)).not.toContain('tronclass.pu.edu.tw');
    const overview = await createTronClassIntegrationReader({ bindings, source })('platform:pa_fixture',
      { revision: binding.revision, overviewContents: true });
    expect(overview.announcements.find(item => item.source === 'site')?.href).toBe('https://ilearn.thu.edu.tw/');
    expect(JSON.stringify(overview)).not.toContain('tronclass.pu.edu.tw');
  });

  it('preserves another school\'s explicit date sync and incomplete coverage without enriching its ordinary overview', async () => {
    const { source } = setup();
    const bindings = { requireBinding: vi.fn(), requireReadBinding: vi.fn().mockResolvedValue({ ...binding, schoolId: 'thu' }),
      assertCurrent: vi.fn().mockResolvedValue(undefined) };
    const datedMeetings = [{ date: '2026-12-19', startTime: '09:25', endTime: '11:15', location: '教室 A' }];
    const scheduleWindow = { startDate: '2026-12-14', endDate: '2026-12-27' };
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, options) => options.status === 'ongoing' ? [
      { ...course, datedMeetings, scheduleWindow },
      { ...course, id: 102, scheduleReadError: 'unavailable' },
    ] : []);
    const index = await createTronClassCourseIndexReader({ bindings, source })(
      'platform:pa_fixture', undefined, binding.revision, true);
    expect(index.courses[0]).toMatchObject({ href: 'https://ilearn.thu.edu.tw/course/101/content', datedMeetings, scheduleWindow });
    expect(index.courses.map(item => item.id)).toEqual([101, 102]);
    expect(index.partial).toBe(true);
    expect(index.errors).toEqual([expect.objectContaining({ area: 'courses' })]);
    expect(vi.mocked(source.fetchCourses).mock.calls.every(([, options]) => options.includeSchedule === true)).toBe(true);
    vi.mocked(source.fetchCourses).mockClear();
    await createTronClassIntegrationReader({ bindings, source })(
      'platform:pa_fixture', { revision: binding.revision, overviewContents: true });
    expect(vi.mocked(source.fetchCourses).mock.calls.every(([, options]) => options.includeSchedule === undefined)).toBe(true);
    expect(bindings.requireBinding).not.toHaveBeenCalled();
  });

  it.each(['example', 'tw-pu', ''])('refuses a read binding for an unlisted school %j before calling the school', async schoolId => {
    const { source } = setup();
    const bindings = { requireBinding: vi.fn(), requireReadBinding: vi.fn().mockResolvedValue({ ...binding, schoolId }),
      assertCurrent: vi.fn().mockResolvedValue(undefined) };
    await expect(createTronClassCourseIndexReader({ bindings, source })('platform:pa_fixture'))
      .rejects.toMatchObject({ code: 'TRONCLASS_SCHOOL_NOT_SUPPORTED' });
    expect(source.fetchCourses).not.toHaveBeenCalled();
  });

  it('keeps known course actions out of materials and indexes their trusted course entry', async () => {
    const { reader, source } = setup();
    const types = ['attendance', 'survey', 'forum', 'discussion', 'classroom', 'live'];
    vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, _courseId, query) => ({
      ok: true, value: query ? [] : [
        ...types.map((type, index) => ({ id: 701 + index, course_id: 101, title: `活動 ${index + 1}`,
          type: ` ${type.toUpperCase()} `, submitted: true, href: 'https://untrusted.invalid/action',
          data: { private_body: 'private-response' } })),
        { id: 301, course_id: 101, title: '講義', type: 'material' },
      ],
    }));
    const result = await reader('platform:pa_fixture', { courseId: 101 });
    expect(result.materials.map(row => row.id)).toEqual([301]);
    expect(result).toMatchObject({ partial: false, errors: [] });
    expect(result.otherActivities).toEqual(types.map((type, index) => ({
      id: 701 + index, courseId: 101, title: `活動 ${index + 1}`, type,
      href: 'https://tronclass.pu.edu.tw/course/101/content',
    })));
    expect(JSON.stringify(result)).not.toMatch(/private-response|untrusted\.invalid/);
  });

  it('only establishes an empty activity index from a successful selected-course feed', async () => {
    const { reader, source } = setup();
    expect((await reader('platform:pa_fixture', { courseId: 101 })).otherActivities).toEqual([]);
    expect(await reader('platform:pa_fixture')).not.toHaveProperty('otherActivities');
    vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, _courseId, query) => ({
      ok: true, value: query ? [] : [{ id: 701, course_id: 101, title: '來源未知類型', type: 'peer_review' }],
    }));
    const result = await reader('platform:pa_fixture', { courseId: 101 });
    expect(result.otherActivities).toEqual([]);
    expect(result.materials.map(row => row.id)).toEqual([701]);
  });

  it.each([{}, { materials: true }, { announcements: true }, { homework: true },
    { homework: true, announcements: true, materials: true }])(
    'does not expand an explicit permission-scoped include into school actions %j', async include => {
      const { reader, source } = setup();
      vi.mocked(source.fetchActivities).mockResolvedValue({ ok: true, value: [
        { id: 701, course_id: 101, title: 'private activity index', type: 'attendance' },
      ] });
      const result = await reader('platform:pa_fixture', { courseId: 101, include });
      expect(result).not.toHaveProperty('otherActivities');
      expect(JSON.stringify(result)).not.toContain('private activity index');
    },
  );

  it('does not attach a new category to an Agent grant even if an internal caller omitted include', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchActivities).mockResolvedValue({ ok: true, value: [
      { id: 701, course_id: 101, title: 'private activity index', type: 'attendance' },
    ] });
    const assertGrant = vi.fn().mockResolvedValue(undefined);
    const result = await reader('platform:pa_fixture', { courseId: 101 }, undefined, { binding, assertGrant });
    expect(assertGrant).toHaveBeenCalled();
    expect(result).not.toHaveProperty('otherActivities');
    expect(JSON.stringify(result)).not.toContain('private activity index');
  });

  it.each([401, 403, 404, 503])('does not turn an unavailable raw activity feed (%s) into an empty index', async status => {
    const { reader, source } = setup();
    vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, _courseId, query) => query
      ? { ok: true, value: [{ id: 701, course_id: 101, title: '未驗證補充來源', type: 'survey' }] }
      : { ok: false, status });
    const result = await reader('platform:pa_fixture', { courseId: 101 });
    expect(result).not.toHaveProperty('otherActivities');
    expect(result.partial).toBe(true);
    expect(result.errors.map(row => row.area)).toEqual(['materials', 'announcements']);
  });

  it('keeps a verified activity index when only the separate courseware feed fails', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, _courseId, query) => query
      ? { ok: false, status: 503 }
      : { ok: true, value: [{ id: 701, course_id: 101, title: '課堂點名', type: 'attendance' }] });
    const result = await reader('platform:pa_fixture', { courseId: 101 });
    expect(result.otherActivities).toEqual([{ id: 701, courseId: 101, title: '課堂點名', type: 'attendance',
      href: 'https://tronclass.pu.edu.tw/course/101/content' }]);
    expect(result.errors).toEqual([expect.objectContaining({ area: 'materials' })]);
  });

  it.each([
    { id: undefined }, { id: 0 }, { title: '' }, { title: {} }, { course_id: 102 },
    { course_id: null }, { type: '' }, { type: null },
  ])('omits an incompletely parsed activity index instead of asserting absence %j', async change => {
    const { reader, source } = setup();
    vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, _courseId, query) => ({ ok: true,
      value: query ? [] : [{ id: 701, course_id: 101, title: '課堂點名', type: 'attendance', ...change }] }));
    const result = await reader('platform:pa_fixture', { courseId: 101 });
    expect(result).not.toHaveProperty('otherActivities');
    expect(result.partial).toBe(true);
    expect(result.errors).toEqual([expect.objectContaining({ courseId: 101, message: expect.stringContaining('其他課程活動') })]);
  });

  it.each([null, [], 42])('does not infer an empty action index from a malformed row %j', async row => {
    const { reader, source } = setup();
    vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, _courseId, query) => ({ ok: true, value: query ? [] : [row] }));
    const result = await reader('platform:pa_fixture', { courseId: 101 });
    expect(result).not.toHaveProperty('otherActivities');
    expect(result.partial).toBe(true);
  });

  it('deduplicates visible actions and keeps denial evidence across both feeds', async () => {
    const { reader, source } = setup();
    const visible = { id: 701, course_id: 101, title: '公開問卷', type: 'survey' };
    const denied = { id: 702, course_id: 101, title: 'restricted-cross-feed', type: 'forum' };
    vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, _courseId, query) => ({ ok: true,
      value: query ? [visible, { ...denied, is_hidden: true }] : [visible, visible, denied,
        ...[{ published: false }, { published: 0 }, { is_hidden: 1 }, { hidden: true },
          { hidden: 'false' }, { published: 'true' }].map((flags, index) => ({
          id: 710 + index, course_id: 101, title: `restricted-${index}`, type: 'attendance', ...flags,
        }))],
    }));
    const result = await reader('platform:pa_fixture', { courseId: 101 });
    expect(result.otherActivities).toEqual([{ id: 701, courseId: 101, title: '公開問卷', type: 'survey',
      href: 'https://tronclass.pu.edu.tw/course/101/content' }]);
    expect(result.materials).toEqual([]);
    expect(JSON.stringify(result)).not.toContain('restricted-');
  });

  it.each([{ title: 'conflicting title' }, { type: 'material' }, { course_id: 102 }])(
    'does not pick a convenient copy when the same action ID conflicts across feeds %j', async change => {
      const { reader, source } = setup();
      const row = { id: 701, course_id: 101, title: '討論', type: 'forum' };
      vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, _courseId, query) => ({
        ok: true, value: [query ? { ...row, ...change } : row],
      }));
      const result = await reader('platform:pa_fixture', { courseId: 101 });
      expect(result).not.toHaveProperty('otherActivities');
      expect(result.materials).toEqual([]);
      expect(result.partial).toBe(true);
    },
  );

  it('keeps activity metadata bounded and never publishes it after the binding is replaced', async () => {
    const { reader, source, bindings } = setup();
    const rows = [{ id: 701, course_id: 101, title: '字'.repeat(350), type: 'attendance' }];
    vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, _courseId, query) => ({ ok: true, value: query ? [] : rows }));
    expect((await reader('platform:pa_fixture', { courseId: 101 })).otherActivities?.[0].title).toBe('字'.repeat(300));
    vi.mocked(source.fetchActivities).mockImplementation(async () => {
      bindings.assertCurrent.mockRejectedValue(new NuniError(409, 'TRONCLASS_BINDING_CHANGED'));
      return { ok: true, value: rows };
    });
    await expect(reader('platform:pa_fixture', { courseId: 101 })).rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED' });
  });

  it('returns only the visible course material description as bounded plain text', async () => {
    const { reader, source } = setup();
    const base = { id: 301, course_id: 101, title: '線上閱讀', type: 'page', uploads: [] };
    vi.mocked(source.fetchActivities).mockResolvedValue({ ok: true, value: [
      { ...base, data: { description: '<p>請閱讀 <strong>第 3 章</strong> &amp; 附錄</p><p>請帶課本</p><script>private-script</script>' } },
      { ...base, id: 302, description: '舊版文字' },
      { ...base, id: 303, data: { description: '字'.repeat(8_001) } },
      { ...base, id: 304 },
      { ...base, id: 305, is_hidden: true, data: { description: 'hidden-text' } },
      { ...base, id: 306, course_id: 202, data: { description: 'foreign-text' } },
    ] });
    const { materials } = await reader('platform:pa_fixture', { courseId: 101 });
    expect(materials.map(item => item.content)).toEqual([
      '請閱讀 第 3 章 & 附錄\n請帶課本', '舊版文字', '字'.repeat(7_999) + '…', undefined,
    ]);
    expect(materials[3]).not.toHaveProperty('content');
  });

  it('projects official ID-only material files to the numeric blob route without exposing storage keys', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchActivities).mockResolvedValue({ ok: true, value: [{
      id: 301, course_id: 101, title: '課堂講義', type: 'material', uploads: [
        { id: 741, name: 'notes.pdf', allow_download: true },
        { id: 742, key: 'private-storage-key', name: 'slides.pdf', allow_download: true },
        { id: 743, name: 'reference.pdf', allow_download: true, reference_id: 91 },
        { id: 744, name: 'external.pdf', allow_download: true, source: 'LARK' },
        { id: 745, name: 'pending.pdf', allow_download: true, audit_status: 'pending' },
        { id: 746, name: 'restricted.pdf', allow_download: false },
      ],
    }] });
    const result = await reader('platform:pa_fixture', { courseId: 101 });
    expect(result.materials[0].files.map(file => file.downloadHref)).toEqual([
      'https://tronclass.pu.edu.tw/api/uploads/741/blob',
      'https://tronclass.pu.edu.tw/api/uploads/742/blob',
      null, null, null, null,
    ]);
    expect(JSON.stringify(result)).not.toContain('private-storage-key');
  });

  it('omits hidden and unpublished work, announcements, and materials from the returned snapshot', async () => {
    const { reader, source } = setup();
    const deniedFlags = [
      { is_hidden: true }, { is_hidden: 1 }, { hidden: true }, { hidden: 1 },
      { published: false }, { published: 0 }, { is_hidden: 1, published: true },
    ];
    vi.mocked(source.fetchHomeworkPage).mockResolvedValue({ ok: true, value: {
      homework_activities: [assignment, ...deniedFlags.map((flags, n) => ({
        ...assignment, ...flags, id: 210 + n, title: `restricted-homework-${n}`,
        data: { description: 'restricted-homework-body' },
      }))], total: 1 + deniedFlags.length,
    } });
    vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, _courseId, query) => ({
      ok: true, value: query ? [] : [
        { id: 301, course_id: 101, title: '公開講義', type: 'material', published: 1, is_hidden: 0 },
        { id: 401, course_id: 101, title: '公開活動公告', type: 'announcement', published: true, hidden: false },
        ...deniedFlags.flatMap((flags, n) => [
          { id: 310 + n, course_id: 101, type: 'material', ...flags, title: `restricted-material-${n}`,
            uploads: [{ name: 'restricted-filename.pdf', key: 'restricted-file-key', allow_download: true }] },
          { id: 410 + n, course_id: 101, type: 'announcement', ...flags,
            title: `restricted-announcement-${n}`, content: 'restricted-announcement-body' },
        ]),
      ],
    }));
    vi.mocked(source.fetchCourseAnnouncements).mockResolvedValue({ ok: true, value: [
      { id: 501, course_id: 101, title: '公開課程公告', content: '公告內容' },
      ...deniedFlags.map((flags, n) => ({
        id: 510 + n, course_id: 101, ...flags, title: `restricted-course-notice-${n}`, content: 'restricted-course-body',
      })),
    ] });
    const result = await reader('platform:pa_fixture', { courseId: 101 });
    expect(result.partial).toBe(false);
    expect(result.homework.map((item) => item.id)).toEqual([201]);
    expect(result.materials.map((item) => item.id)).toEqual([301]);
    expect(result.announcements.map((item) => item.title)).toEqual(['公開課程公告', '公開活動公告']);
    expect(JSON.stringify(result)).not.toContain('restricted-');
  });

  it('does not let a public duplicate override a hidden copy from another activity feed', async () => {
    const { reader, source } = setup();
    const rows = [
      { id: 301, course_id: 101, title: 'restricted-material', type: 'material', published: true },
      { id: 401, course_id: 101, title: 'restricted-announcement', type: 'announcement', published: 1 },
    ];
    vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, _courseId, query) => ({
      ok: true, value: query ? rows.map((row) => ({ ...row, is_hidden: 1 })) : rows,
    }));
    vi.mocked(source.fetchCourseAnnouncements).mockResolvedValue({ ok: true, value: [
      { id: 501, title: 'restricted-notice', published: true },
      { id: 501, title: 'restricted-notice', published: false },
      // Course notices use an independent namespace from activity IDs.
      { id: 301, title: '公開課程公告', published: true },
    ] });
    const result = await reader('platform:pa_fixture', { courseId: 101 });
    expect(result.materials).toEqual([]);
    expect(result.announcements.map((item) => item.title)).toEqual(['公開課程公告']);
    expect(JSON.stringify(result)).not.toContain('restricted-');
  });

  it('omits explicitly hidden attachments without removing permitted files from a visible material', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchActivities).mockResolvedValue({ ok: true, value: [{
      id: 301, course_id: 101, title: '講義', type: 'material', uploads: [
        { name: 'visible.pdf', key: 'visible-key', allow_download: true },
        { name: 'restricted-hidden.pdf', key: 'restricted-key', allow_download: true, is_hidden: 1 },
        { name: 'restricted-unpublished.pdf', key: 'restricted-key-2', allow_download: true, published: false },
      ],
    }] });
    const result = await reader('platform:pa_fixture', { courseId: 101 });
    expect(result.materials[0].files.map((item) => item.name)).toEqual(['visible.pdf']);
    expect(JSON.stringify(result)).not.toContain('restricted-');
  });

  it('counts every source row while reading past a page containing only hidden homework', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchHomeworkPage)
      .mockResolvedValueOnce({ ok: true, value: {
        homework_activities: Array.from({ length: 50 }, (_, n) => ({ id: 300 + n, course_id: 101, is_hidden: 1 })), total: 51,
      } })
      .mockResolvedValueOnce({ ok: true, value: { homework_activities: [assignment], total: 51 } });
    const result = await reader('platform:pa_fixture');
    expect(result).toMatchObject({ partial: false, homework: [{ id: 201 }] });
    expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(2);
    expect(source.fetchHomeworkPage).toHaveBeenLastCalledWith(binding.cookies, 101, 2, 50,
      { signal: expect.any(AbortSignal), timeoutMs: expect.any(Number) });
  });

  it.each(['repeated-hidden-id', 'missing-page'] as const)('still reports %s after filtering a full hidden page', async (failure) => {
    const { reader, source } = setup();
    vi.mocked(source.fetchHomeworkPage)
      .mockResolvedValueOnce({ ok: true, value: {
        homework_activities: Array.from({ length: 50 }, (_, n) => ({ ...assignment, id: 300 + n, hidden: true })), total: 51,
      } })
      .mockResolvedValueOnce({ ok: true, value: {
        homework_activities: failure === 'repeated-hidden-id' ? [{ ...assignment, id: 300 }] : [], total: 51,
      } });
    const result = await reader('platform:pa_fixture');
    expect(result).toMatchObject({ partial: true, homework: [], errors: [{ courseId: 101, area: 'homework' }] });
    expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(2);
  });

  it('rejects another course before reading its activities', async () => {
    const { reader, source } = setup();
    await expect(reader('platform:pa_fixture', { courseId: 999 })).rejects.toMatchObject({ status: 403 });
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
    expect(source.fetchActivities).not.toHaveBeenCalled();
  });

  it('does not return data when the owner reconnects during an upstream read', async () => {
    const { reader, source, bindings } = setup();
    vi.mocked(source.fetchHomeworkPage).mockImplementation(async () => {
      bindings.assertCurrent.mockRejectedValue(new NuniError(409, 'TRONCLASS_BINDING_CHANGED'));
      return { ok: true, value: { homework_activities: [assignment], total: 1 } };
    });
    await expect(reader('platform:pa_fixture')).rejects.toMatchObject({ status: 409 });
  });

  it('fails closed when homework reports a typed school-session rejection', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchHomeworkPage).mockRejectedValue(new Error('TronClass session 已失效，請重新登入'));
    await expect(reader('platform:pa_fixture')).rejects.toMatchObject({
      status: 401, code: 'TRONCLASS_RECONNECT_REQUIRED',
    });
  });

  it.each(['homework', 'courseware', 'announcements'] as const)('keeps a partial snapshot after %s reports an expired session', async (area) => {
    const { reader, source } = setup();
    if (area === 'homework') vi.mocked(source.fetchHomeworkPage).mockResolvedValue({ ok: false, status: 401 });
    if (area === 'courseware') vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, _id, query) => query ? { ok: false, status: 401 } : { ok: true, value: [] });
    if (area === 'announcements') vi.mocked(source.fetchCourseAnnouncements).mockRejectedValue(Object.assign(new Error('HTTP 401'), { status: 401 }));
    const snapshot = await reader('platform:pa_fixture', { courseId: 101 });
    expect(snapshot.courses).toEqual([expect.objectContaining({ id: 101 })]);
    expect(snapshot.partial).toBe(true);
    expect(snapshot.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({
        courseId: 101,
        area: area === 'courseware' ? 'materials' : area,
      }),
    ]));
  });

  it('treats an incomplete second page as a partial sync, not as no homework', async () => {
    const { bindings, source } = setup();
    vi.mocked(source.fetchHomeworkPage).mockImplementation(async (_cookies, _id, page) => {
      if (page === 1) {
        return {
          ok: true as const,
          value: {
            homework_activities: Array.from({ length: 50 }, (_, n) => ({ ...assignment, id: 201 + n })),
            total: 51,
          },
        };
      }
      return { ok: false as const, status: 503 };
    });
    const result = await createTronClassIntegrationReader({ bindings, source, homeworkRetryMs: 0 })(
      'platform:pa_fixture',
    );
    expect(result.homework).toHaveLength(50);
    expect(result).toMatchObject({
      partial: true,
      errors: [expect.objectContaining({ courseId: 101, area: 'homework', kind: 'transient' })],
    });
    expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(3);
  });

  it('does not turn a failed course listing into an empty successful result', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchCourses).mockRejectedValue(new Error('unavailable upstream body with cookies'));
    await expect(reader('platform:pa_fixture')).rejects.toMatchObject({ code: 'TRONCLASS_SOURCE_UNAVAILABLE' });
  });

  it.each([404, 503])('distinguishes an absent optional courseware feed from an outage (%s)', async (status) => {
    const { reader, source } = setup();
    vi.mocked(source.fetchActivities).mockImplementation(async (_cookie, _id, query) => query ? { ok: false, status } : { ok: true, value: [] });
    const result = await reader('platform:pa_fixture', { courseId: 101 });
    expect(result.partial).toBe(status !== 404);
  });

  it('stops dispatching new school calls when the bounded request has expired', async () => {
    const { source, bindings } = setup();
    let finish!: (value: unknown) => void;
    vi.mocked(source.fetchCourses).mockImplementationOnce(() => new Promise((resolve) => { finish = resolve; }));
    const read = createTronClassIntegrationReader({ source, bindings, budgetMs: 10 });
    await expect(read('platform:pa_fixture')).rejects.toMatchObject({ code: 'TRONCLASS_READ_TIMEOUT' });
    finish([course]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(source.fetchCourses).toHaveBeenCalledTimes(1);
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
    expect(vi.mocked(source.fetchCourses).mock.calls[0][2]?.signal?.aborted).toBe(true);
  });

  it.each(['courses', 'homework', 'activities', 'announcements'] as const)(
    'cancels an in-flight %s transport when the whole sync reaches its deadline', async phase => {
      vi.useFakeTimers();
      const { source, bindings } = setup();
      const activeSignals: AbortSignal[] = [];
      const stall = (options?: LmsReadOptions) => new Promise<never>((_resolve, reject) => {
        expect(options?.signal).toBeInstanceOf(AbortSignal);
        expect(options?.timeoutMs).toBeGreaterThan(0);
        expect(options?.timeoutMs).toBeLessThanOrEqual(100);
        activeSignals.push(options!.signal!);
        options!.signal!.addEventListener('abort', () => reject(new Error('private transport cancellation')), { once: true });
      });
      if (phase === 'courses') vi.mocked(source.fetchCourses).mockImplementationOnce((_cookies, _query, options) => stall(options));
      if (phase === 'homework') vi.mocked(source.fetchHomeworkPage).mockImplementation((_cookies, _course, _page, _size, options) => stall(options));
      if (phase === 'activities') vi.mocked(source.fetchActivities).mockImplementation((_cookies, _course, _query, options) => stall(options));
      if (phase === 'announcements') vi.mocked(source.fetchCourseAnnouncements).mockImplementation((_cookies, _course, options) => stall(options));
      const read = createTronClassIntegrationReader({ source, bindings, budgetMs: 100 });
      const pending = read('platform:pa_fixture', { courseId: 101 });
      if (phase === 'courses') {
        const result = expect(pending).rejects.toMatchObject({ code: 'TRONCLASS_READ_TIMEOUT', status: 503 });
        await vi.advanceTimersByTimeAsync(100);
        await result;
      } else {
        await vi.advanceTimersByTimeAsync(100);
        const snapshot = await pending;
        expect(snapshot.partial).toBe(true);
        expect(snapshot.errors.some(error => error.area === (
          phase === 'homework' ? 'homework' : phase === 'announcements' ? 'announcements' : 'materials'
        ))).toBe(true);
      }
      expect(activeSignals.length).toBe(phase === 'activities' ? 2 : 1);
      expect(activeSignals.every(signal => signal.aborted)).toBe(true);
      expect(new Set(activeSignals).size).toBe(1);
    },
  );

  it('does not start binding or school reads for an already cancelled request', async () => {
    const { reader, source, bindings } = setup();
    await expect(reader('platform:pa_fixture', {}, AbortSignal.abort(new Error('private caller reason'))))
      .rejects.toMatchObject({ code: 'TRONCLASS_READ_TIMEOUT' });
    expect(bindings.requireBinding).not.toHaveBeenCalled();
    expect(source.fetchCourses).not.toHaveBeenCalled();
  });

  it('cancels every active content read on client disconnect without returning a partial success', async () => {
    const { reader, source } = setup();
    const controller = new AbortController();
    const signals: AbortSignal[] = [];
    let allStarted!: () => void;
    const started = new Promise<void>(resolve => { allStarted = resolve; });
    const stall = (options?: LmsReadOptions) => new Promise<never>((_resolve, reject) => {
      signals.push(options!.signal!);
      if (signals.length === 3) allStarted();
      options!.signal!.addEventListener('abort', () => reject(new Error('private cancellation detail')), { once: true });
    });
    vi.mocked(source.fetchActivities).mockImplementation((_cookies, _course, _query, options) => stall(options));
    vi.mocked(source.fetchCourseAnnouncements).mockImplementation((_cookies, _course, options) => stall(options));
    const result = expect(reader('platform:pa_fixture', { courseId: 101 }, controller.signal))
      .rejects.toMatchObject({ code: 'TRONCLASS_READ_TIMEOUT', message: 'TRONCLASS_READ_TIMEOUT' });
    await started;
    controller.abort(new Error('private client cancellation'));
    await result;
    expect(signals.every(signal => signal.aborted)).toBe(true);
  });

  it('ends a school feed that ignores cancellation instead of reporting a complete snapshot', async () => {
    vi.useFakeTimers();
    const { source, bindings } = setup();
    vi.mocked(source.fetchHomeworkPage).mockImplementation(() => new Promise(() => {}));
    const pending = createTronClassIntegrationReader({ source, bindings, budgetMs: 100 })(
      'platform:pa_fixture',
      { revision: binding.revision, overviewContents: true },
    );
    await vi.advanceTimersByTimeAsync(100);
    const snapshot = await pending;
    expect(snapshot.partial).toBe(true);
    expect(snapshot.homework).toEqual([]);
    expect(snapshot.errors.some(error => error.area === 'homework')).toBe(true);
  });

  it('rejects when the client disconnects after the school budget is exhausted', async () => {
    vi.useFakeTimers();
    const { source, bindings } = setup();
    const client = new AbortController();
    let schoolAborted = false;
    vi.mocked(source.fetchHomeworkPage).mockImplementation((_cookies, _course, _page, _size, options) =>
      new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => {
          schoolAborted = true;
          reject(new Error('private school abort'));
        }, { once: true });
      }));
    bindings.assertCurrent.mockImplementation(() => {
      if (!schoolAborted) return Promise.resolve();
      return new Promise(() => {});
    });
    const pending = createTronClassIntegrationReader({ source, bindings, budgetMs: 100 })(
      'platform:pa_fixture',
      { revision: binding.revision },
      client.signal,
    );
    const result = expect(pending).rejects.toMatchObject({ code: 'TRONCLASS_READ_TIMEOUT' });
    await vi.advanceTimersByTimeAsync(100);
    await Promise.resolve();
    client.abort(new Error('private client cancellation'));
    await result;
  });

  it.each([
    ['binding', new NuniError(409, 'TRONCLASS_BINDING_CHANGED'), 'TRONCLASS_BINDING_CHANGED'],
    ['grant', new NuniError(403, 'TRONCLASS_AGENT_PERMISSION_REQUIRED'), 'TRONCLASS_AGENT_PERMISSION_REQUIRED'],
  ] as const)('does not release a budget-limited snapshot when the %s is revoked', async (kind, failure, code) => {
    vi.useFakeTimers();
    const { source, bindings } = setup();
    let schoolAborted = false;
    vi.mocked(source.fetchHomeworkPage).mockImplementation((_cookies, _course, _page, _size, options) =>
      new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => {
          schoolAborted = true;
          reject(new Error('private school abort'));
        }, { once: true });
      }));
    bindings.assertCurrent.mockImplementation(async () => {
      if (schoolAborted && kind === 'binding') throw failure;
    });
    const assertGrant = vi.fn(async () => {
      if (schoolAborted && kind === 'grant') throw failure;
    });
    const pending = createTronClassIntegrationReader({ source, bindings, budgetMs: 100 })(
      'platform:pa_fixture',
      { revision: binding.revision },
      undefined,
      kind === 'grant' ? { binding, assertGrant } : undefined,
    );
    const result = expect(pending).rejects.toMatchObject({ code });
    await vi.advanceTimersByTimeAsync(100);
    await result;
  });

  it.each([401, 403])('keeps sibling course reads after one feed returns %s', async status => {
    const { reader, source } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, query) => query.status === 'ongoing'
      ? [101, 102].map(id => ({ ...course, id })) : []);
    vi.mocked(source.fetchHomeworkPage).mockImplementation(async (_cookies, courseId) => {
      if (courseId === 101) return { ok: false, status };
      return { ok: true, value: { homework_activities: [{ ...assignment, course_id: courseId, id: courseId + 100 }], total: 1 } };
    });
    const snapshot = await reader('platform:pa_fixture');
    expect(snapshot.revision).toBe(binding.revision);
    expect(snapshot.courses.map(item => item.id)).toEqual([101, 102]);
    expect(snapshot.homework).toEqual([expect.objectContaining({ courseId: 102 })]);
    expect(snapshot.errors).toEqual([expect.objectContaining({ courseId: 101, area: 'homework' })]);
    expect(snapshot.partial).toBe(true);
  });

  it('keeps a partial course snapshot when a notice feed returns forbidden', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchCourseAnnouncements).mockResolvedValue({ ok: false, status: 403 });
    const snapshot = await reader('platform:pa_fixture', { courseId: 101 });
    expect(snapshot.homework).toEqual([expect.objectContaining({ id: assignment.id })]);
    expect(snapshot.errors).toEqual([expect.objectContaining({ courseId: 101, area: 'announcements' })]);
    expect(snapshot.partial).toBe(true);
  });

  it('shares the remaining budget across courses, homework and parallel content feeds', async () => {
    const { source, bindings } = setup();
    let time = 1_000;
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, query) => {
      time += 10;
      return query.status === 'ongoing' ? [course] : [];
    });
    vi.mocked(source.fetchHomeworkPage).mockImplementation(async () => {
      time += 20;
      return { ok: true, value: { homework_activities: [assignment], total: 1 } };
    });
    const read = createTronClassIntegrationReader({ source, bindings, now: () => time, budgetMs: 100 });
    await expect(read('platform:pa_fixture', { courseId: 101 })).resolves.toMatchObject({ partial: false });
    const calls = [
      ...vi.mocked(source.fetchCourses).mock.calls.map(call => call[2]),
      ...vi.mocked(source.fetchHomeworkPage).mock.calls.map(call => call[4]),
      ...vi.mocked(source.fetchActivities).mock.calls.map(call => call[3]),
      ...vi.mocked(source.fetchCourseAnnouncements).mock.calls.map(call => call[2]),
    ];
    expect(calls.map(options => options?.timeoutMs)).toEqual([100, 90, 80, 60, 60, 60]);
    expect(new Set(calls.map(options => options?.signal)).size).toBe(1);
  });

  it('bounds a stalled binding check and never starts school reads when it resolves late', async () => {
    vi.useFakeTimers();
    const { source, bindings } = setup();
    let finish!: (value: typeof binding) => void;
    bindings.requireBinding.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const read = createTronClassIntegrationReader({ source, bindings, budgetMs: 100 });
    const result = expect(read('platform:pa_fixture')).rejects.toMatchObject({ code: 'TRONCLASS_READ_TIMEOUT' });
    await vi.advanceTimersByTimeAsync(100);
    await result;
    finish(binding);
    await vi.advanceTimersByTimeAsync(0);
    expect(source.fetchCourses).not.toHaveBeenCalled();
  });

  it('does not dispatch homework when only announcements are requested', async () => {
    const { reader, source } = setup();
    const result = await reader('platform:pa_fixture', { courseId: 101, include: { announcements: true } });
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
    expect(source.fetchCourseAnnouncements).toHaveBeenCalled();
    expect(source.fetchActivities).toHaveBeenCalled();
    expect(vi.mocked(source.fetchActivities).mock.calls.every((call) => call[2] === '')).toBe(true);
    expect(result.homework).toEqual([]);
  });

  it('keeps course notices and reports incomplete announcements when the activity feed is unavailable', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchActivities).mockResolvedValue({ ok: false, status: 503 });
    vi.mocked(source.fetchCourseAnnouncements).mockResolvedValue({ ok: true, value: [
      { id: 501, course_id: 101, title: '課程公告' },
    ] });
    const result = await reader('platform:pa_fixture', { courseId: 101, include: { announcements: true } });
    expect(result).toMatchObject({
      partial: true, errors: [{ courseId: 101, area: 'announcements' }],
      announcements: [{ title: '課程公告' }], materials: [],
    });
  });

  it.each(['announcements', 'materials'] as const)('only projects %s from a mixed activity feed', async (area) => {
    const { reader, source } = setup();
    vi.mocked(source.fetchActivities).mockImplementation(async (_cookie, _course, query) => ({
      ok: true, value: query ? [] : [
        { id: 301, course_id: 101, title: '講義', type: 'material' },
        { id: 401, course_id: 101, title: '活動公告', type: 'announcement' },
      ],
    }));
    const result = await reader('platform:pa_fixture', { courseId: 101, include: { [area]: true } });
    expect(result).toMatchObject({
      partial: false, errors: [],
      announcements: area === 'announcements' ? [{ title: '活動公告' }] : [],
      materials: area === 'materials' ? [{ title: '講義' }] : [],
    });
  });

  it('does not dispatch homework when only materials are requested', async () => {
    const { reader, source } = setup();
    const result = await reader('platform:pa_fixture', { courseId: 101, include: { materials: true } });
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
    expect(source.fetchActivities).toHaveBeenCalled();
    expect(source.fetchCourseAnnouncements).not.toHaveBeenCalled();
    expect(result.homework).toEqual([]);
  });

  it.each(['announcements', 'materials'] as const)(
    'reads only requested %s across all verified courses under one Agent grant', async area => {
      const { reader, source } = setup();
      vi.mocked(source.fetchCourses).mockImplementation(async (_, options) => options.status === 'ongoing'
        ? [101, 102].map(id => ({ ...course, id })) : []);
      vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, courseId, query) => ({
        ok: true, value: query ? [] : [
          { id: 300 + courseId, course_id: courseId, title: `講義${courseId}`, type: 'material' },
          { id: 400 + courseId, course_id: courseId, title: `公告${courseId}`, type: 'announcement' },
          { id: 500 + courseId, course_id: courseId, title: '問卷', type: 'survey' },
          { id: 999, course_id: 999, title: '其他課程資料', type: 'material' },
        ],
      }));
      const assertGrant = vi.fn(async () => {});
      const result = await reader('platform:pa_fixture', { include: { [area]: true } }, undefined,
        { binding, assertGrant });
      expect(result).toMatchObject({ partial: false, errors: [], homework: [] });
      expect(result[area].map(item => item.courseId).sort()).toEqual([101, 102]);
      expect(result[area === 'materials' ? 'announcements' : 'materials']).toEqual([]);
      expect(result).not.toHaveProperty('otherActivities');
      expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
      expect(source.fetchSiteAnnouncements).not.toHaveBeenCalled();
      if (area === 'materials') expect(source.fetchCourseAnnouncements).not.toHaveBeenCalled();
      else expect(vi.mocked(source.fetchActivities).mock.calls.every(call => call[2] === '')).toBe(true);
      expect(vi.mocked(source.fetchCourses).mock.calls.every(([, query]) => query.includeSchedule === undefined)).toBe(true);
      expect(assertGrant).toHaveBeenCalled();
    },
  );

  it('keeps completed course materials and marks the unread course when the shared Agent budget expires', async () => {
    vi.useFakeTimers();
    const { source, bindings } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_, options) => options.status === 'ongoing'
      ? [101, 102].map(id => ({ ...course, id })) : []);
    const signals: AbortSignal[] = [];
    vi.mocked(source.fetchActivities).mockImplementation((_cookies, courseId, query, options) => {
      if (courseId === 102) {
        signals.push(options!.signal!);
        return new Promise(() => {});
      }
      return Promise.resolve({ ok: true, value: query ? [] : [
        { id: 301, course_id: 101, title: '已讀取講義', type: 'material' },
      ] });
    });
    const pending = createTronClassIntegrationReader({ source, bindings, budgetMs: 100 })(
      'platform:pa_fixture', { include: { materials: true } }, undefined, { binding, assertGrant: vi.fn() });
    await vi.advanceTimersByTimeAsync(100);
    const result = await pending;
    expect(result).toMatchObject({ partial: true, homework: [], announcements: [],
      materials: [{ courseId: 101, title: '已讀取講義' }] });
    expect(result.errors).toEqual(expect.arrayContaining([
      expect.objectContaining({ courseId: 102, area: 'materials' }),
      expect.objectContaining({ courseId: null, message: '已讀 1／共 2 門。' }),
    ]));
    expect(result.errors).toHaveLength(2);
    expect(signals.length).toBeGreaterThan(0);
    expect(signals.every(signal => signal.aborted)).toBe(true);
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
  });

  it('still reads homework when the homework area is requested', async () => {
    const { reader, source } = setup();
    const result = await reader('platform:pa_fixture', { include: { homework: true } });
    expect(source.fetchHomeworkPage).toHaveBeenCalled();
    expect(source.fetchActivities).not.toHaveBeenCalled();
    expect(source.fetchCourseAnnouncements).not.toHaveBeenCalled();
    expect(result.homework).toHaveLength(1);
  });

  it('does not dispatch homework or contents for a courses-only include', async () => {
    const { reader, source } = setup();
    const result = await reader('platform:pa_fixture', { include: {} });
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
    expect(source.fetchActivities).not.toHaveBeenCalled();
    expect(source.fetchCourseAnnouncements).not.toHaveBeenCalled();
    expect(result.homework).toEqual([]);
    expect(result.announcements).toEqual([]);
    expect(result.materials).toEqual([]);
    expect(result.courses).toHaveLength(1);
  });

  it('checks each direct private feed before dispatching it after a shared course check', async () => {
    const { reader, bindings, source } = setup();
    let afterUpcoming = false;
    let checksAfterUpcoming = 0;
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, options) => {
      if (options.status === 'upcoming') {
        afterUpcoming = true;
        return [];
      }
      return [course];
    });
    bindings.assertCurrent.mockImplementation(async (_owner, _revision, userId) => {
      expect(userId).toBe(binding.userId);
      // Membership recheck + shared content check must both pass before any
      // private feed is dispatched; later per-feed checks then fail closed.
      if (afterUpcoming && ++checksAfterUpcoming > 2) {
        throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
      }
    });
    await expect(reader('platform:pa_fixture', {
      courseId: course.id, include: { announcements: true, materials: true },
    })).rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED' });
    expect(source.fetchActivities).not.toHaveBeenCalled();
    expect(source.fetchCourseAnnouncements).not.toHaveBeenCalled();
  });

  it('stops sibling private feeds as soon as one parallel identity check sees a replacement', async () => {
    const { reader, bindings, source } = setup();
    let afterUpcoming = false;
    let checksAfterUpcoming = 0;
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, options) => {
      if (options.status === 'upcoming') {
        afterUpcoming = true;
        return [];
      }
      return [course];
    });
    bindings.assertCurrent.mockImplementation(async () => {
      // Membership recheck and the shared content check pass. Of the three
      // per-feed checks, only the first observes the new revision; siblings
      // see an older snapshot.
      if (afterUpcoming && ++checksAfterUpcoming === 3) {
        throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
      }
    });
    await expect(reader('platform:pa_fixture', {
      courseId: course.id, include: { announcements: true, materials: true },
    })).rejects.toMatchObject({ status: 409, code: 'TRONCLASS_BINDING_CHANGED' });
    expect(checksAfterUpcoming).toBe(5);
    expect(source.fetchActivities).not.toHaveBeenCalled();
    expect(source.fetchCourseAnnouncements).not.toHaveBeenCalled();
  });

  it.each([
    [new NuniError(401, 'TRONCLASS_RECONNECT_REQUIRED'), 401, 'TRONCLASS_RECONNECT_REQUIRED'],
    [new NuniError(503, 'TRONCLASS_UNAVAILABLE'), 503, 'TRONCLASS_UNAVAILABLE'],
    [new Error('binding store unavailable'), 503, 'TRONCLASS_SOURCE_UNAVAILABLE'],
  ] as const)('cancels sibling private feeds when a binding check fails (%s)', async (failure, status, code) => {
    const { reader, bindings, source } = setup();
    let afterUpcoming = false;
    let checksAfterUpcoming = 0;
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, options) => {
      if (options.status === 'upcoming') {
        afterUpcoming = true;
        return [];
      }
      return [course];
    });
    bindings.assertCurrent.mockImplementation(async () => {
      // Membership recheck and the shared content check pass, then one of
      // the parallel checks fails. Other checks appear healthy; they must
      // not dispatch private feeds.
      if (afterUpcoming && ++checksAfterUpcoming === 3) throw failure;
    });
    await expect(reader('platform:pa_fixture', {
      courseId: course.id, include: { announcements: true, materials: true },
    })).rejects.toMatchObject({ status, code });
    expect(source.fetchActivities).not.toHaveBeenCalled();
    expect(source.fetchCourseAnnouncements).not.toHaveBeenCalled();
  });

  it('rejects an Agent read rather than returning partial coursework when consent is revoked before upcoming courses', async () => {
    const { reader, source } = setup();
    const assertGrant = vi.fn(async () => {})
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new NuniError(403, 'TRONCLASS_AGENT_PERMISSION_REQUIRED'));
    await expect(reader('platform:pa_fixture', {}, undefined, { binding, assertGrant }))
      .rejects.toMatchObject({ status: 403, code: 'TRONCLASS_AGENT_PERMISSION_REQUIRED' });
    expect(source.fetchCourses).toHaveBeenCalledTimes(1);
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
  });

  it('cancels sibling Agent private feeds when one observes revoked consent', async () => {
    const { reader, source } = setup();
    let afterUpcoming = false;
    let grantChecks = 0;
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, options) => {
      if (options.status === 'upcoming') {
        afterUpcoming = true;
        return [];
      }
      return [course];
    });
    const assertGrant = vi.fn(async () => {
      if (afterUpcoming && ++grantChecks === 1) {
        throw new NuniError(403, 'TRONCLASS_AGENT_PERMISSION_REQUIRED');
      }
    });
    await expect(reader('platform:pa_fixture', {
      courseId: course.id, include: { announcements: true, materials: true },
    }, undefined, { binding, assertGrant }))
      .rejects.toMatchObject({ status: 403, code: 'TRONCLASS_AGENT_PERMISSION_REQUIRED' });
    expect(source.fetchActivities).not.toHaveBeenCalled();
    expect(source.fetchCourseAnnouncements).not.toHaveBeenCalled();
  });

  it.each([
    [new NuniError(403, 'TRONCLASS_AGENT_PERMISSION_REQUIRED'), 403, 'TRONCLASS_AGENT_PERMISSION_REQUIRED'],
    [new Error('grant store unavailable'), 503, 'TRONCLASS_AGENT_UNAVAILABLE'],
  ] as const)('rejects a completed Agent snapshot if the last school response invalidates consent (%s)', async (failure, status, code) => {
    const { reader, source } = setup();
    let homeworkRead = false;
    vi.mocked(source.fetchHomeworkPage).mockImplementation(async () => {
      homeworkRead = true;
      return { ok: true, value: { homework_activities: [assignment], total: 1 } };
    });
    const assertGrant = vi.fn(async () => {
      if (homeworkRead) throw failure;
    });
    await expect(reader('platform:pa_fixture', {}, undefined, { binding, assertGrant }))
      .rejects.toMatchObject({ status, code });
    expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(1);
  });

  it('fails closed if an Agent grant cannot be checked', async () => {
    const { reader, source } = setup();
    const assertGrant = vi.fn(async () => { throw new Error('grant store unavailable'); });
    await expect(reader('platform:pa_fixture', {}, undefined, { binding, assertGrant }))
      .rejects.toMatchObject({ status: 503, code: 'TRONCLASS_AGENT_UNAVAILABLE' });
    expect(source.fetchCourses).not.toHaveBeenCalled();
  });

  it('rechecks the bound student identity on every school request', async () => {
    const { reader, bindings } = setup();
    await reader('platform:pa_fixture');
    expect(bindings.assertCurrent.mock.calls.length).toBeGreaterThan(0);
    expect(bindings.assertCurrent.mock.calls.every(call => call[0] === 'platform:pa_fixture'
      && call[1] === binding.revision && call[2] === binding.userId)).toBe(true);
  });

  it('rejects a grant snapshot whose student identity does not match the bound session', async () => {
    const { reader, bindings, source } = setup();
    bindings.assertCurrent.mockImplementation(async (_owner, _revision, studentId) => {
      if (studentId !== binding.userId) throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
    });
    const assertGrant = vi.fn(async () => {});
    await expect(reader('platform:pa_fixture', { courseId: 101, revision: binding.revision }, undefined, {
      binding: { ...binding, userId: 99 }, assertGrant,
    })).rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED' });
    expect(source.fetchCourses).not.toHaveBeenCalled();
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
  });

  it('keeps a legacy session without boundUserId usable for the signed-in owner', async () => {
    const { reader, bindings, source } = setup();
    const legacy = { ...binding, userId: undefined as unknown as number };
    bindings.requireBinding.mockResolvedValue(legacy);
    bindings.assertCurrent.mockImplementation(async (_owner, _revision, studentId) => {
      if (studentId !== undefined && studentId !== binding.userId) {
        throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
      }
    });
    const result = await reader('platform:pa_fixture');
    expect(result.homework).toHaveLength(1);
    expect(source.fetchCourses).toHaveBeenCalled();
    expect(bindings.assertCurrent.mock.calls.length).toBeGreaterThan(0);
    expect(bindings.assertCurrent.mock.calls.every(call => call[2] === undefined)).toBe(true);
  });

  it('does not read homework for old-term spaces or shared rooms during an overview', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_, options) => options.status === 'ongoing' ? [
      course,
      { id: 204, name: 'ICDL 教學影片', course_code: '', status: 'ongoing' },
      { id: 205, name: '115(1) 學生學習社群', course_code: '', status: 'ongoing', start_date: '2026-08-20' },
      { id: 206, name: '112-2 英文(二)重要通知', course_code: '', status: 'ongoing' },
    ] : []);
    const result = await reader('platform:owner');
    expect(vi.mocked(source.fetchHomeworkPage).mock.calls.map((call) => call[1])).toEqual([101]);
    expect(result.errors.some((error) => error.courseId === 204 || error.courseId === 205 || error.courseId === 206)).toBe(false);
  });

  it('still reads homework for a shared space when that course is opened directly', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_, options) => options.status === 'ongoing'
      ? [{ id: 204, name: 'ICDL 教學影片', course_code: '', status: 'ongoing' }]
      : []);
    vi.mocked(source.fetchHomeworkPage).mockResolvedValue({
      ok: true, value: { homework_activities: [], total: 0 },
    });
    const result = await reader('platform:owner', { courseId: 204 });
    expect(vi.mocked(source.fetchHomeworkPage).mock.calls.map((call) => call[1])).toEqual([204]);
    expect(result).toMatchObject({ homework: [], errors: [], partial: false });
  });

  it('keeps valid homework when one row on the page is malformed', async () => {
    const { reader, source } = setup();
    const spy = vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.mocked(source.fetchHomeworkPage).mockResolvedValue({
      ok: true,
      value: {
        homework_activities: [
          assignment,
          { ...assignment, id: 202, title: '' },
          { ...assignment, id: 203, course_id: 999, title: '別門課' },
          { ...assignment, id: 201, title: '重複編號' },
          { ...assignment, id: 204, title: '週次練習' },
        ],
        total: 5,
      },
    });
    const result = await reader('platform:owner');
    expect(result.homework.map((item) => item.id)).toEqual([201, 204]);
    expect(result.errors).toEqual([expect.objectContaining({
      courseId: 101, area: 'homework', kind: 'partial',
    })]);
    expect(JSON.stringify(spy.mock.calls)).toContain('tronclass_homework_read_failed');
    expect(JSON.stringify(spy.mock.calls)).not.toContain('資料庫管理');
    spy.mockRestore();
  });

  it('treats a missing homework module as an empty list', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchHomeworkPage).mockResolvedValue({ ok: false, status: 404 });
    const result = await reader('platform:owner');
    expect(result).toMatchObject({ homework: [], errors: [], partial: false });
  });

  it('treats an empty homework page that echoes page 0 as no homework', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchHomeworkPage).mockResolvedValue({
      ok: true, value: { homework_activities: [], total: 0, page: 0, page_size: 50 },
    });
    const result = await reader('platform:owner');
    expect(result).toMatchObject({ homework: [], errors: [], partial: false });
  });

  it('still reconnects when homework reports a typed session rejection', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchHomeworkPage).mockRejectedValue(new Error('TronClass session 已失效，請重新登入'));
    await expect(reader('platform:owner')).rejects.toMatchObject({
      status: 401, code: 'TRONCLASS_RECONNECT_REQUIRED',
    });
  });

  it('retries a transient homework failure once before marking the course', async () => {
    const { bindings, source } = setup();
    vi.mocked(source.fetchHomeworkPage)
      .mockResolvedValueOnce({ ok: false, status: 503 })
      .mockResolvedValueOnce({ ok: true, value: { homework_activities: [assignment], total: 1 } });
    const result = await createTronClassIntegrationReader({
      bindings, source, homeworkRetryMs: 0,
    })('platform:owner');
    expect(result).toMatchObject({ homework: [{ id: 201 }], errors: [], partial: false });
    expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(2);
  });

  it('marks a current course transient after a 5xx retry still fails', async () => {
    const { bindings, source } = setup();
    const spy = vi.spyOn(console, 'info').mockImplementation(() => {});
    vi.mocked(source.fetchHomeworkPage).mockResolvedValue({ ok: false, status: 503 });
    const result = await createTronClassIntegrationReader({
      bindings, source, homeworkRetryMs: 0,
    })('platform:owner');
    expect(result.homework).toEqual([]);
    expect(result.errors).toEqual([expect.objectContaining({
      courseId: 101, area: 'homework', kind: 'transient', courseScope: 'current',
    })]);
    expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(2);
    expect(String(spy.mock.calls[0]?.[0])).toContain('"reason":"http"');
    expect(String(spy.mock.calls[0]?.[0])).toContain('"status":503');
    spy.mockRestore();
  });

  it('marks only unread current courses when the budget runs out', async () => {
    vi.useFakeTimers();
    const { source, bindings } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_, options) => options.status === 'ongoing' ? [
      course,
      { ...course, id: 102, name: '專案實作(二)' },
      { id: 301, name: '112學年度教學影片', course_code: '', status: 'ongoing' },
    ] : []);
    vi.mocked(source.fetchHomeworkPage).mockImplementation((_cookies, _course, _page, _size, options) =>
      new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => reject(new Error('private transport cancellation')), { once: true });
      }));
    const pending = createTronClassIntegrationReader({ source, bindings, budgetMs: 100 })(
      'platform:owner', { revision: binding.revision },
    );
    await vi.advanceTimersByTimeAsync(100);
    const snapshot = await pending;
    expect(snapshot.errors.some((error) => error.courseId === 101 && error.area === 'homework')).toBe(true);
    expect(snapshot.errors.some((error) => error.courseId === 102 && error.area === 'homework')).toBe(true);
    expect(snapshot.errors.some((error) => error.courseId === 301)).toBe(false);
    expect(snapshot.errors.some((error) => error.message === '已讀 0／共 2 門。')).toBe(true);
    expect(vi.mocked(source.fetchHomeworkPage).mock.calls.every((call) => call[1] !== 301)).toBe(true);
  });
});
