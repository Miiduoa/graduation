import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, StyleSheet, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';
import { useAnimatedValue } from '../../hooks/useAnimatedValue';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { motionDuration, motionEasing, motionEntranceDistance, motionStagger } from './tokens';

export type EntranceOptions = {
  /** Delay before the first appearance; clamped to the 150ms stagger cap. */
  delay?: number;
  /** Starting offset in dp; 0 gives a pure fade. */
  distance?: number;
  /** Start fully visible and never animate (for example, content restored on refocus). */
  disabled?: boolean;
};

export type EntranceStyle = {
  opacity: Animated.Value;
  transform: { translateY: Animated.Value }[];
};

function clampDelay(delay: number | undefined): number {
  if (!Number.isFinite(delay)) return 0;
  return Math.min(motionStagger.max, Math.max(0, delay as number));
}

/**
 * First-appearance entrance: opacity 0 → 1 with translateY 8 → 0 over 240ms.
 *
 * - Plays once per mount. Re-renders, refocus and prop changes never replay it.
 * - With reduced motion (or `disabled`) the content is visible immediately; turning
 *   reduced motion on mid-animation settles it at once.
 * - Runs on the native driver and is not an interaction, so it never delays taps.
 */
export function useEntrance(options: EntranceOptions = {}): EntranceStyle {
  const reducedMotion = useReducedMotion();
  const skip = reducedMotion || options.disabled === true;
  const distance = options.distance ?? motionEntranceDistance;
  const opacity = useAnimatedValue(skip ? 1 : 0);
  const translateY = useAnimatedValue(skip ? 0 : distance);
  const played = useRef(skip);
  // Only the values present at mount matter: an entrance never restarts.
  const initialDelay = useRef(clampDelay(options.delay)).current;

  useEffect(() => {
    if (played.current || reducedMotion) {
      played.current = true;
      opacity.setValue(1);
      translateY.setValue(0);
      return;
    }
    const config = {
      duration: motionDuration.enter,
      delay: initialDelay,
      easing: motionEasing.enter,
      useNativeDriver: true,
      isInteraction: false,
    } as const;
    const animation = Animated.parallel([
      Animated.timing(opacity, { ...config, toValue: 1 }),
      Animated.timing(translateY, { ...config, toValue: 0 }),
    ]);
    let active = true;
    animation.start(({ finished }) => {
      if (active && finished) played.current = true;
    });
    return () => {
      active = false;
      animation.stop();
    };
  }, [initialDelay, opacity, reducedMotion, translateY]);

  return useMemo(() => ({ opacity, transform: [{ translateY }] }), [opacity, translateY]);
}

export type FadeInProps = ViewProps &
  EntranceOptions & {
    style?: StyleProp<ViewStyle>;
    children?: React.ReactNode;
  };

/** A view that fades and rises into place the first time it mounts. */
export function FadeIn({ delay, distance, disabled, style, children, ...props }: FadeInProps) {
  const entrance = useEntrance({ delay, distance, disabled });
  const flattened = StyleSheet.flatten(style);
  const existingTransform = Array.isArray(flattened?.transform) ? flattened.transform : [];
  return (
    <Animated.View
      {...props}
      style={[
        flattened,
        { opacity: entrance.opacity, transform: [...existingTransform, ...entrance.transform] },
      ]}
    >
      {children}
    </Animated.View>
  );
}
