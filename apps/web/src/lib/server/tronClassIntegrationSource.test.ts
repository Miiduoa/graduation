// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { decodeTronClassCourseExams, decodeTronClassExamScore } from '@campus/shared/src/tronClassCourseExams';
import { NuniError } from '@campus/shared/src/nuni';
import { createTronClassAgentService } from './tronClassAgent';
import { createTronClassCourseExamsReader, createTronClassExamScoreReader, createTronClassCourseIndexReader, createTronClassIntegrationReader } from './tronClassIntegrationSource';
import type { LmsHomeworkPage, LmsReadOptions, LmsReadResult, LmsReadonlySource } from './tronClassLmsSource';

vi.mock('./tronClassLmsSource', () => ({ tronClassLmsReadonlySource: {} }));

const course = { id: 101, name: '資料庫管理', course_code: 'CS01', teachers: [{ name: '林老師' }], semester: { name: '115-1' }, status: 'ongoing' };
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
  describe('the bound student’s published exam result', () => {
    const exam = { id: 202, course_id: course.id, type: 'exam', published: true, title: '期中考', is_announce_score_time_passed: true };
    const attempt = { id: 701, exam_id: exam.id, score: '0.0', submitted_at: '2026-04-17T02:00:00Z' };
    const personal = { exam_final_score: null, exam_score: 0, submissions: [attempt] };
    const student = '<input type="hidden" id="courseId" value="101"><input type="hidden" id="enrollment-is-student" value="True">';
    function fixture() {
      const { source, bindings } = setup();
      const list = vi.fn<NonNullable<LmsReadonlySource['fetchCourseExams']>>().mockResolvedValue({ ok: true, value: [exam] });
      const page = vi.fn<NonNullable<LmsReadonlySource['fetchCoursePage']>>().mockResolvedValue({ ok: true, value: student });
      const attempts = vi.fn<NonNullable<LmsReadonlySource['fetchMyExamSubmissions']>>().mockResolvedValue({ ok: true, value: personal });
      const read = createTronClassExamScoreReader({ bindings, source: { ...source,
        fetchCourseExams: list, fetchCoursePage: page, fetchMyExamSubmissions: attempts } });
      return { source, list, page, attempts, bindings, read: () => read('fixture:student', course.id, exam.id, binding.revision) };
    }
    it.each([
      { role: 'teacher' }, { enroll_role: 'teacher' },
      { role: 'student', enroll_role: 'teacher' }, { role: 'teacher', enroll_role: 'student' },
      { role: 'ta' }, { role: null }, { role: undefined }, { enroll_role: ['student'] },
    ])('does not let student HTML override explicit non-student or conflicting course evidence %j', async fields => {
      const f = fixture();
      vi.mocked(f.source.fetchCourses).mockImplementation(async (_cookies, options) =>
        options.status === 'ongoing' ? [{ ...course, ...fields }] : []);
      await expect(f.read()).resolves.toMatchObject({ state: 'unavailable', score: null,
        submission: { state: 'unknown', submittedAt: null } });
      expect(f.attempts).not.toHaveBeenCalled();
      expect(f.page).not.toHaveBeenCalled();
    });
    it.each([{}, { role: 'student' }, { enroll_role: 'student' }, { role: 'student', enroll_role: 'student' }])(
      'keeps a published zero readable with verified student HTML and compatible role evidence %j', async fields => {
        const f = fixture();
        vi.mocked(f.source.fetchCourses).mockImplementation(async (_cookies, options) =>
          options.status === 'ongoing' ? [{ ...course, ...fields }] : []);
        await expect(f.read()).resolves.toMatchObject({ state: 'published', score: 0 });
        expect(f.attempts).toHaveBeenCalledTimes(1);
        expect(f.page).toHaveBeenCalledTimes(2);
      });
    it('does not confirm an unpublished submission for a teacher from student-shaped metadata', async () => {
      const f = fixture();
      vi.mocked(f.source.fetchCourses).mockImplementation(async (_cookies, options) =>
        options.status === 'ongoing' ? [{ ...course, role: 'teacher' }] : []);
      f.list.mockResolvedValue({ ok: true, value: [{ ...exam, is_announce_score_time_passed: false, exam_submissions: [701] }] });
      await expect(f.read()).resolves.toMatchObject({ state: 'unavailable', score: null,
        submission: { state: 'unknown', submittedAt: null } });
      expect(f.attempts).not.toHaveBeenCalled();
    });
    it('does not choose a student role when the two course feeds disagree', async () => {
      const f = fixture();
      vi.mocked(f.source.fetchCourses).mockImplementation(async (_cookies, options) =>
        [{ ...course, role: options.status === 'ongoing' ? 'student' : 'teacher' }]);
      await expect(f.read()).resolves.toMatchObject({ state: 'unavailable', score: null });
      expect(f.attempts).not.toHaveBeenCalled();
    });
    it.each(['teacher', 'removed'] as const)('withdraws a read score when the final course evidence is %s', async change => {
      const f = fixture();
      f.attempts.mockImplementation(async () => {
        vi.mocked(f.source.fetchCourses).mockImplementation(async (_cookies, options) =>
          change === 'teacher' && options.status === 'ongoing' ? [{ ...course, role: 'teacher' }] : []);
        return { ok: true, value: personal };
      });
      await expect(f.read()).resolves.toMatchObject({ state: 'unavailable', score: null,
        submission: { state: 'unknown', submittedAt: null } });
      expect(f.attempts).toHaveBeenCalledTimes(1);
    });
    it.each([[null, 0], [84, 84]])('returns a verified result with a final override of %s', async (finalScore, expected) => {
      const f = fixture();
      f.attempts.mockResolvedValue({ ok: true, value: { ...personal, exam_final_score: finalScore } });
      expect(await f.read()).toEqual({ courseId: course.id, examId: exam.id, revision: binding.revision, state: 'published', score: expected,
        submission: { state: 'submitted', submittedAt: '2026-04-17T02:00:00.000Z' } });
      expect(f.page).toHaveBeenCalledTimes(2);
      expect(f.list).toHaveBeenCalledTimes(2);
      expect(f.attempts).toHaveBeenCalledExactlyOnceWith(binding.cookies, exam.id, expect.objectContaining({ signal: expect.any(AbortSignal) }));
    });
    it.each([
      [{ is_announce_score_time_passed: false }, 'unpublished'], [{ is_announce_score_time_passed: undefined }, 'unavailable'],
      [{ is_announce_score_time_passed: 1 }, 'unavailable'], [{ hidden: true }, 'unavailable'], [{ type: 'homework' }, 'unavailable'],
      [{ publish_time: '2099-01-01T00:00:00Z' }, 'unavailable'], [{ id: 999 }, 'unavailable'],
    ])('avoids fetching attempts without a visible, released exam %j', async (change, state) => {
      const f = fixture();
      f.list.mockResolvedValue({ ok: true, value: [{ ...exam, ...change as object }] });
      await expect(f.read()).resolves.toMatchObject({ state, score: null });
      expect(f.attempts).not.toHaveBeenCalled();
    });
    it('confirms a personal submission before score release without reading grades or inventing a timestamp', async () => {
      const f = fixture();
      f.list.mockResolvedValue({ ok: true, value: [{ ...exam, is_announce_score_time_passed: false, exam_submissions: [701] }] });
      await expect(f.read()).resolves.toMatchObject({ state: 'unpublished', score: null,
        submission: { state: 'submitted', submittedAt: null } });
      expect(f.attempts).not.toHaveBeenCalled();
      expect(f.page).toHaveBeenCalledTimes(2);
    });
    it.each([
      { exam_submissions: [] }, { exam_submissions: ['701'] }, { exam_submissions: [1, 1] },
      { submit_times: 2 }, { exam_submissions: [701], student_id: 999 }, { exam_submissions: [701], user: { id: 999 } },
    ])('does not claim a receipt from ambiguous student exam metadata %j', async values => {
      const f = fixture();
      f.list.mockResolvedValue({ ok: true, value: [{ ...exam, ...values, is_announce_score_time_passed: false }] });
      await expect(f.read()).resolves.toMatchObject({ submission: { state: 'unknown', submittedAt: null }, score: null });
      expect(f.attempts).not.toHaveBeenCalled();
    });
    it('rechecks the submission list and student role before confirming an unpublished receipt', async () => {
      const f = fixture();
      const entry = { ...exam, is_announce_score_time_passed: false, exam_submissions: [701] };
      f.list.mockResolvedValueOnce({ ok: true, value: [entry] }).mockResolvedValueOnce({ ok: true, value: [{ ...entry, exam_submissions: [] }] });
      await expect(f.read()).resolves.toMatchObject({ submission: { state: 'unknown', submittedAt: null } });
      f.list.mockResolvedValue({ ok: true, value: [entry] });
      f.page.mockResolvedValueOnce({ ok: true, value: student }).mockResolvedValueOnce({ ok: true, value: student.replace('True', 'False') });
      await expect(f.read()).resolves.toMatchObject({ submission: { state: 'unknown', submittedAt: null } });
      expect(f.attempts).not.toHaveBeenCalled();
    });
    it.each(['2026-04-17T10:00:00+08:00', '2026-04-17 10:00:00'])('accepts Taipei local and explicit-offset school timestamps (%s)', async submitted_at => {
      const f = fixture();
      f.attempts.mockResolvedValue({ ok: true, value: { exam_score: 0, submissions: [{ ...attempt, submitted_at }] } });
      await expect(f.read()).resolves.toMatchObject({ score: 0, submission: { state: 'submitted', submittedAt: '2026-04-17T02:00:00.000Z' } });
    });
    it('reports the most recent completed submission time independently of grading and attempt creation', async () => {
      const f = fixture();
      f.attempts.mockResolvedValue({ ok: true, value: { exam_score: null, submissions: [
        { ...attempt, score: null }, { ...attempt, id: 702, score: null, submitted_at: '2026-04-17T12:30:00.55Z' },
        { ...attempt, id: 703, submitted_at: null, created_at: '2026-04-18T12:30:00Z' },
      ] } });
      await expect(f.read()).resolves.toMatchObject({ state: 'unavailable', score: null,
        submission: { state: 'submitted', submittedAt: '2026-04-17T12:30:00.550Z' } });
    });
    it.each([{ student_id: 999 }, { exam_id: 998 }, { submitted_at: '2026-02-30T12:00:00Z' },
      { submitted_at: null, created_at: '2026-04-18T01:00:00Z' }])('does not turn mismatched or invalid attempts into a receipt %j', async change => {
      const f = fixture();
      f.attempts.mockResolvedValue({ ok: true, value: { ...personal, submissions: [{ ...attempt, ...change }] } });
      await expect(f.read()).resolves.toMatchObject({ score: null, submission: { state: 'unknown', submittedAt: null } });
    });
    it.each([student.replace('True', 'False'), student.replace('101', '102'), ''])(
      'requires positive server-rendered student enrollment before fetching attempts', async html => {
        const f = fixture();
        f.page.mockResolvedValue({ ok: true, value: html });
        await expect(f.read()).resolves.toMatchObject({ state: 'unavailable', score: null });
        expect(f.attempts).not.toHaveBeenCalled();
      });
    it.each([
      { submissions: [] }, { student_id: 999 }, { exam_score: null }, { exam_final_score: 'bad' }, { error: 'partial' },
      { submissions: [{ ...attempt, user_id: 999 }] }, { submissions: [{ ...attempt, exam_id: 998 }] },
      { submissions: [{ ...attempt, submitted_at: null }] }, { submissions: [{ ...attempt, score: null }] },
      { submissions: [attempt, attempt] },
    ])('keeps an unconfirmed or ungraded result out of the response %j', async change => {
      const f = fixture();
      f.attempts.mockResolvedValue({ ok: true, value: { ...personal, ...change } });
      await expect(f.read()).resolves.toMatchObject({ state: 'unavailable', score: null });
    });
    it('rechecks release and enrollment after a score was read', async () => {
      const unpublished = fixture();
      unpublished.list.mockResolvedValueOnce({ ok: true, value: [exam] })
        .mockResolvedValueOnce({ ok: true, value: [{ ...exam, is_announce_score_time_passed: false }] });
      await expect(unpublished.read()).resolves.toMatchObject({ state: 'unpublished', score: null });
      const reassigned = fixture();
      reassigned.page.mockResolvedValueOnce({ ok: true, value: student }).mockResolvedValueOnce({ ok: true, value: student.replace('True', 'False') });
      await expect(reassigned.read()).resolves.toMatchObject({ state: 'unavailable', score: null });
    });
  });

  describe('course exam schedule', () => {
    const owner = 'platform:test';
    it('reads one enrolled course and returns only visible schedule fields', async () => {
      const { source, bindings } = setup();
      source.fetchCourseExams = vi.fn().mockResolvedValue({ ok: true, value: [
        { id: 11, course_id: 101, title: '期中考', start_time: '2026-05-12 09:00:00', type: 'exam',
          is_practice_mode: false, is_closed: true, is_started: true,
          correct_answers: ['private'], submission: { score: 82 } },
        { id: 12, title: '未發布', published: false },
        { id: 13, title: '預約發布', publish_time: '2100-01-01T00:00:00Z' },
      ] });
      const value = await createTronClassCourseExamsReader({ source, bindings })(owner, 101, binding.revision);
      expect(value).toEqual({ courseId: 101, revision: binding.revision,
        exams: [{ id: 11, title: '期中考', startsAt: '2026-05-12T01:00:00.000Z', endsAt: null, kind: 'exam', availability: 'closed' }] });
      expect(source.fetchCourseExams).toHaveBeenCalledExactlyOnceWith(binding.cookies, 101,
        expect.objectContaining({ signal: expect.any(AbortSignal) }));
      expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
    });

    it.each([
      [true, false, false, 'practice', 'upcoming'],
      [false, false, true, 'exam', 'started'],
      [undefined, true, undefined, 'unknown', 'closed'],
      [1, 0, 1, 'unknown', 'unknown'],
      [true, false, null, 'practice', 'unknown'],
    ])('uses explicit school flags for exam type and availability', async (practice, closed, started, kind, availability) => {
      const { bindings, source } = setup();
      source.fetchCourseExams = vi.fn().mockResolvedValue({ ok: true, value: [
        { id: 11, type: 'exam', title: '測驗', is_practice_mode: practice, is_closed: closed, is_started: started },
      ] });
      const result = await createTronClassCourseExamsReader({ bindings, source })(owner, 101, binding.revision);
      expect(result.exams).toEqual([expect.objectContaining({ kind, availability })]);
    });

    it('rejects missing enrollment, mixed course data and revoked binding', async () => {
      const { source, bindings } = setup();
      source.fetchCourseExams = vi.fn().mockResolvedValue({ ok: true, value: [{ id: 4, course_id: 7, title: '跨課' }] });
      const read = createTronClassCourseExamsReader({ source, bindings });
      await expect(read(owner, 7, binding.revision)).rejects.toMatchObject({ status: 403 });
      expect(source.fetchCourseExams).not.toHaveBeenCalled();
      await expect(read(owner, 101, binding.revision)).rejects.toMatchObject({ code: 'TRONCLASS_INVALID_SOURCE' });
      vi.mocked(source.fetchCourseExams).mockImplementationOnce(async () => {
        bindings.assertCurrent.mockRejectedValue(new NuniError(409, 'TRONCLASS_BINDING_CHANGED'));
        return { ok: true, value: [] };
      });
      await expect(read(owner, 101, binding.revision)).rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED' });
    });

    it('keeps a failed exam request distinguishable from an empty schedule', async () => {
      const { source, bindings } = setup();
      source.fetchCourseExams = vi.fn().mockResolvedValue({ ok: false, status: 503 });
      await expect(createTronClassCourseExamsReader({ source, bindings })(owner, 101, binding.revision))
        .rejects.toMatchObject({ status: 503 });
    });
  });

  describe('shared exam responses', () => {
    const target = { courseId: 101, examId: 202, revision: 'a'.repeat(32) };
    const score = { ...target, state: 'unpublished', score: null };
    const schedule = { courseId: 101, revision: target.revision };
    const row = { id: 202, title: '測驗', startsAt: null, endsAt: null };

    it('reads prior replies without inventing a submission, type or schedule', () => {
      expect(decodeTronClassExamScore(score)).toEqual(score);
      expect(decodeTronClassCourseExams({ ...schedule, exams: [row] })).toEqual({ ...schedule, exams: [row] });
    });
    it.each([
      { state: 'unknown', submittedAt: '2026-04-17T02:00:00.000Z' },
      { state: 'submitted', submittedAt: 'tomorrow' }, { state: 'not-submitted', submittedAt: null },
    ])('rejects inconsistent or malformed submission details %j', submission => {
      expect(decodeTronClassExamScore({ ...score, submission })).toBeNull();
    });
    it('keeps a validated receipt independent of score release and rejects undocumented availability flags', () => {
      const submission = { state: 'submitted', submittedAt: null };
      expect(decodeTronClassExamScore({ ...score, submission })).toEqual({ ...score, submission });
      expect(decodeTronClassExamScore({ ...score, submission, score: 70 })).toBeNull();
      for (const flags of [{ kind: 0 }, { availability: true }, { availability: 'can-attempt' }])
        expect(decodeTronClassCourseExams({ ...schedule, exams: [{ ...row, ...flags }] })).toBeNull();
    });
  });

  it.each([
    [{ role: 'student' }, 'student'],
    [{ role: 'teacher' }, 'teacher'],
    [{ enroll_role: 'teacher' }, 'teacher'],
    [{ role: 'teacher', enroll_role: 'teacher' }, 'teacher'],
    [{ role: 'student', enroll_role: 'teacher' }, 'unknown'],
    [{ role: null, enroll_role: 'teacher' }, 'unknown'],
    [{ role: 'ta' }, 'unknown'],
    [{}, 'unknown'],
  ])('preserves course-scoped context without granting membership: %j', async (fields, courseRole) => {
    const { source, bindings, reader } = setup();
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, options) =>
      options.status === 'ongoing' ? [{ ...course, ...fields }] : []);
    const index = await createTronClassCourseIndexReader({ source, bindings })('platform:pa_fixture');
    expect(index.courses[0]).toMatchObject({ id: course.id, courseRole });
    expect(index.courses[0]).not.toHaveProperty('enroll_role');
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
    const { reader, source } = setup();
    vi.mocked(source.fetchHomeworkPage)
      .mockResolvedValueOnce({ ok: true, value: { homework_activities: Array.from({ length: 50 }, (_, n) => ({ ...assignment, id: 201 + n })), total: 51 } })
      .mockResolvedValueOnce({ ok: false, status: 503 });
    const result = await reader('platform:pa_fixture');
    expect(result).toMatchObject({ homework: [], partial: true, errors: [{ courseId: 101, area: 'homework' }] });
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
      const result = expect(read('platform:pa_fixture', { courseId: 101 }))
        .rejects.toMatchObject({ code: 'TRONCLASS_READ_TIMEOUT', status: 503 });
      await vi.advanceTimersByTimeAsync(100);
      await result;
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
});
