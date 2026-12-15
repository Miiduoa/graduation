'use client';

import { useEffect } from 'react';

export const HISTORY_NAVIGATION_ATTRIBUTE = 'data-history-navigation';
export const HISTORY_NAVIGATION_HOLD_MS = 700;

/**
 * Browser back/forward (and the iOS / Android swipe-back gesture) already
 * animate the page. While this attribute is set, globals.css makes the page
 * view transition instant so the two animations never stack.
 */
export function HistoryNavigationGuard() {
  useEffect(() => {
    const root = document.documentElement;
    let timer: number | undefined;
    const onPopState = () => {
      root.setAttribute(HISTORY_NAVIGATION_ATTRIBUTE, 'true');
      window.clearTimeout(timer);
      timer = window.setTimeout(
        () => root.removeAttribute(HISTORY_NAVIGATION_ATTRIBUTE),
        HISTORY_NAVIGATION_HOLD_MS,
      );
    };
    // Capture: set the attribute before the router's own popstate handler
    // starts the transition.
    window.addEventListener('popstate', onPopState, true);
    return () => {
      window.removeEventListener('popstate', onPopState, true);
      window.clearTimeout(timer);
      root.removeAttribute(HISTORY_NAVIGATION_ATTRIBUTE);
    };
  }, []);
  return null;
}
