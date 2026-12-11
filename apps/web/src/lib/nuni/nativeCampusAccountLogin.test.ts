// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { createNativeCampusAccountLogin } from './nativeCampusAccountLogin';
import { LoginRateLimitError } from '../server/loginRateLimit';

vi.mock('server-only', () => ({}));

const PATH = 'https://nuni.tw/api/nuni/native/campus-login';
const accountId = 'pa_11111111-1111-4111-8111-111111111111';
const handle = 'ps_' + 'A'.repeat(43);
const student = { schoolId: 'pu', account: 'S1234567@pu.edu.tw', password: 'fixture', consent: true };
const now = Date.parse('2026-12-10T12:00:00Z');
function request(input: unknown = student, headers: Record<string, string> = {}, url = PATH, signal?: AbortSignal) {
  return new NextRequest(url, { method: 'POST', signal,
    headers: { 'X-Nuni-Native': '1', 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(input) });
}
function fixture() {
  const result = { session: { sessionHandle: handle, expiresAt: now + 180_000 }, platformAccountId: accountId,
    created: false, lms: { status: 'connected' as const, revision: 'a'.repeat(32) } };
  const deps = {
    capability: vi.fn(async () => ({ schoolId: 'pu' as const, provider: 'tronclass' as const, available: true })),
    signIn: vi.fn(async () => result), rateLimit: vi.fn(async () => {}), revoke: vi.fn(async () => {}),
    now: () => now,
  };
  return { start: createNativeCampusAccountLogin(deps), result, ...deps };
}
beforeEach(() => vi.stubEnv('WEB_PUBLIC_ORIGIN', 'https://nuni.tw'));
afterEach(() => vi.unstubAllEnvs());

it('hands only the short-lived bearer to the app for one-time platform delivery', async () => {
  const f = fixture();
  const req = request();
  const res = await f.start(req);
  expect(res.status).toBe(200);
  expect(await res.json()).toEqual({ platformAccountId: accountId, sessionHandle: handle, expiresInSeconds: 180 });
  expect(res.headers.has('set-cookie')).toBe(false);
  expect(res.headers.get('cache-control')).toContain('no-store');
  expect(f.rateLimit).toHaveBeenCalledExactlyOnceWith(req, '1234567');
  expect(f.signIn).toHaveBeenCalledExactlyOnceWith({ ...student, mode: 'sign-in' }, { signal: expect.any(AbortSignal) });
  expect(f.revoke).not.toHaveBeenCalled();
});

it.each(['origin', 'sec-fetch-site', 'sec-fetch-mode', 'referer', 'cookie', 'authorization', 'x-campus-session'])(
  'rejects a %s header before processing credentials', async header => {
    const f = fixture();
    const res = await f.start(request(student, { [header]: 'present' }));
    expect(res.status).toBe(403);
    expect(f.signIn).not.toHaveBeenCalled();
    expect(f.rateLimit).not.toHaveBeenCalled();
  },
);
it.each([
  [request({ ...student, mode: 'link-existing' }), 400],
  [request({ ...student, consent: false }), 400],
  [request({ ...student, schoolId: 'other' }), 400],
  [request({ ...student, password: 'a'.repeat(4100) }), 413],
  [request(student, { 'content-type': 'text/plain' }), 415],
  [request(student, { 'x-nuni-native': '' }), 403],
  [request(student, {}, PATH + '?campus=pu'), 400],
  [request(student, {}, PATH.replace('nuni.tw', 'other.example')), 400],
] as const)('rejects invalid native requests before signing in', async (req, status) => {
  const f = fixture();
  expect((await f.start(req)).status).toBe(status);
  expect(f.signIn).not.toHaveBeenCalled();
});
it('shares the web login rate budget and stops before sending any credentials', async () => {
  const f = fixture();
  f.rateLimit.mockRejectedValue(new LoginRateLimitError());
  expect((await f.start(request())).status).toBe(429);
  expect(f.signIn).not.toHaveBeenCalled();
});
it('keeps a disabled primary-login route closed', async () => {
  const f = fixture();
  f.capability.mockResolvedValue({ schoolId: 'pu', provider: 'tronclass', available: false });
  expect((await f.start(request())).status).toBe(503);
  expect(f.signIn).not.toHaveBeenCalled();
});
it.each([0, 500, 180_001, 86400_000])('revokes an unusable or long-lived handle instead of returning it (%i ms)', async lifetime => {
  const f = fixture();
  f.result.session.expiresAt = now + lifetime;
  const res = await f.start(request());
  expect(res.status).toBe(502);
  expect(await res.text()).not.toContain(handle);
  expect(f.revoke).toHaveBeenCalledWith(f.result.session);
});
it('revokes an issued handle when the app abandons the request', async () => {
  const f = fixture();
  const controller = new AbortController();
  f.signIn.mockImplementation(async () => { controller.abort(); return f.result; });
  const res = await f.start(request(student, {}, PATH, controller.signal));
  expect(res.ok).toBe(false);
  expect(await res.text()).not.toContain(handle);
  expect(f.revoke).toHaveBeenCalledWith(f.result.session);
});
