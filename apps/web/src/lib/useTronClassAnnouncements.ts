'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { TronClassAnnouncementDigest } from '@campus/shared/src/tronClassAnnouncementDigest';
import { isTronClassActorRevoked } from '@campus/shared/src/tronClassIntegration';
import { createTronClassClient, TronClassRequestError } from './tronClassIntegrationClient';
import type { TronClassConnection } from './tronClassIntegrationTypes';
import {
  captureTronClassSnapshotGuard,
  claimTronClassAnnouncementRead,
  getTronClassAnnouncementsRemainingMs,
  isTronClassAnnouncementReadInFlight,
  publishTronClassAnnouncements,
  readTronClassAnnouncements,
  shareTronClassAnnouncementRead,
  subscribeTronClassSnapshotInvalidation,
  type TronClassSnapshotScope,
} from './tronClassSnapshotContinuity';

export type TronClassAnnouncementsOptions = {
  session: { accountId: string; context: string } | null;
  /** A binding the caller has just verified with a status check; null hides every notice. */
  connection: TronClassConnection | null;
  /** Read automatically, at most once per binding and interval for the whole tab. */
  enabled: boolean;
  /** Do not start a read now (e.g. while coursework is being read). Display is unaffected. */
  deferred?: boolean;
  /** The school or nuni session was rejected: the caller should recheck its binding. */
  onRejected?: () => void;
};

export type TronClassAnnouncementsView = {
  phase: 'idle' | 'reading' | 'ready' | 'error';
  digest: TronClassAnnouncementDigest | null;
};

type Read = { scope: TronClassSnapshotScope; revision: string; controller: AbortController };
type State = { scope: TronClassSnapshotScope | null; revision: string | null; view: TronClassAnnouncementsView };

const idle: TronClassAnnouncementsView = { phase: 'idle', digest: null };
const reading: TronClassAnnouncementsView = { phase: 'reading', digest: null };
const failed: TronClassAnnouncementsView = { phase: 'error', digest: null };

/**
 * All-course TronClass notices for home views. Shares one read and one tab
 * memory entry per binding with every other view, like coursework, and never
 * writes browser storage. A failure only affects this list.
 */
export function useTronClassAnnouncements({
  session, connection, enabled, deferred = false, onRejected,
}: TronClassAnnouncementsOptions) {
  const accountId = session?.accountId ?? null;
  const context = session?.context ?? null;
  const scope = useMemo<TronClassSnapshotScope | null>(() => accountId && context
    ? { kind: 'platform', accountId, context, schoolId: 'pu' } : null, [accountId, context]);
  const live = enabled && scope && connection?.connected && connection.revision ? connection : null;
  const revision = live?.revision ?? null;
  const [state, setState] = useState<State>({ scope: null, revision: null, view: idle });
  // Bumped when a displayed digest expires, so the next read can be claimed.
  const [expiredAt, setExpiredAt] = useState(0);
  const mountedScope = useRef<TronClassSnapshotScope | null>(null);
  const active = useRef<Read | null>(null);
  const rejected = useRef(onRejected);
  useLayoutEffect(() => { rejected.current = onRejected; }, [onRejected]);

  const stop = useCallback(() => {
    active.current?.controller.abort();
    active.current = null;
  }, []);
  // A status recheck of the same binding does not interrupt a read; a new
  // identity, disabling the list or leaving the page does.
  useLayoutEffect(() => {
    mountedScope.current = scope;
    return () => {
      mountedScope.current = null;
      stop();
    };
  }, [scope, stop]);
  useEffect(() => { if (!enabled) stop(); }, [enabled, stop]);

  /** Only the mounted identity may change the list; late results of an earlier one are dropped. */
  const publish = useCallback((target: TronClassSnapshotScope, targetRevision: string | null,
    next: TronClassAnnouncementsView | ((previous: TronClassAnnouncementsView) => TronClassAnnouncementsView)) => {
    if (mountedScope.current !== target) return;
    setState(previous => ({
      scope: target, revision: targetRevision,
      view: typeof next === 'function'
        ? next(previous.scope === target && previous.revision === targetRevision ? previous.view : idle) : next,
    }));
  }, []);

  const start = useCallback((target: TronClassSnapshotScope, binding: TronClassConnection, manual: boolean): boolean => {
    const targetRevision = binding.revision;
    if (target.kind !== 'platform' || !targetRevision) return false;
    const running = active.current;
    if (running && running.scope === target && running.revision === targetRevision && !running.controller.signal.aborted) return true;
    if (!manual && !isTronClassAnnouncementReadInFlight(target, targetRevision) &&
      !claimTronClassAnnouncementRead(target, targetRevision)) return false;
    running?.controller.abort();
    const read: Read = { scope: target, revision: targetRevision, controller: new AbortController() };
    active.current = read;
    const guard = captureTronClassSnapshotGuard(target);
    const stillCurrent = () => active.current === read && !read.controller.signal.aborted && guard();
    const client = createTronClassClient({ kind: 'platform', context: target.context });
    void shareTronClassAnnouncementRead(target, targetRevision,
      async signal => client.announcements(targetRevision, signal), read.controller.signal)
      .then((digest) => {
        if (!stillCurrent()) return;
        active.current = null;
        // Display only what the shared tab memory accepted as current for this binding.
        // A view that joined another view's read finds the same digest already kept.
        const accepted = digest.revision === targetRevision &&
          (publishTronClassAnnouncements(target, targetRevision, digest) ||
            getTronClassAnnouncementsRemainingMs(target, digest) !== null);
        publish(target, targetRevision, accepted ? { phase: 'ready', digest } : failed);
      }, (error: unknown) => {
        if (!stillCurrent()) return;
        active.current = null;
        const code = error instanceof TronClassRequestError ? error.code : '';
        if (isTronClassActorRevoked(code)) {
          publish(target, targetRevision, idle);
          rejected.current?.();
          return;
        }
        publish(target, targetRevision, failed);
      });
    return true;
  }, [publish]);

  useEffect(() => {
    if (!scope) return;
    return subscribeTronClassSnapshotInvalidation(scope, () => {
      stop();
      publish(scope, null, idle);
    });
  }, [publish, scope, stop]);

  // Settle the list before paint once a binding is verified, so a recheck never
  // paints notices of a previous binding or an expired digest.
  useLayoutEffect(() => {
    if (!scope || !live || !revision) return;
    const cached = readTronClassAnnouncements(scope, live);
    if (cached) {
      publish(scope, revision, { phase: 'ready', digest: cached });
      return;
    }
    const running = active.current;
    const joined = running?.scope === scope && running.revision === revision && !running.controller.signal.aborted;
    if (joined || (!deferred && document.visibilityState !== 'hidden' && start(scope, live, false))) {
      publish(scope, revision, reading);
      return;
    }
    // Keep a failure of this binding visible until the next allowed read.
    publish(scope, revision, previous => previous.phase === 'error' ? previous : idle);
  }, [deferred, expiredAt, live, publish, revision, scope, start]);

  const view = live && state.scope === scope && state.revision === revision ? state.view : idle;
  const digest = view.digest;
  useEffect(() => {
    if (!scope || !digest) return;
    let timer: number | undefined;
    const check = () => {
      const remaining = getTronClassAnnouncementsRemainingMs(scope, digest);
      if (remaining === null) {
        setState(previous => previous.view.digest === digest ? { ...previous, view: idle } : previous);
        setExpiredAt(Date.now());
        return;
      }
      timer = window.setTimeout(check, Math.min(60_000, Math.max(1, remaining)));
    };
    timer = window.setTimeout(check, 0);
    return () => window.clearTimeout(timer);
  }, [digest, scope]);

  /** An explicit retry; not limited by the automatic interval (the server still is). */
  const reload = useCallback(() => {
    if (!scope || !live || !live.revision) return;
    if (start(scope, live, true)) publish(scope, live.revision, reading);
  }, [live, publish, scope, start]);

  return { view, reload };
}
