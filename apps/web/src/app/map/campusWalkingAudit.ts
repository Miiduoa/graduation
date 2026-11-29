import type { CampusWalkingGraph, WalkingEdge, WalkingNode } from './campusWalkingGraph';
import { excludesWalkingWay, hasWalkingRestriction, validWalkingSourceTags, type CampusWalkingOsmCandidates } from './campusWalkingOsm';

type ReviewedNode = WalkingNode & { version: number };
export type CampusWalkingSegmentAudit = {
  schoolId: string;
  osmWayId: number;
  wayVersion: number;
  // Ordered exactly as the adjacent OSM way nodes; direction is relative to it.
  from: ReviewedNode;
  to: ReviewedNode;
  direction: WalkingEdge['direction'];
  reviewedAt: string;
  validUntil: string;
  evidenceUrl: string;
};

const DAY_MS = 24 * 60 * 60 * 1000;
// Conservative product policy, not a claim about actual campus access hours.
const MAX_AUDIT_AGE_MS = 30 * DAY_MS;
function utcMillis(s: string): number {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(s)) return NaN;
  const t = Date.parse(s);
  return Number.isFinite(t) && new Date(t).toISOString().replace('.000Z', 'Z') === s ? t : NaN;
}
function evidenceLink(s: string): boolean {
  if (typeof s !== 'string' || s.length > 2048 || !/^https:\/\//.test(s)) return false;
  try {
    const url = new URL(s);
    return !!url.hostname && !url.username && !url.password;
  } catch { return false; }
}
const key = (way: number, from: number, to: number) => [way, from, to].join(':');
const unorderedKey = (way: number, from: number, to: number) => key(way, Math.min(from, to), Math.max(from, to));
const validRevision = (version: number) => Number.isSafeInteger(version) && version > 0;
function matchesNode(review: ReviewedNode, node: ReviewedNode | undefined): boolean {
  return !!node && validRevision(node.version) && review.id === node.id && review.version === node.version &&
    review.lat === node.lat && review.lng === node.lng;
}

// An audit may narrow mapped pedestrian access, never contradict it.
// Generic one-way tags on paths/steps are ambiguous without a foot-specific tag.
// https://wiki.openstreetmap.org/wiki/Key:oneway
function permitsAuditedDirection(
  tags: Record<string, string>, direction: WalkingEdge['direction'],
): boolean {
  if (Object.keys(tags).some(k => /^(?:foot|access|oneway)(?::[^:]+)*:conditional$/.test(k))) return false;
  let forward = true;
  let reverse = true;
  const oneway = tags['oneway:foot'];
  if (oneway === 'yes' || oneway === '1' || oneway === 'true') reverse = false;
  else if (oneway === '-1') forward = false;
  else if (oneway !== undefined && !['no', '0', 'false'].includes(oneway)) return false;
  else if (oneway === undefined &&
      ['footway', 'path', 'steps', 'pedestrian'].includes(tags.highway) &&
      tags.oneway !== undefined && !['no', '0', 'false'].includes(tags.oneway)) return false;
  const explicitlyOpen = ['yes', 'designated', 'permissive'];
  for (const prefix of ['foot', 'access']) {
    const f = tags[prefix + ':forward'];
    const r = tags[prefix + ':backward'];
    if (f !== undefined && !explicitlyOpen.includes(f)) forward = false;
    if (r !== undefined && !explicitlyOpen.includes(r)) reverse = false;
  }
  return (direction === 'reverse' || forward) && (direction === 'forward' || reverse);
}

/** Internal bridge from parsed OSM discovery to the route solver.
 * Audits must be supplied by a trusted, separately reviewed server-side
 * catalogue; this checks identity/freshness, not the truth of an evidence URL.
 * Never accept audits from URL params, client forms, or an untrusted payload.
 * Missing, stale, contradictory or restricted segments stay non-routable.
 * No actual entrance, campus access or wheelchair guarantee is inferred.
 */
export function applyCampusWalkingSegmentAudits(
  candidates: CampusWalkingOsmCandidates,
  schoolId: string,
  audits: readonly CampusWalkingSegmentAudit[],
  now: number,
): CampusWalkingGraph | null {
  // Serialized discovery candidates can outlive a schema revision. Reject
  // malformed collections before dereferencing or iterating them, including
  // sparse arrays (Array.some/map would silently skip their holes).
  if (!candidates || typeof candidates !== 'object' || Array.isArray(candidates) ||
      !candidates.graph || typeof candidates.graph !== 'object' || Array.isArray(candidates.graph) ||
      !Array.isArray(candidates.nodes) || !Array.isArray(candidates.ways) ||
      !Array.isArray(candidates.graph.nodes) || !Array.isArray(candidates.graph.edges)) return null;
  const base = utcMillis(candidates.osmBaseAt);
  if (!schoolId || candidates.graph.schoolId !== schoolId ||
      candidates.attribution !== 'https://www.openstreetmap.org/copyright' ||
      candidates.graph.osmBaseAt !== candidates.osmBaseAt || !Number.isFinite(now) ||
      !Number.isFinite(base) || base > now + 5 * 60 * 1000 || now - base > 2 * DAY_MS ||
      candidates.graph.nodes.length > 2000 || candidates.graph.edges.length > 4000 ||
      candidates.nodes.length > 2000 || candidates.ways.length > 4000 ||
      !Array.isArray(audits) || audits.length > 4000) return null;
  for (const rows of [candidates.nodes, candidates.ways, candidates.graph.nodes, candidates.graph.edges]) {
    for (const row of rows) {
      if (!row || typeof row !== 'object' || Array.isArray(row)) return null;
    }
  }
  // A malformed edge enum would otherwise be hidden by a successful audit
  // and could invalidate unrelated routes when it reaches the solver.
  if (candidates.graph.edges.some(edge =>
    !['unknown', 'restricted', 'reviewed-open'].includes(edge.access) ||
    !['both', 'forward', 'reverse'].includes(edge.direction))) return null;
  // A serialized candidate may have bypassed discovery's tag validation.
  // Reject the snapshot rather than interpreting missing or malformed tags as open.
  if (candidates.nodes.some(n => !validWalkingSourceTags(n.tags)) ||
      candidates.ways.some(w => !validWalkingSourceTags(w.tags))) return null;
  // A cache can contain matching but invalid source/graph coordinates. Reject
  // these before producing an audited graph the route solver cannot consume.
  if (candidates.nodes.some(n => !validRevision(n.id) ||
      !Number.isFinite(n.lat) || Math.abs(n.lat) > 90 ||
      !Number.isFinite(n.lng) || Math.abs(n.lng) > 180 ||
      (n.lat === 0 && n.lng === 0)) ||
      candidates.ways.some(w => !validRevision(w.id))) return null;
  const nodes = new Map(candidates.nodes.map(n => [n.id, n]));
  const ways = new Map(candidates.ways.map(w => [w.id, w]));
  if (nodes.size !== candidates.nodes.length || ways.size !== candidates.ways.length) return null;
  // The solver consumes graph.nodes, whereas the audit checks source revisions.
  // Reject drift between these representations rather than routing over coordinates
  // which have never been reviewed (including duplicated or missing identities).
  if (candidates.graph.nodes.length !== nodes.size) return null;
  const graphNodeIds = new Set<number>();
  for (const node of candidates.graph.nodes) {
    const source = nodes.get(node.id);
    if (!source || graphNodeIds.has(node.id) ||
        node.lat !== source.lat || node.lng !== source.lng) return null;
    graphNodeIds.add(node.id);
  }
  // Reapply the parser's retained-segment budget at the cache/audit boundary.
  // Index ordered adjacency once, rather than scanning the whole way per audit.
  let segmentCount = 0;
  for (const way of ways.values()) {
    if (!Array.isArray(way.nodes) || way.nodes.length < 2) return null;
    segmentCount += way.nodes.length - 1;
    if (segmentCount > 4000) return null;
    // Retained member IDs may be outside the campus, but must still be real
    // positive integer OSM identities. for-of also rejects sparse cache arrays.
    for (const id of way.nodes) {
      if (!Number.isSafeInteger(id) || id <= 0) return null;
    }
  }
  const adjacentSegments = new Set<string>();
  const undirectedSegments = new Set<string>();
  for (const way of ways.values()) {
    if (excludesWalkingWay(way.tags)) continue;
    for (let i = 1; i < way.nodes.length; i += 1) {
      const a = nodes.get(way.nodes[i - 1]);
      const b = nodes.get(way.nodes[i]);
      if (!a || !b) continue;
      // Match discovery's topology invariant even when candidates came from cache.
      const unordered = key(way.id, Math.min(a.id, b.id), Math.max(a.id, b.id));
      if (a.id === b.id || undirectedSegments.has(unordered) ||
          (a.lat === b.lat && a.lng === b.lng)) return null;
      undirectedSegments.add(unordered);
      adjacentSegments.add(key(way.id, a.id, b.id));
    }
  }
  const reviews = new Map<string, CampusWalkingSegmentAudit>();
  // Require one audit per physical way segment, even if a conflicting record
  // reverses its endpoints. The ordered key still governs actual promotion.
  const seenReviews = new Set<string>();
  const duplicates = new Set<string>();
  for (const audit of audits) {
    // A row without an unambiguous school/segment identity could hide a
    // competing audit. Fail closed rather than throw or approve another row.
    if (!audit || typeof audit !== 'object' || Array.isArray(audit) ||
        typeof audit.schoolId !== 'string' || !audit.schoolId ||
        audit.schoolId.trim() !== audit.schoolId) return null;
    if (audit.schoolId !== schoolId) continue;
    if (!validRevision(audit.osmWayId) ||
        !audit.from || typeof audit.from !== 'object' || Array.isArray(audit.from) ||
        !audit.to || typeof audit.to !== 'object' || Array.isArray(audit.to) ||
        !validRevision(audit.from.id) || !validRevision(audit.to.id)) return null;
    const segment = key(audit.osmWayId, audit.from.id, audit.to.id);
    const physicalSegment = unorderedKey(audit.osmWayId, audit.from.id, audit.to.id);
    if (seenReviews.has(physicalSegment)) duplicates.add(physicalSegment);
    seenReviews.add(physicalSegment);
    reviews.set(segment, audit);
  }

  // Conflicting cached declarations of one physical segment must not be
  // promoted by the same audit or poison otherwise valid neighboring routes.
  // Quarantine every occurrence, including reversed and restricted duplicates.
  const seenEdges = new Set<string>();
  const duplicateEdges = new Set<string>();
  for (const edge of candidates.graph.edges) {
    if (!validRevision(edge.osmWayId) || !validRevision(edge.from) ||
        !validRevision(edge.to) || edge.from === edge.to ||
        !graphNodeIds.has(edge.from) || !graphNodeIds.has(edge.to)) return null;
    const segment = unorderedKey(edge.osmWayId, edge.from, edge.to);
    if (seenEdges.has(segment)) duplicateEdges.add(segment);
    seenEdges.add(segment);
  }
  const eligibleEdges = candidates.graph.edges.filter(edge => {
    if (duplicateEdges.has(unorderedKey(edge.osmWayId, edge.from, edge.to))) return false;
    // Only display/retain segments backed by the current ordered source way.
    // A fabricated or stale shortcut must not poison neighboring valid routes.
    return adjacentSegments.has(key(edge.osmWayId, edge.from, edge.to));
  });
  const edges: WalkingEdge[] = eligibleEdges.map(edge => {
    // Project only the graph contract: cached metadata and expiry are not
    // evidence of a current review, and must not leak into the audited graph.
    const segmentEdge = { from: edge.from, to: edge.to, osmWayId: edge.osmWayId, direction: edge.direction };
    const from = nodes.get(edge.from);
    const to = nodes.get(edge.to);
    const way = ways.get(edge.osmWayId);
    // Never promote an OSM-tagged restriction, even with an older open audit.
    if (edge.access === 'restricted' ||
        (way && from && to && hasWalkingRestriction(way.tags, from.tags, to.tags))) {
      return { ...segmentEdge, access: 'restricted' };
    }
    // Reject any pre-promoted input rather than inheriting untrusted access.
    const blocked: WalkingEdge = { ...segmentEdge, access: 'unknown' };
    // Discovery emits 'both' only as an unreviewed placeholder. A cached
    // directional restriction is inconsistent with that contract; do not
    // widen it by replacing it with an audit's direction.
    if (!from || !to || !way || edge.access !== 'unknown' || edge.direction !== 'both') return blocked;
    const segment = key(edge.osmWayId, edge.from, edge.to);
    const audit = reviews.get(segment);
    if (!audit || duplicates.has(unorderedKey(edge.osmWayId, edge.from, edge.to))) return blocked;
    if (!matchesNode(audit.from, from) || !matchesNode(audit.to, to) ||
        !validRevision(way.version) || audit.wayVersion !== way.version ||
        !adjacentSegments.has(segment) ||
        !['both', 'forward', 'reverse'].includes(audit.direction) ||
        !evidenceLink(audit.evidenceUrl) ||
        !permitsAuditedDirection(way.tags, audit.direction) ||
        !permitsAuditedDirection(from.tags, 'both') ||
        !permitsAuditedDirection(to.tags, 'both')) return blocked;

    const reviewed = utcMillis(audit.reviewedAt);
    const expiry = utcMillis(audit.validUntil);
    const edited = Math.max(utcMillis(way.editedAt), utcMillis(from.editedAt), utcMillis(to.editedAt));
    if (![reviewed, expiry, edited].every(Number.isFinite) ||
        edited > base || reviewed < edited || reviewed > now || expiry <= now ||
        expiry - reviewed > MAX_AUDIT_AGE_MS) return blocked;
    return { ...segmentEdge, access: 'reviewed-open', direction: audit.direction, validUntil: audit.validUntil };
  });
  return {
    schoolId,
    osmBaseAt: candidates.osmBaseAt,
    nodes: candidates.graph.nodes.map(({ id, lat, lng }) => ({ id, lat, lng })),
    edges,
  };
}
