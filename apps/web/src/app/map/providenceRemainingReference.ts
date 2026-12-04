import { parseProvidenceFootprintResponse, type ProvidenceFootprint } from './providenceFootprints';

// Separate December 3 full-way exports; not a live or atomic snapshot.
// © OpenStreetMap contributors, ODbL 1.0.
// Update this independently pinned manifest only after auditing new source exports.
export const REMAINING_REFERENCE_DATE = '2026-12-03';
const START = Date.parse(REMAINING_REFERENCE_DATE + 'T00:00:00Z');
const EXPIRES = START + 7 * 24 * 60 * 60 * 1000;
export const REMAINING_REFERENCE_EXPIRY = new Date(EXPIRES).toISOString();
const EXPECTED = new Map<string, readonly [number, string, string]>([
  ["pu-zhishan", [3, "2018-04-02T09:27:18Z", '[[120.5796448,24.2285958],[120.5795054,24.2282216],[120.579616,24.2281874],[120.5795819,24.2280957],[120.5795257,24.2281132],[120.57942,24.2278294],[120.5798463,24.2276973],[120.5801256,24.2284468]]']],
  ["pu-chapel", [3, "2020-08-27T14:23:14Z", '[[120.5814581,24.2282969],[120.5813909,24.2283136],[120.5812992,24.2280081],[120.5815206,24.2279528],[120.5815947,24.2281995],[120.5816893,24.2281758],[120.5817304,24.2283125],[120.5814814,24.2283747]]']],
  ["pu-monastery", [2, "2020-08-27T14:23:14Z", '[[120.5822372,24.2280199],[120.5822576,24.2276256],[120.5827584,24.2276471],[120.582738,24.2280414]]']],
  ["pu-jingyuan", [3, "2019-03-07T11:59:21Z", '[[120.5813626,24.2276318],[120.5813745,24.2273855],[120.5817772,24.2274017],[120.5817653,24.227648]]']],
  ["pu-yiyuan", [2, "2019-03-07T11:59:22Z", '[[120.5794481,24.2273079],[120.579372,24.2270669],[120.5796381,24.226997],[120.5797142,24.2272381]]']],
  ["pu-sigao", [3, "2021-07-01T10:08:45Z", '[[120.5820928,24.2291642],[120.5820859,24.2291445],[120.5819704,24.229178],[120.5819626,24.2291555],[120.5817818,24.229208],[120.581774,24.2291858],[120.5816984,24.2292077],[120.581676,24.2291436],[120.5817483,24.2291226],[120.5817179,24.2290355],[120.5820452,24.2289404],[120.5820626,24.2289901],[120.5823295,24.2289126],[120.5823379,24.2289366],[120.5824037,24.2289175],[120.5824449,24.2290352],[120.5824062,24.2290464],[120.5824147,24.2290708]]']],
  ["pu-gym", [3, "2019-01-23T17:44:38Z", '[[120.5806955,24.2295787],[120.5816128,24.2293432],[120.5814692,24.228878],[120.5813396,24.2289113],[120.5813078,24.2288082],[120.5810612,24.2288715],[120.5810531,24.2288452],[120.580512,24.2289842]]']],
  ["pu-pool", [4, "2019-01-23T17:44:38Z", '[[120.5801828,24.2297487],[120.580021,24.2291874],[120.5803525,24.2290902],[120.5805222,24.2296624]]']],
]);

export function hasProvidenceRemainingOutline(poiId: string): boolean {
  return EXPECTED.has(poiId);
}

export function isProvidenceRemainingReferenceAvailable(now = Date.now()): boolean {
  return Number.isFinite(now) && now >= START && now < EXPIRES;
}

export function parseProvidenceRemainingReference(value: unknown, now = Date.now()): {
  observedDate: string; expiresAt: number; buildings: ProvidenceFootprint[];
} | null {
  if (!isProvidenceRemainingReferenceAvailable(now) || !value || typeof value !== 'object' || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  if (data.schoolId !== 'pu' || data.source !== 'OpenStreetMap' ||
      data.kind !== 'historical-reference' || data.observedDate !== REMAINING_REFERENCE_DATE ||
      data.expiresAt !== REMAINING_REFERENCE_EXPIRY || data.atomicSnapshot !== false ||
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
  return { observedDate: REMAINING_REFERENCE_DATE, expiresAt: EXPIRES, buildings };
}
