// @vitest-environment node
import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { createPuTimetableHandler, type PuTimetableFirestore, type PuTimetableSource } from './puTimetableHandler';
import { puTimetableLoginHandoffPath, type PuTimetableLoginCapture, type PuTimetableLoginHandoffRecord } from './puTimetableLoginScope';
import { createPuTimetableLoginHandoff } from './puTimetableLoginHandoff';
import { officialAuditFixture } from '../../test/puOfficialCreditAudit';
import { createPuOfficialCreditAuditHandler, type PuOfficialCreditAuditSource } from './puOfficialCreditAuditHandler';
import { decodePuOfficialCreditAuditStorage, encodePuOfficialCreditAuditStorage } from './puOfficialCreditAuditStorage';
import type { PuTimetableCourse } from '../puTimetable';
import { estimatePuSchoolDocumentBytes, fitsPuSchoolDocument,
  PU_SCHOOL_DOCUMENT_BUDGET_BYTES, PU_SCHOOL_DOCUMENT_MAX_BYTES } from './puSchoolDocumentBudget';

vi.mock('server-only', () => ({}));

type Data = Record<string, unknown>;
const UID = 'pu-410000001';
const STUDENT = '410000001';
const OWNER = 'platform:pa_00000000-0000-4000-8000-000000000001';
const NOW = Date.parse('2026-12-14T04:00:00.000Z');
const FETCHED_AT = NOW - 30_000;
const CREATED_AT = NOW - 5_000;
const SESSION_TTL = 30 * 24 * 60 * 60_000;
const BINDING_REVISION = 'a'.repeat(32);
const TIMETABLE_REVISION = 'b'.repeat(32);
const PREVIOUS_REVISION = 'c'.repeat(32);
const TOKEN = 'd'.repeat(43);
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const GRANT_ID = hash(OWNER);
const GRANT = `_tronClassSchoolGrants/${GRANT_ID}`;
const BINDING = `_tronClassBindings/${GRANT_ID}`;
const SESSION = `_puSessions/timetable-${hash(UID)}`;
const LEGACY = '_puSessions/legacy-timetable';
const PENDING = puTimetableLoginHandoffPath(TOKEN)!;
const PROFILE = `users/${UID}`;
const MEMBER = `schools/pu/members/${UID}`;

function identity(uid = UID): Data {
  return {
    uid, schoolId: 'pu', role: 'student', firebase: { sign_in_provider: 'custom' },
    schoolIdentitySource: 'tronclass', schoolIdentityAuthorityVersion: '2',
    tronClassOwnerKey: OWNER, tronClassGrantId: GRANT_ID, bindingRevision: BINDING_REVISION,
    schoolIdentityExpiresAt: String(NOW + 600_000), campusCardStudentId: STUDENT,
  };
}

function capture(): PuTimetableLoginCapture {
  return {
    cookies: { portal: 'login-private-cookie' }, fetchedAt: FETCHED_AT,
    timetable: { success: true, semester: '1151', partial: false, courses: [
      { code: '1234', name: '資料庫', meetings: [
        { dayOfWeek: 2, startPeriod: 3, endPeriod: 4, startTime: '10:10', endTime: '12:00', location: 'PH303' },
      ] },
    ] },
  };
}

function unicodeCourses(withMeetings = false): PuTimetableCourse[] {
  return Array.from({ length: 500 }, (_, index) => ({
    code: '課'.repeat(97) + String(index).padStart(3, '0'), name: '課'.repeat(300), credit: 3,
    meetings: withMeetings ? [{ dayOfWeek: 2, startPeriod: 3, endPeriod: 4,
      startTime: '10:10', endTime: '12:00', location: '室'.repeat(300) }] : [],
  }));
}

function largeAudit() {
  const audit = officialAuditFixture({ studentId: STUDENT, fetchedAt: new Date(FETCHED_AT + 2_000).toISOString() });
  audit.generalEducation[1].tables[0].rows = Array.from({ length: 60 }, () => ['學'.repeat(3_500)]);
  return audit;
}

function historicalGrades(rows = 2, courseName = '資料庫') {
  return {
    success: true, allSemesters: ['1151'],
    grades: Array.from({ length: rows }, (_, index) => ({ semester: '1151', courseName, credits: 3, score: 80 + (index % 10) })),
    cookies: { portal: 'grade-private-cookie' }, error: 'private internal response',
  };
}

const PREVIOUS_AUDIT = officialAuditFixture({
  studentId: STUDENT, fetchedAt: new Date(NOW - 10_000).toISOString(),
});

function previousSession(): Data {
  return {
    ownerUid: UID, studentId: STUDENT, purpose: 'timetable', cookies: { portal: 'previous-private-cookie' },
    timetableRevision: PREVIOUS_REVISION, createdAt: new Date(NOW - 86_400_000), expiresAt: new Date(NOW + 600_000),
    officialCreditAudit: encodePuOfficialCreditAuditStorage(PREVIOUS_AUDIT),
    mypuCookies: { MYPU: 'previous-private-mypu' },
    officialCreditAuditRevision: hash(JSON.stringify([PREVIOUS_REVISION, BINDING_REVISION])).slice(0, 32),
  };
}

function fixture(options: { result?: PuTimetableLoginCapture | null; connected?: boolean; legacy?: boolean; signal?: AbortSignal } = {}) {
  const captured = options.result === undefined ? capture() : options.result;
  let stored: PuTimetableLoginHandoffRecord['result'] = null;
  if (captured) {
    const { officialCreditAudit, ...rest } = captured;
    stored = { ...rest, ...(officialCreditAudit ? {
      officialCreditAudit: encodePuOfficialCreditAuditStorage(officialCreditAudit),
    } : {}) };
  }
  const record: PuTimetableLoginHandoffRecord = {
    version: 1, purpose: 'timetable-login', ownerKey: OWNER, bindingRevision: BINDING_REVISION,
    studentId: STUDENT, createdAt: new Date(CREATED_AT), expiresAt: new Date(FETCHED_AT + 600_000),
    timetableRevision: TIMETABLE_REVISION, result: stored,
  };
  const docs = new Map<string, Data>([
    [PROFILE, { schoolId: 'pu', studentId: STUDENT, role: 'student' }],
    [MEMBER, { status: 'active', role: 'member', studentId: STUDENT }],
    [GRANT, { uid: UID, ownerKey: OWNER, schoolId: 'pu', role: 'student', studentId: STUDENT,
      authorityVersion: '2', bindingRevision: BINDING_REVISION, sourceUserId: 12, state: 'active',
      verifiedAt: new Date(NOW - 60_000), expiresAt: new Date(NOW + 600_000) }],
    [BINDING, { state: 'connected', schoolId: 'pu', ownerKey: OWNER, revision: BINDING_REVISION, userId: 12 }],
    [PENDING, record],
  ]);
  if (options.connected) docs.set(SESSION, previousSession());
  if (options.legacy) docs.set(LEGACY, previousSession());
  const failures = new Map<string, unknown>();
  const ref = (path: string) => ({ path, get: async () => snapshot(path) });
  function snapshot(path: string) {
    if (failures.has(path)) throw failures.get(path);
    const value = docs.get(path);
    const copy = value ? structuredClone(value) : undefined;
    return { exists: copy !== undefined, data: () => copy, ref: ref(path) };
  }
  let beforeTransaction: (() => void) | undefined;
  let beforeCommit: (() => void) | undefined;
  let attempts = 0;
  const db: PuTimetableFirestore = {
    doc: ref,
    collection: path => ({ where: (field, _operation, value) => ({ orderBy: () => ({ limit: count => ({
      get: async () => ({ docs: [...docs].filter(([key, data]) => key.startsWith(path + '/') && data[field] === value)
        .sort((a, b) => (b[1].expiresAt as Date).getTime() - (a[1].expiresAt as Date).getTime())
        .slice(0, count).map(([key]) => snapshot(key)) }),
    }) }) }) }),
    async runTransaction(work) {
      const start = beforeTransaction;
      beforeTransaction = undefined;
      start?.();
      // Model Firestore's read-conflict retry, so a concurrent connect or
      // revocation cannot be hidden by a test double that blindly commits.
      for (let retry = 0; retry < 3; retry += 1) {
        attempts += 1;
        const reads = new Map<string, string | undefined>();
        const writes: Array<() => void> = [];
        const result = await work({
          get: async document => {
            reads.set(document.path, JSON.stringify(docs.get(document.path)));
            return snapshot(document.path);
          },
          set: (document, value) => { writes.push(() => { docs.set(document.path, structuredClone(value)); }); },
          delete: document => { writes.push(() => { docs.delete(document.path); }); },
        });
        const race = beforeCommit;
        beforeCommit = undefined;
        race?.();
        if ([...reads].some(([path, value]) => JSON.stringify(docs.get(path)) !== value)) continue;
        writes.forEach(write => write());
        return result;
      }
      throw new Error('Fixture transaction contention');
    },
  };
  const source = {
    read: vi.fn<PuTimetableSource['read']>().mockRejectedValue(new Error('claim must not read the school')),
    connect: vi.fn<PuTimetableSource['connect']>().mockRejectedValue(new Error('claim must not connect to the school')),
  };
  let clock = NOW;
  const handle = createPuTimetableHandler({ db, source, now: () => clock, signal: options.signal });
  const auth = { uid: UID, token: identity() };
  return {
    docs, db, failures, source, handle, auth,
    beforeTransaction: (action: () => void) => { beforeTransaction = action; },
    beforeCommit: (action: () => void) => { beforeCommit = action; },
    attempts: () => attempts,
    clock: (next: number) => { clock = next; },
    call: (data: unknown) => handle({ auth, data }),
    claim: async () => {
      const result = await handle({ auth, data: { action: 'claim-login', token: TOKEN } });
      if (result.kind !== 'pu-timetable-login-result') throw new Error('Expected login claim result');
      return result;
    },
  };
}

describe('PU login timetable handoff', () => {
  it.each([undefined, 1])('negotiates course credits on the already-read login snapshot: %s', async version => {
    const result: PuTimetableLoginCapture = { ...capture(), timetable: {
      success: true, semester: '1151', partial: false,
      courses: [{ code: '1234', name: '資料庫', credit: 0, meetings: [] }],
    } };
    const f = fixture({ result });
    const response = await f.call({ action: 'claim-login', token: TOKEN,
      ...(version === undefined ? {} : { creditContextVersion: version }) });
    if (response.kind !== 'pu-timetable-login-result') throw new Error('Expected login claim result');
    const course = response.snapshot?.courses[0];
    if (version === 1) expect(course).toHaveProperty('credit', 0);
    else expect(course).not.toHaveProperty('credit');
    expect(f.source.read).not.toHaveBeenCalled();
    expect(f.source.connect).not.toHaveBeenCalled();
  });

  it.each([null, '1', 2])('rejects unsupported credit versions before redeeming a login receipt: %s', async version => {
    const f = fixture();
    await expect(f.call({ action: 'claim-login', token: TOKEN, creditContextVersion: version }))
      .rejects.toMatchObject({ code: 'invalid-argument' });
    expect(f.docs.get(PENDING)).not.toHaveProperty('claimedUid');
    expect(f.docs.has(SESSION)).toBe(false);
    expect(f.source.read).not.toHaveBeenCalled();
    expect(f.source.connect).not.toHaveBeenCalled();
  });

  it('claims the already-read response without reading school or granting identity', async () => {
    const f = fixture({ connected: true });
    const protectedDocuments = [PROFILE, MEMBER, GRANT, BINDING].map(path => [path, structuredClone(f.docs.get(path))] as const);
    const result = await f.claim();
    expect(result).toMatchObject({
      kind: 'pu-timetable-login-result', ownerUid: UID, schoolId: 'pu',
      connection: { connected: true, revision: TIMETABLE_REVISION, expiresAt: new Date(FETCHED_AT + SESSION_TTL).toISOString() },
      snapshot: { kind: 'pu-timetable', ownerUid: UID, revision: TIMETABLE_REVISION,
        fetchedAt: new Date(FETCHED_AT).toISOString(), expiresAt: new Date(FETCHED_AT + SESSION_TTL).toISOString(),
        semester: '1151', partial: false, courses: [{ name: '資料庫' }] },
    });
    expect(f.docs.get(SESSION)).toEqual({
      ownerUid: UID, studentId: STUDENT, purpose: 'timetable', cookies: { portal: 'login-private-cookie' },
      timetableRevision: TIMETABLE_REVISION, createdAt: new Date(CREATED_AT), expiresAt: new Date(FETCHED_AT + SESSION_TTL),
      officialCreditAudit: encodePuOfficialCreditAuditStorage(PREVIOUS_AUDIT),
      mypuCookies: { MYPU: 'previous-private-mypu' },
      officialCreditAuditRevision: hash(JSON.stringify([TIMETABLE_REVISION, BINDING_REVISION])).slice(0, 32),
    });
    expect(f.docs.get(PENDING)).toMatchObject({ claimedUid: UID });
    for (const [path, value] of protectedDocuments) expect(f.docs.get(path)).toEqual(value);
    expect(JSON.stringify(result)).not.toMatch(/private-cookie|cookies|studentId|bindingRevision|ownerKey/);
    expect(JSON.stringify(f.docs.get(SESSION))).not.toMatch(/資料庫|password/);
    expect(f.source.read).not.toHaveBeenCalled();
    expect(f.source.connect).not.toHaveBeenCalled();
  });

  it('redeems the real opaque handoff and saves its official audit under the session and binding scope', async () => {
    const f = fixture({ connected: true });
    f.docs.delete(PENDING);
    const officialCreditAudit = officialAuditFixture({ studentId: STUDENT, fetchedAt: new Date(FETCHED_AT + 2_000).toISOString() });
    const mypuCookies = { MYPU: 'login-private-mypu' };
    const receipt = await createPuTimetableLoginHandoff({
      ownerKey: OWNER, bindingRevision: BINDING_REVISION, studentId: STUDENT,
      result: { ...capture(), officialCreditAudit, mypuCookies },
    }, { db: f.db, now: () => NOW });
    const path = puTimetableLoginHandoffPath(receipt.token)!;
    const pending = f.docs.get(path)!;
    const encoded = encodePuOfficialCreditAuditStorage(officialCreditAudit);
    expect(pending.result).toMatchObject({ officialCreditAudit: encoded, mypuCookies });
    expect(pending.result).toHaveProperty('officialCreditAudit.report.generalEducation.1.tables.0.rows', [
      { cells: ['人文', '6'] }, { cells: ['科學', '4'] },
    ]);
    const result = await f.call({ action: 'claim-login', token: receipt.token });
    expect(result).toMatchObject({
      kind: 'pu-timetable-login-result', connection: { connected: true, revision: pending.timetableRevision },
      snapshot: { fetchedAt: new Date(FETCHED_AT).toISOString(), semester: '1151', courses: [{ code: '1234' }] },
    });
    expect(f.docs.get(SESSION)).toMatchObject({
      ownerUid: UID, studentId: STUDENT, timetableRevision: pending.timetableRevision,
      cookies: { portal: 'login-private-cookie' }, officialCreditAudit: encoded, mypuCookies,
      officialCreditAuditRevision: hash(JSON.stringify([pending.timetableRevision, BINDING_REVISION])).slice(0, 32),
    });
    expect(f.docs.get(path)).toMatchObject({ claimedUid: UID });
    expect(decodePuOfficialCreditAuditStorage(f.docs.get(SESSION)?.officialCreditAudit)).toEqual(officialCreditAudit);
    const read = vi.fn<PuOfficialCreditAuditSource['read']>();
    const audit = createPuOfficialCreditAuditHandler({ db: f.db, source: { read }, now: () => NOW });
    const saved = await audit({ auth: f.auth, data: { action: 'saved' } });
    expect(saved).toMatchObject({ connected: true, snapshot: officialCreditAudit,
      revision: hash(JSON.stringify([pending.timetableRevision, BINDING_REVISION])).slice(0, 32) });
    expect(saved.snapshot?.generalEducation[1].tables[0].rows).toEqual([['人文', '6'], ['科學', '4']]);
    expect(JSON.stringify(saved)).not.toMatch(/login-private|cookie|identity|pu-official-credit-audit-storage|"cells"/i);
    expect(read).not.toHaveBeenCalled();
    expect(JSON.stringify([receipt, result])).not.toMatch(/cookie|private-mypu|officialCreditAudit|earnedCreditsSubtotal|studentId/i);
    expect(JSON.stringify(receipt)).not.toContain(STUDENT);
    expect(f.source.read).not.toHaveBeenCalled();
    expect(f.source.connect).not.toHaveBeenCalled();
  });

  it('redeems every course and credit after an oversized combined login omits only the optional audit', async () => {
    const f = fixture({ connected: true });
    f.docs.delete(PENDING);
    const courses = unicodeCourses();
    const receipt = await createPuTimetableLoginHandoff({
      ownerKey: OWNER, bindingRevision: BINDING_REVISION, studentId: STUDENT,
      result: { ...capture(), timetable: { success: true, semester: '1151', partial: true, courses },
        officialCreditAudit: largeAudit(), mypuCookies: { MYPU: 'optional-private-mypu' } },
    }, { db: f.db, now: () => NOW });
    const path = puTimetableLoginHandoffPath(receipt.token)!;
    expect(f.docs.get(path)?.result).not.toHaveProperty('officialCreditAudit');
    const response = await f.call({ action: 'claim-login', token: receipt.token, creditContextVersion: 1 });
    if (response.kind !== 'pu-timetable-login-result') throw new Error('Expected login claim result');
    expect(response.connection.connected).toBe(true);
    expect(response.snapshot?.courses).toEqual(courses);
    expect(response.snapshot).toMatchObject({ semester: '1151', partial: true, fetchedAt: new Date(FETCHED_AT).toISOString() });
    expect(f.docs.get(SESSION)).toMatchObject({
      cookies: { portal: 'login-private-cookie' },
      timetableRevision: response.connection.revision,
      officialCreditAudit: encodePuOfficialCreditAuditStorage(PREVIOUS_AUDIT),
      mypuCookies: { MYPU: 'previous-private-mypu' },
      officialCreditAuditRevision: hash(JSON.stringify([response.connection.revision, BINDING_REVISION])).slice(0, 32),
    });
    expect(fitsPuSchoolDocument(path, f.docs.get(path))).toBe(true);
    expect(fitsPuSchoolDocument(SESSION, f.docs.get(SESSION))).toBe(true);
    expect(f.docs.get(path)?.claimedUid).toBe(UID);
    expect(await f.call({ action: 'claim-login', token: receipt.token, creditContextVersion: 1 })).toEqual(response);
    const read = vi.fn<PuOfficialCreditAuditSource['read']>();
    const audit = createPuOfficialCreditAuditHandler({ db: f.db, source: { read }, now: () => NOW });
    const saved = await audit({ auth: f.auth, data: { action: 'saved' } });
    expect(saved).toMatchObject({
      connected: true, snapshot: PREVIOUS_AUDIT,
      revision: hash(JSON.stringify([response.connection.revision, BINDING_REVISION])).slice(0, 32),
    });
    expect(read).not.toHaveBeenCalled();
    expect(f.source.read).not.toHaveBeenCalled();
    expect(f.source.connect).not.toHaveBeenCalled();
  });

  it.each(['canonical', 'legacy'])('redeems an oversized timetable as a failed capture while retaining the %s connection', async state => {
    const f = fixture({ connected: state === 'canonical', legacy: state === 'legacy' });
    const existingPath = state === 'canonical' ? SESSION : LEGACY;
    const existing = structuredClone(f.docs.get(existingPath));
    f.docs.delete(PENDING);
    const receipt = await createPuTimetableLoginHandoff({
      ownerKey: OWNER, bindingRevision: BINDING_REVISION, studentId: STUDENT,
      result: { ...capture(), timetable: { success: true, semester: '1151', partial: false, courses: unicodeCourses(true) } },
    }, { db: f.db, now: () => NOW });
    const path = puTimetableLoginHandoffPath(receipt.token)!;
    expect(f.docs.get(path)).toHaveProperty('result', null);
    const response = await f.call({ action: 'claim-login', token: receipt.token });
    expect(response).toMatchObject({ kind: 'pu-timetable-login-result', snapshot: null,
      connection: { connected: true, revision: PREVIOUS_REVISION } });
    expect(f.docs.get(existingPath)).toEqual(existing);
    expect(f.docs.get(path)?.claimedUid).toBe(UID);
    expect(await f.call({ action: 'claim-login', token: receipt.token })).toEqual(response);
    expect(f.source.read).not.toHaveBeenCalled();
    expect(f.source.connect).not.toHaveBeenCalled();
  });

  it('budgets the canonical session and claimed receipt again for a large existing cookie jar', async () => {
    const cookies = { portal: 'x'.repeat(400_000) };
    const officialCreditAudit = largeAudit();
    const f = fixture({ result: { ...capture(), cookies, officialCreditAudit, mypuCookies: { MYPU: 'optional-private-mypu' } } });
    const original = structuredClone(f.docs.get(PENDING));
    // This pre-budget receipt can exist in Firestore, but copying its report and
    // cookie jar leaves too little headroom for either complete next document.
    const beforeBytes = estimatePuSchoolDocumentBytes(PENDING, original);
    expect(beforeBytes).toBeGreaterThan(PU_SCHOOL_DOCUMENT_BUDGET_BYTES);
    expect(beforeBytes).toBeLessThan(PU_SCHOOL_DOCUMENT_MAX_BYTES);
    const response = await f.claim();
    expect(response).toMatchObject({ connection: { connected: true, revision: TIMETABLE_REVISION },
      snapshot: { courses: [{ code: '1234', name: '資料庫' }] } });
    expect(f.docs.get(SESSION)).toMatchObject({ cookies, timetableRevision: TIMETABLE_REVISION });
    expect(f.docs.get(PENDING)).toMatchObject({ claimedUid: UID, result: { cookies } });
    for (const document of [f.docs.get(SESSION), f.docs.get(PENDING)?.result]) {
      expect(document).not.toHaveProperty('officialCreditAudit');
      expect(document).not.toHaveProperty('mypuCookies');
    }
    expect(fitsPuSchoolDocument(SESSION, f.docs.get(SESSION))).toBe(true);
    expect(fitsPuSchoolDocument(PENDING, f.docs.get(PENDING))).toBe(true);
    expect(await f.claim()).toEqual(response);
    expect(f.source.read).not.toHaveBeenCalled();
    expect(f.source.connect).not.toHaveBeenCalled();
  });

  it.each([false, true])('never overwrites a session when marking an unbounded existing receipt would exceed its budget (failed capture: %s)', async failed => {
    const f = fixture({ connected: true, ...(failed ? { result: null } : {}) });
    f.docs.get(PENDING)!.legacyMetadata = 'x'.repeat(PU_SCHOOL_DOCUMENT_BUDGET_BYTES);
    const pending = structuredClone(f.docs.get(PENDING));
    const session = structuredClone(f.docs.get(SESSION));
    expect(estimatePuSchoolDocumentBytes(PENDING, pending)).toBeLessThan(PU_SCHOOL_DOCUMENT_MAX_BYTES);
    await expect(f.claim()).rejects.toMatchObject({ code: 'unavailable', details: { code: 'PU_TIMETABLE_UNAVAILABLE' } });
    expect(f.docs.get(PENDING)).toEqual(pending);
    expect(f.docs.get(SESSION)).toEqual(session);
    expect(f.source.read).not.toHaveBeenCalled();
    expect(f.source.connect).not.toHaveBeenCalled();
  });

  it('ignores a foreign audit in the stored capture without discarding the login timetable', async () => {
    const f = fixture({ result: {
      ...capture(), officialCreditAudit: officialAuditFixture({
        studentId: '499999999', fetchedAt: new Date(FETCHED_AT + 2_000).toISOString(),
      }), mypuCookies: { MYPU: 'foreign-private-mypu' },
    } });
    const result = await f.claim();
    expect(result).toMatchObject({ connection: { connected: true, revision: TIMETABLE_REVISION },
      snapshot: { semester: '1151', courses: [{ code: '1234' }] } });
    expect(f.docs.get(SESSION)).toMatchObject({ studentId: STUDENT, cookies: { portal: 'login-private-cookie' } });
    for (const key of ['officialCreditAudit', 'officialCreditAuditRevision', 'mypuCookies'])
      expect(f.docs.get(SESSION)).not.toHaveProperty(key);
    expect(JSON.stringify([result, f.docs.get(SESSION)])).not.toMatch(/499999999|foreign-private-mypu/);
    expect(JSON.stringify(result)).not.toMatch(/cookie|officialCreditAudit/i);
    expect(f.source.read).not.toHaveBeenCalled();
    expect(f.source.connect).not.toHaveBeenCalled();
  });

  it.each([
    { action: 'claim-login' }, { action: 'claim-login', token: 'x'.repeat(42) },
    { action: 'claim-login', token: '/' + 'x'.repeat(42) }, { action: 'claim-login', token: { value: TOKEN } },
    { action: 'claim-login', token: TOKEN, ownerUid: UID }, { action: 'claim-login', token: TOKEN, password: 'x' },
    { action: 'claim-login', token: TOKEN, expectedRevision: TIMETABLE_REVISION },
  ])('rejects malformed or expanded claim input: %j', async data => {
    const f = fixture();
    await expect(f.call(data)).rejects.toMatchObject({ code: 'invalid-argument' });
    expect(f.attempts()).toBe(0);
    expect(f.docs.has(SESSION)).toBe(false);
    expect(f.source.read).not.toHaveBeenCalled();
    expect(f.source.connect).not.toHaveBeenCalled();
  });

  it('does not accept an ordinary school session as a signed handoff owner', async () => {
    const f = fixture();
    await expect(f.handle({ auth: { uid: UID, token: { schoolId: 'pu', role: 'student' } },
      data: { action: 'claim-login', token: TOKEN } })).rejects.toMatchObject({ code: 'permission-denied' });
    expect(f.docs.has(SESSION)).toBe(false);
  });

  it.each([`firebase:${UID}`, 'platform:pa_legacy'])('rejects a signed but unsupported login owner %s', async owner => {
    const f = fixture();
    const grantId = hash(owner);
    f.auth.token.tronClassOwnerKey = owner;
    f.auth.token.tronClassGrantId = grantId;
    f.docs.set(`_tronClassSchoolGrants/${grantId}`, { ...f.docs.get(GRANT), ownerKey: owner });
    f.docs.set(`_tronClassBindings/${grantId}`, { ...f.docs.get(BINDING), ownerKey: owner });
    f.docs.get(PENDING)!.ownerKey = owner;
    await expect(f.claim()).rejects.toMatchObject({ code: 'permission-denied' });
    expect(f.docs.has(SESSION)).toBe(false);
    expect(f.docs.get(PENDING)).not.toHaveProperty('claimedUid');
  });

  it('returns a retryable private failure when the writer could not create a receipt document', async () => {
    const f = fixture();
    f.docs.delete(PENDING);
    await expect(f.claim()).rejects.toMatchObject({ code: 'unavailable', details: { code: 'PU_TIMETABLE_UNAVAILABLE' } });
    expect(f.docs.has(SESSION)).toBe(false);
    expect(f.source.read).not.toHaveBeenCalled();
    expect(f.source.connect).not.toHaveBeenCalled();
  });

  it.each(['owner', 'binding', 'student', 'claimed-uid'])('rejects a receipt with mismatched %s scope', async field => {
    const f = fixture();
    if (field === 'owner') f.docs.get(PENDING)!.ownerKey = 'platform:pa_00000000-0000-4000-8000-000000000002';
    if (field === 'binding') f.docs.get(PENDING)!.bindingRevision = 'e'.repeat(32);
    if (field === 'student') f.docs.get(PENDING)!.studentId = '499999999';
    if (field === 'claimed-uid') f.docs.get(PENDING)!.claimedUid = 'another-school-uid';
    await expect(f.claim()).rejects.toMatchObject({ code: 'permission-denied' });
    expect(f.docs.has(SESSION)).toBe(false);
  });

  it('rejects using the same signed token under a different Firebase UID', async () => {
    const f = fixture();
    await expect(f.handle({ auth: { uid: 'other-uid', token: identity() },
      data: { action: 'claim-login', token: TOKEN } })).rejects.toMatchObject({ code: 'unauthenticated' });
    expect(f.docs.has(SESSION)).toBe(false);
  });

  it.each(['expired', 'extended-handoff', 'extended-source'])('does not refresh an %s receipt', async change => {
    const f = fixture();
    if (change === 'expired') f.docs.get(PENDING)!.expiresAt = new Date(NOW);
    if (change === 'extended-handoff') f.docs.get(PENDING)!.expiresAt = new Date(CREATED_AT + 600_001);
    if (change === 'extended-source') (f.docs.get(PENDING)!.result as PuTimetableLoginCapture).fetchedAt = NOW - 600_001;
    await expect(f.claim()).rejects.toMatchObject({ code: change === 'expired' ? 'failed-precondition' : 'unavailable' });
    expect(f.docs.has(SESSION)).toBe(false);
    expect(f.docs.get(PENDING)).not.toHaveProperty('claimedUid');
  });

  it.each(['grant', 'membership', 'binding-replaced', 'binding-removed'])('rechecks %s after the initial authority read', async change => {
    const f = fixture();
    f.beforeTransaction(() => {
      if (change === 'grant') f.docs.get(GRANT)!.state = 'revoked';
      if (change === 'membership') f.docs.get(MEMBER)!.status = 'inactive';
      if (change === 'binding-replaced') f.docs.get(BINDING)!.revision = 'e'.repeat(32);
      if (change === 'binding-removed') f.docs.delete(BINDING);
    });
    await expect(f.claim()).rejects.toMatchObject({ code: change === 'membership' ? 'permission-denied'
      : change === 'binding-removed' ? 'failed-precondition' : 'unauthenticated' });
    expect(f.docs.has(SESSION)).toBe(false);
    expect(f.docs.get(PENDING)).not.toHaveProperty('claimedUid');
    expect(f.source.read).not.toHaveBeenCalled();
    expect(f.source.connect).not.toHaveBeenCalled();
  });

  it.each(['before-request', 'during-claim'])('stops cancellation %s without persisting credentials', async stage => {
    const controller = new AbortController();
    const f = fixture({ signal: controller.signal });
    if (stage === 'before-request') controller.abort();
    else f.beforeTransaction(() => controller.abort());
    await expect(f.claim()).rejects.toMatchObject({ code: 'unavailable' });
    expect(f.docs.has(SESSION)).toBe(false);
    expect(f.docs.get(PENDING)).not.toHaveProperty('claimedUid');
  });

  it.each(['pending-connect', 'completed-connect', 'revoked-grant'])('lets a racing %s win on transaction retry', async change => {
    const f = fixture();
    f.beforeCommit(() => {
      if (change === 'revoked-grant') f.docs.get(GRANT)!.state = 'revoked';
      else f.docs.set(SESSION, {
        ...previousSession(), createdAt: new Date(NOW),
        ...(change === 'pending-connect' ? { pendingTimetableRevision: 'e'.repeat(32) }
          : { timetableRevision: 'e'.repeat(32), cookies: { portal: 'newer-private-cookie' } }),
      });
    });
    await expect(f.claim()).rejects.toMatchObject({ code: change === 'revoked-grant' ? 'unauthenticated' : 'failed-precondition' });
    expect(f.attempts()).toBe(2);
    expect(f.docs.get(PENDING)).not.toHaveProperty('claimedUid');
    if (change === 'revoked-grant') expect(f.docs.has(SESSION)).toBe(false);
    else expect(f.docs.get(SESSION)?.timetableRevision).not.toBe(TIMETABLE_REVISION);
  });

  it('returns the identical source time and revision after a lost successful response', async () => {
    const f = fixture();
    const first = await f.claim();
    const session = structuredClone(f.docs.get(SESSION));
    f.clock(NOW + 60_000);
    expect(await f.claim()).toEqual(first);
    expect(f.docs.get(SESSION)).toEqual(session);
    expect(f.source.read).not.toHaveBeenCalled();
    expect(f.source.connect).not.toHaveBeenCalled();
  });

  it.each(['deleted', 'replaced', 'cookie-changed'])('never revives a %s canonical session on receipt replay', async change => {
    const f = fixture({ legacy: true });
    await f.claim();
    if (change === 'deleted') f.docs.delete(SESSION);
    if (change === 'replaced') f.docs.get(SESSION)!.timetableRevision = 'e'.repeat(32);
    if (change === 'cookie-changed') f.docs.get(SESSION)!.cookies = { portal: 'newer-private-cookie' };
    const current = structuredClone(f.docs.get(SESSION));
    await expect(f.claim()).rejects.toMatchObject({ code: 'failed-precondition' });
    expect(f.docs.get(SESSION)).toEqual(current);
  });

  it('does not let a newly valid different UID redeem an already claimed receipt', async () => {
    const f = fixture();
    await f.claim();
    const otherUid = 'different-school-uid';
    f.docs.set(`users/${otherUid}`, { schoolId: 'pu', studentId: STUDENT });
    f.docs.set(`schools/pu/members/${otherUid}`, { status: 'active', studentId: STUDENT });
    f.docs.get(GRANT)!.uid = otherUid;
    await expect(f.handle({ auth: { uid: otherUid, token: identity(otherUid) },
      data: { action: 'claim-login', token: TOKEN } })).rejects.toMatchObject({ code: 'permission-denied' });
    expect(f.docs.has(`_puSessions/timetable-${hash(otherUid)}`)).toBe(false);
    expect(f.docs.get(PENDING)?.claimedUid).toBe(UID);
  });

  it.each(['canonical', 'legacy', 'disconnected'])('keeps a failed login read %s without another school read', async state => {
    const f = fixture({ result: null, connected: state === 'canonical', legacy: state === 'legacy' });
    const existing = structuredClone(f.docs.get(state === 'legacy' ? LEGACY : SESSION));
    const result = await f.claim();
    expect(result.snapshot).toBeNull();
    expect(result.connection).toMatchObject({ connected: state !== 'disconnected',
      revision: state === 'disconnected' ? null : PREVIOUS_REVISION });
    expect(f.docs.get(state === 'legacy' ? LEGACY : SESSION)).toEqual(existing);
    expect(f.docs.get(PENDING)?.claimedUid).toBe(UID);
    expect(await f.claim()).toEqual(result);
    expect(f.source.read).not.toHaveBeenCalled();
    expect(f.source.connect).not.toHaveBeenCalled();
  });

  it.each(['deleted-canonical', 'deleted-legacy', 'new-canonical'])('rechecks a %s before retaining a null-result connection', async change => {
    const f = fixture({ result: null, connected: change === 'deleted-canonical', legacy: true });
    f.beforeTransaction(() => {
      if (change === 'deleted-canonical') f.docs.delete(SESSION);
      if (change === 'deleted-legacy') f.docs.delete(LEGACY);
      if (change === 'new-canonical') f.docs.set(SESSION, {
        ownerUid: UID, studentId: STUDENT, purpose: 'timetable', pendingTimetableRevision: 'e'.repeat(32),
        expiresAt: new Date(NOW + 60_000),
      });
    });
    const result = await f.claim();
    expect(result.snapshot).toBeNull();
    expect(result.connection).toMatchObject({ connected: false, revision: null });
    if (change === 'new-canonical') expect(f.docs.get(SESSION)).toHaveProperty('pendingTimetableRevision');
    else expect(f.docs.has(SESSION)).toBe(false);
    expect(f.source.read).not.toHaveBeenCalled();
    expect(f.source.connect).not.toHaveBeenCalled();
  });

  it('sanitizes a transient handoff database failure and keeps the existing session', async () => {
    const f = fixture({ connected: true });
    f.failures.set(PENDING, new Error('private-firestore-host-and-cookie'));
    const error = await f.claim().catch(error => error);
    expect(error).toMatchObject({ code: 'unavailable', details: { code: 'PU_TIMETABLE_UNAVAILABLE' } });
    expect(JSON.stringify(error)).not.toContain('private-firestore-host-and-cookie');
    expect(f.docs.get(SESSION)).toEqual(previousSession());
    expect(f.docs.get(PENDING)).not.toHaveProperty('claimedUid');
  });

  it('stores the login-time historical grades on the canonical session and replays idempotently', async () => {
    const f = fixture();
    f.docs.delete(PENDING);
    const receipt = await createPuTimetableLoginHandoff({
      ownerKey: OWNER, bindingRevision: BINDING_REVISION, studentId: STUDENT,
      result: { ...capture(), historicalGrades: historicalGrades(), historicalGradesFetchedAt: FETCHED_AT + 3_000,
        mypuCookies: { MYPU: 'grades-private-mypu' } },
    }, { db: f.db, now: () => NOW });
    const first = await f.call({ action: 'claim-login', token: receipt.token });
    expect(first).toMatchObject({ kind: 'pu-timetable-login-result', snapshot: { courses: [{ code: '1234' }] } });
    expect(f.docs.get(SESSION)).toMatchObject({
      cookies: { portal: 'login-private-cookie' }, mypuCookies: { MYPU: 'grades-private-mypu' },
      historicalGrades: { success: true, allSemesters: ['1151'], grades: [{ courseName: '資料庫' }, { courseName: '資料庫' }] },
      historicalGradesFetchedAt: FETCHED_AT + 3_000,
    });
    expect(JSON.stringify(f.docs.get(SESSION)?.historicalGrades)).not.toMatch(/grade-private-cookie|private internal/);
    expect(JSON.stringify(first)).not.toMatch(/historicalGrades|grades-private-mypu/);
    const session = structuredClone(f.docs.get(SESSION));
    expect(await f.call({ action: 'claim-login', token: receipt.token })).toEqual(first);
    expect(f.docs.get(SESSION)).toEqual(session);
    expect(f.source.read).not.toHaveBeenCalled();
    expect(f.source.connect).not.toHaveBeenCalled();
  });

  it('drops oversized historical grades before the official audit when claiming an older receipt', async () => {
    const officialCreditAudit = officialAuditFixture({ studentId: STUDENT, fetchedAt: new Date(FETCHED_AT + 2_000).toISOString() });
    const f = fixture({ result: {
      ...capture(), officialCreditAudit, mypuCookies: { MYPU: 'audit-private-mypu' },
      historicalGrades: historicalGrades(300, '學'.repeat(2_000)), historicalGradesFetchedAt: FETCHED_AT + 3_000,
    } });
    const response = await f.claim();
    expect(response).toMatchObject({ connection: { connected: true, revision: TIMETABLE_REVISION },
      snapshot: { courses: [{ code: '1234', name: '資料庫' }] } });
    expect(f.docs.get(SESSION)).toMatchObject({
      cookies: { portal: 'login-private-cookie' },
      officialCreditAudit: encodePuOfficialCreditAuditStorage(officialCreditAudit),
      mypuCookies: { MYPU: 'audit-private-mypu' },
    });
    for (const document of [f.docs.get(SESSION), f.docs.get(PENDING)?.result]) {
      expect(document).not.toHaveProperty('historicalGrades');
      expect(document).not.toHaveProperty('historicalGradesFetchedAt');
    }
    expect(f.docs.get(PENDING)?.result).toHaveProperty('officialCreditAudit');
    expect(fitsPuSchoolDocument(SESSION, f.docs.get(SESSION))).toBe(true);
    expect(fitsPuSchoolDocument(PENDING, f.docs.get(PENDING))).toBe(true);
    expect(await f.claim()).toEqual(response);
    expect(f.source.read).not.toHaveBeenCalled();
    expect(f.source.connect).not.toHaveBeenCalled();
  });
});

describe('PU login import summary', () => {
  it('reports the timetable, credit audit and grades the claim stored, and repeats it on replay', async () => {
    const officialCreditAudit = officialAuditFixture({ studentId: STUDENT, fetchedAt: new Date(FETCHED_AT + 2_000).toISOString() });
    const f = fixture({ result: {
      ...capture(), officialCreditAudit, mypuCookies: { MYPU: 'audit-private-mypu' },
      historicalGrades: historicalGrades(), historicalGradesFetchedAt: FETCHED_AT + 3_000,
    } });
    const result = await f.claim();
    expect(result.imported).toEqual({
      timetable: 'saved', courseCount: 1, creditAudit: 'saved', gradeHistory: 'saved', gradeCount: 2,
    });
    expect(JSON.stringify(result)).not.toMatch(/historicalGrades/);
    expect(f.docs.get(SESSION)).toHaveProperty('officialCreditAudit');
    expect(f.docs.get(SESSION)).toHaveProperty('historicalGrades');
    expect(await f.claim()).toEqual(result);
    expect(f.source.read).not.toHaveBeenCalled();
  });

  it('reports only the timetable after the budget drops both optional reads', async () => {
    const f = fixture({ result: {
      ...capture(), cookies: { portal: 'x'.repeat(400_000) }, officialCreditAudit: largeAudit(),
      mypuCookies: { MYPU: 'optional-private-mypu' },
      historicalGrades: historicalGrades(), historicalGradesFetchedAt: FETCHED_AT + 3_000,
    } });
    const result = await f.claim();
    expect(f.docs.get(SESSION)).not.toHaveProperty('officialCreditAudit');
    expect(f.docs.get(SESSION)).not.toHaveProperty('historicalGrades');
    expect(result.imported).toEqual({
      timetable: 'saved', courseCount: 1, creditAudit: 'missing', gradeHistory: 'missing', gradeCount: 0,
    });
    expect(await f.claim()).toEqual(result);
  });

  it('reports the audit but not grades after oversized grades are dropped', async () => {
    const officialCreditAudit = officialAuditFixture({ studentId: STUDENT, fetchedAt: new Date(FETCHED_AT + 2_000).toISOString() });
    const f = fixture({ result: {
      ...capture(), officialCreditAudit, mypuCookies: { MYPU: 'audit-private-mypu' },
      historicalGrades: historicalGrades(300, '學'.repeat(2_000)), historicalGradesFetchedAt: FETCHED_AT + 3_000,
    } });
    const result = await f.claim();
    expect(result.imported).toEqual({
      timetable: 'saved', courseCount: 1, creditAudit: 'saved', gradeHistory: 'missing', gradeCount: 0,
    });
  });

  it('reports nothing imported for a failed login read, even while keeping the earlier connection', async () => {
    const f = fixture({ result: null, connected: true });
    const result = await f.claim();
    expect(result.connection.connected).toBe(true);
    expect(result.imported).toEqual({
      timetable: 'missing', courseCount: 0, creditAudit: 'missing', gradeHistory: 'missing', gradeCount: 0,
    });
    expect(await f.claim()).toEqual(result);
  });

  it('keeps the summary on the credit-aware response', async () => {
    const f = fixture();
    const response = await f.call({ action: 'claim-login', token: TOKEN, creditContextVersion: 1 });
    if (response.kind !== 'pu-timetable-login-result') throw new Error('Expected login claim result');
    expect(response.imported).toMatchObject({ timetable: 'saved', courseCount: 1 });
  });
});
