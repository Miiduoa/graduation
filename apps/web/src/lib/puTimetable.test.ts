import { describe, expect, it } from 'vitest';
import { decodePuTimetableConnection, decodePuTimetableRecords, decodePuTimetableSnapshot, puTimetableToRecords,
  decodePuTimetableLoginReceipt, decodePuTimetableLoginClaimResult, decodePuLoginImportSummary,
  type PuTimetableSnapshot } from './puTimetable';

const value: PuTimetableSnapshot = {
  kind: 'pu-timetable', ownerUid: 'student-a', schoolId: 'pu', revision: 'a'.repeat(32),
  expiresAt: '2026-12-15T00:00:00Z', fetchedAt: '2026-12-14T00:00:00Z', semester: '1151', partial: false,
  courses: [{ code: 'DB101', name: '資料庫', meetings: [{ dayOfWeek: 7, startPeriod: 2, endPeriod: 3,
    startTime: '09:10', endTime: '11:00', location: '主顧 301' }] }],
};
it('retains official weekend meetings and stable display identifiers without course-action grants', () => {
  const decoded = decodePuTimetableSnapshot(value)!;
  const records = puTimetableToRecords(decoded);
  expect(records[0]).toMatchObject({ dayOfWeek: 7, academicYear: '115', semester: '1', courseCode: 'DB101', startTime: '09:10' });
  expect(records[0]).not.toHaveProperty('linkedCourseId');
  expect(puTimetableToRecords({ ...decoded, fetchedAt: '2026-12-14T01:00:00Z' })[0].id).toBe(records[0].id);
  expect(decodePuTimetableRecords(records, '1151')).toEqual(records);
});
it('keeps an unknown term and missing meeting explicit instead of using the current semester', () => {
  const decoded = decodePuTimetableSnapshot({ ...value, semester: null, courses: [{ code: 'C', name: '未排時間', meetings: [] }] })!;
  expect(decoded.partial).toBe(true);
  expect(puTimetableToRecords(decoded)[0]).toMatchObject({ academicYear: '', semester: '' });
  expect(puTimetableToRecords(decoded)[0]).not.toHaveProperty('dayOfWeek');
});
it.each([
  { studentInfo: { studentId: 'private' } }, { totalCredits: 4 }, { cookies: 'private' },
  { ownerUid: '' }, { schoolId: 'other' }, { revision: 'invalid' },
  { fetchedAt: '2026-12-14 08:00:00' }, { expiresAt: '2026-12-13T00:00:00Z' },
])('rejects untrusted or out-of-scope snapshot fields: %j', patch => {
  expect(decodePuTimetableSnapshot({ ...value, ...patch })).toBeNull();
});
it.each([{ dayOfWeek: 0 }, { dayOfWeek: 8 }, { startTime: '09:00' }, { endPeriod: 1 }, { startPeriod: 0 }, { endPeriod: 14 }, { role: 'student' }])(
  'rejects malformed meeting data: %j', patch => {
    expect(decodePuTimetableSnapshot({ ...value, courses: [{ ...value.courses[0], meetings: [{ ...value.courses[0].meetings[0], ...patch }] }] })).toBeNull();
  });
it('rejects persisted grants, arbitrary raw source text and a forged source id', () => {
  const row = puTimetableToRecords(value)[0];
  for (const patch of [{ linkedCourseId: 'private' }, { studentAuthorized: true }, { source: { ...row.source, rawText: 'cookie=secret' } }, { id: 'auto-tronclass-12' }])
    expect(decodePuTimetableRecords([{ ...row, ...patch }], '1151')).toBeNull();
});
it('requires a revision and explicit expiry for a connected status', () => {
  const status = { kind: 'pu-timetable-connection', ownerUid: value.ownerUid, schoolId: 'pu', connected: true, revision: value.revision, expiresAt: value.expiresAt };
  expect(decodePuTimetableConnection(status)).not.toBeNull();
  expect(decodePuTimetableConnection({ ...status, revision: null })).toBeNull();
  expect(decodePuTimetableConnection({ ...status, expiresAt: null })).toBeNull();
});

it.each([0, 2.5])('preserves %s credits through the source and saved display records', credit => {
  const input = { ...value, courses: [{ ...value.courses[0], credit }] };
  const decoded = decodePuTimetableSnapshot(input)!;
  expect(decoded.courses[0].credit).toBe(credit);
  const records = puTimetableToRecords(decoded);
  expect(records[0].credits).toBe(credit);
  expect(decodePuTimetableRecords(records, value.semester)).toEqual(records);
  expect(records[0].id).toBe(puTimetableToRecords(value)[0].id);
});
it.each([null, '', '3', -1, 41, Infinity, NaN, 3.141])('rejects invalid public or stored credit %j', credit => {
  expect(decodePuTimetableSnapshot({ ...value, courses: [{ ...value.courses[0], credit }] })).toBeNull();
  expect(decodePuTimetableRecords([{ ...puTimetableToRecords(value)[0], credits: credit }], value.semester)).toBeNull();
});

it('accepts only opaque account-bound login receipts and owner-consistent claim results', () => {
  const receipt = {
    kind: 'pu-timetable-login', token: 't'.repeat(43),
    accountId: 'pa_11111111-1111-4111-8111-111111111111', bindingRevision: 'b'.repeat(32),
    expiresAt: '2026-12-14T00:10:00Z',
  };
  expect(decodePuTimetableLoginReceipt(receipt)).toEqual(receipt);
  for (const patch of [{ token: 'short' }, { cookies: 'private' }, { courses: [] }, { accountId: 'typed-student-id' }])
    expect(decodePuTimetableLoginReceipt({ ...receipt, ...patch })).toBeNull();
  const connection = {
    kind: 'pu-timetable-connection', ownerUid: value.ownerUid, schoolId: 'pu', connected: true,
    revision: value.revision, expiresAt: value.expiresAt,
  };
  const result = { kind: 'pu-timetable-login-result', ownerUid: value.ownerUid, schoolId: 'pu', connection, snapshot: value };
  expect(decodePuTimetableLoginClaimResult(result)).toEqual(result);
  expect(decodePuTimetableLoginClaimResult({ ...result, snapshot: null })).toMatchObject({ snapshot: null });
  expect(decodePuTimetableLoginClaimResult({ ...result, ownerUid: 'different-owner' })).toBeNull();
  expect(decodePuTimetableLoginClaimResult({ ...result, connection: { ...connection, revision: 'b'.repeat(32) } })).toBeNull();
  expect(decodePuTimetableLoginClaimResult({ ...result, cookies: 'private' })).toBeNull();
});

describe('login import summary', () => {
  const connection = {
    kind: 'pu-timetable-connection', ownerUid: value.ownerUid, schoolId: 'pu', connected: true,
    revision: value.revision, expiresAt: value.expiresAt,
  };
  const result = { kind: 'pu-timetable-login-result', ownerUid: value.ownerUid, schoolId: 'pu', connection, snapshot: value };
  const imported = { timetable: 'saved', courseCount: 1, creditAudit: 'saved', gradeHistory: 'saved', gradeCount: 24 };

  it('accepts a summary that matches the response and keeps older responses without one', () => {
    expect(decodePuTimetableLoginClaimResult({ ...result, imported })).toEqual({ ...result, imported });
    expect(decodePuTimetableLoginClaimResult(result)).not.toHaveProperty('imported');
    const missing = { timetable: 'missing', courseCount: 0, creditAudit: 'missing', gradeHistory: 'missing', gradeCount: 0 };
    expect(decodePuTimetableLoginClaimResult({ ...result, snapshot: null, imported: missing }))
      .toMatchObject({ snapshot: null, imported: missing });
  });

  it.each([
    null, 'saved', [], { ...imported, extra: true }, { ...imported, timetable: 'yes' },
    { ...imported, creditAudit: undefined }, { ...imported, gradeCount: -1 }, { ...imported, gradeCount: 1.5 },
    { ...imported, courseCount: 501 }, { ...imported, gradeHistory: 'missing' },
    { ...imported, gradeHistory: undefined, historicalGrades: 'saved' },
    { ...imported, courseCount: '1' },
  ])('rejects a malformed summary %j', summary => {
    expect(decodePuLoginImportSummary(summary)).toBeNull();
    expect(decodePuTimetableLoginClaimResult({ ...result, imported: summary })).toBeNull();
  });

  it('rejects a summary that disagrees with the returned timetable', () => {
    expect(decodePuTimetableLoginClaimResult({ ...result, imported: { ...imported, courseCount: 2 } })).toBeNull();
    expect(decodePuTimetableLoginClaimResult({ ...result, imported: { ...imported, timetable: 'missing', courseCount: 0 } })).toBeNull();
    expect(decodePuTimetableLoginClaimResult({ ...result, snapshot: null, imported })).toBeNull();
  });
});
