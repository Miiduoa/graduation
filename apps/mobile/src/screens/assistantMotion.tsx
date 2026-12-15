import React, { useEffect, useRef } from 'react';
import { Animated, type LayoutChangeEvent, type StyleProp, type ViewStyle } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useReducedMotion } from '../hooks/useReducedMotion';
import { motionEntranceDistance, motionSpring, type MotionSpringName } from '../ui/motion';
import { theme } from '../ui/theme';

type SpringInOptions = {
  /** Starting translateY in dp. */
  rise?: number;
  /** Starting scale. */
  scaleFrom?: number;
  spring?: MotionSpringName;
};

/**
 * Interruptible spring entrance on the native driver: fade, rise and optional scale.
 * With reduced motion it renders in place with no movement.
 */
export function useSpringIn({
  rise = motionEntranceDistance,
  scaleFrom = 1,
  spring = 'gentle',
}: SpringInOptions = {}) {
  const reduced = useReducedMotion();
  const progress = useRef(new Animated.Value(reduced ? 1 : 0)).current;
  useEffect(() => {
    if (reduced) {
      progress.stopAnimation();
      progress.setValue(1);
      return;
    }
    const animation = Animated.spring(progress, {
      ...motionSpring[spring],
      toValue: 1,
      useNativeDriver: true,
      isInteraction: false,
    });
    animation.start();
    return () => animation.stop();
  }, [progress, reduced, spring]);
  const style: Animated.WithAnimatedValue<Pick<ViewStyle, 'opacity' | 'transform'>> = {
    opacity: progress.interpolate({
      inputRange: [0, 1],
      outputRange: [0, 1],
      extrapolate: 'clamp',
    }),
    transform: [
      { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [rise, 0] }) },
      { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [scaleFrom, 1] }) },
    ],
  };
  return style;
}

/** Wraps content that enters once, when it first mounts. */
export function SpringIn({
  onLayout,
  style,
  children,
  ...options
}: SpringInOptions & {
  onLayout?: (event: LayoutChangeEvent) => void;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  const animated = useSpringIn(options);
  return (
    <Animated.View onLayout={onLayout} style={[style, animated]}>
      {children}
    </Animated.View>
  );
}

export type ConfirmationResolution = 'done' | 'cancelled' | null | undefined;

/**
 * A confirmation card appears with a 0.98 → 1 scale and fade. Once resolved it dims and
 * shows a check or cross badge. Both transitions are springs and can be interrupted.
 */
export function ConfirmationSurface({
  resolved,
  children,
}: {
  resolved?: ConfirmationResolution;
  children: React.ReactNode;
}) {
  const reduced = useReducedMotion();
  const entrance = useSpringIn({ rise: 0, scaleFrom: 0.98, spring: 'sheet' });
  const settled = useRef(new Animated.Value(resolved ? 1 : 0)).current;
  useEffect(() => {
    const to = resolved ? 1 : 0;
    if (reduced) {
      settled.stopAnimation();
      settled.setValue(to);
      return;
    }
    const animation = Animated.spring(settled, {
      ...motionSpring.snappy,
      toValue: to,
      useNativeDriver: true,
      isInteraction: false,
    });
    animation.start();
    return () => animation.stop();
  }, [reduced, resolved, settled]);
  const dim = settled.interpolate({
    inputRange: [0, 1],
    outputRange: [1, 0.78],
    extrapolate: 'clamp',
  });
  const badgeScale = settled.interpolate({
    inputRange: [0, 1],
    outputRange: [0.6, 1],
    extrapolate: 'clamp',
  });
  return (
    <Animated.View style={entrance}>
      <Animated.View style={{ opacity: dim }}>{children}</Animated.View>
      {resolved ? (
        <Animated.View
          pointerEvents="none"
          style={{
            position: 'absolute',
            top: -6,
            right: -6,
            width: 24,
            height: 24,
            borderRadius: 12,
            alignItems: 'center',
            justifyContent: 'center',
            backgroundColor: theme.colors.surface,
            opacity: settled,
            transform: [{ scale: badgeScale }],
          }}
        >
          <Ionicons
            name={resolved === 'done' ? 'checkmark-circle' : 'close-circle'}
            size={24}
            color={resolved === 'done' ? theme.colors.success : theme.colors.muted}
            accessible={false}
          />
        </Animated.View>
      ) : null}
    </Animated.View>
  );
}
