import { withoutDuplicateOutlines, type ProvidenceFootprint } from './providenceFootprints';

// Only pass results from the individual pinned reference parsers here.
// Keep dates on each outline: a composed scene is not an atomic or live snapshot.
export type DatedProvidenceBatch = {
  observedDate: string;
  expiresAt: number;
  buildings: readonly ProvidenceFootprint[];
};

export type DatedProvidenceOutline = {
  footprint: ProvidenceFootprint;
  observedDate: string;
  expiresAt: number;
};

const DAY_MS = 86_400_000;

export function composeProvidenceReferenceScene(
  schoolId: string,
  batches: readonly (DatedProvidenceBatch | null)[],
  visiblePoiIds: ReadonlySet<string>,
  now: number,
): { outlines: DatedProvidenceOutline[]; conflictingPoiIds: string[] } {
  const outlines = new Map<string, DatedProvidenceOutline>();
  const conflicts = new Set<string>();
  if (schoolId !== 'pu' || !Number.isFinite(now)) return { outlines: [], conflictingPoiIds: [] };

  const candidates: DatedProvidenceOutline[] = [];
  for (const batch of batches) {
    if (!batch || !/^\d{4}-\d{2}-\d{2}$/.test(batch.observedDate)) continue;
    const start = Date.parse(batch.observedDate + 'T00:00:00Z');
    if (!Number.isFinite(start) || new Date(start).toISOString().slice(0, 10) !== batch.observedDate ||
        batch.expiresAt !== start + 7 * DAY_MS || now < start || now >= batch.expiresAt) continue;
    for (const footprint of batch.buildings) {
      candidates.push({ footprint, observedDate: batch.observedDate, expiresAt: batch.expiresAt });
    }
  }

  // Each parser rejects identical geometry within its own batch. Apply that
  // same exact-ring check across the full eligible scene before visibility
  // filtering, so changing a filter cannot make a contradictory volume valid.
  const uniqueGeometry = new Set(withoutDuplicateOutlines(candidates.map(({ footprint }) => footprint)));
  for (const candidate of candidates) {
    const id = candidate.footprint.poiId;
    if (!visiblePoiIds.has(id) || conflicts.has(id)) continue;
    // No implicit precedence for a repeated POI or a polygon claimed by two
    // POIs. Keep their markers; never reveal hidden POI IDs in the result.
    if (!uniqueGeometry.has(candidate.footprint) || outlines.has(id)) {
      outlines.delete(id);
      conflicts.add(id);
      continue;
    }
    outlines.set(id, candidate);
  }
  return {
    outlines: [...outlines.values()],
    conflictingPoiIds: [...conflicts],
  };
}
