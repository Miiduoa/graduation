// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { createTransitService, TRANSIT_STALE_RETENTION_MS, validateTransitQuery } from '../../transit-server';
import { createAssistantTransitReader, formatAssistantTransitRead, parseAssistantTransitArguments } from './transitRead';
import { parseAssistantTransitRequest } from './transitRequest';
import { fixtureAdapter, fixtureBinding, FIXTURE_SECRET } from './fixtures';
import { run, type RunInput } from './runner';

const now = Date.parse('2026-12-15T11:00:00+08:00');
const question = '幫我查353公車多久到';
const sourceRouteUid = 'TXG_Observed_353_Route';
const sourceRow = (stopId: string, stopName: string, route = '353', routeUid = sourceRouteUid) => ({
  StopUID: stopId, StopName: { Zh_tw: stopName }, RouteUID: routeUid, SubRouteUID: routeUid,
  RouteName: { Zh_tw: route }, Direction: 0, StopStatus: 0, EstimateTime: 480,
  SrcUpdateTime: new Date(now).toISOString(),
});

function source(options: { leakRows?: boolean; updatedAt?: string } = {}) {
  let clock = now, rateLimited = false;
  const calls: URL[] = [];
  const rows = [
    sourceRow('TXG_OBS_GATE', '靜宜大學'),
    sourceRow('TXG_OBS_YING', '靜宜大學(英才路)'),
    sourceRow('TXG_OTHER_ROUTE', '靜宜大學', '301', 'TXG301'),
    sourceRow('TXG_OTHER_CAMPUS', '市政府', '353', 'TXG_Outside_353'),
    sourceRow('TXG_SIMILAR_ROUTE', '靜宜大學', '353區', 'TXG_Observed_353_Short'),
  ].map(row => ({ ...row, ...(options.updatedAt ? { SrcUpdateTime: options.updatedAt } : {}) }));
  const fetcher = vi.fn<typeof fetch>(async input => {
    const url = new URL(String(input));
    calls.push(url);
    if (url.pathname.endsWith('/token')) return Response.json({ access_token: 'synthetic-token', expires_in: 3600 });
    if (url.pathname.includes('/EstimatedTimeOfArrival/')) {
      if (rateLimited) return new Response(null, { status: 429, headers: { 'Retry-After': '60' } });
      const filter = url.searchParams.get('$filter') || '';
      const namedRoute = filter.match(/RouteName\/Zh_tw eq '([^']+)'/)?.[1];
      // Model the upstream's existing four-route/lane filter as well as the
      // exact-route query. A 353 campus row cannot appear in the old query.
      return Response.json(namedRoute
        ? options.leakRows ? rows : rows.filter(row => row.RouteName.Zh_tw === namedRoute && row.StopName.Zh_tw.includes('靜宜大學'))
        : rows.filter(row => row.RouteUID === 'TXG301' && row.StopName.Zh_tw.includes('靜宜大學')));
    }
    if (url.pathname.includes('/StopOfRoute/')) {
      const uid = url.searchParams.get('$filter')?.match(/^RouteUID eq '([^']+)'$/)?.[1];
      return Response.json(uid === sourceRouteUid ? [{
        RouteUID: sourceRouteUid, SubRouteUID: sourceRouteUid, RouteName: { Zh_tw: '353' }, Direction: 0,
        Stops: [
          { StopUID: 'TXG_OBS_GATE', StopName: { Zh_tw: '靜宜大學' } },
          { StopUID: 'TXG_OBS_YING', StopName: { Zh_tw: '靜宜大學(英才路)' } },
          { StopUID: 'TXG_OBS_END', StopName: { Zh_tw: '沙鹿車站' } },
        ],
      }] : []);
    }
    throw new Error('Unexpected transit endpoint: ' + url.pathname);
  });
  const execute = createTransitService({
    credentials: () => ({ clientId: 'synthetic-client', clientSecret: 'synthetic-secret' }),
    fetcher, now: () => clock,
  });
  return { execute, calls, now: () => clock,
    advance: (milliseconds: number) => { clock += milliseconds; },
    rateLimit: () => { rateLimited = true; } };
}

async function readRoute(upstream: ReturnType<typeof source>, query = question) {
  const args = parseAssistantTransitRequest(query, 'pu');
  expect(args).not.toBeNull();
  return createAssistantTransitReader({ transit: upstream.execute }, 'pu', upstream.now())(args!, query);
}

describe('assistant route queries through the real transit service', () => {
  it('queries 353 at the ordinary and Yingcai campus stops instead of filtering the four-route dashboard', async () => {
    const upstream = source();
    const result = await readRoute(upstream);
    expect(result.arrivals?.map(row => [row.route, row.stopName, row.minutes])).toEqual([
      ['353', '靜宜大學', 8], ['353', '靜宜大學(英才路)', 8],
    ]);
    const eta = upstream.calls.find(url => url.pathname.includes('/EstimatedTimeOfArrival/'))!;
    expect(eta.searchParams.get('$filter')).toBe("contains(StopName/Zh_tw,'靜宜大學') and RouteName/Zh_tw eq '353'");
    const routeQueries = upstream.calls.filter(url => url.pathname.includes('/StopOfRoute/'));
    expect(routeQueries.map(url => url.searchParams.get('$filter'))).toEqual(["RouteUID eq '" + sourceRouteUid + "'"]);
    expect(result.arrivals?.every(row => row.destination === '沙鹿火車站')).toBe(true);
    expect(JSON.stringify(upstream.calls.map(url => url.href))).not.toContain('TXG353');
  });

  it('answers the original 353 sentence through the real runner without a model', async () => {
    const upstream = source(), fixture = fixtureAdapter();
    fixture.adapter.transit = upstream.execute;
    const model = vi.fn<RunInput['model']>().mockRejectedValue(new Error('A public route read does not need a model'));
    const result = await run({ question, binding: { ...fixtureBinding, schoolId: 'pu' },
      adapter: fixture.adapter, history: [], secret: FIXTURE_SECRET, now, model,
      writes: false, signal: new AbortController().signal, log: () => {} });
    expect(result).toMatchObject({ dataRead: true, modelCalls: 0, cards: [] });
    expect(result.answer).toContain('353');
    expect(result.answer).toContain('靜宜大學(英才路)');
    expect(result.answer).toContain('約 8 分鐘');
    expect(result.answer).not.toContain('沒有回傳');
    expect(model).not.toHaveBeenCalled();
  });

  it('keeps named-route cache entries separate from the campus dashboard and reuses identical requests', async () => {
    const upstream = source();
    expect((await readRoute(upstream, '公車多久到')).arrivals?.map(row => row.route)).toEqual(['301']);
    expect((await readRoute(upstream)).arrivals?.map(row => row.route)).toEqual(['353', '353']);
    await readRoute(upstream);
    const requests = upstream.calls.filter(url => url.pathname.includes('/EstimatedTimeOfArrival/'));
    expect(requests).toHaveLength(2);
    expect(requests[0].searchParams.get('$filter')).toContain("RouteUID eq 'TXG301'");
    expect(requests[1].searchParams.get('$filter')).toContain("RouteName/Zh_tw eq '353'");
  });

  it('discards other routes and non-campus rows before following any source RouteUID', async () => {
    const upstream = source({ leakRows: true });
    const result = await upstream.execute({ action: 'campus-next', schoolId: 'pu', route: '353' });
    if (result.status !== 'ready' || result.kind !== 'arrivals') throw new Error('Expected arrivals');
    expect(result.arrivals.map(row => [row.route, row.stopName])).toEqual([
      ['353', '靜宜大學'], ['353', '靜宜大學(英才路)'],
    ]);
    expect(upstream.calls.filter(url => url.pathname.includes('/StopOfRoute/'))
      .map(url => url.searchParams.get('$filter'))).toEqual(["RouteUID eq '" + sourceRouteUid + "'"]);
  });

  it('keeps source times and suppresses countdowns for retained route data after a 429', async () => {
    const upstream = source();
    const first = await readRoute(upstream);
    expect(first.arrivals?.[0].minutes).toBe(8);
    upstream.advance(20_000);
    upstream.rateLimit();
    const retained = await readRoute(upstream);
    expect(retained).toMatchObject({ status: 'ready', stale: true, fetchedAt: first.fetchedAt });
    expect(retained.arrivals?.every(row => row.minutes === undefined)).toBe(true);
    expect(formatAssistantTransitRead(retained, upstream.now())).toMatchObject({
      status: 'partial', summary: expect.stringContaining('來源資料待更新'),
    });
    upstream.advance(TRANSIT_STALE_RETENTION_MS + 1);
    expect(await readRoute(upstream)).toMatchObject({ status: 'unavailable', reason: 'rate-limited' });
  });

  it('does not turn a new route HTTP response into a new vehicle timestamp', async () => {
    const stamp = new Date(now - 120_000).toISOString(), upstream = source({ updatedAt: stamp });
    const result = await readRoute(upstream);
    expect(result.arrivals?.every(row => row.updatedAt === stamp && row.minutes === undefined)).toBe(true);
    expect(formatAssistantTransitRead(result, now)).toMatchObject({
      status: 'partial', summary: expect.stringContaining('資料待更新'),
    });
  });

  it('reports an empty exact-route response without inventing other route arrivals', async () => {
    const upstream = source();
    const result = await readRoute(upstream, '幫我查9999公車多久到');
    expect(result).toMatchObject({ status: 'ready', arrivals: [], queryRoute: '9999' });
    expect(formatAssistantTransitRead(result, now).summary).toContain('沒有回傳9999 路公車的到站資料');
    expect(upstream.calls.filter(url => url.pathname.includes('/StopOfRoute/'))).toEqual([]);
  });

  it.each(["353' or true", '353)&$top=999', '353/../../Taipei', '353\n', '', 'TXG_353', '1'.repeat(25)])(
    'rejects non-route input %j before making an upstream request', async route => {
      const upstream = source();
      expect(() => validateTransitQuery({ action: 'campus-next', schoolId: 'pu', route })).toThrow();
      expect(() => parseAssistantTransitArguments({ action: 'campus-next', route })).toThrow();
      expect(await upstream.execute({ action: 'campus-next', schoolId: 'pu', route }))
        .toEqual({ status: 'unavailable', reason: 'invalid-query' });
      expect(upstream.calls).toEqual([]);
    },
  );

  it.each(['353', '310區2', '306繞', '307副', '綠1', 'F1'])(
    'preserves the exact route or branch %s in the complete user request', route => {
      expect(parseAssistantTransitRequest('幫我查' + route + '公車多久到', 'pu'))
        .toEqual({ action: 'campus-next', route });
      expect(validateTransitQuery({ action: 'campus-next', schoolId: 'pu', route }))
        .toEqual({ action: 'campus-next', schoolId: 'pu', route });
    },
  );

  it.each([
    ['35', question], ['353', '幫我查1353公車多久到'], ['353', '幫我查353區公車多久到'],
    ['301', question], ['353', '公車多久到'],
  ])('rejects a model route %s that differs from the user request %s', async (route, query) => {
    const upstream = source();
    const read = createAssistantTransitReader({ transit: upstream.execute }, 'pu', now);
    await expect(read({ action: 'campus-next', route }, query)).rejects.toMatchObject({ code: 'TRANSIT_ROUTE_REQUIRED' });
    expect(upstream.calls).toEqual([]);
  });

  it.each([
    ['353', '我要搭353區公車回家，它幾分鐘會到？'],
    ['310', '我想搭310區2公車回家，這班多久會到？'],
    ['310區', '我想搭310區2公車回家，這班多久會到？'],
    ['35', '我要搭353公車回家，它幾分鐘會到？'],
    ['353', '幫我比較353區和310區2公車，哪台先到？'],
    ['353', '我要搭３５３區公車回家，它幾分鐘會到？'],
  ])('does not shorten the model route %s in the free-form question %s', async (route, query) => {
    expect(parseAssistantTransitRequest(query, 'pu')).toBeNull();
    const upstream = source(), read = createAssistantTransitReader({ transit: upstream.execute }, 'pu', now);
    await expect(read({ action: 'campus-next', route }, query)).rejects.toMatchObject({ code: 'TRANSIT_ROUTE_REQUIRED' });
    expect(upstream.calls).toEqual([]);
  });

  it.each([
    ['353區', '我要搭353區公車回家，它幾分鐘會到？'],
    ['310區2', '我想搭310區2公車回家，這班多久會到？'],
    ['353', '我要搭353公車回家，它幾分鐘會到？'],
    ['353區', '幫我比較353區和310區2公車，哪台先到？'],
    ['310區2', '幫我比較353區和310區2公車，哪台先到？'],
  ])('keeps the complete mentioned model route %s in the free-form question %s', async (route, query) => {
    expect(parseAssistantTransitRequest(query, 'pu')).toBeNull();
    const upstream = source(), read = createAssistantTransitReader({ transit: upstream.execute }, 'pu', now);
    expect(await read({ action: 'campus-next', route }, query)).toMatchObject({ status: 'ready', queryRoute: route });
    const filter = upstream.calls.find(url => url.pathname.includes('/EstimatedTimeOfArrival/'))?.searchParams.get('$filter');
    expect(filter).toBe("contains(StopName/Zh_tw,'靜宜大學') and RouteName/Zh_tw eq '" + route + "'");
  });

  it('does not let a route query bypass the observed StopUID guard', async () => {
    const upstream = source(), read = createAssistantTransitReader({ transit: upstream.execute }, 'pu', now);
    await read({ action: 'campus-next', route: '353' }, question);
    const count = upstream.calls.length;
    await expect(read({ action: 'arrivals', city: 'Taichung', stopId: 'TXG_OBS_GATE', route: '353' }, question))
      .rejects.toMatchObject({ code: 'TRANSIT_STOP_NOT_OBSERVED' });
    expect(upstream.calls).toHaveLength(count);
  });
});
