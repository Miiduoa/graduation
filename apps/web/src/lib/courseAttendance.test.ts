import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { getDocFromServer, getDocsFromServer } from 'firebase/firestore';
import {
  attendanceCsv,
  attendanceError,
  hasOwnActiveAttendance,
  joinCourseAttendance,
  loadCourseAttendance,
  loadAttendanceCode,
  loadAttendanceRecords,
  loadCourseAttendanceRoster,
  loadAttendanceCorrections,
  correctCourseAttendance,
  startCourseAttendance,
  listActiveAttendanceSessions,
  studentAttendanceHeading,
  studentCheckInSession,
  type AttendanceSession,
} from './courseAttendance';
import { FunctionsUnconfiguredError } from './functionsUrl';

const auth = vi.hoisted(() => ({
  currentUser: { uid: 'alice', getIdToken: async () => 'id-token' } as {
    uid: string;
    getIdToken: () => Promise<string>;
  } | null,
}));
const fetchMock = vi.hoisted(() => vi.fn());

vi.mock('./firebase', () => ({
  getDb: () => ({}),
  getAuth: () => auth,
  getCloudFunctionUrl: (name: string) => `/api/fn/${name}`,
  isFirebaseConfigured: () => true,
}));
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...parts: string[]) => parts.join('/'),
  collection: (_db: unknown, ...parts: string[]) => parts.join('/'),
  query: (...parts: unknown[]) => parts,
  limit: (value: number) => value,
  orderBy: (...parts: unknown[]) => parts,
  where: (...parts: unknown[]) => parts,
  getDocFromServer: vi.fn(),
  getDocsFromServer: vi.fn(),
}));
const document = (data: Record<string, unknown> | null) => ({
  exists: () => !!data,
  data: () => data,
});
beforeEach(() => {
  vi.clearAllMocks();
  auth.currentUser = { uid: 'alice', getIdToken: async () => 'id-token' };
  fetchMock.mockReset();
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => vi.unstubAllGlobals());
it('does not read session or class data for a revoked member', async () => {
  vi.mocked(getDocFromServer).mockResolvedValue(document({ status: 'removed', role: 'instructor' }) as never);
  await expect(loadCourseAttendance('class', 'alice')).rejects.toThrow();
  expect(getDocsFromServer).not.toHaveBeenCalled();
});
it('uses private per-user receipts and excludes old public session documents', async () => {
  vi.mocked(getDocFromServer)
    .mockResolvedValueOnce(document({ status: 'active', role: 'member' }) as never)
    .mockResolvedValueOnce(document({ name: 'Class' }) as never)
    .mockResolvedValueOnce(
      document({
        uid: 'alice',
        groupId: 'class',
        sessionId: 's1',
        status: 'present',
        checkedInAt: '2026-10-07T01:00:00Z',
      }) as never,
    );
  vi.mocked(getDocsFromServer).mockResolvedValue({
    docs: [{ id: 's1', data: () => ({ active: true, schemaVersion: 2 }) }],
  } as never);
  const result = await loadCourseAttendance('class', 'alice');
  expect(getDocsFromServer).toHaveBeenCalledWith([
    'groups/class/attendanceSessions',
    ['schemaVersion', '==', 2],
    ['startedAt', 'desc'],
    50,
  ]);
  expect(getDocFromServer).toHaveBeenLastCalledWith(
    'groups/class/attendanceSessions/s1/attendanceRecords/alice',
  );
  expect(result.canStart).toBe(false);
  expect(result.sessions[0].ownRecord?.checkedInAt).toBe('2026-10-07T01:00:00.000Z');
});
it('sends caller identity for start retries and does not accept false success', async () => {
  fetchMock.mockResolvedValueOnce({
    ok: true,
    status: 200,
    json: async () => ({ result: { success: false } }),
  });
  await expect(startCourseAttendance('class', 'same-attempt')).rejects.toThrow();
  expect(fetchMock).toHaveBeenCalledWith('/api/fn/startLiveSession', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer id-token' },
    body: JSON.stringify({
      data: { groupId: 'class', requestId: 'same-attempt', qrExpiryMinutes: 10 },
    }),
    cache: 'no-store',
    signal: expect.any(AbortSignal),
  });
});
it('binds a start to the confirmed active sessions, with [] meaning none', async () => {
  fetchMock.mockResolvedValue(new Response(JSON.stringify({ error: { status: 'ABORTED', message: 'changed' } }), { status: 409 }));
  await expect(startCourseAttendance('class', 'attempt', ['b', 'a', 'a'])).rejects.toMatchObject({
    code: 'functions/aborted',
  });
  await expect(startCourseAttendance('class', 'attempt-2', [])).rejects.toBeTruthy();
  const bodies = fetchMock.mock.calls.map((call) => JSON.parse(call[1].body).data);
  expect(bodies[0]).toEqual({
    groupId: 'class', requestId: 'attempt', qrExpiryMinutes: 10,
    activeSessionContract: 1, expectedActiveSessionIds: ['a', 'b'],
  });
  expect(bodies[1]).toMatchObject({ activeSessionContract: 1, expectedActiveSessionIds: [] });
});
it('reads the server summary of every active session before a start, and rejects a malformed reply', async () => {
  const summary = {
    success: true, total: 1, complete: true, limit: 50, blocked: null,
    sessions: [{
      id: 'legacy', schemaVersion: 1, startedAt: null, teacherId: 't', teacherName: null,
      title: null, own: false, status: 'ok',
    }],
  };
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ result: summary }), { status: 200 }));
  await expect(listActiveAttendanceSessions('class')).resolves.toEqual(summary);
  expect(fetchMock.mock.calls[0][0]).toBe('/api/fn/listActiveAttendanceSessions');
  expect(JSON.parse(fetchMock.mock.calls[0][1].body)).toEqual({ data: { groupId: 'class' } });
  fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({
    result: { ...summary, sessions: [{ id: 'a/b', own: false, status: 'ok', startedAt: null }] },
  }), { status: 200 }));
  await expect(listActiveAttendanceSessions('class')).rejects.toMatchObject({ code: 'attendance/result-unknown' });
});
it('rejects blank tokens without calling the backend', async () => {
  await expect(joinCourseAttendance('class', 'session', '  ')).rejects.toThrow();
  expect(fetchMock).not.toHaveBeenCalled();
});
it('joins through the same-origin /api/fn route and maps expired tokens', async () => {
  fetchMock.mockResolvedValueOnce({
    ok: false,
    status: 504,
    json: async () => ({ error: { status: 'DEADLINE_EXCEEDED', message: 'QR code has expired' } }),
  });
  await expect(joinCourseAttendance('class', 'session', 'teacher-code-long')).rejects.toMatchObject(
    {
      code: 'functions/deadline-exceeded',
    },
  );
  expect(fetchMock.mock.calls[0][0]).toBe('/api/fn/joinLiveSession');
  expect(attendanceError({ code: 'functions/deadline-exceeded' })).toBe(
    '簽到碼已過期，請聯絡授課教師。',
  );
});
it('surfaces 尚未啟用 when the same-origin attendance route is not configured', async () => {
  fetchMock.mockResolvedValueOnce({
    ok: false,
    status: 503,
    json: async () => ({ error: { status: 'UNAVAILABLE', message: '尚未啟用' } }),
  });
  await expect(startCourseAttendance('class', 'attempt')).rejects.toBeInstanceOf(
    FunctionsUnconfiguredError,
  );
  expect(attendanceError(new FunctionsUnconfiguredError('點名尚未啟用'))).toBe('點名尚未啟用');
});
it('does not send a mutation without a Firebase session', async () => {
  auth.currentUser = null;
  await expect(startCourseAttendance('class', 'attempt')).rejects.toMatchObject({
    code: 'functions/unauthenticated',
  });
  expect(fetchMock).not.toHaveBeenCalled();
});
it('lets a student check into only the latest open session of this course', () => {
  const session = (id: string, active: boolean, startedAt: string | null): AttendanceSession => ({
    id,
    teacherId: 'teacher',
    active,
    startedAt,
    endedAt: active ? null : startedAt,
    qrExpiresAt: startedAt,
    attendeeCount: 0,
    ownRecord: null,
  });
  const sessions = [
    session('older-open', true, '2026-10-16T01:00:00Z'),
    session('ended', false, '2026-10-16T00:00:00Z'),
    session('latest-open', true, '2026-10-16T02:00:00Z'),
  ];
  expect(studentCheckInSession(sessions)?.id).toBe('latest-open');
  expect(studentCheckInSession(sessions.filter((row) => !row.active))).toBeNull();
  expect(hasOwnActiveAttendance(sessions, 'teacher')).toBe(true);
  expect(hasOwnActiveAttendance(sessions, 'other-teacher')).toBe(false);
  expect(studentAttendanceHeading('微積分', true)).toBe('微積分 · 點名進行中');
  expect(studentAttendanceHeading('程式設計', true)).toBe('程式設計 · 點名進行中');
  expect(studentAttendanceHeading('微積分', true)).not.toBe(
    studentAttendanceHeading('程式設計', true),
  );
});

it('escapes commas, quotes and spreadsheet formula prefixes in exports', () => {
  const csv = attendanceCsv([
    { uid: 'u1', studentId: '=1+1', displayName: '陳,"同學"', checkedInAt: null },
  ]);
  expect(csv).toContain('"\'=1+1"');
  expect(csv).toContain('"陳,""同學"""');
});

it('fetches the teacher QR token from the server rather than offline cache', async () => {
  vi.mocked(getDocFromServer).mockResolvedValue(document({ qrToken: 'server-issued-token' }) as never);
  await expect(loadAttendanceCode('class', 's1')).resolves.toBe('server-issued-token');
  expect(getDocFromServer).toHaveBeenCalledWith('groups/class/liveSessionSecrets/s1');
  vi.mocked(getDocFromServer).mockRejectedValueOnce(new Error('offline'));
  await expect(loadAttendanceCode('class', 's1')).rejects.toThrow('offline');
});

it('does not report a confirmed check-in from an absent or mismatched receipt', async () => {
  vi.mocked(getDocFromServer)
    .mockResolvedValueOnce(document({ status: 'active', role: 'member' }) as never)
    .mockResolvedValueOnce(document({ name: 'Class' }) as never)
    .mockResolvedValueOnce(
      document({
        uid: 'alice',
        groupId: 'another-class',
        sessionId: 's1',
        status: 'present',
        checkedInAt: '2026-10-07T01:00:00Z',
      }) as never,
    );
  vi.mocked(getDocsFromServer).mockResolvedValue({
    docs: [{ id: 's1', data: () => ({ active: true, schemaVersion: 2 }) }],
  } as never);
  const response = await loadCourseAttendance('class', 'alice');
  expect(response.sessions[0].ownRecord).toBeNull();
});
it('teacher roster includes only server-confirmed present or late records', async () => {
  vi.mocked(getDocsFromServer).mockResolvedValue({
    docs: [
      { id: 'alice', data: () => ({
        uid: 'alice', groupId: 'class', sessionId: 's1',
        status: 'present', checkedInAt: '2026-10-07T01:00:00Z',
      }) },
      { id: 'bob', data: () => ({
        uid: 'bob', groupId: 'class', sessionId: 's1',
        status: 'absent', checkedInAt: null,
      }) },
      { id: 'mallory', data: () => ({
        uid: 'mallory', groupId: 'other-class', sessionId: 's1',
        status: 'present', checkedInAt: '2026-10-07T01:00:00Z',
      }) },
    ],
  } as never);
  expect(await loadAttendanceRecords('class', 's1')).toMatchObject([
    { uid: 'alice', checkedInAt: '2026-10-07T01:00:00.000Z' },
  ]);
});
it('rejects reading stale cached permission and never treats offline cache as authority', async () => {
  vi.mocked(getDocFromServer).mockRejectedValueOnce(new Error('offline'));
  await expect(loadCourseAttendance('class', 'alice')).rejects.toThrow('offline');
  expect(getDocsFromServer).not.toHaveBeenCalled();
});

it('limits the roster view to currently enrolled students for a verified instructor', async () => {
  vi.mocked(getDocFromServer).mockResolvedValue(document({ status: 'active', role: 'instructor' }) as never);
  vi.mocked(getDocsFromServer).mockResolvedValue({
    docs: [
      { id: 'student-a', data: () => ({ role: 'member', status: 'active', displayName: '學生甲', studentId: 'S001' }) },
      { id: 'old', data: () => ({ role: 'member', status: 'removed', displayName: '退選學生' }) },
      { id: 'teacher', data: () => ({ role: 'instructor', status: 'active', displayName: '教師' }) },
    ],
  } as never);
  expect(await loadCourseAttendanceRoster('class')).toEqual([
    { uid: 'student-a', displayName: '學生甲', studentId: 'S001' },
  ]);
});

it('does not permit a student to view the teacher correction roster or audit', async () => {
  vi.mocked(getDocFromServer).mockResolvedValue(document({ status: 'active', role: 'member' }) as never);
  await expect(loadCourseAttendanceRoster('class')).rejects.toMatchObject({ code: 'functions/permission-denied' });
  await expect(loadAttendanceCorrections('class', 'session')).rejects.toMatchObject({ code: 'functions/permission-denied' });
  expect(getDocsFromServer).not.toHaveBeenCalled();
});

it('submits teacher corrections only after validating an explicit reason and authentication', async () => {
  await expect(correctCourseAttendance({
    groupId: 'class', sessionId: 'session', studentUid: 'student',
    status: 'absent', reason: '', requestId: 'same-attempt',
  })).rejects.toThrow();
  expect(fetchMock).not.toHaveBeenCalled();
  fetchMock.mockResolvedValue({
    ok: true, status: 200, json: async () => ({ result: { success: true, reused: false, status: 'absent' } }),
  });
  await expect(correctCourseAttendance({
    groupId: 'class', sessionId: 'session', studentUid: 'student',
    status: 'absent', reason: '授課教師已核實學生未出席', requestId: 'same-attempt',
  })).resolves.toMatchObject({ success: true, status: 'absent' });
  expect(fetchMock.mock.calls[0][0]).toBe('/api/fn/correctAttendanceRecord');
  expect(JSON.parse(fetchMock.mock.calls[0][1].body).data).toMatchObject({
    groupId: 'class', sessionId: 'session', studentUid: 'student',
    status: 'absent', requestId: 'same-attempt',
  });
});

it('distinguishes a teacher-attested late arrival from a QR check-in when exporting CSV', () => {
  const csv = attendanceCsv([
    {
      uid: 'learner',
      studentId: 'S027',
      displayName: '學生乙',
      checkedInAt: '2026-10-27T01:00:00.000Z',
      source: 'manual',
      status: 'late',
      correctedAt: '2026-10-27T04:00:00.000Z',
    },
  ]);
  expect(csv).toContain('"出席狀態"');
  expect(csv).toContain('"紀錄來源"');
  expect(csv).toContain('"遲到"');
  expect(csv).toContain('"教師補登"');
  expect(csv).toContain('"2026-10-27T04:00:00.000Z"');
});


it('keeps the reviewed revision on the wire but never trusts a client actor field as authentication', async () => {
  fetchMock.mockResolvedValue({ ok: true, status: 200,
    json: async () => ({ result: { success: true, reused: true, status: 'late' } }),
  });
  const command = { groupId: 'class', sessionId: 'session', studentUid: 'student', status: 'late' as const,
    reason: '授課教師已確認遲到時間', requestId: 'original-attempt', expectedRevision: 4, actorUid: 'alice' };
  await correctCourseAttendance(command);
  const sent = JSON.parse(fetchMock.mock.calls[0][1].body).data;
  expect(sent.expectedRevision).toBe(4);
  expect(sent.requestId).toBe('original-attempt');
  expect(sent).not.toHaveProperty('actorUid');
  auth.currentUser = { uid: 'bob', getIdToken: async () => 'other-token' };
  await expect(correctCourseAttendance(command)).rejects.toMatchObject({ code: 'functions/unauthenticated' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
it('does not describe an unconfirmed network result as QR expiry', () => {
  expect(attendanceError({ code: 'attendance/result-unknown' })).toContain('伺服器可能已保存');
  expect(attendanceError({ code: 'attendance/result-unknown' })).not.toContain('簽到碼已過期');
});
