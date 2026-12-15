// @vitest-environment node
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { getAssistantLibraryCatalog } from '@campus/shared/src/assistantLibraryCatalog';
import { getOfficialCampusMapUrl } from '@campus/shared/src/campusMapLookup';
import { handleNuni } from '../api';
import { sealCookie, SESSION_COOKIE, sessionContext } from '../server';
import { createAdapter } from './adapter';
import { campusMapHref, type CampusMapArguments, type CampusMapRead } from './campusMap';
import * as libraryCatalog from './libraryCatalog';
import { fixtureAdapter, FIXTURE_NOW as now, FIXTURE_SECRET as secret } from './fixtures';

const { providerCall, memoryRead, memoryRuntime, network } = vi.hoisted(() => ({
  providerCall: vi.fn(), memoryRead: vi.fn(), memoryRuntime: vi.fn(), network: vi.fn(),
}));
vi.mock('./adapter', async original => ({
  ...(await original<typeof import('./adapter')>()), createAdapter: vi.fn(),
}));
vi.mock('./groq', async original => ({
  ...(await original<typeof import('./groq')>()), createProviderModel: () => providerCall,
}));
vi.mock('../agentAwarenessRuntime', () => ({ agentAwarenessRuntime: memoryRuntime }));

const originalQuestion = '請查靜宜大學圖書館的位置與公開服務連結。這次只讀取公開校園資料，不讀取個人課表、訂單或帳號記憶。';
const session = { sessionHandle: 'ps_' + 'q'.repeat(43), expiresAt: now + 3600000 };
let account: string, serial = 3100;

function request(input: object, headers: Record<string, string> = {}) {
  return new NextRequest('http://localhost:3000/api/nuni/assistant/ask', {
    method: 'POST', headers: {
      cookie: `${SESSION_COOKIE}=${sealCookie(SESSION_COOKIE, session)}`,
      'X-Campus-Session': sessionContext(session), Origin: 'http://localhost:3000',
      'Content-Type': 'application/json', ...headers,
    }, body: JSON.stringify(input),
  });
}
const send = (input: object, headers?: Record<string, string>) =>
  handleNuni(request(input, headers), ['assistant', 'ask']);
const askInput = (question = originalQuestion, schoolId = 'pu') => ({
  schoolId, conversationId: 'public-read-entry', taskProfile: 'student', question,
  consent: true, history: [],
});

async function bootstrap(input = askInput()) {
  const response = await send(input);
  expect(response.status).toBe(200);
  const route = await response.json();
  expect(route).toMatchObject({ bootstrap: true, conversationId: expect.any(String), routeToken: expect.any(String) });
  expect(route.conversationId).not.toBe(input.conversationId);
  return { ...input, conversationId: route.conversationId as string, routeToken: route.routeToken as string };
}

function mapResult(args: CampusMapArguments): CampusMapRead {
  const schoolId = 'pu';
  return {
    version: 1, kind: 'map', schoolId, ...args, checkedAt: new Date(now).toISOString(),
    source: 'school-pois', sourcePath: `schools/${schoolId}/pois`, status: 'ready', partial: false,
    resolution: 'matched', href: campusMapHref(schoolId, args.query),
    officialMapUrl: getOfficialCampusMapUrl(schoolId) ?? undefined,
    items: [{ id: 'synthetic-public-library', schoolId, name: '蓋夏圖書館', category: '圖書館',
      description: '合成公開地圖資料', lat: 24.22, lng: 120.58, facilities: [],
      source: 'school-pois', sourcePath: `schools/${schoolId}/pois`, verification: 'published',
      match: 'place', href: campusMapHref(schoolId, args.query, 'synthetic-public-library') }],
  };
}

function installAdapter() {
  const fixture = fixtureAdapter();
  // Keep real handler/runner behavior while replacing every external transport.
  fixture.adapter.simulation = false;
  const principal = vi.fn(async () => ({ platformAccountId: account, isPlatformOperator: false }));
  const privateReaders = ['ledger', 'courses', 'work', 'materials', 'realms', 'orders', 'order',
    'notifications', 'clubs', 'feed', 'permissions', 'write'] as const;
  const privateSpies = privateReaders.map(name => vi.spyOn(fixture.adapter, name)
    .mockRejectedValue(new Error('Unexpected private adapter request')));
  fixture.adapter.teachingOverview = vi.fn().mockRejectedValue(new Error('Unexpected teaching read'));
  fixture.adapter.merchantOverview = vi.fn().mockRejectedValue(new Error('Unexpected merchant read'));
  const foodSpies = [vi.spyOn(fixture.adapter.food!, 'enabled'), vi.spyOn(fixture.adapter.food!, 'locations'),
    vi.spyOn(fixture.adapter.food!, 'menu'), vi.spyOn(fixture.adapter.food!, 'submit')];
  const unrelatedPublic = [vi.spyOn(fixture.adapter, 'transit'), vi.spyOn(fixture.adapter, 'dining')];
  const map = vi.fn(async (args: CampusMapArguments) => mapResult(args));
  fixture.adapter.campusMap = map;
  const catalog = vi.spyOn(libraryCatalog, 'readLibraryCatalog');
  vi.mocked(createAdapter).mockReturnValue({ adapter: fixture.adapter, principal, apiCalls: () => 0 });
  return { ...fixture, principal, privateSpies, foodSpies, unrelatedPublic, map, catalog };
}

function expectNoPrivateOrModel(fixture: ReturnType<typeof installAdapter>) {
  for (const spy of [...fixture.privateSpies, ...fixture.foodSpies, ...fixture.unrelatedPublic,
    fixture.adapter.teachingOverview, fixture.adapter.merchantOverview,
    memoryRuntime, memoryRead, providerCall, network]) expect(spy).not.toHaveBeenCalled();
  expect(fixture.writes).toEqual([]);
  expect(fixture.orderCalls).toEqual([]);
}

function expectNoRead(fixture: ReturnType<typeof installAdapter>) {
  expect(fixture.catalog).not.toHaveBeenCalled();
  expect(fixture.map).not.toHaveBeenCalled();
  expectNoPrivateOrModel(fixture);
}

beforeEach(() => {
  vi.spyOn(Date, 'now').mockReturnValue(now);
  for (const [name, value] of Object.entries({ CAMPUS_BACKEND: 'nuni', CAMPUS_ASSISTANT_ENABLED: 'true',
    CAMPUS_ASSISTANT_V2_ENABLED: 'true', CAMPUS_ASSISTANT_V2_WRITES_ENABLED: 'true', BFF_SESSION_SECRET: secret,
    WEB_PUBLIC_ORIGIN: 'http://localhost:3000', GROQ_API_KEY: 'synthetic-provider-token-never-sent',
    CAMPUS_ASSISTANT_V2_FALLBACK_ACCOUNT_ID: '', CAMPUS_ASSISTANT_V2_FALLBACK_API_TOKEN: '', FLY_MACHINE_ID: '' }))
    vi.stubEnv(name, value);
  account = 'pa_00000000-0000-4000-8000-' + String(++serial).padStart(12, '0');
  vi.mocked(createAdapter).mockReset();
  providerCall.mockReset().mockRejectedValue(new Error('Unexpected provider request'));
  memoryRead.mockReset().mockRejectedValue(new Error('Unexpected saved-memory read'));
  memoryRuntime.mockReset().mockReturnValue({ store: { read: memoryRead } });
  network.mockReset().mockRejectedValue(new Error('Handler acceptance must remain offline'));
  vi.stubGlobal('fetch', network);
  vi.spyOn(console, 'info').mockImplementation(() => {});
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

it('bootstraps the original public-only request and reads only catalog then verified map, preserving origin and route binding', async () => {
  const fixture = installAdapter();
  const input = askInput();
  expect((await send(input, { Origin: 'https://other.invalid' })).status).toBe(403);
  expect(createAdapter).not.toHaveBeenCalled();
  const routed = await bootstrap(input);
  expectNoRead(fixture);
  expect((await send({ ...routed, conversationId: 'another-conversation' })).status).toBe(409);
  expect((await send({ ...routed, schoolId: 'nthu' })).status).toBe(409);
  expectNoRead(fixture);

  const response = await send(routed);
  expect(response.status).toBe(200);
  const result = await response.json();
  expect(result).toMatchObject({ version: 2, simulation: false, modelCalls: 0, cards: [], stopReason: '',
    taskPlan: { steps: [{ status: 'completed' }, { status: 'completed' }] } });
  expect(result.steps.map((step: { name: string; status: string }) => [step.name, step.status]))
    .toEqual([['get_library_catalog', 'ok'], ['get_campus_map', 'ok']]);
  expect(result.taskPlan.steps[1].dependsOn).toEqual([result.taskPlan.steps[0].id]);
  expect(fixture.catalog).toHaveBeenCalledExactlyOnceWith('pu', {}, now);
  expect(fixture.map).toHaveBeenCalledExactlyOnceWith({ query: getAssistantLibraryCatalog('pu')!.name, limit: 5 });
  expect(result.answer).toContain('https://library.pu.edu.tw/');
  expect(result.answer).toContain('蓋夏圖書館');
  expect(result.answer).not.toMatch(/本輪尚未(?:完成)?查詢/);
  expectNoPrivateOrModel(fixture);
});

it('stops an unknown public-only task after authenticated bootstrap with no partial reads or model fallback', async () => {
  const fixture = installAdapter();
  const routed = await bootstrap(askInput(originalQuestion + '還有一個未知要求。'));
  expectNoRead(fixture);
  const response = await send(routed);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ stopReason: 'READ_SCOPE_RESTRICTED', steps: [], cards: [], modelCalls: 0 });
  expectNoRead(fixture);
});

it('does not query or reinterpret a named foreign library under the bound campus', async () => {
  const fixture = installAdapter();
  const routed = await bootstrap(askInput(originalQuestion, 'nthu'));
  expectNoRead(fixture);
  const response = await send(routed);
  expect(response.status).toBe(200);
  expect(await response.json()).toMatchObject({ stopReason: 'READ_SCOPE_RESTRICTED', steps: [], cards: [], modelCalls: 0 });
  expectNoRead(fixture);
});

it('keeps missing consent as CONSENT_REQUIRED before bootstrap and on an existing route', async () => {
  const fixture = installAdapter();
  const withoutConsent = { ...askInput(), consent: undefined };
  const first = await send(withoutConsent);
  expect(first.status).toBe(422);
  expect(await first.json()).toMatchObject({ error: 'CONSENT_REQUIRED' });
  expectNoRead(fixture);
  const routed = await bootstrap();
  const second = await send({ ...routed, consent: false });
  expect(second.status).toBe(422);
  expect(await second.json()).toMatchObject({ error: 'CONSENT_REQUIRED' });
  expectNoRead(fixture);
});

it.each([
  { studyTarget: { workspaceId: 'course-a', taskId: 'task-urgent', kind: 'assignment' } },
  { planProtection: { originalEvents: [
    { title: '保留的英文閱讀', date: '2026-11-04', allDay: false, startTime: '18:00', endTime: '19:00' },
    { title: '可調整的程式練習', date: '2026-11-04', allDay: false, startTime: '19:00', endTime: '20:00' },
  ], protectedIndices: [0] } },
])('rejects a conflicting structured operation before bootstrap or runner access: %j', async structured => {
  const fixture = installAdapter();
  const first = await send({ ...askInput(), ...structured });
  expect(first.status).toBe(422);
  expect(await first.json()).toMatchObject({ error: 'READ_SCOPE_RESTRICTED' });
  expect(createAdapter).not.toHaveBeenCalled();
  expect(fixture.principal).not.toHaveBeenCalled();
  expectNoRead(fixture);

  const routed = await bootstrap();
  vi.mocked(createAdapter).mockClear();
  fixture.principal.mockClear();
  const second = await send({ ...routed, ...structured });
  expect(second.status).toBe(422);
  expect(await second.json()).toMatchObject({ error: 'READ_SCOPE_RESTRICTED' });
  expect(createAdapter).not.toHaveBeenCalled();
  expect(fixture.principal).not.toHaveBeenCalled();
  expectNoRead(fixture);
});
