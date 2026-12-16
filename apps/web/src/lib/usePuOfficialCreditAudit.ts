'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useOptionalAuth } from '@/components/AuthGuard';
import { useOptionalNuniSession } from '@/features/nuni/Session';
import { isProvidenceSchoolId } from '@campus/shared/src/schoolIds';
import { pendingPuTimetableLogin, subscribePuTimetableLogin } from './ecampusCourseTimes';
import { createPuOfficialCreditAuditClient, PuOfficialCreditAuditError, type PuCreditAuditAuthUser } from './puOfficialCreditAuditClient';
import type { PuOfficialCreditAuditState } from './puOfficialCreditAudit';

type View = {
  phase: 'checking' | 'ready' | 'refreshing' | 'error' | 'login-required';
  data: PuOfficialCreditAuditState | null;
  error: string;
};
type ScopedView = { key: string | null; view: View };
const EMPTY: View = { phase: 'checking', data: null, error: '' };
const noPendingLogin = () => null;

function live(data: PuOfficialCreditAuditState | null): data is PuOfficialCreditAuditState {
  return !!data?.connected && !!data.revision && !!data.expiresAt && Date.parse(data.expiresAt) > Date.now();
}

// The last verified result for one identity key (uid + login scope), so opening
// Today again does not repeat the saved read while the connection is still valid.
// At most one entry; any new result for a key replaces or clears it.
let cachedView: ScopedView | null = null;

function cachedFor(key: string | null): View | null {
  return key && cachedView?.key === key && live(cachedView.view.data) ? cachedView.view : null;
}

function remember(key: string, view: View) {
  cachedView = view.phase === 'ready' && live(view.data) ? { key, view } : null;
}

/** Forgets the cached result (tests). */
export function resetPuOfficialCreditAuditCache() {
  cachedView = null;
}

export function usePuOfficialCreditAudit(schoolId: string | null) {
  const auth = useOptionalAuth();
  const nuni = useOptionalNuniSession();
  const user = auth?.user ?? null;
  const platform = nuni?.session;
  const lastSignIn = user?.metadata?.lastSignInTime;
  const loginScope = platform?.context
    ? JSON.stringify(['platform', platform.platformAccountId, platform.context, platform.courseworkRevision ?? null])
    : lastSignIn && Number.isFinite(Date.parse(lastSignIn)) ? JSON.stringify(['firebase', lastSignIn]) : null;
  const identityLoading = !!auth?.loading || !!nuni?.loading;
  const identityError = !!auth?.error || !!nuni?.error;
  const active = !identityLoading && !identityError && !nuni?.pendingLogout && !!user &&
    !user.isAnonymous && !!loginScope && isProvidenceSchoolId(schoolId);
  const key = active ? JSON.stringify([user!.uid, loginScope]) : null;
  const pendingLogin = useSyncExternalStore(subscribePuTimetableLogin, pendingPuTimetableLogin, noPendingLogin);
  const [stored, setStored] = useState<ScopedView>(() => {
    const seed = cachedFor(key);
    return seed && key ? { key, view: seed } : { key: null, view: EMPTY };
  });
  const current = useRef<{ key: string; user: PuCreditAuditAuthUser } | null>(null);
  const latest = useRef<ScopedView>({ key: null, view: EMPTY });
  const generation = useRef(0);
  const pending = useRef<{ key: string; action: 'saved' | 'refresh'; controller: AbortController; promise: Promise<boolean> } | null>(null);
  // Set when this key was seeded from the cache: the opening saved read is skipped once.
  const skipSaved = useRef<string | null>(null);

  const signedOut = !identityLoading && (!user || !!nuni?.pendingLogout);
  useLayoutEffect(() => {
    if (signedOut) cachedView = null;
  }, [signedOut]);

  useLayoutEffect(() => {
    if (current.current?.key !== key) {
      generation.current += 1;
      pending.current?.controller.abort();
      pending.current = null;
      const seed = cachedFor(key);
      skipSaved.current = seed ? key : null;
      latest.current = { key, view: seed ?? EMPTY };
      setStored(latest.current);
    }
    current.current = key && user ? { key, user } : null;
    return () => {
      generation.current += 1;
      pending.current?.controller.abort();
      pending.current = null;
      current.current = null;
    };
  }, [key, user]);

  const run = useCallback((action: 'saved' | 'refresh'): Promise<boolean> => {
    if (!key || current.current?.key !== key) return Promise.resolve(false);
    if (pending.current?.key === key) return pending.current.promise;
    const previous = latest.current.key === key ? latest.current.view : EMPTY;
    if (action === 'refresh' && !live(previous.data)) return Promise.resolve(false);
    const controller = new AbortController();
    const attempt = ++generation.current;
    const isCurrent = () => current.current?.key === key && generation.current === attempt && !controller.signal.aborted;
    const client = createPuOfficialCreditAuditClient(() => current.current?.key === key ? current.current.user : null);
    const publish = (view: View) => {
      latest.current = { key, view };
      setStored(latest.current);
    };
    const settle = (view: View) => {
      publish(view);
      remember(key, view);
    };
    publish({ ...previous, phase: action === 'refresh' ? 'refreshing' : 'checking', error: '' });
    const promise = Promise.resolve().then(async () => {
      try {
        if (!isCurrent()) return false;
        const data = action === 'refresh'
          ? await client.refresh(controller.signal, previous.data!.revision!) : await client.saved(controller.signal);
        if (!isCurrent()) return false;
        if (data.ownerUid !== current.current?.user.uid)
          throw new PuOfficialCreditAuditError('PU_CREDIT_AUDIT_IDENTITY_MISMATCH');
        if (data.connected && !live(data)) throw new PuOfficialCreditAuditError('PU_CREDIT_AUDIT_SESSION_EXPIRED');
        // A saved response may establish a new revision. It replaces the whole
        // envelope; no report from the previous connection is carried forward.
        settle({ phase: data.connected ? 'ready' : 'login-required', data, error: '' });
        return data.connected;
      } catch (error) {
        if (!isCurrent()) return false;
        const issue = error instanceof PuOfficialCreditAuditError
          ? error : new PuOfficialCreditAuditError('PU_CREDIT_AUDIT_UNAVAILABLE');
        settle({ phase: issue.terminal ? 'login-required' : 'error',
          data: !issue.terminal && live(previous.data) ? previous.data : null, error: issue.code });
        return false;
      }
    }).finally(() => { if (pending.current?.promise === promise) pending.current = null; });
    pending.current = { key, action, controller, promise };
    return promise;
  }, [key]);

  // The existing login handoff can finish while this page is mounted. Rechecking
  // its saved connection never starts another school scrape.
  // A result cached for this exact key stands in for the opening read; a
  // finished login handoff (pendingLogin change) or an explicit reload still reads.
  useEffect(() => {
    let obsolete = false;
    if (key) {
      if (skipSaved.current === key) skipSaved.current = null;
      else {
        const request = pending.current;
        // A refresh uses the previous connection revision. When a login
        // handoff changes during that refresh, re-read the newly saved
        // connection after it settles instead of joining the stale request.
        if (request?.key === key && request.action === 'refresh') {
          void request.promise.then(() => { if (!obsolete) void run('saved'); });
        } else void run('saved');
      }
    }
    return () => {
      obsolete = true;
      if (pending.current?.key === key && pending.current.action === 'saved') {
        generation.current += 1;
        pending.current.controller.abort();
        pending.current = null;
      }
    };
  }, [key, run, pendingLogin, user]);

  const view = key && stored.key === key ? stored.view : EMPTY;
  const expiresAt = view.data?.expiresAt;
  useEffect(() => {
    if (!key || !expiresAt) return;
    let timer: ReturnType<typeof setTimeout>;
    const check = () => {
      const remaining = Date.parse(expiresAt) - Date.now();
      if (remaining > 0) { timer = setTimeout(check, Math.min(remaining, 2_147_483_647)); return; }
      if (current.current?.key !== key || latest.current.view.data?.expiresAt !== expiresAt) return;
      generation.current += 1;
      pending.current?.controller.abort();
      pending.current = null;
      latest.current = { key, view: { phase: 'login-required', data: null, error: 'PU_CREDIT_AUDIT_SESSION_EXPIRED' } };
      remember(key, latest.current.view);
      setStored(latest.current);
    };
    check();
    return () => clearTimeout(timer);
  }, [key, expiresAt]);

  const identityUnavailable = !key && !identityLoading;
  // Request completion and the expiry timer publish the connection's validity.
  // Render follows that reactive state without consulting a nonreactive clock.
  const visible = key && stored.key === key && view.data?.connected ? view.data : null;
  const refreshUser = auth?.refreshUser;
  const refreshSession = nuni?.refresh;
  const reloadSaved = useCallback(async () => {
    if (identityError) {
      await Promise.allSettled([refreshUser?.(), refreshSession?.()]);
      return false;
    }
    return run('saved');
  }, [identityError, refreshUser, refreshSession, run]);
  const refresh = useCallback(() => run('refresh'), [run]);
  return {
    snapshot: visible?.snapshot ?? null,
    connected: !!visible,
    loading: identityLoading || (!!key && view.phase === 'checking'),
    updating: !!key && view.phase === 'refreshing',
    needsLogin: (identityUnavailable && !identityError) || (!!key && view.phase === 'login-required'),
    error: identityError ? 'PU_CREDIT_AUDIT_IDENTITY_UNAVAILABLE' : key ? view.error : '',
    canRefresh: !!visible && view.phase !== 'checking' && view.phase !== 'refreshing',
    reloadSaved,
    refresh,
  };
}
