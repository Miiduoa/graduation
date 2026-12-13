export type TimetableImportCommittedScope = {
  owner: string;
  schoolId: string;
  ready: boolean;
};

/** Remount key for the whole import tree: owner, campus, and session readiness. */
export function timetableImportScopeIdentity(scope: TimetableImportCommittedScope): string {
  return `${scope.ready ? 'ready' : 'blocked'}:${scope.owner}:${scope.schoolId}`;
}

export type TimetableImportScopeGuard = {
  generation: () => number;
  committed: () => TimetableImportCommittedScope;
  commit: (next: TimetableImportCommittedScope) => number;
  dispose: () => number;
  capture: () => () => boolean;
};

/**
 * Generation fence for timetable import writes.
 * Captures stay invalid after owner change, school change, logout, unmount, and A→B→A.
 */
export function createTimetableImportScopeGuard(
  initial: TimetableImportCommittedScope,
): TimetableImportScopeGuard {
  let generation = 1;
  let committed: TimetableImportCommittedScope = { ...initial };

  const sameAs = (next: TimetableImportCommittedScope) =>
    timetableImportScopeIdentity(next) === timetableImportScopeIdentity(committed);

  return {
    generation: () => generation,
    committed: () => ({ ...committed }),
    commit(next: TimetableImportCommittedScope) {
      if (sameAs(next)) {
        committed = { ...next };
        return generation;
      }
      committed = { ...next };
      generation += 1;
      return generation;
    },
    dispose() {
      generation += 1;
      return generation;
    },
    capture() {
      const taken = generation;
      const scope = { ...committed };
      return () =>
        taken === generation &&
        scope.ready &&
        committed.ready &&
        scope.owner === committed.owner &&
        scope.schoolId === committed.schoolId;
    },
  };
}
