import type { ReactNode } from 'react';

/**
 * The layout of a route segment that draws nothing of its own. A segment's
 * `layout.tsx` re-exports it beside `metadata`, which is how a page written as a
 * client component gets its own document title.
 */
export function RouteLayout({ children }: { children: ReactNode }) {
  return children;
}
