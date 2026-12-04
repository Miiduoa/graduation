import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';
import reference from '@/app/map/fixtures/providence-remaining-osm-reference-20261203.json';
import { parseProvidenceRemainingReference, hasProvidenceRemainingOutline } from '@/app/map/providenceRemainingReference';
import { parseProvidenceHistoricalReference } from '@/app/map/providenceHistoricalReference';
import { parseProvidenceFootprintSnapshot, parseProvidenceOsmFullWayExport } from '@/app/map/providenceFootprints';

const now = Date.parse('2026-12-04T00:00:00Z');
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('independent remaining Providence historical outline endpoint', () => {
  it('serves eight exact dated outlines without network or live claims', async () => {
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
    expect(body.buildings).toHaveLength(8);
    expect(body.buildings.map((b: { poiId: string }) => b.poiId).sort()).toEqual(
      ['pu-chapel', 'pu-gym', 'pu-jingyuan', 'pu-monastery', 'pu-pool', 'pu-sigao', 'pu-yiyuan', 'pu-zhishan']);
    expect(body.buildings.reduce((n: number, b: { outline: unknown[] }) => n + b.outline.length, 0)).toBe(58);
    expect(parseProvidenceRemainingReference(body, now)?.buildings).toEqual(body.buildings);
    expect(parseProvidenceHistoricalReference(body, now)).toBeNull();
    expect(parseProvidenceFootprintSnapshot({ ...body, fetchedAt: new Date(now).toISOString(), stale: false }, now)).toBeNull();
    expect(hasProvidenceRemainingOutline('pu-zhishan')).toBe(true);
    expect(hasProvidenceRemainingOutline('pu-gelun')).toBe(false);
    expect(hasProvidenceRemainingOutline('other')).toBe(false);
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

  it('rejects mixed metadata, other school, invented heights and changed source revisions or geometry', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(now);
    const body = await GET().json();
    const [first, ...rest] = body.buildings;
    for (const patch of [
      { schoolId: 'other' }, { observedDate: '2026-12-01' },
      { expiresAt: '2026-12-11T00:00:00.000Z' }, { atomicSnapshot: true },
      { fieldVerified: true }, { attribution: '' }, { license: '' }, { remark: '' },
      { fetchedAt: new Date(now).toISOString() }, { osmBaseAt: null }, { stale: false },
      { buildings: rest }, { buildings: [rest[0], ...rest] },
      { buildings: [{ ...first, heightBasis: 'osm-tag', heightMeters: 20 }, ...rest] },
      { buildings: [{ ...first, osmVersion: first.osmVersion + 1 }, ...rest] },
      { buildings: [{ ...first, outline: [...first.outline.slice(1), first.outline[0]] }, ...rest] },
    ]) expect(parseProvidenceRemainingReference({ ...body, ...patch }, now)).toBeNull();
    expect(parseProvidenceRemainingReference(body, NaN)).toBeNull();
  });

  it('fails closed if the saved source is flagged as incomplete', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(now);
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
