// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import https from 'node:https';
import { EventEmitter } from 'node:events';
import type { ClientRequest, IncomingMessage } from 'node:http';
import type { TronClassBoundSession } from './tronClassBinding';
import type { FetchLike } from './puEdgeRelay';
import {
  TRONCLASS_SCHOOL_IDENTITY_MAX_BYTES, TRONCLASS_SCHOOL_IDENTITY_TIMEOUT_MS,
  verifyTronClassSchoolIdentity,
} from './tronClassSchoolIdentity';

vi.mock('server-only', () => ({}));

const NOW = Date.parse('2026-12-08T00:00:00Z');
const URL = 'https://tronclass.pu.edu.tw/api/profile';
const binding: TronClassBoundSession = {
  schoolId: 'pu', revision: 'a'.repeat(32), account: 'S1234567@PU.EDU.TW', userId: 57,
  userName: 'old name', cookies: { session: 'synthetic-school-session', csrftoken: 'synthetic-csrf' },
  expiresAt: new Date(NOW + 60_000).toISOString(),
};
const profile = { id: 57, login_name: 's1234567', role: 'student', name: '測試學生' };
const json = (body: unknown, init: ResponseInit = {}) => new Response(JSON.stringify(body), {
  status: 200, headers: { 'Content-Type': 'application/json; charset=utf-8' }, ...init,
});
function run(body: unknown, bound = binding) {
  const fetch = vi.fn<FetchLike>(async () => json(body));
  return { fetch, result: verifyTronClassSchoolIdentity(bound, { fetch, now: () => NOW }) };
}

afterEach(() => vi.useRealTimers());

describe('authenticated TronClass school profile', () => {
  it('recognizes a student from explicit, matching school profile evidence in one fixed read', async () => {
    const f = run({ ...profile, user: { id: 57, user_name: '1234567@pu.edu.tw', user_type: 'student' }, student_id: '1234567' });
    expect(await f.result).toEqual({ schoolId: 'pu', issuer: 'https://tronclass.pu.edu.tw', subject: '57',
      account: '1234567', role: 'student', studentId: '1234567', displayName: '測試學生' });
    expect(f.fetch).toHaveBeenCalledTimes(1);
    const [url, init] = f.fetch.mock.calls[0]!;
    expect(url).toBe(URL);
    expect(init).toMatchObject({ method: 'GET', redirect: 'error', cache: 'no-store', credentials: 'omit' });
    expect(init?.body).toBeUndefined();
    expect(new Headers(init?.headers).get('cookie')).toBe('session=synthetic-school-session; csrftoken=synthetic-csrf');
    expect(new Headers(init?.headers).get('accept')).toBe('application/json');
    expect(JSON.stringify(await f.result)).not.toMatch(/synthetic-school-session|cookies|csrftoken|password/);
  });

  it('accepts a matching nested login identifier from the school profile', async () => {
    expect(await run({ id: 57, user: { login_name: 's1234567' }, role: 'student' }).result)
      .toMatchObject({ account: '1234567', role: 'student', studentId: '1234567' });
  });

  it('reads department, grade, class and program names from the same profile', async () => {
    const f = run({
      ...profile,
      department: { id: 3, code: 'IM', name: ' 資訊管理學系 ', short_name: '資管', parent_id: 1 },
      grade: { id: 2, name: '三年級' },
      klass: { id: 9, code: 'IM3A', name: '資管三A\u0007' },
      program: { id: 4, name: '' },
    });
    expect(await f.result).toMatchObject({
      role: 'student', studentId: '1234567',
      affiliation: { department: '資訊管理學系', grade: '三年級', className: '資管三A', program: null },
    });
  });

  it('omits affiliation when the school profile carries no named unit', async () => {
    const result = await run({ ...profile, department: null, grade: { id: 2 }, klass: 'IM3A' }).result;
    expect(result).not.toHaveProperty('affiliation');
  });

  it('accepts a 9-digit student number that strips to the bound s-account', async () => {
    const bound = { ...binding, account: 's7654321' };
    expect(await run(
      { id: 57, user_no: '176543219', role: 'student', student_id: '176543219' }, bound,
    ).result).toMatchObject({
      subject: '57', account: '7654321', role: 'student', studentId: '7654321',
    });
  });

  it('accepts a 10-digit student number that strips to the bound s-account', async () => {
    const bound = { ...binding, account: 's87654321' };
    expect(await run(
      { id: 57, user_no: '1876543210', role: 'student', student_id: '1876543210' }, bound,
    ).result).toMatchObject({
      subject: '57', account: '87654321', role: 'student', studentId: '87654321',
    });
  });

  it('accepts the same full student number on login and nested fields', async () => {
    const bound = { ...binding, account: 's7654321' };
    expect(await run(
      { id: 57, user_no: '176543219', user: { user_no: '176543219' }, role: 'student' }, bound,
    ).result).toMatchObject({ account: '7654321', studentId: '7654321' });
  });

  it('keeps the short campus account as studentId for the school-mailbox profile', async () => {
    expect(await run({
      id: 57, user_no: '411012345', email: 's1234567@pu.edu.tw', role: 'student',
    }).result).toMatchObject({
      subject: '57', account: '1234567', role: 'student', studentId: '1234567',
    });
  });

  it('rejects a strip-ends user_no when the school mailbox names another account', async () => {
    const bound = { ...binding, account: 's7654321' };
    await expect(run(
      { id: 57, user_no: '176543219', email: 's7654322@pu.edu.tw', role: 'student' }, bound,
    ).result).rejects.toMatchObject({ status: 502, code: 'CAMPUS_IDENTITY_UNVERIFIED' });
    await expect(run({
      id: 57, user_no: '176543219',
      email: 's7654321@pu.edu.tw', user: { email: 's7654322@pu.edu.tw' }, role: 'student',
    }, bound).result).rejects.toMatchObject({ status: 502, code: 'CAMPUS_IDENTITY_UNVERIFIED' });
  });

  it('still accepts a typed full student number beside a different school mailbox', async () => {
    expect(await run({
      id: 57, user_no: '411012345', email: 's1234567@pu.edu.tw', role: 'student',
    }, { ...binding, account: '411012345' }).result).toMatchObject({
      account: '411012345', studentId: '411012345',
    });
  });

  it('rejects two full student numbers that both strip to the bound s-account', async () => {
    const nine = { ...binding, account: 's7654321' };
    await expect(run(
      { id: 57, user_no: '176543219', user: { user_no: '276543210' }, role: 'student' }, nine,
    ).result).rejects.toMatchObject({ status: 502, code: 'CAMPUS_IDENTITY_UNVERIFIED' });
    await expect(run(
      { id: 57, user_no: '176543219', student_id: '276543210', role: 'student' }, nine,
    ).result).rejects.toMatchObject({ status: 502, code: 'CAMPUS_IDENTITY_UNVERIFIED' });
    const ten = { ...binding, account: 's87654321' };
    await expect(run(
      { id: 57, user_no: '1876543210', user: { user_no: '2876543219' }, role: 'student' }, ten,
    ).result).rejects.toMatchObject({ status: 502, code: 'CAMPUS_IDENTITY_UNVERIFIED' });
  });

  it.each([
    { user_no: 'S1234567@pu.edu.tw', login_name: null },
    { user_no: '1234567', login_name: '', user: { user_name: 's1234567' } },
  ])('accepts a matching explicit user_no from the school profile (%j)', async identifiers => {
    const body = { id: 57, ...identifiers };
    expect(await run(body).result).toMatchObject({ account: '1234567', role: 'unknown', studentId: null });
    expect(await run({ ...body, role: 'student' }).result)
      .toMatchObject({ account: '1234567', role: 'student', studentId: '1234567' });
  });

  it.each(['teacher', 'instructor', 'faculty', 'professor'])('recognizes explicit %s evidence without a student card number', async role => {
    const f = run({ id: 57, login_name: 'test.teacher@pu.edu.tw', role, user: { user_type: 'teacher' }, name: '測試教師' },
      { ...binding, account: 'TEST.TEACHER' });
    expect(await f.result).toMatchObject({ subject: '57', account: 'test.teacher', role: 'teacher', studentId: null, displayName: '測試教師' });
  });

  it.each([
    { id: 57, login_name: 's1234567' },
    { ...profile, role: null },
    { ...profile, role: 'staff' },
    { ...profile, role: 'admin' },
    { ...profile, role: ['student'] },
    { ...profile, role: 1 },
    { ...profile, user: { role: 'teacher' } },
    { ...profile, user_type: 'teacher' },
    { ...profile, userType: null },
  ])('preserves account verification without inventing a role from an ambiguous profile (%j)', async body => {
    expect(await run(body).result).toMatchObject({ schoolId: 'pu', subject: '57', role: 'unknown', studentId: null });
  });

  it('does not use the account format to override an explicit teacher role', async () => {
    expect(await run({ ...profile, role: 'teacher' }).result).toMatchObject({ role: 'teacher', studentId: null });
  });

  it('can recognize student affiliation without guessing a card number for a named school account', async () => {
    expect(await run({ ...profile, login_name: 'named.student' }, { ...binding, account: 'named.student' }).result)
      .toMatchObject({ role: 'student', studentId: null, account: 'named.student' });
  });

  it.each(['role', 'user_type', 'userType'])('accepts the explicit %s role field', async field => {
    expect(await run({ id: 57, user_name: 's1234567', [field]: ' STUDENT ' }).result)
      .toMatchObject({ role: 'student', studentId: '1234567' });
  });

  it.each([
    null, [], 'profile',
    { ...profile, id: 58 },
    { ...profile, id: '57' },
    { ...profile, user_id: 58 },
    { ...profile, user: { id: 58 } },
    { ...profile, login_name: 's7654321' },
    { ...profile, user: { user_name: 's7654321' } },
    { ...profile, login_name: 's1234567@evil.example' },
    { id: 57, email: 's1234567@pu.edu.tw', role: 'student' },
    { id: 57, user: { login_name: 's7654321' }, role: 'student' },
    { ...profile, student_id: '7654321' },
    { ...profile, studentId: ['1234567'] },
    { ...profile, student_number: {} },
    { ...profile, student_no: 7654321 },
    { ...profile, user: { studentId: '7654321' } },
  ])('rejects insufficient or conflicting identity evidence (%j)', async body => {
    await expect(run(body).result).rejects.toMatchObject({ status: 502, code: 'CAMPUS_IDENTITY_UNVERIFIED' });
  });

  it('takes a cleaned name from the school response and never uses an old binding name', async () => {
    expect(await run({ ...profile, name: undefined }).result).toMatchObject({ displayName: null });
    expect(await run({ ...profile, name: '  測試\u0000\n學生  ' }).result).toMatchObject({ displayName: '測試學生' });
    expect((await run({ ...profile, name: '甲'.repeat(250) }).result).displayName).toHaveLength(200);
  });
});

describe('school transport boundaries', () => {
  it('uses the fixed school profile URL with IPv4, matching TLS name and authenticated GET headers', async () => {
    vi.stubEnv('PU_EDGE_RELAY_URL', '');
    vi.stubEnv('PU_EDGE_RELAY_SECRET', '');
    const response = Object.assign(new EventEmitter(), {
      statusCode: 200, headers: { 'content-type': 'application/json' },
    });
    const request = Object.assign(new EventEmitter(), { end: vi.fn(), destroy: vi.fn() });
    const open = vi.spyOn(https, 'request').mockImplementation((_url, _options, callback) => {
      request.end.mockImplementationOnce(() => queueMicrotask(() => {
        callback?.(response as IncomingMessage);
        response.emit('data', Buffer.from(JSON.stringify(profile)));
        response.emit('end');
      }));
      return request as unknown as ClientRequest;
    });
    try {
      await expect(verifyTronClassSchoolIdentity(binding, { now: () => NOW }))
        .resolves.toMatchObject({ subject: '57', role: 'student', studentId: '1234567' });
      expect(open).toHaveBeenCalledExactlyOnceWith(URL, expect.objectContaining({
        servername: 'tronclass.pu.edu.tw', method: 'GET', family: 4,
        headers: expect.objectContaining({ accept: 'application/json',
          cookie: 'session=synthetic-school-session; csrftoken=synthetic-csrf' }),
      }), expect.any(Function));
      expect(request.end).toHaveBeenCalledTimes(1);
      expect(request.destroy).not.toHaveBeenCalled();
    } finally {
      open.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it('returns a root-scoped rotation for server CAS persistence without mutating the source jar', async () => {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    headers.append('set-cookie', 'session=rotated-session; Path=/; HttpOnly; Secure; Domain=.tronclass.pu.edu.tw');
    headers.append('set-cookie', 'XSRF-TOKEN=rotated-xsrf; Path=/; Max-Age=3600');
    const identity = await verifyTronClassSchoolIdentity(binding, {
      fetch: async () => json(profile, { headers }), now: () => NOW,
    });
    expect(identity.updatedCookies).toEqual({ ...binding.cookies, session: 'rotated-session', 'XSRF-TOKEN': 'rotated-xsrf' });
    expect(Object.isFrozen(identity.updatedCookies)).toBe(true);
    expect(binding.cookies.session).toBe('synthetic-school-session');
  });

  it('honors a valid auxiliary deletion and ignores foreign/path-scoped auxiliary updates', async () => {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    headers.append('set-cookie', 'csrftoken=; Path=/; Max-Age=0');
    headers.append('set-cookie', 'foreign=secret; Path=/; Domain=pu.edu.tw');
    headers.append('set-cookie', 'local=secret; Path=/api');
    const identity = await verifyTronClassSchoolIdentity(binding, {
      fetch: async () => json(profile, { headers }), now: () => NOW,
    });
    expect(identity.updatedCookies).toEqual({ session: binding.cookies.session });
  });

  it('does not return a jar when a valid reissued cookie has not changed', async () => {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    headers.append('set-cookie', `session=${binding.cookies.session}; Path=/; Expires=Wed, 09 Dec 2026 00:00:00 GMT`);
    const identity = await verifyTronClassSchoolIdentity(binding, {
      fetch: async () => json(profile, { headers }), now: () => NOW,
    });
    expect(identity).not.toHaveProperty('updatedCookies');
  });

  it.each([
    ['session=rotated; Path=/; Domain=evil.example'],
    ['session=rotated; Path=/; Domain=pu.edu.tw'],
    ['session=rotated; Path=/api'],
    ['session=rotated; Path=/api/profile'],
    ['session=rotated'],
    ['session=rotated; Path=/; Path=/api'],
    ['session=rotated; Path=/; Max-Age=invalid'],
    ['session=rotated; Path=/; Expires=invalid'],
    ['Session=rotated; Path=/'],
    ['session=first; Path=/', 'session=second; Path=/'],
    ['route=valid; Path=/, session=hidden; Path=/'],
  ].map(cookies => ({ cookies })))('rejects ambiguous or wrongly scoped session rotation (%j)', async ({ cookies }) => {
    const headers = new Headers({ 'Content-Type': 'application/json' });
    for (const cookie of cookies) headers.append('set-cookie', cookie);
    await expect(verifyTronClassSchoolIdentity(binding, {
      fetch: async () => json(profile, { headers }), now: () => NOW,
    })).rejects.toMatchObject({ code: 'CAMPUS_IDENTITY_UNVERIFIED' });
  });

  it.each([
    'session=; Path=/',
    'session=deleted; Path=/; Max-Age=0',
    'session=deleted; Path=/; Expires=Mon, 07 Dec 2026 00:00:00 GMT',
  ])('never preserves a session that the source explicitly removed: %s', async cookie => {
    await expect(verifyTronClassSchoolIdentity(binding, {
      fetch: async () => json(profile, { headers: { 'Content-Type': 'application/json', 'set-cookie': cookie } }), now: () => NOW,
    })).rejects.toMatchObject({ code: 'TRONCLASS_RECONNECT_REQUIRED' });
  });

  it('bounds response cookie metadata independently from the JSON body', async () => {
    await expect(verifyTronClassSchoolIdentity(binding, {
      fetch: async () => json(profile, { headers: {
        'Content-Type': 'application/json', 'set-cookie': `session=${'x'.repeat(32 * 1024)}; Path=/`,
      } }), now: () => NOW,
    })).rejects.toMatchObject({ code: 'CAMPUS_IDENTITY_UNVERIFIED' });
  });

  it.each([
    { ...binding, schoolId: 'other' },
    { ...binding, userId: 0 },
    { ...binding, revision: 'invalid' },
    { ...binding, expiresAt: new Date(NOW).toISOString() },
    { ...binding, account: 's1234567@other.example' },
  ])('rejects an invalid or expired bound session before any request (%j)', async bound => {
    const fetch = vi.fn<FetchLike>();
    await expect(verifyTronClassSchoolIdentity(bound as TronClassBoundSession, { fetch, now: () => NOW }))
      .rejects.toMatchObject({ code: 'TRONCLASS_RECONNECT_REQUIRED' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    {}, { Session: 'synthetic' }, { session: 'synthetic', SESSION: 'duplicate' },
    { session: '' }, { session: 'synthetic; injected=value' }, { session: 'synthetic\r\n' },
    { session: 'synthetic', 'invalid;name': 'value' }, { session: 'x'.repeat(32 * 1024 + 1) },
  ] as Record<string, string>[])('rejects ambiguous or unsafe cookies before sending credentials (%j)', async cookies => {
    const fetch = vi.fn<FetchLike>();
    await expect(verifyTronClassSchoolIdentity({ ...binding, cookies }, { fetch, now: () => NOW }))
      .rejects.toMatchObject({ code: 'CAMPUS_IDENTITY_UNVERIFIED' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([401, 403])('treats HTTP %i as a connection requiring renewal', async status => {
    const fetch = vi.fn<FetchLike>(async () => json(profile, { status }));
    await expect(verifyTronClassSchoolIdentity(binding, { fetch, now: () => NOW }))
      .rejects.toMatchObject({ status: 401, code: 'TRONCLASS_RECONNECT_REQUIRED' });
  });

  it.each([
    { status: 302, headers: { Location: 'https://evil.example/steal' } },
    { status: 200, headers: { 'Content-Type': 'text/html' } },
    { status: 200, headers: { 'Content-Type': 'application/json', Location: '/login' } },
    { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Length': String(TRONCLASS_SCHOOL_IDENTITY_MAX_BYTES + 1) } },
    { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Length': 'invalid' } },
    { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' } },
  ] as ResponseInit[])('rejects redirects, non-JSON and unbounded response metadata (%j)', async init => {
    const fetch = vi.fn<FetchLike>(async () => json(profile, init));
    await expect(verifyTronClassSchoolIdentity(binding, { fetch, now: () => NOW }))
      .rejects.toMatchObject({ code: 'CAMPUS_IDENTITY_UNVERIFIED' });
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(fetch.mock.calls[0]?.[0]).toBe(URL);
  });

  it.each([
    { url: 'https://evil.example/api/profile' },
    { url: 'https://tronclass.pu.edu.tw/api/profile?impersonate=1' },
    { redirected: true },
  ])('rejects a transport that followed or changed the source (%j)', async properties => {
    const response = json(profile);
    for (const [key, value] of Object.entries(properties)) Object.defineProperty(response, key, { value });
    await expect(verifyTronClassSchoolIdentity(binding, { fetch: async () => response, now: () => NOW }))
      .rejects.toMatchObject({ code: 'CAMPUS_IDENTITY_UNVERIFIED' });
  });

  it('counts streamed bytes even when the content-length header claims a small response', async () => {
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(TRONCLASS_SCHOOL_IDENTITY_MAX_BYTES + 1)); }, cancel,
    });
    await expect(verifyTronClassSchoolIdentity(binding, { now: () => NOW, fetch: async () => new Response(body, {
      headers: { 'Content-Type': 'application/json', 'Content-Length': '1' },
    }) })).rejects.toMatchObject({ code: 'CAMPUS_IDENTITY_UNVERIFIED' });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each(['<html>login</html>', '{"id":', 'null'])('rejects an invalid JSON profile body %s', async body => {
    await expect(verifyTronClassSchoolIdentity(binding, { now: () => NOW, fetch: async () => new Response(body, {
      headers: { 'Content-Type': 'application/json' },
    }) })).rejects.toMatchObject({ code: 'CAMPUS_IDENTITY_UNVERIFIED' });
  });

  it('masks network errors instead of exposing upstream secrets', async () => {
    const result = verifyTronClassSchoolIdentity(binding, { now: () => NOW, fetch: async () => {
      throw new Error('Cookie: sensitive-session Password: private-password');
    } });
    await expect(result).rejects.toMatchObject({ status: 503, code: 'TRONCLASS_SOURCE_UNAVAILABLE' });
    await expect(result).rejects.not.toThrow(/sensitive-session|private-password/);
  });
});

describe('deadline and departure', () => {
  it('does not start a request after the caller has left', async () => {
    const controller = new AbortController();
    controller.abort();
    const fetch = vi.fn<FetchLike>();
    await expect(verifyTronClassSchoolIdentity(binding, { fetch, signal: controller.signal, now: () => NOW }))
      .rejects.toMatchObject({ status: 499, code: 'CAMPUS_LOGIN_CANCELLED' });
    expect(fetch).not.toHaveBeenCalled();
  });

  it('stops waiting when a transport ignores cancellation', async () => {
    const controller = new AbortController();
    const fetch = vi.fn<FetchLike>(() => new Promise<Response>(() => {}));
    const result = verifyTronClassSchoolIdentity(binding, { fetch, signal: controller.signal, now: () => NOW });
    const rejected = expect(result).rejects.toMatchObject({ status: 499, code: 'CAMPUS_LOGIN_CANCELLED' });
    controller.abort();
    await rejected;
    expect(fetch.mock.calls[0]?.[1]?.signal?.aborted).toBe(true);
  });

  it('cancels a response that arrives after the caller left', async () => {
    const controller = new AbortController();
    let resolve!: (response: Response) => void;
    const fetch: FetchLike = () => new Promise<Response>(done => { resolve = done; });
    const result = verifyTronClassSchoolIdentity(binding, { fetch, signal: controller.signal, now: () => NOW });
    const rejected = expect(result).rejects.toMatchObject({ code: 'CAMPUS_LOGIN_CANCELLED' });
    controller.abort();
    await rejected;
    const cancel = vi.fn();
    resolve(new Response(new ReadableStream<Uint8Array>({ cancel }), { headers: { 'Content-Type': 'application/json' } }));
    await Promise.resolve();
    await Promise.resolve();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each(['transport', 'body'] as const)('limits a stalled %s to the total deadline', async kind => {
    vi.useFakeTimers();
    const cancel = vi.fn();
    const fetch: FetchLike = kind === 'transport' ? () => new Promise<Response>(() => {})
      : async () => new Response(new ReadableStream<Uint8Array>({ cancel }), { headers: { 'Content-Type': 'application/json' } });
    const result = verifyTronClassSchoolIdentity(binding, { fetch, now: () => NOW });
    const rejected = expect(result).rejects.toMatchObject({ status: 504, code: 'TRONCLASS_READ_TIMEOUT' });
    await vi.advanceTimersByTimeAsync(TRONCLASS_SCHOOL_IDENTITY_TIMEOUT_MS);
    await rejected;
    if (kind === 'body') expect(cancel).toHaveBeenCalledOnce();
  });

  it('checks the binding expiry again after the authenticated profile read', async () => {
    let now = NOW;
    const fetch: FetchLike = async () => { now += 60_000; return json(profile); };
    await expect(verifyTronClassSchoolIdentity(binding, { fetch, now: () => now }))
      .rejects.toMatchObject({ code: 'TRONCLASS_RECONNECT_REQUIRED' });
  });

  it('does not adopt a changed caller object as the identity being verified', async () => {
    const bound = { ...binding };
    const fetch: FetchLike = async () => { bound.userId = 58; return json({ ...profile, id: 58 }); };
    await expect(verifyTronClassSchoolIdentity(bound, { fetch, now: () => NOW }))
      .rejects.toMatchObject({ code: 'CAMPUS_IDENTITY_UNVERIFIED' });
  });
});
