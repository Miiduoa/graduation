import { NextResponse } from 'next/server';
import reference from '@/app/map/fixtures/providence-remaining-osm-reference-20261203.json';
import { parseProvidenceOsmFullWayExport } from '@/app/map/providenceFootprints';
import {
  REMAINING_REFERENCE_DATE, REMAINING_REFERENCE_EXPIRY, isProvidenceRemainingReferenceAvailable,
  parseProvidenceRemainingReference,
} from '@/app/map/providenceRemainingReference';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
const HEADERS = { 'Cache-Control': 'private, no-store' };

function unavailable(status: number) {
  return NextResponse.json({ error: 'Dated campus outline reference unavailable' }, {
    status, headers: HEADERS,
  });
}

// Public, bounded reference; no live network, account state or cache refresh.
export function GET() {
  const now = Date.now();
  if (!isProvidenceRemainingReferenceAvailable(now)) return unavailable(410);
  if (reference.observedDate !== REMAINING_REFERENCE_DATE) return unavailable(503);
  const payload = {
    schoolId: 'pu',
    source: 'OpenStreetMap',
    kind: 'historical-reference',
    observedDate: REMAINING_REFERENCE_DATE,
    expiresAt: REMAINING_REFERENCE_EXPIRY,
    atomicSnapshot: false,
    fieldVerified: false,
    attribution: '© OpenStreetMap contributors',
    attributionUrl: 'https://www.openstreetmap.org/copyright',
    license: 'https://opendatacommons.org/licenses/odbl/1-0/',
    buildings: parseProvidenceOsmFullWayExport(reference),
  };
  if (!parseProvidenceRemainingReference(payload, now)) return unavailable(503);
  return NextResponse.json(payload, { headers: HEADERS });
}
