// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NuniError } from '@campus/shared/src/nuni';
import { handleTronClassIntegration, type TronClassRouteDependencies } from './tronClassIntegrationRoute';

const revision = 'a'.repeat(32);
const ownerKey = 'platform:attendance-test';
const scope = { courseId: 101, revision };
const snapshot = { source: 'tronclass', schoolId: 'pu', ...scope, fetchedAt: '2026-12-11T02:00:00.000Z', sessions: [] };
const checkIn = { action: 'attendance-check-in', ...scope, rollcallId: 41, method: 'number', numberCode: '0123', confirmed: true };
function setup() {
  const attendance = { read: vi.fn().mockResolvedValue(snapshot), checkIn: vi.fn().mockResolvedValue({
    source: 'tronclass', schoolId: 'pu', ...scope, rollcallId: 41, outcome: 'unknown', snapshot,
  }) };
  const authenticate = vi.fn().mockResolvedValue({ ownerKey, provider: 'platform' });
  const dependencies: TronClassRouteDependencies = { attendance, authenticate, rateLimit: vi.fn() };
  const request = (input: unknown) => handleTronClassIntegration(new NextRequest('https://nuni.tw/api/tronclass', {
    method: 'POST', headers: { 'Content-Type': 'application/json', Origin: 'https://nuni.tw' }, body: JSON.stringify(input),
  }), dependencies);
  return { attendance, authenticate, request };
}
beforeEach(() => vi.stubEnv('TRONCLASS_INTEGRATION_ENABLED', 'true'));
afterEach(() => vi.unstubAllEnvs());

it('routes attendance independently of homework and keeps private responses uncached', async () => {
  const { request, attendance } = setup();
  const response = await request({ action: 'attendance', ...scope });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(snapshot);
  expect(attendance.read).toHaveBeenCalledExactlyOnceWith(ownerKey, scope, expect.any(AbortSignal));
  expect(response.headers.get('cache-control')).toBe('no-store, private');
});

it('sends only the explicitly confirmed student number answer with leading zeros', async () => {
  const { request, attendance } = setup();
  expect((await request(checkIn)).status).toBe(200);
  expect(attendance.checkIn).toHaveBeenCalledExactlyOnceWith(ownerKey, {
    ...scope, rollcallId: 41, method: 'number', numberCode: '0123', confirmed: true,
  }, expect.any(AbortSignal));
});

it.each([
  { ...checkIn, studentId: 99 }, { ...checkIn, cookies: { session: 'spoof' } },
  { ...checkIn, confirmed: false }, { ...checkIn, numberCode: 123 },
  { ...checkIn, numberCode: '123' }, { ...checkIn, numberCode: '12345' },
  { ...checkIn, method: ['number'] }, { ...checkIn, method: { toString: 1 } }, { ...checkIn, method: 'radar' },
  { ...checkIn, method: 'self_registration' }, { ...checkIn, rollcallId: -1 },
  { ...checkIn, revision: 'not-the-bound-revision' },
  { action: 'attendance', ...scope, schoolId: 'another-school' },
])('rejects an expanded or unconfirmed request before reaching the school service: %j', async input => {
  const { request, attendance } = setup();
  expect((await request(input)).status).toBe(422);
  expect(attendance.read).not.toHaveBeenCalled();
  expect(attendance.checkIn).not.toHaveBeenCalled();
});

it('requires a signed-in nuni actor before reading or answering attendance', async () => {
  const { request, authenticate, attendance } = setup();
  authenticate.mockRejectedValue(new NuniError(401, 'SIGN_IN_REQUIRED'));
  expect((await request(checkIn)).status).toBe(401);
  expect(attendance.checkIn).not.toHaveBeenCalled();
});

it('does not return attendance after the nuni account changes', async () => {
  const { request, authenticate } = setup();
  authenticate.mockResolvedValueOnce({ ownerKey, provider: 'platform' })
    .mockResolvedValue({ ownerKey: 'platform:another-person', provider: 'platform' });
  const response = await request({ action: 'attendance', ...scope });
  expect(response.status).toBe(409);
  expect(await response.json()).toMatchObject({ error: 'SESSION_CHANGED' });
});

it('does not expose upstream cookies, codes or diagnostic text in a failed check-in', async () => {
  const { request, attendance } = setup();
  attendance.checkIn.mockRejectedValue(new Error('number_code=9999; session=school-secret'));
  const response = await request(checkIn);
  expect(response.status).toBe(503);
  expect(await response.text()).not.toMatch(/9999|school-secret|number_code/);
});
