// @vitest-environment node
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createPuTimetableHandler, type PuTimetableFirestore, type PuTimetableSource } from './puTimetableHandler';
import { HttpsError } from './httpsError';
import { dispatchFnRequest, type FnRuntime } from './fnDispatch';
import { getCloudFunctionUrl } from '../cloudFunctions';
import { resetUidRateLimitForTests } from './uidRateLimit';
import { officialAuditFixture } from '../../test/puOfficialCreditAudit';
import { createPuOfficialCreditAuditHandler, type PuOfficialCreditAuditSource } from './puOfficialCreditAuditHandler';
import { decodePuOfficialCreditAuditStorage, encodePuOfficialCreditAuditStorage } from './puOfficialCreditAuditStorage';
import { estimatePuSchoolDocumentBytes, PU_SCHOOL_DOCUMENT_BUDGET_BYTES, PU_SCHOOL_DOCUMENT_MAX_BYTES } from './puSchoolDocumentBudget';

const UID = 'pu-410000001';
const STUDENT = '410000001';
const NOW = Date.parse('2026-12-14T04:00:00.000Z');
const REF = `_puSessions/timetable-${createHash('sha256').update(UID).digest('hex')}`;
const LEGACY = '_puSessions/legacy';
const revision = 'a'.repeat(32);
const courses = [{ code: '1234', name: '資料庫', meetings: [
  { dayOfWeek: 2, startPeriod: 3, endPeriod: 4, startTime: '10:10', endTime: '12:00', location: 'PH303' },
] }];
const timetable = () => ({ success: true, semester: '1151', courses: structuredClone(courses), partial: false });
const auth = { uid: UID, token: { schoolId: 'pu', role: 'student' } };
const liveSession = () => ({ ownerUid: UID, studentId: STUDENT, cookies: { portal: 'school-secret' },
  expiresAt: new Date(NOW + 60_000), timetableRevision: revision, purpose: 'timetable' });
const auditReport = () => officialAuditFixture({ studentId: STUDENT, fetchedAt: new Date(NOW - 10_000).toISOString() });
const savedAudit = (bindingRevision = 'school-session') => ({
  officialCreditAudit: encodePuOfficialCreditAuditStorage(auditReport()),
  officialCreditAuditRevision: createHash('sha256').update(JSON.stringify([revision, bindingRevision])).digest('hex').slice(0, 32),
  mypuCookies: { MYPU: 'saved-private-mypu' },
});

const savedGrades = () => ({
  historicalGrades: { success: true, allSemesters: ['1142'],
    grades: [{ semester: '1142', courseName: '已保存課程', credits: 2, score: 91 }] },
  historicalGradesFetchedAt: NOW - 10_000,
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function fixture(options: { legacy?: boolean; connected?: boolean; signal?: AbortSignal } = {}) {
  const docs = new Map<string, Record<string, unknown>>([
    [`users/${UID}`, { schoolId: 'pu', studentId: STUDENT, role: 'student', department: '原本系所' }],
    [`schools/pu/members/${UID}`, { status: 'active', role: 'member', studentId: STUDENT }],
    ['_puSessions/another-owner', { ownerUid: 'pu-499999999', studentId: '499999999',
      cookies: { portal: 'someone-else-secret' }, expiresAt: new Date(NOW + 120_000) }],
  ]);
  if (options.legacy) docs.set(LEGACY, liveSession());
  if (options.connected) docs.set(REF, liveSession());
  const ref = (path: string) => ({ path, get: async () => snapshot(path) });
  function snapshot(path: string) {
    const value = docs.get(path);
    return { exists: !!value, data: () => value ? structuredClone(value) : undefined, ref: ref(path) };
  }
  const db: PuTimetableFirestore = {
    doc: ref,
    collection: (path) => ({ where: (field, _operator, value) => ({ orderBy: () => ({ limit: (count) => ({
      get: async () => ({ docs: [...docs].filter(([key, data]) => key.startsWith(path + '/') && data[field] === value)
        .sort((a, b) => (b[1].expiresAt as Date).getTime() - (a[1].expiresAt as Date).getTime())
        .slice(0, count).map(([key]) => snapshot(key)) }),
    }) }) }) }),
    async runTransaction(work) {
      const writes: Array<() => void> = [];
      const value = await work({
        get: async (document) => snapshot(document.path),
        set: (document, data) => { writes.push(() => { docs.set(document.path, structuredClone(data)); }); },
        delete: (document) => { writes.push(() => { docs.delete(document.path); }); },
      });
      writes.forEach(write => write());
      return value;
    },
  };
  const connect = vi.fn<PuTimetableSource['connect']>().mockResolvedValue({ cookies: { portal: 'fresh-secret' }, timetable: timetable() });
  const read = vi.fn<PuTimetableSource['read']>().mockResolvedValue(timetable());
  const source = { connect, read };
  let clock = NOW;
  const handle = createPuTimetableHandler({ db, source, now: () => clock, signal: options.signal });
  return { docs, db, source, connect, read, handle, clock: (next: number) => { clock = next; },
    call: (data: unknown) => handle({ auth, data }) };
}

describe('PU timetable only connection', () => {
  it.each(['read', 'connect'])('negotiates course credits for %s without changing released timetable shapes', async action => {
    const f = fixture({ connected: true });
    const withCredit = { ...timetable(), courses: [{ ...courses[0], credit: 0 }] };
    f.read.mockResolvedValue(withCredit);
    f.connect.mockResolvedValue({ cookies: { portal: 'fresh-secret' }, timetable: withCredit });
    const data = action === 'read' ? { action, expectedRevision: revision } : { action, password: 'fixture-password' };
    const legacy = await f.call(data);
    expect(legacy.kind).toBe('pu-timetable');
    if (legacy.kind === 'pu-timetable') expect(legacy.courses[0]).not.toHaveProperty('credit');
    const current = await f.call({ ...data, creditContextVersion: 1 });
    expect(current.kind).toBe('pu-timetable');
    if (current.kind === 'pu-timetable') expect(current.courses[0].credit).toBe(0);
    expect(withCredit.courses[0].credit).toBe(0);
  });

  it.each([0, 2, '1', null, true])('rejects unsupported credit contract %j without reading the school', async creditContextVersion => {
    const f = fixture({ connected: true });
    await expect(f.call({ action: 'read', expectedRevision: revision, creditContextVersion })).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(f.read).not.toHaveBeenCalled(); expect(f.connect).not.toHaveBeenCalled();
  });

  it('checks the server session without reading the school and keeps the endpoint same-origin', async () => {
    const f = fixture();
    expect(await f.call({ action: 'status' })).toEqual({ kind: 'pu-timetable-connection', ownerUid: UID,
      schoolId: 'pu', connected: false, revision: null, expiresAt: null });
    expect(f.connect).not.toHaveBeenCalled();
    expect(f.read).not.toHaveBeenCalled();
    expect(getCloudFunctionUrl('puTimetable', { env: { NEXT_PUBLIC_FUNCTIONS_BASE_URL: 'https://elsewhere.invalid' } }))
      .toBe('/api/fn/puTimetable');
  });

  it('connects and returns the same read once, stores no password or timetable, and never rewrites roles', async () => {
    const f = fixture();
    const profile = structuredClone(f.docs.get(`users/${UID}`));
    const membership = structuredClone(f.docs.get(`schools/pu/members/${UID}`));
    const result = await f.call({ action: 'connect', password: 'not-a-real-password' });
    expect(result).toMatchObject({ kind: 'pu-timetable', ownerUid: UID, schoolId: 'pu', semester: '1151', courses, partial: false });
    if (result.kind !== 'pu-timetable') throw new Error('Expected timetable snapshot');
    expect(result.revision).toMatch(/^[a-f0-9]{32}$/);
    expect(f.connect).toHaveBeenCalledExactlyOnceWith(STUDENT, 'not-a-real-password', undefined);
    expect(f.read).not.toHaveBeenCalled();
    expect(f.docs.get(`users/${UID}`)).toEqual(profile);
    expect(f.docs.get(`schools/pu/members/${UID}`)).toEqual(membership);
    expect(f.docs.get(REF)).toMatchObject({ ownerUid: UID, studentId: STUDENT, cookies: { portal: 'fresh-secret' }, purpose: 'timetable' });
    expect(JSON.stringify(f.docs.get(REF))).not.toMatch(/password|資料庫|pendingTimetableRevision/);
    expect(JSON.stringify(result)).not.toMatch(/secret|studentId|department|role|cookies|not-a-real-password/);
  });

  it.each([
    { action: 'connect', password: 'x', studentId: '499999999' },
    { action: 'connect', password: 'x', ownerUid: 'pu-499999999' },
    { action: 'read', expectedRevision: revision, dataType: 'grades' },
    { action: 'grades' },
    { action: 'status', cookies: { portal: 'injected' } },
    { action: 'read', expectedRevision: 'bad' },
    { action: 'connect', password: 'bad\npassword' },
  ])('rejects unscoped input before accessing school: %j', async data => {
    const f = fixture();
    await expect(f.call(data)).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(f.connect).not.toHaveBeenCalled(); expect(f.read).not.toHaveBeenCalled();
  });

  it.each([null, { uid: UID, token: { schoolId: 'other' } },
    { uid: UID, token: { schoolId: 'pu', firebase: { sign_in_provider: 'anonymous' } } }])
  ('rejects absent or unsuitable authentication', async invalid => {
    const f = fixture();
    await expect(f.handle({ auth: invalid, data: { action: 'connect', password: 'x' } })).rejects.toBeInstanceOf(HttpsError);
    expect(f.connect).not.toHaveBeenCalled();
  });

  it.each(['disabled-profile', 'disabled-member', 'changed-student', 'missing-student'])('blocks %s before school access', async reason => {
    const f = fixture({ connected: true });
    if (reason === 'disabled-profile') f.docs.get(`users/${UID}`)!.status = 'disabled';
    if (reason === 'disabled-member') f.docs.get(`schools/pu/members/${UID}`)!.status = 'inactive';
    if (reason === 'changed-student') f.docs.get(`schools/pu/members/${UID}`)!.studentId = '499999999';
    if (reason === 'missing-student') delete f.docs.get(`users/${UID}`)!.studentId;
    await expect(f.call({ action: 'read', expectedRevision: revision })).rejects.toMatchObject({ code: 'permission-denied' });
    expect(f.read).not.toHaveBeenCalled();
  });

  it('uses only an existing own legacy session and returns a bounded display snapshot', async () => {
    const f = fixture({ legacy: true });
    const state = await f.call({ action: 'status' });
    expect(state).toMatchObject({ connected: true, revision });
    if (state.kind !== 'pu-timetable-connection') throw new Error('Expected timetable connection');
    const result = await f.call({ action: 'read', expectedRevision: state.revision });
    expect(f.read).toHaveBeenCalledExactlyOnceWith({ portal: 'school-secret' }, STUDENT, undefined);
    expect(result).toMatchObject({ kind: 'pu-timetable', courses });
    expect(JSON.stringify(result)).not.toMatch(/school-secret|someone-else|cookies|studentId/);
  });

  it('never substitutes another owner or another student session', async () => {
    const f = fixture({ connected: true });
    f.docs.get(REF)!.studentId = '499999999';
    await expect(f.call({ action: 'read', expectedRevision: revision })).rejects.toMatchObject({ details: { code: 'PU_TIMETABLE_CONNECT_REQUIRED' } });
    expect(f.read).not.toHaveBeenCalled();
  });

  it.each(['session-expired', 'identity-mismatch', 'unavailable'])('maps source failure %s without disclosing its private response', async code => {
    const f = fixture({ connected: true });
    f.read.mockResolvedValue({ success: false, code, error: 'secret-school-html', cookies: { portal: 'private' } });
    const error = await f.call({ action: 'read', expectedRevision: revision }).catch(error => error);
    expect(error).toBeInstanceOf(HttpsError);
    expect(JSON.stringify(error)).not.toMatch(/secret-school-html|private/);
    expect(error.details.code).toBe(code === 'session-expired' ? 'PU_TIMETABLE_SESSION_EXPIRED'
      : code === 'identity-mismatch' ? 'PU_TIMETABLE_IDENTITY_MISMATCH' : 'PU_TIMETABLE_UNAVAILABLE');
  });

  it.each(['logout', 'replace', 'membership', 'expiry'])('rejects a late read after %s', async change => {
    const f = fixture({ connected: true });
    f.read.mockImplementationOnce(async () => {
      if (change === 'logout') f.docs.delete(REF);
      if (change === 'replace') f.docs.get(REF)!.cookies = { portal: 'newer-cookie' };
      if (change === 'membership') f.docs.get(`schools/pu/members/${UID}`)!.status = 'inactive';
      if (change === 'expiry') f.clock(NOW + 60_001);
      return timetable();
    });
    await expect(f.call({ action: 'read', expectedRevision: revision })).rejects.toBeInstanceOf(HttpsError);
  });

  it('rejects a late legacy read when a new canonical connection was started', async () => {
    const f = fixture({ legacy: true });
    f.read.mockImplementationOnce(async () => {
      f.docs.set(REF, { ownerUid: UID, studentId: STUDENT, pendingTimetableRevision: 'b'.repeat(32) });
      return timetable();
    });
    await expect(f.call({ action: 'read', expectedRevision: revision })).rejects.toMatchObject({ details: { code: 'PU_TIMETABLE_SESSION_EXPIRED' } });
  });

  it('does not recreate a connection deleted during the school login', async () => {
    const f = fixture();
    f.connect.mockImplementationOnce(async () => {
      expect(f.docs.get(REF)).toMatchObject({ ownerUid: UID, purpose: 'timetable' });
      expect(f.docs.get(REF)).not.toHaveProperty('cookies');
      f.docs.delete(REF);
      return { cookies: { portal: 'late-secret' }, timetable: timetable() };
    });
    await expect(f.call({ action: 'connect', password: 'x' })).rejects.toMatchObject({ details: { code: 'PU_TIMETABLE_SESSION_EXPIRED' } });
    expect(f.docs.has(REF)).toBe(false);
  });

  it('restores only the last completed connection after a bad password', async () => {
    const f = fixture({ connected: true });
    f.connect.mockRejectedValueOnce(Object.assign(new Error('private-html'), { kind: 'credentials' }));
    await expect(f.call({ action: 'connect', password: 'wrong' })).rejects.toMatchObject({ details: { code: 'PU_TIMETABLE_CREDENTIALS' } });
    expect(f.docs.get(REF)).toMatchObject({ cookies: { portal: 'school-secret' }, timetableRevision: revision });
    expect(f.docs.get(REF)).not.toHaveProperty('pendingTimetableRevision');
  });

  it.each(['school-session', 'tronclass'])('preserves the owned saved audit after a failed %s reconnect', async scope => {
    const f = fixture({ connected: true });
    const bindingRevision = scope === 'tronclass' ? 'b'.repeat(32) : 'school-session';
    const saved = savedAudit(bindingRevision);
    Object.assign(f.docs.get(REF)!, saved);
    let requestAuth: typeof auth | { uid: string; token: Record<string, unknown> } = auth;
    if (scope === 'tronclass') {
      const ownerKey = 'platform:pa_11111111-1111-4111-8111-111111111111';
      const grantId = createHash('sha256').update(ownerKey).digest('hex');
      f.docs.set(`_tronClassSchoolGrants/${grantId}`, {
        authorityVersion: '2', state: 'active', uid: UID, ownerKey, schoolId: 'pu', role: 'student',
        bindingRevision, sourceUserId: 12, studentId: STUDENT,
        verifiedAt: new Date(NOW - 1000), expiresAt: new Date(NOW + 60_000),
      });
      f.docs.set(`_tronClassBindings/${grantId}`, {
        state: 'connected', schoolId: 'pu', ownerKey, revision: bindingRevision, userId: 12,
      });
      requestAuth = { uid: UID, token: {
        ...auth.token, schoolIdentitySource: 'tronclass', schoolIdentityAuthorityVersion: '2',
        tronClassOwnerKey: ownerKey, tronClassGrantId: grantId, bindingRevision,
        schoolIdentityExpiresAt: String(NOW + 60_000), campusCardStudentId: STUDENT,
        firebase: { sign_in_provider: 'custom' },
      } };
    }
    const read = vi.fn<PuOfficialCreditAuditSource['read']>();
    const audit = createPuOfficialCreditAuditHandler({ db: f.db, source: { read }, now: () => NOW });
    const before = await audit({ auth: requestAuth, data: { action: 'saved' } });
    expect(before.snapshot).toEqual(auditReport());
    f.connect.mockRejectedValueOnce(Object.assign(new Error('private-html'), { kind: 'credentials' }));
    await expect(f.handle({ auth: requestAuth, data: { action: 'connect', password: 'wrong' } }))
      .rejects.toMatchObject({ details: { code: 'PU_TIMETABLE_CREDENTIALS' } });
    expect(f.docs.get(REF)).toMatchObject({ ...liveSession(), ...saved });
    expect(f.docs.get(REF)).not.toHaveProperty('pendingTimetableRevision');
    expect(f.docs.get(REF)?.officialCreditAudit).toHaveProperty('report.generalEducation.1.tables.0.rows', [
      { cells: ['人文', '6'] }, { cells: ['科學', '4'] },
    ]);
    expect(decodePuOfficialCreditAuditStorage(f.docs.get(REF)?.officialCreditAudit)).toEqual(auditReport());
    const after = await audit({ auth: requestAuth, data: { action: 'saved' } });
    expect(after).toEqual(before);
    expect(JSON.stringify(after)).not.toMatch(/saved-private-mypu|school-secret|cookies|pu-official-credit-audit-storage|"cells"/i);
    expect(read).not.toHaveBeenCalled();
  });

  it.each(['student', 'scope', 'cookies', 'future', 'schema'])('does not restore an invalid saved audit after a failed reconnect: %s', async invalid => {
    const f = fixture({ connected: true });
    const saved = savedAudit();
    if (invalid === 'student') saved.officialCreditAudit.report.studentId = '499999999';
    if (invalid === 'scope') saved.officialCreditAuditRevision = savedAudit('b'.repeat(32)).officialCreditAuditRevision;
    if (invalid === 'cookies') saved.mypuCookies.MYPU = 'bad\nvalue';
    if (invalid === 'future') saved.officialCreditAudit.report.fetchedAt = new Date(NOW + 60_001).toISOString();
    if (invalid === 'schema') Object.assign(saved.officialCreditAudit.report, { rawHtml: '<html>private</html>' });
    Object.assign(f.docs.get(REF)!, saved);
    f.connect.mockRejectedValueOnce(Object.assign(new Error('private-html'), { kind: 'credentials' }));
    await expect(f.call({ action: 'connect', password: 'wrong' })).rejects.toThrow();
    expect(f.docs.get(REF)).toMatchObject({ timetableRevision: revision, cookies: { portal: 'school-secret' } });
    for (const key of ['officialCreditAudit', 'officialCreditAuditRevision', 'mypuCookies'])
      expect(f.docs.get(REF)).not.toHaveProperty(key);
  });

  it('re-scopes the verified audit to the new session when a reconnect replaces it', async () => {
    const f = fixture({ connected: true });
    const saved = savedAudit();
    Object.assign(f.docs.get(REF)!, saved);
    const result = await f.call({ action: 'connect', password: 'replacement' });
    if (result.kind !== 'pu-timetable') throw new Error('Expected timetable snapshot');
    expect(f.docs.get(REF)?.timetableRevision).toBe(result.revision);
    expect(f.docs.get(REF)?.timetableRevision).not.toBe(revision);
    expect(f.docs.get(REF)?.cookies).toEqual({ portal: 'fresh-secret' });
    expect(f.docs.get(REF)).toMatchObject({
      mypuCookies: saved.mypuCookies,
      officialCreditAuditRevision: createHash('sha256')
        .update(JSON.stringify([result.revision, 'school-session'])).digest('hex').slice(0, 32),
    });
    expect(decodePuOfficialCreditAuditStorage(f.docs.get(REF)?.officialCreditAudit)).toEqual(auditReport());
    expect(f.docs.get(REF)).not.toHaveProperty('pendingTimetableRevision');
  });

  it('keeps saved grades and the audit after a successful reconnect', async () => {
    const f = fixture({ connected: true });
    Object.assign(f.docs.get(REF)!, savedAudit(), savedGrades());
    const result = await f.call({ action: 'connect', password: 'replacement' });
    if (result.kind !== 'pu-timetable') throw new Error('Expected timetable snapshot');
    expect(f.docs.get(REF)).toMatchObject({
      ownerUid: UID, studentId: STUDENT, cookies: { portal: 'fresh-secret' }, timetableRevision: result.revision,
      ...savedGrades(), mypuCookies: { MYPU: 'saved-private-mypu' },
    });
    expect(decodePuOfficialCreditAuditStorage(f.docs.get(REF)?.officialCreditAudit)).toEqual(auditReport());
    expect(f.docs.get(REF)).not.toHaveProperty('pendingTimetableRevision');
  });

  it('restores saved grades and their MYPU session after a failed reconnect', async () => {
    const f = fixture({ connected: true });
    Object.assign(f.docs.get(REF)!, savedGrades(), { mypuCookies: { MYPU: 'grades-mypu' } });
    f.connect.mockRejectedValueOnce(Object.assign(new Error('private-html'), { kind: 'credentials' }));
    await expect(f.call({ action: 'connect', password: 'wrong' }))
      .rejects.toMatchObject({ details: { code: 'PU_TIMETABLE_CREDENTIALS' } });
    expect(f.docs.get(REF)).toMatchObject({
      cookies: { portal: 'school-secret' }, timetableRevision: revision,
      ...savedGrades(), mypuCookies: { MYPU: 'grades-mypu' },
    });
    expect(f.docs.get(REF)).not.toHaveProperty('pendingTimetableRevision');
  });

  it('preserves the previous connection and audit when replacement cookies cannot fit in a document', async () => {
    const f = fixture({ connected: true });
    Object.assign(f.docs.get(REF)!, savedAudit());
    const previous = structuredClone(f.docs.get(REF));
    f.connect.mockResolvedValueOnce({ cookies: { portal: 'x'.repeat(PU_SCHOOL_DOCUMENT_MAX_BYTES) }, timetable: timetable() });
    await expect(f.call({ action: 'connect', password: 'replacement' }))
      .rejects.toMatchObject({ details: { code: 'PU_TIMETABLE_UNAVAILABLE' } });
    expect(f.docs.get(REF)).toEqual(previous);
    expect(f.connect).toHaveBeenCalledTimes(1);
    expect(f.read).not.toHaveBeenCalled();
  });

  it('leaves a large older session intact when its reconnect marker cannot fit within the document budget', async () => {
    const f = fixture({ connected: true });
    Object.assign(f.docs.get(REF)!, savedAudit(), { cookies: { portal: 'x'.repeat(PU_SCHOOL_DOCUMENT_BUDGET_BYTES) } });
    const previous = structuredClone(f.docs.get(REF));
    expect(estimatePuSchoolDocumentBytes(REF, previous)).toBeLessThan(PU_SCHOOL_DOCUMENT_MAX_BYTES);
    await expect(f.call({ action: 'connect', password: 'replacement' }))
      .rejects.toMatchObject({ details: { code: 'PU_TIMETABLE_UNAVAILABLE' } });
    expect(f.docs.get(REF)).toEqual(previous);
    expect(f.connect).not.toHaveBeenCalled();
    expect(f.read).not.toHaveBeenCalled();
  });

  it('drops optional school audit so a near-budget session can still record the reconnect marker', async () => {
    const f = fixture({ connected: true });
    const report = officialAuditFixture({ studentId: STUDENT, fetchedAt: new Date(NOW - 10_000).toISOString() });
    report.generalEducation[1].tables[0].rows = Array.from({ length: 60 }, () => ['學'.repeat(3_500)]);
    const encoded = encodePuOfficialCreditAuditStorage(report);
    const withAudit = {
      ...f.docs.get(REF)!,
      officialCreditAudit: encoded,
      officialCreditAuditRevision: savedAudit().officialCreditAuditRevision,
      mypuCookies: { MYPU: 'saved-private-mypu' },
    };
    const used = estimatePuSchoolDocumentBytes(REF, withAudit);
    const pad = Math.max(0, PU_SCHOOL_DOCUMENT_BUDGET_BYTES - used + 64);
    Object.assign(f.docs.get(REF)!, withAudit, { cookies: { portal: 'x'.repeat(pad) } });
    const previous = structuredClone(f.docs.get(REF));
    const bytes = estimatePuSchoolDocumentBytes(REF, previous);
    expect(bytes).toBeGreaterThanOrEqual(PU_SCHOOL_DOCUMENT_BUDGET_BYTES);
    expect(bytes).toBeLessThan(PU_SCHOOL_DOCUMENT_MAX_BYTES);
    const result = await f.call({ action: 'connect', password: 'replacement' });
    if (result.kind !== 'pu-timetable') throw new Error('Expected timetable snapshot');
    expect(f.connect).toHaveBeenCalledTimes(1);
    expect(f.docs.get(REF)).toMatchObject({
      ownerUid: UID, studentId: STUDENT, timetableRevision: result.revision, cookies: { portal: 'fresh-secret' },
    });
    for (const key of ['officialCreditAudit', 'officialCreditAuditRevision', 'mypuCookies', 'pendingTimetableRevision'])
      expect(f.docs.get(REF)).not.toHaveProperty(key);
  });

  it('cannot revive an older pending login after a newer attempt fails', async () => {
    const f = fixture();
    const first = deferred<Awaited<ReturnType<PuTimetableSource['connect']>>>();
    f.connect.mockReturnValueOnce(first.promise).mockRejectedValueOnce(Object.assign(new Error('bad password'), { kind: 'credentials' }));
    const a = f.call({ action: 'connect', password: 'first' });
    const rejectedA = expect(a).rejects.toMatchObject({ details: { code: 'PU_TIMETABLE_SESSION_EXPIRED' } });
    await vi.waitFor(() => expect(f.connect).toHaveBeenCalledTimes(1));
    await expect(f.call({ action: 'connect', password: 'second' })).rejects.toMatchObject({ details: { code: 'PU_TIMETABLE_CREDENTIALS' } });
    first.resolve({ cookies: { portal: 'older-cookie' }, timetable: timetable() });
    await rejectedA;
    expect(f.docs.has(REF)).toBe(false);
  });

  it('lets a newer completed login win over an older late result', async () => {
    const f = fixture();
    const first = deferred<Awaited<ReturnType<PuTimetableSource['connect']>>>();
    f.connect.mockReturnValueOnce(first.promise);
    const a = f.call({ action: 'connect', password: 'first' });
    const rejectedA = expect(a).rejects.toBeInstanceOf(HttpsError);
    await vi.waitFor(() => expect(f.connect).toHaveBeenCalledTimes(1));
    const b = await f.call({ action: 'connect', password: 'second' });
    if (b.kind !== 'pu-timetable') throw new Error('Expected timetable snapshot');
    first.resolve({ cookies: { portal: 'older-cookie' }, timetable: timetable() });
    await rejectedA;
    expect(f.docs.get(REF)).toMatchObject({ timetableRevision: b.revision, cookies: { portal: 'fresh-secret' } });
  });

  it('stops canceled requests before storing credentials', async () => {
    const controller = new AbortController();
    const f = fixture({ signal: controller.signal });
    f.connect.mockImplementationOnce(async () => {
      controller.abort();
      return { cookies: { portal: 'canceled-secret' }, timetable: timetable() };
    });
    await expect(f.call({ action: 'connect', password: 'x' })).rejects.toBeInstanceOf(HttpsError);
    expect(f.docs.has(REF)).toBe(false);
  });

  it('verifies revocation at the hosted callable boundary and keeps responses private', async () => {
    resetUidRateLimitForTests();
    const f = fixture();
    const verifyIdToken = vi.fn().mockResolvedValue({ uid: UID, schoolId: 'pu' });
    const response = await dispatchFnRequest('puTimetable', new Request('https://nuni.tw/api/fn/puTimetable', {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer synthetic-token' },
      body: JSON.stringify({ data: { action: 'status' } }),
    }), { db: f.db as unknown as FnRuntime['db'], verifyIdToken, puTimetableSource: f.source });
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(verifyIdToken).toHaveBeenCalledExactlyOnceWith('synthetic-token', true);
    expect(await response.json()).toMatchObject({ result: { connected: false, ownerUid: UID } });
    expect(f.connect).not.toHaveBeenCalled(); expect(f.read).not.toHaveBeenCalled();
  });
});
