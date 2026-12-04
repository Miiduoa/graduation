import { describe, expect, it } from 'vitest';
import reference from './fixtures/providence-remaining-osm-reference-20261203.json';
import { parseProvidenceOsmFullWayExport, type ProvidenceFootprint } from './providenceFootprints';
import { composeProvidenceReferenceScene, type DatedProvidenceBatch } from './providenceReferenceScene';

const now = Date.parse('2026-12-04T00:00:00Z');
const older: ProvidenceFootprint = {
  poiId: 'pu-zhugu', name: 'test-only placeholder',
  sourceUrl: 'https://example.invalid/test-only',
  outline: [[0, 0], [1, 0], [0, 1]],
  heightMeters: 12, heightBasis: 'illustrative',
};
const first: DatedProvidenceBatch = {
  observedDate: '2026-12-01', expiresAt: Date.parse('2026-12-08T00:00:00Z'), buildings: [older],
};
const remaining: DatedProvidenceBatch = {
  observedDate: '2026-12-03', expiresAt: Date.parse('2026-12-10T00:00:00Z'),
  buildings: parseProvidenceOsmFullWayExport(reference),
};
const visible = new Set([older.poiId, ...remaining.buildings.map(b => b.poiId)]);

describe('composition of already validated dated Providence outlines', () => {
  it('preserves each batch date and expiry in the same result', () => {
    expect(remaining.buildings).toHaveLength(8);
    const result = composeProvidenceReferenceScene('pu', [first, remaining], visible, now);
    expect(result.outlines).toHaveLength(9);
    expect(result.outlines[0]).toEqual({ footprint: older, observedDate: first.observedDate, expiresAt: first.expiresAt });
    expect(result.outlines.slice(1).every(x => x.observedDate === remaining.observedDate &&
      x.expiresAt === remaining.expiresAt)).toBe(true);
    expect(result.conflictingPoiIds).toEqual([]);
  });

  it('removes only the expired batch at its exact deadline', () => {
    expect(composeProvidenceReferenceScene('pu', [first, remaining], visible, first.expiresAt - 1).outlines).toHaveLength(9);
    expect(composeProvidenceReferenceScene('pu', [first, remaining], visible, first.expiresAt).outlines).toHaveLength(8);
    expect(composeProvidenceReferenceScene('pu', [first, remaining], visible, remaining.expiresAt).outlines).toEqual([]);
  });

  it('does not reveal hidden or other-school locations or accept invalid time', () => {
    expect(composeProvidenceReferenceScene('other', [first, remaining], visible, now).outlines).toEqual([]);
    expect(composeProvidenceReferenceScene('pu', [first, remaining], visible, NaN).outlines).toEqual([]);
    expect(composeProvidenceReferenceScene('pu', [first, remaining], new Set(['pu-zhishan']), now)
      .outlines.map(x => x.footprint.poiId)).toEqual(['pu-zhishan']);
  });

  it('rejects future dates, invalid calendar dates and extended retention', () => {
    expect(composeProvidenceReferenceScene('pu', [remaining], visible, Date.parse('2026-12-02T23:59:59.999Z')).outlines).toEqual([]);
    expect(composeProvidenceReferenceScene('pu', [{ ...first, observedDate: '2026-11-31' }], visible, now).outlines).toEqual([]);
    expect(composeProvidenceReferenceScene('pu', [{ ...first, expiresAt: remaining.expiresAt }], visible, now).outlines).toEqual([]);
  });

  it('withholds conflicting volumes regardless of batch order but preserves unrelated buildings', () => {
    const overlapping = { ...remaining, buildings: [older, ...remaining.buildings] };
    for (const batches of [[first, overlapping], [overlapping, first], [first, overlapping, first]]) {
      const result = composeProvidenceReferenceScene('pu', batches, visible, now);
      expect(result.conflictingPoiIds).toEqual(['pu-zhugu']);
      expect(result.outlines.map(x => x.footprint.poiId)).toEqual(remaining.buildings.map(b => b.poiId));
    }
  });
  it('withholds identical geometry across batches even with different POIs, winding or edge subdivision', () => {
    const copied: ProvidenceFootprint = {
      ...older, poiId: 'test-copy',
      outline: [[1, 0], [0.5, 0], [0, 0], [0, 1]],
    };
    const next = { ...remaining, buildings: [copied, ...remaining.buildings] };
    const all = new Set([...visible, copied.poiId]);
    for (const batches of [[first, next], [next, first]]) {
      const result = composeProvidenceReferenceScene('pu', batches, all, now);
      expect(new Set(result.conflictingPoiIds)).toEqual(new Set([older.poiId, copied.poiId]));
      expect(result.outlines.map(x => x.footprint.poiId)).toEqual(remaining.buildings.map(b => b.poiId));
      const filtered = composeProvidenceReferenceScene('pu', batches, visible, now);
      expect(filtered.conflictingPoiIds).toEqual([older.poiId]);
      expect(filtered.outlines.map(x => x.footprint.poiId)).toEqual(remaining.buildings.map(b => b.poiId));
    }
    // Once the competing batch is no longer eligible, its geometry does not
    // suppress the remaining independently checked source.
    expect(composeProvidenceReferenceScene('pu', [first, next], all, first.expiresAt)
      .outlines.map(x => x.footprint.poiId)).toContain(copied.poiId);
  });

  it('does not suppress distinct adjacent outlines or round small bends away', () => {
    const adjacent: ProvidenceFootprint = {
      ...older, poiId: 'test-adjacent', outline: [[1, 0], [2, 0], [1, 1]],
    };
    const bent: ProvidenceFootprint = {
      ...older, poiId: 'test-bend', outline: [[0, 0], [0.5, 0.0000001], [1, 0], [0, 1]],
    };
    const next = { ...remaining, buildings: [adjacent, bent] };
    const all = new Set([older.poiId, adjacent.poiId, bent.poiId]);
    const result = composeProvidenceReferenceScene('pu', [first, next], all, now);
    expect(result.conflictingPoiIds).toEqual([]);
    expect(result.outlines.map(x => x.footprint.poiId)).toEqual([...all]);
  });
});
