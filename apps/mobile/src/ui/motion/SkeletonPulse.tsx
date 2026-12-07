import React, { useContext, useEffect, useState } from 'react';
import {
  Animated,
  View,
  type DimensionValue,
  type StyleProp,
  type ViewProps,
  type ViewStyle,
} from 'react-native';
import * as Navigation from '@react-navigation/native';
import { useAnimatedValue } from '../../hooks/useAnimatedValue';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { motionEasing, motionPulse } from './tokens';
import { theme } from '../theme';
import { useThemeVersion } from '../useThemeStyleSheet';

type FocusSource = {
  isFocused?: () => boolean;
  addListener?: (event: 'focus' | 'blur', listener: () => void) => (() => void) | undefined;
};

// Many tests replace @react-navigation/native with a partial mock. Fall back to
// "always focused" instead of failing when NavigationContext is absent.
const FallbackNavigationContext = React.createContext<FocusSource | undefined>(undefined);
const OptionalNavigationContext: React.Context<FocusSource | undefined> =
  (Navigation as unknown as { NavigationContext?: React.Context<FocusSource | undefined> })
    .NavigationContext ?? FallbackNavigationContext;

/** True while the enclosing screen is focused, or always true outside a navigator. */
export function useOptionalScreenFocus(): boolean {
  const navigation = useContext(OptionalNavigationContext);
  const [focused, setFocused] = useState(() => navigation?.isFocused?.() ?? true);
  useEffect(() => {
    if (!navigation || typeof navigation.addListener !== 'function') return;
    setFocused(navigation.isFocused?.() ?? true);
    const offFocus = navigation.addListener('focus', () => setFocused(true));
    const offBlur = navigation.addListener('blur', () => setFocused(false));
    return () => {
      offFocus?.();
      offBlur?.();
    };
  }, [navigation]);
  return focused;
}

export type SkeletonPulseProps = ViewProps & {
  style?: StyleProp<ViewStyle>;
  children?: React.ReactNode;
  /** Pause without unmounting, for example once the real content is ready. */
  paused?: boolean;
};

/**
 * Loading placeholder pulse: opacity 1 ↔ 0.55, one cycle ≈ 1.2s, native driver.
 *
 * Convention: wrap a whole skeleton (not each bar) in one SkeletonPulse, shape it like
 * the final layout, and fill its shapes with `theme.colors.skeleton` (or use
 * {@link SkeletonBlock}). Pair it with a progress status for screen readers, for example
 * `<View accessible accessibilityLabel="正在讀取…" accessibilityState={{ busy: true }}>`.
 * Static with reduced motion, while paused, and while the screen is not focused;
 * stopped on unmount. Decorative: hidden from screen readers, which hear the
 * surrounding progress status instead.
 */
export function SkeletonPulse({ style, children, paused = false, ...props }: SkeletonPulseProps) {
  const reducedMotion = useReducedMotion();
  const focused = useOptionalScreenFocus();
  const opacity = useAnimatedValue(1);
  const running = !reducedMotion && !paused && focused;

  useEffect(() => {
    if (!running) {
      opacity.setValue(1);
      return;
    }
    const half = motionPulse.cycle / 2;
    const step = (toValue: number) =>
      Animated.timing(opacity, {
        toValue,
        duration: half,
        easing: motionEasing.move,
        useNativeDriver: true,
        isInteraction: false,
      });
    const loop = Animated.loop(Animated.sequence([step(motionPulse.to), step(motionPulse.from)]));
    loop.start();
    return () => {
      loop.stop();
      opacity.setValue(1);
    };
  }, [opacity, running]);

  return (
    <Animated.View
      accessible={false}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      pointerEvents="none"
      {...props}
      style={[style, { opacity }]}
    >
      {children}
    </Animated.View>
  );
}

export type SkeletonBlockProps = {
  width?: DimensionValue;
  height?: number;
  /** Corner radius; defaults to theme.radius.xs (a text line). */
  radius?: number;
  style?: StyleProp<ViewStyle>;
};

/**
 * One skeleton shape (a text line, chip or button) in the shared skeleton fill. Place it
 * inside a SkeletonPulse; size it like the element it stands in for.
 */
export function SkeletonBlock({ width = '100%', height = 14, radius, style }: SkeletonBlockProps) {
  useThemeVersion();
  return (
    <View
      style={[
        {
          width,
          height,
          borderRadius: radius ?? theme.radius.xs,
          backgroundColor: theme.colors.skeleton,
        },
        style,
      ]}
    />
  );
}
