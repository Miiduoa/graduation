import { readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { NextResponse } from 'next/server';
import { isSupportedUtf8JsonMediaType } from '@/app/map/jsonMediaType';
import {
  parseProvidenceFootprintSnapshot,
  parseProvidenceOsmFootprints,
  stripOsmRevisionsAfter,
  PROVIDENCE_OSM_BUILDING_WAY_IDS,
  type ProvidenceFootprint,
} from '@/app/map/providenceFootprints';
import {
  OVERPASS_USER_AGENT,
  isFixedOverpassInterpreter,
  overpassInterpretersForFetch,
} from './overpassInterpreters';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// 只向固定的公開 OSM 查已校核的 way ID；沒有使用者控制的 URL／Overpass 查詢。
const REFRESH_MS = 24 * 60 * 60 * 1000;
// A failed upstream must not leave a removed/renamed building visible forever.
const MAX_SNAPSHOT_AGE_MS = 7 * REFRESH_MS;
const ERROR_COOLDOWN_MS = 10 * 60 * 1000;
// A public Overpass instance may ask clients to pause longer after rate limiting.
// Respect its Retry-After while bounding malformed or extreme upstream values.
const MAX_RETRY_AFTER_MS = 24 * 60 * 60 * 1000;
const MAX_RESPONSE_BYTES = 500_000;
const MAX_LAST_GOOD_BYTES = 2 * 1024 * 1024;
// A misbehaving upstream can emit unlimited empty/tiny ReadableStream chunks.
// Cap the number of reads as well as bytes so microtasks cannot indefinitely
// starve the 12-second deadline timer or monopolize the Node event loop.
const MAX_RESPONSE_STREAM_CHUNKS = 8_192;
// AbortSignal is advisory: intermediaries and stream mocks may never settle.
// Bound the entire upstream operation so global pending requests can recover.
const OVERPASS_REQUEST_DEADLINE_MS = 12_000;
// Abort a single hanging origin well before Overpass's 15s queue wait so
// remaining mirrors still fit inside the independent 12-second budget.
const OVERPASS_ATTEMPT_DEADLINE_MS = 4_000;
// Overpass exposes its database replication time separately from each way's edit
// time. A freshly fetched HTTP response can still contain days-old map state.
const MAX_OVERPASS_REPLICATION_LAG_MS = 48 * 60 * 60 * 1000;

function verifyOverpassReplicationTime(payload: unknown, now: number, previousTimestamp: string | null): string | null {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) return null;
  const metadata = (payload as Record<string, unknown>).osm3s;
  // Legacy replies may lack metadata initially, but once a dated snapshot is
  // known, an undated response cannot supersede its checked freshness clock.
  if (metadata === undefined) {
    if (previousTimestamp !== null) throw new Error('Missing previously available Overpass replication metadata');
    return null;
  }
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw new Error('Invalid Overpass replication metadata');
  }
  const timestamp = (metadata as Record<string, unknown>).timestamp_osm_base;
  // An explicit osm3s header without a usable database timestamp is not
  // equivalent to a legacy response lacking the header entirely. Otherwise a
  // malformed upstream reply would gain a 24-hour "fresh" OSM label despite
  // providing no proof of when its replicated map data was last updated.
  if (timestamp === undefined) throw new Error('Missing Overpass replication timestamp');
  if (typeof timestamp !== 'string' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(timestamp)) {
    throw new Error('Invalid Overpass replication timestamp');
  }
  const baseMs = Date.parse(timestamp);
  if (!Number.isFinite(baseMs) || new Date(baseMs).toISOString().replace('.000Z', 'Z') !== timestamp ||
      baseMs > now + 5 * 60 * 1000 || now - baseMs >= MAX_OVERPASS_REPLICATION_LAG_MS) {
    throw new Error('Overpass replication timestamp is not recent');
  }
  // A lagging replica or intermediary must not replace a newer checked map
  // with an older one, or reset the freshness clock by omitting its metadata.
  if (previousTimestamp !== null && baseMs < Date.parse(previousTimestamp)) {
    throw new Error('Overpass replication timestamp moved backwards');
  }
  return timestamp;
}

class OverpassRateLimitError extends Error {
  constructor(readonly cooldownMs: number) {
    super('OSM service asked to retry later');
  }
}

// HTTP-date permits IMF-fixdate and two legacy wire formats (RFC 9110 §5.6.7).
// Date.parse accepts additional non-HTTP strings such as ISO calendar dates;
// allowing those as a proxy's Date/Retry-After can falsely lock the campus map
// for 24 hours. Reconstruct each allowed wire representation from the parsed
// UTC instant, rejecting normalized/impossible dates and arbitrary formats.
const HTTP_WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const HTTP_LONG_WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const HTTP_MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

function parseHttpDateMillis(value: string | null, now: number): number | null {
  if (value === null) return null;
  // Date.parse uses an implementation-specific pivot for RFC 850's two-digit
  // year (e.g. "50" becomes 1950 even when the request is made in 2049).
  // RFC 9110 requires resolving the year relative to the recipient's clock:
  // a date appearing more than 50 years in the future belongs to the past.
  const legacy = /^([A-Za-z]+), (\d{2})-([A-Za-z]{3})-(\d{2}) (\d{2}):(\d{2}):(\d{2}) GMT$/.exec(value);
  if (legacy) {
    const monthIndex = HTTP_MONTHS.indexOf(legacy[3]);
    if (monthIndex < 0) return null;
    const referenceYear = new Date(now).getUTCFullYear();
    let year = Math.floor(referenceYear / 100) * 100 + Number(legacy[4]);
    // The RFC 9110 limit is a complete 50-year period, not only a
    // difference between year numbers. At 2026-11-22, 2076-11-23 is
    // already more than 50 years ahead and must be read as 1976.
    const fiftyYearCutoff = new Date(now);
    fiftyYearCutoff.setUTCFullYear(referenceYear + 50);
    const candidate = Date.UTC(year, monthIndex, Number(legacy[2]),
      Number(legacy[5]), Number(legacy[6]), Number(legacy[7]));
    if (candidate > fiftyYearCutoff.getTime()) year -= 100;
    else if (year < referenceYear - 50) year += 100;
    const parsed = Date.UTC(year, monthIndex, Number(legacy[2]),
      Number(legacy[5]), Number(legacy[6]), Number(legacy[7]));
    const date = new Date(parsed);
    const canonical = `${HTTP_LONG_WEEKDAYS[date.getUTCDay()]}, ${String(date.getUTCDate()).padStart(2, '0')}-${HTTP_MONTHS[date.getUTCMonth()]}-${String(year % 100).padStart(2, '0')} ${date.toUTCString().slice(17, 25)} GMT`;
    // Reject invalid weekday, impossible dates and normalized time components.
    return value === canonical ? parsed : null;
  }
  const isAsctime = /^[A-Za-z]{3} [A-Za-z]{3} (?: \d|\d{2}) \d{2}:\d{2}:\d{2} \d{4}$/.test(value);
  // asctime omits the zone on the wire, but HTTP dates are always UTC.
  const parsed = Date.parse(isAsctime ? `${value} GMT` : value);
  if (!Number.isFinite(parsed)) return null;
  const date = new Date(parsed);
  if (date.toUTCString() === value) return parsed;
  const day = String(date.getUTCDate());
  const month = HTTP_MONTHS[date.getUTCMonth()];
  const time = date.toUTCString().slice(17, 25);
  const prefix = `${HTTP_WEEKDAYS[date.getUTCDay()]} ${month} `;
  const suffix = ` ${time} ${date.getUTCFullYear()}`;
  // RFC 9110 asctime space-pads a one-digit day ("Nov  8"); servers also emit
  // a zero-padded two-digit day ("Nov 08"). Both denote the same instant, as
  // the merge-base Date.parse path accepted. Weekday and date still must match.
  return value === `${prefix}${day.padStart(2, ' ')}${suffix}` ||
    value === `${prefix}${day.padStart(2, '0')}${suffix}` ? parsed : null;
}

function overpassRetryAfterMs(header: string | null, now: number, serverDate: string | null = null): number {
  if (!header) return ERROR_COOLDOWN_MS;
  const value = header.trim();
  let requestedMs: number;
  if (/^\d+$/.test(value)) {
    // HTTP delta-seconds may be arbitrarily long. Number(value) * 1000 can
    // overflow to Infinity, which previously fell back to just ten minutes
    // instead of respecting a public Overpass operator's longer pause.
    // Strip leading zeros, then cap *before* numeric conversion.
    const digits = value.replace(/^0+/, '') || '0';
    requestedMs = digits.length > 5 || (digits.length === 5 && digits >= '86400')
      ? MAX_RETRY_AFTER_MS : Number(digits) * 1000;
  } else {
    const dateMs = parseHttpDateMillis(value, now);
    // Only a recognized HTTP-date is a trustworthy origin-clock reference.
    // Invalid intermediary dates must never amplify a ten-minute fallback
    // into a 24-hour cooldown or silently shorten a valid server pause.
    const originMs = parseHttpDateMillis(serverDate, now);
    requestedMs = dateMs !== null
      ? Math.max(dateMs - now, originMs !== null ? dateMs - originMs : -Infinity)
      : NaN;
  }
  if (!Number.isFinite(requestedMs) || requestedMs <= 0) return ERROR_COOLDOWN_MS;
  return Math.max(ERROR_COOLDOWN_MS, Math.min(MAX_RETRY_AFTER_MS, requestedMs));
}

// A shared cache must not outlive the 24-hour origin snapshot. In particular,
// a hit just before validUntil must not advertise another full hour of freshness.
function freshCacheControl(validUntil: number): string {
  const secondsRemaining = Math.max(0, Math.floor((validUntil - Date.now()) / 1000));
  return `public, max-age=0, s-maxage=${Math.min(3600, secondsRemaining)}`;
}
// Keep Overpass's own 8-second execution budget below our 12-second network
// deadline, leaving transport headroom; bound its server-side memory to 64 MiB.
const query = '[out:json][timeout:8][maxsize:67108864];way(id:' +
  PROVIDENCE_OSM_BUILDING_WAY_IDS.join(',') + ');out meta geom;';

type Snapshot = { buildings: ProvidenceFootprint[]; fetchedAt: string; osmBaseAt: string | null; validUntil: number; discardAfter: number; retryUntil: number };
const endpointRetryUntil = new Map<string, number>();
const endpointAssignedCooldown = new Map<string, number>();

function setEndpointCooldown(endpoint: string, ms: number): void {
  const until = Date.now() + ms;
  if (until < (endpointRetryUntil.get(endpoint) ?? 0)) return;
  endpointRetryUntil.set(endpoint, until);
  endpointAssignedCooldown.set(endpoint, ms);
}

// Remaining pause while every interpreter is still cooling; 0 if any is ready.
function sharedCooldownMs(now = Date.now()): number {
  const interpreters = overpassInterpretersForFetch();
  let shortest = Number.POSITIVE_INFINITY;
  for (const endpoint of interpreters) {
    const remaining = (endpointRetryUntil.get(endpoint) ?? 0) - now;
    if (remaining <= 0) return 0;
    if (remaining < shortest) shortest = remaining;
  }
  return Number.isFinite(shortest) ? shortest : 0;
}

// Original assigned pause (not remaining) so Retry-After starts at give-up time.
function shortestAssignedCooldown(now = Date.now()): number {
  const interpreters = overpassInterpretersForFetch();
  let shortest = Number.POSITIVE_INFINITY;
  for (const endpoint of interpreters) {
    if ((endpointRetryUntil.get(endpoint) ?? 0) <= now) return 0;
    const assigned = endpointAssignedCooldown.get(endpoint);
    if (assigned === undefined) return 0;
    if (assigned < shortest) shortest = assigned;
  }
  return Number.isFinite(shortest) ? shortest : 0;
}

function retryAfterSeconds(): string {
  const now = Date.now();
  const ms = Math.max(unavailableUntil - now, sharedCooldownMs(now));
  return String(Math.max(1, Math.ceil(ms / 1000)));
}

function lastGoodSnapshotPath(): string | null {
  if (process.env.NUNI_FOOTPRINT_LAST_GOOD_PATH) return process.env.NUNI_FOOTPRINT_LAST_GOOD_PATH;
  if (process.env.VITEST === 'true') return null;
  return join(tmpdir(), 'nuni-campus-footprints-last-good.json');
}

// The persisted success response can carry a provider-requested pause.
// Keep only a bounded absolute timestamp from that same snapshot; legacy or
// malformed disk records must not create a new cooldown after a restart.
function reviveRetryUntil(value: unknown, fetchedAt: number, now: number,
  observedAt: unknown = fetchedAt): number {
  // A failed refresh may request a pause long after the original geometry
  // was fetched. Validate the separate observation clock without changing
  // the snapshot's age, and never renew a pause merely by reading the file.
  return typeof observedAt === 'number' && Number.isSafeInteger(observedAt) &&
    observedAt >= fetchedAt && observedAt <= now &&
    typeof value === 'number' && Number.isSafeInteger(value) &&
    value > now && value >= observedAt + ERROR_COOLDOWN_MS &&
    value <= observedAt + MAX_RETRY_AFTER_MS && value <= now + MAX_RETRY_AFTER_MS
    ? value : 0;
}

function reviveLastGood(value: unknown, now: number): Snapshot | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  // Dated historical-reference metadata must never become a live last-good
  // snapshot, even when the rest of the payload would otherwise parse.
  if ('kind' in record || 'observedDate' in record || 'expiresAt' in record ||
      'atomicSnapshot' in record || 'fieldVerified' in record) {
    return null;
  }
  const parsed = parseProvidenceFootprintSnapshot({
    schoolId: 'pu',
    source: 'OpenStreetMap',
    buildings: record.buildings,
    fetchedAt: record.fetchedAt,
    osmBaseAt: record.osmBaseAt ?? null,
    stale: true,
  }, now);
  if (!parsed) return null;
  const discardAfter = Math.min(
    Date.parse(parsed.fetchedAt) + MAX_SNAPSHOT_AGE_MS,
    parsed.osmBaseAt === null ? Number.POSITIVE_INFINITY
      : Date.parse(parsed.osmBaseAt) + MAX_SNAPSHOT_AGE_MS,
  );
  if (discardAfter <= now) return null;
  return {
    buildings: parsed.buildings,
    fetchedAt: parsed.fetchedAt,
    osmBaseAt: parsed.osmBaseAt,
    validUntil: now,
    discardAfter,
    retryUntil: reviveRetryUntil(record.retryUntil, Date.parse(parsed.fetchedAt), now, record.retryObservedAt),
  };
}

// A cold-start outage can have a valid provider pause but no usable geometry.
// Keep a separate record kind; it must never be revived as a map snapshot.
function reviveCooldownOnly(value: unknown, now: number): number {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 0;
  const record = value as Record<string, unknown>;
  if (record.kind !== 'overpass-cooldown' ||
      Object.keys(record).some((key) => !['kind', 'retryObservedAt', 'retryUntil'].includes(key))) return 0;
  const observedAt = record.retryObservedAt;
  return typeof observedAt === 'number' && observedAt >= 0
    ? reviveRetryUntil(record.retryUntil, observedAt, now, observedAt)
    : 0;
}

function loadPersistedState(): unknown {
  const path = lastGoodSnapshotPath();
  if (!path) return null;
  try {
    // This cache is written at runtime in the configured volume or tmpdir.
    // It is never a source asset to copy into the standalone server.
    if (statSync(/* turbopackIgnore: true */ path).size > MAX_LAST_GOOD_BYTES) return null;
    return JSON.parse(readFileSync(/* turbopackIgnore: true */ path, 'utf8')) as unknown;
  } catch {
    return null;
  }
}

function persistState(record: Record<string, unknown>): void {
  const path = lastGoodSnapshotPath();
  if (!path) return;
  try {
    const tmp = `${path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(record));
    renameSync(tmp, path);
  } catch { /* Best-effort local persistence; memory state still holds. */ }
}

function persistLastGood(snapshot: Snapshot, retryObservedAt?: number): void {
  persistState({
    buildings: snapshot.buildings,
    fetchedAt: snapshot.fetchedAt,
    osmBaseAt: snapshot.osmBaseAt,
    retryUntil: snapshot.retryUntil,
    ...(retryObservedAt === undefined ? {} : { retryObservedAt }),
  });
}

// A valid last-good can expire during a provider-requested failure pause.
// Validate it at the recorded observation time only to recover the remaining
// pause; never publish its geometry after either snapshot expiry clock.
function reviveExpiredSnapshotCooldown(value: unknown, now: number): number {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return 0;
  const record = value as Record<string, unknown>;
  const observedAt = record.retryObservedAt;
  if (typeof observedAt !== 'number' || !Number.isSafeInteger(observedAt) ||
      observedAt < 0 || observedAt > now) return 0;
  const retryUntil = reviveRetryUntil(record.retryUntil, observedAt, now, observedAt);
  if (!retryUntil) return 0;
  const previous = reviveLastGood(value, observedAt);
  return previous && previous.discardAfter <= now ? previous.retryUntil : 0;
}

function restoreState(now = Date.now()): { cache: Snapshot | null; unavailableUntil: number } {
  const persisted = loadPersistedState();
  const cache = reviveLastGood(persisted, now);
  return {
    cache,
    unavailableUntil: cache?.retryUntil ??
      (reviveCooldownOnly(persisted, now) || reviveExpiredSnapshotCooldown(persisted, now)),
  };
}

const restored = restoreState();
let cache: Snapshot | null = restored.cache;
let pending: Promise<void> | null = null;
let unavailableUntil = restored.unavailableUntil;

// Rejected responses may still have an open body. A broken stream bridge can
// throw synchronously from cancel(), or return a non-Promise. Cleanup must
// never mask the HTTP status / Retry-After or delay the rejection.
function cancelUnreadBody(response: Response): void {
  try {
    if (response.body) void Promise.resolve(response.body.cancel()).catch(() => {});
  } catch { /* Best-effort cleanup; preserve the original rejection policy. */ }
}

// Overpass can omit Content-Length or serve compressed responses. Stop reading at the
// decoded byte limit; checking .text().length afterwards would still buffer an
// unbounded upstream response in the Node process.
async function readBoundedResponse(response: Response, signal: AbortSignal): Promise<string> {
  // RFC Content-Length consists solely of decimal digits. Number() also
  // accepts blank, hex, exponent and fractional representations that are not
  // valid HTTP lengths. Missing is fine: the streaming byte cap still applies.
  const lengthHeader = response.headers.get('content-length');
  const declared = lengthHeader === null ? 0
    : /^\d+$/.test(lengthHeader) ? Number(lengthHeader) : NaN;
  // For identity-encoded responses, a body that ends at a different byte count
  // from its declared Content-Length is not a verified full Overpass result.
  // Fetch may transparently decompress gzip/br while retaining the *encoded*
  // length header, so comparing those lengths would reject valid compressed
  // responses. Keep the decoded 500 KB cap for every encoding.
  const contentEncoding = response.headers.get('content-encoding');
  const coding = contentEncoding?.trim().toLowerCase() ?? 'identity';
  // Node Fetch transparently decodes these single HTTP content codings.
  // A blank, unknown or stacked/mixed coding cannot safely tell us whether
  // Content-Length measures the decoded bytes. Do not silently classify an
  // ambiguous identity response as compressed and skip its length check.
  if (!['identity', 'gzip', 'br', 'deflate'].includes(coding)) {
    cancelUnreadBody(response);
    throw new Error('Unsupported OSM content encoding');
  }
  const identityEncoded = coding === 'identity';
  const verifyIdentityLength = lengthHeader !== null && identityEncoded;
  // Fetch delivers decoded bytes, while Content-Length for gzip/br describes
  // compressed wire bytes. A valid compressed response can exceed the decoded
  // cap on the wire (compression adds framing overhead), so do not reject it
  // as if the header measured the decoded body. Still bound both the declared
  // encoded transport (2x) and the streamed decoded payload (500 KB).
  const declaredLimit = identityEncoded ? MAX_RESPONSE_BYTES : MAX_RESPONSE_BYTES * 2;
  if (!Number.isSafeInteger(declared) || declared > declaredLimit) {
    // The response body may still be streaming even though the declared size
    // already violates our limit. Cancel without awaiting: an uncooperative
    // upstream must not hold the shared request open while cancellation stalls.
    cancelUnreadBody(response);
    throw new Error('OSM response too large');
  }
  // Any HTTP 200 Overpass JSON snapshot requires a non-empty body. A declared
  // zero-byte identity *or* compressed response cannot contain verified map
  // data. Reject it before reading: even a stalled stream must not consume the
  // full 12-second deadline when its header already contradicts the payload.
  if (lengthHeader !== null && declared === 0) {
    cancelUnreadBody(response);
    throw new Error('OSM response declares an empty body');
  }
  if (!response.body) {
    // Covers non-streaming fetch mocks; production Node fetch supplies a stream.
    const raw = await response.text();
    // Non-streaming adapters can ignore AbortSignal while resolving text().
    // An expired attempt must never supply geometry to the snapshot cache.
    if (signal.aborted) throw new Error('OSM response aborted');
    const byteLength = new TextEncoder().encode(raw).byteLength;
    if (byteLength > MAX_RESPONSE_BYTES) throw new Error('OSM response too large');
    if (verifyIdentityLength && byteLength !== declared) {
      throw new Error('OSM response length mismatch');
    }
    return raw;
  }
  const reader = response.body.getReader();
  // A fetch may deliver headers and then stop sending data. Aborting fetch is
  // not guaranteed to cancel an already-exposed body reader (or a proxy mock).
  // Cancel the reader directly when the server-side deadline expires. Never
  // await cancellation: a broken stream may never acknowledge it.
  // A partially implemented fetch/stream bridge may throw synchronously
  // instead of returning a rejected promise from cancel(). An abort fired by
  // the deadline must never escape its event listener and crash the request.
  let cancelRequested = false;
  const cancelOnAbort = () => {
    if (cancelRequested) return;
    cancelRequested = true;
    try { void Promise.resolve(reader.cancel()).catch(() => {}); }
    catch { /* Best-effort cancellation: the independent deadline still settles. */ }
  };
  if (signal.aborted) cancelOnAbort();
  else signal.addEventListener('abort', cancelOnAbort, { once: true });
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const segments: string[] = [];
  let size = 0;
  let chunks = 0;
  let completed = false;
  try {
    while (true) {
      const { done, value } = await reader.read();
      // Cancellation can make a read finish normally. Never promote that
      // truncated stream into an apparently complete Overpass snapshot.
      if (signal.aborted) throw new Error('OSM response aborted');
      if (done) { completed = true; break; }
      // Count empty chunks too: the byte cap alone cannot stop a zero-byte
      // stream from spinning through unbounded already-resolved reads.
      if (++chunks > MAX_RESPONSE_STREAM_CHUNKS) {
        throw new Error('OSM response exceeded chunk limit');
      }
      size += value.byteLength;
      // On identity responses, the first byte beyond Content-Length already
      // proves truncation/overdelivery. Do not wait for EOF from an upstream
      // stream that could stall indefinitely after sending too many bytes.
      if (verifyIdentityLength && size > declared) {
        throw new Error('OSM response length mismatch');
      }
      if (size > MAX_RESPONSE_BYTES) throw new Error('OSM response too large');
      segments.push(decoder.decode(value, { stream: true }));
      // A long sequence of already-resolved reads can starve timers even
      // before reaching the absolute chunk cap. Give Node's event loop a
      // chance to run the deadline and other requests every 128 chunks.
      if (chunks % 128 === 0) {
        await new Promise<void>((resolve) => setImmediate(resolve));
        if (signal.aborted) throw new Error('OSM response aborted');
      }
    }
    if (verifyIdentityLength && size !== declared) {
      throw new Error('OSM response length mismatch');
    }
    segments.push(decoder.decode());
    return segments.join('');
  } finally {
    signal.removeEventListener('abort', cancelOnAbort);
    if (!completed && !signal.aborted) {
      // Cancellation is best-effort. A broken proxy/stream can accept a cancel
      // request but never settle its promise; waiting here turns an already
      // rejected oversized payload into a 12-second server timeout.
      cancelOnAbort();
    }
    try { reader.releaseLock(); }
    catch { /* A broken upstream reader must not mask the original parse failure. */ }
  }
}

async function readOsmFrom(
  endpoint: string, signal: AbortSignal, rememberCooldown: (ms: number) => void,
): Promise<Snapshot> {
  if (!isFixedOverpassInterpreter(endpoint)) {
    throw new Error('OSM interpreter is not on the fixed allowlist');
  }
  const response = await fetch(endpoint, {
    method: 'POST',
    signal,
    cache: 'no-store',
    // Do not follow redirects from the fixed public Overpass origin. A 3xx
    // pointing at a different host (including a private network) must fail
    // rather than turn this server-side fetch into an SSRF request.
    redirect: 'error',
    headers: {
      Accept: 'application/json',
      // Identify this service to the public Overpass instance per its usage policy.
      'User-Agent': OVERPASS_USER_AGENT,
    },
    body: new URLSearchParams({ data: query }),
  });
  // Fetch implementations may resolve headers after our deadline even when
  // they ignored AbortSignal. Release the unused body before opening a reader
  // or starting a fallback text read; the expired request cannot refresh cache.
  if (signal.aborted) {
    cancelUnreadBody(response);
    throw new Error('OSM response aborted');
  }
  // Establish response identity before accepting any provider headers. A
  // followed redirect or mismatched final URL cannot set the fixed origin's
  // retry policy, even if it provides valid-looking Retry-After metadata.
  // Synthetic Responses may omit URL metadata but still report redirects.
  if (response.redirected === true || (response.url && response.url !== endpoint)) {
    cancelUnreadBody(response);
    throw new OverpassRateLimitError(ERROR_COOLDOWN_MS);
  }
  // Keep a verified provider-requested pause even if the body never settles
  // and the independent deadline wins the race.
  const providerRetryAfter = response.headers.get('retry-after');
  if (providerRetryAfter !== null) {
    rememberCooldown(overpassRetryAfterMs(providerRetryAfter, Date.now(), response.headers.get('date')));
  }
  // Overpass returns one complete JSON document on HTTP 200. Fetch's ok flag
  // also accepts 206 Partial Content and other 2xx codes: a truncated or
  // intermediary-transformed reply must never become a 24-hour OSM snapshot.
  if (response.status !== 200) {
    // Fetch resolves as soon as headers arrive; error bodies may keep streaming
    // indefinitely (including 406/429/503 responses from a congested proxy).
    // We only need status/Retry-After. Release the unused body immediately,
    // without awaiting cancellation from an uncooperative upstream.
    cancelUnreadBody(response);
    // A malformed fixed query (400) or blocked/forbidden client (403/406)
    // cannot recover by hammering public Overpass every ten minutes.
    // Allow a full-day cooldown; do not treat these as transient congestion.
    if (response.status === 400 || response.status === 403 || response.status === 406) {
      throw new OverpassRateLimitError(MAX_RETRY_AFTER_MS);
    }
    // Public Overpass and intermediaries may request an extended cooldown for
    // partial replies, request timeouts and gateway/server failures as well as
    // ordinary 429 limits. All these responses are rejected without reading a
    // body, but their Retry-After must still protect the upstream service.
    if (response.status === 206 || response.status === 408 ||
        response.status === 429 || response.status >= 500) {
      throw new OverpassRateLimitError(overpassRetryAfterMs(
        response.headers.get('retry-after'), Date.now(), response.headers.get('date'),
      ));
    }
    throw new Error('OSM service unavailable');
  }
  // A 200 OK with Content-Range still advertises a byte-range representation.
  // A proxy must not promote a partial map export into a fresh campus snapshot,
  // even when the returned fragment happens to be syntactically valid JSON.
  if (response.headers.get('content-range') !== null) {
    cancelUnreadBody(response);
    // Even HTTP 200 is not a complete source when a proxy sends Content-Range.
    // Retain any upstream cooldown instead of retrying a partial response at 10m.
    throw new OverpassRateLimitError(overpassRetryAfterMs(
      response.headers.get('retry-after'), Date.now(), response.headers.get('date'),
    ));
  }
  // RFC 9112 §6.3: Transfer-Encoding and Content-Length cannot both frame
  // one HTTP response. A misconfigured intermediary can otherwise make a
  // complete-looking JSON fragment appear to be a verified 24-hour OSM map.
  // Reject the conflicting headers before reading even a stalled body.
  if (response.headers.get('transfer-encoding') !== null &&
      response.headers.get('content-length') !== null) {
    cancelUnreadBody(response);
    throw new OverpassRateLimitError(overpassRetryAfterMs(
      response.headers.get('retry-after'), Date.now(), response.headers.get('date'),
    ));
  }
  // A captive portal or reverse proxy may return HTTP 200 with an explicit
  // HTML/binary MIME while providing JSON-shaped data. Do not turn that into
  // a 24-hour audited building snapshot. Cancel a stalled body immediately.
  if (!isSupportedUtf8JsonMediaType(response.headers.get('content-type'))) {
    cancelUnreadBody(response);
    throw new OverpassRateLimitError(overpassRetryAfterMs(
      response.headers.get('retry-after'), Date.now(), response.headers.get('date'),
    ));
  }
  let raw: string;
  try {
    raw = await readBoundedResponse(response, signal);
  } catch (error) {
    // Overpass or an intermediary can return HTTP 200 with unusable framing
    // (empty/oversized/invalid stream) and still request a longer cooldown.
    // Reject the geometry as before, but respect that explicit retry window
    // rather than sending another request after our default ten minutes.
    const retryAfter = response.headers.get('retry-after');
    if (!signal.aborted && retryAfter !== null) {
      throw new OverpassRateLimitError(overpassRetryAfterMs(
        retryAfter, Date.now(), response.headers.get('date'),
      ));
    }
    throw error;
  }
  let payload: unknown;
  try {
    payload = JSON.parse(raw) as unknown;
  } catch {
    // Some overloaded public proxies return an incomplete HTTP 200 body
    // with Retry-After. Never cache truncated JSON or shorten their pause.
    const retryAfter = response.headers.get('retry-after');
    if (retryAfter !== null) {
      throw new OverpassRateLimitError(overpassRetryAfterMs(retryAfter, Date.now(), response.headers.get('date')));
    }
    throw new Error('Invalid Overpass JSON');
  }
  // Check a partial-result remark before replication metadata, since an
  // incomplete OSM response may also have an incomplete osm3s header.
  if (payload && typeof payload === 'object' && !Array.isArray(payload) && 'remark' in payload) {
    throw new OverpassRateLimitError(overpassRetryAfterMs(
      response.headers.get('retry-after'), Date.now(), response.headers.get('date'),
    ));
  }
  const now = Date.now();
  let osmBaseAt: string | null;
  let buildings: ProvidenceFootprint[];
  try {
    osmBaseAt = verifyOverpassReplicationTime(payload, now, cache?.osmBaseAt ?? null);
    // A way's edit timestamp cannot be newer than the Overpass replication
    // snapshot that contains it. Preserve checked geometry, but drop any
    // contradictory revision label rather than advertising false provenance.
    // Legacy replies without osm3s are bounded by their HTTP fetch time.
    buildings = stripOsmRevisionsAfter(
      parseProvidenceOsmFootprints(payload),
      osmBaseAt ? Date.parse(osmBaseAt) : now,
    );
  } catch (error) {
    // Even syntactically valid JSON can carry invalid replication metadata or
    // unusable geometry. Never cache that snapshot; also do not ignore an
    // explicit upstream Retry-After and retry a known-bad source after 10m.
    const retryAfter = response.headers.get('retry-after');
    if (retryAfter !== null) {
      throw new OverpassRateLimitError(overpassRetryAfterMs(
        retryAfter, Date.now(), response.headers.get('date'),
      ));
    }
    throw error;
  }
  if (!buildings.length) {
    // A valid JSON object can still contain no verified outlines during an
    // upstream partial/outage response. Never cache it as a fresh map. If the
    // origin explicitly asks us to pause, do not retry after only ten minutes.
    const retryAfter = response.headers.get('retry-after');
    if (retryAfter !== null) {
      throw new OverpassRateLimitError(overpassRetryAfterMs(
        retryAfter, Date.now(), response.headers.get('date'),
      ));
    }
    throw new Error('No verified building outlines in response');
  }
  // The 48-hour replication-age check must remain true for the *entire* time
  // this snapshot is presented as fresh, not only when Overpass was fetched.
  // Otherwise a 47-hour-old OSM database could be marked fresh for another
  // 24 hours. Older Overpass replies without metadata keep the normal TTL.
  const replicationDeadline = osmBaseAt === null
    ? Number.POSITIVE_INFINITY : Date.parse(osmBaseAt) + MAX_OVERPASS_REPLICATION_LAG_MS;
  const validUntil = Math.min(now + REFRESH_MS, replicationDeadline);
  if (validUntil <= now) throw new Error('Overpass replication expired while reading');
  return {
    buildings, fetchedAt: new Date(now).toISOString(), osmBaseAt,
    validUntil,
    // Successful geometry can still carry an operator-requested pause. The
    // replication deadline may be earlier than that pause; do not extend
    // freshness or contact Overpass again until the cooldown has elapsed.
    retryUntil: response.headers.get('retry-after') === null ? 0 : now + overpassRetryAfterMs(
      response.headers.get('retry-after'), now, response.headers.get('date'),
    ),
    // The fallback cannot be younger than the underlying OSM database state.
    // A 47-hour replication lag must not silently extend seven-day retention.
    discardAfter: Math.min(now + MAX_SNAPSHOT_AGE_MS,
      osmBaseAt === null ? Number.POSITIVE_INFINITY : Date.parse(osmBaseAt) + MAX_SNAPSHOT_AGE_MS),
  };
}

async function readOsm(
  signal: AbortSignal, startedAt: number, rememberCooldown: (ms: number) => void,
): Promise<Snapshot> {
  const interpreters = overpassInterpretersForFetch();
  let lastError: unknown = new Error('OSM service unavailable');
  for (let index = 0; index < interpreters.length; index += 1) {
    const endpoint = interpreters[index];
    if (signal.aborted) break;
    const now = Date.now();
    // A cooling interpreter must be skipped without consuming the 12s budget.
    if ((endpointRetryUntil.get(endpoint) ?? 0) > now) continue;
    const remaining = OVERPASS_REQUEST_DEADLINE_MS - (now - startedAt);
    if (remaining <= 0) break;
    // Four mirrors at four seconds each cannot fit a twelve-second deadline.
    // Reserve a fair share for every remaining ready origin, while keeping
    // the existing per-origin cap. Fast failures leave their unused time for
    // later mirrors; cooling origins do not consume a share.
    const readyCount = interpreters.slice(index).filter(
      (candidate) => (endpointRetryUntil.get(candidate) ?? 0) <= now,
    ).length;
    const attemptMs = Math.min(
      interpreters.length > 1 ? OVERPASS_ATTEMPT_DEADLINE_MS : OVERPASS_REQUEST_DEADLINE_MS,
      Math.max(1, Math.floor(remaining / readyCount)),
    );
    // Use the same timer for the independent race and its abort signal.
    // Separate native timeout and race timers can settle out of order,
    // leaving a timed-out mirror able to read late headers or set cooldowns.
    const attemptController = interpreters.length > 1 ? new AbortController() : null;
    const attempt = attemptController
      ? AbortSignal.any([signal, attemptController.signal])
      : signal;
    let attemptTimeout: ReturnType<typeof setTimeout> | undefined;
    const recordCooldown = (ms: number) => {
      if (attempt.aborted) return;
      setEndpointCooldown(endpoint, ms);
      rememberCooldown(ms);
    };
    try {
      const work = readOsmFrom(endpoint, attempt, recordCooldown);
      // A hanging origin that ignores AbortSignal must not spend the whole
      // 12s budget when other interpreters can still be tried.
      const snapshot = interpreters.length > 1
        ? await Promise.race([
          work,
          new Promise<never>((_, reject) => {
            attemptTimeout = setTimeout(() => {
              try { attemptController?.abort(); }
              finally { reject(new Error('OSM attempt deadline exceeded')); }
            }, attemptMs);
          }),
        ])
        : await work;
      return snapshot;
    } catch (error) {
      // Work that settles after the shared deadline cannot change cooldowns
      // belonging to a newer request. A per-mirror timeout still cools only
      // that mirror while the shared signal remains active.
      if (signal.aborted) throw error;
      lastError = error;
      const recordedUntil = endpointRetryUntil.get(endpoint) ?? 0;
      if (recordedUntil <= Date.now()) {
        setEndpointCooldown(
          endpoint,
          error instanceof OverpassRateLimitError ? error.cooldownMs : ERROR_COOLDOWN_MS,
        );
      } else if (error instanceof OverpassRateLimitError) {
        setEndpointCooldown(endpoint, error.cooldownMs);
      }
    } finally {
      if (attemptTimeout !== undefined) clearTimeout(attemptTimeout);
    }
  }
  const shared = shortestAssignedCooldown();
  if (shared > 0) {
    rememberCooldown(shared);
    throw new OverpassRateLimitError(shared);
  }
  throw lastError instanceof OverpassRateLimitError
    ? new Error('OSM service unavailable')
    : lastError;
}

/** A stalled fetch OR response body must never hold the shared pending promise
 * indefinitely. Aborting releases cooperative clients; the independent deadline
 * settles this request even if the upstream ignores AbortSignal.
 * readOsm only returns a Snapshot and cannot mutate the live cache after timeout.
 */
async function readOsmWithDeadline(): Promise<Snapshot> {
  const controller = new AbortController();
  const startedAt = Date.now();
  let timeout: ReturnType<typeof setTimeout> | undefined;
  let providerCooldownMs: number | null = null;
  const deadline = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => {
      try { controller.abort(); } catch { /* Cancellation may throw; the deadline still settles. */ }
      try {
        const shared = shortestAssignedCooldown();
        // A long Retry-After from one mirror must not become a global
        // outage when another mirror reaches the shared deadline without
        // a provider pause. Keep each endpoint's own cooldown intact, but
        // permit a new bounded refresh after the default failure window.
        reject(providerCooldownMs === null && shared <= 0 ? new Error('OSM request deadline exceeded')
          : new OverpassRateLimitError(providerCooldownMs === null ? shared
            : Math.min(providerCooldownMs, shared > 0 ? shared : ERROR_COOLDOWN_MS)));
      } catch {
        reject(new Error('OSM request deadline exceeded'));
      }
    }, OVERPASS_REQUEST_DEADLINE_MS);
  });
  try {
    return await Promise.race([readOsm(controller.signal, startedAt, (ms) => {
      if (!controller.signal.aborted) {
        providerCooldownMs = providerCooldownMs === null ? ms : Math.min(providerCooldownMs, ms);
      }
    }), deadline]);
  } finally {
    if (timeout !== undefined) clearTimeout(timeout);
  }
}

function recordRefreshFailure(error: unknown): void {
  const failureAt = Date.now();
  if (error instanceof OverpassRateLimitError) {
    unavailableUntil = failureAt + error.cooldownMs;
  } else {
    const assigned = shortestAssignedCooldown(failureAt);
    if (assigned > 0) {
      unavailableUntil = failureAt + assigned;
    } else {
      const interpreters = overpassInterpretersForFetch();
      const ready = interpreters.filter(
        (endpoint) => (endpointRetryUntil.get(endpoint) ?? 0) <= failureAt,
      );
      // Leave the shared lock unset when another interpreter can still be
      // tried; otherwise keep the default pause after a hanging origin.
      unavailableUntil = ready.length > 0 && ready.length < interpreters.length
        ? 0
        : failureAt + ERROR_COOLDOWN_MS;
    }
  }
  // Preserve the global failure pause alongside still-usable last-good
  // geometry. Do not update fetchedAt/osmBaseAt or resurrect expired
  // outlines. A process restart must not immediately retry a failed refresh.
  if (cache && cache.discardAfter > failureAt && unavailableUntil > cache.retryUntil &&
      reviveRetryUntil(unavailableUntil, Date.parse(cache.fetchedAt), failureAt, failureAt) > 0) {
    cache.retryUntil = unavailableUntil;
    persistLastGood(cache, failureAt);
  } else if ((!cache || cache.discardAfter <= failureAt) &&
      reviveRetryUntil(unavailableUntil, failureAt, failureAt, failureAt) > 0) {
    // Do not persist or expose missing/expired geometry merely to retain
    // the pause. A subsequent successful response replaces this record.
    persistState({ kind: 'overpass-cooldown', retryObservedAt: failureAt, retryUntil: unavailableUntil });
  }
}

export async function GET() {
  const now = Date.now();
  if (cache && cache.validUntil > now) {
    return NextResponse.json({
      schoolId: 'pu', source: 'OpenStreetMap', fetchedAt: cache.fetchedAt, osmBaseAt: cache.osmBaseAt,
      stale: false, buildings: cache.buildings,
    }, { headers: { 'Cache-Control': freshCacheControl(cache.validUntil) } });
  }
  // Retry-After may arrive with HTTP 200 before its geometry body finishes.
  // An existing bounded refresh must be shared even if that header puts every
  // interpreter into cooldown; only new upstream work is blocked by the pause.
  if (!pending && (unavailableUntil > now || sharedCooldownMs(now) > 0)) {
    if (!cache) return NextResponse.json({ error: 'Building outlines temporarily unavailable' }, {
      status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': retryAfterSeconds() },
    });
  } else {
    if (!pending) {
      // The shared refresh owns both success and failure state. A burst of
      // waiting callers must not renew Retry-After or persist the same outage.
      pending = readOsmWithDeadline().then((snapshot) => {
        cache = snapshot;
        persistLastGood(snapshot);
        unavailableUntil = snapshot.retryUntil;
      }, recordRefreshFailure).finally(() => { pending = null; });
    }
    await pending;
  }
  // Stale is an outage fallback, not an unlimited-lived source of campus geometry.
  // Expired geometry must fall back to the existing POI/map experience instead.
  if (!cache || cache.discardAfter <= Date.now()) return NextResponse.json({
    error: 'Building outlines temporarily unavailable',
  }, {
    status: 503, headers: { 'Cache-Control': 'no-store', 'Retry-After': retryAfterSeconds() },
  });
  return NextResponse.json({
    schoolId: 'pu', source: 'OpenStreetMap', fetchedAt: cache.fetchedAt, osmBaseAt: cache.osmBaseAt,
    stale: cache.validUntil <= Date.now(), buildings: cache.buildings,
  }, {
    // 有舊快照時保留舊輪廓並明示來源日期，不把快取說成最新。
    headers: {
      'Cache-Control': cache.validUntil <= Date.now()
        ? 'private, no-store' : freshCacheControl(cache.validUntil),
      // A valid dated fallback is still served with HTTP 200. Advertise the
      // current upstream cooldown so the client does not hammer a stale origin.
      ...(cache.validUntil <= Date.now() && unavailableUntil > Date.now()
        ? { 'Retry-After': retryAfterSeconds() } : {}),
    },
  });
}
