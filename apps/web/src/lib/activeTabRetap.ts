import { prefersReducedMotion } from '@/components/motion/reducedMotion';

export type PageLocation = { pathname: string; search: string };

/** True when a tab link points at exactly the page the reader is already on. */
export function isActiveTabRetap(target: PageLocation, current: PageLocation): boolean {
  return target.pathname === current.pathname && target.search === current.search;
}

/** Smooth by default; instant under either reduced-motion setting. */
export function scrollPageToTop(win: Pick<Window, 'scrollTo'> = window): void {
  win.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' });
}
