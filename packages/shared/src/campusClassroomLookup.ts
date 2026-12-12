import { toPublicSchoolId } from './schoolIds';
import {
  PROVIDENCE_BUS_STOPS,
  PROVIDENCE_CAMPUS_PLACES,
  providencePlaceSourceUrl,
  type CampusMapPlaceLike,
} from './providenceCampusMap';

export const MAX_CAMPUS_CLASSROOM_QUERY_LENGTH = 120;
/** Category labels may carry long parenthetical annotations; do not reuse the
 * 120-character query cap or a trailing `/ Temporary` can be sliced away. */
export const MAX_CAMPUS_CATEGORY_LENGTH = 2000;

function withoutClassroomControlCharacters(text: string): string {
  return text.replace(/[\p{Cc}\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu, ' ');
}

/** Keep the supplied room wording; normalization for matching happens separately. */
export function normalizeCampusClassroomQuery(value: unknown): string {
  if (typeof value !== 'string') return '';
  const text = withoutClassroomControlCharacters(value).replace(/\s+/g, ' ').trim();
  return Array.from(text).slice(0, MAX_CAMPUS_CLASSROOM_QUERY_LENGTH).join('').trim();
}

function validSchoolId(value: string | null | undefined): string | null {
  const id = value?.trim();
  if (!id || ['all', 'personal', 'unavailable-campus'].includes(id)) return null;
  return /^[a-z0-9](?:[a-z0-9-]{0,78}[a-z0-9])?$/.test(id) ? id : null;
}

/** A room is a search request, never an invented destination or an inferred floor. */
export function buildCampusClassroomMapHref({
  schoolId,
  location,
}: {
  schoolId: string | null | undefined;
  location: unknown;
}): string | null {
  const school = validSchoolId(schoolId);
  const query = normalizeCampusClassroomQuery(location);
  if (!school || !query) return null;
  return `/map?${new URLSearchParams({ schoolId: school, query })}`;
}

export type CampusClassroomResolution<T extends CampusMapPlaceLike> = {
  query: string;
  status: 'empty' | 'unmatched' | 'matched' | 'ambiguous';
  matches: readonly T[];
  matchKind?: 'primary' | 'catalog' | 'alias';
};

function comparisonText(value: unknown): string {
  return normalizeCampusClassroomQuery(value).normalize('NFKC').toLocaleLowerCase('zh-TW');
}

/** Two consecutive floor markers without a room are ambiguous, not a room.
 * For example 3F-4F or 3樓4F can describe a floor range. Do not choose a
 * building destination from that notation alone. A three-digit room such
 * as 303F is still valid, and no floor or room position is inferred. */
function hasOnlyTwoFloorMarkers(suffix: string): boolean {
  const floor = '(?:b?\\d{1,2}\\s*f|(?:地下|地上)?(?:\\d{1,2}|[一二三四五六七八九十]{1,3})樓)';
  return new RegExp('^[\\s:：,，·#/–—-]*' + floor + '[\\s,，:：·/–—-]*' + floor + '(?:\\s*(?:教室|室))?$', 'u').test(suffix);
}

function comparablePublicName(value: unknown): string {
  if (typeof value !== 'string') return '';
  return withoutClassroomControlCharacters(value).normalize('NFKC').toLocaleLowerCase('zh-TW')
    .replace(/\s+/g, ' ').trim();
}

export function campusPlaceNameMatchesQuery(name: string, query: string): boolean {
  const comparableQuery = comparablePublicName(query);
  return Boolean(comparableQuery) && comparablePublicName(name) === comparableQuery;
}

/** This only recognizes a suffix as room wording; it does not decode its building or floor. */
function isRoomSuffix(value: string): boolean {
  const suffix = value.replace(/^[\s:：,，·#/–—-]+/, '').trim();
  const room = '(?:(?:room|教室|室)\\s*)?[a-z]{0,8}\\s*-?\\s*\\d{1,5}[a-z]?(?:\\s*(?:教室|室))?';
  const floor = '(?:b?\\d{1,2}\\s*f|(?:地下|地上)?(?:\\d{1,2}|[一二三四五六七八九十]{1,3})樓)';
  // Bare 3F / B1F is a floor designation, even if the generic room
  // pattern could interpret its final F as an alphabetic room suffix.
  if (hasOnlyTwoFloorMarkers(suffix) || new RegExp(`^${floor}(?:\\s*(?:教室|室))?$`, 'u').test(suffix)) return false;
  if (new RegExp(`^${room}$`, 'u').test(suffix)) return true;
  // A timetable may explicitly write floor and room together (3F303 / 3樓303).
  // Accept only an immediately following numeric room, not arbitrary letter suffixes;
  // this still identifies a building POI, never a surveyed floor or indoor route.
  const adjoiningRoom = '\\d{1,5}[a-z]?(?:\\s*(?:教室|室))?';
  // A floor marker alone is not a classroom; require an explicit room number.
  return new RegExp(`^${floor}(?:[\\s,，:：·/\\-]+${room}|${adjoiningRoom})$`, 'u').test(suffix);
}

/** Classrooms belong to buildings, not a stop, car park, road or gateway
 * with the same name. This is a narrow denylist, not a school-specific
 * building whitelist: libraries, dormitories and teaching halls remain valid.
 * No room number, floor or entrance is inferred from the excluded POIs.
 */
const NON_CLASSROOM_POI_CATEGORIES = new Set([
  '公車站', '公車站牌', '公車', '停車', '停車場', '交通', '道路',
  '校車站', '接駁站', '巴士站', '校門', '出入口',
  'bus', 'bus stop', 'bus_stop', 'bus-stop', 'bus station', 'bus_station', 'bus-station',
  'shuttle stop', 'shuttle_stop', 'shuttle-stop', 'transit', 'parking', 'car park', 'car_park',
  'road', 'gate', 'entrance',
  // Restaurant/retail POIs may point to a teaching building through a
  // Firestore `building` field, but their own coordinates are not its entrance.
  // parseCampusMapRecord maps the legacy `convenience` category to 生活.
  '餐飲', '餐廳', '咖啡廳', '商店', '販賣部', '生活',
  'restaurant', 'cafe', 'cafeteria', 'food court', 'food_court',
  'shop', 'store', 'convenience store', 'convenience_store', 'atm',
]);

/** Match bundled stop IDs against the actual published catalog, rather
 * than inferring transport identity from a place name or an ID prefix.
 * A Firestore replacement can accidentally omit optional transitStopIds;
 * the bundled stop ID must still never become a classroom destination.
 */
const PUBLISHED_PROVIDENCE_BUS_STOP_IDS = new Set(PROVIDENCE_BUS_STOPS.map((stop) => stop.id));

/** A server row reusing a published building ID must still match that
 * building's sourced name and approximate coordinates. An ID alone cannot
 * authorize classroom routing after a Firestore replacement or bad import.
 * Unknown IDs and other schools retain the existing shared resolver behavior.
 */
const PUBLISHED_PROVIDENCE_PLACES = new Map(PROVIDENCE_CAMPUS_PLACES.map((place) => [place.id, place]));

function hasTransitStopIdentity(location: CampusMapPlaceLike, school: string): boolean {
  // Some imported Firestore rows store a single stop ID as a string, or
  // contain malformed non-string array elements. Treat a nonblank marker
  // conservatively as transit identity; never route it to a classroom.
  const ids: unknown = 'transitStopIds' in location ? location.transitStopIds : undefined;
  // A malformed scalar (number, boolean, object) is not an absence of stop
  // metadata. Conservatively reject it rather than risk a false classroom POI.
  const hasMarker = typeof ids === 'string'
    ? ids.trim().length > 0
    : Array.isArray(ids)
      ? ids.some(
          (id: unknown) => typeof id === 'string' ? id.trim().length > 0 : id != null,
        )
      : ids != null;
  return hasMarker || (school === 'pu' && PUBLISHED_PROVIDENCE_BUS_STOP_IDS.has(location.id));
}

/** A reused published hall ID must not inherit a nearby stop's coordinates.
 * Compare squared degree distance only for already-sourced Providence halls.
 */
function closerToPublishedStopThanSourcedHall(
  school: string,
  location: CampusMapPlaceLike,
  published: CampusMapPlaceLike | undefined,
): boolean {
  if (school !== 'pu' || !published) return false;
  const hallDistance = (location.lat - published.lat) ** 2 + (location.lng - published.lng) ** 2;
  return PROVIDENCE_BUS_STOPS.some((stop) => {
    const stopDistance = (location.lat - stop.lat) ** 2 + (location.lng - stop.lng) ** 2;
    return stopDistance < hallDistance;
  });
}


/** Firestore may nest or chain campus/terminal annotations, such as
 * "Bus Stop (Campus (Inbound))" or "餐飲 [North [B1]]". The old single-level
 * 32-character suffix matcher missed those otherwise explicit stop categories.
 * Unwind only complete, balanced trailing groups: never classify an unrelated
 * building merely because its label contains the word "bus" or "交通".
 * categoryComparisonText bounds the input to MAX_CAMPUS_CATEGORY_LENGTH.
 */
function stripTrailingCategoryQualifiers(value: string): string {
  let unqualified = value;
  while (unqualified.endsWith(')') || unqualified.endsWith(']')) {
    const expectedOpeners: string[] = [];
    let start = -1;
    for (let index = unqualified.length - 1; index >= 0; index -= 1) {
      const char = unqualified[index];
      if (char === ')') expectedOpeners.push('(');
      else if (char === ']') expectedOpeners.push('[');
      else if (char === '(' || char === '[') {
        if (expectedOpeners.pop() !== char) { start = -1; break; }
        if (expectedOpeners.length === 0) { start = index; break; }
      }
    }
    if (start <= 0) break;
    unqualified = unqualified.slice(0, start).trim();
  }
  return unqualified;
}

/** Compare explicit non-building category roots, not substrings of legitimate
 * building labels such as "交通工程學院". Importers may append descriptive
 * qualifiers with punctuation instead of brackets (e.g. "公車站 / 校內").
 * Only a complete root category before a separator may exclude a POI.
 */


function categoryComparisonText(value: unknown): string {
  if (typeof value !== 'string') return '';
  const cleaned = value
    .replace(/[\p{Cc}\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return Array.from(cleaned)
    .slice(0, MAX_CAMPUS_CATEGORY_LENGTH)
    .join('')
    .trim()
    .normalize('NFKC')
    .toLocaleLowerCase('zh-TW');
}

/** If a qualifier was truncated or left unclosed, use the text before the
 * still-open parenthesis or bracket so "Bus Stop (Campus / Inbound…" still
 * reduces to bus stop. */
function prefixBeforeUnclosedQualifier(category: string): string {
  let depth = 0;
  let start = -1;
  for (let index = 0; index < category.length; index += 1) {
    const char = category[index];
    if (char === '(' || char === '[') {
      if (depth === 0) start = index;
      depth += 1;
    } else if ((char === ')' || char === ']') && depth > 0) {
      depth -= 1;
      if (depth === 0) start = -1;
    }
  }
  return depth > 0 && start >= 0 ? category.slice(0, start).trim() : category;
}

function firstExternalCategoryAnnotationRoot(category: string): string {
  let depth = 0;
  for (let index = 0; index < category.length; index += 1) {
    const char = category[index];
    if (char === '(' || char === '[') depth += 1;
    else if ((char === ')' || char === ']') && depth > 0) depth -= 1;
    else if (depth === 0) {
      if ('/:：／|｜·'.includes(char)) return category.slice(0, index).trim();
      if ('–—'.includes(char)) return category.slice(0, index).trim();
      // A hyphen is a separator when spaced on both sides, or when a
      // shortened display label leaves a trailing " -" with no right-hand text.
      if (
        char === '-' &&
        /\s/.test(category[index - 1] ?? '') &&
        (index === category.length - 1 || /\s/.test(category[index + 1] ?? ''))
      ) {
        return category.slice(0, index).trim();
      }
    }
  }
  return category;
}

function isExplicitNonClassroomCategory(value: unknown): boolean {
  const category = categoryComparisonText(value);
  if (!category) return false;
  if (NON_CLASSROOM_POI_CATEGORIES.has(stripTrailingCategoryQualifiers(category))) return true;
  // Split only on standalone annotation separators outside balanced
  // parentheses or brackets. "Bus Stop (Campus / Inbound) / Temporary"
  // must still reduce to bus stop; a slash inside the qualifier must not.
  // A bare ASCII hyphen within a code/name is not a delimiter.
  const root = firstExternalCategoryAnnotationRoot(category);
  if (root !== category && NON_CLASSROOM_POI_CATEGORIES.has(stripTrailingCategoryQualifiers(root))) {
    return true;
  }
  // A truncated or unclosed qualifier can hide the trailing annotation;
  // still honour the explicit root before the still-open group.
  const unclosed = prefixBeforeUnclosedQualifier(category);
  return unclosed !== category && NON_CLASSROOM_POI_CATEGORIES.has(stripTrailingCategoryQualifiers(unclosed));
}

/** Missing school scope is legacy/unscoped even when an importer writes
 * null, undefined or whitespace instead of omitting the property. Such rows
 * must still reserve their IDs; otherwise an ambiguous duplicate can be
 * selected by the map using a published building's ID. A real foreign-school
 * marker (or malformed non-string marker) is never treated as local.
 */
function isCandidateInSchoolScope(location: CampusMapPlaceLike, school: string): boolean {
  if (!('schoolId' in location)) return true;
  const suppliedSchool: unknown = location.schoolId;
  if (suppliedSchool == null) return true;
  if (typeof suppliedSchool !== 'string') return false;
  // Imported school IDs may be padded; trimming must apply to matching as
  // well as empty checks, otherwise a same-school duplicate evades ID safety.
  const normalizedSchool = suppliedSchool.trim();
  return !normalizedSchool || normalizedSchool === school;
}

function nameMatchesRoom(query: string, suppliedName: unknown): boolean {
  const name = comparisonText(suppliedName);
  if (!name) return false;
  if (query === name) return true;
  // A short name is derived only from a provided building label. No campus code dictionary.
  const shortened = name.replace(/(?:大樓|樓|\s+(?:building|hall))$/u, '').trim();
  const names = [name];
  if (shortened !== name && Array.from(shortened).length >= 2) names.push(shortened);
  return names.some((candidate) => {
    if (!query.startsWith(candidate)) return false;
    const suffix = query.slice(candidate.length);
    // A shorter alias must not consume the original building suffix as a room:
    // "Providence Hall 3F" is a floor-only request, not "Providence" + room "Hall 3F".
    // The full sourced name was checked first, so legitimate "Hall 303" still works.
    if (candidate !== name && suffix.startsWith(name.slice(candidate.length))) return false;
    // "Lab" must not become "Laboratory 101" merely through a Latin prefix collision.
    if (/[a-z]$/u.test(candidate) && /^[a-z]/u.test(suffix)) return false;
    // "R101" does not establish that the building is "R1" and the room is "01".
    if (/\d$/u.test(candidate) && !/^(?:[\s:：,，·#/–—-]|教室|室)/u.test(suffix)) return false;
    return isRoomSuffix(suffix);
  });
}

/**
 * The legacy PH building-code entry is from the University's 2026-05-06 table
 * (https://dorac.pu.edu.tw/p/16-1059-71708.php?Lang=zh-tw)
 * and OITS bilingual building name
 * (https://oits.pu.edu.tw/p/406-1002-2655,r207.php?Lang=zh-tw).
 * A code never establishes a room, floor, entrance or indoor route.
 */
const VERIFIED_CLASSROOM_BUILDING_CODES = [
  { schoolId: 'pu', code: 'ph', buildingNames: ['主顧樓', 'Providence Hall'] },
] as const;

/** A bundled, source-identified POI cannot inherit a different building's
 * classroom destination just because Firestore adds a `building` label.
 * Allow its own sourced name and explicitly verified bilingual code aliases;
 * other schools and unsourced records retain the existing matching behavior.
 */

/** Official English names from the campus POI catalog, keyed by the same
 * published Providence IDs. A name aliases only that sourced ID; it does not
 * confer identity on an unsourced or relabelled POI.
 */
const PUBLISHED_PROVIDENCE_ENGLISH_NAMES = new Map<string, readonly string[]>([
  ['pu-zhugu', ['Providence Hall']],
  ['pu-renyuan', ['Anthony Kuo Hall']],
  ['pu-boduo', ['St. Peter Hall']],
  ['pu-wenxing', ['Wen Xing Hall']],
  ['pu-gelun', ['Theodore Guerin Hall']],
  ['pu-fangji', ['St. Francis Hall']],
  ['pu-siyuan', ['Si Yuan Hall']],
  ['pu-jingan', ['Jing An Hall']],
  ['pu-library', ['Gaesia Library']],
  // campusPois.js uses "Chapel"; the mobile catalog uses the full title.
  ['pu-chapel', ['Chapel', 'Chapel of Our Lady of Providence']],
  ['pu-jingyuan', ['Jingyuan Cafeteria']],
  ['pu-yiyuan', ['Yiyuan Cafeteria']],
  ['pu-gym', ['John Paul II Sports Hall']],
  ['pu-health', ['Health Center']],
  ['pu-parking-moto', ['Motorcycle Parking']],
]);

// Additional official names serve as fallbacks when a primary match is absent.
// The registrar's 2026-05-06 bilingual building table uses these two
// alternate spellings; reuse the existing sourced outdoor POIs only.
const PROVIDENCE_OFFICIAL_ALIASES = new Map<string, readonly string[]>([
  // Registrar bilingual building table (2026-05-06):
  // https://dorac.pu.edu.tw/p/16-1059-71708.php?Lang=zh-tw
  ['pu-gelun', ['格倫大樓']],
  ['pu-boduo', ['St Peter Hall']],
  // Official admissions contact (checked 2026-11-24):
  // https://hstopu.pu.edu.tw/p/412-1105-1496.php
  ['pu-wenxing', ['Bishop Kupfer Hall']],
  // Official bilingual facilities page (checked 2026-11-24):
  // https://dpcd.pu.edu.tw/p/412-1047-3561.php
  ['pu-library', ['Luking Library']],
  ['pu-gym', ['John Paul II Stadium']],
  // Official university archives campus directory (checked 2026-11-24):
  // https://c067.pu.edu.tw/p/412-1121-4218.php
  ['pu-zhishan', ['Zhi Shan Hall']],
  ['pu-xijia', ['Schultz Hall']],
  ['pu-sigao', ['St. Bosco Hall']],
  ['pu-monastery', ['Our Lady of Providence Convent']],
]);

// Public venue names and published room codes are exact lookup-only hints, not alternative building
// identities or room coordinates. Source: official campus directory
// https://c067.pu.edu.tw/p/412-1121-4218.php (checked 2026-12-02).
// Keep them separate from building aliases so arbitrary appended room/floor
// strings and Firestore identity overrides cannot be authorized by a venue.
const PROVIDENCE_OFFICIAL_VENUE_NAMES = new Map<string, readonly string[]>([
  // Official venue equipment list, revision 2026-09-02, p.3:
  // https://dbs.pu.edu.tw/var/file/69/1069/img/1196/site-1-2.pdf
  // Exact venue labels/room code only; the marker is still the outdoor hall.
  ['pu-renyuan', [
    '國際會議廳', '任垣樓國際會議廳', '任垣樓 國際會議廳',
    '任垣講堂', '任垣樓441創客工作室', '任垣樓 441 創客工作室',
    '3C-308', '任垣樓3C-308創新學習教室', '任垣樓 3C-308 創新學習教室',
    // OITS computer-room booking list and office footer (checked 2026-12-04):
    // https://oits.pu.edu.tw/p/406-1002-2650,r207.php?Lang=zh-tw
    // The venue management rules (2026-09-02, art. 2, p. 1) place OITS
    // computer rooms in Renyuan and separately list Zhu Gu third-floor rooms:
    // https://dbs.pu.edu.tw/var/file/69/1069/img/1196/site-1-1.pdf
    // Cross-referenced building lookup only; no entrance or access claim.
    '計107', '計201', '計203', '計205', '計206', '計208',
    '計301', '計303', '計306', '計308', '計310',
    // General Affairs venue directory (checked 2026-12-07):
    // https://dbs.pu.edu.tw/p/407-1069-418-1.php?Lang=zh-tw
    '任垣樓電腦教室', '任垣樓 電腦教室',
    // Official venue equipment list, 2026-09-02, p.3 (see above).
    '任垣樓視聽教室', '任垣樓 視聽教室', '任垣樓語言教室', '任垣樓 語言教室', '任垣藝廊',
  ]],
  ['pu-boduo', [
    // 2026 summer works notice; opening/completion unverified. Building lookup only.
    // https://dorac.pu.edu.tw/p/406-1059-71620%2Cr772.php?Lang=zh-tw
    '伯鐸215多功能教室', '伯鐸樓215多功能教室', '伯鐸336外語創新學習未來教室', '伯鐸樓336外語創新學習未來教室',
    '小劇場', '伯鐸樓小劇場', '伯鐸樓 小劇場',
    '伯鐸樓101小劇場', '伯鐸樓 101 小劇場',
    // Chinese Literature department teaching rooms (checked 2026-12-08):
    // https://c088.pu.edu.tw/p/412-1158-699.php
    // Match building-qualified exact room labels; the destination is the existing outdoor POI.
    '伯鐸樓121視聽專業階梯教室', '伯鐸樓 121 視聽專業階梯教室',
    '伯鐸樓122書法專業教室', '伯鐸樓 122 書法專業教室',
    '伯鐸樓132多功能學習教室', '伯鐸樓 132 多功能學習教室',
    '伯鐸樓331專業錄音室', '伯鐸樓 331 專業錄音室',
    '伯鐸樓433研究生教室暨研討室', '伯鐸樓 433 研究生教室暨研討室',
    '伯鐸樓227多功能專業教室', '伯鐸樓 227 多功能專業教室',
  ]],
  ['pu-zhugu', [
    // 2026 summer works notice; opening/completion unverified. Building lookup only.
    // https://dorac.pu.edu.tw/p/406-1059-71620%2Cr772.php?Lang=zh-tw
    '主顧430 iConnect Hub智鏈樞紐中心', '主顧樓430 iConnect Hub 智鏈樞紐中心', '主顧430 iConnect Hub 智鏈樞紐中心',
    '主顧樓115演講廳', '主顧樓 115 演講廳',
    // Official venue equipment list, 2026-09-02, p.3.
    '主顧樓電腦教室', '主顧樓 電腦教室',
    // OITS hardware list explicitly uses these shortened classroom codes:
    // https://oits.pu.edu.tw/p/406-1002-2653,r207.php?Lang=zh-tw
    // The booking list uses 主顧316 etc.; existing full-name matching remains.
    '主316', '主320', '主322', '主324',
    // Department of Information Management published lab directory (checked 2026-12-04):
    // https://c078.pu.edu.tw/p/412-1141-4886.php?Lang=zh-tw
    // Exact names and published name/code combinations only; no access or indoor route claim.
    'APP與人機互動實驗室', 'APP與人機互動實驗室(主顧403)',
    '企業資源規劃實驗室', '企業資源規劃實驗室(主顧405)',
    '物聯網與行動裝置應用實驗室', '物聯網與行動裝置應用實驗室(主顧407)',
    '資料庫與資料探勘實驗室', '資料庫與資料探勘實驗室(主顧409)',
    '資訊安全與網路管理實驗室', '資訊安全與網路管理實驗室(主顧411)',
    '多媒體技術與應用實驗室', '多媒體技術與應用實驗室(主顧413)',
    '人工智慧應用實驗室', '人工智慧應用實驗室(主顧415)',
    // CSIE current lab directory: https://csie.pu.edu.tw/p/412-1110-3024.php?Lang=zh-tw
    // Building corroboration by explicit room number in the department's older directory:
    // https://csie.pu.edu.tw/p/404-1110-13817.php?Lang=zh-tw (both checked 2026-12-07).
    // Use current titles, not superseded lab names; outdoor hall only, no access or floor claim.
    '資工系專業教室', '307-資工系專業教室',
    '數位晶片設計實驗室', '504-數位晶片設計實驗室',
    '計算機硬體與嵌入式系統實驗室', '507-計算機硬體與嵌入式系統實驗室',
    '高性能人工智慧與網路實驗室', '509-高性能人工智慧與網路實驗室',
    '演算工程與智慧醫療實驗室', '513-演算工程與智慧醫療實驗室',
    '智慧系統開發與網路安全實驗室', '517-智慧系統開發與網路安全實驗室',
    '多媒體與軟體應用實驗室', '519-多媒體與軟體應用實驗室',
  ]],
  ['pu-jingan', [
    // 2026 summer works notice; opening/completion unverified. Building lookup only.
    // https://dorac.pu.edu.tw/p/406-1059-71620%2Cr772.php?Lang=zh-tw
    '靜安227智慧大數據人才培育教室', '靜安樓227智慧大數據人才培育教室',
    '靜安樓101演講廳', '靜安樓 101 演講廳',
    // College of Science facilities directory (checked 2026-12-11):
    // https://sc.pu.edu.tw/p/412-1003-1010.php?Lang=zh-tw
    // Named venues and their published room wording only; outdoor hall lookup,
    // not indoor coordinates, current access or a generalized room-code rule.
    '理學院會議室', '理學院會議室(靜安101)',
    '財工系金融智能實驗室', '財工系金融智能實驗室(靜安201)',
    '財工系財經專業實作暨諮詢服務中心', '財工系財經專業實作暨諮詢服務中心(靜安323)',
    '生物醫學數學中心', '生物醫學數學中心(靜安427)',
    '精密儀器中心', '精密儀器中心(靜安132)',
    '太陽能源實驗室', '太陽能源實驗室(靜安302)',
    '統計專業教室', '統計專業教室(靜安227)',
  ]],
  ['pu-siyuan', [
    // 2026 summer works notice; opening/completion unverified. Building lookup only.
    // https://dorac.pu.edu.tw/p/406-1059-71620%2Cr772.php?Lang=zh-tw
    '思源325普通教室', '思源樓325普通教室',
    '思源樓113演講廳', '思源樓 113 演講廳']],
  ['pu-wenxing', [
    '文興樓一樓會議廳',
    // Procurement notices explicitly identify BK-203 as Wenxing's second meeting room.
    // https://pur.pu.edu.tw/p/406-1008-76874%2Cr63.php?Lang=zh-tw
    // https://pur.pu.edu.tw/p/406-1008-77101%2Cr60.php?Lang=zh-tw (checked 2026-12-08).
    // Exact venue only: do not generalize BK to unverified room numbers or grant access.
    'BK-203', 'BK203', '文興樓二樓第二會議室', '文興樓二樓 第二會議室',
    'BK-203 文興樓二樓 (第二會議室)(大)',
  ]],
  ['pu-library', ['蓋夏廳', '蓋夏圖書館蓋夏廳', '蓋夏圖書館 蓋夏廳']],
  // General Affairs venue directory (checked 2026-12-07):
  // https://dbs.pu.edu.tw/p/407-1069-418-1.php?Lang=zh-tw
  // Exact public venue wording only. These resolve to existing outdoor POIs,
  // not to room coordinates, access permissions, or a verified indoor route.
  // Additional teaching and sports venues: official venue equipment list,
  // 2026-09-02, pp.3–4: https://dbs.pu.edu.tw/var/file/69/1069/img/1196/site-1-2.pdf
  // Building-level lookup only; the document lists restricted venues too.
  ['pu-zhishan', ['至善樓大禮堂', '至善樓 大禮堂', '至善樓鏡子教室', '至善樓 鏡子教室', '至善樓動靜教室', '至善樓 動靜教室']],
  ['pu-gym', [
    '體育館羽球場', '體育館桌球室', '體育館1F健身中心', '體育館 1F 健身中心',
    '體育館運動資訊中心', '體育館101會議室', '體育館 101 會議室',
    '體育館飛輪教室', '體育館攀岩場', '體育館3F健身中心', '體育館 3F 健身中心',
    '體育館舞蹈教室', '體育館籃排球場', '體育館多功能教室',
  ]],
  ['pu-fangji', [
    // 2026 summer works notice; opening/completion unverified. Building lookup only.
    // https://dorac.pu.edu.tw/p/406-1059-71620%2Cr772.php?Lang=zh-tw
    '方濟B014永續發展多功能教室', '方濟樓B014永續發展多功能教室',
    '惠三廳', '方濟樓惠三廳', '方濟樓 惠三廳']],
  // Exact published teaching-space identifiers, not a general G/格 prefix.
  // Food & Nutrition: https://c046.pu.edu.tw/p/404-1079-34990.php?Lang=zh-tw
  // Tourism: https://c050.pu.edu.tw/p/404-1083-4501.php?Lang=zh-tw
  // Checked 2026-12-04: the food department explicitly groups G215、217、219
  // as discussion rooms and lists G102 as its office. Tourism lists its
  // office as 格倫樓603 in the site footer. Expand only those explicit entries;
  // no general G/格 prefix, room coordinates, floor inference, entrance,
  // access permission or indoor route.
  ['pu-gelun', [
    'G102', 'G113', 'G127', 'G215', 'G217', 'G219', 'G307', 'G325', 'G327',
    'G402', 'G412', 'G415', 'G417', 'G511', 'G513',
    // Food & Nutrition teaching-environment directory above (rechecked 2026-12-11).
    // Exact code + title pairs only; generic titles and other G codes remain unknown.
    // Reuse the existing outdoor hall, never a floor, entrance or room position.
    'G113營養教育推廣室', 'G113 營養教育推廣室',
    'G325生物技術實驗室', 'G325 生物技術實驗室',
    'G327細胞培養室', 'G327 細胞培養室',
    'G402碩士班討論室', 'G402 碩士班討論室',
    'G412教學實驗室', 'G412 教學實驗室',
    'G415教學實驗室', 'G415 教學實驗室',
    'G417烹調實習教室', 'G417 烹調實習教室',
    'G511團膳供餐教室', 'G511 團膳供餐教室',
    'G513團膳烹調實習教室', 'G513 團膳烹調實習教室',
    '格501', '格502', '格504', '格506', '格512', '格516', '格518',
    '格602', '格603', '格604', '格606', '格608', '格610', '格614', '格616',
  ]],
]);

/** Exact official venue titles may be copied with spaces around a room-code
 * hyphen or parentheses. Do not drop punctuation or internal title spaces:
 * a different room number, title, or appended floor still cannot match. */
function venueComparisonText(value: unknown): string {
  return comparablePublicName(value).replace(/\s*([()\-])\s*/gu, '$1');
}

function matchesSourcedProvidenceVenue(query: string, published: CampusMapPlaceLike): boolean {
  const comparable = venueComparisonText(query);
  return PROVIDENCE_OFFICIAL_VENUE_NAMES.get(published.id)?.some(
    (name) => venueComparisonText(name) === comparable,
  ) ?? false;
}

function catalogBuildingNames(published: CampusMapPlaceLike): string[] {
  const names = [published.name];
  const catalogEnglish = PUBLISHED_PROVIDENCE_ENGLISH_NAMES.get(published.id);
  if (catalogEnglish) names.push(...catalogEnglish);
  if (Object.prototype.propertyIsEnumerable.call(published, 'nameEn')) {
    const nameEn: unknown = (published as { nameEn?: unknown }).nameEn;
    if (typeof nameEn === 'string' && nameEn.trim()) names.push(nameEn);
  }
  return names;
}

function isSourcedBuildingLabel(school: string, published: CampusMapPlaceLike, suppliedLabel: unknown): boolean {
  const label = comparisonText(suppliedLabel);
  if (!label) return false;
  if (catalogBuildingNames(published).some((name) => comparisonText(name) === label)) return true;
  return VERIFIED_CLASSROOM_BUILDING_CODES.some(
    (entry) =>
      entry.schoolId === school &&
      entry.buildingNames.some((name) => comparisonText(name) === comparisonText(published.name)) &&
      entry.buildingNames.some((name) => comparisonText(name) === label),
  );
}

function sourcedBuildingLabel(school: string, published: CampusMapPlaceLike | undefined, building: unknown): unknown {
  if (!published || !comparisonText(building)) return building;
  return isSourcedBuildingLabel(school, published, building) ? building : undefined;
}

// A verified code may be followed by either a room (PH303 / PH303F) or an
// explicitly written floor + room (PH3F303). This identifies the same existing
// building; the digits do not verify an indoor floor, room position or route.
// A bare 3F or 12F is a floor marker, not evidence of a classroom number.
const VERIFIED_CODE_FLOOR_ONLY_SUFFIX = /^[\s:：-]*b?\d{1,2}\s*f(?:\s*(?:教室|室))?$/u;
const VERIFIED_CODE_ROOM_SUFFIX = /^[\s:：-]*\d{1,5}[a-z]?(?:\s*(?:教室|室))?$/u;
const VERIFIED_CODE_FLOOR_ROOM_SUFFIX =
  /^[\s:：-]*(?:b?\d{1,2}\s*f|(?:地下|地上)?(?:\d{1,2}|[一二三四五六七八九十]{1,3})樓)(?:[\s,，:：·/\-]+)?\d{1,5}[a-z]?(?:\s*(?:教室|室))?$/u;

/**
 * 2026-05-06 official summer-course building abbreviation table:
 * https://dorac.pu.edu.tw/p/16-1059-71708.php?Lang=zh-tw
 * These six additional codes map only to the existing cross-checked POI IDs.
 * C, 1R and 2R are intentionally not mapped without a separately verified pin.
 */
const VERIFIED_PROVIDENCE_CODE_BY_PLACE_ID = new Map<string, string>([
  ['pu-renyuan', 'ak'],
  ['pu-boduo', 'sp'],
  ['pu-jingan', 'ja'],
  ['pu-fangji', 'sf'],
  ['pu-siyuan', 'sy'],
  ['pu-gelun', 'tg'],
]);

function matchesVerifiedCodeRoomSuffix(suffix: string): boolean {
  // Copied timetable codes can use the same separators as building names
  // (e.g. AK／303). Strip only leading separators before applying the strict
  // numeric-room grammar; floor-only and multiple-room inputs remain invalid.
  const normalized = suffix.replace(/^[\s:：,，·#/–—-]+/u, '').trim();
  return !hasOnlyTwoFloorMarkers(normalized) && !VERIFIED_CODE_FLOOR_ONLY_SUFFIX.test(normalized) &&
    (VERIFIED_CODE_ROOM_SUFFIX.test(normalized) || VERIFIED_CODE_FLOOR_ROOM_SUFFIX.test(normalized));
}

function matchesSourcedProvidenceCode(query: string, published: CampusMapPlaceLike | undefined): boolean {
  if (!published) return false;
  const code = VERIFIED_PROVIDENCE_CODE_BY_PLACE_ID.get(published.id);
  return code !== undefined && query.startsWith(code) &&
    matchesVerifiedCodeRoomSuffix(query.slice(code.length));
}

function nameMatchesVerifiedCode(school: string, query: string, suppliedName: unknown): boolean {
  const name = comparisonText(suppliedName);
  if (!name) return false;
  return VERIFIED_CLASSROOM_BUILDING_CODES.some((entry) => {
    if (entry.schoolId !== school || !query.startsWith(entry.code)) return false;
    const suffix = query.slice(entry.code.length);
    return matchesVerifiedCodeRoomSuffix(suffix) &&
      entry.buildingNames.some((building) => comparisonText(building) === name);
  });
}

/**
 * The caller supplies only the current school's published map locations. This helper never
 * loads a fallback campus, guesses an alphabetic building code, or derives a floor from a room
 * number. A result refers to the original POI object and its existing coordinates.
 * Callers that classify individual candidates can supply the full campus batch
 * as publicNameLocations so exact public names still take precedence.
 */
export function resolveCampusClassroom<T extends CampusMapPlaceLike>({
  schoolId,
  query: rawQuery,
  locations,
  publicNameLocations = locations,
  intent = 'classroom',
}: {
  schoolId: string | null | undefined;
  query: unknown;
  locations: readonly T[];
  publicNameLocations?: readonly CampusMapPlaceLike[];
  /** Public search may retain primary building candidates alongside exact public places. */
  intent?: 'classroom' | 'public-search';
}): CampusClassroomResolution<T> {
  const query = normalizeCampusClassroomQuery(rawQuery);
  if (!query) return { query, status: 'empty', matches: [] };
  const school = validSchoolId(schoolId);
  if (!school) return { query, status: 'unmatched', matches: [] };
  // Only catalog metadata uses the public alias. Candidate school markers
  // still have to match the exact bound school above and below.
  const publicSchool = toPublicSchoolId(school)!;
  const comparable = comparisonText(query);
  // Imported map records are runtime data even when TypeScript callers use the
  // CampusMapPlaceLike interface. A single null row or a numeric ID must not
  // crash classroom lookup and prevent navigation to an otherwise valid hall.
  if (!Array.isArray(locations)) return { query, status: 'unmatched', matches: [] };
  const counts = new Map<string, number>();
  for (const location of locations) {
    if (!location || typeof location !== 'object' ||
        typeof location.id !== 'string' || !location.id.trim()) continue;
    // An out-of-scope campus row cannot be selected, so it must not reserve
    // this school's ID and hide a valid destination with the same identifier.
    // Rows without a schoolId still count: legacy data may be unscoped, and
    // duplicate IDs within the selected campus must continue to fail closed.
    if (!isCandidateInSchoolScope(location, school)) continue;
    // Reserve the trimmed ID without changing the original destination object.
    // A padded duplicate from an import must not evade identity checks.
    const id = location.id.trim();
    counts.set(id, (counts.get(id) ?? 0) + 1);
  }
  // Single-candidate classification must also reject duplicate IDs in the
  // full school batch; otherwise filtering first can hide an ambiguous marker.
  const fullCatalogueRows = new Map<string, CampusMapPlaceLike>();
  if (Array.isArray(publicNameLocations) && publicNameLocations !== locations) {
    const publicCounts = new Map<string, number>();
    for (const location of publicNameLocations) {
      if (!location || typeof location !== 'object' ||
          typeof location.id !== 'string' || !counts.has(location.id.trim()) ||
          !isCandidateInSchoolScope(location, school)) continue;
      const id = location.id.trim();
      publicCounts.set(id, (publicCounts.get(id) ?? 0) + 1);
      fullCatalogueRows.set(id, location);
      if (publicCounts.get(id)! > 1) counts.set(id, 2);
    }
  }
  const primaryMatches: T[] = [];
  const catalogMatches: T[] = [];
  const aliasMatches: T[] = [];
  for (const location of locations) {
    // An invalid row is never a destination. Still count duplicate *string*
    // IDs above, even when the other row is malformed, to fail closed rather
    // than let a broken import impersonate a published building ID.
    if (!location || typeof location !== 'object' ||
        typeof location.id !== 'string' || !location.id.trim() ||
        // Padded IDs still reserve their canonical ID above, but must never
        // become destinations: exact catalog/stop identity checks use raw IDs.
        location.id !== location.id.trim() ||
        counts.get(location.id) !== 1) continue;
    if (
      !Number.isFinite(location.lat) ||
      !Number.isFinite(location.lng) ||
      Math.abs(location.lat) > 90 ||
      Math.abs(location.lng) > 180 ||
      // (0, 0) is a common unset-coordinate sentinel, never a safe campus
      // classroom destination. Do not reject genuine equator/meridian points.
      (location.lat === 0 && location.lng === 0)
    )
      continue;
    if (!isCandidateInSchoolScope(location, school)) continue;
    // Recheck the existing sourced identity rather than trusting a reused ID.
    // Classroom identity accepts normalized names and verified bilingual aliases.
    // Once the supplied name is verified, use the catalog name for attribution's
    // exact-name check while preserving its coordinate check and the original POI.
    const published = publicSchool === 'pu' ? PUBLISHED_PROVIDENCE_PLACES.get(location.id) : undefined;
    // A filtered 3D point may be stale while the full catalogue has removed
    // or replaced that same ID. This applies to imported campus buildings
    // as well as the bundled Providence catalog: a stale primary match
    // must not route to a removed or relocated marker either.
    // Compare destination fields, not object identity or descriptive text.
    if (publicNameLocations !== locations) {
      const current = fullCatalogueRows.get(location.id);
      if (!current || current.id !== location.id ||
          current.name !== location.name || current.category !== location.category ||
          current.lat !== location.lat || current.lng !== location.lng ||
          current.building !== location.building || current.floor !== location.floor ||
          hasTransitStopIdentity(current, publicSchool)) continue;
    }
    const aliases = published ? PROVIDENCE_OFFICIAL_ALIASES.get(published.id) : undefined;
    if (
      published &&
      // Source identity and source category are both necessary: a matching
      // ID/name/coordinate does not make a restaurant a classroom building.
      (isExplicitNonClassroomCategory(published.category) ||
        (!isSourcedBuildingLabel(publicSchool, published, location.name) &&
          !aliases?.some((name) => campusPlaceNameMatchesQuery(name, location.name))) ||
        !providencePlaceSourceUrl(publicSchool, {
          ...location,
          name: published.name,
          // A verified bilingual building label describes this same outdoor
          // POI for classroom lookup only. Never change the original marker.
          building: isSourcedBuildingLabel(publicSchool, published, location.building) ||
            aliases?.some((name) => comparisonText(name) === comparisonText(location.building))
            ? published.building
            : location.building,
          // A floor annotation on this same outdoor POI is also lookup-only.
          // It does not verify an indoor destination and must not block a
          // classroom query that already matched before floor entered identity.
          floor: published.floor,
        }))
    ) continue;
    // A nearby transit stop can be named after a hall or carry its building
    // field in Firestore. Never promote that stop into a classroom destination.
    if (hasTransitStopIdentity(location, publicSchool) || isExplicitNonClassroomCategory(location.category) ||
        closerToPublishedStopThanSourcedHall(publicSchool, location, published)) continue;
    // A sourced clinic, chapel or sports POI must not navigate to another
    // building through an unsourced Firestore `building` override.
    const building = sourcedBuildingLabel(publicSchool, published, location.building);
    // Only public fields accepted by the existing resolver and legacy codes
    // can outrank names supplied by the catalog.
    if (
      (!published || isSourcedBuildingLabel(publicSchool, published, location.name)) &&
      [location.name, building].some((name) =>
        nameMatchesRoom(comparable, name) || nameMatchesVerifiedCode(publicSchool, comparable, name)
      )
    ) {
      primaryMatches.push(location);
    } else if (published && catalogBuildingNames(published).some((name) => nameMatchesRoom(comparable, name))) {
      catalogMatches.push(location);
    } else if (
      published &&
      (aliases?.some((name) => nameMatchesRoom(comparable, name)) ||
        matchesSourcedProvidenceCode(comparable, published) ||
        matchesSourcedProvidenceVenue(comparable, published))
    ) {
      aliasMatches.push(location);
    }
  }
  const matchKind = primaryMatches.length ? 'primary' : catalogMatches.length ? 'catalog' : 'alias';
  const matches = matchKind === 'primary' ? primaryMatches : matchKind === 'catalog' ? catalogMatches : aliasMatches;
  if (matches.length === 1) {
    const [match] = matches;
    // An inferred room (including a primary building-prefix or verified-code
    // match) must yield to another exact public name, even a non-classroom POI.
    // A general public search instead keeps primary candidates so its caller
    // can show both places as ambiguous, not silently prefer a transit stop.
    // Catalog/alias fallback vetoes remain identical for both intents.
    const publicNameQuery = comparablePublicName(rawQuery);
    const inferredDestination = matchKind !== 'primary' ||
      (intent === 'classroom' && comparablePublicName(match.name) !== publicNameQuery);
    // A formatting-tolerant venue fallback must not outrank a public POI
    // whose exact name differs only in the same punctuation spacing.
    const publishedMatch = publicSchool === 'pu' ? PUBLISHED_PROVIDENCE_PLACES.get(match.id) : undefined;
    const isVenueFallback = matchKind === 'alias' && publishedMatch !== undefined &&
      matchesSourcedProvidenceVenue(comparable, publishedMatch);
    // Only names from the same bound school can veto a classroom fallback.
    // An unreadable public-name batch cannot establish that the alias is unique.
    if (
      inferredDestination && (!Array.isArray(publicNameLocations) ||
      publicNameLocations.some((location) =>
        location && typeof location === 'object' && location.id !== match.id &&
        isCandidateInSchoolScope(location, school) &&
        (comparablePublicName(location.name) === publicNameQuery ||
          (isVenueFallback && venueComparisonText(location.name) === venueComparisonText(rawQuery)))
      ))
    ) {
      return { query, status: 'unmatched', matches: [] };
    }
  }
  return {
    query,
    status: matches.length === 1 ? 'matched' : matches.length > 1 ? 'ambiguous' : 'unmatched',
    matches,
    ...(matches.length ? { matchKind } : {}),
  };
}
