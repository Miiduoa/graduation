import { routeToCampusEntrance } from './campusWalkingEntrance';
import { campusWalkingSnapshotDeadline } from './campusWalkingGraph';

type EntranceArgs = Parameters<typeof routeToCampusEntrance>;
type Place = EntranceArgs[4];
type ReadyEntrance = Extract<ReturnType<typeof routeToCampusEntrance>, { status: 'ready' }>;

export type CampusWalkingPairResult =
  | { status: 'unverified-origin' | 'unverified-destination' | 'route-unavailable' }
  | { status: 'ready'; route: ReadyEntrance['route']; origin: ReadyEntrance['destination'];
      destination: ReadyEntrance['destination']; originEvidenceUrl: string; destinationEvidenceUrl: string;
      /** Exclusive deadline for rendering; caller must also revalidate on context change. */
      validUntilMs: number };

/** Plan an outdoor entrance-to-entrance route for two selected places.
 * All catalogues, OSM candidates and bounds must be from trusted school data.
 * No centroid/GPS snapping, straight-line fallback or indoor arrival claim.
 * Recompute on catalogue, school, endpoint or time changes; do not resume a
 * cached ready result without re-running this function with current inputs.
 */
export function routeBetweenCampusEntrances(
  candidates: EntranceArgs[0], schoolId: EntranceArgs[1], bounds: EntranceArgs[2],
  origin: Place, destination: Place, reviews: EntranceArgs[5],
  audits: EntranceArgs[6], now: EntranceArgs[7],
): CampusWalkingPairResult {
  if (!origin || typeof origin.id !== 'string' || !origin.id ||
      !Array.isArray(reviews) || reviews.length > 2000) return { status: 'unverified-origin' };
  if (!destination || typeof destination.id !== 'string' || !destination.id) {
    return { status: 'unverified-destination' };
  }
  if (origin.id === destination.id) return { status: 'route-unavailable' };

  // The existing entrance validator rejects duplicate and malformed reviews,
  // stale revisions and wrong schools. Do not infer an origin from a POI's lat/lng.
  const matching = reviews.filter(entry => entry?.schoolId === schoolId && entry.destination?.id === origin.id);
  if (matching.length !== 1) return { status: 'unverified-origin' };
  const originNodeId = matching[0].entrance?.id;
  if (!Number.isSafeInteger(originNodeId) || originNodeId <= 0) return { status: 'unverified-origin' };
  const verifiedOrigin = routeToCampusEntrance(candidates, schoolId, bounds, originNodeId, origin, reviews, audits, now);
  if (verifiedOrigin.status !== 'ready') return { status: verifiedOrigin.status === 'unverified-entrance'
    ? 'unverified-origin' : 'route-unavailable' };

  const verifiedDestination = routeToCampusEntrance(candidates, schoolId, bounds, originNodeId, destination, reviews, audits, now);
  if (verifiedDestination.status !== 'ready') return { status: verifiedDestination.status === 'unverified-entrance'
    ? 'unverified-destination' : 'route-unavailable' };
  // Shared doorway does not establish a walking connection between indoor rooms.
  if (verifiedDestination.route.nodes.length < 2 || verifiedDestination.route.distanceMeters <= 0) {
    return { status: 'route-unavailable' };
  }
  const reviewExpiresAtMs = Math.min(verifiedOrigin.route.reviewExpiresAtMs,
    verifiedDestination.route.reviewExpiresAtMs);
  const validUntilMs = Math.min(reviewExpiresAtMs,
    campusWalkingSnapshotDeadline(verifiedDestination.route.osmBaseAt));
  if (!Number.isFinite(validUntilMs) || now >= validUntilMs) return { status: 'route-unavailable' };
  return {
    status: 'ready', validUntilMs,
    route: { ...verifiedDestination.route, reviewExpiresAtMs },
    origin: verifiedOrigin.destination, destination: verifiedDestination.destination,
    originEvidenceUrl: verifiedOrigin.entranceEvidenceUrl,
    destinationEvidenceUrl: verifiedDestination.entranceEvidenceUrl,
  };
}

/** Replan before resuming an outdoor route. Matching OSM timestamps alone do
 * not prove that the entrance catalogue and segment reviews are still valid.
 * Only use a true result with the same trusted, school-scoped input context.
 */
export function isCampusWalkingPairCurrent(
  previous: CampusWalkingPairResult | null | undefined,
  ...args: Parameters<typeof routeBetweenCampusEntrances>
): boolean {
  if (!previous || previous.status !== 'ready') return false;
  const next = routeBetweenCampusEntrances(...args);
  if (next.status !== 'ready' || previous.validUntilMs !== next.validUntilMs ||
      previous.validUntilMs <= args[7]) return false;
  const samePlace = (a: Place, b: Place) => !!a &&
    a.id === b.id && a.name === b.name && a.category === b.category &&
    a.lat === b.lat && a.lng === b.lng && a.building === b.building && a.floor === b.floor;
  const a = previous.route;
  const b = next.route;
  return !!a && a.schoolId === b.schoolId && a.osmBaseAt === b.osmBaseAt &&
    a.reviewExpiresAtMs === b.reviewExpiresAtMs && a.reviewExpiresAtMs > args[7] &&
    a.distanceMeters === b.distanceMeters && a.attribution === b.attribution &&
    samePlace(previous.origin, next.origin) && samePlace(previous.destination, next.destination) &&
    previous.originEvidenceUrl === next.originEvidenceUrl &&
    previous.destinationEvidenceUrl === next.destinationEvidenceUrl &&
    Array.isArray(a.nodes) && a.nodes.length === b.nodes.length &&
    b.nodes.every((node, i) => {
      const old = a.nodes[i];
      return !!old && old.id === node.id && old.lat === node.lat && old.lng === node.lng;
    }) && Array.isArray(a.osmWayIds) && a.osmWayIds.length === b.osmWayIds.length &&
    b.osmWayIds.every((id, i) => a.osmWayIds[i] === id);
}
