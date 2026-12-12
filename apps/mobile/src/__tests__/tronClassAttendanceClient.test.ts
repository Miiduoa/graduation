import type { TronClassAttendanceCheckInInput, TronClassAttendanceSnapshot } from '@campus/shared/src/tronClassAttendance';
import { createNativeTronClassClient } from '../services/tronClassIntegration';

const revision = 'a'.repeat(32);
const scope = { courseId: 12, revision };
const snapshot: TronClassAttendanceSnapshot = {
  source: 'tronclass', schoolId: 'pu', ...scope, fetchedAt: '2026-12-11T01:00:00.000Z',
  sessions: [{ id: 51, courseId: 12, title: '課堂點名', method: 'number', status: 'pending',
    isOpen: true, startedAt: null, endsAt: null, canCheckIn: true, blockedReason: null }],
};
const input: TronClassAttendanceCheckInInput = { ...scope, rollcallId: 51, method: 'number', numberCode: '0123', confirmed: true };
function client(request: jest.Mock, isCurrent = () => true) {
  return createNativeTronClassClient({ owner: 'platform:a', isCurrent, request, upload: jest.fn() });
}

it('captures the attendance course and revision before asynchronous transport', async () => {
  let finish!: (value: unknown) => void;
  const request = jest.fn(() => new Promise((resolve) => { finish = resolve; }));
  const api = client(request);
  const target = { ...scope };
  const controller = new AbortController();
  const result = api.attendance(target, controller.signal);
  target.courseId = 99;
  target.revision = 'b'.repeat(32);
  finish(snapshot);
  await expect(result).resolves.toEqual(snapshot);
  expect(request).toHaveBeenCalledWith({ action: 'attendance', ...scope }, controller.signal);
});

it('rejects crossed or expanded school attendance responses', async () => {
  for (const value of [
    { ...snapshot, courseId: 99 },
    { ...snapshot, revision: 'b'.repeat(32) },
    { ...snapshot, sessions: [{ ...snapshot.sessions[0], courseId: 99 }] },
    { ...snapshot, sessions: [{ ...snapshot.sessions[0], number_code: 'teacher-answer' }] },
  ]) {
    await expect(client(jest.fn().mockResolvedValue(value)).attendance(scope))
      .rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  }
});

it('rejects caller-selected identities, unsupported methods and unconfirmed check-ins before transport', async () => {
  const request = jest.fn();
  const api = client(request);
  await expect(api.attendance({ ...scope, studentId: 99 } as typeof scope))
    .rejects.toMatchObject({ code: 'TRONCLASS_INVALID_INPUT' });
  for (const value of [
    { ...input, studentId: 99 }, { ...input, number_code: '0123' },
    { ...input, confirmed: false }, { ...input, method: 'radar' },
    { ...input, numberCode: 123 }, { ...input, numberCode: '123' },
  ]) {
    await expect(api.checkInAttendance(value as TronClassAttendanceCheckInInput))
      .rejects.toMatchObject({ code: 'TRONCLASS_INVALID_INPUT' });
  }
  expect(request).not.toHaveBeenCalled();
});

it('refuses confirmed claims without the matching school attendance record', async () => {
  const result = { source: 'tronclass', schoolId: 'pu', ...scope, rollcallId: 51, outcome: 'confirmed' };
  for (const value of [
    { ...result, snapshot: null },
    { ...result, snapshot },
    { ...result, snapshot: { ...snapshot, sessions: [] } },
    { ...result, rollcallId: 99, snapshot: { ...snapshot, sessions: [{ ...snapshot.sessions[0], status: 'present', canCheckIn: false }] } },
  ]) {
    await expect(client(jest.fn().mockResolvedValue(value)).checkInAttendance(input))
      .rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  }
});

it('does not expose late results after the active native owner changes or the read is aborted', async () => {
  let current = true;
  const request = jest.fn(async () => { current = false; return snapshot; });
  await expect(client(request, () => current).attendance(scope)).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  const cancelled = jest.fn();
  const controller = new AbortController();
  controller.abort();
  await expect(client(cancelled).attendance(scope, controller.signal)).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
  expect(cancelled).not.toHaveBeenCalled();
});

it('preserves the number code and accepts a confirmed record only for the requested rollcall', async () => {
  const result = { source: 'tronclass', schoolId: 'pu', ...scope, rollcallId: 51, outcome: 'confirmed',
    snapshot: { ...snapshot, sessions: [{ ...snapshot.sessions[0], status: 'present', canCheckIn: false }] } };
  const request = jest.fn().mockResolvedValue(result);
  await expect(client(request).checkInAttendance(input)).resolves.toEqual(result);
  expect(request).toHaveBeenCalledWith({ action: 'attendance-check-in', ...input });
});
