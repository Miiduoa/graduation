import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createTronClassClient,
  parseTronClassResult,
  safeTronClassHref,
  TronClassRequestError,
} from './tronClassIntegrationClient';
import type { TronClassAcknowledgedReadbackResult } from '@campus/shared/src/tronClassSubmissionConfirmation';

afterEach(() => vi.unstubAllGlobals());

describe('TronClass client response boundary', () => {
  it('does not acquire a token or dispatch a login after connection cancellation', async () => {
    const getIdToken = vi.fn(async () => 'synthetic-token');
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const controller = new AbortController();
    controller.abort();
    await expect(createTronClassClient({ kind: 'firebase', getIdToken })
      .connect('student', 'synthetic-password', null, controller.signal)).rejects.toThrow();
    expect(getIdToken).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('does not start an abandoned login after its Firebase token resolves', async () => {
    let finish!: (value: string) => void;
    const token = new Promise<string>(resolve => { finish = resolve; });
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const controller = new AbortController();
    const pending = createTronClassClient({ kind: 'firebase', getIdToken: () => token })
      .connect('student', 'synthetic-password', null, controller.signal);
    controller.abort();
    finish('synthetic-token');
    await expect(pending).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  const courseIndex = { kind: 'course-index', revision: 'a'.repeat(32), fetchedAt: '2026-11-18T00:00:00.000Z',
    courses: [{ id: 101, name: '程式設計', code: 'CS01', teachers: ['王老師'], semester: '115-1',
      status: 'ongoing', href: 'https://tronclass.pu.edu.tw/course/101/content' }], errors: [], partial: false };

  const courseGrades = { source: 'tronclass', schoolId: 'pu', courseId: 101,
    revision: courseIndex.revision, fetchedAt: courseIndex.fetchedAt,
    totalScore: { state: 'published', score: 0 }, rawScore: { state: 'unpublished', score: null } };

  it.each([
    { courseId: 102 }, { revision: 'b'.repeat(32) }, { schoolId: 'other' }, { source: 'mock' },
    { totalScore: { state: 'published', score: null } },
    { totalScore: { state: 'published', score: Number.NaN } },
    { totalScore: { state: 'published', score: Infinity } },
    { rawScore: { state: 'unpublished', score: 89 } },
    { rawScore: { state: 'unavailable', score: '0' } },
    { self_score: { private: true } }, { fetchedAt: '2026-11-18' },
  ])('rejects mismatched or unannounced grade values at the public response boundary: %j', change => {
    expect(() => parseTronClassResult('course-grades', { ...courseGrades, ...change },
      { courseId: 101, revision: courseIndex.revision })).toThrow(TronClassRequestError);
  });

  it('reads zero-valued published course grades through the authenticated, uncached BFF', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json(courseGrades));
    vi.stubGlobal('fetch', fetchMock);
    const scope = { courseId: 101, revision: courseIndex.revision };
    const result = await createTronClassClient({ kind: 'platform', context: 'context-a' }).courseGrades(scope);
    expect(result).toEqual(courseGrades);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/tronclass');
    expect(init).toMatchObject({ method: 'POST', cache: 'no-store', redirect: 'error', credentials: 'same-origin' });
    expect(new Headers(init.headers).get('X-Campus-Session')).toBe('context-a');
    expect(JSON.parse(init.body)).toEqual({ action: 'course-grades', ...scope });
  });

  it('does not request a grade before its course and binding scope are valid', async () => {
    const fetchMock = vi.fn();
    const getIdToken = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const client = createTronClassClient({ kind: 'firebase', getIdToken });
    await expect(client.courseGrades({ courseId: 0, revision: courseIndex.revision })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    await expect(client.courseGrades({ courseId: 101, revision: '' })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    expect(getIdToken).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('keeps the original grade scope when the caller changes its input while a token is pending', async () => {
    let finishToken!: (value: string) => void;
    const token = new Promise<string>(resolve => { finishToken = resolve; });
    const fetchMock = vi.fn().mockResolvedValue(Response.json(courseGrades));
    vi.stubGlobal('fetch', fetchMock);
    const scope = { courseId: 101, revision: courseIndex.revision };
    const pending = createTronClassClient({ kind: 'firebase', getIdToken: () => token }).courseGrades(scope);
    scope.courseId = 102;
    scope.revision = 'b'.repeat(32);
    finishToken('synthetic-token');
    await expect(pending).resolves.toEqual(courseGrades);
    expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({
      action: 'course-grades', courseId: 101, revision: courseIndex.revision,
    });
  });

  it('requests only the course picker and does not invent empty homework results', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(courseIndex), { headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetch);
    const result = await createTronClassClient({ kind: 'platform', context: 'context-a' }).courses();
    expect(result).toEqual(courseIndex);
    expect(result).not.toHaveProperty('homework');
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/tronclass');
    expect(JSON.parse(String(init.body))).toEqual({ action: 'courses', courseContextVersion: 1 });
    expect(new Headers(init.headers).get('X-Campus-Session')).toBe('context-a');
  });

  it('sends the source binding revision for a scoped course index request', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ error: 'TRONCLASS_BINDING_CHANGED' }), { status: 409 }));
    vi.stubGlobal('fetch', fetchMock);
    await expect(createTronClassClient({ kind: 'platform', context: 'context-a' }).courses(undefined, courseIndex.revision))
      .rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED' });
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ action: 'courses', revision: courseIndex.revision, courseContextVersion: 1 });
  });

  it.each([
    { ...courseIndex, kind: undefined },
    { ...courseIndex, homework: [] },
    { ...courseIndex, courses: [...courseIndex.courses, ...courseIndex.courses] },
    { ...courseIndex, courses: [{ ...courseIndex.courses[0], href: 'https://other.test/course/101' }] },
    { ...courseIndex, partial: true },
    { ...courseIndex, partial: true, errors: [{ courseId: 101, area: 'homework', message: '未完成' }] },
  ])('rejects a mislabeled or inconsistent course index: %j', value => {
    expect(() => parseTronClassResult('courses', value, {})).toThrowError('尚未收到可確認的回覆');
  });

  it('keeps partial course coverage explicit and returns a detached public projection', () => {
    const value = { ...courseIndex, partial: true,
      errors: [{ courseId: null, area: 'courses', message: '即將開始的課程尚未取得。' }] };
    const result = parseTronClassResult('courses', value, {}) as typeof value;
    expect(result).toEqual(value);
    expect(result.courses).not.toBe(value.courses);
    expect(result.courses[0].teachers).not.toBe(value.courses[0].teachers);
  });

  const snapshot = {
    revision: courseIndex.revision,
    fetchedAt: courseIndex.fetchedAt,
    courses: courseIndex.courses,
    homework: [{
      id: 201, courseId: 101, courseName: '程式設計', title: '作業', deadline: null,
      deadlineLabel: '', submitted: null, description: '', href: courseIndex.courses[0].href,
    }],
    announcements: [{
      id: 301, courseId: 101, courseName: '程式設計', title: '公告', content: '',
      publishedAt: null, source: 'course', href: courseIndex.courses[0].href,
    }],
    materials: [{
      id: 401, courseId: 101, courseName: '程式設計', title: '教材',
      type: 'material', files: [], href: courseIndex.courses[0].href,
    }],
    errors: [],
    partial: false,
  };

  it.each([undefined, 101])('rejects an HTTP success from another binding for sync course %s', async (courseId) => {
    const returned = { ...snapshot, revision: 'b'.repeat(32) };
    const fetchMock = vi.fn().mockResolvedValue(Response.json(returned));
    vi.stubGlobal('fetch', fetchMock);
    const client = createTronClassClient({ kind: 'platform', context: 'context-a' });
    await expect(client.sync(courseId, undefined, snapshot.revision)).rejects.toMatchObject({
      code: 'TRONCLASS_BINDING_CHANGED', status: 409,
    });
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({
      action: 'sync', ...(courseId === undefined ? {} : { courseId }), revision: snapshot.revision, courseContextVersion: 1,
    });
    expect(new Headers(fetchMock.mock.calls[0][1].headers).get('X-Campus-Session')).toBe('context-a');
  });

  it.each([undefined, 101])('accepts the exact requested binding for sync course %s', async (courseId) => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(snapshot)));
    await expect(createTronClassClient({ kind: 'platform', context: 'context-a' })
      .sync(courseId, undefined, snapshot.revision)).resolves.toEqual(snapshot);
  });

  const multiCourseSnapshot = {
    ...snapshot,
    courses: [...snapshot.courses, { ...snapshot.courses[0], id: 102, name: '另一門課' }],
  };

  const otherActivity = { id: 701, courseId: 101, title: '課堂點名', type: 'attendance',
    href: 'https://tronclass.pu.edu.tw/course/101/content' };

  it('keeps missing activity coverage distinct from a decoded empty collection and copies valid rows', () => {
    expect(parseTronClassResult('sync', snapshot, { courseId: 101 })).not.toHaveProperty('otherActivities');
    expect(parseTronClassResult('sync', { ...snapshot, otherActivities: [] }, { courseId: 101 }))
      .toHaveProperty('otherActivities', []);
    const value = { ...snapshot, otherActivities: [otherActivity] };
    const result = parseTronClassResult('sync', value, { courseId: 101, revision: snapshot.revision }) as typeof value;
    expect(result).toEqual(value);
    expect(result.otherActivities[0]).not.toBe(otherActivity);
  });

  it.each([
    null, [otherActivity, otherActivity], [{ ...otherActivity, href: 'https://untrusted.invalid' }],
    [{ ...otherActivity, courseId: 999 }], [{ ...otherActivity, submitted: true }],
    [{ ...otherActivity, type: 'peer_review' }], [{ ...otherActivity, title: '' }],
  ])('rejects malformed or fabricated other activities in a successful sync %j', otherActivities => {
    expect(() => parseTronClassResult('sync', { ...snapshot, otherActivities }, { courseId: 101 }))
      .toThrowError('尚未收到可確認的回覆');
  });

  it('does not disclose another indexed course’s actions through a selected-course response', () => {
    const value = { ...multiCourseSnapshot, otherActivities: [{ ...otherActivity, courseId: 102,
      href: 'https://tronclass.pu.edu.tw/course/102/content' }] };
    expect(() => parseTronClassResult('sync', value, { courseId: 101, revision: snapshot.revision })).toThrow();
    expect(parseTronClassResult('sync', value, { revision: snapshot.revision })).toEqual(value);
  });

  it('does not accept action rows from a replaced binding even with a matching course', () => {
    expect(() => parseTronClassResult('sync', { ...snapshot, otherActivities: [otherActivity], revision: 'b'.repeat(32) },
      { courseId: 101, revision: snapshot.revision })).toThrowError('TronClass 連線已變更');
  });

  it('keeps the full course index when the scoped coursework belongs only to the requested course', () => {
    expect(parseTronClassResult('sync', multiCourseSnapshot, {
      courseId: 101, revision: snapshot.revision,
    })).toEqual(multiCourseSnapshot);
  });

  it('sends the requested course and binding revision and accepts its scoped response', async () => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json(multiCourseSnapshot));
    vi.stubGlobal('fetch', fetchMock);
    await expect(createTronClassClient({ kind: 'platform', context: 'context-a' })
      .sync(101, undefined, snapshot.revision)).resolves.toEqual(multiCourseSnapshot);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/tronclass');
    expect(JSON.parse(String(init.body))).toEqual({
      action: 'sync', courseId: 101, revision: snapshot.revision, courseContextVersion: 1,
    });
    expect(new Headers(init.headers).get('X-Campus-Session')).toBe('context-a');
  });

  it.each([101, 102])('enforces scoped coursework for Firebase authentication: response course %s', async (responseCourse) => {
    const value = { ...multiCourseSnapshot,
      homework: [{ ...snapshot.homework[0], courseId: responseCourse }] };
    const getIdToken = vi.fn(async () => 'synthetic-token');
    const fetchMock = vi.fn().mockResolvedValue(Response.json(value));
    vi.stubGlobal('fetch', fetchMock);
    const result = createTronClassClient({ kind: 'firebase', getIdToken })
      .sync(101, undefined, snapshot.revision);
    if (responseCourse === 101) {
      await expect(result).resolves.toEqual(value);
    } else {
      await expect(result).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    }
    expect(getIdToken).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/tronclass');
    expect(JSON.parse(String(init.body))).toEqual({
      action: 'sync', courseId: 101, revision: snapshot.revision, courseContextVersion: 1,
    });
    const headers = new Headers(init.headers);
    expect(headers.get('Authorization')).toBe('Bearer synthetic-token');
    expect(headers.has('X-Campus-Session')).toBe(false);
    expect(init.cache).toBe('no-store');
  });

  it('keeps a scoped partial failure explicit without requiring private coursework', () => {
    const value = { ...multiCourseSnapshot, homework: [], announcements: [], materials: [],
      errors: [{ courseId: 101, area: 'homework', message: '未完成' }], partial: true };
    expect(parseTronClassResult('sync', value, { courseId: 101, revision: snapshot.revision }))
      .toEqual(value);
  });

  it.each([
    { homework: [{ ...snapshot.homework[0], courseId: 102 }] },
    { announcements: [{ ...snapshot.announcements[0], courseId: 102 }] },
    { materials: [{ ...snapshot.materials[0], courseId: 102 }] },
    { announcements: [{ ...snapshot.announcements[0], courseId: null }] },
    { materials: [{ ...snapshot.materials[0], courseId: null }] },
  ])('rejects out-of-scope coursework even when the response contains a valid full index: %j', async (change) => {
    const value = { ...multiCourseSnapshot, ...change };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(value)));
    await expect(createTronClassClient({ kind: 'platform', context: 'context-a' })
      .sync(101, undefined, snapshot.revision)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    // All-course reads retain their existing contract.
    expect(parseTronClassResult('sync', value, { revision: snapshot.revision })).toEqual(value);
  });

  it('rejects a scoped response without the requested course even if coursework is empty', () => {
    const value = { ...multiCourseSnapshot, courses: [multiCourseSnapshot.courses[1]],
      homework: [], announcements: [], materials: [] };
    expect(() => parseTronClassResult('sync', value, { courseId: 101, revision: snapshot.revision }))
      .toThrowError('尚未收到可確認的回覆');
  });

  it('preserves the existing sync contract when the caller does not provide a binding revision', async () => {
    const returned = { ...snapshot, revision: 'b'.repeat(32) };
    const fetchMock = vi.fn().mockResolvedValue(Response.json(returned));
    vi.stubGlobal('fetch', fetchMock);
    await expect(createTronClassClient({ kind: 'platform', context: 'context-a' }).sync()).resolves.toEqual(returned);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual({ action: 'sync', courseContextVersion: 1 });
  });

  it.each([
    ['courses', courseIndex],
    ['sync', snapshot],
  ] as const)('rejects %s when a successful response belongs to a different binding revision', (action, value) => {
    const expected = 'b'.repeat(32);
    let failure: unknown;
    try { parseTronClassResult(action, value, { revision: expected }); }
    catch (reason) { failure = reason; }
    expect(failure).toBeInstanceOf(TronClassRequestError);
    expect(failure).toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED', status: 409, sourceRevision: expected });
    expect(parseTronClassResult(action, value, { revision: value.revision })).toEqual(value);
    expect(parseTronClassResult(action, value, {})).toEqual(value);
  });

  it.each([
    { courses: [...snapshot.courses, ...snapshot.courses] },
    { homework: [...snapshot.homework, ...snapshot.homework] },
    { homework: [{ ...snapshot.homework[0], courseId: 999 }] },
    { announcements: [{ ...snapshot.announcements[0], courseId: 999 }] },
    { materials: [{ ...snapshot.materials[0], courseId: 999 }] },
    { errors: [{ courseId: 101, area: ['homework'], message: '未完成' }], partial: true },
  ])('rejects inconsistent or malformed sync scope: %j', change => {
    expect(() => parseTronClassResult('sync', { ...snapshot, ...change }, {}))
      .toThrowError('尚未收到可確認的回覆');
  });

  it('keeps school-wide rows and missing-course errors in a legitimate partial sync', () => {
    const value = {
      ...snapshot,
      announcements: [...snapshot.announcements, { ...snapshot.announcements[0], id: 302, courseId: null }],
      materials: [...snapshot.materials, { ...snapshot.materials[0], id: 402, courseId: null }],
      errors: [{ courseId: 999, area: 'homework', message: '未完成' }],
      partial: true,
    };
    expect(parseTronClassResult('sync', value, {})).toEqual(value);
  });

  it('does not start a cancelled course read after waiting for a Firebase token', async () => {
    let finish!: (value: string) => void;
    const token = new Promise<string>(resolve => { finish = resolve; });
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    const controller = new AbortController();
    const result = createTronClassClient({ kind: 'firebase', getIdToken: () => token }).courses(controller.signal);
    controller.abort();
    finish('synthetic-token');
    await expect(result).rejects.toThrow();
    expect(fetch).not.toHaveBeenCalled();
  });

  it('cancels an obsolete overview request when the course picker starts another read', async () => {
    let dispatched!: (signal: AbortSignal) => void;
    const started = new Promise<AbortSignal>(resolve => { dispatched = resolve; });
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
      const signal = init.signal!;
      dispatched(signal);
      return new Promise<Response>((_resolve, reject) => signal.addEventListener('abort', () => reject(new Error('cancelled')), { once: true }));
    }));
    const controller = new AbortController();
    const pending = createTronClassClient({ kind: 'platform', context: 'context-a' }).sync(undefined, controller.signal);
    const signal = await started;
    controller.abort();
    await expect(pending).rejects.toThrow('cancelled');
    expect(signal.aborted).toBe(true);
  });

  const history = {
    source: 'tronclass', courseId: 1, homeworkId: 2, fetchedAt: '2026-11-16T08:00:00.000Z',
    state: 'available', latestId: '7', entries: [{ id: '7', state: 'returned', isLatest: true,
      createdAt: '2026-11-15T08:00:00.000Z', content: '原本的作業', contentTruncated: false,
      attachments: [{ name: '報告.pdf', size: 1234 }], hasOtherResources: false }],
  };
  const preparation = { source: 'tronclass', schoolId: 'pu', courseId: 1, homeworkId: 2,
    revision: 'a'.repeat(32), title: '作業', description: '', deadline: null, canSubmit: false,
    blockedReason: '尚未開放', maxFiles: 0, maxFileBytes: 0, allowedContentTypes: [], receipt: null, history };
  const availability = { source: 'tronclass', courseId: 1, homeworkId: 2, revision: preparation.revision,
    fetchedAt: '2026-11-18T08:00:00.000Z', state: 'available',
    ordinary: { state: 'attempts-exhausted', kind: 'repeat', remainingAttempts: 0 },
    makeUp: { state: 'open', updatedAt: null }, resubmit: { state: 'disabled', updatedAt: null },
    draft: { state: 'available', submissionId: '8', count: 1 } };

  it('accepts independently scoped availability without enabling writes and keeps older responses valid', () => {
    const value = { ...preparation, availability };
    expect(parseTronClassResult('prepare', value, { courseId: 1, homeworkId: 2 })).toEqual(value);
    expect(value.canSubmit).toBe(false);
    expect(parseTronClassResult('prepare', preparation, { courseId: 1, homeworkId: 2 })).not.toHaveProperty('availability');
  });

  it.each([
    { ...availability, courseId: 999 }, { ...availability, homeworkId: 999 },
    { ...availability, revision: 'b'.repeat(32) }, { ...availability, state: ['available'] },
    { ...availability, ordinary: { state: 'open', kind: 'first', remainingAttempts: 0 } },
    { ...availability, draft: { state: 'available', submissionId: '8', count: 2 } },
    { ...availability, cookies: { session: 'private-source-value' } },
  ])('rejects crossed or unprojected availability at the web preparation boundary', value => {
    expect(() => parseTronClassResult('prepare', { ...preparation, availability: value }, { courseId: 1, homeworkId: 2 }))
      .toThrow(TronClassRequestError);
  });
  const details = { status: 'available', fetchedAt: '2026-11-16T08:00:00.000Z',
    submissionType: 'individual', mode: 'normal', opensAt: null, deadline: null,
    isInProgress: true, isClosed: false,
    attempts: { unlimited: false, limit: 2, used: 2, remaining: 0 },
    resubmissionOpen: false, retractAllowed: false };
  const readback: TronClassAcknowledgedReadbackResult = {
    status: 'confirmed', operationId: 'operation_123456789', receipt: null,
    confirmation: { kind: 'acknowledged-readback', source: 'tronclass', schoolId: 'pu',
      operationId: 'operation_123456789', submissionId: 7, courseId: 1, homeworkId: 2,
      confirmedAt: '2026-11-18T08:00:00.700Z', sourceRecordedAt: '2026-11-17T08:00:00.000Z' },
  };

  it('accepts an operation-matched version confirmation independently of the legacy submitted-at receipt', () => {
    for (const action of ['submit', 'reconcile']) {
      const result = parseTronClassResult(action, readback,
        { operationId: readback.operationId, courseId: 1, homeworkId: 2 });
      expect(result).toEqual(readback);
      expect(result).not.toBe(readback);
      expect(result).toHaveProperty('receipt', null);
      expect(result).not.toHaveProperty('confirmation.submittedAt');
    }
    expect(() => parseTronClassResult('prepare', { ...preparation, receipt: readback.confirmation },
      { courseId: 1, homeworkId: 2 })).toThrowError('尚未收到可確認的回覆');
  });

  it.each([
    { ...readback, operationId: 'another_operation_1234' },
    { ...readback, confirmation: { ...readback.confirmation, operationId: 'another_operation_1234' } },
    { ...readback, receipt: { status: 'submitted' } },
    { ...readback, status: ['confirmed'] },
    { ...readback, canSubmit: true },
    { ...readback, confirmation: { ...readback.confirmation, submittedAt: readback.confirmation.confirmedAt } },
  ])('rejects mixed or mismatched version confirmation responses: %j', value => {
    for (const action of ['submit', 'reconcile']) {
      expect(() => parseTronClassResult(action, value,
        { operationId: readback.operationId, courseId: 1, homeworkId: 2 })).toThrowError('尚未收到可確認的回覆');
    }
  });

  it.each([{ courseId: 999 }, { homeworkId: 999 }])('checks new submission confirmations against the requested scope: %j', change => {
    expect(() => parseTronClassResult('submit', { ...readback,
      confirmation: { ...readback.confirmation, ...change } },
    { operationId: readback.operationId, courseId: 1, homeworkId: 2 })).toThrowError('尚未收到可確認的回覆');
  });

  it('preserves the v1 timestamp requirement and rejects confirmations inside old statuses', () => {
    const receipt = { id: '7', source: 'tronclass', status: 'submitted', courseId: 1, homeworkId: 2,
      submittedAt: '2026-11-18T08:00:00.000Z', content: '作業', attachments: [] };
    const submitted = { status: 'submitted', operationId: readback.operationId, receipt };
    const input = { operationId: readback.operationId, courseId: 1, homeworkId: 2 };
    expect(parseTronClassResult('submit', submitted, input)).toEqual(submitted);
    expect(parseTronClassResult('reconcile', { status: 'unknown', operationId: readback.operationId, receipt: null }, input))
      .toMatchObject({ status: 'unknown', receipt: null });
    for (const submittedAt of [undefined, null, 'bad-time']) {
      expect(() => parseTronClassResult('reconcile', { ...submitted, receipt: { ...receipt, submittedAt } }, input))
        .toThrowError('尚未收到可確認的回覆');
    }
    for (const status of ['unknown', 'submitted', ['unknown'], ['submitted']]) {
      expect(() => parseTronClassResult('reconcile', { ...readback, status }, input))
        .toThrowError('尚未收到可確認的回覆');
    }
  });

  it('returns the strict readback variant through the existing authenticated reconcile request', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(readback), { headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetch);
    const client = createTronClassClient({ kind: 'platform', context: 'context' });
    expect(await client.reconcile(readback.operationId, 'a'.repeat(32))).toEqual(readback);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/tronclass');
    expect(JSON.parse(String(init.body))).toEqual({ action: 'reconcile', operationId: readback.operationId, revision: 'a'.repeat(32) });
    expect(new Headers(init.headers).get('X-Campus-Session')).toBe('context');
    expect(init.cache).toBe('no-store');
  });

  it('accepts school settings as observations without changing submission authority or an old response', () => {
    const value = { ...preparation, details };
    expect(parseTronClassResult('prepare', value, { courseId: 1, homeworkId: 2 })).toEqual(value);
    expect(value.canSubmit).toBe(false);
    expect(value.receipt).toBeNull();
    expect(parseTronClassResult('prepare', preparation, { courseId: 1, homeworkId: 2 })).not.toHaveProperty('details');
    expect(parseTronClassResult('prepare', { ...preparation, details: { status: 'unavailable' } },
      { courseId: 1, homeworkId: 2 })).toHaveProperty('details.status', 'unavailable');
  });

  it.each([
    null, { status: 'unavailable', attempts: details.attempts },
    { ...details, mode: ['normal'] }, { ...details, submissionType: ['individual'] },
    { ...details, isInProgress: 'true' }, { ...details, fetchedAt: 'bad-time' },
    { ...details, attempts: { ...details.attempts, remaining: 1 } },
    { ...details, attempts: { ...details.attempts, used: -1 } },
    { ...details, attempts: { ...details.attempts, unlimited: true } },
    { ...details, teacher_answers: ['private answer'] },
  ])('rejects malformed, contradictory or unprojected assignment settings: %j', value => {
    expect(() => parseTronClassResult('prepare', { ...preparation, details: value }, { courseId: 1, homeworkId: 2 }))
      .toThrowError('尚未收到可確認的回覆');
  });

  it('accepts an optional server student key only for a connected school account', () => {
    const connection = { schoolId: 'pu', connected: true, revision: 'a'.repeat(32),
      account: 'test-account', userName: null, expiresAt: '2026-11-16T23:00:00.000Z' };
    expect(parseTronClassResult('status', connection, {})).not.toHaveProperty('studentKey');
    expect(parseTronClassResult('connect', { ...connection, studentKey: 'b'.repeat(64) }, {}))
      .toHaveProperty('studentKey', 'b'.repeat(64));
    expect(parseTronClassResult('disconnect', { ...connection, connected: false, studentKey: null }, {}))
      .toHaveProperty('studentKey', null);
    for (const studentKey of ['12345', 'b'.repeat(63), ['b'.repeat(64)], { id: 12345 }]) {
      expect(() => parseTronClassResult('status', { ...connection, studentKey }, {}))
        .toThrowError('尚未收到可確認的回覆');
    }
    expect(() => parseTronClassResult('status', { ...connection, connected: false, studentKey: 'b'.repeat(64) }, {}))
      .toThrowError('尚未收到可確認的回覆');
  });

  it('accepts independently typed read-only history without converting it into a receipt', () => {
    expect(parseTronClassResult('prepare', preparation, { courseId: 1, homeworkId: 2 })).toEqual(preparation);
    expect(preparation.receipt).toBeNull();
  });

  it('accepts a projected history download selector without accepting raw source fields', () => {
    const value = { ...preparation, history: { ...history, entries: [{ ...history.entries[0],
      attachments: [{ name: '報告.pdf', size: 1234, download: { uploadId: 11 } }],
    }] } };
    expect(parseTronClassResult('prepare', value, { courseId: 1, homeworkId: 2 })).toEqual(value);
    for (const download of [{ uploadId: '11' }, { uploadId: 0 }, { uploadId: 11, url: 'https://other.example' },
      { uploadId: 11, studentId: 33 }, null]) {
      const invalid = { ...value, history: { ...value.history, entries: [{ ...value.history.entries[0],
        attachments: [{ name: '報告.pdf', size: 1234, download }],
      }] } };
      expect(() => parseTronClassResult('prepare', invalid, { courseId: 1, homeworkId: 2 })).toThrow();
    }
    expect(() => parseTronClassResult('prepare', { ...value, history: { ...value.history,
      entries: [{ ...value.history.entries[0], state: 'unknown' }],
    } }, { courseId: 1, homeworkId: 2 })).toThrow();
  });

  it('accepts confirmed zero limits and keeps old responses readable without inventing confirmed rules', () => {
    const value = { ...preparation, canSubmit: true, blockedReason: null,
      rules: { status: 'confirmed', allowsText: true, allowsAttachments: false, maxTotalBytes: 0 } };
    expect(parseTronClassResult('prepare', value, { courseId: 1, homeworkId: 2 })).toEqual(value);
    const legacy = parseTronClassResult('prepare', preparation, { courseId: 1, homeworkId: 2 });
    expect(legacy).not.toHaveProperty('rules');
  });

  it('accepts an explicit unknown-rules response only as unavailable for submission', () => {
    const value = { ...preparation, rules: { status: 'unknown' } };
    expect(parseTronClassResult('prepare', value, { courseId: 1, homeworkId: 2 })).toEqual(value);
    expect(() => parseTronClassResult('prepare', { ...value, canSubmit: true }, { courseId: 1, homeworkId: 2 }))
      .toThrowError('尚未收到可確認的回覆');
  });

  it.each([
    null,
    { status: ['confirmed'], allowsText: true, allowsAttachments: true, maxTotalBytes: 20 },
    { status: 'confirmed', allowsText: 'true', allowsAttachments: true, maxTotalBytes: 20 },
    { status: 'confirmed', allowsText: true, allowsAttachments: true, maxTotalBytes: -1 },
    { status: 'confirmed', allowsText: true, allowsAttachments: true, maxTotalBytes: 1.5 },
    { status: 'unknown', allowsText: true },
  ])('rejects malformed or contradictory rule metadata: %j', rules => {
    expect(() => parseTronClassResult('prepare', { ...preparation, rules }, { courseId: 1, homeworkId: 2 }))
      .toThrowError('尚未收到可確認的回覆');
  });

  it('rejects MIME patterns that the confirmed school contract cannot compare as exact file types', () => {
    const rules = { status: 'confirmed', allowsText: true, allowsAttachments: true, maxTotalBytes: 20 };
    expect(() => parseTronClassResult('prepare', { ...preparation, rules, allowedContentTypes: ['image/*'] }, { courseId: 1, homeworkId: 2 }))
      .toThrowError('尚未收到可確認的回覆');
  });

  it.each([
    { ...history, courseId: 999 }, { ...history, homeworkId: 999 },
    { ...history, state: ['available'] },
    { ...history, entries: [{ ...history.entries[0], state: ['submitted'] }] },
    { ...history, latestId: '999' },
    { ...history, entries: [{ ...history.entries[0], isLatest: false }] },
    { ...history, entries: [{ ...history.entries[0], submission_correct: { instructor_score: 90 } }] },
    { ...history, entries: [{ ...history.entries[0], attachments: [{ name: '報告.pdf', size: 1, key: 'private-key' }] }] },
    { ...history, entries: [{ ...history.entries[0], state: 'teacher-marked' }] },
  ])('rejects wrong-scope, malformed, conflicting or unprojected school history: %j', value => {
    expect(() => parseTronClassResult('prepare', { ...preparation, history: value }, { courseId: 1, homeworkId: 2 }))
      .toThrowError('尚未收到可確認的回覆');
  });

  it.each(['status', 'sync', 'prepare'] as const)(
    'rejects an empty successful response for %s',
    async (action) => {
      vi.stubGlobal(
        'fetch',
        vi.fn(async () => new Response('{}')),
      );
      const client = createTronClassClient({ kind: 'platform', context: 'context' });
      const result = action === 'prepare' ? client.prepare(1, 2, preparation.revision) : client[action]();
      await expect(result).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    },
  );

  it('preserves a server error without reducing it to a successful empty record', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              error: 'TRONCLASS_RECONNECT_REQUIRED',
              message: '請重新連接學校帳號。',
            }),
            { status: 401 },
          ),
      ),
    );
    const client = createTronClassClient({ kind: 'platform', context: 'context' });
    await expect(client.status()).rejects.toEqual(
      new TronClassRequestError('TRONCLASS_RECONNECT_REQUIRED', '請重新連接學校帳號。', 401),
    );
  });

  it('allows only the school TronClass origin in source links', () => {
    expect(safeTronClassHref('https://tronclass.pu.edu.tw/course/123')).toBe(
      'https://tronclass.pu.edu.tw/course/123',
    );
    for (const href of [
      'javascript:alert(1)',
      'https://tronclass.pu.edu.tw.evil.test/course/123',
      'https://user:pass@tronclass.pu.edu.tw/course/123',
      'http://tronclass.pu.edu.tw/course/123',
    ])
      expect(safeTronClassHref(href)).toBeNull();
  });
});

describe('course exam responses', () => {
  const revision = 'a'.repeat(32);
  const exam = { id: 401, courseId: 12, courseName: '資訊管理', title: '期中考', kind: 'exam', opensAt: '2026-11-20T01:00:00.000Z',
    closesAt: '2026-11-20T03:00:00.000Z', window: 'closed', attempted: true, attempts: 1, score: '87.5', scoreStatus: 'available',
    href: 'https://tronclass.pu.edu.tw/course/12/content' };
  const response = (exams: unknown[] = [exam], extra: Record<string, unknown> = {}) =>
    ({ kind: 'course-exams', revision, fetchedAt: '2026-12-06T00:00:00.000Z', courseId: 12, exams, partial: false, ...extra });

  it('accepts a complete exam list for the requested course', () => {
    expect(parseTronClassResult('exams', response(), { courseId: 12, revision })).toEqual(response());
  });

  it.each([
    ['a repeated exam', response([exam, exam])],
    ['a score without the published status', response([{ ...exam, scoreStatus: 'unread' }])],
    ['a published status without a score', response([{ ...exam, score: null }])],
    ['a non-numeric score', response([{ ...exam, score: '<b>100</b>' }])],
    ['a link outside the school origin', response([{ ...exam, href: 'https://example.com/exam' }])],
    ['an unknown window', response([{ ...exam, window: 'maybe' }])],
  ])('rejects %s', (_name, value) => {
    expect(() => parseTronClassResult('exams', value, { courseId: 12, revision })).toThrowError('尚未收到可確認的回覆');
  });

  it.each([
    response([exam], { courseId: 13 }),
    response([{ ...exam, courseId: 13 }]),
  ])('distinguishes a successful foreign course scope from an actual binding conflict', async value => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(value)));
    const client = createTronClassClient({ kind: 'platform', context: 'context-a' });
    await expect(client.exams(12, undefined, revision)).rejects.toMatchObject({
      code: 'TRONCLASS_EXAM_SCOPE_MISMATCH',
    });
  });

  it.each([
    response([exam], { revision: 'b'.repeat(32) }),
    response([exam], { courseId: 13, revision: 'b'.repeat(32) }),
    response([{ ...exam, courseId: 13 }], { revision: 'b'.repeat(32) }),
  ])('prioritizes a different binding revision even when the exam course scope also differs', async value => {
    const fetchMock = vi.fn().mockResolvedValue(Response.json(value));
    vi.stubGlobal('fetch', fetchMock);
    const client = createTronClassClient({ kind: 'platform', context: 'context-a' });
    await expect(client.exams(12, undefined, revision)).rejects.toMatchObject({
      code: 'TRONCLASS_BINDING_CHANGED', status: 409, sourceRevision: revision,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('preserves a server-confirmed HTTP 409 binding conflict', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json({
      error: 'TRONCLASS_BINDING_CHANGED', message: 'TronClass 連線已變更。',
    }, { status: 409 })));
    const client = createTronClassClient({ kind: 'platform', context: 'context-a' });
    await expect(client.exams(12, undefined, revision)).rejects.toMatchObject({
      code: 'TRONCLASS_BINDING_CHANGED', status: 409,
    });
  });
});

it('checks the echoed recovery scope and matches a legacy browser hint before returning the original ID', () => {
  const scope = { courseId: 12, homeworkId: 51, revision: 'a'.repeat(32) };
  const hint = 'operation_fixture_012';
  const reply = { ...scope, schoolId: 'pu', source: 'tronclass', operationId: hint };
  expect(parseTronClassResult('recover-operation', reply, { ...scope, hint })).toBe(hint);
  expect(parseTronClassResult('recover-operation', { ...reply, operationId: null }, scope)).toBeNull();
  for (const changed of [{ ...reply, homeworkId: 52 }, { ...reply, schoolId: 'other' },
    { ...reply, revision: 'c'.repeat(32) }, { ...reply, operationId: 'different_operation' }]) {
    expect(() => parseTronClassResult('recover-operation', changed, { ...scope, hint })).toThrow();
  }
});

describe('course context in Web snapshots', () => {
  const value = {
    revision: 'a'.repeat(32), fetchedAt: '2026-12-04T05:00:00.000Z', partial: false, errors: [],
    courses: [{ id: 12, name: '課程', code: 'C12', teachers: [], semester: null, status: 'ongoing',
      href: 'https://tronclass.pu.edu.tw/course/12/content' }],
    homework: [], announcements: [], materials: [],
  };
  it.each(['student', 'teacher', 'unknown'] as const)('preserves %s course context', courseRole => {
    const response = { ...value, courses: [{ ...value.courses[0], courseRole }] };
    expect(parseTronClassResult('sync', response, {})).toEqual(response);
  });
  it.each([null, 'admin', ['teacher'], { role: 'teacher' }])('rejects invalid course role data', courseRole => {
    expect(() => parseTronClassResult('sync', { ...value,
      courses: [{ ...value.courses[0], courseRole }] }, {})).toThrow();
  });
  it('keeps an older response readable without assigning student identity', () => {
    expect(parseTronClassResult('sync', value, {})).toEqual(value);
    expect(value.courses[0]).not.toHaveProperty('courseRole');
  });
});

describe('TronClass all-course announcement digest', () => {
  const revision = 'a'.repeat(32);
  const item = {
    id: 'course:101:501', courseId: 101, courseName: '程式設計', title: '期中考範圍', content: '第 1 到 5 章。',
    publishedAt: '2026-12-05T02:00:00.000Z', href: 'https://tronclass.pu.edu.tw/course/101/content', source: 'course',
  };
  const activity = {
    ...item, id: 'activity:102:77', courseId: 102, courseName: '資料庫', title: '活動公告', publishedAt: null,
    href: 'https://tronclass.pu.edu.tw/course/102/content#/activity/77', source: 'activity',
  };
  const digest = { kind: 'announcements', revision, fetchedAt: '2026-12-07T00:00:00.000Z',
    announcements: [item, activity], errors: [], partial: false };

  it('requests only the binding revision and returns a detached validated digest', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(digest), { headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetch);
    const result = await createTronClassClient({ kind: 'platform', context: 'context-a' }).announcements(revision);
    expect(result).toEqual(digest);
    const [url, init] = fetch.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe('/api/tronclass');
    expect(JSON.parse(String(init.body))).toEqual({ action: 'announcements', revision });
    expect(new Headers(init.headers).get('X-Campus-Session')).toBe('context-a');
    const parsed = parseTronClassResult('announcements', digest, { revision }) as typeof digest;
    expect(parsed.announcements[0]).not.toBe(item);
  });

  it('keeps partial coverage explicit, including the course-limit note', () => {
    const value = { ...digest, partial: true, errors: [
      { courseId: null, area: 'courses', message: '尚未完整讀取即將開始的課程，請稍後重新整理。' },
      { courseId: null, area: 'announcements', message: '這次整理前 20 門進行中課程的公告；選擇個別課程可讀取該課完整公告。' },
      { courseId: 102, area: 'announcements', message: '資料庫的公告尚未完整讀取，請重新整理。' },
    ] };
    expect(parseTronClassResult('announcements', value, { revision })).toEqual(value);
  });

  it.each([
    ['another shape', { ...digest, kind: 'course-index' }],
    ['a sync snapshot field', { ...digest, homework: [] }],
    ['a missing field', Object.fromEntries(Object.entries(digest).filter(([key]) => key !== 'partial'))],
    ['a non-canonical time', { ...digest, fetchedAt: '2026-12-07T00:00:00Z' }],
    ['an inconsistent partial flag', { ...digest, partial: true }],
    ['a homework error', { ...digest, partial: true, errors: [{ courseId: 101, area: 'homework', message: '未完成' }] }],
    ['a course error with a course', { ...digest, partial: true, errors: [{ courseId: 101, area: 'courses', message: '未完成' }] }],
    ['an extra row field', { ...digest, announcements: [{ ...item, cookies: 'private' }] }],
    ['a foreign link', { ...digest, announcements: [{ ...item, href: 'https://other.test/course/101/content' }] }],
    ['a link to another course', { ...digest, announcements: [{ ...item, href: 'https://tronclass.pu.edu.tw/course/999/content' }] }],
    ['a mismatched source', { ...digest, announcements: [{ ...item, source: 'activity' }] }],
    ['an id from another course', { ...digest, announcements: [{ ...item, id: 'course:999:501' }] }],
    ['an untrimmed body', { ...digest, announcements: [{ ...item, content: 'x'.repeat(1_001) }] }],
    ['an empty title', { ...digest, announcements: [{ ...item, title: ' ' }] }],
    ['a repeated notice', { ...digest, announcements: [item, item] }],
    ['more than ten notices of one course', { ...digest, announcements: Array.from({ length: 11 }, (_, index) => ({
      ...item, id: `course:101:${index + 1}` })) }],
    ['more than sixty notices', { ...digest, announcements: Array.from({ length: 61 }, (_, index) => ({
      ...item, id: `course:${index + 1}:1`, courseId: index + 1, href: `https://tronclass.pu.edu.tw/course/${index + 1}/content` })) }],
  ])('rejects %s', (_case, value) => {
    expect(() => parseTronClassResult('announcements', value, { revision })).toThrowError('尚未收到可確認的回覆');
  });

  it('rejects a digest from another binding as a binding change', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ...digest, revision: 'b'.repeat(32) }))));
    await expect(createTronClassClient({ kind: 'platform', context: 'context' }).announcements(revision))
      .rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED', status: 409 });
  });

  it('does not send a request without a valid binding revision and passes server errors through', async () => {
    const fetch = vi.fn(async () => new Response(JSON.stringify({ error: 'TRONCLASS_RATE_LIMITED', message: '操作過於頻繁' }), { status: 429 }));
    vi.stubGlobal('fetch', fetch);
    const client = createTronClassClient({ kind: 'platform', context: 'context' });
    await expect(client.announcements('not-a-revision')).rejects.toMatchObject({ code: 'TRONCLASS_INVALID_INPUT' });
    expect(fetch).not.toHaveBeenCalled();
    await expect(client.announcements(revision)).rejects.toMatchObject({ code: 'TRONCLASS_RATE_LIMITED', status: 429 });
  });
});
