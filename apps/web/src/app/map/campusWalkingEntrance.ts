import type { MapLocation } from './mapService';
import { applyCampusWalkingSegmentAudits, type CampusWalkingSegmentAudit } from './campusWalkingAudit';
import { findCampusWalkingRoute, isCampusWalkingRouteCurrent, type CampusWalkingBounds, type CampusWalkingRoute, type WalkingNode } from './campusWalkingGraph';
import type { CampusWalkingOsmCandidates } from './campusWalkingOsm';

type Destination = Pick<MapLocation, 'id' | 'name' | 'category' | 'lat' | 'lng' | 'building' | 'floor'>;

export type CampusEntranceReview = {
  schoolId: string;
  destination: Destination;
  entrance: WalkingNode & { version: number };
  reviewedAt: string;
  validUntil: string;
  evidenceUrl: string;
};

type EntranceRouteResult =
  | { status: 'unverified-entrance' | 'route-unavailable' }
  | { status: 'ready'; route: CampusWalkingRoute; entranceEvidenceUrl: string; destination: Readonly<Destination> };

// Cached source/context can be absent or malformed during recovery.
function isRecord(value: unknown): boolean {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function sameDestination(a: Destination, b: Destination): boolean {
  return a.id === b.id && a.name === b.name && a.category === b.category &&
    a.lat === b.lat && a.lng === b.lng && a.building === b.building && a.floor === b.floor;
}

/** Revalidate a previously planned route against the current trusted catalogue
 * and OSM data before display or resume. A matching snapshot timestamp alone
 * cannot detect withdrawn entrance or segment reviews. Call at context changes
 * rather than on every animation frame. If false, discard the old route and replan.
 */
export function isCampusEntranceRouteCurrent(
  result: EntranceRouteResult,
  ...args: Parameters<typeof routeToCampusEntrance>
): boolean {
  const [candidates, schoolId, , originNodeId, destination, , , now] = args;
  // Cached handoff data may be incomplete after serialization or migration.
  // Validate the route shape before dereferencing its nodes and destination.
  if (!isRecord(candidates) || !isRecord(destination) || !result || result.status !== 'ready' ||
      !isCampusWalkingRouteCurrent(result.route, schoolId, now) ||
      !isRecord(result.destination) ||
      result.route.nodes[0]?.id !== originNodeId ||
      result.route.osmBaseAt !== candidates.osmBaseAt ||
      !sameDestination(result.destination, destination)) return false;

  const refreshed = routeToCampusEntrance(...args);
  if (refreshed.status !== 'ready') return false;
  const previous = result.route;
  const next = refreshed.route;
  return result.entranceEvidenceUrl === refreshed.entranceEvidenceUrl &&
    previous.reviewExpiresAtMs === next.reviewExpiresAtMs &&
    previous.distanceMeters === next.distanceMeters &&
    previous.attribution === next.attribution &&
    previous.nodes.length === next.nodes.length &&
    previous.nodes.every((node, index) => {
      const current = next.nodes[index];
      return node.id === current.id && node.lat === current.lat && node.lng === current.lng;
    }) &&
    previous.osmWayIds.length === next.osmWayIds.length &&
    previous.osmWayIds.every((id, index) => id === next.osmWayIds[index]);
}

const MAX_REVIEW_MS = 30 * 86400000;
function utcMillis(value: string): number {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(value)) return NaN;
  const ms = Date.parse(value);
  return Number.isFinite(ms) && new Date(ms).toISOString().replace('.000Z', 'Z') === value ? ms : NaN;
}
function validEvidence(value: string): boolean {
  if (typeof value !== 'string' || value.length > 2048 || !value.startsWith('https://')) return false;
  try {
    const url = new URL(value);
    return !!url.hostname && !url.username && !url.password;
  } catch { return false; }
}

/**
 * Resolve a map destination to an independently reviewed entrance on an audited
 * outdoor network. The catalogue, bounds and exact origin node must come from
 * trusted campus data; do not derive them from a GPS snap or user-submitted audit.
 * A ready result means a route to the entrance only, never to an indoor room.
 */
export function routeToCampusEntrance(
  candidates: CampusWalkingOsmCandidates,
  schoolId: string,
  bounds: CampusWalkingBounds,
  originNodeId: number,
  destination: Destination,
  entranceReviews: readonly CampusEntranceReview[],
  segmentAudits: readonly CampusWalkingSegmentAudit[],
  now: number,
): EntranceRouteResult {
  // A reviewed entrance does not establish a destination outside the trusted
  // campus extent. Validate the marker as well as the solver's network nodes.
  if (!schoolId || !isRecord(candidates) || !isRecord(candidates.graph) ||
      !isRecord(destination) || !isRecord(bounds) ||
      candidates.graph.schoolId !== schoolId || !Number.isFinite(now) ||
      typeof destination.id !== 'string' || !destination.id || destination.id.trim() !== destination.id ||
      typeof destination.name !== 'string' || !destination.name.trim() ||
      typeof destination.category !== 'string' || !destination.category.trim() ||
      (destination.building !== undefined && typeof destination.building !== 'string') ||
      (destination.floor !== undefined && typeof destination.floor !== 'string') ||
      !Number.isFinite(destination.lat) || !Number.isFinite(destination.lng) ||
      // Match the map and walking-node missing-coordinate rule. A reviewed
      // entrance cannot legitimize an unset marker, even inside trusted bounds.
      (destination.lat === 0 && destination.lng === 0) ||
      ![bounds.south, bounds.north, bounds.west, bounds.east].every(Number.isFinite) ||
      bounds.south < -90 || bounds.north > 90 || bounds.west < -180 || bounds.east > 180 ||
      bounds.south >= bounds.north || bounds.west >= bounds.east ||
      destination.lat < bounds.south || destination.lat > bounds.north ||
      destination.lng < bounds.west || destination.lng > bounds.east ||
      !Array.isArray(entranceReviews) || entranceReviews.length > 2000 ||
      !Array.isArray(candidates.nodes) || candidates.nodes.length > 2000) {
    return { status: 'unverified-entrance' };
  }
  // Validate every candidate node before find() can visit malformed or sparse rows.
  // A partial cache cannot establish a trustworthy entrance identity.
  for (const node of candidates.nodes) {
    if (!isRecord(node)) return { status: 'unverified-entrance' };
  }
  // A malformed catalogue row must not throw or silently hide a competing
  // review. A clearly foreign-school row cannot affect this school's route.
  let review: CampusEntranceReview | undefined;
  for (const entry of entranceReviews) {
    if (!entry || typeof entry !== 'object' ||
        typeof entry.schoolId !== 'string' || !entry.schoolId ||
        entry.schoolId.trim() !== entry.schoolId) return { status: 'unverified-entrance' };
    if (entry.schoolId !== schoolId) continue;
    if (!entry.destination || typeof entry.destination !== 'object' ||
        typeof entry.destination.id !== 'string' || !entry.destination.id ||
        entry.destination.id.trim() !== entry.destination.id) return { status: 'unverified-entrance' };
    if (entry.destination.id !== destination.id) continue;
    if (review) return { status: 'unverified-entrance' };
    review = entry;
  }
  if (!review || !review.entrance || typeof review.entrance !== 'object') {
    return { status: 'unverified-entrance' };
  }
  const place = review.destination;
  if (!sameDestination(place, destination)) {
    return { status: 'unverified-entrance' };
  }
  const reviewed = utcMillis(review.reviewedAt);
  const expiry = utcMillis(review.validUntil);
  const base = utcMillis(candidates.osmBaseAt);
  const entrance = review.entrance;
  const source = candidates.nodes.find(node => node.id === entrance.id);
  const edited = source ? utcMillis(source.editedAt) : NaN;
  if (!source || !Number.isSafeInteger(entrance.id) || entrance.id <= 0 ||
      !Number.isSafeInteger(entrance.version) || entrance.version <= 0 ||
      source.version !== entrance.version || source.lat !== entrance.lat || source.lng !== entrance.lng ||
      ![reviewed, expiry, base, edited].every(Number.isFinite) || edited > base ||
      reviewed < edited || reviewed > now || expiry <= now || expiry - reviewed > MAX_REVIEW_MS ||
      !validEvidence(review.evidenceUrl)) {
    return { status: 'unverified-entrance' };
  }
  // Require an explicit entrance tag; do not reinterpret exits, service doors
  // or an ordinary path node as a verified public building entrance.
  if (!['yes', 'main', 'secondary'].includes(source.tags?.entrance ?? '')) {
    return { status: 'unverified-entrance' };
  }
  const graph = applyCampusWalkingSegmentAudits(candidates, schoolId, segmentAudits, now);
  const route = graph && findCampusWalkingRoute(graph, schoolId, bounds, originNodeId, entrance.id, now);
  if (!route) return { status: 'route-unavailable' };
  return {
    status: 'ready',
    route: { ...route, reviewExpiresAtMs: Math.min(route.reviewExpiresAtMs, expiry) },
    entranceEvidenceUrl: review.evidenceUrl,
    destination: { id: destination.id, name: destination.name, category: destination.category,
      lat: destination.lat, lng: destination.lng, building: destination.building, floor: destination.floor },
  };
}
