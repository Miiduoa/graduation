import { describe, expect, it } from 'vitest';
import { routeBetweenCampusEntrances, isCampusWalkingPairCurrent } from './campusWalkingPair';
import type { CampusEntranceReview } from './campusWalkingEntrance';
import type { CampusWalkingSegmentAudit } from './campusWalkingAudit';
import { parseCampusWalkingOsmCandidates } from './campusWalkingOsm';

// Synthetic geometry and evidence only; not a real school or real entrances.
const bounds = { south: 10, north: 10.01, west: 20, east: 20.01 };
const now = Date.parse('2026-11-24T08:01:00Z');
const revision = { version: 1, timestamp: '2026-11-20T00:00:00Z' };
const a = { id: 1, lat: 10.001, lng: 20.001, version: 1 };
const b = { id: 2, lat: 10.001, lng: 20.002, version: 1 };
const origin = { id: 'a', name: 'Fixture A', category: '教學大樓', lat: 10.002, lng: 20.001 };
const destination = { id: 'b', name: 'Fixture B', category: '教學大樓', lat: 10.002, lng: 20.003, floor: '2' };
const candidates = parseCampusWalkingOsmCandidates({
  osm3s: { timestamp_osm_base: '2026-11-24T08:00:00Z' },
  elements: [
    { ...a, lon: a.lng, type: 'node', tags: { entrance: 'main' }, ...revision },
    { ...b, lon: b.lng, type: 'node', tags: { entrance: 'main' }, ...revision },
    { id: 101, type: 'way', nodes: [1, 2], tags: { highway: 'footway' }, ...revision },
  ],
}, 'fixture', bounds, now)!;
const start: CampusEntranceReview = { schoolId: 'fixture', destination: origin, entrance: a,
  reviewedAt: '2026-11-23T08:00:00Z', validUntil: '2026-11-24T12:00:00Z', evidenceUrl: 'https://example.invalid/a' };
const end: CampusEntranceReview = { ...start, destination, entrance: b,
  validUntil: '2026-11-25T00:00:00Z', evidenceUrl: 'https://example.invalid/b' };
const segment: CampusWalkingSegmentAudit = { schoolId: 'fixture', osmWayId: 101, wayVersion: 1,
  from: a, to: b, direction: 'forward', reviewedAt: start.reviewedAt,
  validUntil: '2026-12-01T00:00:00Z', evidenceUrl: 'https://example.invalid/segment' };
const plan = (reviews = [start, end], audits = [segment], time = now) =>
  routeBetweenCampusEntrances(candidates, 'fixture', bounds, origin, destination, reviews, audits, time);

describe('reviewed entrance-to-entrance route', () => {
  it('uses both reviewed entrances and earliest expiry, not POI centroids', () => {
    const result = plan();
    expect(result.status).toBe('ready');
    if (result.status !== 'ready') throw new Error('missing route');
    expect(result.route.nodes.map(n => n.id)).toEqual([1, 2]);
    expect(result.route.nodes[0]).toMatchObject({ lat: a.lat, lng: a.lng });
    expect(result.route.nodes[1]).toMatchObject({ lat: b.lat, lng: b.lng });
    expect(result.route.reviewExpiresAtMs).toBe(Date.parse(start.validUntil));
    expect(result.originEvidenceUrl).toBe(start.evidenceUrl);
    expect(result.destinationEvidenceUrl).toBe(end.evidenceUrl);
  });
  it('rejects missing, foreign, duplicate and expired origin reviews', () => {
    for (const reviews of [[end], [{ ...start, schoolId: 'foreign' }, end], [start, start, end]]) {
      expect(plan(reviews).status).toBe('unverified-origin');
    }
    expect(plan([start, end], [segment], Date.parse(start.validUntil)).status).toBe('unverified-origin');
  });
  it('rejects missing or duplicate destination reviews', () => {
    expect(plan([start]).status).toBe('unverified-destination');
    expect(plan([start, end, end]).status).toBe('unverified-destination');
  });
  it('rejects an unaudited or reverse-only segment', () => {
    expect(plan([start, end], []).status).toBe('route-unavailable');
    expect(plan([start, end], [{ ...segment, direction: 'reverse' }]).status).toBe('route-unavailable');
  });
  it('does not claim an indoor connection when both POIs share an entrance', () => {
    expect(plan([start, { ...end, entrance: a }]).status).toBe('route-unavailable');
  });
  it('does not reuse a review after origin coordinates change', () => {
    expect(routeBetweenCampusEntrances(candidates, 'fixture', bounds, { ...origin, lat: 10.004 },
      destination, [start, end], [segment], now).status).toBe('unverified-origin');
  });
});

describe('reviewed entrance route resume', () => {
  const current = (previous: ReturnType<typeof plan>, reviews = [start, end], audits = [segment], time = now) =>
    isCampusWalkingPairCurrent(previous, candidates, 'fixture', bounds, origin, destination, reviews, audits, time);
  it('accepts an unchanged route after serialization', () => {
    expect(current(JSON.parse(JSON.stringify(plan())))).toBe(true);
  });
  it('rejects withdrawn or changed reviews even with the same OSM timestamp', () => {
    const previous = plan();
    expect(current(previous, [end])).toBe(false);
    expect(current(previous, [start, { ...end, evidenceUrl: 'https://example.invalid/updated' }])).toBe(false);
    expect(current(previous, [start, end], [])).toBe(false);
    expect(current(previous, [start, end], [segment], Date.parse(start.validUntil))).toBe(false);
  });
  it('rejects changed room identity, geometry and malformed cached arrays', () => {
    const previous = plan();
    if (previous.status !== 'ready') throw new Error('missing route');
    expect(current({ ...previous, destination: { ...previous.destination, floor: '3' } })).toBe(false);
    expect(current({ ...previous, route: { ...previous.route, nodes: [{ ...previous.route.nodes[0], lat: 10.009 }, ...previous.route.nodes.slice(1)] } })).toBe(false);
    expect(current({ ...previous, route: { ...previous.route, nodes: Array(previous.route.nodes.length) } })).toBe(false);
    expect(current({ ...previous, route: { ...previous.route, osmWayIds: [] } })).toBe(false);
  });
});

// These multi-edge cases were previously validated in the standalone Node
// harness. Keep them in the same Vitest suite so ordinary Web CI runs them.
describe('reviewed walking network with competing paths', () => {
  const c = { id: 3, lat: 10.003, lng: 20.003, version: 1 };
  const junction = { id: 2, lat: 10.003, lng: 20.001, version: 1 };
  const startPlace = { id: 'a', name: 'Fixture A', category: '教學大樓', lat: 10.0015, lng: 20.001 };
  const endPlace = { id: 'c', name: 'Fixture C', category: '教學大樓', lat: 10.0035, lng: 20.003 };
  const review = { schoolId: 'fixture', reviewedAt: '2026-11-23T08:00:00Z',
    validUntil: '2026-11-25T00:00:00Z', evidenceUrl: 'https://example.invalid/entrance' };
  const reviews: CampusEntranceReview[] = [
    { ...review, destination: startPlace, entrance: a },
    { ...review, destination: endPlace, entrance: c },
  ];
  const node = (n: typeof a, tags: Record<string, string>) => ({ ...n, lon: n.lng, type: 'node', tags, ...revision });
  const way = (id: number, nodes: number[], tags: Record<string, string>) =>
    ({ id, type: 'way', nodes, tags: { highway: 'footway', ...tags }, ...revision });
  const payload = (shortcutTags: Record<string, string> = {}, pathTags: Record<string, string> = {},
    startTags: Record<string, string> = {}, endTags: Record<string, string> = {}) => ({
    osm3s: { timestamp_osm_base: '2026-11-24T08:00:00Z' },
    elements: [node(a, { entrance: 'main', ...startTags }), node(junction, {}),
      node(c, { entrance: 'main', ...endTags }), way(101, [1, 2, 3], pathTags), way(102, [1, 3], shortcutTags)],
  });
  const audit = (osmWayId: number, from: typeof a, to: typeof a): CampusWalkingSegmentAudit =>
    ({ ...review, osmWayId, wayVersion: 1, from, to, direction: 'both' });
  const pathAudits = [audit(101, a, junction), audit(101, junction, c)];
  const shortcut = audit(102, a, c);
  const parse = (input = payload(), school = 'fixture') => {
    const result = parseCampusWalkingOsmCandidates(input, school, bounds, now);
    if (!result) throw new Error('fixture graph missing');
    return result;
  };
  const run = (graph: ReturnType<typeof parse>, audits = pathAudits, rs = reviews, time = now) =>
    routeBetweenCampusEntrances(graph, 'fixture', bounds, startPlace, endPlace, rs, audits, time);
  const ready = (r: ReturnType<typeof run>) => {
    if (r.status !== 'ready') throw new Error(`expected verified route, got ${r.status}`);
    return r;
  };
  const current = (previous: ReturnType<typeof run>, graph: ReturnType<typeof parse>,
    rs = reviews, audits = pathAudits, time = now) =>
    isCampusWalkingPairCurrent(previous, graph, 'fixture', bounds, startPlace, endPlace, rs, audits, time);

  it('ignores an unaudited shortcut and retains reviewed geometry and OSM way IDs', () => {
    const r = ready(run(parse()));
    expect(r.route.nodes.map(n => n.id)).toEqual([1, 2, 3]);
    expect(r.route.osmWayIds).toEqual([101, 101]);
    expect(r.route.distanceMeters > 400).toBe(true);
    expect(r.route.attribution).toBe('https://www.openstreetmap.org/copyright');
  });
  it('does not promote a mapped private shortcut even with an open audit', () => {
    const r = ready(run(parse(payload({ access: 'private' })), [...pathAudits, shortcut]));
    expect(r.route.nodes.map(n => n.id)).toEqual([1, 2, 3]);
  });
  it('selects the shortest path when both alternatives are audited', () => {
    const r = ready(run(parse(), [...pathAudits, shortcut]));
    expect(r.route.nodes.map(n => n.id)).toEqual([1, 3]);
  });
  it('rejects withdrawn and foreign-school segment audits without a straight-line fallback', () => {
    const graph = parse();
    expect(run(graph, [pathAudits[0]]).status).toBe('route-unavailable');
    expect(run(graph, [pathAudits[0], { ...pathAudits[1], schoolId: 'foreign' }]).status).toBe('route-unavailable');
  });
  it('rejects resuming a replaced shorter route or an expired OSM snapshot', () => {
    const graph = parse();
    const r = ready(run(graph));
    expect(current(r, graph, reviews, [...pathAudits, shortcut])).toBe(false);
    expect(current(r, graph, reviews, pathAudits, now + 3 * 86400000)).toBe(false);
  });
  it('does not reuse a route in another school', () => {
    expect(run(parse(payload(), 'foreign')).status).toBe('unverified-origin');
  });
  it('allows forward-only audited travel but refuses reverse traversal', () => {
    const graph = parse(payload({}, { 'oneway:foot': 'yes' }));
    const oneWay = pathAudits.map(x => ({ ...x, direction: 'forward' as const }));
    expect(run(graph, oneWay).status).toBe('ready');
    expect(routeBetweenCampusEntrances(graph, 'fixture', bounds, endPlace, startPlace,
      reviews, oneWay, now).status).toBe('route-unavailable');
  });
  it('does not widen a mapped one-way restriction with a bidirectional audit', () => {
    expect(run(parse(payload({}, { 'oneway:foot': 'yes' }))).status).toBe('route-unavailable');
  });
  it('does not promote a seasonal shortcut even with an open audit', () => {
    for (const seasonal of ['yes', 'summer', 'winter', 'wet_season', '']) {
      const graph = parse(payload({ seasonal }));
      expect(graph.graph.edges.find(edge => edge.osmWayId === 102)?.access).toBe('restricted');
      const r = ready(run(graph, [...pathAudits, shortcut]));
      expect(r.route.nodes.map(n => n.id)).toEqual([1, 2, 3]);
    }
  });
  it('does not use a seasonally available endpoint', () => {
    expect(run(parse(payload({}, {}, { seasonal: 'yes' }))).status).not.toBe('ready');
    expect(run(parse(payload({}, {}, {}, { seasonal: 'wet_season' }))).status).not.toBe('ready');
  });
  it('does not treat explicit non-seasonal tags as a restriction', () => {
    for (const seasonal of ['no', 'false', '0']) {
      const r = ready(run(parse(payload({ seasonal })), [...pathAudits, shortcut]));
      expect(r.route.nodes.map(n => n.id)).toEqual([1, 3]);
    }
  });
  it('does not use a locked origin doorway', () => {
    expect(run(parse(payload({}, {}, { locked: 'yes' }))).status === 'ready').toBe(false);
  });
  it('does not claim all-hours access for a time-conditional destination entrance', () => {
    expect(run(parse(payload({}, {}, {}, { opening_hours: 'Mo-Fr 08:00-17:00' }))).status === 'ready').toBe(false);
  });
  it('caps the route at origin review expiry and rejects resuming at the exact expiry', () => {
    const validUntil = '2026-11-24T08:02:00Z';
    const rs = [{ ...reviews[0], validUntil }, reviews[1]];
    const graph = parse();
    const r = ready(run(graph, pathAudits, rs));
    expect(r.route.reviewExpiresAtMs).toBe(Date.parse(validUntil));
    expect(current(r, graph, rs, pathAudits, Date.parse(validUntil) - 1)).toBe(true);
    expect(current(r, graph, rs, pathAudits, Date.parse(validUntil))).toBe(false);
  });
  it('invalidates a cached route if a traversed segment expires sooner', () => {
    const graph = parse();
    const r = ready(run(graph));
    const revised = [pathAudits[0], { ...pathAudits[1], validUntil: '2026-11-24T08:02:00Z' }];
    expect(run(graph, revised).status).toBe('ready');
    expect(current(r, graph, reviews, revised)).toBe(false);
  });
  it('rejects conflicting duplicate destination entrance reviews', () => {
    expect(run(parse(), pathAudits, [...reviews, { ...reviews[1], entrance: junction }]).status).toBe('unverified-destination');
  });
  it('rejects a cached route with substituted OSM attribution', () => {
    const graph = parse();
    const r = ready(run(graph));
    const corrupted = { ...r, route: { ...r.route,
      attribution: 'https://example.invalid/attribution' as typeof r.route.attribution } };
    expect(current(corrupted, graph)).toBe(false);
  });
});


describe('route display deadline', () => {
  const deadline = Date.parse('2026-11-26T08:00:00Z');
  const longReviews = [start, end].map(r => ({ ...r, validUntil: '2026-11-28T00:00:00Z' }));
  const longAudits = [{ ...segment, validUntil: '2026-11-28T00:00:00Z' }];
  it('exposes the OSM deadline even when every access review lasts longer', () => {
    const r = plan(longReviews, longAudits);
    if (r.status !== 'ready') throw new Error('missing route');
    expect((r as typeof r & { validUntilMs?: number }).validUntilMs).toBe(deadline);
  });
  it('rejects route display exactly at the conservative OSM deadline', () => {
    const r = plan(longReviews, longAudits);
    const check = (time: number) => isCampusWalkingPairCurrent(r, candidates, 'fixture', bounds,
      origin, destination, longReviews, longAudits, time);
    expect(check(deadline - 1)).toBe(true);
    expect(check(deadline)).toBe(false);
  });
  it('uses the earliest access review when it ends before OSM freshness', () => {
    const r = plan();
    if (r.status !== 'ready') throw new Error('missing route');
    expect((r as typeof r & { validUntilMs?: number }).validUntilMs).toBe(Date.parse(start.validUntil));
  });
  it('rejects a cached result with a substituted or missing display deadline', () => {
    const r = plan(longReviews, longAudits);
    if (r.status !== 'ready') throw new Error('missing route');
    const check = (previous: typeof r) => isCampusWalkingPairCurrent(previous, candidates, 'fixture', bounds,
      origin, destination, longReviews, longAudits, now);
    expect(check({ ...r, validUntilMs: deadline + 1 } as typeof r)).toBe(false);
    const { validUntilMs: omitted, ...legacy } = r as typeof r & { validUntilMs?: number };
    expect(check(legacy as typeof r)).toBe(false);
  });
});
