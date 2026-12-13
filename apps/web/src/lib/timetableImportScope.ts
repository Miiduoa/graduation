export type TimetableImportCommittedScope = {
  owner: string;
  schoolId: string;
  ready: boolean;
  /** Opaque login-session token; never the raw context string. */
  sessionKey: string;
};

/** Fingerprint a session context for remount keys without exposing the secret. */
export function timetableImportSessionKey(context: string | null | undefined): string {
  if (!context) return '';
  let hash = 2166136261;
  for (let index = 0; index < context.length; index += 1)
    hash = Math.imul(hash ^ context.charCodeAt(index), 16777619);
  return `s${(hash >>> 0).toString(36)}`;
}

/** Remount key: owner, campus, readiness, and the opaque session key. */
export function timetableImportScopeIdentity(scope: TimetableImportCommittedScope): string {
  return `${scope.ready ? 'ready' : 'blocked'}:${scope.owner}:${scope.schoolId}:${scope.sessionKey}`;
}

export type TimetableImportReviewLease = {
  generation: () => number;
  enter: () => number;
  leave: () => number;
  isCurrent: (taken: number) => boolean;
};

export function createTimetableImportReviewLease(): TimetableImportReviewLease {
  let generation = 0;
  let alive = false;
  return {
    generation: () => generation,
    enter() {
      alive = true;
      generation += 1;
      return generation;
    },
    leave() {
      alive = false;
      generation += 1;
      return generation;
    },
    isCurrent(taken: number) {
      return alive && taken === generation;
    },
  };
}

export type TimetableImportScopeGuard = {
  generation: () => number;
  committed: () => TimetableImportCommittedScope;
  commit: (next: TimetableImportCommittedScope) => number;
  dispose: () => number;
  bindActive: (lease: TimetableImportReviewLease) => () => boolean;
};

/**
 * Two-layer generation fence: parent committed scope + review-local lease.
 * Bind at save/undo time so StrictMode setup/cleanup replay can mint a new lease
 * without permanently retiring later writes.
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
    bindActive(lease: TimetableImportReviewLease) {
      const parentTaken = generation;
      const reviewTaken = lease.generation();
      const scope = { ...committed };
      return () =>
        lease.isCurrent(reviewTaken) &&
        parentTaken === generation &&
        scope.ready &&
        committed.ready &&
        scope.owner === committed.owner &&
        scope.schoolId === committed.schoolId &&
        scope.sessionKey === committed.sessionKey;
    },
  };
}

/** layout-effect setup → cleanup → setup, as React StrictMode replays. */
export function replayTimetableImportLayoutEffects(
  guard: TimetableImportScopeGuard,
  lease: TimetableImportReviewLease,
  committed: TimetableImportCommittedScope,
) {
  guard.commit(committed);
  lease.enter();
  lease.leave();
  guard.dispose();
  lease.enter();
  guard.commit(committed);
}
