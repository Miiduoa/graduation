// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { TransitArrival } from '../../transit';
import { bytes, type Obj } from './contracts';
import { parseAssistantTransitRequest } from './transitRequest';
import {
  compactTransitResult, createAssistantTransitReader, formatAssistantTransitRead,
  parseAssistantTransitArguments, readAssistantTransit, TRANSIT_COMPACT_MAX_BYTES,
} from './transitRead';

const now = Date.parse('2026-12-15T11:00:00+08:00');
const fetchedAt = new Date(now).toISOString();
const arrival = (overrides: Partial<TransitArrival> = {}): TransitArrival => ({
  id: 'TXG-stop:301:0', route: '301', destination: '臺中車站', direction: 0,
  stopName: '靜宜大學', status: 0, seconds: 480, updatedAt: fetchedAt, scheduledAt: null,
  ...overrides,
});

describe('complete transit request clauses', () => {
  it.each(['查公車', '公車交通', '幫我看學校公車', '公車多久到', '公車還要多久才會到', '請查公車到站資訊', '現在公車何時到站？'])('%s reaches live campus arrivals', question => {
    expect(parseAssistantTransitRequest(question, 'pu')).toEqual({ action: 'campus-next' });
  });

  it.each(['我想搭公車去臺中車站', '去台中車站要搭哪班公車', '從靜宜到台中車站要搭哪路公車', '查去台中車站的公車'])('%s keeps the named destination', question => {
    expect(parseAssistantTransitRequest(question, 'pu')).toMatchObject({ action: 'direct', destination: expect.stringMatching(/臺中車站|台中車站/) });
  });

  it('keeps explicit route and station-directory requests separate', () => {
    expect(parseAssistantTransitRequest('幫我查 301 公車多久到', 'pu')).toEqual({ action: 'campus-next', route: '301' });
    expect(parseAssistantTransitRequest('查公車站牌', 'pu')).toEqual({ action: 'campus' });
    expect(parseAssistantTransitRequest('查公車', 'ncku')).toEqual({ action: 'campus' });
  });

  it.each(['不要查公車', '從臺中車站搭公車去靜宜', '明天公車多久到', '查公車，然後繳作業', '公車多久到順便幫我交作業', '開啟公車頁', '查附近公車然後刪除帳號',
    '幫我查公車到台中車站和我的作業', '公車到台中車站並查我的學號', '搭公車去台中車站與查我的課表', '公車到台中車站也查我的成績',
    '幫我查公車到台中車站 和 我的作業', '公車到台中車站 並 查我的學號'])('does not replace unsupported or compound requests: %s', question => {
    expect(parseAssistantTransitRequest(question, 'pu')).toBeNull();
  });

  it('does not turn a foreign campus into the bound school', () => {
    expect(parseAssistantTransitRequest('查靜宜公車', 'ncku')).toBeNull();
    expect(parseAssistantTransitRequest('去台中車站要搭哪班公車', 'ncku')).toBeNull();
  });

  it('keeps conjunction characters that are part of a real destination name', () => {
    expect(parseAssistantTransitRequest('搭公車去和平路', 'pu')).toEqual({ action: 'direct', destination: '和平路' });
  });
});

describe('transit source integrity', () => {
  it('uses the binding and observed station identities instead of model-supplied IDs', async () => {
    const transit = vi.fn(async (args: Obj) => args.action === 'campus'
      ? { status: 'ready', kind: 'stops', fetchedAt, stops: [{ id: 'actual-stop', city: 'Taichung', name: '靜宜大學' }] }
      : { status: 'ready', kind: 'arrivals', fetchedAt, arrivals: [arrival()] });
    const read = createAssistantTransitReader({ transit }, 'pu', now);
    await expect(read({ action: 'arrivals', city: 'Taichung', stopId: 'invented-stop' })).rejects.toMatchObject({ code: 'TRANSIT_STOP_NOT_OBSERVED' });
    expect(transit).not.toHaveBeenCalled();
    await read({ action: 'campus' });
    expect(transit).toHaveBeenCalledWith({ action: 'campus', schoolId: 'pu' });
    await expect(read({ action: 'arrivals', city: 'Taipei', stopId: 'actual-stop' })).rejects.toMatchObject({ code: 'TRANSIT_STOP_NOT_OBSERVED' });
    const result = await read({ action: 'arrivals', city: 'Taichung', stopId: 'actual-stop' });
    expect(result.arrivals?.[0]).toMatchObject({ route: '301', minutes: 8, updatedAt: fetchedAt, eta: '約 8 分鐘' });
  });

  it('rejects forged school or location fields and ungrounded destinations', async () => {
    expect(() => parseAssistantTransitArguments({ action: 'campus-next', schoolId: 'other' })).toThrow();
    expect(() => parseAssistantTransitArguments({ action: 'direct', destination: '臺中車站', lat: 24, lon: 120 })).toThrow();
    expect(() => parseAssistantTransitArguments({ action: 'arrivals', city: 'Taichung', stopId: "x' or 1=1" })).toThrow();
    const transit = vi.fn(async () => ({ status: 'unavailable', reason: 'network' }));
    const read = createAssistantTransitReader({ transit }, 'pu', now);
    await expect(read({ action: 'direct', destination: '臺北車站' }, '我要去臺中車站')).rejects.toMatchObject({ code: 'TRANSIT_DESTINATION_REQUIRED' });
    expect(transit).not.toHaveBeenCalled();
    await read({ action: 'direct', destination: '臺中車站' }, '我要去台中車站');
    expect(transit).toHaveBeenCalledWith({ action: 'direct', destination: '臺中車站', schoolId: 'pu' });
  });

  it.each([
    { status: 3, expected: '今天收班' },
    { status: 1, expected: '尚未發車' },
    { status: 2, expected: '交管不停靠' },
  ])('does not turn status $status into an arrival countdown', ({ status, expected }) => {
    const result = compactTransitResult({ status: 'ready', kind: 'arrivals', fetchedAt, arrivals: [arrival({ status })] }, now);
    expect(result.arrivals?.[0]).not.toHaveProperty('minutes');
    expect(formatAssistantTransitRead(result, now).summary).toContain(expected);
  });

  it('preserves source time and refuses stale or timestamp-free countdowns', () => {
    const result = compactTransitResult({ status: 'ready', kind: 'arrivals', fetchedAt, arrivals: [
      arrival({ updatedAt: new Date(now - 120_000).toISOString() }), arrival({ route: '368', updatedAt: null }),
    ] }, now);
    expect(result.fetchedAt).toBe(fetchedAt);
    expect(result.arrivals?.every(row => row.minutes === undefined)).toBe(true);
    expect(formatAssistantTransitRead(result, now)).toMatchObject({ status: 'partial', summary: expect.stringContaining('資料待更新') });
    const stale = compactTransitResult({ status: 'ready', kind: 'arrivals', stale: true, fetchedAt, arrivals: [arrival()] }, now);
    expect(stale).toMatchObject({ stale: true });
    expect(stale.arrivals?.[0]).not.toHaveProperty('minutes');
  });

  it('preserves destination routes and transfer details within the model budget', () => {
    const result = compactTransitResult({ status: 'ready', kind: 'direct', fetchedAt,
      origin: { lat: 24.225, lon: 120.577 }, destination: { query: '臺中車站', label: '臺中車站' },
      trips: Array.from({ length: 12 }, () => ({ route: '301', boardStopName: '靜宜大學', alightStopName: '臺中車站', walkMinutes: 3, arrival: arrival() })),
      transfers: [{ boardStopName: '靜宜大學', firstRoute: '301', transferStopName: '臺中車站', secondRoute: '100', alightStopName: '目標站', transferWalkMinutes: 4, totalMinutes: 60, arrival: arrival() }],
    }, now);
    expect(bytes(result)).toBeLessThanOrEqual(TRANSIT_COMPACT_MAX_BYTES);
    expect(result).toMatchObject({ destination: { label: '臺中車站' }, limited: true });
    expect(result.trips?.length).toBeGreaterThan(0);
    expect(result.transfers?.[0]).toMatchObject({ firstRoute: '301', secondRoute: '100' });
    const answer = formatAssistantTransitRead(result, now).summary;
    expect(answer).toContain('臺中車站下車');
    expect(answer).toContain('轉 100');
    expect(JSON.stringify(result)).not.toMatch(/"lat"|"lon"|googleMapsUrl/);
  });

  it('queries multiple observed campus stops and retains a successful result after one failure', async () => {
    const stops = [{ id: 'stop-a', city: 'Tainan', name: '校門南側' }, { id: 'stop-b', city: 'Tainan', name: '校門北側' }];
    const transit = vi.fn(async (args: Obj) => {
      if (args.action === 'campus') return { status: 'ready', kind: 'stops', fetchedAt, stops };
      if (args.stopId === 'stop-b') throw new Error('Source down');
      return { status: 'ready', kind: 'arrivals', fetchedAt, arrivals: [arrival({ stopName: undefined })] };
    });
    const read = createAssistantTransitReader({ transit }, 'ncku', now);
    const result = await readAssistantTransit({ action: 'campus' }, args => read(args, '查公車'), now);
    expect(transit).toHaveBeenCalledTimes(3);
    expect(result).toMatchObject({ status: 'ready', kind: 'arrivals', limited: true });
    expect(result.arrivals?.[0]).toMatchObject({ stopName: '校門南側', minutes: 8 });
    expect(formatAssistantTransitRead(result, now).status).toBe('partial');
  });

  it('propagates cancellation during a multi-stop read instead of publishing partial data after stop', async () => {
    const controller = new AbortController();
    const transit = vi.fn(async (args: Obj) => {
      if (args.action === 'campus') return { status: 'ready', kind: 'stops', fetchedAt,
        stops: [{ id: 'stop-a', city: 'Tainan', name: '校門南側' }] };
      controller.abort();
      controller.signal.throwIfAborted();
      return { status: 'ready', kind: 'arrivals', fetchedAt, arrivals: [arrival()] };
    });
    const read = createAssistantTransitReader({ transit }, 'ncku', now);
    await expect(readAssistantTransit({ action: 'campus' }, args => read(args, '查公車'), now, false, controller.signal))
      .rejects.toMatchObject({ name: 'AbortError' });
  });
});
