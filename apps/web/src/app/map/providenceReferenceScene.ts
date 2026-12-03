import type { ProvidenceFootprint } from './providenceFootprints';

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

  for (const batch of batches) {
    if (!batch || !/^\d{4}-\d{2}-\d{2}$/.test(batch.observedDate)) continue;
    const start = Date.parse(batch.observedDate + 'T00:00:00Z');
    if (!Number.isFinite(start) || new Date(start).toISOString().slice(0, 10) !== batch.observedDate ||
        batch.expiresAt !== start + 7 * DAY_MS || now < start || now >= batch.expiresAt) continue;
    for (const footprint of batch.buildings) {
      const id = footprint.poiId;
      if (!visiblePoiIds.has(id) || conflicts.has(id)) continue;
      // No implicit precedence if two independently audited batches claim one POI.
      // Withhold that volume rather than silently assigning a different source date.
      if (outlines.has(id)) {
        outlines.delete(id);
        conflicts.add(id);
        continue;
      }
      outlines.set(id, { footprint, observedDate: batch.observedDate, expiresAt: batch.expiresAt });
    }
  }
  return {
    outlines: [...outlines.values()],
    conflictingPoiIds: [...conflicts],
  };
}
