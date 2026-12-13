import { createNuniClassroom } from '@campus/shared/src/nuniClassroom';
import { TronClassSchoolSessionError } from '@campus/shared/src/tronClassSchoolSession';
import {
  nuniBffFilePut,
  nuniBffRequest,
  nuniPlatformRequest,
  parseNuniLoginSession,
  parseNuniLoginTransaction,
} from '../services/nuniClient';

const handle = `ps_${'a'.repeat(43)}`;
const originalFetch = global.fetch;
it.each([
  [403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', true, true],
  [403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', undefined, false],
  [403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', false, false],
  [403, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', 'true', false],
  [502, 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', true, false],
  [403, 'TRONCLASS_RECONNECT_REQUIRED', true, false],
])('preserves only positive school-session account proof (%s, %s, %s)', async (status, error, schoolVerified, verified) => {
  const fetchMock = jest.fn(async () => ({ ok: false, status, text: async () => JSON.stringify({ error, schoolVerified }) }));
  global.fetch = fetchMock as unknown as typeof fetch;
  const failure = await nuniBffRequest('tronclass/school-session', handle, { expectedRevision: 'a'.repeat(32) }).catch(value => value);
  expect(failure).toBeInstanceOf(TronClassSchoolSessionError);
  expect(failure).toMatchObject({ status, code: error, schoolVerified: verified });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('honours Retry-After on a TronClass integration 429', async () => {
  global.fetch = jest.fn(async () => ({
    ok: false,
    status: 429,
    headers: { get: (name: string) => name === 'Retry-After' ? '60' : null },
    text: async () => JSON.stringify({ error: 'TRONCLASS_RATE_LIMITED' }),
  })) as unknown as typeof fetch;
  const failure = await nuniBffRequest('tronclass', handle, { action: 'sync' }).catch(value => value);
  expect(failure).not.toBeInstanceOf(TronClassSchoolSessionError);
  expect(failure).toMatchObject({ status: 429, code: 'TRONCLASS_RATE_LIMITED', retryAfterMs: 60_000 });
});

it('parses school-session Retry-After into TronClassSchoolSessionError', async () => {
  global.fetch = jest.fn(async () => ({
    ok: false,
    status: 429,
    headers: { get: (name: string) => name === 'Retry-After' ? '45' : null },
    text: async () => JSON.stringify({ error: 'TRONCLASS_RATE_LIMITED', retryAfterMs: 45_000 }),
  })) as unknown as typeof fetch;
  const failure = await nuniBffRequest('tronclass/school-session', handle, { expectedRevision: 'a'.repeat(32) }).catch(value => value);
  expect(failure).toBeInstanceOf(TronClassSchoolSessionError);
  expect(failure).toMatchObject({ status: 429, code: 'TRONCLASS_RATE_LIMITED', retryAfterMs: 45_000 });
});

it('does not accept school verification metadata from another BFF endpoint', async () => {
  global.fetch = jest.fn(async () => ({ ok: false, status: 403, text: async () => JSON.stringify({
    error: 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED', schoolVerified: true,
  }) })) as unknown as typeof fetch;
  const failure = await nuniBffRequest('memberships', handle).catch(value => value);
  expect(failure).not.toBeInstanceOf(TronClassSchoolSessionError);
  expect(failure).toMatchObject({ status: 403, code: 'TRONCLASS_CAMPUS_ROLE_UNVERIFIED' });
  expect(failure.schoolVerified).toBeUndefined();
});

it('exchanges a campus school session only at the fixed endpoint without mutation retries', async () => {
  const fetchMock = jest.fn(async () => ({ ok: false, status: 503, text: async () => '{"error":"TEMPORARILY_UNAVAILABLE"}' }));
  global.fetch = fetchMock as unknown as typeof fetch;
  const input = { expectedRevision: 'a'.repeat(32) };
  await expect(nuniBffRequest('tronclass/school-session', handle, input)).rejects.toMatchObject({ status: 503 });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledWith('https://nuni.tw/api/tronclass/school-session', expect.objectContaining({
    method: 'POST', redirect: 'error', body: JSON.stringify(input),
    headers: expect.objectContaining({ Authorization: `Platform ${handle}` }),
  }));
  await expect(nuniBffRequest('tronclass/school-session', handle, { ...input, uid: 'other' })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  await expect(nuniBffRequest('tronclass/school-session', handle)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('encodes food pagination as data without permitting request URL or mutation overrides', async () => {
  const fetchMock = jest.fn(async (_url: unknown, _options?: unknown) => ({
    ok: true,
    text: async () => '{}',
  }));
  global.fetch = fetchMock as unknown as typeof fetch;
  await nuniPlatformRequest(
    'realms/school-one/food/orders',
    handle,
    undefined,
    undefined,
    undefined,
    { cursor: 'abc+/=next&personId=other', limit: '25' },
  );
  expect(fetchMock.mock.calls[0]?.[0]).toBe(
    'https://api.nuni.tw/v1/auth/platform/realms/school-one/food/orders?cursor=abc%2B%2F%3Dnext%26personId%3Dother&limit=25',
  );
  await expect(
    nuniPlatformRequest('realms/school-one/food/orders', handle, {}, undefined, undefined, {
      cursor: 'abc',
    }),
  ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  await expect(
    nuniPlatformRequest('realms/school-one/food/orders', handle, undefined, undefined, undefined, {
      cursor: 'a'.repeat(501),
    }),
  ).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
afterEach(() => {
  global.fetch = originalFetch;
  jest.useRealTimers();
});

it('uses the fixed BFF and native Platform authorization for account permission reads and writes', async () => {
  const fetchMock = jest.fn(async () => ({ ok: true, text: async () => '{}' }));
  global.fetch = fetchMock as unknown as typeof fetch;
  await nuniBffRequest('assistant-permissions', handle);
  const input = {
    expectedRevision: 0,
    permissions: { createPersonalEvent: true, prepareFoodOrder: false },
  };
  await nuniBffRequest('assistant-permissions', handle, input);
  expect(fetchMock).toHaveBeenNthCalledWith(
    1,
    'https://nuni.tw/api/nuni/assistant-permissions',
    expect.objectContaining({
      method: 'GET',
      cache: 'no-store',
      redirect: 'error',
      headers: expect.objectContaining({ Authorization: `Platform ${handle}` }),
    }),
  );
  expect(fetchMock).toHaveBeenNthCalledWith(
    2,
    'https://nuni.tw/api/nuni/assistant-permissions',
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify(input),
      headers: expect.objectContaining({
        Authorization: `Platform ${handle}`,
        'Content-Type': 'application/json',
      }),
    }),
  );
});

it('scopes awareness GETs without turning arbitrary paths or mutations into query proxies', async () => {
  const fetchMock = jest.fn(async () => ({ ok: true, text: async () => '{}' }));
  global.fetch = fetchMock as unknown as typeof fetch;
  await nuniBffRequest('agent-awareness', handle, undefined, undefined, { schoolId: 'pu' });
  expect(fetchMock).toHaveBeenCalledWith('https://nuni.tw/api/nuni/agent-awareness?schoolId=pu',
    expect.objectContaining({ method: 'GET', headers: expect.objectContaining({ Authorization: `Platform ${handle}` }) }));
  await expect(nuniBffRequest('agent-awareness', handle, undefined, undefined, { schoolId: 'pu&accountId=other' })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  await expect(nuniBffRequest('agent-awareness', handle, { command: 'write' }, undefined, { schoolId: 'pu' })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  await expect(nuniBffRequest('assistant-permissions', handle, undefined, undefined, { schoolId: 'pu' })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it.each([
  ['lost response', undefined, { status: 0, code: 'NETWORK_ERROR' }],
  ...[500, 502, 503, 504].map((status) => [
    `HTTP ${status}`,
    { ok: false, status, text: async () => '{"error":"ASSISTANT_PERMISSION_STORE_UNAVAILABLE"}' },
    { status, code: 'ASSISTANT_PERMISSION_STORE_UNAVAILABLE' },
  ]),
])('does not resend assistant permission changes after %s', async (_label, response, failure) => {
  const fetchMock = jest.fn();
  if (response) fetchMock.mockResolvedValueOnce(response);
  else fetchMock.mockRejectedValueOnce(new TypeError('Response lost after committed save'));
  fetchMock.mockResolvedValue({ ok: true, text: async () => '{}' });
  global.fetch = fetchMock as unknown as typeof fetch;
  await expect(
    nuniBffRequest('assistant-permissions', handle, {
      expectedRevision: 0,
      permissions: { createPersonalEvent: true, prepareFoodOrder: false },
    }),
  ).rejects.toMatchObject(failure);
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('retains wake retry for permission reads and preserves bounded BFF conflict codes', async () => {
  const fetchMock = jest
    .fn()
    .mockRejectedValueOnce(new TypeError('waking'))
    .mockResolvedValueOnce({ ok: true, text: async () => '{}' })
    .mockResolvedValueOnce({
      ok: false,
      status: 409,
      text: async () => '{"error":"ASSISTANT_PERMISSION_REVISION_CONFLICT"}',
    });
  global.fetch = fetchMock as unknown as typeof fetch;
  await expect(nuniBffRequest('assistant-permissions', handle)).resolves.toEqual({});
  await expect(
    nuniBffRequest('assistant-permissions', handle, {
      expectedRevision: 0,
      permissions: { createPersonalEvent: true, prepareFoodOrder: false },
    }),
  ).rejects.toMatchObject({ status: 409, code: 'ASSISTANT_PERMISSION_REVISION_CONFLICT' });
  expect(fetchMock).toHaveBeenCalledTimes(3);
});

it('sends a platform credential only to the fixed HTTPS API and refuses paths that escape it', async () => {
  const fetchMock = jest.fn(async () => ({ ok: true, text: async () => '{}' }));
  global.fetch = fetchMock as unknown as typeof fetch;
  await nuniPlatformRequest('class-workspaces', handle, { title: '課程' });
  expect(fetchMock).toHaveBeenCalledWith(
    'https://api.nuni.tw/v1/auth/platform/class-workspaces',
    expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({ Authorization: `Platform ${handle}` }),
      redirect: 'error',
    }),
  );
  for (const path of [
    'https://foreign.invalid',
    '//foreign.invalid',
    '../account',
    'class-workspaces?url=x',
    'class-workspaces/%2e%2e',
  ]) {
    await expect(nuniPlatformRequest(path, handle)).rejects.toMatchObject({
      code: 'INVALID_REQUEST',
    });
  }
  expect(fetchMock).toHaveBeenCalledTimes(1);
});
it('retries a waking API failure once before giving up', async () => {
  const fetchMock = jest
    .fn()
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValueOnce({ ok: true, text: async () => '{"ready":true}' });
  global.fetch = fetchMock as unknown as typeof fetch;
  await expect(nuniPlatformRequest('session')).resolves.toEqual({ ready: true });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('maps bounded API errors without reflecting arbitrary server messages', async () => {
  global.fetch = jest.fn(async () => ({
    ok: false,
    status: 403,
    text: async () => JSON.stringify({ code: 'FORBIDDEN', message: 'raw-secret' }),
  })) as unknown as typeof fetch;
  await expect(nuniPlatformRequest('sessions/current', handle)).rejects.toMatchObject({
    status: 403,
    code: 'FORBIDDEN',
    message: 'FORBIDDEN',
  });
});
it('aborts the native fetch when its session is invalidated', async () => {
  let sentSignal: AbortSignal | undefined;
  global.fetch = jest.fn(
    (_url, options) =>
      new Promise((_resolve, reject) => {
        sentSignal = options?.signal as AbortSignal;
        sentSignal.addEventListener('abort', () => reject(new Error('aborted')));
      }),
  ) as unknown as typeof fetch;
  const controller = new AbortController();
  const work = nuniPlatformRequest('sessions/current', handle, undefined, controller.signal);
  const rejection = expect(work).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
  controller.abort();
  await rejection;
  expect(sentSignal?.aborted).toBe(true);
});
it('validates login transaction provider audience, lifetime and nonce before opening native Google', () => {
  const value = {
    kind: 'google-consumer',
    transactionId: `pt_${'b'.repeat(43)}`,
    nonce: 'c'.repeat(43),
    clientId: 'example.apps.googleusercontent.com',
    issuer: 'https://accounts.google.com',
    authorizationEndpoint: 'https://accounts.google.com/o/oauth2/v2/auth',
    tokenEndpoint: 'https://oauth2.googleapis.com/token',
    expiresInSeconds: 600,
  };
  expect(parseNuniLoginTransaction(value).clientId).toBe(value.clientId);
  expect(() => parseNuniLoginTransaction({ ...value, expiresInSeconds: 601 })).toThrow(
    'INVALID_RESPONSE',
  );
  expect(() => parseNuniLoginTransaction({ ...value, clientId: 'untrusted.invalid' })).toThrow(
    'INVALID_RESPONSE',
  );
  expect(() => parseNuniLoginTransaction({ ...value, nonce: '' })).toThrow('INVALID_RESPONSE');
});
it('parses the actual session-create contract without requiring current-session authenticated field', () => {
  const value = {
    sessionHandle: handle,
    platformAccountId: 'pa_11111111-1111-4111-8111-111111111111',
    isPlatformOperator: false,
    expiresInSeconds: 3600,
    created: true,
  };
  expect(parseNuniLoginSession(value)).toEqual({
    platformAccountId: value.platformAccountId,
    isPlatformOperator: false,
    sessionHandle: handle,
    expiresInSeconds: 3600,
  });
  expect(parseNuniLoginSession(value)).not.toHaveProperty('customToken');
  expect(parseNuniLoginSession(value)).not.toHaveProperty('firebaseUid');
  expect(() => parseNuniLoginSession({ ...value, sessionHandle: 'invalid' })).toThrow(
    'INVALID_RESPONSE',
  );
  expect(() => parseNuniLoginSession({ ...value, expiresInSeconds: Infinity })).toThrow(
    'INVALID_RESPONSE',
  );
});

it('uses the API settings PUT contract without changing the credential origin', async () => {
  const fetchMock = jest.fn(async () => ({ ok: true, text: async () => '{}' }));
  global.fetch = fetchMock as unknown as typeof fetch;
  const input = {
    expectedVersion: 1,
    serviceModes: ['pickup'],
    paymentMode: 'counter-only',
    termsVersion: 'merchant-terms-v1',
  };
  await nuniPlatformRequest(
    'merchant-workspaces/school-one/location-one/settings',
    handle,
    input,
    undefined,
    'PUT',
  );
  expect(fetchMock).toHaveBeenCalledWith(
    'https://api.nuni.tw/v1/auth/platform/merchant-workspaces/school-one/location-one/settings',
    expect.objectContaining({
      method: 'PUT',
      body: JSON.stringify(input),
      redirect: 'error',
      headers: expect.objectContaining({ Authorization: `Platform ${handle}` }),
    }),
  );
});

it('permits large import snapshots only on the two exact sync endpoints', async () => {
  const body = JSON.stringify({ records: 'a'.repeat(2_000_001) });
  global.fetch = jest.fn(async () => ({
    ok: true,
    text: async () => body,
  })) as unknown as typeof fetch;
  for (const path of ['personal-imports/read', 'personal-imports/write']) {
    await expect(nuniPlatformRequest(path, handle, {})).resolves.toHaveProperty('records');
  }
  for (const path of [
    'sessions/current',
    'personal-imports/read/extra',
    'personal-imports/read-other',
  ]) {
    await expect(nuniPlatformRequest(path, handle, {})).rejects.toMatchObject({
      code: 'INVALID_RESPONSE',
    });
  }
  global.fetch = jest.fn(async () => ({
    ok: true,
    text: async () => ' '.repeat(8 * 1024 * 1024 + 16 * 1024 + 1),
  })) as unknown as typeof fetch;
  await expect(nuniPlatformRequest('personal-imports/read', handle, {})).rejects.toMatchObject({
    code: 'INVALID_RESPONSE',
  });
});

it('keeps wake retry on personal-import sync while still aborting via external signal', async () => {
  const fetchMock = jest
    .fn()
    .mockRejectedValueOnce(new TypeError('Failed to fetch'))
    .mockResolvedValueOnce({
      ok: true,
      text: async () => JSON.stringify({ records: [] }),
    });
  global.fetch = fetchMock as unknown as typeof fetch;
  await expect(nuniPlatformRequest('personal-imports/read', handle, {})).resolves.toEqual({
    records: [],
  });
  expect(fetchMock).toHaveBeenCalledTimes(2);

  let sentSignal: AbortSignal | undefined;
  global.fetch = jest.fn(
    (_url, options) =>
      new Promise((_resolve, reject) => {
        sentSignal = options?.signal as AbortSignal;
        sentSignal.addEventListener('abort', () => reject(new Error('aborted')));
      }),
  ) as unknown as typeof fetch;
  const controller = new AbortController();
  const work = nuniPlatformRequest(
    'personal-imports/write',
    handle,
    { records: [] },
    controller.signal,
  );
  const rejection = expect(work).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
  controller.abort();
  await rejection;
  expect(sentSignal?.aborted).toBe(true);
});

it('sends assignment file JSON and bytes only to the nuni.tw BFF', async () => {
  const fetchMock = jest.fn(async () => ({
    ok: true,
    text: async () => JSON.stringify({ id: 'cwf_11111111-1111-4111-8111-111111111111' }),
  }));
  global.fetch = fetchMock as unknown as typeof fetch;
  await nuniBffRequest(
    'class-workspaces/cw_11111111-1111-4111-8111-111111111111/assignments/cwa_22222222-2222-4222-8222-222222222222/files/intents',
    handle,
    {
      originalName: 'shot.jpg',
      contentType: 'image/jpeg',
      byteSize: 8,
      idempotencyKey: 'intent-key',
    },
  );
  expect(fetchMock.mock.calls[0]?.[0]).toBe(
    'https://nuni.tw/api/nuni/class-workspaces/cw_11111111-1111-4111-8111-111111111111/assignments/cwa_22222222-2222-4222-8222-222222222222/files/intents',
  );
  expect(fetchMock.mock.calls[0]?.[1]).toEqual(
    expect.objectContaining({
      method: 'POST',
      headers: expect.objectContaining({ Authorization: `Platform ${handle}` }),
    }),
  );
  await nuniBffFilePut(
    'class-workspaces/cw_11111111-1111-4111-8111-111111111111/assignments/cwa_22222222-2222-4222-8222-222222222222/files/cwf_11111111-1111-4111-8111-111111111111/content',
    handle,
    Uint8Array.from([0xff, 0xd8, 0xff]),
    'image/jpeg',
  );
  expect(String(fetchMock.mock.calls[1]?.[0])).toContain('https://nuni.tw/api/nuni/');
  expect(fetchMock.mock.calls[1]?.[1]).toEqual(
    expect.objectContaining({
      method: 'PUT',
      headers: expect.objectContaining({ Authorization: `Platform ${handle}` }),
    }),
  );
  await expect(nuniBffRequest('https://foreign.invalid', handle)).rejects.toMatchObject({
    code: 'INVALID_REQUEST',
  });
});

it.each([
  ['lost response', undefined, { status: 0, code: 'NETWORK_ERROR' }],
  ...[500, 502, 503, 504].map((status) => [
    `HTTP ${status}`,
    { ok: false, status, text: async () => '{"code":"REQUEST_FAILED"}' },
    { status, code: 'REQUEST_FAILED' },
  ]),
])('does not resend check-in after %s', async (_label, response, failure) => {
  const fetchMock = jest.fn();
  if (response) fetchMock.mockResolvedValueOnce(response);
  else
    fetchMock.mockRejectedValueOnce(new TypeError('Response lost after server accepted check-in'));
  fetchMock.mockResolvedValue({ ok: true, text: async () => '{}' });
  global.fetch = fetchMock as unknown as typeof fetch;
  const classroom = createNuniClassroom((path, input) => nuniPlatformRequest(path, handle, input));
  const workspaceId = 'cw_11111111-1111-4111-8111-111111111111';
  const sessionId = 'cws_22222222-2222-4222-8222-222222222222';

  await expect(classroom.checkIn(workspaceId, sessionId)).rejects.toMatchObject(failure);

  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledWith(
    `https://api.nuni.tw/v1/auth/platform/class-workspaces/${workspaceId}/classroom-sessions/${sessionId}/check-in`,
    expect.objectContaining({ method: 'POST', body: '{}' }),
  );
});

it('native v2 uses a fixed cookie-free bearer endpoint and never retries confirmations', async () => {
  const fetchMock = jest.fn(async () => ({ ok: false, status: 503, text: async () => '{"error":"TEMPORARILY_UNAVAILABLE"}' }));
  global.fetch = fetchMock as unknown as typeof fetch;
  const input = { schoolId: 'pu', conversationId: 'native-conv', token: 'signed.token', args: {} };
  await expect(nuniBffRequest('assistant-native/confirm', handle, input)).rejects.toMatchObject({ status: 503 });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(fetchMock).toHaveBeenCalledWith('https://nuni.tw/api/nuni/assistant-native/confirm', expect.objectContaining({
    method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store', body: JSON.stringify(input),
    headers: { Accept: 'application/json', Authorization: `Platform ${handle}`, 'Content-Type': 'application/json' },
  }));
});

it.each(['ask', 'assignment-targets', 'assignment-preview', 'cancel', 'reconcile'])('native %s has no hidden mutation retry', async action => {
  const fetchMock = jest.fn(async () => { throw new Error('network lost'); });
  global.fetch = fetchMock as unknown as typeof fetch;
  await expect(nuniBffRequest(`assistant-native/${action}`, handle, { schoolId: 'pu' })).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

it('native v2 rejects unknown actions, request-shape changes, queries and pre-cancelled requests before fetch', async () => {
  const fetchMock = jest.fn(); global.fetch = fetchMock;
  for (const path of ['assistant-native/execute', 'assistant-native/ask/extra'])
    await expect(nuniBffRequest(path, handle, {})).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  await expect(nuniBffRequest('assistant-native/ask', handle)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  await expect(nuniBffRequest('assistant-native/capability', handle, {})).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  await expect(nuniBffRequest('assistant-native/confirm', handle, {}, undefined, { schoolId: 'pu' })).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  const controller = new AbortController(); controller.abort();
  await expect(nuniBffRequest('assistant-native/confirm', handle, {}, controller.signal)).rejects.toMatchObject({ code: 'REQUEST_CANCELLED' });
  expect(fetchMock).not.toHaveBeenCalled();
});

it('native ask can await the 55-second server turn while confirmation times out without resending', async () => {
  jest.useFakeTimers();
  const fetchMock = jest.fn((_url: unknown, init: RequestInit) => new Promise((_resolve, reject) => {
    init.signal?.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
  }));
  global.fetch = fetchMock as unknown as typeof fetch;
  const controller = new AbortController();
  const pending = nuniBffRequest('assistant-native/ask', handle, { schoolId: 'pu' }, controller.signal).catch(error => error);
  await jest.advanceTimersByTimeAsync(55000);
  expect((fetchMock.mock.calls[0][1].signal as AbortSignal).aborted).toBe(false);
  await jest.advanceTimersByTimeAsync(10000);
  expect(await pending).toMatchObject({ code: 'NETWORK_ERROR' });
  expect(fetchMock).toHaveBeenCalledTimes(1);
  const confirm = nuniBffRequest('assistant-native/confirm', handle, { token: 'signed' }).catch(error => error);
  await jest.advanceTimersByTimeAsync(25000);
  expect(await confirm).toMatchObject({ code: 'NETWORK_ERROR' });
  expect(fetchMock).toHaveBeenCalledTimes(2);
});

it('accepts published menu item identifiers containing dots only in the merchant item segment', async () => {
  const fetcher = jest.fn(async () => ({ ok: true, status: 200, text: async () => '{}' }));
  global.fetch = fetcher as unknown as typeof fetch;
  const base = 'merchant-workspaces/school-one/shop-a/menu/items/';
  await nuniPlatformRequest(base + 'meal.v2', handle, {}, undefined, 'PUT');
  expect(fetcher).toHaveBeenCalledWith('https://api.nuni.tw/v1/auth/platform/' + base + 'meal.v2',
    expect.objectContaining({ method: 'PUT' }));
  for (const path of [base + '..', base + '../orders', 'orders/meal.v2', base + 'meal%2Fdetail'])
    await expect(nuniPlatformRequest(path, handle)).rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  expect(fetcher).toHaveBeenCalledTimes(1);
});
