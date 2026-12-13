// @vitest-environment node
import { beforeEach, expect, it, vi } from 'vitest';
import { createLiveSessionHandlers } from './attendanceSessionHandlers';
import { createMemoryGroupStore } from './memoryGroupStore';
import { HttpsError } from './httpsError';

function seedStore() {
  return createMemoryGroupStore([
    ['groups/class-1', { name: '程式設計', schoolId: 'school-1', type: 'course' }],
    ['schools/school-1/members/teacher', { status: 'active' }],
    ['schools/school-1/members/student', { status: 'active' }],
    ['groups/class-1/members/teacher', { role: 'instructor', status: 'active' }],
    [
      'groups/class-1/members/student',
      { role: 'student', status: 'active', displayName: '陳同學', studentId: 'S123' },
    ],
  ]);
}

it('requires authentication for every mutation', async () => {
  const store = seedStore();
  const handlers = createLiveSessionHandlers({ db: store.db as never });
  for (const handler of Object.values(handlers)) {
    await expect(handler({ data: {} })).rejects.toMatchObject({ code: 'unauthenticated' });
  }
});

it.each([
  { groupId: '../other' },
  { groupId: '' },
  { requestId: 'a/b' },
  { requestId: null },
  { qrExpiryMinutes: 0 },
  { qrExpiryMinutes: 31 },
  { qrExpiryMinutes: 1.5 },
  { qrExpiryMinutes: '5' },
  { qrExpiryMinutes: Infinity },
  { classroomLat: 0 },
  { classroomLat: 91, classroomLng: 0 },
  { classroomLat: 0, classroomLng: 181 },
])('rejects malformed start input %j', async (data) => {
  const store = seedStore();
  const handlers = createLiveSessionHandlers({ db: store.db as never });
  await expect(
    handlers.startLiveSession({
      auth: { uid: 'teacher' },
      data: { groupId: 'class-1', requestId: 'attempt-1', ...data },
    }),
  ).rejects.toMatchObject({ code: 'invalid-argument' });
  expect(store.docs.size).toBe(5);
});

it.each([
  { role: 'instructor', status: 'inactive' },
  { role: 'instructor' },
  { role: 'student', status: 'active' },
  { role: 'admin', status: 'active' },
])('rejects start without a current active instructor role: %j', async (member) => {
  const store = seedStore();
  store.docs.set('groups/class-1/members/teacher', member);
  const handlers = createLiveSessionHandlers({ db: store.db as never });
  await expect(
    handlers.startLiveSession({
      auth: { uid: 'teacher' },
      data: { groupId: 'class-1', requestId: 'attempt-1' },
    }),
  ).rejects.toMatchObject({ code: 'permission-denied' });
});

describe('live attendance session handlers', () => {
  let store: ReturnType<typeof seedStore>;
  let handlers: ReturnType<typeof createLiveSessionHandlers>;
  let time: number;
  let notifyStarted: ReturnType<typeof vi.fn>;
  let warn: ReturnType<typeof vi.fn>;
  let logger: { warn: (...args: unknown[]) => void };

  function startRequest(data: Record<string, unknown> = {}, uid = 'teacher') {
    return {
      auth: { uid },
      data: { groupId: 'class-1', requestId: 'attempt-1', ...data },
    };
  }
  function sessionRequest(
    session: { sessionId: string; qrToken: string },
    data: Record<string, unknown> = {},
    uid = 'student',
  ) {
    return {
      auth: { uid },
      data: { groupId: 'class-1', sessionId: session.sessionId, qrToken: session.qrToken, ...data },
    };
  }
  function path(session: { sessionId: string }, collection: string) {
    return `groups/class-1/${collection}/${session.sessionId}`;
  }

  beforeEach(() => {
    store = seedStore();
    time = Date.parse('2026-10-07T03:00:00Z');
    notifyStarted = vi.fn();
    warn = vi.fn();
    logger = { warn: warn as (...args: unknown[]) => void };
    handlers = createLiveSessionHandlers({
      db: store.db as never,
      now: () => time,
      notifyStarted: notifyStarted as never,
      logger,
    });
  });

  it('revoked school membership blocks new sessions, QR replay, check-in and closure', async () => {
    const session = await handlers.startLiveSession(startRequest());
    store.docs.delete('schools/school-1/members/teacher');
    store.docs.set('schools/school-1/members/student', { status: 'inactive' });
    for (const action of [
      () => handlers.startLiveSession(startRequest()),
      () => handlers.startLiveSession(startRequest({ requestId: 'another-session' })),
      () => handlers.joinLiveSession(sessionRequest(session)),
      () => handlers.endLiveSession(sessionRequest(session, {}, 'teacher')),
    ]) {
      await expect(action()).rejects.toMatchObject({ code: 'permission-denied' });
    }
    expect(store.docs.get(path(session, 'liveSessions'))?.active).toBe(true);
    expect(store.docs.get(path(session, 'attendanceSessions'))?.attendeeCount).toBe(0);
  });

  it('creates synchronized public metadata and private token, preserving zero coordinates', async () => {
    const result = await handlers.startLiveSession(
      startRequest({ classroomLat: 0, classroomLng: 0 }),
    );
    const live = store.docs.get(path(result, 'liveSessions'));
    const attendance = store.docs.get(path(result, 'attendanceSessions'));
    const secret = store.docs.get(path(result, 'liveSessionSecrets'));
    expect(live).toMatchObject({
      schemaVersion: 2,
      sessionId: result.sessionId,
      groupId: 'class-1',
      teacherId: 'teacher',
      attendeeCount: 0,
      location: { lat: 0, lng: 0, radiusM: 100 },
    });
    expect((live?.startedAt as { toMillis: () => number }).toMillis()).toBe(
      (attendance?.startedAt as { toMillis: () => number }).toMillis(),
    );
    expect((live?.qrExpiresAt as { toMillis: () => number }).toMillis()).toBe(time + 300_000);
    expect(secret?.qrToken).toBe(result.qrToken);
    expect(live?.qrToken).toBeUndefined();
    expect(attendance?.qrToken).toBeUndefined();
    expect(live?.attendees).toBeUndefined();
    expect(attendance?.attendees).toBeUndefined();
  });

  it('a failed transaction leaves no partial session or notification', async () => {
    store.failNextCommit();
    await expect(handlers.startLiveSession(startRequest())).rejects.toThrow('commit unavailable');
    expect(store.docs.size).toBe(5);
    expect(notifyStarted).not.toHaveBeenCalled();
  });

  it('notification failure cannot mask committed success or duplicate a retry', async () => {
    notifyStarted.mockRejectedValue(
      Object.assign(new Error('delivery unavailable'), { code: 'unavailable' }),
    );
    const first = await handlers.startLiveSession(startRequest());
    time += 60_000;
    const second = await handlers.startLiveSession(startRequest());
    expect(second).toEqual({ ...first, reused: true });
    expect(store.docs.size).toBe(8);
    expect(notifyStarted).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledTimes(1);
  });

  it('same request key cannot silently change the session settings', async () => {
    await handlers.startLiveSession(startRequest());
    await expect(
      handlers.startLiveSession(startRequest({ qrExpiryMinutes: 10 })),
    ).rejects.toMatchObject({
      code: 'already-exists',
    });
  });

  it('request keys are scoped to the instructor and optional for older callers', async () => {
    store.docs.set('schools/school-1/members/other-teacher', { status: 'active' });
    store.docs.set('groups/class-1/members/other-teacher', { status: 'active', role: 'owner' });
    const first = await handlers.startLiveSession(startRequest());
    const second = await handlers.startLiveSession(startRequest({}, 'other-teacher'));
    const oldClient = await handlers.startLiveSession(startRequest({ requestId: undefined }));
    expect(new Set([first.sessionId, second.sessionId, oldClient.sessionId]).size).toBe(3);
    expect(store.docs.get(path(first, 'liveSessions'))?.active).toBe(false);
    expect(store.docs.get(path(second, 'liveSessions'))?.active).toBe(false);
    expect(store.docs.get(path(oldClient, 'liveSessions'))?.active).toBe(true);
  });

  it('opening a new session for the same class ends the previous one and leaves other classes open', async () => {
    store.docs.set('groups/class-2', { name: '資料結構', schoolId: 'school-1' });
    store.docs.set('groups/class-2/members/teacher', { role: 'instructor', status: 'active' });
    const classA = await handlers.startLiveSession(startRequest({ requestId: 'class-a' }));
    const classB = await handlers.startLiveSession(
      startRequest({ groupId: 'class-2', requestId: 'class-b' }),
    );
    const nextA = await handlers.startLiveSession(startRequest({ requestId: 'class-a-next' }));
    expect(store.docs.get(path(classA, 'liveSessions'))?.active).toBe(false);
    expect(store.docs.get(path(classA, 'attendanceSessions'))?.active).toBe(false);
    expect(
      (
        store.docs.get(path(classA, 'liveSessions'))?.endedAt as { toMillis: () => number }
      ).toMillis(),
    ).toBe(
      (
        store.docs.get(path(classA, 'attendanceSessions'))?.endedAt as { toMillis: () => number }
      ).toMillis(),
    );
    expect(store.docs.get(`groups/class-2/liveSessions/${classB.sessionId}`)?.active).toBe(true);
    expect(store.docs.get(`groups/class-2/attendanceSessions/${classB.sessionId}`)?.active).toBe(
      true,
    );
    expect(store.docs.get(path(nextA, 'liveSessions'))?.active).toBe(true);
    expect(store.docs.get(path(nextA, 'attendanceSessions'))?.active).toBe(true);
  });

  it('ending one session does not close another class or another leftover session', async () => {
    store.docs.set('groups/class-2', { name: '資料結構', schoolId: 'school-1' });
    store.docs.set('groups/class-2/members/teacher', { role: 'instructor', status: 'active' });
    const classA = await handlers.startLiveSession(startRequest());
    const leftover = {
      schemaVersion: 2,
      sessionId: 'session_leftover',
      groupId: 'class-1',
      teacherId: 'teacher',
      startedAt: { toMillis: () => time - 1000 },
      endedAt: null,
      active: true,
      qrExpiresAt: { toMillis: () => time + 300_000 },
      attendeeCount: 0,
    };
    store.docs.set('groups/class-1/liveSessions/session_leftover', { ...leftover, reactions: {} });
    store.docs.set('groups/class-1/attendanceSessions/session_leftover', {
      ...leftover,
      liveSessionId: 'session_leftover',
      attendanceMode: 'qr',
      source: 'live_session',
      qrEnabled: true,
    });
    const classB = await handlers.startLiveSession(
      startRequest({ groupId: 'class-2', requestId: 'class-b' }),
    );
    await handlers.endLiveSession(sessionRequest(classA, {}, 'teacher'));
    expect(store.docs.get(path(classA, 'liveSessions'))?.active).toBe(false);
    expect(store.docs.get(path(classA, 'attendanceSessions'))?.active).toBe(false);
    expect(store.docs.get('groups/class-1/liveSessions/session_leftover')?.active).toBe(true);
    expect(store.docs.get('groups/class-1/attendanceSessions/session_leftover')?.active).toBe(true);
    expect(store.docs.get(`groups/class-2/liveSessions/${classB.sessionId}`)?.active).toBe(true);
    expect(store.docs.get(`groups/class-2/attendanceSessions/${classB.sessionId}`)?.active).toBe(
      true,
    );
  });

  it('end is atomic and repeated starts and ends never reopen or retime a completed session', async () => {
    const session = await handlers.startLiveSession(startRequest());
    time += 1000;
    await handlers.endLiveSession(sessionRequest(session, {}, 'teacher'));
    const endedAt = (
      store.docs.get(path(session, 'liveSessions'))?.endedAt as { toMillis: () => number }
    ).toMillis();
    time += 2000;
    expect(await handlers.endLiveSession(sessionRequest(session, {}, 'teacher'))).toEqual({
      success: true,
      alreadyEnded: true,
    });
    expect(await handlers.startLiveSession(startRequest())).toMatchObject({
      active: false,
      reused: true,
      sessionId: session.sessionId,
    });
    expect(
      (
        store.docs.get(path(session, 'liveSessions'))?.endedAt as { toMillis: () => number }
      ).toMillis(),
    ).toBe(endedAt);
    expect(
      (
        store.docs.get(path(session, 'attendanceSessions'))?.endedAt as { toMillis: () => number }
      ).toMillis(),
    ).toBe(endedAt);
  });

  it('ending requires both current instructor membership and original ownership', async () => {
    const session = await handlers.startLiveSession(startRequest());
    store.docs.set('schools/school-1/members/other-teacher', { status: 'active' });
    store.docs.set('groups/class-1/members/other-teacher', {
      status: 'active',
      role: 'instructor',
    });
    await expect(
      handlers.endLiveSession(sessionRequest(session, {}, 'other-teacher')),
    ).rejects.toMatchObject({
      code: 'permission-denied',
    });
    store.docs.set('groups/class-1/members/teacher', { status: 'inactive', role: 'instructor' });
    await expect(
      handlers.endLiveSession(sessionRequest(session, {}, 'teacher')),
    ).rejects.toMatchObject({
      code: 'permission-denied',
    });
    expect(store.docs.get(path(session, 'liveSessions'))?.active).toBe(true);
  });

  it('rejects a broken canonical pair rather than fabricating attendance metadata', async () => {
    const session = await handlers.startLiveSession(startRequest());
    store.docs.delete(path(session, 'attendanceSessions'));
    await expect(
      handlers.endLiveSession(sessionRequest(session, {}, 'teacher')),
    ).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    await expect(handlers.startLiveSession(startRequest())).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(store.docs.get(path(session, 'liveSessions'))?.active).toBe(true);
  });

  it.each([undefined, '', 'wrong-token-long-enough'])(
    'requires a correct QR token, received %s',
    async (qrToken) => {
      const session = await handlers.startLiveSession(startRequest());
      await expect(
        handlers.joinLiveSession(sessionRequest(session, { qrToken })),
      ).rejects.toMatchObject({
        code: qrToken ? 'permission-denied' : 'invalid-argument',
      });
      expect(store.docs.get(path(session, 'liveSessions'))?.attendeeCount).toBe(0);
    },
  );

  it('rejects tokens at their exact expiry boundary and legacy publicly exposed tokens', async () => {
    const session = await handlers.startLiveSession(startRequest());
    time += 300_000;
    await expect(handlers.joinLiveSession(sessionRequest(session))).rejects.toMatchObject({
      code: 'deadline-exceeded',
    });
    time -= 1000;
    store.docs.delete(path(session, 'liveSessionSecrets'));
    const live = store.docs.get(path(session, 'liveSessions'));
    if (live) live.qrToken = session.qrToken;
    await expect(handlers.joinLiveSession(sessionRequest(session))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
  });

  it('students outside the group or with revoked membership cannot join with a valid token', async () => {
    const session = await handlers.startLiveSession(startRequest());
    await expect(
      handlers.joinLiveSession(sessionRequest(session, {}, 'outsider')),
    ).rejects.toMatchObject({
      code: 'permission-denied',
    });
    store.docs.set('groups/class-1/members/student', { status: 'inactive', role: 'student' });
    await expect(handlers.joinLiveSession(sessionRequest(session))).rejects.toMatchObject({
      code: 'permission-denied',
    });
  });

  it('confirmed attendance keeps its original timestamp, identity and count on retries', async () => {
    const session = await handlers.startLiveSession(startRequest());
    const first = await handlers.joinLiveSession(
      sessionRequest(session, { displayName: 'Forged', studentId: 'Forged' }),
    );
    time += 5000;
    const second = await handlers.joinLiveSession(sessionRequest(session));
    expect(second).toEqual({ ...first, alreadyJoined: true });
    expect(
      store.docs.get(`${path(session, 'attendanceSessions')}/attendanceRecords/student`),
    ).toMatchObject({
      uid: 'student',
      displayName: '陳同學',
      studentId: 'S123',
      status: 'present',
      source: 'qr',
    });
    expect(store.docs.get(path(session, 'liveSessions'))?.attendeeCount).toBe(1);
    expect(store.docs.get(path(session, 'attendanceSessions'))?.attendeeCount).toBe(1);
    time += 300_000;
    await expect(handlers.joinLiveSession(sessionRequest(session))).resolves.toEqual({
      ...first,
      alreadyJoined: true,
    });
    expect(store.docs.get(path(session, 'attendanceSessions'))?.attendeeCount).toBe(1);
  });

  it('a lost receipt is recoverable after closing, without changing the record or either counter', async () => {
    const session = await handlers.startLiveSession(startRequest());
    const first = await handlers.joinLiveSession(sessionRequest(session));
    await handlers.endLiveSession(sessionRequest(session, {}, 'teacher'));
    time += 300_000;
    const before = new Map(store.docs);
    await expect(handlers.joinLiveSession(sessionRequest(session))).resolves.toEqual({
      ...first,
      alreadyJoined: true,
    });
    expect(store.docs).toEqual(before);
  });

  it.each(['inactive', 'deleted'])(
    'a confirmed receipt remains inaccessible after membership becomes %s',
    async (status) => {
      const session = await handlers.startLiveSession(startRequest());
      await handlers.joinLiveSession(sessionRequest(session));
      time += 300_000;
      store.docs.set('groups/class-1/members/student', { status, role: 'student' });
      await expect(handlers.joinLiveSession(sessionRequest(session))).rejects.toMatchObject({
        code: 'permission-denied',
      });
      expect(store.docs.get(path(session, 'attendanceSessions'))?.attendeeCount).toBe(1);
    },
  );

  it('recovering a receipt still requires the matching private token and current membership', async () => {
    const session = await handlers.startLiveSession(startRequest());
    await handlers.joinLiveSession(sessionRequest(session));
    time += 300_000;
    await expect(
      handlers.joinLiveSession(sessionRequest(session, { qrToken: 'wrong-token-long-enough' })),
    ).rejects.toMatchObject({ code: 'permission-denied' });
    store.docs.delete('groups/class-1/members/student');
    await expect(handlers.joinLiveSession(sessionRequest(session))).rejects.toMatchObject({
      code: 'permission-denied',
    });
  });

  it('another active member cannot recover the first student receipt after expiry', async () => {
    const session = await handlers.startLiveSession(startRequest());
    await handlers.joinLiveSession(sessionRequest(session));
    store.docs.set('schools/school-1/members/other-student', { status: 'active' });
    store.docs.set('groups/class-1/members/other-student', { status: 'active', role: 'student' });
    time += 300_000;
    await expect(
      handlers.joinLiveSession(sessionRequest(session, { uid: 'student' }, 'other-student')),
    ).rejects.toMatchObject({ code: 'deadline-exceeded' });
    expect(
      store.docs.has(`${path(session, 'attendanceSessions')}/attendanceRecords/other-student`),
    ).toBe(false);
    expect(store.docs.get(path(session, 'attendanceSessions'))?.attendeeCount).toBe(1);
  });

  it.each([
    { uid: 'other-student' },
    { groupId: 'other-class' },
    { sessionId: 'other-session' },
    { status: 'absent', reviewedBy: 'teacher' },
    { checkedInAt: null },
  ])('does not return or overwrite a mismatched or teacher-adjusted receipt: %j', async (patch) => {
    const session = await handlers.startLiveSession(startRequest());
    await handlers.joinLiveSession(sessionRequest(session));
    time += 300_000;
    const recordPath = `${path(session, 'attendanceSessions')}/attendanceRecords/student`;
    const adjusted = { ...store.docs.get(recordPath), ...patch };
    store.docs.set(recordPath, adjusted);
    await expect(handlers.joinLiveSession(sessionRequest(session))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(store.docs.get(recordPath)).toEqual(adjusted);
    expect(store.docs.get(path(session, 'attendanceSessions'))?.attendeeCount).toBe(1);
  });

  it('a receipt cannot bypass missing canonical documents or private secrets', async () => {
    const session = await handlers.startLiveSession(startRequest());
    await handlers.joinLiveSession(sessionRequest(session));
    time += 300_000;
    for (const collection of ['liveSessions', 'attendanceSessions', 'liveSessionSecrets']) {
      const documentPath = path(session, collection);
      const original = store.docs.get(documentPath);
      store.docs.delete(documentPath);
      await expect(handlers.joinLiveSession(sessionRequest(session))).rejects.toMatchObject({
        code: 'failed-precondition',
      });
      store.docs.set(documentPath, original!);
    }
  });

  it('joins after completion do not create records or change either counter', async () => {
    const session = await handlers.startLiveSession(startRequest());
    await handlers.endLiveSession(sessionRequest(session, {}, 'teacher'));
    await expect(handlers.joinLiveSession(sessionRequest(session))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(store.docs.has(`${path(session, 'attendanceSessions')}/attendanceRecords/student`)).toBe(
      false,
    );
    expect(store.docs.get(path(session, 'liveSessions'))?.attendeeCount).toBe(0);
    expect(store.docs.get(path(session, 'attendanceSessions'))?.attendeeCount).toBe(0);
  });

  it('throws HttpsError for unauthenticated callers', async () => {
    await expect(handlers.joinLiveSession({ data: {} })).rejects.toBeInstanceOf(HttpsError);
  });
});

describe('audited instructor attendance correction', () => {
  function setup() {
    const store = seedStore();
    const handlers = createLiveSessionHandlers({
      db: store.db as never,
      now: () => Date.parse('2026-10-27T03:00:00Z'),
    });
    const start = () =>
      handlers.startLiveSession({
        auth: { uid: 'teacher' },
        data: { groupId: 'class-1', requestId: 'start-correction-test' },
      });
    const correction = (sessionId: string, data: Record<string, unknown> = {}, uid = 'teacher') =>
      handlers.correctAttendanceRecord({
        auth: { uid },
        data: {
          groupId: 'class-1',
          sessionId,
          studentUid: 'student',
          status: 'absent',
          reason: '授課教師已查核課堂情況',
          requestId: 'adjustment-1',
          ...data,
        },
      });
    return { store, handlers, start, correction };
  }

  it('records an explicit absence and durable reason without changing present-counts', async () => {
    const { store, start, correction, handlers } = setup();
    const session = await start();
    await handlers.endLiveSession({
      auth: { uid: 'teacher' },
      data: { groupId: 'class-1', sessionId: session.sessionId },
    });
    const result = await correction(session.sessionId);
    expect(result).toMatchObject({ success: true, reused: false, status: 'absent' });
    expect(store.docs.get(`groups/class-1/attendanceSessions/${session.sessionId}`)?.attendeeCount).toBe(0);
    expect(store.docs.get(
      `groups/class-1/attendanceSessions/${session.sessionId}/attendanceRecords/student`,
    )).toMatchObject({ status: 'absent', source: 'manual', checkedInAt: null });
    expect([...store.docs.keys()].filter((key) => key.includes('/attendanceCorrections/')))
      .toHaveLength(1);
  });

  it('prevents students from correcting records and rejects reusing an operation with changes', async () => {
    const { store, start, correction } = setup();
    const session = await start();
    await expect(correction(session.sessionId, {}, 'student'))
      .rejects.toMatchObject({ code: 'permission-denied' });
    await correction(session.sessionId, { status: 'present' });
    const again = await correction(session.sessionId, { status: 'present' });
    expect(again).toMatchObject({ success: true, reused: true });
    await expect(correction(session.sessionId, { status: 'late' }))
      .rejects.toMatchObject({ code: 'already-exists' });
    expect(store.docs.get(`groups/class-1/liveSessions/${session.sessionId}`)?.attendeeCount).toBe(1);
  });

  it('does not finalize an absence while QR sign-in remains active', async () => {
    const { store, start, correction } = setup();
    const session = await start();
    await expect(correction(session.sessionId))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect([...store.docs.keys()].filter((key) => key.includes('/attendanceCorrections/')))
      .toHaveLength(0);
  });

  it('does not persist audit or partial attendance on an aborted transaction', async () => {
    const { store, start, correction, handlers } = setup();
    const session = await start();
    await handlers.endLiveSession({
      auth: { uid: 'teacher' },
      data: { groupId: 'class-1', sessionId: session.sessionId },
    });
    store.failNextCommit();
    await expect(correction(session.sessionId)).rejects.toThrow('commit unavailable');
    expect([...store.docs.keys()].filter((key) => key.includes('/attendanceCorrections/')))
      .toHaveLength(0);
  });

  it.each([
    ['schools/school-1/members/teacher', null],
    ['schools/school-1/members/student', null],
    ['schools/school-1/members/teacher', { status: 'inactive' }],
    ['schools/school-1/members/student', { status: 'inactive' }],
    ['users/teacher', { accountDeletionInProgress: true }],
    ['users/student', { accountDeletionInProgress: true }],
    ['users/teacher', { status: 'deleted' }],
    ['users/student', { status: 'deleted' }],
  ] as const)('refuses revoked school/account access at %s', async (documentPath, replacement) => {
    const { store, start, correction } = setup();
    const session = await start();
    if (replacement === null) store.docs.delete(documentPath);
    else store.docs.set(documentPath, replacement);
    const before = new Map(store.docs);
    await expect(correction(session.sessionId, { status: 'present' }))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(store.docs).toEqual(before);
  });

  it('rechecks school membership before recovering an already committed correction', async () => {
    const { store, start, correction } = setup();
    const session = await start();
    await correction(session.sessionId, { status: 'present' });
    store.docs.set('schools/school-1/members/teacher', { status: 'inactive' });
    const before = new Map(store.docs);
    await expect(correction(session.sessionId, { status: 'present' }))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(store.docs).toEqual(before);
  });

  it.each([
    null,
    { type: 'course' },
    { type: 'club', schoolId: 'school-1' },
    { type: 'course', schoolId: '../school-1' },
  ])('rejects a missing or malformed course scope: %j', async (course) => {
    const { store, start, correction } = setup();
    const session = await start();
    if (course === null) store.docs.delete('groups/class-1');
    else store.docs.set('groups/class-1', course);
    const before = new Map(store.docs);
    await expect(correction(session.sessionId, { status: 'present' }))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(store.docs).toEqual(before);
  });

  it.each([null, '0', false])('does not coerce invalid counters %j', async (count) => {
    const { store, start, correction } = setup();
    const session = await start();
    store.docs.get(`groups/class-1/liveSessions/${session.sessionId}`)!.attendeeCount = count;
    store.docs.get(`groups/class-1/attendanceSessions/${session.sessionId}`)!.attendeeCount = count;
    const before = new Map(store.docs);
    await expect(correction(session.sessionId, { status: 'present' }))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(store.docs).toEqual(before);
  });
});

describe('replacing an active session is bound to the sessions the instructor confirmed', () => {
  let store: ReturnType<typeof seedStore>;
  let handlers: ReturnType<typeof createLiveSessionHandlers>;
  let time: number;
  const contract = (ids: unknown) => ({ activeSessionContract: 1, expectedActiveSessionIds: ids });
  const start = (data: Record<string, unknown> = {}, uid = 'teacher') =>
    handlers.startLiveSession({ auth: { uid }, data: { groupId: 'class-1', ...data } });
  const live = (id: string) => store.docs.get(`groups/class-1/liveSessions/${id}`);
  const attendance = (id: string) => store.docs.get(`groups/class-1/attendanceSessions/${id}`);
  const reactivate = (id: string) => {
    store.docs.set(`groups/class-1/liveSessions/${id}`, { ...live(id), active: true, endedAt: null });
    store.docs.set(`groups/class-1/attendanceSessions/${id}`, {
      ...attendance(id),
      active: true,
      endedAt: null,
    });
  };

  beforeEach(() => {
    store = seedStore();
    time = Date.parse('2026-10-07T03:00:00Z');
    handlers = createLiveSessionHandlers({ db: store.db as never, now: () => time });
    for (const uid of ['teacher-a', 'teacher-b']) {
      store.docs.set(`schools/school-1/members/${uid}`, { status: 'active' });
      store.docs.set(`groups/class-1/members/${uid}`, { role: 'instructor', status: 'active' });
    }
  });

  it('confirming A while A is active closes exactly A and opens the new session', async () => {
    const a = await start({ requestId: 'a' }, 'teacher-a');
    const next = await start({ requestId: 'next', ...contract([a.sessionId]) });
    expect(next).toMatchObject({ success: true, active: true, reused: false });
    expect(live(a.sessionId)?.active).toBe(false);
    expect(attendance(a.sessionId)?.active).toBe(false);
    expect(live(next.sessionId)?.active).toBe(true);
  });

  it('expecting none while none is active opens the session', async () => {
    await expect(start({ requestId: 'next', ...contract([]) })).resolves.toMatchObject({
      success: true,
      active: true,
    });
  });

  it('confirming A after A was replaced by B rejects with zero writes', async () => {
    const a = await start({ requestId: 'a' }, 'teacher-a');
    const b = await start({ requestId: 'b' }, 'teacher-b');
    expect(live(a.sessionId)?.active).toBe(false);
    const before = new Map(store.docs);
    await expect(start({ requestId: 'next', ...contract([a.sessionId]) })).rejects.toMatchObject({
      code: 'aborted',
    });
    expect(store.docs).toEqual(before);
    expect(live(b.sessionId)?.active).toBe(true);
  });

  it('expecting none after B opened rejects with zero writes', async () => {
    const b = await start({ requestId: 'b' }, 'teacher-b');
    const before = new Map(store.docs);
    await expect(start({ requestId: 'next', ...contract([]) })).rejects.toMatchObject({
      code: 'aborted',
    });
    expect(store.docs).toEqual(before);
    expect(live(b.sessionId)?.active).toBe(true);
  });

  it('confirming A while A and B are both active rejects with zero writes', async () => {
    const a = await start({ requestId: 'a' }, 'teacher-a');
    const b = await start({ requestId: 'b' }, 'teacher-b');
    reactivate(a.sessionId);
    const before = new Map(store.docs);
    await expect(start({ requestId: 'next', ...contract([a.sessionId]) })).rejects.toMatchObject({
      code: 'aborted',
    });
    expect(store.docs).toEqual(before);
    expect(live(a.sessionId)?.active).toBe(true);
    expect(live(b.sessionId)?.active).toBe(true);
  });

  it('a lost receipt is retried with the same key and payload without closing later sessions', async () => {
    const a = await start({ requestId: 'a' }, 'teacher-a');
    const first = await start({ requestId: 'next', ...contract([a.sessionId]) });
    // 回覆遺失後另一位教師開了 B（新版用戶端，確認過目前的場次）。
    time += 60_000;
    const b = await start({ requestId: 'b', ...contract([first.sessionId]) }, 'teacher-b');
    reactivate(first.sessionId);
    const before = new Map(store.docs);
    const retry = await start({ requestId: 'next', ...contract([a.sessionId]) });
    expect(retry).toEqual({ ...first, reused: true });
    expect(store.docs).toEqual(before);
    expect(live(b.sessionId)?.active).toBe(true);
    // 新的確認不能沿用已送出的識別碼。
    await expect(start({ requestId: 'next', ...contract([b.sessionId]) })).rejects.toMatchObject({
      code: 'already-exists',
    });
    await expect(start({ requestId: 'next' })).rejects.toMatchObject({ code: 'already-exists' });
  });

  it('older callers without the precondition keep closing every other active session', async () => {
    const a = await start({ requestId: 'a' }, 'teacher-a');
    const b = await start({ requestId: 'b' }, 'teacher-b');
    reactivate(a.sessionId);
    const next = await start({ requestId: 'next' });
    expect(live(a.sessionId)?.active).toBe(false);
    expect(live(b.sessionId)?.active).toBe(false);
    expect(live(next.sessionId)?.active).toBe(true);
  });

  it.each([
    { activeSessionContract: 1 },
    { expectedActiveSessionIds: [] },
    { activeSessionContract: 2, expectedActiveSessionIds: [] },
    { activeSessionContract: 1, expectedActiveSessionIds: null },
    { activeSessionContract: 1, expectedActiveSessionIds: ['a/b'] },
    { activeSessionContract: 1, expectedActiveSessionIds: ['x', 'x'] },
  ])('rejects a malformed precondition %j', async (data) => {
    const before = new Map(store.docs);
    await expect(start({ requestId: 'next', ...data })).rejects.toMatchObject({
      code: 'invalid-argument',
    });
    expect(store.docs).toEqual(before);
  });

  it('a non-instructor cannot use the precondition to bypass the role check', async () => {
    await expect(start({ requestId: 'next', ...contract([]) }, 'student')).rejects.toMatchObject({
      code: 'permission-denied',
    });
  });
  const seedSession = (id: string, fields: Record<string, unknown>) => {
    for (const name of ['liveSessions', 'attendanceSessions']) {
      store.docs.set(`groups/class-1/${name}/${id}`, { groupId: 'class-1', sessionId: id, ...fields });
    }
  };
  const at = (millis: number) => ({ toMillis: () => millis, toDate: () => new Date(millis) });
  const seedOlderThanWindow = () => {
    seedSession('stale', { schemaVersion: 2, active: true, teacherId: 'teacher-a', startedAt: at(1) });
    for (let index = 0; index < 50; index += 1) {
      seedSession(`ended-${index}`, {
        schemaVersion: 2,
        active: false,
        teacherId: 'teacher-a',
        startedAt: at(1_000 + index),
      });
    }
  };

  const summary = (uid = 'teacher', groupId = 'class-1') =>
    handlers.listActiveAttendanceSessions({ auth: { uid }, data: { groupId } });

  it('an unconfirmed hidden legacy session is never closed by the new contract', async () => {
    seedSession('legacy', { schemaVersion: 1, active: true, teacherId: 'teacher-a' });
    const before = new Map(store.docs);
    await expect(start({ requestId: 'next', ...contract([]) })).rejects.toMatchObject({ code: 'aborted' });
    expect(store.docs).toEqual(before);
    expect(live('legacy')?.active).toBe(true);
    expect(attendance('legacy')?.active).toBe(true);
  });

  it('confirming A while A and a hidden legacy session are active rejects with zero writes', async () => {
    const a = await start({ requestId: 'a', ...contract([]) }, 'teacher-a');
    seedSession('legacy', { schemaVersion: 1, active: true, teacherId: 'teacher-a' });
    const before = new Map(store.docs);
    await expect(start({ requestId: 'next', ...contract([a.sessionId]) })).rejects.toMatchObject({
      code: 'aborted',
    });
    expect(store.docs).toEqual(before);
    expect(live(a.sessionId)?.active).toBe(true);
    expect(live('legacy')?.active).toBe(true);
  });

  it('an unconfirmed session older than the newest 50 is never closed by the new contract', async () => {
    seedOlderThanWindow();
    const before = new Map(store.docs);
    await expect(start({ requestId: 'next', ...contract([]) })).rejects.toMatchObject({ code: 'aborted' });
    expect(store.docs).toEqual(before);
    expect(live('stale')?.active).toBe(true);
  });

  it('the summary lists hidden legacy and out-of-window sessions, and confirming that full set replaces them', async () => {
    seedOlderThanWindow();
    seedSession('legacy', {
      schemaVersion: 1,
      active: true,
      teacherId: 'teacher-b',
      startedAt: at(500),
      title: '  第三週  ',
      qrToken: 'public-legacy-token',
    });
    const a = await start({ requestId: 'a', ...contract(['legacy', 'stale']) }, 'teacher-a');
    expect(live('legacy')?.active).toBe(false);
    seedSession('legacy', { schemaVersion: 1, active: true, teacherId: 'teacher-b', startedAt: at(500), title: '  第三週  ', qrToken: 'public-legacy-token' });
    seedSession('stale', { schemaVersion: 2, active: true, teacherId: 'teacher-a', startedAt: at(1) });
    store.docs.set('groups/class-1/members/teacher-b', {
      role: 'instructor',
      status: 'active',
      displayName: '王老師',
      email: 'wang@example.edu',
    });
    const result = await summary();
    expect(result).toMatchObject({ success: true, total: 3, complete: true, limit: 50, blocked: null });
    expect(result.sessions.map((entry: { id: string; own: boolean; status: string }) => entry.id)).toEqual(['stale', 'legacy', a.sessionId]);
    expect(result.sessions[1]).toEqual({
      id: 'legacy',
      schemaVersion: 1,
      startedAt: new Date(500).toISOString(),
      teacherId: 'teacher-b',
      teacherName: '王老師',
      title: '第三週',
      own: false,
      status: 'ok',
    });
    expect(JSON.stringify(result)).not.toMatch(/qrToken|public-legacy-token|wang@example/);
    const next = await start({ requestId: 'next', ...contract(result.sessions.map((entry: { id: string; own: boolean; status: string }) => entry.id)) });
    expect(next).toMatchObject({ success: true, active: true, reused: false });
    for (const id of ['stale', 'legacy', a.sessionId]) {
      expect(live(id)?.active).toBe(false);
      expect(attendance(id)?.active).toBe(false);
    }
    expect((await summary()).sessions.map((entry: { id: string; own: boolean; status: string }) => entry.id)).toEqual([next.sessionId]);
  });

  it('the summary is limited to the caller course and requires the same instructor and school checks', async () => {
    seedSession('legacy', { schemaVersion: 1, active: true, teacherId: 'teacher-a', startedAt: at(5) });
    store.docs.set('groups/class-9', { name: '他校課程', type: 'course', schoolId: 'school-9' });
    store.docs.set('groups/class-9/members/outsider', { role: 'instructor', status: 'active' });
    store.docs.set('schools/school-9/members/outsider', { status: 'active' });
    for (const name of ['liveSessions', 'attendanceSessions']) {
      store.docs.set(`groups/class-9/${name}/other-school`, {
        schemaVersion: 2,
        active: true,
        teacherId: 'outsider',
        startedAt: at(9),
      });
    }
    const own = await summary('teacher');
    expect(own.sessions.map((entry: { id: string; own: boolean; status: string }) => entry.id)).toEqual(['legacy']);
    await expect(summary('outsider')).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(summary('teacher', 'class-9')).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(summary('student')).rejects.toMatchObject({ code: 'permission-denied' });
    await expect(
      handlers.listActiveAttendanceSessions({ data: { groupId: 'class-1' } }),
    ).rejects.toMatchObject({ code: 'unauthenticated' });
    await expect(summary('teacher', '../class-9')).rejects.toMatchObject({ code: 'invalid-argument' });
    store.docs.set('groups/class-9/members/teacher', { role: 'instructor', status: 'active' });
    await expect(summary('teacher', 'class-9')).rejects.toMatchObject({ code: 'permission-denied' });
    store.docs.delete('schools/school-1/members/teacher');
    await expect(summary('teacher')).rejects.toMatchObject({ code: 'permission-denied' });
  });

  it('a malformed active pair is listed for repair, and the new contract aborts instead of closing anything', async () => {
    const a = await start({ requestId: 'a', ...contract([]) }, 'teacher-a');
    store.docs.set('groups/class-1/liveSessions/broken', { schemaVersion: 1, active: true, teacherId: 'teacher-b' });
    const result = await summary();
    expect(result.blocked).toBe('needs-repair');
    expect(result.sessions.find((entry: { id: string; own: boolean; status: string }) => entry.id === 'broken')).toMatchObject({ status: 'needs-repair' });
    const before = new Map(store.docs);
    await expect(start({ requestId: 'next', ...contract([a.sessionId, 'broken']) })).rejects.toMatchObject({
      code: 'aborted',
    });
    expect(store.docs).toEqual(before);
    // 舊版用戶端照舊回報需要管理員修復。
    await expect(start({ requestId: 'old' })).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(store.docs).toEqual(before);
  });

  // 開場教師只記在 teacherId（所有寫入版本皆同）；任一邊缺少或兩邊不同都要管理員修復。
  const teacherMismatchCases: Array<[string, Record<string, unknown>, Record<string, unknown>]> = [
    ['the two records name different teachers', { teacherId: 'teacher-b' }, { teacherId: 'teacher' }],
    ['the live record has no teacher', {}, { teacherId: 'teacher-b' }],
    ['the attendance record has no teacher', { teacherId: 'teacher-b' }, {}],
  ];
  const seedTeacherPair = (
    id: string,
    liveFields: Record<string, unknown>,
    attendanceFields: Record<string, unknown>,
  ) => {
    const base = { groupId: 'class-1', sessionId: id, schemaVersion: 2, active: true, startedAt: at(7) };
    store.docs.set(`groups/class-1/liveSessions/${id}`, { ...base, ...liveFields });
    store.docs.set(`groups/class-1/attendanceSessions/${id}`, { ...base, ...attendanceFields });
    store.docs.set('groups/class-1/members/teacher-b', { role: 'instructor', status: 'active', displayName: '王老師' });
  };

  it.each(teacherMismatchCases)('summary marks a pair for repair when %s, without naming a teacher', async (_, liveFields, attendanceFields) => {
    seedTeacherPair('split', liveFields, attendanceFields);
    const result = await summary();
    expect(result.blocked).toBe('needs-repair');
    expect(result.sessions).toEqual([
      expect.objectContaining({ id: 'split', status: 'needs-repair', teacherId: null, teacherName: null, own: false }),
    ]);
    expect(JSON.stringify(result)).not.toContain('王老師');
  });

  it.each(teacherMismatchCases)('starting aborts with zero writes when %s', async (_, liveFields, attendanceFields) => {
    seedTeacherPair('split', liveFields, attendanceFields);
    const before = new Map(store.docs);
    await expect(start({ requestId: 'next', ...contract(['split']) })).rejects.toMatchObject({ code: 'aborted' });
    expect(store.docs).toEqual(before);
  });

  it.each(teacherMismatchCases)('an older client gets failed-precondition with zero writes when %s', async (_, liveFields, attendanceFields) => {
    seedTeacherPair('split', liveFields, attendanceFields);
    const before = new Map(store.docs);
    // 與其他異常配對相同：回報需要管理員修復，不結束任何場次。
    await expect(start({ requestId: 'old' })).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(store.docs).toEqual(before);
  });

  it.each(teacherMismatchCases)('a lost receipt is still returned with zero writes when later %s', async (_, liveFields, attendanceFields) => {
    const first = await start({ requestId: 'next', ...contract([]) });
    seedTeacherPair('split', liveFields, attendanceFields);
    const before = new Map(store.docs);
    expect(await start({ requestId: 'next', ...contract([]) })).toEqual({ ...first, reused: true });
    expect(store.docs).toEqual(before);
  });

  it('legacy sessions written before schemaVersion with teacherId on both records stay closable', async () => {
    for (const name of ['liveSessions', 'attendanceSessions']) {
      store.docs.set(`groups/class-1/${name}/pre-v2`, { sessionId: 'pre-v2', teacherId: 'teacher-b', active: true });
    }
    const result = await summary();
    expect(result).toMatchObject({ blocked: null });
    expect(result.sessions).toEqual([
      expect.objectContaining({ id: 'pre-v2', schemaVersion: null, teacherId: 'teacher-b', own: false, status: 'ok' }),
    ]);
    await start({ requestId: 'next', ...contract(['pre-v2']) });
    expect(live('pre-v2')?.active).toBe(false);
    expect(attendance('pre-v2')?.active).toBe(false);
  });

  it('above the safe limit nothing is closed; the owner can end sessions one by one and then start', async () => {
    for (let index = 0; index < 51; index += 1) {
      seedSession(`leftover-${String(index).padStart(2, '0')}`, {
        schemaVersion: index % 2 ? 1 : 2,
        active: true,
        teacherId: 'teacher',
        startedAt: at(index + 1),
      });
    }
    const crowded = await summary();
    expect(crowded).toMatchObject({ complete: false, blocked: 'too-many', limit: 50 });
    expect(crowded.sessions).toHaveLength(50);
    expect(crowded.sessions.every((entry: { id: string; own: boolean; status: string }) => entry.own)).toBe(true);
    const before = new Map(store.docs);
    await expect(
      start({ requestId: 'next', ...contract(crowded.sessions.map((entry: { id: string; own: boolean; status: string }) => entry.id)) }),
    ).rejects.toMatchObject({ code: 'aborted' });
    expect(store.docs).toEqual(before);
    await expect(
      handlers.endLiveSession({ auth: { uid: 'teacher' }, data: { groupId: 'class-1', sessionId: 'leftover-01' } }),
    ).resolves.toMatchObject({ success: true, alreadyEnded: false });
    const ready = await summary();
    expect(ready).toMatchObject({ total: 50, complete: true, blocked: null });
    const next = await start({ requestId: 'next', ...contract(ready.sessions.map((entry: { id: string; own: boolean; status: string }) => entry.id)) });
    expect(next).toMatchObject({ success: true, active: true });
    expect(ready.sessions.every((entry: { id: string; own: boolean; status: string }) => live(entry.id)?.active === false)).toBe(true);
  });

  it('an old client starting between the summary and a new client start forces a re-confirmation', async () => {
    seedSession('legacy', { schemaVersion: 1, active: true, teacherId: 'teacher-a' });
    const reviewed = (await summary()).sessions.map((entry: { id: string; own: boolean; status: string }) => entry.id);
    expect(reviewed).toEqual(['legacy']);
    const old = await start({ requestId: 'old-client' }, 'teacher-b');
    expect(live('legacy')?.active).toBe(false);
    const before = new Map(store.docs);
    await expect(start({ requestId: 'next', ...contract(reviewed) })).rejects.toMatchObject({ code: 'aborted' });
    expect(store.docs).toEqual(before);
    expect(live(old.sessionId)?.active).toBe(true);
    const again = (await summary()).sessions.map((entry: { id: string; own: boolean; status: string }) => entry.id);
    const next = await start({ requestId: 'next-2', ...contract(again) });
    expect(live(old.sessionId)?.active).toBe(false);
    expect(live(next.sessionId)?.active).toBe(true);
  });

  it('a lost receipt retried after a hidden legacy session appears returns the receipt with zero writes', async () => {
    const first = await start({ requestId: 'next', ...contract([]) });
    seedSession('legacy', { schemaVersion: 1, active: true, teacherId: 'teacher-a' });
    const before = new Map(store.docs);
    expect(await start({ requestId: 'next', ...contract([]) })).toEqual({ ...first, reused: true });
    expect(store.docs).toEqual(before);
    expect(live('legacy')?.active).toBe(true);
  });

  it('confirming a session outside the newest 50 succeeds, because the summary shows it', async () => {
    seedOlderThanWindow();
    const next = await start({ requestId: 'next', ...contract(['stale']) });
    expect(next).toMatchObject({ success: true, active: true });
    expect(live('stale')?.active).toBe(false);
  });

});
