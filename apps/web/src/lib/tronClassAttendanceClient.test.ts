import { afterEach, expect, it, vi } from 'vitest';
import { createTronClassClient } from './tronClassIntegrationClient';
import type { TronClassAttendanceCheckInInput } from '@campus/shared/src/tronClassAttendance';

const scope = { courseId: 101, revision: 'a'.repeat(32) };
const snapshot = { source: 'tronclass', schoolId: 'pu', ...scope, fetchedAt: '2026-12-11T02:00:00.000Z', sessions: [] };
afterEach(() => vi.unstubAllGlobals());

it('keeps the attendance course fixed while the auth token is loading', async () => {
  let finish!: (token: string) => void;
  const getIdToken = () => new Promise<string>(resolve => { finish = resolve; });
  const fetch = vi.fn().mockResolvedValue(Response.json(snapshot));
  vi.stubGlobal('fetch', fetch);
  const input = { ...scope };
  const pending = createTronClassClient({ kind: 'firebase', getIdToken }).attendance(input);
  input.courseId = 202;
  finish('synthetic-token');
  await expect(pending).resolves.toEqual(snapshot);
  expect(JSON.parse(fetch.mock.calls[0][1].body)).toEqual({ action: 'attendance', ...scope });
});

it.each([{ ...snapshot, courseId: 202 }, { ...snapshot, revision: 'b'.repeat(32) }, { ...snapshot, number_code: '9999' }])(
  'rejects another scope or private payload from a successful response', async value => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(Response.json(value)));
    await expect(createTronClassClient({ kind: 'platform', context: 'context' }).attendance(scope)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  },
);

it('rejects caller-supplied student IDs and missing confirmation before requesting an auth token', async () => {
  const getIdToken = vi.fn();
  const client = createTronClassClient({ kind: 'firebase', getIdToken });
  await expect(client.attendance({ ...scope, studentId: 99 } as typeof scope)).rejects.toThrow();
  await expect(client.checkInAttendance({ ...scope, rollcallId: 41, method: 'number', numberCode: '0123', confirmed: false } as unknown as TronClassAttendanceCheckInInput)).rejects.toThrow();
  expect(getIdToken).not.toHaveBeenCalled();
});

it('never accepts a confirmed result without a matching source attendance row', async () => {
  const fetch = vi.fn().mockResolvedValue(Response.json({ source: 'tronclass', schoolId: 'pu', ...scope, rollcallId: 41, outcome: 'confirmed', snapshot }));
  vi.stubGlobal('fetch', fetch);
  await expect(createTronClassClient({ kind: 'platform', context: 'context' }).checkInAttendance({
    ...scope, rollcallId: 41, method: 'number', numberCode: '0123', confirmed: true,
  })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(JSON.parse(fetch.mock.calls[0][1].body).numberCode).toBe('0123');
});
