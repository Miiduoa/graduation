const mockGetIdToken = jest.fn<Promise<string>, []>();
jest.mock('../../firebase', () => ({
  getAuthInstance: () => ({ currentUser: { getIdToken: mockGetIdToken } }),
  hasUsableFirebaseConfig: () => true,
}));

import { resolvePrivateMedia } from '../../services/privateFiles';

const path = 'groups/g/cover.png';
const ticket = () => ({ ok: true, status: 200, json: async () => ({
  path, url: 'https://example.invalid/object', method: 'GET', headers: {}, expiresAt: 'later',
}) });
const originalBackend = process.env.EXPO_PUBLIC_FILE_STORAGE_BACKEND;
const originalFetch = global.fetch;
beforeEach(() => {
  process.env.EXPO_PUBLIC_FILE_STORAGE_BACKEND = 'supabase';
  mockGetIdToken.mockReset().mockResolvedValue('token');
});
afterEach(() => {
  if (originalBackend === undefined) delete process.env.EXPO_PUBLIC_FILE_STORAGE_BACKEND;
  else process.env.EXPO_PUBLIC_FILE_STORAGE_BACKEND = originalBackend;
  global.fetch = originalFetch;
});

test('does not begin an already cancelled download', async () => {
  const controller = new AbortController();
  controller.abort();
  const network = jest.fn();
  global.fetch = network;
  await expect(resolvePrivateMedia(path, controller.signal)).resolves.toBeNull();
  expect(mockGetIdToken).not.toHaveBeenCalled();
  expect(network).not.toHaveBeenCalled();
});

test('does not fetch a ticket after cancellation during token retrieval', async () => {
  const controller = new AbortController();
  let finish!: (token: string) => void;
  mockGetIdToken.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const network = jest.fn();
  global.fetch = network;
  const pending = resolvePrivateMedia(path, controller.signal);
  controller.abort();
  finish('token');
  await expect(pending).resolves.toBeNull();
  expect(network).not.toHaveBeenCalled();
});

test('does not fetch the object after a cancelled ticket', async () => {
  const controller = new AbortController();
  const network = jest.fn(async () => { controller.abort(); return ticket(); });
  global.fetch = network as unknown as typeof fetch;
  await expect(resolvePrivateMedia(path, controller.signal)).resolves.toBeNull();
  expect(network).toHaveBeenCalledTimes(1);
});

test('passes cancellation to both requests and does not retry', async () => {
  const controller = new AbortController();
  const network = jest.fn()
    .mockResolvedValueOnce(ticket())
    .mockImplementationOnce(async () => { controller.abort(); throw new TypeError('aborted'); });
  global.fetch = network;
  await expect(resolvePrivateMedia(path, controller.signal)).resolves.toBeNull();
  expect(network).toHaveBeenCalledTimes(2);
  for (const [, init] of network.mock.calls) expect(init.signal).toBe(controller.signal);
});

test('retains one transient retry for callers without a signal', async () => {
  const blob = new Blob(['ok']);
  const network = jest.fn()
    .mockResolvedValueOnce(ticket())
    .mockRejectedValueOnce(new TypeError('offline'))
    .mockResolvedValueOnce(ticket())
    .mockResolvedValueOnce({ ok: true, status: 200, blob: async () => blob });
  global.fetch = network;
  await expect(resolvePrivateMedia(path)).resolves.toBe(blob);
  expect(network).toHaveBeenCalledTimes(4);
});
