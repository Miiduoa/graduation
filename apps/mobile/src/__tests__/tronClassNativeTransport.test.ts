import { nuniBffFilePut, nuniBffRequest, startNativeCampusLogin } from '../services/nuniClient';
import type { TronClassAttendanceCheckInInput, TronClassAttendanceSnapshot } from '@campus/shared/src/tronClassAttendance';
import type { TronClassCourseExams } from '@campus/shared/src/tronClassCourseExams';
import { createNativeTronClassClient } from '../services/tronClassIntegration';
import {
  nativeTronClassFirebaseRequest,
  nativeTronClassFirebaseSubmissionDownload,
  tronClassUploadQuery,
} from '../services/tronClassNativeTransport';
import { requestNativeTronClassSubmissionDownload } from '../services/tronClassNativeDownload';
import { operationId, revision } from './fixtures/tronClassIntegration';

const handle = `ps_${'a'.repeat(43)}`;
const originalFetch = global.fetch;
const mockGetIdToken = jest.fn();
let mockUser: { uid: string; getIdToken: typeof mockGetIdToken } | null;
jest.mock('../firebase', () => ({ getAuthInstance: () => ({ currentUser: mockUser }) }));
let mockExpoFetch: jest.Mock | undefined;
jest.mock('expo/fetch', () => ({
  get fetch() {
    return mockExpoFetch;
  },
}));
jest.mock('../services/tronClassNativeDownload', () => ({
  ...jest.requireActual('../services/tronClassNativeDownload'),
  requestNativeTronClassSubmissionDownload: jest.fn(),
}));
const submissionInput = { courseId: 10, homeworkId: 20, submissionId: '30', uploadId: 40, revision };
const downloadMock = jest.mocked(requestNativeTronClassSubmissionDownload);
beforeEach(() => {
  mockUser = { uid: 'school-a', getIdToken: mockGetIdToken };
  mockGetIdToken.mockReset().mockResolvedValue('fresh-token');
  downloadMock.mockReset().mockResolvedValue({ bytes: new Uint8Array([1]), filename: 'answer.pdf', contentType: 'application/pdf' });
  mockExpoFetch = jest.fn();
});
afterEach(() => {
  global.fetch = originalFetch;
});

it('uses POST at the fixed TronClass BFF with Platform authorization, without a browser cookie or legacy TC bridge', async () => {
  const fetchMock = jest.fn(async () => ({ ok: true, text: async () => '{}' }));
  global.fetch = fetchMock as unknown as typeof fetch;
  await nuniBffRequest('tronclass', handle, { action: 'status' });
  expect(fetchMock).toHaveBeenCalledWith(
    'https://nuni.tw/api/tronclass',
    expect.objectContaining({
      method: 'POST',
      redirect: 'error',
      cache: 'no-store',
      body: '{"action":"status"}',
      headers: expect.objectContaining({ Authorization: `Platform ${handle}` }),
    }),
  );
  await expect(nuniBffRequest('tronclass', handle)).rejects.toMatchObject({
    code: 'INVALID_REQUEST',
  });
});
it.each(['platform', 'firebase'] as const)('negotiates group history with an optional HTTP header and reads exams through %s', async (owner) => {
  const fetchMock = jest.fn(async (_url: string, _init: RequestInit) => ({ ok: true, text: async () => '{}' }));
  global.fetch = fetchMock as unknown as typeof fetch;
  const prepare = { action: 'prepare', courseId: 10, homeworkId: 20, revision };
  const score = { action: 'exams', courseId: 10, revision };
  for (const input of [prepare, score]) {
    if (owner === 'platform') await nuniBffRequest('tronclass', handle, input);
    else await nativeTronClassFirebaseRequest('school-a', () => true, input);
  }
  const [[, first], [, second]] = fetchMock.mock.calls;
  expect(first.headers).toMatchObject({ 'X-TronClass-Group-History': '1' });
  // Older servers validate the exact request body and can ignore the header.
  expect(JSON.parse(String(first.body))).toEqual(prepare);
  expect(JSON.parse(String(second.body))).toEqual(score);
  expect(second.headers).not.toHaveProperty('X-TronClass-Group-History');
});

it.each([
  {
    name: 'Platform',
    authorization: `Platform ${handle}`,
    read: (signal?: AbortSignal) => nuniBffRequest('tronclass', handle, { action: 'courses' }, signal),
    cancellationCode: 'REQUEST_CANCELLED',
  },
  {
    name: 'Firebase',
    authorization: 'Bearer fresh-token',
    read: (signal?: AbortSignal) => nativeTronClassFirebaseRequest('school-a', () => true, { action: 'courses' }, signal),
    cancellationCode: 'SESSION_CHANGED',
  },
])('loads the independent course index through the real $name transport with bounded read retry', async ({
  authorization, read, cancellationCode,
}) => {
  const index = { kind: 'course-index', revision, fetchedAt: '2026-11-18T10:00:00.000Z',
    courses: [{ id: 10, name: '程式設計', code: 'CS101', teachers: [], semester: null,
      status: 'active', href: 'https://tronclass.pu.edu.tw/course/10/content' }],
    errors: [], partial: false };
  const fetchMock = jest.fn()
    .mockRejectedValueOnce(new TypeError('waking'))
    .mockResolvedValue({ ok: true, text: async () => JSON.stringify(index) });
  global.fetch = fetchMock as unknown as typeof fetch;

  await expect(read()).resolves.toEqual(index);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  for (const call of fetchMock.mock.calls) {
    expect(call).toEqual(['https://nuni.tw/api/tronclass', expect.objectContaining({
      method: 'POST', redirect: 'error', cache: 'no-store', body: '{"action":"courses"}',
      headers: { Accept: 'application/json', Authorization: authorization, 'Content-Type': 'application/json' },
    })]);
  }

  const cancelled = new AbortController();
  cancelled.abort();
  await expect(read(cancelled.signal)).rejects.toMatchObject({ code: cancellationCode });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});
it.each(['connect', 'disconnect', 'submit', 'cancel-preparation'])(
  'never retries a %s whose reply was lost',
  async (action) => {
    const fetchMock = jest.fn().mockRejectedValue(new Error('lost reply'));
    global.fetch = fetchMock;
    mockExpoFetch = jest.fn().mockRejectedValue(new Error('lost reply'));
    await expect(nuniBffRequest('tronclass', handle, { action })).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
    });
    expect(fetchMock.mock.calls.length + mockExpoFetch.mock.calls.length).toBe(1);
  },
);

const attendanceScope = { courseId: 10, revision };
const attendanceSnapshot: TronClassAttendanceSnapshot = {
  ...attendanceScope, source: 'tronclass', schoolId: 'pu', fetchedAt: '2026-12-11T00:00:00.000Z',
  sessions: [{ id: 31, courseId: 10, title: '課堂點名', method: 'number', status: 'pending',
    isOpen: true, startedAt: null, endsAt: null, canCheckIn: true, blockedReason: null }],
};
const attendanceInput: TronClassAttendanceCheckInInput = {
  ...attendanceScope, rollcallId: 31, method: 'number', numberCode: '0123', confirmed: true,
};
const unknownAttendanceResult = {
  ...attendanceScope, source: 'tronclass', schoolId: 'pu', rollcallId: 31, outcome: 'unknown', snapshot: null,
};
const courseExams: TronClassCourseExams = {
  kind: 'course-exams', ...attendanceScope, fetchedAt: attendanceSnapshot.fetchedAt, partial: false,
  exams: [{ id: 41, courseId: 10, courseName: '程式設計', title: '期中測驗', kind: 'exam',
    opensAt: null, closesAt: null, window: 'closed', attempted: true, attempts: 1,
    score: null, scoreStatus: 'unpublished', href: 'https://tronclass.pu.edu.tw/course/10/content' }],
};
const attendanceTransports = [
  {
    name: 'Platform', authorization: `Platform ${handle}`, invalidCode: 'INVALID_REQUEST',
    send: (input: Record<string, unknown>, signal?: AbortSignal, _isCurrent = () => true) =>
      nuniBffRequest('tronclass', handle, input, signal),
  },
  {
    name: 'Firebase', authorization: 'Bearer fresh-token', invalidCode: 'TRONCLASS_INVALID_INPUT',
    send: (input: Record<string, unknown>, signal?: AbortSignal, isCurrent = () => true) =>
      nativeTronClassFirebaseRequest('school-a', isCurrent, input, signal),
  },
];
function publicTronClassClient(transport: typeof attendanceTransports[number], isCurrent = () => true) {
  return createNativeTronClassClient({
    owner: `${transport.name}:student-a`, isCurrent,
    request: (input, signal) => transport.send(input, signal, isCurrent), upload: jest.fn(),
  });
}
const jsonReply = (value: unknown, status = 200) => ({
  ok: status >= 200 && status < 300, status, text: async () => JSON.stringify(value),
});

it.each(attendanceTransports)('loads attendance through the public client and real $name transport with one wake retry', async (transport) => {
  const fetchMock = jest.fn().mockRejectedValueOnce(new TypeError('waking'))
    .mockResolvedValue(jsonReply(attendanceSnapshot));
  global.fetch = fetchMock as unknown as typeof fetch;
  await expect(publicTronClassClient(transport).attendance(attendanceScope)).resolves.toEqual(attendanceSnapshot);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  for (const call of fetchMock.mock.calls) {
    expect(call).toEqual(['https://nuni.tw/api/tronclass', expect.objectContaining({
      method: 'POST', redirect: 'error', cache: 'no-store',
      body: JSON.stringify({ ...attendanceScope, action: 'attendance' }),
      headers: { Accept: 'application/json', Authorization: transport.authorization, 'Content-Type': 'application/json' },
    })]);
  }
  expect(mockExpoFetch).not.toHaveBeenCalled();
});

it.each(attendanceTransports)('loads course exams through the public client and real $name transport without exposing unpublished scores', async (transport) => {
  const fetchMock = jest.fn().mockResolvedValueOnce(jsonReply({ error: 'TRONCLASS_EXAMS_UNAVAILABLE' }, 503))
    .mockResolvedValue(jsonReply(courseExams));
  global.fetch = fetchMock as unknown as typeof fetch;
  await expect(publicTronClassClient(transport).exams(revision, 10)).resolves.toEqual(courseExams);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  for (const call of fetchMock.mock.calls) {
    expect(call).toEqual(['https://nuni.tw/api/tronclass', expect.objectContaining({
      method: 'POST', redirect: 'error', cache: 'no-store',
      body: JSON.stringify({ courseId: 10, revision, action: 'exams' }),
      headers: { Accept: 'application/json', Authorization: transport.authorization, 'Content-Type': 'application/json' },
    })]);
  }
  expect(mockExpoFetch).not.toHaveBeenCalled();
});

it.each(attendanceTransports)('bounds $name attendance and exam wake retries even when the second response fails', async (transport) => {
  const api = publicTronClassClient(transport);
  for (const read of [() => api.attendance(attendanceScope), () => api.exams(revision, 10)]) {
    const fetchMock = jest.fn().mockRejectedValueOnce(new TypeError('waking'))
      .mockRejectedValueOnce(new TypeError('still unavailable'))
      .mockResolvedValue(jsonReply(attendanceSnapshot));
    global.fetch = fetchMock as unknown as typeof fetch;
    await expect(read()).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  }
});

it.each(attendanceTransports)('validates attendance and exam scope after reading through $name', async (transport) => {
  const api = publicTronClassClient(transport);
  for (const value of [
    { ...attendanceSnapshot, courseId: 99 },
    { ...attendanceSnapshot, revision: 'b'.repeat(32) },
    { ...attendanceSnapshot, sessions: [{ ...attendanceSnapshot.sessions[0], courseId: 99 }] },
    { ...attendanceSnapshot, sessions: [{ ...attendanceSnapshot.sessions[0], number_code: 'private-answer' }] },
  ]) {
    const fetchMock = jest.fn().mockResolvedValue(jsonReply(value));
    global.fetch = fetchMock as unknown as typeof fetch;
    await expect(api.attendance(attendanceScope)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  }
  for (const [value, code] of [
    [{ ...courseExams, courseId: 99 }, 'TRONCLASS_EXAM_SCOPE_MISMATCH'],
    [{ ...courseExams, revision: 'b'.repeat(32) }, 'TRONCLASS_BINDING_CHANGED'],
    [{ ...courseExams, exams: [{ ...courseExams.exams[0], score: '95' }] }, 'INVALID_RESPONSE'],
  ] as const) {
    const fetchMock = jest.fn().mockResolvedValue(jsonReply(value));
    global.fetch = fetchMock as unknown as typeof fetch;
    await expect(api.exams(revision, 10)).rejects.toMatchObject({ code });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  }
});

it.each(attendanceTransports)('sends each explicitly confirmed check-in once through $name and retains unknown results', async (transport) => {
  const api = publicTronClassClient(transport);
  for (const input of [attendanceInput,
    { ...attendanceScope, rollcallId: 31, method: 'self_registration', confirmed: true } as const]) {
    const fetchMock = jest.fn().mockResolvedValue(jsonReply(unknownAttendanceResult));
    global.fetch = fetchMock as unknown as typeof fetch;
    await expect(api.checkInAttendance(input)).resolves.toEqual(unknownAttendanceResult);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith('https://nuni.tw/api/tronclass', expect.objectContaining({
      method: 'POST', redirect: 'error', cache: 'no-store',
      body: JSON.stringify({ ...input, action: 'attendance-check-in' }),
      headers: expect.objectContaining({ Authorization: transport.authorization }),
    }));
  }
  expect(mockExpoFetch).not.toHaveBeenCalled();
});

it.each(attendanceTransports)('accepts a $name confirmed check-in only with the matching official attendance record', async (transport) => {
  const result = { ...unknownAttendanceResult, outcome: 'confirmed',
    snapshot: { ...attendanceSnapshot, sessions: [{ ...attendanceSnapshot.sessions[0], status: 'present', canCheckIn: false }] } };
  const fetchMock = jest.fn().mockResolvedValueOnce(jsonReply(result));
  global.fetch = fetchMock as unknown as typeof fetch;
  const api = publicTronClassClient(transport);
  await expect(api.checkInAttendance(attendanceInput)).resolves.toEqual(result);
  for (const invalid of [
    { ...result, snapshot: null }, { ...result, snapshot: attendanceSnapshot },
    { ...result, rollcallId: 99 }, { ...result, revision: 'b'.repeat(32) },
  ]) {
    fetchMock.mockClear().mockResolvedValueOnce(jsonReply(invalid));
    await expect(api.checkInAttendance(attendanceInput)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  }
});

it.each(attendanceTransports)('never repeats a $name check-in after network loss, timeout, or a server error', async (transport) => {
  for (const failure of [new TypeError('reply lost after check-in'),
    Object.assign(new Error('request timed out'), { name: 'TimeoutError' }),
    ...[500, 502, 503, 504].map(status => ({ status }))]) {
    const fetchMock = jest.fn();
    if (failure instanceof Error) fetchMock.mockRejectedValueOnce(failure);
    else fetchMock.mockResolvedValueOnce(jsonReply({ error: 'TRONCLASS_ATTENDANCE_UNAVAILABLE' }, failure.status));
    // An accidental retry would consume this reply and repeat the write.
    fetchMock.mockResolvedValue(jsonReply(unknownAttendanceResult));
    global.fetch = fetchMock as unknown as typeof fetch;
    await expect(publicTronClassClient(transport).checkInAttendance(attendanceInput)).rejects.toMatchObject({
      code: failure instanceof Error ? 'NETWORK_ERROR' : 'TRONCLASS_ATTENDANCE_UNAVAILABLE',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  }
});

it.each(attendanceTransports)('validates explicit attendance inputs before the $name transport is reached', async (transport) => {
  const fetchMock = jest.fn();
  global.fetch = fetchMock as unknown as typeof fetch;
  const api = publicTronClassClient(transport);
  await expect(api.attendance({ ...attendanceScope, studentId: 99 } as typeof attendanceScope))
    .rejects.toMatchObject({ code: 'TRONCLASS_INVALID_INPUT' });
  for (const input of [
    { ...attendanceInput, courseId: 0 }, { ...attendanceInput, revision: 'wrong' },
    { ...attendanceInput, studentId: 99 }, { ...attendanceInput, confirmed: false },
    { ...attendanceInput, method: 'qr' }, { ...attendanceInput, method: 'radar' },
    { ...attendanceInput, numberCode: 123 }, { ...attendanceInput, numberCode: '123' },
    { ...attendanceInput, method: 'self_registration' },
  ]) {
    await expect(api.checkInAttendance(input as TronClassAttendanceCheckInInput))
      .rejects.toMatchObject({ code: 'TRONCLASS_INVALID_INPUT' });
  }
  expect(fetchMock).not.toHaveBeenCalled();
  expect(mockGetIdToken).not.toHaveBeenCalled();
});

it.each(attendanceTransports)('does not expand $name actions through coercion or unsupported operation names', async ({ invalidCode, send }) => {
  const fetchMock = jest.fn();
  global.fetch = fetchMock as unknown as typeof fetch;
  for (const action of [['attendance'], ['attendance-check-in'], ['exams'],
    'attendance-check-in-retry', 'attendance/submit', 'exam-submit', ['course-grades'], ['recover-operation']]) {
    await expect(send({ ...attendanceInput, action })).rejects.toMatchObject({ code: invalidCode });
  }
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each(attendanceTransports)('preserves $name access and binding failures without retrying or manufacturing a result', async (transport) => {
  const api = publicTronClassClient(transport);
  for (const [status, code] of [[403, 'TRONCLASS_COURSE_ACCESS_DENIED'],
    [409, 'TRONCLASS_BINDING_CHANGED'], [409, 'TRONCLASS_ATTENDANCE_BLOCKED']] as const) {
    for (const operation of [() => api.attendance(attendanceScope), () => api.checkInAttendance(attendanceInput)]) {
      const fetchMock = jest.fn().mockResolvedValue(jsonReply({ error: code, message: 'private details' }, status));
      global.fetch = fetchMock as unknown as typeof fetch;
      await expect(operation()).rejects.toMatchObject({ status, code });
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  }
});

it.each(attendanceTransports)('rejects $name attendance requests and late replies after the active native session changes', async (transport) => {
  let current = false;
  const api = publicTronClassClient(transport, () => current);
  const fetchMock = jest.fn();
  global.fetch = fetchMock as unknown as typeof fetch;
  await expect(api.attendance(attendanceScope)).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  await expect(api.checkInAttendance(attendanceInput)).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  expect(fetchMock).not.toHaveBeenCalled();
  current = true;
  const controller = new AbortController();
  controller.abort();
  await expect(api.attendance(attendanceScope, controller.signal)).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
  await expect(api.checkInAttendance(attendanceInput, controller.signal)).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
  expect(fetchMock).not.toHaveBeenCalled();
  for (const [operation, result] of [
    [() => api.attendance(attendanceScope), attendanceSnapshot],
    [() => api.checkInAttendance(attendanceInput), unknownAttendanceResult],
  ] as const) {
    current = true;
    fetchMock.mockClear().mockImplementationOnce(async () => { current = false; return jsonReply(result); });
    await expect(operation()).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  }
});

it('does not dispatch attendance after the Firebase owner changes while obtaining its token', async () => {
  const fetchMock = jest.fn();
  global.fetch = fetchMock as unknown as typeof fetch;
  mockGetIdToken.mockImplementationOnce(async () => {
    mockUser = { uid: 'school-b', getIdToken: mockGetIdToken };
    return 'wrong-owner-token';
  });
  await expect(publicTronClassClient(attendanceTransports[1]).checkInAttendance(attendanceInput))
    .rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  expect(fetchMock).not.toHaveBeenCalled();
});

it.each(['platform', 'firebase'] as const)('recovers the scoped operation through the real %s read transport with bounded retry', async owner => {
  const input = { action: 'recover-operation', courseId: 10, homeworkId: 20, revision, hint: operationId };
  const result = { source: 'tronclass', schoolId: 'pu', courseId: 10, homeworkId: 20, revision, operationId };
  const fetchMock = jest.fn()
    .mockRejectedValueOnce(new TypeError('waking'))
    .mockResolvedValue({ ok: true, text: async () => JSON.stringify(result) });
  global.fetch = fetchMock;
  const read = (signal?: AbortSignal) => owner === 'platform'
    ? nuniBffRequest('tronclass', handle, input, signal)
    : nativeTronClassFirebaseRequest('school-a', () => true, input, signal);
  await expect(read()).resolves.toEqual(result);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  for (const call of fetchMock.mock.calls) {
    expect(call).toEqual(['https://nuni.tw/api/tronclass', expect.objectContaining({
      method: 'POST', redirect: 'error', cache: 'no-store', body: JSON.stringify(input),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json',
        Authorization: owner === 'platform' ? `Platform ${handle}` : 'Bearer fresh-token' },
    })]);
  }
  const controller = new AbortController();
  controller.abort();
  await expect(read(controller.signal)).rejects.toMatchObject({
    code: owner === 'platform' ? 'REQUEST_CANCELLED' : 'SESSION_CHANGED',
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(mockExpoFetch).not.toHaveBeenCalled();
});

it.each(['platform', 'firebase'] as const)('reads course grades through the real %s transport without sending school identity selectors', async owner => {
  const input = { action: 'course-grades', courseId: 10, revision };
  const result = { source: 'tronclass', schoolId: 'pu', courseId: 10, revision,
    fetchedAt: '2026-11-18T10:00:00.000Z', totalScore: { state: 'published', score: 0 },
    rawScore: { state: 'unpublished', score: null } };
  const fetchMock = jest.fn()
    .mockRejectedValueOnce(new TypeError('waking'))
    .mockResolvedValue({ ok: true, text: async () => JSON.stringify(result) });
  global.fetch = fetchMock;
  const read = (signal?: AbortSignal) => owner === 'platform'
    ? nuniBffRequest('tronclass', handle, input, signal)
    : nativeTronClassFirebaseRequest('school-a', () => true, input, signal);
  await expect(read()).resolves.toEqual(result);
  expect(fetchMock).toHaveBeenCalledTimes(2);
  for (const call of fetchMock.mock.calls) {
    expect(call).toEqual(['https://nuni.tw/api/tronclass', expect.objectContaining({
      method: 'POST', redirect: 'error', cache: 'no-store', body: JSON.stringify(input),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json',
        Authorization: owner === 'platform' ? `Platform ${handle}` : 'Bearer fresh-token' },
    })]);
  }
  const controller = new AbortController();
  controller.abort();
  await expect(read(controller.signal)).rejects.toMatchObject({
    code: owner === 'platform' ? 'REQUEST_CANCELLED' : 'SESSION_CHANGED',
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(mockExpoFetch).not.toHaveBeenCalled();
});

const credentialInput = {
  action: 'connect',
  schoolId: 'pu',
  account: 'student',
  password: 'school-secret',
  expectedRevision: null,
};
const connected = { connected: true, revision, account: 'student' };
const credentialTransports = [
  {
    name: 'Platform',
    authorization: `Platform ${handle}`,
    connect: () => nuniBffRequest('tronclass', handle, credentialInput),
  },
  {
    name: 'Firebase',
    authorization: 'Bearer fresh-token',
    connect: () => nativeTronClassFirebaseRequest('school-a', () => true, credentialInput),
  },
];

it.each(credentialTransports)(
  'sends the school password through $name only with the native redirect-refusing fetch, never the global fetch',
  async ({ authorization, connect }) => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock;
    mockExpoFetch = jest.fn(async () => ({ ok: true, status: 200, redirected: false, text: async () => JSON.stringify(connected) }));
    await expect(connect()).resolves.toEqual(connected);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(mockExpoFetch).toHaveBeenCalledTimes(1);
    expect(mockExpoFetch).toHaveBeenCalledWith('https://nuni.tw/api/tronclass', {
      method: 'POST',
      redirect: 'error',
      credentials: 'omit',
      signal: expect.any(AbortSignal),
      headers: {
        Accept: 'application/json',
        Authorization: authorization,
        'Content-Type': 'application/json',
        'Cache-Control': 'no-store',
      },
      body: JSON.stringify(credentialInput),
    });
  },
);

it.each(credentialTransports)(
  'rejects a $name binding reply that reports any redirect, without sending the password again',
  async ({ connect }) => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock;
    for (const reply of [
      { ok: true, status: 200, redirected: true },
      { ok: false, status: 307, redirected: false },
      { ok: false, status: 308, redirected: false },
    ]) {
      mockExpoFetch = jest.fn(async () => ({ ...reply, text: async () => JSON.stringify(connected) }));
      await expect(connect()).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
      expect(mockExpoFetch).toHaveBeenCalledTimes(1);
    }
    expect(fetchMock).not.toHaveBeenCalled();
  },
);

it.each(credentialTransports)(
  'maps a refused $name redirect to a network failure and never falls back to the global fetch',
  async ({ connect }) => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock;
    mockExpoFetch = jest.fn().mockRejectedValue(new Error("Redirect is not allowed when redirect mode is 'error'"));
    await expect(connect()).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    expect(mockExpoFetch).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  },
);

it.each(credentialTransports)(
  'fails closed for $name when the native fetch is unavailable',
  async ({ connect }) => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock;
    mockExpoFetch = undefined;
    await expect(connect()).rejects.toMatchObject({ code: 'TRONCLASS_SECURE_TRANSPORT_UNAVAILABLE' });
    expect(fetchMock).not.toHaveBeenCalled();
  },
);

it('keeps non-credential TronClass reads on the existing transport', async () => {
  const fetchMock = jest.fn(async () => ({ ok: true, text: async () => '{}' }));
  global.fetch = fetchMock as unknown as typeof fetch;
  await nuniBffRequest('tronclass', handle, { action: 'status' });
  await nativeTronClassFirebaseRequest('school-a', () => true, { action: 'status' });
  expect(fetchMock).toHaveBeenCalledTimes(2);
  expect(mockExpoFetch).not.toHaveBeenCalled();
});
it('encodes only the upload scope at the fixed BFF and never retries a lost upload', async () => {
  const fetchMock = jest.fn().mockRejectedValue(new Error('lost upload reply'));
  global.fetch = fetchMock;
  const query = tronClassUploadQuery({
    courseId: 10,
    homeworkId: 20,
    revision,
    operationId,
    fileId: operationId,
    name: '作業 & 答案.pdf',
  });
  await expect(
    nuniBffFilePut('tronclass', handle, new Uint8Array([1]), 'application/pdf', undefined, query),
  ).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(String(fetchMock.mock.calls[0][0])).toMatch(/^https:\/\/nuni\.tw\/api\/tronclass\?/);
  expect(String(fetchMock.mock.calls[0][0])).toContain(
    'name=%E4%BD%9C%E6%A5%AD+%26+%E7%AD%94%E6%A1%88.pdf',
  );
  await expect(
    nuniBffFilePut('tronclass', handle, new Uint8Array([1]), 'application/pdf', undefined, {
      ...query,
      host: 'evil.test',
    }),
  ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  await expect(
    nuniBffFilePut('other', handle, new Uint8Array([1]), 'application/pdf', undefined, query),
  ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
});
it('uses a fresh Firebase token for a verified school owner without falling back to a different user', async () => {
  const fetchMock = jest.fn(async () => ({ ok: true, text: async () => '{}' }));
  global.fetch = fetchMock as unknown as typeof fetch;
  await nativeTronClassFirebaseRequest('school-a', () => true, { action: 'status' });
  expect(mockGetIdToken).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledWith(
    'https://nuni.tw/api/tronclass',
    expect.objectContaining({
      headers: expect.objectContaining({ Authorization: 'Bearer fresh-token' }),
      redirect: 'error',
    }),
  );
  mockGetIdToken.mockImplementationOnce(async () => {
    mockUser = { uid: 'school-b', getIdToken: mockGetIdToken };
    return 'stale-token';
  });
  await expect(
    nativeTronClassFirebaseRequest('school-a', () => true, {
      action: 'connect',
      password: 'private',
    }),
  ).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
it('sanitizes Firebase error messages and does not replay school writes', async () => {
  const fetchMock = jest.fn(async () => ({
    ok: false,
    status: 503,
    text: async () =>
      JSON.stringify({ error: 'TRONCLASS_WRITES_DISABLED', message: 'private upstream detail' }),
  }));
  global.fetch = fetchMock as unknown as typeof fetch;
  await expect(
    nativeTronClassFirebaseRequest('school-a', () => true, { action: 'submit' }),
  ).rejects.toMatchObject({
    code: 'TRONCLASS_WRITES_DISABLED',
    message: 'TRONCLASS_WRITES_DISABLED',
  });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('sends preparation cancellation through Firebase once and never retries a lost result', async () => {
  const input = { action: 'cancel-preparation', operationId, revision, courseId: 10, homeworkId: 20 };
  const fetchMock = jest.fn().mockRejectedValue(new Error('lost cancellation reply'));
  global.fetch = fetchMock;
  await expect(nativeTronClassFirebaseRequest('school-a', () => true, input))
    .rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledWith('https://nuni.tw/api/tronclass', expect.objectContaining({
    method: 'POST', body: JSON.stringify(input),
    headers: expect.objectContaining({ Authorization: 'Bearer fresh-token' }),
  }));
});

it('binds submission attachment downloads to the same Firebase owner and copies input before obtaining its token', async () => {
  const scope = { ...submissionInput };
  mockGetIdToken.mockImplementationOnce(async () => {
    scope.submissionId = '999';
    scope.uploadId = 999;
    return 'fresh-token';
  });
  await nativeTronClassFirebaseSubmissionDownload('school-a', () => true, scope);
  expect(downloadMock).toHaveBeenCalledWith('Bearer fresh-token', submissionInput, expect.any(Function), undefined);
  mockGetIdToken.mockImplementationOnce(async () => {
    mockUser = { uid: 'school-b', getIdToken: mockGetIdToken };
    return 'wrong-owner-token';
  });
  await expect(nativeTronClassFirebaseSubmissionDownload('school-a', () => true, submissionInput))
    .rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  expect(downloadMock).toHaveBeenCalledTimes(1);
});

it('rejects invalid and already cancelled attachment requests before obtaining a Firebase token', async () => {
  const controller = new AbortController();
  controller.abort();
  await expect(nativeTronClassFirebaseSubmissionDownload('school-a', () => true, submissionInput, controller.signal))
    .rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  await expect(nativeTronClassFirebaseSubmissionDownload('school-a', () => true, { ...submissionInput, submissionId: '030' }))
    .rejects.toMatchObject({ code: 'TRONCLASS_INVALID_INPUT' });
  expect(mockGetIdToken).not.toHaveBeenCalled();
  expect(downloadMock).not.toHaveBeenCalled();
});

it('discards attachment bytes if the Firebase owner changes during download', async () => {
  downloadMock.mockImplementationOnce(async () => {
    mockUser = { uid: 'school-b', getIdToken: mockGetIdToken };
    return { bytes: new Uint8Array([1]), filename: 'private.pdf', contentType: 'application/pdf' };
  });
  await expect(nativeTronClassFirebaseSubmissionDownload('school-a', () => true, submissionInput))
    .rejects.toMatchObject({ code: 'SESSION_CHANGED' });
});

it('sends a primary campus password once to the native BFF and accepts only a pending receipt', async () => {
  const transport = jest.fn();
  global.fetch = transport;
  const pending = { sessionHandle: handle, platformAccountId: 'pa_11111111-1111-4111-8111-111111111111', expiresInSeconds: 60 };
  const credentials = { account: 'fixture', password: 'fixture-only', consent: true as const };
  const signal = new AbortController().signal;
  mockExpoFetch!.mockResolvedValue({ ok: true, status: 200, text: async () => JSON.stringify(pending) });
  await expect(startNativeCampusLogin(credentials, signal)).resolves.toEqual({
    ...pending, campusLogin: true, courseworkRevision: null,
  });
  expect(mockExpoFetch).toHaveBeenCalledWith('https://nuni.tw/api/nuni/native/campus-login', expect.objectContaining({
    method: 'POST', redirect: 'error', credentials: 'omit', signal,
    headers: expect.objectContaining({ 'X-Nuni-Native': '1' }), body: JSON.stringify({ schoolId: 'pu', ...credentials }),
  }));
  mockExpoFetch!.mockResolvedValue({ ok: true, status: 200, text: async () => JSON.stringify({ ...pending, expiresInSeconds: 86400 }) });
  await expect(startNativeCampusLogin(credentials, signal)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  mockExpoFetch!.mockResolvedValue({ ok: false, status: 307 });
  await expect(startNativeCampusLogin(credentials, signal)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  const revision = 'a'.repeat(32);
  mockExpoFetch!.mockResolvedValue({
    ok: true, status: 200,
    text: async () => JSON.stringify({ ...pending, courseworkRevision: revision }),
  });
  await expect(startNativeCampusLogin(credentials, signal)).resolves.toEqual({
    ...pending, campusLogin: true, courseworkRevision: revision,
  });
  mockExpoFetch!.mockResolvedValue({
    ok: true, status: 200,
    text: async () => JSON.stringify({ ...pending, courseworkRevision: 'not-a-revision' }),
  });
  await expect(startNativeCampusLogin(credentials, signal)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  expect(mockExpoFetch).toHaveBeenCalledTimes(5);
  expect(transport).not.toHaveBeenCalled();
});
