'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { keepsTronClassConnectEntry } from '@campus/shared/src/tronClassIntegration';
import { createTronClassClient, tronClassErrorMessage, TronClassRequestError } from './tronClassIntegrationClient';
import type { TronClassConnection, TronClassHomeworkItem, TronClassSnapshot } from './tronClassIntegrationTypes';
import {
  captureTronClassSnapshotGuard,
  invalidateTronClassSnapshot,
  isTronClassSyncInFlight,
  getTronClassSnapshotRemainingMs,
  claimTronClassAutoSync,
  publishTronClassSnapshot,
  readTronClassSnapshot,
  shareTronClassSync,
  subscribeTronClassSnapshotInvalidation,
  type TronClassSnapshotScope,
} from './tronClassSnapshotContinuity';

export type TronClassCourseworkOptions = {
  session: { accountId: string; context: string } | null;
  schoolId: string | null;
  paused?: boolean;
  onSessionInvalidated?: () => void;
  /**
   * Read the school automatically once the connection is verified and no
   * current snapshot exists, instead of waiting for a button press. Shared
   * with other views (one read per binding) and limited per interval.
   */
  autoRead?: boolean;
};

export type TronClassCourseworkView = {
  phase: 'disabled' | 'checking' | 'ready' | 'reading' | 'disconnected' | 'error';
  connection: TronClassConnection | null;
  snapshot: TronClassSnapshot | null;
  message: string;
  reconnect: boolean;
};
const initialView: TronClassCourseworkView = { phase: 'checking', connection: null, snapshot: null, message: '', reconnect: false };
const disabledView: TronClassCourseworkView = { ...initialView, phase: 'disabled' };

function expired(connection: TronClassConnection) {
  return connection.expiresAt !== null && Date.parse(connection.expiresAt) <= Date.now();
}
function checkedSnapshot(snapshot: TronClassSnapshot): TronClassSnapshot {
  const courses = new Set(snapshot.courses.map(course => course.id));
  const unique = new Map<string, TronClassHomeworkItem>();
  for (const item of snapshot.homework) {
    const key = `${item.courseId}:${item.id}`;
    const previous = unique.get(key);
    if (!courses.has(item.courseId) || !Number.isSafeInteger(item.courseId) || item.courseId <= 0 ||
      !Number.isSafeInteger(item.id) || item.id <= 0 ||
      (previous && (previous.title !== item.title || previous.deadline !== item.deadline ||
        previous.submitted !== item.submitted))) {
      throw new TronClassRequestError('TRONCLASS_SOURCE_MISMATCH', '這次作業來源無法核對，請重新讀取或到玩課雲確認。');
    }
    if (!previous) unique.set(key, item);
  }
  return { ...snapshot, homework: [...unique.values()] };
}

/**
 * One read lifecycle for home and calendar. Only a freshly checked platform
 * binding can restore dated all-course data. External school reads remain an
 * explicit user action; this hook never grants submission or agent permissions.
 */
export function useTronClassCoursework({ session, schoolId, paused, onSessionInvalidated, autoRead = false }: TronClassCourseworkOptions) {
  const accountId = session?.accountId ?? null;
  const context = session?.context ?? null;
  const enabled = !!accountId && !!context && schoolId === 'pu' && !paused;
  const client = useMemo(() => enabled && context
    ? createTronClassClient({ kind: 'platform', context }) : null, [enabled, context]);
  const snapshotScope = useMemo<TronClassSnapshotScope | null>(() =>
    enabled && accountId && context
      ? { kind: 'platform', accountId, context, schoolId: 'pu' } : null,
  [enabled, accountId, context]);
  const [state, setState] = useState<{ scope: TronClassSnapshotScope | null; view: TronClassCourseworkView }>(
    () => ({ scope: null, view: initialView }),
  );
  // Hide a previous identity during render, before effects can run. The scope
  // object also fences an away-and-back transition with identical credentials.
  const view = !snapshotScope ? disabledView : state.scope === snapshotScope ? state.view : initialView;
  const currentView = useRef<TronClassCourseworkView>(initialView);
  const activeScope = useRef<TronClassSnapshotScope | null>(null);
  const mounted = useRef(false);
  const request = useRef<AbortController | null>(null);
  const knownRevision = useRef<string | null>(null);
  // A local status read only checks the binding's lifetime, not the upstream cookie.
  const rejectedRevision = useRef<string | null>(null);
  const invalidated = useRef(onSessionInvalidated);
  useLayoutEffect(() => { invalidated.current = onSessionInvalidated; }, [onSessionInvalidated]);
  const publish = useCallback((next: TronClassCourseworkView) => {
    if (activeScope.current !== snapshotScope) return;
    currentView.current = next;
    setState({ scope: snapshotScope, view: next });
  }, [snapshotScope]);
  useLayoutEffect(() => {
    activeScope.current = snapshotScope;
    mounted.current = snapshotScope !== null;
    currentView.current = initialView;
    knownRevision.current = null;
    rejectedRevision.current = null;
    publish(snapshotScope ? initialView : disabledView);
    return () => {
      mounted.current = false;
      activeScope.current = null;
      request.current?.abort();
      request.current = null;
    };
  }, [publish, snapshotScope]);

  const load = useCallback(async (read: boolean) => {
    // All callers share the same in-flight lifecycle; a passive status check
    // must not cancel a manual refresh (including callers outside focus events).
    // Direct callers must obey the same privacy boundary as visibility handlers.
    if (!client || !snapshotScope || activeScope.current !== snapshotScope || !mounted.current || request.current ||
      document.visibilityState === 'hidden') return;
    const previous = currentView.current;
    const expectedRevision = read ? previous.connection?.revision : null;
    if (read && (!expectedRevision || previous.phase !== 'ready')) return;
    const controller = new AbortController();
    request.current = controller;
    let snapshotCurrent = captureTronClassSnapshotGuard(snapshotScope);
    const active = () => mounted.current && activeScope.current === snapshotScope &&
      request.current === controller && !controller.signal.aborted && snapshotCurrent();
    // The previous deadline is not evidence about the pending status response.
    // Do not expose it or let its timer abort a fresh binding verification.
    let connection: TronClassConnection | null = null;
    let bindingVerified = false;
    // An automatic read reports its result exactly like an explicit one.
    let reading = read;
    publish({ ...initialView, phase: read ? 'reading' : 'checking' });
    try {
      connection = await client.status(controller.signal);
      if (!active()) return;
      if (!connection.connected || !connection.revision || expired(connection) ||
        connection.revision === rejectedRevision.current) {
        invalidateTronClassSnapshot(snapshotScope);
        publish({ ...initialView, phase: 'disconnected', reconnect: !!knownRevision.current,
          message: knownRevision.current ? '校方連接已失效，重新連接後就能讀取待辦。' : '連接學校帳號後，可在這裡查看校方作業。' });
        return;
      }
      const changed = !!knownRevision.current && knownRevision.current !== connection.revision;
      if (changed) {
        invalidateTronClassSnapshot(snapshotScope);
        snapshotCurrent = captureTronClassSnapshotGuard(snapshotScope);
      }
      knownRevision.current = connection.revision;
      if (rejectedRevision.current !== connection.revision) rejectedRevision.current = null;
      const remembered = readTronClassSnapshot(snapshotScope, connection);
      const verifiedSnapshot = remembered ? checkedSnapshot(remembered) : null;
      bindingVerified = true;
      // A replaced school account still needs the user to confirm it first.
      // Join a read another view already started, otherwise claim a new one.
      const automatic = !read && autoRead && !changed && !verifiedSnapshot &&
        (isTronClassSyncInFlight(snapshotScope, connection.revision) ||
          claimTronClassAutoSync(snapshotScope, connection.revision));
      if (automatic) reading = true;
      if (!automatic && (!read || changed || expectedRevision !== connection.revision)) {
        publish({ ...initialView, phase: 'ready', connection, snapshot: verifiedSnapshot,
          message: changed ? '連接的學校帳號已變更，請確認帳號後重新讀取校方待辦。'
            : verifiedSnapshot && !autoRead ? '顯示上次讀取的課務，可重新讀取以更新。' : '' });
        return;
      }
      const syncRevision = automatic ? connection.revision : expectedRevision!;
      publish({ ...initialView, phase: 'reading', connection, snapshot: verifiedSnapshot });
      const snapshot = await shareTronClassSync(snapshotScope, syncRevision,
        signal => client.sync(undefined, signal, syncRevision), controller.signal);
      if (!active()) return;
      if (snapshot.revision !== syncRevision) {
        throw new TronClassRequestError('TRONCLASS_BINDING_CHANGED', '連接已變更，請重新確認後再讀取。');
      }
      if (expired(connection)) {
        throw new TronClassRequestError('TRONCLASS_RECONNECT_REQUIRED', '校方連接已失效，請重新連接。');
      }
      const checked = checkedSnapshot(snapshot);
      // The cache enforces the display timestamp contract. A successful HTTP
      // response alone does not make an old or implausibly dated snapshot fresh.
      const latest = readTronClassSnapshot(snapshotScope, connection);
      const accepted = publishTronClassSnapshot(snapshotScope, syncRevision, checked, 'all');
      const display = accepted ? checked : latest ? checkedSnapshot(latest) : null;
      publish({ ...initialView, phase: 'ready', connection, snapshot: display,
        message: accepted ? '' : display
          ? '本次課務未更新，目前顯示上次讀取的課務，請依下方時間核對。'
          : '本次課務時間無法核對或已過期，請重新讀取。' });
    } catch (error) {
      if (!active()) return;
      const code = error instanceof TronClassRequestError ? error.code : '';
      if (code === 'TRONCLASS_RECONNECT_REQUIRED') {
        invalidateTronClassSnapshot(snapshotScope);
        rejectedRevision.current = connection?.revision ?? knownRevision.current;
        publish({ ...initialView, phase: 'disconnected', reconnect: true, message: '校方登入已失效，請重新連接玩課雲。' });
      } else if (code === 'TRONCLASS_BINDING_CHANGED') {
        invalidateTronClassSnapshot(snapshotScope);
        publish({ ...initialView, phase: 'error', message: '連接已變更，請重新確認後再讀取。' });
      } else if (keepsTronClassConnectEntry(code)) {
        invalidateTronClassSnapshot(snapshotScope);
        rejectedRevision.current = connection?.revision ?? knownRevision.current;
        publish({ ...initialView, phase: 'disconnected', reconnect: true,
          message: '登入狀態已變更，請重新連接玩課雲。' });
        invalidated.current?.();
      } else if (code === 'TRONCLASS_SOURCE_MISMATCH') {
        invalidateTronClassSnapshot(snapshotScope);
        publish({ ...initialView, phase: 'error', message: tronClassErrorMessage(error) });
      } else if (reading && bindingVerified && connection && expired(connection)) {
        // A delayed network failure can arrive before the expiry timer runs.
        invalidateTronClassSnapshot(snapshotScope);
        rejectedRevision.current = connection.revision;
        publish({ ...initialView, phase: 'disconnected', reconnect: true,
          message: '校方連接已到期，請重新連接玩課雲。' });
      } else {
        // Recheck the shared cache at failure time: another page may have
        // invalidated it, or its display lifetime may have elapsed in flight.
        let fallback: TronClassSnapshot | null = null;
        // A sibling may have published its first snapshot while this read was
        // in flight. Only a successful status check permits restoring it.
        if (reading && connection && bindingVerified) {
          const remembered = readTronClassSnapshot(snapshotScope, connection);
          if (remembered) {
            try {
              fallback = checkedSnapshot(remembered);
            } catch {
              invalidateTronClassSnapshot(snapshotScope);
            }
          }
        }
        // A failed status request leaves only the previous connection object.
        // Do not present it as verified or offer an upstream read until retry.
        const verifiedRead = reading && bindingVerified && connection?.connected;
        publish({ ...initialView, phase: verifiedRead ? 'ready' : 'error',
          connection: verifiedRead ? connection : null, snapshot: fallback,
          message: `${tronClassErrorMessage(error)}${fallback ? ' 目前顯示上次讀取的課務，請依下方時間核對。' : ''}` });
      }
    } finally {
      if (request.current === controller) {
        request.current = null;
        // The bounded shared guard map can retire a scope without a subscriber
        // event. Never leave this still-mounted view stuck in checking/reading.
        if (mounted.current && activeScope.current === snapshotScope &&
          !controller.signal.aborted && !snapshotCurrent() &&
          (currentView.current.phase === 'checking' || currentView.current.phase === 'reading')) {
          publish({ ...initialView, phase: 'error', message: '課務連接需要重新確認，請再試一次。' });
        }
      }
    }
  }, [autoRead, client, publish, snapshotScope]);

  useEffect(() => {
    if (!snapshotScope) return;
    return subscribeTronClassSnapshotInvalidation(snapshotScope, source => {
      request.current?.abort();
      request.current = null;
      publish({ ...initialView, phase: 'error', message: '課務連接已更新，請重新確認後再讀取。' });
      if (source === 'remote' && document.visibilityState !== 'hidden') void load(false);
    });
  }, [load, publish, snapshotScope]);

  useEffect(() => {
    if (!snapshotScope) return;
    const recheck = () => {
      if (document.visibilityState !== 'hidden') void load(false);
    };
    // Mounting in an already hidden tab must not restore private coursework.
    // Visibility recovery will verify the binding before displaying it.
    recheck();
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        request.current?.abort();
        request.current = null;
        publish(initialView);
      } else recheck();
    };
    window.addEventListener('focus', recheck);
    window.addEventListener('pageshow', recheck);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('focus', recheck);
      window.removeEventListener('pageshow', recheck);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [load, publish, snapshotScope]);
  // A page left open must not keep displaying a snapshot after the shared
  // cache expires or another mounted consumer invalidates/replaces it.
  const displayedSnapshot = view.snapshot;
  const displayedConnection = view.connection;
  useEffect(() => {
    if (!snapshotScope || !displayedSnapshot || !displayedConnection) return;
    let timer: number | undefined;
    const check = () => {
      if (activeScope.current !== snapshotScope ||
        currentView.current.snapshot !== displayedSnapshot) return;
      const remaining = getTronClassSnapshotRemainingMs(snapshotScope, displayedSnapshot);
      if (remaining === null) {
        const current = currentView.current;
        // A newer same-binding snapshot is a hint, not proof of authorization.
        // Recheck status before adopting it, without issuing a school data read
        // or interrupting an explicit refresh already in progress.
        const shouldRecheck = current.phase === 'ready' && !request.current &&
          document.visibilityState !== 'hidden' &&
          (autoRead || readTronClassSnapshot(snapshotScope, displayedConnection) !== null);
        publish({ ...current, snapshot: null,
          message: current.phase === 'ready' && !autoRead ? '上次課務已過期或更新，請重新讀取。' : current.message });
        if (shouldRecheck) void load(false);
        return;
      }
      timer = window.setTimeout(check, Math.min(60_000, Math.max(1, remaining)));
    };
    check();
    return () => window.clearTimeout(timer);
  }, [autoRead, displayedSnapshot, displayedConnection, load, publish, snapshotScope]);

  // A mounted view with no snapshot has no expiry timer. Check for the first
  // same-binding snapshot from another view without polling the school or
  // displaying anything until status has been verified again.
  useEffect(() => {
    if (!snapshotScope || view.phase !== 'ready' || displayedSnapshot || !displayedConnection) return;
    let timer: number | undefined;
    const check = () => {
      if (activeScope.current !== snapshotScope || currentView.current.phase !== 'ready' ||
        currentView.current.snapshot || currentView.current.connection !== displayedConnection) return;
      if (!request.current && document.visibilityState !== 'hidden' &&
        readTronClassSnapshot(snapshotScope, displayedConnection) !== null) {
        void load(false);
        return;
      }
      timer = window.setTimeout(check, 60_000);
    };
    timer = window.setTimeout(check, 60_000);
    return () => window.clearTimeout(timer);
  }, [displayedConnection, displayedSnapshot, load, snapshotScope, view.phase]);

  const expiresAt = view.connection?.expiresAt;
  useEffect(() => {
    if (!expiresAt || !snapshotScope) return;
    const deadline = Date.parse(expiresAt);
    if (!Number.isFinite(deadline)) return;
    let timer: number | undefined;
    const check = () => {
      if (activeScope.current !== snapshotScope ||
        currentView.current.connection?.expiresAt !== expiresAt) return;
      const remaining = deadline - Date.now();
      if (remaining > 0) {
        // Browser timers overflow for large delays and the wall clock can move.
        // Recheck the actual deadline before revoking a still-valid binding.
        timer = window.setTimeout(check, Math.min(60_000, remaining));
        return;
      }
      // The server slides this deadline while the school session is in use.
      // Hide the private view and verify status again instead of assuming the
      // connection ended; a truly expired binding still reports disconnected.
      request.current?.abort();
      request.current = null;
      publish({ ...initialView, phase: 'checking' });
      void load(false);
    };
    timer = window.setTimeout(check, Math.min(60_000, Math.max(0, deadline - Date.now())));
    return () => window.clearTimeout(timer);
  }, [expiresAt, load, publish, snapshotScope]);

  return { view, load };
}
