import { expect, it } from 'vitest';
import { createPuTimetableHandler } from './puTimetableHandler';
import type { CallableRequest } from './groupInviteHandlers';

const request = (data: unknown, auth: CallableRequest['auth'] = {
  uid: 'student-a', token: { schoolId: 'pu', firebase: { sign_in_provider: 'custom' } },
}) => ({ data, auth }) as CallableRequest;

it('always reports no E-campus timetable connection, so the browser never re-reads E-campus', async () => {
  await expect(createPuTimetableHandler()(request({ action: 'status' }))).resolves.toEqual({
    kind: 'pu-timetable-connection', ownerUid: 'student-a', schoolId: 'pu', connected: false,
    revision: null, expiresAt: null,
  });
});

it.each([
  { action: 'read', expectedRevision: 'a'.repeat(32) },
  { action: 'connect', password: 'fixture-school-password' },
])('refuses %j because E-campus is read only once at TronClass login', async data => {
  const failure = await createPuTimetableHandler()(request(data)).catch(error => error);
  expect(failure).toMatchObject({ code: 'failed-precondition', details: { code: 'PU_TIMETABLE_LOGIN_ONLY' } });
  expect(JSON.stringify(failure)).not.toContain('fixture-school-password');
});

it('requires a signed-in, non-anonymous account and a known action', async () => {
  await expect(createPuTimetableHandler()(request({ action: 'status' }, null))).rejects.toMatchObject({ code: 'unauthenticated' });
  await expect(createPuTimetableHandler()(request({ action: 'status' }, {
    uid: 'guest', token: { firebase: { sign_in_provider: 'anonymous' } },
  }))).rejects.toMatchObject({ code: 'unauthenticated' });
  await expect(createPuTimetableHandler()(request({ action: 'delete' }))).rejects.toMatchObject({ code: 'invalid-argument' });
});
