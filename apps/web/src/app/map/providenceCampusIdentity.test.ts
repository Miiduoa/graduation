import { describe, expect, it } from 'vitest';
import {
  PROVIDENCE_BUS_STOPS,
  PROVIDENCE_CAMPUS_PLACES,
  providencePlaceSourceUrl,
  isProvidencePendingVerification,
  providencePublishedDepartmentSearchTerms,
  providencePublishedDepartmentFloorSearchTerms,
  withProvidenceCampusPlaces,
  type CampusMapPlaceLike,
} from './providenceCampus';

const library = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-library')!;

describe('Providence map runtime identity', () => {
  it.each([
    { lat: String(library.lat) },
    { lng: String(library.lng) },
    { lat: [library.lat] },
    { lng: [library.lng] },
    { lat: NaN },
    { lng: Infinity },
    { lat: 91 },
    { lng: 181 },
    { building: 0 },
    { floor: false },
    { floor: {} },
    { building: null },
  ])('withholds official references for malformed identity: %o', (override) => {
    // Simulate unvalidated legacy/cache records, not valid TypeScript inputs.
    const location = { ...library, description: '', ...override } as unknown as CampusMapPlaceLike;
    expect(providencePlaceSourceUrl('pu', location)).toBeNull();
    expect(providencePublishedDepartmentSearchTerms('pu', location)).toEqual([]);
    expect(providencePublishedDepartmentFloorSearchTerms('pu', location, '2')).toEqual([]);
    expect(withProvidenceCampusPlaces('pu', [location]).find((p) => p.id === library.id))
      .toEqual(location);
  });

  it.each([null, undefined, [], 0, 'pu-library'])('withholds provenance for a missing or non-record marker: %o', (value) => {
    const marker = value as unknown as CampusMapPlaceLike;
    expect(providencePlaceSourceUrl('pu', marker)).toBeNull();
    expect(isProvidencePendingVerification('pu', marker)).toBe(false);
    expect(providencePublishedDepartmentSearchTerms('pu', marker)).toEqual([]);
    expect(providencePublishedDepartmentFloorSearchTerms('pu', marker, '2')).toEqual([]);
  });

  it('does not hide a bundled stop behind partially populated stop IDs', () => {
    const stop = PROVIDENCE_BUS_STOPS.find((entry) => entry.transitStopIds?.length)!;
    const ids = [...stop.transitStopIds!];
    const valid = { ...stop, id: 'live-stop', transitStopIds: ids };
    const sparse = [...ids];
    sparse.length += 1;
    expect(withProvidenceCampusPlaces('pu', [valid]).some((p) => p.id === stop.id)).toBe(false);
    expect(withProvidenceCampusPlaces('pu', [{ ...valid, transitStopIds: sparse } as typeof valid])
      .some((p) => p.id === stop.id)).toBe(true);
  });

  it('retains valid places when a cache contains missing or unrenderable rows', () => {
    const valid = { ...library, description: '' };
    const mixed = [null, undefined, [], { id: 'bad-name', name: 42 },
      { id: '', name: 'Bad ID' }, { id: 'blank-name', name: ' ' }, valid];
    const places = withProvidenceCampusPlaces('pu', mixed as unknown as CampusMapPlaceLike[]);
    expect(places.find((p) => p.id === library.id)?.description).toContain('數位學習中心');
    expect(places.every((p) => typeof p.name === 'string' && p.name.trim() && p.id.trim())).toBe(true);
    expect(places.filter((p) => p.category !== '公車站').map((p) => p.id)).toEqual([library.id]);
  });

  it('does not treat an invalid nonempty cache as a confirmed empty server catalog', () => {
    const invalid = [null, undefined] as unknown as CampusMapPlaceLike[];
    expect(withProvidenceCampusPlaces('pu', invalid).map((p) => p.id).sort())
      .toEqual(PROVIDENCE_BUS_STOPS.map((p) => p.id).sort());
    expect(withProvidenceCampusPlaces('pu', []).some((p) => p.id === library.id)).toBe(true);
    expect(withProvidenceCampusPlaces('other-school', invalid)).toEqual(invalid);
  });

  it('withholds published descriptions when an ID is ambiguous', () => {
    const place = { ...library, description: '' };
    const duplicate = { ...place, name: 'Conflicting marker' };
    const results = withProvidenceCampusPlaces('pu', [place, duplicate]);
    expect(results.filter((p) => p.id === library.id)).toHaveLength(2);
    expect(results.filter((p) => p.id === library.id).every((p) => p.description === '')).toBe(true);
  });

  it('retains legitimate numeric coordinates, blank labels and school isolation', () => {
    const location = { ...library, description: '', building: ' ', floor: '' };
    expect(providencePlaceSourceUrl('pu', location)).toBe(library.sourceUrl);
    expect(providencePublishedDepartmentSearchTerms('pu', location)).toContain('數位學習中心');
    expect(providencePublishedDepartmentFloorSearchTerms('pu', location, '2')).toContain('數位學習中心');
    expect(providencePlaceSourceUrl('other-school', location)).toBeNull();
    expect(providencePublishedDepartmentSearchTerms('other-school', location)).toEqual([]);
    expect(withProvidenceCampusPlaces('other-school', [location])).toEqual([location]);
  });

  it.each([
    { lat: NaN }, { lng: Infinity }, { lat: 91 }, { lng: -181 },
    { lat: undefined }, { lng: '120.577034' }, { lat: null },
  ])('restores the dated stop for an unrenderable same-ID cache row: %o', (override) => {
    const stop = PROVIDENCE_BUS_STOPS[0]!;
    const invalid = { ...stop, ...override } as unknown as CampusMapPlaceLike;
    const places = withProvidenceCampusPlaces('pu', [invalid]);
    expect(places.filter((p) => p.id === stop.id)).toEqual([stop]);
    expect(withProvidenceCampusPlaces('other-school', [invalid])).toEqual([invalid]);
    expect(places.some((p) => p.id === library.id)).toBe(false);
  });

  it('keeps a renderable same-ID server stop authoritative, even if moved', () => {
    const stop = PROVIDENCE_BUS_STOPS[0]!;
    const live = { ...stop, lat: stop.lat + 0.001, description: 'server update' };
    expect(withProvidenceCampusPlaces('pu', [live]).filter((p) => p.id === stop.id))
      .toEqual([live]);
  });

  it('does not hide a bundled bus stop behind a malformed numeric-string coordinate', () => {
    const stop = PROVIDENCE_BUS_STOPS[0]!;
    const { transitStopIds: _ids, ...legacy } = stop;
    const valid = { ...legacy, id: 'legacy-stop' };
    const invalid = { ...valid, lng: String(stop.lng) } as unknown as CampusMapPlaceLike;
    expect(withProvidenceCampusPlaces('pu', [valid]).some((p) => p.id === stop.id)).toBe(false);
    expect(withProvidenceCampusPlaces('pu', [invalid]).some((p) => p.id === stop.id)).toBe(true);
  });
  it('withholds dated stop provenance when explicit directional IDs disagree', () => {
    const stop = PROVIDENCE_BUS_STOPS.find((entry) => (entry.transitStopIds?.length ?? 0) > 1)!;
    const ids = [...stop.transitStopIds!];
    const sparse = [...ids];
    delete sparse[0];
    const overrides: unknown[] = [
      undefined, null, 'not-an-array', [], ids.slice(1),
      [ids[0], ids[0]], ['unknown-direction', ...ids.slice(1)],
      [...ids, 'unknown-direction'], sparse,
    ];
    for (const transitStopIds of overrides) {
      const marker = { ...stop, transitStopIds } as unknown as CampusMapPlaceLike;
      expect(providencePlaceSourceUrl('pu', marker)).toBeNull();
      // Withholding the source must not delete or replace an otherwise valid live row.
      expect(withProvidenceCampusPlaces('pu', [marker]).filter((p) => p.id === stop.id))
        .toEqual([marker]);
    }
  });

  it('retains dated stop provenance for reordered exact IDs and legacy rows without IDs', () => {
    const stop = PROVIDENCE_BUS_STOPS.find((entry) => (entry.transitStopIds?.length ?? 0) > 1)!;
    const { transitStopIds, ...legacy } = stop;
    const reordered = { ...stop, transitStopIds: [...transitStopIds!].reverse() };
    expect(providencePlaceSourceUrl('pu', reordered)).toBe(stop.sourceUrl);
    expect(providencePlaceSourceUrl('pu', legacy)).toBe(stop.sourceUrl);
    expect(providencePlaceSourceUrl('other-school', reordered)).toBeNull();
  });

});
