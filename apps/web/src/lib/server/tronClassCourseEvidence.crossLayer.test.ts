// @vitest-environment node
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { listedTronClassCourseRole, tronClassCourseRoleEvidence } from '@campus/shared/src/tronClassCourseRole';
import { matchTronClassCourses } from './tronClassCourseMatching';
import { createTronClassCourseIndexReader, createTronClassExamReader } from './tronClassIntegrationSource';
import { tronClassLmsReadonlySource, type LmsReadonlySource } from './tronClassLmsSource';

vi.mock('server-only', () => ({}));

// The production course list path: school HTTP response → tcFetchCourses →
// normalizeTcCourse → shared role evidence → sign-in matching / course pages.
// Only the school HTTP response is synthetic; nothing below it is mocked.
const { setCampusHttpFetch } = createRequire(import.meta.url)(
  '../../../../../backend/functions/tronClassScraper.js',
) as { setCampusHttpFetch: (fetch: ((url: string, init: RequestInit) => Promise<Response>) | null) => void };

const binding = { schoolId: 'pu' as const, revision: 'revision_1234567890', account: '410000001', userId: 12, userName: '測試同學',
  cookies: { session: 'synthetic-session' }, expiresAt: '2026-11-14T00:00:00Z' };
const me = { id: binding.userId, name: '測試同學' };
const other = { id: 501, name: '林老師' };
const others = (count: number) => Array.from({ length: count }, (_, index) => ({ id: 900 + index, name: `老師${index}` }));
const exams = [
  { id: 401, title: '期中考前複習', type: 'exam', is_practice_mode: true, exam_submissions: [9001],
    start_time: '2026-03-26T02:00:00Z', end_time: '2026-04-17T02:00:00Z', is_closed: true, is_started: true },
];
const studentPage = '<input type="hidden" id="courseId" value="101"><input type="hidden" id="enrollment-is-student" value="True">';
const requests: string[] = [];

/** Serves one raw course for the ongoing list, exactly as the school would send it. */
function serveRawCourse(raw: Record<string, unknown>) {
  setCampusHttpFetch(async (url, init) => {
    requests.push(new URL(url).pathname);
    const status = JSON.parse(String(init.body ?? '{}'))?.conditions?.status?.[0];
    const courses = status === 'ongoing' ? [{ id: 101, name: '資料庫管理', course_code: 'CS01', ...raw }] : [];
    return new Response(JSON.stringify({ courses, paging: { pages: 1 } }), {
      status: 200, headers: { 'content-type': 'application/json' },
    });
  });
}

function setup() {
  const bindings = { requireBinding: vi.fn().mockResolvedValue(binding), assertCurrent: vi.fn().mockResolvedValue(undefined) };
  const source: LmsReadonlySource = {
    fetchCourses: tronClassLmsReadonlySource.fetchCourses,
    fetchHomeworkPage: vi.fn(), fetchActivities: vi.fn(), fetchCourseAnnouncements: vi.fn(), fetchSiteAnnouncements: vi.fn(),
    fetchExams: vi.fn().mockResolvedValue({ ok: true, value: exams }),
    fetchExamSubmissions: vi.fn().mockResolvedValue({ ok: true, value: {
      exam_score: 87.5, submissions: [{ id: 9001, exam_id: 401, score: '87.5' }] } }),
    fetchCoursePage: vi.fn().mockResolvedValue({ ok: true, value: studentPage }),
  };
  return {
    source,
    index: createTronClassCourseIndexReader({ bindings, source }),
    exams: createTronClassExamReader({ bindings, source, now: () => Date.parse('2026-06-20T03:00:00Z') }),
  };
}

afterEach(() => {
  setCampusHttpFetch(null);
  requests.length = 0;
});

describe('TronClass course role evidence from the school response to every reader', () => {
  it.each([
    ['an empty teachers list before the instructors list that holds the user',
      { teachers: [], instructors: [me] }, 'teacher', 'teacher'],
    ['the instructors list that holds the user before an empty teachers list',
      { instructors: [me], teachers: [] }, 'teacher', 'teacher'],
    ['only the teachers list holds the user', { instructors: [], teachers: [me] }, 'teacher', 'teacher'],
    ['a null teachers list beside the instructors list that holds the user',
      { teachers: null, instructors: [me] }, 'teacher', 'teacher'],
    ['only an instructors list, holding the user (the school\'s own shape)', { instructors: [me] }, 'teacher', 'teacher'],
    ['only a teachers list, holding the user', { teachers: [me] }, 'teacher', 'teacher'],
    ['an explicit student role with the user in the instructors list only',
      { role: 'student', teachers: [other], instructors: [me] }, 'unknown', null],
    ['an explicit student role with the user in the teachers list only',
      { role: 'student', instructors: [other], teachers: [me] }, 'unknown', null],
    ['a teachers list too long to rule the user out', { teachers: others(201), instructors: [other] }, 'unknown', 'incomplete'],
    ['an instructors list too long to rule the user out', { instructors: others(201), teachers: [other] }, 'unknown', 'incomplete'],
    ['an explicit student beside an instructor with no id', { role: 'student', instructors: [null] }, 'unknown', 'incomplete'],
    ['an explicit student beside an instructor with only a name',
      { role: 'student', instructors: [{ name: '林老師' }] }, 'unknown', 'incomplete'],
    ['an explicit student beside an instructor with id zero',
      { role: 'student', instructors: [{ id: 0, name: '林老師' }] }, 'unknown', 'incomplete'],
    ['an explicit student beside an empty member in the second list',
      { role: 'student', instructors: [other], teachers: [{}] }, 'unknown', 'incomplete'],
    ['no role and an instructor with only a name beside someone else',
      { instructors: [other, { name: '林老師' }] }, 'unknown', 'incomplete'],
    ['only an instructors list, taught by someone else', { instructors: [other] }, 'unknown', 'student'],
    ['only a teachers list, taught by someone else', { teachers: [other] }, 'unknown', 'student'],
    ['an explicit student taught by someone else', { role: 'student', instructors: [other], teachers: [] }, 'student', 'student'],
  ])('agrees when the school sends %s', async (_case, raw, courseRole, matched) => {
    serveRawCourse(raw);
    const rows = await tronClassLmsReadonlySource.fetchCourses(binding.cookies, { userId: binding.userId, status: 'ongoing' });
    expect(requests).toEqual(['/api/my-courses']);
    const [row] = rows as Record<string, unknown>[];

    // Both raw instructor lists survive normalization as separate evidence.
    for (const key of ['teachers', 'instructors'] as const) {
      if (Array.isArray(raw[key as keyof typeof raw])) expect(row[key]).toEqual(raw[key as keyof typeof raw]);
    }
    const evidence = tronClassCourseRoleEvidence(row, binding.userId);
    expect(evidence.role).toBe(courseRole);
    expect(evidence.denyStudent).toBe(courseRole !== 'student' && matched !== 'student');

    const result = matchTronClassCourses(rows, binding.userId);
    if (matched === 'incomplete') expect(result).toEqual({ matches: [], complete: false });
    else expect(result.matches.map((match) => match.role)).toEqual(matched ? [matched] : []);

    const { index, exams: examReader, source } = setup();
    expect((await index('platform:pa_fixture')).courses.map((course) => course.courseRole))
      .toEqual([listedTronClassCourseRole(evidence, binding.userId)]);

    const examResult = await examReader('platform:pa_fixture', { courseId: 101, revision: binding.revision });
    expect(examResult.exams.map((exam) => exam.id)).toEqual([401]);
    if (evidence.denyStudent) {
      // Course HTML that says student never overrides instructor or incomplete evidence.
      expect(examResult.exams[0]).toMatchObject({ attempted: null, score: null, scoreStatus: 'unread' });
      expect(source.fetchExamSubmissions).not.toHaveBeenCalled();
    } else {
      expect(source.fetchExamSubmissions).toHaveBeenCalledTimes(1);
    }
  });

  it.each([
    ['a teachers value that is not a list', { teachers: { id: binding.userId }, instructors: [other] }],
    ['an instructors value that is not a list', { instructors: 'unreadable', teachers: [other] }],
    ['an instructors number beside a teachers list that holds the user', { instructors: 12, teachers: [me] }],
  ])('fails the whole course read closed when the school sends %s', async (_case, raw) => {
    serveRawCourse(raw);
    await expect(tronClassLmsReadonlySource.fetchCourses(binding.cookies, { userId: binding.userId, status: 'ongoing' }))
      .rejects.toMatchObject({ code: 'TC_COURSES_INVALID' });

    const { index, exams: examReader, source } = setup();
    await expect(index('platform:pa_fixture')).rejects.toMatchObject({ code: 'TRONCLASS_SOURCE_UNAVAILABLE' });
    await expect(examReader('platform:pa_fixture', { courseId: 101, revision: binding.revision }))
      .rejects.toMatchObject({ code: 'TRONCLASS_SOURCE_UNAVAILABLE' });
    expect(source.fetchExamSubmissions).not.toHaveBeenCalled();
    expect(source.fetchCoursePage).not.toHaveBeenCalled();
  });
});
