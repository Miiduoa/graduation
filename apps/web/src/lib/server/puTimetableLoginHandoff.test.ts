// @vitest-environment node
import { createHash } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { decodePuOfficialCreditAudit } from '@campus/shared/src/puOfficialCreditAudit';
import { createPuTimetableLoginHandoff, puTimetableLoginHandoffPath,
  PU_TIMETABLE_LOGIN_TTL_MS, type PuTimetableLoginCapture } from './puTimetableLoginHandoff';
import { decodePuTimetableLoginReceipt, decodePuTimetableSnapshot, type PuTimetableCourse } from '../puTimetable';
import type { PuTimetableFirestore } from './puTimetableHandler';
import { CAMPUS_LOGIN_HANDOFF_COLLECTION } from './campusLoginHandoff';
import { officialAuditFixture } from '../../test/puOfficialCreditAudit';
import { decodePuOfficialCreditAuditStorage, encodePuOfficialCreditAuditStorage } from './puOfficialCreditAuditStorage';
import { estimatePuSchoolDocumentBytes, fitsPuSchoolDocument,
  PU_SCHOOL_DOCUMENT_BUDGET_BYTES, PU_SCHOOL_DOCUMENT_MAX_BYTES } from './puSchoolDocumentBudget';

vi.mock('server-only', () => ({}));

const NOW = Date.parse('2026-12-14T04:00:00Z');
const ACCOUNT = 'pa_11111111-1111-4111-8111-111111111111';
const OWNER = `platform:${ACCOUNT}`;
const REVISION = 'b'.repeat(32);
const STUDENT = '410000001';
const BINDING = `_tronClassBindings/${createHash('sha256').update(OWNER).digest('hex')}`;

function capture(): PuTimetableLoginCapture {
  return {
    cookies: { portal: 'synthetic-school-cookie' }, fetchedAt: NOW - 15_000,
    timetable: { success: true, semester: '1151', partial: true, courses: [
      { code: 'DB1', name: '資料庫', meetings: [
        { dayOfWeek: 7, startPeriod: 3, endPeriod: 4, startTime: '10:10', endTime: '12:00', location: '合成教室' },
      ] },
      { code: 'CAP1', name: '專題', meetings: [] },
    ], rawHtml: '<html>must not persist</html>', password: 'must-not-persist' },
  };
}

function unicodeCourses(withMeetings = false): PuTimetableCourse[] {
  return Array.from({ length: 500 }, (_, index) => ({
    code: '課'.repeat(97) + String(index).padStart(3, '0'), name: '課'.repeat(300), credit: 3,
    meetings: withMeetings ? [{ dayOfWeek: 2, startPeriod: 3, endPeriod: 4,
      startTime: '10:10', endTime: '12:00', location: '室'.repeat(300) }] : [],
  }));
}

function fixture() {
  const docs = new Map<string, Record<string, unknown>>([
    [BINDING, { ownerKey: OWNER, state: 'connected', schoolId: 'pu', revision: REVISION }],
  ]);
  const ref = (path: string) => ({ path, get: async () => snapshot(path) });
  const snapshot = (path: string) => ({ exists: docs.has(path), data: () => docs.get(path) });
  const db: PuTimetableFirestore = {
    doc: ref,
    collection: () => { throw new Error('Writer must not query unrelated owners'); },
    async runTransaction(work) {
      const writes: Array<() => void> = [];
      const result = await work({
        get: async document => snapshot(document.path),
        set: (document, data) => { writes.push(() => { docs.set(document.path, structuredClone(data)); }); },
        delete: () => { throw new Error('Writer must not delete an established session'); },
      });
      writes.forEach(write => write());
      return result;
    },
  };
  const input = { ownerKey: OWNER, bindingRevision: REVISION, studentId: STUDENT, result: capture() };
  return { docs, db, input, write: () => createPuTimetableLoginHandoff(input, { db, now: () => NOW }) };
}

it('retains the one complete parser result server-side and returns only a scoped opaque receipt', async () => {
  const f = fixture();
  const receipt = await f.write();
  expect(decodePuTimetableLoginReceipt(receipt)).toEqual(receipt);
  expect(receipt).toMatchObject({ accountId: ACCOUNT, bindingRevision: REVISION, kind: 'pu-timetable-login' });
  expect(Date.parse(receipt.expiresAt)).toBe(NOW - 15_000 + PU_TIMETABLE_LOGIN_TTL_MS);
  expect(JSON.stringify(receipt)).not.toMatch(/cookie|studentId|410000001|資料庫|password|html/i);
  const path = puTimetableLoginHandoffPath(receipt.token)!;
  expect(path.startsWith(`${CAMPUS_LOGIN_HANDOFF_COLLECTION}/timetable_`)).toBe(true);
  expect(path).not.toContain(receipt.token);
  expect(f.docs.get(path)).toMatchObject({
    version: 1, purpose: 'timetable-login', ownerKey: OWNER, bindingRevision: REVISION, studentId: STUDENT,
    result: { cookies: { portal: 'synthetic-school-cookie' }, fetchedAt: NOW - 15_000,
      timetable: { success: true, semester: '1151', partial: true,
        courses: [expect.objectContaining({ code: 'DB1' }), { code: 'CAP1', name: '專題', meetings: [] }] } },
  });
  expect(JSON.stringify(f.docs.get(path))).not.toMatch(/password|rawHtml|must-not-persist|must not persist/);
  expect([...f.docs]).toHaveLength(2);
});

it('carries the verified official audit privately with the login timetable', async () => {
  const f = fixture();
  const officialCreditAudit = officialAuditFixture({ studentId: STUDENT, fetchedAt: new Date(NOW - 10_000).toISOString() });
  const mypuCookies = { MYPU: 'synthetic-private-mypu' };
  Object.assign(f.input.result, { officialCreditAudit, mypuCookies });
  const receipt = await f.write();
  expect(decodePuTimetableLoginReceipt(receipt)).toEqual(receipt);
  const stored = f.docs.get(puTimetableLoginHandoffPath(receipt.token)!)?.result as Record<string, unknown>;
  expect(stored).toMatchObject({
    officialCreditAudit: encodePuOfficialCreditAuditStorage(officialCreditAudit), mypuCookies,
    timetable: { success: true, semester: '1151', courses: [expect.objectContaining({ code: 'DB1' }), expect.objectContaining({ code: 'CAP1' })] },
  });
  expect(stored.officialCreditAudit).toHaveProperty('report.generalEducation.1.tables.0.rows', [
    { cells: ['人文', '6'] }, { cells: ['科學', '4'] },
  ]);
  expect(decodePuOfficialCreditAuditStorage(stored.officialCreditAudit)).toEqual(officialCreditAudit);
  expect(f.input.result.officialCreditAudit).toEqual(officialCreditAudit);
  expect(JSON.stringify(receipt)).not.toMatch(/cookie|synthetic-private|officialCreditAudit|earnedCreditsSubtotal|studentId|410000001/i);
});

it('keeps the login timetable when the otherwise valid official report exceeds the storage budget', async () => {
  const f = fixture();
  const officialCreditAudit = officialAuditFixture({ studentId: STUDENT, fetchedAt: new Date(NOW - 10_000).toISOString() });
  officialCreditAudit.generalEducation[1].tables[0].rows = Array.from({ length: 100 }, () => ['x'.repeat(7_999)]);
  expect(decodePuOfficialCreditAudit(officialCreditAudit)).not.toBeNull();
  Object.assign(f.input.result, { officialCreditAudit, mypuCookies: { MYPU: 'oversized-private-mypu' } });
  const receipt = await f.write();
  expect(decodePuTimetableLoginReceipt(receipt)).toEqual(receipt);
  const stored = f.docs.get(puTimetableLoginHandoffPath(receipt.token)!)?.result;
  expect(stored).toMatchObject({ cookies: { portal: 'synthetic-school-cookie' }, fetchedAt: NOW - 15_000,
    timetable: { success: true, semester: '1151', courses: [expect.objectContaining({ code: 'DB1' }), expect.objectContaining({ code: 'CAP1' })] } });
  expect(stored).not.toHaveProperty('officialCreditAudit');
  expect(stored).not.toHaveProperty('mypuCookies');
  expect(JSON.stringify([receipt, stored])).not.toContain('oversized-private-mypu');
});

it('keeps all courses when individually valid timetable and audit exceed one complete document together', async () => {
  const f = fixture();
  const courses = unicodeCourses();
  const timetable = { success: true, semester: '1151', partial: true, courses };
  const officialCreditAudit = officialAuditFixture({ studentId: STUDENT, fetchedAt: new Date(NOW - 10_000).toISOString() });
  officialCreditAudit.generalEducation[1].tables[0].rows = Array.from({ length: 60 }, () => ['學'.repeat(3_500)]);
  const encoded = encodePuOfficialCreditAuditStorage(officialCreditAudit);
  expect(decodePuOfficialCreditAuditStorage(encoded)).toEqual(officialCreditAudit);
  Object.assign(f.input.result, { timetable, officialCreditAudit, mypuCookies: { MYPU: 'optional-private-mypu' } });
  const original = structuredClone(f.input.result);

  const receipt = await f.write();
  const path = puTimetableLoginHandoffPath(receipt.token)!;
  const record = f.docs.get(path)!;
  const stored = record.result as Record<string, unknown>;
  expect(stored).toEqual({ cookies: { portal: 'synthetic-school-cookie' }, fetchedAt: NOW - 15_000, timetable });
  expect(fitsPuSchoolDocument(path, { ...record, claimedUid: 'u'.repeat(128) })).toBe(true);
  expect(estimatePuSchoolDocumentBytes(path, { ...record, result: {
    ...stored, officialCreditAudit: encoded, mypuCookies: { MYPU: 'optional-private-mypu' },
  } })).toBeGreaterThan(PU_SCHOOL_DOCUMENT_MAX_BYTES);
  expect(f.input.result).toEqual(original);
  expect(JSON.stringify([receipt, record])).not.toContain('optional-private-mypu');
});

it.each(['timetable', 'cookies'])('stores a redeemable failed capture when %s alone exceeds the complete document budget', async part => {
  const f = fixture();
  const courses = unicodeCourses(part === 'timetable');
  const timetable = { success: true, semester: '1151', partial: part !== 'timetable', courses };
  expect(decodePuTimetableSnapshot({
    kind: 'pu-timetable', ownerUid: 'pending-school-login', schoolId: 'pu', revision: REVISION,
    fetchedAt: new Date(NOW - 15_000).toISOString(), expiresAt: new Date(NOW + 60_000).toISOString(),
    semester: timetable.semester, partial: timetable.partial, courses,
  })).not.toBeNull();
  Object.assign(f.input.result, { timetable,
    ...(part === 'cookies' ? { cookies: { portal: 'x'.repeat(PU_SCHOOL_DOCUMENT_MAX_BYTES) } } : {}),
  });
  const receipt = await f.write();
  expect(decodePuTimetableLoginReceipt(receipt)).toEqual(receipt);
  const path = puTimetableLoginHandoffPath(receipt.token)!;
  const record = f.docs.get(path);
  expect(record).toMatchObject({ purpose: 'timetable-login', ownerKey: OWNER, studentId: STUDENT, result: null });
  expect(fitsPuSchoolDocument(path, { ...record, claimedUid: 'u'.repeat(128) })).toBe(true);
  expect(JSON.stringify(record)).not.toMatch(/portal|courses|synthetic-school-cookie/);
});

it('reserves the longest UTF-8 claim owner before accepting a near-boundary login document', async () => {
  const f = fixture();
  const baselineReceipt = await f.write();
  const baselinePath = puTimetableLoginHandoffPath(baselineReceipt.token)!;
  const baseline = f.docs.get(baselinePath)!;
  const claimedUid = '學'.repeat(128);
  const claimBytes = Buffer.byteLength('claimedUid', 'utf8') + 1 + Buffer.byteLength(claimedUid, 'utf8') + 1;
  expect(claimBytes).toBe(396);
  const cookieLength = PU_SCHOOL_DOCUMENT_BUDGET_BYTES - claimBytes - estimatePuSchoolDocumentBytes(baselinePath, baseline)
    + Buffer.byteLength(f.input.result.cookies.portal, 'utf8');
  const cookie = 'x'.repeat(cookieLength);
  f.input.result.cookies = { portal: cookie };
  const receipt = await f.write();
  const path = puTimetableLoginHandoffPath(receipt.token)!;
  const record = f.docs.get(path)!;
  expect(record.result).not.toBeNull();
  expect(record.result).toHaveProperty('cookies.portal', cookie);
  expect(estimatePuSchoolDocumentBytes(path, record)).toBe(PU_SCHOOL_DOCUMENT_BUDGET_BYTES - claimBytes);
  expect(estimatePuSchoolDocumentBytes(path, { ...record, claimedUid })).toBe(PU_SCHOOL_DOCUMENT_BUDGET_BYTES);
  expect(fitsPuSchoolDocument(path, { ...record, claimedUid })).toBe(true);

  f.input.result.cookies = { portal: cookie + 'x' };
  const tooLarge = await f.write();
  expect(f.docs.get(puTimetableLoginHandoffPath(tooLarge.token)!)).toHaveProperty('result', null);
});

function historicalGrades(rows = 2, courseName = '資料庫') {
  return {
    success: true, allSemesters: ['1151'],
    grades: Array.from({ length: rows }, (_, index) => ({ semester: '1151', courseName, credits: 3, score: 80 + (index % 10) })),
    cookies: { portal: 'grade-private-cookie' }, error: 'private internal response',
  };
}

it('carries the login-time historical grades privately without school response secrets', async () => {
  const f = fixture();
  Object.assign(f.input.result, {
    historicalGrades: historicalGrades(), historicalGradesFetchedAt: NOW - 12_000,
    mypuCookies: { MYPU: 'grades-private-mypu' },
  });
  const receipt = await f.write();
  expect(decodePuTimetableLoginReceipt(receipt)).toEqual(receipt);
  const stored = f.docs.get(puTimetableLoginHandoffPath(receipt.token)!)?.result;
  expect(stored).toMatchObject({
    timetable: { success: true, semester: '1151' }, mypuCookies: { MYPU: 'grades-private-mypu' },
    historicalGrades: { success: true, allSemesters: ['1151'], grades: [{ courseName: '資料庫' }, { courseName: '資料庫' }] },
    historicalGradesFetchedAt: NOW - 12_000,
  });
  expect(JSON.stringify(stored)).not.toMatch(/grade-private-cookie|private internal response/);
  expect(JSON.stringify(receipt)).not.toContain('grades-private-mypu');
});

it.each([NOW - PU_TIMETABLE_LOGIN_TTL_MS, NOW + 60_001, undefined])('omits historical grades fetched at %s', async fetchedAt => {
  const f = fixture();
  Object.assign(f.input.result, { historicalGrades: historicalGrades(), historicalGradesFetchedAt: fetchedAt,
    mypuCookies: { MYPU: 'stale-private-mypu' } });
  const receipt = await f.write();
  const stored = f.docs.get(puTimetableLoginHandoffPath(receipt.token)!)?.result;
  expect(stored).toMatchObject({ timetable: { success: true, semester: '1151' } });
  expect(stored).not.toHaveProperty('historicalGrades');
  expect(stored).not.toHaveProperty('mypuCookies');
});

it('drops historical grades before the official audit when the login document exceeds its budget', async () => {
  const f = fixture();
  const officialCreditAudit = officialAuditFixture({ studentId: STUDENT, fetchedAt: new Date(NOW - 10_000).toISOString() });
  Object.assign(f.input.result, {
    officialCreditAudit, mypuCookies: { MYPU: 'audit-private-mypu' },
    historicalGrades: historicalGrades(300, '學'.repeat(2_000)), historicalGradesFetchedAt: NOW - 12_000,
  });
  const receipt = await f.write();
  const path = puTimetableLoginHandoffPath(receipt.token)!;
  const record = f.docs.get(path)!;
  const stored = record.result as Record<string, unknown>;
  expect(stored).toMatchObject({
    cookies: { portal: 'synthetic-school-cookie' }, timetable: { success: true, semester: '1151' },
    officialCreditAudit: encodePuOfficialCreditAuditStorage(officialCreditAudit), mypuCookies: { MYPU: 'audit-private-mypu' },
  });
  expect(stored).not.toHaveProperty('historicalGrades');
  expect(stored).not.toHaveProperty('historicalGradesFetchedAt');
  expect(fitsPuSchoolDocument(path, { ...record, claimedUid: 'u'.repeat(128) })).toBe(true);
});

it('omits another student audit and its MYPU cookie while retaining the verified timetable', async () => {
  const f = fixture();
  Object.assign(f.input.result, {
    officialCreditAudit: officialAuditFixture({ studentId: '499999999', fetchedAt: new Date(NOW - 10_000).toISOString() }),
    mypuCookies: { MYPU: 'other-private-mypu' },
  });
  const receipt = await f.write();
  const stored = f.docs.get(puTimetableLoginHandoffPath(receipt.token)!)?.result;
  expect(stored).toMatchObject({ cookies: { portal: 'synthetic-school-cookie' }, timetable: { success: true, semester: '1151' } });
  expect(stored).not.toHaveProperty('officialCreditAudit');
  expect(stored).not.toHaveProperty('mypuCookies');
  expect(JSON.stringify([receipt, stored])).not.toMatch(/499999999|other-private-mypu/);
});

it.each([
  { state: 'disconnected' }, { schoolId: 'thu' }, { ownerKey: 'platform:someone-else' },
  { revision: 'c'.repeat(32) },
])('cannot publish a claim after the verified binding changes: %j', async patch => {
  const f = fixture();
  Object.assign(f.docs.get(BINDING)!, patch);
  const receipt = await f.write();
  expect(decodePuTimetableLoginReceipt(receipt)).toEqual(receipt);
  expect(f.docs.has(puTimetableLoginHandoffPath(receipt.token)!)).toBe(false);
});

it('records an attempted failed login without inventing a school connection', async () => {
  const f = fixture();
  const receipt = await createPuTimetableLoginHandoff({ ...f.input, result: null }, { db: f.db, now: () => NOW });
  const pending = f.docs.get(puTimetableLoginHandoffPath(receipt.token)!);
  expect(pending).toMatchObject({ result: null, ownerKey: OWNER, studentId: STUDENT });
  expect(JSON.stringify(pending)).not.toContain('synthetic-school-cookie');
  expect(Date.parse(receipt.expiresAt)).toBe(NOW + PU_TIMETABLE_LOGIN_TTL_MS);
});

it('returns a non-redeemable attempt receipt when persistence fails, preventing a silent second read', async () => {
  const f = fixture();
  f.db.runTransaction = vi.fn().mockRejectedValue(new Error('database unavailable'));
  const receipt = await f.write();
  expect(decodePuTimetableLoginReceipt(receipt)).toEqual(receipt);
  expect(f.docs.has(puTimetableLoginHandoffPath(receipt.token)!)).toBe(false);
});

it.each([
  { fetchedAt: NOW - PU_TIMETABLE_LOGIN_TTL_MS },
  { fetchedAt: NOW + 60_001 },
  { cookies: { portal: 'bad\nvalue' } },
  { timetable: { success: true, semester: '1151', courses: [], partial: 'yes' } },
])('preserves only a failed-attempt marker for invalid source data: %j', async patch => {
  const f = fixture();
  Object.assign(f.input.result, patch);
  const receipt = await f.write();
  expect(f.docs.get(puTimetableLoginHandoffPath(receipt.token)!)?.result).toBeNull();
});

it('does not write or return a delayed handoff for a cancelled login', async () => {
  const f = fixture();
  const stop = new AbortController();
  stop.abort();
  await expect(createPuTimetableLoginHandoff({ ...f.input, signal: stop.signal }, { db: f.db, now: () => NOW })).rejects.toThrow();
  expect(f.docs.size).toBe(1);
});

it('rejects malformed platform scope before accessing persistence', async () => {
  const f = fixture();
  f.db.runTransaction = vi.fn();
  await expect(createPuTimetableLoginHandoff({ ...f.input, ownerKey: 'firebase:other' }, { db: f.db, now: () => NOW })).rejects.toThrow();
  expect(f.db.runTransaction).not.toHaveBeenCalled();
  expect(puTimetableLoginHandoffPath('../not-a-token')).toBeNull();
});
