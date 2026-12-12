// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { NuniError } from '@campus/shared/src/nuni';
import { createTronClassExamReader, createTronClassIntegrationReader } from './tronClassIntegrationSource';
import type { LmsReadonlySource } from './tronClassLmsSource';

vi.mock('./tronClassLmsSource', () => ({ tronClassLmsReadonlySource: {} }));

const course = { id: 101, name: '資料庫管理', course_code: 'CS01', teachers: [], semester: { name: '115-1' }, status: 'ongoing' };
const binding = { schoolId: 'pu' as const, revision: 'revision_1234567890', account: '410000001', userId: 12, userName: '測試同學',
  cookies: { session: 'private-cookie' }, expiresAt: '2026-11-14T00:00:00Z' };
// Shape recorded from the PU deployment (docs/TRONCLASS_REAL_SCHEMA_2026_05_13.md).
const practice = { id: 401, title: '期中考前複習', type: 'exam', is_practice_mode: true, exam_submissions: [9001],
  start_time: '2026-03-26T02:00:00Z', end_time: '2026-04-17T02:00:00Z', is_closed: true, is_started: true };
const formal = { id: 402, title: '期末考', type: 'exam', is_practice_mode: false, exam_submissions: [],
  start_time: '2026-06-20T02:00:00Z', end_time: '2026-06-20T04:00:00Z', is_closed: false, is_started: true };
const submissions = { exam_score: 87.5, exam_final_score: null, submissions: [{ id: 9001, exam_id: 401, score: '87.5' }] };
// Server-rendered enrollment evidence from the fixed course page.
const studentPage = '<input type="hidden" id="courseId" value="101"><input type="hidden" id="enrollment-is-student" value="True">';

function setup(exams: unknown[] = [practice, formal]) {
  const bindings = { requireBinding: vi.fn().mockResolvedValue(binding), assertCurrent: vi.fn().mockResolvedValue(undefined) };
  const source: LmsReadonlySource = {
    fetchCourses: vi.fn().mockImplementation(async (_cookie, opts) => opts.status === 'ongoing' ? [course] : []),
    fetchHomeworkPage: vi.fn(), fetchActivities: vi.fn(), fetchCourseAnnouncements: vi.fn(), fetchSiteAnnouncements: vi.fn(),
    fetchExams: vi.fn().mockResolvedValue({ ok: true, value: exams }),
    fetchExamSubmissions: vi.fn().mockImplementation(async (_cookies, examId) => ({
      ok: true, value: { ...submissions, submissions: [{ ...submissions.submissions[0], exam_id: examId }] },
    })),
    fetchCoursePage: vi.fn().mockResolvedValue({ ok: true, value: studentPage }),
  };
  return { reader: createTronClassExamReader({ bindings, source, now: () => Date.parse('2026-06-20T03:00:00Z') }), bindings, source };
}

describe('TronClass exam reader', () => {
  it('rechecks historical student membership before disclosing historical exam scores', async () => {
    const { source, reader } = setup([practice]);
    vi.mocked(source.fetchCourses).mockImplementation(async (_, { status }) => status === 'ended' ? [course] : []);
    const result = await reader('platform:owner', { courseId: course.id, revision: binding.revision, coursePeriod: 'ended' });
    expect(vi.mocked(source.fetchCourses).mock.calls.map(call => call[1].status)).toEqual(['ended', 'ended']);
    expect(result.exams[0].score).toBe('87.5');
  });

  it('reports exam windows, own attempts and the published score without exposing cookies', async () => {
    const { reader, source } = setup();
    const result = await reader('platform:pa_fixture', { courseId: 101, revision: binding.revision });
    expect(result).toEqual({
      kind: 'course-exams', revision: binding.revision, fetchedAt: '2026-06-20T03:00:00.000Z', courseId: 101, partial: false,
      exams: [
        { id: 401, courseId: 101, courseName: '資料庫管理', title: '期中考前複習', kind: 'practice',
          opensAt: '2026-03-26T02:00:00.000Z', closesAt: '2026-04-17T02:00:00.000Z', window: 'closed',
          attempted: true, attempts: 1, score: '87.5', scoreStatus: 'available', receipts: [],
          href: 'https://tronclass.pu.edu.tw/course/101/content' },
        { id: 402, courseId: 101, courseName: '資料庫管理', title: '期末考', kind: 'exam',
          opensAt: '2026-06-20T02:00:00.000Z', closesAt: '2026-06-20T04:00:00.000Z', window: 'open',
          attempted: false, attempts: 0, score: null, scoreStatus: 'none',
          href: 'https://tronclass.pu.edu.tw/course/101/content' },
      ],
    });
    expect(JSON.stringify(result)).not.toContain('private-cookie');
    // Only attempted exams cost a score request, and only for the bound student.
    expect(source.fetchExamSubmissions).toHaveBeenCalledTimes(1);
    expect(vi.mocked(source.fetchExamSubmissions!).mock.calls[0].slice(0, 2)).toEqual([binding.cookies, 401]);
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
  });

  it('refuses a course outside the verified owner course list before reading its exams', async () => {
    const { reader, source } = setup();
    await expect(reader('platform:pa_fixture', { courseId: 999, revision: binding.revision }))
      .rejects.toMatchObject({ status: 403, code: 'TRONCLASS_COURSE_NOT_FOUND' });
    expect(source.fetchExams).not.toHaveBeenCalled();
  });

  it('does not declare a missing upcoming course revoked when its directory read fails', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookie, opts) => {
      if (opts.status === 'upcoming') throw new Error('temporary directory failure');
      return [course];
    });
    await expect(reader('platform:pa_fixture', { courseId: 102, revision: binding.revision }))
      .rejects.toMatchObject({ status: 503, code: 'TRONCLASS_SOURCE_UNAVAILABLE' });
    expect(source.fetchExams).not.toHaveBeenCalled();
    expect(source.fetchExamSubmissions).not.toHaveBeenCalled();
  });

  it('still reads a positively verified ongoing course when the upcoming directory fails', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookie, opts) => {
      if (opts.status === 'upcoming') throw new Error('temporary directory failure');
      return [course];
    });
    const result = await reader('platform:pa_fixture', { courseId: 101, revision: binding.revision });
    expect(result.exams.map(exam => exam.id)).toEqual([401, 402]);
    expect(source.fetchExams).toHaveBeenCalledTimes(1);
    // Without the upcoming feed a conflicting course role cannot be ruled out.
    expect(result.partial).toBe(true);
    expect(result.exams[0]).toMatchObject({ attempted: null, score: null, scoreStatus: 'unread' });
    expect(source.fetchExamSubmissions).not.toHaveBeenCalled();
  });

  it('rejects a replaced binding before any school read', async () => {
    const { reader, source } = setup();
    await expect(reader('platform:pa_fixture', { courseId: 101, revision: 'revision_9876543210' }))
      .rejects.toMatchObject({ status: 409, code: 'TRONCLASS_BINDING_CHANGED' });
    expect(source.fetchCourses).not.toHaveBeenCalled();
    expect(source.fetchExams).not.toHaveBeenCalled();
  });

  it('rejects a binding replaced during the upcoming course read before requesting exams', async () => {
    const { reader, source, bindings } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, opts) => {
      if (opts.status === 'upcoming') {
        bindings.assertCurrent.mockRejectedValue(new NuniError(409, 'TRONCLASS_BINDING_CHANGED'));
        return [];
      }
      return [course];
    });
    await expect(reader('platform:pa_fixture', { courseId: 101, revision: binding.revision }))
      .rejects.toMatchObject({ status: 409, code: 'TRONCLASS_BINDING_CHANGED' });
    expect(source.fetchExams).not.toHaveBeenCalled();
    expect(source.fetchExamSubmissions).not.toHaveBeenCalled();
  });

  it.each([false, true])('prioritizes binding replacement over a missing course (partial directory: %s)', async (partial) => {
    const { reader, source, bindings } = setup();
    const sync = createTronClassIntegrationReader({ bindings, source });
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, opts) => {
      if (opts.status === 'upcoming') {
        bindings.assertCurrent.mockRejectedValue(new NuniError(409, 'TRONCLASS_BINDING_CHANGED'));
        if (partial) throw new Error('temporary directory failure');
        return [];
      }
      return [course];
    });
    for (const read of [
      () => reader('platform:pa_fixture', { courseId: 999, revision: binding.revision }),
      () => sync('platform:pa_fixture', { courseId: 999, revision: binding.revision }),
    ]) {
      bindings.assertCurrent.mockResolvedValue(undefined);
      await expect(read()).rejects.toMatchObject({ status: 409, code: 'TRONCLASS_BINDING_CHANGED' });
    }
    expect(source.fetchCourses).toHaveBeenCalledTimes(4);
    expect(source.fetchExams).not.toHaveBeenCalled();
    expect(source.fetchExamSubmissions).not.toHaveBeenCalled();
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
    expect(source.fetchActivities).not.toHaveBeenCalled();
    expect(source.fetchCourseAnnouncements).not.toHaveBeenCalled();
  });

  it('does not start another score batch after the binding is replaced', async () => {
    const exams = Array.from({ length: 4 }, (_, index) => ({ ...practice, id: 401 + index }));
    const { reader, source, bindings } = setup(exams);
    let reads = 0;
    vi.mocked(source.fetchExamSubmissions!).mockImplementation(async () => {
      if (++reads === 3) bindings.assertCurrent.mockRejectedValue(new NuniError(409, 'TRONCLASS_BINDING_CHANGED'));
      return { ok: true, value: submissions };
    });
    await expect(reader('platform:pa_fixture', { courseId: 101, revision: binding.revision }))
      .rejects.toMatchObject({ status: 409, code: 'TRONCLASS_BINDING_CHANGED' });
    expect(source.fetchExamSubmissions).toHaveBeenCalledTimes(3);
    expect(vi.mocked(source.fetchExamSubmissions!).mock.calls.map(call => call[1])).not.toContain(404);
  });

  it('does not turn a failed exam feed into "no exams"', async () => {
    const { reader, source } = setup();
    vi.mocked(source.fetchExams!).mockResolvedValue({ ok: false, status: 500 });
    await expect(reader('platform:pa_fixture', { courseId: 101 }))
      .rejects.toMatchObject({ code: 'TRONCLASS_SOURCE_UNAVAILABLE' });
  });

  it.each([
    ['a repeated exam id', [practice, { ...formal, id: 401 }]],
    ['an exam of another course', [{ ...formal, course_id: 102 }]],
    ['an exam without a title', [{ ...formal, title: '' }]],
  ])('rejects %s instead of returning a misleading list', async (_name, exams) => {
    const { reader } = setup(exams);
    await expect(reader('platform:pa_fixture', { courseId: 101 })).rejects.toMatchObject({ code: 'TRONCLASS_INVALID_SOURCE' });
  });

  it('omits hidden exams and never reads their scores', async () => {
    const { reader, source } = setup([{ ...practice, is_hidden: true }, formal]);
    const result = await reader('platform:pa_fixture', { courseId: 101 });
    expect(result.exams.map((exam) => exam.id)).toEqual([402]);
    expect(source.fetchExamSubmissions).not.toHaveBeenCalled();
  });

  it.each([
    ['announce_score_status', { announce_score_status: 'no_announce' }],
    ['is_announce_score_time_passed', { is_announce_score_time_passed: false }],
    ['timed publication without a confirmed release', { announce_score_status: 'timed_announce' }],
    ['unrecognized publication mode', { announce_score_status: 'unknown' }],
  ])('reads receipt metadata but never releases a score withheld by %s', async (_name, flag) => {
    const { reader, source } = setup([{ ...practice, ...flag }]);
    const result = await reader('platform:pa_fixture', { courseId: 101 });
    expect(result.exams[0]).toMatchObject({ attempted: true, score: null, scoreStatus: 'unpublished', receipts: [] });
    expect(source.fetchExamSubmissions).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(result)).not.toContain('87.5');
  });


  it.each([
    { exam_id: 402 }, { course_id: 102 }, { student_id: 13 }, { user_id: 14 },
    { errors: [] }, { announce_score_status: 'no_announce' }, { student: { id: 13 } }, { user: { id: 13 } },
    { submissions: [{ exam_id: 401, user_id: 14 }] }, { submissions: [{ exam_id: 402 }] },
  ])('withholds a score from an unverified submissions response (%j)', async fields => {
    const { reader, source } = setup([practice]);
    vi.mocked(source.fetchExamSubmissions!).mockResolvedValue({ ok: true, value: { ...submissions, ...fields } });
    const result = await reader('platform:pa_fixture', { courseId: 101 });
    expect(result).toMatchObject({ partial: true, exams: [{ score: null, scoreStatus: 'unread' }] });
  });

  it.each([
    { student_id: 13 }, { user_id: 14 }, { exam_id: 402 }, { course_id: 102 },
    { student: { id: 13 } }, { user: { id: 14 } },
  ])('keeps the exam but withholds only its personal results for a conflicting list attempt (%j)', async fields => {
    const { reader, source } = setup([{ ...practice, exam_submissions: [9001, { id: 9002, ...fields }] },
      { ...formal, exam_submissions: [{ id: 9003 }] }]);
    const result = await reader('platform:owner', { courseId: course.id, revision: binding.revision });
    expect(result.partial).toBe(true);
    expect(result.exams[0]).toMatchObject({ id: practice.id, attempted: null, attempts: null, score: null, scoreStatus: 'unread' });
    expect(result.exams[1]).toMatchObject({ id: formal.id, attempted: true, attempts: 1, score: '87.5' });
    expect(vi.mocked(source.fetchExamSubmissions!).mock.calls.map(call => call[1])).toEqual([formal.id]);
  });

  it('keeps the exam and marks the result partial when its score cannot be read', async () => {
    const { reader, source } = setup([practice]);
    vi.mocked(source.fetchExamSubmissions!).mockResolvedValue({ ok: false, status: 500 });
    const result = await reader('platform:pa_fixture', { courseId: 101 });
    expect(result.partial).toBe(true);
    expect(result.exams[0]).toMatchObject({ id: 401, attempted: true, score: null, scoreStatus: 'unread' });
  });

  it('does not invent a score or an attempt state the source did not report', async () => {
    const { reader, source } = setup([{ id: 403, title: '隨堂測驗' }]);
    vi.mocked(source.fetchExamSubmissions!).mockResolvedValue({ ok: true, value: { submissions: [{ id: 1 }], exam_score: null } });
    const result = await reader('platform:pa_fixture', { courseId: 101 });
    expect(result.exams[0]).toMatchObject({ kind: 'unknown', window: 'unknown', attempted: null, attempts: null,
      score: null, scoreStatus: 'unread', opensAt: null, closesAt: null });
    expect(source.fetchExamSubmissions).not.toHaveBeenCalled();
  });

  it('bounds score reads for a course with many attempted exams', async () => {
    const many = Array.from({ length: 20 }, (_, index) => ({ ...practice, id: 500 + index, title: `小考 ${index + 1}` }));
    const { reader, source } = setup(many);
    vi.mocked(source.fetchExamSubmissions!).mockImplementation(async (_cookies, examId) => ({ ok: true, value: {
      exam_score: 87.5, submissions: [{ id: examId * 10, exam_id: examId, course_id: 101, student_id: 12, score: '87.5' }],
    } }));
    const result = await reader('platform:pa_fixture', { courseId: 101 });
    expect(source.fetchExamSubmissions).toHaveBeenCalledTimes(12);
    expect(result.partial).toBe(true);
    expect(result.exams).toHaveLength(20);
    expect(result.exams.filter((exam) => exam.scoreStatus === 'unread')).toHaveLength(8);
  });

  describe('personal results need the student role', () => {
    const withheld = { attempted: null, attempts: null, score: null, scoreStatus: 'unread' };

    it.each([
      { role: 'teacher' }, { enroll_role: 'teacher' }, { role: 'student', enroll_role: 'teacher' },
      { role: 'ta' }, { role: null }, { enroll_role: ['student'] },
    ])('keeps the exam list but withholds attempts and scores for course role %j', async (fields) => {
      const { reader, source } = setup();
      vi.mocked(source.fetchCourses).mockImplementation(async (_cookie, opts) =>
        opts.status === 'ongoing' ? [{ ...course, ...fields }] : []);
      const result = await reader('platform:pa_fixture', { courseId: 101, revision: binding.revision });
      expect(result.exams.map((exam) => exam.id)).toEqual([401, 402]);
      for (const exam of result.exams) expect(exam).toMatchObject(withheld);
      expect(source.fetchExamSubmissions).not.toHaveBeenCalled();
      expect(source.fetchCoursePage).not.toHaveBeenCalled();
    });

    const me = { id: binding.userId, name: '測試同學' };
    it.each([
      ['an instructor id in the instructors alias', { role: 'student', instructors: [me], teachers: [] }],
      ['an instructor id in the teachers alias', { role: 'student', instructors: [], teachers: [me] }],
      ['an instructor id in 31st place', { teachers: Array.from({ length: 30 }, (_, index) => ({ id: 900 + index })).concat(me) }],
      ['an instructor list too long to rule the user out', { teachers: Array.from({ length: 201 }, (_, index) => ({ id: 900 + index })) }],
    ])('withholds attempts and scores for %s even when the course HTML says student', async (_name, fields) => {
      const { reader, source } = setup();
      vi.mocked(source.fetchCourses).mockImplementation(async (_cookie, opts) =>
        opts.status === 'ongoing' ? [{ ...course, ...fields }] : []);
      const result = await reader('platform:pa_fixture', { courseId: 101, revision: binding.revision });
      expect(result.exams.map((exam) => exam.id)).toEqual([401, 402]);
      for (const exam of result.exams) expect(exam).toMatchObject(withheld);
      expect(source.fetchExamSubmissions).not.toHaveBeenCalled();
    });

    it.each([
      ['a non-student page', studentPage.replace('True', 'False')],
      ['another course\'s page', studentPage.replace('101', '102')],
      ['an empty page', ''],
    ])('withholds attempts when the course HTML is %s', async (_name, html) => {
      const { reader, source } = setup();
      vi.mocked(source.fetchCoursePage!).mockResolvedValue({ ok: true, value: html });
      const result = await reader('platform:pa_fixture', { courseId: 101, revision: binding.revision });
      for (const exam of result.exams) expect(exam).toMatchObject(withheld);
      expect(source.fetchExamSubmissions).not.toHaveBeenCalled();
    });

    it('withholds attempts when the course page cannot be read', async () => {
      const { reader, source } = setup();
      vi.mocked(source.fetchCoursePage!).mockResolvedValue({ ok: false, status: 500 });
      const result = await reader('platform:pa_fixture', { courseId: 101, revision: binding.revision });
      for (const exam of result.exams) expect(exam).toMatchObject(withheld);
      expect(source.fetchExamSubmissions).not.toHaveBeenCalled();
    });

    it('does not choose a student role when the ongoing and upcoming feeds disagree', async () => {
      const { reader, source } = setup();
      vi.mocked(source.fetchCourses).mockImplementation(async (_cookie, opts) =>
        [{ ...course, role: opts.status === 'ongoing' ? 'student' : 'teacher' }]);
      const result = await reader('platform:pa_fixture', { courseId: 101, revision: binding.revision });
      for (const exam of result.exams) expect(exam).toMatchObject(withheld);
      expect(source.fetchExamSubmissions).not.toHaveBeenCalled();
    });

    it.each(['teacher', 'removed'] as const)('withdraws a read score when the course becomes %s during the read', async (change) => {
      const { reader, source } = setup([practice]);
      vi.mocked(source.fetchExamSubmissions!).mockImplementation(async () => {
        vi.mocked(source.fetchCourses).mockImplementation(async (_cookie, opts) =>
          change === 'teacher' && opts.status === 'ongoing' ? [{ ...course, role: 'teacher' }] : []);
        return { ok: true, value: submissions };
      });
      const result = await reader('platform:pa_fixture', { courseId: 101, revision: binding.revision });
      expect(result.exams[0]).toMatchObject(withheld);
      expect(source.fetchExamSubmissions).toHaveBeenCalledTimes(1);
    });

    it('withholds a read score when the role recheck cannot reach the school', async () => {
      const { reader, source } = setup([practice]);
      vi.mocked(source.fetchExamSubmissions!).mockImplementation(async () => {
        vi.mocked(source.fetchCourses).mockRejectedValue(new Error('temporary directory failure'));
        return { ok: true, value: submissions };
      });
      const result = await reader('platform:pa_fixture', { courseId: 101, revision: binding.revision });
      expect(result.partial).toBe(true);
      expect(result.exams[0]).toMatchObject(withheld);
    });

    it('withdraws a read score when the course page stops showing a student', async () => {
      const { reader, source } = setup([practice]);
      vi.mocked(source.fetchCoursePage!)
        .mockResolvedValueOnce({ ok: true, value: studentPage })
        .mockResolvedValueOnce({ ok: true, value: studentPage.replace('True', 'False') });
      const result = await reader('platform:pa_fixture', { courseId: 101, revision: binding.revision });
      expect(result.exams[0]).toMatchObject(withheld);
    });

    it('checks the role once before and once after the score reads', async () => {
      const { reader, source } = setup();
      await reader('platform:pa_fixture', { courseId: 101, revision: binding.revision });
      expect(source.fetchCoursePage).toHaveBeenCalledTimes(2);
    });

    it.each([
      ['a published time in the future', { publish_time: '2099-01-01T00:00:00Z' }],
      ['an unpublished exam', { is_published: false }],
    ])('omits %s', async (_name, change) => {
      const { reader, source } = setup([{ ...practice, ...change }, formal]);
      const result = await reader('platform:pa_fixture', { courseId: 101, revision: binding.revision });
      expect(result.exams.map((exam) => exam.id)).toEqual([402]);
      expect(source.fetchExamSubmissions).not.toHaveBeenCalled();
    });
  });

  it('stops when the school session is rejected during a score read', async () => {
    const { reader, source } = setup([practice]);
    vi.mocked(source.fetchExamSubmissions!).mockRejectedValue(new Error('TronClass session 已失效，請重新登入'));
    await expect(reader('platform:pa_fixture', { courseId: 101 }))
      .rejects.toMatchObject({ status: 401, code: 'TRONCLASS_RECONNECT_REQUIRED' });
  });
});


describe('merged exam receipt boundaries', () => {
  const receipt = { id: 9001, exam_id: 401, course_id: 101, student_id: 12,
    submitted_at: '2026-04-17T02:00:00Z', submit_method: 'submitted_by_time_limit', score: '87.5' };
  it('keeps a confirmed receipt while the score remains unpublished', async () => {
    const { reader, source } = setup([{ ...practice, announce_score_status: 'no_announce' }]);
    vi.mocked(source.fetchExamSubmissions!).mockResolvedValue({ ok: true, value: { submissions: [receipt], exam_score: 87.5 } });
    const result = await reader('platform:pa_fixture', { courseId: 101, revision: binding.revision });
    expect(result.exams[0]).toMatchObject({ score: null, scoreStatus: 'unpublished',
      receipts: [{ id: 9001, submittedAt: '2026-04-17T02:00:00.000Z', method: 'time-limit' }] });
  });
  it.each([{ course_id: 999 }, { student_id: 99 }, { user_id: 99 }, { exam_id: 999 }])(
    'rejects mismatched receipt scope %j without leaking the score', async mismatch => {
      const { reader, source } = setup([practice]);
      vi.mocked(source.fetchExamSubmissions!).mockResolvedValue({ ok: true, value: {
        submissions: [{ ...receipt, ...mismatch }], exam_score: 87.5,
      } });
      const result = await reader('platform:pa_fixture', { courseId: 101, revision: binding.revision });
      expect(result.partial).toBe(true);
      expect(result.exams[0]).toMatchObject({ receipts: null, score: null, scoreStatus: 'unread' });
    });
  it('does not call a created-only attempt a submitted receipt', async () => {
    const { reader, source } = setup([practice]);
    vi.mocked(source.fetchExamSubmissions!).mockResolvedValue({ ok: true, value: {
      submissions: [{ id: 9001, exam_id: 401, created_at: '2026-04-17T01:00:00Z' }],
    } });
    const result = await reader('platform:pa_fixture', { courseId: 101 });
    expect(result.exams[0].receipts).toEqual([]);
  });
  it('discards receipt and score if the final Agent consent check is revoked', async () => {
    const { reader, source } = setup([practice]);
    let received = false;
    vi.mocked(source.fetchExamSubmissions!).mockImplementation(async () => {
      received = true; return { ok: true, value: { submissions: [receipt], exam_score: 87.5 } };
    });
    const assertGrant = vi.fn(async () => { if (received) throw new NuniError(403, 'TRONCLASS_AGENT_PERMISSION_REQUIRED'); });
    await expect(reader('platform:pa_fixture', { courseId: 101 }, undefined, { binding, assertGrant }))
      .rejects.toMatchObject({ code: 'TRONCLASS_AGENT_PERMISSION_REQUIRED' });
  });
});
