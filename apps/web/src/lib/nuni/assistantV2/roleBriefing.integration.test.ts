// @vitest-environment node
import { createHmac, randomUUID } from 'node:crypto';
import { NextRequest } from 'next/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ASSISTANT_ROLE_BRIEFING_PROMPT, resolveAssistantRoleBriefing } from '@campus/shared/src/assistantRoleBriefing';
import { parseAssistantTaskPlan } from '@campus/shared/src/assistantTaskPlan';
import { assistantServiceHref } from '@campus/shared/src/assistantServices';
import type { AssistantRoleProfileId } from '@campus/shared/src/assistantRoleProfiles';
import { handleNuni } from '../api';
import { SESSION_COOKIE, sealCookie, sessionContext } from '../server';
import { issueRoute } from './actions';
import { createAdapter } from './adapter';
import { canonical, taipeiDate, V2Error, type Obj } from './contracts';
import { fixtureAdapter, FIXTURE_NOW, FIXTURE_SECRET as secret } from './fixtures';
import { readTeachingOverview } from './teacherWorkspaceAdapter';
import { readMerchantOverview } from './merchantWorkspaceAdapter';
import { prepareRoleBriefing } from './roleBriefing';

const provider = vi.hoisted(() => vi.fn());
vi.mock('./adapter', async original => ({ ...(await original<typeof import('./adapter')>()), createAdapter: vi.fn() }));
vi.mock('./groq', async original => ({ ...(await original<typeof import('./groq')>()), createProviderModel: () => provider }));
let now = FIXTURE_NOW;
beforeEach(() => {
  now = FIXTURE_NOW;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
  for (const [name, value] of Object.entries({ CAMPUS_BACKEND: 'nuni', CAMPUS_ASSISTANT_ENABLED: 'true',
    CAMPUS_ASSISTANT_V2_ENABLED: 'true', CAMPUS_ASSISTANT_V2_WRITES_ENABLED: 'true',
    BFF_SESSION_SECRET: secret, WEB_PUBLIC_ORIGIN: 'http://localhost:3000', FLY_MACHINE_ID: '',
    GROQ_API_KEY: '', CAMPUS_ASSISTANT_FALLBACK_ENABLED: 'false' })) vi.stubEnv(name, value);
  vi.spyOn(console, 'info').mockImplementation(() => {});
  provider.mockReset().mockRejectedValue(new Error('A role briefing must never use a model'));
});
afterEach(() => {
  expect(provider).not.toHaveBeenCalled();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

const workspace = { tenantId: 'fixture-realm', tenantName: '合成校園', merchantName: '合成餐坊',
  locationId: 'store-one', locationName: '第一門市', campusName: '主校區', merchantStatus: 'active',
  locationStatus: 'open', publicAccess: true, activated: true, missingRequirements: [] };
function setup() {
  const fixture = fixtureAdapter();
  const schoolId = 'pu';
  const session = { sessionHandle: 'ps_' + randomUUID().replaceAll('-', '').padEnd(43, 'x'), expiresAt: now + 3600000 };
  const binding = { account: 'pa_' + randomUUID(), session: sessionContext(session), conversationId: randomUUID(), schoolId };
  const { adapter } = fixture;
  const snapshot = () => {
    const value = fixture.snapshot();
    return { ...value, schoolId, records: value.records.map(record => ({ ...record, schoolId })) };
  };
  adapter.ledger = vi.fn(async () => snapshot());
  adapter.realms = vi.fn(async () => [{ tenantId: 'fixture-realm', schoolId }]);
  adapter.courses = vi.fn(adapter.courses);
  adapter.work = vi.fn(adapter.work);
  adapter.orders = vi.fn(adapter.orders);
  adapter.order = vi.fn(adapter.order);
  adapter.clubs = vi.fn(adapter.clubs);
  adapter.feed = vi.fn(adapter.feed);
  adapter.notifications = vi.fn(adapter.notifications);
  adapter.write = vi.fn(adapter.write);
  adapter.publicCampus = vi.fn(async kind => ({ version: 1, kind, schoolId,
    source: kind === 'announcements' ? 'school-announcements' : 'school-events',
    sourcePath: `schools/${schoolId}/${kind}`, checkedAt: new Date(now).toISOString(),
    status: 'ready', items: [], partial: false, href: assistantServiceHref(kind, schoolId) }));
  const teachingRequest = vi.fn(async (path: string) => {
    if (path === 'class-workspaces') return { workspaces: [] };
    throw new Error('Unexpected teaching source ' + path);
  });
  adapter.teachingOverview = vi.fn(args => readTeachingOverview({ schoolId, accountId: binding.account,
    args, request: teachingRequest, guard: { beforeRead() {}, afterRead() {} },
    remainingApiCalls: () => 12, now }));
  const merchantSources: Record<string, unknown> = { 'merchant-workspaces': { workspaces: [] },
    realms: { realms: [{ tenantId: 'fixture-realm', schoolId }] } };
  const merchantRequest = vi.fn(async (path: string) => {
    if (!Object.hasOwn(merchantSources, path)) throw new Error('Unexpected merchant source ' + path);
    return merchantSources[path];
  });
  adapter.merchantOverview = vi.fn((args, expectedTarget) => readMerchantOverview({ schoolId, args,
    request: merchantRequest, guard() {}, scopedRealm: raw => ({ tenantId: String(raw.tenantId), schoolId }),
    now, expectedTarget }));
  const principal = vi.fn(async () => ({ platformAccountId: binding.account, isPlatformOperator: false }));
  vi.mocked(createAdapter).mockReset().mockReturnValue({ adapter, apiCalls: () => 0, principal });
  function send(action: string, input: object, options: { scope?: Partial<typeof binding>; headers?: Record<string, string>; signal?: AbortSignal } = {}) {
    const effective = { ...binding, ...options.scope };
    return handleNuni(new NextRequest('http://localhost:3000/api/nuni/assistant/' + action, {
      method: 'POST', headers: { Origin: 'http://localhost:3000', 'Content-Type': 'application/json',
        'X-Campus-Session': sessionContext(session), cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, session)}`,
        ...options.headers },
      body: JSON.stringify({ schoolId: effective.schoolId, conversationId: effective.conversationId, ...input }),
      signal: options.signal,
    }), ['assistant', action]);
  }
  const ask = (taskProfile: AssistantRoleProfileId, extra: object = {}) => send('ask', {
    question: ASSISTANT_ROLE_BRIEFING_PROMPT, history: [], consent: false, taskProfile,
    routeToken: issueRoute(binding, secret), ...extra,
  });
  return { ...fixture, binding, principal, snapshot, send, ask, teachingRequest, merchantRequest, merchantSources };
}

function proof(token: string): Obj {
  return JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8')) as Obj;
}
function sign(value: Obj): string {
  const body = Buffer.from(canonical(value)).toString('base64url');
  return body + '.' + createHmac('sha256', secret).update('nuni-assistant-task-read-retry\0' + body).digest('base64url');
}

describe('role briefing through the authenticated BFF', () => {
  it.each([
    ['student', 'classroom'], ['teacher', 'classroom'], ['merchant', 'merchant'],
    ['club', 'clubs'], ['school', 'announcements'], ['platform', 'school-info'],
  ] as const)('reads the %s briefing without model consent or provider credentials', async (profile, serviceId) => {
    const f = setup();
    const response = await f.ask(profile);
    expect(response.status).toBe(200);
    const reply = await response.json();
    const briefing = resolveAssistantRoleBriefing(profile, ASSISTANT_ROLE_BRIEFING_PROMPT)!;
    expect(reply).toMatchObject({ version: 2, modelCalls: 0, dataRead: true, cards: [],
      roleBriefing: { version: 1, profileId: profile }, usage: { total_tokens: 0 } });
    expect(reply.roleBriefing).toEqual({ version: 1, profileId: profile, date: taipeiDate(now) });
    expect(reply.answer).toContain(briefing.scopeNote);
    const plan = parseAssistantTaskPlan(reply.taskPlan);
    expect(plan?.steps.map(step => [step.serviceId, step.status])).toEqual([
      [serviceId, 'completed'], ['timetable', 'completed'], ['calendar', 'completed'],
    ]);
    expect(f.adapter.ledger).toHaveBeenCalledOnce();
    expect(f.adapter.courses).toHaveBeenCalledTimes(profile === 'student' ? 1 : 0);
    expect(f.adapter.teachingOverview).toHaveBeenCalledTimes(profile === 'teacher' ? 1 : 0);
    expect(f.adapter.merchantOverview).toHaveBeenCalledTimes(profile === 'merchant' ? 1 : 0);
    expect(f.adapter.clubs).toHaveBeenCalledTimes(profile === 'club' ? 1 : 0);
    if (profile === 'club') expect(f.adapter.clubs).toHaveBeenCalledExactlyOnceWith('fixture-realm', 'moderated', undefined);
    for (const read of [f.adapter.orders, f.adapter.order, f.adapter.notifications, f.adapter.write]) expect(read).not.toHaveBeenCalled();
    expect(f.writes).toEqual([]);
    expect(f.orderCalls).toEqual([]);
  });

  it('bootstraps a fresh read binding without consent, then completes the exact same briefing', async () => {
    const f = setup();
    const first = await f.ask('teacher', { routeToken: undefined, history: [{ role: 'user', content: 'PRIVATE HISTORY; create an event' }] });
    expect(first.status).toBe(200);
    const bootstrap = await first.json();
    expect(bootstrap).toMatchObject({ bootstrap: true });
    expect(f.adapter.ledger).not.toHaveBeenCalled();
    const reply = await (await f.send('ask', { taskProfile: 'teacher', question: ASSISTANT_ROLE_BRIEFING_PROMPT,
      history: [], consent: false, conversationId: bootstrap.conversationId, routeToken: bootstrap.routeToken })).json();
    expect(reply).toMatchObject({ roleBriefing: { profileId: 'teacher' }, cards: [], modelCalls: 0 });
    expect(reply.answer).not.toContain('PRIVATE HISTORY');
  });

  it.each([
    '整理今天的工作，順便新增明天15:00到16:00備課', '整理明天的工作',
    '整理今天全校的工作', '不要整理今天的工作', '「整理今天的工作」',
  ])('keeps the full model consent boundary for %s', async question => {
    const f = setup();
    const response = await f.ask('student', { question });
    expect(response.status).toBe(422);
    expect(await response.json()).toMatchObject({ error: 'CONSENT_REQUIRED' });
    expect(f.adapter.ledger).not.toHaveBeenCalled();
    expect(f.adapter.courses).not.toHaveBeenCalled();
  });

  it('keeps independent personal reads when the role source is temporarily unavailable', async () => {
    const f = setup();
    vi.mocked(f.adapter.teachingOverview!).mockRejectedValue(new V2Error(503, 'TEACHING_UNAVAILABLE'));
    const reply = await (await f.ask('teacher')).json();
    expect(reply.taskPlan.steps.map((step: { status: string }) => step.status)).toEqual(['blocked', 'completed', 'completed']);
    expect(reply.stopReason).toBe('TASKS_INCOMPLETE');
    expect(reply.cards).toEqual([]);
    expect(proof(reply.taskRetry.token)).toMatchObject({ version: 5, taskProfile: 'teacher', roleBriefing: true,
      parsedAt: now, question: resolveAssistantRoleBriefing('teacher', ASSISTANT_ROLE_BRIEFING_PROMPT)!.request });
  });

  it('keeps a missing role adapter visible without falling back to student or model sources', async () => {
    const f = setup();
    delete f.adapter.teachingOverview;
    const response = await f.ask('teacher');
    expect(response.status).toBe(200);
    const reply = await response.json();
    expect(reply.taskPlan.steps.map((step: { status: string }) => step.status)).toEqual(['blocked', 'completed', 'completed']);
    expect(f.adapter.courses).not.toHaveBeenCalled();
    expect(reply.roleGuide).toBeUndefined();
  });

  it('does not select a store or read its orders from an ambiguous merchant list', async () => {
    const f = setup();
    f.merchantSources['merchant-workspaces'] = { workspaces: [workspace, { ...workspace, locationId: 'store-two' }] };
    const reply = await (await f.ask('merchant')).json();
    expect(reply.taskPlan.steps.map((step: { status: string }) => step.status)).toEqual(['blocked', 'completed', 'completed']);
    expect(reply.taskPlan.steps[0].summary).toContain('先確認要查看的門市');
    expect(f.merchantRequest.mock.calls.map(call => call[0])).toEqual(['merchant-workspaces', 'realms']);
    expect(reply.taskRetry).toBeUndefined();
    expect(f.adapter.orders).not.toHaveBeenCalled();
  });

  it('does not return earlier private results after the session changes during a later read', async () => {
    const f = setup();
    vi.mocked(f.adapter.ledger).mockRejectedValue(new V2Error(401, 'SESSION_CHANGED'));
    const response = await f.ask('student');
    expect(response.status).toBe(401);
    const reply = await response.json();
    expect(reply).toMatchObject({ error: 'SESSION_CHANGED' });
    expect(reply.taskPlan).toBeUndefined();
    expect(JSON.stringify(reply)).not.toContain('樹與圖作業');
    expect(f.adapter.write).not.toHaveBeenCalled();
  });

  it('does not treat a foreign-campus ledger as the user’s current personal schedule', async () => {
    const f = setup();
    vi.mocked(f.adapter.ledger).mockResolvedValue({ ...f.snapshot(), schoolId: 'foreign-school' });
    const reply = await (await f.ask('school')).json();
    expect(reply.taskPlan.steps.map((step: { status: string }) => step.status)).toEqual(['completed', 'blocked', 'blocked']);
    expect(reply.answer).not.toContain('讀書會');
  });

  it.each([
    [{ cookie: '' }, 401], [{ Origin: 'https://example.invalid' }, 403], [{ 'X-Campus-Session': 'wrong' }, 409],
  ] as const)('keeps the existing authentication boundary %j', async (headers, status) => {
    const f = setup();
    const response = await f.send('ask', { question: ASSISTANT_ROLE_BRIEFING_PROMPT,
      taskProfile: 'platform', history: [], consent: false, routeToken: issueRoute(f.binding, secret) }, { headers });
    expect(response.status).toBe(status);
    expect(f.principal).not.toHaveBeenCalled();
    expect(f.adapter.ledger).not.toHaveBeenCalled();
  });

  it('rejects a future briefing preset containing a writer before any source is touched', async () => {
    const f = setup();
    const briefing = resolveAssistantRoleBriefing('teacher', ASSISTANT_ROLE_BRIEFING_PROMPT)!;
    await expect(prepareRoleBriefing({ briefing: { ...briefing,
      request: '查我的授課概況，安排明天下午一小時備課' }, binding: f.binding, adapter: f.adapter,
      secret, now, signal: new AbortController().signal })).rejects.toMatchObject({ code: 'ROLE_BRIEFING_UNAVAILABLE' });
    expect(f.adapter.teachingOverview).not.toHaveBeenCalled();
    expect(f.adapter.ledger).not.toHaveBeenCalled();
  });
});

describe('signed role briefing continuation', () => {
  async function failedTeacher() {
    const f = setup();
    const read = f.adapter.teachingOverview!;
    f.adapter.teachingOverview = vi.fn().mockRejectedValue(new V2Error(503, 'TEACHING_UNAVAILABLE'));
    const reply = await (await f.ask('teacher')).json();
    expect(reply.taskRetry).toBeDefined();
    return { f, reply, read };
  }

  it('rechecks only the selected source and preserves profile, scope and zero writes', async () => {
    const { f, reply, read } = await failedTeacher();
    f.adapter.teachingOverview = read;
    vi.mocked(f.adapter.ledger).mockClear();
    const response = await f.send('retry', { token: reply.taskRetry.token, stepIds: reply.taskRetry.stepIds });
    expect(response.status).toBe(200);
    const resumed = await response.json();
    expect(resumed).toMatchObject({ modelCalls: 0, dataRead: true, cards: [], roleBriefing: { version: 1, profileId: 'teacher' } });
    expect(resumed.roleBriefing).toEqual({ version: 1, profileId: 'teacher', date: taipeiDate(now) });
    expect(resumed.taskPlan.steps.map((step: { serviceId: string }) => step.serviceId)).toEqual(['classroom']);
    expect(resumed.answer).toContain(resolveAssistantRoleBriefing('teacher', ASSISTANT_ROLE_BRIEFING_PROMPT)!.scopeNote);
    expect(f.adapter.ledger).not.toHaveBeenCalled();
    expect(f.adapter.courses).not.toHaveBeenCalled();
    expect(f.adapter.write).not.toHaveBeenCalled();
  });

  it('does not extend the briefing retry lifetime after another failure', async () => {
    const { f, reply } = await failedTeacher();
    now += 1000;
    const resumed = await (await f.send('retry', { token: reply.taskRetry.token, stepIds: reply.taskRetry.stepIds })).json();
    expect(resumed.taskRetry.expiresAt).toBe(reply.taskRetry.expiresAt);
    expect(proof(resumed.taskRetry.token)).toMatchObject({ version: 5, taskProfile: 'teacher', roleBriefing: true });
  });

  it('keeps the original date across midnight and retries only the selected timetable read', async () => {
    now = Date.parse('2026-11-04T23:59:30+08:00');
    const f = setup();
    vi.mocked(f.adapter.ledger).mockRejectedValueOnce(new V2Error(503, 'SERVICE_UNAVAILABLE'));
    const reply = await (await f.ask('school')).json();
    const timetable = reply.taskPlan.steps.find((step: { serviceId: string }) => step.serviceId === 'timetable');
    expect(timetable.status).toBe('blocked');
    now += 60000;
    const resumed = await (await f.send('retry', { token: reply.taskRetry.token, stepIds: [timetable.id] })).json();
    expect(resumed.roleBriefing).toEqual({ version: 1, profileId: 'school', date: '2026-11-04' });
    expect(resumed.taskPlan.steps).toHaveLength(1);
    expect(resumed.answer).toContain('2026-11-04');
    expect(resumed.answer).not.toContain('2026-11-05');
    expect(resumed.answer).toContain('程式設計');
    expect(resumed.answer).not.toContain('英文');
  });

  it.each(['account', 'session', 'schoolId', 'conversationId'] as const)('rejects a different %s before reading a continuation', async field => {
    const { f, reply } = await failedTeacher();
    vi.mocked(f.adapter.teachingOverview!).mockClear();
    if (field === 'account') f.principal.mockResolvedValue({ platformAccountId: 'pa_' + randomUUID(), isPlatformOperator: false });
    const raw = proof(reply.taskRetry.token);
    const token = field === 'session' ? sign({ ...raw, binding: 'changed-session-binding' }) : reply.taskRetry.token;
    const scope = field === 'schoolId' ? { schoolId: 'ntu' } : field === 'conversationId' ? { conversationId: randomUUID() } : {};
    const response = await f.send('retry', { token, stepIds: reply.taskRetry.stepIds }, { scope });
    expect(response.status).toBe(409);
    expect(await response.json()).toMatchObject({ error: 'TASK_RETRY_INVALID' });
    expect(f.adapter.teachingOverview).not.toHaveBeenCalled();
  });

  it.each(['tampered-profile', 'signed-other-profile', 'legacy-proof', 'extra-step', 'expired'])(
    'does not widen the briefing through a %s retry', async scenario => {
      const { f, reply } = await failedTeacher();
      vi.mocked(f.adapter.teachingOverview!).mockClear();
      const raw = proof(reply.taskRetry.token);
      let token = reply.taskRetry.token;
      let stepIds = reply.taskRetry.stepIds;
      if (scenario === 'tampered-profile') token = Buffer.from(canonical({ ...raw, taskProfile: 'student' })).toString('base64url') + '.' + token.split('.')[1];
      if (scenario === 'signed-other-profile') token = sign({ ...raw, taskProfile: 'student' });
      if (scenario === 'legacy-proof') {
        const legacy: Obj = { ...raw, version: 1 };
        for (const key of ['taskProfile', 'roleBriefing', 'eventMapSelections', 'merchantSelections']) delete legacy[key];
        token = sign(legacy);
      }
      if (scenario === 'extra-step') stepIds = ['task-3'];
      if (scenario === 'expired') now = reply.taskRetry.expiresAt;
      const response = await f.send('retry', { token, stepIds });
      expect(response.status).toBe(409);
      expect(await response.json()).toMatchObject({ error: scenario === 'expired' ? 'TASK_RETRY_EXPIRED' : 'TASK_RETRY_INVALID' });
      expect(f.adapter.teachingOverview).not.toHaveBeenCalled();
      expect(f.adapter.courses).not.toHaveBeenCalled();
      expect(f.adapter.write).not.toHaveBeenCalled();
    },
  );
});
