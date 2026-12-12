// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TronClassSnapshot } from '../../tronClassIntegrationTypes';
import type { TronClassBoundSession } from '../../server/tronClassBinding';
import type { TronClassSchoolIdentity } from '../../server/tronClassSchoolIdentity';
import type { TronClassAgentGrant, TronClassRequiredAgentGrant } from '@campus/shared/src/tronClassAgentPermissions';
import { assertTronClassCourseworkSourceCurrent, readTronClassCourseworkSource,
  type TronClassCourseworkDependencies } from './tronClassCourseworkAdapter';
import { confirm, reconcile } from './actions';
import { courseworkStudyGuard, courseworkStudyTarget } from './courseworkStudy';
import { readCourseworkFollowup } from './courseworkFollowup';
import { prepareCourseworkRecoveryRequest } from './courseworkRecovery';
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
    courses: [{ id: 12, name: '合成資料結構', code: 'CS301', teachers: [], semester: '115-1', status: 'ongoing',
      href: 'https://tronclass.pu.edu.tw/course/12' }],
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
    refreshCookies: vi.fn(async (key: string, expected: TronClassBoundSession, updated: Readonly<Record<string, string>>) => {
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
      courseId: 12, revision, requireCompleteCourses: true, include: { homework: true, announcements: false, materials: false },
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
    f.grant.version = 'c'.repeat(32);
    await expect(assertTronClassCourseworkSourceCurrent({ ...f.input, grantVersion }, f.dependencies))
      .rejects.toMatchObject({ code: 'TRONCLASS_AGENT_PERMISSION_CHANGED' });
    expect(f.read).not.toHaveBeenCalled();
    expect(f.verifyIdentity).not.toHaveBeenCalled();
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
  return { ...school, sourceSnapshot: school.snapshot, adapter, writes, model, prepare, save, followup, recover, snapshot: () => ledger };
}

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
    expect(f.read).toHaveBeenCalledTimes(2);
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
      return { createPersonalEvent: true, prepareFoodOrder: false, submitAssignment: false };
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
