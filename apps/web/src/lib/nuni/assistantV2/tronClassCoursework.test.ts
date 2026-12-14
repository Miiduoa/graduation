// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TronClassSnapshot } from '../../tronClassIntegrationTypes';
import type { TronClassBoundSession, TronClassSchoolBoundSession } from '../../server/tronClassBinding';
import type { TronClassSchoolIdentity } from '../../server/tronClassSchoolIdentity';
import type { TronClassAgentGrant, TronClassRequiredAgentGrant } from '@campus/shared/src/tronClassAgentPermissions';
import type { CourseworkWorkloadRequest } from '@campus/shared/src/courseworkWorkload';
import { assertTronClassCourseworkSourceCurrent, readTronClassCourseworkBatch, readTronClassCourseworkSource,
  type TronClassCourseworkDependencies } from './tronClassCourseworkAdapter';
import { confirm, eventRecord, reconcile } from './actions';
import { courseworkStudyGuard, courseworkStudyTarget } from './courseworkStudy';
import { readCourseworkFollowup } from './courseworkFollowup';
import { prepareCourseworkRecoveryRequest } from './courseworkRecovery';
import { prepareCourseworkWorkload } from './courseworkWorkload';
import { FIXTURE_NOW as now, FIXTURE_SECRET as secret, fixtureAdapter, fixtureBinding } from './fixtures';
import { run } from './runner';
import { V2Error, eventArgs, type Card, type Ledger, type Obj, type TronClassCourseworkSource } from './contracts';

vi.mock('server-only', () => ({}));
const revision = 'a'.repeat(32), grantVersion = 'b'.repeat(32);
const target: TronClassCourseworkSource = { source: 'tronclass', courseId: 12, homeworkId: 51, revision, kind: 'assignment' };
const binding = { ...fixtureBinding, schoolId: 'pu', session: 's'.repeat(43) };
beforeEach(() => { vi.spyOn(Date, 'now').mockReturnValue(now); });
afterEach(() => { vi.restoreAllMocks(); });

function schoolSource() {
  const controller = new AbortController();
  const bound: TronClassBoundSession = { schoolId: 'pu', revision, account: 's1234567', userId: 7,
    userName: '合成學生', cookies: { session: 'synthetic-private-cookie' }, expiresAt: new Date(now + 3600000).toISOString() };
  const grant: TronClassRequiredAgentGrant = { revision, version: grantVersion,
    permissions: { readCourseData: true, downloadMaterials: false, prepareHomework: false }, updatedAt: new Date(now).toISOString() };
  const identity: TronClassSchoolIdentity = { schoolId: 'pu', issuer: 'https://tronclass.pu.edu.tw', subject: '7',
    account: '1234567@pu.edu.tw', role: 'student', studentId: '1234567', displayName: '合成學生' };
  const snapshot: TronClassSnapshot = { revision, fetchedAt: new Date(now).toISOString(), partial: false, errors: [],
    courses: [{ id: 12, name: '合成資料結構', code: 'CS301', teachers: [], semester: '115-1', status: 'ongoing', courseRole: 'student',
      studentAuthorized: true, href: 'https://tronclass.pu.edu.tw/course/12' }],
    homework: [{ id: 51, courseId: 12, courseName: '合成資料結構', title: '樹與圖作業',
      deadline: '2026-11-05T23:59:00+08:00', deadlineLabel: '11/5 23:59', description: '完成樹與圖練習',
      submitted: false, href: 'https://tronclass.pu.edu.tw/course/12/learning-activity/full-screen#/51' }],
    announcements: [], materials: [] };
  const owner = 'platform:pa_synthetic-student';
  const bindings = {
    requireBinding: vi.fn(async (key: string, expected?: string) => {
      expect(key).toBe(owner);
      if (expected !== bound.revision) throw new V2Error(409, 'TRONCLASS_BINDING_CHANGED');
      return structuredClone(bound);
    }),
    assertCurrent: vi.fn(async (key: string, expected: string, studentId?: number) => {
      expect(key).toBe(owner);
      if (bound.revision !== expected || (studentId !== undefined && bound.userId !== studentId))
        throw new V2Error(409, 'TRONCLASS_BINDING_CHANGED');
    }),
    refreshCookies: vi.fn(async (key: string, expected: TronClassSchoolBoundSession, updated: Readonly<Record<string, string>>) => {
      expect(key).toBe(owner);
      expect(expected).toEqual(bound);
      bound.cookies = { ...updated };
    }),
  };
  const grants = {
    require: vi.fn(async (key: string, scope: string, expected?: string) => {
      expect(key).toBe(owner); expect(scope).toBe('readCourseData');
      if (expected !== grant.revision) throw new V2Error(409, 'TRONCLASS_BINDING_CHANGED');
      if (!grant.permissions.readCourseData) throw new V2Error(403, 'TRONCLASS_AGENT_PERMISSION_REQUIRED');
      return structuredClone(grant);
    }),
    assertCurrent: vi.fn(async (key: string, expected: TronClassAgentGrant, scope: string) => {
      expect(key).toBe(owner); expect(scope).toBe('readCourseData');
      if (!grant.permissions.readCourseData) throw new V2Error(403, 'TRONCLASS_AGENT_PERMISSION_REQUIRED');
      if (expected.version !== grant.version || expected.revision !== grant.revision)
        throw new V2Error(409, 'TRONCLASS_AGENT_PERMISSION_CHANGED');
    }),
  };
  const verifyIdentity = vi.fn(async () => identity);
  const read = vi.fn<NonNullable<TronClassCourseworkDependencies['read']>>(async (_owner, _options, _signal, authorization) => {
    await authorization!.assertGrant();
    return structuredClone(snapshot);
  });
  const revalidateAccount = vi.fn(async () => {});
  const input = { schoolId: 'pu', accountId: 'pa_synthetic-student', target, signal: controller.signal, revalidateAccount };
  const dependencies: TronClassCourseworkDependencies = { bindings, grants, read, identity: verifyIdentity, now: () => now };
  return { input, dependencies, controller, bound, grant, identity, snapshot, bindings, grants, read, verifyIdentity, revalidateAccount };
}

describe('TronClass exact coursework authority', () => {
  it.each(['teacher', 'unknown', undefined] as const)('does not treat per-course role %s as a student assignment', async role => {
    const f = schoolSource();
    if (role === undefined) delete f.snapshot.courses[0].courseRole;
    else f.snapshot.courses[0].courseRole = role;
    delete f.snapshot.courses[0].studentAuthorized;
    await expect(readTronClassCourseworkSource(f.input, f.dependencies))
      .rejects.toMatchObject({ status: 403, code: 'COURSEWORK_UNAVAILABLE' });
    const options = f.read.mock.calls[0][1]!;
    expect(options.acceptCourseIndex?.(f.snapshot)).toBe(false);
  });

  it.each(['teacher', 'unknown'] as const)(
    'does not read leftover homework grant on a %s display role', async role => {
      const f = schoolSource();
      f.snapshot.courses[0].courseRole = role;
      f.snapshot.courses[0].studentAuthorized = true;
      await expect(readTronClassCourseworkSource(f.input, f.dependencies))
        .rejects.toMatchObject({ status: 403, code: 'COURSEWORK_UNAVAILABLE' });
      const options = f.read.mock.calls[0][1]!;
      expect(options.acceptCourseIndex?.(f.snapshot)).toBe(false);
    },
  );

  it('does not treat a display-only listed student as a homework grant', async () => {
    const f = schoolSource();
    delete f.snapshot.courses[0].studentAuthorized;
    f.snapshot.courses[0].courseRole = 'student';
    await expect(readTronClassCourseworkSource(f.input, f.dependencies))
      .rejects.toMatchObject({ status: 403, code: 'COURSEWORK_UNAVAILABLE' });
    const options = f.read.mock.calls[0][1]!;
    expect(options.acceptCourseIndex?.(f.snapshot)).toBe(false);
  });

  it('treats a complete non-instructor list without an explicit role as a homework grant', async () => {
    const f = schoolSource();
    f.snapshot.courses[0].courseRole = 'student';
    f.snapshot.courses[0].studentAuthorized = true;
    await expect(readTronClassCourseworkSource(f.input, f.dependencies))
      .resolves.toMatchObject({ task: expect.objectContaining({ id: '51' }) });
    const options = f.read.mock.calls[0][1]!;
    expect(options.acceptCourseIndex?.(f.snapshot)).toBe(true);
  });

  it('reads one complete course snapshot for several exact homework selections', async () => {
    const f = schoolSource();
    f.snapshot.homework.push({ ...f.snapshot.homework[0], id: 52, title: '第二份作業' });
    const targets = [target, { ...target, homeworkId: 52 }];
    const result = await readTronClassCourseworkBatch({ ...f.input, targets }, f.dependencies);
    expect(result.tasks.map(task => task.courseworkSource)).toEqual(targets);
    expect(result.tasks.map(task => task.id)).toEqual(['51', '52']);
    expect(f.read).toHaveBeenCalledOnce();
    expect(f.verifyIdentity).toHaveBeenCalledOnce();
    expect(f.revalidateAccount).toHaveBeenCalledTimes(2);
  });

  it.each([
    [], [target, target], [target, { ...target, courseId: 13, homeworkId: 52 }],
    [target, { ...target, revision: 'c'.repeat(32), homeworkId: 52 }],
    [{ ...target, courseId: '12' }], [{ ...target, homeworkId: 0 }],
    Array.from({ length: 7 }, (_, index) => ({ ...target, homeworkId: 51 + index })),
  ])('rejects an invalid or mixed batch before any school data read: %j', async (...targets) => {
    const f = schoolSource();
    await expect(readTronClassCourseworkBatch({ ...f.input,
      targets: targets as unknown as TronClassCourseworkSource[] }, f.dependencies)).rejects.toThrow();
    expect(f.read).not.toHaveBeenCalled();
    expect(f.verifyIdentity).not.toHaveBeenCalled();
    expect(f.revalidateAccount).not.toHaveBeenCalled();
  });

  it('persists a verified profile rotation before coursework reads so the next request receives the current school session', async () => {
    const f = schoolSource(), original = structuredClone(f.bound);
    const updatedCookies = { session: 'rotated-profile-session', 'XSRF-TOKEN': 'rotated-profile-xsrf' };
    f.verifyIdentity.mockResolvedValueOnce({ ...f.identity, updatedCookies });
    const result = await readTronClassCourseworkSource(f.input, f.dependencies);
    expect(f.bindings.refreshCookies).toHaveBeenCalledExactlyOnceWith('platform:pa_synthetic-student', original, updatedCookies);
    expect(f.bindings.refreshCookies.mock.invocationCallOrder[0]).toBeLessThan(f.read.mock.invocationCallOrder[0]);
    expect(f.bound.cookies).toEqual(updatedCookies);
    expect(f.read.mock.calls[0][3]?.binding).toEqual({ ...original, cookies: updatedCookies });
    expect(JSON.stringify(result)).not.toContain('rotated-profile-');
    await readTronClassCourseworkSource(f.input, f.dependencies);
    expect(f.read.mock.calls[1][3]?.binding.cookies).toEqual(updatedCookies);
    expect(f.bindings.refreshCookies).toHaveBeenCalledTimes(1);
  });

  it.each(['subject', 'account', 'role'] as const)('never persists rotated cookies from an unverified %s identity', async field => {
    const f = schoolSource();
    f.verifyIdentity.mockResolvedValue({ ...f.identity,
      ...(field === 'subject' ? { subject: '8' } : field === 'account'
        ? { account: '7654321@pu.edu.tw' } : { role: 'teacher' as const }),
      updatedCookies: { session: 'unverified-profile-cookie' } });
    await expect(readTronClassCourseworkSource(f.input, f.dependencies)).rejects.toMatchObject({ code: 'COURSEWORK_UNAVAILABLE' });
    expect(f.bindings.refreshCookies).not.toHaveBeenCalled();
    expect(f.read).not.toHaveBeenCalled();
  });

  it.each(['platform-session', 'binding', 'read-grant', 'grant-version', 'cancelled'] as const)(
    'does not persist or read a rotated profile after %s changes during verification', async change => {
      const f = schoolSource();
      f.verifyIdentity.mockImplementation(async () => {
        if (change === 'platform-session') f.revalidateAccount.mockRejectedValue(new V2Error(401, 'SESSION_CHANGED'));
        if (change === 'binding') f.bound.revision = 'c'.repeat(32);
        if (change === 'read-grant') f.grant.permissions.readCourseData = false;
        if (change === 'grant-version') f.grant.version = 'c'.repeat(32);
        if (change === 'cancelled') f.controller.abort();
        return { ...f.identity, updatedCookies: { session: 'late-profile-cookie' } };
      });
      await expect(readTronClassCourseworkSource(f.input, f.dependencies)).rejects.toThrow();
      expect(f.bindings.refreshCookies).not.toHaveBeenCalled();
      expect(f.read).not.toHaveBeenCalled();
    },
  );

  it.each(['TRONCLASS_COOKIE_REFRESH_CONFLICT', 'TRONCLASS_BINDING_CHANGED', 'TRONCLASS_RECONNECT_REQUIRED'])(
    'stops without reading coursework or overwriting the binding when cookie persistence rejects with %s', async code => {
      const f = schoolSource(), original = structuredClone(f.bound);
      f.verifyIdentity.mockResolvedValue({ ...f.identity, updatedCookies: { session: 'late-profile-cookie' } });
      f.bindings.refreshCookies.mockRejectedValue(new V2Error(409, code));
      await expect(readTronClassCourseworkSource(f.input, f.dependencies)).rejects.toMatchObject({ code });
      expect(f.bindings.refreshCookies).toHaveBeenCalledTimes(1);
      expect(f.bound).toEqual(original);
      expect(f.read).not.toHaveBeenCalled();
    },
  );

  it.each(['read-grant', 'binding', 'cancelled'] as const)(
    'rechecks authority and cancellation after cookie persistence before any coursework read: %s', async change => {
      const f = schoolSource();
      f.verifyIdentity.mockResolvedValue({ ...f.identity, updatedCookies: { session: 'verified-profile-cookie' } });
      f.bindings.refreshCookies.mockImplementation(async () => {
        if (change === 'read-grant') f.grant.permissions.readCourseData = false;
        if (change === 'binding') f.bound.revision = 'c'.repeat(32);
        if (change === 'cancelled') f.controller.abort();
      });
      await expect(readTronClassCourseworkSource(f.input, f.dependencies)).rejects.toThrow();
      expect(f.bindings.refreshCookies).toHaveBeenCalledTimes(1);
      expect(f.read).not.toHaveBeenCalled();
    },
  );

  it('reads only the selected course for the verified student and carries no school credentials or content in the public identity', async () => {
    const f = schoolSource();
    const result = await readTronClassCourseworkSource(f.input, f.dependencies);
    expect(result).toMatchObject({ course: { id: '12', title: '合成資料結構' }, task: { id: '51', courseId: '12',
      kind: 'assignment', state: 'open', submitted: false, courseworkSource: target, courseworkGrantVersion: grantVersion } });
    expect(result.task.courseworkContentHash).toMatch(/^[a-f0-9]{64}$/);
    expect(JSON.stringify(result)).not.toContain('synthetic-private-cookie');
    expect(JSON.stringify(result)).not.toContain('s1234567');
    expect(result.task).not.toHaveProperty('description');
    expect(f.revalidateAccount).toHaveBeenCalledTimes(2);
    expect(f.bindings.refreshCookies).not.toHaveBeenCalled();
    expect(f.read).toHaveBeenCalledWith('platform:pa_synthetic-student', {
      courseId: 12, revision, requireCompleteCourses: true, acceptCourseIndex: expect.any(Function),
      include: { homework: true, announcements: false, materials: false },
    }, f.controller.signal, expect.objectContaining({ binding: f.bound, assertGrant: expect.any(Function) }));
  });

  it.each(['permission', 'school', 'revision', 'account', 'identity'])(
    'rejects invalid %s before reading coursework', async failure => {
      const f = schoolSource();
      if (failure === 'permission') f.grant.permissions.readCourseData = false;
      if (failure === 'school') f.input.schoolId = 'ntu';
      if (failure === 'revision') f.bound.revision = 'c'.repeat(32);
      if (failure === 'account') f.revalidateAccount.mockRejectedValue(new V2Error(401, 'SESSION_CHANGED'));
      if (failure === 'identity') f.verifyIdentity.mockResolvedValue({
        schoolId: 'pu', issuer: 'https://tronclass.pu.edu.tw', subject: '8', account: 's1234567',
        role: 'student', studentId: '1234567', displayName: null,
      });
      await expect(readTronClassCourseworkSource(f.input, f.dependencies)).rejects.toThrow();
      expect(f.read).not.toHaveBeenCalled();
    },
  );

  it.each(['teacher', 'unknown'] as const)('requires an explicitly verified student rather than a %s profile', async role => {
    const f = schoolSource();
    f.verifyIdentity.mockImplementation(async () => ({ schoolId: 'pu', issuer: 'https://tronclass.pu.edu.tw',
      subject: '7', account: 's1234567', role, studentId: '1234567', displayName: null }));
    await expect(readTronClassCourseworkSource(f.input, f.dependencies)).rejects.toMatchObject({ status: 403 });
    expect(f.read).not.toHaveBeenCalled();
  });

  it.each(['partial', 'errors', 'missing-course', 'missing-task', 'different-course', 'duplicate-task', 'unknown-submitted', 'revision'])(
    'cannot authorize an exact task from %s source evidence', async failure => {
      const f = schoolSource();
      if (failure === 'partial') f.snapshot.partial = true;
      if (failure === 'errors') f.snapshot.errors.push({ courseId: 12, area: 'homework', message: 'incomplete' });
      if (failure === 'missing-course') f.snapshot.courses = [];
      if (failure === 'missing-task') f.snapshot.homework = [];
      if (failure === 'different-course') f.snapshot.homework[0].courseId = 13;
      if (failure === 'duplicate-task') f.snapshot.homework.push({ ...f.snapshot.homework[0] });
      if (failure === 'unknown-submitted') f.snapshot.homework[0].submitted = null;
      if (failure === 'revision') f.snapshot.revision = 'd'.repeat(32);
      await expect(readTronClassCourseworkSource(f.input, f.dependencies)).rejects.toThrow();
    },
  );

  it.each(['revoked-during-read', 'rebound-during-read', 'switched-after-read', 'cancelled-after-read'])(
    'withdraws a successful-looking read when %s', async failure => {
      const f = schoolSource();
      f.read.mockImplementation(async () => {
        if (failure === 'revoked-during-read') f.grant.permissions.readCourseData = false;
        if (failure === 'rebound-during-read') f.bound.revision = 'c'.repeat(32);
        if (failure === 'switched-after-read') f.revalidateAccount.mockRejectedValue(new V2Error(401, 'SESSION_CHANGED'));
        if (failure === 'cancelled-after-read') f.controller.abort();
        return f.snapshot;
      });
      await expect(readTronClassCourseworkSource(f.input, f.dependencies)).rejects.toThrow();
    },
  );

  it('pins the existing read grant without requiring homework preparation or creating consent', async () => {
    const f = schoolSource();
    await expect(assertTronClassCourseworkSourceCurrent({ ...f.input, grantVersion }, f.dependencies)).resolves.toBeUndefined();
    expect(f.read).toHaveBeenCalledOnce();
    expect(f.read.mock.calls[0][1]).toMatchObject({
      courseId: target.courseId, include: { homework: false, announcements: false, materials: false },
    });
    f.grant.version = 'c'.repeat(32);
    await expect(assertTronClassCourseworkSourceCurrent({ ...f.input, grantVersion }, f.dependencies))
      .rejects.toMatchObject({ code: 'TRONCLASS_AGENT_PERMISSION_CHANGED' });
    expect(f.read).toHaveBeenCalledOnce();
    expect(f.verifyIdentity).not.toHaveBeenCalled();
  });

  it.each([
    ['an incomplete upcoming list', (snapshot: TronClassSnapshot) => {
      snapshot.partial = true;
      snapshot.errors.push({ courseId: null, area: 'courses', message: '尚未完整讀取即將開始的課程，請稍後重新整理。' });
    }, 502, 'COURSEWORK_UNAVAILABLE'],
    ['errors without the partial flag', (snapshot: TronClassSnapshot) => {
      snapshot.errors.push({ courseId: null, area: 'courses', message: '尚未完整讀取即將開始的課程，請稍後重新整理。' });
    }, 502, 'COURSEWORK_UNAVAILABLE'],
    ['a different binding revision', (snapshot: TronClassSnapshot) => {
      snapshot.revision = 'd'.repeat(32);
    }, 409, 'TRONCLASS_BINDING_CHANGED'],
  ] as const)('does not confirm a leftover grant from %s', async (_case, mutate, status, code) => {
    const f = schoolSource();
    mutate(f.snapshot);
    await expect(assertTronClassCourseworkSourceCurrent({ ...f.input, grantVersion }, f.dependencies))
      .rejects.toMatchObject({ status, code });
    expect(f.read).toHaveBeenCalledOnce();
    expect(f.verifyIdentity).not.toHaveBeenCalled();
  });

  it.each(['teacher', 'unknown'] as const)(
    'does not confirm leftover homework grant on a %s display role', async role => {
      const f = schoolSource();
      f.snapshot.courses[0].courseRole = role;
      f.snapshot.courses[0].studentAuthorized = true;
      await expect(assertTronClassCourseworkSourceCurrent({ ...f.input, grantVersion }, f.dependencies))
        .rejects.toMatchObject({ status: 403, code: 'COURSEWORK_UNAVAILABLE' });
      expect(f.read).toHaveBeenCalledOnce();
      expect(f.read.mock.calls[0][1]).toMatchObject({
        include: { homework: false, announcements: false, materials: false },
      });
      expect(f.verifyIdentity).not.toHaveBeenCalled();
    },
  );

  it('checks the grant after the final binding await before releasing a source snapshot', async () => {
    const f = schoolSource();
    const checkBinding = f.bindings.assertCurrent.getMockImplementation()!;
    f.bindings.assertCurrent.mockImplementation(async (...args) => {
      await checkBinding(...args);
      if (f.revalidateAccount.mock.calls.length === 2) f.grant.permissions.readCourseData = false;
    });
    await expect(readTronClassCourseworkSource(f.input, f.dependencies))
      .rejects.toMatchObject({ code: 'TRONCLASS_AGENT_PERMISSION_REQUIRED' });
    expect(f.read).toHaveBeenCalledOnce();
  });
});

function lifecycle() {
  const school = schoolSource();
  const base = fixtureAdapter();
  let ledger: Ledger = { ...base.snapshot(), schoolId: 'pu', records: base.snapshot().records.map(row => ({ ...row, schoolId: 'pu',
    ...(row.kind === 'timetable' ? { startTime: row.startTime === '13:00' ? '13:10' : '09:10' } : {}) })) };
  const writes: Obj[] = [];
  const adapter = base.adapter;
  adapter.ledger = async () => structuredClone(ledger);
  adapter.write = vi.fn(async input => {
    if (input.schoolId !== 'pu' || input.expectedRevision !== ledger.revision)
      throw new V2Error(409, 'PERSONAL_IMPORT_REVISION_CONFLICT');
    writes.push(structuredClone(input));
    ledger = { ...ledger, revision: ledger.revision + 1, records: structuredClone(input.records) };
    return structuredClone(ledger);
  });
  adapter.course = vi.fn(async () => { throw new Error('TC IDs cannot enter nuni course access'); });
  adapter.work = vi.fn(async () => { throw new Error('TC IDs cannot enter nuni work'); });
  adapter.tronClassCoursework = vi.fn(selected => readTronClassCourseworkSource({ ...school.input, target: selected }, school.dependencies));
  adapter.tronClassCourseworkBatch = vi.fn(targets => readTronClassCourseworkBatch({ ...school.input, targets }, school.dependencies));
  adapter.assertTronClassCourseworkCurrent = vi.fn((selected, version) =>
    assertTronClassCourseworkSourceCurrent({ ...school.input, target: selected, grantVersion: version }, school.dependencies));
  const model = vi.fn(async () => { throw new Error('Selected school task never goes to a model'); });
  const prepare = (at = now) => run({ question: '安排這份作業 30 分鐘', studyTarget: target, history: [],
    binding, adapter, secret, now: at, writes: true, signal: school.controller.signal, model, log: () => {} });
  const save = (card: Card, at = now) => confirm(binding, { token: card.token, args: card.args }, secret, at, adapter, true, () => at);
  const followup = (card: Card, at = now) => readCourseworkFollowup({ binding, proof: { token: card.token, args: card.args }, secret, now: at, adapter });
  const recover = (card: Card, selected = target) => prepareCourseworkRecoveryRequest({ target: selected,
    recovery: { issuedContext: binding.session, conversationId: binding.conversationId, token: card.token, args: eventArgs(card.args) },
    adapter, binding, secret, writes: true, now: now + 40 * 60_000, signal: school.controller.signal });
  const workload = (patch: Partial<CourseworkWorkloadRequest> = {}, writes = true) => prepareCourseworkWorkload({
    workload: { tasks: [{ ...target, estimatedMinutes: 90 }], dailyBudgetMinutes: 180,
      sessionMinutes: 30, fromTime: '18:00', toTime: '21:00', ...patch },
    adapter, binding, secret, writes, now, signal: school.controller.signal,
  });
  return { ...school, sourceSnapshot: school.snapshot, adapter, writes, model, prepare, save, followup, recover, workload, snapshot: () => ledger };
}

describe('TronClass batch workload with verified reservations', () => {
  const savedProof = (card: Card) => ({ issuedContext: binding.session, conversationId: binding.conversationId,
    token: card.token, args: eventArgs(card.args) });

  it('does not plan leftover homework grant after a conflicting display role', async () => {
    const f = lifecycle();
    f.sourceSnapshot.courses[0].courseRole = 'unknown';
    f.sourceSnapshot.courses[0].studentAuthorized = true;
    const result = await f.workload();
    expect(result.cards).toEqual([]);
    expect(result.workload).toMatchObject({ plannedMinutes: 0, unplannedMinutes: 90 });
    expect(result.workload.tasks[0].reasons).toContain('selection_unavailable');
    expect(f.writes).toHaveLength(0);
  });

  it('does not confirm leftover homework grant after the display role is no longer student', async () => {
    const f = lifecycle();
    const result = await f.workload({ tasks: [{ ...target, estimatedMinutes: 30 }] });
    f.sourceSnapshot.courses[0].courseRole = 'unknown';
    f.sourceSnapshot.courses[0].studentAuthorized = true;
    await expect(f.save(result.cards[0])).rejects.toMatchObject({ status: 403, code: 'COURSEWORK_UNAVAILABLE' });
    expect(f.writes).toHaveLength(0);
  });

  it('does not confirm leftover homework grant after upcoming courses fail', async () => {
    const f = lifecycle();
    const result = await f.workload({ tasks: [{ ...target, estimatedMinutes: 30 }] });
    f.sourceSnapshot.partial = true;
    f.sourceSnapshot.errors.push({
      courseId: null, area: 'courses', message: '尚未完整讀取即將開始的課程，請稍後重新整理。',
    });
    await expect(f.save(result.cards[0])).rejects.toMatchObject({ status: 502, code: 'COURSEWORK_UNAVAILABLE' });
    expect(f.writes).toHaveLength(0);
  });

  it('does not confirm leftover homework grant after the course index reports errors without partial', async () => {
    const f = lifecycle();
    const result = await f.workload({ tasks: [{ ...target, estimatedMinutes: 30 }] });
    f.sourceSnapshot.errors.push({
      courseId: null, area: 'courses', message: '尚未完整讀取即將開始的課程，請稍後重新整理。',
    });
    await expect(f.save(result.cards[0])).rejects.toMatchObject({ status: 502, code: 'COURSEWORK_UNAVAILABLE' });
    expect(f.writes).toHaveLength(0);
  });

  it('does not confirm leftover homework grant after the course index revision changes', async () => {
    const f = lifecycle();
    const result = await f.workload({ tasks: [{ ...target, estimatedMinutes: 30 }] });
    f.sourceSnapshot.revision = 'd'.repeat(32);
    await expect(f.save(result.cards[0])).rejects.toMatchObject({ status: 409, code: 'TRONCLASS_BINDING_CHANGED' });
    expect(f.writes).toHaveLength(0);
  });

  it('plans two selected homework items from one source read and confirms every signed event in sequence', async () => {
    const f = lifecycle();
    f.sourceSnapshot.homework.push({ ...f.sourceSnapshot.homework[0], id: 52, title: '第二份作業' });
    const result = await f.workload({ tasks: [{ ...target, estimatedMinutes: 60 }, { ...target, homeworkId: 52, estimatedMinutes: 30 }] });
    expect(result.workload).toMatchObject({ sourceCoverage: 'complete', plannedMinutes: 90, unplannedMinutes: 0 });
    expect(result.workload.tasks.map(task => task.source)).toEqual(['tronclass', 'tronclass']);
    expect(result.workload.sessions.every(session => !('workspaceId' in session) && !('taskId' in session))).toBe(true);
    expect(result.cards).toHaveLength(3);
    expect(f.read).toHaveBeenCalledTimes(2);
    expect(f.verifyIdentity).toHaveBeenCalledOnce();
    expect(f.adapter.assertTronClassCourseworkCurrent).toHaveBeenCalledOnce();
    expect(f.writes).toHaveLength(0);
    for (const card of result.cards) expect(await f.save(card)).toMatchObject({ status: 'verified' });
    expect(f.writes).toHaveLength(3);
    expect(f.read).toHaveBeenCalledTimes(8);
    expect(await f.followup(result.cards[0])).toMatchObject({ task: target, calendar: 'matching', status: 'scheduled' });
    expect(f.adapter.course).not.toHaveBeenCalled(); expect(f.adapter.work).not.toHaveBeenCalled();
    expect(f.model).not.toHaveBeenCalled();
  });

  it('covers a 90-minute request with its existing verified 30 minutes and proposes only the missing 60', async () => {
    const f = lifecycle(), first = await f.workload({ tasks: [{ ...target, estimatedMinutes: 30 }] });
    await f.save(first.cards[0]);
    const result = await f.workload({ existingPlans: [savedProof(first.cards[0])] });
    expect(result.workload).toMatchObject({ reservedMinutes: 30, plannedMinutes: 60, unplannedMinutes: 0 });
    expect(result.cards).toHaveLength(2);
    expect(result.workload.tasks[0]).toMatchObject({ ...target, reservedMinutes: 30 });
  });

  it('keeps native IDs separate from an identically numbered TronClass course and homework', async () => {
    const f = lifecycle();
    f.adapter.workloadCourse = vi.fn(async id => ({ id, title: '平台課程' }));
    f.adapter.work = vi.fn(async (id: string) => [{ id: '51', courseId: id, kind: 'assignment' as const, title: '平台作業',
      dueAt: '2026-11-05T23:59:00+08:00', submitted: false, state: 'open' }]);
    const result = await f.workload({ tasks: [{ ...target, estimatedMinutes: 30 },
      { workspaceId: '12', taskId: '51', kind: 'assignment', estimatedMinutes: 30 }] });
    expect(result.workload.tasks).toMatchObject([{ ...target, title: '樹與圖作業', plannedMinutes: 30 },
      { workspaceId: '12', taskId: '51', title: '平台作業', plannedMinutes: 30 }]);
    expect(result.cards).toHaveLength(2);
    expect(f.adapter.work).toHaveBeenCalledExactlyOnceWith('12');
    expect(f.adapter.tronClassCourseworkBatch).toHaveBeenCalledOnce();
  });

  it('does not credit or silently replan an old-binding proof with the same numeric homework IDs', async () => {
    const f = lifecycle(), first = await f.workload({ tasks: [{ ...target, estimatedMinutes: 30 }] });
    await f.save(first.cards[0]);
    const nextRevision = 'c'.repeat(32);
    f.bound.revision = nextRevision; f.grant.revision = nextRevision; f.sourceSnapshot.revision = nextRevision;
    const result = await f.workload({ tasks: [{ ...target, revision: nextRevision, estimatedMinutes: 90 }],
      existingPlans: [savedProof(first.cards[0])] });
    expect(result.workload).toMatchObject({ reservedMinutes: 0, plannedMinutes: 0, unplannedMinutes: 90 });
    expect(result.workload.tasks[0].reasons).toContain('existing_source_changed');
    expect(result.cards).toEqual([]);
    expect(f.writes).toHaveLength(1);
  });

  it.each(['description', 'grant-version'] as const)('rejects reservation coverage after the source %s changes', async change => {
    const f = lifecycle(), first = await f.workload({ tasks: [{ ...target, estimatedMinutes: 30 }] });
    await f.save(first.cards[0]);
    if (change === 'description') f.sourceSnapshot.homework[0].description = '老師已更換題目';
    else f.grant.version = 'c'.repeat(32);
    const result = await f.workload({ existingPlans: [savedProof(first.cards[0])] });
    expect(result.workload.tasks[0]).toMatchObject({ reservedMinutes: 0, plannedMinutes: 0 });
    expect(result.workload.tasks[0].reasons).toContain('existing_source_changed');
    expect(result.cards).toEqual([]);
  });

  it.each([true, false])('rechecks a revoked read grant after the final permission await, including writes=%s', async writes => {
    const f = lifecycle();
    let permissions = 0;
    f.adapter.permissions = async () => {
      if (++permissions === 2) f.grant.permissions.readCourseData = false;
      return { createPersonalEvent: true, prepareFoodOrder: false, submitAssignment: false, submitTronClassHomework: false };
    };
    const result = await f.workload({}, writes);
    expect(result.workload.tasks[0]).toMatchObject({ title: null, courseTitle: null, plannedMinutes: 0, reservedMinutes: 0 });
    expect(result.workload.sourceCoverage).toBe('partial');
    expect(result.cards).toEqual([]);
    expect(f.writes).toHaveLength(0);
  });

  it('revalidates an entirely covered request even when it needs no new cards', async () => {
    const f = lifecycle(), first = await f.workload({ tasks: [{ ...target, estimatedMinutes: 30 }] });
    await f.save(first.cards[0]);
    let permissions = 0;
    f.adapter.permissions = async () => {
      if (++permissions === 2) f.grant.permissions.readCourseData = false;
      return { createPersonalEvent: true, prepareFoodOrder: false, submitAssignment: false, submitTronClassHomework: false };
    };
    const result = await f.workload({ tasks: [{ ...target, estimatedMinutes: 30 }], existingPlans: [savedProof(first.cards[0])] });
    expect(result.workload.tasks[0]).toMatchObject({ title: null, reservedMinutes: 0, plannedMinutes: 0 });
    expect(result.workload.tasks[0].reasons).toContain('existing_plan_unavailable');
    expect(result.cards).toEqual([]);
  });

  it('withdraws an unconfirmed workload card when the school source changes after another session was saved', async () => {
    const f = lifecycle(), result = await f.workload();
    await f.save(result.cards[0]);
    f.sourceSnapshot.homework[0].submitted = true;
    await expect(f.save(result.cards[1])).rejects.toThrow();
    expect(f.writes).toHaveLength(1);
    expect(await f.followup(result.cards[0])).toMatchObject({ status: 'submitted', calendar: 'matching' });
  });

  it('rejects confirmation when consent is revoked inside the final binding check', async () => {
    const f = lifecycle(), result = await f.workload({ tasks: [{ ...target, estimatedMinutes: 30 }] });
    const checkBinding = f.bindings.assertCurrent.getMockImplementation()!;
    f.bindings.assertCurrent.mockImplementation(async (...args) => {
      await checkBinding(...args);
      if (args[2] === undefined) f.grant.permissions.readCourseData = false;
    });
    await expect(f.save(result.cards[0])).rejects.toMatchObject({ code: 'TRONCLASS_AGENT_PERMISSION_REQUIRED' });
    expect(f.writes).toHaveLength(0);
  });

  it.each(['revoked', 'version-changed'] as const)(
    'hides source details when consent is %s while followup waits for a slower ledger', async change => {
      const f = lifecycle(), result = await f.workload({ tasks: [{ ...target, estimatedMinutes: 30 }] });
      await f.save(result.cards[0]);
      f.sourceSnapshot.homework[0].submitted = true;
      const readSource = f.adapter.tronClassCoursework!, readLedger = f.adapter.ledger;
      let sourceFinished = false;
      f.adapter.tronClassCoursework = async selected => {
        const current = await readSource(selected);
        sourceFinished = true;
        return current;
      };
      f.adapter.ledger = async () => {
        await vi.waitFor(() => expect(sourceFinished).toBe(true));
        if (change === 'revoked') f.grant.permissions.readCourseData = false;
        else f.grant.version = 'c'.repeat(32);
        return readLedger();
      };
      expect(await f.followup(result.cards[0])).toMatchObject({ status: 'unavailable', source: null,
        calendar: 'matching', task: target });
      expect(f.writes).toHaveLength(1);
    },
  );

  it('preserves platform-session failure after a slow followup ledger instead of reporting an ordinary unavailable source', async () => {
    const f = lifecycle(), result = await f.workload({ tasks: [{ ...target, estimatedMinutes: 30 }] });
    await f.save(result.cards[0]);
    const readSource = f.adapter.tronClassCoursework!, readLedger = f.adapter.ledger;
    let sourceFinished = false;
    f.adapter.tronClassCoursework = async selected => {
      const current = await readSource(selected);
      sourceFinished = true;
      return current;
    };
    f.adapter.ledger = async () => {
      await vi.waitFor(() => expect(sourceFinished).toBe(true));
      f.revalidateAccount.mockRejectedValue(new V2Error(401, 'SESSION_CHANGED'));
      return readLedger();
    };
    await expect(f.followup(result.cards[0])).rejects.toMatchObject({ status: 401, code: 'SESSION_CHANGED' });
    expect(f.writes).toHaveLength(1);
  });

  it('checks a freshly reauthorized submitted source using its current grant rather than the old proposal grant', async () => {
    const f = lifecycle(), result = await f.workload({ tasks: [{ ...target, estimatedMinutes: 30 }] });
    await f.save(result.cards[0]);
    f.grant.version = 'c'.repeat(32);
    f.sourceSnapshot.homework[0].submitted = true;
    expect(await f.followup(result.cards[0])).toMatchObject({ status: 'submitted', calendar: 'matching',
      source: { submitted: true }, task: target });
    expect(f.writes).toHaveLength(1);
  });

  it.each([
    { name: 'read-only', writes: false, noSlots: false },
    { name: 'no-slot', writes: true, noSlots: true },
  ])('rechecks school consent before the recovery $name result', async ({ writes, noSlots }) => {
    const f = lifecycle(), { cards: [card] } = await f.prepare();
    await f.save(card);
    f.adapter.ledger = async () => {
      f.grant.permissions.readCourseData = false;
      const ledger = structuredClone(f.snapshot());
      if (noSlots) ledger.records.push(eventRecord({ title: '已有其他安排', date: '2026-11-04',
        allDay: false, startTime: '11:20', endTime: '13:10' }, 'pu', 'av2_' + 'f'.repeat(32), now));
      return ledger;
    };
    const result = await prepareCourseworkRecoveryRequest({ target,
      recovery: { issuedContext: binding.session, conversationId: binding.conversationId,
        token: card.token, args: eventArgs(card.args) }, adapter: f.adapter, binding,
      secret, writes, now: now + 40 * 60_000, signal: f.controller.signal });
    expect(result).toMatchObject({ cards: [], stopReason: 'TRONCLASS_AGENT_PERMISSION_REQUIRED' });
    expect(result.steps.some(step => step.name === 'get_coursework_recovery' && step.status === 'ok')).toBe(false);
    expect(f.writes).toHaveLength(1);
  });

  it('abandons the whole preview when cancellation interrupts a later course that ignores its signal', async () => {
    const f = lifecycle();
    f.sourceSnapshot.courses.push({ ...f.sourceSnapshot.courses[0], id: 13 });
    f.sourceSnapshot.homework.push({ ...f.sourceSnapshot.homework[0], courseId: 13 });
    f.read.mockImplementation(async (_owner, options) => options?.courseId === 13
      ? new Promise<TronClassSnapshot>(() => {}) : structuredClone(f.sourceSnapshot));
    const rejected = expect(f.workload({ tasks: [{ ...target, estimatedMinutes: 30 },
      { ...target, courseId: 13, estimatedMinutes: 30 }] })).rejects.toThrow();
    await vi.waitFor(() => expect(f.read).toHaveBeenCalledTimes(2));
    f.controller.abort();
    await rejected;
    expect(f.adapter.assertTronClassCourseworkCurrent).not.toHaveBeenCalled();
    expect(f.writes).toHaveLength(0);
  });

  it('times out an uncooperative school read without producing an actionable preview', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const f = lifecycle();
      f.read.mockImplementation(() => new Promise<TronClassSnapshot>(() => {}));
      const rejected = expect(f.workload()).rejects.toThrow();
      await vi.waitFor(() => expect(f.read).toHaveBeenCalledOnce());
      await vi.advanceTimersByTimeAsync(40_001);
      await rejected;
      expect(f.adapter.assertTronClassCourseworkCurrent).not.toHaveBeenCalled();
      expect(f.writes).toHaveLength(0);
    } finally { vi.useRealTimers(); }
  });
});

describe('TronClass plan, confirmation, followup and recovery', () => {
  it('schedules a true source, freshly rechecks it on confirmation, and recovers the same receipt without another write', async () => {
    const f = lifecycle();
    const reply = await f.prepare();
    expect(reply).toMatchObject({ modelCalls: 0, stopReason: '' });
    expect(reply.cards).toHaveLength(1);
    expect(f.writes).toHaveLength(0);
    expect(reply.cards[0].args).toMatchObject({ date: '2026-11-04', startTime: '10:35', endTime: '11:05' });
    const card = reply.cards[0];
    expect(await f.save(card)).toMatchObject({ status: 'verified', replay: false });
    expect(f.read).toHaveBeenCalledTimes(4);
    expect(f.writes).toHaveLength(1);
    expect(f.snapshot().records.at(-1)).toMatchObject({ kind: 'events', schoolId: 'pu', ...card.args });
    expect(f.adapter.course).not.toHaveBeenCalled(); expect(f.adapter.work).not.toHaveBeenCalled();
    expect(f.model).not.toHaveBeenCalled();
    const followup = await f.followup(card);
    expect(followup).toMatchObject({ status: 'scheduled', calendar: 'matching', task: target, source: { submitted: false } });
    expect(followup.task).not.toHaveProperty('workspaceId');
    f.grant.permissions.readCourseData = false;
    expect(await f.save(card)).toMatchObject({ status: 'verified', replay: true });
    expect(await reconcile(binding, { token: card.token, args: card.args }, secret, now + 400000, f.adapter))
      .toMatchObject({ status: 'verified', replay: true });
    expect(f.writes).toHaveLength(1);
  });

  it.each(['submitted', 'deadline', 'description', 'grant-version', 'rebind', 'unknown-submitted'])(
    'withdraws old confirmation when %s changes', async change => {
      const f = lifecycle();
      const { cards: [card] } = await f.prepare();
      if (change === 'submitted') f.sourceSnapshot.homework[0].submitted = true;
      if (change === 'deadline') f.sourceSnapshot.homework[0].deadline = '2026-11-05T20:00:00+08:00';
      if (change === 'description') f.sourceSnapshot.homework[0].description = '老師換了題目';
      if (change === 'grant-version') f.grant.version = 'c'.repeat(32);
      if (change === 'rebind') f.bound.revision = 'c'.repeat(32);
      if (change === 'unknown-submitted') f.sourceSnapshot.homework[0].submitted = null;
      await expect(f.save(card)).rejects.toThrow();
      expect(f.writes).toHaveLength(0);
    },
  );

  it('rechecks read permission after the source and calendar guard and immediately before writing', async () => {
    const f = lifecycle();
    const { cards: [card] } = await f.prepare();
    let permissions = 0;
    f.adapter.permissions = async () => {
      if (++permissions === 2) f.grant.permissions.readCourseData = false;
      return { createPersonalEvent: true, prepareFoodOrder: false, submitAssignment: false, submitTronClassHomework: false };
    };
    await expect(f.save(card)).rejects.toMatchObject({ code: 'TRONCLASS_AGENT_PERMISSION_REQUIRED' });
    expect(f.writes).toHaveLength(0);
  });

  it('reports unavailable on revoked binding and only reports submitted from a fresh boolean source', async () => {
    const f = lifecycle();
    const { cards: [card] } = await f.prepare();
    await f.save(card);
    f.grant.permissions.readCourseData = false;
    expect(await f.followup(card)).toMatchObject({ status: 'unavailable', task: target, source: null });
    f.grant.permissions.readCourseData = true;
    f.sourceSnapshot.homework[0].submitted = true;
    expect(await f.followup(card)).toMatchObject({ status: 'submitted', calendar: 'matching', source: { submitted: true } });
    expect(f.writes).toHaveLength(1);
  });

  it('recovers an elapsed preparation once with the same signed source, rechecks it, and writes only another personal event', async () => {
    const f = lifecycle();
    const { cards: [card] } = await f.prepare();
    await f.save(card);
    expect(await f.followup(card, now + 40 * 60_000)).toMatchObject({ status: 'elapsed', source: { submitted: false } });
    const recovery = await f.recover(card);
    expect(recovery.cards).toHaveLength(1);
    expect(recovery.cards[0].args).toMatchObject({ startTime: '11:15', endTime: '11:45' });
    expect(f.writes).toHaveLength(1);
    await f.save(recovery.cards[0], now + 40 * 60_000);
    expect(f.writes).toHaveLength(2);
    expect((await f.recover(card)).stopReason).toBe('COURSEWORK_RECOVERY_EXISTS');
  });

  it('never recovers a different homework or a newly bound school session from the old proof', async () => {
    const f = lifecycle();
    const { cards: [card] } = await f.prepare();
    await f.save(card);
    expect(await f.recover(card, { ...target, homeworkId: 52 })).toMatchObject({ cards: [], stopReason: 'COURSEWORK_RECOVERY_UNAVAILABLE' });
    expect(await f.recover(card, { ...target, revision: 'c'.repeat(32) })).toMatchObject({ cards: [], stopReason: 'COURSEWORK_RECOVERY_UNAVAILABLE' });
    expect(f.writes).toHaveLength(1);
  });

  it('does not equate an elapsed deadline with closed school submissions or drop unfinished followup', async () => {
    const f = lifecycle();
    const { cards: [card] } = await f.prepare();
    await f.save(card);
    const overdue = Date.parse(f.sourceSnapshot.homework[0].deadline!) + 1;
    f.dependencies.now = () => overdue;
    expect(await f.followup(card, overdue)).toMatchObject({ status: 'elapsed', source: { state: 'open', submitted: false } });
    expect(await f.prepare(overdue)).toMatchObject({ cards: [], stopReason: 'COURSEWORK_DEADLINE_REQUIRED' });
    expect(f.writes).toHaveLength(1);
  });
});

describe('source discriminators remain strict', () => {
  it('preserves legacy nuni targets and requires an exact, revision-bound TC identity', () => {
    expect(courseworkStudyTarget({ workspaceId: 'course-a', taskId: '51', kind: 'assignment' }))
      .toEqual({ workspaceId: 'course-a', taskId: '51', kind: 'assignment' });
    expect(courseworkStudyTarget({ ...target, date: '2026-11-04' })).toEqual({ ...target, date: '2026-11-04' });
    for (const invalid of [{ ...target, workspaceId: '12' }, { ...target, taskId: '51' }, { ...target, kind: 'quiz' },
      { ...target, source: undefined }, { ...target, revision: undefined }, { ...target, courseId: '12' },
      { ...target, homeworkId: -1 }, { ...target, revision: 'old' }, { ...target, title: 'caller-title' }])
      expect(() => courseworkStudyTarget(invalid)).toThrow();
    expect(() => courseworkStudyGuard({ ...target, policy: 'coursework-gap', fingerprint: 'a'.repeat(64) })).toThrow();
    expect(courseworkStudyGuard({ ...target, policy: 'coursework-gap', fingerprint: 'a'.repeat(64), grantVersion }))
      .toMatchObject({ ...target, grantVersion });
    const prototypeField = JSON.parse(JSON.stringify(target).replace(/}$/, ',"__proto__":{"ignored":true}}'));
    expect(() => courseworkStudyTarget(prototypeField)).toThrow();
    const getter = vi.fn(() => 'tronclass');
    expect(() => courseworkStudyTarget(Object.defineProperty({ ...target }, 'source', { get: getter }))).toThrow();
    expect(getter).not.toHaveBeenCalled();
  });
});
