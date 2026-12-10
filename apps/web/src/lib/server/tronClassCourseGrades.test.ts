// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NuniError } from '@campus/shared/src/nuni';
import { decodeTronClassCourseGrades } from '@campus/shared/src/tronClassCourseGrades';
import { createTronClassCourseGradesReader } from './tronClassIntegrationSource';
import type { LmsReadonlySource, LmsReadOptions } from './tronClassLmsSource';

vi.mock('./tronClassLmsSource', () => ({ tronClassLmsReadonlySource: {} }));

const courseId = 101;
const ownerKey = 'platform:synthetic-student';
const revision = 'a'.repeat(32);
const instant = '2026-12-06T03:00:00.000Z';
const course = { id: courseId, name: '合成課程', role: 'student' };
const binding = { schoolId: 'pu' as const, revision, userId: 12, account: 'synthetic-account',
  userName: '合成使用者', cookies: { session: 'synthetic-cookie' }, expiresAt: '2026-12-07T00:00:00.000Z' };
const student = '<input type="hidden" id="courseId" value="101"><input type="hidden" id="enrollment-is-student" value="True">';
const release = { announce_score_settings: {
  announce_score_type: 'immediate_announce', announce_raw_score_type: 'immediate_announce',
} };
const personal = { self_score: { total_score: 0, raw_score: 82.25 } };
const hidden = { state: 'unavailable', score: null };

function fixture(budgetMs?: number) {
  const bindings = { requireBinding: vi.fn().mockResolvedValue(binding), assertCurrent: vi.fn().mockResolvedValue(undefined) };
  const courses = vi.fn<LmsReadonlySource['fetchCourses']>().mockImplementation(async (_cookies, options) =>
    options.status === 'ongoing' ? [course] : []);
  const page = vi.fn<NonNullable<LmsReadonlySource['fetchCoursePage']>>().mockResolvedValue({ ok: true, value: student });
  const settings = vi.fn<NonNullable<LmsReadonlySource['fetchCourseScoreSettings']>>().mockResolvedValue({ ok: true, value: release });
  const scores = vi.fn<NonNullable<LmsReadonlySource['fetchCourseSelfScore']>>().mockResolvedValue({ ok: true, value: personal });
  const source: LmsReadonlySource = {
    fetchCourses: courses, fetchCoursePage: page, fetchCourseScoreSettings: settings, fetchCourseSelfScore: scores,
    fetchHomeworkPage: vi.fn(), fetchActivities: vi.fn(), fetchCourseAnnouncements: vi.fn(), fetchSiteAnnouncements: vi.fn(),
  };
  const reader = createTronClassCourseGradesReader({ bindings, source, now: () => Date.parse(instant), budgetMs });
  const read = (signal?: AbortSignal) => reader(ownerKey, courseId, revision, signal);
  return { bindings, courses, page, settings, scores, source, reader, read };
}

afterEach(() => vi.useRealTimers());

describe('the bound student’s published course grades', () => {
  it('rechecks the selected historical course and its student enrollment before returning published scores', async () => {
    const f = fixture();
    f.courses.mockImplementation(async (_, { status }) => status === 'ended' ? [course] : []);
    const result = await f.reader(ownerKey, courseId, revision, undefined, 'ended');
    expect(f.courses.mock.calls.map(call => call[1].status)).toEqual(['ended', 'ended']);
    expect(f.page).toHaveBeenCalledTimes(2);
    expect(result.totalScore).toEqual({ state: 'published', score: 0 });
  });

  it('returns the two independently published scores, including zero, without school-private fields', async () => {
    const f = fixture();
    f.scores.mockResolvedValue({ ok: true, value: { ...personal, cookies: 'private',
      students: [{ score: 99 }], self_score: { ...personal.self_score, instructor_score_time: 'private', comment: 'private' } } });
    const result = await f.read();
    expect(result).toEqual({ source: 'tronclass', schoolId: 'pu', courseId, revision, fetchedAt: instant,
      totalScore: { state: 'published', score: 0 }, rawScore: { state: 'published', score: 82.25 } });
    expect(decodeTronClassCourseGrades(result, { courseId, revision })).toEqual(result);
    expect(JSON.stringify(result)).not.toMatch(/private|cookie|student|account/);
    expect(f.scores).toHaveBeenCalledExactlyOnceWith(binding.cookies, courseId,
      expect.objectContaining({ signal: expect.any(AbortSignal), timeoutMs: 50_000 }));
    expect(f.settings).toHaveBeenCalledTimes(2);
    expect(f.courses.mock.calls.map(call => call[1].status)).toEqual(['ongoing', 'upcoming', 'ongoing', 'upcoming']);
    expect(f.page).toHaveBeenCalledTimes(2);
  });

  it.each([{}, { role: 'student' }, { enroll_role: 'student' }, { role: 'student', enroll_role: 'student' }])(
    'accepts only positive student HTML with compatible or truly absent legacy roles (%#)', async fields => {
      const f = fixture();
      f.courses.mockImplementation(async (_cookies, options) => options.status === 'ongoing' ? [{ id: courseId, name: course.name, ...fields }] : []);
      await expect(f.read()).resolves.toMatchObject({ totalScore: { state: 'published', score: 0 } });
    },
  );

  it.each([{ role: 'teacher' }, { enroll_role: 'teacher' }, { role: 'student', enroll_role: 'teacher' },
    { role: 'unknown' }, { role: 'ta' }, { role: null }, { role: undefined }, { enroll_role: ['student'] },
  ])('never lets student-shaped HTML override explicit denied role evidence (%#)', async fields => {
    const f = fixture();
    f.courses.mockImplementation(async (_cookies, options) => options.status === 'ongoing' ? [{ ...course, ...fields }] : []);
    await expect(f.read()).resolves.toMatchObject({ totalScore: hidden, rawScore: hidden });
    expect(f.page).not.toHaveBeenCalled();
    expect(f.settings).not.toHaveBeenCalled();
    expect(f.scores).not.toHaveBeenCalled();
  });

  it('rejects contradictory roles across the two course feeds', async () => {
    const f = fixture();
    f.courses.mockImplementation(async (_cookies, options) => [{ ...course, role: options.status === 'ongoing' ? 'student' : 'teacher' }]);
    await expect(f.read()).resolves.toMatchObject({ totalScore: hidden, rawScore: hidden });
    expect(f.scores).not.toHaveBeenCalled();
  });

  it.each([student.replace('True', 'False'), student.replace('101', '102'), '<html>no verified enrollment</html>'])(
    'requires positive fixed-course student HTML before reading publication or private scores (%#)', async html => {
      const f = fixture(); f.page.mockResolvedValue({ ok: true, value: html });
      await expect(f.read()).resolves.toMatchObject({ totalScore: hidden, rawScore: hidden });
      expect(f.settings).not.toHaveBeenCalled(); expect(f.scores).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['immediate_announce', undefined, 'published'], ['no_announce', true, 'unpublished'],
    ['timed_announce', true, 'published'], ['timed_announce', false, 'unpublished'],
    ['timed_announce', undefined, 'unavailable'], ['timed_announce', 1, 'unavailable'],
    ['timed_announce', 'true', 'unavailable'], ['unknown', true, 'unavailable'], [undefined, true, 'unavailable'],
  ])('follows the explicit school release rule %s / %s independently', async (type, passed, state) => {
    const f = fixture();
    f.settings.mockResolvedValue({ ok: true, value: { announce_score_settings: {
      announce_score_type: type, is_announce_score_time_passed: passed,
      announce_raw_score_type: 'no_announce', announce_score_time: '2000-01-01T00:00:00Z',
    } } });
    await expect(f.read()).resolves.toMatchObject({ totalScore: { state, score: state === 'published' ? 0 : null },
      rawScore: { state: 'unpublished', score: null } });
    expect(f.scores).toHaveBeenCalledTimes(state === 'published' ? 1 : 0);
  });

  it('can release raw score without disclosing the unpublished total', async () => {
    const f = fixture();
    f.settings.mockResolvedValue({ ok: true, value: { announce_score_settings: {
      announce_score_type: 'no_announce', announce_raw_score_type: 'timed_announce', is_announce_raw_score_time_passed: true,
    } } });
    await expect(f.read()).resolves.toMatchObject({ totalScore: { state: 'unpublished', score: null }, rawScore: { state: 'published', score: 82.25 } });
  });

  it('does not adopt the legacy UI’s public default for missing settings fields', async () => {
    const f = fixture(); f.settings.mockResolvedValue({ ok: true, value: { announce_score_settings: {} } });
    await expect(f.read()).resolves.toMatchObject({ totalScore: hidden, rawScore: hidden });
    expect(f.scores).not.toHaveBeenCalled();
  });

  it.each([null, undefined, '', '0', false, [], {}, Number.NaN, Number.POSITIVE_INFINITY])(
    'keeps a missing or unsupported published score unavailable instead of making zero (%#)', async score => {
      const f = fixture(); f.scores.mockResolvedValue({ ok: true, value: { self_score: { total_score: score, raw_score: score } } });
      await expect(f.read()).resolves.toMatchObject({ totalScore: hidden, rawScore: hidden });
    },
  );

  it.each([0, -1.5, 102.25])('preserves a finite numeric school score %s without a fabricated maximum', async score => {
    const f = fixture(); f.scores.mockResolvedValue({ ok: true, value: { self_score: { total_score: score, raw_score: 0 } } });
    await expect(f.read()).resolves.toMatchObject({ totalScore: { state: 'published', score }, rawScore: { state: 'published', score: 0 } });
  });

  it.each(['no_announce', 'unknown'] as const)('withdraws a score when the final publication setting becomes %s', async type => {
    const f = fixture();
    f.settings.mockResolvedValueOnce({ ok: true, value: release }).mockResolvedValueOnce({ ok: true, value: { announce_score_settings: {
      announce_score_type: type, announce_raw_score_type: 'immediate_announce',
    } } });
    await expect(f.read()).resolves.toMatchObject({ totalScore: { state: type === 'no_announce' ? 'unpublished' : 'unavailable', score: null },
      rawScore: { state: 'published', score: 82.25 } });
  });

  it('does not disclose a score that became public only after the private response was fetched', async () => {
    const f = fixture();
    f.settings.mockResolvedValueOnce({ ok: true, value: { announce_score_settings: {
      announce_score_type: 'no_announce', announce_raw_score_type: 'immediate_announce',
    } } }).mockResolvedValueOnce({ ok: true, value: release });
    await expect(f.read()).resolves.toMatchObject({ totalScore: hidden, rawScore: { state: 'published', score: 82.25 } });
  });

  it.each(['teacher', 'removed', 'html'] as const)('discards a private score after enrollment changes: %s', async changed => {
    const f = fixture();
    f.scores.mockImplementationOnce(async () => {
      if (changed === 'html') f.page.mockResolvedValue({ ok: true, value: student.replace('True', 'False') });
      else f.courses.mockImplementation(async (_cookies, options) =>
        changed === 'teacher' && options.status === 'ongoing' ? [{ ...course, role: 'teacher' }] : []);
      return { ok: true, value: personal };
    });
    await expect(f.read()).resolves.toMatchObject({ totalScore: hidden, rawScore: hidden });
  });

  it.each(['score', 'settings'] as const)('preserves a failed %s request as an actionable read failure', async kind => {
    const f = fixture();
    (kind === 'score' ? f.scores : f.settings).mockResolvedValue({ ok: false, status: 503 });
    await expect(f.read()).rejects.toMatchObject({ status: 503, code: 'TRONCLASS_SOURCE_UNAVAILABLE' });
  });

  it.each(['score', 'settings'] as const)('preserves an expired school session during %s read', async kind => {
    const f = fixture();
    (kind === 'score' ? f.scores : f.settings).mockRejectedValue(new Error('TronClass session 已失效'));
    await expect(f.read()).rejects.toMatchObject({ status: 401, code: 'TRONCLASS_RECONNECT_REQUIRED' });
  });

  it.each([{}, { self_score: null }, { self_score: [] }, { error: 'private', ...personal },
    { ...personal, student_id: 999 }, { self_score: { total_score: 91, user_id: 999 } },
    { ...personal, course_id: 102 }, { self_score: { total_score: 91, course_id: 102 } },
  ])('rejects malformed, foreign, or error-shaped own-score responses (%#)', async raw => {
    const f = fixture(); f.scores.mockResolvedValue({ ok: true, value: raw });
    await expect(f.read()).rejects.toMatchObject({ status: 502, code: 'TRONCLASS_INVALID_SOURCE' });
  });

  it.each([{}, { announce_score_settings: null }, { ...release, course_id: 102 }, { ...release, user_id: 999 },
    { announce_score_settings: { ...release.announce_score_settings, success: false } },
  ])('rejects invalid publication envelopes before requesting a score (%#)', async raw => {
    const f = fixture(); f.settings.mockResolvedValue({ ok: true, value: raw });
    await expect(f.read()).rejects.toMatchObject({ status: 502, code: 'TRONCLASS_INVALID_SOURCE' });
    expect(f.scores).not.toHaveBeenCalled();
  });

  it('never reads another course or accepts an obsolete binding revision', async () => {
    const f = fixture();
    await expect(f.reader(ownerKey, 102, revision)).rejects.toMatchObject({ status: 403, code: 'TRONCLASS_COURSE_NOT_FOUND' });
    await expect(f.reader(ownerKey, courseId, 'b'.repeat(32))).rejects.toMatchObject({ status: 409, code: 'TRONCLASS_BINDING_CHANGED' });
    expect(f.page).not.toHaveBeenCalled(); expect(f.settings).not.toHaveBeenCalled(); expect(f.scores).not.toHaveBeenCalled();
  });

  it('does not read a score when the second enrollment feed is unavailable', async () => {
    const f = fixture();
    f.courses.mockImplementation(async (_cookies, options) => {
      if (options.status === 'upcoming') throw new Error('unavailable');
      return [course];
    });
    await expect(f.read()).rejects.toMatchObject({ status: 503, code: 'TRONCLASS_SOURCE_UNAVAILABLE' });
    expect(f.scores).not.toHaveBeenCalled();
  });

  it('discards the school result if the owner binding changes during the private read', async () => {
    const f = fixture();
    f.scores.mockImplementationOnce(async () => {
      f.bindings.assertCurrent.mockRejectedValue(new NuniError(409, 'TRONCLASS_BINDING_CHANGED'));
      return { ok: true, value: personal };
    });
    await expect(f.read()).rejects.toMatchObject({ status: 409, code: 'TRONCLASS_BINDING_CHANGED' });
  });

  it('bounds an uncooperative private read and aborts its signal without exposing late data', async () => {
    vi.useFakeTimers();
    const f = fixture(40);
    let options: LmsReadOptions | undefined;
    f.scores.mockImplementation((_cookies, _courseId, readOptions) => {
      options = readOptions;
      return new Promise(() => {});
    });
    const pending = expect(f.read()).rejects.toMatchObject({ code: 'TRONCLASS_READ_TIMEOUT' });
    await vi.advanceTimersByTimeAsync(40);
    await pending;
    expect(options?.signal?.aborted).toBe(true);
    expect(f.scores).toHaveBeenCalledTimes(1); expect(f.settings).toHaveBeenCalledTimes(1);
  });

  it('does not start any reads when the caller has already cancelled', async () => {
    const f = fixture(); const controller = new AbortController(); controller.abort();
    await expect(f.read(controller.signal)).rejects.toMatchObject({ code: 'TRONCLASS_READ_TIMEOUT' });
    expect(f.courses).not.toHaveBeenCalled(); expect(f.scores).not.toHaveBeenCalled();
  });

  it('cancels an active read promptly and starts no follow-up request after a late private response', async () => {
    const f = fixture(); const controller = new AbortController();
    let complete!: () => void;
    let options: LmsReadOptions | undefined;
    f.scores.mockImplementation((_cookies, _courseId, readOptions) => {
      options = readOptions;
      return new Promise(resolve => { complete = () => resolve({ ok: true, value: personal }); });
    });
    const pending = expect(f.read(controller.signal)).rejects.toMatchObject({ code: 'TRONCLASS_READ_TIMEOUT' });
    await vi.waitFor(() => expect(f.scores).toHaveBeenCalledTimes(1));
    controller.abort();
    await pending;
    expect(options?.signal?.aborted).toBe(true);
    complete();
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(f.scores).toHaveBeenCalledTimes(1);
    expect(f.settings).toHaveBeenCalledTimes(1);
    expect(f.page).toHaveBeenCalledTimes(1);
    expect(f.courses).toHaveBeenCalledTimes(2);
  });
});
