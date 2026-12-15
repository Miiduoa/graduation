import {
  CAMPUS_NEXT, CAMPUS_TRANSIT, compactCampusRouteStops, distanceMetres, hasCampusNext, headingAfterBoarding, isCampusStopName,
  isCity, isPosition, isRecord, isStopId, normalizeTransitRouteName, publicPlaceName, type RouteStopSequence, type TransitArrival,
  type TransitCity, type TransitFailure, type TransitQuery, type TransitResult, type TransitRoute, type TransitStop,
} from './transit';
import { catalogProvidenceLaneDestination, searchTaichungCatalog } from './transit-catalog';
import { buildDirectPlan, isDirectQueryText } from './transit-direct';
import {
  MAAS_CACHE_SLOT_MS, MAAS_RATE_LIMIT_PER_MINUTE, MAAS_TIMEOUT_MS,
  buildMaasPlannerUrl, maasCacheKey, parseMaasTransferPlans, shouldRequestMaas,
  filterDetourTransfers, transferPlannerQuery, withTransferArrivals, mergeDirectAndTransfers,
} from './transit-transfer';

const BASE = 'https://tdx.transportdata.tw';
const text = (value: unknown) => typeof value === 'string' ? value.trim().slice(0, 120) : '';
const localName = (value: unknown) => isRecord(value) ? text(value.Zh_tw) || text(value.En) : '';
const literal = (value: string) => `'${value.replaceAll("'", "''")}'`;
class TransitError extends Error {
  constructor(readonly reason: TransitFailure, readonly statusCode?: number) {
    super(reason);
    this.name = 'TransitError';
  }
}

export function validateTransitQuery(value: unknown): TransitQuery {
  if (!isRecord(value)) throw new TransitError('invalid-query');
  if (value.action === 'campus' && typeof value.schoolId === 'string' && Object.hasOwn(CAMPUS_TRANSIT, value.schoolId))
    return { action: 'campus', schoolId: value.schoolId };
  if (value.action === 'campus-next' && typeof value.schoolId === 'string' && Object.hasOwn(CAMPUS_NEXT, value.schoolId)) {
    const route = value.route === undefined ? undefined : normalizeTransitRouteName(value.route);
    if (route === null) throw new TransitError('invalid-query');
    return { action: 'campus-next', schoolId: value.schoolId, ...(route ? { route } : {}) };
  }
  if (value.action === 'direct' && value.schoolId === 'pu' && typeof value.destination === 'string' && isDirectQueryText(value.destination)) {
    const origin = isPosition(value) ? { lat: value.lat, lon: value.lon } : null;
    return origin
      ? { action: 'direct', schoolId: 'pu', destination: value.destination.trim(), lat: origin.lat, lon: origin.lon }
      : { action: 'direct', schoolId: 'pu', destination: value.destination.trim() };
  }
  if (!isCity(value.city)) throw new TransitError('invalid-query');
  if (value.action === 'nearby' && isPosition(value) && typeof value.radius === 'number' && [300, 600, 1000].includes(value.radius))
    return { action: 'nearby', city: value.city, lat: value.lat, lon: value.lon, radius: value.radius };
  if (value.action === 'arrivals' && isStopId(value.stopId))
    return { action: 'arrivals', city: value.city, stopId: value.stopId };
  if (value.action === 'search' && typeof value.text === 'string') {
    const name = value.text.trim();
    if (name.length >= 2 && name.length <= 40 && !/[\u0000-\u001f\u007f]/.test(name))
      return { action: 'search', city: value.city, text: name };
  }
  throw new TransitError('invalid-query');
}

export function normalizeTransitStops(rows: unknown[], city: TransitCity, query: TransitQuery, limit = 16): TransitStop[] {
  const stops = new Map<string, TransitStop>();
  for (const row of rows) {
    if (!isRecord(row) || !isStopId(row.StopUID) || !isRecord(row.StopPosition)) continue;
    const point = { lat: row.StopPosition.PositionLat, lon: row.StopPosition.PositionLon };
    const name = localName(row.StopName);
    if (!isPosition(point) || !name) continue;
    const distance = query.action === 'nearby' ? distanceMetres(query, point) : null;
    if (query.action === 'nearby' && distance !== null && distance > query.radius) continue;
    stops.set(row.StopUID, { id: row.StopUID, name, city, ...point, distance });
  }
  return [...stops.values()].sort((a, b) => (a.distance ?? 0) - (b.distance ?? 0) || a.name.localeCompare(b.name, 'zh-Hant') || a.id.localeCompare(b.id)).slice(0, limit);
}

/**
 * 每條路線各方向的真終點：TDX 路線站序（StopOfRoute）中該方向的最後一站。
 * 路線基本資料（Route）的 DestinationStopNameZh 只對去程與站序末站一致，
 * 返程訖站名稱與實際末站有出入（實查 162、301），故不拿起站名或路線牌
 * （Headsign）充當終點；站序沒給的方向就留空，維持「終點未提供」。
 */
export function normalizeRouteDestinations(rows: unknown[]): Map<string, string> {
  const destinations = new Map<string, string>();
  for (const sequence of normalizeRouteSequences(rows)) {
    const last = sequence.stops[sequence.stops.length - 1]?.name ?? '';
    const destination = publicPlaceName(last) || last;
    if (!destination) continue;
    for (const uid of [sequence.routeUid, sequence.subRouteUid]) {
      if (uid) destinations.set(`${uid}:${sequence.direction}`, destination);
    }
  }
  return destinations;
}

export function normalizeRouteSequences(rows: unknown[]): RouteStopSequence[] {
  const sequences: RouteStopSequence[] = [];
  for (const row of rows) {
    if (!isRecord(row)) continue;
    const direction = typeof row.Direction === 'number' && Number.isInteger(row.Direction) ? row.Direction : null;
    if (direction === null || !Array.isArray(row.Stops) || !row.Stops.length) continue;
    const stops: RouteStopSequence['stops'] = [];
    for (const entry of row.Stops) {
      if (!isRecord(entry)) continue;
      const name = localName(entry.StopName);
      if (!name) continue;
      stops.push({ id: isStopId(entry.StopUID) ? entry.StopUID : '', name });
    }
    if (!stops.length) continue;
    sequences.push({
      routeUid: text(row.RouteUID),
      subRouteUid: text(row.SubRouteUID),
      routeName: localName(row.RouteName) || text(row.RouteUID).replace(/^TXG/i, ''),
      direction,
      stops,
    });
  }
  return sequences;
}

function sequenceForArrival(row: Record<string, unknown>, sequences: RouteStopSequence[]): RouteStopSequence | undefined {
  const direction = typeof row.Direction === 'number' && Number.isInteger(row.Direction) ? row.Direction : null;
  if (direction === null) return undefined;
  const routeUid = text(row.RouteUID);
  const subRouteUid = text(row.SubRouteUID);
  return sequences.find((sequence) => sequence.direction === direction &&
    (sequence.subRouteUid && sequence.subRouteUid === subRouteUid ||
      sequence.routeUid && sequence.routeUid === routeUid ||
      sequence.subRouteUid && sequence.subRouteUid === routeUid));
}

function isUsefulLaneHeading(name: string): boolean {
  const heading = publicPlaceName(name) || name.trim();
  if (!heading) return false;
  if (heading === '校內' || heading === '本站' || heading === '到本站' || heading === '進校園') return false;
  if (isCampusStopName(heading)) return false;
  return true;
}

function providenceLaneHeading(route: string, direction: number | null, current: string): string {
  if (isUsefulLaneHeading(current)) return publicPlaceName(current) || current;
  const catalogThis = catalogProvidenceLaneDestination(route, direction);
  if (isUsefulLaneHeading(catalogThis)) return publicPlaceName(catalogThis) || catalogThis;
  // 目錄寫明此方向終點就是本校專用道時，對得上官方「往靜宜」。不拿去程終點改寫返程。
  if (catalogThis && isCampusStopName(catalogThis)) return '靜宜';
  return '';
}

function arrivalDestination(
  row: Record<string, unknown>,
  destinations?: Map<string, string>,
  sequences: RouteStopSequence[] = [],
): string {
  const direction = typeof row.Direction === 'number' && Number.isInteger(row.Direction) ? row.Direction : null;
  const raw = text(row.DestinationStopNameZh) ||
    (direction !== null ? destinations?.get(`${text(row.SubRouteUID)}:${direction}`) ||
      destinations?.get(`${text(row.RouteUID)}:${direction}`) || '' : '');
  const sequence = sequenceForArrival(row, sequences);
  const boardingId = isStopId(row.StopUID) ? row.StopUID : '';
  const fromStops = sequence && sequence.stops.some((stop) => stop.id && stop.id === boardingId)
    ? headingAfterBoarding(sequence, boardingId, localName(row.StopName)) || publicPlaceName(raw) || raw
    : '';
  const named = fromStops || publicPlaceName(raw) || raw;
  const stopName = localName(row.StopName);
  if (isCampusStopName(stopName) && stopName.includes('專用道')) {
    return providenceLaneHeading(localName(row.RouteName), direction, named);
  }
  return named;
}

export function routesAtCampusStop(stopId: string, sequences: RouteStopSequence[]): TransitRoute[] {
  const routes: TransitRoute[] = [];
  const seen = new Set<string>();
  for (const sequence of sequences) {
    if (!sequence.stops.some((stop) => stop.id === stopId)) continue;
    const destination = headingAfterBoarding(sequence, stopId);
    const route: TransitRoute = {
      name: sequence.routeName || sequence.routeUid.replace(/^TXG/i, ''),
      direction: sequence.direction === 0 ? '去' : sequence.direction === 1 ? '返' : '',
      destination,
    };
    const key = `${route.name}:${route.direction}:${route.destination}`;
    if (seen.has(key)) continue;
    seen.add(key);
    routes.push(route);
  }
  return routes;
}

export function withCampusRouteHeadings(stops: TransitStop[], sequences: RouteStopSequence[]): TransitStop[] {
  if (!sequences.length) return stops;
  return stops.map((stop) => {
    const routes = routesAtCampusStop(stop.id, sequences);
    return routes.length ? { ...stop, routes } : stop;
  });
}

export function normalizeTransitArrivals(
  rows: unknown[],
  stopId: string | null,
  destinations?: Map<string, string>,
  sequences: RouteStopSequence[] = [],
): TransitArrival[] {
  const arrivals = new Map<string, TransitArrival>();
  for (const row of rows) {
    if (!isRecord(row) || !isStopId(row.StopUID) || (stopId && row.StopUID !== stopId)) continue;
    const route = localName(row.RouteName);
    if (!route) continue;
    const direction = typeof row.Direction === 'number' && Number.isInteger(row.Direction) ? row.Direction : null;
    const routeUid = text(row.RouteUID);
    const subRouteUid = text(row.SubRouteUID);
    const id = `${routeUid || route}:${subRouteUid}:${direction}:${row.StopUID}`;
    // Source time is authoritative. A new HTTP fetch does not make old vehicle data fresh.
    const stamp = text(row.SrcUpdateTime) || text(row.UpdateTime);
    const timestamp = Date.parse(stamp);
    const current = arrivals.get(id);
    if (current?.updatedAt && (!Number.isFinite(timestamp) || Date.parse(current.updatedAt) > timestamp)) continue;
    const destination = arrivalDestination(row, destinations, sequences);
    const stopName = localName(row.StopName);
    // 專用道終點進站、去程另一端也沒有學生能懂的站名：不列，避免寫「到本站」。
    if (isCampusStopName(stopName) && stopName.includes('專用道') && !destination) continue;
    const scheduledStamp = Date.parse(text(row.NextBusTime));
    arrivals.set(id, {
      id, route, direction, destination,
      status: typeof row.StopStatus === 'number' && Number.isInteger(row.StopStatus) ? row.StopStatus : null,
      seconds: typeof row.EstimateTime === 'number' && Number.isFinite(row.EstimateTime) && row.EstimateTime >= 0 ? row.EstimateTime : null,
      updatedAt: Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null,
      stopName,
      scheduledAt: Number.isFinite(scheduledStamp) ? new Date(scheduledStamp).toISOString() : null,
    });
  }
  const ranked = [...arrivals.values()].sort((a, b) => {
    const rank = (row: TransitArrival) => row.status === 0 && row.seconds !== null ? row.seconds : Infinity;
    return rank(a) - rank(b) || a.route.localeCompare(b.route, 'zh-Hant', { numeric: true }) || (a.direction ?? 9) - (b.direction ?? 9);
  });
  // campus-next 沒有指定 StopUID；先丢掉非靜宜站，避免 $top=200 被台灣大道其他專用道擠掉校門口。
  const scoped = stopId ? ranked : ranked.filter((row) => isCampusStopName(row.stopName ?? ''));
  return scoped.slice(0, stopId ? 100 : 200);
}

/** 被 TDX 限流或自身用量保護擋下時，可改回最近一份成功資料的保留時間。 */
export const TRANSIT_STALE_RETENTION_MS = 10 * 60_000;
/** 路線站序（各方向真終點）很少變動，被限流時可沿用最近一份 TDX 站序較久。 */
export const ROUTE_STOPS_RETENTION_MS = 24 * 60 * 60_000;
const ROUTE_STOPS_TTL_MS = 6 * 60 * 60_000;
/**
 * 靜宜站牌常見路線的 TDX RouteUID。只是代碼清單：啟動後背景向 TDX 預載站序，
 * 終點仍取自 TDX 真資料；預載失敗就維持「終點未提供」，不寫死任何站名。
 */
export const PROVIDENCE_PRELOAD_ROUTES = {
  city: 'Taichung' as TransitCity,
  routeUids: ['TXG162', 'TXG301', 'TXG368', 'TXG326'] as const,
};
function routeStopsQuery(city: TransitCity, routeUid: string): [string, URLSearchParams] {
  const params = new URLSearchParams({ '$format': 'JSON', '$top': '20' });
  params.set('$filter', `RouteUID eq ${literal(routeUid)}`);
  return [`StopOfRoute/City/${city}`, params];
}
function campusNextArrivalQuery(spec: (typeof CAMPUS_NEXT)[keyof typeof CAMPUS_NEXT], route?: string): [string, URLSearchParams] {
  const params = new URLSearchParams({ '$format': 'JSON', '$top': '200' });
  if (route) {
    // The fixed dashboard routes do not cover every campus stop. A named route
    // is matched exactly at this campus, without synthesizing a TDX RouteUID.
    params.set('$filter', "contains(StopName/Zh_tw," + literal(spec.stopName) + ") and RouteName/Zh_tw eq " + literal(route));
    return ["EstimatedTimeOfArrival/City/" + spec.city, params];
  }
  const routeFilter = spec.routes.map((route) => `RouteUID eq ${literal(route.routeUid)}`).join(' or ');
  // 專用道只查靜宜大學(專用道)，不可用全市 contains「專用道」（會抓到市政府、秋紅谷、科博館）。
  params.set('$filter', `contains(StopName/Zh_tw,${literal(spec.stopName)}) and ((${routeFilter}) or contains(StopName/Zh_tw,'專用道'))`);
  return [`EstimatedTimeOfArrival/City/${spec.city}`, params];
}
/** 同時對 TDX 的請求上限；超過時短暫排隊，而不是立刻回忙碌。 */
const MAX_RUNNING = 4;
const SLOT_WAIT_MS = 3_000;

type QueryResult = { rows: unknown[]; fetchedAt: number; stale: boolean };

export function createTransitService(options: {
  credentials: () => { clientId?: string; clientSecret?: string };
  fetcher?: typeof fetch;
  now?: () => number;
  wait?: (milliseconds: number) => Promise<void>;
  preloadRoutes?: { city: TransitCity; routeUids: readonly string[] };
  maasTimeoutMs?: number;
}) {
  const fetcher = options.fetcher ?? fetch;
  const now = options.now ?? Date.now;
  const wait = options.wait ?? ((milliseconds: number) => new Promise<void>((resolve) => setTimeout(resolve, milliseconds)));
  const maasTimeoutMs = options.maasTimeoutMs ?? MAAS_TIMEOUT_MS;
  let token: { value: string; expires: number } | null = null;
  let tokenPending: Promise<string> | null = null;
  let blockedUntil = 0;
  let budget = { window: 0, count: 0 };
  let running = 0;
  const waiters: Array<() => void> = [];
  const cache = new Map<string, { expires: number; fetchedAt: number; value: unknown[] }>();
  // 最近一份成功資料，只在被限流時拿來回覆並如實標資料時間；不會讓舊預估重新變新鮮。
  const lastGood = new Map<string, { fetchedAt: number; retainUntil: number; value: unknown[] }>();
  let preloadStarted = false;
  const pending = new Map<string, Promise<QueryResult>>();
  const maasCache = new Map<string, { expires: number; value: unknown }>();
  const maasPending = new Map<string, Promise<unknown>>();
  let maasBudget = { window: 0, count: 0 };

  // 用量保護不放寬：最多 MAX_RUNNING 個同時請求、每分鐘 60 次、遇 429 依 Retry-After 暫停。
  // 只是在名額滿時最多排隊 SLOT_WAIT_MS，排不到才回忙碌。
  async function acquireSlot(): Promise<void> {
    if (running < MAX_RUNNING) { running += 1; return; }
    let granted = false;
    let release!: () => void;
    const turn = new Promise<void>((resolve) => { release = () => { granted = true; resolve(); }; });
    waiters.push(release);
    await Promise.race([turn, wait(SLOT_WAIT_MS)]);
    if (!granted) {
      const index = waiters.indexOf(release);
      if (index >= 0) waiters.splice(index, 1);
      throw new TransitError('rate-limited');
    }
  }
  function releaseSlot() {
    const next = waiters.shift();
    if (next) next(); // 名額直接交給排隊中的請求，running 不變。
    else running -= 1;
  }

  async function request(url: string, init: RequestInit, timeoutMs = 8000): Promise<unknown> {
    if (now() < blockedUntil) throw new TransitError('rate-limited');
    await acquireSlot();
    try {
      if (now() < blockedUntil) throw new TransitError('rate-limited');
      if (now() - budget.window >= 60_000) budget = { window: now(), count: 0 };
      if (++budget.count > 60) throw new TransitError('rate-limited');
      const response = await fetcher(url, { ...init, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(timeoutMs) });
      if (response.status === 429) {
        const seconds = Number(response.headers.get('retry-after'));
        blockedUntil = now() + (Number.isFinite(seconds) && seconds > 0 ? Math.min(seconds, 300) : 60) * 1000;
        throw new TransitError('rate-limited', response.status);
      }
      if (response.status === 401) { token = null; throw new TransitError('upstream', response.status); }
      if (!response.ok) throw new TransitError('upstream', response.status);
      return await response.json();
    } finally { releaseSlot(); }
  }

  async function accessToken(): Promise<string> {
    if (token && token.expires > now()) return token.value;
    if (tokenPending) return tokenPending;
    tokenPending = (async () => {
      const { clientId, clientSecret } = options.credentials();
      if (!clientId?.trim() || !clientSecret?.trim()) throw new TransitError('not-configured');
      const data = await request(`${BASE}/auth/realms/TDXConnect/protocol/openid-connect/token`, {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({ grant_type: 'client_credentials', client_id: clientId, client_secret: clientSecret }).toString(),
      });
      if (!isRecord(data) || typeof data.access_token !== 'string' || !data.access_token || typeof data.expires_in !== 'number' || !Number.isFinite(data.expires_in) || data.expires_in <= 0)
        throw new TransitError('upstream');
      token = { value: data.access_token, expires: now() + Math.max(0, data.expires_in * 1000 - 60_000) };
      return token.value;
    })();
    try { return await tokenPending; } finally { tokenPending = null; }
  }

  function staleOrThrow(key: string, error: unknown): QueryResult {
    const last = lastGood.get(key);
    if (error instanceof TransitError && error.reason === 'rate-limited' && last && now() <= last.retainUntil)
      return { rows: last.value, fetchedAt: last.fetchedAt, stale: true };
    throw error;
  }

  async function query(path: string, params: URLSearchParams, ttl: number): Promise<QueryResult> {
    const key = `${path}?${params}`;
    const hit = cache.get(key);
    if (hit && hit.expires > now()) return { rows: hit.value, fetchedAt: hit.fetchedAt, stale: false };
    // 同一站牌同時進來的查詢共用同一次上游請求。
    const inFlight = pending.get(key);
    if (inFlight) return inFlight;
    if (pending.size >= 8) return staleOrThrow(key, new TransitError('rate-limited'));
    const work = (async (): Promise<QueryResult> => {
      try {
        const bearer = await accessToken();
        const rows = await request(`${BASE}/api/basic/v2/Bus/${key}`, { headers: { Authorization: `Bearer ${bearer}`, Accept: 'application/json' } });
        if (!Array.isArray(rows)) throw new TransitError('upstream');
        const fetchedAt = now();
        for (const [cacheKey, entry] of cache) if (entry.expires <= fetchedAt) cache.delete(cacheKey);
        if (cache.size >= 128) cache.delete(cache.keys().next().value!);
        cache.set(key, { expires: fetchedAt + ttl, fetchedAt, value: rows });
        for (const [lastKey, entry] of lastGood) if (fetchedAt > entry.retainUntil) lastGood.delete(lastKey);
        lastGood.delete(key);
        if (lastGood.size >= 256) lastGood.delete(lastGood.keys().next().value!);
        const retention = path.startsWith('StopOfRoute/') ? ROUTE_STOPS_RETENTION_MS : TRANSIT_STALE_RETENTION_MS;
        lastGood.set(key, { fetchedAt, retainUntil: fetchedAt + retention, value: rows });
        return { rows, fetchedAt, stale: false };
      } catch (error) {
        return staleOrThrow(key, error);
      }
    })();
    pending.set(key, work);
    try { return await work; } finally { pending.delete(key); }
  }

  async function loadRouteStopRows(city: TransitCity, routeUid: string, fetchIfMissing: boolean): Promise<unknown[]> {
    const [path, params] = routeStopsQuery(city, routeUid);
    const key = `${path}?${params}`;
    const hit = cache.get(key);
    if (hit && hit.expires > now()) return hit.value;
    const last = lastGood.get(key);
    const inflight = pending.get(key);
    if (inflight) return (await inflight).rows;
    if (!fetchIfMissing) return last && now() <= last.retainUntil ? last.value : [];
    try {
      return (await query(path, params, ROUTE_STOPS_TTL_MS)).rows;
    } catch {
      return last && now() <= last.retainUntil ? last.value : [];
    }
  }
  async function loadRouteSequences(city: TransitCity, routeUids: Iterable<string>, fetchIfMissing: boolean) {
    const sequences: RouteStopSequence[] = [];
    const destinations = new Map<string, string>();
    const seen = new Set<string>();
    for (const routeUid of routeUids) {
      if (!routeUid || seen.has(routeUid)) continue;
      seen.add(routeUid);
      const rows = await loadRouteStopRows(city, routeUid, fetchIfMissing);
      sequences.push(...normalizeRouteSequences(rows));
      for (const [key, value] of normalizeRouteDestinations(rows)) destinations.set(key, value);
    }
    return { sequences, destinations };
  }

  // 只在第一次有人查詢時於背景依序預載，走同一套用量保護；失敗不影響任何回應。
  function startPreload() {
    const plan = options.preloadRoutes;
    if (preloadStarted || !plan || !plan.routeUids.length) return;
    const { clientId, clientSecret } = options.credentials();
    if (!clientId?.trim() || !clientSecret?.trim()) return;
    preloadStarted = true;
    void (async () => {
      for (const routeUid of plan.routeUids.slice(0, 8)) {
        try { await query(...routeStopsQuery(plan.city, routeUid), ROUTE_STOPS_TTL_MS); }
        catch { /* 預載失敗就等真正查詢時再補，終點維持未提供。 */ }
      }
    })();
  }

  function claimMaasBudget(): void {
    if (now() < blockedUntil) throw new TransitError('rate-limited');
    if (now() - maasBudget.window >= 60_000) maasBudget = { window: now(), count: 0 };
    if (maasBudget.count >= MAAS_RATE_LIMIT_PER_MINUTE) throw new TransitError('rate-limited');
    maasBudget.count += 1;
  }

  async function loadMaasPayload(query: Parameters<typeof buildMaasPlannerUrl>[0]): Promise<unknown> {
    const key = maasCacheKey(query);
    const hit = maasCache.get(key);
    if (hit && hit.expires > now()) return hit.value;
    const inflight = maasPending.get(key);
    if (inflight) return inflight;
    let resolveWork!: (value: unknown) => void;
    let rejectWork!: (error: unknown) => void;
    let settled = false;
    const work = new Promise<unknown>((resolve, reject) => {
      resolveWork = resolve;
      rejectWork = reject;
    });
    maasPending.set(key, work);
    const settle = (error: unknown, value?: unknown) => {
      if (settled) return;
      settled = true;
      if (maasPending.get(key) === work) maasPending.delete(key);
      if (error) rejectWork(error);
      else resolveWork(value);
    };
    try {
      claimMaasBudget();
    } catch (error) {
      settle(error);
      return work;
    }
    void (async () => {
      try {
        const bearer = await accessToken();
        const payload = await request(buildMaasPlannerUrl(query), {
          headers: { Authorization: `Bearer ${bearer}`, Accept: 'application/json' },
        }, maasTimeoutMs);
        const slotEnd = (Math.floor(now() / MAAS_CACHE_SLOT_MS) + 1) * MAAS_CACHE_SLOT_MS;
        if (maasCache.size >= 64) maasCache.delete(maasCache.keys().next().value!);
        maasCache.set(key, { expires: Math.max(now() + 1_000, slotEnd), value: payload });
        settle(null, payload);
      } catch (error) {
        settle(error);
      }
    })();
    return work;
  }

  async function loadCampusLive(spec: (typeof CAMPUS_NEXT)[keyof typeof CAMPUS_NEXT], route?: string) {
    const [path, params] = campusNextArrivalQuery(spec, route);
    const eta = await query(path, params, 15_000);
    // Recheck the returned scope before using source IDs to request sequences.
    const rows = route ? eta.rows.filter(row => isRecord(row) && isStopId(row.StopUID) &&
      isCampusStopName(localName(row.StopName)) && normalizeTransitRouteName(localName(row.RouteName)) === route) : eta.rows;
    const fetchUids = new Set<string>(route ? [] : spec.routes.map((route) => route.routeUid));
    if (route) for (const row of rows) {
      if (isRecord(row) && isStopId(row.RouteUID)) fetchUids.add(row.RouteUID);
      if (fetchUids.size >= 8) break;
    }
    const cachedUids = spec.city === PROVIDENCE_PRELOAD_ROUTES.city ? PROVIDENCE_PRELOAD_ROUTES.routeUids : [];
    const fetched = await loadRouteSequences(spec.city, fetchUids, true);
    const cached = await loadRouteSequences(spec.city, cachedUids, false);
    const destinations = new Map([...cached.destinations, ...fetched.destinations]);
    const sequences = [...cached.sequences, ...fetched.sequences];
    return {
      arrivals: normalizeTransitArrivals(rows, null, destinations, sequences),
      sequences,
      fetchedAt: eta.stale ? eta.fetchedAt : now(),
      stale: eta.stale,
    };
  }

  return async function execute(value: unknown): Promise<TransitResult> {
    try {
      startPreload();
      const input = validateTransitQuery(value);
      if (input.action === 'direct') {
        const credentials = options.credentials();
        const origin = input.lat !== undefined && input.lon !== undefined ? { lat: input.lat, lon: input.lon } : null;
        const hasKeys = Boolean(credentials.clientId?.trim() && credentials.clientSecret?.trim());
        let arrivals: TransitArrival[] = [];
        let sequences: RouteStopSequence[] = [];
        let fetchedAt = now();
        let stale = false;
        if (hasKeys) {
          try {
            const live = await loadCampusLive(CAMPUS_NEXT.pu);
            arrivals = live.arrivals;
            sequences = live.sequences;
            fetchedAt = live.fetchedAt;
            stale = live.stale;
          } catch {
            arrivals = [];
            sequences = [];
            fetchedAt = now();
            stale = false;
          }
        }
        const plan = buildDirectPlan({
          query: input.destination,
          origin,
          sequences,
          arrivals,
          now: fetchedAt,
        });
        const planner = transferPlannerQuery(plan.origin, plan.destination, fetchedAt);
        let transferRows = [] as ReturnType<typeof parseMaasTransferPlans>;
        let transferFallback = !hasKeys || !planner;
        if (hasKeys && planner && shouldRequestMaas(plan.trips, fetchedAt)) {
          try {
            const payload = await loadMaasPayload(planner);
            transferRows = withTransferArrivals(
              filterDetourTransfers(parseMaasTransferPlans(payload)),
              arrivals,
              fetchedAt,
            );
            transferFallback = false;
          } catch (error) {
            const status = error instanceof TransitError && typeof error.statusCode === 'number'
              ? error.statusCode
              : null;
            const type = error instanceof TransitError
              ? error.reason
              : error instanceof Error ? error.name : 'unknown';
            console.warn('TDX MaaS routing failed', { status, type });
            transferFallback = true;
          }
        }
        const merged = transferRows.length
          ? mergeDirectAndTransfers({
            directs: plan.trips,
            transfers: transferRows,
            origin: plan.origin,
            destination: plan.destination && plan.destination.lat !== null && plan.destination.lon !== null
              ? { lat: plan.destination.lat, lon: plan.destination.lon }
              : plan.origin,
            now: fetchedAt,
          })
          : { trips: plan.trips, transfers: [] };
        return {
          status: 'ready',
          kind: 'direct',
          destination: plan.destination && {
            query: plan.destination.query,
            label: plan.destination.label,
            kind: plan.destination.kind,
            lat: plan.destination.lat,
            lon: plan.destination.lon,
          },
          origin: plan.origin,
          trips: merged.trips.map((trip) => ({
            route: trip.route,
            boardStopName: trip.boardStopName,
            alightStopName: trip.alightStopName,
            walkMeters: trip.walkMeters,
            walkMinutes: trip.walkMinutes,
            arrival: trip.arrival,
          })),
          transfers: merged.transfers.map((trip) => ({
            boardStopName: trip.boardStopName,
            firstRoute: trip.firstRoute,
            transferStopName: trip.transferStopName,
            transferWalkMinutes: trip.transferWalkMinutes,
            secondRoute: trip.secondRoute,
            alightStopName: trip.alightStopName,
            totalMinutes: trip.totalMinutes,
            arrival: trip.arrival,
          })),
          googleMapsUrl: plan.googleMapsUrl,
          fetchedAt: new Date(fetchedAt).toISOString(),
          ...(stale ? { stale: true as const } : {}),
          ...(transferFallback ? { transferFallback: true as const } : {}),
        };
      }
      const campus = input.action === 'campus' ? CAMPUS_TRANSIT[input.schoolId] : null;
      const campusNext = input.action === 'campus-next' && hasCampusNext(input.schoolId) ? CAMPUS_NEXT[input.schoolId] : null;
      const city = campus ? campus.city : campusNext ? campusNext.city : (input as Exclude<TransitQuery, { action: 'campus' | 'campus-next' | 'direct' }>).city;
      // Catalog IDs identify static source records, never TDX StopUIDs. In
      // particular, an old App must not receive made-up or mismatched arrivals.
      if (input.action === 'arrivals' && input.stopId.startsWith('TCOD_'))
        return { status: 'unavailable', reason: 'not-configured' };
      const credentials = options.credentials();
      if (input.action === 'campus-next' && credentials.clientId === undefined && credentials.clientSecret === undefined)
        return { status: 'unavailable', reason: 'not-configured' };
      if (city === 'Taichung' && input.action !== 'arrivals' && input.action !== 'campus-next' &&
          credentials.clientId === undefined && credentials.clientSecret === undefined) {
        return { status: 'ready', kind: 'stops', ...searchTaichungCatalog(input),
          fetchedAt: new Date(now()).toISOString() };
      }
      const params = new URLSearchParams({ '$format': 'JSON', '$top': '200' });
      if (input.action === 'arrivals' || input.action === 'campus-next') {
        const stopId = input.action === 'arrivals' ? input.stopId : null;
        if (input.action === 'campus-next') {
          if (!campusNext) throw new TransitError('invalid-query');
          const live = await loadCampusLive(campusNext, input.route);
          const routeStops = compactCampusRouteStops(live.sequences);
          return { status: 'ready', kind: 'arrivals', arrivals: live.arrivals,
            fetchedAt: new Date(live.fetchedAt).toISOString(), ...(live.stale ? { stale: true as const } : {}),
            ...(routeStops.length ? { routeStops } : {}) };
        }
        params.set('$filter', `StopUID eq ${literal(input.stopId)}`);
        const eta = await query(`EstimatedTimeOfArrival/City/${city}`, params, 15_000);
        const rows = eta.rows;
        // 到站沒給終點時才向 TDX 補站序；靜宜四條預載路線可再用已在快取的站序改寫離開校園後的方向。
        const missing = new Set<string>();
        for (const row of rows) {
          if (!isRecord(row) || (stopId && row.StopUID !== stopId) || text(row.DestinationStopNameZh)) continue;
          const direction = typeof row.Direction === 'number' && Number.isInteger(row.Direction) ? row.Direction : null;
          const routeUid = text(row.RouteUID);
          if (direction === null || !routeUid || missing.has(routeUid)) continue;
          missing.add(routeUid);
          if (missing.size >= 8) break;
        }
        const cachedUids = city === PROVIDENCE_PRELOAD_ROUTES.city ? PROVIDENCE_PRELOAD_ROUTES.routeUids : [];
        const fetched = await loadRouteSequences(city, missing, true);
        const cached = await loadRouteSequences(city, cachedUids, false);
        const destinations = new Map([...cached.destinations, ...fetched.destinations]);
        const sequences = [...cached.sequences, ...fetched.sequences];
        // 保留資料的 fetchedAt 是當時真正向 TDX 取得的時間；倒數仍依每筆來源時間，逾 90 秒不顯示。
        return { status: 'ready', kind: 'arrivals', arrivals: normalizeTransitArrivals(rows, stopId, destinations, sequences),
          fetchedAt: new Date(eta.stale ? eta.fetchedAt : now()).toISOString(), ...(eta.stale ? { stale: true as const } : {}) };
      }
      if (input.action === 'nearby') {
        // Round only the cache centre; pad the query and filter exact distances afterward.
        params.set('$spatialFilter', `nearby(StopPosition,${input.lat.toFixed(3)},${input.lon.toFixed(3)},${input.radius + 160})`);
      } else {
        const name = campus ? campus.stopName : (input as Extract<TransitQuery, { action: 'search' }>).text;
        params.set('$filter', `contains(StopName/Zh_tw,${literal(name)})`);
      }
      const station = await query(`Stop/City/${city}`, params, 120_000);
      const rows = station.rows;
      const matched = normalizeTransitStops(rows, city, input, 17);
      const campusHeadings = input.action === 'campus' && input.schoolId === 'pu'
        ? await loadRouteSequences(city, PROVIDENCE_PRELOAD_ROUTES.routeUids, true)
        : { sequences: [] as RouteStopSequence[] };
      const stops = withCampusRouteHeadings(matched.slice(0, 16), campusHeadings.sequences);
      return { status: 'ready', kind: 'stops', stops, limited: rows.length >= 200 || matched.length > 16,
        fetchedAt: new Date(station.stale ? station.fetchedAt : now()).toISOString(), ...(station.stale ? { stale: true as const } : {}) };
    } catch (error) {
      return { status: 'unavailable', reason: error instanceof TransitError ? error.reason : 'upstream' };
    }
  };
}
