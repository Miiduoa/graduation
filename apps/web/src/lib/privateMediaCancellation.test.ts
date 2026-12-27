// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { resolvePrivateFileMedia } from '@campus/shared/src/privateFileMedia';
import { resolvePrivateMedia } from './privateFiles';

const auth = vi.hoisted(() => ({ getIdToken: vi.fn<() => Promise<string>>() }));
vi.mock('./firebase', () => ({ getAuth: () => ({ currentUser: auth }) }));
const path = 'groups/g/cover.png';
const makeTicket = () => new Response(JSON.stringify({ path, url: 'https://example.invalid/object', method: 'GET', headers: {}, expiresAt: 'later' }));
beforeEach(() => {
  auth.getIdToken.mockReset().mockResolvedValue('test-token');
  vi.stubEnv('NEXT_PUBLIC_FILE_STORAGE_BACKEND', 'supabase');
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('does not request a ticket when cancelled during token retrieval', async () => {
  const controller = new AbortController();
  let finish!: (token: string) => void;
  auth.getIdToken.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const network = vi.fn();
  vi.stubGlobal('fetch', network);
  const pending = resolvePrivateMedia(path, controller.signal);
  controller.abort();
  finish('test-token');
  await expect(pending).resolves.toBeNull();
  expect(network).not.toHaveBeenCalled();
});

it('forwards a signal to both requests and does not retry a cancelled object fetch', async () => {
  const controller = new AbortController();
  const network = vi.fn<typeof fetch>().mockResolvedValueOnce(makeTicket()).mockImplementationOnce(async () => {
    controller.abort();
    throw new TypeError('aborted');
  });
  vi.stubGlobal('fetch', network);
  await expect(resolvePrivateMedia(path, controller.signal)).resolves.toBeNull();
  expect(network).toHaveBeenCalledTimes(2);
  for (const [, init] of network.mock.calls) expect(init?.signal).toBe(controller.signal);
});

it('does not begin or retry an already cancelled read', async () => {
  const controller = new AbortController();
  controller.abort();
  const download = vi.fn();
  await expect(resolvePrivateFileMedia(path, true, download, controller.signal)).resolves.toBeNull();
  expect(download).not.toHaveBeenCalled();
});

it('discards a late completion even when a transport ignores cancellation', async () => {
  const controller = new AbortController();
  let finish!: (value: string) => void;
  const pending = resolvePrivateFileMedia(path, true, () => new Promise<string>(resolve => { finish = resolve; }), controller.signal);
  controller.abort();
  finish('late');
  await expect(pending).resolves.toBeNull();
});

it('retains one transient retry and the original single-argument API when no signal is provided', async () => {
  const download = vi.fn<(path: string) => Promise<string>>().mockRejectedValueOnce(new TypeError('offline')).mockResolvedValueOnce('ok');
  await expect(resolvePrivateFileMedia(path, true, download)).resolves.toBe('ok');
  expect(download.mock.calls).toEqual([[path], [path]]);
});
