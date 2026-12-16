export const TRANSIT_CITIES = {
  Taipei: '臺北市', NewTaipei: '新北市', Taoyuan: '桃園市', Taichung: '臺中市',
  Tainan: '臺南市', Kaohsiung: '高雄市', Keelung: '基隆市', Hsinchu: '新竹市',
  HsinchuCounty: '新竹縣', MiaoliCounty: '苗栗縣', ChanghuaCounty: '彰化縣',
  NantouCounty: '南投縣', YunlinCounty: '雲林縣', Chiayi: '嘉義市',
  ChiayiCounty: '嘉義縣', PingtungCounty: '屏東縣', YilanCounty: '宜蘭縣',
  HualienCounty: '花蓮縣', TaitungCounty: '臺東縣', PenghuCounty: '澎湖縣',
  KinmenCounty: '金門縣', LienchiangCounty: '連江縣',
} as const;
export type TransitCity = keyof typeof TRANSIT_CITIES;
export type Position = { lat: number; lon: number };
export type TransitRoute = { name: string; direction: string; destination: string };
export type TransitStop = Position & {
  id: string; name: string; city: TransitCity; distance: number | null;
  source?: 'taichung-open-data'; catalogDate?: string; routes?: TransitRoute[];
};
export const TAICHUNG_BUS_URL = 'https://citybus.taichung.gov.tw/';
export const TAICHUNG_CATALOG_URL = 'https://data.gov.tw/dataset/81555';
export const isStaticTransitStop = (stop: TransitStop): boolean => stop.source === 'taichung-open-data';
export type TransitArrival = {
  id: string; route: string; direction: number | null; destination: string;
  status: number | null; seconds: number | null; updatedAt: string | null;
  stopName?: string; scheduledAt?: string | null;
};
export type TransitQuery =
  | { action: 'campus'; schoolId: string }
  | { action: 'campus-next'; schoolId: string; route?: string }
  | { action: 'direct'; schoolId: string; destination: string; lat?: number; lon?: number }
  | { action: 'search'; city: TransitCity; text: string }
  | { action: 'nearby'; city: TransitCity; lat: number; lon: number; radius: number }
  | { action: 'arrivals'; city: TransitCity; stopId: string };
export type TransitFailure = 'not-configured' | 'invalid-query' | 'rate-limited' | 'upstream' | 'network';
export type DirectDestinationView = {
  query: string; label: string; kind: 'landmark' | 'campus-place' | 'stop';
  lat: number | null; lon: number | null;
};
export type DirectTripView = {
  route: string; boardStopName: string; alightStopName: string;
  walkMeters: number; walkMinutes: number; arrival: TransitArrival | null;
};
export type TransferTripView = {
  boardStopName: string; firstRoute: string; transferStopName: string;
  transferWalkMinutes: number; secondRoute: string; alightStopName: string;
  totalMinutes: number; arrival: TransitArrival | null;
};
export type TransitResult =
  | { status: 'ready'; kind: 'stops'; stops: TransitStop[]; limited: boolean; fetchedAt: string; stale?: true }
  | { status: 'ready'; kind: 'arrivals'; arrivals: TransitArrival[]; fetchedAt: string; stale?: true; routeStops?: RouteStopSequence[] }
  | {
    status: 'ready'; kind: 'direct'; destination: DirectDestinationView | null;
    origin: Position; trips: DirectTripView[]; transfers: TransferTripView[];
    googleMapsUrl: string; fetchedAt: string; stale?: true; transferFallback?: true;
  }
  | { status: 'unavailable'; reason: TransitFailure };
export const TRANSIT_FRESHNESS_MS = 90_000;
export const CAMPUS_TRANSIT: Record<string, { city: TransitCity; stopName: string }> = {
  pu: { city: 'Taichung', stopName: '靜宜大學' },
  ncku: { city: 'Tainan', stopName: '成大' },
  ntpu: { city: 'NewTaipei', stopName: '臺北大學' },
};
/** 靜宜校門口這四班：查詢仍走 TDX 到站，不寫死分鐘數。 */
export const CAMPUS_NEXT = {
  pu: {
    city: 'Taichung' as TransitCity,
    stopName: '靜宜大學',
    routes: [
      { name: '162', routeUid: 'TXG162' },
      { name: '301', routeUid: 'TXG301' },
      { name: '368', routeUid: 'TXG368' },
      { name: '326', routeUid: 'TXG326' },
    ],
  },
} as const;
export type CampusNextSchoolId = keyof typeof CAMPUS_NEXT;
export const hasCampusNext = (schoolId: string): schoolId is CampusNextSchoolId =>
  Object.hasOwn(CAMPUS_NEXT, schoolId);
export const CAMPUS_NEXT_ROUTES = CAMPUS_NEXT.pu.routes.map((route) => route.name);

export type RouteStopPoint = { id: string; name: string };
export type RouteStopSequence = {
  routeUid: string; subRouteUid: string; routeName: string; direction: number; stops: RouteStopPoint[];
};
export type CampusHeadingBucket = '往沙鹿' | '往市區' | '往校內' | '';
export type CampusPlaceLabel = '校門口' | '英才路側' | '專用道' | '校內';
export const CAMPUS_GROUP_LIMIT = 4;
export const CAMPUS_GROUP_ORDER = [
  '校門口・往沙鹿', '校門口・往市區', '英才路側', '專用道', '校門口・往校內', '校內',
] as const;
// Older favorites stored a campus group label over the name of a single representative stop.
const legacyCatalogGroupNames = new Set<string>([...CAMPUS_GROUP_ORDER, '校門口']);
export function isLegacyCatalogGroup(stop: TransitStop): boolean {
  return isStaticTransitStop(stop) && legacyCatalogGroupNames.has(stop.name);
}
export const CAMPUS_SEGMENTS = [
  { key: '往沙鹿', group: '校門口・往沙鹿', wait: '校門口站牌・臺灣大道側' },
  { key: '往市區', group: '校門口・往市區', wait: '校門口站牌・臺灣大道側' },
  { key: '專用道', group: '專用道', wait: '專用道站牌' },
  { key: '往校內', group: '校門口・往校內', wait: '校門口站牌・臺灣大道側' },
] as const;
export type CampusSegmentKey = typeof CAMPUS_SEGMENTS[number]['key'];
export type CampusStopGroup = { label: string; stops: TransitStop[]; representative: TransitStop };

const CAMPUS_NAME = /靜宜/;
const HEADING_LANDMARKS: ReadonlyArray<{ test: RegExp; label: string }> = [
  { test: /沙鹿車站/, label: '沙鹿火車站' },
  { test: /臺中車站|台中車站/, label: '台中車站' },
  { test: /新民高中/, label: '新民高中' },
  { test: /新光里/, label: '新光里' },
  { test: /嘉陽高中/, label: '嘉陽高中' },
  { test: /巨業沙鹿/, label: '巨業沙鹿站' },
  { test: /臺中榮總|台中榮總/, label: '臺中榮總' },
  { test: /幼獅/, label: '幼獅工業區' },
  { test: /清水/, label: '清水' },
  { test: /梧棲/, label: '梧棲' },
  { test: /臺中港|台中港/, label: '臺中港' },
  { test: /機場/, label: '機場' },
  { test: /港區藝術/, label: '港區藝術中心' },
];
export function isCampusStopName(name: string): boolean {
  return CAMPUS_NAME.test(name);
}
export function campusInboundPlace(name: string): string {
  if (/主顧聖母堂/.test(name)) return '主顧聖母堂';
  if (/靜園餐廳/.test(name)) return '靜園餐廳';
  if (/主顧樓/.test(name)) return '主顧樓';
  return '';
}
export function publicPlaceName(name: string): string {
  const value = name.trim();
  if (!value) return '';
  if (value.startsWith('從')) return value;
  if (value === '靜宜') return '靜宜';
  if (isCampusStopName(value)) return campusInboundPlace(value) || '校內';
  for (const landmark of HEADING_LANDMARKS) {
    if (landmark.test.test(value)) return landmark.label;
  }
  return value.replace(/[（(].*$/, '').trim() || value;
}
function boardingIndex(sequence: RouteStopSequence, boardingId: string, boardingName = ''): number {
  let index = boardingId ? sequence.stops.findIndex((stop) => stop.id === boardingId) : -1;
  if (index < 0 && boardingName) {
    index = sequence.stops.findIndex((stop) => stop.name === boardingName ||
      (isCampusStopName(boardingName) && stop.name === boardingName));
  }
  return index;
}
export function publicHeadingFromStops(remainingNames: readonly string[]): string {
  const afterCampus = remainingNames.filter((stop) => !isCampusStopName(stop));
  if (!afterCampus.length) {
    for (let i = remainingNames.length - 1; i >= 0; i -= 1) {
      const inbound = campusInboundPlace(remainingNames[i] ?? '');
      if (inbound) return inbound;
    }
    return remainingNames.length ? '校內' : '';
  }
  for (const landmark of HEADING_LANDMARKS) {
    if (afterCampus.some((stop) => landmark.test.test(stop))) return landmark.label;
  }
  return publicPlaceName(afterCampus[afterCampus.length - 1] ?? '');
}
export function headingBeforeBoarding(
  sequence: RouteStopSequence, boardingId: string, boardingName = '',
): string {
  const index = boardingIndex(sequence, boardingId, boardingName);
  if (index <= 0) return '';
  const before = sequence.stops.slice(0, index).map((stop) => stop.name);
  for (let i = before.length - 1; i >= 0; i -= 1) {
    const name = before[i] ?? '';
    if (isCampusStopName(name)) continue;
    for (const landmark of HEADING_LANDMARKS) {
      if (landmark.test.test(name)) return landmark.label;
    }
  }
  return '';
}
export function headingAfterBoarding(
  sequence: RouteStopSequence, boardingId: string, boardingName = '',
): string {
  const index = boardingIndex(sequence, boardingId, boardingName);
  if (index >= 0) {
    return publicHeadingFromStops(sequence.stops.slice(index + 1).map((stop) => stop.name));
  }
  const last = sequence.stops[sequence.stops.length - 1]?.name ?? '';
  return campusInboundPlace(last) || publicPlaceName(last);
}
export function headingBucket(heading: string): CampusHeadingBucket {
  if (!heading) return '';
  if (heading.startsWith('從') || heading === '校內' || heading === '進校園' || campusInboundPlace(heading)) return '往校內';
  if (/沙鹿|嘉陽/.test(heading)) return '往沙鹿';
  if (/台中車站|臺中車站|新民高中|新光里|榮總/.test(heading)) return '往市區';
  return '';
}
export function campusPlaceLabel(name: string): CampusPlaceLabel | '' {
  if (!isCampusStopName(name)) return '';
  if (name.includes('專用道')) return '專用道';
  if (name.includes('英才')) return '英才路側';
  if (/主顧|靜園/.test(name)) return '校內';
  return '校門口';
}
export function campusGroupLabel(place: CampusPlaceLabel | '', bucket: CampusHeadingBucket): string {
  if (place === '校門口' && bucket === '往沙鹿') return '校門口・往沙鹿';
  if (place === '校門口' && bucket === '往市區') return '校門口・往市區';
  if (place === '英才路側' && bucket === '往沙鹿') return '校門口・往沙鹿';
  if (place === '校門口' && bucket === '往校內') return '校門口・往校內';
  if (place === '英才路側' && bucket === '往校內') return '校門口・往校內';
  return place || '';
}
export function campusStopGroupLabels(stop: TransitStop): string[] {
  const place = campusPlaceLabel(stop.name);
  if (!place) return [stop.name];
  const headings = [...new Set((stop.routes ?? []).map((route) => publicPlaceName(route.destination)).filter(Boolean))];
  if (!headings.length) return [place];
  return [...new Set(headings.map((heading) => campusGroupLabel(place, headingBucket(heading))).filter(Boolean))];
}
export function arrivalMatchesCampusGroup(arrival: TransitArrival, label: string): boolean {
  const stopName = arrival.stopName ?? '';
  if (!isCampusStopName(stopName)) return false;
  const heading = publicPlaceName(arrival.destination);
  const place = campusPlaceLabel(stopName);
  if (!place) return false;
  return campusGroupLabel(place, headingBucket(heading)) === label;
}
function pickGroupRepresentative(label: string, stops: TransitStop[]): TransitStop {
  const ranked = [...stops].sort((a, b) => {
    const score = (stop: TransitStop) => {
      if (label.startsWith('校門口') && stop.name.includes('校門')) return 0;
      if (label === '校門口・往沙鹿' && stop.name.includes('英才')) return 1;
      if (label === '校門口・往市區' && stop.name === '靜宜大學') return 1;
      if (label === '專用道' && stop.name.includes('專用道')) return 0;
      return 2;
    };
    return score(a) - score(b) || a.name.localeCompare(b.name, 'zh-Hant') || a.id.localeCompare(b.id);
  });
  const first = ranked[0] ?? stops[0];
  const routes: TransitRoute[] = [];
  const seen = new Set<string>();
  for (const stop of stops) {
    for (const route of stop.routes ?? []) {
      const rewritten = { ...route, destination: publicPlaceName(route.destination) || route.destination };
      const key = `${rewritten.name}:${rewritten.direction}:${rewritten.destination}`;
      if (seen.has(key)) continue;
      seen.add(key);
      routes.push(rewritten);
    }
  }
  return routes.length ? { ...first, routes } : first;
}
export function groupCampusStops(stops: TransitStop[]): CampusStopGroup[] {
  const buckets = new Map<string, TransitStop[]>();
  for (const stop of stops) {
    for (const label of campusStopGroupLabels(stop)) {
      const list = buckets.get(label) ?? [];
      if (!list.some((entry) => entry.id === stop.id && entry.city === stop.city)) list.push(stop);
      buckets.set(label, list);
    }
  }
  const ranked = [
    ...CAMPUS_GROUP_ORDER.filter((label) => buckets.has(label)),
    ...[...buckets.keys()].filter((label) => !CAMPUS_GROUP_ORDER.includes(label as typeof CAMPUS_GROUP_ORDER[number]))
      .sort((a, b) => a.localeCompare(b, 'zh-Hant')),
  ];
  return ranked.map((label) => ({
    label, stops: buckets.get(label)!, representative: pickGroupRepresentative(label, buckets.get(label)!),
  }));
}
export function listedCampusStops(stops: TransitStop[]): { listed: TransitStop[]; extra: CampusStopGroup[] } {
  const groups = groupCampusStops(stops);
  const primary = groups.slice(0, CAMPUS_GROUP_LIMIT);
  return {
    listed: primary.map((group) => ({ ...group.representative, name: group.label })),
    extra: groups.slice(CAMPUS_GROUP_LIMIT),
  };
}

/** TDX 公開站名與路線代碼，供校園搜尋 contains(StopName/Zh_tw) 對過後再寫進 CAMPUS_TRANSIT.stopName。 */
export const CAMPUS_TRANSIT_PUBLIC = {
  ncku: {
    city: 'Tainan' as TransitCity,
    stopName: '成大',
    stops: ['成大自強校區', '成大光復校區', '成大醫院(勝利路)', '成大醫院(小東路)'] as const,
    routes: [
      { name: '0左', routeUID: 'TNN10450' },
      { name: '0右', routeUID: 'TNN10451' },
      { name: '77', routeUID: 'TNN1077' },
    ] as const,
    sources: [
      { label: '交通部TDX｜0左', url: 'https://taiwanhelper.com/bus/TNN/TNN10450' },
      { label: '交通部TDX｜0右', url: 'https://taiwanhelper.com/bus/TNN/TNN10451' },
      { label: '交通部TDX｜77', url: 'https://taiwanhelper.com/bus/TNN/TNN1077' },
      { label: '大臺南公車｜0左站牌代碼 0465', url: 'https://busmap.tainan.gov.tw/ebus/pathInfo.jsp?pathId=10450' },
    ] as const,
  },
  ntpu: {
    city: 'NewTaipei' as TransitCity,
    stopName: '臺北大學',
    stops: ['臺北大學正門', '臺北大學宿舍', '捷運臺北大學站(復興大勇路口)'] as const,
    routes: [{ name: '851', routeUID: 'NWT16665', routeId: '0400085100' }] as const,
    sources: [
      { label: '交通部TDX｜851', url: 'https://taiwanhelper.com/bus/NWT/NWT16665' },
      { label: '大臺北公車｜851', url: 'https://ebus.gov.taipei/Route/StopsOfRoute?routeid=0400085100' },
    ] as const,
  },
} as const;

/**
 * Initial search city for a university's primary campus, not a claim that
 * any particular bus stop or route has been registered with TDX.
 * Multi-city universities deliberately require a manual city selection.
 */
const SCHOOL_SEARCH_CITIES: Readonly<Record<string, TransitCity>> = {
  pu: 'Taichung',
  ntu: 'Taipei',
  nthu: 'Hsinchu',
  ncku: 'Tainan',
  ntpu: 'NewTaipei',
  ncu: 'Taoyuan',
  nsysu: 'Kaohsiung',
  ntnu: 'Taipei',
  ntust: 'Taipei',
  nccu: 'Taipei',
  ncue: 'ChanghuaCounty',
  tmu: 'Taipei',
  fju: 'NewTaipei',
  thu: 'Taichung',
  cgu: 'Taoyuan',
  cycu: 'Taoyuan',
  scu: 'Taipei',
  ntub: 'Taipei',
  'tw-nchu': 'Taichung',
};

export function preferredTransitCity(schoolId: string): TransitCity | null {
  return Object.hasOwn(SCHOOL_SEARCH_CITIES, schoolId) ? SCHOOL_SEARCH_CITIES[schoolId] : null;
}
export const TRANSIT_MESSAGES: Record<TransitFailure, string> = {
  'not-configured': '附近站牌服務尚未啟用。你仍可查看已登錄路線，或開啟官方公車網站。',
  'invalid-query': '請確認縣市、站名或定位資料後再查詢。',
  'rate-limited': '交通資料服務忙碌中，請稍後再試。',
  upstream: '交通資料服務暫時沒有回應，請重新查詢或改用官方網站。',
  network: '目前無法連線，請檢查網路後重試。',
};
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
export const isCity = (value: unknown): value is TransitCity =>
  typeof value === 'string' && Object.hasOwn(TRANSIT_CITIES, value);
export const isPosition = (value: unknown): value is Position & Record<string, unknown> =>
  isRecord(value) && typeof value.lat === 'number' && Number.isFinite(value.lat) && Math.abs(value.lat) <= 90 &&
  typeof value.lon === 'number' && Number.isFinite(value.lon) && Math.abs(value.lon) <= 180;
export const isStopId = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,80}$/.test(value);
/** A displayed route name, never an upstream expression or a RouteUID. */
export function normalizeTransitRouteName(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 24 || /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value)) return null;
  const name = value.normalize('NFKC').trim().toUpperCase();
  return /^[A-Z\p{Script=Han}]{0,4}\d{1,4}(?:[A-Z\p{Script=Han}]{1,6}\d{0,2})?$/u.test(name) ? name : null;
}
export function distanceMetres(a: Position, b: Position): number {
  const rad = Math.PI / 180;
  const h = Math.sin((b.lat - a.lat) * rad / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin((b.lon - a.lon) * rad / 2) ** 2;
  return Math.round(12_742_000 * Math.asin(Math.sqrt(Math.min(1, Math.max(0, h)))));
}
export function formatDistance(distance: number): string {
  return distance < 1000 ? `約 ${Math.max(10, Math.round(distance / 10) * 10)} 公尺` : `約 ${(distance / 1000).toFixed(1)} 公里`;
}
const TAIPEI_DATE_TIME = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Taipei',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});
function taipeiDateTime(ms: number): { date: string; hour: number; minute: number } | null {
  if (!Number.isFinite(ms)) return null;
  const parts = TAIPEI_DATE_TIME.formatToParts(new Date(ms));
  const read = (type: Intl.DateTimeFormatPartTypes) => parts.find((part) => part.type === type)?.value;
  const year = read('year');
  const month = read('month');
  const day = read('day');
  const hour = Number(read('hour'));
  const minute = Number(read('minute'));
  if (!year || !month || !day || !Number.isInteger(hour) || !Number.isInteger(minute)) return null;
  return { date: `${year}-${month}-${day}`, hour, minute };
}
export function taipeiClock(iso: string): string | null {
  const timestamp = Date.parse(iso);
  const parts = taipeiDateTime(timestamp);
  if (!parts) return null;
  return `${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
}
function futureScheduledAt(arrival: TransitArrival, now: number): number | null {
  if (!arrival.scheduledAt) return null;
  const timestamp = Date.parse(arrival.scheduledAt);
  if (!Number.isFinite(timestamp) || timestamp < now - 30_000) return null;
  return timestamp;
}
/** 表定首班落在台北時間 00:00–04:59，且現在已是白天時，當作夜間公車而不是收班。 */
function isNightFirstSchedule(scheduledAt: number, now: number): boolean {
  const scheduled = taipeiDateTime(scheduledAt);
  const current = taipeiDateTime(now);
  if (!scheduled || !current) return false;
  return current.hour >= 5 && scheduled.hour <= 4;
}
function isSameTaipeiDay(scheduledAt: number, now: number): boolean {
  const scheduled = taipeiDateTime(scheduledAt);
  const current = taipeiDateTime(now);
  return Boolean(scheduled && current && scheduled.date === current.date);
}
function scheduledView(arrival: TransitArrival, now: number): { clock: string; night: boolean; sameDay: boolean } | null {
  const scheduledAt = futureScheduledAt(arrival, now);
  if (scheduledAt === null || !arrival.scheduledAt) return null;
  const clock = taipeiClock(arrival.scheduledAt);
  if (!clock) return null;
  return {
    clock,
    night: isNightFirstSchedule(scheduledAt, now),
    sameDay: isSameTaipeiDay(scheduledAt, now),
  };
}
export function scheduledLabel(arrival: TransitArrival, now: number): string | null {
  const scheduled = scheduledView(arrival, now);
  if (!scheduled) return null;
  if (scheduled.night) return `夜間公車，${scheduled.clock} 起`;
  if (!isEndedStatus(arrival.status) || scheduled.sameDay) return `表定 ${scheduled.clock}`;
  return null;
}
function isEndedStatus(status: number | null): boolean {
  return status === 3 || status === 4;
}
export function arrivalLabel(arrival: TransitArrival, now: number): string {
  const timestamp = arrival.updatedAt ? Date.parse(arrival.updatedAt) : NaN;
  const fresh = Number.isFinite(timestamp) && timestamp <= now + 30_000 && now - timestamp < TRANSIT_FRESHNESS_MS;
  if (fresh && liveMinutesTrusted(arrival) && arrival.status === 0 && arrival.seconds !== null && Number.isFinite(arrival.seconds) && arrival.seconds >= 0) {
    const remaining = arrival.seconds - Math.max(0, now - timestamp) / 1000;
    if (remaining >= -30) return remaining < 120 ? '進站中' : `約 ${Math.ceil(remaining / 60)} 分鐘`;
    const liveScheduled = scheduledLabel(arrival, now);
    if (liveScheduled) return liveScheduled;
    return '等待更新';
  }
  const scheduled = scheduledLabel(arrival, now);
  if (scheduled) return scheduled;
  if (isEndedStatus(arrival.status)) return '今天收班';
  if (!fresh) return '資料待更新';
  const statuses: Record<number, string> = { 1: '尚未發車', 2: '交管不停靠' };
  if (arrival.status !== null && statuses[arrival.status]) return statuses[arrival.status];
  return '暫無班次資訊';
}
export function directionLabel(arrival: TransitArrival): string {
  const heading = publicPlaceName(arrival.destination) || arrival.destination;
  if (heading) return `往 ${heading}`;
  // 到站資料本身常未提供終點，伺服器會以 TDX 路線站序離開靜宜後的大站補上；
  // 兩者都沒有時只寫「去程／返程」學生無法判斷往哪裡，明講終點未提供，
  // 避免把方向代碼假裝成可判斷的方向。
  return arrival.direction === 0 ? '去程（終點未提供）' : arrival.direction === 1 ? '返程（終點未提供）' : '方向未提供';
}
export type ArrivalKind = 'live' | 'not-started' | 'ended' | 'stale' | 'other';
export function arrivalKind(arrival: TransitArrival, now: number): ArrivalKind {
  const timestamp = arrival.updatedAt ? Date.parse(arrival.updatedAt) : NaN;
  if (!Number.isFinite(timestamp) || timestamp > now + 30_000 || now - timestamp >= TRANSIT_FRESHNESS_MS) return 'stale';
  if (arrival.status === 1) return 'not-started';
  if (arrival.status === 3 || arrival.status === 4) return 'ended';
  if (!liveMinutesTrusted(arrival)) return 'other';
  if (arrival.status !== 0 || arrival.seconds === null || !Number.isFinite(arrival.seconds) || arrival.seconds < 0) return 'other';
  const remaining = arrival.seconds - Math.max(0, now - timestamp) / 1000;
  return remaining < -30 ? 'stale' : 'live';
}
export function nextLiveArrival(arrivals: TransitArrival[], now: number): TransitArrival | null {
  let best: TransitArrival | null = null;
  let bestRemaining = Infinity;
  for (const arrival of arrivals) {
    if (arrivalKind(arrival, now) !== 'live' || arrival.seconds === null || !arrival.updatedAt) continue;
    const remaining = arrival.seconds - Math.max(0, now - Date.parse(arrival.updatedAt)) / 1000;
    if (remaining < bestRemaining) { best = arrival; bestRemaining = remaining; }
  }
  return best;
}
export function campusStopRank(name: string): number {
  if (name.includes('校門')) return 0;
  if (/英才|專用道|主顧|靜園/.test(name)) return 2;
  if (name.includes('靜宜大學')) return 1;
  return 3;
}
/**
 * 162 返程官方對照是英才路，校門是同一班車晚到的下一站。
 * 368 去程進校園仍以校門為準，避免把已對得上的校門時刻改掉。
 */
export function campusArrivalRank(arrival: TransitArrival): number {
  const stopName = arrival.stopName ?? '';
  const place = campusPlaceLabel(stopName);
  const inbound = headingBucket(publicPlaceName(arrival.destination)) === '往校內';
  if (inbound && arrival.direction === 1 && place === '英才路側') return -1;
  return campusStopRank(stopName);
}
/**
 * 即時分鐘數必須對得上該筆 TDX Direction 的終點。
 * 專用道返程（Direction 1）終點是本校時，不可把去程市區終點的倒數掛在「往台中車站」。
 */
export function liveMinutesTrusted(arrival: TransitArrival): boolean {
  const heading = publicPlaceName(arrival.destination) || arrival.destination.trim();
  if (!heading) return true;
  const place = campusPlaceLabel(arrival.stopName ?? '');
  const bucket = headingBucket(heading);
  if (place === '專用道' && arrival.direction === 1 && bucket === '往市區') return false;
  if (place === '專用道' && arrival.direction === 0 && (bucket === '往校內' || heading === '靜宜')) return false;
  return true;
}
export type CampusNextRow = { route: string; heading: string; arrival: TransitArrival | null };
function liveRemaining(arrival: TransitArrival, now: number): number | null {
  if (!liveMinutesTrusted(arrival)) return null;
  if (arrivalKind(arrival, now) !== 'live' || arrival.seconds === null || !arrival.updatedAt) return null;
  return arrival.seconds - Math.max(0, now - Date.parse(arrival.updatedAt)) / 1000;
}
function pickCampusArrival(candidates: TransitArrival[], now: number): TransitArrival | null {
  if (!candidates.length) return null;
  const scored = candidates.map((arrival) => ({
    arrival,
    rank: campusArrivalRank(arrival),
    live: liveRemaining(arrival, now),
    scheduled: arrival.scheduledAt ? Date.parse(arrival.scheduledAt) : NaN,
  }));
  const live = scored.filter((row) => row.live !== null).sort((a, b) => a.rank - b.rank || a.live! - b.live!);
  if (live[0]) return live[0].arrival;
  const scheduled = scored
    .filter((row) => {
      if (!Number.isFinite(row.scheduled) || row.scheduled < now - 30_000) return false;
      if (!isEndedStatus(row.arrival.status)) return true;
      return isNightFirstSchedule(row.scheduled, now) || isSameTaipeiDay(row.scheduled, now);
    })
    .sort((a, b) => a.rank - b.rank || a.scheduled - b.scheduled);
  if (scheduled[0]) return scheduled[0].arrival;
  const ended = scored
    .filter((row) => isEndedStatus(row.arrival.status))
    .sort((a, b) => a.rank - b.rank);
  if (ended[0]) return ended[0].arrival;
  const stale = scored
    .filter((row) => arrivalKind(row.arrival, now) === 'stale')
    .sort((a, b) => a.rank - b.rank);
  return stale[0]?.arrival ?? null;
}
export function pickCampusNext(
  arrivals: TransitArrival[],
  now: number,
  routes: readonly string[] = CAMPUS_NEXT_ROUTES,
): CampusNextRow[] {
  const headingRank = (heading: string) => {
    const bucket = headingBucket(heading);
    return bucket === '往沙鹿' ? 0 : bucket === '往市區' ? 1 : bucket === '往校內' ? 2 : 3;
  };
  const rows: CampusNextRow[] = [];
  for (const route of routes) {
    const exact = arrivals.filter((row) => row.route === route && isCampusStopName(row.stopName ?? ''));
    if (!exact.length) {
      rows.push({ route, heading: '', arrival: null });
      continue;
    }
    const buckets = new Map<string, TransitArrival[]>();
    for (const arrival of exact) {
      const heading = publicPlaceName(arrival.destination) || arrival.destination;
      const list = buckets.get(heading) ?? [];
      list.push(arrival);
      buckets.set(heading, list);
    }
    const headings = [...buckets.keys()].sort((a, b) => headingRank(a) - headingRank(b) || a.localeCompare(b, 'zh-Hant'));
    for (const heading of headings) {
      rows.push({ route, heading, arrival: pickCampusArrival(buckets.get(heading) ?? [], now) });
    }
  }
  return sortCampusNextRows(rows, now);
}
export function campusGroupForRow(row: CampusNextRow): string {
  const heading = row.heading || (row.arrival ? publicPlaceName(row.arrival.destination) : '');
  const place = (row.arrival ? campusPlaceLabel(row.arrival.stopName ?? '') : '') || '校門口';
  return campusGroupLabel(place, headingBucket(heading)) || place;
}
export function waitingStopLabel(name: string): string {
  const place = campusPlaceLabel(name);
  if (place === '校門口') return '在校門口等';
  if (place === '英才路側') return '在英才路側等';
  if (place === '專用道') return '在專用道等';
  if (place === '校內') return '在校內等';
  return name ? `在${name}等` : '';
}
export function waitingPlaceLine(name: string): string {
  const place = campusPlaceLabel(name);
  if (place === '專用道') return '專用道站牌';
  if (place === '英才路側') return '校門口站牌・英才路側';
  if (place === '校內') return '校內站牌';
  return '校門口站牌・臺灣大道側';
}
export function campusHeadingText(row: CampusNextRow): string {
  const heading = row.heading || (row.arrival ? publicPlaceName(row.arrival.destination) : '');
  if (!heading || heading === '本站' || heading === '到本站') return '';
  if (heading === '校內' || heading === '往校內' || heading === '進校園') return '進校園';
  if (heading.startsWith('從')) return '進校園';
  if (heading.startsWith('往')) return heading;
  return `往 ${heading}`;
}
export function campusDestinationFull(row: CampusNextRow): string {
  const raw = (row.arrival?.destination || row.heading || '').trim();
  if (!raw) return campusHeadingText(row).replace(/^往\s*/, '');
  const inbound = campusInboundPlace(raw);
  if (inbound) return inbound;
  const named = publicPlaceName(raw) || raw;
  if (named === '校內' || named === '進校園' || named === '本站' || named === '到本站') return '靜宜';
  return named;
}
export function campusArrivalA11yLabel(row: CampusNextRow, now: number): string {
  const heading = campusHeadingText(row);
  const full = campusDestinationFull(row);
  const view = campusEtaView(row.arrival, now);
  const spokenHeading = heading === '進校園' && full && full !== '靜宜' ? `往 ${full}` : heading || (full ? `往 ${full}` : '');
  return [row.route, spokenHeading, view.text].filter(Boolean).join(' ');
}
export function nextScheduledClock(arrival: TransitArrival | null, now: number): string | null {
  if (!arrival?.scheduledAt) return null;
  const remaining = liveRemaining(arrival, now);
  if (remaining === null) return null;
  const at = Date.parse(arrival.scheduledAt);
  if (!Number.isFinite(at) || at <= now + remaining * 1000 + 60_000) return null;
  return taipeiClock(arrival.scheduledAt);
}
export type CampusEtaKind = 'live' | 'soon' | 'scheduled' | 'night' | 'ended' | 'empty';
export type CampusEtaView = { kind: CampusEtaKind; text: string; minutes?: number; clock?: string };
export function campusEtaView(arrival: TransitArrival | null, now: number): CampusEtaView {
  if (!arrival) return { kind: 'empty', text: '暫無班次資訊' };
  const remaining = liveRemaining(arrival, now);
  if (remaining !== null) {
    if (remaining < 120) return { kind: 'soon', text: '進站中' };
    const minutes = Math.ceil(remaining / 60);
    return { kind: 'live', text: `${minutes} 分`, minutes };
  }
  const scheduled = scheduledView(arrival, now);
  if (scheduled?.night) return { kind: 'night', text: `夜間公車，${scheduled.clock} 起`, clock: scheduled.clock };
  if (scheduled && (!isEndedStatus(arrival.status) || scheduled.sameDay)) {
    return { kind: 'scheduled', text: `表定 ${scheduled.clock}`, clock: scheduled.clock };
  }
  if (isEndedStatus(arrival.status)) return { kind: 'ended', text: '今天收班' };
  return { kind: 'empty', text: '暫無班次資訊' };
}
export function campusUpdatedLabel(fetchedAt: string, now: number, liveUnavailable = false): string {
  if (liveUnavailable) return '讀不到即時資料，先顯示表定時間';
  const clock = taipeiClock(fetchedAt);
  const timestamp = Date.parse(fetchedAt);
  if (!clock || !Number.isFinite(timestamp)) return '';
  if (now - timestamp >= 120_000) return `最後更新 ${clock}`;
  return `${clock} 更新`;
}
export function fetchedAgoLabel(fetchedAt: string, now: number): string {
  const timestamp = Date.parse(fetchedAt);
  if (!Number.isFinite(timestamp) || timestamp > now + 5_000) return '重新整理';
  const ago = Math.max(0, now - timestamp);
  if (ago < 20_000) return '剛剛更新';
  const seconds = Math.max(1, Math.round(ago / 1000));
  if (seconds < 60) return `${seconds} 秒前`;
  return `${Math.max(1, Math.round(seconds / 60))} 分鐘前`;
}
export function sortCampusNextRows(rows: CampusNextRow[], now: number): CampusNextRow[] {
  const rank = (row: CampusNextRow): [number, number] => {
    const view = campusEtaView(row.arrival, now);
    if ((view.kind === 'soon' || view.kind === 'live') && row.arrival) return [0, liveRemaining(row.arrival, now) ?? 0];
    if ((view.kind === 'scheduled' || view.kind === 'night') && row.arrival?.scheduledAt) {
      return [1, Date.parse(row.arrival.scheduledAt)];
    }
    if (view.kind === 'empty') return [2, 0];
    if (view.kind === 'ended') return [3, 0];
    return [2, 0];
  };
  return [...rows].sort((a, b) => {
    const left = rank(a);
    const right = rank(b);
    return left[0] - right[0] || left[1] - right[1] ||
      a.route.localeCompare(b.route, 'zh-Hant', { numeric: true }) || a.heading.localeCompare(b.heading, 'zh-Hant');
  });
}
export function campusSegmentRows(
  arrivals: TransitArrival[],
  group: string,
  now: number,
  routes: readonly string[] = CAMPUS_NEXT_ROUTES,
): CampusNextRow[] {
  const matched = arrivals.filter((arrival) => arrivalMatchesCampusGroup(arrival, group));
  const names = [...new Set(matched.map((row) => row.route))];
  const allowed = group === '專用道' ? names : names.filter((name) => routes.includes(name));
  if (!allowed.length) return [];
  return pickCampusNext(matched, now, allowed);
}
export function campusSegmentWaitLine(segment: typeof CAMPUS_SEGMENTS[number], rows: CampusNextRow[]): string {
  const stopName = rows.find((row) => row.arrival?.stopName)?.arrival?.stopName;
  return stopName ? waitingPlaceLine(stopName) : segment.wait;
}
export function campusDirectionEnded(rows: CampusNextRow[], now: number): boolean {
  return rows.length > 0 && rows.every((row) => campusEtaView(row.arrival, now).kind === 'ended');
}
export function campusLiveUnavailable(_rows: CampusNextRow[], _now: number, stale = false): boolean {
  return stale;
}
export const CAMPUS_LANE_VISIBLE = 6;
export function campusLaneDisplay(
  rows: CampusNextRow[],
  now: number,
): { shown: CampusNextRow[]; extra: CampusNextRow[] } {
  const byHeading = new Map<string, CampusNextRow[]>();
  for (const row of rows) {
    const heading = campusHeadingText(row) || row.heading || row.route;
    const list = byHeading.get(heading) ?? [];
    list.push(row);
    byHeading.set(heading, list);
  }
  const groups = [...byHeading.values()].map((list) => sortCampusNextRows(list, now));
  const representatives = sortCampusNextRows(groups.map((list) => list[0]!).filter(Boolean), now);
  const rest = groups.flatMap((list) => list.slice(1));
  if (representatives.length <= CAMPUS_LANE_VISIBLE) {
    return { shown: representatives, extra: sortCampusNextRows(rest, now) };
  }
  return {
    shown: representatives.slice(0, CAMPUS_LANE_VISIBLE),
    extra: sortCampusNextRows([...representatives.slice(CAMPUS_LANE_VISIBLE), ...rest], now),
  };
}
export const CAMPUS_ARRIVING_SECONDS = 120;
export const CAMPUS_SOON_SECONDS = 180;
export const CAMPUS_SECONDS_PER_STOP = 90;
export const CAMPUS_LINE_BEFORE = 3;
export const CAMPUS_LINE_AFTER = 1;
export type CampusApproachStatus = 'arriving' | 'soon' | 'far' | 'scheduled';
export type CampusLineStop = { key: string; name: string; here: boolean };
export type CampusApproachModel = {
  status: CampusApproachStatus;
  route: string;
  heading: string;
  stops: CampusLineStop[];
  hereIndex: number;
  busIndex: number | null;
  stopsAway: number | null;
  minutes: number | null;
  clock: string | null;
  caption: string;
  a11y: string;
};
export function campusRowKey(row: CampusNextRow): string {
  return `${row.route}:${row.heading}`;
}
export function campusLineStopName(name: string): string {
  const inbound = campusInboundPlace(name);
  if (inbound === '主顧聖母堂') return '主顧堂';
  if (inbound) return inbound;
  const place = campusPlaceLabel(name);
  if (place === '校門口') return '校門';
  if (place === '英才路側') return '英才路';
  if (place === '專用道') return '專用道';
  if (place === '校內') return '校內';
  const named = publicPlaceName(name);
  if (named === '沙鹿火車站') return '沙鹿車站';
  if (named === '台中車站') return '台中車站';
  return named || name.replace(/[（(].*$/, '').trim() || name;
}
export function compactCampusRouteStops(sequences: readonly RouteStopSequence[]): RouteStopSequence[] {
  const compact: RouteStopSequence[] = [];
  const seen = new Set<string>();
  for (const sequence of sequences) {
    const key = `${sequence.routeUid}:${sequence.subRouteUid}:${sequence.direction}`;
    if (seen.has(key) || !sequence.routeName) continue;
    const campusAt = sequence.stops.flatMap((stop, index) => isCampusStopName(stop.name) ? [index] : []);
    if (!campusAt.length) continue;
    seen.add(key);
    const start = Math.max(0, Math.min(...campusAt) - CAMPUS_LINE_BEFORE);
    const end = Math.min(sequence.stops.length, Math.max(...campusAt) + 1 + CAMPUS_LINE_AFTER);
    const stops = sequence.stops.slice(start, end).filter((stop) => stop.name).slice(0, 8);
    if (stops.length < 2) continue;
    compact.push({
      routeUid: sequence.routeUid.slice(0, 40),
      subRouteUid: sequence.subRouteUid.slice(0, 40),
      routeName: sequence.routeName.slice(0, 40),
      direction: sequence.direction,
      stops: stops.map((stop) => ({ id: stop.id.slice(0, 80), name: stop.name.slice(0, 80) })),
    });
    if (compact.length >= 16) break;
  }
  return compact;
}
export function sequenceForCampusRow(
  row: CampusNextRow,
  sequences: readonly RouteStopSequence[],
): RouteStopSequence | null {
  const stopName = row.arrival?.stopName ?? '';
  const direction = row.arrival?.direction ?? null;
  const matchesRoute = (sequence: RouteStopSequence) =>
    sequence.routeName === row.route || sequence.routeUid.replace(/^TXG/i, '') === row.route;
  const ranked = sequences.filter((sequence) => {
    if (!matchesRoute(sequence)) return false;
    if (direction !== null && sequence.direction !== direction) return false;
    return true;
  });
  const withStop = stopName
    ? ranked.filter((sequence) => sequence.stops.some((stop) => stop.name === stopName))
    : ranked;
  return withStop[0] ?? ranked[0] ?? null;
}
export function campusApproachStatus(arrival: TransitArrival | null, now: number): CampusApproachStatus | 'hidden' {
  const view = campusEtaView(arrival, now);
  if (view.kind === 'soon') return 'arriving';
  if (view.kind === 'live') {
    const remaining = arrival ? liveRemaining(arrival, now) : null;
    return remaining !== null && remaining <= CAMPUS_SOON_SECONDS ? 'soon' : 'far';
  }
  if (view.kind === 'scheduled' || view.kind === 'night') return 'scheduled';
  return 'hidden';
}
function campusLineStops(row: CampusNextRow, sequences: readonly RouteStopSequence[]): CampusLineStop[] {
  const stopName = row.arrival?.stopName ?? '';
  const sequence = sequenceForCampusRow(row, sequences);
  if (sequence) {
    let hereIndex = stopName ? sequence.stops.findIndex((stop) => stop.name === stopName) : -1;
    if (hereIndex < 0) hereIndex = sequence.stops.findIndex((stop) => isCampusStopName(stop.name));
    if (hereIndex >= 0) {
      const start = Math.max(0, hereIndex - CAMPUS_LINE_BEFORE);
      const end = Math.min(sequence.stops.length, hereIndex + 1 + CAMPUS_LINE_AFTER);
      const sliced = sequence.stops.slice(start, end);
      const localHere = hereIndex - start;
      const stops = sliced.map((stop, index) => ({
        key: stop.id || `${stop.name}:${index}`,
        name: campusLineStopName(stop.name),
        here: index === localHere,
      }));
      if (localHere === 0) return [{ key: 'incoming', name: '更遠', here: false }, ...stops];
      return stops;
    }
  }
  const hereName = campusLineStopName(stopName) || '校門';
  return [
    { key: 'incoming', name: '更遠', here: false },
    { key: 'prev', name: '前一站', here: false },
    { key: 'here', name: hereName, here: true },
    { key: 'next', name: '下一站', here: false },
  ];
}
export function pickCampusApproachRow(
  rows: CampusNextRow[],
  focusedKey: string | null,
  now: number,
): CampusNextRow | null {
  const focused = focusedKey ? rows.find((row) => campusRowKey(row) === focusedKey) : undefined;
  if (focused && campusApproachStatus(focused.arrival, now) !== 'hidden') return focused;
  return sortCampusNextRows(rows.filter((row) => campusApproachStatus(row.arrival, now) !== 'hidden'), now)[0] ?? null;
}
export function campusApproachModel(
  row: CampusNextRow | null,
  now: number,
  sequences: readonly RouteStopSequence[] = [],
): CampusApproachModel | null {
  if (!row) return null;
  const status = campusApproachStatus(row.arrival, now);
  if (status === 'hidden') return null;
  const heading = campusHeadingText(row);
  const view = campusEtaView(row.arrival, now);
  const stops = campusLineStops(row, sequences);
  const hereIndex = Math.max(0, stops.findIndex((stop) => stop.here));
  const remaining = row.arrival ? liveRemaining(row.arrival, now) : null;
  let busIndex: number | null = null;
  let stopsAway: number | null = null;
  const minutes = view.minutes ?? (remaining !== null && remaining >= CAMPUS_ARRIVING_SECONDS
    ? Math.ceil(remaining / 60) : null);
  if ((status === 'arriving' || status === 'soon' || status === 'far') && remaining !== null) {
    const away = remaining / CAMPUS_SECONDS_PER_STOP;
    stopsAway = status === 'arriving' ? 0 : Math.max(1, Math.round(away));
    if (status === 'arriving') busIndex = hereIndex;
    else if (status === 'soon') busIndex = Math.max(0, hereIndex - Math.min(0.85, away / 2));
    else {
      const span = Math.max(0, hereIndex - 1);
      const t = Math.min(1, Math.max(0, (remaining - CAMPUS_SOON_SECONDS) / 540));
      busIndex = (1 - t) * span;
    }
  }
  const clock = view.clock ?? null;
  const headingBit = heading ? ` ${heading}` : '';
  const statusLabel = status === 'arriving' ? '進站中' : status === 'soon' ? '快到' : status === 'far' ? '還很久' : '表定';
  let caption = `${row.route}${headingBit} · ${statusLabel}`;
  if (status === 'scheduled') {
    caption = `${row.route}${headingBit} · 表定 · 沒有即時位置${clock ? ` · ${clock}` : ''}`;
  } else if (status === 'arriving') {
    caption = `${row.route}${headingBit} · 進站中`;
  } else if (minutes != null) {
    caption = `${row.route}${headingBit} · ${statusLabel} · 約 ${minutes} 分`;
  }
  let a11y = `${row.route} 號公車`;
  if (heading) a11y += `，${heading}`;
  if (status === 'arriving') a11y += '，進站中';
  else if (status === 'scheduled') a11y += `，表定${clock ? ` ${clock}` : ''}，沒有即時位置`;
  else {
    if (stopsAway != null) a11y += `，還有 ${stopsAway} 站`;
    if (minutes != null) a11y += `，約 ${minutes} 分`;
  }
  return {
    status, route: row.route, heading, stops, hereIndex, busIndex, stopsAway, minutes, clock, caption, a11y,
  };
}
export function campusHomeSummary(rows: CampusNextRow[], now: number): string {
  const views = rows.map((row) => campusEtaView(row.arrival, now));
  if (views.length > 0 && views.every((view) => view.kind === 'ended' || view.kind === 'empty') &&
    views.some((view) => view.kind === 'ended')) {
    return '今天收班';
  }
  const actionable = sortCampusNextRows(
    rows.filter((row) => {
      const kind = campusEtaView(row.arrival, now).kind;
      return kind === 'live' || kind === 'soon' || kind === 'scheduled' || kind === 'night';
    }),
    now,
  );
  const top = actionable[0];
  if (!top) return '';
  const view = campusEtaView(top.arrival, now);
  const bucket = headingBucket(top.heading) || (top.heading ? `往${top.heading.replace(/^往\s*/, '')}` : '');
  if (view.kind === 'live' && view.minutes != null) return `${top.route} ${bucket} ${view.minutes} 分`;
  if (view.kind === 'soon') return `${top.route} ${bucket} 進站中`;
  if (view.kind === 'scheduled' && view.clock) return `${top.route} ${bucket} 表定 ${view.clock}`;
  if (view.kind === 'night' && view.clock) return `${top.route} ${bucket} 夜間公車，${view.clock} 起`;
  return '';
}
export function stopMapUrl(stop: TransitStop): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${stop.lat},${stop.lon}&travelmode=walking`;
}
function readTransitRoutes(value: unknown, fromCatalog = false): TransitRoute[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > 200) return null;
  const routes: TransitRoute[] = [];
  for (const route of value) {
    if (!isRecord(route) || typeof route.name !== 'string' || !route.name.trim() || route.name.length > 120 ||
      typeof route.direction !== 'string' || route.direction.length > 40 ||
      typeof route.destination !== 'string' || route.destination.length > 120) return null;
    routes.push({
      name: route.name,
      direction: route.direction,
      destination: fromCatalog ? route.destination : publicPlaceName(route.destination) || route.destination,
    });
  }
  return routes;
}
function readStop(value: unknown): TransitStop | null {
  if (!isPosition(value) || !isStopId(value.id) || !isCity(value.city) ||
    typeof value.name !== 'string' || !value.name.trim() || value.name.length > 120) return null;
  const stop: TransitStop = { id: value.id, name: value.name, city: value.city, lat: value.lat, lon: value.lon, distance: null };
  if (value.source === undefined && !value.id.startsWith('TCOD_')) {
    const routes = readTransitRoutes(value.routes);
    return routes && routes.length ? { ...stop, routes } : stop;
  }
  // Static identifiers must never lose their provider marker and enter TDX arrival polling.
  if (value.source !== 'taichung-open-data' || value.city !== 'Taichung' || !/^TCOD_[A-Za-z0-9_-]+$/.test(value.id) ||
    typeof value.catalogDate !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value.catalogDate) ||
    !Number.isFinite(Date.parse(value.catalogDate)) || Date.parse(value.catalogDate) > Date.now() + 5 * 60_000 ||
    new Date(value.catalogDate).toISOString().replace('.000Z', 'Z') !== value.catalogDate.replace('.000Z', 'Z')) return null;
  const routes = readTransitRoutes(value.routes, true);
  if (!routes) return null;
  return { ...stop, source: 'taichung-open-data', catalogDate: value.catalogDate, routes };
}
function readRouteStops(value: unknown): RouteStopSequence[] | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > 16) return undefined;
  const sequences: RouteStopSequence[] = [];
  for (const row of value) {
    if (!isRecord(row) || typeof row.routeUid !== 'string' || row.routeUid.length > 40 ||
      typeof row.subRouteUid !== 'string' || row.subRouteUid.length > 40 ||
      typeof row.routeName !== 'string' || !row.routeName.trim() || row.routeName.length > 40 ||
      typeof row.direction !== 'number' || !Number.isInteger(row.direction) ||
      !Array.isArray(row.stops) || row.stops.length < 2 || row.stops.length > 8) {
      continue;
    }
    const stops: RouteStopPoint[] = [];
    for (const stop of row.stops) {
      if (!isRecord(stop) || typeof stop.name !== 'string' || !stop.name.trim() || stop.name.length > 80) continue;
      stops.push({
        id: typeof stop.id === 'string' && isStopId(stop.id) ? stop.id : '',
        name: stop.name.trim(),
      });
    }
    if (stops.length < 2) continue;
    sequences.push({
      routeUid: row.routeUid,
      subRouteUid: row.subRouteUid,
      routeName: row.routeName.trim(),
      direction: row.direction,
      stops,
    });
  }
  return sequences.length ? sequences : undefined;
}
function readStops(rows: unknown): TransitStop[] {
  if (!Array.isArray(rows)) return [];
  const seen = new Set<string>();
  const stops: TransitStop[] = [];
  for (const row of rows) {
    const stop = readStop(row);
    if (!stop) continue;
    const key = `${stop.city}:${stop.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    stops.push(stop);
    if (stops.length === 16) break;
  }
  return stops;
}
export function readSavedStops(raw: string | null): TransitStop[] {
  try {
    return readStops(JSON.parse(raw ?? '[]'));
  } catch { return []; }
}
export async function queryTransit(query: TransitQuery, signal: AbortSignal): Promise<TransitResult> {
  const response = await fetch('/api/transit', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(query), cache: 'no-store', signal,
  });
  const result: unknown = await response.json();
  if (!isRecord(result)) throw new Error('invalid-response');
  if (result.status === 'unavailable' && typeof result.reason === 'string' && Object.hasOwn(TRANSIT_MESSAGES, result.reason))
    return result as TransitResult;
  if (!response.ok || result.status !== 'ready' || typeof result.fetchedAt !== 'string' || !Number.isFinite(Date.parse(result.fetchedAt)))
    throw new Error('invalid-response');
  if (result.kind === 'stops' && Array.isArray(result.stops)) {
    const rows = result.stops;
    const stops = readStops(rows);
    // Preserve only verified distances; a saved stop never retains a user's distance.
    return { status: 'ready', kind: 'stops', fetchedAt: result.fetchedAt, limited: result.limited === true,
      ...(result.stale === true ? { stale: true as const } : {}),
      stops: stops.map((stop) => {
        // Keep the first source distance, even when a later duplicate supplies the valid stop.
        const raw = rows.find((row) => isRecord(row) && row.id === stop.id && row.city === stop.city);
        return {
          ...stop,
          // Preserve coordinate normalization previously provided by the JSON round trip.
          lat: stop.lat === 0 ? 0 : stop.lat,
          lon: stop.lon === 0 ? 0 : stop.lon,
          distance: isRecord(raw) && typeof raw.distance === 'number' && Number.isFinite(raw.distance) && raw.distance >= 0 ? raw.distance : null,
        };
      }) };
  }
  if (result.kind === 'arrivals' && Array.isArray(result.arrivals)) {
    const arrivals = result.arrivals.filter(isArrivalRow).slice(0, 200);
    const routeStops = readRouteStops(result.routeStops);
    return { status: 'ready', kind: 'arrivals', arrivals, fetchedAt: result.fetchedAt,
      ...(result.stale === true ? { stale: true as const } : {}),
      ...(routeStops ? { routeStops } : {}) };
  }
  if (result.kind === 'direct' && Array.isArray(result.trips) && typeof result.googleMapsUrl === 'string' &&
    isRecord(result.origin) && isPosition(result.origin) && result.trips.length <= 8 &&
    result.googleMapsUrl.startsWith('https://www.google.com/maps/dir/?') && result.googleMapsUrl.length <= 1200) {
    const destination = readDirectDestination(result.destination);
    const trips = result.trips.flatMap((row) => {
      const trip = readDirectTrip(row);
      return trip ? [trip] : [];
    });
    if (trips.length !== result.trips.length) throw new Error('invalid-response');
    const transferRows = Array.isArray(result.transfers) ? result.transfers : [];
    if (transferRows.length > 3) throw new Error('invalid-response');
    const transfers = transferRows.flatMap((row) => {
      const trip = readTransferTrip(row);
      return trip ? [trip] : [];
    });
    if (transfers.length !== transferRows.length) throw new Error('invalid-response');
    return {
      status: 'ready', kind: 'direct', destination, origin: { lat: result.origin.lat, lon: result.origin.lon },
      trips, transfers, googleMapsUrl: result.googleMapsUrl, fetchedAt: result.fetchedAt,
      ...(result.stale === true ? { stale: true as const } : {}),
      ...(result.transferFallback === true ? { transferFallback: true as const } : {}),
    };
  }
  throw new Error('invalid-response');
}

function readDirectDestination(value: unknown): DirectDestinationView | null {
  if (value === null) return null;
  if (!isRecord(value) || typeof value.query !== 'string' || typeof value.label !== 'string' ||
    !value.query.trim() || value.query.length > 40 || !value.label.trim() || value.label.length > 80 ||
    (value.kind !== 'landmark' && value.kind !== 'campus-place' && value.kind !== 'stop') ||
    (value.lat !== null && (typeof value.lat !== 'number' || !Number.isFinite(value.lat))) ||
    (value.lon !== null && (typeof value.lon !== 'number' || !Number.isFinite(value.lon)))) {
    throw new Error('invalid-response');
  }
  return { query: value.query, label: value.label, kind: value.kind, lat: value.lat, lon: value.lon };
}

function isArrivalRow(row: unknown): row is TransitArrival {
  return isRecord(row) && typeof row.id === 'string' && typeof row.route === 'string' && typeof row.destination === 'string' &&
    (row.direction === null || Number.isInteger(row.direction)) && (row.status === null || Number.isInteger(row.status)) &&
    (row.seconds === null || (typeof row.seconds === 'number' && Number.isFinite(row.seconds))) &&
    (row.updatedAt === null || typeof row.updatedAt === 'string') &&
    (row.stopName === undefined || typeof row.stopName === 'string') &&
    (row.scheduledAt === undefined || row.scheduledAt === null || typeof row.scheduledAt === 'string');
}

function readDirectTrip(value: unknown): DirectTripView | null {
  if (!isRecord(value) || typeof value.route !== 'string' || !value.route.trim() || value.route.length > 40 ||
    typeof value.boardStopName !== 'string' || !value.boardStopName.trim() || value.boardStopName.length > 80 ||
    typeof value.alightStopName !== 'string' || !value.alightStopName.trim() || value.alightStopName.length > 80 ||
    typeof value.walkMeters !== 'number' || !Number.isFinite(value.walkMeters) || value.walkMeters < 0 ||
    typeof value.walkMinutes !== 'number' || !Number.isInteger(value.walkMinutes) || value.walkMinutes < 1) {
    return null;
  }
  if (value.arrival !== null && !isArrivalRow(value.arrival)) return null;
  return {
    route: value.route.trim(),
    boardStopName: value.boardStopName.trim(),
    alightStopName: value.alightStopName.trim(),
    walkMeters: Math.round(value.walkMeters),
    walkMinutes: value.walkMinutes,
    arrival: value.arrival,
  };
}

function readTransferTrip(value: unknown): TransferTripView | null {
  if (!isRecord(value) ||
    typeof value.boardStopName !== 'string' || !value.boardStopName.trim() || value.boardStopName.length > 80 ||
    typeof value.firstRoute !== 'string' || !value.firstRoute.trim() || value.firstRoute.length > 40 ||
    typeof value.transferStopName !== 'string' || !value.transferStopName.trim() || value.transferStopName.length > 80 ||
    typeof value.secondRoute !== 'string' || !value.secondRoute.trim() || value.secondRoute.length > 40 ||
    typeof value.alightStopName !== 'string' || !value.alightStopName.trim() || value.alightStopName.length > 80 ||
    typeof value.transferWalkMinutes !== 'number' || !Number.isInteger(value.transferWalkMinutes) || value.transferWalkMinutes < 1 ||
    typeof value.totalMinutes !== 'number' || !Number.isInteger(value.totalMinutes) || value.totalMinutes < 1) {
    return null;
  }
  if (value.arrival !== null && !isArrivalRow(value.arrival)) return null;
  return {
    boardStopName: value.boardStopName.trim(),
    firstRoute: value.firstRoute.trim(),
    transferStopName: value.transferStopName.trim(),
    transferWalkMinutes: value.transferWalkMinutes,
    secondRoute: value.secondRoute.trim(),
    alightStopName: value.alightStopName.trim(),
    totalMinutes: value.totalMinutes,
    arrival: value.arrival,
  };
}
