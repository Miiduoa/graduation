// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { parseAssistantTaskPlan } from '@campus/shared/src/assistantTaskPlan';
import type { Obj } from './contracts';
import { fixtureAdapter, fixtureBinding, FIXTURE_NOW as now, FIXTURE_SECRET as secret } from './fixtures';
import { run, type RunInput } from './runner';

const fetchedAt = new Date(now).toISOString();
const arrival = { id: 'TXG-stop:301:0', route: '301', destination: '臺中車站', direction: 0,
  stopName: '靜宜大學', status: 0, seconds: 480, updatedAt: fetchedAt, scheduledAt: null };
async function ask(question: string, fixture = fixtureAdapter(), schoolId = 'pu') {
  const model = vi.fn<RunInput['model']>().mockRejectedValue(new Error('No model needed for an exact transit read'));
  const result = await run({ question, binding: { ...fixtureBinding, schoolId }, adapter: fixture.adapter,
    history: [], secret, now, model, writes: true, signal: new AbortController().signal, log: () => {} });
  expect(model).not.toHaveBeenCalled();
  expect(result.modelCalls).toBe(0);
  expect(result.cards).toEqual([]);
  expect(fixture.writes).toEqual([]);
  const plan = parseAssistantTaskPlan('taskPlan' in result ? result.taskPlan : undefined);
  expect(plan).not.toBeNull();
  return { result, plan: plan! };
}

describe('bus reads through the real assistant runner', () => {
  it.each(['查公車', '公車多久到', '公車交通'])('answers %s from the live campus endpoint without a model', async question => {
    const fixture = fixtureAdapter();
    fixture.adapter.transit = vi.fn(async () => ({ status: 'ready', kind: 'arrivals', fetchedAt, arrivals: [arrival] }));
    const ledger = vi.spyOn(fixture.adapter, 'ledger');
    const { result, plan } = await ask(question, fixture);
    expect(fixture.adapter.transit).toHaveBeenCalledWith({ action: 'campus-next', schoolId: 'pu' });
    expect(result.answer).toContain('約 8 分鐘');
    expect(result.answer).toContain('臺中車站');
    expect(plan.steps).toHaveLength(1);
    expect(plan.steps[0].status).toBe('completed');
    expect(ledger).not.toHaveBeenCalled();
  });

  it('reads an explicit destination and includes the boarding and alighting stops', async () => {
    const fixture = fixtureAdapter();
    fixture.adapter.transit = vi.fn(async () => ({ status: 'ready', kind: 'direct', fetchedAt,
      destination: { label: '臺中車站', query: '臺中車站' },
      trips: [{ route: '301', boardStopName: '靜宜大學', alightStopName: '臺中車站', walkMinutes: 2, arrival }], transfers: [],
    }));
    const { result } = await ask('從靜宜到台中車站要搭哪班公車', fixture);
    expect(fixture.adapter.transit).toHaveBeenCalledWith({ action: 'direct', destination: '台中車站', schoolId: 'pu' });
    expect(result.answer).toContain('靜宜校門口 → 臺中車站');
    expect(result.answer).toContain('靜宜大學上車');
    expect(result.answer).toContain('臺中車站下車');
  });

  it('preserves a destination containing 和 instead of splitting the place name', async () => {
    const fixture = fixtureAdapter();
    fixture.adapter.transit = vi.fn(async () => ({ status: 'ready', kind: 'direct', fetchedAt,
      destination: { label: '和平路', query: '和平路' },
      trips: [{ route: '301', boardStopName: '靜宜大學', alightStopName: '和平路', walkMinutes: 2, arrival }], transfers: [],
    }));
    const { result } = await ask('搭公車去和平路', fixture);
    expect(fixture.adapter.transit).toHaveBeenCalledWith({ action: 'direct', destination: '和平路', schoolId: 'pu' });
    expect(result.answer).toContain('和平路下車');
  });

  it('reads both sources when a destination query is joined to the user assignments', async () => {
    const fixture = fixtureAdapter();
    fixture.adapter.transit = vi.fn(async () => ({ status: 'ready', kind: 'direct', fetchedAt,
      destination: { label: '臺中車站', query: '臺中車站' },
      trips: [{ route: '301', boardStopName: '靜宜大學', alightStopName: '臺中車站', walkMinutes: 2, arrival }], transfers: [],
    }));
    const work = vi.spyOn(fixture.adapter, 'work');
    const { result, plan } = await ask('幫我查公車到台中車站和我的作業', fixture);
    expect(fixture.adapter.transit).toHaveBeenCalledWith({ action: 'direct', destination: '台中車站', schoolId: 'pu' });
    expect(work).toHaveBeenCalled();
    expect(plan.steps.map(step => step.serviceId)).toEqual(['bus', 'classroom']);
    expect(result.answer).toContain('臺中車站下車');
    expect(result.answer).toContain('樹與圖作業');
  });

  it('answers several campus stops instead of immediately handing the request away', async () => {
    const fixture = fixtureAdapter();
    fixture.adapter.transit = vi.fn(async (args: Obj) => args.action === 'campus'
      ? { status: 'ready', kind: 'stops', fetchedAt, stops: [
        { id: 'stop-a', city: 'Tainan', name: '校門南側' }, { id: 'stop-b', city: 'Tainan', name: '校門北側' },
      ] }
      : { status: 'ready', kind: 'arrivals', fetchedAt, arrivals: [{ ...arrival, route: args.stopId === 'stop-a' ? 'A1' : 'B2', stopName: undefined }] });
    const { result, plan } = await ask('公車多久到', fixture, 'ncku');
    expect(result.answer).toContain('校門南側');
    expect(result.answer).toContain('校門北側');
    expect(plan.steps[0].status).toBe('completed');
    expect(fixture.adapter.transit).toHaveBeenCalledTimes(3);
  });

  it('does not call arrival endpoints when the user asked only for station names', async () => {
    const fixture = fixtureAdapter();
    fixture.adapter.transit = vi.fn(async () => ({ status: 'ready', kind: 'stops', fetchedAt,
      stops: [{ id: 'stop-a', city: 'Taichung', name: '靜宜大學校門' }] }));
    const { result, plan } = await ask('查公車站牌', fixture);
    expect(fixture.adapter.transit).toHaveBeenCalledTimes(1);
    expect(result.answer).toContain('靜宜大學校門');
    expect(plan.steps[0].status).toBe('completed');
  });

  it('keeps source failures visible instead of claiming there is no bus', async () => {
    const fixture = fixtureAdapter();
    fixture.adapter.transit = vi.fn(async () => ({ status: 'unavailable', reason: 'not-configured' }));
    const { result, plan } = await ask('公車多久到', fixture);
    expect(plan.steps[0].status).toBe('blocked');
    expect(result.answer).toContain('目前無法讀取公車資料');
    expect(result.answer).not.toMatch(/沒有公車|沒有班次/);
  });
});
