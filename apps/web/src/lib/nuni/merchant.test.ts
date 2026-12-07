// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { handleNuni } from './api';
import { SESSION_COOKIE, sealCookie, sessionContext } from './server';
import {
  loadMerchantOverview,
  matchMerchantApplicationWorkspaces,
  merchantWorkspaceStateLabel,
  parseMerchantApplication,
  parseMerchantWorkspaces,
  validateMerchantApplicationInput,
} from '@campus/shared/src/nuniMerchant';
import {
  findNeedsInformationApplication,
  needsInformationDuplicateMessage,
} from '@campus/shared/src/merchantJourney';
import { parseNuniMemberships } from '@campus/shared/src/nuniAccount';
import { NuniError } from '@campus/shared/src/nuni';

const current = { sessionHandle: `ps_${'a'.repeat(43)}`, expiresAt: Date.now() + 3600_000 };
const input = {
  tenantId: 'school-one',
  campusId: 'main',
  idempotencyKey: 'apply-123456789012',
  businessKind: 'campus-stall',
  legalName: '店家有限公司',
  brandName: '測試餐坊',
  contactName: '申請人',
  contactEmail: 'owner@example.test',
  contactPhone: '0912345678',
  locationName: '第一門市',
  operatingAddress: '校園餐廳一樓',
  serviceModes: ['pickup'],
};
const application = {
  applicationId: 'fma_11111111-1111-4111-8111-111111111111',
  tenantId: 'school-one',
  brandName: '測試餐坊',
  locationName: '第一門市',
  state: 'submitted',
  reviewerNote: '',
  submittedAt: '2026-10-09T00:00:00Z',
};
const fetcher = vi.fn();
function request(
  path: string,
  body?: object,
  context = sessionContext(current),
  origin = 'https://nuni.tw',
) {
  return new NextRequest(`https://nuni.tw/api/nuni/${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      Cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, current)}`,
      'X-Campus-Session': context,
      Origin: origin,
      'Content-Type': 'application/json',
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}
beforeEach(() => {
  vi.stubEnv('NUNI_CLASSROOM_ENABLED', 'true');
  vi.stubEnv('NUNI_API_BASE_URL', 'https://api.nuni.tw');
  vi.stubEnv('WEB_PUBLIC_ORIGIN', 'https://nuni.tw');
  vi.stubEnv('BFF_SESSION_SECRET', 'test-session-secret-longer-than-32-characters');
  vi.stubGlobal('fetch', fetcher.mockReset());
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});
it('requires the current account context and same origin before accepting a merchant application', async () => {
  expect(
    (await handleNuni(request('merchant-applications', input, 'stale'), ['merchant-applications']))
      .status,
  ).toBe(409);
  expect(
    (
      await handleNuni(
        request('merchant-applications', input, sessionContext(current), 'https://other.test'),
        ['merchant-applications'],
      )
    ).status,
  ).toBe(403);
  expect(fetcher).not.toHaveBeenCalled();
});
it('forwards only validated applicant data under the existing platform session and verifies its receipt', async () => {
  fetcher.mockResolvedValue(
    new Response(JSON.stringify(application), {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  const result = await handleNuni(request('merchant-applications', input), [
    'merchant-applications',
  ]);
  expect(result.status).toBe(201);
  expect(await result.json()).toEqual(application);
  const [url, options] = fetcher.mock.calls[0];
  expect(url).toBe('https://api.nuni.tw/v1/auth/platform/merchant-applications');
  expect(JSON.parse(options.body)).toEqual(input);
  expect(options.headers.Authorization).toBe(`Platform ${current.sessionHandle}`);
  fetcher.mockResolvedValue(
    new Response(JSON.stringify({ ...application, tenantId: 'other-school' }), {
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  expect(
    (await handleNuni(request('merchant-applications', input), ['merchant-applications'])).status,
  ).toBe(502);
});
it.each([
  { role: 'merchant-admin' },
  { platformAccountId: 'another' },
  { schoolId: 'another' },
  { serviceModes: [] },
  { serviceModes: ['pickup', 'pickup'] },
  { contactEmail: 'invalid' },
  { campusId: '../other' },
])('rejects self-assigned authority and invalid application data: %j', async (extra) => {
  expect(
    (
      await handleNuni(request('merchant-applications', { ...input, ...extra }), [
        'merchant-applications',
      ])
    ).status,
  ).toBe(422);
  expect(fetcher).not.toHaveBeenCalled();
});
it('retains individual school verification states without deriving roles from the selected school', async () => {
  const memberships = [
    {
      membershipId: 'mc-a',
      tenantId: 'school-a',
      campusName: 'A校',
      state: 'verified',
      assurance: 'staff-verified',
    },
    {
      membershipId: 'mc-b',
      tenantId: 'school-b',
      campusName: 'B校',
      state: 'pending',
      assurance: 'unverified',
    },
  ];
  fetcher.mockResolvedValue(
    new Response(JSON.stringify({ memberships }), {
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  const result = await handleNuni(request('memberships'), ['memberships']);
  expect(await result.json()).toEqual({ memberships });
  expect(() =>
    parseNuniMemberships({ memberships: [{ ...memberships[0], state: 'admin' }] }),
  ).toThrow();
  expect(
    (await handleNuni(request('memberships', { role: 'admin' }), ['memberships'])).status,
  ).toBe(422);
});
it('never turns a failed merchant list into an empty onboarding result', async () => {
  await expect(
    loadMerchantOverview(async (path) => {
      if (path === 'merchant-workspaces') throw new Error('offline');
      return path === 'merchant-applications' ? { applications: [] } : { programs: [] };
    }),
  ).rejects.toThrow('offline');
});
it('keeps stores and applications when only the open programs cannot be read', async () => {
  const overview = await loadMerchantOverview(async (path) => {
    if (path === 'merchant-onboarding-programs') throw new NuniError(503, 'UNAVAILABLE');
    return path === 'merchant-applications' ? { applications: [] } : { workspaces: [] };
  });
  expect(overview.programs).toEqual([]);
  expect(overview.programsUnavailable).toBe(true);
  expect(overview.workspaces).toEqual([]);
});
it('still treats an expired session on the programs read as a session failure', async () => {
  await expect(
    loadMerchantOverview(async (path) => {
      if (path === 'merchant-onboarding-programs') throw new NuniError(401, 'UNAUTHENTICATED');
      return path === 'merchant-applications' ? { applications: [] } : { workspaces: [] };
    }),
  ).rejects.toMatchObject({ status: 401 });
});
it('distinguishes approval, activation, temporary closure and suspension', () => {
  const workspace = {
    tenantId: 'school-one',
    tenantName: 'School',
    merchantName: 'Shop',
    locationId: 'l1',
    locationName: 'Shop',
    campusName: 'Campus',
    merchantStatus: 'active',
    locationStatus: 'open',
    publicAccess: true,
    activated: false,
    missingRequirements: ['menu'],
  };
  expect(merchantWorkspaceStateLabel(workspace)).toContain('待完成');
  expect(merchantWorkspaceStateLabel({ ...workspace, activated: true })).toBe('營業中');
  expect(
    merchantWorkspaceStateLabel({
      ...workspace,
      activated: true,
      locationStatus: 'closed',
      publicAccess: false,
    }),
  ).toBe('暫停接單');
  expect(
    merchantWorkspaceStateLabel({ ...workspace, activated: true, locationStatus: 'suspended' }),
  ).toContain('已停權');
  expect(validateMerchantApplicationInput({ ...input, legalName: '  店家有限公司  ' })).toEqual(
    input,
  );
});

it('only requests a pending school claim and rejects self-assigned tenant or role fields', async () => {
  const receipt = {
    membershipId: 'pm_11111111-1111-4111-8111-111111111111',
    tenantId: 'school-one',
    state: 'pending',
    created: true,
  };
  fetcher.mockResolvedValue(
    new Response(JSON.stringify(receipt), { headers: { 'Content-Type': 'application/json' } }),
  );
  const result = await handleNuni(
    request('memberships', { claimedEmail: ' Student@School.Example ' }),
    ['memberships'],
  );
  expect(result.status).toBe(201);
  expect(await result.json()).toEqual(receipt);
  expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({
    claimedEmail: 'student@school.example',
  });
  for (const extra of [{ tenantId: 'other-school' }, { state: 'verified' }, { role: 'teacher' }]) {
    expect(
      (
        await handleNuni(
          request('memberships', { claimedEmail: 'student@school.example', ...extra }),
          ['memberships'],
        )
      ).status,
    ).toBe(422);
  }
  expect(fetcher).toHaveBeenCalledTimes(1);
});
it('preserves an existing rejected school claim and refuses a new already-verified receipt', async () => {
  const receipt = {
    membershipId: 'pm_11111111-1111-4111-8111-111111111111',
    tenantId: 'school-one',
    state: 'rejected',
    created: false,
  };
  fetcher.mockResolvedValue(
    new Response(JSON.stringify(receipt), { headers: { 'Content-Type': 'application/json' } }),
  );
  const result = await handleNuni(
    request('memberships', { claimedEmail: 'student@school.example' }),
    ['memberships'],
  );
  expect(result.status).toBe(200);
  expect(await result.json()).toEqual(receipt);
  fetcher.mockResolvedValue(
    new Response(JSON.stringify({ ...receipt, state: 'verified', created: true }), {
      headers: { 'Content-Type': 'application/json' },
    }),
  );
  expect(
    (
      await handleNuni(request('memberships', { claimedEmail: 'student@school.example' }), [
        'memberships',
      ])
    ).status,
  ).toBe(502);
});

it('keeps the approved location of an application and treats a missing one as unknown', () => {
  expect(parseMerchantApplication({ ...application, locationId: 'loc-2' }).locationId).toBe('loc-2');
  for (const missing of [undefined, null, ''])
    expect(parseMerchantApplication({ ...application, locationId: missing })).not.toHaveProperty(
      'locationId',
    );
  expect(() => parseMerchantApplication({ ...application, locationId: 42 })).toThrow();
  const row = {
    tenantId: 'school-one',
    tenantName: 'School',
    merchantName: 'Shop',
    locationId: 'loc-1',
    locationName: 'Shop',
    campusName: 'Campus',
    merchantStatus: 'active',
    locationStatus: 'open',
    publicAccess: true,
    activated: true,
    missingRequirements: [],
  };
  expect(
    parseMerchantWorkspaces({ workspaces: [{ ...row, applicationId: 'fma-1' }] })[0].applicationId,
  ).toBe('fma-1');
  expect(parseMerchantWorkspaces({ workspaces: [row] })[0]).not.toHaveProperty('applicationId');
});

it('passes the approved location through the web proxy so the browser can match it', async () => {
  fetcher.mockResolvedValue(
    new Response(
      JSON.stringify({ applications: [{ ...application, state: 'approved', locationId: 'loc-2' }] }),
      { headers: { 'Content-Type': 'application/json' } },
    ),
  );
  const result = await handleNuni(request('merchant-applications'), ['merchant-applications']);
  expect((await result.json()).applications[0]).toMatchObject({
    applicationId: application.applicationId,
    locationId: 'loc-2',
  });
});

it('matches an application to its own location, never another location of the same tenant', () => {
  const a = { tenantId: 'school-one', locationId: 'loc-a' };
  const b = { tenantId: 'school-one', locationId: 'loc-b' };
  const other = { tenantId: 'school-two', locationId: 'loc-a' };
  const approved = { tenantId: 'school-one', applicationId: 'fma-a' };
  expect(
    matchMerchantApplicationWorkspaces({ ...approved, locationId: 'loc-a' }, [b, other, a]),
  ).toEqual({ kind: 'matched', workspaces: [a] });
  // 識別碼對不到：同 tenant 有別的門市也不能拿來充數。
  expect(matchMerchantApplicationWorkspaces({ ...approved, locationId: 'loc-c' }, [a, b])).toEqual({
    kind: 'not-listed',
  });
  // 沒有 locationId：可用門市回報的 applicationId 精確對應。
  expect(
    matchMerchantApplicationWorkspaces(approved, [
      { ...b, applicationId: 'fma-b' },
      { ...a, applicationId: 'fma-a' },
    ]),
  ).toEqual({ kind: 'matched', workspaces: [{ ...a, applicationId: 'fma-a' }] });
  // 沒有任何識別碼，而同 tenant 有門市：不猜。
  expect(matchMerchantApplicationWorkspaces(approved, [a, b])).toEqual({ kind: 'unknown' });
  // 同 tenant 完全沒有門市：可以確定還沒出現在清單。
  expect(matchMerchantApplicationWorkspaces(approved, [other])).toEqual({ kind: 'not-listed' });
});

it('finds a needs-information application for the same location so it is not submitted twice', () => {
  const rows = [
    { tenantId: 'school-one', locationName: '學生 餐廳', state: 'needs-information' as const },
    { tenantId: 'school-one', locationName: '舊門市', state: 'rejected' as const },
    { tenantId: 'school-one', locationName: '審核中門市', state: 'under-review' as const },
  ];
  expect(
    findNeedsInformationApplication(rows, { tenantId: 'school-one', locationName: '學生餐廳' }),
  ).toBe(rows[0]);
  expect(
    findNeedsInformationApplication(rows, { tenantId: 'school-two', locationName: '學生餐廳' }),
  ).toBeUndefined();
  for (const locationName of ['舊門市', '審核中門市'])
    expect(
      findNeedsInformationApplication(rows, { tenantId: 'school-one', locationName }),
    ).toBeUndefined();
  expect(needsInformationDuplicateMessage(rows[0])).toContain('不要重新申請');
});
