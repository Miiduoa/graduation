// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { parseReadScope, readScopeAllowsTool } from './readScope';
import { createTools, selectTools, toolSelectionNotice } from './tools';
import { informationKinds, informationReads } from './information';
import { crossServiceRequest } from './crossServiceRequest';
import { run } from './runner';
import type { Model } from './contracts';
import { fixtureAdapter, fixtureBinding as binding, FIXTURE_NOW as now, FIXTURE_SECRET as secret } from './fixtures';

const question = '請查靜宜大學圖書館的位置與公開服務連結。這次只讀取公開校園資料，不讀取個人課表、訂單或帳號記憶。';
const publicQuestion = '請查靜宜大學圖書館的位置與公開服務連結';
const usage = { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 };

beforeEach(() => vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('No external calls in scope tests'))));
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

function guardedFixture() {
  const fixture = fixtureAdapter();
  const reads = ['ledger', 'courses', 'work', 'realms', 'orders', 'order', 'notifications', 'permissions', 'write'] as const;
  const privateCalls = reads.map(name => vi.spyOn(fixture.adapter, name));
  return { ...fixture, privateCalls };
}

describe('request-owned read scope', () => {
  it('preserves the entire opt-out list before any domain splitting', () => {
    const scope = parseReadScope(question);
    expect(scope.question).toBe(publicQuestion);
    expect(scope.publicOnly).toBe(true);
    expect([...scope.declined]).toEqual(['schedule', 'orders', 'memory']);
    expect(informationKinds(question)).toEqual([]);
    expect(informationReads(question, now)).toEqual([]);
    expect(selectTools(question, false, 'pu')).toEqual(['get_library_catalog', 'get_campus_map']);
    expect(toolSelectionNotice(question, false, ['get_library_catalog', 'get_campus_map'], 'pu')).toBe('');
    expect(toolSelectionNotice(question, false, ['get_campus_map'], 'pu')).toContain('圖書館公開服務');
  });

  it.each(['不讀取', '不要讀取', '不用查詢', '請勿存取', '禁止讀取', '不必查閱'])(
    'keeps a positive timetable request separate from %s訂單', prefix => {
      const text = '查今天課表，' + prefix + '訂單';
      const scope = parseReadScope(text);
      expect(scope.question).toBe('查今天課表');
      expect(scope.declined.has('orders')).toBe(true);
      expect(informationKinds(text)).toEqual(['schedule']);
      expect(selectTools(text, false)).toContain('get_schedule');
      expect(selectTools(text, false)).not.toContain('list_food_orders');
      expect(selectTools(text, false)).not.toContain('get_today_context');
    },
  );

  it('keeps an unknown restriction unconsumed without discarding known refusals', () => {
    const text = '請查本校圖書館的位置與公開服務連結，不讀取課表、帳號記憶或研究紀錄';
    const scope = parseReadScope(text);
    expect(scope.question).toBe(text);
    expect(scope.declined.has('schedule')).toBe(true);
    expect(scope.declined.has('memory')).toBe(true);
    expect(crossServiceRequest(text, now, 'pu')).toBeNull();
  });

  it.each(['我的個人課表', '本人的私人行事曆', '我的帳號記憶'])(
    'recognizes ownership and privacy modifiers without treating them as unknown filters: %s', object => {
      const scope = parseReadScope('請查圖書館，不讀取' + object);
      expect(scope.question).toBe('請查圖書館');
      expect(scope.declined.has(object.includes('記憶') ? 'memory' : 'schedule')).toBe(true);
      if (!object.includes('記憶')) expect(readScopeAllowsTool(scope, 'get_today_context')).toBe(false);
    },
  );

  it.each(['學號', '姓名', '名字', '科系', '系所', '年級', '班級', '學程', '身分', '學校',
    '校籍', '校籍資料', '學籍資訊', '學校資料', '個人檔案'])(
    'blocks the complete self-profile when any profile field is declined: %s', field => {
      const text = `不要讀我的${field}，查我的姓名，查公車`;
      const scope = parseReadScope(text);
      expect(scope.question).toBe('查我的姓名，查公車');
      expect([...scope.declined]).toEqual(['profile']);
      expect(scope.restricted).toBe(true);
      expect(readScopeAllowsTool(scope, 'get_my_profile')).toBe(false);
      expect(readScopeAllowsTool(scope, 'get_transit')).toBe(true);
      expect(readScopeAllowsTool(scope, 'get_schedule')).toBe(true);
      expect(readScopeAllowsTool(scope, 'get_due_work')).toBe(true);
      expect(selectTools(text, false, 'pu')).not.toContain('get_my_profile');
    },
  );

  it('retains a known profile opt-out beside an unfamiliar restriction', () => {
    const text = '不要讀我的學號或研究紀錄，查我的姓名';
    const scope = parseReadScope(text);
    expect(scope.question).toBe(text);
    expect(scope.declined.has('profile')).toBe(true);
    expect(readScopeAllowsTool(scope, 'get_my_profile')).toBe(false);
  });

  it.each(['個人資料', '私人資訊', '帳號資料'])(
    'keeps the existing all-private refusal broader than profile-only: %s', field => {
      const scope = parseReadScope(`不讀取我的${field}，查公車`);
      expect([...scope.declined]).toEqual(['account']);
      for (const name of ['get_my_profile', 'get_schedule', 'get_due_work', 'list_food_orders'])
        expect(readScopeAllowsTool(scope, name)).toBe(false);
      expect(readScopeAllowsTool(scope, 'get_transit')).toBe(true);
    },
  );

  it('does not turn a quoted profile refusal into an executable self-profile request', () => {
    const text = '翻譯「不要讀我的學號，查我的姓名」這句話';
    expect(parseReadScope(text).question).toBe(text);
    expect(selectTools(text, false, 'pu')).not.toContain('get_my_profile');
    expect(crossServiceRequest(text, now, 'pu')).toBeNull();
  });

  it.each(['\n', '\r\n', '\u2028', '\u202e'])(
    'does not convert invalid syntax %j into unrestricted access or a valid task', separator => {
      const text = '只讀取公開資料。' + separator + '查今天課表';
      const scope = parseReadScope(text);
      expect(scope.publicOnly).toBe(true);
      expect(scope.question).toBe(text);
      expect(selectTools(text, false)).not.toContain('get_schedule');
      expect(crossServiceRequest(text, now, 'pu')).toBeNull();
    },
  );

  it('preserves the raw length limit even when all excess text is whitespace', () => {
    const text = question + ' '.repeat(1000);
    expect(parseReadScope(text).publicOnly).toBe(true);
    expect(parseReadScope(text).question).toBe(text);
    expect(crossServiceRequest(text, now, 'pu')).toBeNull();
  });

  it.each(['翻譯「不讀取帳號記憶」這句話', '假設我說不讀取帳號記憶，這代表什麼？'])(
    'does not turn an example into an executable positive request: %s', text => {
      const scope = parseReadScope(text);
      expect(scope.question).toBe(text);
      expect(scope.declined.has('memory')).toBe(true);
      expect(crossServiceRequest(text, now, 'pu')).toBeNull();
    },
  );

  it.each(['請介紹圖書館，用例句說明', '請解釋圖書館的公開服務', '請翻譯「課表」這句話'])(
    'retains independent restrictions after an explanatory request: %s', text => {
      const scope = parseReadScope(text + '。這次只讀取公開校園資料，不讀取個人課表、訂單或帳號記憶。');
      expect(scope.publicOnly).toBe(true);
      expect(scope.declined.has('schedule')).toBe(true);
      expect(scope.declined.has('orders')).toBe(true);
      expect(scope.declined.has('memory')).toBe(true);
      expect(readScopeAllowsTool(scope, 'get_today_context')).toBe(false);
      expect(readScopeAllowsTool(scope, 'get_food_order')).toBe(false);
    },
  );

  it.each([
    '只讀取公開資料，查下一堂課，教室在哪裡',
    '只讀取公開資料，查今天課表，查餐廳',
    '只讀取公開資料，查公開交流動態',
    '只讀取公開資料，查我的訂單，幫我再點上次一樣的餐點',
  ])('rejects a whole task graph that requires a private source: %s', text => {
    expect(crossServiceRequest(text, now, 'pu')).toBeNull();
  });

  it('keeps existing source-bound public chains available in the restricted scope', () => {
    const task = crossServiceRequest('只讀取公開資料，查本校圖書館館藏入口，這間圖書館在哪裡', now, 'pu');
    expect(task?.operations.map(operation => operation.tool ?? operation.kind)).toEqual(['get_library_catalog', 'map-location']);
    expect(task?.operations[1]).toMatchObject({ mapSource: { kind: 'library' }, dependsOn: ['task-1'] });
  });
});

describe('pre-read enforcement', () => {
  it.each([
    ['get_today_context', 'get_day_overview', 'get_schedule', 'get_calendar', 'get_imported_academics'],
    ['list_courses', 'get_due_work', 'get_course_work', 'get_materials'],
    ['list_food_orders', 'get_food_order', 'get_food_locations', 'get_food_menu', 'reorder_last_food_order'],
    ['list_clubs', 'get_club_feed', 'get_notifications', 'get_public_social', 'get_lost_found'],
    ['get_teaching_overview', 'get_merchant_overview', 'get_my_profile'],
    ['propose_personal_event', 'propose_study_plan', 'propose_food_order', 'propose_open_page', 'find_free_time'],
    ['future_unclassified_private_reader'],
  ])('blocks the private tool family before argument repair, permissions, tenancy or I/O: %j', async (...names) => {
    const fixture = guardedFixture();
    const tools = createTools(fixture.adapter, { ...binding, schoolId: 'pu' }, secret, now, true, false, question);
    const getter = vi.fn();
    const args = Object.defineProperty({}, 'tenantId', { enumerable: true, get: getter });
    for (const name of names) await expect(tools.call(name, args)).rejects.toMatchObject({ code: 'READ_SCOPE_RESTRICTED' });
    expect(getter).not.toHaveBeenCalled();
    fixture.privateCalls.forEach(call => expect(call).not.toHaveBeenCalled());
    expect(tools.cards).toEqual([]);
    expect(fixture.orderCalls).toEqual([]);
  });

  it('guards direct context() before the composite prefetch or cache', () => {
    const fixture = guardedFixture();
    for (const text of [question, '不讀取課表', '不讀取訂單', '不讀取作業']) {
      const tools = createTools(fixture.adapter, binding, secret, now, false, false, text);
      expect(() => tools.context()).toThrowError(expect.objectContaining({ code: 'READ_SCOPE_RESTRICTED' }));
    }
    fixture.privateCalls.forEach(call => expect(call).not.toHaveBeenCalled());
  });

  it('does not let a model-supplied query override the original refusal', async () => {
    const fixture = guardedFixture();
    const tools = createTools(fixture.adapter, binding, secret, now, false, false, '查訂單，不讀取訂單');
    await expect(tools.call('list_food_orders', {}, '查我的訂單')).rejects.toMatchObject({ code: 'READ_SCOPE_RESTRICTED' });
    fixture.privateCalls.forEach(call => expect(call).not.toHaveBeenCalled());
  });

  it.each(['不要讀我的學號，查我的姓名', '不要讀我的校籍資料，查我的姓名'])(
    'enforces profile opt-outs before I/O, argument access or a replacement query: %s', async text => {
      const fixture = guardedFixture();
      const personalProfile = vi.fn().mockRejectedValue(new Error('A declined profile must not be read'));
      fixture.adapter.personalProfile = personalProfile;
      const tools = createTools(fixture.adapter, { ...binding, schoolId: 'pu' }, secret, now, false, false, text);
      const getter = vi.fn();
      const args = Object.defineProperty({}, 'accountId', { enumerable: true, get: getter });
      await expect(tools.call('get_my_profile', args)).rejects.toMatchObject({ code: 'READ_SCOPE_RESTRICTED' });
      await expect(tools.call('get_my_profile', {}, '查我的姓名')).rejects.toMatchObject({ code: 'READ_SCOPE_RESTRICTED' });
      expect(getter).not.toHaveBeenCalled();
      expect(personalProfile).not.toHaveBeenCalled();
      fixture.privateCalls.forEach(call => expect(call).not.toHaveBeenCalled());
      expect(tools.cards).toEqual([]);
    },
  );

  it('still runs an explicit permitted read after a profile-only refusal', async () => {
    const fixture = guardedFixture();
    const personalProfile = vi.fn().mockRejectedValue(new Error('A declined profile must not be read'));
    fixture.adapter.personalProfile = personalProfile;
    const model = vi.fn<Model>().mockRejectedValue(new Error('A direct read does not require a model'));
    const reply = await run({ question: '不要讀我的校籍資料，查今天課表', history: [], adapter: fixture.adapter,
      binding, secret, now, writes: false,
      signal: new AbortController().signal, model, log: () => {} });
    expect(reply.steps).toContainEqual(expect.objectContaining({ name: 'get_schedule', status: 'ok' }));
    expect(fixture.privateCalls[0]).toHaveBeenCalledOnce();
    fixture.privateCalls.slice(1).forEach(call => expect(call).not.toHaveBeenCalled());
    expect(personalProfile).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
    expect(reply.cards).toEqual([]);
  });

  it('still checks the selected school and the exact catalog request after the public gate', async () => {
    const fixture = guardedFixture();
    const tools = createTools(fixture.adapter, { ...binding, schoolId: 'nthu' }, secret, now, false, false, question);
    await expect(tools.call('get_library_catalog', {})).rejects.toMatchObject({ code: 'PUBLIC_READ_QUERY_MISMATCH' });
    fixture.privateCalls.forEach(call => expect(call).not.toHaveBeenCalled());
  });

  it('runs a still-authorized positive read without unrelated private prefetch', async () => {
    const fixture = guardedFixture();
    const model = vi.fn<Model>().mockRejectedValue(new Error('A direct read does not require a model'));
    const reply = await run({ question: '查今天課表，不讀取訂單', history: [], adapter: fixture.adapter,
      binding, secret, now, writes: false, signal: new AbortController().signal, model, log: () => {} });
    expect(reply.steps).toContainEqual(expect.objectContaining({ name: 'get_schedule', status: 'ok' }));
    expect(fixture.privateCalls[0]).toHaveBeenCalledOnce();
    fixture.privateCalls.slice(1).forEach(call => expect(call).not.toHaveBeenCalled());
    expect(model).not.toHaveBeenCalled();
  });

  it.each([false, true])('keeps the pickup shortcut from pre-reading a declined ledger (writes: %s)', async writes => {
    const fixture = guardedFixture();
    const model = vi.fn<Model>().mockResolvedValue({ message: { role: 'assistant', content: '沒有建立取餐行程。' }, usage });
    const reply = await run({ question: '把我最近一筆訂單的取餐時間加入行事曆，預留15分鐘。不讀取個人課表。',
      history: [], adapter: fixture.adapter, binding, secret, now, writes,
      signal: new AbortController().signal, model, log: () => {} });
    expect(fixture.privateCalls[0]).not.toHaveBeenCalled();
    expect(reply.cards).toEqual([]);
    expect(fixture.writes).toEqual([]);
  });

  it.each(['list_food_orders', 'get_schedule', 'get_today_context'])(
    'rejects an unadvertised %s call on a conversational request with explicit private refusals', async name => {
      const fixture = guardedFixture();
      const model = vi.fn<Model>()
        .mockResolvedValueOnce({ message: { role: 'assistant', tool_calls: [{ id: 'unwanted', type: 'function',
          function: { name, arguments: '{}' } }] }, usage })
        .mockResolvedValue({ message: { role: 'assistant', content: '目前只能說明校園公開服務。' }, usage });
      const reply = await run({ question: '請說明校園服務，不讀取個人課表、訂單或帳號記憶',
        history: [], adapter: fixture.adapter, binding, secret, now, writes: false,
        signal: new AbortController().signal, model, log: () => {} });
      expect(model).toHaveBeenCalled();
      expect(model.mock.calls.flatMap(([input]) => input.tools?.map(tool =>
        (tool as { function: { name: string } }).function.name) ?? [])).not.toContain(name);
      expect(reply.steps).toContainEqual(expect.objectContaining({ status: 'error', summary: 'UNKNOWN_TOOL' }));
      fixture.privateCalls.forEach(call => expect(call).not.toHaveBeenCalled());
      expect(JSON.stringify(model.mock.calls)).not.toContain('資料結構');
      expect(reply.cards).toEqual([]);
    },
  );

  it('uses a conservative public allowlist without changing ordinary tool permissions', () => {
    expect(readScopeAllowsTool(parseReadScope('查公開交流動態'), 'get_public_social')).toBe(true);
    expect(readScopeAllowsTool(parseReadScope('只讀取公開資料'), 'get_public_social')).toBe(false);
    expect(readScopeAllowsTool(parseReadScope('不讀取帳號資料'), 'get_schedule')).toBe(false);
    expect(readScopeAllowsTool(parseReadScope('查課表，不讀取帳號記憶'), 'get_schedule')).toBe(true);
  });
});
