import { describe, expect, it } from 'vitest';
import { isCampusEntranceRouteCurrent, routeToCampusEntrance, type CampusEntranceReview } from './campusWalkingEntrance';
import type { CampusWalkingSegmentAudit } from './campusWalkingAudit';
import { isCampusWalkingRouteCurrent } from './campusWalkingGraph';
import { parseCampusWalkingOsmCandidates } from './campusWalkingOsm';

// Synthetic geometry, IDs, reviews and evidence; not a real campus.
const bounds = { south: 10, north: 10.01, west: 20, east: 20.01 };
const now = Date.parse('2026-11-24T08:01:00Z');
const revision = { version: 1, timestamp: '2026-11-20T00:00:00Z' };
const origin = { id: 1, lat: 10.001, lng: 20.001, version: 1 };
const entrance = { id: 2, lat: 10.001, lng: 20.002, version: 1 };
const destination = { id: 'fixture-building', name: 'Fixture building', category: '教學大樓',
  lat: 10.002, lng: 20.003, building: 'Fixture', floor: '2' };
const candidates = (tags: Record<string, string> = { entrance: 'main' },
  wayTags: Record<string, string> = {}, originTags: Record<string, string> = {}) =>
  parseCampusWalkingOsmCandidates({
    osm3s: { timestamp_osm_base: '2026-11-24T08:00:00Z' },
    elements: [
      { ...origin, lon: origin.lng, type: 'node', tags: originTags, ...revision },
      { ...entrance, lon: entrance.lng, type: 'node', tags, ...revision },
      { id: 101, type: 'way', nodes: [1, 2], tags: { highway: 'footway', ...wayTags }, ...revision },
    ],
  }, 'fixture', bounds, now)!;
const review: CampusEntranceReview = { schoolId: 'fixture', destination, entrance,
  reviewedAt: '2026-11-23T08:00:00Z', validUntil: '2026-11-25T00:00:00Z',
  evidenceUrl: 'https://example.invalid/entrance' };
const segment: CampusWalkingSegmentAudit = { schoolId: 'fixture', osmWayId: 101, wayVersion: 1,
  from: origin, to: entrance, direction: 'both', reviewedAt: review.reviewedAt,
  validUntil: '2026-12-01T00:00:00Z', evidenceUrl: 'https://example.invalid/segment' };
const plan = (reviews: CampusEntranceReview[] = [review], audits = [segment]) =>
  routeToCampusEntrance(candidates(), 'fixture', bounds, 1, destination, reviews, audits, now);

describe('reviewed outdoor entrance route handoff', () => {
  it('ends at the reviewed entrance rather than the marker or indoor floor', () => {
    const result = plan();
    expect(result.status).toBe('ready');
    if (result.status !== 'ready') throw new Error('missing route');
    expect(result.route.nodes.map(node => node.id)).toEqual([1, 2]);
    expect(result.route.nodes[1]).toMatchObject({ lat: entrance.lat, lng: entrance.lng });
    expect(result.route.attribution).toBe('https://www.openstreetmap.org/copyright');
    expect(result.entranceEvidenceUrl).toBe(review.evidenceUrl);
    const expiry = Date.parse(review.validUntil);
    expect(result.route.reviewExpiresAtMs).toBe(expiry);
    expect(isCampusWalkingRouteCurrent(result.route, 'fixture', expiry - 1)).toBe(true);
    expect(isCampusWalkingRouteCurrent(result.route, 'fixture', expiry)).toBe(false);
  });

  it('invalidates a cached entrance route when the current navigation context changes', () => {
    const selected = { ...destination };
    const data = candidates();
    const result = routeToCampusEntrance(data, 'fixture', bounds, 1, selected, [review], [segment], now);
    expect(result.status).toBe('ready');
    const current = (place = destination, school = 'fixture', start = 1, snapshot = data.osmBaseAt,
      time = now) => isCampusEntranceRouteCurrent(result, { ...data, osmBaseAt: snapshot },
      school, bounds, start, place, [review], [segment], time);
    expect(current()).toBe(true);
    for (const changed of [
      { ...destination, id: 'other' }, { ...destination, name: 'Other' },
      { ...destination, category: 'Other' }, { ...destination, lat: 10.003 },
      { ...destination, lng: 20.004 }, { ...destination, building: 'Other' },
      { ...destination, floor: '3' },
    ]) expect(current(changed)).toBe(false);
    expect(current(destination, 'other')).toBe(false);
    expect(current(destination, 'fixture', 2)).toBe(false);
    expect(current(destination, 'fixture', 1, '2026-11-24T08:00:30Z')).toBe(false);
    expect(current(destination, 'fixture', 1, data.osmBaseAt, Date.parse(review.validUntil))).toBe(false);
    selected.floor = '3';
    expect(current(selected)).toBe(false);
    expect(current()).toBe(true);
    expect(isCampusEntranceRouteCurrent(plan([]), data, 'fixture', bounds, 1, destination, [review], [segment], now)).toBe(false);
    expect(isCampusEntranceRouteCurrent(plan([review], []), data, 'fixture', bounds, 1, destination, [review], [segment], now)).toBe(false);
  });

  it('rejects malformed cached handoffs without interrupting recovery', () => {
    const data = candidates();
    const result = plan();
    if (result.status !== 'ready') throw new Error('missing route');
    const invalid: unknown[] = [
      null, {}, { status: 'ready' }, { ...result, route: null },
      { ...result, route: { ...result.route, nodes: null } },
      { ...result, route: { ...result.route, nodes: undefined } },
      { ...result, route: { ...result.route, nodes: [null] } },
      { ...result, route: { ...result.route, osmWayIds: null } },
      { ...result, destination: null },
      { ...result, destination: undefined },
      { ...result, destination: 'fixture-building' },
      { ...result, entranceEvidenceUrl: 'https://example.invalid/changed' },
    ];
    const current = (cached: unknown) => isCampusEntranceRouteCurrent(
      cached as typeof result, data, 'fixture', bounds, 1, destination, [review], [segment], now);
    for (const cached of invalid) expect(current(cached)).toBe(false);
    expect(current(JSON.parse(JSON.stringify(result)))).toBe(true);
    expect(current(result)).toBe(true);
  });


  it('fails closed for malformed current source and navigation context, then recovers', () => {
    const data = candidates();
    const result = plan();
    expect(result.status).toBe('ready');
    const unavailable = (...args: Parameters<typeof routeToCampusEntrance>) => {
      expect(routeToCampusEntrance(...args).status).toBe('unverified-entrance');
      expect(isCampusEntranceRouteCurrent(result, ...args)).toBe(false);
    };
    const malformedSources: unknown[] = [
      null, undefined, {}, { ...data, graph: null }, { ...data, graph: [] },
      { ...data, nodes: [null, ...data.nodes] },
      { ...data, nodes: [undefined, ...data.nodes] },
      { ...data, nodes: [[], ...data.nodes] },
      { ...data, nodes: Object.assign(new Array<unknown>(3), { 1: data.nodes[0], 2: data.nodes[1] }) },
    ];
    for (const value of malformedSources) {
      unavailable(value as typeof data, 'fixture', bounds, 1, destination, [review], [segment], now);
    }
    for (const value of [null, undefined, []] as unknown[]) {
      unavailable(data, 'fixture', value as typeof bounds, 1, destination, [review], [segment], now);
      unavailable(data, 'fixture', bounds, 1, value as typeof destination, [review], [segment], now);
    }
    const malformedDestination = { ...destination, category: 1 } as unknown as typeof destination;
    unavailable(data, 'fixture', bounds, 1, malformedDestination,
      [{ ...review, destination: malformedDestination }], [segment], now);
    expect(plan().status).toBe('ready');
    expect(isCampusEntranceRouteCurrent(result, data, 'fixture', bounds, 1, destination,
      [review], [segment], now)).toBe(true);
  });

  it('invalidates previously ready routes when trusted reviews change without an OSM update', () => {
    const data = candidates();
    const result = plan();
    expect(result.status).toBe('ready');
    const current = (reviews = [review], audits = [segment], source = data) =>
      isCampusEntranceRouteCurrent(result, source, 'fixture', bounds, 1, destination, reviews, audits, now);
    expect(current()).toBe(true);
    expect(current([{ ...review }], [{ ...segment }])).toBe(true);
    expect(current([])).toBe(false);
    expect(current([review], [])).toBe(false);
    expect(current([review, review])).toBe(false);
    expect(current([review], [segment, segment])).toBe(false);
    expect(current([{ ...review, evidenceUrl: 'https://example.invalid/replaced' }])).toBe(false);
    expect(current([{ ...review, validUntil: '2026-11-24T09:00:00Z' }])).toBe(false);
    expect(current([review], [{ ...segment, validUntil: '2026-11-24T09:00:00Z' }])).toBe(false);
    expect(current([review], [{ ...segment, direction: 'reverse' }])).toBe(false);
    expect(current([review], [segment], candidates({ entrance: 'main', locked: 'yes' }))).toBe(false);
  });

  it('distinguishes an unverified entrance from an unavailable network', () => {
    expect(plan([]).status).toBe('unverified-entrance');
    expect(plan([review, review]).status).toBe('unverified-entrance');
    expect(plan([{ ...review, schoolId: 'other' }]).status).toBe('unverified-entrance');
    expect(plan([review, { ...review, schoolId: 'other' }]).status).toBe('ready');
    expect(plan([review], []).status).toBe('route-unavailable');
    expect(routeToCampusEntrance(candidates(), 'fixture', bounds, 99, destination,
      [review], [segment], now).status).toBe('route-unavailable');
  });

  it('does not route to a reviewed entrance for a destination outside the trusted campus extent', () => {
    const data = candidates();
    const resolve = (place: typeof destination, extent = bounds) => routeToCampusEntrance(
      data, 'fixture', extent, 1, place, [{ ...review, destination: place }], [segment], now);
    for (const place of [
      { ...destination, lat: bounds.south - 0.0001 },
      { ...destination, lat: bounds.north + 0.0001 },
      { ...destination, lng: bounds.west - 0.0001 },
      { ...destination, lng: bounds.east + 0.0001 },
    ]) expect(resolve(place).status).toBe('unverified-entrance');
    // Both exact boundary markers are valid; the route still ends at the
    // independently reviewed entrance, not the marker.
    for (const place of [
      { ...destination, lat: bounds.south, lng: bounds.west },
      { ...destination, lat: bounds.north, lng: bounds.east },
      destination,
    ]) {
      const result = resolve(place);
      expect(result.status).toBe('ready');
      if (result.status !== 'ready') throw new Error('missing route');
      expect(result.route.nodes.at(-1)?.id).toBe(entrance.id);
    }
    for (const extent of [
      { ...bounds, north: NaN },
      { ...bounds, south: bounds.north },
      { ...bounds, west: bounds.east },
      { ...bounds, north: 91 },
      { ...bounds, west: -181 },
    ]) expect(resolve(destination, extent).status).toBe('unverified-entrance');
  });


  it('rejects an unset destination marker and malformed display metadata even with a matching entrance review', () => {
    // Synthetic cross-campus bounds deliberately include (0, 0) to ensure
    // the missing-fix sentinel is rejected independently of the extent.
    const extent = { south: -1, north: 11, west: -1, east: 21 };
    const data = candidates();
    const resolve = (place: typeof destination) => routeToCampusEntrance(
      data, 'fixture', extent, 1, place, [{ ...review, destination: place }], [segment], now);
    const malformed: unknown[] = [
      { ...destination, lat: 0, lng: 0 },
      { ...destination, name: ' ' },
      { ...destination, category: ' ' },
      { ...destination, building: 12 },
      { ...destination, floor: null },
    ];
    for (const place of malformed) {
      expect(resolve(place as typeof destination).status).toBe('unverified-entrance');
    }
    // Only the pair (0, 0) is the sentinel. Real equator/meridian coordinates
    // and absent optional metadata must remain usable.
    for (const place of [
      { ...destination, lat: 0 },
      { ...destination, lng: 0 },
      { ...destination, building: undefined, floor: undefined },
      destination,
    ]) {
      // Widen the helper type for legitimately absent optional fields.
      const result = routeToCampusEntrance(
        data, 'fixture', extent, 1, place, [{ ...review, destination: place }], [segment], now);
      expect(result.status).toBe('ready');
      if (result.status !== 'ready') throw new Error('missing route');
      expect(result.route.nodes.at(-1)?.id).toBe(entrance.id);
    }
  });

  it('fails closed for malformed entrance catalogue rows without breaking route recovery', () => {
    const data = candidates();
    const result = plan();
    expect(result.status).toBe('ready');
    const badCatalogues: unknown[] = [
      null,
      {},
      [review, null],
      Object.assign(new Array<unknown>(2), { 0: review }),
      [review, { schoolId: 'fixture' }],
      [review, { schoolId: 'fixture', destination: { id: 2 } }],
      [review, { schoolId: 'fixture', destination: { id: ' fixture-building ' } }],
      [review, { ...review, schoolId: ' fixture ' }],
      [{ ...review, entrance: null }],
      [{ ...review, entrance: '2' }],
    ];
    for (const raw of badCatalogues) {
      const reviews = raw as CampusEntranceReview[];
      expect(routeToCampusEntrance(data, 'fixture', bounds, 1, destination,
        reviews, [segment], now).status).toBe('unverified-entrance');
      expect(isCampusEntranceRouteCurrent(result, data, 'fixture', bounds, 1, destination,
        reviews, [segment], now)).toBe(false);
    }
    const foreign = { schoolId: 'other', destination: null } as unknown as CampusEntranceReview;
    expect(plan([foreign, review]).status).toBe('ready');
    expect(plan().status).toBe('ready');
  });


  it('keeps water crossings and flood-prone segments out of reviewed outdoor entrance routes', () => {
    const restricted: Record<string, string>[] = [
      { ford: 'yes' }, { ford: 'stepping_stones' }, { ford: 'boat' },
      { flood_prone: 'yes' }, { ford: '' }, { flood_prone: 'unknown' },
    ];
    const eligible: Record<string, string>[] = [
      { ford: 'no' }, { flood_prone: 'no' }, { ford: 'false', flood_prone: '0' },
      { bridge: 'yes' }, {},
    ];
    const route = (data: ReturnType<typeof candidates>) =>
      routeToCampusEntrance(data, 'fixture', bounds, 1, destination, [review], [segment], now);
    for (const tags of restricted) {
      for (const data of [candidates({ entrance: 'main', ...tags }), candidates({ entrance: 'main' }, tags)]) {
        expect(data.graph.edges[0].access).toBe('restricted');
        expect(route(data).status).toBe('route-unavailable');
        // Re-evaluate source tags even if a serialized graph lost its restriction.
        const cached = { ...data, graph: { ...data.graph,
          edges: data.graph.edges.map(edge => ({ ...edge, access: 'unknown' as const })) } };
        expect(route(cached).status).toBe('route-unavailable');
      }
    }
    for (const tags of eligible) {
      for (const data of [candidates({ entrance: 'main', ...tags }), candidates({ entrance: 'main' }, tags)]) {
        expect(data.graph.edges[0].access).toBe('unknown');
        expect(route(data).status).toBe('ready');
      }
    }
  });

  it('rejects legacy highway=ford at either endpoint, including cached candidates', () => {
    const restricted: Record<string, string>[] = [{ highway: 'ford' }, { highway: 'ford', ford: 'no' }];
    for (const tags of restricted) {
      for (const data of [candidates({ entrance: 'main', ...tags }), candidates({ entrance: 'main' }, {}, tags)]) {
        expect(data.graph.edges[0].access).toBe('restricted');
        expect(routeToCampusEntrance(data, 'fixture', bounds, 1, destination, [review], [segment], now).status)
          .toBe('route-unavailable');
        const cached = { ...data, graph: { ...data.graph,
          edges: data.graph.edges.map(edge => ({ ...edge, access: 'unknown' as const })) } };
        expect(routeToCampusEntrance(cached, 'fixture', bounds, 1, destination, [review], [segment], now).status)
          .toBe('route-unavailable');
      }
    }
    const eligible: Record<string, string>[] = [{ highway: 'crossing' }, { highway: 'crossing', ford: 'no' }, {}];
    for (const tags of eligible) {
      for (const data of [candidates({ entrance: 'main', ...tags }), candidates({ entrance: 'main' }, {}, tags)]) {
        expect(data.graph.edges[0].access).toBe('unknown');
        expect(routeToCampusEntrance(data, 'fixture', bounds, 1, destination, [review], [segment], now).status)
          .toBe('ready');
      }
    }
  });

  it('requires matching destination identity and a current exact source revision', () => {
    for (const changed of [
      { ...destination, name: 'Other' }, { ...destination, category: 'Other' },
      { ...destination, lat: 10.003 }, { ...destination, lng: 20.004 },
      { ...destination, building: 'Other' }, { ...destination, floor: '3' },
    ]) expect(routeToCampusEntrance(candidates(), 'fixture', bounds, 1, changed,
      [review], [segment], now).status).toBe('unverified-entrance');
    for (const changed of [
      { ...review, entrance: { ...entrance, version: 2 } },
      { ...review, entrance: { ...entrance, lng: 20.004 } },
      { ...review, validUntil: '2026-11-24T08:01:00Z' },
      { ...review, reviewedAt: '2026-11-19T00:00:00Z' },
      { ...review, evidenceUrl: 'http://example.invalid/entrance' },
    ]) expect(plan([changed]).status).toBe('unverified-entrance');
    const invalidTags: Record<string, string>[] = [{}, { entrance: 'exit' }, { entrance: 'service' }, { entrance: 'no' }];
    for (const tags of invalidTags) {
      expect(routeToCampusEntrance(candidates(tags), 'fixture', bounds, 1, destination,
        [review], [segment], now).status).toBe('unverified-entrance');
    }
    expect(routeToCampusEntrance(candidates({ entrance: 'main', locked: 'yes' }), 'fixture',
      bounds, 1, destination, [review], [segment], now).status).toBe('route-unavailable');
  });
});
