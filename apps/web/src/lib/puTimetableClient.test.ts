import { afterEach, expect, it, vi } from 'vitest';
import { createPuTimetableClient, PuTimetableRequestError } from './puTimetableClient';

const revision = 'a'.repeat(32);
const user = { uid: 'school-student', getIdToken: vi.fn(async () => 'fixture-token') };
const snapshot = { kind: 'pu-timetable', ownerUid: user.uid, schoolId: 'pu', revision,
  expiresAt: '2026-12-15T00:00:00Z', fetchedAt: '2026-12-14T00:00:00Z', semester: '1151', courses: [], partial: false };
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });
it('connects only the authenticated account and directly accepts the timetable response', async () => {
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ result: snapshot })));
  vi.stubGlobal('fetch', fetcher);
  expect(await createPuTimetableClient(() => user).connect(new AbortController().signal, 'fixture-password')).toEqual(snapshot);
  expect(fetcher).toHaveBeenCalledTimes(1);
  const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('/api/fn/puTimetable');
  expect(JSON.parse(init.body as string)).toEqual({ data: { action: 'connect', password: 'fixture-password', creditContextVersion: 1 } });
  expect(init).toMatchObject({ cache: 'no-store', redirect: 'error', method: 'POST' });
});
it.each([401, 403])('treats %i as authoritative denial without exposing the server message', async status => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: { message: 'password=secret cookie=private' } }), { status })));
  const error = await createPuTimetableClient(() => user).status(new AbortController().signal).catch(value => value);
  expect(error).toBeInstanceOf(PuTimetableRequestError);
  expect(error.terminal).toBe(true);
  expect(error.message).not.toMatch(/secret|private|password|cookie/);
});
it('rejects a response for a different owner or expected session', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify({ result: { ...snapshot, ownerUid: 'other' } })))
    .mockResolvedValueOnce(new Response(JSON.stringify({ result: { ...snapshot, revision: 'b'.repeat(32) } })));
  vi.stubGlobal('fetch', fetcher);
  const client = createPuTimetableClient(() => user);
  await expect(client.read(new AbortController().signal, revision)).rejects.toMatchObject({ terminal: true });
  await expect(client.read(new AbortController().signal, revision)).rejects.toMatchObject({ terminal: true });
});
it('does not send the old login request after the active user changes during token retrieval', async () => {
  let finish!: (token: string) => void;
  const old = { uid: 'old', getIdToken: () => new Promise<string>(resolve => { finish = resolve; }) };
  let current = old;
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  const pending = createPuTimetableClient(() => current).status(new AbortController().signal);
  current = { uid: 'new', getIdToken: async () => 'new-token' }; finish('old-token');
  await expect(pending).rejects.toMatchObject({ terminal: true });
  expect(fetcher).not.toHaveBeenCalled();
});
it('bounds even a stalled token provider without making a school request', async () => {
  vi.useFakeTimers(); const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  const stalled = { uid: 'student', getIdToken: () => new Promise<string>(() => {}) };
  const pending = createPuTimetableClient(() => stalled).status(new AbortController().signal).catch(error => error);
  await vi.advanceTimersByTimeAsync(45_000);
  expect(await pending).toMatchObject({ code: 'PU_TIMETABLE_UNAVAILABLE', terminal: false });
  expect(fetcher).not.toHaveBeenCalled();
});

it('claims an opaque login token with the authenticated school owner and no extra school read', async () => {
  const result = { kind: 'pu-timetable-login-result', ownerUid: user.uid, schoolId: 'pu',
    connection: { kind: 'pu-timetable-connection', ownerUid: user.uid, schoolId: 'pu', connected: true, revision, expiresAt: snapshot.expiresAt }, snapshot };
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ result }))); vi.stubGlobal('fetch', fetcher);
  const client = createPuTimetableClient(() => user);
  expect(await client.claimLogin!(new AbortController().signal, 't'.repeat(43))).toEqual(result);
  const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
  expect(JSON.parse(init.body as string)).toEqual({ data: { action: 'claim-login', token: 't'.repeat(43), creditContextVersion: 1 } });
  expect(init.headers).toMatchObject({ Authorization: 'Bearer fixture-token' });
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it('rejects a claim whose returned school owner differs from the authenticated user', async () => {
  const result = { kind: 'pu-timetable-login-result', ownerUid: 'other', schoolId: 'pu',
    connection: { kind: 'pu-timetable-connection', ownerUid: 'other', schoolId: 'pu', connected: false, revision: null, expiresAt: null }, snapshot: null };
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ result }))));
  await expect(createPuTimetableClient(() => user).claimLogin!(new AbortController().signal, 't'.repeat(43)))
    .rejects.toMatchObject({ code: 'PU_TIMETABLE_IDENTITY_MISMATCH', terminal: true });
});
