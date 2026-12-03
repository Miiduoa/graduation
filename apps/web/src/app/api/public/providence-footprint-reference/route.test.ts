import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';
import sourceReference from '@/app/map/fixtures/providence-osm-reference-20261201.json';
import { parseProvidenceHistoricalReference } from '@/app/map/providenceHistoricalReference';
import { parseProvidenceFootprintResponse, parseProvidenceFootprintSnapshot, parseProvidenceOsmFullWayExport } from '@/app/map/providenceFootprints';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('dated Providence outline reference endpoint', () => {
  it('serves all six original outlines without live requests or a fresh snapshot claim', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-02T00:00:00Z'));
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    const body = await response.json();
    expect(body).toMatchObject({
      schoolId: 'pu', source: 'OpenStreetMap', kind: 'historical-reference',
      observedDate: '2026-12-01', expiresAt: '2026-12-08T00:00:00.000Z',
      atomicSnapshot: false, fieldVerified: false,
      attributionUrl: 'https://www.openstreetmap.org/copyright',
      license: 'https://opendatacommons.org/licenses/odbl/1-0/',
    });
    expect(body.buildings.map((building: { poiId: string }) => building.poiId)).toEqual([
      'pu-zhugu', 'pu-library', 'pu-renyuan', 'pu-boduo', 'pu-wenxing', 'pu-siyuan',
    ]);
    expect(body.buildings.reduce((n: number, building: { outline: unknown[] }) =>
      n + building.outline.length, 0)).toBe(64);
    expect(body.buildings.every((building: { heightBasis: string }) =>
      building.heightBasis === 'illustrative')).toBe(true);
    expect(body).not.toHaveProperty('fetchedAt');
    expect(body).not.toHaveProperty('osmBaseAt');
    expect(parseProvidenceFootprintSnapshot(body)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails closed on a valid but altered source node even when the way revision is unchanged', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-02T00:00:00Z'));
    const node = sourceReference.elements.find((element) => element.type === 'node' && element.id === 2614700459);
    if (!node || typeof node.lon !== 'number') throw new Error('Expected audited source node');
    const original = node.lon;
    try {
      // The small coordinate change preserves the valid closed outline, and
      // the way revision has not changed. It is not the original dated export.
      node.lon = original + 0.0000001;
      expect(parseProvidenceOsmFullWayExport(sourceReference)).toHaveLength(2);
      const response = GET();
      expect(response.status).toBe(503);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      expect(await response.json()).not.toHaveProperty('buildings');
    } finally {
      node.lon = original;
    }
    expect(GET().status).toBe(200);
  });

  it('refuses a partial-result warning on a saved export even with all expected ways present', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-02T00:00:00Z'));
    Object.assign(sourceReference, { remark: 'partial result' });
    try {
      expect(parseProvidenceOsmFullWayExport(sourceReference)).toEqual([]);
      const response = GET();
      expect(response.status).toBe(503);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      expect(await response.json()).not.toHaveProperty('buildings');
    } finally {
      Reflect.deleteProperty(sourceReference, 'remark');
    }
    expect(GET().status).toBe(200);
  });

  it.each([
    ['2026-11-30T23:59:59.999Z', 410],
    ['2026-12-01T00:00:00.000Z', 200],
    ['2026-12-07T23:59:59.999Z', 200],
    ['2026-12-08T00:00:00.000Z', 410],
    ['2027-01-01T00:00:00.000Z', 410],
  ] as const)('enforces the original reference retention at %s', async (time, status) => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(time));
    const response = GET();
    expect(response.status).toBe(status);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    if (status === 410) expect(await response.json()).not.toHaveProperty('buildings');
  });
});

describe('client historical outline contract', () => {
  it('accepts the original six geometries, but never extends the dated reference window', async () => {
    const now = Date.parse('2026-12-02T00:00:00Z');
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const body = await GET().json();
    const reference = parseProvidenceHistoricalReference(body, now);
    expect(reference?.buildings).toEqual(body.buildings);
    expect(reference?.expiresAt).toBe(Date.parse('2026-12-08T00:00:00Z'));
    expect(parseProvidenceHistoricalReference(body, Date.parse('2026-12-01T00:00:00Z') - 1)).toBeNull();
    expect(parseProvidenceHistoricalReference(body, Date.parse('2026-12-08T00:00:00Z') - 1)).not.toBeNull();
    expect(parseProvidenceHistoricalReference(body, Date.parse('2026-12-08T00:00:00Z'))).toBeNull();
    expect(parseProvidenceHistoricalReference(body, NaN)).toBeNull();
    expect(parseProvidenceFootprintSnapshot(body, now)).toBeNull();
  });

  it('keeps historical markers out of live snapshots even when fresh clocks are supplied', async () => {
    const now = Date.parse('2026-12-02T00:00:00Z');
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const body = await GET().json();
    const live = { schoolId: body.schoolId, source: body.source, buildings: body.buildings,
      fetchedAt: new Date(now).toISOString(), stale: false, osmBaseAt: null };
    expect(parseProvidenceFootprintSnapshot(live, now)?.buildings).toHaveLength(6);
    expect(parseProvidenceFootprintSnapshot({ ...live, stale: true }, now)?.stale).toBe(true);
    // A partial upstream result must not be portrayed as current public geometry.
    for (const remark of ['partial result', '', null, false, 0]) {
      expect(parseProvidenceFootprintSnapshot({ ...live, remark }, now)).toBeNull();
      expect(parseProvidenceFootprintSnapshot({ ...live, stale: true, remark }, now)).toBeNull();
    }
    expect(parseProvidenceHistoricalReference(body, now)?.buildings).toHaveLength(6);
    expect(parseProvidenceFootprintSnapshot({ ...body, ...live }, now)).toBeNull();
    for (const field of ['kind', 'observedDate', 'expiresAt', 'atomicSnapshot', 'fieldVerified'] as const) {
      expect(parseProvidenceFootprintSnapshot({ ...live, [field]: body[field] }, now)).toBeNull();
    }
    expect(parseProvidenceFootprintSnapshot({ ...live, kind: null }, now)).toBeNull();
    expect(parseProvidenceHistoricalReference({ ...body, ...live }, now)).toBeNull();
  });
  it.each([
    { schoolId: 'other' },
    { kind: 'live' },
    { observedDate: '2026-12-02' },
    { expiresAt: '2026-12-09T00:00:00.000Z' },
    { atomicSnapshot: true },
    { fieldVerified: true },
    { attribution: '' },
    { attributionUrl: 'https://example.com/' },
    { license: 'https://example.com/' },
    { fetchedAt: '2026-12-02T00:00:00.000Z' },
    { osmBaseAt: null },
    { stale: true },
    { remark: 'partial result' },
    { remark: null },
    { remark: '' },
  ])('rejects mismatched or mixed metadata %j', async (patch) => {
    const now = Date.parse('2026-12-02T00:00:00Z');
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const body = await GET().json();
    expect(parseProvidenceHistoricalReference({ ...body, ...patch }, now)).toBeNull();
  });

  it('rejects partial, duplicate, modified height and mismatched source revisions', async () => {
    const now = Date.parse('2026-12-02T00:00:00Z');
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const body = await GET().json();
    const [first, ...rest] = body.buildings;
    for (const buildings of [
      rest, [rest[0], ...rest],
      [{ ...first, heightBasis: 'osm-tag', heightMeters: 20 }, ...rest],
      [{ ...first, osmEditedAt: '2026-12-02T00:00:00Z' }, ...rest],
      [{ ...first, osmVersion: first.osmVersion + 1 }, ...rest],
      [{ ...first, osmEditedAt: '2019-01-22T17:44:38Z' }, ...rest],
      [{ ...first, outline: first.outline.slice(0, -1) }, ...rest],
    ]) {
      expect(parseProvidenceHistoricalReference({ ...body, buildings }, now)).toBeNull();
    }
  });

  it('rejects altered ordered coordinates even when the general geometry parser accepts them', async () => {
    const now = Date.parse('2026-12-02T00:00:00Z');
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const body = await GET().json();
    expect(parseProvidenceHistoricalReference(body, now)?.buildings).toHaveLength(6);
    for (const [index, building] of body.buildings.entries()) {
      const outline = building.outline as Array<[number, number]>;
      const moved = outline.map(([lon, lat]) => [lon + 0.0000001, lat]);
      const rotated = [...outline.slice(1), outline[0]];
      const reversed = [...outline].reverse();
      for (const altered of [moved, rotated, reversed]) {
        const buildings = body.buildings.map((candidate: { poiId: string }, position: number) =>
          position === index ? { ...candidate, outline: altered } : candidate);
        const modified = { ...body, buildings };
        // The live geometry validator permits a valid alternative polygon;
        // a dated reference must retain the exact original node sequence.
        expect(parseProvidenceFootprintResponse(modified)).toHaveLength(6);
        expect(parseProvidenceHistoricalReference(modified, now)).toBeNull();
      }
    }
  });
});
