'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useRef } from 'react';

export const HISTORY_NAVIGATION_ATTRIBUTE = 'data-history-navigation';
/** Longest the attribute is held while waiting for the route to commit (slow loads included). */
export const HISTORY_NAVIGATION_HOLD_MS = 4000;
/** How long the attribute stays after the route commits, so the transition starts under it. */
export const HISTORY_NAVIGATION_SETTLE_MS = 100;

function routeKey(pathname: string, search: string) {
  return `${pathname}?${search}`;
}

function Guard() {
  const pathname = usePathname();
  const search = useSearchParams()?.toString() ?? '';
  const route = routeKey(pathname || '/', search);
  const routeRef = useRef(route);
  const pending = useRef(false);
  const timer = useRef<number | undefined>(undefined);

  const clear = useCallback(() => {
    window.clearTimeout(timer.current);
    timer.current = undefined;
    pending.current = false;
    document.documentElement.removeAttribute(HISTORY_NAVIGATION_ATTRIBUTE);
  }, []);

  // The route committed: release shortly after, once the transition has started.
  useEffect(() => {
    routeRef.current = route;
    if (!pending.current) return;
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(clear, HISTORY_NAVIGATION_SETTLE_MS);
  }, [route, clear]);

  useEffect(() => {
    const onPopState = () => {
      const target = routeKey(
        window.location.pathname,
        new URLSearchParams(window.location.search).toString(),
      );
      // A hash-only step moves within the page and runs no page transition.
      if (target === routeRef.current) return;
      document.documentElement.setAttribute(HISTORY_NAVIGATION_ATTRIBUTE, 'true');
      pending.current = true;
      window.clearTimeout(timer.current);
      // Fallback only: normally the route commit above releases it.
      timer.current = window.setTimeout(clear, HISTORY_NAVIGATION_HOLD_MS);
    };
    // Capture: set the attribute before the router's own popstate handler
    // starts the transition.
    window.addEventListener('popstate', onPopState, true);
    return () => {
      window.removeEventListener('popstate', onPopState, true);
      clear();
    };
  }, [clear]);

  return null;
}

/**
 * Browser back/forward (and the iOS / Android swipe-back gesture) already
 * animate the page. While this attribute is set, globals.css makes the page
 * view transition instant so the two animations never stack. It is released
 * when the route actually changes, with a timeout as fallback.
 */
export function HistoryNavigationGuard() {
  return (
    <Suspense fallback={null}>
      <Guard />
    </Suspense>
  );
}
