// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchJson, platformRequest } from './server';

const endpoint = 'https://api.nuni.tw/v1/auth/platform/class-workspaces';
const fetcher = vi.fn();
const success = () => new Response('{"ok":true}', {
  headers: { 'Content-Type': 'application/json' },
});
const unavailable = () => new Response('{"error":{"code":"SERVICE_UNAVAILABLE"}}', {
  status: 503,
  headers: { 'Content-Type': 'application/json' },
});

beforeEach(() => {
  fetcher.mockReset();
  vi.stubGlobal('fetch', fetcher);
  vi.stubEnv('NUNI_API_BASE_URL', 'https://api.nuni.tw');
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe('nuni transport replay policy', () => {
  it.each(['POST', 'PUT'])('does not replay %s after an ambiguous network failure', async (method) => {
    fetcher.mockRejectedValueOnce(new TypeError('connection lost')).mockResolvedValueOnce(success());
    await expect(fetchJson(endpoint, { method, body: '{}' })).rejects.toMatchObject({
      status: 503,
      code: 'SERVICE_UNAVAILABLE',
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it.each(['POST', 'PUT'])('does not replay %s after a 503 response', async (method) => {
    fetcher.mockResolvedValueOnce(unavailable()).mockResolvedValueOnce(success());
    await expect(fetchJson(endpoint, { method, body: '{}' })).rejects.toMatchObject({ status: 503 });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('retains one retry for reads', async () => {
    fetcher.mockResolvedValueOnce(unavailable()).mockResolvedValueOnce(success());
    await expect(fetchJson(endpoint, {})).resolves.toEqual({ ok: true });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it.each(['personal-imports/read', 'logout'])('retains the reviewed POST exception %s', async (path) => {
    fetcher.mockRejectedValueOnce(new TypeError('connection lost')).mockResolvedValueOnce(success());
    await expect(platformRequest(path, undefined, {})).resolves.toEqual({ ok: true });
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('does not grant the read exception to lookalike mutation paths', async () => {
    fetcher.mockRejectedValueOnce(new TypeError('connection lost')).mockResolvedValueOnce(success());
    await expect(platformRequest('other/personal-imports/read', undefined, {})).rejects.toMatchObject({
      status: 503,
    });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
