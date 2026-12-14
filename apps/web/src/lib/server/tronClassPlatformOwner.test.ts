// @vitest-environment node
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { NuniError } from '@campus/shared/src/nuni';
import { sealCookie, SESSION_COOKIE, sessionContext, type fetchJson } from '../nuni/server';
import { assertTronClassPlatformOwner } from './tronClassPlatformOwner';

vi.mock('server-only', () => ({}));

const id = 'pa_00000000-0000-4000-8000-000000000001';
const actor = { ownerKey: `platform:${id}`, provider: 'platform' as const };
const session = { sessionHandle: `ps_${'a'.repeat(43)}`, expiresAt: Date.now() + 3_600_000 };
const receipt = { platformAccountId: id, matched: true };

function request(native = false, signal?: AbortSignal) {
  return new NextRequest('https://nuni.tw/api/tronclass/school-session', {
    method: 'POST', signal,
    headers: native ? { Authorization: `Platform ${session.sessionHandle}` } : {
      Origin: 'https://nuni.tw', 'Sec-Fetch-Site': 'same-origin',
      Cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, session)}`,
      'X-Campus-Session': sessionContext(session),
    },
  });
}

beforeEach(() => {
  vi.stubEnv('WEB_PUBLIC_ORIGIN', 'https://nuni.tw');
  vi.stubEnv('NUNI_API_BASE_URL', 'https://api.nuni.tw');
  vi.stubEnv('BFF_SESSION_SECRET', 'owner-verification-fixture-only-at-least-32-characters');
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe('canonical platform owner boundary', () => {
  it.each([false, true])('uses the current %s transport and sends only the verified source subject', async native => {
    const fetch = vi.fn(async () => new Response(JSON.stringify(receipt), { headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetch);
    await assertTronClassPlatformOwner(request(native), actor, '44');
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch).toHaveBeenCalledWith('https://api.nuni.tw/v1/auth/platform/campus-login/verify-owner', expect.objectContaining({
      method: 'POST', cache: 'no-store', redirect: 'error', body: JSON.stringify({ subject: '44' }),
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Platform ${session.sessionHandle}` },
    }));
  });

  it('names the school only when it is not PU, so PU checks stay byte-for-byte the same', async () => {
    const send = vi.fn<typeof fetchJson>(async () => receipt);
    await assertTronClassPlatformOwner(request(true), actor, { subject: '44', schoolId: 'pu' }, { request: send });
    await assertTronClassPlatformOwner(request(true), actor, { subject: '44', schoolId: 'thu' }, { request: send });
    expect(send.mock.calls.map(call => call[1]?.body)).toEqual([
      JSON.stringify({ subject: '44' }), JSON.stringify({ subject: '44', schoolId: 'thu' }),
    ]);
  });

  it.each(['other', 'tw-pu', 'THU', '', undefined])('refuses an unlisted school %s before sending anything', async schoolId => {
    const send = vi.fn<typeof fetchJson>();
    await expect(assertTronClassPlatformOwner(request(true), actor, { subject: '44', schoolId: schoolId as string }, { request: send }))
      .rejects.toMatchObject({ status: 409 });
    expect(send).not.toHaveBeenCalled();
  });

  it.each(['', 'Bearer firebase-token', 'Platform invalid', 'Basic bad'])('does not fall back to the cookie for explicit %s credentials', async authorization => {
    const send = vi.fn<typeof fetchJson>();
    const req = request(); req.headers.set('Authorization', authorization);
    await expect(assertTronClassPlatformOwner(req, actor, '44', { request: send })).rejects.toMatchObject({ status: 401 });
    expect(send).not.toHaveBeenCalled();
  });

  it.each(['origin', 'context', 'pending-logout'])('rejects an invalid browser %s before sending the session', async reason => {
    const send = vi.fn<typeof fetchJson>();
    const req = request();
    if (reason === 'origin') req.headers.set('Origin', 'https://unrelated.example');
    if (reason === 'context') req.headers.set('X-Campus-Session', 'stale');
    if (reason === 'pending-logout') req.cookies.set(SESSION_COOKIE, sealCookie(SESSION_COOKIE, { ...session, pendingLogout: true }));
    await expect(assertTronClassPlatformOwner(req, actor, '44', { request: send })).rejects.toBeInstanceOf(NuniError);
    expect(send).not.toHaveBeenCalled();
  });

  it.each([
    null, [], {}, { ...receipt, matched: false }, { ...receipt, matched: 'true' },
    { ...receipt, platformAccountId: 'pa_00000000-0000-4000-8000-000000000002' },
    { ...receipt, role: 'student' }, { ...receipt, subject: '44' },
    Object.assign(Object.create({ inherited: true }), receipt),
  ])('rejects malformed, cross-account or overprivileged receipts (%o)', async value => {
    const send = vi.fn<typeof fetchJson>().mockResolvedValue(value);
    await expect(assertTronClassPlatformOwner(request(true), actor, '44', { request: send }))
      .rejects.toMatchObject({ status: 503, code: 'TRONCLASS_AUTH_UNAVAILABLE' });
  });

  it('does not evaluate receipt accessors as authority', async () => {
    const value = { get platformAccountId() { throw new Error('getter must not run'); }, matched: true };
    const send = vi.fn<typeof fetchJson>().mockResolvedValue(value);
    await expect(assertTronClassPlatformOwner(request(true), actor, '44', { request: send }))
      .rejects.toMatchObject({ status: 503, code: 'TRONCLASS_AUTH_UNAVAILABLE' });
  });

  it.each([
    [401, 401, 'SIGN_IN_REQUIRED'], [403, 403, 'ACCOUNT_UNAVAILABLE'],
    [409, 409, 'TRONCLASS_CAMPUS_ACCOUNT_CONFLICT'], [429, 429, 'TRONCLASS_RATE_LIMITED'],
    [404, 503, 'TRONCLASS_AUTH_UNAVAILABLE'], [503, 503, 'TRONCLASS_AUTH_UNAVAILABLE'],
  ])('projects backend %s without exposing upstream details', async (upstream, status, code) => {
    const send = vi.fn<typeof fetchJson>().mockRejectedValue(new NuniError(Number(upstream), 'PRIVATE_CREDENTIAL_DETAIL'));
    await expect(assertTronClassPlatformOwner(request(true), actor, '44', { request: send }))
      .rejects.toMatchObject({ status, code, message: code });
  });

  it('does not use an absent candidate endpoint as permission, and does not retry the POST', async () => {
    const fetch = vi.fn(async () => new Response('not available', { status: 404 }));
    vi.stubGlobal('fetch', fetch);
    await expect(assertTronClassPlatformOwner(request(true), actor, '44')).rejects.toMatchObject({ code: 'TRONCLASS_AUTH_UNAVAILABLE' });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it.each(['0', '044', '1.5', '-1', '9007199254740992', '44/1'])('rejects noncanonical school subject %s', async subject => {
    const send = vi.fn<typeof fetchJson>();
    await expect(assertTronClassPlatformOwner(request(true), actor, subject, { request: send })).rejects.toMatchObject({ status: 409 });
    expect(send).not.toHaveBeenCalled();
  });

  it('rejects a Firebase actor or malformed platform owner without requesting an authority receipt', async () => {
    const send = vi.fn<typeof fetchJson>();
    for (const invalid of [{ ownerKey: 'firebase:pu-410000001', provider: 'firebase' as const }, { ...actor, ownerKey: 'platform:pa_invalid' }]) {
      await expect(assertTronClassPlatformOwner(request(true), invalid, '44', { request: send })).rejects.toMatchObject({ status: 409 });
    }
    expect(send).not.toHaveBeenCalled();
  });

  it.each(['before', 'after'])('honors cancellation %s the authority read', async phase => {
    const abort = new AbortController();
    const send = vi.fn<typeof fetchJson>(async () => { abort.abort(); return receipt; });
    if (phase === 'before') abort.abort();
    await expect(assertTronClassPlatformOwner(request(true, abort.signal), actor, '44', { request: send })).rejects.toMatchObject({ status: 499 });
    expect(send).toHaveBeenCalledTimes(phase === 'before' ? 0 : 1);
  });
});
