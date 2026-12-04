import { parseProvidenceFootprintResponse, type ProvidenceFootprint } from './providenceFootprints';

const OBSERVED_DATE = '2026-12-01';
const START = Date.parse(OBSERVED_DATE + 'T00:00:00Z');
const EXPIRES = START + 7 * 24 * 60 * 60 * 1000;
// Bind each dated reference to its audited way revision and exact ordered outline.
// Derived from the two 2026-12-01 full-way exports; no rounding or node reordering.
// © OpenStreetMap contributors, ODbL 1.0 (https://www.openstreetmap.org/copyright).
// Update this manifest together with the original source exports when refreshing.
const EXPECTED_REVISIONS = new Map<string, readonly [number, string, string]>([
  ['pu-zhugu', [6, '2019-01-23T17:44:38Z', '[[120.583186,24.2272538],[120.5832036,24.2267462],[120.5835664,24.2267599],[120.5836482,24.2267477],[120.5836819,24.2267208],[120.583691,24.2265952],[120.5839886,24.2266163],[120.5839462,24.2272823]]']],
  ['pu-library', [2, '2014-01-09T05:25:01Z', '[[120.5811588,24.2264394],[120.5815753,24.2264604],[120.5815956,24.2261251],[120.5811791,24.2261041]]']],
  ['pu-renyuan', [4, '2018-04-02T09:27:17Z', '[[120.5793656,24.2268661],[120.5807706,24.2269569],[120.5807801,24.226835],[120.5800765,24.2267895],[120.5800809,24.2267329],[120.5804758,24.2267585],[120.580496,24.2265004],[120.5801121,24.2264754],[120.5801185,24.2263938],[120.5803484,24.2264088],[120.5803589,24.2262751],[120.5801625,24.2262623],[120.5801919,24.2258883],[120.5799454,24.2258722],[120.5799139,24.2262741],[120.5793627,24.2262381],[120.5793544,24.2263431],[120.579973,24.2263834],[120.5799671,24.2264581],[120.5796388,24.2264368],[120.5796181,24.2267025],[120.5799499,24.226724],[120.5799448,24.2267894],[120.5793744,24.2267525]]']],
  ['pu-boduo', [5, '2018-04-02T09:27:17Z', '[[120.5803001,24.2261581],[120.5803071,24.2258283],[120.5805279,24.2258322],[120.580531,24.2256856],[120.5809176,24.2256924],[120.5809111,24.2259961],[120.5809981,24.2259976],[120.580995,24.2261454],[120.5808704,24.2261432],[120.5808642,24.2264335],[120.5806453,24.2264296],[120.5806475,24.2263273],[120.5805318,24.2263252],[120.580534,24.2262221]]']],
  ['pu-wenxing', [3, '2018-04-02T09:27:17Z', '[[120.5807783,24.2270432],[120.5815791,24.2270993],[120.5815992,24.2268607],[120.5808354,24.2268072],[120.5808255,24.2269244],[120.5807885,24.2269218]]']],
  ['pu-siyuan', [3, '2018-04-02T09:27:17Z', '[[120.5818698,24.2269579],[120.582035,24.226969],[120.5820245,24.2270977],[120.582473,24.2271154],[120.5824888,24.2270084],[120.5828037,24.2270297],[120.5828216,24.2268103],[120.5818869,24.226747]]']],
]);

// Share the same audited manifest with the UI so an uncovered filter never
// offers a download that cannot display any historical outline.
export function hasProvidenceHistoricalOutline(poiId: string): boolean {
  return EXPECTED_REVISIONS.has(poiId);
}

export type ProvidenceHistoricalReference = {
  observedDate: string;
  expiresAt: number;
  buildings: ProvidenceFootprint[];
};

export function isProvidenceReferenceAvailable(now = Date.now()): boolean {
  return Number.isFinite(now) && now >= START && now < EXPIRES;
}

// React reads the primitive snapshot via useSyncExternalStore rather than
// consulting wall-clock time during render. While the reference is eligible,
// recheck at most every 30 seconds in a visible tab: a device clock jump can
// cross the expiry boundary without firing the original elapsed-time timer.
// Do not use a 60s cap here: live OSM cooldown and soft-deadline timers also
// arm exactly one minute, and this subscription must not collide with them.
// Pause timers in hidden tabs; visibility/focus/pageshow reconcile on return.
const VISIBLE_CLOCK_RECHECK_MS = 30_000;
export function subscribeProvidenceReferenceAvailability(notify: () => void, start = START, expires = EXPIRES): () => void {
  let timer: number | undefined;
  let suspended = false;
  let disposed = false;
  const cancelTimer = () => {
    if (timer !== undefined) window.clearTimeout(timer);
    timer = undefined;
  };
  const synchronize = () => {
    // Safari can emit pagehide while document.hidden is still false.
    // A queued tick or focus event must not re-arm work in the suspended page.
    if (disposed || suspended) return;
    cancelTimer();
    const now = Date.now();
    const boundary = now < start ? start : now < expires ? expires : null;
    if (boundary !== null && !document.hidden) {
      const maxDelay = now >= start ? VISIBLE_CLOCK_RECHECK_MS : 24 * 60 * 60 * 1000;
      timer = window.setTimeout(synchronize, Math.min(maxDelay, Math.max(1, boundary - now)));
    }
    notify();
  };
  const onPageHide = () => {
    suspended = true;
    cancelTimer();
  };
  const onPageShow = () => {
    suspended = false;
    synchronize();
  };
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);
  window.addEventListener('focus', synchronize);
  document.addEventListener('visibilitychange', synchronize);
  synchronize();
  return () => {
    disposed = true;
    cancelTimer();
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('pageshow', onPageShow);
    window.removeEventListener('focus', synchronize);
    document.removeEventListener('visibilitychange', synchronize);
  };
}

// The bundled, non-atomic reference is not an accepted live snapshot. Validate
// the original retention window independently of server or browser caching.
export function parseProvidenceHistoricalReference(
  value: unknown, now = Date.now(),
): ProvidenceHistoricalReference | null {
  if (!isProvidenceReferenceAvailable(now) || !value || typeof value !== 'object' || Array.isArray(value)) return null;
  const data = value as Record<string, unknown>;
  if (data.schoolId !== 'pu' || data.source !== 'OpenStreetMap' ||
      data.kind !== 'historical-reference' || data.observedDate !== OBSERVED_DATE ||
      data.expiresAt !== new Date(EXPIRES).toISOString() ||
      data.atomicSnapshot !== false || data.fieldVerified !== false ||
      data.attribution !== '© OpenStreetMap contributors' ||
      data.attributionUrl !== 'https://www.openstreetmap.org/copyright' ||
      data.license !== 'https://opendatacommons.org/licenses/odbl/1-0/' ||
      'fetchedAt' in data || 'osmBaseAt' in data || 'stale' in data || 'remark' in data ||
      !Array.isArray(data.buildings) || data.buildings.length !== EXPECTED_REVISIONS.size) return null;
  const buildings = parseProvidenceFootprintResponse(data);
  if (buildings.length !== EXPECTED_REVISIONS.size ||
      new Set(buildings.map((building) => building.poiId)).size !== EXPECTED_REVISIONS.size ||
      buildings.some((building) => {
        const expected = EXPECTED_REVISIONS.get(building.poiId);
        return !expected || building.heightBasis !== 'illustrative' ||
          building.osmVersion !== expected[0] || building.osmEditedAt !== expected[1] ||
          JSON.stringify(building.outline) !== expected[2];
      })) return null;
  return { observedDate: OBSERVED_DATE, expiresAt: EXPIRES, buildings };
}
