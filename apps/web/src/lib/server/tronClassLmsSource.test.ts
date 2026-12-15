// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';

const scraper = vi.hoisted(() => ({
  tcFetchCourses: vi.fn(),
  tcFetchHomeworkActivitiesPage: vi.fn(),
  tcFetchHomeworkActivityStrict: vi.fn(),
  tcFetchCoursePageForAuthorization: vi.fn(),
  tcFetchStudentHomeworkSubmissionList: vi.fn(),
  tcFetchMyHomeworkGroup: vi.fn(),
  tcFetchGroupHomeworkSubmissionList: vi.fn(),
  tcFetchSelfScoreStrict: vi.fn(),
  tcFetchAnnounceScoreSettingsStrict: vi.fn(),
  tcFetchActivitiesRaw: vi.fn(),
  tcFetchCourseAnnouncementsStrict: vi.fn(),
  tcFetchAnnouncementsStrict: vi.fn(),
  runWithTronClassOrigin: vi.fn(),
}));
vi.mock('../../../../../backend/functions/tronClassScraper.js', () => scraper);

import { tronClassLmsReadonlySource, tronClassLmsReadonlySourceFor } from './tronClassLmsSource';

const cookies = { session: 'synthetic-session' };
beforeEach(() => vi.resetAllMocks());

describe('real read-only source cancellation bridge', () => {
  it('uses the strict own-course score and publication methods with the same binding and read budget', async () => {
    const options = { signal: new AbortController().signal, timeoutMs: 1250 };
    const score = { self_score: { total_score: 0, raw_score: null } };
    const settings = { announce_score_settings: { announce_score_type: 'immediate_announce' } };
    scraper.tcFetchSelfScoreStrict.mockResolvedValue(score);
    scraper.tcFetchAnnounceScoreSettingsStrict.mockResolvedValue(settings);
    await expect(tronClassLmsReadonlySource.fetchCourseSelfScore!(cookies, 101, options)).resolves.toEqual({ ok: true, value: score });
    await expect(tronClassLmsReadonlySource.fetchCourseScoreSettings!(cookies, 101, options)).resolves.toEqual({ ok: true, value: settings });
    expect(scraper.tcFetchSelfScoreStrict).toHaveBeenCalledExactlyOnceWith(cookies, 101, options);
    expect(scraper.tcFetchAnnounceScoreSettingsStrict).toHaveBeenCalledExactlyOnceWith(cookies, 101, options);
  });

  it.each(['score', 'settings'] as const)('preserves session failure and distinguishes a failed %s read from an empty score', async kind => {
    const mock = kind === 'score' ? scraper.tcFetchSelfScoreStrict : scraper.tcFetchAnnounceScoreSettingsStrict;
    const read = kind === 'score' ? tronClassLmsReadonlySource.fetchCourseSelfScore! : tronClassLmsReadonlySource.fetchCourseScoreSettings!;
    mock.mockRejectedValueOnce(new Error('TronClass session 已失效，請重新登入'));
    await expect(read(cookies, 101)).rejects.toThrow('session 已失效');
    mock.mockRejectedValueOnce(Object.assign(new Error('private school response'), { status: 502 }));
    await expect(read(cookies, 101)).resolves.toEqual({ ok: false, status: 502 });
  });

  it('passes cancellation separately from the course query into internal scraper paging', async () => {
    const options = { signal: new AbortController().signal, timeoutMs: 1234 };
    const courses = [{ id: 101, name: '合成課程' }];
    scraper.tcFetchCourses.mockResolvedValue(courses);
    expect(await tronClassLmsReadonlySource.fetchCourses(cookies, { userId: 303, status: 'ongoing' }, options)).toBe(courses);
    expect(scraper.tcFetchCourses).toHaveBeenCalledExactlyOnceWith(cookies, { userId: 303, status: 'ongoing' }, options);
  });

  it('requests missing timetable details with the same authenticated session and cancellation budget', async () => {
    const options = { signal: new AbortController().signal, timeoutMs: 1234 };
    const query = { userId: 303, status: 'ongoing' as const, includeSchedule: true };
    scraper.tcFetchCourses.mockResolvedValue([]);
    await tronClassLmsReadonlySource.fetchCourses(cookies, query, options);
    expect(scraper.tcFetchCourses).toHaveBeenCalledExactlyOnceWith(cookies, query, options);
  });

  it('keeps the school HTTP status when a homework page is missing', async () => {
    scraper.tcFetchHomeworkActivitiesPage.mockRejectedValue(Object.assign(new Error('HTTP 404'), { status: 404 }));
    await expect(tronClassLmsReadonlySource.fetchHomeworkPage(cookies, 101, 1, 50))
      .resolves.toEqual({ ok: false, status: 404 });
  });

  it('forwards the operation signal and per-request timeout for every homework page', async () => {
    const options = { signal: new AbortController().signal, timeoutMs: 5678 };
    const page = { homework_activities: [], total: 0 };
    scraper.tcFetchHomeworkActivitiesPage.mockResolvedValue(page);
    expect(await tronClassLmsReadonlySource.fetchHomeworkPage(cookies, 101, 2, 50, options)).toEqual({ ok: true, value: page });
    expect(scraper.tcFetchHomeworkActivitiesPage).toHaveBeenCalledExactlyOnceWith(cookies, 101, 2, 50, options);
  });

  it('forwards cancellation into both strict activity and own-history transport', async () => {
    const options = { signal: new AbortController().signal, timeoutMs: 8000 };
    const activity = { id: 202, course_id: 101 };
    const history = { list: [] };
    scraper.tcFetchHomeworkActivityStrict.mockResolvedValue(activity);
    scraper.tcFetchStudentHomeworkSubmissionList.mockResolvedValue(history);
    expect(await tronClassLmsReadonlySource.fetchHomeworkActivity!(cookies, 202, options)).toEqual({ ok: true, value: activity });
    expect(await tronClassLmsReadonlySource.fetchStudentSubmissionList!(cookies, 202, 303, options)).toEqual({ ok: true, value: history });
    expect(scraper.tcFetchHomeworkActivityStrict).toHaveBeenCalledExactlyOnceWith(cookies, 202, options);
    expect(scraper.tcFetchStudentHomeworkSubmissionList).toHaveBeenCalledExactlyOnceWith(cookies, 202, 303, options);
  });

  it('forwards the same school session and bounded read options for both group reads', async () => {
    const options = { signal: new AbortController().signal, timeoutMs: 1500 };
    const membership = { group: { id: 702 } };
    const versions = { list: [] };
    scraper.tcFetchMyHomeworkGroup.mockResolvedValue(membership);
    scraper.tcFetchGroupHomeworkSubmissionList.mockResolvedValue(versions);
    await expect(tronClassLmsReadonlySource.fetchMyHomeworkGroup!(cookies, 701, options)).resolves.toEqual({ ok: true, value: membership });
    await expect(tronClassLmsReadonlySource.fetchGroupSubmissionList!(cookies, 202, 702, options)).resolves.toEqual({ ok: true, value: versions });
    expect(scraper.tcFetchMyHomeworkGroup).toHaveBeenCalledExactlyOnceWith(cookies, 701, options);
    expect(scraper.tcFetchGroupHomeworkSubmissionList).toHaveBeenCalledExactlyOnceWith(cookies, 202, 702, options);
  });

  it('preserves the fixed course page response and cancellation budget for the enrollment reader', async () => {
    const options = { signal: new AbortController().signal, timeoutMs: 1250 };
    const page = '<input type="hidden" id="courseId" value="101">';
    scraper.tcFetchCoursePageForAuthorization.mockResolvedValue(page);
    expect(await tronClassLmsReadonlySource.fetchCoursePage!(cookies, 101, options))
      .toEqual({ ok: true, value: page });
    expect(scraper.tcFetchCoursePageForAuthorization).toHaveBeenCalledExactlyOnceWith(cookies, 101, options);
  });

  it('keeps concurrent owners on separate signals, while legacy callers use bounded scraper defaults', async () => {
    const first = { signal: new AbortController().signal, timeoutMs: 1000 };
    const second = { signal: new AbortController().signal, timeoutMs: 2000 };
    scraper.tcFetchHomeworkActivityStrict.mockResolvedValue({});
    await Promise.all([
      tronClassLmsReadonlySource.fetchHomeworkActivity!(cookies, 202, first),
      tronClassLmsReadonlySource.fetchHomeworkActivity!({ session: 'second-synthetic-session' }, 404, second),
      tronClassLmsReadonlySource.fetchHomeworkActivity!(cookies, 505),
    ]);
    expect(scraper.tcFetchHomeworkActivityStrict.mock.calls.map(call => call[2])).toEqual([first, second, undefined]);
  });

  it('forwards the shared sync signal and remaining budget into activity and announcement feeds', async () => {
    const options = { signal: new AbortController().signal, timeoutMs: 2345 };
    scraper.tcFetchActivitiesRaw.mockResolvedValue([]);
    scraper.tcFetchCourseAnnouncementsStrict.mockResolvedValue([]);
    scraper.tcFetchAnnouncementsStrict.mockResolvedValue([]);
    await expect(tronClassLmsReadonlySource.fetchActivities(cookies, 101, 'type=courseware_activity', options))
      .resolves.toEqual({ ok: true, value: [] });
    await expect(tronClassLmsReadonlySource.fetchCourseAnnouncements(cookies, 101, options))
      .resolves.toEqual({ ok: true, value: [] });
    await expect(tronClassLmsReadonlySource.fetchSiteAnnouncements(cookies, options))
      .resolves.toEqual({ ok: true, value: [] });
    expect(scraper.tcFetchActivitiesRaw).toHaveBeenCalledExactlyOnceWith(cookies, 101, 'type=courseware_activity', options);
    expect(scraper.tcFetchCourseAnnouncementsStrict).toHaveBeenCalledExactlyOnceWith(cookies, 101, options);
    expect(scraper.tcFetchAnnouncementsStrict).toHaveBeenCalledExactlyOnceWith(cookies, options);
  });

  it('keeps transport errors private after cancellation', async () => {
    const controller = new AbortController();
    controller.abort();
    scraper.tcFetchStudentHomeworkSubmissionList.mockRejectedValue(new Error('private raw response and cookie'));
    expect(await tronClassLmsReadonlySource.fetchStudentSubmissionList!(cookies, 202, 303, { signal: controller.signal }))
      .toEqual({ ok: false, status: null });
  });
});

describe('per-school read-only source', () => {
  it('keeps PU on the original source and runs another school only under its listed TronClass origin', async () => {
    expect(tronClassLmsReadonlySourceFor('pu')).toBe(tronClassLmsReadonlySource);
    const origins: string[] = [];
    scraper.runWithTronClassOrigin.mockImplementation((origin: string, run: () => unknown) => {
      origins.push(origin);
      return run();
    });
    scraper.tcFetchCourses.mockResolvedValue([{ id: 7, name: '合成課程' }]);
    const thu = tronClassLmsReadonlySourceFor('thu');
    expect(tronClassLmsReadonlySourceFor('thu')).toBe(thu);
    await expect(thu.fetchCourses(cookies, { userId: 3, status: 'ongoing' })).resolves.toEqual([{ id: 7, name: '合成課程' }]);
    scraper.tcFetchAnnouncementsStrict.mockRejectedValueOnce(new Error('TronClass session 已失效，請重新登入'));
    await expect(thu.fetchSiteAnnouncements(cookies)).rejects.toThrow('session 已失效');
    expect(origins).toEqual(['https://ilearn.thu.edu.tw', 'https://ilearn.thu.edu.tw']);
    expect(scraper.tcFetchCourses).toHaveBeenCalledExactlyOnceWith(cookies, { userId: 3, status: 'ongoing' }, undefined);
  });

  it.each(['', 'tw-pu', 'THU', 'example', '__proto__'])('refuses an unlisted school id %j', schoolId => {
    expect(() => tronClassLmsReadonlySourceFor(schoolId)).toThrow('TronClass school is not listed');
    expect(scraper.runWithTronClassOrigin).not.toHaveBeenCalled();
  });
});
