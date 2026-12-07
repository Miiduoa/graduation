import React, { forwardRef, useEffect, useRef, useState } from 'react';
import {
  Animated,
  Pressable,
  StyleSheet,
  View,
  type PressableProps,
  type PressableStateCallbackType,
} from 'react-native';
import { useAnimatedValue } from '../../hooks/useAnimatedValue';
import { useReducedMotion } from '../../hooks/useReducedMotion';
import { useHaptics } from '../haptics';
import { motionDuration, motionEasing, motionPressScale } from '../motion/tokens';

const AnimatedPressable = Animated.createAnimatedComponent(Pressable);

// The smallest rendered side (px) a squeeze may leave a control at.
const PRESS_MIN_TARGET = 44;

export type ActionPressableProps = PressableProps & {
  /**
   * Scale while pressed. Button-like controls use the shared 0.97
   * (`motionPressScale.button`); large cards use 0.985 (`motionPressScale.card`).
   * 1 turns movement off, for full-width rows and tabs that only change colour.
   * The squeeze never takes a control below PRESS_MIN_TARGET.
   */
  pressScale?: number;
  /**
   * Haptic played with the press, in the same frame as the action. `selection` for
   * changing a choice, `commit` for sending or submitting. Never a success haptic:
   * success belongs to a verified server receipt.
   */
  haptic?: 'selection' | 'commit';
};

/** A short press response without dimming labels, changing layout or delaying the action. */
export const ActionPressable = forwardRef<View, ActionPressableProps>(function ActionPressable(
  {
    children,
    disabled,
    onPress,
    onPressIn,
    onPressOut,
    onLayout,
    style,
    accessible,
    accessibilityRole,
    pressScale: requestedPressScale = motionPressScale.button,
    haptic,
    ...props
  },
  ref,
) {
  const reducedMotion = useReducedMotion();
  const haptics = useHaptics();
  const scale = useAnimatedValue(1);
  const animation = useRef<Animated.CompositeAnimation | null>(null);
  const [pressed, setPressed] = useState(false);
  // Shorter side of the control as laid out, before any squeeze; 0 until the first layout pass.
  const [shorterSide, setShorterSide] = useState(0);
  // A squeeze shrinks every edge, so it stops before the control would fall below PRESS_MIN_TARGET.
  // A control already at that size is not squeezed at all.
  const pressScale =
    requestedPressScale !== 1 && shorterSide > 0
      ? Math.min(1, Math.max(requestedPressScale, PRESS_MIN_TARGET / shorterSide))
      : requestedPressScale;
  const moves = pressScale !== 1;

  useEffect(() => {
    if (disabled || reducedMotion) {
      animation.current?.stop();
      scale.setValue(1);
    }
    if (disabled) setPressed(false);
    return () => animation.current?.stop();
  }, [disabled, reducedMotion, scale]);

  const move = (toValue: number) => {
    animation.current?.stop();
    if (disabled || reducedMotion || !moves) {
      scale.setValue(1);
      return;
    }
    animation.current = Animated.timing(scale, {
      toValue,
      duration: motionDuration.instant,
      easing: motionEasing.standard,
      useNativeDriver: true,
      isInteraction: false,
    });
    animation.current.start();
  };

  // Web adds `hovered` to the callback state; the shared layer reports press only.
  const callbackState = { pressed, hovered: false } as PressableStateCallbackType;
  const currentStyle = StyleSheet.flatten(
    typeof style === 'function' ? style(callbackState) : style,
  );
  const existingTransform = currentStyle?.transform;

  return (
    <AnimatedPressable
      {...props}
      ref={ref}
      disabled={disabled}
      accessible={accessible !== false}
      accessibilityRole={accessibilityRole ?? (onPress ? 'button' : undefined)}
      onPress={
        onPress && haptic
          ? (event) => {
              haptics[haptic]();
              onPress(event);
            }
          : onPress
      }
      onPressIn={(event) => {
        if (disabled) return;
        setPressed(true);
        move(pressScale);
        onPressIn?.(event);
      }}
      onPressOut={(event) => {
        setPressed(false);
        move(1);
        onPressOut?.(event);
      }}
      onLayout={(event) => {
        const { width, height } = event.nativeEvent.layout;
        setShorterSide(Math.min(width, height));
        onLayout?.(event);
      }}
      style={[
        currentStyle,
        typeof existingTransform === 'string'
          ? undefined
          : { transform: [...(existingTransform ?? []), { scale }] },
      ]}
    >
      {typeof children === 'function' ? children(callbackState) : children}
    </AnimatedPressable>
  );
});
