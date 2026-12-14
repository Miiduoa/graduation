// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { NuniError } from '@campus/shared/src/nuni';
import type { TronClassAttendanceCheckInInput } from '@campus/shared/src/tronClassAttendance';
import type { TronClassBoundSession, TronClassSchoolBoundSession } from './tronClassBinding';
import {
  createTronClassAttendanceService,
  normalizeTronClassAttendance,
  type TronClassAttendanceDependencies,
} from './tronClassAttendance';

vi.mock('./tronClassBinding', () => ({ createTronClassBindingService: vi.fn(() => { throw new Error('Use fixture bindings'); }) }));
vi.mock('./tronClassSchoolIdentity', () => ({ verifyTronClassSchoolIdentity: vi.fn(() => { throw new Error('Use fixture identity'); }) }));
vi.mock('./tronClassAttendanceTransport', () => ({ createTronClassAttendanceTransport: vi.fn(() => { throw new Error('No live school transport in tests'); }) }));

// Synthetic fixtures derived from the public PU client, not captured school-account responses.
// Sources, exact modules and limits: docs/nuni/tronclass-attendance-contract-2026-12-11.md.
const NOW = Date.parse('2026-12-11T04:00:00.000Z');
const OWNER = 'firebase:attendance-fixture';
const scope = { courseId: 101, revision: 'a'.repeat(32) };
const input: TronClassAttendanceCheckInInput = { ...scope, rollcallId: 202, method: 'number', numberCode: '0123', confirmed: true };
const hiddenCoursePage = (student = 'True', courseId = 101) =>
  `<input type="hidden" id="courseId" value="${courseId}"><input type="hidden" id="enrollment-is-student" value="${student}">`;

function rollcall(overrides: Record<string, unknown> = {}) {
  return {
    id: 202, course: { id: 101, name: 'Synthetic course' }, title: '課堂點名', type: 'another',
    is_number: true, is_radar: false, status: 'in_progress',
    rollcall_time: '2026-12-11T03:55:00Z', end_time: '2026-12-11T04:10:00Z',
    number_code: 'PRIVATE-SCHOOL-CODE',
    student_rollcalls: [
      { student_id: 303, status: 'absent' },
      { student_id: 404, status: 'on_call', name: 'PRIVATE-CLASSMATE' },
    ],
    ...overrides,
  };
}

function envelope(overrides: Record<string, unknown> = {}) { return { rollcalls: [rollcall(overrides)] }; }
const present = () => envelope({ student_rollcalls: [{ student_id: 303, status: 'on_call' }] });

function fixture() {
  let current: TronClassBoundSession = {
    schoolId: 'pu', ...scope, account: 's1111111', userId: 303, userName: 'Fixture student',
    cookies: { session: 'PRIVATE-SESSION-COOKIE' }, expiresAt: new Date(NOW + 3600_000).toISOString(),
  };
  const bindings = {
    requireBinding: vi.fn(async () => structuredClone(current)),
    assertCurrent: vi.fn(async (_owner: string, revision: string, userId?: number) => {
      if (revision !== current.revision || userId !== current.userId) throw new NuniError(409, 'TRONCLASS_BINDING_CHANGED');
    }),
    refreshCookies: vi.fn(async (_owner: string, _bound: TronClassSchoolBoundSession, cookies: Readonly<Record<string, string>>) => {
      current = { ...current, cookies: { ...cookies } };
    }),
  };
  const identity = vi.fn<NonNullable<TronClassAttendanceDependencies['identity']>>(async () => ({
    schoolId: 'pu', issuer: 'https://tronclass.pu.edu.tw', subject: '303', account: 's1111111',
    role: 'student', studentId: '1111111', displayName: 'Fixture student',
  }));
  const coursePage = vi.fn<NonNullable<TronClassAttendanceDependencies['coursePage']>>(async () => ({ ok: true, value: hiddenCoursePage() }));
  const assertActor = vi.fn(async () => {});
  let answered = false;
  const transport = vi.fn<NonNullable<TronClassAttendanceDependencies['transport']>>(async (_binding, request) => {
    if (request.method === 'PUT') { answered = true; return {}; }
    return answered ? present() : envelope();
  });
  const deps = { bindings, identity, coursePage, assertActor, transport, now: () => NOW } satisfies TronClassAttendanceDependencies;
  return {
    deps, service: createTronClassAttendanceService(deps), bindings, identity, coursePage, assertActor, transport,
    changeBinding: (changes: Partial<TronClassBoundSession>) => { current = { ...current, ...changes }; },
    puts: () => transport.mock.calls.filter(([, request]) => request.method === 'PUT'),
  };
}

afterEach(() => { vi.useRealTimers(); });

describe('source projection', () => {
  it('projects only the bound student and never includes a school answer, cookies or roster', () => {
    const sessions = normalizeTronClassAttendance(envelope(), scope, 303, NOW);
    expect(sessions).toEqual([expect.objectContaining({ id: 202, courseId: 101, status: 'pending', method: 'number', canCheckIn: true })]);
    const encoded = JSON.stringify(sessions);
    for (const secret of ['PRIVATE-SCHOOL-CODE', 'PRIVATE-CLASSMATE', 'number_code', 'student_rollcalls', 'student_id']) expect(encoded).not.toContain(secret);
  });

  it.each([
    ['cross-course', { course: { id: 999 } }],
    ['conflicting course field', { course_id: 999 }],
    ['wrong own rollcall', { student_rollcalls: [{ student_id: 303, status: 'on_call', rollcall_id: 999 }] }],
    ['wrong own course', { student_rollcalls: [{ student_id: 303, status: 'on_call', course_id: 999 }] }],
    ['duplicate own record', { student_rollcalls: [{ student_id: 303, status: 'on_call' }, { student_id: 303, status: 'absent' }] }],
  ])('rejects %s instead of leaking or confirming a different scope', (_name, overrides) => {
    expect(() => normalizeTronClassAttendance(envelope(overrides), scope, 303, NOW)).toThrow('TRONCLASS_ATTENDANCE_INVALID_SOURCE');
  });

  it('keeps a missing own row unknown even when a classmate is present', () => {
    const sessions = normalizeTronClassAttendance(envelope({ student_rollcalls: [{ student_id: 404, status: 'on_call' }] }), scope, 303, NOW);
    expect(sessions[0]).toMatchObject({ status: 'unknown', canCheckIn: false });
  });

  it.each([undefined, null, {}, { rollcalls: null }, { rollcalls: [rollcall(), rollcall()] }])('rejects malformed or duplicate response %j', value => {
    expect(() => normalizeTronClassAttendance(value, scope, 303, NOW)).toThrow('TRONCLASS_ATTENDANCE_INVALID_SOURCE');
  });

  it.each([
    ['finished', { status: 'finished' }, 'absent'],
    ['expired', { end_time: '2026-12-11T04:00:00Z' }, 'pending'],
    ['invalid deadline', { end_time: '2026-02-30T04:00:00Z' }, 'pending'],
    ['future start', { rollcall_time: '2026-12-11T04:01:00Z' }, 'pending'],
    ['invalid start', { rollcall_time: '2026-02-30T04:00:00Z' }, 'pending'],
    ['unknown phase', { status: 'unrecognized_source_phase' }, 'unknown'],
  ])('does not allow signing a %s session', (_name, overrides, expectedStatus) => {
    const [session] = normalizeTronClassAttendance(envelope(overrides), scope, 303, NOW);
    expect(session.canCheckIn).toBe(false);
    // Only the source explicitly finishing the session proves final absence.
    expect(session.status).toBe(expectedStatus);
  });

  it.each([
    ['radar', { is_radar: true }],
    ['qr', { is_number: false, type: 'qr_rollcall' }],
    ['manual', { is_number: false, type: 'manual' }],
    ['unknown', { is_radar: undefined }],
  ])('does not route %s into a number-code submission', (method, overrides) => {
    expect(normalizeTronClassAttendance(envelope(overrides), scope, 303, NOW)[0]).toMatchObject({ method, canCheckIn: false });
  });
});

describe('read and check in service', () => {
  it('reads a current student scope without any PUT', async () => {
    const f = fixture();
    const result = await f.service.read(OWNER, scope);
    expect(result).toMatchObject({ source: 'tronclass', schoolId: 'pu', ...scope, sessions: [expect.objectContaining({ canCheckIn: true })] });
    expect(f.transport).toHaveBeenCalledWith(expect.objectContaining({ userId: 303 }), {
      method: 'GET', schoolPath: '/api/timetable_rollcalls?course_ids=101&rollcall_date=2026-12-11',
    }, expect.any(AbortSignal));
    expect(f.puts()).toHaveLength(0);
    expect(JSON.stringify(result)).not.toContain('PRIVATE');
  });

  it('sends one user-entered four-digit code with a leading zero and confirms from readback', async () => {
    const f = fixture();
    const result = await f.service.checkIn(OWNER, input);
    expect(f.puts()).toHaveLength(1);
    expect(f.puts()[0][1]).toEqual({ method: 'PUT', schoolPath: '/api/rollcall/202/answer_number_rollcall', body: { numberCode: '0123' } });
    expect(f.transport.mock.calls.map(([, request]) => request.method)).toEqual(['GET', 'PUT', 'GET']);
    expect(result).toMatchObject({ ...scope, rollcallId: 202, outcome: 'confirmed', snapshot: { sessions: [expect.objectContaining({ status: 'present' })] } });
    expect(JSON.stringify(result)).not.toContain('0123');
    expect(JSON.stringify(result)).not.toContain('PRIVATE');
  });

  it('uses an empty body for self registration without inventing device or location fields', async () => {
    const f = fixture();
    let answered = false;
    f.transport.mockImplementation(async (_binding, request) => {
      if (request.method === 'PUT') { answered = true; return {}; }
      return answered ? present() : envelope({ type: 'self_registration', is_number: false });
    });
    expect(await f.service.checkIn(OWNER, {
      ...scope, rollcallId: 202, method: 'self_registration', confirmed: true,
    })).toMatchObject({ outcome: 'confirmed' });
    expect(f.puts()[0][1]).toEqual({ method: 'PUT', schoolPath: '/api/rollcall/202/answer_self_registration_rollcall', body: {} });
  });

  it.each(['123', '12345', '１２３４', '12a4', 1234, null, undefined])('rejects invalid number input %j before contacting school', async numberCode => {
    const f = fixture();
    await expect(f.service.checkIn(OWNER, { ...input, numberCode } as TronClassAttendanceCheckInInput)).rejects.toMatchObject({ code: 'TRONCLASS_INVALID_INPUT' });
    expect(f.bindings.requireBinding).not.toHaveBeenCalled();
    expect(f.transport).not.toHaveBeenCalled();
  });

  it('requires explicit confirmation and rejects an injected code for self registration', async () => {
    const f = fixture();
    await expect(f.service.checkIn(OWNER, { ...input, confirmed: false } as unknown as TronClassAttendanceCheckInInput)).rejects.toMatchObject({ code: 'TRONCLASS_INVALID_INPUT' });
    await expect(f.service.checkIn(OWNER, { ...input, method: 'self_registration' })).rejects.toMatchObject({ code: 'TRONCLASS_INVALID_INPUT' });
    expect(f.transport).not.toHaveBeenCalled();
  });

  it('does not dispatch a PUT when the attendance window closes during final authorization', async () => {
    const f = fixture();
    let clock = NOW;
    let checksAfterRead = 0;
    f.assertActor.mockImplementation(async () => {
      if (f.transport.mock.calls.length > 0 && ++checksAfterRead === 2) clock = NOW + 10 * 60_000;
    });
    const service = createTronClassAttendanceService({ ...f.deps, now: () => clock });
    await expect(service.checkIn(OWNER, input)).rejects.toMatchObject({ code: 'TRONCLASS_ATTENDANCE_BLOCKED' });
    expect(f.puts()).toHaveLength(0);
  });

  it('does not check in an already present student again', async () => {
    const f = fixture();
    f.transport.mockResolvedValue(present());
    expect(await f.service.checkIn(OWNER, input)).toMatchObject({ outcome: 'confirmed' });
    expect(f.puts()).toHaveLength(0);
  });

  it('does not turn an accepted write into a receipt when the source is still absent', async () => {
    const f = fixture();
    f.transport.mockImplementation(async (_binding, request) => request.method === 'PUT' ? {} : envelope());
    expect(await f.service.checkIn(OWNER, input)).toMatchObject({ outcome: 'unknown', snapshot: { sessions: [expect.objectContaining({ status: 'pending' })] } });
    expect(f.puts()).toHaveLength(1);
  });

  it('keeps one unresolved rollcall independent from another explicitly submitted rollcall', async () => {
    const f = fixture();
    let secondAnswered = false;
    f.transport.mockImplementation(async (_binding, request) => {
      if (request.method === 'PUT') {
        if (request.schoolPath === '/api/rollcall/203/answer_number_rollcall') secondAnswered = true;
        return {};
      }
      return { rollcalls: [
        rollcall(),
        rollcall({ id: 203, student_rollcalls: [{ student_id: 303, status: secondAnswered ? 'on_call' : 'absent' }] }),
      ] };
    });

    expect(await f.service.checkIn(OWNER, input)).toMatchObject({ rollcallId: 202, outcome: 'unknown' });
    const result = await f.service.checkIn(OWNER, { ...input, rollcallId: 203, numberCode: '0042' });
    expect(result).toMatchObject({ rollcallId: 203, outcome: 'confirmed' });
    expect(result.snapshot?.sessions).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: 202, title: '課堂點名', status: 'pending' }),
      expect.objectContaining({ id: 203, title: '課堂點名', status: 'present' }),
    ]));
    expect(f.puts().map(([, request]) => request)).toEqual([
      { method: 'PUT', schoolPath: '/api/rollcall/202/answer_number_rollcall', body: { numberCode: '0123' } },
      { method: 'PUT', schoolPath: '/api/rollcall/203/answer_number_rollcall', body: { numberCode: '0042' } },
    ]);
    expect(JSON.stringify(result)).not.toMatch(/0123|0042|PRIVATE/);
  });

  it.each(['pending', 'missing'] as const)('does not use another confirmed rollcall as a receipt for a %s target', async (targetState) => {
    const f = fixture();
    let wrote = false;
    f.transport.mockImplementation(async (_binding, request) => {
      if (request.method === 'PUT') { wrote = true; return {}; }
      return { rollcalls: [
        rollcall({ student_rollcalls: [{ student_id: 303, status: 'on_call' }] }),
        ...(!wrote || targetState === 'pending' ? [rollcall({ id: 203 })] : []),
      ] };
    });
    const result = await f.service.checkIn(OWNER, { ...input, rollcallId: 203 });
    expect(result).toMatchObject({ rollcallId: 203, outcome: 'unknown' });
    expect(result.snapshot?.sessions.find(session => session.id === 202)?.status).toBe('present');
    expect(result.snapshot?.sessions.find(session => session.id === 203)?.status)
      .toBe(targetState === 'pending' ? 'pending' : undefined);
    expect(f.puts()).toHaveLength(1);
    expect(f.puts()[0][1]).toEqual({
      method: 'PUT', schoolPath: '/api/rollcall/203/answer_number_rollcall', body: { numberCode: '0123' },
    });
  });

  it('can confirm after a lost write response using only a readback, without another PUT', async () => {
    const f = fixture();
    let wrote = false;
    f.transport.mockImplementation(async (_binding, request) => {
      if (request.method === 'PUT') { wrote = true; throw new Error('Lost response'); }
      return wrote ? present() : envelope();
    });
    expect(await f.service.checkIn(OWNER, input)).toMatchObject({ outcome: 'confirmed' });
    expect(f.puts()).toHaveLength(1);
  });

  it('preserves unknown when readback fails and never re-dispatches the write', async () => {
    const f = fixture();
    f.transport.mockResolvedValueOnce(envelope()).mockResolvedValueOnce({})
      .mockRejectedValueOnce(new NuniError(503, 'TRONCLASS_ATTENDANCE_UNAVAILABLE'));
    expect(await f.service.checkIn(OWNER, input)).toMatchObject({ outcome: 'unknown', snapshot: null });
    expect(f.puts()).toHaveLength(1);
  });

  it('rejects an unavailable actor authorization check after the school readback, without a second PUT', async () => {
    const f = fixture();
    f.assertActor.mockImplementation(async () => {
      if (f.transport.mock.calls.length === 3) throw new NuniError(503, 'AUTHORIZATION_UNAVAILABLE');
    });
    await expect(f.service.checkIn(OWNER, input)).rejects.toMatchObject({ status: 503, code: 'AUTHORIZATION_UNAVAILABLE' });
    expect(f.transport.mock.calls.map(([, request]) => request.method)).toEqual(['GET', 'PUT', 'GET']);
    expect(f.puts()).toHaveLength(1);
  });

  it('does not swallow an unexpected binding store failure after the school readback', async () => {
    const f = fixture();
    f.bindings.assertCurrent.mockImplementation(async () => {
      if (f.transport.mock.calls.length === 3) throw new Error('Binding store unavailable');
    });
    await expect(f.service.checkIn(OWNER, input)).rejects.toThrow('Binding store unavailable');
    expect(f.transport.mock.calls.map(([, request]) => request.method)).toEqual(['GET', 'PUT', 'GET']);
    expect(f.puts()).toHaveLength(1);
  });

  it('returns an explicit rejected-code failure after checking that no attendance was recorded', async () => {
    const f = fixture();
    f.transport.mockImplementation(async (_binding, request) => {
      if (request.method === 'PUT') throw new NuniError(409, 'TRONCLASS_ATTENDANCE_REJECTED');
      return envelope();
    });
    await expect(f.service.checkIn(OWNER, input)).rejects.toMatchObject({ code: 'TRONCLASS_ATTENDANCE_REJECTED' });
    expect(f.transport.mock.calls.map(([, request]) => request.method)).toEqual(['GET', 'PUT', 'GET']);
  });

  it('checks actor authorization before fetching a binding or school data', async () => {
    const f = fixture();
    f.assertActor.mockRejectedValue(new NuniError(403, 'ACCOUNT_DISABLED'));
    await expect(f.service.checkIn(OWNER, input)).rejects.toMatchObject({ code: 'ACCOUNT_DISABLED' });
    expect(f.bindings.requireBinding).not.toHaveBeenCalled();
    expect(f.transport).not.toHaveBeenCalled();
  });

  it('denies a teacher-only course before requesting student attendance or sending a PUT', async () => {
    const f = fixture();
    f.identity.mockResolvedValue({ schoolId: 'pu', issuer: 'https://tronclass.pu.edu.tw', subject: '303', account: 'teacher', role: 'teacher', studentId: null, displayName: 'Fixture teacher' });
    f.coursePage.mockResolvedValue({ ok: true, value: hiddenCoursePage('False') });
    await expect(f.service.checkIn(OWNER, input)).rejects.toMatchObject({ code: 'TRONCLASS_COURSE_ACCESS_DENIED' });
    expect(f.transport).not.toHaveBeenCalled();
  });

  it('denies a mismatched course page despite a normalized student course role', async () => {
    const f = fixture();
    f.coursePage.mockResolvedValue({ ok: true, value: hiddenCoursePage('True', 999) });
    await expect(f.service.checkIn(OWNER, input)).rejects.toMatchObject({ code: 'TRONCLASS_COURSE_ACCESS_DENIED' });
    expect(f.transport).not.toHaveBeenCalled();
  });

  it('rejects stale or expired bindings before identity and school reads', async () => {
    const stale = fixture();
    stale.changeBinding({ revision: 'b'.repeat(32) });
    await expect(stale.service.checkIn(OWNER, input)).rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED' });
    expect(stale.identity).not.toHaveBeenCalled();
    const expired = fixture();
    expired.changeBinding({ expiresAt: new Date(NOW).toISOString() });
    await expect(expired.service.checkIn(OWNER, input)).rejects.toMatchObject({ code: 'TRONCLASS_RECONNECT_REQUIRED' });
    expect(expired.transport).not.toHaveBeenCalled();
  });

  it('rechecks binding ownership after an upstream read and does not write for the old account', async () => {
    const f = fixture();
    f.transport.mockImplementation(async () => {
      f.changeBinding({ userId: 404 });
      return envelope();
    });
    await expect(f.service.checkIn(OWNER, input)).rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED' });
    expect(f.puts()).toHaveLength(0);
  });

  it('does not return another account a receipt when binding changes during the write', async () => {
    const f = fixture();
    f.transport.mockImplementation(async (_binding, request) => {
      if (request.method === 'PUT') { f.changeBinding({ revision: 'b'.repeat(32), userId: 404 }); return {}; }
      return envelope();
    });
    await expect(f.service.checkIn(OWNER, input)).rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED' });
    expect(f.transport.mock.calls.map(([, request]) => request.method)).toEqual(['GET', 'PUT']);
  });

  it('persists and reloads authenticated cookie rotation before subsequent source requests', async () => {
    const f = fixture();
    f.identity.mockResolvedValue({ schoolId: 'pu', issuer: 'https://tronclass.pu.edu.tw', subject: '303', account: 's1111111', role: 'student', studentId: '1111111', displayName: null, updatedCookies: { session: 'ROTATED-COOKIE' } });
    await f.service.read(OWNER, scope);
    expect(f.bindings.refreshCookies).toHaveBeenCalledTimes(1);
    expect(f.coursePage).toHaveBeenCalledWith({ session: 'ROTATED-COOKIE' }, 101, expect.anything());
    expect(f.transport.mock.calls[0][0].cookies).toEqual({ session: 'ROTATED-COOKIE' });
  });

  it('pins the original student when a cookie reload returns a different account on the same revision', async () => {
    const f = fixture();
    f.identity.mockResolvedValue({ schoolId: 'pu', issuer: 'https://tronclass.pu.edu.tw', subject: '303', account: 's1111111', role: 'student', studentId: '1111111', displayName: null, updatedCookies: { session: 'ROTATED-COOKIE' } });
    f.bindings.refreshCookies.mockImplementation(async () => { f.changeBinding({ userId: 404, account: 's2222222' }); });
    await expect(f.service.checkIn(OWNER, input)).rejects.toMatchObject({ code: 'TRONCLASS_BINDING_CHANGED' });
    expect(f.coursePage).not.toHaveBeenCalled();
    expect(f.transport).not.toHaveBeenCalled();
  });

  it('keeps differing cross-date readings unknown rather than granting a write or receipt', async () => {
    const f = fixture();
    f.deps.now = () => Date.parse('2026-12-10T17:30:00Z');
    f.changeBinding({ expiresAt: '2026-12-12T00:00:00.000Z' });
    f.transport.mockImplementation(async (_binding, request) => request.schoolPath.endsWith('2026-12-10') ? envelope() : present());
    const service = createTronClassAttendanceService(f.deps);
    const result = await service.read(OWNER, scope);
    expect(result.sessions).toEqual([expect.objectContaining({ status: 'unknown', canCheckIn: false })]);
    expect(f.transport.mock.calls.map(([, request]) => request.schoolPath)).toEqual([
      '/api/timetable_rollcalls?course_ids=101&rollcall_date=2026-12-10',
      '/api/timetable_rollcalls?course_ids=101&rollcall_date=2026-12-11',
    ]);
  });

  it.each(['read', 'checkIn'] as const)('closes an earlier date session that expires during the next date read (%s)', async action => {
    const f = fixture();
    let clock = Date.parse('2026-12-10T17:30:00Z');
    f.changeBinding({ expiresAt: '2026-12-12T00:00:00.000Z' });
    f.transport.mockImplementation(async (_binding, request) => {
      if (request.schoolPath.endsWith('2026-12-10')) {
        return envelope({ rollcall_time: '2026-12-10T17:25:00Z', end_time: '2026-12-10T17:31:00Z' });
      }
      clock = Date.parse('2026-12-10T17:31:00Z');
      return { rollcalls: [] };
    });
    const service = createTronClassAttendanceService({ ...f.deps, now: () => clock });
    if (action === 'read') {
      expect(await service.read(OWNER, scope)).toMatchObject({
        fetchedAt: '2026-12-10T17:31:00.000Z',
        sessions: [expect.objectContaining({ status: 'pending', isOpen: false, canCheckIn: false })],
      });
    } else {
      await expect(service.checkIn(OWNER, input)).rejects.toMatchObject({ code: 'TRONCLASS_ATTENDANCE_BLOCKED' });
    }
    expect(f.puts()).toHaveLength(0);
  });

  it('does not write for an unsupported method or for a changed method', async () => {
    const f = fixture();
    f.transport.mockResolvedValue(envelope({ type: 'self_registration', is_number: false }));
    await expect(f.service.checkIn(OWNER, input)).rejects.toMatchObject({ code: 'TRONCLASS_ATTENDANCE_BLOCKED' });
    expect(f.puts()).toHaveLength(0);
  });

  it('does not dispatch for a pre-cancelled request', async () => {
    const f = fixture();
    const controller = new AbortController();
    controller.abort();
    await expect(f.service.checkIn(OWNER, input, controller.signal)).rejects.toMatchObject({ code: 'TRONCLASS_READ_TIMEOUT' });
    expect(f.bindings.requireBinding).not.toHaveBeenCalled();
  });

  it('honors cancellation after dispatch without a second PUT', async () => {
    const f = fixture();
    const controller = new AbortController();
    f.transport.mockImplementation(async (_binding, request) => {
      if (request.method === 'PUT') { controller.abort(); throw new Error('Connection cancelled'); }
      return envelope();
    });
    await expect(f.service.checkIn(OWNER, input, controller.signal)).rejects.toMatchObject({ code: 'TRONCLASS_READ_TIMEOUT' });
    expect(f.puts()).toHaveLength(1);
  });

  it('aborts a slow school read at the operation deadline without sending a PUT', async () => {
    vi.useFakeTimers();
    const f = fixture();
    let started!: () => void;
    const reading = new Promise<void>(resolve => { started = resolve; });
    f.transport.mockImplementation(async (_binding, _request, signal) => {
      started();
      return new Promise((_resolve, reject) => signal?.addEventListener('abort', () => reject(new NuniError(504, 'TRONCLASS_READ_TIMEOUT')), { once: true }));
    });
    const pending = f.service.checkIn(OWNER, input);
    const rejected = expect(pending).rejects.toMatchObject({ code: 'TRONCLASS_READ_TIMEOUT' });
    await reading;
    await vi.advanceTimersByTimeAsync(45_000);
    await rejected;
    expect(f.puts()).toHaveLength(0);
  });

  it('times out a hung binding store and cannot continue school work when its late result arrives', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const validBinding = await f.bindings.requireBinding();
    let release!: (binding: TronClassBoundSession) => void;
    f.bindings.requireBinding.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const pending = f.service.checkIn(OWNER, input);
    const rejected = expect(pending).rejects.toMatchObject({ code: 'TRONCLASS_READ_TIMEOUT' });
    await vi.advanceTimersByTimeAsync(45_000);
    await rejected;
    release(validBinding);
    await Promise.resolve();
    expect(f.identity).not.toHaveBeenCalled();
    expect(f.transport).not.toHaveBeenCalled();
    // The pending-click lock is released after timeout; an entirely new operation can proceed.
    expect(await f.service.checkIn(OWNER, input)).toMatchObject({ outcome: 'confirmed' });
    expect(f.puts()).toHaveLength(1);
  });

  it('blocks duplicate clicks across service instances while the original PUT is pending', async () => {
    const f = fixture();
    let release!: () => void;
    let started!: () => void;
    const held = new Promise<void>(resolve => { release = resolve; });
    const writing = new Promise<void>(resolve => { started = resolve; });
    let answered = false;
    f.transport.mockImplementation(async (_binding, request) => {
      if (request.method === 'PUT') { started(); await held; answered = true; return {}; }
      return answered ? present() : envelope();
    });
    const first = f.service.checkIn(OWNER, input);
    await writing;
    await expect(createTronClassAttendanceService(f.deps).checkIn(OWNER, input)).rejects.toMatchObject({ code: 'TRONCLASS_ATTENDANCE_IN_PROGRESS' });
    release();
    expect(await first).toMatchObject({ outcome: 'confirmed' });
    expect(f.puts()).toHaveLength(1);
    expect(await f.service.checkIn(OWNER, input)).toMatchObject({ outcome: 'confirmed' });
    expect(f.puts()).toHaveLength(1);
  });
});
