import { NextResponse } from 'next/server';
import { parseProvidenceHistoricalReference } from '@/app/map/providenceHistoricalReference';
import reference from '@/app/map/fixtures/providence-osm-reference-20261201.json';
import teachingReference from '@/app/map/fixtures/providence-teaching-osm-reference-20261201.json';
import {
  parseProvidenceOsmFullWayExport,
  parseProvidenceFootprintResponse,
} from '@/app/map/providenceFootprints';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

// Independent full-way exports are not an atomic Overpass snapshot. Keep
// this explicit reference contract separate from /api/public/campus-footprints
// so it cannot refresh its cache or masquerade as an up-to-date map.
const OBSERVED_DATE = '2026-12-01';
const OBSERVED_DAY_START = Date.parse(OBSERVED_DATE + 'T00:00:00Z');
const EXPIRES_AT = OBSERVED_DAY_START + 7 * 24 * 60 * 60 * 1000;
const HEADERS = { 'Cache-Control': 'private, no-store' };

function unavailable(status: number) {
  return NextResponse.json({ error: 'Dated campus outline reference unavailable' }, {
    status, headers: HEADERS,
  });
}

export function GET() {
  const now = Date.now();
  // Source exports record a day, not an exact collection timestamp. Bound
  // retention from the start of that day, not from deployment or API access.
  if (now < OBSERVED_DAY_START || now >= EXPIRES_AT) return unavailable(410);
  if (reference.observedDate !== OBSERVED_DATE ||
      teachingReference.observedDate !== OBSERVED_DATE) return unavailable(503);

  const first = parseProvidenceOsmFullWayExport(reference);
  const second = parseProvidenceOsmFullWayExport(teachingReference);
  if (first.length !== reference.sources.length ||
      second.length !== teachingReference.sources.length) return unavailable(503);

  const buildings = parseProvidenceFootprintResponse({
    schoolId: 'pu', buildings: [...first, ...second],
  });
  const sources = [...reference.sources, ...teachingReference.sources];
  if (buildings.length !== sources.length ||
      new Set(buildings.map((building) => building.poiId)).size !== sources.length ||
      buildings.some((building) => building.heightBasis !== 'illustrative' ||
        !sources.some((source) =>
          building.sourceUrl === `https://www.openstreetmap.org/way/${source.wayId}` &&
          building.osmVersion === source.version && building.osmEditedAt === source.editedAt))) {
    return unavailable(503);
  }

  const payload = {
    schoolId: 'pu',
    source: 'OpenStreetMap',
    kind: 'historical-reference',
    observedDate: OBSERVED_DATE,
    expiresAt: new Date(EXPIRES_AT).toISOString(),
    atomicSnapshot: false,
    fieldVerified: false,
    attribution: '© OpenStreetMap contributors',
    attributionUrl: 'https://www.openstreetmap.org/copyright',
    license: 'https://opendatacommons.org/licenses/odbl/1-0/',
    buildings,
  };
  // Independently valid geometry and matching way metadata do not prove the
  // exact dated node sequence: a node edit may leave the way version intact.
  // Enforce the same audited manifest on the server before publishing it.
  if (!parseProvidenceHistoricalReference(payload, now)) return unavailable(503);
  return NextResponse.json(payload, { headers: HEADERS });
}
