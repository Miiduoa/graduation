// @vitest-environment node
import { describe, expect, it } from 'vitest';
import {
  isTronClassAttendanceConfirmed,
  parseTronClassAttendanceCheckInResult,
  parseTronClassAttendanceSnapshot,
  type TronClassAttendanceSnapshot,
} from '@campus/shared/src/tronClassAttendance';

// Public-DTO fixtures are synthetic. They are not school-account acceptance evidence.
const scope = { courseId: 101, revision: 'a'.repeat(32) };
const receiptScope = { ...scope, rollcallId: 202 };
function snapshot(): TronClassAttendanceSnapshot {
  return { source: 'tronclass', schoolId: 'pu', ...scope, fetchedAt: '2026-12-11T04:00:00.000Z', sessions: [{
    id: 202, courseId: 101, title: '課堂點名', method: 'number', status: 'pending', isOpen: true,
    startedAt: '2026-12-11T03:55:00.000Z', endsAt: '2026-12-11T04:10:00.000Z', canCheckIn: true, blockedReason: null,
  }] };
}
function withRow(changes: Record<string, unknown>) {
  const value = snapshot();
  return { ...value, sessions: [{ ...value.sessions[0], ...changes }] };
}
function confirmedReceipt() {
  const source = withRow({ status: 'present', canCheckIn: false });
  return { source: 'tronclass', schoolId: 'pu', ...receiptScope, outcome: 'confirmed', snapshot: source };
}

describe('account-scoped attendance decoder', () => {
  it('accepts complete scoped snapshots and empty successful reads', () => {
    expect(parseTronClassAttendanceSnapshot(snapshot(), scope)).toEqual(snapshot());
    expect(parseTronClassAttendanceSnapshot({ ...snapshot(), sessions: [] }, scope)?.sessions).toEqual([]);
  });

  it.each([
    { courseId: 999 }, { revision: 'b'.repeat(32) }, { schoolId: 'other' }, { source: 'nuni' },
    { cookies: { session: 'PRIVATE' } }, { student_rollcalls: [] }, { number_code: '0123' },
    { sessions: undefined }, { fetchedAt: '2026-02-30T04:00:00.000Z' },
  ])('rejects an expanded, malformed or mismatched envelope %j', changes => {
    expect(parseTronClassAttendanceSnapshot({ ...snapshot(), ...changes }, scope)).toBeNull();
  });

  it.each([
    { number_code: '0123' }, { student_id: 404 }, { cookies: {} }, { courseId: 999 },
    { title: '' }, { method: ['number'] }, { method: { toString: (): string => 'number' } },
    { status: ['pending'] }, { status: { toString: (): string => 'pending' } }, { status: 'invented' },
    { endsAt: '2026-02-30T04:00:00.000Z' }, { startedAt: undefined }, { blockedReason: undefined },
  ])('rejects private fields and invalid session types %j', changes => {
    expect(parseTronClassAttendanceSnapshot(withRow(changes), scope)).toBeNull();
  });

  it.each([
    { isOpen: false }, { status: 'present' }, { method: 'radar' }, { method: 'qr' },
    { blockedReason: '不應同時可簽到' },
  ])('rejects contradictory sign-in capability %j', changes => {
    expect(parseTronClassAttendanceSnapshot(withRow(changes), scope)).toBeNull();
  });

  it('rejects duplicate sessions and invalid binding revisions even if both scopes contain them', () => {
    const source = snapshot();
    expect(parseTronClassAttendanceSnapshot({ ...source, sessions: [source.sessions[0], source.sessions[0]] }, scope)).toBeNull();
    for (const revision of ['not-a-server-revision', 'A'.repeat(32), '0'.repeat(31), 'b'.repeat(33)]) {
      expect(parseTronClassAttendanceSnapshot({ ...source, revision }, { ...scope, revision })).toBeNull();
    }
  });
});

describe('verified attendance receipts', () => {
  it('accepts a confirmed source record for the exact selected session', () => {
    expect(parseTronClassAttendanceCheckInResult(confirmedReceipt(), receiptScope)).toEqual(confirmedReceipt());
  });

  it.each(['pending', 'absent', 'unknown', 'excused'] as const)('does not confirm %s as attendance', status => {
    const value = confirmedReceipt();
    value.snapshot.sessions[0].status = status;
    expect(parseTronClassAttendanceCheckInResult(value, receiptScope)).toBeNull();
  });

  it.each([
    { snapshot: null }, { snapshot: { ...snapshot(), sessions: [] } }, { snapshot: snapshot() },
    { rollcallId: 999 }, { revision: 'b'.repeat(32) }, { courseId: 999 },
    { cookie: 'PRIVATE' }, { numberCode: '0123' },
  ])('rejects a missing, mismatched or expanded confirmation %j', changes => {
    expect(parseTronClassAttendanceCheckInResult({ ...confirmedReceipt(), ...changes }, receiptScope)).toBeNull();
  });

  it('keeps a lost write result unknown with or without a readback snapshot', () => {
    const value = { ...confirmedReceipt(), outcome: 'unknown', snapshot: null };
    expect(parseTronClassAttendanceCheckInResult(value, receiptScope)).toEqual(value);
    expect(parseTronClassAttendanceCheckInResult({ ...value, snapshot: snapshot() }, receiptScope)?.outcome).toBe('unknown');
  });

  it('does not let a different session confirm the requested one', () => {
    const value = confirmedReceipt();
    value.snapshot.sessions[0].id = 999;
    expect(parseTronClassAttendanceCheckInResult(value, receiptScope)).toBeNull();
  });

  it('recognizes only explicit attendance outcomes', () => {
    expect(['present', 'late', 'leave_early'].every(status => isTronClassAttendanceConfirmed(status as 'present'))).toBe(true);
    expect(['absent', 'pending', 'unknown', 'excused'].some(status => isTronClassAttendanceConfirmed(status as 'absent'))).toBe(false);
  });
});
