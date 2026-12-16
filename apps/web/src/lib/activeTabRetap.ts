import { prefersReducedMotion } from '@/components/motion/reducedMotion';

export type PageLocation = { pathname: string; search: string; hash?: string };

/**
 * True when a tab link points at exactly the page the reader is already on.
 * A link with a hash is a request to move to that anchor, so it is not a re-tap.
 */
export function isActiveTabRetap(target: PageLocation, current: PageLocation): boolean {
  if (target.hash) return false;
  return target.pathname === current.pathname && target.search === current.search;
}

/** Smooth by default; instant under either reduced-motion setting. */
export function scrollPageToTop(win: Pick<Window, 'scrollTo'> = window): void {
  win.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
}
