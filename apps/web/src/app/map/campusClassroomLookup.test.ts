import { expect, it } from 'vitest';
import {
  buildCampusClassroomMapHref,
  MAX_CAMPUS_CLASSROOM_QUERY_LENGTH,
  normalizeCampusClassroomQuery,
  resolveCampusClassroom,
} from '@campus/shared/src/campusClassroomLookup';
import { PROVIDENCE_CAMPUS_PLACES, type CampusMapPlaceLike } from '@campus/shared/src/providenceCampus';

const hall: CampusMapPlaceLike = {
  id: 'school-a-hall',
  name: '主顧樓',
  category: '教學',
  description: '',
  lat: 24.2,
  lng: 120.5,
};
const places = [
  hall,
  { ...hall, id: 'chapel', name: '主顧聖母堂' },
  { ...hall, id: 'bus', name: '靜宜大學主顧樓', category: '公車' },
];

it('builds a bounded, explicitly scoped search without changing visible room wording', () => {
  const location = '主顧樓 ＰＨ３０３ & #北側';
  const href = buildCampusClassroomMapHref({ schoolId: 'school-a', location });
  const url = new URL(href!, 'https://campus.example');
  expect(url.pathname).toBe('/map');
  expect([...url.searchParams.keys()]).toEqual(['schoolId', 'query']);
  expect(url.searchParams.get('schoolId')).toBe('school-a');
  expect(url.searchParams.get('query')).toBe(location);
  expect(url.hash).toBe('');
});

it('strips controls, collapses whitespace, and bounds Unicode text without splitting characters', () => {
  expect(normalizeCampusClassroomQuery(' \u0000主顧樓\tPH303\u202e\r\n ')).toBe('主顧樓 PH303');
  expect(normalizeCampusClassroomQuery(['主顧303'])).toBe('');
  const text = normalizeCampusClassroomQuery('🏫'.repeat(200));
  expect(Array.from(text)).toHaveLength(MAX_CAMPUS_CLASSROOM_QUERY_LENGTH);
  expect(text.endsWith('🏫')).toBe(true);
});

it.each([
  null,
  undefined,
  '',
  'all',
  'personal',
  'unavailable-campus',
  '../pu',
  'PU',
  'pu&schoolId=other',
])('does not construct a destination or resolve a point for invalid scope %s', (schoolId) => {
  expect(buildCampusClassroomMapHref({ schoolId, location: '主顧303' })).toBeNull();
  expect(resolveCampusClassroom({ schoolId, query: '主顧303', locations: places }).matches).toEqual(
    [],
  );
});

it.each([undefined, null, '', '\u0000\r\n '])(
  'does not construct a link for an empty room %s',
  (location) => {
    expect(buildCampusClassroomMapHref({ schoolId: 'school-a', location })).toBeNull();
    expect(
      resolveCampusClassroom({ schoolId: 'school-a', query: location, locations: places }).status,
    ).toBe('empty');
  },
);

it.each(['主顧樓', '主顧303', '主顧樓 PH303', '主顧樓 ＰＨ３０３', '主顧大樓303'])(
  'uses only the supplied building label and complete room suffix for %s',
  (query) => {
    const actual = query === '主顧大樓303' ? [{ ...hall, name: '主顧大樓' }] : places;
    const result = resolveCampusClassroom({ schoolId: 'school-a', query, locations: actual });
    expect(result.status).toBe('matched');
    expect(result.matches).toEqual([actual[0]]);
    expect(result.matches[0]).toBe(actual[0]);
    expect(result.query).toBe(query);
    expect(result.matches[0].floor).toBeUndefined();
  },
);

it('uses a provided building field without interpreting the room code or fabricating a floor', () => {
  const point = { ...hall, name: '服務中心', building: '管理大樓', floor: '依現場標示' };
  const result = resolveCampusClassroom({
    schoolId: 'school-a',
    query: '管理 M302',
    locations: [point],
  });
  expect(result.status).toBe('matched');
  expect(result.matches[0]).toBe(point);
  expect(result.matches[0].floor).toBe('依現場標示');
});

it.each(['PH303', 'ＰＨ３０３', 'ph 303', 'PH-303', 'PH：303'])(
  'resolves verified PU code %s only against current campus POIs', (query) => {
    const result = resolveCampusClassroom({ schoolId: 'pu', query, locations: places });
    expect(result.status).toBe('matched');
    expect(result.matches).toEqual([hall]);
    expect(result.matches[0]).toBe(hall);
    expect(result.matches[0].floor).toBeUndefined();
  },
);

it('accepts the exact bilingual name, but not an approximate venue description', () => {
  const english = { ...hall, id: 'english', name: 'Providence Hall' };
  const nearby = { ...hall, id: 'nearby', name: '主顧樓旁廣場' };
  const result = resolveCampusClassroom({ schoolId: 'pu', query: 'PH303', locations: [english, nearby] });
  expect(result.status).toBe('matched');
  expect(result.matches).toEqual([english]);
});

it('does not cross school scopes or populate a missing school catalog', () => {
  expect(resolveCampusClassroom({ schoolId: 'school-a', query: 'PH303', locations: places }).status).toBe('unmatched');
  expect(resolveCampusClassroom({
    schoolId: 'pu', query: 'PH303', locations: [{ ...hall, schoolId: 'school-b' }],
  }).status).toBe('unmatched');
  expect(resolveCampusClassroom({ schoolId: 'pu', query: 'PH303', locations: [] }).status).toBe('unmatched');
});

it('requires a deliberate choice when two valid POIs describe the coded building', () => {
  const desk = { ...hall, id: 'desk', name: '服務台', building: '主顧樓' };
  const result = resolveCampusClassroom({ schoolId: 'pu', query: 'PH303', locations: [hall, desk] });
  expect(result.status).toBe('ambiguous');
  expect(result.matches).toEqual([hall, desk]);
});

it.each(['PH', 'PHxyz303', 'PHAB303', 'PH303旁', 'PH303 / 任垣201', 'SP303', 'AK303', 'R201'])(
  'leaves incomplete, unverified, or composite PU code %s unresolved', (query) => {
    expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: places }).status).toBe('unmatched');
  },
);

it.each(['ZZ303', 'R201', '303', '主顧', '主顧樓旁邊', '主顧樓 PH303 / 任垣201', '線上課程'])(
  'leaves an unknown or incomplete room unresolved: %s',
  (query) => {
    expect(resolveCampusClassroom({ schoolId: 'school-a', query, locations: places })).toEqual({
      query,
      status: 'unmatched',
      matches: [],
    });
  },
);

it('keeps every matching POI ambiguous instead of taking the first building or facility', () => {
  const desk = { ...hall, id: 'help-desk', name: '服務台', building: '主顧樓' };
  for (const locations of [
    [hall, desk],
    [desk, hall],
  ]) {
    const result = resolveCampusClassroom({
      schoolId: 'school-a',
      query: '主顧樓 PH303',
      locations,
    });
    expect(result.status).toBe('ambiguous');
    expect(new Set(result.matches.map((place) => place.id))).toEqual(new Set([hall.id, desk.id]));
  }
});

it('does not load Providence points when the current campus catalog is empty', () => {
  for (const schoolId of ['pu', 'school-b']) {
    expect(resolveCampusClassroom({ schoolId, query: '主顧303', locations: [] }).status).toBe(
      'unmatched',
    );
  }
});

it('rejects an explicitly different school and keeps colliding IDs from selecting a wrong point', () => {
  const other = { ...hall, schoolId: 'school-b' };
  expect(
    resolveCampusClassroom({ schoolId: 'school-a', query: '主顧303', locations: [other] }).status,
  ).toBe('unmatched');
  const collision = { ...hall, name: '另一棟樓', lat: 25 };
  expect(
    resolveCampusClassroom({ schoolId: 'school-a', query: '主顧303', locations: [collision, hall] })
      .matches,
  ).toEqual([]);
});

it('does not turn a bad coordinate or descriptive mention into a navigable match', () => {
  const invalid = { ...hall, lat: Number.NaN };
  const mention = { ...hall, name: '餐廳', description: '位在主顧樓附近', facilities: ['主顧303'] };
  expect(
    resolveCampusClassroom({ schoolId: 'school-a', query: '主顧303', locations: [invalid] }).status,
  ).toBe('unmatched');
  expect(
    resolveCampusClassroom({ schoolId: 'school-a', query: '主顧303', locations: [mention] }).status,
  ).toBe('unmatched');
});

it('does not confuse a Latin prefix with a complete building name', () => {
  const lab = { ...hall, name: 'Lab' };
  expect(
    resolveCampusClassroom({ schoolId: 'school-a', query: 'Laboratory101', locations: [lab] })
      .status,
  ).toBe('unmatched');
  expect(
    resolveCampusClassroom({ schoolId: 'school-a', query: 'Lab 101', locations: [lab] }).status,
  ).toBe('matched');
});

it.each([
  ['R1', 'R101', 'unmatched'],
  ['R1', 'R1A01', 'unmatched'],
  ['R1', 'Ｒ１０１', 'unmatched'],
  ['R1', 'R1 01', 'matched'],
  ['R1', 'R1-01', 'matched'],
  ['R1', 'R1教室01', 'matched'],
  ['R1', 'R1室01', 'matched'],
  ['教學1樓', '教學101', 'unmatched'],
  ['教學1樓', '教學1 01', 'matched'],
  ['教學1樓', '教學1樓01', 'matched'],
] as const)(
  'requires an explicit boundary after digit-ending building %s in %s',
  (name, query, status) => {
    expect(
      resolveCampusClassroom({
        schoolId: 'school-a',
        query,
        locations: [{ ...hall, name }],
      }).status,
    ).toBe(status);
  },
);

it('only lets same-school public names veto a sourced classroom code', () => {
  const renyuan = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-renyuan')!;
  const stop = { ...hall, id: 'code-stop', name: 'AK303', category: '公車站' };
  const resolve = (publicNameLocations: readonly CampusMapPlaceLike[]) =>
    resolveCampusClassroom({
      schoolId: 'pu', query: 'AK303', locations: [renyuan], publicNameLocations,
    });
  expect(resolve([renyuan]).matches).toEqual([renyuan]);
  expect(resolve([renyuan, { ...stop, schoolId: 'other-school' } as CampusMapPlaceLike]).matches).toEqual([renyuan]);
  expect(resolve([renyuan, { ...stop, schoolId: 42 } as unknown as CampusMapPlaceLike]).matches).toEqual([renyuan]);
  expect(resolve([renyuan, { ...stop, schoolId: ' pu ' } as CampusMapPlaceLike]).status).toBe('unmatched');
  expect(resolve([renyuan, stop]).status).toBe('unmatched');
  expect(resolve(null as unknown as CampusMapPlaceLike[]).status).toBe('unmatched');
  expect(resolve({} as unknown as CampusMapPlaceLike[]).status).toBe('unmatched');
});


// Source: official General Affairs venue directory, checked 2026-12-07:
// https://dbs.pu.edu.tw/p/407-1069-418-1.php?Lang=zh-tw
it.each([
  ['任垣樓電腦教室', 'pu-renyuan'],
  ['任垣樓 電腦教室', 'pu-renyuan'],
  ['至善樓大禮堂', 'pu-zhishan'],
  ['至善樓 大禮堂', 'pu-zhishan'],
  ['體育館羽球場', 'pu-gym'],
  ['體育館桌球室', 'pu-gym'],
  ['體育館１Ｆ健身中心', 'pu-gym'],
  ['體育館 1F 健身中心', 'pu-gym'],
])('locates published venue %s only at the existing outdoor hall %s', (query, id) => {
  const point = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === id)!;
  const result = resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES });
  expect(result.status).toBe('matched');
  expect(result.matchKind).toBe('alias');
  expect(result.matches).toEqual([point]);
  expect(result.matches[0]).toBe(point);
  expect(result.matches[0].floor).toBeUndefined();
  expect(resolveCampusClassroom({ schoolId: 'school-a', query, locations: [point] }).status).toBe('unmatched');
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [] }).status).toBe('unmatched');
});

it.each(['至善樓大禮堂303', '任垣樓電腦教室999', '體育館羽球場2F', '體育館1F健身中心入口'])(
  'does not guess a room, floor or entrance from venue %s',
  (query) => {
    expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES }).status).toBe('unmatched');
  },
);

it('does not override an exact public venue name or accept a displaced hall', () => {
  const point = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-zhishan')!;
  const stop = { ...point, id: 'test-stop', name: '至善樓大禮堂', category: '公車站' };
  expect(resolveCampusClassroom({ schoolId: 'pu', query: stop.name, locations: [point, stop] }).status).toBe('unmatched');
  expect(resolveCampusClassroom({
    schoolId: 'pu', query: stop.name, locations: [{ ...point, lat: point.lat + 0.02 }],
  }).status).toBe('unmatched');
});

// Official venue equipment list, 2026-09-02, pp.3–4:
// https://dbs.pu.edu.tw/var/file/69/1069/img/1196/site-1-2.pdf
it.each([
  ['任垣樓視聽教室', 'pu-renyuan'],
  ['任垣樓 視聽教室', 'pu-renyuan'],
  ['任垣樓語言教室', 'pu-renyuan'],
  ['任垣樓 語言教室', 'pu-renyuan'],
  ['任垣藝廊', 'pu-renyuan'],
  ['主顧樓電腦教室', 'pu-zhugu'],
  ['主顧樓 電腦教室', 'pu-zhugu'],
  ['至善樓鏡子教室', 'pu-zhishan'],
  ['至善樓 鏡子教室', 'pu-zhishan'],
  ['至善樓動靜教室', 'pu-zhishan'],
  ['至善樓 動靜教室', 'pu-zhishan'],
  ['體育館運動資訊中心', 'pu-gym'],
  ['體育館101會議室', 'pu-gym'],
  ['體育館 １０１ 會議室', 'pu-gym'],
  ['體育館飛輪教室', 'pu-gym'],
  ['體育館攀岩場', 'pu-gym'],
  ['體育館3F健身中心', 'pu-gym'],
  ['體育館 ３Ｆ 健身中心', 'pu-gym'],
  ['體育館舞蹈教室', 'pu-gym'],
  ['體育館籃排球場', 'pu-gym'],
  ['體育館多功能教室', 'pu-gym'],
])('resolves exact published teaching or sports venue %s to %s only', (query, id) => {
  const point = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === id)!;
  const result = resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES });
  expect(result.status).toBe('matched');
  expect(result.matches).toEqual([point]);
  expect(result.matches[0]).toBe(point);
  expect(result.matches[0].floor).toBe(point.floor);
  expect(resolveCampusClassroom({ schoolId: 'school-a', query, locations: [point] }).status).toBe('unmatched');
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [] }).status).toBe('unmatched');
});

it.each(['電腦教室', '體育館4F健身中心', '任垣藝廊入口', '至善樓鏡子教室303', '體育館飛輪教室2F'])('does not infer a destination from %s', (query) => {
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES }).status).toBe('unmatched');
});

it('keeps a same-campus exact public name ahead of a venue fallback', () => {
  const point = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-gym')!;
  const stop = { ...point, id: 'test-venue-stop', name: '體育館舞蹈教室', category: '公車站' };
  expect(resolveCampusClassroom({ schoolId: 'pu', query: stop.name, locations: [point, stop] }).status).toBe('unmatched');
});

// CSIE directory and explicit building cross-check, 2026-12-07.
it.each([
  '資工系專業教室',
  '307-資工系專業教室',
  '數位晶片設計實驗室',
  '504-數位晶片設計實驗室',
  '計算機硬體與嵌入式系統實驗室',
  '507-計算機硬體與嵌入式系統實驗室',
  '高性能人工智慧與網路實驗室',
  '509-高性能人工智慧與網路實驗室',
  '演算工程與智慧醫療實驗室',
  '513-演算工程與智慧醫療實驗室',
  '智慧系統開發與網路安全實驗室',
  '517-智慧系統開發與網路安全實驗室',
  '多媒體與軟體應用實驗室',
  '519-多媒體與軟體應用實驗室',
  '５０４－數位晶片設計實驗室',
])('resolves the published CSIE venue %s to the existing hall only', (query) => {
  const point = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-zhugu')!;
  const result = resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES });
  expect(result.status).toBe('matched');
  expect(result.matchKind).toBe('alias');
  expect(result.matches).toEqual([point]);
  expect(result.matches[0]).toBe(point);
  expect(resolveCampusClassroom({ schoolId: 'school-a', query, locations: [point] }).status).toBe('unmatched');
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [] }).status).toBe('unmatched');
});

it.each(['數位晶片設計實驗室入口', '999-數位晶片設計實驗室', '507-資工系專業教室', '高性能人工智慧與網路實驗室3F', '307'])('does not infer a room or access point from %s', (query) => {
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES }).status).toBe('unmatched');
});

it('does not promote an exact same-campus stop name to a CSIE venue', () => {
  const point = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-zhugu')!;
  const stop = { ...point, id: 'test-csie-stop', name: '數位晶片設計實驗室', category: '公車站' };
  expect(resolveCampusClassroom({ schoolId: 'pu', query: stop.name, locations: [point, stop] }).status).toBe('unmatched');
});


it.each([
  '504 - 數位晶片設計實驗室',
  '５０４　－　數位晶片設計實驗室',
  '507- 計算機硬體與嵌入式系統實驗室',
  'APP與人機互動實驗室 （ 主顧403 ）',
])('resolves official venue punctuation spacing without inventing a room: %s', (query) => {
  const point = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-zhugu')!;
  const result = resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES });
  expect(result.status).toBe('matched');
  expect(result.matchKind).toBe('alias');
  expect(result.matches).toEqual([point]);
  expect(result.matches[0]).toBe(point);
  expect(resolveCampusClassroom({ schoolId: 'school-a', query, locations: [point] }).status).toBe('unmatched');
});

it.each([
  '504 數位晶片設計實驗室',
  '999 - 數位晶片設計實驗室',
  '504 - 數位晶片設計實驗室入口',
  '504-數位晶片 設計實驗室',
])('does not relax room numbers, title text, or punctuation for %s', (query) => {
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES }).status).toBe('unmatched');
});

it('does not let punctuation-spacing normalization bypass the same-school exact public-name veto', () => {
  const point = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-zhugu')!;
  const stop = { ...point, id: 'test-csie-spacing-stop', name: '504-數位晶片設計實驗室', category: '公車站' };
  const query = '504 - 數位晶片設計實驗室';
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [point, stop] }).status).toBe('unmatched');
  expect(resolveCampusClassroom({
    schoolId: 'pu', query, locations: [point],
    publicNameLocations: [point, stop],
  }).status).toBe('unmatched');
  expect(resolveCampusClassroom({
    schoolId: 'pu', query, locations: [point, { ...stop, schoolId: 'other-school' }],
  }).matches).toEqual([point]);
});

it('requires filtered imported classroom markers to agree with the current full campus catalogue', () => {
  const marker = { ...hall, schoolId: 'pu' };
  const resolve = (publicNameLocations: readonly CampusMapPlaceLike[]) =>
    resolveCampusClassroom({
      schoolId: 'pu', query: '主顧樓303', locations: [marker], publicNameLocations,
    });
  expect(resolve([{ ...marker, description: 'Updated description only' }]).matches).toEqual([marker]);
  expect(resolve([]).status).toBe('unmatched');
  expect(resolve([{ ...marker, lat: marker.lat + 0.001 }]).status).toBe('unmatched');
  expect(resolve([{ ...marker, lng: marker.lng + 0.001 }]).status).toBe('unmatched');
  expect(resolve([{ ...marker, name: '其他教學樓' }]).status).toBe('unmatched');
  expect(resolve([{ ...marker, category: '公車站' }]).status).toBe('unmatched');
  const transitMarker = { ...marker, transitStopIds: ['stop-1'] };
  const otherSchoolMarker = { ...marker, schoolId: 'other-school' };
  expect(resolve([transitMarker]).status).toBe('unmatched');
  expect(resolve([otherSchoolMarker]).status).toBe('unmatched');
  expect(resolve(null as unknown as CampusMapPlaceLike[]).status).toBe('unmatched');
});

it('keeps the same full-catalogue safety check in the shared resolver for another campus', () => {
  const marker = { ...hall, schoolId: 'school-a' };
  const resolve = (publicNameLocations: readonly CampusMapPlaceLike[]) =>
    resolveCampusClassroom({
      schoolId: 'school-a', query: '主顧樓303', locations: [marker], publicNameLocations,
    });
  expect(resolve([{ ...marker }]).matches).toEqual([marker]);
  expect(resolve([{ ...marker, building: '其他教學樓' }]).status).toBe('unmatched');
  expect(resolve([{ ...marker, lat: marker.lat + 0.001 }]).status).toBe('unmatched');
  expect(resolve([]).status).toBe('unmatched');
});

it.each(['主顧樓303', 'PH303'])('does not route inferred primary classroom %s over an exact public place', (query) => {
  const marker = { ...hall, schoolId: 'pu' };
  const stop = { ...hall, id: 'exact-stop', name: query, category: '公車站', schoolId: 'pu' };
  const resolve = (publicNameLocations: readonly CampusMapPlaceLike[]) =>
    resolveCampusClassroom({ schoolId: 'pu', query, locations: [marker], publicNameLocations });
  expect(resolve([marker]).matches).toEqual([marker]);
  expect(resolve([marker, stop]).status).toBe('unmatched');
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [marker, stop] }).status).toBe('unmatched');
  expect(resolve([marker, { ...stop, schoolId: 'other-school' }]).matches).toEqual([marker]);
});

it('preserves an exact eligible primary name and guards inferred rooms on other campuses', () => {
  const marker = { ...hall, schoolId: 'school-a' };
  const stop = { ...hall, id: 'exact-stop', name: '主顧樓303', category: '公車站', schoolId: 'school-a' };
  expect(resolveCampusClassroom({ schoolId: 'school-a', query: stop.name, locations: [marker, stop] }).status).toBe('unmatched');
  const exact = { ...marker, name: '主顧樓303' };
  expect(resolveCampusClassroom({ schoolId: 'school-a', query: exact.name, locations: [exact] }).matches).toEqual([exact]);
});

// Official Chinese Literature teaching-room directory, checked 2026-12-08.
// https://c088.pu.edu.tw/p/412-1158-699.php
it.each([
  "伯鐸樓121視聽專業階梯教室",
  "伯鐸樓 121 視聽專業階梯教室",
  "伯鐸樓122書法專業教室",
  "伯鐸樓 122 書法專業教室",
  "伯鐸樓132多功能學習教室",
  "伯鐸樓 132 多功能學習教室",
  "伯鐸樓331專業錄音室",
  "伯鐸樓 331 專業錄音室",
  "伯鐸樓433研究生教室暨研討室",
  "伯鐸樓 433 研究生教室暨研討室",
  "伯鐸樓227多功能專業教室",
  "伯鐸樓 227 多功能專業教室",
  '伯鐸樓 １２２ 書法專業教室',
])('resolves the published building-qualified Chinese Literature room %s', (query) => {
  const point = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-boduo')!;
  const result = resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES });
  expect(result.status).toBe('matched');
  expect(result.matchKind).toBe('alias');
  expect(result.matches).toEqual([point]);
  expect(result.matches[0]).toBe(point);
  expect(resolveCampusClassroom({ schoolId: 'school-a', query, locations: [point] }).status).toBe('unmatched');
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [] }).status).toBe('unmatched');
});

it.each([
  "伯鐸樓999書法專業教室",
  "伯鐸樓121書法專業教室",
  "伯鐸樓331專業錄音室入口",
  "伯鐸樓433研究生教室暨研討室5F",
  "多功能專業教室",
])('does not invent a Chinese Literature room or access point: %s', (query) => {
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES }).status).toBe('unmatched');
});

it('does not override a conflicting public name or a displaced Boduo marker', () => {
  const point = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-boduo')!;
  const query = '伯鐸樓122書法專業教室';
  const stop = { ...point, id: 'test-boduo-stop', name: query, category: '公車站' };
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [point, stop] }).status).toBe('unmatched');
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [{ ...point, lat: point.lat + 0.02 }] }).status).toBe('unmatched');
});

// Procurement notices identify BK-203 in Wenxing; only the existing outdoor POI is returned.
// https://pur.pu.edu.tw/p/406-1008-76874%2Cr63.php?Lang=zh-tw
it.each([
  'BK-203', 'BK203', 'ＢＫ－２０３', 'bk - 203',
  '文興樓二樓第二會議室', '文興樓二樓 第二會議室',
  'BK-203 文興樓二樓 (第二會議室)(大)',
])('resolves the published Wenxing meeting venue %s', (query) => {
  const point = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-wenxing')!;
  const result = resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES });
  expect(result.status).toBe('matched');
  expect(result.matchKind).toBe('alias');
  expect(result.matches).toEqual([point]);
  expect(result.matches[0]).toBe(point);
  expect(resolveCampusClassroom({ schoolId: 'school-a', query, locations: [point] }).status).toBe('unmatched');
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [] }).status).toBe('unmatched');
});

it.each(['BK-204', 'BK-203入口', '第二會議室'])('does not infer unverified Wenxing rooms or entrances: %s', (query) => {
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES }).status).toBe('unmatched');
});

it('rejects a conflicting public name or a relocated Wenxing marker for BK-203', () => {
  const point = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-wenxing')!;
  const query = 'BK-203';
  const stop = { ...point, id: 'test-wenxing-stop', name: 'BK - 203', category: '公車站' };
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [point, stop] }).status).toBe('unmatched');
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [{ ...point, lat: point.lat + 0.02 }] }).status).toBe('unmatched');
});

// Official summer works notice, checked 2026-12-08. Outdoor buildings only.
// https://dorac.pu.edu.tw/p/406-1059-71620%2Cr772.php?Lang=zh-tw
it.each([
  ['伯鐸215多功能教室', 'pu-boduo'],
  ['伯鐸樓215多功能教室', 'pu-boduo'],
  ['伯鐸336外語創新學習未來教室', 'pu-boduo'],
  ['伯鐸樓336外語創新學習未來教室', 'pu-boduo'],
  ['主顧430 iConnect Hub智鏈樞紐中心', 'pu-zhugu'],
  ['主顧樓430 iConnect Hub 智鏈樞紐中心', 'pu-zhugu'],
  ['主顧430 iConnect Hub 智鏈樞紐中心', 'pu-zhugu'],
  ['靜安227智慧大數據人才培育教室', 'pu-jingan'],
  ['靜安樓227智慧大數據人才培育教室', 'pu-jingan'],
  ['方濟B014永續發展多功能教室', 'pu-fangji'],
  ['方濟樓B014永續發展多功能教室', 'pu-fangji'],
  ['思源325普通教室', 'pu-siyuan'],
  ['思源樓325普通教室', 'pu-siyuan'],
])('finds the building referenced by a published summer works venue %s', (query, id) => {
  const point = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === id)!;
  const result = resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES });
  expect(result.status).toBe('matched');
  expect(result.matchKind).toBe('alias');
  expect(result.matches).toEqual([point]);
  expect(result.matches[0]).toBe(point);
  expect(resolveCampusClassroom({ schoolId: 'other-school', query, locations: [point] }).status).toBe('unmatched');
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [] }).status).toBe('unmatched');
});
it.each(['方濟B015永續發展多功能教室', '主顧431 iConnect Hub智鏈樞紐中心', '伯鐸336外語創新學習未來教室入口', '靜安228智慧大數據人才培育教室'])('does not extrapolate summer works venue %s', (query) => {
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES }).status).toBe('unmatched');
});
it('rejects a conflicting public name for a summer works venue', () => {
  const point = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-fangji')!;
  const query = '方濟B014永續發展多功能教室';
  const stop = { ...point, id: 'test-summer-stop', name: query, category: '公車站' };
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [point, stop] }).status).toBe('unmatched');
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [{ ...point, lat: point.lat + 0.02 }] }).status).toBe('unmatched');
});

// College of Science directory: https://sc.pu.edu.tw/p/412-1003-1010.php?Lang=zh-tw
// Existing outdoor POI only; no new floor/entrance geometry or access claim.
it.each([
  '理學院會議室',
  '理學院會議室(靜安101)',
  '財工系金融智能實驗室',
  '財工系金融智能實驗室(靜安201)',
  '財工系財經專業實作暨諮詢服務中心',
  '財工系財經專業實作暨諮詢服務中心(靜安323)',
  '生物醫學數學中心',
  '生物醫學數學中心(靜安427)',
  '精密儀器中心',
  '精密儀器中心(靜安132)',
  '太陽能源實驗室',
  '太陽能源實驗室(靜安302)',
  '統計專業教室',
  '統計專業教室(靜安227)',
])('resolves the published Jing An science venue %s', (query) => {
  const point = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-jingan')!;
  const result = resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES });
  expect(result.status).toBe('matched');
  expect(result.matchKind).toBe('alias');
  expect(result.matches).toEqual([point]);
  expect(result.matches[0]).toBe(point);
  expect(resolveCampusClassroom({ schoolId: 'other-school', query, locations: [point] }).status).toBe('unmatched');
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [] }).status).toBe('unmatched');
});

it.each([
  '財工系金融智能實驗室(靜安202)',
  '精密儀器中心入口',
  '太陽能源實驗室(靜安303)',
  '統計專業教室3F',
  '理學院未來教室',
  '教學實驗室',
  '財工系創意N次方研發基地',
])('does not infer a science venue or access point from %s', (query) => {
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES }).status).toBe('unmatched');
});

it('rejects a conflicting public name or displaced Jing An marker for a science venue', () => {
  const point = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-jingan')!;
  const query = '財工系金融智能實驗室';
  const stop = { ...point, id: 'test-science-stop', name: query, category: '公車站' };
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [point, stop] }).status).toBe('unmatched');
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [{ ...point, lat: point.lat + 0.02 }] }).status).toBe('unmatched');
});


// Official Food & Nutrition teaching-environment directory, rechecked 2026-12-11.
// https://c046.pu.edu.tw/p/404-1079-34990.php?Lang=zh-tw
it.each([
  'G113營養教育推廣室',
  'G113 營養教育推廣室',
  'G325生物技術實驗室',
  'G325 生物技術實驗室',
  'G327細胞培養室',
  'G327 細胞培養室',
  'G402碩士班討論室',
  'G402 碩士班討論室',
  'G412教學實驗室',
  'G412 教學實驗室',
  'G415教學實驗室',
  'G415 教學實驗室',
  'G417烹調實習教室',
  'G417 烹調實習教室',
  'G511團膳供餐教室',
  'G511 團膳供餐教室',
  'G513團膳烹調實習教室',
  'G513 團膳烹調實習教室',
  'Ｇ３２５　生物技術實驗室',
])('resolves the published Gelun room label %s to the existing outdoor hall', (query) => {
  const point = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-gelun')!;
  const result = resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES });
  expect(result.status).toBe('matched');
  expect(result.matchKind).toBe('alias');
  expect(result.matches).toEqual([point]);
  expect(result.matches[0]).toBe(point);
  expect(resolveCampusClassroom({ schoolId: 'other-school', query, locations: [point] }).status).toBe('unmatched');
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [] }).status).toBe('unmatched');
});

it.each([
  'G326生物技術實驗室', 'G325細胞培養室', 'G417烹調實習教室入口',
  'G511團膳供餐教室5F', 'G999教學實驗室', '教學實驗室', '討論室',
])('does not infer an unpublished Gelun room or access point from %s', (query) => {
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: PROVIDENCE_CAMPUS_PLACES }).status).toBe('unmatched');
});

it('rejects a conflicting public name or displaced Gelun marker for a published room label', () => {
  const point = PROVIDENCE_CAMPUS_PLACES.find((place) => place.id === 'pu-gelun')!;
  const query = 'G325生物技術實驗室';
  const stop = { ...point, id: 'test-gelun-stop', name: query, category: '公車站' };
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [point, stop] }).status).toBe('unmatched');
  expect(resolveCampusClassroom({ schoolId: 'pu', query, locations: [{ ...point, lat: point.lat + 0.02 }] }).status).toBe('unmatched');
});
