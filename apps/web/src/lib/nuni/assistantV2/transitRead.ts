import {
  arrivalKind, arrivalLabel, isCity, isStopId, liveMinutesTrusted, normalizeTransitRouteName,
  type TransitArrival, type TransitFailure, type TransitResult, type TransitStop,
} from '../../transit';
import { bytes, fail, isSessionInvalidation, type Adapter, type Obj } from './contracts';
import { parseAssistantTransitRequest } from './transitRequest';

export const TRANSIT_COMPACT_MAX_BYTES = 2500;
export const TRANSIT_TOOL_TIMEOUT_MS = 20_000;
export const TRANSIT_TOOL_PROPERTIES: Obj = {
  action: { enum: ['campus', 'campus-next', 'arrivals', 'direct', 'search'] },
  city: { type: 'string', maxLength: 40 },
  stopId: { type: 'string', maxLength: 100 },
  destination: { type: 'string', minLength: 2, maxLength: 40 },
  text: { type: 'string', minLength: 2, maxLength: 40 },
  route: { type: 'string', minLength: 1, maxLength: 24 },
};
export type CompactTransitStop = Pick<TransitStop, 'id' | 'city' | 'name'>;
export type CompactTransitArrival = Pick<TransitArrival,
  'route' | 'seconds' | 'stopName' | 'status' | 'scheduledAt' | 'destination' | 'direction' | 'updatedAt'
> & { minutes?: number; eta: string };
type CompactDirectTrip = {
  route: string; boardStopName: string; alightStopName: string; walkMinutes: number;
  arrival: CompactTransitArrival | null;
};
type CompactTransferTrip = {
  boardStopName: string; firstRoute: string; transferStopName: string; secondRoute: string;
  alightStopName: string; transferWalkMinutes: number; totalMinutes: number;
  arrival: CompactTransitArrival | null;
};
export type CompactTransitResult = {
  href: '/bus'; status?: TransitResult['status'];
  kind?: Exclude<TransitResult, { status: 'unavailable' }>['kind'];
  reason?: TransitFailure; limited?: boolean; note?: string; fetchedAt?: string; stale?: true;
  queryRoute?: string; originLabel?: string; transferFallback?: true;
  stops?: CompactTransitStop[]; arrivals?: CompactTransitArrival[];
  destination?: { label: string; query: string } | null;
  trips?: CompactDirectTrip[]; transfers?: CompactTransferTrip[];
};
const record = (raw: unknown): Obj => raw && typeof raw === 'object' && !Array.isArray(raw) ? raw as Obj : {};
const rows = (raw: unknown): unknown[] => Array.isArray(raw) ? raw : [];
const cleanText = (raw: unknown, max: number): string => typeof raw === 'string'
  ? raw.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').trim().slice(0, max) : '';
const timestamp = (raw: unknown): string | undefined => typeof raw === 'string' && raw.length <= 40 &&
  /^\d{4}-\d{2}-\d{2}T/.test(raw) && Number.isFinite(Date.parse(raw)) ? raw : undefined;
const nonNegative = (raw: unknown): raw is number => typeof raw === 'number' && Number.isFinite(raw) && raw >= 0;
const sameText = (raw: string) => raw.normalize('NFKC').replace(/台/g, '臺').replace(/\s/g, '').toLowerCase();

export function parseAssistantTransitArguments(raw: Obj): Obj {
  const keys = Object.keys(raw);
  const only = (allowed: string[]) => keys.every(key => allowed.includes(key));
  const field = (value: unknown, min = 1, max = 40) => typeof value === 'string' &&
    value.trim().length >= min && value.length <= max && !/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value);
  if (raw.route !== undefined) {
    const route = normalizeTransitRouteName(raw.route);
    if (!route) return fail();
    raw = { ...raw, route };
  }
  if ((raw.action === 'campus' || raw.action === 'campus-next') && only(['action', 'route'])) return { ...raw };
  if (raw.action === 'arrivals' && isCity(raw.city) && isStopId(raw.stopId) && only(['action', 'city', 'stopId', 'route'])) return { ...raw };
  if (raw.action === 'search' && isCity(raw.city) && field(raw.text, 2) && only(['action', 'city', 'text']))
    return { action: 'search', city: raw.city, text: String(raw.text).trim() };
  if (raw.action === 'direct' && field(raw.destination, 2) && only(['action', 'destination']))
    return { action: 'direct', destination: String(raw.destination).trim() };
  return fail();
}

function compactArrival(raw: unknown, now: number, stale: boolean): CompactTransitArrival | undefined {
  const row = record(raw), route = cleanText(row.route, 24);
  if (!route || typeof row.destination !== 'string' ||
      !(row.seconds === null || nonNegative(row.seconds)) ||
      !(row.status === null || Number.isInteger(row.status))) return;
  const arrival: TransitArrival = {
    id: '', route, destination: cleanText(row.destination, 40),
    direction: Number.isInteger(row.direction) ? Number(row.direction) : null,
    status: row.status as number | null, seconds: row.seconds as number | null,
    updatedAt: timestamp(row.updatedAt) || null,
    ...(cleanText(row.stopName, 40) ? { stopName: cleanText(row.stopName, 40) } : {}),
    ...(row.scheduledAt === null ? { scheduledAt: null } : timestamp(row.scheduledAt) ? { scheduledAt: timestamp(row.scheduledAt) } : {}),
  };
  const current = stale ? { ...arrival, updatedAt: null } : arrival;
  const out: CompactTransitArrival = {
    route: arrival.route, seconds: arrival.seconds, status: arrival.status, destination: arrival.destination,
    direction: arrival.direction, updatedAt: arrival.updatedAt, eta: arrivalLabel(current, now),
    ...(arrival.stopName ? { stopName: arrival.stopName } : {}),
    ...(arrival.scheduledAt !== undefined ? { scheduledAt: arrival.scheduledAt } : {}),
  };
  if (!stale && arrivalKind(arrival, now) === 'live' && liveMinutesTrusted(arrival) && arrival.updatedAt && arrival.seconds !== null) {
    const seconds = arrival.seconds - Math.max(0, now - Date.parse(arrival.updatedAt)) / 1000;
    if (seconds >= -30) out.minutes = Math.max(0, Math.ceil(seconds / 60));
  }
  return out;
}

/** Keep the source's dates and route structure. A timestamp-free duration is
 * not converted into a live countdown, and old data keeps its stale marker. */
export function compactTransitResult(raw: unknown, now = Date.now()): CompactTransitResult {
  const row = record(raw), out: CompactTransitResult = { href: '/bus' };
  if (row.status !== 'ready' && row.status !== 'unavailable') return { ...out, status: 'unavailable', reason: 'upstream' };
  out.status = row.status;
  if (['not-configured', 'invalid-query', 'rate-limited', 'upstream', 'network'].includes(String(row.reason))) out.reason = row.reason as TransitFailure;
  if (row.kind === 'stops' || row.kind === 'arrivals' || row.kind === 'direct') out.kind = row.kind;
  if (timestamp(row.fetchedAt)) out.fetchedAt = timestamp(row.fetchedAt);
  if (row.stale === true) out.stale = true;
  if (typeof row.limited === 'boolean') out.limited = row.limited;
  const note = cleanText(row.note, 80);
  if (note) out.note = note;
  const map = <T>(rawRows: unknown, convert: (row: unknown) => T | undefined): T[] => {
    const original = rows(rawRows), result = original.flatMap(item => {
      const value = convert(item);
      return value === undefined ? [] : [value];
    });
    if (result.length !== original.length) out.limited = true;
    return result;
  };
  if (Array.isArray(row.stops)) out.stops = map(row.stops, item => {
    const stop = record(item), name = cleanText(stop.name, 40);
    return isStopId(stop.id) && isCity(stop.city) && name ? { id: stop.id, city: stop.city, name } : undefined;
  });
  if (Array.isArray(row.arrivals)) out.arrivals = map(row.arrivals, item => compactArrival(item, now, !!out.stale));
  if (row.kind === 'direct') {
    const destination = record(row.destination), label = cleanText(destination.label, 60), query = cleanText(destination.query, 40);
    out.destination = label && query ? { label, query } : null;
    if (row.transferFallback === true) out.transferFallback = true;
    out.trips = map(row.trips, item => {
      const trip = record(item), route = cleanText(trip.route, 24), boardStopName = cleanText(trip.boardStopName, 40), alightStopName = cleanText(trip.alightStopName, 40);
      if (!route || !boardStopName || !alightStopName || !nonNegative(trip.walkMinutes)) return;
      const arrival = compactArrival(trip.arrival, now, !!out.stale);
      return { route, boardStopName, alightStopName, walkMinutes: trip.walkMinutes,
        arrival: arrival?.route === route ? arrival : null };
    });
    out.transfers = map(row.transfers, item => {
      const trip = record(item), boardStopName = cleanText(trip.boardStopName, 40), firstRoute = cleanText(trip.firstRoute, 24),
        transferStopName = cleanText(trip.transferStopName, 40), secondRoute = cleanText(trip.secondRoute, 24), alightStopName = cleanText(trip.alightStopName, 40);
      if (!boardStopName || !firstRoute || !transferStopName || !secondRoute || !alightStopName ||
          !nonNegative(trip.transferWalkMinutes) || !nonNegative(trip.totalMinutes)) return;
      const arrival = compactArrival(trip.arrival, now, !!out.stale);
      return { boardStopName, firstRoute, transferStopName, secondRoute, alightStopName,
        transferWalkMinutes: trip.transferWalkMinutes, totalMinutes: trip.totalMinutes,
        arrival: arrival?.route === firstRoute ? arrival : null };
    });
  }
  return fitTransitResult(out);
}

function fitTransitResult(out: CompactTransitResult): CompactTransitResult {
  // Trim whole rows, never IDs or a JSON string mid-field. Keep at least one
  // route of each returned kind while both kinds can fit in the shared budget.
  const lists = ['arrivals', 'stops', 'transfers', 'trips'] as const;
  while (bytes(out) > TRANSIT_COMPACT_MAX_BYTES) {
    const key = lists.find(key => (out[key]?.length || 0) > 1) || lists.find(key => out[key]?.length);
    if (!key) break;
    out[key]!.pop();
    out.limited = true;
  }
  return out;
}

/** Per-request provenance: a model may follow a returned station, but cannot
 * supply an invented StopUID. School identity always comes from the binding. */
export function createAssistantTransitReader(adapter: Pick<Adapter, 'transit'>, schoolId: string, now: number) {
  const observedStops = new Set<string>();
  return async (raw: Obj, question = ''): Promise<CompactTransitResult> => {
    const args = parseAssistantTransitArguments(raw);
    if (args.action === 'arrivals' && !observedStops.has(args.city + ':' + args.stopId))
      return fail('TRANSIT_STOP_NOT_OBSERVED', 409);
    if (args.action === 'direct' && schoolId !== 'pu') return { href: '/bus', status: 'unavailable', reason: 'invalid-query' };
    if (args.action === 'direct' && (!question || !sameText(question).includes(sameText(String(args.destination)))))
      return fail('TRANSIT_DESTINATION_REQUIRED');
    if (args.route) {
      const requestedRoute = parseAssistantTransitRequest(question, schoolId)?.route;
      // Free-form model requests must preserve the complete mentioned branch,
      // just like whole transit clauses; 353區 and 310區2 are not their base routes.
      const mentioned = [...question.normalize('NFKC').toUpperCase().matchAll(
        /(?<![A-Z0-9區副繞延快支左右間])(?:小黃|[A-Z紅綠藍橘棕黃小])?\d{1,4}(?:[A-Z]|(?:區間|區|副|繞|延|快|支|左|右)\d{0,2})?(?![A-Z0-9區副繞延快支左右間])/gu,
      )].map(match => normalizeTransitRouteName(match[0]));
      if (requestedRoute ? requestedRoute !== args.route : !mentioned.includes(String(args.route))) return fail('TRANSIT_ROUTE_REQUIRED');
    }
    const { route, ...query } = args;
    const response = { ...record(await adapter.transit({ ...query,
      ...(args.action === 'campus-next' && route ? { route } : {}),
      ...(['campus', 'campus-next', 'direct'].includes(String(args.action)) ? { schoolId } : {}),
    })) };
    if (route && Array.isArray(response.arrivals)) response.arrivals = response.arrivals.filter(item =>
      typeof record(item).route === 'string' && sameText(String(record(item).route)) === sameText(String(route)));
    const result = compactTransitResult(response, now);
    if (route) result.queryRoute = String(route);
    if (args.action === 'direct') result.originLabel = '靜宜校門口';
    for (const stop of result.stops || []) observedStops.add(stop.city + ':' + stop.id);
    return fitTransitResult(result);
  };
}

/** Multi-stop campus reads use each observed station, with a bounded fan-out.
 * A partial upstream failure does not discard successful station results. */
export async function readAssistantTransit(
  args: Obj, call: (args: Obj) => Promise<unknown>, now: number, stopsOnly = false, signal?: AbortSignal,
): Promise<CompactTransitResult> {
  const unwrap = (value: unknown) => record(value).data ? record(record(value).data) : record(value);
  signal?.throwIfAborted();
  let result = unwrap(await call(args)) as CompactTransitResult;
  signal?.throwIfAborted();
  if (result.status !== 'ready' || result.kind !== 'stops' || args.action === 'search' || stopsOnly) return result;
  const stops = result.stops || [];
  const readable = stops.filter(stop => !stop.id.startsWith('TCOD_')).slice(0, 4);
  if (!readable.length) return result;
  const responses = await Promise.all(readable.map(async (stop): Promise<Obj | null> => {
    try {
      const value = unwrap(await call({ action: 'arrivals', city: stop.city, stopId: stop.id,
        ...(args.route ? { route: args.route } : {}) }));
      if (value.status !== 'ready' || value.kind !== 'arrivals') return null;
      return { ...value, arrivals: rows(value.arrivals).map(item => ({ ...record(item), stopName: record(item).stopName || stop.name })) };
    } catch (error) {
      if (isSessionInvalidation(error) || signal?.aborted) throw error;
      return null;
    }
  }));
  signal?.throwIfAborted();
  const ready = responses.filter((row): row is NonNullable<typeof row> => row !== null);
  if (!ready.length) return { ...result, limited: true, note: '已取得站牌，但到站資料暫時讀不到。' };
  const dates = ready.map(row => timestamp(row.fetchedAt)).filter((value): value is string => !!value)
    .sort((left, right) => Date.parse(left) - Date.parse(right));
  result = compactTransitResult({ status: 'ready', kind: 'arrivals',
    arrivals: ready.flatMap(row => rows(row.arrivals)), fetchedAt: dates[0],
    stale: ready.some(row => row.stale === true),
    limited: result.limited || ready.length < stops.length || ready.some(row => row.limited === true),
    ...(ready.length < stops.length ? { note: '部分站牌尚未取得到站資料。' } : {}),
  }, now);
  if (args.route) result.queryRoute = String(args.route);
  return fitTransitResult(result);
}

export function formatAssistantTransitRead(value: CompactTransitResult, now: number, stopsOnly = false): {
  status: 'completed' | 'partial' | 'handoff' | 'blocked'; summary: string;
} {
  if (value.status !== 'ready') return { status: 'blocked', summary: '目前無法讀取公車資料，尚未取得可核對的到站預估。' };
  let status: 'completed' | 'partial' | 'handoff' | 'blocked' = value.limited || value.stale ? 'partial' : 'completed';
  const eta = (row: CompactTransitArrival | null) => row
    ? compactArrival(row, now, !!value.stale)?.eta || '暫無到站預估' : '暫無到站預估';
  let summary: string;
  if (value.kind === 'arrivals') {
    if (value.arrivals?.some(row => /資料待更新|等待更新/.test(eta(row)))) status = 'partial';
    summary = (value.arrivals || []).map(row =>
      `${row.route} ${row.destination ? '往 ' + row.destination : '方向未提供'}${row.stopName ? '（' + row.stopName + '）' : ''}：${eta(row)}`,
    ).join('\n') || `這次來源沒有回傳${value.queryRoute ? value.queryRoute + ' 路公車的' : ''}到站資料。`;
  } else if (value.kind === 'direct') {
    if (!value.destination) return { status: 'blocked', summary: '公車來源尚未找到這個目的地，請補上站名或地標名稱。' };
    summary = `${value.originLabel || '靜宜校門口'} → ${value.destination.label}\n`;
    const trips = (value.trips || []).map(trip => `${trip.route}：${trip.boardStopName}上車，${trip.alightStopName}下車；${eta(trip.arrival)}，下車步行約 ${trip.walkMinutes} 分鐘。`);
    const transfers = (value.transfers || []).map(trip =>
      `${trip.firstRoute}：${trip.boardStopName}上車，${trip.transferStopName}轉 ${trip.secondRoute}，${trip.alightStopName}下車；首班${eta(trip.arrival)}，路線估計 ${trip.totalMinutes} 分鐘。`);
    summary += [...trips, ...transfers].join('\n') || '這次來源沒有找到可核對的公車路線。';
    if (value.transferFallback) { status = 'partial'; summary += '\n轉乘資料目前未完整取得。'; }
  } else {
    status = stopsOnly ? value.limited ? 'partial' : 'completed' : 'handoff';
    summary = '已找到站牌：' + ((value.stops || []).map(stop => stop.name).join('、') || '目前沒有符合的站牌') +
      (stopsOnly ? '。' : '。尚未取得到站資料。');
  }
  if (value.note) summary += '\n' + value.note;
  if (value.limited) summary += '\n這次只取得部分站牌或班次。';
  if (value.stale) summary += '\n來源資料待更新。';
  if (value.fetchedAt) summary += '\n資料時間：' + new Date(Date.parse(value.fetchedAt) + 28800000).toISOString().slice(0, 19).replace('T', ' ') + '（台北）。';
  return { status, summary };
}
