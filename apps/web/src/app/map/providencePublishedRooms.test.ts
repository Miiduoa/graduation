import { expect, it } from 'vitest';
import { resolveCampusClassroom } from '@campus/shared/src/campusClassroomLookup';
import { PROVIDENCE_CAMPUS_PLACES } from '@campus/shared/src/providenceCampus';

const hall = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-gelun')!;

// Explicit teaching-space codes published by the two departments.
// These are search aliases to the existing outdoor marker, not room locations.
const publishedCodes = [
  'G113', 'G127', 'G215', 'G307', 'G325', 'G327',
  'G402', 'G412', 'G415', 'G417', 'G511', 'G513',
  '格501', '格502', '格504', '格506', '格512', '格516', '格518',
  '格602', '格604', '格606', '格608', '格610', '格614', '格616',
];

it.each(publishedCodes)('resolves published room %s to its sourced building only', (query) => {
  const result = resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES });
  expect(result.status).toBe('matched');
  expect(result.matchKind).toBe('alias');
  expect(result.matches).toEqual([hall]);
  expect(result.matches[0]).toBe(hall);
  expect(resolveCampusClassroom({ schoolId: 'other-campus', query, locations: [hall] }).status)
    .toBe('unmatched');
});

it.each(['ｇ４１２', '格６０８', '  g415  '])('normalizes copied published code %s', (query) => {
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [hall] }).matches).toEqual([hall]);
});

it.each(['G999', 'G217', 'G412A', 'G4F', 'G412 3F', '格999', '格608/格606'])(
  'does not extrapolate a published code into an unverified room: %s', (query) => {
    expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [hall] }).status)
      .toBe('unmatched');
  },
);

it.each(['G412', '格608'])('rejects changed identity, duplicate ID and public name collision for %s', (query) => {
  const resolve = (locations: typeof PROVIDENCE_CAMPUS_PLACES | readonly (typeof hall)[]) =>
    resolveCampusClassroom({ schoolId: 'pu', query, locations });
  expect(resolve([{ ...hall, lat: hall.lat + 1 }]).status).toBe('unmatched');
  expect(resolve([{ ...hall, name: '其他校舍' }]).status).toBe('unmatched');
  expect(resolve([hall, { ...hall, lat: hall.lat + 1 }]).status).toBe('unmatched');
  const collision = { ...hall, id: 'synthetic-public-room-name', name: query, category: '公車站' };
  expect(resolveCampusClassroom({
    schoolId: 'pu', query, locations: [hall], publicNameLocations: [hall, collision],
  }).status).toBe('unmatched');
});
