import { describe, expect, it } from 'vitest';
import { buildCampusSpatialModel } from './campusSpatialModel';
import type { MapLocation } from './mapService';

const place = (id: string, lat: number, lng: number): MapLocation => ({
  id, name: `地點 ${id}`, category: '教學', description: '', lat, lng,
});

describe('campus spatial coordinates', () => {
  it('leaves an empty source unavailable instead of supplying a different campus', () => {
    expect(buildCampusSpatialModel([])).toEqual({
      points: [], extent: { width: 0, depth: 0 }, radius: 0,
      excludedCount: 0, unavailableReason: 'no-locations',
    });
  });

  it('keeps east and north in their geographic direction and distance in meters', () => {
    const model = buildCampusSpatialModel([
      place('origin', 24, 120), place('east', 24, 120.001), place('north', 24.001, 120),
    ]);
    const [origin, east, north] = model.points;
    expect(model.unavailableReason).toBeNull();
    expect(east.x - origin.x).toBeCloseTo(101.58, 1);
    expect(north.z - origin.z).toBeCloseTo(-111.195, 1);
    expect(Math.abs(north.x - origin.x)).toBeLessThan(0.01);
    expect(Math.abs(east.z - origin.z)).toBeLessThan(0.01);
    expect(model.extent.width).toBeCloseTo(101.58, 1);
    expect(model.extent.depth).toBeCloseTo(111.195, 1);
  });

  it('keeps co-located services at one point without inventing physical separation', () => {
    const library = { ...place('library', 24.226282, 120.581377), facilities: ['列印'] };
    const printer = place('printer', library.lat, library.lng);
    const model = buildCampusSpatialModel([library, printer]);
    expect(model.points).toHaveLength(2);
    expect(model.points[0].x).toBe(model.points[1].x);
    expect(model.points[0].z).toBe(model.points[1].z);
    expect(model.extent).toEqual({ width: 0, depth: 0 });
    expect(model.radius).toBeGreaterThan(0);
    expect(model.points[0].location).toBe(library);
    expect(library).toEqual({ ...place('library', 24.226282, 120.581377), facilities: ['列印'] });
  });

  it('rejects invalid coordinates and every ambiguous ID while preserving unrelated valid records', () => {
    const good = place('good', 24, 120);
    const model = buildCampusSpatialModel([
      place('bad-lat', 91, 120), place('bad-lng', 24, -181),
      place('nonfinite', NaN, 120), place('infinite', 24, Infinity),
      place('', 24, 120), { ...place('unnamed', 24, 120), name: ' ' },
      place('duplicate', NaN, 120), place('duplicate', 24, 120), place('duplicate', 24.001, 120.001), good,
    ]);
    expect(model.excludedCount).toBe(9);
    expect(model.points).toHaveLength(1);
    expect(model.points[0].location).toBe(good);
    expect(model.points[0].x).toBe(0);
    expect(model.points[0].z).toBe(0);
  });

  it('excludes conflicting IDs regardless of source order, including invalid duplicates', () => {
    const unique = place('unique', 24, 120);
    for (const duplicate of [place('same', 24.001, 120), place('same', 91, 120), place('same', 24, 120)]) {
      const original = place('same', 24, 120);
      for (const records of [[original, duplicate], [duplicate, original]]) {
        const model = buildCampusSpatialModel([...records, unique]);
        expect(model.points.map(point => point.id)).toEqual(['unique']);
        expect(model.excludedCount).toBe(2);
        expect(buildCampusSpatialModel(records).unavailableReason).toBe('no-locations');
      }
    }
  });

  it('excludes padded IDs and their canonical duplicates without moving unrelated places', () => {
    const unique = place('unique', 24, 120);
    const original = place('same', 24.001, 120.001);
    const baseline = buildCampusSpatialModel([unique]);
    for (const duplicate of [
      place(' same ', 24.002, 120.002),
      place('same\t', NaN, 120),
      place('\u3000same', 91, 120),
    ]) {
      for (const records of [[original, duplicate], [duplicate, original]]) {
        expect(buildCampusSpatialModel([...records, unique])).toEqual({
          ...baseline, excludedCount: 2,
        });
        expect(buildCampusSpatialModel(records).unavailableReason).toBe('no-locations');
      }
      expect(buildCampusSpatialModel([duplicate, unique])).toEqual({
        ...baseline, excludedCount: 1,
      });
    }
    // Preserve distinct valid IDs and original object identity.
    const similar = place('same-2', 24.001, 120.001);
    const points = buildCampusSpatialModel([original, similar]).points;
    expect(points.map(point => point.id)).toEqual(['same', 'same-2']);
    expect(points[0].location).toBe(original);
    expect(points[1].location).toBe(similar);
  });

  it.each(['.', '..', 'a/b', '/a', 'a/', 'a//b'])(
    'excludes invalid POI document ID %s without hiding or moving valid campus markers',
    (id) => {
      const valid = [place('a', 24, 120), place('b', 24.001, 120.001)];
      const baseline = buildCampusSpatialModel(valid);
      for (const malformed of [place(id, 24.0001, 120), place(id, 25, 121)]) {
        expect(buildCampusSpatialModel([malformed, ...valid])).toEqual({
          ...baseline, excludedCount: 1,
        });
      }
      expect(buildCampusSpatialModel([place(id, 24, 120)])).toEqual({
        points: [], extent: { width: 0, depth: 0 }, radius: 0,
        excludedCount: 1, unavailableReason: 'no-locations',
      });
    },
  );

  it.each(['pu-library', 'A.101', 'room..1', 'a_b', '教室', 'a-b'])(
    'retains valid document ID %s without rewriting it',
    (id) => {
      const record = place(id, 24, 120);
      const result = buildCampusSpatialModel([record]);
      expect(result.excludedCount).toBe(0);
      expect(result.points[0].id).toBe(id);
      expect(result.points[0].location).toBe(record);
    },
  );

  it('keeps malformed display fields out of the spatial scene without moving valid places', () => {
    const valid = [place('a', 24, 120), place('b', 24.001, 120.001)];
    const badFields = [
      { category: {} }, { category: undefined }, { description: {} },
      { building: 12 }, { floor: [] }, { facilities: '列印' },
      { facilities: ['列印', {}] },
    ];
    const malformed = badFields.map((fields, index) => ({
      ...place(`invalid-${index}`, 25, 121), ...fields,
    }) as unknown as MapLocation);
    const original = buildCampusSpatialModel(valid);
    const result = buildCampusSpatialModel([...malformed, ...valid]);
    expect(result).toEqual({ ...original, excludedCount: malformed.length });
    expect(buildCampusSpatialModel(malformed).unavailableReason).toBe('no-locations');
  });

  it('isolates malformed rows and sparse facility lists without moving valid places', () => {
    const valid = [place('a', 24, 120), place('b', 24.001, 120.001)];
    const original = buildCampusSpatialModel(valid);
    const malformed = [
      null, undefined, 42, 'invalid', [], {},
      { ...place('sparse-facilities', 24, 120), facilities: new Array<string>(1) },
    ];
    for (const row of malformed) {
      const result = buildCampusSpatialModel([row, ...valid] as unknown as MapLocation[]);
      expect(result).toEqual({ ...original, excludedCount: 1 });
      expect(buildCampusSpatialModel([row] as unknown as MapLocation[]).unavailableReason).toBe('no-locations');
    }
    const sparse = new Array<MapLocation>(1);
    sparse.push(...valid);
    expect(buildCampusSpatialModel(sparse)).toEqual({ ...original, excludedCount: 1 });
    const duplicate = { ...valid[0], facilities: new Array<string>(1) };
    expect(buildCampusSpatialModel([duplicate, ...valid]).points.map(p => p.id)).toEqual(['b']);
  });

  it('does not allow a malformed duplicate to authorize the other record', () => {
    const valid = place('duplicate', 24, 120);
    const malformed = { ...valid, building: 12 } as unknown as MapLocation;
    const other = place('other', 24.001, 120.001);
    for (const records of [[valid, malformed, other], [malformed, valid, other]]) {
      const result = buildCampusSpatialModel(records);
      expect(result.points.map((point) => point.id)).toEqual(['other']);
      expect(result.excludedCount).toBe(2);
    }
  });

  it('preserves valid optional display fields and empty text fallbacks', () => {
    const record = { ...place('valid', 24, 120), category: '', description: '',
      building: '教學樓', floor: '2', facilities: ['列印'] };
    expect(buildCampusSpatialModel([record]).points[0].location).toBe(record);
  });

  it('ignores a zero-origin placeholder without hiding real campus places', () => {
    const nearby = [
      place('library', 24.226282, 120.581377),
      place('admin', 24.226939, 120.583587),
    ];
    const original = buildCampusSpatialModel(nearby);
    const withPlaceholder = buildCampusSpatialModel([place('unlocated', 0, 0), ...nearby]);
    expect(withPlaceholder.unavailableReason).toBeNull();
    expect(withPlaceholder.excludedCount).toBe(1);
    // A missing-GPS placeholder must not shift the geographic center, camera
    // framing or measured position of any sourced campus marker.
    expect(withPlaceholder.points).toEqual(original.points);
    expect(withPlaceholder.extent).toEqual(original.extent);
    expect(withPlaceholder.radius).toBe(original.radius);
    expect(buildCampusSpatialModel([place('unlocated', 0, 0)])).toEqual({
      points: [], extent: { width: 0, depth: 0 }, radius: 0,
      excludedCount: 1, unavailableReason: 'no-locations',
    });
  });

  it('retains real near-equatorial or near-prime-meridian coordinates', () => {
    const model = buildCampusSpatialModel([
      place('equator', 0, 0.001), place('meridian', 0.001, 0),
    ]);
    expect(model.unavailableReason).toBeNull();
    expect(model.excludedCount).toBe(0);
    expect(model.points).toHaveLength(2);
  });

  it('does not stretch an existing pair of places to fill the view when another place arrives', () => {
    const original = [place('a', 24, 120), place('b', 24.002, 120.002)];
    const pair = buildCampusSpatialModel(original).points;
    const expanded = buildCampusSpatialModel([...original, place('c', 24.01, 120.01)]).points;
    const distance = (points: typeof pair) => Math.hypot(points[1].x - points[0].x, points[1].z - points[0].z);
    expect(Math.abs(distance(pair) - distance(expanded))).toBeLessThan(0.01);
  });

  it('projects nearby places across the date line together', () => {
    const model = buildCampusSpatialModel([
      place('west', 0, 179.999), place('east', 0, -179.999),
    ]);
    expect(model.unavailableReason).toBeNull();
    expect(model.points[1].x - model.points[0].x).toBeCloseTo(222.39, 1);
    expect(model.extent.width).toBeLessThan(300);
    expect(model.extent.depth).toBe(0);
  });

  it('returns an explicit limitation for distant campuses rather than dropping remote places', () => {
    const model = buildCampusSpatialModel([place('south', 24, 120), place('north', 25, 121)]);
    expect(model.unavailableReason).toBe('area-too-large');
    expect(model.points).toEqual([]);
    expect(model.excludedCount).toBe(0);
  });

  it('handles antipodal data and very high latitude without invalid projected numbers', () => {
    // (0, 0) is reserved as a missing-location sentinel; use an actual
    // antipodal pair to exercise the projection's distant-campus guard.
    expect(buildCampusSpatialModel([place('a', 5, 15), place('b', -5, -165)]).unavailableReason)
      .toBe('area-too-large');
    const polar = buildCampusSpatialModel([place('a', 89.999, 0), place('b', 89.999, 90)]);
    expect(polar.unavailableReason).toBeNull();
    expect(polar.points.every((point) => Number.isFinite(point.x) && Number.isFinite(point.z))).toBe(true);
    expect(polar.radius).toBeLessThan(200);
  });
});
