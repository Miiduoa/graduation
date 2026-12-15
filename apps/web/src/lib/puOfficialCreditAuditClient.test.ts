import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { createPuOfficialCreditAuditClient, type PuCreditAuditAuthUser } from './puOfficialCreditAuditClient';
import { decodePuOfficialCreditAuditState } from './puOfficialCreditAudit';
import { officialAuditFixture, officialAuditStateFixture, PU_AUDIT_TEST_NOW as NOW, PU_AUDIT_TEST_REVISION as REVISION } from '@/test/puOfficialCreditAudit';

const user = { uid: 'student-a', getIdToken: vi.fn(async () => 'synthetic-token') };
const success = (result = officialAuditStateFixture()) => new Response(JSON.stringify({ result }));
beforeEach(() => { vi.useFakeTimers({ now: NOW, toFake: ['Date'] }); user.getIdToken.mockClear(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

it('opens only saved data and keeps the owner-bound report in its existing connection', async () => {
  const fetcher = vi.fn(async () => success()); vi.stubGlobal('fetch', fetcher);
  const result = await createPuOfficialCreditAuditClient(() => user).saved(new AbortController().signal);
  expect(result.snapshot?.earnedCreditsSubtotal).toBe(100);
  const [url, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('/api/fn/puOfficialCreditAudit');
  expect(JSON.parse(init.body as string)).toEqual({ data: { action: 'saved' } });
  expect(init).toMatchObject({ method: 'POST', cache: 'no-store', redirect: 'error' });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('sends a manual refresh with only the verified revision and preserves zero separately from unknown', async () => {
  const result = officialAuditStateFixture({ snapshot: officialAuditFixture({
    fetchedAt: new Date(NOW).toISOString(), earnedCreditsSubtotal: 0, requiredGraduationCredits: null,
  }) });
  const fetcher = vi.fn(async () => success(result)); vi.stubGlobal('fetch', fetcher);
  const received = await createPuOfficialCreditAuditClient(() => user).refresh(new AbortController().signal, REVISION);
  expect(received.snapshot).toMatchObject({ earnedCreditsSubtotal: 0, requiredGraduationCredits: null });
  const [, init] = fetcher.mock.calls[0] as unknown as [string, RequestInit];
  expect(JSON.parse(init.body as string)).toEqual({ data: { action: 'refresh', expectedRevision: REVISION } });
  expect(init.body).not.toMatch(/studentId|password|cookies/);
});

it.each([
  ['owner', officialAuditStateFixture({ ownerUid: 'student-b' }), 'PU_CREDIT_AUDIT_IDENTITY_MISMATCH'],
  ['revision', officialAuditStateFixture({ revision: 'b'.repeat(32) }), 'PU_CREDIT_AUDIT_REVISION_MISMATCH'],
])('rejects an unexpected %s rather than treating a different connection as refreshed', async (_name, result, code) => {
  vi.stubGlobal('fetch', vi.fn(async () => success(result)));
  await expect(createPuOfficialCreditAuditClient(() => user).refresh(new AbortController().signal, REVISION))
    .rejects.toMatchObject({ code, terminal: true });
});

it.each([null, officialAuditFixture()])('does not accept an empty or old saved report as refresh success', async snapshot => {
  vi.stubGlobal('fetch', vi.fn(async () => success(officialAuditStateFixture({ snapshot }))));
  await expect(createPuOfficialCreditAuditClient(() => user).refresh(new AbortController().signal, REVISION))
    .rejects.toMatchObject({ code: 'PU_CREDIT_AUDIT_UNAVAILABLE', terminal: false });
});

it('keeps a disconnected response account-neutral and rejects private data on it', () => {
  const disconnected = officialAuditStateFixture({ connected: false, revision: null, expiresAt: null, snapshot: null });
  expect(decodePuOfficialCreditAuditState(disconnected)).toEqual(disconnected);
  expect(decodePuOfficialCreditAuditState({ ...disconnected, snapshot: officialAuditFixture() })).toBeNull();
  expect(decodePuOfficialCreditAuditState({ ...disconnected, revision: REVISION })).toBeNull();
  expect(decodePuOfficialCreditAuditState({ ...officialAuditStateFixture(), unknownField: true })).toBeNull();
});

it('rejects an expired connection and a malformed report without inventing empty totals', async () => {
  const fetcher = vi.fn().mockResolvedValueOnce(success(officialAuditStateFixture({ expiresAt: new Date(NOW - 1000).toISOString() })))
    .mockResolvedValueOnce(new Response(JSON.stringify({ result: { ...officialAuditStateFixture(),
      snapshot: { ...officialAuditFixture(), earnedCreditsSubtotal: '' } } })));
  vi.stubGlobal('fetch', fetcher);
  const client = createPuOfficialCreditAuditClient(() => user);
  await expect(client.saved(new AbortController().signal)).rejects.toMatchObject({ code: 'PU_CREDIT_AUDIT_SESSION_EXPIRED', terminal: true });
  await expect(client.saved(new AbortController().signal)).rejects.toMatchObject({ code: 'PU_CREDIT_AUDIT_UNAVAILABLE', terminal: false });
});

it.each(['CONNECT_REQUIRED', 'SESSION_EXPIRED', 'IDENTITY_MISMATCH', 'REVISION_MISMATCH', 'UNAVAILABLE'])
('classifies %s without exposing school response text', async suffix => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: {
    message: 'private-cookie password=private', details: { code: `PU_CREDIT_AUDIT_${suffix}` },
  } }), { status: suffix === 'UNAVAILABLE' ? 503 : 400 })));
  const error = await createPuOfficialCreditAuditClient(() => user).saved(new AbortController().signal).catch(value => value);
  expect(error.terminal).toBe(suffix !== 'UNAVAILABLE');
  expect(error.message).not.toMatch(/private|password|cookie/);
});

it('does not send a request from the previous owner after token retrieval finishes', async () => {
  let finish!: (token: string) => void;
  let current: PuCreditAuditAuthUser = { uid: user.uid, getIdToken: () => new Promise(resolve => { finish = resolve; }) };
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  const pending = createPuOfficialCreditAuditClient(() => current).saved(new AbortController().signal);
  current = { uid: 'student-b', getIdToken: async () => 'other-synthetic-token' };
  finish('old-synthetic-token');
  await expect(pending).rejects.toMatchObject({ terminal: true });
  expect(fetcher).not.toHaveBeenCalled();
});

it('bounds a stalled identity provider without reaching the school endpoint', async () => {
  vi.useRealTimers(); vi.useFakeTimers({ now: NOW });
  const fetcher = vi.fn(); vi.stubGlobal('fetch', fetcher);
  const client = createPuOfficialCreditAuditClient(() => ({ uid: user.uid, getIdToken: () => new Promise<string>(() => {}) }));
  const pending = client.saved(new AbortController().signal).catch(error => error);
  await vi.advanceTimersByTimeAsync(45_000);
  expect(await pending).toMatchObject({ code: 'PU_CREDIT_AUDIT_UNAVAILABLE', terminal: false });
  expect(fetcher).not.toHaveBeenCalled();
});
