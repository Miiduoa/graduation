import { existsSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OVERPASS_INTERPRETERS } from './overpassInterpreters';

const libraryOutline = [
  { lat: 24.22624, lon: 120.58131 },
  { lat: 24.22624, lon: 120.58143 },
  { lat: 24.22634, lon: 120.58143 },
  { lat: 24.22634, lon: 120.58131 },
  { lat: 24.22624, lon: 120.58131 },
];
const osmPayload = JSON.stringify({
  elements: [{ type: 'way', id: 255784049, geometry: libraryOutline, tags: { building: 'yes' },
    version: 7, timestamp: '2026-10-15T08:09:10Z', user: 'editor-name', uid: 22 }],
});

// Match the media-type cases in the other footprint consumer's tests.
const compatibleFootprintContentTypes = new Set<string | null>([
  null, 'application/json', ' APPLICATION/JSON ',
  'Application/Json ; charset = "UTF-8"', 'application/json; CHARSET=utf-8',
  'application/custom+json', 'APPLICATION/VND.EXAMPLE_CAMPUS+JSON',
  'application/vnd.overpass+json; profile="campus"',
  'application/vnd.overpass+json ; profile="campus; extended view"; charset=UTF-8',
  'application/json; profile="note; charset=iso-8859-1"',
]);
const footprintContentTypes = [
  ...compatibleFootprintContentTypes,
  'text/html', 'text/plain', 'text/plain; charset=utf-8', 'application/xml',
  'application/octet-stream', 'application/json, text/html', 'text/custom+json',
  'application/json; charset=iso-8859-1', 'application/json; charset=utf-16',
  'application/vnd.overpass+json; charset="Shift_JIS"', 'application/json; charset=',
  'application/json; charset=UTF-8; charset=iso-8859-1',
  'application/json; profile="unterminated; charset=UTF-8',
  '', ';', 'application/', 'application/+json', 'application/bad name+json',
];

// A string passed directly to Response defaults to text/plain.
function jsonResponse(body: string, init?: ResponseInit): Response {
  const headers = new Headers(init?.headers);
  if (!headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  return new Response(body, { ...init, headers });
}

beforeEach(() => {
  vi.resetModules();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.useRealTimers();
});

describe('public Providence building geometry route', () => {
  it('shares a pending successful geometry response even after its Retry-After header starts cooldown', async () => {
    vi.stubEnv('NUNI_OVERPASS_MIRRORS', '0');
    let releaseBody!: (value: string) => void;
    const payload = new Promise<string>((resolve) => { releaseBody = resolve; });
    let markBodyRead!: () => void;
    const bodyRead = new Promise<void>((resolve) => { markBodyRead = resolve; });
    const upstream = vi.fn().mockResolvedValue({
      status: 200,
      headers: new Headers({ 'Content-Type': 'application/json', 'Retry-After': '3600' }),
      text: () => { markBodyRead(); return payload; },
    });
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const first = GET();
    await bodyRead;
    // At this point the only interpreter is cooling, but the first response's
    // checked body has not arrived. The second request must join that refresh.
    const second = GET();
    releaseBody(osmPayload);
    const [a, b] = await Promise.all([first, second]);
    expect(a.status).toBe(200);
    expect(b.status).toBe(200);
    const firstBody = await a.json();
    expect(firstBody.buildings).toHaveLength(1);
    expect(firstBody.stale).toBe(false);
    expect(await b.json()).toEqual(firstBody);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('records a shared failed refresh only once even when waiting readers resume later', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'nuni-footprints-'));
    const path = join(directory, 'last-good.json');
    const start = Date.parse('2026-12-08T00:00:00Z');
    // Simulate time spent persisting the first failure before the other reader
    // resumes. The second reader must not restart the provider's retry window.
    const clock = vi.spyOn(Date, 'now').mockImplementation(() =>
      start + (existsSync(path) ? 1_000 : 0));
    try {
      vi.stubEnv('NUNI_FOOTPRINT_LAST_GOOD_PATH', path);
      vi.stubEnv('NUNI_OVERPASS_MIRRORS', '0');
      let release!: (response: Response) => void;
      const upstream = vi.fn().mockReturnValue(new Promise<Response>((resolve) => { release = resolve; }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const first = GET();
      const second = GET();
      release(new Response('busy', { status: 429, headers: { 'Retry-After': '3600' } }));
      const responses = await Promise.all([first, second]);
      for (const response of responses) {
        expect(response.status).toBe(503);
        expect(response.headers.get('Retry-After')).toBe('3599');
        expect(await response.json()).not.toHaveProperty('buildings');
      }
      expect(upstream).toHaveBeenCalledOnce();
      expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({
        kind: 'overpass-cooldown', retryObservedAt: start, retryUntil: start + 3600_000,
      });
    } finally {
      clock.mockRestore();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('queries only a fixed set of OSM building ways and caches the inspected outlines', async () => {
    const mockedFetch = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: async () => osmPayload,
    });
    vi.stubGlobal('fetch', mockedFetch);
    const { GET } = await import('./route');
    const first = await GET();
    expect(first.status).toBe(200);
    const body = await first.json();
    expect(body.schoolId).toBe('pu');
    expect(body.buildings).toHaveLength(1);
    expect(body.buildings[0]).toMatchObject({
      poiId: 'pu-library', osmVersion: 7, osmEditedAt: '2026-10-15T08:09:10Z',
    });
    expect(JSON.stringify(body)).not.toContain('editor-name');
    expect(body.buildings[0]).not.toHaveProperty('uid');
    expect(body.stale).toBe(false);
    expect(body.osmBaseAt).toBeNull(); // Legacy Overpass responses omit replication metadata.
    expect(mockedFetch).toHaveBeenCalledTimes(1);
    const called = new URL(mockedFetch.mock.calls[0][0]);
    expect(called.hostname).toBe('overpass-api.de');
    expect(mockedFetch.mock.calls[0][1]).toMatchObject({ method: 'POST', redirect: 'error' });
    expect(called.searchParams.get('data')).toBeNull();
    const posted = mockedFetch.mock.calls[0][1].body as URLSearchParams;
    const query = posted.get('data')!;
    // Overpass execution and public memory budgets must remain below the
    // independent 12-second HTTP transport deadline.
    expect(query).toContain('[out:json][timeout:8][maxsize:67108864]');
    expect(query).not.toContain('[timeout:12]');
    expect(query).toContain('way(id:');
    expect(query).toContain('255784049');
    expect(query).toContain('out meta geom;');
    expect(query).not.toContain('295686299'); // 未交叉確認的停車場
    const second = await GET();
    expect(second.status).toBe(200);
    expect(mockedFetch).toHaveBeenCalledTimes(1);
  });

  it('refuses Overpass redirects instead of following a Location to another host or private network', async () => {
    const upstream = vi.fn().mockResolvedValue(new Response('moved', {
      status: 302,
      headers: { Location: 'http://127.0.0.1:3000/internal' },
    }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');

    const response = await GET();
    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect((await response.json()).error).toMatch(/temporarily unavailable/);
    expect(upstream).toHaveBeenCalledTimes(1);
    // Native fetch follows HTTP redirects by default. This explicit option
    // stops the follow *before* any redirected network request is made.
    expect(upstream.mock.calls[0][1]).toMatchObject({
      redirect: 'error',
      cache: 'no-store',
    });
    expect(new URL(upstream.mock.calls[0][0]).hostname).toBe('overpass-api.de');
    // A rejected redirect cannot poison the snapshot or trigger repeated
    // requests while the existing error cooldown remains active.
    expect((await GET()).status).toBe(503);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it.each([
    { retryAfter: null, cooldown: 600 },
    { retryAfter: '3600', cooldown: 600 },
  ])('rejects a followed HTTP 200 redirect and ignores its unverified retry policy ($retryAfter)', async ({
    retryAfter, cooldown,
  }) => {
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    try {
      const redirected = jsonResponse(osmPayload, {
        status: 200, headers: retryAfter === null ? {} : { 'Retry-After': retryAfter },
      });
      // Simulate an adapter ignoring redirect: 'error'. A valid-looking
      // response from a followed redirect is not the fixed OSM source.
      Object.defineProperty(redirected, 'redirected', { value: true });
      const cancel = vi.spyOn(redirected.body!, 'cancel');
      const read = vi.spyOn(redirected.body!, 'getReader');
      const upstream = vi.fn().mockResolvedValue(redirected);
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');

      const rejected = await GET();
      expect(rejected.status).toBe(503);
      expect(rejected.headers.get('Cache-Control')).toBe('no-store');
      expect(rejected.headers.get('Retry-After')).toBe(String(cooldown));
      expect(await rejected.json()).not.toHaveProperty('buildings');
      expect(cancel).toHaveBeenCalledOnce();
      expect(read).not.toHaveBeenCalled();
      expect((await GET()).status).toBe(503);
      expect(upstream).toHaveBeenCalledOnce();
    } finally {
      clock.mockRestore();
    }
  });

  it.each([
    'https://overpass.private.coffee/api/interpreter',
    'https://overpass-api.de/api/other',
    'http://overpass-api.de/api/interpreter',
    'https://example.invalid/api/interpreter',
  ])('rejects an unexpected final URL and ignores its retry policy (%s)', async (url) => {
    vi.stubEnv('NUNI_OVERPASS_MIRRORS', '0');
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const mismatched = jsonResponse(osmPayload, {
        status: 200, headers: { 'Retry-After': '86400' },
      });
      Object.defineProperty(mismatched, 'url', { value: url });
      expect(mismatched.redirected).toBe(false);
      const cancel = vi.spyOn(mismatched.body!, 'cancel');
      const read = vi.spyOn(mismatched.body!, 'getReader');
      const upstream = vi.fn().mockResolvedValueOnce(mismatched)
        .mockResolvedValueOnce(jsonResponse(osmPayload));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const rejected = await GET();
      expect(rejected.status).toBe(503);
      expect(rejected.headers.get('Cache-Control')).toBe('no-store');
      expect(rejected.headers.get('Retry-After')).toBe('600');
      expect(await rejected.json()).not.toHaveProperty('buildings');
      expect(cancel).toHaveBeenCalledOnce();
      expect(read).not.toHaveBeenCalled();
      expect((await GET()).status).toBe(503);
      expect(upstream).toHaveBeenCalledOnce();

      // Only the normal error cooldown applies; the unknown source cannot
      // impose a full-day pause on the actual allowlisted interpreter.
      clock.mockReturnValue(start + 600_001);
      expect((await GET()).status).toBe(200);
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it('accepts a final URL matching the requested interpreter', async () => {
    vi.stubEnv('NUNI_OVERPASS_MIRRORS', '0');
    const matched = jsonResponse(osmPayload, { status: 200 });
    Object.defineProperty(matched, 'url', { value: 'https://overpass-api.de/api/interpreter' });
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(matched));
    const { GET } = await import('./route');
    const accepted = await GET();
    expect(accepted.status).toBe(200);
    expect((await accepted.json()).buildings).toHaveLength(1);
  });

  it('honors long retry policy from the exact requested interpreter', async () => {
    vi.stubEnv('NUNI_OVERPASS_MIRRORS', '0');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now());
    try {
      const matched = jsonResponse(osmPayload, {
        status: 429, headers: { 'Retry-After': '86400' },
      });
      Object.defineProperty(matched, 'url', { value: 'https://overpass-api.de/api/interpreter' });
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(matched));
      const { GET } = await import('./route');
      const rejected = await GET();
      expect(rejected.status).toBe(503);
      expect(rejected.headers.get('Retry-After')).toBe('86400');
    } finally {
      clock.mockRestore();
    }
  });

  it.each([
    { status: 203, retryAfter: '3600', cooldown: 3600 },
    { status: 404, retryAfter: '3600', cooldown: 3600 },
    { status: 418, retryAfter: '7200', cooldown: 7200 },
    { status: 404, retryAfter: null, cooldown: 600 },
    { status: 403, retryAfter: '3600', cooldown: 86400 },
  ])('preserves provider backoff on rejected HTTP $status ($retryAfter)', async ({
    status, retryAfter, cooldown,
  }) => {
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const upstream = vi.fn()
        .mockResolvedValueOnce(jsonResponse(osmPayload, {
          status, headers: retryAfter === null ? {} : { 'Retry-After': retryAfter },
        }))
        .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const rejected = await GET();
      expect(rejected.status).toBe(503);
      expect(rejected.headers.get('Cache-Control')).toBe('no-store');
      expect(rejected.headers.get('Retry-After')).toBe(String(cooldown));
      clock.mockReturnValue(start + (cooldown - 1) * 1000);
      const cooling = await GET();
      expect(cooling.status).toBe(503);
      expect(cooling.headers.get('Retry-After')).toBe('1');
      expect(upstream).toHaveBeenCalledOnce();
      clock.mockReturnValue(start + cooldown * 1000);
      const recovered = await GET();
      expect(recovered.status).toBe(200);
      expect((await recovered.json()).buildings).toHaveLength(1);
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it.each([206, 203])('rejects an upstream HTTP %i even when its JSON body is valid', async (status) => {
    // Fetch Response.ok is true for every 2xx. A proxy's partial (206) or
    // transformed (203) response is not a complete OSM source snapshot.
    const upstream = vi.fn().mockImplementation(async () =>
      jsonResponse(osmPayload, { status }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');

    const first = await GET();
    expect(first.status).toBe(503);
    expect(first.headers.get('Cache-Control')).toBe('no-store');
    expect(first.headers.get('Retry-After')).toBeTruthy();
    expect((await first.json()).error).toMatch(/temporarily unavailable/);
    // A syntactically valid partial JSON response must not be cached as a
    // verified building, and cooldown must avoid repeated public API calls.
    expect((await GET()).status).toBe(503);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('rejects a 200 response advertising Content-Range instead of caching an incomplete map', async () => {
    // Even with a valid JSON body, Content-Range denotes a byte-range
    // representation, not proof of a complete OSM export.
    const upstream = vi.fn().mockImplementation(async () =>
      jsonResponse(osmPayload, {
        status: 200,
        headers: { 'Content-Range': 'bytes 0-99/200' },
      }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');

    const first = await GET();
    expect(first.status).toBe(503);
    expect(first.headers.get('Cache-Control')).toBe('no-store');
    expect(first.headers.get('Retry-After')).toBeTruthy();
    expect((await first.json()).error).toMatch(/temporarily unavailable/);
    // Do not cache or immediately retry the invalid upstream representation.
    expect((await GET()).status).toBe(503);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  // RFC 9112 rejects TE+CL because two framing rules make even apparently
  // valid JSON ambiguous. Never read a stalled upstream response or cache it.
  it.each([
    { coding: 'chunked', retryAfter: null, wait: 600 },
    { coding: 'gzip, chunked', retryAfter: '3600', wait: 3600 },
    { coding: '', retryAfter: null, wait: 600 },
  ])('rejects conflicting Overpass Transfer-Encoding $coding and Content-Length', async ({
    coding, retryAfter, wait,
  }) => {
    const headers = new Headers({
      'Content-Type': 'application/json',
      'Transfer-Encoding': coding,
      'Content-Length': String(new TextEncoder().encode(osmPayload).byteLength),
    });
    if (retryAfter !== null) headers.set('Retry-After', retryAfter);
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(osmPayload));
        // Deliberately do not close: checking headers must not wait for EOF.
      },
    });
    const response = new Response(stream, { status: 200, headers });
    const cancel = vi.spyOn(response.body!, 'cancel');
    const read = vi.spyOn(response.body!, 'getReader');
    const upstream = vi.fn().mockResolvedValue(response);
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');

    const first = await GET();
    expect(first.status).toBe(503);
    expect(first.headers.get('Cache-Control')).toBe('no-store');
    expect(Number(first.headers.get('Retry-After'))).toBeGreaterThanOrEqual(wait - 1);
    expect(read).not.toHaveBeenCalled();
    expect(cancel).toHaveBeenCalledOnce();
    expect((await first.json()).error).toMatch(/temporarily unavailable/);
    expect((await GET()).status).toBe(503);
    expect(upstream).toHaveBeenCalledOnce();
  });

  it('keeps a normal chunked Overpass response valid without Content-Length', async () => {
    const upstream = vi.fn().mockResolvedValue(new Response(osmPayload, {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Transfer-Encoding': 'chunked' },
    }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const result = await GET();
    expect(result.status).toBe(200);
    expect((await result.json()).buildings).toHaveLength(1);
    expect(upstream).toHaveBeenCalledOnce();
  });

  const encodings = [null, 'identity', 'gzip', 'br', 'deflate', 'x-unknown', '', 'gzip, br'];
  const bodies = ['complete', 'incomplete', 'oversized', 'empty', 'unclosed'] as const;
  it.each(footprintContentTypes.flatMap((contentType) => encodings.flatMap((encoding) =>
    bodies.map((kind) => ({ contentType, encoding, kind })),
  )))('validates upstream MIME $contentType / encoding $encoding / $kind', async ({
    contentType, encoding, kind,
  }) => {
    vi.useFakeTimers();
    const headers = new Headers();
    if (contentType !== null) headers.set('Content-Type', contentType);
    if (encoding !== null) headers.set('Content-Encoding', encoding);
    const payload = {
      complete: osmPayload,
      incomplete: osmPayload.slice(0, -1),
      oversized: osmPayload.padEnd(500_001, ' '),
      empty: '',
      unclosed: osmPayload,
    }[kind];
    // Fetch exposes decoded bytes for supported compressed responses.
    if (kind === 'empty') headers.set('Content-Length', '0');
    else if (['gzip', 'br', 'deflate'].includes(encoding ?? '')) headers.set('Content-Length', '42');
    const cancel = vi.fn();
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(payload));
        if (kind !== 'unclosed') controller.close();
      },
      cancel,
    });
    const upstream = vi.fn().mockResolvedValue(new Response(body, { headers }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const request = GET();
    await vi.advanceTimersByTimeAsync(12_000);
    const response = await request;

    const baseAccepts = kind === 'complete' && compatibleFootprintContentTypes.has(contentType) &&
      [null, 'identity', 'gzip', 'br', 'deflate'].includes(encoding);
    expect(response.status).toBe(baseAccepts ? 200 : 503);
    if (baseAccepts) {
      expect(await response.json()).toMatchObject({
        stale: false, buildings: [{ poiId: 'pu-library', osmVersion: 7 }],
      });
    } else {
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      if (kind === 'unclosed') expect(cancel).toHaveBeenCalledOnce();
    }
    expect((await GET()).status).toBe(response.status);
    expect(upstream).toHaveBeenCalledOnce();
  });

  it.each([
    'text/html; charset=utf-8',
    'application/xhtml+xml',
    'application/octet-stream',
    'application/json, text/html',
    'text/plain',
    '',
  ])('rejects invalid HTTP 200 MIME %j before reading a stalled Overpass body', async (type) => {
    // The body is intentionally valid JSON but never closes. The server must
    // reject the explicit incompatible media header without waiting 12 seconds,
    // decoding a byte, caching a false building, or awaiting a stuck cancel.
    let cancelled = 0;
    let pulls = 0;
    const stream = new ReadableStream<Uint8Array>({
      // Even a JSON-looking initial chunk is not a complete response until EOF.
      start(controller) { controller.enqueue(new TextEncoder().encode(osmPayload)); },
      pull() { pulls += 1; return new Promise<void>(() => {}); },
      cancel() { cancelled += 1; return new Promise<void>(() => {}); },
    });
    const upstream = vi.fn().mockResolvedValue(new Response(stream, {
      status: 200, headers: { 'Content-Type': type },
    }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const result = await GET();
    expect(result.status).toBe(503);
    expect(result.headers.get('Cache-Control')).toBe('no-store');
    expect(result.headers.get('Retry-After')).toBeTruthy();
    expect(cancelled).toBe(1);
    // The fixture's stream source may be pulled speculatively by the runtime,
    // but no data from it can be accepted or read as a valid Overpass snapshot.
    expect(pulls).toBeLessThanOrEqual(1);
    expect((await GET()).status).toBe(503);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('keeps dated stale outlines after an HTML 200 and refreshes from a valid JSON media type', async () => {
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const upstream = vi.fn()
        .mockImplementationOnce(async () => new Response(osmPayload, {
          status: 200, headers: { 'Content-Type': 'application/json' },
        }))
        .mockImplementationOnce(async () => new Response('<html>login required</html>', {
          status: 200, headers: { 'Content-Type': 'text/html', 'Retry-After': '1800' },
        }))
        .mockImplementationOnce(async () => new Response(osmPayload, {
          status: 200, headers: { 'Content-Type': 'application/vnd.overpass+json' },
        }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const first = await GET();
      expect(first.status).toBe(200);
      const verified = await first.json();
      clock.mockReturnValue(start + 25 * 60 * 60 * 1000);
      const fallback = await GET();
      expect(fallback.status).toBe(200);
      expect(fallback.headers.get('Cache-Control')).toBe('private, no-store');
      expect(Number(fallback.headers.get('Retry-After'))).toBeGreaterThanOrEqual(1800);
      expect(await fallback.json()).toMatchObject({
        stale: true, fetchedAt: verified.fetchedAt, buildings: verified.buildings,
      });
      expect((await GET()).status).toBe(200);
      expect(upstream).toHaveBeenCalledTimes(2);

      clock.mockReturnValue(start + 26 * 60 * 60 * 1000);
      const refreshed = await GET();
      expect(refreshed.status).toBe(200);
      expect(await refreshed.json()).toMatchObject({
        stale: false, fetchedAt: new Date(Date.now()).toISOString(), buildings: verified.buildings,
      });
      expect(upstream).toHaveBeenCalledTimes(3);
    } finally {
      clock.mockRestore();
    }
  });

  it.each([
    { declared: 0, description: 'zero bytes' },
    { declared: new TextEncoder().encode(osmPayload).byteLength - 1, description: 'too few bytes' },
    { declared: new TextEncoder().encode(osmPayload).byteLength + 1, description: 'too many bytes' },
  ])('rejects HTTP 200 identity JSON when Content-Length declares $description', async ({ declared }) => {
    // A proxy can send a syntactically valid JSON subset with an incorrect
    // identity body length. HTTP 200 and JSON.parse alone do not prove that
    // every advertised byte arrived, so it must never become a 24h snapshot.
    const upstream = vi.fn().mockImplementation(async () =>
      jsonResponse(osmPayload, {
        status: 200, headers: { 'Content-Length': String(declared) },
      }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const result = await GET();
    expect(result.status).toBe(503);
    expect(result.headers.get('Cache-Control')).toBe('no-store');
    expect((await GET()).status).toBe(503);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('accepts an identity Overpass body when its declared length matches', async () => {
    const upstream = vi.fn().mockImplementation(async () =>
      jsonResponse(osmPayload, {
        status: 200,
        headers: { 'Content-Length': String(new TextEncoder().encode(osmPayload).byteLength) },
      }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const response = await GET();
    expect(response.status).toBe(200);
    expect((await response.json()).buildings).toHaveLength(1);
    expect((await GET()).status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('does not compare decoded gzip bytes against the encoded Content-Length header', async () => {
    // Fetch exposes decompressed Response.body bytes but may preserve the
    // original compressed length header. Model that Fetch contract, without
    // implying this mock represents a real gzip network transfer.
    const upstream = vi.fn().mockImplementation(async () =>
      jsonResponse(osmPayload, {
        status: 200,
        headers: { 'Content-Encoding': 'gzip', 'Content-Length': '42' },
      }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const response = await GET();
    expect(response.status).toBe(200);
    expect((await response.json()).buildings).toHaveLength(1);
  });

  it.each(['', 'x-unknown', 'identity, gzip', 'gzip, br'])(
    'rejects ambiguous Overpass Content-Encoding %j rather than trust decoded JSON',
    async (encoding) => {
      // This synthetic fetch body is already valid JSON. An unreviewed or
      // stacked coding must not disable identity length verification simply
      // because Content-Encoding is non-null.
      const upstream = vi.fn().mockResolvedValue(jsonResponse(osmPayload, {
        status: 200,
        headers: { 'Content-Encoding': encoding, 'Content-Length': '1' },
      }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const response = await GET();
      expect(response.status).toBe(503);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect((await response.json()).error).toMatch(/temporarily unavailable/);
      expect((await GET()).status).toBe(503);
      expect(upstream).toHaveBeenCalledTimes(1);
    },
  );

  it('rejects unsupported encoding before reading a stalled response body', async () => {
    vi.useFakeTimers();
    let cancelled = 0;
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array([123])); },
      cancel() {
        cancelled += 1;
        return new Promise<void>(() => {});
      },
    });
    const upstream = vi.fn().mockResolvedValue(new Response(body, {
      status: 200,
      headers: { 'Content-Encoding': 'x-unknown' },
    }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    let settled = false;
    const pending = GET().then((response) => { settled = true; return response; });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(settled).toBe(true);
    const response = await pending;
    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(cancelled).toBe(1);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it.each(['gzip', 'br', 'deflate'])(
    'rejects impossible zero-byte %s transfer without caching valid-looking decoded JSON',
    async (encoding) => {
      // A compressed wire body with Content-Length: 000 has no bytes from
      // which Fetch could have decoded this JSON. This is a synthetic
      // contradictory header/body pair, not a recorded Overpass incident.
      const upstream = vi.fn().mockResolvedValue(jsonResponse(osmPayload, {
        status: 200,
        headers: { 'Content-Encoding': encoding, 'Content-Length': '000' },
      }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const response = await GET();
      expect(response.status).toBe(503);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect((await response.json()).error).toMatch(/temporarily unavailable/);
      expect((await GET()).status).toBe(503);
      expect(upstream).toHaveBeenCalledTimes(1);
    },
  );

  it('cancels a stalled encoded body when the wire length falsely claims zero bytes', async () => {
    let cancelled = 0;
    const stalled = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array([123])); },
      cancel() {
        cancelled += 1;
        return new Promise<void>(() => {});
      },
    });
    const upstream = vi.fn().mockResolvedValue(new Response(stalled, {
      status: 200,
      headers: { 'Content-Encoding': 'gzip', 'Content-Length': '0' },
    }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    // Non-settling stream cancellation must not delay the response.
    const result = await GET();
    expect(result.status).toBe(503);
    expect(result.headers.get('Cache-Control')).toBe('no-store');
    expect(cancelled).toBe(1);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it.each(['gzip', 'BR', 'deflate', 'identity'])(
    'accepts recognized Overpass single Content-Encoding %s',
    async (encoding) => {
      // A mocked Fetch response provides already-decoded JSON; no claim about
      // live Overpass compression or transfer correctness.
      const upstream = vi.fn().mockResolvedValue(jsonResponse(osmPayload, {
        status: 200,
        headers: { 'Content-Encoding': encoding,
          'Content-Length': encoding === 'identity'
            ? String(new TextEncoder().encode(osmPayload).byteLength) : '42' },
      }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const response = await GET();
      expect(response.status).toBe(200);
      expect((await response.json()).buildings).toHaveLength(1);
    },
  );

  it('accepts decoded JSON below 500 KB when gzip wire length is slightly larger', async () => {
    // Fetch can expose already-decoded JSON but preserve compressed wire
    // Content-Length. A transport length over the decoded cap is not, by
    // itself, evidence that the decoded OSM JSON exceeds our memory budget.
    // This is a synthetic Fetch header/body contract, not a live OSM request.
    const upstream = vi.fn().mockResolvedValue(jsonResponse(osmPayload, {
      status: 200,
      headers: { 'Content-Encoding': 'gzip', 'Content-Length': '500001' },
    }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const response = await GET();
    expect(response.status).toBe(200);
    expect((await response.json()).buildings).toHaveLength(1);
    expect((await GET()).status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('rejects a decoded gzip body over 500 KB despite a short encoded length', async () => {
    // Untrusted compressed bodies must still obey the *decoded* streaming cap.
    const upstream = vi.fn().mockResolvedValue(jsonResponse(' '.repeat(500_001), {
      status: 200,
      headers: { 'Content-Encoding': 'gzip', 'Content-Length': '42' },
    }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const response = await GET();
    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect((await GET()).status).toBe(503);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('rejects an oversized encoded gzip response without reading its stalled stream', async () => {
    vi.useFakeTimers();
    let cancelled = 0;
    const body = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array([123])); },
      cancel() {
        cancelled += 1;
        return new Promise<void>(() => {});
      },
    });
    const upstream = vi.fn().mockResolvedValue(new Response(body, {
      status: 200,
      headers: { 'Content-Encoding': 'gzip', 'Content-Length': '1000001' },
    }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    let settled = false;
    const pending = GET().then((result) => { settled = true; return result; });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(settled).toBe(true);
    expect((await pending).status).toBe(503);
    expect(cancelled).toBe(1);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('retains a dated stale snapshot instead of replacing it with HTTP 206 geometry', async () => {
    const originalTime = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(originalTime);
    try {
      const upstream = vi.fn()
        .mockImplementationOnce(async () => jsonResponse(osmPayload, { status: 200 }))
        .mockImplementationOnce(async () => jsonResponse(osmPayload, { status: 206 }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const first = await GET();
      expect(first.status).toBe(200);
      const trusted = await first.json();

      clock.mockReturnValue(originalTime + 25 * 60 * 60 * 1000);
      const fallback = await GET();
      expect(fallback.status).toBe(200);
      expect(fallback.headers.get('Cache-Control')).toBe('private, no-store');
      expect(await fallback.json()).toMatchObject({
        stale: true, fetchedAt: trusted.fetchedAt, buildings: trusted.buildings,
      });
      expect(upstream).toHaveBeenCalledTimes(2);
      // The rejected partial response neither refreshes TTL nor causes a
      // retry loop while the upstream is within its error cooldown.
      expect((await GET()).status).toBe(200);
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it('limits shared-cache freshness to the remaining lifetime of the 24-hour OSM snapshot', async () => {
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      // Each real fetch has a new single-use response body; reusing one mock Response
      // makes the second refresh fail with "Body is unusable" and masks cache behavior.
      const upstream = vi.fn().mockImplementation(async () =>
        jsonResponse(osmPayload, { status: 200 }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const initial = await GET();
      expect(initial.status).toBe(200);
      expect(initial.headers.get('Cache-Control')).toBe('public, max-age=0, s-maxage=3600');
      const initialFetchedAt = (await initial.json()).fetchedAt;

      // A hit ten seconds before expiry cannot extend the CDN TTL by an hour.
      clock.mockReturnValue(start + 24 * 60 * 60 * 1000 - 10_000);
      const nearExpiry = await GET();
      expect(nearExpiry.status).toBe(200);
      expect(nearExpiry.headers.get('Cache-Control')).toBe('public, max-age=0, s-maxage=10');
      expect((await nearExpiry.json()).stale).toBe(false);
      expect(upstream).toHaveBeenCalledTimes(1);

      // Once expired the origin must query again rather than hand out a fresh label.
      clock.mockReturnValue(start + 24 * 60 * 60 * 1000 + 1_000);
      const refreshed = await GET();
      expect(refreshed.status).toBe(200);
      expect(refreshed.headers.get('Cache-Control')).toBe('public, max-age=0, s-maxage=3600');
      const updatedSnapshot = await refreshed.json();
      expect(updatedSnapshot.stale).toBe(false);
      expect(updatedSnapshot.fetchedAt).not.toBe(initialFetchedAt);
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it('does not cache or serve a former building whose OSM way no longer has a building tag', async () => {
    const invalidPayload = JSON.stringify({
      elements: [{ type: 'way', id: 255784049, geometry: libraryOutline,
        tags: { landuse: 'grass', 'demolished:building': 'yes' } }],
    });
    const mockedFetch = vi.fn().mockResolvedValue(jsonResponse(invalidPayload, { status: 200 }));
    vi.stubGlobal('fetch', mockedFetch);
    const { GET } = await import('./route');
    const response = await GET();
    expect(response.status).toBe(503);
    expect((await response.json()).error).toMatch(/temporarily unavailable/);
    expect((await GET()).status).toBe(503);
    expect(mockedFetch).toHaveBeenCalledTimes(1);
  });

  it('does not cache contradictory demolished building metadata as a campus volume', async () => {
    const contradictory = JSON.stringify({
      elements: [{
        type: 'way', id: 255784049, geometry: libraryOutline,
        tags: { building: 'yes', 'demolished:building': 'yes' },
      }],
    });
    const mockedFetch = vi.fn().mockResolvedValue(jsonResponse(contradictory, { status: 200 }));
    vi.stubGlobal('fetch', mockedFetch);
    const { GET } = await import('./route');
    const first = await GET();
    expect(first.status).toBe(503);
    expect(first.headers.get('Cache-Control')).toBe('no-store');
    expect((await first.json()).error).toMatch(/temporarily unavailable/);
    expect((await GET()).status).toBe(503);
    expect(mockedFetch).toHaveBeenCalledTimes(1);
  });

  it('accepts documented OSM feet heights as sourced values rather than a 12m illustration', async () => {
    const feetPayload = JSON.stringify({
      elements: [{ type: 'way', id: 255784049, geometry: libraryOutline,
        tags: { building: 'yes', height: '50 ft' } }],
    });
    const upstream = vi.fn().mockResolvedValue(jsonResponse(feetPayload, { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const response = await GET();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.buildings).toHaveLength(1);
    expect(body.buildings[0]).toMatchObject({ poiId: 'pu-library', heightBasis: 'osm-tag' });
    expect(body.buildings[0].heightMeters).toBeCloseTo(15.24, 6);
    // A valid feet-tagged building is cached under the normal successful snapshot.
    expect((await GET()).status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('accepts documented OSM yard heights through the public API with sourced provenance', async () => {
    // Synthetic OSM fixture; this is not a measured campus building height.
    const yardPayload = JSON.stringify({
      elements: [{ type: 'way', id: 255784049, geometry: libraryOutline,
        tags: { building: 'yes', height: '50 yd' } }],
    });
    const upstream = vi.fn().mockResolvedValue(jsonResponse(yardPayload, { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const response = await GET();
    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.buildings).toHaveLength(1);
    expect(body.buildings[0]).toMatchObject({
      poiId: 'pu-library', heightBasis: 'osm-tag',
    });
    expect(body.buildings[0].heightMeters).toBeCloseTo(45.72, 6);
    expect((await GET()).status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('does not invent a 12m building when Overpass explicitly reports an unsupported height unit', async () => {
    const invalid = JSON.stringify({
      elements: [{ type: 'way', id: 255784049, geometry: libraryOutline,
        tags: { building: 'yes', height: '50 cubits' } }],
    });
    const upstream = vi.fn().mockResolvedValue(jsonResponse(invalid, { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const first = await GET();
    expect(first.status).toBe(503);
    expect(first.headers.get('Cache-Control')).toBe('no-store');
    expect((await first.json()).error).toMatch(/temporarily unavailable/);
    // No incorrect building is cached; cooldown avoids hammering Overpass.
    expect((await GET()).status).toBe(503);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('does not serve or cache an OSM building part as a complete campus building', async () => {
    const partsOnly = JSON.stringify({
      elements: [{ type: 'way', id: 255784049, geometry: libraryOutline,
        tags: { building: 'yes', 'building:part': 'yes', height: '18 m' } }],
    });
    const upstream = vi.fn().mockResolvedValue(jsonResponse(partsOnly, { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const first = await GET();
    expect(first.status).toBe(503);
    expect(first.headers.get('Cache-Control')).toBe('no-store');
    expect((await first.json()).error).toMatch(/temporarily unavailable/);
    const again = await GET();
    expect(again.status).toBe(503);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('falls back to POI-only when an audited OSM way becomes underground', async () => {
    const underground = JSON.stringify({
      elements: [{ type: 'way', id: 255784049, geometry: libraryOutline,
        tags: { building: 'yes', height: '18 m', location: 'underground' } }],
    });
    const upstream = vi.fn().mockResolvedValue(jsonResponse(underground, { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');

    const initial = await GET();
    expect(initial.status).toBe(503);
    expect(initial.headers.get('Cache-Control')).toBe('no-store');
    expect((await initial.json()).error).toMatch(/temporarily unavailable/);
    // The unverified 3D volume never enters the fresh cache. Preserve the
    // upstream cooldown rather than requesting a bad way on every map visit.
    const again = await GET();
    expect(again.status).toBe(503);
    expect(again.headers.get('Cache-Control')).toBe('no-store');
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('does not cache a building=yes way with a present but empty ruin marker', async () => {
    const ambiguous = JSON.stringify({
      elements: [{ type: 'way', id: 255784049, geometry: libraryOutline,
        tags: { building: 'yes', ruins: '' } }],
    });
    const upstream = vi.fn().mockResolvedValue(jsonResponse(ambiguous, { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const first = await GET();
    expect(first.status).toBe(503);
    expect(first.headers.get('Cache-Control')).toBe('no-store');
    expect((await GET()).status).toBe(503);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('does not cache a building=yes way explicitly marked ruins=yes', async () => {
    const ruinedPayload = JSON.stringify({
      elements: [{
        type: 'way', id: 255784049, geometry: libraryOutline,
        tags: { building: 'yes', ruins: 'yes', height: '20' },
      }],
    });
    const upstream = vi.fn().mockResolvedValue(jsonResponse(ruinedPayload, { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const result = await GET();
    expect(result.status).toBe(503);
    expect(result.headers.get('Cache-Control')).toBe('no-store');
    expect((await result.json()).error).toMatch(/temporarily unavailable/);
    await GET();
    expect(upstream).toHaveBeenCalledTimes(1); // Retain the existing upstream cooldown.
  });

  it('uses recent Overpass database replication metadata without confusing it with a way edit', async () => {
    const baseTime = new Date(Math.floor(Date.now() / 1000) * 1000 - 60_000).toISOString()
      .replace('.000Z', 'Z');
    const payload = JSON.stringify({
      osm3s: { timestamp_osm_base: baseTime },
      ...JSON.parse(osmPayload),
    });
    const upstream = vi.fn().mockResolvedValue(jsonResponse(payload, { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const response = await GET();
    expect(response.status).toBe(200);
    const snapshot = await response.json();
    expect(snapshot.stale).toBe(false);
    expect(snapshot.osmBaseAt).toBe(baseTime);
    expect(snapshot.buildings).toHaveLength(1);
    expect(snapshot.buildings[0].osmEditedAt).toBe('2026-10-15T08:09:10Z');
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('does not publish a way edit later than the Overpass database timestamp', async () => {
    const stamp = (ms: number) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
    const now = Date.now();
    const baseTime = stamp(now - 10 * 60_000);
    const impossibleWayEdit = stamp(now - 60_000);
    const upstream = vi.fn().mockResolvedValue(jsonResponse(JSON.stringify({
      osm3s: { timestamp_osm_base: baseTime },
      elements: [{ ...JSON.parse(osmPayload).elements[0], version: 99, timestamp: impossibleWayEdit }],
    }), { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');

    const response = await GET();
    expect(response.status).toBe(200);
    const data = await response.json();
    expect(data.osmBaseAt).toBe(baseTime);
    expect(data.buildings).toHaveLength(1);
    expect(data.buildings[0]).toMatchObject({
      poiId: 'pu-library', heightBasis: 'illustrative',
    });
    expect(data.buildings[0]).not.toHaveProperty('osmVersion');
    expect(data.buildings[0]).not.toHaveProperty('osmEditedAt');
    expect((await GET()).status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('expires fresh cache when Overpass replication becomes 48 hours old, not 24 hours after fetch', async () => {
    const start = Math.floor(Date.now() / 1000) * 1000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      // The database is already 47h30m behind when the HTTP fetch succeeds.
      // A 24-hour cache would incorrectly claim that 71h-old geometry is fresh.
      const baseTime = new Date(start - (47 * 60 + 30) * 60_000)
        .toISOString().replace('.000Z', 'Z');
      const payload = JSON.stringify({
        osm3s: { timestamp_osm_base: baseTime },
        ...JSON.parse(osmPayload),
      });
      const upstream = vi.fn().mockImplementation(async () => jsonResponse(payload, { status: 200 }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const first = await GET();
      expect(first.status).toBe(200);
      expect(first.headers.get('Cache-Control')).toBe('public, max-age=0, s-maxage=1800');
      const firstBody = await first.json();
      expect(firstBody.stale).toBe(false);
      expect(firstBody.osmBaseAt).toBe(baseTime);

      clock.mockReturnValue(start + 20 * 60_000);
      const stillFresh = await GET();
      expect(stillFresh.headers.get('Cache-Control')).toBe('public, max-age=0, s-maxage=600');
      expect((await stillFresh.json()).stale).toBe(false);
      expect(upstream).toHaveBeenCalledTimes(1);

      // A new request after the 48h deadline must revalidate upstream. If
      // replication is still delayed, preserve the dated outline as stale.
      clock.mockReturnValue(start + 30 * 60_000 + 1_000);
      const fallback = await GET();
      expect(fallback.status).toBe(200);
      expect(fallback.headers.get('Cache-Control')).toBe('private, no-store');
      const fallbackBody = await fallback.json();
      expect(fallbackBody.stale).toBe(true);
      expect(fallbackBody.fetchedAt).toBe(firstBody.fetchedAt);
      expect(fallbackBody.osmBaseAt).toBe(baseTime);
      expect(upstream).toHaveBeenCalledTimes(2);
      // The failed refresh must activate the existing cooldown.
      await GET();
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it('stops stale fallback at seven days from OSM replication, not only the HTTP fetch', async () => {
    const day = 24 * 60 * 60 * 1000;
    const start = Math.floor(Date.now() / 1000) * 1000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      // The reply was fetched today, but the OSM data was already 47 hours old.
      const baseTime = new Date(start - 47 * 60 * 60 * 1000)
        .toISOString().replace('.000Z', 'Z');
      const payload = JSON.stringify({
        osm3s: { timestamp_osm_base: baseTime },
        ...JSON.parse(osmPayload),
      });
      const upstream = vi.fn()
        .mockResolvedValueOnce(jsonResponse(payload, { status: 200 }))
        .mockRejectedValue(new Error('Overpass offline'));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const fresh = await GET();
      expect(fresh.status).toBe(200);
      expect((await fresh.json()).osmBaseAt).toBe(baseTime);

      const expiry = Date.parse(baseTime) + 7 * day;
      // The response is less than seven days old, but the source is almost seven.
      expect(expiry - start).toBeLessThan(7 * day);
      clock.mockReturnValue(expiry - 1);
      const stale = await GET();
      expect(stale.status).toBe(200);
      expect(stale.headers.get('Cache-Control')).toBe('private, no-store');
      expect((await stale.json()).stale).toBe(true);
      expect(upstream).toHaveBeenCalledTimes(2);

      // Do not keep serving the old building through a subsequent cooldown hit.
      clock.mockReturnValue(expiry);
      const expired = await GET();
      expect(expired.status).toBe(503);
      expect(expired.headers.get('Cache-Control')).toBe('no-store');
      expect((await expired.json()).error).toMatch(/temporarily unavailable/);
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it.each([
    ['missing timestamp', {}],
    ['null timestamp', { timestamp_osm_base: null }],
  ])('rejects an explicit osm3s header with %s instead of caching undated geometry', async (_case, osm3s) => {
    const payload = JSON.stringify({ osm3s, ...JSON.parse(osmPayload) });
    const upstream = vi.fn().mockResolvedValue(jsonResponse(payload, { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const response = await GET();
    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect((await response.json()).error).toMatch(/temporarily unavailable/);
    // Rejected metadata cannot be promoted into a fresh cached campus map.
    expect((await GET()).status).toBe(503);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('retains a dated stale fallback when a later Overpass reply omits its declared replication date', async () => {
    const start = Math.floor(Date.now() / 1000) * 1000;
    const base = new Date(start - 60_000).toISOString().replace('.000Z', 'Z');
    const initialPayload = JSON.stringify({
      osm3s: { timestamp_osm_base: base }, ...JSON.parse(osmPayload),
    });
    const malformedPayload = JSON.stringify({
      osm3s: { copyright: 'OpenStreetMap contributors' }, ...JSON.parse(osmPayload),
    });
    const upstream = vi.fn()
      .mockResolvedValueOnce(jsonResponse(initialPayload, { status: 200 }))
      .mockResolvedValueOnce(jsonResponse(malformedPayload, { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const { GET } = await import('./route');
      const first = await GET();
      expect(first.status).toBe(200);
      const firstBody = await first.json();
      expect(firstBody.osmBaseAt).toBe(base);
      clock.mockReturnValue(start + 25 * 60 * 60 * 1000);
      const fallback = await GET();
      expect(fallback.status).toBe(200);
      expect(fallback.headers.get('Cache-Control')).toBe('private, no-store');
      const body = await fallback.json();
      expect(body.stale).toBe(true);
      expect(body.fetchedAt).toBe(firstBody.fetchedAt);
      expect(body.osmBaseAt).toBe(base);
      expect(body.buildings).toEqual(firstBody.buildings);
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it.each(['older', 'undated'] as const)('preserves the dated snapshot on an %s replication refresh and recovers', async (kind) => {
    const hour = 60 * 60 * 1000;
    const start = Math.floor(Date.now() / 1000) * 1000;
    const stamp = (ms: number) => new Date(ms).toISOString().replace('.000Z', 'Z');
    const initialBase = stamp(start - 60_000);
    const refreshedAt = start + 25 * hour;
    const nextBase = stamp(refreshedAt);
    const geometry = JSON.parse(osmPayload);
    const initial = JSON.stringify({ ...geometry, osm3s: { timestamp_osm_base: initialBase } });
    const downgraded = JSON.stringify({
      ...geometry,
      ...(kind === 'older' ? { osm3s: { timestamp_osm_base: stamp(start - 120_000) } } : {}),
    });
    const recovered = JSON.stringify({ ...geometry, osm3s: { timestamp_osm_base: nextBase } });
    const upstream = vi.fn()
      .mockResolvedValueOnce(jsonResponse(initial))
      .mockResolvedValueOnce(jsonResponse(downgraded, { headers: { 'Retry-After': '3600' } }))
      .mockResolvedValueOnce(jsonResponse(recovered));
    vi.stubGlobal('fetch', upstream);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const { GET } = await import('./route');
      const first = await GET();
      expect(first.status).toBe(200);
      const firstBody = await first.json();
      expect(firstBody.osmBaseAt).toBe(initialBase);
      expect(firstBody.stale).toBe(false);

      clock.mockReturnValue(refreshedAt);
      const fallback = await GET();
      expect(fallback.status).toBe(200);
      expect(fallback.headers.get('Cache-Control')).toBe('private, no-store');
      expect(fallback.headers.get('Retry-After')).toBe('3600');
      expect(await fallback.json()).toEqual({ ...firstBody, stale: true });
      expect(upstream).toHaveBeenCalledTimes(2);
      await GET();
      expect(upstream).toHaveBeenCalledTimes(2);

      clock.mockReturnValue(refreshedAt + hour);
      const fresh = await GET();
      expect(fresh.status).toBe(200);
      expect(await fresh.json()).toMatchObject({ stale: false, osmBaseAt: nextBase });
      expect(upstream).toHaveBeenCalledTimes(3);
    } finally {
      clock.mockRestore();
    }
  });

  it('does not promote a days-old Overpass database state into a new fresh snapshot', async () => {
    const baseTime = new Date(Math.floor(Date.now() / 1000) * 1000 - 3 * 24 * 60 * 60 * 1000)
      .toISOString().replace('.000Z', 'Z');
    const payload = JSON.stringify({
      osm3s: { timestamp_osm_base: baseTime },
      ...JSON.parse(osmPayload),
    });
    const upstream = vi.fn().mockResolvedValue(jsonResponse(payload, { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const first = await GET();
    expect(first.status).toBe(503);
    expect(first.headers.get('Cache-Control')).toBe('no-store');
    expect((await first.json()).error).toMatch(/temporarily unavailable/);
    expect((await GET()).status).toBe(503);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('fails closed on implausible future or malformed Overpass replication metadata', async () => {
    const upstream = vi.fn().mockResolvedValue(jsonResponse(JSON.stringify({
      osm3s: { timestamp_osm_base: '2099-01-01T00:00:00Z' },
      ...JSON.parse(osmPayload),
    }), { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const first = await GET();
    expect(first.status).toBe(503);
    expect(first.headers.get('Cache-Control')).toBe('no-store');
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('reads a real streamed Overpass response and sends an identifiable service header', async () => {
    const mockedFetch = vi.fn().mockResolvedValue(new Response(osmPayload, {
      status: 200, headers: { 'Content-Type': 'application/json' },
    }));
    vi.stubGlobal('fetch', mockedFetch);
    const { GET } = await import('./route');
    const response = await GET();
    expect(response.status).toBe(200);
    expect((await response.json()).buildings).toHaveLength(1);
    expect(mockedFetch.mock.calls[0][1].headers['User-Agent']).toContain('nuni.tw');
  });

  it('does not cache an HTTP 200 response containing duplicate whitelisted OSM way IDs', async () => {
    const original = JSON.parse(osmPayload).elements[0];
    const duplicate = { ...original, tags: { building: 'yes', height: '90' } };
    const payload = JSON.stringify({ elements: [original, duplicate] });
    const mockedFetch = vi.fn().mockResolvedValue(jsonResponse(payload, { status: 200 }));
    vi.stubGlobal('fetch', mockedFetch);
    const { GET } = await import('./route');
    const first = await GET();
    expect(first.status).toBe(503);
    expect(first.headers.get('Cache-Control')).toBe('no-store');
    expect((await first.json()).error).toMatch(/temporarily unavailable/);
    // A malformed duplicate cannot become a cached 24-hour campus volume.
    expect((await GET()).status).toBe(503);
    expect(mockedFetch).toHaveBeenCalledTimes(1);
  });

  it('rejects a partial Overpass JSON result even when the service returns HTTP 200', async () => {
    // Overpass can return 200 + elements + remark on query timeout/memory exhaustion.
    // The partial collection must never become a successful 24-hour cache entry.
    const partial = JSON.stringify({
      ...JSON.parse(osmPayload),
      remark: 'runtime error: Query timed out in "query"',
    });
    const mockedFetch = vi.fn().mockResolvedValue(jsonResponse(partial, { status: 200 }));
    vi.stubGlobal('fetch', mockedFetch);
    const { GET } = await import('./route');
    const first = await GET();
    expect(first.status).toBe(503);
    expect(first.headers.get('Cache-Control')).toBe('no-store');
    expect((await first.json()).error).toMatch(/temporarily unavailable/);
    // Error cooldown must apply; retrying immediately does not repeatedly hit OSM.
    expect((await GET()).status).toBe(503);
    expect(mockedFetch).toHaveBeenCalledTimes(1);
  });

  it.each(['incomplete remark', 'truncated JSON'])(
    'honours Retry-After on HTTP 200 with %s without accepting geometry',
    async (kind) => {
      const start = Math.floor(Date.now() / 1000) * 1000;
      const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
      try {
        // An incomplete result may also omit the replication timestamp.
        // The 200 + remark is a soft upstream failure, not a valid snapshot.
        const incomplete = kind === 'incomplete remark'
          ? JSON.stringify({
            osm3s: {},
            ...JSON.parse(osmPayload),
            remark: 'runtime error: Query timed out',
          })
          : '{"elements":[{"type":"way","id":255784049';
        const upstream = vi.fn()
          .mockResolvedValueOnce(jsonResponse(incomplete, {
            status: 200, headers: { 'Retry-After': '3600' },
          }))
          .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }));
        vi.stubGlobal('fetch', upstream);
        const { GET } = await import('./route');

        const refused = await GET();
        expect(refused.status).toBe(503);
        expect(refused.headers.get('Cache-Control')).toBe('no-store');
        expect(refused.headers.get('Retry-After')).toBe('3600');
        expect((await refused.json()).error).toMatch(/temporarily unavailable/);

        clock.mockReturnValue(start + 11 * 60_000);
        expect((await GET()).headers.get('Retry-After')).toBe('2940');
        expect(upstream).toHaveBeenCalledTimes(1);

        clock.mockReturnValue(start + 60 * 60_000 + 1_000);
        const recovered = await GET();
        expect(recovered.status).toBe(200);
        expect((await recovered.json()).buildings).toHaveLength(1);
        expect(upstream).toHaveBeenCalledTimes(2);
      } finally {
        clock.mockRestore();
      }
    },
  );

  it('preserves dated stale outlines when an HTTP 200 remark requests a longer retry pause', async () => {
    const start = Math.floor(Date.now() / 1000) * 1000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    const day = 24 * 60 * 60 * 1000;
    try {
      const upstream = vi.fn()
        .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }))
        .mockResolvedValueOnce(jsonResponse(JSON.stringify({
          ...JSON.parse(osmPayload),
          remark: 'runtime error: Query timed out',
        }), { status: 200, headers: { 'Retry-After': '3600' } }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');

      const original = await (await GET()).json();
      clock.mockReturnValue(start + day + 1_000);
      const fallback = await GET();
      expect(fallback.status).toBe(200);
      expect(fallback.headers.get('Cache-Control')).toBe('private, no-store');
      expect(fallback.headers.get('Retry-After')).toBe('3600');
      expect(await fallback.json()).toMatchObject({
        stale: true, fetchedAt: original.fetchedAt, buildings: original.buildings,
      });
      clock.mockReturnValue(start + day + 11 * 60_000);
      expect((await GET()).headers.get('Retry-After')).toBe('2941');
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it('keeps the last good snapshot when an HTTP 200 Overpass timeout has partial buildings', async () => {
    const partial = JSON.stringify({
      elements: [{ type: 'way', id: 255784049, geometry: libraryOutline,
        tags: { building: 'yes', height: '90' } }],
      remark: 'runtime error: Query run out of memory',
    });
    const mockedFetch = vi.fn()
      .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }))
      .mockResolvedValueOnce(jsonResponse(partial, { status: 200 }));
    vi.stubGlobal('fetch', mockedFetch);
    const { GET } = await import('./route');
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const initial = await GET();
      expect(initial.status).toBe(200);
      const first = await initial.json();
      expect(first.buildings[0]).toMatchObject({
        poiId: 'pu-library', heightMeters: 12, heightBasis: 'illustrative',
      });

      clock.mockReturnValue(start + 25 * 60 * 60 * 1000);
      const fallback = await GET();
      expect(fallback.status).toBe(200);
      expect(fallback.headers.get('Cache-Control')).toBe('private, no-store');
      const body = await fallback.json();
      expect(body.stale).toBe(true);
      expect(body.fetchedAt).toBe(first.fetchedAt);
      expect(body.buildings).toEqual(first.buildings);
      expect((await GET()).status).toBe(200);
      expect(mockedFetch).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it.each([
    '500001', 'invalid', '', '1e2', '0x10', '2.5', '+10',
    '99999999999999999999999999999999999999999',
  ])(
    'does not leave an oversized or malformed Content-Length body streaming (%s)',
    async (declaredSize) => {
      vi.useFakeTimers();
      let cancelled = 0;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          // Even a small first chunk must not be read when the header already
          // violates our size policy. The cancel itself may never settle.
          controller.enqueue(new Uint8Array([123]));
        },
        cancel() {
          cancelled += 1;
          return new Promise<void>(() => {});
        },
      });
      const upstream = vi.fn().mockResolvedValue(new Response(body, {
        status: 200, headers: { 'Content-Length': declaredSize },
      }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      let settled = false;
      const pending = GET().then((response) => {
        settled = true;
        return response;
      });

      // A known header violation should not wait for the 12-second deadline
      // or for a stalled stream-cancellation promise.
      await vi.advanceTimersByTimeAsync(1_000);
      expect(settled).toBe(true);
      const response = await pending;
      expect(response.status).toBe(503);
      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect(cancelled).toBe(1);
      expect((await GET()).status).toBe(503);
      expect(upstream).toHaveBeenCalledTimes(1);
    },
  );

  it('stops reading oversized streamed responses before buffering the whole payload', async () => {
    let wasCancelled = false;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(500_001));
      },
      cancel() { wasCancelled = true; },
    });
    const text = vi.fn();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      headers: { get: () => null },
      body,
      text,
    }));
    const { GET } = await import('./route');
    expect((await GET()).status).toBe(503);
    expect(wasCancelled).toBe(true);
    expect(text).not.toHaveBeenCalled();
  });

  it('rejects an oversized stream promptly even when cancellation itself never settles', async () => {
    vi.useFakeTimers();
    let cancelCalls = 0;
    const body = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new Uint8Array(500_001));
      },
      cancel() {
        cancelCalls += 1;
        // A misbehaving stream can ignore cancellation indefinitely. Its
        // pending cancel promise must not delay a known oversize rejection.
        return new Promise<void>(() => {});
      },
    });
    const upstream = vi.fn().mockResolvedValue(new Response(body, { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');

    let settledStatus: number | null = null;
    const pending = GET().then((response) => {
      settledStatus = response.status;
      return response;
    });
    // Far less than the 12-second global deadline: failure should happen as
    // soon as the decoded byte limit is exceeded.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(cancelCalls).toBe(1);
    expect(settledStatus).toBe(503);
    const rejected = await pending;
    expect(rejected.headers.get('Cache-Control')).toBe('no-store');
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('ends a never-settling upstream fetch after 12 seconds even if it ignores abort', async () => {
    vi.useFakeTimers();
    const upstream = vi.fn()
      // Simulate a proxy ignoring AbortSignal entirely; this promise never settles.
      .mockImplementationOnce(() => new Promise<Response>(() => {}))
      .mockImplementationOnce(async () => jsonResponse(osmPayload, { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const pending = GET();

    await vi.advanceTimersByTimeAsync(12_000);
    const unavailable = await pending;
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get('Cache-Control')).toBe('no-store');
    expect((await unavailable.json()).error).toMatch(/temporarily unavailable/);
    expect(upstream.mock.calls[0][1].signal.aborted).toBe(true);
    expect((await GET()).status).toBe(503);
    expect(upstream).toHaveBeenCalledTimes(1);

    // Expired shared pending work must not block a later healthy refresh.
    await vi.advanceTimersByTimeAsync(10 * 60 * 1000 + 1);
    const recovered = await GET();
    expect(recovered.status).toBe(200);
    expect((await recovered.json()).buildings).toHaveLength(1);
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it.each([true, false])(
    'discards late Overpass headers without starting a body read (stream: %s)',
    async (stream) => {
      vi.useFakeTimers();
      let resolveHeaders!: (response: Response) => void;
      const cancel = vi.fn(() => new Promise<void>(() => {}));
      const getReader = vi.fn(() => ({
        read: vi.fn(async () => ({ done: true, value: undefined })),
        cancel,
        releaseLock: vi.fn(),
      }));
      const text = vi.fn(async () => osmPayload);
      const upstream = vi.fn()
        .mockImplementationOnce(() => new Promise<Response>((resolve) => { resolveHeaders = resolve; }))
        .mockImplementationOnce(async () => jsonResponse(osmPayload, { status: 200 }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const pending = GET();
      await vi.advanceTimersByTimeAsync(12_000);
      expect((await pending).status).toBe(503);
      expect(upstream.mock.calls[0][1].signal.aborted).toBe(true);

      // A bridge ignoring AbortSignal can still deliver headers after timeout.
      // Cancel its unused body without waiting for an uncooperative cancel().
      resolveHeaders({
        status: 200,
        headers: new Headers({ 'Content-Type': 'application/json' }),
        body: stream ? { cancel, getReader } : null,
        text,
      } as unknown as Response);
      await vi.advanceTimersByTimeAsync(0);
      expect(getReader).not.toHaveBeenCalled();
      expect(text).not.toHaveBeenCalled();
      expect(cancel).toHaveBeenCalledTimes(stream ? 1 : 0);
      expect((await GET()).status).toBe(503);
      expect(upstream).toHaveBeenCalledTimes(1);

      await vi.advanceTimersByTimeAsync(10 * 60 * 1000 + 1);
      const recovered = await GET();
      expect(recovered.status).toBe(200);
      expect((await recovered.json()).buildings).toHaveLength(1);
      expect(upstream).toHaveBeenCalledTimes(2);
    },
  );

  it('does not persist a timed-out non-streaming body after a newer refresh succeeds', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-05T00:00:00.000Z'));
    vi.stubEnv('NUNI_OVERPASS_MIRRORS', '0');
    const directory = mkdtempSync(join(tmpdir(), 'nuni-footprints-'));
    const path = join(directory, 'last-good.json');
    try {
      vi.stubEnv('NUNI_FOOTPRINT_LAST_GOOD_PATH', path);
      let finishBody!: (value: string) => void;
      const text = vi.fn(() => new Promise<string>((resolve) => { finishBody = resolve; }));
      const upstream = vi.fn()
        .mockResolvedValueOnce({
          status: 200, headers: new Headers({ 'Content-Type': 'application/json' }),
          body: null, text,
        })
        .mockImplementationOnce(async () => jsonResponse(osmPayload, { status: 200 }))
        .mockImplementation(async () => new Response('at capacity', { status: 502 }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const pending = GET();
      await vi.advanceTimersByTimeAsync(0);
      expect(text).toHaveBeenCalledOnce();
      await vi.advanceTimersByTimeAsync(12_000);
      expect((await pending).status).toBe(503);

      await vi.advanceTimersByTimeAsync(10 * 60 * 1000 + 1);
      const recovered = await GET();
      expect(recovered.status).toBe(200);
      const original = await recovered.json();
      expect(original.buildings[0].osmVersion).toBe(7);
      const persisted = readFileSync(path, 'utf8');

      // A timed-out adapter delivers an older revision after recovery. It must
      // not replace the winning snapshot in memory OR the restart fallback.
      finishBody(osmPayload.replace('"version":7', '"version":6'));
      await vi.advanceTimersByTimeAsync(0);
      expect(readFileSync(path, 'utf8')).toBe(persisted);
      expect(await (await GET()).json()).toEqual(original);
      expect(upstream).toHaveBeenCalledTimes(2);

      vi.resetModules();
      const restored = await (await import('./route')).GET();
      expect(restored.status).toBe(200);
      expect(await restored.json()).toMatchObject({
        stale: true, fetchedAt: original.fetchedAt, buildings: original.buildings,
      });
      expect(upstream).toHaveBeenCalledTimes(3);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('ends an unresponsive streamed response body after the server deadline', async () => {
    vi.useFakeTimers();
    // Headers arrive, but reading the body never completes and the mock ignores abort.
    const stalled = new ReadableStream<Uint8Array>({
      start() { /* An unresponsive server sends no bytes and never closes. */ },
    });
    const upstream = vi.fn().mockResolvedValue(new Response(stalled, { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const pending = GET();
    await vi.advanceTimersByTimeAsync(12_000);
    const response = await pending;
    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(upstream.mock.calls[0][1].signal.aborted).toBe(true);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it.each([
    { retryAfter: '3600', cooldown: 3600 },
    { retryAfter: '120', cooldown: 600 },
    { retryAfter: null, cooldown: 600 },
  ])('preserves the $cooldown-second cooldown when HTTP 200 headers arrive but the body stalls', async ({ retryAfter, cooldown }) => {
    vi.useFakeTimers();
    const stalled = new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new TextEncoder().encode(osmPayload)); },
      cancel() { return new Promise<void>(() => {}); },
    });
    const upstream = vi.fn()
      .mockResolvedValueOnce(new Response(stalled, {
        status: 200, headers: retryAfter === null ? {} : { 'Retry-After': retryAfter },
      }))
      .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const pending = GET();
    await vi.advanceTimersByTimeAsync(12_000);
    const response = await pending;
    expect(response.status).toBe(503);
    expect(response.headers.get('Retry-After')).toBe(String(cooldown));
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(upstream.mock.calls[0][1].signal.aborted).toBe(true);
    await vi.advanceTimersByTimeAsync((cooldown - 1) * 1000);
    expect((await GET()).headers.get('Retry-After')).toBe('1');
    expect(upstream).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(1000);
    expect((await GET()).status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(2);
  });

  it('cancels a stalled body reader on deadline without accepting a truncated JSON snapshot', async () => {
    vi.useFakeTimers();
    let cancelCalls = 0;
    // This is a syntactically valid JSON chunk, but the stream never ends.
    // Aborting a fetch is not sufficient when an intermediary ignores its signal.
    const stalled = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(new TextEncoder().encode(osmPayload));
      },
      cancel() {
        cancelCalls += 1;
        // A non-cooperative stream may never resolve the cancel promise.
        return new Promise<void>(() => {});
      },
    });
    const upstream = vi.fn().mockResolvedValue(new Response(stalled, { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const pending = GET();

    await vi.advanceTimersByTimeAsync(12_000);
    const response = await pending;
    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(upstream.mock.calls[0][1].signal.aborted).toBe(true);
    expect(cancelCalls).toBe(1);
    // The complete-looking first chunk is not a successful snapshot.
    expect((await GET()).status).toBe(503);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('keeps the server alive when a stalled Overpass reader throws during deadline cancellation', async () => {
    vi.useFakeTimers();
    // An incomplete stream bridge may throw from cancel() rather than return
    // a Promise. The abort event fires inside the 12-second deadline timer.
    const reader = {
      read: vi.fn(() => new Promise<ReadableStreamReadResult<Uint8Array>>(() => {})),
      cancel: vi.fn(() => { throw new Error('stream bridge cancelled synchronously'); }),
      releaseLock: vi.fn(),
    };
    const upstream = vi.fn().mockResolvedValue({
      status: 200,
      headers: new Headers({ 'Content-Type': 'application/json' }),
      body: { getReader: () => reader },
    });
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const pending = GET();
    await vi.advanceTimersByTimeAsync(12_000);
    const response = await pending;
    expect(response.status).toBe(503);
    expect(response.headers.get('Cache-Control')).toBe('no-store');
    expect(reader.cancel).toHaveBeenCalledTimes(1);
    expect(upstream.mock.calls[0][1].signal.aborted).toBe(true);
    expect((await GET()).status).toBe(503);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('keeps the fallback explicit and rate limits repeated upstream failures', async () => {
    const mockedFetch = vi.fn().mockRejectedValue(new Error('timeout'));
    vi.stubGlobal('fetch', mockedFetch);
    const { GET } = await import('./route');
    const first = await GET();
    expect(first.status).toBe(503);
    expect((await first.json()).error).toMatch(/temporarily unavailable/);
    expect((await GET()).status).toBe(503);
    expect(mockedFetch).toHaveBeenCalledTimes(1);
  });

  it('stops serving unverified stale building geometry after seven days of upstream failure', async () => {
    const day = 24 * 60 * 60 * 1000;
    const mockedFetch = vi.fn()
      .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }))
      .mockRejectedValue(new Error('upstream still down'));
    vi.stubGlobal('fetch', mockedFetch);
    const { GET } = await import('./route');
    const start = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(start);
    expect((await GET()).status).toBe(200);

    vi.spyOn(Date, 'now').mockReturnValue(start + 2 * day);
    const stale = await GET();
    expect(stale.status).toBe(200);
    expect((await stale.json()).stale).toBe(true);

    vi.spyOn(Date, 'now').mockReturnValue(start + 8 * day);
    const expired = await GET();
    expect(expired.status).toBe(503);
    expect(expired.headers.get('Cache-Control')).toBe('no-store');
    expect((await expired.json()).error).toMatch(/temporarily unavailable/);
    // We still attempt a controlled upstream refresh instead of extending old data.
    expect(mockedFetch).toHaveBeenCalledTimes(3);
    vi.restoreAllMocks();
  });

  it.each([
    { status: 400, retryAfter: null, cooldown: '86400' },
    { status: 403, retryAfter: null, cooldown: '86400' },
    { status: 406, retryAfter: null, cooldown: '86400' },
    { status: 429, retryAfter: '3600', cooldown: '3600' },
    { status: 503, retryAfter: '3600', cooldown: '3600' },
    { status: 500, retryAfter: null, cooldown: '600' },
  ])('cancels an unread HTTP $status error body without waiting for upstream cancellation', async ({
    status, retryAfter, cooldown,
  }) => {
    vi.useFakeTimers();
    let cancelCalls = 0;
    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        // Headers have arrived, but the rejected response keeps its body open.
        controller.enqueue(new Uint8Array([123]));
      },
      cancel() {
        cancelCalls += 1;
        // A broken proxy may never acknowledge cancellation.
        return new Promise<void>(() => {});
      },
    });
    const upstream = vi.fn().mockResolvedValue(new Response(stream, {
      status,
      headers: retryAfter ? { 'Retry-After': retryAfter } : undefined,
    }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    let result: Response | undefined;
    const pending = GET().then((response) => { result = response; return response; });

    // The error is already known from the headers. Neither a pending cancel
    // nor a never-ending error body should consume the 12-second deadline.
    await vi.advanceTimersByTimeAsync(1_000);
    expect(result?.status).toBe(503);
    const failed = await pending;
    expect(failed.headers.get('Cache-Control')).toBe('no-store');
    const retrySeconds = Number(failed.headers.get('Retry-After'));
    expect(retrySeconds).toBeGreaterThanOrEqual(Number(cooldown) - 1);
    expect(retrySeconds).toBeLessThanOrEqual(Number(cooldown));
    expect(cancelCalls).toBe(1);
    expect((await GET()).status).toBe(503);
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('backs off for 24 hours after an Overpass 406 instead of repeatedly querying a blocked client', async () => {
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const upstream = vi.fn()
        .mockResolvedValueOnce(new Response('client blocked', { status: 406 }))
        .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');

      const blocked = await GET();
      expect(blocked.status).toBe(503);
      expect(blocked.headers.get('Cache-Control')).toBe('no-store');
      expect(blocked.headers.get('Retry-After')).toBe('86400');

      clock.mockReturnValue(start + 11 * 60 * 1000);
      expect((await GET()).headers.get('Retry-After')).toBe('85740');
      clock.mockReturnValue(start + 23 * 60 * 60 * 1000);
      expect((await GET()).status).toBe(503);
      expect(upstream).toHaveBeenCalledTimes(1);

      clock.mockReturnValue(start + 24 * 60 * 60 * 1000 + 1000);
      const recovered = await GET();
      expect(recovered.status).toBe(200);
      expect((await recovered.json()).stale).toBe(false);
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it('keeps an explicitly stale dated snapshot during a 406 access-denial cooldown', async () => {
    const start = Date.now();
    const day = 24 * 60 * 60 * 1000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const upstream = vi.fn()
        .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }))
        .mockResolvedValueOnce(new Response('client blocked', { status: 406 }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');

      const initial = await (await GET()).json();
      clock.mockReturnValue(start + day + 1000);
      const stale = await GET();
      expect(stale.status).toBe(200);
      expect(stale.headers.get('Cache-Control')).toBe('private, no-store');
      expect((await stale.json())).toMatchObject({ stale: true, fetchedAt: initial.fetchedAt });

      clock.mockReturnValue(start + day + 12 * 60 * 60 * 1000);
      const stillStale = await GET();
      expect(stillStale.status).toBe(200);
      expect((await stillStale.json())).toMatchObject({ stale: true, fetchedAt: initial.fetchedAt });
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });


  it.each([206, 408, 500, 502, 520])(
    'honours a one-hour Retry-After on rejected Overpass HTTP %i without accepting partial geometry',
    async (status) => {
      const start = Date.now();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
      try {
        // Synthetic statuses (including 520): no assertion that the live server
        // has emitted them. Valid geometry in a 206 reply must still be refused.
        const upstream = vi.fn()
          .mockResolvedValueOnce(jsonResponse(osmPayload, {
            status, headers: { 'Retry-After': '3600' },
          }))
          .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }));
        vi.stubGlobal('fetch', upstream);
        const { GET } = await import('./route');

        const rejected = await GET();
        expect(rejected.status).toBe(503);
        expect(rejected.headers.get('Cache-Control')).toBe('no-store');
        expect(rejected.headers.get('Retry-After')).toBe('3600');
        expect((await rejected.json()).error).toMatch(/temporarily unavailable/);

        clock.mockReturnValue(start + 11 * 60_000);
        const cooling = await GET();
        expect(cooling.status).toBe(503);
        expect(cooling.headers.get('Retry-After')).toBe('2940');
        expect(upstream).toHaveBeenCalledTimes(1);

        clock.mockReturnValue(start + 60 * 60_000 + 1000);
        const recovered = await GET();
        expect(recovered.status).toBe(200);
        expect((await recovered.json()).buildings).toHaveLength(1);
        expect(upstream).toHaveBeenCalledTimes(2);
      } finally {
        clock.mockRestore();
      }
    },
  );

  it('retains a one-hour Retry-After for HTTP 200 with Content-Range without accepting its JSON', async () => {
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const upstream = vi.fn()
        .mockResolvedValueOnce(jsonResponse(osmPayload, {
          status: 200,
          headers: { 'Content-Range': 'bytes 0-99/200', 'Retry-After': '3600' },
        }))
        .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const rejected = await GET();
      expect(rejected.status).toBe(503);
      expect(rejected.headers.get('Cache-Control')).toBe('no-store');
      expect(rejected.headers.get('Retry-After')).toBe('3600');
      clock.mockReturnValue(start + 11 * 60_000);
      expect((await GET()).headers.get('Retry-After')).toBe('2940');
      expect(upstream).toHaveBeenCalledTimes(1);
      clock.mockReturnValue(start + 60 * 60_000 + 1000);
      expect((await GET()).status).toBe(200);
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it('keeps an existing dated stale snapshot while a failed HTTP 500 requests a one-hour cooldown', async () => {
    const start = Date.now();
    const day = 24 * 60 * 60 * 1000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const upstream = vi.fn()
        .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }))
        .mockResolvedValueOnce(new Response('upstream unavailable', {
          status: 500, headers: { 'Retry-After': '3600' },
        }))
        .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const first = await (await GET()).json();
      expect(first.buildings).toHaveLength(1);
      clock.mockReturnValue(start + day + 1000);
      const stale = await GET();
      expect(stale.status).toBe(200);
      expect(stale.headers.get('Cache-Control')).toBe('private, no-store');
      expect(stale.headers.get('Retry-After')).toBe('3600');
      expect((await stale.json())).toMatchObject({
        stale: true, fetchedAt: first.fetchedAt, buildings: first.buildings,
      });
      clock.mockReturnValue(start + day + 11 * 60_000 + 1000);
      const cooling = await GET();
      expect(cooling.headers.get('Retry-After')).toBe('2940');
      expect((await cooling.json()).stale).toBe(true);
      expect(upstream).toHaveBeenCalledTimes(2);
      clock.mockReturnValue(start + day + 60 * 60_000 + 2000);
      const recovered = await GET();
      expect(recovered.status).toBe(200);
      expect((await recovered.json()).stale).toBe(false);
      expect(upstream).toHaveBeenCalledTimes(3);
    } finally {
      clock.mockRestore();
    }
  });

  it.each([
    {
      label: 'overflowed delta-seconds',
      header: '9'.repeat(350),
      expectedSeconds: 86_400,
      status: 503,
    },
    {
      label: 'zero-padded delta-seconds',
      header: '0'.repeat(350) + '1800',
      expectedSeconds: 1_800,
      status: 502,
    },
  ])('honours $label Retry-After without retrying a busy Overpass service early',
    async ({ header, expectedSeconds, status }) => {
      // Synthetic upstream headers. In particular, converting 350 digits
      // with Number() would overflow and accidentally impose only 600 sec.
      const start = Date.now();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
      try {
        const upstream = vi.fn()
          .mockResolvedValueOnce(new Response('busy', {
            status, headers: { 'Retry-After': header },
          }))
          .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }));
        vi.stubGlobal('fetch', upstream);
        const { GET } = await import('./route');
        const rejected = await GET();
        expect(rejected.status).toBe(503);
        expect(rejected.headers.get('Retry-After')).toBe(String(expectedSeconds));
        expect(rejected.headers.get('Cache-Control')).toBe('no-store');

        clock.mockReturnValue(start + (expectedSeconds - 1) * 1000);
        const blocked = await GET();
        expect(blocked.status).toBe(503);
        expect(blocked.headers.get('Retry-After')).toBe('1');
        expect(upstream).toHaveBeenCalledTimes(1);

        clock.mockReturnValue(start + (expectedSeconds + 1) * 1000);
        const recovered = await GET();
        expect(recovered.status).toBe(200);
        expect((await recovered.json()).buildings).toHaveLength(1);
        expect(upstream).toHaveBeenCalledTimes(2);
      } finally {
        clock.mockRestore();
      }
    });

  it.each([
    { status: 429, headers: {}, cooldown: 3600 },
    { status: 403, headers: {}, cooldown: 86400 },
    { status: 200, headers: { 'Content-Range': 'bytes 0-99/200' }, cooldown: 3600 },
    { status: 200, headers: { 'Content-Type': 'text/html' }, cooldown: 3600 },
    { status: 200, headers: { 'Content-Length': '0' }, cooldown: 3600 },
  ])('preserves the $cooldown second cooldown when cancelling unread HTTP $status throws', async ({
    status, headers, cooldown,
  }) => {
    vi.useFakeTimers();
    const cancel = vi.fn(() => { throw new Error('stream bridge cleanup failed'); });
    const getReader = vi.fn();
    const responseHeaders = new Headers({ 'Content-Type': 'application/json', 'Retry-After': '3600' });
    for (const [name, value] of Object.entries(headers)) {
      if (typeof value === 'string') responseHeaders.set(name, value);
    }
    const upstream = vi.fn().mockResolvedValue({
      status,
      headers: responseHeaders,
      body: { cancel, getReader },
    });
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const failed = await GET();
    expect(failed.status).toBe(503);
    expect(failed.headers.get('Cache-Control')).toBe('no-store');
    expect(failed.headers.get('Retry-After')).toBe(String(cooldown));
    expect(cancel).toHaveBeenCalledOnce();
    expect(getReader).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(660_000);
    const cooling = await GET();
    expect(cooling.status).toBe(503);
    expect(cooling.headers.get('Retry-After')).toBe(String(cooldown - 660));
    expect(upstream).toHaveBeenCalledTimes(1);
  });

  it('obeys a one-hour Overpass 429 Retry-After rather than retrying after ten minutes', async () => {
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const upstream = vi.fn()
        .mockResolvedValueOnce(new Response('rate limited', {
          status: 429, headers: { 'Retry-After': '3600' },
        }))
        .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const first = await GET();
      expect(first.status).toBe(503);
      expect(first.headers.get('Cache-Control')).toBe('no-store');
      expect(first.headers.get('Retry-After')).toBe('3600');

      clock.mockReturnValue(start + 11 * 60 * 1000);
      const cooling = await GET();
      expect(cooling.status).toBe(503);
      expect(cooling.headers.get('Retry-After')).toBe('2940');
      expect(upstream).toHaveBeenCalledTimes(1);

      clock.mockReturnValue(start + 60 * 60 * 1000 + 1000);
      expect((await GET()).status).toBe(200);
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it('keeps a dated stale OSM snapshot during an HTTP-date Retry-After from an overloaded endpoint', async () => {
    const start = Math.floor(Date.now() / 1000) * 1000;
    const day = 24 * 60 * 60 * 1000;
    const refreshAt = start + day + 60 * 60 * 1000;
    const retryAfter = new Date(refreshAt + 90 * 60 * 1000).toUTCString();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const upstream = vi.fn()
        .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }))
        .mockResolvedValueOnce(new Response('overloaded', {
          status: 503, headers: { 'Retry-After': retryAfter },
        }))
        .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const initial = await (await GET()).json();
      clock.mockReturnValue(refreshAt);
      const stale = await GET();
      expect(stale.status).toBe(200);
      expect(stale.headers.get('Cache-Control')).toBe('private, no-store');
      expect(stale.headers.get('Retry-After')).toBe('5400');
      expect((await stale.json()).fetchedAt).toBe(initial.fetchedAt);

      clock.mockReturnValue(refreshAt + 60 * 60 * 1000);
      const coolingResponse = await GET();
      expect(coolingResponse.headers.get('Retry-After')).toBe('1800');
      const stillStale = await coolingResponse.json();
      expect(stillStale.stale).toBe(true);
      expect(stillStale.fetchedAt).toBe(initial.fetchedAt);
      expect(upstream).toHaveBeenCalledTimes(2);

      clock.mockReturnValue(refreshAt + 91 * 60 * 1000);
      const recovered = await GET();
      expect(recovered.status).toBe(200);
      expect((await recovered.json()).stale).toBe(false);
      expect(upstream).toHaveBeenCalledTimes(3);
    } finally {
      clock.mockRestore();
    }
  });

  it('returns a dated stale snapshot if the upstream later goes away', async () => {
    const firstFetch = vi.fn()
      .mockResolvedValueOnce({ ok: true,
      status: 200, headers: { get: () => null }, text: async () => osmPayload })
      .mockRejectedValueOnce(new Error('upstream down'));
    vi.stubGlobal('fetch', firstFetch);
    const { GET } = await import('./route');
    const start = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(start);
    expect((await GET()).status).toBe(200);
    vi.spyOn(Date, 'now').mockReturnValue(start + 25 * 60 * 60 * 1000);
    const response = await GET();
    expect(response.status).toBe(200);
    expect((await response.json()).stale).toBe(true);
    expect(firstFetch).toHaveBeenCalledTimes(2);
    vi.restoreAllMocks();
  });
  it.each([
    {
      label: 'ISO calendar date instead of an HTTP-date',
      headers: { 'Retry-After': '2099-01-01' },
    },
    {
      label: 'nonstandard long-weekday date without RFC 850 hyphens',
      headers: { 'Retry-After': 'Sunday, 15 Nov 2026 23:00:00 GMT' },
    },
    {
      label: 'non-HTTP origin Date that would inflate a legitimate retry to a day',
      headers: {
        Date: '2000-01-01',
        'Retry-After': new Date(Date.parse('2026-11-15T01:00:00Z')).toUTCString(),
      },
    },
  ])('does not trust $label when deciding the public Overpass retry window',
    async ({ headers }) => {
      // Synthetic proxy headers, not observations from the live Overpass API.
      // The local clock is already 90 minutes ahead of the nominal origin.
      // Bad date formats should use the ordinary 10-minute safety backoff,
      // rather than locking all campus users out for up to 24 hours.
      const start = Date.parse('2026-11-15T01:30:00Z');
      const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
      try {
        const upstreamHeaders = new Headers();
        for (const [name, value] of Object.entries(headers)) {
          if (typeof value === 'string') upstreamHeaders.set(name, value);
        }
        const upstream = vi.fn()
          .mockResolvedValueOnce(new Response('overloaded', { status: 503, headers: upstreamHeaders }))
          .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }));
        vi.stubGlobal('fetch', upstream);
        const { GET } = await import('./route');

        const rejected = await GET();
        expect(rejected.status).toBe(503);
        expect(rejected.headers.get('Retry-After')).toBe('600');
        expect(rejected.headers.get('Cache-Control')).toBe('no-store');

        clock.mockReturnValue(start + 9 * 60_000);
        expect((await GET()).headers.get('Retry-After')).toBe('60');
        expect(upstream).toHaveBeenCalledTimes(1);
        clock.mockReturnValue(start + 10 * 60_000 + 1_000);
        const recovered = await GET();
        expect(recovered.status).toBe(200);
        expect((await recovered.json()).buildings).toHaveLength(1);
        expect(upstream).toHaveBeenCalledTimes(2);
      } finally {
        clock.mockRestore();
      }
    });

  it('uses the HTTP RFC 850 year window rather than Date.parse for a 2050 Retry-After', async () => {
    // In December 2049, year "50" is 2050 (one hour away), not 1950.
    // Node Date.parse instead interprets 01-Jan-50 as 1950 and sees the
    // wrong weekday, silently collapsing the provider backoff to 10 minutes.
    const start = Date.parse('2049-12-31T23:00:00Z');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const upstream = vi.fn()
        .mockResolvedValueOnce(new Response('busy', {
          status: 503, headers: { 'Retry-After': 'Saturday, 01-Jan-50 00:00:00 GMT' },
        }))
        .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const rejected = await GET();
      expect(rejected.status).toBe(503);
      expect(rejected.headers.get('Retry-After')).toBe('3600');
      clock.mockReturnValue(start + 59 * 60_000);
      expect((await GET()).headers.get('Retry-After')).toBe('60');
      expect(upstream).toHaveBeenCalledTimes(1);
      clock.mockReturnValue(start + 60 * 60_000 + 1000);
      expect((await GET()).status).toBe(200);
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it.each([
    {
      label: 'just beyond fifty full years',
      retryAfter: 'Monday, 23-Nov-76 00:00:00 GMT',
      expectedCooldown: '600',
    },
    {
      label: 'still inside fifty full years',
      retryAfter: 'Saturday, 21-Nov-76 00:00:00 GMT',
      expectedCooldown: '86400',
    },
  ])('resolves an RFC 850 date $label by the whole 50-year deadline', async ({
    retryAfter, expectedCooldown,
  }) => {
    // At 2026-11-22, 2076-11-23 is >50 years in the future and must
    // become 1976-11-23; its weekday is Tuesday, not Monday. The old
    // year-only pivot would falsely accept 2076 and back off for a day.
    // 2076-11-21 remains within 50 calendar years and is still valid.
    const start = Date.parse('2026-11-22T00:00:00Z');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const upstream = vi.fn().mockResolvedValue(new Response('busy', {
        status: 503, headers: { 'Retry-After': retryAfter },
      }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const rejected = await GET();
      expect(rejected.status).toBe(503);
      expect(rejected.headers.get('Retry-After')).toBe(expectedCooldown);
      expect(rejected.headers.get('Cache-Control')).toBe('no-store');
      expect((await GET()).status).toBe(503);
      expect(upstream).toHaveBeenCalledTimes(1);
    } finally {
      clock.mockRestore();
    }
  });

  it('keeps a one-hour cooldown for a zero-padded asctime Retry-After and Date', async () => {
    // merge-base cooled for 3600 s here; rejecting the two-digit day dropped it to 600 s.
    const serverNow = Date.parse('2026-11-02T00:00:00Z');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(serverNow);
    try {
      const upstream = vi.fn().mockResolvedValue(new Response('busy', {
        status: 503,
        headers: { Date: 'Mon Nov 02 00:00:00 2026', 'Retry-After': 'Mon Nov 02 01:00:00 2026' },
      }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const rejected = await GET();
      expect(rejected.status).toBe(503);
      expect(rejected.headers.get('Retry-After')).toBe('3600');
      clock.mockReturnValue(serverNow + 30 * 60_000);
      expect((await GET()).status).toBe(503);
      expect(upstream).toHaveBeenCalledTimes(1);
    } finally {
      clock.mockRestore();
    }
  });

  it.each([
    ['wrong weekday', 'Tue Nov 02 01:00:00 2026'],
    ['impossible day', 'Mon Nov 31 01:00:00 2026'],
    ['unpadded day', 'Mon Nov 2 01:00:00 2026'],
  ])('does not trust an asctime Retry-After with a %s', async (_label, retryAfter) => {
    const serverNow = Date.parse('2026-11-02T00:00:00Z');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(serverNow);
    try {
      vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('busy', {
        status: 503, headers: { 'Retry-After': retryAfter },
      })));
      const { GET } = await import('./route');
      const rejected = await GET();
      expect(rejected.status).toBe(503);
      expect(rejected.headers.get('Retry-After')).toBe('600');
    } finally {
      clock.mockRestore();
    }
  });

  it.each([
    ['IMF-fixdate', 'Sun, 15 Nov 2026 23:00:00 GMT', 15],
    ['RFC 850', 'Sunday, 15-Nov-26 23:00:00 GMT', 15],
    ['asctime', 'Sun Nov 15 23:00:00 2026', 15],
    ['asctime with a space-padded day', 'Sun Nov  8 23:00:00 2026', 8],
    ['asctime with a zero-padded day', 'Sun Nov 08 23:00:00 2026', 8],
  ])('honours %s HTTP-date Retry-After in Asia/Taipei', async (_format, retryAfter, day) => {
    vi.stubEnv('TZ', 'Asia/Taipei');
    const start = Date.UTC(2026, 10, day, 1, 30);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      expect(new Date(start).getTimezoneOffset()).toBe(-480);
      const upstream = vi.fn()
        .mockResolvedValueOnce(new Response('busy', {
          status: 503, headers: { 'Retry-After': retryAfter },
        }))
        .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const rejected = await GET();
      expect(rejected.status).toBe(503);
      expect(rejected.headers.get('Retry-After')).toBe('77400');
      clock.mockReturnValue(start + 10 * 60_000);
      expect((await GET()).status).toBe(503);
      expect(upstream).toHaveBeenCalledTimes(1);
      clock.mockReturnValue(start + 77401 * 1000);
      expect((await GET()).status).toBe(200);
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
      vi.unstubAllEnvs();
    }
  });

  it.each([
    { label: 'HTTP 503', mode: 'error' },
    { label: 'HTTP 200 Content-Range', mode: 'range' },
    { label: 'HTTP 200 Overpass remark', mode: 'remark' },
    { label: 'HTTP 200 truncated JSON', mode: 'truncated' },
  ])('preserves the origin-relative Retry-After when the app clock is ahead: $label', async ({ mode }) => {
    // The simulated host is 90 minutes ahead of the Overpass server. An
    // HTTP-date 60 minutes ahead of the server's Date is already in the host's
    // past. Without the origin Date comparison we retry after only 10 minutes.
    const serverNow = Date.parse('2026-11-15T00:00:00Z');
    const localNow = serverNow + 90 * 60_000;
    const headers = {
      Date: new Date(serverNow).toUTCString(),
      'Retry-After': new Date(serverNow + 60 * 60_000).toUTCString(),
    };
    const clock = vi.spyOn(Date, 'now').mockReturnValue(localNow);
    try {
      const bad = mode === 'error'
        ? new Response('overloaded', { status: 503, headers })
        : mode === 'range'
          ? jsonResponse(osmPayload, { status: 200,
              headers: { ...headers, 'Content-Range': 'bytes 0-99/200' } })
          : mode === 'remark'
            ? jsonResponse(JSON.stringify({ remark: 'runtime error: timeout', elements: [] }), {
                status: 200, headers,
              })
            : jsonResponse('{"elements":[', { status: 200, headers });
      const upstream = vi.fn()
        .mockResolvedValueOnce(bad)
        .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const rejected = await GET();
      expect(rejected.status).toBe(503);
      expect(rejected.headers.get('Cache-Control')).toBe('no-store');
      expect(rejected.headers.get('Retry-After')).toBe('3600');
      clock.mockReturnValue(localNow + 11 * 60_000);
      const cooling = await GET();
      expect(cooling.status).toBe(503);
      expect(cooling.headers.get('Retry-After')).toBe('2940');
      expect(upstream).toHaveBeenCalledTimes(1);
      clock.mockReturnValue(localNow + 60 * 60_000 + 1000);
      const recovered = await GET();
      expect(recovered.status).toBe(200);
      expect((await recovered.json()).buildings).toHaveLength(1);
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it('never shortens an HTTP-date cooldown when the app clock is behind the OSM service', async () => {
    // On a host 90 minutes behind, the local deadline is longer than the
    // server-relative one. Keep the longer deadline, capped at 24 hours.
    const serverNow = Date.parse('2026-11-15T00:00:00Z');
    const localNow = serverNow - 90 * 60_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(localNow);
    try {
      const upstream = vi.fn()
        .mockResolvedValueOnce(new Response('busy', {
          status: 429,
          headers: {
            Date: new Date(serverNow).toUTCString(),
            'Retry-After': new Date(serverNow + 60 * 60_000).toUTCString(),
          },
        }))
        .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      expect((await GET()).headers.get('Retry-After')).toBe('9000');
      clock.mockReturnValue(localNow + 60 * 60_000 + 1000);
      expect((await GET()).status).toBe(503);
      expect(upstream).toHaveBeenCalledTimes(1);
      clock.mockReturnValue(localNow + 9001 * 1000);
      expect((await GET()).status).toBe(200);
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it.each([
    { emptyChunks: 8191, expectedStatus: 200 },
    { emptyChunks: 8192, expectedStatus: 503 },
  ])('bounds a synthetic Overpass stream with $emptyChunks empty chunks', async ({ emptyChunks, expectedStatus }) => {
    // A stream that resolves thousands of zero-byte reads can monopolize the
    // microtask queue without hitting the 500 KB byte ceiling. Use a scripted
    // reader to verify both sides of the 8,192-chunk boundary deterministically.
    // No public Overpass request or real building measurement is involved.
    let reads = 0;
    const reader = {
      read: vi.fn(async () => {
        const index = reads++;
        if (index < emptyChunks) return { done: false, value: new Uint8Array(0) };
        if (index === emptyChunks) {
          return { done: false, value: new TextEncoder().encode(osmPayload) };
        }
        return { done: true, value: undefined };
      }),
      cancel: vi.fn(async () => {}),
      releaseLock: vi.fn(),
    };
    const upstream = vi.fn().mockResolvedValue({
      status: 200,
      headers: new Headers(),
      body: { getReader: () => reader },
    });
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');

    const first = await GET();
    expect(first.status).toBe(expectedStatus);
    expect(reads).toBe(8193);
    expect(reader.releaseLock).toHaveBeenCalledTimes(1);
    if (expectedStatus === 200) {
      expect((await first.json()).buildings).toHaveLength(1);
      expect(reader.cancel).not.toHaveBeenCalled();
    } else {
      expect(first.headers.get('Cache-Control')).toBe('no-store');
      expect((await first.json()).error).toMatch(/temporarily unavailable/);
      expect(reader.cancel).toHaveBeenCalledTimes(1);
    }
    // Valid snapshots are reused and rejected streams remain in cooldown.
    // Neither case is allowed to trigger a second upstream query.
    expect((await GET()).status).toBe(expectedStatus);
    expect(upstream).toHaveBeenCalledTimes(1);
  });


  it('cooperatively yields during many immediately resolved Overpass chunks', async () => {
    // Synthetic ReadableStream reader: 256 empty chunks plus one valid JSON
    // chunk are under both the absolute chunk and byte limits. They must not
    // monopolize Node's microtask queue until completion.
    let reads = 0;
    const reader = {
      read: vi.fn(async () => {
        const index = reads++;
        if (index < 256) return { done: false, value: new Uint8Array(0) };
        if (index === 256) {
          return { done: false, value: new TextEncoder().encode(osmPayload) };
        }
        return { done: true, value: undefined };
      }),
      cancel: vi.fn(async () => {}),
      releaseLock: vi.fn(),
    };
    const upstream = vi.fn().mockResolvedValue({
      status: 200,
      headers: new Headers(),
      body: { getReader: () => reader },
    });
    vi.stubGlobal('fetch', upstream);
    const eventLoopYields = vi.spyOn(globalThis, 'setImmediate');
    try {
      const { GET } = await import('./route');
      const response = await GET();
      expect(response.status).toBe(200);
      expect((await response.json()).buildings).toHaveLength(1);
      expect(reads).toBe(258);
      // Every 128 non-final chunks must allow timers and other I/O to run.
      expect(eventLoopYields.mock.calls.length).toBeGreaterThanOrEqual(2);
      expect(reader.cancel).not.toHaveBeenCalled();
      expect(reader.releaseLock).toHaveBeenCalledTimes(1);
      expect(upstream).toHaveBeenCalledTimes(1);
    } finally {
      eventLoopYields.mockRestore();
    }
  });

  it('honours upstream Retry-After on HTTP 200 with an empty verified building set', async () => {
    // Synthetic 200 + valid JSON, but no verified building ways: never cache
    // the empty result or ignore an explicit provider backoff request.
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const upstream = vi.fn()
        .mockResolvedValueOnce(jsonResponse(JSON.stringify({ elements: [] }), {
          status: 200, headers: { 'Retry-After': '3600' },
        }))
        .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');

      const unavailable = await GET();
      expect(unavailable.status).toBe(503);
      expect(unavailable.headers.get('Cache-Control')).toBe('no-store');
      expect(unavailable.headers.get('Retry-After')).toBe('3600');
      expect((await unavailable.json()).error).toMatch(/temporarily unavailable/);

      clock.mockReturnValue(start + 11 * 60_000);
      const cooling = await GET();
      expect(cooling.status).toBe(503);
      expect(cooling.headers.get('Retry-After')).toBe('2940');
      expect(upstream).toHaveBeenCalledTimes(1);

      clock.mockReturnValue(start + 60 * 60_000 + 1_000);
      const recovered = await GET();
      expect(recovered.status).toBe(200);
      expect((await recovered.json()).buildings).toHaveLength(1);
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it.each([
    ['declared empty', '0', ''],
    ['declared oversized', '500001', '{'],
  ])('respects Retry-After for HTTP 200 with %s framing instead of retrying in ten minutes',
    async (_case, contentLength, responseBody) => {
      // Synthetic upstream: the status is 200, but the declared body cannot
      // represent a complete OSM snapshot. The retry header still applies.
      const start = Date.now();
      const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
      try {
        const upstream = vi.fn()
          .mockResolvedValueOnce(jsonResponse(responseBody, {
            status: 200,
            headers: { 'Content-Length': contentLength, 'Retry-After': '3600' },
          }))
          .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }));
        vi.stubGlobal('fetch', upstream);
        const { GET } = await import('./route');

        const failed = await GET();
        expect(failed.status).toBe(503);
        expect(failed.headers.get('Cache-Control')).toBe('no-store');
        expect(failed.headers.get('Retry-After')).toBe('3600');
        expect((await failed.json()).error).toMatch(/temporarily unavailable/);

        clock.mockReturnValue(start + 11 * 60_000);
        const cooling = await GET();
        expect(cooling.status).toBe(503);
        expect(cooling.headers.get('Retry-After')).toBe('2940');
        expect(upstream).toHaveBeenCalledTimes(1);

        clock.mockReturnValue(start + 60 * 60_000 + 1_000);
        const recovered = await GET();
        expect(recovered.status).toBe(200);
        expect((await recovered.json()).buildings).toHaveLength(1);
        expect(upstream).toHaveBeenCalledTimes(2);
      } finally {
        clock.mockRestore();
      }
    },
  );

  it('keeps a valid HTTP 200 cooldown after the OSM replication freshness deadline', async () => {
    const start = Math.floor(Date.now() / 1000) * 1000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const payload = JSON.stringify({
        osm3s: {
          timestamp_osm_base: new Date(start - (47 * 60 + 30) * 60_000)
            .toISOString().replace('.000Z', 'Z'),
        },
        ...JSON.parse(osmPayload),
      });
      const renewed = JSON.stringify({
        osm3s: {
          timestamp_osm_base: new Date(start).toISOString().replace('.000Z', 'Z'),
        },
        ...JSON.parse(osmPayload),
      });
      const upstream = vi.fn()
        .mockResolvedValueOnce(jsonResponse(payload, {
          status: 200, headers: { 'Retry-After': '3600' },
        }))
        .mockResolvedValueOnce(jsonResponse(renewed, { status: 200 }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const initial = await GET();
      expect(initial.status).toBe(200);
      const original = await initial.json();
      expect(original.stale).toBe(false);
      expect(initial.headers.get('Cache-Control')).toBe('public, max-age=0, s-maxage=1800');

      clock.mockReturnValue(start + 30 * 60_000 + 1_000);
      const fallback = await GET();
      expect(fallback.status).toBe(200);
      expect(fallback.headers.get('Cache-Control')).toBe('private, no-store');
      expect(fallback.headers.get('Retry-After')).toBe('1799');
      const body = await fallback.json();
      expect(body.stale).toBe(true);
      expect(body.fetchedAt).toBe(original.fetchedAt);
      expect(body.osmBaseAt).toBe(original.osmBaseAt);
      expect(body.buildings).toEqual(original.buildings);
      expect(upstream).toHaveBeenCalledTimes(1);

      clock.mockReturnValue(start + 60 * 60_000);
      const recovered = await GET();
      expect(recovered.status).toBe(200);
      expect((await recovered.json()).stale).toBe(false);
      expect(recovered.headers.get('Retry-After')).toBeNull();
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it('still accepts valid HTTP 200 geometry when Retry-After happens to be present', async () => {
    const upstream = vi.fn().mockResolvedValue(jsonResponse(osmPayload, {
      status: 200, headers: { 'Retry-After': '3600' },
    }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const response = await GET();
    expect(response.status).toBe(200);
    expect((await response.json()).buildings).toHaveLength(1);
    expect((await GET()).status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(1);
  });



  it.each([
    { label: 'malformed replication header', osm3s: 'not-an-object', retryAfter: '3600', cooldown: 3600 },
    { label: 'missing replication timestamp', osm3s: {}, retryAfter: '3600', cooldown: 3600 },
    { label: 'invalid replication timestamp without provider cooldown',
      osm3s: { timestamp_osm_base: '2026-11-18T99:00:00Z' }, retryAfter: null, cooldown: 600 },
  ])('fails closed on $label and preserves the correct retry window', async ({ osm3s, retryAfter, cooldown }) => {
    // Synthetic upstream: a valid JSON document with a known building must not
    // bypass a broken replication header or ignore the operator's Retry-After.
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const upstream = vi.fn()
        .mockResolvedValueOnce(jsonResponse(JSON.stringify({
          osm3s, elements: JSON.parse(osmPayload).elements,
        }), {
          status: 200,
          headers: retryAfter === null ? {} : { 'Retry-After': retryAfter },
        }))
        .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const rejected = await GET();
      expect(rejected.status).toBe(503);
      expect(rejected.headers.get('Cache-Control')).toBe('no-store');
      expect(rejected.headers.get('Retry-After')).toBe(String(cooldown));
      expect((await rejected.json()).error).toMatch(/temporarily unavailable/);

      clock.mockReturnValue(start + (cooldown - 60) * 1000);
      const cooling = await GET();
      expect(cooling.status).toBe(503);
      expect(cooling.headers.get('Retry-After')).toBe('60');
      expect(upstream).toHaveBeenCalledTimes(1);

      clock.mockReturnValue(start + (cooldown + 1) * 1000);
      const recovered = await GET();
      expect(recovered.status).toBe(200);
      expect((await recovered.json()).buildings).toHaveLength(1);
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });


  it.each([
    { ageOffsetSeconds: -1, expectedStatus: 200 },
    { ageOffsetSeconds: 0, expectedStatus: 503 },
    { ageOffsetSeconds: 1, expectedStatus: 503 },
  ])('honours provider backoff at the 48-hour replication boundary ($ageOffsetSeconds seconds)', async ({
    ageOffsetSeconds, expectedStatus,
  }) => {
    const start = Date.parse('2026-11-27T12:00:00Z');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const timestamp = new Date(start - 48 * 60 * 60_000 - ageOffsetSeconds * 1000)
        .toISOString().replace('.000Z', 'Z');
      const upstream = vi.fn()
        .mockResolvedValueOnce(jsonResponse(JSON.stringify({
          ...JSON.parse(osmPayload),
          osm3s: { timestamp_osm_base: timestamp },
        }), { status: 200, headers: { 'Retry-After': '3600' } }))
        .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');

      const response = await GET();
      expect(response.status).toBe(expectedStatus);
      if (expectedStatus === 200) {
        expect(response.headers.get('Cache-Control')).toBe('public, max-age=0, s-maxage=1');
        expect(await response.json()).toMatchObject({ stale: false, osmBaseAt: timestamp });
        expect(upstream).toHaveBeenCalledOnce();
        return;
      }

      expect(response.headers.get('Cache-Control')).toBe('no-store');
      expect(response.headers.get('Retry-After')).toBe('3600');
      clock.mockReturnValue(start + 11 * 60_000);
      const cooling = await GET();
      expect(cooling.status).toBe(503);
      expect(cooling.headers.get('Retry-After')).toBe('2940');
      expect(upstream).toHaveBeenCalledOnce();

      clock.mockReturnValue(start + 3601 * 1000);
      const recovered = await GET();
      expect(recovered.status).toBe(200);
      expect((await recovered.json()).buildings).toHaveLength(1);
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
    }
  });

  it('fails over from a capacity 502 to the next fixed Overpass interpreter', async () => {
    vi.stubEnv('NUNI_OVERPASS_MIRRORS', '1');
    const upstream = vi.fn()
      .mockResolvedValueOnce(new Response('# 502 Gateway Timeout', {
        status: 502, headers: { 'Content-Type': 'text/plain' },
      }))
      .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const response = await GET();
    expect(response.status).toBe(200);
    expect((await response.json()).buildings).toHaveLength(1);
    expect(upstream).toHaveBeenCalledTimes(2);
    expect(new URL(String(upstream.mock.calls[0][0])).href).toBe(OVERPASS_INTERPRETERS[0]);
    expect(new URL(String(upstream.mock.calls[1][0])).href).toBe(OVERPASS_INTERPRETERS[1]);
    expect(upstream.mock.calls.every(([, init]) => init.method === 'POST')).toBe(true);
    expect(upstream.mock.calls.every(([, init]) => init.redirect === 'error')).toBe(true);
    expect(upstream.mock.calls[0][1].headers['User-Agent']).toContain('nuni.tw');
  });

  it('does not retry any interpreter during cooldown after every mirror fails', async () => {
    vi.stubEnv('NUNI_OVERPASS_MIRRORS', '1');
    const upstream = vi.fn().mockResolvedValue(new Response('at capacity', {
      status: 502, headers: { 'Content-Type': 'text/plain' },
    }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const rejected = await GET();
    expect(rejected.status).toBe(503);
    expect(rejected.headers.get('Retry-After')).toBe('600');
    expect((await GET()).status).toBe(503);
    expect(upstream).toHaveBeenCalledTimes(OVERPASS_INTERPRETERS.length);
    expect(upstream.mock.calls.map(([url]) => String(url))).toEqual([...OVERPASS_INTERPRETERS]);
  });

  it('reloads a dated last-good snapshot after the process cache is empty', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'nuni-footprints-'));
    const path = join(directory, 'last-good.json');
    const fetchedAt = '2026-12-03T08:00:00.000Z';
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(fetchedAt));
    try {
      vi.stubEnv('NUNI_FOOTPRINT_LAST_GOOD_PATH', path);
      const upstream = vi.fn()
        .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }))
        .mockResolvedValue(new Response('at capacity', { status: 502 }));
      vi.stubGlobal('fetch', upstream);
      const first = await (await import('./route')).GET();
      expect(first.status).toBe(200);
      const original = await first.json();
      expect(original.stale).toBe(false);
      expect(original.fetchedAt).toBe(fetchedAt);

      vi.resetModules();
      clock.mockReturnValue(Date.parse(fetchedAt) + 2 * 60 * 1000);
      vi.stubEnv('NUNI_FOOTPRINT_LAST_GOOD_PATH', path);
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const restored = await GET();
      expect(restored.status).toBe(200);
      expect(await restored.json()).toMatchObject({
        stale: true, fetchedAt, buildings: original.buildings,
      });
      expect(restored.headers.get('Cache-Control')).toBe('private, no-store');
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('retains a successful provider Retry-After across a process restart without renewing it', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'nuni-footprints-'));
    const path = join(directory, 'last-good.json');
    const start = Date.parse('2026-12-03T08:00:00Z');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      vi.stubEnv('NUNI_FOOTPRINT_LAST_GOOD_PATH', path);
      const upstream = vi.fn()
        .mockResolvedValueOnce(jsonResponse(osmPayload, {
          status: 200, headers: { 'Retry-After': '3600' },
        }))
        .mockImplementation(async () => jsonResponse(osmPayload, { status: 200 }));
      vi.stubGlobal('fetch', upstream);
      const first = await (await import('./route')).GET();
      expect(first.status).toBe(200);
      const original = await first.json();
      expect(original.stale).toBe(false);
      expect(JSON.parse(readFileSync(path, 'utf8')).retryUntil).toBe(start + 3600_000);

      vi.resetModules();
      clock.mockReturnValue(start + 120_000);
      const { GET } = await import('./route');
      const restored = await GET();
      expect(restored.status).toBe(200);
      expect(restored.headers.get('Cache-Control')).toBe('private, no-store');
      expect(restored.headers.get('Retry-After')).toBe('3480');
      expect(await restored.json()).toMatchObject({
        stale: true, fetchedAt: original.fetchedAt, buildings: original.buildings,
      });
      expect(upstream).toHaveBeenCalledTimes(1);

      clock.mockReturnValue(start + 3600_000);
      const refreshed = await GET();
      expect(refreshed.status).toBe(200);
      expect(refreshed.headers.get('Retry-After')).toBeNull();
      expect((await refreshed.json()).stale).toBe(false);
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('retains a failed refresh Retry-After across restart without changing the old geometry date', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'nuni-footprints-'));
    const path = join(directory, 'last-good.json');
    const start = Date.parse('2026-12-03T08:00:00Z');
    const failureAt = start + 25 * 3600_000;
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      vi.stubEnv('NUNI_FOOTPRINT_LAST_GOOD_PATH', path);
      vi.stubEnv('NUNI_OVERPASS_MIRRORS', '0');
      const upstream = vi.fn()
        .mockImplementationOnce(async () => jsonResponse(osmPayload, { status: 200 }))
        .mockResolvedValueOnce(new Response('busy', {
          status: 429, headers: { 'Retry-After': '3600' },
        }))
        .mockImplementation(async () => jsonResponse(osmPayload, { status: 200 }));
      vi.stubGlobal('fetch', upstream);
      const initial = await (await import('./route')).GET();
      const original = await initial.json();
      clock.mockReturnValue(failureAt);
      const failed = await (await import('./route')).GET();
      expect(failed.status).toBe(200);
      expect(failed.headers.get('Retry-After')).toBe('3600');
      expect(await failed.json()).toMatchObject({
        stale: true, fetchedAt: original.fetchedAt, buildings: original.buildings,
      });
      expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({
        fetchedAt: original.fetchedAt, retryObservedAt: failureAt,
        retryUntil: failureAt + 3600_000,
      });

      vi.resetModules();
      clock.mockReturnValue(failureAt + 120_000);
      const { GET } = await import('./route');
      const restored = await GET();
      expect(restored.status).toBe(200);
      expect(restored.headers.get('Cache-Control')).toBe('private, no-store');
      expect(restored.headers.get('Retry-After')).toBe('3480');
      expect(await restored.json()).toMatchObject({
        stale: true, fetchedAt: original.fetchedAt, buildings: original.buildings,
      });
      expect(upstream).toHaveBeenCalledTimes(2);

      clock.mockReturnValue(failureAt + 3600_000);
      const refreshed = await GET();
      expect(refreshed.status).toBe(200);
      expect((await refreshed.json()).stale).toBe(false);
      expect(upstream).toHaveBeenCalledTimes(3);
      expect(JSON.parse(readFileSync(path, 'utf8'))).not.toHaveProperty('retryObservedAt');
    } finally {
      clock.mockRestore();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it.each([false, true])('retains the cooldown across restart without usable geometry (expired=%s)', async (expired) => {
    const directory = mkdtempSync(join(tmpdir(), 'nuni-footprints-'));
    const path = join(directory, 'last-good.json');
    const start = Date.parse('2026-12-03T08:00:00Z');
    const failureAt = start + (expired ? 8 * 24 * 3600_000 : 0);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      vi.stubEnv('NUNI_FOOTPRINT_LAST_GOOD_PATH', path);
      vi.stubEnv('NUNI_OVERPASS_MIRRORS', '0');
      const upstream = vi.fn();
      if (expired) upstream.mockImplementationOnce(async () => jsonResponse(osmPayload, { status: 200 }));
      upstream.mockResolvedValueOnce(new Response('busy', {
        status: 429, headers: { 'Retry-After': '3600' },
      })).mockImplementation(async () => jsonResponse(osmPayload, { status: 200 }));
      vi.stubGlobal('fetch', upstream);
      if (expired) expect((await (await import('./route')).GET()).status).toBe(200);
      clock.mockReturnValue(failureAt);
      const failed = await (await import('./route')).GET();
      expect(failed.status).toBe(503);
      expect(failed.headers.get('Retry-After')).toBe('3600');
      expect(await failed.json()).not.toHaveProperty('buildings');
      expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual({
        kind: 'overpass-cooldown', retryObservedAt: failureAt, retryUntil: failureAt + 3600_000,
      });

      vi.resetModules();
      clock.mockReturnValue(failureAt + 120_000);
      const { GET } = await import('./route');
      const restored = await GET();
      expect(restored.status).toBe(503);
      expect(restored.headers.get('Cache-Control')).toBe('no-store');
      expect(restored.headers.get('Retry-After')).toBe('3480');
      expect(await restored.json()).not.toHaveProperty('buildings');
      expect(upstream).toHaveBeenCalledTimes(expired ? 2 : 1);

      clock.mockReturnValue(failureAt + 3600_000);
      const refreshed = await GET();
      expect(refreshed.status).toBe(200);
      expect((await refreshed.json()).stale).toBe(false);
      expect(upstream).toHaveBeenCalledTimes(expired ? 3 : 2);
      expect(JSON.parse(readFileSync(path, 'utf8'))).not.toHaveProperty('kind');
    } finally {
      clock.mockRestore();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it.each(['valid', 'historical', 'future-clock', 'invalid-geometry'] as const)(
    'handles a snapshot expiring during a persisted provider pause (%s)', async (variant) => {
      const directory = mkdtempSync(join(tmpdir(), 'nuni-footprints-'));
      const path = join(directory, 'last-good.json');
      const start = Date.parse('2026-12-03T08:00:00Z');
      const failureAt = start + 7 * 24 * 3600_000 - 1800_000;
      const restartAt = failureAt + 2700_000;
      const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
      try {
        vi.stubEnv('NUNI_FOOTPRINT_LAST_GOOD_PATH', path);
        vi.stubEnv('NUNI_OVERPASS_MIRRORS', '0');
        const upstream = vi.fn()
          .mockImplementationOnce(async () => jsonResponse(osmPayload, { status: 200 }))
          .mockResolvedValueOnce(new Response('busy', {
            status: 429, headers: { 'Retry-After': '3600' },
          }))
          .mockImplementation(async () => jsonResponse(osmPayload, { status: 200 }));
        vi.stubGlobal('fetch', upstream);
        expect((await (await import('./route')).GET()).status).toBe(200);
        clock.mockReturnValue(failureAt);
        const failed = await (await import('./route')).GET();
        expect(failed.status).toBe(200);
        expect(failed.headers.get('Retry-After')).toBe('3600');
        const disk = JSON.parse(readFileSync(path, 'utf8'));
        expect(disk.retryObservedAt).toBe(failureAt);
        if (variant === 'historical') disk.kind = 'historical-reference';
        if (variant === 'future-clock') disk.retryObservedAt = restartAt + 1;
        if (variant === 'invalid-geometry') disk.buildings = [];
        writeFileSync(path, JSON.stringify(disk));

        vi.resetModules();
        clock.mockReturnValue(restartAt);
        const { GET } = await import('./route');
        const restored = await GET();
        if (variant !== 'valid') {
          expect(restored.status).toBe(200);
          expect((await restored.json()).stale).toBe(false);
          expect(upstream).toHaveBeenCalledTimes(3);
          return;
        }
        expect(restored.status).toBe(503);
        expect(restored.headers.get('Cache-Control')).toBe('no-store');
        expect(restored.headers.get('Retry-After')).toBe('900');
        expect(await restored.json()).not.toHaveProperty('buildings');
        expect(upstream).toHaveBeenCalledTimes(2);

        clock.mockReturnValue(failureAt + 3600_000);
        const refreshed = await GET();
        expect(refreshed.status).toBe(200);
        expect((await refreshed.json()).stale).toBe(false);
        expect(upstream).toHaveBeenCalledTimes(3);
      } finally {
        clock.mockRestore();
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );

  it.each(['future-clock', 'expired', 'too-long', 'geometry', 'historical'] as const)(
    'ignores invalid cooldown-only disk metadata (%s)', async (variant) => {
      const directory = mkdtempSync(join(tmpdir(), 'nuni-footprints-'));
      const path = join(directory, 'last-good.json');
      const start = Date.parse('2026-12-03T08:00:00Z');
      const clock = vi.spyOn(Date, 'now').mockReturnValue(start + 120_000);
      try {
        vi.stubEnv('NUNI_FOOTPRINT_LAST_GOOD_PATH', path);
        const record: Record<string, unknown> = {
          kind: 'overpass-cooldown', retryObservedAt: start, retryUntil: start + 3600_000,
        };
        if (variant === 'future-clock') record.retryObservedAt = start + 180_000;
        if (variant === 'expired') record.retryUntil = start + 120_000;
        if (variant === 'too-long') record.retryUntil = start + 24 * 3600_000 + 1;
        if (variant === 'geometry') record.buildings = [];
        if (variant === 'historical') record.kind = 'historical-reference';
        writeFileSync(path, JSON.stringify(record));
        const upstream = vi.fn().mockImplementation(async () => jsonResponse(osmPayload, { status: 200 }));
        vi.stubGlobal('fetch', upstream);
        const response = await (await import('./route')).GET();
        expect(response.status).toBe(200);
        expect((await response.json()).stale).toBe(false);
        expect(upstream).toHaveBeenCalledTimes(1);
      } finally {
        clock.mockRestore();
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );

  it.each([null, 'invalid', -1, 1, 0.5, '2026-12-04T09:00:00Z'])(
    'ignores a malformed failure observation clock (%j)', async (retryObservedAt) => {
      const directory = mkdtempSync(join(tmpdir(), 'nuni-footprints-'));
      const path = join(directory, 'last-good.json');
      const start = Date.parse('2026-12-03T08:00:00Z');
      const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
      try {
        vi.stubEnv('NUNI_FOOTPRINT_LAST_GOOD_PATH', path);
        const upstream = vi.fn().mockImplementation(async () =>
          jsonResponse(osmPayload, { status: 200 }));
        vi.stubGlobal('fetch', upstream);
        await (await import('./route')).GET();
        const persisted = JSON.parse(readFileSync(path, 'utf8'));
        writeFileSync(path, JSON.stringify({
          ...persisted, retryObservedAt, retryUntil: start + 3600_000,
        }));
        vi.resetModules();
        clock.mockReturnValue(start + 120_000);
        expect((await (await import('./route')).GET()).status).toBe(200);
        expect(upstream).toHaveBeenCalledTimes(2);
      } finally {
        clock.mockRestore();
        rmSync(directory, { recursive: true, force: true });
      }
    },
  );

  it.each([
    undefined, null, '3600000', -1,
    Date.parse('2026-12-03T08:10:00Z'),
    Date.parse('2026-12-04T08:00:01Z'),
    Date.parse('2026-12-03T09:00:00Z') + 0.5,
  ])('ignores a legacy, expired or malformed disk cooldown (%j)', async (retryUntil) => {
    const directory = mkdtempSync(join(tmpdir(), 'nuni-footprints-'));
    const path = join(directory, 'last-good.json');
    const start = Date.parse('2026-12-03T08:00:00Z');
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      vi.stubEnv('NUNI_FOOTPRINT_LAST_GOOD_PATH', path);
      const upstream = vi.fn().mockImplementation(async () =>
        jsonResponse(osmPayload, { status: 200 }));
      vi.stubGlobal('fetch', upstream);
      const first = await (await import('./route')).GET();
      expect(first.status).toBe(200);
      const persisted = JSON.parse(readFileSync(path, 'utf8'));
      writeFileSync(path, JSON.stringify({ ...persisted, retryUntil }));

      vi.resetModules();
      clock.mockReturnValue(start + 15 * 60_000);
      const { GET } = await import('./route');
      const refreshed = await GET();
      expect(refreshed.status).toBe(200);
      expect(refreshed.headers.get('Retry-After')).toBeNull();
      expect((await refreshed.json()).stale).toBe(false);
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('refuses to revive historical-reference metadata as a live last-good snapshot', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'nuni-footprints-'));
    const path = join(directory, 'last-good.json');
    const fetchedAt = '2026-12-03T08:00:00.000Z';
    const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.parse(fetchedAt));
    try {
      vi.stubEnv('NUNI_FOOTPRINT_LAST_GOOD_PATH', path);
      const upstream = vi.fn()
        .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }))
        .mockResolvedValue(new Response('at capacity', { status: 502 }));
      vi.stubGlobal('fetch', upstream);
      const first = await (await import('./route')).GET();
      expect(first.status).toBe(200);
      const persisted = JSON.parse(readFileSync(path, 'utf8')) as Record<string, unknown>;
      expect(persisted.buildings).toEqual((await first.json()).buildings);

      writeFileSync(path, JSON.stringify({
        ...persisted,
        kind: 'historical-reference',
        observedDate: '2026-12-01',
        expiresAt: '2026-12-08T00:00:00.000Z',
        atomicSnapshot: false,
        fieldVerified: false,
      }));

      vi.resetModules();
      clock.mockReturnValue(Date.parse(fetchedAt) + 2 * 60 * 1000);
      vi.stubEnv('NUNI_FOOTPRINT_LAST_GOOD_PATH', path);
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const response = await GET();
      expect(response.status).toBe(503);
      expect(await response.json()).not.toHaveProperty('buildings');
      expect(upstream).toHaveBeenCalledTimes(2);
    } finally {
      clock.mockRestore();
      rmSync(directory, { recursive: true, force: true });
    }
  });

  it('fails over to the next interpreter when one source hangs until its attempt budget', async () => {
    vi.stubEnv('NUNI_OVERPASS_MIRRORS', '1');
    vi.useFakeTimers();
    const upstream = vi.fn()
      .mockImplementationOnce(() => new Promise<Response>(() => {}))
      .mockResolvedValue(jsonResponse(osmPayload, { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const pending = GET();
    await vi.advanceTimersByTimeAsync(4_000);
    const response = await pending;
    expect(response.status).toBe(200);
    expect((await response.json()).buildings).toHaveLength(1);
    expect(upstream).toHaveBeenCalledTimes(2);
    expect(new URL(String(upstream.mock.calls[0][0])).href).toBe(OVERPASS_INTERPRETERS[0]);
    expect(new URL(String(upstream.mock.calls[1][0])).href).toBe(OVERPASS_INTERPRETERS[1]);
  });

  it('reserves time for the fourth interpreter when the first three hang', async () => {
    vi.stubEnv('NUNI_OVERPASS_MIRRORS', '1');
    vi.useFakeTimers();
    const upstream = vi.fn()
      .mockImplementationOnce(() => new Promise<Response>(() => {}))
      .mockImplementationOnce(() => new Promise<Response>(() => {}))
      .mockImplementationOnce(() => new Promise<Response>(() => {}))
      .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const pending = GET();
    // Even with three stalled sources, the last fixed mirror must be tried
    // before the existing global 12s deadline. No parallel requests.
    await vi.advanceTimersByTimeAsync(12_000);
    const response = await pending;
    expect(response.status).toBe(200);
    expect((await response.json()).buildings).toHaveLength(1);
    expect(upstream.mock.calls.map(([url]) => String(url))).toEqual([...OVERPASS_INTERPRETERS]);
    for (const [, init] of upstream.mock.calls.slice(0, 3)) {
      expect((init as RequestInit).signal?.aborted).toBe(true);
    }
    expect((upstream.mock.calls[3][1] as RequestInit).signal?.aborted).toBe(false);
  });

  it('does not extend a different timed-out mirror to a full-day provider cooldown', async () => {
    vi.stubEnv('NUNI_OVERPASS_MIRRORS', '1');
    vi.useFakeTimers();
    vi.setSystemTime(Date.parse('2026-12-11T00:00:00Z'));
    const upstream = vi.fn()
      .mockResolvedValueOnce(new Response('busy', {
        status: 429, headers: { 'Retry-After': '86400' },
      }))
      .mockImplementationOnce(() => new Promise<Response>(() => {}))
      .mockImplementationOnce(() => new Promise<Response>(() => {}))
      .mockImplementationOnce(() => new Promise<Response>(() => {}))
      .mockImplementation(async () => jsonResponse(osmPayload, { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const pending = GET();
    await vi.advanceTimersByTimeAsync(12_000);
    const unavailable = await pending;
    expect(unavailable.status).toBe(503);
    expect(unavailable.headers.get('Retry-After')).toBe('600');
    expect(await unavailable.json()).not.toHaveProperty('buildings');
    expect(upstream.mock.calls.map(([url]) => String(url))).toEqual([...OVERPASS_INTERPRETERS]);

    await vi.advanceTimersByTimeAsync(599_000);
    expect((await GET()).status).toBe(503);
    expect(upstream).toHaveBeenCalledTimes(4);

    await vi.advanceTimersByTimeAsync(1_000);
    const recovered = await GET();
    expect(recovered.status).toBe(200);
    expect(await recovered.json()).toMatchObject({ stale: false });
    expect(upstream).toHaveBeenCalledTimes(5);
    expect(String(upstream.mock.calls[4][0])).toBe(OVERPASS_INTERPRETERS[1]);
  });

  it('aborts the timed-out mirror before failover and ignores its late rate-limit headers', async () => {
    vi.stubEnv('NUNI_OVERPASS_MIRRORS', '1');
    vi.useFakeTimers();
    const start = Date.parse('2026-12-05T00:00:00Z');
    vi.setSystemTime(start);
    let release!: (response: Response) => void;
    const late = new Promise<Response>((resolve) => { release = resolve; });
    const cancel = vi.fn(async () => {});
    const datedPayload = (time: number) => JSON.stringify({
      ...JSON.parse(osmPayload),
      osm3s: { timestamp_osm_base: new Date(time).toISOString().replace('.000Z', 'Z') },
    });
    const upstream = vi.fn()
      .mockReturnValueOnce(late)
      .mockResolvedValueOnce(jsonResponse(datedPayload(start - (48 * 60 - 1) * 60_000)))
      .mockResolvedValueOnce(jsonResponse(datedPayload(start)));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const pending = GET();
    await vi.advanceTimersByTimeAsync(4_000);
    expect((await pending).status).toBe(200);
    expect(upstream).toHaveBeenCalledTimes(2);
    // The independent timer, not a second native timer, owns cancellation.
    expect((upstream.mock.calls[0][1] as RequestInit).signal?.aborted).toBe(true);
    expect((upstream.mock.calls[1][1] as RequestInit).signal?.aborted).toBe(false);

    release({
      status: 429,
      headers: new Headers({ 'Retry-After': '86400' }),
      body: { cancel },
    } as unknown as Response);
    await Promise.resolve();
    expect(cancel).toHaveBeenCalledOnce();

    // The healthy mirror's replication timestamp expires after one minute.
    // The first mirror may retry after its original ten-minute cooldown;
    // the abandoned response must not extend that pause to a whole day.
    vi.setSystemTime(start + 11 * 60_000);
    const refreshed = await GET();
    expect(refreshed.status).toBe(200);
    expect(await refreshed.json()).toMatchObject({ stale: false });
    expect(upstream).toHaveBeenCalledTimes(3);
    expect(String(upstream.mock.calls[2][0])).toBe(OVERPASS_INTERPRETERS[0]);
  });

  it('does not lock other interpreters after a 406 from one endpoint', async () => {
    vi.stubEnv('NUNI_OVERPASS_MIRRORS', '1');
    const start = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(start);
    try {
      const upstream = vi.fn()
        .mockResolvedValueOnce(new Response('client blocked', { status: 406 }))
        .mockResolvedValueOnce(new Response('at capacity', { status: 502 }))
        .mockResolvedValueOnce(new Response('at capacity', { status: 502 }))
        .mockResolvedValueOnce(new Response('at capacity', { status: 502 }))
        .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }));
      vi.stubGlobal('fetch', upstream);
      const { GET } = await import('./route');
      const first = await GET();
      expect(first.status).toBe(503);
      expect(first.headers.get('Retry-After')).toBe('600');
      expect(upstream).toHaveBeenCalledTimes(OVERPASS_INTERPRETERS.length);
      expect(upstream.mock.calls.map(([url]) => String(url))).toEqual([...OVERPASS_INTERPRETERS]);

      clock.mockReturnValue(start + 600 * 1000);
      const recovered = await GET();
      expect(recovered.status).toBe(200);
      expect((await recovered.json()).buildings).toHaveLength(1);
      expect(upstream).toHaveBeenCalledTimes(OVERPASS_INTERPRETERS.length + 1);
      expect(new URL(String(upstream.mock.calls[OVERPASS_INTERPRETERS.length][0])).href)
        .toBe(OVERPASS_INTERPRETERS[1]);
    } finally {
      clock.mockRestore();
    }
  });

  it('fails over from an HTML 200 to the next fixed Overpass interpreter', async () => {
    vi.stubEnv('NUNI_OVERPASS_MIRRORS', '1');
    const upstream = vi.fn()
      .mockResolvedValueOnce(new Response('<html>login required</html>', {
        status: 200, headers: { 'Content-Type': 'text/html' },
      }))
      .mockResolvedValueOnce(jsonResponse(osmPayload, { status: 200 }));
    vi.stubGlobal('fetch', upstream);
    const { GET } = await import('./route');
    const response = await GET();
    expect(response.status).toBe(200);
    expect((await response.json()).buildings).toHaveLength(1);
    expect(upstream).toHaveBeenCalledTimes(2);
    expect(new URL(String(upstream.mock.calls[0][0])).href).toBe(OVERPASS_INTERPRETERS[0]);
    expect(new URL(String(upstream.mock.calls[1][0])).href).toBe(OVERPASS_INTERPRETERS[1]);
  });
});
