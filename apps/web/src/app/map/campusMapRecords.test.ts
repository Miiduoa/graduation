import { describe, expect, it } from 'vitest';
import { GeoPoint } from 'firebase/firestore';
import { parseCampusMapRecord } from '@campus/shared/src/campusMapRecords';

// Synthetic data, not a real campus location.
const place = { name: 'Fixture', lat: 10, lng: 20, schoolId: 'fixture' };

describe('campus map document identity', () => {
  it.each([' library', 'library ', '.', '..', 'library/room', '', 42, null])(
    'rejects malformed place and school IDs without normalizing (%s)', (id) => {
      expect(parseCampusMapRecord(id as string, place, 'fixture')).toBeNull();
      expect(parseCampusMapRecord('library', { ...place, schoolId: id }, id as string)).toBeNull();
    },
  );
  it('preserves a canonical identity and internal spaces', () => {
    expect(parseCampusMapRecord('library', place, 'fixture')?.id).toBe('library');
    expect(parseCampusMapRecord('Library A', place, 'fixture')?.id).toBe('Library A');
  });
  it('keeps foreign-school rejection and legacy behavior', () => {
    expect(() => parseCampusMapRecord('library', place, 'other')).toThrow('Invalid map school');
    expect(parseCampusMapRecord('library', { ...place, schoolId: undefined }, 'fixture')?.id).toBe('library');
    expect(parseCampusMapRecord('tw-nchu-poi-1', { name: '工程館', lat: 24.1234, lng: 120.789 }, 'tw-nchu')).toBeNull();
  });
});

// Conflicting coordinate aliases must not select an arbitrary published marker.
describe('campus map coordinate aliases', () => {
  it.each([
    { lat: 10, lng: 20, latitude: 11 },
    { lat: 10, lng: 20, longitude: 21 },
    { lat: 10, lng: 20, latitude: '10' },
    { lat: 10, lng: 20, longitude: Infinity },
  ])('rejects conflicting aliases in top-level and nested records (%j)', coordinates => {
    const base = { name: 'Fixture', schoolId: 'fixture' };
    expect(parseCampusMapRecord('library', { ...base, ...coordinates }, 'fixture')).toBeNull();
    expect(parseCampusMapRecord('library', { ...base, location: coordinates }, 'fixture')).toBeNull();
    expect(parseCampusMapRecord('library', { ...base, coordinates }, 'fixture')).toBeNull();
  });
  it.each([
    { lat: 10, lng: 20 },
    { latitude: 10, longitude: 20 },
    { lat: 10, lng: 20, latitude: 10, longitude: 20 },
    { lat: null, lng: null, latitude: 10, longitude: 20 },
  ])('retains unambiguous and legacy coordinates (%j)', coordinates => {
    expect(parseCampusMapRecord('library', { name: 'Fixture', ...coordinates }, 'fixture'))
      .toMatchObject({ lat: 10, lng: 20 });
  });
});

// Distinct storage containers must agree, not merely aliases within one object.
describe('campus map coordinate containers', () => {
  const point = { lat: 10, lng: 20 };
  it.each([
    { ...point, location: { lat: 11, lng: 20 } },
    { ...point, coordinates: { lat: 10, lng: 21 } },
    { location: point, coordinates: { lat: 11, lng: 20 } },
    { ...point, location: point, coordinates: { latitude: 10, longitude: 21 } },
    { ...point, location: { lat: 10 } },
    { location: point, coordinates: { lat: 10, lng: 20, latitude: 11 } },
    { ...point, coordinates: { lat: 10, lng: '20' } },
    { lat: 10, location: point },
    { location: { lat: 10 }, coordinates: point },
    { location: { lat: null, lng: null }, coordinates: point },
  ])('rejects conflicting or incomplete coordinate claims (%j)', raw => {
    expect(parseCampusMapRecord('library', { name: 'Fixture', ...raw }, 'fixture')).toBeNull();
  });
  it.each([
    { ...point, location: point, coordinates: { latitude: 10, longitude: 20 } },
    { location: point, coordinates: { latitude: 10, longitude: 20 } },
    { ...point, location: { label: 'Fixture' } },
    { coordinates: point },
    { location: point },
    { location: { label: 'Fixture' }, coordinates: point },
    { location: {}, coordinates: point },
    { location: point, coordinates: { label: 'Fixture' } },
  ])('preserves matching claims and existing formats (%j)', raw => {
    expect(parseCampusMapRecord('library', { name: 'Fixture', ...raw }, 'fixture'))
      .toMatchObject(point);
  });
});

describe('Firestore GeoPoint coordinate claims', () => {
  const point = { lat: 10, lng: 20 };
  const geo = new GeoPoint(10, 20);
  it.each([
    { coordinates: geo },
    { location: geo },
    { ...point, coordinates: geo },
    { location: { label: 'Fixture' }, coordinates: geo },
    { location: geo, coordinates: new GeoPoint(10, 20) },
  ])('preserves valid SDK getter claims (%j)', raw => {
    expect(parseCampusMapRecord('library', { name: 'Fixture', ...raw }, 'fixture'))
      .toMatchObject(point);
  });
  it.each([
    { ...point, coordinates: new GeoPoint(11, 20) },
    { ...point, location: new GeoPoint(10, 21) },
    { location: geo, coordinates: new GeoPoint(10, 21) },
    { lat: 10, coordinates: geo },
    { ...point, coordinates: new class { get latitude() { return 10; } }() },
  ])('rejects conflicting or incomplete SDK getter claims (%j)', raw => {
    expect(parseCampusMapRecord('library', { name: 'Fixture', ...raw }, 'fixture')).toBeNull();
  });
  it('does not count inherited data properties as nested coordinate claims', () => {
    const coordinates = Object.create({ latitude: 11, longitude: 21 });
    expect(parseCampusMapRecord('library', { name: 'Fixture', ...point, coordinates }, 'fixture'))
      .toMatchObject(point);
  });
  it('does not complete a top-level claim with inherited coordinates', () => {
    const data = Object.assign(Object.create({ longitude: 20 }), { name: 'Fixture', lat: 10 });
    expect(parseCampusMapRecord('library', data, 'fixture')).toBeNull();
  });
});
