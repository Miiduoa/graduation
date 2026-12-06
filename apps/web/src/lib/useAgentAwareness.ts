'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { NuniError } from '@campus/shared/src/nuni';
import type { AgentAwarenessSnapshot } from '@campus/shared/src/agentAwareness';
import {
  agentAwarenessErrorMessage,
  agentAwarenessScopeKey,
  isAgentAwarenessScope,
  readAgentAwareness,
  refreshAgentAwarenessSources,
  subscribeAgentAwarenessChange,
  type AgentAwarenessScope,
} from './agentAwarenessClient';

const POLL_MS = 60_000;
const MAX_AGE_MS = 5 * 60_000;
type Identity = { scope: AgentAwarenessScope | null; key: string | null };
type SnapshotState = {
  snapshot: AgentAwarenessSnapshot | null;
  loading: boolean;
  stale: boolean;
  error: string;
};
const EMPTY: SnapshotState = { snapshot: null, loading: false, stale: true, error: '' };
export type AgentAwarenessRefresh = { sources?: boolean };
type Controls = { identity: Identity; refresh(options?: AgentAwarenessRefresh): Promise<AgentAwarenessSnapshot | null> };

export type AgentAwarenessState = SnapshotState & {
  scopeKey: string | null;
  refresh(options?: AgentAwarenessRefresh): Promise<AgentAwarenessSnapshot | null>;
};

/** Reads durable server observations. The browser does not run source scans or deliver reminders. */
export function useAgentAwareness(scope: AgentAwarenessScope | null): AgentAwarenessState {
  const context = scope?.context ?? null;
  const accountId = scope?.accountId ?? null;
  const schoolId = scope?.schoolId ?? null;
  const identity = useMemo<Identity>(() => {
    const candidate = context !== null && accountId !== null && schoolId !== null
      ? { context, accountId, schoolId } : null;
    return isAgentAwarenessScope(candidate)
      ? { scope: candidate, key: agentAwarenessScopeKey(candidate) }
      : { scope: null, key: null };
  }, [context, accountId, schoolId]);
  const controls = useRef<Controls | null>(null);
  const [view, setView] = useState<SnapshotState & { identity: Identity | null }>({ ...EMPTY, identity: null });

  useEffect(() => {
    const target = identity.scope;
    if (!target) return;
    let disposed = false;
    let authBlocked = false;
    let snapshot: AgentAwarenessSnapshot | null = null;
    let stale = true;
    let inFlight: { controller: AbortController; promise: Promise<AgentAwarenessSnapshot | null>; sources: boolean } | null = null;
    let expiry: ReturnType<typeof setTimeout> | undefined;
    let changedTimer: ReturnType<typeof setTimeout> | undefined;
    const control: Controls = { identity, refresh: (options) => load(true, options?.sources === true) };
    controls.current = control;
    const active = () => !disposed && controls.current === control;
    const available = () => document.visibilityState === 'visible' && navigator.onLine !== false;
    const publish = (next: SnapshotState) => {
      if (active()) setView({ ...next, identity });
    };
    const stop = () => {
      const pending = inFlight;
      inFlight = null;
      pending?.controller.abort();
    };
    const expire = () => {
      if (!active()) return;
      stale = true;
      setView(previous => previous.identity === identity ? { ...previous, stale: true } : previous);
    };

    async function load(manual = false, sources = false): Promise<AgentAwarenessSnapshot | null> {
      if (!active() || !available() || (!manual && authBlocked)) return null;
      if (inFlight) {
        if (!sources || inFlight.sources) return inFlight.promise;
        stop();
      }
      if (manual) authBlocked = false;
      const controller = new AbortController();
      const current = () => active() && inFlight?.controller === controller && !controller.signal.aborted;
      // Source data is useful only with its last successful scope check. Existing
      // contents remain marked stale during revalidation, never newly observed.
      publish({ snapshot, loading: true, stale, error: '' });
      const promise = Promise.resolve().then(async () => {
        if (!current()) return null;
        try {
          const next = await (sources ? refreshAgentAwarenessSources : readAgentAwareness)(target!, controller.signal);
          if (!current()) return null;
          snapshot = next;
          stale = false;
          if (expiry !== undefined) clearTimeout(expiry);
          const serverNow = Date.parse(next.serverTime);
          const boundaries = [
            ...next.sources.flatMap(source => source.validUntil ? [Date.parse(source.validUntil)] : []),
            ...next.observations.map(observation => Date.parse(observation.validUntil)),
            ...next.notifications.map(notification => Date.parse(notification.validUntil)),
          ].filter(time => time > serverNow);
          expiry = setTimeout(expire, Math.min(MAX_AGE_MS, ...boundaries.map(time => time - serverNow)));
          publish({ snapshot: next, loading: false, stale: false, error: '' });
          return next;
        } catch (error) {
          if (!current()) return null;
          authBlocked = error instanceof NuniError && (error.status === 401 || error.status === 403 || error.code === 'SESSION_CHANGED');
          // A failed authority/read check cannot keep displaying private source rows.
          snapshot = null;
          stale = true;
          publish({ snapshot: null, loading: false, stale: true, error: agentAwarenessErrorMessage(error) });
          return null;
        } finally {
          if (inFlight?.controller === controller) inFlight = null;
        }
      });
      inFlight = { controller, promise, sources };
      return promise;
    }

    const changed = () => {
      if (!active()) return;
      stop();
      snapshot = null;
      stale = true;
      publish({ ...EMPTY });
      if (changedTimer !== undefined) clearTimeout(changedTimer);
      changedTimer = setTimeout(() => { void load(); }, 100);
    };
    const visibility = () => {
      if (available()) void load();
      else {
        stop();
        expire();
        setView(previous => previous.identity === identity ? { ...previous, loading: false } : previous);
      }
    };
    const unsubscribe = subscribeAgentAwarenessChange(target, changed);
    document.addEventListener('visibilitychange', visibility);
    window.addEventListener('pageshow', visibility);
    window.addEventListener('online', visibility);
    window.addEventListener('offline', visibility);
    const interval = setInterval(() => { void load(); }, POLL_MS);
    void load();
    return () => {
      disposed = true;
      stop();
      if (controls.current === control) controls.current = null;
      if (expiry !== undefined) clearTimeout(expiry);
      if (changedTimer !== undefined) clearTimeout(changedTimer);
      clearInterval(interval);
      unsubscribe();
      document.removeEventListener('visibilitychange', visibility);
      window.removeEventListener('pageshow', visibility);
      window.removeEventListener('online', visibility);
      window.removeEventListener('offline', visibility);
    };
  }, [identity]);

  const refresh = useCallback((options?: AgentAwarenessRefresh) => {
    const current = controls.current;
    return current?.identity === identity ? current.refresh(options) : Promise.resolve(null);
  }, [identity]);
  const visible = view.identity === identity ? view : EMPTY;
  return { snapshot: visible.snapshot, loading: visible.loading, stale: visible.stale, error: visible.error, scopeKey: identity.key, refresh };
}
