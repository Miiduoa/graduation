// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { dispatchFnRequest, type FnRuntime } from './fnDispatch';
import { createMemoryGroupStore } from './memoryGroupStore';
import { resetUidRateLimitForTests } from './uidRateLimit';
import { getCloudFunctionUrl } from '../cloudFunctions';
import { LMS_CACHE_COLLECTION, LMS_SNAPSHOT_TTL_MS } from '@campus/shared/src/puLmsReadonly';
import type { LmsReadonlySource } from './tronClassLmsSource';
import type { LmsReadonlySnapshot } from '../tronClassLmsTypes';
import {
  LMS_FIXTURE_ANNOUNCEMENT,
  LMS_FIXTURE_COURSE,
  LMS_FIXTURE_HOMEWORK_DONE,
  LMS_FIXTURE_HOMEWORK_OPEN,
  LMS_FIXTURE_MATERIAL,
} from './fixtures/tronclass-lms-readonly';

const UID = 'pu-410000001';
const LMS_ID = 'b'.repeat(32);
const LMS = `_puTronClassSessions/${LMS_ID}`;
const PORTAL = '_puSessions/current';
const CACHE = `${LMS_CACHE_COLLECTION}/${UID}`;
const RETRY = `${LMS_CACHE_COLLECTION}/${UID}__retry`;

function setup(uid = UID) {
  const expiresAt = new Date(Date.now() + 30 * 60_000);
  const store = createMemoryGroupStore([
    [`users/${uid}`, { schoolId: 'pu' }],
    [`schools/pu/members/${uid}`, { status: 'active' }],
    [PORTAL, { ownerUid: uid, cookies: { portal: 'secret' }, expiresAt, tronClassSessionId: LMS_ID }],
    [LMS, { ownerUid: uid, cookies: { session: 'lms-secret' }, userId: 10, expiresAt }],
  ]);
  const source: LmsReadonlySource = {
    fetchCourses: vi.fn().mockResolvedValue([LMS_FIXTURE_COURSE]),
    fetchHomeworkPage: vi.fn().mockResolvedValue({
      ok: true,
      value: { homework_activities: [LMS_FIXTURE_HOMEWORK_OPEN, LMS_FIXTURE_HOMEWORK_DONE], total: 2 },
    }),
    fetchActivities: vi.fn().mockImplementation(async (_cookies, _courseId, query) => (
      query === 'type=courseware_activity'
        ? { ok: true, value: [] }
        : { ok: true, value: [LMS_FIXTURE_MATERIAL] }
    )),
    fetchCourseAnnouncements: vi.fn().mockResolvedValue({ ok: true, value: [LMS_FIXTURE_ANNOUNCEMENT] }),
    fetchSiteAnnouncements: vi.fn().mockResolvedValue({ ok: true, value: [] }),
  };
  const verifyIdToken = vi.fn().mockResolvedValue({ uid: uid, schoolId: 'pu' });
  const runtime: FnRuntime = {
    db: store.db as unknown as FnRuntime['db'], verifyIdToken, lmsReadonlySource: source,
    lmsHomeworkRetryMs: 0,
  };
  const request = (data: unknown = {}, authorized = true) => dispatchFnRequest(
    'getMyTronClassLms', new Request('https://nuni.tw/api/fn/getMyTronClassLms', {
      method: 'POST', headers: { 'Content-Type': 'application/json',
        ...(authorized ? { Authorization: 'Bearer id-token' } : {}) },
      body: JSON.stringify({ data }),
    }), runtime,
  );
  return { request, store, source, verifyIdToken };
}

function failHomeworkThroughRetry(source: LmsReadonlySource, status = 503) {
  vi.mocked(source.fetchHomeworkPage)
    .mockResolvedValueOnce({ ok: false, status })
    .mockResolvedValueOnce({ ok: false, status });
}

beforeEach(() => {
  vi.stubEnv('SCHOOL_LMS_READONLY_ENABLED', 'true');
  resetUidRateLimitForTests();
});

it('hosts the read-only LMS callable next to the course list', () => {
  expect(getCloudFunctionUrl('getMyTronClassLms', { env: {} })).toBe('/api/fn/getMyTronClassLms');
});

it('loads homework without per-course activities on a cold list', async () => {
  const { request, source } = setup();
  const response = await request();
  expect(response.status).toBe(200);
  expect(source.fetchCourses).toHaveBeenCalledWith({ session: 'lms-secret' }, { userId: 10, status: 'ongoing' });
  expect(source.fetchCourses).toHaveBeenCalledTimes(2);
  expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(1);
  expect(source.fetchActivities).not.toHaveBeenCalled();
  expect(source.fetchCourseAnnouncements).not.toHaveBeenCalled();
  expect(source.fetchSiteAnnouncements).not.toHaveBeenCalled();
  const body = await response.json();
  expect(body.result.homework).toEqual([
    expect.objectContaining({
      id: 20001, courseName: '資料庫系統', submitted: false,
      deadlineLabel: '2026/5/29 下午11:59',
      href: 'https://tronclass.pu.edu.tw/course/10001/content#/activity/20001',
    }),
    expect.objectContaining({ id: 20002, submitted: true }),
  ]);
  expect(body.result.announcements).toEqual([]);
  expect(body.result.materials).toEqual([]);
  expect(JSON.stringify(body)).not.toMatch(/secret|cookies/);
});

it('loads general and filtered courseware activities without downloading locked files', async () => {
  const { request, source } = setup();
  await request();
  vi.mocked(source.fetchHomeworkPage).mockClear();
  vi.mocked(source.fetchCourses).mockClear();
  const body = await (await request({ courseId: 10001 })).json();
  expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
  expect(source.fetchCourses).not.toHaveBeenCalled();
  expect(source.fetchActivities).toHaveBeenCalledTimes(2);
  expect(source.fetchActivities).toHaveBeenCalledWith({ session: 'lms-secret' }, 10001, '');
  expect(source.fetchActivities).toHaveBeenCalledWith({ session: 'lms-secret' }, 10001, 'type=courseware_activity');
  expect(source.fetchCourseAnnouncements).toHaveBeenCalledTimes(1);
  expect(body.result.materials[0].files).toEqual([
    expect.objectContaining({ name: 'notes.pdf', allowDownload: true, downloadHref: 'https://tronclass.pu.edu.tw/api/uploads/upload-key-notes/blob' }),
    expect.objectContaining({ name: 'restricted.pdf', allowDownload: false, downloadHref: null }),
  ]);
  expect(body.result.announcements[0]).toMatchObject({ title: '停課通知', source: 'course' });
  expect(JSON.stringify(body)).not.toMatch(/secret|cookies|upload-key-restricted/);
});

it('does not expose hidden, unpublished or cross-course rows from school feeds', async () => {
  const { request, source } = setup();
  vi.mocked(source.fetchHomeworkPage).mockResolvedValueOnce({
    ok: true,
    value: {
      homework_activities: [
        { ...LMS_FIXTURE_HOMEWORK_OPEN, hidden: true },
        { ...LMS_FIXTURE_HOMEWORK_DONE, course_id: 99999 },
        { ...LMS_FIXTURE_HOMEWORK_OPEN, id: 20003, published: false },
        { ...LMS_FIXTURE_HOMEWORK_OPEN, id: 20004, title: '可見作業' },
      ],
      total: 4,
    },
  });
  vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, _courseId, query) => ({
    ok: true,
    value: query === 'type=courseware_activity' ? [
      { ...LMS_FIXTURE_MATERIAL, id: 30001, is_hidden: true },
      { ...LMS_FIXTURE_MATERIAL, id: 31001, hidden: true },
      { id: 42004, type: 'announcement', title: '被另一來源隱藏的公告', hidden: true },
    ] : [
      LMS_FIXTURE_MATERIAL,
      { ...LMS_FIXTURE_MATERIAL, id: 31002, course_id: 99999 },
      { ...LMS_FIXTURE_MATERIAL, id: 31003, published: false },
      { ...LMS_FIXTURE_MATERIAL, id: 31004, uploads: [
        { name: 'hidden.pdf', key: 'hidden-key', allow_download: true, hidden: true },
        { name: 'public.pdf', key: 'public-key', allow_download: true },
      ] },
      { id: 42001, type: 'announcement', title: '外課公告', course_id: 99999 },
      { id: 42002, type: 'announcement', title: '草稿公告', published: false },
      { id: 42004, type: 'announcement', title: '被另一來源隱藏的公告' },
    ],
  }));
  vi.mocked(source.fetchCourseAnnouncements).mockResolvedValueOnce({
    ok: true,
    value: [
      LMS_FIXTURE_ANNOUNCEMENT,
      { ...LMS_FIXTURE_ANNOUNCEMENT, id: 40002, course_id: 99999, title: '外課公告' },
      { ...LMS_FIXTURE_ANNOUNCEMENT, id: 40003, is_hidden: true, title: '隱藏公告' },
    ],
  });

  const response = await request({ courseId: 10001 });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.result.homework.map((row: { id: number }) => row.id)).toEqual([20004]);
  expect(body.result.materials.map((row: { id: number }) => row.id)).toEqual([31004]);
  expect(body.result.materials[0].files).toEqual([
    expect.objectContaining({ name: 'public.pdf', allowDownload: true }),
  ]);
  expect(body.result.announcements).toEqual([
    expect.objectContaining({ title: '停課通知', source: 'course' }),
  ]);
  expect(body.result.courseErrors).toEqual([]);
  expect(JSON.stringify(body)).not.toMatch(/hidden-key|hidden\.pdf|外課公告|草稿公告|隱藏公告|被另一來源隱藏的公告/);
});

it.each([false, true])('excludes hidden duplicate dedicated notices on live and cached reads (hidden first: %s)', async hiddenFirst => {
  const { request, source } = setup();
  const visible = { ...LMS_FIXTURE_ANNOUNCEMENT, id: 41001, title: '曾公開的公告' };
  const hidden = { ...visible, hidden: true };
  vi.mocked(source.fetchCourseAnnouncements).mockResolvedValueOnce({
    ok: true,
    value: [
      ...(hiddenFirst ? [hidden, visible] : [visible, hidden]),
      LMS_FIXTURE_ANNOUNCEMENT,
    ],
  });
  const response = await request({ courseId: 10001 });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.result.announcements).toEqual([
    expect.objectContaining({ title: '停課通知', source: 'course' }),
  ]);
  expect(body.result.courseErrors).toEqual([]);
  const cached = await request({ courseId: 10001 });
  expect(cached.status).toBe(200);
  const cachedBody = await cached.json();
  expect(cachedBody.result.cache.hit).toBe(true);
  expect(cachedBody.result.announcements).toEqual(body.result.announcements);
  expect(source.fetchCourseAnnouncements).toHaveBeenCalledTimes(1);
});

it('pages homework until total and does not treat a later 500 as an empty course', async () => {
  const { request, source } = setup();
  vi.mocked(source.fetchHomeworkPage)
    .mockResolvedValueOnce({
      ok: true,
      value: { homework_activities: Array.from({ length: 50 }, (_, index) => ({
        id: 21000 + index, title: `作業 ${index + 1}`, submitted: false, deadline: '2026-05-29T15:59:00Z',
      })), total: 51 },
    })
    .mockResolvedValueOnce({ ok: false, status: 500 })
    .mockResolvedValueOnce({ ok: false, status: 500 });
  const body = await (await request()).json();
  expect(body.result.homework).toEqual([]);
  expect(body.result.courseErrors).toEqual([
    expect.objectContaining({ courseId: 10001, area: 'homework', status: 500 }),
  ]);
});

it.each(['empty', 'error', 'repeated', 'recovered'] as const)(
  'counts distinct source IDs across duplicate homework pages (%s)',
  async (ending) => {
    const { request, source } = setup();
    const rows = Array.from({ length: 50 }, (_, index) => ({
      ...LMS_FIXTURE_HOMEWORK_OPEN, id: 21000 + index,
    }));
    vi.mocked(source.fetchHomeworkPage)
      .mockResolvedValueOnce({ ok: true, value: { homework_activities: rows, total: 100 } })
      .mockResolvedValueOnce({ ok: true, value: { homework_activities: rows, total: 100 } })
      .mockResolvedValue(ending === 'error'
        ? { ok: false, status: 503 }
        : { ok: true, value: {
          homework_activities: ending === 'empty' ? [] : ending === 'repeated' ? rows
            : rows.map((row) => ({ ...row, id: row.id + 50 })),
          total: 100,
        } });

    const body = await (await request()).json();
    expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(
      ending === 'repeated' ? 20 : ending === 'error' ? 4 : 3,
    );
    if (ending === 'recovered') {
      expect(body.result.homework).toHaveLength(100);
      expect(body.result.courseErrors).toEqual([]);
    } else {
      expect(body.result.homework).toEqual([]);
      expect(body.result.courseErrors).toEqual([
        expect.objectContaining({ area: 'homework', status: ending === 'error' ? 503 : null }),
      ]);
    }
  },
);

it.each([true, false])('suppresses homework hidden on either page (hidden first=%s)', async hiddenFirst => {
  const { request, source, store } = setup();
  const duplicate = { ...LMS_FIXTURE_HOMEWORK_OPEN, id: 21000, title: 'hidden duplicate fixture' };
  const rows = Array.from({ length: 50 }, (_, index) => ({
    ...LMS_FIXTURE_HOMEWORK_OPEN, id: 21000 + index,
    ...(index === 0 ? { ...duplicate, hidden: hiddenFirst } : {}),
  }));
  vi.mocked(source.fetchHomeworkPage)
    .mockResolvedValueOnce({ ok: true, value: { homework_activities: rows, total: 51 } })
    .mockResolvedValueOnce({ ok: true, value: {
      homework_activities: [
        { ...duplicate, hidden: !hiddenFirst },
        { ...LMS_FIXTURE_HOMEWORK_OPEN, id: 21050 },
      ], total: 51,
    } });
  const first = await (await request()).json();
  expect(first.result.homework).toHaveLength(50);
  expect(first.result.homework).not.toContainEqual(expect.objectContaining({ id: 21000 }));
  expect(first.result.courseErrors).toEqual([]);
  expect(JSON.stringify(store.docs.get(CACHE))).not.toContain('hidden duplicate fixture');
  const cached = await (await request()).json();
  expect(cached.result.cache.hit).toBe(true);
  expect(cached.result.homework).toEqual(first.result.homework);
  expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(2);
});

it('counts source IDs even when a homework row has no displayable title', async () => {
  const { request, source } = setup();
  vi.mocked(source.fetchHomeworkPage).mockResolvedValueOnce({
    ok: true, value: {
      homework_activities: [LMS_FIXTURE_HOMEWORK_OPEN, { id: 20002 }], total: 2,
    },
  });
  const body = await (await request()).json();
  expect(body.result.homework).toHaveLength(1);
  expect(body.result.courseErrors).toEqual([]);
  expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(1);
});

it.each([503, 429, 500] as const)('retries a transient homework page once (%s)', async (status) => {
  const { request, source } = setup();
  vi.mocked(source.fetchHomeworkPage)
    .mockResolvedValueOnce({ ok: false, status })
    .mockResolvedValueOnce({
      ok: true,
      value: { homework_activities: [LMS_FIXTURE_HOMEWORK_OPEN, LMS_FIXTURE_HOMEWORK_DONE], total: 2 },
    });
  const body = await (await request()).json();
  expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(2);
  expect(body.result.homework).toHaveLength(2);
  expect(body.result.courseErrors).toEqual([]);
});

it('retries incomplete homework after a short TTL, including legacy cache entries', async () => {
  const { request, source, store } = setup();
  failHomeworkThroughRetry(source);

  const first = await (await request()).json();
  expect(first.result.homework).toEqual([]);
  expect(first.result.courseErrors).toEqual([
    expect.objectContaining({ area: 'homework', status: 503 }),
  ]);
  const cached = store.docs.get(CACHE)! as { snapshot: LmsReadonlySnapshot; expiresAt: Date };
  const shortTtl = Date.parse(cached.snapshot.cache.expiresAt) - Date.parse(cached.snapshot.fetchedAt);
  expect(shortTtl).toBeGreaterThan(58_000);
  expect(shortTtl).toBeLessThanOrEqual(60_000);

  const immediate = await (await request()).json();
  expect(immediate.result.cache.hit).toBe(true);
  expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(2);

  // An older release stored incomplete homework for ten minutes. Its expiry
  // alone must not prevent retrying the now-recovered school source.
  cached.snapshot.fetchedAt = new Date(Date.now() - 61_000).toISOString();
  cached.snapshot.cache.expiresAt = new Date(Date.now() + LMS_SNAPSHOT_TTL_MS).toISOString();
  cached.expiresAt = new Date(Date.now() + LMS_SNAPSHOT_TTL_MS);
  const recovered = await (await request()).json();
  expect(recovered.result.cache.hit).toBe(false);
  expect(recovered.result.homework).toHaveLength(2);
  expect(recovered.result.courseErrors).toEqual([]);
  expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(3);
  const renewed = store.docs.get(CACHE)!.snapshot as LmsReadonlySnapshot;
  expect(Date.parse(renewed.cache.expiresAt) - Date.parse(renewed.fetchedAt))
    .toBeGreaterThan(580_000);
});

it('returns the clamped partial cache expiry to clients on a legacy cache hit', async () => {
  const { request, source, store } = setup();
  failHomeworkThroughRetry(source);
  expect((await request()).status).toBe(200);
  const cached = store.docs.get(CACHE)! as { snapshot: LmsReadonlySnapshot; expiresAt: Date };
  cached.snapshot.cache.expiresAt = new Date(Date.now() + LMS_SNAPSHOT_TTL_MS).toISOString();
  cached.expiresAt = new Date(Date.now() + LMS_SNAPSHOT_TTL_MS);

  const body = await (await request()).json();
  expect(body.result.cache.hit).toBe(true);
  expect(Date.parse(body.result.cache.expiresAt)).toBe(Date.parse(cached.snapshot.fetchedAt) + 60_000);
  expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(2);
});

it('refetches homework when a same-session snapshot claims a future fetch time', async () => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  const cached = store.docs.get(CACHE)! as { snapshot: LmsReadonlySnapshot };
  cached.snapshot.fetchedAt = new Date(Date.now() + 60_000).toISOString();
  cached.snapshot.homework[0].title = 'future cached homework';
  vi.mocked(source.fetchCourses).mockClear();

  const body = await (await request()).json();
  expect(body.result.cache.hit).toBe(false);
  expect(source.fetchCourses).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(body)).not.toContain('future cached homework');
});

it('refetches future-dated course extras without refetching valid homework', async () => {
  const { request, source, store } = setup();
  expect((await request({ courseId: 10001 })).status).toBe(200);
  const extras = store.docs.get(CACHE)!.extras as Record<string, {
    fetchedAt: string; announcements: LmsReadonlySnapshot['announcements'];
  }>;
  extras['10001'].fetchedAt = new Date(Date.now() + 60_000).toISOString();
  extras['10001'].announcements[0].title = 'future cached notice';
  vi.mocked(source.fetchCourses).mockClear();
  vi.mocked(source.fetchActivities).mockClear();

  const body = await (await request({ courseId: 10001 })).json();
  expect(body.result.cache.hit).toBe(false);
  expect(source.fetchCourses).not.toHaveBeenCalled();
  expect(source.fetchActivities).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(body)).not.toContain('future cached notice');
});

it('retries an incomplete upcoming-course list without discarding current homework', async () => {
  const { request, source, store } = setup();
  vi.mocked(source.fetchCourses)
    .mockResolvedValueOnce([LMS_FIXTURE_COURSE])
    .mockRejectedValueOnce(new Error('upcoming course source unavailable'));

  const first = await (await request()).json();
  expect(first.result.homework).toHaveLength(2);
  expect(first.result.upcomingCoursesError).toEqual({ status: null });
  const stored = store.docs.get(CACHE)! as { snapshot: LmsReadonlySnapshot; expiresAt: Date };
  expect(Date.parse(stored.snapshot.cache.expiresAt) - Date.parse(stored.snapshot.fetchedAt))
    .toBeLessThanOrEqual(60_000);

  const immediate = await (await request()).json();
  expect(immediate.result.cache.hit).toBe(true);
  expect(source.fetchCourses).toHaveBeenCalledTimes(2);

  // Simulate an old partial cache with its ten-minute expiry still intact.
  stored.snapshot.fetchedAt = new Date(Date.now() - 61_000).toISOString();
  stored.snapshot.cache.expiresAt = new Date(Date.now() + LMS_SNAPSHOT_TTL_MS).toISOString();
  stored.expiresAt = new Date(Date.now() + LMS_SNAPSHOT_TTL_MS);
  const recovered = await (await request()).json();
  expect(recovered.result.cache.hit).toBe(false);
  expect(recovered.result.homework).toHaveLength(2);
  expect(recovered.result.upcomingCoursesError).toBeNull();
  expect(source.fetchCourses).toHaveBeenCalledTimes(4);
  expect(Date.parse((store.docs.get(CACHE)!.snapshot as LmsReadonlySnapshot).cache.expiresAt) -
    Date.parse((store.docs.get(CACHE)!.snapshot as LmsReadonlySnapshot).fetchedAt)).toBeGreaterThan(580_000);
});

it('keeps the page up when one course feature returns 500', async () => {
  const { request, source } = setup();
  vi.mocked(source.fetchCourseAnnouncements).mockResolvedValueOnce({ ok: false, status: 500 });
  vi.mocked(source.fetchActivities).mockResolvedValue({ ok: true, value: [LMS_FIXTURE_MATERIAL] });
  const body = await (await request({ courseId: 10001 })).json();
  expect(body.result.homework).toHaveLength(2);
  expect(body.result.materials).toHaveLength(1);
  expect(body.result.courseErrors).toEqual([
    expect.objectContaining({ area: 'announcements', status: 500 }),
  ]);
  expect(body.result.announcements).toEqual([]);
});

it('includes courseware-only materials and deduplicates items shared by both feeds', async () => {
  const { request, source } = setup();
  const additional = {
    id: 30999, title: '補充講義', type: 'courseware_activity',
    data: { description: '<p>課前閱讀</p><style>discard</style>' },
    uploads: [{ name: 'extra.pdf', key: 'extra-pdf', allow_download: true }],
  };
  vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, _courseId, query) => ({
    ok: true,
    value: query === 'type=courseware_activity'
      ? [LMS_FIXTURE_MATERIAL, additional] : [LMS_FIXTURE_MATERIAL],
  }));

  const body = await (await request({ courseId: 10001 })).json();
  expect(body.result.materials).toHaveLength(2);
  expect(body.result.materials.filter((item: { id: number }) => item.id === LMS_FIXTURE_MATERIAL.id))
    .toHaveLength(1);
  expect(body.result.materials).toContainEqual(expect.objectContaining({
    id: 30999, title: '補充講義', content: '課前閱讀',
    files: [expect.objectContaining({
      name: 'extra.pdf', downloadHref: 'https://tronclass.pu.edu.tw/api/uploads/extra-pdf/blob',
    })],
  }));
  expect(body.result.courseErrors).toEqual([]);
  expect(source.fetchActivities).toHaveBeenCalledWith(
    { session: 'lms-secret' }, 10001, 'type=courseware_activity',
  );
});

it('does not treat filtered courseware entries as another announcement feed', async () => {
  const { request, source } = setup();
  vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, _courseId, query) => ({
    ok: true,
    value: query === 'type=courseware_activity'
      ? [LMS_FIXTURE_MATERIAL, {
        id: 40099, title: '不應出現在公告列表', type: 'announcement',
        content: '篩選教材端點不是公告來源',
      }]
      : [LMS_FIXTURE_MATERIAL],
  }));

  const body = await (await request({ courseId: 10001 })).json();
  expect(body.result.materials).toHaveLength(1);
  expect(body.result.announcements).toEqual([
    expect.objectContaining({ title: '停課通知', source: 'course' }),
  ]);
  expect(body.result.courseErrors).toEqual([]);
});

it('reports incomplete announcements when only the filtered courseware feed succeeds', async () => {
  const { request, source } = setup();
  vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, _courseId, query) =>
    query === 'type=courseware_activity'
      ? { ok: true, value: [LMS_FIXTURE_MATERIAL] }
      : { ok: false, status: 503 });
  vi.mocked(source.fetchCourseAnnouncements).mockResolvedValue({ ok: false, status: 404 });

  const body = await (await request({ courseId: 10001 })).json();
  expect(body.result.materials).toHaveLength(1);
  expect(body.result.announcements).toEqual([]);
  expect(body.result.courseErrors).toEqual([
    expect.objectContaining({ courseId: 10001, area: 'materials', status: 503 }),
    expect.objectContaining({ courseId: 10001, area: 'announcements', status: 404 }),
  ]);
});

it('marks announcements incomplete when the general feed fails despite dedicated notices succeeding', async () => {
  const { request, source } = setup();
  vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, _courseId, query) =>
    query === 'type=courseware_activity'
      ? { ok: true, value: [LMS_FIXTURE_MATERIAL] }
      : { ok: false, status: 503 });

  const body = await (await request({ courseId: 10001 })).json();
  expect(body.result.announcements).toEqual([
    expect.objectContaining({ title: '停課通知', source: 'course' }),
  ]);
  expect(body.result.materials).toHaveLength(1);
  expect(body.result.courseErrors).toEqual([
    expect.objectContaining({ courseId: 10001, area: 'materials', status: 503 }),
    expect.objectContaining({ courseId: 10001, area: 'announcements', status: 503 }),
  ]);
});

it('retries incomplete course content after one minute even when an old cache has a longer TTL', async () => {
  const { request, source, store } = setup();
  vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, _courseId, query) =>
    query === 'type=courseware_activity'
      ? { ok: true, value: [LMS_FIXTURE_MATERIAL] }
      : { ok: false, status: 503 });

  const first = await (await request({ courseId: 10001 })).json();
  expect(first.result.materials).toHaveLength(1);
  expect(first.result.courseErrors).toEqual([
    expect.objectContaining({ area: 'materials', status: 503 }),
    expect.objectContaining({ area: 'announcements', status: 503 }),
  ]);

  type CachedExtra = { fetchedAt: string; expiresAt: string; errors: unknown[] };
  const extras = store.docs.get(CACHE)!.extras as Record<string, CachedExtra>;
  const partial = extras['10001'];
  expect(partial.errors).toHaveLength(2);
  const partialTtl = Date.parse(partial.expiresAt) - Date.parse(partial.fetchedAt);
  expect(partialTtl).toBeGreaterThan(58_000);
  expect(partialTtl).toBeLessThanOrEqual(60_000);
  expect(first.result.cache.expiresAt).toBe(partial.expiresAt);
  expect(Date.parse((store.docs.get(CACHE)!.snapshot as LmsReadonlySnapshot).cache.expiresAt) -
    Date.parse(partial.fetchedAt)).toBeGreaterThan(60_000);

  vi.mocked(source.fetchActivities).mockClear().mockResolvedValue({
    ok: true, value: [LMS_FIXTURE_MATERIAL],
  });
  const cached = await (await request({ courseId: 10001 })).json();
  expect(cached.result.cache.hit).toBe(true);
  expect(cached.result.cache.expiresAt).toBe(partial.expiresAt);
  expect(source.fetchActivities).not.toHaveBeenCalled();

  // Simulate a legacy partial document that kept the full TTL. Even if its
  // stored expiresAt is in the future, its 60-second retry window has elapsed.
  partial.fetchedAt = new Date(Date.now() - 61_000).toISOString();
  partial.expiresAt = new Date(Date.now() + LMS_SNAPSHOT_TTL_MS).toISOString();
  const recovered = await (await request({ courseId: 10001 })).json();
  expect(recovered.result.cache.hit).toBe(false);
  expect(recovered.result.courseErrors).toEqual([]);
  expect(recovered.result.materials).toHaveLength(1);
  expect(source.fetchActivities).toHaveBeenCalledTimes(2);
  const fresh = (store.docs.get(CACHE)!.extras as Record<string, CachedExtra>)['10001'];
  expect(fresh.errors).toEqual([]);
  expect(Date.parse(fresh.expiresAt) - Date.parse(fresh.fetchedAt)).toBeGreaterThan(580_000);
});

it('advertises the earliest returned course expiry without shortening the stored homework cache', async () => {
  const { request, source, store } = setup();
  expect((await request({ courseId: 10001 })).status).toBe(200);
  const stored = store.docs.get(CACHE)!;
  const baseExpiry = (stored.snapshot as LmsReadonlySnapshot).cache.expiresAt;
  const extras = stored.extras as Record<string, { expiresAt: string }>;
  const earlierExpiry = new Date(Date.now() + 30_000).toISOString();
  extras['10001'].expiresAt = earlierExpiry;
  vi.mocked(source.fetchCourses).mockClear();
  vi.mocked(source.fetchActivities).mockClear();

  const overview = await (await request()).json();
  expect(overview.result.cache).toEqual({ hit: true, expiresAt: earlierExpiry });
  expect(overview.result.contentsLoadedFor).toEqual([10001]);
  const course = await (await request({ courseId: 10001 })).json();
  expect(course.result.cache).toEqual({ hit: true, expiresAt: earlierExpiry });
  expect(source.fetchCourses).not.toHaveBeenCalled();
  expect(source.fetchActivities).not.toHaveBeenCalled();
  expect((store.docs.get(CACHE)!.snapshot as LmsReadonlySnapshot).cache.expiresAt).toBe(baseExpiry);
});

it.each([
  { status: 404, thrown: false },
  { status: 503, thrown: false },
  { status: 503, thrown: true },
  { status: null, thrown: true },
])('keeps original course data after supplementary courseware fails (%j)', async ({ status, thrown }) => {
  const { request, source, store } = setup();
  vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, _courseId, query) => {
    if (query !== 'type=courseware_activity') return { ok: true, value: [LMS_FIXTURE_MATERIAL] };
    if (thrown) throw Object.assign(new Error('upstream failure'), { status });
    return { ok: false, status };
  });
  const response = await request({ courseId: 10001 });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.result.homework).toHaveLength(2);
  expect(body.result.materials).toHaveLength(1);
  expect(body.result.announcements).toEqual([
    expect.objectContaining({ title: '停課通知', source: 'course' }),
  ]);
  expect(body.result.courseErrors).toEqual(status === 404
    ? []
    : [expect.objectContaining({ courseId: 10001, area: 'materials', status })]);
  expect(store.docs.get(CACHE)?.sessionVersion).toBeDefined();
  expect(JSON.stringify(body)).not.toMatch(/lms-secret|cookies/);
});

it.each([
  { caseName: 'returned 401', mode: 'result' },
  { caseName: 'thrown HTTP 401', mode: 'http-error' },
])('keeps homework and records a per-feed error when supplementary courseware has $caseName', async ({ mode }) => {
  const { request, source, store } = setup();
  vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, _courseId, query) => {
    if (query !== 'type=courseware_activity') return { ok: true, value: [LMS_FIXTURE_MATERIAL] };
    if (mode === 'result') return { ok: false, status: 401 };
    throw Object.assign(new Error('HTTP 401'), { status: 401 });
  });

  const response = await request({ courseId: 10001 });
  const body = await response.json();
  expect(response.status).toBe(200);
  expect(body.result.homework).toHaveLength(2);
  expect(body.result.courseErrors).toEqual([
    expect.objectContaining({ courseId: 10001, area: 'materials', status: 401 }),
  ]);
  expect(store.docs.has(CACHE) || store.docs.has(RETRY)).toBe(true);
  expect((store.docs.get(LMS)!.expiresAt as Date).getTime()).toBeGreaterThan(Date.now());
  expect(JSON.stringify(body)).not.toMatch(/lms-secret|cookies/);
});

it('fails closed and expires the linked session on a typed school-session rejection', async () => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  const sessionBefore = store.docs.get(LMS)!.expiresAt as Date;
  vi.mocked(source.fetchHomeworkPage).mockRejectedValueOnce(new Error('TronClass session 已失效，請重新登入'));
  const response = await request({ refresh: true });
  const body = await response.json();
  expect(body.error?.status).toBe('FAILED_PRECONDITION');
  expect((store.docs.get(LMS)!.expiresAt as Date).getTime()).toBeLessThanOrEqual(sessionBefore.getTime());
  expect(JSON.stringify(body)).not.toMatch(/lms-secret|cookies/);
  vi.mocked(source.fetchCourses).mockClear();
  const later = await request();
  expect((await later.json()).error.status).toBe('FAILED_PRECONDITION');
  expect(source.fetchCourses).not.toHaveBeenCalled();
});

it.each(['returned', 'thrown', 'recovered'] as const)(
  'refetches a fresh legacy 401 courseware extra when the school has %s',
  async (outcome) => {
    const { request, source, store } = setup();
    expect((await request({ courseId: 10001 })).status).toBe(200);
    const extras = store.docs.get(CACHE)!.extras as Record<string, {
      fetchedAt: string; expiresAt: string; errors: LmsReadonlySnapshot['courseErrors'];
    }>;
    Object.assign(extras['10001'], {
      fetchedAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
      errors: [{ courseId: 10001, courseName: LMS_FIXTURE_COURSE.name, area: 'materials', status: 401 }],
    });
    (store.docs.get(CACHE)!.snapshot as LmsReadonlySnapshot).homework[0].title = '不可沿用的課程快取作業';
    for (const method of Object.values(source)) vi.mocked(method).mockClear();
    vi.mocked(source.fetchActivities).mockImplementation(async (_cookies, _courseId, query) => {
      if (query !== 'type=courseware_activity') return { ok: true, value: [LMS_FIXTURE_MATERIAL] };
      if (outcome === 'returned') return { ok: false, status: 401 };
      if (outcome === 'thrown') throw Object.assign(new Error('HTTP 401'), { status: 401 });
      return { ok: true, value: [] };
    });

    const response = await request({ courseId: 10001 });
    const body = await response.json();
    expect(source.fetchActivities).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(body)).not.toMatch(/lms-secret|cookies/);
    if (outcome !== 'recovered') {
      expect(response.status).toBe(200);
      expect(body.result.homework).toHaveLength(2);
      expect(body.result.courseErrors).toEqual([
        expect.objectContaining({ courseId: 10001, area: 'materials', status: 401 }),
      ]);
      expect((store.docs.get(LMS)!.expiresAt as Date).getTime()).toBeGreaterThan(Date.now());
      return;
    }
    expect(response.status).toBe(200);
    expect(body.result.cache.hit).toBe(false);
    expect(body.result.materials).toHaveLength(1);
    expect(body.result.courseErrors).toEqual([]);
    expect((store.docs.get(CACHE)!.extras as typeof extras)['10001'].errors).toEqual([]);

    vi.mocked(source.fetchActivities).mockClear();
    vi.mocked(source.fetchHomeworkPage).mockClear();
    vi.mocked(source.fetchCourses).mockClear();
    const next = await (await request({ courseId: 10001 })).json();
    expect(next.result.cache.hit).toBe(true);
    expect(next.result.materials).toEqual(body.result.materials);
    expect(next.result.courseErrors).toEqual([]);
    expect(source.fetchActivities).not.toHaveBeenCalled();
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
    expect(source.fetchCourses).not.toHaveBeenCalled();
  },
);

it.each(['homework', 'activities', 'announcements'] as const)(
  'returns a partial snapshot after a 401 from %s without expiring the session',
  async (feed) => {
    const { request, source, store } = setup();
    if (feed === 'homework') {
      vi.mocked(source.fetchHomeworkPage).mockResolvedValue({ ok: false, status: 401 });
    } else if (feed === 'activities') {
      vi.mocked(source.fetchActivities).mockResolvedValue({ ok: false, status: 401 });
    } else {
      vi.mocked(source.fetchCourseAnnouncements).mockResolvedValue({ ok: false, status: 401 });
    }

    const response = await request({ courseId: 10001 });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.result.courses).toEqual([expect.objectContaining({ id: LMS_FIXTURE_COURSE.id })]);
    expect(body.result.courseErrors).toEqual(expect.arrayContaining([
      expect.objectContaining({
        courseId: 10001,
        area: feed === 'activities' ? 'materials' : feed,
        status: 401,
      }),
    ]));
    expect((store.docs.get(LMS)!.expiresAt as Date).getTime()).toBeGreaterThan(Date.now());
    expect(JSON.stringify(body)).not.toMatch(/lms-secret|cookies/);
  },
);

it.each(['returned', 'thrown'] as const)(
  'keeps a fresh overview after another course read records a feed 401 (%s)',
  async (mode) => {
    const { request, source, store } = setup();
    expect((await request()).status).toBe(200);
    const originalPortal = structuredClone(store.docs.get(PORTAL));
    const sessionBefore = structuredClone(store.docs.get(LMS));
    if (mode === 'returned') {
      vi.mocked(source.fetchCourseAnnouncements).mockResolvedValueOnce({ ok: false, status: 401 });
    } else {
      vi.mocked(source.fetchActivities).mockRejectedValueOnce(Object.assign(new Error('HTTP 401'), { status: 401 }));
    }
    const partial = await (await request({ courseId: 10001 })).json();
    expect(partial.result.courses).toEqual([expect.objectContaining({ id: LMS_FIXTURE_COURSE.id })]);
    expect(partial.result.courseErrors).toEqual(expect.arrayContaining([
      expect.objectContaining({ courseId: 10001, status: 401 }),
    ]));
    expect(store.docs.get(LMS)).toEqual(sessionBefore);
    expect(store.docs.get(PORTAL)).toEqual(originalPortal);
    vi.mocked(source.fetchCourses).mockClear();
    const overview = await (await request()).json();
    expect(overview.result.courses).toEqual([expect.objectContaining({ id: LMS_FIXTURE_COURSE.id })]);
    expect(overview.result.homework).toHaveLength(2);
    expect(source.fetchCourses).not.toHaveBeenCalled();
    expect(JSON.stringify(overview)).not.toMatch(/lms-secret|cookies/);
  },
);

it.each(['returned', 'thrown'] as const)(
  'keeps last-good homework when a transport failure coincides with a feed 401 (%s)',
  async (mode) => {
    const { request, source, store } = setup();
    expect((await request()).status).toBe(200);
    const cached = structuredClone(store.docs.get(CACHE));
    const sessionBefore = structuredClone(store.docs.get(LMS));
    vi.mocked(source.fetchActivities).mockRejectedValueOnce(new Error('upstream unavailable'));
    vi.mocked(source.fetchCourseAnnouncements).mockImplementationOnce(async () => {
      if (mode === 'thrown') throw Object.assign(new Error('HTTP 401'), { status: 401 });
      return { ok: false, status: 401 };
    });
    const body = await (await request({ courseId: 10001 })).json();
    expect(body.result.homework).toHaveLength(2);
    expect(body.result.cache.stale).toBe(true);
    expect(store.docs.get(LMS)).toEqual(sessionBefore);
    expect(store.docs.get(CACHE)).toEqual(cached);
    vi.mocked(source.fetchCourses).mockClear();
    const overview = await (await request()).json();
    expect(overview.result.homework).toHaveLength(2);
    expect(source.fetchCourses).not.toHaveBeenCalled();
  },
);

it('does not expire the linked session when cache write fails after a feed 401', async () => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  const sessionBefore = structuredClone(store.docs.get(LMS));
  const transaction = vi.spyOn(store.db, 'runTransaction')
    .mockRejectedValueOnce(Object.assign(new Error('transient storage failure'), { code: 14 }));
  vi.mocked(source.fetchCourseAnnouncements).mockResolvedValueOnce({ ok: false, status: 401 });
  const body = await (await request({ courseId: 10001 })).json();
  expect(body.result.courses).toEqual([expect.objectContaining({ id: LMS_FIXTURE_COURSE.id })]);
  expect(body.result.courseErrors).toEqual([
    expect.objectContaining({ courseId: 10001, area: 'announcements', status: 401 }),
  ]);
  expect(transaction).toHaveBeenCalled();
  expect(store.docs.get(LMS)).toEqual(sessionBefore);
  vi.mocked(source.fetchCourses).mockClear();
  const overview = await (await request()).json();
  expect(overview.result.homework).toHaveLength(2);
  expect(source.fetchCourses).not.toHaveBeenCalled();
});

it('does not expire a rotated session after a delayed feed 401 of its predecessor', async () => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  const replacement = {
    ownerUid: UID, userId: 11, cookies: { session: 'replacement-fixture' },
    expiresAt: new Date(Date.now() + 120_000),
  };
  vi.mocked(source.fetchCourseAnnouncements).mockImplementationOnce(async () => {
    await store.db.doc(LMS).set(replacement);
    return { ok: false, status: 401 };
  });
  const body = await (await request({ courseId: 10001 })).json();
  expect(body.error?.status).toBe('FAILED_PRECONDITION');
  expect(store.docs.get(LMS)).toEqual(replacement);
  vi.mocked(source.fetchCourses).mockClear();
  const recovered = await (await request()).json();
  expect(recovered.result.cache.hit).toBe(false);
  expect(source.fetchCourses).toHaveBeenCalledWith(replacement.cookies, { userId: 11, status: 'ongoing' });
});

it('does not expire the linked LMS session during a temporary course feed outage', async () => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  const session = structuredClone(store.docs.get(LMS));
  vi.mocked(source.fetchCourseAnnouncements).mockResolvedValueOnce({ ok: false, status: 503 });
  const partial = await (await request({ courseId: 10001 })).json();
  expect(partial.result.courseErrors).toContainEqual(expect.objectContaining({ status: 503 }));
  expect(store.docs.get(LMS)).toEqual(session);
  expect((await request()).status).toBe(200);
});

it('keeps ongoing homework when the upcoming course source returns HTTP 401', async () => {
  const { request, source, store } = setup();
  vi.mocked(source.fetchCourses)
    .mockResolvedValueOnce([LMS_FIXTURE_COURSE])
    .mockRejectedValueOnce(Object.assign(new Error('HTTP 401'), { status: 401 }));
  const response = await request();
  const body = await response.json();
  expect(response.status).toBe(200);
  expect(body.result.homework).toHaveLength(2);
  expect(body.result.upcomingCoursesError).toEqual({ status: 401 });
  expect(source.fetchHomeworkPage).toHaveBeenCalled();
  expect((store.docs.get(LMS)!.expiresAt as Date).getTime()).toBeGreaterThan(Date.now());
});

it.each(['homework', 'activities', 'announcements'] as const)(
  'records a per-feed error when the %s feed throws HTTP 401 instead of returning an error result',
  async (feed) => {
    const { request, source, store } = setup();
    const rejection = Object.assign(new Error('HTTP 401'), { status: 401 });
    if (feed === 'homework') {
      vi.mocked(source.fetchHomeworkPage).mockRejectedValue(rejection);
    } else if (feed === 'activities') {
      vi.mocked(source.fetchActivities).mockRejectedValue(rejection);
    } else {
      vi.mocked(source.fetchCourseAnnouncements).mockRejectedValue(rejection);
    }

    const response = await request({ courseId: 10001 });
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.result.courses).toEqual([expect.objectContaining({ id: LMS_FIXTURE_COURSE.id })]);
    expect(body.result.courseErrors).toEqual(expect.arrayContaining([
      expect.objectContaining({
        courseId: 10001,
        area: feed === 'activities' ? 'materials' : feed,
        status: 401,
      }),
    ]));
    expect((store.docs.get(LMS)!.expiresAt as Date).getTime()).toBeGreaterThan(Date.now());
    expect(JSON.stringify(body)).not.toMatch(/lms-secret|cookies/);
  },
);

it.each(['returned', 'thrown'] as const)(
  'keeps sibling homework after the first course records a 401 (%s)',
  async (failure) => {
    const { request, source, store } = setup();
    const courses = Array.from({ length: 5 }, (_, index) => ({
      ...LMS_FIXTURE_COURSE, id: 10001 + index, name: `Course ${index + 1}`,
    }));
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, options) =>
      options.status === 'ongoing' ? courses : []);

    type PageResult = Awaited<ReturnType<LmsReadonlySource['fetchHomeworkPage']>>;
    let resolveFirst!: (result: PageResult) => void;
    let rejectFirst!: (error: Error) => void;
    const first = new Promise<PageResult>((resolve, reject) => {
      resolveFirst = resolve;
      rejectFirst = reject;
    });
    let releasePeers!: () => void;
    const peerGate = new Promise<void>((resolve) => { releasePeers = () => resolve(); });
    let markPeersDone!: () => void;
    const peersDone = new Promise<void>((resolve) => { markPeersDone = resolve; });
    let completedPeers = 0;
    vi.mocked(source.fetchHomeworkPage).mockImplementation(async (_cookies, courseId) => {
      if (courseId === 10001) return first;
      await peerGate;
      if (++completedPeers === 2) markPeersDone();
      return { ok: true, value: { homework_activities: [], total: 0 } };
    });

    const pending = request();
    await vi.waitFor(() => expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(3));
    if (failure === 'returned') resolveFirst({ ok: false, status: 401 });
    else rejectFirst(Object.assign(new Error('HTTP 401'), { status: 401 }));
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
    releasePeers();
    await peersDone;
    const response = await pending;
    const body = await response.json();
    await Promise.resolve();
    expect(response.status).toBe(200);
    expect(body.result.courses).toHaveLength(5);
    expect(body.result.courseErrors).toEqual([
      expect.objectContaining({ courseId: 10001, area: 'homework', status: 401 }),
    ]);
    expect(vi.mocked(source.fetchHomeworkPage).mock.calls.map((args) => args[1])).toEqual(
      expect.arrayContaining([10001, 10002, 10003]),
    );
    expect((store.docs.get(LMS)!.expiresAt as Date).getTime()).toBeGreaterThan(Date.now());
    expect(JSON.stringify(body)).not.toMatch(/lms-secret|cookies/);
  },
);

it.each(['returned', 'thrown', 'none'] as const)(
  'drains in-flight homework workers after a transport error without treating a sibling 401 as session death (%s)',
  async (mode) => {
    const { request, source, store } = setup();
    expect((await request()).status).toBe(200);
    const cached = structuredClone(store.docs.get(CACHE));
    const originalSession = structuredClone(store.docs.get(LMS));
    const courses = Array.from({ length: 5 }, (_, index) => ({
      ...LMS_FIXTURE_COURSE, id: 10001 + index, name: `Course ${index + 1}`,
    }));
    vi.mocked(source.fetchCourses).mockImplementation(async (_cookies, options) =>
      options.status === 'ongoing' ? courses : []);
    vi.mocked(source.fetchHomeworkPage).mockClear();
    let releasePeers!: () => void;
    const peerGate = new Promise<void>((resolve) => { releasePeers = resolve; });
    vi.mocked(source.fetchHomeworkPage).mockImplementation(async (_cookies, courseId) => {
      if (courseId === 10001) throw new Error('upstream unavailable');
      await peerGate;
      if (courseId === 10002 && mode === 'returned') return { ok: false, status: 401 };
      if (courseId === 10002 && mode === 'thrown') {
        throw Object.assign(new Error('HTTP 401'), { status: 401 });
      }
      return { ok: true, value: { homework_activities: [], total: 0 } };
    });

    const pending = request({ refresh: true });
    try {
      await vi.waitFor(() => expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(3));
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    } finally {
      releasePeers();
    }
    const body = await (await pending).json();
    expect(body.error.status).toBe('UNAVAILABLE');
    expect(body.result).toBeUndefined();
    expect(vi.mocked(source.fetchHomeworkPage).mock.calls.map((args) => args[1]))
      .toEqual([10001, 10002, 10003]);
    expect(store.docs.get(CACHE)).toEqual(cached);
    expect(store.docs.get(LMS)).toEqual(originalSession);
    vi.mocked(source.fetchCourses).mockClear();
    const overview = await (await request()).json();
    expect(overview.result.cache.hit).toBe(true);
    expect(source.fetchCourses).not.toHaveBeenCalled();
  },
);

it('does not retain a partial homework page when page two rejects with HTTP 401', async () => {
  const { request, source, store } = setup();
  vi.mocked(source.fetchHomeworkPage)
    .mockResolvedValueOnce({
      ok: true,
      value: { homework_activities: Array.from({ length: 50 }, (_, index) => ({
        id: 31000 + index, title: `作業 ${index + 1}`, submitted: false,
      })), total: 51 },
    })
    .mockRejectedValueOnce(Object.assign(new Error('HTTP 401'), { status: 401 }));

  const response = await request();
  const body = await response.json();
  expect(response.status).toBe(200);
  expect(body.result.homework).toEqual([]);
  expect(body.result.courseErrors).toEqual([
    expect.objectContaining({ courseId: 10001, area: 'homework', status: 401 }),
  ]);
  expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(2);
  expect(JSON.stringify(body)).not.toMatch(/lms-secret|cookies/);
});

it('uses activity announcements on 404 without marking the course as empty success', async () => {
  const { request, source } = setup();
  vi.mocked(source.fetchCourseAnnouncements).mockResolvedValue({ ok: false, status: 404 });
  vi.mocked(source.fetchActivities).mockResolvedValue({
    ok: true,
    value: [{
      id: 40002, title: '討論區公告', type: 'announcement',
      data: { description: '改從活動讀取' },
    }, LMS_FIXTURE_MATERIAL],
  });
  const body = await (await request({ courseId: 10001 })).json();
  expect(body.result.courseErrors).toEqual([]);
  expect(body.result.announcements).toEqual([
    expect.objectContaining({ title: '討論區公告', source: 'activity' }),
  ]);
  expect(body.result.materials).toHaveLength(1);
  expect(source.fetchActivities).toHaveBeenCalledTimes(2);
});

it('keeps activity-only notices when the dedicated course announcement feed succeeds', async () => {
  const { request, source } = setup();
  vi.mocked(source.fetchActivities).mockResolvedValue({
    ok: true,
    value: [
      { id: 40002, title: '補充公告', type: 'announcement', content: '新增課堂資訊' },
      LMS_FIXTURE_MATERIAL,
    ],
  });
  const body = await (await request({ courseId: 10001 })).json();
  expect(body.result.announcements).toEqual([
    expect.objectContaining({ id: 'course:10001:40001', source: 'course', title: '停課通知' }),
    expect.objectContaining({ id: 'activity:10001:40002', source: 'activity', title: '補充公告' }),
  ]);
  expect(body.result.materials).toHaveLength(1);
  expect(body.result.courseErrors).toEqual([]);
  expect(source.fetchActivities).toHaveBeenCalledTimes(2);
});

it('deduplicates matching activity and course notices without hiding changed content', async () => {
  const { request, source } = setup();
  vi.mocked(source.fetchActivities).mockResolvedValue({
    ok: true,
    value: [
      { ...LMS_FIXTURE_ANNOUNCEMENT, type: 'announcement' },
      { ...LMS_FIXTURE_ANNOUNCEMENT, type: 'announcement', content: '不同的補充內容' },
    ],
  });
  const body = await (await request({ courseId: 10001 })).json();
  expect(body.result.announcements).toEqual([
    expect.objectContaining({ id: 'course:10001:40001', content: '下週演習停課一次' }),
    expect.objectContaining({ id: 'activity:10001:40001', content: '不同的補充內容' }),
  ]);
  expect(body.result.courseErrors).toEqual([]);
});

it('preserves activity notices and still reports a failed dedicated course feed', async () => {
  const { request, source } = setup();
  vi.mocked(source.fetchCourseAnnouncements).mockResolvedValue({ ok: false, status: 503 });
  vi.mocked(source.fetchActivities).mockResolvedValue({
    ok: true,
    value: [{ id: 40003, title: '臨時公告', type: 'announcement', content: '暫時由活動來源提供' }],
  });
  const body = await (await request({ courseId: 10001 })).json();
  expect(body.result.announcements).toEqual([
    expect.objectContaining({ id: 'activity:10001:40003', source: 'activity' }),
  ]);
  expect(body.result.courseErrors).toEqual([
    expect.objectContaining({ courseId: 10001, area: 'announcements', status: 503 }),
  ]);
});

it('keeps ongoing homework when upcoming courses cannot be listed', async () => {
  const { request, source } = setup();
  vi.mocked(source.fetchCourses)
    .mockResolvedValueOnce([LMS_FIXTURE_COURSE])
    .mockRejectedValueOnce(Object.assign(new Error('HTTP 500'), { status: 500 }));
  const body = await (await request()).json();
  expect(body.result.homework).toHaveLength(2);
  expect(body.result.upcomingCoursesError).toEqual({ status: null });
});

it('reports 玩課雲 as connecting while login is still hanging the LMS session', async () => {
  const { request, source, store } = setup();
  Object.assign(store.docs.get(PORTAL)!, {
    tronClassSessionId: null,
    lmsConnectingUntil: new Date(Date.now() + 90_000),
  });
  const response = await request();
  const body = await response.json();
  expect(response.status).toBe(503);
  expect(body.error.status).toBe('UNAVAILABLE');
  expect(body.error.message).toMatch(/正在連線玩課雲/);
  expect(body.error.details).toEqual({ code: 'lms-connecting' });
  expect(source.fetchCourses).not.toHaveBeenCalled();
});

it('keeps connecting when the linked LMS document is not written yet', async () => {
  const { request, source, store } = setup();
  Object.assign(store.docs.get(PORTAL)!, {
    lmsConnectingUntil: new Date(Date.now() + 90_000),
  });
  store.docs.delete(LMS);
  const response = await request();
  expect(response.status).toBe(503);
  expect((await response.json()).error.details).toEqual({ code: 'lms-connecting' });
  expect(source.fetchCourses).not.toHaveBeenCalled();
});

it('does not leak the school payload when a typed school-session rejection fails closed', async () => {
  const { request, source } = setup();
  vi.mocked(source.fetchHomeworkPage).mockRejectedValueOnce(new Error('TronClass session 已失效，請重新登入'));
  const body = await (await request()).json();
  expect(body.error?.status).toBe('FAILED_PRECONDITION');
  expect(JSON.stringify(body)).not.toMatch(/lms-secret/);
});

it('serves a fresh cache within TTL and bypasses it on refresh', async () => {
  const { request, source, store } = setup();
  expect((await (await request()).json()).result.cache.hit).toBe(false);
  expect(source.fetchHomeworkPage).toHaveBeenCalled();
  vi.mocked(source.fetchHomeworkPage).mockClear();
  const cached = await (await request()).json();
  expect(cached.result.cache.hit).toBe(true);
  expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
  expect(store.docs.get(CACHE)?.ownerUid).toBe(UID);
  const refreshed = await (await request({ refresh: true })).json();
  expect(refreshed.result.cache.hit).toBe(false);
  expect(source.fetchHomeworkPage).toHaveBeenCalled();
});

it.each([PORTAL, LMS])('limits client cache freshness to the verified session at %s', async (path) => {
  const { request, source, store } = setup();
  const sessionExpiry = new Date(Date.now() + 30_000);
  await store.db.doc(path).set({ expiresAt: sessionExpiry }, { merge: true });
  const first = await (await request({ courseId: 10001 })).json();
  expect(first.result.cache).toEqual({ hit: false, expiresAt: sessionExpiry.toISOString() });
  const stored = store.docs.get(CACHE)!.snapshot as LmsReadonlySnapshot;
  expect(Date.parse(stored.cache.expiresAt)).toBeGreaterThan(sessionExpiry.getTime());
  vi.mocked(source.fetchCourses).mockClear();
  const cached = await (await request()).json();
  expect(cached.result.cache).toEqual({ hit: true, expiresAt: sessionExpiry.toISOString() });
  expect(source.fetchCourses).not.toHaveBeenCalled();
  const clock = vi.spyOn(Date, 'now').mockReturnValue(sessionExpiry.getTime());
  try {
    const expired = await request();
    expect((await expired.json()).error.status).toBe('FAILED_PRECONDITION');
    expect(source.fetchCourses).not.toHaveBeenCalled();
  } finally {
    clock.mockRestore();
  }
});

it('uses the current portal expiry on a cache hit without discarding the source snapshot', async () => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  const stored = store.docs.get(CACHE)!.snapshot as LmsReadonlySnapshot;
  const shorterExpiry = new Date(Date.now() + 30_000);
  await store.db.doc(PORTAL).set({ expiresAt: shorterExpiry }, { merge: true });
  vi.mocked(source.fetchCourses).mockClear();
  const shortened = await (await request()).json();
  expect(shortened.result.cache).toEqual({ hit: true, expiresAt: shorterExpiry.toISOString() });
  await store.db.doc(PORTAL).set({ expiresAt: new Date(Date.now() + 30 * 60_000) }, { merge: true });
  const extended = await (await request()).json();
  expect(extended.result.cache).toEqual({ hit: true, expiresAt: stored.cache.expiresAt });
  expect(source.fetchCourses).not.toHaveBeenCalled();
});

it('refetches unversioned flags and provides boolean rows and a partial warning to legacy readers, including on rollback', async () => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  const oldSnapshot = store.docs.get(CACHE)!.snapshot as Record<string, unknown>;
  delete oldSnapshot.schemaVersion;
  const { submitted, ...missingStatus } = LMS_FIXTURE_HOMEWORK_OPEN;
  expect(submitted).toBe(false);
  vi.mocked(source.fetchHomeworkPage).mockClear().mockResolvedValue({
    ok: true,
    value: {
      homework_activities: [
        missingStatus,
        LMS_FIXTURE_HOMEWORK_DONE,
        { ...missingStatus, id: 20009, submitted: 'false' },
        { ...missingStatus, id: 20010, submitted: false },
      ],
      total: 4,
    },
  });

  for (const hit of [false, true]) {
    const result = (await (await request()).json()).result;
    expect(result.cache.hit).toBe(hit);
    expect(result.schemaVersion).toBe(2);
    // bff32be0's readHomework rejects the entire response on a single non-boolean.
    // Its server also serves the original snapshot.homework / courseErrors fields on a cache hit.
    for (const snapshot of [result, store.docs.get(CACHE)!.snapshot]) {
      expect(snapshot.homework.map((row: { submitted: unknown }) => row.submitted)).toEqual([true, false]);
      expect(snapshot.courseErrors).toEqual([expect.objectContaining({
        courseId: LMS_FIXTURE_COURSE.id, area: 'homework', status: null,
      })]);
      expect(snapshot.unconfirmedHomework).toEqual([
        { index: 0, item: expect.objectContaining({ id: missingStatus.id, submitted: null }) },
        { index: 2, item: expect.objectContaining({ id: 20009, submitted: null }) },
      ]);
    }
  }
  expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(1);
});

it('does not reuse an expired cache document and overwrites it', async () => {
  const { request, source, store } = setup();
  store.docs.set(CACHE, {
    ownerUid: UID,
    expiresAt: new Date(Date.now() - LMS_SNAPSHOT_TTL_MS),
    snapshot: {
      success: true, ownerUid: UID, schoolId: 'pu', source: 'pu-tronclass',
      fetchedAt: '2026-01-01T00:00:00.000Z', cache: { hit: false, expiresAt: '2026-01-01T00:10:00.000Z' },
      courses: [], contentsLoadedFor: [], homework: [], announcements: [], materials: [], courseErrors: [],
      siteAnnouncementError: null, upcomingCoursesError: null,
    },
  });
  const body = await (await request()).json();
  expect(body.result.cache.hit).toBe(false);
  expect(source.fetchHomeworkPage).toHaveBeenCalled();
  expect((store.docs.get(CACHE) as { snapshot?: { fetchedAt?: string } } | undefined)?.snapshot?.fetchedAt)
    .not.toBe('2026-01-01T00:00:00.000Z');
});

it('does not serve another linked TronClass session\'s cached courses after reconnect', async () => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  expect(store.docs.get(CACHE)?.sessionId).toBe(LMS_ID);

  const nextId = 'c'.repeat(32);
  Object.assign(store.docs.get(PORTAL)!, { tronClassSessionId: nextId });
  store.docs.set(`_puTronClassSessions/${nextId}`, {
    ownerUid: UID, cookies: { session: 'new-lms-session' }, userId: 11,
    expiresAt: new Date(Date.now() + 60_000),
  });
  vi.mocked(source.fetchCourses).mockClear();
  vi.mocked(source.fetchHomeworkPage).mockClear();

  const response = await request();
  expect(response.status).toBe(200);
  expect((await response.json()).result.cache.hit).toBe(false);
  expect(source.fetchCourses).toHaveBeenCalledWith(
    { session: 'new-lms-session' }, { userId: 11, status: 'ongoing' },
  );
  expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(1);
  expect(store.docs.get(CACHE)?.sessionId).toBe(nextId);
});

it('refetches a legacy cache missing sessionId', async () => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  const cached = store.docs.get(CACHE)!;
  delete cached.sessionId;
  vi.mocked(source.fetchHomeworkPage).mockClear();

  const body = await (await request()).json();
  expect(body.result.cache.hit).toBe(false);
  expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(1);
  expect(store.docs.get(CACHE)?.sessionId).toBeDefined();
});

it('refetches a versionless legacy cache instead of presenting it as a session-bound hit', async () => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  delete store.docs.get(CACHE)!.sessionVersion;
  vi.mocked(source.fetchHomeworkPage).mockClear();
  vi.mocked(source.fetchCourses).mockClear();

  const body = await (await request()).json();
  expect(body.result.cache.hit).toBe(false);
  expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(1);
  expect(source.fetchCourses).toHaveBeenCalledTimes(2);
  expect(store.docs.get(CACHE)?.sessionVersion).toBeDefined();
});

it('keeps a v2 cache as stale fallback when a later projection re-read hits one feed 401', async () => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  store.docs.get(CACHE)!.projectionVersion = 2;
  const sessionBefore = structuredClone(store.docs.get(LMS));
  vi.mocked(source.fetchCourses).mockRejectedValueOnce(Object.assign(new Error('HTTP 401'), { status: 401 }));
  vi.mocked(source.fetchHomeworkPage).mockResolvedValue({ ok: false, status: 401 });

  const response = await request();
  const body = await response.json();
  expect(response.status).toBe(200);
  expect(body.result.courses).toEqual([expect.objectContaining({ id: LMS_FIXTURE_COURSE.id })]);
  expect(body.result.homework).toHaveLength(2);
  expect(body.result.cache.stale).toBe(true);
  expect(body.result.cache.hit).toBe(true);
  expect(store.docs.get(LMS)).toEqual(sessionBefore);
  expect(body.error).toBeUndefined();
});

it('does not mix unowned primary extras into an owned retry stale fallback', async () => {
  const { request, source, store } = setup();
  expect((await request({ courseId: 10001 })).status).toBe(200);
  const owned = structuredClone(store.docs.get(CACHE)!);
  owned.projectionVersion = 2;
  const extras = owned.extras as Record<string, { materials: { title: string }[] }>;
  extras['10001'].materials[0].title = 'owned-retry-material';
  await store.db.doc(RETRY).set(owned);
  await store.db.doc(CACHE).set({
    ownerUid: 'other-owner',
    sessionId: 'd'.repeat(32),
    sessionVersion: 'foreign-session',
    projectionVersion: 2,
    snapshot: owned.snapshot,
    extras: {
      '10001': {
        ...extras['10001'],
        materials: [{ ...extras['10001'].materials[0], title: 'unowned-secret-material' }],
      },
    },
  });
  vi.mocked(source.fetchCourses).mockRejectedValueOnce(Object.assign(new Error('HTTP 401'), { status: 401 }));
  const body = await (await request({ courseId: 10001 })).json();
  expect(body.result.cache.stale).toBe(true);
  expect(JSON.stringify(body)).not.toContain('unowned-secret-material');
  expect(JSON.stringify(body)).toContain('owned-retry-material');
});

it('does not serve an unbounded stale cache after a directory 401', async () => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  const cached = store.docs.get(CACHE)!;
  cached.projectionVersion = 2;
  (cached.snapshot as { fetchedAt: string }).fetchedAt = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000).toISOString();
  vi.mocked(source.fetchCourses).mockRejectedValueOnce(Object.assign(new Error('HTTP 401'), { status: 401 }));
  const body = await (await request()).json();
  expect(body.error?.status).toBe('FAILED_PRECONDITION');
  expect(JSON.stringify(body)).not.toContain(LMS_FIXTURE_COURSE.name);
});

it('does not expire a replacement session when a predecessor reports a typed session rejection', async () => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  const replacement = {
    ownerUid: UID, userId: 11, cookies: { session: 'replacement-fixture' },
    expiresAt: new Date(Date.now() + 120_000),
  };
  vi.mocked(source.fetchHomeworkPage).mockImplementationOnce(async () => {
    await store.db.doc(LMS).set(replacement);
    throw new Error('TronClass session 已失效，請重新登入');
  });
  const body = await (await request({ refresh: true })).json();
  expect(body.error?.status).toBe('FAILED_PRECONDITION');
  expect(store.docs.get(LMS)).toEqual(replacement);
});

it.each([undefined, 0, 1, 2, 3, 5, '4'])('refetches old or unknown projections so previously cached hidden items cannot survive an upgrade: %j', async version => {
  const { request, source, store } = setup();
  expect((await request({ courseId: 10001 })).status).toBe(200);
  const cached = store.docs.get(CACHE)!;
  if (version === undefined) delete cached.projectionVersion;
  else cached.projectionVersion = version;
  // The old projection retained no hidden flag. Only a fresh school request can
  // establish that this formerly visible assignment and material are hidden.
  vi.mocked(source.fetchHomeworkPage).mockResolvedValue({ ok: true, value: {
    homework_activities: [{ ...LMS_FIXTURE_HOMEWORK_OPEN, hidden: true }], total: 1,
  } });
  vi.mocked(source.fetchActivities).mockResolvedValue({ ok: true, value: [{ ...LMS_FIXTURE_MATERIAL, hidden: true }] });
  vi.mocked(source.fetchCourseAnnouncements).mockResolvedValue({ ok: true, value: [] });
  const body = await (await request({ courseId: 10001 })).json();
  expect(body.result.cache.hit).toBe(false);
  expect(body.result.homework).toEqual([]);
  expect(body.result.materials).toEqual([]);
  expect(body.result.announcements).toEqual([]);
  expect(store.docs.get(CACHE)?.projectionVersion).toBe(4);
});

it.each([false, true])('corrupt course-error cache is a miss and cannot block manual refresh=%s', async refresh => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  (store.docs.get(CACHE)!.snapshot as Record<string, unknown>).courseErrors = [null];
  const response = await request({ refresh });
  expect(response.status).toBe(200);
  expect((await response.json()).result.cache.hit).toBe(false);
  expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(2);
});

it('prunes a corrupt per-course error entry and recovers through a fresh owned course read', async () => {
  const { request, source, store } = setup();
  expect((await request({ courseId: 10001 })).status).toBe(200);
  const extras = store.docs.get(CACHE)!.extras as Record<string, { errors: unknown[] }>;
  extras['10001'].errors = [null];
  vi.mocked(source.fetchActivities).mockClear();
  const response = await request({ courseId: 10001 });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.result.courseErrors).toEqual([]);
  expect(body.result.cache.hit).toBe(false);
  expect(source.fetchActivities).toHaveBeenCalledTimes(2);
});

it('refetches versionless course cache even when the requested course is unknown', async () => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  delete store.docs.get(CACHE)!.sessionVersion;
  vi.mocked(source.fetchHomeworkPage).mockClear();
  vi.mocked(source.fetchCourses).mockClear();
  vi.mocked(source.fetchActivities).mockClear();

  const body = await (await request({ courseId: 19999 })).json();
  expect(body.result.cache.hit).toBe(false);
  expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(1);
  expect(source.fetchCourses).toHaveBeenCalledTimes(2);
  expect(source.fetchActivities).not.toHaveBeenCalled();
  expect(store.docs.get(CACHE)?.sessionVersion).toBeDefined();
});

it('discards versionless cached materials rather than mixing them with a new session', async () => {
  const { request, source, store } = setup();
  expect((await request({ courseId: 10001 })).status).toBe(200);
  delete store.docs.get(CACHE)!.sessionVersion;
  vi.mocked(source.fetchHomeworkPage).mockClear();
  vi.mocked(source.fetchActivities).mockClear().mockResolvedValue({ ok: true, value: [] });
  vi.mocked(source.fetchCourseAnnouncements).mockClear().mockResolvedValue({ ok: true, value: [] });

  const body = await (await request({ courseId: 10001 })).json();
  expect(body.result.cache.hit).toBe(false);
  expect(body.result.materials).toEqual([]);
  expect(body.result.announcements).toEqual([]);
  expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(1);
  expect(source.fetchActivities).toHaveBeenCalledTimes(2);
  expect(store.docs.get(CACHE)?.sessionVersion).toBeDefined();
});

it('does not expose legacy homework when the same LMS document rotates credentials', async () => {
  const { request, source, store } = setup();
  expect((await request({ courseId: 10001 })).status).toBe(200);
  delete store.docs.get(CACHE)!.sessionVersion;
  await store.db.doc(LMS).set({ cookies: { session: 'rotated-fixture' }, userId: 11 }, { merge: true });
  vi.mocked(source.fetchCourses).mockClear().mockResolvedValue([{ id: 10002, name: '新連線課程' }]);
  vi.mocked(source.fetchHomeworkPage).mockClear().mockResolvedValue({
    ok: true, value: { homework_activities: [], total: 0 },
  });
  vi.mocked(source.fetchActivities).mockClear();

  const body = await (await request({ courseId: 10001 })).json();
  expect(body.result.cache.hit).toBe(false);
  expect(body.result.courses).toEqual([{ id: 10002, name: '新連線課程' }]);
  expect(body.result.homework).toEqual([]);
  expect(body.result.materials).toEqual([]);
  expect(source.fetchCourses).toHaveBeenCalledWith(
    { session: 'rotated-fixture' }, { userId: 11, status: 'ongoing' },
  );
  expect(source.fetchActivities).not.toHaveBeenCalled();
  expect(store.docs.get(CACHE)?.sessionVersion).toBeDefined();
});

it('does not fall back to versionless homework when a safe refetch fails', async () => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  delete store.docs.get(CACHE)!.sessionVersion;
  const stale = structuredClone(store.docs.get(CACHE));
  vi.mocked(source.fetchCourses).mockRejectedValueOnce(new Error('upstream unavailable'));

  const response = await request();
  expect(response.ok).toBe(false);
  const body = await response.json();
  expect(body.result).toBeUndefined();
  expect(body.error.status).toBe('UNAVAILABLE');
  expect(store.docs.get(CACHE)).toEqual(stale);
});

it.each([{}, { courseId: 19999 }, { courseId: 10001 }])(
  'refetches a versionless cache and stamps only fresh results (%j)',
  async (data) => {
    const { request, source, store } = setup();
    await request({ courseId: 10001 });
    delete store.docs.get(CACHE)!.sessionVersion;
    for (const method of Object.values(source)) vi.mocked(method).mockClear();

    const response = await request(data);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.result.cache.hit).toBe(false);
    expect(source.fetchCourses).toHaveBeenCalledTimes(2);
    expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(1);
    expect(store.docs.get(CACHE)?.sessionVersion).toBeDefined();
    if (data.courseId === 10001) {
      expect(body.result.materials).toHaveLength(1);
      expect(source.fetchActivities).toHaveBeenCalledTimes(2);
    } else {
      expect(body.result.materials).toEqual([]);
      expect(body.result.announcements).toEqual([]);
    }
  },
);

it('preserves a fresh versionless document without serving it when refetch fails', async () => {
  const { request, source, store } = setup();
  await request({ courseId: 10001 });
  delete store.docs.get(CACHE)!.sessionVersion;
  const before = structuredClone(store.docs.get(CACHE));
  vi.mocked(source.fetchCourses).mockRejectedValue(new Error('upstream unavailable'));

  const response = await request({ courseId: 10001 });
  expect(response.status).toBe(503);
  expect((await response.json()).result).toBeUndefined();
  expect(store.docs.get(CACHE)).toEqual(before);
});

it.each([{}, { courseId: 10001 }, { refresh: true }])(
  'preserves an expired legacy document without serving it when refetch fails (%j)',
  async (data) => {
    const { request, source, store } = setup();
    expect((await request({ courseId: 10001 })).status).toBe(200);
    delete store.docs.get(CACHE)!.sessionVersion;
    store.docs.get(CACHE)!.expiresAt = new Date(0);
    const before = structuredClone(store.docs.get(CACHE));
    vi.mocked(source.fetchCourses).mockClear().mockRejectedValue(new Error('upstream unavailable'));
    vi.mocked(source.fetchHomeworkPage).mockClear();
    vi.mocked(source.fetchActivities).mockClear();

    const response = await request(data);
    const body = await response.json();
    expect(response.status).toBe(503);
    expect(body.error.status).toBe('UNAVAILABLE');
    expect(body.result).toBeUndefined();
    expect(source.fetchCourses).toHaveBeenCalled();
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
    expect(source.fetchActivities).not.toHaveBeenCalled();
    expect(store.docs.get(CACHE)).toEqual(before);
  },
);

it.each(['homework', 'contents'] as const)(
  'preserves all legacy data when the %s read fails after listing courses',
  async (area) => {
    const { request, source, store } = setup();
    expect((await request({ courseId: 10001 })).status).toBe(200);
    delete store.docs.get(CACHE)!.sessionVersion;
    store.docs.get(CACHE)!.expiresAt = new Date(0);
    const before = structuredClone(store.docs.get(CACHE));
    if (area === 'homework') {
      vi.mocked(source.fetchHomeworkPage).mockRejectedValue(new Error('upstream unavailable'));
    } else {
      vi.mocked(source.fetchCourseAnnouncements).mockRejectedValue(new Error('upstream unavailable'));
    }

    const response = await request({ courseId: 10001 });
    expect(response.status).toBe(503);
    expect((await response.json()).result).toBeUndefined();
    expect(store.docs.get(CACHE)).toEqual(before);
  },
);

it.each(
  ['legacy expired', 'legacy refresh', 'versioned refresh'].flatMap((cacheState) =>
    ['homework', 'activities', 'courseware', 'announcements', 'upcoming'].map((area) => ({ cacheState, area }))),
)('preserves the complete stored document on returned source failure ($cacheState, $area)', async ({ cacheState, area }) => {
  const { request, source, store } = setup();
  expect((await request({ courseId: 10001 })).status).toBe(200);
  const cached = store.docs.get(CACHE)!;
  if (cacheState.startsWith('legacy')) delete cached.sessionVersion;
  if (cacheState.endsWith('expired')) cached.expiresAt = new Date(0);
  // Distinguish stored data from fresh source data to catch an invalid fallback.
  const snapshot = cached.snapshot as LmsReadonlySnapshot;
  snapshot.homework[0].title = '舊快取作業';
  const extras = cached.extras as Record<string, { materials: { title: string }[]; announcements: { title: string }[] }>;
  extras['10001'].materials[0].title = '舊快取教材';
  extras['10001'].announcements[0].title = '舊快取公告';
  const before = structuredClone(cached);
  const write = vi.spyOn(store.db, 'runTransaction');
  if (area === 'homework') {
    failHomeworkThroughRetry(source);
  } else if (area === 'announcements') {
    vi.mocked(source.fetchCourseAnnouncements).mockResolvedValueOnce({ ok: false, status: 503 });
  } else if (area === 'upcoming') {
    vi.mocked(source.fetchCourses).mockResolvedValueOnce([LMS_FIXTURE_COURSE])
      .mockRejectedValueOnce(Object.assign(new Error('HTTP 503'), { status: 503 }));
  } else {
    if (area === 'courseware') {
      vi.mocked(source.fetchActivities).mockResolvedValueOnce({ ok: true, value: [LMS_FIXTURE_MATERIAL] });
    }
    vi.mocked(source.fetchActivities).mockResolvedValueOnce({ ok: false, status: 503 });
  }

  const response = await request({ courseId: 10001, refresh: cacheState.endsWith('refresh') });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.result.cache.hit).toBe(false);
  if (area === 'upcoming') expect(body.result.upcomingCoursesError).not.toBeNull();
  else expect(body.result.courseErrors.length).toBeGreaterThan(0);
  expect(JSON.stringify(body)).not.toContain('舊快取');
  expect(store.docs.get(CACHE)).toEqual(before);
  expect(write).toHaveBeenCalled();
  expect(store.docs.get(RETRY)).toMatchObject({ ownerUid: UID, sessionId: LMS_ID });
  const calls = Object.values(source).map((method) => vi.mocked(method).mock.calls.length);
  const immediate = await (await request({ courseId: 10001 })).json();
  expect(immediate.result.cache.hit).toBe(true);
  expect(immediate.result.courseErrors).toEqual(body.result.courseErrors);
  expect(immediate.result.upcomingCoursesError).toEqual(body.result.upcomingCoursesError);
  expect(JSON.stringify(immediate)).not.toContain('舊快取');
  expect(Object.values(source).map((method) => vi.mocked(method).mock.calls.length)).toEqual(calls);
  expect(store.docs.get(CACHE)).toEqual(before);

  // The next complete refresh may safely replace the document and stamp its version.
  const recovered = await (await request({ courseId: 10001, refresh: true })).json();
  expect(recovered.result.courseErrors).toEqual([]);
  expect(recovered.result.upcomingCoursesError).toBeNull();
  expect(store.docs.get(CACHE)?.sessionVersion).toBeDefined();
  expect(store.docs.get(CACHE)).not.toEqual(before);
  const afterRecovery = await (await request({ courseId: 10001 })).json();
  expect(afterRecovery.result.courseErrors).toEqual([]);
  expect(afterRecovery.result.upcomingCoursesError).toBeNull();
});

it.each(['homework', 'upcoming', 'materials'] as const)(
  'backs off existing-cache %s failures for one minute and retries after expiry',
  async (area) => {
    const { request, source, store } = setup();
    await request();
    if (area !== 'materials') store.docs.get(CACHE)!.expiresAt = new Date(0);
    const before = structuredClone(store.docs.get(CACHE));
    if (area === 'homework') {
      failHomeworkThroughRetry(source);
    } else if (area === 'upcoming') {
      vi.mocked(source.fetchCourses).mockResolvedValueOnce([LMS_FIXTURE_COURSE])
        .mockRejectedValueOnce(new Error('upcoming unavailable'));
    } else {
      vi.mocked(source.fetchActivities).mockResolvedValueOnce({ ok: false, status: 503 });
    }

    const first = await (await request({ courseId: 10001 })).json();
    expect(first.result.cache.hit).toBe(false);
    const retry = store.docs.get(RETRY)!;
    const remaining = (retry.expiresAt as Date).getTime() - Date.now();
    expect(remaining).toBeGreaterThan(58_000);
    expect(remaining).toBeLessThanOrEqual(60_000);
    expect(store.docs.get(CACHE)).toEqual(before);
    const calls = Object.values(source).map((method) => vi.mocked(method).mock.calls.length);

    const immediate = await (await request({ courseId: 10001 })).json();
    expect(immediate.result.cache.hit).toBe(true);
    expect(immediate.result.courseErrors).toEqual(first.result.courseErrors);
    expect(Object.values(source).map((method) => vi.mocked(method).mock.calls.length)).toEqual(calls);

    // The separate deadline controls retrying even if its contents have longer TTLs.
    retry.expiresAt = new Date(0);
    const recovered = await (await request({ courseId: 10001 })).json();
    expect(recovered.result.cache.hit).toBe(false);
    expect(recovered.result.homework).toHaveLength(2);
    expect(recovered.result.materials).toHaveLength(1);
    expect(recovered.result.courseErrors).toEqual([]);
    expect(recovered.result.upcomingCoursesError).toBeNull();
    expect(store.docs.get(CACHE)).not.toEqual(before);
    if (area === 'materials') {
      expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(1);
    } else if (area === 'homework') {
      expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(4);
    } else {
      expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(3);
    }
  },
);

it.each(['homework', 'upcoming'] as const)(
  'retries an expired partial refresh instead of reviving a still-fresh complete base (%s)',
  async (area) => {
    const { request, source, store } = setup();
    await request();
    const before = structuredClone(store.docs.get(CACHE));
    if (area === 'homework') {
      failHomeworkThroughRetry(source);
    } else {
      vi.mocked(source.fetchCourses).mockResolvedValueOnce([LMS_FIXTURE_COURSE])
        .mockRejectedValueOnce(new Error('upcoming unavailable'));
    }
    const partial = await (await request({ refresh: true })).json();
    if (area === 'homework') expect(partial.result.courseErrors).toHaveLength(1);
    else expect(partial.result.upcomingCoursesError).not.toBeNull();
    expect(store.docs.get(CACHE)).toEqual(before);
    const immediate = await (await request()).json();
    expect(immediate.result.cache.hit).toBe(true);
    store.docs.get(RETRY)!.expiresAt = new Date(0);
    expect((store.docs.get(CACHE)!.expiresAt as Date).getTime()).toBeGreaterThan(Date.now());
    const calls = vi.mocked(source.fetchCourses).mock.calls.length;

    const recovered = await (await request()).json();
    expect(recovered.result.cache.hit).toBe(false);
    expect(source.fetchCourses).toHaveBeenCalledTimes(calls + 2);
    expect(recovered.result.homework).toHaveLength(2);
    expect(recovered.result.courseErrors).toEqual([]);
    expect(recovered.result.upcomingCoursesError).toBeNull();
    expect((await (await request()).json()).result.cache.hit).toBe(true);
  },
);

it.each(['materials', 'announcements'] as const)(
  'does not revive old base or course content after a partial refresh expires (%s)',
  async (area) => {
    const { request, source, store } = setup();
    expect((await request({ courseId: 10001 })).status).toBe(200);
    const cached = store.docs.get(CACHE)!;
    const snapshot = cached.snapshot as LmsReadonlySnapshot;
    snapshot.homework[0].title = '舊快取作業';
    const extras = cached.extras as Record<string, {
      materials: { title: string }[]; announcements: { title: string }[];
    }>;
    extras['10001'].materials[0].title = '舊快取教材';
    extras['10001'].announcements[0].title = '舊快取公告';
    const before = structuredClone(cached);
    if (area === 'materials') {
      vi.mocked(source.fetchActivities).mockResolvedValueOnce({ ok: false, status: 503 });
    } else {
      vi.mocked(source.fetchCourseAnnouncements).mockResolvedValueOnce({ ok: false, status: 503 });
    }

    const partial = await (await request({ courseId: 10001, refresh: true })).json();
    expect(partial.result.courseErrors).toEqual(expect.arrayContaining([
      expect.objectContaining({ area, status: 503 }),
    ]));
    expect(store.docs.get(CACHE)).toEqual(before);
    store.docs.get(RETRY)!.expiresAt = new Date(0);
    expect((store.docs.get(CACHE)!.expiresAt as Date).getTime()).toBeGreaterThan(Date.now());
    const baseCalls = vi.mocked(source.fetchHomeworkPage).mock.calls.length;
    const activityCalls = vi.mocked(source.fetchActivities).mock.calls.length;

    // The list may reuse the newer base, but it must not claim the failed course
    // contents are loaded or revive the older homework from the primary cache.
    const list = await (await request()).json();
    expect(list.result.homework).toHaveLength(2);
    expect(list.result.contentsLoadedFor).toEqual([]);
    expect(JSON.stringify(list.result)).not.toContain('舊快取');
    expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(baseCalls);
    expect(source.fetchActivities).toHaveBeenCalledTimes(activityCalls);

    const recovered = await (await request({ courseId: 10001 })).json();
    expect(recovered.result.cache.hit).toBe(false);
    expect(recovered.result.contentsLoadedFor).toEqual([10001]);
    expect(recovered.result.courseErrors).toEqual([]);
    expect(recovered.result.materials).toHaveLength(1);
    expect(recovered.result.announcements).toHaveLength(1);
    expect(JSON.stringify(recovered.result)).not.toContain('舊快取');
    expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(baseCalls);
    expect(source.fetchActivities).toHaveBeenCalledTimes(activityCalls + 2);
  },
);

it('does not overwrite a concurrent successful refresh with a retry result', async () => {
  const { request, source, store } = setup();
  await request();
  store.docs.get(CACHE)!.expiresAt = new Date(0);
  failHomeworkThroughRetry(source);
  const runTransaction = store.db.runTransaction.bind(store.db);
  let winner: unknown;
  vi.spyOn(store.db, 'runTransaction').mockImplementationOnce(async (callback) => {
    expect((await request({ refresh: true })).status).toBe(200);
    winner = structuredClone(store.docs.get(CACHE));
    return runTransaction(callback);
  });

  const body = await (await request()).json();
  expect(body.result.courseErrors).toHaveLength(1);
  expect(store.docs.get(CACHE)).toEqual(winner);
  expect(store.docs.has(RETRY)).toBe(false);
  const next = await (await request()).json();
  expect(next.result.cache.hit).toBe(true);
  expect(next.result.courseErrors).toEqual([]);
});

it.each([undefined, 1, 2, 3])('ignores a retry with an older visibility projection without hiding the current complete cache: %j', async projectionVersion => {
  const { request, source, store } = setup();
  await request({ courseId: 10001 });
  failHomeworkThroughRetry(source);
  await request({ courseId: 10001, refresh: true });
  const retry = store.docs.get(RETRY)!;
  if (projectionVersion === undefined) delete retry.projectionVersion;
  else retry.projectionVersion = projectionVersion;
  const extras = retry.extras as Record<string, { materials: { title: string }[] }>;
  extras['10001'].materials[0].title = '舊投影未核對的教材';
  const calls = Object.values(source).map(method => vi.mocked(method).mock.calls.length);

  const body = await (await request({ courseId: 10001 })).json();
  expect(body.result.cache.hit).toBe(true);
  expect(body.result.courseErrors).toEqual([]);
  expect(body.result.homework).toHaveLength(2);
  expect(JSON.stringify(body)).not.toContain('舊投影未核對的教材');
  expect(Object.values(source).map(method => vi.mocked(method).mock.calls.length)).toEqual(calls);
});

it('preserves both cache documents if saving a retry fails', async () => {
  const { request, source, store } = setup();
  await request();
  store.docs.get(CACHE)!.expiresAt = new Date(0);
  const before = structuredClone(store.docs.get(CACHE));
  failHomeworkThroughRetry(source);
  store.failNextCommit();

  const body = await (await request()).json();
  expect(body.result.courseErrors).toHaveLength(1);
  expect(store.docs.get(CACHE)).toEqual(before);
  expect(store.docs.has(RETRY)).toBe(false);
  const next = await (await request()).json();
  expect(next.result.cache.hit).toBe(false);
  expect(next.result.courseErrors).toEqual([]);
});

it.each([false, true])('preserves another account retry occupying a primary cache path (partial=%s)', async partial => {
  const { request, source, store } = setup(`${UID}__retry`);
  const otherRetry = { ownerUid: UID, snapshot: { homework: ['other-account-only'] } };
  await store.db.doc(RETRY).set(otherRetry);
  if (partial) failHomeworkThroughRetry(source);

  const response = await request();
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.result.ownerUid).toBe(`${UID}__retry`);
  expect(body.result.cache.hit).toBe(false);
  expect(body.result.courseErrors).toHaveLength(partial ? 1 : 0);
  expect(JSON.stringify(body)).not.toContain('other-account-only');
  expect(store.docs.get(RETRY)).toEqual(otherRetry);
  expect(store.docs.has(`${RETRY}__retry`)).toBe(false);

  const next = await (await request()).json();
  expect(next.result.cache.hit).toBe(false);
  expect(next.result.homework).toHaveLength(2);
  expect(store.docs.get(RETRY)).toEqual(otherRetry);
});

it('does not replace a primary cache document whose ownership cannot be established', async () => {
  const { request, source, store } = setup();
  const unknown = { snapshot: { homework: ['unverified-owner'] } };
  await store.db.doc(CACHE).set(unknown);
  const body = await (await request()).json();
  expect(body.result.cache.hit).toBe(false);
  expect(source.fetchHomeworkPage).toHaveBeenCalled();
  expect(JSON.stringify(body)).not.toContain('unverified-owner');
  expect(store.docs.get(CACHE)).toEqual(unknown);
});

it('preserves another owner document occupying the retry path', async () => {
  const { request, source, store } = setup();
  await request();
  store.docs.get(CACHE)!.expiresAt = new Date(0);
  const otherCache = { ownerUid: `${UID}__retry`, snapshot: { homework: [] } };
  await store.db.doc(RETRY).set(otherCache);
  const before = structuredClone(store.docs.get(CACHE));
  failHomeworkThroughRetry(source);

  const body = await (await request()).json();
  expect(body.result.courseErrors).toHaveLength(1);
  expect(store.docs.get(CACHE)).toEqual(before);
  expect(store.docs.get(RETRY)).toEqual(otherCache);
});

it.each([
  { cookies: { session: 'new-cookie' }, userId: 10 },
  { cookies: { session: 'lms-secret' }, userId: 11 },
])('does not reuse retry results after in-place session rotation (%j)', async (session) => {
  const { request, source, store } = setup();
  await request();
  store.docs.get(CACHE)!.expiresAt = new Date(0);
  failHomeworkThroughRetry(source);
  await request({ courseId: 10001 });
  expect(store.docs.has(RETRY)).toBe(true);
  await store.db.doc(LMS).set(session, { merge: true });
  vi.mocked(source.fetchCourses).mockClear().mockResolvedValue([{ id: 10002, name: '新課程' }]);

  const body = await (await request({ courseId: 10001 })).json();
  expect(body.result.cache.hit).toBe(false);
  expect(body.result.courses).toEqual([{ id: 10002, name: '新課程' }]);
  expect(body.result.materials).toEqual([]);
  expect(body.result.announcements).toEqual([]);
  expect(body.result.courseErrors).toEqual([]);
  expect(source.fetchCourses).toHaveBeenCalledWith(session.cookies, { userId: session.userId, status: 'ongoing' });
});

it.each([
  { cookies: { session: 'new-cookie' }, userId: 10 },
  { cookies: { session: 'lms-secret' }, userId: 11 },
])('refetches versionless legacy homework and extras without refresh after an in-place rotation (%j)', async (session) => {
  const { request, source, store } = setup();
  expect((await request({ courseId: 10001 })).status).toBe(200);
  delete store.docs.get(CACHE)!.sessionVersion;
  const before = structuredClone(store.docs.get(CACHE));
  await store.db.doc(LMS).set(session, { merge: true });
  vi.mocked(source.fetchCourses).mockRejectedValue(new Error('upstream unavailable'));

  const failed = await (await request({ courseId: 10001 })).json();
  expect(failed.result).toBeUndefined();
  expect(failed.error.status).toBe('UNAVAILABLE');
  expect(store.docs.get(CACHE)).toEqual(before);

  vi.mocked(source.fetchCourses).mockClear().mockResolvedValue([{ id: 10002, name: '新課程' }]);
  vi.mocked(source.fetchHomeworkPage).mockResolvedValue({
    ok: true, value: { homework_activities: [], total: 0 },
  });
  vi.mocked(source.fetchActivities).mockClear();
  const body = await (await request({ courseId: 10001 })).json();
  expect(body.result.cache.hit).toBe(false);
  expect(source.fetchCourses).toHaveBeenCalledWith(session.cookies, { userId: session.userId, status: 'ongoing' });
  expect(body.result.courses).toEqual([{ id: 10002, name: '新課程' }]);
  expect(body.result.homework).toEqual([]);
  expect(body.result.materials).toEqual([]);
  expect(body.result.announcements).toEqual([]);
  expect(body.result.contentsLoadedFor).toEqual([]);
  expect(source.fetchActivities).not.toHaveBeenCalled();
  expect(store.docs.get(CACHE)?.sessionVersion).toBeDefined();
});

it.each([
  { scenario: 'missing nested cache', corrupted: undefined },
  { scenario: 'non-object nested cache', corrupted: 'broken' },
  { scenario: 'missing nested expiry', corrupted: { hit: false } },
  { scenario: 'unparseable nested expiry', corrupted: { hit: false, expiresAt: 'invalid' } },
  { scenario: 'expired nested cache', corrupted: { hit: false, expiresAt: '2000-01-01T00:00:00.000Z' } },
  { scenario: 'invalid cache hit flag', corrupted: { hit: 'false', expiresAt: '2099-01-01T00:00:00.000Z' } },
])('refetches instead of failing when $scenario is stored', async ({ corrupted }) => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  const existing = store.docs.get(CACHE)!;
  (existing.snapshot as Record<string, unknown>).cache = corrupted;
  vi.mocked(source.fetchCourses).mockClear();
  vi.mocked(source.fetchHomeworkPage).mockClear();

  const response = await request();
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.result.cache.hit).toBe(false);
  expect(body.result.homework).toHaveLength(2);
  expect(source.fetchCourses).toHaveBeenCalledTimes(2);
  expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(1);
  expect((store.docs.get(CACHE)!.snapshot as { cache: { expiresAt: string } }).cache.expiresAt)
    .toMatch(/^[0-9]{4}-[0-9]{2}-[0-9]{2}T/);
});

it('uses one validated snapshot when its nested TTL expires during cache handling', async () => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  const expiresAt = Date.now() + 1_000;
  const nestedExpiresAt = new Date(expiresAt).toISOString();
  const snapshot = store.docs.get(CACHE)!.snapshot as { cache: { expiresAt: string } };
  snapshot.cache.expiresAt = nestedExpiresAt;
  vi.mocked(source.fetchCourses).mockClear();
  vi.mocked(source.fetchHomeworkPage).mockClear();

  const clock = vi.spyOn(Date, 'now').mockReturnValue(expiresAt - 1);
  const parseDate = Date.parse;
  const parse = vi.spyOn(Date, 'parse').mockImplementation((value) => {
    const timestamp = parseDate(value);
    // Cross the deadline after validating the nested TTL, before using the snapshot.
    if (value === nestedExpiresAt) clock.mockReturnValue(expiresAt);
    return timestamp;
  });
  try {
    const cachedResponse = await request();
    expect(cachedResponse.status).toBe(200);
    const cachedBody = await cachedResponse.json();
    expect(cachedBody.result.cache.hit).toBe(true);
    expect(cachedBody.result.homework).toHaveLength(2);
    expect(Date.now()).toBe(expiresAt);
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();

    const refreshedResponse = await request();
    expect(refreshedResponse.status).toBe(200);
    expect((await refreshedResponse.json()).result.cache.hit).toBe(false);
    expect(source.fetchCourses).toHaveBeenCalledTimes(2);
    expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(1);
  } finally {
    parse.mockRestore();
    clock.mockRestore();
  }
});

it.each([
  { cookies: { session: 'new-cookie' }, userId: 10 },
  { cookies: { session: 'lms-secret' }, userId: 11 },
])('discards homework and course extras after an in-place LMS rotation to %j', async (session) => {
  const { request, source, store } = setup();
  expect((await request({ courseId: 10001 })).status).toBe(200);
  const oldVersion = store.docs.get(CACHE)?.sessionVersion;
  await store.db.doc(LMS).set(session, { merge: true });
  vi.mocked(source.fetchCourses).mockClear().mockResolvedValue([{ id: 10002, name: '新課程' }]);

  const body = await (await request({ courseId: 10001 })).json();
  expect(body.result.cache.hit).toBe(false);
  expect(source.fetchCourses).toHaveBeenCalledWith(session.cookies, { userId: session.userId, status: 'ongoing' });
  expect(body.result.courses).toEqual([{ id: 10002, name: '新課程' }]);
  expect(body.result.contentsLoadedFor).toEqual([]);
  expect(body.result.materials).toEqual([]);
  expect(store.docs.get(CACHE)?.sessionVersion).toBeDefined();
  expect(store.docs.get(CACHE)?.sessionVersion).not.toEqual(oldVersion);
});

it('does not expose an otherwise fresh cache when its LMS session changes owner', async () => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  Object.assign(store.docs.get(LMS)!, { ownerUid: 'another-owner' });
  vi.mocked(source.fetchHomeworkPage).mockClear();

  const response = await request();
  expect((await response.json()).error.status).toBe('FAILED_PRECONDITION');
  expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
});

it('rejects an in-flight course read when its linked session changes before completion', async () => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  let release!: () => void;
  vi.mocked(source.fetchActivities).mockImplementationOnce(() => new Promise((resolve) => {
    release = () => resolve({ ok: true, value: [LMS_FIXTURE_MATERIAL] });
  }));
  const pending = request({ courseId: 10001 });
  await vi.waitFor(() => expect(source.fetchActivities).toHaveBeenCalledTimes(2));

  const nextId = 'd'.repeat(32);
  Object.assign(store.docs.get(PORTAL)!, { tronClassSessionId: nextId });
  store.docs.set(`_puTronClassSessions/${nextId}`, {
    ownerUid: UID, cookies: { session: 'new-lms-session' }, userId: 11,
    expiresAt: new Date(Date.now() + 60_000),
  });
  release();
  const response = await pending;
  expect((await response.json()).error.status).toBe('FAILED_PRECONDITION');
  expect(store.docs.get(CACHE)?.sessionId).toBe(LMS_ID);
  expect(store.docs.get(CACHE)?.extras).toEqual({});
});

it.each([
  { scenario: 'takes precedence', expiryOffset: 60_000, rejected: true },
  { scenario: 'expires before the original', expiryOffset: -60_000, rejected: false },
])('revalidates an in-flight read when a second portal $scenario', async ({ expiryOffset, rejected }) => {
  const { request, source, store } = setup();
  const originalPortal = structuredClone(store.docs.get(PORTAL));
  const newId = 'c'.repeat(32);
  // Selection is ordered by expiresAt, not document insertion order.
  // Anchor both cases to the original fixture's expiry (30 minutes ahead).
  const secondExpiry = new Date((originalPortal!.expiresAt as Date).getTime() + expiryOffset);
  expect(secondExpiry.getTime()).toBeGreaterThan(Date.now());
  vi.mocked(source.fetchCourses).mockImplementationOnce(async () => {
    await store.db.doc(`_puTronClassSessions/${newId}`).set({
      ownerUid: UID, userId: 11, cookies: { session: 'new-cookie' }, expiresAt: secondExpiry,
    });
    await store.db.doc('_puSessions/new-login').set({
      ownerUid: UID, tronClassSessionId: newId, expiresAt: secondExpiry,
    });
    return [LMS_FIXTURE_COURSE];
  });

  const response = await request();
  const body = await response.json();
  if (rejected) {
    expect(body.error?.status).toBe('FAILED_PRECONDITION');
    expect(store.docs.has(CACHE)).toBe(false);
  } else {
    expect(response.status).toBe(200);
    expect(body.result.homework).toHaveLength(2);
    expect(store.docs.get(CACHE)?.sessionId).toBe(LMS_ID);
  }
  expect(store.docs.get(PORTAL)).toEqual(originalPortal);
});

it.each([
  { scenario: 'homework-list cache hit', data: {} },
  { scenario: 'course-contents cache hit', data: { courseId: 10001 } },
  { scenario: 'cached list with an unknown course', data: { courseId: 99999 } },
])('does not return $scenario after the linked session changes during cache lookup', async ({ data }) => {
  const { request, source, store } = setup();
  expect((await request(data)).status).toBe(200);
  expect(store.docs.get(CACHE)?.sessionId).toBe(LMS_ID);

  // Simulate a legitimate reconnect after the initial session check, while
  // Firestore is returning the already saved cache. No school HTTP call occurs.
  const originalDoc = store.db.doc.bind(store.db);
  let switched = false;
  vi.spyOn(store.db, 'doc').mockImplementation((path) => {
    const ref = originalDoc(path);
    if (path !== CACHE) return ref;
    return {
      ...ref,
      get: async () => {
        const snapshot = await ref.get();
        switched = true;
        Object.assign(store.docs.get(PORTAL)!, { tronClassSessionId: 'c'.repeat(32) });
        return snapshot;
      },
    };
  });
  vi.mocked(source.fetchCourses).mockClear();
  vi.mocked(source.fetchHomeworkPage).mockClear();
  vi.mocked(source.fetchActivities).mockClear();
  vi.mocked(source.fetchCourseAnnouncements).mockClear();
  vi.mocked(source.fetchSiteAnnouncements).mockClear();

  const response = await request(data);
  expect(switched).toBe(true);
  expect(response.ok).toBe(false);
  const body = await response.json();
  expect(body.error.status).toBe('FAILED_PRECONDITION');
  expect(body.result).toBeUndefined();
  expect(source.fetchCourses).not.toHaveBeenCalled();
  expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
  expect(source.fetchActivities).not.toHaveBeenCalled();
  expect(source.fetchCourseAnnouncements).not.toHaveBeenCalled();
  expect(source.fetchSiteAnnouncements).not.toHaveBeenCalled();
  expect(store.docs.get(CACHE)?.sessionId).toBe(LMS_ID);
});

it.each([
  'expired extras and reconnect',
  'invalid extras and reconnect',
  'deleted LMS session',
  'expired portal',
])('rejects a cache hit with %s during cache lookup without writing or calling school sources', async (scenario) => {
  const { request, source, store } = setup();
  expect((await request({ courseId: 10001 })).status).toBe(200);
  const cached = store.docs.get(CACHE)!;
  if (scenario === 'expired extras and reconnect') {
    Object.assign((cached.extras as Record<string, object>)['10001'], { expiresAt: new Date(0).toISOString() });
  } else if (scenario === 'invalid extras and reconnect') {
    cached.extras = { '10001': { invalid: true } };
  }
  const cacheBefore = structuredClone(cached);
  const cacheTransaction = vi.spyOn(store.db, 'runTransaction');
  const originalDoc = store.db.doc.bind(store.db);
  let changed = false;
  vi.spyOn(store.db, 'doc').mockImplementation((path) => {
    const ref = originalDoc(path);
    if (path !== CACHE) return ref;
    return {
      ...ref,
      get: async () => {
        const snapshot = await ref.get();
        changed = true;
        if (scenario === 'deleted LMS session') {
          store.docs.delete(LMS);
        } else if (scenario === 'expired portal') {
          Object.assign(store.docs.get(PORTAL)!, { expiresAt: new Date(0) });
        } else {
          Object.assign(store.docs.get(PORTAL)!, { tronClassSessionId: 'c'.repeat(32) });
        }
        return snapshot;
      },
    };
  });
  for (const method of Object.values(source)) vi.mocked(method).mockClear();

  const response = await request();
  expect(changed).toBe(true);
  expect(response.ok).toBe(false);
  const body = await response.json();
  expect(body.error.status).toBe('FAILED_PRECONDITION');
  expect(body.result).toBeUndefined();
  expect(cacheTransaction).not.toHaveBeenCalled();
  expect(store.docs.get(CACHE)).toEqual(cacheBefore);
  for (const method of Object.values(source)) expect(method).not.toHaveBeenCalled();
});

it.each([
  'expired cached snapshot',
  'cache bound to an older session',
])('does not delete %s after a reconnect during the cache read', async (scenario) => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  const existing = store.docs.get(CACHE)!;
  if (scenario === 'expired cached snapshot') {
    existing.expiresAt = new Date(0);
  } else {
    existing.sessionId = 'a'.repeat(32);
  }
  const cacheBefore = structuredClone(existing);
  const originalDoc = store.db.doc.bind(store.db);
  const deleteCache = vi.fn();
  let relinked = false;
  vi.spyOn(store.db, 'doc').mockImplementation((path) => {
    const ref = originalDoc(path);
    if (path !== CACHE) return ref;
    return {
      ...ref,
      delete: deleteCache,
      get: async () => {
        const snapshot = await ref.get();
        // The old request must not remove this cache after the user relinks.
        Object.assign(store.docs.get(PORTAL)!, { tronClassSessionId: 'c'.repeat(32) });
        relinked = true;
        return snapshot;
      },
    };
  });
  for (const method of Object.values(source)) vi.mocked(method).mockClear();

  const response = await request();
  expect(relinked).toBe(true);
  expect(response.ok).toBe(false);
  expect((await response.json()).error.status).toBe('FAILED_PRECONDITION');
  expect(deleteCache).not.toHaveBeenCalled();
  expect(store.docs.get(CACHE)).toEqual(cacheBefore);
  for (const method of Object.values(source)) expect(method).not.toHaveBeenCalled();
});

it.each(
  [false, true].flatMap((legacy) =>
    ['rotated cookies', 'changed TronClass user ID', 'changed session version'].map((scenario) => ({ legacy, scenario }))),
)('rejects a cache hit after $scenario during lookup (legacy: $legacy)', async ({ legacy, scenario }) => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  if (legacy) delete store.docs.get(CACHE)!.sessionVersion;
  const cacheBefore = structuredClone(store.docs.get(CACHE));
  const originalDoc = store.db.doc.bind(store.db);
  const cacheTransaction = vi.spyOn(store.db, 'runTransaction');
  const cacheDelete = vi.fn();
  vi.spyOn(store.db, 'doc').mockImplementation((path) => {
    const ref = originalDoc(path);
    if (path !== CACHE) return ref;
    return {
      ...ref,
      delete: cacheDelete,
      get: async () => {
        const snapshot = await ref.get();
        if (scenario === 'rotated cookies') {
          Object.assign(store.docs.get(LMS)!, { cookies: { session: 'rotated-lms-session' } });
        } else if (scenario === 'changed TronClass user ID') {
          Object.assign(store.docs.get(LMS)!, { userId: 11 });
        } else {
          await store.db.doc(LMS).set({ refreshedAt: new Date() }, { merge: true });
        }
        return snapshot;
      },
    };
  });
  for (const method of Object.values(source)) vi.mocked(method).mockClear();

  const response = await request();
  expect(response.ok).toBe(false);
  expect((await response.json()).error.status).toBe('FAILED_PRECONDITION');
  expect(cacheTransaction).not.toHaveBeenCalled();
  expect(cacheDelete).not.toHaveBeenCalled();
  expect(store.docs.get(CACHE)).toEqual(cacheBefore);
  for (const method of Object.values(source)) expect(method).not.toHaveBeenCalled();
});

it.each([
  'rotated cookies',
  'changed TronClass user ID',
])('rejects a cold fetch when %s during the school read', async (scenario) => {
  const { request, source, store } = setup();
  vi.mocked(source.fetchCourses).mockImplementationOnce(async () => {
    if (scenario === 'rotated cookies') {
      Object.assign(store.docs.get(LMS)!, { cookies: { session: 'rotated-lms-session' } });
    } else {
      Object.assign(store.docs.get(LMS)!, { userId: 11 });
    }
    return [LMS_FIXTURE_COURSE];
  });

  const response = await request();
  expect(response.ok).toBe(false);
  const body = await response.json();
  expect(body.error.status).toBe('FAILED_PRECONDITION');
  expect(body.result).toBeUndefined();
  expect(store.docs.has(CACHE)).toBe(false);
});

it('preserves a stale cache when its safe replacement cannot be fetched', async () => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  const cached = store.docs.get(CACHE)!;
  cached.expiresAt = new Date(0);
  const cacheBefore = structuredClone(cached);
  vi.mocked(source.fetchCourses).mockRejectedValueOnce(new Error('upstream unavailable'));

  const response = await request();
  const body = await response.json();
  expect(response.status).toBe(200);
  expect(body.result.homework).toHaveLength(2);
  expect(body.result.cache.stale).toBe(true);
  expect(store.docs.get(CACHE)).toEqual(cacheBefore);
});

it.each([
  { path: PORTAL, change: { tronClassSessionId: 'c'.repeat(32) }, status: 'FAILED_PRECONDITION' },
  { path: LMS, change: { ownerUid: 'another-owner' }, status: 'FAILED_PRECONDITION' },
  { path: `users/${UID}`, change: { accountDeletionInProgress: true }, status: 'PERMISSION_DENIED' },
  ...['deleted', 'disabled', 'suspended', 'inactive'].map((accountStatus) => ({
    path: `users/${UID}`, change: { status: accountStatus }, status: 'PERMISSION_DENIED',
  })),
  { path: `schools/pu/members/${UID}`, change: { status: 'inactive' }, status: 'PERMISSION_DENIED' },
])('rejects access revoked at $path just before the cache transaction', async ({ path, change, status }) => {
  const { request, store } = setup();
  const runTransaction = store.db.runTransaction.bind(store.db);
  vi.spyOn(store.db, 'runTransaction').mockImplementationOnce(async (callback) => {
    await store.db.doc(path).set(change, { merge: true });
    return runTransaction(callback);
  });

  const response = await request();
  expect(response.ok).toBe(false);
  expect((await response.json()).error.status).toBe(status);
  expect(store.docs.has(CACHE)).toBe(false);
});

it('returns fresh homework after a cache commit fails and retries on the next read', async () => {
  const { request, source, store } = setup();
  store.failNextCommit();
  const first = await (await request()).json();
  expect(first.result.cache.hit).toBe(false);
  expect(first.result.homework).toHaveLength(2);
  expect(store.docs.has(CACHE)).toBe(false);

  const retry = await (await request()).json();
  expect(retry.result.cache.hit).toBe(false);
  expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(2);
  expect(store.docs.get(CACHE)?.sessionId).toBe(LMS_ID);
});

it('preserves course contents cached by a faster request for the same session', async () => {
  const { request, source, store } = setup();
  let release!: () => void;
  vi.mocked(source.fetchCourses).mockImplementationOnce(() => new Promise((resolve) => {
    release = () => resolve([LMS_FIXTURE_COURSE]);
  }));
  const pending = request();
  await vi.waitFor(() => expect(source.fetchCourses).toHaveBeenCalledTimes(1));
  expect((await request({ courseId: 10001 })).status).toBe(200);
  const winner = structuredClone(store.docs.get(CACHE));
  release();

  expect((await pending).status).toBe(200);
  expect(store.docs.get(CACHE)).toEqual(winner);
  vi.mocked(source.fetchActivities).mockClear();
  const body = await (await request({ courseId: 10001 })).json();
  expect(body.result.cache.hit).toBe(true);
  expect(body.result.materials).toHaveLength(1);
  expect(source.fetchActivities).not.toHaveBeenCalled();
});

it('drops cached contents for courses absent from the linked session course list', async () => {
  const { request, source, store } = setup();
  expect((await request({ courseId: 10001 })).status).toBe(200);
  const extras = store.docs.get(CACHE)!.extras as Record<string, {
    materials: LmsReadonlySnapshot['materials'];
    announcements: LmsReadonlySnapshot['announcements'];
    errors: LmsReadonlySnapshot['courseErrors'];
    fetchedAt: string;
    expiresAt: string;
  }>;
  extras['10002'] = {
    ...structuredClone(extras['10001']),
    materials: [{
      ...extras['10001'].materials[0],
      courseId: 10002,
      title: '不屬於目前課程的教材',
    }],
    announcements: [],
  };
  for (const method of Object.values(source)) vi.mocked(method).mockClear();

  const response = await request();
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.result.cache.hit).toBe(true);
  expect(body.result.contentsLoadedFor).toEqual([10001]);
  expect(body.result.materials).toHaveLength(1);
  expect(body.result.materials).not.toEqual(expect.arrayContaining([
    expect.objectContaining({ title: '不屬於目前課程的教材' }),
  ]));
  expect(store.docs.get(CACHE)!.extras).toHaveProperty('10001');
  expect(store.docs.get(CACHE)!.extras).not.toHaveProperty('10002');
  for (const method of Object.values(source)) expect(method).not.toHaveBeenCalled();
});

it.each(['malformed', 'duplicate'] as const)('refetches legacy cached homework when its course list is %s', async (scenario) => {
  const { request, source, store } = setup();
  expect((await request({ courseId: 10001 })).status).toBe(200);
  const snapshot = store.docs.get(CACHE)!.snapshot as Record<string, unknown>;
  const courses = snapshot.courses as unknown[];
  snapshot.courses = scenario === 'malformed'
    ? [null, 'broken', 42, { name: '沒有課程編號' }, { id: -1 }, { id: 10002, name: ' ' }, ...courses]
    : [...courses, ...courses];
  (snapshot.homework as Array<{ title: string }>)[0].title = '未通過課程核對的舊快取作業';
  const extras = store.docs.get(CACHE)!.extras as Record<string, {
    announcements: LmsReadonlySnapshot['announcements'];
    materials: LmsReadonlySnapshot['materials'];
  }>;
  extras['10002'] = structuredClone(extras['10001']);
  extras['10002'].announcements[0].courseId = 10002;
  extras['10002'].materials[0].courseId = 10002;
  extras['10002'].materials[0].title = '缺少有效課程資料的教材';
  for (const method of Object.values(source)) vi.mocked(method).mockClear();

  // Course identity is part of the cache's trust boundary. A malformed list
  // must be refetched, not reused just because another row has a valid ID.
  const refreshedResponse = await request({ courseId: 10001 });
  expect(refreshedResponse.status).toBe(200);
  const refreshed = await refreshedResponse.json();
  expect(refreshed.result.cache.hit).toBe(false);
  expect(refreshed.result.courses).toEqual([{ id: 10001, name: '資料庫系統' }]);
  expect(refreshed.result.homework).toHaveLength(2);
  expect(refreshed.result.contentsLoadedFor).toEqual([10001]);
  expect(refreshed.result.materials).toHaveLength(1);
  expect(JSON.stringify(refreshed)).not.toContain('未通過課程核對的舊快取作業');
  expect(source.fetchCourses).toHaveBeenCalledTimes(2);
  expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(1);
  expect(source.fetchActivities).toHaveBeenCalledTimes(2);
  for (const method of Object.values(source)) vi.mocked(method).mockClear();

  for (const data of [{}, { courseId: 10001 }]) {
    const response = await request(data);
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.error).toBeUndefined();
    expect(body.result.cache.hit).toBe(true);
    expect(body.result.courses).toEqual(courses);
    expect(body.result.homework).toHaveLength(2);
    expect(body.result.contentsLoadedFor).toEqual([10001]);
    expect(body.result.materials).toHaveLength(1);
    expect(JSON.stringify(body)).not.toMatch(/broken|沒有課程編號|缺少有效課程資料的教材/);
    for (const method of Object.values(source)) expect(method).not.toHaveBeenCalled();
  }
  expect(store.docs.get(CACHE)!.extras).not.toHaveProperty('10002');

  // Exercise the course lookup after its extra expires as well as the cache-hit path.
  Object.assign((store.docs.get(CACHE)!.extras as Record<string, object>)['10001'], {
    expiresAt: new Date(0).toISOString(),
  });
  const response = await request({ courseId: 10001 });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.result.cache.hit).toBe(false);
  expect(body.result.materials).toHaveLength(1);
  expect(source.fetchActivities).toHaveBeenCalledTimes(2);
});

it.each(['malformed', 'duplicate'] as const)('does not serve an invalid %s course cache when fresh course verification fails', async (scenario) => {
  const { request, source, store } = setup();
  expect((await request({ courseId: 10001 })).status).toBe(200);
  const snapshot = store.docs.get(CACHE)!.snapshot as LmsReadonlySnapshot;
  const originalCourses = structuredClone(snapshot.courses);
  (snapshot as unknown as Record<string, unknown>).courses = scenario === 'malformed'
    ? [null, ...originalCourses]
    : [...originalCourses, ...originalCourses];
  snapshot.homework[0].title = '不可當作備援回傳的舊快取作業';
  const before = structuredClone(store.docs.get(CACHE));
  for (const method of Object.values(source)) vi.mocked(method).mockClear();
  vi.mocked(source.fetchCourses).mockRejectedValueOnce(new Error('upstream unavailable'));

  const response = await request({ courseId: 10001 });
  expect(response.status).toBe(503);
  const body = await response.json();
  expect(body.result).toBeUndefined();
  expect(body.error.status).toBe('UNAVAILABLE');
  expect(JSON.stringify(body)).not.toContain('不可當作備援回傳的舊快取作業');
  expect(source.fetchCourses).toHaveBeenCalledTimes(1);
  expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
  expect(source.fetchActivities).not.toHaveBeenCalled();
  expect(store.docs.get(CACHE)).toEqual(before);
});

it.each([
  'foreign homework', 'foreign contents', 'foreign error', 'duplicate course',
  'unnamed duplicate before valid course', 'legacy authentication failure', 'expired partial snapshot',
])('refetches rather than sanitizing away %s in a cache containing malformed course rows', async scenario => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  const snapshot = store.docs.get(CACHE)!.snapshot as LmsReadonlySnapshot;
  const courses = snapshot.courses;
  (snapshot as unknown as Record<string, unknown>).courses = [null, { id: 10002 }, ...courses];
  snapshot.homework[0].title = '不應沿用的快取作業';
  if (scenario === 'foreign homework') snapshot.homework[0].courseId = 10002;
  else if (scenario === 'foreign contents') snapshot.contentsLoadedFor = [10002];
  else if (scenario === 'foreign error') snapshot.courseErrors = [{
    courseId: 10002, courseName: '缺少有效課程資料', area: 'homework', status: 503,
  }];
  else if (scenario === 'duplicate course') snapshot.courses.push({ ...courses[0], name: '相同編號的其他課程' });
  else if (scenario === 'unnamed duplicate before valid course')
    (snapshot.courses as unknown[]).unshift({ id: courses[0].id });
  else if (scenario === 'legacy authentication failure') snapshot.courseErrors = [{
    courseId: 10001, courseName: courses[0].name, area: 'homework', status: 401,
  }];
  else {
    snapshot.fetchedAt = new Date(Date.now() - 61_000).toISOString();
    snapshot.courseErrors = [{ courseId: 10001, courseName: courses[0].name, area: 'homework', status: 503 }];
  }
  for (const method of Object.values(source)) vi.mocked(method).mockClear();

  const response = await request();
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.result.cache.hit).toBe(false);
  expect(body.result.courses).toEqual(courses);
  expect(body.result.courseErrors).toEqual([]);
  expect(body.result.homework).toHaveLength(2);
  expect(JSON.stringify(body)).not.toContain('不應沿用的快取作業');
  expect(source.fetchCourses).toHaveBeenCalledTimes(2);
  expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(1);
});

it('does not prune course contents refreshed after the initial cache read', async () => {
  const { request, source, store } = setup();
  expect((await request({ courseId: 10001 })).status).toBe(200);
  const fresh = structuredClone(store.docs.get(CACHE)!);
  const extras = store.docs.get(CACHE)!.extras as Record<string, { expiresAt: string }>;
  extras['10001'].expiresAt = new Date(0).toISOString();
  const runTransaction = store.db.runTransaction.bind(store.db);
  const transaction = vi.spyOn(store.db, 'runTransaction').mockImplementationOnce(async (callback) => {
    await store.db.doc(CACHE).set(fresh);
    return runTransaction(callback);
  });
  for (const method of Object.values(source)) vi.mocked(method).mockClear();

  expect((await request()).status).toBe(200);
  expect(transaction).toHaveBeenCalled();
  expect(store.docs.get(CACHE)).toEqual(fresh);
  for (const method of Object.values(source)) expect(method).not.toHaveBeenCalled();
});

it.each(['cold fetch', 'extras cleanup'])('rejects %s if the portal relinks after commit', async (scenario) => {
  const { request, source, store } = setup();
  if (scenario === 'extras cleanup') {
    expect((await request({ courseId: 10001 })).status).toBe(200);
    const extras = store.docs.get(CACHE)!.extras as Record<string, { expiresAt: string }>;
    extras['10001'].expiresAt = new Date(0).toISOString();
    for (const method of Object.values(source)) vi.mocked(method).mockClear();
  }
  const runTransaction = store.db.runTransaction.bind(store.db);
  vi.spyOn(store.db, 'runTransaction').mockImplementationOnce(async (callback) => {
    const result = await runTransaction(callback);
    await store.db.doc(PORTAL).set({ tronClassSessionId: 'c'.repeat(32) }, { merge: true });
    return result;
  });

  const response = await request();
  const body = await response.json();
  expect(body.error.status).toBe('FAILED_PRECONDITION');
  expect(body.result).toBeUndefined();
  expect(store.docs.get(CACHE)?.extras).toEqual({});
  if (scenario === 'extras cleanup') {
    for (const method of Object.values(source)) expect(method).not.toHaveBeenCalled();
  }
});

it('prunes same-session cached materials and notices outside the verified course list', async () => {
  const { request, source, store } = setup();
  expect((await request({ courseId: 10001 })).status).toBe(200);
  const extras = store.docs.get(CACHE)!.extras as Record<string, {
    announcements: { title: string; courseId: number }[];
    materials: { title: string; courseId: number }[];
    errors: LmsReadonlySnapshot['courseErrors'];
  }>;
  const foreign = structuredClone(extras['10001']);
  foreign.announcements[0].title = '另一門課公告';
  foreign.announcements[0].courseId = 99999;
  foreign.materials[0].title = '另一門課教材';
  foreign.materials[0].courseId = 99999;
  extras['99999'] = foreign;
  for (const method of Object.values(source)) vi.mocked(method).mockClear();

  const response = await request();
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.result.cache.hit).toBe(true);
  expect(body.result.contentsLoadedFor).toEqual([10001]);
  expect(body.result.materials).toHaveLength(1);
  expect(body.result.announcements).toHaveLength(1);
  expect(JSON.stringify(body)).not.toMatch(/另一門課公告|另一門課教材/);
  expect(store.docs.get(CACHE)!.extras).not.toHaveProperty('99999');
  for (const method of Object.values(source)) expect(method).not.toHaveBeenCalled();
});

it('refetches same-session cached courseware with a legacy 401 error rather than serving it', async () => {
  const { request, source, store } = setup();
  expect((await request({ courseId: 10001 })).status).toBe(200);
  const extras = store.docs.get(CACHE)!.extras as Record<string, {
    errors: LmsReadonlySnapshot['courseErrors'];
  }>;
  extras['10001'].errors = [{
    courseId: 10001, courseName: LMS_FIXTURE_COURSE.name, area: 'materials', status: 401,
  }];
  for (const method of Object.values(source)) vi.mocked(method).mockClear();

  const response = await request({ courseId: 10001 });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.result.materials).toHaveLength(1);
  expect(body.result.courseErrors).toEqual([]);
  expect(source.fetchActivities).toHaveBeenCalledTimes(2);
  expect((store.docs.get(CACHE)!.extras as typeof extras)['10001'].errors).toEqual([]);
});
it.each(['primary', 'retry'] as const)(
  'keeps last-good homework on overview when %s course extras record HTTP 401',
  async kind => {
    const { request, source, store } = setup();
    expect((await request({ courseId: 10001 })).status).toBe(200);
    const primary = store.docs.get(CACHE)!.snapshot as LmsReadonlySnapshot;
    primary.homework[0].title = '可沿用的主要作業';
    if (kind === 'retry') {
      vi.mocked(source.fetchCourseAnnouncements).mockResolvedValueOnce({ ok: false, status: 503 });
      expect((await request({ courseId: 10001, refresh: true })).status).toBe(200);
      store.docs.get(RETRY)!.expiresAt = new Date(0);
    }
    const cache = store.docs.get(kind === 'retry' ? RETRY : CACHE)!;
    const snapshot = cache.snapshot as LmsReadonlySnapshot;
    snapshot.homework[0].title = '可沿用的快取作業';
    const extras = cache.extras as Record<string, {
      errors: LmsReadonlySnapshot['courseErrors']; expiresAt: string;
    }>;
    extras['10001'].errors = [{
      courseId: 10001, courseName: LMS_FIXTURE_COURSE.name, area: 'announcements', status: 401,
    }];
    extras['10001'].expiresAt = new Date(0).toISOString();
    vi.mocked(source.fetchCourses).mockClear();
    vi.mocked(source.fetchCourses).mockRejectedValueOnce(Object.assign(new Error('HTTP 401'), { status: 401 }));

    const body = await (await request()).json();
    expect(body.result.homework.some((item: { title: string }) =>
      item.title === '可沿用的快取作業' || item.title === '可沿用的主要作業')).toBe(true);
    expect((store.docs.get(LMS)!.expiresAt as Date).getTime()).toBeGreaterThan(Date.now());
  },
);

it.each([false, true])('keeps homework on overview after a cached materials HTTP 401 (malformed neighbor: %s)', async (malformedNeighbor) => {
  const { request, source, store } = setup();
  expect((await request({ courseId: 10001 })).status).toBe(200);
  const cache = store.docs.get(CACHE)!;
  (cache.snapshot as LmsReadonlySnapshot).homework[0].title = '可沿用的快取作業';
  const extras = cache.extras as Record<string, { errors: LmsReadonlySnapshot['courseErrors'] }>;
  extras['10001'].errors = [{
    courseId: 10001, courseName: LMS_FIXTURE_COURSE.name, area: 'materials', status: 401,
  }];
  if (malformedNeighbor) {
    extras['10001'].errors.push({ area: 'invalid' } as unknown as LmsReadonlySnapshot['courseErrors'][number]);
  }
  vi.mocked(source.fetchCourses).mockClear();
  const response = await request();
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.result.homework.some((item: { title: string }) => item.title === '可沿用的快取作業')).toBe(true);
  expect((store.docs.get(LMS)!.expiresAt as Date).getTime()).toBeGreaterThan(Date.now());
});

it.each(['deleted', 'disabled', 'suspended', 'inactive'])(
  'rejects account status %s before any LMS source or cache write',
  async (status) => {
    const { request, source, store } = setup();
    store.docs.get(`users/${UID}`)!.status = status;

    const response = await request({ courseId: 10001 });
    expect(response.status).toBe(403);
    expect((await response.json()).error.status).toBe('PERMISSION_DENIED');
    expect(source.fetchCourses).not.toHaveBeenCalled();
    expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
    expect(source.fetchActivities).not.toHaveBeenCalled();
    expect(source.fetchCourseAnnouncements).not.toHaveBeenCalled();
    expect(source.fetchSiteAnnouncements).not.toHaveBeenCalled();
    expect(store.docs.has(CACHE)).toBe(false);
  },
);

it.each(['homework', 'materials', 'announcements'] as const)(
  'rejects a same-session base cache carrying an old %s HTTP 401 error',
  async area => {
    const { request, source, store } = setup();
    expect((await request()).status).toBe(200);
    const snapshot = store.docs.get(CACHE)!.snapshot as LmsReadonlySnapshot;
    snapshot.courseErrors = [{
      courseId: 10001, courseName: LMS_FIXTURE_COURSE.name, area, status: 401,
    }];
    snapshot.homework[0].title = '不可沿用的舊快取作業';
    for (const method of Object.values(source)) vi.mocked(method).mockClear();

    const response = await request();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.result.cache.hit).toBe(false);
    expect(body.result.courseErrors).toEqual([]);
    expect(JSON.stringify(body)).not.toContain('不可沿用的舊快取作業');
    expect(source.fetchCourses).toHaveBeenCalledTimes(2);
    expect(source.fetchHomeworkPage).toHaveBeenCalledTimes(1);
    expect((store.docs.get(CACHE)!.snapshot as LmsReadonlySnapshot).courseErrors).toEqual([]);
  },
);

it.each(['upcomingCoursesError', 'siteAnnouncementError'] as const)(
  'keeps last-good homework when a base cache records legacy %s HTTP 401',
  async field => {
    const { request, source, store } = setup();
    expect((await request()).status).toBe(200);
    const snapshot = store.docs.get(CACHE)!.snapshot as LmsReadonlySnapshot;
    snapshot[field] = { status: 401 };
    snapshot.homework[0].title = '可沿用的舊快取作業';
    vi.mocked(source.fetchCourses).mockClear();

    const response = await request();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.result.homework.some((item: { title: string }) => item.title === '可沿用的舊快取作業')).toBe(true);
    expect((store.docs.get(LMS)!.expiresAt as Date).getTime()).toBeGreaterThan(Date.now());
  },
);

it.each(['upcomingCoursesError', 'siteAnnouncementError'] as const)(
  'keeps last-good homework with legacy %s HTTP 401 when a live re-read fails',
  async field => {
    const { request, source, store } = setup();
    expect((await request()).status).toBe(200);
    const snapshot = store.docs.get(CACHE)!.snapshot as LmsReadonlySnapshot;
    snapshot[field] = { status: 401 };
    snapshot.homework[0].title = '可沿用的快取作業';
    vi.mocked(source.fetchCourses).mockRejectedValueOnce(Object.assign(new Error('HTTP 401'), { status: 401 }));

    const response = await request();
    const body = await response.json();
    expect(response.status).toBe(200);
    expect(body.result.homework.some((item: { title: string }) => item.title === '可沿用的快取作業')).toBe(true);
    expect((store.docs.get(LMS)!.expiresAt as Date).getTime()).toBeGreaterThan(Date.now());
  },
);

it('keeps last-good homework when a newer retry snapshot carries a legacy upcoming-course HTTP 401', async () => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  const base = store.docs.get(CACHE)!.snapshot as LmsReadonlySnapshot;
  base.homework[0].title = '可沿用的主要快取';
  vi.mocked(source.fetchCourses).mockResolvedValueOnce([LMS_FIXTURE_COURSE])
    .mockRejectedValueOnce(new Error('upcoming unavailable'));
  expect((await request({ refresh: true })).status).toBe(200);
  const retry = store.docs.get(RETRY)!.snapshot as LmsReadonlySnapshot;
  retry.upcomingCoursesError = { status: 401 };
  retry.homework[0].title = '可沿用的重試快取';
  vi.mocked(source.fetchCourses).mockClear();

  const response = await request();
  const body = await response.json();
  expect(response.status).toBe(200);
  expect(body.result.homework.some((item: { title: string }) =>
    item.title === '可沿用的重試快取' || item.title === '可沿用的主要快取')).toBe(true);
  expect((store.docs.get(LMS)!.expiresAt as Date).getTime()).toBeGreaterThan(Date.now());
});

it('keeps last-good homework when a legacy HTTP 401 is followed by a fresh homework 401', async () => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  const snapshot = store.docs.get(CACHE)!.snapshot as LmsReadonlySnapshot;
  snapshot.courseErrors = [{
    courseId: 10001, courseName: LMS_FIXTURE_COURSE.name, area: 'homework', status: 401,
  }];
  snapshot.homework[0].title = '可沿用的快取作業';
  vi.mocked(source.fetchHomeworkPage).mockResolvedValue({ ok: false, status: 401 });
  vi.mocked(source.fetchCourses).mockClear();
  const response = await request();
  const body = await response.json();
  expect(response.status).toBe(200);
  expect(body.result.courses).toEqual([expect.objectContaining({ id: LMS_FIXTURE_COURSE.id })]);
  expect((store.docs.get(LMS)!.expiresAt as Date).getTime()).toBeGreaterThan(Date.now());
});

it('refetches same-session cached homework containing a foreign course row', async () => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  const cached = store.docs.get(CACHE)!.snapshot as LmsReadonlySnapshot;
  cached.homework[0].courseId = 99999;
  cached.homework[0].title = '其他課程的舊作業';
  for (const method of Object.values(source)) vi.mocked(method).mockClear();

  const response = await request();
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.result.cache.hit).toBe(false);
  expect(body.result.homework).toHaveLength(2);
  expect(body.result.homework.every((item: { courseId: number }) => item.courseId === 10001)).toBe(true);
  expect(JSON.stringify(body)).not.toContain('其他課程的舊作業');
  expect(source.fetchCourses).toHaveBeenCalledTimes(2);
  expect((store.docs.get(CACHE)!.snapshot as LmsReadonlySnapshot).homework[0].courseId).toBe(10001);
});

it('refetches course contents when foreign rows are nested under an allowed cache key', async () => {
  const { request, source, store } = setup();
  expect((await request({ courseId: 10001 })).status).toBe(200);
  const extras = store.docs.get(CACHE)!.extras as Record<string, {
    announcements: { courseId: number; title: string }[];
    materials: { courseId: number; title: string }[];
  }>;
  extras['10001'].announcements[0].courseId = 99999;
  extras['10001'].announcements[0].title = '其他課程的舊公告';
  extras['10001'].materials[0].courseId = 99999;
  extras['10001'].materials[0].title = '其他課程的舊教材';
  for (const method of Object.values(source)) vi.mocked(method).mockClear();

  const response = await request({ courseId: 10001 });
  expect(response.status).toBe(200);
  const body = await response.json();
  expect(body.result.cache.hit).toBe(false);
  expect(body.result.announcements).toHaveLength(1);
  expect(body.result.materials).toHaveLength(1);
  expect(JSON.stringify(body)).not.toMatch(/其他課程的舊公告|其他課程的舊教材/);
  expect(source.fetchCourses).not.toHaveBeenCalled();
  expect(source.fetchActivities).toHaveBeenCalledTimes(2);
  const saved = (store.docs.get(CACHE)!.extras as typeof extras)['10001'];
  expect(saved.announcements[0].courseId).toBe(10001);
  expect(saved.materials[0].courseId).toBe(10001);
});

it('makes no LMS calls when the read-only feature flag is disabled', async () => {
  const { request, source, store } = setup();
  const doc = vi.spyOn(store.db, 'doc');
  vi.stubEnv('SCHOOL_LMS_READONLY_ENABLED', 'false');
  const response = await request({ courseId: 10001 });
  expect(response.status).toBe(404);
  expect(doc).not.toHaveBeenCalled();
  expect(source.fetchSiteAnnouncements).not.toHaveBeenCalled();
  expect(source.fetchCourses).not.toHaveBeenCalled();
  expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
  expect(source.fetchActivities).not.toHaveBeenCalled();
  expect(source.fetchCourseAnnouncements).not.toHaveBeenCalled();
});

it.each([{ refresh: 'yes' }, { sessionId: LMS_ID }, { status: 'ongoing' }, { courseId: '10001' }, []])('rejects malformed bodies %j', async (data) => {
  const { request, source } = setup();
  expect((await request(data)).status).toBe(400);
  expect(source.fetchCourses).not.toHaveBeenCalled();
});


it('refetches a decoded unconfirmed submission belonging to a foreign cached course', async () => {
  const { request, source, store } = setup();
  expect((await request()).status).toBe(200);
  const cached = store.docs.get(CACHE)!.snapshot as LmsReadonlySnapshot & {
    unconfirmedHomework: { index: number; item: LmsReadonlySnapshot['homework'][number] }[];
  };
  const foreign = { ...cached.homework.shift()!, courseId: 99999, title: '其他課程的未確認作業', submitted: null };
  cached.unconfirmedHomework = [{ index: 0, item: foreign }];
  for (const method of Object.values(source)) vi.mocked(method).mockClear();
  const body = await (await request()).json();
  expect(body.result.cache.hit).toBe(false);
  expect(JSON.stringify(body)).not.toContain('其他課程的未確認作業');
  expect(source.fetchCourses).toHaveBeenCalledTimes(2);
});

it('uses the complete cache TTL after decoding submission-only compatibility warnings', async () => {
  const { request, source, store } = setup();
  const { submitted, ...missingStatus } = LMS_FIXTURE_HOMEWORK_OPEN;
  expect(submitted).toBe(false);
  vi.mocked(source.fetchHomeworkPage).mockResolvedValue({
    ok: true, value: { homework_activities: [missingStatus, LMS_FIXTURE_HOMEWORK_DONE], total: 2 },
  });
  expect((await request()).status).toBe(200);
  const snapshot = store.docs.get(CACHE)!.snapshot as LmsReadonlySnapshot;
  snapshot.fetchedAt = new Date(Date.now() - 61_000).toISOString();
  for (const method of Object.values(source)) vi.mocked(method).mockClear();
  const body = await (await request()).json();
  expect(body.result.cache.hit).toBe(true);
  expect(body.result.unconfirmedHomework).toHaveLength(1);
  expect(source.fetchHomeworkPage).not.toHaveBeenCalled();
});
