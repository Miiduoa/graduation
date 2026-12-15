// @vitest-environment node
import { afterEach, expect, it, vi } from 'vitest';
import {
  createMemoryNonceStore,
  handleSupabaseRelayRequest,
  resetSupabaseRelaySecretCache,
} from './index';
import {
  RELAY_COLO_HEADER,
  RELAY_NONCE_HEADER,
  RELAY_SIGN_HEADER,
  RELAY_TARGET_HEADER,
  RELAY_TS_HEADER,
  sha256Hex,
  signRelayRequest,
} from '../edge-relay/src/protocol';

const RELAY_URL = 'https://alt-relay.example.supabase.co/functions/v1/pu-edge-relay';
const SECRET = 'unit-test-secret';
const FIXED_NONCE = '0123456789abcdef0123456789abcdef';

afterEach(() => {
  vi.restoreAllMocks();
  resetSupabaseRelaySecretCache();
});

it('forwards only the signed read-only official credit audit path with the school identity header', async () => {
  const target = 'https://mypu.pu.edu.tw/Framework/Academic/grade_review/grade/tab/3?stno=410000111&year=113';
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response('{"success":true}', {
    headers: { 'Content-Type': 'application/json' },
  }));
  const response = await handleSupabaseRelayRequest(await signedRelayRequest(target, { headers: {
    Cookie: 'MYPU=synthetic', 'X-Requested-With': 'XMLHttpRequest', 'X-Grade-Identity': 'synthetic-identity',
  } }), { secret: SECRET, fetch, nonceStore: createMemoryNonceStore() });
  expect(response.status).toBe(200);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0]?.[0]).toBe(target);
  expect(fetch.mock.calls[0]?.[1]?.redirect).toBe('manual');
  expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).get('x-grade-identity')).toBe('synthetic-identity');
});

it.each([
  ['POST', 'https://mypu.pu.edu.tw/Framework/Academic/grade_review/grade/review'],
  ['GET', 'https://mypu.pu.edu.tw/Framework/Academic/grade_review/grade/students'],
  ['GET', 'https://mypu.pu.edu.tw/Framework/Academic/grade_review/grade/tab/3?stno=410000111&year=113&scope=all'],
])('rejects school review writes and expanded audit scope: %s %s', async (method, target) => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  const response = await handleSupabaseRelayRequest(await signedRelayRequest(target, { method }), {
    secret: SECRET, fetch, nonceStore: createMemoryNonceStore(),
  });
  expect(response.status).toBe(404);
  expect(fetch).not.toHaveBeenCalled();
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

it.each(['alcat.pu.edu.tw', 'MYPU.PU.EDU.TW.'])('blocks signed requests to paused E-campus host %s before forwarding', async (host) => {
  const request = await signedRelayRequest(`https://${host}/`, { method: 'POST', body: 'test' });
  const upstream = vi.fn(async () => new Response('unexpected upstream'));
  const loadSecret = vi.fn(async () => SECRET);
  const response = await handleSupabaseRelayRequest(request, {
    allowedHosts: '*.pu.edu.tw', fetch: upstream, loadSecret, nonceStore: createMemoryNonceStore(),
  });
  expect(loadSecret).not.toHaveBeenCalled();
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
  const request = await signedRelayRequest(target, {
    method,
    headers: { Cookie: 'SID=timetable', 'Content-Type': 'application/x-www-form-urlencoded' },
    ...(method === 'POST' ? { body } : {}),
  });
  const response = await handleSupabaseRelayRequest(request, {
    secret: SECRET, fetch: upstream as unknown as typeof fetch, nonceStore: createMemoryNonceStore(),
  });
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
  const loadSecret = vi.fn(async () => SECRET);
  const response = await handleSupabaseRelayRequest(await signedRelayRequest(target, { method }), {
    fetch: upstream, loadSecret, nonceStore: createMemoryNonceStore(),
  });
  expect(response.status).toBe(404);
  expect(loadSecret).not.toHaveBeenCalled();
  expect(upstream).not.toHaveBeenCalled();
});

it('still verifies the timetable signature and prevents replay', async () => {
  const upstream = vi.fn(async () => new Response('school'));
  const options = { secret: SECRET, fetch: upstream, nonceStore: createMemoryNonceStore() };
  const request = await signedRelayRequest('https://alcat.pu.edu.tw/stu_query/query_course.html', {
    headers: { Cookie: 'SID=signed' },
  });
  const tamperedHeaders = new Headers(request.headers);
  tamperedHeaders.set('cookie', 'SID=changed');
  const tampered = await handleSupabaseRelayRequest(new Request(request.clone(), { headers: tamperedHeaders }), options);
  const first = await handleSupabaseRelayRequest(request.clone(), options);
  const replay = await handleSupabaseRelayRequest(request, options);
  expect(tampered.status).toBe(404);
  expect(first.status).toBe(200);
  expect(replay.status).toBe(404);
  expect(upstream).toHaveBeenCalledTimes(1);
});

it.each([undefined, '', '   ', ',', ' , ', ',,,'])('keeps the fallback host allowlist narrow when ALLOWED_HOSTS is %j', async (allowedHosts) => {
  const upstream = vi.fn(async () => new Response('should-not-run'));
  const loadSecret = vi.fn(async () => SECRET);
  const request = await signedRelayRequest('https://tronclass.pu.edu.tw/api/profile');
  const response = await handleSupabaseRelayRequest(request, {
    allowedHosts, fetch: upstream, loadSecret, nonceStore: createMemoryNonceStore(),
  });
  expect(response.status).toBe(404);
  expect(loadSecret).not.toHaveBeenCalled();
  expect(upstream).not.toHaveBeenCalled();
});

it('preserves upstream Authorization only when its host is explicitly allowed', async () => {
  const upstream = vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(async () => new Response('school'));
  const request = await signedRelayRequest('https://tronclass.pu.edu.tw/api/profile', {
    headers: { Authorization: 'Bearer school-fixture' },
  });
  const response = await handleSupabaseRelayRequest(request, {
    allowedHosts: 'tronclass.pu.edu.tw', secret: SECRET,
    fetch: upstream as unknown as typeof fetch, nonceStore: createMemoryNonceStore(),
  });
  expect(response.status).toBe(200);
  expect(upstream).toHaveBeenCalledTimes(1);
  expect(new Headers(upstream.mock.calls[0]?.[1]?.headers).get('authorization')).toBe('Bearer school-fixture');
});

it('returns 404 without a valid HMAC signature and does not require a JWT', async () => {
  const upstream = vi.fn(async () => new Response('should-not-run'));
  const response = await handleSupabaseRelayRequest(new Request(RELAY_URL, { method: 'GET' }), {
    secret: SECRET,
    fetch: upstream as unknown as typeof fetch,
    nonceStore: createMemoryNonceStore(),
  });
  expect(response.status).toBe(404);
  expect(upstream).not.toHaveBeenCalled();
});

it('forwards a signed campus request without an Authorization JWT', async () => {
  const logs: string[] = [];
  const log = vi.spyOn(console, 'log').mockImplementation((message) => logs.push(String(message)));
  const upstream = vi.fn(async (url: string, init?: RequestInit) => {
    expect(url).toBe('https://relay-test.pu.edu.tw/index_check.php');
    expect(init?.method).toBe('POST');
    expect(init?.redirect).toBe('manual');
    const headers = new Headers(init?.headers);
    expect(headers.get('cookie')).toBe('SID=abc');
    expect(headers.get(RELAY_SIGN_HEADER)).toBeNull();
    expect(headers.get('authorization')).toBeNull();
    const out = new Headers();
    out.append('Set-Cookie', 'a=1; Path=/');
    out.append('Set-Cookie', 'b=2; Path=/');
    return new Response('ok', { status: 200, headers: out });
  });
  const request = await signedRelayRequest('https://relay-test.pu.edu.tw/index_check.php', {
    method: 'POST',
    headers: { Cookie: 'SID=abc', 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'uid=1110700321&upassword=secret',
  });
  const response = await handleSupabaseRelayRequest(request, {
    secret: SECRET,
    allowedHosts: 'relay-test.pu.edu.tw',
    fetch: upstream as unknown as typeof fetch,
    nonceStore: createMemoryNonceStore(),
    region: 'ap-northeast-1',
  });
  expect(response.status).toBe(200);
  expect(await response.text()).toBe('ok');
  expect(response.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/']);
  expect(response.headers.get(RELAY_COLO_HEADER)).toBe('supabase-ap-northeast-1');
  expect(logs.join('\n')).not.toMatch(/password|SID=abc|unit-test-secret/i);
  expect(JSON.parse(logs[0] || '{}')).toMatchObject({
    msg: 'pu_edge_relay',
    host: 'relay-test.pu.edu.tw',
    path: '/index_check.php',
    status: 200,
    colo: 'supabase-ap-northeast-1',
  });
  log.mockRestore();
});

it('loads the HMAC secret from Vault RPC and caches it', async () => {
  const vault = vi.fn(async (url: string) => {
    if (String(url).endsWith('/rest/v1/rpc/pu_edge_relay_secret')) {
      return new Response(JSON.stringify(SECRET), {
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return new Response('ok');
  });
  const first = await handleSupabaseRelayRequest(
    await signedRelayRequest('https://relay-test.pu.edu.tw/score_query/score_all.php'),
    {
      allowedHosts: 'relay-test.pu.edu.tw',
      fetch: vault as unknown as typeof fetch,
      nonceStore: createMemoryNonceStore(),
      supabaseUrl: 'https://example.supabase.co',
      serviceRoleKey: 'service-role-test-key',
    },
  );
  expect(first.status).toBe(200);
  expect(vault.mock.calls[0]?.[0]).toBe('https://example.supabase.co/rest/v1/rpc/pu_edge_relay_secret');
  const second = await handleSupabaseRelayRequest(
    await signedRelayRequest(
      'https://relay-test.pu.edu.tw/score_query/score_all.php',
      {},
      Date.now(),
      'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
    ),
    {
      allowedHosts: 'relay-test.pu.edu.tw',
      fetch: vault as unknown as typeof fetch,
      nonceStore: createMemoryNonceStore(),
      supabaseUrl: 'https://example.supabase.co',
      serviceRoleKey: 'service-role-test-key',
    },
  );
  expect(second.status).toBe(200);
  const vaultCalls = vault.mock.calls.filter((call) =>
    String(call[0]).includes('/rpc/pu_edge_relay_secret'),
  );
  expect(vaultCalls).toHaveLength(1);
});

it('rejects hosts outside the allowlist and replayed nonces', async () => {
  const upstream = vi.fn(async () => new Response('ok'));
  const store = createMemoryNonceStore();
  const blocked = await handleSupabaseRelayRequest(
    await signedRelayRequest('https://evil.example/steal'),
    { secret: SECRET, fetch: upstream as unknown as typeof fetch, nonceStore: store },
  );
  expect(blocked.status).toBe(404);

  const first = await handleSupabaseRelayRequest(
    await signedRelayRequest('https://relay-test.pu.edu.tw/'),
    { allowedHosts: 'relay-test.pu.edu.tw', secret: SECRET, fetch: upstream as unknown as typeof fetch, nonceStore: store },
  );
  const replay = await handleSupabaseRelayRequest(
    await signedRelayRequest('https://relay-test.pu.edu.tw/'),
    { allowedHosts: 'relay-test.pu.edu.tw', secret: SECRET, fetch: upstream as unknown as typeof fetch, nonceStore: store },
  );
  expect(first.status).toBe(200);
  expect(replay.status).toBe(404);
  expect(upstream).toHaveBeenCalledTimes(1);
});

it('forwards the signed historical grades page with the default school hosts', async () => {
  const target = 'https://mypu.pu.edu.tw/score_query/score_all.php';
  const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response('grades'));
  const response = await handleSupabaseRelayRequest(await signedRelayRequest(target, {
    headers: { Cookie: 'PHPSESSID=synthetic-mypu' },
  }), { secret: SECRET, fetch, nonceStore: createMemoryNonceStore() });
  expect(response.status).toBe(200);
  expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch.mock.calls[0]?.[0]).toBe(target);
  expect(fetch.mock.calls[0]?.[1]?.redirect).toBe('manual');
});

it.each([
  ['POST', 'https://mypu.pu.edu.tw/score_query/score_all.php'],
  ['GET', 'https://mypu.pu.edu.tw/score_query/score_all.php?year=113'],
  ['GET', 'https://mypu.pu.edu.tw/score_query/score_detail.php'],
  ['GET', 'https://mypu.pu.edu.tw/index_redirect_mypu.php'],
  ['GET', 'https://alcat.pu.edu.tw/score_query/score_all.php'],
])('keeps other historical grade paths blocked: %s %s', async (method, target) => {
  const fetch = vi.fn<typeof globalThis.fetch>();
  const loadSecret = vi.fn(async () => SECRET);
  const response = await handleSupabaseRelayRequest(await signedRelayRequest(target, { method }), {
    fetch, loadSecret, nonceStore: createMemoryNonceStore(),
  });
  expect(response.status).toBe(404);
  expect(loadSecret).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it('returns 502 when the campus host cannot be reached', async () => {
  const response = await handleSupabaseRelayRequest(
    await signedRelayRequest('https://relay-test.pu.edu.tw/'),
    {
      secret: SECRET,
      allowedHosts: 'relay-test.pu.edu.tw',
      nonceStore: createMemoryNonceStore(),
      fetch: (async () => {
        throw new Error('timeout');
      }) as unknown as typeof fetch,
    },
  );
  expect(response.status).toBe(502);
});
