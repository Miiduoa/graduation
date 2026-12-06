import { describe, expect, it } from 'vitest';
import {
  PROVIDENCE_BUS_STOPS,
  PROVIDENCE_CAMPUS_PLACES,
  providencePlaceSourceUrl,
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

  it('retains legitimate numeric coordinates, blank labels and school isolation', () => {
    const location = { ...library, description: '', building: ' ', floor: '' };
    expect(providencePlaceSourceUrl('pu', location)).toBe(library.sourceUrl);
    expect(providencePublishedDepartmentSearchTerms('pu', location)).toContain('數位學習中心');
    expect(providencePublishedDepartmentFloorSearchTerms('pu', location, '2')).toContain('數位學習中心');
    expect(providencePlaceSourceUrl('other-school', location)).toBeNull();
    expect(providencePublishedDepartmentSearchTerms('other-school', location)).toEqual([]);
    expect(withProvidenceCampusPlaces('other-school', [location])).toEqual([location]);
  });

  it('does not hide a bundled bus stop behind a malformed numeric-string coordinate', () => {
    const stop = PROVIDENCE_BUS_STOPS[0]!;
    const { transitStopIds: _ids, ...legacy } = stop;
    const valid = { ...legacy, id: 'legacy-stop' };
    const invalid = { ...valid, lat: String(stop.lat) } as unknown as CampusMapPlaceLike;
    expect(withProvidenceCampusPlaces('pu', [valid]).some((p) => p.id === stop.id)).toBe(false);
    expect(withProvidenceCampusPlaces('pu', [invalid]).some((p) => p.id === stop.id)).toBe(true);
  });
});
