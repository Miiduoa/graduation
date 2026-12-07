// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { handleSchoolAdmin } from './school-admin-gateway';
import { SESSION_COOKIE, sealCookie, sessionContext } from './nuni/server';

const account = 'pa_33333333-3333-4333-8333-333333333333';
const person = 'sp_55555555-5555-4555-8555-555555555555';
const fetcher = vi.fn();
const json = (value: unknown, status = 200) =>
  new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json' } });
const active = () => ({ sessionHandle: `ps_${'a'.repeat(43)}`, expiresAt: Date.now() + 3600_000 });

function req(
  path: string,
  options: { body?: object; auth?: boolean; context?: string; origin?: string } = {},
) {
  const session = active();
  return new NextRequest(`https://nuni.tw/api/school-admin/${path}`, {
    method: options.body ? 'POST' : 'GET',
    headers: {
      ...(options.auth === false
        ? {}
        : {
            Cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, session)}`,
            'X-Campus-Session': options.context ?? sessionContext(session),
          }),
      ...(options.body
        ? { 'Content-Type': 'application/json', Origin: options.origin ?? 'https://nuni.tw' }
        : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });
}

function call(path: string, options: Parameters<typeof req>[1] = {}) {
  return handleSchoolAdmin(req(path, options), path.split('?')[0].split('/'));
}

type Role = { tenantId: string; schoolName: string; personId: string; role: string };
const adminOfOne: Role = {
  tenantId: 'school-one',
  schoolName: '第一學校',
  personId: person,
  role: 'school_admin',
};
const staffOfTwo: Role = {
  tenantId: 'school-two',
  schoolName: '第二學校',
  personId: 'sp_66666666-6666-4666-8666-666666666666',
  role: 'school_staff',
};

/** The account's roles as the API reports them, then whatever the forwarded call answers. */
function signedIn(roles: Role[] | undefined, then?: unknown, status = 200) {
  fetcher.mockResolvedValueOnce(
    json({
      authenticated: true,
      platformAccountId: account,
      isPlatformOperator: false,
      ...(roles ? { schoolIssuedRoles: roles } : {}),
    }),
  );
  if (then !== undefined) fetcher.mockResolvedValueOnce(json(then, status));
}

const roster = {
  tenantId: 'school-one',
  displayName: '第一學校',
  tenantState: 'open',
  hasRoleAdmin: true,
  roleAdmins: [{ personId: person, displayName: '校方負責人' }],
  people: [],
  honesty: '',
};

beforeEach(() => {
  vi.stubEnv('CAMPUS_BACKEND', 'nuni');
  vi.stubEnv('BFF_SESSION_SECRET', 'unit-test-session-secret-longer-than-32-characters');
  vi.stubEnv('WEB_PUBLIC_ORIGIN', 'https://nuni.tw');
  vi.stubEnv('NUNI_API_BASE_URL', 'https://api.nuni.tw');
  // Unless a test says otherwise the API predates the list of extra operations.
  vi.stubGlobal(
    'fetch',
    fetcher
      .mockReset()
      .mockImplementation(async (url: string) =>
        String(url).endsWith('/ops/capabilities')
          ? json({ error: { code: 'NOT_FOUND' } }, 404)
          : undefined,
      ),
  );
});

/** The deployed API says which extra operations it has. */
function apiCan(capabilities: unknown, status = 200) {
  fetcher.mockImplementation(async (url: string) =>
    String(url).endsWith('/ops/capabilities') ? json({ capabilities }, status) : undefined,
  );
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it('asks nothing of the API without a signed-in browser session', async () => {
  expect((await call('workspace', { auth: false })).status).toBe(401);
  expect((await call('workspace', { context: 'b'.repeat(43) })).status).toBe(409);
  expect(
    (
      await call('people/bind', {
        origin: 'https://evil.test',
        body: { tenantId: 'school-one', role: 'school_staff', email: 'a@one.edu.tw' },
      })
    ).status,
  ).toBe(403);
  expect(fetcher).not.toHaveBeenCalled();
});

it('is unavailable when the school backend is switched off', async () => {
  vi.stubEnv('CAMPUS_BACKEND', 'firebase');
  expect((await call('workspace')).status).toBe(503);
  expect(fetcher).not.toHaveBeenCalled();
});

it("shows an administrator their own school's staff", async () => {
  signedIn([staffOfTwo, adminOfOne], roster);
  const response = await call('workspace');
  expect(response.status).toBe(200);
  // The school they can manage comes first, and the browser never receives person ids.
  expect(await response.json()).toEqual({
    schools: [
      { tenantId: 'school-two', schoolName: '第二學校', role: 'school_staff' },
      { tenantId: 'school-one', schoolName: '第一學校', role: 'school_admin' },
    ],
    school: { tenantId: 'school-one', schoolName: '第一學校', role: 'school_admin' },
    people: roster,
    capabilities: [],
  });
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    'https://api.nuni.tw/v1/auth/platform/sessions/current',
    'https://api.nuni.tw/v1/auth/platform/ops/people?tenantId=school-one',
    'https://api.nuni.tw/v1/auth/platform/ops/capabilities',
  ]);
  expect(fetcher.mock.calls[1][1].headers.Authorization).toBe(`Platform ps_${'a'.repeat(43)}`);
});

it('tells a staff member their role without reading the staff list', async () => {
  signedIn([staffOfTwo]);
  const response = await call('workspace');
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({
    school: { tenantId: 'school-two', role: 'school_staff' },
    people: null,
    capabilities: [],
  });
  // The role lookup and the list of extra operations; never the staff list.
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    'https://api.nuni.tw/v1/auth/platform/sessions/current',
    'https://api.nuni.tw/v1/auth/platform/ops/capabilities',
  ]);
});

it('passes on which extra operations the deployed API has', async () => {
  apiCan(['school-detail', 'made-up', 'school-merchants']);
  signedIn([adminOfOne], roster);
  const response = await call('workspace');
  expect(response.status).toBe(200);
  expect((await response.json()).capabilities).toEqual(['school-detail', 'school-merchants']);
});

it.each([
  ['fails', 503],
  ['answers nonsense', 200],
])('still opens the page when the list of extra operations %s', async (_label, status) => {
  apiCan('nonsense', status);
  signedIn([adminOfOne], roster);
  const response = await call('workspace');
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ people: roster, capabilities: [] });
});

const schoolRow = {
  kind: 'tenant',
  applicationId: null,
  tenantId: 'school-one',
  displayName: '第一學校',
  emailDomain: 'one.edu.tw',
  lifecycle: 'open',
  description: '',
  modules: { leave: true, identity: false, food: true },
  peopleCount: 1,
  merchantCount: 1,
};

it.each([
  ['school', 'ops/schools/school-one', { school: schoolRow }],
  ['merchants', 'ops/schools/school-one/merchants', { catalog: [] }],
])('reads the administrator’s own %s', async (path, upstream, answer) => {
  signedIn([adminOfOne], answer);
  const response = await call(`${path}?tenantId=school-one`);
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(answer);
  expect(fetcher.mock.calls.map(([url]) => url)).toEqual([
    'https://api.nuni.tw/v1/auth/platform/sessions/current',
    `https://api.nuni.tw/v1/auth/platform/${upstream}`,
  ]);
});

it.each(['school', 'merchants'])('keeps %s to the school’s own administrator', async (path) => {
  signedIn([adminOfOne]);
  const other = await call(`${path}?tenantId=school-two`);
  expect(other.status).toBe(403);
  expect(await other.json()).toEqual({ error: 'SCHOOL_ADMIN_TENANT_LOCKED' });
  signedIn([staffOfTwo]);
  const staff = await call(`${path}?tenantId=school-two`);
  expect(staff.status).toBe(403);
  expect(await staff.json()).toEqual({ error: 'SCHOOL_ADMIN_REQUIRED' });
  signedIn([adminOfOne]);
  expect((await call(path)).status).toBe(400);
  // Three role lookups, nothing forwarded.
  expect(fetcher).toHaveBeenCalledTimes(3);
});

it.each([
  [
    'school/profile',
    { displayName: '第一學校（新）', description: '說明', idempotencyKey: 'web-school-profile-1' },
    'ops/schools/school-one/profile',
  ],
  [
    'school/modules',
    { leave: true, identity: false, food: true, idempotencyKey: 'web-school-modules-1' },
    'ops/schools/school-one/modules',
  ],
  [
    'merchants/loc_1/mode',
    { merchantMode: 'info_only' },
    'ops/merchants/locations/school-one/loc_1/mode',
  ],
  [
    'merchants/loc_1/publish',
    { published: false },
    'ops/merchants/locations/school-one/loc_1/publish',
  ],
])('forwards the administrator’s own %s change', async (path, change, upstream) => {
  signedIn([adminOfOne], schoolRow);
  const response = await call(path, { body: { tenantId: 'school-one', ...change } });
  expect(response.status).toBe(200);
  // The school travels in the path the API expects, never in the forwarded body.
  expect(fetcher.mock.calls[1][0]).toBe(`https://api.nuni.tw/v1/auth/platform/${upstream}`);
  expect(fetcher.mock.calls[1][1]).toMatchObject({ method: 'POST', body: JSON.stringify(change) });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it.each([
  ['school/profile', { displayName: ' ', description: '', idempotencyKey: 'web-school-1' }],
  ['school/profile', { displayName: '第一學校', idempotencyKey: 'web-school-1' }],
  [
    'school/profile',
    { displayName: '第一學校', description: 'x'.repeat(401), idempotencyKey: 'web-school-1' },
  ],
  [
    'school/profile',
    { displayName: '第一學校', description: '', idempotencyKey: 'web-school-1', lifecycle: 'open' },
  ],
  ['school/modules', { leave: true, identity: false, idempotencyKey: 'web-school-1' }],
  ['school/modules', { leave: 'yes', identity: false, food: true, idempotencyKey: 'web-school-1' }],
  ['school/modules', { leave: true, identity: false, food: true }],
  ['merchants/loc_1/mode', { merchantMode: 'everything' }],
  ['merchants/loc_1/mode', { merchantMode: 'full', published: true }],
  ['merchants/loc_1/publish', { published: 'yes' }],
])('refuses the malformed school change %s %j', async (path, change) => {
  signedIn([adminOfOne]);
  expect((await call(path, { body: { tenantId: 'school-one', ...change } })).status).toBe(400);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('keeps school and store changes to the school’s own administrator', async () => {
  for (const [path, change] of [
    ['school/profile', { displayName: '別校', description: '', idempotencyKey: 'web-school-1' }],
    ['merchants/loc_1/publish', { published: true }],
  ] as const) {
    signedIn([adminOfOne]);
    const other = await call(path, { body: { tenantId: 'school-two', ...change } });
    expect(other.status).toBe(403);
    expect(await other.json()).toEqual({ error: 'SCHOOL_ADMIN_TENANT_LOCKED' });
    signedIn([staffOfTwo]);
    const staff = await call(path, { body: { tenantId: 'school-two', ...change } });
    expect(staff.status).toBe(403);
    expect(await staff.json()).toEqual({ error: 'SCHOOL_ADMIN_REQUIRED' });
  }
  // Four role lookups, nothing forwarded.
  expect(fetcher).toHaveBeenCalledTimes(4);
});

it('opens the school that was asked for when the account belongs to several', async () => {
  signedIn([adminOfOne, { ...adminOfOne, tenantId: 'school-three', schoolName: '第三學校' }], {
    ...roster,
    tenantId: 'school-three',
  });
  const response = await call('workspace?tenantId=school-three');
  expect(response.status).toBe(200);
  expect((await response.json()).school.tenantId).toBe('school-three');
  expect(fetcher.mock.calls[1][0]).toBe(
    'https://api.nuni.tw/v1/auth/platform/ops/people?tenantId=school-three',
  );
});

it('never reads a school the account has no role in', async () => {
  signedIn([adminOfOne]);
  const response = await call('workspace?tenantId=school-nine');
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ error: 'SCHOOL_ADMIN_TENANT_LOCKED' });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('says so when the account has not been added to any school', async () => {
  signedIn([]);
  const response = await call('workspace');
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ error: 'SCHOOL_ROLE_REQUIRED' });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([
  ['a missing role list', undefined],
  ['an unknown role', [{ ...adminOfOne, role: 'owner' }]],
  ['a malformed school code', [{ ...adminOfOne, tenantId: '../school-one' }]],
  ['a nameless school', [{ ...adminOfOne, schoolName: ' ' }]],
])('does not guess from %s', async (_label, roles) => {
  signedIn(roles as Role[] | undefined);
  expect((await call('workspace')).status).toBe(502);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each(['workspace?tenantId=School', 'workspace?q=x', 'workspace?tenantId=a-b&tenantId=c-d'])(
  'rejects the malformed read %s',
  async (path) => {
    signedIn([adminOfOne]);
    expect((await call(path)).status).toBe(400);
    expect(fetcher).toHaveBeenCalledTimes(1);
  },
);

it.each(['people', 'schools', 'workspace/extra'])('has nothing to read at %s', async (path) => {
  signedIn([adminOfOne]);
  expect((await call(path)).status).toBe(404);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('adds a person to the administrator’s own school', async () => {
  signedIn([adminOfOne], roster);
  const body = {
    tenantId: 'school-one',
    role: 'school_staff',
    email: 'teacher@one.edu.tw',
    idempotencyKey: 'web-people-add-1',
  };
  const response = await call('people/bind', { body });
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual(roster);
  expect(fetcher.mock.calls[1][0]).toBe('https://api.nuni.tw/v1/auth/platform/ops/people/bind');
  expect(fetcher.mock.calls[1][1]).toMatchObject({ method: 'POST', body: JSON.stringify(body) });
});

it.each(['role', 'suspend', 'revoke', 'restore'] as const)(
  'forwards a %s change for a person in the administrator’s own school',
  async (action) => {
    signedIn([adminOfOne], roster);
    const change =
      action === 'role'
        ? { role: 'school_admin', idempotencyKey: 'web-people-role-1' }
        : { idempotencyKey: `web-people-${action}-1` };
    const response = await call(`people/${person}/${action}`, {
      body: { tenantId: 'school-one', ...change },
    });
    expect(response.status).toBe(200);
    // The school travels in the path the API expects, never in the forwarded body.
    expect(fetcher.mock.calls[1][0]).toBe(
      `https://api.nuni.tw/v1/auth/platform/ops/people/school-one/${person}/${action}`,
    );
    expect(fetcher.mock.calls[1][1]).toMatchObject({
      method: 'POST',
      body: JSON.stringify(change),
    });
  },
);

it('refuses to change another school, whatever the page sends', async () => {
  for (const path of ['people/bind', `people/${person}/suspend`]) {
    signedIn([adminOfOne]);
    const response = await call(path, {
      body: {
        tenantId: 'school-two',
        role: 'school_admin',
        email: 'me@one.edu.tw',
        idempotencyKey: 'web-people-add-1',
      },
    });
    expect(response.status).toBe(403);
    expect(await response.json()).toEqual({ error: 'SCHOOL_ADMIN_TENANT_LOCKED' });
  }
  // Two role lookups, nothing forwarded.
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it('refuses staff who try to manage people', async () => {
  signedIn([staffOfTwo]);
  const response = await call('people/bind', {
    body: {
      tenantId: 'school-two',
      role: 'school_admin',
      email: 'me@two.edu.tw',
      idempotencyKey: 'web-people-add-1',
    },
  });
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ error: 'SCHOOL_ADMIN_REQUIRED' });
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('stops working the moment the role is gone, even on a page left open', async () => {
  signedIn([]);
  const response = await call(`people/${person}/restore`, {
    body: { tenantId: 'school-one', idempotencyKey: 'web-people-restore-1' },
  });
  expect(response.status).toBe(403);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([
  [
    'people/bind',
    {
      tenantId: 'school-one',
      role: 'owner',
      email: 'a@one.edu.tw',
      idempotencyKey: 'web-people-1',
    },
  ],
  ['people/bind', { tenantId: 'school-one', role: 'school_staff', idempotencyKey: 'web-people-1' }],
  ['people/bind', { tenantId: 'school-one', role: 'school_staff', email: 'a@one.edu.tw' }],
  [
    'people/bind',
    {
      tenantId: 'school-one',
      role: 'school_staff',
      email: 'a@one.edu.tw',
      idempotencyKey: 'web-people-1',
      reason: 'x',
    },
  ],
  ['people/bind', { role: 'school_staff', email: 'a@one.edu.tw', idempotencyKey: 'web-people-1' }],
  [
    `people/${person}/role`,
    { tenantId: 'school-one', role: 'owner', idempotencyKey: 'web-people-1' },
  ],
  [
    `people/${person}/suspend`,
    { tenantId: 'school-one', role: 'school_staff', idempotencyKey: 'web-people-1' },
  ],
  [`people/${person}/revoke`, { tenantId: 'school-one', idempotencyKey: 'short' }],
])('refuses the malformed change %s %j', async (path, body) => {
  signedIn([adminOfOne]);
  expect((await call(path, { body })).status).toBe(400);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it.each([
  `people/${person}/delete`,
  'people/not a person/suspend',
  'schools/school-one/open',
  'school/reopen',
  'merchants/not a store/mode',
  'merchants/loc_1/delete',
])('has no action at %s', async (path) => {
  signedIn([adminOfOne]);
  const response = await handleSchoolAdmin(
    req(encodeURI(path), {
      body: { tenantId: 'school-one', idempotencyKey: 'web-people-1' },
    }),
    path.split('/'),
  );
  expect(response.status).toBe(404);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('passes on why the API refused, so the page can explain it', async () => {
  signedIn([adminOfOne], { error: { code: 'SCHOOL_FIRST_TEACHER_ACCOUNT_NOT_FOUND' } }, 404);
  const response = await call('people/bind', {
    body: {
      tenantId: 'school-one',
      role: 'school_staff',
      email: 'never-signed-in@one.edu.tw',
      idempotencyKey: 'web-people-add-1',
    },
  });
  expect(response.status).toBe(404);
  expect(await response.json()).toEqual({ error: 'SCHOOL_FIRST_TEACHER_ACCOUNT_NOT_FOUND' });
});

it('treats an ended API session as signed out', async () => {
  fetcher.mockResolvedValueOnce(json({ authenticated: false }));
  expect((await call('workspace')).status).toBe(401);
});

it('lets the school’s own administrator hold a role for a colleague, list and cancel it', async () => {
  const pending = { tenantId: 'school-one', invites: [] };
  signedIn([adminOfOne], pending);
  const read = await call('invites?tenantId=school-one', { auth: true });
  expect(read.status).toBe(200);
  expect(await read.json()).toEqual(pending);
  expect(fetcher.mock.calls[1][0]).toBe(
    'https://api.nuni.tw/v1/auth/platform/ops/school-invites?tenantId=school-one',
  );

  fetcher.mockClear();
  signedIn([adminOfOne], pending);
  const held = await call('invites', {
    body: {
      tenantId: 'school-one',
      email: ' clerk@school.example ',
      role: 'school_staff',
      idempotencyKey: 'web-invite-1',
    },
  });
  expect(held.status).toBe(200);
  expect(fetcher.mock.calls[1][0]).toBe('https://api.nuni.tw/v1/auth/platform/ops/school-invites');
  expect(JSON.parse(fetcher.mock.calls[1][1].body)).toEqual({
    tenantId: 'school-one',
    email: 'clerk@school.example',
    role: 'school_staff',
    idempotencyKey: 'web-invite-1',
  });

  fetcher.mockClear();
  signedIn([adminOfOne], pending);
  const cancelled = await call('invites/inv_1/revoke', {
    body: { tenantId: 'school-one', idempotencyKey: 'web-invite-2' },
  });
  expect(cancelled.status).toBe(200);
  // The school travels in the path the API expects, never in the forwarded body.
  expect(fetcher.mock.calls[1][0]).toBe(
    'https://api.nuni.tw/v1/auth/platform/ops/school-invites/school-one/inv_1/revoke',
  );
  expect(fetcher.mock.calls[1][1]).toMatchObject({
    method: 'POST',
    body: JSON.stringify({ idempotencyKey: 'web-invite-2' }),
  });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it.each([
  ['invites', { email: 'clerk', role: 'school_staff', idempotencyKey: 'web-invite-1' }],
  ['invites', { email: 'clerk@school.example', role: 'owner', idempotencyKey: 'web-invite-1' }],
  ['invites', { email: 'clerk@school.example', role: 'school_staff' }],
  [
    'invites',
    {
      email: 'clerk@school.example',
      role: 'school_staff',
      idempotencyKey: 'web-invite-1',
      personId: 'someone',
    },
  ],
  ['invites/inv_1/revoke', {}],
  ['invites/inv_1/revoke', { idempotencyKey: 'web-invite-2', role: 'school_admin' }],
])('refuses the malformed held-role request %s %j', async (path, change) => {
  signedIn([adminOfOne]);
  expect((await call(path, { body: { tenantId: 'school-one', ...change } })).status).toBe(400);
  expect(fetcher).toHaveBeenCalledTimes(1);
});

it('keeps held roles to the school’s own administrator', async () => {
  signedIn([adminOfOne]);
  const otherRead = await call('invites?tenantId=school-two', { auth: true });
  expect(otherRead.status).toBe(403);
  expect(await otherRead.json()).toEqual({ error: 'SCHOOL_ADMIN_TENANT_LOCKED' });
  signedIn([staffOfTwo]);
  const staffRead = await call('invites?tenantId=school-two', { auth: true });
  expect(staffRead.status).toBe(403);
  expect(await staffRead.json()).toEqual({ error: 'SCHOOL_ADMIN_REQUIRED' });
  signedIn([adminOfOne]);
  expect((await call('invites', { auth: true })).status).toBe(400);

  const invite = {
    email: 'clerk@school.example',
    role: 'school_staff',
    idempotencyKey: 'web-1234',
  };
  signedIn([adminOfOne]);
  const other = await call('invites', { body: { tenantId: 'school-two', ...invite } });
  expect(other.status).toBe(403);
  expect(await other.json()).toEqual({ error: 'SCHOOL_ADMIN_TENANT_LOCKED' });
  signedIn([staffOfTwo]);
  const staff = await call('invites/inv_1/revoke', {
    body: { tenantId: 'school-two', idempotencyKey: 'web-invite-2' },
  });
  expect(staff.status).toBe(403);
  expect(await staff.json()).toEqual({ error: 'SCHOOL_ADMIN_REQUIRED' });
  signedIn([adminOfOne]);
  expect(
    (
      await call('invites/inv%201/revoke', {
        body: { tenantId: 'school-one', idempotencyKey: 'web-invite-2' },
      })
    ).status,
  ).toBe(404);
  // Only role lookups; nothing was forwarded.
  expect(fetcher).toHaveBeenCalledTimes(6);
});
