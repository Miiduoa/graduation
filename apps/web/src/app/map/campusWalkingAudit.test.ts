import { describe, expect, it } from 'vitest';
import { applyCampusWalkingSegmentAudits, type CampusWalkingSegmentAudit } from './campusWalkingAudit';
import { findCampusWalkingRoute } from './campusWalkingGraph';
import { parseCampusWalkingOsmCandidates } from './campusWalkingOsm';

// Synthetic audit fixture: evidence URLs, IDs and coordinates are not campus records.
const bounds = { south: 10, north: 10.01, west: 20, east: 20.01 };
const now = Date.parse('2026-11-24T08:01:00Z');
const revision = { version: 1, timestamp: '2026-11-20T00:00:00Z' };
const points = [1, 2, 3, 4].map(id => ({
  id, type: 'node', lat: 10.001, lon: 20 + id * 0.001, ...revision,
}));
const candidates = () => parseCampusWalkingOsmCandidates({
  osm3s: { timestamp_osm_base: '2026-11-24T08:00:00Z' },
  elements: [...points,
    { type: 'way', id: 101, nodes: [1, 2, 3], tags: { highway: 'footway' }, ...revision },
    { type: 'way', id: 102, nodes: [3, 4], tags: { highway: 'footway', access: 'private' }, ...revision },
  ],
}, 'fixture', bounds, now)!;
const reviewedNode = (id: number) => ({
  id, version: 1, lat: points[id - 1].lat, lng: points[id - 1].lon,
});
const audit = (from = 1, to = 2, patch: Partial<CampusWalkingSegmentAudit> = {}): CampusWalkingSegmentAudit => ({
  schoolId: 'fixture', osmWayId: 101, wayVersion: 1,
  from: reviewedNode(from), to: reviewedNode(to), direction: 'both',
  reviewedAt: '2026-11-23T08:00:00Z', validUntil: '2026-12-01T00:00:00Z',
  evidenceUrl: 'https://example.invalid/synthetic-audit',
  ...patch,
});
const apply = (audits: readonly CampusWalkingSegmentAudit[]) =>
  applyCampusWalkingSegmentAudits(candidates(), 'fixture', audits, now)!;

describe('trusted OSM walking segment audit bridge', () => {
  it('rejects malformed serialized candidate collections without throwing', () => {
    const valid = candidates();
    const invalid: unknown[] = [null, {}, [], { ...valid, graph: null }, { ...valid, graph: [] }];
    for (const rows of [null, undefined, {}, 'invalid', [null], [[]], new Array(1)]) {
      invalid.push(
        { ...valid, nodes: rows },
        { ...valid, ways: rows },
        { ...valid, graph: { ...valid.graph, nodes: rows } },
        { ...valid, graph: { ...valid.graph, edges: rows } },
      );
    }
    for (const candidate of invalid) {
      expect(applyCampusWalkingSegmentAudits(
        candidate as ReturnType<typeof candidates>, 'fixture', [audit()], now,
      )).toBeNull();
    }
    const graph = applyCampusWalkingSegmentAudits(valid, 'fixture', [audit()], now)!;
    expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).not.toBeNull();
  });

  it('never widens a directional cached edge, while unrelated audited edges remain usable', () => {
    for (const direction of ['forward', 'reverse'] as const) {
      for (const auditedDirection of ['both', 'forward', 'reverse'] as const) {
        const data = candidates();
        data.graph.edges[0].direction = direction;
        const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [
          audit(1, 2, { direction: auditedDirection }), audit(2, 3),
        ], now)!;
        expect(graph.edges[0].access).toBe('unknown');
        expect(graph.edges[0].direction).toBe(direction);
        expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).toBeNull();
        expect(findCampusWalkingRoute(graph, 'fixture', bounds, 2, 1, now)).toBeNull();
        expect(findCampusWalkingRoute(graph, 'fixture', bounds, 2, 3, now)).not.toBeNull();
      }
    }
  });

  it('rejects malformed edge enums before an audit can overwrite them', () => {
    for (const key of ['direction', 'access'] as const) {
      for (const value of [null, undefined, '', 'invalid', 1, {}]) {
        const data = candidates();
        Object.assign(data.graph.edges[0], { [key]: value });
        expect(applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)).toBeNull();
      }
    }
    expect(findCampusWalkingRoute(apply([audit()]), 'fixture', bounds, 1, 2, now)).not.toBeNull();
  });

  it('quarantines conflicting cached edges without disabling an unrelated audited route', () => {
    for (const reversed of [false, true]) {
      for (const access of ['unknown', 'restricted', 'reviewed-open'] as const) {
        for (const duplicateFirst of [false, true]) {
          const data = candidates();
          const original = data.graph.edges[0];
          const duplicate = { ...original, access,
            from: reversed ? original.to : original.from,
            to: reversed ? original.from : original.to };
          // Keep the readonly discovery graph intact while simulating corrupt cache rows.
          const edges = duplicateFirst ? [duplicate, ...data.graph.edges] : [...data.graph.edges, duplicate];
          const changed = { ...data, graph: { ...data.graph, edges } };
          const graph = applyCampusWalkingSegmentAudits(changed, 'fixture', [
            audit(1, 2), audit(2, 3),
          ], now)!;
          expect(graph.edges.some(edge => edge.osmWayId === 101 &&
            ((edge.from === 1 && edge.to === 2) || (edge.from === 2 && edge.to === 1)))).toBe(false);
          expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).toBeNull();
          expect(findCampusWalkingRoute(graph, 'fixture', bounds, 2, 1, now)).toBeNull();
          expect(findCampusWalkingRoute(graph, 'fixture', bounds, 2, 3, now)?.nodes.map(n => n.id))
            .toEqual([2, 3]);
          expect(changed.graph.edges).toHaveLength(4);
          expect(data.graph.edges).toHaveLength(3);
        }
      }
    }
    const graph = apply([audit(1, 2), audit(2, 3)]);
    expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 3, now)?.nodes.map(n => n.id))
      .toEqual([1, 2, 3]);
  });

  it('rejects invalid cached source identities and matching invalid graph coordinates', () => {
    const ids = [0, -1, 1.5, '1', null, undefined, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1];
    for (const id of ids) {
      const nodeData = candidates();
      Object.assign(nodeData.nodes[0], { id });
      Object.assign(nodeData.graph.nodes[0], { id });
      expect(applyCampusWalkingSegmentAudits(nodeData, 'fixture', [audit()], now)).toBeNull();
      const wayData = candidates();
      Object.assign(wayData.ways[0], { id });
      expect(applyCampusWalkingSegmentAudits(wayData, 'fixture', [audit()], now)).toBeNull();
    }
    for (const patch of [
      ...[91, -91, '10', null, undefined, NaN, Infinity].map(lat => ({ lat })),
      ...[181, -181, '20', null, undefined, NaN, Infinity].map(lng => ({ lng })),
      { lat: 0, lng: 0 },
    ]) {
      const data = candidates();
      Object.assign(data.nodes[0], patch);
      Object.assign(data.graph.nodes[0], patch);
      expect(applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)).toBeNull();
    }
    expect(findCampusWalkingRoute(apply([audit()]), 'fixture', bounds, 1, 2, now)).not.toBeNull();
  });

  it('rejects invalid cached edge identities before deriving physical segment keys', () => {
    for (const key of ['from', 'to', 'osmWayId'] as const) {
      for (const value of [null, undefined, '1', 0, -1, 1.5, NaN, Infinity, {}, Number.MAX_SAFE_INTEGER + 1]) {
        const data = candidates();
        Object.assign(data.graph.edges[0], { [key]: value });
        expect(applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)).toBeNull();
      }
    }
    for (const patch of [{ from: 999 }, { to: 999 }, { to: 1 }]) {
      const data = candidates();
      Object.assign(data.graph.edges[0], patch);
      expect(applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)).toBeNull();
    }
  });

  it('fails closed for malformed audit identities without hiding a competing review', () => {
    const valid = audit();
    const sparse = new Array<unknown>(2);
    sparse[0] = valid;
    const invalid: unknown[] = [
      null, {}, [valid, null], sparse, [valid, {}],
      [valid, { ...valid, schoolId: ' fixture ' }],
      [valid, { ...valid, from: null }],
      [valid, { ...valid, to: undefined }],
      [valid, { ...valid, osmWayId: '101' }],
      [valid, { ...valid, from: { ...valid.from, id: '1' } }],
    ];
    for (const catalogue of invalid) {
      expect(applyCampusWalkingSegmentAudits(
        candidates(), 'fixture', catalogue as CampusWalkingSegmentAudit[], now,
      )).toBeNull();
    }

    // A clearly foreign-school audit cannot suppress a valid local review.
    const foreign = { schoolId: 'other', from: null } as unknown as CampusWalkingSegmentAudit;
    const graph = apply([valid, foreign]);
    expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).not.toBeNull();
    expect(findCampusWalkingRoute(apply([valid, valid]), 'fixture', bounds, 1, 2, now)).toBeNull();
    expect(findCampusWalkingRoute(apply([]), 'fixture', bounds, 1, 2, now)).toBeNull();
  });

  it('only enables the exact audited segments and honors audited direction', () => {
    const graph = apply([audit(), audit(2, 3, { direction: 'forward' })]);
    expect(graph.edges.map(e => e.access)).toEqual(['reviewed-open', 'reviewed-open', 'restricted']);
    expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 3, now)?.nodes.map(n => n.id)).toEqual([1, 2, 3]);
    expect(findCampusWalkingRoute(graph, 'fixture', bounds, 3, 1, now)).toBeNull();
    expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 4, now)).toBeNull();
    expect(findCampusWalkingRoute(apply([audit()]), 'fixture', bounds, 1, 3, now)).toBeNull();
    expect(findCampusWalkingRoute(apply([]), 'fixture', bounds, 1, 2, now)).toBeNull();
  });

  it('preserves segment expiry and closes the route at expiry while the OSM snapshot is fresh', () => {
    const validUntil = '2026-11-25T08:00:00Z';
    const expiresAt = Date.parse(validUntil);
    const graph = apply([audit(1, 2, { validUntil }), audit(2, 3, { direction: 'forward' })]);
    expect(graph.edges.filter(e => e.access === 'reviewed-open').map(e => e.validUntil))
      .toEqual([validUntil, '2026-12-01T00:00:00Z']);
    expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 3, expiresAt - 1)?.nodes.map(n => n.id)).toEqual([1, 2, 3]);
    expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 3, expiresAt)).toBeNull();
    expect(findCampusWalkingRoute(graph, 'fixture', bounds, 2, 3, expiresAt)?.nodes.map(n => n.id)).toEqual([2, 3]);
  });

  it('preserves the OSM snapshot timestamp and rejects stale snapshots while audits are current', () => {
    const graph = apply([audit(), audit(2, 3, { direction: 'forward' })]);
    expect(graph.osmBaseAt).toBe('2026-11-24T08:00:00Z');
    expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 3, now)?.nodes.map(n => n.id)).toEqual([1, 2, 3]);
    expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 3, Date.parse('2026-11-27T08:00:01Z'))).toBeNull();
  });

  it('requires the canonical OSM attribution before auditing cached data', () => {
    for (const attribution of [undefined, null, '', 'http://www.openstreetmap.org/copyright',
      'https://example.invalid/copyright']) {
      const data = candidates();
      Object.assign(data, { attribution });
      expect(applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)).toBeNull();
    }
    expect(findCampusWalkingRoute(apply([audit()]), 'fixture', bounds, 1, 2, now)?.attribution)
      .toBe('https://www.openstreetmap.org/copyright');
  });

  it('returns only audited graph fields and never copies a cached expiry onto closed edges', () => {
    const data = candidates();
    for (const node of data.graph.nodes) Object.assign(node, { internalNote: 'synthetic' });
    for (const edge of data.graph.edges) {
      Object.assign(edge, { internalNote: 'synthetic', validUntil: '2099-01-01T00:00:00Z' });
    }
    const review = audit();
    const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [review], now)!;
    expect(graph.nodes).toEqual(data.graph.nodes.map(({ id, lat, lng }) => ({ id, lat, lng })));
    expect(graph.edges).toEqual([
      { from: 1, to: 2, osmWayId: 101, direction: 'both', access: 'reviewed-open', validUntil: review.validUntil },
      { from: 2, to: 3, osmWayId: 101, direction: 'both', access: 'unknown' },
      { from: 3, to: 4, osmWayId: 102, direction: 'both', access: 'restricted' },
    ]);
    expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)?.reviewExpiresAtMs)
      .toBe(Date.parse(review.validUntil));
    expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 3, now)).toBeNull();
    expect(findCampusWalkingRoute(graph, 'fixture', bounds, 3, 4, now)).toBeNull();
    expect(data.graph.edges[0].validUntil).toBe('2099-01-01T00:00:00Z');
  });

  it('rejects a mixed snapshot even when its outer timestamp is fresh', () => {
    const data = candidates();
    for (const osmBaseAt of ['2026-11-20T08:00:00Z', '2026-11-24T07:59:59Z',
      '2026-11-24T08:00:01Z', '']) {
      const mixed = { ...data, graph: { ...data.graph, osmBaseAt } };
      expect(applyCampusWalkingSegmentAudits(mixed, 'fixture', [audit()], now)).toBeNull();
    }
    expect(findCampusWalkingRoute(
      applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)!,
      'fixture', bounds, 1, 2, now,
    )).not.toBeNull();
  });

  it('does not promote source revisions newer than the declared snapshot', () => {
    for (const location of ['way', 'from', 'to']) {
      const data = candidates();
      const source = location === 'way' ? data.ways[0] : data.nodes[location === 'from' ? 0 : 1];
      source.editedAt = '2026-11-24T08:00:01Z';
      const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [
        audit(1, 2, { reviewedAt: '2026-11-24T08:00:02Z' }),
      ], now)!;
      expect(graph.edges[0].access).toBe('unknown');
      expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).toBeNull();
    }
    const data = candidates();
    data.ways[0].editedAt = data.osmBaseAt;
    expect(applyCampusWalkingSegmentAudits(data, 'fixture', [
      audit(1, 2, { reviewedAt: data.osmBaseAt }),
    ], now)?.edges[0].access).toBe('reviewed-open');
  });

  it('rejects malformed cached source tags on ways and either endpoint', () => {
    const invalid: unknown[] = [
      null, undefined, [], 'yes', { name: 123 }, { name: 'x'.repeat(1025) },
      { '': 'yes' }, { ['x'.repeat(256)]: 'yes' },
      JSON.parse('{"__proto__":"yes"}'), { constructor: 'yes' },
      { prototype: 'yes' }, Object.fromEntries(Array.from({ length: 129 }, (_, i) => ['k' + i, 'v'])),
    ];
    for (const tags of invalid) {
      for (const location of ['way', 'from', 'to']) {
        const data = candidates();
        const source = location === 'way' ? data.ways[0] : data.nodes[location === 'from' ? 0 : 1];
        source.tags = (location === 'way' && tags && typeof tags === 'object' && !Array.isArray(tags)
          ? { highway: 'footway', ...tags } : tags) as typeof source.tags;
        expect(applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)).toBeNull();
      }
    }
    const data = candidates();
    data.nodes[0].tags = Object.fromEntries(Array.from({ length: 128 }, (_, i) => ['k' + i, 'v']));
    data.nodes[1].tags = { ['x'.repeat(255)]: 'y'.repeat(1024) };
    expect(findCampusWalkingRoute(
      applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)!,
      'fixture', bounds, 1, 2, now,
    )).not.toBeNull();
  });

  it('rejects invalid source revision numbers even when an audit agrees', () => {
    for (const version of [0, -1, 1.5, Number.MAX_SAFE_INTEGER + 1, Infinity, NaN]) {
      for (const location of ['way', 'from', 'to']) {
        const data = candidates();
        const source = location === 'way' ? data.ways[0] : data.nodes[location === 'from' ? 0 : 1];
        source.version = version;
        const patch = location === 'way' ? { wayVersion: version } :
          location === 'from' ? { from: { ...reviewedNode(1), version } } :
            { to: { ...reviewedNode(2), version } };
        const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [audit(1, 2, patch)], now)!;
        expect(graph.edges[0].access).toBe('unknown');
        expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).toBeNull();
      }
    }
    const data = candidates();
    expect(findCampusWalkingRoute(
      applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)!,
      'fixture', bounds, 1, 2, now,
    )).not.toBeNull();
  });

  it('rechecks the aggregate retained segment budget before scanning cached ways', () => {
    const data = candidates();
    // Synthetic cache fixture, not actual campus paths.
    const outside = Array.from({ length: 3997 }, (_, i) => i + 10000);
    data.ways[0].nodes.push(...outside);
    const atLimit = applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)!;
    expect(findCampusWalkingRoute(atLimit, 'fixture', bounds, 1, 2, now)).not.toBeNull();
    data.ways[1].nodes.push(99999);
    expect(applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)).toBeNull();
    data.ways[1].nodes = [];
    expect(applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)).toBeNull();
  });

  it('rejects malformed cached way member IDs even outside the retained graph', () => {
    const sparse = new Array<number>(3);
    sparse[0] = 1;
    sparse[2] = 2;
    const invalid: unknown[] = [
      null, undefined, '12', {}, { length: 2, 0: 1, 1: 2 }, [1],
      [1, 2, 0], [1, 2, -1], [1, 2, 2.5], [1, 2, '3'],
      [1, 2, null], [1, 2, NaN], [1, 2, Infinity],
      [1, 2, Number.MAX_SAFE_INTEGER + 1], sparse,
    ];
    for (const members of invalid) {
      const data = candidates();
      data.ways[0].nodes = members as typeof data.ways[0]['nodes'];
      expect(applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)).toBeNull();
    }
    // Positive IDs outside the retained campus graph remain valid members,
    // but must not create an inferred connection to an outside node.
    const data = candidates();
    data.ways[0].nodes.push(Number.MAX_SAFE_INTEGER);
    const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)!;
    expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).not.toBeNull();
    expect(graph.edges.some(edge => edge.to === Number.MAX_SAFE_INTEGER)).toBe(false);
  });

  it('rejects cached ways with repeated in-scope segments or self loops', () => {
    for (const members of [[1, 2, 1, 3], [1, 2, 3, 1, 2], [1, 1, 2, 3]]) {
      const data = candidates();
      data.ways[0].nodes = members;
      expect(applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)).toBeNull();
    }
    // A closed ring with distinct segments is not an ambiguous repeated edge.
    const ring = candidates();
    ring.ways[0].nodes = [1, 2, 3, 1];
    const graph = applyCampusWalkingSegmentAudits(ring, 'fixture', [audit()], now)!;
    expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).not.toBeNull();
  });

  it('rejects coincident cached source nodes even when graph geometry agrees', () => {
    const data = candidates();
    data.nodes[1].lat = data.nodes[0].lat;
    data.nodes[1].lng = data.nodes[0].lng;
    data.graph = {
      ...data.graph,
      nodes: data.graph.nodes.map(node => node.id === 2
        ? { ...node, lat: data.nodes[1].lat, lng: data.nodes[1].lng }
        : node),
    };
    expect(applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)).toBeNull();
  });

  it('removes cached edges whose ordered source adjacency is missing', () => {
    const data = candidates();
    data.ways[0].nodes = [2, 1, 3];
    const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)!;
    expect(graph.edges.map(edge => edge.osmWayId)).toEqual([102]);
    expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).toBeNull();
  });

  it('quarantines unsupported cached geometry without disabling a verified neighbor', () => {
    for (const patch of [
      { osmWayId: 999, from: 1, to: 4 },
      { osmWayId: 101, from: 1, to: 3 },
      { osmWayId: 101, from: 4, to: 1 },
    ]) {
      const data = candidates();
      // Non-adjacent source nodes may share coordinates (e.g. disconnected paths).
      data.nodes[3].lat = data.nodes[0].lat;
      data.nodes[3].lng = data.nodes[0].lng;
      const nodes = data.graph.nodes.map(node => node.id === 4
        ? { ...node, lat: data.nodes[0].lat, lng: data.nodes[0].lng } : node);
      const phantom = { ...data.graph.edges[0], ...patch };
      const changed = { ...data, graph: { ...data.graph, nodes, edges: [...data.graph.edges, phantom] } };
      const graph = applyCampusWalkingSegmentAudits(changed, 'fixture', [audit(1, 2), audit(2, 3)], now)!;
      expect(graph.edges).toHaveLength(3);
      expect(graph.edges.some(edge => edge.osmWayId === patch.osmWayId &&
        edge.from === patch.from && edge.to === patch.to)).toBe(false);
      expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 3, now)?.nodes.map(node => node.id))
        .toEqual([1, 2, 3]);
      expect(changed.graph.edges).toHaveLength(4);
    }
  });

  it('keeps other-school, changed node, changed way and wrong order audits closed', () => {
    for (const bad of [
      audit(1, 2, { schoolId: 'other' }),
      audit(1, 2, { wayVersion: 2 }),
      audit(1, 2, { from: { ...reviewedNode(1), version: 2 } }),
      audit(1, 2, { to: { ...reviewedNode(2), lng: 20.005 } }),
      audit(2, 1),
      audit(1, 3),
    ]) expect(apply([bad]).edges[0].access).toBe('unknown');
    expect(applyCampusWalkingSegmentAudits(candidates(), 'other', [audit()], now)).toBeNull();
  });

  it('ignores expired, future, excessively long and invalid evidence audits', () => {
    for (const bad of [
      audit(1, 2, { reviewedAt: '2026-11-19T08:00:00Z' }),
      audit(1, 2, { reviewedAt: '2026-11-25T08:00:00Z' }),
      audit(1, 2, { validUntil: '2026-11-24T08:00:00Z' }),
      audit(1, 2, { validUntil: '2027-01-01T00:00:00Z' }),
      audit(1, 2, { reviewedAt: '2026-11-31T08:00:00Z' }),
      audit(1, 2, { evidenceUrl: 'http://example.invalid/audit' }),
      audit(1, 2, { evidenceUrl: 'https://a:b@example.invalid/audit' }),
    ]) expect(apply([bad]).edges[0].access).toBe('unknown');
    expect(applyCampusWalkingSegmentAudits(candidates(), 'fixture', [audit()], now + 3 * 86400000)).toBeNull();
  });

  it('does not override restricted ways, duplicate audits or pre-promoted input', () => {
    expect(apply([audit(3, 4, { osmWayId: 102 })]).edges[2].access).toBe('restricted');
    expect(apply([audit(), audit(1, 2, { direction: 'reverse' })]).edges[0].access).toBe('unknown');
    const data = candidates();
    const dirty = { ...data, graph: { ...data.graph, edges: data.graph.edges.map(e => ({
      ...e, access: 'reviewed-open' as const,
    })) } };
    expect(applyCampusWalkingSegmentAudits(dirty, 'fixture', [audit()], now)?.edges[0].access).toBe('unknown');
    expect(data.graph.edges[0].access).toBe('unknown');
  });

  it('quarantines reversed duplicate audits of the same physical way segment in either order', () => {
    const forward = audit(1, 2, { direction: 'forward' });
    const reversed = audit(2, 1, { direction: 'forward' });
    const neighbor = audit(2, 3);
    for (const reviews of [[forward, reversed], [reversed, forward], [forward, forward]]) {
      const graph = apply([...reviews, neighbor]);
      expect(graph.edges[0].access).toBe('unknown');
      expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).toBeNull();
      expect(findCampusWalkingRoute(graph, 'fixture', bounds, 2, 1, now)).toBeNull();
      expect(findCampusWalkingRoute(graph, 'fixture', bounds, 2, 3, now)).not.toBeNull();
    }
    expect(apply([reversed]).edges[0].access).toBe('unknown');
    for (const unrelated of [
      audit(2, 1, { schoolId: 'other' }),
      audit(2, 1, { osmWayId: 999 }),
    ]) {
      const graph = apply([forward, unrelated, neighbor]);
      expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 3, now)?.nodes.map(n => n.id)).toEqual([1, 2, 3]);
      expect(findCampusWalkingRoute(graph, 'fixture', bounds, 2, 1, now)).toBeNull();
    }
  });

  it('keeps purpose-limited or unrecognised access closed on ways and endpoints', () => {
    const restrictions = ['agricultural', 'forestry', 'delivery', 'emergency',
      'discouraged', 'unknown', 'yes;private', ''];
    for (const key of ['access', 'foot']) {
      for (const value of restrictions) {
        for (const location of ['way', 'from', 'to']) {
          const tags = { [key]: value };
          const data = parseCampusWalkingOsmCandidates({
            osm3s: { timestamp_osm_base: '2026-11-24T08:00:00Z' },
            elements: [
              { ...points[0], tags: location === 'from' ? tags : {} },
              { ...points[1], tags: location === 'to' ? tags : {} },
              { type: 'way', id: 101, nodes: [1, 2],
                tags: { highway: 'footway', ...(location === 'way' ? tags : {}) }, ...revision },
            ],
          }, 'fixture', bounds, now)!;
          expect(data.graph.edges[0].access).toBe('restricted');
          // A stale candidate must not override source restrictions either.
          data.graph.edges[0].access = 'unknown';
          const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)!;
          expect(graph.edges[0].access).toBe('restricted');
          expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).toBeNull();
          expect(findCampusWalkingRoute(graph, 'fixture', bounds, 2, 1, now)).toBeNull();
        }
      }
    }
  });

  it('keeps locked and conditionally locked routes closed even without a barrier tag', () => {
    const restrictions: Record<string, string>[] = [
      { locked: 'yes' }, { locked: 'unknown' }, { locked: '' },
      { locked: 'no', 'locked:conditional': 'yes @ (sunset-sunrise)' },
      { 'locked:conditional': '' }, { opening_hours: '' },
      { 'access:conditional': '' }, { 'foot:conditional': '' },
    ];
    for (const tags of restrictions) {
      for (const location of ['way', 'from', 'to']) {
        const data = parseCampusWalkingOsmCandidates({
          osm3s: { timestamp_osm_base: '2026-11-24T08:00:00Z' },
          elements: [
            { ...points[0], tags: location === 'from' ? tags : {} },
            { ...points[1], tags: location === 'to' ? tags : {} },
            { type: 'way', id: 101, nodes: [1, 2],
              tags: { highway: 'footway', ...(location === 'way' ? tags : {}) }, ...revision },
          ],
        }, 'fixture', bounds, now)!;
        expect(data.graph.edges[0].access).toBe('restricted');
        // An old cached candidate must not erase the source restriction.
        data.graph.edges[0].access = 'unknown';
        const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)!;
        expect(graph.edges[0].access).toBe('restricted');
        expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).toBeNull();
        expect(findCampusWalkingRoute(graph, 'fixture', bounds, 2, 1, now)).toBeNull();
      }
    }
  });

  it('does not promote motorroad restrictions from fresh or cached OSM data', () => {
    const cases: Record<string, string>[] = [
      { motorroad: 'yes' }, { motorroad: '1' }, { motorroad: 'true' },
      { motorroad: 'unknown' }, { motorroad: '' },
      { motorroad: 'yes', foot: 'yes' },
      { motorroad: 'no', 'motorroad:conditional': 'yes @ (Mo-Fr)' },
      { 'motorroad:conditional': '' },
    ];
    for (const tags of cases) {
      const data = parseCampusWalkingOsmCandidates({
        osm3s: { timestamp_osm_base: '2026-11-24T08:00:00Z' },
        elements: [points[0], points[1],
          { type: 'way', id: 101, nodes: [1, 2], tags: { highway: 'service', ...tags }, ...revision },
        ],
      }, 'fixture', bounds, now)!;
      expect(data.graph.edges[0].access).toBe('restricted');
      data.graph.edges[0].access = 'unknown';
      const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)!;
      expect(graph.edges[0].access).toBe('restricted');
      expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).toBeNull();
      expect(findCampusWalkingRoute(graph, 'fixture', bounds, 2, 1, now)).toBeNull();
    }
    for (const motorroad of ['no', 'false', '0']) {
      const data = candidates();
      data.ways[0].tags.motorroad = motorroad;
      expect(findCampusWalkingRoute(data.graph, 'fixture', bounds, 1, 2, now)).toBeNull();
      const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)!;
      expect(graph.edges[0].access).toBe('reviewed-open');
      expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).not.toBeNull();
    }
  });

  it('blocks conflicting active highway lifecycle tags before and after caching', () => {
    for (const key of ['construction', 'disused', 'abandoned']) {
      for (const value of ['yes', 'footway', 'unknown', '']) {
        const data = parseCampusWalkingOsmCandidates({
          osm3s: { timestamp_osm_base: '2026-11-24T08:00:00Z' },
          elements: [points[0], points[1],
            { type: 'way', id: 101, nodes: [1, 2],
              tags: { highway: 'footway', foot: 'yes', [key]: value }, ...revision },
          ],
        }, 'fixture', bounds, now)!;
        expect(data.graph.edges[0].access).toBe('restricted');
        data.graph.edges[0].access = 'unknown';
        const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)!;
        expect(graph.edges[0].access).toBe('restricted');
        expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).toBeNull();
        expect(findCampusWalkingRoute(graph, 'fixture', bounds, 2, 1, now)).toBeNull();
      }
      for (const value of ['no', 'false', '0']) {
        const data = candidates();
        data.ways[0].tags[key] = value;
        expect(findCampusWalkingRoute(data.graph, 'fixture', bounds, 1, 2, now)).toBeNull();
        const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)!;
        expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).not.toBeNull();
      }
      for (const location of ['from', 'to']) {
        const data = parseCampusWalkingOsmCandidates({
          osm3s: { timestamp_osm_base: '2026-11-24T08:00:00Z' },
          elements: [
            { ...points[0], tags: location === 'from' ? { [key]: 'yes' } : {} },
            { ...points[1], tags: location === 'to' ? { [key]: 'yes' } : {} },
            { type: 'way', id: 101, nodes: [1, 2], tags: { highway: 'footway' }, ...revision },
          ],
        }, 'fixture', bounds, now)!;
        expect(data.graph.edges[0].access).toBe('restricted');
        data.graph.edges[0].access = 'unknown';
        const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)!;
        expect(graph.edges[0].access).toBe('restricted');
        expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).toBeNull();
      }
    }
    // A historic road may legitimately have been repurposed as a footway.
    const data = candidates();
    data.ways[0].tags['abandoned:highway'] = 'primary';
    const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)!;
    expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).not.toBeNull();
  });

  it('does not treat an unlocked tag alone as an access audit', () => {
    for (const locked of ['no', 'false', '0']) {
      for (const location of ['way', 'from', 'to']) {
        const data = candidates();
        if (location === 'way') data.ways[0].tags.locked = locked;
        else data.nodes[location === 'from' ? 0 : 1].tags.locked = locked;
        expect(findCampusWalkingRoute(data.graph, 'fixture', bounds, 1, 2, now)).toBeNull();
        const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)!;
        expect(graph.edges[0].access).toBe('reviewed-open');
        expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).not.toBeNull();
      }
    }
  });

  it('allows explicitly open access only after a matching audit', () => {
    for (const value of ['yes', 'designated', 'permissive']) {
      const data = candidates();
      data.ways[0].tags.foot = value;
      data.ways[0].tags.access = value;
      expect(findCampusWalkingRoute(data.graph, 'fixture', bounds, 1, 2, now)).toBeNull();
      const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)!;
      expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).not.toBeNull();
      expect(findCampusWalkingRoute(graph, 'fixture', bounds, 2, 1, now)).not.toBeNull();
    }
  });

  it('does not audit cached ways outside the walking discovery allowlist', () => {
    for (const highway of ['motorway', 'motorway_link', 'construction', 'proposed', 'cycleway', '']) {
      const data = candidates();
      data.ways[0].tags.highway = highway;
      const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)!;
      expect(graph.edges.some(edge => edge.osmWayId === 101)).toBe(false);
      expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).toBeNull();
    }
    const missing = candidates();
    delete missing.ways[0].tags.highway;
    expect(findCampusWalkingRoute(
      applyCampusWalkingSegmentAudits(missing, 'fixture', [audit()], now)!,
      'fixture', bounds, 1, 2, now,
    )).toBeNull();
    for (const highway of ['footway', 'path', 'pedestrian', 'steps', 'service', 'living_street', 'residential']) {
      const data = candidates();
      data.ways[0].tags.highway = highway;
      expect(findCampusWalkingRoute(
        applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)!,
        'fixture', bounds, 1, 2, now,
      )).not.toBeNull();
    }
  });

  it('excludes a stale candidate edge when the source way directs pedestrians to a sidepath', () => {
    const data = candidates();
    data.ways[0].tags.foot = 'use_sidepath';
    const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)!;
    expect(graph.edges.map(e => e.osmWayId)).toEqual([102]);
    expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).toBeNull();
  });

  it.each(['way', 'from', 'to'] as const)(
    'rechecks the source %s when the graph restriction is overwritten',
    source => {
      const data = candidates();
      const edge = data.graph.edges[2];
      if (source !== 'way') {
        delete data.ways[1].tags.access;
        const endpoint = data.nodes.find(node => node.id === edge[source])!;
        endpoint.tags.barrier = 'gate';
      }
      expect(edge.access).toBe('restricted');
      edge.access = 'unknown';
      const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [audit(3, 4, { osmWayId: 102 })], now)!;
      expect(graph.edges[2].access).toBe('restricted');
      expect(findCampusWalkingRoute(graph, 'fixture', bounds, 3, 4, now)).toBeNull();
    },
  );

  it('rejects graph geometry that does not exactly match audited OSM node identities', () => {
    const data = candidates();
    const [first, second, ...rest] = data.graph.nodes;
    const variants = [
      [{ ...first, lat: first.lat + 0.001 }, second, ...rest],
      [{ ...first, lng: first.lng + 0.001 }, second, ...rest],
      [first, first, ...rest],
      [first, ...rest],
      [first, second, ...rest, { ...first, id: 999 }],
      [{ ...first, id: 999 }, second, ...rest],
    ];
    for (const nodes of variants) {
      const changed = { ...data, graph: { ...data.graph, nodes } };
      expect(applyCampusWalkingSegmentAudits(changed, 'fixture', [audit()], now)).toBeNull();
    }
    // Node order is not an identity change; exact, reordered nodes still work.
    const reordered = { ...data, graph: { ...data.graph, nodes: [...data.graph.nodes].reverse() } };
    const graph = applyCampusWalkingSegmentAudits(reordered, 'fixture', [audit()], now)!;
    expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)?.nodes).toEqual([first, second]);
    expect(data.graph.nodes[0]).toEqual(first);
  });

  it('does not let a trusted audit override mapped pedestrian direction', () => {
    const cases: [Record<string, string>, CampusWalkingSegmentAudit['direction'], boolean][] = [
      [{ 'oneway:foot': 'yes' }, 'forward', true],
      [{ 'oneway:foot': 'yes' }, 'reverse', false],
      [{ 'oneway:foot': 'yes' }, 'both', false],
      [{ 'oneway:foot': '-1' }, 'reverse', true],
      [{ 'oneway:foot': '-1' }, 'forward', false],
      [{ 'foot:backward': 'no' }, 'forward', true],
      [{ 'foot:backward': 'no' }, 'both', false],
      [{ 'foot:forward': 'private' }, 'reverse', true],
      [{ 'foot:forward': 'private' }, 'forward', false],
      [{ 'access:backward': 'no' }, 'reverse', false],
      [{ 'oneway:foot': 'yes', 'foot:forward': 'no' }, 'forward', false],
      [{ 'oneway:foot': 'reversible' }, 'both', false],
      [{ 'foot:forward:conditional': 'no @ (Mo-Fr)' }, 'forward', false],
      [{ 'foot:backward:conditional': 'no @ (Mo-Fr)' }, 'reverse', false],
      [{ 'access:forward:conditional': 'no @ (Su)' }, 'forward', false],
      [{ 'access:backward:conditional': 'no @ (Su)' }, 'reverse', false],
      [{ 'oneway:foot:conditional': 'yes @ (Mo-Fr)' }, 'both', false],
      [{ oneway: 'yes' }, 'forward', false],
      [{ oneway: 'yes', 'oneway:foot': 'no' }, 'both', true],
      [{ highway: 'service', oneway: 'yes' }, 'both', true],
    ];
    for (const [tags, direction, allowed] of cases) {
      const data = parseCampusWalkingOsmCandidates({
        osm3s: { timestamp_osm_base: '2026-11-24T08:00:00Z' },
        elements: [...points,
          { type: 'way', id: 101, nodes: [1, 2], tags: { highway: 'footway', ...tags }, ...revision },
        ],
      }, 'fixture', bounds, now)!;
      const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [audit(1, 2, { direction })], now)!;
      const timed = Object.keys(tags).some(key => key.endsWith(':conditional'));
      expect(graph.edges[0].access).toBe(allowed ? 'reviewed-open' : timed ? 'restricted' : 'unknown');
      expect(!!findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).toBe(allowed && direction !== 'reverse');
      expect(!!findCampusWalkingRoute(graph, 'fixture', bounds, 2, 1, now)).toBe(allowed && direction !== 'forward');
    }
  });


  it('never promotes non-outdoor ways or endpoints into outdoor routes', () => {
    for (const tags of [
      { indoor: 'yes' }, { indoor: 'door' }, { indoor: '' },
      { location: 'indoor' }, { location: 'underground' },
      { indoor: 'no', location: 'indoor' },
      { location: 'underwater' }, { tunnel: 'yes' }, { tunnel: 'building_passage' },
    ]) {
      for (const endpoint of [0, 1]) {
        const data = candidates();
        Object.assign(data.nodes[endpoint].tags, tags);
        const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)!;
        expect(graph.edges[0].access).toBe('restricted');
        expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).toBeNull();
        expect(findCampusWalkingRoute(graph, 'fixture', bounds, 2, 1, now)).toBeNull();
        expect(findCampusWalkingRoute(graph, 'fixture', bounds, endpoint + 1, endpoint + 1, now)).toBeNull();
      }
      const data = candidates();
      Object.assign(data.ways[0].tags, tags);
      const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [audit(), audit(2, 3)], now)!;
      expect(graph.edges.some(edge => edge.osmWayId === 101)).toBe(false);
      expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).toBeNull();
      expect(findCampusWalkingRoute(graph, 'fixture', bounds, 2, 2, now)).toBeNull();
    }
    const data = candidates();
    Object.assign(data.nodes[0].tags, { entrance: 'main', indoor: 'no' });
    expect(findCampusWalkingRoute(
      applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)!,
      'fixture', bounds, 1, 2, now,
    )).not.toBeNull();
  });

  it('does not promote conditional openings or legacy access schedules from fresh or cached OSM', () => {
    const cases: [Record<string, string>, boolean][] = [
      [{ open: 'yes', 'open:conditional': 'no @ (winter)' }, true],
      [{ open: 'no', 'open:conditional': 'yes @ (Mo-Fr 07:00-09:00)' }, true],
      [{ 'open:conditional': '' }, true],
      [{ date_on: 'May 1' }, true],
      [{ date_off: 'Oct 31' }, true],
      [{ day_on: 'Mo' }, true],
      [{ day_off: 'Fr' }, true],
      [{ hour_on: '07:00' }, true],
      [{ hour_off: '17:00' }, true],
      [{ open: 'no', locked: 'no' }, false],
      [{ open: 'full' }, false],
      [{ open: 'partial' }, false],
      [{ 'bicycle:conditional': 'no @ (Mo-Fr)' }, false],
      [{ 'access:forward:conditional': 'no @ (Su)' }, true],
      [{ 'access:backward:conditional': '' }, true],
      [{ 'foot:forward:conditional': 'no @ (Mo-Fr)' }, true],
      [{ 'foot:backward:conditional': '' }, true],
      [{ 'oneway:foot:conditional': 'yes @ (Mo-Fr)' }, true],
    ];
    for (const [tags, restricted] of cases) {
      for (const location of ['way', 'from', 'to']) {
        const data = parseCampusWalkingOsmCandidates({
          osm3s: { timestamp_osm_base: '2026-11-24T08:00:00Z' },
          elements: [
            { ...points[0], tags: location === 'from' ? tags : {} },
            { ...points[1], tags: location === 'to' ? tags : {} },
            { type: 'way', id: 101, nodes: [1, 2],
              tags: { highway: 'footway', ...(location === 'way' ? tags : {}) }, ...revision },
          ],
        }, 'fixture', bounds, now)!;
        expect(data.graph.edges[0].access).toBe(restricted ? 'restricted' : 'unknown');
        // An outdated serialized graph might not retain the restriction bit.
        data.graph.edges[0].access = 'unknown';
        const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)!;
        expect(graph.edges[0].access).toBe(restricted ? 'restricted' : 'reviewed-open');
        expect(!!findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).toBe(!restricted);
        expect(!!findCampusWalkingRoute(graph, 'fixture', bounds, 2, 1, now)).toBe(!restricted);
        expect(!!findCampusWalkingRoute(graph, 'fixture', bounds, 1, 1, now)).toBe(!restricted);
      }
    }
  });

  it('reapplies current discovery area and barrier restrictions to older cached routes', () => {
    for (const area of ['', 'yes']) {
      const data = candidates();
      data.ways[0].tags.area = area;
      const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [audit(), audit(2, 3)], now)!;
      expect(graph.edges.some(edge => edge.osmWayId === 101)).toBe(false);
      expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 3, now)).toBeNull();
    }
    for (const barrier of ['', 'gate', 'unknown', 'no']) {
      const data = candidates();
      data.nodes[0].tags.barrier = barrier;
      const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [audit(), audit(2, 3)], now)!;
      expect(graph.edges[0].access).toBe(barrier === 'no' ? 'reviewed-open' : 'restricted');
      expect(!!findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).toBe(barrier === 'no');
      expect(findCampusWalkingRoute(graph, 'fixture', bounds, 2, 3, now)?.nodes.map(n => n.id))
        .toEqual([2, 3]);
    }
  });

  it('leaves an ambiguously restricted endpoint closed in both directions', () => {
    const data = parseCampusWalkingOsmCandidates({
      osm3s: { timestamp_osm_base: '2026-11-24T08:00:00Z' },
      elements: [{ ...points[0], tags: { 'foot:forward:conditional': 'no @ (Mo-Fr)' } }, points[1],
        { type: 'way', id: 101, nodes: [1, 2], tags: { highway: 'footway' }, ...revision },
      ],
    }, 'fixture', bounds, now)!;
    const graph = applyCampusWalkingSegmentAudits(data, 'fixture', [audit()], now)!;
    expect(graph.edges[0].access).toBe('restricted');
    expect(findCampusWalkingRoute(graph, 'fixture', bounds, 1, 2, now)).toBeNull();
    expect(findCampusWalkingRoute(graph, 'fixture', bounds, 2, 1, now)).toBeNull();
  });
});
