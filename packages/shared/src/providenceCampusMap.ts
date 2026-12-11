/**
 * Map-client POI identity and source checks shared by Web and native maps.
 * The public Agent production-source overlay pins providenceCampus.ts byte-for-byte.
 * Keep that reviewed module unchanged; consume its catalog without copying coordinates,
 * and explicitly import these stricter map rules in map/classroom clients.
 * Any change to the production Agent overlay requires separate security review.
 */
import {
  PROVIDENCE_BUS_STOPS,
  PROVIDENCE_CAMPUS_PLACES,
  locationSearchText,
  type CampusMapPlaceLike,
  type ProvidencePlace,
} from './providenceCampus';

export * from './providenceCampus';

const MAX_PLACE_IDENTITY_DISPLACEMENT_METERS = 50;
const EARTH_RADIUS_METERS = 6_371_008.8;
const DEGREES_TO_RADIANS = Math.PI / 180;

function validPlaceCoordinates(place: CampusMapPlaceLike): boolean {
  return Number.isFinite(place.lat) && Math.abs(place.lat) <= 90 &&
    Number.isFinite(place.lng) && Math.abs(place.lng) <= 180;
}

const bundledBusStopIds = new Set(PROVIDENCE_BUS_STOPS.map((stop) => stop.id));

function samePlaceCoordinates(a: CampusMapPlaceLike, b: CampusMapPlaceLike): boolean {
  // Local tangent-plane distance is accurate at campus scale. Reject corrupt
  // coordinates; an invalid marker must not inherit a source or hide a bus stop.
  // Runtime records may arrive from Firestore or old caches despite the TS type.
  // Arithmetic coerces numeric strings; do not grant official provenance to them.
  if (!validPlaceCoordinates(a) || !validPlaceCoordinates(b)) return false;
  const northMeters = (a.lat - b.lat) * DEGREES_TO_RADIANS * EARTH_RADIUS_METERS;
  const eastMeters = (a.lng - b.lng) * DEGREES_TO_RADIANS * EARTH_RADIUS_METERS *
    Math.cos((a.lat + b.lat) / 2 * DEGREES_TO_RADIANS);
  return Number.isFinite(northMeters) && Number.isFinite(eastMeters) &&
    Math.hypot(northMeters, eastMeters) <= MAX_PLACE_IDENTITY_DISPLACEMENT_METERS;
}

function sameOptionalPlaceField(a: string | undefined, b: string | undefined): boolean {
  // An omitted or blank label is valid; an unexpected runtime type is not.
  if ((a !== undefined && typeof a !== 'string') ||
      (b !== undefined && typeof b !== 'string')) return false;
  const label = (value: string | undefined) => {
    if (typeof value !== 'string') return null;
    const trimmed = value.trim();
    return trimmed.length ? trimmed : null;
  };
  return label(a) === label(b);
}

// A dated stop source identifies a specific set of directional stop records.
// Legacy markers with no explicit IDs retain the existing location-based match;
// when IDs are present, a changed or malformed set must not inherit that source.
function matchesPublishedTransitIdentity(published: ProvidencePlace, marker: CampusMapPlaceLike): boolean {
  if (published.category !== '公車站' ||
      !Object.prototype.hasOwnProperty.call(marker, 'transitStopIds')) return true;
  const ids = (marker as CampusMapPlaceLike & { transitStopIds?: unknown }).transitStopIds;
  const expected = published.transitStopIds;
  if (!expected?.length || !Array.isArray(ids) || ids.length !== expected.length) return false;
  const unmatched = new Set(expected);
  // Iteration visits sparse slots; deleting also rejects repeated IDs.
  for (const id of ids) {
    if (typeof id !== 'string' || !unmatched.delete(id)) return false;
  }
  return unmatched.size === 0;
}

function samePlaceIdentity(a: ProvidencePlace, b: CampusMapPlaceLike): boolean {
  // Only provenance is withheld when a marker's identity, category or location
  // differs; the marker itself stays visible. Blank building/floor labels are
  // the same as omitted fields.
  return a.id === b.id && a.name === b.name && a.category === b.category &&
    sameOptionalPlaceField(a.building, b.building) &&
    sameOptionalPlaceField(a.floor, b.floor) &&
    samePlaceCoordinates(a, b) && matchesPublishedTransitIdentity(a, b);
}

function allBundledProvidencePlaces(): readonly ProvidencePlace[] {
  return [...PROVIDENCE_CAMPUS_PLACES, ...PROVIDENCE_BUS_STOPS];
}

function findBundledProvidencePlace(location: CampusMapPlaceLike): ProvidencePlace | undefined {
  // A cache migration may temporarily provide no marker, or a non-record value.
  if (!location || typeof location !== 'object' || Array.isArray(location)) return undefined;
  return allBundledProvidencePlaces().find((entry) => samePlaceIdentity(entry, location));
}

// Official unit names are building-level search aliases, not floor or room
// metadata. Sources checked 2026-11-30; never copy photos or infer geometry.
// Keep location facts separate from the pinned Agent production catalog.
// Hall, Wenxing, and Siyuan have independently published unit-by-floor directories used below.
// These are office/department locations, not a floor geometry or room catalog.
const HALL_UNIT_TERMS_BY_FLOOR = new Map<string, readonly string[]>([
  ['4', ['資訊管理學系', '資管系', '人工智慧應用學系']],
  ['5', ['資訊工程學系', '資工系']],
  ['6', ['資訊學院', '台灣文學系', '管理碩士在職專班', 'EMBA']],
  ['7', ['會計室', '校友聯絡暨就業輔導室', '國際暨兩岸事務處']],
  ['8', ['校長室', '副校長室', '秘書室', '研發處', '人事室']],
]);

// Library floor directory (checked 2026-12-06):
// https://library.pu.edu.tw/p/426-1054-34.php?Lang=zh-tw
// Facility aliases locate the building only; no room coordinates or access claims.
const LIBRARY_FACILITY_TERMS_BY_FLOOR = new Map<string, readonly string[]>([
  ['b2', ['自習室', '期刊室']],
  ['b1', ['期刊室']],
  ['1', ['流通櫃檯', '借還書服務', '自助借書機']],
  ['2', ['數位學習中心', '音樂欣賞室']],
  ['3', ['討論室']],
  ['4', ['討論室']],
  ['6', ['討論室']],
  ['8', ['討論室']],
  ['10', ['蓋夏廳']],
]);

const PUBLISHED_BUILDING_UNITS = new Map<string, { terms: readonly string[]; description: string }>([
  ['pu-zhugu', {
    terms: [...HALL_UNIT_TERMS_BY_FLOOR.values()].flat(),
    // https://c067.pu.edu.tw/p/412-1121-4218.php (unit locations)
    // https://csim.pu.edu.tw/ and https://csie.pu.edu.tw/ (common department abbreviations)
    description: '校史資料室公布的單位位置：4樓 資訊管理學系（資管系）、人工智慧應用學系；5樓 資訊工程學系（資工系）；6樓 資訊學院、台灣文學系、管理碩士在職專班（EMBA）；7樓 會計室、校友聯絡暨就業輔導室、國際暨兩岸事務處；8樓 校長室、副校長室、秘書室、研發處、人事室。僅供找校舍參考，不代表室內定位或通行資訊。',
  }],
  ['pu-library', {
    terms: [...new Set([...LIBRARY_FACILITY_TERMS_BY_FLOOR.values()].flat())],
    description: '圖書館公布的設施位置：B2 自習室、B2／B1 期刊室、1樓借還書服務及自助借書機、2樓數位學習中心及音樂欣賞室、3／4／6／8樓討論室、10樓蓋夏廳。僅供找校舍參考，不代表室內定位或通行資訊。',
  }],
  ['pu-renyuan', {
    // https://c067.pu.edu.tw/p/412-1121-4218.php (building-level unit locations)
    terms: ['社會科學院', '資訊處', '推廣教育處', '法律學系', '大眾傳播學系', '社會工作與兒童少年福利學系', '藝術中心'],
    description: '校史資料室公布的任垣樓單位包含社會科學院、資訊處、推廣教育處、法律學系、大眾傳播學系、社會工作與兒童少年福利學系及藝術中心。僅供找校舍參考，不代表室內定位或通行資訊。',
  }],
  ['pu-boduo', {
    // https://c067.pu.edu.tw/p/412-1121-4218.php (building-level unit locations)
    terms: ['外語暨人文創意學院', '中國文學系', '英國語文學系', '西班牙語文學系', '日本語文學系', '華語文教學中心', '世宗學堂'],
    description: '校史資料室公布的伯鐸樓單位包含外語暨人文創意學院、中國文學系、英國語文學系、西班牙語文學系、日本語文學系、華語文教學中心及世宗學堂。僅供找校舍參考，不代表室內定位或通行資訊。',
  }],
  ['pu-fangji', {
    // https://c067.pu.edu.tw/p/412-1121-4218.php (building-level unit locations)
    terms: ['永續生態學院', '生態人文學系'],
    description: '校史資料室公布方濟樓設有永續生態學院與生態人文學系。僅供找校舍參考，不代表室內定位或通行資訊。',
  }],
  ['pu-wenxing', {
    terms: ['學生事務處', '學務處', '教務處', '綜合業務組'],
    // https://osa.pu.edu.tw/ and https://dorac.pu.edu.tw/
    description: '校方單位網站公布：學生事務處（學務處）在3樓，教務處綜合業務組在2樓。僅供找校舍參考，不代表室內定位或通行資訊。',
  }],
  ['pu-siyuan', {
    terms: ['管理學院'],
    // https://mgt.pu.edu.tw/
    description: '管理學院官網公布：院辦公室在3樓303室。僅供找校舍參考，不代表室內定位或通行資訊。',
  }],
]);

export function providencePublishedDepartmentSearchTerms(
  schoolId: string,
  location: CampusMapPlaceLike,
): readonly string[] {
  if (schoolId !== 'pu' || !findBundledProvidencePlace(location)) return [];
  return PUBLISHED_BUILDING_UNITS.get(location.id)?.terms ?? [];
}

// Only independently published office floors belong here. For Academic Affairs,
// the source identifies the General Affairs section, not every office of the division.
// https://osa.pu.edu.tw/ ; https://dorac.pu.edu.tw/p/412-1059-3937.php?Lang=zh-tw
// https://b007.pu.edu.tw/
const PUBLISHED_UNIT_TERMS_BY_BUILDING_FLOOR = new Map<string, ReadonlyMap<string, readonly string[]>>([
  ['pu-zhugu', HALL_UNIT_TERMS_BY_FLOOR],
  ['pu-library', LIBRARY_FACILITY_TERMS_BY_FLOOR],
  ['pu-wenxing', new Map([
    ['2', ['綜合業務組', '教務處綜合業務組']],
    ['3', ['學生事務處', '學務處']],
  ])],
  ['pu-siyuan', new Map([
    ['3', ['管理學院', '管理學院辦公室']],
  ])],
]);

/** Published unit or facility aliases for an explicit floor; not a POI floor field. */
export function providencePublishedDepartmentFloorSearchTerms(
  schoolId: string,
  location: CampusMapPlaceLike,
  floor: string,
): readonly string[] {
  if (schoolId !== 'pu' || !findBundledProvidencePlace(location)) return [];
  return PUBLISHED_UNIT_TERMS_BY_BUILDING_FLOOR.get(location.id)?.get(floor) ?? [];
}

function samePlace(a: CampusMapPlaceLike, b: ProvidencePlace): boolean {
  // Nearby same-name stops may serve different directions. When the live
  // record declares stop IDs, it must cover every bundled ID before hiding
  // that marker. Keep the old proximity fallback only for legacy records
  // without stop metadata.
  if (a.category !== '公車站' || b.category !== '公車站' ||
      a.name !== b.name || !samePlaceCoordinates(a, b)) return false;
  if (!Object.prototype.hasOwnProperty.call(a, 'transitStopIds')) return true;
  const ids = (a as CampusMapPlaceLike & { transitStopIds?: unknown }).transitStopIds;
  if (!Array.isArray(ids) || ids.length === 0) return false;
  // Array.every skips sparse slots. A partial cache must not hide a known stop.
  for (const id of ids) {
    if (typeof id !== 'string' || id.trim() !== id || id.length === 0) return false;
  }
  return Boolean(b.transitStopIds?.length &&
    b.transitStopIds.every((id) => ids.includes(id)));
}

/**
 * 靜宜第一版地點組裝：
 * - Firestore 有地點時以它為準，只補上還沒有的公車站牌，讓建築與站牌同圖。
 * - Firestore 確認為空時，改用隨附的 OpenStreetMap 建築資料加站牌。
 * - 其他學校原樣回傳，不混入靜宜資料。
 */
export function withProvidenceCampusPlaces(
  schoolId: string,
  locations: readonly CampusMapPlaceLike[],
): CampusMapPlaceLike[] {
  if (schoolId !== 'pu') return [...locations];
  // A nonempty but malformed cache is not a confirmed empty server response.
  // Drop unrenderable records without replacing the remaining server catalog.
  const base: readonly CampusMapPlaceLike[] = locations.length
    ? locations.filter((place) => place != null && typeof place === 'object' &&
        !Array.isArray(place) && typeof place.id === 'string' && place.id.trim() !== '' &&
        typeof place.name === 'string' && place.name.trim() !== '' &&
        // A malformed cached row with the exact bundled stop ID would hide
        // the dated transit marker and could offer an invalid navigation target.
        // Keep valid server rows authoritative, including moved stops.
        (!bundledBusStopIds.has(place.id) || validPlaceCoordinates(place)))
    : PROVIDENCE_CAMPUS_PLACES;
  const idCounts = new Map<string, number>();
  for (const place of base) {
    idCounts.set(place.id, (idCounts.get(place.id) ?? 0) + 1);
  }
  // Do not overwrite server descriptions or attach official unit facts to
  // ambiguous/reused POIs. Unit locations do not establish indoor routes.
  const merged = base.map((place) => {
    const published = PUBLISHED_BUILDING_UNITS.get(place.id);
    if (!published || !findBundledProvidencePlace(place) ||
        idCounts.get(place.id) !== 1 ||
        typeof place.description !== 'string' || place.description.trim()) return place;
    return { ...place, description: published.description };
  });
  for (const stop of PROVIDENCE_BUS_STOPS) {
    // 同 ID 以伺服器／既有紀錄為準；不同 ID 仍用名稱＋鄰近座標保守去重。
    if (merged.some((place) => place.id === stop.id || samePlace(place, stop))) continue;
    merged.push(stop);
  }
  return merged.sort((a, b) => a.name.localeCompare(b.name, 'zh-Hant'));
}

export function providencePlaceSourceUrl(
  schoolId: string,
  location: CampusMapPlaceLike,
): string | null {
  if (schoolId !== 'pu') return null;
  return findBundledProvidencePlace(location)?.sourceUrl ?? null;
}

/** 只有單一來源、還沒交叉確認的地點，畫面會老實標「待確認」。 */
export function isProvidencePendingVerification(
  schoolId: string,
  location: CampusMapPlaceLike,
): boolean {
  if (schoolId !== 'pu') return false;
  return findBundledProvidencePlace(location)?.verification === 'single-source';
}

// Normalize only user-facing search text, never IDs, coordinates, or provenance.
// Full-width Latin letters/digits and ideographic spaces commonly come from
// Chinese input methods and copied room/facility labels. Preserve the existing
// substring rule: do not infer a room or combine unrelated search terms.
function normalizeMapSearchText(value: string): string {
  return value.normalize('NFKC').replace(/\s+/g, ' ').trim().toLocaleLowerCase('zh-TW');
}

function mapClientSearchText(location: CampusMapPlaceLike): string {
  // Sourced markers may already carry a description (print, dorm rules). Still
  // search the published unit/facility copy used when that field is empty, so
  // directory phrases such as「B2 自習室」match the building without writing
  // over identity, coordinates, or the live description.
  const published = findBundledProvidencePlace(location)
    ? PUBLISHED_BUILDING_UNITS.get(location.id)
    : undefined;
  return [locationSearchText(location), published?.description, ...(published?.terms ?? [])]
    .filter(Boolean)
    .join(' ');
}

export function locationMatchesSearch(location: CampusMapPlaceLike, rawTerm: string): boolean {
  const term = normalizeMapSearchText(rawTerm);
  if (!term) return true;
  return normalizeMapSearchText(mapClientSearchText(location)).includes(term);
}
