import { expect, it } from 'vitest';
import { resolveCampusClassroom } from '@campus/shared/src/campusClassroomLookup';
import { PROVIDENCE_CAMPUS_PLACES } from '@campus/shared/src/providenceCampus';

const hall = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-gelun')!;

// Explicit teaching-space and department-office codes published by the two departments.
// These are search aliases to the existing outdoor marker, not room locations.
const publishedCodes = [
  'G102', 'G113', 'G127', 'G215', 'G217', 'G219', 'G307', 'G325', 'G327',
  'G402', 'G412', 'G415', 'G417', 'G511', 'G513',
  '格501', '格502', '格504', '格506', '格512', '格516', '格518',
  '格602', '格603', '格604', '格606', '格608', '格610', '格614', '格616',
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

it.each(['ｇ４１２', '格６０８', '  g415  ', 'ｇ２１７', '格６０３'])('normalizes copied published code %s', (query) => {
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [hall] }).matches).toEqual([hall]);
});

it.each(['G999', 'G218', 'G412A', 'G4F', 'G412 3F', '格999', '格608/格606', '217', 'G217/G219', '格603A'])(
  'does not extrapolate a published code into an unverified room: %s', (query) => {
    expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [hall] }).status)
      .toBe('unmatched');
  },
);

it.each(['G412', '格608', 'G217', '格603'])('rejects changed identity, duplicate ID and public name collision for %s', (query) => {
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

// Official venue list, revision 2026-09-02, p.3. Exact lookup-only labels.
const publishedVenues = [
  ['任垣講堂', 'pu-renyuan'],
  ['任垣樓441創客工作室', 'pu-renyuan'],
  ['任垣樓 441 創客工作室', 'pu-renyuan'],
  ['3C-308', 'pu-renyuan'],
  ['任垣樓3C-308創新學習教室', 'pu-renyuan'],
  ['任垣樓 3C-308 創新學習教室', 'pu-renyuan'],
  ['伯鐸樓101小劇場', 'pu-boduo'],
  ['伯鐸樓 101 小劇場', 'pu-boduo'],
  ['主顧樓115演講廳', 'pu-zhugu'],
  ['主顧樓 115 演講廳', 'pu-zhugu'],
  ['靜安樓101演講廳', 'pu-jingan'],
  ['靜安樓 101 演講廳', 'pu-jingan'],
  ['思源樓113演講廳', 'pu-siyuan'],
  ['思源樓 113 演講廳', 'pu-siyuan'],
  ['文興樓一樓會議廳', 'pu-wenxing'],
  ['３ｃ－３０８', 'pu-renyuan'],
] as const;

it.each(publishedVenues)('recognizes official venue %s without inventing an indoor destination', (query, id) => {
  const expected = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === id)!;
  const result = resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES });
  expect(result.status).toBe('matched');
  expect(result.matchKind).toBe('alias');
  expect(result.matches[0]).toBe(expected);
  expect(result.matches).toHaveLength(1);
  expect(resolveCampusClassroom({ schoolId: 'other-campus', query, locations: [expected] }).status)
    .toBe('unmatched');
});

it.each(['3C-309', '3C-308A', '創新學習教室', '演講廳', '441', '任垣講堂 999'])(
  'does not extrapolate a published venue into %s',
  (query) => {
    expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES }).status)
      .toBe('unmatched');
  },
);

it('retains source identity and the public-name collision guard for 3C-308', () => {
  const expected = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-renyuan')!;
  const query = '3C-308';
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [{ ...expected, lat: expected.lat + 1 }] }).status)
    .toBe('unmatched');
  const collision = { ...expected, id: 'synthetic-venue-collision', name: query, category: '公車站' };
  expect(resolveCampusClassroom({
    schoolId: 'pu', query, locations: [expected], publicNameLocations: [expected, collision],
  }).status).toBe('unmatched');
});

/** OITS room booking/hardware lists and the 2026-09-02 venue rules.
 * These are exact public search labels, not an indoor room catalog. */
const oitsCodes = [
  ['計107', 'pu-renyuan'], ['計201', 'pu-renyuan'], ['計203', 'pu-renyuan'],
  ['計205', 'pu-renyuan'], ['計206', 'pu-renyuan'], ['計208', 'pu-renyuan'],
  ['計301', 'pu-renyuan'], ['計303', 'pu-renyuan'], ['計306', 'pu-renyuan'],
  ['計308', 'pu-renyuan'], ['計310', 'pu-renyuan'],
  ['主316', 'pu-zhugu'], ['主320', 'pu-zhugu'], ['主322', 'pu-zhugu'], ['主324', 'pu-zhugu'],
  ['計２０１', 'pu-renyuan'], [' 主３２０ ', 'pu-zhugu'],
] as const;

it.each(oitsCodes)('resolves the published OITS label %s to the original hall only', (query, id) => {
  const expected = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === id)!;
  const result = resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES });
  expect(result.status).toBe('matched');
  expect(result.matchKind).toBe('alias');
  expect(result.matches).toEqual([expected]);
  expect(result.matches[0]).toBe(expected);
  expect(resolveCampusClassroom({ schoolId: 'other-campus', query, locations: [expected] }).status)
    .toBe('unmatched');
});

it.each(['計202', '計302', '計308A', '計201/計203', '計3F', '主317', '主320A', '320'])(
  'does not extrapolate an unknown OITS label %s',
  (query) => {
    expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES }).status)
      .toBe('unmatched');
  },
);

it.each([['計201', 'pu-renyuan'], ['主316', 'pu-zhugu']] as const)(
  'retains duplicate, coordinate and public-name guards for %s',
  (query, id) => {
    const expected = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === id)!;
    const resolve = (locations: readonly (typeof expected)[]) =>
      resolveCampusClassroom({ schoolId: 'pu', query, locations });
    expect(resolve([{ ...expected, lat: expected.lat + 1 }]).status).toBe('unmatched');
    expect(resolve([expected, { ...expected }]).status).toBe('unmatched');
    expect(resolveCampusClassroom({
      schoolId: 'pu', query, locations: [expected],
      publicNameLocations: [expected, { ...expected, id: 'synthetic-oits-collision', name: query, category: '公車站' }],
    }).status).toBe('unmatched');
  },
);

/** IM department's published lab directory; names identify only the outdoor hall. */
const publishedImLabs = [
  ['APP與人機互動實驗室', '主顧403'],
  ['企業資源規劃實驗室', '主顧405'],
  ['物聯網與行動裝置應用實驗室', '主顧407'],
  ['資料庫與資料探勘實驗室', '主顧409'],
  ['資訊安全與網路管理實驗室', '主顧411'],
  ['多媒體技術與應用實驗室', '主顧413'],
  ['人工智慧應用實驗室', '主顧415'],
] as const;

it.each(publishedImLabs)('resolves the published IM lab %s and its full heading', (name, code) => {
  const expected = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-zhugu')!;
  for (const query of [name, `${name}(${code})`, `${name}（${code}）`]) {
    const result = resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES });
    expect(result.status).toBe('matched');
    expect(result.matchKind).toBe('alias');
    expect(result.matches).toEqual([expected]);
    expect(result.matches[0]).toBe(expected);
    expect(resolveCampusClassroom({ schoolId: 'other-campus', query, locations: [expected] }).status)
      .toBe('unmatched');
  }
});

it.each(['實驗室', '人工智慧實驗室', '人工智慧應用實驗室(主顧416)', 'APP與人機互動實驗室 999', '主415'])(
  'does not extrapolate an unverified IM lab alias %s',
  (query) => {
    expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES }).status)
      .toBe('unmatched');
  },
);

it('rejects replacement, duplicate and conflicting public name for a published IM lab', () => {
  const expected = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-zhugu')!;
  const query = '人工智慧應用實驗室';
  const resolve = (locations: readonly (typeof expected)[]) =>
    resolveCampusClassroom({ schoolId: 'pu', query, locations });
  expect(resolve([{ ...expected, lat: expected.lat + 1 }]).status).toBe('unmatched');
  expect(resolve([{ ...expected, name: '其他校舍' }]).status).toBe('unmatched');
  expect(resolve([expected, { ...expected }]).status).toBe('unmatched');
  expect(resolveCampusClassroom({
    schoolId: 'pu', query, locations: [expected],
    publicNameLocations: [expected, { ...expected, id: 'synthetic-im-lab-collision', name: query, category: '公車站' }],
  }).status).toBe('unmatched');
});



it.each([
  ['removed', []],
  ['replaced name', [{ ...hall, name: '其他校舍' }]],
  ['replaced category', [{ ...hall, category: '公車站' }]],
  ['moved within source radius', [{ ...hall, lat: hall.lat + 0.00001 }]],
  ['padded ID', [{ ...hall, id: ' ' + hall.id }]],
  ['transit metadata', [{ ...hall, transitStopIds: ['synthetic-stop'] }]],
  ['foreign school', [{ ...hall, schoolId: 'other-campus' }]],
  ['duplicate ID', [hall, { ...hall }]],
] as const)('rejects a stale filtered G217 point when full catalogue is %s', (_, publicNameLocations) => {
  const result = resolveCampusClassroom({
    schoolId: 'pu', query: 'G217', locations: [hall], publicNameLocations,
  });
  expect(result.status).toBe('unmatched');
  expect(result.matches).toEqual([]);
});

it('keeps a current sourced point when only non-routing description text differs', () => {
  const result = resolveCampusClassroom({
    schoolId: 'pu', query: 'G217', locations: [hall],
    publicNameLocations: [{ ...hall, description: 'Updated catalogue description' }],
  });
  expect(result.status).toBe('matched');
  expect(result.matches[0]).toBe(hall);
});

it('rejects an outdated primary building match as well as exact room aliases', () => {
  const result = resolveCampusClassroom({
    schoolId: 'pu', query: '格倫樓', locations: [hall],
    publicNameLocations: [{ ...hall, lat: hall.lat + 0.00001 }],
  });
  expect(result.status).toBe('unmatched');
});
