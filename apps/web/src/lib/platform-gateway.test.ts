// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  handlePlatformAdmin,
  handlePlatformSocial,
  resetSchoolDirectoryCache,
  schoolDirectory,
} from './platform-gateway';
import { SESSION_COOKIE, openCookie, sealCookie, sessionContext } from './nuni/server';
const account = 'pa_33333333-3333-4333-8333-333333333333';
const fetcher = vi.fn();
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const active = () => ({ sessionHandle: `ps_${'a'.repeat(43)}`, expiresAt: Date.now() + 3600_000 });
function req(
  path: string,
  options: { body?: object; auth?: boolean; context?: string; origin?: string } = {},
) {
  const session = active();
  return new NextRequest(`https://nuni.tw/api/${path}`, {
    method: options.body ? 'POST' : 'GET',
    headers: {
      ...(options.auth
        ? {
            Cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, session)}`,
            'X-Campus-Session': options.context ?? sessionContext(session),
          }
        : {}),
      ...(options.body
        ? { 'Content-Type': 'application/json', Origin: options.origin ?? 'https://nuni.tw' }
        : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
}
beforeEach(() => {
  resetSchoolDirectoryCache();
  vi.stubEnv('CAMPUS_BACKEND', 'nuni');
  vi.stubEnv('BFF_SESSION_SECRET', 'unit-test-session-secret-longer-than-32-characters');
  vi.stubEnv('WEB_PUBLIC_ORIGIN', 'https://nuni.tw');
  vi.stubEnv('NUNI_API_BASE_URL', 'https://api.nuni.tw');
  vi.stubGlobal('fetch', fetcher.mockReset());
});
afterEach(() => {
  resetSchoolDirectoryCache();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});
it('rejects absent sessions and stale account context before API requests', async () => {
  expect((await handlePlatformAdmin(req('platform-admin/schools'), ['schools'])).status).toBe(401);
  expect(
    (
      await handlePlatformAdmin(
        req('platform-admin/schools', { auth: true, context: 'b'.repeat(43) }),
        ['schools'],
      )
    ).status,
  ).toBe(409);
  expect(fetcher).not.toHaveBeenCalled();
});
it('checks live operator authority and never fetches private operations for a normal account', async () => {
  fetcher.mockResolvedValue(
    json({ authenticated: true, platformAccountId: account, isPlatformOperator: false }),
  );
  expect(
    (await handlePlatformAdmin(req('platform-admin/schools', { auth: true }), ['schools'])).status,
  ).toBe(403);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0][0]).toMatch(/sessions\/current$/);
});
it('does not retain a prior operator grant across requests', async () => {
  fetcher
    .mockResolvedValueOnce(
      json({ authenticated: true, platformAccountId: account, isPlatformOperator: true }),
    )
    .mockResolvedValueOnce(json({ schools: [] }));
  expect(
    (await handlePlatformAdmin(req('platform-admin/schools?q=台灣&', { auth: true }), ['schools']))
      .status,
  ).toBe(200);
  expect(fetcher.mock.calls[1][0]).toBe(
    'https://api.nuni.tw/v1/auth/platform/ops/schools?q=%E5%8F%B0%E7%81%A3',
  );
  fetcher.mockResolvedValue(
    json({ authenticated: true, platformAccountId: account, isPlatformOperator: false }),
  );
  expect(
    (await handlePlatformAdmin(req('platform-admin/schools', { auth: true }), ['schools'])).status,
  ).toBe(403);
  expect(fetcher).toHaveBeenCalledTimes(3);
});
it('rejects cross-origin writes before login or operator lookup', async () => {
  expect(
    (
      await handlePlatformAdmin(
        req('platform-admin/login', {
          body: { email: 'operator@example.test', password: 'local-test-password' },
          origin: 'https://evil.test',
        }),
        ['login'],
      )
    ).status,
  ).toBe(403);
  expect(
    (
      await handlePlatformSocial(
        req('social/posts', { auth: true, body: {}, origin: 'https://evil.test' }),
        ['posts'],
      )
    ).status,
  ).toBe(403);
  expect(fetcher).not.toHaveBeenCalled();
});
it('never replaces an existing browser account during password login', async () => {
  const response = await handlePlatformAdmin(
    req('platform-admin/login', {
      auth: true,
      body: { email: 'operator@example.test', password: 'local-test-password' },
    }),
    ['login'],
  );
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ error: 'SIGN_OUT_REQUIRED' });
  expect(fetcher).not.toHaveBeenCalled();
});
it('stores only an encrypted HttpOnly session and returns no password or bearer handle', async () => {
  fetcher.mockResolvedValue(
    json({
      sessionHandle: active().sessionHandle,
      expiresInSeconds: 3600,
      platformAccountId: account,
      isPlatformOperator: true,
    }),
  );
  const response = await handlePlatformAdmin(
    req('platform-admin/login', {
      body: { email: 'operator@example.test', password: 'local-test-password' },
    }),
    ['login'],
  );
  expect(response.status).toBe(200);
  const output = await response.text();
  expect(output).not.toContain('local-test-password');
  expect(output).not.toContain('ps_');
  const cookie = response.cookies.get(SESSION_COOKIE);
  expect(cookie?.httpOnly).toBe(true);
  expect(openCookie(SESSION_COOKIE, cookie?.value)?.sessionHandle).toBe(active().sessionHandle);
});
it('revokes an invalid upstream login session instead of installing it', async () => {
  fetcher
    .mockResolvedValueOnce(
      json({
        sessionHandle: active().sessionHandle,
        expiresInSeconds: 86400,
        platformAccountId: account,
        isPlatformOperator: true,
      }),
    )
    .mockResolvedValueOnce(json({ signedOut: true }));
  const response = await handlePlatformAdmin(
    req('platform-admin/login', {
      body: { email: 'operator@example.test', password: 'local-test-password' },
    }),
    ['login'],
  );
  expect(response.status).toBe(502);
  expect(response.cookies.get(SESSION_COOKIE)).toBeUndefined();
  expect(fetcher.mock.calls[1][0]).toMatch(/logout$/);
});
it('constrains social routes and query scope before forwarding', async () => {
  expect(
    (await handlePlatformSocial(req('social/ops/reports', { auth: true }), ['ops', 'reports']))
      .status,
  ).toBe(404);
  expect(
    (
      await handlePlatformSocial(req('social/feed?tenantId=pu&tenantId=other', { auth: true }), [
        'feed',
      ])
    ).status,
  ).toBe(400);
  expect(
    (
      await handlePlatformSocial(
        req('social/posts', { auth: true, body: { text: 'hello', authorId: account } }),
        ['posts'],
      )
    ).status,
  ).toBe(400);
  expect(fetcher).not.toHaveBeenCalled();
});
it('forwards a scoped social request using only the sealed current session', async () => {
  fetcher.mockResolvedValue(json({ items: [], nextCursor: null }));
  const response = await handlePlatformSocial(req('social/feed?tenantId=pu', { auth: true }), [
    'feed',
  ]);
  expect(response.status).toBe(200);
  expect(fetcher.mock.calls[0][0]).toMatch(/social\/feed\?tenantId=pu$/);
  expect(fetcher.mock.calls[0][1].headers.Authorization).toBe(`Platform ${active().sessionHandle}`);
  expect(response.headers.get('Cache-Control')).toBe('no-store, private');
});
const directory = {
  schools: [{ tenantId: 'pu', displayName: '靜宜大學', status: 'open', internal: 'private' }],
};

it('projects only actual public school metadata', async () => {
  fetcher.mockResolvedValue(json(directory));
  const response = await schoolDirectory(req('schools'));
  expect(await response.json()).toEqual({
    schools: [{ id: 'pu', name: '靜宜大學', status: 'open' }],
  });
});

it('reuses a successful school directory within 60 seconds', async () => {
  const now = vi.spyOn(Date, 'now');
  let current = 1_700_000_000_000;
  now.mockImplementation(() => current);
  fetcher.mockResolvedValue(json(directory));
  expect((await schoolDirectory(req('schools'))).status).toBe(200);
  current += 59_000;
  expect(await (await schoolDirectory(req('schools'))).json()).toEqual({
    schools: [{ id: 'pu', name: '靜宜大學', status: 'open' }],
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
  now.mockRestore();
});

it('returns cached schools when the upstream directory is rate limited', async () => {
  const now = vi.spyOn(Date, 'now');
  let current = 1_700_000_000_000;
  now.mockImplementation(() => current);
  fetcher.mockResolvedValueOnce(json(directory)).mockResolvedValueOnce(json({}, 429));
  expect((await schoolDirectory(req('schools'))).status).toBe(200);
  current += 61_000;
  const response = await schoolDirectory(req('schools'));
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({
    schools: [{ id: 'pu', name: '靜宜大學', status: 'open' }],
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
  now.mockRestore();
});

it('returns the upstream error when a rate-limited directory has no cache', async () => {
  fetcher.mockResolvedValue(json({}, 429));
  const response = await schoolDirectory(req('schools'));
  expect(response.status).toBe(429);
  expect(await response.json()).toEqual({ error: 'REQUEST_FAILED' });
});

it('shares one upstream school directory request across concurrent callers', async () => {
  let release!: (value: Response) => void;
  fetcher.mockImplementation(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const pending = Promise.all([schoolDirectory(req('schools')), schoolDirectory(req('schools'))]);
  expect(fetcher).toHaveBeenCalledTimes(1);
  release(json(directory));
  const responses = await pending;
  expect(responses.map((item) => item.status)).toEqual([200, 200]);
  expect(await responses[0].json()).toEqual({
    schools: [{ id: 'pu', name: '靜宜大學', status: 'open' }],
  });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

function operatorThen(value: unknown) {
  fetcher
    .mockResolvedValueOnce(
      json({ authenticated: true, platformAccountId: account, isPlatformOperator: true }),
    )
    .mockResolvedValueOnce(json(value));
}

it('forwards pending school applications without the ops prefix', async () => {
  operatorThen({ applications: [] });
  const response = await handlePlatformAdmin(
    req('platform-admin/school-applications?scope=pending', { auth: true }),
    ['school-applications'],
  );
  expect(response.status).toBe(200);
  expect(fetcher.mock.calls[1][0]).toBe(
    'https://api.nuni.tw/v1/auth/platform/school-applications?scope=pending',
  );
  expect(fetcher.mock.calls[1][1].method).toBe('GET');
});

it('forwards school, people, merchant and affiliation writes to the matching nuni-api paths', async () => {
  const writes: Array<[string[], string, Record<string, unknown>]> = [
    [
      ['school-applications', 'app-1', 'decision'],
      'https://api.nuni.tw/v1/auth/platform/school-applications/app-1/decision',
      {
        decision: 'approve',
        reason: '資料齊全，先建檔未開放註冊。',
        idempotencyKey: 'school-decide-1',
      },
    ],
    [
      ['people', 'bind'],
      'https://api.nuni.tw/v1/auth/platform/ops/people/bind',
      {
        tenantId: 'school-one',
        role: 'school_admin',
        email: 'teacher@one.edu.tw',
        idempotencyKey: 'people-add-123',
      },
    ],
    [
      ['merchants', 'interest', 'interest-1', 'decision'],
      'https://api.nuni.tw/v1/auth/platform/ops/merchants/interest/interest-1/decision',
      { decision: 'approve', reason: '資料齊全，准予往下。', idempotencyKey: 'merchant-dec-1' },
    ],
    [
      [
        'merchants',
        'applications',
        'school-one',
        'fma_22222222-2222-4222-8222-222222222222',
        'decision',
      ],
      'https://api.nuni.tw/v1/auth/platform/ops/merchants/applications/school-one/fma_22222222-2222-4222-8222-222222222222/decision',
      { decision: 'approve', reason: '資料齊全，准予往下。', expectedVersion: 7 },
    ],
    [
      ['class-workspace-affiliation-applications', 'aff-1', 'decision'],
      'https://api.nuni.tw/v1/auth/platform/class-workspace-affiliation-applications/aff-1/decision',
      { decision: 'approve', reason: '合成掛靠測試，非正式認證', idempotencyKey: 'aff-decide-123' },
    ],
  ];
  for (const [segments, url, body] of writes) {
    operatorThen({});
    const response = await handlePlatformAdmin(
      req(`platform-admin/${segments.join('/')}`, { auth: true, body }),
      segments,
    );
    expect(response.status).toBe(200);
    expect(fetcher.mock.calls.at(-1)?.[0]).toBe(url);
    expect(fetcher.mock.calls.at(-1)?.[1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify(body),
      headers: expect.objectContaining({ 'Content-Type': 'application/json' }),
    });
  }
});

const guardedOperationPaths = [
  'people/bind',
  'merchants/interest/mpi_11111111-1111-4111-8111-111111111111/decision',
  'merchants/applications/school-one/fma_22222222-2222-4222-8222-222222222222/decision',
  'school-applications/soa_33333333-3333-4333-8333-333333333333/decision',
  'class-workspace-affiliation-applications/cwa_44444444-4444-4444-8444-444444444444/decision',
  'school-applications',
  'people/school-one/sp_55555555-5555-4555-8555-555555555555/role',
  'people/school-one/sp_55555555-5555-4555-8555-555555555555/suspend',
  'merchants/locations/school-one/loc-1/mode',
  'merchants/locations/school-one/loc-1/publish',
];

it.each(guardedOperationPaths)(
  'retains session, context, origin and live operator checks for %s',
  async (path) => {
    const segments = path.split('/');
    for (const [options, status] of [
      [{ body: {} }, 401],
      [{ auth: true, body: {}, context: 'b'.repeat(43) }, 409],
      [{ auth: true, body: {}, origin: 'https://evil.test' }, 403],
    ] as const) {
      const response = await handlePlatformAdmin(req(`platform-admin/${path}`, options), segments);
      expect(response.status).toBe(status);
      expect(fetcher).not.toHaveBeenCalled();
    }
    fetcher.mockResolvedValue(
      json({ authenticated: true, platformAccountId: account, isPlatformOperator: false }),
    );
    const denied = await handlePlatformAdmin(
      req(`platform-admin/${path}`, { auth: true, body: {} }),
      segments,
    );
    expect(denied.status).toBe(403);
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect(fetcher.mock.calls[0][0]).toMatch(/sessions\/current$/);
  },
);

it.each([
  'schools/school-one/people',
  'merchant-interest/interest-1/decision',
  'merchant-applications/application-1/decision',
  'merchants/applications/application-1/decision',
  'people/delete',
])('rejects unsupported or incomplete admin aliases: %s', async (path) => {
  operatorThen({});
  const response = await handlePlatformAdmin(
    req(`platform-admin/${path}`, { auth: true, body: {} }),
    path.split('/'),
  );
  expect(response.status).toBe(404);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([undefined, null, 0, -1, 1.5, '7', Number.MAX_SAFE_INTEGER + 1])(
  'requires a reviewed merchant application version before forwarding (%s)',
  async (expectedVersion) => {
    operatorThen({});
    const path =
      'merchants/applications/school-one/fma_22222222-2222-4222-8222-222222222222/decision';
    const response = await handlePlatformAdmin(
      req(`platform-admin/${path}`, {
        auth: true,
        body: { decision: 'approve', reason: '人工確認', expectedVersion },
      }),
      path.split('/'),
    );
    expect(response.status).toBe(400);
    expect(fetcher).toHaveBeenCalledTimes(1);
  },
);

it.each([
  {
    tenantId: '../other',
    role: 'school_admin',
    email: 'teacher@example.test',
    idempotencyKey: 'valid-key-123',
  },
  {
    tenantId: 'school-one',
    role: 'platform_operator',
    email: 'teacher@example.test',
    idempotencyKey: 'valid-key-123',
  },
  { tenantId: 'school-one', role: 'school_admin', idempotencyKey: 'valid-key-123' },
  {
    tenantId: 'school-one',
    role: 'school_admin',
    email: 'teacher@example.test',
    idempotencyKey: 'short',
  },
  {
    tenantId: 'school-one',
    role: 'school_admin',
    email: 'teacher@example.test',
    idempotencyKey: 'valid-key-123',
    actorId: account,
  },
])('rejects an invalid or caller-forged people binding before upstream writes', async (input) => {
  operatorThen({});
  const response = await handlePlatformAdmin(
    req('platform-admin/people/bind', { auth: true, body: input }),
    ['people', 'bind'],
  );
  expect(response.status).toBe(400);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('does not accept a body tenant override or idempotency key for a versioned merchant application decision', async () => {
  operatorThen({});
  const path =
    'merchants/applications/school-one/fma_22222222-2222-4222-8222-222222222222/decision';
  const response = await handlePlatformAdmin(
    req(`platform-admin/${path}`, {
      auth: true,
      body: {
        decision: 'approve',
        reason: '人工確認',
        expectedVersion: 7,
        tenantId: 'school-two',
        idempotencyKey: 'wrong-contract-123',
      },
    }),
    path.split('/'),
  );
  expect(response.status).toBe(400);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('does not forward operator writes when the nuni session is missing', async () => {
  expect(
    (
      await handlePlatformAdmin(
        req('platform-admin/school-applications/app-1/decision', {
          body: { decision: 'approve', reason: 'x', idempotencyKey: 'missing-session' },
        }),
        ['school-applications', 'app-1', 'decision'],
      )
    ).status,
  ).toBe(401);
  expect(fetcher).not.toHaveBeenCalled();
});

const newSchool = {
  displayName: '山川大學',
  proposedTenantId: 'mountain',
  proposedEmailDomain: 'mountain.edu.tw',
  contactName: '校方窗口',
  contactEmail: 'contact@mountain.edu.tw',
  justification: '平台營運人員手動新增學校：山川大學。',
  idempotencyKey: 'web-school-create-1',
};

it('lets an operator add a school, manage its staff and change how a store is listed', async () => {
  const person = 'sp_55555555-5555-4555-8555-555555555555';
  const writes: Array<[string, string, Record<string, unknown>]> = [
    // Filing is open to any platform account upstream, so it keeps its unprefixed path.
    ['school-applications', 'school-applications', newSchool],
    [
      `people/school-one/${person}/role`,
      `ops/people/school-one/${person}/role`,
      { role: 'school_staff', idempotencyKey: 'web-people-role-1' },
    ],
    ...(['suspend', 'revoke', 'restore'] as const).map(
      (action): [string, string, Record<string, unknown>] => [
        `people/school-one/${person}/${action}`,
        `ops/people/school-one/${person}/${action}`,
        { idempotencyKey: `web-people-${action}-1` },
      ],
    ),
    [
      'merchants/locations/school-one/loc-1/mode',
      'ops/merchants/locations/school-one/loc-1/mode',
      { merchantMode: 'showcase_link' },
    ],
    [
      'merchants/locations/school-one/loc-1/publish',
      'ops/merchants/locations/school-one/loc-1/publish',
      { published: false },
    ],
  ];
  for (const [path, upstream, body] of writes) {
    operatorThen({});
    const response = await handlePlatformAdmin(
      req(`platform-admin/${path}`, { auth: true, body }),
      path.split('/'),
    );
    expect(response.status, path).toBe(200);
    expect(fetcher.mock.calls.at(-1)?.[0]).toBe(`https://api.nuni.tw/v1/auth/platform/${upstream}`);
    expect(fetcher.mock.calls.at(-1)?.[1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify(body),
    });
  }
});

it.each([
  ['an uppercase school code', { proposedTenantId: 'Mountain' }],
  ['a one-letter school code', { proposedTenantId: 'm' }],
  ['a link instead of a domain', { proposedEmailDomain: 'https://mountain.edu.tw' }],
  ['a domain without a dot', { proposedEmailDomain: 'mountain' }],
  ['a contact address without a domain', { contactEmail: 'contact@' }],
  ['a one-letter name', { displayName: '山' }],
  ['a blank contact', { contactName: '   ' }],
  ['a missing explanation', { justification: '手動' }],
  ['a missing retry key', { idempotencyKey: undefined }],
  ['a field the form never sends', { tenantState: 'open' }],
])('does not file a school with %s', async (_label, patch) => {
  operatorThen({});
  const response = await handlePlatformAdmin(
    req('platform-admin/school-applications', { auth: true, body: { ...newSchool, ...patch } }),
    ['school-applications'],
  );
  expect(response.status).toBe(400);
  // Only the operator check reached the API.
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([
  ['people/school-one/person-1/role', { role: 'owner', idempotencyKey: 'web-people-1' }],
  ['people/school-one/person-1/role', { role: 'school_admin' }],
  ['people/school-one/person-1/suspend', { role: 'school_staff', idempotencyKey: 'web-people-1' }],
  ['people/school-one/person-1/restore', { idempotencyKey: 'short' }],
  ['merchants/locations/school-one/loc-1/mode', { merchantMode: 'hidden' }],
  ['merchants/locations/school-one/loc-1/mode', { merchantMode: 'full', published: true }],
  ['merchants/locations/school-one/loc-1/publish', { published: 'yes' }],
  ['merchants/locations/school-one/loc-1/publish', {}],
])('refuses a malformed change to %s', async (path, body) => {
  operatorThen({});
  const response = await handlePlatformAdmin(
    req(`platform-admin/${path}`, { auth: true, body }),
    path.split('/'),
  );
  expect(response.status).toBe(400);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([
  'people/School-One/person-1/role',
  'people/school-one/person 1/suspend',
  'people/school-one/person-1/delete',
  'merchants/locations/school-one/loc-1/delete',
  'merchants/locations/school-one/mode',
])('does not recognise %s as a management action', async (path) => {
  operatorThen({});
  const response = await handlePlatformAdmin(
    req(`platform-admin/${encodeURI(path)}`, {
      auth: true,
      body: { idempotencyKey: 'web-test-1' },
    }),
    path.split('/'),
  );
  expect(response.status).toBe(404);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('reports which extra operations the deployed API has, and none for an older API', async () => {
  operatorThen({ capabilities: ['school-reopen', 'made-up', 'merchant-onboarding'] });
  const current = await handlePlatformAdmin(req('platform-admin/capabilities', { auth: true }), [
    'capabilities',
  ]);
  expect(current.status).toBe(200);
  expect(await current.json()).toEqual({ capabilities: ['school-reopen', 'merchant-onboarding'] });
  expect(fetcher.mock.calls.at(-1)?.[0]).toBe(
    'https://api.nuni.tw/v1/auth/platform/ops/capabilities',
  );

  fetcher
    .mockResolvedValueOnce(
      json({ authenticated: true, platformAccountId: account, isPlatformOperator: true }),
    )
    .mockResolvedValueOnce(json({ error: { code: 'NOT_FOUND' } }, 404));
  const older = await handlePlatformAdmin(req('platform-admin/capabilities', { auth: true }), [
    'capabilities',
  ]);
  expect(older.status).toBe(200);
  expect(await older.json()).toEqual({ capabilities: [] });
});

it('does not hide a real failure behind an empty list of extra operations', async () => {
  fetcher
    .mockResolvedValueOnce(
      json({ authenticated: true, platformAccountId: account, isPlatformOperator: true }),
    )
    .mockResolvedValueOnce(json({ error: { code: 'FORBIDDEN' } }, 403));
  const response = await handlePlatformAdmin(req('platform-admin/capabilities', { auth: true }), [
    'capabilities',
  ]);
  expect(response.status).toBe(403);

  operatorThen({ capabilities: [] });
  const filtered = await handlePlatformAdmin(
    req('platform-admin/capabilities?all=1', { auth: true }),
    ['capabilities'],
  );
  expect(filtered.status).toBe(400);
});

it('lets an operator hold a school role for someone who has not signed in, list and cancel it', async () => {
  operatorThen({ tenantId: 'school-one', invites: [] });
  const read = await handlePlatformAdmin(
    req('platform-admin/school-invites?tenantId=school-one', { auth: true }),
    ['school-invites'],
  );
  expect(read.status).toBe(200);
  expect(fetcher.mock.calls.at(-1)?.[0]).toBe(
    'https://api.nuni.tw/v1/auth/platform/ops/school-invites?tenantId=school-one',
  );

  operatorThen({ tenantId: 'school-one', invites: [] });
  const held = await handlePlatformAdmin(
    req('platform-admin/school-invites', {
      auth: true,
      body: {
        tenantId: 'school-one',
        email: ' dean@school.example ',
        role: 'school_admin',
        idempotencyKey: 'web-invite-1',
      },
    }),
    ['school-invites'],
  );
  expect(held.status).toBe(200);
  expect(fetcher.mock.calls.at(-1)?.[0]).toBe(
    'https://api.nuni.tw/v1/auth/platform/ops/school-invites',
  );
  expect(JSON.parse(fetcher.mock.calls.at(-1)?.[1].body)).toEqual({
    tenantId: 'school-one',
    email: 'dean@school.example',
    role: 'school_admin',
    idempotencyKey: 'web-invite-1',
  });

  operatorThen({ tenantId: 'school-one', invites: [] });
  const cancelled = await handlePlatformAdmin(
    req('platform-admin/school-invites/school-one/inv_1/revoke', {
      auth: true,
      body: { idempotencyKey: 'web-invite-2' },
    }),
    ['school-invites', 'school-one', 'inv_1', 'revoke'],
  );
  expect(cancelled.status).toBe(200);
  expect(fetcher.mock.calls.at(-1)?.[0]).toBe(
    'https://api.nuni.tw/v1/auth/platform/ops/school-invites/school-one/inv_1/revoke',
  );
  expect(fetcher.mock.calls.at(-1)?.[1]).toMatchObject({
    method: 'POST',
    body: JSON.stringify({ idempotencyKey: 'web-invite-2' }),
  });
});

const invite = {
  tenantId: 'school-one',
  email: 'dean@school.example',
  role: 'school_admin',
  idempotencyKey: 'web-invite-1',
};
it.each([
  ['school-invites', { ...invite, tenantId: 'School One' }],
  ['school-invites', { ...invite, email: 'dean' }],
  ['school-invites', { ...invite, email: `${'x'.repeat(196)}@a.tw` }],
  ['school-invites', { ...invite, role: 'owner' }],
  ['school-invites', { ...invite, idempotencyKey: 'short' }],
  ['school-invites', { ...invite, personId: 'person-1' }],
  ['school-invites/school-one/inv_1/revoke', {}],
  ['school-invites/school-one/inv_1/revoke', { idempotencyKey: 'web-invite-2', reason: 'x' }],
])('refuses a malformed held-role request to %s', async (path, body) => {
  operatorThen({});
  const response = await handlePlatformAdmin(
    req(`platform-admin/${path}`, { auth: true, body }),
    path.split('/'),
  );
  expect(response.status).toBe(400);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each(['school-invites/School-One/inv_1/revoke', 'school-invites/school-one/inv_1/delete'])(
  'does not recognise %s as a held-role action',
  async (path) => {
    operatorThen({});
    const response = await handlePlatformAdmin(
      req(`platform-admin/${path}`, { auth: true, body: { idempotencyKey: 'web-invite-2' } }),
      path.split('/'),
    );
    expect(response.status).toBe(404);
    expect(fetcher).toHaveBeenCalledTimes(1);
  },
);

const onBehalf = {
  applicantEmail: 'owner@shop.example',
  tenantId: 'school-one',
  campusId: 'main',
  businessKind: 'company',
  legalName: '青禾餐飲有限公司',
  brandName: '青禾便當',
  contactName: '王小明',
  contactEmail: 'owner@shop.example',
  contactPhone: '0912345678',
  locationName: '青禾便當一店',
  operatingAddress: '學生餐廳 1 樓',
  serviceModes: ['pickup'],
  idempotencyKey: '11111111-1111-4111-8111-111111111111',
};

it('lets an operator reopen a school, open it for stores and file a store application', async () => {
  operatorThen({ tenantId: 'school-one', open: true, note: '', campuses: [] });
  const read = await handlePlatformAdmin(
    req('platform-admin/schools/school-one/merchant-onboarding', { auth: true }),
    ['schools', 'school-one', 'merchant-onboarding'],
  );
  expect(read.status).toBe(200);
  expect(fetcher.mock.calls.at(-1)?.[0]).toBe(
    'https://api.nuni.tw/v1/auth/platform/ops/schools/school-one/merchant-onboarding',
  );

  const writes: Array<[string, Record<string, unknown>]> = [
    [
      'schools/school-one/reopen',
      { reason: '校方已補齊資料，恢復服務。', idempotencyKey: 'web-school-reopen-1' },
    ],
    [
      'schools/school-one/merchant-onboarding',
      { open: true, note: '歡迎校內攤商', idempotencyKey: 'web-school-stores-1' },
    ],
    ['schools/school-one/merchant-onboarding', { open: false, idempotencyKey: 'web-stores-2' }],
  ];
  for (const [path, body] of writes) {
    operatorThen({});
    const response = await handlePlatformAdmin(
      req(`platform-admin/${path}`, { auth: true, body }),
      path.split('/'),
    );
    expect(response.status, path).toBe(200);
    expect(fetcher.mock.calls.at(-1)?.[0]).toBe(`https://api.nuni.tw/v1/auth/platform/ops/${path}`);
    expect(fetcher.mock.calls.at(-1)?.[1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify(body),
    });
  }

  operatorThen({});
  const filed = await handlePlatformAdmin(
    req('platform-admin/merchants/applications/on-behalf', {
      auth: true,
      body: { ...onBehalf, applicantEmail: ' owner@shop.example ', brandName: ' 青禾便當 ' },
    }),
    ['merchants', 'applications', 'on-behalf'],
  );
  expect(filed.status).toBe(200);
  expect(fetcher.mock.calls.at(-1)?.[0]).toBe(
    'https://api.nuni.tw/v1/auth/platform/ops/merchants/applications/on-behalf',
  );
  // Trimmed the same way a store's own application is, with the store's account attached.
  expect(JSON.parse(fetcher.mock.calls.at(-1)?.[1].body)).toEqual(onBehalf);
});

it.each([
  ['schools/school-one/merchant-onboarding', { open: 'yes', idempotencyKey: 'web-stores-1' }],
  ['schools/school-one/merchant-onboarding', { open: true }],
  [
    'schools/school-one/merchant-onboarding',
    { open: true, note: 'x'.repeat(401), idempotencyKey: 'web-stores-1' },
  ],
  [
    'schools/school-one/merchant-onboarding',
    { open: true, idempotencyKey: 'web-stores-1', campuses: [] },
  ],
  ['schools/school-one/reopen', { reason: '恢復服務', idempotencyKey: 'web-1', lifecycle: 'open' }],
])('refuses a malformed change to %s', async (path, body) => {
  operatorThen({});
  const response = await handlePlatformAdmin(
    req(`platform-admin/${path}`, { auth: true, body }),
    path.split('/'),
  );
  expect(response.status).toBe(400);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([
  ['an account address that is not an email', { applicantEmail: 'owner' }, 400],
  ['no account address', { applicantEmail: undefined }, 400],
  ['a campus code the API would never issue', { campusId: 'Main Campus' }, 422],
  ['no way to serve', { serviceModes: [] }, 422],
  ['a short retry key', { idempotencyKey: 'short' }, 422],
  ['a field the form never sends', { state: 'approved' }, 400],
])('does not file a store application with %s', async (_label, patch, status) => {
  operatorThen({});
  const response = await handlePlatformAdmin(
    req('platform-admin/merchants/applications/on-behalf', {
      auth: true,
      body: { ...onBehalf, ...patch },
    }),
    ['merchants', 'applications', 'on-behalf'],
  );
  expect(response.status).toBe(status);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('rejects oversight routes before operator lookup when the session is missing', async () => {
  expect(
    (
      await handlePlatformAdmin(req('platform-admin/oversight/lost-found'), [
        'oversight',
        'lost-found',
      ])
    ).status,
  ).toBe(401);
  expect(fetcher).not.toHaveBeenCalled();
});

it('never fetches oversight data for a signed-in account that is not a platform operator', async () => {
  fetcher.mockResolvedValue(
    json({ authenticated: true, platformAccountId: account, isPlatformOperator: false }),
  );
  expect(
    (
      await handlePlatformAdmin(req('platform-admin/oversight/lost-found', { auth: true }), [
        'oversight',
        'lost-found',
      ])
    ).status,
  ).toBe(403);
  expect(fetcher).toHaveBeenCalledTimes(1);
  expect(fetcher.mock.calls[0][0]).toMatch(/sessions\/current$/);
});

const person = 'pa_44444444-4444-4444-8444-444444444444';
const accountChange = { reason: '冒用他人身分，先停用等候查證。', idempotencyKey: 'web-account-1' };

it('looks up one account by its full address or its account id, and lists platform admins', async () => {
  operatorThen({ accounts: [] });
  const byEmail = await handlePlatformAdmin(
    req(`platform-admin/accounts?email=${encodeURIComponent(' Someone@School.example ')}`, {
      auth: true,
    }),
    ['accounts'],
  );
  expect(byEmail.status).toBe(200);
  expect(await byEmail.json()).toEqual({ accounts: [] });
  expect(fetcher.mock.calls.at(-1)?.[0]).toBe(
    'https://api.nuni.tw/v1/auth/platform/ops/accounts?email=Someone%40School.example',
  );
  expect(fetcher.mock.calls.at(-1)?.[1].method).toBe('GET');

  operatorThen({ accounts: [] });
  const byId = await handlePlatformAdmin(
    req(`platform-admin/accounts?accountId=${person}`, { auth: true }),
    ['accounts'],
  );
  expect(byId.status).toBe(200);
  expect(fetcher.mock.calls.at(-1)?.[0]).toBe(
    `https://api.nuni.tw/v1/auth/platform/ops/accounts?accountId=${person}`,
  );

  operatorThen({ operators: [] });
  const operators = await handlePlatformAdmin(req('platform-admin/operators', { auth: true }), [
    'operators',
  ]);
  expect(operators.status).toBe(200);
  expect(fetcher.mock.calls.at(-1)?.[0]).toBe('https://api.nuni.tw/v1/auth/platform/ops/operators');
});

it.each([
  ['nothing to look up', '', 422],
  ['both an address and an id', `?email=a%40b.example&accountId=${person}`, 422],
  ['an empty address', '?email=%20%20', 422],
  ['a partial address', '?email=someone', 422],
  ['an address with a space inside', '?email=some%20one%40b.example', 422],
  ['an address longer than 320 characters', `?email=${'x'.repeat(316)}%40b.tw`, 422],
  ['an id the API never issues', '?accountId=pa_123', 422],
  ['an id in capitals', `?accountId=${person.toUpperCase()}`, 422],
  ['the same address twice', '?email=a%40b.example&email=c%40d.example', 400],
  ['a search instead of an exact match', '?q=someone', 400],
  ['a page size', '?email=a%40b.example&limit=50', 400],
])('does not look up an account with %s', async (_label, search, status) => {
  operatorThen({ accounts: [] });
  const response = await handlePlatformAdmin(
    req(`platform-admin/accounts${search}`, { auth: true }),
    ['accounts'],
  );
  expect(response.status).toBe(status);
  // Only the operator check reached the API, and the refusal does not repeat the address.
  expect(fetcher).toHaveBeenCalledTimes(1);
  const output = await response.text();
  expect(output).not.toContain('b.example');
  expect(output).not.toContain('someone');
});

it('does not take a query on the platform admin list or open an account as a page', async () => {
  fetcher.mockImplementation(async () =>
    json({ authenticated: true, platformAccountId: account, isPlatformOperator: true }),
  );
  expect(
    (
      await handlePlatformAdmin(req('platform-admin/operators?all=1', { auth: true }), [
        'operators',
      ])
    ).status,
  ).toBe(400);
  expect(
    (
      await handlePlatformAdmin(req(`platform-admin/accounts/${person}`, { auth: true }), [
        'accounts',
        person,
      ])
    ).status,
  ).toBe(404);
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('suspends and reinstates an account and adds or removes a platform admin on the matching paths', async () => {
  const writes: Array<[string, Record<string, unknown>]> = [
    [`accounts/${person}/suspend`, accountChange],
    [`accounts/${person}/reinstate`, { ...accountChange, idempotencyKey: 'web-account-2' }],
    ['operators', { platformAccountId: person, ...accountChange, idempotencyKey: 'web-admin-1' }],
    [`operators/${person}/revoke`, { ...accountChange, idempotencyKey: 'web-admin-2' }],
  ];
  for (const [path, body] of writes) {
    operatorThen({ platformAccountId: person, state: 'active' });
    const response = await handlePlatformAdmin(
      req(`platform-admin/${path}`, { auth: true, body }),
      path.split('/'),
    );
    expect(response.status, path).toBe(200);
    expect(fetcher.mock.calls.at(-1)?.[0]).toBe(`https://api.nuni.tw/v1/auth/platform/ops/${path}`);
    expect(fetcher.mock.calls.at(-1)?.[1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify(body),
    });
  }
});

it.each([
  `accounts/${person}/suspend`,
  `accounts/${person}/reinstate`,
  'operators',
  `operators/${person}/revoke`,
])('retains session, context, origin and live operator checks for %s', async (path) => {
  const segments = path.split('/');
  for (const [options, status] of [
    [{ body: {} }, 401],
    [{ auth: true, body: {}, context: 'b'.repeat(43) }, 409],
    [{ auth: true, body: {}, origin: 'https://evil.test' }, 403],
  ] as const) {
    const response = await handlePlatformAdmin(req(`platform-admin/${path}`, options), segments);
    expect(response.status).toBe(status);
    expect(fetcher).not.toHaveBeenCalled();
  }
  fetcher.mockResolvedValue(
    json({ authenticated: true, platformAccountId: account, isPlatformOperator: false }),
  );
  const denied = await handlePlatformAdmin(
    req(`platform-admin/${path}`, { auth: true, body: {} }),
    segments,
  );
  expect(denied.status).toBe(403);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([
  [`accounts/${person}/suspend`, { idempotencyKey: 'web-account-1' }],
  [`accounts/${person}/suspend`, { ...accountChange, reason: '先停用' }],
  [`accounts/${person}/suspend`, { ...accountChange, reason: '     停用 ' }],
  [`accounts/${person}/suspend`, { ...accountChange, reason: 'x'.repeat(1001) }],
  [`accounts/${person}/reinstate`, { reason: accountChange.reason }],
  [`accounts/${person}/reinstate`, { ...accountChange, idempotencyKey: 'short' }],
  [`accounts/${person}/suspend`, { ...accountChange, state: 'deleted' }],
  [`accounts/${person}/suspend`, { ...accountChange, platformAccountId: account }],
  ['operators', accountChange],
  ['operators', { ...accountChange, platformAccountId: 'pa_123' }],
  ['operators', { ...accountChange, platformAccountId: person, role: 'school_admin' }],
  [`operators/${person}/revoke`, { idempotencyKey: 'web-admin-2' }],
  [`operators/${person}/revoke`, { ...accountChange, platformAccountId: person }],
])('refuses a malformed account change to %s', async (path, body) => {
  operatorThen({});
  const response = await handlePlatformAdmin(
    req(`platform-admin/${path}`, { auth: true, body }),
    path.split('/'),
  );
  expect(response.status).toBe(400);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([
  'accounts',
  `accounts/${person}`,
  `accounts/${person}/delete`,
  `accounts/${person.toUpperCase()}/suspend`,
  'accounts/pa_123/suspend',
  `accounts/${person}/suspend/now`,
  `operators/${person}`,
  `operators/${person}/grant`,
  'operators/pa_123/revoke',
])('does not recognise %s as an account action', async (path) => {
  operatorThen({});
  const response = await handlePlatformAdmin(
    req(`platform-admin/${path}`, { auth: true, body: accountChange }),
    path.split('/'),
  );
  expect(response.status).toBe(404);
  expect(fetcher).toHaveBeenCalledTimes(1);
});
