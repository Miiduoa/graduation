// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getAssistantLibraryCatalog } from '@campus/shared/src/assistantLibraryCatalog';
import { getOfficialCampusMapUrl } from '@campus/shared/src/campusMapLookup';
import { toPublicSchoolId } from '@campus/shared/src/schoolIds';
import { parseAssistantTaskPlan } from '@campus/shared/src/assistantTaskPlan';
import { parseAssistantTaskRetry } from '@campus/shared/src/assistantTaskRetry';
import { ASSISTANT_ROLE_PROFILES, type AssistantRoleProfileId } from '@campus/shared/src/assistantRoleProfiles';
import { V2Error, type ModelInput, type ModelResult } from './contracts';
import { campusMapHref, type CampusMapArguments, type CampusMapRead } from './campusMap';
import * as libraryCatalog from './libraryCatalog';
import { createSavedMemoryContext } from './savedMemoryContext';
import { run, type RunInput } from './runner';
import { retryTaskReads } from './taskRetry';
import { fixtureAdapter, fixtureBinding, FIXTURE_NOW as now, FIXTURE_SECRET as secret } from './fixtures';

const restriction = '這次只讀取公開校園資料，不讀取個人課表、訂單或帳號記憶。';
const questions = [
  '請查靜宜大學圖書館的位置與公開服務連結。' + restriction,
  '請查靜宜大學圖書館的公開服務連結與位置。' + restriction,
] as const;
const privateHistory = 'SYNTHETIC_PRIVATE_HISTORY_COURSE_AND_ORDER';

afterEach(() => vi.restoreAllMocks());

function mapResult(schoolId: string, args: CampusMapArguments, partial = false): CampusMapRead {
  const name = getAssistantLibraryCatalog(schoolId)!.name;
  return {
    version: 1, kind: 'map', schoolId, ...args, checkedAt: new Date(now).toISOString(),
    source: 'school-pois', sourcePath: `schools/${schoolId}/pois`, status: 'ready', partial,
    resolution: partial ? 'partial' : 'matched', href: campusMapHref(schoolId, args.query),
    officialMapUrl: getOfficialCampusMapUrl(toPublicSchoolId(schoolId)!) ?? undefined,
    items: [{ id: 'synthetic-public-library', schoolId, name, category: '圖書館',
      description: '合成公開地圖資料', lat: 24.22, lng: 120.58, facilities: [],
      source: 'school-pois', sourcePath: `schools/${schoolId}/pois`, verification: 'published',
      match: 'place', href: campusMapHref(schoolId, args.query, 'synthetic-public-library') }],
  };
}

function setup(question: string = questions[0], schoolId = 'pu', taskProfile: AssistantRoleProfileId = 'student') {
  const fixture = fixtureAdapter();
  const binding = { ...fixtureBinding, schoolId };
  fixture.adapter.simulation = false;
  const privateReaders = ['ledger', 'courses', 'work', 'materials', 'realms', 'orders', 'order',
    'notifications', 'clubs', 'feed', 'permissions', 'write'] as const;
  const privateSpies = privateReaders.map(name => vi.spyOn(fixture.adapter, name)
    .mockRejectedValue(new Error('Private adapter must not run')));
  fixture.adapter.teachingOverview = vi.fn().mockRejectedValue(new Error('No teaching read'));
  fixture.adapter.merchantOverview = vi.fn().mockRejectedValue(new Error('No merchant read'));
  const unrelatedSpies = ['transit', 'dining'] as const;
  const publicSpies = unrelatedSpies.map(name => vi.spyOn(fixture.adapter, name)
    .mockRejectedValue(new Error('Unrequested public adapter must not run')));
  const foodSpies = (['enabled', 'locations', 'menu', 'submit'] as const).map(name =>
    vi.spyOn(fixture.adapter.food!, name));
  const map = vi.fn(async (args: CampusMapArguments) => mapResult(schoolId, args));
  fixture.adapter.campusMap = map;
  const catalog = vi.spyOn(libraryCatalog, 'readLibraryCatalog');
  const network = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('Offline acceptance must not fetch'));
  const memoryRead = vi.fn().mockRejectedValue(new Error('No account-memory read'));
  const memoryContext = vi.fn(createSavedMemoryContext({ accountId: binding.account, schoolId }, memoryRead));
  const provider = vi.fn<(input: ModelInput) => Promise<ModelResult>>(async () => ({
    message: { role: 'assistant', content: 'SYNTHETIC_PROVIDER_FALLBACK' },
    usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
  }));
  // Mirror the lazy memory/provider boundary: even reaching this wrapper is a
  // failure, whether its own memory opt-out happens to suppress the store read.
  const model = vi.fn(async (input: ModelInput) => {
    const memory = await memoryContext(question, input.signal);
    return provider({ ...input, messages: memory ? [...input.messages, memory] : input.messages });
  });
  const beforeModel = vi.fn(async () => {});
  const input: RunInput = { question, taskProfile, binding, adapter: fixture.adapter,
    history: [{ role: 'user', content: privateHistory }, { role: 'assistant', content: privateHistory }],
    secret, now, writes: true, signal: new AbortController().signal, model, beforeModel };
  return { fixture, binding, input, privateSpies, publicSpies, foodSpies, map, catalog,
    network, memoryRead, memoryContext, provider, model, beforeModel };
}

function expectNoPrivateOrModel(harness: ReturnType<typeof setup>) {
  for (const spy of [...harness.privateSpies, ...harness.publicSpies, ...harness.foodSpies,
    harness.fixture.adapter.teachingOverview, harness.fixture.adapter.merchantOverview,
    harness.network, harness.memoryRead, harness.memoryContext, harness.provider, harness.model, harness.beforeModel])
    expect(spy).not.toHaveBeenCalled();
  expect(harness.fixture.writes).toEqual([]);
  expect(harness.fixture.orderCalls).toEqual([]);
}

function planOf(reply: Awaited<ReturnType<typeof run>>) {
  const plan = parseAssistantTaskPlan('taskPlan' in reply ? reply.taskPlan : undefined);
  expect(plan).not.toBeNull();
  return plan!;
}

describe('public-only library runner acceptance', () => {
  const cases = ASSISTANT_ROLE_PROFILES.flatMap(profile => ['pu', 'tw-pu'].flatMap(schoolId =>
    questions.map((question, index) => [profile.id, schoolId, index, question] as const)));
  it.each(cases)('%s / %s / order %i reads only verified public catalog and map', async (profile, schoolId, _index, question) => {
    const harness = setup(question, schoolId, profile);
    const reply = await run(harness.input);
    expect(reply).toMatchObject({ modelCalls: 0, cards: [], stopReason: '',
      usage: { prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 } });
    expect(reply.steps.map(step => [step.name, step.status])).toEqual([
      ['get_library_catalog', 'ok'], ['get_campus_map', 'ok'],
    ]);
    const plan = planOf(reply);
    expect(plan.steps.map(step => step.status)).toEqual(['completed', 'completed']);
    expect(plan.steps[1].dependsOn).toEqual([plan.steps[0].id]);
    expect(plan.steps[0].href).toBe('/library?schoolId=' + schoolId);
    expect(plan.steps[1].href).toContain('schoolId=' + schoolId);
    expect(harness.catalog).toHaveBeenCalledExactlyOnceWith(schoolId, {}, now);
    expect(harness.map).toHaveBeenCalledExactlyOnceWith({ query: getAssistantLibraryCatalog(schoolId)!.name, limit: 5 });
    expect(reply.answer).toContain('https://library.pu.edu.tw/');
    expect(reply.answer).not.toMatch(/本輪尚未(?:完成)?查詢|SYNTHETIC_PRIVATE_HISTORY|SYNTHETIC_PROVIDER/);
    expectNoPrivateOrModel(harness);
  });

  it.each([
    [questions[0] + '順便查我的借閱紀錄。', 'pu'],
    [questions[0] + '幫我預約座位。', 'pu'],
    [questions[0] + '還有一個未知要求。', 'pu'],
    [questions[0], 'nthu'],
    [questions[0], 'fixture-school'],
    [questions[0] + '\n', 'pu'],
    ['請查靜宜大學圖書館的位置與公開服務連結。\n' + restriction, 'pu'],
    ['這次只讀取公開校園資料。\n請查我的課表。', 'pu'],
  ])('fails closed before reads or a provider for %s / %s', async (question, schoolId) => {
    const harness = setup(question, schoolId);
    const reply = await run(harness.input);
    expect(reply).toMatchObject({ stopReason: 'READ_SCOPE_RESTRICTED', steps: [], cards: [], modelCalls: 0 });
    expect(reply.answer).not.toContain(privateHistory);
    expect(harness.catalog).not.toHaveBeenCalled();
    expect(harness.map).not.toHaveBeenCalled();
    expectNoPrivateOrModel(harness);
  });

  it.each([
    { studyTarget: { workspaceId: 'course-a', taskId: 'task-urgent', kind: 'assignment' as const } },
    { planRevision: true },
  ])('blocks a structured private operation before adapter access: %j', async structured => {
    const harness = setup();
    const reply = await run({ ...harness.input, ...structured });
    expect(reply).toMatchObject({ stopReason: 'READ_SCOPE_RESTRICTED', steps: [], cards: [], modelCalls: 0 });
    expect(harness.catalog).not.toHaveBeenCalled();
    expect(harness.map).not.toHaveBeenCalled();
    expectNoPrivateOrModel(harness);
  });

  it('preserves unavailable catalog and blocked dependent map without a private fallback', async () => {
    const question = '查本校圖書館的館藏網址，這間圖書館在哪裡。' + restriction;
    const harness = setup(question, 'fixture-school');
    const reply = await run(harness.input);
    expect(reply).toMatchObject({ modelCalls: 0, cards: [], stopReason: 'TASKS_INCOMPLETE' });
    expect(planOf(reply).steps.map(step => step.status)).toEqual(['blocked', 'blocked']);
    expect(harness.catalog).toHaveBeenCalledExactlyOnceWith('fixture-school', {}, now);
    expect(harness.map).not.toHaveBeenCalled();
    expect(reply.answer).not.toContain('蓋夏圖書館');
    expectNoPrivateOrModel(harness);
  });

  it('keeps a partial map partial without asking a model to complete its facts', async () => {
    const harness = setup();
    harness.map.mockImplementation(async args => mapResult('pu', args, true));
    const reply = await run(harness.input);
    expect(reply).toMatchObject({ modelCalls: 0, cards: [], stopReason: 'TASKS_INCOMPLETE' });
    expect(planOf(reply).steps.map(step => step.status)).toEqual(['completed', 'partial']);
    expect(reply.answer).toContain('尚未完整核對');
    expectNoPrivateOrModel(harness);
  });

  it.each(['missing-reader', 'foreign-school', 'forged-official-link'] as const)
    ('blocks %s map evidence and retains the verified catalog', async fault => {
      const harness = setup();
      if (fault === 'missing-reader') delete harness.fixture.adapter.campusMap;
      else harness.map.mockImplementation(async args => ({ ...mapResult('pu', args),
        ...(fault === 'foreign-school' ? { schoolId: 'nthu' } : { officialMapUrl: 'https://forged.example.invalid/map' }) }));
      const reply = await run(harness.input);
      expect(reply).toMatchObject({ modelCalls: 0, cards: [], stopReason: 'TASKS_INCOMPLETE' });
      expect(planOf(reply).steps.map(step => step.status)).toEqual(['completed', 'blocked']);
      expect(reply.steps[1]).toMatchObject({ name: 'get_campus_map', status: 'error',
        summary: fault === 'missing-reader' ? 'CAMPUS_MAP_UNAVAILABLE' : 'INVALID_CAMPUS_MAP_RESULT' });
      expect(harness.catalog).toHaveBeenCalledOnce();
      expect(reply.answer).not.toContain('forged.example.invalid');
      expectNoPrivateOrModel(harness);
    });

  it('retries the same original public scope and rereads the verified library source', async () => {
    const harness = setup(questions[0], 'tw-pu', 'merchant');
    harness.map.mockRejectedValueOnce(new V2Error(503, 'CAMPUS_MAP_UNAVAILABLE'));
    const initial = await run(harness.input);
    const plan = planOf(initial);
    expect(plan.steps.map(step => step.status)).toEqual(['completed', 'blocked']);
    const taskRetry = parseAssistantTaskRetry('taskRetry' in initial ? initial.taskRetry : undefined, plan);
    expect(taskRetry).not.toBeNull();
    const [body, signature] = taskRetry!.token.split('.');
    const proof = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    expect(proof.question).toBe(questions[0]);
    expect(proof.taskProfile).toBe('merchant');
    const input = { token: taskRetry!.token, stepIds: [plan.steps[1].id], binding: harness.binding,
      adapter: harness.fixture.adapter, secret, now: now + 1000, signal: new AbortController().signal };
    const resumed = await retryTaskReads(input);
    expect(resumed).toMatchObject({ modelCalls: 0, cards: [], stopReason: '' });
    expect(resumed.taskPlan.steps.map(step => step.status)).toEqual(['completed', 'completed']);
    expect(resumed.steps.map(step => step.name)).toEqual(['get_library_catalog', 'get_campus_map']);
    expect(harness.catalog).toHaveBeenCalledTimes(2);
    expect(harness.catalog).toHaveBeenNthCalledWith(1, 'tw-pu', {}, now);
    expect(harness.catalog).toHaveBeenNthCalledWith(2, 'tw-pu', {}, now + 1000);
    expect(harness.map.mock.calls).toEqual([
      [{ query: getAssistantLibraryCatalog('tw-pu')!.name, limit: 5 }],
      [{ query: getAssistantLibraryCatalog('tw-pu')!.name, limit: 5 }],
    ]);
    expect(resumed.taskPlan.steps[0].href).toBe('/library?schoolId=tw-pu');
    expect(resumed.taskPlan.steps[1].href).toContain('schoolId=tw-pu');
    await expect(retryTaskReads({ ...input, binding: { ...harness.binding, schoolId: 'pu' } }))
      .rejects.toMatchObject({ code: 'TASK_RETRY_INVALID' });
    const altered = Buffer.from(JSON.stringify({ ...proof, question: proof.question + '查我的課表。' })).toString('base64url');
    await expect(retryTaskReads({ ...input, token: altered + '.' + signature }))
      .rejects.toMatchObject({ code: 'TASK_RETRY_INVALID' });
    expect(harness.catalog).toHaveBeenCalledTimes(2);
    expectNoPrivateOrModel(harness);
  });
});
