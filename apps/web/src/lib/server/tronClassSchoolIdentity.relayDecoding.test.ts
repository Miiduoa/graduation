// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createServer } from 'node:http';
import { brotliCompressSync, deflateSync, gzipSync } from 'node:zlib';
import type { TronClassBoundSession } from './tronClassBinding';
import { TRONCLASS_SCHOOL_IDENTITY_MAX_BYTES, verifyTronClassSchoolIdentity } from './tronClassSchoolIdentity';

vi.mock('server-only', () => ({}));

const NOW = Date.parse('2026-12-14T09:00:00Z');
const RELAY_URL = 'https://school-session-relay.example/';
const nativeFetch = globalThis.fetch;
const binding: TronClassBoundSession = {
  schoolId: 'pu', revision: 'a'.repeat(32), account: 's1234567', userId: 57,
  userName: 'fixture', cookies: { session: 'synthetic-session' },
  expiresAt: new Date(NOW + 60_000).toISOString(),
};
const profile = { id: 57, user_no: '410123456', role: 'student', name: '測試學生' };

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

function useRelay(response: Response) {
  vi.stubEnv('PU_EDGE_RELAY_URL', RELAY_URL);
  vi.stubEnv('PU_EDGE_RELAY_SECRET', 'synthetic-relay-secret');
  vi.stubEnv('PU_EDGE_RELAY_ALT_URL', '');
  return vi.spyOn(globalThis, 'fetch').mockResolvedValue(response);
}

function decoded(body: string, encoding: string, extra: Record<string, string> = {}) {
  return new Response(body, {
    headers: { 'Content-Type': 'application/json', 'Content-Encoding': encoding, ...extra },
  });
}

describe('TronClass profile through the native Fetch relay', () => {
  it.each(['gzip', 'deflate', 'br'])('accepts the already decoded %s body while checking the profile', async encoding => {
    const fetch = useRelay(decoded(JSON.stringify(profile), encoding, { 'Content-Length': '96' }));
    const result = await verifyTronClassSchoolIdentity(binding, { now: () => NOW });
    expect(result).toMatchObject({ subject: '57', role: 'student', studentId: '410123456' });
    expect(fetch).toHaveBeenCalledWith(RELAY_URL, expect.objectContaining({ method: 'GET', redirect: 'manual' }));
    expect(new Headers(fetch.mock.calls[0]?.[1]?.headers).get('x-pu-relay-target'))
      .toBe('https://tronclass.pu.edu.tw/api/profile');
  });

  it.each(['compress', 'gzip, br'])('rejects an unsupported native decoding contract (%s)', async encoding => {
    useRelay(decoded(JSON.stringify(profile), encoding));
    await expect(verifyTronClassSchoolIdentity(binding, { now: () => NOW }))
      .rejects.toMatchObject({ code: 'CAMPUS_IDENTITY_UNVERIFIED' });
  });

  it('still rejects a profile belonging to another person', async () => {
    useRelay(decoded(JSON.stringify({ ...profile, id: 58 }), 'gzip'));
    await expect(verifyTronClassSchoolIdentity(binding, { now: () => NOW }))
      .rejects.toMatchObject({ code: 'CAMPUS_IDENTITY_UNVERIFIED' });
  });

  it('counts and cancels the decoded stream even when its compressed length is small', async () => {
    const cancel = vi.fn();
    useRelay(new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.enqueue(new Uint8Array(TRONCLASS_SCHOOL_IDENTITY_MAX_BYTES + 1)); },
      cancel,
    }), { headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'Content-Length': '100' } }));
    await expect(verifyTronClassSchoolIdentity(binding, { now: () => NOW }))
      .rejects.toMatchObject({ code: 'CAMPUS_IDENTITY_UNVERIFIED' });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each(['invalid', String(TRONCLASS_SCHOOL_IDENTITY_MAX_BYTES + 1)])(
    'bounds the original encoded length before discarding its metadata (%s)', async length => {
      const cancel = vi.fn();
      useRelay(new Response(new ReadableStream<Uint8Array>({ cancel }), {
        headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'Content-Length': length },
      }));
      await expect(verifyTronClassSchoolIdentity(binding, { now: () => NOW }))
        .rejects.toMatchObject({ code: 'CAMPUS_IDENTITY_UNVERIFIED' });
      expect(cancel).toHaveBeenCalledOnce();
    },
  );

  it('does not hide a redirected response while normalizing metadata', async () => {
    const response = decoded(JSON.stringify(profile), 'gzip');
    Object.defineProperty(response, 'redirected', { value: true });
    useRelay(response);
    await expect(verifyTronClassSchoolIdentity(binding, { now: () => NOW }))
      .rejects.toMatchObject({ code: 'CAMPUS_IDENTITY_UNVERIFIED' });
  });

  it.each([
    [401, 'invalid'], [403, String(TRONCLASS_SCHOOL_IDENTITY_MAX_BYTES + 1)],
  ] as const)('preserves HTTP %i as an expired connection regardless of encoded length', async (status, length) => {
    const cancel = vi.fn();
    useRelay(new Response(new ReadableStream<Uint8Array>({ cancel }), {
      status, headers: { 'Content-Type': 'application/json', 'Content-Encoding': 'gzip', 'Content-Length': length },
    }));
    await expect(verifyTronClassSchoolIdentity(binding, { now: () => NOW }))
      .rejects.toMatchObject({ status: 401, code: 'TRONCLASS_RECONNECT_REQUIRED' });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it.each([
    ['gzip', gzipSync], ['deflate', deflateSync], ['br', brotliCompressSync],
  ] as const)('handles a real native Fetch %s response without decoding it twice', async (encoding, compress) => {
    const bytes = compress(Buffer.from(JSON.stringify(profile)));
    const server = createServer((_request, response) => {
      response.writeHead(200, {
        'Content-Type': 'application/json', 'Content-Encoding': encoding, 'Content-Length': String(bytes.length),
      });
      response.end(bytes);
    });
    await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Missing local fixture address');
      useRelay(new Response());
      vi.mocked(globalThis.fetch).mockImplementation(async (url, init) => {
        expect(url).toBe(RELAY_URL);
        const response = await nativeFetch(`http://127.0.0.1:${address.port}/`, init);
        expect(response.headers.get('content-encoding')).toBe(encoding);
        // The loopback server stands in for the configured HTTPS relay. The body
        // and compression metadata are the real, unmodified native Fetch result.
        Object.defineProperty(response, 'url', { value: RELAY_URL });
        return response;
      });
      await expect(verifyTronClassSchoolIdentity(binding, { now: () => NOW }))
        .resolves.toMatchObject({ subject: '57', role: 'student', studentId: '410123456' });
    } finally {
      server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });
});
