import { NextResponse } from 'next/server';
import reference from '@/app/map/fixtures/providence-east-teaching-osm-reference-20261203.json';
import { parseProvidenceOsmFullWayExport } from '@/app/map/providenceFootprints';
import {
  EAST_REFERENCE_DATE, EAST_REFERENCE_EXPIRY, isProvidenceEastReferenceAvailable,
  parseProvidenceEastReference,
} from '@/app/map/providenceEastReference';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const HEADERS = { 'Cache-Control': 'private, no-store' };

function unavailable(status: number) {
  return NextResponse.json({ error: 'Dated campus outline reference unavailable' }, {
    status, headers: HEADERS,
  });
}

// Separate dated batch. No live fetch, user/account state or cache refresh.
export function GET() {
  const now = Date.now();
  if (!isProvidenceEastReferenceAvailable(now)) return unavailable(410);
  if (reference.observedDate !== EAST_REFERENCE_DATE) return unavailable(503);
  const payload = {
    schoolId: 'pu',
    source: 'OpenStreetMap',
    kind: 'historical-reference',
    observedDate: EAST_REFERENCE_DATE,
    expiresAt: EAST_REFERENCE_EXPIRY,
    atomicSnapshot: false,
    fieldVerified: false,
    attribution: '© OpenStreetMap contributors',
    attributionUrl: 'https://www.openstreetmap.org/copyright',
    license: 'https://opendatacommons.org/licenses/odbl/1-0/',
    buildings: parseProvidenceOsmFullWayExport(reference),
  };
  // Revalidate exact geometry, identities and source revisions before serving.
  if (!parseProvidenceEastReference(payload, now)) return unavailable(503);
  return NextResponse.json(payload, { headers: HEADERS });
}
