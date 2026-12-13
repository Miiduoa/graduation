jest.mock('firebase-admin/firestore', () => ({
  Timestamp: {
    fromMillis: (millis) => ({ toMillis: () => millis, toDate: () => new Date(millis) }),
  },
  FieldValue: { increment: (amount) => ({ incrementBy: amount }) },
}));

const { createLiveSessionHandlers } = require('./attendanceSessions');

function memoryStore() {
  const docs = new Map([
    ['groups/class-1', { name: '程式設計', type: 'course', schoolId: 'school-1' }],
    ['schools/school-1/members/teacher', { status: 'active' }],
    ['schools/school-1/members/student', { status: 'active' }],
    ['groups/class-1/members/teacher', { role: 'instructor', status: 'active' }],
    [
      'groups/class-1/members/student',
      { role: 'student', status: 'active', displayName: '陳同學', studentId: 'S123' },
    ],
  ]);
  const collectionRef = (colPath) => ({
    doc: (id) => ref(`${colPath}/${id}`),
    where: (field, op, value) => queryRef({ colPath, filters: [{ field, op, value }] }),
  });
  const queryRef = (query) => ({
    __query: true,
    ...query,
    where: (field, op, value) =>
      queryRef({ ...query, filters: [...query.filters, { field, op, value }] }),
    orderBy: (field, direction = 'asc') => queryRef({ ...query, order: { field, direction } }),
    limit: (count) => queryRef({ ...query, maximum: count }),
  });
  const ref = (path) => ({
    path,
    collection: (name) => collectionRef(`${path}/${name}`),
  });
  function snapshot(reference) {
    const value = docs.get(reference.path);
    return {
      id: reference.path.split('/').pop(),
      exists: value !== undefined,
      data: () => value,
      ref: reference,
    };
  }
  function querySnapshot(query) {
    const prefix = `${query.colPath}/`;
    let matches = [];
    for (const [path, value] of docs) {
      if (!path.startsWith(prefix) || path.slice(prefix.length).includes('/')) continue;
      if (query.filters.every(({ field, op, value: wanted }) => op === '==' && value?.[field] === wanted)) {
        if (query.order && value?.[query.order.field] === undefined) continue;
        matches.push(snapshot(ref(path)));
      }
    }
    if (query.order) {
      const key = (entry) => {
        const field = entry.data()[query.order.field];
        return typeof field?.toMillis === 'function' ? field.toMillis() : Number(field);
      };
      const direction = query.order.direction === 'desc' ? -1 : 1;
      matches.sort((left, right) => direction * (key(left) - key(right)));
    }
    if (query.maximum !== undefined) matches = matches.slice(0, query.maximum);
    return { docs: matches, empty: matches.length === 0, size: matches.length };
  }
  let failCommit = false;
  const db = {
    collection: (name) => collectionRef(name),
    async runTransaction(callback) {
      const writes = [];
      const transaction = {
        get: async (reference) => (reference.__query ? querySnapshot(reference) : snapshot(reference)),
        getAll: async (...refs) => refs.map((reference) => snapshot(reference)),
        create: (reference, value) => writes.push({ type: 'create', reference, value }),
        update: (reference, value) => writes.push({ type: 'update', reference, value }),
      };
      const result = await callback(transaction);
      if (failCommit) throw new Error('transaction unavailable');
      const committed = new Map(docs);
      for (const { type, reference, value } of writes) {
        if (type === 'create' && committed.has(reference.path)) throw new Error('already exists');
        if (type === 'update' && !committed.has(reference.path))
          throw new Error('missing document');
        const next = type === 'create' ? {} : { ...committed.get(reference.path) };
        for (const [key, field] of Object.entries(value)) {
          next[key] = field?.incrementBy ? (next[key] || 0) + field.incrementBy : field;
        }
        committed.set(reference.path, next);
      }
      docs.clear();
      for (const [path, value] of committed) docs.set(path, value);
      return result;
    },
  };
  return {
    db,
    docs,
    failNextCommit: () => {
      failCommit = true;
    },
  };
}

describe('live attendance session handlers', () => {
  let store;
  let handlers;
  let time;
  let notifyStarted;
  let logger;
  const startRequest = (data = {}, uid = 'teacher') => ({
    auth: { uid },
    data: { groupId: 'class-1', requestId: 'attempt-1', ...data },
  });
  const sessionRequest = (session, data = {}, uid = 'student') => ({
    auth: { uid },
    data: { groupId: 'class-1', sessionId: session.sessionId, qrToken: session.qrToken, ...data },
  });
  const path = (session, collection) => `groups/class-1/${collection}/${session.sessionId}`;

  beforeEach(() => {
    store = memoryStore();
    time = Date.parse('2026-10-07T03:00:00Z');
    notifyStarted = jest.fn();
    logger = { warn: jest.fn() };
    handlers = createLiveSessionHandlers({ db: store.db, now: () => time, notifyStarted, logger });
  });

  test('requires authentication for every mutation', async () => {
    for (const handler of Object.values(handlers)) {
      await expect(handler({ data: {} })).rejects.toMatchObject({ code: 'unauthenticated' });
    }
  });

  test.each([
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
    await expect(handlers.startLiveSession(startRequest(data))).rejects.toMatchObject({
      code: 'invalid-argument',
    });
    expect(store.docs.size).toBe(5);
  });

  test.each([
    { role: 'instructor', status: 'inactive' },
    { role: 'instructor' },
    { role: 'student', status: 'active' },
    { role: 'admin', status: 'active' },
  ])('rejects start without a current active instructor role: %j', async (member) => {
    store.docs.set('groups/class-1/members/teacher', member);
    await expect(handlers.startLiveSession(startRequest())).rejects.toMatchObject({
      code: 'permission-denied',
    });
  });

  test('revoked school membership blocks new sessions, QR replay, check-in and closure', async () => {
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

  test('creates synchronized public metadata and private token, preserving zero coordinates', async () => {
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
    expect(live.startedAt.toMillis()).toBe(attendance.startedAt.toMillis());
    expect(live.qrExpiresAt.toMillis()).toBe(time + 300_000);
    expect(secret.qrToken).toBe(result.qrToken);
    expect(live.qrToken).toBeUndefined();
    expect(attendance.qrToken).toBeUndefined();
    expect(live.attendees).toBeUndefined();
    expect(attendance.attendees).toBeUndefined();
  });

  test('a failed transaction leaves no partial session or notification', async () => {
    store.failNextCommit();
    await expect(handlers.startLiveSession(startRequest())).rejects.toThrow(
      'transaction unavailable',
    );
    expect(store.docs.size).toBe(5);
    expect(notifyStarted).not.toHaveBeenCalled();
  });

  test('notification failure cannot mask committed success or duplicate a retry', async () => {
    notifyStarted.mockRejectedValue(
      Object.assign(new Error('delivery unavailable'), { code: 'unavailable' }),
    );
    const first = await handlers.startLiveSession(startRequest());
    time += 60_000;
    const second = await handlers.startLiveSession(startRequest());
    expect(second).toEqual({ ...first, reused: true });
    expect(store.docs.size).toBe(8);
    expect(notifyStarted).toHaveBeenCalledTimes(1);
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  test('same request key cannot silently change the session settings', async () => {
    await handlers.startLiveSession(startRequest());
    await expect(
      handlers.startLiveSession(startRequest({ qrExpiryMinutes: 10 })),
    ).rejects.toMatchObject({ code: 'already-exists' });
  });

  test('request keys are scoped to the instructor and optional for older callers', async () => {
    store.docs.set('schools/school-1/members/other-teacher', { status: 'active' });
    store.docs.set('groups/class-1/members/other-teacher', { status: 'active', role: 'owner' });
    const first = await handlers.startLiveSession(startRequest());
    const second = await handlers.startLiveSession(startRequest({}, 'other-teacher'));
    const oldClient = await handlers.startLiveSession(startRequest({ requestId: undefined }));
    expect(new Set([first.sessionId, second.sessionId, oldClient.sessionId]).size).toBe(3);
    expect(store.docs.get(path(first, 'liveSessions')).active).toBe(false);
    expect(store.docs.get(path(second, 'liveSessions')).active).toBe(false);
    expect(store.docs.get(path(oldClient, 'liveSessions')).active).toBe(true);
  });

  test('opening a new session for the same class ends the previous one and leaves other classes open', async () => {
    store.docs.set('groups/class-2', { name: '資料結構', schoolId: 'school-1' });
    store.docs.set('groups/class-2/members/teacher', { role: 'instructor', status: 'active' });
    const classA = await handlers.startLiveSession(startRequest({ requestId: 'class-a' }));
    const classB = await handlers.startLiveSession(
      startRequest({ groupId: 'class-2', requestId: 'class-b' }),
    );
    const nextA = await handlers.startLiveSession(startRequest({ requestId: 'class-a-next' }));
    expect(store.docs.get(path(classA, 'liveSessions')).active).toBe(false);
    expect(store.docs.get(path(classA, 'attendanceSessions')).active).toBe(false);
    expect(store.docs.get(path(classA, 'liveSessions')).endedAt.toMillis()).toBe(
      store.docs.get(path(classA, 'attendanceSessions')).endedAt.toMillis(),
    );
    expect(store.docs.get(`groups/class-2/liveSessions/${classB.sessionId}`).active).toBe(true);
    expect(store.docs.get(`groups/class-2/attendanceSessions/${classB.sessionId}`).active).toBe(
      true,
    );
    expect(store.docs.get(path(nextA, 'liveSessions')).active).toBe(true);
    expect(store.docs.get(path(nextA, 'attendanceSessions')).active).toBe(true);
  });

  test('ending one session does not close another class or another leftover session', async () => {
    store.docs.set('groups/class-2', { name: '資料結構', schoolId: 'school-1' });
    store.docs.set('groups/class-2/members/teacher', { role: 'instructor', status: 'active' });
    const classA = await handlers.startLiveSession(startRequest({ requestId: 'class-a' }));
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
    expect(store.docs.get(path(classA, 'liveSessions')).active).toBe(false);
    expect(store.docs.get(path(classA, 'attendanceSessions')).active).toBe(false);
    expect(store.docs.get('groups/class-1/liveSessions/session_leftover').active).toBe(true);
    expect(store.docs.get('groups/class-1/attendanceSessions/session_leftover').active).toBe(true);
    expect(store.docs.get(`groups/class-2/liveSessions/${classB.sessionId}`).active).toBe(true);
    expect(store.docs.get(`groups/class-2/attendanceSessions/${classB.sessionId}`).active).toBe(
      true,
    );
  });

  test('end is atomic and repeated starts and ends never reopen or retime a completed session', async () => {
    const session = await handlers.startLiveSession(startRequest());
    time += 1000;
    await handlers.endLiveSession(sessionRequest(session, {}, 'teacher'));
    const endedAt = store.docs.get(path(session, 'liveSessions')).endedAt.toMillis();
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
    expect(store.docs.get(path(session, 'liveSessions')).endedAt.toMillis()).toBe(endedAt);
    expect(store.docs.get(path(session, 'attendanceSessions')).endedAt.toMillis()).toBe(endedAt);
  });

  test('ending requires both current instructor membership and original ownership', async () => {
    const session = await handlers.startLiveSession(startRequest());
    store.docs.set('schools/school-1/members/other-teacher', { status: 'active' });
    store.docs.set('groups/class-1/members/other-teacher', {
      status: 'active',
      role: 'instructor',
    });
    await expect(
      handlers.endLiveSession(sessionRequest(session, {}, 'other-teacher')),
    ).rejects.toMatchObject({ code: 'permission-denied' });
    store.docs.set('groups/class-1/members/teacher', { status: 'inactive', role: 'instructor' });
    await expect(
      handlers.endLiveSession(sessionRequest(session, {}, 'teacher')),
    ).rejects.toMatchObject({ code: 'permission-denied' });
    expect(store.docs.get(path(session, 'liveSessions')).active).toBe(true);
  });

  test('rejects a broken canonical pair rather than fabricating attendance metadata', async () => {
    const session = await handlers.startLiveSession(startRequest());
    store.docs.delete(path(session, 'attendanceSessions'));
    await expect(
      handlers.endLiveSession(sessionRequest(session, {}, 'teacher')),
    ).rejects.toMatchObject({ code: 'failed-precondition' });
    await expect(handlers.startLiveSession(startRequest())).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(store.docs.get(path(session, 'liveSessions')).active).toBe(true);
  });

  test.each([undefined, '', 'wrong-token-long-enough'])(
    'requires a correct QR token, received %s',
    async (qrToken) => {
      const session = await handlers.startLiveSession(startRequest());
      await expect(
        handlers.joinLiveSession(sessionRequest(session, { qrToken })),
      ).rejects.toMatchObject({ code: qrToken ? 'permission-denied' : 'invalid-argument' });
      expect(store.docs.get(path(session, 'liveSessions')).attendeeCount).toBe(0);
    },
  );

  test('rejects tokens at their exact expiry boundary and legacy publicly exposed tokens', async () => {
    const session = await handlers.startLiveSession(startRequest());
    time += 300_000;
    await expect(handlers.joinLiveSession(sessionRequest(session))).rejects.toMatchObject({
      code: 'deadline-exceeded',
    });
    time -= 1000;
    store.docs.delete(path(session, 'liveSessionSecrets'));
    store.docs.get(path(session, 'liveSessions')).qrToken = session.qrToken;
    await expect(handlers.joinLiveSession(sessionRequest(session))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
  });

  test('students outside the group or with revoked membership cannot join with a valid token', async () => {
    const session = await handlers.startLiveSession(startRequest());
    await expect(
      handlers.joinLiveSession(sessionRequest(session, {}, 'outsider')),
    ).rejects.toMatchObject({ code: 'permission-denied' });
    store.docs.set('groups/class-1/members/student', { status: 'inactive', role: 'student' });
    await expect(handlers.joinLiveSession(sessionRequest(session))).rejects.toMatchObject({
      code: 'permission-denied',
    });
  });

  test('confirmed attendance keeps its original timestamp, identity and count on retries', async () => {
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
    expect(store.docs.get(path(session, 'liveSessions')).attendeeCount).toBe(1);
    expect(store.docs.get(path(session, 'attendanceSessions')).attendeeCount).toBe(1);
    time += 300_000;
    await expect(handlers.joinLiveSession(sessionRequest(session))).resolves.toEqual({
      ...first,
      alreadyJoined: true,
    });
    expect(store.docs.get(path(session, 'attendanceSessions')).attendeeCount).toBe(1);
  });

  test('a lost receipt is recoverable after closing, without changing the record or either counter', async () => {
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

  test.each(['inactive', 'deleted'])(
    'a confirmed receipt remains inaccessible after membership becomes %s',
    async (status) => {
      const session = await handlers.startLiveSession(startRequest());
      await handlers.joinLiveSession(sessionRequest(session));
      time += 300_000;
      store.docs.set('groups/class-1/members/student', { status, role: 'student' });
      await expect(handlers.joinLiveSession(sessionRequest(session))).rejects.toMatchObject({
        code: 'permission-denied',
      });
      expect(store.docs.get(path(session, 'attendanceSessions')).attendeeCount).toBe(1);
    },
  );

  test('recovering a receipt still requires the matching private token and current membership', async () => {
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

  test('another active member cannot recover the first student receipt after expiry', async () => {
    const session = await handlers.startLiveSession(startRequest());
    await handlers.joinLiveSession(sessionRequest(session));
    store.docs.set('schools/school-1/members/other-student', { status: 'active' });
    store.docs.set('groups/class-1/members/other-student', { status: 'active', role: 'student' });
    time += 300_000;
    await expect(
      handlers.joinLiveSession(sessionRequest(session, { uid: 'student' }, 'other-student')),
    ).rejects.toMatchObject({ code: 'deadline-exceeded' });
    expect(store.docs.has(`${path(session, 'attendanceSessions')}/attendanceRecords/other-student`)).toBe(false);
    expect(store.docs.get(path(session, 'attendanceSessions')).attendeeCount).toBe(1);
  });

  test.each([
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
    expect(store.docs.get(path(session, 'attendanceSessions')).attendeeCount).toBe(1);
  });

  test('a receipt cannot bypass missing canonical documents or private secrets', async () => {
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
      store.docs.set(documentPath, original);
    }
  });

  test('joins after completion do not create records or change either counter', async () => {
    const session = await handlers.startLiveSession(startRequest());
    await handlers.endLiveSession(sessionRequest(session, {}, 'teacher'));
    await expect(handlers.joinLiveSession(sessionRequest(session))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
    expect(store.docs.has(`${path(session, 'attendanceSessions')}/attendanceRecords/student`)).toBe(
      false,
    );
    expect(store.docs.get(path(session, 'liveSessions')).attendeeCount).toBe(0);
    expect(store.docs.get(path(session, 'attendanceSessions')).attendeeCount).toBe(0);
  });

  const correctionRequest = (session, patch = {}, uid = 'teacher') => ({
    auth: { uid },
    data: {
      groupId: 'class-1',
      sessionId: session.sessionId,
      studentUid: 'student',
      status: 'absent',
      reason: '老師已確認缺席紀錄',
      requestId: 'correction-attempt-1',
      ...patch,
    },
  });

  test('a verified instructor explicitly records absence with an immutable audit receipt', async () => {
    const session = await handlers.startLiveSession(startRequest());
    await handlers.endLiveSession(sessionRequest(session, {}, 'teacher'));
    const result = await handlers.correctAttendanceRecord(correctionRequest(session));
    expect(result).toMatchObject({ success: true, reused: false, status: 'absent', checkedInAt: null });
    const recordPath = `${path(session, 'attendanceSessions')}/attendanceRecords/student`;
    expect(store.docs.get(recordPath)).toMatchObject({
      uid: 'student', groupId: 'class-1', status: 'absent',
      checkedInAt: null, correctedBy: 'teacher', source: 'manual',
    });
    expect(store.docs.get(path(session, 'attendanceSessions')).attendeeCount).toBe(0);
    const auditPaths = [...store.docs.keys()].filter((key) => key.includes('/attendanceCorrections/'));
    expect(auditPaths).toHaveLength(1);
    expect(store.docs.get(auditPaths[0])).toMatchObject({
      teacherUid: 'teacher', studentUid: 'student',
      previousStatus: null, nextStatus: 'absent',
      reason: '老師已確認缺席紀錄',
    });
  });

  test('a duplicate correction request is idempotent and mismatched retries are rejected', async () => {
    const session = await handlers.startLiveSession(startRequest());
    const initial = await handlers.correctAttendanceRecord(correctionRequest(session, {
      status: 'present',
      reason: '課堂現場經教師核對身份',
    }));
    expect(initial).toMatchObject({ success: true, reused: false, status: 'present' });
    const retry = await handlers.correctAttendanceRecord(correctionRequest(session, {
      status: 'present',
      reason: '課堂現場經教師核對身份',
    }));
    expect(retry).toMatchObject({ success: true, reused: true, status: 'present' });
    expect(store.docs.get(path(session, 'attendanceSessions')).attendeeCount).toBe(1);
    expect(store.docs.get(path(session, 'liveSessions')).attendeeCount).toBe(1);
    await expect(handlers.correctAttendanceRecord(correctionRequest(session, {
      status: 'late', reason: '課堂現場經教師核對身份',
    }))).rejects.toMatchObject({ code: 'already-exists' });
    expect([...store.docs.keys()].filter((key) => key.includes('/attendanceCorrections/'))).toHaveLength(1);
  });

  test('changing a confirmed QR receipt to excused reduces counters on both session documents', async () => {
    const session = await handlers.startLiveSession(startRequest());
    await handlers.joinLiveSession(sessionRequest(session));
    await handlers.endLiveSession(sessionRequest(session, {}, 'teacher'));
    const result = await handlers.correctAttendanceRecord(correctionRequest(session, {
      status: 'excused', reason: '教務已核准課堂請假申請',
    }));
    expect(result.status).toBe('excused');
    const record = store.docs.get(`${path(session, 'attendanceSessions')}/attendanceRecords/student`);
    expect(record).toMatchObject({ status: 'excused', source: 'manual', checkedInAt: null });
    expect(store.docs.get(path(session, 'attendanceSessions')).attendeeCount).toBe(0);
    expect(store.docs.get(path(session, 'liveSessions')).attendeeCount).toBe(0);
    await expect(handlers.joinLiveSession(sessionRequest(session))).rejects.toMatchObject({
      code: 'failed-precondition',
    });
  });

  test('students, outsiders and inactive target students cannot correct attendance', async () => {
    const session = await handlers.startLiveSession(startRequest());
    await expect(handlers.correctAttendanceRecord(correctionRequest(session, {}, 'student')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    await expect(handlers.correctAttendanceRecord(correctionRequest(session, {}, 'outsider')))
      .rejects.toMatchObject({ code: 'permission-denied' });
    store.docs.set('groups/class-1/members/student', { role: 'student', status: 'inactive' });
    await expect(handlers.correctAttendanceRecord(correctionRequest(session)))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect([...store.docs.keys()].filter((key) => key.includes('/attendanceCorrections/'))).toHaveLength(0);
  });

  test.each([
    { status: 'something' }, { reason: '' }, { reason: 'short' },
    { studentUid: '../someone' }, { requestId: 'bad/request' },
  ])('rejects malformed correction inputs: %j', async (patch) => {
    const session = await handlers.startLiveSession(startRequest());
    await expect(handlers.correctAttendanceRecord(correctionRequest(session, patch)))
      .rejects.toMatchObject({ code: 'invalid-argument' });
  });

  test('does not finalize absence or leave before the live QR check-in closes', async () => {
    const session = await handlers.startLiveSession(startRequest());
    for (const status of ['absent', 'excused']) {
      await expect(
        handlers.correctAttendanceRecord(correctionRequest(session, {
          status, requestId: 'closed-window-' + status,
        })),
      ).rejects.toMatchObject({ code: 'failed-precondition' });
    }
    expect([...store.docs.keys()].filter((key) => key.includes('/attendanceCorrections/'))).toHaveLength(0);
    expect(store.docs.get(path(session, 'attendanceSessions')).attendeeCount).toBe(0);
  });

  test('transaction storage failures do not leave a correction or a false attendance count', async () => {
    const session = await handlers.startLiveSession(startRequest());
    await handlers.endLiveSession(sessionRequest(session, {}, 'teacher'));
    store.failNextCommit();
    await expect(handlers.correctAttendanceRecord(correctionRequest(session)))
      .rejects.toThrow('transaction unavailable');
    expect(store.docs.get(path(session, 'attendanceSessions')).attendeeCount).toBe(0);
    expect([...store.docs.keys()].filter((key) => key.includes('/attendanceCorrections/'))).toHaveLength(0);
  });

  test.each([
    ['schools/school-1/members/teacher', null],
    ['schools/school-1/members/student', null],
    ['schools/school-1/members/teacher', { status: 'inactive' }],
    ['schools/school-1/members/student', { status: 'inactive' }],
    ['users/teacher', { accountDeletionInProgress: true }],
    ['users/student', { accountDeletionInProgress: true }],
    ['users/teacher', { status: 'deleted' }],
    ['users/student', { status: 'deleted' }],
  ])('school or account revocation blocks correction at %s', async (documentPath, replacement) => {
    const session = await handlers.startLiveSession(startRequest());
    await handlers.endLiveSession(sessionRequest(session, {}, 'teacher'));
    if (replacement === null) store.docs.delete(documentPath);
    else store.docs.set(documentPath, replacement);
    const before = new Map(store.docs);
    await expect(handlers.correctAttendanceRecord(correctionRequest(session)))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(store.docs).toEqual(before);
  });

  test.each([
    null,
    { type: 'course' },
    { type: 'club', schoolId: 'school-1' },
    { type: 'course', schoolId: '../school-1' },
  ])('requires a real school-scoped course for correction: %j', async (course) => {
    const session = await handlers.startLiveSession(startRequest());
    if (course === null) store.docs.delete('groups/class-1');
    else store.docs.set('groups/class-1', course);
    const before = new Map(store.docs);
    await expect(handlers.correctAttendanceRecord(correctionRequest(session, { status: 'present' })))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(store.docs).toEqual(before);
  });

  test('a prior correction receipt does not bypass newly revoked school membership', async () => {
    const session = await handlers.startLiveSession(startRequest());
    const request = correctionRequest(session, { status: 'present' });
    await handlers.correctAttendanceRecord(request);
    store.docs.set('schools/school-1/members/teacher', { status: 'inactive' });
    const before = new Map(store.docs);
    await expect(handlers.correctAttendanceRecord(request))
      .rejects.toMatchObject({ code: 'permission-denied' });
    expect(store.docs).toEqual(before);
    expect(store.docs.get(path(session, 'attendanceSessions')).attendeeCount).toBe(1);
  });

  test('client-supplied school context cannot substitute for the course school', async () => {
    const session = await handlers.startLiveSession(startRequest());
    store.docs.delete('schools/school-1/members/teacher');
    store.docs.set('schools/other-school/members/teacher', { status: 'active' });
    await expect(handlers.correctAttendanceRecord(correctionRequest(session, {
      status: 'present', schoolId: 'other-school',
    }))).rejects.toMatchObject({ code: 'permission-denied' });
    expect(store.docs.get(path(session, 'attendanceSessions')).attendeeCount).toBe(0);
  });

  test.each([null, '0', false])('rejects malformed counters without coercing %j into zero', async (count) => {
    const session = await handlers.startLiveSession(startRequest());
    store.docs.get(path(session, 'attendanceSessions')).attendeeCount = count;
    store.docs.get(path(session, 'liveSessions')).attendeeCount = count;
    const before = new Map(store.docs);
    await expect(handlers.correctAttendanceRecord(correctionRequest(session, { status: 'present' })))
      .rejects.toMatchObject({ code: 'failed-precondition' });
    expect(store.docs).toEqual(before);
  });
});

describe('replacing an active session is bound to the sessions the instructor confirmed', () => {
  let store;
  let handlers;
  let time;
  const contract = (ids) => ({ activeSessionContract: 1, expectedActiveSessionIds: ids });
  const start = (data = {}, uid = 'teacher') =>
    handlers.startLiveSession({ auth: { uid }, data: { groupId: 'class-1', ...data } });
  const live = (id) => store.docs.get(`groups/class-1/liveSessions/${id}`);
  const attendance = (id) => store.docs.get(`groups/class-1/attendanceSessions/${id}`);
  const reactivate = (id) => {
    store.docs.set(`groups/class-1/liveSessions/${id}`, { ...live(id), active: true, endedAt: null });
    store.docs.set(`groups/class-1/attendanceSessions/${id}`, {
      ...attendance(id),
      active: true,
      endedAt: null,
    });
  };

  beforeEach(() => {
    store = memoryStore();
    time = Date.parse('2026-10-07T03:00:00Z');
    handlers = createLiveSessionHandlers({ db: store.db, now: () => time, notifyStarted: jest.fn() });
    for (const uid of ['teacher-a', 'teacher-b']) {
      store.docs.set(`schools/school-1/members/${uid}`, { status: 'active' });
      store.docs.set(`groups/class-1/members/${uid}`, { role: 'instructor', status: 'active' });
    }
  });

  test('confirming A while A is active closes exactly A and opens the new session', async () => {
    const a = await start({ requestId: 'a' }, 'teacher-a');
    const next = await start({ requestId: 'next', ...contract([a.sessionId]) });
    expect(next).toMatchObject({ success: true, active: true, reused: false });
    expect(live(a.sessionId).active).toBe(false);
    expect(attendance(a.sessionId).active).toBe(false);
    expect(live(next.sessionId).active).toBe(true);
  });

  test('expecting none while none is active opens the session', async () => {
    const next = await start({ requestId: 'next', ...contract([]) });
    expect(next).toMatchObject({ success: true, active: true });
  });

  test('confirming A after A was replaced by B rejects with zero writes', async () => {
    const a = await start({ requestId: 'a' }, 'teacher-a');
    const b = await start({ requestId: 'b' }, 'teacher-b');
    expect(live(a.sessionId).active).toBe(false);
    const before = new Map(store.docs);
    await expect(start({ requestId: 'next', ...contract([a.sessionId]) })).rejects.toMatchObject({
      code: 'aborted',
    });
    expect(store.docs).toEqual(before);
    expect(live(b.sessionId).active).toBe(true);
  });

  test('expecting none after B opened rejects with zero writes', async () => {
    const b = await start({ requestId: 'b' }, 'teacher-b');
    const before = new Map(store.docs);
    await expect(start({ requestId: 'next', ...contract([]) })).rejects.toMatchObject({
      code: 'aborted',
    });
    expect(store.docs).toEqual(before);
    expect(live(b.sessionId).active).toBe(true);
  });

  test('confirming A while A and B are both active rejects with zero writes', async () => {
    const a = await start({ requestId: 'a' }, 'teacher-a');
    const b = await start({ requestId: 'b' }, 'teacher-b');
    reactivate(a.sessionId);
    const before = new Map(store.docs);
    await expect(start({ requestId: 'next', ...contract([a.sessionId]) })).rejects.toMatchObject({
      code: 'aborted',
    });
    expect(store.docs).toEqual(before);
    expect(live(a.sessionId).active).toBe(true);
    expect(live(b.sessionId).active).toBe(true);
  });

  test('a lost receipt is retried with the same key and payload without closing later sessions', async () => {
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
    expect(live(b.sessionId).active).toBe(true);
    // 新的確認不能沿用已送出的識別碼。
    await expect(start({ requestId: 'next', ...contract([b.sessionId]) })).rejects.toMatchObject({
      code: 'already-exists',
    });
    await expect(start({ requestId: 'next' })).rejects.toMatchObject({ code: 'already-exists' });
  });

  test('older callers without the precondition keep closing every other active session', async () => {
    const a = await start({ requestId: 'a' }, 'teacher-a');
    const b = await start({ requestId: 'b' }, 'teacher-b');
    reactivate(a.sessionId);
    const next = await start({ requestId: 'next' });
    expect(live(a.sessionId).active).toBe(false);
    expect(live(b.sessionId).active).toBe(false);
    expect(live(next.sessionId).active).toBe(true);
  });

  test.each([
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

  const seedSession = (id, fields) => {
    for (const name of ['liveSessions', 'attendanceSessions']) {
      store.docs.set(`groups/class-1/${name}/${id}`, { groupId: 'class-1', sessionId: id, ...fields });
    }
  };
  const at = (millis) => ({ toMillis: () => millis, toDate: () => new Date(millis) });

  const seedOldWindow = () => {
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

  test('an unconfirmed hidden legacy session is never closed by the new contract', async () => {
    seedSession('legacy', { schemaVersion: 1, active: true, teacherId: 'teacher-a' });
    const before = new Map(store.docs);
    await expect(start({ requestId: 'next', ...contract([]) })).rejects.toMatchObject({ code: 'aborted' });
    expect(store.docs).toEqual(before);
    expect(live('legacy').active).toBe(true);
    expect(attendance('legacy').active).toBe(true);
  });

  test('confirming A while A and a hidden legacy session are active rejects with zero writes', async () => {
    const a = await start({ requestId: 'a', ...contract([]) }, 'teacher-a');
    seedSession('legacy', { schemaVersion: 1, active: true, teacherId: 'teacher-a' });
    const before = new Map(store.docs);
    await expect(start({ requestId: 'next', ...contract([a.sessionId]) })).rejects.toMatchObject({
      code: 'aborted',
    });
    expect(store.docs).toEqual(before);
    expect(live(a.sessionId).active).toBe(true);
    expect(live('legacy').active).toBe(true);
  });

  test('an unconfirmed session older than the newest 50 is never closed by the new contract', async () => {
    seedOldWindow();
    const before = new Map(store.docs);
    await expect(start({ requestId: 'next', ...contract([]) })).rejects.toMatchObject({ code: 'aborted' });
    expect(store.docs).toEqual(before);
    expect(live('stale').active).toBe(true);
  });

  test('the summary lists hidden legacy and out-of-window sessions, and confirming that full set replaces them', async () => {
    seedOldWindow();
    seedSession('legacy', {
      schemaVersion: 1,
      active: true,
      teacherId: 'teacher-b',
      startedAt: at(500),
      title: '  第三週  ',
      qrToken: 'public-legacy-token',
    });
    const a = await start({ requestId: 'a', ...contract(['legacy', 'stale']) }, 'teacher-a');
    expect(live('legacy').active).toBe(false);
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
    expect(result.sessions.map((entry) => entry.id)).toEqual(['stale', 'legacy', a.sessionId]);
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
    const next = await start({ requestId: 'next', ...contract(result.sessions.map((entry) => entry.id)) });
    expect(next).toMatchObject({ success: true, active: true, reused: false });
    for (const id of ['stale', 'legacy', a.sessionId]) {
      expect(live(id).active).toBe(false);
      expect(attendance(id).active).toBe(false);
    }
    expect((await summary()).sessions.map((entry) => entry.id)).toEqual([next.sessionId]);
  });

  test('the summary is limited to the caller course and requires the same instructor and school checks', async () => {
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
    expect(own.sessions.map((entry) => entry.id)).toEqual(['legacy']);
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

  test('a malformed active pair is listed for repair, and the new contract aborts instead of closing anything', async () => {
    const a = await start({ requestId: 'a', ...contract([]) }, 'teacher-a');
    store.docs.set('groups/class-1/liveSessions/broken', { schemaVersion: 1, active: true, teacherId: 'teacher-b' });
    const result = await summary();
    expect(result.blocked).toBe('needs-repair');
    expect(result.sessions.find((entry) => entry.id === 'broken')).toMatchObject({ status: 'needs-repair' });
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
  const teacherMismatchCases = [
    ['the two records name different teachers', { teacherId: 'teacher-b' }, { teacherId: 'teacher' }],
    ['the live record has no teacher', {}, { teacherId: 'teacher-b' }],
    ['the attendance record has no teacher', { teacherId: 'teacher-b' }, {}],
  ];
  const seedTeacherPair = (id, liveFields, attendanceFields) => {
    const base = { groupId: 'class-1', sessionId: id, schemaVersion: 2, active: true, startedAt: at(7) };
    store.docs.set(`groups/class-1/liveSessions/${id}`, { ...base, ...liveFields });
    store.docs.set(`groups/class-1/attendanceSessions/${id}`, { ...base, ...attendanceFields });
    store.docs.set('groups/class-1/members/teacher-b', { role: 'instructor', status: 'active', displayName: '王老師' });
  };

  test.each(teacherMismatchCases)('summary marks a pair for repair when %s, without naming a teacher', async (_, liveFields, attendanceFields) => {
    seedTeacherPair('split', liveFields, attendanceFields);
    const result = await summary();
    expect(result.blocked).toBe('needs-repair');
    expect(result.sessions).toEqual([
      expect.objectContaining({ id: 'split', status: 'needs-repair', teacherId: null, teacherName: null, own: false }),
    ]);
    expect(JSON.stringify(result)).not.toContain('王老師');
  });

  test.each(teacherMismatchCases)('starting aborts with zero writes when %s', async (_, liveFields, attendanceFields) => {
    seedTeacherPair('split', liveFields, attendanceFields);
    const before = new Map(store.docs);
    await expect(start({ requestId: 'next', ...contract(['split']) })).rejects.toMatchObject({ code: 'aborted' });
    expect(store.docs).toEqual(before);
  });

  test.each(teacherMismatchCases)('an older client gets failed-precondition with zero writes when %s', async (_, liveFields, attendanceFields) => {
    seedTeacherPair('split', liveFields, attendanceFields);
    const before = new Map(store.docs);
    // 與其他異常配對相同：回報需要管理員修復，不結束任何場次。
    await expect(start({ requestId: 'old' })).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(store.docs).toEqual(before);
  });

  test.each(teacherMismatchCases)('a lost receipt is still returned with zero writes when later %s', async (_, liveFields, attendanceFields) => {
    const first = await start({ requestId: 'next', ...contract([]) });
    seedTeacherPair('split', liveFields, attendanceFields);
    const before = new Map(store.docs);
    expect(await start({ requestId: 'next', ...contract([]) })).toEqual({ ...first, reused: true });
    expect(store.docs).toEqual(before);
  });

  test('legacy sessions written before schemaVersion with teacherId on both records stay closable', async () => {
    for (const name of ['liveSessions', 'attendanceSessions']) {
      store.docs.set(`groups/class-1/${name}/pre-v2`, { sessionId: 'pre-v2', teacherId: 'teacher-b', active: true });
    }
    const result = await summary();
    expect(result).toMatchObject({ blocked: null });
    expect(result.sessions).toEqual([
      expect.objectContaining({ id: 'pre-v2', schemaVersion: null, teacherId: 'teacher-b', own: false, status: 'ok' }),
    ]);
    await start({ requestId: 'next', ...contract(['pre-v2']) });
    expect(live('pre-v2').active).toBe(false);
    expect(attendance('pre-v2').active).toBe(false);
  });

  test('above the safe limit nothing is closed; the owner can end sessions one by one and then start', async () => {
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
    expect(crowded.sessions.every((entry) => entry.own)).toBe(true);
    const before = new Map(store.docs);
    await expect(
      start({ requestId: 'next', ...contract(crowded.sessions.map((entry) => entry.id)) }),
    ).rejects.toMatchObject({ code: 'aborted' });
    expect(store.docs).toEqual(before);
    await expect(
      handlers.endLiveSession({ auth: { uid: 'teacher' }, data: { groupId: 'class-1', sessionId: 'leftover-01' } }),
    ).resolves.toMatchObject({ success: true, alreadyEnded: false });
    const ready = await summary();
    expect(ready).toMatchObject({ total: 50, complete: true, blocked: null });
    const next = await start({ requestId: 'next', ...contract(ready.sessions.map((entry) => entry.id)) });
    expect(next).toMatchObject({ success: true, active: true });
    expect(ready.sessions.every((entry) => live(entry.id).active === false)).toBe(true);
  });

  test('an old client starting between the summary and a new client start forces a re-confirmation', async () => {
    seedSession('legacy', { schemaVersion: 1, active: true, teacherId: 'teacher-a' });
    const reviewed = (await summary()).sessions.map((entry) => entry.id);
    expect(reviewed).toEqual(['legacy']);
    const old = await start({ requestId: 'old-client' }, 'teacher-b');
    expect(live('legacy').active).toBe(false);
    const before = new Map(store.docs);
    await expect(start({ requestId: 'next', ...contract(reviewed) })).rejects.toMatchObject({ code: 'aborted' });
    expect(store.docs).toEqual(before);
    expect(live(old.sessionId).active).toBe(true);
    const again = (await summary()).sessions.map((entry) => entry.id);
    const next = await start({ requestId: 'next-2', ...contract(again) });
    expect(live(old.sessionId).active).toBe(false);
    expect(live(next.sessionId).active).toBe(true);
  });

  test('a lost receipt retried after a hidden legacy session appears returns the receipt with zero writes', async () => {
    const first = await start({ requestId: 'next', ...contract([]) });
    seedSession('legacy', { schemaVersion: 1, active: true, teacherId: 'teacher-a' });
    const before = new Map(store.docs);
    expect(await start({ requestId: 'next', ...contract([]) })).toEqual({ ...first, reused: true });
    expect(store.docs).toEqual(before);
    expect(live('legacy').active).toBe(true);
  });

  test('confirming a session outside the newest 50 succeeds, because the summary shows it', async () => {
    seedOldWindow();
    const next = await start({ requestId: 'next', ...contract(['stale']) });
    expect(next).toMatchObject({ success: true, active: true });
    expect(live('stale').active).toBe(false);
  });

  test('a non-instructor cannot use the precondition to bypass the role check', async () => {
    await expect(start({ requestId: 'next', ...contract([]) }, 'student')).rejects.toMatchObject({
      code: 'permission-denied',
    });
  });
});
