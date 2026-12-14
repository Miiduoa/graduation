'use client';

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { signInWithCustomToken, signOut, type User } from 'firebase/auth';
import { doc, getDocFromServer } from 'firebase/firestore';
import { TronClassSchoolSessionController, TronClassSchoolSessionError, retryAfterMsFromFailure, verifyTronClassSchoolSessionMirror, type SchoolSessionBridgeState, type SchoolSessionScope } from '@campus/shared/src/tronClassSchoolSession';
import { useAuth } from './AuthGuard';
import { useTronClassIntegrationEnabled } from './SchoolLmsReadonlyProvider';
import { useSchoolSessionNoticePublisher } from './SchoolSessionNotice';
import { getAuth, getDb } from '@/lib/firebase';
import { useNuniSession } from '@/features/nuni/Session';
import { createTronClassClient } from '@/lib/tronClassIntegrationClient';
import { subscribeTronClassConnectionSettled } from '@/lib/tronClassSnapshotContinuity';

/** Restores the school session once for the existing, verified platform owner. */
export function TronClassSchoolSessionBridge() {
  const platform = useNuniSession();
  const school = useAuth();
  const enabled = useTronClassIntegrationEnabled();
  const publishNotice = useSchoolSessionNoticePublisher();
  const latest = useRef({ platform, school });
  useLayoutEffect(() => { latest.current = { platform, school }; }, [platform, school]);
  const [state, setState] = useState<SchoolSessionBridgeState & { noticeScopeKey: string | null }>({
    status: 'idle', message: '', noticeScopeKey: null,
  });
  const controller = useRef<TronClassSchoolSessionController<User> | null>(null);
  useLayoutEffect(() => {
    const bridge = new TronClassSchoolSessionController<User>({
      currentUser: () => getAuth()?.currentUser ?? null,
      signIn: async token => {
        const auth = getAuth();
        if (!auth) throw new Error('School authentication unavailable');
        return (await signInWithCustomToken(auth, token)).user;
      },
      signOut: async user => {
        const auth = getAuth();
        if (auth?.currentUser === user) await signOut(auth);
      },
      verifyExisting: async user => {
        try {
          return await verifyTronClassSchoolSessionMirror(user, async uid =>
            (await getDocFromServer(doc(getDb(), 'users', uid))).data());
        } catch (failure) {
          if (failure && typeof failure === 'object' && 'code' in failure && failure.code === 'permission-denied') return false;
          throw failure;
        }
      },
      refresh: async () => { await latest.current.school.refreshUser(); },
      changed: (next) => {
        const session = latest.current.platform.session;
        setState({ ...next, noticeScopeKey: session ? JSON.stringify([session.platformAccountId, session.context]) : null });
      },
    });
    controller.current = bridge;
    return () => { bridge.dispose(); controller.current = null; };
  }, []);
  const session = platform.session;
  const accountId = session?.platformAccountId;
  const context = session?.context;
  const paused = !school.authReady || platform.loading || !!platform.error;
  const scope = useMemo<SchoolSessionScope | null | undefined>(() => {
    // Wait for Firebase restoration before cleaning up a disabled bridge.
    // Returning null first would miss a persisted user restored later.
    if (!school.authReady) return undefined;
    if (!enabled || platform.pendingLogout) return null;
    if (paused) return undefined;
    if (!accountId || !context) return null;
    const current = () => {
      const value = latest.current.platform;
      return !value.loading && !value.error && !value.pendingLogout &&
        value.session?.platformAccountId === accountId && value.session.context === context;
    };
    const client = createTronClassClient({ kind: 'platform', context });
    return {
      key: JSON.stringify([accountId, context]),
      ownerKey: `platform:${accountId}`,
      isCurrent: current,
      status: signal => client.status(signal),
      exchange: async (expectedRevision, signal) => {
        const response = await fetch('/api/tronclass/school-session', {
          method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error',
          signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
          headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'X-Campus-Session': context },
          body: JSON.stringify({ expectedRevision }),
        });
        const value: unknown = await response.json();
        if (!response.ok) {
          const code = value && typeof value === 'object' && 'error' in value ? value.error : null;
          const verified = value && typeof value === 'object' && 'schoolVerified' in value ? value.schoolVerified : null;
          throw new TronClassSchoolSessionError(
            response.status,
            typeof code === 'string' ? code : 'REQUEST_FAILED',
            verified,
            retryAfterMsFromFailure(value, response.headers.get('Retry-After')),
          );
        }
        return value;
      },
    };
  }, [accountId, context, enabled, paused, platform.pendingLogout, school.authReady]);
  useLayoutEffect(() => { controller.current?.setScope(scope); }, [scope]);
  useEffect(() => {
    if (!enabled || !accountId || !context) return;
    return subscribeTronClassConnectionSettled(
      { kind: 'platform', accountId, context, schoolId: 'pu' },
      () => controller.current?.connectionChanged(),
    );
  }, [accountId, context, enabled]);
  useEffect(() => {
    const visible = () => {
      if (document.visibilityState === 'visible') void controller.current?.refresh();
    };
    document.addEventListener('visibilitychange', visible);
    return () => document.removeEventListener('visibilitychange', visible);
  }, []);
  const retry = useCallback(() => { void controller.current?.refresh(true); }, []);
  const showNotice = enabled && !paused && !platform.pendingLogout && !!accountId && !!context &&
    state.noticeScopeKey === JSON.stringify([accountId, context]) &&
    (state.status === 'error' || state.status === 'unverified' ||
      (state.status === 'syncing' && !!state.message));
  const publishable = enabled && !paused && !platform.pendingLogout && !!accountId && !!context &&
    state.noticeScopeKey === JSON.stringify([accountId, context]);
  useLayoutEffect(() => publishNotice(publishable
    ? {
        message: state.message, retry, busy: state.status === 'syncing',
        status: state.status, scopeKey: state.noticeScopeKey, visible: showNotice,
      } : null),
    [publishNotice, retry, showNotice, publishable, state.message, state.status, state.noticeScopeKey]);
  return null;
}
