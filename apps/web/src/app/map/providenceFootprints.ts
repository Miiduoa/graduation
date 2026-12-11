import {
  PROVIDENCE_CAMPUS_BOUNDS,
  PROVIDENCE_CAMPUS_PLACES,
} from '@campus/shared/src/providenceCampus';

/**
 * OSM 建築輪廓資料，僅用來呈現外部平面輪廓的立體擠出示意。
 * 高度不是校方測量、輪廓不代表開放通行區域或室內導航。
 */
export type ProvidenceFootprint = {
  poiId: string;
  name: string;
  sourceUrl: string;
  outline: Array<[number, number]>; // GeoJSON 順序：[經度、緯度]
  heightMeters: number;
  heightBasis: 'osm-tag' | 'illustrative';
  /** Optional OSM way revision; not a site-survey or geometry-freshness guarantee. */
  osmVersion?: number;
  osmEditedAt?: string;
};

const EARTH_RADIUS = 6_371_008.8;
const DEG = Math.PI / 180;
const ALLOWANCE = 0.0004;
const MAX_WAYS = 128;
export const MAX_VERTICES = 160;
const MAX_POI_OFFSET_METERS = 30;
const ILLUSTRATIVE_HEIGHT = 12;

const knownWays = new Map(
  PROVIDENCE_CAMPUS_PLACES.flatMap((place) => {
    if (place.verification !== 'cross-checked') return [];
    const match = /^https:\/\/www\.openstreetmap\.org\/way\/(\d+)$/.exec(place.sourceUrl);
    return match ? [[Number(match[1]), place] as const] : [];
  }),
);

/** 只向 OSM 查詢已在本專案與官方地圖交叉核對的建築 way。 */
export const PROVIDENCE_OSM_BUILDING_WAY_IDS = [...knownWays.keys()];

const object = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null;

// Global OSM node identity is independent of campus visibility. A relocated
// way may still have valid node coordinates, but its outline must be rejected
// locally without discarding other independently checked campus buildings.
function osmNodeCoordinate(value: unknown): [number, number] | null {
  const record = object(value);
  if (!record || typeof record.lon !== 'number' || typeof record.lat !== 'number') return null;
  const { lon, lat } = record;
  if (!Number.isFinite(lon) || !Number.isFinite(lat) ||
      lon < -180 || lon > 180 || lat < -90 || lat > 90) return null;
  return [lon, lat];
}

function safeCoordinate(value: unknown): [number, number] | null {
  const point = osmNodeCoordinate(value);
  if (!point) return null;
  const [lon, lat] = point;
  const bounds = PROVIDENCE_CAMPUS_BOUNDS;
  if (lat < bounds.south - ALLOWANCE || lat > bounds.north + ALLOWANCE ||
      lon < bounds.west - ALLOWANCE || lon > bounds.east + ALLOWANCE) return null;
  return [lon, lat];
}

function polygonAreaMeters(points: readonly [number, number][]): number {
  const origin = points[0];
  const lonScale = EARTH_RADIUS * DEG * Math.cos(origin[1] * DEG);
  const latScale = EARTH_RADIUS * DEG;
  let twiceArea = 0;
  for (let index = 0; index < points.length; index += 1) {
    const next = points[(index + 1) % points.length];
    twiceArea += ((points[index][0] - origin[0]) * lonScale) *
      ((next[1] - origin[1]) * latScale) -
      ((next[0] - origin[0]) * lonScale) *
      ((points[index][1] - origin[1]) * latScale);
  }
  return Math.abs(twiceArea) / 2;
}

function intersects(a: [number, number], b: [number, number],
  c: [number, number], d: [number, number]): boolean {
  const cross = (u: [number, number], v: [number, number], w: [number, number]) =>
    (v[0] - u[0]) * (w[1] - u[1]) - (v[1] - u[1]) * (w[0] - u[0]);
  // A polygon must also reject a non-adjacent edge touching an endpoint,
  // or overlapping a collinear edge: strict crossing alone misses both.
  const orientation = (value: number) => value > 1e-15 ? 1 : value < -1e-15 ? -1 : 0;
  const onSegment = (p: [number, number], u: [number, number], v: [number, number]) =>
    p[0] >= Math.min(u[0], v[0]) - 1e-9 && p[0] <= Math.max(u[0], v[0]) + 1e-9 &&
    p[1] >= Math.min(u[1], v[1]) - 1e-9 && p[1] <= Math.max(u[1], v[1]) + 1e-9;
  const abC = orientation(cross(a, b, c));
  const abD = orientation(cross(a, b, d));
  const cdA = orientation(cross(c, d, a));
  const cdB = orientation(cross(c, d, b));
  return (abC * abD < 0 && cdA * cdB < 0) ||
    (abC === 0 && onSegment(c, a, b)) ||
    (abD === 0 && onSegment(d, a, b)) ||
    (cdA === 0 && onSegment(a, c, d)) ||
    (cdB === 0 && onSegment(b, c, d));
}

/** A closed OSM way repeats the *same node ID* at both ends. Coordinates can
 * happen to coincide for different nodes even when the source is an open line.
 * When Overpass supplies node refs, verify they describe the same geometry
 * before treating the coordinate ring as a building. Legacy geometry-only
 * fixtures remain supported, but malformed/mismatched refs fail closed.
 */
function hasConsistentOsmWayNodes(way: Record<string, unknown>): boolean {
  const nodes = way.nodes;
  if (nodes === undefined) return true;
  if (!Array.isArray(nodes) || !Array.isArray(way.geometry) ||
      nodes.length !== way.geometry.length || nodes.length < 4) return false;
  // The same closing node ID must resolve to exactly the same coordinate.
  // safeOutline intentionally tolerates tiny coordinate-rounding gaps for
  // geometry-only payloads, but a supplied OSM node identity is stronger
  // evidence: contradictory endpoint positions cannot describe one node.
  const first = object(way.geometry[0]);
  const last = object(way.geometry[way.geometry.length - 1]);
  if (!first || !last || first.lon !== last.lon || first.lat !== last.lat) return false;
  // Every intermediate OSM node must be distinct. Repeating an ID inside
  // the ring (rather than only to close it) is not a simple building loop,
  // even when an upstream geometry array assigns that ID two different
  // coordinates. Those contradictory node/geometry pairs must fail closed.
  const interior = nodes.slice(0, -1);
  return nodes.every((id) => typeof id === 'number' &&
    Number.isSafeInteger(id) && id > 0) &&
    nodes[0] === nodes[nodes.length - 1] &&
    new Set(interior).size === interior.length;
}

function safeOutline(value: unknown): Array<[number, number]> | null {
  if (!Array.isArray(value) || value.length < 4 || value.length > MAX_VERTICES + 1) return null;
  const points: Array<[number, number]> = [];
  for (const vertex of value) {
    const point = safeCoordinate(vertex);
    if (!point) return null;
    points.push(point);
  }
  const first = points[0];
  const last = points[points.length - 1];
  if (Math.abs(first[0] - last[0]) > 1e-9 || Math.abs(first[1] - last[1]) > 1e-9) return null;
  points.pop();
  if (points.length < 3) return null;
  for (let index = 0; index < points.length; index += 1) {
    const next = points[(index + 1) % points.length];
    if (points[index][0] === next[0] && points[index][1] === next[1]) return null;
  }
  for (let i = 0; i < points.length; i += 1) {
    for (let j = i + 2; j < points.length; j += 1) {
      if (i === 0 && j === points.length - 1) continue;
      if (intersects(points[i], points[(i + 1) % points.length],
        points[j], points[(j + 1) % points.length])) return null;
    }
  }
  const area = polygonAreaMeters(points);
  return area >= 20 && area <= 100_000 ? points : null;
}

/** Ensure a verified OSM way still covers (or is very close to) its named POI.
 * A moved or re-tagged way elsewhere on campus must not inherit the old POI's name.
 * The 30 m slack covers map alignment errors; it is not a room/entrance coordinate.
 */
function outlineNearPoi(outline: readonly [number, number][], place: { lat: number; lng: number }): boolean {
  const lonScale = EARTH_RADIUS * DEG * Math.cos(place.lat * DEG);
  const latScale = EARTH_RADIUS * DEG;
  const vertices = outline.map(([lon, lat]) => [
    (lon - place.lng) * lonScale, (lat - place.lat) * latScale,
  ] as const);
  let inside = false;
  for (let i = 0; i < vertices.length; i += 1) {
    const [ax, ay] = vertices[i];
    const [bx, by] = vertices[(i + 1) % vertices.length];
    const dx = bx - ax;
    const dy = by - ay;
    const lengthSquared = dx * dx + dy * dy;
    const position = lengthSquared > 0
      ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lengthSquared))
      : 0;
    const nearestX = ax + position * dx;
    const nearestY = ay + position * dy;
    if (nearestX * nearestX + nearestY * nearestY <= MAX_POI_OFFSET_METERS ** 2) return true;
    if ((ay > 0) !== (by > 0) && ax + (-ay * dx) / dy > 0) inside = !inside;
  }
  return inside;
}

/** Whitelisted IDs can be edited in OSM. A former building or roof-only way must
 * not be rendered as an occupied, full-height campus building. Unclear tags fail closed.
 */
// Non-building/ambiguous values sometimes survive old OSM edits on an audited way.
// A matching way ID alone must not turn explicit negative tags into a campus block.
const NON_BUILDING_VOLUMES = new Set([
  'no', 'false', '0', 'none', 'unknown', 'maybe',
  'proposed', 'planned', 'construction', 'demolished', 'destroyed', 'removed', 'razed',
  'ruins', 'ruined', 'collapsed', 'abandoned', 'disused', 'derelict', 'roof', 'bridge',
]);
// A way can retain building=yes while carrying a lifecycle tag for a removed,
// abandoned or unfinished building. Treat contradictory tags as needing review:
// this is a map volume, not proof of a standing, accessible campus building.
const LIFECYCLE_BUILDING_TAGS = [
  'abandoned:building', 'disused:building', 'demolished:building',
  'destroyed:building', 'removed:building', 'razed:building',
  'construction:building', 'proposed:building', 'planned:building',
  'ruins:building', 'ruined:building',
] as const;
// Older tagging also puts the lifecycle state directly on the building,
// e.g. building=yes + ruins=yes. A verified way ID alone does not prove the
// original full-height campus volume still exists.
const LIFECYCLE_STATUS_TAGS = [
  'abandoned', 'disused', 'demolished', 'destroyed', 'removed',
  'razed', 'ruins', 'ruined', 'construction', 'proposed', 'planned',
] as const;

// A valid OSM building ID may later gain a condition tag. A full, intact 3D
// solid is misleading for explicit ruins or ambiguous conditions. Keep the
// verified POI marker rather than claiming a surveyed roof.
// https://wiki.openstreetmap.org/wiki/Key:building:condition
const STANDING_BUILDING_CONDITIONS = new Set([
  'good', 'preserved', 'renovated', 'reconstructed',
]);

// Official English building names, checked 2026-11-29 against the university's
// Shalu campus map: https://c067.pu.edu.tw/p/412-1121-4218.php
// Names only; no coordinates, imagery, heights or access claims are imported.
// Keep the existing audited way-ID and geometry checks independently required.
const officialEnglishNameToChinese = new Map([
  ['Providence Hall', '主顧樓'],
  ['Anthony Kuo Hall', '任垣樓'],
  ['St. Peter Hall', '伯鐸樓'],
  // Registrar's bilingual building table, 2026-05-06:
  // https://dorac.pu.edu.tw/p/16-1059-71708.php?Lang=zh-tw
  ['St Peter Hall', '伯鐸樓'],
  ['Bishop Kupfer Hall', '文興樓'],
  ['Theodore Guerin Hall', '格倫樓'],
  ['St. Francis Hall', '方濟樓'],
  ['Si Yuan Hall', '思源樓'],
  ['Jing An Hall', '靜安樓'],
  ['Zhi Shan Hall', '至善樓'],
  ['Luking Library', '蓋夏圖書館'],
  ['Our Lady of Providence Chapel', '主顧聖母堂'],
  ['Our Lady of Providence Convent', '修院'],
  ['Jing Yuan Cafeteria', '靜園餐廳'],
  ['Yi Yuan Cafeteria', '宜園餐廳'],
  ['St. Bosco Hall', '思高學苑'],
  ['John Paul II Sports Hall', '若望保祿二世體育館'],
  // Official continuing education facilities page, checked 2026-12-11:
  // https://dpcd.pu.edu.tw/p/412-1047-3561.php
  ['John Paul II Stadium', '若望保祿二世體育館'],
  ['Indoor Swimming Pool', '溫水游泳池'],
].map(([english, chinese]) => [english.toLowerCase(), chinese] as const));

/** An audited OSM ID is not enough to inherit a campus building's old name.
 * If a mapper explicitly names a different building, do not attach the verified
 * POI identity to its volume until that name/source change is reviewed. A
 * matching Chinese name can validate a bilingual primary name. Missing name
 * tags remain valid because many real OSM building polygons are unnamed.
 */
function matchesAuditedOsmName(tags: unknown, expectedName: string): boolean {
  const record = object(tags);
  if (!record) return false;
  const primary = record.name;
  // The audited OSM full-way exports retrieved 2026-12-03 use these
  // two short names. Match only the expected canonical POI, never any
  // other building; the known-way ID and geometry checks still apply.
  const primaryIsAuditedShortName = typeof primary === 'string' && (
    (expectedName === '宜園餐廳' && primary.trim() === '宜園') ||
    (expectedName === '溫水游泳池' && primary.trim() === '游泳池')
  );
  if (primary !== undefined && (typeof primary !== 'string' || !primary.trim())) return false;
  // A known official English name can anchor identity without name:zh.
  // Conversely, an English name of another audited building is contradictory,
  // even if a Chinese locale still carries the former building's name.
  const english = record['name:en'];
  if (english !== undefined && (typeof english !== 'string' || !english.trim())) return false;
  const primaryAlias = typeof primary === 'string'
    ? officialEnglishNameToChinese.get(primary.trim().toLowerCase()) : undefined;
  const englishAlias = typeof english === 'string'
    ? officialEnglishNameToChinese.get(english.trim().toLowerCase()) : undefined;
  if ((primaryAlias !== undefined && primaryAlias !== expectedName) ||
      (englishAlias !== undefined && englishAlias !== expectedName)) return false;
  // OSM may supply a traditional/Taiwanese name without the generic
  // name:zh key. All present Chinese identity claims must agree with the
  // audited campus POI: a matching generic label cannot override an explicit
  // name:zh-TW/name:zh-Hant for a different building after an OSM edit.
  const chineseKeys = ['name:zh', 'name:zh-TW', 'name:zh-Hant'] as const;
  let hasMatchingChineseName = false;
  for (const key of chineseKeys) {
    const label = record[key];
    if (label === undefined) continue;
    if (typeof label !== 'string' || label.trim() !== expectedName) return false;
    hasMatchingChineseName = true;
  }
  if (hasMatchingChineseName) {
    // English primary names are permitted when a verified Chinese label
    // anchors identity. An explicitly different Han-script primary still
    // contradicts that identity, regardless of which locale supplied it.
    if (typeof primary === 'string' && /[\u3400-\u9FFF\uF900-\uFAFF]/u.test(primary) &&
        primary.trim() !== expectedName && !primaryIsAuditedShortName) return false;
    return true;
  }
  if (primary !== undefined) {
    // Two explicit English labels must not contradict each other when no
    // Chinese locale anchors the identity. An official primary alias alone
    // cannot validate a different, unchecked name:en on the same way.
    if (primaryAlias === expectedName && english !== undefined &&
        englishAlias !== expectedName) return false;
    return primary.trim() === expectedName || primaryAlias === expectedName || primaryIsAuditedShortName;
  }
  // Unnamed OSM ways remain supported, but an explicit English-only name
  // needs to be one of the independently checked official names.
  return english === undefined || englishAlias === expectedName;
}

function isStandingBuilding(value: unknown): boolean {
  const tags = object(value);
  const classification = tags?.building;
  if (typeof classification !== 'string') return false;
  const kind = classification.trim().toLowerCase();
  // A multi-value building classification can mix current and demolished states.
  // Without a single verified type, do not extrude a complete standing volume.
  if (!kind || /[;,|]/.test(kind) || NON_BUILDING_VOLUMES.has(kind) || kind === 'part') return false;
  // A closed OSM way explicitly tagged area=no represents a line, not a roof
  // polygon. Unknown area values also need review rather than an invented wall.
  const area = tags?.area;
  if (area !== undefined && (typeof area !== 'string' ||
      !['yes', 'true', '1'].includes(area.trim().toLowerCase()))) return false;
  // OSM building:part marks an individual section of a larger building. This
  // renderer only extrudes audited whole-building ways from the ground and
  // cannot reconstruct a part's neighbouring volumes or real base elevation.
  // Even building=yes + building:part=yes is not a verified full building.
  // An explicitly negative flag is safe; blank/non-string tags are ambiguous.
  const buildingPart = tags?.['building:part'];
  if (buildingPart !== undefined &&
      (typeof buildingPart !== 'string' ||
        !['no', 'false', '0'].includes(buildingPart.trim().toLowerCase()))) return false;
  // Simple Indoor Tagging describes rooms, corridors and floor outlines, not
  // the external whole-building geometry. A retained audited way ID plus
  // building=yes must not promote a repurposed indoor feature into a full
  // campus building. Keep the POI marker and require source review instead.
  // https://wiki.openstreetmap.org/wiki/Simple_Indoor_Tagging
  const indoor = tags?.indoor;
  if (indoor !== undefined && (typeof indoor !== 'string' ||
      !['no', 'false', '0'].includes(indoor.trim().toLowerCase()))) return false;
  // A raised building part cannot be drawn as a ground-to-roof extrusion.
  // We do not yet have verified floor/base elevations for elevated OSM ways.
  // Unknown units or ambiguous offset values must not become a fictitious wall.
  const zeroOffset = (value: unknown) => typeof value === 'string' &&
    /^0+(?:\.0+)?(?:\s*m)?$/i.test(value.trim());
  for (const key of ['min_height', 'building:min_level']) {
    const offset = tags?.[key];
    if (offset !== undefined && !zeroOffset(offset)) return false;
  }
  // This renderer extrudes from the ground. OSM can also describe a roof,
  // underground footprint, bridge or other feature at a different elevation.
  // Without verified bottom elevations, drawing those as surface walls would
  // claim a real 3D building that the source does not establish.
  const location = tags?.location;
  if (location !== undefined && (typeof location !== 'string' ||
      !['surface', 'ground'].includes(location.trim().toLowerCase()))) return false;
  // Non-zero OSM layers describe relative vertical ordering, not a surveyed
  // building base height. Preserve normal buildings with an explicit layer=0.
  const layer = tags?.layer;
  if (layer !== undefined && (typeof layer !== 'string' ||
      !/^[+]?0+$/.test(layer.trim()))) return false;
  for (const key of ['bridge', 'tunnel']) {
    const marker = tags?.[key];
    if (marker !== undefined && (typeof marker !== 'string' ||
        !['no', 'false', '0'].includes(marker.trim().toLowerCase()))) return false;
  }
  // building:levels is the above-ground storey count, not a measured height.
  // A zero, negative, composite, or implausible count is not evidence for the
  // intact, ground-standing volume this renderer displays. Never multiply
  // storeys by an assumed height.
  const levelsTag = tags?.['building:levels'];
  if (levelsTag !== undefined) {
    if (typeof levelsTag !== 'string' || !/^\d+$/.test(levelsTag.trim())) return false;
    const levels = Number(levelsTag.trim());
    if (!Number.isFinite(levels) || levels < 1 || levels > 100) return false;
  }
  const condition = tags?.['building:condition'];
  if (condition !== undefined) {
    if (typeof condition !== 'string') return false;
    const state = condition.trim().toLowerCase();
    if (!state || /[;,|]/.test(state) || !STANDING_BUILDING_CONDITIONS.has(state)) return false;
  }
  return ![...LIFECYCLE_BUILDING_TAGS, ...LIFECYCLE_STATUS_TAGS].some((tag) => {
    const status = tags?.[tag];
    // OSM lifecycle flags are usually strings. A present but unrecognized
    // value must not silently certify a standing campus building.
    // A present lifecycle marker with an empty/null value is ambiguous, not
    // an explicit "no". Fail closed rather than drawing an intact building.
    return status !== undefined &&
      (typeof status !== 'string' || !['no', 'false', '0'].includes(status.trim().toLowerCase()));
  });
}

/** Only copy audited OSM way revision fields, never editor names or account IDs.
 * Node positions may change without updating the parent way's revision.
 */
function osmWayRevision(value: Record<string, unknown>): Pick<ProvidenceFootprint, 'osmVersion' | 'osmEditedAt'> {
  const version = value.version;
  const timestamp = value.timestamp;
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 1 ||
      typeof timestamp !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(timestamp)) return {};
  const time = Date.parse(timestamp);
  // An upstream edit time substantially in the future is not a credible
  // provenance label. Keep the valid outline, but omit the dubious revision.
  // Allow a small clock skew across Overpass, our server and the device.
  if (!Number.isFinite(time) || time > Date.now() + 5 * 60 * 1000 ||
      new Date(time).toISOString().replace('.000Z', 'Z') !== timestamp) return {};
  return { osmVersion: version, osmEditedAt: timestamp };
}

function heightFromOsmTags(value: unknown):
  { heightMeters: number; heightBasis: ProvidenceFootprint['heightBasis'] } | null {
  const tags = object(value);
  // OSM documents building:height as a deprecated alias of height, not a
  // floor count. Use it only when the canonical tag is absent; a malformed
  // canonical value must not be hidden by an older value or illustrative height.
  // https://wiki.openstreetmap.org/wiki/Key:building:height
  const raw = tags?.height === undefined ? tags?.['building:height'] : tags.height;
  // A missing height is visibly illustrative. An explicitly present but
  // unreadable height is *not* evidence that the building is 12 metres tall:
  // omit its volume until the unit/value can be verified.
  if (raw === undefined) return { heightMeters: ILLUSTRATIVE_HEIGHT, heightBasis: 'illustrative' };
  // OSM heights default to metres; explicit feet and canonical feet/inches
  // are also documented. Only convert unambiguous units, never infer levels.
  if (typeof raw !== 'string') return null;
  const label = raw.trim();
  // OSM recommends `m`; explicit metre/meter aliases are discouraged but
  // unambiguous. Accept them rather than silently hiding a sourced building.
  // Keep the required space for spelled-out aliases; never guess other units.
  const metric = /^(\d{1,3}(?:\.\d{1,6})?)(?:\s*m|\s+(?:metre|metres|meter|meters))?$/.exec(label);
  const feet = /^(\d{1,3}(?:\.\d{1,6})?)\s+(?:ft|feet)$/i.exec(label);
  // OSM's unit specification also permits kilometre, mile, nautical mile
  // and yard for height. Convert only explicitly declared units to metres;
  // no inferred building levels or 12 m fallback for a supplied tag.
  // https://wiki.openstreetmap.org/wiki/Map_features/Units
  const otherUnits = /^(\d{1,3}(?:\.\d{1,6})?)\s+(km|mi|nmi|yd)$/.exec(label);
  const metresPerUnit: Record<string, number> = { km: 1000, mi: 1609.344, nmi: 1852, yd: 0.9144 };
  const feetInches = /^(\d{1,3})'(?:([0-9]{1,2})")?$/.exec(label);
  if (feetInches && Number(feetInches[2] ?? 0) >= 12) return null;
  const height = metric ? Number(metric[1]) :
    feet ? Number(feet[1]) * 0.3048 :
      otherUnits ? Number(otherUnits[1]) * metresPerUnit[otherUnits[2]] :
        feetInches ? Number(feetInches[1]) * 0.3048 + Number(feetInches[2] ?? 0) * 0.0254 : NaN;
  return Number.isFinite(height) && height >= 2.5 && height <= 100
    ? { heightMeters: height, heightBasis: 'osm-tag' } : null;
}

/** A node ID identifies one global OSM coordinate, including when two
 * separately audited campus building ways share a wall. An Overpass response
 * assigning different positions to the same node cannot describe a valid map.
 * Reject the whole inconsistent snapshot rather than selecting a building by
 * response order. Unknown ways and legacy geometry-only ways are not promoted.
 */
function hasConsistentAuditedNodePositions(elements: unknown[]): boolean {
  const positions = new Map<number, [number, number]>();
  for (const candidate of elements) {
    const way = object(candidate);
    if (!way || way.type !== 'way' || typeof way.id !== 'number' ||
        !knownWays.has(way.id) || way.nodes === undefined) continue;
    // Apply the same per-way budget as safeOutline before walking node IDs.
    // An oversized audited way cannot establish snapshot-wide node consistency.
    if (!Array.isArray(way.nodes) || !Array.isArray(way.geometry) ||
        way.nodes.length !== way.geometry.length ||
        way.nodes.length > MAX_VERTICES + 1) return false;
    for (let index = 0; index < way.nodes.length; index += 1) {
      const id = way.nodes[index];
      const point = osmNodeCoordinate(way.geometry[index]);
      if (typeof id !== 'number' || !Number.isSafeInteger(id) || id <= 0 ||
          !point) return false;
      const previous = positions.get(id);
      if (previous && (previous[0] !== point[0] || previous[1] !== point[1])) return false;
      positions.set(id, point);
    }
  }
  return true;
}

/** Different audited POI IDs must not inherit the exact same source polygon.
 * Compare identical rings, allowing exact edge subdivision, ignoring
 * cyclic start and winding. Preserve independent outlines; keep the ambiguous
 * POIs as markers without claiming two verified building volumes.
 */
export function withoutDuplicateOutlines(buildings: ProvidenceFootprint[]): ProvidenceFootprint[] {
  const keys = buildings.map(({ outline: original }) => {
    // A mapper may subdivide an edge with extra nodes without
    // changing the occupied area. Remove only provably collinear intermediate
    // points that lie strictly between their neighbours, for identity comparison
    // only. Never round, simplify a bend, or alter the displayed geometry.
    const outline = original.filter(([x, y], i) => {
      const [ax, ay] = original[(i + original.length - 1) % original.length];
      const [bx, by] = original[(i + 1) % original.length];
      const between = (value: number, a: number, b: number) =>
        value > Math.min(a, b) && value < Math.max(a, b);
      if ((x === ax && x === bx && between(y, ay, by)) ||
          (y === ay && y === by && between(x, ax, bx))) return false;
      // OSM coordinates use a seven-decimal degree grid. Only when all
      // coordinates round-trip exactly to that grid can we compare diagonal
      // subdivisions with integer arithmetic, without a floating tolerance.
      // Reject unsafe products rather than guessing whether a bend is straight.
      const coords = [ax, ay, x, y, bx, by];
      const grid = coords.map((value) => Math.round(value * 1e7));
      if (!grid.every((value, index) => Number.isSafeInteger(value) &&
          value / 1e7 === coords[index])) return true;
      const [aX, aY, pX, pY, bX, bY] = grid;
      if (!between(pX, aX, bX) || !between(pY, aY, bY)) return true;
      const left = (pX - aX) * (bY - aY);
      const right = (pY - aY) * (bX - aX);
      return !Number.isSafeInteger(left) || !Number.isSafeInteger(right) || left !== right;
    });
    let start = 0;
    for (let i = 1; i < outline.length; i += 1) {
      const [x, y] = outline[i];
      const [sx, sy] = outline[start];
      if (x < sx || (x === sx && y < sy)) start = i;
    }
    const count = outline.length;
    const forward = JSON.stringify(outline.map((_, i) => outline[(start + i) % count]));
    const reverse = JSON.stringify(outline.map((_, i) => outline[(start - i + count) % count]));
    return forward < reverse ? forward : reverse;
  });
  const counts = new Map<string, number>();
  for (const key of keys) counts.set(key, (counts.get(key) ?? 0) + 1);
  return buildings.filter((_, i) => counts.get(keys[i]) === 1);
}

/** Overpass JSON：不接收動態 way ID、不猜位置、不補無來源的建築。 */
export function parseProvidenceOsmFootprints(value: unknown): ProvidenceFootprint[] {
  const data = object(value);
  // Overpass may emit valid-looking elements alongside a partial-result remark.
  // The HTTP route rejects these; direct/offline consumers must do so too.
  if (!data || 'remark' in data || !Array.isArray(data.elements) || data.elements.length > MAX_WAYS) return [];
  if (!hasConsistentAuditedNodePositions(data.elements)) return [];
  // A single OSM way cannot have two simultaneous outlines in one Overpass reply.
  // Failing closed avoids a forged/partial first entry winning merely by order,
  // even when its duplicate is missing tags or has invalid geometry.
  const returnedKnownIds = new Set<number>();
  for (const candidate of data.elements) {
    const item = object(candidate);
    if (item?.type !== 'way' || typeof item.id !== 'number' || !knownWays.has(item.id)) continue;
    if (returnedKnownIds.has(item.id)) return [];
    returnedKnownIds.add(item.id);
  }
  const seen = new Set<number>();
  const buildings: ProvidenceFootprint[] = [];
  for (const value of data.elements) {
    const element = object(value);
    if (element?.type !== 'way' || typeof element.id !== 'number' || !Number.isSafeInteger(element.id)) continue;
    const place = knownWays.get(element.id);
    if (!place || seen.has(element.id) ||
        (element.visible !== undefined && element.visible !== true) ||
        !hasConsistentOsmWayNodes(element) ||
        !isStandingBuilding(element.tags) ||
        !matchesAuditedOsmName(element.tags, place.name)) continue;
    const outline = safeOutline(element.geometry);
    if (!outline || !outlineNearPoi(outline, place)) continue;
    const height = heightFromOsmTags(element.tags);
    if (!height) continue;
    seen.add(element.id);
    buildings.push({
      poiId: place.id,
      name: place.name,
      sourceUrl: place.sourceUrl,
      outline,
      ...height,
      ...osmWayRevision(element),
    });
  }
  // 與共用靜宜地點名錄保持同順序，而非依伺服器回傳順序。
  const order = new Map(PROVIDENCE_CAMPUS_PLACES.map((p, index) => [p.id, index]));
  return withoutDuplicateOutlines(buildings).sort((a, b) => (order.get(a.poiId) ?? 999) - (order.get(b.poiId) ?? 999));
}

/**
 * Manual, offline audit of a saved OSM API /way/{id}/full.json export.
 * Unlike Overpass "out geom", the OSM API returns separate node elements.
 * Reconstruct only exact referenced coordinates, then reuse all existing
 * campus identity, polygon and height checks. This is not a runtime fallback:
 * never contact the editing API automatically or bypass Overpass Retry-After.
 * A successful parse does not establish the export's age or authenticity.
 */
export function parseProvidenceOsmFullWayExport(value: unknown): ProvidenceFootprint[] {
  const data = object(value);
  // Saved exports may have come from an intermediary or Overpass. Never
  // discard a partial-result warning when reconstructing the geometry.
  if (!data || 'remark' in data || !Array.isArray(data.elements) || data.elements.length > 4096) return [];
  const nodes = new Map<number, [number, number]>();
  const ways: Record<string, unknown>[] = [];
  const seenWays = new Set<number>();
  for (const candidate of data.elements) {
    const element = object(candidate);
    if (!element || typeof element.id !== 'number' ||
        !Number.isSafeInteger(element.id) || element.id <= 0) return [];
    if (element.type === 'node') {
      const coordinate = osmNodeCoordinate(element);
      if (!coordinate || nodes.has(element.id) ||
          (element.visible !== undefined && element.visible !== true)) return [];
      nodes.set(element.id, coordinate);
    } else if (element.type === 'way') {
      if (!knownWays.has(element.id) || seenWays.has(element.id) ||
          element.geometry !== undefined || !Array.isArray(element.nodes) ||
          element.nodes.length < 4 || element.nodes.length > MAX_VERTICES + 1) return [];
      seenWays.add(element.id);
      ways.push(element);
    } else {
      return [];
    }
  }
  const elements: Record<string, unknown>[] = [];
  for (const way of ways) {
    const geometry: Array<{ lon: number; lat: number }> = [];
    for (const id of way.nodes as unknown[]) {
      if (typeof id !== 'number' || !Number.isSafeInteger(id)) return [];
      const coordinate = nodes.get(id);
      if (!coordinate) return [];
      geometry.push({ lon: coordinate[0], lat: coordinate[1] });
    }
    elements.push({ ...way, geometry });
  }
  return parseProvidenceOsmFootprints({ elements });
}

/** 將已篩過的資料再於使用端核對，不信任外來 JSON 的名稱與 URL。 */
export function parseProvidenceFootprintResponse(value: unknown): ProvidenceFootprint[] {
  const data = object(value);
  if (data?.schoolId !== 'pu' || !Array.isArray(data.buildings) || data.buildings.length > knownWays.size) return [];
  // A trusted POI cannot have two different footprints in one API snapshot.
  // Reject the entire inconsistent payload, even if the second record has an
  // invalid name/shape. Never pick whichever duplicate arrived first.
  const knownPoiIds = new Set([...knownWays.values()].map((place) => place.id));
  const returnedPoiIds = new Set<string>();
  for (const candidate of data.buildings) {
    const id = object(candidate)?.poiId;
    if (typeof id !== 'string' || !knownPoiIds.has(id)) continue;
    if (returnedPoiIds.has(id)) return [];
    returnedPoiIds.add(id);
  }
  const seen = new Set<string>();
  const accepted: ProvidenceFootprint[] = [];
  for (const value of data.buildings) {
    const item = object(value);
    if (typeof item?.poiId !== 'string' || seen.has(item.poiId)) continue;
    const place = PROVIDENCE_CAMPUS_PLACES.find((p) => p.id === item.poiId && p.verification === 'cross-checked' &&
      knownWays.has(Number(p.sourceUrl.split('/').at(-1))));
    if (!place || item.name !== place.name || item.sourceUrl !== place.sourceUrl) continue;
    if (typeof item.heightMeters !== 'number' || !Number.isFinite(item.heightMeters) ||
      item.heightMeters < 2.5 || item.heightMeters > 100 ||
      (item.heightBasis !== 'illustrative' && item.heightBasis !== 'osm-tag') ||
      (item.heightBasis === 'illustrative' && item.heightMeters !== ILLUSTRATIVE_HEIGHT)) continue;
    if (!Array.isArray(item.outline) || item.outline.length < 3 || item.outline.length > MAX_VERTICES) continue;
    const geometry = item.outline.map((pair: unknown) =>
      Array.isArray(pair) && pair.length === 2 && typeof pair[0] === 'number' && typeof pair[1] === 'number'
        ? { lon: pair[0], lat: pair[1] } : null);
    if (geometry.some((entry: unknown) => entry === null)) continue;
    const closed = [...geometry, geometry[0]];
    const outline = safeOutline(closed);
    if (!outline || !outlineNearPoi(outline, place)) continue;
    seen.add(item.poiId);
    accepted.push({
      poiId: place.id, name: place.name, sourceUrl: place.sourceUrl, outline,
      heightMeters: item.heightMeters, heightBasis: item.heightBasis,
      ...osmWayRevision({ version: item.osmVersion, timestamp: item.osmEditedAt }),
    });
  }
  return withoutDuplicateOutlines(accepted);
}

/** OSM way edit metadata cannot postdate the source database snapshot.
 * Retain otherwise verified outlines, but never show a contradictory revision
 * as provenance. Allow five minutes for upstream clock skew.
 */
export function stripOsmRevisionsAfter(
  footprints: ProvidenceFootprint[],
  sourceAsOfMs: number,
): ProvidenceFootprint[] {
  const latestPossibleEdit = sourceAsOfMs + 5 * 60 * 1000;
  return footprints.map((footprint) => {
    if (!footprint.osmEditedAt ||
        Date.parse(footprint.osmEditedAt) <= latestPossibleEdit) return footprint;
    const withoutUnverifiableRevision = { ...footprint };
    delete withoutUnverifiableRevision.osmVersion;
    delete withoutUnverifiableRevision.osmEditedAt;
    return withoutUnverifiableRevision;
  });
}

/** Verify that API geometry still has a trustworthy source and recent fetch date.
 * Client clocks may differ by a few minutes, but a forged/far-future timestamp,
 * stale CDN response, or unrelated API payload must not be portrayed as current OSM.
 */
export function parseProvidenceFootprintSnapshot(value: unknown, now = Date.now()): {
  buildings: ProvidenceFootprint[]; fetchedAt: string; stale: boolean; osmBaseAt: string | null;
} | null {
  const data = object(value);
  // A partial-result warning is not a valid live snapshot, even if an
  // intermediary supplies otherwise valid geometry and freshness clocks.
  if (!data || 'remark' in data || data.schoolId !== 'pu' || data.source !== 'OpenStreetMap' ||
      // Dated reference metadata must never enter the live snapshot path.
      'kind' in data || 'observedDate' in data || 'expiresAt' in data ||
      'atomicSnapshot' in data || 'fieldVerified' in data ||
      typeof data.fetchedAt !== 'string' || typeof data.stale !== 'boolean' ||
      !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(data.fetchedAt) ||
      !Number.isFinite(now)) return null;
  const fetchedAtMs = Date.parse(data.fetchedAt);
  if (!Number.isFinite(fetchedAtMs) || new Date(fetchedAtMs).toISOString() !== data.fetchedAt) return null;
  // Fetch time is not the Overpass database replication time. Retain older
  // snapshots without this optional field, but reject misleading metadata.
  const osmBaseAt = data.osmBaseAt;
  if (osmBaseAt !== undefined && osmBaseAt !== null) {
    if (typeof osmBaseAt !== 'string' ||
        !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(osmBaseAt)) return null;
    const baseMs = Date.parse(osmBaseAt);
    if (!Number.isFinite(baseMs) ||
        new Date(baseMs).toISOString().replace('.000Z', 'Z') !== osmBaseAt ||
        baseMs > fetchedAtMs + 5 * 60 * 1000 ||
        baseMs > now + 5 * 60 * 1000 ||
        fetchedAtMs - baseMs > 48 * 60 * 60 * 1000) return null;
  }
  const ageMs = now - fetchedAtMs;
  const day = 24 * 60 * 60 * 1000;
  // Match both server expiry clocks: HTTP fetch age and, when supplied,
  // the older Overpass replication state. A CDN must not extend either one.
  if (ageMs >= 7 * day || ageMs < -5 * 60 * 1000 ||
      (typeof osmBaseAt === 'string' && now - Date.parse(osmBaseAt) >= 7 * day)) return null;
  // A revised OSM way must not appear newer than the map database that
  // supplied it. Without replication metadata, fall back to HTTP fetch time.
  // Inconsistent revision labels are removed; separately validated geometry
  // remains available, with its existing illustrative/sourced height caveats.
  const buildings = stripOsmRevisionsAfter(
    parseProvidenceFootprintResponse(data),
    typeof osmBaseAt === 'string' ? Date.parse(osmBaseAt) : fetchedAtMs,
  );
  if (!buildings.length) return null;
  return {
    buildings, fetchedAt: data.fetchedAt,
    // A response can be cached upstream even after its Overpass replication
    // timestamp passes the server's 48-hour freshness deadline. Do not trust
    // stale=false from an intermediary when the device can verify the age.
    stale: data.stale || ageMs >= day || (typeof osmBaseAt === 'string' &&
      now - Date.parse(osmBaseAt) >= 48 * 60 * 60 * 1000),
    osmBaseAt: typeof osmBaseAt === 'string' ? osmBaseAt : null,
  };
}

/** A refresh may reach a different server instance or a lagging CDN. Keep
 * the most recently accepted source clocks for this open map, independently
 * of whether the old geometry is still within its retention window.
 * Both inputs have already passed parseProvidenceFootprintSnapshot.
 */
export function canReplaceProvidenceSnapshot(
  previous: { fetchedAt: string; osmBaseAt: string | null } | null,
  next: { fetchedAt: string; osmBaseAt: string | null },
): boolean {
  if (previous === null) return true;
  if (Date.parse(next.fetchedAt) < Date.parse(previous.fetchedAt)) return false;
  return previous.osmBaseAt === null ||
    (next.osmBaseAt !== null && Date.parse(next.osmBaseAt) >= Date.parse(previous.osmBaseAt));
}
