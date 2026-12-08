import { Easing, type EasingFunction } from 'react-native';

/**
 * Motion tokens shared with the web (docs/design/interface-v2-2026-12.md).
 *
 * This module must stay free of import-time dependencies on `../theme` or
 * `../navigationTheme`: many tests replace those modules with partial mocks,
 * and every shared component imports these values.
 */

/** Durations in milliseconds. */
export const motionDuration = {
  /** Press feedback. */
  instant: 100,
  /** Colour and small state changes. */
  fast: 150,
  /** Ordinary UI transitions, menus. */
  normal: 200,
  /** Cards, messages and content entering. */
  enter: 240,
  /** Leaving: roughly 30% quicker than entering. */
  exit: 160,
  /** Movement within a screen, indicators. */
  move: 320,
  /** Sheets and dialogs. */
  sheet: 400,
} as const;

export type MotionDurationName = keyof typeof motionDuration;

/** Cubic Bézier curves, matching the web `--ease-*` tokens. */
export const motionEasing: Readonly<
  Record<'enter' | 'exit' | 'move' | 'standard', EasingFunction>
> = {
  /** Entering and expanding (OpenAI enter). */
  enter: Easing.bezier(0.19, 1, 0.22, 1),
  /** Leaving (Material emphasized accelerate). */
  exit: Easing.bezier(0.3, 0, 0.8, 0.15),
  /** Moving on screen. */
  move: Easing.bezier(0.65, 0, 0.35, 1),
  /** General property changes. */
  standard: Easing.bezier(0.2, 0, 0, 1),
};

export type MotionSpringConfig = {
  readonly stiffness: number;
  readonly damping: number;
  readonly mass: number;
};

/** `Animated.spring` presets (mass 1). */
export const motionSpring = {
  /** Press rebound, ~150ms, no overshoot. */
  press: { stiffness: 1755, damping: 84, mass: 1 },
  /** Tab indicator, toggles, pills. */
  snappy: { stiffness: 632, damping: 50, mass: 1 },
  /** General entrance, ~400ms, no overshoot. */
  gentle: { stiffness: 247, damping: 31, mass: 1 },
  /** Panels, ~300ms with a slight overshoot. */
  sheet: { stiffness: 439, damping: 33.5, mass: 1 },
} as const satisfies Record<string, MotionSpringConfig>;

export type MotionSpringName = keyof typeof motionSpring;

/** First-appearance list stagger: 30ms per item, never more than 150ms in total. */
export const motionStagger = { step: 30, max: 150 } as const;

/** Entrance distance in dp (translateY 8 → 0). */
export const motionEntranceDistance = 8;

/**
 * Press scale. Button-like pressables (buttons, chips, tiles, icon buttons) use
 * 0.97; large cards move less (0.985) so a wide surface does not read as the
 * screen squishing. Full-width rows and tab items do not scale at all (pass 1).
 */
export const motionPressScale = { button: 0.97, card: 0.985 } as const;

/** Skeleton pulse: opacity 0.55 ↔ 1, one full cycle ≈ 1.2s. */
export const motionPulse = { from: 1, to: 0.55, cycle: 1200 } as const;

export const motion = {
  duration: motionDuration,
  easing: motionEasing,
  spring: motionSpring,
  stagger: motionStagger,
  entranceDistance: motionEntranceDistance,
  pressScale: motionPressScale,
  pulse: motionPulse,
} as const;
