// @vitest-environment node
import https from 'node:https';
import { EventEmitter } from 'node:events';
import type { ClientRequest, IncomingHttpHeaders, IncomingMessage } from 'node:http';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { TronClassBoundSession } from './tronClassBinding';
import { RELAY_TARGET_HEADER, type FetchLike } from './puEdgeRelay';
import { createTronClassAttendanceTransport, type TronClassAttendanceRequest } from './tronClassAttendanceTransport';

const ORIGIN = 'https://tronclass.pu.edu.tw';
const schoolPath = '/api/timetable_rollcalls?course_ids=101&rollcall_date=2026-12-11';
const read: TronClassAttendanceRequest = { method: 'GET', schoolPath };
const number: TronClassAttendanceRequest = {
  method: 'PUT', schoolPath: '/api/rollcall/202/answer_number_rollcall', body: { numberCode: '0123' },
};
const self: TronClassAttendanceRequest = {
  method: 'PUT', schoolPath: '/api/rollcall/202/answer_self_registration_rollcall', body: {},
};
const binding: TronClassBoundSession = {
  schoolId: 'pu', revision: 'a'.repeat(32), account: '410000001', userId: 303, userName: null,
  cookies: { session: 'synthetic-session', 'XSRF-TOKEN': 'synthetic%2Dxsrf' }, expiresAt: '2099-12-31T23:59:59.000Z',
};
const json = (value: unknown, status = 200) => new Response(JSON.stringify(value), {
  status, headers: { 'Content-Type': 'application/json; charset=utf-8' },
});
function fixture() {
  const fetch = vi.fn<FetchLike>().mockResolvedValue(json({ rollcalls: [] }));
  return { fetch, request: createTronClassAttendanceTransport({ fetch }) };
}
async function flush() { for (let turn = 0; turn < 8; turn++) await Promise.resolve(); }

beforeEach(() => {
  vi.stubEnv('PU_EDGE_RELAY_URL', '');
  vi.stubEnv('PU_EDGE_RELAY_SECRET', '');
  vi.stubEnv('PU_EDGE_RELAY_ALT_URL', '');
  vi.stubEnv('PU_EDGE_RELAY_ALT_SECRET', '');
  vi.stubEnv('PU_EDGE_RELAY_ALT_HOSTS', '');
});
afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); vi.unstubAllEnvs(); });

describe('fixed school attendance requests', () => {
  it('reads the exact course and date with server-owned school cookies', async () => {
    const f = fixture();
    expect(await f.request(binding, read)).toEqual({ rollcalls: [] });
    expect(f.fetch).toHaveBeenCalledExactlyOnceWith(`${ORIGIN}${schoolPath}`, expect.objectContaining({
      method: 'GET', redirect: 'manual', cache: 'no-store', credentials: 'omit', signal: expect.any(AbortSignal),
    }));
    const options = f.fetch.mock.calls[0][1]!;
    const headers = new Headers(options.headers);
    expect(headers.get('cookie')).toBe('session=synthetic-session; XSRF-TOKEN=synthetic%2Dxsrf');
    expect(headers.get('authorization')).toBeNull();
    expect(headers.get('x-campus-session')).toBeNull();
    expect(headers.get('x-xsrf-token')).toBeNull();
    expect(headers.get('accept-encoding')).toBe('identity');
    expect(options.body).toBeUndefined();
  });

  it.each([number, self])('sends exactly one $schoolPath PUT without automatic retries', async input => {
    const f = fixture();
    f.fetch.mockResolvedValue(json({ accepted: true }));
    expect(await f.request(binding, input)).toEqual({ accepted: true });
    expect(f.fetch).toHaveBeenCalledOnce();
    const [url, init] = f.fetch.mock.calls[0];
    expect(url).toBe(`${ORIGIN}${input.schoolPath}`);
    expect(init?.method).toBe('PUT');
    expect(init?.body).toBe(JSON.stringify(input.body));
    expect(new Headers(init?.headers).get('x-xsrf-token')).toBe('synthetic-xsrf');
    expect(new Headers(init?.headers).get('origin')).toBe(ORIGIN);
  });

  it('accepts an empty 204 acknowledgment without inventing a receipt', async () => {
    const f = fixture();
    f.fetch.mockResolvedValue(new Response(null, { status: 204 }));
    expect(await f.request(binding, self)).toBeNull();
    expect(f.fetch).toHaveBeenCalledOnce();
  });

  it('only reads history belonging to the bound student', async () => {
    const f = fixture();
    const ownPath = '/api/course/101/student/303/rollcalls?page=2&page_size=50';
    await f.request(binding, { method: 'GET', schoolPath: ownPath });
    expect(f.fetch).toHaveBeenCalledWith(`${ORIGIN}${ownPath}`, expect.any(Object));
    f.fetch.mockClear();
    await expect(f.request(binding, { method: 'GET', schoolPath: ownPath.replace('/303/', '/304/') }))
      .rejects.toMatchObject({ code: 'TRONCLASS_INVALID_INPUT' });
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it.each([
    `${ORIGIN}${schoolPath}`, `//other.invalid${schoolPath}`, `${schoolPath}&student_id=304`, `${schoolPath}#fragment`,
    '/api/timetable_rollcalls?course_ids=101,102&rollcall_date=2026-12-11',
    '/api/timetable_rollcalls?rollcall_date=2026-12-11&course_ids=101',
    '/api/timetable_rollcalls?course_ids=01&rollcall_date=2026-12-11',
    '/api/timetable_rollcalls?course_ids=9007199254740992&rollcall_date=2026-12-11',
    '/api/timetable_rollcalls?course_ids=101&rollcall_date=2026-02-30',
    '/api/timetable_rollcalls?course_ids=101&rollcall_date=2026-13-01',
    '/api/course/101/student/303/rollcalls?page=0&page_size=50',
    '/api/course/101/student/303/rollcalls?page=1&page_size=100',
    '/api/course/101/student/303/rollcalls?page=1&page_size=50&student_id=304',
    '/api/profile', '/api/rollcall/202/answer_number_rollcall',
  ])('rejects an unapproved read path before any network request: %s', async invalidPath => {
    const f = fixture();
    await expect(f.request(binding, { method: 'GET', schoolPath: invalidPath })).rejects.toMatchObject({ code: 'TRONCLASS_INVALID_INPUT' });
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it.each([
    { ...number, method: 'POST' },
    { ...number, schoolPath: '/api/rollcall/202/answer_number_rollcall?course_id=101' },
    { ...number, path: number.schoolPath },
    { method: 'GET', path: schoolPath },
    { ...number, body: { numberCode: 1234 } },
    { ...number, body: { numberCode: '123' } },
    { ...number, body: { numberCode: '12345' } },
    { ...number, body: { numberCode: '１２３４' } },
    { ...number, body: { numberCode: '0123', studentId: 304 } },
    { ...number, body: { number_code: '0123' } },
    { ...self, body: { present: true } },
    { ...self, body: [] },
    { ...self, body: undefined },
    { ...read, body: {} },
    { ...number, headers: { Cookie: 'caller-controlled' } },
  ])('rejects an invalid method or body without dispatching %#', async input => {
    const f = fixture();
    await expect(f.request(binding, input as TronClassAttendanceRequest)).rejects.toMatchObject({ code: 'TRONCLASS_INVALID_INPUT' });
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it('rejects expired bindings and invalid cookie headers before dispatch', async () => {
    const f = fixture();
    await expect(f.request({ ...binding, expiresAt: '2000-01-01T00:00:00Z' }, read))
      .rejects.toMatchObject({ code: 'TRONCLASS_RECONNECT_REQUIRED' });
    await expect(f.request({ ...binding, cookies: { session: 'secret\r\ninjected: value' } }, number))
      .rejects.toMatchObject({ code: 'TRONCLASS_ATTENDANCE_UNAVAILABLE' });
    expect(f.fetch).not.toHaveBeenCalled();
  });
});

describe('bounded and sanitized school responses', () => {
  it.each([
    [401, 'TRONCLASS_RECONNECT_REQUIRED', 401],
    [403, 'TRONCLASS_COURSE_ACCESS_DENIED', 403],
    [404, 'TRONCLASS_ATTENDANCE_NOT_FOUND', 404],
    [410, 'TRONCLASS_ATTENDANCE_NOT_FOUND', 404],
    [409, 'TRONCLASS_ATTENDANCE_REJECTED', 409],
    [422, 'TRONCLASS_ATTENDANCE_REJECTED', 409],
    [500, 'TRONCLASS_ATTENDANCE_UNAVAILABLE', 503],
  ] as const)('maps status %s without exposing the school body or retrying', async (status, code, publicStatus) => {
    const f = fixture();
    f.fetch.mockResolvedValue(json({ error: 'private school response', code: '0123' }, status));
    await expect(f.request(binding, number)).rejects.toMatchObject({ code, status: publicStatus, message: code });
    expect(f.fetch).toHaveBeenCalledOnce();
  });

  it.each([301, 302, 303, 307, 308])('refuses %s redirects without following them', async status => {
    const f = fixture();
    const cancel = vi.fn();
    f.fetch.mockResolvedValue(new Response(new ReadableStream({ cancel }), {
      status, headers: { Location: 'https://other.invalid/collect' },
    }));
    await expect(f.request(binding, number)).rejects.toMatchObject({ code: 'TRONCLASS_ATTENDANCE_UNAVAILABLE' });
    expect(f.fetch).toHaveBeenCalledOnce();
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('refuses followed redirects and responses from another origin even with status 200', async () => {
    for (const properties of [{ redirected: true }, { url: 'https://other.invalid/attendance' }]) {
      const f = fixture();
      const response = json({ accepted: true });
      for (const [key, value] of Object.entries(properties)) Object.defineProperty(response, key, { value });
      f.fetch.mockResolvedValue(response);
      await expect(f.request(binding, number)).rejects.toMatchObject({ code: 'TRONCLASS_ATTENDANCE_UNAVAILABLE' });
      expect(f.fetch).toHaveBeenCalledOnce();
    }
  });

  it.each<Record<string, string>>([
    { 'Content-Type': 'text/html' },
    { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip' },
    { 'Content-Type': 'application/json', 'Content-Length': String(1024 * 1024 + 1) },
    { 'Content-Type': 'application/json', 'Content-Length': '-1' },
    { 'Content-Type': 'application/json', 'Content-Length': '2' },
  ])('rejects an unsafe or inconsistent response envelope %#', async headers => {
    const f = fixture();
    f.fetch.mockResolvedValue(new Response('{"rollcalls":[]}', { headers }));
    await expect(f.request(binding, read)).rejects.toMatchObject({ code: 'TRONCLASS_ATTENDANCE_UNAVAILABLE' });
  });

  it('rejects unknown-length bodies above 1 MiB and cancels their reader', async () => {
    const f = fixture();
    const cancel = vi.fn();
    f.fetch.mockResolvedValue(new Response(new ReadableStream({
      start(controller) { controller.enqueue(new Uint8Array(1024 * 1024 + 1)); }, cancel,
    }), { headers: { 'Content-Type': 'application/json' } }));
    await expect(f.request(binding, read)).rejects.toMatchObject({ code: 'TRONCLASS_ATTENDANCE_UNAVAILABLE' });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each([Buffer.from('{broken'), Uint8Array.from([0x22, 0xc3, 0x28, 0x22])])('rejects malformed JSON or UTF-8 %#', async body => {
    const f = fixture();
    f.fetch.mockResolvedValue(new Response(body, { headers: { 'Content-Type': 'application/json' } }));
    await expect(f.request(binding, read)).rejects.toMatchObject({ code: 'TRONCLASS_ATTENDANCE_UNAVAILABLE' });
  });

  it('sanitizes network errors without logging credentials or the entered code', async () => {
    const f = fixture();
    const log = vi.spyOn(console, 'log');
    const info = vi.spyOn(console, 'info');
    const warn = vi.spyOn(console, 'warn');
    const report = vi.spyOn(console, 'error');
    f.fetch.mockRejectedValue(new Error('session=synthetic-session numberCode=0123'));
    await expect(f.request(binding, number)).rejects.toMatchObject({
      code: 'TRONCLASS_ATTENDANCE_UNAVAILABLE', message: 'TRONCLASS_ATTENDANCE_UNAVAILABLE',
    });
    expect(f.fetch).toHaveBeenCalledOnce();
    for (const spy of [log, info, warn, report]) expect(spy).not.toHaveBeenCalled();
  });
});

describe('full request cancellation', () => {
  it('does not send a pre-cancelled PUT', async () => {
    const f = fixture();
    const controller = new AbortController();
    controller.abort();
    await expect(f.request(binding, number, controller.signal)).rejects.toMatchObject({ code: 'TRONCLASS_READ_TIMEOUT' });
    expect(f.fetch).not.toHaveBeenCalled();
  });

  it('returns at 10 seconds even when a fetch ignores its signal', async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.fetch.mockImplementation(() => new Promise(() => {}));
    const rejected = expect(f.request(binding, number)).rejects.toMatchObject({ code: 'TRONCLASS_READ_TIMEOUT' });
    await vi.advanceTimersByTimeAsync(10_000);
    await rejected;
    expect(f.fetch).toHaveBeenCalledOnce();
    expect(f.fetch.mock.calls[0][1]?.signal?.aborted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('bounds a body that never finishes and releases the reader', async () => {
    vi.useFakeTimers();
    const f = fixture();
    const cancel = vi.fn();
    f.fetch.mockResolvedValue(new Response(new ReadableStream({
      start(controller) { controller.enqueue(new TextEncoder().encode('{')); }, cancel,
    }), { headers: { 'Content-Type': 'application/json' } }));
    const rejected = expect(f.request(binding, read)).rejects.toMatchObject({ code: 'TRONCLASS_READ_TIMEOUT' });
    await vi.advanceTimersByTimeAsync(10_000);
    await rejected;
    expect(cancel).toHaveBeenCalledOnce();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('cancels late response bodies after the caller leaves', async () => {
    const f = fixture();
    const controller = new AbortController();
    let resolve!: (response: Response) => void;
    f.fetch.mockImplementation(() => new Promise(done => { resolve = done; }));
    const rejected = expect(f.request(binding, number, controller.signal)).rejects.toMatchObject({ code: 'TRONCLASS_READ_TIMEOUT' });
    await flush();
    controller.abort();
    await rejected;
    const cancel = vi.fn();
    resolve(new Response(new ReadableStream({ cancel }), { headers: { 'Content-Type': 'application/json' } }));
    await flush();
    expect(cancel).toHaveBeenCalledOnce();
    expect(f.fetch).toHaveBeenCalledOnce();
  });

  it('does not disclose a result after the school binding expires during the response', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-11T00:00:00Z'));
    const f = fixture();
    f.fetch.mockImplementation(async () => {
      vi.setSystemTime(new Date('2026-12-11T00:00:02Z'));
      return json({ private: true });
    });
    await expect(f.request({ ...binding, expiresAt: '2026-12-11T00:00:01Z' }, read))
      .rejects.toMatchObject({ code: 'TRONCLASS_RECONNECT_REQUIRED' });
  });
});

function socket(status = 200, headers: IncomingHttpHeaders = { 'content-type': 'application/json' }) {
  let callback: ((response: IncomingMessage) => void) | undefined;
  const request = Object.assign(new EventEmitter(), { write: vi.fn(), end: vi.fn(), destroy: vi.fn() });
  const upstream = Object.assign(new EventEmitter(), { statusCode: status, headers });
  const start = vi.spyOn(https, 'request').mockImplementation(((_options: unknown, handler: unknown) => {
    callback = handler as (response: IncomingMessage) => void;
    return request as unknown as ClientRequest;
  }) as typeof https.request);
  return { request, upstream, start, sendHeaders() { expect(callback).toBeTypeOf('function'); callback!(upstream as IncomingMessage); } };
}

describe('production direct socket bounds', () => {
  it('sends one bounded IPv4 PUT to the fixed school host', async () => {
    const f = socket();
    const pending = createTronClassAttendanceTransport()(binding, number);
    await flush();
    f.sendHeaders();
    f.upstream.emit('data', Buffer.from('{"accepted":true}'));
    f.upstream.emit('end');
    expect(await pending).toEqual({ accepted: true });
    expect(f.start).toHaveBeenCalledOnce();
    expect(f.start).toHaveBeenCalledWith(expect.objectContaining({ hostname: 'tronclass.pu.edu.tw', family: 4,
      method: 'PUT', path: number.schoolPath, headers: expect.objectContaining({ 'content-length': '21' }),
    }), expect.any(Function));
    expect(f.request.write).toHaveBeenCalledExactlyOnceWith('{"numberCode":"0123"}');
    expect(f.request.end).toHaveBeenCalledOnce();
  });

  it('rejects declared oversize at headers and destroys the socket', async () => {
    const f = socket(200, { 'content-type': 'application/json', 'content-length': String(1024 * 1024 + 1) });
    const rejected = expect(createTronClassAttendanceTransport()(binding, read))
      .rejects.toMatchObject({ code: 'TRONCLASS_ATTENDANCE_UNAVAILABLE' });
    await flush();
    f.sendHeaders();
    await rejected;
    expect(f.request.destroy).toHaveBeenCalledOnce();
  });

  it('stops buffering unknown-length data at 1 MiB', async () => {
    const f = socket();
    const rejected = expect(createTronClassAttendanceTransport()(binding, read))
      .rejects.toMatchObject({ code: 'TRONCLASS_ATTENDANCE_UNAVAILABLE' });
    await flush();
    f.sendHeaders();
    f.upstream.emit('data', Buffer.alloc(1024 * 1024));
    f.upstream.emit('data', Buffer.alloc(1));
    f.upstream.emit('end');
    await rejected;
    expect(f.request.destroy).toHaveBeenCalledOnce();
  });

  it('destroys a socket cancelled before headers, without retrying the PUT', async () => {
    const f = socket();
    const controller = new AbortController();
    const rejected = expect(createTronClassAttendanceTransport()(binding, number, controller.signal))
      .rejects.toMatchObject({ code: 'TRONCLASS_READ_TIMEOUT' });
    await flush();
    controller.abort();
    await rejected;
    expect(f.request.destroy).toHaveBeenCalledOnce();
    expect(f.start).toHaveBeenCalledOnce();
    expect(f.request.write).toHaveBeenCalledOnce();
  });

  it('does not buffer or follow a redirect response', async () => {
    const f = socket(307, { location: 'https://other.invalid/collect' });
    const rejected = expect(createTronClassAttendanceTransport()(binding, number))
      .rejects.toMatchObject({ code: 'TRONCLASS_ATTENDANCE_UNAVAILABLE' });
    await flush();
    f.sendHeaders();
    await rejected;
    expect(f.upstream.listenerCount('data')).toBe(0);
    expect(f.request.destroy).toHaveBeenCalledOnce();
    expect(f.start).toHaveBeenCalledOnce();
  });
});

describe('configured campus relay', () => {
  it.each([false, true])('accepts only the configured relay response and preserves one PUT (alternate: %s)', async alternate => {
    const primary = 'https://primary-relay.invalid/campus';
    const secondary = 'https://alternate-relay.invalid/campus';
    vi.stubEnv('PU_EDGE_RELAY_URL', primary);
    vi.stubEnv('PU_EDGE_RELAY_SECRET', 'synthetic-relay-secret');
    if (alternate) {
      vi.stubEnv('PU_EDGE_RELAY_ALT_URL', secondary);
      vi.stubEnv('PU_EDGE_RELAY_ALT_SECRET', 'synthetic-alternate-secret');
      vi.stubEnv('PU_EDGE_RELAY_ALT_HOSTS', 'tronclass.pu.edu.tw');
    }
    const target = alternate ? secondary : primary;
    const response = json({ accepted: true });
    Object.defineProperty(response, 'url', { value: target });
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(response);
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});
    expect(await createTronClassAttendanceTransport()(binding, number)).toEqual({ accepted: true });
    expect(fetch).toHaveBeenCalledExactlyOnceWith(target, expect.objectContaining({ method: 'PUT', redirect: 'manual' }));
    const options = fetch.mock.calls[0][1]!;
    expect(new Headers(options.headers).get(RELAY_TARGET_HEADER)).toBe(`${ORIGIN}${number.schoolPath}`);
    expect(new TextDecoder().decode(options.body as ArrayBuffer)).toBe('{"numberCode":"0123"}');
    const logged = JSON.stringify(log.mock.calls);
    expect(logged).not.toContain('0123');
    expect(logged).not.toContain('synthetic-session');
    expect(logged).not.toContain('synthetic-relay-secret');
  });
});
