import { useCallback, useEffect, useRef } from 'react';
import { motionStagger } from './tokens';

/** Delay for the item at `index`: 30ms steps, never more than 150ms. */
export function staggerDelay(
  index: number,
  step: number = motionStagger.step,
  max: number = motionStagger.max,
): number {
  if (!Number.isFinite(index) || index <= 0) return 0;
  return Math.min(max, Math.floor(index) * step);
}

export type StaggerSlot = {
  /** Entrance delay for this item; pass to `FadeIn` / `useEntrance`. */
  delay: number;
  /** True once the list has already been shown: later items appear without an entrance. */
  disabled: boolean;
};

/**
 * Staggers a list only the first time it has content.
 *
 * Pass `ready` (for example `items.length > 0`) when content arrives after loading:
 * the stagger window opens on the first render where `ready` is true and closes once
 * that render commits. Items mounted afterwards — refreshes, pagination, returning
 * to the screen — get `disabled: true` and are shown immediately.
 */
export function useStagger(ready: boolean = true): (index: number) => StaggerSlot {
  const phase = useRef<'waiting' | 'open' | 'closed'>('waiting');
  if (ready && phase.current === 'waiting') phase.current = 'open';

  useEffect(() => {
    if (phase.current === 'open') phase.current = 'closed';
  });

  return useCallback(
    (index: number) =>
      phase.current === 'open'
        ? { delay: staggerDelay(index), disabled: false }
        : { delay: 0, disabled: true },
    [],
  );
}
