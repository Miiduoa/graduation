'use client';

import { usePathname, useSearchParams } from 'next/navigation';
import { Suspense, useCallback, useEffect, useRef } from 'react';

export const HISTORY_NAVIGATION_ATTRIBUTE = 'data-history-navigation';
/** Longest the attribute is held while waiting for the route to commit (slow loads included). */
export const HISTORY_NAVIGATION_HOLD_MS = 4000;
/** How long the attribute stays after the route commits, so the transition starts under it. */
export const HISTORY_NAVIGATION_SETTLE_MS = 100;

function safeDecode(value: string) {
  try {
    return decodeURIComponent(value);
  } catch {
    // Malformed escape such as a lone '%': keep the raw text on both sides.
    return value;
  }
}

function compare(a: string, b: string) {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** Decoded per segment, without a trailing slash (except the root). */
function normalizePathname(pathname: string) {
  const decoded = pathname.split('/').map(safeDecode).join('/');
  return decoded.replace(/\/+$/, '') || '/';
}

/** Decoded key/value pairs in a stable order; '+' and %20 both mean a space. */
function normalizeSearch(search: string) {
  const pairs = Array.from(new URLSearchParams(search).entries());
  pairs.sort(([ak, av], [bk, bv]) => (ak === bk ? compare(av, bv) : compare(ak, bk)));
  return JSON.stringify(pairs);
}

/**
 * Router hooks and window.location can encode the same URL differently, so both
 * sides go through this before they are compared.
 */
function routeKey(pathname: string, search: string) {
  return `${normalizePathname(pathname)}?${normalizeSearch(search)}`;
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
      const target = routeKey(window.location.pathname, window.location.search);
      // A hash-only step moves within the page and runs no page transition.
      if (target === routeRef.current) return;
      document.documentElement.setAttribute(HISTORY_NAVIGATION_ATTRIBUTE, 'true');
      pending.current = true;
      window.clearTimeout(timer.current);
      // Fallback only: normally the route commit above releases it.
      timer.current = window.setTimeout(clear, HISTORY_NAVIGATION_HOLD_MS);
    };
    // A new link navigation before the back/forward route commits is a forward
    // navigation of its own and keeps its page transition.
    const onClick = (event: MouseEvent) => {
      if (!pending.current) return;
      if (event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) {
        return;
      }
      const anchor = event.target instanceof Element ? event.target.closest('a[href]') : null;
      if (!anchor) return;
      const target = anchor.getAttribute('target');
      if (target && target !== '_self') return;
      if (anchor.hasAttribute('download')) return;
      clear();
    };
    // Capture: set the attribute before the router's own popstate handler
    // starts the transition.
    window.addEventListener('popstate', onPopState, true);
    document.addEventListener('click', onClick, true);
    return () => {
      window.removeEventListener('popstate', onPopState, true);
      document.removeEventListener('click', onClick, true);
      clear();
    };
  }, [clear]);

  return null;
}

/**
 * Browser back/forward (and the iOS / Android swipe-back gesture) already
 * animate the page. While this attribute is set, globals.css makes the page
 * view transition instant so the two animations never stack. It is released
 * when the route actually changes, or when the reader clicks a link, with a
 * timeout as fallback.
 */
export function HistoryNavigationGuard() {
  return (
    <Suspense fallback={null}>
      <Guard />
    </Suspense>
  );
}
