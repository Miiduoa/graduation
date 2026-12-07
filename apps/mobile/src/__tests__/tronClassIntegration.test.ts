import { NuniError } from '@campus/shared/src/nuni';
import type { NativeTronClassDownloadedFile, NativeTronClassSubmissionDownloadInput } from '../services/tronClassNativeDownload';
import {
  createNativeTronClassClient,
  parseNativeTronClassAnnouncements,
  parseNativeTronClassConnection,
  parseNativeTronClassPreparation,
  parseNativeTronClassPreparationCancellation,
  parseNativeTronClassResult,
  parseNativeTronClassSnapshot,
  nativeTronClassSubmissionDownloadTarget,
  safeTronClassSourceHref,
} from '../services/tronClassIntegration';
import {
  acknowledged,
  availability,
  connection,
  homework,
  operationId,
  preparation,
  revision,
  snapshot,
  stamp,
  submissionHistory,
} from './fixtures/tronClassIntegration';

const scope = { courseId: homework.courseId, homeworkId: homework.id, operationId };
describe('native other-activity snapshot contract', () => {
  const activity = { id: 31, courseId: 10, title: '第一週點名', type: 'attendance' as const,
    href: 'https://tronclass.pu.edu.tw/course/10/content' };

  it('preserves omitted versus known-empty activity data and copies validated descriptive rows', () => {
    expect(parseNativeTronClassSnapshot(snapshot)).not.toHaveProperty('otherActivities');
    expect(parseNativeTronClassSnapshot({ ...snapshot, otherActivities: [] }).otherActivities).toEqual([]);
    const value = parseNativeTronClassSnapshot({ ...snapshot, otherActivities: [activity] });
    expect(value.otherActivities).toEqual([activity]);
    expect(value.otherActivities?.[0]).not.toBe(activity);
  });

  it.each([
    null,
    [{ ...activity, courseId: 99, href: 'https://tronclass.pu.edu.tw/course/99/content' }],
    [{ ...activity, href: 'https://tronclass.pu.edu.tw/course/10/content#/attendance/31' }],
    [{ ...activity, type: 'peer_review' }],
    [{ ...activity, completed: true }],
  ])('rejects malformed or out-of-scope optional activity data: %j', otherActivities => {
    expect(() => parseNativeTronClassSnapshot({ ...snapshot, otherActivities }))
      .toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));
  });

  it('rejects a foreign activity even when that course is present in the returned directory', async () => {
    const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true, upload: jest.fn(),
      request: jest.fn(async () => ({ ...snapshot,
        courses: [...snapshot.courses, { ...snapshot.courses[0], id: 11 }],
        otherActivities: [{ ...activity, courseId: 11, href: 'https://tronclass.pu.edu.tw/course/11/content' }],
      })),
    });
    await expect(client.sync(revision, 10)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });

  it.each(['cancelled', 'owner-changed'] as const)('does not reuse a late activity-bearing snapshot after %s', reason => {
    let live = true;
    let finish!: (value: unknown) => void;
    const controller = new AbortController();
    const request = jest.fn(() => new Promise(resolve => { finish = resolve; }));
    const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => live,
      upload: jest.fn(), request });
    const result = client.sync(revision, 10, controller.signal);
    expect(request).toHaveBeenCalledWith({ action: 'sync', revision, courseId: 10, courseContextVersion: 1 }, controller.signal);
    if (reason === 'cancelled') controller.abort();
    else live = false;
    finish({ ...snapshot, otherActivities: [activity] });
    return expect(result).rejects.toMatchObject({ code: reason === 'cancelled' ? 'REQUEST_CANCELLED' : 'SESSION_CHANGED' });
  });

  it('does not dispatch a snapshot read that was already cancelled', async () => {
    const controller = new AbortController();
    controller.abort();
    const request = jest.fn();
    const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true,
      upload: jest.fn(), request });
    await expect(client.sync(revision, 10, controller.signal)).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
    expect(request).not.toHaveBeenCalled();
  });
});

describe('native server-side submission recovery', () => {
  const reply = { source: 'tronclass', schoolId: 'pu', courseId: homework.courseId,
    homeworkId: homework.id, revision, operationId };
  function fixture(value: unknown = reply) {
    const request = jest.fn(async () => value);
    const upload = jest.fn();
    const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true, request, upload });
    return { client, request, upload };
  }
  it.each([operationId, null])('reads the exact current assignment without requiring a local ID: %s', async recovered => {
    const { client, request, upload } = fixture({ ...reply, operationId: recovered });
    const controller = new AbortController();
    await expect(client.recoverOperation(homework.courseId, homework.id, revision, undefined, controller.signal))
      .resolves.toBe(recovered);
    expect(request).toHaveBeenCalledWith({ action: 'recover-operation', courseId: homework.courseId,
      homeworkId: homework.id, revision }, controller.signal);
    expect(upload).not.toHaveBeenCalled();
  });
  it.each([
    undefined, null, [], {}, { ...reply, source: 'other' }, { ...reply, schoolId: 'other' },
    { ...reply, courseId: 11 }, { ...reply, homeworkId: 21 }, { ...reply, revision: 'b'.repeat(32) },
    { ...reply, operationId: undefined }, { ...reply, operationId: '' },
    { ...reply, operationId: [operationId] }, { ...reply, operationId: 'short' },
  ].map(value => [value]))('rejects an unavailable, malformed, or differently scoped recovery result %#', async value => {
    // Deliberately include an undefined payload; absence is not a successful miss.
    const request = jest.fn(async () => value);
    const checked = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true, request, upload: jest.fn() });
    await expect(checked.recoverOperation(homework.courseId, homework.id, revision))
      .rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
  it('does not substitute another operation for an explicit recovery hint', async () => {
    const { client, request } = fixture();
    await expect(client.recoverOperation(homework.courseId, homework.id, revision, operationId)).resolves.toBe(operationId);
    expect(request).toHaveBeenLastCalledWith({ action: 'recover-operation', courseId: homework.courseId,
      homeworkId: homework.id, revision, hint: operationId });
    request.mockResolvedValueOnce({ ...reply, operationId: '22222222-2222-4222-8222-222222222222' });
    await expect(client.recoverOperation(homework.courseId, homework.id, revision, operationId))
      .rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    request.mockResolvedValueOnce({ ...reply, operationId: null });
    await expect(client.recoverOperation(homework.courseId, homework.id, revision, operationId)).resolves.toBeNull();
  });
  it.each([
    [0, 20, revision, undefined], [10, -1, revision, undefined],
    [10, 20, 'invalid', undefined], [10, 20, revision, 'invalid'],
  ] as const)('rejects invalid recovery selectors before transport %#', async (course, task, binding, hint) => {
    const { client, request } = fixture();
    await expect(client.recoverOperation(course, task, binding, hint))
      .rejects.toMatchObject({ code: 'TRONCLASS_INVALID_INPUT' });
    expect(request).not.toHaveBeenCalled();
  });
  it.each(['cancelled', 'owner-changed'] as const)('ignores a late server lookup after %s', async reason => {
    let current = true;
    let finish!: (value: unknown) => void;
    const request = jest.fn(() => new Promise(resolve => { finish = resolve; }));
    const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => current, request, upload: jest.fn() });
    const controller = new AbortController();
    const lookup = client.recoverOperation(homework.courseId, homework.id, revision, undefined, controller.signal);
    const rejected = expect(lookup).rejects.toMatchObject({ code: reason === 'cancelled' ? 'REQUEST_CANCELLED' : 'SESSION_CHANGED' });
    if (reason === 'cancelled') controller.abort();
    else current = false;
    finish(reply);
    await rejected;
  });
});

describe('native course grades contract', () => {
  const target = { courseId: homework.courseId, revision };
  const grades = { source: 'tronclass', schoolId: 'pu', ...target, fetchedAt: stamp,
    totalScore: { state: 'published', score: 0 }, rawScore: { state: 'unpublished', score: null } };
  it('preserves a published zero and an independently unpublished original score', async () => {
    const request = jest.fn(async () => grades);
    const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true, request, upload: jest.fn() });
    const controller = new AbortController();
    await expect(client.courseGrades(target, controller.signal)).resolves.toEqual(grades);
    expect(request).toHaveBeenCalledWith({ action: 'course-grades', ...target }, controller.signal);
  });
  it.each([
    { ...grades, courseId: 999 }, { ...grades, revision: 'invalid' },
    { ...grades, revision: undefined }, { ...grades, schoolId: 'other', revision: 'b'.repeat(32) },
    { ...grades, rawScore: { state: 'unpublished', score: 99 } },
    { ...grades, totalScore: { state: 'published', score: null } },
    { ...grades, students: [{ score: 99 }] },
  ])('rejects a differently scoped or private grade payload %#', async value => {
    const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true,
      request: async () => value, upload: jest.fn() });
    await expect(client.courseGrades(target)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  });
  it.each([target.courseId, 999])('treats a valid replacement binding as a conflict even for course %s', async courseId => {
    const request = jest.fn(async () => ({ ...grades, courseId, revision: 'b'.repeat(32) }));
    const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true,
      request, upload: jest.fn() });
    await expect(client.courseGrades(target)).rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED', status: 409 });
    expect(request).toHaveBeenCalledTimes(1);
  });
  it('captures the requested course and binding before transport awaits credentials', async () => {
    let finish!: (value: unknown) => void;
    const request = jest.fn(() => new Promise(resolve => { finish = resolve; }));
    const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true, request, upload: jest.fn() });
    const mutable = { ...target };
    const read = client.courseGrades(mutable);
    mutable.courseId = 999;
    mutable.revision = 'b'.repeat(32);
    finish(grades);
    await expect(read).resolves.toEqual(grades);
    expect(request).toHaveBeenCalledWith({ action: 'course-grades', ...target });
  });
  it('does not accept caller-provided student selectors or source URLs', async () => {
    const request = jest.fn();
    const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true, request, upload: jest.fn() });
    for (const input of [{ ...target, userId: 99 }, { ...target, url: 'https://school.invalid/grades' }]) {
      await expect(client.courseGrades(input)).rejects.toMatchObject({ code: 'TRONCLASS_INVALID_INPUT' });
    }
    expect(request).not.toHaveBeenCalled();
  });
});

it.each(['student', 'teacher', 'unknown'] as const)('preserves %s course context without adding authority', courseRole => {
  const value = { ...snapshot, courses: snapshot.courses.map(course => ({ ...course, courseRole })) };
  expect(parseNativeTronClassSnapshot(value).courses[0].courseRole).toBe(courseRole);
});
it.each([null, 'admin', ['teacher'], { role: 'teacher' }])('rejects invalid course context at the native snapshot boundary', courseRole => {
  expect(() => parseNativeTronClassSnapshot({ ...snapshot,
    courses: snapshot.courses.map(course => ({ ...course, courseRole })) })).toThrow('INVALID_RESPONSE');
});
it('accepts an older snapshot without inventing a student role', () => {
  const course = { ...snapshot.courses[0] };
  delete course.courseRole;
  expect(parseNativeTronClassSnapshot({ ...snapshot, courses: [course] }).courses[0]).not.toHaveProperty('courseRole');
});
it('does not dispatch an already cancelled native connection', async () => {
  const request = jest.fn();
  const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true, request, upload: jest.fn() });
  const controller = new AbortController();
  controller.abort();
  await expect(client.connect('student', 'synthetic-password', null, controller.signal))
    .rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
  expect(request).not.toHaveBeenCalled();
});

it('passes native connection cancellation to transport and rejects a late success', async () => {
  let finish!: (value: unknown) => void;
  const pending = new Promise(resolve => { finish = resolve; });
  const request = jest.fn(() => pending);
  const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true, request, upload: jest.fn() });
  const controller = new AbortController();
  const result = client.connect('student', 'synthetic-password', null, controller.signal);
  const rejected = expect(result).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
  expect(request).toHaveBeenCalledWith({ action: 'connect', schoolId: 'pu', account: 'student',
    password: 'synthetic-password', expectedRevision: null }, controller.signal);
  controller.abort();
  finish(connection);
  await rejected;
});

it('keeps availability separate from nuni write permission and accepts older preparations without it', () => {
  expect(parseNativeTronClassPreparation({ ...preparation, availability }, scope))
    .toMatchObject({ availability, canSubmit: false });
  expect(parseNativeTronClassPreparation(preparation, scope)).not.toHaveProperty('availability');
});
it.each([
  { ...availability, courseId: 999 }, { ...availability, homeworkId: 999 },
  { ...availability, revision: 'b'.repeat(32) }, { ...availability, state: ['available'] },
  { ...availability, ordinary: { state: 'open', kind: 'first', remainingAttempts: 0 } },
  { ...availability, draft: { state: 'available', submissionId: '32', count: 2 } },
  { ...availability, upload_url: 'private-source-value' },
])('rejects malformed or crossed availability at the native preparation boundary', value => {
  expect(() => parseNativeTronClassPreparation({ ...preparation, availability: value }, scope)).toThrow('INVALID_RESPONSE');
});
it('loads an independently typed course picker using the same verified native identity', async () => {
  const index = { kind: 'course-index', revision, fetchedAt: stamp,
    courses: snapshot.courses.map(course => ({ ...course, href: `https://tronclass.pu.edu.tw/course/${course.id}/content` })),
    errors: [], partial: false };
  const request = jest.fn(async () => index);
  const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true, request, upload: jest.fn() });
  expect(await client.courses(revision)).toEqual(index);
  expect(request).toHaveBeenCalledWith({ action: 'courses', revision, courseContextVersion: 1 });
  await expect(client.courses('b'.repeat(32))).rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED' });
  request.mockResolvedValueOnce({ ...index, kind: 'snapshot' });
  await expect(client.courses(revision)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});

it('does not return course choices after the native owner changes during the read', async () => {
  let current = true;
  const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => current,
    request: async () => { current = false; return { kind: 'course-index', revision, fetchedAt: stamp, courses: [], errors: [], partial: false }; },
    upload: jest.fn() });
  await expect(client.courses(revision)).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
});

it('parses partial school observations without changing an unknown submission into false', () => {
  const parsed = parseNativeTronClassSnapshot({
    ...snapshot,
    partial: true,
    errors: [{ courseId: 10, area: 'materials', message: '暫時無法讀取教材。' }],
  });
  expect(parsed.partial).toBe(true);
  expect(parsed.homework[0].submitted).toBeNull();
});
it('rejects a JSON array error area instead of assigning it a partial-result category', () => {
  expect(() => parseNativeTronClassSnapshot({ ...snapshot, partial: true,
    errors: [{ courseId: 10, area: ['homework'], message: '暫時無法讀取作業。' }],
  })).toThrow('INVALID_RESPONSE');
});
it.each([
  ['submissionType', ['individual']],
  ['mode', ['normal']],
])('rejects a JSON array details %s at the preparation boundary', (field, value) => {
  const details = { status: 'available', fetchedAt: stamp, submissionType: 'individual', mode: 'normal',
    opensAt: null, deadline: stamp, isInProgress: true, isClosed: false,
    attempts: { unlimited: false, limit: 1, used: 0, remaining: 1 }, resubmissionOpen: false, retractAllowed: false };
  expect(() => parseNativeTronClassPreparation({ ...preparation, details: { ...details, [String(field)]: value } }, scope))
    .toThrow('INVALID_RESPONSE');
});
it('refuses coursework outside the returned course set and duplicate assignments', () => {
  expect(() =>
    parseNativeTronClassSnapshot({ ...snapshot, homework: [{ ...homework, courseId: 99 }] }),
  ).toThrow('INVALID_RESPONSE');
  expect(() =>
    parseNativeTronClassSnapshot({ ...snapshot, homework: [homework, homework] }),
  ).toThrow('INVALID_RESPONSE');
});
it.each(['announcements', 'materials'] as const)(
  'rejects %s from a course absent from the native snapshot course set',
  (area) => {
    const foreignAnnouncement = {
      id: 'notice-99', courseId: 99, courseName: '其他課程', title: '私人公告',
      content: 'private fixture', publishedAt: stamp, href: 'https://tronclass.pu.edu.tw',
      source: 'course',
    };
    const foreignMaterial = {
      id: 'material-99', courseId: 99, courseName: '其他課程', title: '私人教材',
      type: 'file', href: 'https://tronclass.pu.edu.tw', files: [],
    };
    const item = area === 'announcements' ? foreignAnnouncement : foreignMaterial;
    expect(() => parseNativeTronClassSnapshot({ ...snapshot, [area]: [item] }))
      .toThrow('INVALID_RESPONSE');
  },
);
it('accepts only in-scope or explicitly school-wide supplemental items in a partial snapshot', () => {
  const announcement = {
    id: 'notice-10', courseId: 10, courseName: '程式設計', title: '課堂公告',
    content: 'fixture content', publishedAt: stamp, href: 'https://tronclass.pu.edu.tw',
    source: 'course',
  };
  const material = {
    id: 'campus-file', courseId: null, courseName: '', title: '校園共用資料',
    type: 'file', href: 'https://tronclass.pu.edu.tw', files: [],
  };
  const partial = { ...snapshot, partial: true,
    announcements: [announcement], materials: [material],
    errors: [{ courseId: 99, area: 'materials' as const, message: '其他課程無法同步。' }],
  };
  expect(parseNativeTronClassSnapshot(partial)).toEqual(partial);
});

it.each(['raw-school-id', 'A'.repeat(64), true])(
  'rejects an invalid verified identity fingerprint: %s',
  (studentKey) => {
    expect(() => parseNativeTronClassConnection({ ...connection, studentKey })).toThrow(
      'INVALID_RESPONSE',
    );
  },
);
it('accepts legacy responses without a recovery fingerprint but never an expired fingerprint', () => {
  expect(
    parseNativeTronClassConnection({ ...connection, studentKey: undefined }).studentKey,
  ).toBeUndefined();
  expect(() => parseNativeTronClassConnection({ ...connection, connected: false })).toThrow(
    'INVALID_RESPONSE',
  );
});
it('enforces target IDs, known rules and trustworthy receipt times at the response boundary', () => {
  expect(() => parseNativeTronClassPreparation({ ...preparation, homeworkId: 99 }, scope)).toThrow(
    'INVALID_RESPONSE',
  );
  expect(() =>
    parseNativeTronClassPreparation(
      { ...preparation, canSubmit: true, rules: { status: 'unknown' } },
      scope,
    ),
  ).toThrow('INVALID_RESPONSE');
  expect(() =>
    parseNativeTronClassPreparation(
      {
        ...preparation,
        receipt: {
          id: '1',
          courseId: 10,
          homeworkId: 20,
          status: 'submitted',
          createdAt: stamp,
          content: '',
          attachments: [],
          source: 'tronclass',
        },
      },
      scope,
    ),
  ).toThrow('INVALID_RESPONSE');
});
it('accepts acknowledged readback without inventing a submittedAt', () => {
  const result = parseNativeTronClassResult(acknowledged(), scope);
  expect(result.status).toBe('confirmed');
  expect(JSON.stringify(result)).not.toContain('submittedAt');
});
it('preserves a legitimate unknown result for read-only reconciliation', () => {
  const result = { status: 'unknown', operationId, receipt: null };
  expect(parseNativeTronClassResult(result, scope)).toEqual(result);
});
it.each([
  ['unknown JSON array', ['unknown']],
  ['submitted JSON array', ['submitted']],
  ['nested JSON array', [['unknown']]],
  ['boxed status string', Object('unknown')],
  ['null', null],
  ['boolean', true],
  ['number', 0],
])('rejects %s instead of coercing it into a completed result', (_label, status) => {
  expect(() => parseNativeTronClassResult({ status, operationId, receipt: null }, scope)).toThrow(
    'INVALID_RESPONSE',
  );
});
it('does not invoke a status object string converter', () => {
  const toString = jest.fn(() => 'unknown');
  expect(() =>
    parseNativeTronClassResult({ status: { toString }, operationId, receipt: null }, scope),
  ).toThrow('INVALID_RESPONSE');
  expect(toString).not.toHaveBeenCalled();
});
it.each(['unknown', 'submitted'])('rejects a JSON array %s response before submit or reconcile reaches the UI', async status => {
  const client = createNativeTronClassClient({
    owner: 'platform:fixture',
    isCurrent: () => true,
    request: jest.fn(async () => ({ status: [status], operationId, receipt: null })),
    upload: jest.fn(),
  });
  await expect(client.submit({ ...scope, revision, content: 'fixture text', attachments: [], confirmed: true }))
    .rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  await expect(client.reconcile({ ...scope, revision })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
});
it('rejects a different operation or homework and never accepts a history entry as a new receipt', () => {
  expect(() =>
    parseNativeTronClassResult(acknowledged('22222222-2222-4222-8222-222222222222'), scope),
  ).toThrow('INVALID_RESPONSE');
  expect(() =>
    parseNativeTronClassResult(
      { ...acknowledged(), confirmation: { ...acknowledged().confirmation, homeworkId: 21 } },
      scope,
    ),
  ).toThrow('INVALID_RESPONSE');
  expect(() =>
    parseNativeTronClassResult(
      {
        status: 'submitted',
        operationId,
        receipt: { id: '30', state: 'submitted', createdAt: stamp },
      },
      scope,
    ),
  ).toThrow('INVALID_RESPONSE');
  expect(() =>
    parseNativeTronClassResult(
      { status: 'unknown', operationId, receipt: { source: 'tronclass' } },
      scope,
    ),
  ).toThrow('INVALID_RESPONSE');
});
it('accepts a scoped legacy verified timestamp receipt', () => {
  const receipt = {
    id: '40',
    courseId: 10,
    homeworkId: 20,
    status: 'submitted',
    submittedAt: stamp,
    content: '',
    attachments: [],
    source: 'tronclass',
  };
  expect(
    parseNativeTronClassResult({ status: 'submitted', operationId, receipt }, scope).status,
  ).toBe('submitted');
});
it('refuses stale owner results both before and after transport', async () => {
  let current = false;
  const request = jest.fn(async () => {
    current = false;
    return connection;
  });
  const client = createNativeTronClassClient({
    owner: 'platform:a',
    isCurrent: () => current,
    request,
    upload: jest.fn(),
  });
  await expect(client.status()).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  expect(request).not.toHaveBeenCalled();
  current = true;
  await expect(client.status()).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  expect(request).toHaveBeenCalledTimes(1);
});
it.each(['group-unsupported', 'group-available'] as const)('reads group homework from a server returning %s without changing submission capability', async (state) => {
  const history = { ...submissionHistory, state, latestId: null, entries: [] };
  const request = jest.fn().mockResolvedValue({ ...preparation, canSubmit: false, history });
  const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true, request, upload: jest.fn() });
  await expect(client.prepare(10, 20, revision)).resolves.toMatchObject({ canSubmit: false, history });
  expect(request).toHaveBeenCalledWith({ action: 'prepare', courseId: 10, homeworkId: 20, revision });
});

it('checks the binding revision on both sync and fresh preparation', async () => {
  const client = createNativeTronClassClient({
    owner: 'platform:a',
    isCurrent: () => true,
    request: jest.fn(async (input) => (input.action === 'sync' ? snapshot : preparation)),
    upload: jest.fn(),
  });
  await expect(client.sync('b'.repeat(32))).rejects.toMatchObject({
    code: 'TRONCLASS_BINDING_CHANGED',
  });
  await expect(client.prepare(10, 20, 'b'.repeat(32))).rejects.toMatchObject({
    code: 'TRONCLASS_BINDING_CHANGED',
  });
  await expect(client.prepare(10, 20, revision)).resolves.toEqual(preparation);
});
it('sends the selected binding revision before native preparation and both sync scopes', async () => {
  let activeRevision = revision;
  const readSchool = jest.fn((action: string) => action === 'prepare' ? preparation : snapshot);
  const request = jest.fn(async (input: Record<string, unknown>) => {
    if (input.revision !== activeRevision) throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
    return readSchool(String(input.action));
  });
  const client = createNativeTronClassClient({
    owner: 'platform:a', isCurrent: () => true, request, upload: jest.fn(),
  });
  await expect(client.prepare(10, 20, revision)).resolves.toEqual(preparation);
  await expect(client.sync(revision, 10)).resolves.toEqual(snapshot);
  await expect(client.sync(revision)).resolves.toEqual(snapshot);
  expect(request.mock.calls.map(([input]) => input)).toEqual([
    { action: 'prepare', courseId: 10, homeworkId: 20, revision },
    { action: 'sync', courseId: 10, revision, courseContextVersion: 1 },
    { action: 'sync', revision, courseContextVersion: 1 },
  ]);

  readSchool.mockClear();
  activeRevision = 'b'.repeat(32);
  await expect(client.prepare(10, 20, revision)).rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED' });
  await expect(client.sync(revision, 10)).rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED' });
  await expect(client.sync(revision)).rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED' });
  expect(readSchool).not.toHaveBeenCalled();
});
it('checks uploaded file ID, exact bytes metadata and SHA256 before submit can reference it', async () => {
  const upload = jest.fn(async () => ({
    status: 'uploaded',
    fileId: operationId,
    name: 'a.pdf',
    size: 3,
    contentType: 'application/pdf',
    sha256: 'd'.repeat(64),
  }));
  const client = createNativeTronClassClient({
    owner: 'platform:a',
    isCurrent: () => true,
    request: jest.fn(),
    upload,
  });
  const target = { ...scope, revision, fileId: operationId, name: 'a.pdf' };
  await expect(
    client.upload(target, new Uint8Array([1, 2, 3]), 'application/pdf', 'e'.repeat(64)),
  ).rejects.toBeInstanceOf(NuniError);
  await expect(
    client.upload(target, new Uint8Array([1, 2, 3]), 'application/pdf', 'd'.repeat(64)),
  ).resolves.toMatchObject({ fileId: operationId });
});
it.each([
  'http://tronclass.pu.edu.tw/course/10',
  'https://tronclass.pu.edu.tw.evil.test',
  'https://user:password@tronclass.pu.edu.tw',
  'javascript:alert(1)',
  '//evil.test',
])('never opens unsafe source URL %s', (url) => {
  expect(safeTronClassSourceHref(url)).toBeNull();
});

it('selects a download only from the current personal history, never a caller-provided resource URL', () => {
  const prepared = parseNativeTronClassPreparation({ ...preparation, history: submissionHistory }, scope);
  const entry = prepared.history!.entries[0];
  const file = entry.attachments[0];
  expect(nativeTronClassSubmissionDownloadTarget(prepared, entry, file, revision)).toEqual({
    courseId: 10, homeworkId: 20, submissionId: '30', uploadId: 50, revision,
  });
  expect(nativeTronClassSubmissionDownloadTarget(prepared, entry, file, 'b'.repeat(32))).toBeNull();
  expect(nativeTronClassSubmissionDownloadTarget(prepared, { ...entry }, file, revision)).toBeNull();
  expect(nativeTronClassSubmissionDownloadTarget(prepared, entry, { ...file }, revision)).toBeNull();
  expect(nativeTronClassSubmissionDownloadTarget({ ...prepared, history: undefined }, entry, file, revision)).toBeNull();
  const withoutDownload = { ...file, download: undefined };
  const withoutEntry = { ...entry, attachments: [withoutDownload] };
  const withoutPrepared = { ...prepared, history: { ...submissionHistory, entries: [withoutEntry] } };
  expect(nativeTronClassSubmissionDownloadTarget(withoutPrepared, withoutEntry, withoutDownload, revision)).toBeNull();
  expect(() => parseNativeTronClassPreparation({ ...prepared, history: {
    ...submissionHistory, entries: [{ ...entry, attachments: [{ ...file, download: { uploadId: 50, url: 'https://example.test/private' } }] }],
  } }, scope)).toThrow('INVALID_RESPONSE');
});

it('exposes no history download capability when the native transport is unavailable', () => {
  const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true,
    request: jest.fn(), upload: jest.fn() });
  expect(client.downloadSubmissionAttachment).toBeUndefined();
});

it('freezes the history selector and rejects cancellation, extra routing fields, and a late previous-owner result', async () => {
  let current = true;
  let finish: (value: NativeTronClassDownloadedFile) => void = () => undefined;
  const download = jest.fn((_input: NativeTronClassSubmissionDownloadInput, _signal?: AbortSignal) =>
    new Promise<NativeTronClassDownloadedFile>((resolve) => { finish = resolve; }));
  const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => current,
    request: jest.fn(), upload: jest.fn(), downloadSubmissionAttachment: download });
  const target = { courseId: 10, homeworkId: 20, submissionId: '30', uploadId: 50, revision };
  const controller = new AbortController();
  controller.abort();
  await expect(client.downloadSubmissionAttachment!(target, controller.signal)).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  await expect(client.downloadSubmissionAttachment!({ ...target, url: 'https://example.test' } as typeof target))
    .rejects.toMatchObject({ code: 'TRONCLASS_INVALID_INPUT' });
  expect(download).not.toHaveBeenCalled();
  const pending = client.downloadSubmissionAttachment!(target);
  target.uploadId = 99;
  expect(download.mock.calls[0][0]).toEqual({ ...target, uploadId: 50 });
  current = false;
  finish({ bytes: new Uint8Array([1]), filename: '先前答案.pdf', contentType: 'application/pdf' });
  await expect(pending).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
});

describe('preparation cancellation', () => {
  const cancelled = { status: 'cancelled', ...scope };

  it.each(['cancelled', 'unknown'])('accepts only the scoped %s cancellation outcome', (status) => {
    expect(parseNativeTronClassPreparationCancellation({ ...cancelled, status }, scope))
      .toEqual({ ...cancelled, status });
  });

  it.each([
    { status: ['cancelled'] },
    { status: 'submitted' },
    { operationId: '22222222-2222-4222-8222-222222222222' },
    { courseId: 11 },
    { homeworkId: 21 },
    { homeworkId: undefined },
    { receipt: null },
    { revision },
  ])('rejects a mismatched or non-cancellation reply: %j', (change) => {
    expect(() => parseNativeTronClassPreparationCancellation({ ...cancelled, ...change }, scope))
      .toThrow('INVALID_RESPONSE');
  });

  it('freezes the exact target before waiting and never submits while cancelling', async () => {
    let finish: (value: unknown) => void = () => undefined;
    const request = jest.fn((_input: Record<string, unknown>) => new Promise(resolve => { finish = resolve; }));
    const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true,
      request, upload: jest.fn() });
    const target = { ...scope, revision };
    const pending = client.cancelPreparation(target);
    target.operationId = '22222222-2222-4222-8222-222222222222';
    target.courseId = 99;
    target.revision = 'b'.repeat(32);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith({ action: 'cancel-preparation', ...scope, revision });
    finish(cancelled);
    await expect(pending).resolves.toEqual(cancelled);
  });

  it.each([
    { url: 'https://example.test' },
    { confirmed: true },
    { courseId: 0 },
    { homeworkId: '20' },
    { revision: 'wrong' },
    { operationId: 'short' },
  ])('rejects invalid cancellation input before transport: %j', async (change) => {
    const request = jest.fn();
    const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true,
      request, upload: jest.fn() });
    await expect(client.cancelPreparation({ ...scope, revision, ...change } as Parameters<typeof client.cancelPreparation>[0]))
      .rejects.toMatchObject({ code: 'TRONCLASS_INVALID_INPUT' });
    expect(request).not.toHaveBeenCalled();
  });

  it('rejects stale owners before dispatch and after a cancellation response', async () => {
    let current = false;
    const request = jest.fn(async () => {
      current = false;
      return cancelled;
    });
    const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => current,
      request, upload: jest.fn() });
    await expect(client.cancelPreparation({ ...scope, revision })).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
    expect(request).not.toHaveBeenCalled();
    current = true;
    await expect(client.cancelPreparation({ ...scope, revision })).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
    expect(request).toHaveBeenCalledTimes(1);
  });
});

it('reads course exams read-only and refuses another course, binding or an unexpected field', async () => {
  const row = { id: 501, courseId: 10, courseName: '程式設計', title: '期中測驗', kind: 'exam', opensAt: null,
    closesAt: null, window: 'open', attempted: true, attempts: 1, score: '86', scoreStatus: 'available',
    href: 'https://tronclass.pu.edu.tw/course/10/content' };
  const reply = { kind: 'course-exams', revision, courseId: 10, fetchedAt: '2026-11-18T09:00:00.000Z',
    partial: false, exams: [row] };
  const request = jest.fn(async () => reply as unknown);
  const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => true, request, upload: jest.fn() });
  await expect(client.exams(revision, 10)).resolves.toMatchObject({ courseId: 10, exams: [{ id: 501, score: '86' }] });
  expect(request.mock.calls[0][0]).toEqual({ action: 'exams', courseId: 10, revision });
  for (const bad of [
    { ...reply, courseId: 11 },
    { ...reply, exams: [{ ...row, courseId: 11 }] },
  ]) {
    request.mockResolvedValueOnce(bad);
    await expect(client.exams(revision, 10)).rejects.toMatchObject({ code: 'TRONCLASS_EXAM_SCOPE_MISMATCH' });
  }
  // A simultaneous course mismatch must not downgrade a binding conflict
  // to a local exam error and leave the old account's other views visible.
  for (const bad of [
    { ...reply, revision: 'b'.repeat(32) },
    { ...reply, courseId: 11, revision: 'b'.repeat(32) },
    { ...reply, exams: [{ ...row, courseId: 11 }], revision: 'b'.repeat(32) },
  ]) {
    request.mockClear();
    request.mockResolvedValueOnce(bad);
    await expect(client.exams(revision, 10)).rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED' });
    expect(request).toHaveBeenCalledTimes(1);
  }
  request.mockRejectedValueOnce(new NuniError(409, 'TRONCLASS_BINDING_CHANGED'));
  await expect(client.exams(revision, 10)).rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED' });
  for (const bad of [
    { ...reply, exams: [{ ...row, answers: ['A'] }] },
    { ...reply, exams: [{ ...row, scoreStatus: 'unpublished' }] },
  ]) {
    request.mockResolvedValueOnce(bad);
    await expect(client.exams(revision, 10)).rejects.toBeInstanceOf(NuniError);
  }
  await expect(client.exams('not-a-revision', 10)).rejects.toMatchObject({ code: 'TRONCLASS_INVALID_INPUT' });
});

describe('all-course announcement digest', () => {
  const row = (id: number, patch: Record<string, unknown> = {}) => ({
    id: `course:10:${id}`, courseId: 10, courseName: '程式設計', title: `公告 ${id}`, content: '下週改在 B 教室上課。',
    publishedAt: stamp, href: `https://tronclass.pu.edu.tw/course/10/content#/activity/${id}`, source: 'activity', ...patch,
  });
  const digest = (patch: Record<string, unknown> = {}) => ({
    kind: 'announcements', revision, fetchedAt: stamp, announcements: [row(1), row(2, { source: 'course',
      href: 'https://tronclass.pu.edu.tw/course/10/content', publishedAt: null })],
    errors: [{ courseId: 11, area: 'announcements', message: '這門課的公告暫時無法讀取。' }], partial: true, ...patch,
  });
  const clientFor = (value: unknown, current = () => true) => {
    const request = jest.fn(async () => value);
    return { request, client: createNativeTronClassClient({ owner: 'platform:a', isCurrent: current, request, upload: jest.fn() }) };
  };

  it('reads the digest for the selected binding with its own action', async () => {
    const { client, request } = clientFor(digest());
    await expect(client.announcements(revision)).resolves.toEqual(digest());
    expect(request).toHaveBeenCalledWith({ action: 'announcements', revision });
  });

  it('accepts an empty, complete digest and 60 rows of 5,000 characters', () => {
    expect(parseNativeTronClassAnnouncements(digest({ announcements: [], errors: [], partial: false })).announcements).toEqual([]);
    const rows = Array.from({ length: 60 }, (_, index) => row(index + 1, { content: 'x'.repeat(5000) }));
    expect(parseNativeTronClassAnnouncements(digest({ announcements: rows })).announcements).toHaveLength(60);
  });

  it('rejects input and a digest of another binding before or after transport', async () => {
    const { client, request } = clientFor(digest());
    await expect(client.announcements('not-a-revision')).rejects.toMatchObject({ code: 'TRONCLASS_INVALID_INPUT' });
    expect(request).not.toHaveBeenCalled();
    await expect(client.announcements('b'.repeat(32))).rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED' });
  });

  it('discards a digest that arrives after the owner changed', async () => {
    let current = true;
    const request = jest.fn(async () => { current = false; return digest(); });
    const client = createNativeTronClassClient({ owner: 'platform:a', isCurrent: () => current, request, upload: jest.fn() });
    await expect(client.announcements(revision)).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  });

  it('does not accept a sync snapshot or a course index as a digest', async () => {
    for (const value of [snapshot, { ...snapshot, kind: 'announcements' },
      { kind: 'course-index', revision, fetchedAt: stamp, courses: [], errors: [], partial: false }]) {
      const { client } = clientFor(value);
      await expect(client.announcements(revision)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    }
  });

  it.each([
    ['another kind', { kind: 'snapshot' }],
    ['an extra field', { cookies: 'school-session' }],
    ['a malformed revision', { revision: 'rev-1' }],
    ['a non-ISO fetch time', { fetchedAt: '2026/11/18 10:00' }],
    ['a missing partial flag', { partial: undefined }],
    ['more than 60 rows', { announcements: Array.from({ length: 61 }, (_, index) => row(index + 1)) }],
    ['duplicate ids', { announcements: [row(1), row(1)] }],
    ['content over 5,000 characters', { announcements: [row(1, { content: 'x'.repeat(5001) })] }],
    ['an extra row field', { announcements: [row(1, { raw: {} })] }],
    ['a missing course', { announcements: [row(1, { courseId: null })] }],
    ['an empty title', { announcements: [row(1, { title: '  ' })] }],
    ['an unknown source', { announcements: [row(1, { source: 'mail' })] }],
    ['a non-ISO publish time', { announcements: [row(1, { publishedAt: '昨天' })] }],
    ['a link outside TronClass', { announcements: [row(1, { href: 'https://example.com/course/10/content' })] }],
    ['a link into another course', { announcements: [row(1, { href: 'https://tronclass.pu.edu.tw/course/11/content' })] }],
    ['a homework error area', { errors: [{ courseId: 10, area: 'homework', message: 'failed' }] }],
    ['an empty error message', { errors: [{ courseId: null, area: 'courses', message: '' }] }],
  ])('rejects %s', (_label, patch) => {
    expect(() => parseNativeTronClassAnnouncements(digest(patch))).toThrow('INVALID_RESPONSE');
  });

  it('returns a copy without unexpected prototypes or references to the response', () => {
    const value = digest();
    const parsed = parseNativeTronClassAnnouncements(value);
    expect(parsed).toEqual(value);
    expect(parsed.announcements[0]).not.toBe(value.announcements[0]);
  });
});
