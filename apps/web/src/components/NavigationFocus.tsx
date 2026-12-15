'use client';

import { useEffect, useRef } from 'react';
import { usePathname } from 'next/navigation';

function isEditable(element: HTMLElement): boolean {
  return element.isContentEditable || /^(?:INPUT|TEXTAREA|SELECT)$/.test(element.tagName);
}

function moveFocusToMain() {
  if (window.location.hash) return;
  const active = document.activeElement;
  if (active instanceof HTMLElement && active !== document.body) {
    if (isEditable(active)) return;
    if (active.closest('dialog[open], [role="dialog"], [aria-modal="true"]')) return;
  }
  const main = document.querySelector<HTMLElement>('main[tabindex="-1"]');
  if (!main || main.contains(active)) return;
  main.focus({ preventScroll: true });
}

/**
 * After a client navigation to another path, assistive focus moves to the new
 * page's main landmark, like a native screen change. First load, search-param
 * only changes, hash links, typing and open dialogs are left alone.
 */
export function NavigationFocus() {
  const pathname = usePathname();
  const previous = useRef(pathname);
  useEffect(() => {
    if (previous.current === pathname) return;
    previous.current = pathname;
    const frame = requestAnimationFrame(moveFocusToMain);
    return () => cancelAnimationFrame(frame);
  }, [pathname]);
  return null;
}
