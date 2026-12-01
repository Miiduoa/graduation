import { parseProvidenceFootprintResponse, type ProvidenceFootprint } from './providenceFootprints';

const OBSERVED_DATE = '2026-12-01';
const START = Date.parse(OBSERVED_DATE + 'T00:00:00Z');
const EXPIRES = START + 7 * 24 * 60 * 60 * 1000;
const EXPECTED_IDS = new Set(['pu-zhugu', 'pu-library', 'pu-renyuan', 'pu-boduo', 'pu-wenxing', 'pu-siyuan']);

export type ProvidenceHistoricalReference = {
  observedDate: string;
  expiresAt: number;
  buildings: ProvidenceFootprint[];
};

export function isProvidenceReferenceAvailable(now = Date.now()): boolean {
  return Number.isFinite(now) && now >= START && now < EXPIRES;
}

// React reads the primitive snapshot via useSyncExternalStore rather than
// consulting wall-clock time during render. Wake only at a window boundary
// (at most daily before it), and reconcile after suspended tabs return.
export function subscribeProvidenceReferenceAvailability(notify: () => void): () => void {
  let timer: number | undefined;
  const synchronize = () => {
    if (timer !== undefined) window.clearTimeout(timer);
    timer = undefined;
    const now = Date.now();
    const boundary = now < START ? START : now < EXPIRES ? EXPIRES : null;
    if (boundary !== null) {
      timer = window.setTimeout(synchronize, Math.min(24 * 60 * 60 * 1000, Math.max(1, boundary - now)));
    }
    notify();
  };
  window.addEventListener('pageshow', synchronize);
  window.addEventListener('focus', synchronize);
  document.addEventListener('visibilitychange', synchronize);
  synchronize();
  return () => {
    if (timer !== undefined) window.clearTimeout(timer);
    window.removeEventListener('pageshow', synchronize);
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
      'fetchedAt' in data || 'osmBaseAt' in data || 'stale' in data ||
      !Array.isArray(data.buildings) || data.buildings.length !== EXPECTED_IDS.size) return null;
  const buildings = parseProvidenceFootprintResponse(data);
  if (buildings.length !== EXPECTED_IDS.size ||
      new Set(buildings.map((building) => building.poiId)).size !== EXPECTED_IDS.size ||
      buildings.some((building) => !EXPECTED_IDS.has(building.poiId) ||
        building.heightBasis !== 'illustrative' || !building.osmVersion || !building.osmEditedAt ||
        Date.parse(building.osmEditedAt) >= START + 24 * 60 * 60 * 1000)) return null;
  return { observedDate: OBSERVED_DATE, expiresAt: EXPIRES, buildings };
}
