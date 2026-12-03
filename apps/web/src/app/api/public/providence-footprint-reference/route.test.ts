import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from './route';
import sourceReference from '@/app/map/fixtures/providence-osm-reference-20261201.json';
import { isProvidenceReferenceAvailable, parseProvidenceHistoricalReference, subscribeProvidenceReferenceAvailability } from '@/app/map/providenceHistoricalReference';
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

describe('dated reference availability in a visible browser', () => {
  it('suspends on pagehide even while visible, reconciles on pageshow and ignores a queued tick after disposal', () => {
    const start = Date.parse('2026-12-01T00:00:00Z');
    const end = Date.parse('2026-12-08T00:00:00Z');
    let now = start + 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    let pending: (() => void) | undefined;
    const browser = Object.assign(new EventTarget(), {
      setTimeout: vi.fn((callback: () => void, _delay: number) => { pending = callback; return 1; }),
      clearTimeout: vi.fn(() => { pending = undefined; }),
    });
    const page = Object.assign(new EventTarget(), { hidden: false });
    vi.stubGlobal('window', browser);
    vi.stubGlobal('document', page);
    const states: boolean[] = [];
    const dispose = subscribeProvidenceReferenceAvailability(() => {
      states.push(isProvidenceReferenceAvailable());
    });
    try {
      expect(states).toEqual([true]);
      const queued = pending;
      expect(queued).toBeDefined();
      browser.dispatchEvent(new Event('pagehide'));
      expect(page.hidden).toBe(false);
      expect(pending).toBeUndefined();
      const scheduled = browser.setTimeout.mock.calls.length;
      queued?.();
      browser.dispatchEvent(new Event('focus'));
      page.dispatchEvent(new Event('visibilitychange'));
      expect(browser.setTimeout).toHaveBeenCalledTimes(scheduled);
      expect(states).toEqual([true]);

      now = end;
      browser.dispatchEvent(new Event('pageshow'));
      expect(states).toEqual([true, false]);
      expect(pending).toBeUndefined();

      now = end - 1000;
      browser.dispatchEvent(new Event('focus'));
      expect(states.at(-1)).toBe(true);
      expect(browser.setTimeout).toHaveBeenLastCalledWith(expect.any(Function), 1000);
      const lateTick = pending;
      dispose();
      const count = states.length;
      const afterDispose = browser.setTimeout.mock.calls.length;
      lateTick?.();
      browser.dispatchEvent(new Event('pagehide'));
      browser.dispatchEvent(new Event('pageshow'));
      browser.dispatchEvent(new Event('focus'));
      page.dispatchEvent(new Event('visibilitychange'));
      expect(states).toHaveLength(count);
      expect(browser.setTimeout).toHaveBeenCalledTimes(afterDispose);
      expect(pending).toBeUndefined();
    } finally {
      dispose();
    }
  });

  it('rechecks a clock jump within 30 seconds, pauses in the background and removes timers/listeners on disposal', () => {
    const start = Date.parse('2026-12-01T00:00:00Z');
    const end = Date.parse('2026-12-08T00:00:00Z');
    let now = start + 1000;
    vi.spyOn(Date, 'now').mockImplementation(() => now);
    let pending: (() => void) | undefined;
    const browser = Object.assign(new EventTarget(), {
      setTimeout: vi.fn((callback: () => void, _delay: number) => { pending = callback; return 1; }),
      clearTimeout: vi.fn(() => { pending = undefined; }),
    });
    const page = Object.assign(new EventTarget(), { hidden: false });
    vi.stubGlobal('window', browser);
    vi.stubGlobal('document', page);
    const states: boolean[] = [];
    const dispose = subscribeProvidenceReferenceAvailability(() => {
      states.push(isProvidenceReferenceAvailable());
    });
    try {
      expect(states.at(-1)).toBe(true);
      expect(browser.setTimeout).toHaveBeenLastCalledWith(expect.any(Function), 30_000);
      // Wall-clock jumps do not advance a previously scheduled elapsed timer.
      now = end + 1;
      pending?.();
      expect(states.at(-1)).toBe(false);
      expect(pending).toBeUndefined();

      now = end - 500;
      browser.dispatchEvent(new Event('focus'));
      expect(states.at(-1)).toBe(true);
      expect(browser.setTimeout).toHaveBeenLastCalledWith(expect.any(Function), 500);
      page.hidden = true;
      page.dispatchEvent(new Event('visibilitychange'));
      expect(pending).toBeUndefined();
      now = end;
      page.hidden = false;
      page.dispatchEvent(new Event('visibilitychange'));
      expect(states.at(-1)).toBe(false);
      expect(pending).toBeUndefined();

      now = start - 1000;
      browser.dispatchEvent(new Event('pageshow'));
      expect(states.at(-1)).toBe(false);
      expect(browser.setTimeout).toHaveBeenLastCalledWith(expect.any(Function), 1000);
      now = start;
      pending?.();
      expect(states.at(-1)).toBe(true);
      expect(browser.setTimeout).toHaveBeenLastCalledWith(expect.any(Function), 30_000);
    } finally {
      dispose();
    }
    expect(pending).toBeUndefined();
    const count = states.length;
    browser.dispatchEvent(new Event('focus'));
    browser.dispatchEvent(new Event('pageshow'));
    page.dispatchEvent(new Event('visibilitychange'));
    expect(states).toHaveLength(count);
  });
});
