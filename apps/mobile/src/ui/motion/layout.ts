import { useCallback } from 'react';
import { LayoutAnimation, type LayoutAnimationConfig } from 'react-native';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { motionDuration } from './tokens';

/** Short layout transition: fade in/out, ease the reflow. 200ms. */
export const LAYOUT_TRANSITION: LayoutAnimationConfig = {
  duration: motionDuration.normal,
  create: { type: 'easeInEaseOut', property: 'opacity' },
  update: { type: 'easeInEaseOut' },
  delete: { type: 'easeInEaseOut', property: 'opacity' },
};

/**
 * Animate the next layout change (rows added, removed or expanded).
 *
 * Call it right before the state update. Does nothing with reduced motion. No
 * `UIManager.setLayoutAnimationEnabledExperimental` call is needed: it is a no-op
 * on the New Architecture, where LayoutAnimation is always available.
 */
export function animateNextLayout(
  options: { reducedMotion?: boolean; duration?: number } = {},
): void {
  if (options.reducedMotion) return;
  if (typeof LayoutAnimation?.configureNext !== 'function') return;
  LayoutAnimation.configureNext(
    options.duration ? { ...LAYOUT_TRANSITION, duration: options.duration } : LAYOUT_TRANSITION,
  );
}

/** `animateNextLayout` bound to the current reduced-motion preference. */
export function useAnimateNextLayout(): (duration?: number) => void {
  const reducedMotion = useReducedMotion();
  return useCallback(
    (duration?: number) => animateNextLayout({ reducedMotion, duration }),
    [reducedMotion],
  );
}
