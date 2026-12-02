import { describe, expect, it } from 'vitest';
import reference from './fixtures/providence-teaching-osm-reference-20261201.json';
import {
  parseProvidenceOsmFullWayExport,
  parseProvidenceFootprintResponse,
} from './providenceFootprints';

// © OpenStreetMap contributors, ODbL 1.0. Observed 2026-12-01.
// Real external outlines, not a live map, surveyed height or room/entrance evidence.
describe('observed Providence teaching-building OSM reference', () => {
  it('retains all four complex and simple outlines with exact ordered vertices', () => {
    const buildings = parseProvidenceOsmFullWayExport(reference);
    expect(buildings.map(({ poiId }) => poiId)).toEqual([
      'pu-renyuan', 'pu-boduo', 'pu-wenxing', 'pu-siyuan',
    ]);
    for (const source of reference.sources) {
      const way = reference.elements.find((entry) =>
        entry.type === 'way' && entry.id === source.wayId)!;
      const building = buildings.find(({ poiId }) => poiId === source.poiId)!;
      const expected = way.nodes!.slice(0, -1).map((id) => {
        const node = reference.elements.find((entry) =>
          entry.type === 'node' && entry.id === id)!;
        return [node.lon, node.lat];
      });
      expect(expected).toHaveLength(source.vertexCount);
      expect(building.outline).toEqual(expected);
      expect(building).toMatchObject({
        sourceUrl: `https://www.openstreetmap.org/way/${source.wayId}`,
        osmVersion: source.version,
        osmEditedAt: source.editedAt,
        heightBasis: 'illustrative',
        heightMeters: 12,
      });
    }
    expect(parseProvidenceFootprintResponse({ schoolId: 'pu', buildings })).toEqual(buildings);
    expect(parseProvidenceFootprintResponse({ schoolId: 'other', buildings })).toEqual([]);
  });

  it('fails closed when a real concave outline loses a referenced node', () => {
    const nodeId = 4081257771;
    expect(reference.elements.some((entry) => entry.type === 'node' && entry.id === nodeId)).toBe(true);
    expect(parseProvidenceOsmFullWayExport({
      ...reference,
      elements: reference.elements.filter((entry) =>
        entry.type !== 'node' || entry.id !== nodeId),
    })).toEqual([]);
  });
});
