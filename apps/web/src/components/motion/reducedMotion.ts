/**
 * Motion values for script-driven animation (Web Animations API). They mirror
 * the CSS tokens in globals.css; prefer CSS transitions where possible.
 */
export const motion = {
  duration: {
    instant: 100,
    fast: 150,
    normal: 200,
    enter: 240,
    exit: 160,
    move: 320,
    sheet: 400,
  },
  easing: {
    enter: 'cubic-bezier(0.19, 1, 0.22, 1)',
    exit: 'cubic-bezier(0.3, 0, 0.8, 0.15)',
    move: 'cubic-bezier(0.65, 0, 0.35, 1)',
    standard: 'cubic-bezier(0.2, 0, 0, 1)',
  },
} as const;

/**
 * True when either the operating system or the account setting
 * (`data-reduced-motion` on <html>) asks for less motion.
 */
export function prefersReducedMotion(): boolean {
  if (typeof document === 'undefined') return true;
  if (document.documentElement.dataset.reducedMotion === 'true') return true;
  return (
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}
