import { parseProvidenceFootprintResponse, type ProvidenceFootprint } from './providenceFootprints';

import { subscribeProvidenceReferenceAvailability } from './providenceHistoricalReference';

// Independent December 3 full-way exports. Do not extend the December 1
// reference window or treat either batch as a live or atomic snapshot.
// © OpenStreetMap contributors, ODbL 1.0.
export const EAST_REFERENCE_DATE = '2026-12-03';
const START = Date.parse(EAST_REFERENCE_DATE + 'T00:00:00Z');
const EXPIRES = START + 7 * 24 * 60 * 60 * 1000;
export const EAST_REFERENCE_EXPIRY = new Date(EXPIRES).toISOString();
const EXPECTED = new Map<string, readonly [number, string, string]>([
  ['pu-gelun', [5, '2018-04-02T09:27:18Z', '[[120.5829864,24.2263631],[120.5829979,24.2261966],[120.582934,24.2261929],[120.5829429,24.2260643],[120.5832029,24.2260792],[120.5832074,24.2260144],[120.5833351,24.2259852],[120.5837225,24.2260237],[120.5838121,24.2261662],[120.5837953,24.2264095]]']],
  ['pu-fangji', [3, '2018-04-02T09:27:18Z', '[[120.5833819,24.2282112],[120.5834186,24.2278224],[120.5833905,24.2278122],[120.5834013,24.2277118],[120.5833065,24.2277034],[120.5833232,24.2275477],[120.5835284,24.2274955],[120.5837114,24.2275099],[120.5836434,24.2282317]]']],
  ['pu-jingan', [3, '2018-04-02T09:27:18Z', '[[120.5820996,24.2264071],[120.5825596,24.2264382],[120.58255,24.2265567],[120.5828334,24.2265759],[120.5828461,24.22642],[120.5826901,24.2264095],[120.582716,24.2260827],[120.582606,24.2260368],[120.5825749,24.2259065],[120.58176,24.2258511],[120.5817543,24.2259205],[120.5819283,24.2259323],[120.5819028,24.2262455],[120.5821116,24.2262596]]']],
]);

export function hasProvidenceEastOutline(poiId: string): boolean {
  return EXPECTED.has(poiId);
}

export function subscribeProvidenceEastReferenceAvailability(notify: () => void): () => void {
  return subscribeProvidenceReferenceAvailability(notify, START, EXPIRES);
}

export function isProvidenceEastReferenceAvailable(now = Date.now()): boolean {
  return Number.isFinite(now) && now >= START && now < EXPIRES;
}

export function parseProvidenceEastReference(value: unknown, now = Date.now()): {
  observedDate: string; expiresAt: number; buildings: ProvidenceFootprint[];
} | null {
  if (!isProvidenceEastReferenceAvailable(now) || !value || typeof value !== 'object' || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  if (data.schoolId !== 'pu' || data.source !== 'OpenStreetMap' ||
      data.kind !== 'historical-reference' || data.observedDate !== EAST_REFERENCE_DATE ||
      data.expiresAt !== EAST_REFERENCE_EXPIRY || data.atomicSnapshot !== false ||
      data.fieldVerified !== false || data.attribution !== '© OpenStreetMap contributors' ||
      data.attributionUrl !== 'https://www.openstreetmap.org/copyright' ||
      data.license !== 'https://opendatacommons.org/licenses/odbl/1-0/' ||
      'fetchedAt' in data || 'osmBaseAt' in data || 'stale' in data || 'remark' in data ||
      !Array.isArray(data.buildings) || data.buildings.length !== EXPECTED.size) return null;
  const buildings = parseProvidenceFootprintResponse(data);
  if (buildings.length !== EXPECTED.size ||
      new Set(buildings.map((building) => building.poiId)).size !== EXPECTED.size ||
      buildings.some((building) => {
        const expected = EXPECTED.get(building.poiId);
        return !expected || building.heightBasis !== 'illustrative' ||
          building.osmVersion !== expected[0] || building.osmEditedAt !== expected[1] ||
          JSON.stringify(building.outline) !== expected[2];
      })) return null;
  return { observedDate: EAST_REFERENCE_DATE, expiresAt: EXPIRES, buildings };
}
