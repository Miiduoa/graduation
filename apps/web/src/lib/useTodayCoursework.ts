'use client';

import { useEffect, useRef } from 'react';
import { useTronClassCoursework, type TronClassCourseworkOptions } from './useTronClassCoursework';

/** Home and its task planner share one verified read lifecycle. */
export function useTodayCoursework(options: TronClassCourseworkOptions) {
  const coursework = useTronClassCoursework(options);
  const { view, load } = coursework;
  const attempted = useRef<string | null>(null);
  const scope = options.session && options.schoolId === 'pu' && !options.paused
    ? JSON.stringify([options.session.accountId, options.session.context, view.connection?.revision]) : null;
  useEffect(() => {
    if (!scope) { attempted.current = null; return; }
    if (view.snapshot) { attempted.current = null; return; }
    if (view.phase !== 'ready' || !view.connection?.connected || attempted.current === scope) return;
    // A login-bound revision is already read automatically by useTronClassCoursework;
    // a second attempt here would retry its failure without the user asking.
    if (options.loginRevision && view.connection.revision === options.loginRevision) return;
    // Only an already connected, freshly checked account reaches this point.
    // One attempt per missing-snapshot cycle avoids failure loops while allowing
    // a successful snapshot to renew after expiry or a foreground recheck.
    attempted.current = scope;
    void load(true);
  }, [scope, view.phase, view.connection?.connected, view.connection?.revision, view.snapshot, load, options.loginRevision]);
  return coursework;
}
