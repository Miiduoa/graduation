import { describe, expect, it } from 'vitest';
import reference from './fixtures/providence-remaining-osm-reference-20261203.json';
import { parseProvidenceOsmFullWayExport, parseProvidenceFootprintResponse } from './providenceFootprints';

const sourceCases = [
  ['pu-zhishan', 255784219, 8],
  ['pu-chapel', 665651135, 8],
  ['pu-monastery', 255784429, 4],
  ['pu-jingyuan', 255784235, 4],
  ['pu-yiyuan', 255784490, 4],
  ['pu-sigao', 255784179, 18],
  ['pu-gym', 255784165, 8],
  ['pu-pool', 255784072, 4],
] as const;

describe('2026-12-03 remaining Providence OSM full-way source audit', () => {
  it('reconstructs eight audited ways without inventing geometry or measured heights', () => {
    const buildings = parseProvidenceOsmFullWayExport(reference);
    expect(buildings).toHaveLength(8);
    expect(buildings.reduce((total, building) => total + building.outline.length, 0)).toBe(58);
    for (const [poiId, wayId, count] of sourceCases) {
      const way = reference.elements.find((element) => element.type === 'way' && element.id === wayId);
      if (!way?.nodes) throw new Error('Missing audited source way');
      const coordinates = way.nodes.slice(0, -1).map((id) => {
        const node = reference.elements.find((element) => element.type === 'node' && element.id === id);
        if (typeof node?.lon !== 'number' || typeof node.lat !== 'number') throw new Error('Missing source node');
        return [node.lon, node.lat];
      });
      expect(coordinates).toHaveLength(count);
      expect(buildings.find((building) => building.poiId === poiId)).toMatchObject({
        sourceUrl: `https://www.openstreetmap.org/way/${wayId}`,
        outline: coordinates,
        osmVersion: way.version,
        osmEditedAt: way.timestamp,
        heightBasis: 'illustrative',
      });
    }
    expect(parseProvidenceFootprintResponse({ schoolId: 'pu', buildings })).toEqual(buildings);
    expect(parseProvidenceFootprintResponse({ schoolId: 'other', buildings })).toEqual([]);
  });

  it.each([
    [255784490, '宜園', '宜園餐廳', 'pu-yiyuan'],
    [255784072, '游泳池', '溫水游泳池', 'pu-pool'],
  ] as const)('accepts audited short name on way %i but not on a different way', (wayId, shortName, canonical, poiId) => {
    const withName = (id: number, name: string, localized?: string) => ({
      ...reference,
      elements: reference.elements.map((element) => element.type === 'way' && element.id === id
        ? { ...element, tags: { ...element.tags, name, ...(localized ? { 'name:zh': localized } : {}) } }
        : element),
    });
    const parse = (value: unknown) => parseProvidenceOsmFullWayExport(value);
    expect(parse(withName(wayId, shortName)).find((building) => building.poiId === poiId)?.name).toBe(canonical);
    expect(parse(withName(wayId, shortName, canonical)).find((building) => building.poiId === poiId)?.name).toBe(canonical);
    expect(parse(withName(wayId, shortName, '至善樓')).some((building) => building.poiId === poiId)).toBe(false);
    expect(parse(withName(255784219, shortName)).some((building) => building.poiId === 'pu-zhishan')).toBe(false);
  });

  it('rejects a missing node, duplicate node, and partial-result warning', () => {
    const firstNode = reference.elements.find((element) => element.type === 'node');
    if (!firstNode) throw new Error('Missing fixture node');
    expect(parseProvidenceOsmFullWayExport({
      ...reference, elements: reference.elements.filter((element) => element !== firstNode),
    })).toEqual([]);
    expect(parseProvidenceOsmFullWayExport({
      ...reference, elements: [...reference.elements, firstNode],
    })).toEqual([]);
    expect(parseProvidenceOsmFullWayExport({ ...reference, remark: 'partial result' })).toEqual([]);
  });
});
