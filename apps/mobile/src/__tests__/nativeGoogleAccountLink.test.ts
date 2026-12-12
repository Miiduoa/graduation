import { NuniError } from '@campus/shared/src/nuni';
import { createNativeGoogleAccountLink, parseNativeGoogleLinkStatus, parseNativeGoogleLinkTransaction } from '../services/nativeGoogleAccountLink';
import { parseNuniLoginTransaction } from '../services/nuniClient';

const account = 'pa_11111111-1111-4111-8111-111111111111';
const other = 'pa_22222222-2222-4222-8222-222222222222';
const now = 1_800_000_000_000;
const credential = 'header'.repeat(4) + '.payload.signature';
const status = { platformAccountId: account, currentMethod: 'tronclass', methods: ['tronclass'], googleLink: 'available' };
const start = {
  transactionId: 'gl_' + 'a'.repeat(43), nonce: 'b'.repeat(43), clientId: '123456-test.apps.googleusercontent.com',
  issuer: 'https://accounts.google.com', authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
  tokenEndpoint: 'https://oauth2.googleapis.com/token', expiresInSeconds: 300, scopes: ['openid', 'email', 'profile'],
};
const deferred = <T,>() => {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(accept => { resolve = accept; });
  return { promise, resolve };
};
function setup() {
  const access = { accountId: account, context: 'current-context', expiresAt: now + 600_000,
    isCurrent: jest.fn(() => true), now: jest.fn(() => now),
    request: jest.fn(async (path: string, _context: string, _input?: Record<string, unknown>) => {
      if (path.endsWith('/status')) return status;
      if (path.endsWith('/start')) return start;
      if (path.endsWith('/cancel')) return { status: 'cancelled' };
      return { status: 'linked', platformAccountId: account };
    }),
  };
  return { access, client: createNativeGoogleAccountLink(access) };
}

test('account inventory uses the real current method and active methods', () => {
  expect(parseNativeGoogleLinkStatus(status, account)).toEqual(status);
  expect(parseNativeGoogleLinkStatus({ ...status, currentMethod: 'apple', methods: ['apple', 'google'], googleLink: 'linked' }, account))
    .toMatchObject({ currentMethod: 'apple', methods: ['google', 'apple'], googleLink: 'linked' });
  expect(parseNativeGoogleLinkStatus({ ...status, methods: ['google', 'tronclass'], googleLink: 'unavailable' }, account).methods).toContain('google');
});

test.each([
  null, [], {}, { ...status, platformAccountId: other }, { ...status, platformAccountId: 'pa_bad' },
  { ...status, methods: [] }, { ...status, methods: ['tronclass', 'tronclass'] }, { ...status, methods: ['google'] },
  { ...status, methods: ['tronclass', 'password'] }, { ...status, currentMethod: 'password' },
  { ...status, googleLink: 'linked' }, { ...status, methods: ['google', 'tronclass'] },
  { ...status, googleLink: 'maybe' }, { ...status, campusLogin: true },
])('rejects malformed, contradictory, or cross-account inventory %#', value => {
  expect(() => parseNativeGoogleLinkStatus(value, account)).toThrow(NuniError);
});

test('link transactions are immutable, short lived and independent of consumer sign-in', () => {
  const result = parseNativeGoogleLinkTransaction(start, now, now + 60_000);
  expect(result).toEqual({ transactionId: start.transactionId, nonce: start.nonce, clientId: start.clientId, expiresAt: now + 60_000 });
  expect(Object.isFrozen(result)).toBe(true);
  expect(() => parseNuniLoginTransaction({ ...start, kind: 'google-consumer' })).toThrow(NuniError);
  expect(parseNuniLoginTransaction({ ...start, kind: 'google-consumer', transactionId: 'pt_' + 'a'.repeat(43) })).toMatchObject({ transactionId: 'pt_' + 'a'.repeat(43) });
});

test.each([
  { ...start, transactionId: 'pt_' + 'a'.repeat(43) }, { ...start, nonce: 'short' },
  { ...start, clientId: 'https://evil.example' }, { ...start, issuer: 'https://evil.example' },
  { ...start, authorizationEndpoint: 'https://evil.example' }, { ...start, tokenEndpoint: 'https://evil.example' },
  { ...start, expiresInSeconds: 0 }, { ...start, expiresInSeconds: 301 }, { ...start, expiresInSeconds: 2.5 },
  { ...start, scopes: ['openid', 'email'] }, { ...start, scopes: ['openid', 'openid', 'profile'] },
  { ...start, scopes: ['openid', 'email', 'contacts'] }, { ...start, kind: 'google-consumer' },
])('rejects an invalid link transaction without relaxing the consumer parser %#', value => {
  expect(() => parseNativeGoogleLinkTransaction(value, now, now + 600_000)).toThrow(NuniError);
});

test('completes only the exact issued transaction once and rechecks current identity around every call', async () => {
  const { access, client } = setup();
  await expect(client.status()).resolves.toEqual(status);
  const issued = await client.start();
  await expect(client.complete({ ...issued }, credential)).rejects.toMatchObject({ code: 'GOOGLE_LINK_TRANSACTION_EXPIRED' });
  await expect(client.complete(issued, credential)).resolves.toBe('linked');
  expect(access.request).toHaveBeenLastCalledWith('account-links/google/complete', 'current-context', {
    transactionId: start.transactionId, nonce: start.nonce, idToken: credential,
  });
  await expect(client.complete(issued, credential)).rejects.toMatchObject({ code: 'GOOGLE_LINK_TRANSACTION_EXPIRED' });
  await expect(client.cancel(issued)).rejects.toMatchObject({ code: 'GOOGLE_LINK_TRANSACTION_EXPIRED' });
  expect(access.request.mock.calls.filter(call => call[0].endsWith('/complete'))).toHaveLength(1);
  expect(access.isCurrent).toHaveBeenCalled();
});

test('a failed completion consumes the transaction, while status can reconcile the account', async () => {
  const { access, client } = setup();
  const issued = await client.start();
  access.request.mockRejectedValueOnce(new Error('connection lost'));
  await expect(client.complete(issued, credential)).rejects.toThrow('connection lost');
  await expect(client.complete(issued, credential)).rejects.toMatchObject({ code: 'GOOGLE_LINK_TRANSACTION_EXPIRED' });
  await expect(client.status()).resolves.toEqual(status);
  expect(access.request.mock.calls.map(call => call[0])).toEqual([
    'account-links/google/start', 'account-links/google/complete', 'account-links/google/status',
  ]);
});

test('cancellation consumes an issued transaction and cannot be replayed', async () => {
  const { access, client } = setup();
  const issued = await client.start();
  await expect(client.cancel(issued)).resolves.toBe('cancelled');
  await expect(client.cancel(issued)).rejects.toMatchObject({ code: 'GOOGLE_LINK_TRANSACTION_EXPIRED' });
  expect(access.request.mock.calls.filter(call => call[0].endsWith('/cancel'))).toHaveLength(1);
});

test.each(['changed', 'expired'])('rejects %s identity before dispatch and after an in-flight response', async reason => {
  const { access, client } = setup();
  const pending = deferred<unknown>();
  access.request.mockReturnValueOnce(pending.promise as any);
  const reading = client.status();
  if (reason === 'changed') access.isCurrent.mockReturnValue(false);
  else access.now.mockReturnValue(access.expiresAt);
  pending.resolve(status);
  await expect(reading).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  await expect(client.start()).rejects.toMatchObject({ code: 'SESSION_CHANGED' });
  expect(access.request).toHaveBeenCalledTimes(1);
});

test('write lock rejects queued duplicates but permits read-only reconciliation', async () => {
  const { access, client } = setup();
  const issued = await client.start();
  const pending = deferred<unknown>();
  access.request.mockReturnValueOnce(pending.promise as any);
  const writing = client.complete(issued, credential);
  await expect(client.start()).rejects.toMatchObject({ code: 'GOOGLE_LINK_BUSY' });
  await expect(client.complete(issued, credential)).rejects.toMatchObject({ code: 'GOOGLE_LINK_BUSY' });
  await expect(client.status()).resolves.toEqual(status);
  pending.resolve({ status: 'already-linked', platformAccountId: account });
  await expect(writing).resolves.toBe('already-linked');
  await expect(client.start()).resolves.toBeDefined();
});

test.each([
  { status: 'linked', platformAccountId: other }, { status: 'pending', platformAccountId: account },
  { status: 'linked', platformAccountId: account, privateEmail: 'not-allowed@example.test' },
])('malformed completion cannot be accepted or replayed %#', async value => {
  const { access, client } = setup();
  const issued = await client.start();
  access.request.mockResolvedValueOnce(value as any);
  await expect(client.complete(issued, credential)).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
  await expect(client.complete(issued, credential)).rejects.toMatchObject({ code: 'GOOGLE_LINK_TRANSACTION_EXPIRED' });
});

test('expired and superseded transactions never reach a writer', async () => {
  const { access, client } = setup();
  const first = await client.start();
  const second = await client.start();
  await expect(client.complete(first, credential)).rejects.toMatchObject({ code: 'GOOGLE_LINK_TRANSACTION_EXPIRED' });
  access.now.mockReturnValue(second.expiresAt);
  await expect(client.complete(second, credential)).rejects.toMatchObject({ code: 'GOOGLE_LINK_TRANSACTION_EXPIRED' });
  expect(access.request.mock.calls.every(call => call[0].endsWith('/start'))).toBe(true);
});
