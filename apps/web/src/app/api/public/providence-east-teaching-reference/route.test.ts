import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';
import reference from '@/app/map/fixtures/providence-east-teaching-osm-reference-20261203.json';
import { parseProvidenceEastReference } from '@/app/map/providenceEastReference';
import { parseProvidenceHistoricalReference } from '@/app/map/providenceHistoricalReference';
import { parseProvidenceFootprintSnapshot, parseProvidenceOsmFullWayExport } from '@/app/map/providenceFootprints';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('independent December 3 Providence teaching outline endpoint', () => {
  it('serves three exact dated outlines without network, live claims or cross-batch acceptance', async () => {
    const now = Date.parse('2026-12-04T00:00:00Z');
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const response = GET();
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    const body = await response.json();
    expect(body).toMatchObject({
      schoolId: 'pu', source: 'OpenStreetMap', kind: 'historical-reference',
      observedDate: '2026-12-03', expiresAt: '2026-12-10T00:00:00.000Z',
      atomicSnapshot: false, fieldVerified: false,
      attribution: '© OpenStreetMap contributors',
      attributionUrl: 'https://www.openstreetmap.org/copyright',
      license: 'https://opendatacommons.org/licenses/odbl/1-0/',
    });
    expect(body.buildings).toEqual(parseProvidenceOsmFullWayExport(reference));
    expect(body.buildings).toHaveLength(3);
    expect(body.buildings.map((b: { poiId: string }) => b.poiId).sort()).toEqual(['pu-fangji', 'pu-gelun', 'pu-jingan']);
    expect(body.buildings.reduce((n: number, b: { outline: unknown[] }) => n + b.outline.length, 0)).toBe(33);
    expect(parseProvidenceEastReference(body, now)?.buildings).toEqual(body.buildings);
    expect(parseProvidenceHistoricalReference(body, now)).toBeNull();
    expect(parseProvidenceFootprintSnapshot(body, now)).toBeNull();
    expect(parseProvidenceFootprintSnapshot({ ...body, fetchedAt: new Date(now).toISOString(), stale: false }, now)).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    ['2026-12-02T23:59:59.999Z', 410],
    ['2026-12-03T00:00:00.000Z', 200],
    ['2026-12-08T00:00:00.000Z', 200],
    ['2026-12-09T23:59:59.999Z', 200],
    ['2026-12-10T00:00:00.000Z', 410],
  ] as const)('enforces independent retention at %s', async (time, status) => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse(time));
    const response = GET();
    expect(response.status).toBe(status);
    expect(response.headers.get('Cache-Control')).toBe('private, no-store');
    if (status === 410) expect(await response.json()).not.toHaveProperty('buildings');
  });

  it('rejects mixed metadata, another school, missing geometry and changed ordered coordinates', async () => {
    const now = Date.parse('2026-12-04T00:00:00Z');
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const body = await GET().json();
    const [first, ...rest] = body.buildings;
    for (const patch of [
      { schoolId: 'other' }, { observedDate: '2026-12-01' },
      { expiresAt: '2026-12-11T00:00:00.000Z' }, { fieldVerified: true },
      { atomicSnapshot: true }, { attribution: '' }, { remark: '' },
      { fetchedAt: new Date(now).toISOString() }, { osmBaseAt: null }, { stale: false },
      { buildings: rest }, { buildings: [rest[0], ...rest] },
      { buildings: [{ ...first, heightBasis: 'osm-tag', heightMeters: 20 }, ...rest] },
      { buildings: [{ ...first, outline: [...first.outline.slice(1), first.outline[0]] }, ...rest] },
    ]) expect(parseProvidenceEastReference({ ...body, ...patch }, now)).toBeNull();
    expect(parseProvidenceEastReference(body, Date.parse('2026-12-10T00:00:00Z'))).toBeNull();
  });

  it('fails closed if the saved source is flagged as incomplete', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(Date.parse('2026-12-04T00:00:00Z'));
    Object.assign(reference, { remark: 'partial result' });
    try {
      const response = GET();
      expect(response.status).toBe(503);
      expect(response.headers.get('Cache-Control')).toBe('private, no-store');
      expect(await response.json()).not.toHaveProperty('buildings');
    } finally {
      Reflect.deleteProperty(reference, 'remark');
    }
    expect(GET().status).toBe(200);
  });
});
