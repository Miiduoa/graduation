import { describe, expect, it } from 'vitest';
import reference from './fixtures/providence-osm-reference-20261201.json';
import {
  parseProvidenceOsmFullWayExport,
  parseProvidenceFootprintResponse,
} from './providenceFootprints';

// © OpenStreetMap contributors, ODbL 1.0. Observed 2026-12-01.
// This is a dated two-way reference export, not a live or surveyed map.
describe('observed Providence OSM full-way reference', () => {
  it('reconstructs the exact original ordered vertices and keeps unsourced heights illustrative', () => {
    const buildings = parseProvidenceOsmFullWayExport(reference);
    expect(buildings.map((building) => building.poiId)).toEqual(['pu-zhugu', 'pu-library']);
    for (const source of reference.sources) {
      const way = reference.elements.find((element) => element.type === 'way' && element.id === source.wayId)!;
      const building = buildings.find((entry) => entry.sourceUrl === `https://www.openstreetmap.org/way/${source.wayId}`)!;
      expect(way.nodes).toBeDefined();
      const expected = way.nodes!.slice(0, -1).map((id) => {
        const node = reference.elements.find((element) => element.type === 'node' && element.id === id)!;
        return [node.lon, node.lat];
      });
      expect(building.outline).toEqual(expected);
      expect(building).toMatchObject({
        osmVersion: source.version,
        osmEditedAt: source.editedAt,
        heightMeters: 12,
        heightBasis: 'illustrative',
      });
    }
    expect(parseProvidenceFootprintResponse({ schoolId: 'pu', buildings })).toEqual(buildings);
    expect(parseProvidenceFootprintResponse({ schoolId: 'other', buildings })).toEqual([]);
  });

  it('rejects a missing referenced node rather than inventing a coordinate', () => {
    const firstNode = reference.elements.find((element) => element.type === 'node')!;
    expect(parseProvidenceOsmFullWayExport({
      ...reference,
      elements: reference.elements.filter((element) => element.id !== firstNode.id),
    })).toEqual([]);
  });
});
