// @vitest-environment node
import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createPuTimetableHandler, type PuTimetableFirestore, type PuTimetableSource } from './puTimetableHandler';
import { dispatchFnRequest, type FnRuntime } from './fnDispatch';
import { schoolSessionAwareVerifier } from './firebaseAdmin';
import { resetUidRateLimitForTests } from './uidRateLimit';

type Data = Record<string, unknown>;
const UID = 'pu-410000001';
const STUDENT = '410000001';
const OTHER_STUDENT = '499999999';
const NOW = Date.now();
const REVISION = 'a'.repeat(32);
const OWNER = `firebase:${UID}`;
const GRANT_ID = createHash('sha256').update(OWNER).digest('hex');
const GRANT = `_tronClassSchoolGrants/${GRANT_ID}`;
const BINDING = `_tronClassBindings/${GRANT_ID}`;
const SESSION = `_puSessions/timetable-${createHash('sha256').update(UID).digest('hex')}`;
const PROFILE = `users/${UID}`;
const MEMBER = `schools/pu/members/${UID}`;

function signedIdentity(): { uid: string } & Data {
  return {
    uid: UID, schoolId: 'pu', role: 'student', firebase: { sign_in_provider: 'custom' },
    schoolIdentitySource: 'tronclass', schoolIdentityAuthorityVersion: '2',
    tronClassOwnerKey: OWNER, tronClassGrantId: GRANT_ID, bindingRevision: REVISION,
    schoolIdentityExpiresAt: String(NOW + 600_000), campusCardStudentId: STUDENT,
  };
}

function timetable() {
  return {
    success: true, semester: '1151', partial: false,
    courses: [{ code: '1234', name: '資料庫', meetings: [
      { dayOfWeek: 2, startPeriod: 3, endPeriod: 4, startTime: '10:10', endTime: '12:00', location: 'PH303' },
    ] }],
  };
}

function fixture(connected = true) {
  const docs = new Map<string, Data>([
    [PROFILE, { schoolId: 'pu', studentId: STUDENT, role: 'student' }],
    [MEMBER, { status: 'active', role: 'member', studentId: STUDENT }],
    [GRANT, {
      uid: UID, ownerKey: OWNER, schoolId: 'pu', role: 'student', studentId: STUDENT,
      authorityVersion: '2', bindingRevision: REVISION, sourceUserId: 12, state: 'active',
      verifiedAt: new Date(NOW - 1_000), expiresAt: new Date(NOW + 600_000),
    }],
    [BINDING, { state: 'connected', schoolId: 'pu', ownerKey: OWNER, revision: REVISION, userId: 12 }],
  ]);
  if (connected) docs.set(SESSION, {
    ownerUid: UID, studentId: STUDENT, cookies: { portal: 'previous-cookie' },
    timetableRevision: REVISION, purpose: 'timetable', expiresAt: new Date(NOW + 600_000),
  });
  const failures = new Map<string, unknown>();
  const snapshot = (path: string) => {
    if (failures.has(path)) throw failures.get(path);
    const value = docs.get(path);
    return { exists: value !== undefined, data: () => value ? structuredClone(value) : undefined };
  };
  const db: PuTimetableFirestore = {
    doc: path => ({ path, get: async () => snapshot(path) }),
    collection: () => ({ where: () => ({ orderBy: () => ({ limit: () => ({ get: async () => ({ docs: [] }) }) }) }) }),
    async runTransaction(work) {
      const writes: Array<() => void> = [];
      const result = await work({
        get: async ref => snapshot(ref.path),
        set: (ref, value) => { writes.push(() => { docs.set(ref.path, structuredClone(value)); }); },
        delete: ref => { writes.push(() => { docs.delete(ref.path); }); },
      });
      writes.forEach(write => write());
      return result;
    },
  };
  const source = {
    read: vi.fn<PuTimetableSource['read']>().mockResolvedValue(timetable()),
    connect: vi.fn<PuTimetableSource['connect']>().mockResolvedValue({
      cookies: { portal: 'new-cookie' }, timetable: timetable(),
    }),
  };
  const identity = signedIdentity();
  const handle = createPuTimetableHandler({ db, source, now: () => NOW });
  return {
    db, docs, source, failures, identity,
    readDocument: async (path: string) => snapshot(path).data(),
    call: (data: Data) => handle({ auth: { uid: UID, token: identity }, data }),
  };
}

function request(data: Data) {
  return new Request('https://nuni.tw/api/fn/puTimetable', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer synthetic-token' },
    body: JSON.stringify({ data }),
  });
}

beforeEach(resetUidRateLimitForTests);

describe('PU timetable trusted student identity', () => {
  it('accepts the signed student and server membership without a school request for status', async () => {
    const f = fixture();
    await expect(f.call({ action: 'status' })).resolves.toMatchObject({ connected: true, revision: REVISION });
    expect(f.source.read).not.toHaveBeenCalled();
    expect(f.source.connect).not.toHaveBeenCalled();
  });

  it.each(['read', 'connect'])('rejects %s when only the editable profile supplies a student number', async action => {
    const f = fixture();
    delete f.docs.get(MEMBER)!.studentId;
    await expect(f.call(action === 'read'
      ? { action, expectedRevision: REVISION }
      : { action, password: 'synthetic-password' })).rejects.toMatchObject({
      code: 'permission-denied', details: { code: 'PU_TIMETABLE_IDENTITY_MISMATCH' },
    });
    expect(f.source.read).not.toHaveBeenCalled();
    expect(f.source.connect).not.toHaveBeenCalled();
  });

  it.each(['read', 'connect'])('rejects %s after the profile student number is changed by the owner', async action => {
    const f = fixture();
    f.docs.get(PROFILE)!.studentId = OTHER_STUDENT;
    await expect(f.call(action === 'read'
      ? { action, expectedRevision: REVISION }
      : { action, password: 'synthetic-password' })).rejects.toMatchObject({ code: 'permission-denied' });
    expect(f.source.read).not.toHaveBeenCalled();
    expect(f.source.connect).not.toHaveBeenCalled();
  });

  it('rejects a membership student number that differs from the signed school identity', async () => {
    const f = fixture();
    f.docs.get(PROFILE)!.studentId = OTHER_STUDENT;
    f.docs.get(MEMBER)!.studentId = OTHER_STUDENT;
    await expect(f.call({ action: 'connect', password: 'synthetic-password' })).rejects.toMatchObject({ code: 'permission-denied' });
    expect(f.source.connect).not.toHaveBeenCalled();
  });
});

describe('PU timetable grant revocation during school requests', () => {
  it.each(['grant-revoked', 'binding-replaced'])('rejects a late read after %s', async change => {
    const f = fixture();
    f.source.read.mockImplementationOnce(async () => {
      if (change === 'grant-revoked') f.docs.get(GRANT)!.state = 'revoked';
      else f.docs.get(BINDING)!.revision = 'b'.repeat(32);
      return timetable();
    });
    await expect(f.call({ action: 'read', expectedRevision: REVISION })).rejects.toMatchObject({
      code: 'unauthenticated', details: { code: 'PU_TIMETABLE_SESSION_EXPIRED' },
    });
    expect(f.source.read).toHaveBeenCalledTimes(1);
  });

  it.each(['grant-revoked', 'binding-replaced'])('does not persist new cookies after %s during connect', async change => {
    const f = fixture(false);
    f.source.connect.mockImplementationOnce(async () => {
      expect(f.docs.get(SESSION)).toHaveProperty('pendingTimetableRevision');
      if (change === 'grant-revoked') f.docs.get(GRANT)!.state = 'revoked';
      else f.docs.get(BINDING)!.revision = 'b'.repeat(32);
      return { cookies: { portal: 'late-private-cookie' }, timetable: timetable() };
    });
    await expect(f.call({ action: 'connect', password: 'synthetic-password' })).rejects.toMatchObject({
      code: 'unauthenticated', details: { code: 'PU_TIMETABLE_SESSION_EXPIRED' },
    });
    expect(f.docs.has(SESSION)).toBe(false);
  });
});

describe('PU timetable transient authority failures', () => {
  it.each(['before-read', 'after-read'])('keeps a grant database outage %s retryable', async stage => {
    const f = fixture();
    const failure = Object.assign(new Error('private-firestore-host-and-cookie'), { code: 14 });
    if (stage === 'before-read') f.failures.set(GRANT, failure);
    else f.source.read.mockImplementationOnce(async () => {
      f.failures.set(GRANT, failure);
      return timetable();
    });
    const result = await f.call({ action: 'read', expectedRevision: REVISION }).catch(error => error);
    expect(result).toMatchObject({
      code: 'unavailable', httpErrorCode: { status: 503 }, details: { code: 'PU_TIMETABLE_UNAVAILABLE' },
    });
    expect(JSON.stringify(result)).not.toContain('private-firestore-host-and-cookie');
    expect(f.docs.get(SESSION)).toMatchObject({ timetableRevision: REVISION, cookies: { portal: 'previous-cookie' } });
  });

  it('returns 503 when the real school-aware entry verifier cannot read the grant', async () => {
    const f = fixture();
    f.failures.set(GRANT, Object.assign(new Error('private-grant-path'), { code: 14 }));
    const verify = vi.fn().mockResolvedValue(f.identity);
    const response = await dispatchFnRequest('puTimetable', request({ action: 'status' }), {
      db: f.db as unknown as FnRuntime['db'],
      verifyIdToken: schoolSessionAwareVerifier(verify, f.readDocument), puTimetableSource: f.source,
    });
    expect(response.status).toBe(503);
    const body = await response.json();
    expect(body).toMatchObject({ error: { status: 'UNAVAILABLE', details: { code: 'PU_TIMETABLE_UNAVAILABLE' } } });
    expect(JSON.stringify(body)).not.toContain('private-grant-path');
    expect(verify).toHaveBeenCalledExactlyOnceWith('synthetic-token', true);
    expect(f.source.read).not.toHaveBeenCalled();
    expect(f.source.connect).not.toHaveBeenCalled();
  });

  it('still returns 401 for a definitively revoked signed grant at the entry verifier', async () => {
    const f = fixture();
    f.docs.get(GRANT)!.state = 'revoked';
    const response = await dispatchFnRequest('puTimetable', request({ action: 'status' }), {
      db: f.db as unknown as FnRuntime['db'],
      verifyIdToken: schoolSessionAwareVerifier(vi.fn().mockResolvedValue(f.identity), f.readDocument),
      puTimetableSource: f.source,
    });
    expect(response.status).toBe(401);
    expect(f.source.read).not.toHaveBeenCalled();
    expect(f.source.connect).not.toHaveBeenCalled();
  });
});
