// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { ASSISTANT_SERVICES } from '@campus/shared/src/assistantServices';
import { run, toolSummary } from './runner';
import { fixtureAdapter, fixtureBinding as binding, FIXTURE_NOW as now, FIXTURE_SECRET as secret } from './fixtures';
import type { ModelInput, Obj } from './contracts';
import type { PersonalProfileRead } from './personalProfile';

const usage = { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 };
const profile: PersonalProfileRead = { source: 'tronclass', schoolId: 'pu', checkedAt: new Date(now).toISOString(),
  status: 'ready', fields: { name: '合成學生', studentId: '411000001', department: '資訊管理學系',
    yearLevel: '4', className: '四B', program: null, role: 'student' } };
const base = () => ({ history: [], binding, secret, now, writes: true,
  signal: new AbortController().signal, log: () => {} });

describe('agent context and continuation', () => {
  it('knows every registered service without querying personal sources or calling a model', async () => {
    const f = fixtureAdapter();
    const ledger = vi.spyOn(f.adapter, 'ledger'), courses = vi.spyOn(f.adapter, 'courses');
    const model = vi.fn().mockRejectedValue(new Error('Not needed'));
    const result = await run({ ...base(), question: 'nuni有哪些功能', adapter: f.adapter, model });
    for (const service of ASSISTANT_SERVICES) expect(result.answer).toContain(service.label);
    expect(result.modelCalls).toBe(0);
    expect(model).not.toHaveBeenCalled();
    expect(ledger).not.toHaveBeenCalled();
    expect(courses).not.toHaveBeenCalled();
  });
  it('answers verified self-profile details without sharing the read with a model', async () => {
    const f = fixtureAdapter();
    f.adapter.personalProfile = vi.fn(async () => profile);
    const model = vi.fn().mockRejectedValue(new Error('Not needed'));
    const result = await run({ ...base(), binding: { ...binding, schoolId: 'pu' },
      question: '我的系所、年級和班級', adapter: f.adapter, model });
    expect(result.answer).toContain('資訊管理學系');
    expect(result.answer).toContain('年級：4');
    expect(result.dataRead).toBe(true);
    expect(result.cards).toEqual([]);
    expect(result.modelCalls).toBe(0);
    expect(f.adapter.personalProfile).toHaveBeenCalledTimes(1);
    expect(model).not.toHaveBeenCalled();
  });
  it('honors an explicit account-data opt out', async () => {
    const f = fixtureAdapter();
    f.adapter.personalProfile = vi.fn(async () => profile);
    const model = vi.fn().mockRejectedValue(new Error('Not needed'));
    const result = await run({ ...base(), question: '不要讀取我的資料，查我的學號', adapter: f.adapter, model });
    expect(result.stopReason).toBe('READ_SCOPE_RESTRICTED');
    expect(f.adapter.personalProfile).not.toHaveBeenCalled();
    expect(model).not.toHaveBeenCalled();
  });
  it('masks the student number in tool context while keeping verified affiliation', () => {
    const summary = toolSummary(profile, undefined, 'get_my_profile');
    expect(summary).not.toContain('411000001');
    expect(summary).toContain('資訊管理學系');
    expect(summary).toContain('yearLevel');
  });
  it('renders a compound profile request from verified fields and marks it as private read output', async () => {
    const f = fixtureAdapter();
    f.adapter.personalProfile = vi.fn(async () => profile);
    let turns = 0;
    const result = await run({ ...base(), binding: { ...binding, schoolId: 'pu' }, adapter: f.adapter,
      question: '查我的學號，並分析公車交通狀況', model: async () => {
        const name = ['get_my_profile', 'get_transit'][turns++];
        if (!name) return { message: { role: 'assistant', content: '你的學號是錯誤猜測999999999。' }, usage };
        return { message: { role: 'assistant', tool_calls: [{ id: 'self_' + turns, type: 'function',
          function: { name, arguments: name === 'get_transit' ? '{"action":"campus"}' : '{}' } }] }, usage };
      } });
    expect(result.answer).toContain('411000001');
    expect(result.answer).toContain('合成301');
    expect(result.answer).not.toContain('999999999');
    expect(result.dataRead).toBe(true);
    expect(result.steps.some(step => step.name === 'get_transit' && step.status === 'ok')).toBe(true);
  });
  it('keeps a later lookup available after reading assignments and preparing an action', async () => {
    const f = fixtureAdapter();
    const transit = vi.spyOn(f.adapter, 'transit');
    const requests: ModelInput[] = [];
    const sequence: Array<[string, Obj]> = [
      ['get_due_work', { from: '2026-11-04', to: '2026-11-10' }],
      ['propose_personal_event', { title: '讀書', date: '2026-11-04', allDay: false, startTime: '20:00', endTime: '20:30' }],
      ['get_transit', { action: 'campus' }],
    ];
    const result = await run({ ...base(), adapter: f.adapter,
      question: '分析我的作業與公車交通，並幫我新增今天 20:00 到 20:30 的讀書行程',
      model: async request => {
        requests.push(request);
        const entry = sequence[requests.length - 1];
        if (!entry) return { message: { role: 'assistant', content: '已查詢，讀書行程請確認下方操作卡。' }, usage };
        const [name, args] = entry;
        expect(request.tools?.some(tool => (tool as { function: { name: string } }).function.name === name)).toBe(true);
        return { message: { role: 'assistant', tool_calls: [{ id: 'call_' + requests.length, type: 'function',
          function: { name, arguments: JSON.stringify(args) } }] }, usage };
      },
    });
    expect(result.steps.filter(step => step.status !== 'error').map(step => step.name))
      .toEqual(expect.arrayContaining(['get_due_work', 'propose_personal_event', 'get_transit']));
    expect(transit).toHaveBeenCalledTimes(1);
    expect(requests.length).toBeGreaterThanOrEqual(4);
    expect(result.cards).toHaveLength(1);
    expect(result.cards[0].tool).toBe('propose_personal_event');
    expect(f.writes).toHaveLength(0);
  });
});
