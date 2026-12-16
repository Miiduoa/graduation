// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import { createMemoryNonceStore, handleRelayRequest } from './index';
import {
  RELAY_COLO_HEADER,
  RELAY_NONCE_HEADER,
  RELAY_SIGN_HEADER,
  RELAY_TARGET_HEADER,
  RELAY_TS_HEADER,
  sha256Hex,
  signRelayRequest,
} from './protocol';

const RELAY_URL = 'https://pu-edge-relay.example.workers.dev';
const SECRET = 'unit-test-secret';
const FIXED_NONCE = '0123456789abcdef0123456789abcdef';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function signedRelayRequest(
  target: string,
  init: RequestInit = {},
  nowMs = Date.now(),
  nonce = FIXED_NONCE,
) {
  const method = String(init.method || 'GET').toUpperCase();
  const timestamp = String(Math.floor(nowMs / 1000));
  const headers = new Headers(init.headers);
  const bodyText = typeof init.body === 'string' ? init.body : '';
  const bodySha256 = await sha256Hex(new TextEncoder().encode(bodyText));
  const signature = await signRelayRequest(SECRET, {
    timestamp,
    nonce,
    method,
    target,
    bodySha256,
    cookie: headers.get('cookie') ?? '',
    contentType: headers.get('content-type') ?? '',
  });
  headers.set(RELAY_TS_HEADER, timestamp);
  headers.set(RELAY_NONCE_HEADER, nonce);
  headers.set(RELAY_SIGN_HEADER, signature);
  headers.set(RELAY_TARGET_HEADER, target);
  return new Request(RELAY_URL, { ...init, method, headers });
}

function requestWithPlacement(request: Request, placement: string): Request {
  const headers = new Headers(request.headers);
  headers.set('cf-placement', placement);
  return new Request(request, { headers });
}

it.each(['alcat.pu.edu.tw', 'MYPU.PU.EDU.TW.'])('blocks signed requests to paused E-campus host %s before forwarding', async (host) => {
  const request = await signedRelayRequest(`https://${host}/`, { method: 'POST', body: 'test' });
  const upstream = vi.fn(async () => new Response('unexpected upstream'));
  vi.stubGlobal('fetch', upstream);
  const response = await handleRelayRequest(request, {
    RELAY_SECRET: SECRET, ALLOWED_HOSTS: '*.pu.edu.tw',
  }, Date.now(), createMemoryNonceStore());
  expect(response.status).toBe(404);
  expect(upstream).not.toHaveBeenCalled();
});

it.each([
  ['GET', '/'],
  ['GET', '/stu_query/query_index.html'],
  ['GET', '/index_menu.php'],
  ['POST', '/index_check.php'],
  ['GET', '/stu_query/query_course.html'],
])('forwards the signed timetable capability %s %s without following redirects', async (method, path) => {
  const target = `https://alcat.pu.edu.tw${path}`;
  const body = 'uid=1110700321&upassword=fixture&en_flag=zh';
  const upstream = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => new Response('school', {
    status: method === 'POST' ? 302 : 200,
    headers: { Location: 'https://mypu.pu.edu.tw/score_query/score_all.php' },
  }));
  vi.stubGlobal('fetch', upstream);
  const request = await signedRelayRequest(target, {
    method,
    headers: { Cookie: 'SID=timetable', 'Content-Type': 'application/x-www-form-urlencoded' },
    ...(method === 'POST' ? { body } : {}),
  });
  const response = await handleRelayRequest(request, { RELAY_SECRET: SECRET }, Date.now(), createMemoryNonceStore());
  expect(response.status).toBe(method === 'POST' ? 302 : 200);
  expect(upstream).toHaveBeenCalledTimes(1);
  const [url, init] = upstream.mock.calls[0]!;
  expect(url).toBe(target);
  expect(init?.method).toBe(method);
  expect(init?.redirect).toBe('manual');
  expect(new Headers(init?.headers).get('cookie')).toBe('SID=timetable');
  if (method === 'POST') expect(new TextDecoder().decode(init?.body as ArrayBuffer)).toBe(body);
  expect(response.headers.get('location')).toBe('https://mypu.pu.edu.tw/score_query/score_all.php');
});

it.each([
  ['GET', 'https://alcat.pu.edu.tw/index_ToNewPlt.php'],
  ['POST', 'https://alcat.pu.edu.tw/stu_query/query_course.html'],
  ['HEAD', 'https://alcat.pu.edu.tw/stu_query/query_course.html'],
  ['GET', 'https://alcat.pu.edu.tw/index_check.php'],
  ['POST', 'https://alcat.pu.edu.tw/index_menu.php'],
  ['GET', 'https://alcat.pu.edu.tw/index_menu.php?notice=all'],
  ['GET', 'https://alcat.pu.edu.tw/stu_query/query_course.html?semester=1151'],
  ['GET', 'https://alcat.pu.edu.tw/stu_query/query_course.html/extra'],
  ['GET', 'http://alcat.pu.edu.tw/stu_query/query_course.html'],
])('keeps non-capability E-campus requests blocked: %s %s', async (method, target) => {
  const upstream = vi.fn(async () => new Response('should-not-run'));
  vi.stubGlobal('fetch', upstream);
  const response = await handleRelayRequest(await signedRelayRequest(target, { method }), {
    RELAY_SECRET: SECRET,
  }, Date.now(), createMemoryNonceStore());
  expect(response.status).toBe(404);
  expect(upstream).not.toHaveBeenCalled();
});

it('still verifies the timetable signature and prevents replay', async () => {
  const upstream = vi.fn(async () => new Response('school'));
  vi.stubGlobal('fetch', upstream);
  const store = createMemoryNonceStore();
  const request = await signedRelayRequest('https://alcat.pu.edu.tw/stu_query/query_course.html', {
    headers: { Cookie: 'SID=signed' },
  });
  const tamperedHeaders = new Headers(request.headers);
  tamperedHeaders.set('cookie', 'SID=changed');
  const tampered = await handleRelayRequest(new Request(request.clone(), { headers: tamperedHeaders }), {
    RELAY_SECRET: SECRET,
  }, Date.now(), store);
  const first = await handleRelayRequest(request.clone(), { RELAY_SECRET: SECRET }, Date.now(), store);
  const replay = await handleRelayRequest(request, { RELAY_SECRET: SECRET }, Date.now(), store);
  expect(tampered.status).toBe(404);
  expect(first.status).toBe(200);
  expect(replay.status).toBe(404);
  expect(upstream).toHaveBeenCalledTimes(1);
});

it.each([
  ['GET', 'https://alcat.pu.edu.tw/index_chkLogin.php?link=index_ToNewPlt.php?sysID=score_query'],
  ['GET', 'https://alcat.pu.edu.tw/index_ToNewPlt.php?sysID=score_query'],
  ['POST', 'https://mypu.pu.edu.tw/index_redirect_mypu.php'],
  ['GET', 'https://mypu.pu.edu.tw/Framework/Academic/grade_review/'],
  ['GET', 'https://mypu.pu.edu.tw/Framework/Academic/grade_review/grade/tab/1?stno=410000111&year=113'],
  ['GET', 'https://mypu.pu.edu.tw/Framework/Academic/grade_review/grade/tab/4?stno=410000111&year=113'],
])('forwards the narrow official audit capability: %s %s', async (method, target) => {
  const upstream = vi.fn(async (_url: string, _init?: RequestInit) => {
    void _url; void _init;
    return new Response('school report', { status: 200 });
  });
  vi.stubGlobal('fetch', upstream);
  const request = await signedRelayRequest(target, { method, headers: {
    Cookie: 'MYPU=synthetic', 'X-Requested-With': 'XMLHttpRequest', 'X-Grade-Identity': 'synthetic-identity',
    ...(method === 'POST' ? { 'Content-Type': 'application/x-www-form-urlencoded' } : {}),
  }, ...(method === 'POST' ? { body: 'synthetic=sso' } : {}) });
  const response = await handleRelayRequest(request, { RELAY_SECRET: SECRET }, Date.now(), createMemoryNonceStore());
  expect(response.status).toBe(200);
  expect(upstream).toHaveBeenCalledTimes(1);
  const [, init] = upstream.mock.calls[0]!;
  expect(init?.redirect).toBe('manual');
  expect(new Headers(init?.headers).get('x-grade-identity')).toBe('synthetic-identity');
});

it.each([
  ['POST', 'https://mypu.pu.edu.tw/Framework/Academic/grade_review/grade/review'],
  ['GET', 'https://mypu.pu.edu.tw/Framework/Academic/grade_review/grade/students'],
  ['GET', 'https://mypu.pu.edu.tw/Framework/Academic/grade_review/get-token'],
  ['POST', 'https://mypu.pu.edu.tw/Framework/Academic/grade_review/grade/tab/1?stno=410000111&year=113'],
  ['GET', 'https://mypu.pu.edu.tw/Framework/Academic/grade_review/grade/tab/1?stno=410000111&year=113&role=staff'],
  ['GET', 'https://mypu.pu.edu.tw/Framework/Academic/grade_review/grade/tab/1?stno=410000111&stno=499999999'],
  ['GET', 'https://mypu.pu.edu.tw/Framework/Academic/grade_review/grade/tab/7?stno=410000111&year=113'],
  ['GET', 'https://alcat.pu.edu.tw/index_ToNewPlt.php?sysID=unrelated'],
])('keeps grade writes and unrelated school reads blocked: %s %s', async (method, target) => {
  const upstream = vi.fn(async () => new Response('must not forward'));
  vi.stubGlobal('fetch', upstream);
  const response = await handleRelayRequest(await signedRelayRequest(target, { method }),
    { RELAY_SECRET: SECRET }, Date.now(), createMemoryNonceStore());
  expect(response.status).toBe(404);
  expect(upstream).not.toHaveBeenCalled();
});

it('forwards the signed historical grades page without following redirects', async () => {
  const target = 'https://mypu.pu.edu.tw/score_query/score_all.php';
  const upstream = vi.fn(async (_url: string, _init?: RequestInit) => {
    void _url; void _init;
    return new Response('grades', { status: 200 });
  });
  vi.stubGlobal('fetch', upstream);
  const request = await signedRelayRequest(target, { headers: { Cookie: 'PHPSESSID=synthetic-mypu' } });
  const response = await handleRelayRequest(request, { RELAY_SECRET: SECRET }, Date.now(), createMemoryNonceStore());
  expect(response.status).toBe(200);
  expect(upstream).toHaveBeenCalledTimes(1);
  expect(upstream.mock.calls[0]?.[0]).toBe(target);
  expect(upstream.mock.calls[0]?.[1]?.redirect).toBe('manual');
});

it.each([
  ['POST', 'https://mypu.pu.edu.tw/score_query/score_all.php'],
  ['HEAD', 'https://mypu.pu.edu.tw/score_query/score_all.php'],
  ['GET', 'https://mypu.pu.edu.tw/score_query/score_all.php?year=113'],
  ['GET', 'https://mypu.pu.edu.tw/score_query/score_detail.php'],
  ['GET', 'https://mypu.pu.edu.tw/score_query/'],
  ['GET', 'https://mypu.pu.edu.tw/index_redirect_mypu.php'],
  ['GET', 'https://alcat.pu.edu.tw/score_query/score_all.php'],
])('keeps other historical grade paths blocked: %s %s', async (method, target) => {
  const upstream = vi.fn(async () => new Response('must not forward'));
  vi.stubGlobal('fetch', upstream);
  const response = await handleRelayRequest(await signedRelayRequest(target, { method }),
    { RELAY_SECRET: SECRET }, Date.now(), createMemoryNonceStore());
  expect(response.status).toBe(404);
  expect(upstream).not.toHaveBeenCalled();
});

it('returns 404 without a valid signature', async () => {
  const upstream = vi.fn(async () => new Response('should-not-run'));
  vi.stubGlobal('fetch', upstream);
  const response = await handleRelayRequest(
    new Request(RELAY_URL, { method: 'GET' }),
    { RELAY_SECRET: SECRET },
    Date.now(),
    createMemoryNonceStore(),
  );
  expect(response.status).toBe(404);
  expect(upstream).not.toHaveBeenCalled();
});

it('rejects hosts outside the allowlist with 404', async () => {
  const upstream = vi.fn(async () => new Response('should-not-run'));
  vi.stubGlobal('fetch', upstream);
  const request = await signedRelayRequest('https://evil.example/steal');
  const response = await handleRelayRequest(request, { RELAY_SECRET: SECRET }, Date.now(), createMemoryNonceStore());
  expect(response.status).toBe(404);
  expect(upstream).not.toHaveBeenCalled();
});

it('rejects stale timestamps', async () => {
  const upstream = vi.fn(async () => new Response('should-not-run'));
  vi.stubGlobal('fetch', upstream);
  const request = await signedRelayRequest(
    'https://relay-test.pu.edu.tw/',
    { method: 'GET' },
    Date.parse('2020-01-01T00:00:00Z'),
  );
  const response = await handleRelayRequest(request, { RELAY_SECRET: SECRET }, Date.now(), createMemoryNonceStore());
  expect(response.status).toBe(404);
  expect(upstream).not.toHaveBeenCalled();
});

it('returns 404 when the body is changed after signing', async () => {
  const upstream = vi.fn(async () => new Response('should-not-run'));
  vi.stubGlobal('fetch', upstream);
  const signed = await signedRelayRequest('https://relay-test.pu.edu.tw/index_check.php', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'uid=1110700321&upassword=secret',
  });
  const tampered = new Request(signed, { body: 'uid=1110700321&upassword=changed' });
  const response = await handleRelayRequest(tampered, { RELAY_SECRET: SECRET }, Date.now(), createMemoryNonceStore());
  expect(response.status).toBe(404);
  expect(upstream).not.toHaveBeenCalled();
});

it('returns 404 when the Cookie header is changed after signing', async () => {
  const upstream = vi.fn(async () => new Response('should-not-run'));
  vi.stubGlobal('fetch', upstream);
  const signed = await signedRelayRequest('https://relay-test.pu.edu.tw/score_query/score_all.php', {
    method: 'GET',
    headers: { Cookie: 'PHPSESSID=mypu' },
  });
  const headers = new Headers(signed.headers);
  headers.set('Cookie', 'PHPSESSID=stolen');
  const tampered = new Request(signed, { headers });
  const response = await handleRelayRequest(tampered, { RELAY_SECRET: SECRET }, Date.now(), createMemoryNonceStore());
  expect(response.status).toBe(404);
  expect(upstream).not.toHaveBeenCalled();
});

it('returns 404 when the same nonce is replayed inside the window', async () => {
  const upstream = vi.fn(async () => new Response('ok'));
  vi.stubGlobal('fetch', upstream);
  const store = createMemoryNonceStore();
  const first = await signedRelayRequest('https://relay-test.pu.edu.tw/', { method: 'GET' }, Date.now(), FIXED_NONCE);
  const second = await signedRelayRequest('https://relay-test.pu.edu.tw/', { method: 'GET' }, Date.now(), FIXED_NONCE);
  expect((await handleRelayRequest(first, { RELAY_SECRET: SECRET }, Date.now(), store)).status).toBe(200);
  expect((await handleRelayRequest(second, { RELAY_SECRET: SECRET }, Date.now(), store)).status).toBe(404);
  expect(upstream).toHaveBeenCalledTimes(1);
});

it('forwards method, cookies, body, multiple Set-Cookie, Location, and execution placement', async () => {
  const logs: string[] = [];
  const log = vi.spyOn(console, 'log').mockImplementation((message) => {
    logs.push(String(message));
  });
  const upstream = vi.fn(async (url: string, init?: RequestInit) => {
    expect(url).toBe('https://identity.pu.edu.tw/auth/login');
    expect(init?.method).toBe('POST');
    expect(init?.redirect).toBe('manual');
    const headers = new Headers(init?.headers);
    expect(headers.get('cookie')).toBe('SESSION=from-client');
    expect(headers.get(RELAY_SIGN_HEADER)).toBeNull();
    expect(headers.get(RELAY_TARGET_HEADER)).toBeNull();
    expect(headers.get(RELAY_NONCE_HEADER)).toBeNull();
    const out = new Headers();
    out.append('Set-Cookie', 'a=1; Path=/; HttpOnly');
    out.append('Set-Cookie', 'b=2; Path=/');
    out.set('Location', 'https://tronclass.pu.edu.tw/user/index');
    return new Response(null, { status: 302, headers: out });
  });
  vi.stubGlobal('fetch', upstream);
  const request = requestWithPlacement(
    await signedRelayRequest('https://identity.pu.edu.tw/auth/login', {
      method: 'POST',
      headers: { Cookie: 'SESSION=from-client', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'username=s1110700321&password=secret',
    }),
    'remote-TPE',
  );
  const response = await handleRelayRequest(request, { RELAY_SECRET: SECRET }, Date.now(), createMemoryNonceStore());
  expect(response.status).toBe(302);
  expect(response.headers.get('location')).toBe('https://tronclass.pu.edu.tw/user/index');
  expect(response.headers.getSetCookie()).toEqual(['a=1; Path=/; HttpOnly', 'b=2; Path=/']);
  expect(response.headers.get(RELAY_COLO_HEADER)).toBe('remote-TPE');
  expect(upstream).toHaveBeenCalledTimes(1);
  expect(logs.join('\n')).not.toMatch(/password|SESSION=from-client|username=/i);
  const payload = JSON.parse(logs[0] || '{}') as Record<string, unknown>;
  expect(payload).toMatchObject({
    msg: 'pu_edge_relay',
    host: 'identity.pu.edu.tw',
    path: '/auth/login',
    status: 302,
    colo: 'remote-TPE',
  });
  expect(payload).not.toHaveProperty('placement_miss');
  expect(payload).not.toHaveProperty('search');
  log.mockRestore();
});

it('marks placement_miss when execution is not near Taiwan', async () => {
  const logs: string[] = [];
  const log = vi.spyOn(console, 'log').mockImplementation((message) => {
    logs.push(String(message));
  });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('ok')));
  const request = requestWithPlacement(
    await signedRelayRequest('https://relay-test.pu.edu.tw/student/12345678/detail/98765432?next=13579', { method: 'GET' }, Date.now(), 'fedcba9876543210fedcba9876543210'),
    'remote-NRT',
  );
  const response = await handleRelayRequest(request, { RELAY_SECRET: SECRET }, Date.now(), createMemoryNonceStore());
  expect(response.status).toBe(200);
  expect(response.headers.get(RELAY_COLO_HEADER)).toBe('remote-NRT');
  expect(JSON.parse(logs[0] || '{}')).toMatchObject({
    path: '/student/:id/detail/:id',
    colo: 'remote-NRT',
    placement_miss: true,
  });
  log.mockRestore();
});

it('does not log attachment keys or file identifiers from private download paths', async () => {
  const logs: string[] = [];
  const log = vi.spyOn(console, 'log').mockImplementation((message) => {
    logs.push(String(message));
  });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('ok')));
  const fileId = '0123456789abcdef0123456789abcdef01234567';
  const targets = [
    'https://relay-test.pu.edu.tw/api/uploads/legacykey/blob',
    `https://relay-test.pu.edu.tw/files/${fileId}/notes.pdf?Signature=secret`,
    'https://relay-test.pu.edu.tw/files/abc123def456/report2024.pdf',
  ];
  for (const [index, target] of targets.entries()) {
    const request = await signedRelayRequest(target, { method: 'GET' }, Date.now(), `${String(index).padStart(2, '0')}cba9876543210fedcba98765432100`);
    await handleRelayRequest(request, { RELAY_SECRET: SECRET }, Date.now(), createMemoryNonceStore());
  }
  expect(logs.map(line => (JSON.parse(line) as { path: string }).path)).toEqual([
    '/api/uploads/:id/blob',
    '/files/:id/notes.pdf',
    '/files/:id/:id',
  ]);
  expect(logs.join('\n')).not.toMatch(/0123456789abcdef|Signature|abc123def456|report2024|legacykey/);
  log.mockRestore();
});

it('accepts nested pu.edu.tw hosts and keeps redirect manual', async () => {
  const upstream = vi.fn<typeof fetch>(async () => new Response('html', { status: 200 }));
  vi.stubGlobal('fetch', upstream);
  const request = await signedRelayRequest('https://webpacx.lib.pu.edu.tw/search');
  const response = await handleRelayRequest(request, { RELAY_SECRET: SECRET }, Date.now(), createMemoryNonceStore());
  expect(response.status).toBe(200);
  expect(await response.text()).toBe('html');
  expect(upstream.mock.calls[0]?.[1]?.redirect).toBe('manual');
});

it('normalizes trailing-dot FQDN targets before forwarding', async () => {
  const upstream = vi.fn(async (url: string) => {
    expect(url).toBe('https://relay-test.pu.edu.tw/index_check.php');
    return new Response('ok');
  });
  vi.stubGlobal('fetch', upstream);
  const request = await signedRelayRequest('https://relay-test.pu.edu.tw./index_check.php');
  const response = await handleRelayRequest(request, { RELAY_SECRET: SECRET }, Date.now(), createMemoryNonceStore());
  expect(response.status).toBe(200);
});
