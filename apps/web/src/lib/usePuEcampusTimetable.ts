'use client';

import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import { useOptionalAuth } from '@/components/AuthGuard';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { DISABLED_PU_TIMETABLE, getPuTimetableStore, retirePuTimetableLogin, type PuTimetableStore } from './puTimetableSnapshot';
import { pendingPuTimetableLogin, puTimetableLoginForScope, subscribePuTimetableLogin } from './ecampusCourseTimes';

const noSubscribe = () => () => {};
const disabled = () => DISABLED_PU_TIMETABLE;
const noLoad = async () => false;
const noConnect = async () => false;
const noPendingLogin = () => null;

export function usePuEcampusTimetable(schoolId: string, paused = false) {
  const auth = useOptionalAuth();
  const nuni = useOptionalNuniSession();
  const user = auth?.user ?? null;
  const uid = user?.uid;
  const isGuest = user?.isAnonymous === true;
  const platform = nuni?.session;
  const lastSignIn = user?.metadata?.lastSignInTime;
  const loginScope = platform?.context
    ? JSON.stringify(['platform', platform.platformAccountId, platform.context])
    : lastSignIn && Number.isFinite(Date.parse(lastSignIn)) ? JSON.stringify(['firebase', lastSignIn]) : null;
  const pendingLogin = useSyncExternalStore(subscribePuTimetableLogin, pendingPuTimetableLogin, noPendingLogin);
  const matchingReceipt = pendingLogin && loginScope ? puTimetableLoginForScope(loginScope) : null;
  // Wait for platform login metadata, but let the server verify a changed binding:
  // an older cookie hint must not permanently block a newer same-account receipt.
  const waitingForBinding = !!matchingReceipt && !!platform && !platform.courseworkRevision;
  const temporarilyHidden = paused || waitingForBinding || !!auth?.loading || !!auth?.error || !!nuni?.loading || !!nuni?.error;
  const active = !temporarilyHidden && !isGuest && !nuni?.pendingLogout && isProvidenceSchoolId(schoolId) && !!uid && !!loginScope;
  const store = useMemo(() => active && user && uid && loginScope
    ? getPuTimetableStore({ uid, schoolId: 'pu', loginScope }, user) : null,
  [active, user, uid, loginScope]);
  const view = useSyncExternalStore(store?.subscribe ?? noSubscribe, store?.getSnapshot ?? disabled, store?.getServerSnapshot ?? disabled);
  const previous = useRef<PuTimetableStore | null>(null);
  useLayoutEffect(() => {
    if (temporarilyHidden) return;
    const prior = previous.current;
    if (prior && (isGuest || !uid || !loginScope || prior.scope.uid !== uid || prior.scope.loginScope !== loginScope || nuni?.pendingLogout)) {
      retirePuTimetableLogin(prior.scope); previous.current = null;
    }
    if (store) previous.current = store;
  }, [uid, isGuest, loginScope, store, temporarilyHidden, nuni?.pendingLogout]);
  useEffect(() => { if (store) void store.load(); }, [store, user, pendingLogin]);
  const snapshot = view.snapshot;
  // The store validates expiry before publishing and clears the connection at its
  // deadline. Its subscription is the authority for both data and expiry updates.
  const connected = !!view.connection?.connected && !!view.connection.expiresAt;
  const visible = connected && view.phase !== 'disabled' && view.phase !== 'disconnected' && snapshot?.revision === view.connection?.revision;
  return {
    view, records: visible && snapshot ? snapshot.records : [],
    loading: !snapshot && (view.phase === 'checking' || view.phase === 'reading'),
    updating: view.phase === 'reading' || view.phase === 'connecting',
    error: view.message, connected, reconnect: view.reconnect,
    loginImport: view.loginImport,
    emptySchedule: !!visible && !!snapshot && !snapshot.partial && !view.message && snapshot.records.length === 0,
    revision: visible ? snapshot?.revision : undefined,
    fetchedAt: visible ? snapshot?.fetchedAt : undefined,
    reload: store ? () => store.load(true) : noLoad,
    connect: store?.connect ?? noConnect,
  };
}
