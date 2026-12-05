import { expect, it } from 'vitest';
import { PROVIDENCE_CAMPUS_PLACES, type CampusMapPlaceLike } from '@campus/shared/src/providenceCampus';
import { providenceEntranceReference } from '@campus/shared/src/providenceEntranceReferences';

const place = (id: string) => PROVIDENCE_CAMPUS_PLACES.find((entry) => entry.id === id)!;
const hall = place('pu-gelun');

it.each([
  ['pu-zhugu', '主顧樓', 4, ['1 樓西側']],
  ['pu-renyuan', '教學大樓(任垣樓)', 4, ['1 樓中央']],
  ['pu-gelun', '食營實習大樓(格倫樓)', 3, ['1 樓南側', '3 樓東側']],
  ['pu-wenxing', '行政大樓(文興樓)', 3, ['1 樓南側', '1 樓東南側']],
  ['pu-boduo', '文學院(伯鐸樓)', 2, ['1 樓東側', '1 樓北側']],
  ['pu-fangji', '生態館(方濟樓)', 3, ['2 樓南側']],
] as const)('keeps the exact published exit column and PDF page for %s', (id, name, page, positions) => {
  const result = providenceEntranceReference('pu', place(id), PROVIDENCE_CAMPUS_PLACES);
  expect(result).toEqual({
    sourceBuildingName: name, page, positions,
    sourceUrl: `https://osasse.pu.edu.tw/var/file/155/1155/img/9/766567062.pdf#page=${page}`,
    retrievedAt: '2026-12-04', sourceUpdatedAt: null,
  });
  // A text reference has no geometry, route, surveyed timestamp or access grant.
  expect(Object.isFrozen(result)).toBe(true);
  expect(Object.isFrozen(result!.positions)).toBe(true);
});

it.each(['other-campus', 'all', '', 'pu-other'])('withholds Providence text for school %s', (school) => {
  expect(providenceEntranceReference(school, hall, [hall])).toBeNull();
});

it('uses the known public-school alias without rewriting the current catalogue', () => {
  expect(providenceEntranceReference('tw-pu', hall, [hall]))
    .toEqual(providenceEntranceReference('pu', hall, [hall]));
});

it.each(['pu-library', 'pu-siyuan', 'pu-jingan', 'pu-gate-osm', 'pu-parking-p1'])(
  'does not infer an entrance for an unmapped or ambiguously grouped place %s', (id) => {
    expect(providenceEntranceReference('pu', place(id), PROVIDENCE_CAMPUS_PLACES)).toBeNull();
  },
);

it.each([
  { id: 'other-gelun' },
  { name: '另一棟校舍' },
  { category: '公車站' },
  { lat: hall.lat + 0.01 },
  { lng: hall.lng + 0.01 },
  { lat: NaN },
  { floor: '3F' },
  { building: '另一棟校舍' },
] as Partial<CampusMapPlaceLike>[])('rejects a reused or changed source identity %j', (change) => {
  const changed = { ...hall, ...change };
  expect(providenceEntranceReference('pu', changed, [changed])).toBeNull();
  expect(providenceEntranceReference('pu', hall, [changed])).toBeNull();
});

it('withdraws the reference for a removed, duplicated or replaced current selection', () => {
  expect(providenceEntranceReference('pu', hall, [])).toBeNull();
  expect(providenceEntranceReference('pu', hall, [hall, { ...hall }])).toBeNull();
  expect(providenceEntranceReference('pu', hall, [hall, { ...hall, name: '衝突地點' }])).toBeNull();
  // Even a still-sourced nearby correction must invalidate the old selection.
  const corrected = { ...hall, lat: hall.lat + 0.00001 };
  expect(providenceEntranceReference('pu', hall, [corrected])).toBeNull();
  expect(providenceEntranceReference('pu', corrected, [corrected])?.positions)
    .toEqual(['1 樓南側', '3 樓東側']);
});

it('accepts harmless description and blank optional-label normalization without changing the marker', () => {
  const current = { ...hall, description: '校方補充說明', building: ' ', floor: '' };
  const before = JSON.stringify(current);
  expect(providenceEntranceReference('pu', current, [current])?.sourceBuildingName)
    .toBe('食營實習大樓(格倫樓)');
  expect(JSON.stringify(current)).toBe(before);
  expect(providenceEntranceReference('pu', hall, [current])).toEqual(
    providenceEntranceReference('pu', hall, [hall]),
  );
});
